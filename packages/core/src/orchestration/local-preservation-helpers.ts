/**
 * 本地保全的纯辅助函数（2026-12-30，从 local-preservation-service.ts 拆出）。
 *
 * - evaluateRemoteSyncPreservationTrigger：按 ADR-0041 §3 判定同步结果是否需要本地保全（行为逐字保留）；
 * - matchesExcludedPattern / parsePorcelainV2 / toChangeKind：排除模式匹配与 git status --porcelain=v2 解析。
 * local-preservation-service.ts 继续重导出 evaluateRemoteSyncPreservationTrigger，既有导入路径不变。
 */
import type {
  PreservationChangeEntry,
  PreservationChangeKind,
  PreservationTriggerDecision,
  RemoteSyncOutcome,
} from "./local-preservation-contracts.js";

export function evaluateRemoteSyncPreservationTrigger(
  outcome: RemoteSyncOutcome,
): PreservationTriggerDecision {
  if (outcome.status === "succeeded") {
    return {
      shouldPreserve: false,
      classification: outcome.status,
      reason: "remote-sync-succeeded: 同步成功，不需要本地保全",
    };
  }
  if (outcome.status === "not-attempted" || outcome.status === "attempting") {
    return {
      shouldPreserve: false,
      classification: outcome.status,
      reason: "remote-sync-not-failed: 尚未发生同步失败，不需要本地保全",
    };
  }
  return {
    shouldPreserve: true,
    classification: outcome.status,
    reason:
      outcome.status === "failed-network"
        ? "remote-sync-failed-network: 网络失败立即保全（不等待重试耗尽）"
        : "remote-sync-failed: " + outcome.status + " 记录原因并保全",
  };
}

export interface ParsedPorcelainState {
  changeEntries: PreservationChangeEntry[];
  untrackedRelativePaths: string[];
  parseFailures: string[];
}

export function matchesExcludedPattern(
  relativePath: string,
  pattern: string,
): boolean {
  if (pattern.endsWith("/")) {
    const directoryName = pattern.slice(0, -1);
    return (
      relativePath === directoryName ||
      relativePath.startsWith(pattern) ||
      relativePath.includes("/" + pattern)
    );
  }
  if (pattern.startsWith("*.")) {
    return relativePath.endsWith(pattern.slice(1));
  }
  return (
    relativePath === pattern || relativePath.endsWith("/" + pattern)
  );
}

export function parsePorcelainV2(rawText: string): ParsedPorcelainState {
  const changeEntries: PreservationChangeEntry[] = [];
  const untrackedRelativePaths: string[] = [];
  const parseFailures: string[] = [];
  const records = rawText.split("\u0000").filter((record) => record !== "");
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] as string;
    const recordType = record.slice(0, 2);
    if (recordType === "1 ") {
      const fields = record.slice(2).split(" ");
      const statusCharacters = fields[0] ?? "..";
      const relativePath = fields.slice(7).join(" ");
      changeEntries.push({
        relativePath,
        changeKind: toChangeKind(statusCharacters, relativePath, null),
        originalRelativePath: null,
        isStaged: statusCharacters[0] !== ".",
        isUnstaged: statusCharacters[1] !== ".",
      });
    } else if (recordType === "2 ") {
      const fields = record.slice(2).split(" ");
      const statusCharacters = fields[0] ?? "..";
      const relativePath = fields.slice(8).join(" ");
      const originalRelativePath = records[index + 1] ?? null;
      index += 1;
      changeEntries.push({
        relativePath,
        changeKind: "renamed",
        originalRelativePath:
          originalRelativePath === undefined ? null : originalRelativePath,
        isStaged: statusCharacters[0] !== ".",
        isUnstaged: statusCharacters[1] !== ".",
      });
    } else if (recordType === "u ") {
      const relativePath = record.slice(2).split(" ").slice(9).join(" ");
      changeEntries.push({
        relativePath,
        changeKind: "unmerged",
        originalRelativePath: null,
        isStaged: false,
        isUnstaged: true,
      });
    } else if (recordType === "? ") {
      const relativePath = record.slice(2);
      untrackedRelativePaths.push(relativePath);
      changeEntries.push({
        relativePath,
        changeKind: "untracked",
        originalRelativePath: null,
        isStaged: false,
        isUnstaged: true,
      });
    } else if (record.trim() !== "") {
      parseFailures.push("porcelain-record-unparsed: " + record.slice(0, 40));
    }
  }
  return { changeEntries, untrackedRelativePaths, parseFailures };
}

export function toChangeKind(
  statusCharacters: string,
  relativePath: string,
  originalRelativePath: string | null,
): PreservationChangeKind {
  if (statusCharacters.includes("U")) {
    return "unmerged";
  }
  if (originalRelativePath !== null || statusCharacters.includes("R")) {
    return "renamed";
  }
  if (statusCharacters.includes("D")) {
    return "deleted";
  }
  if (statusCharacters.includes("A")) {
    return "added";
  }
  void relativePath;
  return "modified";
}
