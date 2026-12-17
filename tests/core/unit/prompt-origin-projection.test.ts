/**
 * COMM-ENVELOPE P2（2026-12-17）：来源头投影（L0 事实信封 → L2 提供方消息）。
 *
 * 锁定规则：user ⇒ 原文；agent ⇒ 「来自上级 Agent…任务派发」头；
 * system ⇒ 「系统通知…」头；提供方 role 恒为 user，身份只许单向投影。
 */
import { describe, expect, it } from "vitest";

import type { AgentRunInput } from "../../../packages/core/src/core/types.js";
import { projectPromptWithOrigin } from "../../../packages/core/src/runtime/prompt-origin-projection.js";
import { buildMessagesRequestBody } from "../../../packages/core/src/runtime/anthropic-messages-runtime.js";
import { OpenAiCompatibleRuntime } from "../../../packages/core/src/runtime/openai-compatible-runtime.js";

function makeRunInput(overrides: Partial<AgentRunInput> = {}): AgentRunInput {
  return {
    missionId: "mission-1",
    agentId: "worker-1",
    systemPrompt: "系统提示",
    userPrompt: "制作太阳系页面",
    availableToolDescriptors: [],
    maxLoopIterations: 1,
    ...overrides,
  };
}

describe("projectPromptWithOrigin", () => {
  it("user / 缺省 ⇒ 原文，不加来源头（与旧行为逐字一致）", () => {
    expect(projectPromptWithOrigin("任务正文", undefined)).toBe("任务正文");
    expect(projectPromptWithOrigin("任务正文", { kind: "user" })).toBe("任务正文");
    expect(projectPromptWithOrigin("任务正文", { kind: "user", label: "有人" })).toBe(
      "任务正文",
    );
  });

  it("agent ⇒ 加「来自上级 Agent｜任务派发」来源头；label 缺失如实写「未知」", () => {
    expect(projectPromptWithOrigin("任务正文", { kind: "agent", label: "牛牛" })).toBe(
      "[来自上级 Agent「牛牛」｜任务派发]\n任务正文",
    );
    expect(projectPromptWithOrigin("任务正文", { kind: "agent" })).toBe(
      "[来自上级 Agent「未知」｜任务派发]\n任务正文",
    );
  });

  it("system ⇒ 加「系统通知」来源头；label 缺失时不带分隔符", () => {
    expect(projectPromptWithOrigin("触发内容", { kind: "system", label: "天气监控" })).toBe(
      "[系统通知｜天气监控]\n触发内容",
    );
    expect(projectPromptWithOrigin("触发内容", { kind: "system" })).toBe(
      "[系统通知]\n触发内容",
    );
  });
});

describe("COMM-ENVELOPE P2：runtime 装配点投影", () => {
  it("Anthropic 请求体：委派来源的 user 消息带来源头，role 恒为 user", () => {
    const body = buildMessagesRequestBody(
      makeRunInput({ promptOrigin: { kind: "agent", label: "agent-main-01" } }),
      "test-model",
      1024,
    ) as { messages: Array<{ role: string; content: string }> };
    expect(body.messages[0]?.role).toBe("user");
    expect(body.messages[0]?.content).toBe(
      "[来自上级 Agent「agent-main-01」｜任务派发]\n制作太阳系页面",
    );
  });

  it("Anthropic 请求体：缺省来源 ⇒ 原文（旧行为回归）", () => {
    const body = buildMessagesRequestBody(makeRunInput(), "test-model", 1024) as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.messages[0]?.content).toBe("制作太阳系页面");
  });

  it("OpenAI 兼容请求体：system 来源的 user 消息带来源头", async () => {
    const capturedBodies: string[] = [];
    const sse =
      'data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}]}\n\n' +
      "data: [DONE]\n\n";
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://provider.example/v1/chat/completions",
      apiKey: "sk-test-key-1234567890",
      model: "test-model",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: (async (_url: unknown, init?: RequestInit) => {
        capturedBodies.push(String(init?.body ?? ""));
        return new Response(sse, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      }) as unknown as typeof fetch,
    });
    for await (const event of runtime.run(
      makeRunInput({ promptOrigin: { kind: "system", label: "天气监控" } }),
      new AbortController().signal,
    )) {
      void event;
    }
    const body = JSON.parse(capturedBodies[0] ?? "{}") as {
      messages: Array<{ role: string; content: string }>;
    };
    const userMessage = body.messages.find((message) => message.role === "user");
    expect(userMessage?.content).toBe("[系统通知｜天气监控]\n制作太阳系页面");
  });
});
