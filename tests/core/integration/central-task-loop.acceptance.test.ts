import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CentralTaskClosureService } from "../../../packages/core/src/orchestration/central-task-closure-service.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";
import { CentralTaskRetryScheduler } from "../../../packages/core/src/orchestration/central-task-retry-scheduler.js";
import { buildCentralTaskStatus } from "../../../packages/core/src/orchestration/central-task-status.js";
import { ensureCentralTaskSeeded } from "../../../packages/core/src/orchestration/central-task-seed.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function task(taskId: string, dependsOn: string[] = []) {
  return {
    taskId,
    title: "任务 " + taskId,
    content: "内容 " + taskId,
    publisherId: "agent:publisher",
    priorityTier: 0,
    dependsOn,
    createdAtIso: "2026-12-11T00:00:00.000Z",
    externalReference: null,
  };
}

describe("中心任务循环验收（C8）", () => {
  it("① 播种 → 闭合 → 后继自动成为中心任务 → 全部闭合", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-loop-accept-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const owner = "agent-worker";
    const sequenceId = "central-agent-worker";
    const now = "2026-12-11T00:00:00.000Z";
    let id = 0;
    const service = new CentralTaskClosureService({
      store,
      nowIso: () => "2026-12-11T00:10:00.000Z",
      createIdentifier: () => "id-" + String(++id),
    });

    await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: now });
    const firstDocument = await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: 0,
      task: task("T-0"),
    });
    await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: firstDocument.revision,
      task: task("T-1", ["T-0"]),
    });
    await ensureCentralTaskSeeded({
      store,
      ownerAgentInstanceId: owner,
      sequenceId,
      nowIso: now,
      seed: {
        taskId: "T-0",
        title: "任务 T-0",
        content: "内容 T-0",
        publisherId: "agent:publisher",
        priorityTier: 0,
        dependsOn: [],
      },
    });

    let active = (await store.read(owner, sequenceId))?.nodes.find((node) => node.status === "active");
    expect(active?.taskId).toBe("T-0");
    let reply = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: (await store.read(owner, sequenceId))?.revision ?? 0,
      taskId: "T-0",
      summary: "完成",
      status: "completed",
    });
    let closed = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: reply.document.revision,
      request: {
        taskSequenceId: sequenceId,
        ownerAgentInstanceId: owner,
        centerTaskId: "T-0",
        expectedRevision: reply.document.revision,
        closureMode: "complete",
        summary: "完成",
        publisherReplyIdentifier: reply.reply.replyIdentifier,
      },
    });
    expect(closed.document.archive).toHaveLength(1);

    const claimed = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: closed.document.revision,
      nowIso: "2026-12-11T00:20:00.000Z",
    });
    expect(claimed.kind).toBe("claimed");
    if (claimed.kind !== "claimed") return;
    expect(claimed.taskId).toBe("T-1");
    active = claimed.document.nodes.find((node) => node.status === "active");
    expect(active?.taskId).toBe("T-1");
    expect(buildCentralTaskStatus(claimed.document).status).toBe("active");

    reply = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      taskId: "T-1",
      summary: "完成",
      status: "completed",
    });
    closed = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: reply.document.revision,
      request: {
        taskSequenceId: sequenceId,
        ownerAgentInstanceId: owner,
        centerTaskId: "T-1",
        expectedRevision: reply.document.revision,
        closureMode: "complete",
        summary: "完成",
        publisherReplyIdentifier: reply.reply.replyIdentifier,
      },
    });
    expect(buildCentralTaskStatus(closed.document).status).toBe("idle");
    expect(closed.document.archive).toHaveLength(2);
  });

  it("② retry-wait 保持中心任务唯一，定时唤醒后恢复", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-loop-retry-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const owner = "agent-worker";
    const sequenceId = "central-agent-worker";
    await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: "2026-12-11T00:00:00.000Z" });
    let document = await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: 0,
      task: task("T-1"),
    });
    const claimed = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: document.revision,
      nowIso: "2026-12-11T00:00:10.000Z",
    });
    if (claimed.kind !== "claimed") throw new Error("claim failed");
    document = await store.markRetryWait({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      taskId: "T-1",
      retryClass: "provider-quota",
      errorCode: "quota",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    expect(buildCentralTaskStatus(document).status).toBe("retry-wait");

    let now = "2026-12-11T00:00:00.000Z";
    const timers: Array<() => void> = [];
    const scheduler = new CentralTaskRetryScheduler({
      store,
      nowIso: () => now,
      timerPort: {
        setTimer: (callback) => {
          timers.push(callback);
          return callback;
        },
        clearTimer: () => undefined,
      },
    });
    await scheduler.schedule({
      ownerAgentInstanceId: owner,
      sequenceId,
      taskId: "T-1",
      nextAttemptAtIso: document.nodes[0]?.retryState?.nextAttemptAtIso ?? null,
    });
    now = "2026-12-11T05:00:00.000Z";
    timers[0]?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((await store.read(owner, sequenceId))?.nodes[0]?.status).toBe("active");
    scheduler.release();
  });
});
