/**
 * ADR-0212 阶段 2：上下文基底**页表层**（PageTable / 句柄空间）。
 *
 * 定位：罩在既有后备存储（当前为 `RecalledContextBlockStore`，L2；关闭胶囊，L3）
 * 前面的统一目录与驻留状态层——store 内部不改，降级为"L2 后备设备"。
 *
 * 语义：
 * - **句柄派生确定性**：句柄由内容身份（个体 × 节点 × sourceRevision）哈希派生，
 *   同一内容永远同一地址（幂等分配，跨进程稳定）；句柄标识内容，不标识请求者；
 * - **驻留状态**：`resident`（在本次装配窗口内）/ `evicted`（在后备存储）；
 *   每次装配用 `syncResidency` 对账——缺席者记 evicted，重新出现者记 fault；
 * - **fault 观测**：`evicted → resident` 迁移发出带 costTier 与 tokenSize 的
 *   `handle-fault` 事件——这就是句柄级的召回成本与驱逐-召回循环指标，
 *   替代阶段 1 的分区级近似；
 * - **诊断不破坏装配**：所有迁移失败返回结果联合（如 unknown-handle），
 *   事件经 sink 异步写出、异常吞掉，绝不向装配链路抛错。
 */
import { createHash } from "node:crypto";

export type ContextBlockCostTier = "L1" | "L2" | "L3" | "external";

/** 内容身份：句柄由它派生。同一内容（个体 × 节点 × 修订）永远同一地址。 */
export interface ContextBlockIdentity {
  readonly agentInstanceIdentifier: string;
  readonly contextNodeIdentifier: string;
  readonly sourceRevision: number;
}

export type ContextBlockHandle = string;

export function deriveContextBlockHandle(identity: ContextBlockIdentity): ContextBlockHandle {
  const digest = createHash("sha256")
    .update(
      [
        identity.agentInstanceIdentifier,
        identity.contextNodeIdentifier,
        String(identity.sourceRevision),
      ].join(" "),
    )
    .digest("hex")
    .slice(0, 24);
  return "ctxblk-" + digest;
}

export type HandleResidency = "resident" | "evicted";

/** fault 取回路径（成本入账）：L1 会话缓存 minor / L2 后备 major / L3 长期 major。 */
export type FaultFetchPath = "L1" | "L2" | "L3";

export interface PageTableEntry {
  readonly handle: ContextBlockHandle;
  readonly identity: ContextBlockIdentity;
  readonly costTier: ContextBlockCostTier;
  readonly tokenSize: number;
  readonly residency: HandleResidency;
  readonly lastTransitionIso: string;
  /** L2/L3 major fault 召回次数（ADR-0212 §3 晋升判定输入，阶段 4 消费）。 */
  readonly recallCount: number;
  readonly lastRecallAtIso: string | null;
  /** Clock 引用位（ADR-0212 §6）：任何访问置位；置换扫描时清位给二次机会。 */
  readonly referenceBit: boolean;
}

export type SubstrateHandleEventType =
  | "handle-registered"
  | "handle-fault"
  | "handle-hit"
  | "handle-evicted"
  | "handle-promoted"
  | "handle-prefetched"
  | "handle-audited";

export interface SubstrateHandleEvent {
  readonly schemaVersion: 1;
  readonly eventType: SubstrateHandleEventType;
  readonly recordedAtIso: string;
  readonly handle: ContextBlockHandle;
  readonly agentInstanceIdentifier: string;
  readonly contextNodeIdentifier: string;
  readonly sourceRevision: number;
  readonly costTier: ContextBlockCostTier;
  readonly tokenSize: number;
  /** 仅 handle-fault：本次取回路径（成本入账，ADR-0212 §6）。 */
  readonly fetchPath?: FaultFetchPath;
  /** 仅 handle-audited：无损抽样校验结果（ADR-0212 §9，阶段 5）。 */
  readonly auditOutcome?: "match" | "mismatch" | "unverifiable";
}

/**
 * ADR-0212 §8：强相关闭包超预算的显式信号（降级显式化，机制不偷偷降级）。
 * 非句柄级事件，与句柄事件同流落盘。
 */
export interface SubstrateOverflowSignalEvent {
  readonly schemaVersion: 1;
  readonly eventType: "working-set-overflow";
  readonly recordedAtIso: string;
  readonly agentInstanceIdentifier: string;
  readonly missionTaskIdentifier: string | null;
  readonly requiredTokens: number;
  readonly budgetTokens: number;
  readonly strongHandleCount: number;
  /** true ⇒ 本次组装被阻塞（ADR-0212 §5 第 2 步）；false ⇒ 只观测。 */
  readonly isBlocking: boolean;
}

