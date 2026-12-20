/**
 * 任务序列管理/状态控制器（T05C / ADR-0013）。
 * - TaskSequenceManageController：发布、插入、状态迁移、取消、打包；
 *   任何删除、覆盖、改序、取消和清理先走存储自动备份；全部变更记录认证来源。
 * - TaskSequenceStatusController：一致 revision 的只读快照、ready set、
 *   阻塞原因、顺序解释与任务包状态；不改变 busy 状态或序列顺序。
 *
 * 权限：模型不得通过填写发布者 ID 获得他人视图/越权改序——actor 身份由
 * harness 注入（调用方传入），本层按注入身份校验，不信任模型输入。
 */
import { randomUUID } from "node:crypto";

import { DomainError } from "../core/errors.js";
import type {
  AgentTaskNode,
  AgentTaskSequenceDocument,
  AgentTaskSequenceSnapshot,
  TaskBundleDispatchEnvelopeRecord,
  TaskSourceKind,
} from "../core/types.js";
import type { AgentTaskSequenceStore } from "./agent-task-sequence-store.js";
import { TaskBundlePlanner } from "./task-bundle-planner.js";
import { TaskPriorityPolicy } from "./task-priority-policy.js";
import { TaskSequencePartialOrder } from "./task-sequence-partial-order.js";
import {
  selectReadyTaskUnits,
  type ReadyTaskGroupSelection,
} from "./ready-task-group-selection.js";
import { assertContextPackValid, type ContextPack } from "./context-pack.js";

export interface ActorIdentity {
  sourceKind: TaskSourceKind;
  actorId: string;
}

export interface PublishTaskSequenceInput {
  ownerAgentInstanceId: string;
  actor: ActorIdentity;
  sequenceId: string;
  firstTask: {
    taskId: string;
    title: string;
    priorityTier: number | null;
    externalReference: string | null;
  };
}

export interface InsertTaskInput {
  ownerAgentInstanceId: string;
  actor: ActorIdentity;
  sequenceId: string;
  expectedRevision: number;
  task: {
    taskId: string;
    title: string;
    priorityTier: number | null;
    externalReference: string | null;
    /** 可选：上游声明的上下文包（装配器据此保持整体性）。 */
    contextPack?: ContextPack;
    /** ALIGN-01-04：提案声明的所需产物标识（不代表已产出）。 */
    requiredArtifactIdentifiers?: string[];
  };
  anchor: {
    predecessorTaskIds: string[];
    successorTaskIds: string[];
  };
}

export interface TransitionTaskStatusInput {
  ownerAgentInstanceId: string;
  actor: ActorIdentity;
  sequenceId: string;
  expectedRevision: number;
  taskId: string;
  nextStatus: AgentTaskNode["status"];
  blockReason: string | null;
}

export interface CreateTaskBundleInput {
  ownerAgentInstanceId: string;
  actor: ActorIdentity;
  sequenceId: string;
  expectedRevision: number;
  taskIds: string[];
  boundAgentInstanceId: string;
  requestedPriorityTier: number | null;
  /** ALIGN-03-02：派发信包（已与上级权限求交；可选）。 */
  dispatchEnvelope?: TaskBundleDispatchEnvelopeRecord;
}

export interface CancelTaskInput {
  ownerAgentInstanceId: string;
  actor: ActorIdentity;
  sequenceId: string;
  expectedRevision: number;
  taskId: string;
  cancelReason: string;
}

export interface TaskSequenceManageControllerOptions {
  /**
   * ALIGN-01-03：序列所有者的**创建者**（同步查表）。
   *
   * 主 Agent 只能管理"由它派生"的次级的序列：创建者匹配才放行；
   * 缺省 ⇒ 维持旧规则（仅用户或所有者本人）。
   */
  readonly resolveCreatorOf?: (ownerAgentInstanceId: string) => string | null;
}

