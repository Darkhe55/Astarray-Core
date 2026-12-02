import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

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

describe.skipIf(process.platform !== "win32")("沙箱命令执行", () => {
  it("① 真实运行 cmd echo 并读取 stdout/退出码", async () => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-sandbox-"));
    directories.push(workspace);
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    expect(backend).not.toBeNull();
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "test-env",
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
      agentInstanceIdentifier: "agent-test",
      missionIdentifier: "mission-test",
      taskIdentifier: "task-test",
      attemptNumber: 1,
      authorizationRevision: 1,
    };
    const started = await controller.start({
      ownership,
      request: {
        environmentIdentifier: "test-env",
        executableIdentifier: "cmd",
        arguments: ["/c", "echo sandbox-ok"],
        workingDirectory: ".",
        timeoutMilliseconds: 15_000,
      },
    });
    expect(started.status === "queued" || started.status === "running" || started.status === "succeeded").toBe(true);
    let status = await controller.readStatus({
      requestingAgentInstanceIdentifier: "agent-test",
      executionId: started.executionId,
    });
    for (let attempt = 0; attempt < 60 && status.status !== "succeeded" && status.status !== "failed"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      status = await controller.readStatus({
        requestingAgentInstanceIdentifier: "agent-test",
        executionId: started.executionId,
      });
    }
    expect(status.status).toBe("succeeded");
    expect(status.exitCode).toBe(0);
    const output = await controller.readOutput({
      requestingAgentInstanceIdentifier: "agent-test",
      executionId: started.executionId,
      stream: "stdout",
      fromCursorBytes: 0,
    });
    expect(output.text).toContain("sandbox-ok");
  });
});
