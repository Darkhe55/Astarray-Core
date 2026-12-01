/**
 * W3 / 用户决策（2026-12-01）：**提示词分区重排**（纯字符串操作）。
 *
 * 目的：让"修改频率低的分区靠前"落到真实提示词上（提升 Provider 前缀缓存命中）。
 *
 * 安全边界：
 * - **默认不重排**（未给顺序 ⇒ 原样返回，逐字不变）；
 * - 只移动**整块**（标题 + 其后内容，直到下一个已知标题）；
 * - **不增不减**：未在顺序中出现的分区按原相对顺序追加到末尾；
 * - 未知标题（如 `[任务必要条件]`）不视为分区边界，随其所属块一起移动。
 */
import {
  ASSEMBLY_SECTION_HEADINGS,
  type AssemblySectionIdentifier,
} from "./context-assembly-sections.js";

interface ParsedBlock {
  readonly heading: string | null;
  readonly text: string;
}

function headingOfLine(line: string): string | null {
  const trimmed = line.trim();
  const known = Object.values(ASSEMBLY_SECTION_HEADINGS);
  return known.includes(trimmed) ? trimmed : null;
}

function parseBlocks(text: string): ParsedBlock[] {
  const lines = text.split("\n");
  const blocks: ParsedBlock[] = [];
  let current: { heading: string | null; lines: string[] } = { heading: null, lines: [] };
  const flush = (): void => {
    if (current.heading === null && current.lines.length === 0) return;
    blocks.push({ heading: current.heading, text: current.lines.join("\n") });
  };
  for (const line of lines) {
    const heading = headingOfLine(line);
    if (heading !== null) {
      flush();
      current = { heading, lines: [line] };
      continue;
    }
    current.lines.push(line);
  }
  flush();
  return blocks;
}

/**
 * 按给定分区顺序重排提示词。
 *
 * @param text 已装配的提示词
 * @param order 期望的分区顺序（未列出的分区保持原相对顺序追加在后）
 */
export function applyAssemblySectionOrder(
  text: string,
  order: ReadonlyArray<AssemblySectionIdentifier> | undefined,
): string {
  if (order === undefined || order.length === 0) return text;
  const blocks = parseBlocks(text);
  const byHeading = new Map<string, ParsedBlock>();
  const remainder: ParsedBlock[] = [];
  let preamble: ParsedBlock | null = null;
  for (const block of blocks) {
    if (block.heading === null) {
      if (preamble === null) {
        preamble = block;
      } else {
        remainder.push(block);
      }
      continue;
    }
    if (!byHeading.has(block.heading)) byHeading.set(block.heading, block);
  }
  const orderedBlocks: ParsedBlock[] = [];
  const used = new Set<string>();
  for (const sectionIdentifier of order) {
    const heading = ASSEMBLY_SECTION_HEADINGS[sectionIdentifier];
    if (heading === undefined || used.has(heading)) continue;
    const block = byHeading.get(heading);
    if (block === undefined) continue;
    used.add(heading);
    orderedBlocks.push(block);
  }
  for (const [heading, block] of byHeading) {
    if (used.has(heading)) continue;
    orderedBlocks.push(block);
  }
  const parts: string[] = [];
  if (preamble !== null) parts.push(preamble.text);
  for (const block of orderedBlocks) parts.push(block.text);
  for (const block of remainder) parts.push(block.text);
  return parts.join("\n");
}
