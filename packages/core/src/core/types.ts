/**
 * 核心领域类型（T00 冻结契约）。
 * 命名遵循 IMPLEMENTATION_PLAN.md §3：含义完整、布尔加前缀、时间量带单位。
 * 本文件只定义契约，不包含行为实现（状态机、权限策略、DAG 等见后续任务）。
 */
import type { ContextPack } from "../orchestration/context-pack.js";
import type { AgentEvent } from "./events.js";

/** 三种运行模式，信任梯度：ponder < assist < devolve。 */
export type AgentMode = "ponder" | "assist" | "devolve";

/** Agent 运行状态。idle 是反馈工具唯一允许投递普通消息的状态。 */
export type AgentStatus =
  | "idle"
  | "busy"
  | "blocked"
  | "awaiting-user-authorization"
  | "awaiting-existing-resource-answer";

/** 任务状态迁移：pending → running → done | failed；blocked 用于等待人工裁决或非幂等不确定。 */
export type TaskStatus = "pending" | "running" | "blocked" | "done" | "failed";

/** 权限判定结果。ask 表示需要用户裁决（Assist 门禁）。 */
export type PermissionResult = "allow" | "ask" | "deny";

/** 工具风险类别，决定门禁行为。 */
export type ToolCategory = "readonly" | "restricted" | "forbidden";

/** 工具对目标内容的变更类型；除 none/create-only 外均属于破坏性变更。 */
export type ToolMutationKind =
  | "none"
  | "create-only"
  | "delete-resource"
  | "delete-content"
  | "overwrite"
  | "replace"
  | "truncate"
  | "delete-protected-backup";

/** 工具处理变更前备份的方式。删除受保护备份是唯一无 pre-image 的特权例外。 */
export type ToolBackupPolicy =
  | "not-required"
  | "automatic-preimage"
  | "protected-vault-deletion";

/** 标准门禁之外的参数级授权策略。 */
export type ToolAuthorizationPolicy =
  | "standard"
  | "backup-vault-action"
  | "backup-deletion";

export const DESTRUCTIVE_TOOL_MUTATION_KINDS = [
  "delete-resource",
  "delete-content",
  "overwrite",
  "replace",
  "truncate",
  "delete-protected-backup",
] as const satisfies readonly ToolMutationKind[];

export const TOOL_MUTATION_KINDS_REQUIRING_AUTOMATIC_BACKUP = [
  "delete-resource",
  "delete-content",
  "overwrite",
  "replace",
  "truncate",
] as const satisfies readonly ToolMutationKind[];

/**
 * 消息优先级，跨类型比较用（高 → 低）。
 * 同优先级内严格 FIFO（ADR-0003）；permission-ask 由 ADR-0007 增补。
 */
export const MESSAGE_PRIORITY_ORDER = [
  "instruction",
  "backup-deletion-warning",
  "failure",
  "permission-ask",
  "ambiguous",
  "success",
] as const;
export type MessagePriority = (typeof MESSAGE_PRIORITY_ORDER)[number];

/**
 * Agent 层级。agentInstanceId 用于标识该层级中的具体 Agent 个体。
 * T08C 扩展四层：main（战略主 Agent）→ secondary（次级调度/集成）
 * → tertiary（任务执行）→ quaternary（三级委派的严格子链执行者）。
 */
export type AgentRole = "main" | "secondary" | "tertiary" | "quaternary";

/** 反馈进程 IPC 协议版本。版本不兼容时必须拒绝通信（T04）。 */
export const FEEDBACK_PROTOCOL_VERSION = 1;

/** 冻结决策常数（对应 IMPLEMENTATION_PLAN.md §2）。 */
export const DEFAULT_TOOL_FAILURE_THRESHOLD = 3;
export const DEFAULT_MAX_DELIVERY_BACKOFF_SECONDS = 10_800;
export const DEFAULT_BACKOFF_RESET_SECONDS = 2;
export const DEFAULT_MAX_CONCURRENCY = 4;
export const MIN_CONCURRENCY = 1;
export const MAX_CONCURRENCY = 32;
export const ASSIST_SESSION_AUTHORIZATION_TTL_MINUTES = 10;
export const TASK_CHAIN_SCHEMA_VERSION = 1;
export const AGENT_WORK_ARCHIVE_SCHEMA_VERSION = 1;
export const DESTRUCTIVE_BACKUP_MANIFEST_SCHEMA_VERSION = 1;
export const AGENT_TASK_SEQUENCE_SCHEMA_VERSION = 1;
export const GIT_RECOVERY_POINT_SCHEMA_VERSION = 1;

export const AGENT_MODE_DISPLAY_NAMES = {
  ponder: "思索模式",
  assist: "协同模式",
  devolve: "放权模式",
} as const satisfies Record<AgentMode, string>;

export const BACKUP_DELETION_AUDIT_PRIORITY = "high" as const;

/**
 * 工具描述。主 Agent 只获得 name + summary（预览）；
 * 次级 Agent 获得完整描述；三级 Agent 只获得任务所需子集。
 */
