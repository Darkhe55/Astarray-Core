/**
 * V19 无感更新 卡 C：排空（quiesce）控制口、租约释放路径审计与排空可观测性测试。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 30_000 });

import { DomainError } from "../../../packages/core/src/core/errors.js";
import type {
  AgentRuntime,
  TaskDependencyNode,
  ToolDescriptor,
  ToolPort,
} from "../../../packages/core/src/core/types.js";
import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { MissionOrchestrator } from "../../../packages/core/src/orchestration/mission-orchestrator.js";
import { WorkerAgent } from "../../../packages/core/src/orchestration/worker-agent.js";
import { ToolFailureCounter } from "../../../packages/core/src/orchestration/failure-counter.js";
import { SecondaryContinuousDispatchLoop } from "../../../packages/core/src/orchestration/secondary-continuous-dispatch-loop.js";
import { UnboundedAgentInstanceRegistry } from "../../../packages/core/src/orchestration/unbounded-agent-registry.js";
import { MissionLeaseStore } from "../../../packages/core/src/infra/mission-lease-store.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const tempDirs: string[] = [];
const runningServers: http.Server[] = [];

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
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeTask(id: string, dependsOn: string[] = [], toolNames: string[] = []): TaskDependencyNode {
  return {
    id,
    description: "测试任务 " + id,
    dependsOn,
    taskType: "data",
    toolNames,
    assignedAgentId: null,
    status: "pending",
    resultLocation: null,
  };
}

function transportStub() {
  return {
    onMessage: () => {},
    enqueue: async () => {},
    queryHealth: async () => ({ isHealthy: true, processPid: 0, protocolVersion: 1, queuedMessageCount: 0 }),
    shutdown: async () => {},
    setAgentStatus: () => {},
  };
}

function taskStoreStub() {
  return {
    readTaskChain: async () => null,
    writeTaskChain: async () => {},
    updateTaskChain: async (_id: string, updater: (current: { revision: number } | null) => unknown) =>
      updater(null),
  };
}

const slowToolDescriptor: ToolDescriptor = {
  name: "createProjectFile",
  summary: "慢写工具测试替身",
  category: "restricted",
  mutationKind: "create-only",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data"],
  isIdempotent: false,
  inputSchema: { type: "object", properties: {} },
};

function simpleSteps(toolName: string): ConstructorParameters<typeof ScriptedRuntime>[0] {
  return [
    { type: "tool-call", toolName, argumentsJson: JSON.stringify({ filePath: "a.md" }), callId: "call-" + toolName + "-" + Math.random() },
    { type: "finish", reason: "tool-calls", detail: "请求工具" },
    { type: "text", text: "工具执行完成" },
    { type: "finish", reason: "success", detail: "完成" },
  ];
}

async function buildStandaloneOrchestrator(input: {
  stateDirectory: string;
  missionId: string;
  tasks: TaskDependencyNode[];
  leaseStore: MissionLeaseStore;
  processInstanceId: string;
  isDispatchPaused?: () => boolean;
  runtimeFactory: (task: TaskDependencyNode) => AgentRuntime;
  toolPort: ToolPort;
  onEscalation?: (message: string) => void;
}): Promise<MissionOrchestrator> {
  return new MissionOrchestrator({
    initialChain: {
      schemaVersion: 1,
      missionId: input.missionId,
      revision: 1,
      updatedAtIso: new Date().toISOString(),
      tasks: input.tasks,
    },
    missionId: input.missionId,
    processInstanceId: input.processInstanceId,
    missionLeaseStore: input.leaseStore,
    concurrency: 2,
    failureThreshold: 3,
    maxLoopIterations: 10,
    requireCompletionControlEvent: false,
    ...(input.isDispatchPaused === undefined ? {} : { isDispatchPaused: input.isDispatchPaused }),
    taskStore: taskStoreStub(),
    feedbackTransportFactory: async () => transportStub(),
    workerFactories: {
      runtimeFactory: (_agentId: string, task: TaskDependencyNode) => input.runtimeFactory(task),
      toolPortFactory: () => input.toolPort,
      toolDescriptorFactory: () => [slowToolDescriptor],
      buildPermissionExplanation: () => "说明",
    },
    onUserEscalation: input.onEscalation ?? (() => {}),
    onMissionFinished: async () => {},
  } as never);
}

async function waitUntil(check: () => Promise<boolean> | boolean, label: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

describe("卡 C：排空（quiesce）控制口", () => {
  it("① setDispatchPaused(true) 拦截 submitTask / submitConversationTurn / handleUserMessage 返回 update-quiescing；false 完全恢复且状态可查", async () => {
    const stateDirectory = await makeTempDir("astarray-quiesce-gates-");
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      isConversationMode: true,
    });
    try {
      facade.createSession({ sessionId: "session-q", mode: "assist" });
      expect(facade.isDispatchPaused()).toBe(false);

      facade.setDispatchPaused(true);
      expect(facade.isDispatchPaused()).toBe(true);
      await expect(facade.getInFlightExecutionSnapshot()).resolves.toMatchObject({ isDispatchPaused: true });

      const err1 = await facade
        .submitTask({ sessionId: "session-q", taskIdentifier: "task-q1", prompt: "新任务" })
        .catch((e: unknown) => e);
      expect(err1).toBeInstanceOf(DomainError);
      expect((err1 as DomainError).errorCode).toBe("update-quiescing");

      const err2 = await facade
        .submitConversationTurn({ sessionId: "session-q", prompt: "新会话任务" })
        .catch((e: unknown) => e);
      expect((err2 as DomainError).errorCode).toBe("update-quiescing");

      const err3 = await facade.handleUserMessage("直接用户消息").catch((e: unknown) => e);
      expect((err3 as DomainError).errorCode).toBe("update-quiescing");

      // quiesce 期间未创建任何新 mission summary
      const missionsDir = path.join(stateDirectory, "missions");
      const existing = await fs.readdir(missionsDir).catch(() => [] as string[]);
      expect(existing).toEqual([]);

      facade.setDispatchPaused(false);
      expect(facade.isDispatchPaused()).toBe(false);
      // 恢复后提交不再报 update-quiescing（mock runtime 正常受理返回 mission 标识）
      const resumed = await facade.handleUserMessage("恢复后的普通问答").catch((e: unknown) => e);
      if (resumed instanceof Error) {
        expect((resumed as DomainError).errorCode).not.toBe("update-quiescing");
      } else {
        expect(typeof resumed).toBe("string");
      }
    } finally {
      await facade.shutdown();
    }
  });

  it("② 在途任务在排空期间不被打断：进行中的 L2 任务在 paused 下尝试 agent_spawn 被拒且自身最终正常 done，无新子任务/新下级档案", async () => {
    const stateDirectory = await makeTempDir("astarray-quiesce-inflight-");
    const projectRoot = await makeTempDir("astarray-quiesce-ws-");
    let releaseFirstModel: (() => void) | null = null;
    let sawFirstModel = false;
    let workerModelCalls = 0;

    const server = http.createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => (raw += String(chunk)));
      request.on("end", () => {
        void (async () => {
          const parsed = JSON.parse(raw) as { messages?: Array<{ role?: string; content?: unknown }> };
          const sysRaw = parsed.messages?.find((m) => m.role === "system")?.content;
          const sys = typeof sysRaw === "string" ? sysRaw : "";
          if (sys.includes("你是次级 Agent")) {
            workerModelCalls += 1;
            const callNo = workerModelCalls;
            if (callNo === 1) {
              sawFirstModel = true;
              await new Promise<void>((resolve) => {
                releaseFirstModel = () => resolve();
              });
            }
            const hasToolResult = parsed.messages?.some((m) => m.role === "tool");
            let replyBody: string;
            if (!hasToolResult) {
              replyBody =
                "data: " +
                JSON.stringify({
                  choices: [
                    {
                      delta: {
                        tool_calls: [
                          {
                            index: 0,
                            id: "call-spawn-during-pause",
                            function: {
                              name: "agent_spawn",
                              arguments: JSON.stringify({ tasks: [{ description: "排空期应被拒的子任务", displayName: "不应创建的子级" }] }),
                            },
                          },
                        ],
                      },
                      finish_reason: "tool_calls",
                    },
                  ],
                }) +
                "\n\ndata: [DONE]\n\n";
            } else {
              replyBody =
                "data: " +
                JSON.stringify({
                  choices: [
                    {
                      delta: {
                        content:
                          "已收到下级派发门禁拦截结果，如实结束在途任务。\nASTARRAY_TASK_COMPLETION_V1 " +
                          JSON.stringify({
                            taskExecutionId: "task-exec:inflight",
                            completionAttemptId: "attempt-inflight-1",
                            completedTaskIdentifiers: ["T-001"],
                            claimedStatus: "complete",
                            taskSequenceRevision: 1,
                            declaredArtifacts: [],
                          }) +
                          "\n",
                      },
                      finish_reason: "stop",
                    },
                  ],
                }) +
                "\n\ndata: [DONE]\n\n";
            }
            response.writeHead(200, { "content-type": "text/event-stream" });
            response.end(replyBody);
          } else {
            response.writeHead(200, { "content-type": "text/event-stream" });
            response.end("data: " + JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }) + "\n\ndata: [DONE]\n\n");
          }
        })();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    runningServers.push(server);
    const endpoint = "http://127.0.0.1:" + String((server.address() as { port: number }).port) + "/v1/chat/completions";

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
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming", "tool-calling"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 20_000,
      },
      maximumLoopIterations: 8,
      statusPollIntervalMilliseconds: 10,
      workspaceRootPath: projectRoot,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    try {
      facade.createSession({ sessionId: "session-inflight", mode: "assist" });
      const registry = new AgentProfileRegistry({ stateDirectory });
      await registry.register({
        agentInstanceIdentifier: "l1-inflight",
        projectIdentifier: "project-a",
        displayName: "L1",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
        modelIdentifier: null,
      });
      await registry.register({
        agentInstanceIdentifier: "l2-inflight",
        projectIdentifier: "project-a",
        displayName: "L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "l1-inflight",
        modelIdentifier: null,
      });
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "l2-inflight",
        createdByAgentInstanceId: "l1-inflight",
      });

      const submitted = await facade.submitTask({
        sessionId: "session-inflight",
        taskIdentifier: "task-inflight-1",
        prompt: "开始执行在途任务",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: "l2-inflight",
      });
      await waitUntil(() => sawFirstModel, "首个模型请求已发出并挂起");

      facade.setDispatchPaused(true);
      expect(facade.isDispatchPaused()).toBe(true);
      const midSnapshot = await facade.getInFlightExecutionSnapshot();
      expect(midSnapshot.isDispatchPaused).toBe(true);
      expect(midSnapshot.inFlightMissionCount).toBeGreaterThanOrEqual(1);
      expect(midSnapshot.inFlightTaskCount).toBeGreaterThanOrEqual(1);
      expect(midSnapshot.missions.some((m) => m.missionIdentifier === submitted.missionIdentifier)).toBe(true);
      // 释放挂起的模型请求，让在途 worker 在 paused 状态下继续尝试 agent_spawn
      const releaseFn = releaseFirstModel as unknown as () => void;
      releaseFn();

      // 在途任务应不受中断自然跑完（done 或任务正常终态），且子 agent 未创建
      await waitUntil(async () => {
        const summary = JSON.parse(
          await fs.readFile(path.join(stateDirectory, "missions", submitted.missionIdentifier!, "summary.json"), "utf8"),
        ) as { status?: string };
        return summary.status !== "running";
      }, "在途 mission 终态", 15_000);

      const summary = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "missions", submitted.missionIdentifier!, "summary.json"), "utf8"),
      ) as { status: string };
      expect(summary.status).toBe("done");
      expect(facade.isDispatchPaused()).toBe(true);

      const profiles = await registry.list("project-a");
      expect(profiles.some((p) => p.displayName === "不应创建的子级")).toBe(false);

      const historyRaw = await fs.readFile(
        path.join(stateDirectory, "run-history", submitted.missionIdentifier + ".json"),
        "utf8",
      );
      expect(historyRaw).toContain("update-quiescing");

      // 可观测性只读口可正常返回（此时已收口，计数应已回落）
      const snap = await facade.getInFlightExecutionSnapshot();
      expect(snap.isDispatchPaused).toBe(true);
      expect(snap.inFlightMissionCount).toBe(0);
    } finally {
      facade.setDispatchPaused(false);
      await facade.shutdown();
    }
  });

  it("③ 持续调度循环 SecondaryContinuousDispatchLoop：paused 时 runRound 不领取/不派发，解除后恢复", async () => {
    const registry = new UnboundedAgentInstanceRegistry({ maxConcurrentSlots: 2, maxQueueLength: 10 });
    const loop = new SecondaryContinuousDispatchLoop({ registry });
    let dispatchedCount = 0;
    loop.registerMissionPorts("m-cont", {
      dispatchChain: async (chain: { taskIds: string[] }) => {
        dispatchedCount += chain.taskIds.length;
        return true;
      },
    } as never);
    const nodes = [{ taskId: "t-1", status: "pending", dependsOn: [], priorityTier: 0 } as never];

    loop.setDispatchPaused(true);
    const pausedRound = await loop.runRound({ nodes, missionIdentifier: "m-cont" });
    expect(pausedRound.blockedReason).toBe("dispatch-paused");
    expect(dispatchedCount).toBe(0);
    expect(loop.isDispatchPaused()).toBe(true);

    loop.setDispatchPaused(false);
    const resumedRound = await loop.runRound({ nodes, missionIdentifier: "m-cont" });
    expect(resumedRound.blockedReason).toBeNull();
    expect(dispatchedCount).toBe(1);
  });
});

describe("卡 C：排空期租约续约与租约释放审计", () => {
  it("④ paused 期间在途租约持续续约（leaseRevision 递增）、不派新调度任务；解除 paused 后正常调度收尾并释放租约", async () => {
    const stateDirectory = await makeTempDir("astarray-lease-pause-renew-");
    const leaseStore = new MissionLeaseStore({ stateDirectory, leaseTtlMilliseconds: 2_000 });
    let paused = false;
    let releaseSlowTool: (() => void) | null = null;
    let toolCalls = 0;

    const toolPort: ToolPort = {
      execute: async (_toolName, _args, callId) => {
        toolCalls += 1;
        if (toolCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseSlowTool = resolve;
          });
        }
        return { kind: "success", callId, outputText: "ok", isSideEffectFree: true };
      },
    };
    const orchestrator = await buildStandaloneOrchestrator({
      stateDirectory,
      missionId: "mission-pause-lease",
      tasks: [makeTask("T-001", [], ["createProjectFile"]), makeTask("T-002", ["T-001"], ["createProjectFile"])],
      leaseStore,
      processInstanceId: "proc-pause-test",
      isDispatchPaused: () => paused,
      runtimeFactory: () => new ScriptedRuntime(simpleSteps("createProjectFile")) as unknown as AgentRuntime,
      toolPort,
    });

    const startPromise = orchestrator.start();
    await waitUntil(() => releaseSlowTool !== null, "T-001 慢工具已开始执行");
    const leaseAtStart = await leaseStore.readLease("mission-pause-lease");
    expect(leaseAtStart).not.toBeNull();

    paused = true;
    await new Promise((resolve) => setTimeout(resolve, 1_600));
    const leaseDuringPause = await leaseStore.readLease("mission-pause-lease");
    expect(leaseDuringPause).not.toBeNull();
    expect(leaseDuringPause!.leaseRevision).toBeGreaterThan(leaseAtStart!.leaseRevision ?? 0);

    // 释放 T-001 慢工具使其完成；paused 下 T-002 仍不被领取
    const releaseTool = releaseSlowTool as unknown as () => void;
    releaseTool();
    await waitUntil(
      async () => (orchestrator as unknown as { dagScheduler: { getCurrentGraph: () => { getNode: (id: string) => { status: string } } } }).dagScheduler.getCurrentGraph().getNode("T-001").status === "done",
      "T-001 完成",
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    const t2DuringPause = (orchestrator as unknown as { dagScheduler: { getCurrentGraph: () => { getNode: (id: string) => { status: string } } } }).dagScheduler.getCurrentGraph().getNode("T-002").status;
    expect(t2DuringPause).toBe("pending");
    expect(toolCalls).toBe(1);

    paused = false;
    await startPromise; // 排空解除后自动恢复调度并在完成后返回（finally 释放租约）
    expect((await leaseStore.readLease("mission-pause-lease"))).toBeNull();
    const summary = JSON.parse(
      await fs.readFile(path.join(stateDirectory, "missions", "mission-pause-lease", "summary.json"), "utf8").catch(() => "{}"),
    ) as { status?: string };
    // 测试替身 taskStore 不落 summary 时状态字段可能不存在；DAG 图内任务必须全部 done
    const t2Final = (orchestrator as unknown as { dagScheduler: { getCurrentGraph: () => { getNode: (id: string) => { status: string } } } }).dagScheduler.getCurrentGraph().getNode("T-002").status;
    expect(t2Final).toBe("done");
    void summary;
  });

  it("⑤ cancel() 与 stopAfterTerminal() 分支最终都释放租约（lease 文件不存在）", async () => {
    for (const mode of ["cancel", "stopAfterTerminal"] as const) {
      const stateDirectory = await makeTempDir("astarray-lease-release-branch-");
      const leaseStore = new MissionLeaseStore({ stateDirectory, leaseTtlMilliseconds: 4_000 });
      let startedTool = false;
      const toolPort: ToolPort = {
        execute: async (_toolName, _args, callId, signal) => {
          startedTool = true;
          if (mode === "cancel") {
            await new Promise<void>((resolve) => {
              signal.addEventListener("abort", () => resolve(), { once: true });
              setTimeout(resolve, 2_000).unref?.();
            });
          } else {
            await new Promise((resolve) => setTimeout(resolve, 200));
          }
          return { kind: "error", callId, errorCode: "tool-execution-failed", errorMessage: "aborted/stopped", isIdempotencyConfirmed: true };
        },
      };
      const orchestrator = await buildStandaloneOrchestrator({
        stateDirectory,
        missionId: "mission-release-" + mode,
        tasks: [makeTask("T-001", [], ["createProjectFile"])],
        leaseStore,
        processInstanceId: "proc-release-" + mode,
        runtimeFactory: () => new ScriptedRuntime(simpleSteps("createProjectFile")) as unknown as AgentRuntime,
        toolPort,
      });
      const startPromise = orchestrator.start();
      await waitUntil(() => startedTool, "工具已执行");
      await orchestrator.cancel();
      if (mode === "stopAfterTerminal") {
        orchestrator.stopAfterTerminal();
      }
      await startPromise;
      expect(await leaseStore.readLease("mission-release-" + mode)).toBeNull();
    }
  });

  it("⑥ stopDueToLostLease：外部接管租约后旧实例停止且不覆盖新持有者的租约文件、不覆写 summary 终态", async () => {
    const stateDirectory = await makeTempDir("astarray-lease-lost-");
    const leaseStore = new MissionLeaseStore({ stateDirectory, leaseTtlMilliseconds: 2_000 });
    let releaseTool: (() => void) | null = null;
    const escalations: string[] = [];
    const toolPort: ToolPort = {
      execute: async (_toolName, _args, callId) => {
        await new Promise<void>((resolve) => { releaseTool = resolve; });
        return { kind: "success", callId, outputText: "ok", isSideEffectFree: true };
      },
    };
    const missionId = "mission-lost-lease";
    const missionDir = path.join(stateDirectory, "missions", missionId);
    await fs.mkdir(missionDir, { recursive: true });
    await fs.writeFile(
      path.join(missionDir, "summary.json"),
      JSON.stringify({ schemaVersion: 1, missionId, mode: "assist", prompt: "p", createdAtIso: new Date().toISOString(), status: "running", statusUpdatedAtIso: new Date().toISOString() }),
      "utf8",
    );

    const orchestrator = await buildStandaloneOrchestrator({
      stateDirectory,
      missionId,
      tasks: [makeTask("T-001", [], ["createProjectFile"])],
      leaseStore,
      processInstanceId: "proc-old-owner",
      runtimeFactory: () => new ScriptedRuntime(simpleSteps("createProjectFile")) as unknown as AgentRuntime,
      toolPort,
      onEscalation: (m) => escalations.push(m),
    });
    // taskStore stub 不写 summary，或补上不落 summary 写任务链的工具即可——orchestrator 收口前 summary 由 missionManager 写（测试替身未传 missionManager 时 finishMission 经 onMissionFinished 回调，不会自动写 summary）。
    const startPromise = orchestrator.start();
    await waitUntil(() => releaseTool !== null, "worker 工具进入在途");

    const heldLease = await leaseStore.readLease(missionId);
    expect(heldLease).not.toBeNull();
    // 外部释放并接管为新属主
    await leaseStore.releaseLease(missionId, heldLease!.leaseRevision!, "proc-old-owner");
    await leaseStore.tryAcquire({ missionId, processInstanceId: "proc-new-owner", purpose: "run" });

    await startPromise; // 续约定时器检测 lease 丢失 → stopDueToLostLease → 循环退出 → finally 释放（CAS 不删新属主租约）
    const afterLease = await leaseStore.readLease(missionId);
    expect(afterLease).not.toBeNull();
    expect(afterLease!.processInstanceId).toBe("proc-new-owner");
    expect(escalations.some((m) => m.includes("租约"))).toBe(true);
    const summaryAfter = JSON.parse(await fs.readFile(path.join(missionDir, "summary.json"), "utf8")) as { status: string };
    expect(summaryAfter.status).toBe("running");
    const releaseToolFn = releaseTool as unknown as () => void;
    releaseToolFn();
  });

  it("⑦ WorkerAgent.getInFlightToolSnapshot：慢工具执行中段准确报告工具名与 isNonIdempotent，结束后清空", async () => {
    let toolStarted = false;
    let releaseTool: (() => void) | null = null;
    const toolPort: ToolPort = {
      execute: async (_toolName, _args, callId) => {
        toolStarted = true;
        await new Promise<void>((resolve) => { releaseTool = resolve; });
        return { kind: "success", callId, outputText: "written", isSideEffectFree: false };
      },
    };
    const worker = new WorkerAgent({
      agentInstanceId: "worker-snap",
      missionId: "mission-snap",
      task: makeTask("T-001", [], ["createProjectFile"]),
      runtime: new ScriptedRuntime(simpleSteps("createProjectFile")) as unknown as AgentRuntime,
      requireCompletionEvent: false,
      toolPort,
      failureCounter: new ToolFailureCounter(),
      feedbackTransport: transportStub() as never,
      maxLoopIterations: 5,
      buildPermissionExplanation: () => "说明",
      availableToolDescriptors: [slowToolDescriptor],
    } as never);
    const runPromise = worker.run();
    await waitUntil(() => toolStarted, "工具进入执行中段");
    const mid = worker.getInFlightToolSnapshot();
    expect(mid.activeTools).toEqual([{ toolName: "createProjectFile", isNonIdempotent: true }]);
    (releaseTool as unknown as () => void)();
    await runPromise;
    expect(worker.getInFlightToolSnapshot().activeTools).toEqual([]);
  });
});
