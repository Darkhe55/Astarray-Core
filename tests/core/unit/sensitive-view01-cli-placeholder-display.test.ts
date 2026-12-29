/**
 * SENSITIVE-VIEW-01（2026-12-30）：headless CLI 的**占位符显示**与**揭示目标解析**反例。
 *
 * 背景：核心 CLI 原样透传 `[[SECRET:…]]`，用户只看到一串裸文本，既看不出"为什么打码"，
 * 也没有任何可用的显式揭示入口。
 */
import { describe, expect, it } from "vitest";

import {
  parseSensitivePlaceholders,
  renderSensitivePlaceholderBadges,
  resolveSensitiveRevealTarget,
} from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

describe("CLI 占位符显示与揭示目标（呈现层）", () => {
  it("① 占位符渲染成徽标，其余文本逐字不变", () => {
    expect(renderSensitivePlaceholderBadges("a [[SECRET:api-key:1]] b")).toBe("a ⟨api-key:1⟩ b");
    expect(renderSensitivePlaceholderBadges("[[SECRET:api-key:1]][[SECRET:token:2]]")).toBe(
      "⟨api-key:1⟩⟨token:2⟩",
    );
  });

  it("② 无占位符时原样返回（不改写）", () => {
    expect(renderSensitivePlaceholderBadges("普通文本\n第二行")).toBe("普通文本\n第二行");
    expect(renderSensitivePlaceholderBadges("")).toBe("");
  });

  it("③ 多段规则名徽标与解析口径一致（整文件打码）", () => {
    expect(renderSensitivePlaceholderBadges("[[SECRET:file:private-key:1]]")).toBe(
      "⟨file:private-key:1⟩",
    );
  });

  it("④ 形似文本不渲染（不猜）", () => {
    for (const text of ["[[SECRET:bad]]", "[[SECRET:a:1x]]", "[[SECRET:a b:1]]", "[[SECRET:a:1]"]) {
      expect(renderSensitivePlaceholderBadges(text)).toBe(text);
    }
  });

  it("⑤ 揭示目标：原样占位符与徽标都接受，且与解析器往返一致", () => {
    expect(resolveSensitiveRevealTarget("[[SECRET:api-key:1]]")).toEqual({
      kind: "ok",
      placeholder: "[[SECRET:api-key:1]]",
    });
    expect(resolveSensitiveRevealTarget("  ⟨file:private-key:1⟩  ")).toEqual({
      kind: "ok",
      placeholder: "[[SECRET:file:private-key:1]]",
    });
    const restored = resolveSensitiveRevealTarget("⟨a:1:2⟩");
    expect(restored).toEqual({ kind: "ok", placeholder: "[[SECRET:a:1:2]]" });
    expect(parseSensitivePlaceholders("[[SECRET:a:1:2]]")).toEqual([
      { kind: "placeholder", placeholder: "[[SECRET:a:1:2]]", ruleName: "a:1", ordinal: 2 },
    ]);
  });

  it("⑥ 揭示目标：片段 / 多个 / 空 / 畸形一律拒绝（不猜、不提供全部展开）", () => {
    for (const input of [
      "",
      "   ",
      "api-key:1",
      "[[SECRET:api-key:1]] 尾巴",
      "[[SECRET:a:1]] [[SECRET:b:2]]",
      "⟨api-key⟩",
      "⟨api-key:x⟩",
      "[[SECRET:bad]]",
    ]) {
      expect(resolveSensitiveRevealTarget(input).kind).toBe("invalid");
    }
  });
});