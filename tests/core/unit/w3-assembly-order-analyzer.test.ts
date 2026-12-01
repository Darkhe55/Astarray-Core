/**
 * W3 / 用户决策（2026-12-01）：上下文装配分析器反例。
 */
import { describe, expect, it } from "vitest";

import {
  computeSectionModificationFrequencies,
  planSectionOrder,
} from "../../../packages/core/src/orchestration/context-assembly-order-analyzer.js";

function snapshot(capturedAtIso: string, sections: Record<string, number>) {
  return {
    capturedAtIso,
    sections: Object.entries(sections).map(([sectionIdentifier, revision]) => ({
      sectionIdentifier,
      revision,
    })),
  };
}

describe("装配分析器：修改频率", () => {
  it("① 从未修改的分区计数为 0", () => {
    const stats = computeSectionModificationFrequencies([
      snapshot("2026-12-01T00:00:00.000Z", { "system-rules": 1, decisions: 1 }),
      snapshot("2026-12-01T00:01:00.000Z", { "system-rules": 1, decisions: 9 }),
    ]);
    expect(stats).toEqual([
      expect.objectContaining({ sectionIdentifier: "system-rules", modificationCount: 0 }),
      expect.objectContaining({ sectionIdentifier: "decisions", modificationCount: 1 }),
    ]);
  });

  it("② revision 回退也算一次修改（方向无关）", () => {
    const stats = computeSectionModificationFrequencies([
      snapshot("2026-12-01T00:00:00.000Z", { pack: 5 }),
      snapshot("2026-12-01T00:01:00.000Z", { pack: 3 }),
    ]);
    expect(stats[0]?.modificationCount).toBe(1);
  });

  it("③ 非法 revision 被忽略（不污染计数）", () => {
    const stats = computeSectionModificationFrequencies([
      snapshot("2026-12-01T00:00:00.000Z", { pack: 1 }),
      snapshot("2026-12-01T00:01:00.000Z", { pack: -1 }),
    ]);
    expect(stats[0]).toMatchObject({ observedSnapshotCount: 1, modificationCount: 0 });
  });

  it("④ 输出确定性：频率相同按标识升序", () => {
    const stats = computeSectionModificationFrequencies([
      snapshot("2026-12-01T00:00:00.000Z", { b: 1, a: 1 }),
    ]);
    expect(stats.map((stat) => stat.sectionIdentifier)).toEqual(["a", "b"]);
  });
});

describe("装配分析器：顺序建议", () => {
  const stats = [
    { sectionIdentifier: "decisions", observedSnapshotCount: 2, modificationCount: 3, lastRevision: 4, lastCapturedAtIso: "" },
    { sectionIdentifier: "system-rules", observedSnapshotCount: 2, modificationCount: 0, lastRevision: 1, lastCapturedAtIso: "" },
  ];

  it("⑤ 修改频率低者优先（稳定分区在前）", () => {
    const plan = planSectionOrder({
      sectionIdentifiers: ["decisions", "system-rules"],
      stats,
    });
    expect(plan.orderedSectionIdentifiers).toEqual(["system-rules", "decisions"]);
  });

  it("⑥ 未观测分区按 0 次处理并优先；集合不增不减", () => {
    const plan = planSectionOrder({
      sectionIdentifiers: ["decisions", "brand-new"],
      stats,
    });
    expect(plan.orderedSectionIdentifiers).toEqual(["brand-new", "decisions"]);
    expect(plan.rationale.join("\n")).toContain("未观测");
  });

  it("⑦ 理由可解释且顺序确定（重复输入不重复输出）", () => {
    const plan = planSectionOrder({
      sectionIdentifiers: ["decisions", "system-rules", "decisions"],
      stats,
    });
    expect(plan.orderedSectionIdentifiers).toEqual(["system-rules", "decisions"]);
    expect(plan.rationale).toHaveLength(2);
    expect(plan.rationale[0]).toContain("system-rules: 0 次修改");
  });

  it("⑧ 空输入 ⇒ 空计划（不崩）", () => {
    const plan = planSectionOrder({ sectionIdentifiers: [], stats: [] });
    expect(plan.orderedSectionIdentifiers).toEqual([]);
    expect(plan.rationale).toEqual([]);
  });
});
