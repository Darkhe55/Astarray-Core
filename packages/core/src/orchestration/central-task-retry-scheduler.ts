/**
 * ADR-0209（C7）：retry-wait 的真实唤醒调度。
 *
 * 持久化仍由 CentralTaskStore 负责；本类只管理计时器与恢复事件：
 * - 定时到期 → 调用 resumeRetry(now)；
 * - network-restored / configuration-changed → 立即尝试；
 * - release() 清理计时器，避免进程关闭后残留。
 */
import { DomainError } from "../core/errors.js";
import type {
  CentralTaskStore} from "./central-task-store.js";
import {
  type CentralTaskSequenceDocument,
} from "./central-task-store.js";

export interface CentralTaskRetryTimerPort {
  setTimer(callback: () => void, delayMilliseconds: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface CentralTaskRetrySchedulerOptions {
  readonly store: CentralTaskStore;
  readonly nowIso?: () => string;
  readonly timerPort?: CentralTaskRetryTimerPort;
  readonly onError?: (error: unknown) => void;
}

export class CentralTaskRetryScheduler {
  private readonly store: CentralTaskStore;
  private readonly nowIso: () => string;
  private readonly timerPort: CentralTaskRetryTimerPort;
  private readonly onError: (error: unknown) => void;
  private readonly timers = new Map<string, unknown>();

  constructor(options: CentralTaskRetrySchedulerOptions) {
    this.store = options.store;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
    this.timerPort =
      options.timerPort ?? {
        setTimer: (callback, delay) => setTimeout(callback, delay),
        clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      };
    this.onError = options.onError ?? (() => undefined);
  }

  private key(ownerAgentInstanceId: string, sequenceId: string, taskId: string): string {
    return ownerAgentInstanceId + "/" + sequenceId + "/" + taskId;
  }

  private clear(key: string): void {
    const handle = this.timers.get(key);
    if (handle !== undefined) {
      this.timerPort.clearTimer(handle);
      this.timers.delete(key);
    }
  }

  async schedule(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly taskId: string;
    readonly nextAttemptAtIso: string | null;
  }): Promise<void> {
    const key = this.key(input.ownerAgentInstanceId, input.sequenceId, input.taskId);
    this.clear(key);
    if (input.nextAttemptAtIso === null) return;
    const delay = Math.max(0, Date.parse(input.nextAttemptAtIso) - Date.parse(this.nowIso()));
    const handle = this.timerPort.setTimer(() => {
      this.timers.delete(key);
      void this.resume({
        ownerAgentInstanceId: input.ownerAgentInstanceId,
        sequenceId: input.sequenceId,
        taskId: input.taskId,
        wakeEvent: "now",
      }).catch(this.onError);
    }, delay);
    this.timers.set(key, handle);
  }

  async resume(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly taskId: string;
    readonly wakeEvent: "now" | "network-restored" | "configuration-changed";
  }): Promise<{
    readonly document: CentralTaskSequenceDocument;
    readonly resumed: boolean;
    readonly reason: string | null;
  }> {
    const document = await this.store.read(input.ownerAgentInstanceId, input.sequenceId);
    if (document === null) {
      throw new DomainError("task-sequence-not-found", "中心任务序列不存在");
    }
    const result = await this.store.resumeRetry({
      ownerAgentInstanceId: input.ownerAgentInstanceId,
      sequenceId: input.sequenceId,
      expectedRevision: document.revision,
      taskId: input.taskId,
      wakeEvent: input.wakeEvent,
      nowIso: this.nowIso(),
    });
    if (result.resumed) {
      this.clear(this.key(input.ownerAgentInstanceId, input.sequenceId, input.taskId));
    }
    return result;
  }

  async notifyNetworkRestored(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly taskId: string;
  }): Promise<{ readonly resumed: boolean }> {
    const result = await this.resume({ ...input, wakeEvent: "network-restored" });
    return { resumed: result.resumed };
  }

  async notifyConfigurationChanged(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly taskId: string;
  }): Promise<{ readonly resumed: boolean }> {
    const result = await this.resume({ ...input, wakeEvent: "configuration-changed" });
    return { resumed: result.resumed };
  }

  release(): void {
    for (const handle of this.timers.values()) {
      this.timerPort.clearTimer(handle);
    }
    this.timers.clear();
  }
}
