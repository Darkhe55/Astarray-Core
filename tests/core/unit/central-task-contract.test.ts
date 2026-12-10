import { describe, expect, it } from "vitest";

import {
  centerTaskContextSchema,
  centralTaskClosureRecordSchema,
  classifyRetryFailure,
  closeCentralTaskInputSchema,
  computeRetryTiming,
  publisherReplySchema,
} from "../../../packages/core/src/orchestration/central-task-contract.js";

function reply(overrides: Record<string, unknown> = {}) {
  return {
    replyIdentifier: "reply-1",
    taskId: "T-1",
    publisherRecipientId: "agent:publisher",
    summary: "任务已处理",
    status: "completed",
    createdAtIso: "2026-12-11T00:00:00.000Z",
    idempotencyKey: "reply/T-1/1",
    ...overrides,
  };
}

describe("ADR-0209 中心任务契约", () => {
  it("① 三态闭合：complete/defer/adjust 合法输入", () => {
    const complete = closeCentralTaskInputSchema.safeParse({
      taskSequenceId: "sequence-1",
      ownerAgentInstanceId: "agent-worker",
      centerTaskId: "T-1",
      expectedRevision: 3,
      closureMode: "complete",
      summary: "已完成",
      publisherReplyIdentifier: "reply-1",
    });
    expect(complete.success).toBe(true);

    const defer = closeCentralTaskInputSchema.safeParse({
      taskSequenceId: "sequence-1",
      ownerAgentInstanceId: "agent-worker",
      centerTaskId: "T-1",
      expectedRevision: 3,
      closureMode: "defer",
      summary: "缺少输入",
      publisherReplyIdentifier: "reply-1",
      deferredPosition: "next",
      blockReason: "等待用户提供文件",
    });
    expect(defer.success).toBe(true);

    const adjust = closeCentralTaskInputSchema.safeParse({
      taskSequenceId: "sequence-1",
      ownerAgentInstanceId: "agent-worker",
      centerTaskId: "T-1",
      expectedRevision: 3,
      closureMode: "adjust",
      summary: "任务范围需要微调",
      publisherReplyIdentifier: "reply-1",
      adjustedTask: {
        title: "调整后的任务",
        content: "只处理已确认的范围",
        reason: "原任务包含不可执行的外部依赖",
      },
    });
    expect(adjust.success).toBe(true);
  });

  it("② defer/adjust 缺字段必须拒绝", () => {
    const badDefer = closeCentralTaskInputSchema.safeParse({
      taskSequenceId: "sequence-1",
      ownerAgentInstanceId: "agent-worker",
      centerTaskId: "T-1",
      expectedRevision: 3,
      closureMode: "defer",
      summary: "缺少输入",
      publisherReplyIdentifier: "reply-1",
      deferredPosition: "next",
    });
    expect(badDefer.success).toBe(false);

    const badAdjust = closeCentralTaskInputSchema.safeParse({
      taskSequenceId: "sequence-1",
      ownerAgentInstanceId: "agent-worker",
      centerTaskId: "T-1",
      expectedRevision: 3,
      closureMode: "adjust",
      summary: "需要微调",
      publisherReplyIdentifier: "reply-1",
    });
    expect(badAdjust.success).toBe(false);

    const completeWithAdjusted = closeCentralTaskInputSchema.safeParse({
      taskSequenceId: "sequence-1",
      ownerAgentInstanceId: "agent-worker",
      centerTaskId: "T-1",
      expectedRevision: 3,
      closureMode: "complete",
      summary: "完成",
      publisherReplyIdentifier: "reply-1",
      adjustedTask: { title: "x", content: "y", reason: "z" },
    });
    expect(completeWithAdjusted.success).toBe(false);
  });

  it("③ 闭合记录：complete 归档、defer 不归档、adjust 必须指向新任务", () => {
    const complete = centralTaskClosureRecordSchema.safeParse({
      closureIdentifier: "closure-1",
      taskId: "T-1",
      sequenceRevision: 3,
      closureMode: "complete",
      summary: "完成",
      publisherReplyIdentifier: "reply-1",
      closedAtIso: "2026-12-11T00:00:00.000Z",
      archivedAtIso: "2026-12-11T00:00:00.000Z",
      supersededByTaskId: null,
      adjustedTaskId: null,
      auditRevision: 4,
    });
    expect(complete.success).toBe(true);

    const defer = centralTaskClosureRecordSchema.safeParse({
      closureIdentifier: "closure-2",
      taskId: "T-2",
      sequenceRevision: 3,
      closureMode: "defer",
      summary: "条件不足",
      publisherReplyIdentifier: "reply-2",
      closedAtIso: "2026-12-11T00:00:00.000Z",
      archivedAtIso: null,
      supersededByTaskId: null,
      adjustedTaskId: null,
      auditRevision: 4,
    });
    expect(defer.success).toBe(true);

    const adjustWithoutTarget = centralTaskClosureRecordSchema.safeParse({
      closureIdentifier: "closure-3",
      taskId: "T-3",
      sequenceRevision: 3,
      closureMode: "adjust",
      summary: "微调",
      publisherReplyIdentifier: "reply-3",
      closedAtIso: "2026-12-11T00:00:00.000Z",
      archivedAtIso: "2026-12-11T00:00:00.000Z",
      supersededByTaskId: null,
      adjustedTaskId: null,
      auditRevision: 4,
    });
    expect(adjustWithoutTarget.success).toBe(false);
  });

  it("④ 发布者答复 outbox 字段", () => {
    const parsed = publisherReplySchema.parse(reply());
    expect(parsed.outboxState).toBe("pending");
    expect(parsed.publisherRecipientId).toBe("agent:publisher");
  });

  it("⑤ 重试时间：配额默认 5 小时、限流/瞬时退避、致命不自动", () => {
    const quota = computeRetryTiming({
      retryClass: "provider-quota",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    expect(quota.nextAttemptAtIso).toBe("2026-12-11T05:00:00.000Z");
    expect(quota.isAutomatic).toBe(true);

    const rate = computeRetryTiming({
      retryClass: "provider-rate-limit",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    expect(rate.nextAttemptAtIso).toBe("2026-12-11T00:00:30.000Z");

    const transient = computeRetryTiming({
      retryClass: "provider-transient",
      attemptCount: 3,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    expect(transient.nextAttemptAtIso).toBe("2026-12-11T00:00:04.000Z");

    const fatal = computeRetryTiming({
      retryClass: "provider-fatal",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    expect(fatal.nextAttemptAtIso).toBeNull();
    expect(fatal.isAutomatic).toBe(false);

    const network = computeRetryTiming({
      retryClass: "transport-unavailable",
      attemptCount: 1,
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    expect(network.nextAttemptAtIso).toBeNull();
    expect(network.requiresExternalEvent).toBe(true);
  });

  it("⑥ 错误分类只使用稳定状态/错误码", () => {
    expect(classifyRetryFailure({ httpStatus: 429 })).toBe("provider-rate-limit");
    expect(classifyRetryFailure({ httpStatus: 503 })).toBe("provider-transient");
    expect(classifyRetryFailure({ httpStatus: 401 })).toBe("provider-fatal");
    expect(classifyRetryFailure({ errorCode: "ECONNRESET" })).toBe("transport-unavailable");
    expect(classifyRetryFailure({ errorCode: "provider-config-missing" })).toBe(
      "configuration-missing",
    );
    expect(classifyRetryFailure({ errorCode: "insufficient-balance" })).toBe(
      "provider-quota",
    );
    expect(classifyRetryFailure({ errorCode: "unknown-side-effect" })).toBe(
      "non-idempotent-unknown",
    );
  });

  it("⑦ 中心任务上下文：邻居只读、二次进入强制闭合", () => {
    const valid = centerTaskContextSchema.safeParse({
      taskSequenceRevision: 4,
      centerTask: { taskId: "T-1", title: "中心任务", status: "active" },
      neighborTasks: [
        {
          taskId: "T-2",
          title: "后继任务",
          status: "pending",
          relation: "successor",
          publisherId: "agent:publisher",
        },
      ],
      allowedMutationTaskIds: ["T-1"],
      centerEntryCount: 2,
      closureRequiredOnReentry: true,
    });
    expect(valid.success).toBe(true);

    const missingReentryFlag = centerTaskContextSchema.safeParse({
      taskSequenceRevision: 4,
      centerTask: { taskId: "T-1", title: "中心任务", status: "active" },
      neighborTasks: [],
      allowedMutationTaskIds: ["T-1"],
      centerEntryCount: 2,
      closureRequiredOnReentry: false,
    });
    expect(missingReentryFlag.success).toBe(false);

    const wantsNeighborWrite = centerTaskContextSchema.safeParse({
      taskSequenceRevision: 4,
      centerTask: { taskId: "T-1", title: "中心任务", status: "active" },
      neighborTasks: [
        {
          taskId: "T-2",
          title: "后继任务",
          status: "pending",
          relation: "successor",
          publisherId: "agent:publisher",
        },
      ],
      allowedMutationTaskIds: ["T-1", "T-2"],
      centerEntryCount: 1,
      closureRequiredOnReentry: false,
    });
    expect(wantsNeighborWrite.success).toBe(false);
  });
});
