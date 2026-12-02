import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { EnvironmentProposalStore } from "../../../packages/core/src/orchestration/environment-proposal-store.js";
import { InstalledEnvironmentCommandRunner } from "../../../packages/core/src/orchestration/installed-environment-command-runner.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function createApprovedProposal(projectRoot: string, state: string): Promise<void> {
  const store = new EnvironmentProposalStore({ stateDirectory: state });
  const installRoot = path.join(projectRoot, ".astarray", "envs", "proposal-1");
  await mkdir(installRoot, { recursive: true });
  await store.propose({
    projectIdentifier: "p",
    proposal: {
      proposalIdentifier: "proposal-1",
      capability: "media.video.transcode",
      isAppRecommendation: false,
      disclaimer: "Agent 提议，软件未验证版本适用性。",
      createdAtIso: "2026-12-03T00:00:00.000Z",
      recommendedOptionId: "option-a",
      options: [
        {
          optionId: "option-a",
          summary: "Agent 选择",
          whyNow: "来源",
          packageManager: "agent-selected",
          commands: ["install"],
          requestedVersion: "agent-selected",
          sourceUrls: ["https://example.com"],
          license: "unknown",
          downloadBytes: 0,
          risks: [],
          rollback: "uninstall",
        },
      ],
    },
  });
  await store.approve({
    proposalIdentifier: "proposal-1",
    projectIdentifier: "p",
    approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
    installRoot: ".astarray/envs/proposal-1",
    networkEndpoints: [],
    permissions: ["environment.install"],
    expiresAtIso: "2099-01-01T00:00:00.000Z",
    planIdentifier: "plan-1",
  });
}

describe("安装后命令编排", () => {
  it("① 只在已批准安装目录内运行 Agent 命令", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-env-command-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const state = path.join(base, "state");
    await createApprovedProposal(projectRoot, state);
    let observedWorkingDirectory = "";
    const runner = new InstalledEnvironmentCommandRunner({
      store: new EnvironmentProposalStore({ stateDirectory: state }),
      stateDirectory: state,
      runner: {
        run: async (input) => {
          observedWorkingDirectory = input.workingDirectory;
          return { exitCode: 0, stdout: "command-ok", stderr: "" };
        },
      },
    });
    const result = await runner.run({
      proposalIdentifier: "proposal-1",
      projectIdentifier: "p",
      projectRootPath: projectRoot,
      command: "agent command",
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("command-ok");
    expect(observedWorkingDirectory).toBe(path.join(projectRoot, ".astarray", "envs", "proposal-1"));
  });

  it("② 未批准或目录不存在时拒绝", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-env-command-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const state = path.join(base, "state");
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    await store.propose({
      projectIdentifier: "p",
      proposal: {
        proposalIdentifier: "proposal-1",
        capability: "x",
        isAppRecommendation: false,
        disclaimer: "d",
        createdAtIso: "2026-12-03T00:00:00.000Z",
        recommendedOptionId: "option-a",
        options: [
          {
            optionId: "option-a",
            summary: "Agent 选择",
            whyNow: "来源",
            packageManager: "agent-selected",
            commands: ["install"],
            requestedVersion: "agent-selected",
            sourceUrls: ["https://example.com"],
            license: "unknown",
            downloadBytes: 0,
            risks: [],
            rollback: "uninstall",
          },
        ],
      },
    });
    const runner = new InstalledEnvironmentCommandRunner({
      store,
      stateDirectory: state,
      runner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) },
    });
    await expect(
      runner.run({
        proposalIdentifier: "proposal-1",
        projectIdentifier: "p",
        projectRootPath: projectRoot,
        command: "agent command",
      }),
    ).rejects.toThrow(/未获批准/);
  });
});
