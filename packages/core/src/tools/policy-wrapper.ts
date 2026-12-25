/**
 * 工具策略包装层（T06，冻结决策：权限在工具实际执行前检查）。
 * 执行链路：注册表存在性 → Worker 子集边界 → 权限裁决（allow/ask/deny）→ 实际执行。
 * ask：抛 permission-ask-pending（由上层转用户裁决）；
 * deny：硬拒绝 + 审计事件 + 抛 tool-permission-denied。
 */
import { DomainError, SideEffectNoneError } from "../core/errors.js";
import type { PermissionDecider } from "../core/permission-policy.js";
import type { ToolBackupServicePort } from "../core/types.js";
import type {
  PermissionResult,
  ProducedArtifact,
  ToolCallResult,
  ToolDescriptor,
  ToolPort,
} from "../core/types.js";
import type { ToolRegistry } from "./registry.js";
import type { BuiltinToolExecutionContext } from "./builtins.js";
import type { WorkspaceBoundary } from "./workspace-boundary.js";
import type { BackupDeletionAuthorizationController, BackupVault } from "./backup-vault.js";
import type { ArtifactManifestStore } from "../orchestration/artifact-manifest-store.js";
import type { EnvironmentProposalStore } from "../orchestration/environment-proposal-store.js";
import type { ProtectedStoragePolicy } from "./protected-storage-policy.js";
import type { SensitiveContentAccessPolicy } from "./sensitive-content-access-policy.js";
import type { SensitivePlaceholderVault } from "./sensitive-placeholder-masking.js";
import type { ReadSuppressionLedger } from "./read-suppression-ledger.js";
import type { EvidenceSearchAgentPort } from "./evidence-search-agent-port.js";
import type { EvidenceQueryGuard } from "./evidence-search-agent-port.js";
import type { EvidenceBundleBuilder } from "./evidence-bundle-builder.js";
import type { TaskSequenceStatusController } from "../orchestration/task-sequence-controllers.js";
import type { CollaborationInboxReadPort } from "../orchestration/collaboration-inbox-read.js";
import type { AgentEditIntentGuardPort } from "../orchestration/agent-edit-intent-guard.js";
import type { LocalToolPolicyEngine } from "./local-tool-policy-engine.js";
import { InstallationGateGuard } from "./installation-gate-guard.js";
import { LocalSensitiveOperationClassifier } from "./local-sensitive-operation-classifier.js";
import type { ConfigurablePermissionPolicyEngine } from "./configurable-permission-policy-engine.js";
import type { PermissionProfileReference } from "./permission-profile-store.js";
import type { ProcessExecutionController } from "../execution/process-execution-controller.js";
import type { ProcessExecutionOwnership } from "../execution/execution-contract.js";
import {
  executeBuiltinTool,
  BUILTIN_TOOL_DESCRIPTORS,
} from "./builtins.js";

export interface ToolAuditEvent {
  recordedAtIso: string;
  toolName: string;
  decision: "allow" | "ask" | "deny";
  reason: string;
  mode: "ponder" | "assist" | "devolve";
}

