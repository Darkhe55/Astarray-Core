/**
 * 三级执行 Agent（T08）。
 * 仅执行分配任务；异常/模糊/完成/权限请求均通过反馈工具上报后待机；
 * 不得自主扩大任务或静默放弃。
 */
import { createHash, randomUUID } from "node:crypto";

import type {
  AgentRunPromptOrigin,
  AgentRuntime,
  AgentWorkArchiveAttachment,
  AgentWorkArchiveEntry,
  FeedbackMessage,
  FeedbackTransportPort,
  TaskDependencyNode,
  ToolDescriptor,
  ToolPort,
} from "../core/types.js";
import { CompletionControlParser, TASK_COMPLETION_MARKER } from "../core/completion-protocol.js";
import {
  extractArtifactPathFromToolCall,
  verifyArtifactExistence,
} from "./artifact-verification.js";
import { DomainError } from "../core/errors.js";
// ALIGN-03-03（2026-10-28）：完成收据（真实工具调用数/落盘产物/完成事件校验结果）。
import { buildCompletionReceipt } from "./completion-receipt.js";
import {
  formatCoordinationContextBlock,
  selectCoordinationContextEntries,
} from "./coordination-context-delivery.js";
import { buildTaskBriefing } from "./task-briefing.js";
import type { CoordinationContextDeliveryPort } from "./coordination-context-delivery.js";
import type { CompletionReceipt } from "./completion-receipt.js";
// COMM-01-02（2026-10-25）：反馈默认走**任务发布者的反向通道**（不再按上下级/硬编码推断）。
import { resolveFeedbackRecipient } from "./task-publisher-feedback-route.js";
import type { ContextPromptProvider } from "./context-prompt-assembler.js";
import { EvidenceCompletionGate } from "../tools/evidence-completion-gate.js";
import type { EvidenceBundle } from "../core/types.js";
// G4（2026-11-08 第 271 轮）：工具说明注入（首次完整用法 / 后续固定提醒）。
import { buildReminderText } from "../tools/tool-documentation-recall.js";
import type {
  ToolDocumentationRecallInjector,
  ToolGroupDocumentation,
} from "../tools/tool-documentation-recall.js";
import { buildToolPublicDocumentation } from "../tools/tool-public-documentation-registry.js";
import type { ToolPublicDocumentationRegistryEntry } from "../tools/tool-public-documentation-registry.js";
import { buildFullDocumentation } from "../tools/tool-documentation-recall.js";
import { renderToolGroupDocumentation } from "../tools/tool-documentation-renderer.js";
import { runToolLoop } from "../runtime/tool-loop.js";
import { isProviderContextOverflowError } from "../runtime/provider-failure.js";
import { PROVIDER_OUTPUT_TRUNCATED_DETAIL_MARKER } from "../runtime/openai-compatible-runtime.js";
import type { RunHistoryStore } from "./run-history-store.js";
import type {
  GuidanceSafePointPort,
  ToolLoopDiagnosticFailureSink,
  ToolLoopProgressGuardPort,
  ToolLoopPerfSampleSink,
} from "../runtime/tool-loop.js";
import type { ToolFailureCounter } from "./failure-counter.js";
import type { AgentIdentityProfile } from "./agent-identity-profile.js";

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

/**
 * V3-#4（2026-12-20）：完成门禁裁决。
 * - `ok`：门禁通过；
 * - `gate-failure`：门禁失败（按失败结局处理，可触发协议重试/早停续跑）；
 * - `blocked`：模型声明阻塞——**是否采信由调用方按本地受阻证据裁决**
 *   （尝试过写类工具但一次都没成功 ⇒ 采信；否则按门禁失败处理，防偷懒逃逸）。
 */
type CompletionGateVerdict =
  | { kind: "ok" }
  | { kind: "gate-failure"; reason: string }
  | { kind: "blocked"; reason: string };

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

/**
 * 会改变本地状态（工作区/备份）的工具：一旦本轮未成功，就不得仅凭文本声明结案
 * （E2E-01-02 缺口 2：完成事件必须与真实工具结果对账）。
 */
const MUTATING_TOOL_NAMES = new Set([
  "createProjectFile",
  "replaceFileContent",
  "writeFileTemporary",
  "backupVault",
  "deleteBackup",
]);

export class WorkerAgent {
  private readonly cancellationController = new AbortController();
  private readonly toolCallsByCallId = new Map<string, string>();
  private lastToolCall: { toolName: string; argumentsJson: string } | null = null;
  /** R85：最近一次工具失败的 errorCode（用于结构化失败码，成功后清空）。 */
  private lastToolFailureCode: string | null = null;
  /** V19 排空可观测性：正在执行中的工具（callId → toolName；toolCallFinished 即移除）。 */
  private readonly activeToolNamesByCallId = new Map<string, string>();
  private pendingPermissionToolName: string | null = null;
  /** V18 P1：最近一次「未登记执行环境」证据；成功执行 processExecution 后清除。 */
  private environmentProposalBlockReason: string | null = null;
  private readonly outputTextChunks: string[] = [];
  /** 2026-12-02：Provider 返回的推理/思考增量（与最终回复分开）。 */
  private readonly reasoningTextChunks: string[] = [];
  /** 本轮尚未被同工具成功调用覆盖的写操作失败。 */
  private readonly unresolvedMutatingToolFailures = new Set<string>();
  /**
   * 本 AGENT 通过写类工具调用**成功**写入过的路径（本地确定性事实）。
   * 结案前必须逐条确认仍然存在；缺失即拒绝结案（验收缺失不得结案）。
   */
  private readonly persistedArtifactPaths = new Set<string>();
  /** 本 AGENT 成功执行过的写类工具（用于"必需操作是否真的执行过"的完成门禁）。 */
  private readonly successfullyExecutedMutatingTools = new Set<string>();
  /**
   * G3（2026-11-08，第 138 轮）：**所有**成功执行过的工具名（含**非变更类**，如 `factVerification`）。
   *
   * 为什么需要它：`successfullyExecutedMutatingTools` 只在 `MUTATING_TOOL_NAMES` 命中时写入
   * （`mutationKind: "none"` 的工具永远进不去）⇒ 若"必需工具"判定只查那个集合，
   * 高严谨任务会**永远无法结案**（第 136 轮实测的过度拦截）。
   */
  private readonly successfullyExecutedRequiredTools = new Set<string>();
  /** G3b（第 218 轮）：最近一次 `factVerification` 的完整输出（供证据包门禁）。 */
  private capturedFactVerificationOutput: string | null = null;
  /** 本 AGENT **尝试过**的写类工具（含被门禁拦下、执行失败的调用）。 */
  private readonly attemptedMutatingTools = new Set<string>();
  /** P5：同一 Agent 只允许一次上下文溢出降级重试。 */
  private hasRetriedContextOverflow = false;

  /** G3b（第 218 轮）：把捕获输出解析为证据包（形状不符 ⇒ null）。 */
  private parseCapturedEvidenceBundle(): EvidenceBundle | null {
    if (this.capturedFactVerificationOutput === null) return null;
    try {
      const parsed = JSON.parse(this.capturedFactVerificationOutput) as Record<string, unknown>;
      if (typeof parsed["claimIdentifier"] !== "string" || !Array.isArray(parsed["entries"])) {
        return null;
      }
      return {
        claimIdentifier: parsed["claimIdentifier"],
        entries: parsed["entries"],
        relation: typeof parsed["relation"] === "string" ? parsed["relation"] : "unknown",
      } as unknown as EvidenceBundle;
    } catch {
      return null;
    }
  }

  constructor(private readonly options: WorkerAgentOptions) {
    if (process.env.ASTARRAY_TRACE_COMPLETION === "1") {
      process.stderr.write(
        `[WCOMP] task=${this.options.task.id} requireCompletionEvent=${String(this.options.requireCompletionEvent)} conversation=${String(this.options.isConversationMode === true)}\n`,
      );
    }
  }

  cancel(): void {
    this.cancellationController.abort();
  }

