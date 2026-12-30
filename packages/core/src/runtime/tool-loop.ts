/**
 * 工具执行循环（T07）。
 * 驱动 runtime 的多次迭代：文本增量累积 → 工具调用经 ToolPort 执行 →
 * 结果回填 → 再次调用 runtime，直到 success/error/cancelled 或达到最大迭代数。
 */
import { createHash } from "node:crypto";
import type { RequestLifecycleEvent } from "../core/types.js";
import type { AgentEvent } from "../core/events.js";
import { TASK_COMPLETION_MARKER } from "../core/completion-protocol.js";
// DIAG-01（第 85 轮）：复用**既有**的"执行前拒绝"判定，拒绝不得记成故障
import { isExecutionRefusalErrorCode } from "../tools/policy-wrapper.js";
import { canonicalizeToolArguments } from "../core/permission-policy.js";
import { extractToolCallAnnotations } from "./tool-call-annotations.js";
// DIAG-01（第 86 轮）：Provider 失败要带**稳定错误码**上报（而不是自由文本）
import { DomainError } from "../core/errors.js";
import type {
  AgentRunInput,
  ToolCallResult,
  ToolDescriptor,
  ToolPort,
} from "../core/types.js";
import type { AgentRuntime } from "../core/types.js";
import type {
  AppliedGuidance,
  GuidanceSafePointKind,
} from "../runtime-guidance/guidance-control-queue.js";

/**
 * GUIDE-01-02：安全点端口。运行中的任务在模型调用前与每次工具执行前消费控制队列；
 * 消费发生在循环内，**不等整链结束**。
 */
export interface GuidanceSafePointPort {
  consumeAtSafePoint(input: {
    safePointKind: GuidanceSafePointKind;
    iterationCount: number;
    toolName?: string;
  }): Promise<AppliedGuidance[]>;
}

/**
 * TOOL-INDEX-01 二期（2026-12-13）：**索引式工具面**（上下文面接线）。
 *
 * 缺省关闭（行为逐字不变）。开启后：首轮只向 provider 声明常驻集
 * （initialToolNames；必须全部落在候选集内，否则 fail-closed），其余候选
 * 工具经 activatorToolName（缺省 "describeTools"）按需激活 —— 激活成功的
 * 名称进入声明集，下一轮迭代起对该 provider 可见。调用候选集内但尚未
 * 激活的工具 ⇒ 不执行，返回 tool-not-loaded 引导（拒绝语义，无副作用、
 * 不上报诊断）；候选集外的名称维持既有未知工具处理。
 */
export interface IndexedToolSurfaceOptions {
  /** 首轮即声明的常驻工具名（通常含 searchTools/describeTools 与少量核心工具）。 */
  readonly initialToolNames: readonly string[];
  /** 可激活的全量候选（= 权限允许的完整面；索引模式下不首轮声明）。 */
  readonly candidateDescriptors: readonly ToolDescriptor[];
  /** 命中后激活的工具名（缺省 "describeTools"）。 */
  readonly activatorToolName?: string;
  /** 别名 → 代表元（返回 null 表示未知名；缺省恒等）。 */
  readonly resolveToolName?: (name: string) => string | null;
}

export interface ToolLoopOptions {
  runtime: AgentRuntime;
  toolPort: ToolPort;
  maxLoopIterations: number;
  cancellationSignal: AbortSignal;
  /** 索引式工具面（可选；缺省 ⇒ 全量声明，行为逐字不变）。 */
  indexedToolSurface?: IndexedToolSurfaceOptions;
  /**
   * 覆盖工具结果消息形态（默认已按 OpenAI Chat Completions 规范构造
   * `role="tool"` + `tool_call_id`；仅在特殊 provider 适配时覆盖）。
   */
  buildToolResultMessage?: (
    callId: string,
    toolName: string,
    result: ToolCallResult,
  ) => unknown;
  /** GUIDE-01-02：安全点消费端口（缺省表示不接受运行中指导）。 */
  guidanceSafePointPort?: GuidanceSafePointPort;
  /** 指导应用回执（用于写工作存档/审计；不改变控制流）。 */
  onGuidanceApplied?: (application: AppliedGuidance) => void;
  /**
   * G4（2026-12-19，UTLA §6.1）：用户插话端口（可选；缺省 ⇒ 行为逐字不变）。
   * 每个模型调用前的安全点排空一次，话语补在上下文末尾，回合继续（不抢占）。
   */
  interjectionPort?: InterjectionPort;
  /** 插话应用回执（观测/审计用；不改变控制流）。 */
  onInterjectionApplied?: (interjection: AppliedInterjection) => void;
  /**
   * PERF-01-02 进程/任务测量端口（可选，2026-10-02）：
   * 每次真实工具执行后上报一个耗时样本；**观测失败不得阻塞业务**。
   */
  perfSampleSink?: ToolLoopPerfSampleSink;
  /**
   * WORKWINDOW-01-02（2026-10-20）：**工具执行前**统一门禁（可选；缺省 ⇒ 行为逐字不变）。
   *
   * 拒绝 ⇒ **不执行工具**（无副作用），把原因写进工具结果并列出全部暂停原因。
   */
  workWindowGate?: (input: {
    toolName?: string;
    gatePoint: "model" | "tool-execution";
  }) => Promise<
    | { readonly kind: "allow"; readonly reason: string }
    | {
        readonly kind: "deny";
        readonly reasonCode: string;
        readonly reason: string;
        readonly activePauseReasonKinds?: ReadonlyArray<string>;
      }
  >;
  /**
   * DIAG-01 生产采集（2026-11-08，第 85 轮）：**诊断事件端口**（可选）。
   *
   * 只在**真实执行失败**时上报 —— 卡内明令「正常计划暂停、**用户拒绝、取消**与程序故障
   * **分开，不把等待都记成失败**」⇒ 由 `isExecutionRefusalErrorCode` 与
   * `provider-cancelled` 两重过滤，**执行前拒绝/取消一律不上报**。
   * **观测失败不得阻塞业务**（与 `perfSampleSink` 同一纪律）。
   */
  diagnosticEventSink?: ToolLoopDiagnosticFailureSink;
  /**
   * P1-3（2026-11-17）：**请求已提交**回调。
   *
   * 只在"门禁通过且 `runtime.run(...)` 已发起"时调用一次/迭代；
   * 本地门禁拒绝、请求前取消、构造失败都不会触发（那些不属于"已提交"）。
   */
  onRequestSubmitted?: (input: {
    readonly iterationIndex: number;
  }) => void | Promise<void>;
  /**
   * WIRING-04-02：请求生命周期（prepared/dispatched/acknowledged/failed-before-dispatch/outcome-unknown）。
   * 适配器在真实传输边界发布后四类；本循环只发 `prepared`。
   */
  onRequestLifecycle?: (event: RequestLifecycleEvent) => void;
  /**
   * G2（2026-11-08，第 130 轮）：**活锁/循环守卫端口**（可选）。
   *
   * ## 为什么需要它
   *
   * `AGENTS.md`：「**循环调用、无进展重试和 Agent 互相回派必须有本地检测与有界中止**」。
   * `LocalProgressAndCycleGuard`（T07B / ADR-0017）早已实现并有测试，
   * 但**生产里零使用**（见 `docs/reports/PRODUCT_WIRING_GAPS_MASTER_2026-11-08.md` 的 G2）。
   *
   * ## 语义（两个相位）
   *
   * - `"before-tool-execution"`：`outcomeSignature: null`、`isNewProgress: true`
   *   ⇒ 让守卫检查自环/环/深度/扇出/图节点/任务预算；
   * - `"after-tool-execution"`：带**结果签名**与 `isNewProgress`
   *   ⇒ 让守卫累计「同一路径连续无进展」并在达阈值时报违反。
   *
   * 端口返回**非 null** ⇒ 本循环**立即有界中止**（不再执行后续工具、不再请求模型），
   * 并把违反原因写进 `runFinished.detail`。
   *
   * **缺省不提供端口 ⇒ 行为逐字不变**（这是本项"缺省关"的落点）。
   */
  progressGuardPort?: ToolLoopProgressGuardPort;
  /** G2：任务级预算键（守卫用；缺省 null ⇒ 不计任务预算）。 */
  progressGuardTaskExecutionId?: string | null;
  /**
   * 工具组估算时长预算（2026-12-12）：同一轮内按工具估算累计；
   * 超过预算的后续调用不启动，已有结果回填上下文后继续下一轮请求。
   * 缺省 1 小时硬上限；<=0 表示不限制。
   */
  toolGroupEstimatedDurationBudgetMilliseconds?: number;
  /**
   * G3b（2026-11-08 第 217 轮）：**成功工具的输出回调**（可选）。
   *
   * 供上层核对"证据包"类结果（`toolCallFinished.outputSummary` 是**截断**的，拿不到完整文本）。
   * 回调抛错**不得**影响业务；**缺省不提供 ⇒ 行为逐字不变**。
   */
  onToolSucceeded?: (toolName: string, outputText: string, argumentsJson?: string) => void;
  /** HISTORY-01-02（2026-10-18）：失败工具调用（含失败原因）的观测出口。 */
  onToolFailed?: (toolName: string, failureReason: string) => void;
  /**
   * G5（2026-11-08 第 199 轮）：**早停检测回调**（可选）。
   *
   * 触发条件：本轮循环以 `error` 收尾、且**已产出文本**但**没有**合法完成事件
   * （`AGENTS.md`：「输出提前结束、缺失完成事件…由本地看门狗从检查点有界续跑」）。
   *
   * 这里只**上报事实**（不自己做续跑）；是否续跑、续跑几次由编排层决定。
   * 回调抛错**不得**改变业务结局（观测失败不得阻塞业务）。**缺省不提供 ⇒ 行为逐字不变**。
   */
  onEarlyStopDetected?: (observation: {
    producedTextLength: number;
    iterationCount: number;
    outcomeDetail: string;
  }) => void;
}

