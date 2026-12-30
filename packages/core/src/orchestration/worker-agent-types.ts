/**
 * 三级执行 Agent 的公开类型（2026-12-30，从 worker-agent.ts 拆出）。
 *
 * 仅类型声明（无运行时代码）：WorkerOutcome / ContextNodeLifecyclePort / WorkerAgentOptions。
 * worker-agent.ts 继续重导出这些类型，既有导入路径不变。
 */
import type {
  AgentRunPromptOrigin,
  AgentRuntime,
  AgentWorkArchiveAttachment,
  AgentWorkArchiveEntry,
  FeedbackTransportPort,
  TaskDependencyNode,
  ToolDescriptor,
  ToolPort,
} from "../core/types.js";
import type { AgentIdentityProfile } from "./agent-identity-profile.js";
import type { CompletionReceipt } from "./completion-receipt.js";
import type { ContextPromptProvider } from "./context-prompt-assembler.js";
import type { CoordinationContextDeliveryPort } from "./coordination-context-delivery.js";
import type { ToolFailureCounter } from "./failure-counter.js";
import type { RunHistoryStore } from "./run-history-store.js";
import type {
  GuidanceSafePointPort,
  ToolLoopDiagnosticFailureSink,
  ToolLoopProgressGuardPort,
  ToolLoopPerfSampleSink,
} from "../runtime/tool-loop.js";
import type {
  ToolDocumentationRecallInjector,
  ToolGroupDocumentation,
} from "../tools/tool-documentation-recall.js";
import type { ToolPublicDocumentationRegistryEntry } from "../tools/tool-public-documentation-registry.js";

export type WorkerOutcome =
  | {
      outcome: "success";
      summary: string;
      resultLocation: string | null;
      /** ALIGN-03-03：可核对的本地完成收据（字段全部来自真实状态）。 */
      completionReceipt?: CompletionReceipt;
    }
  | {
      outcome: "failure";
      toolName: string | null;
      failureReason: string;
      stateSummary: string;
      /**
       * R85（2026-10-31）：**结构化失败码**（来自工具结果的 errorCode）。
       *
       * 用于把"治理停止"（如 `tool-budget-exhausted`）与普通任务失败区分开。
       */
      failureCode?: string;
    }
  | {
      outcome: "ambiguous";
      unclearPoints: string[];
      requestedInformation: string;
    }
  | {
      /**
       * V3-#4（2026-12-20）：模型如实声明任务阻塞、且存在**本地受阻证据**
       * （尝试过写类工具但一次都没成功）时的明确闭合结局。
       *
       * 不进入失败重试链（重试改变不了"全部被拒"的事实），由编排层置
       * blocked 并升级，交由人工/上级处理。无证据的阻塞声明仍按门禁失败处理
       * （防偷懒逃逸：Agent 不能仅凭自报阻塞结案）。
       */
      outcome: "blocked";
      blockReason: string;
    }
  | {
      outcome: "permission-ask";
      toolName: string;
      argumentsJson: string;
      explanation: string;
    }
  | { outcome: "cancelled" };

export interface ContextNodeLifecyclePort {
  completeTaskNode(input: {
    ownerAgentInstanceId: string;
    missionId: string;
    taskIdentifier: string;
    taskDescription: string;
    summaryText: string;
    modeKey: string;
  }): Promise<unknown>;
}