export type SubstrateEvent = SubstrateHandleEvent | SubstrateOverflowSignalEvent | SubstratePressureSignalEvent;

/**
 * ADR-0212 §8：弱档全部扫完仍腾不出帧（Clock 两轮扫描耗尽）。
 * 只记指标；持续出现说明预算与任务粒度失配。
 */
export interface SubstratePressureSignalEvent {
  readonly schemaVersion: 1;
  readonly eventType: "weak-cache-pressure";
  readonly recordedAtIso: string;
  readonly agentInstanceIdentifier: string;
  readonly missionTaskIdentifier: string | null;
  readonly neededFreeTokens: number;
  readonly freedTokens: number;
  readonly victimCount: number;
}

export type MarkResidentResult =
  | { readonly kind: "resident"; readonly wasFault: boolean }
  | { readonly kind: "unknown-handle" };

interface MutableEntry {
  readonly handle: ContextBlockHandle;
  readonly identity: ContextBlockIdentity;
  costTier: ContextBlockCostTier;
  tokenSize: number;
  residency: HandleResidency;
  lastTransitionIso: string;
  recallCount: number;
  lastRecallAtIso: string | null;
  referenceBit: boolean;
}

export type SubstrateEventSink = (event: SubstrateEvent) => void | Promise<void>;

export class ContextSubstratePageTable {
  private readonly entries = new Map<ContextBlockHandle, MutableEntry>();
  private readonly eventSink: SubstrateEventSink | null;

  constructor(options: { readonly eventSink?: SubstrateEventSink } = {}) {
    this.eventSink = options.eventSink ?? null;
  }

  private emit(event: SubstrateEvent): void {
    if (this.eventSink === null) {
      return;
    }
    // 诊断事件不得成为装配的单点故障（对齐 emitRuntimeEvent 纪律）。
    void Promise.resolve(this.eventSink(event)).catch(() => {});
  }

  private buildEvent(
    entry: MutableEntry,
    eventType: SubstrateHandleEventType,
    recordedAtIso: string,
  ): SubstrateHandleEvent {
    return {
      schemaVersion: 1,
      eventType,
      recordedAtIso,
      handle: entry.handle,
      agentInstanceIdentifier: entry.identity.agentInstanceIdentifier,
      contextNodeIdentifier: entry.identity.contextNodeIdentifier,
      sourceRevision: entry.identity.sourceRevision,
      costTier: entry.costTier,
      tokenSize: entry.tokenSize,
    };
  }

  /**
   * 登记后备目录项（幂等）：同内容重复登记 ⇒ 同一句柄，不追加目录项、不重复事件；
   * 已驻留的条目保持驻留（目录登记不改窗口状态）。
   */
  registerBackingBlock(input: {
    readonly identity: ContextBlockIdentity;
    readonly costTier: ContextBlockCostTier;
    readonly tokenSize: number;
    readonly nowIso: string;
  }): ContextBlockHandle {
    const handle = deriveContextBlockHandle(input.identity);
    const existing = this.entries.get(handle);
    if (existing !== undefined) {
      existing.tokenSize = input.tokenSize;
      return handle;
    }
    const entry: MutableEntry = {
      handle,
      identity: input.identity,
      costTier: input.costTier,
      tokenSize: input.tokenSize,
      residency: "evicted",
      lastTransitionIso: input.nowIso,
      recallCount: 0,
      lastRecallAtIso: null,
      referenceBit: false,
    };
    this.entries.set(handle, entry);
    this.emit(this.buildEvent(entry, "handle-registered", input.nowIso));
    return handle;
  }

  /**
   * 块进入窗口（本次装配包含它）。
   * `evicted → resident` 即一次召回：发出 `handle-fault`（含成本档、tokenSize 与
   * 取回路径 fetchPath）；major fault（L2/L3 取回）同时累计 `recallCount`
   * （ADR-0212 §3 晋升判定输入）。已驻留 ⇒ `handle-hit`；
   * 未知句柄 ⇒ `unknown-handle`（不抛错、不发事件：诊断不破坏装配）。
   */
  markResident(
    handle: ContextBlockHandle,
    nowIso: string,
    options: { readonly fetchPath?: FaultFetchPath } = {},
  ): MarkResidentResult {
    const entry = this.entries.get(handle);
    if (entry === undefined) {
      return { kind: "unknown-handle" };
    }
    if (entry.residency === "resident") {
      entry.referenceBit = true;
      this.emit(this.buildEvent(entry, "handle-hit", nowIso));
      return { kind: "resident", wasFault: false };
    }
    entry.residency = "resident";
    entry.lastTransitionIso = nowIso;
    entry.referenceBit = true;
    if (options.fetchPath === "L2" || options.fetchPath === "L3") {
      entry.recallCount += 1;
      entry.lastRecallAtIso = nowIso;
    }
    const event = this.buildEvent(entry, "handle-fault", nowIso);
    this.emit(
      options.fetchPath === undefined ? event : { ...event, fetchPath: options.fetchPath },
    );
    return { kind: "resident", wasFault: true };
  }

