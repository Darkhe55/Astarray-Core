import { describe, expect, it } from "vitest";

import {
  buildCenterTaskContext,
  formatCenterTaskContext,
} from "../../../packages/core/src/orchestration/central-task-context.js";
import type {
  CentralTaskNode,
  CentralTaskSequenceDocument,
} from "../../../packages/core/src/orchestration/central-task-store.js";

function node(
  taskId: string,
  status: CentralTaskNode["status"],
  dependsOn: string[],
  centerEntryCount = 0,
): CentralTaskNode {
  return {
    taskId,
    title: "任务 " + taskId,
    content: "内容 " + taskId,
    publisherId: "agent:publisher",
    priorityTier: 0,
    status,
    dependsOn,
    createdAtIso: "2026-12-11T00:00:00.000Z",
    updatedAtIso: "2026-12-11T00:00:00.000Z",
    centerEntryCount,
    lastCenterEntryAtIso: null,
    externalReference: null,
  };
}

function document(
  centerEntryCount: number,
  centerStatus: CentralTaskNode["status"] = "active",
): CentralTaskSequenceDocument {
  return {
    schemaVersion: 1,
    revision: 7,
    sequenceId: "sequence-main",
    ownerAgentInstanceId: "agent-worker",
    nodes: [
      node("T-0", "pending", []),
      node("T-1", centerStatus, ["T-0"], centerEntryCount),
      node("T-2", "pending", ["T-1"]),
    ],
    archive: [],
    closures: [],
    replies: [],
    updatedAtIso: "2026-12-11T00:00:00.000Z",
  };
}

describe("C5 中心任务上下文", () => {
  it("① 只允许写中心任务，邻居只读且关系正确", () => {
    const context = buildCenterTaskContext(document(2), "T-1");
    expect(context.allowedMutationTaskIds).toEqual(["T-1"]);
    expect(context.neighborTasks.map((item) => [item.taskId, item.relation])).toEqual([
      ["T-0", "predecessor"],
      ["T-2", "successor"],
    ]);
    expect(context.centerEntryCount).toBe(2);
    expect(context.closureRequiredOnReentry).toBe(true);
  });

  it("② 二次进入包含强制闭合指令", () => {
    const context = buildCenterTaskContext(document(2), "T-1");
    expect(context.closureInstruction).toContain("必须调用 closeCentralTask");
    const text = formatCenterTaskContext(context);
    expect(text).toContain("邻居任务（只读");
    expect(text).toContain("必须调用 closeCentralTask");
  });

  it("③ 第一次进入不强制闭合", () => {
    const context = buildCenterTaskContext(document(1), "T-1");
    expect(context.closureRequiredOnReentry).toBe(false);
    expect(context.closureInstruction).toBeNull();
  });

  it("④ 非 active 中心任务/错误 taskId 拒绝", () => {
    expect(() => buildCenterTaskContext(document(1, "pending"), "T-1")).toThrow(
      "没有 active 中心任务",
    );
    expect(() => buildCenterTaskContext(document(1), "T-2")).toThrow(
      "指定任务不是当前中心任务",
    );
  });

  it("⑤ 已归档前驱仍可作为只读邻居显示", () => {
    const base = document(1);
    const archivedPredecessor = {
      ...node("T-0", "completed", []),
      taskId: "T-0",
    };
    const withArchive: CentralTaskSequenceDocument = {
      ...base,
      nodes: base.nodes.filter((item) => item.taskId !== "T-0"),
      archive: [
        {
          archiveIdentifier: "archive-T-0",
          task: archivedPredecessor,
          closure: {
            closureIdentifier: "closure-T-0",
            taskId: "T-0",
            sequenceRevision: 3,
            closureMode: "complete",
            summary: "完成",
            publisherReplyIdentifier: "reply-T-0",
            closedAtIso: "2026-12-11T00:00:00.000Z",
            archivedAtIso: "2026-12-11T00:00:00.000Z",
            supersededByTaskId: null,
            adjustedTaskId: null,
            auditRevision: 4,
          },
          archivedAtIso: "2026-12-11T00:00:00.000Z",
          supersededByTaskId: null,
        },
      ],
    };
    const context = buildCenterTaskContext(withArchive, "T-1");
    expect(context.neighborTasks.find((item) => item.taskId === "T-0")?.status).toBe(
      "completed",
    );
  });
});
