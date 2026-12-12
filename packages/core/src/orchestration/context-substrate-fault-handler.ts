/**
 * ADR-0212 阶段 3：fault 链路（dereference → 分级取回 → 成本入账）。
 *
 * 对应 ADR-0212 §4 的 FaultHandler 策略槽与 §6 的 dereference 流程：
 *
 * ```text
 * dereference(h)
 *  ├ resident            → 返回原文（L1 会话缓存持有）
 *  ├ evicted，L1 命中     → minor fault（fetchPath=L1）：刚换出的块仍在进程内
 *  ├ evicted，L2/L3 命中  → major fault：经注入的取回端口读后备存储，
 *  │                       recallCount+1（晋升输入），markResident 发 handle-fault
 *  └ 全部未命中           → content-unavailable：显式降级信号（§1.5），
 *                           不伪造内容、不抛装配异常
 * ```
 *
 * L1 会话缓存由本处理器持有（按 token 预算逐出最冷块）；L2/L3 取回端口由调用方
 * 按数据来源注入（当前：L2 = 回访块 store 的本次候选集，L3 = 关闭胶囊导出块）。
 * 成本入账复用页表的 handle-fault 事件（带 fetchPath 与 tokenSize），
 * 本处理器不另开账目。
 */
import type {
  ContextBlockHandle,
  ContextBlockIdentity,
  ContextSubstratePageTable,
  FaultFetchPath,
} from "./context-substrate-page-table.js";

export type DereferenceResult =
  | { readonly kind: "resident-hit"; readonly content: string }
  | {
      readonly kind: "fault";
      readonly content: string;
      readonly fetchPath: FaultFetchPath;
    }
  | { readonly kind: "unknown-handle" }
  | { readonly kind: "content-unavailable" };

export type SubstrateFetchPort = (
  identity: ContextBlockIdentity,
) => Promise<string | null> | string | null;

interface SessionCacheEntry {
  content: string;
  tokenSize: number;
  lastTouchedIso: string;
}

export class ContextSubstrateFaultHandler {
  private readonly pageTable: ContextSubstratePageTable;
  private readonly sessionCacheTokenBudget: number;
  private readonly sessionCache = new Map<ContextBlockHandle, SessionCacheEntry>();
  private sessionCacheTokens = 0;

  constructor(options: {
    readonly pageTable: ContextSubstratePageTable;
    /** L1 会话缓存 token 预算（缺省 4096；0 = 不缓存）。 */
    readonly sessionCacheTokenBudget?: number;
  }) {
    this.pageTable = options.pageTable;
    this.sessionCacheTokenBudget = options.sessionCacheTokenBudget ?? 4096;
  }

  /**
   * 把原文放进 L1 会话缓存（注入/取回时调用；超限按最冷先出）。
   * 只缓存进程内副本，不改动后备存储。
   */
  rememberContent(
    handle: ContextBlockHandle,
    content: string,
    tokenSize: number,
    nowIso: string,
  ): void {
    const existing = this.sessionCache.get(handle);
    if (existing !== undefined) {
      this.sessionCacheTokens -= existing.tokenSize;
    }
    this.sessionCache.set(handle, { content, tokenSize, lastTouchedIso: nowIso });
    this.sessionCacheTokens += tokenSize;
    this.trimSessionCache();
  }

  /**
   * 取回句柄原文。分级顺序 L1 → L2 → L3；取回成功经 markResident 记账
   * （handle-fault 带 fetchPath；L2/L3 累计 recallCount）。
   * 返回 content-unavailable 时驻留状态不变（调用方按显式信号处理）。
   */
  async dereference(
    handle: ContextBlockHandle,
    nowIso: string,
    fetchPorts: {
      readonly l2Fetch?: SubstrateFetchPort;
      readonly l3Fetch?: SubstrateFetchPort;
    } = {},
  ): Promise<DereferenceResult> {
    const entry = this.pageTable.lookup(handle);
    if (entry === undefined) {
      return { kind: "unknown-handle" };
    }
    const cached = this.sessionCache.get(handle);
    if (entry.residency === "resident") {
      if (cached !== undefined) {
        cached.lastTouchedIso = nowIso;
        // Clock 引用位：驻留命中也是一次访问（ADR-0212 §6）
        this.pageTable.setReferenceBit(handle);
        return { kind: "resident-hit", content: cached.content };
      }
      /**
       * 驻留但 L1 无副本（缓存被逐出）：按 fault 路径取回。
       * 驻留状态已由装配对账保证，取回失败属于后备不一致 ⇒ 显式 unavailable。
       */
    } else if (cached !== undefined) {
      // minor fault：刚换出的块仍在会话缓存
      cached.lastTouchedIso = nowIso;
      this.pageTable.markResident(handle, nowIso, { fetchPath: "L1" });
      return { kind: "fault", content: cached.content, fetchPath: "L1" };
    }
    const fetchChain: ReadonlyArray<{
      readonly fetchPath: "L2" | "L3";
      readonly port: SubstrateFetchPort | undefined;
    }> = [
      { fetchPath: "L2", port: fetchPorts.l2Fetch },
      { fetchPath: "L3", port: fetchPorts.l3Fetch },
    ];
    for (const { fetchPath, port } of fetchChain) {
      if (port === undefined) {
        continue;
      }
      const content = await port(entry.identity);
      if (content === null) {
        continue;
      }
      this.rememberContent(handle, content, entry.tokenSize, nowIso);
      this.pageTable.markResident(handle, nowIso, { fetchPath });
      return { kind: "fault", content, fetchPath };
    }
    return { kind: "content-unavailable" };
  }

  /** L1 会话缓存当前占用的 token 数（诊断/测试用）。 */
  getSessionCacheTokenCount(): number {
    return this.sessionCacheTokens;
  }

  private trimSessionCache(): void {
    while (this.sessionCacheTokens > this.sessionCacheTokenBudget) {
      let coldestHandle: ContextBlockHandle | null = null;
      let coldestIso: string | null = null;
      for (const [handle, entry] of this.sessionCache) {
        if (coldestIso === null || entry.lastTouchedIso < coldestIso) {
          coldestHandle = handle;
          coldestIso = entry.lastTouchedIso;
        }
      }
      if (coldestHandle === null) {
        return;
      }
      const removed = this.sessionCache.get(coldestHandle);
      this.sessionCache.delete(coldestHandle);
      this.sessionCacheTokens -= removed?.tokenSize ?? 0;
    }
  }
}
