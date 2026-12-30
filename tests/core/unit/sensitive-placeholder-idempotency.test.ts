import { describe, expect, it } from "vitest";

import {
  SensitivePlaceholderVault,
  maskSensitiveTextWithPlaceholders,
  parseSensitivePlaceholders,
  renderSensitivePlaceholderBadges,
  resolveSensitiveRevealTarget,
} from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

const GH_TOKEN_A = "ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const GH_TOKEN_B = "ghp_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const GH_TOKEN_C = "ghp_cccccccccccccccccccccccccccccccc";

const RULE_SAMPLES: ReadonlyArray<{ readonly ruleName: string; readonly sample: string; readonly core: string }> = [
  {
    ruleName: "vendor-anthropic-api-key",
    sample: "sk-ant-abcdefghijklmnopqrstuvwxyz012345",
    core: "sk-ant-abcdefghijklmnopqrstuvwxyz012345",
  },
  {
    ruleName: "vendor-openai-style-api-key",
    sample: "sk-openai1234567890abcdef",
    core: "sk-openai1234567890abcdef",
  },
  {
    ruleName: "vcs-github-token-classic",
    sample: GH_TOKEN_A,
    core: GH_TOKEN_A,
  },
  {
    ruleName: "cloud-aws-access-key-id",
    sample: "AKIAIOSFODNN7EXAMPLE",
    core: "AKIAIOSFODNN7EXAMPLE",
  },
  {
    ruleName: "auth-jwt",
    sample: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
    core: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
  },
  {
    ruleName: "db-connection-string-password",
    sample: "postgresql://admin:SuperSecretPass123@db.example.com:5432/app",
    core: "SuperSecretPass123",
  },
  {
    ruleName: "field-structured-credential",
    sample: "{\"password\": \"superSecretValue123\"}",
    core: "superSecretValue123",
  },
  {
    ruleName: "key-pem-private-key",
    sample: "-----BEGIN PRIVATE KEY-----MIIEvQIBADANBgkqhkiG9w0BAQEFAASC-----END PRIVATE KEY-----",
    core: "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC",
  },
];

function reveal(vault: SensitivePlaceholderVault, placeholder: string): string {
  const focusToken = vault.issueFocusToken({ placeholder }).focusToken;
  const outcome = vault.revealWithFocusToken({ focusToken, placeholder });
  expect(outcome.isRevealed).toBe(true);
  return outcome.isRevealed ? outcome.secretText : "";
}

