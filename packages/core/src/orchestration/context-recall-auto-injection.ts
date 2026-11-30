/**
 * ALIGN-04-05（2026-11-30，NEXT60 R35）：**自动回访的注入计划**（纯函数）。
 *
 * 把"触发判定"与"可注入的胶囊"接起来，但不做 I/O、不写账本、不改运行时：
 * - 触发判定复用 `evaluateContextRecallTrigger`（开关/次数/预算/坏输入）；
 * - 本模块额外要求**确实存在可用胶囊**（否则不声称能召回）；
 * - 估算 token = 候选数 × 单块估算（调用方给出；缺省 0 ⇒ 默认预算 0 时任何正估算都被拒）。
 */
import {
  evaluateContextRecallTrigger,
  type ContextRecallTriggerObservation,
  type ContextRecallTriggerPolicy,
} from "./context-recall-trigger.js";

export type AutoRecallInjectionPlan =
  | {
      readonly kind: "inject";
      readonly nodeIdentifiers: ReadonlyArray<string>;
      readonly remainingRecallCount: number;
      readonly remainingTokenCount: number;
      readonly reason: string;
    }
  | { readonly kind: "none"; readonly reason: string };

export function planAutoRecallInjection(input: {
  policy: ContextRecallTriggerPolicy;
  observation: Omit<ContextRecallTriggerObservation, "estimatedAddedTokenCount">;
  /** 调用方确认**可用**的胶囊节点（当前调用者自己的已关闭胶囊）。 */
  availableNodeIdentifiers: ReadonlyArray<string>;
  /** 单块回访内容的估算 token（缺省 0）。 */
  perNodeEstimatedTokenCount?: number;
}): AutoRecallInjectionPlan {
  const available = new Set(
    input.availableNodeIdentifiers.filter(
      (identifier) => typeof identifier === "string" && identifier.trim() !== "",
    ),
  );
  const recallable = input.observation.trimmedNodeIdentifiers.filter((identifier) =>
    available.has(identifier),
  );
  /** 没有可用胶囊 ⇒ 不进入触发判定（避免"计划召回但拿不到内容"）。 */
  if (recallable.length === 0) {
    return { kind: "none", reason: "no-capsule-available" };
  }
  const perNode = input.perNodeEstimatedTokenCount ?? 0;
  const decision = evaluateContextRecallTrigger({
    policy: input.policy,
    observation: {
      ...input.observation,
      trimmedNodeIdentifiers: recallable,
      estimatedAddedTokenCount: recallable.length * perNode,
    },
  });
  if (decision.kind === "skip") {
    return { kind: "none", reason: decision.reason };
  }
  return {
    kind: "inject",
    nodeIdentifiers: decision.nodeIdentifiers,
    remainingRecallCount: decision.remainingRecallCount,
    remainingTokenCount: decision.remainingTokenCount,
    reason: decision.reason,
  };
}
