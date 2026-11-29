/**
 * P2 续（2026-11-29）：**运行中指导子门面**。
 *
 * 从 `public-sdk.ts` 抽出五个指导方法：
 * - `submitRuntimeGuidance`（写队列 + 提交日志）；
 * - `queryGuidanceStatus`（内存队列优先；日志严格读取，损坏显式失败）；
 * - `submitGuidanceChange`（含 new-task 插入与任务序列修订）；
 * - `queryGuidanceChangeHistory`；
 * - `isTaskCompletionDeclarationStillValid`。
 *
 * 行为逐字保留（错误码/文案/顺序）；宿主以窄接口注入队列、日志、控制器与身份。
 */
import { createHash } from "node:crypto";

import { buildRuntimeGuidanceEvent } from "../runtime-guidance/runtime-guidance.js";
import type {
  RuntimeGuidanceEvent,
} from "../runtime-guidance/runtime-guidance.js";
import type { GuidanceStatusEntry } from "../runtime-guidance/guidance-control-queue.js";
import type { GuidanceSubmissionJournalEntry } from "../runtime-guidance/guidance-submission-journal.js";
import type {
  GuidanceChangeDecision,
  GuidanceChangeHistoryEntry,
  GuidanceChangeIntentState,
} from "../runtime-guidance/guidance-change-intent.js";
import type {
  PublicGuidanceChangeHistoryEntry,
  PublicGuidanceChangeResult,
  PublicGuidanceStatusEntry,
  PublicGuidanceSubmissionResult,
} from "../public-sdk-types.js";

export interface GuidanceFacetHost {
  assertOpen(): void;
  requireAuthenticatedUserId(): string;
  /** 每个来源的指导序号（单调递增；门面持有计数）。 */
  nextGuidanceSequence(sequenceKey: string): number;
  createPublicError(errorCode: string, message: string): Error;
  nowIso(): string;
  readonly controlQueue: {
    enqueueControlGuidance(input: {
      event: RuntimeGuidanceEvent;
      target: {
        missionIdentifier: string;
        taskIdentifier: string | null;
        resourceIdentifier: string | null;
      };
      nowIso: string;
    }): {
      status: string;
      behaviorTier: RuntimeGuidanceEvent["behaviorTier"];
      reasons: readonly string[];
      isDuplicateDelivery: boolean;
    };
    listGuidanceStatus(): GuidanceStatusEntry[];
  };
  readonly submissionJournal: {
    recordSubmission(entry: {
      guidanceIdentifier: string;
      guidanceRevision: number;
      behaviorTier: RuntimeGuidanceEvent["behaviorTier"];
      missionIdentifier: string;
      taskIdentifier: string | null;
      status: "queued" | "applied" | "superseded" | "dropped";
      submittedAtIso: string;
      appliedAtIso: string | null;
      latencyMilliseconds: number | null;
      dropReason: string | null;
      isApplicationStatusKnown: boolean;
    }): Promise<void>;
    readAllStrict(): Promise<GuidanceSubmissionJournalEntry[]>;
  };
  readonly changeIntentController: {
    applyChange(input: {
      guidanceIdentifier: string;
      guidanceRevision: number;
      changeIntent: "append" | "revise" | "new-task" | null;
      targetTaskIdentifier: string | null;
      newTaskIdentifier: string | null;
      instructionText: string;
      requestedTaskSequenceRevision: number;
      derivedTaskPriorityTier: number;
      invalidatedArtifactIdentifiers?: string[];
      invalidatedAcceptanceEntryIdentifiers?: string[];
      sourceKind: "authenticated-user";
      sourceIdentifier: string;
    }): GuidanceChangeDecision;
    snapshot(): GuidanceChangeIntentState;
    readHistory(taskIdentifier: string): GuidanceChangeHistoryEntry[];
    isCompletionDeclarationStillValid(input: {
      taskIdentifier: string;
      declaredTaskSequenceRevision: number;
    }): boolean;
  };
  readonly changeIntentJournal: {
    write(state: GuidanceChangeIntentState): Promise<void>;
  };
  readonly taskSequenceInsertion: {
    insertTask(input: {
      ownerAgentInstanceId: string;
      actor: { sourceKind: "user"; actorId: string };
      sequenceId: string;
      expectedRevision: number;
      task: {
        taskId: string;
        title: string;
        priorityTier: number;
        externalReference: string;
      };
      anchor: {
        predecessorTaskIds: string[];
        successorTaskIds: string[];
      };
    }): Promise<{ revision: number }>;
  };
}

