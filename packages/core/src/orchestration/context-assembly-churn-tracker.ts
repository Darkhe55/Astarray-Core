/**
 * W3 / 用户决策（2026-12-01）：**装配扰动跟踪器**（分析器的数据来源）。
 *
 * 装配器每次产出提示词后，把各分区文本按标题切块、算内容哈希：
 * - 内容变了 ⇒ 该分区 revision +1；
 * - 每次装配记一条快照（有界）。
 *
 * `orderForNextAssembly()` 基于快照统计给出**下一次装配的分区顺序建议**：
 * - **从未记录** 或 **所有分区都没变过** ⇒ 返回 `undefined`（保持原顺序，零行为变化）；
 * - 否则按"修改频率低者优先"给出顺序（同频按标识升序，确定性）。
 */
import { createHash } from "node:crypto";

import {
  ASSEMBLY_SECTION_IDENTIFIERS,
  type AssemblySectionIdentifier,
} from "./context-assembly-sections.js";
import { splitPromptByAssemblySection } from "./context-assembly-section-text.js";
import {
  computeSectionModificationFrequencies,
  planSectionOrder,
} from "./context-assembly-order-analyzer.js";
import type { AssemblySnapshot } from "./context-assembly-order-analyzer.js";

const DEFAULT_MAXIMUM_SNAPSHOTS = 64;

export interface AssemblySectionChurnTrackerOptions {
  readonly maximumSnapshots?: number;
}

/**
 * ADR-0212 §9（阶段 1 度量）：分区的 churn/再出现指标。
 * `reappearanceCount`：分区"缺席 → 重新出现"的次数——强相关块反复驱逐-召回的
 * 当前近似（句柄级抖动指标在阶段 2 页表层落地后替代它）。
 */
export interface AssemblySectionChurnMetric {
  readonly sectionIdentifier: AssemblySectionIdentifier;
  readonly revision: number;
  readonly reappearanceCount: number;
  readonly isPresentInLatest: boolean;
}

export class AssemblySectionChurnTracker {
  private readonly maximumSnapshots: number;
  private readonly snapshots: AssemblySnapshot[] = [];
  private readonly revisions = new Map<AssemblySectionIdentifier, number>();
  private readonly lastHashes = new Map<AssemblySectionIdentifier, string>();
  private readonly reappearanceCounts = new Map<AssemblySectionIdentifier, number>();
  private previousPresence = new Set<AssemblySectionIdentifier>();

  constructor(options: AssemblySectionChurnTrackerOptions = {}) {
    this.maximumSnapshots = options.maximumSnapshots ?? DEFAULT_MAXIMUM_SNAPSHOTS;
  }

  /** 记录一次装配（提示词全文）。缺标题的分区不计入本次快照。 */
  recordPrompt(promptText: string, capturedAtIso: string): void {
    const sectionTexts = splitPromptByAssemblySection(promptText);
    const sections: Array<{ sectionIdentifier: string; revision: number }> = [];
    const currentPresence = new Set<AssemblySectionIdentifier>();
    for (const sectionIdentifier of ASSEMBLY_SECTION_IDENTIFIERS) {
      const text = sectionTexts.get(sectionIdentifier);
      if (text === undefined) continue;
      currentPresence.add(sectionIdentifier);
      const hash = createHash("sha256").update(text).digest("hex");
      const previousHash = this.lastHashes.get(sectionIdentifier);
      if (previousHash !== hash) {
        this.revisions.set(sectionIdentifier, (this.revisions.get(sectionIdentifier) ?? 0) + 1);
        this.lastHashes.set(sectionIdentifier, hash);
      }
      sections.push({
        sectionIdentifier,
        revision: this.revisions.get(sectionIdentifier) ?? 1,
      });
    }
    // ADR-0212 §9：首个快照之后的"缺席 → 重新出现"计为再出现（驱逐-召回近似）。
    if (this.snapshots.length > 0) {
      for (const sectionIdentifier of currentPresence) {
        if (!this.previousPresence.has(sectionIdentifier)) {
          this.reappearanceCounts.set(
            sectionIdentifier,
            (this.reappearanceCounts.get(sectionIdentifier) ?? 0) + 1,
          );
        }
      }
    }
    this.previousPresence = currentPresence;
    this.snapshots.push({ capturedAtIso, sections });
    while (this.snapshots.length > this.maximumSnapshots) {
      this.snapshots.shift();
    }
  }

  /** 下一次装配建议顺序；`undefined` 表示**保持原顺序**。 */
  orderForNextAssembly(): ReadonlyArray<AssemblySectionIdentifier> | undefined {
    if (this.snapshots.length === 0) return undefined;
    const stats = computeSectionModificationFrequencies(this.snapshots);
    const hasChurn = stats.some((stat) => stat.modificationCount > 0);
    if (!hasChurn) return undefined;
    const latest = this.snapshots[this.snapshots.length - 1];
    if (latest === undefined) return undefined;
    const plan = planSectionOrder({
      sectionIdentifiers: latest.sections.map((section) => section.sectionIdentifier),
      stats,
    });
    return plan.orderedSectionIdentifiers as ReadonlyArray<AssemblySectionIdentifier>;
  }

  snapshotCount(): number {
    return this.snapshots.length;
  }

  /** ADR-0212 §9：分区的 churn/再出现指标快照（只读观测，不影响装配）。 */
  churnMetricsSnapshot(): ReadonlyArray<AssemblySectionChurnMetric> {
    const latest = this.snapshots[this.snapshots.length - 1];
    const latestPresence = new Set(
      latest?.sections.map((section) => section.sectionIdentifier) ?? [],
    );
    return ASSEMBLY_SECTION_IDENTIFIERS.map((sectionIdentifier) => ({
      sectionIdentifier,
      revision: this.revisions.get(sectionIdentifier) ?? 0,
      reappearanceCount: this.reappearanceCounts.get(sectionIdentifier) ?? 0,
      isPresentInLatest: latestPresence.has(sectionIdentifier),
    }));
  }
}