export interface ToolDescriptor {
  name: string;
  summary: string;
  category: ToolCategory;
  mutationKind: ToolMutationKind;
  backupPolicy: ToolBackupPolicy;
  authorizationPolicy: ToolAuthorizationPolicy;
  supportedTaskTypes: string[];
  /**
   * 工具副作用是否可安全重放（RELIABILITY-01-02 · R1，2026-10-02）。
   *
   * 由工具实现方按**实现语义**声明，是恢复分类的权威依据（不靠调用方猜测）：
   * - `true`：重放不产生额外副作用（只读、条件幂等如"目标已存在即拒"）；
   * - `false`：重放可能产生重复副作用（覆盖写、删除、远端写入）。
   *
   * 缺失时视为 `false`（保守：不得因此把非幂等工具判为可重试）。
   */
  isIdempotent: boolean;
  /** 可选：工具实现方声明的典型耗时（毫秒）；用于工具组时间预算估算。 */
  estimatedDurationMilliseconds?: number;
  /** 工具入参 schema（zod/JSON schema 形态），由 runtime 注入给执行层。 */
  inputSchema: unknown;
  /**
   * 工具组分类（TOOL-GROUP-01，2026-12-13）：按职责面归组的标签
   * （如 "file"/"task"/"evidence"/"environment"/"execution"/"paint"/"goal"/
   * "recall"/"diagnostic"/"index"/"temp"）。分类是治理元数据：索引、暴露面
   * 统计与"默认非直接调用"分组隐藏都以此为准；缺省为 undefined（未分组，
   * 不影响注册与执行）。
   */
  toolGroup?: string;
}

/**
 * 工具内部的备份凭证。该结构只能在工具/恢复子系统内部流转，
 * 不得放入 AgentRunInput、工具 outputText、提示词、TUI 对话或反馈消息。
 */
export interface ToolBackupReceipt {
  backupIdentifier: string;
  createdAtIso: string;
  mutationKind: (typeof TOOL_MUTATION_KINDS_REQUIRING_AUTOMATIC_BACKUP)[number];
  targetFingerprintBeforeMutation: string;
  backupContentHash: string;
  restoreCapabilityIdentifier: string;
}

/** 受控备份库工具支持的操作；删除由独立特权入口处理。 */
export type BackupVaultAction = "list" | "read" | "restore";

/**
 * 备份公开摘要（AR-01 DTO）。
 * 只包含逻辑元数据；不得包含对象哈希、恢复能力标识或物理存储路径。
 */
export interface BackupSummary {
  backupIdentifier: string;
  createdAtIso: string;
  toolName: string;
  /** 备份所保护的逻辑目标路径（工作区语义，非保管库物理路径）。 */
  targetPath: string;
  mutationKind: (typeof TOOL_MUTATION_KINDS_REQUIRING_AUTOMATIC_BACKUP)[number];
  status: "active" | "quarantined" | "purged";
  quarantinedAtIso: string | null;
  purgedAtIso: string | null;
}

/**
 * 受控读取结果（AR-01）：显式编码与媒体类型。
 * 文本内容以 utf-8 原文返回；二进制内容以 base64 返回，不做无条件 UTF-8 解码损坏。
 */
export interface ReadBackupResult {
  encoding: "utf-8" | "base64";
  mediaType: string;
  content: string;
}

// ─── T06D：高严谨性事实验证（ADR-0016） ─────────────────────────────────

/** 任务严谨性等级。 */
export type RigorLevel = "standard" | "high";

/** 证据关系（factVerification 输出允许的全部关系，无最终合格判定）。 */
export type EvidenceRelation =
  | "supported"
  | "contradicted"
  | "mixed"
  | "insufficient"
  | "unavailable";

/** 资料来源类型（决定证据权重排序）。 */
export type EvidenceSourceType =
  | "official"
  | "independent"
  | "aggregator"
  | "agent-self";

export interface EvidenceSourceEntry {
  entryType: "source";
  claimIdentifier: string;
  title: string;
  publisherOrAuthor: string;
  directLinkOrDocumentId: string;
  publishedAtIso: string | null;
  retrievedAtIso: string;
  /** 相关摘录摘要（不得包含完整正文；正文以 contentHash 可追溯）。 */
  relevantExcerptSummary: string;
  contentHash: string;
  sourceType: EvidenceSourceType;
}

export interface EvidenceLocalExperimentEntry {
  entryType: "local-experiment";
  claimIdentifier: string;
  environmentSummary: string;
  stepsOrCommands: string[];
  inputSummary: string;
  exitStatus: "success" | "failure" | "not-run";
  observation: string;
  artifactHash: string | null;
  replayableLimitation: string | null;
}

export interface EvidenceReasoningEntry {
  entryType: "reasoning";
  claimIdentifier: string;
  premises: string[];
  uncertainty: string;
}

export type EvidenceBundleEntry =
  | EvidenceSourceEntry
  | EvidenceLocalExperimentEntry
  | EvidenceReasoningEntry;

/**
 * 证据包（辅助材料）。即使覆盖门禁通过，也只能说明验证流程已执行，
 * 不能替用户作业务、法律、安全或质量上的最终合格判断。
 */
