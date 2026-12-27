/**
 * MISSION-WRITE-01 切片 3/4（2026-11-28）：**任务提交编排服务**。
 *
 * 把 `AstarrayApplicationFacade.submitTask` 的控制流搬到这里：
 * 幂等判定 → 既有任务判定 → ponder/目标 Agent/执行根校验 → 指令窗口准入 →
 * 排队分支 → 提交控制器 → 记录受理 → 结算幂等 claim → 发事件 → 启动监视器。
 *
 * 边界：
 * - 状态（任务表、幂等账本、指令窗口、监视器）仍由门面持有，经**端口**注入；
 * - 错误构造由端口注入（保持 `PublicApplicationError` 的错误码/文案逐字不变，且避免循环依赖）；
 * - 纯判定复用 `mission-task-registry.ts`（切片 1/2 已抽出）。
 */
import {
  computeTaskSubmissionInputHash,
  evaluateExistingTaskForSubmission,
  evaluateIdempotentSubmission,
  type MissionTaskIdempotencyEntry,
} from "./mission-task-registry.js";
import type { MissionOrigin } from "./mission-manager.js";
import type { InstructionWindowQueuedSubmission } from "./instruction-window-dispatch-service.js";

export type MissionSubmissionTaskStatus =
  | "accepted"
  | "queued"
  | "running"
  | "blocked"
  | "done"
  | "failed"
  | "cancelled";

export interface MissionTaskRecordData {
  sessionId: string;
  missionIdentifier: string | null;
  status: MissionSubmissionTaskStatus;
  summaryPreview: string | null;
  revision: number;
  instructionLink: { instructionIdentifier: string; instructionRevision: number } | null;
  queuedPrompt: string | null;
  queuedSubmission?: InstructionWindowQueuedSubmission;
}

export interface MissionSubmissionResultData {
  taskIdentifier: string;
  status: MissionSubmissionTaskStatus;
  missionIdentifier: string | null;
  summaryPreview: string | null;
}

export interface MissionSubmissionInputData {
  sessionId: string;
  taskIdentifier: string;
  prompt: string;
  idempotencyKey?: string;
  projectIdentifier?: string;
  conversationIdentifier?: string;
  workspaceRootPath?: string;
  targetAgentInstanceIdentifier?: string;
  /** 2026-12-02：GUI 已知的 Agent 身份（用于对话提示词；缺省由核心按 id 推导）。 */
  targetAgentDisplayName?: string;
  targetAgentHierarchyLevel?: number;
  targetAgentParentIdentifier?: string | null;
  /**
   * 2026-12-14（P1 工具授权接线）：上级授予目标 Agent 的工具白名单。
   * 仅在指定了目标 Agent 时生效；缺省保持旧行为（不收窄）。
   */
  allowedToolNames?: ReadonlyArray<string>;
  /** 2026-12-15（P4）：上级自分配的思考强度（quick/standard/deep；缺省 standard）。 */
  thinkingIntensity?: "quick" | "standard" | "deep";
  goalIdentifier?: string;
  /**
   * COMM-ENVELOPE P0（2026-12-17）：mission 真实来源（事实身份）。
   * 主 Agent 决策 JSON 委派（dispatchMainAgentGroups）必须显式传
   * `agent-delegation`；真实用户通道缺省（控制器按 user 落盘）。
   */
  origin?: MissionOrigin;
  /**
   * 2026-12-21（V6 验收 P0-2）：委派链路指定的**责任次级**（真实持久 L2）。
   * 给出时 mission 登记该个体为责任次级，不再生成 `secondary:mission-*`
   * 虚拟身份；缺省保持旧行为。
   */
  responsibleSecondaryAgentInstanceId?: string;
  /**
   * 2026-12-21（V6 验收 P0-3）：次级规划时为三级执行者划定的**分配文件清单**
   * （项目相对路径）。随中心任务种子落盘，readFile/writeFile 边界门禁据此
   * fail-closed；缺省 ⇒ 未声明（不收紧）。
   */
  assignedFileList?: ReadonlyArray<string>;
  /** 允许写入的项目相对目录（随中心任务种子落盘；缺省不写入）。 */
  executionPath?: string;
  /**
   * 控制面内部闭环提交（如委派任务的验收回合）：跳过指令窗口准入排队直接受理，
   * 保证同步拿到 mission id 建立关系链接。缺省 false/不传 ⇒ 窗口准入行为完全不变。
   */
  controlPlane?: boolean;
  /** 控制器构建 Worker 工具面时最终剔除的工具名（如验收回合剔除 taskSequenceStatus）。 */
  excludeToolNames?: ReadonlyArray<string>;
  /** 排队兜底用的待绑定 rollup 链接意图：任务标识补位建成 mission 后挂到指定待命任务。 */
  rollupLinkIntent?: { readonly waitingMissionIdentifier: string; readonly reviewRound: number };
}

