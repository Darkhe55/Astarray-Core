/**
 * Anthropic Messages 协议运行时（2026-10-02，多协议装配第一步）。
 *
 * 与 `OpenAiCompatibleRuntime` 同契约（AgentRuntime）：单次 run = 一次 provider 迭代，
 * 产出流式文本增量、工具调用声明与结束原因；工具执行循环由 ToolLoop 驱动。
 *
 * 协议要点（Anthropic Messages + SSE）：
 * - 鉴权用 `x-api-key`（不是 Bearer）；另有 `anthropic-version` 头；
 * - system 走**顶层** `system` 字段，messages 里不接受 system 角色；
 * - 工具结果必须是 **user** 消息内的 `tool_result` 块（不是 OpenAI 的 role="tool"）；
 * - `max_tokens` 必填；
 * - 流事件：`message_start` / `content_block_start` / `content_block_delta`
 *   （text_delta 或 input_json_delta）/ `content_block_stop` / `message_delta`（stop_reason）/ `message_stop`。
 *
 * API key 绝不进入日志/错误/事件：错误消息只含稳定领域信息。
 */
import { randomUUID } from "node:crypto";
import { DomainError } from "../core/errors.js";
import { extractToolCallAnnotations } from "./tool-call-annotations.js";
import { projectPromptWithOrigin } from "./prompt-origin-projection.js";
import {
  DEFAULT_PROVIDER_EGRESS_SCAN_MODE,
  applyProviderEgressScan,
  type ProviderEgressScanMode,
  type ProviderEgressScanOptions,
  type ProviderEgressScanRecord,
} from "./provider-egress-scan.js";
import type { AgentEvent } from "../core/events.js";
import type { AgentRunInput, AgentRuntime, ToolDescriptor } from "../core/types.js";
import {
  computeProviderRequestInputHash,
  type ProviderRequestUsageObserverPort,
} from "../measurement/provider-request-usage-observation.js";
import {
  describeProviderContentFilter,
  describeProviderHttpFailure,
  describeProviderNetworkFailure,
} from "./provider-failure.js";
import {
  createRawExchangeRecorder,
} from "./raw-exchange-journal.js";
// 复用既有适配器导出的协议标识与 API 版本，避免第二份定义漂移。
import {
  ANTHROPIC_MESSAGES_API_VERSION,
  ANTHROPIC_MESSAGES_PROTOCOL_NAME,
} from "./anthropic-gemini-adapters.js";

export const ANTHROPIC_MESSAGES_PROTOCOL = ANTHROPIC_MESSAGES_PROTOCOL_NAME;
export const ANTHROPIC_API_VERSION_HEADER_VALUE = ANTHROPIC_MESSAGES_API_VERSION;
/** 运行时协议版本（记录到 provider 注册；与 API 版本区分：后者是请求头值）。 */
export const ANTHROPIC_MESSAGES_RUNTIME_PROTOCOL_VERSION = "messages/stream-tools-2026-10-02";
/** `max_tokens` 为 Anthropic 必填项：账户级 maxTokens 配置优先，协议默认仅作兜底（8192 为在役 Claude 模型安全下限）。 */
export const ANTHROPIC_DEFAULT_MAX_TOKENS = 8_192;

export interface AnthropicMessagesRuntimeOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  requestTimeoutMilliseconds: number;
  /** 可注入以便测试。 */
  fetchImpl?: typeof fetch;
  /** 覆盖 `anthropic-version` 头（默认 2023-06-01）。 */
  anthropicVersion?: string;
  maxTokens?: number;
  /** Provider 运行时/协议标识（写进用量账目；缺省为 anthropic-messages）。 */
  providerIdentifier?: string;
  /**
   * 真实用量观测端口（2026-10-06 接线）。
   * 缺省 = `NOOP`：显式表示本装配不采集用量，不冒充已采集。
   */
  providerRequestUsageObserver?: ProviderRequestUsageObserverPort;
  /**
   * 接线缺口第 ③ 项（2026-10-28）：模型请求最终出口扫描模式。
   * 缺省 `record`（命中只记录不拦截）；`block` 需要用户显式开启。
   */
  egressScanMode?: ProviderEgressScanMode;
  egressAuditSink?: (record: ProviderEgressScanRecord) => void;
  /**
   * WEB-SEARCH-01：厂商原生搜索（设置 mode=vendor）。
   * 注入 Anthropic server 端工具 `web_search_20250305`：搜索由 Anthropic 在请求内执行，
   * harness 不再向模型暴露等价工具。server_tool_use / web_search_tool_result 块
   * 在流解析侧按"未知块类型忽略"天然容错。
   */
  vendorWebSearch?: { maximumSearchUses: number };
}

