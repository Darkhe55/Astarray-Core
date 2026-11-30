/**
 * HARNESS-PROVIDER-01（2026-11-30）：**产品入口 + 假 Provider 服务端的黄金场景套件**。
 *
 * 目的：回答一个具体问题 —— **Core 是否真的能作为 harness 运作**？
 * 用真实产品入口（`AstarrayApplicationFacade`）+ 真实工具循环 + 真实文件系统，
 * 只把“模型”换成本地假服务端（[fake-provider-server.ts](../../support/fake-provider-server.ts)），
 * 逐场景验证：文本直答、工具调用与观察回填、多轮工具、参数错误、HTTP 错误、缺完成标记。
 *
 * 纪律：
 * - 断言只落在**可观测行为**（终态、请求体里的观察、文件是否真实写出）；
 * - 不因“模型是假的”而放宽完成门禁：缺版本化完成事件**必须**不是 `done`；
 * - 每个用例都要关闭 facade 与假服务端（否则串口占用会让后续用例抖动）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";
import {
  sseTextDelta,
  sseToolCallDelta,
  startFakeProviderServer,
  type FakeProviderServer,
} from "../../support/fake-provider-server.js";
import type {
  SandboxCapabilityProfile,
  SandboxExecutionBackend,
  SandboxExecutionSnapshot,
  SandboxOutputStreamChunk,
  SandboxStartOutcome,
} from "../../../packages/core/src/execution/process-execution-controller.js";

vi.setConfig({ testTimeout: 90_000 });

const FIXTURE_CONTENT_A = "HARNESS-FIXTURE-A";
const FIXTURE_CONTENT_B = "HARNESS-FIXTURE-B";

let stateDirectory: string;
let workspaceDirectory: string;
const runningServers: FakeProviderServer[] = [];
const runningApplications: AstarrayApplicationFacade[] = [];
let completionAttemptSequence = 0;

/** 版本化完成控制事件（真实门禁要求的形状；内容仍由本套件掌控）。 */
function completionMarkerLine(overrides: Record<string, unknown> = {}): string {
  completionAttemptSequence += 1;
  return (
    "ASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:harness",
      completionAttemptId: "harness-attempt-" + String(completionAttemptSequence),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      ...overrides,
    })
  );
}

function writeFixture(relativePath: string, content: string): Promise<void> {
  return fs.writeFile(path.join(workspaceDirectory, relativePath), content, "utf8");
}

async function startServer(
  steps: Parameters<typeof startFakeProviderServer>[0]["steps"],
): Promise<FakeProviderServer> {
  const server = await startFakeProviderServer({ steps });
  runningServers.push(server);
  return server;
}

async function createApplication(
  endpoint: string,
  extras: {
    sandboxExecutionBackend?: SandboxExecutionBackend | null;
    executionEnvironmentRegistrations?: ReadonlyArray<{
      environmentIdentifier: string;
      toolchainVersion: string;
      executableIdentifiers: Record<string, string>;
      allowedInputProjectRelativePrefixes: string[];
      allowedOutputProjectRelativePrefixes: string[];
      resourcePolicy: {
        maximumCpuMilliseconds: number;
        maximumMemoryBytes: number;
        maximumProcessCount: number;
        maximumDiskBytes: number;
      };
      isNetworkAllowed: boolean;
    }>;
  } = {},
): Promise<AstarrayApplicationFacade> {
  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async () => true,
      readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
    },
  });
  registry.register(createOpenAiCompatibleProviderRegistration());
  const application = await AstarrayApplicationFacade.create({
    stateDirectory,
    workspaceRootPath: workspaceDirectory,
    mode: "assist",
    runtime: "provider",
    /** 与既有 Provider 集成测试一致：显式关闭反馈进程，保持进程内确定性。 */
    useFeedbackProcess: false,
    providerRuntimeRegistry: registry,
    streamOutput: () => {},
    provider: {
      providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
      modelIdentifier: "fake-model",
      allowedModelIdentifiers: ["fake-model"],
      requiredCapabilities: ["streaming", "tool-calling"],
      baseUrl: endpoint,
      protectedCredentialReferenceId: "cred-1",
      requestTimeoutMilliseconds: 2_000,
    },
    statusPollIntervalMilliseconds: 10,
    ...(extras.sandboxExecutionBackend === undefined
      ? {}
      : { sandboxExecutionBackend: extras.sandboxExecutionBackend }),
    ...(extras.executionEnvironmentRegistrations === undefined
      ? {}
      : { executionEnvironmentRegistrations: extras.executionEnvironmentRegistrations }),
  });
  application.createSession({ sessionId: "session-1", mode: "assist" });
  runningApplications.push(application);
  return application;
}

