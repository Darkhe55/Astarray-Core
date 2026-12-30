/**
 * 本地保全的共享契约类型（2026-12-30，从 local-preservation-service.ts 拆出，用于打破
 * service ↔ helpers 的 import-cycle）。local-preservation-service.ts 继续重导出这些类型，既有导入路径不变。
 */

export type RemoteSyncFailureClass =
  | "failed-network"
  | "failed-authentication"
  | "failed-rejected"
  | "failed-no-remote"
  | "failed-unknown";

export type RemoteSyncStatus =
  | "not-attempted"
  | "attempting"
  | "succeeded"
  | RemoteSyncFailureClass;

export interface RemoteSyncOutcome {
  status: RemoteSyncStatus;
  remoteName: string | null;
  branchName: string | null;
  attemptCount: number;
  lastFailureClass: RemoteSyncFailureClass | null;
  observedAtIso: string;
  observedFailureMessage: string | null;
}

export type PreservationChangeKind =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "unmerged"
  | "untracked";

export interface PreservationChangeEntry {
  relativePath: string;
  changeKind: PreservationChangeKind;
  originalRelativePath: string | null;
  isStaged: boolean;
  isUnstaged: boolean;
}

export interface PreservationTriggerDecision {
  shouldPreserve: boolean;
  classification: RemoteSyncStatus;
  reason: string;
}
