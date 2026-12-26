/**
 * V19-P0-1：模型请求出站扫描对合法 `[[SECRET:<rule>:<n>]]` 占位符的豁免。
 * 只豁免 parseSensitivePlaceholders 认可的结构化占位符（替换惰性哨兵后扫描）；
 * 真实秘密、残缺/非法占位符中的敏感原文、record 档语义保持 fail-closed / 原样。
 */
import { afterEach, describe, expect, it } from "vitest";

import { DomainError } from "../../../packages/core/src/core/errors.js";
import {
  applyProviderEgressScan,
  buildProviderEgressScanSanitizedInput,
  clearProviderEgressScanRecords,
  readProviderEgressScanRecords,
} from "../../../packages/core/src/runtime/provider-egress-scan.js";

const EIGHT_RULE_NAMES = [
  "vendor-anthropic-api-key",
  "vendor-openai-style-api-key",
  "vcs-github-token-classic",
  "cloud-aws-access-key-id",
  "auth-jwt",
  "db-connection-string-password",
  "field-structured-credential",
  "key-pem-private-key",
] as const;

const EIGHT_PLACEHOLDERS = EIGHT_RULE_NAMES.map((name) => `[[SECRET:${name}:1]]`);
const FAKE_API_KEY_BODY = JSON.stringify({
  messages: [{ role: "user", content: "api_key=sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA" }],
});
const FAKE_JWT_BODY = JSON.stringify({
  messages: [
    {
      role: "user",
      content:
        "token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
    },
  ],
});

function bodyWithContent(content: string): string {
  return JSON.stringify({ messages: [{ role: "tool", content }] });
}

afterEach(() => {
  clearProviderEgressScanRecords();
});