/**
 * PERF 样本载荷（2026-11-08，第 83 轮）。
 *
 * **注意它不含身份**（`sourceAgentInstanceId` / mission / task）——
 * 那些由**编排层**在构造 sink 时补齐（见 `OrchestratorWorkerFactories.perfSamplePort`）。
 * 这正是"不能用一个全局 sink"的原因：身份必须闭包进每个个体自己的 sink。
 */
export interface ToolLoopPerfSample {
  operationKind: string;
  durationMilliseconds: number;
  outcome: "success" | "failure" | "cancelled" | "unknown";
  toolName: string;
}

/**
 * G2（2026-11-08，第 130 轮）：活锁/循环守卫端口签名。
 *
 * 返回 `null` 表示无违反；返回结构化违反 ⇒ 调用方必须**有界中止**。
 */
export type ToolLoopProgressGuardPort = (input: {
  phase: "before-tool-execution" | "after-tool-execution";
  /** 调用者（本 Agent 的 `agentId`）。 */
  callerKey: string;
  /** 被调用者的规范键（工具名 + 规范化参数；同一调用折叠为同一节点）。 */
  calleeKey: string;
  taskExecutionId: string | null;
  /** 结果签名（仅 `after` 相位提供；`before` 传 `null`）。 */
  outcomeSignature: string | null;
  /** 与同路径上次结果相比是否算"有进展"（仅 `after` 相位有意义）。 */
  isNewProgress: boolean;
}) => Promise<{ kind: string; message: string; cycleChain: string[] } | null>;

export type ToolLoopPerfSampleSink = (
  sample: ToolLoopPerfSample,
) => Promise<void> | void;

/**
 * DIAG 失败事件载荷（2026-11-08，第 85 轮）：**只在真实执行失败时**产生。
 *
 * 与 `ToolLoopPerfSample` 同理**不含身份**（身份由编排层补齐）——
 * 但**含 `errorCode`**：那是诊断的分类/指纹依据，必须来自**真实工具结果**而非模型文本。
 */
export interface ToolLoopDiagnosticFailure {
  /** 复用的稳定错误码（工具失败＝工具结果的 `errorCode`；Provider 失败＝`DomainError` 的码）。 */
  errorCode: string;
  /** 错误文本（**落盘前由 store 脱敏**）。 */
  messageText: string;
  /** 工具失败时为工具名；**Provider 失败时为 `null`**。 */
  toolName: string | null;
  stage: "tool" | "provider";
  severity: "error";
}

export type ToolLoopDiagnosticFailureSink = (
  failure: ToolLoopDiagnosticFailure,
) => Promise<void> | void;

/**
 * 续发消息（OpenAI Chat Completions 规范）：
 * 工具调用后必须**先**回填 assistant 的 `tool_calls`，**再**逐条给出 `role="tool"` 结果，
 * 且 `tool_call_id` 一一对应。实测（stepfun `step-3.7-flash`，2026-10-01）：
 * 只发 `role="function"` 的结果会被真实端点以
 * `400 invalid msg role: function` 拒绝。
 */