export interface PolicyWrapperOptions {
  permissionDecider: PermissionDecider;
  registry: ToolRegistry;
  workspaceBoundary: WorkspaceBoundary;
  temporaryDirectoryPath: string;
  /**
   * REPAIR（T07E-04）：任务链累计读取预算（可选）。
   * 未注入 ⇒ 行为完全不变。
   */
  taskChainCumulativeBudget?: {
    registerTaskChainSource(input: {
      taskChainIdentifier: string;
      agentInstanceId: string;
      canonicalSourceIdentity: string;
      contentBytes: number;
      estimatedTokenCount: number;
    }): Promise<{ cumulativeSourceFileCount: number; isBudgetExceeded: boolean }>;
  };
  /** 本次调用所属任务链（预算按任务链累计）。 */
  taskChainIdentifier?: string;
  /** null 表示不限（Devolve/次级 Agent）；非空表示 Worker 的工具子集。 */
  workerAllowedToolNames: Set<string> | null;
  /**
   * AUDIT-REPAIR-01：无内置实现、但必须走完整权限/门禁链路的工具处理器。
   * 只有通过 registry 注册且被允许列表放行的工具才会到达这里。
   */
  customToolHandlers?: ReadonlyMap<
    string,
    (argumentsJson: string, callId: string) => Promise<ToolCallResult>
  >;
  /**
   * TEMP-TOOL-01（2026-12-13）：同名工具兜底顺序表（fallback 形态临时工具）。
   * 返回 null ⇒ 保持原始单实现行为；返回顺序表 ⇒ 按序尝试各实现（元素等于
   * 目标工具名自身表示原始实现），首个成功即返回，全部失败返回末次错误。
   * 每个实现各自回走完整权限裁决，兜底不构成权限绕行。
   */
  toolFallbackOrderProvider?: (toolName: string) => ReadonlyArray<string> | null;
  nowUnixSeconds: () => number;
  getCurrentMode: () => "ponder" | "assist" | "devolve";
  auditSink?: (event: ToolAuditEvent) => void;
  /** 执行破坏性工具时自动备份所需；自动备份过程不经过模型。 */
  backupServicePort?: ToolBackupServicePort | null;
  vault?: BackupVault | null;
  deletionController?: BackupDeletionAuthorizationController | null;
  requestingAgentInstanceId?: string;
  /** AR-01：受保护存储策略（普通工具执行前强制检查，必填）。 */
  protectedStoragePolicy: ProtectedStoragePolicy;
  /** T05C：任务序列状态控制面（只读工具；未装配时该工具调用报错）。 */
  taskSequenceStatusController?: TaskSequenceStatusController | null;
  /** 2026-11-21（裁决 A）：协作收件箱只读端口（装配后随任务快照一起读出）。 */
  collaborationInboxReadPort?: CollaborationInboxReadPort | null;
  /**
   * T06C / ADR-0018：敏感内容禁读策略。装配后所有读通道在返回内容前执行
   * 路径身份 + 内容 DLP 检查；**未装配即放行**，因此生产装配必须注入。
   */
  sensitiveContentAccessPolicy?: SensitiveContentAccessPolicy | null;
  /**
   * SENSITIVE-VIEW-01（2026-12-09）：读取类工具的打码保险库。
   * 装配后命中敏感内容改为"占位符 + 内存保险库"，未装配保持既有命中即拒。
   */
  sensitivePlaceholderVault?: SensitivePlaceholderVault | null;
  /**
   * SEC-02-03（2026-10-28）：生产装配必须要求敏感策略存在（缺失即拒绝读取）。
   * 缺省 false 只为兼容既有测试替身。
   */
  requireSensitiveContentPolicy?: boolean;
  /**
   * T07B / ADR-0017：重复读取时间锁账本。装配后同源重复读取未变化资源被拒；
   * **未装配即不登记也不抑制**，因此生产装配必须注入。
   */
  readSuppressionLedger?: ReadSuppressionLedger | null;
  /**
   * T06D / ADR-0016：证据包构建器。**未装配时 factVerification 的
   * build-evidence-bundle 直接失败**，因此生产装配必须注入。
   */
  evidenceBundleBuilder?: EvidenceBundleBuilder | null;
  /** T06D：资料搜索代理（离线环境可缺省；缺省时 search-sources 明确报未装配）。 */
  evidenceSearchAgent?: EvidenceSearchAgentPort | null;
  /** T06D：证据查询防护（缺省时构建器用内置默认）。 */
  evidenceQueryGuard?: EvidenceQueryGuard | null;
  /** T06D：证据主张标识（缺省 "default-claim"）。 */
  factVerificationClaimIdentifier?: string | null;
  /**
   * EXEC-01-04（2026-11-09）：受控进程执行的控制器与**本次归属**。
   *
   * 两者都由装配层注入：模型既看不到也改不了归属字段；缺省 null ⇒
   * `processExecution` 返回"未装配沙箱执行后端"，不降级到宿主执行。
   */
  processExecutionController?: ProcessExecutionController | null;
  processExecutionOwnership?: ProcessExecutionOwnership | null;
  /** A3：文档清单登记工具需要的存储与归属。 */
  artifactManifestStore?: ArtifactManifestStore | null;
  environmentProposalStore?: EnvironmentProposalStore | null;
  submitTieredAuthorizationRequest?: BuiltinToolExecutionContext["submitTieredAuthorizationRequest"];
  replyToTaskPublisher?: BuiltinToolExecutionContext["replyToTaskPublisher"];
  closeCentralTask?: BuiltinToolExecutionContext["closeCentralTask"];
  fileViewService?: BuiltinToolExecutionContext["fileViewService"];
  resolveCallerHierarchyLevel?: BuiltinToolExecutionContext["resolveCallerHierarchyLevel"];
  recordReadViewEvent?: BuiltinToolExecutionContext["recordReadViewEvent"];
  /** 二级详略 P2（R4）：L3+ 任务分配文件清单解析；未装配 ⇒ 不收紧。 */
  resolveAssignedFileList?: BuiltinToolExecutionContext["resolveAssignedFileList"];
  /** V18 P0：L3+ 中央任务写范围解析端口（未装配/无 central-task ⇒ 保持原行为）。 */
  resolveTaskWriteScope?: BuiltinToolExecutionContext["resolveTaskWriteScope"];
  runInstalledEnvironmentCommand?: (input: {
    readonly proposalIdentifier: string;
    readonly command: string;
    readonly timeoutMilliseconds?: number;
  }) => Promise<unknown>;
  projectIdentifier?: string;
  missionIdentifier?: string;
  /** GUI-03-06：工具成功产生结构化产物时的接收器（身份由装配层捕获）。 */
  onProducedArtifacts?: (artifacts: ReadonlyArray<ProducedArtifact>) => void | Promise<void>;
  workWindowGateProvider?: () => Promise<{ isAllowed: boolean; reason: string }>;
  /**
   * T06B：Ponder 本地只读边界引擎（装配后 Ponder 可调用白名单只读工具，
   * 其余 fail-closed；未装配时 Ponder 一律 deny，与旧版一致）。
   */
  localToolPolicyEngine?: LocalToolPolicyEngine | null;
  /** T06B：Ponder 只读 git 视图的工作仓库目录（默认工作区根）。 */
  ponderGitRepositoryPath?: string | null;
  /** B6R-02：T06E 安装门禁执行守卫（所有安装类调用在实际执行前经过
   * 分类 → 已有资源询问 → 开关 → allow-once 授权；未装配时不拦截）。 */
  installationGateGuard?: InstallationGateGuard | null;
  /** B6R-02：任务执行标识（安装门禁绑定用）。 */
  taskExecutionId?: string | null;
  /** E2E-01-03 S1：Agent 编辑意图与陈旧写入强制（未装配时退回既有防护）。 */
  agentEditIntentGuard?: AgentEditIntentGuardPort | null;
  /**
   * B6R-03：可配置权限策略引擎（装配后实际执行前按当前 profile 快照裁决；
   * profile revision/映射/参数变化使旧 ask 授权失效；未装配时回退旧
   * PermissionDecider）。
   */
  configurablePermissionPolicyEngine?: ConfigurablePermissionPolicyEngine | null;
  /** B6R-03：当前权限组引用（可信运行时提供；配合引擎使用）。 */
  currentPermissionProfileReference?: PermissionProfileReference | null;
  /**
   * AUDIT-REPAIR-01 / 用户裁决（2026-11-09）：**每次工具执行前重新解析**当前有效权限组。
   *
   * 为什么必须每次解析：worker 的工具端口在任务派发时构造一次，而
   * `switchPermissionProfile` / 项目会话覆盖可以在任务运行期间变化。
   * 只读构造时的引用 ⇒ 收紧权限对**已在运行的 worker 无效**（实测：
   * 切换到 deny 组后 worker 仍能调用工具）。给出解析器时以它为准，
   * 静态引用仅作缺省回退。
   */
  resolveCurrentPermissionProfileReference?:
    | (() => Promise<PermissionProfileReference | null>)
    | null;
}

