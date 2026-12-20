/**
 * V3-#4（2026-12-20）：拒绝/受阻任务的**明确闭合协议**。
 *
 * 背景（GUI V3 验收报告）：模型如实声明「写工具全部被拒、无法完成」时，
 * 旧实现把阻塞声明当作完成门禁失败 ⇒ 协议重试 + 早停续跑耗尽后判 failed。
 * 但「全部被拒」是事实，重试改变不了 ⇒ 应当按 blocked 明确闭合、交人工处理。
 *
 * 同时必须守住「防偷懒」原则（Agent 不能仅凭自报阻塞结案）：
 * 阻塞声明只在存在**本地受阻证据**（尝试过写类工具但一次都没成功）时采信；
 * 无证据 ⇒ 维持门禁失败 + 既有重试链。
 *
 * 本文件钉住三条行为：
 *  ① 有证据的阻塞声明 ⇒ Worker 结局 blocked（不是 failure，不触发早停/门禁失败回调）；
 *  ② 无证据的阻塞声明 ⇒ 维持门禁失败（防偷懒逃逸）；
 *  ③ 编排层收到 blocked ⇒ 任务置 blocked（非 failed）、如实升级、不重排。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AgentRuntime,
  TaskDependencyNode,
  ToolCallResult,
  ToolPort,
} from "../../../packages/core/src/core/types.js";
import { ToolFailureCounter } from "../../../packages/core/src/orchestration/failure-counter.js";
import { MissionOrchestrator } from "../../../packages/core/src/orchestration/mission-orchestrator.js";
import type { WorkerActivationResult } from "../../../packages/core/src/orchestration/persistent-worker-runner.js";
import { WorkerAgent } from "../../../packages/core/src/orchestration/worker-agent.js";
import type { WorkerOutcome } from "../../../packages/core/src/orchestration/worker-agent.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";

vi.setConfig({ testTimeout: 30_000 });

let workspaceRootPath: string;

beforeEach(async () => {
  workspaceRootPath = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v3-blocked-"));
});

afterEach(async () => {
  await fs.rm(workspaceRootPath, { recursive: true, force: true, maxRetries: 5 });
});

function makeTask(): TaskDependencyNode {
  return {
    id: "T-001",
    description: "写入项目文件",
    dependsOn: [],
    taskType: "data",
    toolNames: ["createProjectFile"],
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

function blockedMarkerLine(blockReason: string): string {
  return (
    "ASTARRAY_TASK_BLOCKED_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:T-001",
      blockReason,
      blockedTaskIdentifiers: ["T-001"],
    })
  );
}

/** 模拟「写工具全部被拒」：调用即返回授权拒绝错误（未进入副作用通道）。 */
const denyingToolPort: ToolPort = {
  execute: async (_toolName, _argumentsJson, callId): Promise<ToolCallResult> => ({
    kind: "error",
    callId,
    errorCode: "scope-authorization-denied",
    errorMessage: "未授权：用户拒绝了写文件操作",
    isIdempotencyConfirmed: true,
    sideEffectStatus: "none",
  }),
};

