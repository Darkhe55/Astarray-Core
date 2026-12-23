/**
 * Gemini Interactions（generateContent v1beta）运行时与注册单元测试。
 *
 * 全部使用注入的 fake `fetchImpl` + 内存 SSE 流，不发起任何真实网络请求。
 * 固定契约：
 *  - 端点 `{baseUrl}/v1beta/models/{model}:streamGenerateContent?alt=sse`（不重复拼 v1beta）；
 *  - 鉴权只走 `x-goog-api-key` 头，不进 URL query；
 *  - system 顶层 `systemInstruction`、工具结果 `functionResponse`（name 为工具名）；
 *  - functionCall 序列完整校验后整批释放；usage 取自 `usageMetadata`。
 */
import { describe, expect, it, vi } from "vitest";

import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type { AgentRunInput, RequestLifecycleEvent } from "../../../packages/core/src/core/types.js";
import type { ProviderRequestUsageObserverPort } from "../../../packages/core/src/measurement/provider-request-usage-observation.js";
import {
  GEMINI_INTERACTIONS_PROVIDER_ID,
  createGeminiInteractionsProviderRegistration,
} from "../../../packages/core/src/runtime/gemini-interactions-provider-registration.js";
import {
  GEMINI_INTERACTIONS_PROTOCOL,
  GEMINI_INTERACTIONS_RUNTIME_PROTOCOL_VERSION,
  GeminiInteractionsRuntime,
  buildGeminiInteractionsRequestBody,
} from "../../../packages/core/src/runtime/gemini-interactions-runtime.js";
import { resolveProviderProtocol } from "../../../packages/tui/src/cli/runtime-selection.js";

type CapturedUsageRecord = Parameters<
  ProviderRequestUsageObserverPort["recordProviderRequestUsage"]
>[0];

interface CapturedFetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function sseResponse(text: string, status = 200): Response {
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/event-stream; charset=utf-8" },
  });
}

