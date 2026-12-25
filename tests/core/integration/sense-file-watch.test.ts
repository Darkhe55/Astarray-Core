/**
 * SENSE-02 file-watch 集成测试：
 * 白名单拒绝（越界/../交叉目录/绝对路径/敏感 .env）→ 变更摘要观测与随回合注入 → 事件去抖与速率上限 →
 * 文件后创建走 stat 兜底 → pause/close 停止监听 → 重建 runtime 后 watcher 恢复。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createApplicationRuntime,
  type ApplicationRuntime,
} from "../../../packages/core/src/application/application-runtime.js";
import type { TaskDependencyNode, ToolCallResult } from "../../../packages/core/src/core/types.js";
import { MonitoringMessageStore } from "../../../packages/core/src/tools/monitoring-delivery-store.js";

vi.setConfig({ testTimeout: 60_000 });

interface ControllerView {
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
    }) => Promise<{ promptText: string; injectedSenseSubscriptionIdentifiers?: string[] }>;
  };
}

const tempRoots: string[] = [];
const openRuntimes: ApplicationRuntime[] = [];

afterEach(async () => {
  for (const runtime of openRuntimes.splice(0).reverse()) {
    await runtime.shutdown().catch(() => undefined);
  }
  for (const root of tempRoots.splice(0)) {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(check: () => Promise<boolean>, timeoutMs = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await sleep(60);
  }
  return await check();
}

function makeTask(): TaskDependencyNode {
  return {
    id: "task-fw-1",
    description: "文件感知任务",
    dependsOn: [],
    taskType: "data",
    toolNames: [],
    assignedAgentId: "agent-fw",
    status: "pending",
    resultLocation: null,
  };
}

async function makeWorkspace() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-sense-fw-"));
  tempRoots.push(root);
  const stateDirectory = path.join(root, ".astarray");
  const workspaceDir = path.join(root, "workspace");
  await fs.mkdir(path.join(workspaceDir, "logs"), { recursive: true });
  return { root, stateDirectory, workspaceDir };
}

async function startRuntime(dirs: { stateDirectory: string; workspaceDir: string }): Promise<ApplicationRuntime> {
  const runtime = await createApplicationRuntime({
    mode: "devolve",
    stateDirectory: dirs.stateDirectory,
    workspaceRootPath: dirs.workspaceDir,
    projectIdentifier: "project-1",
    concurrency: 1,
    failureThreshold: 3,
    maxLoopIterations: 4,
    useFeedbackProcess: false,
    runtimeKind: "mock",
    streamOutput: () => {},
  });
  openRuntimes.push(runtime);
  return runtime;
}

function workerPort(runtime: ApplicationRuntime, workspaceDir: string, agentId = "agent-fw") {
  return (runtime.controller as unknown as ControllerView).options.buildWorkerToolPort(
    makeTask(),
    new Set(),
    agentId,
    workspaceDir,
    "project-1",
    "mission-fw",
  );
}

async function callTool(
  port: { execute: (n: string, a: string, c: string, s: AbortSignal) => Promise<ToolCallResult> },
  name: string,
  payload: unknown,
): Promise<ToolCallResult> {
  return await port.execute(name, JSON.stringify(payload), `fw-${Math.random().toString(36).slice(2)}`, new AbortController().signal);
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

describe("SENSE-02 file-watch 适配器", () => {
  it("白名单路径拒绝越界/非匹配目录/../绝对路径/敏感 .env，接受白名单内路径", async () => {
    const dirs = await makeWorkspace();
    const runtime = await startRuntime(dirs);
    runtime.sense.registerFileWatchSource({
      sourceId: "app-logs",
      kind: "file-watch",
      label: "应用日志",
      allowedPathPatterns: ["logs/*.log"],
      debounceMs: 60,
      minEmitIntervalMs: 200,
      fallbackPollIntervalMs: 400,
    });
    runtime.sense.registerFileWatchSource({
      sourceId: "env-watch",
      kind: "file-watch",
      allowedPathPatterns: [".env"],
    });
    await fs.writeFile(path.join(dirs.workspaceDir, ".env"), "API_KEY=super-secret-value\n", "utf8");
    const port = workerPort(runtime, dirs.workspaceDir);

    for (const badPath of [
      "../outside.log",
      "logs/../outside.log",
      "other/app.log",
      "logs/nested/deep.log",
      path.join(dirs.workspaceDir, "logs", "abs.log"),
    ]) {
      const result = await callTool(port, "sense_subscribe", { sourceId: "app-logs", path: badPath });
      expect(result, `路径应被拒绝：${badPath}`).toMatchObject({
        kind: "error",
        errorCode: "sense-subscription-invalid",
      });
    }

    expect(
      await callTool(port, "sense_subscribe", { sourceId: "app-logs", path: "logs/app.log", command: "x" }),
    ).toMatchObject({ kind: "error", errorCode: "sense-invalid-arguments" });

    // .env 即使命中宿主路径模式，也被敏感路径守卫拦下且内容绝不进入观测
    const envSub = await callTool(port, "sense_subscribe", { sourceId: "env-watch", path: ".env" });
    expect(envSub).toMatchObject({ kind: "error", errorCode: "sense-subscription-invalid" });

    // 白名单内但尚未存在的文件也可订阅（后续创建由事件/兜底捕获）
    const ok = await callOk(port, "sense_subscribe", { sourceId: "app-logs", path: "./logs/new-sensor.log" });
    const sub = ok["subscription"] as { sourceParams?: { path?: string }; lastError: string | null };
    expect(sub.sourceParams).toEqual({ path: "logs/new-sensor.log" });
    expect(sub.lastError).toBeNull();

    const listed = await callOk(port, "sense_list", {});
    expect((listed["availableSources"] as Array<{ kind: string }>)[0]?.kind).toBe("file-watch");
  });

  it("变更摘要观测随回合注入；事件去抖与速率上限在写入风暴下合并推送且存储不膨胀", async () => {
    const dirs = await makeWorkspace();
    const logPath = path.join(dirs.workspaceDir, "logs", "storm.log");
    await fs.writeFile(logPath, "init\n", "utf8");
    const runtime = await startRuntime(dirs);
    runtime.sense.registerFileWatchSource({
      sourceId: "app-logs",
      kind: "file-watch",
      label: "日志",
      allowedPathPatterns: ["logs/*.log"],
      debounceMs: 80,
      minEmitIntervalMs: 300,
      fallbackPollIntervalMs: 500,
    });
    const port = workerPort(runtime, dirs.workspaceDir);

    const bubbleSub = (await callOk(port, "sense_subscribe", {
      sourceId: "app-logs",
      path: "logs/storm.log",
      deliveryMode: "bubble",
      conditionMode: "on-change",
      intervalSeconds: 600,
      formatTemplate: "日志摘要 {{value}}",
    }))["subscription"] as { subscriptionId: string };

    const turnSub = (await callOk(port, "sense_subscribe", {
      sourceId: "app-logs",
      path: "logs/storm.log",
      deliveryMode: "turn",
      intervalSeconds: 600,
      formatTemplate: "随回合日志 {{value}}",
    }))["subscription"] as { subscriptionId: string };

    const store = new MonitoringMessageStore({ stateDirectory: dirs.stateDirectory });
    const bubbleCount = async () =>
      (await store.listForProject("project-1")).filter((m) =>
        m.messageIdentifier.startsWith(`sense-bubble:${bubbleSub.subscriptionId}:`),
      ).length;
    const baselineBubbles = await bubbleCount();
    const baselineObs = (await runtime.sense.listForAgent("agent-fw")).find(
      (s) => s.subscriptionId === bubbleSub.subscriptionId,
    )?.observationSequence;

    // 快速连续写 10 次（全部落在 ~50ms 内）
    for (let i = 0; i < 10; i += 1) {
      await fs.writeFile(logPath, `burst-line-${String(i)}-payload\n`, "utf8");
    }
    await sleep(1_100);

    const addedBubbles = (await bubbleCount()) - baselineBubbles;
    expect(addedBubbles).toBeGreaterThanOrEqual(1);
    /** 去抖 + minEmitInterval 速率上限：10 次写入绝不超过 3 次推送 */
    expect(addedBubbles).toBeLessThanOrEqual(3);

    const after = (await runtime.sense.listForAgent("agent-fw")).find(
      (s) => s.subscriptionId === bubbleSub.subscriptionId,
    );
    expect(after?.lastError).toBeNull();
    const summary = JSON.parse(after?.latestObservation?.rawValue ?? "{}") as {
      path: string;
      sizeBytes: number;
      mtimeMs: number;
    };
    expect(summary.path).toBe("logs/storm.log");
    const finalStat = await fs.stat(logPath);
    expect(summary.sizeBytes).toBe(finalStat.size);
    expect(summary.mtimeMs).toBeGreaterThan(0);
    /** 观测存储只更新单条订阅的 latestObservation，不按事件追加数组 */
    const persisted = JSON.parse(
      await fs.readFile(path.join(dirs.stateDirectory, "sense-subscriptions.json"), "utf8"),
    ) as { subscriptions: unknown[] };
    expect(persisted.subscriptions).toHaveLength(2);
    expect(baselineObs).toBeDefined();

    // 随回合感知块包含变更摘要 JSON、文件 mtime 时间戳与新鲜度标记
    const contextPromptProvider = (runtime.controller as unknown as ControllerView).options.contextPromptProvider;
    if (contextPromptProvider === undefined) throw new Error("缺少 contextPromptProvider");
    const turnPrompt = await contextPromptProvider({
      missionId: "mission-fw",
      agentInstanceId: "agent-fw",
      task: makeTask(),
    });
    expect(turnPrompt.injectedSenseSubscriptionIdentifiers).toContain(turnSub.subscriptionId);
    expect(turnPrompt.promptText).toContain("随回合日志");
    expect(turnPrompt.promptText).toContain("logs/storm.log");
  });

  it("stat 兜底捕获后创建文件；pause 停止监听推送；close 后不再观测；重启恢复 watcher", async () => {
    const dirs = await makeWorkspace();
    const latePath = path.join(dirs.workspaceDir, "logs", "late.log");
    const runtime1 = await startRuntime(dirs);
    const sourceDef = {
      sourceId: "late-logs",
      kind: "file-watch" as const,
      label: "晚建文件",
      allowedPathPatterns: ["logs/late.log"],
      debounceMs: 60,
      minEmitIntervalMs: 150,
      fallbackPollIntervalMs: 250,
    };
    runtime1.sense.registerFileWatchSource(sourceDef);
    const port1 = workerPort(runtime1, dirs.workspaceDir);

    const sub = (await callOk(port1, "sense_subscribe", {
      sourceId: "late-logs",
      path: "logs/late.log",
      deliveryMode: "bubble",
      conditionMode: "on-change",
      intervalSeconds: 600,
    }))["subscription"] as { subscriptionId: string };

    const store = new MonitoringMessageStore({ stateDirectory: dirs.stateDirectory });
    const count = async () =>
      (await store.listForProject("project-1")).filter((m) =>
        m.messageIdentifier.startsWith(`sense-bubble:${sub.subscriptionId}:`),
      ).length;
    const baseline = await count();

    // 订阅后才创建文件（fs.watch 在不存在路径上会失败 ⇒ stat 兜底必须捕获）
    await fs.writeFile(latePath, "0123456789", "utf8");
    const detected = await waitUntil(async () => {
      const current = (await runtime1.sense.listForAgent("agent-fw")).find((s) => s.subscriptionId === sub.subscriptionId);
      const summary = current?.latestObservation === null || current === undefined
        ? null
        : (JSON.parse(current.latestObservation.rawValue) as { sizeBytes: number });
      return summary?.sizeBytes === 10 && (await count()) > baseline;
    });
    expect(detected).toBe(true);

    // pause 后写文件：气泡数不增加
    await callOk(port1, "sense_adjust", { subscriptionId: sub.subscriptionId, action: "pause" });
    const pausedCount = await count();
    await fs.writeFile(latePath, "paused-payload-longer", "utf8");
    await sleep(700);
    expect(await count()).toBe(pausedCount);

    // 关闭后再写文件：无新气泡且订阅已移除
    await callOk(port1, "sense_close", { subscriptionId: sub.subscriptionId });
    await fs.writeFile(latePath, "closed-payload-longer-xx", "utf8");
    await sleep(600);
    expect(await count()).toBe(pausedCount);
    expect(await runtime1.sense.listForAgent("agent-fw")).toEqual([]);

    // 另建一条订阅并在重启（重建 runtime）后由 restorePersistedSubscriptions 恢复事件监听
    const survivor = (await callOk(port1, "sense_subscribe", {
      sourceId: "late-logs",
      path: "logs/late.log",
      deliveryMode: "bubble",
      conditionMode: "on-change",
      intervalSeconds: 600,
    }))["subscription"] as { subscriptionId: string };
    const beforeRestart = await (async () =>
      (await store.listForProject("project-1")).filter((m) =>
        m.messageIdentifier.startsWith(`sense-bubble:${survivor.subscriptionId}:`),
      ).length)();
    await runtime1.shutdown();

    const runtime2 = await startRuntime(dirs);
    runtime2.sense.registerFileWatchSource(sourceDef);
    await runtime2.sense.restorePersistedSubscriptions();
    await fs.writeFile(latePath, "after-restart-payload-content", "utf8");
    const restoredPushed = await waitUntil(async () => {
      const messages = await store.listForProject("project-1");
      return messages.filter((m) =>
        m.messageIdentifier.startsWith(`sense-bubble:${survivor.subscriptionId}:`),
      ).length > beforeRestart;
    }, 5_000);
    expect(restoredPushed).toBe(true);
  });

  it("contentMode=content 经读侧 DLP 端口读取：干净文本可观测，含密钥内容被拒且密钥不落盘", async () => {
    const dirs = await makeWorkspace();
    const notePath = path.join(dirs.workspaceDir, "notes.txt");
    await fs.writeFile(notePath, "水温 26°C 正常", "utf8");
    const runtime = await startRuntime(dirs);
    runtime.sense.registerFileWatchSource({
      sourceId: "note-watch",
      kind: "file-watch",
      label: "备注文件",
      allowedPathPatterns: ["notes.txt"],
      contentMode: "content",
    });
    const port = workerPort(runtime, dirs.workspaceDir);
    const sub = (await callOk(port, "sense_subscribe", {
      sourceId: "note-watch",
      path: "notes.txt",
      deliveryMode: "turn",
      intervalSeconds: 600,
    }))["subscription"] as { subscriptionId: string; lastError: string | null };
    expect(sub.lastError).toBeNull();
    const cleanSub = (await runtime.sense.listForAgent("agent-fw"))[0];
    const cleanSummary = JSON.parse(cleanSub?.latestObservation?.rawValue ?? "{}") as { content?: string };
    expect(cleanSummary.content).toContain("水温 26°C 正常");

    // 写入 GitHub token 样本：DLP 四态扫描判非 clean ⇒ 读取失败，旧干净观测保留，密钥不进存储与 lastError
    const secretToken = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    await fs.writeFile(notePath, `token = ${secretToken}\n`, "utf8");
    await runtime.sense.refreshSubscription(sub.subscriptionId);
    const afterSecret = (await runtime.sense.listForAgent("agent-fw"))[0];
    expect(afterSecret?.lastError).not.toBeNull();
    expect(afterSecret?.lastError).not.toContain("ghp_");
    expect(afterSecret?.latestObservation?.rawValue).toBe(cleanSub?.latestObservation?.rawValue);
    const persistedRaw = await fs.readFile(
      path.join(dirs.stateDirectory, "sense-subscriptions.json"),
      "utf8",
    );
    expect(persistedRaw).not.toContain(secretToken);
  });
});