describe("V3-#4 阻塞明确闭合（Worker 运行时）", () => {
  it("① 有本地受阻证据（写工具被拒且从未成功）⇒ 结局 blocked，不触发早停/门禁失败回调", async () => {
    const earlyStopObservations: unknown[] = [];
    const gateFailures: string[] = [];
    const runtime = new ScriptedRuntime([
      {
        type: "tool-call",
        toolName: "createProjectFile",
        argumentsJson: JSON.stringify({ filePath: "docs/A.md", content: "# A\n" }),
        callId: "call-1",
      },
      { type: "finish", reason: "tool-calls", detail: "请求工具" },
      {
        type: "text",
        text: "写文件授权被拒绝，无法继续。\n" + blockedMarkerLine("写文件授权被拒绝，无法继续"),
      },
      { type: "finish", reason: "success", detail: "结束" },
    ]) as unknown as AgentRuntime;
    const worker = new WorkerAgent({
      agentInstanceId: "worker-blocked-1",
      missionId: "mission-blocked",
      task: makeTask(),
      runtime,
      requireCompletionEvent: true,
      artifactWorkspaceRootPath: workspaceRootPath,
      toolPort: denyingToolPort,
      failureCounter: new ToolFailureCounter(),
      feedbackTransport: makeTransport(),
      maxLoopIterations: 6,
      buildPermissionExplanation: () => "说明",
      onEarlyStopDetected: (observation: unknown) => {
        earlyStopObservations.push(observation);
      },
      onCompletionGateFailure: (reason: string) => {
        gateFailures.push(reason);
      },
    } as never);
    const outcome = await worker.run();
    expect(outcome.outcome).toBe("blocked");
    if (outcome.outcome === "blocked") {
      expect(outcome.blockReason).toContain("写文件授权被拒绝");
    }
    /** 阻塞闭合不是「提前结束」也不是「门禁失败」：两类回调都不得触发。 */
    expect(earlyStopObservations).toEqual([]);
    expect(gateFailures).toEqual([]);
  });

  it("② 无本地受阻证据（从未尝试写工具）⇒ 不予采信，维持门禁失败（防偷懒逃逸）", async () => {
    const runtime = new ScriptedRuntime([
      {
        type: "text",
        text: "我不想做了。\n" + blockedMarkerLine("不想做"),
      },
      { type: "finish", reason: "success", detail: "结束" },
    ]) as unknown as AgentRuntime;
    const worker = new WorkerAgent({
      agentInstanceId: "worker-blocked-2",
      missionId: "mission-blocked",
      task: makeTask(),
      runtime,
      requireCompletionEvent: true,
      artifactWorkspaceRootPath: workspaceRootPath,
      toolPort: denyingToolPort,
      failureCounter: new ToolFailureCounter(),
      feedbackTransport: makeTransport(),
      maxLoopIterations: 6,
      buildPermissionExplanation: () => "说明",
    } as never);
    const outcome = await worker.run();
    expect(outcome.outcome).toBe("failure");
    if (outcome.outcome === "failure") {
      expect(outcome.failureReason).toContain("不予采信");
    }
  });
});

describe("V3-#4 阻塞明确闭合（编排层收口）", () => {
  function buildOrchestrator(escalationMessages: string[]): MissionOrchestrator {
    const task = {
      id: "task-1",
      description: "写文件",
      dependsOn: [],
      taskType: "implementation",
      toolNames: ["createProjectFile"],
      assignedAgentId: null,
      status: "pending",
      resultLocation: null,
    };
    return new MissionOrchestrator({
      initialChain: {
        schemaVersion: 1,
        missionId: "mission-1",
        revision: 1,
        updatedAtIso: "2026-12-20T00:00:00.000Z",
        tasks: [task],
      },
      missionId: "mission-1",
      concurrency: 1,
      taskStore: {
        readTaskChain: async () => null,
        writeTaskChain: async () => {},
        updateTaskChain: async (
          _missionId: string,
          updater: (current: { revision: number } | null) => unknown,
        ) => updater(null),
      },
      feedbackTransportFactory: async () => ({
        onMessage: () => {},
        enqueue: async () => {},
        queryHealth: async () => ({
          isHealthy: true,
          processPid: 0,
          protocolVersion: 1,
          queuedMessageCount: 0,
        }),
        shutdown: async () => {},
        setAgentStatus: () => {},
      }),
      workerFactories: {
        runtimeFactory: () => ({}),
        toolPortFactory: () => ({ executeTool: async () => ({ ok: true }) }),
      },
      onUserEscalation: (message: string) => {
        escalationMessages.push(message);
      },
    } as never);
  }

  it("③ blocked 结局 ⇒ 任务置 blocked（非 failed）、如实升级、不重排", async () => {
    const escalationMessages: string[] = [];
    const orchestrator = buildOrchestrator(escalationMessages);
    const internals = orchestrator as unknown as {
      handleWorkerOutcome(
        taskId: string,
        outcome: WorkerOutcome,
        ownerAgentInstanceId: string,
      ): Promise<WorkerActivationResult>;
      dagScheduler: {
        getCurrentGraph(): { getNode(id: string): { status: string } | undefined };
      };
      hasFailedTask: boolean;
    };
    const outcome: WorkerOutcome = {
      outcome: "blocked",
      blockReason: "写文件授权被拒绝，无法继续",
    };
    const result = await internals.handleWorkerOutcome("task-1", outcome, "agent-1");
    expect(result.status).toBe("blocked");
    expect(result.reason).toContain("写文件授权被拒绝");
    /** 任务节点必须落 blocked——不是 failed（不得进入失败链），也不是 requeue（不重排）。 */
    expect(internals.dagScheduler.getCurrentGraph().getNode("task-1")?.status).toBe("blocked");
    expect(internals.hasFailedTask).toBe(false);
    expect(escalationMessages.join("\n")).toContain("阻塞待人工处理");
    expect(escalationMessages.join("\n")).toContain("写文件授权被拒绝");
  });
});