/**
 * 授权/前置类"拒绝执行"错误码：这些错误意味着工具**从未进入执行**，副作用确定为 none。
 * 与"执行中失败/结果未知"严格区分，是门禁释放预留（使批准后重跑不被在途预留挡住）
 * 的依据之一（2026-10-02 真实 CLI 端到端复现后固化）。
 *
 * 注意**不包含** `auth-scope-replay-rejected` / `operation-already-in-flight`：
 * 这两种表示"该逻辑操作此前已执行/正在执行"，绝不能按无副作用释放（否则重放保护失效）。
 *
 * 2026-10-10 返修（RELIABILITY-01-02「提前拒绝结算」）：补上 `tool-not-found`。
 * 未注册工具、超出 Worker 子集、安装门禁拒绝都属"**执行之前**就被拒"，
 * 确定无副作用；漏掉 `tool-not-found` 会让这类调用按 `unknown` 结算，
 * 使范围门禁的预留进入 `requires-reconciliation` ⇒ 该逻辑操作**永久**无法重试，
 * 而实际从未发生任何副作用。
 *
 * 2026-10-10 第三处同族返修：补上 `sensitive-content-read-denied`。
 * 敏感内容禁读由**本地路径/内容策略**判定（打开文件前后的双检），
 * 全程没有变更任何数据；不列入此集合同样会被按 `unknown` 结算并毒化重试，
 * 而实际只是"该资源不被允许读取"。
 */
