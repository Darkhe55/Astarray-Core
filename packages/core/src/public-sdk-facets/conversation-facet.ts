/**
 * 主 Agent 对话回合子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 submitConversationTurn（316 行；同步/异步回合、委派与直答分支逐字保留）。
 * 会话回合状态（mainAgentTurnsByConversation）与回合生命周期 helper 由 facade 经 host 端口提供；
 * 本文件不 import application / facade。
 */
import { promises as fs } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";

import { AgentProfileRegistry } from "../orchestration/agent-profile-registry.js";
import { ArtifactManifestStore } from "../orchestration/artifact-manifest-store.js";
import { formatConversationContext } from "../orchestration/conversation-context.js";
import {
  buildSubordinateDispatchCorrectionPrompt,
  evaluateSubordinateDispatchConsistency,
  parseDelegateGroupsFromAnswer,
} from "../orchestration/subordinate-dispatch-gate.js";
import { stripInternalCompletionMarkers } from "../core/completion-protocol.js";
import type { PlanningLayer } from "../orchestration/project-settings-store.js";
import type { RunHistoryStore } from "../orchestration/run-history-store.js";
import { InterjectionQueue } from "../runtime/interjection-queue.js";
import type { PublicAstarrayEvent } from "../public-sdk-types.js";
import type { MainAgentFacet } from "./main-agent-facet.js";
import type { SubmissionFacet } from "./submission-facet.js";

type ToolEvent = {
  readonly toolName: string;
  readonly result: "success" | "error";
  readonly outputSummary: string;
  readonly argumentsJson?: string;
  readonly outputText?: string;
};
type DelegationGroup = {
  title?: unknown;
  description?: unknown;
  targetSecondary?: unknown;
  executionPath?: unknown;
  assignedFileList?: unknown;
};
type DecisionInput = Parameters<MainAgentFacet["runMainAgentDecision"]>[0];
type DecisionResult = Awaited<ReturnType<MainAgentFacet["runMainAgentDecision"]>>;
type ReplyInput = Parameters<MainAgentFacet["submitMainAgentReply"]>[0];
type ReplyResult = Awaited<ReturnType<MainAgentFacet["submitMainAgentReply"]>>;
type SubmitTaskInput = Parameters<SubmissionFacet["submitTask"]>[0];
type SubmitTaskResult = Awaited<ReturnType<SubmissionFacet["submitTask"]>>;

export interface ConversationFacetHost {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  readonly stateDirectory: string | null;
  /** V19-P1-4 方案A：用户消息入口打码（命中片段入内存保险库后返回含合法占位符的文本；缺省/未装配原样返回）。 */
  readonly maskUserIngressText?: (text: string) => string;
  /** 无感更新 quiesce / 未激活门禁（可选）：主回合入口在模型/落盘/保险库写入前调用。 */
  readonly assertExecutionNotSuspended?: () => void;
  readonly mainAgentTurnsByConversation: Map<
    string,
    {
      readonly abortController: AbortController;
      readonly missionIdentifier: string;
      readonly interjectionQueue: InterjectionQueue;
    }
  >;
  recordUserInstructionGuidanceBestEffort(
    messageText: string,
    sessionProjectIdentifier: string | null,
  ): Promise<void>;
  submitTask(input: SubmitTaskInput): Promise<SubmitTaskResult>;
  tryExplicitMainAgentCommand(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly targetAgentInstanceIdentifier?: string;
  }): Promise<{
    readonly kind: "reply";
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly replyText: string;
  } | null>;
  mainAgentTurnKey(input: {
    readonly conversationIdentifier?: string;
    readonly projectIdentifier?: string;
  }): string;
  readPlanningLayer(projectIdentifier: string | undefined): Promise<PlanningLayer>;
  beginMainAgentTurnMission(input: {
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly targetAgentInstanceIdentifier?: string;
    readonly workspaceRootPath?: string;
  }): Promise<{ readonly missionIdentifier: string }>;
  runMainAgentTurnInBackground(
    input: {
      readonly sessionId: string;
      readonly prompt: string;
      readonly projectIdentifier?: string;
      readonly conversationIdentifier?: string;
      readonly workspaceRootPath?: string;
      readonly targetAgentInstanceIdentifier?: string;
    },
    missionIdentifier: string,
    turnKey: string,
    abortController: AbortController,
    planningLayer: PlanningLayer,
    interjectionQueue: InterjectionQueue,
  ): Promise<void>;
  abortMainAgentTurn(turnKey: string): void;
  loadConversationContext(
    conversationIdentifier: string | undefined,
    projectIdentifier?: string,
  ): Promise<string | undefined>;
  runMainAgentDecision(input: DecisionInput): Promise<DecisionResult>;
  parseAndMaybeRetryMainAgentDelegation(input: {
    readonly raw: string;
    readonly firstDecision: { readonly toolEvents: ReadonlyArray<ToolEvent> };
    readonly retryDecision: (correctedPrompt: string) => Promise<DecisionResult>;
  }): Promise<{
    readonly groups: ReadonlyArray<DelegationGroup>;
    readonly plainReplyText: string | null;
    readonly toolEvents: ReadonlyArray<ToolEvent>;
    readonly correctionDiagnostic: string | null;
  }>;
  submitMainAgentReply(input: ReplyInput): Promise<ReplyResult>;
  appendDelegationCorrectionRunHistory(missionIdentifier: string, diagnosticText: string): Promise<void>;
  appendLengthContinuationRunHistory(missionIdentifier: string, noteText: string): Promise<void>;
  dispatchMainAgentGroups(
    input: {
      readonly sessionId: string;
      readonly projectIdentifier?: string;
      readonly conversationIdentifier?: string;
      readonly workspaceRootPath?: string;
      readonly targetAgentInstanceIdentifier?: string;
    },
    groups: ReadonlyArray<DelegationGroup>,
  ): Promise<{
    readonly summaryText: string;
    readonly childMissionIdentifiers: ReadonlyArray<string>;
  }>;
  registerDelegatedChildrenAndCheckSummary(
    missionIdentifier: string,
    childMissionIdentifiers: ReadonlyArray<string>,
  ): Promise<unknown>;
  completeMainAgentTurnMission(input: {
    readonly missionIdentifier: string;
    readonly replyText: string;
    readonly toolEvents: ReadonlyArray<ToolEvent>;
    readonly forceBlockedReason?: string;
  }): Promise<void>;
  failMainAgentTurnMission(missionIdentifier: string, error: unknown): Promise<void>;
  interruptMainAgentTurnMission(missionIdentifier: string): Promise<void>;
  getSharedRunHistoryStore(): RunHistoryStore;
  nextLengthContinuationNoteSequence(): number;
  emit(event: PublicAstarrayEvent): void;
  nextEventIdempotencyId(): string;
  createPublicError(errorCode: string, message: string): Error;
}

