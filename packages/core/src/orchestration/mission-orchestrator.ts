/**
 * 任务编排运行循环（T08）。
 * 事件驱动：scheduleRound → 启动 Worker → Worker 结果唤醒循环 →
 * 处理结果（done/failed/ambiguous/permission-ask/cancelled）→ 再调度，
 * 直到 complete-mission 或取消。全程不阻塞主 Agent 输入循环。
 */
import { createHash, randomUUID } from "node:crypto";
import type { AgentIdentityProfile } from "./agent-identity-profile.js";
import {
  DELEGATED_THINKING_INTENSITIES,
  filterToolDescriptorsByAllowedNames,
  parseDelegatedThinkingIntensity,
  parseDelegationManageRequest,
  thinkingIntensityLoopMultiplier,
  type DelegatedThinkingIntensity,
} from "./delegated-tool-scope.js";
import type { CoordinationContextDeliveryPort } from "./coordination-context-delivery.js";
// G4（第 282 轮）：公开用法生产者 + 完整用法构造 + 注入器类型。
import { buildToolPublicDocumentation } from "../tools/tool-public-documentation-registry.js";
import { SENSE_TOOL_DESCRIPTORS } from "../tools/sense-tools.js";
import { PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR } from "../tools/environment-proposal-descriptor.js";
import type { ToolPublicDocumentationRegistryEntry } from "../tools/tool-public-documentation-registry.js";
import { buildFullDocumentation } from "../tools/tool-documentation-recall.js";
import type { ToolDocumentationRecallInjector } from "../tools/tool-documentation-recall.js";
import type { RunHistoryStore } from "./run-history-store.js";
import {
  runInternalCommandAsync,
  type InternalCommandOutcome,
} from "./internal-command-runner.js";

import type {
  AgentRunPromptOrigin,
  AgentRuntime,
  AgentTaskNode,
  AgentWorkArchiveAttachment,
  FeedbackTransportPort,
  TaskChainDocument,
  TaskDependencyNode,
  TaskStorePort,
  ToolPort,
} from "../core/types.js";
import type { GitWorkerAllocation } from "../core/types.js";
import type { GitIntegrationReport } from "../core/types.js";
import type { ToolDescriptor } from "../core/types.js";
import type { ContextPromptProvider } from "./context-prompt-assembler.js";
// COMM-01-02（2026-10-26）：发布任务时登记自己的信箱 ⇒ 反馈走发布者反向通道。
import { resolvePublisherRecipientIdForTask } from "./task-publisher-feedback-route.js";
import { evaluateAuthoritativeCompletion } from "./authoritative-completion.js";
import {
  formatProviderRateLimitedUserReason,
  PROVIDER_RATE_LIMITED_TAG,
} from "../runtime/provider-failure.js";
import type { CompletionReceiptStore } from "./completion-receipt-store.js";
import type { GoalGroupKind } from "./goal-dispatch-gate.js";
import { resolveGoalTaskGroupKind } from "./goal-task-group-kind.js";
import { isReadOnlyToolName } from "./goal-investigation-signal.js";
import { buildGoalTaskGroupIdentifier } from "./goal-task-group-identifier.js";
import type { GuidanceControlQueue } from "../runtime-guidance/guidance-control-queue.js";

/**
 * 会改变本地状态的写类工具（与 `worker-agent.ts` 的 MUTATING_TOOL_NAMES 一致）：
 * 用于在权限询问被打断时登记"跨运行必需操作契约"。
 */
const MUTATING_TOOL_NAMES_FOR_RETRY = new Set([
  "createProjectFile",
  "replaceFileContent",
  "writeFileTemporary",
  "backupVault",
  "deleteBackup",
]);import type {
  GuidanceSafePointPort,
  ToolLoopDiagnosticFailure,
  ToolLoopPerfSample,
  ToolLoopProgressGuardPort,
} from "../runtime/tool-loop.js";
import type { GuidanceScopeTarget } from "../runtime-guidance/runtime-guidance.js";
import { LocalRigorPolicyEngine } from "../tools/local-rigor-policy-engine.js";
import type { ContextNodeLifecyclePort } from "./worker-agent.js";
import type { AgentWorkArchiveStore } from "./work-archive-store.js";
import { resolveWorkerDirectSuperior } from "./worker-ownership.js";
import { DomainError } from "../core/errors.js";
import { shouldRetryCompletionProtocolFailure } from "./completion-protocol-retry.js";
import type { MissionLeaseStore } from "../infra/mission-lease-store.js";
import { DagScheduler } from "./dag-scheduler.js";
import type { ScheduleAction } from "./dag-scheduler.js";
import { ToolFailureCounter } from "./failure-counter.js";
import { WorkerAgent } from "./worker-agent.js";
import type { WorkerAgentOptions } from "./worker-agent.js";
import type { WorkerOutcome } from "./worker-agent.js";
import type { AgentTaskSequenceStore } from "./agent-task-sequence-store.js";
import { PersistentWorkerRunner } from "./persistent-worker-runner.js";
import type { WorkerActivationResult } from "./persistent-worker-runner.js";
import { AGENT_TASK_SEQUENCE_SCHEMA_VERSION } from "../core/types.js";
import type {
  AgentTaskSequenceDocument,
  TaskSequenceMutationKind,
} from "../core/types.js";
import type { GitIntegrationCoordinator } from "./git-integration-coordinator.js";
import { GitProcess } from "./git-process.js";

export interface OrchestratorWorkerFactories {
  /** G4（第 282 轮）：工具公开用法登记（缺省 ⇒ 不注入）。 */
  toolDocumentationRegistry?: Record<string, ToolPublicDocumentationRegistryEntry>;
  /** G4（第 282 轮）：工具说明注入器（缺省 ⇒ 不注入）。 */
  toolDocumentationInjector?: ToolDocumentationRecallInjector;
  /** HISTORY-01-02（第 42 轮）：运行历史存储（缺省 ⇒ 不记录）。 */
  runHistoryStore?: RunHistoryStore | null;
  runtimeFactory: (
    agentInstanceId: string,
    task: TaskDependencyNode,
  ) => AgentRuntime;
  toolPortFactory: (task: TaskDependencyNode, agentInstanceId?: string) => ToolPort;
  /** EVENT-01（2026-10-24）：事件源钩子透传（缺省 ⇒ 不产生事故）。 */
  eventSourceHooks?: {
    onToolFailed?(toolName: string, failureReason: string): void;
    onProviderFailure?(detail: string): void;
  };
  buildPermissionExplanation: (toolName: string, argumentsJson?: string) => string;
  /** T07D-R2-03：实际暴露给 Provider 的工具描述符（按任务工具子集）。 */
  toolDescriptorFactory?: (task: TaskDependencyNode) => ToolDescriptor[];
  /**
   * PERF-01-02 采集（2026-11-08，第 83 轮）：性能样本**落库端口**。
   *
   * ## 为什么是"端口 + 由编排层补身份"，而不是直接传一个 sink
   *
   * 工具循环给出的样本载荷**不含身份**（`tool-loop.ts` 的 `ToolLoopPerfSample`），
   * 而 `PerfSampleEvent` 的 `sourceAgentInstanceId` / `missionIdentifier` /
   * `taskIdentifier` 都是**必填**。身份只有**编排层**知道（它持有 `missionId`，
   * 且构造每个 worker 时知道 `agentInstanceId` 与 `task`）⇒ 由编排层补齐后再交给端口。
   *
   * **缺省 ⇒ 不采集**（沿用本仓"可选能力"口径；也让既有测试行为不变）。
   */
  perfSamplePort?: (sample: {
    sourceAgentInstanceId: string;
    missionIdentifier: string;
    taskIdentifier: string;
    operationKind: string;
    durationMilliseconds: number;
    outcome: "success" | "failure" | "cancelled" | "unknown";
  }) => Promise<void> | void;
  /**
   * DIAG-01 采集（2026-11-08，第 85 轮）：**诊断失败事件落库端口**。
   *
   * 与 `perfSamplePort` 同理：工具循环的载荷不含身份，而 `DiagnosticEvent` 的
   * `sourceAgentInstanceId` / `missionIdentifier` / `taskIdentifier` 必填
   * ⇒ 由编排层（它持有 `missionId`，且构造每个 worker 时知道 `agentInstanceId` 与 `task`）补齐。
   *
   * **只在真实执行失败时被调用**（拒绝/取消由工具循环过滤，卡内硬约束）。
   * **缺省 ⇒ 不采集。**
   */
  /** G2（第 130 轮）：守卫端口（缺省 ⇒ 不传 ⇒ 不启用）。 */
  progressGuardPort?: ToolLoopProgressGuardPort;
  /**
   * G3（2026-11-08，第 133 轮）：**高严谨性任务强制事实验证**开关。
   *
   * 打开后：被 `LocalRigorPolicyEngine` 本地规则判为 `high` 的任务，完成前**必须**
   * 成功调用过 `factVerification`（否则完成被拒、任务不结案）。**缺省关**。
   */
  isHighRigorEnforcementEnabled?: boolean;
  diagnosticEventPort?: (event: {
    sourceAgentInstanceId: string;
    missionIdentifier: string;
    taskIdentifier: string;
    errorCode: string;
    messageText: string;
    component: string;
    stage: "tool" | "provider";
    severity: "error";
  }) => Promise<void> | void;
}

/**
 * T05B → T08 接入：编排层 Git 集成配置。
 * 装配后，写入型任务（taskType 在 allowedPathsByTaskType 中）自动获得
 * 隔离 worker 分支/worktree；Worker 完成后提交由次级集成者审查，
 * 审查通过才合并；mission 完成时运行集成测试并按门禁合入目标分支。
 */
/**
 * DIAG-01（2026-11-08，第 113 轮）：**使命级诊断事件**。
 *
 * 抽成导出类型，供 `MissionOrchestratorOptions`、`MainControllerOptions` 与装配层**共用同一份定义**
 * —— 起因是第 113 轮接线时，编排器那处 `stage` 联合含 `"provider"` 而 `MainController` 新写的不含，
 * 类型不匹配被 `tsc` 拦下（**这正是"两处各写一份"的典型代价**）。
 */
export interface MissionDiagnosticEvent {
  /**
   * 所属使命；**会话级失败（如切换权限组）与使命无关 ⇒ 允许 `null`**
   * （第 115 轮放宽：`DiagnosticEventStore` 本就接受 `string | null`；**不编造身份**）。
   */
  missionIdentifier: string | null;
  /** 具体个体（不可复用）；使命级失败通常归给发起集成的次级个体。 */
  sourceAgentInstanceId: string;
  stage: "git" | "provider" | "recovery" | "dispatch" | "config" | "unknown";
  errorCode: string;
  messageText: string;
  component: string;
}

export interface GitIntegrationOrchestrationOptions {
  coordinator: GitIntegrationCoordinator;
  repositoryPath: string;
  targetBranchName: string;
  /** 任务类型 → 允许修改路径（仓库相对路径）；未列出的任务类型不做 Git 分流。 */
  allowedPathsByTaskType: Record<string, string[]>;
  /** 集成测试命令（仓库目录 shell 执行；同时作为 Worker 贡献的测试证据，实际执行）。 */
  integrationTestCommands: string[];
  /** 目标分支合并门禁（模式/用户授权由装配方注入；Ponder/Assist 默认禁止自动合并）。 */
  isTargetBranchMergeAllowed: () => boolean;
  /** 写入型任务在隔离 worktree 内工作的工具端口工厂（worktree 即 Worker 的工作区）。 */
  buildGitWorktreeToolPort: (
    task: TaskDependencyNode,
    worktreePath: string,
    agentInstanceId: string,
  ) => ToolPort;
}

/**
 * G1（2026-11-08 第 253 轮）：**装配层产出的 Git 集成半成品**。
 *
 * 控制器补全两项（它独占工具端口工厂与 `missionId`）：
 * - `buildGitWorktreeToolPort`：写入型任务在隔离 worktree 内的端口（带 `agentInstanceId`）；
 * - `isTargetBranchMergeAllowed`：**恒 `false`**（`AGENTS.md` 五道门禁 ⇒ 本层无自动合并）。
 */
export interface GitIntegrationPartialOptions {
  coordinator: GitIntegrationCoordinator;
  repositoryPath: string;
  targetBranchName: string;
  allowedPathsByTaskType: Record<string, string[]>;
  integrationTestCommands: string[];
}

/** 段 3 扇出护栏：单个 Agent 名下同时活跃（非终态）的子 Agent 默认数量上限（可调常量）。 */
export const MAX_ACTIVE_CHILD_AGENTS_PER_AGENT = 8;

export interface MissionOrchestratorOptions {
  missionId: string;
  /**
   * COMM-ENVELOPE P2（2026-12-17）：本 mission 任务正文的**事实来源**
   * （来自 MissionSummary.origin 投影）。委派 mission ⇒ 每个 Worker 的
   * 提供方 user 消息加来源头；缺省 ⇒ 按用户直发（原文，与旧行为一致）。
   */
  promptOrigin?: AgentRunPromptOrigin;
  initialChain: TaskChainDocument;
  taskStore: TaskStorePort;
  concurrency: number;
  /** R132/R133：图变更审计与通知（透传给 DagScheduler）。 */
  graphChangeJournal?: {
    append(entry: {
      readonly missionIdentifier: string;
      readonly changeKind: "inject" | "remove" | "revise" | "rewire";
      readonly taskIdentifier: string;
      readonly recordedAtIso: string;
      readonly before: {
        readonly dependsOn: readonly string[];
        readonly description: string;
        readonly toolNames: readonly string[];
      } | null;
      readonly after: {
        readonly dependsOn: readonly string[];
        readonly description: string;
        readonly toolNames: readonly string[];
      } | null;
    }): Promise<void>;
  };
  /**
   * ALIGN-03-07（2026-11-09）：任务终态后关闭该三级个体（透传给 `DagScheduler`）。
   */
  closeTertiaryAgentInstance?: (input: {
    readonly agentInstanceId: string;
    readonly taskId: string;
    readonly outcome: "done" | "failed";
  }) => Promise<void>;
  onGraphChanged?: (event: {
    readonly changeKind: "inject" | "remove" | "revise" | "rewire";
    readonly taskIdentifier: string;
  }) => void;
  failureThreshold: number;
  maxLoopIterations: number;
  /**
   * G5（2026-11-08 第 234 轮）：**早停 ⇒ 从检查点有界续跑**（缺省关）。
   * 仅当工具循环明确上报早停、且本任务续跑次数 < 2 时续跑；否则原失败收口。
   */
  isCheckpointResumeEnabled?: boolean;

