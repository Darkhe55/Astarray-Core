/**
 * ADR-0209（C2）：中心任务序列的持久化原语。
 *
 * 位置：<state>/central-tasks/<owner>/<sequence>/state.json
 * 与旧任务序列分开，先冻结中心任务/归档/关闭记录，后续再桥接旧投影。
 * 本模块不调用模型、不执行工具；写操作全部 expectedRevision + 互斥。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { randomUUID } from "node:crypto";

import { DomainError } from "../core/errors.js";
import { AsyncMutex } from "../infra/async-mutex.js";
import {
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";
import {
  centralTaskClosureRecordSchema,
  centralTaskStatusSchema,
  closeCentralTaskInputSchema,
  publisherReplySchema,
  retryStateSchema,
  computeRetryTiming,
  type CentralTaskClosureRecord,
  type CentralTaskStatus,
  type CloseCentralTaskInput,
  type DeferredPosition,
  type PublisherReply,
  type RetryClass,
  type RetryState,
} from "./central-task-contract.js";

export const CENTRAL_TASK_SCHEMA_VERSION = 1;

/**
 * 顺延任务被"完成事件"自动重新激活的次数上限（2026-12-12 用户决策）。
 *
 * 达到上限后任务保持 deferred，只能由发布者/用户经 `reactivateDeferredTask`
 * 显式激活——防止"完成 → 重置 → 条件仍不足 → 再顺延"的乒乓活锁。
 * 注意上限**不**阻止 defer 本身：未闭合不得抽取下一任务（ADR-0209 §3.6），
 * 拒绝闭合会构造出"不能完成也不能顺延"的死锁。
 */
export const CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT = 3;

export interface CentralTaskNode {
  readonly taskId: string;
  readonly title: string;
  readonly content: string;
  readonly publisherId: string;
  readonly priorityTier: number;
  readonly status: CentralTaskStatus;
  readonly dependsOn: ReadonlyArray<string>;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly centerEntryCount: number;
  readonly lastCenterEntryAtIso: string | null;
  readonly externalReference?: string | null;
  /**
   * 二级详略 P2（R4 扩界链路）：任务分配文件清单（项目相对路径）。
   * 仅 adjust 替代任务可携带；缺失 ⇒ 未声明（读取边界不收紧）。
   */
  readonly assignedFileList?: ReadonlyArray<string>;
  /**
   * 读门禁依据的允许读取文件/目录清单（L3+ readFile/listDirectory 据此 fail-closed）。
   * 向后兼容：节点未写本字段而只有旧 `assignedFileList` 时，读取侧把 `assignedFileList` 视为可读清单；
   * 写侧边界仍由 `executionPath` 与可写侧门禁决定，不读本字段。
   */
  readonly readableFileList?: ReadonlyArray<string>;
  /** 本任务允许写入的项目相对目录（可选；与 assignedFileList 一样随种子落盘）。 */
  readonly executionPath?: string;
  readonly retryState?: RetryState;
  /** 顺延次数（defer 闭合时 +1；缺省/缺失按 0）。 */
  readonly deferCount?: number;
  /** 最近一次顺延的条件缺口（供重新激活后的上下文二次判断；缺省 ⇒ 未曾顺延或旧文档）。 */
  readonly lastDeferReason?: string | null;
  /** 最近一次顺延时间。 */
  readonly lastDeferredAtIso?: string | null;
  /** 最近一次顺延的位置语义：next=重置后尽快重试；keep=重置后排就绪队尾等待条件。 */
  readonly lastDeferPosition?: DeferredPosition;
  /** 最近一次被重新激活（完成事件重置或发布者激活）的时间；keep 类任务以此排就绪队尾。 */
  readonly lastReactivatedAtIso?: string | null;
}

export interface CentralTaskArchiveRecord {
  readonly archiveIdentifier: string;
  readonly task: CentralTaskNode;
  readonly closure: CentralTaskClosureRecord;
  readonly archivedAtIso: string;
  readonly supersededByTaskId: string | null;
}

export interface CentralTaskSequenceDocument {
  readonly schemaVersion: typeof CENTRAL_TASK_SCHEMA_VERSION;
  readonly revision: number;
  readonly sequenceId: string;
  readonly ownerAgentInstanceId: string;
  readonly nodes: ReadonlyArray<CentralTaskNode>;
  readonly archive: ReadonlyArray<CentralTaskArchiveRecord>;
  readonly closures: ReadonlyArray<CentralTaskClosureRecord>;
  readonly replies: ReadonlyArray<PublisherReply>;
  readonly updatedAtIso: string;
}

