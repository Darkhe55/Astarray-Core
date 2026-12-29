/**
 * 应用门面关闭/收尾子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 shutdown（行为逐字保留）：幂等关闭标记 → 清长任务汇报定时器 → 卸载原始请求/返回接收方并 flush →
 * 逐会话标记 closed 并广播 session-status → 停止状态监视器 → 等待在途轮询 → 清空会话/任务/监听器 → runtime.shutdown()。
 * 可变字段（isClosedFlag / longRunReportTimer / rawExchangeStore）经 host 的 getter/setter 读写 facade 本体状态。
 */
import { setRawExchangeSink } from "../runtime/raw-exchange-journal.js";
import type { PublicAstarrayEvent, PublicSessionState } from "../public-sdk-types.js";

export interface ShutdownFacetHost {
  isClosedFlag: boolean;
  longRunReportTimer: ReturnType<typeof setInterval> | null;
  readonly rawExchangeStore: { flush(): Promise<unknown> } | null;
  readonly sessionStates: Map<string, PublicSessionState>;
  readonly inFlightPolls: Set<Promise<unknown>>;
  emit(event: PublicAstarrayEvent): void;
  nextSessionEventRevision(sessionId: string): number;
  nextEventIdempotencyId(): string;
  getTaskStatusMonitorService(): { stopAll(): void };
  clearAllMissionTasks(): void;
  clearListeners(): void;
  shutdownRuntime(): Promise<void>;
}

export class ShutdownFacet {
  constructor(private readonly host: ShutdownFacetHost) {}

async shutdown(): Promise<void> {
    if (this.host.isClosedFlag) {
      return;
    }
    this.host.isClosedFlag = true;
    if (this.host.longRunReportTimer !== null) {
      clearInterval(this.host.longRunReportTimer);
      this.host.longRunReportTimer = null;
    }
    /**
     * astarray-dev：卸载本门面安装的原始请求/返回接收方并 flush 排队写入。
     * 不卸载的话，门面关闭后同进程的运行时记录仍会写入本门面的状态目录。
     */
    if (this.host.rawExchangeStore !== null) {
      setRawExchangeSink(null);
      await this.host.rawExchangeStore.flush().catch(() => undefined);
    }
    for (const [sessionId, state] of this.host.sessionStates) {
      state.status = "closed";
      this.host.emit({
        eventType: "session-status",
        sessionId,
        status: "closed",
        revision: this.host.nextSessionEventRevision(sessionId),
        idempotencyId: this.host.nextEventIdempotencyId(),
      });
    }
    this.host.getTaskStatusMonitorService().stopAll();
    await Promise.allSettled([...this.host.inFlightPolls]);
    this.host.sessionStates.clear();
    this.host.clearAllMissionTasks();
    this.host.clearListeners();
    await this.host.shutdownRuntime();
  }
}
