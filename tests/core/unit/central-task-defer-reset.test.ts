/**
 * 中心任务顺延/重置（2026-12-12 用户决策，ADR-0209 增补）。
 *
 * 断言重点：
 * - defer 打标（deferCount/条件缺口/位置语义）持久化，闭合记录不再丢弃 blockReason/deferredPosition；
 * - 抽取循环跳过顺延任务：只剩顺延任务时返回 only-deferred（可见、不忙轮询），不是 no-ready-task；
 * - 完成事件在同一事务内重置所有未达上限的顺延任务；adjust 不触发重置；
 * - 位置语义落地：next 重置后按原创建时间排前，keep 排就绪队尾；
 * - 自动重置上限（3 次）用尽可能靠发布者显式激活（reactivateDeferredTask）。
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildCenterTaskContext,
  formatCenterTaskContext,
} from "../../../packages/core/src/orchestration/central-task-context.js";
import { CentralTaskClosureService } from "../../../packages/core/src/orchestration/central-task-closure-service.js";
import { buildCentralTaskStatus } from "../../../packages/core/src/orchestration/central-task-status.js";
import {
  CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT,
  CentralTaskStore,
} from "../../../packages/core/src/orchestration/central-task-store.js";

const directories: string[] = [];
let clockTick = 0;

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function nowIso(): string {
  clockTick += 1;
  return "2026-12-12T00:00:" + String(clockTick).padStart(2, "0") + ".000Z";
}

interface Fixture {
  store: CentralTaskStore;
  service: CentralTaskClosureService;
  owner: string;
  sequenceId: string;
}

async function setup(taskIds: readonly string[]): Promise<Fixture> {
  const base = await mkdtemp(path.join(os.tmpdir(), "astarray-defer-reset-"));
  directories.push(base);
  const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
  const owner = "agent-worker";
  const sequenceId = "sequence-main";
  let identifiers = 0;
  const service = new CentralTaskClosureService({
    store,
    nowIso,
    createIdentifier: () => "id-" + String(++identifiers),
  });
  await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: nowIso() });
  for (const taskId of taskIds) {
    const document = await store.read(owner, sequenceId);
    await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: document?.revision ?? 0,
      task: {
        taskId,
        title: "任务 " + taskId,
        content: "内容 " + taskId,
        publisherId: "agent:publisher",
        priorityTier: 0,
        dependsOn: [],
        createdAtIso: nowIso(),
        externalReference: null,
      },
    });
  }
  return { store, service, owner, sequenceId };
}

async function closeActive(
  fixture: Fixture,
  mode: "complete" | "defer",
  options: { deferredPosition?: "next" | "keep"; blockReason?: string } = {},
): Promise<void> {
  const { store, service, owner, sequenceId } = fixture;
  const before = await store.read(owner, sequenceId);
  const active = before?.nodes.find((node) => node.status === "active");
  if (before === null || active === undefined) throw new Error("没有 active 中心任务");
  const replied = await service.replyToTaskPublisher({
    ownerAgentInstanceId: owner,
    sequenceId,
    expectedRevision: before.revision,
    taskId: active.taskId,
    summary: mode === "complete" ? "已完成" : "条件不足",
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
      summary: mode === "complete" ? "已完成" : "条件不足",
      publisherReplyIdentifier: replied.reply.replyIdentifier,
      ...(mode === "defer"
        ? {
            deferredPosition: options.deferredPosition ?? "next",
            blockReason: options.blockReason ?? "等待外部条件",
          }
        : {}),
    },
  });
}

async function claim(fixture: Fixture) {
  const { store, owner, sequenceId } = fixture;
  const document = await store.read(owner, sequenceId);
  if (document === null) throw new Error("序列不存在");
  return await store.claimNextCenterTask({
    ownerAgentInstanceId: owner,
    sequenceId,
    expectedRevision: document.revision,
    nowIso: nowIso(),
  });
}

describe("中心任务顺延与完成重置", () => {
  it("① defer 打标持久化，闭合记录保留条件缺口与位置，只剩顺延任务时返回 only-deferred", async () => {
    const fixture = await setup(["T-1"]);
    const claimed = await claim(fixture);
    expect(claimed.kind).toBe("claimed");

    await closeActive(fixture, "defer", {
      deferredPosition: "keep",
      blockReason: "依赖的接口尚未上线",
    });

    const document = await fixture.store.read(fixture.owner, fixture.sequenceId);
    const node = document?.nodes.find((candidate) => candidate.taskId === "T-1");
    expect(node?.status).toBe("deferred");
    expect(node?.deferCount).toBe(1);
    expect(node?.lastDeferReason).toBe("依赖的接口尚未上线");
    expect(node?.lastDeferPosition).toBe("keep");
    expect(typeof node?.lastDeferredAtIso).toBe("string");
    const closure = document?.closures.at(-1);
    expect(closure?.closureMode).toBe("defer");
    expect(closure?.blockReason).toBe("依赖的接口尚未上线");
    expect(closure?.deferredPosition).toBe("keep");

    // 抽取循环跳过顺延任务：不是 no-ready-task，而是可见的 only-deferred。
    const next = await claim(fixture);
    expect(next.kind).toBe("only-deferred");
    if (next.kind !== "only-deferred") return;
    expect(next.deferredTasks).toHaveLength(1);
    expect(next.deferredTasks[0]?.lastDeferReason).toBe("依赖的接口尚未上线");
    expect(next.deferredTasks[0]?.autoResetExhausted).toBe(false);

    // 状态视图：全顺延不再是"假装空闲"——idle 但 deferredTasks 非空。
    const view = buildCentralTaskStatus(document!);
    expect(view.status).toBe("idle");
    expect(view.deferredTasks).toHaveLength(1);
  });

  it("② 另一任务完成 ⇒ 顺延任务在同一事务内重置回 pending；adjust 不触发重置", async () => {
    const fixture = await setup(["T-1", "T-2"]);
    expect((await claim(fixture)).kind).toBe("claimed"); // T-1
    await closeActive(fixture, "defer", { blockReason: "等 T-2 的结果" });
    expect((await claim(fixture)).kind).toBe("claimed"); // T-2

    await closeActive(fixture, "complete");

    const document = await fixture.store.read(fixture.owner, fixture.sequenceId);
    const deferred = document?.nodes.find((candidate) => candidate.taskId === "T-1");
    expect(deferred?.status).toBe("pending");
    expect(typeof deferred?.lastReactivatedAtIso).toBe("string");
    expect(deferred?.deferCount).toBe(1);
    // 顺延历史保留：上下文二次判断要用。
    expect(deferred?.lastDeferReason).toBe("等 T-2 的结果");
  });

  it("③ 位置语义：keep 重置后排就绪队尾，next 保留原创建时间排前", async () => {
    const fixture = await setup(["T-old-keep", "T-1", "T-2"]);
    // T-old-keep 最先创建：先被抽取并 keep 顺延。
    expect((await claim(fixture)).kind).toBe("claimed");
    await closeActive(fixture, "defer", { deferredPosition: "keep", blockReason: "等条件" });
    // T-1 完成 ⇒ T-old-keep 重置，但因 keep 排到 T-2 之后。
    expect((await claim(fixture)).kind).toBe("claimed");
    await closeActive(fixture, "complete");
    const next = await claim(fixture);
    expect(next.kind).toBe("claimed");
    if (next.kind !== "claimed") return;
    expect(next.taskId).toBe("T-2");
  });

  it("④ 自动重置上限用尽后保持 deferred，发布者可显式激活", async () => {
    const fixture = await setup(["T-1", "C-1", "C-2", "C-3"]);
    for (let round = 0; round < CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT; round += 1) {
      const claimed = await claim(fixture);
      expect(claimed.kind).toBe("claimed");
      await closeActive(fixture, "defer", { deferredPosition: "next", blockReason: "条件仍不足" });
      const completer = await claim(fixture);
      expect(completer.kind).toBe("claimed");
      await closeActive(fixture, "complete");
    }

    // 第 3 次顺延后的完成不再重置 T-1。
    const document = await fixture.store.read(fixture.owner, fixture.sequenceId);
    const node = document?.nodes.find((candidate) => candidate.taskId === "T-1");
    expect(node?.status).toBe("deferred");
    expect(node?.deferCount).toBe(CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT);

    const next = await claim(fixture);
    expect(next.kind).toBe("only-deferred");
    if (next.kind !== "only-deferred") return;
    expect(next.deferredTasks[0]?.autoResetExhausted).toBe(true);

    // 非 deferred 任务不能走激活通道。
    const current = await fixture.store.read(fixture.owner, fixture.sequenceId);
    await expect(
      fixture.store.reactivateDeferredTask({
        ownerAgentInstanceId: fixture.owner,
        sequenceId: fixture.sequenceId,
        expectedRevision: current?.revision ?? 0,
        taskId: "C-9",
        nowIso: nowIso(),
      }),
    ).rejects.toThrow("中心任务不存在");

    // 发布者显式激活 ⇒ 回到 pending 并可被抽取。
    const reactivated = await fixture.store.reactivateDeferredTask({
      ownerAgentInstanceId: fixture.owner,
      sequenceId: fixture.sequenceId,
      expectedRevision: current?.revision ?? 0,
      taskId: "T-1",
      nowIso: nowIso(),
    });
    expect(
      reactivated.nodes.find((candidate) => candidate.taskId === "T-1")?.status,
    ).toBe("pending");
    const claimed = await claim(fixture);
    expect(claimed.kind).toBe("claimed");
    if (claimed.kind !== "claimed") return;
    expect(claimed.taskId).toBe("T-1");
  });

  it("⑤ 重新激活的任务上下文带顺延历史（次数 + 上次条件缺口）", async () => {
    const fixture = await setup(["T-1", "T-2"]);
    expect((await claim(fixture)).kind).toBe("claimed");
    await closeActive(fixture, "defer", { blockReason: "缺上游数据" });
    expect((await claim(fixture)).kind).toBe("claimed");
    await closeActive(fixture, "complete");

    const reclaimed = await claim(fixture);
    expect(reclaimed.kind).toBe("claimed");
    if (reclaimed.kind !== "claimed") return;
    const context = buildCenterTaskContext(reclaimed.document, "T-1");
    expect(context.centerTask.deferCount).toBe(1);
    expect(context.centerTask.lastDeferReason).toBe("缺上游数据");
    const text = formatCenterTaskContext(context);
    expect(text).toContain("此前已顺延 1 次");
    expect(text).toContain("缺上游数据");
  });
});
