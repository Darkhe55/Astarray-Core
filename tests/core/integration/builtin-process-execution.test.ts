import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import type { BuiltinToolExecutionContext } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import {
  ExecutionEnvironmentRegistry,
  type ProcessExecutionOwnership,
} from "../../../packages/core/src/execution/execution-contract.js";
import {
  InMemoryProcessExecutionStore,
  ProcessExecutionController,
} from "../../../packages/core/src/execution/process-execution-controller.js";
import { createPlatformSandboxExecutionBackend } from "../../../packages/core/src/execution/platform-sandbox-backend.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe.skipIf(process.platform !== "win32")("processExecution 工具", () => {
  it("① start → status → readOutput 真实执行", async () => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-exec-tool-"));
    directories.push(workspace);
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    expect(backend).not.toBeNull();
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "tool-env",
      toolchainVersion: "test-1",
      executableIdentifiers: { cmd: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      resourcePolicy: {
        maximumCpuMilliseconds: 10_000,
        maximumMemoryBytes: 256 * 1024 * 1024,
        maximumProcessCount: 4,
        maximumDiskBytes: 64 * 1024 * 1024,
      },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({
      environmentRegistry: registry,
      store: new InMemoryProcessExecutionStore(),
      sandboxBackend: backend,
    });
    const ownership: ProcessExecutionOwnership = {
      projectIdentifier: "project-test",
      agentInstanceIdentifier: "agent-exec",
      missionIdentifier: "mission-exec",
      taskIdentifier: "task-exec",
      attemptNumber: 1,
      authorizationRevision: 1,
    };
    const context = {
      workspaceBoundary: new WorkspaceBoundary(workspace),
      requestingAgentInstanceId: "agent-exec",
      processExecutionController: controller,
      processExecutionOwnership: ownership,
    } as unknown as BuiltinToolExecutionContext;
    const started = await executeBuiltinTool(
      "processExecution",
      JSON.stringify({
        action: "start",
        environmentIdentifier: "tool-env",
        executableIdentifier: "cmd",
        arguments: ["/c", "echo tool-ok"],
        workingDirectory: ".",
        timeoutMilliseconds: 15_000,
      }),
      context,
    );
    const executionId = String(JSON.parse(started.outputText)["executionId"] ?? "");
    expect(executionId).not.toBe("");
    let statusText = "";
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const status = await executeBuiltinTool(
        "processExecution",
        JSON.stringify({ action: "status", executionId }),
        context,
      );
      statusText = status.outputText;
      if (statusText.includes("\"succeeded\"") || statusText.includes("\"failed\"")) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(statusText).toContain("\"succeeded\"");
    const output = await executeBuiltinTool(
      "processExecution",
      JSON.stringify({ action: "readOutput", executionId, stream: "stdout" }),
      context,
    );
    expect(output.outputText).toContain("tool-ok");
  });

  it("② 超时终止并返回 timed-out", async () => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-exec-timeout-"));
    directories.push(workspace);
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "timeout-env",
      toolchainVersion: "test-1",
      executableIdentifiers: { cmd: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      resourcePolicy: { maximumCpuMilliseconds: 10_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
    const ownership: ProcessExecutionOwnership = { projectIdentifier: "p", agentInstanceIdentifier: "a", missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
    const started = await controller.start({ ownership, request: { environmentIdentifier: "timeout-env", executableIdentifier: "cmd", arguments: ["/c", "ping -n 10 127.0.0.1"], workingDirectory: ".", timeoutMilliseconds: 1000 } });
    let status = await controller.readStatus({ requestingAgentInstanceIdentifier: "a", executionId: started.executionId });
    for (let attempt = 0; attempt < 40 && status.status === "queued" || status.status === "running"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      status = await controller.readStatus({ requestingAgentInstanceIdentifier: "a", executionId: started.executionId });
    }
    expect(status.status).toBe("timed-out");
  });
});