  /** 块离开窗口：记 evicted 并发事件；已 evicted ⇒ 静默（幂等）。 */
  markEvicted(handle: ContextBlockHandle, nowIso: string): void {
    const entry = this.entries.get(handle);
    if (entry === undefined || entry.residency === "evicted") {
      return;
    }
    entry.residency = "evicted";
    entry.lastTransitionIso = nowIso;
    this.emit(this.buildEvent(entry, "handle-evicted", nowIso));
  }

  /**
   * 装配对账：所有**驻留但不在本次集合**中的条目记 evicted（逐出发事件）。
   * 调用方负责先 `markResident` 本次注入的全部句柄，再调用本方法。
   * 传入 `agentInstanceIdentifier` 时只对账该个体的条目——地址空间按个体隔离，
   * 避免交替装配互相驱逐（ADR-0212 §7 共享语义的当前粒度）。
   */
  syncResidency(
    currentHandles: ReadonlySet<ContextBlockHandle>,
    nowIso: string,
    options: { readonly agentInstanceIdentifier?: string } = {},
  ): void {
    for (const entry of this.entries.values()) {
      if (
        options.agentInstanceIdentifier !== undefined &&
        entry.identity.agentInstanceIdentifier !== options.agentInstanceIdentifier
      ) {
        continue;
      }
      if (entry.residency === "resident" && !currentHandles.has(entry.handle)) {
        this.markEvicted(entry.handle, nowIso);
      }
    }
  }

  /**
   * Clock 引用位操作（ADR-0212 §6）：dereference 驻留命中时置位；
   * 置换扫描给二次机会时清位。未知句柄静默（诊断不破坏装配）。
   */
  setReferenceBit(handle: ContextBlockHandle): void {
    const entry = this.entries.get(handle);
    if (entry !== undefined) {
      entry.referenceBit = true;
    }
  }

  clearReferenceBit(handle: ContextBlockHandle): void {
    const entry = this.entries.get(handle);
    if (entry !== undefined) {
      entry.referenceBit = false;
    }
  }

  /**
   * 晋升到 L3 老年代（ADR-0212 §3，阶段 4）：recallCount 驱动，
   * 由调用方在完成长期记忆写入后调用；发 handle-promoted 事件。
   * 幂等：已是 L3 不再发事件。未知句柄返回 false。
   */
  promote(handle: ContextBlockHandle, nowIso: string): boolean {
    const entry = this.entries.get(handle);
    if (entry === undefined || entry.costTier === "L3") {
      return false;
    }
    entry.costTier = "L3";
    entry.lastTransitionIso = nowIso;
    this.emit(this.buildEvent(entry, "handle-promoted", nowIso));
    return true;
  }

  /**
   * 预取记账（ADR-0212 §4 预取策略槽，阶段 5）：内容暖入 L1 会话缓存后调用，
   * 发 handle-prefetched 事件（驻留状态不变——预取不进窗口，不改装配输出）。
   * 未知句柄返回 false。
   */
  recordPrefetch(handle: ContextBlockHandle, nowIso: string): boolean {
    const entry = this.entries.get(handle);
    if (entry === undefined) {
      return false;
    }
    this.emit(this.buildEvent(entry, "handle-prefetched", nowIso));
    return true;
  }

  /**
   * 无损抽样校验记账（ADR-0212 §9，阶段 5）：发 handle-audited 事件
   * （match/mismatch/unverifiable）。未知句柄返回 false。
   */
  recordAudit(
    handle: ContextBlockHandle,
    outcome: "match" | "mismatch" | "unverifiable",
    nowIso: string,
  ): boolean {
    const entry = this.entries.get(handle);
    if (entry === undefined) {
      return false;
    }
    this.emit({ ...this.buildEvent(entry, "handle-audited", nowIso), auditOutcome: outcome });
    return true;
  }

  lookup(handle: ContextBlockHandle): PageTableEntry | undefined {
    const entry = this.entries.get(handle);
    return entry === undefined ? undefined : { ...entry };
  }

  listEntries(): ReadonlyArray<PageTableEntry> {
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }
}
