/**
 * 主 Agent 交互子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 从 `AstarrayApplicationFacade` 抽出两个方法（行为/签名/错误码逐字保留）：
 * - `runMainAgentDecision`：主 Agent 只读会话回合；
 * - `submitMainAgentReply`：主 Agent 回复落盘（历史事件 + mission 摘要）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { extractFirstJsonObject } from "../orchestration/json-object-extraction.js";
import type { PlanningLayer } from "../orchestration/project-settings-store.js";
import { RunHistoryStore } from "../orchestration/run-history-store.js";
import type { InterjectionPort } from "../runtime/tool-loop.js";

/** 主 Agent 子门面所需的运行时窄接口（避免 facets 依赖 application 层）。 */
export interface MainAgentFacetRuntime {
  readonly controller: {
    runMainAgentDecision(
      prompt: string,
      options: {
        projectIdentifier?: string;
        requestedConversationIdentifier?: string;
        agentInstanceId?: string;
        missionId?: string;
        conversationContext?: string;
        onInterimReply?: (reply: {
          readonly text: string;
          readonly kind: "answer" | "progress" | "ack";
        }) => Promise<void>;
        cancellationSignal?: AbortSignal;
        interjectionSource?: InterjectionPort;
        planningLayer?: PlanningLayer;
        onLengthContinuationNote?: (note: string) => Promise<void> | void;
      },
    ): Promise<{
      readonly answerText: string;
      readonly toolEvents: ReadonlyArray<{
        readonly toolName: string;
        readonly result: "success" | "error";
        readonly outputSummary: string;
      }>;
    }>;
  };
}

type MainAgentDelegationGroup = {
  title?: unknown;
  description?: unknown;
  targetSecondary?: unknown;
  executionPath?: unknown;
  assignedFileList?: unknown;
};

type MainAgentDelegationParseResult =
  | { readonly kind: "non-delegate" }
  | { readonly kind: "delegation"; readonly groups: ReadonlyArray<MainAgentDelegationGroup> }
  | { readonly kind: "invalid"; readonly errorMessage: string };

export interface MainAgentFacetHost {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  readonly runtime: MainAgentFacetRuntime;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
}

export class MainAgentFacet {
  constructor(private readonly host: MainAgentFacetHost) {}

async runMainAgentDecision(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly agentInstanceId?: string;
    readonly conversationContext?: string;
    /** R1-a（2026-12-15）：回合中段回复出口（replyToUser 工具的实际投递端）。 */
    readonly onInterimReply?: (reply: {
      readonly text: string;
      readonly kind: "answer" | "progress" | "ack";
    }) => Promise<void>;
    /** R1-b（2026-12-15）：外部取消信号（用户插话抢占）。 */
    readonly cancellationSignal?: AbortSignal;
    /** G4（2026-12-19）：用户插话源（与 cancellationSignal 二选一；异步路径装配）。 */
    readonly interjectionSource?: InterjectionPort;
    /** 分工策略（缺省 main；secondary = 规划下沉「规划者」次级的降级形态）。 */
    readonly planningLayer?: PlanningLayer;
    /** 2026-12-21（V6 验收 P0）：本回合任务级执行根（控制面工具解析用）。 */
    readonly workspaceRootPath?: string;
    /** 长度截断续跑诊断回调。 */
    readonly onLengthContinuationNote?: (note: string) => Promise<void> | void;
    readonly missionId?: string;
  }): Promise<{
    readonly answerText: string;
    readonly toolEvents: ReadonlyArray<{
      readonly toolName: string;
      readonly result: "success" | "error";
      readonly outputSummary: string;
    }>;
  }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    return await this.host.runtime.controller.runMainAgentDecision(input.prompt, {
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.workspaceRootPath === undefined
        ? {}
        : { workspaceRootPath: input.workspaceRootPath }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { requestedConversationIdentifier: input.conversationIdentifier }),
      ...(input.agentInstanceId === undefined
        ? {}
        : { agentInstanceId: input.agentInstanceId }),
      ...(input.missionId === undefined ? {} : { missionId: input.missionId }),
      ...(input.conversationContext === undefined
        ? {}
        : { conversationContext: input.conversationContext }),
      ...(input.onInterimReply === undefined
        ? {}
        : { deliverInterimReply: input.onInterimReply }),
      ...(input.cancellationSignal === undefined
        ? {}
        : { cancellationSignal: input.cancellationSignal }),
      ...(input.interjectionSource === undefined
        ? {}
        : { interjectionSource: input.interjectionSource }),
      ...(input.planningLayer === undefined ? {} : { planningLayer: input.planningLayer }),
      ...(input.onLengthContinuationNote === undefined
        ? {}
        : { onLengthContinuationNote: input.onLengthContinuationNote }),
    });
  }

