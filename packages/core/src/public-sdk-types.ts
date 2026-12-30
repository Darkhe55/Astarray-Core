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
import type { StartupRecoveryPolicy } from "./orchestration/startup-recovery-policy.js";
import type { ToolPublicDocumentationRegistryEntry } from "./tools/tool-public-documentation-registry.js";
import type { BackupDeletionAuthorizationControlPort } from "./core/types.js";
import type { InstallationGateUserPort } from "./tools/installation-gate-guard.js";
import type {
  CrossProjectResourceIoPort,
  CrossProjectTargetHumanEditGuardPort,
} from "./orchestration/cross-project-authorization-store.js";
import type {
  ProviderRuntimeCapability,
  ProviderRuntimeRegistry,
} from "./runtime/provider-runtime-registry.js";
import type { SandboxExecutionBackend } from "./execution/process-execution-controller.js";
import type { RegisterExecutionEnvironmentInput } from "./execution/execution-contract.js";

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
      /** 主回合（含自动汇总回合）终态通知：供 GUI 订阅触发回复对账。 */
      eventType: "main-turn-finished";
      missionIdentifier: string;
      status: "done" | "blocked";
    }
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
> & {
  /**
   * 用户入口文本打码（供 GUI 在自行持久化用户消息气泡前调用；原文只入内存保险库，幂等）。
   * 用交叉类型而非 Pick<MainController> 声明，避免给核心控制器加门面专属方法。
   */
  maskUserIngressTextForDisplay(text: string): string;
};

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

