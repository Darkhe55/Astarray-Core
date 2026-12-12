/**
 * ADR-0212 阶段 4：Clock 弱档置换策略（EvictionPolicy）单元测试。
 *
 * 反例先行：neededFreeTokens <= 0 不得有受害者；两轮扫完仍不足必须报
 * isPressure（weak-cache-pressure 信号输入）；pinned 候选不在本模块职责内
 * （调用方先行排除强档）。
 */
import { describe, expect, it } from "vitest";

import {
  admitWeakCandidates,
  planWeakVictimization,
} from "../../../packages/core/src/orchestration/context-substrate-eviction-policy.js";
import type { PageTableEntry } from "../../../packages/core/src/orchestration/context-substrate-page-table.js";

function entry(
  handle: string,
  tokenSize: number,
  referenceBit: boolean,
  lastTransitionIso: string,
): PageTableEntry {
  return {
    handle,
    identity: {
      agentInstanceIdentifier: "agent-1",
      contextNodeIdentifier: handle,
      sourceRevision: 1,
    },
    costTier: "L2",
    tokenSize,
    residency: "resident",
    lastTransitionIso,
    recallCount: 0,
    lastRecallAtIso: null,
    referenceBit,
  };
}

describe("planWeakVictimization", () => {
  it("反例：neededFreeTokens <= 0 ⇒ 无受害者、无二次机会、不报压力", () => {
    const plan = planWeakVictimization({
      candidates: [entry("h1", 10, false, "2026-12-12T00:00:00.000Z")],
      neededFreeTokens: 0,
    });
    expect(plan).toEqual({
      victimHandles: [],
      secondChancedHandles: [],
      freedTokens: 0,
      isPressure: false,
    });
  });

  it("第一轮：未引用块最冷先逐，足够即停（不牵连其他块）", () => {
    const plan = planWeakVictimization({
      candidates: [
        entry("cold", 10, false, "2026-12-12T00:00:00.000Z"),
        entry("warm", 10, false, "2026-12-12T00:00:01.000Z"),
        entry("hot", 10, true, "2026-12-12T00:00:02.000Z"),
      ],
      neededFreeTokens: 10,
    });
    expect(plan.victimHandles).toEqual(["cold"]);
    expect(plan.secondChancedHandles).toEqual(["hot"]);
    expect(plan.freedTokens).toBe(10);
    expect(plan.isPressure).toBe(false);
  });

  it("第二轮：未引用不足 ⇒ 引用块给二次机会后按最冷顺序也让位", () => {
    const plan = planWeakVictimization({
      candidates: [
        entry("cold", 10, false, "2026-12-12T00:00:00.000Z"),
        entry("hit-old", 10, true, "2026-12-12T00:00:01.000Z"),
        entry("hit-new", 10, true, "2026-12-12T00:00:02.000Z"),
      ],
      neededFreeTokens: 20,
    });
    expect(plan.victimHandles).toEqual(["cold", "hit-old"]);
    expect(plan.secondChancedHandles).toEqual(["hit-new"]);
    expect(plan.isPressure).toBe(false);
  });

  it("反例：两轮扫完仍不足 ⇒ isPressure（weak-cache-pressure 信号输入）", () => {
    const plan = planWeakVictimization({
      candidates: [entry("only", 5, true, "2026-12-12T00:00:00.000Z")],
      neededFreeTokens: 100,
    });
    expect(plan.victimHandles).toEqual(["only"]);
    expect(plan.freedTokens).toBe(5);
    expect(plan.isPressure).toBe(true);
  });

  it("反例：无候选但需要腾帧 ⇒ 立即报压力", () => {
    const plan = planWeakVictimization({ candidates: [], neededFreeTokens: 10 });
    expect(plan.isPressure).toBe(true);
    expect(plan.victimHandles).toEqual([]);
  });
});

describe("admitWeakCandidates", () => {
  it("受害者之外的候选按最冷优先准入", () => {
    const admitted = admitWeakCandidates({
      candidates: [
        entry("a", 10, false, "2026-12-12T00:00:02.000Z"),
        entry("b", 10, true, "2026-12-12T00:00:00.000Z"),
        entry("c", 10, true, "2026-12-12T00:00:01.000Z"),
      ],
      victimHandles: new Set(["b"]),
    });
    expect(admitted.map((candidate) => candidate.handle)).toEqual(["c", "a"]);
  });
});
