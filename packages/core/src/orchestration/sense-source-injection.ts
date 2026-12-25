/**
 * 感知块随回合注入计划（Sense Source 一期，2026-12-25）——纯函数，无 I/O。
 *
 * 复用 `context-recall-auto-injection.ts` 的思路：把「有没有可注入项」与「预算内能装哪些」
 * 做成确定性的计划判定（`inject` / `none`），装配层只消费计划结果。
 *
 * 规则：
 * - 调用方只传 **active 且 deliveryMode="turn"** 且属于本 Agent 的候选（本模块再次校验基础字段）；
 * - 按订阅 `priority` 降序（同优先级按 `createdAtIso` 升序、再按 `subscriptionId` 字典序）贪心装入预算；
 * - 装不下的订阅记入 `omittedSubscriptionIds` 并继续尝试后续更小的高/低优先级项（不截断半条数据）；
 * - 每条带观测时间戳与新鲜度标记：超过 `staleAfterSeconds` 标注「最后更新于…（已过期）」，
 *   未过期标注「更新于…（新鲜）」。
 */
import { estimateRecallTokenCount } from "./context-recall-controller.js";

export const SENSE_CONTEXT_SECTION_HEADING = "[感知订阅实时数据]";
export const SENSE_CONTEXT_SECTION_NOTE = "（以下为感知订阅最新观测值，非完整历史；请结合时间戳与新鲜度判断。）";
/** 分区标题 + 说明 + 每行 `- ` 前缀的保守开销预留（token）。 */
const SENSE_SECTION_OVERHEAD_TOKENS = 48;

export interface SenseTurnInjectionCandidate {
  readonly subscriptionId: string;
  readonly sourceId: string;
  readonly formattedText: string;
  readonly observedAtIso: string;
  readonly priority: number;
  readonly createdAtIso: string;
  readonly staleAfterSeconds: number;
  readonly label?: string;
  /** 二期：原始观测值（透传给装配后回写回调，供 on-change 记录已注入值）。 */
  readonly rawValue?: string;
  /**
   * 二期：调用方判定「本轮该订阅不注入」的原因（如 condition-not-met / value-unchanged）。
   * 非空 ⇒ 计划函数跳过本候选并记入 `skippedSubscriptionIds`，不进入 blocks。
   */
  readonly skipReason?: string;
}

export interface SenseTurnPlannedBlock {
  readonly subscriptionId: string;
  readonly text: string;
  readonly estimatedTokenCount: number;
  readonly rawValue?: string;
}

export type SenseTurnInjectionPlan =
  | {
      readonly kind: "inject";
      readonly blocks: ReadonlyArray<SenseTurnPlannedBlock>;
      readonly injectedSubscriptionIds: ReadonlyArray<string>;
      readonly omittedSubscriptionIds: ReadonlyArray<string>;
      readonly skippedSubscriptionIds: ReadonlyArray<string>;
      readonly estimatedTokenCount: number;
      readonly reason: string;
    }
  | {
      readonly kind: "none";
      readonly omittedSubscriptionIds: ReadonlyArray<string>;
      readonly skippedSubscriptionIds: ReadonlyArray<string>;
      readonly reason: string;
    };

export function formatSenseEntryText(input: {
  readonly candidate: SenseTurnInjectionCandidate;
  readonly nowMs: number;
}): string {
  const { candidate, nowMs } = input;
  const observedMs = Date.parse(candidate.observedAtIso);
  const isValidTime = Number.isFinite(observedMs);
  const ageSeconds = isValidTime ? Math.max(0, Math.floor((nowMs - observedMs) / 1000)) : null;
  const isStale =
    !isValidTime ||
    (ageSeconds !== null && ageSeconds > candidate.staleAfterSeconds);
  const labelPrefix =
    candidate.label !== undefined && candidate.label.trim() !== ""
      ? `${candidate.sourceId}（${candidate.label}）`
      : candidate.sourceId;
  const freshnessText = isStale
    ? `最后更新于 ${candidate.observedAtIso}（已过期${ageSeconds === null ? "，时间不可解析" : `，距今 ${String(ageSeconds)} 秒`}）`
    : `更新于 ${candidate.observedAtIso}（新鲜，距今 ${String(ageSeconds)} 秒）`;
  return `${labelPrefix} / 订阅 ${candidate.subscriptionId}：${candidate.formattedText} 〔${freshnessText}〕`;
}

