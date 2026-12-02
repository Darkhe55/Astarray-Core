import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import {
  ExecutionEnvironmentRegistry,
  type ProcessExecutionOwnership,
} from "../../../packages/core/src/execution/execution-contract.js";
import {
  InMemoryProcessExecutionStore,
  ProcessExecutionController,
} from "../../../packages/core/src/execution/process-execution-controller.js";
import { createPlatformSandboxExecutionBackend } from "../../../packages/core/src/execution/platform-sandbox-backend.js";
import { executeApprovedInstallationPlan } from "../../../packages/core/src/orchestration/environment-installation-executor.js";
import type { EnvironmentProposalRecord } from "../../../packages/core/src/orchestration/environment-proposal-store.js";
import { ProcessExecutionInstallRunner } from "../../../packages/core/src/orchestration/process-execution-install-runner.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function approved(installRoot: string): EnvironmentProposalRecord {
  return {
    projectIdentifier: "p",
    status: "approved",
    decidedAtIso: "2026-12-03T00:01:00.000Z",
    rejectionReason: null,
    proposal: {
      proposalIdentifier: "proposal-low",
      capability: "coding.install",
      isAppRecommendation: false,
      disclaimer: "Agent 提议，软件未验证版本适用性。",
      createdAtIso: "2026-12-03T00:00:00.000Z",
      recommendedOptionId: "option-a",
      options: [],
    },
    installationPlan: {
      planIdentifier: "plan-low",
      proposalIdentifier: "proposal-low",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot,
      commands: ["echo installed>marker.txt"],
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: "2099-01-01T00:00:00.000Z",
    },
  };
}

describe.skipIf(process.platform !== "win32")("低完整性安装根", () => {
  it("① 标记 Low 后弱档安装命令可写文件", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-low-install-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const state = path.join(base, "state");
    const installRelative = path.join(".astarray", "envs", "a");
    const installAbsolute = path.join(projectRoot, installRelative);
    await mkdir(projectRoot, { recursive: true });
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "installer-low",
      toolchainVersion: "agent-selected",
      executableIdentifiers: { installer: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      allowedAbsoluteWorkingDirectories: [installAbsolute],
      resourcePolicy: { maximumCpuMilliseconds: 10_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
    const ownership: ProcessExecutionOwnership = { projectIdentifier: "p", agentInstanceIdentifier: "installer", missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
    const runner = new ProcessExecutionInstallRunner({ controller, ownership, environmentIdentifier: "installer-low", executableIdentifier: "installer" });
    const result = await executeApprovedInstallationPlan({
      record: approved(installRelative),
      projectRootPath: projectRoot,
      runner,
      stateDirectory: state,
      prepareInstallRoot: async (root) => {
        await new Promise<void>((resolve) => {
          execFile("icacls", [root, "/setintegritylevel", "(OI)(CI)Low"], { windowsHide: true }, () => resolve());
        });
      },
    });
    expect(result.status).toBe("succeeded");
    expect(await readFile(path.join(installAbsolute, "marker.txt"), "utf8")).toContain("installed");
  });
});
