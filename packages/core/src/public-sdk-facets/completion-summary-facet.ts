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

export interface CompletionSummaryFacetHost {
  readonly sessionStates: Map<string, PublicSessionState>;
  createSession(input: { sessionId: string; mode: AgentMode }): PublicSessionState;
  readonly runtime: {
    readonly controller: { getCurrentMode(): AgentMode };
  };
  resolveProjectWorkspaceRootPath(projectIdentifier: string | null | undefined): Promise<string | undefined>;
  submitConversationTurn(
    input: Parameters<ConversationFacet["submitConversationTurn"]>[0],
  ): ReturnType<ConversationFacet["submitConversationTurn"]>;
  readonly stateDirectory: string | null;
  getSharedRunHistoryStore(): RunHistoryStore;
}

export class CompletionSummaryFacet {
  constructor(private readonly host: CompletionSummaryFacetHost) {}

async deliverMainAgentCompletionSummary(input: {
    readonly parentMissionIdentifier: string;
    readonly childMissionIdentifiers: ReadonlyArray<string>;
    readonly childOutcomes: ReadonlyArray<{
      missionIdentifier: string;
      status: "done" | "cancelled" | "blocked";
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
      .map((outcome) => `- ${outcome.missionIdentifier}：${outcome.status}`)
      .join("\n");
    const prompt = [
      input.isPostRestartRecovery === true
        ? `你在软件重启前派发的任务组（父回合 ${input.parentMissionIdentifier}）的全部子任务已到达终态（本次为重启后的补汇报）：`
        : `你之前派发的任务组（父回合 ${input.parentMissionIdentifier}）的全部子任务已到达终态：`,
      outcomesText,
      "请只向用户做一次汇总回复：概述各子任务的最终状态与关键结果。",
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
}
