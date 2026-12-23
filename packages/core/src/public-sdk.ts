/**
 * Astarray 公开 SDK facade（T07D-08 / T07D-R1-01）。
 *
 * 应用服务从安装包公开 exports 创建：运行时资源由应用层装配与回收，
 * 消费者不导入 MainController、TUI bootstrap 或内部存储路径。
 * 会话/任务状态迁移在此冻结；提交/查询/取消委托给同一主控制器。
 */
import type { ToolPublicDocumentationRegistryEntry } from "./tools/tool-public-documentation-registry.js";
import { promises as fs } from "node:fs";
import { AgentCreationRegistry } from "./orchestration/agent-parent-binding-store.js";
import { AgentProfileRegistry } from "./orchestration/agent-profile-registry.js";
import { toolNamesAllowedByDefault } from "./orchestration/permission-tool-mapping.js";
import { PermissionCapabilityCatalog } from "./tools/permission-capability-catalog.js";
import { LongRunReportStore } from "./orchestration/long-run-report-store.js";
import {
  parseDelegatedThinkingIntensity,
  type DelegatedThinkingIntensity,
} from "./orchestration/delegated-tool-scope.js";
import type { AgentRole } from "./core/types.js";
import { CollaborationInboxStore } from "./orchestration/collaboration-inbox-store.js";
import { ArtifactManifestStore } from "./orchestration/artifact-manifest-store.js";
import { formatConversationContext } from "./orchestration/conversation-context.js";
import { EnvironmentProposalStore } from "./orchestration/environment-proposal-store.js";
import { TieredAuthorizationStore } from "./orchestration/tiered-authorization-store.js";
import { TieredAuthorizationExecutor, type TieredAuthorizationExecutionResult } from "./orchestration/tiered-authorization-executor.js";
import { TieredSandboxCommandRunner } from "./orchestration/tiered-sandbox-command-runner.js";
import { executeApprovedInstallationPlan, type InstallExecutionRecord } from "./orchestration/environment-installation-executor.js";
import { CapabilityProbeStore } from "./orchestration/capability-probe-store.js";
import type { CapabilityProbeRecord } from "./orchestration/agent-environment-contract.js";
import { ProcessExecutionInstallRunner } from "./orchestration/process-execution-install-runner.js";
import { execFile } from "node:child_process";
import { TaskStore } from "./infra/task-store.js";
import { DecisionSubmissionStore } from "./orchestration/decision-submission.js";
import { DecisionWritebackStore } from "./orchestration/decision-writeback.js";
import { applyUserDecision as applyUserDecisionUseCase, type ApplyUserDecisionOutcome } from "./orchestration/decision-application.js";
import { submitDecision, type SubmitDecisionOutcome } from "./orchestration/decision-submission.js";
import { createClarificationUserChannel } from "./orchestration/clarification-decision-channel.js";
import { createSecretaryDecisionChannel, type SecretaryDecisionDispatcher } from "./orchestration/secretary-decision-channel.js";
import { UserClarificationStore } from "./orchestration/user-clarification.js";
import {
  EscalationRequestStore,
  EscalationWorkflow,
  type EscalationHandleOutcome,
  type EscalationOpenOutcome,
} from "./orchestration/escalation-workflow.js";
import type { EscalationRecord } from "./orchestration/escalation-contract.js";
import {
  writeEscalationDecisionWriteBack,
  writeEscalationUserSubmission,
} from "./orchestration/escalation-user-channel-store.js";
import { CollaborationOutboxTransport } from "./orchestration/collaboration-outbox-transport.js";
import {
  sendCollaborationRequest,
  type CollaborationRequestOutcome,
} from "./orchestration/collaboration-request-service.js";
import path from "node:path";
import type { SessionPermissionElevationRecord } from "./tools/session-permission-elevation.js";
export { DiagnosticClusterService } from "./orchestration/diagnostic-cluster-service.js";
import type { DiagnosticClusterInput } from "./orchestration/diagnostic-clusterer.js";
import type { DiagnosticEvent } from "./orchestration/diagnostic-event-store.js";
export type {
  DiagnosticClusteringStatus,
  DiagnosticClusteringStatus as PublicDiagnosticClusteringStatus,
} from "./orchestration/diagnostic-cluster-service.js";
import { redactSensitiveText } from "./orchestration/diagnostic-event-store.js";
import type { ScopedSettingsDocument } from "./orchestration/scoped-settings-store.js";
import type { StartupRecoveryPolicy } from "./orchestration/startup-recovery-policy.js";
import { parseStartupRecoveryPolicy } from "./orchestration/startup-recovery-policy.js";
import type { ToolHelpResponseV1 } from "./tools/tool-help-recall-controller.js";
import type {
  ContinuationBreakpointView,
  ContinuationRequestResult,
} from "./orchestration/continuation-breakpoint.js";
import type {
  DelegatedAgentCommunicationGrant,
  DelegatedMessageType,
  DelegationValidationContext,
} from "./orchestration/agent-communication-delegation.js";
import type { StartupRecoveryReport } from "./orchestration/startup-recovery-scanner.js";
import type { StartupRecoveryRunReport } from "./orchestration/startup-recovery-runner.js";
import type { ArtifactRecord } from "./orchestration/artifact-record-store.js";
import { AgentModelBindingStore } from "./orchestration/agent-model-binding-store.js";
import {
  purposeForHierarchy,
  resolvePurposeModelSelection,
} from "./orchestration/purpose-model-policy.js";
import {
  ModelSwitchAuditStore,
  assertSwitchBudget,
} from "./orchestration/model-switch-audit.js";
import { ManualModelSelectionStore } from "./orchestration/manual-model-selection-store.js";
import { ModelRuntimePool } from "./runtime/model-runtime-pool.js";
import { InterjectionQueue } from "./runtime/interjection-queue.js";
import type { InterjectionPort } from "./runtime/tool-loop.js";
import type {
  ModelBindingDocument,
  ModelBindingScope,
  ResolvedModelBinding,
} from "./orchestration/agent-model-binding-store.js";
import type { ParameterAuthorizationRule } from "./tools/parameter-authorization.js";

// 装配层内部使用（不是再导出）：把真实用量观测接到账目存储上（2026-10-06 接线）。
import { createProviderUsageLedgerObserver } from "./orchestration/provider-usage-ledger-observer.js";
import {
  RawExchangeStore,
  createRawExchangeSink,
} from "./orchestration/raw-exchange-store.js";
import { setRawExchangeSink } from "./runtime/raw-exchange-journal.js";
// GUI-02-02：存档域目录名是 `sanitizePathSegment` 的转义形式，列表返回时必须解码回身份。
import { decodePathSegment } from "./orchestration/work-archive-store.js";
import {
  detectPermissionGuidanceInstructionIntent,
  selectUniqueRecentlyDecidedAsk,
} from "./orchestration/permission-guidance-user-instruction.js";
// GUI-02-01 片②：权限询问的请求实体与公共事件（门面统一负责"登记 + 广播"）。
import {
  PermissionAskRequestStore,
  type PermissionAskRequestRecord,
} from "./orchestration/permission-ask-request-store.js";
import type { UserClarificationRequest } from "./orchestration/user-clarification.js";
import type {
  InstallationInquiryAnswer,
  InstallationInquiryRecord,
} from "./tools/installation-inquiry-registry.js";
import { InstallationInquiryRegistry } from "./tools/installation-inquiry-registry.js";
import { InstallationGateInterfacePort } from "./tools/installation-gate-interface-port.js";
import { buildPermissionAskEvent } from "./orchestration/permission-ask-event.js";
// GUI-02-02：界面所需的安全预览由核心本地生成（脱敏 + 限长 + 敏感路径回退受控详情）。
import { buildPermissionAskSafePreview } from "./orchestration/permission-ask-safe-preview.js";
import {
  PermissionAskDecisionEntryService,
  type PermissionAskAuthorityPort,
} from "./orchestration/permission-ask-decision-entry.js";
import { UsageLedgerStore } from "./orchestration/usage-ledger-store.js";
import { RunHistoryStore } from "./orchestration/run-history-store.js";
import { extractFirstJsonObject } from "./orchestration/json-object-extraction.js";
import {
  ProjectSettingsStore,
  type PlanningLayer,
} from "./orchestration/project-settings-store.js";
import {
  analyzeLegacyIdentityAssociations,
  collectLegacyIdentitySnapshot,
} from "./orchestration/legacy-identity-migration.js";
import type { LegacyIdentityAudit } from "./orchestration/legacy-identity-migration.js";
/**
 * USAGE-01-02 预算预留/结算：并发 revision、未知用量保守占用、跨模型分账。
 * 口径（默认，待用户确认）：只限 token 与请求数；金额估价一律"未估算"。
 */
export {
  computeUsageReservationFingerprint,
  createUsageBudgetState,
  describeUsageBudgetAfterModelSwitch,
  evaluateUsageBudgetView,
  reserveUsageBudget,
  settleUsageBudget,
  type UsageBudgetPolicy,
  type UsageBudgetReserveOutcome,
  type UsageBudgetSettleOutcome,
  type UsageBudgetState,
  type UsageBudgetView,
  type UsageReservation,
} from "./orchestration/usage-budget-reservation.js";
// SMART-01-04：指令窗口与三分钟期限必须由**产品入口**真实驱动（此前只有 re-export 的独立组件）。
import { InstructionWindowStore } from "./orchestration/instruction-window-store.js";
import { FolderGrantStore } from "./orchestration/folder-grant-store.js";
import { ProjectLocationRegistrationStore } from "./orchestration/project-location-registration-store.js";
import {
  relocateProjectRegistration,
  type RelocateProjectOutcome,
} from "./orchestration/project-relocation-service.js";
import type {
  FolderGrantCollectionV1,
  FolderGrantDecision,
  FolderGrantIssueOutcome,
  FolderGrantReadOutcome,
} from "./orchestration/folder-grant-store.js";
import type {
  FolderGrantCandidateInput,
  ProjectRootRegistration,
} from "./orchestration/folder-grant-request.js";
import type { InstructionWindowSnapshot } from "./orchestration/instruction-window-store.js";
// PROJECT-01-04：跨项目传输的真实 I/O 与人工改动守卫（由嵌入方注入）。
import {
  CrossProjectAuthorizationStore,
  type CrossProjectTransferService,
  type CrossProjectImportResult,
  type CrossProjectReadResult,
  type CrossProjectResourceIoPort,
  type CrossProjectTargetHumanEditGuardPort,
} from "./orchestration/cross-project-authorization-store.js";
// 2026-10-13：跨项目通道必须拒绝受保护存储（backup-vault / 删除审计）。
import { ProtectedStoragePolicy } from "./tools/protected-storage-policy.js";
import {
  WebSearchSettingsStore,
  type WebSearchSettingsDocument,
} from "./tools/web-search-settings-store.js";
// 2026-10-30（PROJECT-01-03）：SDK/GUI 路径此前 crossProjectResourceIo 恒为 null
// ⇒ 跨项目借阅只能 fail-closed。现默认装配**受控**端口（边界 + 受保护存储双闸门），
// 不照搬 CLI 的裸 fs 端口（那等于"拿到绝对路径就能读写"）。
import { ControlledCrossProjectResourceIo } from "./tools/controlled-cross-project-resource-io.js";
import { createCrossProjectHumanEditGuard } from "./tools/cross-project-human-edit-guard.js";
import { WorkspaceBoundary } from "./tools/workspace-boundary.js";
// 2026-10-18（COMM-01-02 切片①）；**2026-10-22 依设计清单订正语义**。
// 首版误把"唯一上级 = 通信授权"（只允许直属上级投递）—— 与
// `docs/AGENT_COMMUNICATION_OVERVIEW.md` §35–54 不符：同项目主层与次级层**默认全连接**，
// 反馈走**任务发布者反向通道**。现改为正确职责：
// **创建来源登记**（谁创建了谁）+ **按地址投递的地址完整性**（无绑定记录 ⇒ 直接拒绝）。
export {
  AgentAddressGuard,
  AgentCreationRegistry,
  type AgentAddressGuardOptions,
  type AgentCreationRecord,
  type AgentCreationRegistryOptions,
} from "./orchestration/agent-parent-binding-store.js";
// 2026-10-28（COMM-01-02 §2.2）：协作请求必须经目标的**唯一直属上级**代理转达
// （执行者不选收件人；转达保留来源/转达者/任务关联且不冒充原创；原上级不可用则暂停存档）。
export {
  routeCollaborationViaUniqueParent,
  type RelayedCollaborationOutcome,
  type RelayedCollaborationRequest,
} from "./orchestration/collaboration-relay-via-parent.js";
/**
 * COMM-01-02 §2.4：协作转达的**跳数上限**与**关联链循环检测**（复用同级转达的升级语义）。
 */
export {
  DEFAULT_COLLABORATION_MAXIMUM_HOPS,
  evaluateCollaborationRelayChain,
  type CollaborationRelayChain,
  type CollaborationRelayChainVerdict,
} from "./orchestration/collaboration-relay-chain.js";
/**
 * COMM-01-02：跨项目**只读**协作的授权与信封校验（写入一律拒绝、不可再转授权、
 * 建议采纳不等于执行批准）。
 */
export {
  CROSS_PROJECT_MESSAGE_KINDS,
  CROSS_PROJECT_WRITE_ACTIONS,
  evaluateCrossProjectDelivery,
  issueCrossProjectAuthorization,
  planSuggestionAdoption,
  revokeCrossProjectAuthorization,
  type CrossProjectAuthorization,
  type CrossProjectAuthorizationOutcome,
  type CrossProjectDeliveryOutcome,
  type CrossProjectEnvelope,
  type CrossProjectGrantor,
  type CrossProjectMessageKind,
  type CrossProjectScope,
  type CrossProjectWriteAction,
  type SuggestionAdoptionPlan,
} from "./orchestration/cross-project-collaboration.js";
/**
 * COMM-01-02：跨项目只读消息的**本机传输**（落到目标 mailbox，先判定后落盘，幂等由本机账本保证）。
 */
export {
  sendCrossProjectMessage,
  type CrossProjectSendOutcome,
} from "./orchestration/cross-project-transport.js";
/**
 * COMM-01-02/03：本地 mailbox journal 公开入口（多实例离线闭环与跨项目只读传输共用）。
 * 只暴露入池/窥视/投递/确认/计数，不含网络监听。
 */
export {
  MAILBOX_JOURNAL_SCHEMA_VERSION,
  MailboxJournal,
  type JournaledMessage,
  type MailboxJournalDocument,
} from "./feedback-process/mailbox-journal.js";
/**
 * SMART-01：指令窗口在**右键 Agent 菜单**中的入口（用户 2026-10-22 决定的位置）。
 */
export {
  buildInstructionWindowMenuSection,
  type InstructionWindowMenuSection,
  type InstructionWindowMenuState,
  type InstructionWindowMenuItem,
} from "./orchestration/instruction-window-menu.js";
/**
 * COMM-01-03 只读拓扑与投递状态（2026-10-20 R111）：无上级不猜、环比不投递、只读无正文。
 */
export {
  buildCollaborationTopologyView,
  type CollaborationAgentNode,
  type CollaborationDeliveryRecord,
  type CollaborationTopologyView,
} from "./orchestration/collaboration-topology-view.js";
// 2026-10-24（TOOLKIT-01-04）：工具**升级包**必须显式声明三模式默认权限规则与理由，
// 且升级要**新增**新功能开关、**移除**消失功能的旧开关。
export {
  TOOL_UPGRADE_DECLARED_MODES,
  reconcilePermissionRulesForUpgrade,
  validateToolUpgradePermissionDeclaration,
  type DeclaredModePermissionRules,
  type DeclaredPermissionRule,
  type DeclarationValidationOutcome,
  type ExistingAuthorizationRule,
  type PermissionRulesReconciliationOutcome,
  type ToolUpgradeFeatureDelta,
  type ToolUpgradePermissionDeclaration,
} from "./toolkit/tool-upgrade-permission-declaration.js";
import {
  evaluateInstructionDeadline,
  type InstructionDeadlineEvaluation,
} from "./orchestration/main-agent-deadline-supervisor.js";

// ─── MERGE-01：参数级授权（声明式规则 + 本地确定性判定）公开入口 ───
// 卡内要求"禁止可执行脚本、任意正则或让模型解析授权条件"：
// 消费者拿到的是**数据规则**与纯函数判定，不引入可执行条件。
export {
  evaluateParameterAuthorization,
  type ParameterAuthorizationOutcome,
  type ParameterAuthorizationRule,
  type ParameterAuthorizationSettings,
  type ParameterRuleMatch,
} from "./tools/parameter-authorization.js";
import {
  ParameterAuthorizationSettingsStore,
  type ParameterAuthorizationSettingChangeOutcome,
  type ToolAuthorizationShape,
} from "./tools/parameter-authorization-settings-store.js";
import { PermissionFacet } from "./public-sdk-facets/permission-facet.js";
import { OpsFacet } from "./public-sdk-facets/ops-facet.js";
import { SummaryFacet } from "./public-sdk-facets/summary-facet.js";
import { GuidanceFacet } from "./public-sdk-facets/guidance-facet.js";
import { PreservationFacet } from "./public-sdk-facets/preservation-facet.js";
import { AccuracyFacet } from "./public-sdk-facets/accuracy-facet.js";
import { VerificationFacet } from "./public-sdk-facets/verification-facet.js";
import { MainAgentFacet } from "./public-sdk-facets/main-agent-facet.js";
import { CollaborationFacet } from "./public-sdk-facets/collaboration-facet.js";
import { LongRunReportFacet } from "./public-sdk-facets/long-run-report-facet.js";
import { SettingsFacet } from "./public-sdk-facets/settings-facet.js";
import { CrossProjectFacet } from "./public-sdk-facets/cross-project-facet.js";
import { GoalFacet } from "./public-sdk-facets/goal-facet.js";
import { ContextFacet } from "./public-sdk-facets/context-facet.js";
import { MissionFacet } from "./public-sdk-facets/mission-facet.js";
import {
  computeTaskSubmissionInputHash,
  MissionTaskRegistry,
} from "./orchestration/mission-task-registry.js";
import type { MissionTaskIdempotencyEntry } from "./orchestration/mission-task-registry.js";
import { MissionSubmissionService } from "./orchestration/mission-submission-service.js";
import {
  InstructionWindowDispatchService,
  type InstructionWindowStorePort,
  type InstructionWindowTaskRecord,
} from "./orchestration/instruction-window-dispatch-service.js";
import type { InstructionWindowQueuedSubmission } from "./orchestration/instruction-window-dispatch-service.js";
import {
  TaskStatusMonitorService,
  type TaskMonitorRecord,
} from "./orchestration/task-status-monitor-service.js";
import type {
  MissionSubmissionInputData,
  MissionTaskRecordData,
} from "./orchestration/mission-submission-service.js";
import type { MissionOrigin } from "./orchestration/mission-manager.js";
import type { PublicContextSettings } from "./public-sdk-facets/context-facet.js";
import type { PublicParameterAuthorizationSettings } from "./public-sdk-facets/permission-facet.js";

// ─── MERGE-01 §1.3：参数授权**设置入口**与"关闭细分不得静默扩大权限" ───
// 卡内："关闭细分若会从 deny/ask 回退 allow，必须明确提示放宽范围，
// 不以'关闭功能'静默扩大权限"；"扩大权限需既有认证用户确认"。
export {
  PARAMETER_AUTHORIZATION_SETTINGS_SCHEMA_VERSION,
  ParameterAuthorizationSettingsStore,
  evaluateParameterAuthorizationSettingChange,
  validateSettingsDocument,
  type ParameterAuthorizationSettingChangeOutcome,
  type ParameterAuthorizationSettingsDocument,
  type ParameterAuthorizationSettingsWriteResult,
  type PermissionChangeEntry,
  type PermissionEffect,
  type ToolAuthorizationShape,
} from "./tools/parameter-authorization-settings-store.js";

/** 参数授权设置的**公开只读视图**（定义已迁到 permission-facet，对外导出保持不变）。 */
export type { PublicParameterAuthorizationSettings };
// ─── MERGE-01：能力族 + action 统一（纵向样本与只读投影）公开入口 ───
// 只读投影由本入口导出，保证 Ponder/主 Agent 视图不会因统一族名而暴露隐藏写动作。
export {
  PROJECT_FILE_READ_FAMILY,
  PROJECT_FILE_WRITE_FAMILY,
  READ_VIEW_FORMATS,
  READ_VIEW_KINDS,
  REGISTERED_TOOL_CAPABILITY_FAMILIES,
  normalizeReadViewParameters,
  projectReadOnlyActionProjection,
  resolveToolAction,
  resolveUnifiedEntryInvocation,
  validateActionArguments,
  type NormalizedReadViewParameters,
  type NormalizeReadViewOutcome,
  type ReadViewFormat,
  type ReadViewKind,
  type ResolvedToolAction,
  type ToolActionDescriptor,
  type ToolActionMutationKind,
  type ToolCapabilityFamily,
} from "./tools/tool-action-registry.js";

// ─── TOOLKIT-01：工具包登记与作用域公开入口 ───
// 卡内 §4/§5 的作用域（project/user/portable）、不可变、显式启用与推广提案
// 由本地确定性注册表判定；消费者与包级验收需要经公开入口使用它。
export {
  TOOL_PACKAGE_SCHEMA_VERSION,
  ToolPackageRegistry,
  type ToolPackageKind,
  type ToolPackagePromotionProposal,
  type ToolPackageRegistration,
  type ToolPackageScope,
  type ToolPackageStatus,
} from "./toolkit/tool-package-registry.js";

// ─── TOOLKIT-01-02：工作流配方（有界偏序执行 + 草案→独立验证→登记启用）公开入口 ───
// 卡内要求"证明复用不是只 import"：验证期必须真实经工具网关执行配方声明的全部工具，
// 该判定在本入口内实现，消费者与包级验收需要可复现地调用它。
export {
  RecipeExecutionEngine,
  createRecipeLifecycle,
  validateRecipeDefinition,
  type RecipeDefinitionValidation,
  type RecipeDraftRecord,
  type RecipeDraftStatus,
  type RecipeExecutionOutcome,
  type RecipeLifecycle,
  type RecipeStepReceipt,
  type RecipeStepStatus,
  type WorkflowRecipeDefinition,
  type WorkflowRecipeStep,
} from "./toolkit/workflow-recipe-engine.js";

// ─── TOOLKIT-01-03：项目→用户级/通用推广、三段分离与防提权公开入口 ───
// 卡内 §5/§6/§7：推广不自动发生、用户批准推广≠在所有项目运行、候选必须去项目化、
// 配置优先级固定且**安全范围不参与后写覆盖**。这些判定须可复现，故公开导出。
export {
  applyPromotionDecision,
  buildPromotionCandidateHashPayload,
  computePromotionCandidateContentHash,
  createPromotionCandidate,
  resolveEffectiveConfiguration,
  validatePromotionCandidate,
  type EffectiveConfigurationResolution,
  type PromotionCandidateValidation,
  type PromotionDecisionOutcome,
  type ToolPackagePromotionCandidate,
  type ToolPackagePromotionScope,
  type ToolPackageSourceContent,
} from "./toolkit/tool-package-promotion.js";
// ─── TOOLKIT-01-04：工具包版本、更新、回滚与故障公开入口 ───
// 卡内 §8：项目锁定版本不自动升级、新增副作用须重新授权、停用阻止新运行但不删在途、
// 回滚只切换后续版本、崩溃恢复不得留下"已启用但哈希不符"的中间态。
export {
  ToolPackageVersionController,
  type ToolPackageCallRecord,
  type ToolPackageInFlightCall,
  type ToolPackageUpgradeDifferences,
  type ToolPackageVersionChangeOutcome,
  type ToolPackageVersionLifecycleStatus,
  type ToolPackageVersionRegistration,
} from "./toolkit/tool-package-version-controller.js";
// 版本状态的**持久化**存储：CLI 是独立进程，跨进程必须落盘才能看到锁定/启用/历史。
export {
  TOOL_PACKAGE_VERSION_STATE_SCHEMA_VERSION,
  ToolPackageVersionStateStore,
  type ToolPackageVersionStateSnapshot,
  type ToolPackageVersionStateStoreOptions,
} from "./toolkit/tool-package-version-state-store.js";

// ─── TOOLKIT-01-05：受控确定性程序工具的隔离边界门禁公开入口 ───
// 卡内 §7：readOnly 自声明不构成信任；涉及文件/进程/网络必须沙箱+broker 双备；
// 平台无法兑现所需隔离时明确拒绝并保留配方路径，且不提供任意脚本后备入口。
export {
  evaluateProgramToolEnablement,
  type ProgramToolCapability,
  type ProgramToolDeclaration,
  type ProgramToolEnablementOutcome,
  type SandboxCapabilityProfile,
} from "./toolkit/program-tool-isolation-gate.js";

// ─── EXEC-01-02：沙箱安装自检（只读聚合；不启动进程、不写盘、可重复） ───
export {
  buildSandboxSelfCheckReport,
  type SandboxSelfCheckComponent,
  type SandboxSelfCheckReport,
  type SandboxSelfCheckStatus,
} from "./execution/sandbox-installation-self-check.js";

// ─── TOOLKIT-01-05：真实可运行的确定性转换器与受控执行入口 ───
// 卡内检查点 05 要求"先实现一个无外部副作用转换器"；该转换器只吃显式输入、只产出值。
export {
  DETERMINISTIC_CSV_TO_JSON_CONVERTER,
  convertCsvToJsonRecords,
  runDeterministicProgramTool,
  type DeterministicProgramRunOutcome,
  type DeterministicProgramToolDeclaration,
} from "./toolkit/deterministic-program-converter.js";

// ─── TOOLKIT-01：收益判断（不设机械重复次数门槛；自动发现只提案）公开入口 ───
export {
  evaluateToolBenefit,
  type ToolBenefitEvidence,
  type ToolBenefitOutcome,
  type ToolBenefitRange,
  type ToolBenefitRecommendation,
  type ToolDiscoverySource,
} from "./toolkit/tool-benefit-evaluation.js";

// ─── TOOLKIT-01-01/02：隔离 fixture 的基线成本记录公开入口 ───
// 结构计量（次数/字节）为 measured（可复现）；墙上时钟为 machine-specific（不可移植）；
// 未测量项显式列出，绝不填 0 冒充。
export {
  buildBenefitEvidenceFromBaseline,
  measureBaselineCost,
  type BaselineCostRecord,
  type BaselineManualStep,
  type BaselinePathMeasurement,
  type MeasurementSourceKind,
} from "./toolkit/baseline-cost-measurement.js";
// TOOLKIT-01-06：**更大样本**的多轮复用实测（复用次数与成本结构可核对）。
export {
  READ_LIST_REPORT_FIXTURE_IDENTIFIER,
  buildReadListReportFixtureInput,
  buildReadListReportFixtureManualSteps,
  buildReadListReportFixtureRecipe,
  measureRecipeReuseAcrossRounds,
  type RecipeReuseAcrossRoundsOutcome,
} from "./toolkit/baseline-cost-measurement.js";

// ─── TOOLKIT-01-03：两个结构不同的隔离项目 fixture 与目标项目启用演示 ───
export {
  PROMOTION_FIXTURE_PROJECTS,
  buildPromotionFixtureProject,
  demonstrateTargetProjectEnablement,
  type BuiltPromotionFixtureProject,
  type PromotionFixtureProject,
  type TargetProjectEnablementOutcome,
} from "./toolkit/promotion-fixtures.js";

// ─── TOOLKIT-01-04：取消 / 崩溃恢复管理入口 与 独立反馈 ───
// 取消只阻止新运行、**保留在途调用**（不得"删掉运行中的文件造成结果未知"）；
// 恢复把半提交切换收敛到可信版本；每次操作产生独立反馈记录。
export {
  TOOL_PACKAGE_FEEDBACK_SCHEMA_VERSION,
  ToolPackageOperationFeedbackStore,
  cancelProjectToolPackage,
  recoverInterruptedVersionSwitch,
  type InterruptedSwitchRecoveryOutcome,
  type ToolPackageCancellationOutcome,
  type ToolPackageOperationFeedbackRecord,
  type ToolPackageOperationKind,
} from "./toolkit/tool-package-operation-control.js";

// ─── MERGE-01：执行组到原指令映射 与 合并开关 ───
// 原文逐字保留、组只引用；窗口按**原始未完成意图**计数；组完成不自动关闭原指令。
export {
  countUnfinishedIntentionsInWindow,
  createInstructionMergeController,
  type DerivedWorkItem,
  type ExecutionGroupMappingEntry,
  type InstructionMergeController,
  type OriginalInstructionRecord,
  type WindowIntentionCountInput,
  type WindowIntentionCountOutcome,
} from "./toolkit/instruction-merge-mapping.js";
export {
  INSTRUCTION_MERGE_STATE_SCHEMA_VERSION,
  type GroupMemberOutcome,
  type GroupMemberSettlement,
  type InstructionMergePersistenceOutcome,
  type InstructionMergeRestoreOutcome,
  type MemberCancellationOutcome,
  type MemberSettlementOutcome,
} from "./toolkit/instruction-merge-mapping.js";

// ─── MERGE-01-02：确定性合并**资格判定**（本地纯函数，无模型参与） ───
// 卡内："只合并同项目、同任务权威、相容目标和权限作用域的 ready 指令"；
// "语义冲突、目标不明、独立授权、跨项目、已产生副作用的在途操作不合并"。
export {
  DEFAULT_INSTRUCTION_MERGE_SETTINGS,
  evaluateInstructionMergeEligibility,
  splitExecutionGroupAtSafetyPoint,
  type ExecutionGroupMember,
  type InstructionMergeCandidate,
  type InstructionMergeEligibilityOutcome,
  type InstructionMergeSettings,
  type SafetyPointSplitOutcome,
} from "./toolkit/instruction-merge-eligibility.js";

// ─── NODECTX-01-01：有损兜底盘点 与 节点可见性（与业务状态分开） ───
// 可见性三态；"暂不入提示词"不得当 done；有损处置只能是禁用/改无损/声明不支持。
export {
  CONTEXT_VISIBILITY_STATES,
  LOSSY_FALLBACK_INVENTORY,
  auditLossyFallbackInventory,
  createNodeVisibilityRecord,
  isContextVisibleInPrompt,
  type ContextVisibilityState,
  type LossyDisposition,
  type LossyFallbackAuditEntry,
  type LossyFallbackInventoryEntry,
  type LossyKind,
  type NodeBusinessStatus,
  type NodeVisibilityRecord,
} from "./toolkit/context-lossless-visibility.js";

// ─── NODECTX-01-02：无损暂存 / 自动补回 / 永久关闭与显式回访 ───
export {
  LOSSLESS_CONTEXT_STATE_SCHEMA_VERSION,
  createLosslessContextManager,
  type ExplicitRecallOutcome,
  type LosslessContextManager,
  type LosslessContextManagerOptions,
  type LosslessContextNode,
  type LosslessContextRestoreOutcome,
  type PermanentClosureOutcome,
  type ReclaimOutcome,
  type StageOutcome,
  type StagingWriterPort,
} from "./toolkit/lossless-context-manager.js";

// ─── NODECTX-01-03：上下文可见性四态展示（"不把不在上下文显示成删除"） ───
export {
  CONTEXT_VISIBILITY_DISPLAY_STATES,
  buildContextVisibilityDisplayRows,
  type ContextVisibilityDisplayState,
  type ContextVisibilityViewInput,
  type ContextVisibilityViewRow,
} from "./toolkit/context-visibility-view.js";

// ─── RELIABILITY-01：故障注入矩阵（可核对、如实、覆盖维度齐备） ───
export {
  FAULT_INJECTION_MATRIX,
  auditFaultInjectionMatrix,
  type FaultCoverageDimension,
  type FaultInjectionEntry,
  type FaultInjectionTiming,
  type FaultMatrixAuditEntry,
  type FaultMatrixAuditOutcome,
  type FaultVerdict,
} from "./toolkit/fault-injection-matrix.js";

// ─── Provider 运行时公开入口 ───
// SDK 消费者必须能只用公开 exports 构造 Provider 运行时（不得依赖内部路径），
// 否则 runtime: "provider" 在打包产物上不可用。
// ─── OBS-01 / SMART-01 / PROJECT-01 公开入口（四入口之 SDK）───
// SDK 消费者必须能只用公开 exports 查询性能/用量/诊断概览与跨项目授权（不得依赖内部路径）。
export {
  MINIMUM_SAMPLE_SIZE_FOR_DURATION_REPORTING,
  PerfEventStore,  aggregatePerfSamples,
  derivePerfAlerts,
  isPerfSampleEvent,
  paginatePerfSamples,
  queryPerfOverview,
  type PerfAggregateMetrics,
  type PerfAlert,
  type PerfAlertKind,
  type PerfEventEnvelope,
  type PerfIntegrityReport,
  type PerfOverflowReport,
  type PerfOverviewQuery,
  type PerfOverviewResult,
  type PerfSampleEvent,
  type PerfSamplePage,
} from "./orchestration/perf-event-store.js";
/**
 * PERF-01-02 聚合/分页/告警：队列溢出与时钟异常如实计数、监测器失败不报零。
 */
export {
  DEFAULT_PERF_AGGREGATION_POLICY,
  aggregatePerfSamplesIntoBuckets,
  paginatePerfBuckets,
  type PerfAggregationBucket,
  type PerfAggregationPolicy,
  type PerfAggregationResult,
  type PerfAggregationSample,
  type PerfBucketAlert,
} from "./orchestration/perf-aggregation.js";
export {
  UsageLedgerStore,
  aggregateUsageEntries,
  evaluateUsageBudget,
  queryUsageOverview,
  type UsageAggregateMetrics,
  type UsageAppendOutcome,
  type UsageAppendResult,
  type UsageBudgetEvaluation,
  type UsageLedgerEntry,
  type UsageOverviewQuery,
  type UsageOverviewResult,
  type UserFacingUsageMetrics,
} from "./orchestration/usage-ledger-store.js";
export {
  DiagnosticEventStore,
  aggregateDiagnosticEvents,
  buildRedactedDiagnosticBundle,
  computeDiagnosticFingerprint,
  queryDiagnosticSummary,
  redactSensitiveText,
  type DiagnosticAggregateMetrics,
  type DiagnosticEvent,
  type DiagnosticEventClassification,
  type DiagnosticFinding,
  type DiagnosticGroup,
  type DiagnosticRetentionReport,
  type DiagnosticSummary,
  type DiagnosticSummaryQuery,
  type RedactedDiagnosticBundle,
} from "./orchestration/diagnostic-event-store.js";
export {
  InstructionWindowStore,
  type InstructionReceipt,
  type InstructionRecord,
  type InstructionState,
  type InstructionWindowSnapshot,
} from "./orchestration/instruction-window-store.js";
export {
  classifyModelStop,
  extractClarificationAnswer,
  resolveMissingReceipt,
  type ClarificationExtraction,
  type ModelStopClassification,
  type ModelStopClassificationKind,
  type MissingReceiptResolution,
} from "./orchestration/instruction-stop-recovery.js";
export {
  MAIN_AGENT_DISPATCH_DEADLINE_MILLISECONDS,
  buildBackfillPlan,
  evaluateInstructionDeadline,
  type BackfillPlan,
  type InstructionDeadlineEvaluation,
  type InstructionDeadlineKind,
} from "./orchestration/main-agent-deadline-supervisor.js";
export {
  CrossProjectAuthorizationStore,
  CrossProjectTransferService,
  evaluateEffectiveCrossProjectPermission,
  summarizeCopyReceipts,
  type CrossProjectAuthorizationRecord,
  type CrossProjectCopyReceipt,
  type CrossProjectPermissionEvaluation,
  type CrossProjectReadResult,
} from "./orchestration/cross-project-authorization-store.js";
export {
  PROVIDER_RUNTIME_CAPABILITIES,
  ProviderConfigurationError,
  ProviderRuntimeRegistry,
  type ProviderRuntimeCapability,
  type ProviderRuntimeConfig,
  type ProviderRuntimeRegistration,
  type ResolvedProviderRuntime,
} from "./runtime/provider-runtime-registry.js";
export {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  OPENAI_COMPATIBLE_PROTOCOL,
  OPENAI_COMPATIBLE_PROTOCOL_VERSION,
  createOpenAiCompatibleProviderRegistration,
} from "./runtime/openai-compatible-provider-registration.js";
// 多协议装配（2026-10-02）：Anthropic 兼容协议同样必须能从公开 exports 构造，
// 否则 SDK 消费者无法只用公开入口装配 anthropic-messages 运行时
// （此前只有 CLI 侧注册，SDK 入口漏导出 —— 真实实测时暴露）。
export {
  ANTHROPIC_MESSAGES_PROVIDER_ID,
  createAnthropicMessagesProviderRegistration,
} from "./runtime/anthropic-messages-provider-registration.js";
export {
  ANTHROPIC_API_VERSION_HEADER_VALUE,
  ANTHROPIC_DEFAULT_MAX_TOKENS,
  ANTHROPIC_MESSAGES_PROTOCOL,
  ANTHROPIC_MESSAGES_RUNTIME_PROTOCOL_VERSION,
  AnthropicMessagesRuntime,
  buildMessagesRequestBody,
  convertPriorMessagesToAnthropicMessages,
} from "./runtime/anthropic-messages-runtime.js";
export {
  GEMINI_INTERACTIONS_PROVIDER_ID,
  createGeminiInteractionsProviderRegistration,
} from "./runtime/gemini-interactions-provider-registration.js";
export {
  GEMINI_DEFAULT_MAX_OUTPUT_TOKENS,
  GEMINI_INTERACTIONS_PROTOCOL,
  GEMINI_INTERACTIONS_RUNTIME_PROTOCOL_VERSION,
  GeminiInteractionsRuntime,
} from "./runtime/gemini-interactions-runtime.js";

import type { AgentMode, AgentRunPromptOrigin, AgentRuntime, TaskDependencyNode } from "./core/types.js";
import type { PermissionProfileReference } from "./tools/permission-profile-store.js";
import type { ScopedPermissionChangePreview } from "./orchestration/scoped-permission-change-service.js";
import type {
  SettingChangeApplicationOutcome,
  SettingChangeLedgerEntry,
} from "./orchestration/config-chat-control-plane.js";
import type { SettingChangeProposal } from "./orchestration/config-chat-contract.js";
// G1（2026-11-08 第 245 轮）：Git 集成四件套 + 协调器。
import { GitContributionVerifier } from "./orchestration/git-contribution-verifier.js";
import { GitIntegrationCoordinator } from "./orchestration/git-integration-coordinator.js";
import type { GitIntegrationReport } from "./core/types.js";
import { GitIntegrationReportStore } from "./orchestration/git-integration-report-store.js";
import { GitRecoveryPointService } from "./orchestration/git-recovery-point-service.js";
import { GitWorktreeAllocator } from "./orchestration/git-worktree-allocator.js";
import { ProviderConfigurationError } from "./runtime/provider-runtime-registry.js";
import type { ApplicationRuntime } from "./application/application-runtime.js";
import type { GoalContract } from "./orchestration/goal-contract.js";
import type { GoalContractProposalDraft } from "./orchestration/goal-contract-proposal.js";
import type { GoalModeStatusView } from "./orchestration/goal-mode-store.js";
import type { BackupDeletionAuthorizationControlPort } from "./core/types.js";
import type { InstallationGateUserPort } from "./tools/installation-gate-guard.js";

export type { BackupDeletionAuthorizationControlPort, InstallationGateUserPort };
/**
 * SEC-02-04（2026-10-28）：**通用外发门禁**（纯判定，不发消息）。
 *
 * 调用方在真正发送前用它核对：认证主体、来源项目、内容 revision/hash、目标账户/设备、
 * 授权范围与规则版本；脱敏改变内容 ⇒ 返回 `reauthorization-required` 与应批准的新 revision。
 */
export {
  computeOutboundContentHash,
  evaluateOutboundContentGate,
} from "./tools/outbound-content-gate.js";
export type {
  OutboundAuthorizationBinding,
  OutboundBlockingReasonCode,
  OutboundContentCandidate,
  OutboundContentGateDecision,
} from "./tools/outbound-content-gate.js";
/**
 * R13（2026-10-29）：**严格完成门禁的存储与判定原语**。
 *
 * 供手工验收脚本/控制面读写收据与裁决；**不改变任何门禁行为**。
 * 注意：这只是存储层 API，完整门禁仍需 `MainController` 的 mission 上下文。
 */
export {
  CompletionReceiptStore,
} from "./orchestration/completion-receipt-store.js";
export {
  CompletionVerdictStore,
} from "./orchestration/completion-verdict-store.js";
export { evaluateCompletionReceipt } from "./orchestration/completion-receipt.js";
export type { CompletionReceipt } from "./orchestration/completion-receipt.js";
export type {
  CompletionVerdictKind,
  CompletionVerdictRecord,
} from "./orchestration/completion-verdict-store.js";
/**
 * R15（2026-10-29）：**提示词装配扫描的运行记录**（只读诊断；进程内环形缓冲）。
 * 只含结论与规则版本，**不含提示词正文**。
 */
export {
  readPromptContentScanRecords,
  clearPromptContentScanRecords,
  MAXIMUM_PROMPT_CONTENT_SCAN_RECORDS,
} from "./orchestration/prompt-scan-journal.js";
export type { PromptContentScanRecord } from "./orchestration/prompt-scan-journal.js";
/**
 * R19（2026-10-29）：**敏感扫描器公开入口**（供误报率探针/诊断使用）。
 * 纯函数，不联网、不写盘；`DEFAULT_SENSITIVE_SCAN_LIMITS` 给出默认字节/时限边界。
 */
export {
  scanSensitiveContent,
  SENSITIVE_SCAN_RULE_SET_VERSION,
  DEFAULT_SENSITIVE_SCAN_RULES,
  DEFAULT_SENSITIVE_SCAN_LIMITS,
} from "./tools/sensitive-content-scan-contract.js";
export type {
  SensitiveScanOutcome,
  SensitiveScanResult,
  SensitiveScanRule,
  SensitiveScanLimits,
} from "./tools/sensitive-content-scan-contract.js";
export type {
  LegacyIdentityAudit,
  LegacyLinkEvidence,
  LegacyMissionLink,
} from "./orchestration/legacy-identity-migration.js";
import { createApplicationRuntime } from "./application/application-runtime.js";
import { DomainError } from "./core/errors.js";
import { advanceDecisionStep } from "./orchestration/decision-step-advance.js";
import type { RecoveryCenterController } from "./orchestration/recovery-center-controller.js";
import type { SummaryChunk, SummaryDetailLevel } from "./summarization/summary-manifest.js";
import type {
  ConversationSummaryTurn,
  DeferredFileSummaryRecord,
  ReportSummaryRecord,
} from "./summarization/summary-source-adapters.js";
/**
 * SUM-02-01/02 计量适配与选入规划：未知来源保守估算、只选完整记录、不裁剪存档、放不下 blocked/拆分。
 */
export {
  measureSummaryText,
  planSummarySelection,
  remeasureAfterModelSwitch,
  type SummaryArchiveRecord,
  type SummaryMeteringSource,
  type SummarySelectionPlan,
  type SummaryTokenMeasurement,
  type SummaryTokenizerPort,
} from "./summarization/summary-token-budget.js";
/**
 * SUM-02-04：人工标注质量评估口径（拒绝模型自评、样本不足如实标注、指标带分母）。
 */
export {
  DEFAULT_MINIMUM_ANNOTATION_SAMPLE_COUNT,
  SUMMARY_ANNOTATION_LABELS,
  evaluateSummaryAnnotations,
  type SummaryAnnotationAnnotatorKind,
  type SummaryAnnotationEvaluation,
  type SummaryAnnotationLabel,
  type SummaryAnnotationSample,
} from "./summarization/summary-annotation-evaluation.js";

// ─── SUM-01-04：四类摘要来源适配器公开入口 ───
// 卡内要求摘要覆盖"会话历史、工作存档、报告和延后文件"；四类适配器均为**纯函数**，
// 消费者（含包级验收）需要在不依赖内部路径的前提下把原始来源条目化。
export {
  buildConversationSummaryEntries,
  buildDeferredFileSummaryEntries,
  buildReportSummaryEntries,
  buildWorkArchiveSummaryEntries,
  type ConversationSummaryTurn,
  type DeferredFileSummaryRecord,
  type ReportSummaryRecord,
  type WorkArchiveSummarySourceInput,
} from "./summarization/summary-source-adapters.js";
import { SummaryIndexStore } from "./summarization/summary-index-store.js";
import { AccuracyPolicyError } from "./orchestration/accuracy-policy-store.js";
import type { AccuracyTier } from "./orchestration/task-accuracy-verifier.js";
import type { RemoteSyncStatus } from "./orchestration/local-preservation-service.js";

// ─── SUM-02：计量、请求预算、事实核验、缓存分离与质量评估的公开入口 ───
export {
  CONSERVATIVE_ESTIMATOR_VERSION,
  PROMPT_SERIALIZATION_VERSION,
  TOKEN_MEASUREMENT_SCHEMA_VERSION,
  TokenMeasurementError,
  TokenMeasurementService,
  estimateTokensConservatively,
  isMeasurementReusableFor,
  type TokenMeasurement,
  type TokenMeasurementSourceKind,
} from "./measurement/token-measurement.js";
export {
  assembleRequestBudget,
  buildMeasurementTargetKey,
  isMeasurementReusableForTarget,
  remeasureRecordsForTarget,
  type RequestBudgetAssemblyResult,
  type RequestBudgetRecord,
  type RequestMeasurementTarget,
} from "./measurement/request-budget.js";
export {
  SummaryFactVerificationError,
  assertVerifiableOriginalSources,
  extractAuthoritativeClaims,
  rebuildNarrativeFromClaims,
  verifyNarrativeAgainstClaims,
  type AuthoritativeClaim,
  type AuthoritativeRecord,
  type NarrativeVerificationReport,
} from "./measurement/summary-fact-verification.js";
export {
  MeasurementCache,
  buildMeasurementCacheKey,
  computeContentHash,
  computeMeasurementCacheMetrics,
  type MeasurementCacheMetrics,
  type MeasurementCacheSnapshot,
} from "./measurement/measurement-cache.js";
export {
  QualityEvaluationError,
  evaluateSummaryQuality,
  type QualityEvaluationMetrics,
  type QualityLabeledSample,
} from "./measurement/quality-evaluation.js";
export {
  attachProviderUsageToMeasurement,
  createJsonlProviderUsageCapture,
  describeOfflineCaptureStatus,
  isCapturedUsageReusableForRequest,
  type CapturedProviderUsage,
  type ProviderUsageCapturePort,
} from "./measurement/provider-usage-capture.js";

// ─── ACCURACY：档位/预算/跳过状态、完成签收校验与幂等日志的公开入口 ───
export {
  ACCURACY_POLICY_SCHEMA_VERSION,
  DEFAULT_ACCURACY_BUDGET,
  AccuracyBudgetTracker,
  AccuracyCompletionGate,
  AccuracyPolicyError,
  AccuracyPolicyStore,
  FileAccuracyAttemptJournal,
  FileAccuracyVerificationAuditLog,
  resolveAccuracyTier,
  type AccuracyBudget,
  type AccuracyBudgetState,
  type AccuracyCompletionGatePorts,
  type AccuracyCompletionVerification,
  type AccuracyPolicy,
  type AccuracyPolicyErrorCode,
  type AccuracyVerificationAuditPort,
  type AccuracyVerificationAuditRecord,
} from "./orchestration/accuracy-policy-store.js";
// ─── READ-FORMAT：读取格式策略、视图回执与注册表（打包离线可用） ───
export {
  DEFAULT_READ_FORMAT_STRATEGIES,
  ReadFormatStrategyRegistry,
  defaultReadFormatStrategyRegistry,
  type ReadFormatStrategy,
  type ReadFormatStrategyCapabilities,
  type ReadViewReceipt,
} from "./tools/read-format/read-format-strategies.js";
// ─── GIT-PRESERVE：远端同步失败后的本地保全（状态/完整性/独立恢复） ───
export {
  LOCAL_PRESERVATION_DEFAULT_EXCLUDED_PATTERNS,
  LOCAL_PRESERVATION_SCHEMA_VERSION,
  LocalPreservationService,
  evaluateRemoteSyncPreservationTrigger,
  type CreateLocalPreservationInput,
  type IncompleteSnapshotDirectory,
  type LocalPreservationCreationResult,
  type LocalPreservationIntegrityReport,
  type LocalPreservationManifest,
  type LocalPreservationRestoreResult,
  type PreserveAfterRemoteSyncOutcomeResult,
  type PreservationTriggerDecision,
  type RemoteSyncFailureClass,
  type RemoteSyncOutcome,
  type RemoteSyncStatus,
  type RestoreLocalPreservationInput,
} from "./orchestration/local-preservation-service.js";
/**
 * GUI-02-03（2026-11-08）：**历史列表与详情**只读读取层。
 *
 * 公开导出是刻意的：消费者（含 GUI 只读视图）**不得依赖内部路径**。
 * 该模块只读文件、不写、不删、不调模型，且把「不得触发」的动作声明为端口以便可证伪。
 *
 * 注意：门面自己的 `queryMissionHistory()` 方法要**调用**它，
 * 故这里另有具名 import（`export ... from` 只做再导出、不引入本模块作用域）。
 */
import { queryMissionHistory } from "./gui/mission-history-reader.js";
import type { MissionHistoryPage } from "./gui/mission-history-reader.js";
export {
  DEFAULT_MISSION_HISTORY_PAGE_SIZE,
  MAXIMUM_MISSION_HISTORY_PAGE_SIZE,
  queryMissionHistory,
  type MissionHistoryEntry,
  type MissionHistoryPage,
  type MissionRecordedStatus,
  type MissionRuntimeState,
  type QueryMissionHistoryInput,
} from "./gui/mission-history-reader.js";
/**
 * HISTORY-01-03（2026-10-18）：**运行历史的只读视图层**（SDK 入口）。
 *
 * 公开导出的理由同上一块：CLI/TUI/GUI 等消费者**不得依赖内部路径**。
 * 该模块只读：不恢复 mission、不调模型、不注入上下文、不重放工具、不写文件。
 */
export {
  DEFAULT_RUN_HISTORY_DISPLAY_SETTINGS,
  DEFAULT_RUN_HISTORY_PAGE_SIZE,
  HIDDEN_PROCESS_EXPLANATION_NOTICE,
  HIDDEN_RUN_HISTORY_NOTICE,
  MAXIMUM_RUN_HISTORY_DETAIL_CHARACTERS,
  MAXIMUM_RUN_HISTORY_PAGE_SIZE,
  MISSING_PROCESS_EXPLANATION_NOTICE,
  REMOVED_CONTROL_SEQUENCE_PLACEHOLDER,
  RUN_HISTORY_EVENT_KINDS,
  buildRunHistoryEvidenceAnchor,
  buildRunHistoryTimelinePage,
  listRunHistoryMissions,
  queryRunHistoryTimeline,
  renderRunHistoryPayloadDetail,
  sanitizeRunHistoryDisplayText,
  type RunHistoryDisplaySettings,
  type RunHistoryEventKind,
  type RunHistoryMissionListPage,
  type RunHistoryMissionSummary,
  type RunHistoryTimelineEntry,
  type RunHistoryTimelinePage,
} from "./orchestration/run-history-view.js";
/**
 * HISTORY-01-02/03（2026-10-18）：运行历史的**数据层**（写入方）。
 *
 * 公开理由：宿主若自带执行循环/历史写入方，必须用与产品**同一份** schema 与路径规则，
 * 否则会出现"宿主写 A 处、`history` 读 B 处"的分叉（本仓反复出现过的同类漂移）。
 * 它**不**授予任何执行/授权能力：只按 mission 标识追加事件。
 */
export {
  RunHistoryStore,
  resolveRunHistoryFilePath,
  validateRunHistoryDocument,
  type RunHistoryAppendOutcome,
  type RunHistoryDocument,
  type RunHistoryEvent,
  type RunHistoryReadOutcome,
  type RunHistorySegment,
} from "./orchestration/run-history-store.js";
/**
 * CLIENT-01 / FOLDER-01-01（2026-10-18）：对话式文件夹授权的**纯判定层**。
 *
 * 公开理由：判定必须在 SDK/CLI/TUI/GUI **共用一个实现**（卡内 FOLDER-01-03），
 * 否则"卡片显示可批准、底层另判一套"就是本仓反复出现的双实现漂移。
 * 该模块**只判定**：不写盘、不解析链接、不发起授权、不产生批准动作。
 */
export {
  assessFolderGrantCandidate,
  buildFolderGrantCard,
  buildFolderGrantCardQueue,
  isPathInsideOrEqual,
  normalizeFolderPathForComparison,
  type FolderGrantAssessment,
  type FolderGrantCandidateInput,
  type FolderGrantCardViewModel,
  type FolderGrantClassification,
  type FolderGrantDurationKind,
  type FolderGrantPermissionKind,
  type NormalizedFolderPath,
  type ProjectRootRegistration,
} from "./orchestration/folder-grant-request.js";
/**
 * CLIENT-01 / FOLDER-01-02（2026-10-18）：文件夹授权的**登记存储与执行前复检**。
 *
 * 公开理由同 FOLDER-01-01：签发/撤销/复检必须与判定层**同一实现**。
 * 它只回答"该目录 + 该权限是否被登记批准"，**不**产生工具/安装/模式授权。
 */
export {
  FolderGrantStore,
  type FolderGrantCollectionV1,
  type FolderGrantDecision,
  type FolderGrantIssueOutcome,
  type FolderGrantReadOutcome,
  type FolderGrantRecordV1,
} from "./orchestration/folder-grant-store.js";
/**
 * CLIENT-01 / SECRETARY-01-01（2026-10-18）：实验性同级秘书的**契约层**。
 *
 * 公开理由：开关、能力矩阵、可见列表与转交提案必须是**同一个实现**，
 * 否则 UI 与运行时各判一套就是本仓库反复出现的双实现漂移。
 * 该模块只判定：不创建实例、不写盘、不调模型。
 */
export {
  SECRETARY_ALLOWED_CAPABILITIES,
  SECRETARY_DENIED_CAPABILITIES,
  buildSecretaryVisibleProjects,
  evaluateSecretaryActivation,
  evaluateSecretaryCapabilityRequest,
  planSecretaryTaskRelay,
  type SecretaryActivationAssessment,
  type SecretaryActivationReasonCode,
  type SecretaryCapabilityDecision,
  type SecretaryTaskRelayDecision,
  type SecretaryVisibilityResult,
} from "./orchestration/secretary-agent-contract.js";
/**
 * CLIENT-01 / SECRETARY-01-02（2026-10-18）：项目/汇总模式、报告附件与转交回执契约。
 *
 * 纯判定：不写盘、不读项目、不调模型、不发消息。
 */
export {
  SECRETARY_MODE_SWITCH_ISOLATION,
  advanceSecretaryRelayReceipt,
  buildSecretaryReportAttachment,
  computeRelayReceiptIdentifier,
  computeSecretaryTaskLineKey,
  evaluatePeerRelay,
  evaluateReportFreshness,
  recordSecretaryRelayDispatch,
  type BuildReportAttachmentOutcome,
  type RecordRelayDispatchOutcome,
  type ReportFreshnessAssessment,
  type SecretaryRelayReceiptState,
  type SecretaryRelayReceiptV1,
  type SecretaryReportAttachmentV1,
  type SecretaryWorkingMode,
} from "./orchestration/secretary-relay-contract.js";
/**
 * CLIENT-01 / SECRETARY-01-03（2026-10-18）：次日首次启动判定、同日领取与历史收拢契约。
 *
 * 纯判定：不读时钟、不写盘、不调模型、不启动服务。时区由 IANA 名称显式给出。
 */
export {
  applyDailyProcessingClaim,
  buildCollapsedSecretaryView,
  computeLocalCalendarDate,
  evaluateSecretaryFirstStartOfDay,
  type CollapsedSecretaryView,
  type DailyClaimOutcome,
  type SecretaryDailyProcessingClaimV1,
  type SecretaryFirstStartDecision,
  type SecretarySummaryCategory,
  type SecretaryViewItem,
} from "./orchestration/secretary-first-start.js";
/**
 * SECRETARY-01-04 / ONBOARD-01-02：默认预算/工作时段（**待用户确认**）、启动不阻塞对话、
 * 证据可追溯、入口不抢焦点/不隐式授权。
 */
export {
  DEFAULT_SECRETARY_BUDGET,
  DEFAULT_SECRETARY_WORK_WINDOW,
  ONBOARDING_SURFACES,
  SECRETARY_HABITS,
  buildSecretaryReportEntry,
  describeSecretaryDefaultsForConfirmation,
  evaluateExplicitExecution,
  evaluateOnboardingEntry,
  evaluateSecretaryBudget,
  evaluateSecretaryStartup,
  evaluateSecretaryWorkWindow,
  type OnboardingEntryDecision,
  type OnboardingSurface,
  type SecretaryBudgetVerdict,
  type SecretaryHabit,
  type SecretaryReportEntry,
  type SecretaryReportOutcome,
  type SecretaryStartupDecision,
  type SecretaryWindowVerdict,
} from "./orchestration/secretary-policy.js";
/**
 * EXP-01 / FOLD-01-01（2026-10-18）：等价折叠的复用契约与版本/权限模型。
 *
 * 纯判定：不执行工作流、不注册工具、不写盘、不调模型。
 */
export {
  NON_FOLDABLE_ITEMS,
  assessFoldCandidate,
  buildReusableToolRegistration,
  evaluateReusableToolRollback,
  isFoldStepDependencyOrderValid,
  type FoldCandidateAssessment,
  type FoldCandidateInput,
  type FoldParameter,
  type FoldParameterEffectKind,
  type FoldStep,
  type ReusableToolRegistrationOutcome,
  type ReusableToolRegistrationV1,
} from "./orchestration/workflow-fold-contract.js";
/**
 * EXP-01 / EXPLORE-01-01（2026-10-18）：边界探索的问题指纹、计划与独立预算/触发/停止契约。
 *
 * 纯判定：不启动探索、不调用模型、不写盘、不扣费。
 */
export {
  applyExplorationBudgetConsumption,
  assessExplorationPlan,
  computeExplorationProblemFingerprint,
  evaluateExplorationStart,
  evaluateExplorationStop,
  type BudgetConsumptionOutcome,
  type ExplorationBudget,
  type ExplorationPlanAssessment,
  type ExplorationPlanInput,
  type ExplorationStartDecision,
  type ExplorationStopDecision,
} from "./orchestration/explore-plan-contract.js";
/**
 * EXP-01 / CURATE-01-01（2026-10-18）：授权式历史梳理的方案、首次授权与重大变更矩阵。
 *
 * 纯判定：不调度、不调模型、不写盘、不删原文。
 */
export {
  compareCurationPlans,
  computeCurationPlanFingerprint,
  evaluateCurationPlanTransition,
  evaluateCurationRun,
  type CurationAuthorizationV1,
  type CurationChangeKind,
  type CurationPlanComparison,
  type CurationPlanTransition,
  type CurationPlanV1,
  type CurationRunDecision,
} from "./orchestration/curation-plan-contract.js";
/**
 * LESSON-01-01（2026-10-18）：沟通经验记录的契约层（事件时配置快照、个体归属、匹配与写入判定）。
 *
 * 纯判定：不写存档、不调模型、不注入上下文、不推广。
 */
export {
  LESSON_DEFAULT_SCOPE_KIND,
  MAIN_AGENT_LESSON_WRITE_CAPABILITY,
  evaluateLessonWrite,
  isLessonApplicableToTask,
  isLessonAutoInjectible,
  validateLessonRecord,
  type LessonApplicabilityDecision,
  type LessonModelSnapshot,
  type LessonPromotionStatus,
  type LessonRecordInput,
  type LessonRecordValidation,
  type LessonScopeKind,
  type LessonValidityStatus,
  type LessonWriteDecision,
} from "./orchestration/lesson-record-contract.js";
/**
 * LESSON-01-02 跨任务选择：同配置命中不带任务细节、不同模型不误套、原文不可越域读、去重与版本失效。
 */
export {
  computeLessonContentFingerprint,
  evaluateLessonRawTextAccess,
  selectLessonsForTask,
  type LessonSelectionCandidate,
  type LessonSelectionEntry,
  type LessonSelectionRequest,
  type LessonSelectionResult,
} from "./orchestration/lesson-selection.js";
/**
 * LESSON-01-03 投递账目：三节点接线契约、关闭不自动总结、模型切换不串用、崩溃重试幂等。
 */
export {
  computeLessonDeliveryKey,
  computeLessonModelFingerprint,
  planLessonDelivery,
  reconcileLessonDeliveriesAfterModelSwitch,
  recordLessonDeliveryResult,
  type LessonDeliveryItem,
  type LessonDeliveryLedgerEntry,
  type LessonDeliveryPlan,
  type LessonDeliveryPlanEntry,
  type LessonDeliveryStage,
} from "./orchestration/lesson-delivery.js";
/**
 * WORKWINDOW-01-01（2026-10-18）：工作/休息时段的规则、时区、暂停原因与恢复契约。
 *
 * 纯判定：不调度、不取消工具、不写盘、不唤醒系统服务。
 */
export {
  applyPauseReasonChange,
  computeLocalCalendarMinute,
  computeWorkWindowRulesFingerprint,
  createPauseReasonState,
  detectWallClockJump,
  evaluateResume,
  evaluateWorkWindowState,
  hasEnteredWorkingState,
  isAnyPauseReasonActive,
  isMinuteWithinRuleRange,
  listActivePauseReasons,
  type LocalCalendarMinute,
  type PauseReasonKind,
  type PauseReasonState,
  type ResumeDecision,
  type WorkWindowAssessment,
  type WorkWindowMode,
  type WorkWindowRule,
  type WorkWindowState,
} from "./orchestration/work-window-contract.js";
import type { WorkWindowRule } from "./orchestration/work-window-contract.js";
import type { MissionRuntimeLease } from "./orchestration/mission-runtime-registry.js";
/**
 * WORKWINDOW-01-02 统一门禁：派发/模型/工具执行前同一套判定，暂停原因不互相覆盖。
 */
export {
  evaluateWorkWindowGate,
  mergePauseReasons,
  readActivePauseReasonKinds,
  type WorkWindowGateDecision,
  type WorkWindowGatePoint,
  type WorkWindowGateRequest,
} from "./orchestration/work-window-gate.js";
/**
 * WORKWINDOW-01-03 恢复与停止：睡眠后只恢复一次、手动取消不复活、停止超时如实显示未停止。
 */
export {
  buildWorkWindowSettingsView,
  describeWorkWindowStopCapability,
  evaluateWorkWindowResume,
  type WorkWindowResumeDecision,
  type WorkWindowResumeRequest,
  type WorkWindowSettingsView,
  type WorkWindowStopCapability,
} from "./orchestration/work-window-resume.js";
/**
 * DOCVIEW-01-01（2026-10-18）：格式适配的内容优先读取（模式枚举、能力矩阵、损失提示、写回禁止）。
 *
 * 纯判定：不解析文件、不渲染、不执行宏/脚本、不写回。
 */
export {
  buildDocumentViewReceipt,
  canWriteBackFromFilteredView,
  evaluateDocumentViewCapability,
  listDefaultOmittedCategories,
  resolveDocumentPresentationMode,
  shouldReadStyleDetails,
  type DocumentFormatKind,
  type DocumentOmittedCategory,
  type DocumentPresentationMode,
  type DocumentViewReceiptV1,
} from "./orchestration/document-view-contract.js";
/**
 * DOCVIEW-01-02 首批适配器（2026-10-20）：块级定位回执、降级如实标注、损坏即拒绝。
 */
export {
  MAXIMUM_DOCUMENT_BLOCKS,
  MAXIMUM_DOCUMENT_BLOCK_CHARACTERS,
  detectFirstBatchDocumentFormat,
  extractDocumentBlocks,
  type DocumentBlockKind,
  type DocumentBlockReceipt,
  type DocumentExtractionResult,
  type FirstBatchDocumentFormat,
} from "./orchestration/document-view-adapter.js";
/**
 * DOCVIEW-01-03 计量与语义覆盖：字节/块数/降级数 + 逐类 expected vs preserved。
 */
export {
  measureDocumentExtraction,
  type DocumentSemanticCategory,
  type DocumentSemanticCoverageEntry,
  type DocumentViewMeasurement,
} from "./orchestration/document-view-measurement.js";
/**
 * CONFIGCHAT-01-01（2026-10-18）：对话设置的白名单、来源、作用域、风险与幂等契约。
 *
 * 纯判定：不读写配置、不调用模型、不持锁。
 */
export {
  CHAT_SETTING_ALLOWLIST,
  CHAT_SETTING_SECRET_KEYS,
  classifySettingChangeIdentity,
  computeSettingChangeContentFingerprint,
  evaluateSettingApplyStatus,
  evaluateSettingChangeProposal,
  type ChangeIdentityOutcome,
  type SettingApplyStatus,
  type SettingChangeProposal,
  type SettingProposalDecision,
  type SettingProposalSourceKind,
  type SettingRiskKind,
  type SettingScopeKind,
} from "./orchestration/config-chat-contract.js";
/**
 * CONFIGCHAT-01-02 配置控制面：幂等/冲突/并发 revision/撤权立即拦截/安全点/失败保留旧版本。
 */
export {
  applySettingChangeProposal,
  isSecretSettingKey,
  type SettingApplyPort,
  type SettingApplyPortResult,
  type SettingChangeApplicationOutcome,
  type SettingChangeLedgerEntry,
} from "./orchestration/config-chat-control-plane.js";
/**
 * CONFIGCHAT-01-03 模型切换保护：切断通信即拒绝、在途任务走安全点（不谎称生效）、重启对账。
 */
export {
  computeCommunicationModelSwitchFingerprint,
  describeCommunicationModelSwitchUiState,
  planCommunicationModelSwitch,
  reconcileCommunicationModelSwitchAfterRestart,
  type CommunicationModelSwitchOutcome,
  type CommunicationModelSwitchPlan,
  type CommunicationModelSwitchRequest,
  type CommunicationModelSwitchUiState,
} from "./orchestration/communication-model-switch.js";
/**
 * EXP-01 / FOLD-01-02（2026-10-19）：候选 → 组合包 → 独立验证 → 注册。
 *
 * 纯判定：不执行工作流、不注册工具、不写盘、不调模型。
 */
export {
  registerFoldPackage,
  type FoldPackageRegistrationOutcome,
  type FoldVerificationCase,
  type FoldVerificationRecord,
  type RegisteredFoldPackage,
} from "./orchestration/workflow-fold-package.js";
/**
 * EXP-01 / FOLD-01-03（2026-10-19）：包的复用、停用与回退判定。
 *
 * 纯判定：不执行工作流、不自动重跑旧工作流、不改注册表、不写盘。
 */
export {
  buildFoldPackageRetirement,
  evaluateFoldPackageReuse,
  evaluateFoldRegressionResponse,
  planFoldPackageRollback,
  type FoldPackageReuseDecision,
  type FoldPackageRollbackDecision,
} from "./orchestration/workflow-fold-lifecycle.js";
/**
 * 折叠包内部逐步授权（2026-10-20 R106）：不越权、不可逆动作步步确认、未知能力拒绝。
 */
export {
  FOLD_IRREVERSIBLE_CAPABILITIES,
  FOLD_KNOWN_CAPABILITIES,
  evaluateFoldPackageAuthorization,
  type FoldCapability,
  type FoldPackageAuthorizationReport,
  type FoldPackageStep,
  type FoldStepAuthorizationDecision,
} from "./orchestration/workflow-fold-internal-authorization.js";
/**
 * FOLD 成本收益判定（2026-10-20 R107）：样本不足不下结论、有失败不谈收益、unknown 不记零。
 */
export {
  evaluateFoldCostBenefit,
  type FoldCostBenefitDecision,
  type FoldRunMeasurementV1,
} from "./orchestration/workflow-fold-cost-benefit.js";
/**
 * EXP-01 / EXPLORE-01-02（2026-10-19）：有界试验执行、隔离、去重与可复现记录。
 *
 * 纯判定：不启动试验、不建目录、不调模型、不写盘。
 */
export {
  buildExploreTrialRecord,
  computeExploreTrialKey,
  evaluateExploreTrialStart,
  restoreExploreBudgetAfterRestart,
  type ExploreTrialRecordV1,
  type ExploreTrialStartDecision,
  type TrialIsolationKind,
} from "./orchestration/explore-trial-contract.js";
/**
 * EXPLORE-01-03 独立验证与候选回交（2026-10-20 R104）：一次成功不算稳定、不自动合并。
 */
export {
  evaluateExploreVerification,
  type ExploreVerificationDecision,
  type ExploreVerificationTrialSummary,
} from "./orchestration/explore-verification-contract.js";
/**
 * EXP-01 / CURATE-01-02（2026-10-19）：周期增量执行、个体隔离、计划锁/预算/取消/恢复。
 *
 * 纯判定：不调度、不调模型、不写盘、不删原文。
 */
export {
  acquireCurationRunLock,
  computeCurationRunIdentifier,
  evaluateCurationBatch,
  evaluateCurationEntryOwnership,
  evaluateCurationOutcome,
  evaluateCurationResume,
  evaluateCurationRunStart,
  planCurationPendingRun,
  type CurationLockOutcome,
  type CurationOutcomeV1,
  type CurationRunLockV1,
  type CurationRunStartDecision,
} from "./orchestration/curation-execution-contract.js";
/**
 * CURATE-01-03 只读视图（2026-10-20 R105）：无来源不展示、跨个体不合并、撤销不删内容。
 */
export {
  buildCurationViewSnapshot,
  type CurationDerivedItemV1,
  type CurationPlanView,
  type CurationPlanViewStatus,
  type CurationViewSnapshot,
} from "./orchestration/curation-view-contract.js";
/**
 * RELOCATE-01-03 接线片（2026-10-19 R31）：冷启动/按需重定位对账判定。
 *
 * 纯判定：不读盘、不调模型、不重放操作。
 */
export {
  reconcileProjectRelocation,
  type ProjectRelocationReconciliation,
  type RelocationPendingOperationInput,
  type RelocationProjectStatus,
} from "./orchestration/project-relocation-reconciler.js";
/**
 * OBS-01 PERF/DIAG 采集契约（2026-10-19 R37）：默认 off、采样预算、进程内指标白名单、
 * DIAG 只复用 DomainError/doctor、脱敏边界、观测故障不阻塞业务。
 *
 * 纯判定：不采样、不写盘、不上传、不调模型。
 */
export {
  DEFAULT_PERF_RETENTION_HOURS,
  DEFAULT_PERF_SAMPLE_INTERVAL_SECONDS,
  DEFAULT_PERF_STORAGE_BUDGET_BYTES,
  buildPerfSample,
  computeDiagFingerprint,
  describeObservabilityBoundary,
  evaluateDiagEventAcceptance,
  evaluateObservabilityFailure,
  evaluatePerfCollection,
  type DiagEventSourceKind,
  type DiagEventV1,
  type DiagSanitizationCheck,
  type PerfCollectionDecision,
  type PerfSampleField,
  type PerfSampleV1,
} from "./orchestration/observability-collection-contract.js";
/**
 * OBS 采样 tick（2026-10-19 R39）：把采集契约接到可测的采样动作（端口注入、失败降级）。
 *
 * 纯逻辑 + 注入端口：不直接读 OS、不直接落盘。
 */
export {
  createProcessSampleStorePorts,
  runPerfSamplingTick,
  type PerfSamplingPorts,
  type PerfSamplingTickOutcome,
} from "./orchestration/observability-sampler.js";
/** OBS-01（R20/R21）：**停采状态判定**（CLI/GUI 展示的真值来源）。 */
export {
  resolveObsCollectionStatus,
  type ObsCollectionStatus,
} from "./orchestration/observability-collection-status.js";
/** ALIGN-04-05（R4/R35）：胶囊回访的**自动触发判定**与**注入计划**（默认关闭）。 */
export {
  DEFAULT_CONTEXT_RECALL_TRIGGER_POLICY,
  evaluateContextRecallTrigger,
  type ContextRecallTriggerDecision,
  type ContextRecallTriggerObservation,
  type ContextRecallTriggerPolicy,
  type ContextRecallTriggerSkipReason,
} from "./orchestration/context-recall-trigger.js";
export {
  planAutoRecallInjection,
  type AutoRecallInjectionPlan,
} from "./orchestration/context-recall-auto-injection.js";
/**
 * 进程样本落盘（2026-10-19 R51，用户决策：独立事件类型 + 独立文件）。
 *
 * 指标全部可选（unknown 不记作零）；坏行如实计数；不写原始命令/路径/凭据。
 */
export {
  ProcessSampleStore,
  isProcessSampleEvent,
  type ProcessSampleEventV1,
  type ProcessSampleFields,
  type ProcessSampleIntegrityReport,
} from "./orchestration/process-sample-store.js";
/**
 * 进程样本保留策略（2026-10-19 R53）：10MB 预算 + 24h 保留，裁剪原因如实报告。
 *
 * 纯判定：不读写文件（文件重写由调用方按计划执行）。
 */
export {
  DEFAULT_PROCESS_SAMPLE_BUDGET_BYTES,
  DEFAULT_PROCESS_SAMPLE_RETENTION_HOURS,
  planProcessSampleRetention,
  type ProcessSampleRetentionCandidate,
  type ProcessSampleRetentionPlan,
} from "./orchestration/process-sample-retention.js";
/**
 * 进程样本保留**执行**（2026-10-19 R54）：先备份 → 原子重写；无需裁剪不动文件。
 */
export {
  applyProcessSampleRetention,
  type ProcessSampleRetentionApplyReport,
} from "./orchestration/process-sample-retention-apply.js";
/**
 * 备份清理判定（2026-10-20 R102）：只判定不删盘；永远保留最新一份，不认识的文件名不删。
 */
export {
  PROCESS_SAMPLE_BACKUP_FILE_PREFIX,
  parseBackupFileRecordedAtIso,
  planProcessSampleBackupRetention,
  type BackupRetentionPlan,
} from "./orchestration/process-sample-backup-retention.js";
/**
 * 备份清理执行（2026-10-20 R103）：删除端口由调用方注入；只删计划内、失败即停。
 */
export {
  applyProcessSampleBackupRetention,
  type BackupRetentionApplyReport,
} from "./orchestration/process-sample-backup-retention-apply.js";
/**
 * OBS 自动 rotate 触发判定（2026-10-20 R113）：未开启/用户任务/占用未知/时钟回拨一律不跑；永不自动删备份。
 */
export {
  evaluateObservabilityRotateTrigger,
  type ObservabilityRotateTriggerDecision,
} from "./orchestration/observability-rotate-trigger.js";
/**
 * OBS 采样调度器（2026-10-19 R56）：显式开启才排定时器、幂等 start/stop、间隔下限 5s。
 */
export {
  createPerfSamplingScheduler,
  type PerfSamplingScheduler,
  type PerfSchedulingTimerPort,
} from "./orchestration/observability-sampling-scheduler.js";
/**
 * OBS 会话采集器（2026-10-19 R57）：调度器 + 采样 tick + 落盘 + 关闭时保留整理。
 */
export {
  createSessionPerfCollector,
  type SessionPerfCollector,
} from "./orchestration/session-perf-collector.js";
/**
 * `run` 命令的采集接线（2026-10-19 R68）：默认 off、只接 run、创建时不自动 start。
 */
export {
  defaultSchedulingTimerPort,
  prepareRunPerfCollection,
} from "./orchestration/run-perf-collection.js";
/**
 * 进程样本聚合（2026-10-19 R58）：逐字段统计、缺字段不计入分母、全缺为 null（unknown 不记作零）。
 */
export {
  aggregateProcessSamples,
  type ProcessSampleAggregate,
  type ProcessSampleFieldStatistics,
} from "./orchestration/process-sample-aggregate.js";
/**
 * DIAG 证据包契约（2026-10-19 R61）：用户主动、不自动联网、窗口/版本/平台/脱敏说明齐备、
 * 不含原始参数或凭据、只允许白名单章节。
 */
export {
  DIAGNOSTIC_EVIDENCE_PACK_SECTIONS,
  buildDiagnosticEvidencePackManifest,
  evaluateDiagnosticEvidencePackExport,
  type DiagnosticEvidencePackExportDecision,
  type DiagnosticEvidencePackManifest,
  type DiagnosticEvidencePackSection,
} from "./orchestration/diagnostic-evidence-pack-contract.js";
/**
 * USAGE-01-01 请求级账目契约（2026-10-19 R67）：unknown 不记作零、估算不可结算、同键异参拒绝。
 */
export {
  buildUsageLedgerEntry,
  evaluateUsageLedgerAppend,
  type UsageLedgerEntryV1,
  type UsageLedgerWriteDecision,
  type UsageSourceKind,
} from "./orchestration/usage-ledger-contract.js";
/**
 * USAGE 账目聚合（2026-10-19 R74）：可结算/估算分开、缺失不进合计、修订不覆盖历史。
 */
export {
  aggregateUsageLedger,
  type UsageLedgerAggregate,
  type UsageSourceSummary,
} from "./orchestration/usage-ledger-aggregate.js";
/**
 * CLIENT-01 / ONBOARD-01-01（2026-10-19）：首次/适时提示的触发、冷却与拒绝状态。
 *
 * 纯判定：不发提示、不读项目、不调模型、不上传遥测、不授权。
 */
export {
  DEFAULT_ONBOARDING_HINT_INTERVAL_DAYS,
  FIRST_ONBOARDING_HINT_TEXT,
  applyOnboardingHintOutcome,
  createOnboardingHintState,
  describeOnboardingMetadataBoundary,
  evaluateOnboardingHint,
  evaluateRecommendationConsent,
  type OnboardingHintContext,
  type OnboardingHintDecision,
  type OnboardingHintOutcome,
  type OnboardingHintStateV1,
  type OnboardingTriggerSignals,
} from "./orchestration/onboarding-hint-contract.js";
export {
  ACCURACY_TIERS,
  InMemoryAccuracyAttemptJournal,
  TaskAccuracyVerifier,
  type AcceptanceEntry,
  type AcceptanceEvidenceRequirement,
  type AccuracyTier,
  type AccuracyVerificationResult,
  type AccuracyVerifierPorts,
  type CompletionDeclaration,
  type EvidenceKind,
  type EvidenceReference,
} from "./orchestration/task-accuracy-verifier.js";

/** SDK 版本（与 package.json 同步语义版本）。 */
export const ASTARRAY_SDK_VERSION = "0.1.0";


/** SDK 公开 DTO 类型已拆到独立模块；这里再导出，导入路径与名字保持不变。 */
export * from "./public-sdk-types.js";
import type {
  PublicTaskStatus,
  PublicSessionState,
  PublicTaskResult,
  PublicAstarrayEvent,
  PublicApplicationService,
  PublicMissionState,
  PublicRecoveryMissionView,
  PublicRecoveryOverview,
  PublicPendingVerification,
  PublicSummarySourceSummary,
  PublicSummaryChunkView,
  PublicSummaryView,
  PublicSummarySectionView,
  PublicSummaryBuildResult,
  PublicOperationScopeEvaluation,
  PublicScopeAuthorizationGrant,
  PublicGuidanceSubmissionResult,
  PublicGuidanceChangeResult,
  PublicGuidanceChangeHistoryEntry,
  PublicGuidanceStatusEntry,
  PublicAccuracyPolicy,
  PublicAcceptanceEntry,
  PublicEvidenceReference,
  PublicAccuracyVerificationResult,
  PublicAccuracyVerificationAuditRecord,
  PublicLocalPreservationPoint,
  PublicLocalPreservationRecordResult,
  PublicLocalPreservationRestoreResult,
  PublicLocalPreservationIntegrityReport,
  PublicVerificationDecisionResult,
  PublicApplicationOptions,
} from "./public-sdk-types.js";

/** 应用创建选项：由消费者从公开 exports 传入，不接触内部控制器。 */
/** 公开应用错误：稳定 errorCode，便于消费者分支处理。 */
export class PublicApplicationError extends Error {
  constructor(
    readonly errorCode: string,
    message: string,
  ) {
    super(message);
    this.name = "PublicApplicationError";
  }
}

/**
 * 任务提交幂等账目（RELIABILITY-01-02 · R4，2026-10-02）。
 *
 * 语义：同一 `(sessionId, idempotencyKey)` 绑定**规范化完整参数哈希**；
 *  - 同键同参 → 复用已受理结果（含重启后）；
 *  - **同键异参 → 拒绝**（`idempotency-key-conflict`）；
 *  - 同键并发 → 只有第一个取得 claim，其余按 `idempotency-claim-pending` 拒绝
 *    （**不**双执行，也**不**假定成功）；
 *  - claim 在**任何 await 之前**建立并落盘，消除"检查-登记"之间的并发窗口。
 */
import {
  parseTaskIdempotencyLedger,
  parseTaskIdempotencyLedgerWithIntegrity,
  type TaskIdempotencyLedgerEntry,
  type TaskIdempotencyLedgerIntegrity,
} from "./public-sdk-idempotency-ledger.js";
export {
  parseTaskIdempotencyLedger,
  parseTaskIdempotencyLedgerWithIntegrity,
  type TaskIdempotencyLedgerIntegrity,
} from "./public-sdk-idempotency-ledger.js";

/**
 * ALIGN-01-07（2026-10-28）：**只读**审计旧身份映射。
 *
 * 只根据可核对关联给出"可关联 / 保持独立"的判定，**不迁移、不写盘**：
 * - 摘要声明了会话但无运行记录 ⇒ 不关联（声明不是证据）；
 * - 恰好一个会话引用该 mission ⇒ 可关联（`single-run-reference`）；
 * - 多个会话引用 ⇒ 保持独立并标歧义，不做"挑最近"这类猜测；
 * - `main:ponder:*` / `scheduler:*` 等每次调用生成的个体**永不合并**。
 *
 * 返回 `isMigrationApplied: false`，调用方不得把这份结果当成"已迁移"。
 */
export async function auditLegacyIdentityMapping(
  stateDirectory: string | undefined,
): Promise<LegacyIdentityAudit> {
  if (stateDirectory === undefined || stateDirectory === "") {
    return analyzeLegacyIdentityAssociations({
      conversations: [],
      missions: [],
      agentMemoryIdentifiers: [],
    });
  }
  return analyzeLegacyIdentityAssociations(
    await collectLegacyIdentitySnapshot({ stateDirectory }),
  );
}

/**
 * 从状态目录加载幂等账目（缺文件/损坏 → 空账目，绝不伪造历史）。
 */
export async function loadTaskIdempotencyLedger(
  stateDirectory: string | undefined,
): Promise<TaskIdempotencyLedgerEntry[]> {
  return (await loadTaskIdempotencyLedgerWithIntegrity(stateDirectory)).entries;
}

/**
 * 从状态目录加载幂等账目并**如实报告完整性**（R4 返修）。
 *
 * - 目录/文件**不存在** ⇒ `isCorrupted=false`、空账目（正常首次启动）；
 * - 文件存在但**读失败或不可解析** ⇒ `isCorrupted=true` + 原因（不得静默当作"没有历史"）。
 */
export async function loadTaskIdempotencyLedgerWithIntegrity(
  stateDirectory: string | undefined,
): Promise<TaskIdempotencyLedgerIntegrity> {
  if (stateDirectory === undefined || stateDirectory === "") {
    return { entries: [], isCorrupted: false, corruptionReason: null, unusableEntryCount: 0 };
  }
  const filePath = path.join(stateDirectory, "task-idempotency-ledger.json");
  let rawText: string;
  try {
    rawText = await fs.readFile(filePath, "utf8");
  } catch (error) {
    // 文件不存在 = 全新安装（正常）；其它读失败（权限/损坏介质）必须响亮报告。
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { entries: [], isCorrupted: false, corruptionReason: null, unusableEntryCount: 0 };
    }
    return {
      entries: [],
      isCorrupted: true,
      corruptionReason: "幂等账目读取失败：" + (error as Error).message,
      unusableEntryCount: 0,
    };
  }
  return parseTaskIdempotencyLedgerWithIntegrity(rawText);
}

/**
 * `create()` 的幂等账目决策（RELIABILITY-01-02 · R4 返修）。
 *
 * 为什么默认**拒绝启动**而不是"空账目继续"：账目文件存在却读不全时，
 * 部分 `(sessionId, idempotencyKey)` 的既有 claim 已不可知；按空账目继续会让
 * 同一逻辑请求**再执行一次**（重复副作用），而这正是幂等账目存在的目的。
 * 因此 fail-closed 是默认值；确需忽略时调用方必须**显式**传
 * `allowCorruptedIdempotencyLedger: true`（记录在案、不静默）。
 */
async function resolveIdempotencyLedgerEntriesForCreate(input: {
  stateDirectory: string | undefined;
  allowCorruptedIdempotencyLedger: boolean;
}): Promise<TaskIdempotencyLedgerEntry[]> {
  const integrity = await loadTaskIdempotencyLedgerWithIntegrity(input.stateDirectory);
  if (!integrity.isCorrupted) {
    return integrity.entries;
  }
  if (input.allowCorruptedIdempotencyLedger) {
    // 显式放行：沿用可解析条目（调用方已知悉"既有 claim 不完整"的风险）。
    return integrity.entries;
  }
  throw new PublicApplicationError(
    "idempotency-ledger-corrupted",
    "幂等账目损坏，拒绝启动以避免重复执行同一请求（" +
      String(integrity.corruptionReason ?? "原因未知") +
      "；可解析条目 " +
      String(integrity.entries.length) +
      "，不可用条目 " +
      String(integrity.unusableEntryCount) +
      "）。如确认可忽略历史，请显式传入 allowCorruptedIdempotencyLedger: true。",
  );
}

interface TaskRecord {
  sessionId: string;
  missionIdentifier: string | null;
  status: PublicTaskStatus;
  summaryPreview: string | null;
  /** 任务链 revision（权威状态版本；未拿到时保持上一次值）。 */
  revision: number;
  /**
   * SMART-01：已准入指令的关联（排队后释放槽位时需要它来提交回执）。
   *
   * `null` = 本次提交**没有**经过指令窗口（例如旧路径或控制通道）。
   */
  instructionLink: { instructionIdentifier: string; instructionRevision: number } | null;
  /** SMART-01：排队中的任务需要保留原始提示词，释放槽位后才派发。 */
  queuedPrompt: string | null;
  queuedSubmission?: InstructionWindowQueuedSubmission;
}

/**
 * 稳定应用 facade：CLI/TUI/外部消费者共用同一主控制器。
 * 本 facade 不实现第二套权限/任务/Provider 逻辑。
 */
/** R81：目标模式激活输入（与运行时同构；门面不复制判定规则）。 */
interface GoalModeActivationInput {
  readonly isExplicitUserRequest: boolean;
  readonly isAuthenticatedUser: boolean;
  readonly isExplicitlyEnabled: boolean;
  readonly requestedBy: "user" | "model" | "tertiary-agent";
}
export class AstarrayApplicationFacade implements PublicApplicationService {
  /** 从公开 exports 创建应用；运行资源由应用层创建。 */
  static async create(
    options: PublicApplicationOptions,
  ): Promise<AstarrayApplicationFacade> {
    const runtimeKind = options.runtime ?? "mock";
    /**
     * E2（2026-11-25）：弱档必须与自动探测同开。
     *
     * 只开弱档而不探测 = 后端为 null ⇒ 执行被拒（fail-closed），用户会误以为"开了弱档就能跑"。
     * 这里提前拒绝并给出明确原因，而不是静默降级或静默失败。
     */
    if (
      options.isSandboxWeakIsolationEnabled === true &&
      options.isSandboxBackendAutoDetected !== true
    ) {
      throw new PublicApplicationError(
        "invalid-arguments",
        "启用弱隔离必须同时开启沙箱后端自动探测（isSandboxBackendAutoDetected: true）",
      );
    }
    let mainRuntimeFactory:
      | ((agentInstanceId: string) => AgentRuntime)
      | undefined;
    let workerRuntimeFactory:
      | ((agentInstanceId: string, task: TaskDependencyNode) => AgentRuntime)
      | undefined;
    let modelCandidatesForFacade: Array<{
      providerId: string;
      modelIdentifier: string;
      configurationId?: string;
    }> = [];
    let missionRuntimePreparer:
      | ((input: {
          missionId: string;
          projectIdentifier: string | null;
          sessionIdentifier: string | null;
          agentInstanceId: string | null;
        }) => Promise<MissionRuntimeLease | null>)
      | undefined;
    /** 本门面安装的原始请求/返回存储（null ⇒ 未安装）；shutdown 时卸载并 flush。 */
    let rawExchangeStore: RawExchangeStore | null = null;
    if (runtimeKind === "provider") {
      const registry = options.providerRuntimeRegistry;
      if (registry === undefined) {
        throw new PublicApplicationError(
          "runtime-unsupported",
          "选择 provider 运行时需要已注册的 Provider 运行时（不静默回退 mock）",
        );
      }
      const provider = options.provider;
      if (provider === undefined) {
        throw new PublicApplicationError(
          "provider-config-missing",
          "缺少 Provider 配置（providerId/modelIdentifier）",
        );
      }
      try {
        /**
         * 真实用量观测（2026-10-06 接线）：装配层掌握状态目录，因此由这里构造
         * "账目观测者"并交给运行时；运行时只上报事实。
         * 此前该端口无人提供，`usage/entries.json` 在生产路径上永远为空。
         */
        const providerUsageObserver = createProviderUsageLedgerObserver({
          store: new UsageLedgerStore({ baseDirectory: options.stateDirectory }),
        });
        /**
         * astarray-dev（2026-12-11）：**原始请求/返回**落盘。
         *
         * 只在 provider 模式下安装；`ASTARRAY_RAW_EXCHANGE_LOG=0` 可显式关闭。
         * 落盘为 `<state>/devtools/raw-exchanges/*.jsonl`，有界保留在 store 内处理；
         * 采集失败不影响任何模型请求（运行时侧吞掉异常）。
         * store 交给门面持有：`shutdown()` 时卸载接收方并 flush 排队写入，
         * 避免门面关闭后记录仍写入旧状态目录。
         */
        if (process.env["ASTARRAY_RAW_EXCHANGE_LOG"] !== "0") {
          rawExchangeStore = new RawExchangeStore({
            baseDirectory: options.stateDirectory,
          });
          setRawExchangeSink(createRawExchangeSink(rawExchangeStore));
        }
        /**
         * WEB-SEARCH-01：厂商原生搜索注入。设置 mode=vendor 时把注入参数交给运行时
         * （Anthropic server tool / OpenAI 官方端点 web_search_options）；
         * harness 的 webSearch 工具此时对模型隐藏，不摆两个等价入口。
         */
        const webSearchSettingsStore = new WebSearchSettingsStore({
          baseDirectory: options.stateDirectory,
        });
        const webSearchSettings = await webSearchSettingsStore.read();
        const vendorWebSearch =
          webSearchSettings.mode === "vendor"
            ? { maximumSearchUses: webSearchSettings.vendor.maximumSearchUses }
            : undefined;
        const resolved = await registry.resolveRuntime({
          providerId: provider.providerId,
          modelIdentifier: provider.modelIdentifier,
          allowedModelIdentifiers: provider.allowedModelIdentifiers,
          requiredCapabilities: provider.requiredCapabilities,
          baseUrl: provider.baseUrl ?? null,
          protectedCredentialReferenceId:
            provider.protectedCredentialReferenceId ?? null,
          requestTimeoutMilliseconds: provider.requestTimeoutMilliseconds,
          maxOutputTokens: provider.maxOutputTokens,
          providerRequestUsageObserver: providerUsageObserver,
          ...(vendorWebSearch === undefined ? {} : { vendorWebSearch }),
        });
        mainRuntimeFactory = () => resolved.createRuntime();
        workerRuntimeFactory = () => resolved.createRuntime();
        const modelBindingStore = new AgentModelBindingStore({
          baseDirectory: options.stateDirectory,
        });
        const configuredModels = [
          {
            providerId: provider.providerId,
            modelIdentifier: provider.modelIdentifier,
            ...(provider.configurationId === undefined
              ? {}
              : { configurationId: provider.configurationId }),
            baseUrl: provider.baseUrl ?? "",
            protectedCredentialReferenceId:
              provider.protectedCredentialReferenceId ?? "",
            requestTimeoutMilliseconds:
              provider.requestTimeoutMilliseconds ?? 120000,
            ...(provider.maxOutputTokens === undefined
              ? {}
              : { maxOutputTokens: provider.maxOutputTokens }),
            allowedModelIdentifiers: provider.allowedModelIdentifiers,
          },
          ...(options.modelConfigurations ?? []),
        ];
        const candidateKeys = new Set<string>();
        modelCandidatesForFacade = configuredModels
          .filter((candidate) => {
            /** ADR-0026：同协议同模型的多个账户用 configurationId 区分，不能去重掉。 */
            const key = [
              candidate.configurationId ?? "",
              candidate.providerId,
              candidate.modelIdentifier,
            ].join("|");
            if (candidateKeys.has(key)) return false;
            candidateKeys.add(key);
            return true;
          })
          .map((candidate) => ({
            providerId: candidate.providerId,
            modelIdentifier: candidate.modelIdentifier,
            ...(candidate.configurationId === undefined
              ? {}
              : { configurationId: candidate.configurationId }),
          }));
        const findModelConfiguration = (
          providerId: string,
          modelIdentifier: string,
          configurationId?: string,
        ) =>
          configuredModels.find(
            (candidate) =>
              /**
               * ADR-0026：给了 configurationId 就按账户精确匹配（同协议多账户）；
               * 否则回退旧的 (providerId, modelIdentifier) 语义。
               */
              (configurationId === undefined || configurationId === ""
                ? true
                : candidate.configurationId === configurationId) &&
              candidate.providerId === providerId &&
              candidate.modelIdentifier === modelIdentifier,
          );
        const modelRuntimePool = new ModelRuntimePool({
          maximumCachedConfigurations: 8,
          resolve: async (configuration) => {
            const candidate = findModelConfiguration(
              configuration.providerId,
              configuration.modelIdentifier,
              configuration.configurationId,
            );
            return registry.resolveRuntime({
              providerId: configuration.providerId,
              modelIdentifier: configuration.modelIdentifier,
              allowedModelIdentifiers:
                candidate?.allowedModelIdentifiers ?? [configuration.modelIdentifier],
              baseUrl: configuration.baseUrl,
              protectedCredentialReferenceId:
                configuration.protectedCredentialReferenceId,
              requestTimeoutMilliseconds:
                configuration.requestTimeoutMilliseconds,
              maxOutputTokens: candidate?.maxOutputTokens,
              providerRequestUsageObserver: providerUsageObserver,
              ...(vendorWebSearch === undefined ? {} : { vendorWebSearch }),
            });
          },
        });
        missionRuntimePreparer = async (input) => {
          /**
           * ADR-0026 §5（2026-12-12）：一次性手选通道——**先取走**本次手选记录，
           * 之后无论走显式绑定还是用途分支都不会残留到下一次运行（每次运行都要重新选）。
           * 记录文件损坏 ⇒ 抛错（fail-closed，不静默当"未选择"）。
           */
          const pendingManualSelection =
            input.agentInstanceId === null || options.stateDirectory === undefined
              ? null
              : await new ManualModelSelectionStore({
                  baseDirectory: options.stateDirectory,
                }).consume({
                  projectIdentifier: input.projectIdentifier,
                  agentInstanceId: input.agentInstanceId,
                });
          const resolvedBinding = await modelBindingStore.resolve({
            projectIdentifier: input.projectIdentifier,
            sessionIdentifier: input.sessionIdentifier ?? input.missionId,
            agentInstanceId: input.agentInstanceId,
          });
          if (resolvedBinding === null) {
            /**
             * ADR-0026 §3（2026-12-11 第 4 轮）：无显式绑定时按 targetAgent 的**用途**解析。
             * 未配置用途 / 无 Agent 档案 ⇒ 返回 null（保持默认 provider，不改变旧行为）。
             */
            if (input.agentInstanceId === null || options.stateDirectory === undefined) {
              return null;
            }
            const profile = await new AgentProfileRegistry({
              stateDirectory: options.stateDirectory,
            })
              .get(input.agentInstanceId)
              .catch(() => null);
            if (profile === null) return null;
            const purposeResolution = await resolvePurposeModelSelection({
              stateDirectory: options.stateDirectory,
              purposeId: purposeForHierarchy(profile.hierarchyLevel),
              layers: [],
              requiredCapabilities: ["tool-calling"],
              catalogPort: {
                listPublicDtos: () =>
                  configuredModels.map(
                    (candidate) =>
                      ({
                        modelProfileId: candidate.modelIdentifier,
                        providerProfileId: candidate.providerId,
                        modelIdentifier: candidate.modelIdentifier,
                        displayName: candidate.modelIdentifier,
                        capabilities: ["tool-calling", "streaming"],
                        healthState: "healthy",
                        contextWindowTokens: 32000,
                        supportsVision: false,
                        supportsToolCalling: true,
                      }) as never,
                  ),
              },
            }).catch(() => null);
            if (purposeResolution === null || purposeResolution.outcome !== "selected") {
              return null;
            }
            /**
             * ADR-0026 §5（2026-12-11 第 19 轮）：策略语义区分。
             * - fixed：只尝试首个候选；失败即失败（不切换、不写审计、不回落默认 provider）。
             * - manual-each-run：无运行时手选入口 ⇒ fail-closed（不得猜）。
             * - ordered-fallback：按序尝试；每次切换写 AGENT_MODEL_SWITCH_V1（有界）。
             * - automatic-within-list：候选集内自动选择（按序尝试），**不写切换审计**。
             * - 列表耗尽：fail-closed（不回落默认 provider）。
             */
            const purposeStrategy = purposeResolution.selectedStrategy;
            const candidateModelProfileIds = purposeResolution.candidateModelProfileIds;
            if (candidateModelProfileIds.length === 0) {
              throw new DomainError("model-selection-blocked", "用途允许列表为空（fail-closed）");
            }
            if (purposeStrategy === "manual-each-run") {
              /**
               * 每次手选：只用**用户本次选中的那个模型**；
               * 未选 / 越出当前允许列表 / 不可用 ⇒ 一律 fail-closed，
               * 不切换、不写切换审计、不回落默认 provider。
               */
              if (pendingManualSelection === null) {
                throw new DomainError(
                  "model-selection-blocked",
                  "用途策略为每次手选：本次运行尚未选择模型（运行时不得自动选择）。",
                );
              }
              if (!candidateModelProfileIds.includes(pendingManualSelection.modelProfileId)) {
                throw new DomainError(
                  "model-selection-blocked",
                  "本次手选的模型不在当前允许列表内（策略或模型目录已变化），请重新选择。",
                );
              }
              const manualCandidate = configuredModels.find(
                (candidate) =>
                  candidate.modelIdentifier === pendingManualSelection.modelProfileId,
              );
              if (manualCandidate === undefined) {
                throw new DomainError(
                  "model-selection-blocked",
                  "本次手选的模型未在已登记的模型配置中；请重新选择。",
                );
              }
              try {
                return await modelRuntimePool.acquire({
                  configuration: {
                    configurationKey: [
                      manualCandidate.configurationId ?? "",
                      manualCandidate.providerId,
                      manualCandidate.modelIdentifier,
                      manualCandidate.baseUrl,
                      manualCandidate.protectedCredentialReferenceId,
                    ].join("|"),
                    providerId: manualCandidate.providerId,
                    modelIdentifier: manualCandidate.modelIdentifier,
                    ...(manualCandidate.configurationId === undefined
                      ? {}
                      : { configurationId: manualCandidate.configurationId }),
                    baseUrl: manualCandidate.baseUrl,
                    protectedCredentialReferenceId:
                      manualCandidate.protectedCredentialReferenceId,
                    requestTimeoutMilliseconds:
                      manualCandidate.requestTimeoutMilliseconds,
                  },
                  agentInstanceId: input.agentInstanceId,
                  missionId: input.missionId,
                });
              } catch {
                throw new DomainError(
                  "model-selection-blocked",
                  "本次手选的模型不可用（获取或健康检查失败）；每次手选不会自动换用其它模型。",
                );
              }
            }
            const purposeStateDirectory = options.stateDirectory;
            const switchAuditStore = new ModelSwitchAuditStore({
              baseDirectory: purposeStateDirectory,
            });
            const { randomUUID } = await import("node:crypto");
            let previousModelProfileId: string | null = null;
            let switchCount = 0;
            for (const modelProfileId of candidateModelProfileIds) {
              if (previousModelProfileId !== null) {
                if (purposeStrategy === "fixed") break;
                if (purposeStrategy === "ordered-fallback") {
                  switchCount += 1;
                  assertSwitchBudget(switchCount);
                  await switchAuditStore.append({
                    switchIdentifier: randomUUID(),
                    missionId: input.missionId,
                    agentInstanceId: input.agentInstanceId,
                    purposeId: purposeForHierarchy(profile.hierarchyLevel),
                    fromModelProfileId: previousModelProfileId,
                    toModelProfileId: modelProfileId,
                    reason: "模型配置不可用（获取/健康检查失败），按有序回退切换",
                    switchCount,
                    recordedAtIso: new Date().toISOString(),
                  });
                }
              }
              const purposeCandidate = configuredModels.find(
                (candidate) => candidate.modelIdentifier === modelProfileId,
              );
              if (purposeCandidate === undefined) {
                previousModelProfileId = modelProfileId;
                continue;
              }
              try {
                const lease = await modelRuntimePool.acquire({
                  configuration: {
                    configurationKey: [
                      purposeCandidate.configurationId ?? "",
                      purposeCandidate.providerId,
                      purposeCandidate.modelIdentifier,
                      purposeCandidate.baseUrl,
                      purposeCandidate.protectedCredentialReferenceId,
                    ].join("|"),
                    providerId: purposeCandidate.providerId,
                    modelIdentifier: purposeCandidate.modelIdentifier,
                    ...(purposeCandidate.configurationId === undefined
                      ? {}
                      : { configurationId: purposeCandidate.configurationId }),
                    baseUrl: purposeCandidate.baseUrl,
                    protectedCredentialReferenceId: purposeCandidate.protectedCredentialReferenceId,
                    requestTimeoutMilliseconds: purposeCandidate.requestTimeoutMilliseconds,
                  },
                  agentInstanceId: input.agentInstanceId,
                  missionId: input.missionId,
                });
                return lease;
              } catch {
                previousModelProfileId = modelProfileId;
              }
            }
            throw new DomainError(
              "model-selection-blocked",
              "用途允许列表耗尽（无可用模型）；不得回落默认 provider。",
            );
          }
          try {
            const candidate = findModelConfiguration(
              resolvedBinding.binding.providerId,
              resolvedBinding.binding.modelIdentifier,
              resolvedBinding.binding.configurationId,
            );
            if (candidate === undefined) {
              await modelBindingStore.markFailed({
                scope: resolvedBinding.scope,
                scopeIdentifier: resolvedBinding.scopeIdentifier,
                reason: "模型配置不存在或不在允许列表",
              });
              return null;
            }
            const lease = await modelRuntimePool.acquire({
              configuration: {
                configurationKey: [
                  candidate.configurationId ?? "",
                  candidate.providerId,
                  candidate.modelIdentifier,
                  candidate.baseUrl,
                  candidate.protectedCredentialReferenceId,
                ].join("|"),
                providerId: candidate.providerId,
                modelIdentifier: candidate.modelIdentifier,
                ...(candidate.configurationId === undefined
                  ? {}
                  : { configurationId: candidate.configurationId }),
                baseUrl: candidate.baseUrl,
                protectedCredentialReferenceId: candidate.protectedCredentialReferenceId,
                requestTimeoutMilliseconds: candidate.requestTimeoutMilliseconds,
              },
              agentInstanceId: input.agentInstanceId ?? "main",
              missionId: input.missionId,
            });
            await modelBindingStore.markApplied({
              scope: resolvedBinding.scope,
              scopeIdentifier: resolvedBinding.scopeIdentifier,
              missionId: input.missionId,
            });
            return lease;
          } catch (error) {
            await modelBindingStore.markFailed({
              scope: resolvedBinding.scope,
              scopeIdentifier: resolvedBinding.scopeIdentifier,
              reason: error instanceof Error ? error.message : String(error),
            });
            return null;
          }
        };
      } catch (error) {
        /** 装配失败即没有门面可 shutdown：这里卸载已安装的采集接收方，避免泄漏。 */
        if (rawExchangeStore !== null) {
          setRawExchangeSink(null);
          await rawExchangeStore.flush().catch(() => undefined);
        }
        if (error instanceof ProviderConfigurationError) {
          throw new PublicApplicationError(error.errorCode, error.message);
        }
        throw error;
      }
    } else if (runtimeKind !== "mock") {
      throw new PublicApplicationError(
        "runtime-unsupported",
        "不支持的运行时: " + String(runtimeKind),
      );
    }
    /**
     * GUI-02-02 专用流程（2026-10-12）：界面承载安装询问时，**门面自建**注册表与通道。
     *
     * **互斥**：显式注入的 `installationUserPort` **优先**（宿主实现可覆盖）。
     * 两者皆无 ⇒ 为 null ⇒ 安装 fail-closed（维持既有语义）。
     */
    const installationInquiryRegistry =
      options.isInstallationGateOnInterface === true &&
      options.installationUserPort === undefined
        ? new InstallationInquiryRegistry()
        : null;
    const effectiveInstallationUserPort =
      options.installationUserPort ??
      (installationInquiryRegistry === null
        ? null
        : new InstallationGateInterfacePort({
            registry: installationInquiryRegistry,
            inquiryTimeoutMilliseconds:
              options.installationInquiryTimeoutMilliseconds ?? 15 * 60 * 1000,
            /**
             * 界面承载时**视为具备可信交互通道**：真正的"用户是否在场"由界面的
             * 裁决动作体现（未回答 ⇒ 超时 ⇒ `null` ⇒ fail-closed）。
             */
            isInteractive: () => true,
          }));
    /**
     * ADR-0026 §2（2026-12-11 第 17 轮）：离线/mock 运行时也要让 GUI 看到模型候选。
     *
     * 现场：凭据不可解密 ⇒ GUI 以离线运行时启动 ⇒ 候选为空 ⇒ 绑定面板没有可选模型。
     * 这里只构造**只读候选**（不创建运行时、不执行）；执行仍由 provider 运行时门禁 fail-closed。
     */
    if (runtimeKind !== "provider" && (options.modelConfigurations ?? []).length > 0) {
      const offlineCandidateKeys = new Set<string>();
      modelCandidatesForFacade = (options.modelConfigurations ?? [])
        .filter((candidate) => {
          const key = [
            candidate.configurationId ?? "",
            candidate.providerId,
            candidate.modelIdentifier,
          ].join("|");
          if (offlineCandidateKeys.has(key)) return false;
          offlineCandidateKeys.add(key);
          return true;
        })
        .map((candidate) => ({
          providerId: candidate.providerId,
          modelIdentifier: candidate.modelIdentifier,
          ...(candidate.configurationId === undefined
            ? {}
            : { configurationId: candidate.configurationId }),
        }));
    }

    /**
     * 监控投递 agent 回灌桥（2026-12-14 P2）：运行时在门面构造之前创建，
     * 桥体经holder延迟绑定到门面实例；触发只发生在装配完成之后，
     * holder 为空只能说明装配流程被破坏（fail-closed 抛错，进软件告警）。
     */
    let monitoringDeliveryFacade: AstarrayApplicationFacade | null = null;
    /**
     * 13.8（2026-12-22，B 模式）：主回合子任务组全终态的汇总唤醒桥。
     * 与监控投递桥同理：运行时在门面构造之前创建，holder 延迟绑定。
     */
    let completionSummaryDeliveryFacade: AstarrayApplicationFacade | null = null;
    /** Agent 消息投递唤醒桥：运行时在门面构造前创建，holder 延迟绑定同一门面实例。 */
    let agentMessageDeliveryFacade: AstarrayApplicationFacade | null = null;
    const runtime = await createApplicationRuntime({
      /** WEB-SEARCH-01：自定义搜索 key 由宿主解析端口给出（GUI 凭据库），核心不碰凭据库。 */
      ...(options.webSearchApiKeyResolver === undefined
        ? {}
        : { webSearchApiKeyResolver: options.webSearchApiKeyResolver }),
      /** 2026-12-21（13.5 多路径做实）：项目全部文件夹根由宿主端口给出，核心不读 GUI 存储。 */
      ...(options.projectWorkspaceRootsProvider === undefined
        ? {}
        : { projectWorkspaceRootsProvider: options.projectWorkspaceRootsProvider }),
      monitoringAgentDeliveryBridge: async (input) => {
        if (monitoringDeliveryFacade === null) {
          throw new DomainError("temp-tool-delivery-unavailable", "监控投递桥尚未绑定门面");
        }
        await monitoringDeliveryFacade.deliverMonitoringAgentTurn(input);
      },
      agentMessageDeliveryBridge: async (bridgeInput) => {
        if (agentMessageDeliveryFacade === null) {
          throw new DomainError("temp-tool-delivery-unavailable", "Agent 消息投递桥尚未绑定门面");
        }
        return await agentMessageDeliveryFacade.deliverAgentInboxMessageAndWake({
          sessionId: "agent-inbox-wake",
          ...bridgeInput,
        });
      },
      /** 13.8（2026-12-22，B 模式）：子任务组全终态 ⇒ 经门面唤醒主 Agent 汇总。 */
      ...(options.mainAgentCompletionReportPolicy === undefined
        ? {}
        : { completionReportPolicy: options.mainAgentCompletionReportPolicy }),
      onMainAgentTurnChildrenAllTerminal: async (event) => {
        if (completionSummaryDeliveryFacade === null) {
          throw new DomainError("temp-tool-delivery-unavailable", "汇总唤醒桥尚未绑定门面");
        }
        await completionSummaryDeliveryFacade.deliverMainAgentCompletionSummary(event);
      },
      ...(missionRuntimePreparer === undefined ? {} : { missionRuntimePreparer }),
      ...(options.sandboxExecutionBackend === undefined
        ? {}
        : { sandboxExecutionBackend: options.sandboxExecutionBackend }),
        /** G4（2026-11-08 第 287 轮修复）：登记表必须进**装配层选项**（此前错加在门面构造函数选项里）。 */
        ...(options.toolDocumentationRegistry === undefined
          ? {}
          : { toolDocumentationRegistry: options.toolDocumentationRegistry }),
      mode: options.mode,
      stateDirectory: options.stateDirectory,
    ...(options.isDiagnosticClusteringEnabled === undefined
      ? {}
      : { isDiagnosticClusteringEnabled: options.isDiagnosticClusteringEnabled }),
      // GUI-02-03：把项目标识透传给运行时（未提供时不传字段 ⇒ 保持既有回退行为）。
      ...(options.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: options.projectIdentifier }),
      ...(options.isWorkWindowResumeMonitorEnabled === undefined
        ? {}
        : { isWorkWindowResumeMonitorEnabled: options.isWorkWindowResumeMonitorEnabled }),
      ...(options.isWorkWindowAutoResumeEnabled === undefined
        ? {}
        : { isWorkWindowAutoResumeEnabled: options.isWorkWindowAutoResumeEnabled }),
      ...(options.startupRecoveryPolicy === undefined
        ? {}
        : { startupRecoveryPolicy: options.startupRecoveryPolicy }),
      ...(options.isStartupRecoveryOnBootEnabled === undefined
        ? {}
        : { isStartupRecoveryOnBootEnabled: options.isStartupRecoveryOnBootEnabled }),
      ...(options.isSandboxBackendAutoDetected === undefined
        ? {}
        : { isSandboxBackendAutoDetected: options.isSandboxBackendAutoDetected }),
      ...(options.isSandboxWeakIsolationEnabled === undefined
        ? {}
        : { isSandboxWeakIsolationEnabled: options.isSandboxWeakIsolationEnabled }),
      ...(options.isSandboxWeakIsolationForced === undefined
        ? {}
        : { isSandboxWeakIsolationForced: options.isSandboxWeakIsolationForced }),
      ...(options.sandboxApplicationRootPath === undefined
        ? {}
        : { sandboxApplicationRootPath: options.sandboxApplicationRootPath }),
      ...(options.onMissionPrepared === undefined
        ? {}
        : { onMissionPrepared: options.onMissionPrepared }),
      concurrency: options.concurrency ?? 1,
      failureThreshold: options.failureThreshold ?? 1,
      maxLoopIterations: options.maximumLoopIterations ?? 8,
      // T04：正式任务运行路径（真实 Provider）默认启用独立反馈进程；
      // mock 离线路径保持进程内，嵌入方可用 useFeedbackProcess 显式覆盖。
      runtimeKind,
      useFeedbackProcess: options.useFeedbackProcess ?? runtimeKind === "provider",
      // OBS-01／PERF-01-02（第 83 轮）：性能采集**缺省关**（先测再定开销）
      isPerformanceCollectionEnabled: options.isPerformanceCollectionEnabled ?? false,
      isEventControlEnabled: options.isEventControlEnabled ?? true,
      // OBS-01／DIAG-01（第 85 轮）：诊断采集**缺省关**（不擅自改变生产行为）
      isDiagnosticCollectionEnabled: options.isDiagnosticCollectionEnabled ?? false,
      isProgressGuardEnabled: options.isProgressGuardEnabled ?? false,
      ...(options.progressGuardTaskTotalCallBudget === undefined
        ? {}
        : { progressGuardTaskTotalCallBudget: options.progressGuardTaskTotalCallBudget }),
      isHighRigorEnforcementEnabled: options.isHighRigorEnforcementEnabled ?? false,
      ...(options.isModelTaskPlanningEnabled === undefined
        ? {}
        : { isModelTaskPlanningEnabled: options.isModelTaskPlanningEnabled }),
      ...(options.isGoalModeEnforcementEnabled === undefined
        ? {}
        : { isGoalModeEnforcementEnabled: options.isGoalModeEnforcementEnabled }),
      ...(options.isGoalCompletionRequired === undefined
        ? {}
        : { isGoalCompletionRequired: options.isGoalCompletionRequired }),
      ...(options.missionToolCallBudget === undefined
        ? {}
        : { missionToolCallBudget: options.missionToolCallBudget }),
      isCheckpointResumeEnabled: options.isCheckpointResumeEnabled ?? false,
      ...(options.isMainAgentProposalAutoSubmitEnabled === undefined
        ? {}
        : { isMainAgentProposalAutoSubmitEnabled: options.isMainAgentProposalAutoSubmitEnabled }),
      streamOutput: options.streamOutput ?? (() => {}),
      // GUI-02-01 片①：权限询问的绝对身份透传（可选；未提供则不传字段）。
      ...(options.onPermissionAskWithIdentity === undefined
        ? {}
        : { onPermissionAskWithIdentity: options.onPermissionAskWithIdentity }),
      ...(options.onPermissionAsk === undefined
        ? {}
        : { onPermissionAsk: options.onPermissionAsk }),
      backupDeletionControlPort: options.backupDeletionControlPort ?? null,
      ...(options.modelInputSpaceTokens === undefined || options.modelInputSpaceTokens === null
        ? {}
        : { modelInputSpaceTokens: options.modelInputSpaceTokens }),
      installationUserPort: effectiveInstallationUserPort,
      authenticatedUserId: options.authenticatedUserId,
      mainAgentInstanceId: options.mainAgentInstanceId,
      feedbackProcessModulePath: options.feedbackProcessModulePath ?? null,
      mainRuntimeFactory,
      workerRuntimeFactory,
      requireCompletionControlEvent: runtimeKind === "provider",
      ...(options.isConversationMode === true ? { isConversationMode: true } : {}),
      // 产物对账使用与工具写入一致的工作区根（缺省仓库/进程 cwd）。
      ...(options.workspaceRootPath === undefined
        ? {}
        : { artifactWorkspaceRootPath: options.workspaceRootPath }),
      ...(options.workspaceRootPath === undefined
        ? {}
        : { workspaceRootPath: options.workspaceRootPath }),
    });

    /**
     * EXEC-01-02：登记宿主提供的执行环境（缺省空 ⇒ 进程执行 fail-closed）。
     * 登记冲突（同名环境）由注册表抛 `execution-environment-invalid`，不静默覆盖。
     */
    for (const environmentRegistration of options.executionEnvironmentRegistrations ?? []) {
      runtime.executionEnvironmentRegistry.register(environmentRegistration);
    }
    const facade = new AstarrayApplicationFacade(runtime, {
      ...(options.gitIntegration === undefined
        ? {}
        : { gitIntegration: options.gitIntegration }),
      modelCandidates: modelCandidatesForFacade,
      rawExchangeStore,
          toolDocumentationRegistry: options.toolDocumentationRegistry,
      statusPollIntervalMilliseconds: options.statusPollIntervalMilliseconds ?? 25,
      stateDirectory: options.stateDirectory,
      ...(options.projectWorkspaceRootsProvider === undefined
        ? {}
        : { projectWorkspaceRootsProvider: options.projectWorkspaceRootsProvider }),
      ...(options.workspaceRootPath === undefined
        ? {}
        : { configuredWorkspaceRootPath: options.workspaceRootPath }),
    ...(options.isDiagnosticClusteringEnabled === undefined
      ? {}
      : { isDiagnosticClusteringEnabled: options.isDiagnosticClusteringEnabled }),
      // 幂等账目跨进程持久化（R4）：重启后同键同参复用，不重复执行。
      // 损坏时**默认 fail-closed**（见下），不得把"读不全"静默换成"全新开始"。
      idempotencyLedgerEntries: await resolveIdempotencyLedgerEntriesForCreate({
        stateDirectory: options.stateDirectory,
    ...(options.isDiagnosticClusteringEnabled === undefined
      ? {}
      : { isDiagnosticClusteringEnabled: options.isDiagnosticClusteringEnabled }),
        allowCorruptedIdempotencyLedger: options.allowCorruptedIdempotencyLedger === true,
      }),
      /**
       * PROJECT-01-03（2026-10-30）：跨项目资源 I/O。
       *
       * 此前只有 CLI 的**裸 `fs`** 端口，SDK/GUI 路径恒为 `null`
       * ⇒ 跨项目导入只能走 fail-closed 的 `cross-project-resource-io-unavailable`。
       * 现改为**默认装配受控端口**：每次读写/建目录/存在性检查都先过
       * `WorkspaceBoundary`（越界拒绝）与 `ProtectedStoragePolicy`（保管库/审计拒绝，
       * 词法 + realpath 双重比对）。调用方仍可显式注入自有端口覆盖。
       */
      crossProjectResourceIo:
        options.crossProjectResourceIo ??
        new ControlledCrossProjectResourceIo({
          workspaceBoundary: new WorkspaceBoundary(
            options.workspaceRootPath ?? process.cwd(),
          ),
          protectedStoragePolicy: new ProtectedStoragePolicy({
            stateDirectoryPath: options.stateDirectory,
          }),
          /**
           * PROJECT-01（2026-11-09）：**把授权范围里的真实路径并入允许根**。
           *
           * 受控端口此前只认单一工作区根，而跨项目借阅的真实布局常是
           * "两个项目根互为兄弟目录" ⇒ 合法授权也被判 `path-escape-attempt`（实测复现）。
           * 这里从**已生效的授权记录**里取 `resourceScope.realPaths` 作为额外允许根：
           * 只放行认证用户明确授权过的对象，模型无法扩大该集合。
           */
          additionalAllowedRootsProvider: async () => {
            const store = new CrossProjectAuthorizationStore({
              baseDirectory: options.stateDirectory,
            });
            const authorizations = await store.listAuthorizations();
            const allowedRoots = new Set<string>();
            for (const authorization of authorizations) {
              /** 只采信**生效中**的授权：已撤销的不再提供允许根。 */
              if (authorization.state !== "active") continue;
              for (const realPath of authorization.resourceScope.realPaths) {
                if (typeof realPath === "string" && realPath.trim() !== "") {
                  allowedRoots.add(realPath);
                }
              }
            }
            return [...allowedRoots];
          },
        }),
      /**
       * PROJECT-01-03（2026-10-31）：**人工改动守卫默认装配**。
       *
       * 此前未提供 ⇒ 目标已存在时恒 `target-stale-rejected`（安全默认，
       * 但等于**"能读不能导"**）。现默认装配逐字节比较的守卫：
       * 目标与预期副本一致 ⇒ 允许（幂等重放）；被人工改过 ⇒ 拒绝覆盖；
       * **不确定**（读失败/非普通文件）⇒ 判为有人工改动（fail-closed）。
       * 调用方仍可显式注入覆盖。
       */
      crossProjectHumanEditGuard:
        options.crossProjectHumanEditGuard ?? createCrossProjectHumanEditGuard(),
      installationInquiryRegistry,
      permissionAskDefaultLifetimeSeconds: options.permissionAskDefaultLifetimeSeconds ?? null,
      ...(options.longRunReportThresholdMs === undefined
        ? {}
        : { longRunReportThresholdMs: options.longRunReportThresholdMs }),
    });
    facade.startLongRunReportMonitor();
    monitoringDeliveryFacade = facade;
    completionSummaryDeliveryFacade = facade;
    agentMessageDeliveryFacade = facade;
    /**
     * 13.8 方案2（2026-12-22）：门面桥已绑定 ⇒ 启动补扫一次。
     * 重启窗口期已到齐终态但未汇总的父回合，补一次汇总唤醒；失败不阻断启动。
     */
    void runtime.controller.resumeCompletionSummaryGaps().catch(() => {});
    return facade;
  }

  /**
   * 2026-12-02（WINDOW-RECOVERY-02）：启动恢复上一个进程遗留的指令。
   *
   * 不是简单标失败：对每条遗留指令，先尝试续接原 mission；不可续接时，
   * 用**原始 prompt + 最近截断回复 + 已发起工具调用**拼出恢复 prompt，重新提交任务。
   * 终态 mission 不重放。按项目计数由指令窗口准入自然保证。
   */
  async recoverInterruptedInstructions(input: {
    readonly sessionId: string;
    /** 每个项目最多恢复多少条（缺省交给指令窗口容量控制）。 */
    readonly maximumPerProject?: number;
  }): Promise<{
    readonly resumed: string[];
    readonly restarted: string[];
    readonly closed: string[];
    readonly failed: Array<{ readonly instructionIdentifier: string; readonly reason: string }>;
  }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    const report = {
      resumed: [] as string[],
      restarted: [] as string[],
      closed: [] as string[],
      failed: [] as Array<{ instructionIdentifier: string; reason: string }>,
    };
    if (this.stateDirectory === null) return report;
    const store = await this.getInstructionWindowStore();
    const takeover = await store.reconcileAfterRestart();
    const perProjectCount = new Map<string, number>();
    const limit = input.maximumPerProject ?? Number.POSITIVE_INFINITY;
    for (const record of takeover.records) {
      const projectKey = record.projectIdentifier ?? "";
      const used = perProjectCount.get(projectKey) ?? 0;
      if (used >= limit) {
        report.failed.push({
          instructionIdentifier: record.instructionIdentifier,
          reason: "超过该项目本次恢复上限",
        });
        continue;
      }
      try {
        if (record.missionIdentifier) {
          const status = await this.runtime.controller
            .queryMissionStatus(record.missionIdentifier)
            .catch(() => null);
          const missionStatus = String(status?.summary?.status ?? "");
          if (missionStatus === "done" || missionStatus === "cancelled" || missionStatus === "failed") {
            report.closed.push(record.instructionIdentifier);
            continue;
          }
          try {
            await this.runtime.controller.resumeMission(record.missionIdentifier);
            report.resumed.push(record.instructionIdentifier);
            perProjectCount.set(projectKey, used + 1);
            continue;
          } catch {
            // 不可直接续接：带上下文重新派发。
          }
        }
        const prompt = await this.buildInstructionRecoveryPrompt(record);
        await this.submitTask({
          sessionId: input.sessionId,
          taskIdentifier: "gui-recovery-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
          prompt,
          ...(record.projectIdentifier === null
            ? {}
            : { projectIdentifier: record.projectIdentifier }),
          idempotencyKey: "window-recovery:" + record.instructionIdentifier,
        });
        report.restarted.push(record.instructionIdentifier);
        perProjectCount.set(projectKey, used + 1);
      } catch (error) {
        report.failed.push({
          instructionIdentifier: record.instructionIdentifier,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return report;
  }

  /** 恢复 prompt 使用的历史文本：只取常见可读字段，解析失败则原样返回。 */
  private runHistoryPayloadText(payloadJson: string): string {
    try {
      const payload = JSON.parse(payloadJson) as Record<string, unknown>;
      for (const key of ["text", "outputText", "failureReason", "summary", "detail"]) {
        const value = payload[key];
        if (typeof value === "string" && value !== "") return value;
      }
      return payloadJson;
    } catch {
      return payloadJson;
    }
  }

  /**
   * 2026-12-02（WINDOW-RECOVERY-02 S4）：用户对 stuck/排队指令做出裁决。
   * - continue：能续接则续接原 mission；不能则取消旧 mission，带上下文重新派发。
   * - cancel：取消旧 mission 并把该指令置为 cancelled，释放项目槽位。
   */
  async resolveInstruction(input: {
    readonly sessionId: string;
    readonly instructionIdentifier: string;
    readonly action: "continue" | "cancel";
  }): Promise<{ readonly status: "resumed" | "restarted" | "cancelled"; readonly detail: string }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    const store = await this.getInstructionWindowStore();
    const record = await store.getInstruction(input.instructionIdentifier);
    if (record === null) {
      throw new PublicApplicationError("instruction-not-found", "指令不存在: " + input.instructionIdentifier);
    }
    if (["completed", "failed", "cancelled", "rejected", "handed-off"].includes(record.state)) {
      return { status: "cancelled", detail: "指令已是终态，无需处理。" };
    }
    if (input.action === "cancel") {
      if (record.missionIdentifier) {
        await this.runtime.controller
          .cancelMission(record.missionIdentifier)
          .catch(() => undefined);
      }
      await store.cancelInstruction(input.instructionIdentifier);
      return { status: "cancelled", detail: "已取消该指令并释放项目槽位。" };
    }
    if (record.missionIdentifier) {
      const status = await this.runtime.controller
        .queryMissionStatus(record.missionIdentifier)
        .catch(() => null);
      const missionStatus = String(status?.summary?.status ?? "");
      if (!["done", "cancelled", "failed"].includes(missionStatus)) {
        try {
          await this.runtime.controller.resumeMission(record.missionIdentifier);
          await store.markHeartbeat(input.instructionIdentifier);
          return { status: "resumed", detail: "已继续原 mission。" };
        } catch {
          // 不可续接：取消旧 mission 后带上下文重启。
        }
      }
      await this.runtime.controller
        .cancelMission(record.missionIdentifier)
        .catch(() => undefined);
    }
    const prompt = await this.buildInstructionRecoveryPrompt(record);
    await store.cancelInstruction(input.instructionIdentifier);
    await this.submitTask({
      sessionId: input.sessionId,
      taskIdentifier:
        "gui-recovery-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
      prompt,
      ...(record.projectIdentifier === null
        ? {}
        : { projectIdentifier: record.projectIdentifier }),
      idempotencyKey:
        "window-resolve:" + input.instructionIdentifier + ":" + Date.now().toString(36),
    });
    return { status: "restarted", detail: "已带上下文重新派发。" };
  }

  /** 把上次中断时的可见进度拼进恢复 prompt；没有进度就只带原始要求。 */
  private async buildInstructionRecoveryPrompt(record: {
    readonly instructionIdentifier: string;
    readonly instructionText: string;
    readonly missionIdentifier?: string | null;
  }): Promise<string> {
    const lines: string[] = [
      "[启动恢复] 请继续此前未完成的任务，不要从头重复已完成的步骤。",
      "",
      "原始要求：",
      record.instructionText,
    ];
    if (record.missionIdentifier) {
      const history = await new RunHistoryStore({ baseDirectory: this.stateDirectory! })
        .read(record.missionIdentifier)
        .catch(() => null);
      if (history?.kind === "valid") {
        const events = history.document.segments.flatMap((segment) => segment.events);
        const lastNote = [...events].reverse().find((event) => event.kind === "model-note");
        if (lastNote !== undefined) {
          const text = this.runHistoryPayloadText(lastNote.payloadJson).trim();
          if (text !== "") {
            lines.push("", "上次已产生的回复（可能被截断）：", text.slice(-4000));
          }
        }
        const toolEvents = events.filter(
          (event) => event.kind === "tool-call" || event.kind === "tool-failure",
        );
        if (toolEvents.length > 0) {
          lines.push("", "已发起的工具调用（按时间序，后面是结果）：");
          for (const event of toolEvents.slice(-8)) {
            const detail = this.runHistoryPayloadText(event.payloadJson).trim();
            lines.push("- " + event.kind + "：" + detail.slice(0, 800));
          }
        }
      }
    }
    lines.push(
      "",
      "要求：从中断处继续；已成功的工具不要重复执行；缺少授权或无法安全继续时明确说明，不要伪造结果。",
    );
    return lines.join(String.fromCharCode(10));
  }

  /** G1（第 245 轮）：Git 集成配置（null ⇒ 未启用）。 */
  private readonly gitIntegration: { repositoryPath: string; targetBranchName: string } | null;
  private readonly modelCandidates: Array<{
    providerId: string;
    modelIdentifier: string;
    configurationId?: string;
  }>;
  /** astarray-dev：本门面安装的原始请求/返回存储（null ⇒ 未安装）。 */
  private readonly rawExchangeStore: RawExchangeStore | null;
  /** 宿主提供的项目文件夹根解析端口（GUI 项目档案来源；缺省不猜 cwd）。 */
  private readonly projectWorkspaceRootsProvider: ((projectIdentifier: string) => Promise<ReadonlyArray<string>>) | null = null;
  /** 显式配置的默认工作区根（只取 options.workspaceRootPath 原值，不含 process.cwd() 回退）。 */
  private readonly configuredWorkspaceRootPath: string | null = null;

  constructor(


    private readonly runtime: ApplicationRuntime,
    options: {
      statusPollIntervalMilliseconds?: number;
      stateDirectory?: string;
      idempotencyLedgerEntries?: TaskIdempotencyLedgerEntry[];
      crossProjectResourceIo?: CrossProjectResourceIoPort | null;
      crossProjectHumanEditGuard?: CrossProjectTargetHumanEditGuardPort | null;
      /** GUI-02-02 专用流程：界面承载安装询问时的待决注册表（未开启则为 null）。 */
      installationInquiryRegistry?: InstallationInquiryRegistry | null;
      /** 权限询问默认有效期（秒）；null/缺省 = 无期限（GUI 设置可调）。 */
      permissionAskDefaultLifetimeSeconds?: number | null;
      /** G1（第 245 轮）：Git 集成配置。 */
      gitIntegration?: { repositoryPath: string; targetBranchName: string };
      modelCandidates?: Array<{
        providerId: string;
        modelIdentifier: string;
        configurationId?: string;
      }>;
      /** astarray-dev：本门面安装的原始请求/返回存储（null/缺省 ⇒ 未安装）；shutdown 时卸载并 flush。 */
      rawExchangeStore?: RawExchangeStore | null;
      /** 2026-12-15（P3）：长任务周期汇报阈值（毫秒；缺省 5 小时；<=0 关闭）。 */
      longRunReportThresholdMs?: number;
  /**
   * G4（2026-11-08 第 281 轮）：**工具公开用法登记**（缺省空 ⇒ 不注入任何说明）。
   *
   * 产品**默认不内置**任何登记内容：`examples`/`limitations` 无法从描述符推导，
   * 必须由使用方显式登记（禁止编造）。
   */
  toolDocumentationRegistry?: Record<string, ToolPublicDocumentationRegistryEntry>;
      projectWorkspaceRootsProvider?: (projectIdentifier: string) => Promise<ReadonlyArray<string>>;
      configuredWorkspaceRootPath?: string;
    } = {},
  ) {
    this.statusPollIntervalMilliseconds =
      options.statusPollIntervalMilliseconds ?? 25;
    this.longRunReportThresholdMs =
      options.longRunReportThresholdMs ?? 5 * 60 * 60 * 1000;
    this.stateDirectory = options.stateDirectory ?? null;
    this.modelCandidates = options.modelCandidates ?? [];
    this.rawExchangeStore = options.rawExchangeStore ?? null;
    this.projectWorkspaceRootsProvider = options.projectWorkspaceRootsProvider ?? null;
    this.configuredWorkspaceRootPath = options.configuredWorkspaceRootPath ?? null;
    this.gitIntegration = options.gitIntegration ?? null;
    this.crossProjectResourceIo = options.crossProjectResourceIo ?? null;
    /**
     * PROJECT-01-03（2026-10-31）：**这里曾经无条件 `?? null`**，
     * 把 `create()` 里装配好的默认守卫又抹回 `null` ⇒ 目标已存在时仍恒
     * `target-stale-rejected`（"能读不能导"）。实测证据：端到端用例打印出
     * `detail="目标已存在且未装配人工改动守卫…"`。
     * 现改为与 `create()` 一致的默认（调用方显式传 `null` 时仍尊重其选择）。
     */
    this.crossProjectHumanEditGuard =
      options.crossProjectHumanEditGuard === undefined
        ? createCrossProjectHumanEditGuard()
        : options.crossProjectHumanEditGuard;
    this.installationInquiryRegistry = options.installationInquiryRegistry ?? null;
    this.permissionAskDefaultLifetimeSeconds =
      options.permissionAskDefaultLifetimeSeconds ?? null;
    this.idempotencyLedgerFilePath =
      this.stateDirectory === null
        ? null
        : path.join(this.stateDirectory, "task-idempotency-ledger.json");
    for (const entry of options.idempotencyLedgerEntries ?? []) {
      this.missionTaskRegistry.recordIdempotencyEntryByLedgerKey(
        entry.sessionIdentifier + "|" + entry.idempotencyKey,
        entry,
      );
    }
  }

  /** 幂等账目是否已持久化（无状态目录时为 false，调用方须按未持久化处理）。 */
  private async persistTaskIdempotencyLedger(): Promise<void> {
    const filePath = this.idempotencyLedgerFilePath;
    if (filePath === null) {
      return;
    }
    const { writeAtomicJson } = await import("./infra/atomic-json.js");
    await writeAtomicJson(filePath, {
      schemaVersion: 1,
      entries: this.missionTaskRegistry.listIdempotencyEntries(),
    });
  }

  /**
   * 规范化**任务内容**哈希（同键异参据此拒绝）。
   *
   * 只纳入任务内容（prompt）：`taskIdentifier` 是本地受理标识，不同标识但同内容
   * 属同一逻辑请求；改内容则是不同参数 → 拒绝（RELIABILITY-01-02 · R4）。
   */
  private computeTaskSubmissionInputHash(input: {
    prompt: string;
    projectIdentifier?: string;
    workspaceRootPath?: string;
    targetAgentInstanceIdentifier?: string;
  }): string {
    /** MISSION-WRITE-01 切片 1：哈希实现迁到 mission-task-registry（逐字兼容）。 */
    return computeTaskSubmissionInputHash(input);
  }

  /**
   * T04/T07：公开诊断面（只读、无秘密）。
   * 供产品入口与测试确认反馈传输是否为独立进程、以及是否强制完成控制事件。
   */
  getRuntimeDiagnostics(): {
    runtimeKind: "mock" | "provider";
    isFeedbackProcessIndependent: boolean;
    requiresCompletionControlEvent: boolean;
    hasBackupDeletionControlPort: boolean;
    hasInstallationUserPort: boolean;
    authenticatedUserSource: "explicit" | "host" | "absent";
    authenticatedUserId: string | null;
    mainAgentInstanceId: string;
  } {
    return {
      runtimeKind: this.runtime.runtimeKind,
      isFeedbackProcessIndependent: this.runtime.isFeedbackProcessIndependent,
      requiresCompletionControlEvent: this.runtime.requiresCompletionControlEvent,
      hasBackupDeletionControlPort: this.runtime.hasBackupDeletionControlPort,
      hasInstallationUserPort: this.runtime.hasInstallationUserPort,
      authenticatedUserSource: this.runtime.authenticatedUserSource,
      authenticatedUserId: this.runtime.authenticatedUserId,
      mainAgentInstanceId: this.runtime.mainAgentInstanceId,
    };
  }

  // ─── TOOL-GROUP-01：skill 目录与按 agent 启用（GUI 技能菜单只走这里） ───

  /** TOOL-GROUP-01：登记在案的 skill 目录（未装配 ⇒ 空数组）。 */
  async listSkillCatalog(): Promise<
    ReadonlyArray<{
      readonly skillIdentifier: string;
      readonly temporaryToolCount: number;
      readonly hasPromptTrack: boolean;
    }>
  > {
    this.assertOpen();
    return this.runtime.controller.listSkillCatalog();
  }

  /** TOOL-GROUP-01：某 agent 当前启用的 skill 标识集合。 */
  async listAgentEnabledSkills(input: {
    agentInstanceIdentifier: string;
  }): Promise<ReadonlyArray<string>> {
    this.assertOpen();
    return await this.runtime.controller.listAgentEnabledSkills(input.agentInstanceIdentifier);
  }

  /**
   * TOOL-GROUP-01：设置某 agent 启用的 skill 集合。
   * 影响**之后**构造的执行面/提示词面；未知 skill 或多 skill 复合冲突立即拒绝（fail-closed）。
   */
  async setAgentEnabledSkills(input: {
    agentInstanceIdentifier: string;
    enabledSkillIdentifiers: readonly string[];
  }): Promise<void> {
    this.assertOpen();
    await this.runtime.controller.setAgentEnabledSkills(
      input.agentInstanceIdentifier,
      input.enabledSkillIdentifiers,
    );
  }

  // ─── WEB-SEARCH-01：网络搜索设置（GUI 设置页只走这里；API Key 不经由本通道） ───

  private webSearchSettingsStore(): WebSearchSettingsStore {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "state-directory-missing",
        "缺少状态目录，无法读写网络搜索设置。",
      );
    }
    return new WebSearchSettingsStore({ baseDirectory: this.stateDirectory });
  }

  /** 读取网络搜索设置（hasApiKey 只是布尔事实，秘密永不离开凭据库）。 */
  async getWebSearchSettings(): Promise<WebSearchSettingsDocument> {
    this.assertOpen();
    return await this.webSearchSettingsStore().read();
  }

  /**
   * 更新网络搜索设置（乐观并发）。
   * 保存后立刻热切换 webSearch 的模型可见性（custom⇔可见），免重启；
   * 厂商原生注入参数在下次模型运行时生效（运行时按次构造）。
   */
  async updateWebSearchSettings(input: {
    expectedRevision: number;
    mode?: "off" | "vendor" | "custom";
    vendor?: { maximumSearchUses?: number };
    custom?: {
      providerTemplate?: "tavily" | "bing" | "serpapi" | "generic";
      endpointUrl?: string;
      httpMethod?: "GET" | "POST";
      queryParameterName?: string;
      hasApiKey?: boolean;
    };
    defaults?: { maximumResultCount?: number; timeoutSeconds?: number };
  }): Promise<WebSearchSettingsDocument> {
    this.assertOpen();
    const updated = await this.webSearchSettingsStore().update(input);
    this.runtime.setWebSearchToolModelVisibility(updated.mode === "custom");
    return updated;
  }

  /** 读取项目级设置（缺省 planningLayer=main；文件不存在即默认，不视为错误）。 */
  async getProjectSettings(input: {
    readonly projectIdentifier: string;
  }): Promise<{ readonly planningLayer: PlanningLayer; readonly revision: number }> {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "state-directory-missing",
        "缺少状态目录，无法读取项目设置。",
      );
    }
    const snapshot = await new ProjectSettingsStore({
      stateDirectory: this.stateDirectory,
      projectIdentifier: input.projectIdentifier,
    }).read();
    return { planningLayer: snapshot.planningLayer, revision: snapshot.revision };
  }

  /** 更新分工策略开关（乐观并发）：main=主 Agent 规划（默认）；secondary=规划下沉「规划者」次级。 */
  async setProjectPlanningLayer(input: {
    readonly projectIdentifier: string;
    readonly planningLayer: PlanningLayer;
    readonly expectedRevision: number;
  }): Promise<{ readonly revision: number }> {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "state-directory-missing",
        "缺少状态目录，无法写入项目设置。",
      );
    }
    return await new ProjectSettingsStore({
      stateDirectory: this.stateDirectory,
      projectIdentifier: input.projectIdentifier,
    }).setPlanningLayer({
      planningLayer: input.planningLayer,
      expectedRevision: input.expectedRevision,
    });
  }

  /** 检查点 B：需要人工授权/归属的公共操作必须先取得可信身份，否则立即拒绝（不等待）。 */
  private requireAuthenticatedUserId(): string {
    const identifier = this.runtime.authenticatedUserId;
    if (identifier === null) {
      throw new PublicApplicationError(
        "authenticated-user-required",
        "缺少可信认证身份，拒绝需要人工授权的操作",
      );
    }
    return identifier;
  }

  private readonly stateDirectory: string | null;
  private recoveryCenterController: RecoveryCenterController | null = null;

  private readonly sessionStates = new Map<string, PublicSessionState>();
  /** 正在入列唤醒 mission 的收件箱 messageIdentifier（进程内并发去重，防同一消息双建）。 */
  private readonly agentInboxWakeInFlightMessageIds = new Set<string>();
  /** MISSION-WRITE-01 切片 5：任务记录统一由注册表持有（存储从门面迁出）。 */
  private readonly missionTaskRegistry = new MissionTaskRegistry<TaskRecord>();
  /**
   * SMART-01：等待槽位的任务（**FIFO**）。
   *
   * 顺序必须稳定：释放一个槽位只补**一条**，按入队顺序取，不允许插队。
   */
  private readonly queuedTaskIdentifiers: string[] = [];
  /**
   * 进行中的主 Agent 异步回合注册表。
   * 键 = 会话标识（缺省回落到项目/全局）。
   *
   * G4（2026-12-19，UTLA §6.1，用户确认版插话语义）：同键新消息到达时
   * **不再抢占**，而是排入 `interjectionQueue`——回合进行中的话语在
   * 「模型调用前安全点」补进上下文末尾续跑本回合；回合收尾时队列仍非空
   * ⇒ 另起后续回合处理（队列不空不清注册槽，防丢消息）。
   * R1-b 抢占语义只保留在同步路径（waitForReply≠false，调用方阻塞无法插话）。
   */
  private readonly mainAgentTurnsByConversation = new Map<
    string,
    {
      readonly abortController: AbortController;
      readonly missionIdentifier: string;
      readonly interjectionQueue: InterjectionQueue;
    }
  >();
  /** 串行化"补位"，保证同一时刻只放出**一条**。 */
  private isDispatchingQueuedTask = false;
  /** 幂等账目（内存镜像；键 = `sessionId|idempotencyKey`）。 */

  private readonly idempotencyLedgerFilePath: string | null;
  private readonly inFlightPolls = new Set<Promise<void>>();
  private readonly listeners = new Set<(event: PublicAstarrayEvent) => void>();
  private readonly statusPollIntervalMilliseconds: number;
  /** 2026-12-15（P3）：长任务周期汇报阈值（毫秒；<=0 关闭）。 */
  private readonly longRunReportThresholdMs: number;
  /** 2026-12-15（P3）：长任务周期汇报定时器（unref；shutdown 清除）。 */
  private longRunReportTimer: ReturnType<typeof setInterval> | null = null;
  private isClosedFlag = false;

  get isClosed(): boolean {
    return this.isClosedFlag;
  }

  /** 创建会话（冻结状态迁移：idle → closed）。 */
  /**
   * COMM-01-02（2026-12-09）：**待用户处理项**的读取与处置（UI 徽标/抽屉用）。
   *
   * 只读存储 + 只允许"标记已处理"一种写操作；未装配状态目录时显式失败（不伪造空列表）。
   */
  async listPendingUserPendingItems(): Promise<ReadonlyArray<UserPendingItem>> {
    if (this.stateDirectory === null) {
      throw new Error("状态目录未装配：无法读取待用户处理项。");
    }
    const store = new UserPendingItemsStore({ stateDirectory: this.stateDirectory });
    return await store.listPending();
  }

  /** 已处理历史（只读；UI "处理历史"面板用）。 */
  async listUserPendingItemHistory(): Promise<ReadonlyArray<UserPendingItem>> {
    if (this.stateDirectory === null) {
      throw new Error("状态目录未装配：无法读取待用户处理项历史。");
    }
    const store = new UserPendingItemsStore({ stateDirectory: this.stateDirectory });
    const all = await store.listAll();
    return all.filter((item) => item.resolvedAtIso !== null);
  }

  /** 标记已处理：**必须带备注**（空备注/未知条目 ⇒ 明确失败）。 */
  async resolveUserPendingItem(input: {
    itemIdentifier: string;
    resolutionNote: string;
    resolvedAtIso?: string;
  }): Promise<{ updated: boolean }> {
    if (this.stateDirectory === null) {
      throw new Error("状态目录未装配：无法处置待用户处理项。");
    }
    if (typeof input.resolutionNote !== "string" || input.resolutionNote.trim() === "") {
      throw new Error("标记已处理必须填写备注。");
    }
    const store = new UserPendingItemsStore({ stateDirectory: this.stateDirectory });
    return await store.markResolved({
      itemIdentifier: input.itemIdentifier,
      resolvedAtIso: input.resolvedAtIso ?? new Date().toISOString(),
      resolutionNote: input.resolutionNote.trim(),
    });
  }

  /**
   * SENSITIVE-VIEW-01（2026-12-09）：用户**聚焦**占位符时申请一次性揭示凭证。
   *
   * 模型侧永远拿不到原文；只有持有该凭证的本地调用方能在有效期内取一次原文。
   */
  issueSensitiveFocusToken(input: { placeholder: string }): {
    focusToken: string;
    expiresAtIso: string;
  } {
    const vault = this.runtime.sensitivePlaceholderVault ?? null;
    if (vault === null) {
      throw new Error("敏感信息打码保险库未装配：无法签发聚焦凭证。");
    }
    return vault.issueFocusToken(input);
  }

  /**
   * SENSITIVE-VIEW-01：用聚焦凭证取原文（一次性、短时）。
   * 失败 ⇒ `isRevealed: false` + 原因；UI 必须立即回退到占位符显示。
   */
  revealSensitiveText(input: { focusToken: string; placeholder: string }):
    | { isRevealed: true; secretText: string }
    | { isRevealed: false; reason: string } {
    const vault = this.runtime.sensitivePlaceholderVault ?? null;
    if (vault === null) {
      throw new Error("敏感信息打码保险库未装配：无法揭示。");
    }
    const result = vault.revealWithFocusToken(input);
    return result.isRevealed
      ? { isRevealed: true, secretText: result.secretText }
      : { isRevealed: false, reason: result.reason };
  }

  createSession(input: { sessionId: string; mode: AgentMode }): PublicSessionState {
    this.assertOpen();
    if (this.sessionStates.has(input.sessionId)) {
      throw new PublicApplicationError(
        "session-already-exists",
        "会话已存在: " + input.sessionId,
      );
    }
    if (input.mode !== this.runtime.controller.getCurrentMode()) {
      throw new PublicApplicationError(
        "mode-mismatch",
        "会话模式与应用模式不一致: " + input.mode,
      );
    }
    const state: PublicSessionState = {
      sessionId: input.sessionId,
      mode: input.mode,
      status: "idle",
    };
    this.sessionStates.set(input.sessionId, state);
    this.emit({
      eventType: "session-status",
      sessionId: input.sessionId,
      status: "idle",
      revision: this.nextSessionEventRevision(input.sessionId),
      idempotencyId: this.nextEventIdempotencyId(),
    });
    return { ...state };
  }

  /** 打开既有会话；不存在或应用已关闭时抛出公开错误。 */
  openSession(sessionId: string): PublicSessionState {
    this.assertOpen();
    const state = this.sessionStates.get(sessionId);
    if (state === undefined) {
      throw new PublicApplicationError("session-not-found", "会话不存在: " + sessionId);
    }
    return { ...state };
  }

  listSessions(): PublicSessionState[] {
    return [...this.sessionStates.values()].map((state) => ({ ...state }));
  }

  /** 公共应用服务端口：CLI/TUI 通过本 facade 访问应用能力（不接触内部装配）。 */
  getActiveMissionIds(): string[] {
    return this.runtime.controller.getActiveMissionIds();
  }

  async queryMissionStatus(missionId: string) {
    return await this.createMissionFacet().queryMissionStatus(missionId);
  }

  getMetricsSnapshot() {
    return this.runtime.controller.getMetricsSnapshot();
  }

  /**
   * CLUSTER-01 §5：**受控门面方法**——聚类能力只能从这里进，不额外开一条旁路。
   * 关闭时返回 `disabled`（不会静默构建）。
   */
  async buildDiagnosticClusterSnapshot(input: {
    readonly projectIdentifier: string;
    readonly generatedAtIso: string;
    readonly resolveProjectIdentifier: (event: DiagnosticEvent) => string | null;
  }) {
    return await this.runtime.diagnosticClusterService.buildSnapshot(input);
  }

  async getDiagnosticClusteringStatus(projectIdentifier: string) {
    return await this.runtime.diagnosticClusterService.readLatest(projectIdentifier);
  }

  async findRelatedDiagnosticCases(input: {
    readonly projectIdentifier: string;
    readonly event: DiagnosticClusterInput;
    readonly limit?: number;
    readonly minimumSimilarity?: number;
  }) {
    return await this.runtime.diagnosticClusterService.findRelated(input);
  }

  async handleUserMessage(message: string): Promise<string> {
    return this.runtime.controller.handleUserMessage(message);
  }

  async cancelMission(missionId: string): Promise<void> {
    return this.runtime.controller.cancelMission(missionId);
  }

  sendSchedulerInstruction(missionId: string, instructionText: string): void {
    this.runtime.controller.sendSchedulerInstruction(missionId, instructionText);
  }

  async grantSessionAuthorization(
    toolName: string,
    argumentsJson: string,
    nowUnixSeconds: number,
  ): Promise<void> {
    return this.runtime.controller.grantSessionAuthorization(
      toolName,
      argumentsJson,
      nowUnixSeconds,
    );
  }

  /**
   * 用户 `allow-once` 后重新登记作用域一次性授权（修复 2026-10-01）：
   * 被权限询问拦下的那次尝试会消耗该操作指纹的授权，重跑需要重新登记一次，
   * 否则重跑命中 `auth-scope-replay-rejected`（内层工具不执行）。
   * 重放保护不变（同一指纹第二次重放仍被拒）。
   */
  async grantScopeAuthorizationForToolCall(input: {
    toolName: string;
    argumentsJson: string;
  }): Promise<{ receiptIdentifier: string; operationFingerprint: string } | null> {
    return this.runtime.controller.grantScopeAuthorizationForToolCall(input);
  }

  transitionMode(mode: AgentMode): void {
    this.runtime.controller.transitionMode(mode);
  }

  /**
   * G1（2026-11-08 第 245 轮）：**开始一次 Git 集成会话**（未启用 ⇒ 抛错）。
   *
   * 构造：分配器 + 验证器 + 报告存储 + 恢复点服务 + 协调器，全部落在 `stateDirectory` 下。
   * **不含**目标分支合并（Step 3 需另行授权，且须满足 `AGENTS.md` 的五道门禁）。
   */
  async startIntegrationSession(input: {
    missionId: string;
    integratingAgentInstanceId: string;
  }): Promise<GitIntegrationReport> {
    const gitIntegration = this.gitIntegration;
    const stateDirectory = this.stateDirectory;
    if (gitIntegration === null || stateDirectory === null) {
      throw new PublicApplicationError(
        "git-integration-disabled",
        "未启用 Git 集成：创建应用时需传 gitIntegration 且提供 stateDirectory",
      );
    }
    const coordinator = new GitIntegrationCoordinator({
      worktreeAllocator: new GitWorktreeAllocator({ baseDirectory: stateDirectory }),
      verifier: new GitContributionVerifier(),
      reportStore: new GitIntegrationReportStore({ baseDirectory: stateDirectory }),
      recoveryPointService: new GitRecoveryPointService({ baseDirectory: stateDirectory }),
    });
    return coordinator.startIntegrationSession({
      missionId: input.missionId,
      integratingAgentInstanceId: input.integratingAgentInstanceId,
      repositoryPath: gitIntegration.repositoryPath,
      targetBranchName: gitIntegration.targetBranchName,
    });
  }

  /** B6R-04b：创建自定义权限组（认证设置控制面；非 Agent 工具）。 */
  async createPermissionProfile(input: {
    readonly displayName: string;
    readonly source:
      | { readonly kind: "blank" }
      | { readonly kind: "builtin"; readonly profileId: "ponder" | "assist" | "devolve" }
      | { readonly kind: "custom"; readonly permissionProfileId: string };
  }): Promise<{ permissionProfileId: string; displayName: string; revision: number }> {
    this.assertOpen();
    return this.runtime.controller.createPermissionProfile(input);
  }

  /** B6R-04b：重置自定义权限组到指定来源。 */
  async resetPermissionProfile(input: {
    readonly permissionProfileId: string;
    readonly source:
      | { readonly kind: "blank" }
      | { readonly kind: "builtin"; readonly profileId: "ponder" | "assist" | "devolve" }
      | { readonly kind: "custom"; readonly permissionProfileId: string };
    readonly expectedRevision: number;
  }): Promise<{ permissionProfileId: string; revision: number }> {
    this.assertOpen();
    return this.runtime.controller.resetPermissionProfile(input);
  }

  /** B6R-04b：删除自定义权限组（内置/当前使用组由控制器拒绝）。 */
  async deletePermissionProfile(input: {
    readonly permissionProfileId: string;
    readonly isCurrentlyActive: boolean;
  }): Promise<{ permissionProfileId: string; deleted: true }> {
    this.assertOpen();
    return this.runtime.controller.deletePermissionProfile(input);
  }
  /** 权限能力目录（GUI 权限明细用）。 */
  async listPermissionCapabilities(): Promise<
    Array<{
      capabilityId: string;
      displayName: string;
      description: string;
      devolveDefault: "allow" | "ask" | "deny";
      assistDefault: "allow" | "ask" | "deny";
      applicableResources: string[];
      riskSummary: string;
      toolMappings: string[];
      actionToolMappings: Array<{ toolName: string; actions: string[] }>;
    }>
  > {
    this.assertOpen();
    return this.runtime.controller.listPermissionCapabilities();
  }

  /** 读取权限组明细（内置组只读）。 */
  async readPermissionProfile(input:
    | { readonly kind: "builtin"; readonly profileId: "ponder" | "assist" | "devolve" }
    | { readonly kind: "custom"; readonly profileId: string }): Promise<{
    permissionProfileId: string;
    displayName: string;
    isBuiltin: boolean;
    revision: number;
    catalogVersion: number;
    capabilityDecisions: Record<string, "allow" | "ask" | "deny">;
    toolDecisions: Record<string, "allow" | "ask" | "deny">;
    fallbackDecision: "allow" | "ask" | "deny";
  }> {
    this.assertOpen();
    return this.runtime.controller.readPermissionProfile(input);
  }

  /** 自定义组逐项更新（内置组拒绝）。 */
  async updatePermissionCapabilityDecision(input: {
    readonly permissionProfileId: string;
    readonly capabilityId: string;
    readonly decision: "allow" | "ask" | "deny";
    readonly expectedRevision: number;
  }): Promise<{ permissionProfileId: string; revision: number }> {
    this.assertOpen();
    return this.runtime.controller.updatePermissionCapabilityDecision(input);
  }

  /** AUTH-UI-01：自定义组按工具的三态决定。 */
  async updatePermissionToolDecision(input: {
    readonly permissionProfileId: string;
    readonly toolName: string;
    readonly decision: "allow" | "ask" | "deny";
    readonly expectedRevision: number;
  }): Promise<{ permissionProfileId: string; revision: number }> {
    this.assertOpen();
    return this.runtime.controller.updatePermissionToolDecision(input);
  }

  /** 重命名自定义组。 */
  async renamePermissionProfile(input: {
    readonly permissionProfileId: string;
    readonly newDisplayName: string;
    readonly expectedRevision: number;
  }): Promise<{ permissionProfileId: string; displayName: string; revision: number }> {
    this.assertOpen();
    return this.runtime.controller.renamePermissionProfile(input);
  }

  /** 导出权限组可配置字段。 */
  async exportPermissionProfile(input:
    | { readonly kind: "builtin"; readonly profileId: "ponder" | "assist" | "devolve" }
    | { readonly kind: "custom"; readonly profileId: string }): Promise<{
    exportedDocument: Record<string, unknown>;
    exportedAtIso: string;
  }> {
    this.assertOpen();
    return this.runtime.controller.exportPermissionProfile(input);
  }

  /** 导入权限组（创建新自定义组）。 */
  async importPermissionProfile(input: {
    readonly exportedDocument: Record<string, unknown>;
  }): Promise<{ permissionProfileId: string; displayName: string; revision: number }> {
    this.assertOpen();
    return this.runtime.controller.importPermissionProfile(input);
  }
  /**
   * UI-ALIGN-01：只读查询 mission 的权威任务序列投影（节点/依赖/就绪/revision）。
   * 未建立映射时返回 null；不触发派发或改状态。
   */
  async queryMissionTaskSequence(missionIdentifier: string) {
    return await this.createMissionFacet().queryMissionTaskSequence(missionIdentifier);
  }
  /**
   * UI-ALIGN-01：运行中补充任务（登记进权威序列；不等同于改写正在执行的工具调用）。
   * 返回值如实区分 inserted / deferred / duplicate / 拒绝原因。
   */
  async requestRuntimeTaskInsertion(payload: unknown): Promise<{
    readonly outcome:
      | "insert-now"
      | "deferred-to-next-group"
      | "duplicate"
      | "stale-revision-rejected"
      | "invalid-anchor-rejected"
      | "idempotency-conflict"
      | "inserted"
      | "deferred-to-sequence";
    readonly reason: string;
    readonly taskSequenceIdentifier: string | null;
    readonly taskIdentifier: string | null;
  }> {
    this.assertOpen();
    return this.runtime.controller.requestRuntimeTaskInsertion(payload);
  }
  /**
   * RESUME-02（用户裁决版）：**按会话查询断点**。
   *
   * 断点由真实中断派生（不因刷新/重启丢失或重复）；终态保留用于留档。
   */
  async queryContinuationBreakpoints(
    conversationIdentifier: string,
  ): Promise<ContinuationBreakpointView[]> {
    this.assertOpen();
    return this.runtime.controller.queryContinuationBreakpoints(conversationIdentifier);
  }

  /**
   * RESUME-02：**显式续接**（用户点击断点卡的唯一入口）。
   *
   * 幂等键 + revision 校验 + 既有恢复门禁；`resumed` 只表示已派发，不代表任务完成。
   */
  async requestContinuation(input: {
    readonly breakpointIdentifier: string;
    readonly missionIdentifier: string;
    readonly expectedRevision: number;
    readonly requestIdentifier: string;
  }): Promise<ContinuationRequestResult> {
    this.assertOpen();
    return this.runtime.controller.requestContinuation(input);
  }
  /**
   * ALIGN-01-04（2026-11-08）：**用户直投**（认证用户显式路由到具体次级）。
   *
   * 认证身份由本地注入；`outcome` 如实区分 dispatched / returned-to-main-agent。
   */
  async dispatchDirectTask(input: {
    readonly targetSecondaryAgentInstanceId: string;
    readonly scopeDescription: string;
    readonly originalUserInstruction: string;
    readonly acceptanceCriteria: string;
    readonly anchor: {
      readonly predecessorTaskIds: readonly string[];
      readonly successorTaskIds: readonly string[];
    };
    /** 显式附件引用哈希（`sha256:<hex>`）；无真实附件时不得用占位值凑数。 */
    readonly attachedContextReferenceHashes: readonly string[];
    readonly expectedSequenceRevision: number;
    readonly forceDispatchConfirmationText?: string | null;
    readonly eligibilityCharacteristics?: {
      readonly requiresDesignDiscussion: boolean;
      readonly modifiesArchitectureOrPublicContract: boolean;
      readonly hasUnresolvedHighRiskRuling: boolean;
      readonly requiresCrossProjectCoordination: boolean;
    };
  }): Promise<{
    readonly outcome: "dispatched" | "returned-to-main-agent";
    readonly targetSequenceId: string | null;
    readonly reason: string | null;
  }> {
    this.assertOpen();
    return this.runtime.controller.dispatchDirectTask(input);
  }
  async getCurrentPermissionProfileReference() {
    return this.runtime.controller.getCurrentPermissionProfileReference();
  }

  async listPermissionProfiles(input: { page: number; pageSize: number }) {
    return this.runtime.controller.listPermissionProfiles(input);
  }

  async switchPermissionProfile(reference: PermissionProfileReference): Promise<void> {
    return this.runtime.controller.switchPermissionProfile(reference);
  }

  /** GUI-01-R-03：读取上下文预算配置与真实装配实际值（已迁入 context-facet）。 */
  async queryContextSettings(): Promise<PublicContextSettings> {
    return await this.createContextFacet().queryContextSettings();
  }

  /** GUI-01-R-03：以 CAS 写入预算策略（已迁入 context-facet；成功后发事件）。 */
  async updateContextBudget(input: {
    expectedRevision: number;
    configuredMaximumGlobalContextTokenCount: number;
  }): Promise<PublicContextSettings> {
    return await this.createContextFacet().updateContextBudget(input);
  }

  /** GUI-03 / 方案 A：当前可切换的模型候选（只含 provider/model，不含凭据）。 */
  async queryAgentModelCandidates(): Promise<
    Array<{ providerId: string; modelIdentifier: string; configurationId?: string }>
  > {
    this.assertOpen();
    return this.modelCandidates.map((candidate) => ({ ...candidate }));
  }
  /** GUI-03-05：安装/登记工具包版本（源内容由调用方提供；不联网）。 */
  async registerToolPackageVersion(registration: {
    toolPackageId: string;
    version: number;
    contentHash: string;
    sourceProjectIdentifier: string;
    declaredSideEffects: string[];
    declaredDependencies: string[];
    permissionRequirements: string[];
  }): Promise<void> {
    this.assertOpen();
    await this.runtime.toolPackageLifecycleService.install(registration);
  }

  /** GUI-03-05：项目锁定/启用/升级/回退/停用。 */
  async updateToolPackageLifecycle(input:
    | { action: "lock"; projectIdentifier: string; toolPackageId: string; version: number; contentHash: string }
    | { action: "enable"; projectIdentifier: string; toolPackageId: string; version: number }
    | { action: "disable"; projectIdentifier: string; toolPackageId: string }
    | {
        action: "upgrade";
        projectIdentifier: string;
        toolPackageId: string;
        targetVersion: number;
        targetContentHash: string;
        isReauthorized: boolean;
      }
    | { action: "rollback"; projectIdentifier: string; toolPackageId: string; targetVersion: number }
  ) {
    this.assertOpen();
    const service = this.runtime.toolPackageLifecycleService;
    switch (input.action) {
      case "lock":
        return service.lock(input);
      case "enable":
        return service.enable(input);
      case "disable":
        return service.disable(input);
      case "upgrade":
        return service.upgrade(input);
      case "rollback":
        return service.rollback(input);
    }
  }
  /**
   * AUDIT-REPAIR-01 检查点 04：**受权通信转交**（受认证控制面入口）。
   *
   * 必须带用户裁决引用；只创建限定句柄，不转移任务/记忆/工具权限。
   */
  async delegateAgentCommunication(input: {
    readonly authorizationSource: string;
    readonly userDecisionReference: string;
    readonly grantorSuperiorAgentInstanceId: string;
    readonly recipientPeerAgentInstanceId: string;
    readonly targetAgentInstanceId: string;
    readonly grantorRole: "main" | "secondary" | "tertiary";
    readonly recipientRole: "main" | "secondary" | "tertiary";
    readonly targetRole: "main" | "secondary" | "tertiary";
    readonly isTargetAlive: boolean;
    readonly missionId: string;
    readonly taskScope: string | null;
    readonly allowedMessageTypes: readonly DelegatedMessageType[];
    readonly isInstructionAllowed: boolean;
    readonly replyRoute: DelegatedAgentCommunicationGrant["replyRoute"];
    readonly isCopyToGrantorRequired: boolean;
    readonly expiresAtIso: string | null;
    readonly maxInFlightMessages: number;
  }): Promise<DelegatedAgentCommunicationGrant> {
    this.assertOpen();
    return this.runtime.controller.createCommunicationDelegationGrant(input);
  }

  /** 投递前复检（撤销/回收/父子变化/mission 结束/revision/到期/类型/在途量）。 */
  async assertDelegatedCommunicationDeliverable(input: {
    readonly communicationHandleIdentifier: string;
    readonly senderAgentInstanceId: string;
    readonly messageType: DelegatedMessageType;
    readonly missionId: string;
    readonly currentProfileRevision: number;
    readonly context: DelegationValidationContext;
    readonly currentInFlightMessages: number;
  }): Promise<void> {
    this.assertOpen();
    this.runtime.controller.assertCommunicationDelegationDeliverable(input);
  }

  /**
   * AUDIT-REPAIR-01 检查点 04：**工具说明回访**（宿主控制面入口）。
   *
   * 只返回已分配工具的公开说明或升级；不授予工具/权限/安装能力。
   */
  async requestToolHelp(input: {
    readonly request: unknown;
    readonly requesterAgentInstanceId: string;
    readonly defaultSuperiorAgentInstanceId: string;
    readonly missionId: string;
  }): Promise<ToolHelpResponseV1> {
    this.assertOpen();
    return this.runtime.controller.answerToolHelpRequest(input);
  }

  async queryStartupRecoveryState() {
    return await this.createOpsFacet().queryStartupRecoveryState();
  }

  async updateStartupRecoveryPolicy(input: unknown): Promise<StartupRecoveryPolicy> {
    this.assertOpen();
    return this.runtime.startupRecoveryPolicyStore.writePolicy(
      parseStartupRecoveryPolicy(input),
    );
  }

  async runStartupRecoveryNow(): Promise<{
    scan: StartupRecoveryReport;
    run: StartupRecoveryRunReport;
  }> {
    this.assertOpen();
    return this.runtime.runStartupRecovery();
  }
  async queryExperimentCatalog() {
    return await this.createOpsFacet().queryExperimentCatalog();
  }

  async updateExperimentSettings(input: {
    enabledExperimentIdentifiers: string[];
    expectedRevision: number;
  }) {
    this.assertOpen();
    return this.runtime.experimentSettingsStore.update(input);
  }
  async queryWorkWindowConfig(projectIdentifier?: string) {
    this.assertOpen();
    const document = await this.runtime.projectWorkWindowStore.read();
    return {
      revision: document.revision,
      rules: document.projects[projectIdentifier ?? "default"] ?? [],
    };
  }

  async updateWorkWindowConfig(input: {
    projectIdentifier?: string;
    rules: WorkWindowRule[];
    expectedRevision: number;
  }) {
    this.assertOpen();
    return this.runtime.projectWorkWindowStore.update(input);
  }
  /** GUI-03-05：预览本地 zip 工具包（不安装）。 */
  async previewToolPackageZip(zipPath: string) {
    this.assertOpen();
    return this.runtime.toolPackageZipInstaller.preview(zipPath);
  }

  /** GUI-03-05：安装本地 zip；安装不等于启用。 */
  async installToolPackageZip(input: { zipPath: string; isConfirmed: boolean }) {
    this.assertOpen();
    return this.runtime.toolPackageZipInstaller.install(input);
  }
  /** GUI-03-05：工具包生命周期只读快照（版本/锁/待切换）。 */
  async queryToolPackageLifecycle() {
    this.assertOpen();
    return this.runtime.toolPackageLifecycleService.list();
  }
  /** GUI-03-06：读取成果记录；可按项目/任务过滤（已迁入 ops-facet）。 */
  async queryArtifacts(input?: { projectIdentifier?: string; missionIdentifier?: string }) {
    return await this.createOpsFacet().queryArtifacts(input);
  }

  /** GUI-03-06：显式登记成果（工具成功路径应调用此入口）。 */
  async registerArtifact(input: {
    projectIdentifier: string;
    missionIdentifier: string;
    taskIdentifier: string;
    sourceAgentInstanceId?: string | null;
    artifactType: string;
    displayName: string;
    location: string;
    contentDigest?: string | null;
  }): Promise<ArtifactRecord> {
    this.assertOpen();
    return this.runtime.artifactRecordStore.register(input);
  }

  /** GUI-03-06：更新成果核验状态。 */
  async verifyArtifact(input: {
    artifactIdentifier: string;
    status: "unverified" | "verified" | "failed";
  }): Promise<ArtifactRecord> {
    this.assertOpen();
    return this.runtime.artifactRecordStore.verify(input);
  }
  /** GUI-03 / 方案 A：读取模型绑定（只读）。 */
  async queryAgentModelBindings(): Promise<ModelBindingDocument> {
    this.assertOpen();
    return this.runtime.agentModelBindingStore.read();
  }

  /** GUI-03 / 方案 A：设置某个作用域的模型绑定。 */
  async setAgentModelBinding(input: {
    scope: ModelBindingScope;
    scopeIdentifier: string;
    providerId: string;
    modelIdentifier: string;
    configurationId?: string;
    expectedRevision: number;
  }): Promise<ModelBindingDocument> {
    this.assertOpen();
    return this.runtime.agentModelBindingStore.setBinding({
      ...input,
      updatedByUserId: "authenticated-user",
    });
  }

  /** GUI-03 / 方案 A：清除某个作用域的绑定（恢复继承）。 */
  async clearAgentModelBinding(input: {
    scope: ModelBindingScope;
    scopeIdentifier: string;
    expectedRevision: number;
  }): Promise<ModelBindingDocument> {
    this.assertOpen();
    return this.runtime.agentModelBindingStore.clearBinding(input);
  }

  /** GUI-03 / 方案 A：解析有效模型绑定；null 表示继续使用当前 Provider 配置。 */
  async resolveAgentModelBinding(input: {
    projectIdentifier: string | null;
    sessionIdentifier: string | null;
    agentInstanceId: string | null;
  }): Promise<ResolvedModelBinding | null> {
    this.assertOpen();
    return this.runtime.agentModelBindingStore.resolve(input);
  }
  /** GUI-03-02：读取项目/会话覆盖（只读，不含继承合并）。 */
  async queryScopedSettings(): Promise<ScopedSettingsDocument> {
    this.assertOpen();
    return this.runtime.scopedSettingsStore.read();
  }

  /** GUI-03-02：CAS 写入项目/会话上下文覆盖。 */
  async updateScopedContextBudget(input: {
    scope: "project" | "session";
    identifier: string;
    expectedRevision: number;
    configuredMaximumGlobalContextTokenCount: number;
  }): Promise<ScopedSettingsDocument> {
    this.assertOpen();
    try {
      return await this.runtime.scopedSettingsStore.updateContext({
        ...input,
        updatedByUserId: "authenticated-user",
      });
    } catch (error) {
      if (error instanceof DomainError) {
        throw new PublicApplicationError(error.errorCode, error.message);
      }
      throw error;
    }
  }

  /**
   * GUI-03-02 / GUI-04-01：CAS 写入项目/会话权限覆盖。
   *
   * - 主体由服务端认证上下文注入（不再使用固定字符串）；
   * - **放宽**（目标 profile 比当前更宽）必须先经
   *   `previewScopedPermissionChange` + `confirmScopedPermissionChange`，
   *   直接写入会被拒绝（`permission-widening-confirmation-required`）；
   * - 收紧或恢复继承（`null`）可直接写入。
   */
  async updateScopedPermission(input: {
    scope: "project" | "session";
    identifier: string;
    expectedRevision: number;
    permissionProfileId: string | null;
  }): Promise<ScopedSettingsDocument> {
    this.assertOpen();
    const subject = this.runtime.getAuthenticatedUserId();
    if (subject === null) {
      throw new PublicApplicationError(
        "task-sequence-permission-denied",
        "作用域权限写入需要已认证主体。",
      );
    }
    if (
      input.permissionProfileId !== null &&
      (await this.runtime.isScopedPermissionChangeWidening({
        permissionProfileId: input.permissionProfileId,
        scope: input.scope,
        identifier: input.identifier,
      }))
    ) {
      throw new PublicApplicationError(
        "permission-widening-confirmation-required",
        "该变更为放宽权限：请先预览并由用户单独确认。",
      );
    }
    try {
      return await this.runtime.scopedSettingsStore.updatePermission({
        ...input,
        updatedByUserId: subject,
      });
    } catch (error) {
      if (error instanceof DomainError) {
        throw new PublicApplicationError(error.errorCode, error.message);
      }
      throw error;
    }
  }

  /** GUI-04-02：列出作用域配置的可恢复历史版本（只读；最新在前）。 */
  async listScopedSettingsRecoveryEntries(): Promise<
    Array<{
      recordedAtIso: string;
      reason: string;
      previousRevision: number;
    }>
  > {
    this.assertOpen();
    const entries = await this.runtime.scopedSettingsStore.listRecoveryEntries();
    return entries.map((entry) => ({
      recordedAtIso: entry.recordedAtIso,
      reason: entry.reason,
      previousRevision: entry.previous.revision,
    }));
  }

  /** GUI-04-02：把指定历史版本恢复为**新 revision**（需认证用户 + CAS）。 */
  async restoreScopedSettingsRecoveryEntry(input: {
    recordedAtIso: string;
    expectedRevision: number;
  }): Promise<ScopedSettingsDocument> {
    this.assertOpen();
    const subject = this.runtime.getAuthenticatedUserId();
    if (subject === null) {
      throw new PublicApplicationError(
        "task-sequence-permission-denied",
        "恢复作用域配置需要已认证主体。",
      );
    }
    try {
      return await this.runtime.scopedSettingsStore.restoreRecoveryEntry(input);
    } catch (error) {
      if (error instanceof DomainError) {
        throw new PublicApplicationError(error.errorCode, error.message);
      }
      throw error;
    }
  }

  /** GUI-04-01：生成权限变更预览（放宽/收紧都可用于差异展示）。 */
  async previewScopedPermissionChange(input: {
    scope: "project" | "session";
    identifier: string;
    permissionProfileId: string;
    expectedRevision: number;
  }): Promise<ScopedPermissionChangePreview> {
    this.assertOpen();
    try {
      return await this.runtime.previewScopedPermissionChange(input);
    } catch (error) {
      if (error instanceof DomainError) {
        throw new PublicApplicationError(error.errorCode, error.message);
      }
      throw error;
    }
  }

  /** GUI-04-01：确认预览（只对这一份变更有效；重复确认幂等）。 */
  async confirmScopedPermissionChange(input: {
    previewIdentifier: string;
    fingerprint: string;
    expectedRevision: number;
  }): Promise<ScopedSettingsDocument> {
    this.assertOpen();
    try {
      return await this.runtime.confirmScopedPermissionChange(input);
    } catch (error) {
      if (error instanceof DomainError) {
        throw new PublicApplicationError(error.errorCode, error.message);
      }
      throw error;
    }
  }
  /**
   * GUI-02-03（2026-11-08）：**历史列表与详情**（只读、分页按需）。
   *
   * 语义要点：
   * - **只读**：不恢复 mission、不调模型、不注入上下文；
   * - **分页按需**：只读当前页的 `summary.json`（不得全量读所有 mission）；
   * - **历史状态与运行状态分离**：磁盘 `status` 只是「当时」的记录；
   *   「现在是否真在跑」由**租约**判定 —— 租约**属于本进程实例**且活跃才算运行中，
   *   否则（含进程重启后）呈现为 `interrupted-needs-reconciliation`，**不会**显示成运行中。
   */
  /** GUI-03-06：任务成果记录（已迁入 ops-facet）。 */
  async queryMissionArtifacts(missionId: string) {
    return await this.createOpsFacet().queryMissionArtifacts(missionId);
  }

  /**
   * TOKTRACE-01：工具失败 → 下一次成功的 token 消耗与日志（只读）。
   *
   * 汇总该 mission 内每次「某工具失败 → 它下一次成功」窗口内消耗的 Provider token，
   * 并给出按时间排序的日志（失败/请求/成功），用于调试与优化。
   */
  async queryToolFailureTokenTraces(input: { missionIdentifier: string }) {
    return await this.createOpsFacet().queryToolFailureTokenTraces(input);
  }

  async queryMissionHistory(input?: {
    pageSize?: number;
    pageIndex?: number;
    afterMissionIdentifier?: string;
  }): Promise<MissionHistoryPage> {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "missing-state-directory",
        "未配置状态目录：无法读取 mission 历史（拒绝隐式读取当前目录）",
      );
    }
    const missionLeaseStore = this.runtime.missionLeaseStore;
    const currentProcessInstanceIdentifier = this.runtime.processInstanceId;
    return await queryMissionHistory({
      stateDirectory: this.stateDirectory,
      ...(input?.pageSize === undefined ? {} : { pageSize: input.pageSize }),
      ...(input?.pageIndex === undefined ? {} : { pageIndex: input.pageIndex }),
      ...(input?.afterMissionIdentifier === undefined
        ? {}
        : { afterMissionIdentifier: input.afterMissionIdentifier }),
      /**
       * 运行态来源：**租约**。只有「租约活跃**且**属于本进程实例」才算真的在跑 ——
       * 这一条同时满足卡内「重启前 `running` 不得显示为运行中」。
       */
      isMissionActivelyRunning: async (missionIdentifier: string) => {
        const leaseSummary = await missionLeaseStore.readLeaseSummary(
          missionIdentifier,
          currentProcessInstanceIdentifier,
        );
        return leaseSummary.isActive && leaseSummary.isOwnedByCurrentProcess;
      },
    });
  }

  /**
   * GUI-02-04（2026-11-08）：**恢复执行入口**（显式 + 先对账 + 重新鉴权）。
   *
   * ## 为什么要有这个门（而不是直接调核心 `resumeMission`）
   *
   * 卡内要求"恢复须**显式** + **先对账** + **重新鉴权**"。
   * 核心 `resumeMission()` 自带若干前置（损坏/终态/可信检查点/未决冲突），
   * 但"**显式**"（用户主动确认，而非点开即恢复）与"**重新鉴权**"必须在入口处强制。
   *
   * 本方法**先**取恢复概览判定三道门；任一未满足 ⇒ **不调用核心恢复**并返回拒绝事实：
   * - `recovery-not-explicitly-confirmed`：未显式确认；
   * - `recovery-reconciliation-required`：对账未完成；
   * - `recovery-reauthorization-required`：仍需重新鉴权（附 `requiredReauthorizationTypes`）。
   *
   * **只有三道门全过**才真正调用 `controller.resumeMission()`，
   * 并**把核心结果原样回报**（`resumed`／`blockedDecisionItems` 等一律不加工、不美化）。
   */
  async resumeRecoveredMission(input: {
    missionIdentifier: string;
    hasExplicitUserConfirmation: boolean;
  }): Promise<
    | { outcome: "resumed"; missionIdentifier: string;
        recoveredSafeNodes: string[];
        requiresHandoffIdentity: boolean;
        requiredReauthorizationTypes: string[] }
    | { outcome:
        | "recovery-not-explicitly-confirmed"
        | "recovery-reconciliation-required"
        | "recovery-reauthorization-required"
        | "recovery-blocked-by-core";
        missionIdentifier: string;
        detail: string;
        requiredReauthorizationTypes: string[];
        blockedDecisionItems: string[] }
  > {
    this.assertOpen();
    const missionIdentifier = input.missionIdentifier;
    /**
     * **第一道门必须在任何核心查找之前**（2026-11-08 反例②实测纠正）。
     *
     * 我最初把"显式确认"判在 mission 存在性检查**之后**，于是"未确认 + 未知 mission"
     * 会返回 `recovery-blocked-by-core` —— 那说明"显式"这道门**形同虚设**
     * （用户还没表态，系统就已经先替他去核心查了一圈）。
     * 现改为：**先判显式**，再谈其它。
     */
    if (input.hasExplicitUserConfirmation !== true) {
      return {
        outcome: "recovery-not-explicitly-confirmed",
        missionIdentifier,
        detail: "恢复必须由你显式确认（不提供「点开即恢复」）",
        requiredReauthorizationTypes: [],
        blockedDecisionItems: [],
      };
    }
    const controller = await this.createRecoveryCenterController();

    // 再取只读视图，作为**对账**这道门的依据（不触碰状态）。
    const overview = await controller.listMissions();
    const missionView = overview.missions.find(
      (mission) => mission.missionIdentifier === missionIdentifier,
    );
    if (missionView === undefined) {
      return {
        outcome: "recovery-blocked-by-core",
        missionIdentifier,
        detail: "恢复概览里没有该 mission（不得对未知 mission 执行恢复）",
        requiredReauthorizationTypes: [],
        blockedDecisionItems: ["mission-not-found-in-recovery-overview"],
      };
    }

    /**
     * 第二道门：**先对账**。
     *
     * `requiredReauthorizationTypes` **不在这里预判**：它由核心的分类结果给出
     * （`listMissions()` 不携带该信息）。照搬一个"先假装满足、再靠核心兜底"的写法
     * 会让这道门看起来存在、实际不生效 —— 那正是要避免的空断言。
     * 故此处**只**做可验证的两道门，第三道（重新鉴权）**由核心 `resumeMission` 强制**：
     * 核心只在 `hasBlockingItems` 与未决冲突均为空时才给 `resumed: true`，
     * 而一次性授权不随恢复延续会被计为阻塞项 ⇒ 未重新鉴权**不可能**得到 `resumed: true`。
     */
    if (missionView.reconciliationRequired === true) {
      return {
        outcome: "recovery-reconciliation-required",
        missionIdentifier,
        detail: "恢复前必须先完成对账（未知状态不得当成已恢复）",
        requiredReauthorizationTypes: [],
        blockedDecisionItems: [],
      };
    }

    // 前两道门已过 ⇒ 才调用核心；第三道门（重新鉴权）由核心强制。
    const resumeResult = await controller.resumeMission(missionIdentifier);
    if (resumeResult.resumed) {
      return {
        outcome: "resumed",
        missionIdentifier,
        recoveredSafeNodes: resumeResult.recoveredSafeNodes,
        requiresHandoffIdentity: resumeResult.requiresHandoffIdentity,
        requiredReauthorizationTypes: resumeResult.reauthorizationRequiredTypes,
      };
    }
    // 核心拒绝 ⇒ **原样回报**，不美化成"已恢复"。
    return {
      outcome: "recovery-blocked-by-core",
      missionIdentifier,
      detail:
        resumeResult.blockedDecisionItems.length > 0
          ? resumeResult.blockedDecisionItems
              .map((item) => item.item + ": " + item.reason)
              .join(" | ")
          : "核心恢复未成立（未给出具体理由 ⇒ 视为未知，不当作成功）",
      requiredReauthorizationTypes: resumeResult.reauthorizationRequiredTypes,
      blockedDecisionItems: resumeResult.blockedDecisionItems.map((item) => item.item),
    };
  }

  /** GUI-01-R-03：恢复中心只读概览（真实 RecoveryCenterController）。 */
  async queryRecoveryOverview(): Promise<PublicRecoveryOverview> {
    this.assertOpen();
    const controller = await this.createRecoveryCenterController();
    const { missions, requiresDecisionMissions } = await controller.listMissions();
    return {
      missions: missions.map((mission) =>
        toPublicRecoveryMissionView(mission),
      ),
      requiresDecisionMissions: [...requiresDecisionMissions],
    };
  }

  /**
   * GUI-01-R-03：单个 mission 的磁盘状态/损坏/检查点/租约视图。 */  async inspectRecoveryMission(
    missionIdentifier: string,
  ): Promise<PublicRecoveryMissionView | null> {
    this.assertOpen();
    const controller = await this.createRecoveryCenterController();
    const { view } = await controller.inspectMission(missionIdentifier);
    return view.exists ? toPublicRecoveryMissionView(view) : null;
  }

  /**
   * GUI-01-R-03b：列出本地存档中所有 Agent 的待追认项。
   * 按 owner（`agentInstanceId`）分组返回，不做跨 Agent 合并或推断。
   */
  /** 列出跨 Agent 的待追认任务（已迁入 verification-facet）。 */
  async listPendingVerifications(): Promise<PublicPendingVerification[]> {
    return await this.createVerificationFacet().listPendingVerifications();
  }

  /** 人工裁决核验任务（已迁入 verification-facet）。 */
  async recordVerificationDecision(input: {
    ownerAgentInstanceId: string;
    taskIdentifier: string;
    decision: "accepted" | "rejected";
    reason?: string;
  }): Promise<PublicVerificationDecisionResult> {
    return await this.createVerificationFacet().recordVerificationDecision(input);
  }

  // ─── AXIOMATIC-DESIGN P2：子门面只读入口（CLI/宿主按需依赖，避免整门面耦合） ───
  private permissionFacetInstance: PermissionFacet | null = null;
  private opsFacetInstance: OpsFacet | null = null;
  private goalFacetInstance: GoalFacet | null = null;
  private contextFacetInstance: ContextFacet | null = null;
  private missionFacetInstance: MissionFacet | null = null;
  private summaryFacetInstance: SummaryFacet | null = null;
  private guidanceFacetInstance: GuidanceFacet | null = null;
  private preservationFacetInstance: PreservationFacet | null = null;
  private accuracyFacetInstance: AccuracyFacet | null = null;
  private verificationFacetInstance: VerificationFacet | null = null;
  /** 主 Agent 交互子门面（2026-12-19，拆分自本类）。 */
  private mainAgentFacetInstance: MainAgentFacet | null = null;
  /** 协作请求子门面（2026-12-19，拆分自本类）。 */
  private collaborationFacetInstance: CollaborationFacet | null = null;
  /** 长任务汇报子门面（2026-12-19，拆分自本类）。 */
  private longRunReportFacetInstance: LongRunReportFacet | null = null;
  private settingsFacetInstance: SettingsFacet | null = null;
  private crossProjectFacetInstance: CrossProjectFacet | null = null;

  get permission(): PermissionFacet {
    return this.createPermissionFacet();
  }

  get ops(): OpsFacet {
    return this.createOpsFacet();
  }

  get goal(): GoalFacet {
    return this.createGoalFacet();
  }

  get context(): ContextFacet {
    return this.createContextFacet();
  }

  get mission(): MissionFacet {
    return this.createMissionFacet();
  }

  get summary(): SummaryFacet {
    return this.createSummaryFacet();
  }

  get guidance(): GuidanceFacet {
    return this.createGuidanceFacet();
  }

  get preservation(): PreservationFacet {
    return this.createPreservationFacet();
  }

  get accuracy(): AccuracyFacet {
    return this.createAccuracyFacet();
  }

  get verification(): VerificationFacet {
    return this.createVerificationFacet();
  }

  get settings(): SettingsFacet {
    return this.createSettingsFacet();
  }
  /** PROJECT-01：跨项目授权/回执只读视图（R18 迁出为子门面）。 */
  get crossProject(): CrossProjectFacet {
    return this.createCrossProjectFacet();
  }

  /**
   * AXIOMATIC-DESIGN P2：权限域子门面的**窄接口装配**（首次构造后缓存）。
   *
   * 只暴露 controller 的两个查询入口与参数授权设置存储；子门面不感知门面其余状态。
   */
  private createPermissionFacet(): PermissionFacet {
    if (this.permissionFacetInstance === null) {
      this.permissionFacetInstance = new PermissionFacet({
        permissionController: this.runtime.controller,
        assertOpen: () => this.assertOpen(),
        createParameterAuthorizationSettingsStore: () =>
          this.createParameterAuthorizationSettingsStore(),
        createSettingsWriteRejectedError: (message: string) =>
          new PublicApplicationError("settings-write-rejected", message),
      });
    }
    return this.permissionFacetInstance;
  }

  /** AXIOMATIC-DESIGN P2：运维只读子门面的窄接口装配（首次构造后缓存）。 */
  private createOpsFacet(): OpsFacet {
    if (this.opsFacetInstance === null) {
      this.opsFacetInstance = new OpsFacet({
        assertOpen: () => this.assertOpen(),
        readStartupRecoveryPolicy: async () =>
          await this.runtime.startupRecoveryPolicyStore.readPolicy(),
        readStartupRecoveryReport: async () => await this.runtime.readStartupRecoveryReport(),
        readExperimentSettings: async () => await this.runtime.experimentSettingsStore.read(),
        readArtifactRecords: async () => await this.runtime.artifactRecordStore.read(),
        queryMissionStatus: async (missionId: string) =>
          await this.runtime.controller.queryMissionStatus(missionId),
        readRunHistory: async (missionIdentifier: string) => {
          if (this.stateDirectory === null) {
            return { kind: "absent" as const, reason: "未配置状态目录：无法读取运行历史。" };
          }
          const store = this.getSharedRunHistoryStore();
          return await store.read(missionIdentifier);
        },
        readUsageLedgerEntries: async () => {
          if (this.stateDirectory === null) return [];
          const store = new UsageLedgerStore({ baseDirectory: this.stateDirectory });
          return await store.readAll();
        },
      });
    }
    return this.opsFacetInstance;
  }

  /** AXIOMATIC-DESIGN P2：目标域子门面的窄接口装配（首次构造后缓存）。 */
  private createGoalFacet(): GoalFacet {
    if (this.goalFacetInstance === null) {
      this.goalFacetInstance = new GoalFacet({
        assertOpen: () => this.assertOpen(),
        goalService: this.runtime,
      });
    }
    return this.goalFacetInstance;
  }

  /** AXIOMATIC-DESIGN P2：上下文预算子门面的窄接口装配（首次构造后缓存）。 */
  private createContextFacet(): ContextFacet {
    if (this.contextFacetInstance === null) {
      this.contextFacetInstance = new ContextFacet({
        assertOpen: () => this.assertOpen(),
        readBudgetPolicy: async () => await this.runtime.globalContextBudgetStore.readPolicy(),
        readAssemblyEvents: async () => await this.runtime.contextRuntimeEventStore.readAll(),
        updateBudgetPolicy: async (input) => {
          await this.runtime.globalContextBudgetStore.updatePolicy(input);
        },
        createPublicErrorFrom: (error: unknown) => {
          if (error instanceof DomainError) {
            return new PublicApplicationError(error.errorCode, error.message);
          }
          return error instanceof Error ? error : new Error(String(error));
        },
        emitBudgetPolicyUpdated: (settings) => {
          this.emit({
            eventType: "budget-policy-updated",
            budgetPolicyRevision: settings.budgetPolicyRevision,
            configuredMaximumGlobalContextTokenCount:
              settings.configuredMaximumGlobalContextTokenCount,
            revision: settings.budgetPolicyRevision,
            idempotencyId: this.nextEventIdempotencyId(),
          });
        },
      });
    }
    return this.contextFacetInstance;
  }

  // ─── MISSION-WRITE-01：任务状态监视器服务（计时器由服务持有） ───
  private taskStatusMonitorServiceInstance: TaskStatusMonitorService | null = null;

  private getTaskStatusMonitorService(): TaskStatusMonitorService {
    if (this.taskStatusMonitorServiceInstance === null) {
      this.taskStatusMonitorServiceInstance = new TaskStatusMonitorService({
        pollIntervalMilliseconds: this.statusPollIntervalMilliseconds,
        isClosed: () => this.isClosedFlag,
        findTaskRecord: (taskIdentifier: string) =>
          this.missionTaskRegistry.findTaskRecord(taskIdentifier) as
            | TaskMonitorRecord
            | undefined,
        queryMissionStatus: async (missionIdentifier: string) =>
          await this.runtime.controller.queryMissionStatus(missionIdentifier),
        mapMissionStatus: (missionStatus) =>
          this.mapMissionStatus(
            missionStatus as {
              summary?: { status?: string } | null;
              taskChain?: { tasks: Array<{ status: string }> } | null;
            },
          ),
        isTerminalStatus: (status) =>
          this.isTerminalStatus(status as PublicTaskStatus),
        captureAuthoritativeResult: async (record) =>
          await this.captureAuthoritativeResult(record as unknown as TaskRecord),
        emitTaskFinished: (event) => {
          this.emit({
            eventType: "task-finished",
            taskIdentifier: event.taskIdentifier,
            status: event.status as PublicTaskStatus,
            revision: event.revision,
            idempotencyId: this.nextEventIdempotencyId(),
          });
        },
        emitTaskStatus: (event) => {
          this.emit({
            eventType: "task-status",
            taskIdentifier: event.taskIdentifier,
            status: event.status as PublicTaskStatus,
            revision: event.revision,
            idempotencyId: this.nextEventIdempotencyId(),
          });
        },
        touchInstructionHeartbeat: (record) => {
          const link = (record as unknown as {
            instructionLink?: { instructionIdentifier: string } | null;
          }).instructionLink;
          if (link === undefined || link === null) return;
          void this.getInstructionWindowStore()
            .then((store) => store.markHeartbeat(link.instructionIdentifier))
            .catch(() => undefined);
        },
        releaseInstructionSlot: async (record, status) => {
          await this.releaseInstructionSlotAndDispatchNext(
            record as unknown as TaskRecord,
            status as PublicTaskStatus,
          );
        },
        createInterval: (callback, milliseconds) => {
          const timer = setInterval(callback, milliseconds);
          timer.unref?.();
          return timer;
        },
        clearInterval: (timer) => {
          clearInterval(timer as NodeJS.Timeout);
        },
        trackPoll: (promise) => {
          this.trackPoll(promise);
        },
      });
    }
    return this.taskStatusMonitorServiceInstance;
  }

  // ─── MISSION-WRITE-01：指令窗口准入/释放/补位派发服务（端口注入） ───
  private instructionWindowDispatchServiceInstance: InstructionWindowDispatchService | null =
    null;

  private getInstructionWindowDispatchService(): InstructionWindowDispatchService {
    if (this.instructionWindowDispatchServiceInstance === null) {
      this.instructionWindowDispatchServiceInstance =
        new InstructionWindowDispatchService({
          isWindowEnabled: () => this.stateDirectory !== null,
          getStore: async () =>
            (await this.getInstructionWindowStore()) as unknown as InstructionWindowStorePort,
          createPublicError: (errorCode: string, message: string) =>
            new PublicApplicationError(errorCode, message),
          shiftQueuedTask: () => this.queuedTaskIdentifiers.shift(),
          removeQueuedTask: (taskIdentifier: string) => {
            const queueIndex = this.queuedTaskIdentifiers.indexOf(taskIdentifier);
            if (queueIndex < 0) return false;
            this.queuedTaskIdentifiers.splice(queueIndex, 1);
            return true;
          },
          findTaskRecord: (taskIdentifier: string) =>
            this.missionTaskRegistry.findTaskRecord(taskIdentifier) as
              | InstructionWindowTaskRecord
              | undefined,
          listTaskEntries: () =>
            this.missionTaskRegistry.listTaskRecords() as unknown as Array<
              readonly [string, InstructionWindowTaskRecord]
            >,
          emitTaskStatus: (event) => {
            this.emit({
              eventType: "task-status",
              taskIdentifier: event.taskIdentifier,
              status: event.status as PublicTaskStatus,
              revision: event.revision,
              idempotencyId: this.nextEventIdempotencyId(),
            });
          },
          emitTaskFinished: (event) => {
            this.emit({
              eventType: "task-finished",
              taskIdentifier: event.taskIdentifier,
              status: event.status as PublicTaskStatus,
              revision: event.revision,
              idempotencyId: this.nextEventIdempotencyId(),
            });
          },
          startTaskMonitor: (taskIdentifier: string) => {
            this.startTaskMonitor(taskIdentifier);
          },
          submitPrompt: async (input) => {
            const snapshot = input.queuedSubmission;
            // 与 submitPromptToController 同一展开口径：把排队快照恢复进 handleUserMessage。
            const agentIdentityProfile =
              snapshot?.targetAgentInstanceIdentifier === undefined
                ? undefined
                : {
                    agentInstanceIdentifier: snapshot.targetAgentInstanceIdentifier,
                    displayName: snapshot.targetAgentDisplayName ?? null,
                    hierarchyLevel: snapshot.targetAgentHierarchyLevel ?? 1,
                    parentAgentInstanceIdentifier: snapshot.targetAgentParentIdentifier ?? null,
                    isUserCreated: (snapshot.targetAgentParentIdentifier ?? null) === null,
                  };
            return await this.runtime.controller.handleUserMessage(input.prompt, {
              sessionIdentifier: input.sessionId,
              ...(snapshot?.allowedToolNames === undefined
                ? {}
                : { requestedDelegatedToolNames: snapshot.allowedToolNames }),
              ...(snapshot?.thinkingIntensity === undefined
                ? {}
                : { thinkingIntensity: snapshot.thinkingIntensity }),
              ...(snapshot?.projectIdentifier === undefined
                ? {}
                : { projectIdentifier: snapshot.projectIdentifier }),
              ...(snapshot?.conversationIdentifier === undefined
                ? {}
                : { conversationIdentifier: snapshot.conversationIdentifier }),
              ...(snapshot?.workspaceRootPath === undefined
                ? {}
                : { workspaceRootPath: snapshot.workspaceRootPath }),
              ...(snapshot?.targetAgentInstanceIdentifier === undefined
                ? {}
                : { targetAgentInstanceIdentifier: snapshot.targetAgentInstanceIdentifier }),
              ...(snapshot?.goalIdentifier === undefined
                ? {}
                : { goalIdentifier: snapshot.goalIdentifier }),
              ...(snapshot?.origin === undefined ? {} : { origin: snapshot.origin }),
              ...(snapshot?.responsibleSecondaryAgentInstanceId === undefined
                ? {}
                : { responsibleSecondaryAgentInstanceId: snapshot.responsibleSecondaryAgentInstanceId }),
              ...(snapshot?.assignedFileList === undefined
                ? {}
                : { assignedFileList: snapshot.assignedFileList }),
              ...(snapshot?.executionPath === undefined
                ? {}
                : { executionPath: snapshot.executionPath }),
              ...(agentIdentityProfile === undefined ? {} : { agentIdentityProfile }),
            });
          },
          acquireDispatchLock: () => {
            if (this.isDispatchingQueuedTask) return false;
            this.isDispatchingQueuedTask = true;
            return true;
          },
          releaseDispatchLock: () => {
            this.isDispatchingQueuedTask = false;
          },
        });
    }
    return this.instructionWindowDispatchServiceInstance;
  }

  // ─── MISSION-WRITE-01：任务提交编排服务（状态仍由门面持有，端口注入） ───
  private missionSubmissionServiceInstance: MissionSubmissionService | null = null;

  private getMissionSubmissionService(): MissionSubmissionService {
    if (this.missionSubmissionServiceInstance === null) {
      this.missionSubmissionServiceInstance = new MissionSubmissionService({
        assertOpen: () => this.assertOpen(),
        requireSession: (sessionId: string) => {
          this.requireSession(sessionId);
        },
        findIdempotencyEntry: (ledgerKey: string) =>
          this.missionTaskRegistry.findIdempotencyEntryByLedgerKey(ledgerKey),
        findTaskRecord: (taskIdentifier: string) =>
          this.missionTaskRegistry.findTaskRecord(taskIdentifier) as
            | MissionTaskRecordData
            | undefined,
        currentMode: () => this.runtime.controller.getCurrentMode(),
        validateTargetAgentInstance: async (agentInstanceIdentifier: string) => {
          if (this.stateDirectory === null) {
            throw new PublicApplicationError(
              "missing-state-directory",
              "未配置状态目录：无法校验目标 Agent",
            );
          }
          const registry = new AgentCreationRegistry({
            stateDirectory: this.stateDirectory,
          });
          const record = await registry.getRecord(agentInstanceIdentifier);
          if (record === null || record.recycledAtIso !== null) {
            throw new PublicApplicationError(
              "target-agent-invalid",
              "目标 Agent 不存在或已回收: " + agentInstanceIdentifier,
            );
          }
        },
        validateWorkspaceRootPath: async (workspaceRootPath: string) => {
          if (!path.isAbsolute(workspaceRootPath)) {
            throw new PublicApplicationError(
              "workspace-root-invalid",
              "执行根必须是绝对路径: " + workspaceRootPath,
            );
          }
          const workspaceStatistics = await fs
            .stat(workspaceRootPath)
            .catch(() => null);
          if (
            workspaceStatistics === null ||
            !workspaceStatistics.isDirectory()
          ) {
            throw new PublicApplicationError(
              "workspace-root-invalid",
              "执行根不存在或不是目录: " + workspaceRootPath,
            );
          }
        },
        admitInstruction: async (input: MissionSubmissionInputData) =>
          await this.admitInstructionForTask(input),
        linkInstructionMission: async (instructionIdentifier, missionIdentifier) => {
          await (
            await this.getInstructionWindowStore()
          ).linkMission(instructionIdentifier, missionIdentifier);
        },
        submitPromptToController: async (input) => {
          try {
            const agentIdentityProfile =
              input.targetAgentInstanceIdentifier === undefined
                ? undefined
                : {
                    agentInstanceIdentifier: input.targetAgentInstanceIdentifier,
                    displayName: input.targetAgentDisplayName ?? null,
                    hierarchyLevel: input.targetAgentHierarchyLevel ?? 1,
                    parentAgentInstanceIdentifier: input.targetAgentParentIdentifier ?? null,
                    isUserCreated: (input.targetAgentParentIdentifier ?? null) === null,
                  };
            return await this.runtime.controller.handleUserMessage(input.prompt, {
              sessionIdentifier: input.sessionId,
              /**
               * 2026-12-14（P1）：授权原样交给控制器解析（有档案挂档案、
               * 无档案走 mission 级兜底），不在门面各自为政。
               */
              ...(input.allowedToolNames === undefined
                ? {}
                : { requestedDelegatedToolNames: input.allowedToolNames }),
              ...(input.thinkingIntensity === undefined
                ? {}
                : { thinkingIntensity: input.thinkingIntensity }),
              ...(input.projectIdentifier === undefined
                ? {}
                : { projectIdentifier: input.projectIdentifier }),
              ...(input.conversationIdentifier === undefined
                ? {}
                : { conversationIdentifier: input.conversationIdentifier }),
              ...(input.workspaceRootPath === undefined
                ? {}
                : { workspaceRootPath: input.workspaceRootPath }),
              ...(input.targetAgentInstanceIdentifier === undefined
                ? {}
                : {
                    targetAgentInstanceIdentifier:
                      input.targetAgentInstanceIdentifier,
                  }),
              ...(input.goalIdentifier === undefined
                ? {}
                : { goalIdentifier: input.goalIdentifier }),
              /** COMM-ENVELOPE P0：来源透传给控制器（委派路径显式 agent-delegation）。 */
              ...(input.origin === undefined ? {} : { origin: input.origin }),
              ...(input.responsibleSecondaryAgentInstanceId === undefined
                ? {}
                : {
                    responsibleSecondaryAgentInstanceId:
                      input.responsibleSecondaryAgentInstanceId,
                  }),
              ...(input.assignedFileList === undefined
                ? {}
                : { assignedFileList: input.assignedFileList }),
              ...(input.executionPath === undefined
                ? {}
                : { executionPath: input.executionPath }),
              ...(agentIdentityProfile === undefined ? {} : { agentIdentityProfile }),
            });
          } catch (error) {
            throw new PublicApplicationError(
              "submit-failed",
              "任务提交失败: " + (error as Error).message,
            );
          }
        },
        registerTaskRecord: (taskIdentifier: string, record: MissionTaskRecordData) => {
          this.missionTaskRegistry.upsertTaskRecord(taskIdentifier, record as TaskRecord);
        },
        markTaskQueued: (taskIdentifier: string) => {
          this.queuedTaskIdentifiers.push(taskIdentifier);
        },
        claimIdempotency: async (ledgerKey, entry) => {
          this.missionTaskRegistry.recordIdempotencyEntryByLedgerKey(
            ledgerKey,
            entry as MissionTaskIdempotencyEntry,
          );
          await this.persistTaskIdempotencyLedger();
        },
        settleIdempotencyClaim: async (ledgerKey, missionIdentifier) => {
          const claimedEntry =
            this.missionTaskRegistry.findIdempotencyEntryByLedgerKey(ledgerKey);
          if (claimedEntry !== undefined) {
            this.missionTaskRegistry.recordIdempotencyEntryByLedgerKey(ledgerKey, {
              ...claimedEntry,
              missionIdentifier,
              settledAtIso: new Date().toISOString(),
            });
            await this.persistTaskIdempotencyLedger();
          }
        },
        emitTaskStatus: (event) => {
          this.emit({
            eventType: "task-status",
            taskIdentifier: event.taskIdentifier,
            status: event.status,
            revision: event.revision,
            idempotencyId: this.nextEventIdempotencyId(),
          });
        },
        startTaskMonitor: (taskIdentifier: string) => {
          this.startTaskMonitor(taskIdentifier);
        },
        toTaskResult: (taskIdentifier: string, record: MissionTaskRecordData) =>
          this.toTaskResult(taskIdentifier, record as TaskRecord),
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
        nowIso: () => new Date().toISOString(),
        requireTask: (taskIdentifier: string, sessionId: string) =>
          this.requireTask(taskIdentifier, sessionId) as unknown as MissionTaskRecordData,
        isTerminalStatus: (status) =>
          this.isTerminalStatus(status as PublicTaskStatus),
        stopTaskMonitor: (taskIdentifier: string) => {
          this.stopTaskMonitor(taskIdentifier);
        },
        removeQueuedTask: (taskIdentifier: string) => {
          const queueIndex = this.queuedTaskIdentifiers.indexOf(taskIdentifier);
          if (queueIndex < 0) return false;
          this.queuedTaskIdentifiers.splice(queueIndex, 1);
          return true;
        },
        cancelMission: async (missionIdentifier: string) => {
          await this.runtime.controller.cancelMission(missionIdentifier);
        },
        emitTaskFinished: (event) => {
          this.emit({
            eventType: "task-finished",
            taskIdentifier: event.taskIdentifier,
            status: event.status,
            revision: event.revision,
            idempotencyId: this.nextEventIdempotencyId(),
          });
        },
        releaseInstructionSlot: async (record, terminalStatus) => {
          await this.releaseInstructionSlotAndDispatchNext(
            record as unknown as TaskRecord,
            terminalStatus as PublicTaskStatus,
          );
        },
      });
    }
    return this.missionSubmissionServiceInstance;
  }

  /** P2 续：设置变更子门面的窄接口装配（首次构造后缓存）。 */
  private createCrossProjectFacet(): CrossProjectFacet {
    if (this.crossProjectFacetInstance === null) {
      this.crossProjectFacetInstance = new CrossProjectFacet({
        assertOpen: () => this.assertOpen(),
        stateDirectory: this.stateDirectory,
        authenticatedUserId: this.runtime.authenticatedUserId,
        crossProjectResourceIo: this.crossProjectResourceIo,
        crossProjectHumanEditGuard: this.crossProjectHumanEditGuard,
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
      });
    }
    return this.crossProjectFacetInstance;
  }

  private createSettingsFacet(): SettingsFacet {
    if (this.settingsFacetInstance === null) {
      this.settingsFacetInstance = new SettingsFacet({
        assertOpen: () => this.assertOpen(),
        stateDirectory: this.stateDirectory,
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
        switchPermissionProfile: async (reference) => await this.switchPermissionProfile(reference),
        getCurrentPermissionProfileReference: async () =>
          await this.getCurrentPermissionProfileReference(),
      });
    }
    return this.settingsFacetInstance;
  }

  /** P2 续：人工核验子门面的窄接口装配（首次构造后缓存）。 */
  private createLongRunReportFacet(): LongRunReportFacet {
    if (this.longRunReportFacetInstance === null) {
      this.longRunReportFacetInstance = new LongRunReportFacet({
        stateDirectory: this.stateDirectory,
        longRunReportThresholdMs: this.longRunReportThresholdMs,
        produceLongRunReport: async (input) => await this.produceLongRunReport(input),
      });
    }
    return this.longRunReportFacetInstance;
  }

  private createCollaborationFacet(): CollaborationFacet {
    if (this.collaborationFacetInstance === null) {
      this.collaborationFacetInstance = new CollaborationFacet({
        stateDirectory: this.stateDirectory,
        getCrossProjectAuthorizationStore: async () => await this.getCrossProjectAuthorizationStore(),
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
      });
    }
    return this.collaborationFacetInstance;
  }

  private createMainAgentFacet(): MainAgentFacet {
    if (this.mainAgentFacetInstance === null) {
      this.mainAgentFacetInstance = new MainAgentFacet({
        assertOpen: () => this.assertOpen(),
        requireSession: (sessionId: string) => {
          this.requireSession(sessionId);
        },
        runtime: this.runtime,
        stateDirectory: this.stateDirectory,
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
      });
    }
    return this.mainAgentFacetInstance;
  }

  private createVerificationFacet(): VerificationFacet {
    if (this.verificationFacetInstance === null) {
      this.verificationFacetInstance = new VerificationFacet({
        assertOpen: () => this.assertOpen(),
        stateDirectory: this.stateDirectory,
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
        toPublicError: (error: unknown) =>
          error instanceof DomainError
            ? new PublicApplicationError(error.errorCode, error.message)
            : null,
        listAgentMemoryOwners: async () => await this.listAgentMemoryOwners(),
        humanVerificationController: this.runtime.humanVerificationController,
        contextClosureCapsuleStore: this.runtime.contextClosureCapsuleStore,
        contextGraphStore: this.runtime.contextGraphStore,
      });
    }
    return this.verificationFacetInstance;
  }

  /** P2 续：完成校验子门面的窄接口装配（首次构造后缓存，gate 复用实例随 facet 存活）。 */
  private createAccuracyFacet(): AccuracyFacet {
    if (this.accuracyFacetInstance === null) {
      this.accuracyFacetInstance = new AccuracyFacet({
        assertOpen: () => this.assertOpen(),
        requireAuthenticatedUserId: () => this.requireAuthenticatedUserId(),
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
        toPublicError: (error: unknown) =>
          error instanceof AccuracyPolicyError
            ? new PublicApplicationError(error.errorCode, error.message)
            : null,
        gateBase: {
          policyStore: this.runtime.accuracyPolicyStore,
          journal: this.runtime.accuracyAttemptJournal,
          auditLog: this.runtime.accuracyVerificationAuditLog,
        },
      });
    }
    return this.accuracyFacetInstance;
  }

  /** P2 续：本地保全子门面的窄接口装配（首次构造后缓存）。 */
  private createPreservationFacet(): PreservationFacet {
    if (this.preservationFacetInstance === null) {
      this.preservationFacetInstance = new PreservationFacet({
        assertOpen: () => this.assertOpen(),
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
        toPublicError: (error: unknown) =>
          error instanceof DomainError
            ? new PublicApplicationError(error.errorCode, error.message)
            : null,
        nowIso: () => new Date().toISOString(),
        service: this.runtime.localPreservationService,
      });
    }
    return this.preservationFacetInstance;
  }

  /** P2 续：指导子门面的窄接口装配（首次构造后缓存）。 */
  private createGuidanceFacet(): GuidanceFacet {
    if (this.guidanceFacetInstance === null) {
      this.guidanceFacetInstance = new GuidanceFacet({
        assertOpen: () => this.assertOpen(),
        requireAuthenticatedUserId: () => this.requireAuthenticatedUserId(),
        nextGuidanceSequence: (sequenceKey: string) => {
          const sequence = (this.guidanceSequenceBySource.get(sequenceKey) ?? 0) + 1;
          this.guidanceSequenceBySource.set(sequenceKey, sequence);
          return sequence;
        },
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
        nowIso: () => new Date().toISOString(),
        controlQueue: this.runtime.guidanceControlQueue,
        submissionJournal: this.runtime.guidanceSubmissionJournal,
        changeIntentController: this.runtime.guidanceChangeIntentController,
        changeIntentJournal: this.runtime.guidanceChangeIntentJournal,
        taskSequenceInsertion: this.runtime.taskSequenceManageController,
      });
    }
    return this.guidanceFacetInstance;
  }

  /** P2 续：摘要子门面的窄接口装配（首次构造后缓存）。 */
  private createSummaryFacet(): SummaryFacet {
    if (this.summaryFacetInstance === null) {
      this.summaryFacetInstance = new SummaryFacet({
        assertOpen: () => this.assertOpen(),
        mainAgentInstanceId: this.runtime.mainAgentInstanceId,
        stateDirectory: this.stateDirectory,
        createSummaryIndexStore: async () => await this.createSummaryIndexStore(),
        createPublicError: (errorCode: string, message: string) =>
          new PublicApplicationError(errorCode, message),
      });
    }
    return this.summaryFacetInstance;
  }

  /** AXIOMATIC-DESIGN P2：mission 只读查询子门面的窄接口装配（首次构造后缓存）。 */
  private createMissionFacet(): MissionFacet {
    if (this.missionFacetInstance === null) {
      this.missionFacetInstance = new MissionFacet({
        assertOpen: () => this.assertOpen(),
        queryMissionStatus: async (missionId: string) =>
          await this.runtime.controller.queryMissionStatus(missionId),
        queryMissionTaskSequence: async (missionIdentifier: string) =>
          await this.runtime.controller.queryMissionTaskSequence(missionIdentifier),
        mapMissionStatus: (missionStatus) => this.mapMissionStatus(missionStatus),
        requireTask: (taskIdentifier: string, sessionId: string) =>
          this.requireTask(taskIdentifier, sessionId),
        requireSession: (sessionId: string) => this.requireSession(sessionId),
        isTerminalStatus: (status) => this.isTerminalStatus(status),
        captureAuthoritativeResult: async (record) =>
          await this.captureAuthoritativeResult(record as TaskRecord),
        toTaskResult: (taskIdentifier: string, record) =>
          this.toTaskResult(taskIdentifier, record as TaskRecord),
        submitTask: async (input) => await this.submitTask(input),
        cancelTask: async (input) => await this.cancelTask(input),
      });
    }
    return this.missionFacetInstance;
  }

  /** 与主控制器同名的门面转发（PublicApplicationService 形状要求）。 */
  async listPermissionToolOverview() {
    return await this.createPermissionFacet().listPermissionToolOverview();
  }

  /** 与主控制器同名的门面转发（PublicApplicationService 形状要求）。 */
  async previewToolPermission(input: {
    readonly toolName: string;
    readonly action: string;
  }) {
    return await this.createPermissionFacet().previewToolPermission(input);
  }

  /** AUTH-UI-01：真实工具权限概览（工具/action/当前基线）。 */
  async queryPermissionToolOverview() {
    return await this.createPermissionFacet().queryPermissionToolOverview();
  }

  /** AUTH-UI-01：无副作用判定预览（已迁入 permission-facet，本方法仅委托）。 */
  async previewParameterAuthorization(input: {
    readonly toolName: string;
    readonly action: string;
    readonly argumentsJson: string;
  }) {
    return await this.createPermissionFacet().previewParameterAuthorization(input);
  }

  // ─── MERGE-01 §1.3 第 4 项：参数授权**设置入口**（SDK 侧） ───

  /** 读取参数授权设置（只读、零副作用；已迁入 permission-facet）。 */
  async queryParameterAuthorizationSettings(): Promise<PublicParameterAuthorizationSettings> {
    return await this.createPermissionFacet().queryParameterAuthorizationSettings();
  }

  /** GUI-03-03：读取参数授权规则明细（只读；供设置页展示，不含凭据）。 */
  async queryParameterAuthorizationRuleDetails() {
    return await this.createPermissionFacet().queryParameterAuthorizationRuleDetails();
  }

  /** GUI-03-03：GUI 规则集写入（已迁入 permission-facet）。 */
  async updateParameterAuthorizationRules(input: {
    isParameterAuthorizationEnabled: boolean;
    isParameterRulesEnabled: boolean;
    perToolRulesEnabled?: Record<string, boolean>;
    rules: ParameterAuthorizationRule[];
    expectedRevision: number;
    isConfirmedByAuthenticatedUser: boolean;
  }) {
    return await this.createPermissionFacet().updateParameterAuthorizationRules(input);
  }

  /** 写入参数授权设置（已迁入 permission-facet）。 */
  async updateParameterAuthorizationSettings(input: {
    isParameterAuthorizationEnabled: boolean;
    isParameterRulesEnabled: boolean;
    toolAuthorizationShapes: ToolAuthorizationShape[];
    isConfirmedByAuthenticatedUser: boolean;
  }): Promise<ParameterAuthorizationSettingChangeOutcome> {
    return await this.createPermissionFacet().updateParameterAuthorizationSettings(input);
  }

  private createParameterAuthorizationSettingsStore(): ParameterAuthorizationSettingsStore {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "settings-unavailable",
        "应用未绑定状态目录，无法读写参数授权设置",
      );
    }
    return new ParameterAuthorizationSettingsStore({
      stateDirectory: this.stateDirectory,
      /**
       * AUTH-CORE-01 第 3 项：整工具规则的工具存在性由**运行时注册表**给出。
       * 概览不可读 ⇒ null（跳过该检查），不因诊断不可用阻断合法保存。
       */
      knownToolNamesProvider: async () => {
        try {
          const overview = await this.runtime.controller.listPermissionToolOverview();
          return new Set(
            overview.filter((entry) => entry.isRegistered).map((entry) => entry.toolName),
          );
        } catch {
          return null;
        }
      },
    });
  }

  /**
   * GUI-02-01 片②（2026-10-11）：**登记权限询问请求并广播事件**。
   *
   * 为什么放在门面而不是让调用方直接用 store：
   * - 事件必须经门面的订阅口广播（GUI/多页面同步的数据来源），store 自身不发事件；
   * - 调用方（CLI/GUI）不应承担核心存储细节 —— 片① 曾让 CLI 直接 import store，
   *   本方法即为修正该设计。
   *
   * **只登记与广播，不执行任何操作**：不 unblock、不写产物、不改任务状态。
   * 事件载荷**只含结构化安全预览**，**绝不携带原始 `argumentsJson`**。
   */
  async registerPermissionAskRequest(input: {
    ownerAgentInstanceId: string;
    taskIdentifier: string;
    toolName: string;
    /** 精确参数：逐字保留（不得改写、不得截断）。 */
    argumentsJson: string;
    explanation: string;
    projectIdentifier: string;
    sessionIdentifier: string;
    projectRootPath?: string;
    lifetimeSeconds?: number;
  }): Promise<PermissionAskRequestRecord> {
    this.assertOpen();
    const record = await this.createPermissionAskRequestStore().registerRequest({
      ownerAgentInstanceId: input.ownerAgentInstanceId,
      taskIdentifier: input.taskIdentifier,
      toolName: input.toolName,
      argumentsJson: input.argumentsJson,
      explanation: input.explanation,
      ...(input.lifetimeSeconds === undefined
        ? {}
        : { lifetimeSeconds: input.lifetimeSeconds }),
    });
    const event = buildPermissionAskEvent({
      record,
      projectIdentifier: input.projectIdentifier,
      sessionIdentifier: input.sessionIdentifier,
      projectRootPath: input.projectRootPath ?? process.cwd(),
    });
    this.emit(event as unknown as PublicAstarrayEvent);
    return record;
  }

  /**
   * GUI-02-02（2026-10-11）：列出**待授权**（`pending`）的权限询问请求。
   *
   * 供 GUI「待授权列表」视图消费。**只读**：不触发模型调用、不注入上下文、
   * 不自动恢复任何任务。
   *
   * 2026-12-19（V2 实测缺陷）：状态目录是应用级共享的，跨项目的待授权卡会
   * 全部混进当前项目视图。这里为每条记录补 `missionIdentifier`（由 owner 标识
   * 解析）与 `projectIdentifier`（读该 mission 的权威 summary，**best-effort**；
   * 解析失败为 `null`——不猜、不伪造归属），由界面按当前项目过滤。
   */
  async listPendingPermissionAskRequests(): Promise<
    Array<
      PermissionAskRequestRecord & {
        ownerAgentInstanceId: string;
        /** 结构化安全预览（白名单字段；**绝不含原始 `argumentsJson`**）。 */
        preview: Record<string, unknown>;
        /** 由工具名推导的动作（create/overwrite/delete/read/…）。 */
        action: string;
        /** 发起 mission（由 owner 标识解析；非 worker 身份为 null）。 */
        missionIdentifier: string | null;
        /** 所属项目（读 mission summary；解析失败为 null——不伪造归属）。 */
        projectIdentifier: string | null;
      }
    >
  > {
    this.assertOpen();
    const store = this.createPermissionAskRequestStore();
    const results: Array<
      PermissionAskRequestRecord & {
        ownerAgentInstanceId: string;
        preview: Record<string, unknown>;
        action: string;
        missionIdentifier: string | null;
        projectIdentifier: string | null;
      }
    > = [];
    /** 同一 mission 的项目解析只读一次（pending 列表通常多条同 mission）。 */
    const projectIdentifierByMission = new Map<string, string | null>();
    const resolveProjectIdentifier = async (
      missionIdentifier: string | null,
    ): Promise<string | null> => {
      if (missionIdentifier === null) {
        return null;
      }
      const cached = projectIdentifierByMission.get(missionIdentifier);
      if (cached !== undefined) {
        return cached;
      }
      let resolved: string | null = null;
      try {
        const status = await this.runtime.controller.queryMissionStatus(missionIdentifier);
        resolved = status?.summary?.projectIdentifier ?? null;
      } catch {
        /** mission 已删/summary 不可读 ⇒ 未知项目（null），不伪造归属。 */
        resolved = null;
      }
      projectIdentifierByMission.set(missionIdentifier, resolved);
      return resolved;
    };
    for (const ownerDirectoryName of await this.listAgentMemoryOwners()) {
      /**
       * **必须解码**：存档域目录名是 `sanitizePathSegment(agentInstanceId)` 的**转义形式**
       * （`:` → `~003a`）。若把目录名原样当 `agentInstanceId` 返回，
       * GUI 拿它去裁决会**找不到该 Agent 的存档域**（身份不能往返）。
       */
      const ownerAgentInstanceId = decodePathSegment(ownerDirectoryName);
      /** owner 身份内嵌 mission：`worker:<missionIdentifier>:<taskIdentifier>:<instanceIndex>`。 */
      const ownerSegments = ownerAgentInstanceId.split(":");
      const missionIdentifier =
        ownerSegments[0] === "worker" &&
        typeof ownerSegments[1] === "string" &&
        ownerSegments[1].startsWith("mission-")
          ? ownerSegments[1]
          : null;
      const projectIdentifier = await resolveProjectIdentifier(missionIdentifier);
      for (const record of await store.listRequestsForOwner(ownerAgentInstanceId)) {
        if (record.status !== "pending") {
          continue;
        }
        /**
         * 界面所需的安全预览在**核心**本地生成（脱敏 + 限长 + 敏感路径回退受控详情），
         * 调用方（GUI/CLI）**不得**自行拼装或回传原始参数。
         */
        const safePreview = buildPermissionAskSafePreview({
          toolName: record.toolName,
          argumentsJson: record.argumentsJson,
          explanation: record.explanation,
          projectRootPath: this.permissionAskProjectRootPath,
        });
        results.push({
          ...record,
          ownerAgentInstanceId,
          preview: safePreview as unknown as Record<string, unknown>,
          action: safePreview.action,
          missionIdentifier,
          projectIdentifier,
        });
      }
    }
    return results;
  }

  /**
   * GUI-02-02（2026-10-11）：裁决一条权限询问请求（**经同一服务**，与 CLI 共用规则）。
   *
   * 入口**只接受请求锚点与裁决**，**不接受任何新参数** —— 服务器从本地权威记录取原始
   * 参数并重新校验主体、权限、期限与当前状态（用户明确要求）。
   */
  async decidePermissionAskRequest(input: {
    ownerAgentInstanceId: string;
    askIdentifier: string;
    decision: "allowed-once" | "denied";
    expectedRequestRevision: number;
    expectedOperationFingerprint: string;
    csrfToken: string;
    authenticatedAgentInstanceId: string;
    projectIdentifier: string;
    sessionIdentifier: string;
  }): Promise<{ record: PermissionAskRequestRecord }> {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "permission-ask-unavailable",
        "应用未绑定状态目录，无法裁决权限询问",
      );
    }
    const store = new PermissionAskRequestStore({ baseDirectory: this.stateDirectory });
    // 本地权威记录：`askIdentifier` 反查发生在**同一 owner 的独立存档域**内。
    const requests = await store.listRequestsForOwner(input.ownerAgentInstanceId);
    const target = requests.find((record) => record.askIdentifier === input.askIdentifier);
    if (target === undefined) {
      throw new PublicApplicationError(
        "permission-ask-not-found",
        "未找到该权限询问请求，可能已被撤销或不属于该 Agent 的存档域",
      );
    }
    const service = new PermissionAskDecisionEntryService({
      requestStore: store,
      authorityPort: this.permissionAskAuthorityPort,
      projectRootPath: this.permissionAskProjectRootPath,
    });
    const outcome = await service.decidePermissionAsk({
      askIdentifier: input.askIdentifier,
      decision: input.decision,
      expectedRequestRevision: input.expectedRequestRevision,
      expectedOperationFingerprint: input.expectedOperationFingerprint,
      csrfToken: input.csrfToken,
      expectedCsrfToken: this.permissionAskCsrfToken,
      authenticatedAgentInstanceId: input.authenticatedAgentInstanceId,
      projectIdentifier: input.projectIdentifier,
      sessionIdentifier: input.sessionIdentifier,
    });
    // §13.10：用户卡片裁决回写惯例库（best-effort；记账失败不逆转已生效裁决，也不改变返回）。
    try {
      const ownerSegments = input.ownerAgentInstanceId.split(":");
      const missionIdentifier =
        ownerSegments[0] === "worker" &&
        typeof ownerSegments[1] === "string" &&
        ownerSegments[1].startsWith("mission-")
          ? ownerSegments[1]
          : null;
      if (missionIdentifier !== null) {
        let projectIdentifier: string | null = null;
        try {
          const status = await this.runtime.controller.queryMissionStatus(missionIdentifier);
          projectIdentifier = status?.summary?.projectIdentifier ?? null;
        } catch {
          projectIdentifier = null;
        }
        if (projectIdentifier !== null) {
          await this.runtime.controller.recordUserPermissionDecisionPrecedent({
            projectIdentifier,
            requesterAgentInstanceId: input.ownerAgentInstanceId,
            toolName: outcome.record.toolName,
            argumentsJson: outcome.record.argumentsJson,
            decision: input.decision,
          });
        }
      }
    } catch {
      // 惯例记账失败只丢一条先例，已生效的用户裁决照常返回。
    }
    return { record: outcome.record };
  }

  /**
   * GUI-02-02（2026-10-11）：权限询问裁决的**本地权威**事实来源。
   *
   * 默认值取**最窄**语义：项目/会话可见性与裁决权都交给宿主显式注入；
   * 未注入时一律**拒绝**（fail-closed），不允许"未配置即放行"。
   */
  private permissionAskAuthorityPort: PermissionAskAuthorityPort = {
    isProjectVisibleTo: async () => false,
    isSessionVisibleTo: async () => false,
    hasAdjudicationAuthority: async () => false,
  };
  /** 权限询问裁决的 CSRF 期望值（由宿主注入；未注入时任何请求都不通过）。 */
  private permissionAskCsrfToken = "";
  private permissionAskDefaultLifetimeSeconds: number | null = null;
  /** 项目根（用于安全预览中"目标路径相对化"）。 */
  private permissionAskProjectRootPath = process.cwd();

  /**
   * GUI-02-02：注入权限询问裁决所需的本地权威事实（可见性、裁决权、CSRF、项目根）。
   *
   * **必须显式调用**：未调用时上述默认值为 fail-closed（可见性/裁决权恒 false、
   * CSRF 期望空串），任何裁决都不会通过 —— 不允许"未配置即放行"。
   */
  configurePermissionAskAdjudication(input: {
    authorityPort: PermissionAskAuthorityPort;
    csrfToken: string;
    projectRootPath: string;
  }): void {
    this.permissionAskAuthorityPort = input.authorityPort;
    this.permissionAskCsrfToken = input.csrfToken;
    this.permissionAskProjectRootPath = input.projectRootPath;
  }

  /**
   * GUI-02-02 专用流程（2026-10-12）：列出**待决的安装询问**（只读）。
   *
   * 说明：安装**不走**普通权限询问的授权卡，故这是**独立入口**；
   * 未开启界面安装通道时返回空列表（**不是**"已授权"）。
   */
  async listPendingInstallationInquiries(): Promise<InstallationInquiryRecord[]> {
    return this.installationInquiryRegistry?.listPending() ?? [];
  }

  /** GUI-02-02 专用流程：回答**阶段 1**「是否已有资源」（必须匹配 revision）。 */
  async answerInstallationInquiry(input: {
    inquiryIdentifier: string;
    expectedRevision: number;
    answer: InstallationInquiryAnswer;
  }): Promise<InstallationInquiryRecord> {
    return this.requireInstallationInquiryRegistry().answerInquiry(input);
  }

  /** GUI-02-02 专用流程：回答**阶段 2**「是否允许本次安装」（必须匹配 revision）。 */
  async decideInstallationAllowOnce(input: {
    inquiryIdentifier: string;
    expectedRevision: number;
    decision: "allow-once" | "deny";
  }): Promise<InstallationInquiryRecord> {
    return this.requireInstallationInquiryRegistry().decideAllowOnce(input);
  }

  /**
   * 未开启界面安装通道却试图回答 ⇒ **稳定失败**（不得静默忽略，避免"以为批准了"）。
   */
  private requireInstallationInquiryRegistry(): InstallationInquiryRegistry {
    if (this.installationInquiryRegistry === null) {
      throw new PublicApplicationError(
        "installation-inquiry-not-found",
        "未开启界面安装通道，无法回答安装询问",
      );
    }
    return this.installationInquiryRegistry;
  }

  /** GUI-02-01 片②：权限询问请求实体存储（与 CLI/GUI 共用同一状态目录）。 */
  /** 待回答的澄清请求（Agent 提问 + 候选）。只读、持久化、默认无期限。 */
  async listPendingClarifications(
    projectIdentifier: string,
  ): Promise<ReadonlyArray<UserClarificationRequest>> {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "clarifications-unavailable",
        "应用未绑定状态目录，无法读取澄清请求",
      );
    }
    return new UserClarificationStore({ baseDirectory: this.stateDirectory }).listPending(
      projectIdentifier,
    );
  }

  /** 回答一条澄清请求（候选或自由输入）。记录答案；是否重跑任务由上层决定。 */
  async answerClarification(input: {
    clarificationIdentifier: string;
    answer: string;
  }): Promise<UserClarificationRequest> {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "clarifications-unavailable",
        "应用未绑定状态目录，无法回答澄清请求",
      );
    }
    return new UserClarificationStore({ baseDirectory: this.stateDirectory }).answer({
      clarificationIdentifier: input.clarificationIdentifier,
      answer: input.answer,
      answeredAtIso: new Date().toISOString(),
    });
  }

  private createPermissionAskRequestStore(): PermissionAskRequestStore {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "permission-ask-unavailable",
        "应用未绑定状态目录，无法登记权限询问请求",
      );
    }
    return new PermissionAskRequestStore({
      baseDirectory: this.stateDirectory,
      defaultLifetimeSeconds: this.permissionAskDefaultLifetimeSeconds,
    });
  }

  /**
   * §13.10：用户授意惯例的 best-effort 归纳（不 await 阻塞回合；任何异常静默吞掉）。
   */
  private async recordUserInstructionGuidanceBestEffort(
    messageText: string,
    sessionProjectIdentifier: string | null,
  ): Promise<void> {
    try {
      const intent = detectPermissionGuidanceInstructionIntent(messageText);
      if (intent === null) {
        return;
      }
      const baseDirectory = this.stateDirectory;
      if (baseDirectory === null) {
        return;
      }
      const store = new PermissionAskRequestStore({ baseDirectory });
      const allRecords: PermissionAskRequestRecord[] = [];
      for (const ownerDirectoryName of await this.listAgentMemoryOwners()) {
        // listAgentMemoryOwners 返回转义目录名，须解码还原真实 agentInstanceId 再查存档域。
        const ownerAgentInstanceId = decodePathSegment(ownerDirectoryName);
        allRecords.push(
          ...(await store.listRequestsForOwner(ownerAgentInstanceId)),
        );
      }
      const record = selectUniqueRecentlyDecidedAsk({
        records: allRecords,
        nowMilliseconds: Date.now(),
      });
      if (record === null) {
        return;
      }
      const ownerSegments = record.ownerAgentInstanceId.split(":");
      const missionIdentifier =
        ownerSegments[0] === "worker" &&
        typeof ownerSegments[1] === "string" &&
        ownerSegments[1].startsWith("mission-")
          ? ownerSegments[1]
          : null;
      if (missionIdentifier === null) {
        return;
      }
      let projectIdentifier: string | null = null;
      try {
        const status =
          await this.runtime.controller.queryMissionStatus(missionIdentifier);
        projectIdentifier = status?.summary?.projectIdentifier ?? null;
      } catch {
        projectIdentifier = null;
      }
      if (projectIdentifier === null) {
        return;
      }
      if (
        sessionProjectIdentifier !== null &&
        sessionProjectIdentifier !== projectIdentifier
      ) {
        return;
      }
      await this.runtime.controller.recordUserInstructionPrecedent({
        projectIdentifier,
        toolName: record.toolName,
        argumentsJson: record.argumentsJson,
        disposition: intent,
        evidenceQuote: messageText,
      });
    } catch {
      // 惯例归纳是辅助能力：任何读写/解析失败都不影响用户消息回合。
    }
  }

  /** 本地存档中的 Agent 目录名（每 Agent 独立存档域；失败即空，不猜测）。 */
  private async listAgentMemoryOwners(): Promise<string[]> {
    if (this.stateDirectory === null) {
      return [];
    }
    try {
      const entries = await fs.readdir(
        path.join(this.stateDirectory, "agent-memory"),
        { withFileTypes: true },
      );
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }

  // ─── SUM-01-04a：摘要读取的产品入口（工作台/CLI 共用；只读已发布索引） ───

  private async createSummaryIndexStore(): Promise<SummaryIndexStore> {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "summary-unavailable",
        "应用未绑定状态目录，无法读取摘要索引",
      );
    }
    return new SummaryIndexStore({ baseDirectory: this.stateDirectory });
  }

  private toPublicSummaryChunk(
    chunk: SummaryChunk,
    maximumExcerptCharacters: number,
  ): PublicSummaryChunkView {
    return {
      chunkIdentifier: chunk.chunkIdentifier,
      sourceRevisionFrom: chunk.sourceRevisionFrom,
      sourceRevisionTo: chunk.sourceRevisionTo,
      themeIdentifier: chunk.themeIdentifier,
      excerpt: chunk.summaryText.slice(0, maximumExcerptCharacters),
      isExcerptBounded: chunk.summaryText.length > maximumExcerptCharacters,
      evidencePointers: chunk.evidencePointers.map((pointer) => ({
        sourceIdentifier: pointer.sourceIdentifier,
        sourceRevision: pointer.sourceRevision,
        contentHash: pointer.contentHash,
      })),
    };
  }

  /**
   * 把一个 mission 的真实工作存档（多个 Agent 个体存档）汇总为摘要来源并原子发布。
   * 生成器默认是本地抽取式（`local-extractive-1`，不调用模型）；真实模型生成器由 SUM-02 接入。
   */
  /** 汇总 mission 工作存档并原子发布（已迁入 summary-facet）。 */
  async summarizeArchivedMission(input: {
    missionId: string;
  }): Promise<PublicSummaryBuildResult> {
    return await this.createSummaryFacet().summarizeArchivedMission(input);
  }

  /**
   * SUM-01-04：按**来源种类**发布摘要（四类来源都经此公开入口可达）。
   *
   * 卡内要求摘要覆盖"会话历史、工作存档、报告和延后文件"。此前公开入口只有
   * `summarizeArchivedMission()`（仅 work-archive）⇒ 另外三类的适配器虽已实现，
   * **产品层面不可达**。本方法按 `sourceKind` 分派到对应适配器并真实发布清单。
   *
   * 纪律（与既有摘要路径一致）：
   *  - 载荷必须与 `sourceKind` 匹配，否则**拒绝**（不得按错适配器解释）；
   *  - 空来源 ⇒ `entryCount=0` 且 `manifestRevision=0`（**不发布空清单冒充成功**）；
   *  - 适配器负责确定性排序/哈希与"重复不双计"，本方法不重复实现该逻辑。
   */
  /**
   * 发布摘要来源（调用方提供条目）。
   *
   * **关于"真实数据源接线"的现状（2026-10-10 核查，如实记录）**：
   * 本仓**只有两类真实本地来源**可供自动取数 —— **工作存档**（work-archive）
   * 与**报告存档**（report，见 `publishReportSummarySourceFromArchive()`）。
   * 而 `conversation` 与 `deferred-file` 虽然**在 schema 里是合法来源种类**
   * （`summary-index-store.ts` / `summary-manifest.ts` 均接受），
   * **本仓却没有任何生产它们的本地存储**（全仓搜索无会话轮次持久化、无延后文件内容存储：
   * `deferred-file` 仅出现在 schema 与适配器里，没有任何写入方）。
   *
   * 因此这两类**当前只能由调用方提供条目**（例如宿主自行持久化会话轮次）。
   * 这是**真实的能力边界**，不是本模块的缺陷；**不得**为了让"接线"看起来完整
   * 而凭空造一个假数据源（卡内 §2 明令"**无真实 usage 标为未测，不杜撰**"）。
   */
  /** SUM-01-04：发布摘要来源（已迁入 summary-facet）。 */
  async publishSummarySource(input: {
    sourceIdentifier: string;
    detailLevel?: SummaryDetailLevel;
  } & (
    | { sourceKind: "conversation"; turns: ConversationSummaryTurn[] }
    | { sourceKind: "report"; reports: ReportSummaryRecord[] }
    | { sourceKind: "deferred-file"; deferredFiles: DeferredFileSummaryRecord[] }
  )) {
    return await this.createSummaryFacet().publishSummarySource(input);
  }

  /** SUM-01-04：从真实报告存档取数并发布报告来源摘要（已迁入 summary-facet）。 */
  async publishReportSummarySourceFromArchive(input: {
    missionId: string;
    sourceIdentifier: string;
    detailLevel?: SummaryDetailLevel;
  }) {
    return await this.createSummaryFacet().publishReportSummarySourceFromArchive(input);
  }

  /** 列出当前会话 Agent 已发布的摘要来源（已迁入 summary-facet）。 */
  async listSummarySources(): Promise<PublicSummarySourceSummary[]> {
    return await this.createSummaryFacet().listSummarySources();
  }

  /** 默认摘要读取（已迁入 summary-facet）。 */
  async readSummaryView(input: {
    sourceIdentifier: string;
    sourceKind?: PublicSummarySourceSummary["sourceKind"];
    detailLevel?: SummaryDetailLevel;
    pageSize?: number;
    pageIndex?: number;
    expectedManifestRevision?: number;
    maximumExcerptCharacters?: number;
    maximumReturnUnitCount?: number;
  }): Promise<PublicSummaryView> {
    return await this.createSummaryFacet().readSummaryView(input);
  }

  /** 章节展开（已迁入 summary-facet）。 */
  async expandSummarySectionView(input: {
    sourceIdentifier: string;
    chunkIdentifier: string;
    sourceKind?: PublicSummarySourceSummary["sourceKind"];
    maximumExcerptCharacters?: number;
  }): Promise<PublicSummarySectionView> {
    return await this.createSummaryFacet().expandSummarySectionView(input);
  }

  // ─── AUTH-SCOPE-03：范围授权公共入口（预演/单次授权/登记工程根） ───

  /** 列出显式登记的工程根（范围判定唯一依据，不使用 cwd）。 */
  listRegisteredProjectRoots(): Array<{
    projectIdentifier: string;
    rootPath: string;
  }> {
    this.assertOpen();
    return this.runtime.registeredProjectRoots.map((root) => ({ ...root }));
  }

  /** 只读预演：某操作会落到哪个范围、由谁裁决（不消费授权）。 */
  async evaluateOperationScope(input: {
    operationKind:
      | "project-file-write"
      | "project-file-read"
      | "project-build-tool"
      | "dependency-install"
      | "external-software-control"
      | "process-execution"
      | "remote-publish"
      | "backup-deletion"
      | "unknown";
    targetPath?: string | null;
    touchesAdditionalProjectRoots?: boolean;
    hasExternalSideEffects?: boolean;
  }): Promise<PublicOperationScopeEvaluation> {
    this.assertOpen();
    return this.runtime.scopeAuthorizationGate.previewDecision({
      operationKind: input.operationKind,
      targetPath: input.targetPath ?? null,
      ...(input.touchesAdditionalProjectRoots !== undefined
        ? { touchesAdditionalProjectRoots: input.touchesAdditionalProjectRoots }
        : {}),
      ...(input.hasExternalSideEffects !== undefined
        ? { hasExternalSideEffects: input.hasExternalSideEffects }
        : {}),
    });
  }

  /** 认证用户对精确操作授予**单次**范围授权（重放会被拒绝且无副作用）。 */
  async grantScopeAuthorization(input: {
    operationKind:
      | "project-file-write"
      | "project-file-read"
      | "project-build-tool"
      | "dependency-install"
      | "external-software-control"
      | "process-execution"
      | "remote-publish"
      | "backup-deletion"
      | "unknown";
    targetPath?: string | null;
    approvedByUserId: string;
    expiresAtIso?: string | null;
  }): Promise<PublicScopeAuthorizationGrant> {
    this.assertOpen();
    const grant = await this.runtime.scopeAuthorizationGate.grantUserAuthorization({
      operation: {
        operationKind: input.operationKind,
        targetPath: input.targetPath ?? null,
      },
      approvedByUserId: input.approvedByUserId,
      expiresAtIso: input.expiresAtIso ?? null,
    });
    return {
      receiptIdentifier: grant.receiptIdentifier,
      operationFingerprint: grant.operationFingerprint,
      approvedByUserId: input.approvedByUserId,
    };
  }

  /** 查看已产生的范围授权/裁决记录（含消费时间，便于审计重放）。 */
  queryScopeAuthorizations(): Array<{
    receiptIdentifier: string;
    operationFingerprint: string;
    scopeClass: string;
    decision: string;
    adjudicator: string;
    decidedAtIso: string;
    consumedAtIso: string | null;
    approvedByUserId: string | null;
    approvedByAgentInstanceId: string | null;
  }> {
    this.assertOpen();
    return this.runtime.scopeAuthorizationGate
      .listDecisionRecords()
      .map((record) => ({ ...record }));
  }

  // ─── GUIDE-01-04：运行中指导的公共入口（受理 ≠ 已应用；安全点应用） ───

  private readonly guidanceSequenceBySource = new Map<string, number>();

  /**
   * 提交运行中指导：经 GUIDE-01-01 契约校验后进入控制队列。
   * 是否真正改变行为取决于运行中的任务是否在安全点消费（单进程 CLI 调用只会排队）。
   */
  /** 提交运行中指导（已迁入 guidance-facet）。 */
  async submitRuntimeGuidance(input: {
    missionIdentifier: string;
    taskIdentifier: string;
    instructionText: string;
    behaviorTier?: PublicGuidanceSubmissionResult["behaviorTier"];
    expiresAtIso?: string | null;
    sourceKind?: "authenticated-user" | "file-task-observation";
  }): Promise<PublicGuidanceSubmissionResult> {
    return await this.createGuidanceFacet().submitRuntimeGuidance(input);
  }

  /** 查看指导接收/应用状态（已迁入 guidance-facet）。 */
  async queryGuidanceStatus(input?: {
    guidanceIdentifier?: string;
  }): Promise<PublicGuidanceStatusEntry[]> {
    return await this.createGuidanceFacet().queryGuidanceStatus(input);
  }

  // ─── ACCURACY-03：档位/预算/跳过状态的产品入口（已迁入 accuracy-facet） ───

  /** 读取当前准确性策略（已迁入 accuracy-facet）。 */
  async queryAccuracyPolicy(): Promise<PublicAccuracyPolicy> {
    return await this.createAccuracyFacet().queryAccuracyPolicy();
  }

  /** 配置准确性策略（已迁入 accuracy-facet）。 */
  async configureAccuracyPolicy(input: {
    tier?: AccuracyTier;
    isEnabled?: boolean;
    maximumModelCallCount?: number;
    maximumWallClockMilliseconds?: number;
    taskTierOverrides?: Record<string, AccuracyTier>;
    expectedRevision: number;
    updatedByUserId?: string;
    requestingAgentInstanceId?: string | null;
  }): Promise<PublicAccuracyPolicy> {
    return await this.createAccuracyFacet().configureAccuracyPolicy(input);
  }

  /** 校验完成声明（已迁入 accuracy-facet）。 */
  async verifyTaskCompletion(input: {
    taskIdentifier: string;
    completionAttemptId: string;
    taskSequenceRevision: number;
    completedEntryIdentifiers: string[];
    evidenceReferences: PublicEvidenceReference[];
    deliveredToRecipientIdentifier: string;
    understandingConfirmation?: { restatedGoal: string; confirmedAtIso: string } | null;
    acceptanceEntries: PublicAcceptanceEntry[];
    currentArtifactRevisions?: Record<string, number>;
    currentTaskSequenceRevision?: number;
    expectedRecipientIdentifier?: string;
    isClarificationRequired?: boolean;
  }): Promise<PublicAccuracyVerificationResult> {
    return await this.createAccuracyFacet().verifyTaskCompletion(input);
  }

  /** 读取逐次校验审计（已迁入 accuracy-facet）。 */
  async queryAccuracyVerificationAudit(input?: {
    taskIdentifier?: string;
  }): Promise<PublicAccuracyVerificationAuditRecord[]> {
    return await this.createAccuracyFacet().queryAccuracyVerificationAudit(input);
  }

  // ─── GIT-PRESERVE-03：本地保全产品入口（状态/完整性/独立恢复） ───

  /**
   * 上报远端同步结果：失败（网络/缺远端/认证/拒绝/未知）立即生成或复用本地保全点；
   * 成功或未失败不保全。触发判定与快照都在本地确定性代码中完成。
   */
  /** 上报远端同步结果（已迁入 preservation-facet）。 */
  async recordRemoteSyncOutcome(input: {
    missionId: string;
    repositoryPath: string;
    worktreePath?: string | null;
    reason: string;
    syncStatus: RemoteSyncStatus;
    remoteName?: string | null;
    branchName?: string | null;
    attemptCount?: number;
    observedFailureMessage?: string | null;
  }): Promise<PublicLocalPreservationRecordResult> {
    return await this.createPreservationFacet().recordRemoteSyncOutcome(input);
  }

  /** 列出某 mission 的保全点（已迁入 preservation-facet）。 */
  async listLocalPreservationPoints(
    missionId: string,
  ): Promise<PublicLocalPreservationPoint[]> {
    return await this.createPreservationFacet().listLocalPreservationPoints(missionId);
  }

  /** 读取单个保全点（已迁入 preservation-facet）。 */
  async readLocalPreservationPoint(input: {
    missionId: string;
    preservationPointId: string;
  }): Promise<PublicLocalPreservationPoint> {
    return await this.createPreservationFacet().readLocalPreservationPoint(input);
  }

  /** 校验保全点完整性（已迁入 preservation-facet）。 */
  async verifyLocalPreservationIntegrity(input: {
    missionId: string;
    preservationPointId: string;
  }): Promise<PublicLocalPreservationIntegrityReport> {
    return await this.createPreservationFacet().verifyLocalPreservationIntegrity(input);
  }

  /** 独立恢复保全点到新目录（已迁入 preservation-facet）。 */
  async restoreLocalPreservationPoint(input: {
    missionId: string;
    preservationPointId: string;
    restoreDirectoryPath: string;
  }): Promise<PublicLocalPreservationRestoreResult> {
    return await this.createPreservationFacet().restoreLocalPreservationPoint(input);
  }

  // ─── GUIDE 增量：追加/修订/新建任务的变更意图（复用 GUIDE-01 接收/应用回执） ───

  /**
   * 提交指导变更：必须显式 changeIntent；未明确且可能改变目标/范围 → 澄清，
   * 不静默替换旧目标。接受时复用 GUIDE-01 控制队列（受理 ≠ 已应用）。
   */
  /** 提交指导变更（已迁入 guidance-facet）。 */
  async submitGuidanceChange(input: {
    missionIdentifier: string;
    taskIdentifier: string | null;
    instructionText: string;
    changeIntent: "append" | "revise" | "new-task" | null;
    requestedTaskSequenceRevision: number;
    newTaskIdentifier?: string | null;
    derivedTaskPriorityTier?: number;
    invalidatedArtifactIdentifiers?: string[];
    invalidatedAcceptanceEntryIdentifiers?: string[];
    behaviorTier?: PublicGuidanceSubmissionResult["behaviorTier"];
    insertionTarget?: {
      ownerAgentInstanceId: string;
      sequenceId: string;
      expectedSequenceRevision: number;
      predecessorTaskIds?: string[];
      successorTaskIds?: string[];
    } | null;
    insertionTaskTitle?: string | null;
  }): Promise<PublicGuidanceChangeResult> {
    return await this.createGuidanceFacet().submitGuidanceChange(input);
  }

  /** 任务变更历史（已迁入 guidance-facet）。 */
  async queryGuidanceChangeHistory(
    taskIdentifier: string,
  ): Promise<PublicGuidanceChangeHistoryEntry[]> {
    return await this.createGuidanceFacet().queryGuidanceChangeHistory(taskIdentifier);
  }

  /** 旧完成声明是否仍有效（已迁入 guidance-facet）。 */
  async isTaskCompletionDeclarationStillValid(input: {
    taskIdentifier: string;
    declaredTaskSequenceRevision: number;
  }): Promise<boolean> {
    return await this.createGuidanceFacet().isTaskCompletionDeclarationStillValid(input);
  }

  private async createRecoveryCenterController(): Promise<RecoveryCenterController> {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "recovery-unavailable",
        "应用未绑定状态目录，无法读取恢复中心",
      );
    }
    if (this.recoveryCenterController === null) {
      const { RecoveryCenterController } = await import(
        "./orchestration/recovery-center-controller.js"
      );
      this.recoveryCenterController = new RecoveryCenterController({
        baseDirectory: this.stateDirectory,
        currentProcessInstanceId: this.runtime.processInstanceId,
      });
    }
    return this.recoveryCenterController;
  }

  /** 按 mission 标识查询权威状态（已迁入 mission-facet）。 */
  async queryMission(missionIdentifier: string): Promise<PublicMissionState> {
    return await this.createMissionFacet().queryMission(missionIdentifier);
  }

  /**
   * 提交任务：委托调度并返回 accepted + mission 标识；不提前发 task-finished。
   * 同一会话内相同 idempotencyKey 不重复执行；不同会话相互隔离。
   */
  /**
   * R87（2026-11-01）：**原始 mission 摘要状态**（不做公开状态映射）。
   *
   * 映射层会把短暂 blocked 报成 running（续跑语义），CLI 关闭前需要原始值判断"终态是否已落库"。
   */
  /**
   * R113：向运行中的调度器发送指令（同进程；用户/宿主运维动作）。
   *
   * `instructionText` 必须是 JSON：`{"action":"retry","taskId":"T-001"}`。
   */
  /**
   * R126：按 taskId 优先派发（仅同进程、运行中的 mission）。
   *
   * 只调整可运行任务之间的顺序，不绕过依赖；拒绝时返回具体原因。
   */
  /**
   * R129：运行中修订 pending 任务（只改 description/toolNames；仅同进程）。
   */
  /**
   * R131：安全点重连依赖（只改一个 pending/blocked 节点；仅同进程）。
   */
  rewireMissionTaskDependencies(
    missionIdentifier: string,
    taskIdentifier: string,
    dependsOn: readonly string[],
  ): Promise<{
    readonly outcome: "rewired" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    this.assertOpen();
    return this.runtime.rewireMissionTaskDependencies(
      missionIdentifier,
      taskIdentifier,
      dependsOn,
    );
  }
  /**
   * R130：安全点注入任务（只追加，不改已有依赖；仅同进程）。
   */
  injectMissionTask(
    missionIdentifier: string,
    node: {
      readonly id: string;
      readonly description: string;
      readonly dependsOn: readonly string[];
      readonly taskType: string;
      readonly toolNames: readonly string[];
    },
  ): Promise<{
    readonly outcome: "injected" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    this.assertOpen();
    return this.runtime.injectMissionTask(missionIdentifier, node);
  }

  /**
   * R130：安全点删除 pending 叶子任务（仅同进程）。
   */
  removeMissionTask(
    missionIdentifier: string,
    taskIdentifier: string,
  ): Promise<{
    readonly outcome: "removed" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    this.assertOpen();
    return this.runtime.removeMissionTask(missionIdentifier, taskIdentifier);
  }
  reviseMissionTask(
    missionIdentifier: string,
    taskIdentifier: string,
    patch: { readonly description?: string; readonly toolNames?: readonly string[] },
  ): Promise<{
    readonly outcome: "revised" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    this.assertOpen();
    return this.runtime.reviseMissionTask(
      missionIdentifier,
      taskIdentifier,
      patch,
    );
  }
  dispatchMissionTask(
    missionIdentifier: string,
    taskIdentifier: string,
    options?: { readonly allowUnmetDependencies?: boolean },
  ): {
    readonly outcome: "accepted" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  } {
    this.assertOpen();
    return this.runtime.dispatchMissionTask(missionIdentifier, taskIdentifier, options);
  }
  /**
   * COORD-01-03 §3：可选 `stableMessageIdentifier` 让**重投不重复入队**。
   * 调用方（CLI/GUI）应在一次用户提交时生成一次并复用；不传则维持既有行为。
   */
  sendMissionInstruction(
    missionIdentifier: string,
    instructionText: string,
    stableMessageIdentifier?: string,
  ): void {
    this.assertOpen();
    this.runtime.sendMissionInstruction(missionIdentifier, instructionText, stableMessageIdentifier);
  }

  /** R109：任务级对账（在途任务重新排队，不重放已完成动作）。 */
  reconcileMissionTask(input: {
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly note: string;
  }): Promise<{ readonly reconciled: boolean; readonly previousStatus: string }> {
    this.assertOpen();
    return this.runtime.reconcileMissionTask(input);
  }
  /**
   * COORD-01-03 §3/§5：只读查询消息三状态（delivery / application / context）。
   * 未知消息 ⇒ 空数组（不伪造）。
   */
  readCoordinationMessageStatus(messageIdentifier?: string) {
    this.assertOpen();
    return this.runtime.readCoordinationMessageStatus(messageIdentifier);
  }

  /**
   * COORD-01-03 §2/§5：投递可信控制事件（取消/暂停/撤权/紧急停止）。
   * agent 来源会被拒绝——控制权不得由模型自授。
   */
  applyCoordinationControlEvent(event: {
    eventIdentifier: string;
    kind: "cancel" | "pause" | "revoke" | "emergency-stop";
    source: { sourceKind: "user" | "system" | "agent"; sourceIdentifier: string };
    targetMissionIdentifier: string;
    issuedAtIso: string;
  }) {
    this.assertOpen();
    return this.runtime.controlBypass.applyControlEvent({ event });
  }

  /**
   * COORD-01-03 §5：把一条已入库消息送进上下文准入（取代模型自行判断是否需要处理）。
   */
  admitCoordinationContext(input: { recipientId: string; messageId: string }) {
    this.assertOpen();
    return this.runtime.admitCoordinationContext(input);
  }


  /**
   * GUI-03 F01：读取通知偏好（认证用户 + 项目；未配置 ⇒ 默认值）。
   */
  getNotificationPreferences(input: {
    readonly projectIdentifier?: string;
  }): Promise<{
    readonly preferences: { complete: boolean; failure: boolean; pending: boolean; system: boolean };
    readonly revision: number;
  }> {
    this.assertOpen();
    return this.runtime.getNotificationPreferences(input);
  }

  /**
   * GUI-03 F01：更新通知偏好（未知字段/陈旧 revision 拒绝）。
   */
  updateNotificationPreferences(input: {
    readonly projectIdentifier?: string;
    readonly preferences: unknown;
    readonly expectedRevision?: number;
  }): Promise<{
    readonly preferences: { complete: boolean; failure: boolean; pending: boolean; system: boolean };
    readonly revision: number;
  }> {
    this.assertOpen();
    return this.runtime.updateNotificationPreferences(input);
  }
  /**
   * R138：暂停后恢复（重新规划确认）。
   *
   * 只清 `requiresReplanning`/暂停并记录说明；不自动重算 V、不自动继续。
   */
  replanGoal(input: {
    readonly goalIdentifier: string;
    readonly note: string;
  }): Promise<{ readonly resumed: boolean; readonly reason: string | null }> {
    this.assertOpen();
    return this.runtime.replanGoal(input);
  }
  /** R108：在途组对账（操作者核对副作用后收口，不重放工具）。 */
  reconcileGoalTaskGroup(input: {
    readonly goalIdentifier: string;
    readonly taskGroupIdentifier: string;
    readonly note: string;
  }): Promise<{ readonly reconciled: boolean }> {
    this.assertOpen();
    return this.runtime.reconcileGoalTaskGroup(input);
  }

  /** R94：按当前证据重算 V（裁决落盘后使用）。 */
  recomputeGoalPotential(input: {
    readonly goalIdentifier: string;
    readonly missionIdentifier: string;
  }): Promise<{
    readonly status: "computed" | "unknown" | "skipped";
    readonly potentialValue: number | null;
    readonly reason: string | null;
  }> {
    this.assertOpen();
    return this.runtime.recomputeGoalPotential(input);
  }

  /** R93：登记 Agent 身份（演练/宿主用；只写身份与隶属，不创建记忆）。 */
  registerAgentIdentity(input: {
    readonly agentInstanceId: string;
    readonly agentRole: "main" | "secondary" | "tertiary" | "quaternary";
    readonly missionId: string | null;
    readonly owningSecondaryAgentInstanceId: string | null;
    readonly boundTaskBundleId?: string | null;
    /** ALIGN-01-03：创建者（派生关系；宿主注入，用于主 Agent 管理派生序列）。 */
    readonly createdByAgentInstanceId?: string | null;
  }): void {
    this.assertOpen();
    this.runtime.registerAgentIdentity(input);
  }

  /** R91：任命执行/测试/验收（复用既有门禁规则；不复制判定）。 */
  appointIndependentReview(input: {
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
  }): { readonly appointmentIdentifier: string } {
    this.assertOpen();
    return this.runtime.appointIndependentReview(input);
  }

  /** R91：记录独立验收裁决（写入完成裁决存储；证据不得全是自报）。 */
  recordIndependentVerdict(input: {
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
  }): Promise<void> {
    this.assertOpen();
    return this.runtime.recordIndependentVerdict(input);
  }
  async queryMissionRawStatus(missionIdentifier: string): Promise<string> {
    return await this.createMissionFacet().queryMissionRawStatus(missionIdentifier);
  }
    /** 2026-12-02（S4）：登记核心侧 Agent 层级档案（GUI 创建 Agent 时调用）。 */
  async registerAgentProfile(input: {
    readonly agentInstanceIdentifier: string;
    readonly projectIdentifier?: string | null;
    readonly displayName: string;
    readonly hierarchyLevel: number;
    readonly parentAgentInstanceIdentifier?: string | null;
    readonly modelIdentifier?: string | null;
  }): Promise<void> {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    await new AgentProfileRegistry({ stateDirectory: this.stateDirectory }).register({
      agentInstanceIdentifier: input.agentInstanceIdentifier,
      projectIdentifier: input.projectIdentifier ?? null,
      displayName: input.displayName,
      hierarchyLevel: input.hierarchyLevel,
      parentAgentInstanceIdentifier: input.parentAgentInstanceIdentifier ?? null,
      modelIdentifier: input.modelIdentifier ?? null,
    });
  }

  /** 2026-12-03（S2）：核心确定性通信，不依赖模型是否发起 tool_call。 */
  /** 2026-12-03（S1）：确定性创建次级 Agent（显式命令通道）。 */
  async createSecondaryAgentDirect(input: {
    readonly sessionId: string;
    readonly projectIdentifier?: string;
    readonly parentAgentInstanceIdentifier: string;
    readonly displayName: string;
    readonly modelIdentifier?: string;
  }): Promise<{ readonly agentInstanceIdentifier: string }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    const { randomUUID } = await import("node:crypto");
    const agentInstanceIdentifier = "agent-" + randomUUID().slice(0, 8);
    await new AgentProfileRegistry({ stateDirectory: this.stateDirectory }).register({
      agentInstanceIdentifier,
      projectIdentifier: input.projectIdentifier ?? null,
      displayName: input.displayName,
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: input.parentAgentInstanceIdentifier,
      modelIdentifier: input.modelIdentifier ?? null,
    });
    await new AgentCreationRegistry({ stateDirectory: this.stateDirectory }).registerCreatedAgent({
      agentInstanceId: agentInstanceIdentifier,
      createdByAgentInstanceId: input.parentAgentInstanceIdentifier,
    });
    return { agentInstanceIdentifier };
  }

  async removeAgentDirect(input: {
    readonly sessionId: string;
    readonly agentInstanceIdentifier: string;
  }): Promise<void> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    if (this.stateDirectory === null) return;
    await new AgentProfileRegistry({ stateDirectory: this.stateDirectory }).remove(
      input.agentInstanceIdentifier,
    );
    await new AgentCreationRegistry({ stateDirectory: this.stateDirectory }).markRecycled(
      input.agentInstanceIdentifier,
    );
  }
  async sendAgentMessage(input: {
    readonly sessionId: string;
    readonly fromAgentInstanceIdentifier: string;
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
    /** 调用方已知的发送方任务工作区根（优先于项目根解析）。 */
    readonly workspaceRootPath?: string;
  }): Promise<{ readonly messageIdentifier: string }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    return await this.deliverAgentInboxMessageAndWake(input);
  }

  /**
   * 收件箱消息落盘并唤醒收件人（GUI 直发、显式命令与主 Agent sendAgentMessage 工具共用）。
   *
   * 唤醒纪律：
   * - 复用 `submitTask` 既有通道，以收件 agent 为 `targetAgentInstanceIdentifier` 建处理 mission，
   *   origin 标为 `agent-delegation`（agent 来源，携带发件人 id）；
   * - 三重防重：进程内 in-flight 集合 + 由 messageIdentifier 派生的确定性 taskIdentifier /
   *   idempotencyKey（落盘幂等账本跨重启去重）+ 收件箱消息回写 missionIdentifier 关联；
   *   当前架构没有跨 mission 的收件人串行队列，因此以「同一消息绝不重复建 mission、
   *   每次唤醒只携带本条新消息」保证不并发重开同一条消息、不重扫历史消息；
   * - 收件人未在创建登记处登记或已回收时不强行建任务（收件箱落盘仍保留，跨项目 profile-only
   *   收件人历史兼容路径不受影响）；只有新建消息才触发一次唤醒，处理回信不会自动再触发空唤醒。
   */
  private async deliverAgentInboxMessageAndWake(input: {
    readonly sessionId: string;
    readonly fromAgentInstanceIdentifier: string;
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
    readonly workspaceRootPath?: string;
  }): Promise<{ readonly messageIdentifier: string }> {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    const stateDirectory = this.stateDirectory;
    if (!this.sessionStates.has(input.sessionId)) {
      this.createSession({ sessionId: input.sessionId, mode: this.runtime.controller.getCurrentMode() });
    }
    const store = new CollaborationInboxStore({ baseDirectory: stateDirectory });
    const current = await store.read(input.toAgentInstanceIdentifier);
    if (current.kind === "invalid") {
      throw new PublicApplicationError("inbox-corrupted", "收件箱损坏：" + current.reason);
    }
    const { randomUUID } = await import("node:crypto");
    const messageIdentifier = "agent-message-" + randomUUID().slice(0, 8);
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

    const creationRecord = await new AgentCreationRegistry({ stateDirectory })
      .getRecord(input.toAgentInstanceIdentifier)
      .catch(() => null);
    if (creationRecord === null || creationRecord.recycledAtIso !== null) {
      return { messageIdentifier };
    }
    if (this.agentInboxWakeInFlightMessageIds.has(messageIdentifier)) {
      return { messageIdentifier };
    }
    this.agentInboxWakeInFlightMessageIds.add(messageIdentifier);
    try {
      const wakeSessionId = "agent-inbox-wake";
      if (!this.sessionStates.has(wakeSessionId)) {
        this.createSession({
          sessionId: wakeSessionId,
          mode: this.runtime.controller.getCurrentMode(),
        });
      }
      const recipientProfile = await new AgentProfileRegistry({ stateDirectory })
        .get(input.toAgentInstanceIdentifier)
        .catch(() => null);
      const wakePrompt = [
        `请处理发给你的收件箱消息（消息编号 ${messageIdentifier}，发件人 ${input.fromAgentInstanceIdentifier}）：`,
        input.text,
        "这是本次唤醒你处理的任务内容；请据此执行与答复，不要仅复述收件动作。",
      ].join("\n");
      const resolvedWakeWorkspaceRoot =
        input.workspaceRootPath ??
        (await this.resolveProjectWorkspaceRootPath(
          recipientProfile?.projectIdentifier ?? null,
        ));
      const submitted = await this.submitTask({
        sessionId: wakeSessionId,
        taskIdentifier: "inbox-wake-" + messageIdentifier,
        prompt: wakePrompt,
        idempotencyKey: "agent-inbox-wake:" + messageIdentifier,
        origin: {
          kind: "agent-delegation",
          agentInstanceId: input.fromAgentInstanceIdentifier,
        },
        targetAgentInstanceIdentifier: input.toAgentInstanceIdentifier,
        ...(recipientProfile?.projectIdentifier !== null &&
        recipientProfile?.projectIdentifier !== undefined
          ? { projectIdentifier: recipientProfile.projectIdentifier }
          : {}),
        ...(resolvedWakeWorkspaceRoot !== undefined
          ? { workspaceRootPath: resolvedWakeWorkspaceRoot }
          : {}),
        ...(recipientProfile !== null &&
        recipientProfile !== undefined &&
        recipientProfile.hierarchyLevel >= 2
          ? { responsibleSecondaryAgentInstanceId: input.toAgentInstanceIdentifier }
          : {}),
      });
      if (submitted.missionIdentifier !== null && submitted.missionIdentifier !== undefined) {
        const wakeMissionIdentifier = submitted.missionIdentifier;
        // 回写关联失败不推翻已建好的 mission（只影响观察关联，不影响执行）。
        await (async () => {
          const latest = await store.read(input.toAgentInstanceIdentifier);
          if (latest.kind !== "valid") return;
          await store.save(input.toAgentInstanceIdentifier, {
            expectedRevision: latest.snapshot.revision,
            updatedAtIso: new Date().toISOString(),
            messages: latest.snapshot.messages.map((message) =>
              message.messageIdentifier === messageIdentifier
                ? {
                    ...message,
                    missionIdentifier: wakeMissionIdentifier,
                    state: "delivered",
                    deliveredAtIso: new Date().toISOString(),
                  }
                : message,
            ),
          });
        })().catch(() => undefined);
      }
    } finally {
      this.agentInboxWakeInFlightMessageIds.delete(messageIdentifier);
    }
    return { messageIdentifier };
  }

  /**
   * 按项目标识解析工作区根：优先宿主 `projectWorkspaceRootsProvider`（GUI 项目文件夹来源），
   * 再回退宿主**显式**配置的默认工作区根；解析不到返回 undefined，绝不拿 process.cwd() 冒充项目根。
   */
  private async resolveProjectWorkspaceRootPath(
    projectIdentifier: string | null | undefined,
  ): Promise<string | undefined> {
    if (
      projectIdentifier === null ||
      projectIdentifier === undefined ||
      projectIdentifier.trim() === ""
    ) {
      return undefined;
    }
    const isExistingDirectory = async (candidate: string): Promise<boolean> => {
      if (!path.isAbsolute(candidate) || candidate.trim() === "") return false;
      const stat = await fs.stat(candidate).catch(() => null);
      return stat !== null && stat.isDirectory();
    };
    if (this.projectWorkspaceRootsProvider !== null) {
      const roots = await this.projectWorkspaceRootsProvider(projectIdentifier).catch(
        () => [] as ReadonlyArray<string>,
      );
      for (const root of roots) {
        if (typeof root === "string" && (await isExistingDirectory(root))) return root;
      }
    }
    if (
      this.configuredWorkspaceRootPath !== null &&
      (await isExistingDirectory(this.configuredWorkspaceRootPath))
    ) {
      return this.configuredWorkspaceRootPath;
    }
    return undefined;
  }

  /** 2026-12-03（S3）：跨项目主—主通信，显式命令通道使用。 */
  async sendCrossProjectMessage(input: {
    readonly sessionId: string;
    readonly fromAgentInstanceIdentifier: string;
    readonly fromProjectIdentifier?: string;
    readonly targetProjectIdentifier: string;
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
  }): Promise<{ readonly messageIdentifier: string }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    const target = await this.getAgentProfile(input.toAgentInstanceIdentifier);
    if (target === null) {
      throw new PublicApplicationError("cross-project-target-missing", "跨项目目标 Agent 不存在");
    }
    if (target.hierarchyLevel !== 1) {
      throw new PublicApplicationError("cross-project-level-denied", "跨项目只允许主 Agent 对主 Agent");
    }
    if (
      input.fromProjectIdentifier !== undefined &&
      target.projectIdentifier === input.fromProjectIdentifier
    ) {
      throw new PublicApplicationError(
        "cross-project-same-project",
        "目标 Agent 属于同一项目，不能用跨项目通道",
      );
    }
    return await this.sendAgentMessage({
      sessionId: input.sessionId,
      fromAgentInstanceIdentifier: input.fromAgentInstanceIdentifier,
      toAgentInstanceIdentifier: input.toAgentInstanceIdentifier,
      text:
        "[跨项目" +
        (input.fromProjectIdentifier === undefined ? "" : ":" + input.fromProjectIdentifier) +
        "] " +
        input.text,
    });
  }
  async readAgentInbox(input: {
    readonly sessionId: string;
    readonly agentInstanceIdentifier: string;
  }): Promise<
    ReadonlyArray<{
      readonly messageIdentifier: string;
      readonly senderAgentInstanceIdentifier: string;
      readonly summary: string;
      readonly receivedAtIso: string;
    }>
  > {
    this.assertOpen();
    this.requireSession(input.sessionId);
    if (this.stateDirectory === null) return [];
    const current = await new CollaborationInboxStore({
      baseDirectory: this.stateDirectory,
    }).read(input.agentInstanceIdentifier);
    if (current.kind !== "valid") return [];
    return current.snapshot.messages.map((message) => ({
      messageIdentifier: message.messageIdentifier,
      senderAgentInstanceIdentifier: message.senderAgentInstanceId,
      summary: message.summary,
      receivedAtIso: message.receivedAtIso,
    }));
  }
  /**
   * C4（2026-12-03）：执行已批准的安装计划。
   * 只允许 approved 且未过期的计划；命令仍走受控执行控制器。
   */
  async executeApprovedEnvironmentInstallation(input: {
    readonly sessionId: string;
    readonly projectIdentifier: string;
    readonly projectRootPath: string;
    readonly proposalIdentifier: string;
  }): Promise<InstallExecutionRecord> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    const store = new EnvironmentProposalStore({ stateDirectory: this.stateDirectory });
    const record = await store.get(input.proposalIdentifier, input.projectIdentifier);
    if (record === null || record.installationPlan === null) {
      throw new PublicApplicationError("environment-proposal-missing", "环境提案或安装计划不存在");
    }
    const plannedInstallRoot = path.resolve(
      input.projectRootPath,
      record.installationPlan.installRoot,
    );
    const environmentIdentifier =
      "install-" + input.proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    const executablePath =
      process.platform === "win32"
        ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe")
        : "/bin/sh";
    if (!this.runtime.executionEnvironmentRegistry.has(environmentIdentifier)) {
      this.runtime.executionEnvironmentRegistry.register({
        environmentIdentifier,
        toolchainVersion: "agent-install-plan",
        executableIdentifiers: { installer: executablePath },
        allowedInputProjectRelativePrefixes: ["."],
        allowedOutputProjectRelativePrefixes: ["."],
        allowedAbsoluteWorkingDirectories: [plannedInstallRoot],
        resourcePolicy: {
          maximumCpuMilliseconds: 600_000,
          maximumMemoryBytes: 512 * 1024 * 1024,
          maximumProcessCount: 8,
          maximumDiskBytes: 512 * 1024 * 1024,
        },
        isNetworkAllowed: false,
      });
    }
    const runner = new ProcessExecutionInstallRunner({
      controller: this.runtime.processExecutionController,
      ownership: {
        projectIdentifier: input.projectIdentifier,
        agentInstanceIdentifier: "environment-installer",
        missionIdentifier: null,
        taskIdentifier: null,
        attemptNumber: 1,
        authorizationRevision: 1,
      },
      environmentIdentifier,
      executableIdentifier: "installer",
    });
    return await executeApprovedInstallationPlan({
      record,
      projectRootPath: input.projectRootPath,
      runner,
      stateDirectory: this.stateDirectory,
      prepareInstallRoot: async (installRoot) => {
        if (process.platform !== "win32") return;
        await new Promise<void>((resolve) => {
          execFile(
            "icacls",
            [installRoot, "/setintegritylevel", "(OI)(CI)Low"],
            { windowsHide: true },
            () => resolve(),
          );
        });
      },
    });
  }
  /** C5（2026-12-03）：执行 Agent 提供的探测命令并记录；不做版本评价。 */
  async probeInstalledEnvironment(input: {
    readonly sessionId: string;
    readonly projectIdentifier: string;
    readonly projectRootPath: string;
    readonly proposalIdentifier: string;
    readonly capability: string;
    readonly agentDeclaredPackage: string;
    readonly probeCommand: string;
  }): Promise<CapabilityProbeRecord> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    const store = new EnvironmentProposalStore({ stateDirectory: this.stateDirectory });
    const record = await store.get(input.proposalIdentifier, input.projectIdentifier);
    if (record === null || record.installationPlan === null) {
      throw new PublicApplicationError("environment-plan-missing", "安装计划不存在");
    }
    const plannedProbeRoot = path.resolve(
      input.projectRootPath,
      record.installationPlan.installRoot,
    );
    const environmentIdentifier =
      "probe-" + input.proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    const executablePath =
      process.platform === "win32"
        ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe")
        : "/bin/sh";
    if (!this.runtime.executionEnvironmentRegistry.has(environmentIdentifier)) {
      this.runtime.executionEnvironmentRegistry.register({
        environmentIdentifier,
        toolchainVersion: "agent-probe",
        executableIdentifiers: { probe: executablePath },
        allowedInputProjectRelativePrefixes: ["."],
        allowedOutputProjectRelativePrefixes: ["."],
        allowedAbsoluteWorkingDirectories: [plannedProbeRoot],
        resourcePolicy: {
          maximumCpuMilliseconds: 120_000,
          maximumMemoryBytes: 256 * 1024 * 1024,
          maximumProcessCount: 4,
          maximumDiskBytes: 64 * 1024 * 1024,
        },
        isNetworkAllowed: false,
      });
    }
    const runner = new ProcessExecutionInstallRunner({
      controller: this.runtime.processExecutionController,
      ownership: {
        projectIdentifier: input.projectIdentifier,
        agentInstanceIdentifier: "environment-prober",
        missionIdentifier: null,
        taskIdentifier: null,
        attemptNumber: 1,
        authorizationRevision: 1,
      },
      environmentIdentifier,
      executableIdentifier: "probe",
    });
    const result = await runner.run({
      command: input.probeCommand,
      workingDirectory: record.installationPlan.installRoot,
      timeoutMilliseconds: 120_000,
    });
    return await new CapabilityProbeStore({ stateDirectory: this.stateDirectory }).record({
      proposalIdentifier: input.proposalIdentifier,
      capability: input.capability,
      agentDeclaredPackage: input.agentDeclaredPackage,
      probeCommand: input.probeCommand,
      probeExitCode: result.exitCode,
      probeOutputSummary: (result.stdout + "\n" + result.stderr).trim(),
      installedAtIso: new Date().toISOString(),
    });
  }
  /**
   * T4（2026-12-03）：执行已获用户确认 + 二级批准的分层授权请求。
   * 只执行一次；命令仍走受控执行控制器。
   */
  async executeTieredAuthorization(input: {
    readonly sessionId: string;
    readonly requestIdentifier: string;
  }): Promise<TieredAuthorizationExecutionResult> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    const store = new TieredAuthorizationStore({ stateDirectory: this.stateDirectory });
    const request = await store.loadRequest(input.requestIdentifier);
    if (request === null) {
      throw new PublicApplicationError("authorization-request-missing", "授权请求不存在");
    }
    const envelope = await store.loadEnvelope(request.authorizationIdentifier);
    if (envelope === null) {
      throw new PublicApplicationError("authorization-envelope-missing", "用户授权信封不存在");
    }
    const installRoot = path.resolve(envelope.projectRootPath, request.installRoot);
    await fs.mkdir(installRoot, { recursive: true });
    const environmentIdentifier =
      "tiered-" + input.requestIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    const executablePath =
      process.platform === "win32"
        ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe")
        : "/bin/sh";
    if (!this.runtime.executionEnvironmentRegistry.has(environmentIdentifier)) {
      this.runtime.executionEnvironmentRegistry.register({
        environmentIdentifier,
        toolchainVersion: "tiered-authorization",
        executableIdentifiers: { executor: executablePath },
        allowedInputProjectRelativePrefixes: ["."],
        allowedOutputProjectRelativePrefixes: ["."],
        allowedAbsoluteWorkingDirectories: [installRoot],
        resourcePolicy: {
          maximumCpuMilliseconds: 600_000,
          maximumMemoryBytes: 768 * 1024 * 1024,
          maximumProcessCount: 8,
          maximumDiskBytes: 1024 * 1024 * 1024,
        },
        isNetworkAllowed: false,
      });
    }
    const processRunner = new ProcessExecutionInstallRunner({
      controller: this.runtime.processExecutionController,
      ownership: {
        projectIdentifier: envelope.projectIdentifier,
        agentInstanceIdentifier: "tiered-authorization-executor",
        missionIdentifier: request.requestIdentifier,
        taskIdentifier: request.requestIdentifier,
        attemptNumber: 1,
        authorizationRevision: 1,
      },
      environmentIdentifier,
      executableIdentifier: "executor",
    });
    const sandboxRunner = new TieredSandboxCommandRunner({
      workingDirectory: installRoot,
      port: {
        execute: async (commandInput) => {
          const result = await processRunner.run({
            command: commandInput.command,
            workingDirectory: commandInput.workingDirectory,
            timeoutMilliseconds: commandInput.timeoutMilliseconds,
          });
          return {
            exitCode: result.exitCode,
            stdout: result.stdout,
            stderr: result.stderr,
            evidence: ["exit-code"],
          };
        },
      },
    });
    return await new TieredAuthorizationExecutor({
      store,
      runner: sandboxRunner,
    }).execute(input.requestIdentifier);
  }
  async getAgentProfile(agentInstanceIdentifier: string): Promise<{
    readonly displayName: string;
    readonly hierarchyLevel: number;
    readonly parentAgentInstanceIdentifier: string | null;
    readonly projectIdentifier: string | null;
  } | null> {
    if (this.stateDirectory === null) return null;
    return await new AgentProfileRegistry({ stateDirectory: this.stateDirectory }).get(
      agentInstanceIdentifier,
    );
  }

  async listAgentProfiles(projectIdentifier?: string): Promise<
    ReadonlyArray<{
      readonly agentInstanceIdentifier: string;
      readonly displayName: string;
      readonly hierarchyLevel: number;
      readonly parentAgentInstanceIdentifier: string | null;
    }>
  > {
    if (this.stateDirectory === null) return [];
    return await new AgentProfileRegistry({ stateDirectory: this.stateDirectory }).list(
      projectIdentifier,
    );
  }

/**
   * 2026-12-02（S2/S3）：主 Agent 的纯回答落成一条已完成 mission。
   *
   * 不启动 Worker、不调用任何工具；只写 summary + 一条 model-note，
   * 让 GUI 的会话视图能持久显示主 Agent 的直接回答。
   */
  async submitMainAgentReply(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly replyText: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly targetAgentInstanceIdentifier?: string;
    /** R1-a（2026-12-15）：回合中段经 replyToUser 发出的回复，按序落在最终回复之前。 */
    readonly interimReplies?: ReadonlyArray<{
      readonly text: string;
      readonly kind: "answer" | "progress" | "ack";
    }>;
    readonly toolEvents?: ReadonlyArray<{
      readonly toolName: string;
      readonly result: "success" | "error";
      readonly outputSummary: string;
    }>;
  }): Promise<{ readonly missionIdentifier: string; readonly taskIdentifier: string }> {
    return await this.createMainAgentFacet().submitMainAgentReply(input);
  }
  /**
   * 2026-12-02（S2）：主 Agent 只读会话回合。
   * 返回原始回答；是否 delegate 由调用方按约定 JSON 校验，不在此伪造任务。
   */
  async runMainAgentDecision(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly agentInstanceId?: string;
    readonly conversationContext?: string;
    /** R1-a（2026-12-15）：回合中段回复出口（replyToUser 工具的实际投递端）。 */
    readonly onInterimReply?: (reply: {
      readonly text: string;
      readonly kind: "answer" | "progress" | "ack";
    }) => Promise<void>;
    /** R1-b（2026-12-15）：外部取消信号（用户插话抢占）。 */
    readonly cancellationSignal?: AbortSignal;
    /** G4（2026-12-19）：用户插话源（与 cancellationSignal 二选一；异步路径装配）。 */
    readonly interjectionSource?: InterjectionPort;
    /** 分工策略（缺省 main；secondary = 规划下沉「规划者」次级的降级形态）。 */
    readonly planningLayer?: PlanningLayer;
    /** 2026-12-21（V6 验收 P0）：本回合任务级执行根（控制面工具解析用）。 */
    readonly workspaceRootPath?: string;
    /** 长度截断续跑诊断回调。 */
    readonly onLengthContinuationNote?: (note: string) => Promise<void> | void;
  }): Promise<{
    readonly answerText: string;
    readonly toolEvents: ReadonlyArray<{
      readonly toolName: string;
      readonly result: "success" | "error";
      readonly outputSummary: string;
    }>;
  }> {
    return await this.createMainAgentFacet().runMainAgentDecision(input);
  }
  /**
   * 2026-12-03：从本会话的真实 mission 记录构造最近几轮上下文。
   * 主 Agent 决策回合必须看到真实历史，否则“上一个任务是什么”会胡编。
   */
  private async loadConversationContext(
    conversationIdentifier: string | undefined,
    projectIdentifier?: string,
  ): Promise<string | undefined> {
    if (conversationIdentifier === undefined || this.stateDirectory === null) return undefined;
    const missionsDirectory = path.join(this.stateDirectory, "missions");
    let missionDirectories: string[];
    try {
      missionDirectories = await fs.readdir(missionsDirectory);
    } catch {
      return undefined;
    }
    const manifests =
      projectIdentifier === undefined || this.stateDirectory === null
        ? []
        : await new ArtifactManifestStore({ stateDirectory: this.stateDirectory })
            .list(projectIdentifier)
            .catch(() => []);
    const manifestsByMission = new Map(
      manifests
        .filter((manifest) => manifest.sourceMissionIdentifier !== null)
        .map((manifest) => [manifest.sourceMissionIdentifier!, manifest]),
    );
    const turns: Array<{
      missionIdentifier: string;
      role: "main" | "child";
      createdAtIso: string;
      prompt: string;
      reply: string;
      artifact?: {
        artifactIdentifier: string;
        title: string;
        summary: string;
        keyPoints: ReadonlyArray<string>;
        sectionTitles: ReadonlyArray<string>;
      };
    }> = [];
    for (const missionIdentifier of missionDirectories) {
      let summary: Record<string, unknown>;
      try {
        summary = JSON.parse(
          await fs.readFile(
            path.join(missionsDirectory, missionIdentifier, "summary.json"),
            "utf8",
          ),
        ) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (summary["conversationIdentifier"] !== conversationIdentifier) continue;
      /**
       * 2026-12-19（用户实测：新项目的新 Agent 注入旧项目历史）：
       * 会话标识可能跨项目误传（GUI 切到无任务的新项目时残留旧会话标识），
       * 只按会话过滤会把旧项目的 mission 历史带进新项目。
       * 调用方给了项目标识时，summary 显式属于**别的**项目 ⇒ 排除；
       * 缺 projectIdentifier 字段的旧数据按原行为保留（无法归因，不臆断）。
       */
      if (
        projectIdentifier !== undefined &&
        typeof summary["projectIdentifier"] === "string" &&
        summary["projectIdentifier"] !== projectIdentifier
      ) {
        continue;
      }
      const prompt = typeof summary["prompt"] === "string" ? summary["prompt"] : "";
      if (prompt.trim() === "") continue;
      let reply = "";
      try {
        const history = JSON.parse(
          await fs.readFile(
            path.join(this.stateDirectory, "run-history", missionIdentifier + ".json"),
            "utf8",
          ),
        ) as { segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }> };
        for (const segment of history.segments ?? []) {
          for (const event of segment.events ?? []) {
            if (event.kind !== "model-note" || typeof event.payloadJson !== "string") continue;
            try {
              const payload = JSON.parse(event.payloadJson) as { text?: unknown };
              if (typeof payload.text === "string" && payload.text.trim() !== "") {
                reply = payload.text;
              }
            } catch {
              // 单条损坏不阻塞上下文构建
            }
          }
        }
      } catch {
        continue;
      }
      const manifest = manifestsByMission.get(missionIdentifier);
      const role: "main" | "child" = missionIdentifier.startsWith("mission-main-")
        ? "main"
        : "child";
      if (reply.trim() === "" && manifest === undefined) continue;
      turns.push({
        missionIdentifier,
        role,
        createdAtIso: typeof summary["createdAtIso"] === "string" ? summary["createdAtIso"] : "",
        prompt,
        reply,
        ...(manifest === undefined
          ? {}
          : {
              artifact: {
                artifactIdentifier: manifest.artifactIdentifier,
                title: manifest.title,
                summary: manifest.summary,
                keyPoints: manifest.keyPoints,
                sectionTitles: manifest.sections.map((section) => section.title),
              },
            }),
      });
    }
    return formatConversationContext(turns);
  }

  /**
   * 2026-12-02（S2/S3）：分层会话回合。
   *
   * 控制流必须留在核心：UI 只提交用户消息并渲染结果，不解析 delegate JSON、
   * 不决定子任务、不拼汇总文本。
   */
  /**
   * 2026-12-02（S4）：次级规划回合。
   * 只返回校验后的子任务；不直接执行、不伪造工具授权。
   */
  async planSecondaryTasks(input: {
    readonly sessionId: string;
    readonly agentInstanceId: string;
    readonly description: string;
    /**
     * COMM-ENVELOPE P2（2026-12-17）：任务说明的**事实来源**。
     * 主 Agent 决策 JSON 派发 ⇒ 提供方 user 消息加来源头「来自上级 Agent…」；
     * 缺省 ⇒ 按用户直发（原文，与旧行为一致）。
     */
    readonly promptOrigin?: AgentRunPromptOrigin;
  }): Promise<
    ReadonlyArray<{
      readonly description: string;
      readonly targetTertiaryAgentInstanceIdentifier?: string;
      readonly allowedToolNames?: ReadonlyArray<string>;
      readonly thinkingIntensity?: DelegatedThinkingIntensity;
      /** 2026-12-21（V6 P0-3）：子任务执行路径（项目相对目录，边界声明）。 */
      readonly executionPath?: string;
      /** 2026-12-21（V6 P0-3）：子任务可操作文件清单（项目相对路径）。 */
      readonly assignedFileList?: ReadonlyArray<string>;
    }>
  > {
    return await this.createMainAgentFacet().planSecondaryTasks(input);
  }
  /**
   * 2026-12-03：显式管理/通信命令的确定性通道。
   * Provider 不可靠地忽略 tool_choice 时，明确动作不交给模型自由发挥。
   */
  private async tryExplicitMainAgentCommand(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly targetAgentInstanceIdentifier?: string;
  }): Promise<{ readonly kind: "reply"; readonly missionIdentifier: string; readonly taskIdentifier: string; readonly replyText: string } | null> {
    const text = input.prompt;
    const fromAgent = input.targetAgentInstanceIdentifier ?? "main-agent";
    const targetAgentMatch = text.match(/agent-[A-Za-z0-9-]+/i);
    const reply = async (
      replyText: string,
      toolEvents?: ReadonlyArray<{
        readonly toolName: string;
        readonly result: "success" | "error";
        readonly outputSummary: string;
      }>,
    ) => {
      const record = await this.submitMainAgentReply({
        sessionId: input.sessionId,
        prompt: text,
        replyText,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
        ...(toolEvents === undefined ? {} : { toolEvents }),
      });
      return { kind: "reply" as const, ...record, replyText };
    };

    if (/跨项目/.test(text) && targetAgentMatch !== null) {
      const targetProjectMatch = text.match(/project-[A-Za-z0-9-]+/i);
      const targetProjectIdentifier =
        targetProjectMatch?.[0] ?? input.projectIdentifier ?? "";
      const afterColon = text.split(/[：:]/).slice(1).join("：").trim();
      if (targetProjectIdentifier === "" || afterColon === "") {
        return await reply("跨项目发送需要目标项目和正文。");
      }
      const sent = await this.sendCrossProjectMessage({
        sessionId: input.sessionId,
        fromAgentInstanceIdentifier: fromAgent,
        ...(input.projectIdentifier === undefined
          ? {}
          : { fromProjectIdentifier: input.projectIdentifier }),
        targetProjectIdentifier,
        toAgentInstanceIdentifier: targetAgentMatch[0],
        text: afterColon,
      });
      return await reply("已跨项目发送消息 " + sent.messageIdentifier + " 给 " + targetAgentMatch[0] + "。", [
        { toolName: "requestCrossProjectCommunication", result: "success", outputSummary: sent.messageIdentifier },
      ]);
    }
    if (/发送|发给/.test(text) && targetAgentMatch !== null) {
      const afterColon = text.split(/[：:]/).slice(1).join("：").trim();
      const messageText = afterColon === "" ? text : afterColon;
      const sent = await this.sendAgentMessage({
        sessionId: input.sessionId,
        fromAgentInstanceIdentifier: fromAgent,
        toAgentInstanceIdentifier: targetAgentMatch[0],
        text: messageText,
      });
      return await reply("已发送消息 " + sent.messageIdentifier + " 给 " + targetAgentMatch[0] + "。", [
        { toolName: "sendAgentMessage", result: "success", outputSummary: sent.messageIdentifier },
      ]);
    }
    if (/收件箱|读取消息/.test(text)) {
      const inbox = await this.readAgentInbox({
        sessionId: input.sessionId,
        agentInstanceIdentifier: fromAgent,
      });
      return await reply(
        inbox.length === 0
          ? "收件箱为空。"
          : "收件箱共 " + String(inbox.length) + " 条：\n" +
            inbox.map((message) => "- " + message.senderAgentInstanceIdentifier + "：" + message.summary).join("\n"),
      );
    }
    if (/创建|新建|添加/.test(text) && /agent|次级/i.test(text)) {
      const nameMatch = text.match(/(?:名字叫|名称[:：=]?|叫)\s*([^\s，。]+)/);
      const displayName = nameMatch?.[1]?.trim() || "新次级";
      const created = await this.createSecondaryAgentDirect({
        sessionId: input.sessionId,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        parentAgentInstanceIdentifier: fromAgent,
        displayName,
      });
      return await reply("已创建次级 Agent：" + displayName + "（" + created.agentInstanceIdentifier + "）。", [
        { toolName: "createSecondaryAgent", result: "success", outputSummary: created.agentInstanceIdentifier },
      ]);
    }
    if (/移除|删除|移出/.test(text) && targetAgentMatch !== null) {
      await this.removeAgentDirect({
        sessionId: input.sessionId,
        agentInstanceIdentifier: targetAgentMatch[0],
      });
      return await reply("已移出工作流：" + targetAgentMatch[0] + "。", [
        { toolName: "removeSecondaryAgent", result: "success", outputSummary: targetAgentMatch[0] },
      ]);
    }
    if (/列出|哪些|查看/.test(text) && /agent|次级/i.test(text)) {
      const profiles = await this.listAgentProfiles(input.projectIdentifier);
      const listText =
        profiles.length === 0
          ? "项目内没有活跃 Agent。"
          : "项目内 Agent：\n" +
            profiles
              .map((profile) => "- " + profile.displayName + "（L" + String(profile.hierarchyLevel) + "，" + profile.agentInstanceIdentifier + "）")
              .join("\n");
      return await reply(listText, [
        {
          toolName: "listProjectAgents",
          result: "success",
          outputSummary: listText,
        },
      ]);
    }
    return null;
  }
  async submitConversationTurn(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly workspaceRootPath?: string;
    readonly targetAgentInstanceIdentifier?: string;
    readonly targetAgentDisplayName?: string;
    readonly targetAgentHierarchyLevel?: number;
    readonly targetAgentParentIdentifier?: string | null;
    /**
     * P1（2026-12-15，全双工即发即答）：`false` ⇒ 主 Agent 模型回合异步受理——
     * 先落 running 状态的主回合 mission 信封并立即返回 `accepted`，
     * 决策/委派在后台完成后收尾（done + model-note；失败 ⇒ blocked + 失败说明）。
     * 缺省 `true`：保持同步等待回复的既有行为（TUI 等调用方不受影响）。
     */
    readonly waitForReply?: boolean;
  }): Promise<
    | {
        readonly kind: "reply";
        readonly missionIdentifier: string;
        readonly taskIdentifier: string;
        readonly replyText: string;
      }
    | {
        readonly kind: "delegated";
        readonly missionIdentifier: string;
        readonly taskIdentifier: string;
        readonly childMissionIdentifiers: ReadonlyArray<string>;
      }
    | {
        readonly kind: "task";
        readonly missionIdentifier: string | null;
        readonly taskIdentifier: string;
      }
    | {
        readonly kind: "accepted";
        readonly missionIdentifier: string;
        readonly taskIdentifier: string;
      }
  > {
    this.assertOpen();
    this.requireSession(input.sessionId);
    // §13.10 用户授意惯例：即发即弃，不阻塞也不改变会话回合结果。
    void this.recordUserInstructionGuidanceBestEffort(
      input.prompt,
      input.projectIdentifier ?? null,
    ).catch(() => {});
    /**
     * 目标层级优先以核心 AgentProfileRegistry 档案为准（GUI 可能只传目标 id 或传旧层级）；
     * 只有目标是 L1 主 Agent 才走主回合流，L2/L3 等持久个体走 submitTask 由其本人身份执行。
     */
    let targetHierarchyLevel = input.targetAgentHierarchyLevel;
    if (input.targetAgentInstanceIdentifier !== undefined && this.stateDirectory !== null) {
      const targetProfile = await new AgentProfileRegistry({ stateDirectory: this.stateDirectory })
        .get(input.targetAgentInstanceIdentifier)
        .catch(() => null);
      if (targetProfile !== null) targetHierarchyLevel = targetProfile.hierarchyLevel;
    }
    const isMainAgentTarget = targetHierarchyLevel === 1;
    if (!isMainAgentTarget) {
      const submitted = await this.submitTask({
        sessionId: input.sessionId,
        taskIdentifier: "gui-task-" + Date.now().toString(36),
        prompt: input.prompt,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : {
              targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier,
              ...(input.targetAgentDisplayName === undefined
                ? {}
                : { targetAgentDisplayName: input.targetAgentDisplayName }),
              ...(input.targetAgentHierarchyLevel === undefined
                ? {}
                : { targetAgentHierarchyLevel: input.targetAgentHierarchyLevel }),
              ...(input.targetAgentParentIdentifier === undefined
                ? {}
                : { targetAgentParentIdentifier: input.targetAgentParentIdentifier }),
            }),
      });
      return {
        kind: "task",
        missionIdentifier: submitted.missionIdentifier ?? null,
        taskIdentifier: submitted.taskIdentifier,
      };
    }
    const explicitCommand = await this.tryExplicitMainAgentCommand(input);
    if (explicitCommand !== null) return explicitCommand;
    const turnKey = this.mainAgentTurnKey(input);
    const planningLayer = await this.readPlanningLayer(input.projectIdentifier);
    /**
     * P1（2026-12-15，全双工即发即答）：异步受理——同步路径下调用方要等
     * runMainAgentDecision 整轮模型调用跑完（GUI 用户实测：发送后长时间停
     * 「正在处理这条消息…」）。这里先落 running 主回合 mission 信封立即返回；
     * 决策/委派在后台收尾，回复与失败经 run-history 升格为气泡（GUI 轮询对账）。
     *
     * G4（2026-12-19）：同会话已有进行中的回合 ⇒ 话语入队续跑（不抢占）；
     * 无进行中回合 ⇒ 登记新回合（携带本键的插话队列）。
     */
    if (input.waitForReply === false) {
      const inFlight = this.mainAgentTurnsByConversation.get(turnKey);
      if (inFlight !== undefined) {
        /**
         * 回合进行中：话语入队，由工具循环在安全点补进上下文末尾续跑本回合。
         * 返回进行中回合的 mission——该回合的回复会经由同一 mission 的
         * run-history 对账升格为气泡，调用方无需感知差异。
         * 竞态兜底：后台回合若在入队前恰完成并注销，get 已返回 undefined
         * （走下方新回合路径）；入队与回合收尾的「排空 + 注销」同步段互斥，
         * 不存在"入了队却再无人排空"的窗口。
         */
        inFlight.interjectionQueue.enqueue(input.prompt);
        return {
          kind: "accepted",
          missionIdentifier: inFlight.missionIdentifier,
          taskIdentifier: "main-reply-" + inFlight.missionIdentifier,
        };
      }
      const envelope = await this.beginMainAgentTurnMission({
        prompt: input.prompt,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
      });
      const abortController = new AbortController();
      const interjectionQueue = new InterjectionQueue();
      this.mainAgentTurnsByConversation.set(turnKey, {
        abortController,
        missionIdentifier: envelope.missionIdentifier,
        interjectionQueue,
      });
      void this.runMainAgentTurnInBackground(
        input,
        envelope.missionIdentifier,
        turnKey,
        abortController,
        planningLayer,
        interjectionQueue,
      ).catch(() => undefined);
      return {
        kind: "accepted",
        missionIdentifier: envelope.missionIdentifier,
        taskIdentifier: "main-reply-" + envelope.missionIdentifier,
      };
    }
    /**
     * 同步路径（TUI 等）：调用方阻塞等待、无法在本回合内插话，保留 R1-b
     * 抢占语义——先打断同会话残留的后台回合，自身不登记。
     */
    this.abortMainAgentTurn(turnKey);
    const interimReplies: Array<{
      readonly text: string;
      readonly kind: "answer" | "progress" | "ack";
    }> = [];
    const lengthContinuationNotes: string[] = [];
    const conversationContext = await this.loadConversationContext(
      input.conversationIdentifier,
      input.projectIdentifier,
    );
    const decision = await this.runMainAgentDecision({
      sessionId: input.sessionId,
      prompt: input.prompt,
      ...(conversationContext === undefined ? {} : { conversationContext }),
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.workspaceRootPath === undefined
        ? {}
        : { workspaceRootPath: input.workspaceRootPath }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { agentInstanceId: input.targetAgentInstanceIdentifier }),
      planningLayer,
      onInterimReply: async (reply) => {
        interimReplies.push(reply);
      },
      onLengthContinuationNote: (note) => {
        lengthContinuationNotes.push(note);
      },
    });
    const raw = decision.answerText.trim();
    if (raw === "" && decision.toolEvents.length === 0) {
      throw new PublicApplicationError(
        "main-agent-empty-reply",
        "主 Agent 没有返回内容。请重试；若持续为空，请检查当前模型账户是否可用。",
      );
    }
    // 模型跑完工具但未给最终文本时给占位说明，不把工具结果 JSON 原样当作给用户的回复。
    const delegationOutcome = await this.parseAndMaybeRetryMainAgentDelegation({
      raw,
      firstDecision: decision,
      retryDecision: (correctedPrompt) =>
        this.runMainAgentDecision({
          sessionId: input.sessionId,
          prompt: correctedPrompt,
          ...(conversationContext === undefined ? {} : { conversationContext }),
          ...(input.projectIdentifier === undefined
            ? {}
            : { projectIdentifier: input.projectIdentifier }),
          ...(input.workspaceRootPath === undefined
            ? {}
            : { workspaceRootPath: input.workspaceRootPath }),
          ...(input.conversationIdentifier === undefined
            ? {}
            : { conversationIdentifier: input.conversationIdentifier }),
          ...(input.targetAgentInstanceIdentifier === undefined
            ? {}
            : { agentInstanceId: input.targetAgentInstanceIdentifier }),
          planningLayer,
          onLengthContinuationNote: (note) => {
            lengthContinuationNotes.push(note);
          },
        }),
    });
    if (delegationOutcome.groups.length === 0) {
      const plainReplyText =
        raw === ""
          ? "已完成工具调用，详见执行过程。"
          : (delegationOutcome.plainReplyText ?? raw);
      const reply = await this.submitMainAgentReply({
        sessionId: input.sessionId,
        prompt: input.prompt,
        replyText: plainReplyText,
        ...(interimReplies.length === 0 ? {} : { interimReplies }),
        ...(delegationOutcome.toolEvents.length === 0
          ? {}
          : { toolEvents: delegationOutcome.toolEvents }),
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
      });
      if (delegationOutcome.correctionDiagnostic !== null) {
        await this.appendDelegationCorrectionRunHistory(
          reply.missionIdentifier,
          delegationOutcome.correctionDiagnostic,
        );
      }
      for (const note of lengthContinuationNotes) {
        await this.appendLengthContinuationRunHistory(reply.missionIdentifier, note);
      }
      return { kind: "reply", ...reply, replyText: plainReplyText };
    }
    const dispatched = await this.dispatchMainAgentGroups(input, delegationOutcome.groups);
    const summary = await this.submitMainAgentReply({
      sessionId: input.sessionId,
      prompt: input.prompt,
      replyText: dispatched.summaryText,
      ...(interimReplies.length === 0 ? {} : { interimReplies }),
      ...(delegationOutcome.toolEvents.length === 0
        ? {}
        : { toolEvents: delegationOutcome.toolEvents }),
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { agentInstanceId: input.targetAgentInstanceIdentifier }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
    });
    if (delegationOutcome.correctionDiagnostic !== null) {
      await this.appendDelegationCorrectionRunHistory(
        summary.missionIdentifier,
        delegationOutcome.correctionDiagnostic,
      );
    }
    for (const note of lengthContinuationNotes) {
      await this.appendLengthContinuationRunHistory(summary.missionIdentifier, note);
    }
    // 子 mission 在父摘要之前创建，拿到父 mission id 后补登关系并核对一次全终态（含 blocked/failed/cancelled）。
    await this.runtime.controller.registerDelegatedChildrenAndCheckSummary(
      summary.missionIdentifier,
      dispatched.childMissionIdentifiers,
    );
    return {
      kind: "delegated",
      ...summary,
      childMissionIdentifiers: dispatched.childMissionIdentifiers,
    };
  }

  /**
   * 主 Agent 回答里的 delegate JSON 解析（三态）：
   * 非委派 / 解析成功 / 形似委派但解析失败（附原因）。形似判据：含 "decision" 且含 delegate，
   * 或首个非空白字符是 {。JSON 切片由 extractFirstJsonObject 配平提取（不被尾注干扰）。
   */
  private parseMainAgentDelegationGroups(raw: string): MainAgentDelegationParseResult {
    const jsonObjectText = extractFirstJsonObject(raw);
    const looksLikeDelegation =
      raw.trimStart().startsWith("{") ||
      (raw.includes('"decision"') && raw.includes("delegate"));
    if (jsonObjectText === null) {
      return looksLikeDelegation
        ? { kind: "invalid", errorMessage: "未找到完整配平的 JSON 对象（可能未闭合或被截断）" }
        : { kind: "non-delegate" };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonObjectText) as unknown;
    } catch (error) {
      return looksLikeDelegation
        ? {
            kind: "invalid",
            errorMessage: error instanceof Error ? error.message : String(error),
          }
        : { kind: "non-delegate" };
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { kind: "non-delegate" };
    }
    const record = parsed as { decision?: unknown; groups?: unknown };
    if (
      record.decision === "delegate" &&
      Array.isArray(record.groups) &&
      record.groups.length > 0
    ) {
      return { kind: "delegation", groups: record.groups as MainAgentDelegationGroup[] };
    }
    if (record.decision === "delegate") {
      return { kind: "invalid", errorMessage: "decision=delegate 但 groups 缺失、为空或非数组" };
    }
    return { kind: "non-delegate" };
  }

  /**
   * 解析委派结果，若「形似委派但解析失败」则用纠偏提示重跑一次（最多一次）：
   * 重跑成合法委派 ⇒ 照常派发；仍 invalid 或变为非委派 ⇒ 用文本按普通回复处理。
   * 纠偏诊断以 [种类] 前缀记录供 run-history 落盘，绝不作为给用户正文。
   */
  private async parseAndMaybeRetryMainAgentDelegation(input: {
    readonly raw: string;
    readonly firstDecision: {
      readonly toolEvents: ReadonlyArray<{
        readonly toolName: string;
        readonly result: "success" | "error";
        readonly outputSummary: string;
      }>;
    };
    readonly retryDecision: (correctedPrompt: string) => Promise<{
      readonly answerText: string;
      readonly toolEvents: ReadonlyArray<{
        readonly toolName: string;
        readonly result: "success" | "error";
        readonly outputSummary: string;
      }>;
    }>;
  }): Promise<{
    readonly groups: ReadonlyArray<MainAgentDelegationGroup>;
    readonly plainReplyText: string | null;
    readonly toolEvents: ReadonlyArray<{
      readonly toolName: string;
      readonly result: "success" | "error";
      readonly outputSummary: string;
    }>;
    readonly correctionDiagnostic: string | null;
  }> {
    const firstParsed = this.parseMainAgentDelegationGroups(input.raw);
    if (firstParsed.kind === "delegation") {
      return {
        groups: firstParsed.groups,
        plainReplyText: null,
        toolEvents: input.firstDecision.toolEvents,
        correctionDiagnostic: null,
      };
    }
    if (firstParsed.kind === "non-delegate") {
      return {
        groups: [],
        plainReplyText: input.raw,
        toolEvents: input.firstDecision.toolEvents,
        correctionDiagnostic: null,
      };
    }
    const correctedPrompt =
      "请只输出合法 JSON，不要追加任何尾注/标记、不要代码块围栏、不要输出解释散文。" +
      '若需要派发任务，输出 {"decision":"delegate","groups":[{"title":"标题","description":"说明"}]}（groups 非空数组）；若直接回答用户则输出普通自然语言文本。' +
      "\n上一轮解析错误：" +
      firstParsed.errorMessage.slice(0, 200);
    const retryDecision = await input.retryDecision(correctedPrompt);
    const retryRaw = retryDecision.answerText.trim();
    const retryParsed = this.parseMainAgentDelegationGroups(retryRaw);
    const outcomeLabel =
      retryParsed.kind === "delegation"
        ? "纠偏后委派解析成功"
        : retryParsed.kind === "invalid"
          ? "重跑后仍非合法委派，按普通回复处理"
          : "重跑后变为非委派，按普通回复处理";
    const correctionDiagnostic =
      "[委派纠偏] 首次形似委派但解析失败（" +
      firstParsed.errorMessage.slice(0, 120) +
      "），已纠偏重跑 1 次：" +
      outcomeLabel;
    const mergedToolEvents = [...input.firstDecision.toolEvents, ...retryDecision.toolEvents];
    if (retryParsed.kind === "delegation") {
      return {
        groups: retryParsed.groups,
        plainReplyText: null,
        toolEvents: mergedToolEvents,
        correctionDiagnostic,
      };
    }
    return {
      groups: [],
      plainReplyText: retryRaw === "" ? input.raw : retryRaw,
      toolEvents: mergedToolEvents,
      correctionDiagnostic,
    };
  }

  private sharedRunHistoryStore: { baseDirectory: string; store: RunHistoryStore } | null = null;

  /**
   * 复用同一 RunHistoryStore 实例：其串行追加链按实例维护，
   * 每次 new 会让并发 model-note 各自读改写同一 JSON 文件而互相覆盖丢事件。
   */
  private getSharedRunHistoryStore(): RunHistoryStore {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    if (this.sharedRunHistoryStore === null || this.sharedRunHistoryStore.baseDirectory !== this.stateDirectory) {
      this.sharedRunHistoryStore = {
        baseDirectory: this.stateDirectory,
        store: new RunHistoryStore({ baseDirectory: this.stateDirectory }),
      };
    }
    return this.sharedRunHistoryStore.store;
  }

  /** 纠偏诊断只写 run-history（方括号前缀留在执行过程组，不升格为气泡）。 */
  private async appendDelegationCorrectionRunHistory(
    missionIdentifier: string,
    diagnosticText: string,
  ): Promise<void> {
    if (this.stateDirectory === null) return;
    await this.getSharedRunHistoryStore()
      .appendEvent({
        missionIdentifier,
        event: {
          eventIdentifier:
            "delegation-correction:" + missionIdentifier + ":" + String(Date.now()),
          kind: "model-note",
          recordedAtIso: new Date().toISOString(),
          payloadJson: JSON.stringify({ text: diagnosticText }),
        },
      })
      .catch(() => undefined);
  }

  private lengthContinuationNoteSequence = 0;

  private async appendLengthContinuationRunHistory(
    missionIdentifier: string,
    noteText: string,
  ): Promise<void> {
    if (this.stateDirectory === null) return;
    this.lengthContinuationNoteSequence += 1;
    const nowIso = new Date().toISOString();
    await this.getSharedRunHistoryStore()
      .appendEvent({
        missionIdentifier,
        event: {
          eventIdentifier:
            "length-continuation:" +
            missionIdentifier +
            ":" +
            nowIso +
            ":" +
            String(this.lengthContinuationNoteSequence),
          kind: "model-note",
          recordedAtIso: nowIso,
          payloadJson: JSON.stringify({ text: noteText }),
        },
      })
      .catch(() => undefined);
  }

  /**
   * 委派派发（同步/异步共用）：逐组建子任务（有次级 ⇒ 先规划再直达 Worker），
   * 返回汇报文案与子 mission 清单；mission 落盘由调用方按自己的节奏收尾。
   */
  private async dispatchMainAgentGroups(
    input: {
      readonly sessionId: string;
      readonly projectIdentifier?: string;
      readonly conversationIdentifier?: string;
      readonly workspaceRootPath?: string;
      readonly targetAgentInstanceIdentifier?: string;
    },
    groups: ReadonlyArray<{
      title?: unknown;
      description?: unknown;
      targetSecondary?: unknown;
      executionPath?: unknown;
      assignedFileList?: unknown;
    }>,
  ): Promise<{
    readonly summaryText: string;
    readonly childMissionIdentifiers: ReadonlyArray<string>;
  }> {
    const childMissionIdentifiers: string[] = [];
    const missingBoundaryGroupLabels: string[] = [];
    const recordMissingBoundaryHistory = async (
      missionIds: ReadonlyArray<string>,
      groupLabel: string,
    ): Promise<void> => {
      if (this.stateDirectory === null || missionIds.length === 0) return;
      const store = this.getSharedRunHistoryStore();
      for (const missionIdentifier of missionIds) {
        await store
          .appendEvent({
            missionIdentifier,
            event: {
              eventIdentifier: "boundary-warning:" + missionIdentifier + ":" + String(Date.now()),
              kind: "model-note",
              recordedAtIso: new Date().toISOString(),
              // 方括号前缀留在「执行过程」组，不升格为假回复，但记录可检索。
              payloadJson: JSON.stringify({
                text:
                  "[边界告警] 任务组「" +
                  groupLabel +
                  "」未给文件边界清单（assignedFileList），已按无边界执行，建议补充",
              }),
            },
          })
          .catch(() => undefined);
      }
    };
    /**
     * 2026-12-19（用户实测：云之把任务委派给自己）：自我委派兜底拒收计数。
     * listProjectAgents 已排除调用者自身，这里防模型编造/旧会话缓存的自身标识。
     */
    let invalidSelfDelegationCount = 0;
    const delegatorIdentifier =
      input.targetAgentInstanceIdentifier ?? this.runtime.mainAgentInstanceId;
    /**
     * COMM-ENVELOPE P0（2026-12-17）：这里创建的子 mission 全部来自主 Agent 的
     * 决策 JSON 派发 —— prompt 是上级扩充后的指令，绝不是用户本人输入，
     * 来源必须如实落盘（否则呈现层渲染成「用户发送」）。
     *
     * 2026-12-21（V6 P0-2）：来源个体必须是**真实派发者**（持久 L1 实例），
     * 此前硬编码 mainAgentInstanceId，记录里的派发方与真实主 Agent 脱节。
     */
    const delegationOrigin: MissionOrigin = {
      kind: "agent-delegation",
      agentInstanceId: delegatorIdentifier,
    };
    /** V6 P0-2：次级规划失败必须可见，不静默降级为直达 Worker。 */
    let planningFailureNote: string | null = null;
    for (const group of groups) {
      const groupPrompt =
        (typeof group.description === "string" && group.description.trim() !== ""
          ? group.description
          : typeof group.title === "string" && group.title.trim() !== ""
            ? group.title
            : "") || "";
      if (groupPrompt === "") continue;
      const targetSecondary =
        typeof group.targetSecondary === "string" && group.targetSecondary.trim() !== ""
          ? group.targetSecondary.trim()
          : null;
      /**
       * 2026-12-21（V7-4）：组级可选边界声明（主 Agent 粗粒度划定）。
       * 正式边界由次级规划产出；这里只作为规划失败直达兜底时的下限。
       */
      const groupAssignedFileList = Array.isArray(group.assignedFileList)
        ? group.assignedFileList.filter(
            (member): member is string =>
              typeof member === "string" && member.trim() !== "",
          )
        : undefined;
      const groupExecutionPath =
        typeof group.executionPath === "string" && group.executionPath.trim() !== ""
          ? group.executionPath.trim()
          : undefined;
      if (targetSecondary !== null) {
        if (targetSecondary === delegatorIdentifier) {
          /** 自我委派：不投递、不静默改为直接执行，如实汇总告知用户。 */
          invalidSelfDelegationCount += 1;
          continue;
        }
        const planned = await this.planSecondaryTasks({
          sessionId: input.sessionId,
          agentInstanceId: targetSecondary,
          description: groupPrompt,
          /** COMM-ENVELOPE P2：本说明来自主 Agent 决策派发，来源如实标注。 */
          promptOrigin: {
            kind: "agent",
            label: delegatorIdentifier,
          },
        }).catch((error: unknown) => {
          planningFailureNote =
            "次级 Agent「" + targetSecondary + "」规划失败（" +
            (error instanceof Error ? error.message : String(error)) +
            "），其任务组已按原始说明直接下派；请检查该次级 Agent 的模型可用性。";
          return [];
        });
        if (planned.length > 0) {
          const createdInGroupIds: string[] = [];
          let hasMergedListInGroup = false;
          for (const plannedTask of planned) {
            // 次级规划漏写清单/目录时用组级边界兜底；次级显式给出时优先用次级的。
            const effectiveAssignedFileList =
              plannedTask.assignedFileList !== undefined &&
              plannedTask.assignedFileList.length > 0
                ? plannedTask.assignedFileList
                : groupAssignedFileList;
            const effectiveExecutionPath =
              plannedTask.executionPath !== undefined &&
              plannedTask.executionPath.trim() !== ""
                ? plannedTask.executionPath.trim()
                : groupExecutionPath;
            if (
              effectiveAssignedFileList !== undefined &&
              effectiveAssignedFileList.length > 0
            ) {
              hasMergedListInGroup = true;
            }
            const plannedChild = await this.submitTask({
              sessionId: input.sessionId,
              taskIdentifier:
                "gui-plan-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
              prompt: plannedTask.description,
              /**
               * 2026-12-14（P1）：次级规划的授权**直达**三级 Worker；
               * 次级未给授权时 fail-closed 到只读白名单，不再静默放开全部工具。
               */
              allowedToolNames:
                plannedTask.allowedToolNames ??
                toolNamesAllowedByDefault(new PermissionCapabilityCatalog(), "assist"),
              ...(plannedTask.thinkingIntensity === undefined
                ? {}
                : { thinkingIntensity: plannedTask.thinkingIntensity }),
              ...(input.projectIdentifier === undefined
                ? {}
                : { projectIdentifier: input.projectIdentifier }),
              ...(input.conversationIdentifier === undefined
                ? {}
                : { conversationIdentifier: input.conversationIdentifier }),
              ...(input.workspaceRootPath === undefined
                ? {}
                : { workspaceRootPath: input.workspaceRootPath }),
              ...(plannedTask.targetTertiaryAgentInstanceIdentifier === undefined
                ? {}
                : {
                    targetAgentInstanceIdentifier:
                      plannedTask.targetTertiaryAgentInstanceIdentifier,
                  }),
              /** V6 P0-2：子任务的责任次级登记为真实持久 L2，不造虚拟身份。 */
              responsibleSecondaryAgentInstanceId: targetSecondary,
              /** 次级划定的执行边界（缺省回退组级）随任务落盘并传至 central task 种子。 */
              ...(effectiveAssignedFileList === undefined || effectiveAssignedFileList.length === 0
                ? {}
                : { assignedFileList: effectiveAssignedFileList }),
              ...(effectiveExecutionPath === undefined
                ? {}
                : { executionPath: effectiveExecutionPath }),
              origin: delegationOrigin,
            });
            if (plannedChild.missionIdentifier) {
              childMissionIdentifiers.push(plannedChild.missionIdentifier);
              createdInGroupIds.push(plannedChild.missionIdentifier);
            }
          }
          if (!hasMergedListInGroup) {
            missingBoundaryGroupLabels.push(
              typeof group.title === "string" && group.title.trim() !== ""
                ? group.title.trim()
                : groupPrompt.slice(0, 24),
            );
            await recordMissingBoundaryHistory(
              createdInGroupIds,
              missingBoundaryGroupLabels.at(-1) as string,
            );
          }
          continue;
        }
      }
      const child = await this.submitTask({
        sessionId: input.sessionId,
        taskIdentifier:
          "gui-group-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 6),
        prompt: groupPrompt,
        origin: delegationOrigin,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
        /** V6 P0-2：直达兜底同样登记真实责任次级（若该组指定了次级）。 */
        ...(targetSecondary === null
          ? {}
          : { responsibleSecondaryAgentInstanceId: targetSecondary }),
        /**
         * 2026-12-21（V7-3）：指定了次级的任务组必须**以该次级身份执行**，
         * 而不是落成无身份的 legacy L3 Worker。目标为持久 L2 时 Worker 带
         * L2 身份档案（hierarchyLevel=2），自动获得 agent_delegate/spawn/manage
         * 委托三件套 + 只读工具面（isDelegatingLayer），
         * 由它亲自拆解并向三级派发 —— 这正是「次级不亲自执行」的设计路径。
         */
        ...(targetSecondary === null
          ? {}
          : { targetAgentInstanceIdentifier: targetSecondary }),
        /** V7-4：组级边界声明作为直达兜底下限（次级规划成功时逐项回退合并）。 */
        ...(groupAssignedFileList === undefined || groupAssignedFileList.length === 0
          ? {}
          : { assignedFileList: groupAssignedFileList }),
        ...(groupExecutionPath === undefined
          ? {}
          : { executionPath: groupExecutionPath }),
      });
      if (child.missionIdentifier) childMissionIdentifiers.push(child.missionIdentifier);
      if (groupAssignedFileList === undefined || groupAssignedFileList.length === 0) {
        const missingLabel =
          typeof group.title === "string" && group.title.trim() !== ""
            ? group.title.trim()
            : groupPrompt.slice(0, 24);
        missingBoundaryGroupLabels.push(missingLabel);
        if (child.missionIdentifier !== null && child.missionIdentifier !== undefined) {
          await recordMissingBoundaryHistory([child.missionIdentifier], missingLabel);
        }
      }
    }
    const groupTitles = groups
      .map((group) =>
        typeof group.title === "string" && group.title.trim() !== ""
          ? group.title.trim()
          : "任务组",
      )
      .filter((title) => title !== "任务组");
    const summaryText =
      "已安排 " + String(childMissionIdentifiers.length) + " 个任务组，正在并行处理。\n" +
      (groupTitles.length > 0
        ? groupTitles.map((title) => "- " + title).join("\n") + "\n"
        : "") +
      (invalidSelfDelegationCount > 0
        ? "另有 " +
          String(invalidSelfDelegationCount) +
          " 个任务组的委派目标无效（不能把任务委派给自己），未予执行；请让我先创建次级 Agent 承接。\n"
        : "") +
      (planningFailureNote === null ? "" : planningFailureNote + "\n") +
      (missingBoundaryGroupLabels.length === 0
        ? ""
        : "提醒：" +
          String(missingBoundaryGroupLabels.length) +
          " 个任务组未给文件边界清单（assignedFileList），已按无边界执行，建议补充（组：" +
          missingBoundaryGroupLabels.join("、") +
          "）。\n") +
      "完成后我会汇报结果和需要你决定的问题。";
    return { summaryText, childMissionIdentifiers };
  }

  /**
   * P1（2026-12-15）：异步受理的主回合 mission 信封——先落 running，
   * 让 GUI 立即拿到 missionIdentifier 关联用户消息并开始对账轮询。
   */
  private async beginMainAgentTurnMission(input: {
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly targetAgentInstanceIdentifier?: string;
    readonly workspaceRootPath?: string;
  }): Promise<{ readonly missionIdentifier: string }> {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError("missing-state-directory", "未配置状态目录");
    }
    const { randomUUID } = await import("node:crypto");
    const { writeAtomicJson } = await import("./infra/atomic-json.js");
    const missionIdentifier = "mission-main-" + randomUUID().slice(0, 8);
    const nowIso = new Date().toISOString();
    const missionDirectory = path.join(this.stateDirectory, "missions", missionIdentifier);
    await fs.mkdir(missionDirectory, { recursive: true });
    await writeAtomicJson(path.join(missionDirectory, "summary.json"), {
      schemaVersion: 1,
      missionId: missionIdentifier,
      mode: "assist",
      prompt: input.prompt,
      createdAtIso: nowIso,
      status: "running",
      statusUpdatedAtIso: nowIso,
      /** COMM-ENVELOPE P0：主回合 mission 的 prompt 就是用户原文，来源显式落盘。 */
      origin: { kind: "user" },
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.targetAgentInstanceIdentifier === undefined
        ? {}
        : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
      ...(input.workspaceRootPath !== undefined && input.workspaceRootPath.trim() !== ""
        ? { workspaceRootPath: input.workspaceRootPath }
        : {}),
      taskPlanningOutcome: "legacy-single-node",
    });
    return { missionIdentifier };
  }

  /** 异步主回合成功收尾：mission 置 done，工具事件与回复文本落 run-history（升格气泡的数据源）。 */
  private async completeMainAgentTurnMission(input: {
    readonly missionIdentifier: string;
    readonly replyText: string;
    readonly toolEvents: ReadonlyArray<{
      readonly toolName: string;
      readonly result: "success" | "error";
      readonly outputSummary: string;
    }>;
  }): Promise<void> {
    if (this.stateDirectory === null) return;
    const { writeAtomicJson } = await import("./infra/atomic-json.js");
    const missionDirectory = path.join(this.stateDirectory, "missions", input.missionIdentifier);
    const summaryPath = path.join(missionDirectory, "summary.json");
    const nowIso = new Date().toISOString();
    let summary: Record<string, unknown>;
    try {
      summary = JSON.parse(await fs.readFile(summaryPath, "utf8")) as Record<string, unknown>;
    } catch {
      return;
    }
    /**
     * 2026-12-15（R1-b 测试实测竞态）：**先落 run-history，再置终态**。
     * 消费方（GUI 对账/测试轮询）以 summary 终态为"可读"信号；
     * 先写摘要会出现"终态可见但历史未落"的窗口。
     */
    const historyStore = this.getSharedRunHistoryStore();
    for (const toolEvent of input.toolEvents) {
      await historyStore.appendEvent({
        missionIdentifier: input.missionIdentifier,
        event: {
          eventIdentifier:
            "main-tool:" + input.missionIdentifier + ":" + toolEvent.toolName + ":" + nowIso,
          kind: toolEvent.result === "success" ? "tool-call" : "tool-failure",
          recordedAtIso: nowIso,
          payloadJson: JSON.stringify(
            toolEvent.result === "success"
              ? { toolName: toolEvent.toolName, outputText: toolEvent.outputSummary }
              : { toolName: toolEvent.toolName, failureReason: toolEvent.outputSummary },
          ),
        },
      });
    }
    await historyStore.appendEvent({
      missionIdentifier: input.missionIdentifier,
      event: {
        eventIdentifier: "main-reply:" + input.missionIdentifier + ":" + nowIso,
        kind: "model-note",
        recordedAtIso: nowIso,
        payloadJson: JSON.stringify({ text: input.replyText }),
      },
    });
    await writeAtomicJson(summaryPath, {
      ...summary,
      status: "done",
      statusUpdatedAtIso: nowIso,
    });
    // summary 已落 done（run-history 先于 summary 落盘）后发布主回合终态事件，供订阅方触发对账。
    this.emit({
      eventType: "main-turn-finished",
      missionIdentifier: input.missionIdentifier,
      status: "done",
      revision: 1,
      idempotencyId: this.nextEventIdempotencyId(),
    });
  }

  /**
   * 异步主回合失败收尾：mission 置 blocked + 失败说明落 model-note。
   * 文案**不带 [种类] 前缀**——升格契约把前缀条目留在「执行过程」组，
   * 失败必须作为正文气泡如实呈递给用户（2026-12-15 用户实测：两次发送静默 blocked）。
   */
  private async failMainAgentTurnMission(
    missionIdentifier: string,
    error: unknown,
  ): Promise<void> {
    if (this.stateDirectory === null) return;
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 300);
    const { writeAtomicJson } = await import("./infra/atomic-json.js");
    const missionDirectory = path.join(this.stateDirectory, "missions", missionIdentifier);
    const summaryPath = path.join(missionDirectory, "summary.json");
    const nowIso = new Date().toISOString();
    let summary: Record<string, unknown>;
    try {
      summary = JSON.parse(await fs.readFile(summaryPath, "utf8")) as Record<string, unknown>;
    } catch {
      return;
    }
    /** 与 done 收尾同一纪律：先落历史，再置终态（消费方以终态为可读信号）。 */
    await this.getSharedRunHistoryStore().appendEvent({
      missionIdentifier,
      event: {
        eventIdentifier: "main-reply-failed:" + missionIdentifier + ":" + nowIso,
        kind: "model-note",
        recordedAtIso: nowIso,
        payloadJson: JSON.stringify({
          text: "主 Agent 应答失败：" + reason + "。这条消息未得到有效处理，请重发。",
        }),
      },
    });
    await writeAtomicJson(summaryPath, {
      ...summary,
      status: "blocked",
      statusUpdatedAtIso: nowIso,
    });
    // 先落 run-history 与 blocked summary，再发 blocked 终态事件（与 done 收尾同一可读信号纪律）。
    this.emit({
      eventType: "main-turn-finished",
      missionIdentifier,
      status: "blocked",
      revision: 1,
      idempotencyId: this.nextEventIdempotencyId(),
    });
  }

  /** R1-b：主回合注册表键 —— 会话优先，缺省回落到项目/全局，保证同会话串行。 */
  private mainAgentTurnKey(input: {
    readonly conversationIdentifier?: string;
    readonly projectIdentifier?: string;
  }): string {
    return input.conversationIdentifier ?? "project:" + (input.projectIdentifier ?? "default");
  }

  /**
   * R1-b：抢占同键进行中的旧回合（abort 由后台体感知并做打断收尾）。
   * G4 后仅同步路径使用（异步路径改为插话入队续跑，见注册表注释）。
   */
  private abortMainAgentTurn(turnKey: string): void {
    const registered = this.mainAgentTurnsByConversation.get(turnKey);
    if (registered === undefined) return;
    this.mainAgentTurnsByConversation.delete(turnKey);
    registered.abortController.abort();
  }

  /** 分工策略读取：缺省/异常都回落 main（设置缺失不阻塞会话）。 */
  private async readPlanningLayer(projectIdentifier: string | undefined): Promise<PlanningLayer> {
    if (projectIdentifier === undefined || this.stateDirectory === null) return "main";
    return await new ProjectSettingsStore({
      stateDirectory: this.stateDirectory,
      projectIdentifier,
    })
      .read()
      .then((snapshot) => snapshot.planningLayer)
      .catch(() => "main");
  }

  /**
   * R1-b 打断收尾：mission 置 blocked + 「[打断]」前缀 model-note。
   * 前缀条目按升格契约留在「执行过程」组，**不产生用户气泡**——
   * 用户已经发了新消息，旧回合的"被打断"不该刷屏。
   */
  private async interruptMainAgentTurnMission(missionIdentifier: string): Promise<void> {
    if (this.stateDirectory === null) return;
    const { writeAtomicJson } = await import("./infra/atomic-json.js");
    const missionDirectory = path.join(this.stateDirectory, "missions", missionIdentifier);
    const summaryPath = path.join(missionDirectory, "summary.json");
    const nowIso = new Date().toISOString();
    let summary: Record<string, unknown>;
    try {
      summary = JSON.parse(await fs.readFile(summaryPath, "utf8")) as Record<string, unknown>;
    } catch {
      return;
    }
    /** 与 done/失败收尾同一纪律：先落历史，再置终态。 */
    await this.getSharedRunHistoryStore().appendEvent({
      missionIdentifier,
      event: {
        eventIdentifier: "main-reply-interrupted:" + missionIdentifier + ":" + nowIso,
        kind: "model-note",
        recordedAtIso: nowIso,
        payloadJson: JSON.stringify({
          text: "[打断] 该回合被新消息打断，未产出回复。",
        }),
      },
    });
    await writeAtomicJson(summaryPath, {
      ...summary,
      status: "blocked",
      statusUpdatedAtIso: nowIso,
    });
  }

  /**
   * 异步主回合后台体（G4 接力循环）：跑当前回合 → 排空插话队列 →
   * 队列非空则另起后续回合（新 mission 信封）继续，直到队列排空。
   * 「排空 → 注销/换棒」在同一条同步段内完成，与用户入队路径天然互斥，
   * 保证任何时刻入队的插话要么被本循环排空、要么由新回合路径兜底，绝不丢失。
   */
  private async runMainAgentTurnInBackground(
    input: {
      readonly sessionId: string;
      readonly prompt: string;
      readonly projectIdentifier?: string;
      readonly conversationIdentifier?: string;
      readonly workspaceRootPath?: string;
      readonly targetAgentInstanceIdentifier?: string;
    },
    missionIdentifier: string,
    turnKey: string,
    abortController: AbortController,
    planningLayer: PlanningLayer,
    interjectionQueue: InterjectionQueue,
  ): Promise<void> {
    let activeMissionIdentifier = missionIdentifier;
    let activePrompt = input.prompt;
    for (;;) {
      await this.runOneMainAgentTurn(
        input,
        activePrompt,
        activeMissionIdentifier,
        abortController,
        planningLayer,
        interjectionQueue,
      );
      /**
       * G4：回合收尾时队列仍非空 ⇒ 插话在回合结束后（或最后一次模型调用
       * 安全点之后）到达，本回合已没有注入机会；另起后续回合处理。
       * 被抢占（abort）时不再接力——抢占方（同步路径）已自带新话语。
       */
      const followUp = interjectionQueue.drainPendingInterjections();
      if (followUp.length === 0 || abortController.signal.aborted) {
        /** 只注销"自己"的登记；被抢占后注册表里已是新回合，不得误删。 */
        const registered = this.mainAgentTurnsByConversation.get(turnKey);
        if (registered?.missionIdentifier === activeMissionIdentifier) {
          this.mainAgentTurnsByConversation.delete(turnKey);
        }
        return;
      }
      activePrompt = followUp.join("\n");
      const envelope = await this.beginMainAgentTurnMission({
        prompt: activePrompt,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
      });
      activeMissionIdentifier = envelope.missionIdentifier;
      /**
       * 换棒：注册表指向后续回合（同一队列与同一 abortController）。
       * 换棒 await 期间新到达的插话仍入同一队列，由下一迭代收尾排空。
       */
      this.mainAgentTurnsByConversation.set(turnKey, {
        abortController,
        missionIdentifier: activeMissionIdentifier,
        interjectionQueue,
      });
    }
  }

  /** 单回合体：决策 → 回复/委派 → 收尾；任何异常都如实落到 mission，绝不静默。 */
  private async runOneMainAgentTurn(
    input: {
      readonly sessionId: string;
      readonly projectIdentifier?: string;
      readonly conversationIdentifier?: string;
      readonly workspaceRootPath?: string;
      readonly targetAgentInstanceIdentifier?: string;
    },
    prompt: string,
    missionIdentifier: string,
    abortController: AbortController,
    planningLayer: PlanningLayer,
    interjectionQueue: InterjectionQueue,
  ): Promise<void> {
    let interimSequence = 0;
    try {
      const conversationContext = await this.loadConversationContext(
        input.conversationIdentifier,
        input.projectIdentifier,
      );
      const decision = await this.runMainAgentDecision({
        sessionId: input.sessionId,
        prompt,
        ...(conversationContext === undefined ? {} : { conversationContext }),
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.workspaceRootPath === undefined
          ? {}
          : { workspaceRootPath: input.workspaceRootPath }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { agentInstanceId: input.targetAgentInstanceIdentifier }),
        planningLayer,
        cancellationSignal: abortController.signal,
        onLengthContinuationNote: (note) =>
          this.appendLengthContinuationRunHistory(missionIdentifier, note),
        /** G4：插话源——回合进行中的用户话语在模型调用前安全点补入上下文末尾。 */
        interjectionSource: interjectionQueue,
        /**
         * R1-a：replyToUser 的投递端 —— 中途回复**立即**落 run-history，
         * GUI 轮询对账后即升格为气泡，不等回合末。
         */
        onInterimReply: async (reply) => {
          if (this.stateDirectory === null) return;
          interimSequence += 1;
          const nowIso = new Date().toISOString();
          await this.getSharedRunHistoryStore().appendEvent({
            missionIdentifier,
            event: {
              eventIdentifier:
                "main-interim:" + missionIdentifier + ":" + nowIso + ":" + interimSequence,
              kind: "model-note",
              recordedAtIso: nowIso,
              payloadJson: JSON.stringify({
                text: reply.text,
                kind: reply.kind,
                interim: true,
              }),
            },
          });
        },
      });
      /** 决策期间插话已到达：回复作废走打断收尾（用户已有新回合，不出气泡）。 */
      if (abortController.signal.aborted) {
        await this.interruptMainAgentTurnMission(missionIdentifier);
        return;
      }
      const raw = decision.answerText.trim();
      if (raw === "" && decision.toolEvents.length === 0) {
        throw new PublicApplicationError(
          "main-agent-empty-reply",
          "主 Agent 没有返回内容。请重试；若持续为空，请检查当前模型账户是否可用。",
        );
      }
      const delegationOutcome = await this.parseAndMaybeRetryMainAgentDelegation({
        raw,
        firstDecision: decision,
        retryDecision: (correctedPrompt) =>
          this.runMainAgentDecision({
            sessionId: input.sessionId,
            prompt: correctedPrompt,
            ...(conversationContext === undefined ? {} : { conversationContext }),
            ...(input.projectIdentifier === undefined
              ? {}
              : { projectIdentifier: input.projectIdentifier }),
            ...(input.workspaceRootPath === undefined
              ? {}
              : { workspaceRootPath: input.workspaceRootPath }),
            ...(input.conversationIdentifier === undefined
              ? {}
              : { conversationIdentifier: input.conversationIdentifier }),
            ...(input.targetAgentInstanceIdentifier === undefined
              ? {}
              : { agentInstanceId: input.targetAgentInstanceIdentifier }),
            planningLayer,
            cancellationSignal: abortController.signal,
            onLengthContinuationNote: (note) =>
              this.appendLengthContinuationRunHistory(missionIdentifier, note),
          }),
      });
      const groups = delegationOutcome.groups;
      const dispatched =
        groups.length === 0
          ? null
          : await this.dispatchMainAgentGroups(input, groups);
      const replyText =
        dispatched !== null
          ? dispatched.summaryText
          : raw === ""
            ? "已完成工具调用，详见执行过程。"
            : (delegationOutcome.plainReplyText ?? raw);
      if (abortController.signal.aborted) {
        await this.interruptMainAgentTurnMission(missionIdentifier);
        return;
      }
      await this.completeMainAgentTurnMission({
        missionIdentifier,
        replyText,
        toolEvents: delegationOutcome.toolEvents,
      });
      if (delegationOutcome.correctionDiagnostic !== null) {
        await this.appendDelegationCorrectionRunHistory(
          missionIdentifier,
          delegationOutcome.correctionDiagnostic,
        );
      }
      if (dispatched !== null) {
        // 委派子任务全部终态（含 blocked/failed/cancelled）后唤醒主 Agent 汇总；先落父 done 再核对。
        await this.runtime.controller.registerDelegatedChildrenAndCheckSummary(
          missionIdentifier,
          dispatched.childMissionIdentifiers,
        );
      }
    } catch (error) {
      if (abortController.signal.aborted) {
        await this.interruptMainAgentTurnMission(missionIdentifier).catch(() => undefined);
      } else {
        await this.failMainAgentTurnMission(missionIdentifier, error).catch(() => undefined);
      }
    }
  }
  async submitTask(input: {
    sessionId: string;
    taskIdentifier: string;
    prompt: string;
    idempotencyKey?: string;
    /**
     * 可选：把本次任务归属到指定项目（GUI 多项目场景）。
     * 缺省时沿用运行时登记的 `registeredProjectRoots[0]`（行为不变）。
     */
    projectIdentifier?: string;
    /** 2026-12-03：把子任务归入同一个会话，便于合并显示过程。 */
    conversationIdentifier?: string;
    /**
     * 可选：本任务的执行根（GUI 多项目）。
     * 给出时工具只能在该目录内读写；缺省沿用运行时登记的工作区（旧行为不变）。
     * 必须是**已存在的绝对目录**（fail-closed）。
     */
    workspaceRootPath?: string;
    /**
     * 可选：指定执行该任务的 Agent 实例（GUI 投递目标）。
     * 必须是核心登记里**存在且未回收**的 Agent；否则 fail-closed。
     */
    targetAgentInstanceIdentifier?: string;
    /** 2026-12-02：GUI 已知的 Agent 显示名/层级/上级（仅用于对话提示词）。 */
    targetAgentDisplayName?: string;
    targetAgentHierarchyLevel?: number;
    targetAgentParentIdentifier?: string | null;
    /**
     * 2026-12-14（P1 工具授权接线）：上级授予目标 Agent 的工具白名单。
     * 给出时目标 Worker 只暴露这些工具（编排器再与真实工具表求交）；
     * 缺省保持旧行为（不收窄），仅委托/规划链路应显式传入。
     */
    allowedToolNames?: ReadonlyArray<string>;
    /** 2026-12-15（P4）：上级自分配的思考强度（缺省 standard）。 */
    thinkingIntensity?: DelegatedThinkingIntensity;
    /**
     * R81（2026-10-31）：本次 mission **归属的目标**（创建时绑定）。
     *
     * 门禁在 mission 启动时评估，因此必须在创建时绑定；目标不存在 ⇒ 提交失败。
     */
    goalIdentifier?: string;
    /**
     * COMM-ENVELOPE P0（2026-12-17）：mission 真实来源（事实身份）。
     * 仅委派链路（主 Agent 决策 JSON 派发）显式传 `agent-delegation`；
     * 真实用户通道缺省（控制器按 user 落盘）。
     */
    origin?: MissionOrigin;
    /** 2026-12-21（V6 P0-2）：真实责任次级（持久 L2）；缺省生成虚拟身份。 */
    responsibleSecondaryAgentInstanceId?: string;
    /** 2026-12-21（V6 P0-3）：三级执行者的分配文件清单（项目相对路径）。 */
    assignedFileList?: ReadonlyArray<string>;
    /** 允许写入的项目相对目录（随 mission 落 central task 种子 executionPath）。 */
    executionPath?: string;
  }): Promise<PublicTaskResult> {
    /** MISSION-WRITE-01 切片 3/4：编排已迁到 MissionSubmissionService（状态经端口注入）。 */
    let resolvedInput = input;
    if (input.targetAgentInstanceIdentifier !== undefined && this.stateDirectory !== null) {
      const profile = await new AgentProfileRegistry({ stateDirectory: this.stateDirectory })
        .get(input.targetAgentInstanceIdentifier)
        .catch(() => null);
      if (profile !== null) {
        resolvedInput = {
          ...input,
          targetAgentDisplayName: profile.displayName,
          targetAgentHierarchyLevel: profile.hierarchyLevel,
          targetAgentParentIdentifier: profile.parentAgentInstanceIdentifier,
          /**
           * 用户直发给持久 L2/L3（或明确指定了 L2/L3 责任者）时，责任次级默认取该真实目标 id，
           * 避免控制器只收到 targetAgentInstanceIdentifier 而生成虚拟 `secondary:mission-*`。
           */
          ...(input.responsibleSecondaryAgentInstanceId === undefined &&
          profile.hierarchyLevel >= 2 &&
          profile.hierarchyLevel <= 3
            ? { responsibleSecondaryAgentInstanceId: input.targetAgentInstanceIdentifier }
            : {}),
        };
      }
    }
    return await this.getMissionSubmissionService().submitTask(resolvedInput);
  }

  /**
   * 监控投递 agent 回灌（2026-12-14 P2，气泡内容规范）：
   * delivery.mode="agent" 的时序触发器成功结果经此入口提交一个 agent 回合 ——
   * 监控结果先经 agent 可见并处理，是否汇报由 agent 判断
   * （项目相关 + 经 agent 处理 + 需告知 ⇒ 气泡）。专用系统会话懒建复用。
   */
  async deliverMonitoringAgentTurn(input: {
    readonly projectIdentifier: string;
    readonly agentInstanceId: string | null;
    readonly prompt: string;
    readonly idempotencyKey: string;
  }): Promise<void> {
    const sessionId = "monitoring-delivery";
    if (!this.sessionStates.has(sessionId)) {
      this.createSession({ sessionId, mode: this.runtime.controller.getCurrentMode() });
    }
    const monitoringWorkspaceRoot = await this.resolveProjectWorkspaceRootPath(
      input.projectIdentifier,
    );
    await this.submitTask({
      sessionId,
      taskIdentifier:
        "monitoring-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
      prompt: input.prompt,
      projectIdentifier: input.projectIdentifier,
      ...(monitoringWorkspaceRoot !== undefined
        ? { workspaceRootPath: monitoringWorkspaceRoot }
        : {}),
      ...(input.agentInstanceId === null
        ? {}
        : { targetAgentInstanceIdentifier: input.agentInstanceId }),
      idempotencyKey: input.idempotencyKey,
    });
  }

  /**
   * 13.8（2026-12-22，B 模式）：主回合子任务组全终态 ⇒ 唤醒主 Agent 做一次汇总回复。
   * 走异步主回合（waitForReply:false）：回复经 run-history 对账升格为气泡。
   */
  async deliverMainAgentCompletionSummary(input: {
    readonly parentMissionIdentifier: string;
    readonly childMissionIdentifiers: ReadonlyArray<string>;
    readonly childOutcomes: ReadonlyArray<{
      missionIdentifier: string;
      status: "done" | "cancelled" | "blocked";
    }>;
    readonly projectIdentifier: string | null;
    readonly conversationIdentifier: string | null;
    readonly mainAgentInstanceIdentifier: string | null;
    /** 父回合落盘的执行根：优先于运行时根解析，避免汇总 getProjectOverview 落到安装目录。 */
    readonly workspaceRootPath?: string;
    /** 启动恢复补扫触发的汇总（重启窗口期漏报）；提示词据此如实标注来源。 */
    readonly isPostRestartRecovery?: boolean;
  }): Promise<void> {
    const sessionId = "completion-summary";
    if (!this.sessionStates.has(sessionId)) {
      this.createSession({ sessionId, mode: this.runtime.controller.getCurrentMode() });
    }
    const outcomesText = input.childOutcomes
      .map((outcome) => `- ${outcome.missionIdentifier}：${outcome.status}`)
      .join("\n");
    const prompt = [
      input.isPostRestartRecovery === true
        ? `你在软件重启前派发的任务组（父回合 ${input.parentMissionIdentifier}）的全部子任务已到达终态（本次为重启后的补汇报）：`
        : `你之前派发的任务组（父回合 ${input.parentMissionIdentifier}）的全部子任务已到达终态：`,
      outcomesText,
      "请只向用户做一次汇总回复：概述各子任务的最终状态与关键结果。",
      "不要委派新任务，不要调用任何任务委派/管理工具；若用户需要后续动作，等用户明确指示。",
    ].join("\n");
    const summaryWorkspaceRoot =
      typeof input.workspaceRootPath === "string" && input.workspaceRootPath.trim() !== ""
        ? input.workspaceRootPath
        : await this.resolveProjectWorkspaceRootPath(input.projectIdentifier);
    const submitted = await this.submitConversationTurn({
      sessionId,
      prompt,
      waitForReply: false,
      ...(summaryWorkspaceRoot !== undefined
        ? { workspaceRootPath: summaryWorkspaceRoot }
        : {}),
      ...(input.projectIdentifier === null
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === null
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
      ...(input.mainAgentInstanceIdentifier === null
        ? {}
        : { targetAgentInstanceIdentifier: input.mainAgentInstanceIdentifier }),
      targetAgentHierarchyLevel: 1,
    });
    // 根解析不到仍照常汇总（现状语义），但写 model-note 暴露工具基于登记根的事实，不再静默。
    if (summaryWorkspaceRoot === undefined && this.stateDirectory !== null) {
      const summaryMissionIdentifier =
        "missionIdentifier" in submitted && typeof submitted.missionIdentifier === "string"
          ? submitted.missionIdentifier
          : null;
      if (summaryMissionIdentifier !== null) {
        const nowIso = new Date().toISOString();
        await this.getSharedRunHistoryStore()
          .appendEvent({
            missionIdentifier: summaryMissionIdentifier,
            event: {
              eventIdentifier:
                "summary-workspace-root-missing:" + summaryMissionIdentifier + ":" + nowIso,
              kind: "model-note",
              recordedAtIso: nowIso,
              payloadJson: JSON.stringify({
                text: "工作区根未解析到，汇总工具基于登记根",
              }),
            },
          })
          .catch(() => undefined);
      }
    }
  }

  /**
   * EXEC-01-04：查询一次受控执行的**状态**。
   *
   * 只暴露状态视图，不暴露后端句柄；归属校验在控制器内完成，
   * SDK 调用方必须是该执行的**同一主体**（或经明确授权的上级）。
   */
  async queryProcessExecution(input: {
    sessionId: string;
    executionId: string;
  }): Promise<{
    executionId: string;
    status: string;
    exitCode: number | null;
    failureReason: string | null;
    environmentIdentifier: string;
    queuedAtIso: string;
    startedAtIso: string | null;
    finishedAtIso: string | null;
    /** EXEC-01-03：终止原因分类（`null` = 尚未终止）。 */
    terminationKind: string | null;
  }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    try {
      const status = await this.runtime.processExecutionController.readStatus({
        requestingAgentInstanceIdentifier: this.runtime.mainAgentInstanceId,
        executionId: input.executionId,
      });
      /**
       * EXEC-01-04：**观察即发布**。状态变化（含终态）在查询时对外发一条脱敏事件。
       *
       * 为什么在查询时发：SDK 没有执行生命周期钩子，而调用方是通过轮询观察状态的；
       * 以"上次已发布状态"为基线，只在**真的变化**时发，避免每次轮询重复投递。
       */
      this.emitExecutionStatusIfChanged({
        sessionId: input.sessionId,
        executionId: status.executionId,
        status: status.status,
        exitCode: status.exitCode,
        failureReason: status.failureReason,
        terminationKind: status.terminationKind,
      });
      return {
        executionId: status.executionId,
        status: status.status,
        exitCode: status.exitCode,
        failureReason: status.failureReason,
        environmentIdentifier: status.environmentIdentifier,
        queuedAtIso: status.queuedAtIso,
        startedAtIso: status.startedAtIso,
        finishedAtIso: status.finishedAtIso,
        terminationKind: status.terminationKind,
      };
    } catch (error) {
      throw this.toProcessExecutionPublicError(error);
    }
  }

  /**
   * EXEC-01-04：按**字节游标**读取受控执行的输出。
   *
   * 返回前统一脱敏（与运行历史同一凭据目录）：模型/命令输出可能带出密钥，
   * 不得让 SDK 调用方拿到原文。
   */
  async readProcessExecutionOutput(input: {
    sessionId: string;
    executionId: string;
    stream: "stdout" | "stderr";
    fromCursorBytes: number;
    maximumBytes?: number;
  }): Promise<{
    stream: "stdout" | "stderr";
    outputText: string;
    nextCursorBytes: number;
    isTruncated: boolean;
  }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    try {
      const output = await this.runtime.processExecutionController.readOutput({
        requestingAgentInstanceIdentifier: this.runtime.mainAgentInstanceId,
        executionId: input.executionId,
        stream: input.stream,
        fromCursorBytes: input.fromCursorBytes,
        ...(input.maximumBytes === undefined ? {} : { maximumBytes: input.maximumBytes }),
      });
      return {
        stream: output.stream,
        outputText: redactSensitiveText(output.text),
        nextCursorBytes: output.nextCursorBytes,
        isTruncated: output.isTruncated,
      };
    } catch (error) {
      throw this.toProcessExecutionPublicError(error);
    }
  }

  /** EXEC-01-04：取消一次受控执行（必须真的停住，不只是标记状态）。 */
  async cancelProcessExecution(input: {
    sessionId: string;
    executionId: string;
    reason: string;
  }): Promise<{ executionId: string; status: string; failureReason: string | null }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    try {
      const status = await this.runtime.processExecutionController.cancel({
        requestingAgentInstanceIdentifier: this.runtime.mainAgentInstanceId,
        executionId: input.executionId,
        reason: input.reason,
      });
      this.emitExecutionStatusIfChanged({
        sessionId: input.sessionId,
        executionId: status.executionId,
        status: status.status,
        exitCode: status.exitCode,
        failureReason: status.failureReason,
        terminationKind: status.terminationKind,
      });
      return {
        executionId: status.executionId,
        status: status.status,
        failureReason: status.failureReason,
      };
    } catch (error) {
      throw this.toProcessExecutionPublicError(error);
    }
  }

  /**
   * 只在状态**真的变化**时发一条脱敏事件。
   *
   * 失败原因先过凭据目录（与运行历史同一口径）：执行失败常把命令与密钥片段带出来，
   * 事件流同样不得留原文。
   */
  private emitExecutionStatusIfChanged(input: {
    sessionId: string;
    executionId: string;
    status: string;
    exitCode: number | null;
    failureReason: string | null;
    terminationKind: string | null;
  }): void {
    const previousStatus = this.lastEmittedExecutionStatuses.get(input.executionId);
    if (previousStatus === input.status) return;
    this.lastEmittedExecutionStatuses.set(input.executionId, input.status);
    this.emit({
      eventType: "execution-status",
      executionId: input.executionId,
      status: input.status,
      exitCode: input.exitCode,
      failureReason:
        input.failureReason === null ? null : redactSensitiveText(input.failureReason),
      terminationKind: input.terminationKind,
      revision: this.nextSessionEventRevision(input.sessionId),
      idempotencyId: this.nextEventIdempotencyId(),
    });
  }

  /** 把执行控制面的领域错误映射成公开错误（不泄漏内部细节）。 */
  private toProcessExecutionPublicError(error: unknown): PublicApplicationError {
    if (error instanceof PublicApplicationError) return error;
    if (error instanceof DomainError) {
      return new PublicApplicationError(error.errorCode, error.message);
    }
    return new PublicApplicationError(
      "execution-query-failed",
      "执行查询失败: " + (error as Error).message,
    );
  }

  /** 查询任务：以本地权威 mission 状态为准（非字符串占位）。 */
  async queryTask(input: {
    sessionId: string;
    taskIdentifier: string;
  }): Promise<PublicTaskResult> {
    /** AXIOMATIC-DESIGN P2：任务查询已迁入 mission-facet（记录仍由门面持有）。 */
    return await this.createMissionFacet().queryTask(input);
  }

  /** 取消任务：委托控制器取消并记录终态。 */
  async cancelTask(input: { sessionId: string; taskIdentifier: string }): Promise<void> {
    /** MISSION-WRITE-01 切片 4b：取消编排已迁到 MissionSubmissionService。 */
    await this.getMissionSubmissionService().cancelTask(input);
  }

  subscribe(listener: (event: PublicAstarrayEvent) => void): { unsubscribe(): void } {
    this.assertOpen();
    this.listeners.add(listener);
    return {
      unsubscribe: () => {
        this.listeners.delete(listener);
      },
    };
  }

  /**
   * SMART-01-04：接收一条用户指令进入**指令窗口**（智能模式计数 / 队列 / 准入）。
   *
   * - 窗口上限由 `InstructionWindowStore`（默认 3）决定；超出即**排队**，绝不静默丢弃；
   * - 同 `idempotencyKey` 同参幂等复用、异参拒绝（不覆盖既有指令）；
   * - 准入是**原子**的（同步段内判容量并占位），故连发不会超容；
   * - 期限自**本地接收**（admittedAtIso）起计，排队等待**不得**在取出队列时重新计时。
   *
   * 本入口只登记与判定窗口，不代替任务派发：派发仍走 `submitTask`（本地控制面）。
   */
  async acceptUserInstruction(input: {
    sessionId: string;
    instructionText: string;
    idempotencyKey: string;
    /** 指令 revision（修订绑定原指令；缺省 1）。 */
    instructionRevision?: number;
    /** 显式接收时间（缺省当前时间；供确定性判定与恢复对账使用）。 */
    nowIso?: string;
    /** 指令来源；默认 `user`。Agent 派生节点只能传 `agent`（层级 1 或以下，不能规避窗口计数）。 */
    sourceKind?: "user" | "agent";
  }): Promise<{
    instructionIdentifier: string;
    instructionRevision: number;
    admissionOutcome: "admitted" | "queued" | "duplicate-idempotent" | "idempotency-conflict";
    admittedAtIso: string;
    windowCapacity: number;
    activeInstructionCount: number;
    detail: string;
  }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    const instructionText = input.instructionText.trim();
    if (instructionText === "") {
      throw new PublicApplicationError("invalid-arguments", "指令文本为空，拒绝接收");
    }
    if (input.idempotencyKey.trim() === "") {
      throw new PublicApplicationError("invalid-arguments", "指令幂等键为空，拒绝接收");
    }
    const instructionRevision = input.instructionRevision ?? 1;
    const nowIso = input.nowIso ?? new Date().toISOString();
    this.userInstructionCounter += 1;
    const defaultIdentifier =
      "user-instruction-" + nowIso + "-" + String(this.userInstructionCounter);
    const store = await this.getInstructionWindowStore();
    const result = await store.admitInstruction({
      instructionIdentifier: defaultIdentifier,
      instructionRevision,
      sourceKind: input.sourceKind ?? "user",
      instructionText,
      idempotencyKey: input.idempotencyKey,
      nowIso,
    });
    const snapshot = await store.snapshot();
    const admittedRecord = [...snapshot.activeInstructions, ...snapshot.queuedInstructions].find(
      (record) => record.instructionIdentifier === result.instructionIdentifier,
    );
    return {
      instructionIdentifier: result.instructionIdentifier,
      instructionRevision,
      admissionOutcome: result.outcome,
      admittedAtIso: admittedRecord?.admittedAtIso ?? nowIso,
      windowCapacity: snapshot.windowCapacity,
      activeInstructionCount: snapshot.activeInstructions.length,
      detail: result.detail,
    };
  }

  /** SMART-01-04：指令窗口快照（窗口内 / 排队 / 终态；UI 据此区分"已派发"与"工作成果完成"）。 */
  async queryInstructionWindow(input: {
    sessionId: string;
  }): Promise<InstructionWindowSnapshot> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    return (await this.getInstructionWindowStore()).snapshot();
  }

  /**
   * SMART-01-04：评估一条已接收指令的**三分钟处理期限**（含队列等待）。
   *
   * 语义全部委托 `evaluateInstructionDeadline`（既有冻结契约），本入口只负责
   * 取出**接收时间**并如实回传：超期 ⇒ `isTruthfulTimeout=true` 且**不得**伪报已派发；
   * 等待澄清 ⇒ `isWorkCompleted=false`；门禁（权限等待/休息/显式停止）优先，不被补位绕过。
   */
  async evaluateInstructionHandlingDeadline(input: {
    sessionId: string;
    idempotencyKey: string;
    nowIso?: string;
    dispatchedAtIso?: string | null;
    isAwaitingClarification?: boolean;
    isAwaitingPermissionDecision?: boolean;
    isResting?: boolean;
    isExplicitUserStop?: boolean;
    hasLongRunningSubordinateTask?: boolean;
  }): Promise<InstructionDeadlineEvaluation & { admittedAtIso: string }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    const snapshot = await (await this.getInstructionWindowStore()).snapshot();
    const allRecords = [
      ...snapshot.activeInstructions,
      ...snapshot.queuedInstructions,
      ...snapshot.terminalInstructions,
    ];
    const record = allRecords.find(
      (candidate) => candidate.idempotencyKey === input.idempotencyKey,
    );
    if (record === undefined) {
      throw new PublicApplicationError(
        "unknown-instruction",
        "未知指令幂等键：拒绝评估（不得伪造一条指令）",
      );
    }
    const evaluation = evaluateInstructionDeadline({
      instructionIdentifier: record.instructionIdentifier,
      acceptedAtIso: record.admittedAtIso,
      nowIso: input.nowIso ?? new Date().toISOString(),
      ...(input.dispatchedAtIso === undefined ? {} : { dispatchedAtIso: input.dispatchedAtIso }),
      ...(input.isAwaitingClarification === undefined
        ? {}
        : { isAwaitingClarification: input.isAwaitingClarification }),
      ...(input.isAwaitingPermissionDecision === undefined
        ? {}
        : { isAwaitingPermissionDecision: input.isAwaitingPermissionDecision }),
      ...(input.isResting === undefined ? {} : { isResting: input.isResting }),
      ...(input.isExplicitUserStop === undefined
        ? {}
        : { isExplicitUserStop: input.isExplicitUserStop }),
      ...(input.hasLongRunningSubordinateTask === undefined
        ? {}
        : { hasLongRunningSubordinateTask: input.hasLongRunningSubordinateTask }),
    });
    return { ...evaluation, admittedAtIso: record.admittedAtIso };
  }

  /** GUI-03-03：列出会话临时权限提升（只读）。 */
  async querySessionElevations(sessionId: string): Promise<SessionPermissionElevationRecord[]> {
    this.assertOpen();
    return this.runtime.sessionElevationStore.listRecords(sessionId);
  }

  /** GUI-03-03：创建会话临时权限提升（capability 等权威字段由 controller 从当前 profile 派生）。 */
  async createSessionElevation(input: {
    sessionId: string;
    agentInstanceId: string | null;
    capabilityId: string;
    resourceScope: string;
    elevatedDecision: "allow" | "ask";
    expiresAtIso: string | null;
  }): Promise<{ elevationId: string; originalDecision: string; elevatedDecision: string }> {
    this.assertOpen();
    return this.runtime.controller.createSessionElevation({
      ...input,
      userDecisionReference: "authenticated-user",
      currentSessionPermissionRevision: 1,
    });
  }
  /** GUI-03-03：撤销单条会话临时权限提升。 */
  async revokeSessionElevation(input: {
    sessionId: string;
    elevationId: string;
  }): Promise<boolean> {
    this.assertOpen();
    return this.runtime.sessionElevationController.revokeElevation(input);
  }
  /** GUI-03-03：把排队指令手动移到队首（仅在排队队列内重排）。 */
  async prioritizeQueuedInstruction(input: {
    sessionId: string;
    instructionIdentifier: string;
  }): Promise<{ moved: boolean; detail: string }> {
    this.assertOpen();
    this.requireSession(input.sessionId);
    return (await this.getInstructionWindowStore()).moveQueuedInstructionToFront(
      input.instructionIdentifier,
    );
  }
  /** GUI-03-03：更新指令窗口容量；降低容量只排队，不丢弃已接收指令。 */
  async updateInstructionWindowCapacity(capacity: number): Promise<InstructionWindowSnapshot> {
    this.assertOpen();
    const store = await this.getInstructionWindowStore();
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 20) {
      throw new PublicApplicationError("invalid-window-capacity", "指令窗口容量必须为 1–20 的整数。");
    }
    await store.setWindowCapacity(capacity);
    return store.snapshot();
  }

  /** 指令窗口存储（单一状态目录；无状态目录时响亮失败，不静默降级）。 */
  private async getInstructionWindowStore(): Promise<InstructionWindowStore> {
    if (this.instructionWindowStore !== null) {
      return this.instructionWindowStore;
    }
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "missing-state-directory",
        "未配置状态目录：无法驱动指令窗口（拒绝隐式落盘到当前目录）",
      );
    }
    this.instructionWindowStore = new InstructionWindowStore({
      baseDirectory: this.stateDirectory,
    });
    return this.instructionWindowStore;
  }

  // ─── PROJECT-01-04：跨项目只读 / 副本导入（公开入口）──────────────────

  async readCrossProjectResource(
    input: Parameters<CrossProjectFacet["readCrossProjectResource"]>[0],
  ): Promise<CrossProjectReadResult> {
    return await this.createCrossProjectFacet().readCrossProjectResource(input);
  }

  async importCrossProjectResource(
    input: Parameters<CrossProjectFacet["importCrossProjectResource"]>[0],
  ): Promise<CrossProjectImportResult> {
    return await this.createCrossProjectFacet().importCrossProjectResource(input);
  }

  private async getCrossProjectAuthorizationStore(): Promise<CrossProjectAuthorizationStore> {
    if (this.crossProjectAuthorizationStore !== null) {
      return this.crossProjectAuthorizationStore;
    }
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "missing-state-directory",
        "未配置状态目录：无法访问跨项目授权存储",
      );
    }
    this.crossProjectAuthorizationStore = new CrossProjectAuthorizationStore({
      baseDirectory: this.stateDirectory,
    });
    return this.crossProjectAuthorizationStore;
  }

  /**
   * 2026-11-21（用户裁决）：**协作请求的统一生产入口**（门面 / CLI 共用同一实现）。
   *
   * - 收件人必须是已登记且未回收的个体；
   * - 三级/四级只允许发给唯一直属上级（其余由上级代理转达，`relay-required`）；
   * - 同项目首次发送自动登记默认关系（epoch 1，可撤销、撤销后不复活）；
   * - 跨项目必须提供显式授权标识，并核对收件人/项目范围；
   * - 同一 `requestIdentifier` 幂等复用同一 `messageIdentifier`。
   */
  async sendCollaborationRequest(input: {
    readonly senderAgentInstanceIdentifier: string;
    readonly senderRole?: AgentRole | null;
    readonly recipientAgentInstanceIdentifier: string;
    readonly taskIdentifier: string;
    readonly summary: string;
    readonly missionIdentifier?: string | null;
    readonly requestIdentifier?: string | null;
    readonly replyToMessageIdentifier?: string | null;
    readonly artifactReferences?: ReadonlyArray<{
      readonly artifactIdentifier: string;
      readonly revision: number;
    }>;
    readonly projectScope: "same-project" | "cross-project";
    readonly authorizationIdentifier?: string | null;
    readonly sourceProjectIdentifier?: string | null;
    readonly targetProjectIdentifier?: string | null;
  }): Promise<CollaborationRequestOutcome> {
    return await this.createCollaborationFacet().sendCollaborationRequest(input);
  }

  /**
   * COORD-05（2026-11-22）：**打开逐级请示**（门面入口，非模型工具）。
   *
   * 发送者身份/管理树由运行时登记推导；同 requestIdentifier 幂等。
   */
  async openEscalation(input: {
    readonly requestIdentifier: string;
    readonly senderAgentInstanceIdentifier: string;
    readonly originalInitiatorAgentInstanceIdentifier?: string | null;
    readonly projectIdentifier: string;
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly affectedStepIdentifiers: ReadonlyArray<string>;
    readonly questionSummary: string;
    readonly documentReferences: ReadonlyArray<{
      readonly documentIdentifier: string;
      readonly revision: number;
    }>;
    readonly proposedRecipientAgentInstanceIdentifier?: string | null;
  }): Promise<EscalationOpenOutcome> {
    this.assertOpen();
    return this.createEscalationWorkflow().open({
      requestIdentifier: input.requestIdentifier,
      senderAgentInstanceId: input.senderAgentInstanceIdentifier,
      ...(input.originalInitiatorAgentInstanceIdentifier === undefined ||
      input.originalInitiatorAgentInstanceIdentifier === null
        ? {}
        : {
            originalInitiatorAgentInstanceId:
              input.originalInitiatorAgentInstanceIdentifier,
          }),
      projectIdentifier: input.projectIdentifier,
      missionIdentifier: input.missionIdentifier,
      taskIdentifier: input.taskIdentifier,
      affectedStepIdentifiers: input.affectedStepIdentifiers,
      questionSummary: input.questionSummary,
      documentReferences: input.documentReferences,
      ...(input.proposedRecipientAgentInstanceIdentifier === undefined ||
      input.proposedRecipientAgentInstanceIdentifier === null
        ? {}
        : {
            proposedRecipientAgentInstanceId:
              input.proposedRecipientAgentInstanceIdentifier,
          }),
      nowIso: new Date().toISOString(),
    });
  }

  /**
   * COORD-05（2026-11-22）：**用户答复入口**——校验答复、写回任务链并放行等待步骤。
   *
   * 写回成功后通知运行中的 mission 调度器（无活动编排器时由下一次调度从任务链证据读取）；
   * 步骤推进由调度器下一轮 ready-set 重算完成，不在此处直接启动工具。
   */
  /**
   * COORD-05 05-04（2026-11-23）：**决定呈交入口**——直接用户通道 / 秘书通道。
   *
   * 秘书通道由宿主注入（激活状态 + 投递器）；未提供 ⇒ 一律走直接用户通道（登记待决记录）。
   * 未激活/投递失败 ⇒ `channel-unavailable` 且保持待呈交，不伪造回执。
   */
  async submitDecisionSummary(input: {
    readonly submissionIdentifier: string;
    readonly projectIdentifier: string;
    readonly decisionId: string;
    readonly ownerAgentInstanceId: string;
    readonly taskIdentifier: string;
    readonly summary: string;
    readonly recommendedReason?: string | null;
    readonly affectedStepIdentifiers?: ReadonlyArray<string>;
    readonly candidates?: ReadonlyArray<{
      readonly candidateIdentifier: string;
      readonly label: string;
      readonly value: string;
    }>;
    readonly nowIso?: string;
    readonly secretary?: {
      readonly isActivated: () => boolean | Promise<boolean>;
      readonly dispatcher: SecretaryDecisionDispatcher;
    };
  }): Promise<SubmitDecisionOutcome> {
    this.assertOpen();
    const stateDirectory = this.requireStateDirectory();
    const nowIso = input.nowIso ?? new Date().toISOString();
    const secretary = input.secretary;
    return submitDecision(
      {
        store: new DecisionSubmissionStore({ baseDirectory: stateDirectory }),
        isSecretaryActivated:
          secretary === undefined ? async () => false : () => Promise.resolve(secretary.isActivated()),
        secretaryChannel:
          secretary === undefined
            ? {
                submit: async () => {
                  throw new Error("秘书通道未配置");
                },
              }
            : createSecretaryDecisionChannel({
                isActivated: secretary.isActivated,
                dispatcher: secretary.dispatcher,
              }),
        userChannel: createClarificationUserChannel({
          store: new UserClarificationStore({ baseDirectory: stateDirectory }),
          nowIso: () => nowIso,
        }),
      },
      {
        submissionIdentifier: input.submissionIdentifier,
        projectIdentifier: input.projectIdentifier,
        decisionId: input.decisionId,
        ownerAgentInstanceId: input.ownerAgentInstanceId,
        taskIdentifier: input.taskIdentifier,
        summary: input.summary,
        recommendedReason: input.recommendedReason ?? null,
        affectedStepIdentifiers: input.affectedStepIdentifiers ?? [],
        candidates: input.candidates ?? [],
        nowIso,
      },
    );
  }
  async applyUserDecision(input: {
    readonly submissionIdentifier: string;
    readonly projectIdentifier: string;
    readonly answer: string;
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly answeredAtIso?: string;
    readonly escalationRequestIdentifier?: string | null;
  }): Promise<ApplyUserDecisionOutcome> {
    this.assertOpen();
    const stateDirectory = this.requireStateDirectory();
    return applyUserDecisionUseCase(
      {
        submissionStore: new DecisionSubmissionStore({ baseDirectory: stateDirectory }),
        writebackStore: new DecisionWritebackStore({ baseDirectory: stateDirectory }),
        taskStore: new TaskStore({ baseDirectory: stateDirectory }),
        advanceStep: async (missionIdentifier: string, stepIdentifier: string) =>
          await advanceDecisionStep(
            {
              dispatchMissionTask: async (targetMission, taskId) =>
                await this.runtime.controller.dispatchMissionTask(targetMission, taskId),
            },
            { missionIdentifier, stepIdentifier },
          ),
        onDecisionApplied: ({ missionIdentifier, decisionIdentifier }) => {
          this.runtime.controller.markDecisionAppliedForMission({
            missionIdentifier,
            decisionIdentifier,
          });
        },
      },
      {
        submissionIdentifier: input.submissionIdentifier,
        projectIdentifier: input.projectIdentifier,
        answer: input.answer,
        answeredAtIso: input.answeredAtIso ?? new Date().toISOString(),
        missionIdentifier: input.missionIdentifier,
        taskIdentifier: input.taskIdentifier,
        ...(input.escalationRequestIdentifier === undefined
          ? {}
          : { escalationRequestIdentifier: input.escalationRequestIdentifier }),
      },
    );
  }
  /** COORD-05：当前处理人追加处置结论（处理人 + 预期版本保护）。 */
  async handleEscalation(input: {
    readonly requestIdentifier: string;
    readonly expectedVersion: number;
    readonly handlerAgentInstanceId: string;
    readonly disposition: "resolved" | "forwarded" | "needs-user";
    readonly reason: string;
    readonly referencedDocumentIdentifiers: ReadonlyArray<string>;
    readonly forwardToAgentInstanceId?: string | null;
  }): Promise<EscalationHandleOutcome> {
    this.assertOpen();
    return this.createEscalationWorkflow().handle({
      requestIdentifier: input.requestIdentifier,
      expectedVersion: input.expectedVersion,
      handlerAgentInstanceId: input.handlerAgentInstanceId,
      disposition: input.disposition,
      reason: input.reason,
      referencedDocumentIdentifiers: input.referencedDocumentIdentifiers,
      handledAtIso: new Date().toISOString(),
      ...(input.forwardToAgentInstanceId === undefined
        ? {}
        : { forwardToAgentInstanceId: input.forwardToAgentInstanceId }),
    });
  }

  /** COORD-05：只读查询一条请示记录。 */
  async queryEscalation(input: {
    readonly requestIdentifier: string;
  }): Promise<EscalationRecord | null> {
    this.assertOpen();
    const store = new EscalationRequestStore({ baseDirectory: this.requireStateDirectory() });
    return store.get(input.requestIdentifier);
  }

  private createEscalationWorkflow(): EscalationWorkflow {
    const stateDirectory = this.requireStateDirectory();
    const registry = new AgentCreationRegistry({ stateDirectory });
    return new EscalationWorkflow({
      store: new EscalationRequestStore({ baseDirectory: stateDirectory }),
      resolveCreatorOf: async (agentInstanceId) => {
        const record = await registry.getRecord(agentInstanceId);
        return record?.createdByAgentInstanceId ?? null;
      },
      isAgentKnown: async (agentInstanceId) => {
        const record = await registry.getRecord(agentInstanceId);
        return record !== null && record.recycledAtIso === null;
      },
      /**
       * COORD-05-04（2026-11-30）：**用户呈交落盘**。
       *
       * 此前门面没有该端口 ⇒ 到达用户通道时"声称已呈交但什么也没发生"。
       * 现在至少产生**持久化呈交回执**（可复查、幂等覆盖同一请求），并返回回执标识；
       * 真实用户界面通道仍属宿主职责（GUI 侧消费该回执），不在此冒充。
       */
      onSubmitToUser: async (record) =>
        await writeEscalationUserSubmission({
          stateDirectory,
          record,
          submittedAtIso: new Date().toISOString(),
        }),
      onResolved: async (record) =>
        await writeEscalationDecisionWriteBack({
          stateDirectory,
          record,
          resolvedAtIso: new Date().toISOString(),
        }),
    });
  }

  private requireStateDirectory(): string {
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "missing-state-directory",
        "未配置状态目录：无法访问请示记录",
      );
    }
    return this.stateDirectory;
  }

  /**
   * 登记一条跨项目授权（**认证控制面**入口，不是模型工具）。
   *
   * 卡内 §8 要求"基础规则协调完成后才能改变生产默认行为"，故此处不新增默认放行路径：
   * 授权仍需认证用户标识；未认证一律不登记（存储层自身 fail-closed）。
   */
  async grantCrossProjectAuthorizationForAcceptance(input: {
    authorizationIdentifier: string;
    sourceProjectIdentifier: string;
    sourceProjectRevision: number;
    targetProjectIdentifier: string;
    targetProjectRevision?: number;
    operationKind: "read" | "import-copy";
    resourcePathPrefixes: string[];
    argumentsHash: string;
    expiresAtIso?: string;
    taskIdentifier?: string;
    receivingAgentInstanceId?: string;
  }): Promise<void> {
    return await this.createCrossProjectFacet().grantCrossProjectAuthorizationForAcceptance(input);
  }

  /**
   * 只读列出跨项目授权（不含秘密；供 SDK/GUI 只读视图使用）。
   *
   * 2026-11-08（第 75 轮）：接受**可选过滤**（含 `receivingAgentInstanceId`），
   * 并在返回记录里带回该维度 ⇒ 让"**多个同级个体可追溯、不串数据**"
   * 在公开 API 上**可表达、可核验**。**不带参数时行为与既有完全一致**。
   */
  async listCrossProjectAuthorizations(filter?: {
    sourceProjectIdentifier?: string;
    targetProjectIdentifier?: string;
    receivingAgentInstanceId?: string;
  }): Promise<
    Array<{
      authorizationIdentifier: string;
      sourceProjectIdentifier: string;
      targetProjectIdentifier: string;
      operationKind: "read" | "import-copy";
      state: string;
      taskIdentifier: string;
      receivingAgentInstanceId: string | null;
    }>
  > {
    return await this.createCrossProjectFacet().listCrossProjectAuthorizations(filter);
  }

  /**
   * PROJECT-01-04（2026-11-08，第 74 轮）：只读列出跨项目**副本回执**。
   *
   * **为什么补这个门面方法**：卡内如实登记着「GUI 侧的 `copyReceipts` 恒为空列表 ——
   * `GuiApplicationPort` 只暴露了授权列表，副本回执尚未经该端口提供」。
   * 只补端口方法而不给出供数方，就等于重演本卡反复点名的
   * "**组件存在但产品不可达**" ⇒ 故门面必须真的能列出回执。
   *
   * **只读**：复用公开的 `summarizeCopyReceipts`（仅读已落盘回执，不联网、不写盘）。
   * 每项带 `displayLabel`（显式标注"副本"）⇒ 满足卡内 §04
   * "**人工可分辨副本与原件**"。
   */
  async listCrossProjectCopyReceipts(): Promise<
    Array<{
      receiptIdentifier: string;
      displayLabel: string;
      sourceProjectIdentifier: string;
      sourceRevision: number;
      targetProjectIdentifier: string;
      sourceResourcePath: string;
      targetResourcePath: string;
      contentHash: string;
      isCopyOfExternalSource: boolean;
      isOriginal: boolean;
    }>
  > {
    return await this.createCrossProjectFacet().listCrossProjectCopyReceipts();
  }

  /** 安全关闭：会话转 closed、订阅释放、运行资源回收。 */
  /**
   * CONFIGCHAT-01-02 接线（2026-10-20）：把**设置控制面**接到真实设置。
   *
   * 为什么只接一个键：仓里目前只有 `switchPermissionProfile` 这一个"设置级" setter；
   * 其余白名单键（模式选择/模型选择/工作时段）**没有**对应写入接口 ⇒ 如实返回失败，
   * 不静默成功、也不假装已生效。这正是卡内"控制面接线"的最小可证切片。
   */
  /** 应用对话设置变更（已迁入 settings-facet）。 */
  async applyChatSettingChange(input: {
    proposal: SettingChangeProposal;
    isExplicitlyConfirmed?: boolean;
    hasInFlightMissions?: boolean;
  }): Promise<{
    outcome: SettingChangeApplicationOutcome;
    ledger: ReadonlyArray<SettingChangeLedgerEntry>;
  }> {
    return await this.createSettingsFacet().applyChatSettingChange(input);
  }
  /**
   * R81（2026-10-31）：**目标模式公开入口**（宿主/UI/CLI 共用；不复制内部规则）。
   *
   * 约束不变：激活与确认必须来自**用户**显式动作；模型只能提议。
   * 所有方法直接委托 `ApplicationRuntime`，门面不实现第二套逻辑。
   */
  activateGoalMode(input: {
    readonly isExplicitUserRequest: boolean;
    readonly isAuthenticatedUser: boolean;
    readonly isExplicitlyEnabled: boolean;
    readonly requestedBy: "user" | "model" | "tertiary-agent";
  }): { readonly isActive: boolean; readonly reason: string } {
    return this.createGoalFacet().activateGoalMode(input);
  }

  getGoalModeActivation(): { readonly isActive: boolean; readonly reason: string } {
    return this.createGoalFacet().getGoalModeActivation();
  }

  proposeGoalContract(input: {
    readonly draft: GoalContractProposalDraft;
    readonly sourceRequestReference: string;
    readonly expiresInSeconds?: number;
  }): Promise<{ readonly proposalIdentifier: string; readonly expiresAtIso: string }> {
    return this.createGoalFacet().proposeGoalContract(input);
  }

  confirmGoalContract(input: {
    readonly proposalIdentifier: string;
    readonly goalIdentifier: string;
    readonly ownerIdentifier: string;
    readonly activation: GoalModeActivationInput;
    readonly isUserConfirmation: boolean;
  }): Promise<{ readonly goalIdentifier: string; readonly revision: number }> {
    return this.createGoalFacet().confirmGoalContract(input);
  }

  createGoalContract(input: {
    readonly contract: GoalContract;
    readonly activation: GoalModeActivationInput;
  }): Promise<{ readonly isActive: boolean; readonly reason: string }> {
    return this.createGoalFacet().createGoalContract(input);
  }

  bindMissionToGoal(input: {
    readonly missionIdentifier: string;
    readonly goalIdentifier: string;
  }): Promise<{ readonly goalIdentifier: string }> {
    return this.createGoalFacet().bindMissionToGoal(input);
  }

  unbindMissionFromGoal(
    missionIdentifier: string,
  ): Promise<{ readonly didUnbind: boolean }> {
    return this.createGoalFacet().unbindMissionFromGoal(missionIdentifier);
  }

  describeGoalStatus(
    goalIdentifier: string,
  ): Promise<GoalModeStatusView | null> {
    return this.createGoalFacet().describeGoalStatus(goalIdentifier);
  }

  deactivateGoal(input: {
    readonly goalIdentifier: string;
    readonly reason: string;
  }): Promise<{ readonly closedAtIso: string; readonly unboundMissionCount: number }> {
    return this.createGoalFacet().deactivateGoal(input);
  }

  closeGoalExperiment(input: {
    readonly goalIdentifier: string;
    readonly reason: string;
  }): Promise<{ readonly isExperimentClosed: boolean; readonly closedAtIso: string }> {
    return this.createGoalFacet().closeGoalExperiment(input);
  }

  bindRequirementTaskMapping(input: {
    readonly goalIdentifier: string;
    readonly requirementIdentifier: string;
    readonly taskNodeIdentifiers: readonly string[];
  }): Promise<{ readonly mappingCount: number; readonly documentRevision: number }> {
    return this.createGoalFacet().bindRequirementTaskMapping(input);
  }

  invalidateGoalEvidence(input: {
    readonly goalIdentifier: string;
    readonly requirementIdentifiers: readonly string[];
    readonly reason: string;
  }): Promise<{
    readonly potentialValueAfterInvalidation: number | null;
    readonly invalidatedRequirementIdentifiers: readonly string[];
  }> {
    return this.createGoalFacet().invalidateGoalEvidence(input);
  }

  /**
   * RELOCATE-01-03（2026-11-30，NEXT60 R26）：**控制面重定位的公开入口**。
   *
   * 此前服务与 CLI 都在，但门面没有入口 ⇒ SDK/GUI 无法在用户确认后落库重定位。
   * 纪律不变：必须人工确认；新根不可达/身份不符/陈旧 revision ⇒ 拒绝且**保留旧登记**。
   */
  async relocateProjectRegistration(input: {
    projectIdentifier: string;
    newRootPath: string;
    observedProjectIdentifierAtNewRoot: string | null;
    isNewRootAccessible: boolean;
    expectedLocationRevision: number;
    isHumanConfirmed: boolean;
    confirmedAtIso?: string;
  }): Promise<RelocateProjectOutcome> {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "missing-state-directory",
        "未配置状态目录：无法落库重定位（拒绝隐式落盘到当前目录）",
      );
    }
    return await relocateProjectRegistration({
      store: new ProjectLocationRegistrationStore({ baseDirectory: this.stateDirectory }),
      projectIdentifier: input.projectIdentifier,
      newRootPath: input.newRootPath,
      observedProjectIdentifierAtNewRoot: input.observedProjectIdentifierAtNewRoot,
      isNewRootAccessible: input.isNewRootAccessible,
      expectedLocationRevision: input.expectedLocationRevision,
      isHumanConfirmed: input.isHumanConfirmed,
      confirmedAtIso: input.confirmedAtIso ?? new Date().toISOString(),
    });
  }

  /** CLIENT-01 FOLDER-01-03（2026-11-30）：文件夹授权的公开入口（与工具共用同一存储与判定）。 */
  private folderGrantStoreInstance: FolderGrantStore | null = null;

  private getFolderGrantStore(): FolderGrantStore {
    this.assertOpen();
    if (this.stateDirectory === null) {
      throw new PublicApplicationError(
        "missing-state-directory",
        "未配置状态目录：无法读写文件夹授权（拒绝隐式落盘到当前目录）",
      );
    }
    if (this.folderGrantStoreInstance === null) {
      this.folderGrantStoreInstance = new FolderGrantStore({ baseDirectory: this.stateDirectory });
    }
    return this.folderGrantStoreInstance;
  }

  async issueFolderGrant(input: {
    candidate: FolderGrantCandidateInput;
    registeredRoots: ReadonlyArray<ProjectRootRegistration>;
    grantIdentifier: string;
    projectRevision: number;
    issuedAtIso: string;
    expiresAtIso?: string | null;
    isHumanConfirmed: boolean;
  }): Promise<FolderGrantIssueOutcome> {
    return await this.getFolderGrantStore().issueGrant(input);
  }

  async listFolderGrants(input: {
    projectIdentifier: string;
  }): Promise<FolderGrantReadOutcome> {
    return await this.getFolderGrantStore().read(input.projectIdentifier);
  }

  async revokeFolderGrant(input: {
    projectIdentifier: string;
    grantIdentifier: string;
    revokedAtIso: string;
    reason: string;
  }): Promise<
    | { readonly kind: "revoked"; readonly collection: FolderGrantCollectionV1 }
    | { readonly kind: "not-found"; readonly reason: string }
    | { readonly kind: "rejected"; readonly reason: string }
  > {
    return await this.getFolderGrantStore().revokeGrant(input);
  }

  async evaluateFolderGrant(input: {
    projectIdentifier: string;
    targetPath: string;
    requiredPermission: "read-only" | "read-write";
    projectRevision: number;
    nowIso: string;
  }): Promise<FolderGrantDecision> {
    return await this.getFolderGrantStore().evaluate(input);
  }

  /**
   * 2026-12-15（P3）：长任务周期汇报监视（由 create() 启动）。
   *
   * 每 60s 扫描一次 mission 摘要：连续运行超阈值 ⇒ 主 Agent 只读回合生成
   * 一次「进展/安排/问题」汇报（落成主 Agent 回复气泡），并允许其顺带取消
   * 确需调整的下级任务。unref 定时器，不拖住进程退出。
   */
  private startLongRunReportMonitor(): void {
    if (this.longRunReportThresholdMs <= 0 || this.stateDirectory === null) return;
    if (this.longRunReportTimer !== null) return;
    this.longRunReportTimer = setInterval(() => {
      void this.runLongRunReportSweep().catch(() => undefined);
    }, 60_000);
    this.longRunReportTimer.unref();
  }

  /** 手动触发一次长任务汇报扫描（定时器之外的宿主/测试入口）。 */
  async runLongRunReportSweep(): Promise<void> {
    return await this.createLongRunReportFacet().runLongRunReportSweep();
  }

  private async produceLongRunReport(input: {
    readonly missionIdentifier: string;
    readonly promptText: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly elapsedMs: number;
  }): Promise<void> {
    const sessionId = "long-run-report";
    if (!this.sessionStates.has(sessionId)) {
      this.createSession({ sessionId, mode: this.runtime.controller.getCurrentMode() });
    }
    const elapsedHours = (input.elapsedMs / 3_600_000).toFixed(1);
    const prompt =
      "长任务周期汇报：任务 " +
      input.missionIdentifier +
      "（" +
      input.promptText.slice(0, 200) +
      "）已连续运行 " +
      elapsedHours +
      " 小时，目前仍在执行。" +
      "请向用户汇报：目前进展、接下来的安排、需要用户决定的问题（只写这三类，不带下级执行细节）。" +
      "如确需取消某个下级任务来纠正方向，只输出一行 JSON：" +
      '{"report":"汇报正文","cancelMissionIdentifiers":["mission-..."]}；否则直接输出汇报正文。';
    const decision = await this.runMainAgentDecision({
      sessionId,
      prompt,
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
    });
    const raw = decision.answerText.trim();
    if (raw === "") return;
    let reportText = raw;
    let cancelMissionIdentifiers: string[] = [];
    const reportJsonObjectText = extractFirstJsonObject(raw);
    if (reportJsonObjectText !== null) {
      try {
        const parsed = JSON.parse(reportJsonObjectText) as {
          report?: unknown;
          cancelMissionIdentifiers?: unknown;
        };
        if (typeof parsed.report === "string" && parsed.report.trim() !== "") {
          reportText = parsed.report.trim();
          if (Array.isArray(parsed.cancelMissionIdentifiers)) {
            cancelMissionIdentifiers = parsed.cancelMissionIdentifiers.filter(
              (identifier): identifier is string =>
                typeof identifier === "string" &&
                identifier.startsWith("mission-") &&
                /** 汇报调整对象是下级任务；不得取消被汇报的任务本身。 */
                identifier !== input.missionIdentifier,
            );
          }
        }
      } catch {
        /* 非 JSON 按纯文本汇报 */
      }
    }
    for (const cancelMissionIdentifier of cancelMissionIdentifiers) {
      await this.runtime.controller
        .cancelMission(cancelMissionIdentifier)
        .catch(() => undefined);
    }
    await this.submitMainAgentReply({
      sessionId,
      prompt:
        "长任务周期汇报（" +
        input.missionIdentifier +
        "，已运行 " +
        elapsedHours +
        " 小时）",
      replyText: reportText,
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
    });
  }

  async shutdown(): Promise<void> {
    if (this.isClosedFlag) {
      return;
    }
    this.isClosedFlag = true;
    if (this.longRunReportTimer !== null) {
      clearInterval(this.longRunReportTimer);
      this.longRunReportTimer = null;
    }
    /**
     * astarray-dev：卸载本门面安装的原始请求/返回接收方并 flush 排队写入。
     * 不卸载的话，门面关闭后同进程的运行时记录仍会写入本门面的状态目录。
     */
    if (this.rawExchangeStore !== null) {
      setRawExchangeSink(null);
      await this.rawExchangeStore.flush().catch(() => undefined);
    }
    for (const [sessionId, state] of this.sessionStates) {
      state.status = "closed";
      this.emit({
        eventType: "session-status",
        sessionId,
        status: "closed",
        revision: this.nextSessionEventRevision(sessionId),
        idempotencyId: this.nextEventIdempotencyId(),
      });
    }
    this.getTaskStatusMonitorService().stopAll();
    await Promise.allSettled([...this.inFlightPolls]);
    this.sessionStates.clear();
    this.missionTaskRegistry.clearAll();
    this.listeners.clear();
    await this.runtime.shutdown();
  }

  /** 权威状态监视器：只有终态发 task-finished，其余状态发 task-status。 */
  private startTaskMonitor(taskIdentifier: string): void {
    /** MISSION-WRITE-01 切片 7：监视器已迁到 TaskStatusMonitorService。 */
    this.getTaskStatusMonitorService().start(taskIdentifier);
  }

  private stopTaskMonitor(taskIdentifier: string): void {
    this.getTaskStatusMonitorService().stop(taskIdentifier);
  }

  private trackPoll(promise: Promise<void>): void {
    this.inFlightPolls.add(promise);
    /**
     * SMART-01 修正（2026-11-09）：**不得让轮询的派生 Promise 变成未处理拒绝**。
     *
     * `promise.finally(...)` 会返回一个**新** Promise，原 Promise 拒绝时新 Promise 同样拒绝，
     * 而它只被 `void` 掉 ⇒ 未处理拒绝（实测：mission 被取消后轮询报"任务不存在"，
     * 整轮门禁 4478 全绿却 exit 1）。这里显式吞掉失败：轮询失败不该影响任何调用方。
     */
    void promise
      .catch(() => undefined)
      .then(() => {
        this.inFlightPolls.delete(promise);
      });
  }

  private isTerminalStatus(status: PublicTaskStatus): boolean {
    return status === "done" || status === "failed" || status === "cancelled";
  }

  /** 权威结果存储：终态时从 Agent 工作存档读取 result 条目摘要。 */
  private async captureAuthoritativeResult(record: TaskRecord): Promise<void> {
    if (record.missionIdentifier === null) {
      return;
    }
    try {
      // mission 终态可能先于 Worker 存档写入到达：有界重试，避免结果预览偶发为空。
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const summaries = await this.runtime.readMissionResultSummaries(
          record.missionIdentifier,
        );
        const lastSummary = summaries.at(-1);
        if (lastSummary !== undefined && lastSummary.summary.length > 0) {
          record.summaryPreview = lastSummary.summary;
          return;
        }
        if (attempt < 19) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      }
    } catch {
      // 结果读取失败不改变已确认的权威状态
    }
  }

  private async pollTaskStatus(taskIdentifier: string): Promise<void> {
    /** MISSION-WRITE-01 切片 7：轮询逻辑已迁到 TaskStatusMonitorService。 */
    await this.getTaskStatusMonitorService().pollOnce(taskIdentifier);
  }

  /**
   * SMART-01：为一次任务提交申请指令窗口准入。
   *
   * 三种结果，**互不混淆**：
   *  - `windowed`：已进入窗口（占一个槽位），照常派发；
   *  - `queued`：窗口已满，**已落盘排队**，本次**不得启动**；
   *  - `unwindowed`：没有状态目录 ⇒ 未启用窗口（不占槽位，也不假装已准入）。
   */
  private async admitInstructionForTask(input: {
    readonly sessionId: string;
    readonly taskIdentifier: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly idempotencyKey?: string;
  }): Promise<
    | { kind: "windowed"; link: { instructionIdentifier: string; instructionRevision: number } }
    | { kind: "queued"; link: { instructionIdentifier: string; instructionRevision: number } }
    | { kind: "unwindowed" }
  > {
    /** MISSION-WRITE-01 切片 6：准入逻辑已迁到 InstructionWindowDispatchService。 */
    return await this.getInstructionWindowDispatchService().admitTaskInstruction(input);
  }

  /**
   * SMART-01：释放该任务占用的指令槽位，并**只补一条**排队指令。
   *
   * 顺序（不可颠倒）：
   *  1. 先提交回执 —— 没有回执就不算"已完成交办"，槽位不得释放；
   *  2. 再取队首一条派发 —— 一次只补一条，避免并发下越过窗口容量；
   *  3. 派发失败要**如实**把该任务标成失败，不能静默丢队列。
   */
  private async releaseInstructionSlotAndDispatchNext(
    record: TaskRecord,
    terminalStatus: PublicTaskStatus,
  ): Promise<void> {
    /** MISSION-WRITE-01 切片 6：回执 + 补位派发已迁到 InstructionWindowDispatchService。 */
    await this.getInstructionWindowDispatchService().releaseSlotAndDispatchNext(
      record as unknown as InstructionWindowTaskRecord,
      terminalStatus,
    );
  }

  /** 反查任务标识（回执需要它；找不到就不猜）。 */
  private taskIdentifierOf(record: TaskRecord): string {
    return this.getInstructionWindowDispatchService().taskIdentifierOf(
      record as unknown as InstructionWindowTaskRecord,
    );
  }

  /**
   * 取队首一条并派发。
   *
   * 只补一条：并发终态可能同时触发，因此用一个进行中标记串行化，
   * 避免同一时刻放出多条而越过窗口容量。
   */
  private async dispatchNextQueuedTask(): Promise<void> {
    /** MISSION-WRITE-01 切片 6：补位派发已迁到 InstructionWindowDispatchService。 */
    await this.getInstructionWindowDispatchService().dispatchNextQueuedTask();
  }

  private assertOpen(): void {
    if (this.isClosedFlag) {
      throw new PublicApplicationError("application-closed", "应用已关闭");
    }
  }

  private requireSession(sessionId: string): PublicSessionState {
    const state = this.sessionStates.get(sessionId);
    if (state === undefined) {
      throw new PublicApplicationError("session-not-found", "会话不存在: " + sessionId);
    }
    return state;
  }

  private requireTask(taskIdentifier: string, sessionId: string): TaskRecord {
    const record = this.missionTaskRegistry.findTaskRecord(taskIdentifier);
    if (record === undefined) {
      throw new PublicApplicationError("task-not-found", "任务不存在: " + taskIdentifier);
    }
    if (record.sessionId !== sessionId) {
      throw new PublicApplicationError(
        "session-mismatch",
        "任务不属于该会话: " + taskIdentifier,
      );
    }
    return record;
  }

  private mapMissionStatus(missionStatus: {
    summary?: { status?: string } | null;
    taskChain?: { tasks: Array<{ status: string }> } | null;
  }): PublicTaskStatus {
    const summaryStatus = missionStatus.summary?.status ?? "running";
    if (summaryStatus === "done") {
      return "done";
    }
    if (summaryStatus === "cancelled") {
      return "cancelled";
    }
    if (summaryStatus === "failed") {
      return "failed";
    }
    /**
     * 2026-12-20（V3-#2）：拒绝判负的收口识别——summary blocked 且任务链
     * **全部终态**且含 failed ⇒ 映射为 failed（终态）。
     *
     * 与 R84 的边界：R84 保护的是"任务仍 blocked（可续跑）"的早停顿留；
     * 拒绝判负（`failBlockedTask`）把任务落成 failed——它不是可续跑的停顿。
     * 若不识别为终态，监视器永不到达终态 ⇒ 指令槽位不释放、排队消息永不
     * 消费、GUI 挂「运行中」（V3 实测：Assist 拒绝后 summary=blocked +
     * T-001=failed 停滞，后续消息只进 queuedOrder 无人派发）。
     */
    if (summaryStatus === "blocked") {
      const chainTasks = missionStatus.taskChain?.tasks ?? [];
      const allTerminal =
        chainTasks.length > 0 &&
        chainTasks.every(
          (task) =>
            task.status === "done" ||
            task.status === "failed" ||
            task.status === "cancelled",
        );
      if (allTerminal && chainTasks.some((task) => task.status === "failed")) {
        return "failed";
      }
    }
    /**
     * R84 修正（2026-10-31）：**不在此处把 blocked 当终态**。
     *
     * 早停续跑期间 mission 会短暂处于 blocked（`onMissionGateBlocked`），随后继续并完成；
     * 若这里直接返回 blocked，轮询方会提前收口（G5 续跑用例实测失败）。
     * 启动前的门禁阻断改为**在提交处抛出**，调用方拿到明确错误而不是误报 running。
     */
    const tasks = missionStatus.taskChain?.tasks ?? [];
    if (tasks.some((task) => task.status === "blocked" || task.status === "failed")) {
      return "blocked";
    }
    return "running";
  }

  private toTaskResult(taskIdentifier: string, record: TaskRecord): PublicTaskResult {
    return {
      taskIdentifier,
      status: record.status,
      missionIdentifier: record.missionIdentifier,
      summaryPreview: record.summaryPreview,
    };
  }

  private eventCounter = 0;
  private readonly sessionEventRevisionBySessionId = new Map<string, number>();

  /** SMART-01-04：指令窗口存储（按会话共享同一状态目录；懒构造，避免无谓落盘）。 */
  private instructionWindowStore: InstructionWindowStore | null = null;
  /** 用户指令标识序号（本地受理标识；不用模型文本合成）。 */
  private userInstructionCounter = 0;

  /** PROJECT-01-04：跨项目传输服务与注入端口（懒构造）。 */
  private crossProjectTransferService: CrossProjectTransferService | null = null;
  private crossProjectAuthorizationStore: CrossProjectAuthorizationStore | null = null;
  private readonly crossProjectResourceIo: CrossProjectResourceIoPort | null;
  private readonly crossProjectHumanEditGuard: CrossProjectTargetHumanEditGuardPort | null;
  /**
   * GUI-02-02 专用流程（2026-10-12）：界面承载安装询问时的**待决注册表**。
   *
   * `null` 表示**未开启界面安装通道** ⇒ 安装门禁无用户端口 ⇒ fail-closed
   * （与改动前语义一致）。本字段只把界面的读取/回答动作转给注册表，
   * **门面不代替界面做授权决定**。
   */
  private readonly installationInquiryRegistry: InstallationInquiryRegistry | null;

  /** EXEC-01-04：上次已对外发布的执行状态（用于"只在变化时发"）。 */
  private readonly lastEmittedExecutionStatuses = new Map<string, string>();

  private nextEventIdempotencyId(): string {
    this.eventCounter += 1;
    return `event-${Date.now().toString(36)}-${this.eventCounter.toString(36)}`;
  }

  private nextSessionEventRevision(sessionId: string): number {
    const nextRevision = (this.sessionEventRevisionBySessionId.get(sessionId) ?? 0) + 1;
    this.sessionEventRevisionBySessionId.set(sessionId, nextRevision);
    return nextRevision;
  }

  private emit(event: PublicAstarrayEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // 单个订阅者异常不得影响其他订阅者
      }
    }
  }
}

// EXEC-01-02（2026-11-09）：按平台装配沙箱后端（无组件 ⇒ null，不降级到宿主执行）。
export {
  createPlatformSandboxExecutionBackend,
  resolveSandboxHelperExecutablePath,
} from "./execution/platform-sandbox-backend.js";

// RELOCATE-01（2026-10-18 第 19 轮）：冷启动重定位**只读**控制面（产品可达）。
export { ProjectRelocationController } from "./orchestration/project-relocation-controller.js";
export { ProjectLocationRegistrationStore } from "./orchestration/project-location-registration-store.js";
export { classifyProjectRelocation } from "./orchestration/project-relocation-classification.js";

/**
 * ADR-0211（2026-12-12）：项目痕迹搬迁——把 agent 记忆/运行历史/对话历史/上下文图等
 * 工作痕迹从项目内状态目录（历史布局 `<项目>/.astarray/`）整体搬到软件自有状态目录；
 * fail-closed（目标已有不同内容 ⇒ 冲突报告，绝不覆盖），move 模式校验一致后才删源。
 */
export {
  PROJECT_TRACE_DEFAULT_EXCLUDED_PATHS,
  PROJECT_TRACE_WALK_FILE_LIMIT,
  relocateProjectTraces,
} from "./orchestration/project-trace-relocation-service.js";
export type {
  ProjectTraceConflict,
  ProjectTraceConflictReason,
  ProjectTraceRelocationInput,
  ProjectTraceRelocationMode,
  ProjectTraceRelocationReport,
} from "./orchestration/project-trace-relocation-service.js";




// EVENT-01（2026-10-24）：紧急事件仲裁内核（单所有者 / epoch fencing / 风暴合并 / 背压不丢 / 期限降级 / 恢复确认）。
export {
  EVENT_INCIDENT_KINDS,
  EVENT_INCIDENT_STATES,
  EVENT_SEVERITIES,
  EventIncidentArbitrator,
  type EventIncident,
  type EventIncidentKind,
  type EventIncidentState,
  type EventReceiveOutcome,
  type EventRecoveryPolicy,
  type EventSeverity,
} from "./orchestration/event-incident-arbitration.js";

// EVENT-01：验收口径校验（缺项时不开工）。
export {
  EVENT_RECOVERY_POLICIES,
  evaluateEventAcceptanceCriteria,
  type EventAcceptanceCriteria,
  type EventRecoveryPolicy as EventAcceptanceRecoveryPolicy,
} from "./orchestration/event-acceptance-criteria.js";

// COMM-01-02 §2.4（2026-10-24）：协作收件箱（四态分离 / 重复复用回执 / 每收件人背压 / 有限重试 / 撤销后不落新任务）。
export {
  COLLABORATION_INBOX_STATES,
  CollaborationInbox,
  type CollaborationInboxEnqueueOutcome,
  type CollaborationInboxMessage,
  type CollaborationInboxReceipt,
  type CollaborationInboxState,
} from "./orchestration/collaboration-inbox.js";

// COMM-01-02（2026-10-24）：收件箱持久化（原子写 + revision 乐观锁 + 损坏不覆盖）。
export {
  COLLABORATION_INBOX_SCHEMA_VERSION,
  CollaborationInboxRevisionConflictError,
  CollaborationInboxStore,
  type CollaborationInboxReadOutcome,
  type CollaborationInboxSnapshot,
} from "./orchestration/collaboration-inbox-store.js";

// COMM-01-02（2026-10-24）：收件箱投递通道（成功落盘 / 有限重试 / 耗尽转 failed / 陈旧授权跳过 / revision 冲突不覆盖）。
export {
  CollaborationInboxDeliveryService,
  type CollaborationInboxDeliveryOptions,
  type CollaborationInboxDeliveryReport,
  type CollaborationInboxTransportPort,
} from "./orchestration/collaboration-inbox-delivery.js";

// COMM-01-02（2026-10-24）：协作消息 ↔ 反馈协议映射（recipientId = agent:<id>，payload = collaboration-request）。
export {
  COLLABORATION_RECIPIENT_PREFIX,
  buildCollaborationFeedbackMessage,
  fromCollaborationRecipientId,
  toCollaborationRecipientId,
} from "./orchestration/collaboration-feedback-mapping.js";

// COMM-01-02：接到独立反馈进程的传输适配器（入队 ≠ 收件人已处理）。
export { CollaborationFeedbackTransport } from "./orchestration/collaboration-feedback-transport.js";

// COMM-01-02：本地文件队列传输适配器（开发/演示用，幂等写入）。
export { CollaborationOutboxTransport } from "./orchestration/collaboration-outbox-transport.js";

/**
 * COORD-02 §7（2026-11-21）：**生产侧盖章入口**。
 *
 * 宿主要发协作消息时走这里入箱：关系标识与代际只从 `CrossProjectAuthorizationStore`
 * 取，调用方/模型自报的章一律被忽略。与 `CollaborationFeedbackTransport`（真实 fork 链路）
 * 配合即为"盖章 → 映射 → 反馈进程"的完整时序。
 */
export {
  carriedAuthorizationIdentifier,
  enqueueWithAuthoritativeStamp,
  resolveAuthorizationStamp,
  type AuthorizationStampOutcome,
} from "./orchestration/collaboration-authorization-stamping.js";

/**
 * 2026-11-21（用户裁决 A）：**协作收件箱的只读读取出口**。
 *
 * 与 `taskSequenceStatus` 共用同一读出点（任务列表 + 待处理协作请求）；
 * 只读、身份隔离、授权过滤、分页。宿主也可直接用它自建读取入口。
 */
export {
  COLLABORATION_INBOX_READ_DEFAULT_PAGE_SIZE,
  COLLABORATION_INBOX_READ_MAXIMUM_PAGE_SIZE,
  buildPendingCollaborationView,
  createCollaborationInboxReadPort,
  type CollaborationInboxReadItem,
  type CollaborationInboxReadPort,
  type PendingCollaborationReadOutcome,
  type PendingCollaborationUnavailable,
  type PendingCollaborationView,
} from "./orchestration/collaboration-inbox-read.js";

/** 2026-11-21（用户裁决 C）：带原因分类的拒绝错误（宿主/调用方可判永久或暂时）。 */
export { FeedbackMessageRejectedError } from "./feedback-process/transport.js";

/**
 * COMM-01-02 / UI 消费前置（2026-12-02）：**待用户处理项**的公开只读/处置出口。
 *
 * 为什么导出：界面（TUI/GUI）需要呈现"有消息没送到、待用户决定"，但**不得直接解析**
 * `<state>/user-pending/items.jsonl`（那会把 UI 与核心内部布局耦合）。
 * 读写语义与核心一致：追加幂等、标记已处理保留历史、坏存储 fail-closed。
 */
import {
  UserPendingItemsStore,
  type UserPendingItem,
} from "./feedback-process/user-pending-items-store.js";

export {
  UserPendingItemsStore,
  type UserPendingItem,
} from "./feedback-process/user-pending-items-store.js";

/**
 * SENSITIVE-VIEW-01（2026-12-09）：敏感信息打码与用户聚焦揭示。
 *
 * 模型侧只见占位符；UI 聚焦时用 `issueFocusToken` + `revealWithFocusToken` 取原文，
 * 失焦/超时回退。映射只在内存保险库，不落盘。
 */
export {
  SensitivePlaceholderVault,
  maskSensitiveTextWithPlaceholders,
  parseSensitivePlaceholders,
  SENSITIVE_PLACEHOLDER_PREFIX,
  type SensitivePlaceholderSegment,
  type FocusRevealResult,
  type MaskedSensitiveEntry,
  type PlaceholderMaskingResult,
} from "./tools/sensitive-placeholder-masking.js";

/** 2026-11-21：死信的人工处置入口（CLI `feedback-outbox` 与宿主共用）。 */
export {
  FEEDBACK_DEAD_LETTER_SCHEMA_VERSION,
  FeedbackDeadLetterStore,
  type FeedbackDeadLetterEntry,
  type FeedbackDeadLetterRecord,
} from "./feedback-process/dead-letter.js";

/** 2026-11-21（用户裁决）：协作请求发送入口（门面/CLI 共用同一实现）。 */
export {
  sendCollaborationRequest,
  type CollaborationRequestOutcome,
  type CollaborationRequestRefusalCode,
  type CollaborationRequestServiceDeps,
  type SendCollaborationRequestInput,
} from "./orchestration/collaboration-request-service.js";

/** COORD-05（2026-11-22）：逐级请示的契约、路由、编排、呈交、写回与观测。 */
export {
  EscalationRequestStore,
  EscalationWorkflow,
  type EscalationHandleOutcome,
  type EscalationOpenOutcome,
} from "./orchestration/escalation-workflow.js";
export {
  appendEscalationDisposition,
  openEscalation,
  resolveEscalationChain,
  resolveEscalationTarget,
  type EscalationDispositionEntry,
  type EscalationDocumentReference,
  type EscalationRecord,
  type EscalationRoutingResolution,
  type EscalationState,
  type OpenEscalationOutcome,
} from "./orchestration/escalation-contract.js";
export {
  DecisionSubmissionStore,
  submitDecision,
  type DecisionChannel,
  type DecisionSubmissionRecord,
  type DecisionSubmissionServiceDeps,
  type SubmitDecisionOutcome,
} from "./orchestration/decision-submission.js";
export {
  DecisionWritebackStore,
  applyDecisionWriteback,
  type DecisionWritebackOutcome,
  type DecisionWritebackPorts,
  type DecisionWritebackRecord,
} from "./orchestration/decision-writeback.js";
export {
  createTaskChainDecisionPorts,
  type TaskChainDecisionPortsInput,
} from "./orchestration/task-chain-decision-ports.js";
export {
  applyUserDecision,
  type ApplyUserDecisionInput,
  type ApplyUserDecisionOutcome,
  type DecisionApplicationDeps,
} from "./orchestration/decision-application.js";
export {
  createClarificationUserChannel,
} from "./orchestration/clarification-decision-channel.js";
export {
  createSecretaryDecisionChannel,
  type SecretaryDecisionDispatcher,
  type SecretaryDecisionDispatchInput,
} from "./orchestration/secretary-decision-channel.js";
export {
  buildResponsibilityRecord,
  describeResponsibilityInstructions,
  type ResponsibilityRecord,
} from "./orchestration/responsibility-handoff.js";
export {
  EscalationObservationLedger,
  buildEscalationToolResult,
  buildStepNotification,
  type EscalationObservationSnapshot,
} from "./orchestration/escalation-context-observation.js";

// EVENT-01（2026-10-24）：控制通道（模型/工具门禁、取消能力、分阶段确认、崩溃重放）。
export {
  EventControlChannel,
  type EventControlChannelSnapshot,
  type EventGateDecision,
  type EventToolCancellationCapability,
} from "./orchestration/event-control-channel.js";

// EVENT-01（2026-10-24）：事故日志持久化（安装包状态入口 + 崩溃重放；损坏不覆盖）。
export {
  EVENT_INCIDENT_JOURNAL_SCHEMA_VERSION,
  EventIncidentJournal,
  EventIncidentJournalRevisionConflictError,
  type EventIncidentJournalReadOutcome,
  type EventIncidentJournalRecord,
} from "./orchestration/event-incident-journal.js";

// EVENT-01（2026-10-24）：生产事件源（崩溃类工具错误 / 连续 3 次 provider 失败 / 60 秒去重）。
export {
  EventSourceBridge,
  type EventSourceGateDecision,
} from "./orchestration/event-source-bridge.js";
export {
  EVENT_SOURCE_MERGE_WINDOW_SECONDS,
  PROVIDER_FAILURE_THRESHOLD,
  EventSourceDeduplicator,
  ProviderFailureCounter,
  evaluateToolFailureSignal,
  isCrashLikeToolFailure,
  type EventSourceSignal,
} from "./orchestration/event-source-policy.js";


// RELOCATE-01-03（2026-10-24）：控制面重定位（用户确认 + 备份/原子写 + 旧根保留）。
export {
  relocateProjectRegistration,
  type RelocateProjectOutcome,
} from "./orchestration/project-relocation-service.js";

function toPublicRecoveryMissionView(view: {
  missionIdentifier: string;
  exists: boolean;
  reconciliationRequired: boolean;
  status: string | null;
  isCorrupted: boolean;
  pendingTaskCount: number | null;
  hasTrustedCheckpoint: boolean;
  isLeaseActive: boolean;
  /**
   * GUI-02-04（2026-11-08）：恢复前**必须重新鉴权**的能力类型。
   * 一次性授权不随恢复延续 ⇒ 界面据此提示"还差重新鉴权"，
   * 而不是让用户以为点一下就能恢复。
   */
  requiredReauthorizationTypes?: string[];
}): PublicRecoveryMissionView {
  return {
    missionIdentifier: view.missionIdentifier,
    exists: view.exists,
    reconciliationRequired: view.reconciliationRequired,
    status: view.status,
    isCorrupted: view.isCorrupted,
    pendingTaskCount: view.pendingTaskCount,
    hasTrustedCheckpoint: view.hasTrustedCheckpoint,
    isLeaseActive: view.isLeaseActive,
    requiredReauthorizationTypes: view.requiredReauthorizationTypes ?? [],
  };
}


type MainAgentDelegationGroup = {
  title?: unknown;
  description?: unknown;
  targetSecondary?: unknown;
  executionPath?: unknown;
  assignedFileList?: unknown;
};

type MainAgentDelegationParseResult =
  | { readonly kind: "non-delegate" }
  | { readonly kind: "delegation"; readonly groups: ReadonlyArray<MainAgentDelegationGroup> }
  | { readonly kind: "invalid"; readonly errorMessage: string };
