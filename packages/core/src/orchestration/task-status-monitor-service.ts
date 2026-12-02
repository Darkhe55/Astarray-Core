/**
 * MISSION-WRITE-01 切片 7（2026-11-29）：**任务状态监视器服务**。
 *
 * 从门面抽出任务监视器：按固定间隔轮询权威 mission 状态，状态变化才发事件；
 * 终态时停监视、捕获权威结果、发 `task-finished`，并释放指令槽位补一条。
 *
 * 边界：
 * - 计时器与在途轮询登记由本服务持有（门面 shutdown 调 `stopAll`）；
 * - 记录、状态映射、结果捕获、事件、槽位释放全部经端口注入；
 * - 轮询失败**不抛出**（不得产生未处理拒绝），按 `blocked` 处理（与既有实现一致）。
 */
export interface TaskMonitorRecord {
  missionIdentifier: string | null;
  status: string;
  revision: number;
  summaryPreview: string | null;
}

export interface TaskStatusMonitorPorts {
  readonly pollIntervalMilliseconds: number;
  isClosed(): boolean;
  findTaskRecord(taskIdentifier: string): TaskMonitorRecord | undefined;
  queryMissionStatus(missionIdentifier: string): Promise<unknown>;
  mapMissionStatus(missionStatus: unknown): string;
  isTerminalStatus(status: string): boolean;
  captureAuthoritativeResult(record: TaskMonitorRecord): Promise<void>;
  emitTaskFinished(event: { taskIdentifier: string; status: string; revision: number }): void;
  emitTaskStatus(event: { taskIdentifier: string; status: string; revision: number }): void;
  releaseInstructionSlot(record: TaskMonitorRecord, status: string): Promise<void>;
  /** 2026-12-02：任务仍有进展时续指令心跳；缺省不启用。 */
  touchInstructionHeartbeat?(record: TaskMonitorRecord): void;
  createInterval(callback: () => void, milliseconds: number): unknown;
  clearInterval(timer: unknown): void;
  /** 登记在途轮询（门面 shutdown 等待用；实现须吞掉拒绝，避免未处理拒绝）。 */
  trackPoll(promise: Promise<void>): void;
}

export class TaskStatusMonitorService {
  private readonly timers = new Map<string, unknown>();

  constructor(private readonly ports: TaskStatusMonitorPorts) {}

  /** 只有终态发 task-finished，其余状态发 task-status。 */
  start(taskIdentifier: string): void {
    if (this.timers.has(taskIdentifier)) {
      return;
    }
    const timer = this.ports.createInterval(() => {
      this.ports.trackPoll(this.pollOnce(taskIdentifier));
    }, this.ports.pollIntervalMilliseconds);
    this.timers.set(taskIdentifier, timer);
    this.ports.trackPoll(this.pollOnce(taskIdentifier));
  }

  stop(taskIdentifier: string): void {
    const timer = this.timers.get(taskIdentifier);
    if (timer === undefined) return;
    this.ports.clearInterval(timer);
    this.timers.delete(taskIdentifier);
  }

  stopAll(): void {
    for (const taskIdentifier of [...this.timers.keys()]) {
      this.stop(taskIdentifier);
    }
  }

  getActiveTaskIdentifiers(): string[] {
    return [...this.timers.keys()];
  }

  async pollOnce(taskIdentifier: string): Promise<void> {
    const record = this.ports.findTaskRecord(taskIdentifier);
    if (record === undefined || record.missionIdentifier === null || this.ports.isClosed()) {
      return;
    }
    if (this.ports.isTerminalStatus(record.status)) {
      return;
    }
    this.ports.touchInstructionHeartbeat?.(record);
    let status: string;
    try {
      const missionStatus = (await this.ports.queryMissionStatus(record.missionIdentifier)) as {
        summary?: { status?: string } | null;
        taskChain?: { revision?: number; tasks: Array<{ status: string }> } | null;
      };
      const taskChainRevision = missionStatus.taskChain?.revision;
      if (
        typeof taskChainRevision === "number" &&
        Number.isFinite(taskChainRevision) &&
        taskChainRevision > record.revision
      ) {
        record.revision = taskChainRevision;
      }
      status = this.ports.mapMissionStatus(missionStatus);
    } catch {
      status = "blocked";
    }
    if (this.ports.isClosed() || status === record.status) {
      return;
    }
    record.status = status;
    if (this.ports.isTerminalStatus(status)) {
      this.stop(taskIdentifier);
      /**
       * 2026-12-02：结果捕获失败（例如 blocked 任务的失败链）不得阻止槽位释放。
       * 否则指令窗口永久被占满，后续提交全部排队 ⇒ GUI 表现为"发消息被吞"。
       */
      try {
        await this.ports.captureAuthoritativeResult(record);
      } catch {
        // 捕获失败不改终态；释放槽位仍必须发生。
      }
      if (this.ports.isClosed()) {
        return;
      }
      this.ports.emitTaskFinished({
        taskIdentifier,
        status,
        revision: record.revision,
      });
      /**
       * SMART-01（用户裁决）：主 Agent 已完成并持久化交办 ⇒ 释放槽位。
       *
       * 释放依据是"任务终态 + 已提交回执"，**不等待下级成果**。
       */
      await this.ports.releaseInstructionSlot(record, status).catch(() => undefined);
      return;
    }
    this.ports.emitTaskStatus({
      taskIdentifier,
      status,
      revision: record.revision,
    });
  }
}
