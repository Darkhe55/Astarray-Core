/**
 * Gemini Interactions（generateContent v1beta）流式协议运行时。
 *
 * 与 `AnthropicMessagesRuntime` / `OpenAiCompatibleRuntime` 同契约（AgentRuntime）：
 * 单次 run = 一次 provider 迭代，产出流式文本增量、工具调用声明与结束原因；
 * 工具执行循环由 ToolLoop 驱动。
 *
 * 协议要点（Gemini generateContent + SSE）：
 * - 端点为 `{baseUrl}/v1beta/models/{model}:streamGenerateContent?alt=sse`（baseUrl 已含 `/v1beta` 时不重复拼接）；
 * - 鉴权用 `x-goog-api-key` 请求头，绝不放 URL query（避免密钥进入代理/访问日志）；
 * - system 走顶层 `systemInstruction`，对话进 `contents`（角色仅 `user` / `model`）；
 * - 工具结果走 `role:"user"` 内的 `functionResponse` part（不是 OpenAI 的 role="tool"）；
 * - 工具调用在流内是一次性给出的完整 `functionCall` part（args 直接是 JSON 对象，不分片累积）；
 * - usage 从 `usageMetadata` 单次读取（输入/输出/缓存），不分 message_start/message_delta 两段。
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

const GEMINI_CONTENT_FILTER_FINISH_REASONS = new Set([
  "SAFETY",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "RECITATION",
]);
import { createRawExchangeRecorder } from "./raw-exchange-journal.js";
// 复用既有适配器导出的协议标识与 API 版本，避免第二份定义漂移。
import {
  GEMINI_INTERACTIONS_API_VERSION,
  GEMINI_INTERACTIONS_PROTOCOL_NAME,
} from "./anthropic-gemini-adapters.js";

export const GEMINI_INTERACTIONS_PROTOCOL = GEMINI_INTERACTIONS_PROTOCOL_NAME;
export const GEMINI_API_VERSION_PATH_VALUE = GEMINI_INTERACTIONS_API_VERSION;
/** 运行时协议版本（记录到 provider 注册；与 URL 中的 API 版本区分）。 */
export const GEMINI_INTERACTIONS_RUNTIME_PROTOCOL_VERSION =
  "generate-content/stream-tools-2026-12-22";
/** `generationConfig.maxOutputTokens` 兜底默认：账户级 maxTokens 配置优先（8192 为在役 Gemini 模型安全下限）。 */
export const GEMINI_DEFAULT_MAX_OUTPUT_TOKENS = 8_192;

export interface GeminiInteractionsRuntimeOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  requestTimeoutMilliseconds: number;
  /** 可注入以便测试。 */
  fetchImpl?: typeof fetch;
  maxTokens?: number;
  /** Provider 运行时/协议标识（写进用量账目；缺省为 gemini-interactions）。 */
  providerIdentifier?: string;
  /**
   * 真实用量观测端口。
   * 缺省 = 不采集用量，不冒充已采集。
   */
  providerRequestUsageObserver?: ProviderRequestUsageObserverPort;
  /**
   * 模型请求最终出口扫描模式。
   * 缺省取 `DEFAULT_PROVIDER_EGRESS_SCAN_MODE`（生产为 block）。
   */
  egressScanMode?: ProviderEgressScanMode;
  egressAuditSink?: (record: ProviderEgressScanRecord) => void;
  /**
   * 厂商原生搜索配置（与另两条运行时选项对齐以便注册层统一透传）。
   * v1 尚未注入 Gemini `google_search` 工具声明，故该字段不改动请求体；
   * harness 侧搜索入口仍按装配层策略决定显隐。
   */
  vendorWebSearch?: { maximumSearchUses: number };
}

interface GeminiUsageMetadata {
  promptTokenCount?: unknown;
  candidatesTokenCount?: unknown;
  cachedContentTokenCount?: unknown;
}

interface GeminiCandidatePartPayload {
  text?: unknown;
  thought?: unknown;
  functionCall?: { name?: unknown; args?: unknown; id?: unknown } | null;
}

