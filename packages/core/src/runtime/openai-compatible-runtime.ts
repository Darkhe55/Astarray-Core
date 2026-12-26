/**
 * OpenAI 兼容运行时（T07）。
 * 单次 run = 一次 provider 迭代：流式输出 + 工具调用声明 + 结束原因。
 * 完整工具执行循环由 ToolLoop 驱动。
 * API key 绝不进入日志/错误/事件：错误消息仅含稳定领域信息。
 */
import { randomUUID } from "node:crypto";
import { DomainError } from "../core/errors.js";
import { extractToolCallAnnotations } from "./tool-call-annotations.js";
import { projectPromptWithOrigin } from "./prompt-origin-projection.js";
import path from "node:path";
import { appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import {
  DEFAULT_PROVIDER_EGRESS_SCAN_MODE,
  applyProviderEgressScan,
  type ProviderEgressScanMode,
  type ProviderEgressScanOptions,
  type ProviderEgressScanRecord,
} from "./provider-egress-scan.js";
import type { AgentEvent } from "../core/events.js";
import type {
  AgentRunInput,
  AgentRuntime,
  ToolDescriptor,
} from "../core/types.js";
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

export interface OpenAiCompatibleRuntimeOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  requestTimeoutMilliseconds: number;
  /** 单次输出上限（来自模型能力）；不传则不下发 max_tokens。 */
  maxTokens?: number;
  /** 可注入以便测试。 */
  fetchImpl?: typeof fetch;
  /** Provider 运行时/协议标识（写进用量账目；缺省为 openai-compatible）。 */
  providerIdentifier?: string;
  /**
   * 真实用量观测端口（2026-10-06 接线）。
   * 缺省 = 不上报：显式表示本装配不采集用量，不冒充已采集。
   */
  providerRequestUsageObserver?: ProviderRequestUsageObserverPort;
  /**
   * 模型请求最终出口扫描模式。
   * **2026-11-23（RELEASE-01-02）起缺省 `block`**（命中即拒发）；`record`/`off` 仅限显式隔离诊断。
   */
  egressScanMode?: ProviderEgressScanMode;
  egressAuditSink?: (record: ProviderEgressScanRecord) => void;
  /**
   * WEB-SEARCH-01：厂商原生搜索（设置 mode=vendor）。
   * 仅官方 OpenAI 端点（api.openai.com）注入 `web_search_options`——
   * 该参数是 OpenAI 专有扩展，兼容厂商收到未知字段可能 400，不盲目下发。
   * 其他兼容端点请改用「自定义接口」模式。
   */
  vendorWebSearch?: { maximumSearchUses: number };
}

interface OpenAiToolCallDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface OpenAiChoiceDelta {
  delta?: { content?: string | null; tool_calls?: OpenAiToolCallDelta[] };
  finish_reason?: string | null;
}

/** OpenAI 兼容流式 usage 形态（需请求 `stream_options.include_usage`）。 */
interface OpenAiUsagePayload {
  prompt_tokens?: number;
  completion_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
}

interface OpenAiStreamChunk {
  choices?: OpenAiChoiceDelta[];
  /**
   * 收尾 chunk 携带真实 usage；**中间 chunk 常显式发 `null`**（unisound 实测），
   * 因此类型必须允许 null，解析也必须容忍 null。
   */
  usage?: OpenAiUsagePayload | null;
  /** 部分 OpenAI 兼容端点在 SSE 中直接下发结构化 error 分片（如 code=content_filter）。 */
  error?: { code?: unknown; type?: unknown; message?: unknown } | null;
}

function readNonNegativeTokenCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.trunc(value);
}

/** `finish_reason="length"` 截断终态 detail 的稳定标记（ToolLoop/Worker 据此识别截断早停）。 */
export const PROVIDER_OUTPUT_TRUNCATED_DETAIL_MARKER = "provider-output-truncated";

