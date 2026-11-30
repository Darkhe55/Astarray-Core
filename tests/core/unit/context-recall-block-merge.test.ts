/**
 * ALIGN-04-05（2026-11-30，NEXT60 R38）：显式/自动回访块的合并规则。
 */
import { describe, expect, it } from "vitest";

import { mergeRecalledContextBlocks } from "../../../packages/core/src/orchestration/context-prompt-assembler.js";

function block(node: string, revision: number, text: string) {
  return { contextNodeIdentifier: node, sourceRevision: revision, text };
}

describe("ALIGN-04-05：回访块合并", () => {
  it("① 无自动块 ⇒ 原样返回显式块", () => {
    const explicit = [block("node-a", 1, "显式")];
    expect(mergeRecalledContextBlocks(explicit, [])).toEqual(explicit);
  });

  it("② 自动块补充未覆盖节点，顺序为显式在前", () => {
    const merged = mergeRecalledContextBlocks([block("node-a", 1, "显式")], [block("node-b", 2, "自动")]);
    expect(merged.map((entry) => entry.contextNodeIdentifier)).toEqual(["node-a", "node-b"]);
  });

  it("③ 同节点 ⇒ 显式优先（自动内容被丢弃）", () => {
    const merged = mergeRecalledContextBlocks(
      [block("node-a", 1, "显式内容")],
      [block("node-a", 9, "自动内容（应被丢弃）")],
    );
    expect(merged).toEqual([block("node-a", 1, "显式内容")]);
  });
});
