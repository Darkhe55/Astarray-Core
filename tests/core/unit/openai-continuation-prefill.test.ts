/**
 * OpenAI 兼容运行时的 DeepSeek / Kimi 厂商私有 prefill 检测、端点换算与请求体单元测试。
 */
import { describe, expect, it } from "vitest";

import type { AgentRunInput } from "../../../packages/core/src/core/types.js";
import {
  OpenAiCompatibleRuntime,
  buildChatRequestBody,
  detectOpenAiContinuationPrefillMode,
  resolveContinuationEndpoint,
} from "../../../packages/core/src/runtime/openai-compatible-runtime.js";

function baseInput(): AgentRunInput {
  return {
    missionId: "mission-prefill",
    agentId: "agent-prefill",
    systemPrompt: "你是执行 Agent。",
    userPrompt: "输出任务 JSON",
    availableToolDescriptors: [
      {
        name: "readFile",
        summary: "读文件",
        category: "readonly",
        mutationKind: "none",
        backupPolicy: "not-required",
        authorizationPolicy: "standard",
        supportedTaskTypes: ["coding"],
        isIdempotent: true,
      },
    ],
    toolResultMessages: [{ role: "tool", tool_call_id: "call-1", content: "工具结果" }],
    maxLoopIterations: 3,
  } as AgentRunInput;
}

describe("detectOpenAiContinuationPrefillMode", () => {
  it("DeepSeek 主域 / 带 v1 路径识别为 prefix，Moonshot 两域识别为 partial", () => {
    expect(detectOpenAiContinuationPrefillMode("https://api.deepseek.com/chat/completions")).toBe("prefix");
    expect(detectOpenAiContinuationPrefillMode("https://api.deepseek.com/v1/chat/completions")).toBe("prefix");
    expect(detectOpenAiContinuationPrefillMode("https://api.moonshot.cn/v1/chat/completions")).toBe("partial");
    expect(detectOpenAiContinuationPrefillMode("https://api.moonshot.ai/v1/chat/completions")).toBe("partial");
  });

  it("OpenAI 官方、代理网关、畸形 URL 返回 null", () => {
    expect(detectOpenAiContinuationPrefillMode("https://api.openai.com/v1/chat/completions")).toBeNull();
    expect(detectOpenAiContinuationPrefillMode("https://one-api.internal.example/v1/chat/completions")).toBeNull();
    expect(detectOpenAiContinuationPrefillMode("https://deepseek.com/v1/chat/completions")).toBeNull();
    expect(detectOpenAiContinuationPrefillMode("not-a-valid-url")).toBeNull();
    expect(detectOpenAiContinuationPrefillMode("")).toBeNull();
  });
});

describe("resolveContinuationEndpoint", () => {
  it("DeepSeek prefix 换算到 /beta/chat/completions，非标准形态返回 null", () => {
    expect(resolveContinuationEndpoint("https://api.deepseek.com/chat/completions", "prefix")).toBe(
      "https://api.deepseek.com/beta/chat/completions",
    );
    expect(resolveContinuationEndpoint("https://api.deepseek.com/v1/chat/completions", "prefix")).toBe(
      "https://api.deepseek.com/beta/chat/completions",
    );
    expect(resolveContinuationEndpoint("https://api.deepseek.com/custom/path", "prefix")).toBeNull();
  });

  it("partial 与 null 模式原样返回 baseUrl", () => {
    const moonshot = "https://api.moonshot.cn/v1/chat/completions";
    expect(resolveContinuationEndpoint(moonshot, "partial")).toBe(moonshot);
    expect(resolveContinuationEndpoint(moonshot, null)).toBe(moonshot);
    expect(resolveContinuationEndpoint("https://api.openai.com/v1/chat/completions", null)).toBe(
      "https://api.openai.com/v1/chat/completions",
    );
  });
});

describe("buildChatRequestBody prefill 参数", () => {
  it("prefix 模式末条 assistant 带 prefix:true，partial 模式带 partial:true，内容原文保留", () => {
    const prefixBody = buildChatRequestBody(baseInput(), "m", 1024, undefined, {
      mode: "prefix",
      content: '{"decision":"delegate"  ',
    }) as { messages: Array<Record<string, unknown>> };
    expect(prefixBody.messages.at(-1)).toEqual({
      role: "assistant",
      content: '{"decision":"delegate"  ',
      prefix: true,
    });
    expect("partial" in prefixBody.messages.at(-1)!).toBe(false);

    const partialBody = buildChatRequestBody(baseInput(), "m", 1024, undefined, {
      mode: "partial",
      content: '{"decision":"delegate"  ',
    }) as { messages: Array<Record<string, unknown>> };
    expect(partialBody.messages.at(-1)).toEqual({
      role: "assistant",
      content: '{"decision":"delegate"  ',
      partial: true,
    });
    expect("prefix" in partialBody.messages.at(-1)!).toBe(false);
  });

  it("不传 prefill 时不追加末条 assistant；prefill 下无工具仍省略 tools", () => {
    const without = buildChatRequestBody(baseInput(), "m", 1024) as {
      messages: Array<Record<string, unknown>>;
    };
    expect(without.messages).toHaveLength(3);
    expect(without.messages.some((message) => message["prefix"] === true || message["partial"] === true)).toBe(false);

    const prefillNoTools = buildChatRequestBody(
      { ...baseInput(), availableToolDescriptors: [] },
      "m",
      1024,
      undefined,
      { mode: "prefix", content: "片段" },
    ) as { messages: Array<Record<string, unknown>>; tools?: unknown; tool_choice?: unknown };
    expect(prefillNoTools.messages.at(-1)).toEqual({ role: "assistant", content: "片段", prefix: true });
    expect("tools" in prefillNoTools).toBe(false);
    expect("tool_choice" in prefillNoTools).toBe(false);
  });
});

describe("OpenAiCompatibleRuntime 能力位与端点不可用回退", () => {
  it("DeepSeek/Kimi 实例能力位为 true，OpenAI 官方与代理网关为 false/undefined 行为关闭", () => {
    const baseOpts = { apiKey: "k", model: "m", requestTimeoutMilliseconds: 5_000 };
    expect(
      new OpenAiCompatibleRuntime({ ...baseOpts, baseUrl: "https://api.deepseek.com/chat/completions" })
        .supportsContinuationPrefill,
    ).toBe(true);
    expect(
      new OpenAiCompatibleRuntime({ ...baseOpts, baseUrl: "https://api.moonshot.ai/v1/chat/completions" })
        .supportsContinuationPrefill,
    ).toBe(true);
    expect(
      new OpenAiCompatibleRuntime({ ...baseOpts, baseUrl: "https://api.openai.com/v1/chat/completions" })
        .supportsContinuationPrefill,
    ).toBe(false);
  });

  it("DeepSeek 主域但路径形态不符（尾斜杠/非 chat 路径）时能力位为 false，整体回退 prompt 续跑", () => {
    const baseOpts = { apiKey: "k", model: "m", requestTimeoutMilliseconds: 5_000 };
    expect(
      new OpenAiCompatibleRuntime({ ...baseOpts, baseUrl: "https://api.deepseek.com/chat/completions/" })
        .supportsContinuationPrefill,
    ).toBe(false);
    expect(
      new OpenAiCompatibleRuntime({ ...baseOpts, baseUrl: "https://api.deepseek.com/custom-endpoint" })
        .supportsContinuationPrefill,
    ).toBe(false);
    expect(
      new OpenAiCompatibleRuntime({ ...baseOpts, baseUrl: "https://api.deepseek.com/v1/chat/completions" })
        .supportsContinuationPrefill,
    ).toBe(true);
  });
});
