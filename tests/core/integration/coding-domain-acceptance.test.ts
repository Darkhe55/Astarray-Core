import { mkdir, mkdtemp, rm } from "node:fs/promises";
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
import { EnvironmentProposalStore } from "../../../packages/core/src/orchestration/environment-proposal-store.js";
import { InstalledEnvironmentCommandRunner } from "../../../packages/core/src/orchestration/installed-environment-command-runner.js";
import { ProcessExecutionInstallRunner } from "../../../packages/core/src/orchestration/process-execution-install-runner.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe.skipIf(process.platform !== "win32")("C8 编码领域验收", () => {
  it("① 批准环境后在安装目录真实运行 Agent 命令", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-coding-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const state = path.join(base, "state");
    await mkdir(projectRoot, { recursive: true });
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    await store.propose({
      projectIdentifier: "p",
      proposal: {
        proposalIdentifier: "proposal-coding",
        capability: "coding.command",
        isAppRecommendation: false,
        disclaimer: "Agent 提议，软件未验证版本适用性。",
        createdAtIso: "2026-12-03T00:00:00.000Z",
        recommendedOptionId: "option-a",
        options: [
          {
            optionId: "option-a",
            summary: "Agent 选择的命令环境",
            whyNow: "当前任务需要运行命令",
            packageManager: "agent-selected",
            commands: ["echo install-ok"],
            requestedVersion: "agent-selected",
            sourceUrls: ["https://example.com/source"],
            license: "unknown",
            downloadBytes: 0,
            risks: [],
            rollback: "remove directory",
          },
        ],
      },
    });
    await store.approve({
      proposalIdentifier: "proposal-coding",
      projectIdentifier: "p",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot: ".astarray/envs/proposal-coding",
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: "2099-01-01T00:00:00.000Z",
      planIdentifier: "plan-coding",
    });
    await mkdir(path.join(projectRoot, ".astarray", "envs", "proposal-coding"), { recursive: true });
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "installed-coding",
      toolchainVersion: "agent-selected",
      executableIdentifiers: { installer: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      allowedAbsoluteWorkingDirectories: [path.join(projectRoot, ".astarray", "envs", "proposal-coding")],
      resourcePolicy: { maximumCpuMilliseconds: 10_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
    const ownership: ProcessExecutionOwnership = { projectIdentifier: "p", agentInstanceIdentifier: "agent-coding", missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
    const runner = new InstalledEnvironmentCommandRunner({
      store,
      stateDirectory: state,
      runner: new ProcessExecutionInstallRunner({ controller, ownership, environmentIdentifier: "installed-coding", executableIdentifier: "installer" }),
    });
    const result = await runner.run({
      proposalIdentifier: "proposal-coding",
      projectIdentifier: "p",
      projectRootPath: projectRoot,
      command: "echo coding-ok",
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("coding-ok");
  });
});