export class ConversationFacet {
  constructor(private readonly host: ConversationFacetHost) {}

  private async applyCreatedSubordinateConsistencyRetry(input: {
    readonly raw: string;
    readonly firstOutcome: {
      readonly groups: ReadonlyArray<DelegationGroup>;
      readonly plainReplyText: string | null;
      readonly toolEvents: ReadonlyArray<ToolEvent>;
      readonly correctionDiagnostic: string | null;
    };
    readonly retryDecision: (correctedPrompt: string) => Promise<DecisionResult>;
  }): Promise<{
    readonly groups: ReadonlyArray<DelegationGroup>;
    readonly plainReplyText: string | null;
    readonly toolEvents: ReadonlyArray<ToolEvent>;
    readonly correctionDiagnostic: string | null;
  }> {
    if (input.firstOutcome.groups.length > 0) return input.firstOutcome;
    const initialGate = evaluateSubordinateDispatchConsistency({
      toolEvents: input.firstOutcome.toolEvents,
      replyText: input.firstOutcome.plainReplyText ?? input.raw,
    });
    if (initialGate.isAllowed) return input.firstOutcome;
    const retryDecision = await input.retryDecision(
      buildSubordinateDispatchCorrectionPrompt(input.firstOutcome.toolEvents),
    );
    const retryRaw = retryDecision.answerText.trim();
    const retryGroups = parseDelegateGroupsFromAnswer(retryRaw) ?? [];
    const mergedToolEvents = [...input.firstOutcome.toolEvents, ...retryDecision.toolEvents];
    const retryGate = evaluateSubordinateDispatchConsistency({
      toolEvents: mergedToolEvents,
      replyText: retryRaw,
      hasDispatchedGroups: retryGroups.length > 0,
      delegationGroups: retryGroups,
    });
    const isResolvedByGate = retryGroups.length > 0 || retryGate.isAllowed;
    const previousDiagnostic =
      input.firstOutcome.correctionDiagnostic === null
        ? ""
        : input.firstOutcome.correctionDiagnostic + "；";
    if (isResolvedByGate) {
      const isDelegatedOutcome =
        retryGroups.length > 0 || (retryGate.hasDelegated && retryGate.isAllowed);
      return {
        groups: retryGroups,
        plainReplyText: retryGroups.length > 0 ? null : retryRaw,
        toolEvents: mergedToolEvents,
        correctionDiagnostic:
          previousDiagnostic +
          (isDelegatedOutcome
            ? "[委派纠偏] 已创建下级但从未下派任务，已提示下派并重跑 1 次：纠偏后完成下派"
            : "[委派纠偏] 已创建下级但从未下派任务，已提示下派或显式豁免并重跑 1 次：已按 no-delegation 结构豁免"),
      };
    }
    return {
      groups: [],
      plainReplyText:
        retryRaw === "" ? (input.firstOutcome.plainReplyText ?? input.raw) : retryRaw,
      toolEvents: mergedToolEvents,
      correctionDiagnostic:
        previousDiagnostic +
        "[委派纠偏] 已创建下级但从未下派任务，已提示下派或显式豁免并重跑 1 次：仍未下派，交完成门禁判定",
    };
  }

async submitConversationTurn(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly workspaceRootPath?: string;
    readonly targetAgentInstanceIdentifier?: string;
    readonly targetAgentDisplayName?: string;
    readonly targetAgentHierarchyLevel?: number;
    readonly targetAgentParentIdentifier?: string | null;
    /**
     * P1（2026-12-15，全双工即发即答）：`false` ⇒ 主 Agent 模型回合异步受理——
     * 先落 running 状态的主回合 mission 信封并立即返回 `accepted`，
     * 决策/委派在后台完成后收尾（done + model-note；失败 ⇒ blocked + 失败说明）。
     * 缺省 `true`：保持同步等待回复的既有行为（TUI 等调用方不受影响）。
     */
    readonly waitForReply?: boolean;
    /** 控制面直入（透传给 L2/L3 submitTask 分支跳过指令窗口排队；主 Agent 分支不使用）。 */
    readonly controlPlane?: boolean;
    /** 透传给 L2/L3 submitTask 分支的 Worker 工具剔除名单。 */
    readonly excludeToolNames?: ReadonlyArray<string>;
    /** 透传给 L2/L3 submitTask 分支的待绑定验收 rollup 链接意图。 */
    readonly rollupLinkIntent?: { readonly waitingMissionIdentifier: string; readonly reviewRound: number };
  }): Promise<
    | {
        readonly kind: "reply";
        readonly missionIdentifier: string;
        readonly taskIdentifier: string;
        readonly replyText: string;
      }
    | {
        readonly kind: "delegated";
        readonly missionIdentifier: string;
        readonly taskIdentifier: string;
        readonly childMissionIdentifiers: ReadonlyArray<string>;
      }
    | {
        readonly kind: "task";
        readonly missionIdentifier: string | null;
        readonly taskIdentifier: string;
      }
    | {
        readonly kind: "accepted";
        readonly missionIdentifier: string;
        readonly taskIdentifier: string;
      }
  > {
    this.host.assertOpen();
    this.host.assertExecutionNotSuspended?.();
    this.host.requireSession(input.sessionId);
    /**
     * V19-P1-4 方案A：用户消息入口自动占位符化。在任何持久化（授意记录、回合信封、run-history、
     * 显式命令回复）与模型上下文、插话入队、下游 submitTask 之前替换 input.prompt，原文只进内存保险库。
     */
    input = { ...input, prompt: this.host.maskUserIngressText?.(input.prompt) ?? input.prompt };
    // §13.10 用户授意惯例：即发即弃，不阻塞也不改变会话回合结果。
    void this.host.recordUserInstructionGuidanceBestEffort(
      input.prompt,
      input.projectIdentifier ?? null,
    ).catch(() => {});
    /**
     * 目标层级优先以核心 AgentProfileRegistry 档案为准（GUI 可能只传目标 id 或传旧层级）；
     * 只有目标是 L1 主 Agent 才走主回合流，L2/L3 等持久个体走 submitTask 由其本人身份执行。
     */
    let targetHierarchyLevel = input.targetAgentHierarchyLevel;
    if (input.targetAgentInstanceIdentifier !== undefined && this.host.stateDirectory !== null) {
      const targetProfile = await new AgentProfileRegistry({ stateDirectory: this.host.stateDirectory })
        .get(input.targetAgentInstanceIdentifier)
        .catch(() => null);
      if (targetProfile !== null) targetHierarchyLevel = targetProfile.hierarchyLevel;
    }
    const isMainAgentTarget = targetHierarchyLevel === 1;
    if (!isMainAgentTarget) {
      const submitted = await this.host.submitTask({
        sessionId: input.sessionId,
        taskIdentifier: "gui-task-" + Date.now().toString(36),
        prompt: input.prompt,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : {
              targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier,
              ...(input.targetAgentDisplayName === undefined
                ? {}
                : { targetAgentDisplayName: input.targetAgentDisplayName }),
              ...(input.targetAgentHierarchyLevel === undefined
                ? {}
                : { targetAgentHierarchyLevel: input.targetAgentHierarchyLevel }),
              ...(input.targetAgentParentIdentifier === undefined
                ? {}
                : { targetAgentParentIdentifier: input.targetAgentParentIdentifier }),
            }),
        ...(input.controlPlane === undefined ? {} : { controlPlane: input.controlPlane }),
        ...(input.excludeToolNames === undefined ? {} : { excludeToolNames: input.excludeToolNames }),
        ...(input.rollupLinkIntent === undefined ? {} : { rollupLinkIntent: input.rollupLinkIntent }),
      });
      return {
        kind: "task",
        missionIdentifier: submitted.missionIdentifier ?? null,
        taskIdentifier: submitted.taskIdentifier,
      };
    }
    const explicitCommand = await this.host.tryExplicitMainAgentCommand(input);
    if (explicitCommand !== null) return explicitCommand;
    const turnKey = this.host.mainAgentTurnKey(input);
    const planningLayer = await this.host.readPlanningLayer(input.projectIdentifier);
    /**
     * P1（2026-12-15，全双工即发即答）：异步受理——同步路径下调用方要等
     * runMainAgentDecision 整轮模型调用跑完（GUI 用户实测：发送后长时间停
     * 「正在处理这条消息…」）。这里先落 running 主回合 mission 信封立即返回；
     * 决策/委派在后台收尾，回复与失败经 run-history 升格为气泡（GUI 轮询对账）。
     *
     * G4（2026-12-19）：同会话已有进行中的回合 ⇒ 话语入队续跑（不抢占）；
     * 无进行中回合 ⇒ 登记新回合（携带本键的插话队列）。
     */
    if (input.waitForReply === false) {
      const inFlight = this.host.mainAgentTurnsByConversation.get(turnKey);
      if (inFlight !== undefined) {
        /**
         * 回合进行中：话语入队，由工具循环在安全点补进上下文末尾续跑本回合。
         * 返回进行中回合的 mission——该回合的回复会经由同一 mission 的
         * run-history 对账升格为气泡，调用方无需感知差异。
         * 竞态兜底：后台回合若在入队前恰完成并注销，get 已返回 undefined
         * （走下方新回合路径）；入队与回合收尾的「排空 + 注销」同步段互斥，
         * 不存在"入了队却再无人排空"的窗口。
         */
        inFlight.interjectionQueue.enqueue(input.prompt);
        return {
          kind: "accepted",
          missionIdentifier: inFlight.missionIdentifier,
          taskIdentifier: "main-reply-" + inFlight.missionIdentifier,
        };
      }
      const envelope = await this.host.beginMainAgentTurnMission({
        prompt: input.prompt,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
      });
      const abortController = new AbortController();
      const interjectionQueue = new InterjectionQueue();
      this.host.mainAgentTurnsByConversation.set(turnKey, {
        abortController,
        missionIdentifier: envelope.missionIdentifier,
        interjectionQueue,
      });
      void this.host.runMainAgentTurnInBackground(
        input,
        envelope.missionIdentifier,
        turnKey,
        abortController,
        planningLayer,
        interjectionQueue,
      ).catch(() => undefined);
      return {
        kind: "accepted",
        missionIdentifier: envelope.missionIdentifier,
        taskIdentifier: "main-reply-" + envelope.missionIdentifier,
      };
    }
    /**
     * 同步路径（TUI 等）：调用方阻塞等待、无法在本回合内插话，保留 R1-b
     * 抢占语义——先打断同会话残留的后台回合，自身不登记。
     */
    this.host.abortMainAgentTurn(turnKey);
    const interimReplies: Array<{
      readonly text: string;
      readonly kind: "answer" | "progress" | "ack";
    }> = [];
    const lengthContinuationNotes: string[] = [];
    const conversationContext = await this.host.loadConversationContext(
      input.conversationIdentifier,
      input.projectIdentifier,
    );
    const syncTurnMissionIdentifier = "mission-main-" + randomUUID().slice(0, 8);
    const decision = await this.host.runMainAgentDecision({
      sessionId: input.sessionId,
      missionId: syncTurnMissionIdentifier,
      prompt: input.prompt,
      ...(conversationContext === undefined ? {} : { conversationContext }),
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.workspaceRootPath === undefined
        ? {}
        : { workspaceRootPath: input.workspaceRootPath }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { agentInstanceId: input.targetAgentInstanceIdentifier }),
      planningLayer,
      onInterimReply: async (reply) => {
        interimReplies.push(reply);
      },
      onLengthContinuationNote: (note) => {
        lengthContinuationNotes.push(note);
      },
    });
    const raw = decision.answerText.trim();
    if (raw === "" && decision.toolEvents.length === 0) {
      throw this.host.createPublicError(
        "main-agent-empty-reply",
        "主 Agent 没有返回内容。请重试；若持续为空，请检查当前模型账户是否可用。",
      );
    }
    // 模型跑完工具但未给最终文本时给占位说明，不把工具结果 JSON 原样当作给用户的回复。
    const delegationOutcomeBase = await this.host.parseAndMaybeRetryMainAgentDelegation({
      raw,
      firstDecision: decision,
      retryDecision: (correctedPrompt) =>
        this.host.runMainAgentDecision({
          sessionId: input.sessionId,
          missionId: syncTurnMissionIdentifier,
          prompt: correctedPrompt,
          ...(conversationContext === undefined ? {} : { conversationContext }),
          ...(input.projectIdentifier === undefined
            ? {}
            : { projectIdentifier: input.projectIdentifier }),
          ...(input.workspaceRootPath === undefined
            ? {}
            : { workspaceRootPath: input.workspaceRootPath }),
          ...(input.conversationIdentifier === undefined
            ? {}
            : { conversationIdentifier: input.conversationIdentifier }),
          ...(input.targetAgentInstanceIdentifier === undefined
            ? {}
            : { agentInstanceId: input.targetAgentInstanceIdentifier }),
          planningLayer,
          onLengthContinuationNote: (note) => {
            lengthContinuationNotes.push(note);
          },
        }),
    });
    const delegationOutcome = await this.applyCreatedSubordinateConsistencyRetry({
      raw,
      firstOutcome: delegationOutcomeBase,
      retryDecision: (correctedPrompt) =>
        this.host.runMainAgentDecision({
          sessionId: input.sessionId,
          missionId: syncTurnMissionIdentifier,
          prompt: correctedPrompt,
          ...(conversationContext === undefined ? {} : { conversationContext }),
          ...(input.projectIdentifier === undefined
            ? {}
            : { projectIdentifier: input.projectIdentifier }),
          ...(input.workspaceRootPath === undefined
            ? {}
            : { workspaceRootPath: input.workspaceRootPath }),
          ...(input.conversationIdentifier === undefined
            ? {}
            : { conversationIdentifier: input.conversationIdentifier }),
          ...(input.targetAgentInstanceIdentifier === undefined
            ? {}
            : { agentInstanceId: input.targetAgentInstanceIdentifier }),
          planningLayer,
          onLengthContinuationNote: (note) => {
            lengthContinuationNotes.push(note);
          },
        }),
    });
    if (delegationOutcome.groups.length === 0) {
      const plainReplyBase =
        raw === ""
          ? "已完成工具调用，详见执行过程。"
          : (delegationOutcome.plainReplyText ?? raw);
      const subordinateGate = evaluateSubordinateDispatchConsistency({
        toolEvents: delegationOutcome.toolEvents,
        replyText: plainReplyBase,
      });
      const forceBlockedReason = subordinateGate.reason;
      const plainReplyText =
        forceBlockedReason === null
          ? plainReplyBase
          : `${plainReplyBase}\n\n${forceBlockedReason}（完成门禁已将本任务标记为 blocked，未判完成。）`;
      const reply = await this.host.submitMainAgentReply({
        sessionId: input.sessionId,
        missionIdentifier: syncTurnMissionIdentifier,
        prompt: input.prompt,
        replyText: plainReplyText,
        ...(forceBlockedReason === null ? {} : { forceBlockedReason }),
        ...(interimReplies.length === 0 ? {} : { interimReplies }),
        ...(delegationOutcome.toolEvents.length === 0
          ? {}
          : { toolEvents: delegationOutcome.toolEvents }),
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
      });
      if (delegationOutcome.correctionDiagnostic !== null) {
        await this.host.appendDelegationCorrectionRunHistory(
          reply.missionIdentifier,
          delegationOutcome.correctionDiagnostic,
        );
      }
      for (const note of lengthContinuationNotes) {
        await this.host.appendLengthContinuationRunHistory(reply.missionIdentifier, note);
      }
      return { kind: "reply", ...reply, replyText: stripInternalCompletionMarkers(plainReplyText) };
    }
    const dispatched = await this.host.dispatchMainAgentGroups(input, delegationOutcome.groups);
    const subordinateGate = evaluateSubordinateDispatchConsistency({
      toolEvents: delegationOutcome.toolEvents,
      delegationGroups: delegationOutcome.groups,
      hasDispatchedGroups: dispatched.childMissionIdentifiers.length > 0,
    });
    const forceBlockedReason = subordinateGate.reason;
    const dispatchedReplyText =
      forceBlockedReason === null
        ? dispatched.summaryText
        : `${dispatched.summaryText}

${forceBlockedReason}（完成门禁已将本任务标记为 blocked，未判完成。）`;
    const summary = await this.host.submitMainAgentReply({
      sessionId: input.sessionId,
      missionIdentifier: syncTurnMissionIdentifier,
      prompt: input.prompt,
      replyText: dispatchedReplyText,
      ...(forceBlockedReason === null ? {} : { forceBlockedReason }),
      ...(interimReplies.length === 0 ? {} : { interimReplies }),
      ...(delegationOutcome.toolEvents.length === 0
        ? {}
        : { toolEvents: delegationOutcome.toolEvents }),
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { agentInstanceId: input.targetAgentInstanceIdentifier }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
    });
    if (delegationOutcome.correctionDiagnostic !== null) {
      await this.host.appendDelegationCorrectionRunHistory(
        summary.missionIdentifier,
        delegationOutcome.correctionDiagnostic,
      );
    }
    for (const note of lengthContinuationNotes) {
      await this.host.appendLengthContinuationRunHistory(summary.missionIdentifier, note);
    }
    // 子 mission 在父摘要之前创建，拿到父 mission id 后补登关系并核对一次全终态（含 blocked/failed/cancelled）。
    await this.host.registerDelegatedChildrenAndCheckSummary(
      summary.missionIdentifier,
      dispatched.childMissionIdentifiers,
    );
    if (forceBlockedReason !== null) {
      return {
        kind: "reply",
        ...summary,
        replyText: stripInternalCompletionMarkers(dispatchedReplyText),
      };
    }
    return {
      kind: "delegated",
      ...summary,
      childMissionIdentifiers: dispatched.childMissionIdentifiers,
    };
  }

  /** 读取会话历史上下文（从 public-sdk.ts 迁入，行为逐字保留）。 */
