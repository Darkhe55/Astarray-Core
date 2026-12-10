import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function setup(): Promise<{
  store: CentralTaskStore;
  base: string;
  owner: string;
  sequenceId: string;
  revision: number;
}> {
  const base = await mkdtemp(path.join(os.tmpdir(), "astarray-retry-"));
  directories.push(base);
  const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
  const owner = "agent-worker";
  const sequenceId = "sequence-main";
  await store.createSequence({
    ownerAgentInstanceId: owner,
    sequenceId,
    nowIso: "2026-12-11T00:00:00.000Z",
  });
  const document = await store.addTask({
    ownerAgentInstanceId: owner,
    sequenceId,
    expectedRevision: 0,
    task: {
      taskId: "T-1",
      title: "任务",
      content: "内容",
      publisherId: "agent:publisher",
      priorityTier: 0,
      dependsOn: [],
      createdAtIso: "2026-12-11T00:00:00.000Z",
      externalReference: null,
    },
  });
  const claimed = await store.claimNextCenterTask({
    ownerAgentInstanceId: owner,
    sequenceId,
    expectedRevision: document.revision,
    nowIso: "2026-12-11T00:00:10.000Z",
  });
  if (claimed.kind !== "claimed") throw new Error("claim failed");
  return { store, base, owner, sequenceId, revision: claimed.document.revision };
}

describe("C6 中心任务 retry-wait", () => {
  it("① 配额失败默认等 5 小时，期间不能抽取下一任务", async () => {
    const { store, owner, sequenceId, revision } = await setup();
    const waiting = await store.markRetryWait({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      taskId: "T-1",
      retryClass: "provider-quota",
      errorCode: "insufficient-balance",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    expect(waiting.nodes[0]?.status).toBe("retry-wait");
    expect(waiting.nodes[0]?.retryState?.nextAttemptAtIso).toBe("2026-12-11T05:00:00.000Z");

    const claim = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: waiting.revision,
      nowIso: "2026-12-11T01:00:00.000Z",
    });
    expect(claim.kind).toBe("retry-wait-exists");

    const early = await store.resumeRetry({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: waiting.revision,
      taskId: "T-1",
      wakeEvent: "now",
      nowIso: "2026-12-11T04:00:00.000Z",
    });
    expect(early.resumed).toBe(false);
    expect(early.reason).toBe("not-due");

    const due = await store.resumeRetry({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: waiting.revision,
      taskId: "T-1",
      wakeEvent: "now",
      nowIso: "2026-12-11T05:00:00.000Z",
    });
    expect(due.resumed).toBe(true);
    expect(due.document.nodes[0]?.status).toBe("active");
  });

  it("② 网络/配置失败只由对应事件唤醒", async () => {
    const { store, owner, sequenceId, revision } = await setup();
    const network = await store.markRetryWait({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      taskId: "T-1",
      retryClass: "transport-unavailable",
      errorCode: "ECONNRESET",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    const wrong = await store.resumeRetry({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: network.revision,
      taskId: "T-1",
      wakeEvent: "now",
      nowIso: "2026-12-11T01:00:00.000Z",
    });
    expect(wrong.resumed).toBe(false);
    expect(wrong.reason).toBe("waiting-network-restored");
    const restored = await store.resumeRetry({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: network.revision,
      taskId: "T-1",
      wakeEvent: "network-restored",
      nowIso: "2026-12-11T01:00:00.000Z",
    });
    expect(restored.resumed).toBe(true);
  });

  it("③ 永久错误不能进入自动重试", async () => {
    const { store, owner, sequenceId, revision } = await setup();
    await expect(
      store.markRetryWait({
        ownerAgentInstanceId: owner,
        sequenceId,
        expectedRevision: revision,
        taskId: "T-1",
        retryClass: "permission",
        errorCode: "permission-denied",
        attemptCount: 1,
        nowIso: "2026-12-11T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ errorCode: "central-task-invalid-closure" });
  });

  it("④ 重启后 retry-wait 与下次时间保留", async () => {
    const { store, base, owner, sequenceId, revision } = await setup();
    await store.markRetryWait({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      taskId: "T-1",
      retryClass: "configuration-missing",
      errorCode: "provider-config-missing",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    const reopened = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const document = await reopened.read(owner, sequenceId);
    expect(document?.nodes[0]?.status).toBe("retry-wait");
    expect(document?.nodes[0]?.retryState?.retryClass).toBe("configuration-missing");
    expect(document?.nodes[0]?.retryState?.nextAttemptAtIso).toBeNull();
  });
});
