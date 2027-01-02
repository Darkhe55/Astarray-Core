/**
 * MainController 低耦合方法体（二）（2026-12-30，从 main-controller.ts 拆出；与 main-controller-methods.ts 同属迁移方法组）。
 *
 * 含：evaluateTargetBoundaryDenialCompletionGate、buildWorkerToolPortWithRecoveryCheckpointing、
 * evaluateSubordinateDispatchMissionGate、applyTaskLedgerWriteBack、extractChildFailureReason、
 * createSessionElevation、registerUserTaskInSequence。宿主类型复用 main-controller-methods.ts 的 MainControllerMethodsHost，
 * 行为逐字保留。
 */

import { runToolLoop } from "../runtime/tool-loop.js";
import { evaluateArtifactPrecondition } from "./artifact-precondition.js";
import { decideIndependentReviewAppointment } from "./independent-review-appointment-decision.js";
import { buildReviewTaskNode, parseReviewArtifactPathsFromDescription, resolveReviewVerdict } from "./independent-review-task.js";
import { MAIN_AGENT_TURN_BUDGET_MILLISECONDS, buildMainAgentTurnProgressRecord } from "./main-agent-turn-budget.js";
import type { MainAgentTurnOutcome } from "./main-agent-turn-budget.js";
import type { TaskGroupInsertionOutcome } from "./task-group-insertion-contract.js";
import { computeInsertionRequestFingerprint, decideTaskGroupInsertion, parseRuntimeTaskInsertionRequest } from "./task-group-insertion-contract.js";
import { createHash, randomUUID } from "node:crypto";

import { DomainError } from "../core/errors.js";
import type { TaskDependencyNode, ToolPort } from "../core/types.js";
import { SUBORDINATE_DISPATCH_GATE_READ_FAILED_REASON, evaluateSubordinateDispatchConsistency } from "./subordinate-dispatch-gate.js";
import { TaskLedgerBridge } from "./task-ledger-bridge.js";
import type { ActorIdentity } from "./task-sequence-controllers.js";
import { promises as fs } from "node:fs";
import { default as path } from "node:path";
import type { MainControllerMethodsHost } from "./main-controller-methods.js";

export async function evaluateTargetBoundaryDenialCompletionGateForController(host: MainControllerMethodsHost, 
    missionId: string,
  ): Promise<{ readonly isAllowed: boolean; readonly deniedCount: number; readonly targets: string[] }> {
    if (host.reviewToWaitingMissionIdentifiers.has(missionId)) {
      return { isAllowed: true, deniedCount: 0, targets: [] };
    }
    const declaredList = host.missionAssignedFileLists.get(missionId) ?? [];
    if (declaredList.length === 0) return { isAllowed: true, deniedCount: 0, targets: [] };
    const workspaceRoot =
      host.missionWorkspaceRootPaths.get(missionId) ?? host.options.artifactWorkspaceRootPath;
    if (workspaceRoot === undefined || workspaceRoot.trim() === "") {
      return { isAllowed: true, deniedCount: 0, targets: [] };
    }
    const rootAbs = path.resolve(workspaceRoot);
    const fileTargets: Array<{ relPosix: string; absPath: string }> = [];
    for (const entry of declaredList) {
      const trimmed = entry.trim();
      if (trimmed === "" || trimmed.endsWith("/") || trimmed.endsWith("\\")) continue;
      const abs = path.resolve(rootAbs, trimmed);
      const rel = path.relative(rootAbs, abs);
      if (rel === "" || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) continue;
      const isFile = await fs
        .stat(abs)
        .then((st) => st.isFile())
        .catch(() => false);
      if (isFile) fileTargets.push({ relPosix: rel.split(path.sep).join("/"), absPath: path.resolve(abs) });
    }
    if (fileTargets.length === 0) return { isAllowed: true, deniedCount: 0, targets: [] };

    const history = await host.options.runHistoryStore?.read(missionId).catch(() => null);
    const events =
      history !== null && history !== undefined && history.kind === "valid"
        ? history.document.segments.flatMap((segment) => segment.events)
        : [];
    const successToolNames = new Set(["readFile", "createProjectFile", "replaceFileContent", "writeFile"]);
    const historyFailureTexts: string[] = [];
    const successPathKeys = new Set<string>();
    for (const event of events) {
      let payload: { toolName?: unknown; outputText?: unknown; argumentsJson?: unknown; failureReason?: unknown } = {};
      try {
        payload = JSON.parse(event.payloadJson) as typeof payload;
      } catch {
        continue;
      }
      if (event.kind === "tool-failure") {
        if (typeof payload.failureReason === "string") historyFailureTexts.push(payload.failureReason);
        continue;
      }
      if (event.kind !== "tool-call" || typeof payload.toolName !== "string" || !successToolNames.has(payload.toolName)) {
        continue;
      }
      const candidates: string[] = [];
      if (typeof payload.argumentsJson === "string") {
        try {
          const parsedArgs = JSON.parse(payload.argumentsJson) as { filePath?: unknown; path?: unknown };
          if (typeof parsedArgs.filePath === "string") candidates.push(parsedArgs.filePath);
          if (typeof parsedArgs.path === "string") candidates.push(parsedArgs.path);
        } catch {
          // 非 JSON 参数时回退 outputText 匹配
        }
      }
      for (const rawCandidate of candidates) {
        const rel = path.relative(rootAbs, path.resolve(rootAbs, rawCandidate)).split(path.sep).join("/");
        successPathKeys.add(rel);
      }
      if (candidates.length === 0 && typeof payload.outputText === "string") {
        for (const target of fileTargets) {
          if (payload.outputText.includes(target.relPosix)) successPathKeys.add(target.relPosix);
        }
      }
    }

    const readViewEvents =
      host.options.readViewEventLedger === null || host.options.readViewEventLedger === undefined
        ? []
        : await host.options.readViewEventLedger.listEvents().catch(() => []);
    const deniedEvents = readViewEvents.filter((e) => e.kind === "boundary-denied");

    const offendingTargets: string[] = [];
    let totalDenied = 0;
    for (const target of fileTargets) {
      if (successPathKeys.has(target.relPosix)) continue;
      const matchingEvents = deniedEvents.filter((e) => {
        const sameMission = e.missionIdentifier !== undefined ? e.missionIdentifier === missionId : true;
        const relFromEvent = path.relative(rootAbs, e.realPath).split(path.sep).join("/");
        return sameMission && (e.realPath === target.absPath || relFromEvent === target.relPosix);
      }).length;
      const historyDeniedCount = historyFailureTexts.filter(
        (text) => text.includes("越出任务分配文件清单") && text.includes(target.relPosix),
      ).length;
      const deniedCount = Math.max(matchingEvents, historyDeniedCount);
      if (deniedCount > 0) {
        offendingTargets.push(target.relPosix);
        totalDenied += deniedCount;
      }
    }
    if (offendingTargets.length === 0) {
      return { isAllowed: true, deniedCount: 0, targets: [] };
    }
    // Worker 的 recordToolCall 为异步落盘：首次判可疑后短暂沉降再读一次 run-history，避免误判刚成功的读写。
    if (host.options.runHistoryStore !== undefined && host.options.runHistoryStore !== null) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      const recheck = await host.options.runHistoryStore.read(missionId).catch(() => null);
      if (recheck !== null && recheck.kind === "valid") {
        const stillOffending: string[] = [];
        for (const targetRel of offendingTargets) {
          const hasSuccess = recheck.document.segments
            .flatMap((segment) => segment.events)
            .some((event) => {
              if (event.kind !== "tool-call") return false;
              try {
                const payload = JSON.parse(event.payloadJson) as {
                  toolName?: unknown;
                  argumentsJson?: unknown;
                  outputText?: unknown;
                };
                if (typeof payload.toolName !== "string" || !successToolNames.has(payload.toolName)) return false;
                if (typeof payload.argumentsJson === "string") {
                  const args = JSON.parse(payload.argumentsJson) as { filePath?: unknown; path?: unknown };
                  const rawPath =
                    typeof args.filePath === "string"
                      ? args.filePath
                      : typeof args.path === "string"
                        ? args.path
                        : null;
                  if (rawPath !== null) {
                    const rel = path.relative(rootAbs, path.resolve(rootAbs, rawPath)).split(path.sep).join("/");
                    return rel === targetRel;
                  }
                }
                return typeof payload.outputText === "string" && payload.outputText.includes(targetRel);
              } catch {
                return false;
              }
            });
          if (!hasSuccess) stillOffending.push(targetRel);
        }
        if (stillOffending.length === 0) return { isAllowed: true, deniedCount: 0, targets: [] };
        return { isAllowed: false, deniedCount: totalDenied, targets: stillOffending };
      }
    }
    return { isAllowed: false, deniedCount: totalDenied, targets: offendingTargets };
  }

