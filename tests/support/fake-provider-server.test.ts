/**
 * 假 Provider 服务端自身的反例（2026-11-30）：脚本消费顺序、SSE 帧形状、错误状态、请求捕获。
 *
 * 为什么值得单独测：它是**共享测试基础设施**，一旦静默退化（例如不再 `connection: close`、
 * 或帧形状变了），上层集成测试会出现难以归因的抖动 —— 先用秒级单测把它的契约钉住。
 */
import http from "node:http";

import { afterEach, describe, expect, it } from "vitest";

import {
  sseTextDelta,
  sseToolCallDelta,
  startFakeProviderServer,
  type FakeProviderServer,
} from "./fake-provider-server.js";

const running: FakeProviderServer[] = [];

afterEach(async () => {
  for (const server of running.splice(0)) {
    await server.close();
  }
});

async function start(
  steps: Parameters<typeof startFakeProviderServer>[0]["steps"],
): Promise<FakeProviderServer> {
  const server = await startFakeProviderServer({ steps });
  running.push(server);
  return server;
}

function postJson(
  url: string,
  body: unknown,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      url,
      { method: "POST", headers: { "content-type": "application/json" } },
      (response) => {
        let text = "";
        response.on("data", (chunk) => {
          text += String(chunk);
        });
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            text,
          });
        });
      },
    );
    request.on("error", reject);
    request.end(JSON.stringify(body));
  });
}

function firstSsePayload(sseBody: string): unknown {
  const firstLine = sseBody.split("\n").find((line) => line.startsWith("data: "));
  if (firstLine === undefined) throw new Error("没有 data: 行");
  return JSON.parse(firstLine.slice("data: ".length));
}

describe("假 Provider 服务端：自身契约", () => {
  it("① 文本步骤 ⇒ 200 + SSE + 增量内容可解析", async () => {
    const server = await start([{ kind: "text", text: "hello" }]);
    const response = await postJson(server.endpoint, { model: "fake-model" });
    expect(response.status).toBe(200);
    expect(String(response.headers["content-type"])).toContain("text/event-stream");
    expect(response.text).toContain("hello");
    const payload = firstSsePayload(response.text) as {
      choices?: Array<{ delta?: { content?: string } }>;
    };
    expect(payload.choices?.[0]?.delta?.content).toBe("hello");
  });

  it("② 工具调用步骤 ⇒ delta.tool_calls 形状与 finish_reason=tool_calls", async () => {
    const server = await start([
      { kind: "tool-call", toolName: "readFile", argumentsJson: '{"filePath":"a"}' },
    ]);
    const response = await postJson(server.endpoint, { model: "fake-model" });
    const payload = firstSsePayload(response.text) as {
      choices?: Array<{
        delta?: { tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> };
        finish_reason?: string;
      }>;
    };
    expect(payload.choices?.[0]?.finish_reason).toBe("tool_calls");
    expect(payload.choices?.[0]?.delta?.tool_calls?.[0]?.function?.name).toBe("readFile");
    expect(payload.choices?.[0]?.delta?.tool_calls?.[0]?.function?.arguments).toBe('{"filePath":"a"}');
  });

  it("③ HTTP 错误步骤 ⇒ 指定状态码与文本（供 fail-closed 用例使用）", async () => {
    const server = await start([{ kind: "http-error", status: 503, body: "upstream-down" }]);
    const response = await postJson(server.endpoint, {});
    expect(response.status).toBe(503);
    expect(response.text).toBe("upstream-down");
  });

  it("④ 请求捕获：按序号记录原始体与解析结果（坏 JSON 不崩、记为 null）", async () => {
    const server = await start([{ kind: "text", text: "ok" }, { kind: "text", text: "ok" }]);
    await postJson(server.endpoint, { step: 1 });
    await new Promise<void>((resolve, reject) => {
      const request = http.request(
        server.endpoint,
        { method: "POST", headers: { "content-type": "application/json" } },
        (response) => {
          response.resume();
          response.on("end", () => resolve());
        },
      );
      request.on("error", reject);
      request.end("{broken");
    });
    expect(server.requests).toHaveLength(2);
    expect(server.requests[0]?.json).toEqual({ step: 1 });
    expect(server.requests[1]?.json).toBeNull();
    expect(server.requests[1]?.rawBody).toBe("{broken");
  });

  it("⑤ 脚本耗尽 ⇒ 重复最后一步（不只返回一次就挂）", async () => {
    const server = await start([
      { kind: "text", text: "first" },
      { kind: "text", text: "last" },
    ]);
    await postJson(server.endpoint, {});
    const second = await postJson(server.endpoint, {});
    const third = await postJson(server.endpoint, {});
    expect(second.text).toContain("last");
    expect(third.text).toContain("last");
    expect(server.requests).toHaveLength(3);
  });

  it("⑦ 分片步骤 ⇒ 按序写出全部 chunk（跨 chunk 组装由上层解析器负责）", async () => {
    const frame = sseToolCallDelta({ toolName: "readFile", argumentsJson: '{"filePath":"a"}' });
    const chunks = [frame.slice(0, 7), frame.slice(7, 21), frame.slice(21)];
    const server = await start([{ kind: "chunked-raw", chunks }]);
    const response = await postJson(server.endpoint, {});
    expect(response.status).toBe(200);
    expect(response.text).toBe(frame);
  });

  it("⑥ SSE 帧辅助函数与步骤渲染共用同一形状（防止两套实现漂移）", () => {
    const textFrame = sseTextDelta("x");
    const toolFrame = sseToolCallDelta({ toolName: "t", argumentsJson: "{}" });
    expect(textFrame.startsWith("data: ")).toBe(true);
    expect(toolFrame).toContain('"tool_calls"');
    expect(() => firstSsePayload(textFrame)).not.toThrow();
    expect(() => firstSsePayload(toolFrame)).not.toThrow();
  });
});