async function runToTerminal(application: AstarrayApplicationFacade, prompt: string) {
  await application.submitTask({
    sessionId: "session-1",
    taskIdentifier: "task-1",
    prompt,
  });
  let result = await application.queryTask({
    sessionId: "session-1",
    taskIdentifier: "task-1",
  });
  const deadline = Date.now() + 60_000;
  while (
    !["done", "failed", "blocked", "cancelled"].includes(result.status) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 15));
    result = await application.queryTask({
      sessionId: "session-1",
      taskIdentifier: "task-1",
    });
  }
  return result;
}

/** EXEC-01-02：测试沙箱后端（只验证"链路可达 + 输出受扫描"，不声称隔离成立）。 */
function buildEchoSandboxBackend(outputText: string): SandboxExecutionBackend {
  const snapshots = new Map<string, SandboxExecutionSnapshot>();
  let sequence = 0;
  return {
    async probeCapability(): Promise<SandboxCapabilityProfile> {
      return {
        isAvailable: true,
        backendIdentifier: "harness-test-backend",
        isolationPrimitiveDescription: "测试后端（非真实隔离）",
        reasonUnavailable: null,
      };
    },
    async start(): Promise<SandboxStartOutcome> {
      sequence += 1;
      const backendExecutionHandle = "handle-" + String(sequence);
      snapshots.set(backendExecutionHandle, { status: "running", exitCode: null, failureReason: null });
      return { backendExecutionHandle, status: "running" };
    },
    async readStatus(backendExecutionHandle: string): Promise<SandboxExecutionSnapshot> {
      return snapshots.get(backendExecutionHandle) ?? { status: "failed", exitCode: null, failureReason: "未知句柄" };
    },
    async readOutputStream(): Promise<SandboxOutputStreamChunk> {
      return { text: outputText, nextCursorBytes: Buffer.byteLength(outputText, "utf8"), isTruncated: false };
    },
    async cancel(backendExecutionHandle: string): Promise<SandboxExecutionSnapshot> {
      const cancelled: SandboxExecutionSnapshot = { status: "cancelled", exitCode: null, failureReason: "调用方取消" };
      snapshots.set(backendExecutionHandle, cancelled);
      return cancelled;
    },
  };
}

function toolMessagesOf(request: { rawBody: string }): Array<{ role?: string; content?: unknown }> {
  const parsed = JSON.parse(request.rawBody) as {
    messages?: Array<{ role?: string; content?: unknown }>;
  };
  return (parsed.messages ?? []).filter((message) => message.role === "tool");
}

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "harness-provider-state-"));
  workspaceDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "harness-provider-work-"));
  completionAttemptSequence = 0;
});

afterEach(async () => {
  for (const application of runningApplications.splice(0)) {
    await application.shutdown().catch(() => undefined);
  }
  for (const server of runningServers.splice(0)) {
    await server.close();
  }
  await fs.rm(workspaceDirectory, { recursive: true, force: true, maxRetries: 5 });
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 5 });
});

