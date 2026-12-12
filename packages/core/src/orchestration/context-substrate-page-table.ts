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

export interface PageTableEntry {
  readonly handle: ContextBlockHandle;
  readonly identity: ContextBlockIdentity;
  readonly costTier: ContextBlockCostTier;
  readonly tokenSize: number;
  readonly residency: HandleResidency;
  readonly lastTransitionIso: string;
}

export type SubstrateHandleEventType =
  | "handle-registered"
  | "handle-fault"
  | "handle-hit"
  | "handle-evicted";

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
}

export type MarkResidentResult =
  | { readonly kind: "resident"; readonly wasFault: boolean }
  | { readonly kind: "unknown-handle" };

interface MutableEntry {
  readonly handle: ContextBlockHandle;
  readonly identity: ContextBlockIdentity;
  readonly costTier: ContextBlockCostTier;
  tokenSize: number;
  residency: HandleResidency;
  lastTransitionIso: string;
}

export type SubstrateEventSink = (event: SubstrateHandleEvent) => void | Promise<void>;

export class ContextSubstratePageTable {
  private readonly entries = new Map<ContextBlockHandle, MutableEntry>();
  private readonly eventSink: SubstrateEventSink | null;

  constructor(options: { readonly eventSink?: SubstrateEventSink } = {}) {
    this.eventSink = options.eventSink ?? null;
  }

  private emit(event: SubstrateHandleEvent): void {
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
    };
    this.entries.set(handle, entry);
    this.emit(this.buildEvent(entry, "handle-registered", input.nowIso));
    return handle;
  }

  /**
   * 块进入窗口（本次装配包含它）。
   * `evicted → resident` 即一次召回：发出 `handle-fault`（含成本档与 tokenSize）；
   * 已驻留 ⇒ `handle-hit`（弱档命中率与复用统计的输入）；
   * 未知句柄 ⇒ `unknown-handle`（不抛错、不发事件：诊断不破坏装配）。
   */
  markResident(handle: ContextBlockHandle, nowIso: string): MarkResidentResult {
    const entry = this.entries.get(handle);
    if (entry === undefined) {
      return { kind: "unknown-handle" };
    }
    if (entry.residency === "resident") {
      this.emit(this.buildEvent(entry, "handle-hit", nowIso));
      return { kind: "resident", wasFault: false };
    }
    entry.residency = "resident";
    entry.lastTransitionIso = nowIso;
    this.emit(this.buildEvent(entry, "handle-fault", nowIso));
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
   */
  syncResidency(currentHandles: ReadonlySet<ContextBlockHandle>, nowIso: string): void {
    for (const entry of this.entries.values()) {
      if (entry.residency === "resident" && !currentHandles.has(entry.handle)) {
        this.markEvicted(entry.handle, nowIso);
      }
    }
  }

  lookup(handle: ContextBlockHandle): PageTableEntry | undefined {
    const entry = this.entries.get(handle);
    return entry === undefined ? undefined : { ...entry };
  }

  listEntries(): ReadonlyArray<PageTableEntry> {
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }
}
