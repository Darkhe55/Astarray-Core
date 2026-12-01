/**
 * W3 / 用户决策（2026-12-01）：**装配完成时的自动回访触发**（纯协调层）。
 *
 * 用户规则：
 * - 触发时机：**装配完立刻**；
 * - 只召回**本 Agent** 的胶囊（调用方只传本 Agent 的胶囊，标签按 Agent 读取）；
 * - **剔除本次已装配**的节点（不重复引用）；
 * - 按**标签**召回（同标签），近期 + 决定总方向优先；
 * - 单任务召回 token **≤ 模型上下文 × 20%**（可实验调优）。
 *
 * 本模块只做"该召回什么"的判定：不调模型、不写账本、不发请求。
 */
import type {
  HistorySegmentForLabeling,
  HistorySegmentLabeler,
  HistorySegmentLabels,
} from "./history-segment-labeler.js";
import type { StoredSegmentLabels } from "./history-segment-label-store.js";
import {
  planTaggedRecall,
  type RecallCandidate,
  type TaggedRecallPlan,
} from "./tagged-recall-planner.js";

/** 胶囊里与召回相关的字段（其余内容由召回控制器按需取）。 */
export interface RecallCapsuleSource {
  readonly contextNodeIdentifier: string;
  /** 胶囊所属历史段落（与标签存储的键一致）。 */
  readonly segmentIdentifier: string;
  readonly recordedAtIso: string;
  readonly estimatedTokenCount: number;
}

export interface SegmentLabelReader {
  listForAgent(agentInstanceIdentifier: string): Promise<ReadonlyArray<StoredSegmentLabels>>;
}

/**
 * 胶囊 + 标签存储 → 召回候选。
 *
 * **没有标签的段落不参与召回**（用户规则：只召回带相同标签的上下文），
 * 因此这里直接丢弃无法关联标签的胶囊，而不是用空标签"碰运气"。
 */
export async function buildRecallCandidates(input: {
  readonly agentInstanceIdentifier: string;
  readonly capsules: ReadonlyArray<RecallCapsuleSource>;
  readonly labelStore: SegmentLabelReader;
}): Promise<ReadonlyArray<RecallCandidate>> {
  const records = await input.labelStore.listForAgent(input.agentInstanceIdentifier);
  const labelsBySegment = new Map<string, StoredSegmentLabels>();
  for (const record of records) {
    labelsBySegment.set(record.segmentIdentifier, record);
  }
  const candidates: RecallCandidate[] = [];
  for (const capsule of input.capsules) {
    const record = labelsBySegment.get(capsule.segmentIdentifier);
    if (record === undefined) continue;
    const segmentLabels: HistorySegmentLabels = {
      segmentIdentifier: record.segmentIdentifier,
      labels: [...record.labels],
      isDirectionDetermining: record.isDirectionDetermining,
      rationale: [...record.rationale],
    };
    candidates.push({
      contextNodeIdentifier: capsule.contextNodeIdentifier,
      segmentIdentifier: capsule.segmentIdentifier,
      segmentLabels,
      recordedAtIso: capsule.recordedAtIso,
      estimatedTokenCount: capsule.estimatedTokenCount,
    });
  }
  return candidates;
}

export interface AssemblyTimeRecallResult {
  /** 当前会话段落的标签（单次会话暂作一个完整段落）。 */
  readonly currentSegmentLabels: HistorySegmentLabels;
  /** 召回计划（可能为 none）。 */
  readonly plan: TaggedRecallPlan;
  /** 参与判定的候选数量（便于观测"有胶囊但无标签"这类情况）。 */
  readonly candidateCount: number;
}

export async function planAssemblyTimeRecall(input: {
  readonly segmentLabeler: HistorySegmentLabeler;
  readonly currentSegment: HistorySegmentForLabeling;
  readonly capsules: ReadonlyArray<RecallCapsuleSource>;
  readonly labelStore: SegmentLabelReader;
  readonly alreadyInjectedNodeIdentifiers: ReadonlyArray<string>;
  readonly modelContextTokenCount: number | null;
  readonly recallBudgetRatio?: number;
}): Promise<AssemblyTimeRecallResult> {
  const currentSegmentLabels = await input.segmentLabeler.label(input.currentSegment);
  const candidates = await buildRecallCandidates({
    agentInstanceIdentifier: input.currentSegment.agentInstanceIdentifier,
    capsules: input.capsules,
    labelStore: input.labelStore,
  });
  const plan = planTaggedRecall({
    currentSegmentLabels: currentSegmentLabels.labels,
    candidates,
    alreadyInjectedNodeIdentifiers: input.alreadyInjectedNodeIdentifiers,
    modelContextTokenCount: input.modelContextTokenCount,
    ...(input.recallBudgetRatio === undefined
      ? {}
      : { recallBudgetRatio: input.recallBudgetRatio }),
  });
  return { currentSegmentLabels, plan, candidateCount: candidates.length };
}