  workerFactories: OrchestratorWorkerFactories;
  /**
   * TOOL-INDEX-01 二期（2026-12-13）：**索引式工具面**（可选；缺省 ⇒ 全量声明，
   * 行为逐字不变）。开启后每个 worker 首轮只声明常驻集，其余候选经
   * searchTools/describeTools 按需激活；权限面不变。
   */
  indexedToolSurface?: {
    readonly initialToolNames: readonly string[];
    readonly resolveToolName?: (name: string) => string | null;
  } | null;
  /** T07D-R2-03：Provider 运行时是否强制要求本地完成控制事件。 */
  requireCompletionControlEvent?: boolean;
  /** A3（2026-12-03）：文档产物必须有 manifest 才允许完成。 */
  documentManifestGuard?: (input: {
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly artifactPaths: ReadonlyArray<string>;
  }) => Promise<{ readonly isAllowed: boolean; readonly reason: string | null }>;
  /** 完成门禁失败时由宿主如实迁移 mission 状态（不结束 mission，保留续跑/重试）。 */
  onMissionGateBlocked?: (failureReason: string) => void;
  /**
   * 任务到达**非自动续跑**的失败收口（早停续跑与协议重试分支均已提前 return，不再触发）时回调：
   * 此时 summary 已由 `onMissionGateBlocked` 写成 blocked，但 mission 不结束（不触发 finalizeMissionStatus），
   * 宿主据此向父任务组做一次全终态核对。
   */
  onMissionExecutionSettled?: () => void;
  /**
   * ALIGN-03-03（2026-10-28）：是否要求 **Worker 完成收据** 才能判 `done`（缺省 false）。
   *
   * 打开后：`outcome === "success"` 但没有可核对收据（或收据与要求矛盾）⇒
   * **不判 done**，把任务置 blocked 并升级原因。默认关闭是为了不在未实测前改变所有任务收口。
   */
  isCompletionReceiptRequired?: boolean;
  /**
   * 计划 R7（2026-10-29）：**完成收据存储**（缺省 null ⇒ 不落盘）。
   *
   * 装配后：success 且 worker 提供了收据时，先落盘再走完成门禁；
   * 落盘失败**不吞掉**（升级提示），但也不改写收据内容。
   */
  completionReceiptStore?: CompletionReceiptStore | null;
  /**
   * 计划 R25（2026-10-29）：**组边界安全点端口**（可选）。
   *
   * 每个调度轮开始、且**没有在途任务**时调用一次；用于消费"推迟到下一组"的插入队列。
   * 只做登记/记录，**不改运行中图、不派发**（DagScheduler 仍不支持图变更）。
   */
  taskGroupBoundaryPort?: () => Promise<void>;
  /**
   * R34（2026-10-29）：**目标模式的组开始/结束端口**（可选）。
   *
   * 在"有 start-task 动作且无在途任务"时开始一次；在在途任务归零时结束一次。
   * 结束**不推进 V**（V 计算尚未接线）—— 只清空在途组标记，避免恢复时误判 `reconcile-first`。
   */
  /**
   * R74（2026-10-31）：**目标完成判定端口**（可选；缺省不参与）。
   *
   * 返回 `isApplicable:false` ⇒ 视为"目标不治理本 mission"（如未绑定/实验已关闭），不影响收口。
   */
  missionCompletionGoalPort?: (missionIdentifier: string) => Promise<{
    readonly isAllowed: boolean;
    readonly isApplicable: boolean;
    readonly reasons: readonly string[];
  }>;
  /**
   * R75（2026-10-31）：**组边界的门禁复查端口（K10）**。
   *
   * 与启动前那道门禁不同：这里在**每个安全点（无在途任务）**复查一次，
   * 不通过 ⇒ 停止本 mission 的继续调度并置 blocked + 升级原因。
   * 缺省不传 ⇒ 不参与（行为不变）。
   */
  /**
   * R85（2026-10-31）：**目标预算耗尽**（治理停止）端口。
   *
   * 调用方：orchestrator 在失败码为 `tool-budget-exhausted` 时；实现方：运行时
   * （暂停目标门禁 + 落状态）。缺省 ⇒ 只停止 mission，不暂停目标。
   */
  onGoalBudgetExhausted?: (
    missionIdentifier: string,
    reason: string,
  ) => Promise<void> | void;
  goalGroupBoundaryGatePort?: () => Promise<{
    readonly isAllowed: boolean;
    readonly reasons: readonly string[];
  }>;
  goalTaskGroupBeginPort?: (input: {
    readonly taskGroupIdentifier: string;
    readonly startedAtIso: string;
  }) => Promise<void>;
  goalTaskGroupFinishPort?: (input: {
    readonly taskGroupIdentifier: string;
    readonly outcome: "completed" | "interrupted";
    /** R51：本次组的性质（缺省 provider ⇒ `normal`）。 */
    readonly groupKind: GoalGroupKind;
    readonly finishedAtIso: string;
  }) => Promise<void>;
  /**
   * R51（2026-10-29）：**组性质提供者**（可选，同步、无副作用）。
   *
   * 只根据本次组要启动的任务标识给出 `normal` / `investigation` / `rework`；
   * 缺省不传 ⇒ 一律 `normal`（与 R34 行为一致）。调查/返工组不计入停滞。
   */
  goalTaskGroupKindProvider?: (input: {
    readonly taskIdentifiers: readonly string[];
  }) => GoalGroupKind;
  /** 显式对话模式（GUI 聊天）：无工具/产物时不要求完成控制事件。 */
  isConversationMode?: boolean;
  /** 2026-12-02：本次 mission 的对话身份（仅对话模式注入提示词）。 */
  agentIdentityProfile?: AgentIdentityProfile;
  /** 2026-12-02（S4）：只读工具白名单（主/次级只允许这些工具）。 */
  readonlyToolNames?: ReadonlyArray<string>;
  /**
   * 2026-12-14（P1）：上级对本次 mission 的工具授权（无身份档案时的兜底）。
   * 身份档案自带 allowedToolNames 时以档案为准；本字段只覆盖"授权存在、
   * 目标 Agent 未命名"的规划链提交，避免授权被丢弃后静默放开全部工具。
   */
  delegatedToolNames?: ReadonlyArray<string>;
  /**
   * 2026-12-15（P4）：本 mission 的思考强度（上级自分配；缺省 standard）。
   * 作用于 Worker 循环迭代预算（quick×0.5 / deep×2，下限 1 次）。
   */
  thinkingIntensity?: DelegatedThinkingIntensity;
  /** 2026-12-02（S4）：委托端口；次级/主 Agent 通过 agent_delegate 派发子任务。 */
  delegationPort?: {
    delegate(input: {
      /** true = agent_spawn（创建/复用持久下级）；false/缺省 = agent_delegate（只派给已存在直属下一级）。 */
      readonly spawn?: boolean;
      readonly tasks: ReadonlyArray<{
        readonly description: string;
        readonly targetAgentInstanceIdentifier?: string;
        /** agent_spawn 新建持久下级时的显示名称（可选）。 */
        readonly displayName?: string;
        /** agent_spawn 新建持久下级时显式指定的模型标识（可选；缺省继承上级模型，受层级可用列表约束）。 */
        readonly modelIdentifier?: string;
        readonly allowedToolNames?: ReadonlyArray<string>;
        /** 2026-12-15（P4）：上级按子任务难度自分配的思考强度（缺省 standard）。 */
        readonly thinkingIntensity?: DelegatedThinkingIntensity;
        /** 子任务分配文件/目录清单（项目相对路径），落 central task 结构化边界。 */
        readonly assignedFileList?: ReadonlyArray<string>;
        /** 可选依赖声明（验收类任务用 dependsOn 声明依赖产出方，防并发竞态）。 */
        readonly dependsOn?: ReadonlyArray<string>;
        /** 子任务允许读取的项目相对文件/目录清单（L3+ 读门禁依据；prompt 可读范围由本字段同源生成）。 */
        readonly readableFileList?: ReadonlyArray<string>;
        /** 子任务允许写入的项目相对目录。 */
        readonly executionPath?: string;
      }>;
    }): Promise<{
      readonly missionIdentifiers: ReadonlyArray<string>;
      readonly targetAgentInstanceIdentifiers?: ReadonlyArray<string>;
      readonly createdAgentInstanceIdentifiers?: ReadonlyArray<string>;
      /** 提示性补列建议（非阻断）：正文提及且真实存在但未列入读清单的路径。 */
      readonly delegationHints?: ReadonlyArray<string>;
    }>;
    manage?(input: {
      readonly missionIdentifiers: ReadonlyArray<string>;
      readonly action: "cancel";
    }): Promise<{ readonly cancelled: ReadonlyArray<string> }>;
    /** 修复 6 返工去重提示用：当前父任务下仍处活跃的子级目标（标识与执行/文件边界；可选，未装配则不提示）。 */
    getActiveChildDelegationTargets?: () => Promise<
      ReadonlyArray<{
        readonly agentInstanceIdentifier: string;
        readonly executionPath?: string;
        readonly assignedFileList?: ReadonlyArray<string>;
      }>
    >;
    /** 段 3 扇出护栏快照（可选；未提供 ⇒ 不启用扇出上限拦截，保持旧行为）。 */
    getActiveChildFanout?: () => Promise<{
      readonly activeChildAgentIds: ReadonlyArray<string>;
      readonly limit?: number;
    }>;
  };
  /**
   * 产物对账的工作区根（2026-10-02）：必须与工具实际写入的工作区一致，
   * 缺省由装配方传入（通常 `options.workspaceRootPath ?? process.cwd()`）。
   */
  artifactWorkspaceRootPath?: string;
  /** T09A-R1-01：上下文提示词装配提供者。 */
  contextPromptProvider?: ContextPromptProvider;
  /** ADR-0209 C7：按 worker 任务生成中心任务只读上下文块；缺省不注入。 */
  centralTaskContextProvider?: (input: {
    readonly agentInstanceId: string;
    readonly task: TaskDependencyNode;
    readonly missionIdentifier: string;
    readonly assignedFileList?: ReadonlyArray<string>;
    readonly readableFileList?: ReadonlyArray<string>;
    readonly executionPath?: string;
  }) => Promise<string | null>;
  /** COORD-01-03 §5（审查报告 P1 第二步）：协调上下文投递端口（缺省不携带）。 */
  coordinationContextDeliveryPort?: CoordinationContextDeliveryPort;
  /** GUIDE-01-04：运行中指导控制队列（每个任务构造独立安全点端口）。 */
  guidanceControlQueue?: GuidanceControlQueue;
  /** T09A-R1-03：任务完成后的上下文节点收口。 */
  contextNodeLifecycle?: ContextNodeLifecyclePort | null;
  /** T09A-R1-03：当前模式（人工验收策略来源）。 */
  contextLifecycleModeKey?: string;
  feedbackTransportFactory: () => Promise<FeedbackTransportPort>;
  onMissionFinished: (status: "done" | "cancelled" | "blocked") => void | Promise<void>;
  /** 无法由调度层裁决、需要用户输入时回调（ambiguity / 裁决指令无法解析）。 */
  onUserEscalation: (message: string) => void;
  /**
   * DIAG-01（2026-11-08，第 105 轮）：**使命级诊断事件端口**（可选，缺省 ⇒ 不采集）。
   *
   * ## 为什么需要它
   *
   * `DiagnosticEvent.stage` 的联合类型里早有 `"git"`／`"recovery"`／`"dispatch"`／`"config"`，
   * 但**此前只有 `tool`／`provider` 两个 stage 有上报方**（工具循环那两处）。
   * 使命级的失败（例如 `ensureGitIntegrationSession()` 的 catch）**只升级成用户消息就吞掉了**
   * ⇒ 诊断存储永远学不到"这次使命的 Git 集成会话没起来"。
   *
   * ## 纪律
   *
   * - **只加观测，不改控制流**：上报失败只丢弃观测，**不得**影响既有升级/降级行为；
   * - **不取代既有提示**：原有 `onUserEscalation(...)` 照发（反例已断言）；
   * - **缺省不采集**：未提供端口时行为**逐字不变**。
   */
  missionDiagnosticEventPort?: (event: MissionDiagnosticEvent) => Promise<void> | void;
  /**
   * WORKWINDOW-01-02（2026-10-20）：**派发前统一门禁**（可选；缺省 ⇒ 行为逐字不变）。
   *
   * 为什么放在编排器：派发是"产生新工作"的唯一入口；门禁放这里，
   * 休息时段/暂停原因就不会被某个绕过路径漏掉。
   */
  /**
   * LESSON-01-03（2026-10-20）：**分派节点**的教训投递端口（可选；缺省 ⇒ 不投递）。
   *
   * 教训是**建议性**的：投递失败/被拒绝**不得阻塞派发**（与门禁相反）。
   */
  /** LESSON-01-03（2026-10-20）：**接收节点**端口（可选；建议性，不阻塞执行）。 */
  lessonReceivePort?: (input: {
    missionId: string;
    taskIdentifier: string;
  }) => Promise<void>;
  /** LESSON-01-03（2026-10-20）：**审查节点**端口（可选；建议性，携带真实结局）。 */
  lessonReviewPort?: (input: {
    missionId: string;
    taskIdentifier: string;
    outcome: "success" | "failure" | "ambiguous";
  }) => Promise<void>;
  lessonDispatchPort?: (input: {
    missionId: string;
    taskIdentifier: string;
  }) => Promise<
    | { readonly kind: "deliver"; readonly deliveryKeys: ReadonlyArray<string> }
    | { readonly kind: "rejected"; readonly reason: string }
  >;
  workWindowGate?: (input: {
    missionId: string;
    taskIdentifier: string;
    gatePoint: "dispatch" | "model" | "tool-execution";
    toolName?: string;
  }) => Promise<
    | { readonly kind: "allow"; readonly reason: string }
    | {
        readonly kind: "deny";
        readonly reasonCode: string;
        readonly reason: string;
        readonly activePauseReasonKinds?: ReadonlyArray<string>;
      }
  >;
  /**
   * GUI-02-01 片①（2026-10-11）：**权限询问**的升级回调，**额外携带发起方绝对身份**。
   *
   * 为什么需要它：`PermissionAskRequestStore` 按
   * `agent-memory/<ownerAgentInstanceId>/permission-ask-requests/` 落盘 ⇒ 注册请求实体
   * **必须有 owner**。而 `onUserEscalation(message)` 只有文本，升级文本的正则也只捕获
   * `taskIdentifier`/`toolName`/`explanation`/`argumentsJson` ⇒ **身份在到达调用方前就已丢失**，
   * 调用方无法可靠构造 owner（worker 绝对 ID 形如
   * `worker:<missionId>:<taskId>:<instanceCounter>`，末段 counter 不在文本里）。
   *
   * 设计选择（**加法式，不动既有契约**）：
   * - 既有 `onUserEscalation` 及其全部调用点、以及三层转发
   *   （`mission-orchestrator` → `assist/devolve-scheduler` → `main-controller`）**完全不动**；
   * - 本回调**可选**：未提供时行为与之前**逐字一致**；
   * - **不改升级文本格式**（ADR-0011 的公开载荷形态保持不变）；
   * - 仅 `case "permission-ask"` 额外调用本回调（其余升级仍只走 `onUserEscalation`）。
   */
  onPermissionAskWithIdentity?: (input: {
    /** 该次权限询问所属任务的权威身份（不可复用个体 ID）。 */
    ownerAgentInstanceId: string;
    taskId: string;
    /** 与传给 `onUserEscalation` 的文本**逐字相同**（保持单一事实来源）。 */
    message: string;
    /**
     * 所属 mission（2026-12-17 补）：宿主登记请求实体后，裁决批准需按
     * mission 下发 `unblock` 唤醒任务；此前载荷缺它，宿主只能登记、无法唤醒。
     */
    missionId: string;
  }) => void;
  /** T05A：Agent 工作存档（可选；缺失时 Worker 不写存档、不附加上下文）。 */
  workArchiveStore?: AgentWorkArchiveStore | null;
  /**
   * T05A 冻结规则：默认不附加存档上下文；只有上级显式开启时才在重新调用时
   * 附加按属主选择的结果类条目（审计 S6：取消"自动附加最近五条"）。
   */
  attachArchiveContextOnRetry?: boolean;
  /**
   * T05B：次级 Agent 具体且不可复用的个体 ID（集成分支命名与工作存档属主）。
   * 未提供时回退 scheduler:<missionId>（仅用于无 Git 装配的旧路径）。
   */
  secondaryAgentInstanceId?: string;
  /** ALIGN-03（2026-11-10）：主 Agent 标识，**仅用于拒绝**把它当作 Worker 的上级。 */
  mainAgentInstanceId?: string;
  /**
   * ALIGN-03（2026-11-10）：Worker 登记回调（写 `owningSecondaryAgentInstanceId`）。
   *
   * 缺省不登记 ⇒ 行为不变；装配后每个派发的三级 Worker 都会带上真实直属上级。
   */
  /**
   * ALIGN-03（2026-11-10）：是否**强制**归属（缺省 false）。
   *
   * 开启后，解析不到直属上级 ⇒ **阻断派发**；
   * 关闭时保持旧行为（照常派发、不登记），用于尚未迁移的装配路径
   * （例如 devolve 与直接构造编排器的用例）。
   */
  isWorkerOwnershipEnforced?: boolean;
  /**
   * ALIGN-03-01（2026-11-10）：任务**成功收尾后**触发独立任命（可选）。
   *
   * 缺省不装配 ⇒ 行为不变（不任命、不阻塞完成）。
   * 装配方负责"任命谁"——本类不猜审查者身份。
   */
  /**
   * 返回值可选：给出 `reviewTask` 时由本类在**安全点**注入真实审查任务。
   * 装配方只负责"审查任务长什么样"，注入与调度归编排器。
   */
  onTaskCompletedForIndependentReview?: (input: {
    readonly missionId: string;
    readonly taskId: string;
    readonly contributorAgentInstanceId: string;
    readonly responsibleSecondaryAgentInstanceId: string;
    /**
     * ALIGN-03-01（方案 C）：送审产物路径，取自**完成收据**（本地真实落盘状态）。
     *
     * 送审前置检查读这里，而**不读** `resultLocation`——后者在既有流程里另有消费者，
     * 直接回填会把返修任务卡成 blocked（2026-11-10 实测）。
     */
    readonly artifactPaths: readonly string[];
  }) => void | { readonly reviewTask: TaskDependencyNode } | Promise<void | {
    readonly reviewTask: TaskDependencyNode;
  }>;
  /**
   * ALIGN-03-01：**审查任务收尾**后回调（可选）。
   *
   * 审查任务是 `taskType === "review"` 的真实任务；其产物是审查报告。
   * 装配方据此解析裁决并落盘。缺省不装配 ⇒ 不产裁决（任务停在待验收）。
   */
  onReviewTaskCompleted?: (input: {
    readonly missionId: string;
    readonly taskId: string;
    readonly resultLocation: string | null;
    /** 完成收据里的落盘产物；审查报告路径优先取这里（与执行任务同一权威来源）。 */
    readonly artifactPaths: readonly string[];
    readonly outcome: "success" | "failure";
  }) => void | Promise<void>;
  registerTertiaryAgentInstance?: (input: {
    readonly agentInstanceId: string;
    readonly missionId: string;
    readonly taskId: string;
    readonly owningSecondaryAgentInstanceId: string;
  }) => void;
  /** T05B → T08：Git 集成装配（可选；缺省时编排行为与旧版一致）。 */
  gitIntegration?: GitIntegrationOrchestrationOptions | null;
  /**
   * T12-02：跨进程 mission 活动租约（可选；未装配时行为与旧版一致）。
   * 装配后，运行会话持有排他租约（半周期续约），结束后释放；
   * 其他进程对同一 mission 的调度请求快速失败 mission-locked。
   */
  missionLeaseStore?: MissionLeaseStore | null;
  /** 无感更新排空/暂停口（可选）：true 时暂停领取新调度任务，但继续租约续约、不中断在途工具。 */
  readonly isDispatchPaused?: () => boolean;
  /** T12-02：本进程不可复用实例标识（装配租约时必填）。 */
  processInstanceId?: string;
  /**
   * #2A 阶段 A（2026-12-20，UTLA）：**持久 Worker 运行时装配**（可选）。
   *
   * 装配后：三级执行改为「持久个体 + 个体权威任务列表 + 拉取循环」——
   * `runLoop` 的 start-task 不再逐任务 `launchWorker`，而是把任务**幂等入列**
   * 持久个体的任务序列，由 `PersistentWorkerRunner` CAS 领取后激活；
   * 激活仍复用同一条 `WorkerAgent` 构建与 outcome 收口管线，
   * 唯一行为差异是实例身份跨任务复用（`workerInstanceId`）。
   * 缺省 ⇒ legacy 路径（每任务一次性实例），行为逐字不变。
   */
  persistentWorkerRuntime?: {
    /** 持久三级个体标识（跨任务复用，如 `worker:<missionId>:persistent:1`）。 */
    readonly workerInstanceId: string;
    /** 个体权威任务列表存储（与装配层共享同一实例）。 */
    readonly sequenceStore: AgentTaskSequenceStore;
    /** 个体任务序列标识（如 `task-sequence`）。 */
    readonly sequenceId: string;
  } | null;
}

export type WorkerOutcomeHandler = (
  taskId: string,
  outcome: WorkerOutcome,
) => void | Promise<void>;

/** 无进展/早停纠偏续跑统一上限（沿用既有 2/2 上限，跨任务与跨路径同一口径）。 */
export const CHECKPOINT_RESUME_ATTEMPT_LIMIT = 2;

/** 出口扫描拒绝 / 供应商内容过滤等策略阻断：重放同一提示词无意义，不进入早停续跑。 */
function isNonResumablePolicyOrFilterOutcome(outcome: WorkerOutcome): boolean {
  if (outcome.outcome !== "failure") return false;
  if (outcome.failureCode === "provider-content-filtered") return true;
  if (outcome.failureCode === "provider-egress-blocked") return true;
  return outcome.failureReason.includes("出口扫描");
}

