/**
 * ALIGN-04-05（2026-11-30）：**胶囊回访的自动触发判定**（纯函数，决策层）。
 *
 * 背景：卡内记录"没有自动触发点 —— 胶囊回访只有控制面入口"，且"自动回访的触发时机与
 * 预算约束属产品决策"。本模块只回答"这次装配要不要自动回访"，**不自己执行回访**；
 * 默认 `isEnabled: false` ⇒ 与既有装配行为逐字等价。
 *
 * 纪律（fail-closed）：
 * - 输入非法 ⇒ `invalid-input`（不抛错、也不放行）；
 * - 任务回访次数耗尽 ⇒ `recall-budget-exhausted`（活锁保护优先于 token 预算）；
 * - 估算超预算 ⇒ `token-budget-exceeded`（**不截断、不部分注入**）；
 * - 缺省 token 预算为 0 ⇒ 任何正估算都被拒绝（默认不放行）。
 */
import { DEFAULT_MAXIMUM_RECALLS_PER_TASK_EXECUTION } from "./context-recall-controller.js";

export interface ContextRecallTriggerPolicy {
  /** 默认 false：不改变既有装配行为。 */
  isEnabled: boolean;
  /** 每任务执行的最多自动回访次数（缺省 3，与回访控制器的活锁预算一致）。 */
  maximumRecallsPerTaskExecution?: number;
  /** 本次装配允许为自动回访新增的 token 预算（缺省 0 ⇒ 拒绝任何正估算）。 */
  tokenBudget?: number;
}

export interface ContextRecallTriggerObservation {
  /** 任务执行标识；缺失 ⇒ 不召回（不允许跨任务借用回访预算）。 */
  taskExecutionId: string | null;
  /** 本次装配被裁剪掉的节点（候选回访目标）。 */
  trimmedNodeIdentifiers: readonly string[];
  /** 该任务执行已用掉的回访次数。 */
  usedRecallCount: number;
  /** 预计新增 token（调用方按回访分级估算）。 */
  estimatedAddedTokenCount: number;
}

export type ContextRecallTriggerSkipReason =
  | "disabled"
  | "no-task-execution"
  | "nothing-to-recall"
  | "recall-budget-exhausted"
  | "token-budget-exceeded"
  | "invalid-input";

export type ContextRecallTriggerDecision =
  | { kind: "skip"; reason: ContextRecallTriggerSkipReason }
  | {
      kind: "recall";
      reason: "trimmed-nodes-available";
      nodeIdentifiers: string[];
      remainingRecallCount: number;
      remainingTokenCount: number;
    };

export const DEFAULT_CONTEXT_RECALL_TRIGGER_POLICY: ContextRecallTriggerPolicy = {
  isEnabled: false,
  maximumRecallsPerTaskExecution: DEFAULT_MAXIMUM_RECALLS_PER_TASK_EXECUTION,
  tokenBudget: 0,
};

function isNonNegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** 判定一次装配是否应自动回访（纯函数；不做 I/O、不写账本）。 */
export function evaluateContextRecallTrigger(input: {
  policy: ContextRecallTriggerPolicy;
  observation: ContextRecallTriggerObservation;
}): ContextRecallTriggerDecision {
  const { policy, observation } = input;
  const maximumRecalls =
    policy.maximumRecallsPerTaskExecution ?? DEFAULT_MAXIMUM_RECALLS_PER_TASK_EXECUTION;
  const tokenBudget = policy.tokenBudget ?? 0;

  // ① 输入合法性（先判，避免把坏输入当成"可以召回"）
  if (
    !isPositiveInteger(maximumRecalls) ||
    !isNonNegativeFinite(tokenBudget) ||
    !isNonNegativeFinite(observation.usedRecallCount) ||
    !isNonNegativeFinite(observation.estimatedAddedTokenCount) ||
    !Array.isArray(observation.trimmedNodeIdentifiers)
  ) {
    return { kind: "skip", reason: "invalid-input" };
  }
  if (observation.trimmedNodeIdentifiers.some((identifier) => typeof identifier !== "string" || identifier.trim() === "")) {
    return { kind: "skip", reason: "invalid-input" };
  }

  // ② 开关（默认关 ⇒ 既有行为不变）
  if (policy.isEnabled !== true) {
    return { kind: "skip", reason: "disabled" };
  }

  // ③ 任务执行标识
  if (typeof observation.taskExecutionId !== "string" || observation.taskExecutionId.trim() === "") {
    return { kind: "skip", reason: "no-task-execution" };
  }

  // ④ 候选节点（去重后为空的也视为无可回访）
  const nodeIdentifiers: string[] = [];
  for (const identifier of observation.trimmedNodeIdentifiers) {
    if (!nodeIdentifiers.includes(identifier)) nodeIdentifiers.push(identifier);
  }
  if (nodeIdentifiers.length === 0) {
    return { kind: "skip", reason: "nothing-to-recall" };
  }

  // ⑤ 活锁保护：次数用尽
  const remainingRecallCount = maximumRecalls - observation.usedRecallCount;
  if (remainingRecallCount <= 0) {
    return { kind: "skip", reason: "recall-budget-exhausted" };
  }

  // ⑥ token 预算（不截断、不部分注入）
  const remainingTokenCount = tokenBudget - observation.estimatedAddedTokenCount;
  if (remainingTokenCount < 0) {
    return { kind: "skip", reason: "token-budget-exceeded" };
  }

  return {
    kind: "recall",
    reason: "trimmed-nodes-available",
    nodeIdentifiers,
    remainingRecallCount,
    remainingTokenCount,
  };
}