/** 顺延任务的只读摘要（only-deferred 结果与状态视图共用；不含正文）。 */
export interface DeferredTaskSummary {
  readonly taskId: string;
  readonly title: string;
  readonly deferCount: number;
  readonly lastDeferReason: string | null;
  /** true ⇒ 自动重置次数已用尽，只能靠发布者/用户显式激活。 */
  readonly autoResetExhausted: boolean;
}

export type ClaimCenterTaskResult =
  | { readonly kind: "claimed"; readonly document: CentralTaskSequenceDocument; readonly taskId: string }
  | { readonly kind: "active-exists"; readonly taskId: string }
  | { readonly kind: "retry-wait-exists"; readonly taskId: string }
  | {
      /**
       * 没有可抽取的 pending 任务、但仍有顺延任务挂着。
       * 调用方应进入空闲/等待事件（ADR-0209 §3.10），不得忙轮询，
       * 也不得把顺延任务自动拉起来——唤醒源只有"另一任务完成"或发布者激活。
       */
      readonly kind: "only-deferred";
      readonly deferredTasks: ReadonlyArray<DeferredTaskSummary>;
    }
  | { readonly kind: "no-ready-task" };

function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}

function assertNode(node: CentralTaskNode): void {
  if (node.taskId.trim() === "") throw new DomainError("invalid-task-chain", "taskId 不能为空");
  if (node.title.trim() === "") throw new DomainError("invalid-task-chain", "title 不能为空");
  if (node.dependsOn.includes(node.taskId)) {
    throw new DomainError("invalid-task-chain", "任务不能依赖自身");
  }
}