async loadConversationContext(
    conversationIdentifier: string | undefined,
    projectIdentifier?: string,
  ): Promise<string | undefined> {
    if (conversationIdentifier === undefined || this.host.stateDirectory === null) return undefined;
    const missionsDirectory = path.join(this.host.stateDirectory, "missions");
    let missionDirectories: string[];
    try {
      missionDirectories = await fs.readdir(missionsDirectory);
    } catch {
      return undefined;
    }
    const manifests =
      projectIdentifier === undefined || this.host.stateDirectory === null
        ? []
        : await new ArtifactManifestStore({ stateDirectory: this.host.stateDirectory })
            .list(projectIdentifier)
            .catch(() => []);
    const manifestsByMission = new Map(
      manifests
        .filter((manifest) => manifest.sourceMissionIdentifier !== null)
        .map((manifest) => [manifest.sourceMissionIdentifier!, manifest]),
    );
    const turns: Array<{
      missionIdentifier: string;
      role: "main" | "child";
      createdAtIso: string;
      prompt: string;
      reply: string;
      artifact?: {
        artifactIdentifier: string;
        title: string;
        summary: string;
        keyPoints: ReadonlyArray<string>;
        sectionTitles: ReadonlyArray<string>;
      };
    }> = [];
    for (const missionIdentifier of missionDirectories) {
      let summary: Record<string, unknown>;
      try {
        summary = JSON.parse(
          await fs.readFile(
            path.join(missionsDirectory, missionIdentifier, "summary.json"),
            "utf8",
          ),
        ) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (summary["conversationIdentifier"] !== conversationIdentifier) continue;
      /**
       * 2026-12-19（用户实测：新项目的新 Agent 注入旧项目历史）：
       * 会话标识可能跨项目误传（GUI 切到无任务的新项目时残留旧会话标识），
       * 只按会话过滤会把旧项目的 mission 历史带进新项目。
       * 调用方给了项目标识时，summary 显式属于**别的**项目 ⇒ 排除；
       * 缺 projectIdentifier 字段的旧数据按原行为保留（无法归因，不臆断）。
       */
      if (
        projectIdentifier !== undefined &&
        typeof summary["projectIdentifier"] === "string" &&
        summary["projectIdentifier"] !== projectIdentifier
      ) {
        continue;
      }
      const prompt = typeof summary["prompt"] === "string" ? summary["prompt"] : "";
      if (prompt.trim() === "") continue;
      let reply = "";
      try {
        const history = JSON.parse(
          await fs.readFile(
            path.join(this.host.stateDirectory, "run-history", missionIdentifier + ".json"),
            "utf8",
          ),
        ) as { segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }> };
        for (const segment of history.segments ?? []) {
          for (const event of segment.events ?? []) {
            if (event.kind !== "model-note" || typeof event.payloadJson !== "string") continue;
            try {
              const payload = JSON.parse(event.payloadJson) as { text?: unknown };
              if (typeof payload.text === "string" && payload.text.trim() !== "") {
                reply = stripInternalCompletionMarkers(payload.text);
              }
            } catch {
              // 单条损坏不阻塞上下文构建
            }
          }
        }
      } catch {
        continue;
      }
      const manifest = manifestsByMission.get(missionIdentifier);
      const role: "main" | "child" = missionIdentifier.startsWith("mission-main-")
        ? "main"
        : "child";
      if (reply.trim() === "" && manifest === undefined) continue;
      turns.push({
        missionIdentifier,
        role,
        createdAtIso: typeof summary["createdAtIso"] === "string" ? summary["createdAtIso"] : "",
        prompt,
        reply,
        ...(manifest === undefined
          ? {}
          : {
              artifact: {
                artifactIdentifier: manifest.artifactIdentifier,
                title: manifest.title,
                summary: manifest.summary,
                keyPoints: manifest.keyPoints,
                sectionTitles: manifest.sections.map((section) => section.title),
              },
            }),
      });
    }
    return formatConversationContext(turns);
  }

  /** 主 Agent 单回合执行（从 public-sdk.ts 迁入，行为逐字保留）。 */
