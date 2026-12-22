/**
 * 13.2（2026-12-22）：**逐级授权路由**（纯逻辑，无 I/O）。
 *
 * 契约 §13.2：授权请求默认向直属上级发起；上级自身被授予的范围覆盖该请求时，
 * 由上级裁决（批准或拒绝）；不覆盖则逐级上报；到主 Agent 仍无人覆盖 ⇒ 用户通道。
 *
 * 本模块只回答一个问题：**这次授权请求应该由谁裁决**。
 * - 沿**创建关系**（createdBy）逐级向上，方向严格向上，成环/未知发送者即拒绝；
 * - 覆盖判定数据（每级被授予的工具范围）由调用方注入——本模块不猜默认值；
 * - 上级范围未知（null）按**不覆盖**处理（fail-closed 向上），不替任何级假装有权。
 */

export type PermissionAdjudicationRoute =
  | {
      readonly kind: "agent";
      /** 第一个覆盖该请求的上级（裁决人）。 */
      readonly superiorAgentInstanceId: string;
      /** 从直属上级到裁决人的完整链路（含裁决人；供气泡记录逐级路径）。 */
      readonly chain: ReadonlyArray<string>;
    }
  | {
      readonly kind: "user";
      /** 从直属上级到主层的完整链路（无人覆盖；供气泡记录逐级路径）。 */
      readonly chain: ReadonlyArray<string>;
    }
  | {
      readonly kind: "refused";
      readonly code: "unknown-sender" | "cycle-detected";
      readonly reason: string;
    };

const MAXIMUM_ADJUDICATION_DEPTH = 64;

export function resolvePermissionAdjudicationRoute(
  input: {
    readonly requestingAgentInstanceId: string;
    readonly requestedToolName: string;
  },
  deps: {
    /** 创建链：返回直属上级；null ⇒ 已到主层（主 Agent 创建者为空）。 */
    readonly resolveParentOf: (agentInstanceId: string) => string | null;
    /**
     * 该级**自身被授予**的工具范围（用于覆盖判定）。
     * null ⇒ 范围未知，按不覆盖处理（fail-closed 向上）。
     */
    readonly resolveGrantedToolNames: (
      agentInstanceId: string,
    ) => ReadonlyArray<string> | null;
  },
): PermissionAdjudicationRoute {
  const sender = input.requestingAgentInstanceId.trim();
  if (sender === "" || input.requestedToolName.trim() === "") {
    return {
      kind: "refused",
      code: "unknown-sender",
      reason: "请求方或请求工具名为空。",
    };
  }
  /** 发送者必须存在于创建链（哪怕它是主层）：上级或自身范围查得到才算已知。 */
  const senderIsKnown =
    deps.resolveParentOf(sender) !== null ||
    deps.resolveGrantedToolNames(sender) !== null;
  if (!senderIsKnown) {
    return {
      kind: "refused",
      code: "unknown-sender",
      reason: `请求方未登记：${sender}`,
    };
  }
  const chain: string[] = [];
  const visited = new Set<string>([sender]);
  let current = sender;
  for (let depth = 0; depth < MAXIMUM_ADJUDICATION_DEPTH; depth += 1) {
    const parent = deps.resolveParentOf(current);
    if (parent === null) {
      /** 已到主层仍无人覆盖 ⇒ 用户裁决通道。 */
      return { kind: "user", chain };
    }
    if (visited.has(parent)) {
      return {
        kind: "refused",
        code: "cycle-detected",
        reason: `创建关系成环：${[...visited, parent].join(" → ")}`,
      };
    }
    visited.add(parent);
    chain.push(parent);
    const granted = deps.resolveGrantedToolNames(parent);
    if (granted !== null && granted.includes(input.requestedToolName)) {
      return { kind: "agent", superiorAgentInstanceId: parent, chain };
    }
    current = parent;
  }
  return {
    kind: "refused",
    code: "cycle-detected",
    reason: `管理链超过上限（${String(MAXIMUM_ADJUDICATION_DEPTH)}），拒绝继续推断`,
  };
}
