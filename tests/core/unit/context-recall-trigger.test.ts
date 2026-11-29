/**
 * ALIGN-04-05（2026-11-30，NEXT60 R4）：**胶囊回访的自动触发判定**反例。
 *
 * 卡内明确：自动触发未接线，且"触发时机与预算约束属产品决策"⇒ 本层只做**判定**，
 * 默认 `isEnabled: false`（与现状逐字等价，不改变装配行为）。
 *
 * 先红后绿：本文件在实现前必须红。
 */
import { describe, expect, it } from "vitest";

import {
  DEFAULT_CONTEXT_RECALL_TRIGGER_POLICY,
  evaluateContextRecallTrigger,
} from "../../../packages/core/src/orchestration/context-recall-trigger.js";

const enabledPolicy = {
  isEnabled: true,
  maximumRecallsPerTaskExecution: 3,
  tokenBudget: 500,
} as const;

function observation(overrides: Record<string, unknown> = {}) {
  return {
    taskExecutionId: "task-exec:1",
    trimmedNodeIdentifiers: ["node-a", "node-b"],
    usedRecallCount: 0,
    estimatedAddedTokenCount: 120,
    ...overrides,
  } as never;
}

describe("ALIGN-04-05：胶囊回访自动触发判定", () => {
  it("① 默认策略为关闭（不改变既有装配行为）", () => {
    expect(DEFAULT_CONTEXT_RECALL_TRIGGER_POLICY.isEnabled).toBe(false);
    const decision = evaluateContextRecallTrigger({
      policy: DEFAULT_CONTEXT_RECALL_TRIGGER_POLICY,
      observation: observation(),
    });
    expect(decision).toMatchObject({ kind: "skip", reason: "disabled" });
  });

  it("② 无任务执行标识 ⇒ 不召回（跨任务不可借用回访预算）", () => {
    const decision = evaluateContextRecallTrigger({
      policy: enabledPolicy,
      observation: observation({ taskExecutionId: null }),
    });
    expect(decision).toMatchObject({ kind: "skip", reason: "no-task-execution" });
  });

  it("③ 没有可回访的裁剪节点 ⇒ 不召回", () => {
    const decision = evaluateContextRecallTrigger({
      policy: enabledPolicy,
      observation: observation({ trimmedNodeIdentifiers: [] }),
    });
    expect(decision).toMatchObject({ kind: "skip", reason: "nothing-to-recall" });
  });

  it("④ 任务回访次数已耗尽 ⇒ 不召回（活锁保护优先于预算）", () => {
    const decision = evaluateContextRecallTrigger({
      policy: enabledPolicy,
      observation: observation({ usedRecallCount: 3 }),
    });
    expect(decision).toMatchObject({ kind: "skip", reason: "recall-budget-exhausted" });
  });

  it("⑤ 估算超出 token 预算 ⇒ 不召回（不截断、不部分注入）", () => {
    const decision = evaluateContextRecallTrigger({
      policy: enabledPolicy,
      observation: observation({ estimatedAddedTokenCount: 501 }),
    });
    expect(decision).toMatchObject({ kind: "skip", reason: "token-budget-exceeded" });
  });

  it("⑥ 条件满足 ⇒ 召回，去重节点并返回剩余额度", () => {
    const decision = evaluateContextRecallTrigger({
      policy: enabledPolicy,
      observation: observation({
        trimmedNodeIdentifiers: ["node-a", "node-b", "node-a"],
        usedRecallCount: 1,
        estimatedAddedTokenCount: 200,
      }),
    });
    expect(decision).toMatchObject({
      kind: "recall",
      reason: "trimmed-nodes-available",
      nodeIdentifiers: ["node-a", "node-b"],
      remainingRecallCount: 2,
      remainingTokenCount: 300,
    });
  });

  it("⑦ 非法输入 ⇒ 一律不召回（fail-closed，不抛错也不放行）", () => {
    /** 空 taskExecutionId 走"无任务执行标识"，与"非法数值"区分开（原因更具体）。 */
    expect(
      evaluateContextRecallTrigger({
        policy: enabledPolicy,
        observation: observation({ taskExecutionId: "" }),
      }),
    ).toMatchObject({ kind: "skip", reason: "no-task-execution" });
    const cases = [
      observation({ usedRecallCount: -1 }),
      observation({ estimatedAddedTokenCount: Number.NaN }),
      observation({ trimmedNodeIdentifiers: [""] }),
    ];
    for (const item of cases) {
      const decision = evaluateContextRecallTrigger({ policy: enabledPolicy, observation: item });
      expect(decision).toMatchObject({ kind: "skip", reason: "invalid-input" });
    }
    expect(
      evaluateContextRecallTrigger({
        policy: { ...enabledPolicy, maximumRecallsPerTaskExecution: 0 },
        observation: observation(),
      }),
    ).toMatchObject({ kind: "skip", reason: "invalid-input" });
  });

  it("⑧ tokenBudget 缺省为 0 ⇒ 任何正估算都被拒绝（默认不放行）", () => {
    const decision = evaluateContextRecallTrigger({
      policy: { isEnabled: true, maximumRecallsPerTaskExecution: 3 },
      observation: observation({ estimatedAddedTokenCount: 1 }),
    });
    expect(decision).toMatchObject({ kind: "skip", reason: "token-budget-exceeded" });
  });
});
