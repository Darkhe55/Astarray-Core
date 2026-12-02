import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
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

describe.skipIf(process.platform !== "win32")("C8 视频领域真实验收", () => {
  it("① 已批准环境内调用 ffmpeg 并探测版本", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "Low", "astarray-video-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const state = path.join(base, "state");
    const installRelative = path.join(".astarray", "envs", "proposal-video");
    const installAbsolute = path.join(projectRoot, installRelative);
    await mkdir(installAbsolute, { recursive: true });
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    await store.propose({
      projectIdentifier: "p",
      proposal: {
        proposalIdentifier: "proposal-video",
        capability: "video.transcode",
        isAppRecommendation: false,
        disclaimer: "Agent 提议，软件未验证版本适用性。",
        createdAtIso: "2026-12-03T00:00:00.000Z",
        recommendedOptionId: "option-a",
        options: [
          {
            optionId: "option-a",
            summary: "Agent 选择的视频工具",
            whyNow: "本机已有该工具，Agent 只做可用性探测",
            packageManager: "agent-selected",
            commands: ["agent-selected install or activate command"],
            requestedVersion: "agent-selected",
            sourceUrls: ["https://example.com/video-tool"],
            license: "agent-selected",
            downloadBytes: 0,
            risks: [],
            rollback: "agent-selected rollback",
          },
        ],
      },
    });
    await store.approve({
      proposalIdentifier: "proposal-video",
      projectIdentifier: "p",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot: installRelative,
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: "2099-01-01T00:00:00.000Z",
      planIdentifier: "plan-video",
    });
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "installed-video",
      toolchainVersion: "agent-selected",
      executableIdentifiers: { installer: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      allowedAbsoluteWorkingDirectories: [installAbsolute],
      resourcePolicy: { maximumCpuMilliseconds: 60_000, maximumMemoryBytes: 512 * 1024 * 1024, maximumProcessCount: 8, maximumDiskBytes: 256 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
    const ownership: ProcessExecutionOwnership = { projectIdentifier: "p", agentInstanceIdentifier: "agent-video", missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
    const runner = new InstalledEnvironmentCommandRunner({
      store,
      stateDirectory: state,
      runner: new ProcessExecutionInstallRunner({ controller, ownership, environmentIdentifier: "installed-video", executableIdentifier: "installer" }),
    });
    const result = await runner.run({
      proposalIdentifier: "proposal-video",
      projectIdentifier: "p",
      projectRootPath: projectRoot,
      command: "ffmpeg -version",
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toLowerCase()).toContain("ffmpeg version");
    const transcode = await runner.run({
      proposalIdentifier: "proposal-video",
      projectIdentifier: "p",
      projectRootPath: projectRoot,
      command: "ffmpeg -y -f lavfi -i color=c=red:s=64x64:d=1 -pix_fmt yuv420p out.mp4",
    });
    expect(transcode.exitCode).toBe(0);
    const output = await stat(path.join(installAbsolute, "out.mp4"));
    expect(output.size).toBeGreaterThan(0);
  });
});