export function buildWorkerToolPortWithRecoveryCheckpointingForController(host: MainControllerMethodsHost, 
    missionId: string,
    task: TaskDependencyNode,
    agentInstanceId: string | undefined,
  ): ToolPort {
    const targetAgentInstanceIdentifier =
      host.missionTargetAgentIdentifiers.get(missionId);
    const innerToolPort = host.options.buildWorkerToolPort(
      task,
      new Set(task.toolNames),
      targetAgentInstanceIdentifier ?? agentInstanceId,
      host.missionWorkspaceRootPaths.get(missionId),
      host.missionProjectIdentifiers.get(missionId),
      missionId,
      host.missionConversationIdentifiers.get(missionId),
      host.missionAssignedFileLists.get(missionId),
      host.missionExecutionPaths.get(missionId),
      host.missionReadableFileLists.get(missionId),
    );
    const buildCheckpointingPort = host.options.buildRecoveryCheckpointingToolPort;
    const portWithCheckpointing =
      buildCheckpointingPort === undefined
        ? innerToolPort
        : buildCheckpointingPort({
            missionId,
            task,
            agentInstanceId: agentInstanceId ?? `worker:${task.id}`,
            innerToolPort,
          });
    const reportInvariantViolation = host.options.onGoalInvariantViolation;
    const toolBudgetForMission = host.options.goalToolCallBudgetForMission;
    if (reportInvariantViolation === undefined && toolBudgetForMission === undefined) {
      return portWithCheckpointing;
    }
    /**
     * R78（K4）：**不变量违规检出**——只检出工具权限拒绝（唯一现存的本地拒绝信号）。
     *
     * 记录后仍**照常抛出原错误**（不改变工具层行为）；是否阻断由目标门禁决定。
     */
    return {
      execute: async (toolName, argumentsJson, callId, cancellationSignal) => {
        /**
         * R84：**执行前预算守卫**（进程内计数；不以"事后收据"为准）。
         *
         * 达到上限即拒绝，错误码用独立的 `tool-budget-exhausted`（不冒充权限拒绝）。
         */
        if (toolBudgetForMission !== undefined) {
          const budgetLimit = toolBudgetForMission(missionId);
          if (budgetLimit !== null) {
            const usedBeforeCall = host.missionToolCallCountsByMission.get(missionId) ?? 0;
            if (usedBeforeCall >= budgetLimit) {
              throw new DomainError(
                "tool-budget-exhausted",
                `目标工具调用预算已用尽（已执行 ${String(usedBeforeCall)}，上限 ${String(budgetLimit)}）：拒绝执行 ${toolName}。`,
              );
            }
            host.missionToolCallCountsByMission.set(missionId, usedBeforeCall + 1);
          }
        }
        try {
          return await portWithCheckpointing.execute(
            toolName,
            argumentsJson,
            callId,
            cancellationSignal,
          );
        } catch (error) {
          if (
            reportInvariantViolation !== undefined &&
            error instanceof DomainError &&
            error.errorCode === "tool-permission-denied"
          ) {
            reportInvariantViolation({
              missionIdentifier: missionId,
              invariantCode: "tool.permission-denied",
              detail: `${toolName}: ${error.message}`,
            });
          }
          throw error;
        }
      },
    };
  }

