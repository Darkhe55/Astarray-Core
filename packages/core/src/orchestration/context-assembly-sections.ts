/**
 * W3 / 用户决策（2026-12-01）：**装配分区清单**（与装配器渲染顺序对齐的稳定标识）。
 *
 * 作用：让"修改频率 → 装配顺序"的建议可被装配器直接消费。
 * 分区标识与 `[标题]` 一一对应；顺序与 `context-prompt-assembler.ts` 中的渲染顺序一致，
 * 并由 `tests/core/unit/w3-assembly-sections.test.ts` **读源码比对**守住（改渲染顺序必须同步本清单）。
 */
export const ASSEMBLY_SECTION_IDENTIFIERS = [
  "system-rules",
  "global-decisions",
  "active-frontier",
  "context-packs",
  "recalled-context",
  "coord-messages",
  "unconfirmed-messages",
] as const;

export type AssemblySectionIdentifier = (typeof ASSEMBLY_SECTION_IDENTIFIERS)[number];

/** 各分区在提示词中的标题行（顺序即渲染顺序）。 */
export const ASSEMBLY_SECTION_HEADINGS: Readonly<Record<AssemblySectionIdentifier, string>> = {
  "system-rules": "[系统规则]",
  "global-decisions": "[全局相关决策]",
  "active-frontier": "[局部活跃前沿]",
  "context-packs": "[上下文包]",
  "recalled-context": "[按节点回访的已关闭上下文]",
  "coord-messages": "[协调消息]",
  "unconfirmed-messages": "[未确认同一事实]",
};

/** 渲染顺序（供装配器与测试共用）。 */
export function orderedAssemblySectionHeadings(): ReadonlyArray<string> {
  return ASSEMBLY_SECTION_IDENTIFIERS.map((section) => ASSEMBLY_SECTION_HEADINGS[section]);
}