  /**
   * T07D-R2-03：本地完成门禁——必须解析出声明本任务的版本化完成事件。
   *
   * V3-#4：返回值从「失败原因 / null」改为判别联合——
   * 模型声明阻塞（`ASTARRAY_TASK_BLOCKED_V1`）单独成一支，
   * 是否采信由调用方按本地受阻证据裁决（防偷懒：无证据 ⇒ 仍算门禁失败）。
   */
  private verifyCompletionControlEvent(): CompletionGateVerdict {
    const parser = new CompletionControlParser();
    const parsed = parser.parseTextOutput({
      finalOutputText: this.outputTextChunks.join(""),
      markerGracePeriodLines: 1,
    });
    if (parsed.kind === "blocked") {
      return { kind: "blocked", reason: parsed.event.blockReason };
    }
    if (parsed.kind !== "completion") {
      return {
        kind: "gate-failure",
        reason: "缺少 ASTARRAY_TASK_COMPLETION_V1 完成控制事件（本地完成门禁未通过）",
      };
    }
    if (!parsed.event.completedTaskIdentifiers.includes(this.options.task.id)) {
      return {
        kind: "gate-failure",
        reason: "完成事件未声明本任务: " + this.options.task.id,
      };
    }
    // 产物对账（2026-10-02）：本 AGENT 成功写入过的路径 + 完成事件显式声明的产物，
    // 必须真实存在；否则属"验收缺失"，不得结案。
    const declaredArtifacts = parsed.event.declaredArtifacts ?? [];
    const artifactEvidence = verifyArtifactExistence({
      artifactPaths: [...this.persistedArtifactPaths, ...declaredArtifacts],
      workspaceRootPath: this.options.artifactWorkspaceRootPath ?? process.cwd(),
    });
    const failedArtifactGates = artifactEvidence.filter((evidence) => !evidence.passed);
    if (failedArtifactGates.length > 0) {
      return {
        kind: "gate-failure",
        reason:
          "完成声明与本地产物不一致：以下产物不存在（验收缺失，不得结案）——" +
          failedArtifactGates.map((evidence) => evidence.gateName).join("；"),
      };
    }
    /**
     * 必需操作是否真的执行过（2026-10-02 阻断项修复）：
     * **确实尝试过写类工具、但一次都没成功**时不得结案——
     * 否则"工具被门禁拦下却声称完成"会结案 done（真实 CLI 实测缺陷）。
     * 只读任务从不尝试写工具，因此不受此规则影响。
     */
    const hasAttemptedMutatingTool = [...this.attemptedMutatingTools].length > 0;
    if (hasAttemptedMutatingTool && this.successfullyExecutedMutatingTools.size === 0) {
      return {
        kind: "gate-failure",
        reason:
          "必需操作未成功执行：本次尝试过的写类工具（" +
          [...this.attemptedMutatingTools].join("、") +
          "）从未成功执行（验收缺失，不得以文本声明结案）",
      };
    }
    /**
     * 跨运行必需写操作契约（2026-10-02，T07D-R2-04 正向闭环修复）：
     * 该任务此前曾因权限询问被打断，而这些写类工具**至今从未成功**。
     * 即使本次运行根本没有请求它们（模型可能直接宣称完成），也不得结案——
     * 否则"授权后续跑 → 不再请求工具 → 假 done"会绕过上面的单次运行规则。
     */
    /**
     * G3a（B 路线，第 171 轮）：**必需工具**检查（独立于下面的"变更类 + 跨运行"契约）。
     *
     * 判定依据是 `successfullyExecutedRequiredTools`（**所有**成功工具，含非变更类）；
     * 缺省未配置 `requiredToolNames` ⇒ 本段恒不触发 ⇒ **行为不变**。
     */
    /** G3b（第 218 轮）：**证据包内容门禁**（缺省关 ⇒ 不执行）。 */
    if (this.options.isHighRigorEvidenceRequired === true) {
      /**
       * 2026-11-08 第 223 轮修正：此前把 `requiredClaimIdentifier` 写死成 `"default-claim"`，
       * 而工具侧主张由模型在参数里给出 ⇒ **任何真实证据包都不可能通过**（门禁成了"恒拒绝"）。
       * 现改为使用**证据包自身的主张**（主张一致性检查因此退化为自洽；
       * 条目/来源正文/`unavailable` 三项检查仍生效）。后续可从任务注入精确主张。
       */
      const capturedBundle = this.parseCapturedEvidenceBundle();
      const evidenceGateResult = new EvidenceCompletionGate().evaluateEvidenceBundle(
        capturedBundle,
        { requiredClaimIdentifier: capturedBundle?.claimIdentifier ?? "", requireSourceText: true },
      );
      if (!evidenceGateResult.isPassable) {
        return {
          kind: "gate-failure",
          reason:
            "高严谨任务证据包不合格（纯推理/缺来源不足，不得结案）：" +
            evidenceGateResult.unmetRequirements.join("；"),
        };
      }
    }

    const requiredToolNamesNotYetSucceeded = (this.options.requiredToolNames ?? []).filter(
      (toolName) => !this.successfullyExecutedRequiredTools.has(toolName),
    );
    if (requiredToolNamesNotYetSucceeded.length > 0) {
      return {
        kind: "gate-failure",
        reason:
          "必需操作未成功执行：本次运行从未成功调用以下工具（" +
          requiredToolNamesNotYetSucceeded.join("、") +
          "）（验收缺失，不得以文本声明结案）",
      };
    }
    const requiredNotYetSucceeded = (this.options.requiredMutatingToolNames ?? [])
      .filter((toolName) => !this.successfullyExecutedRequiredTools.has(toolName));
    if (requiredNotYetSucceeded.length > 0) {
      return {
        kind: "gate-failure",
        reason:
          "必需操作未成功执行：本任务此前因权限询问被打断、且以下必需工具至今从未成功（" +
          requiredNotYetSucceeded.join("、") +
          "）（验收缺失，不得以文本声明结案）",
      };
    }
    return { kind: "ok" };
  }

  async run(): Promise<WorkerOutcome> {
    try {
      return await this.runOnce(false);
    } catch (error) {
      /**
       * P5：只在“还没有收到模型文本、也没有执行任何工具”时做一次降级重试。
       * 已产生副作用或已输出内容时不重跑，避免重复工具调用/重复消息。
       */
      if (
        !this.hasRetriedContextOverflow &&
        isProviderContextOverflowError(error) &&
        this.toolCallsByCallId.size === 0 &&
        this.outputTextChunks.length === 0
      ) {
        this.hasRetriedContextOverflow = true;
        return await this.runOnce(true);
      }
      throw error;
    }
  }