describe("占位符打码幂等与序号避让", () => {
  it("① 合法占位符（含多段规则名）逐字不动，新凭据打码且新序号避开已有 :1 与保险库占用", () => {
    const vault = new SensitivePlaceholderVault({ sessionIdentifier: "idempotency-1" });
    vault.store([{ placeholder: "[[SECRET:vcs-github-token-classic:1]]", secretText: GH_TOKEN_B }]);

    const existingPlaceholders = RULE_SAMPLES.map((item) => `[[SECRET:${item.ruleName}:1]]`);
    const multiSegment = ["[[SECRET:file:private-key:1]]", "[[SECRET:a:1:2]]"];
    const newSecrets = [
      "sk-ant-99999999999999999999999999999999",
      "sk-newkey9876543210zyxwv",
      GH_TOKEN_C,
      "AKIA1111111111111111",
      "eyJhbGciOiJIUzI1NiJ9.eyJub3dfc2VjcmV0IjoxMjM0NTY3ODkwfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
      "mysql://root:NewDbPassword9876@db.example.com/app",
      "{\"token\": \"brandNewTokenValue987\"}",
      "-----BEGIN PRIVATE KEY-----NEWKEYMATERIAL999999-----END PRIVATE KEY-----",
    ];
    const parts: string[] = [];
    RULE_SAMPLES.forEach((item, index) => {
      parts.push(`前${index} [[SECRET:${item.ruleName}:1]] 中间 ${newSecrets[index] ?? ""} 后`);
    });
    const inputText = [...existingPlaceholders, ...multiSegment, ...parts].join("\n");

    const result = vault.maskAndStore(inputText);
    expect(result.isMasked).toBe(true);
    for (const placeholder of [...existingPlaceholders, ...multiSegment]) {
      expect(result.maskedText).toContain(placeholder);
      const parsed = parseSensitivePlaceholders(result.maskedText);
      expect(parsed.some((seg) => seg.kind === "placeholder" && seg.placeholder === placeholder)).toBe(true);
    }

    for (const secret of newSecrets) {
      const secretCore = secret.includes("NewDbPassword9876")
        ? "NewDbPassword9876"
        : secret.includes("brandNewTokenValue987")
          ? "brandNewTokenValue987"
          : secret.includes("NEWKEYMATERIAL999999")
            ? "NEWKEYMATERIAL999999"
            : secret;
      expect(result.maskedText).not.toContain(secretCore);
    }

    const githubNew = result.entries.find(
      (entry) => entry.ruleName === "vcs-github-token-classic",
    );
    expect(githubNew).toBeDefined();
    expect(githubNew!.placeholder).toBe("[[SECRET:vcs-github-token-classic:2]]");
    expect(githubNew!.ordinal).toBe(2);

    for (const entry of result.entries) {
      expect(existingPlaceholders).not.toContain(entry.placeholder);
      expect(multiSegment).not.toContain(entry.placeholder);
      expect(entry.ordinal).not.toBe(1);
      expect(reveal(vault, entry.placeholder)).toBe(entry.secretText);
    }
    expect(reveal(vault, "[[SECRET:vcs-github-token-classic:1]]")).toBe(GH_TOKEN_B);
  });

  it("①b isPlaceholderOccupied 入参直接约束纯函数序号分配", () => {
    const occupied = new Set(["[[SECRET:vendor-openai-style-api-key:1]]"]);
    const result = maskSensitiveTextWithPlaceholders({
      text: "key=sk-openai1234567890abcdef",
      isPlaceholderOccupied: (placeholder) => occupied.has(placeholder),
    });
    expect(result.entries[0]?.placeholder).toBe("[[SECRET:vendor-openai-style-api-key:2]]");
  });

  it("② M(M(x)) = M(x)：二次打码原样返回、entries 为空、isMasked=false", () => {
    const text = [
      "已有 [[SECRET:file:dotenv:1]] 与 [[SECRET:vendor-anthropic-api-key:1]]",
      `新秘密 ${GH_TOKEN_A} 和 sk-ant-abcdefghijklmnopqrstuvwxyz012345`,
      `[[SECRET:password=embeddedpass12345]]`,
    ].join("；");
    const once = maskSensitiveTextWithPlaceholders({ text });
    expect(once.isMasked).toBe(true);
    const twice = maskSensitiveTextWithPlaceholders({
      text: once.maskedText,
      isPlaceholderOccupied: (placeholder) => placeholder === "[[SECRET:vcs-github-token-classic:1]]",
    });
    expect(twice.maskedText).toBe(once.maskedText);
    expect(twice.entries).toEqual([]);
    expect(twice.isMasked).toBe(false);
    expect(twice.matchedRuleNames).toEqual([]);

    const vault = new SensitivePlaceholderVault({ sessionIdentifier: "idempotency-2" });
    const firstStore = vault.maskAndStore(text);
    const countAfterFirst = vault.entryCount;
    const secondStore = vault.maskAndStore(firstStore.maskedText);
    expect(secondStore.maskedText).toBe(firstStore.maskedText);
    expect(secondStore.isMasked).toBe(false);
    expect(vault.entryCount).toBe(countAfterFirst);
  });

  it("③ 残缺/非法占位符不进入占位符豁免，按普通文本照常扫描打码", () => {
    const broken1 = `[[SECRET:${GH_TOKEN_A}]]`;
    expect(
      parseSensitivePlaceholders(broken1).some((seg) => seg.kind === "placeholder"),
    ).toBe(false);
    const maskedBroken1 = maskSensitiveTextWithPlaceholders({ text: broken1 });
    expect(maskedBroken1.isMasked).toBe(true);
    expect(maskedBroken1.maskedText).not.toContain(GH_TOKEN_A);
    expect(maskedBroken1.entries.some((entry) => entry.secretText === GH_TOKEN_A)).toBe(true);
    expect(maskSensitiveTextWithPlaceholders({ text: maskedBroken1.maskedText }).maskedText).toBe(
      maskedBroken1.maskedText,
    );

    const broken2 = `[[SECRET:file:dotenv]] 旁边有 ${GH_TOKEN_A}`;
    const maskedBroken2 = maskSensitiveTextWithPlaceholders({ text: broken2 });
    expect(maskedBroken2.maskedText).toContain("[[SECRET:file:dotenv]]");
    expect(maskedBroken2.maskedText).not.toContain(GH_TOKEN_A);

    const broken3 = "[[SECRET:password=supersecretvalue123]]";
    const maskedBroken3 = maskSensitiveTextWithPlaceholders({ text: broken3 });
    expect(maskedBroken3.isMasked).toBe(true);
    expect(maskedBroken3.maskedText).not.toContain("supersecretvalue123");
  });
});

