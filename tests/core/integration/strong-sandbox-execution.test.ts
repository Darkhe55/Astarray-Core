import { mkdtemp, rm } from "node:fs/promises";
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
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe.skipIf(process.platform !== "win32")("强档 AppContainer 执行", () => {
  it("① project-test 的 AppContainer profile 可真实运行命令", async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), "astarray-strong-"));
    directories.push(workspace);
    const installDirectory = path.join(process.env["LOCALAPPDATA"] ?? "", "Programs", "Astarray");
    const applicationRootPath = path.join(installDirectory, "resources", "app");
    const previousWorkingDirectory = process.cwd();
    process.chdir(installDirectory);
    try {
    const backend = createPlatformSandboxExecutionBackend({ applicationRootPath });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "strong-env",
      toolchainVersion: "test-1",
      executableIdentifiers: { cmd: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      resourcePolicy: { maximumCpuMilliseconds: 10_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
    const ownership: ProcessExecutionOwnership = { projectIdentifier: "project-test", agentInstanceIdentifier: "agent-strong", missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
    const started = await controller.start({
      ownership,
      request: {
        environmentIdentifier: "strong-env",
        executableIdentifier: "cmd",
        arguments: ["/c", "echo strong-ok"],
        workingDirectory: ".",
        timeoutMilliseconds: 15_000,
      },
    });
    let status = await controller.readStatus({ requestingAgentInstanceIdentifier: "agent-strong", executionId: started.executionId });
    for (let attempt = 0; attempt < 40 && status.status !== "succeeded" && status.status !== "failed"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      status = await controller.readStatus({ requestingAgentInstanceIdentifier: "agent-strong", executionId: started.executionId });
    }
    expect(status.status, JSON.stringify(status)).toBe("succeeded");
    const output = await controller.readOutput({ requestingAgentInstanceIdentifier: "agent-strong", executionId: started.executionId, stream: "stdout", fromCursorBytes: 0 });
    expect(output.text).toContain("strong-ok");
    } finally {
      process.chdir(previousWorkingDirectory);
    }
  });
});