export async function evaluateSubordinateDispatchMissionGateForController(host: MainControllerMethodsHost, 
    missionId: string,
  ): Promise<{ readonly isAllowed: boolean; readonly reason: string | null }> {
    const identityProfile = host.missionAgentIdentityProfiles.get(missionId) ?? null;
    const missionLevel =
      identityProfile?.hierarchyLevel ?? (missionId.startsWith("mission-main-") ? 1 : null);
    if (missionLevel === null || missionLevel > 2) {
      return { isAllowed: true, reason: null };
    }
    if ((host.delegatedChildMissionIdentifiers.get(missionId)?.size ?? 0) > 0) {
      return { isAllowed: true, reason: null };
    }
    const historyStore = host.options.runHistoryStore;
    if (historyStore === undefined || historyStore === null) {
      return { isAllowed: true, reason: null };
    }
    let history: Awaited<ReturnType<typeof historyStore.read>>;
    try {
      history = await historyStore.read(missionId);
    } catch (error) {
      host.recordSubordinateGateReadFailure(
        missionId,
        error instanceof Error ? error.message : String(error),
      );
      return { isAllowed: false, reason: SUBORDINATE_DISPATCH_GATE_READ_FAILED_REASON };
    }
    if (history.kind === "absent") {
      return { isAllowed: true, reason: null };
    }
    if (history.kind !== "valid") {
      host.recordSubordinateGateReadFailure(missionId, `run-history kind=${history.kind}`);
      return { isAllowed: false, reason: SUBORDINATE_DISPATCH_GATE_READ_FAILED_REASON };
    }
    const toolEvents: Array<{
      toolName: string;
      result: string;
      outputText?: string;
      argumentsJson?: string;
    }> = [];
    let replyText: string | undefined;
    for (const event of history.document.segments.flatMap((segment) => segment.events)) {
      if (event.kind === "model-note") {
        try {
          const note = JSON.parse(event.payloadJson) as { text?: unknown };
          if (typeof note.text === "string") replyText = note.text;
        } catch {
          // 跳过非 JSON 备注
        }
        continue;
      }
      if (event.kind !== "tool-call") continue;
      try {
        const payload = JSON.parse(event.payloadJson) as {
          toolName?: unknown;
          outputText?: unknown;
          argumentsJson?: unknown;
        };
        if (typeof payload.toolName === "string") {
          toolEvents.push({
            toolName: payload.toolName,
            result: "success",
            ...(typeof payload.outputText === "string" ? { outputText: payload.outputText } : {}),
            ...(typeof payload.argumentsJson === "string"
              ? { argumentsJson: payload.argumentsJson }
              : {}),
          });
        }
      } catch {
        continue;
      }
    }
    const verdict = evaluateSubordinateDispatchConsistency({
      toolEvents,
      ...(replyText === undefined ? {} : { replyText }),
    });
    return { isAllowed: verdict.isAllowed, reason: verdict.reason };
  }

export async function applyTaskLedgerWriteBackForController(host: MainControllerMethodsHost, input: {
    readonly proposal: {
      readonly missionIdentifier: string;
      readonly sequenceId: string;
      readonly sequenceRevision: number;
      readonly entries: readonly {
        readonly taskIdentifier: string;
        readonly proposedAction:
          | "mark-sequence-done"
          | "needs-human-review"
          | "missing-in-sequence"
          | "missing-in-mission";
      }[];
    };
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly approval: {
      readonly approvedBy: string;
      readonly approvedAtIso: string;
    };
    readonly expectedSequenceRevision: number;
    readonly actor: ActorIdentity;
  }): Promise<{
    readonly appliedTaskIdentifiers: readonly string[];
    readonly skipped: readonly {
      readonly taskIdentifier: string;
      readonly proposedAction: string;
      readonly reason: string;
    }[];
    readonly sequenceRevisionAfter: number;
  }> {
    const statusController = host.options.taskSequenceStatusController;
    const manageController = host.options.taskSequenceManageController;
    if (
      statusController === null ||
      statusController === undefined ||
      manageController === null ||
      manageController === undefined
    ) {
      throw new DomainError(
        "invalid-task-chain",
        "任务序列控制面未装配：无法执行写回（不伪造成功）。",
      );
    }
    const bridge = new TaskLedgerBridge({
      sequenceLedger: {
        getSnapshot: (snapshotInput) => statusController.getSnapshot(snapshotInput),
      },
      missionTaskChain: {
        getMissionStatus: (missionIdentifier) =>
          host.options.missionManager.getMissionStatus(missionIdentifier),
      },
      sequenceTransition: {
        transitionTaskStatus: (transitionInput) =>
          manageController.transitionTaskStatus({
            ownerAgentInstanceId: transitionInput.ownerAgentInstanceId,
            sequenceId: transitionInput.sequenceId,
            taskId: transitionInput.taskId,
            nextStatus: "done",
            blockReason: null,
            expectedRevision: transitionInput.expectedRevision,
            actor: transitionInput.actor,
          }),
      },
    });
    return bridge.applyWriteBackProposal({
      ...input,
      proposal: { ...input.proposal, sequenceId: input.sequenceId },
    });
  }

export async function extractChildFailureReasonForController(host: MainControllerMethodsHost, 
    childMissionIdentifier: string,
    childStatus: "done" | "cancelled" | "blocked",
  ): Promise<string | null> {
    if (childStatus === "done") return null;
    const clipReason = (raw: string): string | null => {
      const clipped = raw
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== "")
        .slice(0, 2)
        .join(" ")
        .trim()
        .slice(0, 200);
      return clipped === "" ? null : clipped;
    };
    const missionStatus = await host.options.missionManager
      .getMissionStatus(childMissionIdentifier)
      .catch(() => null);
    const summaryRecord = (missionStatus?.summary ?? null) as unknown as Record<string, unknown> | null;
    if (summaryRecord !== null) {
      for (const key of ["failureReason", "lastFailureReason", "blockReason", "errorMessage", "taskPlanningFallbackReason"]) {
        const value = summaryRecord[key];
        if (typeof value === "string" && value.trim() !== "") {
          const clipped = clipReason(value);
          if (clipped !== null) return clipped;
        }
      }
    }
    const tasks = missionStatus?.taskChain?.tasks ?? [];
    for (let i = tasks.length - 1; i >= 0; i--) {
      const nodeRecord = tasks[i] as unknown as Record<string, unknown>;
      const reason = nodeRecord["failureReason"];
      if (typeof reason === "string" && reason.trim() !== "") {
        const clipped = clipReason(reason);
        if (clipped !== null) return clipped;
      }
    }
    if (host.options.runHistoryStore !== null && host.options.runHistoryStore !== undefined) {
      const history = await host.options.runHistoryStore
        .read(childMissionIdentifier, { preserveProtocolMarkers: true })
        .catch(() => null);
      if (history !== null && history.kind === "valid") {
        const events = history.document.segments.flatMap((segment) => segment.events);
        const terminalNoteReason = host.findLastTerminalFailureReasonInEvents(events);
        if (terminalNoteReason !== null) {
          const clipped = clipReason(terminalNoteReason);
          if (clipped !== null) return clipped;
        }
        const toolFailures = events.filter((event) => event.kind === "tool-failure");
        const last = toolFailures.at(-1);
        if (last !== undefined) {
          try {
            const payload = JSON.parse(last.payloadJson) as { failureReason?: unknown };
            if (typeof payload.failureReason === "string" && payload.failureReason.trim() !== "") {
              return clipReason(payload.failureReason);
            }
          } catch {
            // 损坏负载按无原因处理，不编造
          }
        }
      }
    }
    return null;
  }

