/**
 * W3 / 用户决策（2026-12-01）：按标签召回选择器反例。
 */
import { describe, expect, it } from "vitest";

import { planTaggedRecall, type RecallCandidate } from "../../../packages/core/src/orchestration/tagged-recall-planner.js";
import type { HistorySegmentLabel } from "../../../packages/core/src/orchestration/history-segment-labeler.js";

function candidate(input: {
  node: string;
  labels: HistorySegmentLabel[];
  recordedAtIso?: string;
  tokens?: number;
  direction?: boolean;
}): RecallCandidate {
  return {
    contextNodeIdentifier: input.node,
    segmentIdentifier: `segment-${input.node}`,
    segmentLabels: {
      segmentIdentifier: `segment-${input.node}`,
      labels: input.labels,
      isDirectionDetermining: input.direction === true,
      rationale: [],
    },
    recordedAtIso: input.recordedAtIso ?? "2026-12-01T00:00:00.000Z",
    estimatedTokenCount: input.tokens ?? 10,
  };
}

const base = {
  currentSegmentLabels: ["bugfix" as HistorySegmentLabel],
  alreadyInjectedNodeIdentifiers: [] as string[],
  modelContextTokenCount: 1000,
};

describe("按标签召回选择器", () => {
  it("① 无候选 ⇒ none(no-candidates)", () => {
    expect(planTaggedRecall({ ...base, candidates: [] })).toEqual({
      kind: "none",
      reason: "no-candidates",
    });
  });

  it("② 本轮已装配的节点全部剔除", () => {
    const plan = planTaggedRecall({
      ...base,
      candidates: [candidate({ node: "node-a", labels: ["bugfix"] })],
      alreadyInjectedNodeIdentifiers: ["node-a"],
    });
    expect(plan).toEqual({ kind: "none", reason: "all-already-injected" });
  });

  it("③ 无同标签候选 ⇒ none(no-matching-label)", () => {
    const plan = planTaggedRecall({
      ...base,
      candidates: [candidate({ node: "node-a", labels: ["docs"] })],
    });
    expect(plan).toEqual({ kind: "none", reason: "no-matching-label" });
  });

  it("④ 有同标签即召回，且只包含同标签节点", () => {
    const plan = planTaggedRecall({
      ...base,
      candidates: [
        candidate({ node: "node-a", labels: ["bugfix"] }),
        candidate({ node: "node-b", labels: ["docs"] }),
      ],
    });
    expect(plan).toMatchObject({ kind: "recall", nodeIdentifiers: ["node-a"] });
  });

  it("⑤ 排序：决定总方向优先，其次近期", () => {
    const plan = planTaggedRecall({
      ...base,
      candidates: [
        candidate({ node: "recent", labels: ["bugfix"], recordedAtIso: "2026-11-30T00:00:00.000Z" }),
        candidate({ node: "older", labels: ["bugfix"], recordedAtIso: "2026-11-01T00:00:00.000Z" }),
        candidate({
          node: "direction",
          labels: ["bugfix"],
          direction: true,
          recordedAtIso: "2026-10-01T00:00:00.000Z",
        }),
      ],
    });
    expect(plan).toMatchObject({
      kind: "recall",
      nodeIdentifiers: ["direction", "recent", "older"],
    });
  });

  it("⑥ 预算 = 上下文 × 0.2，超预算的不截半块（整块跳过）", () => {
    const plan = planTaggedRecall({
      ...base,
      modelContextTokenCount: 100,
      candidates: [
        candidate({ node: "node-a", labels: ["bugfix"], tokens: 15, recordedAtIso: "2026-11-30T00:00:00.000Z" }),
        candidate({ node: "node-b", labels: ["bugfix"], tokens: 5, recordedAtIso: "2026-11-29T00:00:00.000Z" }),
        candidate({ node: "node-c", labels: ["bugfix"], tokens: 100, recordedAtIso: "2026-11-28T00:00:00.000Z" }),
      ],
    });
    expect(plan).toMatchObject({
      kind: "recall",
      nodeIdentifiers: ["node-a", "node-b"],
      usedTokenCount: 20,
      budgetTokenCount: 20,
    });
  });

  it("⑦ 全部超预算 ⇒ none(nothing-within-budget)", () => {
    const plan = planTaggedRecall({
      ...base,
      modelContextTokenCount: 10,
      candidates: [candidate({ node: "node-a", labels: ["bugfix"], tokens: 100 })],
    });
    expect(plan).toEqual({ kind: "none", reason: "nothing-within-budget" });
  });

  it("⑧ 模型上下文未知 ⇒ fail-closed（不召回），比例非法 ⇒ invalid-budget", () => {
    expect(
      planTaggedRecall({
        ...base,
        modelContextTokenCount: null,
        candidates: [candidate({ node: "node-a", labels: ["bugfix"] })],
      }),
    ).toEqual({ kind: "none", reason: "model-context-unknown" });
    expect(
      planTaggedRecall({
        ...base,
        recallBudgetRatio: -1,
        candidates: [candidate({ node: "node-a", labels: ["bugfix"] })],
      }),
    ).toEqual({ kind: "none", reason: "invalid-budget" });
  });
});