describe("保险库序号分配与防串号", () => {
  it("④ 同规则多个秘密分配不同占位符，各自聚焦揭示各自原文；store 禁止同键异秘密覆盖", () => {
    const vault = new SensitivePlaceholderVault({ sessionIdentifier: "vault-no-crosstalk" });
    const first = vault.maskAndStore(`a=${GH_TOKEN_A}`);
    const second = vault.maskAndStore(`b=${GH_TOKEN_B}`);
    const p1 = first.entries[0]!.placeholder;
    const p2 = second.entries[0]!.placeholder;
    expect(p1).not.toBe(p2);
    expect(reveal(vault, p1)).toBe(GH_TOKEN_A);
    expect(reveal(vault, p2)).toBe(GH_TOKEN_B);

    vault.store([{ placeholder: p1, secretText: GH_TOKEN_A }]);
    expect(reveal(vault, p1)).toBe(GH_TOKEN_A);
    expect(() => vault.store([{ placeholder: p1, secretText: "DIFFERENT_SECRET" }])).toThrow(
      /占位符已被其它秘密占用/u,
    );
    expect(reveal(vault, p1)).toBe(GH_TOKEN_A);

    const key1 = vault.storeNewSecret("file:dotenv", "ENV_ALPHA=1");
    const key2 = vault.storeNewSecret("file:dotenv", "ENV_ALPHA=2");
    expect(key1).toBe("[[SECRET:file:dotenv:1]]");
    expect(key2).toBe("[[SECRET:file:dotenv:2]]");
    expect(reveal(vault, key1)).toBe("ENV_ALPHA=1");
    expect(reveal(vault, key2)).toBe("ENV_ALPHA=2");
  });

  it("④b TTL 淘汰后序号不复用，allocatePlaceholder 校验规则名且不重复发号", () => {
    const now = { value: 1_000 };
    const vault = new SensitivePlaceholderVault({
      sessionIdentifier: "vault-ttl-monotonic",
      entryTtlMilliseconds: 1_000,
      nowMilliseconds: () => now.value,
    });
    const firstKey = vault.storeNewSecret("unscanned", "secret-v1");
    expect(firstKey).toBe("[[SECRET:unscanned:1]]");
    expect(vault.hasPlaceholder(firstKey)).toBe(true);

    now.value += 5_000;
    expect(vault.hasPlaceholder(firstKey)).toBe(false);
    const secondKey = vault.storeNewSecret("unscanned", "secret-v2");
    expect(secondKey).toBe("[[SECRET:unscanned:2]]");
    expect(reveal(vault, secondKey)).toBe("secret-v2");
    expect(() => vault.issueFocusToken({ placeholder: firstKey })).toThrow();

    const allocA = vault.allocatePlaceholder("file:dotenv");
    const allocB = vault.allocatePlaceholder("file:dotenv");
    expect(allocA).not.toBe(allocB);
    for (const badName of ["", "a b", "a/b", ":lead", "trail:", "规则"]) {
      expect(() => vault.allocatePlaceholder(badName)).toThrow();
    }
  });

  it("⑤ 多段规则名徽标渲染与揭示目标解析共用同一口径", () => {
    for (const placeholder of [
      "[[SECRET:file:private-key:12]]",
      "[[SECRET:a:1:2]]",
      "[[SECRET:vcs-github-token-classic:3]]",
    ]) {
      const badge = renderSensitivePlaceholderBadges(placeholder);
      expect(resolveSensitiveRevealTarget(badge)).toEqual({ kind: "ok", placeholder });
      expect(resolveSensitiveRevealTarget(placeholder)).toEqual({ kind: "ok", placeholder });
    }
    expect(renderSensitivePlaceholderBadges("[[SECRET:file:dotenv]]")).toBe("[[SECRET:file:dotenv]]");
    expect(resolveSensitiveRevealTarget("⟨file:dotenv⟩").kind).toBe("invalid");
  });
});