describe("V19-P0-1 出站扫描合法占位符豁免", () => {
  it("表驱动①：8 个真实规则名占位符 ⇒ block 模式放行（clean 返回 null 不记录），副本豁免计数恰为 8", () => {
    const requestBodyJson = bodyWithContent(
      "凭据已全部脱敏：\n" + EIGHT_PLACEHOLDERS.map((p) => `- ${p}`).join("\n"),
    );
    expect(
      applyProviderEgressScan({
        providerIdentifier: "openai-compatible",
        requestBodyJson,
        options: { mode: "block" },
      }),
    ).toBeNull();
    expect(readProviderEgressScanRecords()).toEqual([]);

    const sanitized = buildProviderEgressScanSanitizedInput(requestBodyJson);
    expect(sanitized.exemptedPlaceholderCount).toBe(8);
    expect(sanitized.content).not.toContain("[[SECRET:");
    expect(sanitized.content.split("【已打码】")).toHaveLength(9);
  });

  it("表驱动②：8 个合法占位符 + 1 个真实秘密 ⇒ record 记录 exemptedPlaceholderCount=8 且不拦截，block 抛错且 exemptedPlaceholderCount=8", () => {
    const requestBodyJson = bodyWithContent(
      EIGHT_PLACEHOLDERS.join(" ") + " 混入真秘密 api_key=sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA",
    );
    const record = applyProviderEgressScan({
      providerIdentifier: "openai-compatible",
      requestBodyJson,
      options: { mode: "record" },
    });
    expect(record).not.toBeNull();
    expect(record?.didBlock).toBe(false);
    expect(record?.exemptedPlaceholderCount).toBe(8);

    let thrown: unknown = null;
    try {
      applyProviderEgressScan({
        providerIdentifier: "openai-compatible",
        requestBodyJson,
        options: { mode: "block" },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DomainError);
    expect((thrown as DomainError).errorCode).toBe("sensitive-content-read-denied");
    const blockedRecord = readProviderEgressScanRecords().at(-1);
    expect(blockedRecord?.didBlock).toBe(true);
    expect(blockedRecord?.exemptedPlaceholderCount).toBe(8);
  });

  it("表驱动③：赋值键与占位符邻接（password= / token= / api_key=）⇒ 放行（源已打码）", () => {
    const adjacentCases = [
      ["password=[[SECRET:field-structured-credential:1]]", 1],
      ["token=[[SECRET:vendor-anthropic-api-key:1]]", 1],
      ["api_key=[[SECRET:vendor-openai-style-api-key:1]]", 1],
      ["password= [[SECRET:db-connection-string-password:2]]", 1],
    ] as const;
    for (const [content, expectedCount] of adjacentCases) {
      clearProviderEgressScanRecords();
      const requestBodyJson = bodyWithContent(content);
      expect(
        applyProviderEgressScan({
          providerIdentifier: "openai-compatible",
          requestBodyJson,
          options: { mode: "block" },
        }),
      ).toBeNull();
      expect(readProviderEgressScanRecords()).toEqual([]);
      expect(buildProviderEgressScanSanitizedInput(requestBodyJson).exemptedPlaceholderCount).toBe(
        expectedCount,
      );
    }
  });

  it("表驱动④：真实敏感串（API key、真实形态 JWT、占位符旁真秘密）⇒ 仍抛 sensitive-content-read-denied 并记录 exemptedPlaceholderCount=0", () => {
    const cases = [
      [FAKE_API_KEY_BODY, 0],
      [FAKE_JWT_BODY, 0],
      [bodyWithContent("[[SECRET:auth-jwt:1]] 但这里 api_key=sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA"), 1],
    ] as const;
    for (const [requestBodyJson, expectedExempted] of cases) {
      clearProviderEgressScanRecords();
      let thrown: unknown = null;
      try {
        applyProviderEgressScan({
          providerIdentifier: "openai-compatible",
          requestBodyJson,
          options: { mode: "block" },
        });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(DomainError);
      expect((thrown as DomainError).errorCode).toBe("sensitive-content-read-denied");
      const records = readProviderEgressScanRecords();
      expect(records).toHaveLength(1);
      expect(records[0]?.didBlock).toBe(true);
      expect(records[0]?.exemptedPlaceholderCount).toBe(expectedExempted);
    }
  });

  it("表驱动⑤：残缺/非法占位符不豁免——本身或其拼接仍命中规则则 block；单独存在不命中规则则 clean 放行且豁免计数为 0", () => {
    const cases = [
      // 缺序号但 SECRET:vendor-anthropic-api-key 原文命中 field:assignment-credential
      [bodyWithContent("[[SECRET:vendor-anthropic-api-key]]"), false],
      [bodyWithContent("[[SECRET:vendor-anthropic-api-key:abc]]"), false],
      // 残缺占位符 + 后续拼接出足以命中规则的 token 串
      [bodyWithContent("[[SECRET:x password=sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA"), false],
      // 非正规序号或带非法字符的不匹配语法，且本身不触发任何规则 ⇒ clean 放行、豁免计数 0
      [bodyWithContent("[[SECRET:x:abc]]"), true],
      [bodyWithContent("[[SECRET:short:0x]]"), true],
    ] as const;
    for (const [requestBodyJson, shouldPass] of cases) {
      clearProviderEgressScanRecords();
      expect(buildProviderEgressScanSanitizedInput(requestBodyJson).exemptedPlaceholderCount).toBe(0);
      if (shouldPass) {
        expect(
          applyProviderEgressScan({
            providerIdentifier: "openai-compatible",
            requestBodyJson,
            options: { mode: "block" },
          }),
        ).toBeNull();
        expect(readProviderEgressScanRecords()).toEqual([]);
      } else {
        expect(() =>
          applyProviderEgressScan({
            providerIdentifier: "openai-compatible",
            requestBodyJson,
            options: { mode: "block" },
          }),
        ).toThrow(DomainError);
        expect(readProviderEgressScanRecords()).toHaveLength(1);
      }
    }
  });

  it("表驱动⑥：record / off 档既有行为不变", () => {
    // record 命中真实秘密：记录且不拦截，exemptedPlaceholderCount=0
    const record = applyProviderEgressScan({
      providerIdentifier: "openai-compatible",
      requestBodyJson: FAKE_API_KEY_BODY,
      options: { mode: "record" },
    });
    expect(record).not.toBeNull();
    expect(record?.didBlock).toBe(false);
    expect(record?.exemptedPlaceholderCount).toBe(0);

    // record 模式含占位符但无其它秘密：豁免后 clean ⇒ 直接返回 null、不写审计
    clearProviderEgressScanRecords();
    expect(
      applyProviderEgressScan({
        providerIdentifier: "openai-compatible",
        requestBodyJson: bodyWithContent("[[SECRET:vendor-anthropic-api-key:1]]"),
        options: { mode: "record" },
      }),
    ).toBeNull();
    expect(readProviderEgressScanRecords()).toEqual([]);

    // off 档：完全不扫描不记录
    expect(
      applyProviderEgressScan({
        providerIdentifier: "openai-compatible",
        requestBodyJson: FAKE_API_KEY_BODY,
        options: { mode: "off" },
      }),
    ).toBeNull();
    expect(readProviderEgressScanRecords()).toEqual([]);
  });
});
