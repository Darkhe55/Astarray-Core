import { afterEach, describe, expect, it } from "vitest";

import {
  buildProviderEgressScanSanitizedInput,
  clearProviderEgressScanRecords,
  applyProviderEgressScan,
} from "../../../packages/core/src/runtime/provider-egress-scan.js";
import { formatConversationContext } from "../../../packages/core/src/orchestration/conversation-context.js";
import {
  parseSensitivePlaceholders,
  sliceAtPlaceholderBoundary,
} from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

afterEach(() => {
  clearProviderEgressScanRecords();
});

function expectAllPlaceholderPrefixesIntact(text: string): void {
  const segments = parseSensitivePlaceholders(text);
  for (const segment of segments) {
    if (segment.kind === "text") {
      expect(segment.text).not.toContain("[[SECRET:");
    }
  }
}

function egress(content: string) {
  return applyProviderEgressScan({
    providerIdentifier: "openai-compatible",
    requestBodyJson: JSON.stringify({ messages: [{ role: "tool", content }] }),
    options: { mode: "block" },
  });
}

describe("V22-2 占位符原子截断（治本）", () => {
  it("① sliceAtPlaceholderBoundary：切点落在 token 中间时回退到 token 起始，不留残缺前缀", () => {
    const token = "[[SECRET:cloud-aws-access-key-id:1]]";
    const prefix = "aws-demo: ";
    const text = prefix + token + " 后续正文继续";
    // 切点落在 `[[SECRET:cloud-aws-acces` 中间
    const cut = prefix.length + "[[SECRET:cloud-aws-acces".length;
    const sliced = sliceAtPlaceholderBoundary(text, cut);
    expect(sliced).toBe("aws-demo: ");
    expectAllPlaceholderPrefixesIntact(sliced);

    // 切点在 token 之后：完整 token 原样保留（解析为完整 placeholder 片段）。
    const afterToken = sliceAtPlaceholderBoundary(text, prefix.length + token.length);
    expect(afterToken).toBe(prefix + token);
    const parsed = parseSensitivePlaceholders(afterToken);
    expect(parsed.some((seg) => seg.kind === "placeholder" && seg.placeholder === token)).toBe(true);
    expectAllPlaceholderPrefixesIntact(afterToken);
  });

  it("② formatConversationContext：超预算的上卷子任务结果摘要不含任何残缺占位符片段", () => {
    const token = "[[SECRET:cloud-aws-access-key-id:1]]";
    const filler = "密".repeat(390);
    const context = formatConversationContext(
      [
        {
          missionIdentifier: "mission-child-l2",
          role: "child",
          prompt: "完成任务",
          reply: `${filler} aws-demo: ${token} 这是被截断点跨过的秘密占位符与后续结论`,
          createdAtIso: "2026-12-30T00:00:00.000Z",
        },
      ],
      { childReplyCharacters: 410 },
    );
    expect(context).toBeDefined();
    expect(context).toContain("[子任务结果摘要]");
    expectAllPlaceholderPrefixesIntact(context!);

    // 默认预算（childReplyCharacters=400）下同样原子截断。
    const defaultBudgetContext = formatConversationContext([
      {
        missionIdentifier: "mission-child-l2b",
        role: "child",
        prompt: "完成任务",
        reply: `${"字".repeat(385)}aws: ${token} 尾注`,
        createdAtIso: "2026-12-30T00:00:00.000Z",
      },
    ]);
    expect(defaultBudgetContext).toBeDefined();
    expectAllPlaceholderPrefixesIntact(defaultBudgetContext!);

    // mainReplyCharacters / promptCharacters 截断同样原子化。
    const mainContext = formatConversationContext(
      [
        {
          missionIdentifier: "mission-main-x",
          role: "main",
          prompt: `说明 ${token} 后缀`,
          reply: `结论 ${token} 更多内容`,
          createdAtIso: "2026-12-30T00:00:00.000Z",
        },
      ],
      { promptCharacters: 10, mainReplyCharacters: 10 },
    );
    expectAllPlaceholderPrefixesIntact(mainContext ?? "");
  });
});

describe("V22-2 egress 残片豁免（兜底）", () => {
  it("① 符合前缀语法的残片到空白/末尾结束：不拦截，且只豁免片段本身", () => {
    expect(egress("aws-demo: [[SECRET:cloud-aws-acces")).toBeNull();
    expect(egress("aws-demo: [[SECRET:cloud-aws-acces 这里后面是普通说明文字")).toBeNull();

    const sanitized = buildProviderEgressScanSanitizedInput(
      JSON.stringify({ text: "aws-demo: [[SECRET:cloud-aws-acces" }),
    );
    expect(sanitized.content).toContain("【已打码】");
    expect(sanitized.content).not.toContain("[[SECRET:");
    expect(sanitized.exemptedPlaceholderCount).toBe(0);
  });

  it("② 残片旁边或内部藏真实凭据仍被拦截；闭合非法 token 不豁免", () => {
    // 旁边藏真实凭据：片段被豁免，但旁边的真 token 照常扫描命中。
    expect(() =>
      egress("aws-demo: [[SECRET:cloud-aws-acces 真秘密是 sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA"),
    ).toThrow(expect.objectContaining({ errorCode: "sensitive-content-read-denied" }) as never);

    // 片段尾部夹带真凭据值形态（Anthropic key / GitHub token）：拒绝豁免、照常拦截。
    expect(() => egress("aws-demo: [[SECRET:sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA")).toThrow(
      expect.objectContaining({ errorCode: "sensitive-content-read-denied" }) as never,
    );
    expect(() => egress("aws-demo: [[SECRET:ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")).toThrow(
      expect.objectContaining({ errorCode: "sensitive-content-read-denied" }) as never,
    );

    // 闭合但非法的占位符（缺序号）：不算残片豁免，命中赋值规则仍拦截。
    expect(() => egress("aws-demo: [[SECRET:cloud-aws]]")).toThrow(
      expect.objectContaining({ errorCode: "sensitive-content-read-denied" }) as never,
    );
  });

  it("③ 完整 token 豁免行为不变；④ 无 SECRET 前缀普通文本与赋值秘密行为不变", () => {
    const placeholders = [
      "[[SECRET:vendor-anthropic-api-key:1]]",
      "[[SECRET:cloud-aws-access-key-id:2]]",
    ].join(" ");
    expect(egress(`脱敏结果：${placeholders}`)).toBeNull();
    const sanitized = buildProviderEgressScanSanitizedInput(
      JSON.stringify({ text: placeholders }),
    );
    expect(sanitized.exemptedPlaceholderCount).toBe(2);

    expect(egress("这是一段没有任何 SECRET 前缀的普通汇报文本，结论是任务已完成。")).toBeNull();
    expect(() => egress("普通文本 password=abcdefghijklmnop123456")).toThrow(
      expect.objectContaining({ errorCode: "sensitive-content-read-denied" }) as never,
    );
  });
});
