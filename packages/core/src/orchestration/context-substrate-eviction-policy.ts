/**
 * ADR-0212 阶段 4：EvictionPolicy 策略槽——弱档置换（Clock 二次机会）。
 *
 * 对应 ADR-0212 §6 的 victimize 顺序：
 * 1. **弱档未命中块**（引用位为 0，纯推测填充）→ 直接让位，最冷先逐；
 * 2. **弱档命中块**（引用位为 1）→ Clock 二次机会：清引用位后本轮保留；
 *    仅当第一轮腾出仍不足时，才按最冷顺序逐出这些块；
 * 3. pinned（强档）永不触碰——本模块只接受弱档候选，强档由流水线先行排除；
 * 4. 两轮扫完仍腾不出 ⇒ `isPressure = true`（weak-cache-pressure 信号输入）。
 *
 * 本模块是纯函数策略：只产出计划，不触碰页表状态；
 * 执行（markEvicted / clearReferenceBit）由调用方完成。
 */
import type {
  ContextBlockHandle,
  PageTableEntry,
} from "./context-substrate-page-table.js";

export interface WeakVictimizationPlan {
  /** 逐出清单（执行顺序 = 逐出顺序）。 */
  readonly victimHandles: ReadonlyArray<ContextBlockHandle>;
  /** 二次机会清单：引用位应被清、本轮保留。 */
  readonly secondChancedHandles: ReadonlyArray<ContextBlockHandle>;
  /** 逐出可腾出的 token 总量。 */
  readonly freedTokens: number;
  /** 两轮扫描后仍不足以腾出 neededFreeTokens（weak-cache-pressure）。 */
  readonly isPressure: boolean;
}

function coldestFirst(
  entries: ReadonlyArray<PageTableEntry>,
): PageTableEntry[] {
  return [...entries].sort((a, b) =>
    a.lastTransitionIso.localeCompare(b.lastTransitionIso),
  );
}

/**
 * 制定弱档逐出计划：从 candidates 中腾出至少 neededFreeTokens。
 * neededFreeTokens <= 0 ⇒ 无受害者、无二次机会（调用方快速路径应先判断）。
 */
export function planWeakVictimization(input: {
  readonly candidates: ReadonlyArray<PageTableEntry>;
  readonly neededFreeTokens: number;
}): WeakVictimizationPlan {
  if (input.neededFreeTokens <= 0 || input.candidates.length === 0) {
    return {
      victimHandles: [],
      secondChancedHandles: [],
      freedTokens: 0,
      isPressure: input.neededFreeTokens > 0,
    };
  }
  const victims: ContextBlockHandle[] = [];
  const secondChanced: ContextBlockHandle[] = [];
  let freedTokens = 0;
  /** 第一轮：引用位为 0 的候选（未命中块），最冷先逐。 */
  for (const entry of coldestFirst(
    input.candidates.filter((candidate) => !candidate.referenceBit),
  )) {
    if (freedTokens >= input.neededFreeTokens) {
      break;
    }
    victims.push(entry.handle);
    freedTokens += entry.tokenSize;
  }
  /**
   * 第二轮：引用位为 1 的候选（命中块）——先全部清位给二次机会；
   * 第一轮已足够 ⇒ 本轮保留；仍不足 ⇒ 按最冷顺序逐出。
   */
  const referenced = coldestFirst(
    input.candidates.filter((candidate) => candidate.referenceBit),
  );
  if (freedTokens >= input.neededFreeTokens) {
    secondChanced.push(...referenced.map((entry) => entry.handle));
  } else {
    for (const entry of referenced) {
      if (freedTokens >= input.neededFreeTokens) {
        secondChanced.push(entry.handle);
        continue;
      }
      victims.push(entry.handle);
      freedTokens += entry.tokenSize;
    }
  }
  return {
    victimHandles: victims,
    secondChancedHandles: secondChanced,
    freedTokens,
    isPressure: freedTokens < input.neededFreeTokens,
  };
}

/**
 * 弱档准入（策略槽默认实现）：Clock 逐出后的留存者按最冷优先排序注入。
 * 未来可替换为引用位/邻接/DAG 后继预测（ADR-0212 §4 admitWeak）。
 */
export function admitWeakCandidates(input: {
  readonly candidates: ReadonlyArray<PageTableEntry>;
  readonly victimHandles: ReadonlySet<ContextBlockHandle>;
}): ReadonlyArray<PageTableEntry> {
  return coldestFirst(
    input.candidates.filter((candidate) => !input.victimHandles.has(candidate.handle)),
  );
}