export class MissionOrchestrator {
  private readonly dagScheduler: DagScheduler;
  private readonly failureCounters = new Map<string, ToolFailureCounter>();
  /**
   * 因权限询问被打断、且尚未成功的写类工具（按任务，2026-10-02 T07D-R2-04 修复）：
   * 重跑时作为**跨运行必需操作契约**传给 Worker 的完成门禁。
   */
  private readonly pendingMutatingToolNamesByTask = new Map<string, Set<string>>();
  private readonly inFlightTaskIds = new Set<string>();
  /** R34：当前目标组标识（非 null 表示已开始、尚未结束）。 */
  private currentGoalTaskGroupIdentifier: string | null = null;
  /** R51：当前组性质（缺省 normal）。 */
  private currentGoalTaskGroupKind: GoalGroupKind = "normal";
  /**
   * R61（2026-10-30）：**本地可见的"返工"事实**。
   *
   * 只有两类客观事件会把任务加进来：
   * - 主 Agent 指令 `retry`/`reassign`（`reassignTask`）；
   * - 早停续跑（`releaseTaskBackToPending` 前）。
   * 不按标题/模型自述判断；`investigation` 目前**没有本地信号**，不会由默认策略产生。
   */
  private readonly reworkedTaskIdentifiers = new Set<string>();
  private goalTaskGroupCounter = 0;
  private readonly inFlightWorkerPromises = new Set<Promise<WorkerActivationResult>>();
  /**
   * 2026-11-08（RELIABILITY「`shutdown()` 返回即静默」修复，方向 C）：
   * 在途 worker **实例**的集合 —— 即 `inFlightWorkerPromises` 的**可控源头**。
   *
   * **为什么需要它**：`cancel()` 原来**只等待**这些 promise（2 秒上限）而不中止它们
   * ⇒ 在途 Provider 调用照常跑完，`handleWorkerOutcome → persistChain` 的落盘
   * 发生在 `shutdown()` 返回**之后**（确定性复现见
   * `docs/reports/SHUTDOWN_TIMING_REPRODUCTION_2026-10-12.md` §7）。
   * 拿不到 worker 实例就无法中止，故在此留存引用。
   *
   * `WorkerAgent.cancel()` 早已存在（abort 内部 `AbortController`，运行时收到的
   * `cancellationSignal` 即来自它）—— 本修复只补"**编排器去调用它**"这一环。
   */
  private readonly inFlightWorkers = new Set<WorkerAgent>();
  /** T05B：任务 → worker 分配记录（写入型任务）。 */
  private readonly gitAllocations = new Map<string, GitWorkerAllocation>();
  private gitIntegrationSession: GitIntegrationReport | null = null;
  private gitIntegrationSessionStarted = false;
  private stopping = false;
  /**
   * 终态已由控制器终态单点写盘后请求退出循环（stopAfterTerminal）：
   * 与 cancel() 区分——cancel() 仍由循环尾部补写 cancelled，本标志下不再覆写 summary 终态。
   */
  private terminalLoopExitRequested = false;
  /**
   * R87（2026-11-01）：**是否已有任务失败**（用于关闭时的终态判定）。
   *
   * `cancel()` 由宿主关闭触发；若本次 mission 已有失败任务，终态应是 `blocked`
   * 而不是 `cancelled` —— 否则"预算耗尽/门禁失败"会被关闭流程写成"用户取消"。
   */
  private hasFailedTask = false;
  private wakeResolve: (() => void) | null = null;
  private runPromise: Promise<void> | null = null;
  /** T12-02：租约会话状态。 */
  private readonly missionLeaseStore: MissionLeaseStore | null;
  private readonly leaseProcessInstanceId: string;
  private acquiredLeaseRevision: number | null = null;
  /** 租约审计：会话收尾中标志（不再启动新续约，也不把迟到的续约结果当成丢租事故报警）。 */
  private leaseSessionEnding = false;
  private inFlightLeaseRenewPromise: Promise<void> | null = null;
  private leaseLostReason: string | null = null;
  /**
   * #2A 阶段 A：持久 Worker 运行器（惰性创建；未装配 persistentWorkerRuntime ⇒ 恒 null）。
   * 只负责「从个体序列拉取并激活」；权威终态仍在 DAG（handleWorkerOutcome 收口）。
   */
  private persistentWorkerRunner: PersistentWorkerRunner | null = null;

  constructor(private readonly options: MissionOrchestratorOptions) {
    this.missionLeaseStore = options.missionLeaseStore ?? null;
    this.leaseProcessInstanceId =
      options.processInstanceId ?? `process-${randomUUID()}`;
    this.dagScheduler = new DagScheduler(options.initialChain, {
      concurrency: options.concurrency,
      taskStore: options.taskStore,
      allocateAgentId: (taskId: string) => `worker:${this.options.missionId}:${taskId}`,
      ...(options.graphChangeJournal === undefined
        ? {}
        : { graphChangeJournal: options.graphChangeJournal }),
      ...(options.onGraphChanged === undefined
        ? {}
        : { onGraphChanged: options.onGraphChanged }),
      /**
       * ALIGN-03-07（2026-11-09）：把三级收口钩子透传到调度层。
       * 缺省不传 ⇒ 调度层不调用（不假装已关闭）。
       */
      ...(options.closeTertiaryAgentInstance === undefined
        ? {}
        : { closeAgentInstance: options.closeTertiaryAgentInstance }),
    });
  }

  start(): Promise<void> {
    if (this.runPromise === null) {
      this.runPromise = this.runWithLeaseSession();
    }
    return this.runPromise;
  }

  /**
   * T12-02：租约会话边界。装配租约时先申请排他租约（冲突即 mission-locked），
   * 运行期间按半周期续约，运行结束后（done/cancelled/异常）在 finally 释放。
   * 未装配租约时行为与旧版完全一致。
   */
  private async runWithLeaseSession(): Promise<void> {
    if (this.stopping) return;
    // 未装配租约时保持旧版同步启动时序（不做多余微任务让步）。
    if (this.missionLeaseStore !== null) {
      await this.acquireLeaseOrThrow();
    }
    let renewTimer: NodeJS.Timeout | null = null;
    if (this.missionLeaseStore !== null) {
      const renewIntervalMilliseconds = Math.max(
        1_000,
        Math.floor(this.missionLeaseStore.leaseTtlMilliseconds / 2),
      );
      renewTimer = setInterval(() => {
        const pending = this.renewLeaseTick();
        this.inFlightLeaseRenewPromise = pending;
        void pending.finally(() => {
          if (this.inFlightLeaseRenewPromise === pending) {
            this.inFlightLeaseRenewPromise = null;
          }
        }).catch(() => undefined);
      }, renewIntervalMilliseconds);
    }
    try {
      await this.runLoop();
    } finally {
      if (renewTimer !== null) {
        clearInterval(renewTimer);
      }
      this.leaseSessionEnding = true;
      if (this.inFlightLeaseRenewPromise !== null) {
        await this.inFlightLeaseRenewPromise.catch(() => undefined);
      }
      await this.releaseLeaseIfAcquired().catch(() => {});
    }
  }

  private async acquireLeaseOrThrow(): Promise<void> {
    const leaseStore = this.missionLeaseStore;
    if (leaseStore === null) {
      return;
    }
    const outcome = await leaseStore.tryAcquire({
      missionId: this.options.missionId,
      processInstanceId: this.leaseProcessInstanceId,
      purpose: "run",
      agentInstanceId: this.options.secondaryAgentInstanceId,
      claimantDescription: "mission-orchestrator-run-session",
    });
    if (outcome.status !== "acquired" && outcome.status !== "acquired-reentrant") {
      throw new DomainError(
        "mission-locked",
        `mission 存在其他进程的${outcome.status === "locked-stale" ? "过期待接管" : "活动"}租约（属主 ${outcome.lease.processInstanceId}）: ${this.options.missionId}`,
      );
    }
    this.acquiredLeaseRevision = outcome.lease.leaseRevision;
  }

  /** 半周期续约；续约失败/租约消失即停止调度并上报（不静默继续执行）。 */
  private async renewLeaseTick(): Promise<void> {
    if (this.leaseSessionEnding) {
      return;
    }
    const leaseStore = this.missionLeaseStore;
    const currentRevision = this.acquiredLeaseRevision;
    if (leaseStore === null || currentRevision === null) {
      return;
    }
    try {
      const renewed = await leaseStore.renewLease(
        this.options.missionId,
        currentRevision,
        this.leaseProcessInstanceId,
      );
      if (renewed === null && this.leaseSessionEnding) {
        return;
      }
      if (renewed === null) {
        this.stopDueToLostLease(
          `mission 租约已消失（被释放或接管），停止调度以保护一致性: ${this.options.missionId}`,
        );
        return;
      }
      // 即便会话已进入收尾也必须采纳最新 revision，否则 finally 用旧 revision 释放会 stale-revision 泄漏租约。
      this.acquiredLeaseRevision = renewed.leaseRevision;
    } catch (error) {
      if (this.leaseSessionEnding) {
        return;
      }
      this.stopDueToLostLease(
        `mission 租约续约失败（${(error as Error).message}），停止调度以保护一致性: ${this.options.missionId}`,
      );
      /**
       * DIAG-01（2026-11-08，第 113 轮）：**这条是生产可达的使命级失败路径**
       * （工作循环里会 `await this.renewLeaseTick()`，不必等定时器）——
       * 原本这里只停止调度并升级消息，诊断里同样学不到发生了什么 ⇒ 现按 `stage: "recovery"` 上报。
       */
      await this.reportMissionDiagnosticEvent({
        stage: "recovery",
        errorCode: error instanceof DomainError ? error.errorCode : null,
        fallbackErrorCode: "mission-lease-renewal-failed",
        component: "mission-lease",
        error,
      });
    }
  }

  private stopDueToLostLease(message: string): void {
    if (this.stopping) {
      return;
    }
    this.leaseLostReason = message;
    this.stopping = true;
    this.wake();
    this.options.onUserEscalation(message);
  }

  private async releaseLeaseIfAcquired(): Promise<void> {
    const leaseStore = this.missionLeaseStore;
    const currentRevision = this.acquiredLeaseRevision;
    if (leaseStore === null || currentRevision === null) {
      return;
    }
    await leaseStore.releaseLease(
      this.options.missionId,
      currentRevision,
      this.leaseProcessInstanceId,
    );
    this.acquiredLeaseRevision = null;
  }

  /**
   * 取消：停止调度循环，等待在途 Worker 与循环收敛后返回。
   * 无在途 Worker 时确定性等待循环结束（保证无后台持久化写操作遗留）；
   * 存在挂起 Worker 时以 2 秒为上限（真实工具可能不可中断）。
   *
   * ⚠️ **已知风险（2026-10-12 实测，见 docs/reports/NON_TEST_LEVEL_FAILURE_ROOT_CAUSE_2026-10-12.md）**：
   * 上述 **2 秒上限意味着"本方法返回"≠"在途任务已停止写盘"**。
   * 若某个在途 Worker 超过 2 秒才走到 `handleWorkerOutcome` → `DagScheduler.finishTask`
   * → `persistChain`，则**本方法（及其上层 `shutdown()`）已返回**，
   * 而落盘**随后**才发生 ⇒ 若宿主此时已退出或已清理状态目录，
   * 会产生**无人接管的 `ENOENT`**（实测：全量测试约 30% 出现 `Errors 1 error`，退出码 1）。
   *
   * **修改此处前请先读该报告**：修复方向有两处取舍（真等待 vs 写入侧对目录消失 fail-soft），
   * 且**均需先取得确定性复现**，否则无法验证 —— 本会话曾把上限临时改为 30 秒，
   * 但**反例无法区分**（mock 任务毫秒级完成，窗口不出现），故**已回退**，不留未验证的改动。
   *
   * **✅ 2026-11-08 更新：确定性复现已取得**（见同一报告 §7）—— 用**受控慢 Provider**
   * （延迟 5 秒响应）**无需并发负载**即可在隔离环境下稳定复现：
   * `shutdown()` 返回后链文件**仍被改写**。关键前置条件是
   * **假 Provider 必须真的收到过请求**（只等"链文件落盘"或只看时间窗口会得到
   * **空洞的绿** —— 实测那时 worker 尚未派发，`inFlightWorkerPromises` 为空，
   * Provider 从未被调用）。
   *
   * **注意本方法只等待、不中止**（且本文件**没有任何** `AbortController`）⇒
   * 在途 Provider 调用不会被取消，超时后照常返回并落盘。
   * 报告 §7.5 列出三个方向（A 真等待／B 写入侧 fail-soft／C 中止在途 worker）；
   * **A 与 C 涉及产品可见的关停延迟与语义取舍，需用户/设计裁决** ——
   * 在裁决前**不要**单方面改这里。
   */
  /**
   * 终态已由控制器终态单点落盘后的幂等停循环（finalizeMissionStatus / 非续跑收口调用）：
   * 置 stopping 并唤醒循环立即退出，不中止在途 worker、不覆写 summary 终态（区别于 cancel()）。
   * runLoop 返回后由 runWithLeaseSession 的 finally 清续租定时器并释放租约。
   */
  stopAfterTerminal(): void {
    this.terminalLoopExitRequested = true;
    this.stopping = true;
    void this.persistentWorkerRunner?.stop().catch(() => undefined);
    this.wake();
  }

  async cancel(): Promise<void> {
    this.stopping = true;
    /** #2A：停止持久运行器（幂等；在途激活由下方 worker 中止收敛）。 */
    void this.persistentWorkerRunner?.stop().catch(() => undefined);
    this.wake();
    /**
     * 2026-11-08 修复（**方向 C：中止在途 worker**，非"只等待"）：
     *
     * 原来这里**只等**在途 worker（2 秒上限）却**不中止**它们 ⇒ 在途 Provider
     * 调用照常跑完，`handleWorkerOutcome → persistChain` 的落盘发生在
     * `shutdown()` 返回**之后**；宿主若已清理状态目录则产生无人接管的 `ENOENT`
     * （确定性复现：`docs/reports/SHUTDOWN_TIMING_REPRODUCTION_2026-10-12.md` §7）。
     *
     * 中止是**必要且充分**的那一步：`WorkerAgent.cancel()` 会 abort 它自己的
     * `AbortController`，运行时据此**立即**结束在途请求 ⇒ worker 的收尾
     * （含链落盘）落在**本次 `cancel()` 返回之前** ⇒ 上层 `shutdown()` 返回即静默。
     *
     * **不新增语义**：被中止的 worker 走的是**既有**的运行时异常收敛路径
     * （`handleWorkerOutcome` 记失败），不产生"成功"产物。
     * 保留下面的有界等待作为**兜底**（万一某个 worker 不响应中止，仍不至于永久挂住）。
     */
    for (const inFlightWorker of [...this.inFlightWorkers]) {
      inFlightWorker.cancel();
    }
    if (this.inFlightWorkerPromises.size === 0) {
      await (this.runPromise ?? Promise.resolve());
      return;
    }
    await Promise.race([
      Promise.allSettled([...this.inFlightWorkerPromises]),
      new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
    ]);
    await Promise.race([
      this.runPromise ?? Promise.resolve(),
      new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
    ]);
  }
  /** V19 排空可观测性：逐在途 worker 的工具中段与审批等待快照（只读）。 */
  getInFlightWorkerToolSnapshots(): ReadonlyArray<{
    activeTools: Array<{ readonly toolName: string; readonly isNonIdempotent: boolean }>;
    pendingPermissionToolName: string | null;
  }> {
    return [...this.inFlightWorkers].map((worker) => worker.getInFlightToolSnapshot());
  }

  getRunningTaskIds(): string[] {
    return [...this.inFlightTaskIds];
  }

  /** 当前调度图里的任务标识（只读；供运行中插入做依赖校验）。 */
  /**
   * COORD-05 05-05（2026-11-22）：**决定写回后放行等待步骤**。
   *
   * 只登记到调度器；下一轮 `scheduleRound` 才真正派发（不直接启动工具）。
   */
  markDecisionApplied(decisionIdentifier: string): void {
    this.dagScheduler.markDecisionApplied(decisionIdentifier);
    /** 唤醒调度循环，让下一轮 ready-set 立刻重算（不直接派发工具）。 */
    this.wake();
  }

  getKnownTaskIdentifiers(): string[] {
    return this.dagScheduler.getCurrentGraph().getTaskIds();
  }

  /**
   * 清单第 ① 项下半场（2026-10-28）：**安全点注入**（无在途任务时才允许）。
   *
   * 与既有"推迟到下一组"互补：这里真的把节点加入内存图并原子写回任务链；
   * 有在途任务时**如实返回 `no-safe-point`**，由调用方按原语义推迟。
   */
  async injectTaskAtSafePoint(node: TaskDependencyNode): Promise<{
    readonly kind: "injected" | "no-safe-point";
    readonly reason: string;
  }> {
    if (!this.dagScheduler.isAtSafePointForInjection()) {
      return {
        kind: "no-safe-point",
        reason: "有在途任务：当前不是安全点，注入推迟到下一组。",
      };
    }
    await this.dagScheduler.injectTask(node);
    this.wake();
    return { kind: "injected", reason: "已在安全点注入并由调度器接管。" };
  }

  /** 供主 Agent 直接调度（Devolve）或指令处理（Assist）使用。 */
  async unblockTask(taskId: string): Promise<void> {
    await this.dagScheduler.unblockTask(taskId);
    this.wake();
  }

  async reassignTask(taskId: string): Promise<void> {
    /** R61：retry/reassign ⇒ 该任务属于"返工"，由默认 groupKind 策略使用。 */
    this.reworkedTaskIdentifiers.add(taskId);
    if (process.env.ASTARRAY_TRACE_GROUPKIND === "1") {
      process.stderr.write(`[GK] reassign=${taskId} reworked=${[...this.reworkedTaskIdentifiers].join(",")}\n`);
    }
    await this.dagScheduler.reassignTask(taskId);
    this.wake();
  }

  /**
   * R126（2026-11-01）：**按 taskId 优先派发**（只调整可运行任务之间的顺序）。
   *
   * - 任务必须存在、pending、依赖全部 done；否则拒绝并说明原因；
   * - 不绕过依赖、不改图、不重复派发运行中任务；
   * - 接受后下一次调度轮次优先启动。
   */
  dispatchTaskByTaskIdentifier(
    taskId: string,
    options?: { readonly allowUnmetDependencies?: boolean },
  ): {
    readonly outcome: "accepted" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  } {
    const decision = this.dagScheduler.preferTaskDispatch(taskId, options);
    if (decision.outcome === "accepted") {
      if (decision.reasonCode === "forced-dispatch") {
        this.options.onUserEscalation(decision.reason);
      }
      this.wake();
    }
    return decision;
  }
  /**
   * R129（2026-11-02）：**运行中修订 pending 任务**（只改 description/toolNames）。
   */
  async reviseTaskByTaskIdentifier(
    taskId: string,
    patch: {
      readonly description?: string;
      readonly toolNames?: readonly string[];
    },
  ): Promise<{
    readonly outcome: "revised" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    const result = await this.dagScheduler.revisePendingTask(taskId, patch);
    if (result.outcome === "revised") {
      this.wake();
    }
    return result;
  }
  /** R130：安全点注入任务（只追加，不改已有依赖）。 */
  async injectTaskBySpec(node: Parameters<DagScheduler["injectTaskChecked"]>[0]): Promise<{
    readonly outcome: "injected" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    const result = await this.dagScheduler.injectTaskChecked(node);
    if (result.outcome === "injected") {
      this.wake();
    }
    return result;
  }

  /** R130：安全点删除 pending 叶子任务。 */
  async removeTaskByTaskIdentifier(taskId: string): Promise<{
    readonly outcome: "removed" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    const result = await this.dagScheduler.removePendingTask(taskId);
    if (result.outcome === "removed") {
      this.wake();
    }
    return result;
  }
  /** R131：安全点重连依赖。 */
  async rewireTaskDependencies(
    taskId: string,
    dependsOn: readonly string[],
  ): Promise<{
    readonly outcome: "rewired" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    const result = await this.dagScheduler.rewireTaskDependencies(taskId, dependsOn);
    if (result.outcome === "rewired") {
      this.wake();
    }
    return result;
  }
  /**
   * COORD 检查点 2（2026-11-16）：按协调消息判定**结算任务**。
   *
   * 与 `finishTask` 的既有语义一致：未 claim 的任务视为过期结果，
   * 调度器内部幂等忽略（旧执行反馈不会重复结算）。
   *
   * 为什么需要这个公开入口：`dagScheduler` 是私有的，而调度器只重算内存图、
   * 从不重读任务链——外部写入任务链对运行中的 mission 不可见。
   */
  async completeTaskByTaskIdentifier(
    taskId: string,
    outcome: "done" | "failed",
    /**
     * WIRING-04-03：**受控完成凭证**。
     *
     * 标记 `done` 必须携带权威完成校验已通过的凭证；没有凭证就抛错，
     * 防止新增调用方绕过 `evaluateAuthoritativeCompletion`。
     * `failed` 不需要凭证（失败不构成"完成"）。
     */
    completionAuthorization?: {
      readonly code: "authoritative-completion-accepted";
      readonly decidedAtIso: string;
    },
  ): Promise<void> {
    if (outcome === "done" && completionAuthorization === undefined) {
      throw new DomainError(
        "completion-not-authorized",
        `任务 ${taskId} 的完成缺少权威校验凭证（不得直接标记 done）`,
      );
    }
    await this.dagScheduler.finishTask(taskId, outcome, null);
  }