export interface EvidenceBundle {
  schemaVersion: number;
  claimIdentifier: string;
  /** Agent 生成的解释绑定具体 agentInstanceId；外部资料保留发布者与链接。 */
  builderAgentInstanceId: string;
  createdAtIso: string;
  entries: EvidenceBundleEntry[];
  relation: EvidenceRelation;
  coverageNotes: string[];
  limitations: string[];
}

/** 协同模式删除备份时发给用户的单次、精确授权请求。 */
export interface BackupDeletionAuthorizationRequest {
  authorizationRequestId: string;
  requestingAgentInstanceId: string;
  toolCallId: string;
  backupIdentifiers: string[];
  warningText: string;
  createdAtIso: string;
  /** 必须为 false：删除备份授权禁止会话级记忆。 */
  canRememberForSession: false;
}

/** 用户通过专用控制通道作出的单次授权决定。 */
export interface BackupDeletionAuthorizationDecision {
  authorizationRequestId: string;
  requestingAgentInstanceId: string;
  decision: "allow-once" | "deny";
  authorizedBackupIdentifiers: string[];
  expectedVaultRevision: number;
  expiresAtIso: string;
}

/** 删除备份的不可删除审计记录；high 表示在审计视图中优先展示。 */
export interface BackupDeletionAuditRecord {
  auditRecordId: string;
  recordedAtIso: string;
  requestingAgentInstanceId: string;
  mode: AgentMode;
  backupIdentifiers: string[];
  outcome: "authorized" | "rejected" | "quarantined" | "purged" | "failed";
  reviewPriority: typeof BACKUP_DELETION_AUDIT_PRIORITY;
  previousRecordHash: string | null;
  recordHash: string;
}

/** 专门传递删除备份授权，不走只向 idle Agent 投递的普通消息队列。 */
export interface BackupDeletionAuthorizationControlPort {
  requestAuthorization(
    request: BackupDeletionAuthorizationRequest,
  ): Promise<BackupDeletionAuthorizationDecision>;
}

/** 工具在执行破坏性变更前调用的本地备份端口，不对模型暴露。 */
export interface ToolBackupServicePort {
  createPreMutationBackup(input: {
    toolName: string;
    targetPath: string;
    mutationKind: (typeof TOOL_MUTATION_KINDS_REQUIRING_AUTOMATIC_BACKUP)[number];
  }): Promise<ToolBackupReceipt>;
  /**
   * TOCTOU 闭环校验：确认目标在备份后未被第三方修改。
   * 变更工具写入前必须调用；不一致时中止写入。
   */
  verifyTargetUnchanged(
    targetPath: string,
    expectedFingerprint: string,
  ): Promise<boolean>;
}

/** 主 Agent 得到的工具预览：只有名称和一句话摘要，不含用法。 */
export interface ToolDescriptorPreview {
  name: string;
  summary: string;
}

export type TaskDependencyNodeStatus = TaskStatus;

export interface TaskDependencyNode {
  id: string;
  description: string;
  dependsOn: string[];
  taskType: string;
  toolNames: string[];
  assignedAgentId: string | null;
  status: TaskDependencyNodeStatus;
  resultLocation: string | null;
  /**
   * ALIGN-02-02（2026-10-28）：该执行节点的**验收要求**（本地规划产物或降级节点可为空）。
   *
   * 语义：这是"做到什么算完成"的声明，**不是**完成证明；完成仍由完成门禁/
   * 产物登记判定。旧任务链文档没有该字段 ⇒ 读取方按"未声明"处理。
   */
  acceptanceCriteria?: string;
  /**
   * ALIGN-02-03（2026-11-05）：执行节点优先级（缺省 0 = 用户层）。
   *
   * 由本地规划契约固定：模型规划的节点恒为 1（Agent 派生），候选稿不得自带；
   * ready set 选择按此值参与稳定排序。
   */
  priorityTier?: number;
  /**
   * COMM-01-02（2026-10-25）：**本任务的发布者信箱**。
   *
   * 用户澄清："反馈…**每条任务的反馈路径默认走任务发布者的反向通道**"。
   * 因此发布者在发布任务时须记下自己的信箱，执行者据此回报；
   * 未记录时调用方须**如实报告回退**（见 `task-publisher-feedback-route.ts`），
   * 不得默认按"上下级"推断去向。
   *
   * 可选以兼容既有任务链文档（旧文档无此字段 ⇒ 走回退并如实说明）。
   */
  publishedByRecipientId?: string | null;
  /**
   * WIRING-04-04（方案 A，2026-11-18 用户裁决）：**该节点来自哪个个体任务序列节点**。
   *
   * 只有三个字段齐全时读取方才会建立/使用**精确映射**；
   * 缺失即视为来源不可考（不得按名称或最近任务猜）。
   */
  /**
   * D4（2026-11-23 产品裁决）：**执行尝试序号**（权威派发器在任务链节点上持久化）。
   *
   * 单调递增：真正重新执行才 +1；旧信封缺字段 ⇒ 消费端视为不可验证（不猜测当前值）。
   */
  executionAttempt?: number;
  sourceSequenceTaskIdentifier?: string;
  /**
   * COORD-05 05-05（2026-11-22）：**本节点显式依赖的决定**。
   *
   * 只有列在这里（或命中写回记录 affected 步骤）的节点在该决定写回前等待；
   * 旧文档没有该字段 ⇒ 视为不依赖任何决定。
   */
  dependsOnDecisionIdentifiers?: ReadonlyArray<string>;
  sourceSequenceIdentifier?: string;
  sourceSequenceOwnerAgentInstanceIdentifier?: string;
}

