import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { EnvironmentProposalStore } from "../../../packages/core/src/orchestration/environment-proposal-store.js";
import { InstalledEnvironmentCommandRunner } from "../../../packages/core/src/orchestration/installed-environment-command-runner.js";

/**
 * C8 编排级领域矩阵。
 *
 * 这里验证的是：每个领域都能走同一条“Agent 提案 → 用户批准 → 安装目录内命令”
 * 的通用链路，并且没有硬编码包名/版本。
 *
 * 注意：这不是“该领域软件已真实安装”的证明；实际软件由 Agent 在运行时提案。
 */
const domains = [
  ["coding", "coding.command"],
  ["art", "art.image.edit"],
  ["visual", "visual.composition"],
  ["video", "video.transcode"],
  ["audio", "audio.process"],
  ["research", "research.compute"],
  ["education", "education.material"],
  ["office", "office.document"],
  ["browser", "browser.automation"],
] as const;

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe.each(domains)("C8 领域：%s", (domain, capability) => {
  it("走同一提案/批准/命令链路，不注入包名版本", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-domain-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const state = path.join(base, "state");
    await mkdir(projectRoot, { recursive: true });
    const proposalIdentifier = "proposal-" + domain;
    const installRoot = path.join(".astarray", "envs", proposalIdentifier);
    await mkdir(path.join(projectRoot, installRoot), { recursive: true });
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    await store.propose({
      projectIdentifier: "p",
      proposal: {
        proposalIdentifier,
        capability,
        isAppRecommendation: false,
        disclaimer: "Agent 提议，软件未验证版本适用性。",
        createdAtIso: "2026-12-03T00:00:00.000Z",
        recommendedOptionId: "option-a",
        options: [
          {
            optionId: "option-a",
            summary: "Agent 为 " + domain + " 选择的方案",
            whyNow: "Agent 调研结果",
            packageManager: "agent-selected",
            commands: ["agent-selected install"],
            requestedVersion: "agent-selected",
            sourceUrls: ["https://example.com/" + domain],
            license: "unknown",
            downloadBytes: 0,
            risks: [],
            rollback: "agent-selected rollback",
          },
        ],
      },
    });
    await store.approve({
      proposalIdentifier,
      projectIdentifier: "p",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot,
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: "2099-01-01T00:00:00.000Z",
      planIdentifier: "plan-" + domain,
    });
    const runner = new InstalledEnvironmentCommandRunner({
      store,
      stateDirectory: state,
      runner: {
        run: async (input) => ({
          exitCode: 0,
          stdout: domain + "-ok in " + input.workingDirectory,
          stderr: "",
        }),
      },
    });
    const result = await runner.run({
      proposalIdentifier,
      projectIdentifier: "p",
      projectRootPath: projectRoot,
      command: "agent-selected " + domain + " command",
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(domain + "-ok");
    expect(JSON.stringify(result)).not.toContain("recommended package");
  });
});