export async function createSessionElevationForController(host: MainControllerMethodsHost, input: {
    sessionId: string;
    agentInstanceId: string | null;
    capabilityId: string;
    resourceScope: string;
    elevatedDecision: "allow" | "ask";
    expiresAtIso: string | null;
    userDecisionReference: string;
    currentSessionPermissionRevision: number;
  }): Promise<{
    elevationId: string;
    originalDecision: string;
    elevatedDecision: string;
  }> {
    const elevationController = host.options.sessionElevationController;
    const profileStore = host.options.permissionProfileStore;
    if (
      elevationController === null ||
      elevationController === undefined ||
      profileStore === null ||
      profileStore === undefined
    ) {
      throw new Error("会话提升控制面未装配");
    }
    // 基础决定从当前 profile 快照读取（可信来源）
    const reference = await host.getCurrentPermissionProfileReference();
    if (reference === null) {
      throw new Error("未选择当前权限组");
    }
    const profile = await profileStore.readProfile(reference);
    const originalDecision =
      profile.capabilityDecisions[input.capabilityId] ?? profile.fallbackDecision;
    if (originalDecision === "allow" && input.elevatedDecision === "ask") {
      throw new Error("提升方向必须更宽");
    }
    const scope =
      input.agentInstanceId === null
        ? { scope: "all-secondary-agents-in-session" as const }
        : {
            scope: "specific-secondary-agent" as const,
            agentInstanceId: input.agentInstanceId,
          };
    const record = await elevationController.createElevation({
      sessionId: input.sessionId,
      scope,
      capabilityId: input.capabilityId,
      resourceScope: input.resourceScope,
      baseProfileReference: reference,
      baseProfileRevision: profile.revision,
      catalogVersion: profile.catalogVersion,
      originalDecision,
      elevatedDecision: input.elevatedDecision,
      expiresAtIso: input.expiresAtIso,
      userDecisionReference: input.userDecisionReference,
      sessionPermissionRevision: input.currentSessionPermissionRevision,
    });
    return {
      elevationId: record.elevationId,
      originalDecision: record.originalDecision,
      elevatedDecision: record.elevatedDecision,
    };
  }

export async function registerUserTaskInSequenceForController(host: MainControllerMethodsHost, input: {
    readonly missionId: string;
    readonly instructionText: string;
    readonly secondaryAgentInstanceId: string;
  }): Promise<{
    readonly taskSequenceIdentifier: string;
    readonly taskIdentifier: string;
  } | null> {
    const sequenceController = host.options.taskSequenceManageController;
    if (sequenceController === null || sequenceController === undefined) {
      return null;
    }
    const authenticatedUserId = host.options.authenticatedUserId?.trim();
    if (authenticatedUserId === undefined || authenticatedUserId === "") {
      return null;
    }
    const taskSequenceIdentifier = `sequence-${input.secondaryAgentInstanceId}`;
    const taskIdentifier = `task-${input.missionId}`;
    const trimmedInstruction = input.instructionText.trim();
    const registration = await sequenceController.publishOrInsertTask({
      ownerAgentInstanceId: input.secondaryAgentInstanceId,
      actor: { sourceKind: "user", actorId: authenticatedUserId },
      sequenceId: taskSequenceIdentifier,
      task: {
        taskId: taskIdentifier,
        title:
          trimmedInstruction === ""
            ? "（空指令）"
            : trimmedInstruction.slice(0, 120),
        priorityTier: 0,
        externalReference: `mission:${input.missionId}`,
      },
      anchor: { predecessorTaskIds: [], successorTaskIds: [] },
    });
    host.missionTaskSequences.set(input.missionId, {
      taskSequenceIdentifier: registration.document.sequenceId,
      taskIdentifier: registration.taskIdentifier,
      ownerAgentInstanceIdentifier: input.secondaryAgentInstanceId,
      sequenceRevision: registration.document.revision,
      isSequenceCreated: registration.isSequenceCreated,
    });
    /** R124：自动登记"整 mission ↔ 序列节点"映射（失败不阻断发布）。 */
    void host.options.missionTaskSequenceMapStore
      ?.bind({
        missionIdentifier: input.missionId,
        sequenceIdentifier: registration.document.sequenceId,
        ownerAgentInstanceIdentifier: input.secondaryAgentInstanceId,
        missionTaskIdentifier: "*",
        sequenceTaskIdentifier: registration.taskIdentifier,
      })
      .catch(() => undefined);
    /** R21：登记 mission↔序列 持久索引（失败不阻断发布，只流式告知）。 */
    void host.persistMissionSequenceBinding({
      missionIdentifier: input.missionId,
      sequenceIdentifier: registration.document.sequenceId,
      ownerAgentInstanceIdentifier: input.secondaryAgentInstanceId,
    });
    return {
      taskSequenceIdentifier: registration.document.sequenceId,
      taskIdentifier: registration.taskIdentifier,
    };
  }

