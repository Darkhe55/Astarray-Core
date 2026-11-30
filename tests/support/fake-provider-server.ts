/**
 * 共享**假 Provider 服务端**（2026-11-30）。
 *
 * 用途：让 `AstarrayApplicationFacade`（产品入口）通过 `ProviderRuntimeRegistry` 指向
 * `http://127.0.0.1:<port>/v1/chat/completions`，由本服务端按**脚本**返回
 * OpenAI 兼容 SSE（文本增量 / `tool_calls` / HTTP 错误），从而在无真实模型的前提下
 * 验证 Core 是否真能作为 harness 运作（工具调用 → 观察回填 → 完成门禁）。
 *
 * 两条工程约束（来自既有测试的真实教训）：
 * - **每响应 `connection: close`**：undici 按 origin 池化连接，复用到已关闭端口会得到
 *   `provider-network-error` 抖动；
 * - **`listen(0, "127.0.0.1")`**：不占固定端口，避免并行测试互相踩。
 */
import http from "node:http";

export type FakeProviderStep =
  /** 文本增量 + 结束原因（默认 `stop`）。 */
  | { readonly kind: "text"; readonly text: string; readonly finishReason?: string }
  /** 一次工具调用；`argumentsJson` 默认 `{}`（可为非法 JSON，用来测参数错误路径）。 */
  | {
      readonly kind: "tool-call";
      readonly toolName: string;
      readonly argumentsJson?: string;
      readonly toolCallId?: string;
      readonly toolCallIndex?: number;
    }
  /** HTTP 错误（状态码 + 纯文本体）。 */
  | { readonly kind: "http-error"; readonly status: number; readonly body?: string }
  /** 直接把原始 SSE 文本写回（用于畸形/分片/空响应等场景）。 */
  | { readonly kind: "raw"; readonly sseBody: string }
  /**
   * **按字节分片**写回（2026-11-30）：证明流式解析器能跨 chunk 组装工具调用/文本；
   * `chunkDelayMs` > 0 时逐片间隔写出，模拟真实网络抖动。
   */
  | { readonly kind: "chunked-raw"; readonly chunks: readonly string[]; readonly chunkDelayMs?: number }
  /** 永不应答（直到连接被关闭），用于超时/断流场景。 */
  | { readonly kind: "hang" };

/** 动态步骤：按**当前请求**（含已回填的工具观察）决定下一次响应。 */
export type FakeProviderStepFactory = (request: FakeProviderRequest) => FakeProviderStep;

export interface FakeProviderRequest {
  readonly index: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly rawBody: string;
  /** 无法解析为 JSON 时为 null（服务端不因坏请求崩溃）。 */
  readonly json: Record<string, unknown> | null;
}

export interface FakeProviderServer {
  /** 完整端点（`…/v1/chat/completions`）。 */
  readonly endpoint: string;
  /** 基地址（`http://127.0.0.1:<port>`）。 */
  readonly baseUrl: string;
  readonly requests: readonly FakeProviderRequest[];
  close(): Promise<void>;
}

/** 文本增量的 SSE 帧（OpenAI 兼容）。 */
export function sseTextDelta(text: string, finishReason: string = "stop"): string {
  return (
    "data: " +
    JSON.stringify({
      choices: [{ delta: { content: text }, finish_reason: finishReason }],
    }) +
    "\n\n"
  );
}

/** 工具调用增量的 SSE 帧（OpenAI 兼容）。 */
export function sseToolCallDelta(input: {
  toolName: string;
  argumentsJson?: string;
  toolCallId?: string;
  toolCallIndex?: number;
}): string {
  return (
    "data: " +
    JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              {
                index: input.toolCallIndex ?? 0,
                id: input.toolCallId ?? "tc-1",
                function: {
                  name: input.toolName,
                  arguments: input.argumentsJson ?? "{}",
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    }) +
    "\n\n"
  );
}

