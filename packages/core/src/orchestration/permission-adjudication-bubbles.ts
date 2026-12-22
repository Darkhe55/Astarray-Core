/**
 * §13.2 逐级授权裁决的请求/答复气泡持久化（协作收件箱）。
 *
 * 气泡是已同步完成的裁决记录（state="completed"），不是待办请求；
 * 每个收件人一个文件，消息落在各自的收件箱内供 GUI 会话视图翻阅。
 */
import { buildPermissionGuidanceFingerprint } from "./permission-guidance-store.js";
import {
  CollaborationInboxRevisionConflictError,
  type CollaborationInboxStore,
} from "./collaboration-inbox-store.js";
import type { CollaborationInboxMessage } from "./collaboration-inbox.js";

export function buildPermissionAdjudicationBubbleIdentifiers(input: {
  readonly taskId: string;
  readonly toolName: string;
  readonly argumentsJson: string;
}): {
  readonly requestMessageIdentifier: string;
  readonly responseMessageIdentifier: string;
  readonly correlationIdentifier: string;
} {
  const fingerprint = buildPermissionGuidanceFingerprint({
    toolName: input.toolName,
    argumentsJson: input.argumentsJson,
  });
  const fp12 = fingerprint.slice(0, 12);
  return {
    requestMessageIdentifier: `permission-adjudication:request:${input.taskId}:${fp12}`,
    responseMessageIdentifier: `permission-adjudication:response:${input.taskId}:${fp12}`,
    correlationIdentifier: `permission-adjudication:${input.taskId}:${fp12}`,
  };
}

export async function appendPermissionAdjudicationBubble(
  store: CollaborationInboxStore,
  input: {
    readonly messageIdentifier: string;
    readonly correlationIdentifier: string;
    readonly recipientAgentInstanceId: string;
    readonly senderAgentInstanceId: string;
    readonly taskIdentifier: string;
    readonly missionIdentifier: string | null;
    readonly replyToMessageIdentifier: string | null;
    readonly summary: string;
    readonly nowIso: string;
  },
): Promise<{
  readonly outcome: "appended" | "duplicate" | "skipped-invalid";
}> {
  // 最多两次尝试：乐观并发冲突时重读最新快照再追加一次。
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const current = await store.read(input.recipientAgentInstanceId);
      if (current.kind === "invalid") {
        return { outcome: "skipped-invalid" };
      }
      const messages = current.kind === "valid" ? current.snapshot.messages : [];
      if (messages.some((entry) => entry.messageIdentifier === input.messageIdentifier)) {
        return { outcome: "duplicate" };
      }
      const message: CollaborationInboxMessage = {
        messageIdentifier: input.messageIdentifier,
        correlationIdentifier: input.correlationIdentifier,
        recipientAgentInstanceId: input.recipientAgentInstanceId,
        senderAgentInstanceId: input.senderAgentInstanceId,
        originalSourceAgentInstanceId: input.senderAgentInstanceId,
        isRelayedRequest: false,
        taskIdentifier: input.taskIdentifier,
        missionIdentifier: input.missionIdentifier,
        replyToMessageIdentifier: input.replyToMessageIdentifier,
        artifactReferenceStatus: "not-provided",
        summary: input.summary,
        receivedAtIso: input.nowIso,
        authorizationEpoch: 0,
        state: "completed",
        deliveryAttemptCount: 0,
        lastFailureAtIso: null,
        deliveredAtIso: input.nowIso,
        processedAtIso: input.nowIso,
        completedAtIso: input.nowIso,
        duplicateDeliveryCount: 0,
      };
      await store.save(input.recipientAgentInstanceId, {
        expectedRevision: current.kind === "valid" ? current.snapshot.revision : 0,
        updatedAtIso: input.nowIso,
        messages: [...messages, message],
      });
      return { outcome: "appended" };
    } catch (error) {
      if (error instanceof CollaborationInboxRevisionConflictError) {
        if (attempt === 0) {
          continue;
        }
        // 并发冲突连续两次放弃本次气泡，不阻塞裁决主流程。
        return { outcome: "skipped-invalid" };
      }
      // 其他读写异常同样按观测跳过处理，不冒泡到裁决链路。
      return { outcome: "skipped-invalid" };
    }
  }
  return { outcome: "skipped-invalid" };
}
