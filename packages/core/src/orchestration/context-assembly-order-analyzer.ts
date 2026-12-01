/**
 * W3 / 用户决策（2026-12-01）：**上下文装配分析器**（纯函数）。
 *
 * 目的：统计上下文各**细化组成部分**（分区）的修改频率，并据此调整装配顺序，
 * 让**修改频率低的分区排在前面**（更稳定 ⇒ 更容易命中 Provider 侧前缀缓存）。
 *
 * 边界：
 * - 只给"建议顺序"与"可解释理由"，**不删除必备内容、不改变分区内容**；
 * - 统计基于**装配快照序列**（每次装配记录各分区 revision）；
 * - 未在统计中出现过的分区按"零修改"处理（最少变更 ⇒ 优先）。
 */
export interface AssemblySectionSnapshot {
  readonly sectionIdentifier: string;
  readonly revision: number;
}

export interface AssemblySnapshot {
  readonly capturedAtIso: string;
  readonly sections: ReadonlyArray<AssemblySectionSnapshot>;
}

export interface SectionModificationStats {
  readonly sectionIdentifier: string;
  /** 观察到的快照数（该分区出现次数）。 */
  readonly observedSnapshotCount: number;
  /** revision 发生变化的次数（相邻两次出现之间比较）。 */
  readonly modificationCount: number;
  /** 最后一次观察到的 revision。 */
  readonly lastRevision: number;
  readonly lastCapturedAtIso: string;
}

function isNonNegativeInteger(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/**
 * 统计各分区修改频率。
 *
 * 计一次"修改"= 相邻两次出现之间 revision 不同（**不看方向**：回退也算变化）。
 * 输出按 `modificationCount` 升序、再按标识升序（确定性）。
 */
export function computeSectionModificationFrequencies(
  snapshots: ReadonlyArray<AssemblySnapshot>,
): ReadonlyArray<SectionModificationStats> {
  const state = new Map<
    string,
    { observedSnapshotCount: number; modificationCount: number; lastRevision: number; lastCapturedAtIso: string }
  >();
  for (const snapshot of snapshots) {
    for (const section of snapshot.sections) {
      if (!isNonNegativeInteger(section.revision)) continue;
      const existing = state.get(section.sectionIdentifier);
      if (existing === undefined) {
        state.set(section.sectionIdentifier, {
          observedSnapshotCount: 1,
          modificationCount: 0,
          lastRevision: section.revision,
          lastCapturedAtIso: snapshot.capturedAtIso,
        });
        continue;
      }
      existing.observedSnapshotCount += 1;
      if (existing.lastRevision !== section.revision) {
        existing.modificationCount += 1;
        existing.lastRevision = section.revision;
      }
      existing.lastCapturedAtIso = snapshot.capturedAtIso;
    }
  }
  return [...state.entries()]
    .map(([sectionIdentifier, value]) => ({ sectionIdentifier, ...value }))
    .sort(
      (left, right) =>
        left.modificationCount - right.modificationCount ||
        left.sectionIdentifier.localeCompare(right.sectionIdentifier),
    );
}

export interface SectionOrderPlan {
  readonly orderedSectionIdentifiers: ReadonlyArray<string>;
  /** 每个位置的依据（可解释；不含分区内容）。 */
  readonly rationale: ReadonlyArray<string>;
}

/**
 * 按"修改频率低者优先"给出装配顺序建议。
 *
 * - 统计中不存在的分区按 0 次修改处理（优先）；
 * - 频率相同按分区标识升序（**确定性**，避免依赖输入顺序）；
 * - 输入中的分区集合与输出完全一致（**不增不减**）。
 */
export function planSectionOrder(input: {
  readonly sectionIdentifiers: ReadonlyArray<string>;
  readonly stats: ReadonlyArray<SectionModificationStats>;
}): SectionOrderPlan {
  const modificationCountBySection = new Map<string, number>();
  for (const stat of input.stats) {
    modificationCountBySection.set(stat.sectionIdentifier, stat.modificationCount);
  }
  const unique = [...new Set(input.sectionIdentifiers)];
  const ordered = [...unique].sort((left, right) => {
    const leftCount = modificationCountBySection.get(left) ?? 0;
    const rightCount = modificationCountBySection.get(right) ?? 0;
    return leftCount - rightCount || left.localeCompare(right);
  });
  const rationale = ordered.map((sectionIdentifier) => {
    const count = modificationCountBySection.get(sectionIdentifier) ?? 0;
    return `${sectionIdentifier}: ${String(count)} 次修改${
      modificationCountBySection.has(sectionIdentifier) ? "" : "（未观测，按 0 次处理）"
    }`;
  });
  return { orderedSectionIdentifiers: ordered, rationale };
}