export type MissionInstructionAdmission =
  | { readonly kind: "queued"; readonly link: { instructionIdentifier: string; instructionRevision: number } }
  | { readonly kind: "windowed"; readonly link: { instructionIdentifier: string; instructionRevision: number } }
  | { readonly kind: "unwindowed" };

/** 提交编排所需的全部外部能力（由门面提供）。 */
export interface MissionSubmissionServicePorts {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  /** 无感更新 quiesce / 未激活门禁（可选）：在幂等 claim 与指令窗口落盘前拦截新提交。 */
  readonly assertSubmissionAllowed?: () => void;
  findIdempotencyEntry(ledgerKey: string): MissionTaskIdempotencyEntry | undefined;
  findTaskRecord(taskIdentifier: string): MissionTaskRecordData | undefined;
  currentMode(): "ponder" | "assist" | "devolve";
  validateTargetAgentInstance(agentInstanceIdentifier: string): Promise<void>;
  validateWorkspaceRootPath(workspaceRootPath: string): Promise<void>;
  admitInstruction(input: MissionSubmissionInputData): Promise<MissionInstructionAdmission>;
  linkInstructionMission(
    instructionIdentifier: string,
    missionIdentifier: string,
  ): Promise<void>;
  submitPromptToController(input: {
    prompt: string;
    sessionId: string;
    projectIdentifier?: string;
    conversationIdentifier?: string;
    workspaceRootPath?: string;
    targetAgentInstanceIdentifier?: string;
    targetAgentDisplayName?: string;
    targetAgentHierarchyLevel?: number;
    targetAgentParentIdentifier?: string | null;
    allowedToolNames?: ReadonlyArray<string>;
    thinkingIntensity?: "quick" | "standard" | "deep";
    goalIdentifier?: string;
    /** COMM-ENVELOPE P0：来源透传（缺省由控制器按 user 落盘）。 */
    origin?: MissionOrigin;
    /** 2026-12-21（V6 P0-2）：真实责任次级（持久 L2）；缺省生成虚拟身份。 */
    responsibleSecondaryAgentInstanceId?: string;
    /** 2026-12-21（V6 P0-3）：三级执行者的分配文件清单（项目相对路径）。 */
    assignedFileList?: ReadonlyArray<string>;
    executionPath?: string;
    excludeToolNames?: ReadonlyArray<string>;
    rollupLinkIntent?: { readonly waitingMissionIdentifier: string; readonly reviewRound: number };
  }): Promise<string>;
  /** 把排队任务的待绑定 rollup 链接意图落盘（跨进程重启不丢；补位建成 mission 后清除）。 */
  persistRollupLinkIntent?(
    taskIdentifier: string,
    intent: { readonly waitingMissionIdentifier: string; readonly reviewRound: number },
  ): Promise<void>;
  registerTaskRecord(taskIdentifier: string, record: MissionTaskRecordData): void;
  markTaskQueued(taskIdentifier: string): void;
  claimIdempotency(
    ledgerKey: string,
    entry: MissionTaskIdempotencyEntry,
  ): Promise<void>;
  settleIdempotencyClaim(ledgerKey: string, missionIdentifier: string): Promise<void>;
  emitTaskStatus(input: {
    taskIdentifier: string;
    status: MissionSubmissionTaskStatus;
    revision: number;
  }): void;
  startTaskMonitor(taskIdentifier: string): void;
  toTaskResult(taskIdentifier: string, record: MissionTaskRecordData): MissionSubmissionResultData;
  createPublicError(errorCode: string, message: string): Error;
  nowIso(): string;
  /** 取消路径端口（切片 4b）：任务查找、终态判定、监视器、队列、控制器取消、槽位释放。 */
  requireTask(taskIdentifier: string, sessionId: string): MissionTaskRecordData;
  isTerminalStatus(status: MissionSubmissionTaskStatus): boolean;
  stopTaskMonitor(taskIdentifier: string): void;
  removeQueuedTask(taskIdentifier: string): boolean;
  cancelMission(missionIdentifier: string): Promise<void>;
  emitTaskFinished(input: {
    taskIdentifier: string;
    status: MissionSubmissionTaskStatus;
    revision: number;
  }): void;
  releaseInstructionSlot(
    record: MissionTaskRecordData,
    terminalStatus: MissionSubmissionTaskStatus,
  ): Promise<void>;
}

