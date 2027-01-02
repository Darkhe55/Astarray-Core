/**
 * MainController 低耦合方法体（二）（2026-12-30，从 main-controller.ts 拆出；与 main-controller-methods.ts 同属迁移方法组）。
 *
 * 含：evaluateTargetBoundaryDenialCompletionGate、buildWorkerToolPortWithRecoveryCheckpointing、
 * evaluateSubordinateDispatchMissionGate、applyTaskLedgerWriteBack、extractChildFailureReason、
 * createSessionElevation、registerUserTaskInSequence。宿主类型复用 main-controller-methods.ts 的 MainControllerMethodsHost，
 * 行为逐字保留。
 */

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