async runOneMainAgentTurn(
    input: {
      readonly sessionId: string;
      readonly projectIdentifier?: string;
      readonly conversationIdentifier?: string;
      readonly workspaceRootPath?: string;
      readonly targetAgentInstanceIdentifier?: string;
    },
    prompt: string,
    missionIdentifier: string,
    abortController: AbortController,
    planningLayer: PlanningLayer,
    interjectionQueue: InterjectionQueue,
  ): Promise<void> {
    let interimSequence = 0;
    try {
      const conversationContext = await this.host.loadConversationContext(
        input.conversationIdentifier,
        input.projectIdentifier,
      );
      const decision = await this.host.runMainAgentDecision({
        sessionId: input.sessionId,
        missionId: missionIdentifier,
        prompt,
        ...(conversationContext === undefined ? {} : { conversationContext }),
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { agentInstanceId: input.targetAgentInstanceIdentifier }),
        planningLayer,
        cancellationSignal: abortController.signal,
        onLengthContinuationNote: (note) =>
          this.host.appendLengthContinuationRunHistory(missionIdentifier, note),
        /** G4：插话源——回合进行中的用户话语在模型调用前安全点补入上下文末尾。 */
        interjectionSource: interjectionQueue,
        /**
         * R1-a：replyToUser 的投递端 —— 中途回复**立即**落 run-history，
         * GUI 轮询对账后即升格为气泡，不等回合末。
         */
        onInterimReply: async (reply) => {
          if (this.host.stateDirectory === null) return;
          interimSequence += 1;
          const nowIso = new Date().toISOString();
          await this.host.getSharedRunHistoryStore().appendEvent({
            missionIdentifier,
            event: {
              eventIdentifier:
                "main-interim:" + missionIdentifier + ":" + nowIso + ":" + interimSequence,
              kind: "model-note",
              recordedAtIso: nowIso,
              payloadJson: JSON.stringify({
                text: reply.text,
                kind: reply.kind,
                interim: true,
              }),
            },
          });
        },
      });
      /** 决策期间插话已到达：回复作废走打断收尾（用户已有新回合，不出气泡）。 */
      if (abortController.signal.aborted) {
        await this.host.interruptMainAgentTurnMission(missionIdentifier);
        return;
      }
      const raw = decision.answerText.trim();
      if (raw === "" && decision.toolEvents.length === 0) {
        throw this.host.createPublicError(
          "main-agent-empty-reply",
          "主 Agent 没有返回内容。请重试；若持续为空，请检查当前模型账户是否可用。",
        );
      }
      const delegationOutcomeBase = await this.host.parseAndMaybeRetryMainAgentDelegation({
        raw,
        firstDecision: decision,
        retryDecision: (correctedPrompt) =>
          this.host.runMainAgentDecision({
            sessionId: input.sessionId,
            missionId: missionIdentifier,
            prompt: correctedPrompt,
            ...(conversationContext === undefined ? {} : { conversationContext }),
            ...(input.projectIdentifier === undefined
              ? {}
              : { projectIdentifier: input.projectIdentifier }),
            ...(input.workspaceRootPath === undefined
              ? {}
              : { workspaceRootPath: input.workspaceRootPath }),
            ...(input.conversationIdentifier === undefined
              ? {}
              : { conversationIdentifier: input.conversationIdentifier }),
            ...(input.targetAgentInstanceIdentifier === undefined
              ? {}
              : { agentInstanceId: input.targetAgentInstanceIdentifier }),
            planningLayer,
            cancellationSignal: abortController.signal,
            onLengthContinuationNote: (note) =>
              this.host.appendLengthContinuationRunHistory(missionIdentifier, note),
          }),
      });
      const delegationOutcome = await this.applyCreatedSubordinateConsistencyRetry({
        raw,
        firstOutcome: delegationOutcomeBase,
        retryDecision: (correctedPrompt) =>
          this.host.runMainAgentDecision({
            sessionId: input.sessionId,
            missionId: missionIdentifier,
            prompt: correctedPrompt,
            ...(conversationContext === undefined ? {} : { conversationContext }),
            ...(input.projectIdentifier === undefined
              ? {}
              : { projectIdentifier: input.projectIdentifier }),
            ...(input.workspaceRootPath === undefined
              ? {}
              : { workspaceRootPath: input.workspaceRootPath }),
            ...(input.conversationIdentifier === undefined
              ? {}
              : { conversationIdentifier: input.conversationIdentifier }),
            ...(input.targetAgentInstanceIdentifier === undefined
              ? {}
              : { agentInstanceId: input.targetAgentInstanceIdentifier }),
            planningLayer,
            cancellationSignal: abortController.signal,
            onLengthContinuationNote: (note) =>
              this.host.appendLengthContinuationRunHistory(missionIdentifier, note),
          }),
      });
      const groups = delegationOutcome.groups;
      const dispatched =
        groups.length === 0
          ? null
          : await this.host.dispatchMainAgentGroups(input, groups);
      const replyBase =
        dispatched !== null
          ? dispatched.summaryText
          : raw === ""
            ? "已完成工具调用，详见执行过程。"
            : (delegationOutcome.plainReplyText ?? raw);
      const subordinateGate = evaluateSubordinateDispatchConsistency({
        toolEvents: delegationOutcome.toolEvents,
        replyText: replyBase,
        delegationGroups: groups,
        hasDispatchedGroups:
          dispatched !== null && dispatched.childMissionIdentifiers.length > 0,
      });
      const forceBlockedReason = subordinateGate.reason;
      const replyText =
        forceBlockedReason === null
          ? replyBase
          : `${replyBase}\n\n${forceBlockedReason}（完成门禁已将本任务标记为 blocked，未判完成。）`;
      if (abortController.signal.aborted) {
        await this.host.interruptMainAgentTurnMission(missionIdentifier);
        return;
      }
      // 先落纠偏诊断与回合历史、再置 summary 终态，避免消费方看到 done 时 [委派纠偏] 尚未写盘。
      if (delegationOutcome.correctionDiagnostic !== null) {
        await this.host.appendDelegationCorrectionRunHistory(
          missionIdentifier,
          delegationOutcome.correctionDiagnostic,
        );
      }
      await this.host.completeMainAgentTurnMission({
        missionIdentifier,
        replyText,
        toolEvents: delegationOutcome.toolEvents,
        ...(forceBlockedReason === null ? {} : { forceBlockedReason }),
      });
      if (dispatched !== null) {
        // 委派子任务全部终态（含 blocked/failed/cancelled）后唤醒主 Agent 汇总；先落父 done 再核对。
        await this.host.registerDelegatedChildrenAndCheckSummary(
          missionIdentifier,
          dispatched.childMissionIdentifiers,
        );
      }
    } catch (error) {
      if (abortController.signal.aborted) {
        await this.host.interruptMainAgentTurnMission(missionIdentifier).catch(() => undefined);
      } else {
        await this.host.failMainAgentTurnMission(missionIdentifier, error).catch(() => undefined);
      }
    }
  }