/**
 * 版本化任务链文档（T03 持久化）。
 * 存放于 .astarray/missions/<missionId>/task-chain.json（ADR-0004）。
 */
export interface TaskChainDocument {
  /**
   * WIRING-04-01：**协调消息的应用证据**（与任务状态写在同一个文档、同一次原子提交）。
   *
   * 有了它，"是否已应用过这条消息"不再需要在另一个存储里查，
   * 也不再依赖"读-判-写"的跨存储推断。
   */
  coordinationApplicationEvidence?: ReadonlyArray<{
    readonly messageIdentifier: string;
    readonly appliedAtIso: string;
    readonly resultingTaskStatus: "done" | "failed";
  }>;
  /**
   * COORD-05 05-05（2026-11-22）：**决定写回证据**。
   *
   * 与任务状态写在同一个文档、同一次原子提交；`decisionIdentifier` 幂等
   * （同一决定只追加一次），并记录来源、影响步骤与写回时间。
   */
  decisionApplicationEvidence?: ReadonlyArray<{
    readonly decisionIdentifier: string;
    readonly escalationRequestIdentifier: string;
    readonly source: "agent" | "user";
    readonly summary: string;
    readonly affectedStepIdentifiers: ReadonlyArray<string>;
    readonly appliedAtIso: string;
  }>;
  schemaVersion: number;
  missionId: string;
  revision: number;
  updatedAtIso: string;
  tasks: TaskDependencyNode[];
}

/** 反馈消息载荷（payload.kind 与 envelope.priority 必须一致，见 schema 校验）。 */
export type FeedbackMessagePayload =
  | { kind: "success"; summary: string }
  | { kind: "failure"; failureReason: string; currentStateSummary: string }
  | {
      kind: "permission-ask";
      toolName: string;
      argumentsJson: string;
      explanation: string;
    }
  | {
      kind: "backup-deletion-warning";
      authorizationRequestId: string;
      requestingAgentInstanceId: string;
      backupIdentifiers: string[];
      warningText: string;
      canRememberForSession: false;
    }
  | { kind: "ambiguous"; unclearPoints: string[]; requestedInformation: string }
  | { kind: "instruction"; instructionText: string }
  | {
      kind: "existing-resource-inquiry";
      inquiryId: string;
      requiredCapabilitySummary: string;
      intendedUse: string;
      compatibleCandidateTypes: string[];
    }
  | {
      /**
       * COMM-01-02（2026-10-24，用户批准协议扩展 a）：
       * **协作请求**——经唯一上级转达、进入收件人协作收件箱。
       * 与 `success`/`failure` 文本通道区分：查询时可判定为协作消息。
       */
      kind: "collaboration-request";
      messageIdentifier: string;
      correlationIdentifier: string;
      taskIdentifier: string;
      /**
       * COMM-01-02 修正（2026-11-11）：**回复所依据的原任务产物**。
       *
       * 只有 `taskIdentifier` 时，接收方知道"是哪个任务的回复"，但不知道"依据哪份产物、哪个 revision"。
       * 可选：无产物的回复（如口头确认）仍合法，保持向后兼容。
       */
      artifactReferences?: Array<{ artifactIdentifier: string; revision: number }>;
      /**
       * 是否携带产物信息。**未填写时必须显式告知投递者"没有产物相关信息"**，
       * 而不是让字段缺失被误解为"已检查且无问题"。
       */
      artifactReferenceStatus?: "provided" | "not-provided";
      /** 该消息是否**要求产物证明**（门禁据此决定是否必须通过版本核对）。 */
      requiresArtifactProof?: boolean;
      summary: string;
      authorizationEpoch: number;
      hopCount: number;
    }  | {
      kind: "assist-installation-request";
      authorizationRequestId: string;
      nonce: string;
      sourceUrlOrRegistry: string;
      packageOrRepositoryIdentifier: string;
      pinnedVersionOrCommit: string | null;
      integrityInformation: string | null;
      targetPathOrScope: string;
      packageManager: string;
      parametersJson: string;
      requiresNetwork: boolean;
      hasInstallScripts: boolean;
      expectedChangesSummary: string;
      canRememberForSession: false;
    };

/**
 * 反馈消息的原始信息来源。
 * 转发消息必须保留原始来源，不能把路由或转发 Agent 记录为原始来源。
 */
export type FeedbackMessageSource =
  | {
      sourceType: "user";
      sourceIdentifier: string;
    }
  | {
      sourceType: "agent";
      /** 单次 Agent 生命周期内稳定、全局唯一且不得复用的个体标识。 */
      agentInstanceId: string;
      agentRole: AgentRole;
    }
  | {
      sourceType: "system";
      sourceIdentifier: string;
      componentName: string;
    };