export async function requestRuntimeTaskInsertionForController(host: MainControllerMethodsHost, payload: unknown): Promise<{
    readonly outcome: TaskGroupInsertionOutcome | "inserted" | "deferred-to-sequence";
    readonly reason: string;
    readonly taskSequenceIdentifier: string | null;
    readonly taskIdentifier: string | null;
  }> {
    const request = parseRuntimeTaskInsertionRequest(payload);
    const sequenceMapping = host.missionTaskSequences.get(request.missionIdentifier);
    const sequenceController = host.options.taskSequenceManageController;
    if (sequenceMapping === undefined || sequenceController === null || sequenceController === undefined) {
      throw new DomainError(
        "invalid-task-chain",
        "该 mission 没有权威任务序列投影，无法登记运行中插入（拒绝静默丢弃）。",
      );
    }
    const missionStatus = await host.options.missionManager.getMissionStatus(
      request.missionIdentifier,
    );
    if (sequenceMapping.sequenceRevision === 0) {
      /**
       * ALIGN-04-01：关系索引不保存序列 revision ⇒ 重启恢复后为"未知"。
       * 不能拿 0 去比对（那会把一切都判成过期），要求调用方重新读取后再插入。
       */
      throw new DomainError(
        "stale-revision",
        "任务序列 revision 未知（重启恢复后需重新读取序列）——拒绝凭旧值插入。",
      );
    }
    const taskStates: Record<string, string> = {};
    for (const task of missionStatus.taskChain?.tasks ?? []) {
      taskStates[task.id] = task.status;
    }
    const decision = decideTaskGroupInsertion({
      request,
      group: {
        groupIdentifier: sequenceMapping.taskSequenceIdentifier,
        revision: sequenceMapping.sequenceRevision,
        isClosed:
          missionStatus.summary === null || missionStatus.summary.status !== "running",
        taskStates,
        /**
         * 只要组内还有 `running` 任务，就视为"锚点之后已有已发出的工具调用"：
         * 无法判断它是否已进入工具调用，按**保守**处理（等待下一组）。
         */
        hasIssuedToolCallsAfterAnchor: Object.values(taskStates).some(
          (status) => status === "running",
        ),
      },
      existingRequestFingerprint:
        host.insertionRequestFingerprints.get(request.requestIdentifier) ?? null,
    });

    if (decision.outcome === "duplicate") {
      return {
        outcome: "duplicate",
        reason: decision.reason,
        taskSequenceIdentifier: sequenceMapping.taskSequenceIdentifier,
        taskIdentifier: null,
      };
    }
    if (decision.outcome === "idempotency-conflict") {
      throw new DomainError("task-priority-denied", decision.reason);
    }
    if (decision.outcome === "stale-revision-rejected") {
      throw new DomainError("stale-revision", decision.reason);
    }
    if (decision.outcome === "invalid-anchor-rejected") {
      throw new DomainError("dependency-not-found", decision.reason);
    }

    const insertionPort = host.options.taskGroupInsertionPort;
    if (decision.outcome === "insert-now" && insertionPort !== undefined) {
      const isInserted = await insertionPort({
        missionIdentifier: request.missionIdentifier,
        request,
        groupIdentifier: sequenceMapping.taskSequenceIdentifier,
      });
      if (isInserted) {
        host.insertionRequestFingerprints.set(
          request.requestIdentifier,
          computeInsertionRequestFingerprint(request),
        );
        /**
         * 清单第 ① 项收尾（2026-10-28）：注入后记录一次**差异快照**（只读诊断）。
         * 记录失败不影响插入结果。
         */
        await host.recordTaskLedgerDivergenceSnapshot({
          missionIdentifier: request.missionIdentifier,
          ownerAgentInstanceIdentifier: sequenceMapping.ownerAgentInstanceIdentifier,
          sequenceIdentifier: sequenceMapping.taskSequenceIdentifier,
          trigger: "runtime-insert-injected",
        });
        /**
         * ALIGN-02-06（2026-11-05）：注入成功也必须回到**同一权威序列**。
         * 此前只写 mission 链 + 差异快照，序列里没有这条任务 ⇒ 又是两套记账。
         */
        const insertedTaskIdentifier = `task-runtime-insert-${createHash("sha256")
          .update(request.requestIdentifier)
          .digest("hex")
          .slice(0, 12)}`;
        const sequenceRegistration = await sequenceController.publishOrInsertTask({
          ownerAgentInstanceId: sequenceMapping.ownerAgentInstanceIdentifier,
          actor: {
            sourceKind: "agent",
            actorId: sequenceMapping.ownerAgentInstanceIdentifier,
          },
          sequenceId: sequenceMapping.taskSequenceIdentifier,
          task: {
            taskId: insertedTaskIdentifier,
            title: request.title,
            priorityTier: null,
            externalReference: `insert-request:${request.requestIdentifier}`,
          },
          anchor: {
            predecessorTaskIds: [sequenceMapping.taskIdentifier],
            successorTaskIds: [],
          },
        });
        sequenceMapping.sequenceRevision = sequenceRegistration.document.revision;
        return {
          outcome: "inserted",
          reason: "已在安全上下文边界注入当前组，并登记到权威序列",
          taskSequenceIdentifier: sequenceMapping.taskSequenceIdentifier,
          taskIdentifier: insertedTaskIdentifier,
        };
      }
    }

    /**
     * 推迟到下一组：登记进同一序列。锚点在 mission 任务链里（如 `T-001`）时
     * 序列中并不存在，故以前序用户任务作为锚点（保证偏序合法、不丢任务）。
     */
    const deferredTaskIdentifier = `task-insert-${createHash("sha256")
      .update(request.requestIdentifier)
      .digest("hex")
      .slice(0, 12)}`;
    /**
     * ALIGN-02-06（2026-11-05）：推迟登记与终态回执可能并发写同一序列
     * （mission 刚 done、回执同步还在写）⇒ 读 revision 与插入之间会被抢先。
     * 遇到 stale-revision 时**有界重试**，而不是把用户请求直接失败或丢掉。
     */
    let registration: Awaited<ReturnType<typeof sequenceController.publishOrInsertTask>> | null =
      null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        registration = await sequenceController.publishOrInsertTask({
          ownerAgentInstanceId: sequenceMapping.ownerAgentInstanceIdentifier,
          actor: {
            sourceKind: "agent",
            actorId: sequenceMapping.ownerAgentInstanceIdentifier,
          },
          sequenceId: sequenceMapping.taskSequenceIdentifier,
          task: {
            taskId: deferredTaskIdentifier,
            title: request.title,
            priorityTier: null,
            externalReference: `insert-request:${request.requestIdentifier}`,
          },
          anchor: {
            predecessorTaskIds: [sequenceMapping.taskIdentifier],
            successorTaskIds: [],
          },
        });
        break;
      } catch (error) {
        const isStaleRevision =
          typeof error === "object" &&
          error !== null &&
          "errorCode" in error &&
          (error as { errorCode?: unknown }).errorCode === "stale-revision";
        if (!isStaleRevision || attempt === 2) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    if (registration === null) {
      throw new DomainError(
        "stale-revision",
        "推迟插入登记未能获得一致 revision（已重试 3 次）：请重读序列后重试。",
      );
    }
    sequenceMapping.sequenceRevision = registration.document.revision;
    host.insertionRequestFingerprints.set(
      request.requestIdentifier,
      computeInsertionRequestFingerprint(request),
    );
    /** 清单第 ① 项收尾：推迟路径同样记录差异快照（只读诊断）。 */
    await host.recordTaskLedgerDivergenceSnapshot({
      missionIdentifier: request.missionIdentifier,
      ownerAgentInstanceIdentifier: sequenceMapping.ownerAgentInstanceIdentifier,
      sequenceIdentifier: sequenceMapping.taskSequenceIdentifier,
      trigger: "runtime-insert-deferred",
    });
    /** R24：写入"下一组待消费"队列（失败不阻断插入，只流式告知）。 */
    const deferredQueue = host.options.deferredInsertionQueueStore;
    if (deferredQueue !== null && deferredQueue !== undefined) {
      try {
        await deferredQueue.enqueue({
          insertRequestIdentifier: request.requestIdentifier,
          missionIdentifier: request.missionIdentifier,
          taskIdentifier: registration.taskIdentifier,
          sequenceIdentifier: registration.document.sequenceId,
          ownerAgentInstanceIdentifier: sequenceMapping.ownerAgentInstanceIdentifier,
          reason: decision.reason,
          enqueuedAtIso: new Date().toISOString(),
        });
      } catch (error) {
        host.options.streamOutput(
          request.missionIdentifier,
          `[任务账本] 推迟插入入队失败：${(error as Error).message}`,
        );
      }
    }
    return {
      outcome: "deferred-to-sequence",
      reason:
        decision.outcome === "deferred-to-next-group"
          ? decision.reason
          : `${decision.reason}；但编排器尚未装配组内注入端口，已保留到下一组`,
      taskSequenceIdentifier: registration.document.sequenceId,
      taskIdentifier: registration.taskIdentifier,
    };
  }

