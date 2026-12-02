import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  EnvironmentProposalStore,
} from "../../../packages/core/src/orchestration/environment-proposal-store.js";
import type { EnvironmentProposal } from "../../../packages/core/src/orchestration/agent-environment-contract.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function makeProposal(): EnvironmentProposal {
  return {
    proposalIdentifier: "proposal-1",
    capability: "media.video.transcode",
    isAppRecommendation: false,
    disclaimer: "Agent 提议，软件未验证版本适用性。",
    createdAtIso: "2026-12-03T00:00:00.000Z",
    recommendedOptionId: "option-a",
    options: [
      {
        optionId: "option-a",
        summary: "Agent 当前选择",
        whyNow: "来源与理由",
        packageManager: "agent-selected",
        commands: ["install-cmd"],
        requestedVersion: "agent-selected",
        sourceUrls: ["https://example.com/doc"],
        license: "unknown",
        downloadBytes: 0,
        risks: ["需要网络"],
        rollback: "uninstall-cmd",
      },
    ],
  };
}

describe("EnvironmentProposalStore", () => {
  it("① 提案进入 pending，批准后生成 plan", async () => {
    const state = await mkdtemp(path.join(os.tmpdir(), "astarray-env-store-"));
    directories.push(state);
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    const pending = await store.propose({ proposal: makeProposal(), projectIdentifier: "p" });
    expect(pending.status).toBe("pending");
    expect((await store.list("p")).length).toBe(1);
    const approved = await store.approve({
      proposalIdentifier: "proposal-1",
      projectIdentifier: "p",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot: "project/.astarray/envs/a",
      networkEndpoints: ["https://example.com"],
      permissions: ["environment.install"],
      expiresAtIso: "2026-12-03T00:31:00.000Z",
      planIdentifier: "plan-1",
    });
    expect(approved.status).toBe("approved");
    expect(approved.installationPlan?.commands).toEqual(["install-cmd"]);
    await expect(
      store.approve({
        proposalIdentifier: "proposal-1",
        projectIdentifier: "p",
        approvedByUserAtIso: "2026-12-03T00:02:00.000Z",
        installRoot: "x",
        networkEndpoints: [],
        permissions: [],
        expiresAtIso: "2026-12-03T00:32:00.000Z",
        planIdentifier: "plan-2",
      }),
    ).rejects.toThrow(/已裁决/);
  });

  it("② 拒绝后没有 plan，不能重复裁决", async () => {
    const state = await mkdtemp(path.join(os.tmpdir(), "astarray-env-store-"));
    directories.push(state);
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    await store.propose({ proposal: makeProposal(), projectIdentifier: "p" });
    const rejected = await store.reject({
      proposalIdentifier: "proposal-1",
      projectIdentifier: "p",
      rejectedAtIso: "2026-12-03T00:01:00.000Z",
      reason: "用户拒绝",
    });
    expect(rejected.status).toBe("rejected");
    expect(rejected.installationPlan).toBeNull();
    await expect(
      store.reject({
        proposalIdentifier: "proposal-1",
        projectIdentifier: "p",
        rejectedAtIso: "2026-12-03T00:02:00.000Z",
        reason: "again",
      }),
    ).rejects.toThrow(/已裁决/);
  });

  it("③ 非法提案（软件推荐/无来源）不会落盘", async () => {
    const state = await mkdtemp(path.join(os.tmpdir(), "astarray-env-store-"));
    directories.push(state);
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    await expect(
      store.propose({
        proposal: { ...makeProposal(), isAppRecommendation: true as unknown as false },
        projectIdentifier: "p",
      }),
    ).rejects.toThrow(/isAppRecommendation/);
    const noSource = makeProposal();
    await expect(
      store.propose({
        proposal: { ...noSource, options: [{ ...noSource.options[0]!, sourceUrls: [] }] },
        projectIdentifier: "p",
      }),
    ).rejects.toThrow(/来源/);
  });
});
