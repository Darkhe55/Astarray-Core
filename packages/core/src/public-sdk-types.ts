/**
 * SDK 公开 DTO 类型（2026-11-29：从 public-sdk.ts 拆出，类型级迁移、零行为变化）。
 *
 * 只放**对外类型契约**；门面通过 `export * from "./public-sdk-types.js"` 再导出，
 * 既有导入路径与名字不变。
 */
import type { AgentMode } from "./core/types.js";
import type {
  AcceptanceEntry,
  AccuracyTier,
  EvidenceReference,
} from "./orchestration/task-accuracy-verifier.js";
import type { RemoteSyncStatus } from "./orchestration/local-preservation-service.js";
import type { SummaryDetailLevel } from "./summarization/summary-manifest.js";
import type { MainController } from "./orchestration/main-controller.js";

export type PublicTaskStatus =
  | "accepted"
  /**
   * SMART-01：**已接收并持久化，但未越窗启动**。
   *
   * 与 `accepted` 的区别：`accepted` 已有 mission 在跑，`queued` 还没有
   * （它排在指令窗口外，等槽位释放后**只补一条**）。
   */
  | "queued"
  | "running"
  | "blocked"
  | "done"
  | "failed"
  | "cancelled";

/** 公开会话状态（公共 DTO；不含内部字段）。 */
export interface PublicSessionState {
  sessionId: string;
  mode: AgentMode;
  status: "idle" | "running" | "blocked" | "closed";
}

/** 公开任务结果（公共 DTO）。 */
export interface PublicTaskResult {
  taskIdentifier: string;
  status: PublicTaskStatus;
  /** 本地 mission 标识；accepted 后必填，用于 query/cancel。 */
  missionIdentifier: string | null;
  summaryPreview: string | null;
}

/** 公开事件（订阅用；不含凭据/内部执行细节）。 */
export type PublicAstarrayEvent = (
  | { eventType: "session-status"; sessionId: string; status: PublicSessionState["status"] }
  | { eventType: "task-status"; taskIdentifier: string; status: PublicTaskStatus }
  | { eventType: "task-finished"; taskIdentifier: string; status: PublicTaskStatus }
  | {
      eventType: "budget-policy-updated";
      budgetPolicyRevision: number;
      configuredMaximumGlobalContextTokenCount: number;
    }
  /**
   * EXEC-01-04：受控执行的状态事件。
   *
   * 只带**状态视图**字段：不含后端句柄、不含输出正文（输出另走
   * `readProcessExecutionOutput` 且返回前脱敏）。失败原因也先脱敏再发。
   */
  | {
      eventType: "execution-status";
      executionId: string;
      status: string;
      exitCode: number | null;
      failureReason: string | null;
      terminationKind: string | null;
    }
) & {
  /** 权威状态 revision（任务链 revision；会话事件用会话内单调计数）。 */
  revision: number;
  /** 幂等 ID：同一事件重复投递时可用于去重。 */
  idempotencyId: string;
};

/** 状态订阅端口（不暴露 IPC 地址）。 */
export interface PublicEventSubscriptionPort {
  subscribe(
    listener: (event: PublicAstarrayEvent) => void,
  ): { unsubscribe(): void };
}

/**
 * 公共应用服务端口：CLI/TUI/外部消费者共用的应用能力视图。
 * 只暴露公共能力（任务状态、模式、权限组控制面），不暴露内部装配与存储。
 */
export type PublicApplicationService = Pick<
  MainController,
  | "getActiveMissionIds"
  | "queryMissionStatus"
  | "getMetricsSnapshot"
  | "handleUserMessage"
  | "cancelMission"
  | "sendSchedulerInstruction"
  | "grantSessionAuthorization"
  | "transitionMode"
  | "getCurrentPermissionProfileReference"
  | "listPermissionProfiles"
  | "switchPermissionProfile"
  | "createPermissionProfile"
  | "resetPermissionProfile"
  | "deletePermissionProfile"
  | "listPermissionCapabilities"
  | "readPermissionProfile"
  | "updatePermissionCapabilityDecision"
  | "renamePermissionProfile"
  | "exportPermissionProfile"
  | "importPermissionProfile"
  | "listPermissionToolOverview"
  | "previewToolPermission"
  | "updatePermissionToolDecision"
