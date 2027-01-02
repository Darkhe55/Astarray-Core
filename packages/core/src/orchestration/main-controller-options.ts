/**
 * MainController 的公开配置/观测接口（2026-12-30，从 main-controller.ts 拆出）。
 *
 * 仅类型声明：MissionPreparedObservation / MainControllerOptions / T08cRoutingFacade /
 * InFlightToolObservation / InFlightMissionExecutionSnapshot / InFlightExecutionSnapshot。
 * main-controller.ts 继续重导出这些类型，既有导入路径不变。
 */

import type { ModeMachine } from "../core/mode-machine.js";
import type { SessionAuthorizationManager } from "../core/permission-policy.js";
import type { AgentRuntime, FeedbackTransportPort, TaskDependencyNode, TaskStorePort, ToolDescriptor, ToolPort } from "../core/types.js";
import type { MissionLeaseStore } from "../infra/mission-lease-store.js";
import type { GuidanceControlQueue } from "../runtime-guidance/guidance-control-queue.js";
import type { ToolLoopProgressGuardPort } from "../runtime/tool-loop.js";
import type { BackupDeletionAuthorizationController, BackupVault } from "../tools/backup-vault.js";
import type { ConfigurablePermissionPolicyEngine } from "../tools/configurable-permission-policy-engine.js";
import type { CurrentPermissionSelectionStore } from "../tools/current-permission-selection.js";
import type { MainAgentReadonlyToolProjection } from "../tools/main-agent-readonly-projection.js";
import { PermissionCapabilityCatalog } from "../tools/permission-capability-catalog.js";
import type { PermissionProfileReference, PermissionProfileStore } from "../tools/permission-profile-store.js";
import type { ToolRegistry } from "../tools/registry.js";
import type { ScopeAuthorizationGate } from "../tools/scope-authorization-gate.js";
import type { RegisteredProjectRoot } from "../tools/scope-resolution.js";
import type { EffectiveSecondaryPermissionResolver, SessionPermissionElevationController, SessionPermissionElevationStore } from "../tools/session-permission-elevation.js";
import type { CurrentPermissionConfigurationExporter, SessionShutdownCoordinator } from "../tools/session-shutdown-and-export.js";
import type { SkillActivationStore } from "../tools/temporary-tools.js";
import type { ToolDocumentationRecallInjector } from "../tools/tool-documentation-recall.js";
import type { ToolPublicDocumentationRegistryEntry } from "../tools/tool-public-documentation-registry.js";
import type { WorkspaceBoundary } from "../tools/workspace-boundary.js";
import type { AcceptanceVerdictGate } from "./acceptance-verdict-gate.js";
import type { AgentAppointmentRegistry } from "./agent-appointment-registry.js";
import type { AgentIdentityProfile } from "./agent-identity-profile.js";
import type { AgentIndividualMemoryStore } from "./agent-individual-memory.js";
import type { AgentTaskSequenceStore } from "./agent-task-sequence-store.js";
import type { ArtifactRecordStore } from "./artifact-record-store.js";
import type { CollaborationInboxStore } from "./collaboration-inbox-store.js";
import type { CompletionReceiptStore } from "./completion-receipt-store.js";
import type { CompletionReceipt } from "./completion-receipt.js";
import type { CompletionVerdictStore } from "./completion-verdict-store.js";
import type { ContextPromptProvider } from "./context-prompt-assembler.js";
import type { ContextRecallController } from "./context-recall-controller.js";
import type { ContinuationBreakpointStore } from "./continuation-breakpoint.js";
import type { ConversationIdentityStore } from "./conversation-identity-store.js";
import type { ConversationTaskInsertionController } from "./conversation-task-insertion-controller.js";
import type { CoordinationContextDeliveryPort } from "./coordination-context-delivery.js";
import type { CrossAgentContextAttachmentController } from "./cross-agent-attachment-controller.js";
import type { DeferredInsertionQueueStore } from "./deferred-insertion-queue.js";
import type { DirectDispatchController } from "./direct-dispatch-controller.js";
import type { EscalationFeedbackEvent } from "./feedback-tiering.js";
import type { GitMergeReadinessEvidence } from "./git-merge-readiness.js";
import type { GoalDispatchVerdictRecord as GoalDispatchVerdictRecordValue } from "./goal-dispatch-gate-adapter.js";
import type { GoalDispatchGate, GoalGroupKind } from "./goal-dispatch-gate.js";
import type { LessonDeliveryPorts } from "./lesson-delivery-ports.js";
import type { MainAgentReportArchiveIngestor } from "./main-agent-report-archive.js";
import type { MainAgentTurnProgressRecord } from "./main-agent-turn-budget.js";
import type { MissionManager } from "./mission-manager.js";
import type { GitIntegrationPartialOptions, MissionDiagnosticEvent, MissionOrchestratorOptions } from "./mission-orchestrator.js";
import type { MissionRelationIndexStore } from "./mission-relation-index.js";
import type { MissionRuntimeLease, MissionRuntimeRegistry } from "./mission-runtime-registry.js";
import type { MissionSequenceBindingStore } from "./mission-sequence-binding-store.js";
import type { TaskDecompositionDraftProvider } from "./model-task-decomposition-planner.js";
import type { PermissionAdjudicationProviderInput } from "./permission-adjudication-dispatch.js";
import type { PermissionGuidanceStore } from "./permission-guidance-store.js";
import type { ProjectReconnaissanceController } from "./project-reconnaissance-controller.js";
import type { QuaternaryLifecycleController } from "./quaternary-lifecycle-controller.js";
import type { RecoveryCheckpointStore } from "./recovery-checkpoint-store.js";
import type { RegisteredAgentDirectory } from "./registered-agent-directory.js";
import type { RunHistoryStore } from "./run-history-store.js";
import type { SecondaryContinuousDispatchLoop } from "./secondary-continuous-dispatch-loop.js";
import type { SecondaryUserFacingSummaryController } from "./secondary-user-facing-summary-controller.js";
import type { RuntimeTaskInsertionRequest } from "./task-group-insertion-contract.js";
import type { TaskLedgerDivergenceJournal } from "./task-ledger-divergence-journal.js";
import type { TaskSequenceManageController, TaskSequenceStatusController } from "./task-sequence-controllers.js";
import type { TertiaryAgentLifecycleController } from "./tertiary-lifecycle.js";
import type { AgentWorkArchiveStore } from "./work-archive-store.js";
import type { ContextNodeLifecyclePort } from "./worker-agent.js";
export interface MissionPreparedObservation {
  readonly missionIdentifier: string;
  readonly projectIdentifier: string | null;
  readonly conversationIdentifier: string | null;
  readonly taskIdentifiers: readonly string[];
  /** 用户任务序列（assist 路径有；devolve 可能为 null）。 */
  readonly taskSequenceIdentifier: string | null;
  readonly sequenceOwnerAgentInstanceIdentifier: string | null;
}

