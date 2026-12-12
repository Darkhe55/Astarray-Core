/**
 * ADR-0212 阶段 5：预取策略槽（指标驱动）。
 *
 * 依据 §9 已采集的召回指标（recallCount、lastRecallAtIso）选出**最可能再次
 * 被点名**的已驱逐块，把内容暖入 L1 会话缓存——未来的 dereference 从
 * major fault 降级为 minor fault（省一次后备取回）。
 *
 * 边界：预取**只暖缓存、不进窗口**（驻留状态不变，装配输出不变）；
 * 排序信号只来自机制已记账的指标，不引入新数据源（机制/策略分离 §1.3：
 * 本模块是默认实现，可整体替换为 DAG 后继预测等策略）。
 */
import type {
  ContextBlockHandle,
  PageTableEntry,
} from "./context-substrate-page-table.js";

/**
 * 预取候选排序：recallCount 降序（召回次数越多越可能再被需要），
 * 并列时最近召回者优先。
 */
export function planPrefetch(input: {
  readonly candidates: ReadonlyArray<PageTableEntry>;
  readonly maxCount: number;
}): ReadonlyArray<ContextBlockHandle> {
  if (input.maxCount <= 0) {
    return [];
  }
  return input.candidates
    .filter((entry) => entry.residency === "evicted")
    .sort((a, b) => {
      if (b.recallCount !== a.recallCount) {
        return b.recallCount - a.recallCount;
      }
      return (b.lastRecallAtIso ?? "").localeCompare(a.lastRecallAtIso ?? "");
    })
    .slice(0, input.maxCount)
    .map((entry) => entry.handle);
}
