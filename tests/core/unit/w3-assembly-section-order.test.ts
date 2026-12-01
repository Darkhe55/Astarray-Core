/**
 * W3 / 用户决策（2026-12-01）：提示词分区重排反例。
 */
import { describe, expect, it } from "vitest";

import { applyAssemblySectionOrder } from "../../../packages/core/src/orchestration/context-assembly-section-order.js";

const SAMPLE = [
  "[系统规则]",
  "规则正文",
  "",
  "[任务必要条件]",
  "条件正文",
  "",
  "[全局相关决策]",
  "决策正文",
  "",
  "[上下文包]",
  "包正文",
].join("\n");

describe("提示词分区重排", () => {
  it("① 未给顺序 ⇒ 逐字不变", () => {
    expect(applyAssemblySectionOrder(SAMPLE, undefined)).toBe(SAMPLE);
    expect(applyAssemblySectionOrder(SAMPLE, [])).toBe(SAMPLE);
  });

  it("② 给定顺序 ⇒ 整块移动（含其附属小节）", () => {
    const reordered = applyAssemblySectionOrder(SAMPLE, [
      "global-decisions",
      "system-rules",
      "context-packs",
    ]);
    expect(reordered.indexOf("[全局相关决策]")).toBeLessThan(reordered.indexOf("[系统规则]"));
    /** [任务必要条件] 不是分区边界，随系统规则块一起移动。 */
    expect(reordered.indexOf("[全局相关决策]")).toBeLessThan(
      reordered.indexOf("[任务必要条件]"),
    );
    expect(reordered).toContain("条件正文");
  });

  it("③ 未列出的分区按原相对顺序追加在末尾", () => {
    const reordered = applyAssemblySectionOrder(SAMPLE, ["context-packs"]);
    expect(reordered.indexOf("[上下文包]")).toBeLessThan(reordered.indexOf("[系统规则]"));
    expect(reordered.indexOf("[系统规则]")).toBeLessThan(
      reordered.indexOf("[全局相关决策]"),
    );
  });

  it("④ 顺序等于自然顺序 ⇒ 文本完全一致（幂等）", () => {
    expect(
      applyAssemblySectionOrder(SAMPLE, [
        "system-rules",
        "global-decisions",
        "active-frontier",
        "context-packs",
        "recalled-context",
        "coord-messages",
        "unconfirmed-messages",
      ]),
    ).toBe(SAMPLE);
  });

  it("⑤ 缺失分区被跳过、重复分区只取一次（不崩）", () => {
    const reordered = applyAssemblySectionOrder(SAMPLE, [
      "active-frontier",
      "context-packs",
      "context-packs",
    ]);
    expect(reordered.split("[上下文包]")).toHaveLength(2);
    expect(reordered).toContain("[系统规则]");
  });

  it("⑥ 不增不减：重排后各分区标题出现次数不变", () => {
    const reordered = applyAssemblySectionOrder(SAMPLE, ["global-decisions", "system-rules"]);
    for (const heading of ["[系统规则]", "[任务必要条件]", "[全局相关决策]", "[上下文包]"]) {
      expect(reordered.split(heading)).toHaveLength(SAMPLE.split(heading).length);
    }
  });
});