export function isExecutionRefusalErrorCode(errorCode: string): boolean {
  return (
    errorCode === "permission-ask-pending" ||
    errorCode === "tool-permission-denied" ||
    errorCode === "tool-not-found" ||
    /** TOOL-INDEX-01 二期：索引式工具面下"未加载先调用"是引导不是故障（无副作用）。 */
    errorCode === "tool-not-loaded" ||
    errorCode === "sensitive-content-read-denied" ||
    /**
     * V3-#1（2026-12-20）：参数校验失败发生在任何副作用通道之前，
     * 与权限拒绝同属"从未进入执行"——单次授权必须可恢复（实测：模型
     * 传了 schema 已展示但白名单未收的 reason，校验拒绝把用户已批的
     * 单次授权烧成 requires-reconciliation，重试恒拒）。
     */
    errorCode === "execution-request-invalid" ||
    /**
     * V4-#1（2026-12-20）：执行环境未登记 / 无可用隔离后端，均发生在
     * `start()` 的副作用通道之前（环境查表/后端探测 ⇒ 抛错，尚未写执行记录、
     * 未启动任何进程），与参数校验失败同属前置拒绝——单次授权必须可恢复
     * （V4 实测：模型第一次猜错环境名把已批授权烧成 requires-reconciliation，
     * 修正环境名后重试恒被「授权已被消费」拒绝）。
     */
    errorCode === "execution-environment-not-found" ||
    errorCode === "execution-backend-unsupported" ||
    errorCode === "auth-scope-awaiting-user-authorization" ||
    errorCode === "auth-scope-denied"
  );
}

/**
 * AUTH-CORE-01（2026-11-22）：从**参数本身**读取本次调用声明的 action。
 *
 * 只接受字符串形态；参数不是合法 JSON 或没有 action ⇒ 空串（按整工具映射裁决，
 * 不猜测）。未知 action 的合法性由执行前的参数校验拒绝。
 */
function readDeclaredToolAction(argumentsJson: string): string {
  try {
    const parsed = JSON.parse(argumentsJson) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return "";
    }
    const action = (parsed as Record<string, unknown>)["action"];
    return typeof action === "string" ? action : "";
  } catch {
    return "";
  }
}

export class PolicyWrapper implements ToolPort {
  private readonly operationClassifier = new LocalSensitiveOperationClassifier();

  constructor(private readonly options: PolicyWrapperOptions) {}