export interface PublicApplicationOptions {
  stateDirectory: string;
  /**
   * 工作区根（2026-10-02）：工具写入与**产物对账**共同使用的工作区目录。
   * 缺省为进程 cwd；嵌入方（含测试）应显式指定，避免写入宿主仓库。
   */
  workspaceRootPath?: string;
  /**
   * GUI-02-03（2026-11-08）：**所属项目标识**。
   *
   * 与范围判定（`registeredProjectRoots`）同源：装配层用它登记工程根，
   * 这里透传给运行时，使**新建 mission 的摘要记录所属项目**，
   * 历史列表才能呈现卡内点名的「项目」字段。
   * 缺省时运行时按既有约定回退为 `"workspace"`（**行为不变**）。
   */
  projectIdentifier?: string;
  /**
   * E2（2026-11-25）：按平台自动探测沙箱后端（缺省 false）。
   *
   * 产品入口（CLI `run --sandbox-weak`）显式开启；探测不到组件时后端为 null ⇒ 一律拒绝执行。
   */
  isSandboxBackendAutoDetected?: boolean;
  /**
   * E2：允许强档不可用时回退到**弱档**（受限令牌 + Low IL）。默认 false。
   *
   * 弱档**读不设防**，必须由用户显式开启；未开启 `isSandboxBackendAutoDetected` 时拒绝（不猜）。
   */
  isSandboxWeakIsolationEnabled?: boolean;
  /** E2：强制弱档（跳过强档探测；仍需 isSandboxWeakIsolationEnabled=true）。 */
  isSandboxWeakIsolationForced?: boolean;
  /**
   * V23-1：默认装配受控 Node 环境（标识 `node`，含 node/npm 白名单与资源限额）。默认 true；显式 false 禁用。
   * 注意环境登记本身不含沙箱后端；后端仍由 `isSandboxBackendAutoDetected` 或 `sandboxExecutionBackend` 决定。
   */
  enableDefaultNodeEnvironment?: boolean;
  /** E2：自动探测/弱档时用于定位随包辅助程序的根目录（缺省进程 cwd）。 */
  sandboxApplicationRootPath?: string;
  /**
   * WIRING-04 整链验收缝（方案 ③，2026-11-25）：任务创建后、首次 provider 请求前的钩子。
   *
   * 只用于测试/宿主集成；缺省不调用，不改变生产行为。
   */
  onMissionPrepared?: (observation: {
    readonly missionIdentifier: string;
    readonly projectIdentifier: string | null;
    readonly conversationIdentifier: string | null;
    readonly taskIdentifiers: readonly string[];
    readonly taskSequenceIdentifier: string | null;
    readonly sequenceOwnerAgentInstanceIdentifier: string | null;
  }) => Promise<void> | void;
  /** GUI-04-06：开启时段检测器（缺省关闭；GUI 作为宿主显式开启）。 */
  isWorkWindowResumeMonitorEnabled?: boolean;
  /** GUI-04-06：rest→working 时自动恢复被休息挡住的 mission（缺省开启）。 */
  isWorkWindowAutoResumeEnabled?: boolean;
  /**
   * 启动自动恢复策略（可选）：缺省读状态目录里的 policy.json；
   * 宿主可整体覆盖（测试/嵌入式）而不落盘。
   */
  startupRecoveryPolicy?: StartupRecoveryPolicy;
  /** 启动后自动执行恢复（默认 false；策略关闭时仍不会恢复）。 */
  isStartupRecoveryOnBootEnabled?: boolean;
  /**
   * 无感更新第 0 期卡 B（standby 模式）：只纯内存构造 facade/runtime，不启动调度/触发器/定时器/
   * feedback 子进程、不跑启动恢复扫描与补扫、不写业务状态文件；需调 activate() 激活后方可执行任务。
   */
  deferStart?: boolean;
  /**
   * 2026-12-15（P3）：长任务周期汇报阈值（毫秒）。
   *
   * mission 连续运行超过该时长即由主 Agent 生成一次进展汇报
   * （进展/安排/问题），并允许其顺带取消确需调整的下级任务。
   * 缺省 5 小时；`<= 0` 关闭。重启后按"上次汇报时刻"续算，不重复汇报。
   */
  longRunReportThresholdMs?: number;
  mode: AgentMode;
  /** 运行时选择：mock（离线）或 provider（真实 Provider，T07D-R2）。 */
  runtime?: "mock" | "provider";
  /** Provider 配置（runtime=provider 时必填；只含受保护凭据引用）。 */
  provider?: PublicProviderConfiguration;
  /** 可选：会话/Agent 可切换的其他模型配置（同 registry、不同 endpoint/credential）。 */
  modelConfigurations?: Array<{
    providerId: string;
    modelIdentifier: string;
    /** ADR-0026：账户/配置唯一标识（同协议多账户必需；缺省回退 providerId+model）。 */
    configurationId?: string;
    baseUrl: string;
    protectedCredentialReferenceId: string;
    requestTimeoutMilliseconds: number;
    maxOutputTokens?: number;
    allowedModelIdentifiers?: string[];
  }>;
  /**
   * V19-P1-1：各层级显式指定下级模型时的可用模型列表解析（可选）。
   * 返回 null/undefined/空数组 ⇒ 未配置列表不加约束；仅显式给 modelIdentifier 时校验，继承路径不校验。
   */
  readonly resolveLevelAllowedModels?: (
    hierarchyLevel: number,
  ) =>
    | Promise<readonly string[] | null | undefined>
    | readonly string[]
    | null
    | undefined;
  /** Provider 运行时注册表（嵌入方注入；runtime=provider 且未提供则稳定失败）。 */
  providerRuntimeRegistry?: ProviderRuntimeRegistry;
  /**
   * R81（2026-10-31）：**目标模式开关透传**（缺省全关，不改变现有行为）。
   *
   * - `isGoalModeEnforcementEnabled`：门禁不通过时**阻断**派发（缺省只观察）；
   * - `isGoalCompletionRequired`：完成前要求目标证据齐备；
   * - `missionToolCallBudget`：任务级工具调用预算（与目标上限取更严）。
   */
  /**
   * R100（2026-11-01）：**模型任务分解**（缺省关；开启后由规划器产出多节点任务）。
   *
   * 需要 provider 运行时的 worker 工厂；mock 下保持单节点。
   */
  isModelTaskPlanningEnabled?: boolean;
  isGoalModeEnforcementEnabled?: boolean;
  isGoalCompletionRequired?: boolean;
  missionToolCallBudget?: number | null;
  /** 可选流式输出钩子（headless 写 stderr；不暴露内部字段）。 */
  streamOutput?: (missionIdentifier: string | null, text: string) => void;
  /** 显式对话模式（GUI 聊天）：无工具/产物时不要求完成控制事件。 */
  isConversationMode?: boolean;
  /** 权限询问默认有效期（秒）；null/缺省 = 无期限。 */
  permissionAskDefaultLifetimeSeconds?: number | null;
  /**
   * GUI-02-01 片①（2026-10-11）：权限询问**携带绝对身份**的上报口（可选）。
   *
   * 未提供时行为与之前**逐字一致**。CLI 侧用它登记 `PermissionAskRequestStore`
   * 的请求实体（该 store 按 `agent-memory/<owner>/permission-ask-requests/` 落盘）。
   */
  onPermissionAskWithIdentity?: (input: {
    ownerAgentInstanceId: string;
    taskId: string;
    message: string;
    /** 所属 mission（2026-12-17 补）：裁决批准后按它下发 unblock 唤醒任务。 */
    missionId: string;
  }) => void;
  /** 权限询问（含工具名与精确参数；GUI 登记待授权请求用）。 */
  onPermissionAsk?: (ask: {
    missionId: string;
    taskId: string;
    toolName: string;
    argumentsJson: string;
    explanation: string;
  }) => void;
  concurrency?: number;
  failureThreshold?: number;
  maximumLoopIterations?: number;
  /** 权威状态轮询间隔（毫秒）；测试可注入更小值。 */
  statusPollIntervalMilliseconds?: number;
  /**
   * T04：是否启用独立反馈进程。缺省 false（嵌入方自担进程拓扑；mock 测试保持离线）；
   * 产品入口（CLI run / GUI）应在真实 Provider 运行时显式开启，禁止退化为进程内定时器。
   */
  useFeedbackProcess?: boolean;
  /**
   * OBS-01／PERF-01-02（2026-11-08，第 83 轮）：**是否采集性能样本**。
   *
   * **缺省 false（保持既有行为不变）** —— 本卡明写「观察开销预算**先测再定**」，
   * 故**不在未测量开销的情况下默认打开**每次工具调用都追加一行 JSONL 的行为。
   * 打开后，工具循环的样本会经编排层补齐身份并落库到
   * `<stateDirectory>` 下的性能样本文件，从而让 `queryPerfOverview`（CLI/GUI 只读概览）
   * **在生产里真的看得见数据**。
   *
   * 此前该链路**从未接线**（`perfSampleSink` 只被声明、只有测试传过）⇒ 概览恒空。
   */
  isPerformanceCollectionEnabled?: boolean;
  /**
   * WEB-SEARCH-01：自定义搜索接口的 API Key 解析端口（宿主注入，如 GUI 凭据库）。
   * 核心不认识凭据库；未提供 ⇒ webSearch 调用如实报「配置不完全」。
   */
  webSearchApiKeyResolver?: () => Promise<string | null>;
  /**
   * 2026-12-21（用户决策 13.5，多路径做实）：项目全部文件夹根解析端口（宿主注入，
   * 如 GUI 的 ManagedProjectStore）。返回该项目的**所有**文件夹绝对路径
   * （含第一个）；未提供 ⇒ 仅任务工作区根 + FolderGrant 扩展（既有行为）。
   * 核心不读 GUI 存储，只消费该端口。
   */
  projectWorkspaceRootsProvider?: (
    projectIdentifier: string,
  ) => Promise<ReadonlyArray<string>>;
  /**
   * 13.8（2026-12-22，完成汇报双模式）：`proactive`（默认，B 模式）= 同一主 Agent
   * 回合派生的全部子任务到达终态时唤醒主 Agent 做一次汇总回复；
   * `index-only`（A 模式）= 只写报告索引，用户下次交流时按需转述。
   */
  mainAgentCompletionReportPolicy?: "proactive" | "index-only";
  /**
   * EVENT-01（2026-10-24）：生产事件源默认开启；传 `false` 关闭。
   */
  isEventControlEnabled?: boolean;
  /**
   * OBS-01／DIAG-01（2026-11-08，第 85 轮）：**是否采集诊断事件**。
   *
   * **缺省 false（保持既有行为不变）** —— 新写入路径不擅自默认开启；
   * 是否默认开启**属决策事项**。
   * 打开后：工具循环上报的**真实执行失败**（工具执行报错）经编排层补齐身份后落库，
   * 使 `queryDiagnosticSummary`（CLI/GUI 只读诊断）**在生产里真的看得见数据**。
   *
   * **不会采集**（卡内硬约束：拒绝/取消与程序故障分开）：
   * 权限拒绝、工具不存在、敏感内容禁读、作用域待授权/被拒等**执行前拒绝**，以及**取消**。
   */
  isDiagnosticCollectionEnabled?: boolean;
  /** CLUSTER-01：实验性诊断聚类（**缺省关**，与采集开关相互独立）。 */
  isDiagnosticClusteringEnabled?: boolean;
  /** G2（第 130 轮）：活锁/循环守卫开关。**缺省 false**。 */
  isProgressGuardEnabled?: boolean;
  /** G2（第 162 轮）：任务链总调用预算（缺省 undefined ⇒ 200，**默认行为不变**）。 */
  progressGuardTaskTotalCallBudget?: number;
  /** G3（第 133 轮）：高严谨性强制事实验证开关。**缺省 false**。 */
  /**
   * G5（2026-11-08 第 235 轮）：**早停 ⇒ 从检查点有界续跑**（缺省关）。
   * 仅当工具循环明确上报早停、且本任务续跑次数 < 2 时续跑。
   */
  /** R147：主 Agent 自动提交提案（缺省关；ponder 模式输出为 JSON 提案时提交）。 */
  isMainAgentProposalAutoSubmitEnabled?: boolean;
  isCheckpointResumeEnabled?: boolean;
  /** G1（第 245 轮）：**Git 集成**（缺省不启用）。传入即构造分配器/验证器/报告存储/恢复点/协调器。
   *  ⚠️ 不含目标分支合并（AGENTS.md 五道门禁）⇒ 本层无"自动合并"开关。 */
  gitIntegration?: { repositoryPath: string; targetBranchName: string };
  /**
   * G4（2026-11-08 第 281 轮）：**工具公开用法登记**（缺省空 ⇒ 不注入任何说明）。
   *
   * 产品**默认不内置**任何登记内容：`examples`/`limitations` 无法从描述符推导，
   * 必须由使用方显式登记（禁止编造）。
   */
  toolDocumentationRegistry?: Record<string, ToolPublicDocumentationRegistryEntry>;
  isHighRigorEnforcementEnabled?: boolean;
  /** T04：反馈进程入口模块路径；缺省按包内 dist 入口自动解析。 */
  feedbackProcessModulePath?: string | null;
  /**
   * 检查点 B：可信认证用户标识。缺省取宿主用户上下文；两者都不可用时为 null，
   * 此时需要人工授权的操作一律 fail-closed（不再伪造固定 "sdk-user"）。
   */
  authenticatedUserId?: string | null;
  /** 检查点 B：主 Agent 实例 ID；缺省逐运行时唯一生成。 */
  mainAgentInstanceId?: string;
  /** 检查点 B：删除备份的交互授权端口（协同模式逐次授权；缺端口即拒绝且不等待）。 */
  backupDeletionControlPort?: BackupDeletionAuthorizationControlPort | null;
  /** 检查点 B：安装交互端口（询问已有资源 + 精确计划逐次授权；缺端口即拒绝且不等待）。 */
  installationUserPort?: InstallationGateUserPort | null;
  /**
   * GUI-02-02 专用流程（2026-10-12）：**由界面承载安装询问**（独立于普通授权卡）。
   *
   * 置为 `true` 时，门面**自建** `InstallationInquiryRegistry` 与界面侧通道，
   * 并由 `listPendingInstallationInquiries()` / `answerInstallationInquiry()` /
   * `decideInstallationAllowOnce()` 供界面读取与回答。
   *
   * **与 `installationUserPort` 互斥**：两者都提供时以 `installationUserPort` 为准
   * （显式注入的宿主实现优先）。**未开启任一者 ⇒ 安装 fail-closed**（维持既有语义）。
   */
  isInstallationGateOnInterface?: boolean;
  /** 界面承载安装询问时的等待上限（毫秒；必须为正数）。缺省 15 分钟。 */
  installationInquiryTimeoutMilliseconds?: number;
  /**
   * PROJECT-01-04：跨项目传输的资源 I/O 端口。
   *
   * 未注入时跨项目只读/导入会**如实失败**（不伪装成功）——SDK 消费者必须显式提供
   * 受控的读写实现，避免"回执成立但文件不存在"的假完成。
   */
  crossProjectResourceIo?: CrossProjectResourceIoPort | null;
  /** PROJECT-01-04：目标人工改动守卫（缺守卫且目标已存在 ⇒ 拒绝覆盖，fail-closed）。 */
  crossProjectHumanEditGuard?: CrossProjectTargetHumanEditGuardPort | null;
  /**
   * RELIABILITY-01-02 · R4：幂等账目损坏时是否仍允许启动。
   *
   * 缺省 false ⇒ **fail-closed 拒绝启动**（`idempotency-ledger-corrupted`），
   * 避免把"既有 claim 读不全"当成"全新开始"而重复执行同一请求。
   * 显式传 true 才会沿用可解析条目继续（调用方自担重复副作用风险）。
   */
  allowCorruptedIdempotencyLedger?: boolean;
  /** 模型可用输入空间（token）；用于把全局上下文预算裁剪到模型窗口以内。 */
  modelInputSpaceTokens?: number | null;
  /**
   * EXEC-01-02（2026-11-30）：**注入沙箱执行后端**（测试/嵌入缝）。
   *
   * 缺省 undefined ⇒ 按平台探测（探测不到 ⇒ 拒绝执行，不降级宿主）；null ⇒ 明确不可用。
   */
  sandboxExecutionBackend?: SandboxExecutionBackend | null;
  /**
   * EXEC-01-02（2026-11-30）：**启动时登记的执行环境**（宿主提供）。
   *
   * 额外追加宿主自定义环境（默认 `node` 环境由 `enableDefaultNodeEnvironment` 控制，默认同名不覆盖）。
   */
  executionEnvironmentRegistrations?: readonly RegisterExecutionEnvironmentInput[];
}