export function planSenseTurnInjection(input: {
  readonly candidates: ReadonlyArray<SenseTurnInjectionCandidate>;
  readonly budgetTokens: number;
  readonly nowIso: string;
}): SenseTurnInjectionPlan {
  const nowMs = Date.parse(input.nowIso);
  const safeBudget = Number.isFinite(input.budgetTokens)
    ? Math.max(0, Math.floor(input.budgetTokens))
    : 0;
  const withNonEmptyFields = input.candidates.filter(
    (candidate) =>
      candidate.subscriptionId.trim() !== "" &&
      candidate.formattedText.trim() !== "" &&
      candidate.observedAtIso.trim() !== "",
  );
  const skippedSubscriptionIds = [
    ...new Set(
      withNonEmptyFields
        .filter((candidate) => candidate.skipReason !== undefined && candidate.skipReason.trim() !== "")
        .map((candidate) => candidate.subscriptionId),
    ),
  ];
  const usable = withNonEmptyFields.filter(
    (candidate) => candidate.skipReason === undefined || candidate.skipReason.trim() === "",
  );
  if (usable.length === 0) {
    return {
      kind: "none",
      omittedSubscriptionIds: [],
      skippedSubscriptionIds,
      reason:
        withNonEmptyFields.length > 0
          ? "all-candidates-skipped-for-this-turn"
          : "no-active-turn-observation",
    };
  }
  if (safeBudget <= SENSE_SECTION_OVERHEAD_TOKENS) {
    return {
      kind: "none",
      omittedSubscriptionIds: usable.map((candidate) => candidate.subscriptionId),
      skippedSubscriptionIds,
      reason: "budget-insufficient",
    };
  }

  const sorted = [...usable].sort((left, right) => {
    if (left.priority !== right.priority) return right.priority - left.priority;
    const byCreated = left.createdAtIso.localeCompare(right.createdAtIso);
    if (byCreated !== 0) return byCreated;
    return left.subscriptionId.localeCompare(right.subscriptionId);
  });

  let remainingTokens = safeBudget - SENSE_SECTION_OVERHEAD_TOKENS;
  const blocks: SenseTurnPlannedBlock[] = [];
  const omittedSubscriptionIds: string[] = [];
  const seenSubscriptionIds = new Set<string>();

  for (const candidate of sorted) {
    if (seenSubscriptionIds.has(candidate.subscriptionId)) continue;
    seenSubscriptionIds.add(candidate.subscriptionId);
    const text = formatSenseEntryText({
      candidate,
      nowMs: Number.isFinite(nowMs) ? nowMs : 0,
    });
    const estimatedTokenCount = estimateRecallTokenCount("- " + text);
    if (estimatedTokenCount > remainingTokens) {
      omittedSubscriptionIds.push(candidate.subscriptionId);
      continue;
    }
    remainingTokens -= estimatedTokenCount;
    blocks.push({
      subscriptionId: candidate.subscriptionId,
      text,
      estimatedTokenCount,
      ...(candidate.rawValue === undefined ? {} : { rawValue: candidate.rawValue }),
    });
  }

  if (blocks.length === 0) {
    return {
      kind: "none",
      omittedSubscriptionIds: [...new Set(omittedSubscriptionIds)],
      skippedSubscriptionIds,
      reason: "budget-insufficient",
    };
  }
  const estimatedTokenCount =
    blocks.reduce((total, block) => total + block.estimatedTokenCount, 0) +
    SENSE_SECTION_OVERHEAD_TOKENS;
  return {
    kind: "inject",
    blocks,
    injectedSubscriptionIds: blocks.map((block) => block.subscriptionId),
    omittedSubscriptionIds,
    skippedSubscriptionIds,
    estimatedTokenCount,
    reason:
      omittedSubscriptionIds.length === 0
        ? "all-turn-subscriptions-fit"
        : "truncated-by-priority-budget",
  };
}