function createFakeFetch(responseFactory: () => Response | Promise<Response>): {
  fetchImpl: typeof fetch;
  calls: CapturedFetchCall[];
} {
  const calls: CapturedFetchCall[] = [];
  const fetchImpl = vi.fn(async (input: unknown, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    calls.push({
      url: typeof input === "string" ? input : String(input),
      method: init?.method ?? "GET",
      headers,
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    return responseFactory();
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

function buildRunInput(
  overrides: Partial<AgentRunInput> = {},
): AgentRunInput {
  return {
    missionId: "mission-1",
    agentId: "agent-1",
    systemPrompt: "你是执行 Agent。",
    userPrompt: "创建文件",
    availableToolDescriptors: [
      {
        name: "createProjectFile",
        summary: "新建项目文件",
        category: "restricted",
        mutationKind: "create-only",
        backupPolicy: "not-required",
        authorizationPolicy: "standard",
        supportedTaskTypes: ["coding"],
        isIdempotent: true,
        inputSchema: {
          type: "object",
          properties: { filePath: { type: "string" } },
          required: ["filePath"],
        },
      },
    ],
    maxLoopIterations: 3,
    ...overrides,
  } as AgentRunInput;
}

async function collect(
  runtime: GeminiInteractionsRuntime,
  input: AgentRunInput,
  cancellationSignal = new AbortController().signal,
): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of runtime.run(input, cancellationSignal)) {
    events.push(event);
  }
  return events;
}

describe("gemini-interactions 运行时：请求构造与鉴权", () => {
  it("① 端点拼接、x-goog-api-key 头（不进 query）、systemInstruction 与 functionDeclarations", async () => {
    const { fetchImpl, calls } = createFakeFetch(() =>
      sseResponse(
        sseChunk({ candidates: [{ content: { parts: [{ text: "好" }] }, finishReason: "STOP" }] }),
      ),
    );
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "https://example.test/gemini/",
      apiKey: "secret-gemini-key",
      model: "gemini-2.5-flash",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    const lifecycle: RequestLifecycleEvent[] = [];
    const events = await collect(
      runtime,
      buildRunInput({
        promptOrigin: { kind: "agent", label: "主 Agent" } as never,
        requestLifecycleObserver: (event) => lifecycle.push(event),
      }),
    );

    expect(calls).toHaveLength(1);
    const call = calls[0] as CapturedFetchCall;
    expect(call.url).toBe(
      "https://example.test/gemini/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    );
    expect(call.url).not.toContain("secret-gemini-key");
    expect(call.method).toBe("POST");
    expect(call.headers["x-goog-api-key"]).toBe("secret-gemini-key");
    expect(call.headers["authorization"]).toBeUndefined();

    expect(call.body["systemInstruction"]).toEqual({
      parts: [{ text: "你是执行 Agent。" }],
    });
    const contents = call.body["contents"] as Array<{ role: string; parts: Array<{ text?: string }> }>;
    expect(contents[0]?.role).toBe("user");
    expect(contents[0]?.parts[0]?.text).toContain("创建文件");
    expect(call.body["tools"]).toEqual([
      {
        functionDeclarations: [
          {
            name: "createProjectFile",
            description: "新建项目文件",
            parameters: {
              type: "object",
              properties: { filePath: { type: "string" } },
              required: ["filePath"],
            },
          },
        ],
      },
    ]);
    expect(call.body["generationConfig"]).toEqual({ maxOutputTokens: 8_192 });
    expect(events).toContainEqual({ kind: "textDelta", deltaText: "好" });
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "success" });
    expect(lifecycle.map((event) => event.kind)).toEqual(["dispatched", "acknowledged"]);
  });

  it("② baseUrl 已含 /v1beta（含尾斜杠）不重复拼接；无工具时省略 tools", async () => {
    const { fetchImpl, calls } = createFakeFetch(() =>
      sseResponse(
        sseChunk({ candidates: [{ content: { parts: [{ text: "ok" }] }, finishReason: "STOP" }] }),
      ),
    );
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/",
      apiKey: "k",
      model: "gemini-2.5-pro",
      requestTimeoutMilliseconds: 5_000,
      maxTokens: 512,
      fetchImpl,
    });
    await collect(runtime, buildRunInput({ availableToolDescriptors: [] }));
    expect(calls[0]?.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse",
    );
    expect(calls[0]?.body["tools"]).toBeUndefined();
    expect(calls[0]?.body["generationConfig"]).toEqual({ maxOutputTokens: 512 });
  });

  it("③ 历史 assistant 工具调用回传 functionCall，tool 结果回传 functionResponse（name 用工具名）", async () => {
    const { fetchImpl, calls } = createFakeFetch(() =>
      sseResponse(
        sseChunk({ candidates: [{ content: { parts: [{ text: "完成" }] }, finishReason: "STOP" }] }),
      ),
    );
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "gemini-2.5-flash",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    await collect(
      runtime,
      buildRunInput({
        toolResultMessages: [
          {
            role: "assistant",
            content: "先建文件",
            tool_calls: [
              {
                id: "call-1",
                type: "function",
                function: { name: "createProjectFile", arguments: '{"filePath":"a.txt"}' },
              },
            ],
          },
          { role: "tool", tool_call_id: "call-1", content: '{"ok":true}' },
          { role: "tool", tool_call_id: "call-1", content: "纯文本结果" },
          { role: "system", content: "本地补充指导" },
        ],
      }),
    );
    const body = calls[0]?.body as {
      systemInstruction: { parts: Array<{ text: string }> };
      contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    };
    expect(body.systemInstruction.parts[0]?.text).toContain("本地补充指导");
    expect(body.contents.map((entry) => entry.role)).toEqual(["user", "model", "user"]);
    expect(body.contents[1]?.parts).toEqual([
      { text: "先建文件" },
      { functionCall: { name: "createProjectFile", args: { filePath: "a.txt" } } },
    ]);
    expect(body.contents[2]?.parts).toEqual([
      { functionResponse: { name: "createProjectFile", response: { ok: true } } },
      { functionResponse: { name: "createProjectFile", response: { content: "纯文本结果" } } },
    ]);
  });

  it("④ 历史工具参数缺失/非法时抛 invalid-tool-arguments（不伪造空对象）", async () => {
    const { fetchImpl } = createFakeFetch(() => sseResponse(""));
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "m",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    await expect(
      collect(
        runtime,
        buildRunInput({
          toolResultMessages: [
            {
              role: "assistant",
              content: null,
              tool_calls: [{ id: "c1", function: { name: "f", arguments: "not-json" } }],
            },
          ],
        }),
      ),
    ).rejects.toMatchObject({ errorCode: "invalid-tool-arguments" });
  });
});

