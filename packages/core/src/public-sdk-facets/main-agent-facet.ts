/**
 * 主 Agent 交互子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 从 `AstarrayApplicationFacade` 抽出三个方法（行为/签名/错误码逐字保留）：
 * - `planSecondaryTasks`：次级 Agent 任务规划；
 * - `runMainAgentDecision`：主 Agent 只读会话回合；
 * - `submitMainAgentReply`：主 Agent 回复落盘（历史事件 + mission 摘要）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import type { AgentRunPromptOrigin } from "../core/types.js";
import {
  parseDelegatedThinkingIntensity,
  type DelegatedThinkingIntensity,
} from "../orchestration/delegated-tool-scope.js";
import type { PlanningLayer } from "../orchestration/project-settings-store.js";
import { RunHistoryStore } from "../orchestration/run-history-store.js";
import { extractFirstJsonObject } from "../orchestration/json-object-extraction.js";
import type { InterjectionPort } from "../runtime/tool-loop.js";

/** 主 Agent 子门面所需的运行时窄接口（避免 facets 依赖 application 层）。 */
export interface MainAgentFacetRuntime {
  readonly controller: {
    runAgentPlanningTurn(input: {
      agentInstanceId: string;
      systemPrompt: string;
      userPrompt: string;
      promptOrigin?: AgentRunPromptOrigin;
    }): Promise<{ readonly answerText: string }>;
    runMainAgentDecision(
      prompt: string,
      options: {
        projectIdentifier?: string;
        requestedConversationIdentifier?: string;
        agentInstanceId?: string;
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

export interface MainAgentFacetHost {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  readonly runtime: MainAgentFacetRuntime;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
}

export class MainAgentFacet {
  constructor(private readonly host: MainAgentFacetHost) {}

async planSecondaryTasks(input: {
    readonly sessionId: string;
    readonly agentInstanceId: string;
    readonly description: string;
    /**
     * COMM-ENVELOPE P2（2026-12-17）：任务说明的**事实来源**。
     * 主 Agent 决策 JSON 派发 ⇒ 提供方 user 消息加来源头「来自上级 Agent…」；
     * 缺省 ⇒ 按用户直发（原文，与旧行为一致）。
     */
    readonly promptOrigin?: AgentRunPromptOrigin;
  }): Promise<
    ReadonlyArray<{
      readonly description: string;
      readonly targetTertiaryAgentInstanceIdentifier?: string;
      readonly allowedToolNames?: ReadonlyArray<string>;
      readonly thinkingIntensity?: DelegatedThinkingIntensity;
      /** 2026-12-21（V6 P0-3）：该子任务的执行路径（项目相对目录，边界声明）。 */
      readonly executionPath?: string;
      /** 2026-12-21（V6 P0-3）：该子任务可操作的文件清单（项目相对路径）。 */
      readonly assignedFileList?: ReadonlyArray<string>;
    }>
  > {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    const planning = await this.host.runtime.controller.runAgentPlanningTurn({
      agentInstanceId: input.agentInstanceId,
      systemPrompt:
        "你是次级 Agent。把上级任务细化成可执行子任务，不要自己执行。" +
        "只输出一行 JSON：{\"tasks\":[{\"description\":\"子任务说明\",\"targetTertiaryAgentInstanceIdentifier\":\"三级标识或空\",\"allowedToolNames\":[\"工具名\"],\"thinkingIntensity\":\"quick|standard|deep\",\"executionPath\":\"子任务可写入的项目相对目录\",\"assignedFileList\":[\"子任务可读写的项目相对文件/目录\"]}]}。" +
        "工具名必须来自你已知的工具目录；不要编造。" +
        "executionPath 与 assignedFileList 是你为三级执行者划定的边界：executionPath 圈定写入目录，assignedFileList 列出允许读写的具体文件或目录（前缀覆盖子树）；必须按子任务实际需要给出，不得省略——没有把握时把上级给的范围如实收窄转写。" +
        "thinkingIntensity 按子任务难度自分配：简单检索用 quick、常规用 standard、复杂攻坚用 deep；拿不准就写 standard。",
      userPrompt: input.description,
      /** COMM-ENVELOPE P2：来源透传（派发 ⇒ 提供方消息加来源头）。 */
      ...(input.promptOrigin === undefined ? {} : { promptOrigin: input.promptOrigin }),
    });
    const answer = planning.answerText;
    try {
      const jsonObjectText = extractFirstJsonObject(answer);
      if (jsonObjectText === null) return [];
      const parsed = JSON.parse(jsonObjectText) as { tasks?: unknown };
      if (!Array.isArray(parsed.tasks)) return [];
      return parsed.tasks
        .filter(
          (task): task is {
            description: string;
            targetTertiaryAgentInstanceIdentifier?: string;
            allowedToolNames?: ReadonlyArray<string>;
            thinkingIntensity?: unknown;
          } =>
            typeof task === "object" &&
            task !== null &&
            typeof (task as { description?: unknown }).description === "string" &&
            ((task as { description: string }).description.trim() !== ""),
        )
        .map((task) => {
          const thinkingIntensity = parseDelegatedThinkingIntensity(task.thinkingIntensity);
          const parsedTask = task as {
            description: string;
            targetTertiaryAgentInstanceIdentifier?: string;
            allowedToolNames?: ReadonlyArray<string>;
            thinkingIntensity?: unknown;
            executionPath?: unknown;
            assignedFileList?: unknown;
          };
          const executionPath =
            typeof parsedTask.executionPath === "string" &&
            parsedTask.executionPath.trim() !== ""
              ? parsedTask.executionPath.trim()
              : undefined;
          const assignedFileList = Array.isArray(parsedTask.assignedFileList)
            ? parsedTask.assignedFileList.filter(
                (member): member is string =>
                  typeof member === "string" && member.trim() !== "",
              )
            : undefined;
          return {
            description: task.description,
            ...(typeof task.targetTertiaryAgentInstanceIdentifier === "string" &&
            task.targetTertiaryAgentInstanceIdentifier.trim() !== ""
              ? {
                  targetTertiaryAgentInstanceIdentifier:
                    task.targetTertiaryAgentInstanceIdentifier.trim(),
                }
              : {}),
            ...(Array.isArray(task.allowedToolNames)
              ? {
                  allowedToolNames: task.allowedToolNames.filter(
                    (name): name is string => typeof name === "string",
                  ),
                }
              : {}),
            ...(thinkingIntensity === undefined ? {} : { thinkingIntensity }),
            ...(executionPath === undefined ? {} : { executionPath }),
            ...(assignedFileList === undefined || assignedFileList.length === 0
              ? {}
              : { assignedFileList }),
          };
        });
    } catch {
      return [];
    }
  }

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
    }>;
  }): Promise<{ readonly missionIdentifier: string; readonly taskIdentifier: string }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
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
      status: "done",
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
              ? { toolName: toolEvent.toolName, outputText: toolEvent.outputSummary }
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
}

