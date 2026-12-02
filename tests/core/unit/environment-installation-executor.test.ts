import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { executeApprovedInstallationPlan } from "../../../packages/core/src/orchestration/environment-installation-executor.js";
import type { EnvironmentProposalRecord } from "../../../packages/core/src/orchestration/environment-proposal-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function approvedRecord(overrides: Partial<EnvironmentProposalRecord> = {}): EnvironmentProposalRecord {
  return {
    projectIdentifier: "p",
    status: "approved",
    decidedAtIso: "2026-12-03T00:01:00.000Z",
    rejectionReason: null,
    proposal: {
      proposalIdentifier: "proposal-1",
      capability: "media.video.transcode",
      isAppRecommendation: false,
      disclaimer: "Agent 提议，软件未验证版本适用性。",
      createdAtIso: "2026-12-03T00:00:00.000Z",
      recommendedOptionId: "option-a",
      options: [],
    },
    installationPlan: {
      planIdentifier: "plan-1",
      proposalIdentifier: "proposal-1",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot: "project/.astarray/envs/a",
      commands: ["agent install command"],
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: "2099-01-01T00:00:00.000Z",
    },
    ...overrides,
  };
}

describe("通用安装执行器", () => {
  it("① 只执行已批准且未过期的计划，并记录审计", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-install-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    await rm(projectRoot, { recursive: true, force: true });
    const { mkdir } = await import("node:fs/promises");
    await mkdir(projectRoot, { recursive: true });
    let preparedRoot = "";
    const record = await executeApprovedInstallationPlan({
      prepareInstallRoot: async (root) => { preparedRoot = root; },
      record: approvedRecord(),
      projectRootPath: projectRoot,
      stateDirectory: path.join(base, "state"),
      runner: {
        run: async () => ({ exitCode: 0, stdout: "ok", stderr: "" }),
      },
    });
    expect(record.status).toBe("succeeded");
    expect(preparedRoot).toBe(record.installRoot);
    expect(record.commands).toHaveLength(1);
    const saved = JSON.parse(
      await readFile(
        path.join(base, "state", "environments", "installations", "plan-1.json"),
        "utf8",
      ),
    );
    expect(saved.status).toBe("succeeded");
    expect(saved.commands[0].stdout).toBe("ok");
  });

  it("② 未批准/过期/失败命令均拒绝或停止", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-install-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(projectRoot, { recursive: true });
    const runner = {
      run: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
    };
    await expect(
      executeApprovedInstallationPlan({
        record: approvedRecord({ status: "pending" }),
        projectRootPath: projectRoot,
        stateDirectory: path.join(base, "state"),
        runner,
      }),
    ).rejects.toThrow(/未获用户批准/);
    await expect(
      executeApprovedInstallationPlan({
        record: approvedRecord({
          installationPlan: {
            ...approvedRecord().installationPlan!,
            expiresAtIso: "2000-01-01T00:00:00.000Z",
          },
        }),
        projectRootPath: projectRoot,
        stateDirectory: path.join(base, "state"),
        runner,
      }),
    ).rejects.toThrow(/过期/);
    const failed = await executeApprovedInstallationPlan({
      record: approvedRecord({
        installationPlan: {
          ...approvedRecord().installationPlan!,
          commands: ["fail-command", "never-run"],
        },
      }),
      projectRootPath: projectRoot,
      stateDirectory: path.join(base, "state"),
      runner: { run: async () => ({ exitCode: 7, stdout: "", stderr: "boom" }) },
    });
    expect(failed.status).toBe("failed");
    expect(failed.commands).toHaveLength(1);
    expect(failed.failureReason).toContain("7");
  });
});