>;

/** 公开 mission 状态（SDK/CLI 共用视图）。 */
export interface PublicMissionState {
  missionIdentifier: string;
  status: PublicTaskStatus;
}

/**
 * 公开上下文预算与装配实际值（GUI-01-R-03）。
 * 只含配置值、有效值、revision 与样本数；不含状态目录、凭据或模型上下文正文。
 */
/** 公开上下文预算视图（定义已迁到 context-facet，对外导出保持不变）。 */
export type { PublicContextSettings } from "./public-sdk-facets/context-facet.js";

/** 公开恢复 mission 视图（不含租约持有进程标识等内部字段）。 */
export interface PublicRecoveryMissionView {
  missionIdentifier: string;
  exists: boolean;
  reconciliationRequired: boolean;
  status: string | null;
  isCorrupted: boolean;
  pendingTaskCount: number | null;
  hasTrustedCheckpoint: boolean;
  isLeaseActive: boolean;
  /** GUI-02-04：恢复前必须**重新鉴权**的能力类型（空数组表示无需重新鉴权）。 */
  requiredReauthorizationTypes: string[];
}

export interface PublicRecoveryOverview {
  missions: PublicRecoveryMissionView[];
  requiresDecisionMissions: string[];
}

/**
 * 公开待追认项（GUI-01-R-03b）。
 * 每个条目绑定具体 `agentInstanceId`（owner），不合并不同 Agent 的上下文。
 */
export interface PublicPendingVerification {
  ownerAgentInstanceId: string;
  taskIdentifier: string;
  contextNodeIdentifier: string;
  contextGraphRevision: number;
  humanSteps: string;
  risks: string[];
  artifactOrCommitReferences: string[];
  automaticTestReferences: string[];
  createdAtIso: string;
}

/** SUM-01-04a：摘要来源概要（工作台/CLI 列表用；不含本地路径）。 */
export interface PublicSummarySourceSummary {
  sourceKind: "conversation" | "work-archive" | "report" | "deferred-file";
  sourceIdentifier: string;
  manifestRevision: number;
  coveredThroughSourceRevision: number;
  chunkCount: number;
  pendingSourceRevisionCount: number;
  narrativeCharacterCount: number;
  generatorVersion: string;
}

/** 公开资源观测（磁盘索引大小、返回量、耗时、原文访问次数）。 */
export interface PublicSummaryResourceMetrics {
  manifestFileBytes: number;
  chunkCount: number;
  narrativeCharacterCount: number;
  returnedUnitCount: number;
  wallMilliseconds: number;
  sourceAccessCount: number;
  diskReadOperationCount: number;
  isReturnBounded: boolean;
}

export interface PublicSummaryEvidencePointer {
  sourceIdentifier: string;
  sourceRevision: number;
  contentHash: string;
}

export interface PublicSummaryChunkView {
  chunkIdentifier: string;
  sourceRevisionFrom: number;
  sourceRevisionTo: number;
  themeIdentifier: string;
  excerpt: string;
  isExcerptBounded: boolean;
  evidencePointers: PublicSummaryEvidencePointer[];
}

export interface PublicSummaryView {
  kind: "page";
  sourceIdentifier: string;
  detailLevel: SummaryDetailLevel;
  manifestRevision: number;
  chunks: PublicSummaryChunkView[];
  hasMore: boolean;
  nextPageIndex: number | null;
  coverage: {
    coveredThroughSourceRevision: number;
    pendingSourceRevisions: number[];
    chunkCount: number;
  };
  themeSummaries: Array<{ themeIdentifier: string; chunkCount: number }> | null;
  isReturnBounded: boolean;
  returnedUnitCount: number;
  resourceMetrics: PublicSummaryResourceMetrics;
}

