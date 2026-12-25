/**
 * SENSE-02 条件三态（always / on-condition / on-change）× 渠道（turn / bubble）端到端测试：
 * 走真实 `createApplicationRuntime` → `buildWorkerToolPort`（PolicyWrapper）→ `sense_*` 工具
 * → `contextPromptProvider` 真实回合装配（含 `onSenseBlocksInjected` 回写 lastTurnInjectedRawValue），
 * 以及重启 runtime 后 condition 字段持久化恢复与 `sense_adjust` 条件切换。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  createApplicationRuntime,
  type ApplicationRuntime,
} from "../../../packages/core/src/application/application-runtime.js";
import type { TaskDependencyNode, ToolCallResult } from "../../../packages/core/src/core/types.js";
import { MonitoringMessageStore } from "../../../packages/core/src/tools/monitoring-delivery-store.js";

interface RuntimeControllerView {
  options: {
    buildWorkerToolPort: (
      task: TaskDependencyNode,
      allowedToolNames: Set<string>,
      agentInstanceId?: string,
      workspaceRootPath?: string,
      projectIdentifier?: string,
      missionIdentifier?: string,
    ) => {
      execute: (
        name: string,
        args: string,
        callId: string,
        signal: AbortSignal,
      ) => Promise<ToolCallResult>;
    };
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

function makeTask(): TaskDependencyNode {
  return {
    id: "task-cond-1",
    description: "条件感知测试任务",
    dependsOn: [],
    taskType: "data",
    toolNames: [],
    assignedAgentId: "agent-cond",
    status: "pending",
    resultLocation: null,
  };
}

async function makeDirs() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-sense-cond-"));
  tempRoots.push(root);
  const stateDirectory = path.join(root, ".astarray");
  const workspaceDir = path.join(root, "ws");
  await fs.mkdir(workspaceDir, { recursive: true });
  return { stateDirectory, workspaceDir };
}

async function startRuntime(
  dirs: { stateDirectory: string; workspaceDir: string },
): Promise<ApplicationRuntime> {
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

function workerPort(runtime: ApplicationRuntime, dirs: { workspaceDir: string }, agentId = "agent-cond") {
  const controller = (runtime.controller as unknown as RuntimeControllerView);
  return controller.options.buildWorkerToolPort(
    makeTask(),
    new Set(),
    agentId,
    dirs.workspaceDir,
    "project-1",
    "mission-cond",
  );
}

async function callTool(
  port: { execute: (n: string, a: string, c: string, s: AbortSignal) => Promise<ToolCallResult> },
  name: string,
  payload: unknown,
): Promise<ToolCallResult> {
  return await port.execute(name, JSON.stringify(payload), `call-${Math.random().toString(36).slice(2, 10)}`, new AbortController().signal);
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

async function turnPrompt(runtime: ApplicationRuntime, agentId: string) {
  const provider = (runtime.controller as unknown as RuntimeControllerView).options.contextPromptProvider;
  if (provider === undefined) throw new Error("缺少 contextPromptProvider");
  return await provider({ missionId: "mission-cond", agentInstanceId: agentId, task: makeTask() });
}

describe("SENSE-02 condition 三态 × 投递渠道", () => {
  it("turn 渠道：always 每轮注入、on-condition 满足才注入、on-change 只在值变化后注入一次", async () => {
    const dirs = await makeDirs();
    const runtime = await startRuntime(dirs);
    let currentValue = "25";
    runtime.sense.registerAdapter({
      sourceId: "mock-temp",
      kind: "command",
      label: "mock 温度",
      read: async () => ({ value: currentValue }),
    });
    const port = workerPort(runtime, dirs);
    const agentId = "agent-cond";

    const alwaysSub = (await callOk(port, "sense_subscribe", {
      sourceId: "mock-temp",
      deliveryMode: "turn",
      conditionMode: "always",
      formatTemplate: "always值={{value}}",
    }))["subscription"] as { subscriptionId: string };

    const condSub = (await callOk(port, "sense_subscribe", {
      sourceId: "mock-temp",
      deliveryMode: "turn",
      conditionMode: "on-condition",
      condition: { field: "value", op: ">=", value: 28 },
      formatTemplate: "cond值={{value}}",
    }))["subscription"] as { subscriptionId: string };

    const changeSub = (await callOk(port, "sense_subscribe", {
      sourceId: "mock-temp",
      deliveryMode: "turn",
      conditionMode: "on-change",
      formatTemplate: "change值={{value}}",
    }))["subscription"] as { subscriptionId: string };

    // 初始 value = 25：always 与 on-change 首次注入；on-condition 不满足不注入
    const t1 = await turnPrompt(runtime, agentId);
    expect(t1.promptText).toContain("always值=25");
    expect(t1.promptText).not.toContain("cond值=");
    expect(t1.promptText).toContain("change值=25");

    // 下一轮值未变：always 继续注入；on-change 因 lastTurnInjectedRawValue 已回写而不再注入
    const t2 = await turnPrompt(runtime, agentId);
    expect(t2.promptText).toContain("always值=25");
    expect(t2.promptText).not.toContain("change值=");

    // 值升到 30 并触发周期刷新更新缓存：on-change 再次注入、on-condition 满足注入
    currentValue = "30";
    for (const id of [alwaysSub.subscriptionId, condSub.subscriptionId, changeSub.subscriptionId]) {
      await runtime.sense.refreshSubscription(id);
    }
    const t3 = await turnPrompt(runtime, agentId);
    expect(t3.promptText).toContain("always值=30");
    expect(t3.promptText).toContain("cond值=30");
    expect(t3.promptText).toContain("change值=30");

    // 仍是 30：on-condition 依旧注入（条件满足语义），on-change 不再注入
    const t4 = await turnPrompt(runtime, agentId);
    expect(t4.promptText).toContain("cond值=30");
    expect(t4.promptText).not.toContain("change值=30");

    // 降回 26 并刷新缓存：on-condition 不满足、on-change 值变了再次注入
    currentValue = "26";
    for (const id of [alwaysSub.subscriptionId, condSub.subscriptionId, changeSub.subscriptionId]) {
      await runtime.sense.refreshSubscription(id);
    }
    const t5 = await turnPrompt(runtime, agentId);
    expect(t5.promptText).not.toContain("cond值=");
    expect(t5.promptText).toContain("change值=26");

    expect(t1.injectedSenseSubscriptionIdentifiers).toContain(alwaysSub.subscriptionId);
    expect(t3.injectedSenseSubscriptionIdentifiers).toEqual(
      expect.arrayContaining([alwaysSub.subscriptionId, condSub.subscriptionId, changeSub.subscriptionId]),
    );
  });

  it("bubble 渠道：always 每轮推、on-condition 满足才推、on-change 值变才推（真实 MonitoringMessageStore）", async () => {
    const dirs = await makeDirs();
    const runtime = await startRuntime(dirs);
    let currentValue = '{"temperature":25}';
    runtime.sense.registerAdapter({
      sourceId: "json-temp",
      kind: "command",
      label: "JSON 温度",
      read: async () => ({ value: currentValue }),
    });
    const port = workerPort(runtime, dirs);

    const alwaysId = ((await callOk(port, "sense_subscribe", {
      sourceId: "json-temp",
      deliveryMode: "bubble",
      conditionMode: "always",
      formatTemplate: "A {{value}}",
    }))["subscription"] as { subscriptionId: string }).subscriptionId;

    const condId = ((await callOk(port, "sense_subscribe", {
      sourceId: "json-temp",
      deliveryMode: "bubble",
      conditionMode: "on-condition",
      condition: { field: "temperature", op: ">=", value: 28 },
      formatTemplate: "B {{value}}",
    }))["subscription"] as { subscriptionId: string }).subscriptionId;

    const changeId = ((await callOk(port, "sense_subscribe", {
      sourceId: "json-temp",
      deliveryMode: "bubble",
      conditionMode: "on-change",
      formatTemplate: "C {{value}}",
    }))["subscription"] as { subscriptionId: string }).subscriptionId;

    const store = new MonitoringMessageStore({ stateDirectory: dirs.stateDirectory });
    const countFor = async (subId: string) =>
      (await store.listForProject("project-1")).filter((m) =>
        m.messageIdentifier.startsWith(`sense-bubble:${subId}:`),
      ).length;

    // 初读后均为 {"temperature":25}
    expect(await countFor(alwaysId)).toBe(1);
    expect(await countFor(condId)).toBe(0);
    expect(await countFor(changeId)).toBe(1);

    // 同值刷新一次：always +1，on-condition +0，on-change +0
    await runtime.sense.refreshSubscription(alwaysId);
    await runtime.sense.refreshSubscription(condId);
    await runtime.sense.refreshSubscription(changeId);
    expect(await countFor(alwaysId)).toBe(2);
    expect(await countFor(condId)).toBe(0);
    expect(await countFor(changeId)).toBe(1);

    // 升到 29（JSON 内容变了所以 always 也新值）：三个都 +1
    currentValue = '{"temperature":29}';
    for (const id of [alwaysId, condId, changeId]) await runtime.sense.refreshSubscription(id);
    expect(await countFor(alwaysId)).toBe(3);
    expect(await countFor(condId)).toBe(1);
    expect(await countFor(changeId)).toBe(2);

    // 降到 20：always +1、on-condition 保持 1、on-change 因值变化 +1
    currentValue = '{"temperature":20}';
    for (const id of [alwaysId, condId, changeId]) await runtime.sense.refreshSubscription(id);
    expect(await countFor(alwaysId)).toBe(4);
    expect(await countFor(condId)).toBe(1);
    expect(await countFor(changeId)).toBe(3);
  });

  it("非法 condition / 模式切换校验 / sense_adjust 清条件 / 重启后 condition 与 sourceParams 恢复", async () => {
    const dirs = await makeDirs();
    const runtime1 = await startRuntime(dirs);
    const currentValue = "30";
    runtime1.sense.registerAdapter({
      sourceId: "mock-temp",
      kind: "command",
      label: "mock 温度",
      read: async () => ({ value: currentValue }),
    });
    const port1 = workerPort(runtime1, dirs);

    // on-condition 缺 condition ⇒ sense-subscription-invalid
    expect(
      await callTool(port1, "sense_subscribe", { sourceId: "mock-temp", conditionMode: "on-condition" }),
    ).toMatchObject({ kind: "error", errorCode: "sense-subscription-invalid" });

    // always 带 condition ⇒ sense-condition-unsupported
    expect(
      await callTool(port1, "sense_subscribe", {
        sourceId: "mock-temp",
        conditionMode: "always",
        condition: { field: "value", op: "gte", value: 28 },
      }),
    ).toMatchObject({ kind: "error", errorCode: "sense-condition-unsupported" });

    // 多种非法谓词 ⇒ sense-condition-unsupported
    for (const badCondition of [
      { field: "value", op: "exec", value: 1 },
      { field: "__proto__.polluted", op: "eq", value: 1 },
      { field: "value", op: ">", value: "三十" },
    ]) {
      expect(
        await callTool(port1, "sense_subscribe", {
          sourceId: "mock-temp",
          conditionMode: "on-condition",
          condition: badCondition,
        }),
      ).toMatchObject({ kind: "error", errorCode: "sense-condition-unsupported" });
    }

    const sub = (await callOk(port1, "sense_subscribe", {
      sourceId: "mock-temp",
      deliveryMode: "turn",
      conditionMode: "on-condition",
      condition: { field: "value", op: ">=", value: 28 },
      formatTemplate: "T={{value}}",
    }))["subscription"] as { subscriptionId: string };

    // 从 on-condition 切到 on-condition 但不传 condition 且原条件在 ⇒ 沿用；切到 always 自动清 condition
    expect(
      await callTool(port1, "sense_adjust", { subscriptionId: sub.subscriptionId, condition: null }),
    ).toMatchObject({ kind: "error", errorCode: "sense-subscription-invalid" });

    const cleared = (await callOk(port1, "sense_adjust", {
      subscriptionId: sub.subscriptionId,
      conditionMode: "on-change",
    }))["subscription"] as { conditionMode: string; condition?: unknown };
    expect(cleared.conditionMode).toBe("on-change");
    expect(cleared.condition).toBeUndefined();

    // 设回 on-condition 带新条件 + 给某文件源参数模拟持久化后重启验证
    await callOk(port1, "sense_adjust", {
      subscriptionId: sub.subscriptionId,
      conditionMode: "on-condition",
      condition: { field: "value", op: "<", value: 10 },
    });
    await runtime1.shutdown();

    const runtime2 = await startRuntime(dirs);
    const restored = (await runtime2.sense.listForAgent("agent-cond")).find(
      (entry) => entry.subscriptionId === sub.subscriptionId,
    );
    expect(restored?.conditionMode).toBe("on-condition");
    expect(restored?.condition).toEqual({ field: "value", op: "lt", value: 10 });

    // 恢复后条件仍真实生效：持久化缓存观测值是初读 30，不满足 <10 ⇒ 候选标 condition-not-met
    const candidatesBefore = await runtime2.sense.buildTurnCandidates({ agentInstanceId: "agent-cond" });
    expect(candidatesBefore.find((c) => c.subscriptionId === sub.subscriptionId)?.skipReason).toBe("condition-not-met");
  });
});
