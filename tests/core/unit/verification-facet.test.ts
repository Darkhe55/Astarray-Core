/**
 * P2 续（2026-11-29）：人工核验子门面的反例。
 */
import { describe, expect, it, vi } from "vitest";

import { VerificationFacet, type VerificationFacetHost } from "../../../packages/core/src/public-sdk-facets/verification-facet.js";

function buildHost(overrides: Partial<VerificationFacetHost> = {}) {
  const humanVerificationController = {
    listDeferredVerificationTasks: vi.fn(async (owner: string) =>
      owner === "agent-a"
        ? [
            {
              taskIdentifier: "task-2",
              contextNodeIdentifier: "node-2",
              contextGraphRevision: 3,
              humanSteps: ["确认部署"],
              risks: ["误删"],
              artifactOrCommitReferences: ["commit-abc"],
              automaticTestReferences: ["npm test"],
              createdAtIso: "2026-11-29T10:02:00.000Z",
              closureCapsuleHash: "hash-2",
            },
            {
              taskIdentifier: "task-1",
              contextNodeIdentifier: "node-1",
              contextGraphRevision: 3,
              humanSteps: [],
              risks: [],
              artifactOrCommitReferences: [],
              automaticTestReferences: [],
              createdAtIso: "2026-11-29T10:01:00.000Z",
              closureCapsuleHash: "hash-1",
            },
          ]
        : [],
    ),
    readDeferredVerificationTask: vi.fn(async () => ({
      taskIdentifier: "task-1",
      contextNodeIdentifier: "node-1",
      contextGraphRevision: 2,
      closureCapsuleHash: "hash-1",
    })),
    recordUserAcceptance: vi.fn(async () => ({ acceptanceIdentifier: "acc-1" })),
    recordUserRejection: vi.fn(async () => ({ reopenedNodeIdentifiers: ["node-1"] })),
  };
  const contextClosureCapsuleStore = {
    listCapsules: vi.fn(async () => [{ contentHash: "hash-1", missionId: "mission-1" }]),
  };
  const contextGraphStore = {
    readGraph: vi.fn(async () => ({
      revision: 5,
      nodes: [{ contextNodeIdentifier: "node-1", state: "accepted-closed" }],
    })),
  };
  const host: VerificationFacetHost = {
    assertOpen: vi.fn(),
    stateDirectory: "C:/state" as string | null,
    createPublicError: (errorCode, message) => {
      const error = new Error(message);
      (error as Error & { errorCode?: string }).errorCode = errorCode;
      return error;
    },
    toPublicError: (error) => {
      const domainErrorLike = error as { errorCode?: string; message?: string };
      if (typeof domainErrorLike.errorCode !== "string") return null;
      return Object.assign(new Error(domainErrorLike.message ?? ""), {
        errorCode: domainErrorLike.errorCode,
      });
    },
    listAgentMemoryOwners: async () => ["agent-a", "agent-b"],
    humanVerificationController: humanVerificationController as never,
    contextClosureCapsuleStore: contextClosureCapsuleStore as never,
    contextGraphStore: contextGraphStore as never,
    ...overrides,
  };
  return { host, humanVerificationController, contextClosureCapsuleStore, contextGraphStore };
}

