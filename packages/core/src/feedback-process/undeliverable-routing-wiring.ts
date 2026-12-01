/**
 * COMM-01-02 / 用户决策（2026-12-01）：**不可投递路由的接线胶水**。
 *
 * 把"地址未知"这一个事件串成完整处置：判定上报去向 → 构造产物 → 落盘/入队。
 * 所有副作用通过端口注入（register/enqueue/append），因此**可单测**，且接线失败不会炸投递循环。
 *
 * 约定：
 * - 输入本身是"不可投递通知"时**直接跳过**（防环，见 `isUndeliverableNotice`）；
 * - 任何异常都**捕获并记录**，返回 `routing-failed`（投递循环继续，消息仍留在池中）。
 */
import type { JournaledMessage } from "./mailbox-journal.js";
import {
  composeUndeliverableOutcome,
  isUndeliverableNotice,
} from "./undeliverable-notice.js";
import { resolveUnknownRecipientRouting } from "./unknown-recipient-routing.js";
import type { UserPendingItem } from "./user-pending-items-store.js";
import type { FeedbackMessage } from "../core/types.js";

export type UndeliverableRoutingResult =
  | "skipped-notice"
  | "notice-enqueued"
  | "user-pending-recorded"
  | "routing-failed";

export interface UndeliverableRoutingPorts {
  /** 并集口径：状态表 OR 登记表（由调用方决定）。 */
  isAddressKnown(agentInstanceId: string): Promise<boolean>;
  resolveCreator(agentInstanceId: string): Promise<string | null>;
  enqueueNotice(message: FeedbackMessage): Promise<void>;
  appendUserPending(item: UserPendingItem): Promise<void>;
  nowIso(): string;
  writeStderr?(text: string): void;
}

export function createUndeliverableRoutingHandler(
  ports: UndeliverableRoutingPorts,
): (message: JournaledMessage) => Promise<UndeliverableRoutingResult> {
  return async (message: JournaledMessage): Promise<UndeliverableRoutingResult> => {
    if (isUndeliverableNotice(message)) {
      return "skipped-notice";
    }
    try {
      const senderAgentInstanceId =
        message.source.sourceType === "agent" ? message.source.agentInstanceId : null;
      const decision = await resolveUnknownRecipientRouting({
        recipientAgentInstanceId: message.recipientId,
        senderAgentInstanceId,
        ports: {
          isAddressKnown: (agentInstanceId) => ports.isAddressKnown(agentInstanceId),
          resolveCreator: (agentInstanceId) => ports.resolveCreator(agentInstanceId),
        },
      });
      const outcome = composeUndeliverableOutcome({
        decision,
        sourceMessageIdentifier: message.messageId,
        nowIso: ports.nowIso(),
      });
      if (outcome.kind === "notice") {
        await ports.enqueueNotice(outcome.message);
        return "notice-enqueued";
      }
      await ports.appendUserPending(outcome.item);
      return "user-pending-recorded";
    } catch (error) {
      ports.writeStderr?.(
        `astarray: 不可投递消息的上报失败（消息保留在池中）：${(error as Error).message}\n`,
      );
      return "routing-failed";
    }
  };
}