export class MissionSubmissionService {
  constructor(private readonly ports: MissionSubmissionServicePorts) {}

  async submitTask(input: MissionSubmissionInputData): Promise<MissionSubmissionResultData> {
    const ports = this.ports;
    ports.assertOpen();
    ports.assertSubmissionAllowed?.();
    ports.requireSession(input.sessionId);

    /** 幂等 claim（在任何 await 之前判定；与门面原实现同一顺序）。 */
    const submissionInputHash = computeTaskSubmissionInputHash({
      prompt: input.prompt,
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.workspaceRootPath === undefined
        ? {}
        : { workspaceRootPath: input.workspaceRootPath }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
    });
    const idempotencyOutcome = evaluateIdempotentSubmission({
      sessionId: input.sessionId,
      ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
      inputHash: submissionInputHash,
      findEntry: (key) => ports.findIdempotencyEntry(key),
      hasTaskRecord: (taskIdentifier) => ports.findTaskRecord(taskIdentifier) !== undefined,
    });
    if (idempotencyOutcome.kind === "conflict") {
      throw ports.createPublicError(
        "idempotency-key-conflict",
        "同一 idempotencyKey 绑定了不同参数，拒绝复用: " + String(input.idempotencyKey),
      );
    }
    if (idempotencyOutcome.kind === "claim-pending") {
      throw ports.createPublicError(
        "idempotency-claim-pending",
        "同一 idempotencyKey 的提交仍在进行中，未重复执行: " + String(input.idempotencyKey),
      );
    }
    if (idempotencyOutcome.kind === "reuse-settled") {
      const settledEntry = idempotencyOutcome.entry;
      const settledRecord = ports.findTaskRecord(settledEntry.taskIdentifier);
      if (settledRecord !== undefined) {
        return ports.toTaskResult(settledEntry.taskIdentifier, settledRecord);
      }
      return {
        taskIdentifier: settledEntry.taskIdentifier,
        missionIdentifier: settledEntry.missionIdentifier,
        status: "accepted",
        summaryPreview: null,
      };
    }
    if (idempotencyOutcome.kind === "claim" && input.idempotencyKey !== undefined) {
      await ports.claimIdempotency(idempotencyOutcome.ledgerKey, {
        sessionIdentifier: input.sessionId,
        idempotencyKey: input.idempotencyKey,
        inputHash: submissionInputHash,
        taskIdentifier: input.taskIdentifier,
        missionIdentifier: null,
        claimedAtIso: ports.nowIso(),
        settledAtIso: null,
      });
    }
    const ledgerKey =
      input.idempotencyKey === undefined
        ? null
        : input.sessionId + "|" + input.idempotencyKey;

    /** 既有任务判定（同会话复用 / 跨会话拒绝）。 */
    const existingRecord = ports.findTaskRecord(input.taskIdentifier);
    const existingOutcome = evaluateExistingTaskForSubmission({
      requestedSessionId: input.sessionId,
      ...(existingRecord === undefined
        ? {}
        : { existingTaskSessionId: existingRecord.sessionId }),
    });
    if (existingOutcome.kind === "session-mismatch") {
      throw ports.createPublicError(
        "session-mismatch",
        "任务不属于该会话: " + input.taskIdentifier,
      );
    }
    if (existingOutcome.kind === "reuse" && existingRecord !== undefined) {
      return ports.toTaskResult(input.taskIdentifier, existingRecord);
    }

    if (ports.currentMode() === "ponder") {
      throw ports.createPublicError(
        "invalid-mode-transition",
        "Ponder 模式为本地只读问答，不产生 mission；请使用 handleUserMessage 获取直接回答",
      );
    }
    if (input.targetAgentInstanceIdentifier !== undefined) {
      await ports.validateTargetAgentInstance(input.targetAgentInstanceIdentifier);
    }
    if (input.workspaceRootPath !== undefined) {
      await ports.validateWorkspaceRootPath(input.workspaceRootPath);
    }

    const admission: MissionInstructionAdmission =
      input.controlPlane === true
        ? { kind: "unwindowed" }
        : await ports.admitInstruction(input);
    if (admission.kind === "queued") {
      // 排队只存 prompt 会在补位时丢全部上下文；同步保存提交快照（undefined 字段不写入）。
      const queuedSubmission: InstructionWindowQueuedSubmission = {
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
        ...(input.origin === undefined ? {} : { origin: input.origin }),
        ...(input.responsibleSecondaryAgentInstanceId === undefined
          ? {}
          : { responsibleSecondaryAgentInstanceId: input.responsibleSecondaryAgentInstanceId }),
        ...(input.assignedFileList === undefined
          ? {}
          : { assignedFileList: input.assignedFileList }),
        ...(input.executionPath === undefined
          ? {}
          : { executionPath: input.executionPath }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
        ...(input.targetAgentDisplayName === undefined
          ? {}
          : { targetAgentDisplayName: input.targetAgentDisplayName }),
        ...(input.targetAgentHierarchyLevel === undefined
          ? {}
          : { targetAgentHierarchyLevel: input.targetAgentHierarchyLevel }),
        ...(input.targetAgentParentIdentifier === undefined
          ? {}
          : { targetAgentParentIdentifier: input.targetAgentParentIdentifier }),
        ...(input.allowedToolNames === undefined
          ? {}
          : { allowedToolNames: input.allowedToolNames }),
        ...(input.thinkingIntensity === undefined
          ? {}
          : { thinkingIntensity: input.thinkingIntensity }),
        ...(input.goalIdentifier === undefined
          ? {}
          : { goalIdentifier: input.goalIdentifier }),
        ...(input.excludeToolNames === undefined
          ? {}
          : { excludeToolNames: input.excludeToolNames }),
        ...(input.rollupLinkIntent === undefined
          ? {}
          : { rollupLinkIntent: input.rollupLinkIntent }),
      };
      const queuedRecord: MissionTaskRecordData = {
        sessionId: input.sessionId,
        missionIdentifier: null,
        status: "queued",
        summaryPreview: null,
        revision: 0,
        instructionLink: admission.link,
        queuedPrompt: input.prompt,
        queuedSubmission,
      };
      ports.registerTaskRecord(input.taskIdentifier, queuedRecord);
      if (input.rollupLinkIntent !== undefined && ports.persistRollupLinkIntent !== undefined) {
        await ports.persistRollupLinkIntent(input.taskIdentifier, input.rollupLinkIntent).catch(() => undefined);
      }
      ports.markTaskQueued(input.taskIdentifier);
      ports.emitTaskStatus({
        taskIdentifier: input.taskIdentifier,
        status: "queued",
        revision: 0,
      });
      return ports.toTaskResult(input.taskIdentifier, queuedRecord);
    }

    const instructionLink = admission.kind === "windowed" ? admission.link : null;
    const missionIdentifier = await ports.submitPromptToController({
      prompt: input.prompt,
      sessionId: input.sessionId,
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.workspaceRootPath === undefined
        ? {}
        : { workspaceRootPath: input.workspaceRootPath }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
      ...(input.targetAgentDisplayName === undefined
        ? {}
        : { targetAgentDisplayName: input.targetAgentDisplayName }),
      ...(input.targetAgentHierarchyLevel === undefined
        ? {}
        : { targetAgentHierarchyLevel: input.targetAgentHierarchyLevel }),
      ...(input.targetAgentParentIdentifier === undefined
        ? {}
        : { targetAgentParentIdentifier: input.targetAgentParentIdentifier }),
      ...(input.allowedToolNames === undefined
        ? {}
        : { allowedToolNames: input.allowedToolNames }),
      ...(input.thinkingIntensity === undefined
        ? {}
        : { thinkingIntensity: input.thinkingIntensity }),
      ...(input.goalIdentifier === undefined ? {} : { goalIdentifier: input.goalIdentifier }),
      /** COMM-ENVELOPE P0：来源透传（委派路径显式 agent-delegation）。 */
      ...(input.origin === undefined ? {} : { origin: input.origin }),
      ...(input.responsibleSecondaryAgentInstanceId === undefined
        ? {}
        : {
            responsibleSecondaryAgentInstanceId:
              input.responsibleSecondaryAgentInstanceId,
          }),
      ...(input.assignedFileList === undefined
        ? {}
        : { assignedFileList: input.assignedFileList }),
      ...(input.executionPath === undefined
        ? {}
        : { executionPath: input.executionPath }),
      ...(input.excludeToolNames === undefined
        ? {}
        : { excludeToolNames: input.excludeToolNames }),
      ...(input.rollupLinkIntent === undefined
        ? {}
        : { rollupLinkIntent: input.rollupLinkIntent }),
    });
    ports.assertOpen();
    if (instructionLink !== null) {
      await ports
        .linkInstructionMission(instructionLink.instructionIdentifier, missionIdentifier)
        .catch(() => undefined);
    }
    const acceptedRecord: MissionTaskRecordData = {
      sessionId: input.sessionId,
      missionIdentifier,
      status: "accepted",
      summaryPreview: null,
      revision: 0,
      instructionLink,
      queuedPrompt: null,
    };
    ports.registerTaskRecord(input.taskIdentifier, acceptedRecord);
    if (ledgerKey !== null) {
      await ports.settleIdempotencyClaim(ledgerKey, missionIdentifier);
    }
    ports.emitTaskStatus({
      taskIdentifier: input.taskIdentifier,
      status: "accepted",
      revision: acceptedRecord.revision,
    });
    ports.startTaskMonitor(input.taskIdentifier);
    return ports.toTaskResult(input.taskIdentifier, acceptedRecord);
  }
  /**
   * 取消任务：终态短路 → 停监视器 → 出队（清 queuedPrompt）→ 取消 mission →
   * 标终态 → 发 task-finished → 释放指令槽位并补一条。
   *
   * 语义与门面原实现逐字一致；状态与副作用全部经端口注入。
   */
  async cancelTask(input: { sessionId: string; taskIdentifier: string }): Promise<void> {
    const ports = this.ports;
    ports.assertOpen();
    ports.requireSession(input.sessionId);
    const record = ports.requireTask(input.taskIdentifier, input.sessionId);
    if (ports.isTerminalStatus(record.status)) {
      return;
    }
    ports.stopTaskMonitor(input.taskIdentifier);
    if (ports.removeQueuedTask(input.taskIdentifier)) {
      record.queuedPrompt = null;
    }
    if (record.missionIdentifier !== null) {
      await ports.cancelMission(record.missionIdentifier);
    }
    record.status = "cancelled";
    ports.emitTaskFinished({
      taskIdentifier: input.taskIdentifier,
      status: "cancelled",
      revision: record.revision,
    });
    await ports.releaseInstructionSlot(record, "cancelled");
  }

}

