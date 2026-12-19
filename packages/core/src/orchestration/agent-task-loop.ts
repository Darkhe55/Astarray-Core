/**
 * 统一任务列表循环（UTLA §3/§4，docs/design/UNIFIED_TASK_LOOP_ARCHITECTURE_2026-12-19.md）。
 *
 * 每个 Agent 的运行驱动器：
 * - 入列信号唤醒 → 循环拉取（层一端口决定顺序：优先级层 → 层内 FIFO）→ 执行（层二端口）；
 * - 排空后进入滞留窗口（hysteresis），窗口内无新任务才休眠；
 * - 休眠判定 = 列表为空 ∧ 无在途 ∧ 无等待回流反馈（§4.4）；
 * - 防丢失唤醒：信号登记先于休眠点检查，dwell 窗口可被取消并正常兑现（§4.3）。
 *
 * 本模块只做驱动，不持有任务存储与模型：列表、在途、反馈计数全部是注入端口。
 *
 * 宿主契约：任何「使列表非空 / 改变静止判定」的写入（新任务、反馈回流、
 * 在途完结）都必须调用 notifyEnqueued()。唤醒信号只是加速器（§9 不变式 4），
 * 但宿主不发信号时本模块无法感知外部变化——这是层一写入方的义务。
 */

/** 循环可见的任务句柄（形状由宿主决定，本模块只透传）。 */
export type LoopTaskHandle = unknown;

export interface AgentTaskLoopPorts<TTask = LoopTaskHandle> {
  /** 拉取下一个可执行任务；空返回 null。顺序由层一（优先级层 → 层内 FIFO）保证。 */
  pullNextTask(): Promise<TTask | null>;
  /** 执行一个任务（层二入口）。抛错视为任务失败，由宿主自行回写状态机。 */
  executeTask(task: TTask): Promise<void>;
  /** 在途任务数（已拉出未完结）。 */
  inFlightCount(): number;
  /** 等待回流的反馈数（§4.4；缺省按 0）。 */
  pendingFeedbackCount?(): number;
  /** 排空后的滞留窗口毫秒（§4.5；默认 30_000，下限 0）。 */
  dwellMilliseconds?: number;
  /** 可注入计时器（测试用假时钟）。 */
  setTimer?(callback: () => void, delayMilliseconds: number): unknown;
  clearTimer?(handle: unknown): void;
  /** 执行异常上报（不中断循环；宿主决定升级路径）。 */
  onTaskError?(task: TTask, error: Error): void;
}

export type AgentTaskLoopState = "asleep" | "running" | "stopped";

export class AgentTaskLoop<TTask = LoopTaskHandle> {
  private state: AgentTaskLoopState = "asleep";
  private runPromise: Promise<void> | null = null;
  /** 待消费的唤醒信号（§4.3：先订阅后检查语义的事实源）。 */
  private wakePending = false;
  private wakeWaiters: Array<() => void> = [];
  private dwellHandle: unknown = null;
  private dwellResolve: (() => void) | null = null;

  constructor(private readonly ports: AgentTaskLoopPorts<TTask>) {}

  getState(): AgentTaskLoopState {
    return this.state;
  }

  /** 运行中的等待句柄（测试与关停用；未在运行时返回 null）。 */
  getRunPromise(): Promise<void> | null {
    return this.runPromise;
  }

  /**
   * §4.1 入列即信号：取消滞留窗口（并兑现其 Promise）、唤醒休眠循环。
   * 可重复调用（多次入列合并为一次唤醒），幂等。
   */
  notifyEnqueued(): void {
    this.wakePending = true;
    this.cancelDwell();
    const waiters = this.wakeWaiters.splice(0);
    for (const waiter of waiters) {
      waiter();
    }
    if (this.state === "asleep") {
      this.start();
    }
  }

  /** 启动循环；运行中（含休眠等待）/已停止时幂等。停止是终态，不再重启。 */
  start(): void {
    if (this.state === "stopped" || this.runPromise !== null) {
      return;
    }
    this.state = "running";
    this.runPromise = this.runLoop().finally(() => {
      this.runPromise = null;
    });
  }

  /** 停止循环：当前在执行的 executeTask 完成后退出，不再拉取新任务。 */
  stop(): void {
    if (this.state === "stopped") {
      return;
    }
    this.state = "stopped";
    // 唤醒可能阻塞中的等待，让循环按 stopped 退出。
    this.wakePending = true;
    this.cancelDwell();
    const waiters = this.wakeWaiters.splice(0);
    for (const waiter of waiters) {
      waiter();
    }
  }

  private setTimer(callback: () => void, delayMilliseconds: number): unknown {
    return this.ports.setTimer !== undefined
      ? this.ports.setTimer(callback, delayMilliseconds)
      : setTimeout(callback, delayMilliseconds);
  }

  private clearTimer(handle: unknown): void {
    if (this.ports.clearTimer !== undefined) {
      this.ports.clearTimer(handle);
    } else {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    }
  }

  private cancelDwell(): void {
    if (this.dwellHandle === null) {
      return;
    }
    this.clearTimer(this.dwellHandle);
    this.dwellHandle = null;
    const resolve = this.dwellResolve;
    this.dwellResolve = null;
    resolve?.();
  }

  /**
   * 登记 waiter 等待唤醒信号。
   * §4.3 防丢失唤醒的事实源是 runLoop 里的两个信号消费点（拉取后、窗口后）：
   * 从「消费点检查」到本函数「登记 waiter」之间是同步路径，信号不可能插队；
   * 信号只要到过，必然已被消费点转成「立即回到拉取」。
   */
  private waitForWake(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.wakeWaiters.push(resolve);
    });
  }

  private dwellWindow(): Promise<void> {
    const dwell = Math.max(0, this.ports.dwellMilliseconds ?? 30_000);
    if (dwell === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.dwellResolve = resolve;
      this.dwellHandle = this.setTimer(() => {
        this.dwellHandle = null;
        this.dwellResolve = null;
        resolve();
      }, dwell);
    });
  }

  private isQuiescent(): boolean {
    return (
      this.ports.inFlightCount() === 0 &&
      (this.ports.pendingFeedbackCount?.() ?? 0) === 0
    );
  }

  private async runLoop(): Promise<void> {
    while (this.state === "running") {
      // 排空阶段：持续拉取直到列表为空。
      const task = await this.ports.pullNextTask();
      if (task !== null) {
        try {
          await this.ports.executeTask(task);
        } catch (error) {
          this.ports.onTaskError?.(
            task,
            error instanceof Error ? error : new Error(String(error)),
          );
        }
        continue;
      }
      if (this.state !== "running") {
        break;
      }
      // 有待消费信号 ⇒ 立即回到拉取（信号对应的任务可能已入列）。
      if (this.wakePending) {
        this.wakePending = false;
        continue;
      }
      if (this.isQuiescent()) {
        // §4.5：静止 ⇒ 滞留窗口；窗口内 notifyEnqueued 会取消窗口并置信号。
        await this.dwellWindow();
        if (this.state !== "running") {
          break;
        }
        if (this.wakePending) {
          this.wakePending = false;
          continue;
        }
        // 最终空检查后休眠；waitForWake 内部「先订阅后检查」兜底竞态。
        this.state = "asleep";
        await this.waitForWake();
        if (this.state === "asleep") {
          // 被信号唤醒且未被 stop：恢复运行。
          this.state = "running";
        }
      } else {
        // §4.4：有在途/等待反馈 ⇒ 不休眠，等唤醒信号（反馈回流会 notifyEnqueued）。
        await this.waitForWake();
      }
    }
  }
}
