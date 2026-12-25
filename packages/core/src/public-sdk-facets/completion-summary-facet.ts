/**
 * 主 Agent 完成汇总投递子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 deliverMainAgentCompletionSummary（行为/签名逐字保留）：子任务全终态后以
 * completion-summary 会话异步提交汇总回合；工作区根缺失时写 model-note 暴露事实。
 */
import type { AgentMode } from "../core/types.js";
import type { RunHistoryStore } from "../orchestration/run-history-store.js";
import type { PublicSessionState } from "../public-sdk-types.js";
import type { ConversationFacet } from "./conversation-facet.js";
import type { SubmissionFacet } from "./submission-facet.js";

type SubmitTaskInput = Parameters<SubmissionFacet["submitTask"]>[0];
type SubmitTaskResult = Awaited<ReturnType<SubmissionFacet["submitTask"]>>;

export interface CompletionSummaryFacetHost {
  readonly sessionStates: Map<string, PublicSessionState>;
  createSession(input: { sessionId: string; mode: AgentMode }): PublicSessionState;
  readonly runtime: {
    readonly controller: {
      getCurrentMode(): AgentMode;
      registerReviewMissionLink(
        reviewMissionIdentifier: string,
        parentMissionIdentifier: string,
        reviewRound: number,
      ): unknown;
    };
  };
  resolveProjectWorkspaceRootPath(projectIdentifier: string | null | undefined): Promise<string | undefined>;
  submitConversationTurn(
    input: Parameters<ConversationFacet["submitConversationTurn"]>[0],
  ): ReturnType<ConversationFacet["submitConversationTurn"]>;
  readonly stateDirectory: string | null;
  getSharedRunHistoryStore(): RunHistoryStore;
  submitTask(input: SubmitTaskInput): Promise<SubmitTaskResult>;
}

