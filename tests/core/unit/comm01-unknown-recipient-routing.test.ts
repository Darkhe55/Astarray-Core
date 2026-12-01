/**
 * COMM-01-02（2026-12-01，用户决策）：未知收件人的上报路由反例。
 *
 * 决策：收件人不可用 ⇒ 原因回给发件人；发件人不可用 ⇒ 沿 createdBy 逐级上报；
 * 到顶 ⇒ 待用户处理。本文件先红后绿（模块不存在时 3 条会失败）。
 */
import { describe, expect, it } from "vitest";

import { resolveUnknownRecipientRouting } from "../../../packages/core/src/feedback-process/unknown-recipient-routing.js";

function ports(input: {
  known: string[];
  creators: Record<string, string | null>;
}) {
  return {
    isAddressKnown: async (agentInstanceId: string) => input.known.includes(agentInstanceId),
    resolveCreator: async (agentInstanceId: string) =>
      input.creators[agentInstanceId] ?? null,
  };
}

describe("未知收件人上报路由", () => {
  it("① 发件人可用 ⇒ 把具体原因回给发件人（不逐级上报）", async () => {
    const decision = await resolveUnknownRecipientRouting({
      recipientAgentInstanceId: "gone-agent",
      senderAgentInstanceId: "sender-agent",
      ports: ports({ known: ["sender-agent"], creators: {} }),
    });
    expect(decision).toMatchObject({
      kind: "notify-sender",
      notifyAgentInstanceId: "sender-agent",
      reasonCode: "recipient-address-unknown",
    });
    expect(decision.reason).toContain("gone-agent");
  });

  it("② 发件人不可用 ⇒ 沿 createdBy 找到第一个可用上级", async () => {
    const decision = await resolveUnknownRecipientRouting({
      recipientAgentInstanceId: "gone-agent",
      senderAgentInstanceId: "dead-sender",
      ports: ports({
        known: ["grand-parent"],
        creators: {
          "dead-sender": "dead-parent",
          "dead-parent": "grand-parent",
          "grand-parent": null,
        },
      }),
    });
    expect(decision).toMatchObject({
      kind: "escalate-to-parent",
      notifyAgentInstanceId: "grand-parent",
    });
    expect(decision.investigationChain).toEqual(["dead-sender", "dead-parent", "grand-parent"]);
  });

  it("③ 一路上到创建根仍无人 ⇒ 待用户处理", async () => {
    const decision = await resolveUnknownRecipientRouting({
      recipientAgentInstanceId: "gone-agent",
      senderAgentInstanceId: "dead-sender",
      ports: ports({
        known: [],
        creators: { "dead-sender": "dead-parent", "dead-parent": null },
      }),
    });
    expect(decision).toMatchObject({ kind: "leave-for-user", reasonCode: "no-reachable-superior" });
    expect(decision.investigationChain).toEqual(["dead-sender", "dead-parent"]);
  });

  it("④ 没有发件人（系统消息）⇒ 直接从收件人往上找，找不到就留待用户", async () => {
    const decision = await resolveUnknownRecipientRouting({
      recipientAgentInstanceId: "gone-agent",
      senderAgentInstanceId: null,
      ports: ports({ known: [], creators: { "gone-agent": null } }),
    });
    expect(decision).toMatchObject({ kind: "leave-for-user" });
    expect(decision.investigationChain).toEqual(["gone-agent"]);
  });

  it("⑤ 上报链成环 ⇒ 停止自动上报（不无限递归）", async () => {
    const decision = await resolveUnknownRecipientRouting({
      recipientAgentInstanceId: "gone-agent",
      senderAgentInstanceId: "a",
      ports: ports({ known: [], creators: { a: "b", b: "a" } }),
    });
    expect(decision).toMatchObject({ kind: "leave-for-user", reasonCode: "creator-chain-cycle" });
  });

  it("⑥ 深度超限 ⇒ 留待用户且原因明确", async () => {
    const creators: Record<string, string | null> = {};
    for (let index = 0; index < 10; index += 1) {
      creators[`a${String(index)}`] = `a${String(index + 1)}`;
    }
    creators.a10 = null;
    const decision = await resolveUnknownRecipientRouting({
      recipientAgentInstanceId: "gone-agent",
      senderAgentInstanceId: "a0",
      ports: ports({ known: [], creators }),
      maximumEscalationDepth: 3,
    });
    expect(decision).toMatchObject({ kind: "leave-for-user", reasonCode: "escalation-depth-exceeded" });
    expect(decision.investigationChain).toHaveLength(3);
  });
});