export interface MainControllerOptions {
  /**
   * LESSON-01-03（2026-11-30）：**三节点教训投递端口**（可选；缺省不投递 ⇒ 行为不变）。
   * 由宿主按存档装配后注入（`createLessonDeliveryPorts`）。
   */
  lessonDeliveryPorts?: LessonDeliveryPorts;
  /**
   * WIRING-04 整链验收缝（2026-11-25，用户裁决方案 ③）：
   * **任务创建后、首次 provider 请求前**的钩子。
   *
   * 用途：让端到端测试在真实 mission 标识下播种精确映射/序列包/回访块，
   * 又不改变生产行为（缺省不调用）。钩子在 `launch*Mission` **之前** await，
   * 因此写入的映射/序列对本次执行的首个请求可见；抛错 ⇒ 任务启动失败（不静默）。
   */
  onMissionPrepared?: (observation: MissionPreparedObservation) => Promise<void> | void;
  /**
   * EVENT-01（2026-10-24）：控制通道门禁（缺省 ⇒ 不门禁）。
   */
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
      }
  >;
  /** EVENT-01：事件源钩子（缺省 ⇒ 不产生事故）。 */
  eventSourceHooks?: {
    onToolFailed?(toolName: string, failureReason: string): void;
    onProviderFailure?(detail: string): void;
  };
  modeMachine: ModeMachine;
  sessionManager: SessionAuthorizationManager;
  taskStore: TaskStorePort;
  missionManager: MissionManager;
  registry: ToolRegistry;
  feedbackTransport: FeedbackTransportPort;
  workspaceBoundary: WorkspaceBoundary;
  /**
   * GUI-02-03（2026-11-08）：显式登记的工程根（与范围判定同源）。
   * 新建 mission 时用其**首个**条目的 `projectIdentifier` 记录"所属项目"，
   * 使历史视图能呈现卡内点名的"项目"字段。缺省则不写该字段（不臆造项目名）。
   */
  registeredProjectRoots?: RegisteredProjectRoot[];
  temporaryDirectoryPath: string;
  concurrency: number;
  failureThreshold: number;
  maxLoopIterations: number;
  /** T07D-R2-03：按任务工具子集解析暴露给 Provider 的工具描述符。 */
  resolveToolDescriptors?: (task: TaskDependencyNode) => ToolDescriptor[];
  /** T07D-R2-03：Provider 运行时强制要求本地完成控制事件。 */
  requireCompletionControlEvent?: boolean;
  /** A3（2026-12-03）：文档产物 manifest 完成门禁。 */
  documentManifestGuard?: (input: {
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly artifactPaths: ReadonlyArray<string>;
  }) => Promise<{ readonly isAllowed: boolean; readonly reason: string | null }>;
  /**
   * ALIGN-03-03（2026-10-28）：是否要求 **Worker 完成收据** 才判 `done`（缺省 false）。
   * 打开后：`success` 但收据缺失/矛盾 ⇒ 任务置 blocked 并升级，**不伪造 done**。
   */
  /**
   * ALIGN-03-01（2026-11-10）：任务成功后是否**自动独立任命**审查者。
   *
   * 缺省 false：在没有真实审查 Worker 前开启会让任务停在"待裁决"。
   */
  isIndependentReviewAutoAppointmentEnabled?: boolean;
  isCompletionReceiptRequired?: boolean;
  /**
   * 计划 R7（2026-10-29）：**完成收据存储**（缺省 null ⇒ 不落盘）。
   *
   * 装配后：Worker 成功分支提供的收据会先落盘，再走完成门禁；
   * 严格模式（`isCompletionReceiptRequired`）读取同一份存储（R8）。
   */
  completionReceiptStore?: CompletionReceiptStore | null;
  /**
   * 计划 R21（2026-10-29）：**mission ↔ 序列 持久索引**（缺省 null ⇒ 只保留内存映射）。
   *
   * 装配后：登记序列映射时同时落盘；`task-ledger status` 可据此免手填。
   * 绑定失败**不阻断**发布，但会流式告知（索引是辅助观测，不是主链路）。
   */
  missionSequenceBindingStore?: MissionSequenceBindingStore | null;
  /**
   * R34（2026-10-29）：**目标组开始/结束的状态端口**（缺省 null ⇒ 不记录）。
   *
   * 装配后：编排器在"有 start-task 且无在途"时 begin、在途归零时 finish；
   * 只更新目标持久状态的在途组标记，**不推进 V、不派发**。
   */
  /**
   * R51（2026-10-29）：**组性质提供者**（可选；缺省 ⇒ 一律 `normal`）。
   *
   * 只依据本次组将启动的任务标识判断；调查/返工组不计入停滞检查。
   */
  goalTaskGroupKindProvider?: (input: {
    readonly taskIdentifiers: readonly string[];
  }) => GoalGroupKind;
  /**
   * R74（2026-10-31）：**目标完成判定端口**（可选；缺省不参与）。
   *
   * 装配后：mission 准备判 `done` 时先问目标；不满足 ⇒ **降级为 blocked** 并升级原因。
   * `isApplicable:false`（未绑定/实验关闭）⇒ 不影响收口。
   */
  /**
   * R78（2026-10-31）：**不变量违规上报端口（K4）**（可选；缺省不参与）。
   *
   * 目前唯一的生产者是工具端口装饰：工具被权限门禁拒绝 ⇒ 上报 `tool.permission-denied`。
   * 是否真的阻断派发仍由契约是否声明该不变量 + 强制模式决定。
   */
  onGoalInvariantViolation?: (input: {
    readonly missionIdentifier: string;
    readonly invariantCode: string;
    readonly detail: string;
  }) => void;
  missionCompletionGoalPort?: (missionIdentifier: string) => Promise<{
    readonly isAllowed: boolean;
    readonly isApplicable: boolean;
    readonly reasons: readonly string[];
  }>;
  /**
   * R81（2026-10-31）：**mission 创建时的目标绑定端口**（可选）。
   *
   * 由运行时实现（写绑定 + 刷新门禁缓存）；缺省 ⇒ 不接受 `goalIdentifier`。
   */
  bindMissionGoalPort?: (input: {
    readonly missionIdentifier: string;
    readonly goalIdentifier: string;
  }) => Promise<void>;
  /** R85：目标预算耗尽（治理停止）时暂停目标并落状态（可选）。 */
  onGoalBudgetExhausted?: (
    missionIdentifier: string,
    reason: string,
  ) => Promise<void> | void;
  /**
   * R84（2026-10-31）：**工具执行前的目标预算**（可选；缺省不参与）。
   *
   * 返回该 mission 的**有效上限**（目标上限与任务预算取更严）；`null` ⇒ 不限制。
   * 控制器按进程内计数在**每次工具执行前**检查，避免"先执行后记账"导致的超限。
   */
  goalToolCallBudgetForMission?: (missionIdentifier: string) => number | null;
  goalTaskGroupStatePort?: {
    begin(input: {
      readonly missionIdentifier: string;
      readonly taskGroupIdentifier: string;
      readonly startedAtIso: string;
    }): Promise<void>;
    finish(input: {
      readonly missionIdentifier: string;
      readonly taskGroupIdentifier: string;
      readonly outcome: "completed" | "interrupted";
      /** R51：组性质（由编排器 provider 给出，缺省 normal）。 */
      readonly groupKind: GoalGroupKind;
      readonly finishedAtIso: string;
    }): Promise<void>;
  } | null;
  /**
   * 计划 R24（2026-10-29）：**推迟到下一组的插入队列**（缺省 null ⇒ 只保留返回文本）。
   *
   * 装配后：`deferred-to-sequence` 路径会把条目写入队列，供下一组安全点消费。
   * 本类**不做消费**（消费方是后续检查点）；入队失败流式告知、不阻断插入本身。
   */
  deferredInsertionQueueStore?: DeferredInsertionQueueStore | null;
  /**
   * 计划 R11（2026-10-29）：**完成裁决存储**（缺省 null ⇒ 裁决只走既有验收门禁，不落盘）。
   * 装配后：`recordAcceptanceVerdict` 通过校验即写入（merge-ready ⇒ accepted；其余 ⇒ rejected）。
   */
  completionVerdictStore?: CompletionVerdictStore | null;
  /** 显式对话模式（GUI 聊天）。 */
  isConversationMode?: boolean;
  /**
   * 产物对账的工作区根（2026-10-02）：与工具实际写入的工作区保持一致；
   * 缺省由装配方传入（通常 `options.workspaceRootPath ?? process.cwd()`）。
   */
  artifactWorkspaceRootPath?: string;
  /** T09A-R1-01：上下文提示词装配提供者。 */
  contextPromptProvider?: ContextPromptProvider;
  /** ADR-0209 C7：中心任务只读上下文提供者（缺省不注入）。 */
  centralTaskContextProvider?: MissionOrchestratorOptions["centralTaskContextProvider"];
  /** COORD-01-03 §5（审查报告 P1 第二步）：协调上下文投递端口（缺省不携带）。 */
  coordinationContextDeliveryPort?: CoordinationContextDeliveryPort;
  /**
   * COORD 检查点 2（2026-11-16）：**消息入库通知**端口。
   *
   * 收到某个 mission 的反馈消息时调用，供运行层触发一次协调消息消费。
   * 缺省 ⇒ 不触发（保持既有行为），不影响消息本身处理。
   */
  coordinationIngestionNotifier?: (missionIdentifier: string) => void;
  /** GUIDE-01-04：运行中指导控制队列（主 Agent 只读不变；指导由安全点消费）。 */
  guidanceControlQueue?: GuidanceControlQueue;
  /** T09A-R1-03：任务完成后的上下文节点收口。 */
  contextNodeLifecycle?: ContextNodeLifecyclePort | null;
  /** 次级/主 Agent 的 LLM 运行时工厂。 */
  mainRuntimeFactory: (agentInstanceId: string) => AgentRuntime;
  /** GUI-03 / 方案 A2：mission 预登记 runtime；缺省回退原工厂。 */
  missionRuntimeRegistry?: MissionRuntimeRegistry;
  artifactRecordStore?: ArtifactRecordStore;
  workWindowGateDecisionProvider?: (input: {
    missionId: string;
    projectIdentifier: string | null;
    nowIso: string;
  }) => Promise<{ isAllowed: boolean; reasonCode: string; reason: string }>;
  /** GUI-04-06：记录"因休息被挡"的 mission，供 rest→working 一次性恢复。 */
  workWindowDeferredMissionStore?: {
    record(input: {
      missionIdentifier: string;
      projectIdentifier: string | null;
      reason: string;
    }): Promise<void>;
  };
  /** A2：mission 调度前解析模型 binding 并获取 lease；缺省不切换模型。 */
  missionRuntimePreparer?: (input: {
    missionId: string;
    projectIdentifier: string | null;
    sessionIdentifier: string | null;
    agentInstanceId: string | null;
  }) => Promise<MissionRuntimeLease | null>;
  workerRuntimeFactory: (
    agentInstanceId: string,
    task: TaskDependencyNode,
  ) => AgentRuntime;
  /**
   * T06B/ADR-0014：思索模式本地只读白名单工具（描述符 + 端口）。
   * 未装配时思索模式退化为纯问答、不暴露任何工具。
   */
  ponderReadonlyToolingFactory?: (agentInstanceId: string) => {
    toolDescriptors: ToolDescriptor[];
    toolPort: ToolPort;
  };
  /** Worker 工具端口工厂：按任务工具子集包装权限策略。 */
  buildWorkerToolPort: (
    task: TaskDependencyNode,
    allowedToolNames: Set<string>,
    /**
     * 具体 Agent 实例身份（2026-10-02 增加）。
     *
     * 缺省时回退为按 `task.id` 合成；**生产路径必须给出**，否则两个并行 mission 中
     * 同名的 `T-001` 会在读取抑制账本上共享键，导致第二个 Agent 的合法读取被判为
     * `resource-already-read`（u2-flash 真实实测缺陷）。
     */
    agentInstanceId?: string,
    /** 可选：该任务的执行根（GUI 多项目）；缺省用运行时默认工作区。 */
    workspaceRootPath?: string,
    /** 可选：该任务所属项目（读取文件夹授权扩展边界）。 */
    projectIdentifier?: string,
    missionIdentifier?: string,
    /** ADR-0205：稳定会话标识（会话级权限覆盖）。 */
    conversationIdentifier?: string,
    /** 2026-12-21（V6 P0-3）：本任务的分配文件清单（缺省不收紧）。 */
    assignedFileList?: ReadonlyArray<string>,
    executionPath?: string,
    readableFileList?: ReadonlyArray<string>,
  ) => ToolPort;
  /**
   * E2E-01-03 S2b：把**恢复检查点装饰器**套在 worker 工具端口**最外层**。
   *
   * 为什么在这里套：本闭包内已能拿到 `missionId`（见两处 `toolPortFactory` 调用点），
   * 而装饰器需要 mission 上下文；套在最外层才能把范围/权限门禁的拒绝也记成一次工具调用状态。
   * **未装配时行为完全不变**（不写检查点）。
   */
  buildRecoveryCheckpointingToolPort?: (input: {
    missionId: string;
    task: TaskDependencyNode;
    agentInstanceId: string;
    innerToolPort: ToolPort;
  }) => ToolPort;
  buildPermissionExplanation: (toolName: string, argumentsJson?: string) => string;
  /**
   * PERF-01-02 采集（2026-11-08，第 83 轮）：性能样本**落库端口**（可选）。
   *
   * **此前为何一直是缺口**：工具循环只声明了 `perfSampleSink`，而**应用装配从未接上**
   * ⇒ `PerfEventStore` 在生产里只被构造用于**查询**、`queryPerfOverview` 恒空。
   * 端口缺省 ⇒ 不采集（既有行为不变）。
   * 身份/任务由**编排层**补齐（它持有 `missionId` 与每任务的 `agentInstanceId`）。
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
   * DIAG-01 采集（2026-11-08，第 85 轮）：诊断失败事件落库端口（可选）。
   *
   * 与 `perfSamplePort` 同因：此前生产里**无人构造 `DiagnosticEvent`**，
   * store 只被构造用于查询 ⇒ `queryDiagnosticSummary` 恒"不可报告"。
   * **只在真实执行失败时被调用**（拒绝/取消在工具循环侧已被过滤）。缺省 ⇒ 不采集。
   */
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
  /**
   * DIAG-01 采集（2026-11-08，第 113 轮）：**使命级**诊断端口（可选，缺省 ⇒ 不采集）。
   *
   * 与上面的 `diagnosticEventPort` 的区别：上面那个是**个体/任务级**（工具与 Provider 失败，
   * 由工具循环上报、带 `taskIdentifier`）；本端口承接**使命级**失败
   * （如租约续约失败、Git 集成失败 —— 它们没有"某个任务"可归属，`taskIdentifier` 为 `null`）。
   *
   * `DiagnosticEvent.stage` 的联合类型里早有 `git`／`recovery`／`dispatch`／`config`，
   * 但**此前只有 `tool`／`provider` 有上报方**。缺省不提供 ⇒ 行为逐字不变。
   */
  missionDiagnosticEventPort?: (event: MissionDiagnosticEvent) => Promise<void> | void;
  /** G2（第 130 轮）：守卫端口（缺省 ⇒ 不传 ⇒ 不启用）。 */
  progressGuardPort?: ToolLoopProgressGuardPort;
  /** G3（第 133 轮）：高严谨性强制事实验证开关（缺省 ⇒ 不传 ⇒ 不启用）。 */
  /**
   * G5（2026-11-08 第 235 轮）：**早停 ⇒ 从检查点有界续跑**（缺省关）。
   * 仅当工具循环明确上报早停、且本任务续跑次数 < 2 时续跑。
   */
  isCheckpointResumeEnabled?: boolean;
  isHighRigorEnforcementEnabled?: boolean;
  /** 流式输出到 UI 的回调。 */
  streamOutput: (missionId: string | null, text: string) => void;
  /**
   * GUI-02-01 片①（2026-10-11）：权限询问**携带绝对身份**的上报口。
   *
   * 可选；未提供时行为与之前**逐字一致**（既有 `streamOutput` 路径不变）。
   * 两条调度路径（assist / devolve）在此汇合后转发给宿主。
   */
  onPermissionAskWithIdentity?: (input: {
    ownerAgentInstanceId: string;
    taskId: string;
    message: string;
    /** 所属 mission（2026-12-17 补）：裁决批准后按它下发 unblock 唤醒任务。 */
    missionId: string;
  }) => void;
  /** 逐级授权裁决：项目授权惯例库（可选，缺省跳过惯例短路）。 */
  permissionGuidanceStore?: PermissionGuidanceStore | null;
  /** 逐级授权裁决：创建链直属上级解析（null=已到主层）。 */
  permissionAdjudicationResolveParentOf?: (
    agentInstanceId: string,
  ) => string | null;
  /** 逐级授权裁决：某级自身被授予的工具范围（null=未知按不覆盖）。 */
  permissionAdjudicationResolveGrantedToolNames?: (
    agentInstanceId: string,
  ) => ReadonlyArray<string> | null;
  /** 逐级授权裁决：上级裁决提供者（缺省或返回 null 时回退用户通道）。 */
  permissionAdjudicationProvider?: ((
    input: PermissionAdjudicationProviderInput,
  ) => Promise<{ decision: "approve" | "reject"; reason: string } | null>) | null;
  /** 逐级授权裁决：按 mission 解析项目标识（用于绑定惯例库条目）。 */
  permissionAdjudicationResolveProjectIdentifier?: (
    missionId: string,
  ) => Promise<string | null> | string | null;
  /** 逐级授权裁决气泡收件箱（可选；写入各收件人独立收件箱文件）。 */
  collaborationInboxStore?: CollaborationInboxStore | null;
  /** 权限询问弹窗回调（Assist）。 */
  onPermissionAsk?: (ask: {
    missionId: string;
    taskId: string;
    toolName: string;
    argumentsJson: string;
    explanation: string;
  }) => void;
  onMissionFinished?: (missionId: string, status: "done" | "cancelled" | "blocked") => void;
  /** T06A：自动备份库（可选；缺省时破坏性工具拒绝执行）。 */
  backupVault?: BackupVault | null;
  backupDeletionController?: BackupDeletionAuthorizationController | null;
  /** T05A：Agent 工作存档（可选）。 */
  workArchiveStore?: AgentWorkArchiveStore | null;
  /** T05B → T08：Git 集成装配（可选；缺省时编排行为与旧版一致）。 */
  gitIntegration?: GitIntegrationPartialOptions | null;
  /** G4（第 281 轮）：工具公开用法登记（缺省 ⇒ 不注入）。 */
  toolDocumentationRegistry?: Record<string, ToolPublicDocumentationRegistryEntry>;
  /** G4（第 281 轮）：工具说明注入器（缺省 ⇒ 不注入）。 */
  toolDocumentationInjector?: ToolDocumentationRecallInjector;
  /** HISTORY-01-02（第 42 轮）：运行历史存储（缺省 ⇒ 不记录）。 */
  runHistoryStore?: RunHistoryStore | null;
  /** 可选读视图事件账本（完成门禁核对 mission 的 boundary-denied 记录用；未装配则回退 run-history 拒绝记录）。 */
  readViewEventLedger?: import("./file-view-service.js").ReadViewEventLedger | null;
  /**
   * G1 Step 3（2026-11-08 第 264 轮）：**合并证据提供者**（可选）。
   *
   * 缺省 ⇒ 空证据 ⇒ 恒不可合并（fail-closed）。
   * 前两门可由本地产生；**人工体验/操作授权只能由用户/平台提供的记录**填充 —— 不得伪造。
   */
  readMergeReadinessEvidence?: () => GitMergeReadinessEvidence;
  /** T05B：次级调度 Agent 具体实例 ID 工厂（每次 mission 不可复用）。 */
  secondaryAgentInstanceIdFactory?: (missionId: string) => string;
  /** B6R-04b：认证设置控制面依赖（TUI/CLI 共用；非模型工具）。 */
  permissionProfileStore?: PermissionProfileStore | null;
  permissionCapabilityCatalog?: PermissionCapabilityCatalog | null;
  currentPermissionSelectionStore?: CurrentPermissionSelectionStore | null;
  /** B6R-03/04b：当前权限组引用（可信运行时提供）。 */
  currentPermissionProfileReference?: PermissionProfileReference | null;
  /**
   * 修复（2026-10-01）：可配置权限引擎（生产次级 Agent 判定侧）。
   * 用户裁决授权必须**同时**写入该引擎，否则 `ask` 判定读不到授权，
   * 用户批准后重跑仍被要求逐次裁决（授权双轨失配）。
   */
  configurablePermissionPolicyEngine?: ConfigurablePermissionPolicyEngine | null;
  /**
   * 修复（2026-10-01）：作用域一次性授权门禁（`ScopeGatedToolPort` 使用的同一实例）。
   * 被权限询问拦下的那次尝试会消耗该操作指纹的授权，重跑须**重新登记**一次，
   * 否则重跑命中 `auth-scope-replay-rejected`，内层工具永不执行。
   */
  scopeAuthorizationGate?: ScopeAuthorizationGate | null;
  /** 已认证用户 ID（作用域授权记录 `approvedByUserId`；不得由模型/配置推断）。 */
  authenticatedUserId?: string | null;
  /** B6R-06：主 Agent 永久只读投影（任意 profile/提升下不变）。 */
  mainAgentReadonlyProjection?: MainAgentReadonlyToolProjection | null;
  /** 2026-12-02（S4）：按 agentInstanceId 解析核心层级档案（委托子任务用）。 */
  agentProfileResolver?: (
    agentInstanceIdentifier: string,
  ) => Promise<AgentIdentityProfile | null>;
  /**
   * 持久下级创建端口（agent_spawn 无 target 时调用）：在装配层写 AgentProfileRegistry +
   * AgentCreationRegistry（hierarchyLevel=上级+1、parent=上级、createdBy=上级、项目继承上级）。
   * 与主 Agent createSecondaryAgent 同一持久化语义，只是层级参数化（L2→L3、L3→L4）。
   */
  spawnSubordinateAgent?: (input: {
    readonly parentAgentInstanceIdentifier: string;
    readonly displayName: string;
    readonly modelIdentifier?: string;
    readonly projectIdentifier?: string;
  }) => Promise<{
    readonly agentInstanceIdentifier: string;
    readonly displayName: string;
    readonly hierarchyLevel: number;
    readonly projectIdentifier: string | null;
  }>;
  /** 2026-12-03（S1）：主 Agent 控制面工具端口。 */
  mainAgentTooling?: {
    listAgents(input: { projectIdentifier?: string }): Promise<
      ReadonlyArray<{
        agentInstanceIdentifier: string;
        displayName: string;
        hierarchyLevel: number;
        parentAgentInstanceIdentifier?: string | null;
      }>
    >;
    createSecondaryAgent(input: {
      projectIdentifier?: string;
      parentAgentInstanceIdentifier: string;
      agentInstanceIdentifier: string;
      displayName: string;
      modelIdentifier?: string;
    }): Promise<{
      agentInstanceIdentifier: string;
      displayName: string;
      hierarchyLevel: number;
    }>;
    removeAgent(agentInstanceIdentifier: string): Promise<void>;
    sendMessage?(input: {
      fromAgentInstanceIdentifier: string;
      toAgentInstanceIdentifier: string;
      text: string;
      /** 当前主回合任务工作区根（宿主内部传递，非模型参数）。 */
      workspaceRootPath?: string;
      /** 发送方当前主回合 mission 标识（宿主内部传递，供收件箱委派挂父子关系）。 */
      parentMissionIdentifier?: string;
    }): Promise<{ messageIdentifier: string }>;
    sendCrossProjectMessage?(input: {
      fromAgentInstanceIdentifier: string;
      fromProjectIdentifier?: string;
      toAgentInstanceIdentifier: string;
      targetProjectIdentifier: string;
      text: string;
    }): Promise<{ messageIdentifier: string }>;
    getProjectOverview?(input: {
      projectIdentifier?: string;
      /**
       * 2026-12-21（V6 验收 P0）：本回合的任务级执行根。
       * 给出时总览必须基于该根；缺省回退登记根（旧行为）。
       */
      workspaceRootPath?: string;
    }): Promise<unknown>;
    getExecutionSummary?(input: {
      requestIdentifier: string;
    }): Promise<unknown>;
    createAuthorizationEnvelope?(input: {
      projectIdentifier?: string;
      intentSummary: string;
      allowedCapabilities: ReadonlyArray<string>;
      allowedWriteRoots: ReadonlyArray<string>;
      allowedNetworkEndpoints: ReadonlyArray<string>;
      maximumInstallBytes: number;
      maximumDurationSeconds: number;
      maximumRisk: "low" | "medium" | "high";
      isIrreversibleAllowed: boolean;
      isAdministratorAllowed: boolean;
    }): Promise<unknown>;
    listArtifacts?(input: { projectIdentifier?: string }): Promise<unknown>;
    getArtifactSummary?(input: {
      projectIdentifier?: string;
      artifactIdentifier: string;
    }): Promise<unknown>;
    presentArtifact?(input: {
      projectIdentifier?: string;
      artifactIdentifier: string;
      sectionAnchor?: string;
    }): Promise<unknown>;
    readConversationHistory?(input: {
      conversationIdentifier?: string;
      limit: number;
    }): Promise<
      ReadonlyArray<{
        prompt: string;
        reply: string;
        createdAtIso: string;
      }>
    >;
    readInbox?(input: {
      agentInstanceIdentifier: string;
    }): Promise<
      ReadonlyArray<{
        messageIdentifier: string;
        senderAgentInstanceIdentifier: string;
        summary: string;
        receivedAtIso: string;
      }>
    >;
  };
  /** B6R-06：会话临时提升控制面（TUI/CLI 认证设置控制面；非模型工具）。 */
  sessionElevationStore?: SessionPermissionElevationStore | null;
  sessionElevationController?: SessionPermissionElevationController | null;
  sessionElevationResolver?: EffectiveSecondaryPermissionResolver | null;
  sessionShutdownCoordinator?: SessionShutdownCoordinator | null;
  sessionExporter?: CurrentPermissionConfigurationExporter | null;
  /** B6R-09：Agent 注册目录（报告来源认证；不可复用身份）。 */
  registeredAgentDirectory?: RegisteredAgentDirectory | null;
  /** B6R-09：主 Agent 报告索引（只写不唤醒；来源认证）。 */
  reportArchiveIngestor?: MainAgentReportArchiveIngestor | null;
  /**
   * UTLA §5 反馈分档（2026-12-19）：升级反馈唤醒端口。
   * 常规终态汇报（completed/done）只写报告索引，不调用本端口；
   * 升级终态（blocked/terminated）落档后调用一次——由宿主唤醒发布者循环。
   * 未装配 ⇒ 只落档不唤醒（旧行为）。端口抛错不影响落档结果。
   */
  onEscalationFeedback?: (
    event: EscalationFeedbackEvent,
  ) => void | Promise<void>;
  /**
   * 13.8（2026-12-22，完成汇报双模式）：`proactive`（默认，B 模式）= 同一主 Agent
   * 回合派生的全部子任务到达终态时唤醒主 Agent 做一次汇总回复；
   * `index-only`（A 模式）= 只写报告索引，用户下次交流时由主 Agent 按需转述。
   */
  completionReportPolicy?: "proactive" | "index-only";
  /**
   * 13.8（2026-12-22，B 模式）：同一主 Agent 回合派生的全部子任务到达终态时调用一次。
   * 未装配 ⇒ 只落档不唤醒（旧行为）。端口抛错不影响终态落盘。
   * 委派关系只存在进程内存：进程重启后不补唤醒（可接受缺口）。
   * 同一父 mission 最多触发一次（汇总回合自身不得再触发，防循环）。
   */
  onMainAgentTurnChildrenAllTerminal?: (event: {
    parentMissionIdentifier: string;
    childMissionIdentifiers: ReadonlyArray<string>;
    childOutcomes: ReadonlyArray<{
      missionIdentifier: string;
      status: "done" | "cancelled" | "blocked";
    }>;
    projectIdentifier: string | null;
    conversationIdentifier: string | null;
    mainAgentInstanceIdentifier: string | null;
    /** 父回合 summary 落盘的执行根（有值才传，供汇总回合确定性继承）。 */
    workspaceRootPath?: string;
    /** 启动恢复补扫触发的汇总（重启窗口期漏报）；提示词据此如实标注来源。 */
    isPostRestartRecovery?: boolean;
  }) => void | Promise<void>;
  /**
   * 段 2 待命-唤醒闭环：origin=agent-delegation 的待命父任务全部子任务终态时，
   * 经门面给属主 Agent 投验收回合；返回验收回合 mission 标识供登记 rollup 链接。
   */
  onAgentDelegatedChildrenAllTerminal?: (event: {
    readonly parentMissionIdentifier: string;
    readonly reviewRound: number;
    readonly ownerAgentInstanceIdentifier: string;
    readonly ownerHierarchyLevel: number;
    readonly childMissionIdentifiers: ReadonlyArray<string>;
    readonly childOutcomes: ReadonlyArray<{
      missionIdentifier: string;
      status: "done" | "cancelled" | "blocked";
      failureReason?: string | null;
    }>;
    readonly projectIdentifier: string | null;
    readonly conversationIdentifier: string | null;
    readonly workspaceRootPath?: string;
    readonly isPostRestartRecovery?: boolean;
  }) => Promise<{ readonly reviewMissionIdentifier: string | null } | void>;
  /** B6R-09：对话任务插入控制面（主 Agent 提案；本地验证来源/优先级/锚点）。 */
  conversationTaskInsertionController?: ConversationTaskInsertionController | null;
  /**
   * TOOL-GROUP-01（2026-12-13）：skill 目录与按 agent 启用控制面
   * （GUI 技能菜单读启用状态/切换；切换影响之后构造的执行面）。
   */
  skillCatalog?: ReadonlyArray<{
    readonly skillIdentifier: string;
    readonly temporaryToolCount: number;
    readonly hasPromptTrack: boolean;
  }>;
  skillActivationStore?: SkillActivationStore | null;
  setAgentEnabledSkills?: (
    agentInstanceIdentifier: string,
    enabledSkillIdentifiers: readonly string[],
  ) => Promise<void>;
  /**
   * TOOL-INDEX-01 二期（2026-12-13）：**索引式工具面**（可选；缺省 ⇒ 全量声明，
   * 行为逐字不变）。透传给 Assist/Devolve 调度器 → worker → 工具循环。
   */
  indexedToolSurface?: {
    readonly initialToolNames: readonly string[];
    readonly resolveToolName?: (name: string) => string | null;
  } | null;
  /**
   * R147（2026-11-03）：**主 Agent 自动提交任务提案**（缺省关）。
   *
   * 开启后，ponder 模式的主 Agent 输出若以 JSON 提案结尾，则由本地控制面解析并提交；
   * 解析/校验失败只升级说明，不伪造"已提交"。
   */
  isMainAgentProposalAutoSubmitEnabled?: boolean;
  /**
   * ALIGN-01-01（2026-10-28）：**稳定会话 → 主个体 → 运行**的持久映射。
   *
   * 缺省 ⇒ 不启用（历史行为逐字不变，不落任何新文件）。启用后：
   * 每条用户消息仍新建 mission，但 mission 会归到**同一会话**的**同一主个体**；
   * 运行标识与 mission 标识分开登记。会话/个体标识由存储层生成，
   * **不由本控制器按 `mission-*` 或进程 ID 派生**。
   */
  conversationIdentityStore?: ConversationIdentityStore | null;
  /**
   * ALIGN-01-01：本进程可信的**主 Agent 个体标识**（装配层给出，如
   * `application-runtime` 的 state-dir 派生 id）。仅在启用
   * `conversationIdentityStore` 时作为该会话的主个体写入映射；缺省则由存储生成。
   */
  mainAgentInstanceId?: string;
  /**
   * ALIGN-01-05（2026-10-28）：主 Agent **单条处理预算**（缺省 180 秒）。
   *
   * 只作用于"主 Agent 自己跑模型"的路径（ponder）。耗尽即中止本轮、把已知进展
   * 落库并明确回报"待补信息/待继续"；**不得伪报已派发**。
   */
  mainAgentTurnBudgetMilliseconds?: number;
  /**
   * ALIGN-01-05：超期记录落库端口（缺省 ⇒ 仅保存在内存，不落盘）。
   * 观测/落盘失败不得阻塞对话，也不得掩盖超期这一事实。
   */
  mainAgentTurnProgressPort?: (
    record: MainAgentTurnProgressRecord,
  ) => Promise<void> | void;
  /**
   * ALIGN-02-01（2026-10-28）：**权威任务序列控制面**。
   *
   * 启用后：用户任务先登记进目标次级的版本化偏序集（序列不存在则发布），
   * 再创建 mission 作为"这一次任务组执行"的投影；mission 摘要记录
   * `taskSequenceIdentifier` / `originalTaskIdentifier` 映射。
   * 缺省 ⇒ 不登记（旧行为），但也就没有权威待办来源。
   */
  taskSequenceManageController?: TaskSequenceManageController | null;
  /**
   * #2A 阶段 A（2026-12-20，UTLA）：**个体权威任务列表存储**（可选）。
   *
   * 装配后：新 mission 的三级执行默认走持久 Worker 运行器
   * （`persistentWorkerRuntime`），摘要落 `workerExecutionMode: "persistent-runner"`；
   * 旧摘要（无该字段）的恢复一律走 legacy 一次性实例路径。
   * 缺省 ⇒ 全部走 legacy（行为逐字不变）。
   */
  agentTaskSequenceStore?: AgentTaskSequenceStore | null;
  /** COORD-01-03 §2/§5：控制旁路门禁（取消/撤权后立即阻止派发）。 */
  controlBypass?: { isExecutionBlocked: (missionIdentifier: string) => boolean };
  /**
   * ALIGN-04-01（2026-10-28）：**mission 关系索引**（显式关联的权威落盘）。
   *
   * 启用后：mission 创建时把 project/conversation/主个体/任务序列/任务包/参与个体
   * 写进 `<state>/mission-relations/<missionId>.json`；重启时由
   * `hydratePersistedMissionRelations()` 读回映射（**不按昵称/路径猜**）。
   * 缺省 ⇒ 只存在内存 Map（旧行为，重启即丢）。
   */
  missionRelationIndexStore?: MissionRelationIndexStore | null;
  /**
   * ALIGN-04-02（2026-10-28）：**恢复前只读对账门禁**（可选）。
   *
   * `resumeMission` 先调用它；返回 `isAllowedToResume:false` ⇒ 拒绝续接并如实给出原因
   * （状态损坏 / 尚未完成只读对账 / 租约被其他进程持有 …）。
   * 只做只读判定：**查看历史不启动任务**，恢复必须显式调用 `resumeMission`。
   */
  missionRecoveryGate?: (missionId: string) => Promise<{
    readonly isAllowedToResume: boolean;
    readonly blockedReasons: readonly string[];
  }>;
  /**
   * GOAL-02 R4（2026-10-29）：**恢复前的目标模式对账**（可选）。
   *
   * 缺省不传 ⇒ 不参与（行为与接线前一致）。装配后：`resumeMission` 在只读恢复门禁之后、
   * 就绪分类之前调用；返回非 `resume` ⇒ **拒绝自动恢复**并给出原因（与就绪分类并列，
   * 不重跑在途组、不重复副作用）。
   */
  missionGoalResumeReconciliation?: (missionId: string) => Promise<{
    readonly outcome: "resume" | "reconcile-first" | "stay-paused";
    readonly detail: string;
    readonly evidenceGaps?: readonly string[];
  }>;
  /**
   * ALIGN-04-05（2026-10-28）：**按调用者构造的回访控制器**（节点关闭 → 回访重建）。
   *
   * 每个调用者（个体）有自己的回执冷却/预算账本，所以按 `callerAgentInstanceId` 构造；
   * 回访内容只来自该调用者可见的**关闭胶囊**，**不读全局摘要当完整历史**、
   * **不拼接全部角色日志**（由 `ContextRecallController` 的作用域与预算约束保证）。
   */
  /**
   * 清单第 ① 项收尾（2026-10-28）：**两套记账差异历史**（只读诊断）。
   *
   * 装配后：运行中插入（注入/推迟）完成时记录一条差异快照；
   * **只记录、不修复**任何一边；记录失败不影响插入结果。
   */
  taskLedgerDivergenceJournal?: TaskLedgerDivergenceJournal | null;
  contextRecallControllerFactory?: (
    callerAgentInstanceId: string,
  ) => ContextRecallController;
  /**
   * 接线缺口第 ② 项（2026-10-28）：**完成收据读取端口**。
   *
   * 收据必须来自真实本地状态；缺省为 null ⇒ 视为"没有收据"（**不补默认收据**）。
   */
  completionReceiptReader?: (
    missionIdentifier: string,
    taskIdentifier: string,
  ) => Promise<CompletionReceipt | null>;
  /**
   * 接线缺口第 ② 项：**独立完成裁决读取端口**。
   *
   * 缺省 null ⇒ 在要求收据的模式下视为"缺少独立裁决"（不确认即阻断）。
   *
   * R12（2026-10-29）：接收**已 done 任务标识列表**，由实现逐任务对齐
   * （每个任务都要有 accepted 裁决；缺任何一条 ⇒ 不通过并列出）。
   */
  completionVerdictReader?: (
    missionIdentifier: string,
    taskIdentifiers: readonly string[],
  ) => Promise<{
    readonly isAccepted: boolean;
    readonly reasons: readonly string[];
  } | null>;
  /**
   * 清单第 ⑥ 项（2026-10-28）：**目标门禁解析器**（只读观察）。
   *
   * 缺省 ⇒ 目标模式不参与派发（行为逐字不变）。提供后：每次启动/继续 mission 前
   * 调 `GoalDispatchGate.assertMissionDispatchAllowed`，结果通过
   * `onGoalDispatchVerdict` 上报；**是否真的阻断**由 `isGoalModeEnforcementEnabled` 决定。
   */
  goalDispatchGateResolver?: (missionIdentifier: string) => GoalDispatchGate | null;
  /**
   * 目标门禁是否**强制**（缺省 false）。
   *
   * false ⇒ **只观察**：判定被记录/流式输出，但派发照旧（不改变行为）；
   * true ⇒ 判定不放行时把 mission 置 blocked 并不启动调度器。
   */
  isGoalModeEnforcementEnabled?: boolean;
  /** 目标门禁判定上报（观察或强制都会调用；不含任何模型可见副作用）。 */
  onGoalDispatchVerdict?: (record: GoalDispatchVerdictRecordValue) => void;
  /**
   * 接线缺口第 ① 项（2026-10-28）：只读序列状态控制面。
   *
   * 与 `taskSequenceManageController` **共享同一 store 实例**（同一份序列文件）；
   * 用于两套记账对照（`inspectTaskLedgerAlignment`），不改变任何状态。
   */
  taskSequenceStatusController?: TaskSequenceStatusController | null;
  /**
   * RESUME-02（2026-11-07）：断点覆盖层存储（用户操作产生的状态）。
   * 缺省 ⇒ 断点查询返回空数组（不伪造断点）。
   */
  continuationBreakpointStore?: ContinuationBreakpointStore | null;
  /** RESUME-02：恢复检查点存储（判定“是否有可信检查点”）。缺省 ⇒ 一律视为无。 */
  recoveryCheckpointStore?: RecoveryCheckpointStore | null;
  /** R133：图变更通知（可选；用于目标联动：标记需重新规划并暂停）。 */
  onMissionGraphChanged?: (
    missionId: string,
    event: {
      readonly changeKind: "inject" | "remove" | "revise" | "rewire";
      readonly taskIdentifier: string;
    },
  ) => void;
  /** R132：图变更审计端口（可选；失败不阻断）。 */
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
  } | null;
  /** R124：任务映射存储（发布时自动登记整 mission 映射；可选）。 */
  missionTaskSequenceMapStore?: {
    bind(input: {
      readonly missionIdentifier: string;
      readonly sequenceIdentifier: string;
      readonly ownerAgentInstanceIdentifier: string;
      readonly missionTaskIdentifier: string;
      readonly sequenceTaskIdentifier: string;
    }): Promise<{ readonly didWrite: boolean }>;
  } | null;
  /**
   * ALIGN-02-06（2026-10-28）：运行中插入的**安全点注入端口**（可选）。
   *
   * 实现方必须保证：只在安全上下文边界注入、不改写已发出的工具调用、
   * 不重复运行组内已完成任务。缺省 ⇒ 即使判定为 `insert-now` 也保守地
   * 保留到下一组（不硬塞），并在返回结果里说明原因。
   */
  taskGroupInsertionPort?: (input: {
    readonly missionIdentifier: string;
    readonly request: RuntimeTaskInsertionRequest;
    readonly groupIdentifier: string;
  }) => Promise<boolean>;
  /**
   * ALIGN-02-02（2026-10-28）：**分解候选稿**生产器（模型背书，可选）。
   *
   * 提供时：先用它拿到候选稿，再经本地契约校验（白名单/节点数/依赖环/验收要求/
   * 工具子集）后才写入任务链；校验失败 ⇒ **显式降级**为单节点并记录原因。
   * 缺省 ⇒ 保持单节点（旧行为），摘要里如实标 `legacy-single-node`。
   */
  taskDecompositionDraftProvider?: TaskDecompositionDraftProvider | null;
  /**
   * ALIGN-02-02：必要项目摘要提供者（可选；缺省 ⇒ 规划提示词明确"无摘要"）。
   * 只提供摘要，不提供整份项目内容 —— 规划不读源文件。
   */
  projectSummaryProvider?: (input: {
    readonly projectIdentifier: string | null;
    readonly conversationIdentifier: string | null;
  }) => Promise<string | null> | string | null;
  /** B6R-09：次级持续调度循环（生产装配；ready set 派发）。 */
  secondaryDispatchLoop?: SecondaryContinuousDispatchLoop | null;
  /** B6R-09：三级生命周期控制器（阶段持久化/幂等收口）。 */
  tertiaryLifecycleController?: TertiaryAgentLifecycleController | null;
  /** B6R-09：Worker 运行时组件（个体记忆/附件/生命周期；生产装配可达）。 */
  tertiaryRuntimeComponents?: {
    individualMemoryStore: AgentIndividualMemoryStore;
    attachmentController: CrossAgentContextAttachmentController;
    lifecycleController: TertiaryAgentLifecycleController;
  } | null;
  /** T08C-07：四层路由控制面（直投/摘要/侦察/任命裁决/四级；三入口共用）。 */
  t08cRoutingFacade?: T08cRoutingFacade | null;
  /** T12-02：跨进程 mission 活动租约（可选；透传给编排运行会话）。 */
  missionLeaseStore?: MissionLeaseStore | null;
  /** V19 卡 B：deferStart/standby 模式——构造后任务执行入口未激活前 fail-closed，activate() 后放开。 */
  deferStart?: boolean;
  /** T12-02：本进程不可复用实例标识（装配租约时必填）。 */
  processInstanceId?: string;
}