  async execute(
    toolName: string,
    argumentsJson: string,
    callId: string,
    cancellationSignal: AbortSignal,
  ): Promise<ToolCallResult> {
    if (cancellationSignal.aborted) {
      return {
        kind: "error",
        callId,
        errorCode: "provider-cancelled",
        errorMessage: "工具调用被取消",
        isIdempotencyConfirmed: true,
        // 被取消的调用从未进入执行 → 确定无副作用（门禁可释放预留、允许重试）。
        sideEffectStatus: "none",
      };
    }
    const workWindowDecision = await this.options.workWindowGateProvider?.();
    if (workWindowDecision !== undefined && !workWindowDecision.isAllowed) {
      return {
        kind: "error",
        callId,
        errorCode: "tool-permission-denied",
        errorMessage: workWindowDecision.reason,
        isIdempotencyConfirmed: true,
        sideEffectStatus: "none",
      };
    }
    try {
      /**
       * META-TOOL-01（分期二期）：别名在执行链最前解析为代表元。
       * 此后全链路（注册校验/Worker 子集/权限裁决/审计/执行）一律使用
       * 代表元名 —— 审计以代表元记，等价调用收敛到同一权限主体。
       */
      toolName = this.options.registry.resolveAlias?.(toolName) ?? toolName;
      const descriptor = this.assertRegistered(toolName);
      this.assertWithinWorkerSubset(toolName);
      // B6R-02：安装类调用执行前先经 T06E 两阶段门禁（分类/询问/开关/allow-once）。
      // T07D-R2-03：只对进程执行/系统级/未知副作用类工具走安装门禁；
      // 内置只读/状态/备份类工具名不应被命令分类器按“未知命令”误判为安装尝试。
      // 2026-12-20（语义归正）：processExecution 本体虽归 process-execution 类，
      // 但它是**受控沙箱执行**——环境登记表 + proposeEnvironment 审批链 +
      // 权限能力裁决才是它的门禁；安装门禁面向会在宿主产生安装效果的
      // shell 类命令（其内层分类器对未知命令名 fail-closed 判为安装尝试，
      // 会把 processExecution 误判成安装并在 headless 下死锁）。
      const installationGate = this.options.installationGateGuard;
      const operationClassification = this.operationClassifier.classifyOperation({
        toolName,
        mutationKind: descriptor.mutationKind,
      });
      const isInstallationCapableOperation =
        operationClassification.operationClass === "system-level" ||
        operationClassification.operationClass === "unknown" ||
        (operationClassification.operationClass === "process-execution" &&
          toolName !== "processExecution");
      if (
        installationGate !== null &&
        installationGate !== undefined &&
        isInstallationCapableOperation
      ) {
        const gateDecision = await installationGate.assertInstallationAllowed({
          commandName: toolName,
          arguments: [argumentsJson],
          requestingAgentInstanceId: this.options.requestingAgentInstanceId ?? "unknown-agent",
          taskExecutionId: this.options.taskExecutionId ?? "",
        });
        if (!gateDecision.allowed) {
          throw InstallationGateGuard.buildDenial(gateDecision.reason);
        }
      }
      const decision = await this.decidePermission(descriptor, argumentsJson);
      if (decision === "ask") {
        this.recordAudit(descriptor, "ask", "受限工具需用户裁决");
        throw new DomainError(
          "permission-ask-pending",
          `工具 ${toolName} 需要用户裁决`,
        );
      }
      if (decision === "deny") {
        this.recordAudit(descriptor, "deny", "权限策略拒绝（Ponder 或 forbidden）");
        throw new DomainError(
          "tool-permission-denied",
          `权限策略拒绝工具调用: ${toolName}`,
        );
      }
      this.recordAudit(descriptor, "allow", "权限允许");
      return await this.executeWithRetryOnAbort(
        toolName,
        argumentsJson,
        callId,
      );
    } catch (error) {
      // 工具自报"确定未进入副作用通道"（如排他创建因目标已存在被拒）：据此允许门禁
      // 释放预留；其余错误一律按结果未知处理（必须对账，不得自动释放/重放）。
      const sideEffectStatus =
        error instanceof SideEffectNoneError ? ("none" as const) : ("unknown" as const);
      if (error instanceof DomainError) {
        return {
          kind: "error",
          callId,
          errorCode: error.errorCode,
          errorMessage: error.message,
          isIdempotencyConfirmed: false,
          // 授权类拒绝（权限询问待决/策略拒绝/范围待授权）：工具**从未进入执行** →
          // 确定无副作用，门禁据此释放预留，使"批准后重跑"不被在途预留挡住。
          sideEffectStatus: isExecutionRefusalErrorCode(error.errorCode)
            ? ("none" as const)
            : sideEffectStatus,
        };
      }
      return {
        kind: "error",
        callId,
        errorCode: "unknown",
        errorMessage: (error as Error).message,
        isIdempotencyConfirmed: false,
        sideEffectStatus,
      };
    }
  }

  private assertRegistered(toolName: string): ToolDescriptor {
    const descriptor = this.options.registry.getDescriptor(toolName);
    if (descriptor === undefined) {
      this.recordAudit(
        { name: toolName, summary: "未注册", category: "forbidden" },
        "deny",
        "工具未注册（默认不开放 shell/删除/安装/发布/付款）",
      );
      throw new DomainError("tool-not-found", `工具未注册: ${toolName}`);
    }
    return descriptor;
  }

  private assertWithinWorkerSubset(toolName: string): void {
    if (
      this.options.workerAllowedToolNames !== null &&
      !this.options.workerAllowedToolNames.has(toolName)
    ) {
      throw new DomainError(
        "tool-permission-denied",
        `工具不在本 Worker 授权子集内: ${toolName}`,
      );
    }
  }