/** 公开 Provider 配置：只含受保护凭据引用与允许列表，不含秘密内容。 */
export interface PublicProviderConfiguration {
  providerId: string;
  modelIdentifier: string;
  /**
   * ADR-0026（2026-12-11）：账户/配置的唯一标识。
   *
   * 同一协议（providerId）可以登记多个账户（不同 endpoint/凭据/模型），
   * 仅靠 (providerId, modelIdentifier) 无法区分 ⇒ 用 configurationId 精确选择。
   * 缺省时回退旧的 (providerId, modelIdentifier) 语义。
   */
  configurationId?: string;
  allowedModelIdentifiers: string[];
  requiredCapabilities?: ProviderRuntimeCapability[];
  baseUrl?: string | null;
  protectedCredentialReferenceId?: string | null;
  requestTimeoutMilliseconds?: number;
  /** 单次输出上限（来自模型能力；不传则用运行时默认）。 */
  maxOutputTokens?: number;
  /**
   * `baseUrl` 的来源：`true` = 取自受保护凭据条目，`false` = 取自调用方显式给出的端点。
   *
   * 为什么需要它（2026-10-10 真实 Provider 实测）：显式端点与凭据端点**可能不同形态**
   * （例如凭据存的是 OpenAI 形态 `…/v1`，而 `anthropic-messages` 需要完整端点
   * `…/anthropic/v1/messages`）。两者混用时，一个 404 会有**多种**可能解释；
   * 标明来源后，诊断能立刻回答"**我用的到底是谁的端点**"。
   */
  isEndpointFromCredential?: boolean;
}
