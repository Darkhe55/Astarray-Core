/**
 * 二级详略 P3（R6 回传收敛）：答复载荷的结构化产出文件引用。
 *
 * 钉住：
 *  ① closure-service：答复携带 producedFileReferences 并随序列落盘；
 *     未携带 ⇒ 字段缺省（不虚构引用）；
 *  ② 工具面：replyToTaskPublisher 解析 producedFiles 并透传；非法值拒绝。
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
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

describe("二级详略 P3（R6）：答复结构化引用", () => {
  it("① 答复携带 producedFileReferences 落盘；缺省无该字段", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-r6-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const service = new CentralTaskClosureService({ store });
    const owner = "worker:mission-r6:T-1:1";
    const sequenceId = "central-" + owner;
    await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: NOW });
    const seeded = await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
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
    const claimed = await store.claimNextCenterTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: seeded.revision,
      nowIso: NOW,
    });
    if (claimed.kind !== "claimed") throw new Error("claim failed");

    const withReferences = await service.replyToTaskPublisher({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: claimed.document.revision,
      taskId: "T-1",
      summary: "完成，产物已登记",
      status: "completed",
      producedFileReferences: [
        { path: "out/result.md", contentHash: "sha256:abc" },
      ],
    });
    expect(withReferences.reply.producedFileReferences).toEqual([
      { path: "out/result.md", contentHash: "sha256:abc" },
    ]);
    // 持久化后可读回（不是只存在于内存对象）。
    const reloaded = await store.read(owner, sequenceId);
    expect(
      reloaded?.replies.find(
        (reply) => reply.replyIdentifier === withReferences.reply.replyIdentifier,
      )?.producedFileReferences,
    ).toEqual([{ path: "out/result.md", contentHash: "sha256:abc" }]);
  });

  it("② 工具面解析 producedFiles 并透传；非法值拒绝", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-r6-tool-"));
    directories.push(base);
    await writeFile(path.join(base, "out.md"), "# 产物\n", "utf8");
    const captured: Array<Record<string, unknown>> = [];
    const context: Parameters<typeof executeBuiltinTool>[2] = {
      workspaceBoundary: new WorkspaceBoundary(base),
      temporaryDirectoryPath: path.join(base, "temp"),
      requestingAgentInstanceId: "worker:mission-r6:T-1:1",
      backupServicePort: null,
      vault: null,
      deletionController: null,
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: path.join(base, "state"),
      }),
      replyToTaskPublisher: async (portInput) => {
        captured.push(portInput as Record<string, unknown>);
        return { ok: true };
      },
    };
    await executeBuiltinTool(
      "replyToTaskPublisher",
      JSON.stringify({
        taskId: "T-1",
        expectedRevision: 1,
        summary: "完成",
        status: "completed",
        producedFiles: ["out.md"],
      }),
      context,
    );
    expect(captured).toHaveLength(1);
    expect(captured[0]?.["producedFiles"]).toEqual(["out.md"]);

    await expect(
      executeBuiltinTool(
        "replyToTaskPublisher",
        JSON.stringify({
          taskId: "T-1",
          expectedRevision: 1,
          summary: "完成",
          status: "completed",
          producedFiles: ["合法", ""],
        }),
        context,
      ),
    ).rejects.toThrow(/producedFiles 非法/);
    expect(captured).toHaveLength(1);
  });
});