describe("HARNESS-PROVIDER-01：Core 作为 harness 的黄金场景", () => {
  it("① 纯文本直答 + 版本化完成事件 ⇒ done", async () => {
    const server = await startServer([
      { kind: "text", text: "已按你的要求完成。\n" + completionMarkerLine() },
    ]);
    const application = await createApplication(server.endpoint);
    const result = await runToTerminal(application, "确认收到即可");

    expect(result.status).toBe("done");
    expect(server.requests.length).toBeGreaterThanOrEqual(1);
    expect(server.requests[0]?.rawBody).toContain("确认收到即可");
  });

  it("② 一次工具调用：真实读文件 → 观察回填给模型 → done（证明观察真的进了下一轮）", async () => {
    await writeFixture("harness-a.txt", FIXTURE_CONTENT_A);
    const server = await startServer([
      {
        kind: "tool-call",
        toolName: "readFile",
        argumentsJson: JSON.stringify({ filePath: "harness-a.txt" }),
      },
      { kind: "text", text: "文件内容已确认。\n" + completionMarkerLine() },
    ]);
    const application = await createApplication(server.endpoint);
    const result = await runToTerminal(application, "读取 harness-a.txt 并汇报");

    expect(result.status).toBe("done");
    expect(server.requests.length).toBeGreaterThanOrEqual(2);
    const toolMessages = toolMessagesOf(server.requests[1] as { rawBody: string });
    expect(toolMessages).toHaveLength(1);
    expect(String(toolMessages[0]?.content)).toContain(FIXTURE_CONTENT_A);
  });

  it("③ 多轮工具调用：两轮不同文件 ⇒ 两次都真实执行并回填", async () => {
    await writeFixture("harness-a.txt", FIXTURE_CONTENT_A);
    await writeFixture("harness-b.txt", FIXTURE_CONTENT_B);
    const server = await startServer([
      {
        kind: "tool-call",
        toolName: "readFile",
        argumentsJson: JSON.stringify({ filePath: "harness-a.txt" }),
        toolCallId: "tc-a",
      },
      {
        kind: "tool-call",
        toolName: "readFile",
        argumentsJson: JSON.stringify({ filePath: "harness-b.txt" }),
        toolCallId: "tc-b",
      },
      { kind: "text", text: "两份文件都已确认。\n" + completionMarkerLine() },
    ]);
    const application = await createApplication(server.endpoint);
    const result = await runToTerminal(application, "依次读取 A 与 B");

    expect(result.status).toBe("done");
    expect(server.requests.length).toBeGreaterThanOrEqual(3);
    const thirdRequest = server.requests[2] as { rawBody: string };
    expect(thirdRequest.rawBody).toContain(FIXTURE_CONTENT_A);
    expect(thirdRequest.rawBody).toContain(FIXTURE_CONTENT_B);
  });

  it("④ 工具参数非法（不是合法 JSON）⇒ 错误回填、进程不崩，缺完成事件 ⇒ 非 done", async () => {
    const server = await startServer([
      { kind: "tool-call", toolName: "readFile", argumentsJson: "{not-json" },
      { kind: "text", text: "看起来失败了。" },
    ]);
    const application = await createApplication(server.endpoint);
    const result = await runToTerminal(application, "用坏参数调用工具");

    /** 不谎报成功：没有完成控制事件就不是 done。 */
    expect(result.status).not.toBe("done");
    expect(server.requests.length).toBeGreaterThanOrEqual(2);
    const toolMessages = toolMessagesOf(server.requests[1] as { rawBody: string });
    expect(toolMessages).toHaveLength(1);
    expect(String(toolMessages[0]?.content).length).toBeGreaterThan(0);
  });

  it("⑤ Provider 返回 HTTP 500 ⇒ 不谎报完成（失败方向为 fail-closed）", async () => {
    const server = await startServer([{ kind: "http-error", status: 500 }]);
    const application = await createApplication(server.endpoint);
    const result = await runToTerminal(application, "触发上游错误");

    expect(result.status).not.toBe("done");
    expect(server.requests.length).toBeGreaterThanOrEqual(1);
  });

  it("⑥ 文本里只有“我完成了”而没有版本化完成事件 ⇒ 不得宣布成功", async () => {
    const server = await startServer([{ kind: "text", text: "我完成了任务。" }]);
    const application = await createApplication(server.endpoint);
    const result = await runToTerminal(application, "无完成事件探针");

    expect(result.status).not.toBe("done");
  });

  it("⑦ SSE 按字节分片返回工具调用 ⇒ 解析器跨 chunk 组装后照常执行", async () => {
    await writeFixture("harness-frag.txt", FIXTURE_CONTENT_A);
    const frame = sseToolCallDelta({
      toolName: "readFile",
      argumentsJson: JSON.stringify({ filePath: "harness-frag.txt" }),
      toolCallId: "tc-frag",
    });
    /** 切成 7 字符一片：真实网络里 SSE 帧几乎不会一次到齐。 */
    const chunks: string[] = [];
    for (let offset = 0; offset < frame.length; offset += 7) {
      chunks.push(frame.slice(offset, offset + 7));
    }
    const server = await startServer([
      { kind: "chunked-raw", chunks },
      { kind: "text", text: "分片也读到了。\n" + completionMarkerLine() },
    ]);
    const application = await createApplication(server.endpoint);
    const result = await runToTerminal(application, "分片返回工具调用");

    expect(result.status).toBe("done");
    const toolMessages = toolMessagesOf(server.requests[1] as { rawBody: string });
    expect(toolMessages).toHaveLength(1);
    expect(String(toolMessages[0]?.content)).toContain(FIXTURE_CONTENT_A);
  });

  it("⑧ 同一响应里文本 + 工具调用混排 ⇒ 工具仍被执行、观察回填", async () => {
    await writeFixture("harness-mixed.txt", FIXTURE_CONTENT_B);
    const mixedBody =
      sseTextDelta("我先读取文件，再汇报。") +
      sseToolCallDelta({
        toolName: "readFile",
        argumentsJson: JSON.stringify({ filePath: "harness-mixed.txt" }),
        toolCallId: "tc-mixed",
      });
    const server = await startServer([
      { kind: "raw", sseBody: mixedBody },
      { kind: "text", text: "已读取。\n" + completionMarkerLine() },
    ]);
    const application = await createApplication(server.endpoint);
    const result = await runToTerminal(application, "混排响应");

    expect(result.status).toBe("done");
    const toolMessages = toolMessagesOf(server.requests[1] as { rawBody: string });
    expect(toolMessages).toHaveLength(1);
    expect(String(toolMessages[0]?.content)).toContain(FIXTURE_CONTENT_B);
  });

  it("⑨ 上游不应答（断流/超时）⇒ 有界失败、非 done、进程不崩", async () => {
    const server = await startServer([{ kind: "hang" }]);
    const application = await createApplication(server.endpoint);
    const startedAt = Date.now();
    const result = await runToTerminal(application, "触发上游挂起");
    const elapsed = Date.now() - startedAt;

    expect(result.status).not.toBe("done");
    expect(elapsed).toBeLessThan(45_000);
    expect(server.requests.length).toBeGreaterThanOrEqual(1);
  });
});

