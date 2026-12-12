/**
 * astarray-dev：原始请求/返回采集的真实验证（假传输，不联网）。
 *
 * 断言重点：
 * - 请求体按实际发送内容落盘（system + user + tools）；
 * - 流式文本按顺序拼接为一条原文；
 * - usage / finishReason / outcome 来自 Provider 事实；
 * - 采集失败不影响请求结果（sink 抛错也不影响事件流）。
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  RawExchangeStore,
  createRawExchangeSink,
} from "../../../packages/core/src/orchestration/raw-exchange-store.js";
import { AnthropicMessagesRuntime } from "../../../packages/core/src/runtime/anthropic-messages-runtime.js";
import { OpenAiCompatibleRuntime } from "../../../packages/core/src/runtime/openai-compatible-runtime.js";
import { setRawExchangeSink } from "../../../packages/core/src/runtime/raw-exchange-journal.js";
import type { AgentRunInput } from "../../../packages/core/src/core/types.js";

const temporaryDirectories: string[] = [];

async function makeTemporaryStateDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "astarray-raw-exchange-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  setRawExchangeSink(null);
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

function makeServerSentEventsResponse(chunks: readonly string[]): Response {
  const text = chunks.join("\n\n") + "\n\n";
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

function makeRunInput(): AgentRunInput {
  return {
    missionId: "mission-raw-exchange",
    agentId: "agent-raw-exchange",
    systemPrompt: "你是采集验证用的系统提示词。",
    userPrompt: "请原样返回这段用户消息。",
    availableToolDescriptors: [
      {
        name: "read_file",
        summary: "读取一个文件",
        category: "readonly",
        mutationKind: "none",
        backupPolicy: "not-required",
        authorizationPolicy: "standard",
        supportedTaskTypes: ["coding"],
        isIdempotent: true,
        inputSchema: {
          type: "object",
          properties: { path: { type: "string" } },
        },
      },
    ],
    maxLoopIterations: 1,
  };
}

describe("raw exchange capture", () => {
  it("records the actual request body and aggregated streaming response", async () => {
    const stateDirectory = await makeTemporaryStateDirectory();
    const store = new RawExchangeStore({ baseDirectory: stateDirectory });
    setRawExchangeSink(createRawExchangeSink(store));
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://provider.invalid/v1/chat/completions",
      apiKey: "test-key",
      model: "test-model",
      requestTimeoutMilliseconds: 5_000,
      providerIdentifier: "openai-compatible",
      fetchImpl: async () =>
        makeServerSentEventsResponse([
          'data: {"choices":[{"delta":{"content":"你好"}}]}',
          'data: {"choices":[{"delta":{"content":"，世界"}}]}',
          'data: {"choices":[{"delta":{"reasoning_content":"先想一下"}}]}',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
          'data: {"usage":{"prompt_tokens":5,"completion_tokens":3,"prompt_tokens_details":{"cached_tokens":2}}}',
          "data: [DONE]",
        ]),
    });

    const events = [];
    for await (const event of runtime.run(
      makeRunInput(),
      new AbortController().signal,
    )) {
      events.push(event);
    }
    expect(events.some((event) => event.kind === "runFinished")).toBe(true);
    await store.flush();

    const { records, discardedLineCount } = await store.readAll();
    expect(discardedLineCount).toBe(0);
    expect(records).toHaveLength(1);
    const record = records[0]!;
    expect(record.missionIdentifier).toBe("mission-raw-exchange");
    expect(record.agentInstanceIdentifier).toBe("agent-raw-exchange");
    expect(record.providerIdentifier).toBe("openai-compatible");
    expect(record.modelIdentifier).toBe("test-model");
    expect(record.outcome).toBe("success");
    expect(record.response.text).toBe("你好，世界");
    expect(record.response.reasoningText).toBe("先想一下");
    expect(record.response.finishReason).toBe("stop");
    expect(record.response.usage).toEqual({
      inputTokenCount: 5,
      outputTokenCount: 3,
      cachedInputTokenCount: 2,
    });
    const requestBody = JSON.parse(record.requestBodyJson) as {
      model: string;
      messages: Array<{ role: string; content: string }>;
      tools: Array<{ function: { name: string } }>;
    };
    expect(requestBody.model).toBe("test-model");
    expect(requestBody.messages[0]).toEqual({
      role: "system",
      content: "你是采集验证用的系统提示词。",
    });
    expect(requestBody.messages[1]).toEqual({
      role: "user",
      content: "请原样返回这段用户消息。",
    });
    expect(requestBody.tools[0]?.function.name).toBe("read_file");
  });

  it("records a failed outcome without changing the thrown error", async () => {
    const stateDirectory = await makeTemporaryStateDirectory();
    const store = new RawExchangeStore({ baseDirectory: stateDirectory });
    setRawExchangeSink(createRawExchangeSink(store));
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://provider.invalid/v1/chat/completions",
      apiKey: "test-key",
      model: "test-model",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: async () =>
        new Response("internal error", {
          status: 500,
          headers: { "content-type": "text/plain" },
        }),
    });

    await expect(async () => {
      for await (const event of runtime.run(
        makeRunInput(),
        new AbortController().signal,
      )) {
        void event;
      }
    }).rejects.toThrow();
    await store.flush();

    const { records } = await store.readAll();
    expect(records).toHaveLength(1);
    expect(records[0]?.outcome).toBe("error");
    expect(records[0]?.error?.code).not.toBeNull();
    expect(records[0]?.response.text).toBe("");
  });

  it("does not record when no sink is installed", async () => {
    const stateDirectory = await makeTemporaryStateDirectory();
    const store = new RawExchangeStore({ baseDirectory: stateDirectory });
    setRawExchangeSink(null);
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://provider.invalid/v1/chat/completions",
      apiKey: "test-key",
      model: "test-model",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: async () =>
        makeServerSentEventsResponse([
          'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}',
          "data: [DONE]",
        ]),
    });
    for await (const event of runtime.run(
      makeRunInput(),
      new AbortController().signal,
    )) {
      void event;
    }
    await store.flush();
    expect((await store.readAll()).records).toHaveLength(0);
  });
});

function makeAnthropicSseResponse(events: ReadonlyArray<Record<string, unknown>>): Response {
  const text = events
    .map((event) => "event: message\ndata: " + JSON.stringify(event) + "\n\n")
    .join("");
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

describe("raw exchange capture（Anthropic 适配器）", () => {
  it("记录请求体、正文、thinking 原文与权威 usage", async () => {
    const stateDirectory = await makeTemporaryStateDirectory();
    const store = new RawExchangeStore({ baseDirectory: stateDirectory });
    setRawExchangeSink(createRawExchangeSink(store));
    const runtime = new AnthropicMessagesRuntime({
      baseUrl: "https://provider.invalid/v1/messages",
      apiKey: "test-key",
      model: "claude-test",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: async () =>
        makeAnthropicSseResponse([
          {
            type: "message_start",
            message: { usage: { input_tokens: 7, cache_read_input_tokens: 3 } },
          },
          { type: "content_block_start", index: 0, content_block: { type: "thinking" } },
          { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "先想" } },
          { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "一下" } },
          { type: "content_block_stop", index: 0 },
          { type: "content_block_start", index: 1, content_block: { type: "text" } },
          { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "你好" } },
          { type: "content_block_stop", index: 1 },
          { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 4 } },
          { type: "message_stop" },
        ]),
    });

    const events = [];
    for await (const event of runtime.run(makeRunInput(), new AbortController().signal)) {
      events.push(event);
    }
    // thinking 块以 reasoningDelta 事件流出（此前 Anthropic 侧没有该事件）。
    expect(
      events
        .filter((event) => event.kind === "reasoningDelta")
        .map((event) => event.deltaText)
        .join(""),
    ).toBe("先想一下");
    expect(
      events.some((event) => event.kind === "runFinished" && event.reason === "success"),
    ).toBe(true);
    await store.flush();

    const { records, discardedLineCount } = await store.readAll();
    expect(discardedLineCount).toBe(0);
    expect(records).toHaveLength(1);
    const record = records[0]!;
    expect(record.providerIdentifier).toBe("anthropic-messages");
    expect(record.modelIdentifier).toBe("claude-test");
    expect(record.outcome).toBe("success");
    expect(record.response.text).toBe("你好");
    expect(record.response.reasoningText).toBe("先想一下");
    expect(record.response.finishReason).toBe("end_turn");
    expect(record.response.usage).toEqual({
      inputTokenCount: 7,
      outputTokenCount: 4,
      cachedInputTokenCount: 3,
    });
    const requestBody = JSON.parse(record.requestBodyJson) as {
      model: string;
      system: string;
      messages: Array<{ role: string }>;
    };
    expect(requestBody.model).toBe("claude-test");
    expect(requestBody.system).toContain("采集验证用的系统提示词");
    expect(requestBody.messages[0]?.role).toBe("user");
  });

  it("HTTP 失败按 error 结局记录且不改写错误", async () => {
    const stateDirectory = await makeTemporaryStateDirectory();
    const store = new RawExchangeStore({ baseDirectory: stateDirectory });
    setRawExchangeSink(createRawExchangeSink(store));
    const runtime = new AnthropicMessagesRuntime({
      baseUrl: "https://provider.invalid/v1/messages",
      apiKey: "test-key",
      model: "claude-test",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: async () =>
        new Response("overloaded", {
          status: 500,
          headers: { "content-type": "text/plain" },
        }),
    });

    await expect(async () => {
      for await (const event of runtime.run(
        makeRunInput(),
        new AbortController().signal,
      )) {
        void event;
      }
    }).rejects.toThrow();
    await store.flush();

    const { records } = await store.readAll();
    expect(records).toHaveLength(1);
    expect(records[0]?.outcome).toBe("error");
    expect(records[0]?.error?.code).not.toBeNull();
    expect(records[0]?.response.text).toBe("");
  });
});
