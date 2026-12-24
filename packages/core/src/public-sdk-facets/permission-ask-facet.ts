/**
 * 待决权限询问列表子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 listPendingPermissionAskRequests（行为/签名逐字保留）：按 owner 存档域聚合 pending 询问，
 * 安全预览在核心本地生成（脱敏 + 限长 + 敏感路径回退受控详情），owner 目录名必须解码。
 */
import { buildPermissionAskSafePreview } from "../orchestration/permission-ask-safe-preview.js";
import type {
  PermissionAskRequestRecord,
  PermissionAskRequestStore,
} from "../orchestration/permission-ask-request-store.js";
import { decodePathSegment } from "../orchestration/work-archive-store.js";

export interface PermissionAskFacetHost {
  assertOpen(): void;
  createPermissionAskRequestStore(): PermissionAskRequestStore;
  listAgentMemoryOwners(): Promise<string[]>;
  readonly permissionAskProjectRootPath: string;
  readonly runtime: {
    readonly controller: {
      queryMissionStatus(
        missionId: string,
      ): Promise<{ readonly summary?: { readonly projectIdentifier?: string | null } | null } | null | undefined>;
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
}
