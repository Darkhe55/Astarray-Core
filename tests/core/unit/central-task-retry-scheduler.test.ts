import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CentralTaskRetryScheduler } from "../../../packages/core/src/orchestration/central-task-retry-scheduler.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("C7 retry 唤醒调度", () => {
  it("① 配额 5 小时后定时唤醒", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-retry-scheduler-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const owner = "agent-worker";
    const sequenceId = "sequence-main";
    await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: "2026-12-11T00:00:00.000Z" });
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
    const waiting = await store.markRetryWait({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      taskId: "T-1",
      retryClass: "provider-quota",
      errorCode: "quota",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });

    let now = "2026-12-11T00:00:00.000Z";
    const timers: Array<{ callback: () => void; delay: number; cleared: boolean }> = [];
    const scheduler = new CentralTaskRetryScheduler({
      store,
      nowIso: () => now,
      timerPort: {
        setTimer: (callback, delay) => {
          const timer = { callback, delay, cleared: false };
          timers.push(timer);
          return timer;
        },
        clearTimer: (handle) => {
          (handle as { cleared: boolean }).cleared = true;
        },
      },
    });
    await scheduler.schedule({
      ownerAgentInstanceId: owner,
      sequenceId,
      taskId: "T-1",
      nextAttemptAtIso: waiting.nodes[0]?.retryState?.nextAttemptAtIso ?? null,
    });
    expect(timers).toHaveLength(1);
    expect(timers[0]?.delay).toBe(5 * 60 * 60 * 1000);

    now = "2026-12-11T05:00:00.000Z";
    timers[0]?.callback();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await store.read(owner, sequenceId))?.nodes[0]?.status).toBe("active");
    scheduler.release();
  });

  it("② 网络恢复立即唤醒并清理计时器", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-retry-network-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const owner = "agent-worker";
    const sequenceId = "sequence-main";
    await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: "2026-12-11T00:00:00.000Z" });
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
    await store.markRetryWait({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      taskId: "T-1",
      retryClass: "transport-unavailable",
      errorCode: "ECONNRESET",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    const scheduler = new CentralTaskRetryScheduler({ store });
    const result = await scheduler.notifyNetworkRestored({ ownerAgentInstanceId: owner, sequenceId, taskId: "T-1" });
    expect(result.resumed).toBe(true);
    expect((await store.read(owner, sequenceId))?.nodes[0]?.status).toBe("active");
    scheduler.release();
  });
});
