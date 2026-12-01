/**
 * W3 / 用户决策（2026-12-01）：历史段落标签化反例（确定性算法 + 可替换接口）。
 */
import { describe, expect, it, vi } from "vitest";

import {
  createDeterministicHistorySegmentLabeler,
  HISTORY_SEGMENT_LABELS,
  sharesAnyLabel,
  type HistorySegmentLabel,
  type HistorySegmentLabeler,
  type HistorySegmentLabels,
} from "../../../packages/core/src/orchestration/history-segment-labeler.js";

function segment(overrides: Record<string, unknown> = {}) {
  return {
    segmentIdentifier: "session-1",
    agentInstanceIdentifier: "agent-1",
    segmentText: "",
    recordedAtIso: "2026-12-01T00:00:00.000Z",
    ...overrides,
  } as never;
}

describe("历史段落标签化", () => {
  it("① 纯文档会话 ⇒ docs，不误标 feature", async () => {
    const labeler = createDeterministicHistorySegmentLabeler();
    const result = await labeler.label(segment({ segmentText: "补写 README 与发布说明文档" }));
    expect(result.labels).toContain("docs");
    expect(result.labels).not.toContain("feature");
  });

  it("② 修复类会话 ⇒ bugfix；路径 tests/ 追加 test 标签", async () => {
    const labeler = createDeterministicHistorySegmentLabeler();
    const result = await labeler.label(
      segment({ segmentText: "修复回归：test failed 的断言", touchedPathPrefixes: ["tests/core/unit"] }),
    );
    expect(result.labels).toEqual(expect.arrayContaining(["bugfix", "test"]));
  });

  it("③ 含决策词 ⇒ direction-decision 且 isDirectionDetermining=true", async () => {
    const labeler = createDeterministicHistorySegmentLabeler();
    const result = await labeler.label(segment({ segmentText: "用户裁决：已知地址口径采用并集" }));
    expect(result.isDirectionDetermining).toBe(true);
    expect(result.labels).toContain("direction-decision");
    expect(result.rationale.length).toBeGreaterThan(0);
  });

  it("④ 同输入必同输出（确定性，不依赖时间/随机）", async () => {
    const labeler = createDeterministicHistorySegmentLabeler();
    const input = segment({ segmentText: "新增接口并修复缺陷", touchedPathPrefixes: ["packages/core/src"] });
    const first = await labeler.label(input);
    const second = await labeler.label(input);
    expect(second).toEqual(first);
  });

  it("⑤ 空文本 ⇒ 无标签、非方向决策（不崩）", async () => {
    const labeler = createDeterministicHistorySegmentLabeler();
    const result = await labeler.label(segment({ segmentText: "   " }));
    expect(result.labels).toEqual([]);
    expect(result.isDirectionDetermining).toBe(false);
  });

  it("⑥ 接口可替换：模型实现满足同一契约（预留决策模型接口）", async () => {
    const modelLabeler: HistorySegmentLabeler = {
      labelerKind: "model",
      label: vi.fn(async (): Promise<HistorySegmentLabels> => ({
        segmentIdentifier: "session-9",
        labels: ["direction-decision"],
        isDirectionDetermining: true,
        rationale: ["模型判定"],
      })),
    };
    const result = await modelLabeler.label(segment({ segmentIdentifier: "session-9" }));
    expect(result.labels).toEqual(["direction-decision"]);
    expect(modelLabeler.labelerKind).toBe("model");
  });

  it("⑦ 相同标签判定：共享任一标签即为同标签段", () => {
    const base = { segmentIdentifier: "a", isDirectionDetermining: false, rationale: [] as string[] };
    const withLabels = (labels: ReadonlyArray<HistorySegmentLabel>) => ({ ...base, labels });
    expect(sharesAnyLabel(withLabels(["docs", "test"]), withLabels(["test"]))).toBe(true);
    expect(sharesAnyLabel(withLabels(["docs"]), withLabels(["security"]))).toBe(false);
  });

  it("⑧ 标签词表为固定集合（新增标签须同步测试与决策记录）", () => {
    expect(HISTORY_SEGMENT_LABELS).toHaveLength(14);
    expect(HISTORY_SEGMENT_LABELS).toContain("direction-decision");
  });
});
