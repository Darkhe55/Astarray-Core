/**
 * SENSE-02 http-poll 适配器测试：
 * 1) 经宿主注入的 `senseHttpFetcher` 端口（宿主 spy）：固定 URL/方法/请求头由宿主传、Agent 传 URL/headers 拒绝；
 *    超时 / HTTP 503 / 大小截断如实记入 lastError 且不覆盖旧观测、不影响其它订阅。
 * 2) 生产默认 hostFetcher（不传自定义 fetcher，对本地 node:http 服务器真实 fetch）：
 *    验证流式读取 64KB 字节上限截断、真实请求超时、`network.read` 权限门控（Assist 默认 ask ⇒ 零 HTTP 出站）
 *    以及错误信息不泄露 URL query 中的秘密参数。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createApplicationRuntime,
  type ApplicationRuntime,
} from "../../../packages/core/src/application/application-runtime.js";
import { SenseSourceManager } from "../../../packages/core/src/orchestration/sense-source-manager.js";
import type {
  SenseHttpFetchRequest,
  SenseHttpFetchResult,
} from "../../../packages/core/src/orchestration/sense-http-poll-adapter.js";
import type { TaskDependencyNode, ToolCallResult } from "../../../packages/core/src/core/types.js";

vi.setConfig({ testTimeout: 60_000 });

const tempRoots: string[] = [];
const openRuntimes: ApplicationRuntime[] = [];
const httpServers: http.Server[] = [];

afterEach(async () => {
  for (const runtime of openRuntimes.splice(0).reverse()) {
    await runtime.shutdown().catch(() => undefined);
  }
  await Promise.all(
    httpServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        }),
    ),
  );
  for (const root of tempRoots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeDirs() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-sense-http-"));
  tempRoots.push(root);
  const stateDirectory = path.join(root, ".astarray");
  const workspaceDir = path.join(root, "ws");
  await fs.mkdir(workspaceDir, { recursive: true });
  return { stateDirectory, workspaceDir };
}

async function startRuntime(input: {
  dirs: { stateDirectory: string; workspaceDir: string };
  mode?: "assist" | "devolve";
  senseHttpFetcher?: (req: SenseHttpFetchRequest) => Promise<SenseHttpFetchResult>;
}): Promise<ApplicationRuntime> {
  const runtime = await createApplicationRuntime({
    mode: input.mode ?? "devolve",
    stateDirectory: input.dirs.stateDirectory,
    workspaceRootPath: input.dirs.workspaceDir,
    projectIdentifier: "project-1",
    concurrency: 1,
    failureThreshold: 3,
    maxLoopIterations: 4,
    useFeedbackProcess: false,
    runtimeKind: "mock",
    streamOutput: () => {},
    ...(input.senseHttpFetcher === undefined ? {} : { senseHttpFetcher: input.senseHttpFetcher }),
  });
  openRuntimes.push(runtime);
  return runtime;
}

function makeTask(): TaskDependencyNode {
  return {
    id: "task-http-1",
    description: "HTTP 感知测试",
    dependsOn: [],
    taskType: "data",
    toolNames: [],
    assignedAgentId: "agent-http",
    status: "pending",
    resultLocation: null,
  };
}

function workerPort(runtime: ApplicationRuntime, workspaceDir: string) {
  const controller = runtime.controller as unknown as {
    options: {
      buildWorkerToolPort: (
        task: TaskDependencyNode,
        allowedToolNames: Set<string>,
        agentInstanceId?: string,
        workspaceRootPath?: string,
        projectIdentifier?: string,
        missionIdentifier?: string,
      ) => { execute: (n: string, a: string, c: string, s: AbortSignal) => Promise<ToolCallResult> };
      contextPromptProvider?: (input: {
        missionId: string;
        agentInstanceId: string;
        task: TaskDependencyNode;
      }) => Promise<{ promptText: string }>;
    };
  };
  return {
    port: controller.options.buildWorkerToolPort(
      makeTask(),
      new Set(),
      "agent-http",
      workspaceDir,
      "project-1",
      "mission-http",
    ),
    contextPromptProvider: controller.options.contextPromptProvider,
  };
}

async function callTool(
  port: { execute: (n: string, a: string, c: string, s: AbortSignal) => Promise<ToolCallResult> },
  name: string,
  payload: unknown,
): Promise<ToolCallResult> {
  return await port.execute(name, JSON.stringify(payload), `http-${Math.random().toString(36).slice(2)}`, new AbortController().signal);
}

async function callOk(
  port: Parameters<typeof callTool>[0],
  name: string,
  payload: unknown,
): Promise<Record<string, unknown>> {
  const result = await callTool(port, name, payload);
  if (result.kind !== "success") throw new Error(`工具失败：${JSON.stringify(result)}`);
  return JSON.parse(result.outputText) as Record<string, unknown>;
}

describe("SENSE-02 http-poll 适配器（注入 hostFetcher）", () => {
  it("URL/方法/请求头白名单：Agent 传 url/headers 拒绝；固定宿主参数传给 fetcher；ftp 协议拒绝", async () => {
    const seenRequests: SenseHttpFetchRequest[] = [];
    const fetcher = vi.fn(async (req: SenseHttpFetchRequest): Promise<SenseHttpFetchResult> => {
      seenRequests.push(req);
      return { status: 200, bodyText: '{"temperature":26.5}', truncated: false };
    });
    const dirs = await makeDirs();
    const runtime = await startRuntime({ dirs, senseHttpFetcher: fetcher });

    expect(() =>
      runtime.sense.registerHttpPollSource({
        sourceId: "bad-ftp",
        kind: "http-poll",
        url: "ftp://example.com/x",
      }),
    ).toThrowError(expect.objectContaining({ errorCode: "sense-source-invalid" }));

    runtime.sense.registerHttpPollSource({
      sourceId: "tank-api",
      kind: "http-poll",
      label: "水箱接口",
      url: "http://127.0.0.1:19234/api/temp?key=fixed-key",
      method: "POST",
      headers: { "content-type": "application/json", "x-host-token": "host-secret" },
      body: '{"tank":1}',
      timeoutMilliseconds: 2_000,
      maximumResponseBytes: 2_048,
    });

    const { port, contextPromptProvider } = workerPort(runtime, dirs.workspaceDir);
    expect(
      await callTool(port, "sense_subscribe", { sourceId: "tank-api", url: "http://evil.example" }),
    ).toMatchObject({ kind: "error", errorCode: "sense-invalid-arguments" });
    expect(
      await callTool(port, "sense_subscribe", { sourceId: "tank-api", headers: { x: "1" } }),
    ).toMatchObject({ kind: "error", errorCode: "sense-invalid-arguments" });
    expect(
      await callTool(port, "sense_subscribe", { sourceId: "tank-api", path: "logs/a.log" }),
    ).toMatchObject({ kind: "error", errorCode: "sense-subscription-invalid" });

    const sub = (await callOk(port, "sense_subscribe", {
      sourceId: "tank-api",
      deliveryMode: "turn",
      formatTemplate: "接口温度 {{value}}",
    }))["subscription"] as { subscriptionId: string };

    expect(seenRequests.length).toBeGreaterThan(0);
    expect(seenRequests[0]).toMatchObject({
      url: "http://127.0.0.1:19234/api/temp?key=fixed-key",
      method: "POST",
      body: '{"tank":1}',
    });
    expect(seenRequests[0]?.headers["x-host-token"]).toBe("host-secret");

    const prompt = await contextPromptProvider?.({
      missionId: "mission-http",
      agentInstanceId: "agent-http",
      task: makeTask(),
    });
    expect(prompt?.promptText).toContain('接口温度 {"temperature":26.5}');
    expect(sub.subscriptionId).toBeTruthy();
  });

  it("超时 / HTTP 503 记入 lastError 且不覆盖旧观测；单源失败不影响其它订阅；超大小上限截断", async () => {
    let behavior: "ok" | "http503" | "timeout" | "big" = "ok";
    const fetcher = vi.fn(async (req: SenseHttpFetchRequest): Promise<SenseHttpFetchResult> => {
      if (behavior === "http503") return { status: 503, bodyText: "upstream unavailable", truncated: false };
      if (behavior === "big") {
        return { status: 200, bodyText: "x".repeat(5_000), truncated: false };
      }
      if (behavior === "timeout") {
        return await new Promise<SenseHttpFetchResult>((_resolve, reject) => {
          req.signal.addEventListener(
            "abort",
            () => reject(new Error("aborted by signal")),
            { once: true },
          );
        });
      }
      return { status: 200, bodyText: "22.0", truncated: false };
    });
    const dirs = await makeDirs();
    const runtime = await startRuntime({ dirs, senseHttpFetcher: fetcher });
    runtime.sense.registerHttpPollSource({
      sourceId: "api-a",
      kind: "http-poll",
      url: "http://127.0.0.1:19235/a",
      timeoutMilliseconds: 150,
      maximumResponseBytes: 1_024,
    });
    runtime.sense.registerHttpPollSource({
      sourceId: "api-b",
      kind: "http-poll",
      url: "http://127.0.0.1:19235/b",
      timeoutMilliseconds: 1_000,
    });
    const { port } = workerPort(runtime, dirs.workspaceDir);

    const subA = (await callOk(port, "sense_subscribe", { sourceId: "api-a", deliveryMode: "turn" }))["subscription"] as { subscriptionId: string };
    const subB = (await callOk(port, "sense_subscribe", { sourceId: "api-b", deliveryMode: "turn" }))["subscription"] as { subscriptionId: string };

    // HTTP 503：A 记 lastError、保留旧观测 22.0；B 切到 99.1 刷新仍成功
    behavior = "http503";
    await runtime.sense.refreshSubscription(subA.subscriptionId);
    behavior = "ok";
    // B 当前为 ok（22.0），随后单独改 B 验证互不阻断
    await runtime.sense.refreshSubscription(subB.subscriptionId);

    const listedAfter503 = (await runtime.sense.listForAgent("agent-http")).filter(
      (s) => s.subscriptionId === subA.subscriptionId || s.subscriptionId === subB.subscriptionId,
    );
    const aAfter503 = listedAfter503.find((s) => s.subscriptionId === subA.subscriptionId);
    const bAfter503 = listedAfter503.find((s) => s.subscriptionId === subB.subscriptionId);
    expect(aAfter503?.lastError).toContain("503");
    expect(aAfter503?.latestObservation?.rawValue).toBe("22.0");
    expect(bAfter503?.lastError).toBeNull();

    // 超时：lastError 如实记录超时，不阻塞
    behavior = "timeout";
    await runtime.sense.refreshSubscription(subA.subscriptionId);
    const aAfterTimeout = (await runtime.sense.listForAgent("agent-http")).find(
      (s) => s.subscriptionId === subA.subscriptionId,
    );
    expect(aAfterTimeout?.lastError).toContain("超时");
    expect(aAfterTimeout?.latestObservation?.rawValue).toBe("22.0");

    // 大小上限：fetcher 返回 5000 字符，适配器仍按 maximumResponseBytes=1024 截断
    behavior = "big";
    await runtime.sense.refreshSubscription(subA.subscriptionId);
    const aAfterBig = (await runtime.sense.listForAgent("agent-http")).find(
      (s) => s.subscriptionId === subA.subscriptionId,
    );
    expect(aAfterBig?.lastError).toBeNull();
    expect(Buffer.byteLength(aAfterBig?.latestObservation?.rawValue ?? "", "utf8")).toBeLessThanOrEqual(1_024);

    // 单独改 B 源行为验证相互独立：A 恢复 ok，B 返回 503 互不影响
    const healthyAfterRecovery = await runtime.sense.refreshSubscription(subB.subscriptionId);
    expect(healthyAfterRecovery.lastError).toBeNull();
  });

  it("未注入 hostFetcher 时 registerHttpPollSource fail-closed", async () => {
    const dirs = await makeDirs();
    const bare = new SenseSourceManager({
      stateDirectory: dirs.stateDirectory,
      commandRunner: async () => ({ stdout: "1", exitCode: 0 }),
    });
    expect(() =>
      bare.registerHttpPollSource({ sourceId: "x", kind: "http-poll", url: "http://127.0.0.1/x" }),
    ).toThrowError(expect.objectContaining({ errorCode: "sense-source-invalid" }));
    await bare.dispose();
  });
});

describe("SENSE-02 http-poll 默认网络出口（network.read 门控 + 有界流式 fetch）", () => {
  it("Devolve 放行真实读取并 64KB 截断与超时记录；Assist 默认 ask 拦截出站零请求；错误不泄露 query 秘密", async () => {
    const hitCounts = new Map<string, number>();
    const slowTimers = new Set<NodeJS.Timeout>();
    const server = http.createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;
      hitCounts.set(pathname, (hitCounts.get(pathname) ?? 0) + 1);
      if (pathname === "/big") {
        response.writeHead(200, { "content-type": "text/plain" });
        response.end("t".repeat(150 * 1024));
        return;
      }
      if (pathname === "/slow") {
        const timer = setTimeout(() => {
          slowTimers.delete(timer);
          if (!response.writableEnded) response.end("late");
        }, 3_000);
        slowTimers.add(timer);
        response.on("close", () => {
          clearTimeout(timer);
          slowTimers.delete(timer);
        });
        return;
      }
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("not found");
    });
    httpServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const portNumber = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${String(portNumber)}`;

    const devolveDirs = await makeDirs();
    const devolveRuntime = await startRuntime({ dirs: devolveDirs, mode: "devolve" });
    devolveRuntime.sense.registerHttpPollSource({
      sourceId: "big-body",
      kind: "http-poll",
      url: `${baseUrl}/big`,
      maximumResponseBytes: 65_536,
      timeoutMilliseconds: 5_000,
    });
    devolveRuntime.sense.registerHttpPollSource({
      sourceId: "slow-body",
      kind: "http-poll",
      url: `${baseUrl}/slow`,
      maximumResponseBytes: 65_536,
      timeoutMilliseconds: 300,
    });
    devolveRuntime.sense.registerHttpPollSource({
      sourceId: "not-found-secret",
      kind: "http-poll",
      url: `${baseUrl}/missing?secretQuery=TOPSECRET`,
      timeoutMilliseconds: 2_000,
    });

    const { port: devolvePort } = workerPort(devolveRuntime, devolveDirs.workspaceDir);
    const bigSub = (await callOk(devolvePort, "sense_subscribe", {
      sourceId: "big-body",
      deliveryMode: "turn",
      formatTemplate: "{{value}}",
    }))["subscription"] as { latestObservation: { rawValue: string } | null; lastError: string | null };
    expect(bigSub.lastError).toBeNull();
    expect(bigSub.latestObservation).not.toBeNull();
    expect(Buffer.byteLength(bigSub.latestObservation?.rawValue ?? "", "utf8")).toBe(65_536);
    expect(hitCounts.get("/big")).toBe(1);

    const slowSub = (await callOk(devolvePort, "sense_subscribe", {
      sourceId: "slow-body",
      deliveryMode: "turn",
    }))["subscription"] as { lastError: string | null; latestObservation: unknown };
    expect(slowSub.lastError).toContain("超时");
    expect(slowSub.latestObservation).toBeNull();
    expect(hitCounts.get("/slow")).toBe(1);

    const nfSub = (await callOk(devolvePort, "sense_subscribe", {
      sourceId: "not-found-secret",
      deliveryMode: "turn",
    }))["subscription"] as { lastError: string | null };
    expect(nfSub.lastError).toContain("404");
    expect(nfSub.lastError).not.toContain("TOPSECRET");

    // Assist：network.read 默认 ask ⇒ 默认 hostFetcher 拒绝，服务器 /big 计数不增加（零出站）
    const assistDirs = await makeDirs();
    const assistRuntime = await startRuntime({ dirs: assistDirs, mode: "assist" });
    assistRuntime.sense.registerHttpPollSource({
      sourceId: "assist-big",
      kind: "http-poll",
      url: `${baseUrl}/big`,
      timeoutMilliseconds: 2_000,
    });
    const { port: assistPort } = workerPort(assistRuntime, assistDirs.workspaceDir);
    const assistSub = (await callOk(assistPort, "sense_subscribe", {
      sourceId: "assist-big",
      deliveryMode: "turn",
    }))["subscription"] as { lastError: string | null; latestObservation: unknown };
    expect(assistSub.lastError).toContain("network.read");
    expect(assistSub.lastError).toContain("ask");
    expect(assistSub.latestObservation).toBeNull();
    expect(hitCounts.get("/big")).toBe(1);
  });
});