/** Anthropic 流事件的 usage 形态（`message_start.message.usage` / `message_delta.usage`）。 */
interface AnthropicUsagePayload {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

interface AnthropicStreamEvent {
  type?: string;
  index?: number;
  content_block?: { type?: string; id?: string; name?: string };
  delta?: {
    type?: string;
    text?: string;
    partial_json?: string;
    stop_reason?: string;
    thinking?: string;
  };
  // `usage` 可为显式 null（与 OpenAI 兼容侧同一类厂商形态），故类型与判空都必须容忍。
  message?: { usage?: AnthropicUsagePayload | null };
  usage?: AnthropicUsagePayload | null;
  error?: { type?: string; message?: string };
}

function readNonNegativeTokenCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.trunc(value);
}

export class AnthropicMessagesRuntime implements AgentRuntime {
  readonly supportsContinuationPrefill = true;
  private readonly fetchImpl: typeof fetch;
  /** 出口扫描选项（缺省 record：命中记录但不拦截）。 */
  private readonly egressScanOptions: ProviderEgressScanOptions;
  /** 每个实例对应一个具体 Agent；实例内递增即可区分该 Agent 的每次真实请求。 */
  private requestSequence = 0;
  /** V19-P2：实例唯一段——每次 new runtime 序号重置为 1，跨回合/跨主 Agent 续跑不得撞 requestIdentifier 触发同键异参拒收。 */
  private readonly requestInstanceToken = randomUUID().slice(0, 12);

  constructor(private readonly options: AnthropicMessagesRuntimeOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.egressScanOptions = {
      /** RELEASE-01-02（2026-11-23）：生产缺省 **block**；record/off 仅限显式隔离的诊断。 */
      mode: options.egressScanMode ?? DEFAULT_PROVIDER_EGRESS_SCAN_MODE,
      ...(options.egressAuditSink === undefined
        ? {}
        : { auditSink: options.egressAuditSink }),
    };
  }