async beginMainAgentTurnMission(input: {
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly targetAgentInstanceIdentifier?: string;
    readonly workspaceRootPath?: string;
  }): Promise<{ readonly missionIdentifier: string }> {
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const { randomUUID } = await import("node:crypto");
    const { writeAtomicJson } = await import("../infra/atomic-json.js");
    const missionIdentifier = "mission-main-" + randomUUID().slice(0, 8);
    const nowIso = new Date().toISOString();
    const missionDirectory = path.join(this.host.stateDirectory, "missions", missionIdentifier);
    await fs.mkdir(missionDirectory, { recursive: true });
    await writeAtomicJson(path.join(missionDirectory, "summary.json"), {
      schemaVersion: 1,
      missionId: missionIdentifier,
      mode: "assist",
      prompt: input.prompt,
      createdAtIso: nowIso,
      status: "running",
      statusUpdatedAtIso: nowIso,
      /** COMM-ENVELOPE P0：主回合 mission 的 prompt 就是用户原文，来源显式落盘。 */
      origin: { kind: "user" },
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
      ...(input.workspaceRootPath !== undefined && input.workspaceRootPath.trim() !== ""
        ? { workspaceRootPath: input.workspaceRootPath }
        : {}),
      taskPlanningOutcome: "legacy-single-node",
    });
    return { missionIdentifier };
  }

