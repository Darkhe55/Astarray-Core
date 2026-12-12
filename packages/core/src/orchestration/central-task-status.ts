/**
 * ADR-0209（C7）：中心任务只读状态视图。
 *
 * 供 API/GUI 展示当前中心任务、只读邻居与 retry-wait 原因；
 * 不返回任务正文、命令或发布者内部地址。
 */
import { DomainError } from "../core/errors.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  buildCenterTaskContext,
} from "./central-task-context.js";
import type { CenterTaskContext } from "./central-task-contract.js";
import {
  CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT,
  CentralTaskStore,
  type CentralTaskSequenceDocument,
  type DeferredTaskSummary,
} from "./central-task-store.js";

export interface CentralTaskStatusView {
  readonly sequenceId: string;
  readonly revision: number;
  readonly status: "active" | "retry-wait" | "idle";
  readonly centerTaskIdentifier: string | null;
  readonly centerTaskTitle: string | null;
  readonly centerEntryCount: number | null;
  readonly closureRequiredOnReentry: boolean;
  readonly neighbors: CenterTaskContext["neighborTasks"];
  readonly retry: {
    readonly retryClass: string;
    readonly attemptCount: number;
    readonly nextAttemptAtIso: string | null;
    readonly reason: string;
    readonly isAutomatic: boolean;
  } | null;
  /**
   * 当前挂起的顺延任务（空 ⇒ 无顺延）。
   * 全顺延（无 active/retry-wait 且本列表非空）时 status 为 idle 但本列表非空——
   * "空闲"与"全部顺延"由此可区分；autoResetExhausted 的任务只能人工激活。
   */
  readonly deferredTasks: ReadonlyArray<DeferredTaskSummary>;
}

function collectDeferredTasks(
  document: CentralTaskSequenceDocument,
): DeferredTaskSummary[] {
  return document.nodes
    .filter((node) => node.status === "deferred")
    .map((node) => ({
      taskId: node.taskId,
      title: node.title,
      deferCount: node.deferCount ?? 0,
      lastDeferReason: node.lastDeferReason ?? null,
      autoResetExhausted:
        (node.deferCount ?? 0) >= CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT,
    }));
}

function retryReason(retryClass: string): string {
  switch (retryClass) {
    case "transport-unavailable":
      return "等待网络恢复后自动重试";
    case "configuration-missing":
      return "等待配置补齐后自动重试";
    case "provider-quota":
      return "等待配额/余额恢复后自动重试";
    case "provider-rate-limit":
      return "等待限流窗口结束";
    case "provider-transient":
      return "等待有界退避后重试";
    default:
      return "不会自动重试，需要人工处理";
  }
}

export function buildCentralTaskStatus(
  document: CentralTaskSequenceDocument,
): CentralTaskStatusView {
  const deferredTasks = collectDeferredTasks(document);
  const active = document.nodes.find((node) => node.status === "active");
  const waiting = document.nodes.find((node) => node.status === "retry-wait");
  if (active !== undefined) {
    const context = buildCenterTaskContext(document, active.taskId);
    return {
      sequenceId: document.sequenceId,
      revision: document.revision,
      status: "active",
      centerTaskIdentifier: active.taskId,
      centerTaskTitle: active.title,
      centerEntryCount: active.centerEntryCount,
      closureRequiredOnReentry: context.closureRequiredOnReentry,
      neighbors: context.neighborTasks,
      retry: null,
      deferredTasks,
    };
  }
  if (waiting !== undefined) {
    const context = buildCenterTaskContext(
      { ...document, nodes: document.nodes.map((node) => node.taskId === waiting.taskId ? { ...node, status: "active" as const } : node) },
      waiting.taskId,
    );
    const retry = waiting.retryState;
    return {
      sequenceId: document.sequenceId,
      revision: document.revision,
      status: "retry-wait",
      centerTaskIdentifier: waiting.taskId,
      centerTaskTitle: waiting.title,
      centerEntryCount: waiting.centerEntryCount,
      closureRequiredOnReentry: context.closureRequiredOnReentry,
      neighbors: context.neighborTasks,
      retry:
        retry === undefined
          ? null
          : {
              retryClass: retry.retryClass,
              attemptCount: retry.attemptCount,
              nextAttemptAtIso: retry.nextAttemptAtIso,
              reason: retryReason(retry.retryClass),
              isAutomatic: retry.isAutomatic,
            },
      deferredTasks,
    };
  }
  return {
    sequenceId: document.sequenceId,
    revision: document.revision,
    status: "idle",
    centerTaskIdentifier: null,
    centerTaskTitle: null,
    centerEntryCount: null,
    closureRequiredOnReentry: false,
    neighbors: [],
    retry: null,
    deferredTasks,
  };
}

export async function readCentralTaskStatus(input: {
  readonly stateDirectory: string;
  readonly ownerAgentInstanceId: string;
  readonly sequenceId: string;
}): Promise<CentralTaskStatusView> {
  const store = new CentralTaskStore({ stateDirectory: input.stateDirectory });
  const document = await store.read(input.ownerAgentInstanceId, input.sequenceId);
  if (document === null) {
    throw new DomainError("task-sequence-not-found", "中心任务序列不存在");
  }
  return buildCentralTaskStatus(document);
}

/** 列出该状态目录下所有中心任务序列（损坏/不可读条目跳过，不阻塞列表）。 */
export async function listCentralTaskStatuses(input: {
  readonly stateDirectory: string;
}): Promise<CentralTaskStatusView[]> {
  const root = path.join(input.stateDirectory, "central-tasks");
  let owners: string[];
  try {
    owners = await fs.readdir(root);
  } catch {
    return [];
  }
  const statuses: CentralTaskStatusView[] = [];
  for (const owner of owners) {
    const ownerDirectory = path.join(root, owner);
    let sequences: string[];
    try {
      sequences = await fs.readdir(ownerDirectory);
    } catch {
      continue;
    }
    for (const sequenceId of sequences) {
      try {
        const document = await new CentralTaskStore({
          stateDirectory: input.stateDirectory,
        }).read(owner, sequenceId);
        if (document !== null) statuses.push(buildCentralTaskStatus(document));
      } catch {
        // 跳过损坏序列，列表仍可用。
      }
    }
  }
  return statuses.sort((left, right) =>
    left.sequenceId.localeCompare(right.sequenceId),
  );
}