export class GuidanceFacet {
  constructor(private readonly host: GuidanceFacetHost) {}

  async submitRuntimeGuidance(input: {
    missionIdentifier: string;
    taskIdentifier: string;
    instructionText: string;
    behaviorTier?: PublicGuidanceSubmissionResult["behaviorTier"];
    expiresAtIso?: string | null;
    sourceKind?: "authenticated-user" | "file-task-observation";
  }): Promise<PublicGuidanceSubmissionResult> {
    this.host.assertOpen();
    const instructionText = input.instructionText.trim();
    if (instructionText === "") {
      throw this.host.createPublicError("invalid-arguments", "指导文本为空，拒绝提交");
    }
    const sourceKind = input.sourceKind ?? "authenticated-user";
    const sourceIdentifier =
      sourceKind === "authenticated-user"
        ? this.host.requireAuthenticatedUserId()
        : "local-observation";
    const sequenceKey = sourceKind + "|" + sourceIdentifier;
    const sequence = this.host.nextGuidanceSequence(sequenceKey);
    const submittedAtIso = this.host.nowIso();
    const event = buildRuntimeGuidanceEvent({
      guidanceIdentifier:
        "guide-" +
        createHash("sha256")
          .update(
            [input.missionIdentifier, input.taskIdentifier, instructionText, String(sequence)].join("|"),
            "utf8",
          )
          .digest("hex")
          .slice(0, 12),
      guidanceRevision: 1,
      sequence,
      sourceKind,
      sourceIdentifier,
      issuedAtIso: submittedAtIso,
      expiresAtIso: input.expiresAtIso ?? null,
      behaviorTier: input.behaviorTier ?? "safe-point-guidance",
      scope: {
        scopeKind: "task",
        missionIdentifier: input.missionIdentifier,
        taskIdentifier: input.taskIdentifier,
        resourceIdentifier: null,
      },
      instructionText,
    });
    const result = this.host.controlQueue.enqueueControlGuidance({
      event,
      target: {
        missionIdentifier: input.missionIdentifier,
        taskIdentifier: input.taskIdentifier,
        resourceIdentifier: null,
      },
      nowIso: submittedAtIso,
    });
    if (result.status !== "rejected") {
      // 提交必须落盘后才算受理：保证另一个进程/CLI 能查到接收状态。
      await this.host.submissionJournal.recordSubmission({
        guidanceIdentifier: event.guidanceIdentifier,
        guidanceRevision: event.guidanceRevision,
        behaviorTier: event.behaviorTier,
        missionIdentifier: input.missionIdentifier,
        taskIdentifier: input.taskIdentifier,
        status: event.behaviorTier === "record-only" ? "applied" : "queued",
        submittedAtIso,
        appliedAtIso: event.behaviorTier === "record-only" ? submittedAtIso : null,
        latencyMilliseconds: event.behaviorTier === "record-only" ? 0 : null,
        dropReason: null,
        isApplicationStatusKnown: event.behaviorTier === "record-only",
      });
    }
    return {
      status: result.status as PublicGuidanceSubmissionResult["status"],
      guidanceIdentifier: event.guidanceIdentifier,
      guidanceRevision: event.guidanceRevision,
      behaviorTier: result.behaviorTier,
      reasons: [...result.reasons],
      isDuplicateDelivery: result.isDuplicateDelivery,
      submittedAtIso,
    };
  }