export interface PublicSummarySectionView {
  kind: "section";
  sourceIdentifier: string;
  chunkIdentifier: string;
  sourceRevisionFrom: number;
  sourceRevisionTo: number;
  manifestRevision: number;
  excerpt: string;
  isExcerptBounded: boolean;
  narrativeExcerpt: string | null;
  evidencePointers: PublicSummaryEvidencePointer[];
  resourceMetrics: PublicSummaryResourceMetrics;
}

export interface PublicSummaryBuildResult {
  sourceIdentifier: string;
  manifestRevision: number;
  chunkCount: number;
  coveredThroughSourceRevision: number;
  entryCount: number;
  generatorVersion: string;
}

/** AUTH-SCOPE-03：操作范围预演结果（只读，不消费授权）。 */
export interface PublicOperationScopeEvaluation {
  scopeClass:
    | "S1-project-internal"
    | "S2-cross-project-root"
    | "S3-project-external"
    | "S4-unknown"
    | "S5-installation"
    | "S6-external-software"
    | "S7-special-flow";
  projectIdentifier: string | null;
  resolvedTargetPath: string | null;
  decision: "allow" | "deny" | "ask-superior" | "ask-user";
  adjudicator: string;
  reasons: string[];
  operationFingerprint: string;
}

/** AUTH-SCOPE-03：单次授权（重放不产生副作用）。 */
export interface PublicScopeAuthorizationGrant {
  receiptIdentifier: string;
  operationFingerprint: string;
  approvedByUserId: string;
}

/** GUIDE-01-04：运行中指导提交结果（受理 ≠ 已应用）。 */
export interface PublicGuidanceSubmissionResult {
  status: "accepted" | "recorded" | "rejected";
  guidanceIdentifier: string;
  guidanceRevision: number;
  behaviorTier: "record-only" | "safe-point-guidance" | "gate-and-request-pause";
  reasons: string[];
  isDuplicateDelivery: boolean;
  submittedAtIso: string;
}

/** GUIDE 增量（用户文档 §6）：指导变更意图裁决结果（复用 GUIDE 接收/应用回执）。 */
export interface PublicGuidanceChangeResult {
  status: "accepted" | "needs-clarification" | "rejected";
  guidanceIdentifier: string;
  changeIntent: "append" | "revise" | "new-task" | null;
  newTaskSequenceRevision: number | null;
  /** new-task 插入任务偏序集后的序列 revision；未插入为 null。 */
  insertedSequenceRevision: number | null;
  invalidatedArtifactIdentifiers: string[];
  invalidatedAcceptanceEntryIdentifiers: string[];
  isDuplicateDelivery: boolean;
  reasons: string[];
  clarificationQuestion: string | null;
  historyEntryCount: number;
}

/** GUIDE 增量：任务变更历史条目（历史指导保留）。 */
export interface PublicGuidanceChangeHistoryEntry {
  taskIdentifier: string;
  taskSequenceRevision: number;
  guidanceIdentifier: string;
  guidanceRevision: number;
  changeIntent: "append" | "revise" | "new-task";
  instructionText: string;
  appliedAtIso: string;
  invalidatedArtifactIdentifiers: string[];
  invalidatedAcceptanceEntryIdentifiers: string[];
}

/** GUIDE-01-04：指导接收/应用状态（含安全点应用延迟）。 */
export interface PublicGuidanceStatusEntry {
  guidanceIdentifier: string;
  guidanceRevision: number;
  behaviorTier: PublicGuidanceSubmissionResult["behaviorTier"];
  missionIdentifier: string;
  taskIdentifier: string | null;
  status: "queued" | "applied" | "dropped" | "superseded";
  submittedAtIso: string;
  appliedAtIso: string | null;
  latencyMilliseconds: number | null;
  dropReason: string | null;
  /** false 表示只有提交记录、尚无进程回写应用结果（不虚报已应用）。 */
  isApplicationStatusKnown: boolean;
}