interface GeminiStreamChunk {
  candidates?: Array<{
    content?: { role?: string; parts?: GeminiCandidatePartPayload[] } | null;
    finishReason?: unknown;
  }>;
  usageMetadata?: GeminiUsageMetadata | null;
  error?: { code?: unknown; message?: unknown; status?: unknown };
}

function readNonNegativeTokenCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.trunc(value);
}

/** 拼接 generateContent SSE 端点；baseUrl 已带 v1beta 段时不重复拼接。 */
export function buildGeminiStreamEndpoint(baseUrl: string, model: string): string {
  const normalizedBaseUrl = baseUrl.replace(/\/+$/u, "");
  const versionPattern = new RegExp(`(?:^|/)${GEMINI_INTERACTIONS_API_VERSION}(?:/|$)`, "u");
  const versionedBase = versionPattern.test(normalizedBaseUrl)
    ? normalizedBaseUrl
    : `${normalizedBaseUrl}/${GEMINI_INTERACTIONS_API_VERSION}`;
  return `${versionedBase}/models/${model}:streamGenerateContent?alt=sse`;
}

export class GeminiInteractionsRuntime implements AgentRuntime {
  readonly supportsContinuationPrefill = true;
  private readonly fetchImpl: typeof fetch;
  private readonly egressScanOptions: ProviderEgressScanOptions;
  /** 每个实例对应一个具体 Agent；实例内递增即可区分该 Agent 的每次真实请求。 */
  private requestSequence = 0;
  /** V19-P2：实例唯一段——每次 new runtime 序号重置为 1，跨回合/跨主 Agent 续跑不得撞 requestIdentifier 触发同键异参拒收。 */
  private readonly requestInstanceToken = randomUUID().slice(0, 12);