export interface WorkerAgentOptions {
  /**
   * EVENT-01（2026-10-24）：生产事件源钩子（可选；缺省 ⇒ 不产生事故）。
   * 观测/落盘失败不得阻塞业务。
   */
  eventSourceHooks?: {
    onToolFailed?(toolName: string, failureReason: string): void;
    onProviderFailure?(detail: string): void;
  };
  agentInstanceId: string;
  missionId: string;
  task: TaskDependencyNode;
  /**
   * COMM-ENVELOPE P2（2026-12-17）：任务正文的**事实来源**（来自 mission origin）。
   * 委派 mission ⇒ 提供方 user 消息加来源头「来自上级 Agent…任务派发」；
   * 缺省 ⇒ 按用户直发（原文，与旧行为一致）。
   */
  promptOrigin?: AgentRunPromptOrigin;
  /** ADR-0209 C7：中心任务只读上下文块（可选）。 */
  centralTaskContext?: string;
  /** D4（2026-11-23）：派发时的任务链 revision（与执行尝试一起盖章）。缺省 ⇒ 不盖（消费端视为不可验证）。 */
  taskRevision?: number;
  runtime: AgentRuntime;
  /** T07D-R2-03：暴露给 Provider 的工具子集描述符（默认空 = 不暴露工具）。 */
  availableToolDescriptors?: ToolDescriptor[];
  /**
   * TOOL-INDEX-01 二期（2026-12-13）：**索引式工具面**（可选；缺省 ⇒ 全量声明）。
   * 开启后首轮只声明 initialToolNames 常驻集，其余候选经 searchTools/describeTools
   * 按需激活；权限面不变（未激活但允许的调用返回 tool-not-loaded 引导，不执行）。
   */
  indexedToolSurface?: {
    readonly initialToolNames: readonly string[];
    readonly resolveToolName?: (name: string) => string | null;
  };
  /** WORKWINDOW-01-02（2026-10-20）：工具执行前门禁（可选；缺省 ⇒ 不门禁）。 */
  workWindowGate?: (input: {
    toolName?: string;
    gatePoint: "model" | "tool-execution";
  }) => Promise<
    | { readonly kind: "allow"; readonly reason: string }
    | {
        readonly kind: "deny";
        readonly reasonCode: string;
        readonly reason: string;
        readonly activePauseReasonKinds?: ReadonlyArray<string>;
      }
  >;
  /** T07D-R2-03：Provider 运行时必须给出本地完成控制事件才允许结案。 */
  requireCompletionEvent?: boolean;
  /**
   * 产物对账的工作区根（缺省 `process.cwd()`）。
   * 用于"本 AGENT 成功写入过的路径必须真实存在才允许结案"（2026-10-02）。
   */
  artifactWorkspaceRootPath?: string;
  /** T09A-R1-01：上下文提示词装配（全局相关选择 + 局部活跃前沿）。 */
  contextPromptProvider?: ContextPromptProvider;
  /**
   * COORD-01-03 §5（审查报告 P1 第二步）：**协调上下文投递端口**。
   *
   * 提供时，本轮请求会携带"已准入但未投递"的协调消息正文；
   * 请求提交后才把它们标成 delivered（缺省不携带、不标记）。
   */
  coordinationContextDeliveryPort?: CoordinationContextDeliveryPort;
  /** P1-3 要求 7：协调上下文单轮最大字符预算（缺省 4000）。 */
  coordinationContextMaximumCharacterCount?: number;
  /**
   * 任务简报（2026-11-17）：**声明过的依赖**的内容。
   *
   * 只由上层按 `task.dependsOn` 取（不递归、不自动召回）；缺省 ⇒ 简报标注「无可用描述」。
   */
  dependencyBriefings?: ReadonlyArray<{
    readonly taskIdentifier: string;
    readonly description: string | null;
    readonly status: string;
  }>;
  /** 任务简报最大字符预算（缺省 4000；超预算阻塞，不截断）。 */
  taskBriefingMaximumCharacterCount?: number;
  /** GUIDE-01-04：运行中指导安全点端口（缺省表示该 worker 不接受运行中指导）。 */
  guidanceSafePointPort?: GuidanceSafePointPort;
  /** T09A-R1-03：任务完成后的上下文节点收口（建立/验证/关闭/胶囊/核验任务）。 */
  contextNodeLifecycle?: ContextNodeLifecyclePort | null;
  /** T09A-R1-03：当前模式（人工验收策略来源）。 */
  contextLifecycleModeKey?: string;
  /**
   * PERF-01-02 采集（2026-11-08，第 83 轮）：性能样本 sink。
   *
   * **由编排层构造**（身份/任务由它在闭包里补齐），本层只负责转交给工具循环。
   * 缺省 ⇒ 不采集（与既有"可选能力"口径一致）。
   */
  perfSampleSink?: ToolLoopPerfSampleSink;
  /**
   * HISTORY-01-02（2026-10-18 第 41 轮）：运行历史存储。
   *
   * 由装配层构造并经 `workerFactories` 透传；**缺省 ⇒ 不记录**（不改变既有行为）。
   */
  runHistoryStore?: RunHistoryStore | null;
  /** 显式对话模式（仅当没有任何工具调用/产物时才豁免完成事件）。 */
  isConversationMode?: boolean;
  /** 2026-12-02：对话提示词使用的真实身份（缺省不注入身份细节）。 */
  agentIdentityProfile?: AgentIdentityProfile;
  /** 早停续跑时附在任务提示末尾的上一轮诊断与纠偏指令（缺省 ⇒ 原任务提示不变）。 */
  resumeCorrectionDirective?: string;
  /** 完成门禁失败回调（orchestrator 据此把 mission 如实置 blocked）。 */
  onCompletionGateFailure?: (failureReason: string) => void;
  /**
   * DIAG-01 采集（2026-11-08，第 85 轮）：诊断失败事件 sink。
   * 同样**由编排层构造**（身份/任务在闭包里补齐），本层只转交工具循环；缺省 ⇒ 不采集。
   */
  diagnosticEventSink?: ToolLoopDiagnosticFailureSink;
  /** G2（第 130 轮）：活锁/循环守卫端口（缺省 ⇒ 不启用守卫）。 */
  progressGuardPort?: ToolLoopProgressGuardPort;
  /**
   * G5（2026-11-08 第 200 轮）：**早停检测回调**（可选）。
   *
   * 工具循环在「以 error 收尾、已产出文本、无合法完成事件」时上报；
   * 本层只**透传**，是否续跑由编排层决定（有界 + 取检查点）。**缺省不提供 ⇒ 行为不变**。
   */
  /** G3b（第 217 轮）：**成功工具输出回调**（可选；缺省 ⇒ 不采集）。 */
  onToolSucceeded?: (toolName: string, outputText: string, argumentsJson?: string) => void;
  /**
   * G4（2026-11-08 第 271 轮）：**工具说明注入**（可选）。
   *
   * 由上层提供已构造好的注入器与工具组公开用法：首次 ⇒ 完整用法；
   * 同一 revision 后续 ⇒ **只追加固定提醒**（`ASTARRAY_TOOL_HELP_REQUEST_V1`）。
   * **未提供 ⇒ 完全不执行**（提示词逐字不变）。
   */
  /** G4（第 290 轮）：注入原料之一 —— 工具公开用法登记（缺省 ⇒ 不注入）。 */
  toolDocumentationRegistry?: Record<string, ToolPublicDocumentationRegistryEntry>;
  /** G4（第 290 轮）：注入原料之二 —— 注入器（缺省 ⇒ 不注入）。 */
  toolDocumentationInjector?: ToolDocumentationRecallInjector | null;
  toolDocumentationInjection?: {
    injector: ToolDocumentationRecallInjector;
    documentation: ToolGroupDocumentation;
  } | null;
  onEarlyStopDetected?: (observation: {
    producedTextLength: number;
    iterationCount: number;
    outcomeDetail: string;
  }) => void;
  toolPort: ToolPort;
  failureCounter: ToolFailureCounter;
  feedbackTransport: FeedbackTransportPort;
  maxLoopIterations: number;
  /** 权限询问说明生成器（为什么需要该工具）。 */
  buildPermissionExplanation: (toolName: string, argumentsJson?: string) => string;
  /** T05A：本 Agent 的独立工作存档（可选，缺失时跳过存档）。 */
  workArchiveStore?: {
    appendEntry(input: {
      missionId: string;
      agentInstanceId: string;
      agentRole: "secondary" | "tertiary";
      entry: Omit<AgentWorkArchiveEntry, "archiveEntryId" | "recordedAtIso">;
    }): Promise<unknown>;
  } | null;
  /** T05A：上级选择性附加的存档上下文列表（按属主，默认不注入完整存档）。 */
  archiveAttachments?: AgentWorkArchiveAttachment[];
  /**
   * 跨运行必需写操作契约（2026-10-02，T07D-R2-04 正向闭环修复）。
   *
   * 任务曾因权限询问被打断、且这些写类工具**至今从未成功**时，由调度侧在
   * 重跑时传入。完成门禁据此要求它们**在本次运行中成功执行**，
   * 否则不得以"本次没请求该工具"为由结案（此前只覆盖单次运行，重跑即可绕过）。
   */
  requiredMutatingToolNames?: readonly string[];
  /**
   * G3a（B 路线，2026-11-08 第 171 轮）：**必需工具**（可含**非变更类**，如 `factVerification`）。
   *
   * 与 `requiredMutatingToolNames` **相互独立**：后者绑定"变更类 + 跨运行（因权限询问被打断）"契约；
   * 把非变更工具塞进去会让要求**永远无法满足**（第 136／139 轮两次实测的过度拦截）。
   */
  requiredToolNames?: readonly string[];
  /** G3b（第 218 轮）：高严谨任务**必须产出合格证据包**（缺省关 ⇒ 行为不变）。 */
  isHighRigorEvidenceRequired?: boolean;
}
