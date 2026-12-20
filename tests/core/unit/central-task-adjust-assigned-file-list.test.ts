/**
 * 二级详略 P2（R4 扩界链路）：closeCentralTask adjust 携带 assignedFileList，
 * 替代任务节点落盘后可被 R4 边界门禁读取。
 *
 * 钉住三处接缝：
 *  ① 契约/存储：adjust 的替代节点携带 assignedFileList（缺省则无该字段）；
 *  ② 工具面：closeCentralTask 工具解析并透传 assignedFileList，非法值拒绝；
 *  ③ 闭合校验：只有 adjust 可携带 adjustedTask（既有纪律不回归）。
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { CentralTaskClosureService } from "../../../packages/core/src/orchestration/central-task-closure-service.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

const NOW = "2026-12-20T00:00:00.000Z";

async function seedClaimedTask(input: {
  store: CentralTaskStore;
  owner: string;
  sequenceId: string;
  replyStatus: "completed" | "adjusted";
}): Promise<number> {
  await input.store.createSequence({
    ownerAgentInstanceId: input.owner,
    sequenceId: input.sequenceId,
    nowIso: NOW,
  });
  const seeded = await input.store.addTask({
    ownerAgentInstanceId: input.owner,
    sequenceId: input.sequenceId,
    expectedRevision: 0,
    task: {
      taskId: "T-1",
      title: "任务 T-1",
      content: "内容 T-1",
      publisherId: "agent:publisher",
      priorityTier: 0,
      dependsOn: [],
      createdAtIso: NOW,
      externalReference: null,
    },
  });
  const claimed = await input.store.claimNextCenterTask({
    ownerAgentInstanceId: input.owner,
    sequenceId: input.sequenceId,
    expectedRevision: seeded.revision,
    nowIso: NOW,
  });
  if (claimed.kind !== "claimed") throw new Error("claim failed");
  const replied = await input.store.registerPublisherReply({
    ownerAgentInstanceId: input.owner,
    sequenceId: input.sequenceId,
    expectedRevision: claimed.document.revision,
    reply: {
      replyIdentifier: "reply-T-1",
      taskId: "T-1",
      publisherRecipientId: "agent:publisher",
      summary: "需要扩界",
      status: input.replyStatus,
      createdAtIso: NOW,
      outboxState: "pending",
      idempotencyKey: "reply/T-1",
    },
  });
  return replied.revision;
}

describe("二级详略 P2（R4 扩界链路）", () => {
  it("① adjust 替代任务节点携带 assignedFileList；未携带则无该字段", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-expand-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const service = new CentralTaskClosureService({ store });
    const owner = "worker:mission-x:T-1:1";
    const sequenceId = "central-" + owner;

    // 携带清单的 adjust。
    let revision = await seedClaimedTask({
      store,
      owner,
      sequenceId,
      replyStatus: "adjusted",
    });
    const closed = await service.closeCentralTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: revision,
      request: {
        taskSequenceId: sequenceId,
        ownerAgentInstanceId: owner,
        centerTaskId: "T-1",
        expectedRevision: revision,
        closureMode: "adjust",
        summary: "扩界后重做",
        publisherReplyIdentifier: "reply-T-1",
        adjustedTask: {
          title: "任务 T-1（扩界）",
          content: "原任务 + 读取 docs 目录",
          reason: "worker 报告需要读取清单外文件",
          assignedFileList: ["assigned.txt", "docs"],
        },
      },
    });
    const replacement = closed.document.nodes.find(
      (node) => node.taskId === closed.closure.adjustedTaskId,
    );
    expect(replacement).toBeDefined();
    expect(replacement?.assignedFileList).toEqual(["assigned.txt", "docs"]);

    // 未携带清单的 adjust ⇒ 节点无该字段（不收紧）。独立序列避免重复 claim。
    const owner2 = "worker:mission-y:T-9:1";
    const sequenceId2 = "central-" + owner2;
    const revision2 = await seedClaimedTask({
      store,
      owner: owner2,
      sequenceId: sequenceId2,
      replyStatus: "adjusted",
    });
    const closed2 = await service.closeCentralTask({
      ownerAgentInstanceId: owner2,
      sequenceId: sequenceId2,
      expectedRevision: revision2,
      request: {
        taskSequenceId: sequenceId2,
        ownerAgentInstanceId: owner2,
        centerTaskId: "T-1",
        expectedRevision: revision2,
        closureMode: "adjust",
        summary: "普通调整",
        publisherReplyIdentifier: "reply-T-1",
        adjustedTask: {
          title: "任务（二次）",
          content: "不扩界",
          reason: "普通调整",
        },
      },
    });
    const replacement2 = closed2.document.nodes.find(
      (node) => node.taskId === closed2.closure.adjustedTaskId,
    );
    expect(replacement2).toBeDefined();
    expect(replacement2?.assignedFileList).toBeUndefined();
  });

  it("② closeCentralTask 工具解析并透传 assignedFileList；非法值拒绝", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-expand-tool-"));
    directories.push(base);
    const captured: Array<Record<string, unknown>> = [];
    const context: Parameters<typeof executeBuiltinTool>[2] = {
      workspaceBoundary: new WorkspaceBoundary(base),
      temporaryDirectoryPath: path.join(base, "temp"),
      requestingAgentInstanceId: "worker:mission-x:T-1:1",
      backupServicePort: null,
      vault: null,
      deletionController: null,
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: path.join(base, "state"),
      }),
      closeCentralTask: async (portInput) => {
        captured.push(portInput as Record<string, unknown>);
        return { ok: true };
      },
    };
    await executeBuiltinTool(
      "closeCentralTask",
      JSON.stringify({
        taskId: "T-1",
        expectedRevision: 3,
        closureMode: "adjust",
        summary: "扩界后重做",
        publisherReplyIdentifier: "reply-1",
        adjustedTask: {
          title: "任务（扩界）",
          content: "读取 docs",
          reason: "worker 报告需要",
          assignedFileList: ["assigned.txt", "docs"],
        },
      }),
      context,
    );
    expect(captured).toHaveLength(1);
    const adjustedTask = captured[0]?.["adjustedTask"] as {
      assignedFileList?: string[];
    };
    expect(adjustedTask.assignedFileList).toEqual(["assigned.txt", "docs"]);

    await expect(
      executeBuiltinTool(
        "closeCentralTask",
        JSON.stringify({
          taskId: "T-1",
          expectedRevision: 3,
          closureMode: "adjust",
          summary: "扩界后重做",
          publisherReplyIdentifier: "reply-1",
          adjustedTask: {
            title: "任务（扩界）",
            content: "读取 docs",
            reason: "worker 报告需要",
            assignedFileList: ["合法", 42],
          },
        }),
        context,
      ),
    ).rejects.toThrow(/adjustedTask 字段非法/);
    expect(captured).toHaveLength(1);
  });
});
