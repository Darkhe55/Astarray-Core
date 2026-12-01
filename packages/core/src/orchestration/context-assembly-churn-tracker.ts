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
  ASSEMBLY_SECTION_HEADINGS,
  ASSEMBLY_SECTION_IDENTIFIERS,
  type AssemblySectionIdentifier,
} from "./context-assembly-sections.js";
import {
  computeSectionModificationFrequencies,
  planSectionOrder,
} from "./context-assembly-order-analyzer.js";
import type { AssemblySnapshot } from "./context-assembly-order-analyzer.js";

const DEFAULT_MAXIMUM_SNAPSHOTS = 64;

export interface AssemblySectionChurnTrackerOptions {
  readonly maximumSnapshots?: number;
}

export class AssemblySectionChurnTracker {
  private readonly maximumSnapshots: number;
  private readonly snapshots: AssemblySnapshot[] = [];
  private readonly revisions = new Map<AssemblySectionIdentifier, number>();
  private readonly lastHashes = new Map<AssemblySectionIdentifier, string>();

  constructor(options: AssemblySectionChurnTrackerOptions = {}) {
    this.maximumSnapshots = options.maximumSnapshots ?? DEFAULT_MAXIMUM_SNAPSHOTS;
  }

  /** 记录一次装配（提示词全文）。缺标题的分区不计入本次快照。 */
  recordPrompt(promptText: string, capturedAtIso: string): void {
    const sectionTexts = this.splitBySection(promptText);
    const sections: Array<{ sectionIdentifier: string; revision: number }> = [];
    for (const sectionIdentifier of ASSEMBLY_SECTION_IDENTIFIERS) {
      const text = sectionTexts.get(sectionIdentifier);
      if (text === undefined) continue;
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

  /** 按已知标题切块（未知标题不切分，随其所属块）。 */
  private splitBySection(promptText: string): Map<AssemblySectionIdentifier, string> {
    const headingToIdentifier = new Map<string, AssemblySectionIdentifier>();
    for (const sectionIdentifier of ASSEMBLY_SECTION_IDENTIFIERS) {
      headingToIdentifier.set(ASSEMBLY_SECTION_HEADINGS[sectionIdentifier], sectionIdentifier);
    }
    const result = new Map<AssemblySectionIdentifier, string>();
    let currentIdentifier: AssemblySectionIdentifier | null = null;
    const buffer: string[] = [];
    const flush = (): void => {
      if (currentIdentifier === null) return;
      result.set(currentIdentifier, buffer.join("\n"));
    };
    for (const line of promptText.split("\n")) {
      const identifier = headingToIdentifier.get(line.trim());
      if (identifier !== undefined) {
        flush();
        currentIdentifier = identifier;
        buffer.length = 0;
        buffer.push(line);
        continue;
      }
      buffer.push(line);
    }
    flush();
    return result;
  }
}
