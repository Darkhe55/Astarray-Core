import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CentralTaskClosureService } from "../../../packages/core/src/orchestration/central-task-closure-service.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function node(
  taskId: string,
  dependsOn: string[],
  priorityTier = 0,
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

describe("C4 微调 DAG：保留 P → N", () => {
  it("P 入度保留、出度仅 N、N 入度仅 P、原后继改依赖 N", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-adjust-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    let revision = 0;
    const now = "2026-12-11T00:00:00.000Z";
    const owner = "agent-worker";
    const sequenceId = "sequence-main";
    await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: now });
    for (const input of [
      node("T-0", []),
      node("T-1", ["T-0"]),
      node("T-2", ["T-1"]),
      node("T-3", ["T-1"]),
    ]) {
      const document = await store.addTask({
        ownerAgentInstanceId: owner,
        sequenceId,
        expectedRevision: revision,
        task: input,
      });
      revision = document.revision;
    }

    let claimed = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      nowIso: "2026-12-11T00:01:00.000Z",
    });
    if (claimed.kind !== "claimed") throw new Error("T-0 claim failed");
    const completeReply = {
      replyIdentifier: "reply-T-0",
      taskId: "T-0",
      publisherRecipientId: "agent:publisher",
      summary: "done",
      status: "completed" as const,
      createdAtIso: "2026-12-11T00:02:00.000Z",
      outboxState: "pending" as const,
      idempotencyKey: "reply/T-0",
    };
    await store.registerPublisherReply({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      reply: completeReply,
    });
    const docAfterReply = await store.read(owner, sequenceId);
    if (docAfterReply === null) throw new Error("missing");
    const completed = await store.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: docAfterReply.revision,
      request: {
        taskSequenceId: sequenceId,
        ownerAgentInstanceId: owner,
        centerTaskId: "T-0",
        expectedRevision: docAfterReply.revision,
        closureMode: "complete",
        closureIdentifier: "closure-T-0",
        summary: "done",
        publisherReplyIdentifier: completeReply.replyIdentifier,
      },
      closure: {
        closureIdentifier: "closure-T-0",
        taskId: "T-0",
        sequenceRevision: docAfterReply.revision,
        closureMode: "complete",
        summary: "done",
        publisherReplyIdentifier: completeReply.replyIdentifier,
        closedAtIso: "2026-12-11T00:02:00.000Z",
        archivedAtIso: "2026-12-11T00:02:00.000Z",
        supersededByTaskId: null,
        adjustedTaskId: null,
        auditRevision: docAfterReply.revision + 1,
      },
      nowIso: "2026-12-11T00:02:00.000Z",
    });
    claimed = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: completed.revision,
      nowIso: "2026-12-11T00:03:00.000Z",
    });
    if (claimed.kind !== "claimed") throw new Error("T-1 claim failed");
    expect(claimed.taskId).toBe("T-1");

    let id = 0;
    const service = new CentralTaskClosureService({
      store,
      nowIso: () => "2026-12-11T00:04:00.000Z",
      createIdentifier: () => "id-" + String(++id),
    });
    const reply = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      taskId: "T-1",
      summary: "需要微调",
      status: "adjusted",
      reason: "范围调整",
    });
    const adjusted = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: reply.document.revision,
      request: {
        taskSequenceId: sequenceId,
        ownerAgentInstanceId: owner,
        centerTaskId: "T-1",
        expectedRevision: reply.document.revision,
        closureMode: "adjust",
        closureIdentifier: "closure-adjust-T-1",
        summary: "微调",
        publisherReplyIdentifier: reply.reply.replyIdentifier,
        adjustedTask: {
          title: "调整后",
          content: "新内容",
          reason: "范围调整",
        },
      },
    });
    const replacementId = adjusted.closure.adjustedTaskId;
    expect(replacementId).not.toBeNull();
    if (replacementId === null) return;
    const adjustedDoc = await store.read(owner, sequenceId);
    if (adjustedDoc === null) throw new Error("missing adjusted doc");
    const original = adjustedDoc.nodes.find((candidate) => candidate.taskId === "T-1");
    const replacement = adjustedDoc.nodes.find((candidate) => candidate.taskId === replacementId);
    expect(original?.status).toBe("adjusted");
    expect(original?.dependsOn).toEqual(["T-0"]);
    expect(replacement?.dependsOn).toEqual(["T-1"]);
    expect(replacement?.publisherId).toBe("agent:publisher");
    expect(
      adjustedDoc.nodes.find((candidate) => candidate.taskId === "T-2")?.dependsOn,
    ).toEqual([replacementId]);
    expect(
      adjustedDoc.nodes.find((candidate) => candidate.taskId === "T-3")?.dependsOn,
    ).toEqual([replacementId]);
    expect(adjustedDoc.archive.some((record) => record.task.taskId === "T-1")).toBe(true);

    const next = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: adjustedDoc.revision,
      nowIso: "2026-12-11T00:05:00.000Z",
    });
    expect(next.kind).toBe("claimed");
    if (next.kind === "claimed") expect(next.taskId).toBe(replacementId);
  });
});