  /**
   * 查看指导接收/应用状态（含安全点应用延迟）。
   * 内存队列（本进程）优先；其余来自跨进程状态日志，未回写时如实标注未知。
   */
  async queryGuidanceStatus(input?: {
    guidanceIdentifier?: string;
  }): Promise<PublicGuidanceStatusEntry[]> {
    this.host.assertOpen();
    const keyOf = (entry: {
      guidanceIdentifier: string;
      guidanceRevision: number;
    }): string => entry.guidanceIdentifier + "@" + String(entry.guidanceRevision);
    const merged = new Map<string, PublicGuidanceStatusEntry>();
    /**
     * RELIABILITY-01（2026-10-10）：日志损坏必须**显式失败**（不静默返回空日志）。
     */
    for (const journalEntry of await this.host.submissionJournal.readAllStrict()) {
      merged.set(keyOf(journalEntry), { ...journalEntry });
    }
    for (const memoryEntry of this.host.controlQueue.listGuidanceStatus()) {
      merged.set(keyOf(memoryEntry), {
        ...memoryEntry,
        isApplicationStatusKnown: true,
      });
    }
    const entries = [...merged.values()].sort((left, right) =>
      left.submittedAtIso.localeCompare(right.submittedAtIso),
    );
    if (input?.guidanceIdentifier === undefined) {
      return entries.map((entry) => ({ ...entry }));
    }
    return entries
      .filter((entry) => entry.guidanceIdentifier === input.guidanceIdentifier)
      .map((entry) => ({ ...entry }));
  }

  async submitGuidanceChange(input: {
    missionIdentifier: string;
    taskIdentifier: string | null;
    instructionText: string;
    changeIntent: "append" | "revise" | "new-task" | null;
    requestedTaskSequenceRevision: number;
    newTaskIdentifier?: string | null;
    derivedTaskPriorityTier?: number;
    invalidatedArtifactIdentifiers?: string[];
    invalidatedAcceptanceEntryIdentifiers?: string[];
    behaviorTier?: PublicGuidanceSubmissionResult["behaviorTier"];
    insertionTarget?: {
      ownerAgentInstanceId: string;
      sequenceId: string;
      expectedSequenceRevision: number;
      predecessorTaskIds?: string[];
      successorTaskIds?: string[];
    } | null;
    insertionTaskTitle?: string | null;
  }): Promise<PublicGuidanceChangeResult> {
    this.host.assertOpen();
    const guidanceIdentifier =
      "guide-change-" +
      createHash("sha256")
        .update(
          [
            input.missionIdentifier,
            input.taskIdentifier ?? "",
            input.changeIntent ?? "unclear",
            input.instructionText,
            String(input.requestedTaskSequenceRevision),
            input.newTaskIdentifier ?? "",
          ].join("|"),
          "utf8",
        )
        .digest("hex")
        .slice(0, 12);
    let insertedSequenceRevision: number | null = null;
    if (input.changeIntent === "new-task") {
      if (input.insertionTarget === null || input.insertionTarget === undefined) {
        return {
          status: "needs-clarification",
          guidanceIdentifier,
          changeIntent: "new-task",
          newTaskSequenceRevision: null,
          invalidatedArtifactIdentifiers: [],
          invalidatedAcceptanceEntryIdentifiers: [],
          isDuplicateDelivery: false,
          reasons: [
            "needs-clarification: 新建任务必须指定所属次级与任务序列（插入偏序集）",
          ],
          clarificationQuestion:
            "新任务应插入哪个次级 agentInstanceId 的哪个任务序列？观察到的序列 revision 是多少？",
          historyEntryCount: 0,
          insertedSequenceRevision: null,
        };
      }
      if (
        input.newTaskIdentifier !== null &&
        input.newTaskIdentifier !== undefined &&
        input.newTaskIdentifier.trim() !== ""
      ) {
        try {
          const insertedDocument = await this.host.taskSequenceInsertion.insertTask({
            ownerAgentInstanceId: input.insertionTarget.ownerAgentInstanceId,
            actor: {
              sourceKind: "user",
              actorId: this.host.requireAuthenticatedUserId(),
            },
            sequenceId: input.insertionTarget.sequenceId,
            expectedRevision: input.insertionTarget.expectedSequenceRevision,
            task: {
              taskId: input.newTaskIdentifier,
              title: input.insertionTaskTitle ?? input.instructionText.slice(0, 120),
              priorityTier: input.derivedTaskPriorityTier ?? 0,
              externalReference: guidanceIdentifier,
            },
            anchor: {
              predecessorTaskIds: input.insertionTarget.predecessorTaskIds ?? [],
              successorTaskIds: input.insertionTarget.successorTaskIds ?? [],
            },
          });
          insertedSequenceRevision = insertedDocument.revision;
        } catch (error) {
          return {
            status: "rejected",
            guidanceIdentifier,
            changeIntent: "new-task",
            newTaskSequenceRevision: null,
            invalidatedArtifactIdentifiers: [],
            invalidatedAcceptanceEntryIdentifiers: [],
            isDuplicateDelivery: false,
            reasons: ["task-insertion-failed: " + (error as Error).message],
            clarificationQuestion: null,
            historyEntryCount: 0,
            insertedSequenceRevision: null,
          };
        }
      }
    }

    const decision = this.host.changeIntentController.applyChange({
      guidanceIdentifier,
      guidanceRevision: 1,
      changeIntent: input.changeIntent,
      targetTaskIdentifier: input.taskIdentifier,
      newTaskIdentifier: input.newTaskIdentifier ?? null,
      instructionText: input.instructionText,
      requestedTaskSequenceRevision: input.requestedTaskSequenceRevision,
      derivedTaskPriorityTier: input.derivedTaskPriorityTier ?? 1,
      invalidatedArtifactIdentifiers: input.invalidatedArtifactIdentifiers,
      invalidatedAcceptanceEntryIdentifiers:
        input.invalidatedAcceptanceEntryIdentifiers,
      sourceKind: "authenticated-user",
      sourceIdentifier: this.host.requireAuthenticatedUserId(),
    });
    await this.host.changeIntentJournal.write(
      this.host.changeIntentController.snapshot(),
    );
    if (decision.status === "accepted" && input.taskIdentifier !== null) {
      await this.submitRuntimeGuidance({
        missionIdentifier: input.missionIdentifier,
        taskIdentifier: input.taskIdentifier,
        instructionText: input.instructionText,
        behaviorTier: input.behaviorTier ?? "safe-point-guidance",
      });
    }
    return {
      status: decision.status,
      guidanceIdentifier: decision.guidanceIdentifier,
      changeIntent: decision.changeIntent,
      newTaskSequenceRevision: decision.newTaskSequenceRevision,
      insertedSequenceRevision,
      invalidatedArtifactIdentifiers: [...decision.invalidatedArtifactIdentifiers],
      invalidatedAcceptanceEntryIdentifiers: [
        ...decision.invalidatedAcceptanceEntryIdentifiers,
      ],
      isDuplicateDelivery: decision.isDuplicateDelivery,
      reasons: [...decision.reasons],
      clarificationQuestion: decision.clarificationQuestion,
      historyEntryCount: decision.historyEntryCount,
    };
  }