  /**
   * 解析**本次执行时**的有效权限组引用（优先解析器，回退静态引用）。
   *
   * 解析失败 ⇒ 返回 null（调用方按"未装配"处理 ⇒ 回退旧 PermissionDecider 或拒绝），
   * 不静默使用过期引用。
   */
  private async resolveProfileReference(): Promise<PermissionProfileReference | null> {
    const resolver = this.options.resolveCurrentPermissionProfileReference;
    if (resolver !== null && resolver !== undefined) {
      try {
        const resolved = await resolver();
        if (resolved !== null) return resolved;
      } catch {
        /** 解析失败：不得回退到构造时的旧引用（那会让收紧失效）。 */
        return null;
      }
    }
    return this.options.currentPermissionProfileReference ?? null;
  }

  private async decidePermission(
    descriptor: ToolDescriptor,
    argumentsJson: string,
  ): Promise<PermissionResult> {
    // B6R-03：装配可配置权限引擎时，实际执行前按当前 profile 快照裁决；
    // 派发预检不能替代执行前检查。未装配回退旧 PermissionDecider。
    const configurableEngine = this.options.configurablePermissionPolicyEngine;
    const profileReference = await this.resolveProfileReference();
    if (
      configurableEngine !== null &&
      configurableEngine !== undefined &&
      profileReference !== null &&
      profileReference !== undefined
    ) {
      const declaredAction = readDeclaredToolAction(argumentsJson);
      const decision = await configurableEngine.decide({
        toolName: descriptor.name,
        profileReference,
        argumentsJson,
        /**
         * AUTH-CORE-01（2026-11-22）：把**本次调用声明的 action** 交给引擎。
         *
         * 旧实现不传 action ⇒ 逐 action 能力映射与参数规则 action 绑定在生产裁决中
         * 全部失效（只有显式传 action 的测试能看到效果）。取值只来自参数本身，
         * 不做猜测；没有 action 的工具按整工具映射裁决。
         */
        ...(declaredAction === "" ? {} : { action: declaredAction }),
      });
      if (decision.decision === "deny") {
        return "deny";
      }
      if (decision.decision === "ask") {
        return "ask";
      }
      return "allow";
    }
    return this.options.permissionDecider.decide(
      {
        toolName: descriptor.name,
        category: descriptor.category,
        argumentsJson,
      },
      this.options.nowUnixSeconds(),
    );
  }

  /**
   * B6R-03：用户裁决后授予（绑定当前 profile revision）。
   * 供认证控制面调用；旧授权在 profile revision/参数变化后失效。
   */
  async grantConfigurableSessionAuthorization(input: {
    toolName: string;
    argumentsJson: string;
  }): Promise<void> {
    const configurableEngine = this.options.configurablePermissionPolicyEngine;
    const profileReference = await this.resolveProfileReference();
    if (
      configurableEngine === null ||
      configurableEngine === undefined ||
      profileReference === null ||
      profileReference === undefined
    ) {
      throw new Error("可配置权限引擎未装配，无法授予");
    }
    await configurableEngine.grantSessionAuthorization({
      toolName: input.toolName,
      profileReference,
      argumentsJson: input.argumentsJson,
    });
  }

  private recordAudit(
    descriptor: Pick<ToolDescriptor, "name" | "summary" | "category">,
    decision: ToolAuditEvent["decision"],
    reason: string,
  ): void {
    this.options.auditSink?.({
      recordedAtIso: new Date().toISOString(),
      toolName: descriptor.name,
      decision,
      reason,
      mode: this.getCurrentModeLabel(),
    });
  }

  private getCurrentModeLabel(): "ponder" | "assist" | "devolve" {
    return this.options.getCurrentMode();
  }