async runMainAgentTurnInBackground(
    input: {
      readonly sessionId: string;
      readonly prompt: string;
      readonly projectIdentifier?: string;
      readonly conversationIdentifier?: string;
      readonly workspaceRootPath?: string;
      readonly targetAgentInstanceIdentifier?: string;
    },
    missionIdentifier: string,
    turnKey: string,
    abortController: AbortController,
    planningLayer: PlanningLayer,
    interjectionQueue: InterjectionQueue,
  ): Promise<void> {
    let activeMissionIdentifier = missionIdentifier;
    let activePrompt = input.prompt;
    for (;;) {
      await this.runOneMainAgentTurn(
        input,
        activePrompt,
        activeMissionIdentifier,
        abortController,
        planningLayer,
        interjectionQueue,
      );
      /**
       * G4：回合收尾时队列仍非空 ⇒ 插话在回合结束后（或最后一次模型调用
       * 安全点之后）到达，本回合已没有注入机会；另起后续回合处理。
       * 被抢占（abort）时不再接力——抢占方（同步路径）已自带新话语。
       */
      const followUp = interjectionQueue.drainPendingInterjections();
      if (followUp.length === 0 || abortController.signal.aborted) {
        /** 只注销"自己"的登记；被抢占后注册表里已是新回合，不得误删。 */
        const registered = this.host.mainAgentTurnsByConversation.get(turnKey);
        if (registered?.missionIdentifier === activeMissionIdentifier) {
          this.host.mainAgentTurnsByConversation.delete(turnKey);
        }
        return;
      }
      activePrompt = followUp.join("\n");
      const envelope = await this.beginMainAgentTurnMission({
        prompt: activePrompt,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
      });
      activeMissionIdentifier = envelope.missionIdentifier;
      /**
       * 换棒：注册表指向后续回合（同一队列与同一 abortController）。
       * 换棒 await 期间新到达的插话仍入同一队列，由下一迭代收尾排空。
       */
      this.host.mainAgentTurnsByConversation.set(turnKey, {
        abortController,
        missionIdentifier: activeMissionIdentifier,
        interjectionQueue,
      });
    }
  }

