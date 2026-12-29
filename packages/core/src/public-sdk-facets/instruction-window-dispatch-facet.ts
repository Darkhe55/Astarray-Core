/**
 * 指令窗口派发服务装配子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 getInstructionWindowDispatchService（行为逐字保留）：首次调用时以原始回调集合构造 InstructionWindowDispatchService 并缓存。
 * 宿主端口：状态目录/指令窗口存储/派发锁/排队任务队列与持久化 rollup 关联读写；prompt 提交仍经 runtime.controller.handleUserMessage，
 * 事件广播经 host.emit 并带 nextEventIdempotencyId。
 */
import type { MainController } from "../orchestration/main-controller.js";
import { InstructionWindowDispatchService } from "../orchestration/instruction-window-dispatch-service.js";
import type { InstructionWindowStorePort, InstructionWindowTaskRecord } from "../orchestration/instruction-window-dispatch-service.js";
import type { InstructionWindowStore } from "../orchestration/instruction-window-store.js";
import type { PublicAstarrayEvent, PublicTaskStatus } from "../public-sdk-types.js";

type RollupLinkIntent = { readonly waitingMissionIdentifier: string; readonly reviewRound: number };

export interface InstructionWindowDispatchFacetHost {
  readonly stateDirectory: string | null;
  readonly runtime: { readonly controller: MainController };
  getInstructionWindowStore(): Promise<InstructionWindowStore>;
  createPublicError(errorCode: string, message: string): Error;
  readonly queuedTaskIdentifiers: string[];
  findDispatchTaskRecord(taskIdentifier: string): unknown;
  listDispatchTaskEntries(): unknown;
  emit(event: PublicAstarrayEvent): void;
  nextEventIdempotencyId(): string;
  startDispatchTaskMonitor(taskIdentifier: string): void;
  readPersistedRollupLinkIntents(): Promise<Record<string, RollupLinkIntent>>;
  writePersistedRollupLinkIntents(intents: Record<string, RollupLinkIntent>): Promise<void>;
  acquireDispatchLock(): boolean;
  releaseDispatchLock(): void;
}