  private async executeWithRetryOnAbort(
    toolName: string,
    argumentsJson: string,
    callId: string,
    fallbackResolved = false,
  ): Promise<ToolCallResult> {
    /**
     * TEMP-TOOL-01：兜底顺序在实现分派之前展开。
     * 嵌套防护：来自兜底链的调用 callId 带 "/fallback:" 标记 ⇒ 不再展开
     * 其自身的兜底链，把 A→B→A 这类循环配置压成最多一层展开。
     */
    if (!fallbackResolved && !callId.includes("/fallback:")) {
      const order = this.options.toolFallbackOrderProvider?.(toolName);
      if (order !== null && order !== undefined && order.length >= 2) {
        return await this.executeWithFallbackOrder(toolName, argumentsJson, callId, order);
      }
    }
    const builtinDescriptor = BUILTIN_TOOL_DESCRIPTORS.find(
      (descriptor) => descriptor.name === toolName,
    );
    if (builtinDescriptor !== undefined) {
      try {
        const result = await executeBuiltinTool(toolName, argumentsJson, {
          workspaceBoundary: this.options.workspaceBoundary,
          temporaryDirectoryPath: this.options.temporaryDirectoryPath,
          requestingAgentInstanceId:
            this.options.requestingAgentInstanceId ?? "unknown-agent",
          backupServicePort: this.options.backupServicePort ?? null,
          vault: this.options.vault ?? null,
          deletionController: this.options.deletionController ?? null,
          protectedStoragePolicy: this.options.protectedStoragePolicy,
          taskSequenceStatusController:
            this.options.taskSequenceStatusController ?? null,
          collaborationInboxReadPort:
            this.options.collaborationInboxReadPort ?? null,
          sensitiveContentAccessPolicy:
            this.options.sensitiveContentAccessPolicy ?? null,
          /** SENSITIVE-VIEW-01：打码保险库（未装配 ⇒ 保持命中即拒）。 */
          sensitivePlaceholderVault:
            this.options.sensitivePlaceholderVault ?? null,
          /** SEC-02-03：把"生产必须要求策略"透传给内置工具执行上下文。 */
          requireSensitiveContentPolicy:
            this.options.requireSensitiveContentPolicy === true,
          readSuppressionLedger: this.options.readSuppressionLedger ?? null,
          localToolPolicyEngine: this.options.localToolPolicyEngine ?? null,
          ponderGitRepositoryPath: this.options.ponderGitRepositoryPath ?? null,
          taskExecutionId: this.options.taskExecutionId ?? null,
          agentEditIntentGuard: this.options.agentEditIntentGuard ?? null,
          evidenceBundleBuilder: this.options.evidenceBundleBuilder ?? null,
          evidenceSearchAgent: this.options.evidenceSearchAgent ?? null,
          evidenceQueryGuard: this.options.evidenceQueryGuard ?? null,
          factVerificationClaimIdentifier:
            this.options.factVerificationClaimIdentifier ?? null,
          processExecutionController:
            this.options.processExecutionController ?? null,
          processExecutionOwnership:
            this.options.processExecutionOwnership ?? null,
          artifactManifestStore: this.options.artifactManifestStore ?? null,
          environmentProposalStore: this.options.environmentProposalStore ?? null,
          fileViewService: this.options.fileViewService ?? null,
          resolveCallerHierarchyLevel: this.options.resolveCallerHierarchyLevel ?? null,
          recordReadViewEvent: this.options.recordReadViewEvent ?? null,
          resolveAssignedFileList: this.options.resolveAssignedFileList ?? null,
          resolveTaskWriteScope: this.options.resolveTaskWriteScope ?? null,
      ...(this.options.submitTieredAuthorizationRequest === undefined
        ? {}
        : { submitTieredAuthorizationRequest: this.options.submitTieredAuthorizationRequest }),
      ...(this.options.replyToTaskPublisher === undefined
        ? {}
        : { replyToTaskPublisher: this.options.replyToTaskPublisher }),
      ...(this.options.closeCentralTask === undefined
        ? {}
        : { closeCentralTask: this.options.closeCentralTask }),
          ...(this.options.runInstalledEnvironmentCommand === undefined
            ? {}
            : { runInstalledEnvironmentCommand: this.options.runInstalledEnvironmentCommand }),
          ...(this.options.projectIdentifier === undefined
            ? {}
            : { projectIdentifier: this.options.projectIdentifier }),
          ...(this.options.missionIdentifier === undefined
            ? {}
            : { missionIdentifier: this.options.missionIdentifier }),
        });
        if (
          result.producedArtifacts !== undefined &&
          this.options.onProducedArtifacts !== undefined
        ) {
          void Promise.resolve(
            this.options.onProducedArtifacts(result.producedArtifacts),
          ).catch(() => undefined);
        }
        /**
         * REPAIR（T07E-04）：**读取成功后才登记**任务链来源。
         *
         * 放在包装层而不是 builtin 分支里，是为了让**所有返回路径**都经过这里：
         * 提前 return 的超大文件路径不会被绕过计数；读取失败则计入 error 分支，不计数。
         * 未注入预算 ⇒ 行为完全不变。
         */
        if (
          toolName === "readFile" &&
          this.options.taskChainCumulativeBudget !== undefined &&
          this.options.taskChainIdentifier !== undefined
        ) {
          const parsedArguments = JSON.parse(argumentsJson) as { filePath?: unknown };
          if (typeof parsedArguments.filePath === "string") {
            const contentBytes = Buffer.byteLength(result.outputText, "utf8");
            await this.options.taskChainCumulativeBudget.registerTaskChainSource({
              taskChainIdentifier: this.options.taskChainIdentifier,
              agentInstanceId: this.options.requestingAgentInstanceId ?? "unknown-agent",
              canonicalSourceIdentity: parsedArguments.filePath,
              contentBytes,
              estimatedTokenCount: Math.ceil(contentBytes / 4),
            });
          }
        }
        return {
          kind: "success",
          callId,
          outputText: result.outputText,
          isSideEffectFree: result.isSideEffectFree,
          ...(result.producedArtifacts === undefined
            ? {}
            : { producedArtifacts: result.producedArtifacts }),
        };
      } catch (error) {
        return {
          kind: "error",
          callId,
          errorCode:
            error instanceof DomainError ? error.errorCode : "tool-execution-failed",
          errorMessage: (error as Error).message,
          isIdempotencyConfirmed: false,
          /**
           * 2026-10-10 RELIABILITY-01-02 返修：此处原**完全省略** `sideEffectStatus`，
           * 于是工具自己声明的"确定无副作用"（`SideEffectNoneError`，例如排他创建遇到
           * 已存在、`replaceFileContent` 备份后 TOCTOU 中止）被**丢弃**，
           * 门禁只能按 `unknown` 结算 ⇒ 预留进入 `requires-reconciliation`，
           * 该逻辑操作永久无法重试，尽管从未写入任何字节。
           * 现在如实透传：工具明确自报"确定未进入副作用通道"（`SideEffectNoneError`），
           * 或错误码属于**前置拒绝**集合（如敏感内容禁读、工具未注册）时报 none。
           */
          sideEffectStatus:
            error instanceof SideEffectNoneError ||
            (error instanceof DomainError && isExecutionRefusalErrorCode(error.errorCode))
              ? ("none" as const)
              : ("unknown" as const),
        };
      }
    }
    const customHandler = this.options.customToolHandlers?.get(toolName);
    if (customHandler !== undefined) {
      try {
        return await customHandler(argumentsJson, callId);
      } catch (error) {
        return {
          kind: "error",
          callId,
          errorCode:
            error instanceof DomainError ? error.errorCode : "tool-execution-failed",
          errorMessage: (error as Error).message,
          isIdempotencyConfirmed: false,
          sideEffectStatus:
            error instanceof DomainError && isExecutionRefusalErrorCode(error.errorCode)
              ? ("none" as const)
              : ("unknown" as const),
        };
      }
    }
    return {
      kind: "error",
      callId,
      errorCode: "tool-execution-failed",
      errorMessage: `工具 ${toolName} 未提供实现`,
      isIdempotencyConfirmed: false,
    };
  }