export class TaskSequenceManageController {
  private readonly priorityPolicy = new TaskPriorityPolicy();
  private readonly bundlePlanner = new TaskBundlePlanner();
  /** 创建序号计数器：保证同毫秒内多个任务的稳定排序可重放。 */
  private ordinalCounter = 0;

  constructor(
    private readonly store: AgentTaskSequenceStore,
    private readonly options: TaskSequenceManageControllerOptions = {},
  ) {}

  /** 创建序列并发布首个任务。首任务同样必须带锚点约束不可变：发布即创建。 */
  async publishSequence(
    input: PublishTaskSequenceInput,
  ): Promise<AgentTaskSequenceDocument> {
    this.assertActorAllowedToManage(input.actor, input.ownerAgentInstanceId);
    const existingSequence = await this.store.readSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
    );
    if (existingSequence !== null) {
      throw new DomainError(
        "invalid-task-chain",
        `序列已存在: ${input.sequenceId}`,
      );
    }
    const priorityTier = this.priorityPolicy.resolvePriorityTier({
      sourceKind: input.actor.sourceKind,
      requestedPriorityTier: input.firstTask.priorityTier,
    });
    const document: AgentTaskSequenceDocument = {
      schemaVersion: 1,
      sequenceId: input.sequenceId,
      ownerAgentInstanceId: input.ownerAgentInstanceId,
      revision: 1,
      updatedAtIso: new Date().toISOString(),
      nodes: [
        this.buildNode(input.firstTask.taskId, input.firstTask.title, {
          priorityTier,
          externalReference: input.firstTask.externalReference,
          actor: input.actor,
        }),
      ],
      bundles: [],
      auditEntries: [],
    };
    const initialDocument = await this.store.updateSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
      0,
      (current) => {
        if (current !== null) {
          throw new DomainError(
            "invalid-task-chain",
            `序列已存在: ${input.sequenceId}`,
          );
        }
        return document;
      },
    );
    const appendedDocument = await this.appendAuditEntry(
      input.ownerAgentInstanceId,
      input.sequenceId,
      initialDocument.revision,
      input.actor,
      "publish",
      `发布序列 ${input.sequenceId} 并创建首任务 ${input.firstTask.taskId}`,
    );
    return appendedDocument;
  }

  /**
   * ALIGN-02-01（2026-10-28）：把一条任务登记进目标次级的**版本化偏序集**
   * —— 序列不存在则发布首任务，已存在则按锚点插入。
   *
   * 幂等：同 `taskId` 已在序列里 ⇒ 直接返回现状（不重复插入、不递增 revision）。
   * 并发下"读后发布"可能撞上"序列已存在"，此处**如实失败**（不静默重试掩盖竞态）。
   */
  async publishOrInsertTask(input: {
    ownerAgentInstanceId: string;
    actor: ActorIdentity;
    sequenceId: string;
    task: InsertTaskInput["task"];
    anchor: InsertTaskInput["anchor"];
  }): Promise<{
    document: AgentTaskSequenceDocument;
    taskIdentifier: string;
    isSequenceCreated: boolean;
  }> {
    const existingSequence = await this.store.readSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
    );
    if (existingSequence === null) {
      const document = await this.publishSequence({
        ownerAgentInstanceId: input.ownerAgentInstanceId,
        actor: input.actor,
        sequenceId: input.sequenceId,
        firstTask: {
          taskId: input.task.taskId,
          title: input.task.title,
          priorityTier: input.task.priorityTier,
          externalReference: input.task.externalReference,
        },
      });
      return {
        document,
        taskIdentifier: input.task.taskId,
        isSequenceCreated: true,
      };
    }
    if (existingSequence.nodes.some((node) => node.taskId === input.task.taskId)) {
      return {
        document: existingSequence,
        taskIdentifier: input.task.taskId,
        isSequenceCreated: false,
      };
    }
    const document = await this.insertTask({
      ownerAgentInstanceId: input.ownerAgentInstanceId,
      actor: input.actor,
      sequenceId: input.sequenceId,
      expectedRevision: existingSequence.revision,
      task: input.task,
      anchor: input.anchor,
    });
    return {
      document,
      taskIdentifier: input.task.taskId,
      isSequenceCreated: false,
    };
  }

  /**
   * ALIGN-02-05（2026-10-28）：**原子领取**待执行任务（`pending → running`）。
   *
   * 用序列 revision 做乐观并发：读到的 revision 在写入时已被推进 ⇒ `stale-revision`
   * ⇒ 返回 `false`（**不重试、不抢占**）；状态不是 `pending` ⇒ `false`
   * （已被领走 ⇒ 同一任务不会被派发两次）。
   *
   * 领取不写审计（调用方在派发成功后统一记 `status-change`），
   * 因此这里**不改任务内容**，只做状态迁移与 revision 推进。
   */
  async claimTask(input: {
    ownerAgentInstanceId: string;
    sequenceId: string;
    taskId: string;
  }): Promise<boolean> {
    const current = await this.store.readSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
    );
    if (current === null) {
      return false;
    }
    const node = current.nodes.find((candidate) => candidate.taskId === input.taskId);
    if (node === undefined || node.status !== "pending") {
      return false;
    }
    try {
      await this.store.updateSequence(
        input.ownerAgentInstanceId,
        input.sequenceId,
        current.revision,
        (document) => {
          const sequence = this.requireSequence(document);
          const partialOrder = new TaskSequencePartialOrder(sequence.nodes);
          partialOrder.transitionStatus(input.taskId, "running", ["pending"]);
          return this.withNextRevision(sequence, partialOrder.getNodes());
        },
      );
      return true;
    } catch (error) {
      if (
        error instanceof DomainError &&
        (error.errorCode === "stale-revision" ||
          error.errorCode === "invalid-task-chain")
      ) {
        /** 竞态输家 / 状态已被别人改：如实返回"没领到"，不抛。 */
        return false;
      }
      throw error;
    }
  }

  /**
   * ALIGN-02-05：**释放领取**（`running → pending`）。
   *
   * 派发失败/被拒绝时调用，保证任务回到可执行集合 —— 既不会丢任务，
   * 也不会留下一个"看起来在跑其实没人跑"的假槽位。
   */
  async releaseClaim(input: {
    ownerAgentInstanceId: string;
    sequenceId: string;
    taskId: string;
  }): Promise<boolean> {
    const current = await this.store.readSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
    );
    if (current === null) {
      return false;
    }
    const node = current.nodes.find((candidate) => candidate.taskId === input.taskId);
    if (node === undefined || node.status !== "running") {
      return false;
    }
    try {
      await this.store.updateSequence(
        input.ownerAgentInstanceId,
        input.sequenceId,
        current.revision,
        (document) => {
          const sequence = this.requireSequence(document);
          const partialOrder = new TaskSequencePartialOrder(sequence.nodes);
          partialOrder.transitionStatus(input.taskId, "pending", ["running"]);
          return this.withNextRevision(sequence, partialOrder.getNodes());
        },
      );
      return true;
    } catch (error) {
      if (
        error instanceof DomainError &&
        (error.errorCode === "stale-revision" ||
          error.errorCode === "invalid-task-chain")
      ) {
        return false;
      }
      throw error;
    }
  }

  /** 插入新任务：可指定直接前驱/后继锚点；环与未知锚点被拒绝。 */
  async insertTask(input: InsertTaskInput): Promise<AgentTaskSequenceDocument> {
    if (input.task.contextPack !== undefined) {
      assertContextPackValid(input.task.contextPack);
    }
    this.assertActorAllowedToManage(input.actor, input.ownerAgentInstanceId);
    const priorityTier = this.priorityPolicy.resolvePriorityTier({
      sourceKind: input.actor.sourceKind,
      requestedPriorityTier: input.task.priorityTier,
    });
    const insertedDocument = await this.store.updateSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
      input.expectedRevision,
      (current) => {
        const sequence = this.requireSequence(current);
        const partialOrder = new TaskSequencePartialOrder(sequence.nodes);
        const newNode = this.buildNode(input.task.taskId, input.task.title, {
          priorityTier,
          externalReference: input.task.externalReference,
          actor: input.actor,
          ...(input.task.contextPack === undefined
            ? {}
            : { contextPack: input.task.contextPack }),
          ...(input.task.requiredArtifactIdentifiers === undefined
            ? {}
            : {
                requiredArtifactIdentifiers: [
                  ...input.task.requiredArtifactIdentifiers,
                ],
              }),
        });
        partialOrder.insertNode(newNode, {
          predecessorTaskIds: input.anchor.predecessorTaskIds,
          successorTaskIds: input.anchor.successorTaskIds,
        });
        return this.withNextRevision(sequence, partialOrder.getNodes());
      },
    );
    return this.appendAuditEntry(
      input.ownerAgentInstanceId,
      input.sequenceId,
      insertedDocument.revision,
      input.actor,
      "insert",
      `插入任务 ${input.task.taskId}`,
    );
  }

  /** 状态迁移：pending → running/done/failed/blocked；blocked → pending 等。 */
  async transitionTaskStatus(
    input: TransitionTaskStatusInput,
  ): Promise<AgentTaskSequenceDocument> {
    this.assertActorAllowedToManage(input.actor, input.ownerAgentInstanceId);
    const transitionedDocument = await this.store.updateSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
      input.expectedRevision,
      (current) => {
        const sequence = this.requireSequence(current);
        const partialOrder = new TaskSequencePartialOrder(sequence.nodes);
        const allowedPreviousStatuses =
          input.nextStatus === "pending"
            ? (["running", "blocked", "failed"] as const)
            : /**
               * ALIGN-02-05（2026-11-05）：运行中的任务必须能收口到
               * done/cancelled/blocked/failed —— 此前只允许 pending/blocked，
               * 导致标了 running 的任务永远无法完成。
               */
              (["pending", "blocked", "running"] as const);
        const transitionedNode = partialOrder.transitionStatus(
          input.taskId,
          input.nextStatus,
          [...allowedPreviousStatuses],
          input.blockReason,
        );
        if (input.nextStatus === "blocked") {
          transitionedNode.blockReason = input.blockReason;
        }
        return this.withNextRevision(sequence, partialOrder.getNodes());
      },
    );
    return this.appendAuditEntry(
      input.ownerAgentInstanceId,
      input.sequenceId,
      transitionedDocument.revision,
      input.actor,
      "status-change",
      `任务 ${input.taskId} → ${input.nextStatus}`,
    );
  }

  /** 取消任务：仅发布者（或序列 owner）可取消；记录原因并保留历史。 */
  async cancelTask(input: CancelTaskInput): Promise<AgentTaskSequenceDocument> {
    this.assertActorAllowedToManage(input.actor, input.ownerAgentInstanceId);
    const cancelledDocument = await this.store.updateSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
      input.expectedRevision,
      (current) => {
        const sequence = this.requireSequence(current);
        const partialOrder = new TaskSequencePartialOrder(sequence.nodes);
        const node = partialOrder.getNode(input.taskId);
        if (node === undefined) {
          throw new DomainError(
            "dependency-not-found",
            `任务不存在: ${input.taskId}`,
          );
        }
        if (node.status === "done" || node.status === "cancelled") {
          throw new DomainError(
            "invalid-task-chain",
            `任务 ${input.taskId} 当前状态 ${node.status} 不可取消`,
          );
        }
        const cancelledNode = partialOrder.transitionStatus(
          input.taskId,
          "cancelled",
          ["pending", "running", "blocked", "failed"],
          input.cancelReason,
        );
        if (cancelledNode.status !== "cancelled") {
          throw new DomainError(
            "invalid-task-chain",
            `取消任务 ${input.taskId} 失败`,
          );
        }
        return this.withNextRevision(sequence, partialOrder.getNodes());
      },
    );
    return this.appendAuditEntry(
      input.ownerAgentInstanceId,
      input.sequenceId,
      cancelledDocument.revision,
      input.actor,
      "cancel",
      `取消任务 ${input.taskId}（${input.cancelReason}）`,
    );
  }

  /** 创建任务包：链校验 + 绑定三级 Agent；失败或阻塞节点的后继不得执行。 */
  async createTaskBundle(
    input: CreateTaskBundleInput,
  ): Promise<AgentTaskSequenceDocument> {
    this.assertActorAllowedToManage(input.actor, input.ownerAgentInstanceId);
    const bundledDocument = await this.store.updateSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
      input.expectedRevision,
      (current) => {
        const sequence = this.requireSequence(current);
        const bundleRecord = this.bundlePlanner.createBundle({
          sequence,
          taskIds: input.taskIds,
          boundAgentInstanceId: input.boundAgentInstanceId,
          requestedPriorityTier: input.requestedPriorityTier,
          ...(input.dispatchEnvelope === undefined
            ? {}
            : { dispatchEnvelope: input.dispatchEnvelope }),
        });
        return {
          ...this.withNextRevision(sequence, sequence.nodes),
          bundles: [...sequence.bundles, bundleRecord],
        };
      },
    );
    return this.appendAuditEntry(
      input.ownerAgentInstanceId,
      input.sequenceId,
      bundledDocument.revision,
      input.actor,
      "bundle-create",
      `创建任务包（绑定 ${input.boundAgentInstanceId}，含 ${input.taskIds.length} 个任务）`,
    );
  }

  /** 更新任务包状态（prepared → active → completed/failed）。 */
  async transitionBundleStatus(input: {
    ownerAgentInstanceId: string;
    actor: ActorIdentity;
    sequenceId: string;
    expectedRevision: number;
    bundleId: string;
    nextStatus: "active" | "completed" | "failed";
  }): Promise<AgentTaskSequenceDocument> {
    this.assertActorAllowedToManage(input.actor, input.ownerAgentInstanceId);
    const transitionedDocument = await this.store.updateSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
      input.expectedRevision,
      (current) => {
        const sequence = this.requireSequence(current);
        const bundle = sequence.bundles.find(
          (candidate) => candidate.bundleId === input.bundleId,
        );
        if (bundle === undefined) {
          throw new DomainError(
            "task-bundle-invalid",
            `任务包不存在: ${input.bundleId}`,
          );
        }
        bundle.status = input.nextStatus;
        return this.withNextRevision(sequence, sequence.nodes);
      },
    );
    return this.appendAuditEntry(
      input.ownerAgentInstanceId,
      input.sequenceId,
      transitionedDocument.revision,
      input.actor,
      "bundle-status",
      `任务包 ${input.bundleId} → ${input.nextStatus}`,
    );
  }

  private assertActorAllowedToManage(
    actor: ActorIdentity,
    ownerAgentInstanceId: string,
  ): void {
    if (actor.sourceKind === "user") {
      return;
    }
    if (actor.actorId !== ownerAgentInstanceId) {
      /**
       * ALIGN-01-03：主 Agent 对自己**派生创建**的次级序列有管理权
       * （创建关系由运行时登记，不经模型声明）。
       */
      const creator =
        this.options.resolveCreatorOf?.(ownerAgentInstanceId) ?? null;
      if (creator !== null && creator === actor.actorId) {
        return;
      }
      throw new DomainError(
        "task-sequence-permission-denied",
        `${actor.sourceKind} ${actor.actorId} 无权管理序列 ${ownerAgentInstanceId}`,
      );
    }
  }

  private buildNode(
    taskId: string,
    title: string,
    options: {
      priorityTier: number;
      externalReference: string | null;
      actor: ActorIdentity;
      contextPack?: ContextPack;
      requiredArtifactIdentifiers?: string[];
    },
  ): AgentTaskNode {
    this.ordinalCounter += 1;
    return {
      taskId,
      title,
      dependsOn: [],
      sourceKind: options.actor.sourceKind,
      publisherId: options.actor.actorId,
      priorityTier: options.priorityTier,
      status: "pending",
      blockReason: null,
      externalReference: options.externalReference,
      ...(options.contextPack === undefined ? {} : { contextPack: options.contextPack }),
      ...(options.requiredArtifactIdentifiers === undefined
        ? {}
        : { requiredArtifactIdentifiers: options.requiredArtifactIdentifiers }),
      sequenceOrdinal: Date.now() * 1000 + this.ordinalCounter,
      createdAtIso: new Date().toISOString(),
    };
  }

  private requireSequence(
    current: AgentTaskSequenceDocument | null,
  ): AgentTaskSequenceDocument {
    if (current === null) {
      throw new DomainError(
        "task-sequence-not-found",
        "序列不存在，请先发布",
      );
    }
    return current;
  }

  private withNextRevision(
    sequence: AgentTaskSequenceDocument,
    nodes: AgentTaskNode[],
  ): AgentTaskSequenceDocument {
    return {
      ...sequence,
      revision: sequence.revision + 1,
      updatedAtIso: new Date().toISOString(),
      nodes,
    };
  }

  private async appendAuditEntry(
    ownerAgentInstanceId: string,
    sequenceId: string,
    expectedRevision: number,
    actor: ActorIdentity,
    mutationKind:
      | "publish"
      | "insert"
      | "reorder"
      | "status-change"
      | "cancel"
      | "bundle-create"
      | "bundle-status",
    summary: string,
  ): Promise<AgentTaskSequenceDocument> {
    return this.store.updateSequence(
      ownerAgentInstanceId,
      sequenceId,
      expectedRevision,
      (current) => {
        const sequence = this.requireSequence(current);
        const auditEntry = {
          auditEntryId: `audit-${randomUUID()}`,
          recordedAtIso: new Date().toISOString(),
          mutationKind,
          actorSourceKind: actor.sourceKind,
          actorId: actor.actorId,
          summary,
        };
        return {
          ...sequence,
          revision: sequence.revision + 1,
          updatedAtIso: new Date().toISOString(),
          auditEntries: [...sequence.auditEntries, auditEntry],
        };
      },
    );
  }
}

