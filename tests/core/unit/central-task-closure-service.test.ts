import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CentralTaskClosureService } from "../../../packages/core/src/orchestration/central-task-closure-service.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";
import type { CloseCentralTaskInput } from "../../../packages/core/src/orchestration/central-task-contract.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function setup(): Promise<{
  store: CentralTaskStore;
  service: CentralTaskClosureService;
  owner: string;
  sequenceId: string;
  revision: number;
}> {
  const base = await mkdtemp(path.join(os.tmpdir(), "astarray-closure-service-"));
  directories.push(base);
  const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
  const owner = "agent-worker";
  const sequenceId = "sequence-main";
  let identifiers = 0;
  const service = new CentralTaskClosureService({
    store,
    nowIso: () => "2026-12-11T00:01:00.000Z",
    createIdentifier: () => "id-" + String(++identifiers),
  });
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
  return {
    store,
    service,
    owner,
    sequenceId,
    revision: claimed.document.revision,
  };
}

function closeRequest(
  input: {
    owner: string;
    sequenceId: string;
    revision: number;
    replyIdentifier: string;
    closureId?: string;
    mode?: "complete" | "defer";
  },
): CloseCentralTaskInput {
  return {
    taskSequenceId: input.sequenceId,
    ownerAgentInstanceId: input.owner,
    centerTaskId: "T-1",
    expectedRevision: input.revision,
    closureMode: input.mode ?? "complete",
    ...(input.closureId === undefined ? {} : { closureIdentifier: input.closureId }),
    summary: "闭合",
    publisherReplyIdentifier: input.replyIdentifier,
    ...(input.mode === "defer"
      ? { deferredPosition: "next" as const, blockReason: "等待条件" }
      : {}),
  };
}

describe("中心任务闭合服务 C3", () => {
  it("① 答复 + complete 闭合原子归档，答复标记 consumed", async () => {
    const { service, owner, sequenceId, revision } = await setup();
    const replied = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      taskId: "T-1",
      summary: "已完成",
      status: "completed",
    });
    const closed = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: replied.document.revision,
      request: closeRequest({
        owner,
        sequenceId,
        revision: replied.document.revision,
        replyIdentifier: replied.reply.replyIdentifier,
        closureId: "closure-explicit",
      }),
    });
    expect(closed.document.archive).toHaveLength(1);
    expect(closed.document.nodes).toHaveLength(0);
    const reply = closed.document.replies.find(
      (candidate) => candidate.replyIdentifier === replied.reply.replyIdentifier,
    );
    expect(reply?.consumedByClosureIdentifier).toBe("closure-explicit");
    expect(reply?.outboxState).toBe("pending");
    expect(closed.document.closures).toHaveLength(1);
  });

  it("② 没有答复记录不能闭合", async () => {
    const { service, owner, sequenceId, revision } = await setup();
    await expect(
      service.closeCentralTask({
        ownerAgentInstanceId: owner,
        sequenceId,
        expectedRevision: revision,
        request: closeRequest({
          owner,
          sequenceId,
          revision,
          replyIdentifier: "reply-missing",
        }),
      }),
    ).rejects.toMatchObject({ errorCode: "central-task-invalid-closure" });
    expect((await service["store"].read(owner, sequenceId))?.nodes).toHaveLength(1);
  });

  it("③ 重复闭合请求幂等返回，不重复归档", async () => {
    const { service, owner, sequenceId, revision } = await setup();
    const replied = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      taskId: "T-1",
      summary: "已完成",
      status: "completed",
    });
    const request = closeRequest({
      owner,
      sequenceId,
      revision: replied.document.revision,
      replyIdentifier: replied.reply.replyIdentifier,
      closureId: "closure-idem",
    });
    const first = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: replied.document.revision,
      request,
    });
    const second = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: first.document.revision,
      request,
    });
    expect(second.document.archive).toHaveLength(1);
    expect(second.document.closures).toHaveLength(1);
  });

  it("④ defer 保留节点并绑定答复", async () => {
    const { service, owner, sequenceId, revision } = await setup();
    const replied = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      taskId: "T-1",
      summary: "条件不足",
      status: "deferred",
      reason: "缺少文件",
    });
    const closed = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: replied.document.revision,
      request: closeRequest({
        owner,
        sequenceId,
        revision: replied.document.revision,
        replyIdentifier: replied.reply.replyIdentifier,
        mode: "defer",
      }),
    });
    expect(closed.document.archive).toHaveLength(0);
    expect(closed.document.nodes[0]?.status).toBe("deferred");
    const reply = closed.document.replies[0];
    expect(reply?.consumedByClosureIdentifier).toBe(closed.closure.closureIdentifier);
  });

  it("⑤ 答复发送状态单独推进，不回滚闭合", async () => {
    const { service, owner, sequenceId, revision } = await setup();
    const replied = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      taskId: "T-1",
      summary: "完成",
      status: "completed",
    });
    const closed = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: replied.document.revision,
      request: closeRequest({
        owner,
        sequenceId,
        revision: replied.document.revision,
        replyIdentifier: replied.reply.replyIdentifier,
      }),
    });
    const sent = await service.setReplyOutboxState({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: closed.document.revision,
      replyIdentifier: replied.reply.replyIdentifier,
      outboxState: "sent",
    });
    expect(sent.replies[0]?.outboxState).toBe("sent");
    expect(sent.archive).toHaveLength(1);
  });

  it("⑥ adjust 生成替代任务并保留原任务壳", async () => {
    const { service, owner, sequenceId } = await setup();
    const replied = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: (await service["store"].read(owner, sequenceId))?.revision ?? 0,
      taskId: "T-1",
      summary: "需要微调",
      status: "adjusted",
    });
    const closed = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: replied.document.revision,
      request: {
        ...closeRequest({
          owner,
          sequenceId,
          revision: replied.document.revision,
          replyIdentifier: replied.reply.replyIdentifier,
        }),
        closureMode: "adjust",
        adjustedTask: { title: "新", content: "新内容", reason: "范围调整" },
      },
    });
    expect(closed.closure.adjustedTaskId).not.toBeNull();
    const replacementId = closed.closure.adjustedTaskId;
    if (replacementId === null) return;
    const replacement = closed.document.nodes.find((node) => node.taskId === replacementId);
    expect(replacement?.dependsOn).toEqual(["T-1"]);
    expect(closed.document.nodes.find((node) => node.taskId === "T-1")?.status).toBe("adjusted");
    expect(closed.document.archive).toHaveLength(1);
  });
});
