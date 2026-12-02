import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AgentRuntime, TaskDependencyNode, ToolCallResult, ToolPort } from "../../../packages/core/src/core/types.js";
import {
  ExecutionEnvironmentRegistry,
  type ProcessExecutionOwnership,
} from "../../../packages/core/src/execution/execution-contract.js";
import {
  InMemoryProcessExecutionStore,
  ProcessExecutionController,
} from "../../../packages/core/src/execution/process-execution-controller.js";
import { createPlatformSandboxExecutionBackend } from "../../../packages/core/src/execution/platform-sandbox-backend.js";
import { ToolFailureCounter } from "../../../packages/core/src/orchestration/failure-counter.js";
import { WorkerAgent } from "../../../packages/core/src/orchestration/worker-agent.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import type { BuiltinToolExecutionContext } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";

let workspaceRootPath: string;

beforeEach(async () => {
  workspaceRootPath = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-worker-strong-"));
});

afterEach(async () => {
  await fs.rm(workspaceRootPath, { recursive: true, force: true, maxRetries: 5 });
});

function makeTask(): TaskDependencyNode {
  return {
    id: "T-STRONG",
    description: "在强档沙箱执行命令",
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
    queryHealth: async () => ({ isHealthy: true, processPid: 0, protocolVersion: 1, queuedMessageCount: 0 }),
    shutdown: async () => {},
    setAgentStatus: () => {},
    onMessage: () => {},
  } as never;
}

describe.skipIf(process.platform !== "win32")("Worker × 强档沙箱", () => {
  it("① Worker 通过 processExecution 在强档 AppContainer 执行命令", async () => {
    const installDirectory = path.join(process.env["LOCALAPPDATA"] ?? "", "Programs", "Astarray");
    const previousWorkingDirectory = process.cwd();
    process.chdir(installDirectory);
    try {
      const registry = new ExecutionEnvironmentRegistry();
      registry.register({
        environmentIdentifier: "worker-strong",
        toolchainVersion: "test-1",
        executableIdentifiers: { cmd: "C:\\Windows\\System32\\cmd.exe" },
        allowedInputProjectRelativePrefixes: ["."],
        allowedOutputProjectRelativePrefixes: ["."],
        resourcePolicy: { maximumCpuMilliseconds: 10_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
        isNetworkAllowed: false,
      });
      const controller = new ProcessExecutionController({
        environmentRegistry: registry,
        store: new InMemoryProcessExecutionStore(),
        sandboxBackend: createPlatformSandboxExecutionBackend({
          applicationRootPath: path.join(installDirectory, "resources", "app"),
        }),
      });
      const ownership: ProcessExecutionOwnership = { projectIdentifier: "project-test", agentInstanceIdentifier: "worker-strong", missionIdentifier: "mission-strong", taskIdentifier: "T-STRONG", attemptNumber: 1, authorizationRevision: 1 };
      const context = {
        workspaceBoundary: new WorkspaceBoundary(workspaceRootPath),
        requestingAgentInstanceId: "worker-strong",
        processExecutionController: controller,
        processExecutionOwnership: ownership,
      } as unknown as BuiltinToolExecutionContext;
      let startedExecutionId = "";
      const toolPort: ToolPort = {
        execute: async (_toolName, argumentsJson, callId): Promise<ToolCallResult> => {
          try {
            const result = await executeBuiltinTool("processExecution", argumentsJson, context);
            const parsed = JSON.parse(result.outputText) as { executionId?: string };
            startedExecutionId = parsed.executionId ?? "";
            return { kind: "success", callId, outputText: result.outputText, isSideEffectFree: false };
          } catch (error) {
            return {
              kind: "error",
              callId,
              errorCode: "process-execution-failed",
              errorMessage: error instanceof Error ? error.message : String(error),
              isIdempotencyConfirmed: false,
            };
          }
        },
      };
      const runtime = new ScriptedRuntime([
        {
          type: "tool-call",
          toolName: "processExecution",
          argumentsJson: JSON.stringify({
            action: "start",
            environmentIdentifier: "worker-strong",
            executableIdentifier: "cmd",
            arguments: ["/c", "echo worker-strong-ok"],
            workingDirectory: ".",
            timeoutMilliseconds: 15_000,
          }),
          callId: "call-strong-1",
        },
        { type: "finish", reason: "tool-calls", detail: "启动命令" },
        { type: "text", text: "命令已启动" },
        { type: "finish", reason: "success", detail: "完成" },
      ]) as unknown as AgentRuntime;
      const worker = new WorkerAgent({
        agentInstanceId: "worker-strong",
        missionId: "mission-strong",
        task: makeTask(),
        runtime,
        requireCompletionEvent: false,
        artifactWorkspaceRootPath: workspaceRootPath,
        toolPort,
        failureCounter: new ToolFailureCounter(),
        feedbackTransport: makeTransport(),
        maxLoopIterations: 4,
        buildPermissionExplanation: () => "说明",
      });
      const outcome = await worker.run();
      expect(outcome.outcome).toBe("success");
      expect(startedExecutionId).not.toBe("");
      let status = await controller.readStatus({ requestingAgentInstanceIdentifier: "worker-strong", executionId: startedExecutionId });
      for (let attempt = 0; attempt < 40 && status.status !== "succeeded" && status.status !== "failed"; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        status = await controller.readStatus({ requestingAgentInstanceIdentifier: "worker-strong", executionId: startedExecutionId });
      }
      expect(status.status).toBe("succeeded");
      const output = await controller.readOutput({ requestingAgentInstanceIdentifier: "worker-strong", executionId: startedExecutionId, stream: "stdout", fromCursorBytes: 0 });
      expect(output.text).toContain("worker-strong-ok");
    } finally {
      process.chdir(previousWorkingDirectory);
    }
  });
});
