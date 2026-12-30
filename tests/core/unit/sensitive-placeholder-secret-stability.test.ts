import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import { SensitivePlaceholderVault } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

const GH_A = "ghp_11111111111111111111111111111111";
const GH_B = "ghp_22222222222222222222222222222222";
const SK_A = "sk-ant-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function reveal(vault: SensitivePlaceholderVault, placeholder: string): string {
  const focusToken = vault.issueFocusToken({ placeholder }).focusToken;
  const outcome = vault.revealWithFocusToken({ focusToken, placeholder });
  if (!outcome.isRevealed) throw new Error("reveal failed: " + outcome.reason);
  return outcome.secretText;
}

describe("V22-3 占位符按秘密内容稳定复用", () => {
  it("① 同一文本两次 maskAndStore 输出逐字相同、条目数不增；同一文本内重复同秘密同占位符", () => {
    const vault = new SensitivePlaceholderVault({ sessionIdentifier: "stable-1" });
    const text = `first=${GH_A} second=${SK_A} again=${GH_A}`;

    const first = vault.maskAndStore(text);
    expect(first.isMasked).toBe(true);
    const countAfterFirst = vault.entryCount;

    const second = vault.maskAndStore(text);
    expect(second.maskedText).toBe(first.maskedText);
    expect(second.entries).toEqual(first.entries);
    expect(vault.entryCount).toBe(countAfterFirst);

    const placeholdersInOutput = [
      ...first.maskedText.matchAll(/\[\[SECRET:[^\]]+\]\]/gu),
    ].map((match) => match[0]);
    // GH_A 出现两次 => 首尾两个相同秘密占位符一致；与 SK_A 的不同。
    expect(placeholdersInOutput.length).toBe(3);
    expect(placeholdersInOutput[0]).toBe(placeholdersInOutput[2]);
    expect(placeholdersInOutput[0]).not.toBe(placeholdersInOutput[1]);

    // 跨调用同秘密与不同秘密组合：复用 GH_A 原占位符，新秘密 SK 给新号。
    const mixed = vault.maskAndStore(`later=${GH_A} and=${GH_B}`);
    expect(mixed.maskedText).toContain(placeholdersInOutput[0]!);
    const ghBPlaceholder = mixed.entries.find((entry) => entry.secretText === GH_B)!.placeholder;
    expect(ghBPlaceholder).not.toBe(placeholdersInOutput[0]!);
    expect(reveal(vault, placeholdersInOutput[0]!)).toBe(GH_A);
    expect(reveal(vault, ghBPlaceholder)).toBe(GH_B);
  });

  it("② 同规则不同秘密分配不同序号；不同规则同/不同秘密互不串号且揭示正确", () => {
    const vault = new SensitivePlaceholderVault({ sessionIdentifier: "stable-2" });
    const pA = vault.storeNewSecret("vcs-github-token-classic", GH_A);
    const pB = vault.storeNewSecret("vcs-github-token-classic", GH_B);
    const pAagain = vault.storeNewSecret("vcs-github-token-classic", GH_A);
    expect(pA).not.toBe(pB);
    expect(pAagain).toBe(pA);
    expect(reveal(vault, pA)).toBe(GH_A);
    expect(reveal(vault, pB)).toBe(GH_B);
    expect(vault.entryCount).toBe(2);
  });

  it("③ TTL 存活期内复用并刷新 TTL；TTL 过期后同秘密分配新序号（单调不复用旧号）且不撞存活键", () => {
    const now = { value: 1_000 };
    const vault = new SensitivePlaceholderVault({
      sessionIdentifier: "stable-ttl",
      entryTtlMilliseconds: 1_000,
      nowMilliseconds: () => now.value,
    });

    const otherKey = vault.storeNewSecret("unscanned", "OTHER_LIVE_SECRET");
    const firstKey = vault.storeNewSecret("unscanned", "SECRET_A");
    expect(firstKey).not.toBe(otherKey);

    now.value += 700;
    expect(vault.storeNewSecret("unscanned", "SECRET_A")).toBe(firstKey);
    now.value += 700;
    expect(vault.hasPlaceholder(firstKey)).toBe(true);
    expect(vault.storeNewSecret("unscanned", "SECRET_A")).toBe(firstKey);

    now.value += 2_000;
    expect(vault.hasPlaceholder(firstKey)).toBe(false);
    expect(vault.findLivePlaceholder("unscanned", "SECRET_A")).toBeNull();

    const reallocated = vault.storeNewSecret("unscanned", "SECRET_A");
    expect(reallocated).not.toBe(firstKey);
    expect(reallocated).not.toBe(otherKey);
    expect(vault.hasPlaceholder(otherKey)).toBe(false);
    expect(reveal(vault, reallocated)).toBe("SECRET_A");
  });

  it("③b 索引键使用 sha256（不含明文秘密），容量淘汰后同步清理索引；直接 store 的条目同样可被复用", () => {
    const vault = new SensitivePlaceholderVault({
      sessionIdentifier: "stable-index",
      maximumEntries: 2,
    });
    vault.store([{ placeholder: "[[SECRET:vcs-github-token-classic:9]]", secretText: GH_A }]);
    expect(vault.storeNewSecret("vcs-github-token-classic", GH_A)).toBe(
      "[[SECRET:vcs-github-token-classic:9]]",
    );

    const internals = vault as unknown as {
      placeholderBySecretHash: Map<string, string>;
      entries: Map<string, unknown>;
    };
    const indexKeys = [...internals.placeholderBySecretHash.keys()];
    expect(indexKeys.length).toBe(1);
    const expectedHash = createHash("sha256").update(GH_A, "utf8").digest("hex");
    expect(indexKeys[0]).toContain(expectedHash);
    expect(indexKeys[0]).not.toContain(GH_A);
    for (const value of internals.placeholderBySecretHash.values()) {
      expect(value).not.toContain(GH_A);
    }

    // 超过容量（上限 2）触发最旧淘汰后，被淘汰条目的索引同步清除、不会误复用到新秘密。
    vault.storeNewSecret("vcs-github-token-classic", "OTHER_SECRET_1");
    vault.storeNewSecret("vcs-github-token-classic", "OTHER_SECRET_2");
    expect(internals.placeholderBySecretHash.size).toBe(vault.entryCount);
  });
});
