/**
 * 跨项目授权：有效权限判定与副本摘要（2026-12-30，从 cross-project-authorization-store.ts 拆出）。
 *
 * 纯规则/只读摘要（无写盘、无联网）：
 * - evaluateEffectiveCrossProjectPermission：deny 优先 → 思索只读 → 目标可接收范围 → 三集合交集 → 模式裁决（行为逐字保留）；
 * - summarizeCopyReceipts：按授权记录解析接收个体并过滤生成副本摘要（仅读已落盘回执与授权）。
 * cross-project-authorization-store.ts 继续导出/重导出这些类型与函数，既有导入路径不变。
 */

/** 副本摘要所需的最小只读存储端口（CrossProjectAuthorizationStore 结构上满足）。 */
export interface CopyReceiptAuthorizationStorePort {
  listCopyReceipts(): Promise<
    ReadonlyArray<{
      readonly receiptIdentifier: string;
      readonly authorizationIdentifier: string;
      readonly sourceProjectIdentifier: string;
      readonly sourceRevision: number;
      readonly sourceResourcePath: string;
      readonly targetProjectIdentifier: string;
      readonly targetResourcePath: string;
      readonly contentHash: string;
    }>
  >;
  listAuthorizations(filter?: {
    sourceProjectIdentifier?: string;
    targetProjectIdentifier?: string;
    receivingAgentInstanceId?: string;
  }): Promise<
    ReadonlyArray<{
      readonly authorizationIdentifier: string;
      readonly receivingAgentInstanceId?: string | null;
    }>
  >;
}

export type CrossProjectOperationKind = "read" | "import-copy";

export interface CrossProjectPathScope {
  pathPrefixes: string[];
}

export type CrossProjectPermissionDecision =
  | "allow-by-intersection"
  | "allow-by-preset-shared-scope"
  | "deny-wins"
  | "deny-out-of-preset-shared-scope"
  | "deny-target-does-not-receive"
  | "deny-outside-source-export"
  | "deny-outside-receiving-agent-permission"
  | "deny-ponder-readonly-only"
  | "ask-user";

export interface CrossProjectPermissionEvaluation {
  decision: CrossProjectPermissionDecision;
  isAllowed: boolean;
  isHumanDecisionRequired: boolean;
  detail: string;
}

export interface CopyReceiptSummaryEntry {
  receiptIdentifier: string;
  /** 面向人的标签：显式标注"副本"并给出来源项目、revision 与内容哈希。 */
  displayLabel: string;
  sourceProjectIdentifier: string;
  sourceRevision: number;
  sourceResourcePath: string;
  targetProjectIdentifier: string;
  targetResourcePath: string;
  contentHash: string;
  /**
   * 接收该副本的**具体同级个体**（由回执所属授权解析而来）。
   *
   * `null` = 该副本未限定接收个体（会话级/上层授权）。
   * 多同级个体必须可追溯、**不串数据**：按个体过滤时这是唯一依据。
   */
  receivingAgentInstanceId: string | null;
  isCopyOfExternalSource: true;
  isOriginal: false;
}

export interface CopyReceiptSummary {
  receipts: CopyReceiptSummaryEntry[];
  count: number;
}

export interface CopyReceiptSummaryFilter {
  sourceProjectIdentifier?: string;
  targetProjectIdentifier?: string;
  receivingAgentInstanceId?: string;
}

function isPathWithinScope(scope: CrossProjectPathScope, resourcePath: string): boolean {
  return scope.pathPrefixes.some(
    (prefix) => resourcePath === prefix.replace(/\/$/, "") || resourcePath.startsWith(prefix),
  );
}

