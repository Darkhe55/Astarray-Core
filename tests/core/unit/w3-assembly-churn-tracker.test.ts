/**
 * W3 / 用户决策（2026-12-01）：装配扰动跟踪器反例。
 */
import { describe, expect, it } from "vitest";

import { AssemblySectionChurnTracker } from "../../../packages/core/src/orchestration/context-assembly-churn-tracker.js";

function prompt(input: { rules?: string; decisions?: string; packs?: string } = {}): string {
  const lines = ["[系统规则]", input.rules ?? "规则", "", "[全局相关决策]", input.decisions ?? "决策"];
  if (input.packs !== undefined) {
    lines.push("", "[上下文包]", input.packs);
  }
  return lines.join("\n");
}

describe("装配扰动跟踪器", () => {
  it("① 从未记录 ⇒ 不给顺序（保持原顺序）", () => {
    const tracker = new AssemblySectionChurnTracker();
    expect(tracker.orderForNextAssembly()).toBeUndefined();
  });

  it("② 只有一次装配且内容稳定 ⇒ 不给顺序（零行为变化）", () => {
    const tracker = new AssemblySectionChurnTracker();
    tracker.recordPrompt(prompt(), "2026-12-01T00:00:00.000Z");
    tracker.recordPrompt(prompt(), "2026-12-01T00:01:00.000Z");
    expect(tracker.orderForNextAssembly()).toBeUndefined();
  });

  it("③ 频繁变化的分区被排到后面，稳定的排前面", () => {
    const tracker = new AssemblySectionChurnTracker();
    tracker.recordPrompt(prompt({ decisions: "决策-1" }), "2026-12-01T00:00:00.000Z");
    tracker.recordPrompt(prompt({ decisions: "决策-2" }), "2026-12-01T00:01:00.000Z");
    tracker.recordPrompt(prompt({ decisions: "决策-3" }), "2026-12-01T00:02:00.000Z");
    const order = tracker.orderForNextAssembly();
    expect(order).toEqual(["system-rules", "global-decisions"]);
  });

  it("④ 内容完全相同不算修改（哈希相同）", () => {
    const tracker = new AssemblySectionChurnTracker();
    tracker.recordPrompt(prompt({ decisions: "固定" }), "2026-12-01T00:00:00.000Z");
    tracker.recordPrompt(prompt({ decisions: "固定" }), "2026-12-01T00:01:00.000Z");
    tracker.recordPrompt(prompt({ decisions: "固定" }), "2026-12-01T00:02:00.000Z");
    expect(tracker.orderForNextAssembly()).toBeUndefined();
  });

  it("⑤ 分区出现/消失不崩溃，且只统计出现过的分区", () => {
    const tracker = new AssemblySectionChurnTracker();
    tracker.recordPrompt(prompt({ packs: "包-1" }), "2026-12-01T00:00:00.000Z");
    tracker.recordPrompt(prompt({ packs: "包-2" }), "2026-12-01T00:01:00.000Z");
    tracker.recordPrompt(prompt(), "2026-12-01T00:02:00.000Z");
    const order = tracker.orderForNextAssembly();
    expect(order).toBeDefined();
    expect(order).not.toContain("context-packs");
  });

  it("⑥ 快照有界（不无限增长）", () => {
    const tracker = new AssemblySectionChurnTracker({ maximumSnapshots: 3 });
    for (let index = 0; index < 10; index += 1) {
      tracker.recordPrompt(prompt({ decisions: `决策-${String(index)}` }), "2026-12-01T00:00:00.000Z");
    }
    expect(tracker.snapshotCount()).toBe(3);
  });
});