export function buildIndependentReviewOrchestrationOptionsForController(host: MainControllerMethodsHost, ): Record<string, unknown> {
    if (host.options.isIndependentReviewAutoAppointmentEnabled !== true) {
      return {};
    }
    return {
            onTaskCompletedForIndependentReview: async (input: {
              readonly missionId: string;
              readonly taskId: string;
              readonly contributorAgentInstanceId: string;
              readonly responsibleSecondaryAgentInstanceId: string;
              readonly artifactPaths: readonly string[];
            }) => {
              const reviewerAgentInstanceId = `reviewer:${input.missionId}:${input.taskId}`;
              const directory = host.options.registeredAgentDirectory;
              if (
                directory !== null &&
                directory !== undefined &&
                !directory.hasAgent(reviewerAgentInstanceId)
              ) {
                directory.registerAgent({
                  agentInstanceId: reviewerAgentInstanceId,
                  agentRole: "tertiary",
                  missionId: input.missionId,
                  owningSecondaryAgentInstanceId:
                    input.responsibleSecondaryAgentInstanceId,
                  boundTaskBundleId: input.taskId,
                  registeredAtIso: new Date().toISOString(),
                });
              }
              /**
               * 2026-11-18 返修：**版本取权威任务链**，读不到就不任命（不回退 1、不猜）。
               * 此前写死 `taskRevision: 1` = 伪造版本。
               */
              const taskChainForAppointment = await host.options.taskStore
                .readTaskChain(input.missionId)
                .catch(() => null);
              const appointmentDecision =
                decideIndependentReviewAppointment(taskChainForAppointment);
              if (appointmentDecision.kind === "refused") {
                host.options.streamOutput(
                  null,
                  `[独立验收] 未任命：${appointmentDecision.reason}（mission ${input.missionId} / 任务 ${input.taskId}）`,
                );
                return;
              }
              const appointmentIdentifier = `appointment:${input.missionId}:${input.taskId}`;
              host.appointExecutionAndReview({
                appointmentIdentifier,
                missionIdentifier: input.missionId,
                taskIdentifier: input.taskId,
                taskRevision: appointmentDecision.taskRevision,
                riskLevel: "low",
                appointingSecondaryAgentInstanceIdentifier:
                  input.responsibleSecondaryAgentInstanceId,
                implementationAgentInstanceIdentifier: input.contributorAgentInstanceId,
                /**
                 * 三个身份必须**互不相同**：实现者（Worker）、测试者（责任次级）、
                 * 验收者（审查者）。测试者等于实现者会被"作者自验"拒绝，
                 * 等于验收者会被"测试者不能签发自己的验收结论"拒绝。
                 */
                testingAgentInstanceIdentifier:
                  input.responsibleSecondaryAgentInstanceId,
                acceptanceAgentInstanceIdentifier: reviewerAgentInstanceId,
                allowsSharedTestAndAcceptance: true,
              });
              /**
               * ALIGN-03-01（2026-11-10 修订，用户裁决）：产物检查**只是前置条件**。
               *
               * - 前置不满足 ⇒ 记录 **rework**（没有可送审的产物，返修单引用具体检查项）；
               * - 前置满足 ⇒ **不产出任何裁决**，任务停在"待验收"，
               *   等待**真实审查任务**给出结论。
               *
               * 这样从类型与流程上都杜绝了"产物存在即 merge-ready"，
               * 也杜绝"仅登记审查者身份就视作完成独立审查"。
               */
              const projectRootPath = host.resolveProjectRootPathForMission(input.missionId);
              if (projectRootPath === null) {
                return;
              }
              const taskChain = await host.options.taskStore.readTaskChain(input.missionId);
              const task = taskChain?.tasks.find(
                (candidate) => candidate.id === input.taskId,
              );
              /**
               * 方案 C：送审产物取自**完成收据**（`input.artifactPaths`），
               * 不读 `task.resultLocation`（后者在既有流程里另有消费者）。
               */
              const artifactPrecondition = await evaluateArtifactPrecondition({
                projectRootPath,
                artifactPaths: input.artifactPaths,
              });
              if (artifactPrecondition.isSatisfied) {
                /**
                 * 有产物可送审 ⇒ 派发**真实审查任务**（不是在此写裁决）。
                 *
                 * 审查任务由编排器在安全点注入并调度；裁决只能来自它的报告。
                 * 若该任务本身就是审查任务 ⇒ 不再派生（防递归）。
                 */
                if (task?.taskType === "review") {
                  return;
                }
                return {
                  reviewTask: buildReviewTaskNode({
                    reviewedTaskIdentifier: input.taskId,
                    reviewerAgentInstanceId,
                    acceptanceCriteria: task?.acceptanceCriteria ?? null,
                    artifactPaths: artifactPrecondition.confirmedArtifactPaths,
                  }),
                };
              }
              /**
               * 2026-11-18 返修：裁决绑定**任命时**的任务版本（此前写死 1）。
               * 任命缺失 ⇒ 不落裁决（如实上报），不伪造。
               */
              const appointmentForVerdict =
                host.resolveIndependentReviewGate().readAppointment(appointmentIdentifier);
              if (appointmentForVerdict === null) {
                host.options.streamOutput(
                  null,
                  `[独立验收] 未记录裁决：任命不存在（${appointmentIdentifier}）`,
                );
                return;
              }
              await host.recordAcceptanceVerdict({
                appointmentIdentifier,
                verdict: {
                  acceptingAgentInstanceIdentifier: reviewerAgentInstanceId,
                  boundTaskIdentifier: input.taskId,
                  boundTaskRevision: appointmentForVerdict.boundTaskRevision,
                  boundCommitHash: null,
                  verdict: "rework",
                  evidenceReferences: [...artifactPrecondition.evidenceReferences],
                  reason: artifactPrecondition.reason,
                },
              });
            },
            /**
             * ALIGN-03-01：**审查任务收尾** ⇒ 解析报告并落裁决。
             *
             * 裁决只来自审查报告（`VERDICT:` / `EVIDENCE:` 行），
             * 报告缺失/不合规/审查失败 ⇒ 一律 rework，**绝不**默认通过。
             */
            onReviewTaskCompleted: async (reviewInput: {
              readonly missionId: string;
              readonly taskId: string;
              readonly resultLocation: string | null;
              readonly artifactPaths: readonly string[];
              readonly outcome: "success" | "failure";
            }) => {
              const reviewedTaskIdentifier = reviewInput.taskId.startsWith("review:")
                ? reviewInput.taskId.slice("review:".length)
                : reviewInput.taskId;
              const projectRootPath = host.resolveProjectRootPathForMission(
                reviewInput.missionId,
              );
              /**
               * 裁决**只能**来自审查报告；解析逻辑集中在 `resolveReviewVerdict`，
               * 任何异常路径都收敛为 rework（不抛错、不默认通过）。
               */
              const resolvedVerdict =
                projectRootPath === null
                  ? {
                      verdict: "rework" as const,
                      evidenceReferences: [
                        `check:review-project-root-unresolved:${reviewInput.taskId}`,
                      ],
                      reason: "无法确定项目根：审查报告不能复核。",
                    }
                  : await resolveReviewVerdict({
                      projectRootPath,
                      reviewTaskIdentifier: reviewInput.taskId,
                      /** 报告路径优先取完成收据（与执行任务同一权威来源），回退到任务登记路径。 */
                      resultLocation:
                        reviewInput.artifactPaths.length > 0
                          ? reviewInput.artifactPaths[0]!
                          : reviewInput.resultLocation,
                      reviewOutcome: reviewInput.outcome,
                      /** 送审产物路径由审查任务描述携带（构造时写入）。 */
                      expectedArtifactPaths: await (async () => {
                        const chain = await host.options.taskStore.readTaskChain(
                          reviewInput.missionId,
                        );
                        const reviewNode = chain?.tasks.find(
                          (candidate) => candidate.id === reviewInput.taskId,
                        );
                        return reviewNode === undefined
                          ? []
                          : parseReviewArtifactPathsFromDescription(reviewNode.description);
                      })(),
                    });
              /**
               * 2026-11-18 返修：审查裁决同样绑定**任命时**的版本。
               * 审查任务会把链推进一格，用最新版会与任命永久不一致。
               */
              const reviewAppointment = host.resolveIndependentReviewGate().readAppointment(
                `appointment:${reviewInput.missionId}:${reviewedTaskIdentifier}`,
              );
              if (reviewAppointment === null) {
                host.options.streamOutput(
                  null,
                  `[独立验收] 未记录裁决：任命不存在（mission ${reviewInput.missionId}）`,
                );
                return;
              }
              await host.recordAcceptanceVerdict({
                appointmentIdentifier: `appointment:${reviewInput.missionId}:${reviewedTaskIdentifier}`,
                verdict: {
                  acceptingAgentInstanceIdentifier: `reviewer:${reviewInput.missionId}:${reviewedTaskIdentifier}`,
                  boundTaskIdentifier: reviewedTaskIdentifier,
                  boundTaskRevision: reviewAppointment.boundTaskRevision,
                  boundCommitHash: null,
                  verdict: resolvedVerdict.verdict,
                  evidenceReferences: [...resolvedVerdict.evidenceReferences],
                  reason: resolvedVerdict.reason,
                },
              });
    },
    };
  }

