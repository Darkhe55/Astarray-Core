/**
 * 任务提交幂等账目（2026-12-19，从 public-sdk.ts 拆出）。
 *
 * 纯类型 + 纯解析函数（无运行时依赖），行为与导出面保持不变。
 */
export interface TaskIdempotencyLedgerEntry {
  sessionIdentifier: string;
  idempotencyKey: string;
  /** 规范化完整参数哈希（同键异参据此拒绝）。 */
  inputHash: string;
  taskIdentifier: string;
  missionIdentifier: string | null;
  claimedAtIso: string;
  settledAtIso: string | null;
}

/** 解析幂等账目文件（容错：结构非法视为空账目，不伪造历史）。 */
export function parseTaskIdempotencyLedger(rawText: string): TaskIdempotencyLedgerEntry[] {
  return parseTaskIdempotencyLedgerWithIntegrity(rawText).entries;
}

/** 幂等账目**完整性结果**（RELIABILITY-01-02 · R4 返修）。 */
export interface TaskIdempotencyLedgerIntegrity {
  /** 可安全使用的条目（结构非法条目不会进入这里）。 */
  entries: TaskIdempotencyLedgerEntry[];
  /**
   * 账目是否**损坏/不可全信**。
   *
   * 为 true 时调用方**不得**把 `entries` 当作"完整的既有历史"：文件存在却读不全，
   * 意味着部分 `(sessionId, idempotencyKey)` 的既有 claim 已不可知，
   * 直接按空账目继续会**重复执行**并可能产生重复副作用。
   */
  isCorrupted: boolean;
  /** 损坏原因（未损坏时为 null）。 */
  corruptionReason: string | null;
  /** 被丢弃的**结构非法**条目数（>0 即视为损坏）。 */
  unusableEntryCount: number;
}

/**
 * 解析幂等账目并**如实报告完整性**（R4：不得把"损坏"静默降级成"全新开始"）。
 *
 * 与 `parseTaskIdempotencyLedger` 的区别：后者为兼容既有调用保留"损坏 → 空数组"行为，
 * 本函数把损坏**显式暴露**出来，供入口在继续受理任务前决策（fail-closed）。
 */
export function parseTaskIdempotencyLedgerWithIntegrity(
  rawText: string,
): TaskIdempotencyLedgerIntegrity {
  const corrupted = (reason: string, entries: TaskIdempotencyLedgerEntry[] = [], unusableEntryCount = 0) => ({
    entries,
    isCorrupted: true,
    corruptionReason: reason,
    unusableEntryCount,
  });

  let parsed: { schemaVersion?: unknown; entries?: unknown };
  try {
    parsed = JSON.parse(rawText) as { schemaVersion?: unknown; entries?: unknown };
  } catch (error) {
    return corrupted("幂等账目不是合法 JSON：" + (error as Error).message);
  }
  if (parsed === null || typeof parsed !== "object") {
    return corrupted("幂等账目顶层不是对象");
  }
  if (parsed.schemaVersion !== 1) {
    return corrupted(
      "幂等账目 schemaVersion 不是 1（实际 " + String(parsed.schemaVersion) + "）",
    );
  }
  if (!Array.isArray(parsed.entries)) {
    return corrupted("幂等账目 entries 不是数组");
  }

  const entries: TaskIdempotencyLedgerEntry[] = [];
  let unusableEntryCount = 0;
  for (const rawEntry of parsed.entries) {
    if (rawEntry === null || typeof rawEntry !== "object") {
      unusableEntryCount += 1;
      continue;
    }
    const record = rawEntry as Record<string, unknown>;
    if (
      typeof record.sessionIdentifier !== "string" ||
      typeof record.idempotencyKey !== "string" ||
      typeof record.inputHash !== "string" ||
      typeof record.taskIdentifier !== "string" ||
      typeof record.claimedAtIso !== "string"
    ) {
      unusableEntryCount += 1;
      continue;
    }
    entries.push({
      sessionIdentifier: record.sessionIdentifier,
      idempotencyKey: record.idempotencyKey,
      inputHash: record.inputHash,
      taskIdentifier: record.taskIdentifier,
      missionIdentifier:
        typeof record.missionIdentifier === "string" ? record.missionIdentifier : null,
      claimedAtIso: record.claimedAtIso,
      settledAtIso: typeof record.settledAtIso === "string" ? record.settledAtIso : null,
    });
  }
  if (unusableEntryCount > 0) {
    // 合法条目仍保留（不因脏条目丢弃好数据），但必须显式标记"不可全信"。
    return corrupted(
      "幂等账目存在 " + String(unusableEntryCount) + " 条结构非法条目：既有 claim 不完整",
      entries,
      unusableEntryCount,
    );
  }
  return { entries, isCorrupted: false, corruptionReason: null, unusableEntryCount: 0 };
}
