/**
 * ADR-0212 阶段 1 度量埋点单元测试。
 *
 * 反例锚点：
 * - 分区"首次出现"不得计为再出现（否则把正常注入误判为驱逐-召回）；
 * - 无分区分解的旧事件参与覆盖率统计（拉低覆盖率），其 token 不得计入汇总（不把未知当零）；
 * - 零事件时覆盖率为 null（无分母），不得报 0 或 1。
 */
import { describe, expect, it } from "vitest";

import { AssemblySectionChurnTracker } from "../../../packages/core/src/orchestration/context-assembly-churn-tracker.js";
import { splitPromptByAssemblySection } from "../../../packages/core/src/orchestration/context-assembly-section-text.js";
import {
  computeContextRuntimeMetrics,
  type ContextAssemblyRuntimeEvent,
} from "../../../packages/core/src/orchestration/context-runtime-metrics.js";

function makeEvent(
  overrides: Partial<ContextAssemblyRuntimeEvent> = {},
): ContextAssemblyRuntimeEvent {
  return {
    schemaVersion: 1,
    eventType: "context-assembly",
    recordedAtIso: "2026-12-12T00:00:00.000Z",
    missionId: "m-1",
    agentInstanceId: "a-1",
    taskIdentifier: "T-1",
    cacheStatus: "miss",
    invalidationReason: null,
    injectedGlobalDecisionCount: 0,
    injectedFrontierNodeCount: 0,
    excludedClosedNodeCount: 0,
    estimatedInjectedTokenCount: 0,
    budgetPolicyRevision: 1,
    effectiveBudgetTokens: 4096,
    ...overrides,
  };
}

describe("splitPromptByAssemblySection", () => {
  it("按已知标题切块；未知标题随所属块；无标题 ⇒ 空表", () => {
    const prompt = [
      "[系统规则]",
      "rule-line",
      "[未知标题]",
      "still-system-rules",
      "[局部活跃前沿]",
      "frontier-line",
    ].join("\n");
    const sections = splitPromptByAssemblySection(prompt);
    expect(sections.get("system-rules")).toContain("still-system-rules");
    expect(sections.get("active-frontier")).toBe("[局部活跃前沿]\nfrontier-line");
    expect(sections.has("global-decisions")).toBe(false);
    expect(splitPromptByAssemblySection("no headings at all").size).toBe(0);
  });
});

describe("AssemblySectionChurnTracker：再出现计数（ADR-0212 §9）", () => {
  const withSection = (heading: string, body: string): string => `${heading}\n${body}`;

  it("首次出现不计再出现；缺席 → 重新出现计一次", () => {
    const tracker = new AssemblySectionChurnTracker();
    tracker.recordPrompt(withSection("[系统规则]", "a"), "2026-12-12T00:00:01Z");
    let metrics = tracker.churnMetricsSnapshot();
    expect(
      metrics.find((entry) => entry.sectionIdentifier === "system-rules")?.reappearanceCount,
    ).toBe(0);
    // 第二次装配该分区缺席（被驱逐），第三次重新出现（被召回）⇒ 一次再出现。
    tracker.recordPrompt(withSection("[局部活跃前沿]", "b"), "2026-12-12T00:00:02Z");
    tracker.recordPrompt(withSection("[系统规则]", "a"), "2026-12-12T00:00:03Z");
    metrics = tracker.churnMetricsSnapshot();
    expect(
      metrics.find((entry) => entry.sectionIdentifier === "system-rules")?.reappearanceCount,
    ).toBe(1);
    expect(
      metrics.find((entry) => entry.sectionIdentifier === "system-rules")?.isPresentInLatest,
    ).toBe(true);
  });
});

describe("computeContextRuntimeMetrics：substrateObservation", () => {
  it("混合事件：覆盖率只数携带分解的；汇总不含缺分解事件的 token", () => {
    const metrics = computeContextRuntimeMetrics({
      assemblyEvents: [
        makeEvent({ sectionTokenEstimates: { "system-rules": 100, "active-frontier": 50 } }),
        makeEvent({ sectionTokenEstimates: { "system-rules": 80 } }),
        makeEvent(),
      ],
    });
    expect(metrics.substrateObservation.eventsWithSectionDecomposition).toBe(2);
    expect(metrics.substrateObservation.decompositionCoverage).toBeCloseTo(2 / 3);
    expect(metrics.substrateObservation.sectionTokenTotals).toEqual({
      "system-rules": 180,
      "active-frontier": 50,
    });
    expect(metrics.substrateObservation.note).toBeNull();
  });

  it("反例：全部缺分解 ⇒ 覆盖率 0、汇总为空且 note 说明口径，不把未知当零", () => {
    const metrics = computeContextRuntimeMetrics({
      assemblyEvents: [makeEvent(), makeEvent()],
    });
    expect(metrics.substrateObservation.decompositionCoverage).toBe(0);
    expect(metrics.substrateObservation.sectionTokenTotals).toEqual({});
    expect(metrics.substrateObservation.note).toContain("不把未知当零");
  });

  it("反例：零事件 ⇒ 覆盖率为 null（无分母），不报 0 或 1", () => {
    const metrics = computeContextRuntimeMetrics({ assemblyEvents: [] });
    expect(metrics.substrateObservation.decompositionCoverage).toBeNull();
    expect(metrics.substrateObservation.sectionTokenTotals).toEqual({});
  });
});
