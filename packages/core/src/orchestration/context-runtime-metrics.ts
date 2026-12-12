/**
 * 上下文运行时缓存/指标（T09A-R1-04）。
 *
 * - 原始事件来自真实装配与回访路径（JSONL 持久化），指标由事件纯函数复算；
 * - 本地缓存（选择/分层缓存）估算与 Provider 返回的 usage 严格区分；
 * - 样本/分母随指标一起输出；样本不足时明确标注不可比，不虚报性能。
 */
import {
  computeContextLifecycleMetrics,
  type ContextLifecycleEvent,
  type ContextLifecycleMetrics,
} from "./context-lifecycle-metrics.js";

export const CONTEXT_RUNTIME_METRICS_VERSION = 1;
export const MINIMUM_SAMPLE_SIZE_FOR_PERCENTAGE_BENEFIT = 10;

export type ContextAssemblyCacheStatus = "hit" | "miss" | "bypass" | "stale-reject";

export interface ContextAssemblyRuntimeEvent {
  schemaVersion: 1;
  eventType: "context-assembly";
  recordedAtIso: string;
  missionId: string;
  agentInstanceId: string;
  taskIdentifier: string;
  cacheStatus: ContextAssemblyCacheStatus;
  /** 失效原因（仅 miss/stale-reject 时给出，便于“精准失效”审计）。 */
  invalidationReason: string | null;
  injectedGlobalDecisionCount: number;
  injectedFrontierNodeCount: number;
  excludedClosedNodeCount: number;
  estimatedInjectedTokenCount: number;
  budgetPolicyRevision: number;
  effectiveBudgetTokens: number;
  /**
   * ADR-0212 §9（阶段 1）：按装配分区的 token 估算分解（强/弱/存根三档的分析输入；
   * 分区 → 档位的映射在分析侧完成）。可选：旧事件与未埋点路径缺省，参与覆盖率统计。
   */
  sectionTokenEstimates?: Partial<Record<string, number>>;
  /**
   * ADR-0212 §9（阶段 3）：召回块的强/弱档 token 分解（三档记账的召回块部分）。
   * 可选：仅当本次召回块带档位标注时给出（缺省路径不填，旧事件不受影响）。
   */
  recalledBlockTierTokenEstimates?: {
    readonly strongTokens: number;
    readonly weakTokens: number;
  };
}

export interface ProviderCacheUsageObservation {
  available: boolean;
  /** Provider 返回的缓存命中 token（可用时）。 */
  cachedTokenCount: number | null;
  reason: string | null;
}

export interface ContextRuntimeMetrics {
  metricsVersion: number;
  eventSchemaVersion: number;
  sampleSize: number;
  denominators: {
    assemblyEventCount: number;
    hitCount: number;
    missCount: number;
    bypassCount: number;
    staleRejectCount: number;
  };
  localCacheEstimate: {
    hitRatio: number | null;
    estimatedReusedTokenCount: number;
    estimatedInjectedTokenCount: number;
  };
  invalidationReasonCounts: Record<string, number>;
  providerCacheUsage: ProviderCacheUsageObservation;
  lifecycleMetrics: ContextLifecycleMetrics | null;
  /**
   * ADR-0212 §9（阶段 1）：分区 token 分解的观测汇总。
   * - `decompositionCoverage`：携带分区分解的事件占比——记账覆盖率的当前近似，
   *   目标是收敛到 1（全部装配都有分解）；
   * - `sectionTokenTotals`：只统计**携带分解**的事件（缺分解的事件不参与，
   *   不把未知当零）；无分解事件时为空对象，并在 `note` 说明口径。
   */
  substrateObservation: {
    eventsWithSectionDecomposition: number;
    decompositionCoverage: number | null;
    sectionTokenTotals: Record<string, number>;
    note: string | null;
  };
  percentageBenefitReportable: boolean;
  percentageBenefitNote: string | null;
}

export function computeContextRuntimeMetrics(input: {
  assemblyEvents: ContextAssemblyRuntimeEvent[];
  lifecycleEvents?: ContextLifecycleEvent[];
  providerCacheUsage?: ProviderCacheUsageObservation;
}): ContextRuntimeMetrics {
  const events = input.assemblyEvents.filter(
    (event) => event.schemaVersion === 1 && event.eventType === "context-assembly",
  );
  const hitCount = events.filter((event) => event.cacheStatus === "hit").length;
  const missCount = events.filter((event) => event.cacheStatus === "miss").length;
  const bypassCount = events.filter((event) => event.cacheStatus === "bypass").length;
  const staleRejectCount = events.filter(
    (event) => event.cacheStatus === "stale-reject",
  ).length;
  const invalidationReasonCounts: Record<string, number> = {};
  for (const event of events) {
    if (event.invalidationReason !== null) {
      invalidationReasonCounts[event.invalidationReason] =
        (invalidationReasonCounts[event.invalidationReason] ?? 0) + 1;
    }
  }
  const estimatedInjectedTokenCount = events.reduce(
    (total, event) => total + event.estimatedInjectedTokenCount,
    0,
  );
  const estimatedReusedTokenCount = events
    .filter((event) => event.cacheStatus === "hit")
    .reduce((total, event) => total + event.estimatedInjectedTokenCount, 0);
  const sampleSize = events.length;
  const percentageBenefitReportable =
    sampleSize >= MINIMUM_SAMPLE_SIZE_FOR_PERCENTAGE_BENEFIT;
  const eventsWithDecomposition = events.filter(
    (event) => event.sectionTokenEstimates !== undefined,
  );
  const sectionTokenTotals: Record<string, number> = {};
  for (const event of eventsWithDecomposition) {
    for (const [sectionIdentifier, tokenCount] of Object.entries(
      event.sectionTokenEstimates ?? {},
    )) {
      if (tokenCount === undefined) {
        continue;
      }
      sectionTokenTotals[sectionIdentifier] =
        (sectionTokenTotals[sectionIdentifier] ?? 0) + tokenCount;
    }
  }
  return {
    metricsVersion: CONTEXT_RUNTIME_METRICS_VERSION,
    eventSchemaVersion: 1,
    sampleSize,
    denominators: {
      assemblyEventCount: events.length,
      hitCount,
      missCount,
      bypassCount,
      staleRejectCount,
    },
    localCacheEstimate: {
      hitRatio: sampleSize === 0 ? null : hitCount / sampleSize,
      estimatedReusedTokenCount,
      estimatedInjectedTokenCount,
    },
    invalidationReasonCounts,
    providerCacheUsage: input.providerCacheUsage ?? {
      available: false,
      cachedTokenCount: null,
      reason: "本轮未采集 Provider usage（适配器未请求 usage 字段），不得用本地估算替代",
    },
    lifecycleMetrics:
      input.lifecycleEvents === undefined
        ? null
        : computeContextLifecycleMetrics(input.lifecycleEvents),
    substrateObservation: {
      eventsWithSectionDecomposition: eventsWithDecomposition.length,
      decompositionCoverage:
        sampleSize === 0 ? null : eventsWithDecomposition.length / sampleSize,
      sectionTokenTotals,
      note:
        eventsWithDecomposition.length === 0
          ? "本轮事件均未携带分区 token 分解（旧事件或未埋点路径），汇总为空，不把未知当零"
          : null,
    },
    percentageBenefitReportable,
    percentageBenefitNote: percentageBenefitReportable
      ? null
      : "样本不足（< " +
        MINIMUM_SAMPLE_SIZE_FOR_PERCENTAGE_BENEFIT +
        " 次装配事件）：命中率可观察，但不得据此宣称百分比收益",
  };
}
