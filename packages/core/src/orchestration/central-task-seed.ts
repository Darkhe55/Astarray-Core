/**
 * ADR-0209（C7）：把 worker 当前任务播种到中心任务序列。
 *
 * 幂等：序列/任务已存在时不重复创建；已有节点缺 assignedFileList 而本次种子带了清单时回填；
 * pending 任务 claim 为 active；已闭合/其他 Agent 的任务不重开。
 */
import type { CentralTaskStore } from "./central-task-store.js";

export interface CentralTaskSeedInput {
  readonly store: CentralTaskStore;
  readonly ownerAgentInstanceId: string;
  readonly sequenceId: string;
  readonly seed: {
    readonly taskId: string;
    readonly title: string;
    readonly content: string;
    readonly publisherId: string;
    readonly priorityTier: number;
    readonly dependsOn: ReadonlyArray<string>;
    /**
     * 2026-12-21（V6 P0-3）：分配文件清单（项目相对路径）。
     * 随任务节点落盘；readFile/writeFile 边界门禁（L3+）据此 fail-closed。
     * 缺省 ⇒ 未声明（不收紧）。
     */
    readonly assignedFileList?: ReadonlyArray<string>;
    /** 显式读清单（读门禁依据；未给时读取侧回退把 assignedFileList 视为可读清单）。 */
    readonly readableFileList?: ReadonlyArray<string>;
    /** 允许写入的项目相对目录（可选，随种子落盘并参与回填）。 */
    readonly executionPath?: string;
  };
  readonly nowIso: string;
}

export async function ensureCentralTaskSeeded(input: CentralTaskSeedInput): Promise<void> {
  const { store, ownerAgentInstanceId, sequenceId, seed, nowIso } = input;
  let document = await store.read(ownerAgentInstanceId, sequenceId);
  if (document === null) {
    await store.createSequence({ ownerAgentInstanceId, sequenceId, nowIso }).catch(() => undefined);
    document = await store.read(ownerAgentInstanceId, sequenceId);
  }
  if (document === null) return;
  let node = document.nodes.find((candidate) => candidate.taskId === seed.taskId);
  if (node === undefined) {
    try {
      document = await store.addTask({
        ownerAgentInstanceId,
        sequenceId,
        expectedRevision: document.revision,
        task: {
          taskId: seed.taskId,
          title: seed.title,
          content: seed.content,
          publisherId: seed.publisherId,
          priorityTier: seed.priorityTier,
          dependsOn: seed.dependsOn,
          createdAtIso: nowIso,
          externalReference: null,
          ...(seed.assignedFileList === undefined
            ? {}
            : { assignedFileList: [...seed.assignedFileList] }),
          ...(seed.readableFileList === undefined
            ? {}
            : { readableFileList: [...seed.readableFileList] }),
          ...(seed.executionPath === undefined
            ? {}
            : { executionPath: seed.executionPath }),
        },
      });
    } catch {
      document = await store.read(ownerAgentInstanceId, sequenceId);
    }
    node = document?.nodes.find((candidate) => candidate.taskId === seed.taskId);
  }
  // 先被 centralTaskContextProvider 等无清单种子抢先创建的节点：在带清单/目录的种子到达时幂等回填。
  if (
    document !== null &&
    node !== undefined &&
    ((node.assignedFileList === undefined &&
      seed.assignedFileList !== undefined &&
      seed.assignedFileList.length > 0) ||
      (node.readableFileList === undefined && seed.readableFileList !== undefined) ||
      (node.executionPath === undefined &&
        seed.executionPath !== undefined &&
        seed.executionPath.trim() !== ""))
  ) {
    try {
      document = await store.backfillAssignedFileList({
        ownerAgentInstanceId,
        sequenceId,
        expectedRevision: document.revision,
        taskId: seed.taskId,
        ...(seed.assignedFileList === undefined
          ? {}
          : { assignedFileList: seed.assignedFileList }),
        ...(seed.readableFileList === undefined
          ? {}
          : { readableFileList: seed.readableFileList }),
        ...(seed.executionPath === undefined
          ? {}
          : { executionPath: seed.executionPath }),
      });
      node = document.nodes.find((candidate) => candidate.taskId === seed.taskId);
    } catch {
      document = await store.read(ownerAgentInstanceId, sequenceId);
      node = document?.nodes.find((candidate) => candidate.taskId === seed.taskId);
    }
  }
  if (document === null || node === undefined || node.status !== "pending") return;
  try {
    await store.claimNextCenterTask({
      ownerAgentInstanceId,
      sequenceId,
      expectedRevision: document.revision,
      nowIso,
    });
  } catch {
    // 并发 claim 已由另一调用完成；保留既有状态。
  }
}
