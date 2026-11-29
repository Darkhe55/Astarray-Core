/**
 * P2 续（2026-11-29）：完成校验子门面的反例（含状态生命周期）。
 */
import { describe, expect, it, vi } from "vitest";

import { AccuracyFacet, type AccuracyFacetHost } from "../../../packages/core/src/public-sdk-facets/accuracy-facet.js";
import { AccuracyPolicyError } from "../../../packages/core/src/orchestration/accuracy-policy-store.js";

function buildPolicy(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    isEnabled: true,
    tier: "standard",
    budget: { maximumModelCallCount: 3, maximumWallClockMilliseconds: 60_000 },
    taskTierOverrides: {},
    revision: 1,
    updatedByUserId: "system-default",
    updatedAtIso: "2026-11-29T10:00:00.000Z",
    ...overrides,
  };
}

function buildHost(overrides: Partial<AccuracyFacetHost> = {}) {
  const policyStore = {
    readPolicy: vi.fn(async () => buildPolicy({ isEnabled: false })),
    configurePolicy: vi.fn(async () => buildPolicy({ tier: "strict", revision: 2 })),
  };
  const journal = {
    findProcessedAttempt: vi.fn(async () => null),
    recordProcessedAttempt: vi.fn(async () => undefined),
  };
  const auditLog = {
    append: vi.fn(async () => undefined),
    readAll: vi.fn(async () => [
      {
        taskIdentifier: "task-1",
        completionAttemptId: "attempt-1",
        verdict: "accepted",
        tier: "standard",
        isSkipped: false,
        skipReason: null,
        reasonCount: 0,
        observedAtIso: "2026-11-29T10:00:00.000Z",
      },
      {
        taskIdentifier: "task-2",
        completionAttemptId: "attempt-2",
        verdict: "accepted",
        tier: "standard",
        isSkipped: false,
        skipReason: null,
        reasonCount: 0,
        observedAtIso: "2026-11-29T10:00:01.000Z",
      },
    ]),
  };
  const host: AccuracyFacetHost = {
    assertOpen: vi.fn(),
    requireAuthenticatedUserId: () => "user-1",
    createPublicError: (errorCode, message) => {
      const error = new Error(message);
      (error as Error & { errorCode?: string }).errorCode = errorCode;
      return error;
    },
    toPublicError: (error) =>
      error instanceof AccuracyPolicyError
        ? Object.assign(new Error(error.message), { errorCode: error.errorCode })
        : null,
    gateBase: {
      policyStore: policyStore as never,
      journal: journal as never,
      auditLog: auditLog as never,
    },
    ...overrides,
  };
  return { host, policyStore, journal, auditLog };
}

const completionInput = {
  taskIdentifier: "task-1",
  completionAttemptId: "attempt-1",
  taskSequenceRevision: 3,
  completedEntryIdentifiers: ["entry-1"],
  evidenceReferences: [],
  deliveredToRecipientIdentifier: "user-1",
  acceptanceEntries: [],
};

describe("P2 续：完成校验子门面", () => {
  it("① 读取策略：字段逐字映射，预算/覆写为复制（调用方修改不污染）", async () => {
    const { host, policyStore } = buildHost();
    policyStore.readPolicy.mockResolvedValue(
      buildPolicy({ budget: { maximumModelCallCount: 5, maximumWallClockMilliseconds: 1000 } }),
    );
    const facet = new AccuracyFacet(host);
    const policy = await facet.queryAccuracyPolicy();
    expect(policy).toMatchObject({ tier: "standard", revision: 1 });
    policy.budget.maximumModelCallCount = 999;
    expect((await facet.queryAccuracyPolicy()).budget.maximumModelCallCount).toBe(5);
  });

  it("② 配置策略：默认使用认证用户；策略错误转公开错误；其他错误原样重抛", async () => {
    const { host, policyStore } = buildHost();
    const facet = new AccuracyFacet(host);
    await facet.configureAccuracyPolicy({ tier: "strict", expectedRevision: 1 });
    expect(policyStore.configurePolicy).toHaveBeenCalledWith(
      expect.objectContaining({ updatedByUserId: "user-1", requestingAgentInstanceId: null }),
    );

    policyStore.configurePolicy.mockRejectedValueOnce(
      new AccuracyPolicyError("accuracy-tier-downgrade-rejected", "不允许降档"),
    );
    await expect(
      facet.configureAccuracyPolicy({ tier: "fast", expectedRevision: 2 }),
    ).rejects.toMatchObject({ errorCode: "accuracy-tier-downgrade-rejected" });

    const plainError = new Error("disk exploded");
    policyStore.configurePolicy.mockRejectedValueOnce(plainError);
    await expect(
      facet.configureAccuracyPolicy({ tier: "strict", expectedRevision: 3 }),
    ).rejects.toBe(plainError);
  });

  it("③ 关闭态校验：返回跳过结论且不发起校验层（unknown→skipped 可区分）", async () => {
    const { host, journal } = buildHost();
    const facet = new AccuracyFacet(host);
    const result = await facet.verifyTaskCompletion(completionInput);
    expect(result.isSkipped).toBe(true);
    expect(result.skipReason).toContain("accuracy-disabled");
    expect(result.verdict).toBe("quality-check-skipped");
    expect(journal.findProcessedAttempt).not.toHaveBeenCalled();
  });

  it("④ 上下文生命周期：校验结束后必然清空（成功路径之后无残留）", async () => {
    const { host } = buildHost();
    const facet = new AccuracyFacet(host);
    await facet.verifyTaskCompletion(completionInput);
    const internal = facet as unknown as { invocationContext: unknown };
    expect(internal.invocationContext).toBeNull();
  });

  it("⑤ 校验审计：按任务过滤、逐条复制（跨进程读取不改原记录）", async () => {
    const { host, auditLog } = buildHost();
    const facet = new AccuracyFacet(host);
    const filtered = await facet.queryAccuracyVerificationAudit({ taskIdentifier: "task-2" });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.taskIdentifier).toBe("task-2");
    const all = await facet.queryAccuracyVerificationAudit();
    expect(all).toHaveLength(2);
    all[0]!.taskIdentifier = "mutated";
    expect((await facet.queryAccuracyVerificationAudit())[0]?.taskIdentifier).toBe("task-1");
    expect(auditLog.readAll).toHaveBeenCalled();
  });

  it("⑥ 关闭态 ⇒ 四个入口全部先拒绝（不触达策略存储/审计）", async () => {
    const { host, policyStore, auditLog } = buildHost({
      assertOpen: () => {
        throw new Error("application-closed");
      },
    });
    const facet = new AccuracyFacet(host);
    await expect(facet.queryAccuracyPolicy()).rejects.toThrow("application-closed");
    await expect(
      facet.configureAccuracyPolicy({ tier: "strict", expectedRevision: 1 }),
    ).rejects.toThrow("application-closed");
    await expect(facet.verifyTaskCompletion(completionInput)).rejects.toThrow("application-closed");
    await expect(facet.queryAccuracyVerificationAudit()).rejects.toThrow("application-closed");
    expect(policyStore.readPolicy).not.toHaveBeenCalled();
    expect(auditLog.readAll).not.toHaveBeenCalled();
  });
});