async submitMainAgentReply(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly replyText: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    /** 可选：本主回合投递的目标 Agent 实例标识（有值才写入 summary）。 */
    readonly targetAgentInstanceIdentifier?: string;
    /** R1-a（2026-12-15）：回合中段经 replyToUser 发出的回复，按序落在最终回复之前。 */
    readonly interimReplies?: ReadonlyArray<{
      readonly text: string;
      readonly kind: "answer" | "progress" | "ack";
    }>;
    readonly toolEvents?: ReadonlyArray<{
      readonly toolName: string;
      readonly result: "success" | "error";
      readonly outputSummary: string;
      readonly argumentsJson?: string;
      readonly outputText?: string;
    }>;
    readonly forceBlockedReason?: string;
    readonly missionIdentifier?: string;
  }): Promise<{ readonly missionIdentifier: string; readonly taskIdentifier: string }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const { randomUUID } = await import("node:crypto");
    const { writeAtomicJson } = await import("../infra/atomic-json.js");
    const missionIdentifier = input.missionIdentifier ?? "mission-main-" + randomUUID().slice(0, 8);
    const nowIso = new Date().toISOString();
    const missionDirectory = path.join(this.host.stateDirectory, "missions", missionIdentifier);
    await fs.mkdir(missionDirectory, { recursive: true });
    await writeAtomicJson(path.join(missionDirectory, "summary.json"), {
      schemaVersion: 1,
      missionId: missionIdentifier,
      mode: "assist",
      prompt: input.prompt,
      createdAtIso: nowIso,
      status: input.forceBlockedReason === undefined ? "done" : "blocked",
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
      taskPlanningOutcome: "legacy-single-node",
    });
    const historyStore = new RunHistoryStore({ baseDirectory: this.host.stateDirectory });
    for (const toolEvent of input.toolEvents ?? []) {
      await historyStore.appendEvent({
        missionIdentifier,
        event: {
          eventIdentifier:
            "main-tool:" + missionIdentifier + ":" + toolEvent.toolName + ":" + nowIso,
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
    let interimSequence = 0;
    for (const interim of input.interimReplies ?? []) {
      interimSequence += 1;
      await historyStore.appendEvent({
        missionIdentifier,
        event: {
          eventIdentifier:
            "main-interim:" + missionIdentifier + ":" + nowIso + ":" + interimSequence,
          kind: "model-note",
          recordedAtIso: nowIso,
          payloadJson: JSON.stringify({ text: interim.text, kind: interim.kind, interim: true }),
        },
      });
    }
    if (input.forceBlockedReason !== undefined) {
      await historyStore.appendEvent({
        missionIdentifier,
        event: {
          eventIdentifier: "main-subordinate-gate:" + missionIdentifier + ":" + nowIso,
          kind: "model-note",
          recordedAtIso: nowIso,
          payloadJson: JSON.stringify({ text: "[完成门禁] " + input.forceBlockedReason }),
        },
      });
    }
    await historyStore.appendEvent({
      missionIdentifier,
      event: {
        eventIdentifier: "main-reply:" + missionIdentifier + ":" + nowIso,
        kind: "model-note",
        recordedAtIso: nowIso,
        payloadJson: JSON.stringify({ text: input.replyText }),
      },
    });
    return { missionIdentifier, taskIdentifier: "main-reply-" + missionIdentifier };
  }

async parseAndMaybeRetryMainAgentDelegation(input: {
    readonly raw: string;
    readonly firstDecision: {
      readonly toolEvents: ReadonlyArray<{
        readonly toolName: string;
        readonly result: "success" | "error";
        readonly outputSummary: string;
      }>;
    };
    readonly retryDecision: (correctedPrompt: string) => Promise<{
      readonly answerText: string;
      readonly toolEvents: ReadonlyArray<{
        readonly toolName: string;
        readonly result: "success" | "error";
        readonly outputSummary: string;
      }>;
    }>;
  }): Promise<{
    readonly groups: ReadonlyArray<MainAgentDelegationGroup>;
    readonly plainReplyText: string | null;
    readonly toolEvents: ReadonlyArray<{
      readonly toolName: string;
      readonly result: "success" | "error";
      readonly outputSummary: string;
    }>;
    readonly correctionDiagnostic: string | null;
  }> {
    const firstParsed = this.parseMainAgentDelegationGroups(input.raw);
    if (firstParsed.kind === "delegation") {
      return {
        groups: firstParsed.groups,
        plainReplyText: null,
        toolEvents: input.firstDecision.toolEvents,
        correctionDiagnostic: null,
      };
    }
    if (firstParsed.kind === "non-delegate") {
      return {
        groups: [],
        plainReplyText: input.raw,
        toolEvents: input.firstDecision.toolEvents,
        correctionDiagnostic: null,
      };
    }
    const correctedPrompt =
      "请只输出合法 JSON，不要追加任何尾注/标记、不要代码块围栏、不要输出解释散文。" +
      '若需要派发任务，输出 {"decision":"delegate","groups":[{"title":"标题","description":"说明"}]}（groups 非空数组）；若直接回答用户则输出普通自然语言文本。' +
      "\n上一轮解析错误：" +
      firstParsed.errorMessage.slice(0, 200);
    const retryDecision = await input.retryDecision(correctedPrompt);
    const retryRaw = retryDecision.answerText.trim();
    const retryParsed = this.parseMainAgentDelegationGroups(retryRaw);
    const outcomeLabel =
      retryParsed.kind === "delegation"
        ? "纠偏后委派解析成功"
        : retryParsed.kind === "invalid"
          ? "重跑后仍非合法委派，按普通回复处理"
          : "重跑后变为非委派，按普通回复处理";
    const correctionDiagnostic =
      "[委派纠偏] 首次形似委派但解析失败（" +
      firstParsed.errorMessage.slice(0, 120) +
      "），已纠偏重跑 1 次：" +
      outcomeLabel;
    const mergedToolEvents = [...input.firstDecision.toolEvents, ...retryDecision.toolEvents];
    if (retryParsed.kind === "delegation") {
      return {
        groups: retryParsed.groups,
        plainReplyText: null,
        toolEvents: mergedToolEvents,
        correctionDiagnostic,
      };
    }
    return {
      groups: [],
      plainReplyText: retryRaw === "" ? input.raw : retryRaw,
      toolEvents: mergedToolEvents,
      correctionDiagnostic,
    };
  }

parseMainAgentDelegationGroups(raw: string): MainAgentDelegationParseResult {
    const jsonObjectText = extractFirstJsonObject(raw);
    const looksLikeDelegation =
      raw.trimStart().startsWith("{") ||
      (raw.includes('"decision"') && raw.includes("delegate"));
    if (jsonObjectText === null) {
      return looksLikeDelegation
        ? { kind: "invalid", errorMessage: "未找到完整配平的 JSON 对象（可能未闭合或被截断）" }
        : { kind: "non-delegate" };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonObjectText) as unknown;
    } catch (error) {
      return looksLikeDelegation
        ? {
            kind: "invalid",
            errorMessage: error instanceof Error ? error.message : String(error),
          }
        : { kind: "non-delegate" };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { kind: "non-delegate" };
    }
    const record = parsed as { decision?: unknown; groups?: unknown };
    if (
      record.decision === "delegate" &&
      Array.isArray(record.groups) &&
      record.groups.length > 0
    ) {
      return { kind: "delegation", groups: record.groups as MainAgentDelegationGroup[] };
    }
    if (record.decision === "delegate") {
      return { kind: "invalid", errorMessage: "decision=delegate 但 groups 缺失、为空或非数组" };
    }
    return { kind: "non-delegate" };
  }
}

