/**
 * Mission 编排器配置接口（2026-12-30，从 mission-orchestrator.ts 拆出）。
 *
 * 类型声明与 MAX_ACTIVE_CHILD_AGENTS_PER_AGENT 常量：OrchestratorWorkerFactories / MissionDiagnosticEvent / GitIntegrationOrchestrationOptions /
 * GitIntegrationPartialOptions / MissionOrchestratorOptions。mission-orchestrator.ts 继续重导出这些类型，既有导入路径不变。
 */

import type { AgentRunPromptOrigin, AgentRuntime, FeedbackTransportPort, TaskChainDocument, TaskDependencyNode, TaskStorePort, ToolDescriptor, ToolPort } from "../core/types.js";
import type { MissionLeaseStore } from "../infra/mission-lease-store.js";
import type { GuidanceControlQueue } from "../runtime-guidance/guidance-control-queue.js";
import type { ToolLoopProgressGuardPort } from "../runtime/tool-loop.js";
import type { ToolDocumentationRecallInjector } from "../tools/tool-documentation-recall.js";
import type { ToolPublicDocumentationRegistryEntry } from "../tools/tool-public-documentation-registry.js";
import type { AgentIdentityProfile } from "./agent-identity-profile.js";
import type { AgentTaskSequenceStore } from "./agent-task-sequence-store.js";
import type { CompletionReceiptStore } from "./completion-receipt-store.js";
import type { ContextPromptProvider } from "./context-prompt-assembler.js";
import type { CoordinationContextDeliveryPort } from "./coordination-context-delivery.js";
import type { DelegatedThinkingIntensity } from "./delegated-tool-scope.js";
import type { GitIntegrationCoordinator } from "./git-integration-coordinator.js";
import type { GoalGroupKind } from "./goal-dispatch-gate.js";
import type { RunHistoryStore } from "./run-history-store.js";
import type { AgentWorkArchiveStore } from "./work-archive-store.js";
import type { ContextNodeLifecyclePort } from "./worker-agent.js";
export const MAX_ACTIVE_CHILD_AGENTS_PER_AGENT = 8;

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

export interface GitIntegrationPartialOptions {
  coordinator: GitIntegrationCoordinator;
  repositoryPath: string;
  targetBranchName: string;
  allowedPathsByTaskType: Record<string, string[]>;
  integrationTestCommands: string[];
}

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