describe("gemini-interactions 运行时：流事件、工具调用与用量", () => {
  it("⑤ 文本增量跨 chunk 拼接；thought=true 进 reasoningDelta 而不污染正文", async () => {
    const { fetchImpl } = createFakeFetch(() =>
      sseResponse(
        sseChunk({ candidates: [{ content: { parts: [{ text: "思考中", thought: true }] } }] }) +
          sseChunk({ candidates: [{ content: { parts: [{ text: "你" }] } }] }) +
          sseChunk({ candidates: [{ content: { parts: [{ text: "好" }] }, finishReason: "STOP" }] }) +
          "data: [DONE]\n\n",
      ),
    );
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "m",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    const events = await collect(runtime, buildRunInput());
    expect(events.filter((event) => event.kind === "textDelta")).toEqual([
      { kind: "textDelta", deltaText: "你" },
      { kind: "textDelta", deltaText: "好" },
    ]);
    expect(events).toContainEqual({ kind: "reasoningDelta", deltaText: "思考中" });
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "success" });
  });

  it("⑥ functionCall 完整序列：同名工具调用两次也有唯一 callId，收尾 reason=tool-calls", async () => {
    const { fetchImpl } = createFakeFetch(() =>
      sseResponse(
        sseChunk({
          candidates: [
            {
              content: {
                parts: [
                  { functionCall: { name: "createProjectFile", args: { filePath: "a.txt" } } },
                  {
                    functionCall: {
                      name: "createProjectFile",
                      args: { filePath: "b.txt", estimatedDurationMilliseconds: 500 },
                    },
                  },
                ],
              },
            },
          ],
        }) +
          sseChunk({
            candidates: [{ content: { parts: [] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 },
          }),
      ),
    );
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "m",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    const events = await collect(runtime, buildRunInput());
    const toolEvents = events.filter((event) => event.kind === "toolCallRequested");
    expect(toolEvents).toHaveLength(2);
    expect(toolEvents[0]).toMatchObject({
      kind: "toolCallRequested",
      toolName: "createProjectFile",
      argumentsJson: '{"filePath":"a.txt"}',
    });
    expect(toolEvents[1]).toMatchObject({
      kind: "toolCallRequested",
      toolName: "createProjectFile",
      argumentsJson: '{"filePath":"b.txt"}',
      estimatedDurationMilliseconds: 500,
    });
    expect(toolEvents[0]?.kind === "toolCallRequested" && toolEvents[1]?.kind === "toolCallRequested"
      ? toolEvents[0].callId !== toolEvents[1].callId
      : false).toBe(true);
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "tool-calls" });
  });

  it("⑦ 工具调用后流内出现 error 字段：整批不释放，抛 provider-protocol-error", async () => {
    const { fetchImpl } = createFakeFetch(() =>
      sseResponse(
        sseChunk({
          candidates: [
            { content: { parts: [{ functionCall: { name: "f", args: { a: 1 } } }] } },
          ],
        }) + sseChunk({ error: { code: 503, message: "backend overloaded" } }),
      ),
    );
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "m",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    const seen: AgentEvent[] = [];
    await expect(
      (async () => {
        for await (const event of runtime.run(buildRunInput(), new AbortController().signal)) {
          seen.push(event);
        }
      })(),
    ).rejects.toMatchObject({ errorCode: "provider-protocol-error" });
    expect(seen.some((event) => event.kind === "toolCallRequested")).toBe(false);
  });

  it("⑧ usageMetadata 映射 prompt/candidates/cached token 到用量观测端口（只报一次）", async () => {
    const { fetchImpl } = createFakeFetch(() =>
      sseResponse(
        sseChunk({ candidates: [{ content: { parts: [{ text: "hi" }] } }] }) +
          sseChunk({
            candidates: [{ content: { parts: [] }, finishReason: "STOP" }],
            usageMetadata: {
              promptTokenCount: 123,
              candidatesTokenCount: 45,
              cachedContentTokenCount: 67,
            },
          }),
      ),
    );
    const records: CapturedUsageRecord[] = [];
    const observer: ProviderRequestUsageObserverPort = {
      recordProviderRequestUsage: async (record) => {
        records.push(record);
      },
    };
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "gemini-2.5-flash",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
      providerRequestUsageObserver: observer,
    });
    await collect(runtime, buildRunInput());
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      inputTokenCount: 123,
      outputTokenCount: 45,
      cachedInputTokenCount: 67,
      modelIdentifier: "gemini-2.5-flash",
      providerIdentifier: "gemini-interactions",
    });
    expect(records[0]?.missingUsageReason).toBeUndefined();
  });

  it("⑨ 流内缺 usageMetadata 时上报 missingUsageReason 而不是伪造 0", async () => {
    const { fetchImpl } = createFakeFetch(() =>
      sseResponse(
        sseChunk({ candidates: [{ content: { parts: [{ text: "hi" }] }, finishReason: "STOP" }] }),
      ),
    );
    const records: CapturedUsageRecord[] = [];
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "m",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
      providerRequestUsageObserver: {
        recordProviderRequestUsage: async (record) => {
          records.push(record);
        },
      },
    });
    await collect(runtime, buildRunInput());
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      inputTokenCount: null,
      outputTokenCount: null,
      missingUsageReason: "provider-response-did-not-include-usage",
    });
  });
});

