/**
 * 任务提交服务装配子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 getMissionSubmissionService（行为逐字保留）：首次调用时以原始端口回调集合构造 MissionSubmissionService 并缓存。
 * 端口覆盖：幂等账目查询/登记/落盘、任务记录与队列、目标 Agent/工作区校验、指令准入与关联、
 * rollup 关联意图持久化、prompt 提交（经 runtime.controller.handleUserMessage）、事件广播、监视器启停、槽位释放。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { AgentCreationRegistry } from "../orchestration/agent-parent-binding-store.js";
import type { InstructionWindowStore } from "../orchestration/instruction-window-store.js";
import type { MainController } from "../orchestration/main-controller.js";
import type { MissionTaskIdempotencyEntry } from "../orchestration/mission-task-registry.js";
import {
  MissionSubmissionService,
  type MissionInstructionAdmission,
  type MissionSubmissionInputData,
  type MissionSubmissionResultData,
  type MissionTaskRecordData,
} from "../orchestration/mission-submission-service.js";
import type { PublicAstarrayEvent, PublicTaskStatus } from "../public-sdk-types.js";

type RollupLinkIntent = { readonly waitingMissionIdentifier: string; readonly reviewRound: number };

export interface MissionSubmissionFacetHost {
  readonly stateDirectory: string | null;
  readonly runtime: { readonly controller: MainController };
  assertOpen(): void;
  requireSession(sessionId: string): void;
  getInstructionWindowStore(): Promise<InstructionWindowStore>;
  createPublicError(errorCode: string, message: string): Error;
  emit(event: PublicAstarrayEvent): void;
  nextEventIdempotencyId(): string;
  readonly queuedTaskIdentifiers: string[];
  readPersistedRollupLinkIntents(): Promise<Record<string, RollupLinkIntent>>;
  writePersistedRollupLinkIntents(intents: Record<string, RollupLinkIntent>): Promise<void>;
  findSubmissionIdempotencyEntry(ledgerKey: string): MissionTaskIdempotencyEntry | undefined;
  recordSubmissionIdempotencyEntry(ledgerKey: string, entry: unknown): void;
  persistSubmissionIdempotencyLedger(): Promise<void>;
  findSubmissionTaskRecord(taskIdentifier: string): unknown;
  registerSubmissionTaskRecord(taskIdentifier: string, record: unknown): void;
  admitSubmissionInstruction(input: MissionSubmissionInputData): Promise<MissionInstructionAdmission>;
  startSubmissionTaskMonitor(taskIdentifier: string): void;
  stopSubmissionTaskMonitor(taskIdentifier: string): void;
  toSubmissionTaskResult(taskIdentifier: string, record: unknown): MissionSubmissionResultData;
  requireSubmissionTask(taskIdentifier: string, sessionId: string): unknown;
  isTerminalStatusForSubmission(status: PublicTaskStatus): boolean;
  releaseInstructionSlotForSubmission(record: unknown, terminalStatus: PublicTaskStatus): Promise<void>;
}

export class MissionSubmissionFacet {
  private missionSubmissionServiceInstance: MissionSubmissionService | null = null;
  constructor(private readonly host: MissionSubmissionFacetHost) {}

getMissionSubmissionService(): MissionSubmissionService {
    if (this.missionSubmissionServiceInstance === null) {
      this.missionSubmissionServiceInstance = new MissionSubmissionService({
        assertOpen: () => this.host.assertOpen(),
        requireSession: (sessionId: string) => {
          this.host.requireSession(sessionId);
        },
        assertSubmissionAllowed: () => this.host.runtime.controller.assertExecutionNotSuspended(),
        findIdempotencyEntry: (ledgerKey: string) =>
          this.host.findSubmissionIdempotencyEntry(ledgerKey),
        findTaskRecord: (taskIdentifier: string) =>
          this.host.findSubmissionTaskRecord(taskIdentifier) as
            | MissionTaskRecordData
            | undefined,
        currentMode: () => this.host.runtime.controller.getCurrentMode(),
        validateTargetAgentInstance: async (agentInstanceIdentifier: string) => {
          if (this.host.stateDirectory === null) {
            throw this.host.createPublicError(
              "missing-state-directory",
              "未配置状态目录：无法校验目标 Agent",
            );
          }
          const registry = new AgentCreationRegistry({
            stateDirectory: this.host.stateDirectory,
          });
          const record = await registry.getRecord(agentInstanceIdentifier);
          if (record === null || record.recycledAtIso !== null) {
            throw this.host.createPublicError(
              "target-agent-invalid",
              "目标 Agent 不存在或已回收: " + agentInstanceIdentifier,
            );
          }
        },
        validateWorkspaceRootPath: async (workspaceRootPath: string) => {
          if (!path.isAbsolute(workspaceRootPath)) {
            throw this.host.createPublicError(
              "workspace-root-invalid",
              "执行根必须是绝对路径: " + workspaceRootPath,
            );
          }
          const workspaceStatistics = await fs
            .stat(workspaceRootPath)
            .catch(() => null);
          if (
            workspaceStatistics === null ||
            !workspaceStatistics.isDirectory()
          ) {
            throw this.host.createPublicError(
              "workspace-root-invalid",
              "执行根不存在或不是目录: " + workspaceRootPath,
            );
          }
        },
        admitInstruction: async (input: MissionSubmissionInputData) =>
          await this.host.admitSubmissionInstruction(input),
        linkInstructionMission: async (instructionIdentifier, missionIdentifier) => {
          await (
            await this.host.getInstructionWindowStore()
          ).linkMission(instructionIdentifier, missionIdentifier);
        },
        persistRollupLinkIntent: async (taskIdentifier, intent) => {
          const map = await this.host.readPersistedRollupLinkIntents();
          map[taskIdentifier] = intent;
          await this.host.writePersistedRollupLinkIntents(map);
        },
        submitPromptToController: async (input) => {
          try {
            const agentIdentityProfile =
              input.targetAgentInstanceIdentifier === undefined
                ? undefined
                : {
                    agentInstanceIdentifier: input.targetAgentInstanceIdentifier,
                    displayName: input.targetAgentDisplayName ?? null,
                    hierarchyLevel: input.targetAgentHierarchyLevel ?? 1,
                    parentAgentInstanceIdentifier: input.targetAgentParentIdentifier ?? null,
                    isUserCreated: (input.targetAgentParentIdentifier ?? null) === null,
                  };
            return await this.host.runtime.controller.handleUserMessage(input.prompt, {
              sessionIdentifier: input.sessionId,
              /**
               * 2026-12-14（P1）：授权原样交给控制器解析（有档案挂档案、
               * 无档案走 mission 级兜底），不在门面各自为政。
               */
              ...(input.allowedToolNames === undefined
                ? {}
                : { requestedDelegatedToolNames: input.allowedToolNames }),
              ...(input.thinkingIntensity === undefined
                ? {}
                : { thinkingIntensity: input.thinkingIntensity }),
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
                : {
                    targetAgentInstanceIdentifier:
                      input.targetAgentInstanceIdentifier,
                  }),
              ...(input.goalIdentifier === undefined
                ? {}
                : { goalIdentifier: input.goalIdentifier }),
              /** COMM-ENVELOPE P0：来源透传给控制器（委派路径显式 agent-delegation）。 */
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
              ...(agentIdentityProfile === undefined ? {} : { agentIdentityProfile }),
            });
          } catch (error) {
            throw this.host.createPublicError(
              "submit-failed",
              "任务提交失败: " + (error as Error).message,
            );
          }
        },
        registerTaskRecord: (taskIdentifier: string, record: MissionTaskRecordData) => {
          this.host.registerSubmissionTaskRecord(taskIdentifier, record);
        },
        markTaskQueued: (taskIdentifier: string) => {
          this.host.queuedTaskIdentifiers.push(taskIdentifier);
        },
        claimIdempotency: async (ledgerKey, entry) => {
          this.host.recordSubmissionIdempotencyEntry(
            ledgerKey,
            entry as MissionTaskIdempotencyEntry,
          );
          await this.host.persistSubmissionIdempotencyLedger();
        },
        settleIdempotencyClaim: async (ledgerKey, missionIdentifier) => {
          const claimedEntry =
            this.host.findSubmissionIdempotencyEntry(ledgerKey);
          if (claimedEntry !== undefined) {
            this.host.recordSubmissionIdempotencyEntry(ledgerKey, {
              ...claimedEntry,
              missionIdentifier,
              settledAtIso: new Date().toISOString(),
            });
            await this.host.persistSubmissionIdempotencyLedger();
          }
        },
        emitTaskStatus: (event) => {
          this.host.emit({
            eventType: "task-status",
            taskIdentifier: event.taskIdentifier,
            status: event.status,
            revision: event.revision,
            idempotencyId: this.host.nextEventIdempotencyId(),
          });
        },
        startTaskMonitor: (taskIdentifier: string) => {
          this.host.startSubmissionTaskMonitor(taskIdentifier);
        },
        toTaskResult: (taskIdentifier: string, record: MissionTaskRecordData) =>
          this.host.toSubmissionTaskResult(taskIdentifier, record),
        createPublicError: (errorCode: string, message: string) =>
          this.host.createPublicError(errorCode, message),
        nowIso: () => new Date().toISOString(),
        requireTask: (taskIdentifier: string, sessionId: string) =>
          this.host.requireSubmissionTask(taskIdentifier, sessionId) as unknown as MissionTaskRecordData,
        isTerminalStatus: (status) =>
          this.host.isTerminalStatusForSubmission(status as PublicTaskStatus),
        stopTaskMonitor: (taskIdentifier: string) => {
          this.host.stopSubmissionTaskMonitor(taskIdentifier);
        },
        removeQueuedTask: (taskIdentifier: string) => {
          const queueIndex = this.host.queuedTaskIdentifiers.indexOf(taskIdentifier);
          if (queueIndex < 0) return false;
          this.host.queuedTaskIdentifiers.splice(queueIndex, 1);
          return true;
        },
        cancelMission: async (missionIdentifier: string) => {
          await this.host.runtime.controller.cancelMission(missionIdentifier);
        },
        emitTaskFinished: (event) => {
          this.host.emit({
            eventType: "task-finished",
            taskIdentifier: event.taskIdentifier,
            status: event.status,
            revision: event.revision,
            idempotencyId: this.host.nextEventIdempotencyId(),
          });
        },
        releaseInstructionSlot: async (record, terminalStatus) => {
          await this.host.releaseInstructionSlotForSubmission(
            record,
            terminalStatus as PublicTaskStatus,
          );
        },
      });
    }
    return this.missionSubmissionServiceInstance;
  }
}
