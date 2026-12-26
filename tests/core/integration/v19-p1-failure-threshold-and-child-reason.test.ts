/**
 * V19-P1-2：A. resource-already-read / tool-permission-denied 不推进连续失败阈值分类；
 * B. 终态 failureReason 落 summary 与带 terminalFailure 标记的 model-note，extractChildFailureReason 优先取终态原因。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AgentRuntime,
  TaskDependencyNode,
  ToolPort,
} from "../../../packages/core/src/core/types.js";
import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { ToolFailureCounter } from "../../../packages/core/src/orchestration/failure-counter.js";
import { WorkerAgent } from "../../../packages/core/src/orchestration/worker-agent.js";
import { MissionOrchestrator } from "../../../packages/core/src/orchestration/mission-orchestrator.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";
import type { RunHistoryStore } from "../../../packages/core/src/orchestration/run-history-store.js";

vi.setConfig({ testTimeout: 30_000 });

let stateDirectory = "";
let workspaceRoot = "";

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v19-p12-state-"));
  workspaceRoot = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v19-p12-ws-"));
});

afterEach(async () => {
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 5 });
  await fs.rm(workspaceRoot, { recursive: true, force: true, maxRetries: 5 });
});

function makeTask(toolNames: string[]): TaskDependencyNode {
  return {
    id: "T-001",
    description: "执行测试任务",
    dependsOn: [],
    taskType: "data",
    toolNames,
    assignedAgentId: null,
    status: "pending",
    resultLocation: null,
  };
}

function makeTransport(): never {
  return {
    enqueue: async () => {},
    queryHealth: async () => ({
      isHealthy: true,
      processPid: 0,
      protocolVersion: 1,
      queuedMessageCount: 0,
    }),
    shutdown: async () => {},
    setAgentStatus: () => {},
    onMessage: () => {},
  } as never;
}

function errorToolPort(errorCode: string, errorMessage: string): ToolPort {
  return {
    execute: async (_toolName: string, _args: string, callId: string) => ({
      kind: "error" as const,
      callId,
      errorCode,
      errorMessage,
      isIdempotencyConfirmed: true,
      sideEffectStatus: "none" as const,
    }),
  };
}

function toolCallStep(toolName: string, callId: string, args: Record<string, unknown> = {}) {
  return [
    { type: "tool-call" as const, toolName, argumentsJson: JSON.stringify(args), callId },
    { type: "finish" as const, reason: "tool-calls" as const, detail: "请求工具" },
  ];
}

async function runWorker(options: {
  toolNames: string[];
  steps: ConstructorParameters<typeof ScriptedRuntime>[0];
  toolPort: ToolPort;
  threshold?: number;
}): Promise<{
  outcome: { outcome: string; failureReason?: string };
  counter: ToolFailureCounter;
}> {
  const counter = new ToolFailureCounter(options.threshold ?? 2);
  const worker = new WorkerAgent({
    agentInstanceId: "worker-v19-threshold",
    missionId: "mission-v19-threshold",
    task: makeTask(options.toolNames),
    runtime: new ScriptedRuntime(options.steps) as unknown as AgentRuntime,
    requireCompletionEvent: false,
    artifactWorkspaceRootPath: workspaceRoot,
    toolPort: options.toolPort,
    failureCounter: counter,
    feedbackTransport: makeTransport(),
    maxLoopIterations: 20,
    buildPermissionExplanation: () => "说明",
  } as never);
  const outcome = (await worker.run()) as { outcome: string; failureReason?: string };
  return { outcome, counter };
}

describe("V19-P1-2 A：连续失败阈值分类", () => {
  it("① resource-already-read 连续 5 次（远超阈值 2）⇒ 不触发阈值、计数保持 0", async () => {
    const steps: ConstructorParameters<typeof ScriptedRuntime>[0] = [];
    for (let i = 0; i < 5; i += 1) {
      steps.push(...toolCallStep("readFile", "call-rar-" + String(i), { filePath: "docs/a.md" }));
    }
    steps.push({ type: "finish", reason: "ambiguous", detail: "读时间锁未解除，请求上级协调" });
    const { outcome, counter } = await runWorker({
      toolNames: ["readFile"],
      steps,
      toolPort: errorToolPort("resource-already-read", "同视图窗口内已读过该文件，请复用已有内容或稍后重试"),
    });
    expect(outcome.outcome).toBe("ambiguous");
    expect(outcome.failureReason ?? "").not.toContain("连续失败达到阈值");
    expect(counter.getConsecutiveFailureCount("readFile")).toBe(0);
  });

  it("② resource-already-read 豁免后 Worker 成功结案，编排收口任务置 done（不因去重引导信号收口失败）", async () => {
    const steps: ConstructorParameters<typeof ScriptedRuntime>[0] = [];
    for (let i = 0; i < 5; i += 1) {
      steps.push(...toolCallStep("readFile", "call-e2e-rar-" + String(i), { filePath: "a.md" }));
    }
    steps.push(...toolCallStep("readFile", "call-e2e-rar-ok", { filePath: "b.md" }));
    steps.push({ type: "text", text: "已复用读取内容完成。" });
    steps.push({ type: "finish", reason: "success", detail: "完成" });
    const toolPort: ToolPort = {
      execute: async (_toolName, argsJson, callId) => {
        if (argsJson.includes("b.md")) {
          return { kind: "success", callId, outputText: "内容", isSideEffectFree: true };
        }
        return {
          kind: "error",
          callId,
          errorCode: "resource-already-read",
          errorMessage: "已读过",
          isIdempotencyConfirmed: true,
          sideEffectStatus: "none",
        };
      },
    };
    const { outcome } = await runWorker({ toolNames: ["readFile"], steps, toolPort, threshold: 2 });
    expect(outcome.outcome).toBe("success");

    const missionId = "mission-rar-e2e";
    const orchestrator = new MissionOrchestrator({
      initialChain: {
        schemaVersion: 1,
        missionId,
        revision: 1,
        updatedAtIso: new Date().toISOString(),
        tasks: [{ ...makeTask(["readFile"]), status: "pending" }],
      },
      missionId,
      concurrency: 1,
      failureThreshold: 2,
      maxLoopIterations: 20,
      taskStore: {
        readTaskChain: async () => null,
        writeTaskChain: async () => {},
        updateTaskChain: async (_id: string, updater: (current: { revision: number } | null) => unknown) =>
          updater(null),
      },
      feedbackTransportFactory: async () => ({
        onMessage: () => {},
        enqueue: async () => {},
        queryHealth: async () => ({ isHealthy: true, processPid: 0, protocolVersion: 1, queuedMessageCount: 0 }),
        shutdown: async () => {},
        setAgentStatus: () => {},
      }),
      workerFactories: {},
      onUserEscalation: () => {},
    } as never);
    const internals = orchestrator as unknown as {
      dagScheduler: { scheduleRound: () => Promise<unknown[]>; getCurrentGraph: () => { getNode: (id: string) => { status: string } | undefined } };
      handleWorkerOutcome: (id: string, o: unknown, owner: string) => Promise<{ status: string }>;
    };
    await internals.dagScheduler.scheduleRound();
    await internals.handleWorkerOutcome("T-001", outcome, "worker-v19-threshold");
    expect(internals.dagScheduler.getCurrentGraph().getNode("T-001")?.status).toBe("done");
  });

  it("③ tool-permission-denied 读类拒绝不推进阈值；写类拒绝仍记 unresolvedMutatingToolFailures 拦截文本假完成", async () => {
    const readSteps: ConstructorParameters<typeof ScriptedRuntime>[0] = [];
    for (let i = 0; i < 5; i += 1) {
      readSteps.push(...toolCallStep("readFile", "call-tpd-r-" + String(i), { filePath: "secret.md" }));
    }
    readSteps.push({ type: "finish", reason: "ambiguous", detail: "读被门禁拒绝" });
    const readResult = await runWorker({
      toolNames: ["readFile"],
      steps: readSteps,
      toolPort: errorToolPort("tool-permission-denied", "工具权限拒绝"),
    });
    expect(readResult.outcome.outcome).toBe("ambiguous");
    expect(readResult.counter.getConsecutiveFailureCount("readFile")).toBe(0);

    const writeSteps: ConstructorParameters<typeof ScriptedRuntime>[0] = [];
    for (let i = 0; i < 4; i += 1) {
      writeSteps.push(...toolCallStep("createProjectFile", "call-tpd-w-" + String(i), { filePath: "out.md", content: "x" }));
    }
    writeSteps.push({ type: "text", text: "文件已写好，任务完成。" });
    writeSteps.push({ type: "finish", reason: "success", detail: "完成" });
    const writeResult = await runWorker({
      toolNames: ["createProjectFile"],
      steps: writeSteps,
      toolPort: errorToolPort("tool-permission-denied", "越出写范围"),
    });
    // 阈值未触发（否则会是连续失败达到阈值）；但完成声明被未决写门禁拒绝
    expect(writeResult.outcome.outcome).toBe("failure");
    expect(writeResult.outcome.failureReason).toContain("完成声明与本地工具结果不一致");
    expect(writeResult.outcome.failureReason).toContain("createProjectFile");
    expect(writeResult.outcome.failureReason).not.toContain("连续失败达到阈值");
    expect(writeResult.counter.getConsecutiveFailureCount("createProjectFile")).toBe(0);
  });

  it("④ 真实工具内部错误连续达到阈值 ⇒ 仍按原语义收口「工具 X 连续失败达到阈值」", async () => {
    const steps: ConstructorParameters<typeof ScriptedRuntime>[0] = [
      ...toolCallStep("readFile", "call-real-1", { filePath: "a" }),
      ...toolCallStep("readFile", "call-real-2", { filePath: "b" }),
      { type: "finish", reason: "tool-failure-threshold", detail: "连续失败达到阈值" },
    ];
    const { outcome } = await runWorker({
      toolNames: ["readFile"],
      steps,
      toolPort: errorToolPort("tool-execution-failed", "磁盘内部错误"),
      threshold: 2,
    });
    expect(outcome.outcome).toBe("failure");
    expect(outcome.failureReason).toBe("工具 readFile 连续失败达到阈值");
  });
});

describe("V19-P1-2 B：L2 汇总 failureReason 取终态原因而非中途无关 tool-failure", () => {
  async function seedBlockedMissionSummary(missionId: string, extra: Record<string, unknown> = {}) {
    const missionDir = path.join(stateDirectory, "missions", missionId);
    await fs.mkdir(missionDir, { recursive: true });
    await fs.writeFile(
      path.join(missionDir, "summary.json"),
      JSON.stringify({
        schemaVersion: 1,
        missionId,
        mode: "assist",
        prompt: "子任务",
        createdAtIso: new Date().toISOString(),
        status: "blocked",
        statusUpdatedAtIso: new Date().toISOString(),
        ...extra,
      }),
      "utf8",
    );
  }

  it("① extractChildFailureReason 优先级：summary 字段 > terminalFailure model-note > 末条 tool-failure；done 仍返回 null", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      statusPollIntervalMilliseconds: 10,
    });
    try {
      const controller = (facade as unknown as {
        runtime: { controller: Record<string, unknown> };
      }).runtime.controller;
      const runHistoryStore = (controller as unknown as { options: { runHistoryStore: RunHistoryStore } }).options.runHistoryStore;
      const extract = (id: string, status: "done" | "cancelled" | "blocked") =>
        (
          controller as unknown as {
            extractChildFailureReason: (mid: string, st: "done" | "cancelled" | "blocked") => Promise<string | null>;
          }
        ).extractChildFailureReason(id, status);

      await seedBlockedMissionSummary("mission-unit-priority");
      const appendNote = async (id: string, eventId: string, kind: "tool-failure" | "model-note", payload: unknown, recordedAtIso: string) =>
        runHistoryStore.appendEvent({
          missionIdentifier: id,
          event: {
            eventIdentifier: eventId,
            kind,
            recordedAtIso,
            payloadJson: JSON.stringify(payload),
          },
        });

      await appendNote("mission-unit-priority", "tf-early", "tool-failure", { toolName: "readFile", failureReason: "早期某次 readFile 偶发失败" }, "2026-12-26T00:00:01.000Z");
      await appendNote(
        "mission-unit-priority",
        "tf-term-note",
        "model-note",
        { text: "工具 readFile 连续失败达到阈值", failureReason: "工具 readFile 连续失败达到阈值", terminalFailure: true },
        "2026-12-26T00:00:02.000Z",
      );
      // 故意把无关 tool-failure 放在 terminalFailure note 之后（更晚时间戳），仍须优先取终态原因
      await appendNote("mission-unit-priority", "tf-late-git", "tool-failure", { toolName: "gitReadonlyView", failureReason: "Ponder 只读 git 视图 status 失败" }, "2026-12-26T00:00:03.000Z");

      expect(await extract("mission-unit-priority", "blocked")).toContain("工具 readFile 连续失败达到阈值");
      expect(await extract("mission-unit-priority", "done")).toBeNull();

      // 无 terminalFailure note 时回退末条 tool-failure（保持既有回退语义）
      await seedBlockedMissionSummary("mission-unit-no-term");
      await appendNote("mission-unit-no-term", "tf-only-1", "tool-failure", { toolName: "readFile", failureReason: "早期 readFile 失败" }, "2026-12-26T00:00:01.000Z");
      await appendNote("mission-unit-no-term", "tf-only-2", "tool-failure", { toolName: "gitReadonlyView", failureReason: "Ponder 只读 git 视图 status 失败" }, "2026-12-26T00:00:02.000Z");
      expect(await extract("mission-unit-no-term", "blocked")).toContain("Ponder 只读 git 视图 status 失败");

      // summary 自身写了 failureReason 时最优先（既有行为）
      await seedBlockedMissionSummary("mission-unit-summary-first", { failureReason: "summary 明确失败原因", blockReason: "summary 明确失败原因" });
      expect(await extract("mission-unit-summary-first", "blocked")).toBe("summary 明确失败原因");
    } finally {
      await facade.shutdown();
    }
  });

  it("② 真实端到端：子 mission 因工具连续失败阈值收口 ⇒ summary 落 failureReason/blockReason，且上级提取到阈值原因而非中途无关 gitReadonlyView tool-failure", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      statusPollIntervalMilliseconds: 10,
    });
    try {
      const controller = (facade as unknown as { runtime: { controller: Record<string, unknown> } }).runtime.controller;
      const runHistoryStore = (controller as unknown as { options: { runHistoryStore: RunHistoryStore } }).options.runHistoryStore;
      const missionId = "mission-threshold-child-e2e";
      await seedBlockedMissionSummary(missionId, { status: "running" });

      await runHistoryStore.appendEvent({
        missionIdentifier: missionId,
        event: {
          eventIdentifier: "mid-git-tool-failure",
          kind: "tool-failure",
          recordedAtIso: new Date().toISOString(),
          payloadJson: JSON.stringify({ toolName: "gitReadonlyView", failureReason: "Ponder 只读 git 视图 status" }),
        },
      });

      const steps: ConstructorParameters<typeof ScriptedRuntime>[0] = [
        ...toolCallStep("readFile", "call-e2e-fail-1", { filePath: "x.txt" }),
        ...toolCallStep("readFile", "call-e2e-fail-2", { filePath: "y.txt" }),
        { type: "finish", reason: "tool-failure-threshold", detail: "连续失败达到阈值" },
      ];
      const workerRun = await runWorker({
        toolNames: ["readFile"],
        steps,
        toolPort: errorToolPort("tool-execution-failed", "模拟真实读取内部错误"),
        threshold: 2,
      });
      expect(workerRun.outcome.failureReason).toBe("工具 readFile 连续失败达到阈值");

      const orchestrator = new MissionOrchestrator({
        initialChain: {
          schemaVersion: 1,
          missionId,
          revision: 1,
          updatedAtIso: new Date().toISOString(),
          tasks: [{ ...makeTask(["readFile"]), status: "pending" }],
        },
        missionId,
        concurrency: 1,
        failureThreshold: 2,
        maxLoopIterations: 12,
        requireCompletionControlEvent: false,
        taskStore: {
          readTaskChain: async () => null,
          writeTaskChain: async () => {},
          updateTaskChain: async (_id: string, updater: (current: { revision: number } | null) => unknown) =>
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
          runHistoryStore,
        },
        onUserEscalation: () => {},
        onMissionFinished: async (status: "done" | "cancelled" | "blocked") => {
          await (
            controller as unknown as {
              finalizeMissionStatus: (mid: string, st: "done" | "cancelled" | "blocked", opts?: { bypassStandby?: boolean }) => Promise<void>;
            }
          ).finalizeMissionStatus(missionId, status, { bypassStandby: true });
        },
      } as never);

      const internals = orchestrator as unknown as {
        dagScheduler: { scheduleRound: () => Promise<unknown[]> };
        handleWorkerOutcome: (id: string, o: unknown, owner: string) => Promise<{ status: string }>;
        finishMission: (st: "done" | "cancelled" | "blocked") => Promise<void>;
      };
      await internals.dagScheduler.scheduleRound();
      await internals.handleWorkerOutcome("T-001", workerRun.outcome, "worker-v19-threshold");
      await internals.finishMission("blocked");

      await runHistoryStore.appendEvent({
        missionIdentifier: missionId,
        event: {
          eventIdentifier: "late-unrelated-git-tool-failure",
          kind: "tool-failure",
          recordedAtIso: new Date(Date.now() + 1000).toISOString(),
          payloadJson: JSON.stringify({
            toolName: "gitReadonlyView",
            failureReason: "Ponder 只读 git 视图 status",
          }),
        },
      });

      const summaryRaw = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(summaryRaw["status"]).toBe("blocked");
      expect(String(summaryRaw["failureReason"] ?? "")).toContain("工具 readFile 连续失败达到阈值");
      expect(String(summaryRaw["blockReason"] ?? "")).toContain("工具 readFile 连续失败达到阈值");

      const reason = await (
        controller as unknown as {
          extractChildFailureReason: (mid: string, st: "done" | "cancelled" | "blocked") => Promise<string | null>;
        }
      ).extractChildFailureReason(missionId, "blocked");
      expect(reason).toContain("工具 readFile 连续失败达到阈值");
      expect(reason ?? "").not.toContain("gitReadonlyView");

      const cancelMissionId = "mission-cancel-no-failure-fields";
      await seedBlockedMissionSummary(cancelMissionId, { status: "running" });
      await (
        controller as unknown as {
          finalizeMissionStatus: (mid: string, st: "done" | "cancelled" | "blocked", opts?: { bypassStandby?: boolean }) => Promise<void>;
        }
      ).finalizeMissionStatus(cancelMissionId, "cancelled", { bypassStandby: true });
      const cancelSummary = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "missions", cancelMissionId, "summary.json"), "utf8"),
      ) as Record<string, unknown>;
      expect(cancelSummary["status"]).toBe("cancelled");
      expect(cancelSummary).not.toHaveProperty("failureReason");
      expect(cancelSummary).not.toHaveProperty("blockReason");
    } finally {
      await facade.shutdown();
    }
  });
});
