/**
 * 任务状态监视器装配子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 getTaskStatusMonitorService（行为逐字保留）：首次调用时以原始回调集合构造 TaskStatusMonitorService 并缓存；
 * 状态映射直接用纯函数 mapMissionStatus，其余宿主能力由统一宿主对象提供。
 */
import type { MainController } from "../orchestration/main-controller.js";
import type { InstructionWindowStore } from "../orchestration/instruction-window-store.js";
import {
  TaskStatusMonitorService,
  type TaskMonitorRecord,
} from "../orchestration/task-status-monitor-service.js";
import type { PublicAstarrayEvent, PublicTaskStatus } from "../public-sdk-types.js";
import { mapMissionStatus } from "../public-sdk-mission-status.js";

export interface TaskStatusMonitorFacetHost {
  readonly statusPollIntervalMilliseconds: number;
  isClosed(): boolean;
  findMonitorTaskRecord(taskIdentifier: string): unknown;
  readonly runtime: { readonly controller: MainController };
  isTerminalStatusForMonitor(status: PublicTaskStatus): boolean;
  captureAuthoritativeForMonitor(record: unknown): Promise<void>;
  emit(event: PublicAstarrayEvent): void;
  nextEventIdempotencyId(): string;
  getInstructionWindowStore(): Promise<InstructionWindowStore>;
  releaseInstructionSlotForMonitor(record: unknown, status: PublicTaskStatus): Promise<void>;
  trackPollForMonitor(promise: Promise<void>): void;
}

export class TaskStatusMonitorFacet {
  private taskStatusMonitorServiceInstance: TaskStatusMonitorService | null = null;
  constructor(private readonly host: TaskStatusMonitorFacetHost) {}

getTaskStatusMonitorService(): TaskStatusMonitorService {
    if (this.taskStatusMonitorServiceInstance === null) {
      this.taskStatusMonitorServiceInstance = new TaskStatusMonitorService({
        pollIntervalMilliseconds: this.host.statusPollIntervalMilliseconds,
        isClosed: () => this.host.isClosed(),
        findTaskRecord: (taskIdentifier: string) =>
          this.host.findMonitorTaskRecord(taskIdentifier) as
            | TaskMonitorRecord
            | undefined,
        queryMissionStatus: async (missionIdentifier: string) =>
          await this.host.runtime.controller.queryMissionStatus(missionIdentifier),
        mapMissionStatus: (missionStatus) =>
          mapMissionStatus(
            missionStatus as {
              summary?: { status?: string } | null;
              taskChain?: { tasks: Array<{ status: string }> } | null;
            },
          ),
        isTerminalStatus: (status) =>
          this.host.isTerminalStatusForMonitor(status as PublicTaskStatus),
        captureAuthoritativeResult: async (record) =>
          await this.host.captureAuthoritativeForMonitor(record),
        emitTaskFinished: (event) => {
          this.host.emit({
            eventType: "task-finished",
            taskIdentifier: event.taskIdentifier,
            status: event.status as PublicTaskStatus,
            revision: event.revision,
            idempotencyId: this.host.nextEventIdempotencyId(),
          });
        },
        emitTaskStatus: (event) => {
          this.host.emit({
            eventType: "task-status",
            taskIdentifier: event.taskIdentifier,
            status: event.status as PublicTaskStatus,
            revision: event.revision,
            idempotencyId: this.host.nextEventIdempotencyId(),
          });
        },
        touchInstructionHeartbeat: (record) => {
          const link = (record as unknown as {
            instructionLink?: { instructionIdentifier: string } | null;
          }).instructionLink;
          if (link === undefined || link === null) return;
          void this.host.getInstructionWindowStore()
            .then((store) => store.markHeartbeat(link.instructionIdentifier))
            .catch(() => undefined);
        },
        releaseInstructionSlot: async (record, status) => {
          await this.host.releaseInstructionSlotForMonitor(
            record,
            status as PublicTaskStatus,
          );
        },
        createInterval: (callback, milliseconds) => {
          const timer = setInterval(callback, milliseconds);
          timer.unref?.();
          return timer;
        },
        clearInterval: (timer) => {
          clearInterval(timer as NodeJS.Timeout);
        },
        trackPoll: (promise) => {
          this.host.trackPollForMonitor(promise);
        },
      });
    }
    return this.taskStatusMonitorServiceInstance;
  }
}