export function evaluateEffectiveCrossProjectPermission(input: {
  sourceExportScope: CrossProjectPathScope;
  targetReceiveScope: CrossProjectPathScope;
  receivingAgentPermissionScope: CrossProjectPathScope;
  requestedResourcePath: string;
  mode: "ponder" | "assist" | "devolve";
  requestedOperationKind?: CrossProjectOperationKind;
  explicitDenyScopes?: CrossProjectPathScope[];
  requestedResourceIsDenied?: boolean;
  hasUserPresetDelegation?: boolean;
}): CrossProjectPermissionEvaluation {
  // 1) deny 优先
  if (input.requestedResourceIsDenied === true) {
    return {
      decision: "deny-wins",
      isAllowed: false,
      isHumanDecisionRequired: false,
      detail: "显式拒绝优先：即使其它侧允许也不放行",
    };
  }

  // 2) 思索模式：仅原有只读能力
  if (input.mode === "ponder" && input.requestedOperationKind === "import-copy") {
    return {
      decision: "deny-ponder-readonly-only",
      isAllowed: false,
      isHumanDecisionRequired: false,
      detail: "思索模式：跨项目 grant 不授予写入/执行；导入执行由获准执行层承担",
    };
  }

  // 3) 目标侧未声明可接收范围 → 不接收（默认 allow 不等于同意接收）
  if (input.targetReceiveScope.pathPrefixes.length === 0) {
    return {
      decision: "deny-target-does-not-receive",
      isAllowed: false,
      isHumanDecisionRequired: false,
      detail: "目标项目未声明可接收范围：默认 allow 不自动创建项目间共享关系",
    };
  }

  // 4) 三集合交集：分别识别是哪一侧挡住，给出**具体原因**
  const outsideScopes: string[] = [];
  if (!isPathWithinScope(input.sourceExportScope, input.requestedResourcePath)) {
    outsideScopes.push("来源可导出范围");
  }
  if (!isPathWithinScope(input.targetReceiveScope, input.requestedResourcePath)) {
    outsideScopes.push("目标可接收范围");
  }
  if (!isPathWithinScope(input.receivingAgentPermissionScope, input.requestedResourcePath)) {
    outsideScopes.push("接收 Agent 当前有效权限");
  }

  if (outsideScopes.length > 0) {
    // 放权模式：超出预设共享范围 → **不放行且无需人工介入**
    if (input.mode === "devolve") {
      return {
        decision: "deny-out-of-preset-shared-scope",
        isAllowed: false,
        isHumanDecisionRequired: false,
        detail:
          "放权模式：超出用户预设共享范围（" + outsideScopes.join("、") + "）→ 不放行",
      };
    }
    // 协同模式：超出范围 → 询问用户（不得自动放行）
    return {
      decision: "ask-user",
      isAllowed: false,
      isHumanDecisionRequired: true,
      detail: "超出范围（" + outsideScopes.join("、") + "）：需人工裁决",
    };
  }

  // 5) 三集合交集成立：按模式决定是否需人工介入
  if (input.mode === "assist" && input.hasUserPresetDelegation !== true) {
    return {
      decision: "ask-user",
      isAllowed: false,
      isHumanDecisionRequired: true,
      detail: "三集合交集成立，但协同模式未获用户预委托：仍需人工裁决",
    };
  }
  return {
    decision:
      input.hasUserPresetDelegation === true ? "allow-by-preset-shared-scope" : "allow-by-intersection",
    isAllowed: true,
    isHumanDecisionRequired: false,
    detail: "有效授权 = 来源可导出 ∩ 目标可接收 ∩ 接收 Agent 权限，三者均通过",
  };
}

export async function summarizeCopyReceipts(input: {
  store: CopyReceiptAuthorizationStorePort;
  filter?: CopyReceiptSummaryFilter;
}): Promise<CopyReceiptSummary> {
  const receipts = await input.store.listCopyReceipts();
  const authorizations = await input.store.listAuthorizations({});
  const receivingAgentByAuthorizationIdentifier = new Map<string, string | null>(
    authorizations.map((authorization) => [
      authorization.authorizationIdentifier,
      authorization.receivingAgentInstanceId ?? null,
    ]),
  );

  const filter = input.filter ?? {};
  const filteredReceipts = receipts
    .map((receipt) => ({
      receipt,
      receivingAgentInstanceId:
        receivingAgentByAuthorizationIdentifier.get(receipt.authorizationIdentifier) ?? null,
    }))
    .filter((entry) => {
      if (
        filter.sourceProjectIdentifier !== undefined &&
        entry.receipt.sourceProjectIdentifier !== filter.sourceProjectIdentifier
      ) {
        return false;
      }
      if (
        filter.targetProjectIdentifier !== undefined &&
        entry.receipt.targetProjectIdentifier !== filter.targetProjectIdentifier
      ) {
        return false;
      }
      if (
        filter.receivingAgentInstanceId !== undefined &&
        entry.receivingAgentInstanceId !== filter.receivingAgentInstanceId
      ) {
        return false;
      }
      return true;
    });

  return {
    count: filteredReceipts.length,
    receipts: filteredReceipts.map(({ receipt, receivingAgentInstanceId }) => ({
      receiptIdentifier: receipt.receiptIdentifier,
      displayLabel:
        "[副本] " +
        receipt.sourceProjectIdentifier +
        "@r" +
        String(receipt.sourceRevision) +
        " " +
        receipt.sourceResourcePath +
        " → " +
        receipt.targetProjectIdentifier +
        ":" +
        receipt.targetResourcePath +
        " (" +
        receipt.contentHash +
        ")",
      sourceProjectIdentifier: receipt.sourceProjectIdentifier,
      sourceRevision: receipt.sourceRevision,
      sourceResourcePath: receipt.sourceResourcePath,
      targetProjectIdentifier: receipt.targetProjectIdentifier,
      targetResourcePath: receipt.targetResourcePath,
      contentHash: receipt.contentHash,
      receivingAgentInstanceId,
      isCopyOfExternalSource: true,
      isOriginal: false,
    })),
  };
}
