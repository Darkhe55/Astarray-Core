/**
 * 持久 Worker 运行器（UTLA §3/§4，ADR-0022 修订版）。
 *
 * 把三个既有构件粘合成「持久三级 Agent」的运行骨架：
 * - `AgentTaskSequenceStore`：该个体的权威任务列表（层一事实）；
 * - `TaskSequencePartialOrder`：ready set 选择（优先级层 → 层内 FIFO）；
 * - `AgentTaskLoop`：唤醒/排空/休眠驱动。
 *
 * 拉取 = 读取序列 → 取 ready set 队首 → CAS 领取（pending → running，
 * stale-revision 自动重读重试）；执行 = 注入的激活函数（层二，
 * 生产上是一次 WorkerAgent 激活）；完结 = CAS 落终态
 * （生产上闭合工具保证「闭合与答复绑定」，本模块只提供状态兜底）。
 */
import { DomainError } from "../core/errors.js";
import type { AgentTaskNode } from "../core/types.js";
import { AgentTaskLoop } from "./agent-task-loop.js";
import { AgentTaskSequenceStore } from "./agent-task-sequence-store.js";
import { TaskSequencePartialOrder } from "./task-sequence-partial-order.js";

/**
 * 激活终态（#2A 阶段 A）：
 * - `done` / `failed`：序列节点落终态；
 * - `blocked`：任务等待人工裁决（permission-ask / 信息不足），
 *   节点落 blocked 并保留原因，**不得**笼统标 done；
 * - `requeue`：任务被放回 pending（早停续跑 / 完成协议重试 / 取消），
 *   由本运行器重拉，不重复入列新节点。
 */
export interface WorkerActivationResult {
  readonly status: "done" | "failed" | "blocked" | "requeue";
  readonly reason?: string;
}

/** 激活函数：执行一个已领取任务（层二入口）。返回 void 视为 done（兼容旧契约）。 */
export type WorkerActivationRunner = (
  task: AgentTaskNode,
) => Promise<WorkerActivationResult | void>;

export interface PersistentWorkerRunnerOptions {
  readonly sequenceStore: AgentTaskSequenceStore;
  readonly ownerAgentInstanceId: string;
  readonly sequenceId: string;
  /** 层二激活：一次 WorkerAgent 激活。 */
  readonly activationRunner: WorkerActivationRunner;
  /** 领取重试上限（stale-revision 竞态；默认 3）。 */
  readonly maxClaimAttempts?: number;
  /** 滞留窗口毫秒（透传 AgentTaskLoop；默认 30_000）。 */
  readonly dwellMilliseconds?: number;
  /** 激活异常上报（循环不中断；任务已被兜底标 failed）。 */
  onActivationError?(task: AgentTaskNode, error: Error): void;
}

export class PersistentWorkerRunner {
  private readonly loop: AgentTaskLoop<AgentTaskNode>;
  private inFlight = 0;

  constructor(private readonly options: PersistentWorkerRunnerOptions) {
    this.loop = new AgentTaskLoop<AgentTaskNode>({
      pullNextTask: () => this.pullNextTask(),
      executeTask: (task) => this.executeTask(task),
      inFlightCount: () => this.inFlight,
      dwellMilliseconds: options.dwellMilliseconds ?? 30_000,
      onTaskError: (task, error) => {
        this.options.onActivationError?.(task, error);
      },
    });
  }

  /** 暴露循环状态（休眠/运行/停止），供扩缩控制器与诊断读取。 */
  getLoopState(): "asleep" | "running" | "stopped" {
    return this.loop.getState();
  }

  /** 发布者向本个体列表追加任务后调用（UTLA §4.1 入列即信号）。 */
  notifyTaskEnqueued(): void {
    this.loop.notifyEnqueued();
  }

  start(): void {
    this.loop.start();
  }

  async stop(): Promise<void> {
    this.loop.stop();
    await this.loop.getRunPromise();
  }

