/**
 * W3 / 用户决策（2026-12-01）：**召回意图 ↔ 胶囊内容** 的纯适配层。
 *
 * 运行时消费需要两步纯转换（不含 I/O）：
 * 1. 装配前：把 `RecallIntent.nodeIdentifiers` 映射成可注入的 recalled blocks（**顺序即注入顺序**，
 *    找不到胶囊的节点直接跳过，不编造内容）；
 * 2. 装配后：把 `planTaggedRecall` 的结果落成下一次的 `RecallIntent`（非召回计划 ⇒ 不写意图）。
 */
import type { ContextClosureCapsule } from "./context-closure-schemas.js";
import type { RecallIntent } from "./in-memory-recall-intent-store.js";
import type { TaggedRecallPlan } from "./tagged-recall-planner.js";

export interface RecalledContextBlockForInjection {
  readonly contextNodeIdentifier: string;
  readonly sourceRevision: number;
  readonly text: string;
}

/** 胶囊 → 可注入文本（紧凑摘要；不展开完整历史）。 */
export function renderCapsuleRecallText(capsule: ContextClosureCapsule): string {
  const parts = [capsule.finalDecisionSummary];
  if (capsule.inputSummary.trim() !== "") parts.push(`输入：${capsule.inputSummary}`);
  if (capsule.outputSummary.trim() !== "") parts.push(`产出：${capsule.outputSummary}`);
  return parts.join("；");
}

/**
 * 按意图中的节点顺序生成可注入块。
 *
 * - **找不到胶囊的节点被跳过**（宁可少注入，也不编造内容）；
 * - 同节点重复出现只保留第一次（顺序稳定）。
 */
export function buildRecalledBlocksForNodes(input: {
  readonly nodeIdentifiers: ReadonlyArray<string>;
  readonly capsules: ReadonlyArray<ContextClosureCapsule>;
}): ReadonlyArray<RecalledContextBlockForInjection> {
  const byNode = new Map<string, ContextClosureCapsule>();
  for (const capsule of input.capsules) {
    if (!byNode.has(capsule.contextNodeIdentifier)) {
      byNode.set(capsule.contextNodeIdentifier, capsule);
    }
  }
  const blocks: RecalledContextBlockForInjection[] = [];
  const seen = new Set<string>();
  for (const nodeIdentifier of input.nodeIdentifiers) {
    if (seen.has(nodeIdentifier)) continue;
    seen.add(nodeIdentifier);
    const capsule = byNode.get(nodeIdentifier);
    if (capsule === undefined) continue;
    blocks.push({
      contextNodeIdentifier: capsule.contextNodeIdentifier,
      sourceRevision: capsule.contextGraphRevision,
      text: renderCapsuleRecallText(capsule),
    });
  }
  return blocks;
}

/** 召回计划 → 下一次装配的意图（非 recall ⇒ `null`，不写意图）。 */
export function intentFromPlan(input: {
  readonly agentInstanceIdentifier: string;
  readonly missionTaskIdentifier: string;
  readonly plan: TaggedRecallPlan;
  readonly nowIso: string;
}): RecallIntent | null {
  if (input.plan.kind !== "recall") return null;
  return {
    agentInstanceIdentifier: input.agentInstanceIdentifier,
    missionTaskIdentifier: input.missionTaskIdentifier,
    nodeIdentifiers: [...input.plan.nodeIdentifiers],
    plannedAtIso: input.nowIso,
    estimatedTokenCount: input.plan.usedTokenCount,
    budgetTokenCount: input.plan.budgetTokenCount,
  };
}
