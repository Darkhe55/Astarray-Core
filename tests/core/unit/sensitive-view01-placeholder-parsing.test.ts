/**
 * SENSITIVE-VIEW-01：呈现层占位符解析（UI 单一口径）反例。
 */
import { describe, expect, it } from "vitest";

import { parseSensitivePlaceholders } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

describe("占位符解析（呈现层）", () => {
  it("① 文本 + 占位符切开，规则名/序号可解释", () => {
    const segments = parseSensitivePlaceholders("a [[SECRET:vcs-github-token-classic:1]] b");
    expect(segments).toEqual([
      { kind: "text", text: "a " },
      {
        kind: "placeholder",
        placeholder: "[[SECRET:vcs-github-token-classic:1]]",
        ruleName: "vcs-github-token-classic",
        ordinal: 1,
      },
      { kind: "text", text: " b" },
    ]);
  });

  it("② 没有占位符 ⇒ 单个文本片段（不改写）", () => {
    expect(parseSensitivePlaceholders("普通文本")).toEqual([{ kind: "text", text: "普通文本" }]);
    expect(parseSensitivePlaceholders("")).toEqual([]);
  });

  it("③ 形似但格式不符 ⇒ 按普通文本保留（不猜）", () => {
    const segments = parseSensitivePlaceholders("[[SECRET:bad]] [[SECRET:x:y]]");
    expect(segments).toEqual([{ kind: "text", text: "[[SECRET:bad]] [[SECRET:x:y]]" }]);
  });

  it("④ 多个占位符按出现顺序", () => {
    const segments = parseSensitivePlaceholders(
      "[[SECRET:a:1]]-[[SECRET:b:2]]",
    ).filter((segment) => segment.kind === "placeholder");
    expect(segments.map((segment) => segment.kind)).toEqual(["placeholder", "placeholder"]);
    expect(segments[0]).toMatchObject({ ruleName: "a", ordinal: 1 });
    expect(segments[1]).toMatchObject({ ruleName: "b", ordinal: 2 });
  });

  it("⑤ 与打码器往返一致：打码输出可被解析回同一占位符集合", async () => {
    const { maskSensitiveTextWithPlaceholders } = await import(
      "../../../packages/core/src/tools/sensitive-placeholder-masking.js"
    );
    const masked = maskSensitiveTextWithPlaceholders({
      text: "k=ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    });
    const parsed = parseSensitivePlaceholders(masked.maskedText).filter(
      (segment) => segment.kind === "placeholder",
    );
    expect(parsed.map((segment) => segment.placeholder)).toEqual(
      masked.entries.map((entry) => entry.placeholder),
    );
  });

  it("⑥ 整文件打码的三段占位符必须可解析（否则界面无法识别、无法聚焦揭示）", () => {
    const segments = parseSensitivePlaceholders("内容 [[SECRET:file:private-key:1]] 结束");
    expect(segments).toEqual([
      { kind: "text", text: "内容 " },
      {
        kind: "placeholder",
        placeholder: "[[SECRET:file:private-key:1]]",
        ruleName: "file:private-key",
        ordinal: 1,
      },
      { kind: "text", text: " 结束" },
    ]);
  });

  it("⑦ 多段规则名以最后一段纯数字为序号（不吞掉序号）", () => {
    const segments = parseSensitivePlaceholders("[[SECRET:a:1:2]]");
    expect(segments).toEqual([
      { kind: "placeholder", placeholder: "[[SECRET:a:1:2]]", ruleName: "a:1", ordinal: 2 },
    ]);
  });

  it("⑧ 形似但格式不符仍按普通文本保留（不猜）", () => {
    for (const text of [
      "[[SECRET:file:dotenv]]",
      "[[SECRET::1]]",
      "[[SECRET:a:]]",
      "[[SECRET:a:1x]]",
      "[[SECRET:a:1]",
      "[[SECRET:a b:1]]",
      "[[SECRET:a/-b:1]]",
    ]) {
      expect(parseSensitivePlaceholders(text)).toEqual([{ kind: "text", text }]);
    }
  });
});