/** 次级与三级 Agent 工作存档中的条目类别。 */
export type AgentWorkArchiveEntryType =
  | "assignment"
  | "progress"
  | "decision"
  | "result"
  | "failure"
  | "handoff";

/**
 * 单条工作存档。存档保存可恢复、可复用的工作摘要与产物引用，
 * 不默认保存完整模型上下文、原始大输出或敏感值。
 */
export interface AgentWorkArchiveEntry {
  archiveEntryId: string;
  recordedAtIso: string;
  taskId: string | null;
  entryType: AgentWorkArchiveEntryType;
  summary: string;
  artifactReferences: string[];
}

/**
 * 每个次级/三级 Agent 个体拥有一个独立工作存档文件。
 * 路径：.astarray/missions/<missionId>/agents/<agentInstanceId>/work-archive.json
 */
export interface AgentWorkArchiveDocument {
  schemaVersion: number;
  missionId: string;
  agentInstanceId: string;
  agentRole: "secondary" | "tertiary";
  revision: number;
  updatedAtIso: string;
  entries: AgentWorkArchiveEntry[];
}

/** 上级 Agent 选择性附加到新任务或重新调用中的存档快照引用。 */
export interface AgentWorkArchiveAttachment {
  archiveOwnerAgentInstanceId: string;
  archiveRevision: number;
  selectedArchiveEntries: AgentWorkArchiveEntry[];
  selectionReason: string;
  /** 所选条目规范化序列化后的 SHA-256，格式为 sha256:<64 位十六进制>。 */
  contentHash: string;
}

/**
 * 反馈消息信封。进程间消息必须携带：协议版本、消息 ID、原始来源、接收者、优先级、创建时间和幂等键。
 */
export interface FeedbackMessage {
  protocolVersion: number;
  messageId: string;
  /**
   * WIRING-04-04（2026-11-18 用户裁决）：**消息版本与执行尝试**。
   *
   * 由生产者在构造消息时填写（任务链 revision / 执行尝试序号）。
   * 缺省 ⇒ 消费端视为**不可验证**：如实记录，不猜测、也不默认通过。
   */
  taskRevision?: number;
  executionAttempt?: number;
  source: FeedbackMessageSource;
  recipientId: string;
  priority: MessagePriority;
  createdAtIso: string;
  idempotencyKey: string;
  /**
   * COORD-01-02：分区与归属键（卡 §3 规范信封要求）。
   *
   * `projectIdentifier` 用于跨项目分区；`taskIdentifier` 让普通消息也能被追溯归属，
   * 而不必依赖协作 payload 变体。两者**可选**以保持对旧消息的兼容；
   * 新入口应按可用信息填写，缺失时由消费侧如实记 not-provided。
   */
  projectIdentifier?: string;
  /**
   * COMM-01（2026-11-15）：**消息所属 mission**。
   *
   * 回复路由需要"任务 → 发布者"，而任务链按 mission 存放（`missions/<missionId>/task-chain.json`），
   * 只有任务标识无法定位任务链。缺省表示发送方未提供（回复会被保守拒绝）。
   */
  missionIdentifier?: string;
  taskIdentifier?: string;
  /**
   * COMM-01（2026-11-14 用户裁决第 1 条）：**回复指向的原消息**。
   *
   * 缺省表示"这不是一条回复"。带值时，投递方必须能证明原消息真实存在、
   * 且收件人是原消息发起者（见 `in-project-reply-routing.ts`）；不得按当前通信对象推断。
   */
  replyToMessageIdentifier?: string;
  /**
   * COORD-02 §7（2026-11-21）：**权威授权关系标识**（与 payload 里的代际配对）。
   *
   * 只由生产侧盖章入口从权威存储取得；缺省表示**未盖章**，消费侧按"缺章"拒绝，
   * 不得据此放行。传输层（反馈映射 / 发件箱 / 信封 schema）必须原样传递，不得改写或补默认值。
   */
  authorizationIdentifier?: string;
  /**
   * COORD-05 05-02（2026-11-22）：**逐级请示信封字段**。
   *
   * 逐级上报必须能让收件人识别"同一个原请求"（幂等）、"谁发起的"（不得被中间层改写）、
   * "哪些步骤受影响"以及"引用了哪些文档与版本"。全部可选以兼容旧消息；
   * 生产者按可用信息填写，消费侧缺失时如实记 not-provided，不猜。
   */
  escalationRequestIdentifier?: string;
  originalInitiatorAgentInstanceId?: string;
  affectedStepIdentifiers?: string[];
  documentReferences?: Array<{ documentIdentifier: string; revision: number }>;
  payload: FeedbackMessagePayload;
}

export interface FeedbackAck {
  messageId: string;
  deliveredAtIso: string;
}

