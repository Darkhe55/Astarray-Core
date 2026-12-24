/**
 * 待决权限询问列表子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 listPendingPermissionAskRequests（行为/签名逐字保留）：按 owner 存档域聚合 pending 询问，
 * 安全预览在核心本地生成（脱敏 + 限长 + 敏感路径回退受控详情），owner 目录名必须解码。
 */
import {
  PermissionAskDecisionEntryService,
  type PermissionAskAuthorityPort,
} from "../orchestration/permission-ask-decision-entry.js";
import { buildPermissionAskEvent } from "../orchestration/permission-ask-event.js";
import { buildPermissionAskSafePreview } from "../orchestration/permission-ask-safe-preview.js";
import { PermissionAskRequestStore } from "../orchestration/permission-ask-request-store.js";
import type { PermissionAskRequestRecord } from "../orchestration/permission-ask-request-store.js";
import { decodePathSegment } from "../orchestration/work-archive-store.js";
import type { PublicAstarrayEvent } from "../public-sdk-types.js";

export interface PermissionAskFacetHost {
  assertOpen(): void;
  createPermissionAskRequestStore(): PermissionAskRequestStore;
  listAgentMemoryOwners(): Promise<string[]>;
  readonly permissionAskProjectRootPath: string;
  readonly stateDirectory: string | null;
  readonly permissionAskAuthorityPort: PermissionAskAuthorityPort;
  readonly permissionAskCsrfToken: string;
  emit(event: PublicAstarrayEvent): void;
  createPublicError(errorCode: string, message: string): Error;
  readonly runtime: {
    readonly controller: {
      queryMissionStatus(
        missionId: string,
      ): Promise<{ readonly summary?: { readonly projectIdentifier?: string | null } | null } | null | undefined>;
      recordUserPermissionDecisionPrecedent(input: {
        projectIdentifier: string;
        requesterAgentInstanceId: string;
        toolName: string;
        argumentsJson: string;
        decision: "allowed-once" | "denied";
      }): unknown;
    };
  };
}