export class InstructionWindowDispatchFacet {
  private instructionWindowDispatchServiceInstance: InstructionWindowDispatchService | null = null;
  constructor(private readonly host: InstructionWindowDispatchFacetHost) {}

getInstructionWindowDispatchService(): InstructionWindowDispatchService {
    if (this.instructionWindowDispatchServiceInstance === null) {
      this.instructionWindowDispatchServiceInstance =
        new InstructionWindowDispatchService({
          isWindowEnabled: () => this.host.stateDirectory !== null,
          getStore: async () =>
            (await this.host.getInstructionWindowStore()) as unknown as InstructionWindowStorePort,
          createPublicError: (errorCode: string, message: string) =>
            this.host.createPublicError(errorCode, message),
          shiftQueuedTask: () => this.host.queuedTaskIdentifiers.shift(),
          removeQueuedTask: (taskIdentifier: string) => {
            const queueIndex = this.host.queuedTaskIdentifiers.indexOf(taskIdentifier);
            if (queueIndex < 0) return false;
            this.host.queuedTaskIdentifiers.splice(queueIndex, 1);
            return true;
          },
          findTaskRecord: (taskIdentifier: string) =>
            this.host.findDispatchTaskRecord(taskIdentifier) as
              | InstructionWindowTaskRecord
              | undefined,
          listTaskEntries: () =>
            this.host.listDispatchTaskEntries() as unknown as Array<
              readonly [string, InstructionWindowTaskRecord]
            >,
          emitTaskStatus: (event) => {
            this.host.emit({
              eventType: "task-status",
              taskIdentifier: event.taskIdentifier,
              status: event.status as PublicTaskStatus,
              revision: event.revision,
              idempotencyId: this.host.nextEventIdempotencyId(),
            });
          },
          emitTaskFinished: (event) => {
            this.host.emit({
              eventType: "task-finished",
              taskIdentifier: event.taskIdentifier,
              status: event.status as PublicTaskStatus,
              revision: event.revision,
              idempotencyId: this.host.nextEventIdempotencyId(),
            });
          },
          startTaskMonitor: (taskIdentifier: string) => {
            this.host.startDispatchTaskMonitor(taskIdentifier);
          },
          findPersistedRollupLinkIntent: async (taskIdentifier) =>
            await this.host.readPersistedRollupLinkIntents().then((map) => map[taskIdentifier] ?? null),
          deletePersistedRollupLinkIntent: async (taskIdentifier) => {
            const map = await this.host.readPersistedRollupLinkIntents();
            if (!(taskIdentifier in map)) return;
            delete map[taskIdentifier];
            await this.host.writePersistedRollupLinkIntents(map);
          },
          submitPrompt: async (input) => {
            const snapshot = input.queuedSubmission;
            // 与 submitPromptToController 同一展开口径：把排队快照恢复进 handleUserMessage。
            const agentIdentityProfile =
              snapshot?.targetAgentInstanceIdentifier === undefined
                ? undefined
                : {
                    agentInstanceIdentifier: snapshot.targetAgentInstanceIdentifier,
                    displayName: snapshot.targetAgentDisplayName ?? null,
                    hierarchyLevel: snapshot.targetAgentHierarchyLevel ?? 1,
                    parentAgentInstanceIdentifier: snapshot.targetAgentParentIdentifier ?? null,
                    isUserCreated: (snapshot.targetAgentParentIdentifier ?? null) === null,
                  };
            return await this.host.runtime.controller.handleUserMessage(input.prompt, {
              sessionIdentifier: input.sessionId,
              ...(snapshot?.allowedToolNames === undefined
                ? {}
                : { requestedDelegatedToolNames: snapshot.allowedToolNames }),
              ...(snapshot?.thinkingIntensity === undefined
                ? {}
                : { thinkingIntensity: snapshot.thinkingIntensity }),
              ...(snapshot?.projectIdentifier === undefined
                ? {}
                : { projectIdentifier: snapshot.projectIdentifier }),
              ...(snapshot?.conversationIdentifier === undefined
                ? {}
                : { conversationIdentifier: snapshot.conversationIdentifier }),
              ...(snapshot?.workspaceRootPath === undefined
                ? {}
                : { workspaceRootPath: snapshot.workspaceRootPath }),
              ...(snapshot?.targetAgentInstanceIdentifier === undefined
                ? {}
                : { targetAgentInstanceIdentifier: snapshot.targetAgentInstanceIdentifier }),
              ...(snapshot?.goalIdentifier === undefined
                ? {}
                : { goalIdentifier: snapshot.goalIdentifier }),
              ...(snapshot?.origin === undefined ? {} : { origin: snapshot.origin }),
              ...(snapshot?.responsibleSecondaryAgentInstanceId === undefined
                ? {}
                : { responsibleSecondaryAgentInstanceId: snapshot.responsibleSecondaryAgentInstanceId }),
              ...(snapshot?.assignedFileList === undefined
                ? {}
                : { assignedFileList: snapshot.assignedFileList }),
              ...(snapshot?.executionPath === undefined
                ? {}
                : { executionPath: snapshot.executionPath }),
              ...(snapshot?.excludeToolNames === undefined
                ? {}
                : { excludeToolNames: snapshot.excludeToolNames }),
              ...(input.rollupLinkIntent !== undefined || snapshot?.rollupLinkIntent !== undefined
                ? { rollupLinkIntent: (input.rollupLinkIntent ?? snapshot?.rollupLinkIntent)! }
                : {}),
              ...(agentIdentityProfile === undefined ? {} : { agentIdentityProfile }),
            });
          },
          acquireDispatchLock: () => this.host.acquireDispatchLock(),
          releaseDispatchLock: () => {
            this.host.releaseDispatchLock();
          },
        });
    }
    return this.instructionWindowDispatchServiceInstance;
  }
}
