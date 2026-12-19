/**
 * WEB-SEARCH-01：设置存储 + webSearch 执行器 + 厂商原生注入参数。
 *
 * 契约要点：
 * - off/vendor ⇒ 执行层 fail-closed（可见性滞后也不越权）；
 * - custom 缺 key ⇒ 「配置不完全」如实报错（GUI 据此做点击跳转设置）；
 * - API Key 绝不出现在任何输出/错误里（generic 模板 key 在 URL 也脱敏）；
 * - 厂商原生注入只进请求体配置，不由 harness 伪造搜索结果。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { DomainError } from "../../packages/core/src/core/errors.js";
import {
  WEB_SEARCH_SETTINGS_DEFAULTS,
  WebSearchSettingsStore,
  type WebSearchSettingsDocument,
} from "../../packages/core/src/tools/web-search-settings-store.js";
import { executeWebSearch } from "../../packages/core/src/tools/web-search-tool.js";
import { ToolRegistry } from "../../packages/core/src/tools/registry.js";
import { WEB_SEARCH_TOOL_DESCRIPTOR } from "../../packages/core/src/tools/web-search-tool.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function settingsWith(patch: Partial<WebSearchSettingsDocument>): WebSearchSettingsDocument {
  return {
    ...WEB_SEARCH_SETTINGS_DEFAULTS,
    ...patch,
    vendor: { ...WEB_SEARCH_SETTINGS_DEFAULTS.vendor, ...patch.vendor },
    custom: { ...WEB_SEARCH_SETTINGS_DEFAULTS.custom, ...patch.custom },
    defaults: { ...WEB_SEARCH_SETTINGS_DEFAULTS.defaults, ...patch.defaults },
  };
}

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("WebSearchSettingsStore", () => {
  it("缺省 off；更新后回读一致；revision 乐观并发", async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-websearch-"));
    directories.push(base);
    const store = new WebSearchSettingsStore({ baseDirectory: base });

    const initial = await store.read();
    expect(initial.mode).toBe("off");
    expect(initial.custom.hasApiKey).toBe(false);

    const updated = await store.update({
      expectedRevision: initial.revision,
      mode: "custom",
      custom: { providerTemplate: "tavily", hasApiKey: true },
      defaults: { maximumResultCount: 8, timeoutSeconds: 20 },
    });
    expect(updated.mode).toBe("custom");
    expect(updated.defaults.maximumResultCount).toBe(8);
    expect(updated.revision).toBe(initial.revision + 1);

    const reread = await store.read();
    expect(reread.mode).toBe("custom");
    expect(reread.custom.providerTemplate).toBe("tavily");

    await expect(
      store.update({ expectedRevision: initial.revision, mode: "vendor" }),
    ).rejects.toMatchObject({ errorCode: "stale-revision" });
  });

  it("数值钳制：maximumResultCount 限 1..10，timeoutSeconds 限 3..60", async () => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-websearch-"));
    directories.push(base);
    const store = new WebSearchSettingsStore({ baseDirectory: base });
    const initial = await store.read();
    const updated = await store.update({
      expectedRevision: initial.revision,
      defaults: { maximumResultCount: 99, timeoutSeconds: 1 },
    });
    expect(updated.defaults.maximumResultCount).toBe(10);
    expect(updated.defaults.timeoutSeconds).toBe(3);
  });
});

describe("executeWebSearch", () => {
  it("mode=off ⇒ web-search-disabled（fail-closed）", async () => {
    await expect(
      executeWebSearch(JSON.stringify({ query: "x" }), {
        readSettings: async () => settingsWith({ mode: "off" }),
        resolveApiKey: async () => "key",
      }),
    ).rejects.toMatchObject({ errorCode: "web-search-disabled" });
  });

  it("mode=vendor ⇒ 由厂商原生接管，harness 工具拒绝", async () => {
    await expect(
      executeWebSearch(JSON.stringify({ query: "x" }), {
        readSettings: async () => settingsWith({ mode: "vendor" }),
        resolveApiKey: async () => "key",
      }),
    ).rejects.toMatchObject({ errorCode: "web-search-disabled" });
  });

  it("custom 缺 API Key ⇒ web-search-misconfigured（配置不完全，GUI 据此引导跳转设置）", async () => {
    await expect(
      executeWebSearch(JSON.stringify({ query: "x" }), {
        readSettings: async () => settingsWith({ mode: "custom" }),
        resolveApiKey: async () => null,
      }),
    ).rejects.toMatchObject({ errorCode: "web-search-misconfigured" });
  });

  it("tavily：POST body 带 query/api_key/max_results；结果格式化为编号列表", async () => {
    let captured: { url: string; body: string } | null = null;
    const result = await executeWebSearch(JSON.stringify({ query: "今日天气" }), {
      readSettings: async () => settingsWith({ mode: "custom" }),
      resolveApiKey: async () => "tvly-secret",
      fetchImplementation: (async (url: unknown, init: unknown) => {
        captured = { url: String(url), body: String((init as { body?: string }).body) };
        return jsonResponse(200, {
          results: [
            { title: "天气预报", url: "https://example.com/1", content: "晴，25 度" },
            { title: "另一来源", url: "https://example.com/2", content: "多云" },
          ],
        });
      }) as typeof fetch,
    });
    expect(captured).not.toBeNull();
    expect(captured!.url).toBe("https://api.tavily.com/search");
    const body = JSON.parse(captured!.body) as Record<string, unknown>;
    expect(body["query"]).toBe("今日天气");
    expect(body["api_key"]).toBe("tvly-secret");
    expect(body["max_results"]).toBe(5);
    expect(result.outputText).toContain("天气预报");
    expect(result.outputText).toContain("https://example.com/1");
    expect(result.isSideEffectFree).toBe(true);
  });

  it("HTTP 500 ⇒ web-search-request-failed（可重试）", async () => {
    await expect(
      executeWebSearch(JSON.stringify({ query: "x" }), {
        readSettings: async () => settingsWith({ mode: "custom" }),
        resolveApiKey: async () => "key",
        fetchImplementation: (async () => jsonResponse(500, { error: "boom" })) as typeof fetch,
      }),
    ).rejects.toMatchObject({ errorCode: "web-search-request-failed", isRecoverable: true });
  });

  it("generic 模板：URL 占位符替换；请求失败时错误文本不含 API Key", async () => {
    const secret = "super-secret-key-12345";
    let capturedUrl = "";
    const outcome = await executeWebSearch(JSON.stringify({ query: "q1" }), {
      readSettings: async () =>
        settingsWith({
          mode: "custom",
          custom: {
            providerTemplate: "generic",
            endpointUrl: "https://search.internal/query?key={apiKey}&q={query}",
            httpMethod: "GET",
            queryParameterName: "q",
            hasApiKey: true,
          },
        }),
      resolveApiKey: async () => secret,
      fetchImplementation: (async (url: unknown) => {
        capturedUrl = String(url);
        throw new Error(`connect failed to ${String(url)}`);
      }) as typeof fetch,
    }).catch((error: unknown) => error);
    expect(capturedUrl).toContain("key=super-secret-key-12345");
    expect(outcome).toBeInstanceOf(DomainError);
    expect((outcome as DomainError).errorCode).toBe("web-search-request-failed");
    expect((outcome as DomainError).message).not.toContain(secret);
    expect((outcome as DomainError).message).toContain("***");
  });

  it("返回结构认不出 ⇒ 如实给截断原文，不伪造空结果", async () => {
    const result = await executeWebSearch(JSON.stringify({ query: "x" }), {
      readSettings: async () => settingsWith({ mode: "custom" }),
      resolveApiKey: async () => "key",
      fetchImplementation: (async () =>
        new Response("not json at all", { status: 200 })) as typeof fetch,
    });
    expect(result.outputText).toContain("未解析到结构化结果");
    expect(result.outputText).toContain("not json at all");
  });
});

describe("webSearch 注册与模型可见性热切换", () => {
  it("注册后可切换模型可见性；未注册工具切换即抛错（fail-closed）", () => {
    const registry = new ToolRegistry();
    registry.register(WEB_SEARCH_TOOL_DESCRIPTOR, { isHiddenFromModel: true });
    expect(registry.isRegistered("webSearch")).toBe(true);
    registry.setHiddenFromModel("webSearch", false);
    registry.setHiddenFromModel("webSearch", true);
    expect(() => registry.setHiddenFromModel("no-such-tool", true)).toThrow(/未注册/);
  });
});

describe("厂商原生搜索注入", () => {
  it("Anthropic：vendor 模式注入 server 端 web_search 工具（max_uses 受默认设置约束）", async () => {
    const { buildMessagesRequestBody } = await import(
      "../../packages/core/src/runtime/anthropic-messages-runtime.js"
    );
    const agentRunInput = {
      missionId: "mission-1",
      agentId: "agent-1",
      systemPrompt: "你是执行 Agent。",
      userPrompt: "查一下今天的新闻",
      availableToolDescriptors: [],
      toolResultMessages: [],
    } as never;
    const body = buildMessagesRequestBody(agentRunInput, "claude", 1024, {
      maximumSearchUses: 3,
    }) as { tools: Array<Record<string, unknown>> };
    const serverTool = body.tools.find((tool) => tool["type"] === "web_search_20250305");
    expect(serverTool).toBeDefined();
    expect(serverTool?.["name"]).toBe("web_search");
    expect(serverTool?.["max_uses"]).toBe(3);

    const without = buildMessagesRequestBody(agentRunInput, "claude", 1024) as {
      /** 2026-12-19 空工具面契约：无工具时整个字段省略，按缺省空数组处理。 */
      tools?: Array<Record<string, unknown>>;
    };
    expect((without.tools ?? []).some((tool) => tool["type"] === "web_search_20250305")).toBe(false);
  });
});