  constructor(private readonly options: GeminiInteractionsRuntimeOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.egressScanOptions = {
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
    const endpointUrl = buildGeminiStreamEndpoint(this.options.baseUrl, this.options.model);
    const requestBody = buildGeminiInteractionsRequestBody(
      agentRunInput,
      this.options.maxTokens ?? GEMINI_DEFAULT_MAX_OUTPUT_TOKENS,
    );
    const serializedRequestBody = JSON.stringify(requestBody);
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
    const rawRecorder = createRawExchangeRecorder({
      requestIdentifier,
      missionIdentifier: agentRunInput.missionId,
      agentInstanceIdentifier: agentRunInput.agentId,
      providerIdentifier:
        this.options.providerIdentifier ?? GEMINI_INTERACTIONS_PROTOCOL_NAME,
      modelIdentifier: this.options.model,
      requestBodyJson: serializedRequestBody,
    });
    /**
     * Gemini 每个 functionCall part 自带完整 args，直接按出现顺序收集为完整调用；
     * 先收集后统一校验再整批释放，避免半截流把已发出的工具调用执行掉。
     */
    const collectedToolCalls: { id: string; name: string; arguments: string }[] = [];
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
          providerIdentifier:
            this.options.providerIdentifier ?? GEMINI_INTERACTIONS_PROTOCOL,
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
        // 观测失败不得阻塞业务。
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
      // 出口扫描只扫请求体、不扫请求头（`x-goog-api-key` 是协议要求）；
      // 在传输 API 之前拦截时请求未发出，必须报 failed-before-dispatch。
      try {
        applyProviderEgressScan({
          providerIdentifier:
            this.options.providerIdentifier ?? GEMINI_INTERACTIONS_PROTOCOL,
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
      agentRunInput.requestLifecycleObserver?.({
        kind: "dispatched",
        requestIdentifier,
      });
      try {
        response = await this.fetchImpl(endpointUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": this.options.apiKey,
          },
          body: serializedRequestBody,
          signal: abortController.signal,
        });
      } catch (error) {
        // 已调用传输 API 但拿不到可靠对端响应（断网/超时/取消）⇒ outcome-unknown。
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
      agentRunInput.requestLifecycleObserver?.({
        kind: "acknowledged",
        requestIdentifier,
      });
      if (!response.ok || !response.body) {
        throw await describeProviderHttpFailure(response, { modelIdentifier: this.options.model });
      }

      let hasReceivedStreamPayload = false;
      hasStartedStream = true;

      for await (const chunk of readGeminiStreamEvents(response.body)) {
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
          const rawCode = chunk.error.code;
          const codeText =
            typeof rawCode === "number" || typeof rawCode === "string"
              ? String(rawCode)
              : "unknown";
          const safeCode = /^[A-Za-z0-9_.-]{1,64}$/u.test(codeText)
            ? codeText
            : "unknown";
          throw new DomainError(
            "provider-protocol-error",
            `Provider 返回错误事件（${safeCode}）：请求失败，未释放任何工具调用。`,
          );
        }

        // usageMetadata 每次出现都是累计值，非空字段直接覆盖此前读数。
        const usage = chunk.usageMetadata;
        if (usage !== undefined && usage !== null) {
          hasObservedUsagePayload = true;
          const inputTokenCount = readNonNegativeTokenCount(usage.promptTokenCount);
          if (inputTokenCount !== null) {
            observedInputTokenCount = inputTokenCount;
          }
          const outputTokenCount = readNonNegativeTokenCount(
            usage.candidatesTokenCount,
          );
          if (outputTokenCount !== null) {
            observedOutputTokenCount = outputTokenCount;
          }
          const cachedInputTokenCount = readNonNegativeTokenCount(
            usage.cachedContentTokenCount,
          );
          if (cachedInputTokenCount !== null) {
            observedCachedInputTokenCount = cachedInputTokenCount;
          }
        }

        for (const candidate of chunk.candidates ?? []) {
          if (candidate === null || typeof candidate !== "object") {
            continue;
          }
          hasReceivedStreamPayload = true;
          if (typeof candidate.finishReason === "string") {
            finalStopReason = candidate.finishReason;
          }
          for (const part of candidate.content?.parts ?? []) {
            if (part === null || typeof part !== "object") {
              continue;
            }
            if (typeof part.text === "string" && part.text !== "") {
              // thought=true 的 text 是思考摘要，不当最终正文输出。
              if (part.thought === true) {
                rawRecorder.appendReasoningDelta(part.text);
                yield { kind: "reasoningDelta", deltaText: part.text };
              } else {
                rawRecorder.appendTextDelta(part.text);
                yield { kind: "textDelta", deltaText: part.text };
              }
              continue;
            }
            if (
              part.functionCall !== undefined &&
              part.functionCall !== null &&
              typeof part.functionCall === "object"
            ) {
              const functionCall = part.functionCall;
              const callIndex = collectedToolCalls.length;
              const id =
                typeof functionCall.id === "string" &&
                functionCall.id.trim() !== ""
                  ? functionCall.id
                  : `gemini-call-${String(callIndex + 1)}`;
              const name =
                typeof functionCall.name === "string" ? functionCall.name : "";
              let argumentsJson: string;
              try {
                argumentsJson = JSON.stringify(functionCall.args ?? {});
              } catch {
                throw new DomainError(
                  "provider-protocol-error",
                  `工具调用 #${String(callIndex + 1)} 的参数无法序列化为 JSON：整批不释放。`,
                );
              }
              collectedToolCalls.push({ id, name, arguments: argumentsJson });
            }
          }
        }
      }

      if (!hasReceivedStreamPayload) {
        throw new DomainError(
          "provider-protocol-error",
          "流结束但未收到任何候选内容或 usage：拒绝按完整响应收尾。",
        );
      }

      if (collectedToolCalls.length > 0) {
        const seenCallIdentifiers = new Set<string>();
        const validatedToolCalls: { id: string; name: string; arguments: string }[] = [];
        for (const toolCall of collectedToolCalls) {
          if (toolCall.name.trim() === "") {
            throw new DomainError(
              "provider-protocol-error",
              "工具调用缺少名称：整批不释放。",
            );
          }
          if (seenCallIdentifiers.has(toolCall.id)) {
            throw new DomainError(
              "provider-protocol-error",
              `工具调用 ID 重复（${toolCall.id}）：整批不释放。`,
            );
          }
          seenCallIdentifiers.add(toolCall.id);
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
          detail: `请求工具调用 ${String(collectedToolCalls.length)} 个`,
        };
        rawRecorder.setOutcome("tool-calls");
        return;
      }

      /**
       * Gemini 正常文本结束为 STOP；部分兼容端点只在 usageMetadata 收尾而不写
       * finishReason，此时有候选内容且未报 finishReason 也按正常收尾处理。
       */
      if (finalStopReason === null || finalStopReason === "STOP") {
        yield {
          kind: "runFinished",
          agentId: agentRunInput.agentId,
          reason: "success",
          detail: "Provider 输出完成",
        };
        return;
      }
      if (
        finalStopReason !== null &&
        (GEMINI_CONTENT_FILTER_FINISH_REASONS.has(finalStopReason.toUpperCase()) ||
          finalStopReason === "content_filter")
      ) {
        throw describeProviderContentFilter({
          providerLabel: "Gemini",
          signal: `finishReason=${finalStopReason}`,
        });
      }
      throw new DomainError(
        "provider-protocol-error",
        `Provider 异常结束: finishReason=${finalStopReason}`,
      );
    } catch (error) {
      // 外部取消：即使流读取抛 AbortError，也必须收敛为 cancelled。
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
      // 内部超时（非外部取消）且尚未形成领域错误时转成 provider-timeout。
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
        toolCalls: collectedToolCalls.map((toolCall) => ({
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

/** 构造 Gemini generateContent 请求体（system 走顶层 systemInstruction；工具结果走 user + functionResponse）。 */
export function buildGeminiInteractionsRequestBody(
  agentRunInput: AgentRunInput,
  maxTokens: number,
): unknown {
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
  const functionDeclarations = agentRunInput.availableToolDescriptors.map(
    (descriptor: ToolDescriptor) => ({
      name: descriptor.name,
      description: descriptor.summary,
      parameters: descriptor.inputSchema ?? { type: "object", properties: {} },
    }),
  );
  return {
    contents: [
      /** COMM-ENVELOPE：来源头投影（agent/system 来源加头；user 原文）。 */
      {
        role: "user",
        parts: [
          {
            text: projectPromptWithOrigin(
              agentRunInput.userPrompt,
              agentRunInput.promptOrigin,
            ),
          },
        ],
      },
      ...convertPriorMessagesToGeminiContents(
        agentRunInput.toolResultMessages ?? [],
      ),
      // Gemini prefill 原文传入（无尾空白约束），空串或纯空白不追加
      ...(agentRunInput.continuationPrefill !== undefined && agentRunInput.continuationPrefill.trim() !== ""
        ? [{ role: "model", parts: [{ text: agentRunInput.continuationPrefill }] }]
        : []),
    ],
    ...(systemText.trim() === ""
      ? {}
      : { systemInstruction: { parts: [{ text: systemText }] } }),
    // 工具面为空时省略 tools 字段（空 functionDeclarations 不是"无工具"的合法表达）。
    ...(functionDeclarations.length === 0
      ? {}
      : { tools: [{ functionDeclarations }] }),
    generationConfig: { maxOutputTokens: maxTokens },
  };
}

interface UnknownGeminiPriorMessage {
  role?: unknown;
  name?: unknown;
  content?: unknown;
  tool_call_id?: unknown;
  tool_calls?: unknown;
}

interface GeminiContentEntry {
  role: "user" | "model";
  parts: Array<Record<string, unknown>>;
}

/**
 * 把前序迭代消息转换为 Gemini `contents` 形态。
 *
 * ToolLoop 默认按 OpenAI 规范回填（`role="tool"`、`assistant.tool_calls`）；
 * Gemini 要求：
 *  - assistant 映射为 `model`，工具调用回传为 `functionCall` part（`args` 为对象）；
 *  - 工具结果是 `role:"user"` 消息里的 `functionResponse` part，且 `name` 用工具名而非 callId；
 *  - 相邻同角色内容合并为一条，保持 user/model 交替。
 *
 * 注（thoughtSignature）：Gemini 思考模型在多轮工具调用时通常要求把上一轮
 * functionCall 所在 part 的 `thoughtSignature` 原样回传；ToolLoop 当前不保存
 * 该签名到历史消息，v1 暂不回传（不阻塞非思考模型与普通工具调用流程），待后续补齐。
 */
export function convertPriorMessagesToGeminiContents(
  priorMessages: unknown[],
): GeminiContentEntry[] {
  const converted: GeminiContentEntry[] = [];
  /** tool_call_id → 工具名：Gemini functionResponse 必须给工具名，而默认 tool 消息只带 tool_call_id。 */
  const toolNameByCallId = new Map<string, string>();
  for (const rawMessage of priorMessages) {
    if (rawMessage === null || typeof rawMessage !== "object") {
      continue;
    }
    const message = rawMessage as UnknownGeminiPriorMessage;
    const role = typeof message.role === "string" ? message.role : "";
    if (role === "tool") {
      const toolCallId =
        typeof message.tool_call_id === "string" ? message.tool_call_id : "";
      const toolName =
        typeof message.name === "string" && message.name !== ""
          ? message.name
          : (toolNameByCallId.get(toolCallId) ?? toolCallId);
      appendGeminiContent(converted, "user", [
        {
          functionResponse: {
            name: toolName,
            response: buildFunctionResponseObject(message.content),
          },
        },
      ]);
      continue;
    }
    if (role === "assistant") {
      const parts: Array<Record<string, unknown>> = [];
      if (typeof message.content === "string" && message.content !== "") {
        parts.push({ text: message.content });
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
          const name =
            typeof toolCall.function?.name === "string"
              ? toolCall.function.name
              : "";
          if (typeof toolCall.id === "string" && toolCall.id !== "" && name !== "") {
            toolNameByCallId.set(toolCall.id, name);
          }
          parts.push({
            functionCall: {
              name,
              args: parseToolArgumentsObject(toolCall.function?.arguments),
            },
          });
        }
      }
      appendGeminiContent(converted, "model", parts);
      continue;
    }
    if (role === "user") {
      appendGeminiContent(converted, "user", [
        { text: typeof message.content === "string" ? message.content : "" },
      ]);
      continue;
    }
    // 其它角色（如本地 system 指导）不进入 contents：由调用方经 systemInstruction 传递。
  }
  return converted;
}

function appendGeminiContent(
  converted: GeminiContentEntry[],
  role: "user" | "model",
  parts: Array<Record<string, unknown>>,
): void {
  if (parts.length === 0) {
    return;
  }
  const previous = converted[converted.length - 1];
  if (previous !== undefined && previous.role === role) {
    previous.parts = [...previous.parts, ...parts];
    return;
  }
  converted.push({ role, parts });
}

/**
 * Gemini `functionResponse.response` 必须是 JSON 对象（Struct）：
 * 结构化结果对象原样使用；字符串若本身是 JSON 对象则解析复用，否则包成 `{ content }`。
 */
function buildFunctionResponseObject(content: unknown): Record<string, unknown> {
  if (
    content !== null &&
    typeof content === "object" &&
    !Array.isArray(content)
  ) {
    return content as Record<string, unknown>;
  }
  const text = typeof content === "string" ? content : String(content ?? "");
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        parsed !== null &&
        typeof parsed === "object" &&
        !Array.isArray(parsed)
      ) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 非合法 JSON 文本按普通字符串放进 content 字段。
    }
  }
  return { content: text };
}

/**
 * 历史工具参数不得被替换成 `{}`（与 Anthropic 运行时同规）：
 * 空串/缺失/非法 JSON/非对象都是协议错误；合法字符串 `"{}"` 保留。
 */
function parseToolArgumentsObject(rawArguments: unknown): unknown {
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
 * 增量读取 Gemini SSE 流：逐块解码（处理跨字节 UTF-8），按 `data:` 行解析 chunk JSON。
 */
export async function* readGeminiStreamEvents(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<GeminiStreamChunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let bufferedText = "";
  let dataLines: string[] = [];
  function* flushEvent(): Iterable<GeminiStreamChunk> {
    if (dataLines.length === 0) return;
    const payload = dataLines.join("\n");
    dataLines = [];
    if (payload.trim() === "" || payload.trim() === "[DONE]") return;
    try {
      yield JSON.parse(payload) as GeminiStreamChunk;
    } catch {
      throw new DomainError(
        "provider-protocol-error",
        "SSE 数据事件不是合法 JSON：拒绝静默丢弃。",
      );
    }
  }
  function* processLine(rawLine: string): Iterable<GeminiStreamChunk> {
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