describe("gemini-interactions 运行时：取消、HTTP 失败与出口扫描", () => {
  it("⑩ 外部取消：流中途 AbortSignal 触发 → runFinished(cancelled)，不抛协议错误", async () => {
    const { fetchImpl } = createFakeFetch(() =>
      sseResponse(
        sseChunk({ candidates: [{ content: { parts: [{ text: "第一段" }] } }] }) +
          sseChunk({ candidates: [{ content: { parts: [{ text: "第二段" }] }, finishReason: "STOP" }] }),
      ),
    );
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "m",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    const cancellationController = new AbortController();
    const events: AgentEvent[] = [];
    for await (const event of runtime.run(buildRunInput(), cancellationController.signal)) {
      events.push(event);
      if (event.kind === "textDelta") {
        cancellationController.abort();
      }
    }
    expect(events[0]).toEqual({ kind: "textDelta", deltaText: "第一段" });
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "cancelled" });
    expect(events.filter((event) => event.kind === "textDelta")).toHaveLength(1);
  });

  it("⑪ 传输中外部取消导致 fetch 抛 AbortError → cancelled + outcome-unknown", async () => {
    const lifecycle: RequestLifecycleEvent[] = [];
    const cancellationController = new AbortController();
    // 在传输内同步触发外部取消（监听 abort 信号后抛 AbortError），模拟取消打断在途请求。
    const abortingFetch = (async (_input: unknown, init?: RequestInit) => {
      cancellationController.abort();
      init?.signal?.throwIfAborted();
      if (init?.signal?.aborted) {
        throw new DOMException("The operation was aborted", "AbortError");
      }
      return sseResponse("");
    }) as unknown as typeof fetch;
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "m",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: abortingFetch,
    });
    const events = await collect(
      runtime,
      buildRunInput({ requestLifecycleObserver: (event) => lifecycle.push(event) }),
      cancellationController.signal,
    );
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "cancelled" });
    expect(lifecycle.map((event) => event.kind)).toEqual(["dispatched", "outcome-unknown"]);
  });

  it("⑫ HTTP 4xx（401）与 5xx（503）失败：抛对应错误码且不泄露 apiKey，生命周期为 acknowledged", async () => {
    for (const [status, expectedCode] of [
      [401, "provider-auth-failed"],
      [503, "provider-server-error"],
    ] as const) {
      const { fetchImpl } = createFakeFetch(
        () => new Response('{"error":{"message":"bad request"}}', { status }),
      );
      const lifecycle: RequestLifecycleEvent[] = [];
      const runtime = new GeminiInteractionsRuntime({
        baseUrl: "http://127.0.0.1:9",
        apiKey: "super-secret-key-value",
        model: "m",
        requestTimeoutMilliseconds: 5_000,
        fetchImpl,
      });
      let caught: unknown = null;
      try {
        await collect(
          runtime,
          buildRunInput({ requestLifecycleObserver: (event) => lifecycle.push(event) }),
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ errorCode: expectedCode });
      expect(String((caught as Error).message)).not.toContain("super-secret-key-value");
      expect(lifecycle.map((event) => event.kind)).toEqual(["dispatched", "acknowledged"]);
    }
  });

  it("⑬ 出口扫描 block 拦截：failed-before-dispatch 且绝不调用 fetch", async () => {
    const { fetchImpl } = createFakeFetch(() => sseResponse(""));
    const fetchSpy = fetchImpl as unknown as ReturnType<typeof vi.fn>;
    const lifecycle: RequestLifecycleEvent[] = [];
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "http://127.0.0.1:9",
      apiKey: "k",
      model: "m",
      requestTimeoutMilliseconds: 5_000,
      egressScanMode: "block",
      fetchImpl,
    });
    await expect(
      collect(
        runtime,
        buildRunInput({
          userPrompt: "token=sk-ant-abcdefghijklmnop",
          requestLifecycleObserver: (event) => lifecycle.push(event),
        }),
      ),
    ).rejects.toThrow();
    expect(lifecycle.map((event) => event.kind)).toEqual(["failed-before-dispatch"]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("gemini-interactions 注册与协议选择", () => {
  it("⑭ 注册信息单一来源、能力声明齐全、createRuntime 透传配置", () => {
    const registration = createGeminiInteractionsProviderRegistration();
    expect(GEMINI_INTERACTIONS_PROVIDER_ID).toBe("gemini-interactions");
    expect(registration.providerId).toBe(GEMINI_INTERACTIONS_PROVIDER_ID);
    expect(registration.protocol).toBe(GEMINI_INTERACTIONS_PROTOCOL);
    expect(registration.protocolVersion).toBe(GEMINI_INTERACTIONS_RUNTIME_PROTOCOL_VERSION);
    expect(registration.supportedCapabilities).toEqual(
      expect.arrayContaining(["streaming", "tool-calling", "cancellation"]),
    );
    const runtime = registration.createRuntime({
      providerId: GEMINI_INTERACTIONS_PROVIDER_ID,
      baseUrl: "https://example.test",
      apiKey: "k",
      modelIdentifier: "gemini-2.5-pro",
      requestTimeoutMilliseconds: 2_000,
      maxOutputTokens: 1_024,
      protectedCredentialReferenceId: "ref-1",
    });
    expect(runtime).toBeInstanceOf(GeminiInteractionsRuntime);
    const options = (runtime as unknown as { options: Record<string, unknown> }).options;
    expect(options).toMatchObject({
      baseUrl: "https://example.test",
      model: "gemini-2.5-pro",
      maxTokens: 1_024,
      requestTimeoutMilliseconds: 2_000,
    });
  });

  it("⑮ resolveProviderProtocol 支持 gemini-interactions，未知协议仍 fail-closed", () => {
    expect(resolveProviderProtocol("gemini-interactions")).toBe("gemini-interactions");
    expect(resolveProviderProtocol("anthropic-messages")).toBe("anthropic-messages");
    let caught: unknown = null;
    try {
      resolveProviderProtocol("gemini-bogus");
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ errorCode: "provider-protocol-unsupported" });
  });
});

