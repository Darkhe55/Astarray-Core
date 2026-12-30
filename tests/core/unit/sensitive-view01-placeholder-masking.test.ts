/**
 * SENSITIVE-VIEW-01（2026-12-09）反例：模型侧只见占位符，用户聚焦才可揭示。
 */
import { describe, expect, it } from "vitest";

import {
  SensitivePlaceholderVault,
  maskSensitiveTextWithPlaceholders,
} from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

const GITHUB_TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

describe("占位符打码", () => {
  it("① 原文不出现在结果中，占位符带规则名与序号", () => {
    const result = maskSensitiveTextWithPlaceholders({ text: `key=${GITHUB_TOKEN}\n` });
    expect(result.maskedText).not.toContain(GITHUB_TOKEN);
    expect(result.maskedText).toContain("[[SECRET:");
    expect(result.matchedRuleNames.some((name) => name.includes("github"))).toBe(true);
    expect(result.entries[0]?.secretText).toBe(GITHUB_TOKEN);
  });

  it("② 同一秘密重复出现复用同一占位符；同内容同会话序号稳定；不同秘密不串号", () => {
    const otherToken = "ghp_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz";
    const text = `a=${GITHUB_TOKEN} b=${GITHUB_TOKEN} c=${otherToken}`;
    const first = maskSensitiveTextWithPlaceholders({ text });
    const second = maskSensitiveTextWithPlaceholders({ text });
    expect(second.maskedText).toBe(first.maskedText);
    const placeholders = first.entries.map((entry) => entry.placeholder);
    expect(placeholders).toHaveLength(3);
    expect(placeholders[0]).toBe(placeholders[1]);
    expect(placeholders[2]).not.toBe(placeholders[0]);
  });

  it("③ 无敏感内容 ⇒ 不标注、不改写", () => {
    const result = maskSensitiveTextWithPlaceholders({ text: "普通文本，没有秘密" });
    expect(result.maskedText).toBe("普通文本，没有秘密");
    expect(result.isMasked).toBe(false);
  });
});

describe("聚焦揭示保险库", () => {
  function vault(now = { value: 1_000 }) {
    return new SensitivePlaceholderVault({
      sessionIdentifier: "agent-a",
      entryTtlMilliseconds: 60_000,
      focusTokenTtlMilliseconds: 5_000,
      maximumEntries: 2,
      nowMilliseconds: () => now.value,
    });
  }

  const placeholder = "[[SECRET:github:1]]";

  it("④ 无凭证 / 未知占位符 ⇒ 拒绝且不返回原文", () => {
    const store = vault();
    store.store([{ placeholder, secretText: GITHUB_TOKEN }]);
    expect(store.revealWithFocusToken({ focusToken: "nope", placeholder })).toEqual({
      isRevealed: false,
      reason: "token-unknown",
    });
  });

  it("⑤ 凭证一次性：用过即失效", () => {
    const store = vault();
    store.store([{ placeholder, secretText: GITHUB_TOKEN }]);
    const token = store.issueFocusToken({ placeholder }).focusToken;
    expect(store.revealWithFocusToken({ focusToken: token, placeholder })).toEqual({
      isRevealed: true,
      secretText: GITHUB_TOKEN,
    });
    expect(store.revealWithFocusToken({ focusToken: token, placeholder })).toEqual({
      isRevealed: false,
      reason: "token-used",
    });
  });

  it("⑥ 凭证过期 / 占位符不匹配 ⇒ 拒绝", () => {
    const now = { value: 1_000 };
    const store = vault(now);
    store.store([{ placeholder, secretText: GITHUB_TOKEN }]);
    const token = store.issueFocusToken({ placeholder }).focusToken;
    now.value += 10_000;
    expect(store.revealWithFocusToken({ focusToken: token, placeholder })).toEqual({
      isRevealed: false,
      reason: "token-expired",
    });
  });

  it("⑦ 条目过期或超上限淘汰 ⇒ 取不到原文", () => {
    const now = { value: 1_000 };
    const store = vault(now);
    /** 先放 x/y，再放目标与 z；上限 2 ⇒ 最旧的 x/y 被淘汰，目标仍可揭示。 */
    store.store([{ placeholder: "[[SECRET:x:1]]", secretText: "x" }]);
    store.store([{ placeholder: "[[SECRET:y:1]]", secretText: "y" }]);
    store.store([{ placeholder, secretText: GITHUB_TOKEN }]);
    store.store([{ placeholder: "[[SECRET:z:1]]", secretText: "z" }]);
    expect(store.entryCount).toBe(2);
    expect(() => store.issueFocusToken({ placeholder: "[[SECRET:x:1]]" })).toThrow();

    const revealToken = store.issueFocusToken({ placeholder }).focusToken;
    expect(store.revealWithFocusToken({ focusToken: revealToken, placeholder })).toEqual({
      isRevealed: true,
      secretText: GITHUB_TOKEN,
    });

    const expiringToken = store.issueFocusToken({ placeholder: "[[SECRET:z:1]]" }).focusToken;
    now.value += 70_000;
    expect(store.entryCount).toBe(0);
    expect(store.revealWithFocusToken({ focusToken: expiringToken, placeholder: "[[SECRET:z:1]]" })).toEqual({
      isRevealed: false,
      reason: "token-expired",
    });
  });

  it("⑧ 非法参数 fail-closed（空会话 / 非正 TTL）", () => {
    expect(() => new SensitivePlaceholderVault({ sessionIdentifier: " " })).toThrow();
    expect(
      () => new SensitivePlaceholderVault({ sessionIdentifier: "a", entryTtlMilliseconds: 0 }),
    ).toThrow();
    const store = vault();
    expect(() => store.issueFocusToken({ placeholder: "missing" })).toThrow();
  });
});
