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
    /**
     * resume 是"点火后异步落盘"（互斥锁 + 原子写，回调内 void 掉 Promise），
     * 单个 setTimeout(0) 在并行负载下等不到写完 ⇒ 有界轮询代替固定等待。
     */
    let resumed = false;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if ((await store.read(owner, sequenceId))?.nodes[0]?.status === "active") {
        resumed = true;
        break;
      }
    }
    expect(resumed).toBe(true);
    scheduler.release();
  });

  it("③ 顺延 → 循环跳过 → 他任务完成重置 → 重新激活并完成", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-loop-defer-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const owner = "agent-worker";
    const sequenceId = "central-agent-worker";
    let id = 0;
    let tick = 0;
    const nowIso = () =>
      "2026-12-12T00:00:" + String(++tick).padStart(2, "0") + ".000Z";
    const service = new CentralTaskClosureService({
      store,
      nowIso,
      createIdentifier: () => "id-" + String(++id),
    });
    await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: nowIso() });
    let document = await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: 0,
      task: task("T-1"),
    });
    await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: document.revision,
      task: task("T-2"),
    });

    const closeActive = async (
      mode: "complete" | "defer",
    ): Promise<void> => {
      const current = await store.read(owner, sequenceId);
      const active = current?.nodes.find((node) => node.status === "active");
      if (current === null || active === undefined) throw new Error("没有 active 中心任务");
      const replied = await service.replyToTaskPublisher({
        ownerAgentInstanceId: owner,
        sequenceId,
        expectedRevision: current.revision,
        taskId: active.taskId,
        summary: mode === "complete" ? "完成" : "条件不足",
        status: mode === "complete" ? "completed" : "deferred",
      });
      await service.closeCentralTask({
        ownerAgentInstanceId: owner,
        sequenceId,
        expectedRevision: replied.document.revision,
        request: {
          taskSequenceId: sequenceId,
          ownerAgentInstanceId: owner,
          centerTaskId: active.taskId,
          expectedRevision: replied.document.revision,
          closureMode: mode,
          summary: mode === "complete" ? "完成" : "条件不足",
          publisherReplyIdentifier: replied.reply.replyIdentifier,
          ...(mode === "defer"
            ? { deferredPosition: "next" as const, blockReason: "等待外部条件" }
            : {}),
        },
      });
    };
    const claimNext = async () => {
      const current = await store.read(owner, sequenceId);
      return await store.claimNextCenterTask({
        ownerAgentInstanceId: owner,
        sequenceId,
        expectedRevision: current?.revision ?? 0,
        nowIso: nowIso(),
      });
    };

    // T-1 条件不足 ⇒ 顺延；循环跳过它，抽取 T-2。
    expect((await claimNext()).kind).toBe("claimed");
    await closeActive("defer");
    let view = buildCentralTaskStatus((await store.read(owner, sequenceId))!);
    expect(view.deferredTasks).toHaveLength(1);
    const second = await claimNext();
    expect(second.kind).toBe("claimed");
    if (second.kind !== "claimed") return;
    expect(second.taskId).toBe("T-2");

    // T-2 完成 ⇒ 同一事务内重置 T-1；循环重新抽取 T-1 并完成。
    await closeActive("complete");
    const third = await claimNext();
    expect(third.kind).toBe("claimed");
    if (third.kind !== "claimed") return;
    expect(third.taskId).toBe("T-1");
    await closeActive("complete");

    document = (await store.read(owner, sequenceId))!;
    expect(document.archive).toHaveLength(2);
    view = buildCentralTaskStatus(document);
    expect(view.status).toBe("idle");
    expect(view.deferredTasks).toHaveLength(0);
    expect((await claimNext()).kind).toBe("no-ready-task");
  });
});
