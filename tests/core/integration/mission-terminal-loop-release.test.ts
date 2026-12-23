/**
 * P1-7 Core 侧根因回归：终态后编排循环退出、续租定时器停止、租约释放，不空转续租。
 *
 * 覆盖四个分支决策：
 * 1. 非 return 路径的 `finishMission`（Worker 失败在 handleWorkerOutcome 内 finishMission("blocked")）：
 *    start() 的 Promise 必须有界收口，半 TTL 定时器停掉、租约删除且跨多个半 TTL 周期不再续约；
 * 2. `stopAfterTerminal()`（供控制器终态单点调用）：幂等唤醒睡眠中的 runLoop 退出并放租，
 *    不触发循环尾部补写 `finishMission("cancelled")`；
 * 3. R86 续跑中途的 summary=blocked（recordMissionGateBlockedStatus）：不终止循环、不放租；
 *    续跑成功到终态 done 后循环退出放租，summary 保持 done；
 * 4. 自动续跑耗尽后的非续跑收口（onMissionExecutionSettled）：summary 写 blocked 且不结束 mission
 *    的分支也会停循环放租，且 summary 保持 blocked 不被覆写成 cancelled。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { DevolveScheduler } from "../../../packages/core/src/orchestration/devolve-scheduler.js";
import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { TaskStore } from "../../../packages/core/src/infra/task-store.js";
import { MissionLeaseStore } from "../../../packages/core/src/infra/mission-lease-store.js";
import type {
  AgentRuntime,
  FeedbackMessage,
  FeedbackTransportPort,
  TaskChainDocument,
  TaskDependencyNode,
  ToolPort,
  TransportHealth,
} from "../../../packages/core/src/core/types.js";
import type { AgentEvent } from "../../../packages/core/src/core/events.js";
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
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

function makeTask(id: string): TaskDependencyNode {
  return {
    id,
    description: `任务 ${id}`,
    dependsOn: [],
    taskType: "data",
    toolNames: ["readFile"],
    assignedAgentId: null,
    status: "pending",
    resultLocation: null,
  };
}

async function writeChain(taskStore: TaskStore, missionId: string, tasks: TaskDependencyNode[]) {
  const chain: TaskChainDocument = {
    schemaVersion: 1,
    missionId,
    revision: 1,
    updatedAtIso: "2026-12-23T00:00:00.000Z",
    tasks,
  };
  await taskStore.writeTaskChain(chain);
  return chain;
}

function noopTransport(): FeedbackTransportPort {
  return {
    onMessage: (_handler: (message: FeedbackMessage) => void) => {},
    enqueue: async () => {},
    queryHealth: async (): Promise<TransportHealth> => ({
      isHealthy: true,
      processPid: 1,
      protocolVersion: 1,
      queuedMessageCount: 0,
    }),
    shutdown: async () => {},
    setAgentStatus: () => {},
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function makeDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolveFn: (() => void) | null = null;
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve;
  });
  return {
    promise,
    resolve: () => {
      resolveFn?.();
    },
  };
}

describe("编排器层：租约释放与循环收口", () => {
  it("非 return 路径 finishMission(blocked)：start() 收口、半 TTL 定时器停、跨 2 个续租周期不再续租", async () => {
    const stateDirectory = await makeTempDir("astarray-p17-finish-state-");
    const taskStore = new TaskStore({ baseDirectory: stateDirectory });
    const leaseStore = new MissionLeaseStore({
      stateDirectory,
      leaseTtlMilliseconds: 2_000,
    });
    const missionId = "mission-p17-nonreturn";
    const tasks = [makeTask("T-001")];
    const initialChain = await writeChain(taskStore, missionId, tasks);

    let renewCalls = 0;
    const originalRenew = leaseStore.renewLease.bind(leaseStore);
    leaseStore.renewLease = async (...args) => {
      renewCalls += 1;
      return originalRenew(...args);
    };

    const finishedStatuses: string[] = [];
    // Worker 运行时直接发 provider 失败终态 → handleWorkerOutcome 内部走非 return 的 finishMission("blocked")。
    const failingRuntime: AgentRuntime = {
      async *run(): AsyncIterable<AgentEvent> {
        yield {
          kind: "runFinished",
          agentId: "worker-1",
          reason: "error",
          detail: "provider upstream connection reset",
        };
      },
    };
    const scheduler = new DevolveScheduler({
      missionId,
      initialChain,
      taskStore,
      concurrency: 1,
      failureThreshold: 3,
      maxLoopIterations: 5,
      workerFactories: {
        runtimeFactory: () => failingRuntime,
        toolPortFactory: () => ({ execute: async () => ({ kind: "error", callId: "x", errorCode: "e", errorMessage: "unused", isIdempotencyConfirmed: true }) }) as unknown as ToolPort,
        buildPermissionExplanation: () => "无需权限",
      },
      feedbackTransportFactory: async () => noopTransport(),
      onMissionFinished: (status) => {
        finishedStatuses.push(status);
      },
      onUserEscalation: () => {},
      missionLeaseStore: leaseStore,
      processInstanceId: "process-p17-a",
      requireCompletionControlEvent: false,
    });

    const startPromise = scheduler.start();
    const outcome = await Promise.race([
      startPromise.then(() => "resolved" as const),
      sleep(6_000).then(() => "timeout" as const),
    ]);
    expect(outcome, "非 return 路径 finishMission 后 start() Promise 必须收口（修复前会永久超时）").toBe("resolved");
    expect(finishedStatuses).toEqual(["blocked"]);

    const leaseAfterExit = await leaseStore.readLeaseSummary(missionId, "process-p17-b");
    expect(leaseAfterExit.exists).toBe(false);
    expect(leaseAfterExit.isActive).toBe(false);
    const renewCountAtExit = renewCalls;

    // 等待超过 2 个半 TTL（1s）续租周期：定时器已清、循环已退 ⇒ renew 调用数不再增加、租约不复活。
    await sleep(2_300);
    expect(renewCalls).toBe(renewCountAtExit);
    expect((await leaseStore.readLeaseSummary(missionId, "process-p17-b")).exists).toBe(false);
  });

  it("stopAfterTerminal() 幂等：唤醒睡眠中的循环并放租，尾部不补写 cancelled", async () => {
    const stateDirectory = await makeTempDir("astarray-p17-stopafter-state-");
    const taskStore = new TaskStore({ baseDirectory: stateDirectory });
    const leaseStore = new MissionLeaseStore({
      stateDirectory,
      leaseTtlMilliseconds: 2_000,
    });
    const missionId = "mission-p17-stopafter";
    const tasks = [makeTask("T-001")];
    const initialChain = await writeChain(taskStore, missionId, tasks);
    const finishedStatuses: string[] = [];

    // 永不自然结束的 Worker（不触发完成标记，停在运行中）——循环调度后进入 sleepUntilWake 等唤醒。
    const neverFinishRuntime: AgentRuntime = {
      run(): AsyncIterable<AgentEvent> {
        return {
          [Symbol.asyncIterator]() {
            return { next: () => new Promise<IteratorResult<AgentEvent>>(() => {}) };
          },
        };
      },
    };
    const scheduler = new DevolveScheduler({
      missionId,
      initialChain,
      taskStore,
      concurrency: 1,
      failureThreshold: 3,
      maxLoopIterations: 5,
      workerFactories: {
        runtimeFactory: () => neverFinishRuntime,
        toolPortFactory: () => ({ execute: async () => ({ kind: "success", callId: "x", outputText: "ok", isSideEffectFree: true }) }) as unknown as ToolPort,
        buildPermissionExplanation: () => "无需权限",
      },
      feedbackTransportFactory: async () => noopTransport(),
      onMissionFinished: (status) => {
        finishedStatuses.push(status);
      },
      onUserEscalation: () => {},
      missionLeaseStore: leaseStore,
      processInstanceId: "process-p17-b",
    });

    const startPromise = scheduler.start();
    // 等循环启动并拿到租约。
    await sleep(150);
    expect((await leaseStore.readLeaseSummary(missionId, "process-p17-z")).exists).toBe(true);

    scheduler.stopAfterTerminal();
    scheduler.stopAfterTerminal();
    const outcome = await Promise.race([
      startPromise.then(() => "resolved" as const),
      sleep(4_000).then(() => "timeout" as const),
    ]);
    expect(outcome).toBe("resolved");
    // 外部终态单点语义：不由编排器尾部伪造 cancelled。
    expect(finishedStatuses).not.toContain("cancelled");
    expect((await leaseStore.readLeaseSummary(missionId, "process-p17-z")).exists).toBe(false);
  });
});

function sseText(text: string): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }) +
    "\n\ndata: [DONE]\n\n"
  );
}

function completionMarkerText(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:p17",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

async function createLoopbackFacade(stateDirectory: string, handler: () => Promise<string> | string): Promise<{
  facade: AstarrayApplicationFacade;
  requestCount: () => number;
  controller: {
    getActiveMissionIds: () => string[];
  };
}> {
  let count = 0;
  const server = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      count += 1;
      void Promise.resolve(handler()).then((text) => {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end(text);
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const endpoint = "http://127.0.0.1:" + String((server.address() as { port: number }).port) + "/v1/chat/completions";

  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async () => true,
      readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
    },
  });
  registry.register(createOpenAiCompatibleProviderRegistration());
  const facade = await AstarrayApplicationFacade.create({
    stateDirectory,
    mode: "assist",
    runtime: "provider",
    isConversationMode: false,
    useFeedbackProcess: false,
    isCheckpointResumeEnabled: true,
    providerRuntimeRegistry: registry,
    maximumLoopIterations: 6,
    provider: {
      providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
      modelIdentifier: "fake-model",
      allowedModelIdentifiers: ["fake-model"],
      requiredCapabilities: ["streaming"],
      baseUrl: endpoint,
      protectedCredentialReferenceId: "cred-1",
      requestTimeoutMilliseconds: 5_000,
    },
    statusPollIntervalMilliseconds: 10,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-p17", mode: "assist" });
  return {
    facade,
    requestCount: () => count,
    controller: (facade as unknown as { runtime: { controller: { getActiveMissionIds: () => string[] } } }).runtime.controller,
  };
}

async function waitUntil(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

describe("控制器接线：R86 续跑中途不停，真终态/非续跑收口停循环放租", () => {
  it("续跑中途 summary=blocked 循环与租约保持活跃；续跑成功后到 done 循环退出、租约释放且 summary 为 done", async () => {
    const stateDirectory = await makeTempDir("astarray-p17-resume-state-");
    const secondArrivedSignal = makeDeferred();
    const secondResponseGate = makeDeferred();
    let workerCalls = 0;
    const { facade, controller } = await createLoopbackFacade(stateDirectory, async () => {
      workerCalls += 1;
      if (workerCalls === 1) {
        // 第 1 次：无完成标记 → 门禁失败 → summary 写 blocked（R86 中断）+ 触发早停续跑。
        return sseText("初稿（故意缺完成事件）");
      }
      // 第 2 次（续跑）：先通知测试当前循环仍在跑，再等测试放行后输出合法完成标记。
      secondArrivedSignal.resolve();
      await secondResponseGate.promise;
      return sseText(completionMarkerText());
    });
    try {
      await facade.submitTask({
        sessionId: "session-p17",
        taskIdentifier: "p17-resume-task",
        prompt: "早停后需续跑的任务",
      });
      await secondArrivedSignal.promise;

      // 此刻第 1 次门禁失败已发生、第 2 次续跑请求已到达 Provider（且被挂起）：summary 已是 blocked。
      const missionsDir = await fs.readdir(path.join(stateDirectory, "missions"));
      const missionId = missionsDir[0]!;
      const leaseStore = new MissionLeaseStore({ stateDirectory });
      await waitUntil(async () => {
        const summary = JSON.parse(
          await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
        ) as { status: string };
        return summary.status === "blocked";
      }, "中断 blocked 摘要落盘");

      // R86 纪律：中断 blocked 不停循环、不放租、activeOrchestrators 仍保留该 mission。
      expect(controller.getActiveMissionIds()).toContain(missionId);
      const leaseDuringResume = await leaseStore.readLeaseSummary(missionId, "process-other");
      expect(leaseDuringResume.exists).toBe(true);
      expect(leaseDuringResume.isActive).toBe(true);

      // 放行第 2 次续跑返回完成标记 → 终态 done → 循环退出、finally 释放租约、activeOrchestrators 清理。
      secondResponseGate.resolve();
      await waitUntil(() => !controller.getActiveMissionIds().includes(missionId), "done 后活跃编排器条目移除");
      // assist 的 onReportToMain(done) 走异步 IIFE 写 summary（onMissionFinished 先行 resolve），需等 summary 落 done。
      await waitUntil(async () => {
        const current = JSON.parse(
          await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
        ) as { status: string };
        return current.status === "done";
      }, "summary.json 终态落盘为 done");

      const finalSummary = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
      ) as { status: string };
      expect(finalSummary.status).toBe("done");
      expect((await leaseStore.readLeaseSummary(missionId, "process-other")).exists).toBe(false);
      await sleep(1_200);
      expect((await leaseStore.readLeaseSummary(missionId, "process-other")).exists).toBe(false);
      expect(controller.getActiveMissionIds()).not.toContain(missionId);
    } finally {
      secondResponseGate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("自动续跑耗尽后的非续跑收口：summary 为 blocked 但循环退出、租约释放、不被覆写为 cancelled", async () => {
    const stateDirectory = await makeTempDir("astarray-p17-exhaust-state-");
    const { facade, requestCount, controller } = await createLoopbackFacade(
      stateDirectory,
      () => sseText("永远没有完成事件的输出"),
    );
    try {
      const submitted = await facade.submitTask({
        sessionId: "session-p17",
        taskIdentifier: "p17-exhaust-task",
        prompt: "永远无法结案的任务",
      });
      expect(submitted.missionIdentifier).not.toBeNull();
      const missionId = submitted.missionIdentifier!;
      const leaseStore = new MissionLeaseStore({ stateDirectory });

      await waitUntil(async () => {
        const summary = JSON.parse(
          await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
        ) as { status: string };
        return summary.status === "blocked" && !controller.getActiveMissionIds().includes(missionId);
      }, "耗尽续跑 blocked 后活跃编排器条目移除");

      expect(requestCount()).toBe(3);
      const finalSummary = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
      ) as { status: string };
      expect(finalSummary.status).toBe("blocked");
      expect((await leaseStore.readLeaseSummary(missionId, "process-other")).exists).toBe(false);

      await sleep(1_200);
      expect((await leaseStore.readLeaseSummary(missionId, "process-other")).exists).toBe(false);
      expect(controller.getActiveMissionIds()).not.toContain(missionId);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
