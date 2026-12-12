/**
 * ADR-0212 阶段 5：预取策略（指标驱动）单元测试。
 *
 * 反例先行：maxCount <= 0 ⇒ 空计划；驻留块不得进入预取候选
 * （预取只针对已驱逐块）。
 */
import { describe, expect, it } from "vitest";

import { planPrefetch } from "../../../packages/core/src/orchestration/context-substrate-prefetch-policy.js";
import type { PageTableEntry } from "../../../packages/core/src/orchestration/context-substrate-page-table.js";

function entry(
  handle: string,
  residency: "resident" | "evicted",
  recallCount: number,
  lastRecallAtIso: string | null,
): PageTableEntry {
  return {
    handle,
    identity: {
      agentInstanceIdentifier: "agent-1",
      contextNodeIdentifier: handle,
      sourceRevision: 1,
    },
    costTier: "L2",
    tokenSize: 10,
    residency,
    lastTransitionIso: "2026-12-12T00:00:00.000Z",
    recallCount,
    lastRecallAtIso,
    referenceBit: false,
  };
}

describe("planPrefetch", () => {
  it("反例：maxCount <= 0 ⇒ 空计划", () => {
    expect(
      planPrefetch({
        candidates: [entry("a", "evicted", 5, "2026-12-12T00:00:00.000Z")],
        maxCount: 0,
      }),
    ).toEqual([]);
  });

  it("反例：驻留块不进入预取候选（预取只针对已驱逐块）", () => {
    const plan = planPrefetch({
      candidates: [
        entry("resident-hot", "resident", 9, "2026-12-12T00:00:00.000Z"),
        entry("evicted-cold", "evicted", 1, "2026-12-12T00:00:00.000Z"),
      ],
      maxCount: 5,
    });
    expect(plan).toEqual(["evicted-cold"]);
  });

  it("recallCount 降序，并列取最近召回者，截断到 maxCount", () => {
    const plan = planPrefetch({
      candidates: [
        entry("r2-old", "evicted", 2, "2026-12-12T00:00:00.000Z"),
        entry("r5", "evicted", 5, "2026-12-11T00:00:00.000Z"),
        entry("r2-new", "evicted", 2, "2026-12-12T01:00:00.000Z"),
        entry("r0", "evicted", 0, null),
      ],
      maxCount: 2,
    });
    expect(plan).toEqual(["r5", "r2-new"]);
  });
});
