/**
 * ADR-0212 阶段 3：召回块**双档组装流水线**（强 pin + 弱填充）。
 *
 * 对应 ADR-0212 §5 组装流水线的召回块部分：
 * - **强档**：本次显式请求（回访工具登记，L2）与召回意图点名（关闭胶囊，L3）
 *   的块——必须驻留，内容经 fault 链路 dereference 取回并做字节一致性校验
 *   （无损公理 §1.1 的结构性证明：注入文本 = 后备存储原文）；
 * - **弱档**：上一轮驻留、本轮未被点名的块——按最冷优先在弱档预算内填充，
 *   不进预算即驱逐（`syncResidency` 对账）。**缺省弱档预算 = 0 ⇒ 与阶段 2
 *   之前的行为逐字一致**（弱档是纯增量，不改变既有输出）；
 * - **容量校验**：强档 token 超预算 ⇒ 显式 `working-set-overflow` 信号（§8）；
 *   是否阻塞由 `isOverflowBlocking` 决定（缺省 false ⇒ 只观测不改行为）。
 *
 * 本模块是纯组装逻辑，不持有存储；取回端口由调用方按候选集注入。
 */
import { DomainError } from "../core/errors.js";
import { estimateRecallTokenCount } from "./context-recall-controller.js";
import { mergeRecalledContextBlocks } from "./context-prompt-assembler.js";
import {
  admitWeakCandidates,
  planWeakVictimization,
} from "./context-substrate-eviction-policy.js";
import type { ContextSubstrateFaultHandler } from "./context-substrate-fault-handler.js";
import {
  deriveContextBlockHandle,
  type ContextBlockHandle,
  type ContextBlockIdentity,
  type ContextSubstratePageTable,
  type SubstrateOverflowSignalEvent,
  type SubstratePressureSignalEvent,
} from "./context-substrate-page-table.js";

export interface SubstrateRecallCandidate {
  readonly contextNodeIdentifier: string;
  readonly sourceRevision: number;
  readonly text: string;
}

export interface SubstrateRecallBlock extends SubstrateRecallCandidate {
  /** 强档 = 本次点名驻留；弱档 = 余量填充（可随时驱逐，ADR-0212 §1.2）。 */
  readonly tier: "strong" | "weak";
}

export type SubstrateOverflowSignalSink = (
  event: SubstrateOverflowSignalEvent | SubstratePressureSignalEvent,
) => void | Promise<void>;

/**
 * ADR-0212 §3 晋升端口（阶段 4）：把 recallCount 达阈值的块写入长期记忆。
 * "rejected" = 长期记忆侧拒绝（如内容发布性检查）——晋升失败不破坏装配，
 * 块保持原档位，后续召回达到条件会重试。
 */
export type SubstratePromotionPort = (input: {
  readonly identity: ContextBlockIdentity;
  readonly content: string;
  readonly recallCount: number;
  readonly nowIso: string;
}) => Promise<"promoted" | "rejected">;

export interface SubstrateRecallPipelineInput {
  readonly agentInstanceIdentifier: string;
  readonly missionTaskIdentifier: string;
  /** 显式回访登记的候选块（登记为 L2 后备）。 */
  readonly explicitBlocks: ReadonlyArray<SubstrateRecallCandidate>;
  /** 召回意图点名的候选块（登记为 L3 长期）。 */
  readonly intentBlocks: ReadonlyArray<SubstrateRecallCandidate>;
  readonly pageTable: ContextSubstratePageTable;
  readonly faultHandler: ContextSubstrateFaultHandler;
  /** 弱档填充预算（token；0 = 不填充，行为与阶段 2 之前一致）。 */
  readonly weakBudgetTokens: number;
  /** 强档容量预算（token；null = 不做容量校验）。 */
  readonly strongBudgetTokens: number | null;
  /** 溢出时是否阻塞本次组装（false = 只发信号，缺省行为）。 */
  readonly isOverflowBlocking: boolean;
  /**
   * ADR-0212 §3（阶段 4）：recallCount 驱动的晋升。缺省不启用；
   * recallThreshold > 0 时，major fault 召回达阈值的强档块经 port 写入长期记忆，
   * 成功后页表档位升为 L3（handle-promoted 事件）。
   */
  readonly promotion?: {
    readonly recallThreshold: number;
    readonly port: SubstratePromotionPort;
  };
  readonly signalSink?: SubstrateOverflowSignalSink;
  readonly nowIso: string;
}

