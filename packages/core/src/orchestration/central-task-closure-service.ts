/**
 * ADR-0209（C3）：发布者答复与闭合工具的应用服务。
 *
 * 约束：
 * - 模型先登记答复，再闭合；闭合必须引用同一任务的答复；
 * - 闭合文档事务同时写任务状态、闭合记录和答复 consumed 标记；
 * - 答复发送状态单独维护，网络失败不回滚闭合。
 */
import { randomUUID } from "node:crypto";

import { DomainError } from "../core/errors.js";
import {
  closeCentralTaskInputSchema,
  type CentralTaskClosureRecord,
  type CloseCentralTaskInput,
  type PublisherReply,
} from "./central-task-contract.js";
import type {
  CentralTaskStore} from "./central-task-store.js";
import {
  type CentralTaskSequenceDocument,
} from "./central-task-store.js";

export interface CentralTaskClosureServiceOptions {
  readonly store: CentralTaskStore;
  readonly nowIso?: () => string;
  readonly createIdentifier?: () => string;
}

export class CentralTaskClosureService {
  private readonly store: CentralTaskStore;
  private readonly nowIso: () => string;
  private readonly createIdentifier: () => string;

  constructor(options: CentralTaskClosureServiceOptions) {
    this.store = options.store;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
    this.createIdentifier = options.createIdentifier ?? (() => randomUUID());
  }

  async replyToTaskPublisher(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly taskId: string;
    readonly summary: string;
    readonly status: "completed" | "deferred" | "adjusted" | "progress";
    readonly reason?: string;
    /** 二级详略 P3（R6）：装配层对账生成的产出文件引用（非模型自述）。 */
    readonly producedFileReferences?: ReadonlyArray<{
      readonly path: string;
      readonly contentHash: string;
    }>;
  }): Promise<{ readonly document: CentralTaskSequenceDocument; readonly reply: PublisherReply }> {
    const document = await this.store.read(input.ownerAgentInstanceId, input.sequenceId);
    if (document === null) throw new DomainError("task-sequence-not-found", "中心任务序列不存在");
    const task = document.nodes.find((node) => node.taskId === input.taskId);
    if (task === undefined) throw new DomainError("central-task-not-found", "中心任务不存在");
    if (task.status !== "active") {
      throw new DomainError("central-task-not-active", "只能为 active 中心任务登记答复");
    }
    const reply: PublisherReply = {
      replyIdentifier: "reply-" + this.createIdentifier(),
      taskId: task.taskId,
      publisherRecipientId: task.publisherId,
      summary: input.summary,
      status: input.status,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(input.producedFileReferences === undefined
        ? {}
        : { producedFileReferences: [...input.producedFileReferences] }),
      createdAtIso: this.nowIso(),
      outboxState: "pending",
      idempotencyKey:
        "closure-reply/" + input.ownerAgentInstanceId + "/" + input.sequenceId + "/" + task.taskId,
    };
    const updated = await this.store.registerPublisherReply({
      ownerAgentInstanceId: input.ownerAgentInstanceId,
      sequenceId: input.sequenceId,
      expectedRevision: input.expectedRevision,
      reply,
    });
    return { document: updated, reply };
  }

  async closeCentralTask(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly request: CloseCentralTaskInput;
  }): Promise<{
    readonly document: CentralTaskSequenceDocument;
    readonly closure: CentralTaskClosureRecord;
  }> {
    const request = closeCentralTaskInputSchema.parse(input.request);
    const document = await this.store.read(input.ownerAgentInstanceId, input.sequenceId);
    if (document === null) throw new DomainError("task-sequence-not-found", "中心任务序列不存在");
    if (request.closureIdentifier !== undefined) {
      const existing = document.closures.find(
        (closure) => closure.closureIdentifier === request.closureIdentifier,
      );
      if (existing !== undefined) return { document, closure: existing };
    }
    const task = document.nodes.find((node) => node.taskId === request.centerTaskId);
    if (task === undefined) throw new DomainError("central-task-not-found", "中心任务不存在");
    if (task.status !== "active") {
      throw new DomainError("central-task-not-active", "只能闭合 active 中心任务");
    }
    const reply = document.replies.find(
      (candidate) => candidate.replyIdentifier === request.publisherReplyIdentifier,
    );
    if (reply === undefined) {
      throw new DomainError("central-task-invalid-closure", "闭合缺少发布者答复记录");
    }
    if (reply.taskId !== task.taskId || reply.publisherRecipientId !== task.publisherId) {
      throw new DomainError("central-task-invalid-closure", "答复与任务/发布者不匹配");
    }
    const expectedReplyStatus =
      request.closureMode === "complete"
        ? "completed"
        : request.closureMode === "defer"
          ? "deferred"
          : "adjusted";
    if (reply.status !== expectedReplyStatus) {
      throw new DomainError("central-task-invalid-closure", "答复状态与闭合模式不匹配");
    }
    const closureIdentifier =
      request.closureIdentifier ?? "closure-" + this.createIdentifier();
    const adjustedTaskId =
      request.closureMode === "adjust"
        ? "task-adjust-" + this.createIdentifier()
        : null;
    const now = this.nowIso();
    const closure: CentralTaskClosureRecord = {
      closureIdentifier,
      taskId: task.taskId,
      sequenceRevision: document.revision,
      closureMode: request.closureMode,
      summary: request.summary,
      publisherReplyIdentifier: reply.replyIdentifier,
      closedAtIso: now,
      archivedAtIso: request.closureMode === "defer" ? null : now,
      supersededByTaskId: adjustedTaskId,
      adjustedTaskId,
      auditRevision: document.revision + 1,
      // defer 的条件缺口与位置语义随记录持久化（此前校验后丢弃，重新激活时无从查起）。
      blockReason: request.closureMode === "defer" ? (request.blockReason ?? null) : null,
      deferredPosition:
        request.closureMode === "defer" ? (request.deferredPosition ?? null) : null,
    };
    const updated = await this.store.closeCentralTask({
      ownerAgentInstanceId: input.ownerAgentInstanceId,
      sequenceId: input.sequenceId,
      expectedRevision: input.expectedRevision,
      request,
      closure,
      nowIso: now,
    });
    return { document: updated, closure };
  }

  async setReplyOutboxState(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly replyIdentifier: string;
    readonly outboxState: PublisherReply["outboxState"];
  }): Promise<CentralTaskSequenceDocument> {
    return await this.store.setReplyOutboxState(input);
  }
}