describe("EXEC-01-03 × HARNESS：脚本化 Provider 全链路（读→执行→观察→完成）", () => {
  it("⑩ 模型发起 processExecution start ⇒ 真实执行控制器启动 → 有界输出回填 → 完成门禁", async () => {
    const environmentRegistration = {
      environmentIdentifier: "harness-env",
      toolchainVersion: "test-1",
      executableIdentifiers: { node: "node" },
      allowedInputProjectRelativePrefixes: ["docs/"],
      allowedOutputProjectRelativePrefixes: ["out/"],
      resourcePolicy: {
        maximumCpuMilliseconds: 10_000,
        maximumMemoryBytes: 128 * 1024 * 1024,
        maximumProcessCount: 4,
        maximumDiskBytes: 16 * 1024 * 1024,
      },
      isNetworkAllowed: false,
    };
    const executionArguments = JSON.stringify({
      action: "start",
      environmentIdentifier: "harness-env",
      executableIdentifier: "node",
      arguments: ["-e", "console.log('TESTS-PASS')"],
      workingDirectory: "docs",
      idempotencyKey: "harness-exec-1",
    });
    const server = await startServer([
      {
        kind: "tool-call",
        toolName: "processExecution",
        argumentsJson: executionArguments,
        toolCallId: "tc-exec",
      },
      { kind: "text", text: "测试已运行。\n" + completionMarkerLine() },
    ]);
    const application = await createApplication(server.endpoint, {
      sandboxExecutionBackend: buildEchoSandboxBackend("TESTS-PASS"),
      executionEnvironmentRegistrations: [environmentRegistration],
    });
    /** 受控执行工具的授权：会话级 + 参数级精确授权（与既有 EXEC 用例同一方式）。 */
    await application.grantSessionAuthorization(
      "processExecution",
      executionArguments,
      Math.floor(Date.now() / 1000) + 60,
    );
    await application.grantScopeAuthorizationForToolCall({
      toolName: "processExecution",
      argumentsJson: executionArguments,
    });

    const result = await runToTerminal(application, "跑一次测试并汇报输出");

    expect(result.status).toBe("done");
    const toolMessages = toolMessagesOf(server.requests[1] as { rawBody: string });
    expect(toolMessages).toHaveLength(1);
    /** 观察回填的是真实执行回执（执行真的启动了），而不是模型自述。 */
    const observationText = String(toolMessages[0]?.content);
    expect(observationText).toContain("executionId");
    const executionId = (JSON.parse(observationText) as { executionId: string }).executionId;
    expect(executionId.length).toBeGreaterThan(0);
    /**
     * 读取输出用**公共 SDK 读取入口**会因"执行归属给 worker Agent、门面主体是 main Agent"被拒
     * （这是有意的所有权边界，不是缺陷）。输出读取路径已由
     * `exec01-04-sdk-execution-surface.test.ts` 在**同主体**场景下单独覆盖（含扫描策略）；
     * 本用例只证明"模型发起 → 真实控制器启动 → 回执回填 → 完成门禁"这一段。
     */
    await expect(
      application.readProcessExecutionOutput({
        sessionId: "session-1",
        executionId,
        stream: "stdout",
        fromCursorBytes: 0,
      }),
    ).rejects.toMatchObject({ errorCode: "execution-not-authorized" });
  });

  it("⑪ 模型在工具循环内**自适应**发起 readOutput ⇒ 真实输出回填 ⇒ 完成门禁", async () => {
    /**
     * 此前缺的能力：假 Provider 只能按脚本线性返回，无法"看上一步观察再决定"，
     * 因此无法验证模型在工具循环内自适应发起 `readOutput`。本轮加入**动态步骤**。
     */
    const executionArguments = JSON.stringify({
      action: "start",
      environmentIdentifier: "harness-env",
      executableIdentifier: "node",
      arguments: ["-e", "console.log('ADAPTIVE-READ-PASS')"],
      workingDirectory: "docs",
      idempotencyKey: "harness-exec-adaptive",
    });
    const server = await startServer([
      {
        kind: "tool-call",
        toolName: "processExecution",
        argumentsJson: executionArguments,
        toolCallId: "tc-exec-adaptive",
      },
      (request) => {
        const toolMessages = toolMessagesOf(request);
        const observation = String(toolMessages[toolMessages.length - 1]?.content ?? "");
        const executionId = (JSON.parse(observation) as { executionId: string }).executionId;
        return {
          kind: "tool-call",
          toolName: "processExecution",
          argumentsJson: JSON.stringify({
            action: "readOutput",
            executionId,
            stream: "stdout",
            fromCursorBytes: 0,
          }),
          toolCallId: "tc-read-adaptive",
        };
      },
      { kind: "text", text: "已读取输出。\n" + completionMarkerLine() },
    ]);
    const application = await createApplication(server.endpoint, {
      sandboxExecutionBackend: buildEchoSandboxBackend("ADAPTIVE-READ-PASS"),
      executionEnvironmentRegistrations: [
        {
          environmentIdentifier: "harness-env",
          toolchainVersion: "test-1",
          executableIdentifiers: { node: "node" },
          allowedInputProjectRelativePrefixes: ["docs/"],
          allowedOutputProjectRelativePrefixes: ["out/"],
          resourcePolicy: {
            maximumCpuMilliseconds: 10_000,
            maximumMemoryBytes: 128 * 1024 * 1024,
            maximumProcessCount: 4,
            maximumDiskBytes: 16 * 1024 * 1024,
          },
          isNetworkAllowed: false,
        },
      ],
    });
    await application.grantSessionAuthorization(
      "processExecution",
      executionArguments,
      Math.floor(Date.now() / 1000) + 60,
    );
    await application.grantScopeAuthorizationForToolCall({
      toolName: "processExecution",
      argumentsJson: executionArguments,
    });

    const result = await runToTerminal(application, "运行测试并读取真实输出");
    expect(result.status).toBe("done");
    /** 第二次请求：执行回执；第三次请求：**readOutput 的真实输出**已回填。 */
    const readObservation = toolMessagesOf(server.requests[2] as { rawBody: string });
    const lastObservation = String(readObservation[readObservation.length - 1]?.content ?? "");
    expect(lastObservation).toContain("ADAPTIVE-READ-PASS");
  });
});
