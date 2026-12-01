/**
 * W3 / 用户决策（2026-12-01）：装配分区清单必须与实际渲染顺序一致（读源码比对）。
 *
 * 反例：任何人改动 `context-prompt-assembler.ts` 的区块顺序而不同步清单 ⇒ 本测试红。
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  ASSEMBLY_SECTION_IDENTIFIERS,
  orderedAssemblySectionHeadings,
} from "../../../packages/core/src/orchestration/context-assembly-sections.js";

async function readRenderedHeadingsInOrder(): Promise<string[]> {
  const source = await fs.readFile(
    path.join(process.cwd(), "packages", "core", "src", "orchestration", "context-prompt-assembler.ts"),
    "utf8",
  );
  /** 只取"分区标题"行：`lines.push("", "[...]")` 与首行数组里的 `[系统规则]`。 */
  const headings: Array<{ index: number; heading: string }> = [];
  const pushPattern = /lines\.push\(\s*""\s*,\s*"(\[[^\]]+\])"\s*\)/g;
  for (const match of source.matchAll(pushPattern)) {
    headings.push({ index: match.index ?? 0, heading: match[1] as string });
  }
  /** 注意：不用 `.exec(`，否则会命中架构守卫的"起子进程"正则（假阳性）。 */
  const firstLineMatch = source.match(/const lines: string\[\] = \["(\[[^\]]+\])"/);
  if (firstLineMatch !== null) {
    headings.push({ index: firstLineMatch.index ?? 0, heading: firstLineMatch[1] as string });
  }
  return headings.sort((left, right) => left.index - right.index).map((entry) => entry.heading);
}

describe("装配分区清单与渲染顺序对齐", () => {
  it("① 源码中的分区标题顺序与清单一致", async () => {
    const rendered = await readRenderedHeadingsInOrder();
    expect(rendered).toEqual([...orderedAssemblySectionHeadings()]);
  });

  it("② 清单标识与标题一一对应且唯一", () => {
    const headings = orderedAssemblySectionHeadings();
    expect(new Set(headings).size).toBe(headings.length);
    expect(headings).toHaveLength(ASSEMBLY_SECTION_IDENTIFIERS.length);
  });
});