async completeMainAgentTurnMission(input: {
    readonly missionIdentifier: string;
    readonly replyText: string;
    readonly toolEvents: ReadonlyArray<{
      readonly toolName: string;
      readonly result: "success" | "error";
      readonly outputSummary: string;
      readonly argumentsJson?: string;
      readonly outputText?: string;
    }>;
    readonly forceBlockedReason?: string;
  }): Promise<void> {
    if (this.host.stateDirectory === null) return;
    const { writeAtomicJson } = await import("../infra/atomic-json.js");
    const missionDirectory = path.join(this.host.stateDirectory, "missions", input.missionIdentifier);
    const summaryPath = path.join(missionDirectory, "summary.json");
    const nowIso = new Date().toISOString();
    let summary: Record<string, unknown>;
    try {
      summary = JSON.parse(await fs.readFile(summaryPath, "utf8")) as Record<string, unknown>;
    } catch {
      return;
    }
    /**
     * 2026-12-15（R1-b 测试实测竞态）：**先落 run-history，再置终态**。
     * 消费方（GUI 对账/测试轮询）以 summary 终态为"可读"信号；
     * 先写摘要会出现"终态可见但历史未落"的窗口。
     */
    const historyStore = this.host.getSharedRunHistoryStore();
    for (const toolEvent of input.toolEvents) {
      await historyStore.appendEvent({
        missionIdentifier: input.missionIdentifier,
        event: {
          eventIdentifier:
            "main-tool:" + input.missionIdentifier + ":" + toolEvent.toolName + ":" + nowIso,
          kind: toolEvent.result === "success" ? "tool-call" : "tool-failure",
          recordedAtIso: nowIso,
          payloadJson: JSON.stringify(
            toolEvent.result === "success"
              ? {
                  toolName: toolEvent.toolName,
                  outputText: toolEvent.outputText ?? toolEvent.outputSummary,
                  ...(toolEvent.argumentsJson === undefined
                    ? {}
                    : { argumentsJson: toolEvent.argumentsJson }),
                }
              : { toolName: toolEvent.toolName, failureReason: toolEvent.outputSummary },
          ),
        },
      });
    }
    await historyStore.appendEvent({
      missionIdentifier: input.missionIdentifier,
      event: {
        eventIdentifier: "main-reply:" + input.missionIdentifier + ":" + nowIso,
        kind: "model-note",
        recordedAtIso: nowIso,
        payloadJson: JSON.stringify({ text: input.replyText }),
      },
    });
    const finalStatus = input.forceBlockedReason === undefined ? "done" : "blocked";
    if (input.forceBlockedReason !== undefined) {
      await historyStore.appendEvent({
        missionIdentifier: input.missionIdentifier,
        event: {
          eventIdentifier: "main-subordinate-gate:" + input.missionIdentifier + ":" + nowIso,
          kind: "model-note",
          recordedAtIso: nowIso,
          payloadJson: JSON.stringify({ text: "[完成门禁] " + input.forceBlockedReason }),
        },
      });
    }
    await writeAtomicJson(summaryPath, {
      ...summary,
      status: finalStatus,
      statusUpdatedAtIso: nowIso,
    });
    // summary 已落终态（run-history 先于 summary 落盘）后发布主回合终态事件，供订阅方触发对账。
    this.host.emit({
      eventType: "main-turn-finished",
      missionIdentifier: input.missionIdentifier,
      status: finalStatus,
      revision: 1,
      idempotencyId: this.host.nextEventIdempotencyId(),
    });
  }