export class TaskSequenceStatusController {
  constructor(private readonly store: AgentTaskSequenceStore) {}

  /**
   * 只读快照：返回一致 revision 的调度视图。
   * viewer 必须是序列 owner（Agent 查看自己发布/获授权观察的任务）
   * 或用户（可查看自己发布任务及其派生链）。
   */
  async getSnapshot(input: {
    ownerAgentInstanceId: string;
    sequenceId: string;
    viewer: ActorIdentity;
  }): Promise<AgentTaskSequenceSnapshot> {
    if (
      input.viewer.sourceKind !== "user" &&
      input.viewer.actorId !== input.ownerAgentInstanceId
    ) {
      throw new DomainError(
        "task-sequence-permission-denied",
        `${input.viewer.sourceKind} ${input.viewer.actorId} 无权查看序列 ${input.ownerAgentInstanceId}`,
      );
    }
    const sequence = await this.store.readSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
    );
    if (sequence === null) {
      throw new DomainError(
        "task-sequence-not-found",
        `序列不存在: ${input.sequenceId}`,
      );
    }
    const partialOrder = new TaskSequencePartialOrder(sequence.nodes);
    return {
      sequenceId: sequence.sequenceId,
      ownerAgentInstanceId: sequence.ownerAgentInstanceId,
      revision: sequence.revision,
      nodes: partialOrder.getNodes(),
      readyTaskIds: partialOrder.getReadyTaskIds(),
      bundles: sequence.bundles.map((bundle) => ({ ...bundle })),
      orderExplanations: partialOrder.explainOrder(),
    };
  }

  /**
   * V4-#2（2026-12-20）：sequenceId 缺省 ⇒ 解析**调用方名下真实存在的序列**。
   *
   * 背景：V3-#1 的缺省 `central-<agentId>` 是中央任务存储（CentralTaskStore）
   * 的命名约定，版本化序列库里各 Agent 的实际序列名并不遵循它——
   * 持久 Worker 的工作序列叫 `task-sequence`、次级 Agent 的用户任务序列叫
   * `sequence-<agentId>` ⇒ 缺省查询恒报「序列不存在」（V4 实测
   * `central-worker:mission-...:persistent:1` 断点）。
   *
   * 解析规则（确定性、可解释）：名下恰好一个序列 ⇒ 用之；多个 ⇒ 优先
   * `task-sequence`（持久 Worker 工作序列），否则取 revision 最高者；
   * 零个 ⇒ 如实报「名下没有任务序列」（区别于「指定序列不存在」）。
   * 读取范围仍限定本人序列，缺省不扩大任何可见面。
   */
  async getDefaultSnapshot(input: {
    ownerAgentInstanceId: string;
    viewer: ActorIdentity;
  }): Promise<AgentTaskSequenceSnapshot> {
    const ownSequences = (await this.store.listAllSequences()).filter(
      (entry) => entry.ownerAgentInstanceId === input.ownerAgentInstanceId,
    );
    let chosen = ownSequences[0];
    if (ownSequences.length > 1) {
      chosen =
        ownSequences.find((entry) => entry.sequence.sequenceId === "task-sequence") ??
        [...ownSequences].sort((a, b) => b.sequence.revision - a.sequence.revision)[0];
    }
    if (chosen === undefined) {
      throw new DomainError(
        "task-sequence-not-found",
        `本 Agent 名下没有任何任务序列（owner: ${input.ownerAgentInstanceId}）`,
      );
    }
    return this.getSnapshot({
      ownerAgentInstanceId: input.ownerAgentInstanceId,
      sequenceId: chosen.sequence.sequenceId,
      viewer: input.viewer,
    });
  }

  /**
   * ALIGN-02-03（2026-10-28）：只读选出"这一轮该派的工作单元"。
   *
   * 与 `getSnapshot` 同一条鉴权口径（用户或序列 owner）；只读，不改 revision。
   * 选择规则见 `ready-task-group-selection.ts`：只从 ready set 取、按有效优先级
   * 排序、任务包整包参与且不拆包。**本方法不派发**——派发接线在 ALIGN-02-05。
   */
  async selectNextTaskGroup(input: {
    ownerAgentInstanceId: string;
    sequenceId: string;
    viewer: ActorIdentity;
    maximumUnitCount: number;
  }): Promise<ReadyTaskGroupSelection> {
    if (
      input.viewer.sourceKind !== "user" &&
      input.viewer.actorId !== input.ownerAgentInstanceId
    ) {
      throw new DomainError(
        "task-sequence-permission-denied",
        `${input.viewer.sourceKind} ${input.viewer.actorId} 无权读取序列 ${input.ownerAgentInstanceId}`,
      );
    }
    const sequence = await this.store.readSequence(
      input.ownerAgentInstanceId,
      input.sequenceId,
    );
    if (sequence === null) {
      throw new DomainError(
        "task-sequence-not-found",
        `序列不存在: ${input.sequenceId}`,
      );
    }
    return selectReadyTaskUnits({
      nodes: sequence.nodes,
      bundles: sequence.bundles,
      maximumUnitCount: input.maximumUnitCount,
    });
  }
}


