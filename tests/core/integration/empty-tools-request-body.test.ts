/**
 * 空工具面请求体契约（2026-12-19，用户实测缺陷的行为反例：红 → 绿）。
 *
 * 已查证的既有缺陷：
 *  云之（L1，无执行工具）作为派发接收方时，OpenAI 兼容 Provider 拒绝请求：
 *  「HTTP 400 Bad Request：tools array cannot be empty; omit the field entirely
 *  to disable tool use」。根因：两个运行时的请求体**无条件**带 `tools: []`
 *  与 `tool_choice`，而部分 OpenAI 兼容端点把空数组当非法请求。
 *
 * 契约：工具面为空 ⇒ 请求体**不得出现** `tools` / `tool_choice` 字段；
 *       工具面非空 ⇒ 两字段必须保留（防止过度省略）。
 *
 * 本文件在实现之前必须失败。
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AgentRunInput } from "../../../packages/core/src/core/types.js";
import { AnthropicMessagesRuntime } from "../../../packages/core/src/runtime/anthropic-messages-runtime.js";
import { OpenAiCompatibleRuntime } from "../../../packages/core/src/runtime/openai-compatible-runtime.js";

let stateDirectory: string;
let lastRequestBodyJson = "";

beforeEach(() => {
  stateDirectory = mkdtempSync(path.join(tmpdir(), "astarray-empty-tools-"));
  lastRequestBodyJson = "";
});

afterEach(() => {
  rmSync(stateDirectory, { recursive: true, force: true });
});

const baseRunInput: AgentRunInput = {
  missionId: "mission-empty-tools",
  agentId: "agent-l1-no-execution-tools",
  systemPrompt: "系统提示",
  userPrompt: "派发简报",
  availableToolDescriptors: [],
  maxLoopIterations: 4,
};

function buildCapturingFetch(sseText: string): typeof fetch {
  return (async (_url: string, init: { body?: string }) => {
    lastRequestBodyJson = String(init?.body ?? "");
    return new Response(sseText, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }) as unknown as typeof fetch;
}

const OPENAI_SSE =
  "data: " +
  JSON.stringify({ choices: [{ delta: { content: "收到" }, finish_reason: "stop" }] }) +
  "\n\ndata: [DONE]\n\n";

const ANTHROPIC_SSE = [
  { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", content: [], model: "claude", stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "收到" } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
]
  .map((payload) => "data: " + JSON.stringify(payload) + "\n\n")
  .join("");

const TOOL_DESCRIPTOR = {
  name: "readFile",
  summary: "读取文件",
  inputSchema: { type: "object", properties: {} },
} as never;

describe("空工具面请求体契约", () => {
  it("OpenAI 兼容：工具面为空 ⇒ 请求体不含 tools / tool_choice 字段", async () => {
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://example.invalid/v1/chat/completions",
      apiKey: "test-key-not-a-real-secret",
      model: "u2-flash",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: buildCapturingFetch(OPENAI_SSE),
    });
    for await (const _event of runtime.run(baseRunInput, new AbortController().signal)) {
      // 只需触发一次真实请求；事件内容不在本契约范围。
    }
    expect(lastRequestBodyJson).not.toBe("");
    const requestBody = JSON.parse(lastRequestBodyJson) as Record<string, unknown>;
    expect("tools" in requestBody).toBe(false);
    expect("tool_choice" in requestBody).toBe(false);
  });

  it("OpenAI 兼容：工具面非空 ⇒ tools / tool_choice 必须保留（防过度省略）", async () => {
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://example.invalid/v1/chat/completions",
      apiKey: "test-key-not-a-real-secret",
      model: "u2-flash",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: buildCapturingFetch(OPENAI_SSE),
    });
    const input: AgentRunInput = { ...baseRunInput, availableToolDescriptors: [TOOL_DESCRIPTOR] };
    for await (const _event of runtime.run(input, new AbortController().signal)) {
      // 同上。
    }
    const requestBody = JSON.parse(lastRequestBodyJson) as Record<string, unknown>;
    expect(Array.isArray(requestBody["tools"])).toBe(true);
    expect(requestBody["tool_choice"]).toBe("auto");
  });

  it("Anthropic：工具面为空 ⇒ 请求体不含 tools / tool_choice 字段", async () => {
    const runtime = new AnthropicMessagesRuntime({
      baseUrl: "https://example.invalid/v1/messages",
      apiKey: "test-key-not-a-real-secret",
      model: "claude-test",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: buildCapturingFetch(ANTHROPIC_SSE),
    });
    for await (const _event of runtime.run(baseRunInput, new AbortController().signal)) {
      // 同上。
    }
    expect(lastRequestBodyJson).not.toBe("");
    const requestBody = JSON.parse(lastRequestBodyJson) as Record<string, unknown>;
    expect("tools" in requestBody).toBe(false);
    expect("tool_choice" in requestBody).toBe(false);
  });

  it("Anthropic：工具面非空 ⇒ tools / tool_choice 必须保留（防过度省略）", async () => {
    const runtime = new AnthropicMessagesRuntime({
      baseUrl: "https://example.invalid/v1/messages",
      apiKey: "test-key-not-a-real-secret",
      model: "claude-test",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: buildCapturingFetch(ANTHROPIC_SSE),
    });
    const input: AgentRunInput = { ...baseRunInput, availableToolDescriptors: [TOOL_DESCRIPTOR] };
    for await (const _event of runtime.run(input, new AbortController().signal)) {
      // 同上。
    }
    const requestBody = JSON.parse(lastRequestBodyJson) as Record<string, unknown>;
    expect(Array.isArray(requestBody["tools"])).toBe(true);
    expect(requestBody["tool_choice"]).toEqual({ type: "auto" });
  });
});