  async cancelTask(taskId: string): Promise<void> {
    await this.dagScheduler.cancelTask(taskId);
    this.wake();
  }

  /**
   * 人工裁决**拒绝**（权限询问等）：阻塞中的任务判负（终态），并如实升级。
   *
   * 不自动重跑——用户已明确拒绝该操作，重跑只会再次触发同一询问
   * （2026-12-19 GUI 实测悬挂缺陷：拒绝后 task=blocked、mission=running 永不收口）。
   * 拒绝裁决经调度指令（`fail`）到达；任务非 blocked 时迁移非法，
   * 由调用方（指令处理器）把失败如实升级回用户。
   */
  async failTaskAwaitingHumanDecision(taskId: string, reason: string): Promise<void> {
    this.hasFailedTask = true;
    await this.dagScheduler.failBlockedTask(taskId);
    this.options.onUserEscalation(`任务 ${taskId} 按人工裁决判负：${reason}`);
    try {
      this.options.onMissionGateBlocked?.(`任务 ${taskId} 按人工裁决判负：${reason}`);
    } catch {
      // 状态迁移失败不得影响任务收口
    }
    this.wake();
  }

  private async runLoop(): Promise<void> {
    while (!this.stopping) {
      if (this.missionLeaseStore !== null) {
        await this.renewLeaseTick();
        if (this.stopping) {
          if (this.leaseLostReason !== null) return;
          await this.finishMission(this.hasFailedTask ? "blocked" : "cancelled");
          return;
        }
      }
      await this.ensureGitIntegrationSession();
      /**
       * R25：**组边界安全点**（无在途任务）—— 消费推迟插入队列。
       * 消费 ≠ 派发：不改变运行中图，只把待办移入"已消费"并记录。
       */
      if (this.inFlightTaskIds.size === 0 && this.options.taskGroupBoundaryPort !== undefined) {
        try {
          await this.options.taskGroupBoundaryPort();
        } catch (error) {
          this.options.onUserEscalation(
            `组边界消费推迟插入失败: ${(error as Error).message}`,
          );
        }
      }
      /**
       * R75（K10）：**组边界门禁复查**（无在途任务时）。
       *
       * 目标暂停/需重规划/超范围/超期 ⇒ 不再继续调度，置 blocked 并升级原因。
       * 端口抛错 ⇒ 保守停止（宁可停，不误跑）。
       */
      if (
        this.inFlightTaskIds.size === 0 &&
        this.options.goalGroupBoundaryGatePort !== undefined
      ) {
        try {
          const gateDecision = await this.options.goalGroupBoundaryGatePort();
          if (!gateDecision.isAllowed) {
            this.options.onUserEscalation(
              `目标门禁在组边界拒绝继续调度: ${gateDecision.reasons.join("；")}`,
            );
            await this.finishMission("blocked");
            return;
          }
        } catch (error) {
          this.options.onUserEscalation(
            `目标门禁组边界复查失败，已停止调度: ${(error as Error).message}`,
          );
          await this.finishMission("blocked");
          return;
        }
      }
      /**
       * 排空暂停：scheduleRound 不领取新任务（不 markRunning/不写 running 状态），
       * 但 `complete-mission` 照常放行让已全部收尾的在途 mission 正常 done；
       * 其余非终态动作本轮跳过，200ms 有界睡眠避免丢唤醒竞态；租约定时器与在途 worker 独立运行。
       */
      const dispatchPausedNow = this.options.isDispatchPaused?.() === true;
      const actions = await this.dagScheduler.scheduleRound({ allowStartNewTasks: !dispatchPausedNow });
      if (dispatchPausedNow && !this.stopping && !actions.some((action) => action.action === "complete-mission")) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 200);
          timer.unref?.();
        });
        continue;
      }
      /**
       * R34：**组开始**（有 start-task 动作、无在途任务、尚未开始）⇒ 记录在途组。
       * 端口失败只升级，不阻断调度。
       */
      if (
        this.currentGoalTaskGroupIdentifier === null &&
        this.inFlightTaskIds.size === 0 &&
        actions.some((action) => action.action === "start-task") &&
        this.options.goalTaskGroupBeginPort !== undefined
      ) {
        this.goalTaskGroupCounter += 1;
        /**
         * R52（2026-10-29）：**组标识带运行时间前缀**（跨重启可追溯）。
         *
         * 旧格式 `task-group-<n>` 每次进程启动都从 1 开始，重启后无法区分"这是哪一次运行的组"。
         * 新格式 `goal-group-<UTC 时间戳>-<n>`：同一进程内仍递增，跨重启按时间可排序、可对照。
         * 只改标识生成，**不改组语义**（开始时调 begin、归零时调 finish）。
         */
        const taskGroupStartedAtIso = new Date().toISOString();
        /** R64：追加 8 位随机令牌，避免同秒重启+同序号撞名。 */
        const taskGroupIdentifier = buildGoalTaskGroupIdentifier({
          startedAtIso: taskGroupStartedAtIso,
          sequenceNumber: this.goalTaskGroupCounter,
        });
        this.currentGoalTaskGroupIdentifier = taskGroupIdentifier;
        /**
         * R51/R61：记录组性质。
         *
         * - 宿主提供 provider ⇒ 用它的返回值（抛错则保守 `normal`）；
         * - 未提供 ⇒ **默认策略**：本次要启动的任务中任一属于"返工"（retry/reassign/早停续跑）
         *   ⇒ `rework`；否则 `normal`。`investigation` 没有本地信号，默认策略**不会**产生。
         */
        const startingTaskIdentifiers = actions
          .filter((action) => action.action === "start-task")
          .map((action) => action.taskId);
        /** R61/R62：解析集中到纯函数，便于单测（ADR-0130/0131）。 */
        if (process.env.ASTARRAY_TRACE_GROUPKIND === "1") {
          process.stderr.write(
            `[GK] groupStart starting=${startingTaskIdentifiers.join(",")} reworked=${[...this.reworkedTaskIdentifiers].join(",")}\n`,
          );
        }
        /** R141：调查组本地信号——本组启动任务是否全部只读。 */
        const toolNamesByTask = this.dagScheduler.getTaskToolNames(
          startingTaskIdentifiers,
        );
        const investigationTaskIdentifiers = new Set(
          startingTaskIdentifiers.filter((taskIdentifier) => {
            const toolNames = toolNamesByTask.get(taskIdentifier) ?? [];
            return (
              toolNames.length > 0 &&
              toolNames.every((toolName) => isReadOnlyToolName(toolName))
            );
          }),
        );
        this.currentGoalTaskGroupKind = resolveGoalTaskGroupKind({
          taskIdentifiers: startingTaskIdentifiers,
          reworkedTaskIdentifiers: this.reworkedTaskIdentifiers,
          investigationTaskIdentifiers,
          ...(this.options.goalTaskGroupKindProvider === undefined
            ? {}
            : { provider: this.options.goalTaskGroupKindProvider }),
        });
        try {
          await this.options.goalTaskGroupBeginPort({
            taskGroupIdentifier,
            startedAtIso: taskGroupStartedAtIso,
          });
        } catch (error) {
          this.options.onUserEscalation(
            `目标组开始记录失败: ${(error as Error).message}`,
          );
        }
      }
      for (const action of actions) {
        if (action.action === "start-task") {
          if (this.options.persistentWorkerRuntime != null) {
            /**
             * #2A 阶段 A：持久模式 —— 任务**幂等入列**持久个体的权威列表，
             * 由 runner 拉取激活；不再逐任务启动一次性 worker。
             */
            void this.enqueuePersistentWorkerTask(action).catch((error: unknown) => {
              this.options.onUserEscalation(
                `任务 ${action.taskId} 入列持久 Worker 列表失败: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            });
          } else {
            void this.launchWorker(action).catch((error: Error) => {
              this.options.onUserEscalation(
                `Worker 启动失败（任务 ${action.taskId}）: ${error.message}`,
              );
            });
          }
        } else if (action.action === "complete-mission") {
          await this.finishMission("done");
          return;
        }
      }
      const hasActionableAction = actions.some(
        (action) => action.action !== "block-task",
      );
      if (this.inFlightTaskIds.size > 0 || !hasActionableAction) {
        await this.sleepUntilWake();
      }
    }
    /**
     * R85：循环自然退出时**不得覆盖**已经写定的终态。
     *
     * 预算耗尽等治理停止会先 `finishMission("blocked")`；若无条件再写 cancelled，
     * 对外看到的终态就错了。
     */
    if (!this.isMissionFinished && !this.terminalLoopExitRequested) {
      await this.finishMission("cancelled");
    }
  }

  /**
   * R34（2026-10-29）：在途归零时结束目标组（只清在途标记，不推进 V）。
   *
   * 端口失败只升级，不影响任务收口（诊断不能成为收口单点故障）。
   */
  private async maybeFinishGoalTaskGroup(
    outcome: "completed" | "interrupted",
  ): Promise<void> {
    if (this.inFlightTaskIds.size > 0) {
      return;
    }
    const taskGroupIdentifier = this.currentGoalTaskGroupIdentifier;
    if (taskGroupIdentifier === null) {
      return;
    }
    this.currentGoalTaskGroupIdentifier = null;
    if (this.options.goalTaskGroupFinishPort === undefined) {
      return;
    }
    try {
      await this.options.goalTaskGroupFinishPort({
        taskGroupIdentifier,
        outcome,
        groupKind: this.currentGoalTaskGroupKind,
        finishedAtIso: new Date().toISOString(),
      });
      this.currentGoalTaskGroupKind = "normal";
    } catch (error) {
      this.options.onUserEscalation(
        `目标组结束记录失败: ${(error as Error).message}`,
      );
    }
  }

  /**
   * T05B：首次调度前启动集成会话（固定基线 + 创建集成分支）。
   * 失败不阻断调度（escalation 提示），后续写入型 Worker 分配会再次触发。
   */
  private async ensureGitIntegrationSession(): Promise<void> {
    const gitIntegration = this.options.gitIntegration;
    if (
      gitIntegration === null ||
      gitIntegration === undefined ||
      this.gitIntegrationSessionStarted
    ) {
      return;
    }
    this.gitIntegrationSessionStarted = true;
    try {
      const secondaryAgentInstanceId =
        this.options.secondaryAgentInstanceId ??
        `scheduler:${this.options.missionId}`;
      this.gitIntegrationSession =
        await gitIntegration.coordinator.startIntegrationSession({
          missionId: this.options.missionId,
          integratingAgentInstanceId: secondaryAgentInstanceId,
          repositoryPath: gitIntegration.repositoryPath,
          targetBranchName: gitIntegration.targetBranchName,
        });
    } catch (error) {
      this.options.onUserEscalation(
        `Git 集成会话启动失败: ${(error as Error).message}`,
      );
      await this.reportMissionDiagnosticEvent({
        stage: "git",
        errorCode:
          error instanceof DomainError ? error.errorCode : "git-session-start-failed",
        fallbackErrorCode: "git-session-start-failed",
        component: "git-integration-coordinator",
        error,
      });
    }
  }

  /**
   * DIAG-01（2026-11-08，第 105／113 轮）：**使命级失败上报**的统一入口。
   *
   * ## 纪律（三处 catch 共用，避免各写一份而漂移）
   *
   * - **只加观测**：上报**不取代**既有的用户升级消息，也不改控制流；
   * - **观测失败只丢弃**：`catch` 吞掉（与既有 sink 纪律一致），绝不让观测拖垮业务；
   * - **缺省不采集**：端口未提供时**什么都不做**（行为逐字不变）。
   */
  private async reportMissionDiagnosticEvent(input: {
    stage: "git" | "recovery" | "dispatch" | "config" | "unknown";
    errorCode: string | null;
    fallbackErrorCode: string;
    component: string;
    error: unknown;
  }): Promise<void> {
    const diagnosticEventPort = this.options.missionDiagnosticEventPort;
    if (diagnosticEventPort === undefined) {
      return;
    }
    try {
      await diagnosticEventPort({
        missionIdentifier: this.options.missionId,
        sourceAgentInstanceId:
          this.options.secondaryAgentInstanceId ?? `scheduler:${this.options.missionId}`,
        stage: input.stage,
        errorCode: input.errorCode ?? input.fallbackErrorCode,
        messageText: (input.error as Error).message,
        component: input.component,
      });
    } catch {
      // 观测失败不得阻塞业务（与既有 sink 纪律一致）
    }
  }

  /**
   * #2A 阶段 A（2026-12-20）：惰性创建持久 Worker 运行器。
   * 激活函数复用同一条 worker 构建与收口管线，仅实例身份固定为持久个体。
   */
  private getPersistentWorkerRunner(): PersistentWorkerRunner | null {
    const runtime = this.options.persistentWorkerRuntime;
    if (runtime === null || runtime === undefined) {
      return null;
    }
    if (this.persistentWorkerRunner === null) {
      this.persistentWorkerRunner = new PersistentWorkerRunner({
        sequenceStore: runtime.sequenceStore,
        ownerAgentInstanceId: runtime.workerInstanceId,
        sequenceId: runtime.sequenceId,
        activationRunner: (task) => this.activatePersistentWorkerTask(task),
        onActivationError: (task, error) => {
          this.options.onUserEscalation(
            `持久 Worker 激活失败（任务 ${task.taskId}）: ${error.message}`,
          );
        },
      });
      this.persistentWorkerRunner.start();
    }
    return this.persistentWorkerRunner;
  }

  /**
   * #2A 阶段 A：把调度出的任务**幂等入列**持久个体的权威任务列表。
   *
   * - 节点不存在 ⇒ 新建 pending 节点；
   * - 已 pending/running/done/failed ⇒ 不动（幂等；requeue 由 runner 就地迁移，
   *   不重复入列新节点）；
   * - blocked ⇒ 转回 pending（人工裁决 unblock 后的重派）。
   *
   * 入列成功才唤醒 runner（UTLA §4.1 入列即信号）。
   */
  private async enqueuePersistentWorkerTask(
    action: Extract<ScheduleAction, { action: "start-task" }>,
  ): Promise<void> {
    const runtime = this.options.persistentWorkerRuntime;
    if (runtime === null || runtime === undefined) {
      return;
    }
    const graphTask = this.dagScheduler.getCurrentGraph().getNode(action.taskId);
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      const document = await runtime.sequenceStore.readSequence(
        runtime.workerInstanceId,
        runtime.sequenceId,
      );
      const existing = document?.nodes.find(
        (node) => node.taskId === action.taskId,
      );
      if (existing !== undefined && existing.status !== "blocked") {
        // 幂等：已在拉取面（或已终态）⇒ 不重复入列，仅补一次唤醒信号。
        this.getPersistentWorkerRunner()?.notifyTaskEnqueued();
        return;
      }
      const nowIso = new Date().toISOString();
      try {
        await runtime.sequenceStore.updateSequence(
          runtime.workerInstanceId,
          runtime.sequenceId,
          document?.revision ?? 0,
          (current) => {
            const base: AgentTaskSequenceDocument =
              current ?? {
                schemaVersion: AGENT_TASK_SEQUENCE_SCHEMA_VERSION,
                sequenceId: runtime.sequenceId,
                ownerAgentInstanceId: runtime.workerInstanceId,
                revision: 0,
                updatedAtIso: nowIso,
                nodes: [],
                bundles: [],
                auditEntries: [],
              };
            const existingNode = base.nodes.find(
              (node) => node.taskId === action.taskId,
            );
            const mutationKind: TaskSequenceMutationKind =
              existingNode === undefined ? "publish" : "status-change";
            const nodes =
              existingNode === undefined
                ? [
                    ...base.nodes,
                    {
                      taskId: action.taskId,
                      title: (graphTask?.description ?? action.taskId).slice(0, 120),
                      dependsOn: [...(graphTask?.dependsOn ?? [])],
                      sourceKind: "agent" as const,
                      publisherId: `scheduler:${this.options.missionId}`,
                      priorityTier: graphTask?.priorityTier ?? 1,
                      status: "pending" as const,
                      blockReason: null,
                      externalReference: action.taskId,
                      sequenceOrdinal: base.nodes.length + 1,
                      createdAtIso: nowIso,
                    },
                  ]
                : base.nodes.map((node) =>
                    node.taskId === action.taskId
                      ? { ...node, status: "pending" as const, blockReason: null }
                      : node,
                  );
            return {
              ...base,
              revision: base.revision + 1,
              updatedAtIso: nowIso,
              nodes,
              auditEntries: [
                ...base.auditEntries,
                {
                  auditEntryId: `audit-${randomUUID()}`,
                  recordedAtIso: nowIso,
                  mutationKind,
                  actorSourceKind: "system" as const,
                  actorId: `scheduler:${this.options.missionId}`,
                  summary:
                    existingNode === undefined
                      ? `任务 ${action.taskId} 入列持久 Worker 列表`
                      : `任务 ${action.taskId} 由 blocked 转回 pending（裁决后重派）`,
                },
              ],
            };
          },
        );
        this.getPersistentWorkerRunner()?.notifyTaskEnqueued();
        return;
      } catch (error) {
        if (error instanceof DomainError && error.errorCode === "stale-revision") {
          continue;
        }
        throw error;
      }
    }
    throw new DomainError(
      "stale-revision",
      `任务 ${action.taskId} 入列持久 Worker 列表持续竞态失败`,
    );
  }

  /**
   * #2A 阶段 A：runner 激活入口 —— 复用同一 worker 构建与收口管线，
   * 实例身份固定为持久个体；返回真实终态供 runner 迁移序列节点。
   */
  private async activatePersistentWorkerTask(
    task: AgentTaskNode,
  ): Promise<WorkerActivationResult> {
    const runtime = this.options.persistentWorkerRuntime;
    if (runtime === null || runtime === undefined) {
      return { status: "failed", reason: "持久 Worker 运行时未装配" };
    }
    return await this.launchWorker(
      {
        action: "start-task",
        taskId: task.taskId,
        assignedAgentId: runtime.workerInstanceId,
      },
      runtime.workerInstanceId,
    );
  }

  protected async launchWorker(
    action: Extract<ScheduleAction, { action: "start-task" }>,
    /**
     * #2A 阶段 A：持久个体身份覆盖（缺省 ⇒ 每任务一次性实例，legacy 行为）。
     * 返回**真实激活终态**（供持久 runner 迁移个体序列节点）；
     * legacy 调用方为 fire-and-forget，忽略返回值。
     */
    instanceIdOverride?: string,
  ): Promise<WorkerActivationResult> {
    const { missionId } = this.options;
    const task = this.dagScheduler
      .getCurrentGraph()
      .getNode(action.taskId);
    if (task === undefined) {
      return { status: "failed", reason: `任务节点不存在: ${action.taskId}` };
    }
    /**
     * D4（2026-11-23）：**派发前记录执行尝试**（权威派发器职责）。
     *
     * 尝试序号随任务链落盘，并经由 `task.executionAttempt` 传给 worker，
     * 由 worker 在反馈信封上盖章；同一次派发的重投不会递增。
     * 落盘失败不阻塞派发：由调度器在只读测试端口下跳过写回，内存序号仍用于盖章。
     */
    await this.dagScheduler.noteDispatchAttempt(action.taskId);
    /**
     * LESSON-01-03 分派节点投递（2026-10-20）：**只建议、不阻塞**。
     * 抛错/拒绝都不改变派生流程（教训不能成为派发的单点故障）。
     */
    if (this.options.lessonDispatchPort !== undefined) {
      try {
        await this.options.lessonDispatchPort({ missionId, taskIdentifier: action.taskId });
      } catch {
        // 建议性投递失败：不影响派发（也不静默改变行为）
      }
    }
    /**
     * WORKWINDOW 统一门禁（2026-10-20）：**先问门禁再派发**。
     * 拒绝 ⇒ 不建 Worker、不消耗模型/工具，如实升级原因并收口为 cancelled（不静默排队）。
     */
    const workWindowGate = this.options.workWindowGate;
    if (workWindowGate !== undefined) {
      const gateDecision = await workWindowGate({
        missionId,
        taskIdentifier: action.taskId,
        gatePoint: "dispatch",
      });
      if (gateDecision.kind === "deny") {
        const pauseReasons = gateDecision.activePauseReasonKinds ?? [];
        this.options.onUserEscalation(
          `未派发任务 ${action.taskId}：${gateDecision.reason}` +
            (pauseReasons.length === 0 ? "" : `（生效中的暂停原因：${pauseReasons.join(", ")}）`),
        );
        await this.options.onMissionFinished("cancelled");
        return { status: "failed", reason: gateDecision.reason };
      }
    }
    // #2A：持久模式复用固定个体身份；legacy 每次启动生成唯一且不可复用的
    // Worker 实例 ID（审计 S6：重分配不得复用同一 ID）。
    const agentInstanceId =
      instanceIdOverride ?? this.nextWorkerInstanceId(action.taskId);
    this.inFlightTaskIds.add(action.taskId);
    const workArchiveStore = this.options.workArchiveStore ?? null;
    const archiveAttachments =
      workArchiveStore !== null &&
      this.options.attachArchiveContextOnRetry === true
        ? await this.selectArchiveAttachmentsForTask(task.id, workArchiveStore)
        : [];
    // T05B：写入型任务分配隔离 worker 分支/worktree，工具端口指向 worktree
    const gitIntegration = this.options.gitIntegration;
    const allowedPaths = gitIntegration?.allowedPathsByTaskType[task.taskType];
    let workerToolPort = this.options.workerFactories.toolPortFactory(task, agentInstanceId);
    if (
      gitIntegration !== null &&
      gitIntegration !== undefined &&
      allowedPaths !== undefined &&
      this.gitIntegrationSession !== null
    ) {
      try {
        const allocation =
          await gitIntegration.coordinator.worktreeAllocator().allocateWorker(
            {
              missionId,
              taskId: task.id,
              tertiaryAgentInstanceId: agentInstanceId,
              integrationBranchName:
                this.gitIntegrationSession.integrationBranchName,
              targetBaseCommit: this.gitIntegrationSession.targetBaseCommit,
              allowedPaths,
            },
            gitIntegration.repositoryPath,
          );
        this.gitAllocations.set(task.id, allocation);
        workerToolPort = gitIntegration.buildGitWorktreeToolPort(
          task,
          allocation.worktreePath,
          agentInstanceId,
        );
      } catch (error) {
        this.options.onUserEscalation(
          `写入型任务 ${task.id} 的 Git worktree 分配失败: ${(error as Error).message}`,
        );
        return {
          status: "failed",
          reason: `Git worktree 分配失败: ${(error as Error).message}`,
        };
      }
    }
    /**
     * 注意：**发布者登记在 `buildWorkerAgent` 内部完成**（不变量放在那里，
     * 任何经该方法构造的 Worker 都带发布者信箱，调用点无法漏掉）。
     */
    /**
     * ALIGN-03-01/04（2026-11-10，用户归属裁决）：**派发前先确定直属上级**。
     *
     * 缺失/失效/不匹配 ⇒ **不派发该任务并报告**（不猜身份、不退回主 Agent）。
     */
    const ownership = resolveWorkerDirectSuperior({
      missionResponsibleSecondaryAgentInstanceId:
        this.options.secondaryAgentInstanceId ?? null,
      derivedFromTertiaryAgentInstanceId: null,
      mainAgentInstanceId: this.options.mainAgentInstanceId ?? null,
      missionProjectIdentifier: null,
    });
    if (ownership.kind === "blocked") {
      if (this.options.isWorkerOwnershipEnforced === true) {
        this.options.onUserEscalation(
          `任务 ${task.id} 未派发：${ownership.detail}（${ownership.reasonCode}）`,
        );
        return {
          status: "blocked",
          reason: `归属裁决阻断派发：${ownership.detail}（${ownership.reasonCode}）`,
        };
      }
    } else {
      this.options.registerTertiaryAgentInstance?.({
        agentInstanceId,
        missionId,
        taskId: task.id,
        owningSecondaryAgentInstanceId: ownership.superiorAgentInstanceId,
      });
    }
    const centralTaskContext =
      this.options.centralTaskContextProvider === undefined
        ? null
        : await this.options
            .centralTaskContextProvider({
              agentInstanceId,
              task,
              missionIdentifier: missionId,
            })
            .catch(() => null);
    const worker = this.buildWorkerAgent({
      agentInstanceId,
      missionId,
      task,
      /** COMM-ENVELOPE P2：mission 来源透传（委派 ⇒ 提供方消息加来源头）。 */
      ...(this.options.promptOrigin === undefined
        ? {}
        : { promptOrigin: this.options.promptOrigin }),
      ...(centralTaskContext === null ? {} : { centralTaskContext }),
      /** D4（2026-11-23）：派发时的任务链 revision（随后由 worker 盖到反馈信封）。 */
      taskRevision: this.dagScheduler.getChainRevision(),
      availableToolDescriptors:
        this.options.workerFactories.toolDescriptorFactory?.(task) ?? [],
      requireCompletionEvent: this.options.requireCompletionControlEvent ?? false,
      ...(this.options.isConversationMode === true ? { isConversationMode: true } : {}),
      ...(this.options.agentIdentityProfile === undefined
        ? {}
        : { agentIdentityProfile: this.options.agentIdentityProfile }),
      onCompletionGateFailure: (failureReason: string) => {
        try {
          this.options.onMissionGateBlocked?.(failureReason);
        } catch {
          // 状态迁移失败不得阻塞任务收尾
        }
      },
      ...(this.options.artifactWorkspaceRootPath === undefined
        ? {}
        : { artifactWorkspaceRootPath: this.options.artifactWorkspaceRootPath }),
      contextPromptProvider: this.options.contextPromptProvider,
      /**
       * 任务简报（2026-11-17）：只按 `task.dependsOn` 取**声明过的**依赖（不递归）。
       * 取不到描述 ⇒ 传 null，简报会如实写「无可用描述」。
       */
      dependencyBriefings: (task.dependsOn ?? []).map((dependencyIdentifier) => {
        const dependencyNode =
          this.dagScheduler.getCurrentGraph().getNode(dependencyIdentifier) ?? null;
        return {
          taskIdentifier: dependencyIdentifier,
          description: dependencyNode?.description ?? null,
          status: dependencyNode?.status ?? "unknown",
        };
      }),
      ...(this.options.coordinationContextDeliveryPort === undefined
        ? {}
        : { coordinationContextDeliveryPort: this.options.coordinationContextDeliveryPort }),
      guidanceSafePointPort:
        this.options.guidanceControlQueue === undefined
          ? undefined
          : buildWorkerGuidanceSafePointPort({
              queue: this.options.guidanceControlQueue,
              target: {
                missionIdentifier: missionId,
                taskIdentifier: task.id,
                resourceIdentifier: null,
              },
            }),
      contextNodeLifecycle: this.options.contextNodeLifecycle ?? null,
      contextLifecycleModeKey: this.options.contextLifecycleModeKey,
      runtime: this.options.workerFactories.runtimeFactory(agentInstanceId, task),
      ...(this.options.workerFactories.eventSourceHooks === undefined
        ? {}
        : { eventSourceHooks: this.options.workerFactories.eventSourceHooks }),
      toolPort: workerToolPort,
      failureCounter: this.getFailureCounter(agentInstanceId, task.id),
      feedbackTransport: await this.options.feedbackTransportFactory(),
      maxLoopIterations:
        this.options.thinkingIntensity === undefined
          ? this.options.maxLoopIterations
          : Math.max(
              1,
              Math.round(
                this.options.maxLoopIterations *
                  thinkingIntensityLoopMultiplier(this.options.thinkingIntensity),
              ),
            ),
      buildPermissionExplanation:
        this.options.workerFactories.buildPermissionExplanation,
      workArchiveStore,
      archiveAttachments,
      ...(this.pendingMutatingToolNamesByTask.get(task.id) === undefined
        ? {}
        : {
            requiredMutatingToolNames: [
              ...(this.pendingMutatingToolNamesByTask.get(task.id) ?? []),
            ],
          }),
      /**
       * G3（2026-11-08，第 133 轮）：**高严谨性 ⇒ 完成前必须成功调用 `factVerification`**。
       *
       * 对象字面量**后者胜** ⇒ 本条覆盖上面的 `requiredMutatingToolNames`；
       * 即"标记"（本地规则）与"强制"（必须调用）都在本地完成，不经模型判断。
       * 开关缺省关 ⇒ 该 spread 为空对象 ⇒ 行为逐字不变。
       */
      ...(this.options.workerFactories.isHighRigorEnforcementEnabled === true &&
      new LocalRigorPolicyEngine().classifyRigor(task.description).rigorLevel === "high"
        ? {
            requiredToolNames: ["factVerification"],
            // G3b（第 219 轮）：高严谨同时要求**合格证据包**（缺省关的开关在此一并打开）
            isHighRigorEvidenceRequired: true,
          }
        : {}),
      /**
       * PERF-01-02 采集（2026-11-08，第 83 轮）：把工具循环的样本**补齐身份**后
       * 交给落库端口。端口缺省 ⇒ 不传 sink ⇒ 不采集。
       */
      ...(this.options.workerFactories.perfSamplePort === undefined
        ? {}
        : {
            perfSampleSink: (sample: ToolLoopPerfSample) =>
              this.options.workerFactories.perfSamplePort!({
                sourceAgentInstanceId: agentInstanceId,
                missionIdentifier: missionId,
                taskIdentifier: task.id,
                operationKind: sample.operationKind,
                durationMilliseconds: sample.durationMilliseconds,
                outcome: sample.outcome,
              }),
          }),
      /**
       * DIAG-01 采集（2026-11-08，第 85 轮）：把工具循环上报的**真实执行失败**
       * 补齐身份后交给落库端口。端口缺省 ⇒ 不传 sink ⇒ 不采集。
       * （拒绝/取消已在工具循环侧过滤，此处不再判断。）
       */
      ...(this.options.workerFactories.diagnosticEventPort === undefined
        ? {}
        : {
            diagnosticEventSink: (failure: ToolLoopDiagnosticFailure) =>
              this.options.workerFactories.diagnosticEventPort!({
                sourceAgentInstanceId: agentInstanceId,
                missionIdentifier: missionId,
                taskIdentifier: task.id,
                errorCode: failure.errorCode,
                messageText: failure.messageText,
                /**
                 * 组件标识按**阶段**给（第 86 轮）：工具失败＝`tool:<工具名>`；
                 * Provider 失败没有工具名 ⇒ `provider-runtime`。
                 * 这样同一错误码在不同组件下**指纹不同**（卡内：相同文本不保证同因）。
                 */
                component:
                  failure.toolName === null
                    ? "provider-runtime"
                    : "tool:" + failure.toolName,
                stage: failure.stage,
                severity: "error",
              }),
          }),
    /** WORKWINDOW-01-02：工具执行前门禁透传（缺省 ⇒ 不传 ⇒ 不门禁）。 */
    ...(this.options.workWindowGate === undefined
      ? {}
      : {
          workWindowGate: (gateInput: { toolName?: string; gatePoint: "model" | "tool-execution" }) =>
            this.options.workWindowGate!({
              missionId,
              taskIdentifier: task.id,
              gatePoint: "tool-execution",
              toolName: gateInput.toolName,
            }),
        }),
    /** G2（第 130 轮）：守卫端口透传。缺省 ⇒ 不传 ⇒ 不启用。 */
    ...(this.options.workerFactories.progressGuardPort === undefined
      ? {}
      : { progressGuardPort: this.options.workerFactories.progressGuardPort }),
    });
    const workerPromise = (async (): Promise<WorkerActivationResult> => {
      /** LESSON-01-03 接收节点：任务已被接收、即将执行（建议性，抛错不影响执行）。 */
      if (this.options.lessonReceivePort !== undefined) {
        try {
          await this.options.lessonReceivePort({ missionId, taskIdentifier: action.taskId });
        } catch {
          // 建议性投递失败：不影响执行
        }
      }
      try {
        const outcome = await worker.run();
        this.inFlightTaskIds.delete(action.taskId);
        /**
         * R82（2026-10-31）：**先落任务结果，再结束目标组**。
         *
         * 顺序错了 V 会永远看到"任务还没 done"：组结束时的本地评估读的是任务链持久状态，
         * 而 `handleWorkerOutcome` 才是把 done 写进去的那一步。
         */
        const activationResult = await this.handleWorkerOutcome(
          action.taskId,
          outcome,
          agentInstanceId,
        );
        /**
         * ALIGN-03-01（2026-11-10）：成功收尾后触发**独立任命**。
         *
         * 只触发、不代劳：任命谁由装配方决定（本类不猜审查者身份）。
         * 失败只报告，**不得**反转任务终态。
         */
        if (outcome.outcome === "success") {
          const responsibleSecondary = this.options.secondaryAgentInstanceId ?? null;
          if (responsibleSecondary !== null) {
            try {
              const reviewInstruction =
                await this.options.onTaskCompletedForIndependentReview?.({
                  missionId: this.options.missionId,
                  taskId: action.taskId,
                  contributorAgentInstanceId: agentInstanceId,
                  responsibleSecondaryAgentInstanceId: responsibleSecondary,
                  artifactPaths:
                    outcome.outcome === "success" &&
                    outcome.completionReceipt !== undefined &&
                    outcome.completionReceipt !== null
                      ? [...outcome.completionReceipt.artifactPaths]
                      : [],
                });
              /**
               * 装配方给出审查任务 ⇒ 在**安全点**注入；拒绝（有在途任务）时如实上报，
               * **不**假装审查已开始。
               */
              if (
                reviewInstruction !== undefined &&
                reviewInstruction !== null &&
                "reviewTask" in reviewInstruction
              ) {
                const injection = await this.injectTaskBySpec(
                  reviewInstruction.reviewTask,
                );
                if (injection.outcome !== "injected") {
                  this.options.onUserEscalation(
                    `任务 ${action.taskId} 的审查任务未能注入（${injection.reasonCode}）：${injection.reason}`,
                  );
                }
              }
            } catch (reviewError) {
              this.options.onUserEscalation(
                `任务 ${action.taskId} 的独立任命失败（不改变完成状态）：${(reviewError as Error).message}`,
              );
            }
          }
        }
        /**
         * ALIGN-03-01：审查任务收尾 ⇒ 交给装配方解析裁决。
         * 只报告结果，**不**自行判定通过（裁决必须来自报告）。
         */
        if (this.dagScheduler.getCurrentGraph().getNode(action.taskId)?.taskType === "review") {
          try {
            await this.options.onReviewTaskCompleted?.({
              missionId: this.options.missionId,
              taskId: action.taskId,
              resultLocation: outcome.outcome === "success" ? outcome.resultLocation : null,
              artifactPaths:
                outcome.outcome === "success" &&
                outcome.completionReceipt !== undefined &&
                outcome.completionReceipt !== null
                  ? [...outcome.completionReceipt.artifactPaths]
                  : [],
              outcome: outcome.outcome === "success" ? "success" : "failure",
            });
          } catch (reviewVerdictError) {
            this.options.onUserEscalation(
              `审查任务 ${action.taskId} 的裁决记录失败：${(reviewVerdictError as Error).message}`,
            );
          }
        }
        /** R34：在途归零 ⇒ 结束本组（只清标记，不推进 V）。 */
        await this.maybeFinishGoalTaskGroup(
          outcome.outcome === "success" ? "completed" : "interrupted",
        );
        return activationResult;
      } catch (error) {
        // 运行时/工具异常必须收敛为任务失败，不得变成未处理拒绝（T07D-R2-02）。
        this.inFlightTaskIds.delete(action.taskId);
        /**
         * ALIGN-04-03（2026-11-10）：**兜底本身也可能失败**。
         *
         * 实测（全量满载）：临时目录被清理后 `finishTask` → `persistChain` 抛 `ENOENT`，
         * 这个拒绝从兜底调用逃出 `workerPromise`（无人 await）⇒ 变成未处理拒绝，
         * 全量**测试全通过却 exit=1**。兜底失败只能记账，**不得**再抛出去。
         */
        await this.handleWorkerOutcome(action.taskId, {
          outcome: "failure",
          toolName: null,
          failureReason:
            error instanceof Error ? error.message : "运行时异常",
          stateSummary: "运行时异常终止",
          /** R85：保留结构化错误码（预算耗尽要按治理停止处理）。 */
          ...(error instanceof DomainError
            ? { failureCode: error.errorCode }
            : {}),
        }, agentInstanceId).catch((fallbackError: unknown) => {
          /** 只记账：观测端口自己也会吞错，这里不引入新的失败面。 */
          void this.reportMissionDiagnosticEvent({
            component: "worker-outcome-fallback",
            error: fallbackError,
            errorCode: null,
            fallbackErrorCode: "task-failure-containment-failed",
            stage: "dispatch",
          });
        });
        await this.maybeFinishGoalTaskGroup("interrupted").catch(() => undefined);
        return {
          status: "failed",
          reason: error instanceof Error ? error.message : "运行时异常",
        };
      }
    })();
    this.inFlightWorkerPromises.add(workerPromise);
    this.inFlightWorkers.add(worker);
    void workerPromise.finally(() => {
      this.inFlightWorkerPromises.delete(workerPromise);
      this.inFlightWorkers.delete(worker);
      this.wake();
    });
    return await workerPromise;
  }

  /**
   * 构造执行任务的 Worker（COMM-01-02，2026-10-27）。
   *
   * **为什么抽成一个可覆写方法**：此前这里是内联的 `new WorkerAgent({...})`，
   * `workerFactories` **不提供** worker 注入口，且全仓没有构造 `MissionOrchestrator`
   * 的测试 ⇒ "编排器发布任务时**确实把发布者信箱登记到任务上**"这件事
   * **无法被端到端断言**（只能靠类型检查 + 纯函数测试）。抽成方法后，
   * 集成测试可覆写它以**捕获真实编排路径产出的 Worker 配置**并逐项断言。
   *
   * **发布者登记放在本方法内部**（而不是调用点）：这样"本编排器即发布者"
   * 这条不变量**无法被绕过** —— 任何经本方法构造的 Worker 都带着发布者信箱；
   * 若放在调用点，覆写本方法或新增调用点都会悄悄丢掉它
   * （实测：放在调用点时，直接调用本方法产出的任务**没有**发布者字段）。
   *
   * 覆写者必须返回一个可 `run()` 的 Worker（见 `WorkerAgentOptions`）。
   */
  /**
   * G5（2026-11-08 第 233 轮）：**早停观测**（任务级）。
   *
   * 只记录事实（工具循环在"以 error 收尾、已产出文本、无合法完成事件"时上报）；
   * **本增量不续跑**——是否续跑由 `handleWorkerOutcome` 的失败分支按计数决定（下一增量）。
   */
  private readonly earlyStopObservationsByTask = new Map<
    string,
    { producedTextLength: number; iterationCount: number; outcomeDetail: string }
  >();

  /** G5（第 233 轮）：每任务的**已续跑次数**（下一增量写入；上限 2，防止无限重试）。 */
  private readonly resumeAttemptsByTask = new Map<string, number>();
  /** 非早停取消（cancelled）触发的自动重排次数（同样按任务有界）。 */
  private readonly cancelledRequeueAttemptsByTask = new Map<string, number>();
  /** mission 内自上次任务成功以来连续发生的无进展重排次数（跨 taskId 累计，成功即清零）。 */
  private consecutiveMissionNoProgressResumes = 0;
  /**
   * 早停续跑时给下一轮 Worker 的任务级纠偏指令（由上一轮早停观测生成，下轮终结后清除），
   * 避免 releaseTaskBackToPending 后把原任务原样重放。
   */
  private readonly resumeCorrectionDirectivesByTask = new Map<string, string>();
  /** R115：完成控制协议缺失的重试次数（每任务，上限 1）。 */
  private readonly completionProtocolRetriesByTask = new Map<string, number>();

  protected buildWorkerAgent(options: WorkerAgentOptions): WorkerAgent {
    const identity = options.agentIdentityProfile;
    const isDelegatingLayer =
      identity !== undefined && identity.hierarchyLevel <= 2 && this.options.delegationPort !== undefined;
    /**
     * 2026-12-15（P2）：三级可在任务量/难度超出单链时创建四级并行加速。
     * 三级**保留上级授予的工具面**（不切只读），只额外获得委托三件套；
     * 四级及以下不再下发（委派链最深四级）。
     */
    const canSpawnQuaternary =
      identity !== undefined && identity.hierarchyLevel === 3 && this.options.delegationPort !== undefined;
    const readonlyNames = new Set(this.options.readonlyToolNames ?? []);
    const grantedNames =
      identity?.allowedToolNames !== undefined
        ? new Set(identity.allowedToolNames)
        : this.options.delegatedToolNames !== undefined
          ? new Set(this.options.delegatedToolNames)
          : null;
    /** V18 P1：proposeEnvironment 只对 L2 开放（L3 执行层不开放环境提案权）。 */
    const canProposeEnvironment =
      isDelegatingLayer && identity !== undefined && identity.hierarchyLevel === 2;
    const filteredDescriptors = isDelegatingLayer
      ? (() => {
          const base = (options.availableToolDescriptors ?? []).filter(
            (descriptor) =>
              readonlyNames.has(descriptor.name) ||
              (canProposeEnvironment && descriptor.name === "proposeEnvironment"),
          );
          if (
            canProposeEnvironment &&
            !base.some((descriptor) => descriptor.name === "proposeEnvironment")
          ) {
            return [...base, PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR];
          }
          return base;
        })()
      : filterToolDescriptorsByAllowedNames(
          options.availableToolDescriptors ?? [],
          grantedNames === null ? null : [...grantedNames],
        ).filter((descriptor) => descriptor.name !== "proposeEnvironment");
    const delegationDescriptor =
      isDelegatingLayer || canSpawnQuaternary
        ? {
            // 工具名只用 a-zA-Z0-9_-（下划线而非点号）：OpenAI/Anthropic 函数名校验拒绝点号。
            name: "agent_delegate",
            summary:
              "把子任务派给已存在的直属下一级 Agent（targetAgentInstanceIdentifier 必填，且必须指向已存在的直属下一级持久个体；尚无下级时请先用 agent_spawn 创建）。",
            category: "restricted" as const,
            mutationKind: "none" as const,
            backupPolicy: "not-required" as const,
            authorizationPolicy: "standard" as const,
            supportedTaskTypes: ["delegation"],
            isIdempotent: false,
            inputSchema: {
              type: "object",
              properties: {
                tasks: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      description: { type: "string" },
                      targetAgentInstanceIdentifier: {
                        type: "string",
                        description: "目标下级 Agent 实例标识（agent_delegate 必填且须已存在的直属下一级；agent_spawn 省略则新建持久下级，填入则复用该直属下级）。",
                      },
                      allowedToolNames: { type: "array", items: { type: "string" } },
                      thinkingIntensity: {
                        type: "string",
                        enum: [...DELEGATED_THINKING_INTENSITIES],
                      },
                      assignedFileList: {
                        type: "array",
                        items: { type: "string" },
                        description: "子任务分配文件/目录清单（前缀覆盖子目录）；未给 readableFileList 时兼容视为可读范围。",
                      },
                      readableFileList: {
                        type: "array",
                        items: { type: "string" },
                        description: "子任务允许读取的项目相对文件/目录清单（L3+ 读门禁依据，前缀覆盖子目录）；prompt 的可读范围由本字段自动生成。",
                      },
                      executionPath: {
                        type: "string",
                        description: "子任务允许写入的项目相对目录（可选）。",
                      },
                      dependsOn: {
                        type: "array",
                        items: { type: "string" },
                        description: "可选依赖声明（如验收类任务依赖的产出任务标识/组标识）；验收类任务应显式声明避免与产出并发。",
                      },
                    },
                    required: ["description"],
                  },
                },
              },
              required: ["tasks"],
            },
          }
        : null;
    const delegationDescriptors =
      delegationDescriptor === null
        ? []
        : [
            delegationDescriptor,
            {
              ...delegationDescriptor,
              name: "agent_spawn",
              summary:
                "创建持久下级并派发任务（或复用已存在的直属下一级）：不传 targetAgentInstanceIdentifier 时新建持久下级（parent=自己，可给 displayName）并派发；传已存在的直属下一级 target 时复用该下级并派发。新建下级模型缺省继承上级模型，可给 modelIdentifier 显式指定（受该层级可用模型列表约束）。",
              inputSchema: {
                ...delegationDescriptor.inputSchema,
                properties: {
                  ...delegationDescriptor.inputSchema.properties,
                  tasks: {
                    ...delegationDescriptor.inputSchema.properties.tasks,
                    items: {
                      ...delegationDescriptor.inputSchema.properties.tasks.items,
                      properties: {
                        ...delegationDescriptor.inputSchema.properties.tasks.items.properties,
                        displayName: {
                          type: "string",
                          description: "新建持久下级时的显示名称（可选；省略时从 description 生成；仅新建时生效）。",
                        },
                        modelIdentifier: {
                          type: "string",
                          minLength: 1,
                          description: "新建持久下级时显式指定的模型标识（可选，非空字符串；缺省继承上级模型，受该层级可用模型列表约束；仅新建时生效）。",
                        },
                      },
                    },
                  },
                },
              },
            },
            {
              ...delegationDescriptor,
              name: "agent_manage",
              summary: "取消已派发的子任务；只接受 action=cancel 与 missionIdentifiers。",
              inputSchema: {
                type: "object",
                properties: {
                  action: { type: "string", enum: ["cancel"] },
                  missionIdentifiers: { type: "array", items: { type: "string" } },
                },
                required: ["action", "missionIdentifiers"],
              },
            },
          ];
    const delegationPort = this.options.delegationPort;
    const wrappedToolPort =
      delegationDescriptor !== null && delegationPort !== undefined
        ? {
            execute: async (
              toolName: string,
              argumentsJson: string,
              callId: string,
              cancellationSignal: AbortSignal,
            ) => {
              if (
                toolName !== "agent_delegate" &&
                toolName !== "agent_spawn" &&
                toolName !== "agent_manage"
              ) {
                return await options.toolPort.execute(
                  toolName,
                  argumentsJson,
                  callId,
                  cancellationSignal,
                );
              }
              if (toolName === "agent_manage") {
                try {
                  const parsedManage = parseDelegationManageRequest(argumentsJson);
                  if (parsedManage === null) {
                    return {
                      kind: "error" as const,
                      callId,
                      errorCode: "manage-invalid",
                      errorMessage: "agent_manage 只接受 action=cancel 与非空 missionIdentifiers。",
                      isIdempotencyConfirmed: true,
                    };
                  }
                  const result = await delegationPort.manage?.({
                    missionIdentifiers: parsedManage.missionIdentifiers,
                    action: "cancel",
                  });
                  return {
                    kind: "success" as const,
                    callId,
                    outputText: JSON.stringify({ cancelled: result?.cancelled ?? [] }),
                    isSideEffectFree: false,
                  };
                } catch (error) {
                  return {
                    kind: "error" as const,
                    callId,
                    errorCode: "manage-failed",
                    errorMessage: error instanceof Error ? error.message : String(error),
                    isIdempotencyConfirmed: false,
                  };
                }
              }
              try {
                const parsed = JSON.parse(argumentsJson) as {
                  tasks?: Array<{
                    description?: unknown;
                    targetAgentInstanceIdentifier?: unknown;
                    allowedToolNames?: unknown;
                    thinkingIntensity?: unknown;
                    assignedFileList?: unknown;
                    dependsOn?: unknown;
                    readableFileList?: unknown;
                    executionPath?: unknown;
                    displayName?: unknown;
                    modelIdentifier?: unknown;
                  }>;
                };
                const rawTasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
                if (
                  toolName === "agent_spawn" &&
                  rawTasks.some(
                    (task) =>
                      task !== null &&
                      typeof task === "object" &&
                      task.modelIdentifier !== undefined &&
                      (typeof task.modelIdentifier !== "string" ||
                        task.modelIdentifier.trim() === ""),
                  )
                ) {
                  return {
                    kind: "error" as const,
                    callId,
                    errorCode: "delegate-model-identifier-invalid",
                    errorMessage:
                      "agent_spawn 的 modelIdentifier 必须是非空字符串（trim 后非空）；缺省继承上级模型时请省略该字段。",
                    isIdempotencyConfirmed: true,
                  };
                }
                const tasks = rawTasks
                  .filter(
                    (task): task is {
                      description: string;
                      targetAgentInstanceIdentifier?: string;
                      allowedToolNames?: ReadonlyArray<string>;
                      thinkingIntensity?: unknown;
                      assignedFileList?: unknown;
                      dependsOn?: unknown;
                      readableFileList?: unknown;
                      executionPath?: unknown;
                      displayName?: unknown;
                      modelIdentifier?: unknown;
                    } =>
                      typeof task.description === "string" && task.description.trim() !== "",
                  )
                  .map((task) => {
                    const thinkingIntensity = parseDelegatedThinkingIntensity(
                      task.thinkingIntensity,
                    );
                    const assignedFileList = Array.isArray(task.assignedFileList)
                      ? task.assignedFileList.filter(
                          (entry): entry is string =>
                            typeof entry === "string" && entry.trim() !== "",
                        )
                      : [];
                    return {
                      description: task.description,
                      ...(typeof task.targetAgentInstanceIdentifier === "string" &&
                      task.targetAgentInstanceIdentifier.trim() !== ""
                        ? { targetAgentInstanceIdentifier: task.targetAgentInstanceIdentifier.trim() }
                        : {}),
                      ...(Array.isArray(task.allowedToolNames)
                        ? {
                            allowedToolNames: task.allowedToolNames.filter(
                              (name): name is string => typeof name === "string",
                            ),
                          }
                        : {}),
                      ...(thinkingIntensity === undefined ? {} : { thinkingIntensity }),
                      ...(assignedFileList.length === 0 ? {} : { assignedFileList }),
                      ...(Array.isArray(task.dependsOn)
                        ? {
                            dependsOn: task.dependsOn
                              .filter((d): d is string => typeof d === "string" && d.trim() !== "")
                              .map((d) => d.trim()),
                          }
                        : {}),
                      ...(Array.isArray(task.readableFileList)
                        ? {
                            readableFileList: task.readableFileList
                              .filter(
                                (entry): entry is string =>
                                  typeof entry === "string" && entry.trim() !== "",
                              )
                              .map((entry) => entry.trim()),
                          }
                        : {}),
                      ...(typeof task.executionPath === "string" &&
                      task.executionPath.trim() !== ""
                        ? { executionPath: task.executionPath.trim() }
                        : {}),
                      ...(typeof task.displayName === "string" && task.displayName.trim() !== ""
                        ? { displayName: task.displayName.trim() }
                        : {}),
                      ...(toolName === "agent_spawn" &&
                      typeof task.modelIdentifier === "string" &&
                      task.modelIdentifier.trim() !== ""
                        ? { modelIdentifier: task.modelIdentifier.trim() }
                        : {}),
                    };
                  });
                if (tasks.length === 0) {
                  return {
                    kind: "error" as const,
                    callId,
                    errorCode: "delegate-tasks-empty",
                    errorMessage: "delegate 至少需要一个非空 description。",
                    isIdempotencyConfirmed: true,
                  };
                }
                if (delegationPort.getActiveChildFanout !== undefined) {
                  const fanoutSnapshot = await delegationPort.getActiveChildFanout();
                  const limit = fanoutSnapshot.limit ?? MAX_ACTIVE_CHILD_AGENTS_PER_AGENT;
                  const activeCount = fanoutSnapshot.activeChildAgentIds.length;
                  const projectedTargetIds = new Set(fanoutSnapshot.activeChildAgentIds);
                  let newSpawnCount = 0;
                  for (const task of tasks) {
                    if (
                      toolName === "agent_spawn" &&
                      (task.targetAgentInstanceIdentifier === undefined ||
                        task.targetAgentInstanceIdentifier.trim() === "")
                    ) {
                      newSpawnCount += 1;
                    } else if (
                      task.targetAgentInstanceIdentifier !== undefined &&
                      task.targetAgentInstanceIdentifier.trim() !== ""
                    ) {
                      projectedTargetIds.add(task.targetAgentInstanceIdentifier.trim());
                    }
                  }
                  const projectedCount = projectedTargetIds.size + newSpawnCount;
                  if (projectedCount > limit) {
                    return {
                      kind: "error" as const,
                      callId,
                      errorCode: "delegation-fanout-limit",
                      errorMessage:
                        `委派扇出超出上限：当前活跃子级数 ${String(activeCount)}，上限 ${String(limit)}，` +
                        `本批次派完后预计活跃子级数达 ${String(projectedCount)}，已整批拒绝派发（未创建任何子任务）；` +
                        "请等待部分子任务收口或用 agent_manage 取消部分子任务后减小批次重试。",
                      isIdempotencyConfirmed: true,
                    };
                  }
                }
                const overlapSpawnHints: string[] = [];
                const seenOverlapChildIds = new Set<string>();
                if (
                  toolName === "agent_spawn" &&
                  delegationPort.getActiveChildDelegationTargets !== undefined
                ) {
                  const existingTargets = await delegationPort.getActiveChildDelegationTargets();
                  const normalizeEntry = (s: string): string =>
                    s.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
                  const overlaps = (a: string, b: string): boolean =>
                    a !== "" && b !== "" && (a === b || a.startsWith(b + "/") || b.startsWith(a + "/"));
                  for (const task of tasks) {
                    // 仅新建 spawn（不带 target 复用）需要重叠提示；复用已有 target 本身就是复用行为。
                    if (task.targetAgentInstanceIdentifier !== undefined && task.targetAgentInstanceIdentifier.trim() !== "") continue;
                    const taskScope = [
                      ...(task.assignedFileList ?? []),
                      ...(task.executionPath !== undefined && task.executionPath.trim() !== "" ? [task.executionPath] : []),
                    ].map(normalizeEntry).filter((s) => s !== "");
                    if (taskScope.length === 0) continue;
                    const hitChild = existingTargets.find((existing) => {
                      const existingScope = [
                        ...(existing.assignedFileList ?? []),
                        ...(existing.executionPath !== undefined ? [existing.executionPath] : []),
                      ].map(normalizeEntry).filter((s) => s !== "");
                      return taskScope.some((ts) => existingScope.some((es) => overlaps(ts, es)));
                    });
                    if (hitChild !== undefined && !seenOverlapChildIds.has(hitChild.agentInstanceIdentifier)) {
                      seenOverlapChildIds.add(hitChild.agentInstanceIdentifier);
                      overlapSpawnHints.push(
                        `检测到与既有下级 ${hitChild.agentInstanceIdentifier}（同目标）重叠，建议优先 agent_delegate 复用或 closeCentralTask adjust 调整，而非新建`,
                      );
                    }
                  }
                }
                const result = await delegationPort.delegate({
                  spawn: toolName === "agent_spawn",
                  tasks,
                });
                return {
                  kind: "success" as const,
                  callId,
                  outputText: JSON.stringify({
                    missionIdentifiers: result.missionIdentifiers,
                    ...(result.targetAgentInstanceIdentifiers === undefined
                      ? {}
                      : { targetAgentInstanceIdentifiers: result.targetAgentInstanceIdentifiers }),
                    ...(result.createdAgentInstanceIdentifiers === undefined
                      ? {}
                      : { createdAgentInstanceIdentifiers: result.createdAgentInstanceIdentifiers }),
                    ...((result.delegationHints?.length ?? 0) === 0 && overlapSpawnHints.length === 0
                      ? {}
                      : { delegationHints: [...(result.delegationHints ?? []), ...overlapSpawnHints] }),
                  }),
                  isSideEffectFree: false,
                };
              } catch (error) {
                return {
                  kind: "error" as const,
                  callId,
                  errorCode: "delegate-failed",
                  errorMessage: error instanceof Error ? error.message : String(error),
                  isIdempotencyConfirmed: false,
                };
              }
            },
          }
        : options.toolPort;
    return new WorkerAgent({
      ...options,
      /** TOOL-INDEX-01 二期：索引式工具面透传（缺省 ⇒ worker 全量声明）。 */
      ...(this.options.indexedToolSurface == null
        ? {}
        : { indexedToolSurface: this.options.indexedToolSurface }),
      /**
       * 2026-12-14（P1 修正）：过滤后的工具面**必须生效**。
       * 此前 availableToolDescriptors 只在有委托工具时才覆盖，三级 Worker 的
       * 白名单（身份档案 / mission 级兜底授权）被整体丢弃 ⇒ 静默全量。
       */
      availableToolDescriptors: (() => {
        /** SENSE-01：感知四件套对 L2/L3（及无身份档案的普通执行 worker）暴露；L4 不暴露。 */
        const existingNames = new Set([
          ...filteredDescriptors.map((descriptor) => descriptor.name),
          ...delegationDescriptors.map((descriptor) => descriptor.name),
        ]);
        const senseDescriptorsToAdd =
          identity === undefined || identity.hierarchyLevel <= 3
            ? SENSE_TOOL_DESCRIPTORS.filter(
                (descriptor) => !existingNames.has(descriptor.name),
              )
            : [];
        return [
          ...filteredDescriptors,
          ...delegationDescriptors,
          ...senseDescriptorsToAdd,
        ];
      })(),
      ...(delegationDescriptor === null ? {} : { toolPort: wrappedToolPort }),
      /**
       * G5（第 233 轮）：早停**只记录、不续跑**（本增量行为中性）。
       * 上游若自带回调则一并转发。
       */
      /**
       * G4（第 282 轮）：提供登记表 + 注入器 ⇒ 构造注入；**任一工具缺登记 ⇒ 整体不注入**（fail-closed）。
       * 未提供 ⇒ 返回空对象（提示词逐字不变）。
       */
      ...(() => {
        const registry = this.options.workerFactories.toolDocumentationRegistry;
        const injector = this.options.workerFactories.toolDocumentationInjector;
        if (registry === undefined || injector === undefined) return {};
        try {
          const assignedTools = (options.availableToolDescriptors ?? []).map((descriptor) =>
            buildToolPublicDocumentation({
              descriptor,
              registryEntry: registry[descriptor.name],
            }),
          );
          if (assignedTools.length === 0) return {};
          return {
            toolDocumentationInjection: {
              injector,
              documentation: buildFullDocumentation({
                toolGroupIdentifier: "assigned-tools",
                toolGroupRevision: 1,
                assignedTools,
              }),
            },
          };
        } catch {
          return {};
        }
      })(),
      /** G4（第 290 轮，§31.5）：**只透传原料**；说明由 WorkerAgent 用自身描述符构造。 */
      ...(this.options.workerFactories.toolDocumentationRegistry === undefined
        ? {}
        : { toolDocumentationRegistry: this.options.workerFactories.toolDocumentationRegistry }),
      ...(this.options.workerFactories.toolDocumentationInjector === undefined
        ? {}
        : { toolDocumentationInjector: this.options.workerFactories.toolDocumentationInjector }),
      /** HISTORY-01-02（第 42 轮）：运行历史存储透传给 worker。 */
      ...(this.options.workerFactories.runHistoryStore === undefined
        ? {}
        : { runHistoryStore: this.options.workerFactories.runHistoryStore }),
      onEarlyStopDetected: (observation) => {
        this.earlyStopObservationsByTask.set(options.task.id, observation);
        options.onEarlyStopDetected?.(observation);
      },
      ...(this.resumeCorrectionDirectivesByTask.has(options.task.id)
        ? {
            resumeCorrectionDirective:
              this.resumeCorrectionDirectivesByTask.get(options.task.id) as string,
          }
        : {}),
      task: {
        ...options.task,
        publishedByRecipientId: resolvePublisherRecipientIdForTask({
          task: options.task,
          publisherRecipientId: `scheduler:${options.missionId}`,
        }),
      },
    });
  }

  /**
   * 工具连续失败计数器（T05，默认阈值 3，任意一次成功后清零）。
   *
   * 键必须是**具体 Agent 实例 + 任务**，不能只用 `taskId`（2026-10-02 真实实测缺陷）：
   * 两个并行 mission 各自都有一条 `T-001`，若共用同一计数器，A 的失败会累加到 B 头上、
   * 反之亦然，导致"并发第二条任务 readFile 连续失败达到阈值"的误判（u2-flash 实测稳定复现）。
   */
  private getFailureCounter(agentInstanceId: string, taskId: string): ToolFailureCounter {
    const counterKey = agentInstanceId + "|" + taskId;
    let counter = this.failureCounters.get(counterKey);
    if (counter === undefined) {
      counter = new ToolFailureCounter(this.options.failureThreshold);
      this.failureCounters.set(counterKey, counter);
    }
    return counter;
  }

  /**
   * T05A 上下文选择器：重新调用任务时，按属主（Agent）分别选择结果类条目，
   * 为每个属主生成一个 provenance 正确的附件（审计 S6：不再合并后虚构 owner/revision）。
   * 仅在 attachArchiveContextOnRetry 显式开启时调用；默认不附加。
   */
  private async selectArchiveAttachmentsForTask(
    taskId: string,
    store: AgentWorkArchiveStore,
  ): Promise<AgentWorkArchiveAttachment[]> {
    const agentIds = await store.listAgentIdsWithArchive(this.options.missionId);
    const attachments: AgentWorkArchiveAttachment[] = [];
    for (const agentInstanceId of agentIds) {
      const archive = await store.readArchive(this.options.missionId, agentInstanceId);
      if (archive === null) {
        continue;
      }
      const selectedEntries = archive.entries.filter(
        (entry) =>
          entry.taskId === taskId &&
          (entry.entryType === "result" ||
            entry.entryType === "failure" ||
            entry.entryType === "decision" ||
            entry.entryType === "progress"),
      );
      if (selectedEntries.length === 0) {
        continue;
      }
      const canonical = JSON.stringify(selectedEntries);
      attachments.push({
        archiveOwnerAgentInstanceId: archive.agentInstanceId,
        archiveRevision: archive.revision,
        selectedArchiveEntries: selectedEntries,
        selectionReason: "任务重新调用：上级显式开启的选择性上下文附加",
        contentHash: `sha256:${createHash("sha256").update(canonical).digest("hex")}`,
      });
    }
    return attachments;
  }

  private workerInstanceCounter = 0;

  private nextWorkerInstanceId(taskId: string): string {
    this.workerInstanceCounter += 1;
    return `worker:${this.options.missionId}:${taskId}:${this.workerInstanceCounter}`;
  }

  private async handleWorkerOutcome(
    taskId: string,
    outcome: WorkerOutcome,
    /**
     * GUI-02-01 片①：该任务的**权威个体身份**（与 `new WorkerAgent({ agentInstanceId })`
     * 同源，在同一作用域内取得）—— 权限询问的身份传递依赖它。
     */
    ownerAgentInstanceId: string,
  ): Promise<WorkerActivationResult> {
    /**
     * LESSON-01-03 审查节点（2026-10-20）：把**真实结局**交给审查端口决定是否推广。
     * 建议性：端口抛错不改变任务状态（审查不能成为收口单点故障）。
     */
    if (this.options.lessonReviewPort !== undefined) {
      try {
        await this.options.lessonReviewPort({
          missionId: this.options.missionId,
          taskIdentifier: taskId,
          outcome: outcome.outcome === "success" ? "success" : outcome.outcome === "ambiguous" || outcome.outcome === "blocked" ? "ambiguous" : "failure",
        });
      } catch {
        // 建议性投递失败：不影响任务收口
      }
    }

    /**
     * G5（2026-11-08 第 234–236 轮）：**早停 ⇒ 有界续跑**（`AGENTS.md`：
     * 「输出提前结束、缺失完成事件…由本地看门狗从检查点有界续跑，禁止无限重试或重复副作用」）。
     *
     * 判定**放在 switch 之前**：截断输出既可能以 `failure` 收尾、也可能以 `ambiguous`（"信息不足"）收尾，
     * 两者都属"缺失完成事件"，都必须能续跑（实测：只覆盖 failure 时任务仍是 blocked）。
     * 条件：开关开 + 工具循环**明确上报早停** + 续跑次数 **< 2**。
     */
    if (outcome.outcome === "success") {
      this.consecutiveMissionNoProgressResumes = 0;
    }
    if (
      this.options.isCheckpointResumeEnabled === true &&
      (outcome.outcome === "failure" || outcome.outcome === "ambiguous") &&
      !isNonResumablePolicyOrFilterOutcome(outcome) &&
      (this.earlyStopObservationsByTask.get(taskId) ?? null) !== null &&
      (this.resumeAttemptsByTask.get(taskId) ?? 0) < CHECKPOINT_RESUME_ATTEMPT_LIMIT &&
      this.consecutiveMissionNoProgressResumes < CHECKPOINT_RESUME_ATTEMPT_LIMIT
    ) {
      const nextResumeAttempt = (this.resumeAttemptsByTask.get(taskId) ?? 0) + 1;
      this.resumeAttemptsByTask.set(taskId, nextResumeAttempt);
      this.consecutiveMissionNoProgressResumes += 1;
      /** R61：早停续跑同样是"返工"（同一任务被再次执行）。 */
      this.reworkedTaskIdentifiers.add(taskId);
      const observation = this.earlyStopObservationsByTask.get(taskId) ?? null;
      const directive = buildEarlyStopResumeDirective(observation);
      this.resumeCorrectionDirectivesByTask.set(taskId, directive);
      this.earlyStopObservationsByTask.delete(taskId);
      await this.dagScheduler.releaseTaskBackToPending(taskId).catch(() => null);
      if (observation !== null && observation.outcomeDetail.includes("输出被长度截断")) {
        const historyStore = this.options.workerFactories.runHistoryStore ?? null;
        if (historyStore !== null) {
          const nowIso = new Date().toISOString();
          await historyStore
            .appendEvent({
              missionIdentifier: this.options.missionId,
              event: {
                eventIdentifier:
                  "length-continuation:" +
                  this.options.missionId +
                  ":" +
                  taskId +
                  ":" +
                  String(nextResumeAttempt) +
                  ":" +
                  nowIso,
                kind: "model-note",
                recordedAtIso: nowIso,
                payloadJson: JSON.stringify({
                  text:
                    `[长度续跑] 第 ${String(nextResumeAttempt)} 次续跑，` +
                    `截断时已产出 ${String(observation.producedTextLength)} 字符`,
                }),
              },
            })
            .catch(() => undefined);
        }
      }
      const diagnosisText =
        observation === null
          ? "输出提前结束"
          : observation.outcomeDetail.slice(0, 120);
      this.options.onUserEscalation(
        `任务 ${taskId} ${diagnosisText}，正在纠偏续跑（第 ${nextResumeAttempt}/2 次）`,
      );
      this.wake();
      return { status: "requeue" };
    }
    // 非早停续跑结局（成功或最终失败/阻塞）清除一次性纠偏指令，避免污染后续无关重派。
    this.resumeCorrectionDirectivesByTask.delete(taskId);
    if (
      (outcome.outcome === "failure" || outcome.outcome === "ambiguous") &&
      this.options.isCheckpointResumeEnabled === true
    ) {
      const exhaustedObservation = this.earlyStopObservationsByTask.get(taskId) ?? null;
      if (
        exhaustedObservation !== null &&
        exhaustedObservation.outcomeDetail.includes("输出被长度截断") &&
        (this.resumeAttemptsByTask.get(taskId) ?? 0) >= CHECKPOINT_RESUME_ATTEMPT_LIMIT
      ) {
        const historyStore = this.options.workerFactories.runHistoryStore ?? null;
        if (historyStore !== null) {
          const nowIso = new Date().toISOString();
          await historyStore
            .appendEvent({
              missionIdentifier: this.options.missionId,
              event: {
                eventIdentifier:
                  "length-continuation-exhausted:" + this.options.missionId + ":" + taskId,
                kind: "model-note",
                recordedAtIso: nowIso,
                payloadJson: JSON.stringify({
                  text: `[长度续跑] 已达续跑上限（2 次），本次仍截断时已产出 ${String(exhaustedObservation.producedTextLength)} 字符，任务转入失败收口`,
                }),
              },
            })
            .catch(() => undefined);
        }
      }
    }
    const cancelledRequeueCountForTask =
      this.cancelledRequeueAttemptsByTask.get(taskId) ?? 0;
    const observationForExhaustion = this.earlyStopObservationsByTask.get(taskId) ?? null;
    const resumeCountForExhaustion = this.resumeAttemptsByTask.get(taskId) ?? 0;
    const isNonProgressOutcome =
      outcome.outcome === "failure" ||
      outcome.outcome === "ambiguous" ||
      outcome.outcome === "cancelled";
    const isPerTaskEarlyStopExhausted =
      this.options.isCheckpointResumeEnabled === true &&
      (outcome.outcome === "failure" || outcome.outcome === "ambiguous") &&
      observationForExhaustion !== null &&
      resumeCountForExhaustion >= CHECKPOINT_RESUME_ATTEMPT_LIMIT;
    const isMissionNoProgressStreakExhausted =
      isNonProgressOutcome &&
      !isNonResumablePolicyOrFilterOutcome(outcome) &&
      this.consecutiveMissionNoProgressResumes >= CHECKPOINT_RESUME_ATTEMPT_LIMIT;
    const isCancelledRequeueExhausted =
      outcome.outcome === "cancelled" &&
      cancelledRequeueCountForTask >= CHECKPOINT_RESUME_ATTEMPT_LIMIT;
    if (
      isPerTaskEarlyStopExhausted ||
      isMissionNoProgressStreakExhausted ||
      isCancelledRequeueExhausted
    ) {
      const diagnosticText = await this.terminateMissionForNoProgressResumeLimit(
        taskId,
        outcome,
      );
      return {
        status: outcome.outcome === "failure" ? "failed" : "blocked",
        reason: diagnosticText,
      };
    }
    /** V19-P1-5：限流失败在唯一收口点统一追加引导文案并前置稳定标记（保持原 blocked/失败状态语义、不重试）。 */
    if (outcome.outcome === "failure") {
      const rateLimitedReason = formatProviderRateLimitedUserReason({
        failureReason: outcome.failureReason,
        failureCode: outcome.failureCode ?? null,
      });
      if (rateLimitedReason !== outcome.failureReason) {
        outcome = { ...outcome, failureReason: rateLimitedReason };
      }
    }
    switch (outcome.outcome) {
      case "success": {
        /**
         * 计划 R7（2026-10-29）：**收据落盘**。
         *
         * worker 在成功分支用真实本地状态构造收据（工具调用数/落盘产物/完成事件校验）；
         * 这里只负责保存 —— 不修改内容、不补默认收据。
         * 落盘失败**不改变完成判定**，但如实升级（否则"收据丢了"会被静默吞掉）。
         */
        const successReceipt = outcome.completionReceipt ?? null;
        if (successReceipt !== null) {
          const receiptStore = this.options.completionReceiptStore ?? null;
          if (receiptStore !== null) {
            try {
              await receiptStore.save(successReceipt);
            } catch (error) {
              this.options.onUserEscalation(
                `任务 ${taskId} 的完成收据落盘失败：${(error as Error).message}`,
              );
            }
          }
        }
        /**
         * ALIGN-03-03：**完成收据门禁**（默认关闭）。没有可核对收据时，
         * `success` 只是"Worker 认为成功"，不足以判 done —— 置 blocked 并如实升级，
         * 绝不补一个默认收据。
         */
        if (this.options.isCompletionReceiptRequired === true) {
          /**
           * P1-2 要求 1（2026-11-17）：Worker 收口与协调入口**共用同一个**权威完成校验。
           * 之前这里直接调 `evaluateCompletionReceipt`，与协调门禁是两套宽严不同的逻辑。
           */
          const graphTask = this.dagScheduler.getCurrentGraph().getNode(taskId) ?? null;
          const completionDecision = evaluateAuthoritativeCompletion({
            entryKind: "worker",
            outcome: "done",
            sourceAgentInstanceIdentifier: ownerAgentInstanceId,
            messageMissionIdentifier: null,
            messageProjectIdentifier: null,
            task:
              graphTask === null
                ? null
                : {
                    id: graphTask.id,
                    status: graphTask.status,
                    assignedAgentId: graphTask.assignedAgentId ?? null,
                    taskType: graphTask.taskType,
                  },
            missionProjectIdentifier: null,
            completionReceipt: outcome.completionReceipt ?? null,
            requiresCompletionControlEvent:
              this.options.requireCompletionControlEvent === true,
            isCompletionReceiptRequired: true,
            /** 执行完成 ≠ 验收结论；验收由独立审查决定。 */
            reviewState: "none",
          });
          if (!completionDecision.isAccepted) {
            await this.dagScheduler.blockTaskForHumanDecision(taskId).catch(() => null);
            this.options.onUserEscalation(
              `任务 ${taskId} 的完成校验未通过，未判 done: ${completionDecision.reason}`,
            );
            return { status: "blocked", reason: completionDecision.reason };
          }
        }
        // T05B：写入型任务先提交并审查，审查通过才标记 done
        const gitIntegration = this.options.gitIntegration;
        const allocation = this.gitAllocations.get(taskId) ?? null;
        try {
          if (
            gitIntegration !== null &&
            gitIntegration !== undefined &&
            allocation !== null
          ) {
            const review = await this.submitGitContribution(
              taskId,
              gitIntegration,
              allocation,
              outcome.summary,
            );
            if (!review.isAccepted) {
              await this.dagScheduler.blockTaskForHumanDecision(taskId);
              this.options.onUserEscalation(
                `任务 ${taskId} 的 Git 贡献被审查拒绝（未合并）: ${review.rejectionReasons.join("；")}`,
              );
              return {
                status: "blocked",
                reason: review.rejectionReasons.join("；"),
              };
            }
          }
          await this.dagScheduler.finishTask(taskId, "done", outcome.resultLocation);
          // 跨运行必需操作契约已满足：清除记录，避免后续运行被旧契约挡住。
          this.pendingMutatingToolNamesByTask.delete(taskId);
        } catch (error) {
          // Git 提交/审查异常：任务保持未完成并升级，不允许 unhandled rejection
          await this.dagScheduler.blockTaskForHumanDecision(taskId).catch(() => null);
          this.options.onUserEscalation(
            `任务 ${taskId} 的 Git 提交/审查失败（未合并）: ${(error as Error).message}`,
          );
          return { status: "blocked", reason: (error as Error).message };
        }
        return { status: "done" };
      }
      case "failure": {
        /**
         * V18 P2：供应商内容过滤（provider-content-filtered）单列处理。
         * - 任务置 blocked（非 failed），不置 hasFailedTask，不进入协议重试或普通失败链；
         * - mission 明确落 blocked，原因标注「供应商内容过滤」与可操作提示，交由上级/用户改写后重试。
         */
        if (outcome.failureCode === "provider-content-filtered") {
          await this.dagScheduler.blockTaskForHumanDecision(taskId);
          const filterMessage =
            `任务 ${taskId} 供应商内容过滤中断（非任务本身失败，不计入任务失败阈值，不自动重试同一提示词）：` +
            outcome.failureReason;
          this.lastTerminalFailureReason = filterMessage;
          this.options.onUserEscalation(filterMessage);
          await this.finishMission("blocked");
          return { status: "blocked", reason: filterMessage };
        }
        /**
         * R115（2026-11-01）：**完成控制协议缺失 ⇒ 有界重试一次**。
         *
         * 模型偶尔不输出完成事件；直接判失败会让"确实做完了"的任务被误杀。
         * 只对该原因、只在要求完成事件时、每任务最多一次；重试走 reassign 语义（返工组）。
         */
        const protocolRetryDecision = shouldRetryCompletionProtocolFailure({
          failureReason: outcome.failureReason,
          attemptCount: this.completionProtocolRetriesByTask.get(taskId) ?? 0,
          isCompletionProtocolRequired: this.options.requireCompletionControlEvent === true,
          hasOtherRetry: (this.resumeAttemptsByTask.get(taskId) ?? 0) > 0,
        });
        if (protocolRetryDecision.shouldRetry) {
          this.completionProtocolRetriesByTask.set(
            taskId,
            (this.completionProtocolRetriesByTask.get(taskId) ?? 0) + 1,
          );
          this.reworkedTaskIdentifiers.add(taskId);
          await this.dagScheduler.releaseTaskBackToPending(taskId).catch(() => null);
          this.options.onUserEscalation(protocolRetryDecision.reason ?? "完成控制事件缺失，已重试");
          this.wake();
          return { status: "requeue" };
        }
        /**
         * R85（2026-10-31）：**治理停止**（预算耗尽）与普通任务失败分开。
         *
         * - 任务照常置 failed（事实）；
         * - mission 置 blocked（不是 cancelled/failed）；
         * - 目标暂停（端口负责落状态）+ 升级原因；
         * - 立即结束 mission，不再尝试"重试越过预算"。
         */
        if (outcome.failureCode === "tool-budget-exhausted") {
          this.hasFailedTask = true;
          await this.dagScheduler.finishTask(taskId, "failed", null);
          this.options.onUserEscalation(
            `目标工具调用预算已用尽，mission 停止：${outcome.failureReason}`,
          );
          try {
            await this.options.onGoalBudgetExhausted?.(
              this.options.missionId,
              outcome.failureReason,
            );
          } catch {
            // 目标暂停落盘失败不得阻塞停止
          }
          this.lastTerminalFailureReason = outcome.failureReason;
          await this.finishMission("blocked");
          return { status: "failed", reason: outcome.failureReason };
        }
        this.hasFailedTask = true;
        this.lastTerminalFailureReason = outcome.failureReason;
        await this.dagScheduler.finishTask(taskId, "failed", null);
        this.options.onUserEscalation(
          outcome.failureReason.startsWith(PROVIDER_RATE_LIMITED_TAG)
            ? outcome.failureReason
            : `任务 ${taskId} 失败：${outcome.failureReason}（状态：${outcome.stateSummary}）`,
        );
        // Provider/运行时级失败（鉴权、端点、超时等）无法原地重试：
        // 结束 mission 并置 blocked，释放租约，避免侧栏永远显示“运行中”。
        if (
          outcome.stateSummary === "运行时异常终止" ||
          outcome.failureReason.includes("Provider") ||
          outcome.failureReason.includes("provider")
        ) {
          await this.finishMission("blocked");
          return { status: "failed", reason: outcome.failureReason };
        }
        // 其他失败如实迁移 mission 状态（不结束 mission，保留重试/恢复能力）。
        try {
          this.options.onMissionGateBlocked?.(
            `任务 ${taskId} 失败：${outcome.failureReason}`,
          );
        } catch {
          // 状态迁移失败不得影响任务收口
        }
        /**
         * 已耗尽自动续跑/协议重试（上方 requeue 分支均已提前返回）：summary 被写成 blocked 却
         * 不会触发 finalizeMissionStatus，通知宿主核对父任务组是否已全终态（只读核对，不取消人工恢复）。
         */
        try {
          this.options.onMissionExecutionSettled?.();
        } catch {
          // 核对回调失败不影响任务收口
        }
        return { status: "failed", reason: outcome.failureReason };
      }
      case "ambiguous":
        await this.dagScheduler.blockTaskForHumanDecision(taskId);
        this.options.onUserEscalation(
          `任务 ${taskId} 信息不足：${outcome.unclearPoints.join("；")}（需要：${outcome.requestedInformation}）`,
        );
        return {
          status: "blocked",
          reason: outcome.unclearPoints.join("；"),
        };
      case "blocked":
        /**
         * V3-#4（2026-12-20）：Worker 如实声明阻塞且本地受阻证据成立 ⇒
         * 明确闭合为 blocked（**不进入**失败重试链/早停续跑——重试改变不了
         * 「写类工具全部被拒」的事实），交由人工/上级处理。
         */
        this.lastTerminalFailureReason = outcome.blockReason;
        await this.dagScheduler.blockTaskForHumanDecision(taskId);
        this.options.onUserEscalation(
          `任务 ${taskId} 阻塞待人工处理：${outcome.blockReason}`,
        );
        return { status: "blocked", reason: outcome.blockReason };
      case "permission-ask":
        /**
         * 记录"被打断的写类工具"（2026-10-02，T07D-R2-04 正向闭环修复）：
         * 用户批准后 `unblock` 会重跑该任务，但重跑对模型而言是一次全新任务，
         * 可能**根本不请求该工具**就直接宣称完成。把工具名留在调度侧，
         * 由完成门禁按**跨运行契约**要求它真正成功，否则不得结案。
         */
        if (outcome.toolName !== null && MUTATING_TOOL_NAMES_FOR_RETRY.has(outcome.toolName)) {
          const pending = this.pendingMutatingToolNamesByTask.get(taskId) ?? new Set<string>();
          pending.add(outcome.toolName);
          this.pendingMutatingToolNamesByTask.set(taskId, pending);
        }
        await this.dagScheduler.blockTaskForHumanDecision(taskId);
        const permissionAskMessage =
          `任务 ${taskId} 需要权限调用 ${outcome.toolName}（${outcome.explanation}），参数: ${outcome.argumentsJson}`;
        // 既有回调**照旧**（未提供新回调时行为逐字不变）。
        this.options.onUserEscalation(permissionAskMessage);
        /**
         * GUI-02-01 片①：权限询问**额外**上报发起方绝对身份，供调用方注册请求实体
         * （`PermissionAskRequestStore` 按 owner 分目录，必须有 owner）。
         * 可选回调：未提供时此处不产生任何行为差异。
         */
        this.options.onPermissionAskWithIdentity?.({
          ownerAgentInstanceId,
          taskId,
          message: permissionAskMessage,
          missionId: this.options.missionId,
        });
        return { status: "blocked", reason: permissionAskMessage };
      case "cancelled":
        this.cancelledRequeueAttemptsByTask.set(taskId, cancelledRequeueCountForTask + 1);
        this.consecutiveMissionNoProgressResumes += 1;
        this.reworkedTaskIdentifiers.add(taskId);
        await this.dagScheduler.releaseTaskBackToPending(taskId);
        return { status: "requeue" };
    }
  }

  /** 无进展续跑/重排达到上限：落含目标、尝试次数、最后错误的诊断并终止 mission 为 blocked。 */
  private async terminateMissionForNoProgressResumeLimit(
    taskId: string,
    outcome: WorkerOutcome,
  ): Promise<string> {
    const taskNode = this.dagScheduler.getCurrentGraph().getNode(taskId) ?? null;
    const description = taskNode?.description ?? "";
    const fileHints = description.match(/[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,10}/gu) ?? [];
    const targetLabel =
      taskId +
      (fileHints.length > 0
        ? `（目标：${fileHints.slice(0, 3).join(", ")}）`
        : description.trim() !== ""
          ? `（${description.slice(0, 60)}）`
          : "");
    const resumeCount = this.resumeAttemptsByTask.get(taskId) ?? 0;
    const cancelledCount = this.cancelledRequeueAttemptsByTask.get(taskId) ?? 0;
    const observation = this.earlyStopObservationsByTask.get(taskId) ?? null;
    const lastError =
      outcome.outcome === "failure"
        ? outcome.failureReason
        : outcome.outcome === "ambiguous"
          ? outcome.unclearPoints.join("；")
          : "Worker 运行被取消（反复取消重排）";
    const attemptsSummary =
      `单任务早停续跑 ${String(resumeCount)} 次、取消重排 ${String(cancelledCount)} 次，` +
      `mission 连续无进展重排累计 ${String(this.consecutiveMissionNoProgressResumes)} 次` +
      `（上限 ${String(CHECKPOINT_RESUME_ATTEMPT_LIMIT)} 次）`;
    const diagnosticText =
      `[无进展续跑上限] 目标=${targetLabel}；尝试次数：${attemptsSummary}；` +
      `最后错误=${lastError}` +
      (observation !== null && !lastError.includes(observation.outcomeDetail)
        ? `（早停观测=${observation.outcomeDetail.slice(0, 120)}）`
        : "") +
      "。连续多次未产出新结果，已停止纠偏续跑并将 mission 终止为 blocked（证据保留于 run-history）。";

    const historyStore = this.options.workerFactories.runHistoryStore ?? null;
    if (historyStore !== null) {
      const nowIso = new Date().toISOString();
      await historyStore
        .appendEvent({
          missionIdentifier: this.options.missionId,
          event: {
            eventIdentifier:
              "no-progress-resume-limit:" +
              this.options.missionId +
              ":" +
              taskId +
              ":" +
              randomUUID().slice(0, 8),
            kind: "model-note",
            recordedAtIso: nowIso,
            payloadJson: JSON.stringify({
              text: diagnosticText,
              targetTaskId: taskId,
              targetFiles: fileHints.slice(0, 3),
              resumeAttempts: resumeCount,
              cancelledRequeueAttempts: cancelledCount,
              missionConsecutiveNoProgressResumes: this.consecutiveMissionNoProgressResumes,
              lastError,
            }),
          },
        })
        .catch(() => undefined);
    }
    this.lastTerminalFailureReason = diagnosticText;
    this.hasFailedTask = true;
    this.options.onUserEscalation(diagnosticText);
    await this.dagScheduler.finishTask(taskId, "failed", null).catch(() => undefined);
    await this.finishMission("blocked");
    return diagnosticText;
  }

  /**
   * T05B：Worker 在隔离 worktree 的提交 → 运行证据命令 → 次级集成者审查。
   * 无改动时视为无贡献（直接放行）；审查失败保持未合并并返回拒绝原因。
   */
  private async submitGitContribution(
    taskId: string,
    gitIntegration: GitIntegrationOrchestrationOptions,
    allocation: GitWorkerAllocation,
    workerSummary: string,
  ): Promise<{ isAccepted: boolean; rejectionReasons: string[] }> {
    const gitProcess = new GitProcess();
    // 暂存全部改动（含越界文件），由审查的 allowedPaths 校验拦截越界提交；
    // 仅暂存允许路径会让越界修改留在 worktree 而绕过审查。
    await gitProcess
      .run(allocation.worktreePath, ["add", "-A"], `暂存全部改动`)
      .catch(() => null);
    const statusResult = await gitProcess
      .run(allocation.worktreePath, ["status", "--porcelain"], `检查待提交改动`)
      .catch(() => null);
    if (statusResult === null || statusResult.stdoutText.trim() === "") {
      return { isAccepted: true, rejectionReasons: [] };
    }
    const commitMessage = `任务 ${taskId}: ${workerSummary.slice(0, 100)}`;
    await gitProcess.run(
      allocation.worktreePath,
      ["commit", "-m", commitMessage],
      `提交任务 ${taskId} 的 Worker 贡献`,
    );
    const headResult = await gitProcess.run(
      allocation.worktreePath,
      ["rev-parse", "HEAD"],
      `解析 worker 提交 head`,
    );
    const headCommit = headResult.stdoutText.trim();
    /**
     * 证据命令：在 worktree 实际执行，上报**真实退出码**。
     *
     * EXEC-01-04（2026-11-09）：改为异步执行 —— 原来用 `spawnSync` 会阻塞事件循环，
     * 慢证据命令期间状态查询与取消请求都停摆。这里逐条 await，保持"全部执行完
     * 再提交"的原语义；退出码为 null（超时/取消/启动失败）时如实记为 -1。
     */
    const executedChecks: Array<{ command: string; exitCode: number }> = [];
    for (const command of gitIntegration.integrationTestCommands) {
      const outcome = await this.runEvidenceCommand(allocation.worktreePath, command);
      executedChecks.push({
        command,
        exitCode: outcome.exitCode ?? -1,
      });
      if (!outcome.isSuccessful) {
        this.options.onUserEscalation(
          `证据命令未成功（${String(outcome.failureReason ?? "未知原因")}）：${command}`,
        );
      }
    }
    const submission = await gitIntegration.coordinator.submitContribution({
      missionId: this.options.missionId,
      taskId,
      repositoryPath: gitIntegration.repositoryPath,
      baseCommit: allocation.targetBaseCommit,
      headCommit,
      executedChecks,
    });
    const reviewSummary = `Git 审查 ${submission.reviewDecision}: ${taskId} @ ${headCommit.slice(0, 8)}${
      submission.rejectionReasons.length > 0
        ? `（${submission.rejectionReasons.join("；")}）`
        : ""
    }`;
    await this.options.workArchiveStore
      ?.appendEntry({
        missionId: this.options.missionId,
        agentInstanceId:
          this.options.secondaryAgentInstanceId ??
          `scheduler:${this.options.missionId}`,
        agentRole: "secondary",
        entry: {
          taskId,
          entryType: "decision",
          summary: reviewSummary,
          artifactReferences: [headCommit],
        },
      })
      .catch(() => null);
    return {
      isAccepted: submission.reviewDecision === "accepted",
      rejectionReasons: submission.rejectionReasons,
    };
  }

  /**
   * 在指定目录以 shell 执行证据命令（**异步、有超时、保留证据**）。
   *
   * EXEC-01-04：命令来源仍是**会话配置**（可信控制面），不是模型输入；
   * 隔离等级为"非沙箱"，返回值里如实标注，不把环境白名单说成沙箱。
   */
  private runEvidenceCommand(
    workingDirectoryPath: string,
    command: string,
  ): Promise<InternalCommandOutcome> {
    return runInternalCommandAsync({
      command,
      workingDirectoryPath,
      timeoutMilliseconds: 300_000,
    });
  }

  /** R85：是否已经收口（防止后续 "cancelled" 覆盖已定的 blocked/done）。 */
  private isMissionFinished = false;
  /** V19-P1-2：最近一次终态失败/阻塞原因（finishMission("blocked") 时落 summary 与 terminalFailure model-note）。 */
  private lastTerminalFailureReason: string | null = null;

  private async finishMission(status: "done" | "cancelled" | "blocked"): Promise<void> {
    if (this.leaseLostReason !== null) {
      // 已失去租约归属：绝不能再由本实例写 mission 终态覆盖新持有者或遗留状态。
      this.stopping = true;
      this.wake();
      return;
    }
    if (process.env.ASTARRAY_TRACE_MISSION_STATUS === "1") {
      process.stderr.write(
        `[FTERM] mission=${this.options.missionId} requested=${status} hasFailed=${String(this.hasFailedTask)} finished=${String(this.isMissionFinished)}\n`,
      );
    }
    if (this.isMissionFinished) {
      return;
    }
    this.isMissionFinished = true;
    /** #2A：mission 收口即停止持久运行器（幂等；不等待滞留窗口）。 */
    void this.persistentWorkerRunner?.stop().catch(() => undefined);
    /**
     * R74（2026-10-31）：**目标完成耦合（K7）**，可选。
     *
     * 只在装配了 port 且准备判 `done` 时检查；不满足 ⇒ **降级为 blocked** 并升级原因，
     * 绝不"先判完成再回滚"。
     */
    if (status === "done" && this.options.missionCompletionGoalPort !== undefined) {
      try {
        const goalDecision = await this.options.missionCompletionGoalPort(
          this.options.missionId,
        );
        if (!goalDecision.isAllowed && goalDecision.isApplicable) {
          status = "blocked";
          this.options.onUserEscalation(
            `目标未完成，不标记完成: ${goalDecision.reasons.join("；")}`,
          );
        }
      } catch (error) {
        status = "blocked";
        this.options.onUserEscalation(
          `目标完成校验失败: ${(error as Error).message}`,
        );
      }
    }
    // T05B：mission 完成且 Git 集成装配时，运行集成门禁并按门禁合入目标分支
    const gitIntegration = this.options.gitIntegration;
    if (
      status === "done" &&
      gitIntegration !== null &&
      gitIntegration !== undefined &&
      this.gitIntegrationSession !== null
    ) {
      try {
        await gitIntegration.coordinator.finalizeIntegration({
          missionId: this.options.missionId,
          integratingAgentInstanceId:
            this.gitIntegrationSession.integratingAgentInstanceId,
          repositoryPath: gitIntegration.repositoryPath,
          integrationTestCommands: gitIntegration.integrationTestCommands,
          isTargetBranchMergeAllowed: gitIntegration.isTargetBranchMergeAllowed(),
        });
      } catch (error) {
        this.options.onUserEscalation(
          `Git 集成收尾失败: ${(error as Error).message}`,
        );
      }
    }
    if (status === "blocked" && this.lastTerminalFailureReason !== null) {
      const historyStore = this.options.workerFactories.runHistoryStore ?? null;
      if (historyStore !== null) {
        const nowIso = new Date().toISOString();
        await historyStore
          .appendEvent({
            missionIdentifier: this.options.missionId,
            event: {
              eventIdentifier:
                "terminal-failure:" + this.options.missionId + ":" + randomUUID().slice(0, 8),
              kind: "model-note",
              recordedAtIso: nowIso,
              payloadJson: JSON.stringify({
                text: this.lastTerminalFailureReason,
                failureReason: this.lastTerminalFailureReason,
                terminalFailure: true,
                missionId: this.options.missionId,
              }),
            },
          })
          .catch(() => undefined);
      }
    }
    await this.options.onMissionFinished(status);
    /**
     * 终态写盘完成后必须收敛 runLoop：finishMission 常被非 return 路径（handleWorkerOutcome 等）
     * 调用，若不置 stopping + wake，循环会回到 sleepUntilWake 永久挂起、续租定时器不停。
     */
    this.stopping = true;
    this.wake();
  }

  private sleepUntilWake(): Promise<void> {
    if (this.stopping) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.wakeResolve = resolve;
    });
  }

  wake(): void {
    const resolver = this.wakeResolve;
    this.wakeResolve = null;
    resolver?.();
  }
}

/**
 * GUIDE-01-04：把控制队列绑定到具体任务，构造 worker 的安全点端口。
 * 安全点消费发生在模型调用前与工具执行前，busy 期间即可应用。
 */
export function buildWorkerGuidanceSafePointPort(input: {
  queue: GuidanceControlQueue;
  target: GuidanceScopeTarget;
  nowIso?: () => string;
}): GuidanceSafePointPort {
  const nowIso = input.nowIso ?? (() => new Date().toISOString());
  return {
    consumeAtSafePoint: async ({ safePointKind }) =>
      input.queue.consumeAtSafePoint({
        safePointKind,
        target: input.target,
        nowIso: nowIso(),
      }).applied,
  };
}




/**
 * 由上一轮早停观测生成下一轮 Worker 的纠偏指令（让续跑不是原样重放）：
 * 推理-only 空输出与 length 截断分别给出针对性行动要求。
 */
export function buildEarlyStopResumeDirective(
  observation: { producedTextLength: number; iterationCount: number; outcomeDetail: string } | null,
): string {
  const detail = observation?.outcomeDetail ?? "";
  if (detail.includes("推理-only 空输出") || detail.includes("模型只输出思考内容")) {
    return "上一轮你只输出了思考内容、没有任何可见输出或工具调用，本轮请直接以可见文本或工具调用行动；不要只在思考里推理，完成实质行动后在最终回复最后一行按要求输出完成控制事件。不要以 XML 文本形式假装调用工具，工具必须经 tool_calls 协议真实发起。";
  }
  if (detail.includes("输出被长度截断")) {
    return "上一轮输出被长度截断，请精简思考、直接行动：压缩冗长推理过程，直接给出可见文本或工具调用推进任务，并在最终回复最后一行按要求输出完成控制事件。";
  }
  return "上一轮输出提前结束（" +
    (detail === "" ? "缺少完成事件" : detail.slice(0, 120)) +
    "），本轮请直接产出可见结果或工具调用，并在最终回复最后一行按要求输出完成控制事件。";
}