describe("P2 续：人工核验子门面", () => {
  it("① 待追认汇总：跨 Agent 收集并按 owner/task 排序，数组为复制", async () => {
    const { host } = buildHost();
    const facet = new VerificationFacet(host);
    const pending = await facet.listPendingVerifications();
    expect(pending.map((entry) => entry.taskIdentifier)).toEqual(["task-1", "task-2"]);
    expect(pending[1]?.risks).toEqual(["误删"]);
    pending[1]!.risks.push("mutated");
    expect((await facet.listPendingVerifications())[1]?.risks).toEqual(["误删"]);
  });

  it("② 无状态目录 ⇒ verification-unavailable（裁决不可用，不读控制器）", async () => {
    const { host, humanVerificationController } = buildHost({ stateDirectory: null });
    const facet = new VerificationFacet(host);
    await expect(
      facet.recordVerificationDecision({
        ownerAgentInstanceId: "agent-a",
        taskIdentifier: "task-1",
        decision: "accepted",
      }),
    ).rejects.toMatchObject({ errorCode: "verification-unavailable" });
    expect(humanVerificationController.readDeferredVerificationTask).not.toHaveBeenCalled();
  });

  it("③ 任务不存在 ⇒ verification-not-found", async () => {
    const { host, humanVerificationController } = buildHost();
    humanVerificationController.readDeferredVerificationTask.mockResolvedValueOnce(null as never);
    const facet = new VerificationFacet(host);
    await expect(
      facet.recordVerificationDecision({
        ownerAgentInstanceId: "agent-a",
        taskIdentifier: "missing",
        decision: "accepted",
      }),
    ).rejects.toMatchObject({ errorCode: "verification-not-found" });
  });

  it("④ 关闭胶囊缺失/上下文图缺失 ⇒ 各自稳定错误码", async () => {
    const { host, contextClosureCapsuleStore } = buildHost();
    contextClosureCapsuleStore.listCapsules.mockResolvedValueOnce([]);
    const facet = new VerificationFacet(host);
    await expect(
      facet.recordVerificationDecision({
        ownerAgentInstanceId: "agent-a",
        taskIdentifier: "task-1",
        decision: "accepted",
      }),
    ).rejects.toMatchObject({ errorCode: "verification-context-missing" });

    const second = buildHost();
    second.contextGraphStore.readGraph.mockResolvedValueOnce(null as never);
    await expect(
      new VerificationFacet(second.host).recordVerificationDecision({
        ownerAgentInstanceId: "agent-a",
        taskIdentifier: "task-1",
        decision: "accepted",
      }),
    ).rejects.toMatchObject({ errorCode: "context-graph-not-found" });
  });

  it("⑤ 节点非关闭态 ⇒ verification-entry-stale（点名状态，不变成 500）", async () => {
    const { host, contextGraphStore, humanVerificationController } = buildHost();
    contextGraphStore.readGraph.mockResolvedValueOnce({
      revision: 5,
      nodes: [{ contextNodeIdentifier: "node-1", state: "reopened" }],
    } as never);
    const facet = new VerificationFacet(host);
    await expect(
      facet.recordVerificationDecision({
        ownerAgentInstanceId: "agent-a",
        taskIdentifier: "task-1",
        decision: "rejected",
      }),
    ).rejects.toMatchObject({
      errorCode: "verification-entry-stale",
      message: expect.stringContaining("reopened"),
    });
    expect(humanVerificationController.recordUserRejection).not.toHaveBeenCalled();
  });

  it("⑥ 签收/否决：绑定图 revision、返回标识与重开节点复制；领域错误转换", async () => {
    const { host, humanVerificationController } = buildHost();
    const facet = new VerificationFacet(host);
    const accepted = await facet.recordVerificationDecision({
      ownerAgentInstanceId: "agent-a",
      taskIdentifier: "task-1",
      decision: "accepted",
    });
    expect(accepted).toMatchObject({ decision: "accepted", acceptanceIdentifier: "acc-1" });
    expect(humanVerificationController.recordUserAcceptance).toHaveBeenCalledWith(
      expect.objectContaining({ currentContextGraphRevision: 5, contextGraphRevision: 2 }),
    );

    const rejected = await facet.recordVerificationDecision({
      ownerAgentInstanceId: "agent-a",
      taskIdentifier: "task-1",
      decision: "rejected",
    });
    expect(rejected.reopenedNodeIdentifiers).toEqual(["node-1"]);

    humanVerificationController.recordUserAcceptance.mockRejectedValueOnce(
      Object.assign(new Error("图已前进"), { errorCode: "stale-revision" }),
    );
    await expect(
      facet.recordVerificationDecision({
        ownerAgentInstanceId: "agent-a",
        taskIdentifier: "task-1",
        decision: "accepted",
      }),
    ).rejects.toMatchObject({ errorCode: "stale-revision" });

    const plainError = new Error("disk exploded");
    humanVerificationController.recordUserAcceptance.mockRejectedValueOnce(plainError);
    await expect(
      facet.recordVerificationDecision({
        ownerAgentInstanceId: "agent-a",
        taskIdentifier: "task-1",
        decision: "accepted",
      }),
    ).rejects.toBe(plainError);
  });

  it("⑦ 关闭态 ⇒ 两个入口都先拒绝（不触达控制器/存储）", async () => {
    const { host, humanVerificationController, contextGraphStore } = buildHost({
      assertOpen: () => {
        throw new Error("application-closed");
      },
    });
    const facet = new VerificationFacet(host);
    await expect(facet.listPendingVerifications()).rejects.toThrow("application-closed");
    await expect(
      facet.recordVerificationDecision({
        ownerAgentInstanceId: "agent-a",
        taskIdentifier: "task-1",
        decision: "accepted",
      }),
    ).rejects.toThrow("application-closed");
    expect(humanVerificationController.listDeferredVerificationTasks).not.toHaveBeenCalled();
    expect(contextGraphStore.readGraph).not.toHaveBeenCalled();
  });
});