/** 单次 Agent 运行输入（Runtime 契约）。 */
export interface AgentRunInput {
  /** WIRING-04-02：请求生命周期观察者（只在内部装配写入，模型无法伪造）。 */
  readonly requestLifecycleObserver?: (event: RequestLifecycleEvent) => void;
  missionId: string | null;
  agentId: string;
  systemPrompt: string;
  userPrompt: string;
  /**
   * COMM-ENVELOPE P2（2026-12-17）：userPrompt 的**事实来源**（L0 信封 → L2 投影）。
   *
   * 与提供方 role 无关：role 只是「与模型对话的位置」，本字段描述「这段话
   * 事实来自谁」。缺省 ⇒ 按用户直发处理（原文、不加来源头，与旧行为一致）。
   */
  readonly promptOrigin?: AgentRunPromptOrigin;
  availableToolDescriptors: ToolDescriptor[];
  /** 2026-12-03：主 Agent 明确管理命令时强制工具选择；缺省 auto。 */
  toolChoice?: "auto" | "required" | { readonly type: "function"; readonly function: { readonly name: string } };
  maxLoopIterations: number;
  /**
   * 前序迭代的工具结果消息（ToolLoop 回填）。
   * 格式由 Runtime 定义（OpenAI 兼容：role=function 消息）。
   */
  toolResultMessages?: unknown[];
  /**
   * 长度截断续跑的原生 prefill（已产出的 assistant 片段）。
   * 支持的运行时把它作为末条 assistant/model 消息发出做 token 级续写；
   * 不支持的运行时忽略此字段，由调用方回退到 prompt 拼接续跑。
   */
  readonly continuationPrefill?: string;
}

/**
 * COMM-ENVELOPE P2（2026-12-17）：userPrompt 的**事实来源**。
 *
 * 三层模型（docs 设计文档）：L0 事实信封（本类型）→ L2 提供方投影
 * （runtime 装配点加来源头）。角色只许单向投影（信封 → role），禁止反推。
 */
export interface AgentRunPromptOrigin {
  readonly kind: "user" | "agent" | "system";
  /**
   * agent：派发方显示名或实例标识；system：通知来源标签（如监控名）。
   * 缺失 ⇒ 来源头如实写「未知」，不得编造名称。
   */
  readonly label?: string;
}

/**
 * Agent Runtime 契约（T07）：
 * 单次 run = 一次 provider/脚本迭代，产出事件流；
 * 多次迭代与工具结果回填由 ToolLoop 编排。
 */
/**
 * WIRING-04-02（2026-11-17）：**请求生命周期事实**。
 *
 * 只有适配器能在真实传输边界发布 `dispatched` / `acknowledged`；
 * 本地门禁拒绝、序列化失败 ⇒ `failed-before-dispatch`；
 * 已发出但无可靠对端响应（断网/超时/取消）⇒ `outcome-unknown`。
 * **首事件、迭代器创建、runFinished 都不构成投递证据。**
 */
export type RequestLifecycleEventKind =
  | "prepared"
  | "dispatched"
  | "acknowledged"
  | "failed-before-dispatch"
  | "outcome-unknown";

export interface RequestLifecycleEvent {
  readonly kind: RequestLifecycleEventKind;
  readonly requestIdentifier: string | null;
  readonly reason?: string;
  /**
   * WIRING-04-02：第几次模型迭代（由工具循环盖章）。
   *
   * 同一 worker 运行会发起多次请求，回执必须**按迭代分别记录**，
   * 不能把"某次被确认"当成整轮都已确认。
   */
  readonly iterationIndex?: number;
}

export interface AgentRuntime {
  /** 是否支持 continuationPrefill 原生续写（缺省视为不支持）。 */
  readonly supportsContinuationPrefill?: boolean;
  run(
    agentRunInput: AgentRunInput,
    cancellationSignal: AbortSignal,
  ): AsyncIterable<AgentEvent>;
}

export interface ProducedArtifact {
  readonly path: string;
  readonly artifactType: string;
  readonly displayName: string;
}

export type ToolCallResult =
  | {
      kind: "success";
      callId: string;
      outputText: string;
      isSideEffectFree: boolean;
      /** GUI-03-06：工具成功时真实产生的产物（仅由工具实现填写）。 */
      producedArtifacts?: ProducedArtifact[];
    }
  | {
      kind: "error";
      callId: string;
      errorCode: string;
      errorMessage: string;
      /** 是否可确认幂等（不确定时必须进入 blocked，不得盲目重试，见 §9.4）。 */
      isIdempotencyConfirmed: boolean;
      /**
       * 副作用事实（2026-10-02 授权结算语义）：
       * - `"none"`：工具**确定未进入副作用通道**（由 `SideEffectNoneError` 声明）；
       * - `"partial"` / `"unknown"` / 缺省：可能有副作用或结果未知 → 必须对账。
       * 门禁只据此决定"释放预留"还是"进入对账"，不得由模型或上层推断。
       */
      sideEffectStatus?: "none" | "partial" | "unknown";
    };

/** 工具端口：权限检查必须先于实际执行（策略包装层在 T06）。 */
export interface ToolPort {
  execute(
    toolName: string,
    argumentsJson: string,
    callId: string,
    cancellationSignal: AbortSignal,
  ): Promise<ToolCallResult>;
}