function toIdentity(
  agentInstanceIdentifier: string,
  block: SubstrateRecallCandidate,
): {
  readonly agentInstanceIdentifier: string;
  readonly contextNodeIdentifier: string;
  readonly sourceRevision: number;
} {
  return {
    agentInstanceIdentifier,
    contextNodeIdentifier: block.contextNodeIdentifier,
    sourceRevision: block.sourceRevision,
  };
}

function buildFetchPort(
  candidates: ReadonlyArray<SubstrateRecallCandidate>,
): (identity: {
  readonly contextNodeIdentifier: string;
  readonly sourceRevision: number;
}) => string | null {
  return (identity) =>
    candidates.find(
      (candidate) =>
        candidate.contextNodeIdentifier === identity.contextNodeIdentifier &&
        candidate.sourceRevision === identity.sourceRevision,
    )?.text ?? null;
}

export async function runSubstrateRecallPipeline(
  input: SubstrateRecallPipelineInput,
): Promise<SubstrateRecallBlock[]> {
  const {
    agentInstanceIdentifier,
    pageTable,
    faultHandler,
    nowIso,
  } = input;
  /** 1. 登记后备目录项（幂等）：显式 = L2，意图 = L3。 */
  for (const block of input.explicitBlocks) {
    pageTable.registerBackingBlock({
      identity: toIdentity(agentInstanceIdentifier, block),
      costTier: "L2",
      tokenSize: estimateRecallTokenCount(block.text),
      nowIso,
    });
  }
  for (const block of input.intentBlocks) {
    pageTable.registerBackingBlock({
      identity: toIdentity(agentInstanceIdentifier, block),
      costTier: "L3",
      tokenSize: estimateRecallTokenCount(block.text),
      nowIso,
    });
  }
  /** 2. 强档 = 合并后的点名集合（显式优先去重）。 */
  const strongCandidates = mergeRecalledContextBlocks(
    input.explicitBlocks,
    input.intentBlocks,
  );
  const strongHandles = strongCandidates.map((block) =>
    deriveContextBlockHandle(toIdentity(agentInstanceIdentifier, block)),
  );
  /** 3. 容量校验：强档超预算 ⇒ 显式信号（§5 第 2 步 / §8）。 */
  const strongTokenCount = strongCandidates.reduce(
    (total, block) => total + estimateRecallTokenCount(block.text),
    0,
  );
  if (
    input.strongBudgetTokens !== null &&
    strongTokenCount > input.strongBudgetTokens
  ) {
    const signal: SubstrateOverflowSignalEvent = {
      schemaVersion: 1,
      eventType: "working-set-overflow",
      recordedAtIso: nowIso,
      agentInstanceIdentifier,
      missionTaskIdentifier: input.missionTaskIdentifier,
      requiredTokens: strongTokenCount,
      budgetTokens: input.strongBudgetTokens,
      strongHandleCount: strongHandles.length,
      isBlocking: input.isOverflowBlocking,
    };
    try {
      await input.signalSink?.(signal);
    } catch {
      // 信号写出失败不阻断装配（诊断不破坏装配）
    }
    if (input.isOverflowBlocking) {
      throw new DomainError(
        "working-set-overflow",
        `强相关召回块超预算（${String(strongTokenCount)} > ${String(
          input.strongBudgetTokens,
        )} token）：请拆分任务或缩小召回范围（task=${input.missionTaskIdentifier}）`,
      );
    }
  }
  /**
   * 4. 强档取回：逐句柄 dereference（L1→L2→L3），注入文本 = 取回原文。
   * 与候选文本不一致 ⇒ 无损公理被破坏，fail-closed 抛出（不静默注入替身）。
   */
  const strongBlocks: SubstrateRecallBlock[] = [];
  const strongFetchPorts = {
    l2Fetch: buildFetchPort(input.explicitBlocks),
    l3Fetch: buildFetchPort(input.intentBlocks),
  };
  for (const [index, block] of strongCandidates.entries()) {
    const handle = strongHandles[index] as ContextBlockHandle;
    const result = await faultHandler.dereference(handle, nowIso, strongFetchPorts);
    if (result.kind === "unknown-handle" || result.kind === "content-unavailable") {
      throw new DomainError(
        "context-substrate-content-unavailable",
        `强相关召回块无法取回（node=${block.contextNodeIdentifier}, ` +
          `revision=${String(block.sourceRevision)}）：不注入替身`,
      );
    }
    if (result.content !== block.text) {
      throw new DomainError(
        "context-substrate-lossless-violation",
        `召回块取回内容与后备登记不一致（node=${block.contextNodeIdentifier}）：` +
          "违反无损公理，拒绝装配",
      );
    }
    strongBlocks.push({ ...block, tier: "strong" });
    /**
     * 阶段 4（ADR-0212 §3）：recallCount 达阈值 ⇒ 晋升 L3 老年代。
     * 长期记忆拒绝/异常 ⇒ 保持原档位不阻断装配（晋升不是装配的前置条件）。
     */
    if (
      input.promotion !== undefined &&
      input.promotion.recallThreshold > 0
    ) {
      const entry = pageTable.lookup(handle);
      if (
        entry !== undefined &&
        entry.costTier !== "L3" &&
        entry.recallCount >= input.promotion.recallThreshold
      ) {
        try {
          const outcome = await input.promotion.port({
            identity: entry.identity,
            content: result.content,
            recallCount: entry.recallCount,
            nowIso,
          });
          if (outcome === "promoted") {
            pageTable.promote(handle, nowIso);
          }
        } catch {
          // 晋升端口异常不破坏装配
        }
      }
    }
  }
  /**
   * 5. 弱档填充：上轮驻留、本轮未点名的块，经 Clock 置换策略（ADR-0212 §6）
   * 在弱档预算内准入——引用位为 0 的先让位，命中过的给二次机会；
   * 两轮扫完仍不足 ⇒ weak-cache-pressure 信号（只记指标）。
   * 取回失败（缓存副本已逐出）⇒ 按驱逐处理并跳过（弱档让位不算错误）。
   */
  const weakBlocks: SubstrateRecallBlock[] = [];
  const weakHandles = new Set<ContextBlockHandle>();
  if (input.weakBudgetTokens > 0) {
    const strongHandleSet = new Set(strongHandles);
    const weakCandidates = pageTable
      .listEntries()
      .filter(
        (entry) =>
          entry.residency === "resident" &&
          entry.identity.agentInstanceIdentifier === agentInstanceIdentifier &&
          !strongHandleSet.has(entry.handle),
      );
    const totalCandidateTokens = weakCandidates.reduce(
      (total, entry) => total + entry.tokenSize,
      0,
    );
    let victimHandleSet = new Set<ContextBlockHandle>();
    if (totalCandidateTokens > input.weakBudgetTokens) {
      const plan = planWeakVictimization({
        candidates: weakCandidates,
        neededFreeTokens: totalCandidateTokens - input.weakBudgetTokens,
      });
      for (const handle of plan.victimHandles) {
        pageTable.markEvicted(handle, nowIso);
      }
      for (const handle of plan.secondChancedHandles) {
        pageTable.clearReferenceBit(handle);
      }
      if (plan.isPressure) {
        try {
          await input.signalSink?.({
            schemaVersion: 1,
            eventType: "weak-cache-pressure",
            recordedAtIso: nowIso,
            agentInstanceIdentifier,
            missionTaskIdentifier: input.missionTaskIdentifier,
            neededFreeTokens: totalCandidateTokens - input.weakBudgetTokens,
            freedTokens: plan.freedTokens,
            victimCount: plan.victimHandles.length,
          });
        } catch {
          // 信号写出失败不阻断装配（诊断不破坏装配）
        }
      }
      victimHandleSet = new Set(plan.victimHandles);
    }
    const admitted = admitWeakCandidates({
      candidates: weakCandidates,
      victimHandles: victimHandleSet,
    });
    for (const entry of admitted) {
      const result = await faultHandler.dereference(entry.handle, nowIso);
      if (result.kind !== "resident-hit" && result.kind !== "fault") {
        pageTable.markEvicted(entry.handle, nowIso);
        continue;
      }
      weakHandles.add(entry.handle);
      weakBlocks.push({
        contextNodeIdentifier: entry.identity.contextNodeIdentifier,
        sourceRevision: entry.identity.sourceRevision,
        text: result.content,
        tier: "weak",
      });
    }
  }
  /** 6. 驻留对账：本轮强 ∪ 弱之外的本个体块记 evicted（跨个体不动）。 */
  pageTable.syncResidency(
    new Set([...strongHandles, ...weakHandles]),
    nowIso,
    { agentInstanceIdentifier },
  );
  return [...strongBlocks, ...weakBlocks];
}
