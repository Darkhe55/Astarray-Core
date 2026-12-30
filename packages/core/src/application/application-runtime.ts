/**
 * 公共应用运行时装配（T07D-R1-01）：CLI/TUI/SDK 共用同一装配入口。
 * 交互端口由界面层注入；本模块不依赖 TUI/GUI（依赖方向：core 不反向依赖界面）。
 */
import { AssemblySectionChurnTracker } from "../orchestration/context-assembly-churn-tracker.js";
import { buildProjectOverview } from "../orchestration/project-overview.js";
import { ArtifactManifestStore, evaluateDocumentArtifactManifestGuard } from "../orchestration/artifact-manifest-store.js";
import { EnvironmentProposalStore } from "../orchestration/environment-proposal-store.js";
import { createApprovedEnvironmentMaterializer } from "../orchestration/approved-environment-materializer.js";
import { TieredAuthorizationCoordinator, TieredAuthorizationStore } from "../orchestration/tiered-authorization-store.js";
import { CentralTaskClosureService } from "../orchestration/central-task-closure-service.js";
import { CentralTaskStore } from "../orchestration/central-task-store.js";
import { ensureCentralTaskSeeded } from "../orchestration/central-task-seed.js";
import { buildCenterTaskContext, formatCenterTaskContext } from "../orchestration/central-task-context.js";
import { buildPermissionExplanation } from "../orchestration/permission-explanation.js";
import { InstalledEnvironmentCommandRunner } from "../orchestration/installed-environment-command-runner.js";
import { ProcessExecutionInstallRunner } from "../orchestration/process-execution-install-runner.js";
import { HistorySegmentLabelStore } from "../orchestration/history-segment-label-store.js";
import { InMemoryRecallIntentStore } from "../orchestration/in-memory-recall-intent-store.js";
import { buildRecalledBlocksForNodes } from "../orchestration/context-recall-intent-blocks.js";
import { planNextRecallIntent } from "../orchestration/context-recall-runtime-coordinator.js";
import { REQUIREMENT_EXPANDER_INSTRUCTION } from "../orchestration/context-prompt-assembler.js";
import { createDeterministicHistorySegmentLabeler } from "../orchestration/history-segment-labeler.js";
import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";

import { resolveHostUserIdentifier } from "../core/host-user-context.js";
import { DomainError } from "../core/errors.js";
import { writeAtomicJson } from "../infra/atomic-json.js";
import { EventControlChannel } from "../orchestration/event-control-channel.js";
import { EventIncidentJournal } from "../orchestration/event-incident-journal.js";
import { EventSourceBridge } from "../orchestration/event-source-bridge.js";

import { ModeMachine } from "../core/mode-machine.js";
import { SessionAuthorizationManager } from "../core/permission-policy.js";
import { PermissionDecider } from "../core/permission-policy.js";
import { TaskStore } from "../infra/task-store.js";
import {
  resolveRuntimeOptionGroups,
  type RuntimeOptionGroups,
} from "./runtime-option-groups.js";
import { MissionLeaseStore } from "../infra/mission-lease-store.js";
import { ToolRegistry } from "../tools/registry.js";
import {
  BUILTIN_TOOL_DESCRIPTORS,
  RECALL_CLOSED_CONTEXT_TOOL_DESCRIPTOR,
} from "../tools/builtins.js";
import { PolicyWrapper } from "../tools/policy-wrapper.js";
import {
  PAINT_COMPOSE_TOOL_DESCRIPTOR,
  PAINT_COMPOSE_TOOL_NAME,
  executePaintCompose,
  type PaintComposeToolContext,
} from "../tools/paint-tool.js";
import {
  PAINT_PRESET_STROKES,
  PAINT_STROKE_PARTS,
} from "../tools/paint-composer.js";
import {
  WEB_SEARCH_TOOL_DESCRIPTOR,
  WEB_SEARCH_TOOL_NAME,
  executeWebSearch,
} from "../tools/web-search-tool.js";
import { WebSearchSettingsStore } from "../tools/web-search-settings-store.js";
import {
  MonitoringAlertStore,
  MonitoringMessageStore,
} from "../tools/monitoring-delivery-store.js";
import { SenseSourceManager } from "../orchestration/sense-source-manager.js";
import {
  createFileWatchAccessPorts,
  type FileWatchSenseSourceDefinition,
} from "../orchestration/sense-file-watch-adapter.js";
import type {
  HttpPollSenseSourceDefinition,
  SenseHttpFetcher,
} from "../orchestration/sense-http-poll-adapter.js";
import type {
  CommandSenseRunner,
  CommandSenseSourceDefinition,
} from "../orchestration/sense-source-adapter.js";
import {
  SENSE_TOOL_DESCRIPTORS,
  SENSE_TOOL_NAMES,
  createSenseToolHandlersForCaller,
} from "../tools/sense-tools.js";
import {
  SkillActivationStore,
  TemporaryToolDegradationStore,
  TemporaryToolExecutionSet,
  TemporaryToolStableStore,
  TemporaryToolStore,
  TemporaryToolTriggerScheduler,
  TemporaryToolWorkspaceCopyStore,
  TuningRecordStore,
  assertSkillSetCompatible,
  buildTemporaryToolDescriptor,
  computeEffectiveVisibleToolNames,
  loadAllSkillConfigurations,
  type TemporaryToolEventSourcePort,
} from "../tools/temporary-tools.js";
import { LocalSensitiveOperationClassifier } from "../tools/local-sensitive-operation-classifier.js";
import { ToolLattice, saveToolLatticeEdges } from "../tools/tool-lattice.js";
import {
  DESCRIBE_TOOLS_TOOL_DESCRIPTOR,
  SEARCH_TOOLS_TOOL_DESCRIPTOR,
  ToolIndex,
  createToolIndexHandlers,
} from "../tools/tool-index.js";
import { WorkspaceBoundary } from "../tools/workspace-boundary.js";
import { FolderGrantStore } from "../orchestration/folder-grant-store.js";
import { detectFileSystemCaseSensitivity } from "../tools/cross-platform-path-canonicalization.js";
import { ScriptedRuntime } from "../runtime/scripted-runtime.js";
import { DiagnosticClusterService } from "../orchestration/diagnostic-cluster-service.js";
import { MailboxJournal } from "../feedback-process/mailbox-journal.js";
import type { MailboxMessageStatusView } from "../feedback-process/mailbox-journal.js";
import { CoordinationMessageConsumer } from "../orchestration/coordination-message-consumer.js";
import {
  CoordinationPartitionLeaseStore,
  buildCoordinationPartitionKey,
} from "../orchestration/coordination-partition-lease.js";
import { CoordinationStateTransactionStore } from "../orchestration/coordination-state-transaction.js";
import { CoordinationRetryStore } from "../orchestration/coordination-retry-store.js";
import { CoordinationWakeCoordinator } from "../orchestration/coordination-wake-coordinator.js";
import { CoordinationSubmissionIdentityStore } from "../orchestration/coordination-submission-identity.js";
import { ControlBypassController } from "../orchestration/control-bypass.js";
import {
  ContextAdmissionController,
  classifyContextAdmission,
} from "../orchestration/context-admission.js";
import {
  verifyReplyArtifactReferences,
  type ReplyArtifactVerificationResult,
} from "../orchestration/reply-artifact-verification.js";
import { TaskChainCumulativeBudgetController } from "../orchestration/task-chain-cumulative-budget.js";
import {
  createDefaultGitCommandRunner,
  createHumanWorktreeStatusPort,
} from "../orchestration/human-worktree-status-port.js";
import { HumanWorktreeObserver, Sha256FileFingerprinter } from "../orchestration/human-worktree-observer.js";
import { appendDiagnosticClusterFeedback } from "../orchestration/diagnostic-cluster-feedback.js";
import {
  DIAGNOSTIC_CLUSTER_TOOL_NAME,
  buildDiagnosticClusterToolDescriptor,
  executeDiagnosticClusterAction,
} from "../orchestration/diagnostic-cluster-tools.js";
import type { MissionPreparedObservation } from "../orchestration/main-controller.js";
import { MainController } from "../orchestration/main-controller.js";
// OBS-01／PERF-01-02（第 83 轮）：性能样本落库（此前只在生产里被构造用于"查询"）
import { PerfEventStore } from "../orchestration/perf-event-store.js";
// OBS-01／DIAG-01（第 85 轮）：诊断事件落库（同因：此前生产里无人**写入**）
import { DiagnosticEventStore } from "../orchestration/diagnostic-event-store.js";
import { LocalProgressAndCycleGuard } from "../tools/local-progress-and-cycle-guard.js";
import { TaskCallBudgetLedger } from "../infra/task-call-budget-ledger.js";
import { RunHistoryStore } from "../orchestration/run-history-store.js";
import { ConversationIdentityStore } from "../orchestration/conversation-identity-store.js";
import { MAIN_AGENT_TURN_BUDGET_MILLISECONDS } from "../orchestration/main-agent-turn-budget.js";
import {
  buildPlannerTaskPlaceholder,
  createModelBackedTaskDecompositionProvider,
} from "../orchestration/model-task-decomposition-planner.js";
import { PermissionGuidanceStore } from "../orchestration/permission-guidance-store.js";
import { createModelBackedPermissionAdjudicationProvider } from "../orchestration/model-permission-adjudication-provider.js";
import type { ToolPublicDocumentationRegistryEntry } from "../tools/tool-public-documentation-registry.js";
import {
  ToolDocumentationRecallInjector,
  ToolDocumentationReceiptStore,
} from "../tools/tool-documentation-recall.js";
import type { MissionDiagnosticEvent } from "../orchestration/mission-orchestrator.js";
// G1（2026-11-08 第 255 轮）：Git 集成四件套（装配层构造，缺省不启用）。
import { GitContributionVerifier } from "../orchestration/git-contribution-verifier.js";
import { GitIntegrationCoordinator } from "../orchestration/git-integration-coordinator.js";
import { GitIntegrationReportStore } from "../orchestration/git-integration-report-store.js";
import { GitRecoveryPointService } from "../orchestration/git-recovery-point-service.js";
import { GitWorktreeAllocator } from "../orchestration/git-worktree-allocator.js";
import { MissionManager } from "../orchestration/mission-manager.js";
import { FeedbackProcessSupervisor } from "../feedback-process/process-supervisor.js";
import type { ForkFeedbackClient } from "../feedback-process/transport.js";
import type {
  AgentRuntime,
  TaskDependencyNode,
  ToolCallResult,
  ToolDescriptor,
  ToolPort,
} from "../core/types.js";
import type { BackupDeletionAuthorizationControlPort } from "../core/types.js";
import type { InstallationGateUserPort } from "../tools/installation-gate-guard.js";
import {
  BackupDeletionAuditLog,
  BackupDeletionAuthorizationController,
  BackupVault,
} from "../tools/backup-vault.js";
import { ProtectedStoragePolicy } from "../tools/protected-storage-policy.js";
import { SensitiveContentAccessPolicy } from "../tools/sensitive-content-access-policy.js";
import { SensitivePlaceholderVault } from "../tools/sensitive-placeholder-masking.js";
import {
  LocalToolPolicyEngine,
  PONDER_READONLY_TOOL_NAMES,
} from "../tools/local-tool-policy-engine.js";
import { EvidenceBundleBuilder } from "../tools/evidence-bundle-builder.js";
import { ReadSuppressionLedger } from "../tools/read-suppression-ledger.js";
import { AgentWorkArchiveStore } from "../orchestration/work-archive-store.js";
import { InstallationOperationClassifier } from "../tools/installation-operation-classifier.js";
import {
  AssistInstallationAuthorizationController,
  AssistInstallationSettingsStore,
  ExistingResourceInquiryController,
} from "../tools/assist-installation-gate.js";
import { InstallationGateGuard } from "../tools/installation-gate-guard.js";
import {
  ScopeAuthorizationGate,
  ScopeGatedToolPort,
  type ScopeGateSuperiorApprovalPort,
} from "../tools/scope-authorization-gate.js";
import type { RegisteredProjectRoot } from "../tools/scope-resolution.js";
import { PermissionCapabilityCatalog } from "../tools/permission-capability-catalog.js";
// EXEC-01-04（2026-11-09）：受控进程执行的生产装配（环境登记 + 执行记录 + 后端端口）。
import {
  ExecutionEnvironmentRegistry,
  type ProcessExecutionOwnership,
} from "../execution/execution-contract.js";
import { createPlatformSandboxExecutionBackend } from "../execution/platform-sandbox-backend.js";
import type { LessonDeliveryPorts } from "../orchestration/lesson-delivery-ports.js";
import { createInProjectReplyRoutingGuard } from "../orchestration/in-project-reply-routing-guard.js";
import { CommDeliveredMessageStore } from "../orchestration/comm-delivered-message-store.js";
import {
  createCoordinationContextDeliveryPort,
  reconcileContextDeliveryProjection,
} from "../orchestration/coordination-context-delivery.js";
import { migrateLegacyAppliedMessagesWithoutIntent } from "../orchestration/coordination-legacy-migration.js";
import {
  reconcileCoordinationTaskApplications,
  runCoordinationConsumptionOnce,
} from "../orchestration/coordination-consumption-runner.js";
import { CoordinationTaskApplicationLedger } from "../orchestration/coordination-task-application-ledger.js";
import { applyCoordinationMessageToTaskState, resolveCoordinationTaskStatus } from "../orchestration/coordination-task-state.js";
import { resolveReviewStateForCoordination } from "../orchestration/coordination-completion-gate.js";
import { evaluateAuthoritativeCompletion } from "../orchestration/authoritative-completion.js";
import { orderRecallCandidatesByArtifactAssociation } from "../orchestration/closed-node-recall-policy.js";
import { executeRecallToolCall } from "../orchestration/recall-tool-call.js";
import {
  classifyContextPackMapping,
  computeContextPackContentHash,
  shouldBackfillDeclaredMapping,
} from "../orchestration/context-pack-resolution.js";
import { bindExactMissionTaskMapping } from "../orchestration/mission-task-sequence-map-store.js";
import { PendingWriteTracker } from "../orchestration/pending-write-tracker.js";
import { ProcessExecutionController } from "../execution/process-execution-controller.js";
import {
  createDefaultNodeEnvironmentRegistration,
  validateNodeEnvironmentArguments,
} from "../execution/default-node-environment.js";
import type { SandboxExecutionBackend } from "../execution/process-execution-controller.js";
import { FileSystemProcessExecutionStore } from "../execution/process-execution-store.js";
import { PermissionProfileStore } from "../tools/permission-profile-store.js";
import type { PermissionProfileReference } from "../tools/permission-profile-store.js";
import { ConfigurablePermissionPolicyEngine } from "../tools/configurable-permission-policy-engine.js";
import { ParameterAuthorizationSettingsStore } from "../tools/parameter-authorization-settings-store.js";
import { CurrentPermissionSelectionStore } from "../tools/current-permission-selection.js";
import { MainAgentReadonlyToolProjection } from "../tools/main-agent-readonly-projection.js";
import { AgentProfileRegistry } from "../orchestration/agent-profile-registry.js";
import {
  FileViewService,
  ReadViewEventLedger,
  redactFileViewFragment,
  type FileViewContentRedactor,
} from "../orchestration/file-view-service.js";
import {
  EffectiveSecondaryPermissionResolver,
  SessionPermissionElevationController,
  SessionPermissionElevationStore,
} from "../tools/session-permission-elevation.js";
import {
  CurrentPermissionConfigurationExporter,
  SessionShutdownCoordinator,
} from "../tools/session-shutdown-and-export.js";
import { RegisteredAgentDirectory } from "../orchestration/registered-agent-directory.js";
import { CollaborationInboxStore } from "../orchestration/collaboration-inbox-store.js";
import { CrossProjectAuthorizationStore } from "../orchestration/cross-project-authorization-store.js";
import { createCollaborationInboxReadPort } from "../orchestration/collaboration-inbox-read.js";
import type { ProjectReconnaissanceController } from "../orchestration/project-reconnaissance-controller.js";
import { StandaloneWorkflowRunner } from "../orchestration/standalone-workflow-runner.js";
import type {
  TaskSequenceManageController,
  TaskSequenceStatusController,
} from "../orchestration/task-sequence-controllers.js";
import { MainAgentReportArchiveIngestor } from "../orchestration/main-agent-report-archive.js";
import { ConversationTaskInsertionController } from "../orchestration/conversation-task-insertion-controller.js";
import { UnboundedAgentInstanceRegistry } from "../orchestration/unbounded-agent-registry.js";
import { SecondaryContinuousDispatchLoop } from "../orchestration/secondary-continuous-dispatch-loop.js";
import {
  StartupRecoveryPolicyStore,
  parseStartupRecoveryPolicy,
  type StartupRecoveryPolicy,
} from "../orchestration/startup-recovery-policy.js";
import {
  scanStartupRecoveryCandidates,
  type StartupRecoveryReport,
} from "../orchestration/startup-recovery-scanner.js";
import {
  StartupRecoveryAttemptStore,
  runStartupRecoveryPlan,
  type StartupRecoveryRunReport,
} from "../orchestration/startup-recovery-runner.js";
import {
  StartupRecoveryReportStore,
  type StartupRecoveryBootReport,
} from "../orchestration/startup-recovery-report.js";
import {
  FileTertiaryLifecyclePhaseStore,
  TertiaryAgentLifecycleController,
} from "../orchestration/tertiary-lifecycle.js";
import { AgentIndividualMemoryStore } from "../orchestration/agent-individual-memory.js";
import { buildTertiaryLifecycleHooks } from "../orchestration/tertiary-lifecycle-hooks.js";
import { readLatestTertiaryHandoff } from "../orchestration/tertiary-handoff-store.js";
import type { ReadTertiaryHandoffOutcome } from "../orchestration/tertiary-handoff-store.js";
import { MissionRelationIndexStore } from "../orchestration/mission-relation-index.js";
import { RecoveryCenterController } from "../orchestration/recovery-center-controller.js";
import { CrossAgentContextAttachmentController } from "../orchestration/cross-agent-attachment-controller.js";
import { GlobalDecisionStore } from "../orchestration/global-decision-store.js";
import { deferUnselectedGlobalDecisions } from "../orchestration/global-decision-selector.js";
import { GlobalContextBudgetStore } from "../orchestration/global-context-budget-store.js";
import {
  ScopedSettingsStore,
  resolveScopedContextOverride,
  resolveScopedPermissionOverride,
} from "../orchestration/scoped-settings-store.js";
import { ScopedPermissionChangeService } from "../orchestration/scoped-permission-change-service.js";
import {
  WorkWindowDeferredMissionStore,
  resumeDeferredWorkWindowMissions,
} from "../orchestration/work-window-deferred-mission-store.js";
import type { ScopedPermissionChangePreview } from "../orchestration/scoped-permission-change-service.js";
import { AgentCreationRegistry } from "../orchestration/agent-parent-binding-store.js";
import type { ScopedSettingsDocument } from "../orchestration/scoped-settings-store.js";
import { AgentModelBindingStore } from "../orchestration/agent-model-binding-store.js";
import { MissionRuntimeRegistry } from "../orchestration/mission-runtime-registry.js";
import type { MissionRuntimeLease } from "../orchestration/mission-runtime-registry.js";
import { ArtifactRecordStore } from "../orchestration/artifact-record-store.js";
import { ProjectWorkWindowStore } from "../orchestration/project-work-window-store.js";
import { TaskLedgerDivergenceJournal } from "../orchestration/task-ledger-divergence-journal.js";
import { MissionSequenceBindingStore } from "../orchestration/mission-sequence-binding-store.js";
import { MissionTaskSequenceMapStore } from "../orchestration/mission-task-sequence-map-store.js";
import { NotificationPreferenceStore } from "../orchestration/notification-preference-store.js";
import type { NotificationPreferences } from "../orchestration/notification-preference-store.js";
import { shouldPauseForGraphChange } from "../orchestration/goal-graph-change-decision.js";
import { TaskGraphChangeJournalStore } from "../orchestration/task-graph-change-journal.js";
import { PromptScanJournalStore } from "../orchestration/prompt-scan-journal-store.js";
import { setPromptScanJournalSink } from "../orchestration/prompt-scan-journal.js";
import { DeferredInsertionQueueStore } from "../orchestration/deferred-insertion-queue.js";
import { GoalModeStateStore, GOAL_MODE_STATE_SCHEMA_VERSION } from "../orchestration/goal-mode-store.js";
import type { GoalModeStatusView } from "../orchestration/goal-mode-store.js";
import type { PersistedGoalModeState } from "../orchestration/goal-mode-store.js";
import { GoalDispatchGate } from "../orchestration/goal-dispatch-gate.js";
import { GoalDispatchVerdictJournal } from "../orchestration/goal-dispatch-verdict-journal.js";
import { GoalRequirementMappingStore } from "../orchestration/goal-requirement-mapping-store.js";
import {
  GOAL_PROPOSAL_TOOL_DESCRIPTOR,
  GOAL_PROPOSAL_TOOL_NAME,
  createGoalProposalToolHandler,
} from "../tools/goal-proposal-tool.js";
import { partitionInvariantViolations } from "../orchestration/goal-invariant-catalog.js";
import { rotateInvariantViolationArchiveIfNeeded } from "../orchestration/goal-invariant-archive.js";
import { access, appendFile, mkdir, readFile, readdir } from "node:fs/promises";
import { evaluateGoalCompletion } from "../orchestration/goal-completion-requirement.js";
import { evaluateGoalPauseConditions } from "../orchestration/goal-pause-conditions.js";
import { buildInvalidatedGoalState } from "../orchestration/goal-evidence-invalidation.js";
import {
  GoalContractProposalStore,
  GOAL_PROPOSAL_SCHEMA_VERSION,
  DEFAULT_GOAL_PROPOSAL_LIFETIME_SECONDS,
  validateGoalProposal,
  buildGoalContractFromProposal,
} from "../orchestration/goal-contract-proposal.js";
import type { GoalContractProposal, GoalContractProposalDraft } from "../orchestration/goal-contract-proposal.js";
import { CompletionReceiptStore } from "../orchestration/completion-receipt-store.js";
import { CompletionVerdictStore } from "../orchestration/completion-verdict-store.js";
import { GoalContractStore } from "../orchestration/goal-contract-store.js";
import { GoalMissionBindingStore } from "../orchestration/goal-mission-binding-store.js";
import { GoalGateCache } from "../orchestration/goal-gate-cache.js";
import { resolveGoalModeActivation, computeGoalPotential } from "../orchestration/goal-contract.js";
import { assessGoalRequirementsFromLocalState } from "../orchestration/goal-requirement-assessment.js";
import { validateGoalContractChange } from "../orchestration/goal-contract.js";
import type { GoalChangeProposer } from "../orchestration/goal-contract.js";
import type { GoalContract } from "../orchestration/goal-contract.js";
import type { GoalGateHydrationResult } from "../orchestration/goal-gate-cache.js";
import { evaluateWorkWindowGate } from "../orchestration/work-window-gate.js";
import { createPauseReasonState } from "../orchestration/work-window-contract.js";
import { evaluateWorkWindowState } from "../orchestration/work-window-contract.js";

import type { GoalDispatchVerdictRecord } from "../orchestration/main-controller.js";
import {
  createWorkWindowTransitionMonitor,
  type WorkWindowTransitionMonitor,
} from "../orchestration/work-window-transition-monitor.js";
import { ExperimentSettingsStore } from "../orchestration/experiment-catalog.js";
import { ToolPackageLifecycleService } from "../toolkit/tool-package-lifecycle-service.js";
import { ToolPackageZipInstaller } from "../toolkit/tool-package-zip-installer.js";
import { ContextClosureCapsuleStore } from "../orchestration/context-closure-capsule-store.js";
import { ContextRecallController } from "../orchestration/context-recall-controller.js";
import { FileContextRecallLedgerStore } from "../orchestration/context-recall-ledger-store.js";
import {
  HumanVerificationController,
  HumanVerificationPolicyStore,
} from "../orchestration/human-verification-controller.js";
import { ContextNodeLifecycleController } from "../orchestration/context-node-lifecycle.js";
import { ContextRuntimeEventStore } from "../orchestration/context-runtime-event-store.js";
import { GuidanceControlQueue } from "../runtime-guidance/guidance-control-queue.js";
import { GuidanceSourceRegistry } from "../runtime-guidance/runtime-guidance.js";
import { LongToolCheckpointController } from "../runtime-guidance/long-tool-checkpoint.js";
import { GuidanceSubmissionJournal } from "../runtime-guidance/guidance-submission-journal.js";
import { GuidanceChangeIntentController } from "../runtime-guidance/guidance-change-intent.js";
import { FileGuidanceChangeIntentJournal } from "../runtime-guidance/guidance-change-intent-journal.js";
import {
  AccuracyPolicyStore,
  FileAccuracyAttemptJournal,
  FileAccuracyVerificationAuditLog,
} from "../orchestration/accuracy-policy-store.js";
import { LocalPreservationService } from "../orchestration/local-preservation-service.js";
import { AgentEditIntentGuard } from "../orchestration/agent-edit-intent-guard.js";
import {
  RecoveryCheckpointRecorder,
  RecoveryCheckpointWriteQueue,
  RecoveryCheckpointingToolPort,
  buildWritingProcessInstanceIdentifier,
} from "../orchestration/recovery-checkpoint-recorder.js";
import { RecoveryCheckpointStore } from "../orchestration/recovery-checkpoint-store.js";
import { ContinuationBreakpointStore } from "../orchestration/continuation-breakpoint.js";
import { LocalContextGraphStore } from "../orchestration/local-context-graph-store.js";
import { RecalledContextBlockStore } from "../orchestration/recalled-context-block-store.js";
import { ContextSubstrateEventStore } from "../orchestration/context-substrate-event-store.js";
import {
  ContextSubstratePageTable,
} from "../orchestration/context-substrate-page-table.js";
import { ContextSubstrateFaultHandler } from "../orchestration/context-substrate-fault-handler.js";
import { runSubstrateRecallPipeline } from "../orchestration/context-substrate-recall-pipeline.js";
import {
  createContextPromptProvider,
  type ContextPromptProvider,
  type NecessaryContextCondition,
} from "../orchestration/context-prompt-assembler.js";

export interface ApplicationRuntime {
  /**
   * SENSITIVE-VIEW-01（2026-12-09）：敏感信息打码保险库（**本地、内存**）。
   *
   * 模型侧只见占位符；UI 在用户**聚焦**时调 `issueFocusToken` 取一次性凭证，
   * 再用 `revealWithFocusToken` 取原文；失焦/超时由 UI 自行回退占位符。
   */
  sensitivePlaceholderVault?: SensitivePlaceholderVault;
  controller: MainController;
  /**
   * CLUSTER-01（2026-11-11）：诊断聚类服务。**默认关闭**；
   * 关闭时服务本身可用但一律返回 `disabled`，不产生任何副作用。
   */
  diagnosticClusterService: DiagnosticClusterService;
  /** REPAIR：人工工作树观察器（写端已在装配层构造；journal 落 <stateDirectory>/human-change-journal）。 */
  humanWorktreeObserver: HumanWorktreeObserver;
  /** REPAIR：任务链累计预算（T07E-04；此前全仓库无构造点）。 */
  taskChainCumulativeBudget: TaskChainCumulativeBudgetController;
  /** COORD-01-02：本地协调器（分区租约 + 短状态事务 + 消费步）。 */
  coordinationMailboxJournal: MailboxJournal;
  coordinationMessageConsumer: CoordinationMessageConsumer;
  coordinationRetryStore: CoordinationRetryStore;
  coordinationWakeCoordinator: CoordinationWakeCoordinator;
  coordinationSubmissionIdentityStore: CoordinationSubmissionIdentityStore;
  /** COORD-01-03 §2/§5：控制旁路（取消/暂停/撤权/紧急停止，立即更新本地执行门禁）。 */
  controlBypass: ControlBypassController;
  /** COORD-01-03 §5：上下文准入（只放"确需模型处理"的内容进上下文）。 */
  contextAdmissionController: ContextAdmissionController;
  admitCoordinationContext: (input: { recipientId: string; messageId: string }) => Promise<{
    outcome: "admitted" | "archive-only" | "duplicate-admission-ignored" | "message-not-found";
    isAdmitted: boolean;
    /** 准入阶段恒为 false：真实投递需由"请求确实携带正文"确认（审查报告 P1）。 */
    isDelivered: false;
    isResumeRequested: false;
  }>;
  /**
   * COORD-01-03 §3：回复产物引用与实际版本核对（版本来源由调用方注入，模型不得自证）。
   */
  verifyCoordinationReplyArtifacts: (input: {
    references: ReadonlyArray<{ artifactIdentifier: string; revision: number }>;
    resolveCurrentRevision: (artifactIdentifier: string) => Promise<number | null>;
    isArtifactProofRequired: boolean;
  }) => Promise<ReplyArtifactVerificationResult>;
  /**
   * COORD-01-03 §3：稳定提交身份。**相同文本不会自动合并**——必须有请求 ID 才复用。
   */
  resolveCoordinationSubmission: (input: {
    sourceIdentifier: string;
    requestIdentifier?: string;
    contentFingerprint: string;
  }) => Promise<
    | { outcome: "created" | "reused"; messageIdentifier: string; recoveryToken: string }
    | { outcome: "conflict"; messageIdentifier: string }
    | { outcome: "invalid"; reason: string }
  >;
  /**
   * COORD-01-02 §4.5：消费完消息后**重算 ready set**（唤醒是可重复信号，不直接派发）。
   * ready-set 的来源由调用方注入（调度器始终是唯一权威，不在协调器里复制一套选择逻辑）。
   */
  recomputeCoordinationReadySet: (input: {
    partitionKey?: string;
    selectReadyTasks: () => Promise<readonly string[]>;
  }) => Promise<{
    isRecomputed: boolean;
    pendingWakeCount: number;
    consumedWakeCount: number;
    selection: readonly string[] | null;
  }>;
  /** COORD-01-02 §3：三状态只读查询（delivery / application / context 分开返回）。 */
  readCoordinationMessageStatus: (
    messageIdentifier?: string,
  ) => Promise<MailboxMessageStatusView[]>;
  coordinationPartitionKey: string;
  /** 已注册工具名（只读快照）：用于验证"开关关闭时工具不存在"，不改动注册表。 */
  listRegisteredToolNames: () => string[];
  /**
   * WEB-SEARCH-01：webSearch 模型可见性热切换（设置保存后免重启生效）。
   * custom ⇒ true（可见）；vendor/off ⇒ false（隐藏）。执行层仍按设置 fail-closed。
   */
  setWebSearchToolModelVisibility: (isVisible: boolean) => void;
  missionManager: MissionManager;
  taskStore: TaskStore;
  supervisor: FeedbackProcessSupervisor | null;
  feedbackClient: ForkFeedbackClient | null;
  /** T12-02：跨进程 mission 活动租约（CLI 并发门禁与编排会话共用）。 */
  missionLeaseStore: MissionLeaseStore;
  /** T12-02：本 CLI 进程不可复用实例标识。 */
  processInstanceId: string;
  /** B6R-09：已注册 Agent 目录（报告来源认证的登记入口）。 */
  registeredAgentDirectory: RegisteredAgentDirectory;
  /** T08C-04：项目侦察（只读侦察任务 + PROJECT_CONTEXT_DIGEST_V1 落盘）。 */
  reconnaissanceController: ProjectReconnaissanceController;
  /** T08A：任务序列管理面（发布序列/插入任务/状态流转的本地控制面入口）。 */
  taskSequenceManageController: TaskSequenceManageController;
  /** ALIGN-02-03：只读序列状态控制面（选择/快照；不派发）。 */
  taskSequenceStatusController: TaskSequenceStatusController;
  /** ALIGN-02-05：持续调度循环（诊断/测试可见；生产由编排层驱动）。 */
  secondaryDispatchLoop: SecondaryContinuousDispatchLoop;
  /** 启动自动恢复 Phase 1：只读扫描（不恢复）。 */
  scanStartupRecovery: () => Promise<StartupRecoveryReport>;
  runStartupRecovery: () => Promise<{
    scan: StartupRecoveryReport;
    run: StartupRecoveryRunReport;
  }>;
  readStartupRecoveryReport: () => Promise<StartupRecoveryBootReport | null>;
  startupRecoveryPolicyStore: StartupRecoveryPolicyStore;
  startupRecoveryReportStore: StartupRecoveryReportStore;
  /** T07D-07：独立工作助手纵向闭环（场景 A 只读分析 / 场景 B 小型代码任务）。 */
  standaloneWorkflowRunner: StandaloneWorkflowRunner;
  /** 产品入口实际选用的运行时种类（mock/provider）。 */
  runtimeKind: "mock" | "provider";
  /** T04：反馈传输是否为独立进程（false = 进程内 noop），供产品入口/诊断读取。 */
  isFeedbackProcessIndependent: boolean;
  /** T07：是否强制要求版本化完成控制事件（Provider 产品运行时为 true）。 */
  requiresCompletionControlEvent: boolean;
  /** 权威执行结果摘要（来自 Agent 工作存档的 result 条目；T07D-R1-03）。 */
  readMissionResultSummaries: (
    missionId: string,
  ) => Promise<Array<{ taskId: string | null; entryType: string; summary: string }>>;
  /** T09A-R1-02：全局上下文预算策略（CLI/GUI 共用同一权威存储）。 */
  globalContextBudgetStore: GlobalContextBudgetStore;
  scopedSettingsStore: ScopedSettingsStore;
  agentModelBindingStore: AgentModelBindingStore;
  /**
   * EXEC-01-04：受控进程执行控制面（查询/读取/取消）。
   *
   * 暴露给 SDK 的是**受控接口**，不是后端本身：所有调用仍走归属校验与
   * 状态机，SDK 无法绕过它们直接接触沙箱。
   */
  processExecutionController: ProcessExecutionController;
  /**
   * SENSE-01：感知源与订阅管理器（宿主经 `registerCommandSource`/`registerAdapter` 登记源；
   * 订阅状态持久化在 stateDirectory，重启门面后恢复；回合注入与四件套工具共用此实例）。
   */
  sense: SenseSourceManager;
  /**
   * ALIGN-03-07（2026-11-09）：读取某三级个体**最新**的移交文件（收口的接手侧）。
   *
   * 此前移交只写不读 ⇒ 关闭后档案无人接手。
   */
  readTertiaryHandoff: (input: {
    readonly agentInstanceId: string;
  }) => Promise<ReadTertiaryHandoffOutcome>;
  /** 环境登记表（登记方为认证控制面；SDK 只读不到写入入口）。 */
  executionEnvironmentRegistry: ExecutionEnvironmentRegistry;
  missionRuntimeRegistry: MissionRuntimeRegistry;
  artifactRecordStore: ArtifactRecordStore;
  projectWorkWindowStore: ProjectWorkWindowStore;
  /**
   * 接线缺口第 ④ 项（2026-10-28）：时段变化检测器句柄（宿主可 observeNow 或 rely on 定时器）。
   * 默认不启动；需要 `isWorkWindowResumeMonitorEnabled` 显式开启。
   */
  workWindowTransitionMonitor: WorkWindowTransitionMonitor;
  /** 清单第 ① 项收尾：两套记账差异历史（只读诊断）。 */
  taskLedgerDivergenceJournal: TaskLedgerDivergenceJournal;
  /**
   * 目标模式 R2（2026-10-29）：目标状态存储句柄（只构造，不启动）。
   * 后续轮次用它做解析器、恢复对账与激活校验。
   */
  goalModeStateStore: GoalModeStateStore;
  /** GOAL-02 R3：契约存储（显式控制面写入；解析器只读）。 */
  goalContractStore: GoalContractStore;
  /** GOAL-02 R3：mission ↔ 目标 绑定（只维护映射）。 */
  goalMissionBindingStore: GoalMissionBindingStore;
  /** GOAL-02 R3：门禁缓存（同步解析；启动时 hydrate）。 */
  goalGateCache: GoalGateCache;
  /** GOAL-02 R3：最近一次 hydrate 的结果（还原数 + 跳过原因）。 */
  goalGateHydration: GoalGateHydrationResult;
  /** 计划 R7：完成收据存储（worker 成功分支落盘；严格模式读取）。 */
  completionReceiptStore: CompletionReceiptStore;
  /** 计划 R10：完成裁决存储（读取已接；写入方待 R11）。 */
  completionVerdictStore: CompletionVerdictStore;
  /**
   * GOAL-02 R5：激活目标模式（唯一入口；经 `resolveGoalModeActivation` 判定）。
   * 未调用或判定未通过 ⇒ 门禁解析器恒为 null，目标模式不参与派发/恢复。
   */
  activateGoalMode: (input: {
    readonly isExplicitUserRequest: boolean;
    readonly isAuthenticatedUser: boolean;
    readonly isExplicitlyEnabled: boolean;
    readonly requestedBy: "user" | "model" | "tertiary-agent";
  }) => { readonly isActive: boolean; readonly reason: string };
  /** GOAL-02 R5：当前激活状态（只读）。 */
  getGoalModeActivation: () => { readonly isActive: boolean; readonly reason: string };
  /**
   * GOAL-02 R30：**控制面最小入口**（宿主代码调用；**无 CLI/UI**）。
   *
   * `createGoalContract` 经 `saveActivated`（未激活 ⇒ 抛 `task-sequence-permission-denied`），
   * 成功/绑定/解绑后都会刷新门禁缓存，使解析器立即看到新数据。
   */
  createGoalContract: (input: {
    readonly contract: GoalContract;
    readonly activation: Parameters<typeof resolveGoalModeActivation>[0];
  }) => Promise<{ readonly isActive: boolean; readonly reason: string }>;
  bindMissionToGoal: (input: {
    readonly missionIdentifier: string;
    readonly goalIdentifier: string;
  }) => Promise<{ readonly goalIdentifier: string }>;
  unbindMissionFromGoal: (
    missionIdentifier: string,
  ) => Promise<{ readonly didUnbind: boolean }>;
  /** R36：关闭目标实验（只置标记；关闭后该目标不再还原门禁、不再新增目标派发）。 */
  closeGoalExperiment: (input: {
    readonly goalIdentifier: string;
    readonly reason: string;
  }) => Promise<{ readonly isExperimentClosed: boolean; readonly closedAtIso: string }>;
  /** R120：应用写回提案（人工批准 + revision 防护）。 */
  applyTaskLedgerWriteBack: (input: {
    readonly proposal: {
      readonly missionIdentifier: string;
      readonly sequenceId: string;
      readonly sequenceRevision: number;
      readonly entries: readonly {
        readonly taskIdentifier: string;
        readonly proposedAction:
          | "mark-sequence-done"
          | "needs-human-review"
          | "missing-in-sequence"
          | "missing-in-mission";
      }[];
    };
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly approval: {
      readonly approvedBy: string;
      readonly approvedAtIso: string;
    };
    readonly expectedSequenceRevision: number;
    readonly actor: { readonly sourceKind: string; readonly actorId: string };
  }) => Promise<{
    readonly appliedTaskIdentifiers: readonly string[];
    readonly skipped: readonly {
      readonly taskIdentifier: string;
      readonly proposedAction: string;
      readonly reason: string;
    }[];
    readonly sequenceRevisionAfter: number;
  }>;
  /** R126：按 taskId 优先派发（同进程；运行中的 mission）。 */
  dispatchMissionTask: (
    missionIdentifier: string,
    taskIdentifier: string,
    options?: { readonly allowUnmetDependencies?: boolean },
  ) => {
    readonly outcome: "accepted" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  };
  /** R129：运行中修订 pending 任务（只改 description/toolNames；仅同进程）。 */
  reviseMissionTask: (
    missionIdentifier: string,
    taskIdentifier: string,
    patch: { readonly description?: string; readonly toolNames?: readonly string[] },
  ) => Promise<{
    readonly outcome: "revised" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }>;
  /** R131：安全点重连依赖（仅同进程）。 */
  rewireMissionTaskDependencies: (
    missionIdentifier: string,
    taskIdentifier: string,
    dependsOn: readonly string[],
  ) => Promise<{
    readonly outcome: "rewired" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }>;
  /** R130：安全点注入任务（只追加，不改已有依赖；仅同进程）。 */
  injectMissionTask: (
    missionIdentifier: string,
    node: {
      readonly id: string;
      readonly description: string;
      readonly dependsOn: readonly string[];
      readonly taskType: string;
      readonly toolNames: readonly string[];
    },
  ) => Promise<{
    readonly outcome: "injected" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }>;
  /** R130：安全点删除 pending 叶子任务（仅同进程）。 */
  removeMissionTask: (
    missionIdentifier: string,
    taskIdentifier: string,
  ) => Promise<{
    readonly outcome: "removed" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }>;
  /** R113：向运行中的调度器发送指令（同进程；用户/宿主运维动作）。 */
  /** COORD-01-03 §3：第三个参数可选，用于重投时沿用同一消息身份。 */
  sendMissionInstruction: (
    missionIdentifier: string,
    instructionText: string,
    stableMessageIdentifier?: string,
  ) => void;
  /** R109：任务级对账（在途任务重新排队，不重放已完成动作）。 */
  reconcileMissionTask: (input: {
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly note: string;
  }) => Promise<{ readonly reconciled: boolean; readonly previousStatus: string }>;
  /** GUI-03 F01：读取通知偏好（认证用户 + 项目）。 */
  getNotificationPreferences: (input: {
    readonly projectIdentifier?: string;
  }) => Promise<{
    readonly preferences: NotificationPreferences;
    readonly revision: number;
  }>;
  /** GUI-03 F01：更新通知偏好（未知字段/陈旧 revision 拒绝）。 */
  updateNotificationPreferences: (input: {
    readonly projectIdentifier?: string;
    readonly preferences: unknown;
    readonly expectedRevision?: number;
  }) => Promise<{
    readonly preferences: NotificationPreferences;
    readonly revision: number;
  }>;
  /** GUI-04-01：读取当前认证主体（未认证 ⇒ null）。 */
  getAuthenticatedUserId: () => string | null;
  /** GUI-04-01：生成权限放宽预览（主体由服务端注入）。 */
  previewScopedPermissionChange: (input: {
    readonly scope: "project" | "session";
    readonly identifier: string;
    readonly permissionProfileId: string;
    readonly expectedRevision: number;
  }) => Promise<ScopedPermissionChangePreview>;
  /** GUI-04-01：判断目标 profile 相对当前是否放宽（不写配置）。 */
  isScopedPermissionChangeWidening: (input: {
    readonly permissionProfileId: string;
    readonly scope?: "project" | "session";
    readonly identifier?: string;
  }) => Promise<boolean>;
  /** GUI-04-01：确认预览（只对这一份变更有效；重复确认幂等）。 */
  confirmScopedPermissionChange: (input: {
    readonly previewIdentifier: string;
    readonly fingerprint: string;
    readonly expectedRevision: number;
  }) => Promise<ScopedSettingsDocument>;
  /** R138：暂停后恢复（重新规划确认；只清 requiresReplanning，不自动继续）。 */
  replanGoal: (input: {
    readonly goalIdentifier: string;
    readonly note: string;
  }) => Promise<{ readonly resumed: boolean; readonly reason: string | null }>;
  /** R108：在途组对账（操作者核对副作用后收口，不重放工具）。 */
  reconcileGoalTaskGroup: (input: {
    readonly goalIdentifier: string;
    readonly taskGroupIdentifier: string;
    readonly note: string;
  }) => Promise<{ readonly reconciled: boolean }>;
  /** R94：按当前证据重算 V（裁决落盘后使用；不改门禁/暂停）。 */
  recomputeGoalPotential: (input: {
    readonly goalIdentifier: string;
    readonly missionIdentifier: string;
  }) => Promise<{
    readonly status: "computed" | "unknown" | "skipped";
    readonly potentialValue: number | null;
    readonly reason: string | null;
  }>;
  /** R93：登记 Agent 身份（演练/宿主用；只写身份与隶属）。 */
  registerAgentIdentity: (input: {
    readonly agentInstanceId: string;
    readonly agentRole: "main" | "secondary" | "tertiary" | "quaternary";
    readonly missionId: string | null;
    readonly owningSecondaryAgentInstanceId: string | null;
    readonly boundTaskBundleId?: string | null;
    /** ALIGN-01-03：创建者（派生关系；宿主注入）。 */
    readonly createdByAgentInstanceId?: string | null;
  }) => void;
  /** R91：任命执行/测试/验收三级个体（复用既有门禁规则）。 */
  appointIndependentReview: (input: {
    readonly appointmentIdentifier: string;
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly taskRevision: number;
    readonly riskLevel: "low" | "high";
    readonly appointingSecondaryAgentInstanceIdentifier: string;
    readonly implementationAgentInstanceIdentifier: string;
    readonly testingAgentInstanceIdentifier: string;
    readonly acceptanceAgentInstanceIdentifier: string;
    readonly allowsSharedTestAndAcceptance?: boolean;
  }) => { readonly appointmentIdentifier: string };
  /** R91：记录独立验收裁决（证据不得全是自报；写入完成裁决存储）。 */
  recordIndependentVerdict: (input: {
    readonly appointmentIdentifier: string;
    readonly verdict: {
      readonly acceptingAgentInstanceIdentifier: string;
      readonly boundTaskIdentifier: string;
      readonly boundTaskRevision: number;
      readonly boundCommitHash: string | null;
      readonly verdict: "rework" | "merge-ready" | "blocked-human-review";
      readonly evidenceReferences: readonly string[];
      readonly reason: string;
      readonly createdAtIso?: string;
    };
  }) => Promise<void>;
  /** R79：标记证据失效（外部变化时由宿主/检测器调用；内核唯一写入点）。 */
  invalidateGoalEvidence: (input: {
    readonly goalIdentifier: string;
    readonly requirementIdentifiers: readonly string[];
    readonly reason: string;
  }) => Promise<{
    readonly potentialValueAfterInvalidation: number | null;
    readonly invalidatedRequirementIdentifiers: readonly string[];
  }>;
  /** R73：目标提案（只落提案，需用户确认后才生成契约）。 */
  proposeGoalContract: (input: {
    readonly draft: GoalContractProposalDraft;
    readonly sourceRequestReference: string;
    readonly expiresInSeconds?: number;
  }) => Promise<{ readonly proposalIdentifier: string; readonly expiresAtIso: string }>;
  /** R73：用户确认提案（生成 revision 1 契约；模型不得代替确认）。 */
  confirmGoalContract: (input: {
    readonly proposalIdentifier: string;
    readonly goalIdentifier: string;
    readonly ownerIdentifier: string;
    readonly activation: Parameters<typeof resolveGoalModeActivation>[0];
    readonly isUserConfirmation: boolean;
  }) => Promise<{ readonly goalIdentifier: string; readonly revision: number }>;
  /** R72：要求 ↔ 任务节点映射（不改契约 revision；revision 变化后旧映射失效）。 */
  bindRequirementTaskMapping: (input: {
    readonly goalIdentifier: string;
    readonly requirementIdentifier: string;
    readonly taskNodeIdentifiers: readonly string[];
  }) => Promise<{ readonly mappingCount: number; readonly documentRevision: number }>;
  /** R71：目标状态视图（无状态 ⇒ null）。 */
  describeGoalStatus: (goalIdentifier: string) => Promise<GoalModeStatusView | null>;
  /** R71：契约变更（合法来源 + revision 校验 + 预算不重置）。 */
  updateGoalContract: (input: {
    readonly contract: GoalContract;
    readonly proposer: GoalChangeProposer;
    readonly activation: Parameters<typeof resolveGoalModeActivation>[0];
  }) => Promise<{ readonly revision: number }>;
  /** R71：目标失活（关闭 + 解绑；历史保留，不删除文件）。 */
  deactivateGoal: (input: {
    readonly goalIdentifier: string;
    readonly reason: string;
  }) => Promise<{ readonly closedAtIso: string; readonly unboundMissionCount: number }>;
  refreshGoalGateCache: () => Promise<GoalGateHydrationResult>;
  experimentSettingsStore: ExperimentSettingsStore;
  toolPackageLifecycleService: ToolPackageLifecycleService;
  toolPackageZipInstaller: ToolPackageZipInstaller;
  /** T09A-R1-04：真实装配事件（指标复算与"下一请求生效"证据）。 */
  contextRuntimeEventStore: ContextRuntimeEventStore;
  /** GUIDE-01-04：运行中指导控制队列（公共入口/CLI 提交与查看状态）。 */
  guidanceControlQueue: GuidanceControlQueue;
  /** GUIDE-01-04：指导提交/应用状态日志（跨进程可读）。 */
  guidanceSubmissionJournal: GuidanceSubmissionJournal;
  /** GUIDE 增量：追加/修订/新建任务的变更意图控制器。 */
  guidanceChangeIntentController: GuidanceChangeIntentController;
  /** GUIDE 增量：变更意图状态日志（跨进程 history/revision 共用）。 */
  guidanceChangeIntentJournal: FileGuidanceChangeIntentJournal;
  /** 认证用户标识（指导来源必须绑定到具体人类个体）。 */
  authenticatedUserId: string | null;
  /** 身份来源：explicit（调用方）/ host（可信宿主用户上下文）/ absent（不可用）。 */
  authenticatedUserSource: "explicit" | "host" | "absent";
  /** 删除备份交互授权端口是否装配（缺端口=协同模式删除被拒，不等待）。 */
  hasBackupDeletionControlPort: boolean;
  /** 安装交互端口是否装配（缺端口=安装被拒，不等待）。 */
  hasInstallationUserPort: boolean;
  /** GUIDE-01-03：长工具检查点与协作取消控制器。 */
  longToolCheckpointController: LongToolCheckpointController;
  /** T09A-R1-03：人工核验（延迟核验任务/签收/否决）。 */
  humanVerificationController: HumanVerificationController;
  /** T09A-R1-03：关闭胶囊存储（裁决时按内容哈希定位所属 mission）。 */
  contextClosureCapsuleStore: ContextClosureCapsuleStore;
  /** T09A-R1-01：本地上下文图存储（裁决按所属 Agent 隔离读取）。 */
  contextGraphStore: LocalContextGraphStore;
  /** 本进程主 Agent 实例标识（延迟核验/追认归属用，不进入前端 DTO）。 */
  mainAgentInstanceId: string;
  /** AUTH-SCOPE-03：显式登记的工程根（范围判定唯一依据）。 */
  registeredProjectRoots: RegisteredProjectRoot[];
  /** AUTH-SCOPE-03：工具执行前的范围授权门禁。 */
  scopeAuthorizationGate: ScopeAuthorizationGate;
  /** ACCURACY-03：档位/预算/开关策略存储（仅认证用户可配置）。 */
  accuracyPolicyStore: AccuracyPolicyStore;
  /** ACCURACY-03：完成签收幂等日志（跨进程，重复派发不重复副作用）。 */
  accuracyAttemptJournal: FileAccuracyAttemptJournal;
  /** ACCURACY-03：逐次校验审计日志（证明关闭时不新增模型审查）。 */
  accuracyVerificationAuditLog: FileAccuracyVerificationAuditLog;
  /** GIT-PRESERVE-02：远端同步失败后的本地保全（工作树之外的受保护快照）。 */
  localPreservationService: LocalPreservationService;
  sessionElevationStore: SessionPermissionElevationStore;
  sessionElevationController: SessionPermissionElevationController;
  shutdown: () => Promise<void>;
  /** V19 卡 B：deferStart 模式的一次性激活入口（未 deferStart 时立即 resolve 的幂等空操作）。 */
  activate?: () => Promise<void>;
}

export interface ApplicationRuntimeOptions {
  /**
   * WEB-SEARCH-01：自定义搜索接口的 API Key 解析端口（宿主注入，如 GUI 凭据库/DPAPI）。
   * 核心不认识凭据库；未提供 ⇒ 视为未配置 key，webSearch 调用如实报「配置不完全」。
   * 秘密只在本次请求内存中流转，不进日志/描述符/导出。
   */
  webSearchApiKeyResolver?: () => Promise<string | null>;
  /**
   * 2026-12-21（用户决策 13.5，多路径做实）：项目全部文件夹根解析端口（宿主注入）。
   * 返回该项目**所有**文件夹的绝对路径；未提供 ⇒ 边界只含任务工作区根 +
   * FolderGrant 扩展（既有行为）。
   */
  projectWorkspaceRootsProvider?: (
    projectIdentifier: string,
  ) => Promise<ReadonlyArray<string>>;
  /**
   * AXIOMATIC-DESIGN P5：**分组选项入口**（可选；旧平铺字段继续有效）。
   *
   * 同一语义字段同时以分组与平铺给出且值不同 ⇒ 显式报错（见 runtime-option-groups.ts）。
   */
  optionGroups?: RuntimeOptionGroups;
  /** R147：主 Agent 自动提交提案（缺省关；ponder 模式）。 */
  isMainAgentProposalAutoSubmitEnabled?: boolean;
  missionRuntimePreparer?: (input: {
    missionId: string;
    projectIdentifier: string | null;
    sessionIdentifier: string | null;
    agentInstanceId: string | null;
  }) => Promise<MissionRuntimeLease | null>;
  /**
   * V19-P1-1：显式指定下级模型时的层级可用模型列表解析（可选；支持同步或异步返回）。
   * 返回 null/undefined/空数组 ⇒ 未配置列表不加约束；仅显式给 modelIdentifier 时校验，继承路径不校验。
   */
  readonly resolveLevelAllowedModels?: (
    hierarchyLevel: number,
  ) =>
    | Promise<readonly string[] | null | undefined>
    | readonly string[]
    | null
    | undefined;
  mode: "ponder" | "assist" | "devolve";
  /**
   * EXEC-01-04：受控执行后端（缺省 `null` ⇒ 一律 `execution-backend-unsupported`）。
   *
   * 注入点存在是为了让测试与将来的真实沙箱用**同一装配路径**，
   * 而不是各自绕开控制器。
   */
  sandboxExecutionBackend?: SandboxExecutionBackend | null;
  /** SENSE-01：可选宿主预注册 command 感知源（直调 createApplicationRuntime 时用；门面也可后注册到 runtime.sense）。 */
  senseCommandSources?: ReadonlyArray<CommandSenseSourceDefinition>;
  /** SENSE-01：随回合感知块自身 token 预算（缺省 512；另受提示词硬上限剩余空间约束）。 */
  senseInjectionTokenBudget?: number;
  /** SENSE-02：宿主预注册 file-watch 源（也可经 runtime.sense.registerFileWatchSource 注册）。 */
  senseFileWatchSources?: ReadonlyArray<FileWatchSenseSourceDefinition>;
  /** SENSE-02：宿主预注册 http-poll 源（也可经 runtime.sense.registerHttpPollSource 注册）。 */
  senseHttpPollSources?: ReadonlyArray<HttpPollSenseSourceDefinition>;
  /** SENSE-02：http-poll 网络出口 fetcher 覆盖端口（网络出口由宿主裁决；未提供用默认 network.read 门控实现）。 */
  senseHttpFetcher?: SenseHttpFetcher;
  /** SENSE-02：默认 hostFetcher 底层使用的 fetch 实现（测试/宿主注入；缺省全局 fetch）。 */
  senseHttpFetchImplementation?: typeof fetch;
  /**
   * EXEC-01-02（2026-11-09）：**按平台自动探测**沙箱后端。
   *
   * 缺省 `false`：自动探测会启动一次子进程，不能让每个测试 runtime 都付这个代价。
   * 产品入口（CLI）显式开启；探测不到组件时后端仍为 `null` ⇒ 一律拒绝执行。
   */
  isSandboxBackendAutoDetected?: boolean;
  /** 自动探测时用于定位随包辅助程序的根目录（缺省 `process.cwd()`）。 */
  sandboxApplicationRootPath?: string;
  /** 自动探测时显式指定辅助程序路径（高级部署/测试用）。 */
  sandboxHelperExecutablePathOverride?: string;
  /**
   * E2（2026-11-25）：允许强档不可用时回退到**弱档**（受限令牌 + Low IL）。
   *
   * 默认 false（fail-closed）。弱档**读不设防**，必须由用户显式开启（CLI `--sandbox-weak`）。
   */
  isSandboxWeakIsolationEnabled?: boolean;
  /** 强制弱档（跳过强档探测；仍需 isSandboxWeakIsolationEnabled=true）。 */
  isSandboxWeakIsolationForced?: boolean;
  /**
   * 宿主默认受控 Node 环境（标识 `node`）装配开关：默认 true 登记；显式 false 不登记。
   * 权限组仍可通过 `processExecution`（能力 `process.execute-sandboxed`）审阅或禁用。
   */
  enableDefaultNodeEnvironment?: boolean;
  /**
   * WIRING-04 整链验收缝（方案 ③，2026-11-25）：任务创建后、首次 provider 请求前的钩子。
   *
   * 缺省不调用；测试用它在真实 mission 标识下播种映射/序列包/回访块。
   */
  onMissionPrepared?: (observation: MissionPreparedObservation) => Promise<void> | void;
  stateDirectory: string;
  concurrency: number;
  failureThreshold: number;
  maxLoopIterations: number;
  /** 是否启动独立反馈进程（headless 单命令场景可关闭）。 */
  useFeedbackProcess: boolean;
  /**
   * OBS-01／PERF-01-02（2026-11-08，第 83 轮）：是否采集性能样本（缺省 false）。
   *
   * 打开后：工具循环样本经编排层补齐身份 → 追加到 `<stateDirectory>` 下的性能样本文件
   * ⇒ `queryPerfOverview`（CLI/GUI 只读概览）**在生产里真的看得见数据**。
   * **缺省关**是因为本卡要求「观察开销预算**先测再定**」。
   */
  isPerformanceCollectionEnabled?: boolean;
  /**
   * EVENT-01（2026-10-24，用户"按建议做"）：生产事件源默认开启。
   * 传 `false` 可关闭（只影响是否把崩溃/连续 provider 失败升级为事故）。
   */
  isEventControlEnabled?: boolean;
  /**
   * OBS-01／DIAG-01（2026-11-08，第 85 轮）：是否采集诊断事件（缺省 false）。
   *
   * 打开后：工具循环上报的**真实执行失败**经编排层补齐身份 → 追加到状态目录下的
   * 诊断事件文件 ⇒ queryDiagnosticSummary 在生产里**真的看得见数据**。
   * **执行前拒绝与取消不会被上报**（卡内硬约束）。缺省关 ⇒ 不擅自改变生产行为。
   */
  isDiagnosticCollectionEnabled?: boolean;
  /**
   * TOOL-INDEX-01 二期（2026-12-13）：**索引式工具面**（缺省 "full"，行为逐字不变）。
   * "indexed" ⇒ worker 首轮只声明常驻集（缺省 searchTools/describeTools），
   * 其余权限允许的工具经索引查询按需激活；权限面与执行面不变。
   */
  toolSurfaceMode?: "full" | "indexed";
  /** 索引式工具面的常驻集（缺省 searchTools/describeTools；必须已注册）。 */
  indexedSurfaceInitialToolNames?: readonly string[];
  /**
   * CLUSTER-01：**实验性诊断聚类**开关。默认关闭；
   * 与 `isDiagnosticCollectionEnabled` **是两个独立开关**——开启聚类不得偷偷开启采集。
   */
  isDiagnosticClusteringEnabled?: boolean;
  /**
   * REPAIR（T07E-04）：任务链累计来源文件上限（缺省用控制器默认值）。
   * 供测试与宿主按项目规模收紧；不影响单 Agent 的既有上限。
   */
  maximumTaskChainCumulativeSourceFiles?: number;
  /**
   * COORD-01-03 §3：产物当前版本的本地权威解析（供产物证明门禁使用）。
   * 未提供时门禁按"解析不到"处理（fail-closed），不会因为缺解析器而放行。
   */
  resolveArtifactRevision?: (artifactIdentifier: string) => Promise<number | null>;
  /** G2（第 130 轮）：活锁/循环守卫开关。**缺省 false**（不擅自改默认行为）。 */
  isProgressGuardEnabled?: boolean;
  /** G2（第 162 轮）：任务链总调用预算（缺省 undefined ⇒ 200，**默认行为不变**）。 */
  progressGuardTaskTotalCallBudget?: number;
  /** G3（第 133 轮）：高严谨性强制事实验证开关。**缺省 false**（不擅自改默认行为）。 */
  /**
   * ALIGN-01-01（2026-10-28）：**稳定会话身份映射**（缺省启用）。
   *
   * 启用后：带项目标识的用户消息会把 mission 归到该项目的稳定会话与固定主个体，
   * 并把 mission 登记为该会话下的一次运行（`<state>/conversation-identity/`）。
   * 这是 ALIGN 主干的前置（重启恢复、报告归属都依赖它），故**默认开启**；
   * 传 `false` 可回到"不落任何身份映射"的旧行为（无项目标识时两条路径等效）。
   */
  isConversationIdentityEnabled?: boolean;
  /**
   * ALIGN-01-05（2026-10-28）：主 Agent 单条处理预算（毫秒；缺省 180000）。
   * 超期即中止本轮并落库记账，明确回报"待补信息/待继续"。
   */
  mainAgentTurnBudgetMilliseconds?: number;
  /**
   * ALIGN-02-02（2026-10-28）：是否启用**模型背书的任务分解**（缺省 false）。
   *
   * 打开后：assist 收到用户消息时先让规划运行时产出分解候选稿，经本地契约校验后
   * 才写入任务链；校验/规划失败 ⇒ 显式降级为单节点并在摘要标 `single-node-fallback`。
   * **缺省关**：该路径会真实调用模型，而本卡交付口径不运行模型验证，
   * 因此默认保持旧行为（摘要标 `legacy-single-node`）。
   */
  isModelTaskPlanningEnabled?: boolean;
  /**
   * §13.2 逐级授权：是否启用上级模型裁决（缺省启用）。
   * 仅在装配了 workerRuntimeFactory 时生效；关闭或缺运行时工厂时回退既有用户通道。
   */
  isSuperiorPermissionAdjudicationEnabled?: boolean;
  /**
   * ALIGN-03-03（2026-10-28）：是否要求 **Worker 完成收据** 才判 `done`（缺省 false）。
   *
   * 打开后：`success` 但收据缺失/矛盾 ⇒ 任务置 blocked 并升级原因，不伪造 done。
   * 缺省关：该路径尚未实测，改变默认收口行为会把未验证的判断推给所有任务。
   */
  /** ALIGN-03-01（2026-11-10）：任务成功后是否自动独立任命审查者（缺省 false）。 */
  isIndependentReviewAutoAppointmentEnabled?: boolean;
  isCompletionReceiptRequired?: boolean;
  /**
   * ALIGN-04-02（2026-10-28）：恢复前是否启用**只读对账门禁**（缺省 false）。
   *
   * 打开后：`resumeMission` 先经恢复中心只读检查 —— mission 不存在/状态损坏/
   * 检查点声明需对账时**拒绝续接**并给出原因；查看历史不会启动任务。
   */
  isMissionRecoveryGateEnabled?: boolean;
  /**
   * 接线缺口第 ④ 项（2026-10-28）：**时段变化检测器开关**（缺省关）。
   *
   * 开启后每 300s（下限 60s）读一次时段状态；首次只建基线，只在 rest → working 时
   * 调用 `onWorkWindowRestToWorking`。**不自动恢复任务**（是否恢复由宿主决定）。
   */
  isWorkWindowResumeMonitorEnabled?: boolean;
  /** 时段 rest → working 时的宿主回调（收到观测时间；是否恢复由宿主决定）。 */
  onWorkWindowRestToWorking?: (observedAtIso: string) => void | Promise<void>;
  /** GUI-04-06：rest→working 自动恢复（默认开启；false 仅供测试/嵌入方关闭）。 */
  isWorkWindowAutoResumeEnabled?: boolean;
  /**
   * 清单第 ⑥ 项（2026-10-28）：目标门禁解析器透传（缺省不参与派发）。
   *
   * 由宿主按 mission 提供 `GoalDispatchGate`；`isGoalModeEnforcementEnabled` 缺省 false ⇒
   * 只观察记录，不改变派发。
   */
  goalDispatchGateResolver?: (missionIdentifier: string) => GoalDispatchGate | null;
  /** LESSON-01-03（2026-11-30）：三节点教训投递端口（可选；缺省不投递）。 */
  lessonDeliveryPorts?: LessonDeliveryPorts;
  isGoalModeEnforcementEnabled?: boolean;
  /**
   * R74（2026-10-31）：**目标完成耦合开关**（缺省 false ⇒ 不参与）。
   *
   * 开启后：mission 准备判 `done` 时，若已绑定目标且目标未完成（证据不齐/V≠0/暂停等）⇒
   * **不判完成**，置 blocked 并升级原因。
   */
  isGoalCompletionRequired?: boolean;
  /**
   * R77（2026-10-31）：**任务/调度级工具调用预算**（K11，可选；缺省 null ⇒ 不设外部上限）。
   *
   * 与目标契约里的 `maximumToolCalls` **取更严**（两者都有时用较小值）。
   * **不持久化**：重启后需要重新注入，否则只剩目标级上限。
   */
  missionToolCallBudget?: number | null;
  /**
   * R51（2026-10-29）：**组性质提供者**（可选）。
   *
   * 只依据本次组将启动的任务标识返回 `normal` / `investigation` / `rework`；
   * 缺省不传 ⇒ 一律 `normal`（调查/返工组不计入停滞检查）。
   */
  goalTaskGroupKindProvider?: (input: {
    readonly taskIdentifiers: readonly string[];
  }) => "normal" | "investigation" | "rework";
  onGoalDispatchVerdict?: (record: GoalDispatchVerdictRecord) => void;
  /**
   * G5（2026-11-08 第 235 轮）：**早停 ⇒ 从检查点有界续跑**（缺省关）。
   * 仅当工具循环明确上报早停、且本任务续跑次数 < 2 时续跑。
   */
  isCheckpointResumeEnabled?: boolean;
  /**
   * G1（2026-11-08 第 255 轮）：**Git 集成**（缺省不启用）。
   * 传入即构造四件套并交给控制器补全（worktree 端口带身份；永不自动合并）。
   */
  gitIntegration?: {
    repositoryPath: string;
    targetBranchName: string;
    /**
     * 收尾第 5 步（2026-10-29）：**合并前是否要求已指定审查者**（缺省 false）。
     *
     * 此前该开关只存在于 `GitIntegrationCoordinatorOptions`，运行时构造协调器时**未透传**，
     * 导致"合并前要求审查者"在产品装配里**不可达**。现在可达，但**默认仍关**。
     */
    isReviewRequiredForMerge?: boolean;
    /**
     * 收尾第 6 步（2026-10-29）：**任务类型 → 允许修改路径**（仓库相对路径）。
     *
     * 此前运行时把它写死为 `{}`（⇒ 任何任务类型都不做 Git 分流）。
     * 现在可配置；**缺省仍为 `{}`**，行为不变。未列出的任务类型不做 Git 分流。
     */
    allowedPathsByTaskType?: Record<string, string[]>;
    /**
     * 收尾第 6 步：**集成测试命令**（在仓库目录以 shell 执行，同时作为贡献的测试证据）。
     *
     * 此前写死为 `[]`（⇒ 不跑任何集成测试）。现在可配置；**缺省仍为 `[]`**。
     */
    integrationTestCommands?: string[];
  };
  /**
   * G4（2026-11-08 第 281 轮）：**工具公开用法登记**（缺省空 ⇒ 不注入任何说明）。
   * 产品**默认不内置**登记内容（examples/limitations 无法从描述符推导，禁止编造）。
   */
  toolDocumentationRegistry?: Record<string, ToolPublicDocumentationRegistryEntry>;
  isHighRigorEnforcementEnabled?: boolean;
  streamOutput: (missionId: string | null, text: string) => void;
  /**
   * GUI-02-01 片①（2026-10-11）：权限询问**携带绝对身份**的上报口（可选）。
   *
   * 未提供时行为与之前**逐字一致**；提供后由 CLI 侧据
   * `ownerAgentInstanceId` 注册 `PermissionAskRequestStore` 的请求实体
   * （该 store 按 `agent-memory/<owner>/permission-ask-requests/` 落盘，故 owner 必填）。
   */
  onPermissionAskWithIdentity?: (input: {
    ownerAgentInstanceId: string;
    taskId: string;
    message: string;
    /** 所属 mission（2026-12-17 补）：裁决批准后按它下发 unblock 唤醒任务。 */
    missionId: string;
  }) => void;
  /**
   * 权限询问（Assist）：携带工具名与**精确参数**，供宿主登记
   * `PermissionAskRequestStore` 请求实体（GUI 待授权面板的数据来源）。
   */
  onPermissionAsk?: (ask: {
    missionId: string;
    taskId: string;
    toolName: string;
    argumentsJson: string;
    explanation: string;
  }) => void;
  /** 备份删除交互端口（界面层注入；null 表示无交互通道，fail-closed）。 */
  backupDeletionControlPort?: BackupDeletionAuthorizationControlPort | null;
  /** 安装门禁交互端口（界面层注入；null 表示无交互通道，fail-closed）。 */
  installationUserPort?: InstallationGateUserPort | null;
  /** 认证用户标识（可信本地 harness 注入）。 */
  authenticatedUserId?: string | null;
  /** 产品入口实际选用的运行时种类（诊断用；缺省 mock）。 */
  runtimeKind?: "mock" | "provider";
  /** 主 Agent 实例标识（报告/摘要路由用）。 */
  mainAgentInstanceId?: string;
  /** 独立反馈进程入口路径；不传则使用 supervisor 默认解析。 */
  feedbackProcessModulePath?: string | null;
  /** 主 Agent 运行时工厂覆盖（Provider 接线；缺省为 mock ScriptedRuntime）。 */
  mainRuntimeFactory?: (agentInstanceId: string) => AgentRuntime;
  /**
   * 启动自动恢复策略（可选覆盖；缺省读 <state>/startup-recovery/policy.json 或内置默认）。
   * 只影响启动期扫描/恢复，不改变运行中的调度行为。
   */
  startupRecoveryPolicy?: StartupRecoveryPolicy;
  /** Phase 4：启动后自动执行恢复（默认 false；策略关闭时仍不会恢复）。 */
  isStartupRecoveryOnBootEnabled?: boolean;
  /** V19 卡 B：standby 延迟激活模式——构造期不启动调度/定时器/feedback 子进程、不写业务状态，activate() 激活。 */
  deferStart?: boolean;
  /**
   * ALIGN-02-02（2026-11-05）：必要项目摘要提供者（宿主注入；缺省 null）。
   *
   * 只提供摘要文本，不提供整份项目内容；规划器不读源文件。
   */
  projectSummaryProvider?: (input: {
    readonly projectIdentifier: string | null;
    readonly conversationIdentifier: string | null;
  }) => Promise<string | null> | string | null;
  /** Worker 运行时工厂覆盖（Provider 接线；缺省为 mock ScriptedRuntime）。 */
  workerRuntimeFactory?: (
    agentInstanceId: string,
    task: TaskDependencyNode,
  ) => AgentRuntime;
  /** T07D-R2-03：Provider 运行时强制要求本地完成控制事件（mock 默认关闭）。 */
  requireCompletionControlEvent?: boolean;
  /** 显式对话模式（GUI 聊天）：无工具/产物时不要求完成控制事件。 */
  isConversationMode?: boolean;
  /** 13.8（2026-12-22，完成汇报双模式）：`proactive`（默认）= 子任务组全终态唤醒主 Agent 汇总；`index-only` = 只写报告索引。 */
  completionReportPolicy?: "proactive" | "index-only";
  /**
   * 13.8（2026-12-22，B 模式）：同一主 Agent 回合派生的全部子任务到达终态时调用一次。
   * 未装配 ⇒ 只落档不唤醒。委派关系仅进程内存，重启后不补唤醒。
   */
  onMainAgentTurnChildrenAllTerminal?: (event: {
    parentMissionIdentifier: string;
    childMissionIdentifiers: ReadonlyArray<string>;
    childOutcomes: ReadonlyArray<{
      missionIdentifier: string;
      status: "done" | "cancelled" | "blocked";
      failureReason?: string | null;
    }>;
    projectIdentifier: string | null;
    conversationIdentifier: string | null;
    mainAgentInstanceIdentifier: string | null;
    /** 父回合 summary 落盘的执行根（有值才传，供汇总回合确定性继承）。 */
    workspaceRootPath?: string;
    /** 启动恢复补扫触发的汇总（重启窗口期漏报）；提示词据此如实标注来源。 */
    isPostRestartRecovery?: boolean;
  }) => void | Promise<void>;
  /** 段 2 待命-唤醒闭环：agent-delegation 父任务子任务全终态时唤醒属主验收回合。 */
  onAgentDelegatedChildrenAllTerminal?: (event: {
    parentMissionIdentifier: string;
    reviewRound: number;
    ownerAgentInstanceIdentifier: string;
    ownerHierarchyLevel: number;
    childMissionIdentifiers: ReadonlyArray<string>;
    childOutcomes: ReadonlyArray<{
      missionIdentifier: string;
      status: "done" | "cancelled" | "blocked";
      failureReason?: string | null;
    }>;
    projectIdentifier: string | null;
    conversationIdentifier: string | null;
    workspaceRootPath?: string;
    isPostRestartRecovery?: boolean;
  }) => Promise<{ readonly reviewMissionIdentifier: string | null } | void>;
  /** T09A-R1-01：全局上下文预算（token，默认 4096）。 */
  globalContextBudgetTokens?: number;
  /** P1：系统规则/当前任务/工具说明/协议/输出预留的 token 总量。 */
  contextReservedInputTokens?: number;
  /** P3：装配后的上下文提示词硬上限；缺省由 modelInputSpaceTokens 兜底。 */
  contextPromptTokenLimit?: number;
  /** T09A-R1-01：任务必要条件；不满足时阻塞而非静默执行。 */
  mandatoryContextConditions?: NecessaryContextCondition[];
  /** T09A-R1-01：上下文提示词装配提供者覆盖（测试/嵌入用）。 */
  contextPromptProvider?: ContextPromptProvider;
  /** T09A-R1-02：Provider 可用输入空间（token）；缺省不缩减。 */
  modelInputSpaceTokens?: number | null;
  /**
   * ADR-0212 阶段 3：召回块**弱档填充预算**（token，缺省 0）。
   * 0 ⇒ 与阶段 2 之前的行为逐字一致（上轮驻留块本轮未点名即驱逐）；
   * > 0 ⇒ 未点名的驻留块按最冷优先填进预算（可随时驱逐的缓存档）。
   */
  weakContextBlockBudgetTokens?: number;
  /**
   * ADR-0212 阶段 3：召回块**强档容量预算**（token）。
   * 缺省沿用 globalContextBudgetTokens ?? 4096；超出 ⇒ 发 working-set-overflow 信号。
   */
  recallStrongBudgetTokens?: number;
  /**
   * ADR-0212 阶段 3（缺省 false）：强档溢出是否**阻塞**本次组装。
   * 缺省只发信号、不改装配行为；指标充分后可显式打开（ADR-0212 §5 第 2 步）。
   */
  isWorkingSetOverflowBlockingEnabled?: boolean;
  /** ADR-0212 阶段 3：fault 链路 L1 会话缓存预算（token，缺省 4096；0 = 不缓存）。 */
  substrateSessionCacheTokenBudget?: number;
  /**
   * ADR-0212 阶段 4（缺省 0 = 不晋升）：recallCount 晋升阈值。
   * major fault 召回达阈值的块经 AgentIndividualMemoryStore 写入长期记忆，
   * 成功后页表档位升 L3；记忆侧拒绝（内容检查）⇒ 保持原档位不阻断装配。
   */
  substratePromotionRecallThreshold?: number;
  /**
   * ADR-0212 阶段 5（缺省 0 = 不抽样）：弱档无损抽样校验率 ∈ [0,1]。
   * 命中抽样的弱档块与 L2 后备真源字节比对；mismatch ⇒ 驱逐不注入并记账。
   */
  substrateLosslessAuditSampleRate?: number;
  /**
   * ADR-0212 阶段 5（缺省 0 = 不预取）：每次装配后按召回指标暖入 L1 缓存的
   * 最大块数。只暖缓存不进窗口，装配输出不变。
   */
  substratePrefetchMaxCount?: number;
  /** AUTH-SCOPE-03：显式登记的工程根（缺省为创建时 cwd；范围判定不再隐式读 cwd）。 */
  workspaceRootPath?: string;
  /** AUTH-SCOPE-03：登记工程根标识。 */
  projectIdentifier?: string;
  /** AUTH-SCOPE-03：上级批准端口（缺省由本地控制面批准项目内操作）。 */
  scopeSuperiorApprovalPort?: ScopeGateSuperiorApprovalPort;
  /**
   * META-TOOL-01 §5（触发器时序联动）：宿主机装配的事件流端口。
   * 任何临时工具定义声明了 on-event 触发器但未提供本端口 ⇒ 启动时
   * 调度器 start 抛错（fail-closed，不静默丢弃事件订阅）。
   */
  temporaryToolEventSourcePort?: TemporaryToolEventSourcePort;
  /**
   * 监控投递 agent 回灌桥（2026-12-14 P2）：delivery.mode="agent" 的触发器
   * 成功结果经此桥提交一个 agent 回合（由门面侧注入，回走 submitTask 全链路）。
   * 声明了 agent 投递但未装配本桥 ⇒ 每次触发记软件端告警（fail-closed，不静默）。
   */
  monitoringAgentDeliveryBridge?: (input: {
    readonly projectIdentifier: string;
    readonly agentInstanceId: string | null;
    readonly prompt: string;
    readonly idempotencyKey: string;
  }) => Promise<void>;
  /**
   * Agent 消息投递与收件人唤醒桥（由门面侧注入）：主 Agent 的 sendAgentMessage
   * 工具经此走「收件箱落盘 + 收件人处理 mission 入列」，与 SDK 直发同一实现。
   * 未注入时退回仅写收件箱（供脱离门面的独立运行时单测使用）。
   */
  agentMessageDeliveryBridge?: (input: {
    readonly fromAgentInstanceIdentifier: string;
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
    /** 宿主当前主回合的任务工作区根（仅内部传递，模型不可指定）。 */
    readonly workspaceRootPath?: string;
    /** 发送方当前主回合 mission 标识（仅内部传递）。 */
    readonly parentMissionIdentifier?: string;
  }) => Promise<{ readonly messageIdentifier: string }>;
}

/**
 * 检查点 B：会话级主 Agent 实例身份。
 * 由 state dir 的绝对路径确定性派生：同一会话（同一 state dir）跨进程复用同一身份，
 * 不同会话互不复用；不再使用固定字面量，也不额外落盘（避免绕过破坏性文件 API 守卫）。
 */
function deriveMainAgentInstanceIdFromStateDirectory(stateDirectory: string): string {
  const pathDigest = createHash("sha256")
    .update(path.resolve(stateDirectory))
    .digest("hex");
  return `main-${pathDigest.slice(0, 8)}`;
}

/** V19-P1-1：仅显式指定模型时按层级可用列表校验；列表未配置（null/空）不加约束。 */
async function assertSubordinateModelAllowed(
  resolveAllowed: ApplicationRuntimeOptions["resolveLevelAllowedModels"],
  hierarchyLevel: number,
  explicitModelIdentifier: string,
): Promise<void> {
  if (resolveAllowed === undefined) return;
  const allowed = await resolveAllowed(hierarchyLevel);
  if (allowed == null || allowed.length === 0) return;
  if (!allowed.includes(explicitModelIdentifier)) {
    throw new DomainError(
      "model-selection-blocked",
      `层级 L${String(hierarchyLevel)} 不允许显式指定模型 ${explicitModelIdentifier}（不在该层级可用模型列表内）。可用模型：${allowed.join("、")}。`,
    );
  }
}

export async function createApplicationRuntime(
  options: ApplicationRuntimeOptions,
): Promise<ApplicationRuntime> {
  const deferStart = options.deferStart === true;
  const deferredStartTasks: Array<() => Promise<void>> = [];
  const runOrDeferStartupStep = async (step: () => Promise<void> | void): Promise<void> => {
    if (deferStart) {
      deferredStartTasks.push(async () => { await step(); });
    } else {
      await step();
    }
  };
  /** AXIOMATIC-DESIGN P5：分组入口先归一化为平铺字段（冲突显式报错）。 */
  options = resolveRuntimeOptionGroups(options);
  const stateDirectory = options.stateDirectory;
  /**
   * SHUTDOWN-01（2026-11-17）：登记**后台派生写**，让 `shutdown()` 能有界地等它们结束。
   * 只在事件回调里登记，不改变原有写入时机。
   */
  const backgroundWrites = new PendingWriteTracker();
  // 检查点 B：主 Agent 实例 ID 不再固定字面量；同一 state dir（同一会话）内跨进程复用，
  // 不同会话（不同 state dir）互不复用。
  const mainAgentInstanceId =
    options.mainAgentInstanceId ??
    deriveMainAgentInstanceIdFromStateDirectory(stateDirectory);
  // 检查点 B：身份绑定——显式提供优先；否则取可信宿主用户上下文；不可用即 null（fail-closed）
  // 显式 null 表示"调用方声明无身份"，不得回退到宿主（否则 fail-closed 失效）。
  const authenticatedUserId =
    options.authenticatedUserId === undefined
      ? resolveHostUserIdentifier()
      : options.authenticatedUserId;
  const authenticatedUserSource: "explicit" | "host" | "absent" =
    authenticatedUserId === null
      ? "absent"
      : options.authenticatedUserId === undefined
        ? "host"
        : "explicit";
  const processInstanceId = `process-${randomUUID()}`;
  const missionLeaseStore = new MissionLeaseStore({ stateDirectory });
  const taskStore = new TaskStore({ baseDirectory: stateDirectory });
  const missionManager = new MissionManager(taskStore, stateDirectory);
  const modeMachine = new ModeMachine(options.mode);
  const sessionManager = new SessionAuthorizationManager();
  /**
   * CLUSTER-01：服务实例只建一次，注册、执行与返回对象共用同一实例，
   * 避免"注册的表与服务看的表不是同一个"。
   */
  const diagnosticClusterService = new DiagnosticClusterService({
    store: new DiagnosticEventStore({ baseDirectory: options.stateDirectory }),
    stateDirectory: options.stateDirectory,
    algorithmVersion: "diagnostic-cluster-v1",
    isEnabled: options.isDiagnosticClusteringEnabled === true,
  });
  /**
   * TEMP-TOOL-01（2026-12-13）：权限目录单实例 —— 注册表（注册校验）与
   * 权限组存储/策略引擎（执行裁决）共用同一目录，否则临时工具的权限继承
   * 只对一边生效。
   */
  const permissionCatalog = new PermissionCapabilityCatalog();
  const registry = new ToolRegistry(permissionCatalog);
  /** REPAIR（T07E-04）：预算控制器单实例，注册/执行/读取路径共用。 */
  const taskChainCumulativeBudgetController = new TaskChainCumulativeBudgetController({
    stateBaseDirectory: stateDirectory,
    ...(options.maximumTaskChainCumulativeSourceFiles === undefined
      ? {}
      : { maximumTaskChainCumulativeSourceFiles: options.maximumTaskChainCumulativeSourceFiles }),
  });
  /**
   * CLUSTER-01 §5：工具随开关注册。关闭时**不注册** ⇒ 对模型与工具说明都不可见，
   * 而不是"注册了再拒绝"，避免暴露一个永远不可用的工具。
   */
  if (options.isDiagnosticClusteringEnabled === true) {
    registry.register(buildDiagnosticClusterToolDescriptor(), { isHiddenFromPreview: true });
  }
  registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
  /**
   * PAINT-01（实验「图像合成与作画」）：随实验开关注册。
   * 关闭时**不注册** ⇒ 对模型与工具说明完全不可见，而不是"注册了再拒绝"。
   */
  const paintExperimentStore = new ExperimentSettingsStore({ baseDirectory: stateDirectory });
  const paintExperimentSettings = await paintExperimentStore.read();
  const isPaintComposeEnabled = paintExperimentSettings.enabledExperimentIdentifiers.includes("PAINT-01");
  if (isPaintComposeEnabled) {
    registry.register(PAINT_COMPOSE_TOOL_DESCRIPTOR);
  }
  /**
   * WEB-SEARCH-01（2026-12-15）：webSearch 常驻注册，**模型可见性**随设置模式切换：
   * - custom（用户自定义接口）⇒ 对模型可见，可调用；
   * - vendor（厂商原生）⇒ 搜索由运行时请求层注入 server 端能力，工具对模型隐藏
   *   （同一功能不摆两个等价入口）；
   * - off ⇒ 隐藏。
   * 执行层每次调用重读设置 fail-closed，可见性滞后也不会越权。
   * 设置保存后由门面 refreshWebSearchTooling() 热切换可见性，免重启。
   */
  const webSearchSettingsStore = new WebSearchSettingsStore({ baseDirectory: stateDirectory });
  const initialWebSearchSettings = await webSearchSettingsStore.read();
  registry.register(WEB_SEARCH_TOOL_DESCRIPTOR, {
    isHiddenFromModel: initialWebSearchSettings.mode !== "custom",
  });
  /**
   * AUDIT-REPAIR-01：目标提议工具也走注册表（权限目录已映射 goal.propose），
   * 但对主 Agent 预览隐藏（主 Agent 不获得该写工具）。
   */
  registry.register(GOAL_PROPOSAL_TOOL_DESCRIPTOR, { isHiddenFromPreview: true });
  /** WIRING-04-05：回访工具单独注册（非内置描述符，走自定义处理器）。 */
  registry.register(RECALL_CLOSED_CONTEXT_TOOL_DESCRIPTOR, { isHiddenFromPreview: true });
  /** SENSE-01：感知管理四件套注册（主 Agent 预览隐藏；权限目录已映射 sense.*，Ponder 白名单不含它们）。 */
  for (const senseDescriptor of SENSE_TOOL_DESCRIPTORS) {
    registry.register(senseDescriptor, { isHiddenFromPreview: true });
  }
  /**
   * TOOL-INDEX-01（2026-12-13）：检索式工具索引的两个查询工具。
   * 对所有 Agent 可见（索引的意义就是让工具可查），只读、低险能力。
   */
  registry.register(SEARCH_TOOLS_TOOL_DESCRIPTOR);
  registry.register(DESCRIBE_TOOLS_TOOL_DESCRIPTOR);
  /**
   * TEMP-TOOL-01（2026-12-13）：skill 双轨与临时工具登记。
   *
   * 定义来源：`<stateDirectory>/skills/<id>/tools.json`（skill 配置轨）与
   * `<stateDirectory>/temporary-tools/*.json`（程序化登记）。定义非法即抛
   * （fail-closed：宁可启动失败并点名问题 skill，也不静默跳过半个工具面）。
   * 权限不放大：derived/extended 继承基础工具映射，workflow 取步骤工具映射并集；
   * 两者都要求继承源已映射，否则拒绝登记。
   */
  /**
   * META-TOOL-01（分期四期）：可逆降级通道。启动时读取降级登记，
   * 降级工具保留注册（权限映射/审计连续）但从全部描述面隐藏，
   * 执行时抛 temp-tool-degraded 并指向替代工具；restore 后下次启动恢复。
   */
  const toolDegradationEntries = new Map(
    (await new TemporaryToolDegradationStore({ stateDirectory }).list()).map((entry) => [
      entry.identifier,
      { reason: entry.reason, replacementToolName: entry.replacementToolName },
    ]),
  );
  /**
   * META-TOOL-01（分期五期）：漂移探针。
   * 探针一只观测不拦截：入参偏离适用域声明即落诊断事件（与 DIAG-01 同开关、
   * 同落库，缺省关）；探针二在启动末尾扫描微调记录频率趋势（见格装配之后）。
   * 两者都是"工具是否失配"的信号源，频率升高 ⇒ 该微调活缝或升级工具。
   */
  const temporaryToolExecutionSet = new TemporaryToolExecutionSet(
    (identifier) => toolDegradationEntries.get(identifier) ?? null,
    options.isDiagnosticCollectionEnabled === true
      ? (deviation) => {
          void new DiagnosticEventStore({ baseDirectory: options.stateDirectory })
            .append({
              observeEventVersion: 1,
              eventType: "diagnostic",
              recordedAtIso: new Date().toISOString(),
              sourceAgentInstanceId: "tool-lattice-probe",
              missionIdentifier: null,
              taskIdentifier: null,
              requestIdentifier:
                `temp-tool-domain:${deviation.toolIdentifier}:${deviation.parameter}:` +
                deviation.violatedConstraint,
              requestRevision: 1,
              origin: { kind: "system" },
              errorCode: "temp-tool-domain-deviation",
              stage: "tool",
              severity: "warning",
              component: "temporary-tools",
              messageText:
                `临时工具 ${deviation.toolIdentifier} 入参漂移：参数 ${deviation.parameter} ` +
                `偏离适用域约束（${deviation.violatedConstraint}：${deviation.constraintDescription}），` +
                `实际值 ${deviation.actualValuePreview}`,
              recoveryState: "unknown",
              classification: "deterministic-fact",
              chain: { rootErrorCode: "temp-tool-domain-deviation", wrapperErrorCodes: [] },
            })
            .catch(() => undefined);
        }
      : undefined,
    /** §2.4.4 稳态存储单元：软件自有状态目录（不进项目目录，保持项目整洁）。 */
    new TemporaryToolStableStore({ stateDirectory }),
    /**
     * META-TOOL-01 §5（隔离单元更强形态）：网络隔离分类口。
     * 复用本地操作分类器（与安装门禁同一套静态规则）：解析别名后按
     * operationClass === "network-access" 判定；未注册工具不判网络类。
     */
    (toolName) => {
      const canonical = registry.resolveAlias(toolName) ?? toolName;
      const descriptor = registry.getDescriptor(canonical);
      if (descriptor === undefined) return false;
      return (
        new LocalSensitiveOperationClassifier().classifyOperation({
          toolName: canonical,
          mutationKind: descriptor.mutationKind,
        }).operationClass === "network-access"
      );
    },
    /**
     * META-TOOL-01 §5（隔离单元更强形态）：工作区副本端口。
     * 副本落在 <stateDirectory>/temp/isolated-copies/ —— 与下方
     * temporaryDirectoryPath 同源（此处先构造，内联同一路径表达式）；
     * 隔离区在软件自有状态目录，不污染项目目录。
     */
    new TemporaryToolWorkspaceCopyStore({
      baseDirectory: path.join(stateDirectory, "temp"),
      workspaceRootPath: options.workspaceRootPath ?? process.cwd(),
    }),
  );
  const skillConfigurations = await loadAllSkillConfigurations(
    path.join(stateDirectory, "skills"),
  );
  const temporaryToolDefinitions = [
    ...skillConfigurations.flatMap((configuration) => configuration.temporaryTools),
    ...(await new TemporaryToolStore({ stateDirectory }).listAll()),
  ];
  /**
   * TOOL-GROUP-01（2026-12-13）：按 agent 的 skill 启用存储。
   * 启用状态影响**之后构造**的执行面（后续会话消息/任务派发）；未启用
   * skill 的工具对未启用它的 agent 不可见，停用即回退默认。
   */
  const skillActivationStore = new SkillActivationStore({ stateDirectory });
  await skillActivationStore.load();
  /** 提示词轨：各 skill 的 SKILL.md 正文（合并后注入上下文；启动时快照，改动需重启会话生效）。 */
  const skillPromptInstructionText = skillConfigurations
    .map((configuration) => configuration.promptText.trim())
    .filter((text) => text.length > 0)
    .join("\n\n");
  for (const definition of temporaryToolDefinitions) {
    if (definition.kind === "fallback") {
      // 兜底顺序不生成 Descriptor（目标工具名保持原注册），只登记顺序表。
      temporaryToolExecutionSet.register(definition);
      continue;
    }
    const inheritSources =
      definition.kind === "workflow" || definition.kind === "fanin"
        ? [...new Set(definition.steps.map((step) => step.toolName))]
        : definition.kind === "branch"
          ? [
              ...new Set([
                ...Object.values(definition.branches),
                ...(definition.defaultToolName === undefined
                  ? []
                  : [definition.defaultToolName]),
              ]),
            ]
          : [definition.baseToolName];
    permissionCatalog.inheritToolMapping({
      toolName: definition.identifier,
      inheritFromToolNames: inheritSources,
    });
    const descriptor = buildTemporaryToolDescriptor(
      definition,
      definition.kind === "workflow" || definition.kind === "fanin" || definition.kind === "branch"
        ? null
        : registry.getDescriptor(definition.baseToolName) ?? null,
    );
    if (descriptor === null) continue;
    // 降级工具：保留注册（权限/审计连续），但从预览与完整描述面都隐藏。
    const isDegraded = toolDegradationEntries.has(definition.identifier);
    registry.register(
      descriptor,
      isDegraded ? { isHiddenFromPreview: true, isHiddenFromFull: true } : undefined,
    );
    temporaryToolExecutionSet.register(definition);
    /**
     * META-TOOL-01（分期二期）：代表元别名随登记生效。
     * 别名只在注册表登记映射（不生成 Descriptor、不进描述面），
     * 调用时在 PolicyWrapper 执行链最前解析回代表元。
     */
    for (const alias of definition.aliases ?? []) {
      registry.registerAlias(alias, definition.identifier);
    }
  }
  /**
   * META-TOOL-01（2026-12-13）：元工具格装配。
   *
   * 内置工具登记为 kernel 核节点，临时工具登记为 composite 节点；
   * derived/extended 与基础工具之间是 specializes 偏序边（meet/join 的抽象层级），
   * workflow/fanin/branch 与步骤/目标工具之间是 composes 依赖边（按组校验
   * 权限不放大，不参与抽象层级）。格是派生状态：启动时按登记行为重建，
   * 落盘 edges.json 仅供审计与跨进程观察。
   */
  const toolLattice = new ToolLattice({
    capabilityIdsOf: (toolName) => permissionCatalog.getToolCapabilityIds(toolName),
    inputParameterNamesOf: (toolName) => {
      const schema = registry.getDescriptor(toolName)?.inputSchema as
        | { properties?: Record<string, unknown> }
        | undefined;
      return Object.keys(schema?.properties ?? {});
    },
    fixedParameterNamesOf: (toolName) => {
      const definition = temporaryToolExecutionSet.get(toolName);
      return definition !== undefined &&
        (definition.kind === "derived" || definition.kind === "extended")
        ? Object.keys(definition.fixedArguments)
        : [];
    },
  });
  for (const toolName of registry.listRegisteredNames()) {
    toolLattice.addNode(
      toolName,
      temporaryToolExecutionSet.get(toolName) !== undefined ? "composite" : "kernel",
    );
  }
  const toolLatticeNowIso = new Date().toISOString();
  for (const definition of temporaryToolExecutionSet.listExecutable()) {
    if (definition.kind === "derived" || definition.kind === "extended") {
      toolLattice.addEdge({
        childIdentifier: definition.identifier,
        parentIdentifier: definition.baseToolName,
        kind: "specializes",
        declaredBy: definition.sourceSkillIdentifier ?? "runtime",
        reason: `${definition.kind} 组合：${definition.identifier} 是 ${definition.baseToolName} 的特化（固定参数/规则收编）`,
        declaredAtIso: toolLatticeNowIso,
      });
      continue;
    }
    // fallback 不入格（register 已分离存储，此处防御性收窄类型）
    if (definition.kind === "fallback") continue;
    const compositionParents =
      definition.kind === "workflow" || definition.kind === "fanin"
        ? [...new Set(definition.steps.map((step) => step.toolName))]
        : [
            ...new Set([
              ...Object.values(definition.branches),
              ...(definition.defaultToolName === undefined ? [] : [definition.defaultToolName]),
            ]),
          ];
    toolLattice.addComposition({
      childIdentifier: definition.identifier,
      parentIdentifiers: compositionParents,
      declaredBy: definition.sourceSkillIdentifier ?? "runtime",
      reason: `${definition.kind} 组合：${definition.identifier} 依赖被组合工具的能力并集`,
      declaredAtIso: toolLatticeNowIso,
    });
  }
  /**
   * META-TOOL-01（分期二期）：画笔部件/预设笔触入格。
   * 部件是 kernel 核节点（元工具层的"不可再分元素"），预设笔触是 composite
   * 节点，通过 composes 边声明其部件并集 —— skill 组合笔触时可直接查询
   * 格关系确认覆盖范围，缺部件时才走外部完全定义笔触兜底。
   * 部件/预设不是可调用工具，无权限能力映射（空集天然通过并集校验）。
   */
  if (isPaintComposeEnabled) {
    for (const part of PAINT_STROKE_PARTS) {
      toolLattice.addNode(`paint-part:${part.partIdentifier}`, "kernel");
    }
    for (const preset of PAINT_PRESET_STROKES) {
      const presetNodeIdentifier = `paint-stroke:${preset.styleIdentifier}`;
      toolLattice.addNode(presetNodeIdentifier, "composite");
      toolLattice.addComposition({
        childIdentifier: presetNodeIdentifier,
        parentIdentifiers: [
          preset.composition.kernel,
          ...(preset.composition.body === undefined ? [] : [preset.composition.body]),
          ...(preset.composition.capIn === undefined ? [] : [preset.composition.capIn]),
          ...(preset.composition.capOut === undefined ? [] : [preset.composition.capOut]),
          ...(preset.composition.textures ?? []),
        ].map((partIdentifier) => `paint-part:${partIdentifier}`),
        declaredBy: "paint-composer",
        reason: `预设笔触 ${preset.displayName}（${preset.styleIdentifier}）由声明部件组合`,
        declaredAtIso: toolLatticeNowIso,
      });
    }
  }
  await runOrDeferStartupStep(async () => { await saveToolLatticeEdges(stateDirectory, toolLattice.listEdges()); });
  /**
   * META-TOOL-01（分期五期）探针二：微调频率趋势扫描。
   * 每个有微调记录的临时工具算一次 trend，"rising" ⇒ 落诊断事件
   * （工具正在被越来越频繁地微调 ⇒ 可能已不再贴合环境，提示人工复核
   * 是加大活缝、升级工具还是走降级通道）。观测失败不阻塞启动。
   */
  if (options.isDiagnosticCollectionEnabled === true) {
    const tuningRecordStore = new TuningRecordStore({ stateDirectory });
    for (const definition of temporaryToolExecutionSet.listExecutable()) {
      try {
        const trend = await tuningRecordStore.frequencyTrend(definition.identifier);
        if (trend !== "rising") continue;
        await new DiagnosticEventStore({ baseDirectory: options.stateDirectory }).append({
          observeEventVersion: 1,
          eventType: "diagnostic",
          recordedAtIso: new Date().toISOString(),
          sourceAgentInstanceId: "tool-lattice-probe",
          missionIdentifier: null,
          taskIdentifier: null,
          requestIdentifier: `temp-tool-tuning-rising:${definition.identifier}`,
          requestRevision: 1,
          origin: { kind: "system" },
          errorCode: "temp-tool-tuning-rising",
          stage: "config",
          severity: "warning",
          component: "temporary-tools",
          messageText:
            `临时工具 ${definition.identifier} 的微调频率呈上升趋势：` +
            "工具可能正与环境失配，建议复核活缝范围、升级工具或走降级通道",
          recoveryState: "unknown",
          classification: "deterministic-fact",
          chain: { rootErrorCode: "temp-tool-tuning-rising", wrapperErrorCodes: [] },
        });
      } catch {
        // 观测失败不得阻塞启动
      }
    }
  }
  /**
   * TOOL-INDEX-01：工具索引在格装配之后构建（格坐标来自 ToolLattice，
   * 别名来自注册表；降级隐藏工具不进索引，与描述面一致）。
   */
  const toolIndex = new ToolIndex({ registry, lattice: toolLattice });
  const toolIndexHandlers = createToolIndexHandlers(toolIndex);
  // AUTH-SCOPE-03：范围判定只使用显式登记的工程根，不再隐式读取 cwd。
  const registeredProjectRoots: RegisteredProjectRoot[] = [
    {
      projectIdentifier: options.projectIdentifier ?? "workspace",
      rootPath: options.workspaceRootPath ?? process.cwd(),
    },
  ];
  const workspaceBoundary = new WorkspaceBoundary(
    registeredProjectRoots[0]?.rootPath ?? process.cwd(),
  );
  const temporaryDirectoryPath = path.join(stateDirectory, "temp");
  /**
   * PAINT-01：图像合成工具的共享处理器（主 Agent 端口与任务执行端口共用同一实例）。
   * 画布/笔触中间态写软件自有状态目录；产物排他新建到工作区。
   * 实验关闭时工具不注册，此处理器不可达。
   */
  const paintComposeToolHandler = async (argumentsJson: string, callId: string) => {
    const paintContext: PaintComposeToolContext = {
      workspaceBoundary,
      stateDirectory,
    };
    const result = await executePaintCompose(argumentsJson, paintContext);
    return {
      kind: "success" as const,
      callId,
      outputText: result.outputText,
      isSideEffectFree: result.isSideEffectFree,
      ...(result.producedArtifacts === undefined
        ? {}
        : { producedArtifacts: result.producedArtifacts }),
    };
  };

  /**
   * WEB-SEARCH-01：webSearch 共享处理器。设置每次调用重读（保存即生效）；
   * API Key 由宿主注入的解析端口给出，核心不接触凭据库。
   */
  const webSearchToolHandler = async (argumentsJson: string, callId: string) => {
    const result = await executeWebSearch(argumentsJson, {
      readSettings: () => webSearchSettingsStore.read(),
      resolveApiKey: async () =>
        options.webSearchApiKeyResolver === undefined
          ? null
          : await options.webSearchApiKeyResolver(),
    });
    return {
      kind: "success" as const,
      callId,
      outputText: result.outputText,
      isSideEffectFree: result.isSideEffectFree,
    };
  };

  let supervisor: FeedbackProcessSupervisor | null = null;
  let feedbackClient: ForkFeedbackClient | null = null;
  if (options.useFeedbackProcess) {
    supervisor = new FeedbackProcessSupervisor({
      baseDirectory: stateDirectory,
      modulePath: options.feedbackProcessModulePath ?? undefined,
    });
    await runOrDeferStartupStep(async () => {
      const currentSupervisor = supervisor;
      if (currentSupervisor !== null) feedbackClient = await currentSupervisor.start();
    });
  }

  // T06A：自动备份库与删除授权控制器
  /**
   * COORD-01-02：**本地协调器**装配点。
   *
   * 反馈 journal 与反馈子进程共用 `stateDirectory`（子进程以 baseDirectory 初始化），
   * 因此本地协调器读的是同一个 journal；分区键 = 项目 ID + 责任调度 Agent 个体 ID。
   */
  /**
   * COMM-01（2026-11-15 用户裁决第 1 条）：**项目内回复必须沿原路径返回**。
   *
   * 守卫在这里注入：邮箱是项目内唯一写入点，放在这里就不会有"新入口忘记校验"的缝。
   * `resolveTask` 用任务链存储（按 mission 读，再按 task id 定位）；
   * `publishedByRecipientId` 缺失 ⇒ 回退判定成立 ⇒ 回复被拒绝（不按默认对象推断）。
   */
  const coordinationMailboxJournal = new MailboxJournal(stateDirectory, {
    replyRoutingGuard: createInProjectReplyRoutingGuard({
      resolveTask: async ({ missionIdentifier, taskIdentifier }) => {
        const taskChain = await taskStore.readTaskChain(missionIdentifier);
        const task = taskChain?.tasks.find((candidate) => candidate.id === taskIdentifier);
        return task === undefined ? null : task;
      },
      defaultSchedulerRecipientIdentifierForMission: (missionIdentifier) =>
        `scheduler:${missionIdentifier}`,
    }),
    /**
     * COMM-01（2026-11-16 用户裁决第 2 条）：**重放去重持久化端口**。
     *
     * 与 `idempotencyKey` 幂等分工不同：这条按 `messageId` 静默去重并累加出现次数，跨重启有效。
     */
    replayDedupeStore: new CommDeliveredMessageStore({ baseDirectory: stateDirectory }),
  });
  const coordinationLeaseStore = new CoordinationPartitionLeaseStore({
    stateDirectory: path.join(stateDirectory, "coordination", "leases"),
    nowUnixMilliseconds: () => Date.now(),
  });
  const coordinationStateStore = new CoordinationStateTransactionStore({
    stateDirectory: path.join(stateDirectory, "coordination", "state"),
    leaseStore: coordinationLeaseStore,
    nowUnixMilliseconds: () => Date.now(),
  });
  const coordinationRetryStore = new CoordinationRetryStore({
    stateDirectory: path.join(stateDirectory, "coordination", "retry"),
    nowUnixMilliseconds: () => Date.now(),
  });
  const coordinationMessageConsumer = new CoordinationMessageConsumer({
    journal: coordinationMailboxJournal,
    leaseStore: coordinationLeaseStore,
    stateStore: coordinationStateStore,
    retryStore: coordinationRetryStore,
    /**
     * WIRING-04-01：**意图先于权威状态**。
     *
     * 生产路径必须提供该端口；`conflict`（同键异内容）⇒ 该消息记 blocked 且不应用。
     */
    businessIntentPort: {
      recordIntent: async (intentInput) => {
        if (intentInput.missionIdentifier === null) {
          /**
           * mission 未知时**不能绑定意图，也不能猜 mission**。
           *
           * 这里沿用旧行为（不写意图、继续应用），并在文档里记为已知限制：
           * 待消息生产方补齐 mission 后，此分支应改为 blocked。
           */
          return { outcome: "reused" as const };
        }
        return await coordinationTaskApplicationLedger.recordIntent({
          messageIdentifier: intentInput.messageIdentifier,
          missionIdentifier: intentInput.missionIdentifier,
          taskIdentifier: intentInput.taskIdentifier,
          contentFingerprint: intentInput.contentFingerprint,
          executionAttemptIdentifier: intentInput.executionAttemptIdentifier,
        });
      },
    },
    /** COORD-01-03 §3：只有**显式要求产物证明**的消息才进门禁，默认行为不变。 */
    artifactGate: {
      isArtifactProofRequired: (message) =>
        (message.payload as { requiresArtifactProof?: boolean }).requiresArtifactProof === true,
      resolveCurrentRevision: async (artifactIdentifier) =>
        await (options.resolveArtifactRevision?.(artifactIdentifier) ?? Promise.resolve(null)),
    },
    nowUnixMilliseconds: () => Date.now(),
  });
  const coordinationControlBypass = new ControlBypassController();
  const coordinationContextAdmission = new ContextAdmissionController({
    stateDirectory: path.join(stateDirectory, "coordination", "context-admission"),
    nowUnixMilliseconds: () => Date.now(),
  });
  /** COORD-01-03 §5：把已入库消息送进上下文准入；注入成功同时写 contextDeliveryState。 */
  const admitCoordinationContext = async (input: {
    recipientId: string;
    messageId: string;
  }): Promise<{
    outcome: "admitted" | "archive-only" | "duplicate-admission-ignored" | "message-not-found";
    isAdmitted: boolean;
    /** 准入阶段恒为 false：真实投递要等某次模型请求确实携带该消息正文（见审查报告 P1 修正）。 */
    isDelivered: false;
    isResumeRequested: false;
  }> => {
    const document = await coordinationMailboxJournal.loadDocument(input.recipientId);
    const message = document?.messages.find((candidate) => candidate.messageId === input.messageId);
    if (message === undefined) {
      return {
        outcome: "message-not-found",
        isAdmitted: false,
        isDelivered: false,
        isResumeRequested: false,
      };
    }
    const admissionClass = classifyContextAdmission({
      payload: message.payload as {
        kind?: string;
        unresolvedQuestions?: readonly string[];
        requiresModelDecision?: boolean;
      },
    });
    const admission = await coordinationContextAdmission.admit({
      partitionKey: coordinationPartitionKey,
      recipientIdentifier: input.recipientId,
      messageIdentifier: input.messageId,
      admissionClass,
    });
    if (admission.isAdmitted) {
      /**
       * 审查报告 P1：**准入只记 `pending`**。
       * `delivered` 必须由"某次真实模型请求携带该正文"之后确认；
       * 只写消息 ID/接收者/时间不能算投递。
       */
      await coordinationMailboxJournal.setContextDeliveryState({
        recipientId: input.recipientId,
        messageId: input.messageId,
        contextDeliveryState: "pending",
      });
    }
    return admission;
  };
  const coordinationSubmissionIdentityStore = new CoordinationSubmissionIdentityStore({
    stateDirectory: path.join(stateDirectory, "coordination", "identity"),
    nowUnixMilliseconds: () => Date.now(),
  });
  const coordinationWakeCoordinator = new CoordinationWakeCoordinator({
    stateStore: coordinationStateStore,
  });
  const coordinationPartitionKey = buildCoordinationPartitionKey({
    projectIdentifier: options.projectIdentifier ?? "workspace",
    schedulerAgentInstanceIdentifier: options.mainAgentInstanceId ?? "main-agent",
  });

  const backupVault = new BackupVault({ baseDirectory: stateDirectory });
  await runOrDeferStartupStep(async () => { await backupVault.initialize(); });
  const backupDeletionAuditLog = new BackupDeletionAuditLog(stateDirectory);
  // LINUX-PORT-01：按实际文件系统能力决定大小写比较语义，不按平台猜测（一次探测，多处复用）
  const fileSystemCaseSensitivity = await detectFileSystemCaseSensitivity(stateDirectory);
  // AR-01：受保护存储策略（普通工具不得访问保管库与审计存储）
  const protectedStoragePolicy = new ProtectedStoragePolicy({
    stateDirectoryPath: stateDirectory,
    fileSystemCaseSensitivity,
  });
  // T06B / ADR-0014：本地只读工具策略引擎（searchProjectText / gitReadonlyView 执行前校验；
  // 同时作为 Ponder 只读白名单判定器注入权限裁决，避免"工具已注册却永远失败"）。
  const localToolPolicyEngine = new LocalToolPolicyEngine({
    workspaceBoundary,
    protectedStoragePolicy,
  });
  // T06D / ADR-0016：证据包构建器（无外部依赖；未装配会让 build-evidence-bundle 恒失败）
  const evidenceBundleBuilder = new EvidenceBundleBuilder();
  const permissionDecider = new PermissionDecider(
    modeMachine,
    sessionManager,
    async (decisionInput) => {
      try {
        await localToolPolicyEngine.assertPonderToolExecutionAllowed(decisionInput);
        return true;
      } catch {
        return false;
      }
    },
  );
  // T06C / ADR-0018：敏感内容禁读策略（生产装配必须注入，否则读取守卫放行）
  const sensitiveContentAccessPolicy = new SensitiveContentAccessPolicy({
    fileSystemCaseSensitivity,
  });
  /** P0-2：file-views 派生缓存内容 DLP（不可逆脱敏 + 扫描未完成/路径敏感 fail-closed）。 */
  const fileViewContentRedactor: FileViewContentRedactor = {
    redactFragment: redactFileViewFragment,
    scanSource: async ({ realPath, sourceText }) => {
      try {
        const evaluation = await sensitiveContentAccessPolicy.evaluateSensitiveRead({
          canonicalPath: realPath,
          content: sourceText,
        });
        if (evaluation.kind === "clean" || evaluation.kind === "content") {
          return { status: "ok" as const };
        }
        if (evaluation.kind === "path") {
          return { status: "error" as const };
        }
        return evaluation.kind === "scan-incomplete"
          ? { status: "incomplete" as const }
          : { status: "error" as const };
      } catch {
        return { status: "error" as const };
      }
    },
  };
  const reportFileViewCacheDiagnostic = (message: string): void => {
    void new DiagnosticEventStore({ baseDirectory: stateDirectory })
      .append({
        observeEventVersion: 1,
        eventType: "diagnostic",
        recordedAtIso: new Date().toISOString(),
        sourceAgentInstanceId: "file-view-service",
        missionIdentifier: null,
        taskIdentifier: null,
        requestIdentifier: "file-view-cache-purge",
        requestRevision: 1,
        origin: { kind: "system" },
        errorCode: "file-view-cache-purge-failed",
        stage: "tool",
        severity: "warning",
        component: "file-view-service",
        messageText: message,
        recoveryState: "unknown",
        classification: "deterministic-fact",
        chain: { rootErrorCode: "file-view-cache-purge-failed", wrapperErrorCodes: [] },
      })
      .catch(() => undefined);
  };
  /**
   * SENSITIVE-VIEW-01（2026-12-09，用户决策）：**读取打码保险库**。
   * 读取类工具命中敏感内容时改为占位符返回；原文只在本进程内存保险库里，
   * 用户聚焦时经 issueFocusToken/revealWithFocusToken 揭示（不落盘、不进日志）。
   */
  const sensitivePlaceholderVault = new SensitivePlaceholderVault({
    sessionIdentifier: `runtime-${randomUUID()}`,
  });
  // T07B / ADR-0017：重复读取时间锁账本（生产装配必须注入，否则不登记也不抑制）
  const readSuppressionLedger = new ReadSuppressionLedger({
    fileSystemCaseSensitivity,
  });
  // S5：交互式授权通道（警告→暂停→等待用户决定）；非 TTY 环境 fail-closed
  const backupDeletionControlPort = options.backupDeletionControlPort ?? null;
  const backupDeletionController = new BackupDeletionAuthorizationController({
    mode: () => modeMachine.getCurrentMode(),
    controlPort: backupDeletionControlPort,
    auditLog: backupDeletionAuditLog,
    readCurrentVaultRevision: () => backupVault.getManifestRevision(),
  });
  // T05A：Agent 工作存档
  // T07D-R2-03：结果条目落盘即时入内存索引，避免终态先于存档可见的竞态。
  const inMemoryResultSummariesByMission = new Map<
    string,
    Array<{ taskId: string | null; entryType: string; summary: string }>
  >();
  const workArchiveStore = new AgentWorkArchiveStore({
    baseDirectory: stateDirectory,
    onEntryAppended: ({ missionId, entry }) => {
      if (entry.entryType !== "result" || entry.summary.length === 0) {
        return;
      }
      const existing = inMemoryResultSummariesByMission.get(missionId) ?? [];
      existing.push({
        taskId: entry.taskId,
        entryType: entry.entryType,
        summary: entry.summary,
      });
      inMemoryResultSummariesByMission.set(missionId, existing);
    },
  });

  // B6R-02：T06E 安装门禁（分类器/设置/询问/逐次授权 + 交互端口）
  const installationClassifier = new InstallationOperationClassifier();
  const installationSettingsStore = new AssistInstallationSettingsStore({
    baseDirectory: stateDirectory,
  });
  const installationInquiryController = new ExistingResourceInquiryController(null);
  const installationAuthorizationController =
    new AssistInstallationAuthorizationController({
      settingsStore: installationSettingsStore,
    });
  const installationUserPort = options.installationUserPort ?? null;
  const installationGateGuard = new InstallationGateGuard({
    classifier: installationClassifier,
    inquiryController: installationInquiryController,
    authorizationController: installationAuthorizationController,
    userPort: installationUserPort,
    authenticatedUserId,
    getCurrentMode: () => modeMachine.getCurrentMode(),
  });

  // AUTH-SCOPE-03：工具执行前的范围授权门禁（显式登记根 + 裁决矩阵 + 单次授权/重放保护）。
  const scopeSuperiorApprovalPort: ScopeGateSuperiorApprovalPort =
    options.scopeSuperiorApprovalPort ?? {
      approve: async ({ scopeClass }) => ({
        // 本地控制面作为"有权上级"：只自动批准项目内（S1）操作，其余必须人工。
        isApproved: scopeClass === "S1-project-internal",
        approvedByAgentInstanceId:
          scopeClass === "S1-project-internal" ? "local-superior" : null,
      }),
    };
  const scopeAuthorizationGate = new ScopeAuthorizationGate({
    getMode: () => modeMachine.getCurrentMode(),
    getRegisteredProjectRoots: () =>
      registeredProjectRoots.map((root) => ({ ...root })),
    getConfiguredDecision: () =>
      modeMachine.getCurrentMode() === "devolve" ? "allow" : "ask",
    isInstallationEnabled: () =>
      installationAuthorizationController.isInstallationEnabled(),
    getAuthorizationRevision: () => 1,
    superiorApprovalPort: scopeSuperiorApprovalPort,
  });

  // B6R-03：可配置权限引擎（执行前按当前 profile 快照裁决）
  /**
   * EXEC-01-04（2026-11-09）/ V23-1：受控进程执行的生产装配。
   *
   * - 环境登记表由宿主显式装配：默认登记受控 `node` 环境（`enableDefaultNodeEnvironment !== false` 时），
   *   登记动作只发生在宿主装配层，Agent 模型仍无注册工具（「不得临时创建」语义保留）；
   *   模型自提环境仍须走 L2 proposeEnvironment → 用户批准 → 物化登记。
   * - 隔离后端显式传 `null`：**不**降级到宿主进程执行；
   * - 执行记录落盘（可跨重启对账），毒化幂等键同样持久化。
   */
  const executionEnvironmentRegistry = new ExecutionEnvironmentRegistry();
  if (options.enableDefaultNodeEnvironment !== false) {
    executionEnvironmentRegistry.register(createDefaultNodeEnvironmentRegistration());
  }
  /**
   * EXEC-01-04 / 用户裁决（2026-11-09）：后端可由装配注入（测试与将来的真实沙箱共用）。
   *
   * 缺省仍是 `null` —— **不降级到宿主执行**；注入只改变"用什么隔离"，
   * 不改变"没有隔离就拒绝执行"的语义。
   */
  const sandboxExecutionBackend =
    options.sandboxExecutionBackend ??
    (options.isSandboxBackendAutoDetected === true
      ? createPlatformSandboxExecutionBackend({
          applicationRootPath: options.sandboxApplicationRootPath ?? process.cwd(),
          ...(options.sandboxHelperExecutablePathOverride === undefined
            ? {}
            : { helperExecutablePathOverride: options.sandboxHelperExecutablePathOverride }),
          ...(options.isSandboxWeakIsolationEnabled === true
            ? { isWeakIsolationAllowed: true }
            : {}),
          ...(options.isSandboxWeakIsolationForced === true
            ? { isWeakIsolationForced: true }
            : {}),
        })
      : null);
  const processExecutionController = new ProcessExecutionController({
    environmentRegistry: executionEnvironmentRegistry,
    store: new FileSystemProcessExecutionStore({ stateDirectory }),
    materializeApprovedEnvironment: createApprovedEnvironmentMaterializer({
      stateDirectory,
      registry: executionEnvironmentRegistry,
    }),
    validateCommandArguments: validateNodeEnvironmentArguments,
    sandboxBackend: sandboxExecutionBackend,
    /** EXEC-01-02：把"是否已尝试探测"传下去，区分"未装配"与"探测未命中"。 */
    isSandboxBackendDetectionAttempted: options.isSandboxBackendAutoDetected === true,
  });
  const permissionProfileStore = new PermissionProfileStore({
    baseDirectory: stateDirectory,
    catalog: permissionCatalog,
  });
  const parameterAuthorizationSettingsStore = new ParameterAuthorizationSettingsStore({
    stateDirectory,
    knownToolNamesProvider: async () => new Set(registry.listRegisteredNames()),
  });
  const configurablePermissionPolicyEngine = new ConfigurablePermissionPolicyEngine({
    catalog: permissionCatalog,
    profileStore: permissionProfileStore,
    /**
     * AUTH-CORE-01 第 5 项（2026-11-22）：**正常装配读取同一套持久化规则**。
     *
     * 每次执行前重新读取设置：规则保存后下一次调用即生效（不需要重启），
     * 批准绑定当时的 configurationRevision；设置不可读 ⇒ 返回 null（回退基线）。
     */
    parameterAuthorizationProvider: async () => {
      const settingsDocument = await parameterAuthorizationSettingsStore.readSettings();
      return {
        settings: settingsDocument.settings,
        rules: settingsDocument.rules,
        configurationRevision: settingsDocument.configurationRevision ?? 0,
      };
    },
  });
  /** 当前权限组引用（可信运行时按模式提供；自定义组由认证设置控制面切换）。 */
  const currentPermissionProfileReference: PermissionProfileReference =
    options.mode === "ponder"
      ? { kind: "builtin", profileId: "ponder" }
      : options.mode === "assist"
        ? { kind: "builtin", profileId: "assist" }
        : { kind: "builtin", profileId: "devolve" };
  // B6R-04b：认证设置控制面（当前权限组选择持久化）
  const currentPermissionSelectionStore = new CurrentPermissionSelectionStore({
    baseDirectory: stateDirectory,
  });
  // B6R-06：主 Agent 永久只读投影 + 会话提升控制面 + 关闭协调器
  const mainAgentReadonlyProjection = new MainAgentReadonlyToolProjection();
  const agentProfileRegistry = new AgentProfileRegistry({ stateDirectory });
  /**
   * ALIGN-01-03（2026-10-28）：主 Agent 工具面的**单一权威**是只读投影。
   *
   * ponder 白名单是它的一部分；若两处漂移（有人在 ponder 名单里加了非只读工具），
   * 装配期直接失败，而不是等模型真的调到写工具才发现。
   */
  const ponderToolNamesOutsideProjection = PONDER_READONLY_TOOL_NAMES.filter(
    (toolName) => !mainAgentReadonlyProjection.isMainAgentToolAllowed(toolName),
  );
  if (ponderToolNamesOutsideProjection.length > 0) {
    throw new DomainError(
      "invalid-task-chain",
      `主 Agent 只读投影缺少 ponder 白名单条目（装配拒绝启动）: ${ponderToolNamesOutsideProjection.join(", ")}`,
    );
  }
  const sessionElevationStore = new SessionPermissionElevationStore({
    baseDirectory: stateDirectory,
  });
  const sessionElevationController = new SessionPermissionElevationController(
    sessionElevationStore,
  );
  const sessionElevationResolver = new EffectiveSecondaryPermissionResolver();
  const sessionExporter = new CurrentPermissionConfigurationExporter();
  const sessionShutdownCoordinator = new SessionShutdownCoordinator({
    elevationStore: sessionElevationStore,
    backupPort: backupVault,
  });
  // B6R-09：Agent 注册目录（报告来源认证）+ 主 Agent 报告索引 + 提案控制面
  const registeredAgentDirectory = new RegisteredAgentDirectory();
  const reportArchiveIngestor = new MainAgentReportArchiveIngestor({
    baseDirectory: stateDirectory,
    sourceAuthenticationPort: {
      verifySource: (input) =>
        Promise.resolve(registeredAgentDirectory.verifyReportSource(input)),
    },
  });
  // 任务序列管理面（发布/插入/状态流转）：装配一次，供提案控制面与只读查询复用。
  const sequenceStoreModule = await import(
    "../orchestration/agent-task-sequence-store.js"
  );
  const sequenceControllerModule = await import(
    "../orchestration/task-sequence-controllers.js"
  );
  const agentTaskSequenceStore = new sequenceStoreModule.AgentTaskSequenceStore({
    baseDirectory: stateDirectory,
  });
  /**
   * ALIGN-01-03：派生关系表（owner → creator）。
   * 只由 `registerAgentIdentity(createdByAgentInstanceId)` 写入，模型无法声明。
   * 同时持久化到 AgentCreationRegistry，启动时预加载 —— 重启后仍能管理派生序列。
   */
  const agentCreationCreators = new Map<string, string>();
  const agentCreationRegistry = new AgentCreationRegistry({
    stateDirectory,
  });
  for (const creationRecord of await agentCreationRegistry.listAllRecords()) {
    if (
      creationRecord.createdByAgentInstanceId !== null &&
      creationRecord.createdByAgentInstanceId !== ""
    ) {
      agentCreationCreators.set(
        creationRecord.agentInstanceId,
        creationRecord.createdByAgentInstanceId,
      );
    }
  }
  const sequenceManageController =
    new sequenceControllerModule.TaskSequenceManageController(agentTaskSequenceStore, {
      resolveCreatorOf: (ownerAgentInstanceId) =>
        agentCreationCreators.get(ownerAgentInstanceId) ?? null,
    });
  /**
   * 接线缺口第 ① 项（2026-10-28）：状态控制面与管里面**共享同一个 store 实例**，
   * 使"两套记账对照"读到同一份序列文件。
   */
  const sequenceStatusController =
    new sequenceControllerModule.TaskSequenceStatusController(agentTaskSequenceStore);
  /**
   * 2026-11-21（用户裁决 A）：协作收件箱的**只读读取端口**。
   *
   * 与 `taskSequenceStatus` 共用同一读取出口：读取不改变消息状态，也不代替投递；
   * 授权复核用只读判定（不改状态）。
   */
  const collaborationInboxReadPort = createCollaborationInboxReadPort({
    inboxStore: new CollaborationInboxStore({ baseDirectory: stateDirectory }),
    authorizationStore: new CrossProjectAuthorizationStore({ baseDirectory: stateDirectory }),
  });
  const conversationTaskInsertionController = new ConversationTaskInsertionController({
    manageController: sequenceManageController,
    authenticatedUserId,
  });
  // B6R-09：次级持续调度循环（生产装配）
  const dispatchRegistry = new UnboundedAgentInstanceRegistry({
    maxConcurrentSlots: 4,
    maxQueueLength: 32,
    /**
     * ALIGN-02-05（2026-10-28）：**不再注入 `() => 0`**。
     * 缺省占用取注册表真实 `running` 实例数（恒 0 = 并发准入永远放行 = 没有资源约束）。
     */
  });
  const secondaryDispatchLoop = new SecondaryContinuousDispatchLoop({
    registry: dispatchRegistry,
    /**
     * ALIGN-02-05：**不再注册 `async () => false` 的桩**。
     * 真实派发端口由 mission 启动方按 mission 注册；未注册时 `runRound`
     * 明确返回 `dispatch-handler-missing`，不伪装成"派发被拒"。
     */
  });
  // B6R-09：三级生命周期控制器（阶段持久化 + 幂等收口；hooks 由编排层注入）
  const tertiaryLifecyclePhaseStore = new FileTertiaryLifecyclePhaseStore(stateDirectory);
  // B6R-09：个体记忆域 + 跨 Agent 附件控制器（Worker 运行时组件；生产装配）
  const agentIndividualMemoryStore = new AgentIndividualMemoryStore({
    baseDirectory: stateDirectory,
  });
  /**
   * ALIGN-03-07（2026-10-28）：**真实收口钩子**（此前是空 hooks ⇒ 每阶段静默记为 `none`）。
   *
   * 先读个体档案（`persisting-checkpoint`）→ 写只含选定附件的移交文件（`writing-handoff`）
   * → Git 资源如实报告（`handling-git-resources`）→ 进程内 Worker 无进程可杀。
   */
  const tertiaryLifecycleController = new TertiaryAgentLifecycleController(
    buildTertiaryLifecycleHooks({
      individualMemoryStore: agentIndividualMemoryStore,
      handoffDirectoryPath: path.join(stateDirectory, "agent-handoffs"),
      /**
       * ALIGN-03-07（2026-11-09）：把"该个体是否真的占了 Git 资源"接进来。
       *
       * 只读：从 `worker:<mission>:<task>` 形态取出 taskId 再查分配记录；
       * 形态不匹配 ⇒ 返回 null（不猜，报 `no-git-allocation`）。
       */
      readGitAllocation: async (agentInstanceId: string) => {
        const taskId = agentInstanceId.startsWith("worker:")
          ? agentInstanceId.split(":").at(-1)
          : undefined;
        if (taskId === undefined || taskId === "") return null;
        const allocation = await new GitWorktreeAllocator({ baseDirectory: stateDirectory })
          .readAllocation(taskId)
          .catch(() => null);
        return allocation === null ? null : { workerBranchName: allocation.workerBranchName };
      },
    }),
    { phaseStore: tertiaryLifecyclePhaseStore },
  );
  const crossAgentAttachmentController = new CrossAgentContextAttachmentController();
  const tertiaryRuntimeComponents = {
    individualMemoryStore: agentIndividualMemoryStore,
    attachmentController: crossAgentAttachmentController,
    lifecycleController: tertiaryLifecycleController,
  };
  // T08C-07：四层路由控制面装配（直投/摘要/侦察/任命裁决/四级；CLI/TUI/GUI 共用）
  const { SmallTaskEligibilityPolicy } = await import(
    "../orchestration/small-task-eligibility-policy.js"
  );
  const { DirectDispatchController } = await import(
    "../orchestration/direct-dispatch-controller.js"
  );
  const { SecondaryUserFacingSummaryController } = await import(
    "../orchestration/secondary-user-facing-summary-controller.js"
  );
  const { ProjectReconnaissanceDigestStore } = await import(
    "../orchestration/project-reconnaissance-digest-store.js"
  );
  const { ProjectReconnaissanceController } = await import(
    "../orchestration/project-reconnaissance-controller.js"
  );
  const { AgentAppointmentRegistry } = await import(
    "../orchestration/agent-appointment-registry.js"
  );
  const { AcceptanceVerdictGate } = await import(
    "../orchestration/acceptance-verdict-gate.js"
  );
  const { QuaternaryLifecycleController } = await import(
    "../orchestration/quaternary-lifecycle-controller.js"
  );
  const { QuaternaryGitBranchPolicy } = await import(
    "../orchestration/quaternary-boundary-guards.js"
  );
  const directDispatchController = new DirectDispatchController({
    authenticatedUserId,
    eligibilityPolicy: new SmallTaskEligibilityPolicy(),
    sequenceManageController,
    doesSecondaryAgentExist: (agentInstanceId) =>
      registeredAgentDirectory.verifyReportSource({
        reportingAgentInstanceId: agentInstanceId,
        missionId: "mission-cli",
        taskBundleId: "bundle-cli",
      }).valid,
  });
  const t08cSummaryController = new SecondaryUserFacingSummaryController({
    authenticatedMainAgentInstanceId: mainAgentInstanceId,
    reportIndexPort: {
      insertSummaryEntry: async () => undefined,
    },
    sourceAuthenticationPort: {
      isRegisteredSecondary: async (agentInstanceId) =>
        registeredAgentDirectory.verifyReportSource({
          reportingAgentInstanceId: agentInstanceId,
          missionId: "mission-cli",
          taskBundleId: "bundle-cli",
        }).valid,
    },
    detailQueryPort: {
      requestDetail: async () => ({ kind: "unknown", reason: "CLI 未连接具体次级" }),
    },
  });
  const reconnaissanceDigestStore = new ProjectReconnaissanceDigestStore({
    baseDirectory: stateDirectory,
  });
  const reconnaissanceController = new ProjectReconnaissanceController({
    digestStore: reconnaissanceDigestStore,
    // T06C/ADR-0018：复用真实敏感内容策略，避免侦察通道与读取通道出现两套判定
    sensitivePathMatchPort: {
      matchSensitivePathName: (filePath) =>
        sensitiveContentAccessPolicy.matchSensitivePathName(filePath),
    },
    sourceAuthenticationPort: {
      // 按侦察摘要的扫描范围（mission）校验来源，不再写死 CLI 会话作用域。
      isRegisteredReconnaissance: async (input) =>
        registeredAgentDirectory.verifyReconnaissanceSource({
          reportingAgentInstanceId: input.agentInstanceId,
          missionId: input.scanningScope,
        }),
    },
  });
  const appointmentRegistry = new AgentAppointmentRegistry();
  const acceptanceVerdictGate = new AcceptanceVerdictGate({
    appointmentRegistry,
  });
  const quaternaryLifecycleController = new QuaternaryLifecycleController({
    isTertiaryAgentActive: () => true,
  });
  const quaternaryGitBranchPolicy = new QuaternaryGitBranchPolicy();
  // 独立工作助手纵向闭环运行器（场景 A 只读分析 / 场景 B 小型代码任务）
  const standaloneWorkflowRunner = new StandaloneWorkflowRunner({
    directDispatchController,
    appointmentRegistry,
    acceptanceVerdictGate,
    summaryController: t08cSummaryController,
    reconnaissanceController,
    reconnaissanceDigestStore,
  });
  const t08cRoutingFacade = {
    directDispatchController,
    secondarySummaryController: t08cSummaryController,
    reconnaissanceController,
    appointmentRegistry,
    acceptanceVerdictGate,
    quaternaryLifecycleController,
    quaternaryGitBranchPolicy,
  };

  const globalDecisionStore = new GlobalDecisionStore({
    baseDirectory: stateDirectory,
  });
  const contextGraphStore = new LocalContextGraphStore({
    baseDirectory: stateDirectory,
  });
  const globalContextBudgetStore = new GlobalContextBudgetStore({
    baseDirectory: stateDirectory,
  });
  const scopedSettingsStore = new ScopedSettingsStore({
    baseDirectory: stateDirectory,
  });
  await scopedSettingsStore.read();
  /** GUI-04-01：权限放宽预览/确认（复用 profile 逐项决定与服务端主体）。 */
  const scopedPermissionChangeService = new ScopedPermissionChangeService({
    profileStore: permissionProfileStore,
    scopedStore: scopedSettingsStore,
  });
  const getAuthenticatedUserId = (): string | null => {
    const id = options.authenticatedUserId?.trim();
    return id === undefined || id === "" ? null : id;
  };
  const previewScopedPermissionChange = async (input: {
    readonly scope: "project" | "session";
    readonly identifier: string;
    readonly permissionProfileId: string;
    readonly expectedRevision: number;
  }) => {
    const subject = getAuthenticatedUserId();
    if (subject === null) {
      throw new DomainError(
        "task-sequence-permission-denied",
        "权限放宽预览需要已认证主体。",
      );
    }
    const currentProfileReference =
      await resolveCurrentScopedProfileReference(input);
    return scopedPermissionChangeService.preview({
      ...input,
      currentProfileReference,
      subjectIdentifier: subject,
    });
  };
  const resolveCurrentScopedProfileReference = async (input: {
    readonly scope?: "project" | "session";
    readonly identifier?: string;
  }): Promise<PermissionProfileReference | null> => {
    if (input.scope !== undefined && input.identifier !== undefined) {
      const document = await scopedSettingsStore.read();
      const bucket =
        input.scope === "project" ? document.projects : document.sessions;
      const currentProfileId =
        bucket[input.identifier]?.permission?.permissionProfileId;
      if (typeof currentProfileId === "string" && currentProfileId !== "") {
        const builtinIds = new Set(["ponder", "assist", "devolve"]);
        return builtinIds.has(currentProfileId)
          ? {
              kind: "builtin",
              profileId: currentProfileId as "ponder" | "assist" | "devolve",
            }
          : { kind: "custom", profileId: currentProfileId };
      }
    }
    return controller.getCurrentPermissionProfileReference().catch(() => null);
  };
  const isScopedPermissionChangeWidening = async (input: {
    readonly permissionProfileId: string;
    readonly scope?: "project" | "session";
    readonly identifier?: string;
  }): Promise<boolean> => {
    const currentProfileReference =
      await resolveCurrentScopedProfileReference(input);
    return scopedPermissionChangeService.isWideningChange({
      permissionProfileId: input.permissionProfileId,
      currentProfileReference,
    });
  };
  const confirmScopedPermissionChange = async (input: {
    readonly previewIdentifier: string;
    readonly fingerprint: string;
    readonly expectedRevision: number;
  }) => {
    const subject = getAuthenticatedUserId();
    if (subject === null) {
      throw new DomainError(
        "task-sequence-permission-denied",
        "权限放宽确认需要已认证主体。",
      );
    }
    return scopedPermissionChangeService.confirm({
      ...input,
      subjectIdentifier: subject,
    });
  };
  const agentModelBindingStore = new AgentModelBindingStore({ baseDirectory: stateDirectory });
  const missionRuntimeRegistry = new MissionRuntimeRegistry();
  const artifactRecordStore = new ArtifactRecordStore({ baseDirectory: stateDirectory });
  const projectWorkWindowStore = new ProjectWorkWindowStore({ baseDirectory: stateDirectory });
  /** 清单第 ① 项收尾：两套记账差异历史（只读诊断；只记录不修复）。 */
  const taskLedgerDivergenceJournal = new TaskLedgerDivergenceJournal({
    baseDirectory: stateDirectory,
  });
  /**
   * R21（2026-10-29）：**mission↔序列 持久索引**。
   *
   * 只构造句柄并透传给控制器；写入发生在发布/回填路径，失败不阻断发布。
   * CLI 侧独立构造同一路径的存储来读取（见 `task-ledger status`）。
   */
  const missionSequenceBindingStore = new MissionSequenceBindingStore({
    baseDirectory: stateDirectory,
  });
  /** R24：推迟到下一组的插入队列（控制器入队；消费方在后续检查点）。 */
  const deferredInsertionQueueStore = new DeferredInsertionQueueStore({
    baseDirectory: stateDirectory,
  });
  /**
   * 目标模式 R2（2026-10-29）：**状态存储装配**。
   *
   * 只构造句柄，不启动、不读写、不改变任何派发行为；
   * 后续轮次（R3 解析器 / R4 恢复对账 / R5 激活校验）才接进流程。
   */
  /** R35：目标门禁判定记录（有界 200 条；只记录判定，不含正文）。 */
  const goalDispatchVerdictJournal = new GoalDispatchVerdictJournal({
    baseDirectory: stateDirectory,
  });
  const goalModeStateStore = new GoalModeStateStore({
    baseDirectory: stateDirectory,
  });
  /**
   * 计划 R7（2026-10-29）：**完成收据存储**。
   *
   * 只构造句柄；worker 成功分支提供收据时才落盘（R7），严格模式读取同一份（R8）。
   */
  const completionReceiptStore = new CompletionReceiptStore({
    baseDirectory: stateDirectory,
  });
  /**
   * 计划 R10（2026-10-29）：**完成裁决存储**。
   *
   * 只构造句柄；读取经 `completionVerdictReader`（本文件）。
   * 写入方尚未接（缺少 appointment 的 mission 字段，R11）。
   */
  const completionVerdictStore = new CompletionVerdictStore({
    baseDirectory: stateDirectory,
  });
  /**
   * GOAL-02 R3：门禁解析器的三个只读输入 + 启动时还原缓存。
   *
   * 全部为空（没有契约/绑定/状态）时 `hydrate()` 返回 0 条，解析器恒为 null，
   * **行为与接线前逐字一致**。
   */
  const goalContractStore = new GoalContractStore({ baseDirectory: stateDirectory });
  const goalMissionBindingStore = new GoalMissionBindingStore({
    baseDirectory: stateDirectory,
  });
  /** R73（K1）：目标提案存储（只落提案，确认后才生成契约）。 */
  const goalContractProposalStore = new GoalContractProposalStore({
    baseDirectory: stateDirectory,
  });
  /** R72（K2）：要求 ↔ 任务节点映射（独立于契约 revision）。 */
  const goalRequirementMappingStore = new GoalRequirementMappingStore({
    baseDirectory: stateDirectory,
  });
  const goalGateCache = new GoalGateCache({
    bindingStore: goalMissionBindingStore,
    contractStore: goalContractStore,
    stateStore: goalModeStateStore,
    /** R77（K11）：任务/调度级预算（可选）；与契约目标上限取更严。 */
    externalToolCallBudget:
      options.missionToolCallBudget === undefined
        ? null
        : {
            maximumToolCalls: options.missionToolCallBudget,
            source: "runtime.missionToolCallBudget",
          },
  });
  const goalGateHydration = await goalGateCache.hydrate();
  /**
   * GOAL-02 R5（2026-10-29）：**激活状态**（默认未激活）。
   *
   * 唯一的激活判定是 `resolveGoalModeActivation`（不再有 `GOAL_MODE_DEFAULT_ENABLED` 常量）。
   * 未激活 ⇒ 门禁解析器恒为 null ⇒ 目标模式完全不参与派发/恢复。
   */
  let isGoalModeActivated = false;
  let goalModeActivationReason = "目标模式未激活（默认关闭：需认证用户显式请求并显式开启）。";
  const activateGoalMode = (input: {
    readonly isExplicitUserRequest: boolean;
    readonly isAuthenticatedUser: boolean;
    readonly isExplicitlyEnabled: boolean;
    readonly requestedBy: "user" | "model" | "tertiary-agent";
  }): { readonly isActive: boolean; readonly reason: string } => {
    const activation = resolveGoalModeActivation(input);
    isGoalModeActivated = activation.isActive;
    goalModeActivationReason = activation.reason;
    return activation;
  };
  const getGoalModeActivation = (): {
    readonly isActive: boolean;
    readonly reason: string;
  } => ({ isActive: isGoalModeActivated, reason: goalModeActivationReason });
  /**
   * F 阶段 R30（2026-10-29）：**目标模式控制面最小入口**。
   *
   * 在此之前 R3–R5 的接线**没有任何写入方**：契约/绑定都不存在 ⇒ 解析器恒 null。
   * 这里提供三个宿主侧方法（**无 CLI/UI**）：
   * - `createGoalContract`：经 `saveActivated`，未激活 ⇒ 拒绝落盘；
   * - `bindMissionToGoal`：写入 mission→goal 映射（不改绑，需先 `unbindMissionFromGoal`）；
   * - 两者随后 `refreshGoalGateCache()`，让门禁解析器立即看到新数据。
   * 仍**默认不激活、不阻断**；强制模式仍由 `isGoalModeEnforcementEnabled` 控制（缺省关）。
   */
  const refreshGoalGateCache = async (): Promise<GoalGateHydrationResult> => {
    const hydrationResult = await goalGateCache.hydrate();
    return hydrationResult;
  };
  const createGoalContract = async (input: {
    readonly contract: GoalContract;
    readonly activation: Parameters<typeof resolveGoalModeActivation>[0];
  }): Promise<{ readonly isActive: boolean; readonly reason: string }> => {
    const activation = await goalContractStore.saveActivated(
      input.contract,
      input.activation,
    );
    /**
     * R33（2026-10-29）：**状态初始化**（缺口 1 的第一步）。
     *
     * 此前 `GoalModeStateStore` 没有任何写入方 ⇒ hydrate 恒 `state-missing`。
     * 这里在契约首次落盘后写一条初始状态（`gateSnapshot` 由新建门禁导出），
     * 使"契约 + 绑定 + 状态"三者齐备、`revision` 一致 ⇒ 缓存可还原。
     *
     * 已存在状态 ⇒ **不覆盖**（不重置已累计的组数/预算）。
     */
    const existingState = await goalModeStateStore
      .read(input.contract.goalIdentifier)
      .catch(() => null);
    if (existingState === null) {
      const initialGateSnapshot = new GoalDispatchGate(
        input.contract,
      ).createSnapshot();
      const initialState: PersistedGoalModeState = {
        schemaVersion: GOAL_MODE_STATE_SCHEMA_VERSION,
        documentRevision: 1,
        goalIdentifier: input.contract.goalIdentifier,
        contractRevision: input.contract.revision,
        ownerIdentifier: input.contract.ownerIdentifier,
        sourceRequestReference: input.contract.sourceRequestReference,
        requirementBases: [],
        lastPotentialValue: null,
        goalStartedAtIso: new Date().toISOString(),
        currentTaskGroupIdentifier: null,
        currentTaskGroupStartedAtIso: null,
        consumedToolCalls: 0,
        consumedCostUnits: 0,
        pauseReason: null,
        evidenceGaps: [],
        requiresReplanning: false,
        isExperimentClosed: false,
        closedAtIso: null,
        gateSnapshot: initialGateSnapshot,
        updatedAtIso: new Date().toISOString(),
      };
      await goalModeStateStore.write(initialState);
    }
    await refreshGoalGateCache();
    return activation;
  };
  /**
   * R34（2026-10-29）：**目标组开始/结束**的持久化实现。
   *
   * 只在 mission 已绑定目标、契约存在且 revision 一致时写入；
   * `finish` 只清空在途组标记（`gateSnapshot` 原样回写，**不推进 V**）。
   */
  const goalTaskGroupStatePort = {
    begin: async (input: {
      readonly missionIdentifier: string;
      readonly taskGroupIdentifier: string;
      readonly startedAtIso: string;
    }): Promise<void> => {
      const goalIdentifier = await goalMissionBindingStore
        .readGoalIdentifier(input.missionIdentifier)
        .catch(() => null);
      if (goalIdentifier === null) {
        return;
      }
      const [contract, state] = await Promise.all([
        goalContractStore.read(goalIdentifier).catch(() => null),
        goalModeStateStore.read(goalIdentifier).catch(() => null),
      ]);
      if (
        contract === null ||
        state === null ||
        state.contractRevision !== contract.revision
      ) {
        return;
      }
      await goalModeStateStore.beginTaskGroup({
        state,
        taskGroupIdentifier: input.taskGroupIdentifier,
        startedAtIso: input.startedAtIso,
      });
    },
    finish: async (input: {
      readonly missionIdentifier: string;
      readonly taskGroupIdentifier: string;
      readonly outcome: "completed" | "interrupted";
      readonly groupKind: "normal" | "investigation" | "rework";
      readonly finishedAtIso: string;
    }): Promise<void> => {
      const goalIdentifier = await goalMissionBindingStore
        .readGoalIdentifier(input.missionIdentifier)
        .catch(() => null);
      if (goalIdentifier === null) {
        return;
      }
      const [contract, state] = await Promise.all([
        goalContractStore.read(goalIdentifier).catch(() => null),
        goalModeStateStore.read(goalIdentifier).catch(() => null),
      ]);
      if (
        contract === null ||
        state === null ||
        state.contractRevision !== contract.revision ||
        state.currentTaskGroupIdentifier !== input.taskGroupIdentifier
      ) {
        return;
      }
      /**
       * R38（2026-10-29）：**本地 V 计算**（缺口 1 的第二步）。
       *
       * 依据 = mission 链真实状态 + accepted 独立裁决 + 完成收据里的真实工具计数：
       * - 全部要求满足 ⇒ `computeGoalPotential` 给出 V；
       * - 任一要求未映射/未完成/缺裁决 ⇒ 该项 `unverified`（V 不会因此被当作 0）；
       * - 计算失败或门禁不可用 ⇒ **只清在途标记**，不写伪 V、不推进组数。
       */
      let nextGateSnapshot = state.gateSnapshot;
      let nextRequirementBases = state.requirementBases;
      let nextPotentialValue = state.lastPotentialValue;
      let nextConsumedToolCalls = state.consumedToolCalls;
      try {
        const missionStatus = await missionManager.getMissionStatus(
          input.missionIdentifier,
        );
        const missionTasks = missionStatus.taskChain?.tasks ?? [];
        const missionTaskStatusByTaskIdentifier = new Map(
          missionTasks.map((task) => [task.id, task.status]),
        );
        const acceptedVerdictTaskIdentifiers = new Set<string>();
        /** R82：有"验证完成控制事件 + 至少一个产物"收据的任务（确定性判据证据）。 */
        const verifiedReceiptTaskIdentifiers = new Set<string>();
        let receiptToolCallTotal = 0;
        for (const task of missionTasks) {
          if (task.status !== "done") {
            continue;
          }
          const verdictRecord = await completionVerdictStore
            .read(input.missionIdentifier, task.id)
            .catch(() => null);
          if (verdictRecord !== null && verdictRecord.verdict === "accepted") {
            acceptedVerdictTaskIdentifiers.add(task.id);
          }
          const receipt = await completionReceiptStore
            .read(input.missionIdentifier, task.id)
            .catch(() => null);
          if (receipt !== null && Number.isFinite(receipt.toolCallCount)) {
            receiptToolCallTotal += Math.max(0, Math.trunc(receipt.toolCallCount));
          }
          /**
           * R103（2026-11-01）：**只读任务没有产物**也算确定性证据。
           *
           * 旧条件要求 `artifactPaths.length > 0`，导致"读取/核对"类任务永远 unverified
           * （多组正向实测：T-02 done 但 V 仍为 1）。收据里的完成控制事件已由本地校验，
           * 产物对账在结案门禁另做，不在这里重复要求。
           */
          if (
            receipt !== null &&
            receipt.hasVerifiedCompletionControlEvent === true
          ) {
            verifiedReceiptTaskIdentifiers.add(task.id);
          }
        }
        /** R72（K2）：动态映射优先；revision 变化后旧映射失效 ⇒ 回退契约静态字段。 */
        const requirementMappingDocument = await goalRequirementMappingStore
          .readForContractRevision(goalIdentifier, contract.revision)
          .catch(() => null);
        const taskNodeIdentifiersByRequirement = new Map<
          string,
          readonly string[]
        >(
          (requirementMappingDocument?.mappings ?? []).map((mapping) => [
            mapping.requirementIdentifier,
            mapping.taskNodeIdentifiers,
          ]),
        );
        const assessments = assessGoalRequirementsFromLocalState({
          contract,
          missionTaskStatusByTaskIdentifier,
          taskIdentifiersWithAcceptedVerdict: acceptedVerdictTaskIdentifiers,
          taskNodeIdentifiersByRequirement,
          taskIdentifiersWithVerifiedReceipt: verifiedReceiptTaskIdentifiers,
        });
        const potentialResult = computeGoalPotential({ contract, assessments });
        const gate = goalGateCache.resolve(input.missionIdentifier);
        if (potentialResult.status === "computed" && gate !== null) {
          gate.recordToolCallConsumed(
            Math.max(0, receiptToolCallTotal - state.consumedToolCalls),
          );
          gate.recordGroupCompletion({
            groupIdentifier: input.taskGroupIdentifier,
            outcome: input.outcome,
            groupKind: input.groupKind,
            potentialValueAfterGroup: potentialResult.potentialValue,
            recordedBy: "local-verifier",
            recordedAtIso: input.finishedAtIso,
          });
          /**
           * R76（K6）：**暂停条件**（只评估契约里声明的枚举条件）。
           *
           * 用门禁的实时计数（组数/检查次数/消耗）而不是陈旧的持久状态；
           * 触发 ⇒ 门禁 `pause()`，随后的快照与状态都会带上暂停原因。
           */
          const gateRuntimeState = gate.getState();
          const pauseDecision = evaluateGoalPauseConditions({
            contract,
            state: {
              ...state,
              consumedToolCalls: gateRuntimeState.consumedToolCalls,
              gateSnapshot: {
                ...state.gateSnapshot,
                checksSinceLastReduction: gateRuntimeState.checksSinceLastReduction,
              },
            },
            nowIso: input.finishedAtIso,
          });
          if (pauseDecision.shouldPause) {
            gate.pause(
              pauseDecision.reasons.join("；"),
              pauseDecision.reasons,
            );
          }
          nextGateSnapshot = gate.createSnapshot();
          nextRequirementBases = potentialResult.assessments.map((assessment) => ({
            requirementIdentifier: assessment.requirementIdentifier,
            weight: assessment.weight,
            evidence: assessment.evidence,
            remainingContribution: assessment.remainingContribution,
          }));
          nextPotentialValue = potentialResult.potentialValue;
          nextConsumedToolCalls = Math.max(state.consumedToolCalls, receiptToolCallTotal);
        }
      } catch {
        /** V 计算失败 ⇒ 不写伪值；下面仍只清在途标记。 */
      }
      await goalModeStateStore.finishTaskGroup({
        state,
        finishedAtIso: input.finishedAtIso,
        gateSnapshot: nextGateSnapshot,
        requirementBases: nextRequirementBases,
        lastPotentialValue: nextPotentialValue,
        consumedToolCalls: nextConsumedToolCalls,
        groupKind: input.groupKind,
      });
    },
  };
  const bindMissionToGoal = async (input: {
    readonly missionIdentifier: string;
    readonly goalIdentifier: string;
  }): Promise<{ readonly goalIdentifier: string }> => {
    await goalMissionBindingStore.bind({
      missionIdentifier: input.missionIdentifier,
      goalIdentifier: input.goalIdentifier,
      boundAtIso: new Date().toISOString(),
    });
    await refreshGoalGateCache();
    return { goalIdentifier: input.goalIdentifier };
  };
  /**
   * R36（2026-10-29）：**关闭目标实验**。
   *
   * 只置关闭标记（保留任务/历史/限制/已执行结果），随后刷新缓存：
   * 关闭的目标不再还原门禁 ⇒ 解析器对它返回 null ⇒ **不再新增目标派发**。
   * 已有任务与状态不受影响；没有任何"静默删除"。
   */
  /**
   * R71（2026-10-30）：**目标状态视图**（K9 接线）。
   *
   * `GoalModeStateStore.describeStatus` 此前**零调用方**；这里暴露给宿主/CLI 作为唯一事实来源。
   * 返回 `null` 表示没有该目标的状态（不伪造）。
   */
  /**
   * R71（2026-10-30）：**目标失活（K8 接线）**。
   *
   * "移除目标"在本仓库的语义是**失活**：置关闭标记 + 解绑所有 mission + 刷新门禁缓存，
   * 使该目标**不再参与派发**；契约/状态/判定记录**全部保留**（卡 03 明确禁止清除历史与限制）。
   * 不做文件删除 —— 真正删除属于产品决定，且会与卡冲突。
   */
  const deactivateGoal = async (input: {
    readonly goalIdentifier: string;
    readonly reason: string;
  }): Promise<{ readonly closedAtIso: string; readonly unboundMissionCount: number }> => {
    const closed = await closeGoalExperiment({
      goalIdentifier: input.goalIdentifier,
      reason: input.reason,
    });
    let unboundMissionCount = 0;
    const bindings = await goalMissionBindingStore.list().catch(() => []);
    for (const binding of bindings) {
      if (binding.goalIdentifier !== input.goalIdentifier) {
        continue;
      }
      const didUnbind = await goalMissionBindingStore
        .unbind(binding.missionIdentifier)
        .catch(() => false);
      if (didUnbind) {
        unboundMissionCount += 1;
      }
    }
    await refreshGoalGateCache();
    return { closedAtIso: closed.closedAtIso, unboundMissionCount };
  };
  /**
   * R71（2026-10-30）：**契约变更（K3 接线）**。
   *
   * - 只接受 `source-publisher` / `authenticated-owner`；模型/三级 Agent 一律拒绝；
   * - 校验 revision 严格 +1、supersedes 指向上一版、标识/所有者/来源引用不变、总权重不变；
   * - **累计预算不重置**（保留 `consumedToolCalls`/`consumedCostUnits`）；
   * - V 依据作废（`requiresReplanning: true` + 证据缺口），因为旧证据绑定旧 revision。
   */
  /**
   * R138（2026-11-03）：**暂停后恢复（重新规划确认）**。
   *
   * 规则：
   * - 只在 `requiresReplanning === true` 时接受（否则拒绝，不假装恢复）；
   * - 必须给说明（记录到证据缺口，便于审计）；
   * - 清 `requiresReplanning` / `pauseReason` / `isPaused`，并刷新门禁缓存；
   * - **不**自动重算 V、**不**自动继续派发（由用户重新提交/宿主决定）。
   */
  const replanGoal = async (input: {
    readonly goalIdentifier: string;
    readonly note: string;
  }): Promise<{ readonly resumed: boolean; readonly reason: string | null }> => {
    if (input.note.trim() === "") {
      throw new DomainError(
        "invalid-task-chain",
        "重新规划必须给出说明（note 不能为空）。",
      );
    }
    const state = await goalModeStateStore
      .read(input.goalIdentifier)
      .catch(() => null);
    if (state === null) {
      throw new DomainError(
        "mission-not-found",
        `目标 ${input.goalIdentifier} 没有状态，无法恢复。`,
      );
    }
    if (!state.requiresReplanning) {
      return {
        resumed: false,
        reason: "目标不处于 requiresReplanning 状态：无需（也不能）以此入口恢复。",
      };
    }
    const note = `重新规划：${input.note.trim()}`;
    await goalModeStateStore.write({
      ...state,
      documentRevision: state.documentRevision + 1,
      requiresReplanning: false,
      pauseReason: null,
      evidenceGaps: [...state.evidenceGaps, note],
      gateSnapshot: {
        ...state.gateSnapshot,
        requiresReplanning: false,
        isPaused: false,
        pauseReason: null,
        evidenceGaps: [...state.gateSnapshot.evidenceGaps, note],
      },
      updatedAtIso: new Date().toISOString(),
    });
    await refreshGoalGateCache();
    return { resumed: true, reason: null };
  };
  const updateGoalContract = async (input: {
    readonly contract: GoalContract;
    readonly proposer: GoalChangeProposer;
    readonly activation: Parameters<typeof resolveGoalModeActivation>[0];
  }): Promise<{ readonly revision: number }> => {
    const previousContract = await goalContractStore
      .read(input.contract.goalIdentifier)
      .catch(() => null);
    if (previousContract === null) {
      throw new DomainError(
        "mission-not-found",
        `目标 ${input.contract.goalIdentifier} 没有现存契约，无法变更（请先创建）。`,
      );
    }
    const changeValidation = validateGoalContractChange({
      previousContract,
      nextContract: input.contract,
      proposer: input.proposer,
    });
    if (!changeValidation.isAllowed) {
      throw new DomainError(
        "task-sequence-permission-denied",
        `目标契约变更被拒: ${changeValidation.reasons.join("；")}`,
      );
    }
    await goalContractStore.saveActivated(input.contract, input.activation);
    const previousState = await goalModeStateStore
      .read(input.contract.goalIdentifier)
      .catch(() => null);
    if (previousState !== null && previousState.contractRevision !== previousContract.revision) {
      throw new DomainError(
        "journal-corrupted",
        `状态 revision ${String(previousState.contractRevision)} 与当前契约 ${String(previousContract.revision)} 不一致：先对账再变更。`,
      );
    }
    const baseSnapshot = new GoalDispatchGate(input.contract).createSnapshot();
    const nextState: PersistedGoalModeState = {
      schemaVersion: GOAL_MODE_STATE_SCHEMA_VERSION,
      documentRevision: (previousState?.documentRevision ?? 0) + 1,
      goalIdentifier: input.contract.goalIdentifier,
      contractRevision: input.contract.revision,
      ownerIdentifier: input.contract.ownerIdentifier,
      sourceRequestReference: input.contract.sourceRequestReference,
      /** 旧证据绑定旧 revision ⇒ 作废；累计预算按卡要求保留。 */
      requirementBases: [],
      lastPotentialValue: null,
      currentTaskGroupIdentifier: previousState?.currentTaskGroupIdentifier ?? null,
      currentTaskGroupStartedAtIso: previousState?.currentTaskGroupStartedAtIso ?? null,
      consumedToolCalls: previousState?.consumedToolCalls ?? 0,
      consumedCostUnits: previousState?.consumedCostUnits ?? 0,
      pauseReason: previousState?.pauseReason ?? null,
      evidenceGaps: ["契约已变更为新 revision：需按新契约重新评估（旧证据不适用于新版本）。"],
      requiresReplanning: true,
      isExperimentClosed: previousState?.isExperimentClosed ?? false,
      closedAtIso: previousState?.closedAtIso ?? null,
      gateSnapshot: {
        ...baseSnapshot,
        completedGroupCount: previousState?.gateSnapshot.completedGroupCount ?? 0,
        consumedToolCalls: previousState?.consumedToolCalls ?? 0,
      },
      updatedAtIso: new Date().toISOString(),
    };
    await goalModeStateStore.write(nextState);
    await refreshGoalGateCache();
    return { revision: input.contract.revision };
  };
  /**
   * R72（2026-10-31）：**要求 ↔ 任务节点映射（K2）**。
   *
   * 只改映射、不改契约 revision；映射记录写入时的契约 revision，revision 变化后旧映射**自动失效**
   * （`readForContractRevision` 返回 null，评估回退到契约静态字段）。
   */
  const bindRequirementTaskMapping = async (input: {
    readonly goalIdentifier: string;
    readonly requirementIdentifier: string;
    readonly taskNodeIdentifiers: readonly string[];
  }): Promise<{ readonly mappingCount: number; readonly documentRevision: number }> => {
    const contract = await goalContractStore
      .read(input.goalIdentifier)
      .catch(() => null);
    if (contract === null) {
      throw new DomainError(
        "mission-not-found",
        `目标 ${input.goalIdentifier} 没有契约，无法建立要求映射。`,
      );
    }
    const requirementExists = contract.requirements.some(
      (requirement) => requirement.requirementIdentifier === input.requirementIdentifier,
    );
    if (!requirementExists) {
      throw new DomainError(
        "invalid-task-chain",
        `要求 ${input.requirementIdentifier} 不在目标契约中。`,
      );
    }
    const document = await goalRequirementMappingStore.setMapping({
      goalIdentifier: input.goalIdentifier,
      contractRevision: contract.revision,
      requirementIdentifier: input.requirementIdentifier,
      taskNodeIdentifiers: input.taskNodeIdentifiers,
    });
    return {
      mappingCount: document.mappings.length,
      documentRevision: document.documentRevision,
    };
  };
  /**
   * R73（2026-10-31）：**目标提案（K1 第一步）**。
   *
   * 只落提案，不落契约、不绑定、不派发。`sourceRequestReference` 必须由宿主注入
   * （模型不能自填"用户说过"）。
   */
  const proposeGoalContract = async (input: {
    readonly draft: GoalContractProposalDraft;
    readonly sourceRequestReference: string;
    readonly expiresInSeconds?: number;
  }): Promise<{ readonly proposalIdentifier: string; readonly expiresAtIso: string }> => {
    const createdAtIso = new Date().toISOString();
    const lifetimeSeconds = Math.max(
      1,
      Math.trunc(input.expiresInSeconds ?? DEFAULT_GOAL_PROPOSAL_LIFETIME_SECONDS),
    );
    const proposal: GoalContractProposal = {
      schemaVersion: GOAL_PROPOSAL_SCHEMA_VERSION,
      proposalIdentifier: `goal-proposal-${randomUUID()}`,
      sourceRequestReference: input.sourceRequestReference,
      draft: input.draft,
      createdAtIso,
      expiresAtIso: new Date(
        Date.parse(createdAtIso) + lifetimeSeconds * 1000,
      ).toISOString(),
      confirmedAtIso: null,
      confirmedGoalIdentifier: null,
    };
    const validation = validateGoalProposal({ proposal, nowIso: createdAtIso });
    if (!validation.isValid) {
      throw new DomainError(
        "invalid-task-chain",
        `目标提案无效: ${validation.reasons.join("；")}`,
      );
    }
    await goalContractProposalStore.save(proposal);
    return {
      proposalIdentifier: proposal.proposalIdentifier,
      expiresAtIso: proposal.expiresAtIso,
    };
  };
  /**
   * R73（2026-10-31）：**用户确认（K1 第二步）**。
   *
   * 必须 `isUserConfirmation === true` 且通过激活判定；过期/已确认给别的目标一律拒绝。
   * 确认后才生成契约（revision 1）并写初始状态。
   */
  const confirmGoalContract = async (input: {
    readonly proposalIdentifier: string;
    readonly goalIdentifier: string;
    readonly ownerIdentifier: string;
    readonly activation: Parameters<typeof resolveGoalModeActivation>[0];
    readonly isUserConfirmation: boolean;
  }): Promise<{ readonly goalIdentifier: string; readonly revision: number }> => {
    if (input.isUserConfirmation !== true) {
      throw new DomainError(
        "task-sequence-permission-denied",
        "目标必须由用户显式确认，模型/宿主不得代替确认。",
      );
    }
    const proposal = await goalContractProposalStore
      .read(input.proposalIdentifier)
      .catch(() => null);
    if (proposal === null) {
      throw new DomainError(
        "mission-not-found",
        `提案不存在: ${input.proposalIdentifier}`,
      );
    }
    if (proposal.confirmedAtIso !== null) {
      if (proposal.confirmedGoalIdentifier !== input.goalIdentifier) {
        throw new DomainError(
          "journal-corrupted",
          `提案已确认给目标 ${String(proposal.confirmedGoalIdentifier)}，拒绝再生成第二个目标。`,
        );
      }
      return { goalIdentifier: input.goalIdentifier, revision: 1 };
    }
    const nowIso = new Date().toISOString();
    const validation = validateGoalProposal({ proposal, nowIso });
    if (!validation.isValid) {
      throw new DomainError(
        "invalid-task-chain",
        `目标提案不可确认: ${validation.reasons.join("；")}`,
      );
    }
    const contract = buildGoalContractFromProposal({
      proposal,
      goalIdentifier: input.goalIdentifier,
      ownerIdentifier: input.ownerIdentifier,
    });
    await createGoalContract({ contract, activation: input.activation });
    await goalContractProposalStore.markConfirmed({
      proposalIdentifier: input.proposalIdentifier,
      confirmedGoalIdentifier: input.goalIdentifier,
      confirmedAtIso: nowIso,
    });
    return { goalIdentifier: input.goalIdentifier, revision: contract.revision };
  };
  /**
   * R74（2026-10-31）：**目标完成判定端口（K7）**。
   *
   * 未绑定目标 ⇒ `isApplicable:false`（不参与）；契约/状态缺失 ⇒ 不通过并给原因；
   * 实验已关闭 ⇒ 不适用（目标不再治理收口）。**只读**，不改状态。
   */
  const missionCompletionGoalPort = async (
    missionIdentifier: string,
  ): Promise<{
    readonly isAllowed: boolean;
    readonly isApplicable: boolean;
    readonly reasons: readonly string[];
  }> => {
    const goalIdentifier = await goalMissionBindingStore
      .readGoalIdentifier(missionIdentifier)
      .catch(() => null);
    if (goalIdentifier === null) {
      return {
        isAllowed: true,
        isApplicable: false,
        reasons: ["该 mission 未绑定目标：完成判定不适用。"],
      };
    }
    const [contract, state] = await Promise.all([
      goalContractStore.read(goalIdentifier).catch(() => null),
      goalModeStateStore.read(goalIdentifier).catch(() => null),
    ]);
    if (contract === null || state === null) {
      return {
        isAllowed: false,
        isApplicable: true,
        reasons: [
          contract === null
            ? `目标 ${goalIdentifier} 契约缺失`
            : `目标 ${goalIdentifier} 状态缺失`,
        ],
      };
    }
    return evaluateGoalCompletion({ contract, state });
  };
  /**
   * R79（2026-10-31）：**证据失效（K5 的生产者入口）**。
   *
   * 由宿主/检测器在"外部变化导致证据不再成立"时调用：
   * 1. 纯变换状态（指定要求 ⇒ `invalidated`、按权重重算 V、置 `requiresReplanning` + 暂停原因 + 缺口）；
   * 2. 持久化；
   * 3. 同步所有**已绑定** mission 的内存门禁（V 可算 ⇒ `recordEvidenceInvalidation`；
   *    不可算（unreliable 谓词）⇒ 只 `pause`，不伪造数字）。
   *
   * **谁来判定"失效"仍是外部职责**：本方法只提供内核侧的唯一写入点。
   */
  const invalidateGoalEvidence = async (input: {
    readonly goalIdentifier: string;
    readonly requirementIdentifiers: readonly string[];
    readonly reason: string;
  }): Promise<{
    readonly potentialValueAfterInvalidation: number | null;
    readonly invalidatedRequirementIdentifiers: readonly string[];
  }> => {
    const [contract, state] = await Promise.all([
      goalContractStore.read(input.goalIdentifier).catch(() => null),
      goalModeStateStore.read(input.goalIdentifier).catch(() => null),
    ]);
    if (contract === null || state === null) {
      throw new DomainError(
        "mission-not-found",
        `目标 ${input.goalIdentifier} 缺少契约或状态，无法标记证据失效。`,
      );
    }
    const nowIso = new Date().toISOString();
    let invalidation: ReturnType<typeof buildInvalidatedGoalState>;
    try {
      invalidation = buildInvalidatedGoalState({
        contract,
        state,
        requirementIdentifiers: input.requirementIdentifiers,
        reason: input.reason,
        nowIso,
      });
    } catch (error) {
      throw new DomainError("invalid-task-chain", (error as Error).message);
    }
    await goalModeStateStore.write(invalidation.nextState);
    const bindings = await goalMissionBindingStore.list().catch(() => []);
    for (const binding of bindings) {
      if (binding.goalIdentifier !== input.goalIdentifier) {
        continue;
      }
      const gate = goalGateCache.resolve(binding.missionIdentifier);
      if (gate === null) {
        continue;
      }
      if (invalidation.potentialValueAfterInvalidation === null) {
        gate.pause(
          `证据失效导致需要重新规划：${input.reason}`,
          invalidation.nextState.evidenceGaps,
        );
        continue;
      }
      gate.recordEvidenceInvalidation({
        requirementIdentifiers: invalidation.invalidatedRequirementIdentifiers,
        reason: input.reason,
        potentialValueAfterInvalidation:
          invalidation.potentialValueAfterInvalidation,
        recordedAtIso: nowIso,
      });
    }
    return {
      potentialValueAfterInvalidation: invalidation.potentialValueAfterInvalidation,
      invalidatedRequirementIdentifiers:
        invalidation.invalidatedRequirementIdentifiers,
    };
  };
  /**
   * R91（2026-11-01）：**独立验收裁决的控制面入口**（复用既有 four-layer 路由门禁）。
   *
   * 门禁规则不变：执行/测试/验收身份互斥、直属上级校验、证据不得全是自报。
   */
  /**
   * R93（2026-11-01）：**演练/宿主用 Agent 身份登记**（②）。
   *
   * 只写 `RegisteredAgentDirectory`（身份与隶属），不创建记忆/上下文；
   * 独立验收门禁据此校验"验收者直属任命次级 + 同 mission + 三级角色"。
   */
  const registerAgentIdentity = (input: {
    readonly agentInstanceId: string;
    readonly agentRole: "main" | "secondary" | "tertiary" | "quaternary";
    readonly missionId: string | null;
    readonly owningSecondaryAgentInstanceId: string | null;
    readonly boundTaskBundleId?: string | null;
    /** ALIGN-01-03：谁创建了该个体（派生关系；宿主注入，模型不可填）。 */
    readonly createdByAgentInstanceId?: string | null;
  }): void => {
    registeredAgentDirectory.registerAgent({
      agentInstanceId: input.agentInstanceId,
      agentRole: input.agentRole,
      missionId: input.missionId,
      owningSecondaryAgentInstanceId: input.owningSecondaryAgentInstanceId,
      boundTaskBundleId: input.boundTaskBundleId ?? null,
      registeredAtIso: new Date().toISOString(),
    });
    if (
      typeof input.createdByAgentInstanceId === "string" &&
      input.createdByAgentInstanceId !== ""
    ) {
      agentCreationCreators.set(
        input.agentInstanceId,
        input.createdByAgentInstanceId,
      );
      /** 落盘失败不阻塞身份登记，但下次启动会失去这条派生关系（如实降级）。 */
      void agentCreationRegistry
        .registerCreatedAgent({
          agentInstanceId: input.agentInstanceId,
          createdByAgentInstanceId: input.createdByAgentInstanceId,
        })
        .catch(() => undefined);
    }
  };
  const appointIndependentReview = (input: {
    readonly appointmentIdentifier: string;
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly taskRevision: number;
    readonly riskLevel: "low" | "high";
    readonly appointingSecondaryAgentInstanceIdentifier: string;
    readonly implementationAgentInstanceIdentifier: string;
    readonly testingAgentInstanceIdentifier: string;
    readonly acceptanceAgentInstanceIdentifier: string;
    readonly allowsSharedTestAndAcceptance?: boolean;
  }): { readonly appointmentIdentifier: string } =>
    controller.appointExecutionAndReview(input);
  const recordIndependentVerdict = async (input: {
    readonly appointmentIdentifier: string;
    readonly verdict: {
      readonly acceptingAgentInstanceIdentifier: string;
      readonly boundTaskIdentifier: string;
      readonly boundTaskRevision: number;
      readonly boundCommitHash: string | null;
      readonly verdict: "rework" | "merge-ready" | "blocked-human-review";
      readonly evidenceReferences: readonly string[];
      readonly reason: string;
      readonly createdAtIso?: string;
    };
  }): Promise<void> => {
    await controller.recordAcceptanceVerdict(input);
  };
  /**
   * R94（2026-11-01，方案 B）：**按当前证据重算 V**。
   *
   * 组结束才计算 V，而 accepted 裁决只能在任务完成后记录；本入口让宿主在
   * "裁决落盘后"重算一次，不改变任何门禁/暂停状态，只更新 V 与依据。
   *
   * 纯读任务链/收据/裁决 + 已有映射；不派发、不写任务链。
   */
  const recomputeGoalPotential = async (input: {
    readonly goalIdentifier: string;
    readonly missionIdentifier: string;
  }): Promise<{
    readonly status: "computed" | "unknown" | "skipped";
    readonly potentialValue: number | null;
    readonly reason: string | null;
  }> => {
    const [contract, state] = await Promise.all([
      goalContractStore.read(input.goalIdentifier).catch(() => null),
      goalModeStateStore.read(input.goalIdentifier).catch(() => null),
    ]);
    if (contract === null || state === null) {
      return { status: "skipped", potentialValue: null, reason: "契约或状态缺失" };
    }
    if (state.contractRevision !== contract.revision) {
      return { status: "skipped", potentialValue: null, reason: "revision 不一致" };
    }
    const missionStatus = await missionManager.getMissionStatus(input.missionIdentifier);
    const missionTasks = missionStatus.taskChain?.tasks ?? [];
    const missionTaskStatusByTaskIdentifier = new Map(
      missionTasks.map((task) => [task.id, task.status]),
    );
    const acceptedVerdictTaskIdentifiers = new Set<string>();
    const verifiedReceiptTaskIdentifiers = new Set<string>();
    for (const task of missionTasks) {
      if (task.status !== "done") {
        continue;
      }
      const verdictRecord = await completionVerdictStore
        .read(input.missionIdentifier, task.id)
        .catch(() => null);
      if (verdictRecord !== null && verdictRecord.verdict === "accepted") {
        acceptedVerdictTaskIdentifiers.add(task.id);
      }
      const receipt = await completionReceiptStore
        .read(input.missionIdentifier, task.id)
        .catch(() => null);
      if (
        receipt !== null &&
        receipt.hasVerifiedCompletionControlEvent === true
      ) {
        verifiedReceiptTaskIdentifiers.add(task.id);
      }
    }
    const mappingDocument = await goalRequirementMappingStore
      .readForContractRevision(input.goalIdentifier, contract.revision)
      .catch(() => null);
    const assessments = assessGoalRequirementsFromLocalState({
      contract,
      missionTaskStatusByTaskIdentifier,
      taskIdentifiersWithAcceptedVerdict: acceptedVerdictTaskIdentifiers,
      taskNodeIdentifiersByRequirement: new Map(
        (mappingDocument?.mappings ?? []).map((mapping) => [
          mapping.requirementIdentifier,
          mapping.taskNodeIdentifiers,
        ]),
      ),
      taskIdentifiersWithVerifiedReceipt: verifiedReceiptTaskIdentifiers,
    });
    const potentialResult = computeGoalPotential({ contract, assessments });
    if (potentialResult.status === "unknown") {
      return {
        status: "unknown",
        potentialValue: null,
        reason: potentialResult.reason,
      };
    }
    const nextBases = potentialResult.assessments.map((assessment) => ({
      requirementIdentifier: assessment.requirementIdentifier,
      weight: assessment.weight,
      evidence: assessment.evidence,
      remainingContribution: assessment.remainingContribution,
    }));
    await goalModeStateStore.write({
      ...state,
      documentRevision: state.documentRevision + 1,
      requirementBases: nextBases,
      lastPotentialValue: potentialResult.potentialValue,
      gateSnapshot: {
        ...state.gateSnapshot,
        lastPotentialValue: potentialResult.potentialValue,
      },
      updatedAtIso: new Date().toISOString(),
    });
    return {
      status: "computed",
      potentialValue: potentialResult.potentialValue,
      reason: null,
    };
  };
  /**
   * R108（2026-11-01）：**在途组对账（操作者动作）**。
   *
   * 进程被强杀后，状态里会留下 `currentTaskGroupIdentifier`，恢复时按 `reconcile-first` 拒绝重跑
   * （避免重复副作用）。本入口让操作者在**核对过副作用**后显式收口该组：
   * 只清在途标记并记录对账说明，不重放任何工具、不推进 V。
   */
  const reconcileGoalTaskGroup = async (input: {
    readonly goalIdentifier: string;
    readonly taskGroupIdentifier: string;
    readonly note: string;
  }): Promise<{ readonly reconciled: boolean }> => {
    const state = await goalModeStateStore
      .read(input.goalIdentifier)
      .catch(() => null);
    if (state === null) {
      throw new DomainError(
        "mission-not-found",
        `目标 ${input.goalIdentifier} 没有状态，无法对账。`,
      );
    }
    if (state.currentTaskGroupIdentifier !== input.taskGroupIdentifier) {
      throw new DomainError(
        "invalid-task-chain",
        `在途组不匹配：状态为 ${String(state.currentTaskGroupIdentifier)}，请求 ${input.taskGroupIdentifier}。`,
      );
    }
    if (input.note.trim() === "") {
      throw new DomainError(
        "invalid-task-chain",
        "对账必须给出说明（核对过哪些副作用/为什么可以继续）。",
      );
    }
    await goalModeStateStore.write({
      ...state,
      documentRevision: state.documentRevision + 1,
      currentTaskGroupIdentifier: null,
      currentTaskGroupStartedAtIso: null,
      evidenceGaps: [
        ...state.evidenceGaps,
        `对账：组 ${input.taskGroupIdentifier} 由操作者确认可继续（${input.note}）`,
      ],
      updatedAtIso: new Date().toISOString(),
    });
    await refreshGoalGateCache();
    return { reconciled: true };
  };
  /**
   * R109（2026-11-01）：**任务级对账（操作者动作）**。
   *
   * 强杀时在途任务会停留在 `running`，恢复门禁据此拒绝自动续接。
   * 本入口在操作者核对副作用后把该任务**重新排队**（`pending`），并记录说明；
   * 不重放已完成动作、不改 mission 终态、不推进 V。
   */
  const reconcileMissionTask = async (input: {
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly note: string;
  }): Promise<{ readonly reconciled: boolean; readonly previousStatus: string }> => {
    if (input.note.trim() === "") {
      throw new DomainError(
        "invalid-task-chain",
        "任务对账必须给出说明（核对过哪些副作用）。",
      );
    }
    const chain = await taskStore.readTaskChain(input.missionIdentifier);
    if (chain === null) {
      throw new DomainError(
        "mission-not-found",
        `mission ${input.missionIdentifier} 没有任务链。`,
      );
    }
    const task = chain.tasks.find((entry) => entry.id === input.taskIdentifier);
    if (task === undefined) {
      throw new DomainError(
        "invalid-task-chain",
        `任务 ${input.taskIdentifier} 不在任务链中。`,
      );
    }
    if (task.status !== "running" && task.status !== "blocked") {
      throw new DomainError(
        "invalid-task-chain",
        `任务 ${input.taskIdentifier} 当前状态为 ${task.status}，无需任务级对账。`,
      );
    }
    await taskStore.updateTaskChain(input.missionIdentifier, (current) => {
      if (current === null) {
        throw new DomainError(
          "mission-not-found",
          `mission ${input.missionIdentifier} 没有任务链。`,
        );
      }
      return {
        ...current,
        revision: current.revision + 1,
        tasks: current.tasks.map((entry) =>
          entry.id === input.taskIdentifier
            ? { ...entry, status: "pending" as const }
            : entry,
        ),
      };
    });
    return { reconciled: true, previousStatus: task.status };
  };
  /**
   * R113（2026-11-01）：**向运行中的调度器发送指令**（`unblock`/`retry`/`cancel`/`reassign`）。
   *
   * 与 TUI 内指令同一入口；**仅同进程有效**（跨进程的 mission 由租约隔离）。
   * 模型不可调用：这是用户/宿主的运维动作。
   * `instructionText` 必须是 **JSON**：`{"action":"unblock|retry|cancel|reassign","taskId":"T-001"}`
   * （纯文本会被解析器拒绝，只升级"指令无法解析"）。
   */
  /** R126：按 taskId 优先派发（仅同进程）。 */
  /** R129：运行中修订 pending 任务（仅同进程）。 */
  /** R130：安全点注入任务（仅同进程）。 */
  const injectMissionTask = (
    missionIdentifier: string,
    node: {
      readonly id: string;
      readonly description: string;
      readonly dependsOn: readonly string[];
      readonly taskType: string;
      readonly toolNames: readonly string[];
    },
  ) => controller.injectMissionTask(missionIdentifier, node);
  /** R130：安全点删除 pending 叶子任务（仅同进程）。 */
  const removeMissionTask = (missionIdentifier: string, taskIdentifier: string) =>
    controller.removeMissionTask(missionIdentifier, taskIdentifier);

  /** R131：安全点重连依赖（仅同进程）。 */
  const rewireMissionTaskDependencies = (
    missionIdentifier: string,
    taskIdentifier: string,
    dependsOn: readonly string[],
  ) =>
    controller.rewireMissionTaskDependencies(
      missionIdentifier,
      taskIdentifier,
      dependsOn,
    );

  const reviseMissionTask = (
    missionIdentifier: string,
    taskIdentifier: string,
    patch: { readonly description?: string; readonly toolNames?: readonly string[] },
  ) => controller.reviseMissionTask(missionIdentifier, taskIdentifier, patch);

  const dispatchMissionTask = (
    missionIdentifier: string,
    taskIdentifier: string,
    options?: { readonly allowUnmetDependencies?: boolean },
  ) => controller.dispatchMissionTask(missionIdentifier, taskIdentifier, options);

  const sendMissionInstruction = (
    missionIdentifier: string,
    instructionText: string,
    stableMessageIdentifier?: string,
  ): void => {
    controller.sendSchedulerInstruction(missionIdentifier, instructionText, stableMessageIdentifier);
  };
  /**
   * R120（2026-11-01）：**应用写回提案**（人工批准 + revision 防护；委托控制器）。
   */
  const applyTaskLedgerWriteBack = async (input: {
    readonly proposal: {
      readonly missionIdentifier: string;
      readonly sequenceId: string;
      readonly sequenceRevision: number;
      readonly entries: readonly {
        readonly taskIdentifier: string;
        readonly proposedAction:
          | "mark-sequence-done"
          | "needs-human-review"
          | "missing-in-sequence"
          | "missing-in-mission";
      }[];
    };
    readonly ownerAgentInstanceId: string;
    readonly sequenceId: string;
    readonly approval: {
      readonly approvedBy: string;
      readonly approvedAtIso: string;
    };
    readonly expectedSequenceRevision: number;
    readonly actor: { readonly sourceKind: string; readonly actorId: string };
  }): Promise<{
    readonly appliedTaskIdentifiers: readonly string[];
    readonly skipped: readonly {
      readonly taskIdentifier: string;
      readonly proposedAction: string;
      readonly reason: string;
    }[];
    readonly sequenceRevisionAfter: number;
  }> =>
    controller.applyTaskLedgerWriteBack({
      ...input,
      actor: input.actor as never,
    });
  const describeGoalStatus = async (
    goalIdentifier: string,
  ): Promise<GoalModeStatusView | null> =>
    await goalModeStateStore
      .describeStatus(goalIdentifier)
      .catch(() => null);
  const closeGoalExperiment = async (input: {
    readonly goalIdentifier: string;
    readonly reason: string;
  }): Promise<{ readonly isExperimentClosed: boolean; readonly closedAtIso: string }> => {
    const closedAtIso = new Date().toISOString();
    await goalModeStateStore.closeExperiment({
      goalIdentifier: input.goalIdentifier,
      closedAtIso,
      reason: input.reason,
    });
    await refreshGoalGateCache();
    return { isExperimentClosed: true, closedAtIso };
  };
  const unbindMissionFromGoal = async (
    missionIdentifier: string,
  ): Promise<{ readonly didUnbind: boolean }> => {
    const didUnbind = await goalMissionBindingStore.unbind(missionIdentifier);
    await refreshGoalGateCache();
    return { didUnbind };
  };
  /**
   * GOAL-02 R4（2026-10-29）：**恢复前的目标模式对账**。
   *
   * 未绑定目标 ⇒ `resume`（不参与）；绑定但契约缺失 ⇒ `stay-paused`（不无契约运行）；
   * 有状态 ⇒ 用 `evaluateResume`：在途组 ⇒ `reconcile-first`，暂停/需重规划 ⇒ `stay-paused`。
   */
  const missionGoalResumeReconciliation = async (
    missionIdentifier: string,
  ): Promise<{
    readonly outcome: "resume" | "reconcile-first" | "stay-paused";
    readonly detail: string;
    readonly evidenceGaps?: readonly string[];
  }> => {
    const goalIdentifier = await goalMissionBindingStore
      .readGoalIdentifier(missionIdentifier)
      .catch(() => null);
    if (goalIdentifier === null) {
      return {
        outcome: "resume",
        detail: "该 mission 未绑定目标：目标模式不参与恢复对账。",
      };
    }
    const contract = await goalContractStore.read(goalIdentifier).catch(() => null);
    if (contract === null) {
      return {
        outcome: "stay-paused",
        detail: `绑定目标 ${goalIdentifier} 的契约缺失或非法：拒绝恢复（不在无契约状态下续接）。`,
        evidenceGaps: ["contract-missing"],
      };
    }
    const decision = await goalModeStateStore.evaluateResume({
      goalIdentifier,
      contract,
    });
    if (decision.kind === "resume") {
      return { outcome: "resume", detail: decision.detail };
    }
    if (decision.kind === "reconcile-first") {
      return {
        outcome: "reconcile-first",
        detail: decision.detail,
        evidenceGaps: [decision.inFlightTaskGroupIdentifier],
      };
    }
    return {
      outcome: "stay-paused",
      detail: decision.detail,
      evidenceGaps: decision.evidenceGaps,
    };
  };
  /**
   * 接线缺口第 ④ 项（2026-10-28）：**时段变化检测器**。
   *
   * 默认关闭（`isWorkWindowResumeMonitorEnabled !== true` ⇒ 不排定时器）；
   * 首次观测只建基线；只在 rest → working 时回调一次。
   * 未提供 `onWorkWindowRestToWorking` 时只记录观察结果，**不偷偷恢复任务**。
   */
  /** GUI-04-06：因休息被挡的 mission 记账（rest→working 一次性恢复）。 */
  const workWindowDeferredMissionStore = new WorkWindowDeferredMissionStore({
    baseDirectory: stateDirectory,
  });
  const workWindowTransitionMonitor = createWorkWindowTransitionMonitor({
    timerPort: {
      setInterval: (callback: () => void, intervalMilliseconds: number) =>
        setInterval(callback, intervalMilliseconds),
      clearInterval: (handle: unknown) =>
        clearInterval(handle as ReturnType<typeof setInterval>),
    },
    isEnabled: options.isWorkWindowResumeMonitorEnabled === true,
    readCurrentState: async (instantIso: string) =>
      evaluateWorkWindowState({
        instantIso,
        rules: await projectWorkWindowStore.readRules(),
      }).state,
    onRestToWorking: (observation: {
      readonly observedAtIso: string;
    }): void => {
      backgroundWrites.track((async () => {
        /** GUI-04-06：先做一次受控恢复（默认开启；可用开关关闭）。 */
        if (options.isWorkWindowAutoResumeEnabled !== false) {
          await workWindowDeferredMissionStore
            .withResumeLock(() =>
              resumeDeferredWorkWindowMissions({
                store: workWindowDeferredMissionStore,
                resume: (missionIdentifier) =>
                  controller.handleWorkWindowResume({
                    missionIdentifier,
                    previousState: "resting",
                    currentState: "working",
                    hasPendingResume: true,
                    isManuallyCancelled: false,
                    hasResumedSinceWake: false,
                    pauseKind: "rest",
                  }),
              }),
            )
            .catch(() => undefined);
        }
        await options.onWorkWindowRestToWorking?.(observation.observedAtIso);
      })());
    },
  });
  await runOrDeferStartupStep(() => { workWindowTransitionMonitor.start(); });
  const experimentSettingsStore = new ExperimentSettingsStore({ baseDirectory: stateDirectory });
  const toolPackageLifecycleService = new ToolPackageLifecycleService({ baseDirectory: stateDirectory });
  const toolPackageZipInstaller = new ToolPackageZipInstaller({ baseDirectory: stateDirectory });
  // T09A-R1-03：任务完成后的节点收口（节点 → 验证 → 关闭/等待 → 胶囊 → 核验任务）。
  const contextClosureCapsuleStore = new ContextClosureCapsuleStore({
    baseDirectory: stateDirectory,
  });
  /** WIRING-04-05：显式回访后登记的块（只由回访工具写入，不自动召回）。 */
  const recalledContextBlockStore = new RecalledContextBlockStore({
    baseDirectory: stateDirectory,
  });
  /**
   * ADR-0212 阶段 2：页表层（统一句柄空间 + 驻留状态，罩在回访块 store 之前）。
   * **只观测**：登记后备块、按每次注入对账驻留并发出句柄级事件；
   * 装配输出与既有行为不变。事件落 `<state>/context-substrate/handle-events.jsonl`。
   */
  const contextSubstrateEventStore = new ContextSubstrateEventStore({
    baseDirectory: stateDirectory,
  });
  const contextSubstratePageTable = new ContextSubstratePageTable({
    eventSink: (event) => contextSubstrateEventStore.append(event),
  });
  /**
   * ADR-0212 阶段 3：fault 链路（L1 会话缓存 → L2 后备 → L3 长期 → 显式 unavailable）。
   * 取回端口按每次装配的候选集注入（见 recalledContextBlocksProvider）。
   */
  const contextSubstrateFaultHandler = new ContextSubstrateFaultHandler({
    pageTable: contextSubstratePageTable,
    sessionCacheTokenBudget: options.substrateSessionCacheTokenBudget ?? 4096,
  });
  /**
   * ALIGN-04-05（2026-10-28）：**胶囊 → 回访**的真实消费者。
   *
   * 此前胶囊只被写入、从未被读回；这里按调用者构造回访控制器（每个调用者独立账本，
   * 冷却/任务级预算互不干扰），使"按节点关闭/回访重建上下文"可达。
   */
  const contextRecallControllerFactory = (
    callerAgentInstanceId: string,
  ): ContextRecallController =>
    new ContextRecallController({
      capsuleStore: contextClosureCapsuleStore,
      ledgerPort: new FileContextRecallLedgerStore({
        baseDirectory: stateDirectory,
        callerAgentInstanceId,
      }),
      /** SENSITIVE-VIEW-01：回访结果打码（不再整体丢弃敏感内容）。 */
      maskingVault: sensitivePlaceholderVault,
    });
  const humanVerificationController = new HumanVerificationController({
    baseDirectory: stateDirectory,
    graphStore: contextGraphStore,
    globalDecisionStore,
  });
  const humanVerificationPolicyStore = new HumanVerificationPolicyStore({
    baseDirectory: stateDirectory,
  });
  const contextNodeLifecycle = new ContextNodeLifecycleController({
    graphStore: contextGraphStore,
    capsuleStore: contextClosureCapsuleStore,
    humanVerificationController,
    humanVerificationPolicyStore,
  });
  const contextRuntimeEventStore = new ContextRuntimeEventStore({
    baseDirectory: stateDirectory,
  });
  /**
   * W3（2026-12-01 用户决策）：**装配扰动跟踪**——每次装配后记录各分区 revision，
   * 下一次装配据此把"修改频率低"的分区前置（提升前缀缓存命中）。
   *
   * 首次装配 / 全稳定时 `orderForNextAssembly()` 返回 `undefined` ⇒ **提示词逐字不变**。
   */
  const contextAssemblyChurnTracker = new AssemblySectionChurnTracker();
  /** W3（2026-12-01）：段落标签存储 + 一次性召回意图（进程内）。 */
  const historySegmentLabelStore = new HistorySegmentLabelStore({ stateDirectory });
  const recallIntentStore = new InMemoryRecallIntentStore();
  const historySegmentLabeler = createDeterministicHistorySegmentLabeler();
  const senseHolder: { current: SenseSourceManager | null } = { current: null };
  const baseContextPromptProvider =
    options.contextPromptProvider ??
    createContextPromptProvider({
      sectionOrderProvider: () => contextAssemblyChurnTracker.orderForNextAssembly(),
      globalDecisionStore,
      graphStore: contextGraphStore,
      maximumGlobalContextTokenCount: options.globalContextBudgetTokens ?? 4096,
      requirementExpansionInstructionProvider: async () => {
        const settings = await experimentSettingsStore.read();
        return settings.enabledExperimentIdentifiers.includes("EXPAND-01")
          ? REQUIREMENT_EXPANDER_INSTRUCTION
          : null;
      },
      /**
       * TEMP-TOOL-01：skill 提示词轨（启动时快照的 SKILL.md 合并文本）。
       * 空串 ⇒ 不注入；skill 提示词改动需重启会话生效（启动时一次性加载）。
       */
      skillInstructionProvider: () =>
        skillPromptInstructionText === "" ? null : skillPromptInstructionText,
      mandatoryConditions: options.mandatoryContextConditions,
      /**
       * WIRING-04-05：只注入**显式请求并登记**的回访块；
       * 未请求正文不自动注入，也不做相似度召回。
       */
      recalledContextBlocksProvider: async (providerInput) => {
        const blocks = await recalledContextBlockStore.listFor({
          missionIdentifier: providerInput.missionIdentifier,
          agentInstanceIdentifier: providerInput.agentInstanceIdentifier,
          missionTaskIdentifier: providerInput.missionTaskIdentifier,
        });
        const explicitBlocks = blocks.map((block) => ({
          contextNodeIdentifier: block.contextNodeIdentifier,
          sourceRevision: block.sourceRevision,
          text: block.text,
        }));
        /**
         * W3（用户决策）：装配前取**上一次触发**的召回意图 —— 只注入该意图点名的节点，
         * 内容来自本 Agent 的关闭胶囊；意图是一次性的（取走即清），跨 Agent 不生效。
         */
        const intent = recallIntentStore.takeNext({
          agentInstanceIdentifier: providerInput.agentInstanceIdentifier,
          missionTaskIdentifier: providerInput.missionTaskIdentifier,
        });
        const intentBlocks =
          intent === null
            ? []
            : buildRecalledBlocksForNodes({
                nodeIdentifiers: intent.nodeIdentifiers,
                capsules: await contextClosureCapsuleStore.listCapsules(
                  providerInput.agentInstanceIdentifier,
                ),
              });
        /**
         * ADR-0212 阶段 3：召回块双档组装（强 pin + 弱填充），内容经 fault 链路
         * 取回并做字节一致性校验。缺省弱档预算 0 ⇒ 行为与此前逐字一致；
         * 强档溢出缺省只发 working-set-overflow 信号、不阻塞。
         */
        return await runSubstrateRecallPipeline({
          agentInstanceIdentifier: providerInput.agentInstanceIdentifier,
          missionTaskIdentifier: providerInput.missionTaskIdentifier,
          explicitBlocks,
          intentBlocks,
          pageTable: contextSubstratePageTable,
          faultHandler: contextSubstrateFaultHandler,
          weakBudgetTokens: options.weakContextBlockBudgetTokens ?? 0,
          strongBudgetTokens:
            options.recallStrongBudgetTokens ??
            options.globalContextBudgetTokens ??
            4096,
          isOverflowBlocking: options.isWorkingSetOverflowBlockingEnabled === true,
          ...((options.substratePromotionRecallThreshold ?? 0) > 0
            ? {
                promotion: {
                  recallThreshold: options.substratePromotionRecallThreshold as number,
                  port: async (promotionInput) => {
                    /**
                     * ADR-0212 §3：晋升写入个体长期记忆（原文作 summary，字节不改编；
                     * 附件哈希登记内容指纹供追溯）。记忆侧拒绝 ⇒ rejected，保持原档位。
                     */
                    try {
                      await agentIndividualMemoryStore.appendObservation({
                        runtimeAgentInstanceId:
                          promotionInput.identity.agentInstanceIdentifier,
                        summary: promotionInput.content,
                        sourceAgentInstanceId:
                          promotionInput.identity.agentInstanceIdentifier,
                        sourceAttachmentHash: `sha256:${createHash("sha256")
                          .update(promotionInput.content)
                          .digest("hex")}`,
                      });
                      return "promoted" as const;
                    } catch {
                      return "rejected" as const;
                    }
                  },
                },
              }
            : {}),
          signalSink: (event) => contextSubstrateEventStore.append(event),
          ...((options.substrateLosslessAuditSampleRate ?? 0) > 0
            ? {
                losslessAudit: {
                  sampleRate: options.substrateLosslessAuditSampleRate as number,
                  /**
                   * ADR-0212 §9：弱档抽样与 L2 后备真源（回访块 store 按身份精确
                   * 查找）字节比对；后备查不到该身份 ⇒ unverifiable（不算违规）。
                   */
                  port: async (identity, content) => {
                    const found =
                      await recalledContextBlockStore.findByContentIdentity(identity);
                    return found === null
                      ? ("unverifiable" as const)
                      : found.text === content
                        ? ("match" as const)
                        : ("mismatch" as const);
                  },
                },
              }
            : {}),
          ...((options.substratePrefetchMaxCount ?? 0) > 0
            ? {
                prefetch: {
                  maxCount: options.substratePrefetchMaxCount as number,
                  /** 预取原文只来自 L2 后备真源（按身份精确查找）。 */
                  fetch: async (identity) =>
                    (await recalledContextBlockStore.findByContentIdentity(identity))
                      ?.text ?? null,
                },
              }
            : {}),
          nowIso: new Date().toISOString(),
        });
      },
      senseTurnCandidatesProvider: async (providerInput) => {
        const manager = senseHolder.current;
        if (manager === null) return [];
        return await manager.buildTurnCandidates({
          agentInstanceId: providerInput.agentInstanceIdentifier,
        });
      },
      senseInjectionTokenBudget: options.senseInjectionTokenBudget ?? 512,
      onSenseBlocksInjected: async (callbackInput) => {
        const manager = senseHolder.current;
        if (manager === null || callbackInput.injected.length === 0) return;
        await manager.markTurnObservationsInjected({
          agentInstanceId: callbackInput.agentInstanceIdentifier,
          entries: callbackInput.injected,
        });
      },
      /**
       * WIRING-04-04（返修卡方案 C）：当前任务包经 **mission↔序列精确映射** 解析。
       * 缺映射 / 声明有包却读不到 ⇒ 返回失败由提供者阻塞（不按名称或最近任务猜）。
       */
      contextPackResolver: async (resolverInput) => {
        const missionIdentifier = resolverInput.missionIdentifier;
        if (missionIdentifier === null) {
          return { kind: "no-pack-declared" as const };
        }
        const allRelations = await missionRelationIndexStore.listAll();
        const relation = allRelations.find(
          (candidate) => candidate.missionIdentifier === missionIdentifier,
        );
        if (relation === undefined) {
          return {
            kind: "mapping-missing" as const,
            reason: `mission ${missionIdentifier} 没有任务序列关联`,
          };
        }
        const sequenceIdentifier = relation.taskSequenceIdentifier;
        if (sequenceIdentifier === null) {
          return {
            kind: "mapping-missing" as const,
            reason: `mission ${missionIdentifier} 的关联没有任务序列标识`,
          };
        }
        const mapEntries = await missionTaskSequenceMapStore.listForMission({
          missionIdentifier,
          sequenceIdentifier,
        });
        const missionTaskIdentifier = resolverInput.missionTaskIdentifier;
        /**
         * WIRING-04-04：**按节点是否声明来源决定严格度**（不打开全局闸）。
         * 声明了来源 ⇒ 缺映射/不符必须阻塞；未声明 ⇒ 过渡态（不精确/缺失如实报告）。
         */
        const missionChainForMapping = await taskStore
          .readTaskChain(missionIdentifier)
          .catch(() => null);
        const declaredNode = missionChainForMapping?.tasks.find(
          (candidate) => candidate.id === missionTaskIdentifier,
        );
        let mappingClassification = classifyContextPackMapping({
          missionTaskIdentifier,
          entries: mapEntries,
          declaredSource:
            declaredNode?.sourceSequenceTaskIdentifier === undefined ||
            declaredNode.sourceSequenceIdentifier === undefined ||
            declaredNode.sourceSequenceOwnerAgentInstanceIdentifier === undefined
              ? null
              : {
                  sequenceTaskIdentifier: declaredNode.sourceSequenceTaskIdentifier,
                  sequenceIdentifier: declaredNode.sourceSequenceIdentifier,
                  ownerAgentInstanceIdentifier:
                    declaredNode.sourceSequenceOwnerAgentInstanceIdentifier,
                },
        });
        /**
         * WIRING-04-04 自愈：节点声明了完整来源、但**完全没有**该任务的映射项时，
         * 按声明补写一次精确映射（创建时绑定可能已失败）。只补"缺失"，不覆盖"不一致"。
         */
        const declaredSourceForResolution =
          declaredNode?.sourceSequenceTaskIdentifier === undefined ||
          declaredNode.sourceSequenceIdentifier === undefined ||
          declaredNode.sourceSequenceOwnerAgentInstanceIdentifier === undefined
            ? null
            : {
                sequenceTaskIdentifier: declaredNode.sourceSequenceTaskIdentifier,
                sequenceIdentifier: declaredNode.sourceSequenceIdentifier,
                ownerAgentInstanceIdentifier:
                  declaredNode.sourceSequenceOwnerAgentInstanceIdentifier,
              };
        if (
          mappingClassification.kind === "declared-missing" &&
          shouldBackfillDeclaredMapping({
            missionTaskIdentifier,
            declaredSource: declaredSourceForResolution,
            entries: mapEntries,
          }) &&
          declaredSourceForResolution !== null
        ) {
          const backfillOutcome = await bindExactMissionTaskMapping({
            store: missionTaskSequenceMapStore,
            missionIdentifier,
            missionTaskIdentifier,
            ...declaredSourceForResolution,
          }).catch(() => null);
          if (backfillOutcome?.outcome === "bound") {
            const refreshedEntries = await missionTaskSequenceMapStore.listForMission({
              missionIdentifier,
              sequenceIdentifier,
            });
            mappingClassification = classifyContextPackMapping({
              missionTaskIdentifier,
              entries: refreshedEntries,
              declaredSource: declaredSourceForResolution,
            });
          }
        }
        if (mappingClassification.kind === "declared-missing") {
          return {
            kind: "declared-but-missing" as const,
            reason: mappingClassification.reason,
          };
        }
        if (mappingClassification.kind === "imprecise") {
          return { kind: "mapping-imprecise" as const, reason: mappingClassification.reason };
        }
        if (mappingClassification.kind === "missing") {
          return { kind: "mapping-missing" as const, reason: mappingClassification.reason };
        }
        const exactEntry = {
          missionTaskIdentifier,
          sequenceTaskIdentifier: mappingClassification.entry.sequenceTaskIdentifier,
          sequenceIdentifier: mappingClassification.entry.sequenceIdentifier,
          ownerAgentInstanceIdentifier: mappingClassification.entry.ownerAgentInstanceIdentifier,
        };
        const sequenceDocument = await agentTaskSequenceStore
          .readSequence(exactEntry.ownerAgentInstanceIdentifier, exactEntry.sequenceIdentifier)
          .catch(() => null);
        const sequenceNode = sequenceDocument?.nodes.find(
          (node) => node.taskId === exactEntry.sequenceTaskIdentifier,
        );
        if (sequenceDocument === null || sequenceNode === undefined) {
          return {
            kind: "declared-but-missing" as const,
            reason: `映射指向序列任务 ${exactEntry.sequenceTaskIdentifier}，但该节点读取不到`,
          };
        }
        if (sequenceNode.contextPack === undefined || sequenceNode.contextPack === null) {
          return { kind: "no-pack-declared" as const };
        }
        if (sequenceDocument.revision <= 0) {
          return {
            kind: "declared-but-missing" as const,
            reason: "序列声明了包但没有有效 revision（不得用 0 占位）",
          };
        }
        return {
          kind: "pack" as const,
          pack: sequenceNode.contextPack,
          revision: sequenceDocument.revision,
          contentHash: computeContextPackContentHash(sequenceNode.contextPack),
        };
      },
      budgetPolicyProvider: async (input) => {
        const globalPolicy = await globalContextBudgetStore.readPolicy();
        const scoped = await scopedSettingsStore.read();
        const missionSummary = await missionManager.readSummary(input.missionId).catch(() => null);
        /** GUI-04-04：会话覆盖按稳定会话解析，不用 missionId 顶替。 */
        const override = resolveScopedContextOverride({
          document: scoped,
          projectIdentifier: missionSummary?.projectIdentifier ?? null,
          conversationIdentifier: missionSummary?.conversationIdentifier ?? null,
        });
        if (override === undefined) return globalPolicy;
        return {
          configuredMaximumGlobalContextTokenCount:
            override.configuredMaximumGlobalContextTokenCount,
          globalContextBudgetPolicyRevision:
            globalPolicy.globalContextBudgetPolicyRevision + scoped.revision,
        };
      },
      modelInputSpaceTokens: options.modelInputSpaceTokens,
      reservedInputTokens: options.contextReservedInputTokens,
      maximumPromptTokenCount:
        options.contextPromptTokenLimit ?? options.modelInputSpaceTokens ?? undefined,
      runtimeEventSink: (event) => contextRuntimeEventStore.append(event),
      deferredContextWriter: async (input) => {
        await deferUnselectedGlobalDecisions({
          baseDirectory: stateDirectory,
          ownerAgentInstanceId: input.agentInstanceId,
          missionId: input.missionId,
          sourceContextNodeIdentifier: input.task.id,
          sourceNodeRevision: 1,
          decisions: [...input.decisions],
        });
      },
    });

  // GUIDE-01-04：运行中指导控制队列与长工具检查点（来源由本地控制面注册，模型无法注入）。
  const guidanceSourceRegistry = new GuidanceSourceRegistry();
  // 检查点 B：无可信身份时不注册"认证用户"来源——该来源的指导提交将直接不被受理。
  if (authenticatedUserId !== null) {
    guidanceSourceRegistry.register({
      sourceKind: "authenticated-user",
      sourceIdentifier: authenticatedUserId,
      maximumBehaviorTier: "gate-and-request-pause",
      registeredAtIso: new Date().toISOString(),
    });
  }
  guidanceSourceRegistry.register({
    sourceKind: "file-task-observation",
    sourceIdentifier: "local-observation",
    maximumBehaviorTier: "safe-point-guidance",
    registeredAtIso: new Date().toISOString(),
  });
  const guidanceSubmissionJournal = new GuidanceSubmissionJournal({
    baseDirectory: stateDirectory,
  });
  const guidanceControlQueue = new GuidanceControlQueue({
    sourceRegistry: guidanceSourceRegistry,
    // 状态回写为 best-effort：提交由公共入口显式 await 落盘（此处跳过 queued，
    // 否则会在提交写盘尚未完成时用空文档回写而丢条目）。
    onStatusChanged: (entry) => {
      if (entry.status === "queued") {
        return;
      }
      void guidanceSubmissionJournal
        .upsertEntry({
          guidanceIdentifier: entry.guidanceIdentifier,
          guidanceRevision: entry.guidanceRevision,
          behaviorTier: entry.behaviorTier,
          missionIdentifier: entry.missionIdentifier,
          taskIdentifier: entry.taskIdentifier,
          status: entry.status,
          submittedAtIso: entry.submittedAtIso,
          appliedAtIso: entry.appliedAtIso,
          latencyMilliseconds: entry.latencyMilliseconds,
          dropReason: entry.dropReason,
          isApplicationStatusKnown: true,
        })
        .catch(() => {});
    },
  });
  const longToolCheckpointController = new LongToolCheckpointController();
  // GUIDE 增量（用户文档 §6）：追加/修订/新建任务的变更意图与任务 revision。
  const guidanceChangeIntentJournal = new FileGuidanceChangeIntentJournal({
    baseDirectory: stateDirectory,
  });
  const guidanceChangeIntentController = new GuidanceChangeIntentController();
  const persistedChangeIntentState = await guidanceChangeIntentJournal.read();
  if (persistedChangeIntentState !== null) {
    guidanceChangeIntentController.hydrate(persistedChangeIntentState);
  }

  // ACCURACY-03：准确性档位/预算/开关策略、幂等日志与校验审计（产品入口与 CLI 共用）。
  const accuracyPolicyStore = new AccuracyPolicyStore({ baseDirectory: stateDirectory });
  const accuracyAttemptJournal = new FileAccuracyAttemptJournal({
    baseDirectory: stateDirectory,
  });
  const accuracyVerificationAuditLog = new FileAccuracyVerificationAuditLog({
    baseDirectory: stateDirectory,
  });
  // E2E-01-03 S2b：恢复检查点写入者（按 mission+agent 复用同一记录器以维持哈希链）。
  const recoveryCheckpointStore = new RecoveryCheckpointStore({
    baseDirectory: stateDirectory,
  });
  /** RESUME-02（2026-11-07）：断点覆盖层（只保存用户操作产生的状态）。 */
  const continuationBreakpointStore = new ContinuationBreakpointStore({
    baseDirectory: stateDirectory,
  });
  const recoveryCheckpointRecorderByKey = new Map<string, RecoveryCheckpointRecorder>();
  /**
   * **跨记录器共享写队列**（2026-10-07 真实回归修复）：同一 store 被多个记录器共用
   * （键为 `missionId::agentInstanceId`）；不串行化会让"读最新 → 写入"互相插入，
   * `writeCheckpoint` 抛"检查点哈希链断裂"，装饰器在 `started` 阶段 fail-closed。
   */
  const recoveryCheckpointWriteQueue = new RecoveryCheckpointWriteQueue();
  const recoveryProcessInstanceIdentifier = buildWritingProcessInstanceIdentifier({
    processId: process.pid,
    startedAtIso: new Date().toISOString(),
  });
  const mutatingToolNamesForRecovery = new Set([
    "createProjectFile",
    "replaceFileContent",
    "writeFileTemporary",
    "backupVault",
    "deleteBackup",
  ]);
  const buildRecoveryCheckpointingToolPort = (input: {
    missionId: string;
    task: TaskDependencyNode;
    agentInstanceId: string;
    innerToolPort: ToolPort;
  }): ToolPort => {
    const recorderKey = `${input.missionId}::${input.agentInstanceId}`;
    let recorder = recoveryCheckpointRecorderByKey.get(recorderKey);
    if (recorder === undefined) {
      recorder = new RecoveryCheckpointRecorder({
        store: recoveryCheckpointStore,
        sessionIdentifier: input.missionId,
        missionIdentifier: input.missionId,
        taskChainIdentifier: input.task.id,
        writingProcessInstanceIdentifier: recoveryProcessInstanceIdentifier,
        sharedWriteQueue: recoveryCheckpointWriteQueue,
        /**
         * 快照只提供**当前确知**的部分；其余字段取保守值并在此如实说明
         * （不得让未接线的字段冒充已对账状态）：
         *  - `taskNodes`：用本次实际派发的任务节点（状态 `running`）；
         *  - `agentIdentities`：用本次实际的 agentInstanceId（三级执行者）；
         *  - `providerRequests`：留空——Provider 停止确认状态尚未接入检查点；
         *  - `permissionRecovery`：留空——权限公开引用尚未接入，分类侧会因此要求重新授权
         *    （保守方向：宁可要求重新授权，也不假装授权仍然有效）；
         *  - `feedbackCursor` / `workingSetFileCountsByAgent` / `taskChainCumulativeSourceCount`：
         *    取 0——这些游标尚未接入检查点。
         */
        snapshotProvider: () => ({
          agentIdentities: [
            {
              agentInstanceId: input.agentInstanceId,
              agentRole: "tertiary",
              lifecycleState: "active",
              handoffReference: null,
              parentAgentInstanceId: null,
            },
          ],
          taskNodes: [
            {
              taskNodeIdentifier: input.task.id,
              status: "running",
              predecessorTaskNodeIdentifiers: [...input.task.dependsOn],
              priorityTier: 0,
              assignedAgentInstanceId: input.agentInstanceId,
              checkpointIdentifier: null,
              completionAttemptIdentifier: null,
            },
          ],
          humanChangeObservationRevision: 0,
          pendingConflictIdentifiers: [],
          providerRequests: [],
          feedbackCursor: { enqueueCursor: 0, deliveryCursor: 0, ackCursor: 0 },
          permissionRecovery: [],
          workingSetFileCountsByAgent: {},
          taskChainCumulativeSourceCount: 0,
          gateStates: {
            testingGate: "pending",
            acceptanceGate: "pending",
            humanReviewGate: "pending",
            installationGate: "pending",
            backupDeletionGate: "pending",
          },
        }),
      });
      recoveryCheckpointRecorderByKey.set(recorderKey, recorder);
    }
    return new RecoveryCheckpointingToolPort({
      innerToolPort: input.innerToolPort,
      recorder,
      isMutatingTool: (toolName) => mutatingToolNamesForRecovery.has(toolName),
    });
  };

  // GIT-PRESERVE-02：远端同步失败后的本地保全服务（网络失败立即保全，不等待重试耗尽）。
  const localPreservationService = new LocalPreservationService({
    baseDirectory: stateDirectory,
  });
  /** R132：图变更审计（追加式 JSONL；失败不阻断）。 */
  const taskGraphChangeJournal = new TaskGraphChangeJournalStore({
    baseDirectory: stateDirectory,
  });
  /** R124：任务映射存储（发布端自动登记；写回提案读取）。 */
  const missionTaskSequenceMapStore = new MissionTaskSequenceMapStore({
    baseDirectory: stateDirectory,
  });
  /** GUI-03 F01：通知偏好服务端存储（按认证用户 + 项目）。 */
  const notificationPreferenceStore = new NotificationPreferenceStore({
    baseDirectory: stateDirectory,
  });
  const resolveNotificationProject = (requested?: string): string => {
    const trimmed = requested?.trim();
    if (trimmed !== undefined && trimmed !== "") {
      return trimmed;
    }
    const fallback = options.projectIdentifier?.trim();
    return fallback !== undefined && fallback !== "" ? fallback : "workspace";
  };
  const requireAuthenticatedUserId = (): string => {
    const userId = options.authenticatedUserId?.trim();
    if (userId === undefined || userId === "") {
      throw new DomainError(
        "task-sequence-permission-denied",
        "通知偏好属于认证用户：未认证会话不能读写。",
      );
    }
    return userId;
  };
  const getNotificationPreferences = async (input: {
    readonly projectIdentifier?: string;
  }) =>
    notificationPreferenceStore.read({
      userId: requireAuthenticatedUserId(),
      projectIdentifier: resolveNotificationProject(input.projectIdentifier),
    });
  const updateNotificationPreferences = async (input: {
    readonly projectIdentifier?: string;
    readonly preferences: unknown;
    readonly expectedRevision?: number;
  }) =>
    notificationPreferenceStore.update({
      userId: requireAuthenticatedUserId(),
      projectIdentifier: resolveNotificationProject(input.projectIdentifier),
      preferences: input.preferences,
      ...(input.expectedRevision === undefined
        ? {}
        : { expectedRevision: input.expectedRevision }),
      updatedByUserId: requireAuthenticatedUserId(),
    });
  /** R125：扫描记录持久化（有界；只记结论，不含正文）。 */
  const promptScanJournalStore = new PromptScanJournalStore({
    baseDirectory: stateDirectory,
  });
  setPromptScanJournalSink((record) => {
    void promptScanJournalStore.append(record).catch(() => undefined);
  });
  // E2E-01-03 S1 / T05D-03：Agent 编辑意图与陈旧写入强制（按状态目录持久化基线）。

  /**
   * REPAIR（17 项分诊 · HumanWorktreeObserver）：**写端终于被构造**。
   * 此前全仓库 `new HumanWorktreeObserver` 为 0 处，journal 生产恒空。
   * 需要真实工作区路径才能观察；缺省用进程 cwd（与既有"未指定即 cwd"一致）。
   */
  const humanWorktreeObserver = new HumanWorktreeObserver({
    statusPort: createHumanWorktreeStatusPort({
      runGitCommand: createDefaultGitCommandRunner({
        workingDirectoryPath: options.workspaceRootPath ?? process.cwd(),
      }),
    }),
    fingerprintPort: new Sha256FileFingerprinter(),
    authenticatedUserSourceIdentifier: options.authenticatedUserId ?? "unknown",
    journalBaseDirectory: stateDirectory,
  });
  /** agent 记录自写前先观察人工工作树（观察失败不阻塞写入）。 */
  const agentEditIntentGuard = new AgentEditIntentGuard({
    baseDirectory: stateDirectory,
    worktreeObserver: humanWorktreeObserver,
  });
  // T06B/ADR-0014：策略包装器（worker 任务端口与思索模式只读端口共用同一套安全端口）。
  const createPolicyWrapperForAgent = (input: {
    agentInstanceId: string;
    allowedToolNames: Set<string>;
    factVerificationClaimIdentifier: string | null;
    taskExecutionId: string | null;
    /** 可配置权限组仅适用于次级 Agent；思索模式白名单由执行层（本地策略引擎）覆盖。 */
    useConfigurablePermissionProfileEngine: boolean;
    /** 可选：本任务的执行根（GUI 多项目）；缺省用启动工作区（旧行为不变）。 */
    workspaceRootPath?: string;
    /** 本任务所属项目（用于读取该项目的文件夹授权并扩展边界）。 */
    projectIdentifier?: string;
    /** ADR-0205：稳定会话标识（会话级权限覆盖优先于项目）。 */
    conversationIdentifier?: string;
    missionIdentifier?: string;
    taskIdentifier?: string;
    /** ADR-0209 C7：worker 当前任务的中心任务种子；缺省不创建中心任务序列。 */
    centralTaskSeed?: {
      readonly taskId: string;
      readonly title: string;
      readonly content: string;
      readonly publisherId: string;
      readonly priorityTier: number;
      readonly dependsOn: ReadonlyArray<string>;
      /** 2026-12-21（V6 P0-3）：分配文件清单（项目相对路径；缺省未声明不收紧）。 */
      readonly assignedFileList?: ReadonlyArray<string>;
      readonly readableFileList?: ReadonlyArray<string>;
      readonly executionPath?: string;
    };
    /** REPAIR（T07E-04）：任务链累计读取预算与其链标识（可选；不传则不生效）。 */
    taskChainCumulativeBudget?: {
      registerTaskChainSource(input: {
        taskChainIdentifier: string;
        agentInstanceId: string;
        canonicalSourceIdentity: string;
        contentBytes: number;
        estimatedTokenCount: number;
      }): Promise<{ cumulativeSourceFileCount: number; isBudgetExceeded: boolean }>;
    };
    taskChainIdentifier?: string;
    customToolHandlers?: ReadonlyMap<
      string,
      (argumentsJson: string, callId: string) => Promise<ToolCallResult>
    >;
    /** EXEC-01-04：受控进程执行的控制器与本次归属（由装配层注入，模型不可改）。 */
    processExecutionController?: ProcessExecutionController | null;
    processExecutionOwnership?: ProcessExecutionOwnership | null;
    /**
     * META-TOOL-01 §5：skill 启用集合覆盖（缺省按 agentInstanceId 读启用存储）。
     * 仅供无 agent 身份的系统派发方（时序触发器调度器）声明"哪些 skill 对
     * 本派发面启用"；常规调用方不得使用。
     */
    enabledSkillIdentifiersOverride?: readonly string[];
  }): PolicyWrapper => {
    const folderGrantStore = new FolderGrantStore({ baseDirectory: stateDirectory });
    const taskWorkspaceBoundary =
      input.workspaceRootPath === undefined
        ? workspaceBoundary
        : new WorkspaceBoundary(input.workspaceRootPath, {
            // 用户口径 A：本项目已授权的文件夹**扩展**本任务的工具边界。
            additionalRootsProvider: async () => {
              if (input.projectIdentifier === undefined) return [];
              const roots: string[] = [];
              /**
               * 2026-12-21（用户决策 13.5，多路径做实）：项目的**所有**文件夹
               * 都是工作区边界根（此前只有 folders[0] 一个根，其余文件夹
               * 名义在项目中、实际任何 agent 都进不去）。
               */
              if (options.projectWorkspaceRootsProvider !== undefined) {
                const projectRoots = await options
                  .projectWorkspaceRootsProvider(input.projectIdentifier)
                  .catch(() => [] as ReadonlyArray<string>);
                for (const root of projectRoots) {
                  if (typeof root === "string" && root.trim() !== "") roots.push(root);
                }
              }
              const outcome = await folderGrantStore.read(input.projectIdentifier);
              if (outcome.kind !== "valid") return roots;
              const nowIso = new Date().toISOString();
              for (const grant of outcome.collection.grants) {
                if (grant.isRevoked) continue;
                if (
                  grant.expiresAtIso !== null &&
                  Date.parse(grant.expiresAtIso) <= Date.parse(nowIso)
                ) {
                  continue;
                }
                roots.push(grant.normalizedRootPath);
              }
              return roots;
            },
          });
    const scopedPermission = resolveScopedPermissionOverride({
      document: scopedSettingsStore.getCached(),
      projectIdentifier: input.projectIdentifier ?? null,
      conversationIdentifier: input.conversationIdentifier ?? null,
    });
    let effectivePermissionProfileReference: PermissionProfileReference =
      currentPermissionProfileReference;
    if (scopedPermission?.permissionProfileId != null) {
      const isBuiltin = (["ponder", "assist", "devolve"] as const).includes(
        scopedPermission.permissionProfileId as "ponder" | "assist" | "devolve",
      );
      effectivePermissionProfileReference = isBuiltin
        ? {
            kind: "builtin",
            profileId: scopedPermission.permissionProfileId as "ponder" | "assist" | "devolve",
          }
        : { kind: "custom", profileId: scopedPermission.permissionProfileId };
    }
    /**
     * AUDIT-REPAIR-01 / 用户裁决（2026-11-09）：**每次工具执行前重新解析**。
     *
     * 上面的 `effectivePermissionProfileReference` 只是构造时快照；worker 可能在
     * 任务运行期间被收紧权限（切换权限组 / 项目或会话覆盖）。解析顺序与构造时
     * 完全一致（会话覆盖 > 项目覆盖 > 当前选择），只是把"读一次"改成"每次读"。
     */
    const resolveEffectivePermissionProfileReferenceNow =
      async (): Promise<PermissionProfileReference> => {
        const scopedPermissionNow = resolveScopedPermissionOverride({
          document: await scopedSettingsStore.read(),
          projectIdentifier: input.projectIdentifier ?? null,
          conversationIdentifier: input.conversationIdentifier ?? null,
        });
        if (scopedPermissionNow?.permissionProfileId != null) {
          const isBuiltinNow = (["ponder", "assist", "devolve"] as const).includes(
            scopedPermissionNow.permissionProfileId as "ponder" | "assist" | "devolve",
          );
          return isBuiltinNow
            ? {
                kind: "builtin",
                profileId: scopedPermissionNow.permissionProfileId as
                  | "ponder"
                  | "assist"
                  | "devolve",
              }
            : { kind: "custom", profileId: scopedPermissionNow.permissionProfileId };
        }
        /** 无作用域覆盖 ⇒ 读**当前**权限组选择（不是构造时的那个）。 */
        const currentSelection = await currentPermissionSelectionStore
          .readSelection()
          .then((selection) => selection?.selectedReference ?? null)
          .catch(() => null);
        return currentSelection ?? currentPermissionProfileReference;
      };
    const centralTaskOwnerAgentInstanceId = input.agentInstanceId ?? "worker-l3";
    const centralTaskSequenceId = "central-" + centralTaskOwnerAgentInstanceId;
    const centralTaskStore = new CentralTaskStore({ stateDirectory });
    const centralTaskClosureService = new CentralTaskClosureService({
      store: centralTaskStore,
    });
    const ensureCentralTaskSeed = async (): Promise<void> => {
      const seed = input.centralTaskSeed;
      if (seed === undefined) return;
      await ensureCentralTaskSeeded({
        store: centralTaskStore,
        ownerAgentInstanceId: centralTaskOwnerAgentInstanceId,
        sequenceId: centralTaskSequenceId,
        seed,
        nowIso: new Date().toISOString(),
      });
    };
    /**
     * TEMP-TOOL-01：临时工具处理器（本 wrapper 实例的内层派发回引用）。
     * 内层调用一律回走本实例 execute —— 每个步骤/基础工具各自重新裁决权限，
     * 临时工具不构成权限绕行。嵌套深度以 callId 标记计数，防 A→B→A 循环。
     */
    let policyWrapperInstance: PolicyWrapper | null = null;
    /**
     * TOOL-GROUP-01：本 agent 的有效工具面 = 任务分配子集 − 未启用 skill
     * 的临时工具 − 已启用 skill 声明替代的工具。提示词面与执行面共用
     * 这一份过滤结果（workerAllowedToolNames 同时驱动两者）。
     */
    const effectiveVisibility = computeEffectiveVisibleToolNames({
      candidateToolNames: [...input.allowedToolNames],
      temporaryToolDefinitions: temporaryToolExecutionSet.listExecutable(),
      skillConfigurations,
      enabledSkillIdentifiers: [
        ...(input.enabledSkillIdentifiersOverride ??
          skillActivationStore.getEnabledSnapshot(input.agentInstanceId)),
      ],
    });
    const effectiveAllowedToolNames = effectiveVisibility.visibleToolNames;
    const temporaryToolHandlers = new Map<
      string,
      (argumentsJson: string, callId: string) => Promise<ToolCallResult>
    >();
    for (const definition of temporaryToolExecutionSet.listExecutable()) {
      const identifier = definition.identifier;
      temporaryToolHandlers.set(identifier, async (argumentsJson, callId) => {
        const wrapper = policyWrapperInstance;
        if (wrapper === null) {
          return {
            kind: "error",
            callId,
            errorCode: "tool-execution-failed",
            errorMessage: "临时工具执行端口尚未就绪",
            isIdempotencyConfirmed: false,
          };
        }
        const nestedDepth = (callId.match(/\/inner:/g) ?? []).length;
        if (nestedDepth >= 8) {
          throw new DomainError("temp-tool-invalid", "临时工具嵌套调用深度超限（疑似循环引用）");
        }
        const innerResult = await temporaryToolExecutionSet.execute(
          identifier,
          argumentsJson,
          async (innerToolName, innerArgumentsJson) => {
            const result = await wrapper.execute(
              innerToolName,
              innerArgumentsJson,
              `${callId}/inner:${innerToolName}`,
              new AbortController().signal,
            );
            return result.kind === "success"
              ? { ok: true, outputText: result.outputText, isSideEffectFree: result.isSideEffectFree }
              : { ok: false, outputText: result.errorMessage, errorCode: result.errorCode };
          },
        );
        return {
          kind: "success",
          callId,
          outputText: innerResult.outputText,
          isSideEffectFree: false,
        };
      });
    }
    const mergedCustomToolHandlers = (() => {
      const merged = new Map(input.customToolHandlers ?? []);
      // TOOL-INDEX-01：索引查询处理器常驻（只读）；同名冲突不静默覆盖装配方意图
      for (const [toolName, handler] of toolIndexHandlers) {
        if (!merged.has(toolName)) merged.set(toolName, handler);
      }
      for (const [toolName, handler] of temporaryToolHandlers) {
        // 既有显式处理器优先（同名冲突不静默覆盖装配方意图）
        if (!merged.has(toolName)) merged.set(toolName, handler);
      }
      return merged.size === 0 ? input.customToolHandlers : merged;
    })();
    const policyWrapper = new PolicyWrapper({
      permissionDecider,
      registry,
      workspaceBoundary: taskWorkspaceBoundary,
      temporaryDirectoryPath,
      workerAllowedToolNames: effectiveAllowedToolNames,
      /**
       * 2026-11-21（用户裁决 A）：把**任务序列只读控制面**与**协作收件箱只读端口**
       * 接进工具执行上下文 —— `taskSequenceStatus` 是 Agent 读取"任务列表 + 待处理协作请求"
       * 的统一出口；不接线时该工具在生产路径恒报"控制面未装配"。
       */
      taskSequenceStatusController: sequenceStatusController,
      collaborationInboxReadPort,
      artifactManifestStore: new ArtifactManifestStore({ stateDirectory }),
      environmentProposalStore: new EnvironmentProposalStore({ stateDirectory }),
      /**
       * 二级详略 P1（2026-12-20）：缩略档服务 + 调用者层级解析 + 下探留痕。
       * 层级只读名册档案，不做任何假设；查不到 ⇒ null ⇒ 默认 original（安全侧）。
       *
       * 2026-12-21（V6 验收 P1-6）：mission 级持久 Worker
       * （`worker:mission-*`）在设计上是三级执行者（UTLA），但不在 Agent
       * 名册里，此前恒解析为 null ⇒ read-view 事件全部无层级、
       * 边界门禁（>=3 才生效）从不激活。按 UTLA 事实映射为 3 级：
       * 默认视图仍是 original（与 null 相同，不改变注入量），
       * 但事件留痕有真实层级、声明了 assignedFileList 的任务边界门禁生效。
       */
      fileViewService: new FileViewService({
        stateDirectory,
        contentRedactor: fileViewContentRedactor,
        onDiagnostic: reportFileViewCacheDiagnostic,
      }),
      resolveCallerHierarchyLevel: async (agentInstanceId: string) => {
        const profile = await new AgentProfileRegistry({ stateDirectory }).get(agentInstanceId);
        if (profile !== null) {
          return profile.hierarchyLevel;
        }
        return agentInstanceId.startsWith("worker:") ? 3 : null;
      },
      recordReadViewEvent: (event) =>
        new ReadViewEventLedger({ stateDirectory }).record(event),
      /**
       * 读侧边界门禁清单解析（L3+ readFile/listDirectory 共用；L1/L2 在工具侧不受门禁）：
       * 优先级 ① central seed 节点的显式 readableFileList → ② 序列 contextPack 非空 file 成员 →
       * ③ central seed 节点的旧 assignedFileList（向后兼容：旧单一 assignedFileList 视为可读清单）→ null。
       * 关键修复（V15）：contextPack 无 file 成员时**不再提前 return null**，继续落到 central seed 查询；
       * 全部来源均无声明才返回 null（未声明不收紧）。
       */
      resolveAssignedFileList: async (agentInstanceId: string) => {
        const taskIdentifier = input.taskIdentifier ?? null;
        if (taskIdentifier === null) {
          return null;
        }
        type CentralDocShape = {
          nodes: ReadonlyArray<{
            taskId: string;
            status: string;
            readableFileList?: ReadonlyArray<string>;
            assignedFileList?: ReadonlyArray<string>;
            externalReference?: string | null;
          }>;
        };
        let centralDocument: CentralDocShape | null = await centralTaskStore
          .read(agentInstanceId, "central-" + agentInstanceId)
          .catch(() => null);
        let directNode = centralDocument?.nodes.find(
          (candidate) => candidate.taskId === taskIdentifier,
        );
        // 运行时 owner 目录（worker:mission-*）与持久 agentInstanceId 不同名：按本 missionIdentifier 在一级目录名中匹配回退定位。
        if ((centralDocument === null || directNode === undefined) && input.missionIdentifier !== undefined) {
          const missionToken = input.missionIdentifier.replace(/[^A-Za-z0-9_-]/g, "_");
          const centralRoot = path.join(stateDirectory, "central-tasks");
          for (const ownerDir of await readdir(centralRoot).catch(() => [] as string[])) {
            if (missionToken !== "" && !ownerDir.includes(missionToken)) continue;
            const seqEntries = await readdir(path.join(centralRoot, ownerDir)).catch(() => [] as string[]);
            for (const seqDir of seqEntries) {
              try {
                const raw = JSON.parse(
                  await readFile(path.join(centralRoot, ownerDir, seqDir, "state.json"), "utf8"),
                ) as CentralDocShape;
                const candidateNode = raw?.nodes?.find((c) => c.taskId === taskIdentifier);
                if (raw !== null && Array.isArray(raw.nodes) && candidateNode !== undefined) {
                  centralDocument = raw;
                  directNode = candidateNode;
                  break;
                }
              } catch {
                // 跳过非文档目录
              }
            }
            if (directNode !== undefined) break;
          }
        }
        // closeCentralTask adjust 会归档原节点并建替代节点：沿 adjusted-from 引用链追到最新未归档节点，读到修订后清单。
        let effectiveNode = directNode;
        const visitedNodeIds = new Set<string>();
        while (effectiveNode !== undefined && effectiveNode.status === "adjusted") {
          if (visitedNodeIds.has(effectiveNode.taskId) || centralDocument === null) break;
          visitedNodeIds.add(effectiveNode.taskId);
          const fromRef = "adjusted-from:" + effectiveNode.taskId;
          const nextNode = centralDocument.nodes.find(
            (candidate) => candidate.externalReference === fromRef,
          );
          if (nextNode === undefined) break;
          effectiveNode = nextNode;
        }
        const hasLiveCentralNode = effectiveNode !== undefined && effectiveNode.status !== "adjusted";
        // central seed 闭包源仅在磁盘尚无该任务有效节点时回退使用；已有活节点（含 adjust 替代）以节点为准。
        const explicitReadable = hasLiveCentralNode
          ? effectiveNode?.readableFileList
          : input.centralTaskSeed?.readableFileList;
        if (explicitReadable !== undefined) {
          return [...explicitReadable];
        }
        const ownedSequences = await agentTaskSequenceStore.listAllSequences();
        for (const entry of ownedSequences) {
          if (entry.ownerAgentInstanceId !== agentInstanceId) {
            continue;
          }
          const node = entry.sequence.nodes.find(
            (candidate) => candidate.taskId === taskIdentifier,
          );
          if (node?.contextPack === undefined) {
            continue;
          }
          const fileMembers = node.contextPack.members
            .filter((member) => member.sourceKind === "file")
            .map((member) => member.memberIdentifier);
          if (fileMembers.length > 0) {
            return fileMembers;
          }
        }
        // adjust 替代节点若显式修订了 assignedFileList（未给 readableFileList），优先于旧 contextPack 生效。
        const isAdjustedReplacement =
          effectiveNode !== undefined &&
          typeof effectiveNode.externalReference === "string" &&
          effectiveNode.externalReference.startsWith("adjusted-from:");
        if (isAdjustedReplacement && effectiveNode?.assignedFileList !== undefined) {
          return [...effectiveNode.assignedFileList!];
        }
        const legacyAssigned = hasLiveCentralNode
          ? (effectiveNode?.assignedFileList ?? input.centralTaskSeed?.assignedFileList)
          : input.centralTaskSeed?.assignedFileList;
        if (legacyAssigned !== undefined) {
          return [...legacyAssigned];
        }
        return null;
      },
      /**
       * V18 P0：写侧边界范围解析（与读侧 `resolveAssignedFileList` 刻意分开）：
       * - 写范围只看 `executionPath`（目录子树）与 `assignedFileList`（可写清单）——
       *   **绝不读 `readableFileList`**（`central-task-store.ts` 注释明确读清单不作写边界依据）；
       * - 与读门禁同构：优先读磁盘 central-task 有效节点并沿 `adjusted-from` 链追到最新节点；
       *   磁盘尚无该任务节点时回退 `input.centralTaskSeed`；
       * - `hasCentralTask`：找到持久化有效节点，或本任务带 `centralTaskSeed` ⇒ true；
       *   纯测试替身/Lite 路径（无 central 节点且无 seed）返回 `hasCentralTask: false`（不收紧）；
       * - adjust 替代节点若未带 `assignedFileList` 或未带 `executionPath`（旧存储可能未继承），
       *   沿链向原节点回退取值以继承未变更的写边界；显式给定则覆盖；
       * - 存储损坏抛错不在此吞掉（fail-closed 让写调用失败，不静默当无 central-task）。
       */
      resolveTaskWriteScope: async (agentInstanceId: string) => {
        const taskIdentifier = input.taskIdentifier ?? null;
        if (taskIdentifier === null) return { hasCentralTask: false };
        type WriteCentralDocShape = {
          nodes: ReadonlyArray<{
            taskId: string;
            status: string;
            assignedFileList?: ReadonlyArray<string>;
            executionPath?: string;
            externalReference?: string | null;
          }>;
        };
        let doc: WriteCentralDocShape | null = await centralTaskStore.read(
          agentInstanceId,
          "central-" + agentInstanceId,
        );
        let directNode = doc?.nodes.find((candidate) => candidate.taskId === taskIdentifier);
        if ((doc === null || directNode === undefined) && input.missionIdentifier !== undefined) {
          const missionToken = input.missionIdentifier.replace(/[^A-Za-z0-9_-]/g, "_");
          const centralRoot = path.join(stateDirectory, "central-tasks");
          for (const ownerDir of await readdir(centralRoot).catch(() => [] as string[])) {
            if (missionToken !== "" && !ownerDir.includes(missionToken)) continue;
            const seqEntries = await readdir(path.join(centralRoot, ownerDir)).catch(() => [] as string[]);
            for (const seqDir of seqEntries) {
              try {
                const raw = JSON.parse(
                  await readFile(path.join(centralRoot, ownerDir, seqDir, "state.json"), "utf8"),
                ) as WriteCentralDocShape;
                const candidateNode = raw?.nodes?.find((c) => c.taskId === taskIdentifier);
                if (raw !== null && Array.isArray(raw.nodes) && candidateNode !== undefined) {
                  doc = raw;
                  directNode = candidateNode;
                  break;
                }
              } catch {
                // 跳过非文档目录
              }
            }
            if (directNode !== undefined) break;
          }
        }
        const chain: Array<NonNullable<typeof directNode>> = [];
        let currentNode = directNode;
        const seenNodeIds = new Set<string>();
        while (currentNode !== undefined) {
          chain.push(currentNode);
          if (currentNode.status !== "adjusted") break;
          if (seenNodeIds.has(currentNode.taskId) || doc === null) break;
          seenNodeIds.add(currentNode.taskId);
          const fromRef = "adjusted-from:" + currentNode.taskId;
          const nextNode = doc.nodes.find((candidate) => candidate.externalReference === fromRef);
          if (nextNode === undefined) break;
          currentNode = nextNode;
        }
        const effectiveNode = currentNode;
        const hasLiveCentralNode = effectiveNode !== undefined && effectiveNode.status !== "adjusted";
        const hasSeedForTask =
          input.centralTaskSeed !== undefined && input.centralTaskSeed.taskId === taskIdentifier;
        if (effectiveNode === undefined && !hasSeedForTask) {
          return { hasCentralTask: false };
        }
        const execFromChain = [...chain]
          .reverse()
          .map((node) => node.executionPath)
          .find((value): value is string => typeof value === "string" && value.trim() !== "");
        const assignedFromChain = [...chain]
          .reverse()
          .map((node) => node.assignedFileList)
          .find((value): value is ReadonlyArray<string> => value !== undefined);
        const executionPath = hasLiveCentralNode
          ? execFromChain
          : (execFromChain ?? input.centralTaskSeed?.executionPath);
        const writableFileList = hasLiveCentralNode
          ? (effectiveNode?.assignedFileList !== undefined
              ? effectiveNode.assignedFileList
              : assignedFromChain)
          : (input.centralTaskSeed?.assignedFileList ?? assignedFromChain);
        return {
          hasCentralTask: true,
          ...(executionPath === undefined || executionPath.trim() === ""
            ? {}
            : { executionPath: executionPath.trim() }),
          ...(writableFileList === undefined ? {} : { writableFileList: [...writableFileList] }),
        };
      },
      submitTieredAuthorizationRequest: async (tieredInput: {
        authorizationIdentifier: string;
        capability: string;
        intentSummary: string;
        commands: readonly string[];
        sources: readonly string[];
        installRoot: string;
        networkEndpoints: readonly string[];
        estimatedBytes: number;
        estimatedDurationSeconds: number;
        risk: "low" | "medium" | "high";
        isReversible: boolean;
        requiresAdministrator: boolean;
        rollback: string;
        evidenceRequirements: readonly string[];
      }) => {
        const store = new TieredAuthorizationStore({ stateDirectory });
        const coordinator = new TieredAuthorizationCoordinator({ store });
        return await coordinator.submitRequest({
          ...tieredInput,
          requestIdentifier: "tiered-" + randomUUID(),
          requestingAgentInstanceIdentifier: input.agentInstanceId ?? "worker-l3",
        });
      },
      replyToTaskPublisher: async (closureInput) => {
        await ensureCentralTaskSeed();
        /**
         * 二级详略 P3（R6 回传收敛）：产出文件引用由装配层现场对账生成
         * （FileViewService 哈希对账），不接受模型自述的 hash；文件缺失
         * 或不可读 ⇒ fail-closed 报错（不虚报产物）。
         */
        let producedFileReferences:
          | Array<{ path: string; contentHash: string }>
          | undefined;
        if (closureInput.producedFiles !== undefined) {
          const fileViewService = new FileViewService({
            stateDirectory,
            contentRedactor: fileViewContentRedactor,
            onDiagnostic: reportFileViewCacheDiagnostic,
          });
          const workspaceRoot = taskWorkspaceBoundary.getWorkspaceRoot();
          producedFileReferences = [];
          for (const producedPath of closureInput.producedFiles) {
            const resolved = await taskWorkspaceBoundary.resolveWithinWorkspace(producedPath);
            const document = await fileViewService.getOrBuild(resolved);
            const relativePath = path
              .relative(workspaceRoot, resolved)
              .split(path.sep)
              .join("/");
            producedFileReferences.push({
              path: relativePath,
              contentHash: document.contentHash,
            });
          }
        }
        const result = await centralTaskClosureService.replyToTaskPublisher({
          ownerAgentInstanceId: centralTaskOwnerAgentInstanceId,
          sequenceId: centralTaskSequenceId,
          expectedRevision: closureInput.expectedRevision,
          taskId: closureInput.taskId,
          summary: closureInput.summary,
          status: closureInput.status,
          ...(closureInput.reason === undefined ? {} : { reason: closureInput.reason }),
          ...(producedFileReferences === undefined
            ? {}
            : { producedFileReferences }),
        });
        return { reply: result.reply, revision: result.document.revision };
      },
      closeCentralTask: async (closureInput) => {
        await ensureCentralTaskSeed();
        const result = await centralTaskClosureService.closeCentralTask({
          ownerAgentInstanceId: centralTaskOwnerAgentInstanceId,
          sequenceId: centralTaskSequenceId,
          expectedRevision: closureInput.expectedRevision,
          request: {
            taskSequenceId: centralTaskSequenceId,
            ownerAgentInstanceId: centralTaskOwnerAgentInstanceId,
            centerTaskId: closureInput.taskId,
            expectedRevision: closureInput.expectedRevision,
            closureMode: closureInput.closureMode,
            ...(closureInput.closureIdentifier === undefined
              ? {}
              : { closureIdentifier: closureInput.closureIdentifier }),
            summary: closureInput.summary,
            publisherReplyIdentifier: closureInput.publisherReplyIdentifier,
            ...(closureInput.deferredPosition === undefined
              ? {}
              : { deferredPosition: closureInput.deferredPosition }),
            ...(closureInput.blockReason === undefined
              ? {}
              : { blockReason: closureInput.blockReason }),
            ...(closureInput.adjustedTask === undefined
              ? {}
              : {
                  adjustedTask: {
                    title: closureInput.adjustedTask.title,
                    content: closureInput.adjustedTask.content,
                    reason: closureInput.adjustedTask.reason,
                    ...(closureInput.adjustedTask.acceptanceCriteria === undefined
                      ? {}
                      : {
                          acceptanceCriteria: [
                            ...closureInput.adjustedTask.acceptanceCriteria,
                          ],
                        }),
                    ...(closureInput.adjustedTask.assignedFileList === undefined
                      ? {}
                      : {
                          assignedFileList: [
                            ...closureInput.adjustedTask.assignedFileList,
                          ],
                        }),
                    ...(closureInput.adjustedTask.readableFileList === undefined
                      ? {}
                      : {
                          readableFileList: [
                            ...closureInput.adjustedTask.readableFileList,
                          ],
                        }),
                    ...(closureInput.adjustedTask.executionPath === undefined
                      ? {}
                      : { executionPath: closureInput.adjustedTask.executionPath }),
                  },
                }),
          },
        });
        return { closure: result.closure, revision: result.document.revision };
      },
      runInstalledEnvironmentCommand: async (commandInput) => {
        const proposalStore = new EnvironmentProposalStore({ stateDirectory });
        const record = await proposalStore.get(
          commandInput.proposalIdentifier,
          input.projectIdentifier ?? "workspace",
        );
        if (record === null || record.status !== "approved" || record.installationPlan === null) {
          throw new Error("拒绝执行：环境未获批准。");
        }
        const projectRootForCommand =
          input.workspaceRootPath ?? taskWorkspaceBoundary.getWorkspaceRoot();
        const installedRoot = path.resolve(
          projectRootForCommand,
          record.installationPlan.installRoot,
        );
        const environmentIdentifier =
          "installed-" + commandInput.proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
        const executablePath =
          process.platform === "win32"
            ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe")
            : "/bin/sh";
        if (!executionEnvironmentRegistry.has(environmentIdentifier)) {
          executionEnvironmentRegistry.register({
            environmentIdentifier,
            toolchainVersion: "agent-installed-environment",
            executableIdentifiers: { installer: executablePath },
            allowedInputProjectRelativePrefixes: ["."],
            allowedOutputProjectRelativePrefixes: ["."],
            allowedAbsoluteWorkingDirectories: [installedRoot],
            resourcePolicy: {
              maximumCpuMilliseconds: 300_000,
              maximumMemoryBytes: 512 * 1024 * 1024,
              maximumProcessCount: 8,
              maximumDiskBytes: 512 * 1024 * 1024,
            },
            isNetworkAllowed: false,
          });
        }
        const runner = new ProcessExecutionInstallRunner({
          controller: input.processExecutionController ?? processExecutionController,
          ownership: input.processExecutionOwnership ?? {
            projectIdentifier: input.projectIdentifier ?? "workspace",
            agentInstanceIdentifier: input.agentInstanceId,
            missionIdentifier: input.missionIdentifier ?? null,
            taskIdentifier: input.taskIdentifier ?? null,
            attemptNumber: 1,
            authorizationRevision: 1,
          },
          environmentIdentifier,
          executableIdentifier: "installer",
        });
        return await new InstalledEnvironmentCommandRunner({
          store: proposalStore,
          runner,
          stateDirectory,
        }).run({
          proposalIdentifier: commandInput.proposalIdentifier,
          projectIdentifier: input.projectIdentifier ?? "workspace",
          projectRootPath: input.workspaceRootPath ?? taskWorkspaceBoundary.getWorkspaceRoot(),
          command: commandInput.command,
          ...(commandInput.timeoutMilliseconds === undefined
            ? {}
            : { timeoutMilliseconds: commandInput.timeoutMilliseconds }),
        });
      },
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.missionIdentifier === undefined
        ? {}
        : { missionIdentifier: input.missionIdentifier }),
      /** REPAIR（T07E-04）：把任务链预算透传给策略包装层（未传则不生效）。 */
      ...(input.taskChainCumulativeBudget === undefined
        ? {}
        : { taskChainCumulativeBudget: input.taskChainCumulativeBudget }),
      ...(input.taskChainIdentifier === undefined
        ? {}
        : { taskChainIdentifier: input.taskChainIdentifier }),
      ...(mergedCustomToolHandlers === undefined
        ? {}
        : { customToolHandlers: mergedCustomToolHandlers }),
      /** TEMP-TOOL-01：同名工具兜底顺序（无配置返回 null，行为完全不变）。 */
      toolFallbackOrderProvider: (toolName) =>
        temporaryToolExecutionSet.fallbackOrderFor(toolName),
      nowUnixSeconds: () => Math.floor(Date.now() / 1000),
      getCurrentMode: () => modeMachine.getCurrentMode(),
      auditSink: undefined,
      backupServicePort: backupVault,
      vault: backupVault,
      deletionController: backupDeletionController,
      requestingAgentInstanceId: input.agentInstanceId,
      protectedStoragePolicy,
      sensitiveContentAccessPolicy,
      /** SENSITIVE-VIEW-01：打码保险库（命中敏感内容 ⇒ 占位符，不再整体拒绝）。 */
      sensitivePlaceholderVault,
      /** SEC-02-03（2026-10-28）：生产装配要求敏感策略存在，缺失即拒绝读取。 */
      requireSensitiveContentPolicy: true,
      readSuppressionLedger,
      /**
       * V2-T2（2026-12-20）：检索/Git 只读视图的本地策略引擎必须跟任务工作区走 ——
       * 共享引擎绑定启动工作区，多项目任务根下 assertPonderReadonlyFilePath 全拒，
       * searchProjectText 静默「未找到匹配」（gitReadonlyView 同理）。
       */
      localToolPolicyEngine:
        input.workspaceRootPath === undefined
          ? localToolPolicyEngine
          : new LocalToolPolicyEngine({
              workspaceBoundary: taskWorkspaceBoundary,
              protectedStoragePolicy,
            }),
      ponderGitRepositoryPath: taskWorkspaceBoundary.getWorkspaceRoot(),
      evidenceBundleBuilder,
      factVerificationClaimIdentifier: input.factVerificationClaimIdentifier,
      /** EXEC-01-04：受控进程执行（控制器 + 归属）透传到内置工具执行上下文。 */
      processExecutionController: input.processExecutionController ?? null,
      processExecutionOwnership: input.processExecutionOwnership ?? null,
      onProducedArtifacts: async (artifacts) => {
        if (input.missionIdentifier === undefined || input.taskIdentifier === undefined) return;
        for (const artifact of artifacts) {
          await artifactRecordStore.register({
            projectIdentifier: input.projectIdentifier ?? "workspace",
            missionIdentifier: input.missionIdentifier,
            taskIdentifier: input.taskIdentifier,
            sourceAgentInstanceId: input.agentInstanceId,
            artifactType: artifact.artifactType,
            displayName: artifact.displayName,
            location: artifact.path,
          }).catch(() => undefined);
        }
      },
      workWindowGateProvider:
        input.missionIdentifier === undefined
          ? undefined
          : async () => {
              const workWindowRules = await projectWorkWindowStore.readRules(
                input.projectIdentifier ?? undefined,
              );
              const decision = evaluateWorkWindowGate({
                gatePoint: "tool-execution",
                nowIso: new Date().toISOString(),
                rules: workWindowRules,
                pauseReasonState: createPauseReasonState(),
              });
              return decision.kind === "allow"
                ? { isAllowed: true, reason: decision.reason }
                : { isAllowed: false, reason: decision.reason };
            },
      installationGateGuard,
      taskExecutionId: input.taskExecutionId,
      /**
       * E2E-01-03 S1：把"读取时基线 → 写入前比对"接进产品工具路径。
       * 状态目录由装配层掌握，故在此构造（与 readSuppressionLedger 同一注入方式）。
       */
      agentEditIntentGuard,
      configurablePermissionPolicyEngine: input.useConfigurablePermissionProfileEngine
        ? configurablePermissionPolicyEngine
        : null,
      currentPermissionProfileReference: input.useConfigurablePermissionProfileEngine
        ? effectivePermissionProfileReference
        : null,
      /**
       * AUDIT-REPAIR-01（2026-11-09）：把"每次执行前重新解析"接进策略包装层。
       * 只在可配置权限引擎生效时给出（旧 PermissionDecider 路径不受影响）。
       */
      resolveCurrentPermissionProfileReference: input.useConfigurablePermissionProfileEngine
        ? resolveEffectivePermissionProfileReferenceNow
        : null,
    });
    policyWrapperInstance = policyWrapper;
    return policyWrapper;
  };

  /**
   * SENSE-01：command 感知适配器的受控命令执行端口。
   * 每次起命令都走 `PolicyWrapper("processExecution")`（权限能力 process.execute-sandboxed /
   * process.read 裁决）→ `ProcessExecutionController`（环境/可执行标识白名单 + 沙箱后端 +
   * 超时与输出敏感扫描），绝无宿主直 exec 旁路。权限为 ask/deny 或沙箱不可用均如实失败并记入订阅 lastError。
   */
  const SENSE_PROCESS_PRINCIPAL_ID = "system:sense-source";
  const senseProcessPolicyWrappers = new Map<string, PolicyWrapper>();
  const getSenseProcessPolicyWrapper = (projectIdentifier: string): PolicyWrapper => {
    const cached = senseProcessPolicyWrappers.get(projectIdentifier);
    if (cached !== undefined) return cached;
    const wrapper = createPolicyWrapperForAgent({
      agentInstanceId: SENSE_PROCESS_PRINCIPAL_ID,
      allowedToolNames: new Set(["processExecution"]),
      factVerificationClaimIdentifier: null,
      taskExecutionId: null,
      useConfigurablePermissionProfileEngine: true,
      ...(options.workspaceRootPath === undefined
        ? {}
        : { workspaceRootPath: options.workspaceRootPath }),
      projectIdentifier,
      processExecutionController,
      processExecutionOwnership: {
        projectIdentifier,
        agentInstanceIdentifier: SENSE_PROCESS_PRINCIPAL_ID,
        missionIdentifier: null,
        taskIdentifier: "sense-source-poll",
        attemptNumber: 1,
        authorizationRevision: 1,
      },
    });
    senseProcessPolicyWrappers.set(projectIdentifier, wrapper);
    return wrapper;
  };
  const commandSenseRunner: CommandSenseRunner = async (request, runContext) => {
    const wrapper = getSenseProcessPolicyWrapper(request.projectIdentifier);
    const signal = runContext?.signal ?? new AbortController().signal;
    const startResult = await wrapper.execute(
      "processExecution",
      JSON.stringify({
        action: "start",
        environmentIdentifier: request.environmentIdentifier,
        executableIdentifier: request.executableIdentifier,
        arguments: [...request.arguments],
        workingDirectory: request.workingDirectory,
        timeoutMilliseconds: request.timeoutMilliseconds,
        idempotencyKey: `sense-cmd-${randomUUID()}`,
      }),
      `sense-cmd-start-${randomUUID()}`,
      signal,
    );
    if (startResult.kind !== "success") {
      throw new DomainError(
        "sense-source-read-failed",
        `感知命令未获准启动：${startResult.errorMessage}`,
      );
    }
    const started = JSON.parse(startResult.outputText) as { readonly executionId: string };
    const deadlineMs = Date.now() + request.timeoutMilliseconds + 10_000;
    const terminalStatuses = new Set([
      "succeeded",
      "failed",
      "cancelled",
      "timed-out",
      "unknown",
      "rejected",
    ]);
    let finalStatus: { readonly status: string; readonly exitCode: number | null } | null = null;
    while (Date.now() < deadlineMs) {
      if (signal.aborted) {
        throw new DomainError("provider-cancelled", "感知命令读取被取消");
      }
      const statusResult = await wrapper.execute(
        "processExecution",
        JSON.stringify({ action: "status", executionId: started.executionId }),
        `sense-cmd-status-${randomUUID()}`,
        signal,
      );
      if (statusResult.kind !== "success") {
        throw new DomainError(
          "sense-source-read-failed",
          `感知命令状态查询失败：${statusResult.errorMessage}`,
        );
      }
      const status = JSON.parse(statusResult.outputText) as {
        readonly status: string;
        readonly exitCode: number | null;
      };
      if (terminalStatuses.has(status.status)) {
        finalStatus = status;
        break;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    }
    if (finalStatus === null) {
      await wrapper
        .execute(
          "processExecution",
          JSON.stringify({
            action: "cancel",
            executionId: started.executionId,
            reason: "感知命令轮询超时",
          }),
          `sense-cmd-cancel-${randomUUID()}`,
          new AbortController().signal,
        )
        .catch(() => undefined);
      throw new DomainError("sense-source-read-failed", "感知命令轮询状态超时未完成");
    }
    const readStreamText = async (stream: "stdout" | "stderr"): Promise<string> => {
      const readResult = await wrapper.execute(
        "processExecution",
        JSON.stringify({
          action: "readOutput",
          executionId: started.executionId,
          stream,
          fromCursorBytes: 0,
          maximumBytes: 65_536,
        }),
        `sense-cmd-read-${randomUUID()}`,
        signal,
      );
      if (readResult.kind !== "success") {
        throw new DomainError(
          "sense-source-read-failed",
          `感知命令输出读取失败：${readResult.errorMessage}`,
        );
      }
      return (JSON.parse(readResult.outputText) as { readonly text: string }).text;
    };
    const stdoutText = await readStreamText("stdout");
    const stderrText = await readStreamText("stderr");
    if (finalStatus.status !== "succeeded" || finalStatus.exitCode !== 0) {
      throw new DomainError(
        "sense-source-read-failed",
        `感知命令未成功（status=${finalStatus.status}, exitCode=${String(finalStatus.exitCode)}）：${stderrText.slice(0, 200)}`,
      );
    }
    return { stdout: stdoutText, stderr: stderrText, exitCode: finalStatus.exitCode ?? 0 };
  };
  /**
   * SENSE-02 http-poll 默认网络出口（「网络出口由宿主裁决」）：
   * 出站前先读当前权限组快照检查 `network.read` 能力——`allow` 才发起请求；`ask`/`deny` 直接拒绝
   * （不静默绕过 network.read 默认 ask 的后台网络访问）。宿主可用 `senseHttpFetcher` 整体覆盖出口。
   * 底层 fetch 由 `senseHttpFetchImplementation` 注入（缺省全局 fetch），带超时、禁自动跟随重定向
   * 与流式字节上限读取（超 `maximumResponseBytes` 即取消流并截断）。
   */
  const defaultHttpFetchImplementation = options.senseHttpFetchImplementation ?? fetch;
  const defaultHostHttpFetcher: SenseHttpFetcher = async (request) => {
    const projectIdentifier = request.projectIdentifier ?? options.projectIdentifier ?? "workspace";
    const profileReference =
      (await resolveCurrentScopedProfileReference({
        scope: "project",
        identifier: projectIdentifier,
      }).catch(() => null)) ?? currentPermissionProfileReference;
    const profileSnapshot = await configurablePermissionPolicyEngine.readProfileSnapshot(profileReference);
    const networkReadDecision = profileSnapshot.capabilityDecisions["network.read"] ?? "deny";
    if (networkReadDecision !== "allow") {
      throw new DomainError(
        "sense-source-read-failed",
        `http-poll 网络出口未获 network.read 权限放行（当前裁决 ${networkReadDecision}）；如需后台轮询请调整权限组或由宿主注入已裁决的 hostFetcher`,
      );
    }

    const timeoutController = new AbortController();
    const timeoutTimer = setTimeout(() => {
      timeoutController.abort(new Error("http-poll-timeout"));
    }, request.timeoutMilliseconds);
    timeoutTimer.unref?.();
    const signal = AbortSignal.any([request.signal, timeoutController.signal]);
    try {
      const response = await defaultHttpFetchImplementation(request.url, {
        method: request.method,
        headers: { ...request.headers },
        ...(request.body === undefined ? {} : { body: request.body }),
        signal,
        /** 防跳转到宿主未声明的其它端点 */
        redirect: "error",
      });
      if (response.status < 200 || response.status >= 300) {
        if (response.body !== null) {
          await response.body.cancel().catch(() => undefined);
        }
        return { status: response.status, bodyText: "", truncated: false };
      }
      if (response.body === null) {
        const buffer = Buffer.from(await response.arrayBuffer());
        return {
          status: response.status,
          bodyText: buffer.subarray(0, request.maximumResponseBytes).toString("utf8"),
          truncated: buffer.byteLength > request.maximumResponseBytes,
        };
      }
      const reader = response.body.getReader();
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let truncated = false;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value === undefined || value.byteLength === 0) continue;
          const remaining = request.maximumResponseBytes - totalBytes;
          if (value.byteLength > remaining) {
            const takeBytes = Math.max(0, Math.min(remaining, value.byteLength));
            chunks.push(Buffer.from(value.subarray(0, takeBytes)));
            totalBytes += takeBytes;
            truncated = true;
            break;
          }
          chunks.push(Buffer.from(value));
          totalBytes += value.byteLength;
        }
      } finally {
        if (truncated) await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      const merged = Buffer.concat(chunks, totalBytes);
      return {
        status: response.status,
        bodyText: merged.toString("utf8"),
        truncated,
      };
    } catch (error) {
      if (timeoutController.signal.aborted) {
        throw new DomainError(
          "sense-source-read-failed",
          `http-poll 请求超时（${String(request.timeoutMilliseconds)}ms）`,
        );
      }
      throw error;
    } finally {
      clearTimeout(timeoutTimer);
    }
  };
  const monitoringAgentBridge = options.monitoringAgentDeliveryBridge;
  const senseManager = new SenseSourceManager({
    stateDirectory: options.stateDirectory,
    commandRunner: commandSenseRunner,
    hostFetcher: options.senseHttpFetcher ?? defaultHostHttpFetcher,
    fileWatchAccessPorts: createFileWatchAccessPorts({
      protectedStoragePolicy,
      sensitiveContentAccessPolicy,
    }),
    resolveWorkspaceRoot: async (projectIdentifier) => {
      if (options.projectWorkspaceRootsProvider !== undefined) {
        const roots = await options
          .projectWorkspaceRootsProvider(projectIdentifier)
          .catch(() => [] as ReadonlyArray<string>);
        const firstRoot = roots[0];
        if (firstRoot !== undefined && firstRoot.trim() !== "") return firstRoot;
      }
      return options.workspaceRootPath ?? process.cwd();
    },
    bubbleDelivery: async (bubbleInput) => {
      await new MonitoringMessageStore({ stateDirectory: options.stateDirectory }).append({
        messageIdentifier: bubbleInput.messageIdentifier,
        projectIdentifier: bubbleInput.projectIdentifier,
        sourceToolIdentifier: `sense:${bubbleInput.sourceId}`,
        triggerEvent: "on-schedule",
        label: bubbleInput.label,
        text: bubbleInput.text,
        occurredAtIso: bubbleInput.occurredAtIso,
      });
    },
    ...(monitoringAgentBridge === undefined
      ? {}
      : {
          agentTurnDelivery: async (turnInput) => {
            await monitoringAgentBridge({
              projectIdentifier: turnInput.projectIdentifier,
              agentInstanceId: turnInput.agentInstanceId,
              prompt: turnInput.prompt,
              idempotencyKey: turnInput.idempotencyKey,
            });
          },
        }),
    alertSink: async (alert) => {
      await new MonitoringAlertStore({ stateDirectory: options.stateDirectory }).append({
        alertIdentifier: alert.alertIdentifier,
        sourceToolIdentifier: `sense:${alert.sourceId}`,
        triggerEvent: "on-schedule",
        targetToolName: "sense_source",
        errorMessage: alert.errorMessage,
        triggerDisabled: false,
        occurredAtIso: alert.occurredAtIso,
      });
    },
  });
  for (const sourceDefinition of options.senseCommandSources ?? []) {
    senseManager.registerCommandSource(sourceDefinition);
  }
  for (const sourceDefinition of options.senseFileWatchSources ?? []) {
    senseManager.registerFileWatchSource(sourceDefinition);
  }
  for (const sourceDefinition of options.senseHttpPollSources ?? []) {
    senseManager.registerHttpPollSource(sourceDefinition);
  }
  await runOrDeferStartupStep(async () => { await senseManager.restorePersistedSubscriptions(); });
  await runOrDeferStartupStep(() => { senseManager.startBackgroundTimer(); });
  senseHolder.current = senseManager;

  /**
   * META-TOOL-01 §5（触发器时序联动）：on-schedule / on-event 调度器装配。
   *
   * 无调用方上下文 ⇒ 触发失败无人可抛，一律进诊断观测口（与 DIAG-01 同开关，
   * 缺省关）；onError=fail 的触发器首次失败后停用（不静默重试坏触发器）。
   * 内层派发回走 PolicyWrapper.execute —— 时序触发不构成权限绕行：
   * 调度器以系统身份持有"全部时序触发目标"的允许集，声明了时序触发器的
   * skill 视为对调度面启用；目标是其他未启用 skill 的工具 ⇒ 执行拒绝并
   * 如实进观测口（fail-closed）。
   */
  const scheduledTriggerEntries = TemporaryToolTriggerScheduler.listScheduledTriggers(
    temporaryToolExecutionSet.listExecutable(),
  );
  let temporaryToolTriggerScheduler: TemporaryToolTriggerScheduler | null = null;
  if (scheduledTriggerEntries.length > 0) {
    const schedulerPolicyWrapper = createPolicyWrapperForAgent({
      agentInstanceId: "system:temp-tool-scheduler",
      allowedToolNames: new Set(
        scheduledTriggerEntries.map((entry) => entry.trigger.toolName),
      ),
      factVerificationClaimIdentifier: null,
      taskExecutionId: null,
      useConfigurablePermissionProfileEngine: true,
      missionIdentifier: "temp-tool-scheduler",
      taskIdentifier: "scheduled-trigger",
      enabledSkillIdentifiersOverride: [
        ...new Set(
          scheduledTriggerEntries
            .map((entry) => entry.definition.sourceSkillIdentifier)
            .filter((identifier): identifier is string => typeof identifier === "string"),
        ),
      ],
    });
    temporaryToolTriggerScheduler = new TemporaryToolTriggerScheduler({
      definitions: temporaryToolExecutionSet.listExecutable(),
      dispatchInner: async (toolName, argumentsJson) => {
        const result = await schedulerPolicyWrapper.execute(
          toolName,
          argumentsJson,
          `scheduler/${randomUUID()}`,
          new AbortController().signal,
        );
        return result.kind === "success"
          ? {
              ok: true,
              outputText: result.outputText,
              isSideEffectFree: result.isSideEffectFree,
            }
          : { ok: false, outputText: result.errorMessage, errorCode: result.errorCode };
      },
      eventSourcePort: options.temporaryToolEventSourcePort,
      /**
       * 监控投递口（2026-12-14 P2，用户裁决的分类规则）：
       * - mode="user"：成功结果原文落监控消息存储（项目相关 → 会话气泡，带来源小标）；
       * - mode="agent"：经门面注入的回灌桥提交 agent 回合（经 agent 处理后再决定是否
       *   汇报）；桥未装配 ⇒ 记软件端告警（fail-closed，结果绝不静默丢弃）。
       */
      deliverySink: async (entry) => {
        if (entry.delivery.mode === "user") {
          await new MonitoringMessageStore({ stateDirectory: options.stateDirectory }).append({
            messageIdentifier:
              `monitoring:${entry.toolIdentifier}:${entry.event}:` +
              `${entry.targetToolName}:${entry.occurredAtIso}`,
            projectIdentifier: entry.delivery.projectIdentifier,
            sourceToolIdentifier: entry.toolIdentifier,
            triggerEvent: entry.event,
            label: entry.delivery.label ?? entry.toolIdentifier,
            text: entry.outputText,
            occurredAtIso: entry.occurredAtIso,
          });
          return;
        }
        if (options.monitoringAgentDeliveryBridge === undefined) {
          throw new DomainError(
            "temp-tool-delivery-unavailable",
            `临时工具 ${entry.toolIdentifier} 声明了 agent 投递，但未装配 agent 回灌桥`,
          );
        }
        await options.monitoringAgentDeliveryBridge({
          projectIdentifier: entry.delivery.projectIdentifier,
          agentInstanceId: entry.delivery.agentInstanceId ?? null,
          prompt:
            `【监控结果】来源：${entry.delivery.label ?? entry.toolIdentifier}` +
            `（${entry.event} → ${entry.targetToolName}）。\n\n${entry.outputText}\n\n` +
            "请判断是否需要向用户汇报；需要时用平常的回复口径说明，不需要则不必回复。",
          idempotencyKey:
            `monitoring-agent:${entry.toolIdentifier}:${entry.event}:` +
            `${entry.targetToolName}:${entry.occurredAtIso}`,
        });
      },
      /**
       * 失败 = 软件端告警（P2 用户裁决）：**一律**落监控告警存储（待处理中心数据源），
       * 不再挂在诊断采集开关上；诊断采集开启时照旧写诊断事件。
       */
      failureSink: (entry) => {
        void new MonitoringAlertStore({ stateDirectory: options.stateDirectory })
          .append({
            alertIdentifier:
              `temp-tool-trigger-failure:${entry.toolIdentifier}:${entry.event}:` +
              `${entry.targetToolName}:${entry.occurredAtIso}`,
            sourceToolIdentifier: entry.toolIdentifier,
            triggerEvent: entry.event,
            targetToolName: entry.targetToolName,
            errorMessage: entry.errorMessage,
            triggerDisabled: entry.triggerDisabled,
            occurredAtIso: entry.occurredAtIso,
          })
          .catch(() => undefined);
        if (options.isDiagnosticCollectionEnabled !== true) return;
        void new DiagnosticEventStore({ baseDirectory: options.stateDirectory })
          .append({
            observeEventVersion: 1,
            eventType: "diagnostic",
            recordedAtIso: entry.occurredAtIso,
            sourceAgentInstanceId: "temp-tool-scheduler",
            missionIdentifier: null,
            taskIdentifier: null,
            requestIdentifier:
              `temp-tool-trigger-failure:${entry.toolIdentifier}:${entry.event}:` +
              `${entry.targetToolName}:${entry.occurredAtIso}`,
            requestRevision: 1,
            origin: { kind: "system" },
            errorCode: "temp-tool-trigger-failure",
            stage: "tool",
            severity: "warning",
            component: "temporary-tools",
            messageText:
              `临时工具 ${entry.toolIdentifier} 的 ${entry.event} 触发器派发 ` +
              `${entry.targetToolName} 失败：${entry.errorMessage}` +
              (entry.triggerDisabled ? "（触发器已停用）" : ""),
            recoveryState: "unknown",
            classification: "deterministic-fact",
            chain: {
              rootErrorCode: "temp-tool-trigger-failure",
              wrapperErrorCodes: [],
            },
          })
          .catch(() => undefined);
      },
    });
    /**
     * 定义含 on-event 但未装配事件源端口 ⇒ start 抛错 ⇒ 启动 fail-closed
     * （不静默丢弃事件订阅）。on-schedule 触发器自此真实走宿主时钟。
     */
    await runOrDeferStartupStep(() => { temporaryToolTriggerScheduler?.start(); });
  }

  /**
   * OBS-01／PERF-01-02（2026-11-08，第 83 轮）：**把性能采集接进生产装配**。
   *
   * 此前该链路从未接线：`perfSampleSink` 只在 `runtime/tool-loop.ts` 声明、只有测试传过，
   * `PerfEventStore` 在生产里只被构造用于**查询** ⇒ `queryPerfOverview` 恒空
   * （属"组件存在但产品不可达"）。此处按开关构造样本落库端口，
   * **身份/任务由编排层补齐**（本层只知道状态目录）。
   *
   * **缺省关**：本卡要求「观察开销预算**先测再定**」，
   * 故不在未测量开销的情况下默认打开"每次工具调用追加一行"的行为。
   */
  let performanceSampleSequence = 0;
  const perfEventStore = options.isPerformanceCollectionEnabled === true
    ? new PerfEventStore({ baseDirectory: options.stateDirectory })
    : null;
  const perfSamplePort =
    perfEventStore === null
      ? undefined
      : async (sample: {
          sourceAgentInstanceId: string;
          missionIdentifier: string;
          taskIdentifier: string;
          operationKind: string;
          durationMilliseconds: number;
          outcome: "success" | "failure" | "cancelled" | "unknown";
        }): Promise<void> => {
          performanceSampleSequence += 1;
          try {
            await perfEventStore.append({
              observeEventVersion: 1,
              eventType: "perf",
              recordedAtIso: new Date().toISOString(),
              sourceAgentInstanceId: sample.sourceAgentInstanceId,
              missionIdentifier: sample.missionIdentifier,
              taskIdentifier: sample.taskIdentifier,
              // 请求级标识：同一进程内唯一且可读（跨重启不保证稳定，见类型注释）
              requestIdentifier:
                sample.missionIdentifier +
                ":" +
                sample.taskIdentifier +
                ":" +
                sample.operationKind +
                ":" +
                String(performanceSampleSequence),
              requestRevision: 1,
              origin: { kind: "system" },
              operationKind: sample.operationKind,
              durationMilliseconds: sample.durationMilliseconds,
              outcome: sample.outcome,
            });
          } catch {
            /**
             * **观测失败不得阻塞业务**（与 `perfSampleSink` 的既定纪律一致；
             * 运行时的既有注释亦如此要求）⇒ 吞掉并继续，不改变任务结果。
             */
          }
        };

  /**
   * OBS-01／DIAG-01（2026-11-08，第 85 轮）：**把诊断采集接进生产装配**。
   *
   * 此前与 PERF 同类：生产里**无人构造 `DiagnosticEvent`**，store 只在 CLI/GUI 被构造
   * **用于查询** ⇒ `queryDiagnosticSummary` 恒"不可报告"。
   * 此处按开关构造落库端口；**身份/任务由编排层补齐**。
   * **只在真实执行失败时被调用**（拒绝/取消已在工具循环侧过滤）。
   *
   * **缺省关**：新写入路径不擅自默认开启；是否默认开启**属决策事项**。
   */
  const diagnosticEventPort =
    options.isDiagnosticCollectionEnabled === true
      ? async (event: {
          sourceAgentInstanceId: string;
          missionIdentifier: string;
          taskIdentifier: string;
          errorCode: string;
          messageText: string;
          component: string;
          stage: "tool" | "provider";
          severity: "error";
        }): Promise<void> => {
          try {
            await new DiagnosticEventStore({ baseDirectory: options.stateDirectory }).append({
              observeEventVersion: 1,
              eventType: "diagnostic",
              recordedAtIso: new Date().toISOString(),
              sourceAgentInstanceId: event.sourceAgentInstanceId,
              missionIdentifier: event.missionIdentifier,
              taskIdentifier: event.taskIdentifier,
              requestIdentifier:
                event.missionIdentifier +
                ":" +
                event.taskIdentifier +
                ":" +
                event.component +
                ":" +
                event.errorCode,
              requestRevision: 1,
              origin: { kind: "system" },
              errorCode: event.errorCode,
              stage: event.stage,
              severity: event.severity,
              component: event.component,
              messageText: event.messageText,
              /**
               * 恢复状态：工具调用已失败并**如实返回给模型** ⇒ 该次调用已结束，
               * 但**是否已解决未知** ⇒ 用 `unknown`（不假装已恢复，也不假装仍在恢复）。
               */
              recoveryState: "unknown",
              /** 这是**本地观测到的真实失败**，不是推测 ⇒ 确定事实。 */
              classification: "deterministic-fact",
              /** 故障链：此处只有被观测到的这一层错误码，不伪造包装链。 */
              chain: { rootErrorCode: event.errorCode, wrapperErrorCodes: [] },
            });
          } catch {
            // 观测失败不得阻塞业务
          }
        }
      : undefined;

  /**
   * DIAG-01（2026-11-08，第 113 轮）：**使命级**诊断端口。
   *
   * 与上面的 `diagnosticEventPort` 同一开关（`isDiagnosticCollectionEnabled`，**缺省关**）
   * 与同一落库（`DiagnosticEventStore`），差别只在**归属**：使命级失败没有"某个任务"可归属
   * ⇒ `taskIdentifier` 为 `null`，`stage` 取 `git`／`recovery`／`dispatch`／`config`／`unknown`。
   *
   * **可达性如实标注**：`recovery`（租约续约失败）这条路径**生产可达**且有反例；
   * `git` 这条要等 T08 Git 集成整层接通后才会在生产发生
   * （见 `docs/reports/T08_GIT_INTEGRATION_PRODUCT_PATH_GAP_2026-11-08.md`）。
   */
  const missionDiagnosticEventPort =
    options.isDiagnosticCollectionEnabled === true
      ? async (event: MissionDiagnosticEvent): Promise<void> => {
          try {
            await new DiagnosticEventStore({ baseDirectory: options.stateDirectory }).append({
              observeEventVersion: 1,
              eventType: "diagnostic",
              recordedAtIso: new Date().toISOString(),
              sourceAgentInstanceId: event.sourceAgentInstanceId,
              missionIdentifier: event.missionIdentifier,
              /** 使命级失败不归属任何具体任务（不伪造归属）。 */
              taskIdentifier: null,
              requestIdentifier:
                event.missionIdentifier +
                "::" +
                event.component +
                ":" +
                event.errorCode,
              requestRevision: 1,
              origin: { kind: "system" },
              errorCode: event.errorCode,
              stage: event.stage,
              severity: "error",
              component: event.component,
              messageText: event.messageText,
              recoveryState: "unknown",
              classification: "deterministic-fact",
              chain: { rootErrorCode: event.errorCode, wrapperErrorCodes: [] },
            });
          } catch {
            // 观测失败不得阻塞业务
          }
        }
      : undefined;

  /** G2（第 130 轮）：活锁/循环守卫端口（缺省不构造 ⇒ 工具循环不启用守卫）。 */
  const progressGuardPort =
    options.isProgressGuardEnabled === true
      ? (() => {
          /**
           * 任务链总调用预算**持久化**（2026-11-08，第 162 轮）：按 ADR-0017 与
           * `T07E` L27「进程重启不能清零任务链累计预算」，把守卫的两个端口接到磁盘账本。
           */
          const taskCallBudgetLedger = new TaskCallBudgetLedger({ stateDirectory: options.stateDirectory });
          const progressGuard = new LocalProgressAndCycleGuard({
            taskTotalCallBudget: options.progressGuardTaskTotalCallBudget,
            readTaskBudget: (taskExecutionId) =>
              taskCallBudgetLedger.readTaskCallCount(taskExecutionId),
            writeTaskBudget: (taskExecutionId, callCount) =>
              taskCallBudgetLedger.writeTaskCallCount(taskExecutionId, callCount),
          });
          return async (input: {
            phase: "before-tool-execution" | "after-tool-execution";
            callerKey: string;
            calleeKey: string;
            taskExecutionId: string | null;
            outcomeSignature: string | null;
            isNewProgress: boolean;
          }) => {
            const violation = await progressGuard.recordCallAndDetectViolation({
              callerKey: input.callerKey,
              calleeKey: input.calleeKey,
              nodeKind: "tool",
              taskExecutionId: input.taskExecutionId,
              outcomeSignature: input.outcomeSignature,
              isNewProgress: input.isNewProgress,
            });
            return violation === null
              ? null
              : { kind: violation.kind, message: violation.message, cycleChain: violation.cycleChain };
          };
        })()
      : undefined;

  /**
   * EVENT-01：事件源桥（默认开启）。门禁接到既有 `workWindowGate` 接缝；
   * 崩溃类工具错误与连续 3 次 provider 失败才产生事故（低严重度不阻断）。
   */
  const eventControlBridge =
    options.isEventControlEnabled === false
      ? null
      : new EventSourceBridge({
          channel: new EventControlChannel({
            maximumConcurrentIncidents: 4,
            responseDeadlineSeconds: 60,
          }),
          journal: new EventIncidentJournal({ stateDirectory: options.stateDirectory }),
        });

  /**
   * ALIGN-01-01（2026-10-28）：稳定会话身份映射（**默认启用**，`false` 可关）。
   *
   * 只构造存储对象，不建目录：首次"带项目标识的用户消息"才落盘。
   */
  const conversationIdentityStore =
    options.isConversationIdentityEnabled === false
      ? null
      : new ConversationIdentityStore({ baseDirectory: stateDirectory });

  /**
   * ALIGN-02-02：模型背书的分解候选稿生产器（**默认不启用**）。
   *
   * 需要真实 worker 运行时；未配置时保持旧行为（单节点 + 摘要如实标注）。
   */
  const planningWorkerRuntimeFactory = options.workerRuntimeFactory;
  /**
   * TOOL-INDEX-01 三期（2026-12-14）：索引模式的常驻工具名解析（装配层单点）。
   *
   * 二期只把常驻名透传到 tool-loop，但 worker 的候选描述符来自
   * `resolveToolDescriptors(task)`（= 任务子集），权限允许集来自
   * `task.toolNames` —— 规划器几乎不会把 searchTools/describeTools 分配给任务节点，
   * 于是常驻名 ∉ 候选集，tool-loop 按 fail-closed 抛 `indexed-surface-invalid`，
   * 索引模式端到端必坏。现由装配层把常驻工具**并入候选描述符与权限允许集**
   * （仅索引模式；未注册名不并入 —— 仍由 tool-loop fail-closed 兜住配置错误）。
   */
  const indexedResidentToolNames: readonly string[] | null =
    options.toolSurfaceMode === "indexed"
      ? (options.indexedSurfaceInitialToolNames ?? [
          SEARCH_TOOLS_TOOL_DESCRIPTOR.name,
          DESCRIBE_TOOLS_TOOL_DESCRIPTOR.name,
        ])
      : null;
  const taskDecompositionDraftProvider =
    options.isModelTaskPlanningEnabled === true &&
    planningWorkerRuntimeFactory !== undefined
      ? createModelBackedTaskDecompositionProvider({
          /**
           * TOOL-INDEX-01 三期：索引模式下常驻索引工具不进规划器的授权菜单 ——
           * worker 由装配层常驻授予（见 indexedResidentToolNames），把它们列进
           * 菜单只是噪音并诱导规划器把基础设施当成任务工具分配。校验侧
           * （main-controller 的 availableToolNames）仍用全量名单，模型即便
           * 写出这些名字也不会被判非法降级。
           */
          availableToolNames: registry
            .getFullDescriptors()
            .filter(
              (descriptor) =>
                indexedResidentToolNames === null ||
                !indexedResidentToolNames.includes(descriptor.name),
            )
            .map((descriptor) => descriptor.name),
          runtimeFactory: (plannerAgentInstanceIdentifier) =>
            planningWorkerRuntimeFactory(
              plannerAgentInstanceIdentifier,
              buildPlannerTaskPlaceholder(),
            ),
        })
      : undefined;

  const permissionGuidanceStore = new PermissionGuidanceStore({
    stateDirectory,
  });
  const adjudicationWorkerRuntimeFactory = options.workerRuntimeFactory;
  const permissionAdjudicationProvider =
    adjudicationWorkerRuntimeFactory !== undefined &&
    options.isSuperiorPermissionAdjudicationEnabled !== false
      ? createModelBackedPermissionAdjudicationProvider({
          runtimeFactory: (adjudicatorAgentInstanceIdentifier) =>
            adjudicationWorkerRuntimeFactory(
              adjudicatorAgentInstanceIdentifier,
              buildPlannerTaskPlaceholder(),
            ),
        })
      : null;

  /**
   * ALIGN-04-01（2026-10-28）：mission 关系索引（显式关联落盘 + 重启恢复映射）。
   *
   * 只由显式登记写入；重启时 `hydratePersistedMissionRelations()` 只恢复"记录里写过"的
   * 关联，不按昵称/路径猜测归属。
   */
  const startupRecoveryPolicyStore = new StartupRecoveryPolicyStore({
    baseDirectory: stateDirectory,
  });
  const startupRecoveryReportStore = new StartupRecoveryReportStore({
    baseDirectory: stateDirectory,
  });
  const startupRecoveryAttemptStore = new StartupRecoveryAttemptStore({
    baseDirectory: stateDirectory,
  });
  const missionRelationIndexStore = new MissionRelationIndexStore({
    baseDirectory: stateDirectory,
  });
  /**
   * ALIGN-04-02：恢复前只读对账门禁（可选，缺省关）。
   *
   * 只调用恢复中心的**只读** `inspectMission`：不续接、不改状态、不启动任务。
   */
  const missionRecoveryController =
    options.isMissionRecoveryGateEnabled === true
      ? new RecoveryCenterController({ baseDirectory: stateDirectory })
      : null;
  const missionRecoveryGate =
    missionRecoveryController === null
      ? undefined
      : async (missionId: string) => {
          try {
            const inspected = await missionRecoveryController.inspectMission(missionId);
            const blockedReasons: string[] = [];
            if (!inspected.view.exists) {
              blockedReasons.push("mission 不存在（摘要与任务链均缺失）");
            }
            if (inspected.view.isCorrupted) {
              blockedReasons.push("mission 状态损坏：需人工对账后再恢复");
            }
            if (inspected.view.reconciliationRequired) {
              blockedReasons.push(
                "检查点声明了 Git/worktree 状态：必须先完成只读对账再恢复",
              );
            }
            return {
              isAllowedToResume: blockedReasons.length === 0,
              blockedReasons,
            };
          } catch (error) {
            return {
              isAllowedToResume: false,
              blockedReasons: [`对账读取失败: ${(error as Error).message}`],
            };
          }
        };

  /**
   * 清单第 ① 项下半场：注入端口需要引用控制器本身。
   * 用 holder 对象而不是 `let`，避免闭包内被窄化成 never。
   */
  const controllerHolder: { current: MainController | null } = { current: null };
  /**
 * COORD-01-03 §5（审查报告 P1 第二步）：构造协调上下文投递端口。
 * 只有真正被装配进 MainController ⇒ WorkerAgent 的请求才会携带 pending 消息正文。
 */
const coordinationContextDeliveryPort = createCoordinationContextDeliveryPort({
  journal: coordinationMailboxJournal,
  admissionController: coordinationContextAdmission,
  partitionKey: coordinationPartitionKey,
});
/**
 * W3（2026-12-01）：装配扰动跟踪包装——**装配后记录、下一次装配前取顺序**。
 * 首次装配 / 全稳定时顺序为 `undefined` ⇒ 提示词逐字不变。
 */
const contextPromptProvider = async (input: Parameters<ContextPromptProvider>[0]) => {
  const assembled = await baseContextPromptProvider(input);
  contextAssemblyChurnTracker.recordPrompt(assembled.promptText, new Date().toISOString());
  /**
   * W3（用户决策）：**装配完立刻触发**下一次召回的计划。
   *
   * - 只取本 Agent 的胶囊；
   * - 剔除本次已装配的节点（`injectedRecalledContextNodeIdentifiers`）；
   * - 预算 = 模型上下文 × 20%（上下文未知 ⇒ 不召回，fail-closed）；
   * - 计划为空 ⇒ 不写意图（避免空意图覆盖）。
   */
  if (options.modelInputSpaceTokens !== null && options.modelInputSpaceTokens !== undefined) {
    try {
      const capsules = await contextClosureCapsuleStore.listCapsules(input.agentInstanceId);
      const intent = await planNextRecallIntent({
        agentInstanceIdentifier: input.agentInstanceId,
        missionTaskIdentifier: input.task.id,
        taskDescriptionText: input.task.description ?? input.task.id,
        capsules,
        segmentLabeler: historySegmentLabeler,
        labelStore: historySegmentLabelStore,
        alreadyInjectedNodeIdentifiers:
          assembled.injectedRecalledContextNodeIdentifiers ?? [],
        modelContextTokenCount: options.modelInputSpaceTokens,
        nowIso: new Date().toISOString(),
      });
      if (intent !== null) recallIntentStore.put(intent);
    } catch {
      /** 召回计划失败不得阻断装配（诊断性质）。 */
    }
  }
  return assembled;
};
const feedbackHandlers = new Set<Parameters<FeedbackTransportPort["onMessage"]>[0]>();
const feedbackTransportForwarder: FeedbackTransportPort = {
  enqueue: async (message) => {
    if (feedbackClient === null) {
      throw new DomainError("runtime-not-activated", "反馈子进程尚未随 activate 启动，拒绝投递反馈。");
    }
    await feedbackClient.enqueue(message);
  },
  queryHealth: async () =>
    feedbackClient !== null
      ? await feedbackClient.queryHealth()
      : { isHealthy: false, processPid: null, protocolVersion: 1, queuedMessageCount: 0 },
  shutdown: async () => {
    if (feedbackClient !== null) await feedbackClient.shutdown();
  },
  setAgentStatus: (recipientId, status) => {
    feedbackClient?.setAgentStatus(recipientId, status);
  },
  onMessage: (handler) => {
    feedbackHandlers.add(handler);
    if (feedbackClient !== null) feedbackClient.onMessage(handler);
  },
};
const controller = new MainController({
    centralTaskContextProvider: async ({
      agentInstanceId,
      task,
      assignedFileList,
      readableFileList,
      executionPath,
    }) => {
      try {
        const store = new CentralTaskStore({ stateDirectory });
        const ownerAgentInstanceId = agentInstanceId;
        const sequenceId = "central-" + ownerAgentInstanceId;
        await ensureCentralTaskSeeded({
          store,
          ownerAgentInstanceId,
          sequenceId,
          nowIso: new Date().toISOString(),
          seed: {
            taskId: task.id,
            title: task.description.slice(0, 120),
            content: task.description,
            publisherId: task.publishedByRecipientId ?? "unknown-publisher",
            priorityTier: task.priorityTier ?? 0,
            dependsOn: task.dependsOn,
            ...(assignedFileList === undefined ? {} : { assignedFileList: [...assignedFileList] }),
            ...(readableFileList === undefined ? {} : { readableFileList: [...readableFileList] }),
            ...(executionPath === undefined ? {} : { executionPath }),
          },
        });
        const document = await store.read(ownerAgentInstanceId, sequenceId);
        if (document === null) return null;
        const active = document.nodes.find((node) => node.status === "active");
        if (active === undefined || active.taskId !== task.id) return null;
        return formatCenterTaskContext(buildCenterTaskContext(document, active.taskId));
      } catch {
        return null;
      }
    },
    /** R93（②）：独立验收门禁需要裁决存储，否则裁决只校验、不落盘（身份目录在下方已传）。 */
    completionVerdictStore,
    /** COORD-01-03 §2/§5：控制旁路接入派发门禁。 */
    controlBypass: coordinationControlBypass,
      /**
       * HISTORY-01-02（第 42–43 轮）：运行历史存储（落 stateDirectory）。
       *
       * **默认保存**：卡内要求"关闭显示后仍保存" —— 保存与展示分离，不随视图开关；
       * 也不与其它特性耦合（此前误放进工具说明的三元里，已移出）。
       */
      runHistoryStore: new RunHistoryStore({ baseDirectory: options.stateDirectory }),
      readViewEventLedger: new ReadViewEventLedger({ stateDirectory }),
    /**
     * ALIGN-01-01（2026-10-28）：稳定会话 → 主个体 → 运行 的持久映射。
     *
     * 惰性落盘：只有"带项目标识的用户消息"才会创建
     * `<stateDirectory>/conversation-identity/conversations.json`。
     * 关闭开关 ⇒ 不构造、不落盘（旧行为）。
     */
    ...(conversationIdentityStore === null
      ? {}
      : { conversationIdentityStore, mainAgentInstanceId }),
    /** ALIGN-04-01：关系索引（显式关联落盘；重启恢复映射）。 */
    missionRelationIndexStore,
    /** ALIGN-04-02：恢复前只读对账门禁（缺省不传 ⇒ 不发生门禁）。 */
    ...(missionRecoveryGate === undefined ? {} : { missionRecoveryGate }),
    /** GOAL-02 R4：恢复前目标模式对账（未绑定目标时等价于不参与）。 */
    missionGoalResumeReconciliation,
    /** ALIGN-04-05：按调用者构造的回访控制器（胶囊 → 节点回访）。 */
    contextRecallControllerFactory,
    /**
     * ALIGN-02-01（2026-10-28）：权威任务序列控制面（用户任务先入偏序集，再建 mission 投影）。
     * 复用已装配的 `sequenceManageController`，不另建第二套序列。
     */
    taskSequenceManageController: sequenceManageController,
    /** #2A 阶段 A：个体权威任务列表存储（持久 Worker 运行时来源）。 */
    agentTaskSequenceStore,
    /** 接线缺口第 ① 项（2026-10-28）：只读序列状态控制面（两套记账对照用）。 */
    taskSequenceStatusController: sequenceStatusController,
    continuationBreakpointStore,
    recoveryCheckpointStore,
    /** R124：发布时自动登记整 mission 映射。 */
    /** R133：图变更 ⇒ 目标联动（标记需重新规划 + 暂停 + 落盘）。 */
    onMissionGraphChanged: (missionIdentifier, event) => {
      backgroundWrites.track((async () => {
        /** R139：删除任务 ⇒ 清理其映射（不指向已消失的节点）；"*" 不动。 */
        if (event.changeKind === "remove") {
          await missionTaskSequenceMapStore
            .removeForMissionTask({
              missionIdentifier,
              missionTaskIdentifier: event.taskIdentifier,
            })
            .catch(() => undefined);
        }
        const goalIdentifier = await goalMissionBindingStore
          .readGoalIdentifier(missionIdentifier)
          .catch(() => null);
        if (goalIdentifier === null) {
          return;
        }
        const state = await goalModeStateStore.read(goalIdentifier).catch(() => null);
        if (state === null) {
          return;
        }
        /**
         * R134（2026-11-02）：**图变更后自动重算 V**。
         *
         * 规则（保守）：
         * - 先按当前映射/收据/裁决重算 V 并落盘（`recomputeGoalPotential`）；
         * - V **上升**（有要求失去证据，例如被删/被重连掉）⇒ 暂停并要求重新规划；
         * - V 不变或下降 ⇒ 不加新的暂停（不在无证据损失时打断用户）。
         */
        const previousPotentialValue = state.lastPotentialValue;
        const recomputed = await recomputeGoalPotential({
          goalIdentifier,
          missionIdentifier,
        }).catch(() => null);
        const nextPotentialValue = recomputed?.potentialValue ?? null;
        if (nextPotentialValue === null) {
          return;
        }
        const pauseDecision = shouldPauseForGraphChange({
          previousPotentialValue: state.lastPotentialValue,
          nextPotentialValue,
        });
        if (!pauseDecision.shouldPause) {
          return;
        }
        const reason =
          `图变更（${event.changeKind} ${event.taskIdentifier}）导致 V 上升：` +
          `${String(previousPotentialValue)} → ${String(nextPotentialValue)}，需重新规划`;
        const latestState = await goalModeStateStore
          .read(goalIdentifier)
          .catch(() => null);
        if (latestState === null) {
          return;
        }
        goalGateCache.resolve(missionIdentifier)?.pause(reason, [reason]);
        await goalModeStateStore.write({
          ...latestState,
          documentRevision: latestState.documentRevision + 1,
          requiresReplanning: true,
          pauseReason: reason,
          evidenceGaps: [...latestState.evidenceGaps, reason],
          gateSnapshot: {
            ...latestState.gateSnapshot,
            requiresReplanning: true,
            isPaused: true,
            pauseReason: reason,
            evidenceGaps: [...latestState.gateSnapshot.evidenceGaps, reason],
            lastPotentialValue: nextPotentialValue,
          },
          updatedAtIso: new Date().toISOString(),
        });
      })()).catch(() => undefined);
    },    missionTaskSequenceMapStore,
    graphChangeJournal: taskGraphChangeJournal,
    taskLedgerDivergenceJournal,
    /** R21：mission↔序列 持久索引（控制器写入；CLI 读取）。 */
    missionSequenceBindingStore,
    /** R24：推迟插入队列（控制器入队；尚不消费）。 */
    deferredInsertionQueueStore,
    /**
     * R78（K4）：**不变量违规上报**（工具权限拒绝 ⇒ 记录到目标门禁）。
     *
     * 只在契约声明 `tool.permission-denied` 且强制模式开启时才会真的阻断派发。
     */
    /**
     * R85（2026-10-31）：**预算耗尽 ⇒ 暂停目标 + 落状态**（治理停止，不是普通失败）。
     *
     * 门禁 `pause()`（内存）+ 状态写入（持久）同时做，避免"重启后又变回未暂停"。
     */
    onGoalBudgetExhausted: async (missionIdentifier, reason) => {
      const goalIdentifier = await goalMissionBindingStore
        .readGoalIdentifier(missionIdentifier)
        .catch(() => null);
      if (goalIdentifier === null) {
        return;
      }
      const [contract, state] = await Promise.all([
        goalContractStore.read(goalIdentifier).catch(() => null),
        goalModeStateStore.read(goalIdentifier).catch(() => null),
      ]);
      if (contract === null || state === null) {
        return;
      }
      const gate = goalGateCache.resolve(missionIdentifier);
      gate?.pause(reason, [reason]);
      const snapshot =
        gate?.createSnapshot() ?? {
          ...state.gateSnapshot,
          isPaused: true,
          pauseReason: reason,
        };
      const executedToolCallCount = controller.getMissionExecutedToolCallCount(
        missionIdentifier,
      );
      await goalModeStateStore.write({
        ...state,
        documentRevision: state.documentRevision + 1,
        /** R86：失败组不写收据计数 ⇒ 用进程内"已执行"数补齐（取较大值，不回退）。 */
        consumedToolCalls: Math.max(state.consumedToolCalls, executedToolCallCount),
        pauseReason: reason,
        evidenceGaps: [...state.evidenceGaps, reason],
        gateSnapshot: {
          ...snapshot,
          consumedToolCalls: Math.max(
            snapshot.consumedToolCalls,
            executedToolCallCount,
          ),
          evidenceGaps: [...snapshot.evidenceGaps, reason],
        },
        updatedAtIso: new Date().toISOString(),
      });
    },    /** R84：工具执行前的预算（有效上限；未绑定/无门禁 ⇒ null）。 */
    goalToolCallBudgetForMission: (missionIdentifier) => {
      const gate = goalGateCache.resolve(missionIdentifier);
      return gate === null ? null : gate.getEffectiveMaximumToolCalls();
    },
    /** R81：mission 创建时绑定目标（必须在 launch 前完成）。 */
    bindMissionGoalPort: async (input) => {
      await goalMissionBindingStore.bind({
        missionIdentifier: input.missionIdentifier,
        goalIdentifier: input.goalIdentifier,
        boundAtIso: new Date().toISOString(),
      });
      await refreshGoalGateCache();
    },
    onGoalInvariantViolation: (violation) => {
      const recordedAtIso = new Date().toISOString();
      const gate = goalGateCache.resolve(violation.missionIdentifier);
      gate?.recordInvariantViolation({
        invariantCode: violation.invariantCode,
        detail: violation.detail,
        recordedAtIso,
      });
      /** R97：同时写入目标状态，重启后由 hydrate 恢复（缺失不推断）。 */
      backgroundWrites.track((async () => {
        const goalIdentifier = await goalMissionBindingStore
          .readGoalIdentifier(violation.missionIdentifier)
          .catch(() => null);
        if (goalIdentifier === null) {
          return;
        }
        const state = await goalModeStateStore.read(goalIdentifier).catch(() => null);
        if (state === null) {
          return;
        }
        const violationPartition = partitionInvariantViolations(
          state.invariantViolations ?? [],
          {
            invariantCode: violation.invariantCode,
            detail: violation.detail,
            recordedAtIso,
          },
        );
        if (violationPartition.dropped.length > 0) {
          const archiveDirectory = path.join(stateDirectory, "goal-mode");
          await mkdir(archiveDirectory, { recursive: true }).catch(() => undefined);
          await appendFile(
            path.join(archiveDirectory, "invariant-violations-archive.jsonl"),
            violationPartition.dropped
              .map((entry) => JSON.stringify(entry))
              .join("\n") + "\n",
            "utf8",
          ).catch(() => undefined);
          await rotateInvariantViolationArchiveIfNeeded({
            archivePath: path.join(
              archiveDirectory,
              "invariant-violations-archive.jsonl",
            ),
          }).catch(() => undefined);
        }
        await goalModeStateStore
          .write({
            ...state,
            documentRevision: state.documentRevision + 1,
            /** R106：有界 + 被挤出的记录归档（不静默丢弃）。 */
            invariantViolations: violationPartition.kept,
            updatedAtIso: recordedAtIso,
          })
          .catch(() => undefined);
      })());
    },
    /** R74：目标完成耦合（缺省不传 ⇒ 不参与）。 */
    ...(options.isGoalCompletionRequired === true
      ? { missionCompletionGoalPort }
      : {}),
    /** R34：目标组开始/结束（只在已绑定目标且 revision 一致时写状态）。 */
    goalTaskGroupStatePort,
    /** R51：组性质提供者（缺省不传 ⇒ normal；调查/返工不计入停滞）。 */
    ...(options.goalTaskGroupKindProvider === undefined
      ? {}
      : { goalTaskGroupKindProvider: options.goalTaskGroupKindProvider }),
    /**
     * 清单第 ① 项下半场（2026-10-28）：**运行中插入的真实注入端口**。
     *
     * 只在调度器无在途任务（安全点）时真的加入任务链并写回；
     * 否则返回 false，保持"推迟到下一组"的既有语义。
     */
    taskGroupInsertionPort: async (input): Promise<boolean> =>
      (await controllerHolder.current?.injectTaskIntoRunningMission(input)) ?? false,
    /** 清单第 ⑥ 项：目标门禁（缺省不参与；只观察/可选强制）。 */
    ...(options.lessonDeliveryPorts === undefined
      ? {}
      : { lessonDeliveryPorts: options.lessonDeliveryPorts }),
    ...(options.goalDispatchGateResolver === undefined
      ? {
          /**
           * GOAL-02 R3（2026-10-29）：**本地解析器**。
           *
           * 按 mission 查缓存；未绑定/未还原 ⇒ null（目标模式不参与）。
           * `isGoalModeEnforcementEnabled` 仍默认 false ⇒ **只观察，不阻断派发**。
           */
          goalDispatchGateResolver: (missionIdentifier: string) =>
            isGoalModeActivated ? goalGateCache.resolve(missionIdentifier) : null,
        }
      : { goalDispatchGateResolver: options.goalDispatchGateResolver }),
    ...(options.isGoalModeEnforcementEnabled === true
      ? { isGoalModeEnforcementEnabled: true }
      : {}),
    /**
     * R35（2026-10-29）：判定**总是**落盘（有界 200 条），再转交宿主回调。
     *
     * 落盘失败不影响判定与派发（诊断不得成为单点故障）；记录不含正文。
     */
    onGoalDispatchVerdict: (verdictRecord: GoalDispatchVerdictRecord): void => {
      void goalDispatchVerdictJournal
        .record({
          missionIdentifier: verdictRecord.missionIdentifier,
          projectIdentifier: verdictRecord.projectIdentifier,
          contractRevision: verdictRecord.contractRevision,
          isAllowed: verdictRecord.isAllowed,
          reasonCode: verdictRecord.reasonCode,
          detail: verdictRecord.detail,
          evidenceGaps: [...verdictRecord.evidenceGaps],
          isEnforced: verdictRecord.isEnforced,
          observedAtIso: verdictRecord.observedAtIso,
        })
        .catch(() => undefined);
      options.onGoalDispatchVerdict?.(verdictRecord);
    },
    /** ALIGN-02-02：模型分解（缺省不传 ⇒ 单节点旧行为，摘要标 legacy-single-node）。 */
    ...(taskDecompositionDraftProvider === undefined
      ? {}
      : { taskDecompositionDraftProvider }),
    ...(options.projectSummaryProvider === undefined
      ? {}
      : { projectSummaryProvider: options.projectSummaryProvider }),
    /**
     * ALIGN-01-05（2026-10-28）：主 Agent 单条处理预算（默认 180 秒）+ 超期落库。
     *
     * 落库位置 `<state>/main-agent-turns/<turnId>.json`：只记"本轮做了什么、
     * 超没超期、产出了多少字"，**不记**模型隐式状态；`isTaskDispatched` 恒 false。
     */
    mainAgentTurnBudgetMilliseconds:
      options.mainAgentTurnBudgetMilliseconds ?? MAIN_AGENT_TURN_BUDGET_MILLISECONDS,
    mainAgentTurnProgressPort: async (record) => {
      await writeAtomicJson(
        path.join(
          stateDirectory,
          "main-agent-turns",
          `${record.turnIdentifier}.json`,
        ),
        record,
      );
    },
    ...(eventControlBridge === null
      ? {}
      : {
          workWindowGate: async (input: {
            missionId: string;
            taskIdentifier: string;
            gatePoint: "dispatch" | "model" | "tool-execution";
            toolName?: string;
          }) => {
            const decision = await eventControlBridge.gate({
              gatePoint: input.gatePoint === "dispatch" ? "model" : input.gatePoint,
              ...(input.toolName === undefined ? {} : { toolName: input.toolName }),
            });
            return decision.kind === "allow"
              ? { kind: "allow" as const, reason: decision.reason }
              : {
                  kind: "deny" as const,
                  reasonCode: decision.reasonCode,
                  reason: decision.reason,
                };
          },
          eventSourceHooks: {
            onToolFailed: (toolName: string, failureReason: string) => {
              void eventControlBridge.onToolFailed({ toolName, failureReason });
            },
            onProviderFailure: () => {
              void eventControlBridge.onProviderFailure({ resourceKey: "runtime" });
            },
          },
        }),
    /**
     * G4（第 281 轮）：构造**工具说明注入器**（回执存储落 stateDirectory）+ 透传登记表。
     * 未提供登记表 ⇒ 不构造、不注入（提示词逐字不变）。
     */
    ...(options.toolDocumentationRegistry === undefined
      ? {}
      : {
          toolDocumentationRegistry: options.toolDocumentationRegistry,
          toolDocumentationInjector: new ToolDocumentationRecallInjector(
            new ToolDocumentationReceiptStore({ baseDirectory: options.stateDirectory }),
          ),
        }),
    /** G1（第 255 轮）：构造 Git 集成四件套并交给控制器补全（worktree 端口带身份；永不自动合并）。 */
    ...(options.gitIntegration === undefined
      ? {}
      : {
          gitIntegration: {
            coordinator: new GitIntegrationCoordinator({
              worktreeAllocator: new GitWorktreeAllocator({ baseDirectory: options.stateDirectory }),
              verifier: new GitContributionVerifier(),
              reportStore: new GitIntegrationReportStore({ baseDirectory: options.stateDirectory }),
              recoveryPointService: new GitRecoveryPointService({ baseDirectory: options.stateDirectory }),
              /** 收尾第 5 步：透传"合并前要求审查者"（缺省 false，行为不变）。 */
              ...(options.gitIntegration.isReviewRequiredForMerge === true
                ? { isReviewRequiredForMerge: true }
                : {}),
              /**
               * ALIGN-03-04（2026-11-09）：把**已登记 Agent 目录**接进协调器。
               *
               * 不接的话"审查者必须已登记"只是死代码 —— 生产里永远走"未装配 ⇒ 不校验"。
               */
              agentDirectory: registeredAgentDirectory,
            }),
            repositoryPath: options.gitIntegration.repositoryPath,
            targetBranchName: options.gitIntegration.targetBranchName,
            /** 收尾第 6 步：可配置；缺省保持空值（行为不变）。 */
            allowedPathsByTaskType:
              options.gitIntegration.allowedPathsByTaskType ?? {},
            integrationTestCommands:
              options.gitIntegration.integrationTestCommands ?? [],
          },
        }),
    modeMachine,
    missionRuntimeRegistry,
    artifactRecordStore,
    ...(options.onMissionPrepared === undefined
      ? {}
      : { onMissionPrepared: options.onMissionPrepared }),
    workWindowDeferredMissionStore,
    workWindowGateDecisionProvider: async (input) => {
      const workWindowRules = await projectWorkWindowStore.readRules(
        input.projectIdentifier ?? undefined,
      );
      const decision = evaluateWorkWindowGate({
        gatePoint: "dispatch",
        nowIso: input.nowIso,
        rules: workWindowRules,
        pauseReasonState: createPauseReasonState(),
      });
      return decision.kind === "allow"
        ? { isAllowed: true, reasonCode: "allowed", reason: decision.reason }
        : {
            isAllowed: false,
            reasonCode: decision.reasonCode,
            reason: decision.reason,
          };
    },
    missionRuntimePreparer:
      options.missionRuntimePreparer === undefined
        ? undefined
        : async (prepInput) => {
            const preparer = options.missionRuntimePreparer;
            if (preparer === undefined) return null;
            const lease = await preparer(prepInput);
            if (lease !== null) return lease;
            /**
             * V18 P2 方案 A（fail-closed）：门面装配中「无显式绑定」与「显式绑定解析失败」
             * 原先都以 null 返回，后者会被 MainController 当成无绑定而静默回退默认模型。
             * 这里重读绑定存储区分：真无绑定返回 null（保留有意的默认 provider 语义）；
             * 显式绑定存在却拿到 null 必属失败分支（markFailed 已落原因），抛错拒绝回退。
             */
            const bindingStore = new AgentModelBindingStore({ baseDirectory: stateDirectory });
            const resolvedBinding = await bindingStore.resolve({
              projectIdentifier: prepInput.projectIdentifier,
              sessionIdentifier: prepInput.sessionIdentifier ?? prepInput.missionId,
              agentInstanceId: prepInput.agentInstanceId,
            });
            if (resolvedBinding === null) return null;
            const failureDetail = resolvedBinding.binding.lastFailureReason?.trim() ?? "";
            const reasonLabel =
              failureDetail === ""
                ? "该模型未配置凭据或模型配置不存在/运行时获取失败"
                : failureDetail.includes("凭据") || failureDetail.toLowerCase().includes("credential")
                  ? `该模型未配置凭据（${failureDetail}）`
                  : failureDetail;
            throw new DomainError(
              "model-selection-blocked",
              `绑定模型 ${resolvedBinding.binding.providerId}/${resolvedBinding.binding.modelIdentifier} 不可用（${reasonLabel}），拒绝静默回退默认模型；请先配置该模型的凭据/账户或解除模型绑定。`,
            );
          },
    sessionManager,
    taskStore,
    missionManager,
    registry,
    deferStart: deferStart,
    missionLeaseStore,
    processInstanceId,
    feedbackTransport:
      deferStart && options.useFeedbackProcess
        ? feedbackTransportForwarder
        : (feedbackClient ?? createNoopFeedbackTransport()),
    workspaceBoundary,
    // GUI-02-03：把登记的项目根交给主控制器，使新建 mission 记录"所属项目"。
    registeredProjectRoots,
    temporaryDirectoryPath,
    concurrency: options.concurrency,
    failureThreshold: options.failureThreshold,
    maxLoopIterations: options.maxLoopIterations,
    /**
     * G5（2026-11-08 第 241 轮修复）：**开关必须进控制器选项**。
     * 此前第 235 轮的透传被插到了别的对象上（L1228 的 spread 不在 `new MainController({` 里）
     * ⇒ 控制器永远收到 `undefined` ⇒ 编排器 `enabled=false`（探针实测）。
     */
    ...(options.isCheckpointResumeEnabled === true ? { isCheckpointResumeEnabled: true } : {}),
    /** ALIGN-03-03：完成收据门禁（缺省关）。 */
    ...(options.isIndependentReviewAutoAppointmentEnabled === true
      ? { isIndependentReviewAutoAppointmentEnabled: true }
      : {}),
    ...(options.isCompletionReceiptRequired === true
      ? { isCompletionReceiptRequired: true }
      : {}),
    /**
     * 计划 R7/R8（2026-10-29）：**完成收据的写与读**。
     *
     * 写入：调度器在 worker success 时保存 worker 给的收据；
     * 读取：严格模式下由控制器按 mission/task 读同一份存储（缺则视为"无收据"）。
     */
    completionReceiptStore,
    completionReceiptReader: async (missionIdentifier: string, taskIdentifier: string) =>
      await completionReceiptStore.read(missionIdentifier, taskIdentifier),
    /**
     * 计划 R10/R12（2026-10-29）：**独立裁决读取（逐任务对齐）**。
     *
     * 按控制器给出的**已 done 任务列表**逐个读取：
     * - 任务缺裁决 ⇒ 不通过，理由列出缺失任务；
     * - 任意任务 rejected ⇒ 不通过，带出 `task: reason`；
     * - 全部 accepted ⇒ 通过；空列表 ⇒ null。
     * 读取不伪造：存储损坏/缺失一律按"缺裁决"处理。
     */
    completionVerdictReader: async (
      missionIdentifier: string,
      taskIdentifiers: readonly string[],
    ) => {
      if (taskIdentifiers.length === 0) {
        return null;
      }
      const missingTaskIdentifiers: string[] = [];
      const rejectedReasons: string[] = [];
      for (const taskIdentifier of taskIdentifiers) {
        const verdictRecord = await completionVerdictStore.read(
          missionIdentifier,
          taskIdentifier,
        );
        if (verdictRecord === null) {
          missingTaskIdentifiers.push(taskIdentifier);
          continue;
        }
        if (verdictRecord.verdict === "rejected") {
          rejectedReasons.push(
            `${taskIdentifier}: ${verdictRecord.reasons.join("；")}`,
          );
        }
      }
      const reasons = [
        ...(missingTaskIdentifiers.length === 0
          ? []
          : [`缺少任务裁决: ${missingTaskIdentifiers.join(", ")}`]),
        ...rejectedReasons,
      ];
      return { isAccepted: reasons.length === 0, reasons };
    },
    backupVault,
    backupDeletionController,
    workArchiveStore,
    permissionProfileStore,
    permissionCapabilityCatalog: permissionCatalog,
    currentPermissionSelectionStore,
    currentPermissionProfileReference,
    // 修复（2026-10-01）：裁决授权必须能写进判定侧引擎，否则批准后重跑仍要求逐次裁决。
    configurablePermissionPolicyEngine,
    // 修复（2026-10-01）：被询问拦下的那次会消耗作用域一次性授权，授权时需重新登记。
    scopeAuthorizationGate,
    // 用**解析后**的身份（host 上下文回退），不是原始 options 值。
    authenticatedUserId,
    mainAgentReadonlyProjection,
    agentProfileResolver: async (agentInstanceIdentifier) => {
      const profile = await agentProfileRegistry.get(agentInstanceIdentifier).catch(() => null);
      if (profile === null) return null;
      const allProfiles = await agentProfileRegistry
        .list(profile.projectIdentifier ?? undefined)
        .catch(() => []);
      return {
        agentInstanceIdentifier: profile.agentInstanceIdentifier,
        displayName: profile.displayName,
        hierarchyLevel: profile.hierarchyLevel,
        parentAgentInstanceIdentifier: profile.parentAgentInstanceIdentifier,
        isUserCreated: profile.parentAgentInstanceIdentifier === null,
        delegates: allProfiles
          .filter(
            (candidate) =>
              candidate.parentAgentInstanceIdentifier === profile.agentInstanceIdentifier,
          )
          .map((candidate) => ({
            agentInstanceIdentifier: candidate.agentInstanceIdentifier,
            displayName: candidate.displayName,
            hierarchyLevel: candidate.hierarchyLevel,
          })),
      };
    },
    /**
     * agent_spawn 持久下级创建端口：与 mainAgentTooling.createSecondaryAgent 同语义
     * （AgentProfileRegistry.register + AgentCreationRegistry.registerCreatedAgent 双写、
     * 串行注册队列与创建登记幂等），层级取上级档案 hierarchyLevel + 1，项目继承上级。
     */
    spawnSubordinateAgent: async (input) => {
      const parentProfile = await agentProfileRegistry.get(
        input.parentAgentInstanceIdentifier,
      );
      if (parentProfile === null) {
        throw new DomainError("invalid-task-chain", "创建持久下级失败：上级 Agent 档案不存在。");
      }
      const childLevel = parentProfile.hierarchyLevel + 1;
      if (childLevel > 4) {
        throw new DomainError(
          "invalid-task-chain",
          "委派链最深四级，拒绝创建五级或更深下级。",
        );
      }
      const explicitModel =
        typeof input.modelIdentifier === "string" && input.modelIdentifier.trim() !== ""
          ? input.modelIdentifier.trim()
          : null;
      if (explicitModel !== null) {
        await assertSubordinateModelAllowed(
          options.resolveLevelAllowedModels,
          childLevel,
          explicitModel,
        );
      }
      const agentInstanceIdentifier = "agent-" + randomUUID().slice(0, 8);
      const record = await agentProfileRegistry.register({
        agentInstanceIdentifier,
        projectIdentifier: parentProfile.projectIdentifier ?? null,
        displayName: input.displayName.trim() || `L${String(childLevel)} 下级`,
        hierarchyLevel: childLevel,
        parentAgentInstanceIdentifier: input.parentAgentInstanceIdentifier,
        modelIdentifier: explicitModel ?? parentProfile.modelIdentifier ?? null,
      });
      await agentCreationRegistry.registerCreatedAgent({
        agentInstanceId: record.agentInstanceIdentifier,
        createdByAgentInstanceId: input.parentAgentInstanceIdentifier,
      });
      return {
        agentInstanceIdentifier: record.agentInstanceIdentifier,
        displayName: record.displayName,
        hierarchyLevel: record.hierarchyLevel,
        projectIdentifier: record.projectIdentifier,
      };
    },
    mainAgentTooling: {
      getProjectOverview: async (input) => {
        /**
         * 2026-12-21（V6 验收 P0）：优先使用本回合的任务级执行根。
         * 此前只取 registeredProjectRoots[0]（进程启动 cwd），GUI 多项目下
         * 持久主 Agent 的总览会错绑到安装目录，连带下派 Worker 全部跑偏。
         */
        const requestedRoot = input.workspaceRootPath?.trim();
        const root =
          requestedRoot !== undefined && requestedRoot !== ""
            ? {
                projectIdentifier:
                  input.projectIdentifier ??
                  registeredProjectRoots[0]?.projectIdentifier ??
                  "workspace",
                rootPath: requestedRoot,
              }
            : (registeredProjectRoots.find(
                (candidate) =>
                  input.projectIdentifier !== undefined &&
                  candidate.projectIdentifier === input.projectIdentifier,
              ) ?? registeredProjectRoots[0]);
        if (root === undefined) {
          return {
            projectIdentifier: input.projectIdentifier ?? "workspace",
            warnings: ["没有登记的项目根，无法生成总览。"],
            fileTreeSummary: { topLevel: [], countsByExtension: {}, totalFilesScanned: 0, isTruncated: true },
            git: { kind: "unavailable", branch: null, isDirty: null, recentCommits: [], reason: "no-project-root" },
            tasks: null,
            artifacts: null,
            generatedAtIso: new Date().toISOString(),
            rootPath: "",
          };
        }
        return await buildProjectOverview({
          projectIdentifier: input.projectIdentifier ?? root.projectIdentifier,
          rootPath: root.rootPath,
        });
      },
      listArtifacts: async (input) => {
        const projectIdentifier =
          input.projectIdentifier ?? registeredProjectRoots[0]?.projectIdentifier ?? "workspace";
        const manifests = await new ArtifactManifestStore({ stateDirectory }).list(
          projectIdentifier,
        );
        return manifests.map((manifest) => ({
          artifactIdentifier: manifest.artifactIdentifier,
          title: manifest.title,
          mimeType: manifest.mimeType,
          artifactPath: manifest.artifactPath,
          summary: manifest.summary,
          keyPoints: manifest.keyPoints,
          sectionTitles: manifest.sections.map((section) => section.title),
          byteLength: manifest.byteLength,
          createdAtIso: manifest.createdAtIso,
        }));
      },
      getArtifactSummary: async (input) => {
        const projectIdentifier =
          input.projectIdentifier ?? registeredProjectRoots[0]?.projectIdentifier ?? "workspace";
        const manifest = await new ArtifactManifestStore({ stateDirectory }).get(
          projectIdentifier,
          input.artifactIdentifier,
        );
        if (manifest === null) throw new Error("文档产物不存在：" + input.artifactIdentifier);
        return {
          artifactIdentifier: manifest.artifactIdentifier,
          title: manifest.title,
          mimeType: manifest.mimeType,
          artifactPath: manifest.artifactPath,
          summary: manifest.summary,
          keyPoints: manifest.keyPoints,
          sections: manifest.sections,
          byteLength: manifest.byteLength,
          contentHash: manifest.contentHash,
          createdAtIso: manifest.createdAtIso,
        };
      },
      presentArtifact: async (input) => {
        const projectIdentifier =
          input.projectIdentifier ?? registeredProjectRoots[0]?.projectIdentifier ?? "workspace";
        const manifest = await new ArtifactManifestStore({ stateDirectory }).get(
          projectIdentifier,
          input.artifactIdentifier,
        );
        if (manifest === null) throw new Error("文档产物不存在：" + input.artifactIdentifier);
        if (
          input.sectionAnchor !== undefined &&
          !manifest.sections.some((section) => section.anchor === input.sectionAnchor)
        ) {
          throw new Error("文档章节不存在：" + input.sectionAnchor);
        }
        return {
          presented: true,
          artifactIdentifier: manifest.artifactIdentifier,
          title: manifest.title,
          summary: manifest.summary,
          keyPoints: manifest.keyPoints,
          sections: manifest.sections,
          artifactPath: manifest.artifactPath,
          ...(input.sectionAnchor === undefined ? {} : { sectionAnchor: input.sectionAnchor }),
        };
      },
      createAuthorizationEnvelope: async (input) => {
        const project =
          registeredProjectRoots.find(
            (candidate) =>
              input.projectIdentifier === undefined ||
              candidate.projectIdentifier === input.projectIdentifier,
          ) ?? registeredProjectRoots[0];
        if (project === undefined) {
          throw new Error("没有可用项目根，无法创建授权信封。");
        }
        const authorizationIdentifier = "auth-" + randomUUID();
        const coordinator = new TieredAuthorizationCoordinator({
          store: new TieredAuthorizationStore({ stateDirectory }),
        });
        const issues = await coordinator.createEnvelope({
          authorizationIdentifier,
          projectIdentifier: project.projectIdentifier,
          taskIdentifier: "task-" + randomUUID(),
          projectRootPath: project.rootPath,
          intentSummary: input.intentSummary,
          allowedCapabilities: input.allowedCapabilities,
          allowedWriteRoots: input.allowedWriteRoots,
          allowedNetworkEndpoints: input.allowedNetworkEndpoints,
          maximumInstallBytes: input.maximumInstallBytes,
          maximumDurationSeconds: input.maximumDurationSeconds,
          maximumRisk: input.maximumRisk,
          isIrreversibleAllowed: input.isIrreversibleAllowed,
          isAdministratorAllowed: input.isAdministratorAllowed,
          expiresAtIso: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        });
        if (issues.length > 0) {
          throw new Error("授权信封非法：" + issues.join("；"));
        }
        return { authorizationIdentifier, projectIdentifier: project.projectIdentifier };
      },
      getExecutionSummary: async (input) => {
        const store = new TieredAuthorizationStore({ stateDirectory });
        return await store.loadExecutionSummary(input.requestIdentifier);
      },
      listAgents: async (input) => {
        const profiles = await agentProfileRegistry.list(input.projectIdentifier);
        return profiles.map((profile) => ({
          agentInstanceIdentifier: profile.agentInstanceIdentifier,
          displayName: profile.displayName,
          hierarchyLevel: profile.hierarchyLevel,
          parentAgentInstanceIdentifier: profile.parentAgentInstanceIdentifier,
        }));
      },
      createSecondaryAgent: async (input) => {
        const parentProfile = await agentProfileRegistry.get(
          input.parentAgentInstanceIdentifier,
        );
        const explicitModel =
          typeof input.modelIdentifier === "string" && input.modelIdentifier.trim() !== ""
            ? input.modelIdentifier.trim()
            : null;
        if (explicitModel !== null) {
          await assertSubordinateModelAllowed(
            options.resolveLevelAllowedModels,
            2,
            explicitModel,
          );
        }
        const record = await agentProfileRegistry.register({
          agentInstanceIdentifier: input.agentInstanceIdentifier,
          projectIdentifier: input.projectIdentifier ?? null,
          displayName: input.displayName,
          hierarchyLevel: 2,
          parentAgentInstanceIdentifier: input.parentAgentInstanceIdentifier,
          modelIdentifier: explicitModel ?? parentProfile?.modelIdentifier ?? null,
        });
        await agentCreationRegistry.registerCreatedAgent({
          agentInstanceId: record.agentInstanceIdentifier,
          createdByAgentInstanceId: input.parentAgentInstanceIdentifier,
        });
        return {
          agentInstanceIdentifier: record.agentInstanceIdentifier,
          displayName: record.displayName,
          hierarchyLevel: record.hierarchyLevel,
          parentAgentInstanceIdentifier: record.parentAgentInstanceIdentifier,
        };
      },
      removeAgent: async (agentInstanceIdentifier) => {
        await agentProfileRegistry.remove(agentInstanceIdentifier);
        await agentCreationRegistry.markRecycled(agentInstanceIdentifier);
      },
      sendMessage: async (input) => {
        if (options.agentMessageDeliveryBridge !== undefined) {
          return await options.agentMessageDeliveryBridge({
            fromAgentInstanceIdentifier: input.fromAgentInstanceIdentifier,
            toAgentInstanceIdentifier: input.toAgentInstanceIdentifier,
            text: input.text,
            ...(input.workspaceRootPath === undefined
              ? {}
              : { workspaceRootPath: input.workspaceRootPath }),
            ...(input.parentMissionIdentifier === undefined
              ? {}
              : { parentMissionIdentifier: input.parentMissionIdentifier }),
          });
        }
        const store = new CollaborationInboxStore({ baseDirectory: stateDirectory });
        const current = await store.read(input.toAgentInstanceIdentifier);
        if (current.kind === "invalid") {
          throw new Error("收件箱损坏，拒绝写入：" + current.reason);
        }
        const messages = current.kind === "valid" ? current.snapshot.messages : [];
        const messageIdentifier = "agent-message-" + randomUUID().slice(0, 8);
        const nowIso = new Date().toISOString();
        await store.save(input.toAgentInstanceIdentifier, {
          expectedRevision: current.kind === "valid" ? current.snapshot.revision : 0,
          updatedAtIso: nowIso,
          messages: [
            ...messages,
            {
              messageIdentifier,
              correlationIdentifier: messageIdentifier,
              recipientAgentInstanceId: input.toAgentInstanceIdentifier,
              senderAgentInstanceId: input.fromAgentInstanceIdentifier,
              originalSourceAgentInstanceId: input.fromAgentInstanceIdentifier,
              isRelayedRequest: false,
              taskIdentifier: "agent-message-" + messageIdentifier,
              missionIdentifier: null,
              replyToMessageIdentifier: null,
              artifactReferenceStatus: "not-provided",
              summary: input.text,
              receivedAtIso: nowIso,
              authorizationEpoch: 0,
              state: "received",
              deliveryAttemptCount: 0,
              lastFailureAtIso: null,
              deliveredAtIso: null,
              processedAtIso: null,
              completedAtIso: null,
              duplicateDeliveryCount: 0,
            },
          ],
        });
        return { messageIdentifier };
      },
      sendCrossProjectMessage: async (input) => {
        const targetProfile = await agentProfileRegistry.get(input.toAgentInstanceIdentifier);
        if (targetProfile === null) {
          throw new Error("跨项目目标 Agent 不存在：" + input.toAgentInstanceIdentifier);
        }
        if (
          input.fromProjectIdentifier !== undefined &&
          targetProfile.projectIdentifier === input.fromProjectIdentifier
        ) {
          throw new Error("目标 Agent 属于同一项目；跨项目工具只用于跨项目通信。");
        }
        if (targetProfile.hierarchyLevel !== 1) {
          throw new Error("跨项目通信只允许主 Agent 对主 Agent。");
        }
        const store = new CollaborationInboxStore({ baseDirectory: stateDirectory });
        const current = await store.read(input.toAgentInstanceIdentifier);
        if (current.kind === "invalid") {
          throw new Error("收件箱损坏，拒绝写入：" + current.reason);
        }
        const messageIdentifier = "cross-project-" + randomUUID().slice(0, 8);
        const nowIso = new Date().toISOString();
        await store.save(input.toAgentInstanceIdentifier, {
          expectedRevision: current.kind === "valid" ? current.snapshot.revision : 0,
          updatedAtIso: nowIso,
          messages: [
            ...(current.kind === "valid" ? current.snapshot.messages : []),
            {
              messageIdentifier,
              correlationIdentifier: messageIdentifier,
              recipientAgentInstanceId: input.toAgentInstanceIdentifier,
              senderAgentInstanceId: input.fromAgentInstanceIdentifier,
              originalSourceAgentInstanceId: input.fromAgentInstanceIdentifier,
              isRelayedRequest: true,
              taskIdentifier: "cross-project-" + messageIdentifier,
              missionIdentifier: null,
              replyToMessageIdentifier: null,
              artifactReferenceStatus: "not-provided",
              summary:
                "[跨项目" +
                (input.fromProjectIdentifier === undefined
                  ? ""
                  : ":" + input.fromProjectIdentifier) +
                "] " +
                input.text,
              receivedAtIso: nowIso,
              authorizationEpoch: 0,
              state: "received",
              deliveryAttemptCount: 0,
              lastFailureAtIso: null,
              deliveredAtIso: null,
              processedAtIso: null,
              completedAtIso: null,
              duplicateDeliveryCount: 0,
            },
          ],
        });
        return { messageIdentifier };
      },
      readConversationHistory: async (input) => {
        if (input.conversationIdentifier === undefined) return [];
        const missionsDirectory = path.join(stateDirectory, "missions");
        let missionDirectories: string[];
        try {
          missionDirectories = await readdir(missionsDirectory);
        } catch {
          return [];
        }
        const turns: Array<{ createdAtIso: string; prompt: string; reply: string }> = [];
        for (const missionIdentifier of missionDirectories) {
          let summary: Record<string, unknown>;
          try {
            summary = JSON.parse(
              await readFile(path.join(missionsDirectory, missionIdentifier, "summary.json"), "utf8"),
            ) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (summary["conversationIdentifier"] !== input.conversationIdentifier) continue;
          const prompt = typeof summary["prompt"] === "string" ? summary["prompt"] : "";
          if (prompt.trim() === "") continue;
          let reply = "";
          try {
            const history = JSON.parse(
              await readFile(
                path.join(stateDirectory, "run-history", missionIdentifier + ".json"),
                "utf8",
              ),
            ) as { segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }> };
            for (const segment of history.segments ?? []) {
              for (const event of segment.events ?? []) {
                if (event.kind !== "model-note" || typeof event.payloadJson !== "string") continue;
                try {
                  const payload = JSON.parse(event.payloadJson) as { text?: unknown };
                  if (typeof payload.text === "string" && payload.text.trim() !== "") reply = payload.text;
                } catch {
                  // 忽略损坏事件
                }
              }
            }
          } catch {
            continue;
          }
          if (reply.trim() === "") continue;
          turns.push({
            createdAtIso: typeof summary["createdAtIso"] === "string" ? summary["createdAtIso"] : "",
            prompt,
            reply,
          });
        }
        turns.sort((left, right) => left.createdAtIso.localeCompare(right.createdAtIso));
        return turns.slice(-input.limit);
      },
      readInbox: async (input) => {
        const store = new CollaborationInboxStore({ baseDirectory: stateDirectory });
        const current = await store.read(input.agentInstanceIdentifier);
        if (current.kind !== "valid") return [];
        return current.snapshot.messages.map((message) => ({
          messageIdentifier: message.messageIdentifier,
          senderAgentInstanceIdentifier: message.senderAgentInstanceId,
          summary: message.summary,
          receivedAtIso: message.receivedAtIso,
        }));
      },
    },
    sessionElevationStore,
    sessionElevationController,
    sessionElevationResolver,
    sessionExporter,
    sessionShutdownCoordinator,
    registeredAgentDirectory,
    reportArchiveIngestor,
    conversationTaskInsertionController,
    /**
     * TOOL-GROUP-01：skill 目录与按 agent 启用控制面（GUI 输入框技能菜单用）。
     * setAgentEnabledSkills 先跑多 skill 复合兼容检查（fail-closed），
     * 未知 skill 不静默忽略；影响范围是之后构造的执行面（后续会话消息）。
     */
    skillCatalog: skillConfigurations.map((configuration) => ({
      skillIdentifier: configuration.skillIdentifier,
      temporaryToolCount: configuration.temporaryTools.length,
      hasPromptTrack: configuration.promptText.trim().length > 0,
    })),
    skillActivationStore,
    setAgentEnabledSkills: async (
      agentInstanceIdentifier: string,
      enabledSkillIdentifiers: readonly string[],
    ): Promise<void> => {
      const unknownIdentifiers = enabledSkillIdentifiers.filter(
        (identifier) =>
          !skillConfigurations.some(
            (configuration) => configuration.skillIdentifier === identifier,
          ),
      );
      if (unknownIdentifiers.length > 0) {
        throw new DomainError(
          "temp-tool-invalid",
          `未登记的 skill: ${unknownIdentifiers.join(", ")}`,
        );
      }
      const enabledSet = new Set(enabledSkillIdentifiers);
      assertSkillSetCompatible(
        skillConfigurations.filter((configuration) =>
          enabledSet.has(configuration.skillIdentifier),
        ),
      );
      await skillActivationStore.setEnabled(agentInstanceIdentifier, enabledSkillIdentifiers);
    },
    /**
     * TOOL-INDEX-01 二期：索引式工具面（可选；缺省全量声明）。
     * 常驻集默认 searchTools/describeTools；别名解析回代表元（登记面一致）。
     * 三期：常驻名与 indexedResidentToolNames 同源（单点解析，避免两处漂移）。
     */
    indexedToolSurface:
      indexedResidentToolNames === null
        ? null
        : {
            initialToolNames: indexedResidentToolNames,
            resolveToolName: (name: string) => registry.resolveAlias(name) ?? name,
          },
    isMainAgentProposalAutoSubmitEnabled: options.isMainAgentProposalAutoSubmitEnabled,
    secondaryDispatchLoop,
    tertiaryLifecycleController,
    tertiaryRuntimeComponents,
    t08cRoutingFacade,
    /**
     * 2026-12-14（用户裁决）：主 Agent 兜底运行时**如实失败、零文本**。
     *
     * 此前默认 ScriptedRuntime 固定输出「（主 Agent 应答）任务已受理。」——
     * 该文本会落 run-history（model-note）并升格为会话 reply 气泡，
     * 但用户消息实际未经任何模型处理，属于"没有来源的气泡"（严重误导）。
     * mock 模式下主 Agent 回合现在产出空回答 + error 结束：
     * 不落 model-note、不产生气泡；「未接入模型」由界面横幅等既有渠道如实呈现。
     * （worker 默认「（mock 执行器）」保留：显式 mock 运行、文案已如实标注。）
     */
    mainRuntimeFactory:
      options.mainRuntimeFactory ??
      (() =>
        new ScriptedRuntime([
          {
            type: "finish",
            reason: "error",
            detail:
              "未配置主 Agent 模型运行时：无法产生应答（不落任何回复，避免伪造受理）。",
          },
        ])),
    workerRuntimeFactory:
      options.workerRuntimeFactory ??
      (() =>
        new ScriptedRuntime([
          { type: "text", text: "（mock 执行器）" },
          { type: "finish", reason: "success", detail: "任务完成" },
        ])),
    /**
     * 工具端口工厂：**必须接收具体 Agent 实例身份**（2026-10-02 真实实测缺陷修复）。
     *
     * 此前只有 `task`，导致 `agentInstanceId` 与 `taskExecutionId` 都用 `task.id` 合成
     * （`worker:T-001` / `task-exec:T-001`）。两个并行 mission 各有一条 `T-001` 时，
     * 二者在**读取抑制账本**（键含 agentInstanceId + taskExecutionId）上生成**完全相同的键**，
     * 于是第二个 Agent 的合法读取被误判为"同一调用源重复读取"→ `resource-already-read`
     * （真实 u2-flash 实测稳定复现：并发第二条任务必然失败）。
     */
    buildWorkerToolPort: (
      task: TaskDependencyNode,
      allowedToolNames: Set<string>,
      agentInstanceId?: string,
      workspaceRootPath?: string,
      projectIdentifier?: string,
      missionIdentifier?: string,
      conversationIdentifier?: string,
      assignedFileList?: ReadonlyArray<string>,
      executionPath?: string,
      readableFileList?: ReadonlyArray<string>,
    ) => {
      /**
       * AUDIT-REPAIR-01（2026-11-06）：**不再对 proposeGoal 走旁路**。
       *
       * 它与其它工具一样经过 ScopeGatedToolPort → PolicyWrapper：
       * 注册表存在性、允许列表、权限/询问、安装/工作时段门禁全部先生效；
       * 处理器只做「目标已激活 + mission 存在」校验并落提案。
       *
       * EXEC-01-05 收口（2026-11-09，用户裁决）：**目标模式激活不构成工具分配**。
       *
       * 此前激活时会 `effectiveAllowedToolNames.add(proposeGoal)`，等于让"激活"
       * 越过任务工具子集 —— 实测一个只被授予 `readFile` 的任务仍能成功提议目标。
       * 现改为：`proposeGoal` 必须由**任务子集**显式分配；未分配即在本地拒绝、
       * 不落盘；已分配仍照常走权限裁决（deny 即拒绝）。绝不全局自动追加。
       */
      const effectiveAllowedToolNames = new Set(allowedToolNames);
      /**
       * SENSE-01：感知四件套纳入 worker 工具执行面（与索引常驻工具同理；模型可见面在
       * mission-orchestrator 限定 L2/L3，权限仍由 PolicyWrapper 按 sense.* 能力逐次裁决）。
       * Ponder 走 `ponderReadonlyToolingFactory`，不会获得本组工具。
       */
      for (const senseToolName of SENSE_TOOL_NAMES) {
        effectiveAllowedToolNames.add(senseToolName);
      }
      /**
       * V18 P1：proposeEnvironment 模型可见面在 mission-orchestrator 限定 L2（L3 描述符剔除），
       * 执行侧 executeProposeEnvironment 再按 resolveCallerHierarchyLevel 强制 L2-only；
       * 这里放行子集使 L2 可经 PolicyWrapper（project.read 权限裁决）调用。
       */
      effectiveAllowedToolNames.add("proposeEnvironment");
      const senseToolHandlers = createSenseToolHandlersForCaller({
        manager: senseManager,
        callerAgentInstanceId: agentInstanceId ?? `worker:${task.id}`,
        projectIdentifier: projectIdentifier ?? options.projectIdentifier ?? "workspace",
        ...(workspaceRootPath === undefined ? {} : { workspaceRootPath }),
      });
      /**
       * TOOL-INDEX-01 三期：索引模式的常驻工具（searchTools/describeTools）由
       * 装配层常驻授权 —— 它们是索引模式的基础设施，不属于"任务工具子集"语义；
       * 只读元数据能力 tool.index.read 在内置 profile 默认 allow。
       * 未注册名不并入（配置错误由 tool-loop 的 indexed-surface-invalid 兜住）。
       */
      if (indexedResidentToolNames !== null) {
        for (const residentName of indexedResidentToolNames) {
          if (registry.getDescriptor(residentName) !== undefined) {
            effectiveAllowedToolNames.add(residentName);
          }
        }
      }
      const goalProposalHandler = createGoalProposalToolHandler({
        isGoalModeActivated: () => isGoalModeActivated,
        missionIdentifier,
        proposeGoalContract,
      });
      const policyPort = new ScopeGatedToolPort(
        createPolicyWrapperForAgent({
          agentInstanceId: agentInstanceId ?? `worker:${task.id}`,
          allowedToolNames: effectiveAllowedToolNames,
          factVerificationClaimIdentifier: `task-exec:${agentInstanceId ?? task.id}`,
          taskExecutionId: `task-exec:${agentInstanceId ?? task.id}`,
          useConfigurablePermissionProfileEngine: true,
          missionIdentifier: missionIdentifier ?? "unknown-mission",
          taskIdentifier: task.id,
          centralTaskSeed: {
            taskId: task.id,
            title: task.description.slice(0, 120),
            content: task.description,
            publisherId: task.publishedByRecipientId ?? "unknown-publisher",
            priorityTier: task.priorityTier ?? 0,
            dependsOn: task.dependsOn,
            /** 2026-12-21（V6 P0-3）：委派链路声明的分配文件清单随种子落盘。 */
            ...(assignedFileList === undefined ? {} : { assignedFileList }),
            ...(readableFileList === undefined ? {} : { readableFileList }),
            ...(executionPath === undefined ? {} : { executionPath }),
          },
          /**
           * REPAIR（T07E-04）：读取预算按**任务链**（mission）累计，不按单个任务。
           * 未注入时不生效（与既有行为一致）。
           */
          taskChainCumulativeBudget: taskChainCumulativeBudgetController,

          taskChainIdentifier: missionIdentifier ?? "unknown-mission",
          customToolHandlers: new Map<
            string,
            (argumentsJson: string, callId: string) => Promise<ToolCallResult>
          >([
            ...Array.from(senseToolHandlers.entries()),
            [GOAL_PROPOSAL_TOOL_NAME, goalProposalHandler],
            /**
             * PAINT-01：图像合成工具走自定义处理器。实验关闭时工具未注册，不会走到这里。
             */
            [PAINT_COMPOSE_TOOL_NAME, paintComposeToolHandler],
            /** WEB-SEARCH-01：执行层按设置 fail-closed（off/vendor 一律拒绝）。 */
            [WEB_SEARCH_TOOL_NAME, webSearchToolHandler],
            /**
             * WIRING-04-05：**回访工具**。调用者身份取 harness 注入的 agentInstanceId；
             * 模型参数里的同名字段由 `executeRecallToolCall` 拒绝。
             */
            [
              "recallClosedContext",
              async (argumentsJson: string, callId: string) => {
                const recallOutcome = await executeRecallToolCall({
                  callerAgentInstanceId: agentInstanceId ?? "",
                  taskExecutionId: `task-exec:${agentInstanceId ?? task.id}`,
                  argumentsJson,
                  recall: async (recallInput) => {
                    const recallController = contextRecallControllerFactory(
                      recallInput.callerAgentInstanceId,
                    );
                    return await recallController.recall(recallInput);
                  },
                  /**
                   * WIRING-04-05：候选只来自**该调用者自己的**已关闭胶囊（个体隔离），
                   * 并按"当前 mission 的产物关联"优先排序（只重排，不扩大候选集）。
                   */
                  listCandidateReferences: async (callerAgentInstanceId) => {
                    const capsules = await contextClosureCapsuleStore
                      .listCapsules(callerAgentInstanceId)
                      .catch(() => []);
                    const artifactDocument = await artifactRecordStore.read().catch(() => null);
                    const missionArtifactLocations =
                      missionIdentifier === null || artifactDocument === null
                        ? []
                        : artifactDocument.records
                            .filter((record) => record.missionIdentifier === missionIdentifier)
                            .map((record) => record.location);
                    return orderRecallCandidatesByArtifactAssociation({
                      capsules: capsules.map((capsule) => ({
                        contextNodeIdentifier: capsule.contextNodeIdentifier,
                        sourceRevision: capsule.contextGraphRevision,
                        artifactOrCommitReferences: capsule.artifactOrCommitReferences ?? [],
                        ...(capsule.sourceTaskIdentifier === undefined
                          ? {}
                          : { sourceTaskIdentifier: capsule.sourceTaskIdentifier }),
                      })),
                      missionArtifactLocations,
                      dependencyTaskIdentifiers: task.dependsOn,
                    });
                  },
                });
                return recallOutcome.isOk
                  ? {
                      kind: "success" as const,
                      callId,
                      outputText: recallOutcome.contentText,
                      isSideEffectFree: true,
                    }
                  : {
                      kind: "error" as const,
                      callId,
                      errorCode: "context-recall-refused",
                      errorMessage: recallOutcome.contentText,
                      /** 只读拒绝：确定没有进入副作用通道。 */
                      isIdempotencyConfirmed: true,
                      sideEffectStatus: "none" as const,
                    };
              },
            ],
            /**
             * CLUSTER-01 §5：聚类工具走**同一套**策略包装（不新建第二套门禁）。
             * 只有注册表登记且被允许列表放行的调用才会到达这里。
             */
            [
              DIAGNOSTIC_CLUSTER_TOOL_NAME,
              async (argumentsJson: string, callId: string) => {
                const parsedArguments = JSON.parse(argumentsJson) as {
                  readonly action?: string;
                  readonly event?: never;
                  readonly limit?: number;
                  readonly minimumSimilarity?: number;
                };
                const result = await executeDiagnosticClusterAction({
                  action: parsedArguments.action ?? "",
                  argumentsValue: parsedArguments,
                  context: {
                    service: diagnosticClusterService,
                    projectIdentifier: projectIdentifier ?? "workspace",
                    isReadOnlyCaller: false,
                    nowIso: () => new Date().toISOString(),
                    resolveProjectIdentifier: () => projectIdentifier ?? "workspace",
                    /** 纠正记录：写入由装配层注入，工具层不直接碰文件系统。 */
                    appendFeedback: async (feedbackInput) =>
                      await appendDiagnosticClusterFeedback({
                        stateDirectory: options.stateDirectory,
                        projectIdentifier: projectIdentifier ?? "workspace",
                        ...feedbackInput,
                      }),
                  },
                });
                return {
                  kind: "success" as const,
                  callId,
                  outputText: JSON.stringify(result),
                  isSideEffectFree: false,
                };
              },
            ],
          ]),
          /**
           * EXEC-01-04（2026-11-09）：把执行控制器与**本次归属**注入策略包装层。
           *
           * 归属由装配层从真实上下文拼出，模型既看不到也改不了；
           * attempt 暂固定 1（当前没有重试计数来源），授权 revision 取范围门禁的同一值。
           */
          processExecutionController,
          processExecutionOwnership: {
            projectIdentifier: projectIdentifier ?? "workspace",
            agentInstanceIdentifier: agentInstanceId ?? `worker:${task.id}`,
            missionIdentifier: missionIdentifier ?? null,
            taskIdentifier: task.id,
            attemptNumber: 1,
            authorizationRevision: 1,
          },
          ...(workspaceRootPath === undefined ? {} : { workspaceRootPath }),
          ...(projectIdentifier === undefined ? {} : { projectIdentifier }),
          ...(conversationIdentifier === undefined ? {} : { conversationIdentifier }),
        }),
        scopeAuthorizationGate,
      );
      return policyPort;
    },
    buildRecoveryCheckpointingToolPort,
    // T06B/ADR-0014：思索模式本地只读白名单（查看项目文件、检索文本和查询只读任务状态）。
    // 只暴露白名单工具描述符；权限裁决与策略引擎在派发与真实执行两个时点 fail-closed。
    ponderReadonlyToolingFactory: (agentInstanceId: string) => {
      /**
       * ALIGN-01-03：过滤条件是"已注册 **且** 在只读投影内"。
       * 第二项此前缺失 —— 工具面只看 ponder 自己的常量，投影再严格也管不到它。
       */
      const allowedToolNames = new Set(
        PONDER_READONLY_TOOL_NAMES.filter(
          (toolName) =>
            registry.getDescriptor(toolName) !== undefined &&
            mainAgentReadonlyProjection.isMainAgentToolAllowed(toolName),
        ),
      );
      const toolDescriptors = [...allowedToolNames]
        .map((toolName) => registry.getDescriptor(toolName))
        .filter(
          (descriptor): descriptor is ToolDescriptor => descriptor !== undefined,
        );
      return {
        toolDescriptors,
        toolPort: createPolicyWrapperForAgent({
          agentInstanceId,
          allowedToolNames,
          factVerificationClaimIdentifier: null,
          taskExecutionId: null,
          useConfigurablePermissionProfileEngine: false,
          /**
           * PAINT-01：主 Agent 直接调用图像合成时同走自定义处理器；
           * 实验关闭时工具未注册，保持"不可见也不可达"。
           */
          ...(isPaintComposeEnabled
            ? {
                customToolHandlers: new Map([
                  [PAINT_COMPOSE_TOOL_NAME, paintComposeToolHandler],
                  [WEB_SEARCH_TOOL_NAME, webSearchToolHandler],
                ]),
              }
            : {
                customToolHandlers: new Map([[WEB_SEARCH_TOOL_NAME, webSearchToolHandler]]),
              }),
        }),
      };
    },
    buildPermissionExplanation,
    // PERF-01-02（第 83 轮）：性能样本落库端口（开关关时 undefined ⇒ 不采集）
    ...(perfSamplePort === undefined ? {} : { perfSamplePort }),
    // DIAG-01（第 85 轮）：诊断事件落库端口（开关关时 undefined ⇒ 不采集）
    ...(diagnosticEventPort === undefined ? {} : { diagnosticEventPort }),
    // DIAG-01（第 113 轮）：**使命级**诊断端口（同一开关；缺省 undefined ⇒ 不采集）
    ...(missionDiagnosticEventPort === undefined ? {} : { missionDiagnosticEventPort }),
    // G2（第 130 轮）：守卫端口（缺省 undefined ⇒ 不启用）
    ...(progressGuardPort === undefined ? {} : { progressGuardPort }),
    // G3（第 133 轮）：高严谨性强制事实验证开关（缺省关 ⇒ 不传）
    ...(options.isCheckpointResumeEnabled === true
      ? { isCheckpointResumeEnabled: true }
      : {}),
    ...(options.isHighRigorEnforcementEnabled === true
      ? { isHighRigorEnforcementEnabled: true }
      : {}),
    resolveToolDescriptors: (task: TaskDependencyNode): ToolDescriptor[] => {
      const descriptors = task.toolNames
        .map((toolName) => registry.getDescriptor(toolName))
        .filter((descriptor): descriptor is ToolDescriptor => descriptor !== undefined)
        /**
         * AUDIT-REPAIR-01：目标提议工具只在目标模式激活时可见；
         * 规划器现在也能看到注册表里的它，必须在执行面再挡一次。
         */
        .filter(
          (descriptor) =>
            isGoalModeActivated || descriptor.name !== GOAL_PROPOSAL_TOOL_NAME,
        );
      /**
       * R92（③-B）：目标模式激活时，模型**额外**看到 `proposeGoal`（只能提议）。
       * 未激活时不暴露（避免"能调但一定失败"的工具面）。
       */
      if (isGoalModeActivated) {
        descriptors.push(GOAL_PROPOSAL_TOOL_DESCRIPTOR);
      }
      /**
       * TOOL-INDEX-01 三期：索引模式的常驻工具必须进 worker 候选描述符 ——
       * 否则常驻名 ∉ 候选集，tool-loop 按 fail-closed 抛 indexed-surface-invalid。
       * 仅索引模式追加；未注册名跳过（配置错误仍由 tool-loop 兜住）。
       */
      if (indexedResidentToolNames !== null) {
        for (const residentName of indexedResidentToolNames) {
          if (descriptors.some((descriptor) => descriptor.name === residentName)) {
            continue;
          }
          const residentDescriptor = registry.getDescriptor(residentName);
          if (residentDescriptor !== undefined) {
            descriptors.push(residentDescriptor);
          }
        }
      }
      return descriptors;
    },
    requireCompletionControlEvent: options.requireCompletionControlEvent ?? false,
    documentManifestGuard: async (input) => {
      const projectIdentifier = registeredProjectRoots[0]?.projectIdentifier ?? "workspace";
      return await evaluateDocumentArtifactManifestGuard({
        store: new ArtifactManifestStore({ stateDirectory }),
        projectIdentifier,
        sourceMissionIdentifier: input.missionIdentifier,
        artifactPaths: input.artifactPaths,
      });
    },
    isConversationMode: options.isConversationMode === true,
    ...(options.completionReportPolicy === undefined
      ? {}
      : { completionReportPolicy: options.completionReportPolicy }),
    ...(options.onMainAgentTurnChildrenAllTerminal === undefined
      ? {}
      : {
          onMainAgentTurnChildrenAllTerminal:
            options.onMainAgentTurnChildrenAllTerminal,
        }),
    ...(options.onAgentDelegatedChildrenAllTerminal === undefined
      ? {}
      : {
          onAgentDelegatedChildrenAllTerminal:
            options.onAgentDelegatedChildrenAllTerminal,
        }),
    // 产物对账必须使用与工具写入一致的工作区根（2026-10-02）。
    artifactWorkspaceRootPath: registeredProjectRoots[0]?.rootPath ?? process.cwd(),
    contextPromptProvider,
    /** 审查报告 P1 第二步：协调上下文投递端口（WorkerAgent 请求携带 pending 正文）。 */
    coordinationContextDeliveryPort,
    /**
     * COORD 检查点 2：**消息入库即触发一次消费**（第二条触发路径，与启动恢复共用实现）。
     * 失败不冒泡：消息处理不能被消费异常打断，下一轮入库或重启会重试。
     */
    coordinationIngestionNotifier: (missionIdentifier: string) => {
      void runCoordinationConsumptionForMission(missionIdentifier).catch(() => undefined);
    },
    guidanceControlQueue,
    contextNodeLifecycle,
    streamOutput: options.streamOutput,
    // GUI-02-01 片①：把权限询问的绝对身份透传给宿主（可选；未提供则不传该字段）。
    ...(options.onPermissionAskWithIdentity === undefined
      ? {}
      : { onPermissionAskWithIdentity: options.onPermissionAskWithIdentity }),
    permissionGuidanceStore,
    permissionAdjudicationProvider,
    permissionAdjudicationResolveParentOf: (agentInstanceId) =>
      agentCreationCreators.get(agentInstanceId) ?? null,
    collaborationInboxStore: new CollaborationInboxStore({
      baseDirectory: stateDirectory,
    }),
    ...(options.onPermissionAsk === undefined
      ? {}
      : { onPermissionAsk: options.onPermissionAsk }),
  });
  /**
   * 接线缺口第 ① 项收尾（2026-11-05）：holder 之前从未指向控制器，
   * 导致 `taskGroupInsertionPort` 永远拿到 null ⇒ 运行中插入永远推迟。
   */
  controllerHolder.current = controller;

  let startupRecoveryBootTimer: ReturnType<typeof setTimeout> | null = null;
  const scheduleStartupRecoveryBootTimer = (): void => {
    if (startupRecoveryBootTimer !== null || options.isStartupRecoveryOnBootEnabled !== true) return;
    const bootPolicy = options.startupRecoveryPolicy;
    const delayMilliseconds = bootPolicy?.startupDelayMilliseconds ?? 3000;
    startupRecoveryBootTimer = setTimeout(() => {
      void runStartupRecovery().catch((error: unknown) => {
        process.stderr.write(
          "astarray: 启动自动恢复失败: " +
            (error instanceof Error ? error.message : String(error)) +
            "\n",
        );
      });
    }, delayMilliseconds);
  };
  await runOrDeferStartupStep(() => {
    scheduleStartupRecoveryBootTimer();
  });

  /**
   * SHUTDOWN-01（2026-11-17）：**后台派生写收敛**。
   *
   * 事件回调里的 `void (async () => …)()` 不被 `shutdown()` 等待，
   * 进程退出会静默丢掉最后一次派生写（实测：目标暂停标记可能没落盘）。
   */
  const shutdown = async (): Promise<void> => {
    /** META-TOOL-01 §5：先停时序触发器调度器（清定时器+退订事件源；幂等）。 */
    temporaryToolTriggerScheduler?.stop();
    /** SENSE-01：停止感知周期轮询定时器并收敛在途读取（幂等）。 */
    await senseManager.dispose();
    /** 接线缺口第 ④ 项：先停时段检测器（幂等；未启动时返回 not-running）。 */
    if (startupRecoveryBootTimer !== null) {
      clearTimeout(startupRecoveryBootTimer);
      startupRecoveryBootTimer = null;
    }
    workWindowTransitionMonitor.stop();
    /** ALIGN-02-07：停止持续调度循环，唤醒所有等待者（幂等）。 */
    secondaryDispatchLoop.stop();
    // T07D-R1-03：先收敛在途编排（取消并等待 Worker/循环），再释放反馈进程资源。
    await controller.shutdown().catch(() => {});
    // 反馈进程**由 supervisor 独占收口**：`stop()` 内部即 `client.shutdown()` +
    // 等待子进程退出 + 置空引用。此处**不得**再单独调用 `feedbackClient.shutdown()`：
    // 子进程在收到第一个 shutdown 请求后发送 `shutdownComplete` 并 `process.exit(0)`，
    // 第二个请求永远不会有应答 ⇒ 客户端只能等到 `requestTimeoutMilliseconds`
    // （默认 5_000ms）再吞掉超时。实测：单次 stop 约 8ms，重复序列 **502ms→5014ms**。
    await supervisor?.stop().catch(() => {});
    /**
     * SHUTDOWN-01（2026-11-17）：最后收敛**后台派生写**（有界）。
     *
     * 事件回调里的 `void (async () => …)()` 此前不被关闭等待，进程退出会静默丢掉
     * 最后一次派生写（实测：目标暂停标记可能没落盘）。
     * 超时也返回，绝不把关闭挂死；不完整时留一条结构化告警，不假装全部写完。
     */
    const backgroundDrainResult = await backgroundWrites.drain({
      timeoutMilliseconds: 5_000,
    });
    if (backgroundDrainResult.timedOutCount > 0 || backgroundDrainResult.failedCount > 0) {
      console.warn(
        JSON.stringify({
          event: "shutdown-background-writes-incomplete",
          timedOutCount: backgroundDrainResult.timedOutCount,
          failedCount: backgroundDrainResult.failedCount,
        }),
      );
    }
  };

  const readMissionResultSummaries = async (
    missionId: string,
  ): Promise<Array<{ taskId: string | null; entryType: string; summary: string }>> => {
    const inMemory = inMemoryResultSummariesByMission.get(missionId);
    if (inMemory !== undefined && inMemory.length > 0) {
      return [...inMemory];
    }
    const agentInstanceIds = await workArchiveStore.listAgentIdsWithArchive(missionId);
    const summaries: Array<{ taskId: string | null; entryType: string; summary: string }> = [];
    for (const agentInstanceId of agentInstanceIds) {
      const archive = await workArchiveStore
        .readArchive(missionId, agentInstanceId)
        .catch(() => null);
      if (archive === null) {
        continue;
      }
      for (const entry of archive.entries) {
        if (entry.entryType === "result") {
          summaries.push({
            taskId: entry.taskId,
            entryType: entry.entryType,
            summary: entry.summary,
          });
        }
      }
    }
    return summaries;
  };

  /**
   * ALIGN-04-01（2026-10-28）：启动时从**权威关系索引**恢复 mission 映射。
   *
   * 只恢复"记录里明确写过"的关联；失败不阻断启动（索引是辅助恢复），但如实写到 stderr
   * —— 不静默假装恢复成功。
   */
  try {
    await controller.hydratePersistedMissionRelations();
  } catch (error) {
    process.stderr.write(
      `astarray: 关系索引恢复失败（本次不恢复 mission 映射）: ${(error as Error).message}\n`,
    );
  }

  /**
   * 启动自动恢复 Phase 1（2026-11-05）：**只读**扫描，不恢复。
   * 返回"如果现在启动会恢复哪些/跳过哪些/为什么"，供 GUI/CLI 展示与测试使用。
   */
  const scanStartupRecovery = async (): Promise<StartupRecoveryReport> => {
    const policySource =
      options.startupRecoveryPolicy === undefined
        ? (await startupRecoveryPolicyStore.readPolicy()).policy
        : parseStartupRecoveryPolicy(options.startupRecoveryPolicy);
    const nowIso = new Date().toISOString();
    const relations = await missionRelationIndexStore.listAll();
    return scanStartupRecoveryCandidates({
      nowIso,
      policy: policySource,
      /**
       * 机器负载采样：Windows 的 loadavg 不可靠（通常为 0），
       * 由内存占用兜底；真正无负载时动态上限取配置上限。
       */
      capacitySample: {
        cpuCount: Math.max(1, os.cpus().length),
        loadAverage1m:
          process.platform === "win32" ? null : (os.loadavg()[0] ?? null),
        freeMemoryBytes: os.freemem(),
        totalMemoryBytes: os.totalmem(),
      },
      ports: {
        listMissionRelations: async () =>
          relations.map((relation) => ({
            missionIdentifier: relation.missionIdentifier,
            projectIdentifier: relation.projectIdentifier,
            conversationIdentifier: relation.conversationIdentifier,
            taskSequenceIdentifier: relation.taskSequenceIdentifier,
            taskIdentifier: relation.taskIdentifier,
            sequenceOwnerAgentInstanceIdentifier:
              relation.sequenceOwnerAgentInstanceIdentifier,
          })),
        readMissionSummary: async (missionIdentifier) => {
          const mission = await missionManager
            .getMissionStatus(missionIdentifier)
            .catch(() => null);
          return mission === null
            ? null
            : {
                status: mission.summary?.status ?? null,
                mode: mission.summary?.mode ?? null,
              };
        },
        /**
         * Phase 3（2026-11-05）：从 mission 元数据派生恢复标签。
         * - 任务链工具含非 none 的 mutationKind ⇒ has-writes；
         * - 有 blocked 且原因含授权/权限 ⇒ needs-permission；
         * - 都不命中 ⇒ normal；读不到 mission ⇒ unknown（不猜）。
         */
        readMissionLabels: async (missionIdentifier) => {
          const mission = await missionManager
            .getMissionStatus(missionIdentifier)
            .catch(() => null);
          if (mission === null || mission.taskChain === null) return ["unknown"];
          const toolNames = new Set(
            mission.taskChain.tasks.flatMap((task) => task.toolNames),
          );
          const hasWrites = registry
            .getFullDescriptors()
            .some(
              (descriptor) =>
                toolNames.has(descriptor.name) &&
                descriptor.mutationKind !== "none",
            );
          const needsPermission = registry
            .getFullDescriptors()
            .some(
              (descriptor) =>
                toolNames.has(descriptor.name) &&
                descriptor.authorizationPolicy !== "standard",
            );
          const labels: string[] = [];
          if (hasWrites) labels.push("has-writes");
          if (needsPermission) labels.push("needs-permission");
          return labels.length === 0 ? ["normal"] : labels;
        },
        readLeaseExpiresAtIso: async (missionIdentifier) => {
          const summary = await missionLeaseStore
            .readLeaseSummary(missionIdentifier, processInstanceId)
            .catch(() => null);
          return summary?.renewsUntilIso ?? null;
        },
        listSequenceTasks: async () => {
          const sequences = await agentTaskSequenceStore.listAllSequences();
          const tasks: {
            ownerAgentInstanceIdentifier: string;
            sequenceIdentifier: string;
            taskIdentifier: string;
            status: string;
            priorityTier: number | null;
            sequenceOrdinal: number | null;
          }[] = [];
          for (const entry of sequences) {
            for (const node of entry.sequence.nodes) {
              tasks.push({
                ownerAgentInstanceIdentifier: entry.ownerAgentInstanceId,
                sequenceIdentifier: entry.sequence.sequenceId,
                taskIdentifier: node.taskId,
                status: node.status,
                priorityTier: node.priorityTier ?? null,
                sequenceOrdinal: node.sequenceOrdinal ?? null,
              });
            }
          }
          return tasks;
        },
        readSequenceTask: async (input) => {
          const snapshot = await sequenceStatusController
            .getSnapshot({
              ownerAgentInstanceId: input.ownerAgentInstanceIdentifier,
              sequenceId: input.sequenceIdentifier,
              viewer: input.viewer,
            })
            .catch(() => null);
          const node = snapshot?.nodes.find(
            (candidate) => candidate.taskId === input.taskIdentifier,
          );
          if (node === undefined) return null;
          return {
            status: node.status,
            priorityTier: node.priorityTier ?? null,
            sequenceOrdinal: node.sequenceOrdinal ?? null,
          };
        },
      },
    });
  };

  /**
   * 启动自动恢复 Phase 2（2026-11-05）：扫描 + 执行（默认策略关闭时不会恢复任何任务）。
   * 只恢复 mission-backed 候选；sequence-only 如实标"待派发"。
   */
  /**
 * COORD 检查点 2（2026-11-16）：**单个 mission 的协调消息消费**。
 *
 * 启动恢复与"消息入库通知"共用这一处实现，避免两条触发路径语义漂移：
 * 幂等消费 → 应用标识 → 权威任务链状态更新（revision 保护）。
 */
  /**
   * P1-1（2026-11-17）：**业务应用台账**（持久化处理意图与结论）。
   *
   * 崩溃窗口在这里被关掉：先写 `pending` 意图，再更新权威状态，最后写结论；
   * 重启时由 `drainCoordinationTaskApplications` 补齐 pending/failed 条目。
   */
  const coordinationTaskApplicationLedger = new CoordinationTaskApplicationLedger({
    baseDirectory: stateDirectory,
  });

  /**
   * P1-1（2026-11-17）：**权威状态更新（幂等）**。
   *
   * 与"协调处理进度"分开：消费器把消息标 applied 只代表协调层处理过；
   * 这里才把结果落到权威任务状态（运行中 mission 打调度器，否则写任务链）。
   */
  const applyCoordinationMessageToAuthoritativeState = async (input: {
    readonly missionIdentifier: string;
    readonly messageIdentifier: string;
    readonly recipientId: string;
  }): Promise<void> => {
    const coordinationMessage = await coordinationMailboxJournal.findMessageByIdentifier(
      input.recipientId,
      input.messageIdentifier,
    );
    /** 消息不在邮箱里 ⇒ 没有可应用的业务事实；台账会被标 completed（不是丢失）。 */
    if (coordinationMessage === null) {
      return;
    }
    const coordinationTaskStatus = resolveCoordinationTaskStatus(coordinationMessage.payload);
    const coordinationTaskIdentifier = coordinationMessage.taskIdentifier ?? null;
    /**
     * P1-2（2026-11-17）：**协调完成入口不得绕过权威完成门禁**。
     *
     * 一条带 success 的协调消息不能把任务判成 done：必须来源是受派个体、
     * mission/project 一致、任务仍在执行，且携带完成收据。协调消息本身不携带收据
     * ⇒ done 一律被拒（失败反馈仍可如实推进）。
     */
    if (coordinationTaskStatus !== null && coordinationTaskIdentifier !== null) {
      const missionTaskChain = await taskStore
        .readTaskChain(input.missionIdentifier)
        .catch(() => null);
      const coordinationTask = missionTaskChain?.tasks.find(
        (candidate) => candidate.id === coordinationTaskIdentifier,
      );
      const missionSummary = await missionManager
        .readSummary(input.missionIdentifier)
        .catch(() => null);
      /** P1-2：审查状态取**权威裁决存储**，不靠任务类型猜测。 */
      const storedCompletionVerdict = await completionVerdictStore
        .read(input.missionIdentifier, coordinationTaskIdentifier)
        .catch(() => null);
      const completionDecision = evaluateAuthoritativeCompletion({
        entryKind: "coordination-message",
        isCompletionReceiptRequired: true,
        completionReceipt: null,
        requiresCompletionControlEvent: false,
        /**
         * WIRING-04-04：消息自带版本/尝试 vs 任务链当前 revision。
         * 执行尝试当前**没有权威来源**（任务节点无该字段）⇒ 传 null，如实记为不可验证。
         */
        messageTaskRevision: coordinationMessage.taskRevision ?? null,
        messageExecutionAttempt: coordinationMessage.executionAttempt ?? null,
        currentTaskRevision: missionTaskChain?.revision ?? null,
        /** D4（2026-11-23）：当前尝试取**权威任务链节点**（旧文档无该字段 ⇒ null ⇒ 不可验证）。 */
        currentExecutionAttempt: coordinationTask?.executionAttempt ?? null,
        outcome: coordinationTaskStatus,
        sourceAgentInstanceIdentifier:
          coordinationMessage.source.sourceType === "agent"
            ? coordinationMessage.source.agentInstanceId
            : null,
        messageMissionIdentifier: coordinationMessage.missionIdentifier ?? null,
        messageProjectIdentifier: coordinationMessage.projectIdentifier ?? null,
        task:
          coordinationTask === undefined
            ? null
            : {
                id: coordinationTask.id,
                status: coordinationTask.status,
                assignedAgentId: coordinationTask.assignedAgentId ?? null,
                taskType: coordinationTask.taskType,
              },
        missionProjectIdentifier: missionSummary?.projectIdentifier ?? null,
        /**
         * 审查状态：审查型任务视为"审查中"；其它任务暂按 none。
         * 注意（如实记录）：这里**尚未**读取完成裁决存储，
         * 因此"已有返修/通过结论"的覆盖保护只在裁决接入后完全生效。
         */
        reviewState: resolveReviewStateForCoordination({
          verdict: storedCompletionVerdict?.verdict ?? null,
          taskType: coordinationTask?.taskType ?? null,
        }),
      });
      if (!completionDecision.isAccepted) {
        /**
         * 明确记录并抛出（不静默跳过）：这是"被门禁拒绝"，不是"一切正常"。
         * 台账会记 failed + 原因，重启后重试仍会被同样拒绝——不会误判完成。
         */
        await coordinationMailboxJournal.recordApplicationState({
          recipientId: input.recipientId,
          messageId: input.messageIdentifier,
          state: "blocked",
          reason: `${completionDecision.code}: ${completionDecision.reason}`,
          targetStateVersion: null,
          updatedAtIso: new Date().toISOString(),
        });
        throw new DomainError(
          "coordination-completion-rejected",
          `${completionDecision.code}: ${completionDecision.reason}`,
        );
      }
    }
    /**
     * 运行中的 mission：调度器只重算内存图、不重读任务链，因此必须**先**打到
     * `activeOrchestrators` 里的 scheduler；只有 mission 未运行时才只写任务链。
     */
    if (coordinationTaskStatus !== null && coordinationTaskIdentifier !== null) {
      const activeApplication = await controller.applyCoordinationTaskOutcome({
        missionIdentifier: input.missionIdentifier,
        taskIdentifier: coordinationTaskIdentifier,
        outcome: coordinationTaskStatus,
        /** WIRING-04-03：只有通过权威完成校验（本函数前段已判定）才发放凭证。 */
        ...(coordinationTaskStatus === "done"
          ? {
              completionAuthorization: {
                code: "authoritative-completion-accepted" as const,
                decidedAtIso: new Date().toISOString(),
              },
            }
          : {}),
      });
      if (activeApplication.outcome === "applied-to-active-scheduler") {
        return;
      }
    }
    await applyCoordinationMessageToTaskState({
      taskStore,
      missionIdentifiers: [input.missionIdentifier],
      message: {
        messageIdentifier: input.messageIdentifier,
        taskIdentifier: coordinationTaskIdentifier,
        payload: coordinationMessage.payload,
      },
      /** WIRING-04-03：非活动 mission 的 done 同样需要权威校验凭证。 */
      ...(coordinationTaskStatus === "done"
        ? {
            completionAuthorization: {
              code: "authoritative-completion-accepted" as const,
              decidedAtIso: new Date().toISOString(),
            },
          }
        : {}),
    });
  };

  /**
   * COORD 检查点 2（2026-11-16）：**单个 mission 的协调消息消费**。
   *
   * 启动恢复与"消息入库通知"共用这一处实现，避免两条触发路径语义漂移：
   * 幂等消费 → 持久化业务应用意图 → 权威状态更新（revision 保护）→ 回执。
   */
  const runCoordinationConsumptionForMission = async (
    missionIdentifier: string,
  ): Promise<void> => {
    const coordinationRecipientId = `scheduler:${missionIdentifier}`;
    await runCoordinationConsumptionOnce({
      consumer: coordinationMessageConsumer,
      journal: coordinationMailboxJournal,
      partitionKey: coordinationPartitionKey,
      recipientId: coordinationRecipientId,
      ownerInstanceIdentifier: `coordination-consumption:${process.pid}`,
      leaseTtlMilliseconds: 30_000,
      toSnapshot: (message) => ({ lastAppliedMessageId: message.messageId }),
      ledger: coordinationTaskApplicationLedger,
      missionIdentifier,
      applyMessage: async ({ messageIdentifier }) =>
        applyCoordinationMessageToAuthoritativeState({
          missionIdentifier,
          messageIdentifier,
          recipientId: coordinationRecipientId,
        }),
    });
  };

const runStartupRecovery = async (): Promise<{
    scan: StartupRecoveryReport;
    run: StartupRecoveryRunReport;
  }> => {
    const scan = await scanStartupRecovery();
    const run = await runStartupRecoveryPlan({
      plan: scan,
      policy: scan.policy,
      ports: {
        resumeMission: (missionIdentifier) => controller.resumeMission(missionIdentifier),
        readAttemptCount: async (missionIdentifier) =>
          (await startupRecoveryAttemptStore.readAttempt(missionIdentifier))
            ?.attemptCount ?? 0,
        recordAttempt: async (input) => {
          await startupRecoveryAttemptStore.recordAttempt(input);
        },
        sleep: (milliseconds) =>
          new Promise((resolve) => setTimeout(resolve, milliseconds)),
        nowIso: () => new Date().toISOString(),
        readWorkWindowState: async (missionIdentifier) => {
          const relation = await missionRelationIndexStore
            .read(missionIdentifier)
            .catch(() => null);
          const rules = await projectWorkWindowStore
            .readRules(relation?.projectIdentifier ?? undefined)
            .catch(() => []);
          const decision = evaluateWorkWindowGate({
            gatePoint: "dispatch",
            nowIso: new Date().toISOString(),
            rules,
            pauseReasonState: createPauseReasonState(),
          });
          return decision.kind === "allow"
            ? { isOpen: true, reason: decision.reason }
            : { isOpen: false, reason: decision.reason };
        },
      },
    });
    await startupRecoveryReportStore.writeReport({
      scan,
      run,
      generatedAtIso: new Date().toISOString(),
    });
    /**
     * COORD 检查点 2（2026-11-16）：**启动恢复是消费的真实触发点**。
     *
     * 入库 → 幂等消费 → **权威任务链状态更新**（`updateTaskChain`，带 revision 保护）。
     * 单个 mission 失败不影响其它 mission，也不阻塞启动；
     * ready set 重算与派发仍由各 mission 既有的 DagScheduler／orchestrator 循环负责，
     * 这里不另造调度器，也不维护第二套任务真相。
     */
    try {
      const missionIdentifiers = await missionManager.listMissionIds();
      for (const missionIdentifier of missionIdentifiers) {
        await runCoordinationConsumptionForMission(missionIdentifier);
      }
      /**
       * P1-1（2026-11-17）：**补齐崩溃窗口**。
       *
       * 消费已 applied 但权威状态没写（意图 pending），或业务写了但回执没写（仍 pending），
       * 都要在启动恢复里重放一次；业务更新幂等 ⇒ 不会重复释放槽位或派发。
       */
      /**
       * WIRING-04-02：**投递投影补写**（2026-11-17）。
       *
       * 投递顺序是"先回执、后邮箱投影"；若投影写失败，邮箱仍是未投递，
       * 但回执已记下 delivered ⇒ 启动时按回执补写，不重发模型请求。
       */
      await reconcileContextDeliveryProjection({
        journal: coordinationMailboxJournal,
        admissionController: coordinationContextAdmission,
        partitionKey: coordinationPartitionKey,
      }).catch(() => undefined);

      /**
       * WIRING-04-01：**一次性旧状态迁移**（2026-11-17）。
       *
       * 早期数据可能 journal 已 applied 但无业务意图；迁移只做标记，
       * 有权威证据才补 completed，缺证据标 needs-reconciliation，**绝不自动重放**。
       * 迁移失败不写标记（下次启动重试），且不阻塞启动。
       */
      const legacyMigrationMarkerPath = path.join(
        stateDirectory,
        "coordination",
        "legacy-migration.done",
      );
      const hasLegacyMigrationRun = await access(legacyMigrationMarkerPath)
        .then(() => true)
        .catch(() => false);
      if (!hasLegacyMigrationRun) {
        await migrateLegacyAppliedMessagesWithoutIntent({
          journal: coordinationMailboxJournal,
          ledger: coordinationTaskApplicationLedger,
          isAppliedInAuthoritativeState: async ({ messageIdentifier }) => {
            const partitionState = await coordinationStateStore.readState(
              coordinationPartitionKey,
            );
            return (
              partitionState?.appliedMessages.some(
                (appliedMessage) => appliedMessage.messageIdentifier === messageIdentifier,
              ) === true
            );
          },
        });
        await mkdir(path.dirname(legacyMigrationMarkerPath), { recursive: true });
        /** 标记文件同样走 atomic-json（架构守卫禁止白名单外直接写文件）。 */
        await writeAtomicJson(legacyMigrationMarkerPath, {
          completedAtIso: new Date().toISOString(),
        });
      }

      /**
       * WIRING-04-01 第二步（2026-11-17）：启动恢复改用**对账**而不是盲目重放。
       *
       * - 权威状态里已有同消息应用证据 ⇒ 只补 completed（不重放业务）；
       * - 没有证据 ⇒ 才补做；
       * - 分区状态文档里的 `appliedMessages` 就是"同消息幂等证据"，与快照同一原子写入。
       */
      await reconcileCoordinationTaskApplications({
        ledger: coordinationTaskApplicationLedger,
        isAppliedInAuthoritativeState: async ({ messageIdentifier }) => {
          const partitionState = await coordinationStateStore.readState(coordinationPartitionKey);
          return (
            partitionState?.appliedMessages.some(
              (appliedMessage) => appliedMessage.messageIdentifier === messageIdentifier,
            ) === true
          );
        },
        applyMessage: async ({ messageIdentifier, missionIdentifier }) => {
          if (missionIdentifier === null) {
            return;
          }
          await applyCoordinationMessageToAuthoritativeState({
            missionIdentifier,
            messageIdentifier,
            recipientId: `scheduler:${missionIdentifier}`,
          });
        },
      });
    } catch {
      /** 启动消费失败不阻塞启动：协调消息留待下次入库通知或下次启动处理。 */
    }
    return { scan, run };
  };

  const readStartupRecoveryReport = async (): Promise<StartupRecoveryBootReport | null> =>
    startupRecoveryReportStore.readReport();

  let runtimeActivatePromise: Promise<void> | null = null;
  const activate = async (): Promise<void> => {
    if (!deferStart) return;
    if (runtimeActivatePromise !== null) return runtimeActivatePromise;
    runtimeActivatePromise = (async () => {
      for (const step of deferredStartTasks) {
        await step();
      }
      for (const handler of feedbackHandlers) {
        feedbackClient?.onMessage(handler);
      }
      controller.markRuntimeActivated();
    })().catch((error: unknown) => {
      runtimeActivatePromise = null;
      throw error;
    });
    return runtimeActivatePromise;
  };

  return {
    listRegisteredToolNames: () => registry.getFullDescriptors().map((descriptor) => descriptor.name),
    setWebSearchToolModelVisibility: (isVisible: boolean) => {
      registry.setHiddenFromModel(WEB_SEARCH_TOOL_NAME, !isVisible);
    },
    diagnosticClusterService,
    humanWorktreeObserver,
  sensitivePlaceholderVault,
    coordinationMailboxJournal,
    coordinationMessageConsumer,
    coordinationRetryStore,
    coordinationWakeCoordinator,
    coordinationSubmissionIdentityStore,
    controlBypass: coordinationControlBypass,
    contextAdmissionController: coordinationContextAdmission,
    admitCoordinationContext,
    verifyCoordinationReplyArtifacts: verifyReplyArtifactReferences,
    resolveCoordinationSubmission: async (input: {
      sourceIdentifier: string;
      requestIdentifier?: string;
      contentFingerprint: string;
    }) => {
      const outcome = await coordinationSubmissionIdentityStore.submit({
        partitionKey: coordinationPartitionKey,
        sourceIdentifier: input.sourceIdentifier,
        ...(input.requestIdentifier === undefined
          ? {}
          : { requestIdentifier: input.requestIdentifier }),
        contentFingerprint: input.contentFingerprint,
      });
      if (outcome.outcome === "created" || outcome.outcome === "reused") {
        return {
          outcome: outcome.outcome,
          messageIdentifier: outcome.record.messageIdentifier,
          recoveryToken: outcome.record.recoveryToken,
        };
      }
      if (outcome.outcome === "conflict") {
        return { outcome: "conflict", messageIdentifier: outcome.existingRecord.messageIdentifier };
      }
      return { outcome: "invalid", reason: outcome.reason };
    },
    recomputeCoordinationReadySet: async (input: {
      partitionKey?: string;
      selectReadyTasks: () => Promise<readonly string[]>;
    }) =>
      await coordinationWakeCoordinator.recomputeIfWakePending({
        partitionKey: input.partitionKey ?? coordinationPartitionKey,
        selectReadyTasks: input.selectReadyTasks,
      }),
    readCoordinationMessageStatus: async (messageIdentifier?: string) =>
      await coordinationMailboxJournal.readMessageStatusView({
        recipientId: `agent:${options.mainAgentInstanceId ?? "main-agent"}`,
        ...(messageIdentifier === undefined ? {} : { messageId: messageIdentifier }),
      }),
    coordinationPartitionKey,
    taskChainCumulativeBudget: taskChainCumulativeBudgetController,
    scanStartupRecovery,
    runStartupRecovery,
    readStartupRecoveryReport,
    processExecutionController,
    sense: senseManager,
    readTertiaryHandoff: (input: { readonly agentInstanceId: string }) =>
      readLatestTertiaryHandoff({
        handoffDirectoryPath: path.join(stateDirectory, "agent-handoffs"),
        agentInstanceId: input.agentInstanceId,
      }),
    executionEnvironmentRegistry,
    startupRecoveryReportStore,
    startupRecoveryPolicyStore,
    controller,
    missionManager,
    taskStore,
    get supervisor() { return supervisor; },
    get feedbackClient() { return feedbackClient; },
    runtimeKind: options.runtimeKind ?? "mock",
    get isFeedbackProcessIndependent() { return feedbackClient !== null; },
    activate,
    requiresCompletionControlEvent: options.requireCompletionControlEvent ?? false,
    missionLeaseStore,
    processInstanceId,
    registeredAgentDirectory,
    reconnaissanceController,
    taskSequenceManageController: sequenceManageController,
    /** ALIGN-02-03：只读序列状态控制面（选择/快照对照；不派发）。 */
    taskSequenceStatusController: sequenceStatusController,
    secondaryDispatchLoop,
    standaloneWorkflowRunner,
    readMissionResultSummaries,
    globalContextBudgetStore,
    scopedSettingsStore,
    agentModelBindingStore,
    missionRuntimeRegistry,
    artifactRecordStore,
    projectWorkWindowStore,
    workWindowTransitionMonitor,
    taskLedgerDivergenceJournal,
    goalModeStateStore,
    goalContractStore,
    goalMissionBindingStore,
    goalGateCache,
    goalGateHydration,
    completionReceiptStore,
    completionVerdictStore,
    activateGoalMode,
    getGoalModeActivation,
    createGoalContract,
    bindMissionToGoal,
    unbindMissionFromGoal,
    closeGoalExperiment,
    describeGoalStatus,
    proposeGoalContract,
    confirmGoalContract,
    invalidateGoalEvidence,
    appointIndependentReview,
    recordIndependentVerdict,
    registerAgentIdentity,
    recomputeGoalPotential,
    reconcileGoalTaskGroup,
    replanGoal,
    getNotificationPreferences,
    getAuthenticatedUserId,
    previewScopedPermissionChange,
    confirmScopedPermissionChange,
    isScopedPermissionChangeWidening,
    updateNotificationPreferences,
    reconcileMissionTask,
    sendMissionInstruction,
    dispatchMissionTask,
    reviseMissionTask,
    rewireMissionTaskDependencies,
    injectMissionTask,
    removeMissionTask,
    applyTaskLedgerWriteBack,
    bindRequirementTaskMapping,
    deactivateGoal,
    updateGoalContract,
    refreshGoalGateCache,
    experimentSettingsStore,
    toolPackageLifecycleService,
    toolPackageZipInstaller,
    contextRuntimeEventStore,
    guidanceControlQueue,
    longToolCheckpointController,
    guidanceSubmissionJournal,
    guidanceChangeIntentController,
    guidanceChangeIntentJournal,
    authenticatedUserId,
    authenticatedUserSource,
    hasBackupDeletionControlPort: backupDeletionControlPort !== null,
    hasInstallationUserPort: installationUserPort !== null,
    registeredProjectRoots,
    scopeAuthorizationGate,
    accuracyPolicyStore,
    accuracyAttemptJournal,
    accuracyVerificationAuditLog,
    localPreservationService,
    humanVerificationController,
    contextClosureCapsuleStore,
    contextGraphStore,
    mainAgentInstanceId,
    sessionElevationStore,
    sessionElevationController,
    shutdown,
  };
}

import type { FeedbackTransportPort } from "../core/types.js";

function createNoopFeedbackTransport(): FeedbackTransportPort {
  return {
    enqueue: async () => {},
    queryHealth: async () => ({
      isHealthy: true,
      processPid: null,
      protocolVersion: 1,
      queuedMessageCount: 0,
    }),
    shutdown: async () => {},
    setAgentStatus: () => {},
    onMessage: () => {},
  };
}



