/**
 * ADR-0209（C5）：中心任务上下文装配。
 *
 * 只装配一个可写中心任务 + 只读邻居；邻居不进入可执行集合。
 * 二次进入时强制写入闭合要求，防止无闭合地反复开始。
 */
import { DomainError } from "../core/errors.js";
import {
  centerTaskContextSchema,
  type CenterTaskContext,
} from "./central-task-contract.js";
import type {
  CentralTaskNode,
  CentralTaskSequenceDocument,
} from "./central-task-store.js";

function neighborFromNode(
  node: CentralTaskNode,
  relation: "predecessor" | "successor",
): CenterTaskContext["neighborTasks"][number] {
  return {
    taskId: node.taskId,
    title: node.title,
    status: node.status,
    relation,
    publisherId: node.publisherId,
    summary: node.title,
  };
}

export function buildCenterTaskContext(
  document: CentralTaskSequenceDocument,
  centerTaskId: string,
): CenterTaskContext {
  const activeNodes = document.nodes.filter((node) => node.status === "active");
  if (activeNodes.length === 0) {
    throw new DomainError("central-task-not-active", "没有 active 中心任务");
  }
  if (activeNodes.length > 1) {
    throw new DomainError("invalid-task-chain", "同一序列存在多个 active 中心任务");
  }
  const center = activeNodes[0];
  if (center === undefined || center.taskId !== centerTaskId) {
    throw new DomainError("central-task-not-active", "指定任务不是当前中心任务");
  }

  const neighborTasks: CenterTaskContext["neighborTasks"] = [];
  const seen = new Set<string>();
  for (const dependency of center.dependsOn) {
    const node =
      document.nodes.find((candidate) => candidate.taskId === dependency) ??
      document.archive.find((record) => record.task.taskId === dependency)?.task;
    if (node === undefined || seen.has(node.taskId)) continue;
    seen.add(node.taskId);
    neighborTasks.push(neighborFromNode(node, "predecessor"));
  }
  for (const candidate of document.nodes) {
    if (
      candidate.taskId !== center.taskId &&
      candidate.dependsOn.includes(center.taskId) &&
      !seen.has(candidate.taskId)
    ) {
      seen.add(candidate.taskId);
      neighborTasks.push(neighborFromNode(candidate, "successor"));
    }
  }

  const centerEntryCount = center.centerEntryCount;
  const closureRequiredOnReentry = centerEntryCount >= 2;
  const closureInstruction = closureRequiredOnReentry
    ? "该任务已多次进入中心任务上下文；本轮必须调用 closeCentralTask 闭合，不能直接结束本轮或抽取下一任务。"
    : null;
  const context: CenterTaskContext = {
    taskSequenceRevision: document.revision,
    centerTask: {
      taskId: center.taskId,
      title: center.title,
      status: "active",
      // 重新激活的任务带上顺延历史：模型据此低成本判断条件是否已满足。
      ...((center.deferCount ?? 0) > 0
        ? {
            deferCount: center.deferCount ?? 0,
            lastDeferReason: center.lastDeferReason ?? null,
          }
        : {}),
    },
    neighborTasks,
    allowedMutationTaskIds: [center.taskId],
    centerEntryCount,
    closureRequiredOnReentry,
    closureInstruction,
  };
  return centerTaskContextSchema.parse(context);
}

/** 给模型的可读上下文块；不包含邻居正文，只给只读元数据。 */
export function formatCenterTaskContext(context: CenterTaskContext): string {
  const lines = [
    "中心任务：" + context.centerTask.taskId + " · " + context.centerTask.title,
    "任务序列 revision：" + String(context.taskSequenceRevision),
    "可写任务：" + context.allowedMutationTaskIds.join("、"),
    "邻居任务（只读，不得执行或改状态）：",
  ];
  if (context.neighborTasks.length === 0) {
    lines.push("- 无");
  } else {
    for (const neighbor of context.neighborTasks) {
      lines.push(
        "- [" +
          neighbor.relation +
          "] " +
          neighbor.taskId +
          " · " +
          neighbor.title +
          " · " +
          neighbor.status +
          " · 发布者 " +
          neighbor.publisherId,
      );
    }
  }
  if (context.closureInstruction !== null && context.closureInstruction !== undefined) {
    lines.push("", context.closureInstruction);
  }
  if (context.centerTask.deferCount !== undefined && context.centerTask.deferCount > 0) {
    lines.push(
      "",
      "该任务此前已顺延 " +
        String(context.centerTask.deferCount) +
        " 次；上次条件缺口：" +
        (context.centerTask.lastDeferReason ?? "（未记录）") +
        "。若条件仍不足，请再次 closeCentralTask(defer) 并更新条件缺口说明。",
    );
  }
  return lines.join("\n");
}
