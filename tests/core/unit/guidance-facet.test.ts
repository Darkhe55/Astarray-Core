/**
 * P2 续（2026-11-29）：指导子门面的反例。
 */
import { describe, expect, it, vi } from "vitest";

import { GuidanceFacet, type GuidanceFacetHost } from "../../../packages/core/src/public-sdk-facets/guidance-facet.js";

function buildHost(overrides: Partial<GuidanceFacetHost> = {}) {
  const journalEntries: unknown[] = [];
  const memoryEntries: unknown[] = [];
  const recordedSubmissions: unknown[] = [];
  const controlQueue = {
    enqueueControlGuidance: vi.fn(() => ({
      status: "accepted",
      behaviorTier: "safe-point-guidance",
      reasons: [],
      isDuplicateDelivery: false,
    })),
    listGuidanceStatus: vi.fn(() => memoryEntries as never[]),
  };
  const submissionJournal = {
    recordSubmission: vi.fn(async (entry) => {
      recordedSubmissions.push(entry);
    }),
    readAllStrict: vi.fn(async () => journalEntries as never[]),
  };
  const changeIntentController = {
    applyChange: vi.fn(() => ({
      status: "accepted",
      guidanceIdentifier: "guide-change-1",
      changeIntent: "append",
      newTaskSequenceRevision: null,
      invalidatedArtifactIdentifiers: [],
      invalidatedAcceptanceEntryIdentifiers: [],
      isDuplicateDelivery: false,
      reasons: [],
      clarificationQuestion: null,
      historyEntryCount: 0,
    })),
    snapshot: vi.fn(() => ({ entries: [] })),
    readHistory: vi.fn(() => [
      {
        taskIdentifier: "task-1",
        taskSequenceRevision: 2,
        guidanceIdentifier: "guide-change-1",
        guidanceRevision: 1,
        changeIntent: "append",
        instructionText: "补充",
        appliedAtIso: "2026-11-29T10:00:00.000Z",
        invalidatedArtifactIdentifiers: [],
        invalidatedAcceptanceEntryIdentifiers: [],
      },
    ]),
    isCompletionDeclarationStillValid: vi.fn(() => true),
  };
  const changeIntentJournal = { write: vi.fn(async () => undefined) };
  const taskSequenceInsertion = {
    insertTask: vi.fn(async () => ({ revision: 9 })),
  };
  let sequenceCounter = 0;
  const host: GuidanceFacetHost = {
    assertOpen: vi.fn(),
    requireAuthenticatedUserId: () => "user-1",
    nextGuidanceSequence: () => {
      sequenceCounter += 1;
      return sequenceCounter;
    },
    createPublicError: (errorCode, message) => {
      const error = new Error(message);
      (error as Error & { errorCode?: string }).errorCode = errorCode;
      return error;
    },
    nowIso: () => "2026-11-29T10:00:00.000Z",
    controlQueue: controlQueue as never,
    submissionJournal: submissionJournal as never,
    changeIntentController: changeIntentController as never,
    changeIntentJournal: changeIntentJournal as never,
    taskSequenceInsertion: taskSequenceInsertion as never,
    ...overrides,
  };
  return {
    host,
    controlQueue,
    submissionJournal,
    recordedSubmissions,
    journalEntries,
    memoryEntries,
    changeIntentController,
    taskSequenceInsertion,
  };
}

const baseInput = {
  missionIdentifier: "mission-1",
  taskIdentifier: "task-1",
  instructionText: "  请先跑测试  ",
};