export class PermissionAskFacet {
  constructor(private readonly host: PermissionAskFacetHost) {}

async listPendingPermissionAskRequests(): Promise<
    Array<
      PermissionAskRequestRecord & {
        ownerAgentInstanceId: string;
        /** 结构化安全预览（白名单字段；**绝不含原始 `argumentsJson`**）。 */
        preview: Record<string, unknown>;
        /** 由工具名推导的动作（create/overwrite/delete/read/…）。 */
        action: string;
        /** 发起 mission（由 owner 标识解析；非 worker 身份为 null）。 */
        missionIdentifier: string | null;
        /** 所属项目（读 mission summary；解析失败为 null——不伪造归属）。 */
        projectIdentifier: string | null;
      }
    >
  > {
    this.host.assertOpen();
    const store = this.host.createPermissionAskRequestStore();
    const results: Array<
      PermissionAskRequestRecord & {
        ownerAgentInstanceId: string;
        preview: Record<string, unknown>;
        action: string;
        missionIdentifier: string | null;
        projectIdentifier: string | null;
      }
    > = [];
    /** 同一 mission 的项目解析只读一次（pending 列表通常多条同 mission）。 */
    const projectIdentifierByMission = new Map<string, string | null>();
    const resolveProjectIdentifier = async (
      missionIdentifier: string | null,
    ): Promise<string | null> => {
      if (missionIdentifier === null) {
        return null;
      }
      const cached = projectIdentifierByMission.get(missionIdentifier);
      if (cached !== undefined) {
        return cached;
      }
      let resolved: string | null = null;
      try {
        const status = await this.host.runtime.controller.queryMissionStatus(missionIdentifier);
        resolved = status?.summary?.projectIdentifier ?? null;
      } catch {
        /** mission 已删/summary 不可读 ⇒ 未知项目（null），不伪造归属。 */
        resolved = null;
      }
      projectIdentifierByMission.set(missionIdentifier, resolved);
      return resolved;
    };
    for (const ownerDirectoryName of await this.host.listAgentMemoryOwners()) {
      /**
       * **必须解码**：存档域目录名是 `sanitizePathSegment(agentInstanceId)` 的**转义形式**
       * （`:` → `~003a`）。若把目录名原样当 `agentInstanceId` 返回，
       * GUI 拿它去裁决会**找不到该 Agent 的存档域**（身份不能往返）。
       */
      const ownerAgentInstanceId = decodePathSegment(ownerDirectoryName);
      /** owner 身份内嵌 mission：`worker:<missionIdentifier>:<taskIdentifier>:<instanceIndex>`。 */
      const ownerSegments = ownerAgentInstanceId.split(":");
      const missionIdentifier =
        ownerSegments[0] === "worker" &&
        typeof ownerSegments[1] === "string" &&
        ownerSegments[1].startsWith("mission-")
          ? ownerSegments[1]
          : null;
      const projectIdentifier = await resolveProjectIdentifier(missionIdentifier);
      for (const record of await store.listRequestsForOwner(ownerAgentInstanceId)) {
        if (record.status !== "pending") {
          continue;
        }
        /**
         * 界面所需的安全预览在**核心**本地生成（脱敏 + 限长 + 敏感路径回退受控详情），
         * 调用方（GUI/CLI）**不得**自行拼装或回传原始参数。
         */
        const safePreview = buildPermissionAskSafePreview({
          toolName: record.toolName,
          argumentsJson: record.argumentsJson,
          explanation: record.explanation,
          projectRootPath: this.host.permissionAskProjectRootPath,
        });
        results.push({
          ...record,
          ownerAgentInstanceId,
          preview: safePreview as unknown as Record<string, unknown>,
          action: safePreview.action,
          missionIdentifier,
          projectIdentifier,
        });
      }
    }
    return results;
  }

async registerPermissionAskRequest(input: {
    ownerAgentInstanceId: string;
    taskIdentifier: string;
    toolName: string;
    /** 精确参数：逐字保留（不得改写、不得截断）。 */
    argumentsJson: string;
    explanation: string;
    projectIdentifier: string;
    sessionIdentifier: string;
    projectRootPath?: string;
    lifetimeSeconds?: number;
  }): Promise<PermissionAskRequestRecord> {
    this.host.assertOpen();
    const record = await this.host.createPermissionAskRequestStore().registerRequest({
      ownerAgentInstanceId: input.ownerAgentInstanceId,
      taskIdentifier: input.taskIdentifier,
      toolName: input.toolName,
      argumentsJson: input.argumentsJson,
      explanation: input.explanation,
      ...(input.lifetimeSeconds === undefined
        ? {}
        : { lifetimeSeconds: input.lifetimeSeconds }),
    });
    const event = buildPermissionAskEvent({
      record,
      projectIdentifier: input.projectIdentifier,
      sessionIdentifier: input.sessionIdentifier,
      projectRootPath: input.projectRootPath ?? process.cwd(),
    });
    this.host.emit(event as unknown as PublicAstarrayEvent);
    return record;
  }

async decidePermissionAskRequest(input: {
    ownerAgentInstanceId: string;
    askIdentifier: string;
    decision: "allowed-once" | "denied";
    expectedRequestRevision: number;
    expectedOperationFingerprint: string;
    csrfToken: string;
    authenticatedAgentInstanceId: string;
    projectIdentifier: string;
    sessionIdentifier: string;
  }): Promise<{ record: PermissionAskRequestRecord }> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "permission-ask-unavailable",
        "应用未绑定状态目录，无法裁决权限询问",
      );
    }
    const store = new PermissionAskRequestStore({ baseDirectory: this.host.stateDirectory });
    // 本地权威记录：`askIdentifier` 反查发生在**同一 owner 的独立存档域**内。
    const requests = await store.listRequestsForOwner(input.ownerAgentInstanceId);
    const target = requests.find((record) => record.askIdentifier === input.askIdentifier);
    if (target === undefined) {
      throw this.host.createPublicError(
        "permission-ask-not-found",
        "未找到该权限询问请求，可能已被撤销或不属于该 Agent 的存档域",
      );
    }
    const service = new PermissionAskDecisionEntryService({
      requestStore: store,
      authorityPort: this.host.permissionAskAuthorityPort,
      projectRootPath: this.host.permissionAskProjectRootPath,
    });
    const outcome = await service.decidePermissionAsk({
      askIdentifier: input.askIdentifier,
      decision: input.decision,
      expectedRequestRevision: input.expectedRequestRevision,
      expectedOperationFingerprint: input.expectedOperationFingerprint,
      csrfToken: input.csrfToken,
      expectedCsrfToken: this.host.permissionAskCsrfToken,
      authenticatedAgentInstanceId: input.authenticatedAgentInstanceId,
      projectIdentifier: input.projectIdentifier,
      sessionIdentifier: input.sessionIdentifier,
    });
    // §13.10：用户卡片裁决回写惯例库（best-effort；记账失败不逆转已生效裁决，也不改变返回）。
    try {
      const ownerSegments = input.ownerAgentInstanceId.split(":");
      const missionIdentifier =
        ownerSegments[0] === "worker" &&
        typeof ownerSegments[1] === "string" &&
        ownerSegments[1].startsWith("mission-")
          ? ownerSegments[1]
          : null;
      if (missionIdentifier !== null) {
        let projectIdentifier: string | null = null;
        try {
          const status = await this.host.runtime.controller.queryMissionStatus(missionIdentifier);
          projectIdentifier = status?.summary?.projectIdentifier ?? null;
        } catch {
          projectIdentifier = null;
        }
        if (projectIdentifier !== null) {
          await this.host.runtime.controller.recordUserPermissionDecisionPrecedent({
            projectIdentifier,
            requesterAgentInstanceId: input.ownerAgentInstanceId,
            toolName: outcome.record.toolName,
            argumentsJson: outcome.record.argumentsJson,
            decision: input.decision,
          });
        }
      }
    } catch {
      // 惯例记账失败只丢一条先例，已生效的用户裁决照常返回。
    }
    return { record: outcome.record };
  }
}
