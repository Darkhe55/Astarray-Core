/**
 * V18 P2 子项 1：供应商内容过滤（content_filter / refusal / SAFETY）单列分类。
 * 验证：错误码单列、非可自动重试、各产品 runtime 可核实的过滤信号识别、
 * Worker 工具失败阈值不受影响、编排层任务置 blocked（非 failed）且 mission blocked 带可操作提示。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { DomainError } from "../../../packages/core/src/core/errors.js";
import type {
  AgentRunInput,
  AgentRuntime,
  ToolPort,
} from "../../../packages/core/src/core/types.js";
import { OpenAiCompatibleRuntime } from "../../../packages/core/src/runtime/openai-compatible-runtime.js";
import { AnthropicMessagesRuntime } from "../../../packages/core/src/runtime/anthropic-messages-runtime.js";
import { GeminiInteractionsRuntime } from "../../../packages/core/src/runtime/gemini-interactions-runtime.js";
import { describeProviderHttpFailure } from "../../../packages/core/src/runtime/provider-failure.js";
import { WorkerAgent } from "../../../packages/core/src/orchestration/worker-agent.js";
import { ToolFailureCounter } from "../../../packages/core/src/orchestration/failure-counter.js";
import { MissionOrchestrator } from "../../../packages/core/src/orchestration/mission-orchestrator.js";
import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const runningServers: http.Server[] = [];
const tempDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    runningServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        }),
    ),
  );
  for (const directory of tempDirectories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

function makeRunInput(): AgentRunInput {
  return {
    missionId: "mission-cf",
    agentId: "agent-cf",
    systemPrompt: "系统提示",
    userPrompt: "用户提示",
    availableToolDescriptors: [],
    maxLoopIterations: 3,
  };
}

function sseResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "content-type": "text/event-stream" },
  });
}

function openAiSse(text: string, finishReason: string): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] }) +
    "\n\ndata: " +
    JSON.stringify({ choices: [{ delta: {}, finish_reason: finishReason }] }) +
    "\n\ndata: [DONE]\n\n"
  );
}

async function drainRuntime(runtime: AgentRuntime): Promise<unknown[]> {
  const events: unknown[] = [];
  for await (const event of runtime.run(makeRunInput(), new AbortController().signal)) {
    events.push(event);
  }
  return events;
}

function anthropicSseWithStopReason(stopReason: string): string {
  return (
    'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_1","type":"message","role":"assistant","model":"claude-test","content":[],"usage":{"input_tokens":5,"output_tokens":0}}}\n\n' +
    'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n' +
    'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n' +
    `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"${stopReason}","stop_sequence":null},"usage":{"output_tokens":1}}\n\n` +
    'event: message_stop\ndata: {"type":"message_stop"}\n\n'
  );
}

async function startFakeOpenAiServer(handler: (body: string) => string): Promise<{
  endpoint: string;
  requestCount: () => number;
}> {
  let count = 0;
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += String(chunk)));
    request.on("end", () => {
      count += 1;
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(handler(raw));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return {
    endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions",
    requestCount: () => count,
  };
}

describe("V18 P2 子项 1：供应商内容过滤单列分类", () => {
  it("① OpenAI 兼容 finish_reason=content_filter 与 SSE/HTTP content_filter ⇒ provider-content-filtered，isRecoverable=false，消息含供应商内容过滤与改写提示，单次请求不重试", async () => {
    let fetchCalls = 0;
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "http://127.0.0.1:9/v1",
      apiKey: "fake",
      model: "u2-flash",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: (async () => {
        fetchCalls += 1;
        return sseResponse(openAiSse("部分回答", "content_filter"));
      }) as typeof fetch,
    });
    const error = await drainRuntime(runtime).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).errorCode).toBe("provider-content-filtered");
    expect((error as DomainError).isRecoverable).toBe(false);
    expect((error as DomainError).message).toContain("供应商内容过滤");
    expect((error as DomainError).message).toContain("调整措辞或拆分任务后重试");
    expect(fetchCalls).toBe(1);

    const sseErrorRuntime = new OpenAiCompatibleRuntime({
      baseUrl: "http://127.0.0.1:9/v1",
      apiKey: "fake",
      model: "u2-flash",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: (async () =>
        sseResponse('data: {"error":{"code":"content_filter","message":"blocked by policy"}}\n\n')) as typeof fetch,
    });
    const sseError = await drainRuntime(sseErrorRuntime).catch((e: unknown) => e);
    expect((sseError as DomainError).errorCode).toBe("provider-content-filtered");

    const httpError = await describeProviderHttpFailure(
      new Response(JSON.stringify({ error: { code: "content_filter", message: "filtered" } }), {
        status: 400,
      }),
    );
    expect(httpError.errorCode).toBe("provider-content-filtered");
    const azureHttpError = await describeProviderHttpFailure(
      new Response(JSON.stringify({ error: { code: "responsibleAIPolicyViolation", message: "content_filter policy violated" } }), {
        status: 400,
      }),
    );
    // 非结构化 content_filter code/type 的普通错误文案里出现 content_filter 字样不误判（保守判定）
    expect(azureHttpError.errorCode).toBe("provider-http-error");
    const normalHttp = await describeProviderHttpFailure(
      new Response(JSON.stringify({ error: { message: "bad request" } }), { status: 400 }),
    );
    expect(normalHttp.errorCode).toBe("provider-http-error");

    // 对照：length 截断与普通未知 finish_reason 仍走原有分支（不被 content_filter 吞并）
    const lengthEvents = await drainRuntime(
      new OpenAiCompatibleRuntime({
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: "fake",
        model: "u2-flash",
        requestTimeoutMilliseconds: 5_000,
        fetchImpl: (async () => sseResponse(openAiSse("截断", "length"))) as typeof fetch,
      }),
    );
    const lastLengthEvent = lengthEvents[lengthEvents.length - 1] as { kind: string; reason?: string };
    expect(lastLengthEvent.kind).toBe("runFinished");
    expect(lastLengthEvent.reason).toBe("error");
    const otherFinishError = await drainRuntime(
      new OpenAiCompatibleRuntime({
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: "fake",
        model: "u2-flash",
        requestTimeoutMilliseconds: 5_000,
        fetchImpl: (async () => sseResponse(openAiSse("x", "pause_turn"))) as typeof fetch,
      }),
    ).catch((e: unknown) => e);
    expect((otherFinishError as DomainError).errorCode).toBe("provider-timeout");
  });

  it("② Anthropic stop_reason=refusal / 流内 content_filter 错误事件 ⇒ provider-content-filtered；end_turn 正常", async () => {
    for (const stopReason of ["refusal", "content_filter"]) {
      const runtime = new AnthropicMessagesRuntime({
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: "fake",
        model: "claude-test",
        requestTimeoutMilliseconds: 5_000,
        fetchImpl: (async () => sseResponse(anthropicSseWithStopReason(stopReason))) as typeof fetch,
      });
      const error = await drainRuntime(runtime).catch((e: unknown) => e);
      expect((error as DomainError).errorCode).toBe("provider-content-filtered");
      expect((error as DomainError).message).toContain("供应商内容过滤");
    }
    const errEventRuntime = new AnthropicMessagesRuntime({
      baseUrl: "http://127.0.0.1:9/v1",
      apiKey: "fake",
      model: "claude-test",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl: (async () =>
        sseResponse('event: error\ndata: {"type":"error","error":{"type":"content_filter","message":"filtered"}}\n\n')) as typeof fetch,
    });
    expect(
      ((await drainRuntime(errEventRuntime).catch((e: unknown) => e)) as DomainError).errorCode,
    ).toBe("provider-content-filtered");

    const okEvents = await drainRuntime(
      new AnthropicMessagesRuntime({
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: "fake",
        model: "claude-test",
        requestTimeoutMilliseconds: 5_000,
        fetchImpl: (async () => sseResponse(anthropicSseWithStopReason("end_turn"))) as typeof fetch,
      }),
    );
    expect((okEvents[okEvents.length - 1] as { reason?: string }).reason).toBe("success");
  });

  it("③ Gemini SAFETY / PROHIBITED_CONTENT ⇒ provider-content-filtered；OTHER 保持非过滤错误", async () => {
    for (const reason of ["SAFETY", "PROHIBITED_CONTENT"]) {
      const runtime = new GeminiInteractionsRuntime({
        baseUrl: "http://127.0.0.1:9",
        apiKey: "fake",
        model: "gemini-test",
        requestTimeoutMilliseconds: 5_000,
        fetchImpl: (async () =>
          sseResponse("data: " + JSON.stringify({ candidates: [{ finishReason: reason, content: { parts: [] } }] }) + "\n\n")) as typeof fetch,
      });
      const error = await drainRuntime(runtime).catch((e: unknown) => e);
      expect((error as DomainError).errorCode).toBe("provider-content-filtered");
    }
    const otherError = await drainRuntime(
      new GeminiInteractionsRuntime({
        baseUrl: "http://127.0.0.1:9",
        apiKey: "fake",
        model: "gemini-test",
        requestTimeoutMilliseconds: 5_000,
        fetchImpl: (async () =>
          sseResponse("data: " + JSON.stringify({ candidates: [{ finishReason: "OTHER", content: { parts: [] } }] }) + "\n\n")) as typeof fetch,
      }),
    ).catch((e: unknown) => e);
    expect((otherError as DomainError).errorCode).toBe("provider-protocol-error");
  });

  it("④ 端到端 mission：真 OpenAiCompatibleRuntime 收到 content_filter → 请求恰好 1 次、任务置 blocked（非 failed）、不计 hasFailedTask、mission blocked 原因带供应商内容过滤提示", async () => {
    const { endpoint, requestCount } = await startFakeOpenAiServer(() =>
      openAiSse("部分输出被过滤", "content_filter"),
    );
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: endpoint,
      apiKey: "fake-key",
      model: "u2-flash",
      requestTimeoutMilliseconds: 10_000,
    });

    // 先验证 WorkerAgent 层原样抛出 DomainError 且不计工具失败计数
    const failureCounter = new ToolFailureCounter(3);
    const worker = new WorkerAgent({
      agentInstanceId: "worker-cf",
      missionId: "mission-cf-e2e",
      task: {
        id: "T-001",
        description: "测试任务",
        dependsOn: [],
        taskType: "data",
        toolNames: [],
        assignedAgentId: null,
        status: "pending",
        resultLocation: null,
      },
      runtime: runtime as unknown as AgentRuntime,
      requireCompletionEvent: true,
      toolPort: {
        execute: async () => ({
          kind: "success" as const,
          callId: "x",
          outputText: "ok",
          isSideEffectFree: true,
        }),
      } satisfies ToolPort,
      failureCounter,
      feedbackTransport: {
        enqueue: async () => {},
        queryHealth: async () => ({ isHealthy: true, processPid: 0, protocolVersion: 1, queuedMessageCount: 0 }),
        shutdown: async () => {},
        setAgentStatus: () => {},
        onMessage: () => {},
      } as never,
      maxLoopIterations: 5,
      buildPermissionExplanation: () => "说明",
    } as never);
    const workerError = await worker.run().catch((e: unknown) => e);
    expect((workerError as DomainError).errorCode).toBe("provider-content-filtered");
    expect(failureCounter.getConsecutiveFailureCount("processExecution")).toBe(0);
    expect(requestCount()).toBe(1);

    // 编排层真实 handleWorkerOutcome（与 launchWorker catch 构造的 WorkerOutcome 字段一致）
    const escalations: string[] = [];
    const missionFinished: string[] = [];
    const orchestrator = new MissionOrchestrator({
      initialChain: {
        schemaVersion: 1,
        missionId: "mission-1",
        revision: 1,
        updatedAtIso: "2026-12-26T00:00:00.000Z",
        tasks: [
          {
            id: "task-1",
            description: "测试任务",
            dependsOn: [],
            taskType: "data",
            toolNames: [],
            assignedAgentId: null,
            status: "running",
            resultLocation: null,
          },
        ],
      },
      missionId: "mission-1",
      concurrency: 1,
      taskStore: {
        readTaskChain: async () => null,
        writeTaskChain: async () => {},
        updateTaskChain: async (_missionId: string, updater: (current: { revision: number } | null) => unknown) =>
          updater(null),
      },
      feedbackTransportFactory: async () => ({
        onMessage: () => {},
        enqueue: async () => {},
        queryHealth: async () => ({ isHealthy: true, processPid: 0, protocolVersion: 1, queuedMessageCount: 0 }),
        shutdown: async () => {},
        setAgentStatus: () => {},
      }),
      workerFactories: {
        runtimeFactory: () => ({}),
        toolPortFactory: () => ({ executeTool: async () => ({ ok: true }) }),
      },
      onUserEscalation: (message: string) => escalations.push(message),
      onMissionFinished: (status: string) => {
        missionFinished.push(status);
      },
    } as never);
    const internals = orchestrator as unknown as {
      handleWorkerOutcome: (
        taskId: string,
        outcome: unknown,
        owner: string,
      ) => Promise<{ status: string; reason: string }>;
      dagScheduler: { getCurrentGraph: () => { getNode: (id: string) => { status: string } | undefined } };
      hasFailedTask: boolean;
    };
    const result = await internals.handleWorkerOutcome(
      "task-1",
      {
        outcome: "failure",
        toolName: null,
        failureReason: (workerError as Error).message,
        stateSummary: "运行时异常终止",
        failureCode: (workerError as DomainError).errorCode,
      },
      "agent-1",
    );
    expect(result.status).toBe("blocked");
    expect(result.reason).toContain("供应商内容过滤");
    expect(result.reason).toContain("调整措辞或拆分任务后重试");
    expect(internals.dagScheduler.getCurrentGraph().getNode("task-1")?.status).toBe("blocked");
    expect(internals.hasFailedTask).toBe(false);
    expect(missionFinished).toContain("blocked");
    expect(escalations.some((m) => m.startsWith("任务 task-1 失败："))).toBe(false);
    expect(requestCount()).toBe(1);
  });

  it("⑤ L1 手工主回合 content_filter：同步路径以 provider-content-filtered 拒绝且不重试；异步路径 mission 落 blocked 且提示「供应商内容过滤 / 调整措辞或拆分任务」、不提示原样重发", async () => {
    const { endpoint, requestCount } = await startFakeOpenAiServer(() =>
      openAiSse("触发供应商过滤", "content_filter"),
    );
    const stateDirectory = await makeTempDir("astarray-v18-cf-facade-");
    const providerRegistry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
      },
    });
    providerRegistry.register(createOpenAiCompatibleProviderRegistration());
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      useFeedbackProcess: false,
      providerRuntimeRegistry: providerRegistry,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "u2-flash",
        allowedModelIdentifiers: ["u2-flash"],
        requiredCapabilities: ["streaming", "tool-calling"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 10_000,
      },
      statusPollIntervalMilliseconds: 10,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    facade.createSession({ sessionId: "session-cf", mode: "assist" });
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main-cf",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const syncError = await facade
        .submitConversationTurn({
          sessionId: "session-cf",
          prompt: "普通安全边界测试提问",
          projectIdentifier: "project-a",
          conversationIdentifier: "conv-cf-sync",
          targetAgentHierarchyLevel: 1,
          targetAgentInstanceIdentifier: "agent-main-cf",
        })
        .catch((e: unknown) => e);
      expect(syncError).toBeInstanceOf(DomainError);
      expect((syncError as DomainError).errorCode).toBe("provider-content-filtered");
      expect((syncError as DomainError).isRecoverable).toBe(false);
      expect((syncError as DomainError).message).toContain("供应商内容过滤");
      expect((syncError as DomainError).message).toContain("调整措辞或拆分任务后重试");
      expect(requestCount()).toBe(1);

      const countAfterSync = requestCount();
      const accepted = await facade.submitConversationTurn({
        sessionId: "session-cf",
        prompt: "普通安全边界测试提问（异步）",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-cf-async",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main-cf",
        waitForReply: false,
      });
      expect(accepted.kind).toBe("accepted");
      if (accepted.kind !== "accepted") throw new Error("expected accepted");
      const deadline = Date.now() + 15_000;
      let summaryStatus = "running";
      while (Date.now() < deadline && summaryStatus === "running") {
        summaryStatus =
          (
            JSON.parse(
              await fs.readFile(
                path.join(stateDirectory, "missions", accepted.missionIdentifier, "summary.json"),
                "utf8",
              ),
            ) as { status?: string }
          ).status ?? "running";
        if (summaryStatus === "running") await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(summaryStatus).toBe("blocked");
      const history = await fs.readFile(
        path.join(stateDirectory, "run-history", accepted.missionIdentifier + ".json"),
        "utf8",
      );
      expect(history).toContain("供应商内容过滤");
      expect(history).toContain("调整措辞或拆分任务后重试");
      expect(history).not.toContain("这条消息未得到有效处理，请重发。");
      expect(requestCount() - countAfterSync).toBe(1);
    } finally {
      await facade.shutdown();
    }
  });
});