export interface TaskStorePort {
  readTaskChain(missionId: string): Promise<TaskChainDocument | null>;
  writeTaskChain(document: TaskChainDocument): Promise<void>;
  /**
   * 锁内"读当前 → 构造新文档 → 校验写入"的原子更新（T03）。
   * updater 返回的文档 revision 必须大于当前，否则抛 stale-revision。
   */
  updateTaskChain(
    missionId: string,
    updater: (current: TaskChainDocument | null) => TaskChainDocument,
  ): Promise<TaskChainDocument>;
}

export interface TransportHealth {
  isHealthy: boolean;
  processPid: number | null;
  protocolVersion: number;
  queuedMessageCount: number;
}

/** Agent 侧可用的反馈传输端口（完整协议实现见 T04 独立进程）。 */
export interface FeedbackTransportPort {
  enqueue(message: FeedbackMessage): Promise<void>;
  queryHealth(): Promise<TransportHealth>;
  shutdown(): Promise<void>;
  /** 上报本 Agent 的空闲/忙碌状态（决定反馈进程是否投递普通消息）。 */
  setAgentStatus(recipientId: string, status: AgentStatus): void;
  /** 注册投递消息处理器（仅接收本 Agent 的消息）。 */
  onMessage(handler: (message: FeedbackMessage) => void | Promise<void>): void;
}

/** 独立反馈进程完整的进程内 API（enqueue/peek/deliver/ack/replay/health/shutdown）。 */
export interface FeedbackProcessApi {
  enqueue(message: FeedbackMessage): Promise<{ accepted: boolean }>;
  peek(recipientId: string, limit: number): Promise<FeedbackMessage[]>;
  deliver(messageId: string): Promise<FeedbackAck>;
  ack(messageId: string): Promise<void>;
  replayPending(recipientId: string): Promise<number>;
  health(): Promise<TransportHealth>;
  shutdown(): Promise<void>;
}

// ─── T05C：Agent 待办任务偏序集（ADR-0013） ──────────────────────────────

/** 任务发布者来源类型；工具来源只能由内部能力接口注入。 */
export type TaskSourceKind = "user" | "agent" | "system" | "tool";

/** 待办节点状态。cancelled 表示发布者显式取消；保留在历史中。 */
export type AgentTaskStatus =
  | "pending"
  | "running"
  | "blocked"
  | "done"
  | "failed"
  | "cancelled";

/**
 * 待办偏序集节点。只保存调度信息、来源、优先级、状态、阻塞原因和可选外部引用；
 * 项目任务文档、产出内容与产物追踪由项目自己的存储负责。
 */
export interface AgentTaskNode {
  taskId: string;
  title: string;
  dependsOn: string[];
  sourceKind: TaskSourceKind;
  /** 具体发布者：用户标识 / agentInstanceId / 系统组件名 / 工具名。 */
  publisherId: string;
  /** 优先级层级，数值越小越优先；用户默认 0，Agent/system/工具只能 1 或以下。 */
  priorityTier: number;
  status: AgentTaskStatus;
  blockReason: string | null;
  /** 可选外部引用（如项目 mission/task id），不承载产出内容。 */
  externalReference: string | null;
  /** 可选上下文包（上游声明整体性；装配器按 mergePolicy 处理）。 */
  contextPack?: ContextPack;
  /**
   * ALIGN-01-04（2026-10-28）：提案声明的**所需产物标识**。
   *
   * 语义边界：这是"要求产出什么"的登记，**不代表产物已存在**；
   * 产物是否真实落盘仍由产物登记/完成门禁判定（不得用本字段谎报完成）。
   * 历史节点没有该字段 ⇒ 读取方按"未声明"处理。
   */
  requiredArtifactIdentifiers?: string[];
  /** 创建序号（同层稳定排序，单调递增）。 */
  sequenceOrdinal: number;
  createdAtIso: string;
}

/** 任务包：绑定具体三级 Agent 与创建时序列 revision 的链式派发单位。 */
export interface TaskBundleRecord {
  bundleId: string;
  boundAgentInstanceId: string;
  /** 创建任务包时的序列 revision；序列变更后包仍可读但需重新验证。 */
  sequenceRevision: number;
  /** 必须构成链（相邻节点直接前驱关系）。 */
  taskIds: string[];
  status: "prepared" | "active" | "completed" | "failed";
  createdAtIso: string;
  /**
   * ALIGN-03-02（2026-10-28）：**派发信包**（权限上限、项目边界、原始要求、
   * 完成条件、选择性附件、工具说明引用）。
   *
   * 语义：`allowedToolNames` 已经是**与上级有效权限求交后**的结果，
   * `deniedToolNames` 记录被削掉的申请项（如实上报，不进入执行）。
   * 旧包没有该字段 ⇒ 读取方按"旧格式、无信包"处理，不得凭空补默认权限。
   */
  dispatchEnvelope?: TaskBundleDispatchEnvelopeRecord;
}

