import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";
import type { CentralTaskClosureRecord } from "../../../packages/core/src/orchestration/central-task-contract.js";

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
}> {
  const base = await mkdtemp(path.join(os.tmpdir(), "astarray-central-task-"));
  directories.push(base);
  const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
  const owner = "agent-worker";
  const sequenceId = "sequence-main";
  await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: "2026-12-11T00:00:00.000Z" });
  return { store, base, owner, sequenceId };
}

function task(
  taskId: string,
  priorityTier = 0,
  dependsOn: string[] = [],
): {
  taskId: string;
  title: string;
  content: string;
  publisherId: string;
  priorityTier: number;
  dependsOn: string[];
  createdAtIso: string;
  externalReference: null;
} {
  return {
    taskId,
    title: "任务 " + taskId,
    content: "内容 " + taskId,
    publisherId: "agent:publisher",
    priorityTier,
    dependsOn,
    createdAtIso: "2026-12-11T00:00:00.000Z",
    externalReference: null,
  };
}

function completeClosure(
  taskId: string,
  revision: number,
): CentralTaskClosureRecord {
  return {
    closureIdentifier: "closure-" + taskId,
    taskId,
    sequenceRevision: revision,
    closureMode: "complete",
    summary: "完成",
    publisherReplyIdentifier: "reply-" + taskId,
    closedAtIso: "2026-12-11T00:01:00.000Z",
    archivedAtIso: "2026-12-11T00:01:00.000Z",
    supersededByTaskId: null,
    adjustedTaskId: null,
    auditRevision: revision + 1,
  };
}

describe("中心任务存储 C2", () => {
  it("① 单中心任务：claim 后不能重复 claim；revision 推进", async () => {
    const { store, owner, sequenceId } = await setup();
    const document = await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: 0,
      task: task("T-1"),
    });
    expect(document.revision).toBe(1);
    const claimed = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: document.revision,
      nowIso: "2026-12-11T00:00:10.000Z",
    });
    expect(claimed.kind).toBe("claimed");
    if (claimed.kind !== "claimed") return;
    expect(claimed.taskId).toBe("T-1");
    expect(claimed.document.revision).toBe(2);
    const active = claimed.document.nodes.find((node) => node.taskId === "T-1");
    expect(active?.status).toBe("active");
    expect(active?.centerEntryCount).toBe(1);

    const second = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      nowIso: "2026-12-11T00:00:11.000Z",
    });
    expect(second.kind).toBe("active-exists");
  });

  it("② 完成闭合：归档、后继依赖满足、可抽取下一任务", async () => {
    const { store, owner, sequenceId } = await setup();
    let document = await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: 0,
      task: task("T-1"),
    });
    document = await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: document.revision,
      task: task("T-2", 0, ["T-1"]),
    });
    const claimed = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: document.revision,
      nowIso: "2026-12-11T00:00:10.000Z",
    });
    if (claimed.kind !== "claimed") throw new Error("claim failed");
    const completed = await store.closeCompleted({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      taskId: "T-1",
      closure: completeClosure("T-1", claimed.document.revision),
      nowIso: "2026-12-11T00:01:00.000Z",
    });
    expect(completed.nodes.map((node) => node.taskId)).toEqual(["T-2"]);
    expect(completed.archive).toHaveLength(1);
    expect(completed.archive[0]?.task.status).toBe("completed");

    const next = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: completed.revision,
      nowIso: "2026-12-11T00:02:00.000Z",
    });
    expect(next.kind).toBe("claimed");
    if (next.kind === "claimed") expect(next.taskId).toBe("T-2");
  });

  it("③ 延后闭合：保留节点，不归档", async () => {
    const { store, owner, sequenceId } = await setup();
    const document = await store.addTask({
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
    const deferred = await store.closeDeferred({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      taskId: "T-1",
      closure: {
        ...completeClosure("T-1", claimed.document.revision),
        closureMode: "defer",
        archivedAtIso: null,
        summary: "条件不足",
      },
      nowIso: "2026-12-11T00:01:00.000Z",
    });
    expect(deferred.archive).toHaveLength(0);
    expect(deferred.nodes[0]?.status).toBe("deferred");
  });

  it("④ 陈旧 revision 拒绝，不产生半写入", async () => {
    const { store, owner, sequenceId } = await setup();
    await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: 0,
      task: task("T-1"),
    });
    await expect(
      store.addTask({
        ownerAgentInstanceId: owner,
        sequenceId,
        expectedRevision: 0,
        task: task("T-2"),
      }),
    ).rejects.toMatchObject({ errorCode: "stale-revision" });
    const document = await store.read(owner, sequenceId);
    expect(document?.nodes).toHaveLength(1);
  });

  it("⑤ 重启可读；损坏文件拒绝静默当空", async () => {
    const { store, base, owner, sequenceId } = await setup();
    await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: 0,
      task: task("T-1"),
    });
    const reopened = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    expect((await reopened.read(owner, sequenceId))?.nodes).toHaveLength(1);

    const filePath = path.join(
      base,
      "state",
      "central-tasks",
      owner,
      sequenceId,
      "state.json",
    );
    await writeFile(filePath, "{broken", "utf8");
    await expect(reopened.read(owner, sequenceId)).rejects.toBeTruthy();
  });
});