export class CompletionSummaryFacet {
  constructor(private readonly host: CompletionSummaryFacetHost) {}

async deliverMainAgentCompletionSummary(input: {
    readonly parentMissionIdentifier: string;
    readonly childMissionIdentifiers: ReadonlyArray<string>;
    readonly childOutcomes: ReadonlyArray<{
      missionIdentifier: string;
      status: "done" | "cancelled" | "blocked";
      readonly failureReason?: string | null;
    }>;
    readonly projectIdentifier: string | null;
    readonly conversationIdentifier: string | null;
    readonly mainAgentInstanceIdentifier: string | null;
    /** 父回合落盘的执行根：优先于运行时根解析，避免汇总 getProjectOverview 落到安装目录。 */
    readonly workspaceRootPath?: string;
    /** 启动恢复补扫触发的汇总（重启窗口期漏报）；提示词据此如实标注来源。 */
    readonly isPostRestartRecovery?: boolean;
  }): Promise<void> {
    const sessionId = "completion-summary";
    if (!this.host.sessionStates.has(sessionId)) {
      this.host.createSession({ sessionId, mode: this.host.runtime.controller.getCurrentMode() });
    }
    const outcomesText = input.childOutcomes
      .map((outcome) => {
        const base = `- ${outcome.missionIdentifier}：${outcome.status}`;
        return typeof outcome.failureReason === "string" && outcome.failureReason.trim() !== ""
          ? `${base}（机器记录失败原因：${outcome.failureReason.trim()}）`
          : base;
      })
      .join("\n");
    const prompt = [
      input.isPostRestartRecovery === true
        ? `你在软件重启前派发的任务组（父回合 ${input.parentMissionIdentifier}）的全部子任务已到达终态（本次为重启后的补汇报）：`
        : `你之前派发的任务组（父回合 ${input.parentMissionIdentifier}）的全部子任务已到达终态：`,
      outcomesText,
      "请只向用户做一次汇总回复：概述各子任务的最终状态与关键结果。",
      "引用子任务失败原因时必须以下方提供的事实为准，禁止推断或编造未提供的原因。",
      "禁止在回复正文中复述完成标记（如 ASTARRAY_TASK_COMPLETION_V1 控制行及其附带 JSON 负载）。",
      "不要委派新任务，不要调用任何任务委派/管理工具；若用户需要后续动作，等用户明确指示。",
    ].join("\n");
    const summaryWorkspaceRoot =
      typeof input.workspaceRootPath === "string" && input.workspaceRootPath.trim() !== ""
        ? input.workspaceRootPath
        : await this.host.resolveProjectWorkspaceRootPath(input.projectIdentifier);
    const submitted = await this.host.submitConversationTurn({
      sessionId,
      prompt,
      waitForReply: false,
      ...(summaryWorkspaceRoot !== undefined
        ? { workspaceRootPath: summaryWorkspaceRoot }
        : {}),
      ...(input.projectIdentifier === null
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === null
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.mainAgentInstanceIdentifier === null
        ? {}
        : { targetAgentInstanceIdentifier: input.mainAgentInstanceIdentifier }),
      targetAgentHierarchyLevel: 1,
    });
    // 根解析不到仍照常汇总（现状语义），但写 model-note 暴露工具基于登记根的事实，不再静默。
    if (summaryWorkspaceRoot === undefined && this.host.stateDirectory !== null) {
      const summaryMissionIdentifier =
        "missionIdentifier" in submitted && typeof submitted.missionIdentifier === "string"
          ? submitted.missionIdentifier
          : null;
      if (summaryMissionIdentifier !== null) {
        const nowIso = new Date().toISOString();
        await this.host.getSharedRunHistoryStore()
          .appendEvent({
            missionIdentifier: summaryMissionIdentifier,
            event: {
              eventIdentifier:
                "summary-workspace-root-missing:" + summaryMissionIdentifier + ":" + nowIso,
              kind: "model-note",
              recordedAtIso: nowIso,
              payloadJson: JSON.stringify({
                text: "工作区根未解析到，汇总工具基于登记根",
              }),
            },
          })
          .catch(() => undefined);
      }
    }
  }

async deliverAgentDelegatedChildrenReview(input: {
    readonly parentMissionIdentifier: string;
    readonly reviewRound: number;
    readonly ownerAgentInstanceIdentifier: string;
    readonly ownerHierarchyLevel: number;
    readonly childMissionIdentifiers: ReadonlyArray<string>;
    readonly childOutcomes: ReadonlyArray<{
      missionIdentifier: string;
      status: "done" | "cancelled" | "blocked";
      readonly failureReason?: string | null;
    }>;
    readonly projectIdentifier: string | null;
    readonly conversationIdentifier: string | null;
    readonly workspaceRootPath?: string;
    readonly isPostRestartRecovery?: boolean;
  }): Promise<{ readonly reviewMissionIdentifier: string | null }> {
    const sessionId = "agent-acceptance-review";
    if (!this.host.sessionStates.has(sessionId)) {
      this.host.createSession({ sessionId, mode: this.host.runtime.controller.getCurrentMode() });
    }
    const outcomesText = input.childOutcomes
      .map((outcome) => {
        const base = `- ${outcome.missionIdentifier}：${outcome.status}`;
        return typeof outcome.failureReason === "string" && outcome.failureReason.trim() !== ""
          ? `${base}（机器记录失败原因：${outcome.failureReason.trim()}）`
          : base;
      })
      .join("\n");
    const prompt = [
      `你此前交办的任务组（原任务 ${input.parentMissionIdentifier}）的子任务已全部到达终态（第 ${String(input.reviewRound)} 轮验收）：`,
      outcomesText,
      "请验收产物、决定返工（继续 agent_delegate）或收口。",
      "引用子任务失败原因时必须以下方提供的事实为准，禁止推断或编造未提供的原因；禁止在回复正文中复述完成标记。",
      "- 需要返工时：调用 agent_delegate / agent_spawn 派发具体返工子任务（返工子任务会挂回原任务名下，原任务继续待命）；完成派发后本轮验收即可结束。",
      "- 验收通过无需返工时：直接说明验收结论后收口，不要再调用 agent_spawn / agent_delegate 或新建下级，原任务将按本轮验收结果收口并向上汇报。",
    ].join("\n");
    const reviewWorkspaceRoot =
      typeof input.workspaceRootPath === "string" && input.workspaceRootPath.trim() !== ""
        ? input.workspaceRootPath
        : await this.host.resolveProjectWorkspaceRootPath(input.projectIdentifier);
    const submitted = await this.host.submitConversationTurn({
      sessionId,
      prompt,
      waitForReply: false,
      targetAgentInstanceIdentifier: input.ownerAgentInstanceIdentifier,
      targetAgentHierarchyLevel: input.ownerHierarchyLevel,
      // 1a 直入同步拿 mission id 建链接；1b 仍排队时带意图兜底；2 剔除会触发空序列重试的 taskSequenceStatus。
      controlPlane: true,
      excludeToolNames: ["taskSequenceStatus"],
      rollupLinkIntent: {
        waitingMissionIdentifier: input.parentMissionIdentifier,
        reviewRound: input.reviewRound,
      },
      ...(reviewWorkspaceRoot !== undefined ? { workspaceRootPath: reviewWorkspaceRoot } : {}),
      ...(input.projectIdentifier === null ? {} : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === null
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
    });
    const reviewMissionIdentifier =
      "missionIdentifier" in submitted && typeof submitted.missionIdentifier === "string"
        ? submitted.missionIdentifier
        : null;
    if (reviewMissionIdentifier !== null) {
      this.host.runtime.controller.registerReviewMissionLink(
        reviewMissionIdentifier,
        input.parentMissionIdentifier,
        input.reviewRound,
      );
    }
    return { reviewMissionIdentifier };
  }

async deliverMonitoringAgentTurn(input: {
    readonly projectIdentifier: string;
    readonly agentInstanceId: string | null;
    readonly prompt: string;
    readonly idempotencyKey: string;
  }): Promise<void> {
    const sessionId = "monitoring-delivery";
    if (!this.host.sessionStates.has(sessionId)) {
      this.host.createSession({ sessionId, mode: this.host.runtime.controller.getCurrentMode() });
    }
    const monitoringWorkspaceRoot = await this.host.resolveProjectWorkspaceRootPath(
      input.projectIdentifier,
    );
    await this.host.submitTask({
      sessionId,
      taskIdentifier:
        "monitoring-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
      prompt: input.prompt,
      projectIdentifier: input.projectIdentifier,
      ...(monitoringWorkspaceRoot !== undefined
        ? { workspaceRootPath: monitoringWorkspaceRoot }
        : {}),
      ...(input.agentInstanceId === null
        ? {}
        : { targetAgentInstanceIdentifier: input.agentInstanceId }),
      idempotencyKey: input.idempotencyKey,
    });
  }
}
