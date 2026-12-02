import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  ExecutionEnvironmentRegistry,
  type ProcessExecutionOwnership,
} from "../../../packages/core/src/execution/execution-contract.js";
import {
  InMemoryProcessExecutionStore,
  ProcessExecutionController,
} from "../../../packages/core/src/execution/process-execution-controller.js";
import { createPlatformSandboxExecutionBackend } from "../../../packages/core/src/execution/platform-sandbox-backend.js";

describe.skipIf(process.platform !== "win32")("debug repeated execution", () => {
  it("① 失败后重跑成功", async () => {
    const workspace = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-repeat-"));
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "debug-env",
      toolchainVersion: "test-1",
      executableIdentifiers: { cmd: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      resourcePolicy: { maximumCpuMilliseconds: 10000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
    const ownership: ProcessExecutionOwnership = { projectIdentifier: "p", agentInstanceIdentifier: "a", missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
    const results = [];
    for (const [index, args] of [["/c", "exit 1"], ["/c", "echo fixed-content"]].entries()) {
      const started = await controller.start({ ownership, request: { environmentIdentifier: "debug-env", executableIdentifier: "cmd", arguments: args as string[], workingDirectory: ".", timeoutMilliseconds: 15000 } });
      let status = await controller.readStatus({ requestingAgentInstanceIdentifier: "a", executionId: started.executionId });
      for (let i = 0; i < 40 && status.status !== "succeeded" && status.status !== "failed"; i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        status = await controller.readStatus({ requestingAgentInstanceIdentifier: "a", executionId: started.executionId });
      }
      const out = await controller.readOutput({ requestingAgentInstanceIdentifier: "a", executionId: started.executionId, stream: "stdout", fromCursorBytes: 0 }).catch((e) => ({ text: String(e) }));
      const err = await controller.readOutput({ requestingAgentInstanceIdentifier: "a", executionId: started.executionId, stream: "stderr", fromCursorBytes: 0 }).catch((e) => ({ text: String(e) }));
      results.push({ status, out: out.text, err: err.text });
    }
    expect(results[0]?.status.status).toBe("failed");
    expect(results[0]?.status.exitCode).not.toBe(0);
    expect(results[1]?.status.status).toBe("succeeded");
    expect(results[1]?.status.exitCode).toBe(0);
    expect(results[1]?.out).toContain("fixed-content");
    await fs.rm(workspace, { recursive: true, force: true });
  });
});