  /** 任务变更历史（追加/修订保留历史，供审计与旧声明核对）。 */
  async queryGuidanceChangeHistory(
    taskIdentifier: string,
  ): Promise<PublicGuidanceChangeHistoryEntry[]> {
    this.host.assertOpen();
    return this.host.changeIntentController.readHistory(taskIdentifier).map((entry) => ({
      taskIdentifier: entry.taskIdentifier,
      taskSequenceRevision: entry.taskSequenceRevision,
      guidanceIdentifier: entry.guidanceIdentifier,
      guidanceRevision: entry.guidanceRevision,
      changeIntent: entry.changeIntent,
      instructionText: entry.instructionText,
      appliedAtIso: entry.appliedAtIso,
      invalidatedArtifactIdentifiers: [...entry.invalidatedArtifactIdentifiers],
      invalidatedAcceptanceEntryIdentifiers: [
        ...entry.invalidatedAcceptanceEntryIdentifiers,
      ],
    }));
  }

  /** 旧完成声明（revision 落后于当前）在指导变更使 revision 变化后失效。 */
  async isTaskCompletionDeclarationStillValid(input: {
    taskIdentifier: string;
    declaredTaskSequenceRevision: number;
  }): Promise<boolean> {
    this.host.assertOpen();
    return this.host.changeIntentController.isCompletionDeclarationStillValid(input);
  }
}
