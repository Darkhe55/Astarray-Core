/**
 * P2 续（2026-11-29）：**人工核验（GUI-01-R-03b）子门面**。
 *
 * 从 `public-sdk.ts` 抽出两个方法：
 * - `listPendingVerifications`（跨 Agent 汇总待追认任务，按 owner/task 排序）；
 * - `recordVerificationDecision`（签收绑定上下文图 revision；节点非关闭态 ⇒ `verification-entry-stale`，
 *   不把陈旧条目变成 500）。
 *
 * 行为逐字保留（错误码/文案/顺序）；宿主以窄接口注入运行时存储、身份目录与错误构造。
 */
import { CLOSED_CONTEXT_NODE_STATES } from "../orchestration/local-context-graph-store.js";
import type { LocalContextGraphStore } from "../orchestration/local-context-graph-store.js";
import type { ContextClosureCapsuleStore } from "../orchestration/context-closure-capsule-store.js";
import type { HumanVerificationController } from "../orchestration/human-verification-controller.js";
import type {
  PublicPendingVerification,
  PublicVerificationDecisionResult,
} from "../public-sdk-types.js";

export interface VerificationFacetHost {
  assertOpen(): void;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
  /** `DomainError` ⇒ 公开错误；其他错误 ⇒ null（调用方原样重抛）。 */
  toPublicError(error: unknown): Error | null;
  /** 已存在的 Agent 记忆目录名（排序去重由调用方保证）。 */
  listAgentMemoryOwners(): Promise<string[]>;
  readonly humanVerificationController: HumanVerificationController;
  readonly contextClosureCapsuleStore: ContextClosureCapsuleStore;
  readonly contextGraphStore: LocalContextGraphStore;
}

export class VerificationFacet {
  constructor(private readonly host: VerificationFacetHost) {}

  async listPendingVerifications(): Promise<PublicPendingVerification[]> {
    this.host.assertOpen();
    const pending: PublicPendingVerification[] = [];
    for (const ownerAgentInstanceId of await this.host.listAgentMemoryOwners()) {
      const tasks =
        await this.host.humanVerificationController.listDeferredVerificationTasks(
          ownerAgentInstanceId,
        );
      for (const task of tasks) {
        pending.push({
          ownerAgentInstanceId,
          taskIdentifier: task.taskIdentifier,
          contextNodeIdentifier: task.contextNodeIdentifier,
          contextGraphRevision: task.contextGraphRevision,
          humanSteps: task.humanSteps,
          risks: [...task.risks],
          artifactOrCommitReferences: [...task.artifactOrCommitReferences],
          automaticTestReferences: [...task.automaticTestReferences],
          createdAtIso: task.createdAtIso,
        });
      }
    }
    return pending.sort((left, right) => {
      if (left.ownerAgentInstanceId !== right.ownerAgentInstanceId) {
        return left.ownerAgentInstanceId.localeCompare(right.ownerAgentInstanceId);
      }
      return left.taskIdentifier.localeCompare(right.taskIdentifier);
    });
  }

  /**
   * GUI-01-R-03b：人工裁决（签收/否决）。
   * 任务必须属于给定 owner（跨 Agent 访问一律拒绝）；签收绑定上下文图 revision，
   * 图已前进时以 `stale-revision` 失败而不是覆盖。
   */
  async recordVerificationDecision(input: {
    ownerAgentInstanceId: string;
    taskIdentifier: string;
    decision: "accepted" | "rejected";
    reason?: string;
  }): Promise<PublicVerificationDecisionResult> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "verification-unavailable",
        "应用未绑定状态目录，无法裁决核验任务",
      );
    }
    const task =
      await this.host.humanVerificationController.readDeferredVerificationTask(
        input.ownerAgentInstanceId,
        input.taskIdentifier,
      );
    if (task === null) {
      throw this.host.createPublicError(
        "verification-not-found",
        "待追认任务不存在或不属于该 Agent: " + input.taskIdentifier,
      );
    }
    const capsules =
      await this.host.contextClosureCapsuleStore.listCapsules(
        input.ownerAgentInstanceId,
      );
    const capsule = capsules.find(
      (candidate) => candidate.contentHash === task.closureCapsuleHash,
    );
    if (capsule === undefined) {
      throw this.host.createPublicError(
        "verification-context-missing",
        "未找到待追认任务对应的关闭胶囊: " + input.taskIdentifier,
      );
    }
    const graph = await this.host.contextGraphStore.readGraph(
      input.ownerAgentInstanceId,
      capsule.missionId,
    );
    if (graph === null) {
      throw this.host.createPublicError(
        "context-graph-not-found",
        "上下文图不存在，拒绝裁决: " + capsule.missionId,
      );
    }
    /**
     * **2026-10-10 修复（真实用户报告「裁决失败：internal-error」）**：
     * 陈旧条目（节点已 `reopened`，非关闭态）必须给出稳定业务错误码，而不是 500。
     */
    const decisionNode = graph.nodes.find(
      (node) => node.contextNodeIdentifier === task.contextNodeIdentifier,
    );
    if (
      decisionNode === undefined ||
      !CLOSED_CONTEXT_NODE_STATES.includes(decisionNode.state)
    ) {
      throw this.host.createPublicError(
        "verification-entry-stale",
        "该待追认项已失效（节点当前状态为 " +
          (decisionNode?.state ?? "不存在") +
          "，非已关闭态，无法再裁决）: " +
          input.taskIdentifier,
      );
    }
    try {
      if (input.decision === "accepted") {
        const acceptance =
          await this.host.humanVerificationController.recordUserAcceptance({
            ownerAgentInstanceId: input.ownerAgentInstanceId,
            contextGraphRevision: task.contextGraphRevision,
            currentContextGraphRevision: graph.revision,
            nodeIdentifiers: [task.contextNodeIdentifier],
            summaryHash: task.closureCapsuleHash,
            userId: "authenticated-user",
          });
        return {
          ownerAgentInstanceId: input.ownerAgentInstanceId,
          taskIdentifier: input.taskIdentifier,
          decision: "accepted",
          acceptanceIdentifier: acceptance.acceptanceIdentifier,
          reopenedNodeIdentifiers: [],
        };
      }
      const rejection =
        await this.host.humanVerificationController.recordUserRejection({
          ownerAgentInstanceId: input.ownerAgentInstanceId,
          graphIdentifier: capsule.missionId,
          allNodeIdentifiers: [task.contextNodeIdentifier],
          reason: input.reason ?? "认证用户否决",
        });
      return {
        ownerAgentInstanceId: input.ownerAgentInstanceId,
        taskIdentifier: input.taskIdentifier,
        decision: "rejected",
        acceptanceIdentifier: null,
        reopenedNodeIdentifiers: [...rejection.reopenedNodeIdentifiers],
      };
    } catch (error) {
      const publicError = this.host.toPublicError(error);
      if (publicError !== null) throw publicError;
      throw error;
    }
  }
}