function hasCycle(nodes: ReadonlyArray<CentralTaskNode>): boolean {
  const byId = new Map(nodes.map((node) => [node.taskId, node]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (taskId: string): boolean => {
    if (visiting.has(taskId)) return true;
    if (visited.has(taskId)) return false;
    visiting.add(taskId);
    const node = byId.get(taskId);
    if (node !== undefined) {
      for (const dependency of node.dependsOn) {
        if (byId.has(dependency) && visit(dependency)) return true;
      }
    }
    visiting.delete(taskId);
    visited.add(taskId);
    return false;
  };
  return nodes.some((node) => visit(node.taskId));
}

function assertDocument(document: CentralTaskSequenceDocument): void {
  if (document.schemaVersion !== CENTRAL_TASK_SCHEMA_VERSION) {
    throw new DomainError("invalid-task-chain", "不支持的中心任务 schemaVersion");
  }
  if (document.revision < 0 || !Number.isInteger(document.revision)) {
    throw new DomainError("invalid-task-chain", "revision 非法");
  }
  if (document.nodes.some((node) => !centralTaskStatusSchema.safeParse(node.status).success)) {
    throw new DomainError("invalid-task-chain", "中心任务状态非法");
  }
  const taskIds = new Set<string>();
  for (const node of document.nodes) {
    if (taskIds.has(node.taskId)) {
      throw new DomainError("invalid-task-chain", "中心任务 ID 重复：" + node.taskId);
    }
    taskIds.add(node.taskId);
  }
  if (hasCycle(document.nodes)) {
    throw new DomainError("invalid-task-chain", "中心任务 DAG 存在环");
  }
  const replyIds = new Set<string>();
  for (const reply of document.replies) {
    if (replyIds.has(reply.replyIdentifier)) {
      throw new DomainError("invalid-task-chain", "发布者答复 ID 重复：" + reply.replyIdentifier);
    }
    replyIds.add(reply.replyIdentifier);
  }
  const activeNodes = document.nodes.filter((node) => node.status === "active");
  if (activeNodes.length > 1) {
    throw new DomainError("invalid-task-chain", "同一序列只能有一个 active 中心任务");
  }
}

export class CentralTaskStore {
  private readonly rootDirectory: string;
  private readonly locks = new Map<string, AsyncMutex>();

  constructor(input: { readonly stateDirectory: string }) {
    this.rootDirectory = path.join(input.stateDirectory, "central-tasks");
  }

  private directory(owner: string, sequenceId: string): string {
    return path.join(this.rootDirectory, safeSegment(owner), safeSegment(sequenceId));
  }

  private filePath(owner: string, sequenceId: string): string {
    return path.join(this.directory(owner, sequenceId), "state.json");
  }

  private lock(owner: string, sequenceId: string): AsyncMutex {
    const key = owner + "/" + sequenceId;
    let mutex = this.locks.get(key);
    if (mutex === undefined) {
      mutex = new AsyncMutex();
      this.locks.set(key, mutex);
    }
    return mutex;
  }

  async read(
    ownerAgentInstanceId: string,
    sequenceId: string,
  ): Promise<CentralTaskSequenceDocument | null> {
    return await this.lock(ownerAgentInstanceId, sequenceId).runExclusive(() =>
      this.readInternal(ownerAgentInstanceId, sequenceId),
    );
  }

  private async readInternal(
    ownerAgentInstanceId: string,
    sequenceId: string,
  ): Promise<CentralTaskSequenceDocument | null> {
    const result = await readJsonWithBackupRecovery(
      this.filePath(ownerAgentInstanceId, sequenceId),
      this.filePath(ownerAgentInstanceId, sequenceId) + ".bak",
    );
    if (result === null) return null;
    const raw = result.content as CentralTaskSequenceDocument & {
      replies?: PublisherReply[];
    };
    const document: CentralTaskSequenceDocument = {
      ...raw,
      replies: Array.isArray(raw.replies) ? raw.replies : [],
    };
    assertDocument(document);
    return document;
  }

  async createSequence(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly nowIso: string;
  }): Promise<CentralTaskSequenceDocument> {
    return await this.lock(input.ownerAgentInstanceId, input.sequenceId).runExclusive(async () => {
      const existing = await this.readInternal(input.ownerAgentInstanceId, input.sequenceId);
      if (existing !== null) {
        throw new DomainError("invalid-task-chain", "中心任务序列已存在");
      }
      const document: CentralTaskSequenceDocument = {
        schemaVersion: CENTRAL_TASK_SCHEMA_VERSION,
        revision: 0,
        sequenceId: input.sequenceId,
        ownerAgentInstanceId: input.ownerAgentInstanceId,
        nodes: [],
        archive: [],
        closures: [],
        replies: [],
        updatedAtIso: input.nowIso,
      };
      await this.writeInternal(document);
      return document;
    });
  }

  async addTask(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly task: Omit<CentralTaskNode, "status" | "updatedAtIso" | "centerEntryCount" | "lastCenterEntryAtIso"> & {
      readonly status?: CentralTaskStatus;
    };
  }): Promise<CentralTaskSequenceDocument> {
    const node: CentralTaskNode = {
      ...input.task,
      status: input.task.status ?? "pending",
      updatedAtIso: input.task.createdAtIso,
      centerEntryCount: 0,
      lastCenterEntryAtIso: null,
    };
    assertNode(node);
    return await this.update(input, (current) => {
      if (current.nodes.some((candidate) => candidate.taskId === node.taskId)) {
        throw new DomainError("invalid-task-chain", "中心任务已存在：" + node.taskId);
      }
      const known = new Set(current.nodes.map((candidate) => candidate.taskId));
      for (const dependency of node.dependsOn) {
        if (!known.has(dependency)) {
          throw new DomainError("dependency-not-found", "依赖不存在：" + dependency);
        }
      }
      return {
        ...current,
        nodes: [...current.nodes, node],
      };
    });
  }

  /**
   * 为已存在但尚未声明 assignedFileList / executionPath 的节点补登边界（幂等；已声明的不覆盖）。
   * 用途：centralTaskContextProvider 会先播种无清单节点，后续带清单/目录的工具种子在此回填。
   */
  async backfillAssignedFileList(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly taskId: string;
    readonly assignedFileList?: ReadonlyArray<string>;
    readonly readableFileList?: ReadonlyArray<string>;
    readonly executionPath?: string;
  }): Promise<CentralTaskSequenceDocument> {
    const fillFiles =
      input.assignedFileList !== undefined && input.assignedFileList.length > 0;
    const fillReadableFiles =
      input.readableFileList !== undefined;
    const fillExecutionPath =
      input.executionPath !== undefined && input.executionPath.trim() !== "";
    return await this.update(input, (current) => {
      let changed = false;
      const nodes = current.nodes.map((node) => {
        if (node.taskId !== input.taskId) return node;
        const next = { ...node };
        if (node.assignedFileList === undefined && fillFiles) {
          next.assignedFileList = [...input.assignedFileList!];
          changed = true;
        }
        if (node.readableFileList === undefined && fillReadableFiles) {
          next.readableFileList = [...input.readableFileList!];
          changed = true;
        }
        if (node.executionPath === undefined && fillExecutionPath) {
          next.executionPath = input.executionPath!.trim();
          changed = true;
        }
        return next;
      });
      return changed ? { ...current, nodes } : current;
    });
  }

  async claimNextCenterTask(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly nowIso: string;
  }): Promise<ClaimCenterTaskResult> {
    return await this.lock(input.ownerAgentInstanceId, input.sequenceId).runExclusive(async () => {
      const current = await this.readInternal(input.ownerAgentInstanceId, input.sequenceId);
      if (current === null) {
        throw new DomainError("task-sequence-not-found", "中心任务序列不存在");
      }
      if (current.revision !== input.expectedRevision) {
        throw new DomainError(
          "stale-revision",
          `中心任务 revision 不匹配: 现有 ${current.revision}，期望 ${input.expectedRevision}`,
        );
      }
      const active = current.nodes.find((node) => node.status === "active");
      if (active !== undefined) {
        return { kind: "active-exists", taskId: active.taskId };
      }
      const waiting = current.nodes.find((node) => node.status === "retry-wait");
      if (waiting !== undefined) {
        return { kind: "retry-wait-exists", taskId: waiting.taskId };
      }
      const satisfiedIds = new Set(current.archive.map((record) => record.task.taskId));
      /**
       * 就绪排序：优先级层级 → 有效就绪时间。
       * 顺延位置语义在此落地：`keep` 类任务被重新激活后排就绪队尾
       * （用 lastReactivatedAtIso），`next` 类保留原 createdAtIso（同层级最前）。
       */
      const effectiveReadyAtIso = (node: CentralTaskNode): string =>
        node.lastDeferPosition === "keep" &&
        typeof node.lastReactivatedAtIso === "string"
          ? node.lastReactivatedAtIso
          : node.createdAtIso;
      const ready = current.nodes
        .filter(
          (node) =>
            node.status === "pending" &&
            node.dependsOn.every((dependency) => satisfiedIds.has(dependency)),
        )
        .sort((left, right) =>
          left.priorityTier === right.priorityTier
            ? effectiveReadyAtIso(left).localeCompare(effectiveReadyAtIso(right))
            : left.priorityTier - right.priorityTier,
        );
      const selected = ready[0];
      if (selected === undefined) {
        const deferredTasks = current.nodes
          .filter((node) => node.status === "deferred")
          .map((node) => ({
            taskId: node.taskId,
            title: node.title,
            deferCount: node.deferCount ?? 0,
            lastDeferReason: node.lastDeferReason ?? null,
            autoResetExhausted:
              (node.deferCount ?? 0) >= CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT,
          }));
        if (deferredTasks.length > 0) {
          return { kind: "only-deferred", deferredTasks };
        }
        return { kind: "no-ready-task" };
      }
      const claimed: CentralTaskNode = {
        ...selected,
        status: "active",
        updatedAtIso: input.nowIso,
        centerEntryCount: selected.centerEntryCount + 1,
        lastCenterEntryAtIso: input.nowIso,
      };
      const document: CentralTaskSequenceDocument = {
        ...current,
        revision: current.revision + 1,
        nodes: current.nodes.map((node) =>
          node.taskId === selected.taskId ? claimed : node,
        ),
        updatedAtIso: input.nowIso,
      };
      assertDocument(document);
      await this.writeInternal(document);
      return { kind: "claimed", document, taskId: selected.taskId };
    });
  }

  /**
   * C6：可恢复失败进入 retry-wait；任务仍是中心任务，不释放后继。
   * 不可恢复类别直接拒绝，避免把永久错误伪装成自动重试。
   */
  async markRetryWait(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly taskId: string;
    readonly retryClass: RetryClass;
    readonly errorCode: string;
    readonly attemptCount: number;
    readonly nowIso: string;
    readonly retryAfterIso?: string;
  }): Promise<CentralTaskSequenceDocument> {
    const timing = computeRetryTiming({
      retryClass: input.retryClass,
      attemptCount: input.attemptCount,
      nowIso: input.nowIso,
      ...(input.retryAfterIso === undefined ? {} : { retryAfterIso: input.retryAfterIso }),
    });
    if (!timing.isAutomatic) {
      throw new DomainError("central-task-invalid-closure", "不可恢复失败不得进入自动重试");
    }
    const retryState = retryStateSchema.parse({
      executionAttemptIdentifier: "attempt-" + randomUUID(),
      retryClass: input.retryClass,
      attemptCount: input.attemptCount,
      firstFailedAtIso: input.nowIso,
      nextAttemptAtIso: timing.nextAttemptAtIso,
      lastErrorCode: input.errorCode,
      isAutomatic: timing.isAutomatic,
    });
    return await this.update(input, (current) => {
      const node = current.nodes.find((candidate) => candidate.taskId === input.taskId);
      if (node === undefined) throw new DomainError("central-task-not-found", "中心任务不存在");
      if (node.status !== "active") {
        throw new DomainError("central-task-not-active", "只能让 active 中心任务进入重试等待");
      }
      return {
        ...current,
        nodes: current.nodes.map((candidate) =>
          candidate.taskId === input.taskId
            ? {
                ...candidate,
                status: "retry-wait" as const,
                updatedAtIso: input.nowIso,
                retryState,
              }
            : candidate,
        ),
      };
    });
  }

  async resumeRetry(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly taskId: string;
    readonly wakeEvent: "now" | "network-restored" | "configuration-changed";
    readonly nowIso: string;
  }): Promise<{
    readonly document: CentralTaskSequenceDocument;
    readonly resumed: boolean;
    readonly reason: string | null;
  }> {
    return await this.lock(input.ownerAgentInstanceId, input.sequenceId).runExclusive(async () => {
      const current = await this.readInternal(input.ownerAgentInstanceId, input.sequenceId);
      if (current === null) throw new DomainError("task-sequence-not-found", "中心任务序列不存在");
      if (current.revision !== input.expectedRevision) {
        throw new DomainError(
          "stale-revision",
          `中心任务 revision 不匹配: 现有 ${current.revision}，期望 ${input.expectedRevision}`,
        );
      }
      const node = current.nodes.find((candidate) => candidate.taskId === input.taskId);
      if (node === undefined) throw new DomainError("central-task-not-found", "中心任务不存在");
      if (node.status !== "retry-wait" || node.retryState === undefined) {
        return { document: current, resumed: false, reason: "task-not-retry-wait" };
      }
      const retryClass = node.retryState.retryClass;
      if (retryClass === "provider-fatal" || retryClass === "permission" || retryClass === "non-idempotent-unknown") {
        return { document: current, resumed: false, reason: "not-auto-retryable" };
      }
      if (retryClass === "transport-unavailable" && input.wakeEvent !== "network-restored") {
        return { document: current, resumed: false, reason: "waiting-network-restored" };
      }
      if (retryClass === "configuration-missing" && input.wakeEvent !== "configuration-changed") {
        return { document: current, resumed: false, reason: "waiting-configuration" };
      }
      if (
        (retryClass === "provider-quota" ||
          retryClass === "provider-rate-limit" ||
          retryClass === "provider-transient") &&
        node.retryState.nextAttemptAtIso !== null &&
        Date.parse(node.retryState.nextAttemptAtIso) > Date.parse(input.nowIso)
      ) {
        return { document: current, resumed: false, reason: "not-due" };
      }
      const document: CentralTaskSequenceDocument = {
        ...current,
        revision: current.revision + 1,
        nodes: current.nodes.map((candidate) =>
          candidate.taskId === input.taskId
            ? { ...candidate, status: "active" as const, updatedAtIso: input.nowIso }
            : candidate,
        ),
        updatedAtIso: input.nowIso,
      };
      assertDocument(document);
      await this.writeInternal(document);
      return { document, resumed: true, reason: null };
    });
  }

  async registerPublisherReply(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly reply: PublisherReply;
  }): Promise<CentralTaskSequenceDocument> {
    const reply = publisherReplySchema.parse(input.reply);
    return await this.update(input, (current) => {
      const existing = current.replies.find(
        (candidate) => candidate.replyIdentifier === reply.replyIdentifier,
      );
      if (existing !== undefined) {
        if (existing.taskId === reply.taskId) return current;
        throw new DomainError("central-task-invalid-closure", "答复 ID 已绑定其他任务");
      }
      const node = current.nodes.find((candidate) => candidate.taskId === reply.taskId);
      if (node === undefined) {
        throw new DomainError("central-task-not-found", "答复对应的中心任务不存在");
      }
      if (node.status !== "active") {
        throw new DomainError("central-task-not-active", "只能为 active 中心任务登记答复");
      }
      if (node.publisherId !== reply.publisherRecipientId) {
        throw new DomainError("central-task-invalid-closure", "答复收件人不是任务发布者");
      }
      return { ...current, replies: [...current.replies, reply] };
    });
  }

  async closeCentralTask(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly request: CloseCentralTaskInput;
    readonly closure: CentralTaskClosureRecord;
    readonly nowIso: string;
  }): Promise<CentralTaskSequenceDocument> {
    const request = closeCentralTaskInputSchema.parse(input.request);
    const closure = centralTaskClosureRecordSchema.parse(input.closure);
    return await this.lock(input.ownerAgentInstanceId, input.sequenceId).runExclusive(async () => {
      const current = await this.readInternal(input.ownerAgentInstanceId, input.sequenceId);
      if (current === null) throw new DomainError("task-sequence-not-found", "中心任务序列不存在");
      const existingClosure = current.closures.find(
        (candidate) => candidate.closureIdentifier === closure.closureIdentifier,
      );
      if (existingClosure !== undefined) return current;
      if (current.revision !== input.expectedRevision) {
        throw new DomainError(
          "stale-revision",
          `中心任务 revision 不匹配: 现有 ${current.revision}，期望 ${input.expectedRevision}`,
        );
      }
      if (
        request.taskSequenceId !== input.sequenceId ||
        request.ownerAgentInstanceId !== input.ownerAgentInstanceId ||
        request.centerTaskId !== closure.taskId
      ) {
        throw new DomainError("central-task-invalid-closure", "闭合请求与序列/任务不匹配");
      }
      if (closure.sequenceRevision !== current.revision) {
        throw new DomainError("central-task-invalid-closure", "闭合序列 revision 不匹配");
      }
      const node = current.nodes.find((candidate) => candidate.taskId === closure.taskId);
      if (node === undefined) throw new DomainError("central-task-not-found", "中心任务不存在");
      if (node.status !== "active") {
        throw new DomainError("central-task-not-active", "只能闭合 active 中心任务");
      }
      const reply = current.replies.find(
        (candidate) => candidate.replyIdentifier === request.publisherReplyIdentifier,
      );
      if (reply === undefined) {
        throw new DomainError("central-task-invalid-closure", "闭合缺少发布者答复记录");
      }
      if (reply.taskId !== node.taskId || reply.publisherRecipientId !== node.publisherId) {
        throw new DomainError("central-task-invalid-closure", "答复与任务/发布者不匹配");
      }
      if (reply.consumedByClosureIdentifier !== undefined && reply.consumedByClosureIdentifier !== null) {
        throw new DomainError("central-task-invalid-closure", "答复已被其他闭合消费");
      }
      const expectedReplyStatus =
        closure.closureMode === "complete"
          ? "completed"
          : closure.closureMode === "defer"
            ? "deferred"
            : "adjusted";
      if (reply.status !== expectedReplyStatus) {
        throw new DomainError("central-task-invalid-closure", "答复状态与闭合模式不匹配");
      }
      const consumedReply: PublisherReply = {
        ...reply,
        outboxState: "pending",
        consumedByClosureIdentifier: closure.closureIdentifier,
      };
      const next =
        closure.closureMode === "complete"
          ? this.archiveTask(current, node.taskId, closure, input.nowIso)
          : closure.closureMode === "defer"
            ? (() => {
                /**
                 * 记录自洽化：闭合记录必须携带条件缺口与位置语义
                 * （服务层已写入；直接构造闭合记录的调用方由这里从请求回填）。
                 */
                const recordedClosure: CentralTaskClosureRecord = {
                  ...closure,
                  blockReason: closure.blockReason ?? request.blockReason ?? null,
                  deferredPosition:
                    closure.deferredPosition ?? request.deferredPosition ?? null,
                };
                return {
                  ...current,
                  nodes: current.nodes.map((candidate) =>
                    candidate.taskId === node.taskId
                      ? CentralTaskStore.markDeferredNode(
                          candidate,
                          recordedClosure.blockReason ?? null,
                          recordedClosure.deferredPosition ?? null,
                          input.nowIso,
                        )
                      : candidate,
                  ),
                  closures: [...current.closures, recordedClosure],
                };
              })()
            : this.adjustTask(current, node, closure, request, input.nowIso);
      const document: CentralTaskSequenceDocument = {
        ...next,
        revision: current.revision + 1,
        replies: current.replies.map((candidate) =>
          candidate.replyIdentifier === consumedReply.replyIdentifier
            ? consumedReply
            : candidate,
        ),
      };
      assertDocument(document);
      await this.writeInternal(document);
      return document;
    });
  }

  async setReplyOutboxState(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly replyIdentifier: string;
    readonly outboxState: PublisherReply["outboxState"];
  }): Promise<CentralTaskSequenceDocument> {
    return await this.update(input, (current) => {
      const reply = current.replies.find(
        (candidate) => candidate.replyIdentifier === input.replyIdentifier,
      );
      if (reply === undefined) throw new DomainError("central-task-not-found", "答复记录不存在");
      return {
        ...current,
        replies: current.replies.map((candidate) =>
          candidate.replyIdentifier === input.replyIdentifier
            ? { ...candidate, outboxState: input.outboxState }
            : candidate,
        ),
      };
    });
  }

  async closeCompleted(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly taskId: string;
    readonly closure: CentralTaskClosureRecord;
    readonly nowIso: string;
  }): Promise<CentralTaskSequenceDocument> {
    const closure = centralTaskClosureRecordSchema.parse(input.closure);
    if (closure.closureMode !== "complete") {
      throw new DomainError("central-task-invalid-closure", "closeCompleted 只接受 complete");
    }
    return await this.update(input, (current) => {
      if (closure.taskId !== input.taskId || closure.sequenceRevision !== current.revision) {
        throw new DomainError("central-task-invalid-closure", "闭合记录与当前任务/revision 不匹配");
      }
      return this.archiveTask(current, input.taskId, closure, input.nowIso);
    });
  }

  /** defer 两处入口共用的节点打标：计数 +1、记录条件缺口与位置语义。 */
  private static markDeferredNode(
    node: CentralTaskNode,
    blockReason: string | null,
    deferredPosition: DeferredPosition | null,
    nowIso: string,
  ): CentralTaskNode {
    return {
      ...node,
      status: "deferred",
      updatedAtIso: nowIso,
      deferCount: (node.deferCount ?? 0) + 1,
      lastDeferReason: blockReason,
      lastDeferredAtIso: nowIso,
      ...(deferredPosition === null ? {} : { lastDeferPosition: deferredPosition }),
    };
  }

  async closeDeferred(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly taskId: string;
    readonly closure: CentralTaskClosureRecord;
    readonly nowIso: string;
  }): Promise<CentralTaskSequenceDocument> {
    const closure = centralTaskClosureRecordSchema.parse(input.closure);
    if (closure.closureMode !== "defer") {
      throw new DomainError("central-task-invalid-closure", "closeDeferred 只接受 defer");
    }
    return await this.update(input, (current) => {
      const node = current.nodes.find((candidate) => candidate.taskId === input.taskId);
      if (node === undefined) throw new DomainError("central-task-not-found", "中心任务不存在");
      if (node.status !== "active") throw new DomainError("central-task-not-active", "只能闭合 active 中心任务");
      return {
        ...current,
        nodes: current.nodes.map((candidate) =>
          candidate.taskId === input.taskId
            ? CentralTaskStore.markDeferredNode(
                candidate,
                closure.blockReason ?? null,
                closure.deferredPosition ?? null,
                input.nowIso,
              )
            : candidate,
        ),
        closures: [...current.closures, closure],
      };
    });
  }

  /**
   * 发布者控制面：显式重新激活一个 deferred 任务（非模型工具）。
   *
   * 这是自动重置次数用尽（或全顺延无完成事件）时的人工出口；
   * 激活后按该任务 lastDeferPosition 参与就绪排序。
   */
  async reactivateDeferredTask(input: {
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly expectedRevision: number;
    readonly taskId: string;
    readonly nowIso: string;
  }): Promise<CentralTaskSequenceDocument> {
    return await this.update(input, (current) => {
      const node = current.nodes.find((candidate) => candidate.taskId === input.taskId);
      if (node === undefined) throw new DomainError("central-task-not-found", "中心任务不存在");
      if (node.status !== "deferred") {
        throw new DomainError(
          "central-task-not-deferred",
          `只能重新激活 deferred 中心任务（当前 ${node.status}）`,
        );
      }
      return {
        ...current,
        nodes: current.nodes.map((candidate) =>
          candidate.taskId === input.taskId
            ? {
                ...candidate,
                status: "pending" as const,
                lastReactivatedAtIso: input.nowIso,
                updatedAtIso: input.nowIso,
              }
            : candidate,
        ),
      };
    });
  }

  private adjustTask(
    current: CentralTaskSequenceDocument,
    original: CentralTaskNode,
    closure: CentralTaskClosureRecord,
    request: CloseCentralTaskInput,
    nowIso: string,
  ): CentralTaskSequenceDocument {
    const adjusted = request.adjustedTask;
    const replacementTaskId = closure.adjustedTaskId;
    if (adjusted === undefined || replacementTaskId === null) {
      throw new DomainError("central-task-invalid-closure", "adjust 缺少调整后任务或替代标识");
    }
    if (current.nodes.some((node) => node.taskId === replacementTaskId)) {
      throw new DomainError("invalid-task-chain", "调整后任务 ID 已存在");
    }
    const archivedOriginal: CentralTaskNode = {
      ...original,
      status: "adjusted",
      updatedAtIso: nowIso,
    };
    const replacement: CentralTaskNode = {
      taskId: replacementTaskId,
      title: adjusted.title,
      content: adjusted.content,
      publisherId: original.publisherId,
      priorityTier: original.priorityTier,
      status: "pending",
      dependsOn: [original.taskId],
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      centerEntryCount: 0,
      lastCenterEntryAtIso: null,
      externalReference: "adjusted-from:" + original.taskId,
      ...(adjusted.assignedFileList === undefined
        ? {}
        : { assignedFileList: [...adjusted.assignedFileList] }),
      ...((adjusted.readableFileList ?? original.readableFileList) === undefined
        ? {}
        : { readableFileList: [...(adjusted.readableFileList ?? original.readableFileList)!] }),
      /** V18 P0：写范围目录随调整节点继承（显式给新 executionPath 才覆盖），避免非边界调整丢写范围。 */
      ...((adjusted.executionPath ?? original.executionPath) === undefined
        ? {}
        : { executionPath: adjusted.executionPath ?? original.executionPath }),
    };
    const rewired = current.nodes.map((node) => {
      const base =
        node.taskId === original.taskId
          ? archivedOriginal
          : node;
      return {
        ...base,
        dependsOn: base.dependsOn.map((dependency) =>
          dependency === original.taskId ? replacementTaskId : dependency,
        ),
      };
    });
    return {
      ...current,
      nodes: [...rewired, replacement],
      archive: [
        ...current.archive,
        {
          archiveIdentifier: "archive-" + randomUUID(),
          task: archivedOriginal,
          closure,
          archivedAtIso: nowIso,
          supersededByTaskId: replacementTaskId,
        },
      ],
      closures: [...current.closures, closure],
    };
  }

  private archiveTask(
    current: CentralTaskSequenceDocument,
    taskId: string,
    closure: CentralTaskClosureRecord,
    nowIso: string,
  ): CentralTaskSequenceDocument {
    const node = current.nodes.find((candidate) => candidate.taskId === taskId);
    if (node === undefined) throw new DomainError("central-task-not-found", "中心任务不存在");
    if (node.status !== "active") throw new DomainError("central-task-not-active", "只能闭合 active 中心任务");
    const record: CentralTaskArchiveRecord = {
      archiveIdentifier: "archive-" + randomUUID(),
      task: { ...node, status: "completed", updatedAtIso: nowIso },
      closure,
      archivedAtIso: nowIso,
      supersededByTaskId: closure.supersededByTaskId,
    };
    /**
     * 完成事件重置（2026-12-12 用户决策）：一个任务完成 ⇒ 项目状态已被成功改变，
     * 所有顺延任务的条件可能已满足，在同一事务内清掉顺延标记（回到 pending）。
     * 顺延次数达到 CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT 的任务不再自动重置，
     * 留在 deferred 等发布者/用户显式激活（防"重置→再顺延"乒乓活锁）。
     */
    const remainingNodes = current.nodes
      .filter((candidate) => candidate.taskId !== taskId)
      .map((candidate) =>
        candidate.status === "deferred" &&
        (candidate.deferCount ?? 0) < CENTRAL_TASK_DEFER_AUTO_RESET_LIMIT
          ? {
              ...candidate,
              status: "pending" as const,
              lastReactivatedAtIso: nowIso,
              updatedAtIso: nowIso,
            }
          : candidate,
      );
    return {
      ...current,
      nodes: remainingNodes,
      archive: [...current.archive, record],
      closures: [...current.closures, closure],
    };
  }

  private async update(
    input: {
      readonly ownerAgentInstanceId: string;
      readonly sequenceId: string;
      readonly expectedRevision: number;
    },
    updater: (current: CentralTaskSequenceDocument) => CentralTaskSequenceDocument,
  ): Promise<CentralTaskSequenceDocument> {
    return await this.lock(input.ownerAgentInstanceId, input.sequenceId).runExclusive(async () => {
      const current = await this.readInternal(input.ownerAgentInstanceId, input.sequenceId);
      if (current === null) throw new DomainError("task-sequence-not-found", "中心任务序列不存在");
      if (current.revision !== input.expectedRevision) {
        throw new DomainError(
          "stale-revision",
          `中心任务 revision 不匹配: 现有 ${current.revision}，期望 ${input.expectedRevision}`,
        );
      }
      const next = updater(current);
      if (next === current) return current;
      const document: CentralTaskSequenceDocument = {
        ...next,
        revision: current.revision + 1,
        updatedAtIso: new Date().toISOString(),
      };
      assertDocument(document);
      await this.writeInternal(document);
      return document;
    });
  }

  private async writeInternal(document: CentralTaskSequenceDocument): Promise<void> {
    assertDocument(document);
    const directory = this.directory(document.ownerAgentInstanceId, document.sequenceId);
    await fs.mkdir(directory, { recursive: true });
    await writeAtomicJson(path.join(directory, "state.json"), document, {
      beforeCommit: async () => {
        const current = await this.readInternal(document.ownerAgentInstanceId, document.sequenceId);
        if (current !== null && current.revision === document.revision) {
          throw new DomainError("stale-revision", "中心任务 revision 已变化");
        }
      },
    });
  }
}