describe("Gemini continuationPrefill 原生续写", () => {
  it("能力位为 true；prefill 作末条 model 原文传入，空串/纯空白不追加，无工具仍省略 tools", () => {
    const runtime = new GeminiInteractionsRuntime({
      baseUrl: "https://example.test/gemini/",
      apiKey: "test-key",
      model: "gemini-2.5-flash",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: createFakeFetch(() => sseResponse("")).fetchImpl,
    });
    expect(runtime.supportsContinuationPrefill).toBe(true);

    const prefilled = buildGeminiInteractionsRequestBody(
      buildRunInput({ continuationPrefill: '{"partial":"半截文本"}  ' }),
      1024,
    ) as {
      contents: Array<{ role: string; parts: Array<{ text: string }> }>;
      tools?: unknown;
    };
    expect(prefilled.contents).toHaveLength(2);
    expect(prefilled.contents[0]?.role).toBe("user");
    expect(prefilled.contents[1]).toEqual({
      role: "model",
      parts: [{ text: '{"partial":"半截文本"}  ' }],
    });
    expect(prefilled.tools).toBeDefined();

    for (const emptyPrefill of ["", "   "]) {
      const body = buildGeminiInteractionsRequestBody(
        buildRunInput({ continuationPrefill: emptyPrefill }),
        1024,
      ) as { contents: Array<{ role: string }> };
      expect(body.contents).toHaveLength(1);
      expect(body.contents[0]?.role).toBe("user");
    }

    const noToolsBody = buildGeminiInteractionsRequestBody(
      buildRunInput({ availableToolDescriptors: [], continuationPrefill: "续写片段" }),
      1024,
    ) as { contents: Array<{ role: string }>; tools?: unknown };
    expect(noToolsBody.contents.at(-1)).toEqual({ role: "model", parts: [{ text: "续写片段" }] });
    expect("tools" in noToolsBody).toBe(false);
  });
});