/**
 * 按 baseUrl 主机名识别厂商私有 assistant prefill 模式：
 * DeepSeek 用 `prefix:true`（仅 beta 端点），Kimi/Moonshot 用 `partial:true`；
 * OpenAI 官方与代理网关无统一私有 prefill，返回 null 由调用方回退 prompt 续跑。
 */
export function detectOpenAiContinuationPrefillMode(
  baseUrl: string,
): "prefix" | "partial" | null {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase();
    if (hostname === "api.deepseek.com") return "prefix";
    if (hostname === "api.moonshot.cn" || hostname === "api.moonshot.ai") return "partial";
    return null;
  } catch {
    return null;
  }
}

/** 换算 prefill 续写端点：DeepSeek prefix 仅 beta base_url 提供；形态不符返回 null 供回退。 */
export function resolveContinuationEndpoint(
  baseUrl: string,
  mode: "prefix" | "partial" | null,
): string | null {
  if (mode !== "prefix") return baseUrl;
  if (baseUrl.includes("/v1/chat/completions")) {
    return baseUrl.replace("/v1/", "/beta/");
  }
  if (baseUrl.endsWith("/beta/chat/completions")) return baseUrl;
  if (baseUrl.endsWith("/chat/completions")) {
    return baseUrl.slice(0, -"/chat/completions".length) + "/beta/chat/completions";
  }
  return null;
}

export class OpenAiCompatibleRuntime implements AgentRuntime {
  readonly supportsContinuationPrefill: boolean;
  private readonly continuationPrefillMode: "prefix" | "partial" | null;
  private readonly fetchImpl: typeof fetch;
  /** 出口扫描选项（缺省 record：命中记录但不拦截）。 */
  private readonly egressScanOptions: ProviderEgressScanOptions;
  /** 每个实例对应一个具体 Agent；实例内递增即可区分该 Agent 的每次真实请求。 */
  private requestSequence = 0;
  /** V19-P2：实例唯一段——每次 new runtime 序号重置为 1，跨回合/跨主 Agent 续跑不得撞 requestIdentifier 触发同键异参拒收。 */
  private readonly requestInstanceToken = randomUUID().slice(0, 12);