  async *run(
    agentRunInput: AgentRunInput,
    cancellationSignal: AbortSignal,
  ): AsyncIterable<AgentEvent> {
    const requestBody = buildMessagesRequestBody(
      agentRunInput,
      this.options.model,
      this.options.maxTokens ?? ANTHROPIC_DEFAULT_MAX_TOKENS,
      this.options.vendorWebSearch,
    );
    const serializedRequestBody = JSON.stringify(requestBody);
    /**
     * 用量捕获（2026-10-06）：Anthropic 的流里 usage 是**权威来源**——
     * `message_start.message.usage.input_tokens` 给输入、
     * `message_delta.usage.output_tokens` 给最终输出（累计值）。
     * 此前这两处都被丢弃，导致产品路径永远写不出用量账目。
     */
    let observedInputTokenCount: number | null = null;
    let observedOutputTokenCount: number | null = null;
    let observedCachedInputTokenCount: number | null = null;
    let hasObservedUsagePayload = false;
    let hasReportedUsage = false;
    let hasStartedStream = false;
    this.requestSequence += 1;
    const requestIdentifier =
      "provider-request:" +
      agentRunInput.agentId +
      ":" +
      this.requestInstanceToken +
      ":" +
      String(this.requestSequence);
    /**
     * astarray-dev：原始请求/返回采集（与 OpenAI 兼容侧同一纪律）。
     * 关闭时不累积正文；开启时内存聚合后交给接收方排队写盘。
     */
    const rawRecorder = createRawExchangeRecorder({
      requestIdentifier,
      missionIdentifier: agentRunInput.missionId,
      agentInstanceIdentifier: agentRunInput.agentId,
      providerIdentifier:
        this.options.providerIdentifier ?? ANTHROPIC_MESSAGES_PROTOCOL_NAME,
      modelIdentifier: this.options.model,
      requestBodyJson: serializedRequestBody,
    });
    /** 工具调用块与结束原因在 try 外声明，`finally` 才能拿到最终聚合结果。 */
    const toolCallsByIndex = new Map<
      number,
      { id: string; name: string; arguments: string }
    >();
    let finalStopReason: string | null = null;
    const reportUsageOnce = async (): Promise<void> => {
      if (!hasStartedStream || hasReportedUsage) {
        return;
      }
      hasReportedUsage = true;
      const observer = this.options.providerRequestUsageObserver;
      if (observer === undefined) {
        return;
      }
      const hasCompleteUsage =
        observedInputTokenCount !== null && observedOutputTokenCount !== null;
      try {
        await observer.recordProviderRequestUsage({
          missionIdentifier: agentRunInput.missionId,
          taskIdentifier: null,
          sourceAgentInstanceId: agentRunInput.agentId,
          providerIdentifier: this.options.providerIdentifier ?? ANTHROPIC_MESSAGES_PROTOCOL,
          modelIdentifier: this.options.model,
          requestIdentifier,
          inputTokenCount: observedInputTokenCount,
          outputTokenCount: observedOutputTokenCount,
          cachedInputTokenCount: observedCachedInputTokenCount,
          requestInputHash: computeProviderRequestInputHash(serializedRequestBody),
          observedAtIso: new Date().toISOString(),
          // 未拿到完整 usage 时给出原因：不得记 0，也不得静默当作"无用量"。
          ...(hasCompleteUsage
            ? {}
            : {
                missingUsageReason: hasObservedUsagePayload
                  ? "provider-usage-incomplete"
                  : "provider-response-did-not-include-usage",
              }),
        });
      } catch {
        // 观测失败不得阻塞业务（沿用 perfSampleSink 的既定纪律）。
      }
    };
    const abortController = new AbortController();
    const timeoutHandle = setTimeout(() => {
      abortController.abort();
    }, this.options.requestTimeoutMilliseconds);
    const cancellationListener = () => {
      abortController.abort();
    };
    cancellationSignal.addEventListener("abort", cancellationListener);
    try {
      let response: Response;
      /**
       * 接线缺口第 ③ 项（2026-10-28）：**模型请求最终出口扫描**。
       *
       * 只扫请求体（消息内容），不扫请求头（`x-api-key` 是协议要求）；
       * 缺省 `record`：命中只记录不拦截；`block` 由用户显式开启。
       */
      /**
       * WIRING-04-02（2026-11-25）：**本地门禁拒绝 ⇒ failed-before-dispatch**。
       *
       * 出口扫描在传输 API 之前执行；被拦截时请求根本没发出去，
       * 因此只能报"未派发"，不能报 dispatched，也不能报 outcome-unknown。
       */
      try {
        applyProviderEgressScan({
          providerIdentifier:
            this.options.providerIdentifier ?? ANTHROPIC_MESSAGES_PROTOCOL,
          requestBodyJson: serializedRequestBody,
          options: this.egressScanOptions,
        });
      } catch (error) {
        agentRunInput.requestLifecycleObserver?.({
          kind: "failed-before-dispatch",
          requestIdentifier,
          reason: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
      /** 传输边界事实：`dispatched` 在真正调用传输 API 之前发布。 */
      agentRunInput.requestLifecycleObserver?.({
        kind: "dispatched",
        requestIdentifier,
      });
      try {
        response = await this.fetchImpl(this.options.baseUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": this.options.apiKey,
            "anthropic-version":
              this.options.anthropicVersion ?? ANTHROPIC_API_VERSION_HEADER_VALUE,
          },
          body: JSON.stringify(requestBody),
          signal: abortController.signal,
        });
      } catch (error) {
        /**
         * 已调用传输 API 但拿不到可靠对端响应（断网/超时/取消）⇒ outcome-unknown。
         * 这不是 delivered，也不是 failed-before-dispatch。
         */
        agentRunInput.requestLifecycleObserver?.({
          kind: "outcome-unknown",
          requestIdentifier,
          reason: error instanceof Error ? error.message : String(error),
        });
        if (cancellationSignal.aborted) {
          rawRecorder.setOutcome("cancelled");
          yield {
            kind: "runFinished",
            agentId: agentRunInput.agentId,
            reason: "cancelled",
            detail: "Provider 请求被取消",
          };
          return;
        }
        throw describeProviderNetworkFailure({
          error,
          isTimeout: abortController.signal.aborted,
          timeoutMilliseconds: this.options.requestTimeoutMilliseconds,
        });
      }
      /** 拿到对端响应即 acknowledged（HTTP 4xx/5xx 也算对端作答，不表示业务成功）。 */
      agentRunInput.requestLifecycleObserver?.({
        kind: "acknowledged",
        requestIdentifier,
      });
      if (!response.ok || !response.body) {
        throw await describeProviderHttpFailure(response, { modelIdentifier: this.options.model });
      }

      // 按 content block 累积：文本块直接转发；tool_use 块累积 id/name/部分 JSON。
      const closedToolBlockIndices = new Set<number>();
      let hasMessageStart = false;
      let hasMessageStop = false;
      hasStartedStream = true;

      for await (const event of readAnthropicStreamEvents(response.body)) {
        if (cancellationSignal.aborted) {
          rawRecorder.setOutcome("cancelled");
          yield {
            kind: "runFinished",
            agentId: agentRunInput.agentId,
            reason: "cancelled",
            detail: "流式输出被取消",
          };
          return;
        }
        if (event.type === "error") {
          if (event.error?.type === "content_filter" || event.error?.type === "refusal") {
            throw describeProviderContentFilter({
              providerLabel: "Anthropic Messages 流式 error 事件",
              signal: `type=${event.error.type}`,
            });
          }
          const safeType =
            typeof event.error?.type === "string" &&
            /^[A-Za-z0-9_.-]{1,64}$/u.test(event.error.type)
              ? event.error.type
              : "unknown";
          throw new DomainError(
            "provider-protocol-error",
            `Provider 返回错误事件（${safeType}）：请求失败，未释放任何工具调用。`,
          );
        }
        if (event.type === "message_start") {
          hasMessageStart = true;
          // 输入侧 usage 在 message_start 的 message.usage 内（权威值，不是本地估算）。
          const startUsage = event.message?.usage;
          if (startUsage !== undefined && startUsage !== null) {
            hasObservedUsagePayload = true;
            observedInputTokenCount = readNonNegativeTokenCount(startUsage.input_tokens);
            observedCachedInputTokenCount = readNonNegativeTokenCount(
              startUsage.cache_read_input_tokens,
            );
            const startOutputTokenCount = readNonNegativeTokenCount(startUsage.output_tokens);
            if (startOutputTokenCount !== null) {
              observedOutputTokenCount = startOutputTokenCount;
            }
          }
          continue;
        }
        if (event.type === "content_block_start" && event.content_block?.type === "tool_use") {
          toolCallsByIndex.set(event.index ?? 0, {
            id: event.content_block.id ?? "",
            name: event.content_block.name ?? "",
            arguments: "",
          });
          continue;
        }
        if (event.type === "content_block_delta") {
          if (event.delta?.type === "text_delta" && event.delta.text !== undefined) {
            rawRecorder.appendTextDelta(event.delta.text);
            yield { kind: "textDelta", deltaText: event.delta.text };
            continue;
          }
          /**
           * 扩展思考（extended thinking）：thinking_delta 与 OpenAI 兼容侧的
           * reasoning_content 同义，统一走 reasoningDelta 事件并进原始采集；
           * signature_delta 是签名校验材料，不是正文，忽略。
           */
          if (event.delta?.type === "thinking_delta" && event.delta.thinking !== undefined) {
            rawRecorder.appendReasoningDelta(event.delta.thinking);
            yield { kind: "reasoningDelta", deltaText: event.delta.thinking };
            continue;
          }
          if (event.delta?.type === "input_json_delta") {
            const current = toolCallsByIndex.get(event.index ?? 0);
            if (current !== undefined && event.delta.partial_json !== undefined) {
              current.arguments += event.delta.partial_json;
            }
            continue;
          }
          continue;
        }
        if (event.type === "content_block_stop") {
          if (event.index !== undefined) {
            closedToolBlockIndices.add(event.index);
          }
          continue;
        }
        if (event.type === "message_stop") {
          hasMessageStop = true;
          continue;
        }
        if (event.type === "message_delta") {
          /**
           * usage 在 `message_delta.usage`（累计终值）。
           *
           * 覆盖规则（2026-10-06 真实实测修正）：`message_delta` 是**累计终值**，
           * 凡它给出的字段一律**覆盖** `message_start` 的初值。
           * 首版实现只在"初值为 null"时才接受 delta，而 unisound `u2-flash` 的
           * `message_start.message.usage.input_tokens` 是 **0**、真实输入 token 只在
           * delta 给出，导致账目里 input 全被钉成 0（实测踩到，已有单测反例 ⑤）。
           */
          const deltaUsage = event.usage;
          if (deltaUsage !== undefined && deltaUsage !== null) {
            hasObservedUsagePayload = true;
            const deltaInputTokenCount = readNonNegativeTokenCount(deltaUsage.input_tokens);
            if (deltaInputTokenCount !== null) {
              observedInputTokenCount = deltaInputTokenCount;
            }
            const deltaOutputTokenCount = readNonNegativeTokenCount(deltaUsage.output_tokens);
            if (deltaOutputTokenCount !== null) {
              observedOutputTokenCount = deltaOutputTokenCount;
            }
            const deltaCachedInputTokenCount = readNonNegativeTokenCount(
              deltaUsage.cache_read_input_tokens,
            );
            if (deltaCachedInputTokenCount !== null) {
              observedCachedInputTokenCount = deltaCachedInputTokenCount;
            }
          }
          if (event.delta?.stop_reason !== undefined) {
            finalStopReason = event.delta.stop_reason;
          }
          continue;
        }
      }

      if (!hasMessageStart) {
        throw new DomainError(
          "provider-protocol-error",
          "流缺少 message_start：拒绝按不完整协议释放结果。",
        );
      }
      if (!hasMessageStop) {
        throw new DomainError(
          "provider-protocol-error",
          "流在 message_stop 前结束（EOF）：拒绝释放工具调用。",
        );
      }
      if (toolCallsByIndex.size > 0) {
        if (finalStopReason !== "tool_use") {
          throw new DomainError(
            "provider-protocol-error",
            `存在工具块但 stop_reason 不是 tool_use（${finalStopReason ?? "缺失"}）：整批不释放。`,
          );
        }
        const seenCallIdentifiers = new Set<string>();
        const validatedToolCalls: { id: string; name: string; arguments: string }[] = [];
        for (const [index, toolCall] of toolCallsByIndex) {
          if (!closedToolBlockIndices.has(index)) {
            throw new DomainError(
              "provider-protocol-error",
              `工具块 #${String(index)} 未闭合：整批不释放。`,
            );
          }
          if (toolCall.id.trim() === "" || toolCall.name.trim() === "") {
            throw new DomainError(
              "provider-protocol-error",
              "工具调用缺少 id 或名称：整批不释放。",
            );
          }
          if (seenCallIdentifiers.has(toolCall.id)) {
            throw new DomainError(
              "provider-protocol-error",
              `工具调用 ID 重复（${toolCall.id}）：整批不释放。`,
            );
          }
          seenCallIdentifiers.add(toolCall.id);
          if (toolCall.arguments.trim() === "") {
            throw new DomainError(
              "provider-protocol-error",
              `工具调用 ${toolCall.id} 缺少参数：整批不释放。`,
            );
          }
          let parsedArguments: unknown;
          try {
            parsedArguments = JSON.parse(toolCall.arguments);
          } catch {
            throw new DomainError(
              "provider-protocol-error",
              `工具调用 ${toolCall.id} 的参数不是合法 JSON：整批不释放。`,
            );
          }
          if (
            parsedArguments === null ||
            typeof parsedArguments !== "object" ||
            Array.isArray(parsedArguments)
          ) {
            throw new DomainError(
              "provider-protocol-error",
              `工具调用 ${toolCall.id} 的参数不是 JSON 对象：整批不释放。`,
            );
          }
          validatedToolCalls.push(toolCall);
        }
        for (const toolCall of validatedToolCalls) {
          const annotations = extractToolCallAnnotations(toolCall.arguments);
          yield {
            kind: "toolCallRequested",
            callId: toolCall.id,
            toolName: toolCall.name,
            argumentsJson: annotations.argumentsJson,
            ...(annotations.estimatedDurationMilliseconds === undefined
              ? {}
              : { estimatedDurationMilliseconds: annotations.estimatedDurationMilliseconds }),
            ...(annotations.dependsOn === undefined ? {} : { dependsOn: annotations.dependsOn }),
            ...(annotations.inputFrom === undefined ? {} : { inputFrom: annotations.inputFrom }),
          };
        }
        yield {
          kind: "runFinished",
          agentId: agentRunInput.agentId,
          reason: "tool-calls",
          detail: `请求工具调用 ${String(toolCallsByIndex.size)} 个`,
        };
        rawRecorder.setOutcome("tool-calls");
        return;
      }
      // Anthropic 正常结束为 end_turn；stop_sequence 亦视为正常收尾。
      if (finalStopReason === "end_turn" || finalStopReason === "stop_sequence") {
        yield {
          kind: "runFinished",
          agentId: agentRunInput.agentId,
          reason: "success",
          detail: "Provider 输出完成",
        };
        return;
      }
      if (finalStopReason === "refusal" || finalStopReason === "content_filter") {
        throw describeProviderContentFilter({
          providerLabel: "Anthropic Messages",
          signal: `stop_reason=${finalStopReason}`,
        });
      }
      throw new DomainError(
        "provider-protocol-error",
        `Provider 异常结束: stop_reason=${finalStopReason ?? "未知"}`,
      );
    } catch (error) {
      /**
       * 外部取消：即使流读取抛 AbortError，也必须收敛为 cancelled，
       * 而不是把取消伪装成协议/网络失败。
       */
      if (cancellationSignal.aborted) {
        rawRecorder.setOutcome("cancelled");
        yield {
          kind: "runFinished",
          agentId: agentRunInput.agentId,
          reason: "cancelled",
          detail: "Provider 流被取消",
        };
        return;
      }
      /**
       * AUDIT-REPAIR-01：超时与协议错误必须使用不同错误类别。
       * 只有内部超时（非外部取消）且尚未形成领域错误时才转成 provider-timeout。
       */
      let finalError: unknown = error;
      if (
        abortController.signal.aborted &&
        !cancellationSignal.aborted &&
        !(error instanceof DomainError)
      ) {
        finalError = new DomainError(
          "provider-timeout",
          `Provider 流在超时内未完成（${String(this.options.requestTimeoutMilliseconds)}ms）。`,
        );
      }
      rawRecorder.captureError(finalError);
      throw finalError;
    } finally {
      clearTimeout(timeoutHandle);
      cancellationSignal.removeEventListener("abort", cancellationListener);
      // 无论正常收尾还是取消，只要拿到过流就把用量事实交给观测端口（幂等，只报一次）。
      await reportUsageOnce();
      rawRecorder.recordOnce({
        finishReason: finalStopReason,
        toolCalls: [...toolCallsByIndex.values()].map((toolCall) => ({
          id: toolCall.id,
          name: toolCall.name,
          argumentsJson: toolCall.arguments,
        })),
        usage: {
          inputTokenCount: observedInputTokenCount,
          outputTokenCount: observedOutputTokenCount,
          cachedInputTokenCount: observedCachedInputTokenCount,
        },
      });
    }
  }
}

/** 构造 Anthropic Messages 请求体（system 走顶层；工具结果走 user + tool_result 块）。 */
export function buildMessagesRequestBody(
  agentRunInput: AgentRunInput,
  model: string,
  maxTokens: number,
  vendorWebSearch?: { maximumSearchUses: number },
): unknown {
  /**
   * AUDIT-REPAIR-01：ToolLoop 的本地 system 指导不能丢，也不能把工具正文升为 system。
   * 按原顺序追加到顶层 system 字段。
   */
  const guidanceTexts: string[] = [];
  for (const rawMessage of agentRunInput.toolResultMessages ?? []) {
    if (rawMessage === null || typeof rawMessage !== "object") continue;
    const message = rawMessage as { role?: unknown; content?: unknown };
    if (message.role === "system" && typeof message.content === "string") {
      guidanceTexts.push(message.content);
    }
  }
  const systemText = [agentRunInput.systemPrompt, ...guidanceTexts]
    .filter((text) => text.trim() !== "")
    .join("\n\n");
  const toolPayload = [
    ...agentRunInput.availableToolDescriptors.map((descriptor: ToolDescriptor) => ({
      name: descriptor.name,
      description: descriptor.summary,
      input_schema: descriptor.inputSchema ?? { type: "object", properties: {} },
    })),
    /**
     * WEB-SEARCH-01：厂商原生搜索（server 端工具，无 input_schema——由 Anthropic 执行）。
     * max_uses 限定单次回答的搜索次数，对应设置里的「默认调用设置」。
     */
    ...(vendorWebSearch === undefined
      ? []
      : [
          {
            type: "web_search_20250305",
            name: "web_search",
            max_uses: vendorWebSearch.maximumSearchUses,
          },
        ]),
  ];
  const prefillText = agentRunInput.continuationPrefill?.trimEnd() ?? "";
  return {
    model,
    max_tokens: maxTokens,
    stream: true,
    system: systemText,
    messages: [
      /** COMM-ENVELOPE P2：来源头投影（agent/system 来源加头；user 原文）。 */
      {
        role: "user",
        content: projectPromptWithOrigin(agentRunInput.userPrompt, agentRunInput.promptOrigin),
      },
      ...convertPriorMessagesToAnthropicMessages(agentRunInput.toolResultMessages ?? []),
      // Anthropic prefill 尾部空白会被 400 拒绝，必须 trimEnd；trim 后为空则不追加
      ...(prefillText !== "" ? [{ role: "assistant", content: prefillText }] : []),
    ],
    /**
     * 2026-12-19：与 OpenAI 兼容端点同规——工具面为空时整个省略
     * tools / tool_choice 字段（空数组属非法请求形态，不是"无工具"）。
     */
    ...(toolPayload.length === 0 ? {} : { tools: toolPayload, tool_choice: { type: "auto" } }),
  };
}

interface UnknownMessageRecord {
  role?: unknown;
  content?: unknown;
  tool_call_id?: unknown;
  tool_calls?: unknown;
}

/**
 * 把前序迭代消息转换为 Anthropic 形态。
 *
 * ToolLoop 默认按 OpenAI 规范回填（`role="tool"`、`assistant.tool_calls`）；
 * Anthropic 要求：
 *  - assistant 的工具调用是 `content: [{type:"tool_use", id, name, input}]`；
 *  - 工具结果是 **user** 消息里的 `content: [{type:"tool_result", tool_use_id, content}]`；
 *  - 相邻同角色消息必须合并为一条（Anthropic 要求 user/assistant 交替）。
 */
export function convertPriorMessagesToAnthropicMessages(
  priorMessages: unknown[],
): Array<{ role: "user" | "assistant"; content: unknown }> {
  const converted: Array<{ role: "user" | "assistant"; content: unknown }> = [];
  for (const rawMessage of priorMessages) {
    if (rawMessage === null || typeof rawMessage !== "object") {
      continue;
    }
    const message = rawMessage as UnknownMessageRecord;
    const role = typeof message.role === "string" ? message.role : "";
    if (role === "tool") {
      appendAnthropicMessage(converted, "user", [
        {
          type: "tool_result",
          tool_use_id: typeof message.tool_call_id === "string" ? message.tool_call_id : "",
          content: typeof message.content === "string" ? message.content : "",
        },
      ]);
      continue;
    }
    if (role === "assistant") {
      const contentBlocks: unknown[] = [];
      if (typeof message.content === "string" && message.content !== "") {
        contentBlocks.push({ type: "text", text: message.content });
      }
      if (Array.isArray(message.tool_calls)) {
        for (const rawToolCall of message.tool_calls) {
          if (rawToolCall === null || typeof rawToolCall !== "object") {
            continue;
          }
          const toolCall = rawToolCall as {
            id?: unknown;
            function?: { name?: unknown; arguments?: unknown };
          };
          contentBlocks.push({
            type: "tool_use",
            id: typeof toolCall.id === "string" ? toolCall.id : "",
            name:
              typeof toolCall.function?.name === "string" ? toolCall.function.name : "",
            input: parseToolArguments(toolCall.function?.arguments),
          });
        }
      }
      appendAnthropicMessage(converted, "assistant", contentBlocks);
      continue;
    }
    if (role === "user") {
      appendAnthropicMessage(converted, "user", [
        { type: "text", text: typeof message.content === "string" ? message.content : "" },
      ]);
      continue;
    }
    // 其它角色（如本地 system 指导）不进入 Anthropic messages：由调用方经 system 传递。
  }
  return converted;
}

function appendAnthropicMessage(
  converted: Array<{ role: "user" | "assistant"; content: unknown }>,
  role: "user" | "assistant",
  contentBlocks: unknown[],
): void {
  if (contentBlocks.length === 0) {
    return;
  }
  const previous = converted[converted.length - 1];
  if (previous !== undefined && previous.role === role && Array.isArray(previous.content)) {
    previous.content = [...previous.content, ...contentBlocks];
    return;
  }
  converted.push({ role, content: contentBlocks });
}

/**
 * AUDIT-REPAIR-01：历史工具参数**不得**被替换成 {}。
 * 空串/缺失/非法 JSON 都是协议错误；合法字符串 "{}" 保留。
 */
function parseToolArguments(rawArguments: unknown): unknown {
  if (typeof rawArguments !== "string" || rawArguments.trim() === "") {
    throw new DomainError(
      "invalid-tool-arguments",
      "历史工具调用缺少参数：拒绝伪造空对象。",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    throw new DomainError(
      "invalid-tool-arguments",
      "历史工具调用参数不是合法 JSON：拒绝替换为空对象。",
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DomainError(
      "invalid-tool-arguments",
      "历史工具调用参数必须是 JSON 对象。",
    );
  }
  return parsed;
}

/**
 * 增量读取 Anthropic SSE 流：逐块解码（处理跨字节 UTF-8），按 `data:` 行解析事件。
 */
export async function* readAnthropicStreamEvents(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<AnthropicStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let bufferedText = "";
  /** 按 SSE 事件边界累积 data 行（多行 data 用换行连接）。 */
  let dataLines: string[] = [];
  function* flushEvent(): Iterable<AnthropicStreamEvent> {
    if (dataLines.length === 0) return;
    const payload = dataLines.join("\n");
    dataLines = [];
    if (payload.trim() === "" || payload.trim() === "[DONE]") return;
    try {
      yield JSON.parse(payload) as AnthropicStreamEvent;
    } catch {
      throw new DomainError(
        "provider-protocol-error",
        "SSE 数据事件不是合法 JSON：拒绝静默丢弃。",
      );
    }
  }
  function* processLine(rawLine: string): Iterable<AnthropicStreamEvent> {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line === "") {
      yield* flushEvent();
      return;
    }
    /** 注释/心跳字段（以冒号开头）与 event/id/retry 字段不承载 JSON。 */
    if (line.startsWith(":")) return;
    if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).replace(/^ /u, ""));
    }
  }
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value !== undefined) {
        bufferedText += decoder.decode(value, { stream: true });
      }
      let newlineIndex = bufferedText.indexOf("\n");
      while (newlineIndex >= 0) {
        const line = bufferedText.slice(0, newlineIndex);
        bufferedText = bufferedText.slice(newlineIndex + 1);
        yield* processLine(line);
        newlineIndex = bufferedText.indexOf("\n");
      }
    }
    bufferedText += decoder.decode();
    if (bufferedText.length > 0) {
      yield* processLine(bufferedText);
      bufferedText = "";
    }
    yield* flushEvent();
  } finally {
    reader.releaseLock();
  }
}

