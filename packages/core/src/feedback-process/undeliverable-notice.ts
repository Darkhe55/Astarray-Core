/**
 * COMM-01-02 / 用户决策（2026-12-01）：**不可投递通知的构造器**（纯函数）。
 *
 * 把 `resolveUnknownRecipientRouting` 的判定结果落成两种可投递产物：
 * 1. `notice`：发给发件人/上级的**失败通知**（系统来源，含具体原因与上报链）；
 * 2. `user-pending`：兜底**待用户处理项**（持久化后由 UI 呈现）。
 *
 * 安全约束：
 * - **不携带原消息正文**（只带原因、收件标识与上报链）；
 * - 通知带**稳定幂等键**（同源消息 + 同目标 ⇒ 不重复轰炸）；
 * - 通知打 `undeliverable-notice` 前缀，接地方可据此**不级联上报**（防环）。
 */
import { randomUUID } from "node:crypto";

import { FEEDBACK_PROTOCOL_VERSION, type FeedbackMessage } from "../core/types.js";
import type { UnknownRecipientRoutingDecision } from "./unknown-recipient-routing.js";
import type { UserPendingItem } from "./user-pending-items-store.js";

export const UNDELIVERABLE_NOTICE_IDEMPOTENCY_PREFIX = "undeliverable-notice/";

export type ComposedUndeliverableOutcome =
  | { readonly kind: "notice"; readonly message: FeedbackMessage }
  | { readonly kind: "user-pending"; readonly item: UserPendingItem };

export interface ComposeUndeliverableInput {
  readonly decision: UnknownRecipientRoutingDecision;
  readonly sourceMessageIdentifier: string;
  readonly nowIso: string;
}

export function composeUndeliverableOutcome(
  input: ComposeUndeliverableInput,
): ComposedUndeliverableOutcome {
  const { decision } = input;
  const chainText = decision.investigationChain.join(" → ");

  if (decision.kind === "leave-for-user") {
    return {
      kind: "user-pending",
      item: {
        itemIdentifier: `user-pending/${input.sourceMessageIdentifier}`,
        kind: "undeliverable-message",
        intendedRecipientAgentInstanceId: decision.recipientAgentInstanceId,
        senderAgentInstanceId: null,
        investigationChain: [...decision.investigationChain],
        reasonCode: decision.reasonCode,
        reason: decision.reason,
        sourceMessageIdentifier: input.sourceMessageIdentifier,
        createdAtIso: input.nowIso,
        resolvedAtIso: null,
        resolutionNote: null,
      },
    };
  }

  const message: FeedbackMessage = {
    protocolVersion: FEEDBACK_PROTOCOL_VERSION,
    messageId: randomUUID(),
    source: {
      sourceType: "system",
      sourceIdentifier: "feedback-process",
      componentName: "feedback-process",
    },
    recipientId: decision.notifyAgentInstanceId,
    priority: "failure",
    createdAtIso: input.nowIso,
    idempotencyKey:
      UNDELIVERABLE_NOTICE_IDEMPOTENCY_PREFIX +
      input.sourceMessageIdentifier +
      "/" +
      decision.notifyAgentInstanceId,
    payload: {
      kind: "failure",
      failureReason: decision.reason,
      currentStateSummary:
        `原收件 ${decision.recipientAgentInstanceId} 不可投递（${decision.reasonCode}）；` +
        `上报链：${chainText === "" ? "（空）" : chainText}`,
    },
  };
  return { kind: "notice", message };
}

/** 该消息是否是"不可投递通知"（接地方据此跳过级联上报）。 */
export function isUndeliverableNotice(message: {
  readonly idempotencyKey?: string;
}): boolean {
  return (message.idempotencyKey ?? "").startsWith(UNDELIVERABLE_NOTICE_IDEMPOTENCY_PREFIX);
}