/** ACCURACY-03：公开准确性策略（revision 用于并发配置校验）。 */
export interface PublicAccuracyPolicy {
  isEnabled: boolean;
  tier: AccuracyTier;
  budget: {
    maximumModelCallCount: number;
    maximumWallClockMilliseconds: number;
  };
  taskTierOverrides: Record<string, AccuracyTier>;
  revision: number;
  updatedByUserId: string;
  updatedAtIso: string;
}

/** ACCURACY-03：公开验收条目（完成声明必须覆盖全部必需条目）。 */
export interface PublicAcceptanceEntry {
  entryIdentifier: string;
  description: string;
  isRequired: boolean;
  evidenceRequirement: AcceptanceEntry["evidenceRequirement"];
}

/** ACCURACY-03：公开证据引用（真实指纹 + 产生时 revision）。 */
export interface PublicEvidenceReference {
  evidenceIdentifier: string;
  entryIdentifier: string;
  evidenceKind: EvidenceReference["evidenceKind"];
  contentHash: string | null;
  producedAtRevision: number;
  producedByAgentInstanceId: string | null;
  observedAtIso: string;
}

/** ACCURACY-03：完成校验结果；跳过状态独立于通过/拒绝。 */
export interface PublicAccuracyVerificationResult {
  verdict: "accepted" | "rejected" | "quality-check-skipped";
  tier: AccuracyTier;
  isSkipped: boolean;
  skipReason: "accuracy-disabled" | "tier-fast" | null;
  budgetStatus: "within-budget" | "quality-check-budget-exhausted";
  reasons: string[];
  isIdempotentReplay: boolean;
}

/** ACCURACY-03：逐次校验审计；`isVerificationLayerInvoked=false` 证明未发起校验层。 */
export interface PublicAccuracyVerificationAuditRecord {
  taskIdentifier: string;
  completionAttemptId: string;
  tier: AccuracyTier;
  verdict: "accepted" | "rejected" | "quality-check-skipped";
  skipReason: "accuracy-disabled" | "tier-fast" | null;
  budgetStatus: "within-budget" | "quality-check-budget-exhausted";
  isVerificationLayerInvoked: boolean;
  observedAtIso: string;
}


/** GIT-PRESERVE-03：公开保全点状态（不含物理路径与文件内容）。 */
export interface PublicLocalPreservationPoint {
  preservationPointId: string;
  missionId: string;
  status: "ready" | "incomplete" | "failed";
  remoteSyncStatus: RemoteSyncStatus;
  createdAtIso: string;
  restoredAtIso: string | null;
  referenceNames: string[];
  untrackedFileCount: number;
  hasStagedChanges: boolean;
  hasUnstagedChanges: boolean;
  hasObjectArchive: boolean;
  integrityFailures: string[];
}

/** GIT-PRESERVE-03：同步结果接线结果（触发判定 + 是否复用快照）。 */
export interface PublicLocalPreservationRecordResult {
  shouldPreserve: boolean;
  isReused: boolean;
  point: PublicLocalPreservationPoint | null;
}

/** GIT-PRESERVE-03：独立恢复结果（恢复到新目录，不依赖原仓库）。 */
export interface PublicLocalPreservationRestoreResult {
  preservationPointId: string;
  restoreDirectoryPath: string;
  restoredUntrackedFilePaths: string[];
  restoredIndexTreeOid: string | null;
  restoredAtIso: string;
  isOriginalRepositoryRequired: boolean;
}

/** GIT-PRESERVE-03：快照完整性报告（缺对象/哈希不一致如实报告）。 */
export interface PublicLocalPreservationIntegrityReport {
  isIntact: boolean;
  missingFilePaths: string[];
  mismatchedFilePaths: string[];
  failures: string[];
  checkedItemCount: number;
}

/** 公开人工裁决结果（签收写入归属 Agent 存档；否决只重开节点不破坏性回滚）。 */
export interface PublicVerificationDecisionResult {
  ownerAgentInstanceId: string;
  taskIdentifier: string;
  decision: "accepted" | "rejected";
  acceptanceIdentifier: string | null;
  reopenedNodeIdentifiers: string[];
}

