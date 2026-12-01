/**
 * W3 / 用户决策（2026-12-01）：**运行时召回协调器**（装配后调用）。
 *
 * 装配结束后：
 * 1. 取本 Agent 的胶囊（调用方已按 Agent 过滤）；
 * 2. 为尚无标签的胶囊所属段落**即时打标签并持久化**（确定性算法；幂等）；
 * 3. 用当前任务描述给"当前段落"打标签；
 * 4. 调 `planAssemblyTimeRecall`（同标签 / 方向优先 / 近期 / 20% 预算 / 剔除已装配）；
 * 5. 有召回计划 ⇒ 产出下一次装配的 `RecallIntent`，否则 `null`（不写空意图）。
 */
import type { ContextClosureCapsule } from "./context-closure-schemas.js";
import {
  planAssemblyTimeRecall,
  type RecallCapsuleSource,
} from "./context-recall-assembly-trigger.js";
import { intentFromPlan } from "./context-recall-intent-blocks.js";
import { renderCapsuleRecallText } from "./context-recall-intent-blocks.js";
import type { HistorySegmentLabeler } from "./history-segment-labeler.js";
import type { HistorySegmentLabelStore } from "./history-segment-label-store.js";
import type { RecallIntent } from "./in-memory-recall-intent-store.js";

/** 估算胶囊 token（与既有胶囊估算口径一致：字符数 / 4 向上取整）。 */
export function estimateCapsuleTokenCount(capsule: ContextClosureCapsule): number {
  const text = renderCapsuleRecallText(capsule);
  return Math.max(1, Math.ceil(text.length / 4));
}

export function capsuleSegmentIdentifier(capsule: ContextClosureCapsule): string {
  return capsule.sourceTaskIdentifier ?? capsule.missionId;
}

export async function planNextRecallIntent(input: {
  readonly agentInstanceIdentifier: string;
  readonly missionTaskIdentifier: string;
  readonly taskDescriptionText: string;
  readonly capsules: ReadonlyArray<ContextClosureCapsule>;
  readonly segmentLabeler: HistorySegmentLabeler;
  readonly labelStore: HistorySegmentLabelStore;
  readonly alreadyInjectedNodeIdentifiers: ReadonlyArray<string>;
  readonly modelContextTokenCount: number | null;
  readonly nowIso: string;
  readonly recallBudgetRatio?: number;
}): Promise<RecallIntent | null> {
  const existingLabels = await input.labelStore.listForAgent(input.agentInstanceIdentifier);
  const labeledSegments = new Set(existingLabels.map((record) => record.segmentIdentifier));

  const sources: RecallCapsuleSource[] = [];
  for (const capsule of input.capsules) {
    const segmentIdentifier = capsuleSegmentIdentifier(capsule);
    if (!labeledSegments.has(segmentIdentifier)) {
      const labels = await input.segmentLabeler.label({
        segmentIdentifier,
        agentInstanceIdentifier: input.agentInstanceIdentifier,
        segmentText: renderCapsuleRecallText(capsule),
        recordedAtIso: capsule.createdAtIso,
      });
      await input.labelStore.upsert({
        agentInstanceIdentifier: input.agentInstanceIdentifier,
        labels,
        recordedAtIso: capsule.createdAtIso,
      });
      labeledSegments.add(segmentIdentifier);
    }
    sources.push({
      contextNodeIdentifier: capsule.contextNodeIdentifier,
      segmentIdentifier,
      recordedAtIso: capsule.createdAtIso,
      estimatedTokenCount: estimateCapsuleTokenCount(capsule),
    });
  }

  const result = await planAssemblyTimeRecall({
    segmentLabeler: input.segmentLabeler,
    currentSegment: {
      segmentIdentifier: `task/${input.missionTaskIdentifier}`,
      agentInstanceIdentifier: input.agentInstanceIdentifier,
      segmentText: input.taskDescriptionText,
      recordedAtIso: input.nowIso,
    },
    capsules: sources,
    labelStore: input.labelStore,
    alreadyInjectedNodeIdentifiers: input.alreadyInjectedNodeIdentifiers,
    modelContextTokenCount: input.modelContextTokenCount,
    ...(input.recallBudgetRatio === undefined
      ? {}
      : { recallBudgetRatio: input.recallBudgetRatio }),
  });

  return intentFromPlan({
    agentInstanceIdentifier: input.agentInstanceIdentifier,
    missionTaskIdentifier: input.missionTaskIdentifier,
    plan: result.plan,
    nowIso: input.nowIso,
  });
}