describe("P2 续：指导子门面", () => {
  it("① 空指导文本 ⇒ invalid-arguments（不触达队列）", async () => {
    const { host, controlQueue } = buildHost();
    const facet = new GuidanceFacet(host);
    await expect(
      facet.submitRuntimeGuidance({ ...baseInput, instructionText: "   " }),
    ).rejects.toMatchObject({ errorCode: "invalid-arguments" });
    expect(controlQueue.enqueueControlGuidance).not.toHaveBeenCalled();
  });

  it("② 受理 ⇒ 事件含任务范围、序号递增、日志记 queued", async () => {
    const { host, controlQueue, recordedSubmissions } = buildHost();
    const facet = new GuidanceFacet(host);
    const result = await facet.submitRuntimeGuidance(baseInput);
    expect(result).toMatchObject({
      status: "accepted",
      behaviorTier: "safe-point-guidance",
      submittedAtIso: "2026-11-29T10:00:00.000Z",
    });
    const enqueueInput = (controlQueue.enqueueControlGuidance as unknown as { mock: { calls: unknown[][] } })
      .mock.calls[0]?.[0] as { event: { sequence: number; instructionText: string; scope: { taskIdentifier: string } } };
    expect(enqueueInput.event.instructionText).toBe("请先跑测试");
    expect(enqueueInput.event.scope.taskIdentifier).toBe("task-1");
    expect(enqueueInput.event.sequence).toBe(1);
    expect(recordedSubmissions[0]).toMatchObject({ status: "queued", appliedAtIso: null });
  });

  it("③ record-only 档 ⇒ 日志直接 applied（延迟 0、状态已知）", async () => {
    const { host, recordedSubmissions } = buildHost();
    const facet = new GuidanceFacet(host);
    await facet.submitRuntimeGuidance({ ...baseInput, behaviorTier: "record-only" });
    expect(recordedSubmissions[0]).toMatchObject({
      status: "applied",
      appliedAtIso: "2026-11-29T10:00:00.000Z",
      latencyMilliseconds: 0,
      isApplicationStatusKnown: true,
    });
  });

  it("④ 拒绝状态 ⇒ 不写日志（未受理不落盘）", async () => {
    const controlQueue = {
      enqueueControlGuidance: vi.fn(() => ({
        status: "rejected",
        behaviorTier: "safe-point-guidance",
        reasons: ["队列已满"],
        isDuplicateDelivery: false,
      })),
      listGuidanceStatus: vi.fn(() => []),
    };
    const { host, recordedSubmissions } = buildHost({ controlQueue: controlQueue as never });
    const facet = new GuidanceFacet(host);
    const result = await facet.submitRuntimeGuidance(baseInput);
    expect(result.reasons).toEqual(["队列已满"]);
    expect(recordedSubmissions).toHaveLength(0);
  });

  it("⑤ 状态查询：日志 + 内存合并、按提交时间排序、可按 id 过滤；日志损坏上抛", async () => {
    const journalEntries = [
      {
        guidanceIdentifier: "guide-a",
        guidanceRevision: 1,
        behaviorTier: "safe-point-guidance",
        missionIdentifier: "mission-1",
        taskIdentifier: "task-1",
        status: "queued",
        submittedAtIso: "2026-11-29T10:01:00.000Z",
        appliedAtIso: null,
        latencyMilliseconds: null,
        dropReason: null,
        isApplicationStatusKnown: false,
      },
    ];
    const memoryEntries = [
      {
        guidanceIdentifier: "guide-a",
        guidanceRevision: 1,
        behaviorTier: "safe-point-guidance",
        missionIdentifier: "mission-1",
        taskIdentifier: "task-1",
        status: "applied",
        submittedAtIso: "2026-11-29T10:01:00.000Z",
        appliedAtIso: "2026-11-29T10:01:01.000Z",
        latencyMilliseconds: 1000,
        dropReason: null,
        isApplicationStatusKnown: false,
      },
      {
        guidanceIdentifier: "guide-b",
        guidanceRevision: 1,
        behaviorTier: "safe-point-guidance",
        missionIdentifier: "mission-1",
        taskIdentifier: null,
        status: "queued",
        submittedAtIso: "2026-11-29T10:00:30.000Z",
        appliedAtIso: null,
        latencyMilliseconds: null,
        dropReason: null,
        isApplicationStatusKnown: false,
      },
    ];
    const { host } = buildHost();
    (host.submissionJournal.readAllStrict as unknown as () => Promise<unknown[]>) = async () => journalEntries;
    (host.controlQueue.listGuidanceStatus as unknown as () => unknown[]) = () => memoryEntries;
    const facet = new GuidanceFacet(host);
    const all = await facet.queryGuidanceStatus();
    expect(all.map((entry) => entry.guidanceIdentifier)).toEqual(["guide-b", "guide-a"]);
    /** 内存队列优先：guide-a 覆盖为 applied 且状态已知。 */
    expect(all.find((entry) => entry.guidanceIdentifier === "guide-a")).toMatchObject({
      status: "applied",
      isApplicationStatusKnown: true,
    });
    const filtered = await facet.queryGuidanceStatus({ guidanceIdentifier: "guide-b" });
    expect(filtered).toHaveLength(1);

    const brokenHost = buildHost();
    (brokenHost.host.submissionJournal.readAllStrict as unknown as () => Promise<unknown[]>) = async () => {
      throw new Error("journal-corrupted");
    };
    await expect(new GuidanceFacet(brokenHost.host).queryGuidanceStatus()).rejects.toThrow(
      "journal-corrupted",
    );
  });

  it("⑥ 变更：new-task 无插入目标 ⇒ needs-clarification；有目标 ⇒ 插入并记 revision", async () => {
    const { host, taskSequenceInsertion } = buildHost();
    const facet = new GuidanceFacet(host);
    const clarification = await facet.submitGuidanceChange({
      ...baseInput,
      changeIntent: "new-task",
      requestedTaskSequenceRevision: 3,
      newTaskIdentifier: "task-new",
    });
    expect(clarification.status).toBe("needs-clarification");
    expect(clarification.reasons[0]).toContain("needs-clarification");

    const inserted = await facet.submitGuidanceChange({
      ...baseInput,
      changeIntent: "new-task",
      requestedTaskSequenceRevision: 3,
      newTaskIdentifier: "task-new",
      insertionTarget: {
        ownerAgentInstanceId: "secondary-1",
        sequenceId: "seq-1",
        expectedSequenceRevision: 3,
      },
    });
    expect(inserted.insertedSequenceRevision).toBe(9);
    expect(taskSequenceInsertion.insertTask).toHaveBeenCalledTimes(1);
    const insertInput = (taskSequenceInsertion.insertTask as unknown as { mock: { calls: unknown[][] } })
      .mock.calls[0]?.[0] as { actor: { actorId: string }; anchor: { predecessorTaskIds: string[] } };
    expect(insertInput.actor.actorId).toBe("user-1");
    expect(insertInput.anchor.predecessorTaskIds).toEqual([]);
  });

  it("⑦ 变更：插入失败 ⇒ rejected 且原因带 task-insertion-failed（不半成功）", async () => {
    const taskSequenceInsertion = {
      insertTask: vi.fn(async () => {
        throw new Error("revision-conflict");
      }),
    };
    const { host, changeIntentController } = buildHost({
      taskSequenceInsertion: taskSequenceInsertion as never,
    });
    const facet = new GuidanceFacet(host);
    const result = await facet.submitGuidanceChange({
      ...baseInput,
      changeIntent: "new-task",
      requestedTaskSequenceRevision: 3,
      newTaskIdentifier: "task-new",
      insertionTarget: {
        ownerAgentInstanceId: "secondary-1",
        sequenceId: "seq-1",
        expectedSequenceRevision: 3,
      },
    });
    expect(result.status).toBe("rejected");
    expect(result.reasons[0]).toContain("task-insertion-failed");
    expect(changeIntentController.applyChange).not.toHaveBeenCalled();
  });

  it("⑧ 变更历史映射 + 完成声明有效性透传 + 关闭态拒绝", async () => {
    const { host, changeIntentController } = buildHost();
    const facet = new GuidanceFacet(host);
    const history = await facet.queryGuidanceChangeHistory("task-1");
    expect(history[0]).toMatchObject({ guidanceIdentifier: "guide-change-1", taskSequenceRevision: 2 });
    expect(
      await facet.isTaskCompletionDeclarationStillValid({
        taskIdentifier: "task-1",
        declaredTaskSequenceRevision: 1,
      }),
    ).toBe(true);
    expect(changeIntentController.isCompletionDeclarationStillValid).toHaveBeenCalledWith({
      taskIdentifier: "task-1",
      declaredTaskSequenceRevision: 1,
    });

    const closed = buildHost({
      assertOpen: () => {
        throw new Error("application-closed");
      },
    });
    await expect(
      new GuidanceFacet(closed.host).queryGuidanceChangeHistory("task-1"),
    ).rejects.toThrow("application-closed");
    expect(closed.changeIntentController.readHistory).not.toHaveBeenCalled();
  });
});