export interface AssistantToolCallMessage {
  role: "assistant";
  content: string | null;
  tool_calls: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

export interface ToolRoleResultMessage {
  role: "tool";
  tool_call_id: string;
  content: string;
}

/** 运行中指导注入消息（本地约定：system 角色，非 OpenAI 工具协议的一部分）。 */
export interface GuidanceInjectionMessage {
  role: "system";
  name: string;
  content: string;
}

/**
 * G4（2026-12-19，UTLA §6.1）：**用户插话注入消息**。
 * 回合进行中到达的用户话语**不抢占**当前回合，而是补在上下文末尾（user 角色），
 * 模型在下一轮迭代自然看见并继续同一回合；回合已结束则由宿主另起回合。
 */
export interface UserInterjectionMessage {
  role: "user";
  content: string;
}

export type ProviderConversationMessage =
  | AssistantToolCallMessage
  | ToolRoleResultMessage
  | GuidanceInjectionMessage
  | UserInterjectionMessage;

/**
 * G4：插话端口。每个模型调用前的安全点排空一次，
 * 返回的文本逐条追加到上下文末尾（回合继续，不中断）。
 */
export interface InterjectionPort {
  drainPendingInterjections(input: {
    iterationCount: number;
  }): Promise<readonly string[]> | readonly string[];
}

/** G4：插话应用回执（观测/审计用；不改变控制流）。 */
export interface AppliedInterjection {
  readonly text: string;
  readonly appliedAtIteration: number;
}

function buildGuidanceInjectionMessage(application: AppliedGuidance): GuidanceInjectionMessage {
  return {
    role: "system",
    name: "runtime-guidance",
    content:
      "[运行中指导 " +
      application.guidanceIdentifier +
      "@" +
      String(application.guidanceRevision) +
      "] " +
      application.instructionText,
  };
}

/** 工具执行结果 → 回填文本（与既有 `role=function` 时代的内容保持一致）。 */
export function toToolResultContent(result: ToolCallResult): string {
  return result.kind === "success"
    ? result.outputText
    : `错误(${result.errorCode}): ${result.errorMessage}`;
}

/**
 * 工具执行后的本地完成协议重述（2026-10-01 真实服务实测补充）。
 *
 * 真实模型常在**发起工具调用前**就输出过完成控制事件，工具执行后只回一句简短/空结论，
 * **不再重复**该事件；而本地完成门禁按设计只认最终输出的独立末行事件，
 * 于是任务被判 `blocked`（实测 stepfun `step-3.7-flash`）。
 *
 * 该消息只做"让模型知道协议"，**不降低门禁强度**：事件仍须由模型给出、
 * 仍由本地 verifier 结案；文案中的标识直接取自协议常量，避免与 schema 漂移。
 */
export function buildCompletionProtocolRestatement(): GuidanceInjectionMessage {
  return {
    role: "system",
    name: "local-completion-protocol",
    content:
      "[本地完成协议] 你可以调用工具继续工作；但只要本轮尚未结束，你的**最终回复**必须包含版本化完成控制事件。\n" +
      `格式：最终输出的**最后一行**为独立一行 \`${TASK_COMPLETION_MARKER} <json>\`，` +
      'JSON 字段固定为 taskExecutionId、completionAttemptId（本轮一次性、不可复用）、' +
      'completedTaskIdentifiers（非空数组）、claimedStatus（固定 "complete"）、taskSequenceRevision（非负整数）；' +
      '可选 `declaredArtifacts`（工作区相对路径数组）声明本次完成所指产物——本地会逐条核对存在性，缺失即拒绝结案。\n' +
      "工具执行成功不等于任务结案：必须先确认任务要求的产物/状态已按本地事实达成，再输出该事件；" +
      "若未达成，请不要输出完成事件，改为说明当前状态。\n" +
      "工具选择提示（本地事实）：`createProjectFile` 是**仅新建、不覆盖**的工具——目标已存在时它会自行拒绝并返回错误；" +
      "因此**无需先做\"文件是否已存在\"的预检探查**，直接调用并按返回值判断即可；" +
      "若探查工具因授权边界不可用，不要据此放弃创建，直接尝试创建并依据其返回结果决定下一步。\n" +
      "写类工具返回成功后**不要重复调用同一个写操作**（同一逻辑操作重复执行会被本地重放保护拒绝，" +
      "并可能触发工具失败阈值导致任务失败）；此时应直接输出完成控制事件。",
  };
}


/** 一次迭代内产生的工具调用（assistant 消息需要完整回填）。 */
function escapeXmlToolNameForRegExp(name: string): string {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseXmlChildScalar(rawValue: string): unknown {
  const trimmed = rawValue.trim();
  if (
    trimmed === "true" ||
    trimmed === "false" ||
    trimmed === "null" ||
    /^-?\d+(?:\.\d+)?$/.test(trimmed) ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[")
  ) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      // 非严格 JSON 字面量按原字符串处理
    }
  }
  return trimmed;
}

/**
 * 把正文中 `<已声明工具名><参数名>值</参数名></已声明工具名>` 形态解析为候选调用。
 * 只匹配声明工具名；无子参数标签或混有非标签正文的块不转译（防误伤正文举例）。
 */
export function parseXmlTextToolCalls(
  text: string,
  declaredToolNames: ReadonlySet<string>,
): Array<{ toolName: string; argumentsJson: string }> {
  if (declaredToolNames.size === 0 || text.trim() === "") return [];
  const matches: Array<{ index: number; toolName: string; argumentsJson: string }> = [];
  for (const toolName of declaredToolNames) {
    const escaped = escapeXmlToolNameForRegExp(toolName);
    const blockPattern = new RegExp(`<${escaped}>([\\s\\S]*?)<\\/${escaped}>`, "g");
    for (const blockMatch of text.matchAll(blockPattern)) {
      const inner = blockMatch[1] ?? "";
      const args: Record<string, unknown> = {};
      let childCount = 0;
      let remainder = inner;
      for (const childMatch of inner.matchAll(/<([a-zA-Z_][a-zA-Z0-9_-]*)>([\s\S]*?)<\/\1>/g)) {
        const key = childMatch[1] ?? "";
        if (key === "") continue;
        childCount += 1;
        args[key] = parseXmlChildScalar(childMatch[2] ?? "");
        remainder = remainder.replace(childMatch[0], "");
      }
      if (childCount === 0 || remainder.trim() !== "") continue;
      matches.push({
        index: blockMatch.index ?? 0,
        toolName,
        argumentsJson: JSON.stringify(args),
      });
    }
  }
  matches.sort((left, right) => left.index - right.index);
  return matches.map(({ toolName, argumentsJson }) => ({ toolName, argumentsJson }));
}

function buildAssistantToolCallMessage(
  toolCalls: Array<{ callId: string; toolName: string; argumentsJson: string }>,
): AssistantToolCallMessage {
  return {
    role: "assistant",
    content: null,
    tool_calls: toolCalls.map((toolCall) => ({
      id: toolCall.callId,
      type: "function",
      function: {
        name: toolCall.toolName,
        arguments: toolCall.argumentsJson,
      },
    })),
  };
}

export interface ToolLoopOutcome {
  reason:
    | "success"
    | "tool-failure-threshold"
    | "ambiguous"
    | "max-iterations"
    | "cancelled"
    | "error";
  detail: string;
  iterationCount: number;
}

/**
 * DIAG-01（2026-11-08，第 86 轮）：把**运行时（Provider）失败**也上报为诊断事件。
 *
 * **为什么用包装迭代器**：`runtime.run(...)` 是异步迭代器，Provider 失败发生在迭代过程中；
 * 包一层即可**只加观测、不动循环体**（循环体近百行，为加观测去改缩进不值得）。
 *
 * **两条硬纪律**：
 * ① **绝不吞掉错误** —— 上报后**原样 rethrow**（吞掉会让失败的 Provider 看起来像成功）；
 * ② **观测失败不得阻塞业务** —— sink 抛错只丢弃观测，不改变控制流。
 *
 * **不上报**：调用方取消时（`cancellationSignal.aborted`）—— 卡内「取消不得记成故障」。
 */
async function* reportProviderFailures<EventType>(
  options: ToolLoopOptions,
  source: AsyncIterable<EventType>,
): AsyncIterable<EventType> {
  try {
    yield* source;
  } catch (error) {
    if (
      options.diagnosticEventSink !== undefined &&
      options.cancellationSignal?.aborted !== true
    ) {
      try {
        await options.diagnosticEventSink({
          errorCode: error instanceof DomainError ? error.errorCode : "provider-request-failed",
          messageText: error instanceof Error ? error.message : String(error),
          toolName: null,
          stage: "provider",
          severity: "error",
        });
      } catch {
        // 观测失败不得阻塞业务
      }
    }
    // **原样抛出**：失败必须照常向上传播
    throw error;
  }
}

export async function runToolLoop(
  agentRunInput: AgentRunInput,
  options: ToolLoopOptions,
): Promise<AsyncIterable<AgentEvent>> {
  let iterationCount = 0;
  const assistantTextBuffer: string[] = [];
  const conversationMessages: ProviderConversationMessage[] = [];
  /**
   * 工具结果剔除（2026-12-11）：同一工具 + 同一参数的重复调用，
   * 上下文只保留最后一次成功输出；若输出完全相同也只保留一条。
   * 键 = toolName + 规范化参数（不含 callId）。
   */
  const toolResultMessageKeyIndex = new Map<string, number>();
  let outcome: ToolLoopOutcome = {
    reason: "error",
    detail: "循环未产生结果",
    iterationCount: 0,
  };

  const eventStream: AgentEvent[] = [];
  const toolGroupEstimatedDurationBudgetMilliseconds =
    options.toolGroupEstimatedDurationBudgetMilliseconds ?? 3_600_000;
  /**
   * TOOL-INDEX-01 二期：索引式工具面（可选）。activatedToolNames=null ⇒ 未开启，
   * 声明面逐字不变。开启时首轮只声明常驻集；激活器工具成功后把命中名并入。
   */
  let activatedToolNames: Set<string> | null = null;
  let candidateDescriptorsByName: Map<string, (typeof agentRunInput.availableToolDescriptors)[number]> | null =
    null;
  if (options.indexedToolSurface !== undefined) {
    candidateDescriptorsByName = new Map(
      options.indexedToolSurface.candidateDescriptors.map((descriptor) => [
        descriptor.name,
        descriptor,
      ]),
    );
    const unknownInitialNames = options.indexedToolSurface.initialToolNames.filter(
      (name) => !candidateDescriptorsByName!.has(name),
    );
    if (unknownInitialNames.length > 0) {
      throw new DomainError(
        "indexed-surface-invalid",
        `索引式工具面常驻集含未知工具名: ${unknownInitialNames.join(", ")}`,
      );
    }
    activatedToolNames = new Set(options.indexedToolSurface.initialToolNames);
  }
  const push = (event: AgentEvent): void => {
    eventStream.push(event);
  };

  /**
   * G2（2026-11-08，第 130 轮）：**同路径上次结果签名**，用于判定"有进展/无进展"。
   * 仅在提供了 `progressGuardPort` 时被写入（缺省不启用时此表保持为空）。
   */
  const lastOutcomeSignatureByPath = new Map<string, string>();

  /**
   * G2（2026-11-08，第 131 轮）：**守卫中止标志**。
   *
   * 为什么需要它（第 130 轮实测踩到）：违反发生在**内层工具调用循环**里，那里 `break` 只跳出内层；
   * 外层 `while` 会继续下一轮并**再次请求模型** ⇒ 守卫等于没生效（请求数仍跑满上限）。
   * 故用一个标志，在内层跳出后**再跳出外层 `while`**。
   */
  let isProgressGuardAborted = false;
  /** 正文 XML 转译为真实工具调用的合成 callId 集合（用于结果来源标注）。 */
  const textTranslatedCallIds = new Set<string>();
  let textCallSequence = 0;

  while (iterationCount < options.maxLoopIterations) {
    iterationCount += 1;
    let iterationReason: Extract<AgentEvent, { kind: "runFinished" }>["reason"] =
      "error";
    let iterationDetail = "未知迭代结果";
    const iterationTextChunks: string[] = [];
    const pendingToolCalls: Array<{
    /** 可选：事件或工具描述符给出的预计耗时（毫秒）。 */
    estimatedDurationMilliseconds?: number;
    /** 可选：依赖的同轮其他调用（callId）。 */
    dependsOn?: string[];
    /** 可选：输入自动导入配置。 */
    inputFrom?: { callId: string; parameter: string; path?: string };
      callId: string;
      toolName: string;
      argumentsJson: string;
    }> = [];

    // 安全点 1：模型调用前消费控制队列（busy 期间即时应用）。
    const beforeModelGuidance =
      (await options.guidanceSafePointPort?.consumeAtSafePoint({
        safePointKind: "before-model-call",
        iterationCount,
      })) ?? [];
    for (const application of beforeModelGuidance) {
      conversationMessages.push(buildGuidanceInjectionMessage(application));
      options.onGuidanceApplied?.(application);
    }

    /**
     * G4（2026-12-19，UTLA §6.1）：用户插话在安全点排空，
     * 逐条补在上下文末尾（user 角色），本回合继续——不抢占、不中断。
     * 空白话语不注入（provider 可能拒绝空 content；空话语本就不含信息）。
     */
    const pendingInterjections =
      (await options.interjectionPort?.drainPendingInterjections({
        iterationCount,
      })) ?? [];
    for (const text of pendingInterjections) {
      if (text.trim() === "") {
        continue;
      }
      conversationMessages.push({ role: "user", content: text });
      options.onInterjectionApplied?.({
        text,
        appliedAtIteration: iterationCount,
      });
    }

    /**
     * WORKWINDOW 模型执行前门禁（2026-10-20）：**先问门禁再请求模型**。
     * 拒绝 ⇒ 不调用 `runtime.run`（provider 调用计数保持 0），本轮即收口并写明原因。
     */
    if (options.workWindowGate !== undefined) {
      const modelGateDecision = await options.workWindowGate({
        gatePoint: "model",
      });
      if (modelGateDecision.kind === "deny") {
        const modelGatePauseReasons = modelGateDecision.activePauseReasonKinds ?? [];
        const modelGateDetail =
          "模型执行被门禁拦截：" +
          modelGateDecision.reason +
          (modelGatePauseReasons.length === 0
            ? ""
            : "（生效中的暂停原因：" + modelGatePauseReasons.join(", ") + "）");
        push({
          kind: "runFinished",
          agentId: agentRunInput.agentId,
          reason: "error",
          detail: modelGateDetail,
        });
        // 早退也必须交出**同一个**事件流（保持"每次调用都返回 AsyncIterable"的契约）
        return {
          [Symbol.asyncIterator]: async function* () {
            for (const event of eventStream) {
              yield event;
            }
          },
        };
      }
    }
    const iterationInput: AgentRunInput = {
      ...agentRunInput,
      /** 索引式工具面：按当前激活集重建声明面（未开启 ⇒ 原样透传）。 */
      ...(activatedToolNames === null
        ? {}
        : {
            availableToolDescriptors: [...candidateDescriptorsByName!.values()].filter(
              (descriptor) => activatedToolNames!.has(descriptor.name),
            ),
          }),
      toolResultMessages: [...conversationMessages],
      /** WIRING-04-02：把生命周期观察者交给适配器（它在真实传输边界发布事实）。 */
      ...(options.onRequestLifecycle === undefined
        ? {}
        : {
            requestLifecycleObserver: (event: RequestLifecycleEvent) =>
              options.onRequestLifecycle?.({ ...event, iterationIndex: iterationCount }),
          }),
    };
    /**
     * P1-3（2026-11-17）：**请求提交证据**。
     *
     * 门禁全部通过后才走到这里；`runtime.run(...)` 未同步抛错 ⇒ 请求已发起。
     * 调用方据此记录"已提交"，而**不是**拿"收到任意首个事件"当提交证据
     * （本地门禁拒绝时根本不该有事件，事件也可能来自缓存/重放）。
     */
    /** 请求前已取消 ⇒ 不构成"已提交"，回调不得触发。 */
    /** 兼容缺省取消信号（既有调用方可能未传）。 */
    const isCancelledBeforeRequest = options.cancellationSignal?.aborted === true;
    if (isCancelledBeforeRequest) {
      /**
       * WIRING-04-02：请求前已取消 ⇒ `failed-before-dispatch`（**未调用传输 API**）。
       * 不发起请求，也不得让任何适配器事后声称 `acknowledged`。
       */
      options.onRequestLifecycle?.({
        kind: "failed-before-dispatch",
        requestIdentifier: null,
        reason: "请求前已取消",
      });
      /** 返回"已取消"终态（不发起请求，也不产生任何投递证据）。 */
      return (async function* cancelledEventStream() {
        yield {
          kind: "runFinished" as const,
          agentId: agentRunInput.agentId,
          reason: "cancelled" as const,
          detail: "请求前已取消，未调用传输 API",
        };
      })();
    }
    options.onRequestLifecycle?.({
      kind: "prepared",
      requestIdentifier: null,
      iterationIndex: iterationCount,
    });
    const providerEventStream = options.runtime.run(iterationInput, options.cancellationSignal);
    if (!isCancelledBeforeRequest) {
      await options.onRequestSubmitted?.({ iterationIndex: iterationCount });
    }
    for await (const event of reportProviderFailures(options, providerEventStream)) {
      if (event.kind === "textDelta") {
        assistantTextBuffer.push(event.deltaText);
        iterationTextChunks.push(event.deltaText);
        push(event);
        continue;
      }
      if (event.kind === "toolCallRequested") {
        const descriptorEstimate = agentRunInput.availableToolDescriptors.find(
          (descriptor) => descriptor.name === event.toolName,
        )?.estimatedDurationMilliseconds;
        /** 保留字段兜底解析：adapter 未剥离/未透传时在运行时入口统一剥离（不污染工具参数）。 */
        const annotations = extractToolCallAnnotations(event.argumentsJson);
        const estimatedDurationMilliseconds =
          event.estimatedDurationMilliseconds ??
          annotations.estimatedDurationMilliseconds ??
          descriptorEstimate;
        const dependsOn = event.dependsOn ?? annotations.dependsOn;
        const inputFrom = event.inputFrom ?? annotations.inputFrom;
        pendingToolCalls.push({
          callId: event.callId,
          toolName: event.toolName,
          argumentsJson: annotations.argumentsJson,
          ...(estimatedDurationMilliseconds === undefined
            ? {}
            : { estimatedDurationMilliseconds }),
          ...(dependsOn === undefined ? {} : { dependsOn }),
          ...(inputFrom === undefined ? {} : { inputFrom }),
        });
        push(event);
        continue;
      }
      if (event.kind === "runFinished") {
        iterationReason = event.reason;
        iterationDetail = event.detail;
        continue;
      }
      push(event);
    }

    /**
     * 文本工具调用转译（V14）：部分模型把工具调用写成正文 XML（如 <readFile><path>…</path></readFile>）
     * 而不发 tool_calls。仅当本轮 0 个真实工具调用、工具面非空时转译为真实调用，
     * 复用下方完全相同的执行与回填链；真实调用存在或工具面为空绝不转译。
     */
    if (pendingToolCalls.length === 0 && iterationReason !== "cancelled") {
      const declaredNames = new Set(agentRunInput.availableToolDescriptors.map((d) => d.name));
      if (activatedToolNames !== null) {
        for (const name of activatedToolNames) declaredNames.add(name);
      }
      const extracted = parseXmlTextToolCalls(iterationTextChunks.join(""), declaredNames);
      if (extracted.length > 0) {
        iterationReason = "tool-calls";
        iterationDetail = `文本工具调用转译 ${String(extracted.length)} 个`;
        for (const call of extracted) {
          textCallSequence += 1;
          const callId = `textcall-${String(iterationCount)}-${String(textCallSequence)}`;
          pendingToolCalls.push({ callId, toolName: call.toolName, argumentsJson: call.argumentsJson });
          textTranslatedCallIds.add(callId);
          push({ kind: "toolCallRequested", callId, toolName: call.toolName, argumentsJson: call.argumentsJson });
        }
      }
    }

    if (iterationReason === "success") {
      outcome = {
        reason: "success",
        detail: iterationDetail,
        iterationCount,
      };
      break;
    }
    if (
      iterationReason === "error" ||
      iterationReason === "cancelled" ||
      iterationReason === "tool-failure-threshold" ||
      iterationReason === "ambiguous"
    ) {
      outcome = { reason: iterationReason, detail: iterationDetail, iterationCount };
      break;
    }
    if (pendingToolCalls.length === 0) {
      outcome = {
        reason: "error",
        detail: `迭代 ${iterationCount} 无工具调用且未完成`,
        iterationCount,
      };
      break;
    }

    // OpenAI 规范：先把本轮全部 assistant tool_calls 回填，再逐条给出 tool 结果。
    conversationMessages.push(buildAssistantToolCallMessage(pendingToolCalls));

    /**
     * 工具并行（2026-12-11）：阶段 1 串行做前置检查（guidance/守卫/窗口门禁）并启动执行，
     * 阶段 2 按原序 await 结果并回填——不改变门禁语义与结果顺序。
     */
    let accumulatedEstimatedDurationMilliseconds = 0;
    const preparedToolCalls: Array<{
      toolCall: (typeof pendingToolCalls)[number];
      start: (argumentsJsonOverride?: string) => Promise<ToolCallResult>;
      dependsOn?: string[];
      inputFrom?: { callId: string; parameter: string; path?: string };
      guardCallerKey: string;
      guardCalleeKey: string;
      startedAtMilliseconds: number;
    }> = [];
    /** 已启动调用的结果 promise（按 callId），供依赖调用等待。 */
    const startedToolResults = new Map<string, Promise<ToolCallResult>>();
    for (const toolCall of pendingToolCalls) {
      // 安全点 2：工具执行前消费控制队列。
      const beforeToolGuidance =
        (await options.guidanceSafePointPort?.consumeAtSafePoint({
          safePointKind: "before-tool-execution",
          iterationCount,
          toolName: toolCall.toolName,
        })) ?? [];
      for (const application of beforeToolGuidance) {
        conversationMessages.push(buildGuidanceInjectionMessage(application));
        options.onGuidanceApplied?.(application);
      }
      // 门禁档：立即门禁并请求暂停——不执行该工具调用，改为返回门禁回执。
      const isGated = beforeToolGuidance.some(
        (application) =>
          application.behaviorTier === "gate-and-request-pause",
      );
      const executionStartedAtMilliseconds = Date.now();
      /**
       * G2（2026-11-08，第 130 轮）：**执行前**让守卫检查自环/环/深度/扇出/图节点/任务预算。
       * 端口缺省 ⇒ 跳过（行为逐字不变）；守卫自身抛错**不得**拖垮业务（只丢弃该次观测）。
       */
      const guardCallerKey = agentRunInput.agentId;
      const guardCalleeKey =
        "tool:" + toolCall.toolName + ":" + canonicalizeToolArguments(toolCall.argumentsJson);
      let guardViolation: { kind: string; message: string; cycleChain: string[] } | null =
        null;
      if (options.progressGuardPort !== undefined && !isGated) {
        try {
          guardViolation = await options.progressGuardPort({
            phase: "before-tool-execution",
            callerKey: guardCallerKey,
            calleeKey: guardCalleeKey,
            taskExecutionId: options.progressGuardTaskExecutionId ?? null,
            outcomeSignature: null,
            isNewProgress: true,
          });
        } catch {
          // 守卫自身故障不得阻塞业务（与观测 sink 同一纪律）
        }
      }
      if (guardViolation !== null) {
        /** **有界中止**：不再执行该调用，把违反原因写进结局并结束循环。 */
        outcome = {
          reason: "error",
          detail: `活锁/循环守卫拦截（${guardViolation.kind}）：${guardViolation.message}`,
          iterationCount,
        };
        push({
          kind: "toolCallFinished",
          callId: toolCall.callId,
          result: "error",
          outputSummary: truncate(guardViolation.message),
          argumentsJson: toolCall.argumentsJson,
          outputText: guardViolation.message,
          errorCode: "progress-guard-violation",
        });
        isProgressGuardAborted = true;
        break;
      }
    /**
     * WORKWINDOW 工具执行前门禁（2026-10-20）：**先问门禁再执行**。
     * 拒绝 ⇒ 不调用 toolPort.execute（无副作用），原因与全部暂停原因写进结果。
     */
    let workWindowGateDenial: {
      reason: string;
      reasonCode: string;
      activePauseReasonKinds: ReadonlyArray<string>;
    } | null = null;
    if (options.workWindowGate !== undefined && !isGated) {
      const gateDecision = await options.workWindowGate({
        toolName: toolCall.toolName,
        gatePoint: "tool-execution",
      });
      if (gateDecision.kind === "deny") {
        workWindowGateDenial = {
          reason: gateDecision.reason,
          reasonCode: gateDecision.reasonCode,
          activePauseReasonKinds: gateDecision.activePauseReasonKinds ?? [],
        };
      }
    }
    // 工具组估算预算：超过预算的后续调用不启动（已启动的仍会回填）。
    const currentEstimateMilliseconds = toolCall.estimatedDurationMilliseconds ?? 0;
    if (
      toolGroupEstimatedDurationBudgetMilliseconds > 0 &&
      accumulatedEstimatedDurationMilliseconds + currentEstimateMilliseconds >
        toolGroupEstimatedDurationBudgetMilliseconds
    ) {
      break;
    }
    accumulatedEstimatedDurationMilliseconds += currentEstimateMilliseconds;
    /**
     * 索引式工具面：候选集内但未激活 ⇒ 不执行，返回 tool-not-loaded 引导
     * （拒绝语义：无副作用、不上报诊断；模型按提示 describeTools 后重试）。
     */
    let indexedSurfaceRefusal: ToolCallResult | null = null;
    if (activatedToolNames !== null) {
      const resolveName =
        options.indexedToolSurface!.resolveToolName ?? ((name: string) => name);
      const resolvedName = resolveName(toolCall.toolName) ?? toolCall.toolName;
      if (
        candidateDescriptorsByName!.has(resolvedName) &&
        !activatedToolNames.has(resolvedName)
      ) {
        indexedSurfaceRefusal = {
          kind: "error",
          callId: toolCall.callId,
          errorCode: "tool-not-loaded",
          errorMessage:
            `工具 ${toolCall.toolName} 未加载：索引式工具面下请先用 describeTools ` +
            "加载该工具（可先用 searchTools 检索），加载成功后即可直接调用",
          isIdempotencyConfirmed: true,
        } as ToolCallResult;
      }
    }
    const start = (argumentsJsonOverride?: string): Promise<ToolCallResult> =>
      isGated
        ? Promise.resolve({
            kind: "error",
            callId: toolCall.callId,
            errorCode: "guidance-gate-requested-pause",
            errorMessage:
              "运行中指导要求立即门禁：已阻止本次工具执行并请求暂停以获得人工裁决",
            isIdempotencyConfirmed: true,
          } as ToolCallResult)
        : workWindowGateDenial !== null
          ? Promise.resolve({
              kind: "error",
              callId: toolCall.callId,
              errorCode: "work-window-gate-denied",
              errorMessage:
                workWindowGateDenial.reason +
                (workWindowGateDenial.activePauseReasonKinds.length === 0
                  ? ""
                  : "（生效中的暂停原因：" + workWindowGateDenial.activePauseReasonKinds.join(", ") + "）"),
              isIdempotencyConfirmed: true,
            } as ToolCallResult)
          : indexedSurfaceRefusal !== null
            ? Promise.resolve(indexedSurfaceRefusal)
            : options.toolPort.execute(
                toolCall.toolName,
                argumentsJsonOverride ?? toolCall.argumentsJson,
                toolCall.callId,
                options.cancellationSignal,
              );
    preparedToolCalls.push({
      toolCall,
      start,
      ...(toolCall.dependsOn === undefined ? {} : { dependsOn: toolCall.dependsOn }),
      ...(toolCall.inputFrom === undefined ? {} : { inputFrom: toolCall.inputFrom }),
      guardCallerKey,
      guardCalleeKey,
      startedAtMilliseconds: executionStartedAtMilliseconds,
    });
    /** 无依赖 ⇒ 立即并行启动；有依赖 ⇒ 阶段 2 等依赖完成后再启动。 */
    if (
      (toolCall.dependsOn === undefined || toolCall.dependsOn.length === 0) &&
      toolCall.inputFrom === undefined
    ) {
      startedToolResults.set(toolCall.callId, start());
    }
    }
    for (const preparedToolCall of preparedToolCalls) {
      const toolCall = preparedToolCall.toolCall;
      const guardCallerKey = preparedToolCall.guardCallerKey;
      const guardCalleeKey = preparedToolCall.guardCalleeKey;
      const toolExecutionStartedAtMilliseconds = preparedToolCall.startedAtMilliseconds;
      let injectedArgumentsJson: string | undefined;
      let injectionFailure: ToolCallResult | null = null;
      if (preparedToolCall.inputFrom !== undefined) {
        const upstreamPromise = startedToolResults.get(preparedToolCall.inputFrom.callId);
        if (upstreamPromise === undefined) {
          injectionFailure = {
            kind: "error",
            callId: toolCall.callId,
            errorCode: "tool-input-injection-failed",
            errorMessage:
              "输入自动导入失败：上游调用不在本轮可解析范围（" + preparedToolCall.inputFrom.callId + "）",
            isIdempotencyConfirmed: true,
          } as ToolCallResult;
        } else {
          const upstreamResult = await upstreamPromise;
          if (upstreamResult.kind === "error") {
            injectionFailure = {
              kind: "error",
              callId: toolCall.callId,
              errorCode: "tool-input-injection-failed",
              errorMessage:
                "输入自动导入失败：上游调用失败（" + preparedToolCall.inputFrom.callId + "）：" +
                upstreamResult.errorMessage,
              isIdempotencyConfirmed: true,
            } as ToolCallResult;
          } else {
            let injectedValue: unknown;
            const rawOutput = upstreamResult.outputText;
            if (preparedToolCall.inputFrom.path === undefined) {
              try {
                injectedValue = JSON.parse(rawOutput);
              } catch {
                injectedValue = rawOutput;
              }
            } else {
              let parsedOutput: unknown;
              try {
                parsedOutput = JSON.parse(rawOutput);
              } catch {
                injectionFailure = {
                  kind: "error",
                  callId: toolCall.callId,
                  errorCode: "tool-input-injection-failed",
                  errorMessage: "输入自动导入失败：上游输出不是合法 JSON，无法按路径取值",
                  isIdempotencyConfirmed: true,
                } as ToolCallResult;
              }
              if (injectionFailure === null) {
                let cursor: unknown = parsedOutput;
                for (const segment of preparedToolCall.inputFrom.path.split(".")) {
                  if (cursor === null || typeof cursor !== "object" ||
                      !(segment in (cursor as Record<string, unknown>))) {
                    cursor = undefined;
                    break;
                  }
                  cursor = (cursor as Record<string, unknown>)[segment];
                }
                if (cursor === undefined) {
                  injectionFailure = {
                    kind: "error",
                    callId: toolCall.callId,
                    errorCode: "tool-input-injection-failed",
                    errorMessage:
                      "输入自动导入失败：路径不存在（" + preparedToolCall.inputFrom.path + "）",
                    isIdempotencyConfirmed: true,
                  } as ToolCallResult;
                } else {
                  injectedValue = cursor;
                }
              }
            }
            if (injectionFailure === null) {
              try {
                const parsedArguments = JSON.parse(toolCall.argumentsJson) as unknown;
                if (parsedArguments === null || typeof parsedArguments !== "object" ||
                    Array.isArray(parsedArguments)) {
                  throw new Error("参数不是 JSON 对象");
                }
                (parsedArguments as Record<string, unknown>)[preparedToolCall.inputFrom.parameter] =
                  injectedValue;
                injectedArgumentsJson = JSON.stringify(parsedArguments);
              } catch {
                injectionFailure = {
                  kind: "error",
                  callId: toolCall.callId,
                  errorCode: "tool-input-injection-failed",
                  errorMessage: "输入自动导入失败：注入后参数不是合法 JSON 对象",
                  isIdempotencyConfirmed: true,
                } as ToolCallResult;
              }
            }
          }
        }
      }
      if (injectionFailure !== null) {
        // 下游不执行：写入稳定错误结果，回填上下文后继续下一轮。
        const failedResult = injectionFailure;
        preparedToolCall.start = () => Promise.resolve(failedResult);
      }
      let toolResultPromise = startedToolResults.get(toolCall.callId);
      if (toolResultPromise === undefined) {
        let dependencyFailure: ToolCallResult | null = null;
        for (const dependencyCallId of preparedToolCall.dependsOn ?? []) {
          const dependencyResultPromise = startedToolResults.get(dependencyCallId);
          if (dependencyResultPromise === undefined) {
            dependencyFailure = {
              kind: "error",
              callId: toolCall.callId,
              errorCode: "tool-dependency-unresolved",
              errorMessage: "依赖的工具调用不在本轮可解析范围内：" + dependencyCallId,
              isIdempotencyConfirmed: true,
            } as ToolCallResult;
            break;
          }
          const dependencyResult = await dependencyResultPromise;
          if (dependencyResult.kind === "error") {
            dependencyFailure = {
              kind: "error",
              callId: toolCall.callId,
              errorCode: "tool-dependency-failed",
              errorMessage:
                "依赖的工具调用失败（" + dependencyCallId + "）：" + dependencyResult.errorMessage,
              isIdempotencyConfirmed: true,
            } as ToolCallResult;
            break;
          }
        }
        toolResultPromise =
          dependencyFailure !== null
            ? Promise.resolve(dependencyFailure)
            : preparedToolCall.start(injectedArgumentsJson);
        startedToolResults.set(toolCall.callId, toolResultPromise);
      }
      const toolResult = await toolResultPromise;
      /**
       * PERF-01-02 进程/任务测量（2026-10-02）：在**真实工具执行路径**上采集耗时样本，
       * 交给可选 sink 持久化（JSONL）供复算/分页/告警。测量失败不得影响业务。
       */
      /** G3b（第 217 轮）：把**成功工具**的完整输出交给上层（观测失败不得阻塞业务）。 */
      if (toolResult.kind === "success" && options.onToolSucceeded !== undefined) {
        try {
          options.onToolSucceeded(
            toolCall.toolName,
            toolResult.outputText,
            injectedArgumentsJson ?? toolCall.argumentsJson,
          );
        } catch {
          // 观测失败不得阻塞业务
        }
      }
      /**
       * 索引式工具面：激活器工具（缺省 describeTools）成功后，把它声明已加载的
       * 名称并入激活集 —— 下一轮迭代起这些工具进入 provider 声明面。
       * 激活解析失败不得阻塞业务（只丢该次激活，下一轮仍按旧集合声明）。
       */
      if (
        activatedToolNames !== null &&
        toolResult.kind === "success" &&
        toolCall.toolName === (options.indexedToolSurface!.activatorToolName ?? "describeTools")
      ) {
        try {
          const parsed = JSON.parse(toolCall.argumentsJson) as { names?: unknown };
          const names = Array.isArray(parsed?.names)
            ? (parsed.names as unknown[]).filter(
                (entry): entry is string => typeof entry === "string",
              )
            : [];
          const resolveName =
            options.indexedToolSurface!.resolveToolName ?? ((name: string) => name);
          for (const name of names) {
            const resolvedName = resolveName(name) ?? name;
            if (candidateDescriptorsByName!.has(resolvedName)) {
              activatedToolNames.add(resolvedName);
            }
          }
        } catch {
          // 激活失败不得阻塞业务
        }
      }
      /**
       * HISTORY-01-02（2026-10-18 第 38 轮）：把**失败工具调用**（含失败原因）交给上层。
       *
       * 为什么需要它：运行历史必须能回溯"失败调用"，而此前只有 `onToolSucceeded`，
       * 失败分支没有任何观测出口 ⇒ 历史会**静默丢失失败事件**。
       */
      if (toolResult.kind === "error" && options.onToolFailed !== undefined) {
        try {
          options.onToolFailed(toolCall.toolName, toolResult.errorMessage);
        } catch {
          // 观测失败不得阻塞业务
        }
      }
      if (options.perfSampleSink !== undefined) {
        try {
          await options.perfSampleSink({
            operationKind: "tool-call:" + toolCall.toolName,
            durationMilliseconds: Date.now() - toolExecutionStartedAtMilliseconds,
            outcome:
              toolResult.kind === "success"
                ? "success"
                : toolResult.errorCode === "provider-cancelled"
                  ? "cancelled"
                  : toolResult.isIdempotencyConfirmed === false
                    ? "unknown"
                    : "failure",
            toolName: toolCall.toolName,
          });
        } catch {
          // 观测失败不得阻塞业务（卡内：普通观测故障不得阻塞业务）。
        }
      }
      /**
       * DIAG-01 生产采集（2026-11-08，第 85 轮）：**真实执行失败**才上报诊断事件。
       *
       * **不上报的两种情况**（卡内硬约束：拒绝/取消不得记成故障）：
       * ① `provider-cancelled`（取消）；② `isExecutionRefusalErrorCode`（执行前即被拒，
       * 确定无副作用：权限拒绝、工具不存在、敏感内容禁读、作用域待授权/被拒、安装门禁等）。
       */
      if (
        options.diagnosticEventSink !== undefined &&
        toolResult.kind === "error" &&
        toolResult.errorCode !== "provider-cancelled" &&
        !isExecutionRefusalErrorCode(toolResult.errorCode)
      ) {
        try {
          await options.diagnosticEventSink({
            errorCode: toolResult.errorCode,
            messageText: toolResult.errorMessage,
            toolName: toolCall.toolName,
            stage: "tool",
            severity: "error",
          });
        } catch {
          // 观测失败不得阻塞业务
        }
      }
      /**
       * G2（2026-11-08，第 130 轮）：**执行后**把结果签名交给守卫累计「同一路径连续无进展」。
       * 端口缺省 ⇒ 跳过；守卫抛错 ⇒ 只丢弃该次观测，不改变业务结果。
       */
      if (options.progressGuardPort !== undefined) {
        /**
         * G2（2026-11-08，第 131 轮）**签名口径**：错误只用 `errorCode`、**不用**自由文本。
         *
         * 第 130 轮实测踩到：`resource-already-read` 的错误文本里带**倒计时**
         * （`remainingWaitMilliseconds`）⇒ 全文字签名**每次都不同** ⇒ `isNewProgress` 恒真、
         * 无进展永不累计、守卫形同虚设。**错误码才是稳定指纹**（与 `DiagnosticEvent` 用
         * `errorCode` 做分类/指纹同一口径）；成功则按**内容哈希**（内容变了才算进展）。
         */
        const outcomeSignature =
          toolResult.kind === "success"
            ? "success:" +
              createHash("sha256").update(toolResult.outputText).digest("hex").slice(0, 16)
            : "error:" + toolResult.errorCode;
        const pathKey = guardCallerKey + "->" + guardCalleeKey;
        const previousSignature = lastOutcomeSignatureByPath.get(pathKey);
        const isNewProgress = previousSignature !== outcomeSignature;
        lastOutcomeSignatureByPath.set(pathKey, outcomeSignature);
        let afterViolation: { kind: string; message: string; cycleChain: string[] } | null =
          null;
        try {
          afterViolation = await options.progressGuardPort({
            phase: "after-tool-execution",
            callerKey: guardCallerKey,
            calleeKey: guardCalleeKey,
            taskExecutionId: options.progressGuardTaskExecutionId ?? null,
            outcomeSignature,
            isNewProgress,
          });
        } catch {
          // 守卫自身故障不得阻塞业务
        }
        if (afterViolation !== null) {
          outcome = {
            reason: "error",
            detail: `活锁/循环守卫拦截（${afterViolation.kind}）：${afterViolation.message}`,
            iterationCount,
          };
          push({
            kind: "toolCallFinished",
            callId: toolCall.callId,
            result: "error",
            outputSummary: truncate(afterViolation.message),
            argumentsJson: toolCall.argumentsJson,
            outputText: afterViolation.message,
            errorCode: "progress-guard-violation",
          });
          isProgressGuardAborted = true;
          break;
        }
      }
      push({
        kind: "toolCallFinished",
        callId: toolCall.callId,
        result: toolResult.kind,
        argumentsJson: toolCall.argumentsJson,
        outputText: toolResult.kind === "success" ? toolResult.outputText : toolResult.errorMessage,
        outputSummary: truncate(
          (textTranslatedCallIds.has(toolCall.callId) ? "[文本工具调用转译] " : "") +
            (toolResult.kind === "success" ? toolResult.outputText : toolResult.errorMessage),
        ),
        errorCode: toolResult.kind === "error" ? toolResult.errorCode : undefined,
      });
      // 工具结果剔除：同工具同参数只保留最后一次输出（相同输出也只留一条）。
      // 2026-12-14 修复：成功与失败分开去重——后续的失败调用不得覆盖此前的成功输出
      //（用户语义：保留"最后一次成功输出"；失败结果单列，不被去重吞掉）。
      const toolResultKey =
        toolResult.kind + "|" + toolCall.toolName + "|" + canonicalizeToolArguments(toolCall.argumentsJson);
      const previousToolResultIndex = toolResultMessageKeyIndex.get(toolResultKey);
      if (previousToolResultIndex !== undefined) {
        conversationMessages.splice(previousToolResultIndex, 1);
        for (const [key, index] of toolResultMessageKeyIndex) {
          if (index > previousToolResultIndex) {
            toolResultMessageKeyIndex.set(key, index - 1);
          }
        }
      }
      toolResultMessageKeyIndex.set(toolResultKey, conversationMessages.length);
      // 将工具结果作为下一轮输入的一部分（默认按 OpenAI 规范 role="tool"）。
      conversationMessages.push(
        (options.buildToolResultMessage?.(
          toolCall.callId,
          toolCall.toolName,
          toolResult,
        ) as ProviderConversationMessage | undefined) ?? {
          role: "tool",
          tool_call_id: toolCall.callId,
          content: toToolResultContent(toolResult),
        },
      );
    }
    /**
     * G2（2026-11-08，第 131 轮）：守卫已中止 ⇒ **跳出外层 `while`**，
     * 不再请求模型、不再继续迭代（这才是"**有界中止**"；内层 `break` 单独不够）。
     */
    if (isProgressGuardAborted) {
      break;
    }
    // 本轮工具执行完毕：重申本地完成协议（真实模型常在工具执行后不再重复完成事件）。
    conversationMessages.push(buildCompletionProtocolRestatement());
  }

  const shouldReportEarlyStop = outcome.reason === "error";
  if (iterationCount >= options.maxLoopIterations && outcome.reason === "error") {
    outcome = {
      reason: "max-iterations",
      detail: `达到最大迭代次数 ${options.maxLoopIterations}`,
      iterationCount,
    };
  }
    /** G5（第 199 轮）[G5] 早停检测：有文本、无合法完成事件、以 error 收尾 ⇒ 上报事实（先归一 max-iterations detail 再上报，避免默认「循环未产生结果」误导诊断）。 */
    if (options.onEarlyStopDetected !== undefined && shouldReportEarlyStop) {
      const producedText = assistantTextBuffer.join("");
      if (producedText.length > 0) {
        try {
          options.onEarlyStopDetected({
            producedTextLength: producedText.length,
            iterationCount,
            outcomeDetail: outcome.detail,
          });
        } catch {
          // 观测失败不得阻塞业务
        }
      }
    }
  push({
    kind: "runFinished",
    agentId: agentRunInput.agentId,
    reason: mapOutcomeToEventReason(outcome.reason),
    detail: outcome.detail,
  });

  return {
    [Symbol.asyncIterator]: async function* () {
      for (const event of eventStream) {
        yield event;
      }
    },
  };
}

function mapOutcomeToEventReason(
  reason: ToolLoopOutcome["reason"],
): Extract<AgentEvent, { kind: "runFinished" }>["reason"] {
  switch (reason) {
    case "success":
      return "success";
    case "tool-failure-threshold":
      return "tool-failure-threshold";
    case "ambiguous":
      return "ambiguous";
    case "max-iterations":
      return "max-iterations";
    case "cancelled":
      return "cancelled";
    case "error":
      return "error";
  }
}

function truncate(text: string, maximumLength = 200): string {
  return text.length <= maximumLength ? text : `${text.slice(0, maximumLength)}…`;
}


