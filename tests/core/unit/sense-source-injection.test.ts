/**
 * SENSE-01：感知块预算截断计划、新鲜度标注与分区重排保留测试。
 */
import { describe, expect, it } from "vitest";

import {
  formatSenseEntryText,
  planSenseTurnInjection,
  type SenseTurnInjectionCandidate,
} from "../../../packages/core/src/orchestration/sense-source-injection.js";
import { applyAssemblySectionOrder } from "../../../packages/core/src/orchestration/context-assembly-section-order.js";
import { assembleContextPrompt } from "../../../packages/core/src/orchestration/context-prompt-assembler.js";

const NOW_ISO = "2026-12-25T08:10:00.000Z";

function candidate(
  subscriptionId: string,
  overrides: Partial<SenseTurnInjectionCandidate> = {},
): SenseTurnInjectionCandidate {
  return {
    subscriptionId,
    sourceId: "tank-temp",
    formattedText: "26.5°C",
    observedAtIso: "2026-12-25T08:09:30.000Z",
    priority: 0,
    createdAtIso: "2026-12-25T08:00:00.000Z",
    staleAfterSeconds: 120,
    ...overrides,
  };
}

describe("SENSE-01 planSenseTurnInjection", () => {
  it("带时间戳与新鲜标记；过期项标注「最后更新于…（已过期）」", () => {
    const fresh = planSenseTurnInjection({
      candidates: [candidate("sub-fresh")],
      budgetTokens: 500,
      nowIso: NOW_ISO,
    });
    expect(fresh.kind).toBe("inject");
    if (fresh.kind === "inject") {
      expect(fresh.blocks[0]?.text).toContain("26.5°C");
      expect(fresh.blocks[0]?.text).toContain("2026-12-25T08:09:30.000Z");
      expect(fresh.blocks[0]?.text).toContain("新鲜");
      expect(fresh.blocks[0]?.text).not.toContain("最后更新于");
    }

    const stale = planSenseTurnInjection({
      candidates: [
        candidate("sub-stale", {
          observedAtIso: "2026-12-25T08:00:00.000Z",
          staleAfterSeconds: 60,
        }),
      ],
      budgetTokens: 500,
      nowIso: NOW_ISO,
    });
    expect(stale.kind).toBe("inject");
    if (stale.kind === "inject") {
      expect(stale.blocks[0]?.text).toContain("最后更新于 2026-12-25T08:00:00.000Z");
      expect(stale.blocks[0]?.text).toContain("已过期");
      expect(stale.blocks[0]?.text).not.toContain("新鲜，");
    }

    const badTime = formatSenseEntryText({
      candidate: candidate("sub-bad-time", { observedAtIso: "not-a-date" }),
      nowMs: Date.parse(NOW_ISO),
    });
    expect(badTime).toContain("最后更新于 not-a-date");
  });

  it("超预算按订阅优先级截断（高优先级保留，放不下者记入 omitted，不截半条）", () => {
    const candidates = [
      candidate("sub-low", {
        priority: 1,
        formattedText: "x".repeat(600),
      }),
      candidate("sub-high", {
        priority: 10,
        formattedText: "26.5C",
      }),
      candidate("sub-mid", {
        priority: 5,
        formattedText: "y".repeat(60),
      }),
    ];
    const full = planSenseTurnInjection({ candidates, budgetTokens: 2000, nowIso: NOW_ISO });
    expect(full.kind).toBe("inject");
    if (full.kind === "inject") {
      expect(full.injectedSubscriptionIds).toEqual(["sub-high", "sub-mid", "sub-low"]);
      expect(full.omittedSubscriptionIds).toEqual([]);
    }

    // 预算足够高优先级的 sub-high + sub-mid，但装不下低优先级超长的 sub-low
    const tight = planSenseTurnInjection({ candidates, budgetTokens: 140, nowIso: NOW_ISO });
    expect(tight.kind).toBe("inject");
    if (tight.kind === "inject") {
      expect(tight.injectedSubscriptionIds).toEqual(["sub-high", "sub-mid"]);
      expect(tight.omittedSubscriptionIds).toEqual(["sub-low"]);
      expect(tight.reason).toBe("truncated-by-priority-budget");
      for (const block of tight.blocks) {
        expect(tight.estimatedTokenCount).toBeGreaterThan(0);
        expect(block.text).toContain("〔");
      }
    }

    const zero = planSenseTurnInjection({ candidates, budgetTokens: 0, nowIso: NOW_ISO });
    expect(zero.kind).toBe("none");
    expect(planSenseTurnInjection({ candidates: [], budgetTokens: 500, nowIso: NOW_ISO }).kind).toBe("none");
  });

  it("assembleContextPrompt 渲染感知分区且 W3 分区重排不丢失感知内容", () => {
    const baseInput = {
      systemRulesText: "规则",
      necessaryConditions: [],
      globalDecisionRecords: [],
      activeFrontier: null,
    };
    const withoutSense = assembleContextPrompt(baseInput);
    expect(withoutSense.injectedSenseSubscriptionIdentifiers).toBeUndefined();
    expect(withoutSense.promptText).not.toContain("感知订阅实时数据");

    const withSense = assembleContextPrompt({
      ...baseInput,
      senseBlocks: [{ subscriptionId: "sub-1", text: "水温 26.5°C 〔更新于 X（新鲜）〕" }],
    });
    expect(withSense.promptText).toContain("[感知订阅实时数据]");
    expect(withSense.promptText).toContain("水温 26.5°C");
    expect(withSense.injectedSenseSubscriptionIdentifiers).toEqual(["sub-1"]);

    const reordered = applyAssemblySectionOrder(withSense.promptText, ["global-decisions", "system-rules"]);
    expect(reordered).toContain("水温 26.5°C");
    expect(reordered).toContain("[感知订阅实时数据]");
  });
});
