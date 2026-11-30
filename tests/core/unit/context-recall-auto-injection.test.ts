/**
 * ALIGN-04-05（2026-11-30，NEXT60 R35）：自动回访注入计划反例。
 */
import { describe, expect, it } from "vitest";

import { planAutoRecallInjection } from "../../../packages/core/src/orchestration/context-recall-auto-injection.js";

const enabledPolicy = {
  isEnabled: true,
  maximumRecallsPerTaskExecution: 3,
  tokenBudget: 300,
};

function observation(overrides: Record<string, unknown> = {}) {
  return {
    taskExecutionId: "task-exec:1",
    trimmedNodeIdentifiers: ["node-a", "node-b"],
    usedRecallCount: 0,
    ...overrides,
  } as never;
}

describe("ALIGN-04-05：自动回访注入计划", () => {
  it("① 默认关 ⇒ none(disabled)", () => {
    const plan = planAutoRecallInjection({
      policy: { isEnabled: false },
      observation: observation(),
      availableNodeIdentifiers: ["node-a", "node-b"],
    });
    expect(plan).toEqual({ kind: "none", reason: "disabled" });
  });

  it("② 没有可用胶囊 ⇒ none(no-capsule-available)（不声称能召回）", () => {
    const plan = planAutoRecallInjection({
      policy: enabledPolicy,
      observation: observation(),
      availableNodeIdentifiers: ["node-x"],
    });
    expect(plan).toEqual({ kind: "none", reason: "no-capsule-available" });
  });

  it("③ 预算 0 且估算为正 ⇒ none(token-budget-exceeded)", () => {
    const plan = planAutoRecallInjection({
      policy: { isEnabled: true, tokenBudget: 0 },
      observation: observation(),
      availableNodeIdentifiers: ["node-a", "node-b"],
      perNodeEstimatedTokenCount: 10,
    });
    expect(plan).toEqual({ kind: "none", reason: "token-budget-exceeded" });
  });

  it("④ 次数用尽 ⇒ none(recall-budget-exhausted)", () => {
    const plan = planAutoRecallInjection({
      policy: enabledPolicy,
      observation: observation({ usedRecallCount: 3 }),
      availableNodeIdentifiers: ["node-a", "node-b"],
      perNodeEstimatedTokenCount: 10,
    });
    expect(plan).toEqual({ kind: "none", reason: "recall-budget-exhausted" });
  });

  it("⑤ 正常：只取有胶囊的节点，并带回剩余次数/预算", () => {
    const plan = planAutoRecallInjection({
      policy: enabledPolicy,
      observation: observation({ trimmedNodeIdentifiers: ["node-a", "node-b", "node-c"] }),
      availableNodeIdentifiers: ["node-a", "node-c"],
      perNodeEstimatedTokenCount: 50,
    });
    expect(plan).toMatchObject({
      kind: "inject",
      nodeIdentifiers: ["node-a", "node-c"],
      remainingRecallCount: 3,
      remainingTokenCount: 200,
    });
  });

  it("⑥ 估算恰好用满预算 ⇒ 允许（边界不误拒）", () => {
    const plan = planAutoRecallInjection({
      policy: enabledPolicy,
      observation: observation({ trimmedNodeIdentifiers: ["node-a"] }),
      availableNodeIdentifiers: ["node-a"],
      perNodeEstimatedTokenCount: 300,
    });
    expect(plan).toMatchObject({ kind: "inject", remainingTokenCount: 0 });
  });
});