async failMainAgentTurnMission(
    missionIdentifier: string,
    error: unknown,
  ): Promise<void> {
    if (this.host.stateDirectory === null) return;
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    const isContentFiltered =
      typeof error === "object" &&
      error !== null &&
      (error as { errorCode?: unknown }).errorCode === "provider-content-filtered";
    const { writeAtomicJson } = await import("../infra/atomic-json.js");
    const missionDirectory = path.join(this.host.stateDirectory, "missions", missionIdentifier);
    const summaryPath = path.join(missionDirectory, "summary.json");
    const nowIso = new Date().toISOString();
    let summary: Record<string, unknown>;
    try {
      summary = JSON.parse(await fs.readFile(summaryPath, "utf8")) as Record<string, unknown>;
    } catch {
      return;
    }
    /** 与 done 收尾同一纪律：先落历史，再置终态（消费方以终态为可读信号）。 */
    await this.host.getSharedRunHistoryStore().appendEvent({
      missionIdentifier,
      event: {
        eventIdentifier: "main-reply-failed:" + missionIdentifier + ":" + nowIso,
        kind: "model-note",
        recordedAtIso: nowIso,
        payloadJson: JSON.stringify({
          text: isContentFiltered
            ? "供应商内容过滤中断（非任务本身失败，不会自动重发相同提示词）：" + reason + "。请调整措辞或拆分任务后重试。"
            : "主 Agent 应答失败：" + reason + "。这条消息未得到有效处理，请重发。",
        }),
      },
    });
    await writeAtomicJson(summaryPath, {
      ...summary,
      status: "blocked",
      statusUpdatedAtIso: nowIso,
    });
    // 先落 run-history 与 blocked summary，再发 blocked 终态事件（与 done 收尾同一可读信号纪律）。
    this.host.emit({
      eventType: "main-turn-finished",
      missionIdentifier,
      status: "blocked",
      revision: 1,
      idempotencyId: this.host.nextEventIdempotencyId(),
    });
  }

async interruptMainAgentTurnMission(missionIdentifier: string): Promise<void> {
    if (this.host.stateDirectory === null) return;
    const { writeAtomicJson } = await import("../infra/atomic-json.js");
    const missionDirectory = path.join(this.host.stateDirectory, "missions", missionIdentifier);
    const summaryPath = path.join(missionDirectory, "summary.json");
    const nowIso = new Date().toISOString();
    let summary: Record<string, unknown>;
    try {
      summary = JSON.parse(await fs.readFile(summaryPath, "utf8")) as Record<string, unknown>;
    } catch {
      return;
    }
    /** 与 done/失败收尾同一纪律：先落历史，再置终态。 */
    await this.host.getSharedRunHistoryStore().appendEvent({
      missionIdentifier,
      event: {
        eventIdentifier: "main-reply-interrupted:" + missionIdentifier + ":" + nowIso,
        kind: "model-note",
        recordedAtIso: nowIso,
        payloadJson: JSON.stringify({
          text: "[打断] 该回合被新消息打断，未产出回复。",
        }),
      },
    });
    await writeAtomicJson(summaryPath, {
      ...summary,
      status: "blocked",
      statusUpdatedAtIso: nowIso,
    });
  }

async appendLengthContinuationRunHistory(
    missionIdentifier: string,
    noteText: string,
  ): Promise<void> {
    if (this.host.stateDirectory === null) return;
    const sequence = this.host.nextLengthContinuationNoteSequence();
    const nowIso = new Date().toISOString();
    await this.host.getSharedRunHistoryStore()
      .appendEvent({
        missionIdentifier,
        event: {
          eventIdentifier:
            "length-continuation:" +
            missionIdentifier +
            ":" +
            nowIso +
            ":" +
            String(sequence),
          kind: "model-note",
          recordedAtIso: nowIso,
          payloadJson: JSON.stringify({ text: noteText }),
        },
      })
      .catch(() => undefined);
  }

async appendDelegationCorrectionRunHistory(
    missionIdentifier: string,
    diagnosticText: string,
  ): Promise<void> {
    if (this.host.stateDirectory === null) return;
    await this.host.getSharedRunHistoryStore()
      .appendEvent({
        missionIdentifier,
        event: {
          eventIdentifier:
            "delegation-correction:" + missionIdentifier + ":" + String(Date.now()),
          kind: "model-note",
          recordedAtIso: new Date().toISOString(),
          payloadJson: JSON.stringify({ text: diagnosticText }),
        },
      })
      .catch(() => undefined);
  }
}