  constructor(private readonly options: OpenAiCompatibleRuntimeOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.continuationPrefillMode = detectOpenAiContinuationPrefillMode(options.baseUrl);
    // 端点形态不可换算为 prefill 专用端点时整体关闭能力位，让上层直接走 prompt 续跑，避免静默重生成拼重
    this.supportsContinuationPrefill =
      this.continuationPrefillMode !== null &&
      resolveContinuationEndpoint(options.baseUrl, this.continuationPrefillMode) !== null;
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
    const prefillMode = this.continuationPrefillMode;
    const prefillContent = agentRunInput.continuationPrefill ?? "";
    const prefillEndpoint =
      prefillMode !== null && prefillContent.trim() !== ""
        ? resolveContinuationEndpoint(this.options.baseUrl, prefillMode)
        : null;
    const assistantPrefill =
      prefillMode !== null && prefillEndpoint !== null && prefillContent.trim() !== ""
        ? { mode: prefillMode, content: prefillContent }
        : undefined;
    const requestBody = buildChatRequestBody(
      agentRunInput,
      this.options.model,
      this.options.maxTokens,
      this.options.vendorWebSearch === undefined ||
        !/^https:\/\/api\.openai\.com(?:\/|$)/.test(this.options.baseUrl)
        ? undefined
        : this.options.vendorWebSearch,
      assistantPrefill,
    );
    const serializedRequestBody = JSON.stringify(requestBody);
    /**
     * 用量捕获（2026-10-06）：OpenAI 兼容协议**默认不返回**流式 usage，
     * 必须显式请求 `stream_options.include_usage`；返回的 usage 在**最后一个**
     * 「只有 usage、没有 choices」的 chunk 上（因此读数必须发生在 choices 判空之前）。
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
     * astarray-dev：原始请求/返回采集（缺省关闭；由装配层 `public-sdk` 安装接收方）。
     * 关闭时**不累积正文**；开启时也只是在内存里聚合，最终交给接收方排队写盘。
     */
    const rawRecorder = createRawExchangeRecorder({
      requestIdentifier,
      missionIdentifier: agentRunInput.missionId,
      agentInstanceIdentifier: agentRunInput.agentId,
      providerIdentifier: this.options.providerIdentifier ?? "openai-compatible",
      modelIdentifier: this.options.model,
      requestBodyJson: serializedRequestBody,
    });
    /** 工具调用与结束原因在 try 外声明，`finally` 才能拿到最终聚合结果。 */
    const accumulatedToolCalls = new Map<
      number,
      { id: string; name: string; arguments: string }
    >();
    let finalFinishReason: string | null = null;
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
          providerIdentifier:
            this.options.providerIdentifier ?? "openai-compatible",
          modelIdentifier: this.options.model,
          requestIdentifier,
          inputTokenCount: observedInputTokenCount,
          outputTokenCount: observedOutputTokenCount,
          cachedInputTokenCount: observedCachedInputTokenCount,
          requestInputHash: computeProviderRequestInputHash(serializedRequestBody),
          observedAtIso: new Date().toISOString(),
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
       * 只扫请求体；缺省 `record`（命中记录但发送）；`block` 由用户显式开启。
       */
      applyProviderEgressScan({
        providerIdentifier: this.options.providerIdentifier ?? "openai-compatible",
        requestBodyJson: serializedRequestBody,
        options: this.egressScanOptions,
      });
      /**
       * WIRING-04-02：**传输边界事实**。`dispatched` 在真正调用传输 API 前发布。
       */
      agentRunInput.requestLifecycleObserver?.({
        kind: "dispatched",
        requestIdentifier,
      });
      try {
        response = await this.fetchImpl(prefillEndpoint ?? this.options.baseUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.options.apiKey}`,
          },
          body: JSON.stringify(requestBody),
          signal: abortController.signal,
        });
      } catch (error) {
        /**
         * WIRING-04-02：已调用传输 API 却拿不到对端响应（断网/超时/取消）
         * ⇒ `outcome-unknown`（不是 delivered，也不是 failed-before-dispatch）。
         */
        agentRunInput.requestLifecycleObserver?.({
          kind: "outcome-unknown",
          requestIdentifier,
          reason: error instanceof Error ? error.message : String(error),
        });
        // 只有调用方取消才算 cancelled；本适配器超时（abortController）必须报超时失败。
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
      /**
       * WIRING-04-02：拿到对端响应即 `acknowledged`（HTTP 4xx/5xx 也算对端作答）。
       */
      agentRunInput.requestLifecycleObserver?.({
        kind: "acknowledged",
        requestIdentifier,
      });
      if (!response.ok || !response.body) {
        throw await describeProviderHttpFailure(response, { modelIdentifier: this.options.model });
      }
      const chunks = readOpenAiStreamChunks(response.body);
      hasStartedStream = true;
      for await (const chunk of chunks) {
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
        if (chunk.error !== undefined && chunk.error !== null) {
          const errorCode = chunk.error.code;
          const errorType = chunk.error.type;
          if (
            (typeof errorCode === "string" && errorCode.toLowerCase() === "content_filter") ||
            (typeof errorType === "string" && errorType.toLowerCase() === "content_filter")
          ) {
            throw describeProviderContentFilter({
              providerLabel: "OpenAI 兼容接口流式 error 分片",
              signal: "code/type=content_filter",
            });
          }
        }
        // usage 必须**先于** choices 判空读取：收尾 chunk 只有 usage、没有 choices。
        // 注意 `usage` 可以是显式 `null`（unisound 等厂商在中间 chunk 就这么发）：
        // 只判 `!== undefined` 会抛 "Cannot read properties of null"——真实运行踩到过。
        const chunkUsage = chunk.usage;
        if (chunkUsage !== undefined && chunkUsage !== null) {
          hasObservedUsagePayload = true;
          const inputTokenCount = readNonNegativeTokenCount(chunkUsage.prompt_tokens);
          if (inputTokenCount !== null) {
            observedInputTokenCount = inputTokenCount;
          }
          const outputTokenCount = readNonNegativeTokenCount(chunkUsage.completion_tokens);
          if (outputTokenCount !== null) {
            observedOutputTokenCount = outputTokenCount;
          }
          const cachedInputTokenCount = readNonNegativeTokenCount(
            chunkUsage.prompt_tokens_details?.cached_tokens,
          );
          if (cachedInputTokenCount !== null) {
            observedCachedInputTokenCount = cachedInputTokenCount;
          }
        }
        const choice = chunk.choices?.[0];
        if (choice === undefined) {
          continue;
        }
        const delta = choice.delta;
        if (delta?.content !== undefined && delta.content !== null) {
          rawRecorder.appendTextDelta(delta.content);
          yield { kind: "textDelta", deltaText: delta.content };
        }
        /**
         * 2026-12-02：部分 OpenAI 兼容 Provider 把思考放在 reasoning_content /
         * reasoning 字段；不采信就会表现为“没有思考内容”。只把非空字符串当作增量，
         * 未知结构忽略，绝不把数组/对象硬转成文本。
         */
        const reasoningDelta = (delta as {
          reasoning_content?: unknown;
          reasoning?: unknown;
        } | undefined);
        const reasoningText =
          typeof reasoningDelta?.reasoning_content === "string"
            ? reasoningDelta.reasoning_content
            : typeof reasoningDelta?.reasoning === "string"
              ? reasoningDelta.reasoning
              : null;
        if (reasoningText !== null && reasoningText !== "") {
          rawRecorder.appendReasoningDelta(reasoningText);
          yield { kind: "reasoningDelta", deltaText: reasoningText };
        }
        for (const toolCallDelta of delta?.tool_calls ?? []) {
          const toolCallIndex = toolCallDelta.index ?? 0;
          /**
           * ⚠️ 2026-11-08 修复（**真实用户实测发现**）：`id` 的默认值**不能是空串**。
           *
           * 实测：某真实 Provider（sensenova）的流式响应**从不携带 `id`**
           * ⇒ 原来这里留 `""` ⇒ 一路传到检查点，被 schema
           * `toolCallIdentifier: z.string().min(1)` 拒绝 ⇒ 报
           * 「检查点非法: toolCalls[0].toolCallIdentifier Too small」
           * ⇒ **任务直接终止、mission 变 blocked**（实测约 6 秒内）。
           *
           * 影响面：**任何不返回 tool_call id 的 OpenAI 兼容 Provider，凡是需要调工具
           * 的任务都会失败**；而且它表现为"待授权区没有内容"，因为任务在
           * **能产生授权请求之前**就死了 —— 极易被误判成权限问题。
           *
           * 修法：缺 id 时**合成一个确定性标识**（含请求标识与序号 ⇒ 同一次运行内
           * 不与其他工具调用撞名、且可复现）。若 Provider 在后续分片带来真 id，
           * 下面的赋值会**覆盖**合成值 ⇒ **Provider 的 id 优先**。
           */
          const currentToolCall = accumulatedToolCalls.get(toolCallIndex) ?? {
            id: requestIdentifier + ":tool-call:" + String(toolCallIndex),
            name: "",
            arguments: "",
          };
          /**
           * ⚠️ 2026-11-08 修复的**第二版**（第一版不够，实测证明）：
           *
           * 第一版只把"缺省值"从 `""` 改成合成标识，但**保留了原来的赋值**：
           * `if (toolCallDelta.id !== undefined) { id = toolCallDelta.id; }`
           * ⇒ 若 Provider **显式发送 `"id": ""`**，`"" !== undefined` 成立
           * ⇒ **合成值被空串覆盖回去** ⇒ 检查点仍收到空标识 ⇒ **症状照旧**。
           *
           * 实测依据（同一任务、两者都是 openai-compatible）：**u2-flash 正常到达
           * 权限裁决**，而 **sensenova 固定报「检查点非法: toolCalls[0].toolCallIdentifier
           * Too small」** ⇒ 差异在**流形态**，"显式空 id"正是能解释该差异的形态。
           *
           * 第二版：**只有非空 id 才采纳**（空串视为"没给"）。真 id 依旧优先。
           */
          /**
           * 2026-12-02 补充：Provider 可能显式发 `"id": null`（LongCat 实测）。
           * 只接受**非空字符串**；null/空串一律忽略，保留合成标识。
           */
          if (typeof toolCallDelta.id === "string" && toolCallDelta.id !== "") {
            currentToolCall.id = toolCallDelta.id;
          }
          if (toolCallDelta.function?.name !== undefined) {
            currentToolCall.name += toolCallDelta.function.name;
          }
          if (toolCallDelta.function?.arguments !== undefined) {
            currentToolCall.arguments += toolCallDelta.function.arguments;
          }
          accumulatedToolCalls.set(toolCallIndex, currentToolCall);
        }
        if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
          finalFinishReason = choice.finish_reason;
        }
      }
      for (const toolCall of accumulatedToolCalls.values()) {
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
      if (accumulatedToolCalls.size > 0) {
        rawRecorder.setOutcome("tool-calls");
        yield {
          kind: "runFinished",
          agentId: agentRunInput.agentId,
          reason: "tool-calls",
          detail: `请求工具调用 ${accumulatedToolCalls.size} 个`,
        };
        return;
      }
      if (finalFinishReason === "stop") {
        yield {
          kind: "runFinished",
          agentId: agentRunInput.agentId,
          reason: "success",
          detail: "Provider 输出完成",
        };
        return;
      }
      if (finalFinishReason === "content_filter") {
        throw describeProviderContentFilter({
          providerLabel: "OpenAI 兼容接口",
          signal: "finish_reason=content_filter",
        });
      }
      if (finalFinishReason === "length") {
        /**
         * 输出被长度截断不是网络/Provider 超时：发结构化 error 终态信号（带稳定 marker），
         * 由 ToolLoop/Worker 走有界早停续跑与纠偏提示，而不是抛 provider-timeout。
         */
        yield {
          kind: "runFinished",
          agentId: agentRunInput.agentId,
          reason: "error",
          detail:
            PROVIDER_OUTPUT_TRUNCATED_DETAIL_MARKER +
            ": 输出被长度截断（finish_reason=length），未形成完整结论",
        };
        return;
      }
      throw new DomainError(
        "provider-timeout",
        `Provider 异常结束: finish_reason=${finalFinishReason ?? "未知"}`,
      );
    } catch (error) {
      /**
       * 原始请求/返回采集：把**真实抛出的**错误记进记录（不改变原有错误语义）。
       * 取消已在各返回点标记，这里只处理失败路径。
       */
      rawRecorder.captureError(error);
      throw error;
    } finally {
      clearTimeout(timeoutHandle);
      cancellationSignal.removeEventListener("abort", cancellationListener);
      // 无论正常收尾还是取消，只要拿到过流就把用量事实交给观测端口（幂等，只报一次）。
      await reportUsageOnce();
      rawRecorder.recordOnce({
        finishReason: finalFinishReason,
        toolCalls: [...accumulatedToolCalls.values()].map((toolCall) => ({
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

export function buildChatRequestBody(
  agentRunInput: AgentRunInput,
  model: string,
  maxTokens?: number,
  vendorWebSearch?: { maximumSearchUses: number },
  assistantPrefill?: { mode: "prefix" | "partial"; content: string },
): unknown {
  const toolPayload = agentRunInput.availableToolDescriptors.map(
    (descriptor: ToolDescriptor) => ({
      type: "function",
      function: {
        name: descriptor.name,
        description: descriptor.summary,
        parameters: descriptor.inputSchema,
      },
    }),
  );
  return {
    model,
    ...(maxTokens === undefined || maxTokens <= 0 ? {} : { max_tokens: maxTokens }),
    /**
     * WEB-SEARCH-01：OpenAI 官方端点的厂商原生搜索（chat.completions 的
     * web_search_options 扩展；调用方已确认是 api.openai.com 才传入）。
     */
    ...(vendorWebSearch === undefined
      ? {}
      : { web_search_options: { search_context_size: "medium" } }),
    stream: true,
    /**
     * 流式 usage 必须显式请求（2026-10-06）。
     * 已实测确认 unisound 的 OpenAI 兼容端点接受该字段并返回 usage（HTTP 200）。
     */
    stream_options: { include_usage: true },
    messages: [
      { role: "system", content: agentRunInput.systemPrompt },
      /** COMM-ENVELOPE P2：来源头投影（agent/system 来源加头；user 原文）。 */
      {
        role: "user",
        content: projectPromptWithOrigin(agentRunInput.userPrompt, agentRunInput.promptOrigin),
      },
      ...(agentRunInput.toolResultMessages ?? []),
      // 厂商私有 prefill 原文传入（无尾空白约束），精确续写已输出 assistant 片段
      ...(assistantPrefill === undefined
        ? []
        : [
            {
              role: "assistant",
              content: assistantPrefill.content,
              ...(assistantPrefill.mode === "prefix" ? { prefix: true } : { partial: true }),
            },
          ]),
    ],
    /**
     * 2026-12-19（用户实测：无工具 Agent 接收派发被 Provider HTTP 400 拒绝）：
     * 「tools array cannot be empty; omit the field entirely to disable tool use」。
     * 工具面为空时必须**整个省略** tools / tool_choice 字段——
     * 部分 OpenAI 兼容端点（如 unisound）把空数组当非法请求，而不是"无工具"。
     */
    ...(toolPayload.length === 0
      ? {}
      : {
          tools: toolPayload,
          tool_choice: agentRunInput.toolChoice ?? "auto",
        }),
  };
}

/**
 * 增量读取 SSE 流：逐块解码（TextDecoder stream 模式处理跨字节 UTF-8 中文），
 * 按行拆出 data: 负载并即时产出，支持取消/超时提前中断。
 */
export async function* readOpenAiStreamChunks(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<OpenAiStreamChunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let bufferedText = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      if (value !== undefined) {
        const decodedForDebug = decoder.decode(value, { stream: true });
        if (process.env["ASTARRAY_DEBUG_SSE"] === "1") {
          try {
            appendFileSync(
              path.join(tmpdir(), "astarray-sse.log"),
              new Date().toISOString() + " RAW " + decodedForDebug + "\n",
              "utf8",
            );
          } catch {
            // 诊断日志失败不影响请求
          }
        }
        bufferedText += decodedForDebug;
      }
      const lines = bufferedText.split("\n");
      bufferedText = lines.pop() ?? "";
      for (const line of lines) {
        const parsed = parseSseDataLine(line);
        if (parsed !== null) {
          yield parsed;
        }
      }
    }
    bufferedText += decoder.decode();
    for (const line of bufferedText.split("\n")) {
      const parsed = parseSseDataLine(line);
      if (parsed !== null) {
        yield parsed;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function parseSseDataLine(line: string): OpenAiStreamChunk | null {
  if (!line.startsWith("data:")) {
    return null;
  }
  const payload = line.slice("data:".length).trim();
  if (payload === "" || payload === "[DONE]") {
    return null;
  }
  try {
    return JSON.parse(payload) as OpenAiStreamChunk;
  } catch {
    return null;
  }
}

export function parseServerSentEvents(responseText: string): OpenAiStreamChunk[] {
  const chunks: OpenAiStreamChunk[] = [];
  for (const line of responseText.split("\n")) {
    if (!line.startsWith("data:")) {
      continue;
    }
    const payload = line.slice("data:".length).trim();
    if (payload === "[DONE]") {
      continue;
    }
    try {
      chunks.push(JSON.parse(payload) as OpenAiStreamChunk);
    } catch {
      // 忽略无法解析的行（保持稳定行为）
    }
  }
  return chunks;
}