/** 任务包派发信包的**持久化形状**（逻辑构造见 `task-bundle-dispatch-envelope.ts`）。 */
export interface TaskBundleDispatchEnvelopeRecord {
  readonly allowedToolNames: readonly string[];
  readonly deniedToolNames: readonly string[];
  readonly projectBoundary: {
    readonly projectIdentifier: string;
    readonly workspaceRootPath: string;
    readonly isReadOnly: boolean;
  };
  readonly originalRequirements: {
    readonly userTaskReference: string;
    readonly instructionText: string;
  };
  readonly completionConditions: {
    readonly acceptanceCriteria: string;
    readonly requiredArtifactIdentifiers: readonly string[];
  };
  readonly selectedAttachments: readonly {
    readonly attachmentIdentifier: string;
    readonly contentHash: string;
  }[];
  readonly toolDocumentationReference: {
    readonly toolGroupIdentifier: string;
    readonly toolGroupRevision: number;
  };
}

/** 序列变更类型；删除、覆盖、改序、取消和压缩属于破坏性变更。 */
export type TaskSequenceMutationKind =
  | "publish"
  | "insert"
  | "reorder"
  | "status-change"
  | "cancel"
  | "bundle-create"
  | "bundle-status";

/** 认证来源审计条目；发布、插入、状态迁移、打包和取消均记录。 */
export interface TaskSequenceAuditEntry {
  auditEntryId: string;
  recordedAtIso: string;
  mutationKind: TaskSequenceMutationKind;
  actorSourceKind: TaskSourceKind;
  actorId: string;
  summary: string;
}

/**
 * 版本化待办偏序集文档（T05C / ADR-0013）。
 * 路径：.astarray/agent-memory/<agentInstanceId>/task-sequences/<taskSequenceId>.json
 */
export interface AgentTaskSequenceDocument {
  schemaVersion: number;
  sequenceId: string;
  ownerAgentInstanceId: string;
  revision: number;
  updatedAtIso: string;
  nodes: AgentTaskNode[];
  bundles: TaskBundleRecord[];
  auditEntries: TaskSequenceAuditEntry[];
}

/** 序列状态快照（taskSequenceStatus 只读工具返回，不改变任何状态）。 */
export interface AgentTaskSequenceSnapshot {
  sequenceId: string;
  ownerAgentInstanceId: string;
  revision: number;
  nodes: AgentTaskNode[];
  readyTaskIds: string[];
  bundles: TaskBundleRecord[];
  /** 每个节点的顺序解释（可执行原因 / 阻塞原因 / 必要前驱提升）。 */
  orderExplanations: Array<{ taskId: string; explanation: string }>;
}

// ─── T05B：次级 Agent Git 分流、审查与合并（ADR-0012） ───────────────────

/** 破坏性 Git 操作前自动创建的受保护恢复点文档。 */
export interface GitRecoveryPointDocument {
  schemaVersion: number;
  recoveryPointId: string;
  missionId: string;
  createdAtIso: string;
  operationDescription: string;
  repositoryPath: string;
  affectedReferenceNames: string[];
  referenceBackups: Array<{
    referenceName: string;
    /** 受保护备份 ref（refs/astarray-recovery/<mission>/<id>/b<i>，简短以避免 Windows 路径超限）。 */
    backupReferenceName: string;
    committedOid: string;
  }>;
  hasWorktreePreimage: boolean;
  untrackedFileEntries: Array<{ relativePath: string }>;
  restoredAtIso: string | null;
}

/** worker 分支/worktree 分配记录（绑定 mission、任务、Agent、基线与允许路径）。 */
export interface GitWorkerAllocation {
  allocationId: string;
  missionId: string;
  taskId: string;
  tertiaryAgentInstanceId: string;
  integrationBranchName: string;
  workerBranchName: string;
  worktreePath: string;
  targetBaseCommit: string;
  allowedPaths: string[];
  createdAtIso: string;
}

/** 审查执行过的检查项（测试命令与退出码）。 */
export interface GitCheckExecutionRecord {
  command: string;
  exitCode: number;
}

/** 单个 worker 贡献的审查记录。 */
export interface GitContributionReviewRecord {
  taskId: string;
  contributingAgentInstanceId: string;
  workerBranchName: string;
  baseCommit: string;
  headCommit: string;
  changedPaths: string[];
  reviewDecision: "accepted" | "rejected" | "needs-rework";
  rejectionReason: string | null;
  executedChecks: GitCheckExecutionRecord[];
  /**
   * ALIGN-03-04（2026-10-28）：本次贡献的**审查者**具体个体。
   *
   * 语义：审查者不得是贡献者（作者不能自审）；缺省 null 表示"未指定审查者"
   * （只能按未审查处理，不得当作已审查）。旧报告没有该字段 ⇒ 读取方按 null。
   */
  reviewingAgentInstanceIdentifier?: string | null;
}

/** 结构化集成报告；与次级 Agent 工作存档关联。 */
export interface GitIntegrationReport {
  missionId: string;
  integratingAgentInstanceId: string;
  targetBranchName: string;
  integrationBranchName: string;
  targetBaseCommit: string;
  reviewedContributions: GitContributionReviewRecord[];
  integrationCommit: string | null;
  unresolvedRisks: string[];
  createdAtIso: string;
}