export interface T08cRoutingFacade {
  directDispatchController: DirectDispatchController;
  secondarySummaryController: SecondaryUserFacingSummaryController;
  reconnaissanceController: ProjectReconnaissanceController;
  appointmentRegistry: AgentAppointmentRegistry;
  acceptanceVerdictGate: AcceptanceVerdictGate;
  quaternaryLifecycleController: QuaternaryLifecycleController;
}

export interface InFlightToolObservation {
  readonly toolName: string;
  readonly isNonIdempotent: boolean;
}

export interface InFlightMissionExecutionSnapshot {
  readonly missionIdentifier: string;
  readonly mode: string;
  readonly missionStatus: string | null;
  readonly runningTaskIds: readonly string[];
  readonly runningTaskCount: number;
  readonly activeTools: readonly InFlightToolObservation[];
  readonly activeToolNames: readonly string[];
  readonly nonIdempotentToolNames: readonly string[];
  readonly pendingPermissionToolNames: readonly string[];
  readonly hasNonIdempotentToolInFlight: boolean;
  readonly stage: "tool-execution" | "permission-wait" | "model-or-loop";
}

export interface InFlightExecutionSnapshot {
  readonly isDispatchPaused: boolean;
  readonly isRuntimeActivated: boolean;
  readonly inFlightMissionCount: number;
  readonly inFlightTaskCount: number;
  readonly nonIdempotentToolInFlightCount: number;
  readonly missions: readonly InFlightMissionExecutionSnapshot[];
}
