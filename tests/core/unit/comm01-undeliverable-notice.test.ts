/**
 * COMM-01-02 / 用户决策（2026-12-01）：不可投递通知构造器反例。
 */
import { describe, expect, it } from "vitest";

import {
  composeUndeliverableOutcome,
  isUndeliverableNotice,
} from "../../../packages/core/src/feedback-process/undeliverable-notice.js";
import type { UnknownRecipientRoutingDecision } from "../../../packages/core/src/feedback-process/unknown-recipient-routing.js";

const notifySender: UnknownRecipientRoutingDecision = {
  kind: "notify-sender",
  notifyAgentInstanceId: "sender-agent",
  recipientAgentInstanceId: "gone-agent",
  reasonCode: "recipient-address-unknown",
  reason: "收件 gone-agent 不是可投递地址（recipient-address-unknown）：消息未投递，按上报链处理。",
  investigationChain: ["gone-agent"],
};
const escalate: UnknownRecipientRoutingDecision = {
  kind: "escalate-to-parent",
  notifyAgentInstanceId: "parent-agent",
  recipientAgentInstanceId: "gone-agent",
  reasonCode: "recipient-address-unknown",
  reason: "收件 gone-agent 不是可投递地址（recipient-address-unknown）：消息未投递，按上报链处理。",
  investigationChain: ["sender-agent", "parent-agent"],
};
const leaveForUser: UnknownRecipientRoutingDecision = {
  kind: "leave-for-user",
  recipientAgentInstanceId: "gone-agent",
  reasonCode: "no-reachable-superior",
  reason: "收件 gone-agent 与发件人上报链均不可用（已到创建根）：转\"待用户处理\"。",
  investigationChain: ["sender-agent", "parent-agent"],
};

describe("不可投递通知构造器", () => {
  it("① 通知发件人：失败消息带具体原因，系统来源", () => {
    const outcome = composeUndeliverableOutcome({
      decision: notifySender,
      sourceMessageIdentifier: "message-1",
      nowIso: "2026-12-01T00:00:00.000Z",
    });
    expect(outcome.kind).toBe("notice");
    if (outcome.kind !== "notice") return;
    expect(outcome.message.recipientId).toBe("sender-agent");
    expect(outcome.message.priority).toBe("failure");
    expect(outcome.message.source).toMatchObject({ sourceType: "system", sourceIdentifier: "feedback-process" });
    expect(outcome.message.payload).toMatchObject({ kind: "failure" });
    expect((outcome.message.payload as { failureReason: string }).failureReason).toContain("gone-agent");
  });

  it("② 上报上级：收件人是上级，摘要包含上报链", () => {
    const outcome = composeUndeliverableOutcome({
      decision: escalate,
      sourceMessageIdentifier: "message-2",
      nowIso: "2026-12-01T00:00:00.000Z",
    });
    expect(outcome.kind).toBe("notice");
    if (outcome.kind !== "notice") return;
    expect(outcome.message.recipientId).toBe("parent-agent");
    expect((outcome.message.payload as { currentStateSummary: string }).currentStateSummary).toContain(
      "sender-agent → parent-agent",
    );
  });

  it("③ 幂等键稳定：同源消息 + 同目标 ⇒ 相同键（不重复轰炸）", () => {
    const first = composeUndeliverableOutcome({
      decision: notifySender,
      sourceMessageIdentifier: "message-3",
      nowIso: "2026-12-01T00:00:00.000Z",
    });
    const second = composeUndeliverableOutcome({
      decision: notifySender,
      sourceMessageIdentifier: "message-3",
      nowIso: "2026-12-02T00:00:00.000Z",
    });
    if (first.kind !== "notice" || second.kind !== "notice") throw new Error("unexpected kind");
    expect(first.message.idempotencyKey).toBe(second.message.idempotencyKey);
    expect(isUndeliverableNotice(first.message)).toBe(true);
  });

  it("④ 不携带原消息正文：摘要里只有原因与链", () => {
    const outcome = composeUndeliverableOutcome({
      decision: notifySender,
      sourceMessageIdentifier: "message-4",
      nowIso: "2026-12-01T00:00:00.000Z",
    });
    if (outcome.kind !== "notice") throw new Error("unexpected kind");
    const serialized = JSON.stringify(outcome.message);
    expect(serialized).not.toContain("SECRET_BODY_MARKER");
    expect(serialized.length).toBeLessThan(2000);
  });

  it("⑤ 到顶 ⇒ 待用户处理项（带上报链与原因，幂等标识）", () => {
    const outcome = composeUndeliverableOutcome({
      decision: leaveForUser,
      sourceMessageIdentifier: "message-5",
      nowIso: "2026-12-01T00:00:00.000Z",
    });
    expect(outcome.kind).toBe("user-pending");
    if (outcome.kind !== "user-pending") return;
    expect(outcome.item.itemIdentifier).toBe("user-pending/message-5");
    expect(outcome.item.investigationChain).toEqual(["sender-agent", "parent-agent"]);
    expect(outcome.item.reasonCode).toBe("no-reachable-superior");
    expect(outcome.item.resolvedAtIso).toBeNull();
  });

  it("⑥ 普通消息不会被误判为通知", () => {
    expect(isUndeliverableNotice({ idempotencyKey: "task/1/normal" })).toBe(false);
  });
});