  /**
   * TEMP-TOOL-01：按兜底顺序依次尝试实现；首个成功即返回，全部失败返回末次错误。
   * 元素等于目标工具名自身 ⇒ 原始实现（跳过兜底再展开）；其他实现回走
   * execute 完整裁决（权限/门禁/审计各自独立），失败的副作用结算由
   * execute 内部照常处理。
   */
  private async executeWithFallbackOrder(
    toolName: string,
    argumentsJson: string,
    callId: string,
    order: ReadonlyArray<string>,
  ): Promise<ToolCallResult> {
    let lastError: ToolCallResult | null = null;
    const visited = new Set<string>();
    for (const implementation of order) {
      if (visited.has(implementation)) continue;
      visited.add(implementation);
      const result =
        implementation === toolName
          ? await this.executeWithRetryOnAbort(toolName, argumentsJson, callId, true)
          : await this.execute(
              implementation,
              argumentsJson,
              `${callId}/fallback:${implementation}`,
              new AbortController().signal,
            );
      if (result.kind === "success") {
        return result;
      }
      lastError = result;
    }
    return (
      lastError ?? {
        kind: "error",
        callId,
        errorCode: "tool-execution-failed",
        errorMessage: `工具 ${toolName} 的兜底顺序表为空`,
        isIdempotencyConfirmed: false,
      }
    );
  }
}



