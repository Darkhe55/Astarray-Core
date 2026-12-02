/**
 * B5（2026-12-03）：Worker 工具循环的失败→重试路径。
 *
 * 脚本运行时模拟“第一次命令失败、第二次重跑成功”；这里验证 Worker
 * 不会在第一次工具失败后就终止，而是继续下一轮工具调用。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AgentRuntime, TaskDependencyNode, ToolPort } from "../../../packages/core/src/core/types.js";
import { ToolFailureCounter } from "../../../packages/core/src/orchestration/failure-counter.js";
import { WorkerAgent } from "../../../packages/core/src/orchestration/worker-agent.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";

let workspaceRootPath: string;

beforeEach(async () => {
  workspaceRootPath = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-worker-debug-"));
});

afterEach(async () => {
  await fs.rm(workspaceRootPath, { recursive: true, force: true, maxRetries: 5 });
});

function makeTask(): TaskDependencyNode {
  return {
    id: "T-DEBUG",
    description: "运行命令并在失败后重跑",
    dependsOn: [],
    taskType: "code",
    toolNames: ["processExecution"],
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

describe("Worker 失败后重试", () => {
  it("① 第一次工具失败，Worker 继续第二轮并成功", async () => {
    const runtime = new ScriptedRuntime([
      {
        type: "tool-call",
        toolName: "processExecution",
        argumentsJson: JSON.stringify({ action: "start", command: "fail-first" }),
        callId: "call-1",
      },
      { type: "finish", reason: "tool-calls", detail: "第一次失败" },
      {
        type: "tool-call",
        toolName: "processExecution",
        argumentsJson: JSON.stringify({ action: "start", command: "retry" }),
        callId: "call-2",
      },
      { type: "finish", reason: "tool-calls", detail: "重试" },
      { type: "text", text: "已重跑成功" },
      { type: "finish", reason: "success", detail: "完成" },
    ]) as unknown as AgentRuntime;
    let calls = 0;
    const toolPort: ToolPort = {
      execute: async (_toolName, _argumentsJson, callId) => {
        calls += 1;
        if (calls === 1) {
          return {
            kind: "error",
            callId,
            errorCode: "execution-failed",
            errorMessage: "第一次执行失败",
            isIdempotencyConfirmed: true,
          } as never;
        }
        return {
          kind: "success",
          callId,
          outputText: "重跑成功",
          isSideEffectFree: false,
        };
      },
    } as ToolPort;
    const worker = new WorkerAgent({
      agentInstanceId: "worker-debug-1",
      missionId: "mission-debug",
      task: makeTask(),
      runtime,
      requireCompletionEvent: false,
      artifactWorkspaceRootPath: workspaceRootPath,
      toolPort,
      failureCounter: new ToolFailureCounter(),
      feedbackTransport: makeTransport(),
      maxLoopIterations: 6,
      buildPermissionExplanation: () => "说明",
    });
    const outcome = await worker.run();
    expect(calls).toBe(2);
    expect(outcome.outcome).toBe("success");
  });
});