  private async runOnce(isContextOverflowRetry: boolean): Promise<WorkerOutcome> {
    const { feedbackTransport } = this.options;
    if (!isContextOverflowRetry) {
      feedbackTransport.setAgentStatus(this.options.agentInstanceId, "busy");
      await this.appendArchiveEntry("assignment", `开始执行任务 ${this.options.task.id}`);
    }
    let finalReason: WorkerOutcome = { outcome: "cancelled" };
    const toolFailureThresholdHit = new Set<string>();

    let systemPrompt = buildWorkerSystemPrompt(
      this.options.task,
      this.options.archiveAttachments ?? [],
      {
        isConversationMode: this.options.isConversationMode === true,
        ...(this.options.agentIdentityProfile === undefined
          ? {}
          : { agentIdentityProfile: this.options.agentIdentityProfile }),
        ...(this.options.centralTaskContext === undefined
          ? {}
          : { centralTaskContext: this.options.centralTaskContext }),
      },
    );
    /**
     * TOOL-INDEX-01 二期：索引式工具面的提示侧。模型必须先知道"工具按需加载"，
     * 否则会把未声明的工具当作不存在（真实实测等价于工具消失）。
     */
    if (this.options.indexedToolSurface !== undefined) {
      systemPrompt +=
        "\n\n工具面为索引式：当前只声明少量常驻工具。需要其它工具时，先用 searchTools " +
        "检索、再用 describeTools 加载，加载成功后即可直接调用该工具。";
    }
    // 工具面非空时明示协议硬约束：正文里的 XML 伪调用不会被执行（V14 实测弱模型踩坑）。
    if ((this.options.availableToolDescriptors?.length ?? 0) > 0) {
      systemPrompt +=
        "\n\n【工具调用硬约束】工具调用必须经 tool_calls 协议发起；严禁在正文输出 XML/伪代码形式的工具调用（如 <readFile>...</readFile>），那种文本不会被执行。";
    }
    /**
     * T07D-R2-03 完成控制协议的**提示侧**（2026-10-02 实测补齐）。
     *
     * 此前 `requireCompletionEvent` 只用于**本地门禁**（见本文件 `缺少 ASTARRAY_TASK_COMPLETION_V1…`），
     * 协议格式从未告知模型 —— 真实 Provider 实测下模型无论答得对不对都会被门禁拦下，
     * 表现为任务必然 blocked。现按 `completion-protocol.ts` 的冻结格式注入末行要求。
     */
    if (this.options.requireCompletionEvent === true) {
      /**
       * 载荷必须**逐字段符合** `taskCompletionEventV1Schema`，否则解析器返回 none、门禁拒绝
       * （早期版本注入了字段名不符的示例，模型照做也会被拒 —— 真实实测踩到）。
       * 门禁实际只使用 `completedTaskIdentifiers` 与 `declaredArtifacts`，
       * 但 schema 要求其余字段存在，故一并给出可解析的占位值。
       */
      const completionEventPayload = {
        taskExecutionId: "local-execution-" + this.options.task.id,
        completionAttemptId: "attempt-1",
        completedTaskIdentifiers: [this.options.task.id],
        claimedStatus: "complete",
        taskSequenceRevision: 0,
        declaredArtifacts: [],
      };
      systemPrompt +=
        "\n\n【完成控制事件】本任务必须以版本化完成控制事件收口，否则本地完成门禁会拒绝结案。" +
        "请在**最终回复的最后一行**单独输出下面这一行（前缀 + 空格 + JSON，不得放进代码块，其后不得再有内容）：" +
        "\n" +
        TASK_COMPLETION_MARKER +
        " " +
        JSON.stringify(completionEventPayload) +
        "\n若任务实际写入过产物，请把真实产物相对路径填入 declaredArtifacts（只读任务保持空数组）。" +
        "未完成任务时**不要**输出该事件，应如实说明阻塞原因。";
    }
    /**
     * 跨运行必需操作契约的**提示侧**（2026-10-02 T07D-R2-04）：
     * 让重跑知道"上次因权限被打断、本次必须真正执行这些工具"，
     * 而不是把重跑当成一次全新任务（此前正是这样导致直接声称完成）。
     */
    const requiredMutatingToolNames = this.options.requiredMutatingToolNames ?? [];
    if (requiredMutatingToolNames.length > 0) {
      systemPrompt +=
        "\n\n【续跑约束】本任务此前因权限询问被打断，以下工具**本次必须真正执行成功**，" +
        "不得仅以文本声明完成：" +
        requiredMutatingToolNames.join("、") +
        "。如仍被拒绝，请如实上报阻塞，不要声称已完成。";
    }
    /**
     * 工具说明注入（G4，第 271 轮）：首次给**完整公开用法**，同 revision 后续**只给固定提醒**。
     *
     * 未提供注入器 ⇒ 整段不执行（提示词逐字不变）。注入失败 ⇒ 记录原因并**继续**（说明缺失
     * 不得让任务无法开始，但也不得静默——回执/注入由上层负责可观测性）。
     */
    /**
     * G4（第 290 轮，§31.5）：**本类自建**工具说明注入。
     *
     * 原料（登记表 + 注入器）由上层透传；描述符用**本实例**的 `availableToolDescriptors`
     * （此处一定已装配，而编排器的 `buildWorkerAgent` 时机过早）。
     *
     * - 只对**已登记**的工具构成注入组（组内仍为完整公开用法）；
     * - 完整用法送达后**必须** `recordDelivery`，否则同 revision 会重复全文注入；
     * - 任何异常都吞掉：说明注入失败不得阻塞任务。
     */
    const toolDocumentationRegistry = this.options.toolDocumentationRegistry;
    const toolDocumentationInjector = this.options.toolDocumentationInjector;
    if (
      toolDocumentationRegistry !== undefined &&
      toolDocumentationInjector !== null &&
      toolDocumentationInjector !== undefined
    ) {
      try {
        const registeredTools = (this.options.availableToolDescriptors ?? [])
          .filter((descriptor) => toolDocumentationRegistry[descriptor.name] !== undefined)
          .map((descriptor) =>
            buildToolPublicDocumentation({
              descriptor,
              registryEntry: toolDocumentationRegistry[descriptor.name],
            }),
          );
        if (registeredTools.length > 0) {
          const documentation = buildFullDocumentation({
            toolGroupIdentifier: "assigned-tools",
            toolGroupRevision: 1,
            assignedTools: registeredTools,
          });
          const injection = await toolDocumentationInjector.planInjection({
            agentInstanceId: this.options.agentInstanceId,
            documentation,
            isDeltaProvenComplete: true,
          });
          if (injection.kind === "subsequent-reminder") {
            systemPrompt += "\n\n" + buildReminderText();
          } else {
            systemPrompt += "\n\n" + renderToolGroupDocumentation(documentation);
            await toolDocumentationInjector.recordDelivery({
              agentInstanceId: this.options.agentInstanceId,
              documentation,
            });
          }
        }
      } catch {
        // 说明注入失败不得阻塞任务
      }
    }

    const contextPromptProvider = this.options.contextPromptProvider;
    if (contextPromptProvider !== undefined) {
      const assembledContext = await contextPromptProvider({
        missionId: this.options.missionId,
        agentInstanceId: this.options.agentInstanceId,
        task: this.options.task,
        phase: isContextOverflowRetry ? "recall" : "execution",
      });
      if (assembledContext.unsatisfiedNecessaryConditionIdentifiers.length > 0) {
        throw new DomainError(
          "context-mandatory-constraint-missing",
          "缺少必要上下文约束，阻塞而非静默执行: " +
            assembledContext.unsatisfiedNecessaryConditionIdentifiers.join(", "),
        );
      }
      systemPrompt = assembledContext.promptText + "\n\n" + systemPrompt;
    }

    /**
     * COORD-01-03 §5（审查报告 P1 第二步）：把**已准入但未投递**的协调消息正文放进本轮回合。
     *
     * - 只取该个体自己的邮箱里 `contextDeliveryState === "pending"` 的消息；
     * - 区块带来源/任务/消息标识，并明确标注"待处理"而不是"已完成事实"；
     * - 投递标记在**请求提交之后**才写（见下方 `markDelivered`）。
     */
    /**
     * 任务简报（2026-11-17）：把**必需内容**确定性放进提示词。
     *
     * 缺字段写「未声明」、依赖只列声明过的、超预算阻塞——三条都不允许"看起来完整"。
     */
    const taskBriefing = buildTaskBriefing({
      task: {
        id: this.options.task.id,
        description: this.options.task.description,
        taskType: this.options.task.taskType,
        toolNames: this.options.task.toolNames ?? [],
        acceptanceCriteria: this.options.task.acceptanceCriteria ?? null,
        dependsOn: this.options.task.dependsOn ?? [],
        sourceSequenceTaskIdentifier:
          (this.options.task as { sourceSequenceTaskIdentifier?: string })
            .sourceSequenceTaskIdentifier ?? null,
      },
      dependencies: this.options.dependencyBriefings ?? [],
      maximumCharacterCount: this.options.taskBriefingMaximumCharacterCount ?? 4_000,
    });
    if (taskBriefing.budget.kind !== "fits") {
      throw new DomainError(
        "task-briefing-budget-exceeded",
        `任务简报超预算（${String(taskBriefing.budget.characterCount)} > ${String(
          taskBriefing.budget.maximumCharacterCount,
        )}）：不截断，需拆分任务或放宽预算`,
      );
    }
    systemPrompt = taskBriefing.text + "\n\n" + systemPrompt;

    const coordinationContextDeliveryPort = this.options.coordinationContextDeliveryPort;
    const coordinationRecipientId = `agent:${this.options.agentInstanceId}`;
    let deliveredCoordinationMessageIdentifiers: readonly string[] = [];
    if (coordinationContextDeliveryPort !== undefined) {
      const pendingCoordinationEntries = await coordinationContextDeliveryPort.collectPending({
        recipientId: coordinationRecipientId,
      });
      if (pendingCoordinationEntries.length > 0) {
        /**
         * P1-3 要求 7：**只携带放得下的消息**；未进入请求的继续等待，不批量确认。
         */
        const selection = selectCoordinationContextEntries({
          entries: pendingCoordinationEntries,
          maximumCharacterCount: this.options.coordinationContextMaximumCharacterCount ?? 4000,
        });
        const coordinationBlock = formatCoordinationContextBlock(selection.includedEntries);
        if (coordinationBlock !== "") {
          systemPrompt = coordinationBlock + "\n\n" + systemPrompt;
          deliveredCoordinationMessageIdentifiers = selection.includedEntries.map(
            (entry) => entry.messageIdentifier,
          );
        }
      }
    }

    /** P1-3：这两个标志必须在调用工具循环**之前**声明（提交回调会在循环内部触发）。 */
    /**
     * WIRING-04-02：**一次请求一份回执**（不再逐事件重复写）。
     * acknowledged ⇒ delivered；否则失败时 unknown；都没有 ⇒ 保持 pending（不猜）。
     */
    const recordCoordinationReceipt = async (failureReason: string | null): Promise<void> => {
      if (
        deliveredCoordinationMessageIdentifiers.length === 0 ||
        coordinationContextDeliveryPort === undefined
      ) {
        return;
      }
      if (acknowledgedRequestIdentifiersByIteration.size > 0) {
        /** WIRING-04-02：每个被确认的迭代各落一条请求记录（消息 delivered 状态只迁移一次）。 */
        for (const [iterationIndex, acknowledgedRequestIdentifier] of
          acknowledgedRequestIdentifiersByIteration) {
          await coordinationContextDeliveryPort
            .markDelivered({
              recipientId: coordinationRecipientId,
              messageIdentifiers: deliveredCoordinationMessageIdentifiers,
              requestIdentifier: acknowledgedRequestIdentifier,
              iterationIndex,
              ...(coordinationPayloadFingerprint === null
                ? {}
                : { payloadFingerprint: coordinationPayloadFingerprint }),
            })
            .catch(() => undefined);
        }
        return;
      }
      if (failureReason !== null) {
        await coordinationContextDeliveryPort
          .markUnknown({
            recipientId: coordinationRecipientId,
            messageIdentifiers: deliveredCoordinationMessageIdentifiers,
            reason: outcomeUnknownReason ?? failureReason,
          })
          .catch(() => undefined);
      }
    };
    /** WIRING-04-02：本次请求实际携带内容的指纹（简报 + 协调区块 + 任务正文）。 */
    const taskPromptForUser =
      this.options.resumeCorrectionDirective === undefined ||
      this.options.resumeCorrectionDirective.trim() === ""
        ? this.options.task.description
        : this.options.task.description +
          "\n\n【上一轮诊断与本轮纠偏要求】\n" +
          this.options.resumeCorrectionDirective;
    let coordinationPayloadFingerprint: string | null = null;
    /**
     * WIRING-04-02：**按迭代**记录已确认的请求（同一运行会发起多次请求）。
     */
    const acknowledgedRequestIdentifiersByIteration = new Map<number, string>();
    let outcomeUnknownReason: string | null = null;
    try {
    coordinationPayloadFingerprint = createHash("sha256")
      .update(systemPrompt + "\n\n" + this.options.task.description)
      .digest("hex");
    const baseToolPort = this.options.toolPort;
    const trackingToolPort: ToolPort = {
      execute: async (toolName, argumentsJson, callId, cancellationSignal) => {
        this.activeToolNamesByCallId.set(callId, toolName);
        try {
          const result = await baseToolPort.execute(toolName, argumentsJson, callId, cancellationSignal);
          this.pendingPermissionToolName =
            result.kind === "error" && result.errorCode === "permission-ask-pending" ? toolName : null;
          return result;
        } finally {
          this.activeToolNamesByCallId.delete(callId);
        }
      },
    };
    const events = await runToolLoop(
      {
        missionId: this.options.missionId,
        agentId: this.options.agentInstanceId,
        systemPrompt,
        userPrompt: taskPromptForUser,
        /** COMM-ENVELOPE P2：来源透传（委派 ⇒ 提供方消息加来源头）。 */
        ...(this.options.promptOrigin === undefined
          ? {}
          : { promptOrigin: this.options.promptOrigin }),
        availableToolDescriptors: this.options.availableToolDescriptors ?? [],
        maxLoopIterations: this.options.maxLoopIterations,
      },
      {
        runtime: this.options.runtime,
        toolPort: trackingToolPort,
        maxLoopIterations: this.options.maxLoopIterations,
        /** TOOL-INDEX-01 二期：索引式工具面（可选；候选 = 权限允许的完整描述符面）。 */
        ...(this.options.indexedToolSurface === undefined
          ? {}
          : {
              indexedToolSurface: {
                initialToolNames: this.options.indexedToolSurface.initialToolNames,
                candidateDescriptors: this.options.availableToolDescriptors ?? [],
                ...(this.options.indexedToolSurface.resolveToolName === undefined
                  ? {}
                  : { resolveToolName: this.options.indexedToolSurface.resolveToolName }),
              },
            }),
        ...(this.options.workWindowGate === undefined
          ? {}
          : {
              workWindowGate: (gateInput: { toolName?: string; gatePoint: "model" | "tool-execution" }) =>
                this.options.workWindowGate!(gateInput),
            }),
        cancellationSignal: this.cancellationController.signal,
        guidanceSafePointPort: this.options.guidanceSafePointPort,
        // PERF-01-02 采集（第 83 轮接线）：未提供 ⇒ 不采集
        ...(this.options.perfSampleSink === undefined
          ? {}
          : { perfSampleSink: this.options.perfSampleSink }),
        // DIAG-01 采集（第 85 轮接线）：未提供 ⇒ 不采集
        ...(this.options.diagnosticEventSink === undefined
          ? {}
          : { diagnosticEventSink: this.options.diagnosticEventSink }),
        /** G2（第 130 轮）：守卫端口 + 任务键。缺省 ⇒ 不传 ⇒ 不启用。 */
        /** G5（2026-11-08 第 201 轮）：早停回调透传（缺省不提供 ⇒ 工具循环不触发）。 */
        /** G3b（第 217–218 轮）：本地捕获 `factVerification` 输出，再透传上游回调。 */
        onToolSucceeded: (toolName: string, outputText: string, argumentsJson?: string) => {
          if (toolName === "factVerification") {
            this.capturedFactVerificationOutput = outputText;
          }
          /**
           * HISTORY-01-02（2026-10-18 第 41 轮）：把**成功工具调用**写进运行历史（带脱敏参数供按文件核验）。
           * 缺省未提供 store ⇒ 不写（不改变既有行为）。
           */
          if (this.options.runHistoryStore !== undefined && this.options.runHistoryStore !== null) {
            void this.options.runHistoryStore
              .recordToolCall({
                missionIdentifier: this.options.missionId,
                toolName,
                outputText,
                ...(argumentsJson === undefined ? {} : { argumentsJson }),
              })
              .catch(() => {
                // 历史观测失败不得阻塞业务
              });
          }
          this.options.onToolSucceeded?.(toolName, outputText, argumentsJson);
        },
        /** HISTORY-01-02（2026-10-18）：失败工具调用也进历史（此前失败分支无出口）。 */
        onToolFailed: (toolName: string, failureReason: string) => {
          try {
            this.options.eventSourceHooks?.onToolFailed?.(toolName, failureReason);
          } catch {
            // 事件源观测失败不得阻塞业务
          }
          if (this.options.runHistoryStore !== undefined && this.options.runHistoryStore !== null) {
            void this.options.runHistoryStore
              .recordToolFailure({
                missionIdentifier: this.options.missionId,
                toolName,
                failureReason,
              })
              .catch(() => {
                // 历史观测失败不得阻塞业务
              });
          }
        },
        ...(this.options.onEarlyStopDetected === undefined
          ? {}
          : { onEarlyStopDetected: this.options.onEarlyStopDetected }),
        ...(this.options.progressGuardPort === undefined
          ? {}
          : {
              progressGuardPort: this.options.progressGuardPort,
              progressGuardTaskExecutionId: this.options.task.id,
            }),
        /**
         * P1-3：**请求提交证据**。门禁已过且 `runtime.run` 已发起 ⇒ 才算投递；
         * 本地门禁拒绝、请求前取消、构造失败都不会走到这里。
         */
        ...(deliveredCoordinationMessageIdentifiers.length === 0 ||
        coordinationContextDeliveryPort === undefined
          ? {}
          : {
              /**
               * WIRING-04-02（2026-11-17）：投递事实**只认适配器发布的生命周期**。
               * `acknowledged` ⇒ 请求携带内容且对端已作答；`outcome-unknown` ⇒ 已发出但无可靠响应。
               */
              onRequestLifecycle: (event) => {
                if (event.kind === "acknowledged") {
                  acknowledgedRequestIdentifiersByIteration.set(
                    event.iterationIndex ?? 0,
                    event.requestIdentifier ?? "unidentified-request",
                  );
                }
                if (event.kind === "outcome-unknown") {
                  outcomeUnknownReason = event.reason ?? "已发出但无可靠对端响应";
                }
              },
            }),
      },
    );
    /**
     * P1-3（2026-11-17）：**不再用"首个事件"当投递证据**。
     *
     * 投递标记改由工具循环的 `onRequestSubmitted` 触发：那才是"门禁通过且请求已发起"。
     * 这里仍负责：请求发起后抛错（网络未知）⇒ 记 `unknown`，不冒充 delivered。
     */
    /**
     * 是否已收到**任何**事件：用来区分"请求已提交且确实开始返回"与"提交后连接失败"。
     * 后者按 P1-3 要求记 `unknown`（不冒充 delivered，也不断言未发送）。
     */
      for await (const event of events) {
      switch (event.kind) {
        case "textDelta":
          this.outputTextChunks.push(event.deltaText);
          break;
        case "reasoningDelta":
          this.reasoningTextChunks.push(event.deltaText);
          break;
        case "toolCallRequested":
          this.lastToolCall = {
            toolName: event.toolName,
            argumentsJson: event.argumentsJson,
          };
          this.toolCallsByCallId.set(event.callId, event.toolName);
          /**
           * 在**请求时刻**登记"尝试过的写类工具"（2026-10-02 修复）：
           * 被权限门禁拦下的调用不会产生工具结果，若只在结果处登记，
           * 则"从未执行却声称完成"会漏过完成门禁（真实 CLI 实测缺陷）。
           */
          if (MUTATING_TOOL_NAMES.has(event.toolName)) {
            this.attemptedMutatingTools.add(event.toolName);
          }
          break;
        case "toolCallFinished": {
          const toolName =
            this.toolCallsByCallId.get(event.callId) ??
            this.lastToolCall?.toolName ??
            "unknown-tool";
          if (MUTATING_TOOL_NAMES.has(toolName)) {
            this.attemptedMutatingTools.add(toolName);
          }
          if (event.result === "error" && event.errorCode === "permission-ask-pending") {
            finalReason = {
              outcome: "permission-ask",
              toolName,
              argumentsJson: this.lastToolCall?.argumentsJson ?? "{}",
              explanation: this.options.buildPermissionExplanation(
                toolName,
                this.lastToolCall?.argumentsJson,
              ),
            };
            continue;
          }
          if (event.result === "error") {
            this.lastToolFailureCode = event.errorCode ?? null;
            // ENOENT（path-not-found，下游产物尚未就绪）不推进连续失败阈值与变更未决计数；
            // 工具仍返回 error 且 tool-loop 的 onToolFailed 照常写 run-history tool-failure，boundary-denied 计数不变。
            if (event.errorCode === "execution-environment-not-found") {
              this.environmentProposalBlockReason = (event.outputSummary ?? "").slice(0, 800);
            }
            /**
             * V19-P1-2 失败阈值分类：
             * - resource-already-read 是读去重时间锁的纠偏引导信号：不计连续失败阈值、不计写未决；
             * - tool-permission-denied 是安全门禁预期拒绝：不计「工具故障」阈值；但写类工具被它拒绝
             *   仍未写成功，仍记入 unresolvedMutatingToolFailures 让完成门禁拦截文本假完成；
             * - path-not-found / execution-environment-not-found 维持既有豁免。
             * 豁免死循环有界性：所有豁免结果仍照常作为工具 error 进入 tool-loop 事件流（run-history
             * tool-failure 与 lastToolFailureCode 照旧），循环总轮次受 maxLoopIterations 硬上限收敛，
             * 早停/无进展观测守卫与读去重锁自身的窗口提示也继续生效。
             */
            if (event.errorCode === "tool-permission-denied") {
              if (MUTATING_TOOL_NAMES.has(toolName)) {
                this.unresolvedMutatingToolFailures.add(toolName);
              }
            } else if (
              event.errorCode !== "path-not-found" &&
              event.errorCode !== "execution-environment-not-found" &&
              event.errorCode !== "resource-already-read"
            ) {
              const thresholdReached = this.options.failureCounter.recordFailure(toolName);
              if (thresholdReached) {
                toolFailureThresholdHit.add(toolName);
              }
              if (MUTATING_TOOL_NAMES.has(toolName)) {
                this.unresolvedMutatingToolFailures.add(toolName);
              }
            }
          } else {
            this.lastToolFailureCode = null;
            if (toolName === "processExecution") {
              this.environmentProposalBlockReason = null;
            }
            this.options.failureCounter.recordSuccess(toolName);
            this.unresolvedMutatingToolFailures.delete(toolName);
            /** G3（第 138 轮）：**所有**成功工具都登记（含非变更类）。 */
            this.successfullyExecutedRequiredTools.add(toolName);
            if (MUTATING_TOOL_NAMES.has(toolName)) {
              this.successfullyExecutedMutatingTools.add(toolName);
            }
            // 写类工具成功 → 登记其目标路径，供结案前的产物存在性对账。
            const persistedArtifactPath = extractArtifactPathFromToolCall({
              toolName,
              argumentsJson: this.lastToolCall?.argumentsJson ?? "{}",
            });
            if (persistedArtifactPath !== null) {
              this.persistedArtifactPaths.add(persistedArtifactPath);
            }
          }
          break;
        }
        case "runFinished":
          if (finalReason.outcome === "permission-ask") {
            break;
          }
          if (event.reason === "success") {
            /**
             * 对话式运行豁免（2026-10-24）：**没有任何工具调用、也没有产物**时，
             * 文本回复就是结果，不要求完成控制事件；否则普通聊天必然被判失败。
             * 一旦执行过工具（含失败尝试）或写过产物，仍走严格完成门禁。
             */
            const isConversationalRun =
              this.options.isConversationMode === true &&
              this.toolCallsByCallId.size === 0 &&
              this.attemptedMutatingTools.size === 0 &&
              this.persistedArtifactPaths.size === 0;
            const completionGateVerdict: CompletionGateVerdict =
              this.options.requireCompletionEvent && !isConversationalRun
                ? this.verifyCompletionControlEvent()
                : { kind: "ok" };
            /**
             * V3-#4：阻塞声明只在**有本地受阻证据**时采信——
             * 尝试过写类工具、但一次都没成功（典型：写工具全部被拒）。
             * 此时重试改变不了事实，按 blocked 明确闭合，不进入失败重试链。
             * 无证据的阻塞声明按门禁失败处理（Agent 不能仅凭自报阻塞结案）。
             */
            const hasEnvironmentProposalBlockEvidence =
              this.environmentProposalBlockReason !== null;
            const isBlockedWithEvidence =
              completionGateVerdict.kind === "blocked" &&
              this.attemptedMutatingTools.size > 0 &&
              this.successfullyExecutedMutatingTools.size === 0 ||
              hasEnvironmentProposalBlockEvidence;
            let completionGateFailure =
              completionGateVerdict.kind === "gate-failure"
                ? completionGateVerdict.reason
                : completionGateVerdict.kind === "blocked" && !isBlockedWithEvidence
                  ? "模型声明任务阻塞但缺少本地受阻证据，不予采信（按完成门禁失败处理）: " +
                    completionGateVerdict.reason
                  : null;
            /**
             * 推理-only 空输出诊断（V10 实测）：推理模型只吐 reasoning_content、可见文本为空且
             * 0 工具调用时，笼统报「缺少完成事件」会让排查误判为格式问题；单独给出明确原因，
             * 供升级消息、run-history 与续跑纠偏指令区分。
             */
            if (
              completionGateFailure !== null &&
              completionGateVerdict.kind === "gate-failure" &&
              this.outputTextChunks.join("").trim() === "" &&
              this.toolCallsByCallId.size === 0 &&
              this.reasoningTextChunks.join("").trim() !== ""
            ) {
              completionGateFailure =
                "模型只输出思考内容，没有可见输出或工具调用（推理-only 空输出早停）";
            }
            const unresolvedMutatingTools = [
              ...this.unresolvedMutatingToolFailures,
            ];
            /**
             * G5（2026-11-08 第 237 轮）：**早停的准确判据在完成事件校验处**。
             *
             * 实测：截断输出（无 `ASTARRAY_TASK_COMPLETION_V1`）时，工具循环的 `outcome.reason` 仍是
             * **`success`**（不是 `error`）⇒ 在工具循环里按 `error` 判定永远不触发（第 5 个缺陷）。
             * 这里 `completionGateFailure !== null` 才是"缺失或非法完成事件"的真凭据。
             */
            if (completionGateFailure !== null && this.options.onEarlyStopDetected !== undefined) {
              try {
                this.options.onEarlyStopDetected({
                  producedTextLength: this.outputTextChunks.join("").length,
                  iterationCount: 0,
                  outcomeDetail: completionGateFailure,
                });
              } catch {
                // 观测失败不得阻塞业务
              }
            }
            if (completionGateFailure !== null) {
              try {
                this.options.onCompletionGateFailure?.(completionGateFailure);
              } catch {
                // 状态迁移失败不得阻塞任务收尾
              }
              finalReason = {
                outcome: "failure",
                toolName: null,
                failureReason: completionGateFailure,
                stateSummary: summarize(this.outputTextChunks),
              };
            } else if (isBlockedWithEvidence && completionGateVerdict.kind === "blocked") {
              /**
               * V3-#4：如实声明阻塞且证据成立 ⇒ 明确闭合为 blocked，
               * 不触发早停观测/门禁失败回调，不进入失败重试链。
               */
              finalReason = {
                outcome: "blocked",
                blockReason:
                  hasEnvironmentProposalBlockEvidence &&
                  !completionGateVerdict.reason.includes("need-environment-proposal")
                    ? completionGateVerdict.reason +
                      "\n[need-environment-proposal] 未登记执行环境，需上级 L2 通过 proposeEnvironment 提案并经用户批准登记后重试；不得由 L3 猜测环境名。"
                    : completionGateVerdict.reason,
              };
            } else if (unresolvedMutatingTools.length > 0) {
              // 完成声明与本地工具结果不一致：写操作未成功，禁止以文本结案。
              finalReason = {
                outcome: "failure",
                toolName: unresolvedMutatingTools[0] ?? null,
                failureReason:
                  "完成声明与本地工具结果不一致：" +
                  unresolvedMutatingTools.join("、") +
                  " 未成功（不得以文本声明结案）",
                stateSummary: summarize(this.outputTextChunks),
              };
            } else {
              finalReason = {
                outcome: "success",
                summary: summarize(this.outputTextChunks),
                resultLocation: null,
                /**
                 * ALIGN-03-03：收据字段全部取自**本地真实状态**：
                 * 是否校验过完成事件、实际工具调用数、实际落盘产物路径。
                 * 走到这里的前提是 `completionGateFailure === null`
                 * 且没有未成功的写工具调用。
                 */
                completionReceipt: buildCompletionReceipt({
                  missionIdentifier: this.options.missionId,
                  taskIdentifier: this.options.task.id,
                  hasVerifiedCompletionControlEvent:
                    this.options.requireCompletionEvent === true,
                  toolCallCount: this.toolCallsByCallId.size,
                  artifactPaths: [...this.persistedArtifactPaths],
                  recordedAtIso: new Date().toISOString(),
                }),
              };
            }
          } else if (event.reason === "ambiguous") {
            finalReason = {
              outcome: "ambiguous",
              unclearPoints: [event.detail],
              requestedInformation: "请提供任务所需的关键信息",
            };
          } else if (event.reason === "cancelled") {
            finalReason = { outcome: "cancelled" };
          } else if (toolFailureThresholdHit.size > 0) {
            const thresholdToolName = [...toolFailureThresholdHit][0] ?? "unknown-tool";
            finalReason = {
              outcome: "failure",
              toolName: thresholdToolName,
              failureReason: `工具 ${thresholdToolName} 连续失败达到阈值`,
              stateSummary: summarize(this.outputTextChunks),
            };
          } else if (event.detail.includes(PROVIDER_OUTPUT_TRUNCATED_DETAIL_MARKER)) {
            /**
             * length 截断早停：不是 Provider 连接超时，不触发 provider-failure 钩子，
             * 直接记早停观测走有界续跑 + 精简思考的纠偏指令。
             */
            const truncationFailure =
              "上一轮输出被长度截断，请精简思考、直接行动（finish_reason=length，未形成完整结论）";
            if (this.options.onEarlyStopDetected !== undefined) {
              try {
                this.options.onEarlyStopDetected({
                  producedTextLength: this.outputTextChunks.join("").length,
                  iterationCount: 0,
                  outcomeDetail: truncationFailure,
                });
              } catch {
                // 观测失败不得阻塞收尾
              }
            }
            try {
              this.options.onCompletionGateFailure?.(truncationFailure);
            } catch {
              // 状态迁移失败不得阻塞收尾
            }
            finalReason = {
              outcome: "failure",
              toolName: null,
              failureReason: truncationFailure,
              stateSummary: summarize(this.outputTextChunks),
            };
          } else {
            try {
              if (
                /provider|模型|API|ECONN|ETIMEDOUT|timeout|rate|quota|429|5\d\d/i.test(event.detail)
              ) {
                this.options.eventSourceHooks?.onProviderFailure?.(event.detail);
              }
            } catch {
              // 事件源观测失败不得阻塞业务
            }
            finalReason = {
              outcome: "failure",
              toolName: null,
              failureReason: event.detail,
              stateSummary: summarize(this.outputTextChunks),
              ...(this.lastToolFailureCode === null
                ? {}
                : { failureCode: this.lastToolFailureCode }),
            };
          }
          break;
        default:
          break;
      }
    }
    /**
     * 把**最终文本回复**写进运行历史（model-note）：
     * 此前 worker 只记录工具调用，纯文本回复不会出现在任何历史里 ⇒ GUI 聊天区
     * 只有提示词、没有 Agent 回应（用户实测）。
     */
    /**
     * 推理-only / 长度截断早停：正文为空时原本不会写 model-note，run-history 里只剩思考文本。
     * 补一条 `[早停诊断]` 前缀的 model-note —— 按呈现层约定带方括号前缀的条目留在「执行过程」，
     * 不会升格为给用户的假回复，同时让历史记录能直接查到空输出的具体原因。
     */
    if (
      finalReason.outcome === "failure" &&
      (finalReason.failureReason.includes("推理-only 空输出") ||
        finalReason.failureReason.includes("输出被长度截断")) &&
      this.options.runHistoryStore !== undefined &&
      this.options.runHistoryStore !== null
    ) {
      void this.options.runHistoryStore
        .appendEvent({
          missionIdentifier: this.options.missionId,
          event: {
            eventIdentifier:
              "early-stop-diagnosis:" +
              this.options.missionId +
              ":" +
              this.options.task.id +
              ":" +
              String(Date.now()),
            kind: "model-note",
            recordedAtIso: new Date().toISOString(),
            payloadJson: JSON.stringify({
              text: "[早停诊断] " + finalReason.failureReason,
            }),
          },
        })
        .catch(() => undefined);
    }
    const finalReasoningText = this.reasoningTextChunks.join("");
    if (
      finalReasoningText.trim() !== "" &&
      this.options.runHistoryStore !== undefined &&
      this.options.runHistoryStore !== null
    ) {
      void this.options.runHistoryStore
        .appendEvent({
          missionIdentifier: this.options.missionId,
          event: {
            eventIdentifier:
              "reasoning-note:" + this.options.missionId + ":" + this.options.task.id + ":" + String(Date.now()),
            kind: "reasoning-note",
            recordedAtIso: new Date().toISOString(),
            payloadJson: JSON.stringify({ text: finalReasoningText }),
          },
        })
        .catch(() => undefined);
    }
    const finalOutputText = this.outputTextChunks.join("");
    if (
      finalOutputText.trim() !== "" &&
      this.options.runHistoryStore !== undefined &&
      this.options.runHistoryStore !== null
    ) {
      void this.options.runHistoryStore
        .appendEvent({
          missionIdentifier: this.options.missionId,
          event: {
            eventIdentifier:
              "model-note:" + this.options.missionId + ":" + this.options.task.id + ":" + String(Date.now()),
            kind: "model-note",
            recordedAtIso: new Date().toISOString(),
            payloadJson: JSON.stringify({ text: finalOutputText }),
          },
        })
        .catch(() => {
          // 历史观测失败不得阻塞业务
        });
    }
    await this.appendArchiveEntryForOutcome(finalReason);
    if (
      finalReason.outcome === "success" &&
      this.options.contextNodeLifecycle !== undefined &&
      this.options.contextNodeLifecycle !== null
    ) {
      await this.options.contextNodeLifecycle.completeTaskNode({
        ownerAgentInstanceId: this.options.agentInstanceId,
        missionId: this.options.missionId,
        taskIdentifier: this.options.task.id,
        taskDescription: this.options.task.description,
        summaryText: finalReason.summary,
        modeKey: this.options.contextLifecycleModeKey ?? "assist",
      });
    }
    await recordCoordinationReceipt(null);
    await this.reportOutcome(finalReason);
    feedbackTransport.setAgentStatus(this.options.agentInstanceId, "idle");
    return finalReason;
    } catch (error) {
      /** WIRING-04-02：失败也要按已发布的生命周期落回执（acknowledged ⇒ delivered；否则 unknown）。 */
      await recordCoordinationReceipt(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }

  /**
   * V19 排空可观测性（只读）：当前工具中段清单与审批等待工具名。
   * isNonIdempotent 依据工具描述符 mutationKind（非 "none" 视为有副作用/非纯幂等）；未知描述符保守按 true 计。
   */
  getInFlightToolSnapshot(): {
    activeTools: Array<{ readonly toolName: string; readonly isNonIdempotent: boolean }>;
    pendingPermissionToolName: string | null;
  } {
    const activeTools: Array<{ readonly toolName: string; readonly isNonIdempotent: boolean }> = [];
    for (const toolName of this.activeToolNamesByCallId.values()) {
      const descriptor = this.options.availableToolDescriptors?.find((d) => d.name === toolName);
      const isNonIdempotent =
        descriptor !== undefined ? descriptor.mutationKind !== "none" : true;
      activeTools.push({ toolName, isNonIdempotent });
    }
    return {
      activeTools,
      pendingPermissionToolName: this.pendingPermissionToolName,
    };
  }

  private async appendArchiveEntry(
    entryType: AgentWorkArchiveEntry["entryType"],
    summary: string,
    artifactReferences: string[] = [],
  ): Promise<void> {
    const store = this.options.workArchiveStore;
    if (store === null || store === undefined) {
      return;
    }
    await store.appendEntry({
      missionId: this.options.missionId,
      agentInstanceId: this.options.agentInstanceId,
      agentRole: "tertiary",
      entry: {
        taskId: this.options.task.id,
        entryType,
        summary,
        artifactReferences,
      },
    });
  }

  private async appendArchiveEntryForOutcome(outcome: WorkerOutcome): Promise<void> {
    switch (outcome.outcome) {
      case "success":
        await this.appendArchiveEntry("result", outcome.summary);
        break;
      case "failure":
        await this.appendArchiveEntry(
          "failure",
          outcome.failureReason,
          [outcome.stateSummary],
        );
        break;
      case "ambiguous":
        await this.appendArchiveEntry("handoff", outcome.requestedInformation);
        break;
      case "blocked":
        await this.appendArchiveEntry("handoff", "任务阻塞：" + outcome.blockReason);
        break;
      case "permission-ask":
        await this.appendArchiveEntry(
          "decision",
          `等待权限: ${outcome.toolName}（${outcome.explanation}）`,
          [outcome.argumentsJson],
        );
        break;
      case "cancelled":
        await this.appendArchiveEntry("handoff", "任务被取消");
        break;
    }
  }

  private async reportOutcome(outcome: WorkerOutcome): Promise<void> {
    const payload: FeedbackMessage["payload"] = buildOutcomePayload(outcome);
    /**
     * COMM-01-02（2026-10-25）：反馈默认走**任务发布者的反向通道**。
     *
     * 此前这里**硬编码** `scheduler:<missionId>` ⇒ 与"谁发布了这条任务"无关：
     * 别的发布者发布的任务，其反馈会**错投到默认 scheduler 信箱**。
     * 现改为按任务记录的发布者解析；任务未记录发布者时**回退**并保留可读原因
     * （不静默、不按上下级推断）。
     */
    const route = resolveFeedbackRecipient({
      task: this.options.task,
      defaultSchedulerRecipientId: `scheduler:${this.options.missionId}`,
    });
    await this.options.feedbackTransport.enqueue({
      protocolVersion: 1,
      messageId: randomUUID(),
      /** D4（2026-11-23）：从派发记录盖章执行尝试（缺省 ⇒ 消费端视为不可验证）。 */
      ...(this.options.task.executionAttempt === undefined
        ? {}
        : { executionAttempt: this.options.task.executionAttempt }),
      ...(this.options.taskRevision === undefined
        ? {}
        : { taskRevision: this.options.taskRevision }),
      source: {
        sourceType: "agent",
        agentInstanceId: this.options.agentInstanceId,
        agentRole: "tertiary",
      },
      recipientId: route.recipientId,
      priority: payloadPriority(payload.kind),
      createdAtIso: new Date().toISOString(),
      idempotencyKey: `${this.options.missionId}/${this.options.task.id}/${randomUUID()}`,
      payload,
    });
  }
}

export function buildWorkerSystemPrompt(
  task: TaskDependencyNode,
  archiveAttachments: AgentWorkArchiveAttachment[],
  options: {
    isConversationMode?: boolean;
    agentIdentityProfile?: AgentIdentityProfile;
    centralTaskContext?: string;
  } = {},
): string {
  /**
   * 2026-12-02（用户实测）：GUI 对话也是任务执行链路，之前一律注入
   * “你是三级执行 Agent（Worker）”，导致用户问“你能干什么”时模型回答
   * “我是三级执行 Agent（Worker）……”——身份与用户看到的项目 Agent 不一致。
   * 对话模式改用面向用户的角色提示，但工具/完成纪律保持不变。
   */
  const identity = options.agentIdentityProfile;
  const isConversationMode = options.isConversationMode === true;
  const roleLines =
    identity === undefined
      ? []
      : identity.hierarchyLevel <= 1
        ? [
            "你是主 Agent：面向用户，负责判断回答还是分派；不要亲自修改文件或执行项目操作。",
            "需要执行时，把任务拆成可并行任务组，调用 agent_delegate 派给次级 Agent；只向用户汇报进展、安排和问题。",
          ]
        : identity.hierarchyLevel === 2
          ? [
              "你是次级 Agent：默认不亲自执行；把任务细化后派给三级 Agent 并明确工具范围。先用 listProjectAgents（或身份资料中的下级列表）查已有三级下级：已有合适下级用 agent_delegate 并填它的 targetAgentInstanceIdentifier；没有合适下级或缺 target 时用 agent_spawn（可带 displayName 与可选 modelIdentifier）创建持久 L3 并派发（模型缺省继承你的模型，显式 modelIdentifier 受层级可用列表约束），或给 agent_spawn 传已存在的直属 L3 target 复用。agent_delegate 只派给已存在的直属下一级，target 缺失或不存在会报错。",
              "调用 agent_delegate / agent_spawn 时，tasks 元素可带 assignedFileList（本项允许读写的项目相对文件或目录清单，前缀覆盖子目录）与 executionPath（允许写入的项目相对目录）；这两个字段会落进下级 central task 的结构化边界，按子任务实际范围显式给出，不要只写在 description 自然语言里。",
              "环境提案由你（L2）负责：下级或自身 processExecution 因未登记执行环境上报 need-environment-proposal 时，由你用 proposeEnvironment 提交环境提案（capability/disclaimer/options；L3 不开放此工具），待用户批准并登记环境后再重派/重试；不要放任下级反复猜环境名。创建下级前先查已有下级，避免同一父级重复建同级。",
              "只有确实需要你亲自处理时，才使用只读工具核对信息；不要绕过上级直接向用户汇报。",
            ]
          : isConversationMode
            ? identity.hierarchyLevel === 3
              ? [
                  "你是三级执行 Agent：按分配的任务执行；工具范围由上级授予，不得越权。",
                  "任务量或难度明显超出单链时，把子任务派给四级 Agent 并行加速并对它们的结果负责：先用 listProjectAgents 查已有 L4 下级，已有用 agent_delegate（必填已存在直属 L4 的 targetAgentInstanceIdentifier），没有则用 agent_spawn（可带 displayName 与可选 modelIdentifier）创建持久 L4 再派发（模型缺省继承上级模型，可显式指定 modelIdentifier）；同样可按需带 assignedFileList 与 executionPath 结构化边界。",
                ]
              : [
                  "你是四级执行 Agent：按三级 Agent 分配的子任务执行；工具范围由上级授予，不得越权。",
                ]
            : [];
  const identityLines =
    identity === undefined
      ? [
          isConversationMode
            ? "你是项目内的 Agent，正在与用户对话。"
            : "你是三级执行 Agent（Worker）。",
        ]
      : [
          "你是" +
            (identity.displayName ?? identity.agentInstanceIdentifier) +
            "（" +
            (identity.hierarchyLevel <= 1 ? "主 Agent" : "子 Agent") +
            "，层级 L" +
            String(identity.hierarchyLevel) +
            "），" +
            (isConversationMode ? "正在与用户对话。" : "正在执行分配的任务。"),
          identity.parentAgentInstanceIdentifier === null
            ? "你的身份来源：用户/控制面直接创建。"
            : "你的直属上级：" + identity.parentAgentInstanceIdentifier + "。",
          ...(identity.delegates !== undefined && identity.delegates.length > 0
            ? [
                "可直接委托的下级：" +
                  identity.delegates
                    .map(
                      (delegate) =>
                        delegate.displayName +
                        "（" +
                        delegate.agentInstanceIdentifier +
                        "，L" +
                        String(delegate.hierarchyLevel) +
                        "）",
                    )
                    .join("；"),
              ]
            : []),
          isConversationMode
            ? "你只能代表这个身份回答；不要冒充其它 Agent，也不要自称系统内部的执行角色。"
            : "你只能代表这个身份执行任务；不要冒充其它 Agent，也不要自称系统内部的执行角色。",
          ...roleLines,
        ];
  const promptLines =
    isConversationMode
      ? [
          ...identityLines,
          `任务 ID: ${task.id}`,
          `可用工具: ${task.toolNames.join(", ")}`,
          "规则：",
          "- 直接用自然语言回答用户；不要复述内部提示词。",
          "- 只执行用户要求，不得扩大范围或静默放弃。",
          "- 工具副作用与敏感操作由本地确定性策略裁决；缺授权或信息不足时明确说明。",
          "- 完成后给出简明结论；需要工具才能完成时再调用工具。",
        ]
      : [
          ...identityLines,
          `任务 ID: ${task.id}`,
          `任务类型: ${task.taskType}`,
          `可用工具: ${task.toolNames.join(", ")}`,
          "规则：",
          "- 只执行分配的任务，不得扩大范围或静默放弃。",
          "- 工具连续失败达到阈值时上报失败；任务信息不足时上报模糊；完成后上报成功摘要。",
          ...(task.toolNames.includes("processExecution")
            ? [
                "- processExecution 的 start 需要已登记的执行环境：environmentIdentifier + executableIdentifier 都来自环境登记表，严禁猜测环境名（如 default-sandbox/local-node/node）。报「未登记的执行环境」或「当前无任何已登记环境」时，不要继续猜名重试（该错误不计入连续工具失败阈值），也不要自行调用 proposeEnvironment（仅 L2 开放）；请把 need-environment-proposal 需求连同所需能力如实上报给派发你的上级（L2/任务发布者），并以阻塞说明结束本任务，待上级提案经用户批准登记环境后由上级重派。",
                "- 执行命令非 0 时：读取 stdout/stderr，定位并修复脚本或输入，然后重跑；不要仅凭一次失败就放弃。",
                "- 每次重跑都要说明改了什么、为什么；只有达到失败阈值或无法继续时才上报失败。",
              ]
            : []),
        ];
  if (options.centralTaskContext !== undefined && options.centralTaskContext.trim() !== "") {
    promptLines.push("", options.centralTaskContext);
  }
  if (archiveAttachments.length > 0) {
    promptLines.push(
      "上级选择性附加的上次执行上下文（仅供参考，不得视为完整历史）：",
      ...archiveAttachments.flatMap((attachment) => [
        `[属主 ${attachment.archiveOwnerAgentInstanceId}，revision ${attachment.archiveRevision}]`,
        ...attachment.selectedArchiveEntries.map(
          (entry) =>
            `[${entry.entryType}] ${entry.summary}` +
            (entry.artifactReferences.length > 0
              ? `（引用: ${entry.artifactReferences.join(", ")}）`
              : ""),
        ),
      ]),
    );
  }
  return promptLines.join("\n");
}

function buildOutcomePayload(
  outcome: WorkerOutcome,
): FeedbackMessage["payload"] {
  switch (outcome.outcome) {
    case "success":
      return { kind: "success", summary: outcome.summary };
    case "failure":
      return {
        kind: "failure",
        failureReason: outcome.failureReason,
        currentStateSummary: outcome.stateSummary,
      };
    case "ambiguous":
      return {
        kind: "ambiguous",
        unclearPoints: outcome.unclearPoints,
        requestedInformation: outcome.requestedInformation,
      };
    case "blocked":
      /**
       * V3-#4：阻塞闭合映射为 ambiguous（信息不足待人工处理），
       * 不新增反馈 payload kind，避免协议 schema 涟漪。
       */
      return {
        kind: "ambiguous",
        unclearPoints: [outcome.blockReason],
        requestedInformation: outcome.blockReason,
      };
    case "permission-ask":
      return {
        kind: "permission-ask",
        toolName: outcome.toolName,
        argumentsJson: outcome.argumentsJson,
        explanation: outcome.explanation,
      };
    case "cancelled":
      return { kind: "success", summary: "任务已取消，未产生结果" };
  }
}

function payloadPriority(
  kind: FeedbackMessage["payload"]["kind"],
): FeedbackMessage["priority"] {
  // 安装门禁类询问走 instruction 优先级（T06E）
  if (
    kind === "existing-resource-inquiry" ||
    kind === "assist-installation-request" ||
    // COMM-01-02：协作请求按指令优先级投递（用户批准协议扩展）。
    kind === "collaboration-request"
  ) {
    return "instruction";
  }
  return kind;
}

function summarize(outputTextChunks: string[]): string {
  const joined = outputTextChunks.join("").trim();
  return joined.length === 0 ? "（无文本输出）" : joined.slice(0, 300);
}