export async function respondInPonderModeForController(host: MainControllerMethodsHost, 
    message: string,
    identityInput: {
      readonly projectIdentifier?: string | undefined;
      readonly requestedConversationIdentifier?: string;
    } = {},
    promptOptions: { readonly systemPrompt?: string } = {},
  ): Promise<string> {
    /**
     * ALIGN-01-02（2026-10-28）：**一次会话选择既有主个体，新调用只新建 run**。
     *
     * 旧行为是每次 `main:ponder:<随机>` ⇒ 个体每次不同、记忆无处归属。
     * 现在的顺序：
     *   1. 有会话映射 ⇒ 用该会话登记过的**主个体**（不按角色名猜、不新建）；
     *   2. 没有映射但装配层给了稳定主个体 ⇒ 用它；
     *   3. 只有在两者都没有时，才退回"本次调用临时 id"（并如实保留旧行为）。
     * 每次调用都登记一条 **无 mission 的 run**：run 与 mission 正交。
     */
    const conversationIdentity = await host.resolveConversationIdentityForMission(
      identityInput.projectIdentifier,
      identityInput.requestedConversationIdentifier === undefined
        ? {}
        : { requestedConversationIdentifier: identityInput.requestedConversationIdentifier },
    );
    const agentInstanceId =
      conversationIdentity?.mainAgentInstanceIdentifier ??
      host.options.mainAgentInstanceId ??
      `main:ponder:${randomUUID().slice(0, 8)}`;
    const userMessageReference = host.rememberUserMessageReference(
      conversationIdentity?.conversationIdentifier ?? null,
    );
    if (conversationIdentity !== null) {
      await host.options.conversationIdentityStore?.beginRun({
        conversationIdentifier: conversationIdentity.conversationIdentifier,
        agentInstanceIdentifier: agentInstanceId,
        userMessageReference,
      });
    }
    const runtimeLease = await host.acquireAgentRuntimeForTurn({
      agentInstanceId,
      projectIdentifier: identityInput.projectIdentifier ?? null,
    });
    const runtime = runtimeLease.runtime;
    try {
    // T06B/ADR-0014：思索模式允许本地只读白名单工具（查看项目文件、检索文本、只读任务状态），
    // 其余工具不暴露；即便模型凭空构造调用，也由本地权限裁决与策略引擎 fail-closed。
    const ponderTooling =
      host.options.ponderReadonlyToolingFactory?.(agentInstanceId) ?? null;
    const ponderAgentRunInput = {
      missionId: null,
      agentId: agentInstanceId,
      systemPrompt:
        promptOptions.systemPrompt ??
        "你是主 Agent（思索模式）：可调用本地只读白名单工具查看项目文件、检索文本与查询只读任务状态；" +
        "禁止任何写入、删改、进程执行、安装、网络、备份或副作用不明确的工具；" +
        "禁止声称已执行实际未执行的操作。",
      userPrompt: message,
      availableToolDescriptors: ponderTooling?.toolDescriptors ?? [],
      maxLoopIterations:
        ponderTooling === null ? 1 : Math.max(2, host.options.maxLoopIterations),
    };
    const budgetMilliseconds =
      host.options.mainAgentTurnBudgetMilliseconds ??
      MAIN_AGENT_TURN_BUDGET_MILLISECONDS;
    const turnIdentifier = `main-agent-turn-${randomUUID()}`;
    const startedAtMilliseconds = Date.now();
    const cancellationController = new AbortController();
    /**
     * ALIGN-01-05：预算中止与调用方取消的组合信号。
     *
     * 没有这个组合，慢模型/无限重试会一直占住会话 —— 卡内明确禁止。
     */
    const deadlineSignal = AbortSignal.timeout(budgetMilliseconds);
    const combinedSignal = AbortSignal.any([
      cancellationController.signal,
      deadlineSignal,
    ]);
    let streamedCharacterCount = 0;
    let answerText = "";
    let outcome: MainAgentTurnOutcome = "completed";
    try {
      const events =
        ponderTooling === null
          ? runtime.run(ponderAgentRunInput, combinedSignal)
          : await runToolLoop(ponderAgentRunInput, {
              runtime,
              toolPort: ponderTooling.toolPort,
              maxLoopIterations: ponderAgentRunInput.maxLoopIterations,
              cancellationSignal: combinedSignal,
            });
      for await (const event of events) {
        if (event.kind === "textDelta") {
          streamedCharacterCount += event.deltaText.length;
          answerText += event.deltaText;
          host.options.streamOutput(null, event.deltaText);
        }
      }
    } catch (error) {
      if (deadlineSignal.aborted) {
        outcome = "timed-out";
      } else if (cancellationController.signal.aborted) {
        outcome = "cancelled";
      } else {
        throw error;
      }
    }
    /** R147：可选自动提交提案（失败只升级，不改变本轮回答）。 */
    if (host.options.isMainAgentProposalAutoSubmitEnabled === true) {
      await host.tryAutoSubmitMainAgentProposal(
        answerText,
        conversationIdentity?.conversationIdentifier ?? null,
      ).catch((error: unknown) => {
        host.options.streamOutput(
          null,
          `[主 Agent 提案未提交] ${(error as Error).message}`,
        );
      });
    }
    const endedAtMilliseconds = Date.now();
    const progressRecord = buildMainAgentTurnProgressRecord({
      turnIdentifier,
      conversationIdentifier: conversationIdentity?.conversationIdentifier ?? null,
      startedAtMilliseconds,
      endedAtMilliseconds,
      budgetMilliseconds,
      outcome,
      streamedCharacterCount,
    });
    host.lastMainAgentTurnProgress = progressRecord;
    if (outcome === "timed-out") {
      /**
       * 超期必须**当场如实回报**：先落库（失败不阻塞），再明确告知"待补信息/待继续"。
       * 不写"已派发/已完成" —— 本轮确实没有派发任何任务。
       */
      try {
        await host.options.mainAgentTurnProgressPort?.(progressRecord);
      } catch {
        // 观测/落盘失败不得阻塞对话，也不掩盖超期事实
      }
      host.options.streamOutput(
        null,
        `[需要继续] ${progressRecord.nextActionText}`,
      );
    }
    return answerText;
    } finally {
      runtimeLease.release();
    }
  }