async function writeChunks(
  response: http.ServerResponse,
  chunks: readonly string[],
  delayMs: number,
): Promise<void> {
  for (const chunk of chunks) {
    if (response.writableEnded || response.destroyed) return;
    response.write(chunk);
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function renderStep(step: FakeProviderStep): { status: number; contentType: string; body: string } {
  switch (step.kind) {
    case "text":
      return {
        status: 200,
        contentType: "text/event-stream; charset=utf-8",
        body: sseTextDelta(step.text, step.finishReason),
      };
    case "tool-call":
      return {
        status: 200,
        contentType: "text/event-stream; charset=utf-8",
        body: sseToolCallDelta(step),
      };
    case "http-error":
      return {
        status: step.status,
        contentType: "text/plain; charset=utf-8",
        body: step.body ?? "fake-provider-error",
      };
    case "raw":
      return {
        status: 200,
        contentType: "text/event-stream; charset=utf-8",
        body: step.sseBody,
      };
    case "chunked-raw":
    case "hang":
      /** 已在请求处理函数里单独处理（需要写出时序，不能一次性渲染）。 */
      throw new Error("该步骤类型不接受一次性渲染: " + step.kind);
    default: {
      const exhaustive: never = step;
      throw new Error("未知的假 Provider 步骤: " + String(exhaustive));
    }
  }
}

/**
 * 启动假 Provider。
 *
 * 步骤按请求序号依次消费；**请求数超过脚本长度时重复最后一步**
 * （便于“永远返回同一段文本/同一错误”的边界用例）。
 */
export async function startFakeProviderServer(options: {
  /** 步骤（或按请求动态生成步骤的工厂）；请求数超过脚本长度时重复最后一步。 */
  steps: ReadonlyArray<FakeProviderStep | FakeProviderStepFactory>;
  endpointPath?: string;
}): Promise<FakeProviderServer> {
  if (options.steps.length === 0) {
    throw new Error("假 Provider 至少需要一个步骤");
  }
  const steps = options.steps;
  const endpointPath = options.endpointPath ?? "/v1/chat/completions";
  const requests: FakeProviderRequest[] = [];
  const server = http.createServer((request, response) => {
    let rawBody = "";
    request.on("data", (chunk) => {
      rawBody += String(chunk);
    });
    request.on("end", () => {
      const index = requests.length;
      let json: Record<string, unknown> | null = null;
      if (rawBody.length === 0) {
        json = {};
      } else {
        try {
          json = JSON.parse(rawBody) as Record<string, unknown>;
        } catch {
          /** 坏请求体不崩：记为 null（由调用方断言）。 */
        }
      }
      requests.push({ index, headers: request.headers, rawBody, json });

      const rawStep = steps[Math.min(index, steps.length - 1)] as
        | FakeProviderStep
        | FakeProviderStepFactory;
      /** 动态步骤：用**已解析的请求**（含历史观察）决定本次响应。 */
      const step =
        typeof rawStep === "function"
          ? rawStep(requests[requests.length - 1] as FakeProviderRequest)
          : rawStep;
      if (step.kind === "hang") {
        /** 永不应答：由客户端超时或 close() 断开。 */
        return;
      }
      if (step.kind === "chunked-raw") {
        response.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          connection: "close",
        });
        void writeChunks(response, step.chunks, step.chunkDelayMs ?? 0).then(() => {
          response.end();
        });
        return;
      }
      const rendered = renderStep(step);
      response.writeHead(rendered.status, {
        "content-type": rendered.contentType,
        /** 禁止连接池复用（见文件头注释）。 */
        connection: "close",
      });
      response.write(rendered.body);
      response.end();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as { port: number };
  const baseUrl = "http://127.0.0.1:" + String(address.port);
  return {
    endpoint: baseUrl + endpointPath,
    baseUrl,
    requests,
    async close() {
      /** hang/长连接场景：先把活动连接断开，否则 http.Server.close 会一直等待。 */
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
