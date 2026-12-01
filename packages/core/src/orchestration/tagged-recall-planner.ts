/**
 * W3 / 用户决策（2026-12-01）：**按标签的召回选择器**（纯判定）。
 *
 * 规则：
 * 1. 只召回**本 Agent** 的候选（调用方已按 Agent 过滤，本模块不跨 Agent）；
 * 2. **剔除本次已装配**的节点（不重复引用同一内容）；
 * 3. 只召回与**当前段落共享标签**的候选；
 * 4. 排序：**决定总方向**优先，其次**近期**（`recordedAtIso` 降序）；同分保持输入顺序（稳定）；
 * 5. 预算：`floor(模型上下文 token × recallBudgetRatio)`（缺省 0.2），**不截半块**；
 *    模型上下文未知 ⇒ fail-closed（不召回），不猜。
 */
import {
  sharesAnyLabel,
  type HistorySegmentLabel,
  type HistorySegmentLabels,
} from "./history-segment-labeler.js";

export const DEFAULT_RECALL_BUDGET_RATIO = 0.2;

export interface RecallCandidate {
  readonly contextNodeIdentifier: string;
  readonly segmentIdentifier: string;
  /** 该候选段落的标签（由标签器产出）。 */
  readonly segmentLabels: HistorySegmentLabels;
  readonly recordedAtIso: string;
  /** 该候选内容的估算 token（调用方给出）。 */
  readonly estimatedTokenCount: number;
}

export type TaggedRecallSkipReason =
  | "no-candidates"
  | "no-matching-label"
  | "all-already-injected"
  | "model-context-unknown"
  | "invalid-budget"
  | "nothing-within-budget";

export type TaggedRecallPlan =
  | {
      readonly kind: "recall";
      readonly nodeIdentifiers: ReadonlyArray<string>;
      readonly selected: ReadonlyArray<RecallCandidate>;
      readonly usedTokenCount: number;
      readonly budgetTokenCount: number;
    }
  | { readonly kind: "none"; readonly reason: TaggedRecallSkipReason };

export interface PlanTaggedRecallInput {
  /** 当前段落的标签（例如"本次会话"经标签器产出的标签）。 */
  readonly currentSegmentLabels: ReadonlyArray<HistorySegmentLabel>;
  readonly candidates: ReadonlyArray<RecallCandidate>;
  readonly alreadyInjectedNodeIdentifiers: ReadonlyArray<string>;
  /** 当前模型上下文 token 数；未知 ⇒ `null`（fail-closed，不召回）。 */
  readonly modelContextTokenCount: number | null;
  readonly recallBudgetRatio?: number;
}

function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}

export function planTaggedRecall(input: PlanTaggedRecallInput): TaggedRecallPlan {
  const ratio = input.recallBudgetRatio ?? DEFAULT_RECALL_BUDGET_RATIO;
  if (!isNonNegativeFinite(ratio)) {
    return { kind: "none", reason: "invalid-budget" };
  }
  if (input.candidates.length === 0) {
    return { kind: "none", reason: "no-candidates" };
  }
  if (input.modelContextTokenCount === null) {
    return { kind: "none", reason: "model-context-unknown" };
  }
  if (!isNonNegativeFinite(input.modelContextTokenCount)) {
    return { kind: "none", reason: "invalid-budget" };
  }

  const injected = new Set(input.alreadyInjectedNodeIdentifiers);
  const { labels } = { labels: input.currentSegmentLabels };
  const candidates = input.candidates.filter(
    (candidate) => !injected.has(candidate.contextNodeIdentifier),
  );
  if (candidates.length === 0) {
    return { kind: "none", reason: "all-already-injected" };
  }

  const current: HistorySegmentLabels = {
    segmentIdentifier: "current",
    labels: [...labels],
    isDirectionDetermining: false,
    rationale: [],
  };
  const matching = candidates.filter((candidate) => sharesAnyLabel(current, candidate.segmentLabels));
  if (matching.length === 0) {
    return { kind: "none", reason: "no-matching-label" };
  }

  /** 排序：决定总方向优先 ⇒ 近期优先；保持稳定（同分按输入顺序）。 */
  const ordered = [...matching].sort((left, right) => {
    const leftDirection = left.segmentLabels.isDirectionDetermining ? 1 : 0;
    const rightDirection = right.segmentLabels.isDirectionDetermining ? 1 : 0;
    if (leftDirection !== rightDirection) return rightDirection - leftDirection;
    return right.recordedAtIso.localeCompare(left.recordedAtIso);
  });

  const budgetTokenCount = Math.floor(input.modelContextTokenCount * ratio);
  const selected: RecallCandidate[] = [];
  const nodeIdentifiers: string[] = [];
  let usedTokenCount = 0;
  for (const candidate of ordered) {
    if (!isNonNegativeFinite(candidate.estimatedTokenCount)) continue;
    if (usedTokenCount + candidate.estimatedTokenCount > budgetTokenCount) continue;
    selected.push(candidate);
    nodeIdentifiers.push(candidate.contextNodeIdentifier);
    usedTokenCount += candidate.estimatedTokenCount;
  }

  if (selected.length === 0) {
    return { kind: "none", reason: "nothing-within-budget" };
  }
  return {
    kind: "recall",
    nodeIdentifiers,
    selected,
    usedTokenCount,
    budgetTokenCount,
  };
}