  /**
   * 拉取下一个可执行任务并 CAS 领取。
   * 序列不存在 ⇒ null（休眠信号）；竞态失败重读重试。
   */
  private async pullNextTask(): Promise<AgentTaskNode | null> {
    const maxAttempts = this.options.maxClaimAttempts ?? 3;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const document = await this.options.sequenceStore.readSequence(
        this.options.ownerAgentInstanceId,
        this.options.sequenceId,
      );
      if (document === null) {
        return null;
      }
      const readyTaskIds = new TaskSequencePartialOrder(
        document.nodes,
      ).getReadyTaskIds();
      const nextTaskId = readyTaskIds[0];
      if (nextTaskId === undefined) {
        return null;
      }
      try {
        const updated = await this.options.sequenceStore.updateSequence(
          this.options.ownerAgentInstanceId,
          this.options.sequenceId,
          document.revision,
          (current) => {
            if (current === null) {
              throw new DomainError(
                "sequence-vanished",
                "领取期间序列被移除：" + this.options.sequenceId,
              );
            }
            return {
              ...current,
              revision: current.revision + 1,
              updatedAtIso: new Date().toISOString(),
              nodes: current.nodes.map((node) =>
                node.taskId === nextTaskId
                  ? { ...node, status: "running" as const, blockReason: null }
                  : node,
              ),
            };
          },
        );
        const claimed = updated.nodes.find((node) => node.taskId === nextTaskId);
        return claimed ?? null;
      } catch (error) {
        if (error instanceof DomainError && error.errorCode === "stale-revision") {
          continue;
        }
        throw error;
      }
    }
    return null;
  }

  private async executeTask(task: AgentTaskNode): Promise<void> {
    this.inFlight += 1;
    try {
      const result = await this.options.activationRunner(task);
      const status = result?.status ?? "done";
      if (status === "requeue") {
        await this.transitionClaimedTask(task.taskId, "pending", null);
      } else if (status === "blocked") {
        await this.transitionClaimedTask(
          task.taskId,
          "blocked",
          result?.reason ?? "等待人工裁决",
        );
      } else {
        await this.transitionClaimedTask(
          task.taskId,
          status,
          status === "failed" ? (result?.reason ?? null) : null,
        );
      }
    } catch (error) {
      const failure =
        error instanceof Error ? error : new Error(String(error));
      await this.transitionClaimedTask(task.taskId, "failed", failure.message);
      throw failure;
    } finally {
      this.inFlight -= 1;
    }
  }

  /**
   * CAS 迁移已领取（running）节点到目标状态。
   * 生产路径上闭合工具通常已先行落终态
   * （「闭合与答复绑定」ADR-0209）；此时本调用检测到已非 running 则不动，
   * 只兜底「激活抛错/未闭合」的情况。
   */
  private async transitionClaimedTask(
    taskId: string,
    status: "done" | "failed" | "blocked" | "pending",
    blockReason: string | null = null,
  ): Promise<void> {
    const maxAttempts = this.options.maxClaimAttempts ?? 3;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const document = await this.options.sequenceStore.readSequence(
        this.options.ownerAgentInstanceId,
        this.options.sequenceId,
      );
      if (document === null) {
        return;
      }
      const current = document.nodes.find((node) => node.taskId === taskId);
      if (current === undefined || current.status !== "running") {
        // 闭合工具已落终态（或任务被外部迁移）：尊重权威状态，不覆盖。
        return;
      }
      try {
        await this.options.sequenceStore.updateSequence(
          this.options.ownerAgentInstanceId,
          this.options.sequenceId,
          document.revision,
          (currentDocument) => {
            if (currentDocument === null) {
              return document;
            }
            return {
              ...currentDocument,
              revision: currentDocument.revision + 1,
              updatedAtIso: new Date().toISOString(),
              nodes: currentDocument.nodes.map((node) =>
                node.taskId === taskId ? { ...node, status, blockReason } : node,
              ),
            };
          },
        );
        return;
      } catch (error) {
        if (error instanceof DomainError && error.errorCode === "stale-revision") {
          continue;
        }
        throw error;
      }
    }
  }
}
