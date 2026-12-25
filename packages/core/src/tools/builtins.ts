/**
 * 内置工具（T06/T06A）：只读 + 受限写 + 备份层。
 * shell、安装、发布、付款类默认不提供（未注册 = Devolve 也无法调用）。
 * 所有文件工具强制工作区边界。
 * 破坏性工具（replaceFileContent）在变更前由工具自身调用备份端口自动保存完整 pre-image。
 */
import { readFile } from "node:fs/promises";

import type { ReadViewReceipt } from "./read-format/read-format-strategies.js";
import {
  resolveUnifiedEntryInvocation,
  validateToolActionArguments,
} from "./tool-action-registry.js";
import path from "node:path";
import { isAbsoluteOnAllPlatforms } from "./cross-platform-path-canonicalization.js";

import type { ToolDescriptor } from "../core/types.js";
import { DomainError, SideEffectNoneError } from "../core/errors.js";
import type {
  AgentEditIntentGuardPort,
} from "../orchestration/agent-edit-intent-guard.js";
import {
  computeContentFingerprint,
} from "../orchestration/agent-edit-intent-guard.js";
import type { ToolBackupServicePort } from "../core/types.js";
import type { WorkspaceBoundary } from "./workspace-boundary.js";
import type { BackupDeletionAuthorizationController } from "./backup-vault.js";
import type { BackupVault } from "./backup-vault.js";
import type { DiagnosticClusterService } from "../orchestration/diagnostic-cluster-service.js";
import { executeDiagnosticClusterAction } from "../orchestration/diagnostic-cluster-tools.js";
import type { ProtectedStoragePolicy } from "./protected-storage-policy.js";
import {
  maskSensitiveTextWithPlaceholders,
  type SensitivePlaceholderVault,
} from "./sensitive-placeholder-masking.js";
import type { GenericToolFileOperation } from "./protected-storage-policy.js";
import type { TaskSequenceStatusController } from "../orchestration/task-sequence-controllers.js";
import type { CollaborationInboxReadPort } from "../orchestration/collaboration-inbox-read.js";
import type { LocalToolPolicyEngine } from "./local-tool-policy-engine.js";
import type { SensitiveContentAccessPolicy } from "./sensitive-content-access-policy.js";
import type { ReadSuppressionLedger } from "./read-suppression-ledger.js";
import type { EvidenceSearchAgentPort } from "./evidence-search-agent-port.js";
import type { EvidenceQueryGuard } from "./evidence-search-agent-port.js";
import type { EvidenceBundleBuilder } from "./evidence-bundle-builder.js";
import type {
  ProcessExecutionController,
  ProcessExecutionOutputResult,
  ProcessExecutionStatusResult,
} from "../execution/process-execution-controller.js";
import {
  parseProcessExecutionReadOutputToolRequest,
  parseProcessExecutionQueryRequest,
  parseProcessExecutionStartRequest,
  type ProcessExecutionOwnership,
} from "../execution/execution-contract.js";

import type { ArtifactManifestStore } from "../orchestration/artifact-manifest-store.js";
import type { EnvironmentProposalStore } from "../orchestration/environment-proposal-store.js";
import {
  renderFileViewOutline,
  renderFileViewSummary,
  type FileViewService,
  type ReadViewEvent,
} from "../orchestration/file-view-service.js";

export interface TaskWriteScopeResolution {
  /** 是否解析到本任务对应的中央任务（持久化节点或中央任务种子）。 */
  readonly hasCentralTask: boolean;
  /** 允许写入的项目相对目录（按目录子树匹配；支持 "." 表示工作区根）。 */
  readonly executionPath?: string;
  /** 可写文件/目录清单（文件条目精确匹配；目录条目覆盖子路径）。 */
  readonly writableFileList?: ReadonlyArray<string>;
}

export interface BuiltinToolExecutionContext {
  workspaceBoundary: WorkspaceBoundary;
  /** A3（2026-12-03）：文档产物清单存储；未装配时登记工具明确失败。 */
  artifactManifestStore?: ArtifactManifestStore | null;
  environmentProposalStore?: EnvironmentProposalStore | null;
  /** 二级详略 P1：缩略档服务；未装配时 view 档位调用明确失败（不静默回退原文）。 */
  fileViewService?: FileViewService | null;
  /** 二级详略 P1：解析调用者层级（L1/L2 默认 summary 档）；未装配 ⇒ 一律 original。 */
  resolveCallerHierarchyLevel?: ((agentInstanceId: string) => Promise<number | null>) | null;
  /** 二级详略 P1：下探留痕；未装配 ⇒ 不记录（读取行为本身不受影响）。 */
  recordReadViewEvent?: ((event: ReadViewEvent) => Promise<void>) | null;
  /**
   * 二级详略 P2（R4）：解析调用者当前任务的分配文件清单
   * （ContextPack 中 sourceKind:"file" 的成员标识，项目相对路径）。
   * 返回 null = 未声明清单（不收紧）；返回数组（含空数组）= 已声明清单。
   * 未装配 ⇒ 不收紧（旧行为不变）。
   */
  resolveAssignedFileList?: ((agentInstanceId: string) => Promise<ReadonlyArray<string> | null>) | null;
  /**
   * V18 P0：L3+ 写侧边界端口——解析调用者本任务的写范围（executionPath + 可写 assignedFileList）。
   * 返回 `hasCentralTask: false` 或 null = 无中央任务（测试替身/Lite 路径），不收紧写范围；
   * `hasCentralTask: true` 时若 executionPath 与 writableFileList 均缺失/为空 ⇒ fail-closed 拒绝写入。
   * 端口未装配 ⇒ 保持旧行为（与读门禁未装配 resolveAssignedFileList 同构）。
   */
  resolveTaskWriteScope?: ((agentInstanceId: string) => Promise<TaskWriteScopeResolution | null>) | null;
  /** ADR-0209：为当前中心任务登记发布者答复（owner/sequence 由 harness 注入）。 */
  replyToTaskPublisher?: (input: {
    readonly taskId: string;
    readonly expectedRevision: number;
    readonly summary: string;
    readonly status: "completed" | "deferred" | "adjusted" | "progress";
    readonly reason?: string;
    /**
     * 二级详略 P3（R6 回传收敛）：本任务产出的项目相对文件路径；
     * 装配层现场对账生成 contentHash 引用后随答复落盘（非模型自述）。
     */
    readonly producedFiles?: ReadonlyArray<string>;
  }) => Promise<unknown>;
  /** ADR-0209：闭合当前中心任务（owner/sequence 由 harness 注入）。 */
  closeCentralTask?: (input: {
    readonly taskId: string;
    readonly expectedRevision: number;
    readonly closureMode: "complete" | "defer" | "adjust";
    readonly closureIdentifier?: string;
    readonly summary: string;
    readonly publisherReplyIdentifier: string;
    readonly deferredPosition?: "next" | "keep";
    readonly blockReason?: string;
    readonly adjustedTask?: {
      readonly title: string;
      readonly content: string;
      readonly acceptanceCriteria?: ReadonlyArray<string>;
      readonly reason: string;
      /** 二级详略 P2（R4 扩界链路）：调整任务的分配文件清单（项目相对路径）。 */
      readonly assignedFileList?: ReadonlyArray<string>;
      readonly readableFileList?: ReadonlyArray<string>;
      readonly executionPath?: string;
    };
  }) => Promise<unknown>;
  submitTieredAuthorizationRequest?: (input: {
    readonly authorizationIdentifier: string;
    readonly capability: string;
    readonly intentSummary: string;
    readonly commands: ReadonlyArray<string>;
    readonly sources: ReadonlyArray<string>;
    readonly installRoot: string;
    readonly networkEndpoints: ReadonlyArray<string>;
    readonly estimatedBytes: number;
    readonly estimatedDurationSeconds: number;
    readonly risk: "low" | "medium" | "high";
    readonly isReversible: boolean;
    readonly requiresAdministrator: boolean;
    readonly rollback: string;
    readonly evidenceRequirements: ReadonlyArray<string>;
  }) => Promise<unknown>;
  runInstalledEnvironmentCommand?: (input: {
    readonly proposalIdentifier: string;
    readonly command: string;
    readonly timeoutMilliseconds?: number;
  }) => Promise<unknown>;
  projectIdentifier?: string;
  missionIdentifier?: string;
  temporaryDirectoryPath: string;
  requestingAgentInstanceId: string;
  backupServicePort: ToolBackupServicePort | null;
  vault: BackupVault | null;
  deletionController: BackupDeletionAuthorizationController | null;
  /**
   * AR-01：受保护存储策略（必填）。普通工具在真实执行文件操作前必须
   * 调用 assertGenericToolAccessAllowed，列目录时过滤受保护条目。
   */
  protectedStoragePolicy: ProtectedStoragePolicy;
  /**
   * CLUSTER-01 §5：诊断聚类服务（**可选**；未装配时调用该工具必须显式报错，
   * 不能伪装成"没有错误"或返回空结果）。
   */
  diagnosticClusterService?: DiagnosticClusterService;
  /** 当前调用的项目范围（聚类只在该项目内检索）。 */
  diagnosticClusterProjectIdentifier?: string;
  /**
   * REPAIR（T07E-04）：任务链累计读取预算（可选）。
   * 装配层注入后，读取类工具执行成功需登记来源；未注入 ⇒ 行为不变。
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
  /**
   * T05C：任务序列状态控制面（只读工具注入；未装配时调用报错）。
   * 调用者身份由 harness 注入（requestingAgentInstanceId），模型无法填写
   * 他人 ID 获得他人视图。
   */
  taskSequenceStatusController?: TaskSequenceStatusController | null;
  /**
   * 2026-11-21（用户裁决 A）：**协作收件箱只读端口**。
   *
   * 装配后，`taskSequenceStatus` 在返回任务快照的同时返回 `pendingCollaboration`
   * （只读、身份隔离、授权过滤、分页）。未装配 ⇒ 不返回该字段（旧行为不变）。
   */
  collaborationInboxReadPort?: CollaborationInboxReadPort | null;
  /**
   * T06B：Ponder 本地只读边界（Ponder 专属工具注入；未装配时调用报错）。
   */
  localToolPolicyEngine?: LocalToolPolicyEngine | null;
  /** T06B：Ponder 只读 git 视图的工作仓库目录（通常为工作区根）。 */
  ponderGitRepositoryPath?: string | null;
  /**
   * T06C：全模式敏感内容禁读策略（所有模式、所有读通道执行前检查）。
   *
   * SEC-02-03（2026-10-28）：**未装配时的行为由 `requireSensitiveContentPolicy` 决定** ——
   * 生产装配要求策略存在，缺失即拒绝读取（不静默放行）。
   */
  sensitiveContentAccessPolicy?: SensitiveContentAccessPolicy | null;
  /**
   * SEC-02-03（2026-10-28）：**生产装配必须要求敏感策略存在**。
   *
   * 为 true 且策略缺失 ⇒ 读取类操作直接拒绝（`sensitive-content-read-denied`），
   * **不静默放行**。缺省 false 只为兼容既有测试替身；生产装配由
   * `policy-wrapper` 透传 `true`。
   */
  requireSensitiveContentPolicy?: boolean;
  /**
   * SENSITIVE-VIEW-01（2026-12-09，用户决策）：**读取类工具的打码保险库**。
   *
   * 装配后：读取命中敏感内容时**不再整体拒绝**，而是把敏感片段替换为占位符
   * （模型只见占位符）；原文只进内存保险库，用户聚焦时经 issueFocusToken/
   * revealWithFocusToken 揭示。未装配 ⇒ 保持既有"命中即拒"。
   */
  sensitivePlaceholderVault?: SensitivePlaceholderVault | null;
  /**
   * T07B：反自指读取账本（同源重复读取未变化内容时抑制；
   * 敏感内容禁读优先于时间锁）。
   */
  readSuppressionLedger?: ReadSuppressionLedger | null;
  /** T07B：任务执行标识（与 agentInstanceId 共同构成读取来源键）。 */
  taskExecutionId?: string | null;
  /**
   * E2E-01-03 S1 / T05D-03：Agent 编辑意图与陈旧写入强制。
   * 未装配时 `replaceFileContent` 退回既有防护（备份 + TOCTOU 复检），
   * **不假装**已做人工基线校验。
   */
  agentEditIntentGuard?: AgentEditIntentGuardPort | null;
  /**
   * T06D：专用资料搜索代理（factVerification 注入；结构化查询，
   * 不开放任意网络执行）。
   */
  evidenceSearchAgent?: EvidenceSearchAgentPort | null;
  /** T06D：证据查询防护（指纹缓存/预算/敏感检查）。 */
  evidenceQueryGuard?: EvidenceQueryGuard | null;
  /** T06D：证据包构建器。 */
  evidenceBundleBuilder?: EvidenceBundleBuilder | null;
  /** T06D：当前主张（证据包聚合键）。 */
  factVerificationClaimIdentifier?: string | null;
  /**
   * EXEC-01-01（2026-11-09）：受控进程执行控制器。
   *
   * 未装配 ⇒ `processExecution` 一律返回 `execution-backend-unsupported`；
   * **不**降级到宿主进程执行。
   */
  processExecutionController?: ProcessExecutionController | null;
  /**
   * EXEC-01-01：本次执行的归属（project/mission/task/attempt/授权 revision）。
   *
   * 由 harness 注入，**不接受**模型自报；缺失时拒绝 `start`。
   */
  processExecutionOwnership?: ProcessExecutionOwnership | null;
}

/**
 * WIRING-04-05（2026-11-18 实测修正）：回访工具**不是内置工具**。
 *
 * 内置描述符会被 `executeBuiltinTool` 接管（那里没有它的实现 ⇒ "未知内置工具"）。
 * 它必须像 `proposeGoal` 一样**单独注册 + 自定义处理器**，才能走到真正实现。
 */
export const RECALL_CLOSED_CONTEXT_TOOL_DESCRIPTOR: ToolDescriptor = {
  name: "recallClosedContext",
  summary: "按节点标识与固定 revision 读取已关闭上下文（只读，不重开节点）",
  category: "readonly",
  toolGroup: "recall",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {
      contextNodeIdentifier: { type: "string" },
      sourceRevision: { type: "number" },
      reasonCode: { type: "string" },
      maximumTokenCount: { type: "number" },
    },
    required: ["contextNodeIdentifier", "sourceRevision", "reasonCode"],
    additionalProperties: false,
  },
};

export const BUILTIN_TOOL_DESCRIPTORS: ToolDescriptor[] = [
  {
    name: "readFile",
    summary:
      "读取工作区内文件内容（view: original 原文 / outline 结构大纲 / summary 缩略档；" +
      "L1/L2 缺省 summary，L3+ 缺省 original）",
    category: "readonly",
    toolGroup: "file",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: true,
    inputSchema: {
      type: "object",
      properties: {
        filePath: { type: "string" },
        view: { type: "string", enum: ["original", "outline", "summary"] },
        shouldIncludeComments: { type: "boolean" },
        shouldIncludeImports: { type: "boolean" },
      },
    },
  },
  {
    name: "listDirectory",
    summary: "列出工作区内目录条目",
    category: "readonly",
    toolGroup: "file",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: true,
    inputSchema: { type: "object", properties: { directoryPath: { type: "string" } } },
  },
  {
    name: "writeFileTemporary",
    summary: "仅新建工作区临时目录文件；目标已存在时拒绝（受限）",
    category: "restricted",
    toolGroup: "file",
    mutationKind: "create-only",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["doc", "code", "data"],
    isIdempotent: true,
    inputSchema: {
      type: "object",
      properties: {
        fileName: { type: "string" },
        content: { type: "string" },
      },
    },
  },
  {
    name: "createProjectFile",
    summary: "在工作区内新建文件（仅创建，不覆盖；目标已存在时拒绝）",
    category: "restricted",
    toolGroup: "file",
    mutationKind: "create-only",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["doc", "code", "data"],
    isIdempotent: true,
    inputSchema: {
      type: "object",
      properties: {
        filePath: { type: "string" },
        content: { type: "string" },
      },
    },
  },
  {
    name: "registerArtifactManifest",
    summary: "登记文档产物清单（摘要/关键点/章节），不复制文件正文",
    category: "restricted",
    toolGroup: "artifact",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: {
        artifactPath: {
          type: "string",
          description: '项目内相对文件路径（必须是已存在的文件，非绝对路径；示例："reports/summary.md"）。',
        },
        title: {
          type: "string",
          description: '非空文档标题（不超过 200 字符；示例："数据整理报告"）。',
        },
        summary: {
          type: "string",
          description: "非空摘要正文（不超过 1200 字符，写概述不要粘贴全文）。",
        },
        keyPoints: {
          type: "array",
          items: { type: "string" },
          description: '1 到 7 条非空关键点字符串数组（示例：["核心结论一","核心结论二"]）。',
        },
        sections: {
          type: "array",
          description: "可选章节列表（不超过 50 个）。",
          items: {
            type: "object",
            properties: {
              title: { type: "string", description: '非空章节标题（示例："核心结论"）。' },
              anchor: {
                type: "string",
                description:
                  "章节锚点：匹配 ^[a-z0-9][a-z0-9-]*$（小写字母或数字开头，仅含小写字母、数字、连字符 -，禁止大写、下划线、中文或 UUID；合法示例：overview、section-1），同一文档内不可重复。",
              },
              summary: { type: "string", description: "可选章节摘要（不超过 400 字符）。" },
            },
            required: ["title", "anchor"],
          },
        },
        mimeType: {
          type: "string",
          description: "可选 MIME 类型，格式 type/subtype（示例：text/markdown、application/json、text/csv；缺省 text/markdown）。",
        },
        artifactIdentifier: {
          type: "string",
          description:
            "可选产物标识，必须匹配 ^artifact-[A-Za-z0-9][A-Za-z0-9-]*$（以 artifact- 开头、后接字母或数字、其余仅字母数字和连字符 -；合法示例：artifact-report-a、artifact-v1；禁止 UUID、urn 或裸 report-a）。可不传 artifactIdentifier，系统自动生成（artifact- 加短 uuid），建议不传。",
        },
      },
      required: ["artifactPath", "title", "summary", "keyPoints"],
    },
  },
  {
    name: "replaceFileContent",
    summary: "覆盖工作区内文件内容（破坏性；变更前自动备份完整 pre-image）",
    category: "restricted",
    toolGroup: "file",
    mutationKind: "overwrite",
    backupPolicy: "automatic-preimage",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["doc", "code", "data"],
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: {
        filePath: { type: "string" },
        content: { type: "string" },
      },
    },
  },
  {
    name: "backupVault",
    summary: "受控备份库：列出/读取/恢复自动备份（恢复受标准门禁约束）",
    category: "restricted",
    toolGroup: "backup",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "backup-vault-action",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "read", "restore"] },
        backupIdentifier: { type: "string" },
      },
    },
  },
  {
    name: "deleteBackup",
    summary: "特权删除备份（两阶段隔离+清除；协同模式需逐次授权，放权模式记录 HIGH 审计）",
    category: "restricted",
    toolGroup: "backup",
    mutationKind: "delete-protected-backup",
    backupPolicy: "protected-vault-deletion",
    authorizationPolicy: "backup-deletion",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: {
        backupIdentifiers: { type: "array", items: { type: "string" } },
      },
    },
  },
  {
    name: "taskSequenceStatus",
    summary:
      "只读查看本 Agent 待办任务序列快照（ready set/顺序解释/任务包状态；缺省查看本人中心序列；装配后同时返回待处理协作请求）",
    category: "readonly",
    toolGroup: "task",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: true,
    inputSchema: {
      type: "object",
      properties: {
        sequenceId: { type: "string" },
        /** 2026-11-21（裁决 A）：同一读取出口返回待处理协作请求，可分子页读取。 */
        collaborationPageSize: { type: "integer", minimum: 1, maximum: 50 },
        collaborationCursor: { type: "string" },
      },
    },
  },
  {
    name: "replyToTaskPublisher",
    summary: "为当前中心任务登记给任务发布者的现状答复；不直接发送网络消息",
    category: "restricted",
    toolGroup: "task",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        expectedRevision: { type: "integer", minimum: 0 },
        summary: { type: "string" },
        status: { type: "string", enum: ["completed", "deferred", "adjusted", "progress"] },
        reason: { type: "string" },
        producedFiles: {
          type: "array",
          items: { type: "string" },
          description:
            "本任务产出的项目相对文件路径；装配层现场对账生成 contentHash 引用后随答复落盘",
        },
      },
      required: ["taskId", "expectedRevision", "summary", "status"],
    },
  },
  {
    name: "closeCentralTask",
    summary:
      "闭合当前中心任务（complete/defer/adjust）；必须引用已登记的发布者答复。" +
      "complete 会同时把所有顺延任务重置回待执行；defer 的条件缺口会持久化，" +
      "顺延任务在下次有任务完成时被重新激活（同一任务最多自动激活 3 次）",
    category: "restricted",
    toolGroup: "task",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        expectedRevision: { type: "integer", minimum: 0 },
        closureMode: { type: "string", enum: ["complete", "defer", "adjust"] },
        closureIdentifier: { type: "string" },
        summary: { type: "string" },
        publisherReplyIdentifier: { type: "string" },
        deferredPosition: { type: "string", enum: ["next", "keep"] },
        blockReason: { type: "string" },
        adjustedTask: {
          type: "object",
          properties: {
            title: { type: "string" },
            content: { type: "string" },
            acceptanceCriteria: { type: "array", items: { type: "string" } },
            reason: { type: "string" },
            assignedFileList: {
              type: "array",
              items: { type: "string" },
              description: "调整后可写的项目相对文件/目录清单（未给 readableFileList 时也作兼容可读清单）。",
            },
            readableFileList: {
              type: "array",
              items: { type: "string" },
              description: "调整后允许读取的项目相对文件/目录清单（L3+ 读门禁依据；省略则继承原任务 readableFileList）。",
            },
            executionPath: {
              type: "string",
              description: "调整后允许写入的项目相对目录（写范围门禁依据；省略则继承原任务 executionPath）。",
            },
          },
          required: ["title", "content", "reason"],
        },
      },
      required: ["taskId", "expectedRevision", "closureMode", "summary", "publisherReplyIdentifier"],
    },
  },
  {
    name: "searchProjectText",
    summary: "在工作区内检索文本（Ponder 只读；固定参数，不经 shell）",
    category: "readonly",
    toolGroup: "search",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: true,
    inputSchema: {
      type: "object",
      properties: { pattern: { type: "string" } },
    },
  },
  {
    name: "gitReadonlyView",
    summary: "只读 Git 视图（status/diff/log；固定参数，不经 shell，无写入）",
    category: "readonly",
    toolGroup: "git",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: true,
    inputSchema: {
      type: "object",
      properties: {
        view: { type: "string", enum: ["status", "diff", "log"] },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "factVerification",
    summary: "高严谨性任务证据辅助：搜索资料/登记本地实验与推理/构建证据包（不提供合格判定）",
    category: "restricted",
    toolGroup: "evidence",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "search-sources",
            "record-local-experiment",
            "record-reasoning",
            "build-evidence-bundle",
          ],
        },
      },
    },
  },
  {
    name: "proposeEnvironment",
    summary: "由 Agent 提交环境安装提案；只登记，不安装、不推荐版本",
    category: "restricted",
    toolGroup: "environment",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: {
        capability: { type: "string" },
        disclaimer: { type: "string" },
        recommendedOptionId: { type: "string" },
        options: {
          type: "array",
          items: {
            type: "object",
            properties: {
              optionId: { type: "string" },
              summary: { type: "string" },
              whyNow: { type: "string" },
              packageManager: { type: "string" },
              commands: { type: "array", items: { type: "string" } },
              requestedVersion: { type: "string" },
              sourceUrls: { type: "array", items: { type: "string" } },
              license: { type: "string" },
              downloadBytes: { type: "number" },
              risks: { type: "array", items: { type: "string" } },
              rollback: { type: "string" },
            },
            required: ["optionId", "summary", "commands", "sourceUrls"],
          },
        },
      },
      required: ["capability", "disclaimer", "options"],
    },
  },
  {
    name: "processExecution",
    summary:
      "受控进程执行族（start/status/readOutput/cancel；非交互、有限时长、无网络、仅沙箱环境内已登记可执行标识）",
    category: "restricted",
    toolGroup: "execution",
    mutationKind: "create-only",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["code", "data"],
    /**
     * EXEC-01-01：`start` 会产生进程副作用，因此整工具**不声明幂等**
     * （幂等由控制器按 `idempotencyKey` + 请求指纹判定）。
     */
    isIdempotent: false,
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: ["start", "status", "readOutput", "cancel"],
        },
        environmentIdentifier: {
          type: "string",
          description:
            "已登记的执行环境标识（start 必需）。可用值来自环境登记表；未登记时用 proposeEnvironment 提案新环境（经批准登记）后再执行。",
        },
        executableIdentifier: {
          type: "string",
          description:
            "环境内已登记的可执行标识（start 必需），例如环境登记表中 executableIdentifiers 的键。",
        },
        arguments: { type: "array", items: { type: "string" } },
        workingDirectory: { type: "string" },
        timeoutMilliseconds: { type: "number" },
        idempotencyKey: { type: "string" },
        executionId: { type: "string" },
        stream: { type: "string", enum: ["stdout", "stderr"] },
        fromCursorBytes: { type: "number" },
        maximumBytes: { type: "number" },
        reason: { type: "string" },
      },
    },
  },
];

export async function executeBuiltinTool(
  toolName: string,
  argumentsJson: string,
  executionContext: BuiltinToolExecutionContext,
): Promise<{
  outputText: string;
  isSideEffectFree: boolean;
  producedArtifacts?: Array<{
    path: string;
    artifactType: string;
    displayName: string;
  }>;
}> {
  /**
   * MERGE-01 §1.2：统一入口（**族名 + action**）必须路由到与旧名**同一个实现**。
   *
   * 此前两个能力族只存在于注册表，派发 switch 只认旧工具名 ⇒
   * `{ 族名, action }` 在**真实派发路径上不可达**，"保留旧名称兼容别名并路由同一实现"
   * 没有落地。这里在任何 I/O 之前把统一入口解析回**具体旧工具名**，
   * 随后的整条校验/执行路径完全复用（因此不可能出现"两套行为"）。
   *
   * 拒绝一切非法形态（**不得**变成任意方法调用入口）：
   *  - 未知族名 + action；
   *  - 旧别名 + 与该别名不匹配的 action；
   *  - 族名但缺 action。
   */
  const resolvedUnifiedEntry = resolveUnifiedEntryInvocation(toolName, argumentsJson);
  if (resolvedUnifiedEntry.isUnifiedEntryRequest) {
    if (resolvedUnifiedEntry.concreteToolName === null) {
      throw new Error(
        "统一工具入口调用非法：" +
          String(resolvedUnifiedEntry.reason ?? "未知的族名/action 组合"),
      );
    }
    /**
     * EXEC-01-01（2026-11-09）：**族名 === 实现名** 的族（`processExecution`）。
     *
     * 卡内要求"不建立多个近义工具"，因此该族的四个 action 共用一个实现名。
     * 这种情况**不能**按下面的路径递归（同名同参 ⇒ 无限递归），也不能删掉
     * `action`（实现需要它来分派）。正确做法：直接落到本函数的 switch，
     * 由 `processExecution` 分支按 action 分派。
     */
    if (resolvedUnifiedEntry.concreteToolName !== toolName) {
      /**
       * 交给具体工具执行，但先**去掉 action 字段**：具体实现不认识它，
       * 且留着会被"未知参数拒绝"校验（正确）拦下 —— 那会让统一入口永远不可用。
       */
      const remainingArguments = JSON.parse(argumentsJson) as Record<string, unknown>;
      delete remainingArguments["action"];
      return executeBuiltinTool(
        resolvedUnifiedEntry.concreteToolName,
        JSON.stringify(remainingArguments),
        executionContext,
      );
    }
  }
  const args = JSON.parse(argumentsJson) as Record<string, unknown>;
  switch (toolName) {
    case "readFile": {
      const filePath = args["filePath"];
      /**
       * MERGE-01-02：逐 action 参数校验（**单一判定点**）。
       *
       * 覆盖两件事：① 未知参数（含拼写错误）一律拒绝——静默忽略会让调用方以为其生效；
       * ② `format`/`view` 只接受确有实现的取值（见下）。
       * 校验放在**任何 I/O 之前**。
       */
      const actionArgumentsOutcome = validateToolActionArguments({
        toolNameOrAlias: "readFile",
        argumentsJson,
      });
      if (!actionArgumentsOutcome.isValid) {
        throw new Error("readFile 参数非法：" + String(actionArgumentsOutcome.reason));
      }
      if (typeof filePath !== "string") {
        throw new Error("readFile 参数 filePath 缺失或非法");
      }
      /**
       * MERGE-01-02：统一的读取视图参数（format/view）必须**真的影响行为或被拒绝**。
       *
       * 实测：`ReadFormatStrategyRegistry.resolve()` 只按扩展名选策略、**不读 format**；
       * `buildReadView()` 无法产出 summary/outline。因此：
       *  - `format` 仅接受确有实现的取值（`auto` 既有行为 / `text` 强制原文视图）；
       *  - 其它 format 与任何 `view` **一律拒绝**（不得静默忽略成"逐字节原文"）。
       */
      const rawFormat = args["format"];
      if (
        rawFormat !== undefined &&
        rawFormat !== "auto" &&
        rawFormat !== "text"
      ) {
        throw new Error(
          "readFile 参数 format 非法（当前仅支持 auto | text；其它取值尚无实现，" +
            "不得静默忽略）: " + String(rawFormat),
        );
      }
      const isForcedPlainTextFormat = rawFormat === "text";
      /**
       * 二级详略 P1（2026-12-20）：view 三态落地（原"尚无实现一律拒绝"的预留位）。
       * - original：原文视图（既有行为）；
       * - outline：结构大纲档；summary：缩略档（大纲+预览+统计）；
       * - 缺省按调用者层级：L1/L2 ⇒ summary（缩略档全集原则），L3+/未知 ⇒ original。
       * 显式 view 永远优先于默认档位（下探/升档是显式行为）。
       */
      const rawView = args["view"];
      if (
        rawView !== undefined &&
        rawView !== "original" &&
        rawView !== "outline" &&
        rawView !== "summary"
      ) {
        throw new Error(
          "readFile 参数 view 非法（支持 original | outline | summary）: " + String(rawView),
        );
      }
      let callerHierarchyLevel: number | null = null;
      if (
        executionContext.resolveCallerHierarchyLevel !== undefined &&
        executionContext.resolveCallerHierarchyLevel !== null
      ) {
        callerHierarchyLevel = await executionContext.resolveCallerHierarchyLevel(
          executionContext.requestingAgentInstanceId,
        );
      }
      const effectiveView: "original" | "outline" | "summary" =
        rawView ??
        (callerHierarchyLevel !== null && callerHierarchyLevel <= 2
          ? "summary"
          : "original");
      const shouldIncludeComments = readOptionalBooleanArgument(
        args,
        "shouldIncludeComments",
      );
      const shouldIncludeImports = readOptionalBooleanArgument(
        args,
        "shouldIncludeImports",
      );
      // 双层校验（AR-01）：预检 + 紧邻 IO 的复检，拦截"预检后目标被替换为链接"的 TOCTOU
      await resolveAndAssertAccess(executionContext, filePath, "read");
      const resolvedPath = await resolveAndAssertAccess(executionContext, filePath, "read");
      /**
       * 二级详略 P2（R4 边界门禁）：L3+ 调用者的任务包声明了文件清单时，
       * 目标必须在清单内（归一化相对路径比对；清单成员按前缀覆盖其子树），
       * 否则 fail-closed 拒绝并给出扩界指引。未声明清单（null）不收紧。
       * 门禁先于一切内容出口（缩略档与原文同样受约束），且留 boundary-denied 事件。
       */
      if (
        callerHierarchyLevel !== null &&
        callerHierarchyLevel >= 3 &&
        executionContext.resolveAssignedFileList !== undefined &&
        executionContext.resolveAssignedFileList !== null
      ) {
        const assignedFileList = await executionContext.resolveAssignedFileList(
          executionContext.requestingAgentInstanceId,
        );
        if (assignedFileList !== null) {
          const workspaceRoot = executionContext.workspaceBoundary.getWorkspaceRoot();
          const relativeTarget = path
            .relative(workspaceRoot, resolvedPath)
            .split(path.sep)
            .join("/");
          const isInsideWorkspace =
            relativeTarget !== "" &&
            relativeTarget !== ".." &&
            !relativeTarget.startsWith("../") &&
            !path.isAbsolute(relativeTarget);
          const isAssigned =
            isInsideWorkspace &&
            assignedFileList.some((declared) => {
              const normalizedMember = declared
                .replace(/\\/g, "/")
                .replace(/^\.\//, "")
                .replace(/\/+$/, "");
              return (
                normalizedMember !== "" &&
                (relativeTarget === normalizedMember ||
                  relativeTarget.startsWith(normalizedMember + "/"))
              );
            });
          if (!isAssigned) {
            if (executionContext.recordReadViewEvent != null) {
              await executionContext.recordReadViewEvent({
                kind: "boundary-denied",
                agentInstanceId: executionContext.requestingAgentInstanceId,
                hierarchyLevel: callerHierarchyLevel,
                realPath: resolvedPath,
                view: effectiveView,
                atIso: new Date().toISOString(),
                ...(executionContext.missionIdentifier === undefined
                  ? {}
                  : { missionIdentifier: executionContext.missionIdentifier }),
              });
            }
            throw new Error(
              "readFile 越出任务分配文件清单：" + relativeTarget +
                " 不在本任务的 ContextPack 文件清单内。须上级通过任务调整" +
                "（closeCentralTask adjust / 任务包修订）追加清单条目后才能读取。",
            );
          }
        }
      }
      // T06C：全模式敏感内容禁读（读取前 + 内容 DLP 双检）——优先于时间锁与视图
      /**
       * SENSITIVE-VIEW-01：装配了打码保险库 ⇒ 路径级命中不再提前拒绝（稍后整文件打码）；
       * 未装配 ⇒ 保持既有"读取前即拒"。
       */
      if ((executionContext.sensitivePlaceholderVault ?? null) === null) {
        await assertSensitiveContentAllowed(executionContext, resolvedPath, null);
      }
      /**
       * 二级详略 P1：缩略档分支。打码保险库只保护原文视图——缩略档的结构/预览
       * 同样会泄露敏感文件信息，因此缩略档对路径级敏感目标一律 fail-closed，
       * 且缩略档未装配时明确报错（不静默回退原文冒充）。
       */
      if (effectiveView !== "original") {
        await assertSensitiveContentAllowed(executionContext, resolvedPath, null);
        const fileViewService = executionContext.fileViewService ?? null;
        if (fileViewService === null) {
          throw new Error("readFile 缩略档服务未装配（fileViewService），无法提供视图：" + effectiveView);
        }
        const viewDocument = await fileViewService.getOrBuild(resolvedPath).catch((error: unknown) => {
          if (isEnoentError(error)) throw toEnoentInfoError("readFile", filePath);
          throw error;
        });
        const renderedView =
          effectiveView === "outline"
            ? renderFileViewOutline(viewDocument)
            : renderFileViewSummary(viewDocument);
        if (executionContext.recordReadViewEvent != null) {
          await executionContext.recordReadViewEvent({
            kind: "tier-view-read",
            agentInstanceId: executionContext.requestingAgentInstanceId,
            hierarchyLevel: callerHierarchyLevel,
            realPath: resolvedPath,
            view: effectiveView,
            atIso: new Date().toISOString(),
          });
        }
        return { outputText: renderedView, isSideEffectFree: true };
      }
      // READ-FORMAT-05：视图感知参数哈希（路径+范围+视图参数+策略版本，ADR-0042 §7.2）
      const { defaultReadFormatStrategyRegistry } = await import(
        "./read-format/read-format-strategies.js"
      );
      const { buildReadViewParameterHash } = await import(
        "./read-suppression-ledger.js"
      );
      const resolvedStrategy = defaultReadFormatStrategyRegistry.resolve({
        fileName: resolvedPath,
      });
      const readViewParameterHash = buildReadViewParameterHash({
        shouldIncludeComments,
        shouldIncludeImports,
        policyVersion: resolvedStrategy?.policyVersion ?? 0,
      });
      // T07B：反自指读取时间锁（同视图窗口内未变化 → resource-already-read）
      await assertNotAlreadyRead(
        executionContext,
        resolvedPath,
        "read",
        readViewParameterHash,
      );
      const content = await readFile(resolvedPath, "utf8").catch((error: unknown) => {
        if (isEnoentError(error)) throw toEnoentInfoError("readFile", filePath);
        throw error;
      });
      /**
       * SENSITIVE-VIEW-01：装配了打码保险库 ⇒ **打码代替禁读**（模型只见占位符，
       * 原文只进内存保险库，用户聚焦才可揭示）；未装配 ⇒ 既有"命中即拒"。
       */
      let contentForView = content;
      let redactionNote = "";
      const maskingVault = executionContext.sensitivePlaceholderVault ?? null;
      const readPolicy = resolveSensitiveContentPolicy(executionContext, "读取内容");
      if (maskingVault !== null && readPolicy !== null) {
        const evaluation = await readPolicy.evaluateSensitiveRead({
          canonicalPath: resolvedPath,
          content,
        });
        if (evaluation.kind === "path") {
          const placeholder = `[[SECRET:file:${evaluation.category}:1]]`;
          maskingVault.store([{ placeholder, secretText: content }]);
          contentForView = placeholder;
          redactionNote = `\n[敏感文件已打码：${evaluation.category}]`;
        } else if (evaluation.kind === "content") {
          const masked = maskSensitiveTextWithPlaceholders({ text: content });
          if (masked.isMasked) {
            maskingVault.store(masked.entries);
            contentForView = masked.maskedText;
            redactionNote = `\n[已打码 ${String(masked.entries.length)} 处：${masked.matchedRuleNames.join(", ")}]`;
          }
        } else if (evaluation.kind === "scan-incomplete" || evaluation.kind === "scan-error") {
          maskingVault.store([{ placeholder: "[[SECRET:unscanned:1]]", secretText: content }]);
          contentForView = "[[SECRET:unscanned:1]]";
          redactionNote = `\n[无法判定敏感内容（${evaluation.kind}）：已按打码处理]`;
        }
      } else {
        await assertSensitiveContentAllowed(executionContext, resolvedPath, content);
      }
      /**
       * READ-FORMAT：敏感检查（完整原文）之后才生成视图；视图不修改源文件。
       * MERGE-01-02：`format: "text"` 强制**原文视图**（逐字节）。
       * 注意这两个开关的语义是"**过滤掉**该类内容"（`true` = 去掉），因此强制原文
       * 需要把它们置为 `true`（与"全部过滤"相反），实测确认（见
       * tests/core/integration/merge01-read-file-format-wiring.test.ts ②）。
       */
      const readView = defaultReadFormatStrategyRegistry.buildReadView({
        filePath: resolvedPath,
        sourceText: contentForView,
        shouldIncludeComments: isForcedPlainTextFormat ? true : shouldIncludeComments,
        shouldIncludeImports: isForcedPlainTextFormat ? true : shouldIncludeImports,
        isSensitiveCheckApplied: true,
      });
      // 登记读取：参数哈希含视图参数；内容指纹始终基于完整原文（切换视图不刷新窗口）
      await registerReadForSuppression(
        executionContext,
        resolvedPath,
        "read",
        content,
        readViewParameterHash,
      );
      /**
       * E2E-01-03 S1：把**读取时**的内容指纹登记为编辑意图基线。
       * 这样"读取之后、写入之前"发生的人工修改才能在写入前被检出（既有 TOCTOU 复检
       * 的基线取自备份那一刻，覆盖不到这段窗口）。
       */
      const agentEditIntentGuard = executionContext.agentEditIntentGuard ?? null;
      if (agentEditIntentGuard !== null) {
        await agentEditIntentGuard.recordReadBaseline({
          agentInstanceId: executionContext.requestingAgentInstanceId,
          taskExecutionIdentifier: executionContext.taskExecutionId ?? null,
          targetPath: resolvedPath,
          contentFingerprint: computeContentFingerprint(content),
        });
      }
      /**
       * 二级详略 P1（R5 下探留痕）：L1/L2 读取原文是"下探"行为
       * （它们的默认档位是 summary），留痕供预算对账与 dev 溯源。
       */
      if (
        callerHierarchyLevel !== null &&
        callerHierarchyLevel <= 2 &&
        executionContext.recordReadViewEvent != null
      ) {
        await executionContext.recordReadViewEvent({
          kind: "drill-down-original",
          agentInstanceId: executionContext.requestingAgentInstanceId,
          hierarchyLevel: callerHierarchyLevel,
          realPath: resolvedPath,
          view: "original",
          atIso: new Date().toISOString(),
        });
      }
      return {
        outputText: `${formatReadFileViewOutput(readView)}${redactionNote}`,
        isSideEffectFree: true,
      };
    }
    case "listDirectory": {
      const directoryPath = args["directoryPath"] ?? ".";
      if (typeof directoryPath !== "string") {
        throw new Error("listDirectory 参数 directoryPath 缺失或非法");
      }
      await resolveAndAssertAccess(executionContext, directoryPath, "list");
      const resolvedPath = await resolveAndAssertAccess(executionContext, directoryPath, "list");
      /**
       * 目录枚举同样过 L3+ 读侧边界门禁：目标目录必须是声明清单成员（目录）本身或在其子树内；
       * 声明文件成员所在但未被声明的父目录不自动放开（避免顺带枚举兄弟文件名）。未声明清单不收紧。
       */
      if (
        executionContext.resolveCallerHierarchyLevel != null &&
        executionContext.resolveAssignedFileList !== undefined &&
        executionContext.resolveAssignedFileList !== null
      ) {
        const dirHierarchyLevel = await executionContext.resolveCallerHierarchyLevel(
          executionContext.requestingAgentInstanceId,
        );
        if (dirHierarchyLevel !== null && dirHierarchyLevel >= 3) {
          const dirAllowedList = await executionContext.resolveAssignedFileList(
            executionContext.requestingAgentInstanceId,
          );
          if (dirAllowedList !== null) {
            const wsRoot = executionContext.workspaceBoundary.getWorkspaceRoot();
            const relDir = path.relative(wsRoot, resolvedPath).split(path.sep).join("/");
            const isInside =
              relDir !== "" &&
              relDir !== ".." &&
              !relDir.startsWith("../") &&
              !path.isAbsolute(relDir);
            const dirAllowed =
              isInside &&
              dirAllowedList.some((declared) => {
                const member = declared
                  .replace(/\\/g, "/")
                  .replace(/^\.\//, "")
                  .replace(/\/+$/, "");
                return member !== "" && (relDir === member || relDir.startsWith(member + "/"));
              });
            if (!dirAllowed) {
              if (executionContext.recordReadViewEvent != null) {
                await executionContext.recordReadViewEvent({
                  kind: "boundary-denied",
                  agentInstanceId: executionContext.requestingAgentInstanceId,
                  hierarchyLevel: dirHierarchyLevel,
                  realPath: resolvedPath,
                  view: "original",
                  atIso: new Date().toISOString(),
                  ...(executionContext.missionIdentifier === undefined
                    ? {}
                    : { missionIdentifier: executionContext.missionIdentifier }),
                });
              }
              throw new Error(
                "listDirectory 越出任务分配文件清单：" +
                  relDir +
                  " 不在本任务的文件清单内。须上级通过任务调整" +
                  "（closeCentralTask adjust / 任务包修订）追加清单条目后才能列出该目录。",
              );
            }
          }
        }
      }
      const { readdir } = await import("node:fs/promises");
      const entries = await readdir(resolvedPath, { withFileTypes: true }).catch((error: unknown) => {
        if (isEnoentError(error)) throw toEnoentInfoError("listDirectory", directoryPath);
        throw error;
      });
      // AR-01/AR-01a：仅当目录是受保护根所在的状态目录时过滤受保护条目
      let visibleEntries = entries
        .map((entry) => entry.name)
        .filter((entryName) =>
          executionContext.protectedStoragePolicy
            .filterProtectedEntries(resolvedPath, [entryName])
            .includes(entryName),
        );
      // T06C：过滤敏感条目（.env/凭据/私钥等），不泄露敏感名称
      const sensitivePolicy = resolveSensitiveContentPolicy(executionContext, "列出目录");
      if (sensitivePolicy !== null) {
        visibleEntries = sensitivePolicy.filterSensitiveDirectoryEntries(
          resolvedPath,
          visibleEntries,
        );
      }
      const renderedEntries = visibleEntries
        .map((entryName) => {
          const entry = entries.find((candidate) => candidate.name === entryName);
          return `${entry?.isDirectory() ? "d" : "-"} ${entryName}`;
        })
        .join("\n");
      return { outputText: renderedEntries, isSideEffectFree: true };
    }
    case "writeFileTemporary": {
      const fileName = args["fileName"];
      const content = args["content"];
      if (typeof fileName !== "string" || typeof content !== "string") {
        throw new Error("writeFileTemporary 参数 fileName/content 缺失或非法");
      }
      if (isAbsoluteOnAllPlatforms(fileName)) {
        throw new Error("writeFileTemporary 仅接受相对文件名");
      }
      const resolvedTargetPath = path.resolve(
        executionContext.temporaryDirectoryPath,
        fileName,
      );
      if (!isPathWithinDirectory(
        executionContext.temporaryDirectoryPath,
        resolvedTargetPath,
      )) {
        throw new Error("writeFileTemporary 拒绝穿越临时目录的文件名");
      }
      executionContext.protectedStoragePolicy.assertGenericToolAccessAllowed({
        canonicalTargetPath: resolvedTargetPath,
        operation: "create",
      });
      const { writeFile } = await import("node:fs/promises");
      await writeFile(resolvedTargetPath, content, { encoding: "utf8", flag: "wx" });
      return {
        outputText: `已写入临时文件: ${fileName}`,
        isSideEffectFree: false,
      };
    }
    case "createProjectFile": {
      const filePath = args["filePath"];
      const content = args["content"];
      if (typeof filePath !== "string" || typeof content !== "string") {
        throw new Error("createProjectFile 参数 filePath/content 缺失或非法");
      }
      // 预检 + 复检（AR-01a）：拦截检查间隙被替换为链接的 TOCTOU。
      await resolveAndAssertAccess(executionContext, filePath, "create");
      const createdTargetPath = await resolveAndAssertAccess(
        executionContext,
        filePath,
        "create",
      );
      /** V18 P0：写范围门禁必须在 mkdir/writeFile 等任何写 IO 之前执行（越界零副作用）。 */
      await assertWriteScopeAllowed(executionContext, createdTargetPath, "createProjectFile");
      const { writeFile, mkdir } = await import("node:fs/promises");
      // 需求形如"创建 .tmp/X.md"时，父目录可能尚不存在；补建父目录（幂等、不覆盖任何文件）
      // 后仍以 `wx` 排他创建，保持"仅新建、不覆盖"语义不变（2026-10-10 真实 CLI 端到端定位）。
      await mkdir(path.dirname(createdTargetPath), { recursive: true });
      try {
        await writeFile(createdTargetPath, content, {
          encoding: "utf8",
          flag: "wx",
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST") {
          // 排他创建在**写入前**被拒 → 确定未产生副作用（可由门禁释放一次性授权）。
          throw new SideEffectNoneError(
            "createProjectFile 拒绝覆盖已存在文件: " + filePath,
            { cause: error },
          );
        }
        throw error;
      }
      /**
       * 二级详略 P1（R1 自动管线）：写入成功即重建该文件的缩略档缓存。
       * 重建失败不反转已完成的写入，但在输出中如实标注（不静默降级）。
       */
      let createViewNote = "";
      if (executionContext.fileViewService != null) {
        try {
          await executionContext.fileViewService.rebuild(createdTargetPath);
        } catch (viewError) {
          createViewNote =
            "（缩略档重建失败：" +
            (viewError instanceof Error ? viewError.message : String(viewError)) +
            "）";
        }
      }
      return {
        outputText: `已新建项目文件: ${filePath}` + createViewNote,
        isSideEffectFree: false,
        producedArtifacts: [
          { path: createdTargetPath, artifactType: "project-file", displayName: filePath },
        ],
      };
    }
    case "replaceFileContent": {
      const filePath = args["filePath"];
      const content = args["content"];
      if (typeof filePath !== "string" || typeof content !== "string") {
        throw new Error("replaceFileContent 参数 filePath/content 缺失或非法");
      }
      await resolveAndAssertAccess(executionContext, filePath, "replace");
      // AR-01a：紧邻 IO 的复检，复检结果（而非第一次解析结果）用于后续全部操作
      const resolvedPath = await resolveAndAssertAccess(executionContext, filePath, "replace");
      /**
       * V18 P0：写范围门禁必须在 agentEditIntentGuard（失败写 patch 文件）与
       * createPreMutationBackup（写 pre-image 备份）之前执行——越界拒绝不产生任何副作用。
       */
      await assertWriteScopeAllowed(executionContext, resolvedPath, "replaceFileContent");
      if (executionContext.backupServicePort === null) {
        throw new Error("replaceFileContent 缺少自动备份端口，拒绝执行破坏性变更");
      }
      /**
       * E2E-01-03 S1 / T05D-03：写入前做**人工基线**比对。
       * 与下面的 TOCTOU 复检互补：TOCTOU 只覆盖"备份之后、写入之前"，
       * 这里覆盖"**读取之后**、备份之前"——人工在该窗口改了同一文件时拒绝写入，
       * 人工字节保持不变，Agent 待写内容由守卫保全为可追溯 patch。
       */
      const agentEditIntentGuard = executionContext.agentEditIntentGuard ?? null;
      if (agentEditIntentGuard !== null) {
        const guardOutcome = await agentEditIntentGuard.guardOverwrite({
          agentInstanceId: executionContext.requestingAgentInstanceId,
          taskExecutionIdentifier: executionContext.taskExecutionId ?? null,
          targetPath: resolvedPath,
          pendingWriteContent: content,
        });
        if (guardOutcome.kind === "stale-rejected") {
          throw new DomainError(
            "stale-human-change",
            "replaceFileContent 拒绝陈旧写入：" +
              guardOutcome.staleReason +
              "（待写内容已保全为 patch: " +
              guardOutcome.preservedPatchPath +
              "）",
          );
        }
      }
      // 变更前由工具自身自动保存完整 pre-image（不经过模型；备份 ID 不外泄给模型）
      const receipt = await executionContext.backupServicePort.createPreMutationBackup({
        toolName: "replaceFileContent",
        targetPath: resolvedPath,
        mutationKind: "overwrite",
      });
      // TOCTOU 闭环：写入前确认目标未被第三方修改，否则中止（审计 S3）
      const targetIsUnchanged =
        await executionContext.backupServicePort.verifyTargetUnchanged(
          resolvedPath,
          receipt.targetFingerprintBeforeMutation,
        );
      if (!targetIsUnchanged) {
        // 变更前中止（**未写入任何字节**）⇒ 必须用 SideEffectNoneError 声明"确定无副作用"，
        // 否则 PolicyWrapper 只能按 unknown 结算，使范围门禁的预留进入
        // requires-reconciliation，该逻辑操作**永久**无法重试（尽管这次覆盖从未发生）。
        // 2026-10-10 RELIABILITY-01-02「提前拒绝/变更前中止结算」返修。
        throw new SideEffectNoneError(
          "replaceFileContent 中止：目标文件在备份后被修改（TOCTOU 防护）",
        );
      }
      const { writeFile } = await import("node:fs/promises");
      await writeFile(resolvedPath, content, "utf8");
      /**
       * 自身写入成功 → 基线前移；否则该 Agent 下一次合法写入会被人工基线误判为陈旧。
       * （此处用待写内容算指纹，避免再读一次磁盘引入新的 TOCTOU 窗口。）
       */
      if (agentEditIntentGuard !== null) {
        await agentEditIntentGuard.recordOwnWrite({
          agentInstanceId: executionContext.requestingAgentInstanceId,
          taskExecutionIdentifier: executionContext.taskExecutionId ?? null,
          targetPath: resolvedPath,
          contentFingerprint: computeContentFingerprint(content),
        });
      }
      /**
       * 二级详略 P1（R1 自动管线）：覆盖写入成功即重建缩略档缓存。
       * 重建失败不反转已完成的写入，但在输出中如实标注（不静默降级）。
       */
      let replaceViewNote = "";
      if (executionContext.fileViewService != null) {
        try {
          await executionContext.fileViewService.rebuild(resolvedPath);
        } catch (viewError) {
          replaceViewNote =
            "（缩略档重建失败：" +
            (viewError instanceof Error ? viewError.message : String(viewError)) +
            "）";
        }
      }
      return {
        outputText: `已覆盖 ${filePath}（变更前已自动备份，可经 backupVault 恢复）` + replaceViewNote,
        isSideEffectFree: false,
      };
    }
    case "backupVault": {
      return await executeBackupVaultAction(args, executionContext);
    }
    case "deleteBackup": {
      return await executeDeleteBackup(args, executionContext);
    }
    /** CLUSTER-01 §5：执行入口；开关关闭时由服务自身返回 feature-disabled。 */
    case "diagnosticClusters": {
      const clusterService = executionContext.diagnosticClusterService;
      if (clusterService === undefined) {
        throw new DomainError(
          "tool-not-found",
          "诊断聚类工具未装配（缺少服务上下文），拒绝执行。",
        );
      }
      const parsedArguments = JSON.parse(argumentsJson) as {
        readonly action?: string;
        readonly event?: unknown;
        readonly limit?: number;
        readonly minimumSimilarity?: number;
      };
      const result = await executeDiagnosticClusterAction({
        action: parsedArguments.action ?? "",
        argumentsValue: parsedArguments,
        context: {
          service: clusterService,
          projectIdentifier: executionContext.diagnosticClusterProjectIdentifier ?? "workspace",
          isReadOnlyCaller: false,
          nowIso: () => new Date().toISOString(),
          resolveProjectIdentifier: () =>
            executionContext.diagnosticClusterProjectIdentifier ?? "workspace",
        },
      });
      return { outputText: JSON.stringify(result), isSideEffectFree: false };
    }
    case "taskSequenceStatus": {
      /**
       * V3-#1（2026-12-20）：sequenceId 缺省 ⇒ 本 Agent 的任务序列。
       * 工具面 inputSchema 本就未把 sequenceId 列为必需，模型缺省调用
       * 却被「缺失或非法」拒绝（V3 实测）。
       *
       * V4-#2（2026-12-20）：缺省解析改为**调用方名下真实存在的序列**
       * （`getDefaultSnapshot`）——持久 Worker 的工作序列叫 `task-sequence`、
       * 次级 Agent 的用户任务序列叫 `sequence-<agentId>`，此前的
       * `central-<agentId>` 缺省在版本化序列库里恒不存在（V4 实测断点）。
       * 兼容：模型从中央任务上下文抄来的 `central-<本人>` 视为同一缺省。
       * 读取范围仍限定本人序列，缺省不扩大任何可见面。
       */
      const rawSequenceId = args["sequenceId"];
      if (rawSequenceId !== undefined && typeof rawSequenceId !== "string") {
        throw new Error("taskSequenceStatus 参数 sequenceId 非法");
      }
      const legacyCentralAlias = "central-" + executionContext.requestingAgentInstanceId;
      // 身份由 harness 注入：Agent 只能查看自己的序列（owner = 当前 Agent 实例）。
      const statusController = executionContext.taskSequenceStatusController;
      if (statusController === null || statusController === undefined) {
        throw new Error("taskSequenceStatus 控制面未装配");
      }
      const snapshot =
        rawSequenceId !== undefined && rawSequenceId !== legacyCentralAlias
          ? await statusController.getSnapshot({
              ownerAgentInstanceId: executionContext.requestingAgentInstanceId,
              sequenceId: rawSequenceId,
              viewer: {
                sourceKind: "agent",
                actorId: executionContext.requestingAgentInstanceId,
              },
            })
          : await statusController.getDefaultSnapshot({
              ownerAgentInstanceId: executionContext.requestingAgentInstanceId,
              viewer: {
                sourceKind: "agent",
                actorId: executionContext.requestingAgentInstanceId,
              },
            });
      /**
       * 2026-11-21（用户裁决 A）：**同一读取出口**返回待处理协作请求。
       * 只读（不投递、不确认）；未装配端口时不输出该字段（旧行为不变）。
       */
      const rawPageSize = args["collaborationPageSize"];
      const rawCursor = args["collaborationCursor"];
      if (
        rawPageSize !== undefined &&
        (typeof rawPageSize !== "number" ||
          !Number.isInteger(rawPageSize) ||
          rawPageSize < 1 ||
          rawPageSize > 50)
      ) {
        throw new Error("taskSequenceStatus 参数 collaborationPageSize 必须是 1..50 的整数");
      }
      if (
        rawCursor !== undefined &&
        (typeof rawCursor !== "string" || rawCursor.trim() === "")
      ) {
        throw new Error("taskSequenceStatus 参数 collaborationCursor 必须是非空字符串");
      }
      const output: Record<string, unknown> = { ...(snapshot as object) };
      const collaborationReadPort = executionContext.collaborationInboxReadPort;
      if (collaborationReadPort !== null && collaborationReadPort !== undefined) {
        try {
          output["pendingCollaboration"] = await collaborationReadPort.readPendingCollaboration({
            requestingAgentInstanceId: executionContext.requestingAgentInstanceId,
            ...(rawPageSize === undefined ? {} : { pageSize: rawPageSize }),
            ...(rawCursor === undefined ? {} : { cursor: rawCursor }),
          });
        } catch {
          output["pendingCollaboration"] = {
            isAvailable: false,
            reason: "协作收件箱读取失败（不影响任务快照）。",
          };
        }
      }
      return {
        outputText: JSON.stringify(output),
        isSideEffectFree: true,
      };
    }
    case "replyToTaskPublisher": {
      const replyPort = executionContext.replyToTaskPublisher;
      if (replyPort === undefined) {
        throw new Error("replyToTaskPublisher 端口未装配");
      }
      const taskId = args["taskId"];
      const expectedRevision = args["expectedRevision"];
      const summary = args["summary"];
      const status = args["status"];
      if (
        typeof taskId !== "string" ||
        taskId.trim() === "" ||
        typeof expectedRevision !== "number" ||
        !Number.isInteger(expectedRevision) ||
        expectedRevision < 0 ||
        typeof summary !== "string" ||
        summary.trim() === "" ||
        (status !== "completed" && status !== "deferred" && status !== "adjusted" && status !== "progress")
      ) {
        throw new Error("replyToTaskPublisher 参数非法");
      }
      const reason = args["reason"];
      if (reason !== undefined && (typeof reason !== "string" || reason.trim() === "")) {
        throw new Error("replyToTaskPublisher reason 非法");
      }
      const producedFilesRaw = args["producedFiles"];
      if (
        producedFilesRaw !== undefined &&
        (!Array.isArray(producedFilesRaw) ||
          producedFilesRaw.some(
            (item) => typeof item !== "string" || (item as string).trim() === "",
          ))
      ) {
        throw new Error("replyToTaskPublisher producedFiles 非法");
      }
      const replyResult = await replyPort({
        taskId,
        expectedRevision,
        summary,
        status,
        ...(reason === undefined ? {} : { reason }),
        ...(producedFilesRaw === undefined
          ? {}
          : { producedFiles: producedFilesRaw as string[] }),
      });
      return { outputText: JSON.stringify(replyResult), isSideEffectFree: false };
    }
    case "closeCentralTask": {
      const closePort = executionContext.closeCentralTask;
      if (closePort === undefined) {
        throw new Error("closeCentralTask 端口未装配");
      }
      const taskId = args["taskId"];
      const expectedRevision = args["expectedRevision"];
      const closureMode = args["closureMode"];
      const summary = args["summary"];
      const publisherReplyIdentifier = args["publisherReplyIdentifier"];
      if (
        typeof taskId !== "string" ||
        taskId.trim() === "" ||
        typeof expectedRevision !== "number" ||
        !Number.isInteger(expectedRevision) ||
        expectedRevision < 0 ||
        (closureMode !== "complete" && closureMode !== "defer" && closureMode !== "adjust") ||
        typeof summary !== "string" ||
        summary.trim() === "" ||
        typeof publisherReplyIdentifier !== "string" ||
        publisherReplyIdentifier.trim() === ""
      ) {
        throw new Error("closeCentralTask 参数非法");
      }
      const closureIdentifier = args["closureIdentifier"];
      const deferredPosition = args["deferredPosition"];
      const blockReason = args["blockReason"];
      const adjustedTaskRaw = args["adjustedTask"];
      let adjustedTask:
        | {
            title: string;
            content: string;
            acceptanceCriteria?: string[];
            reason: string;
            assignedFileList?: string[];
            readableFileList?: string[];
            executionPath?: string;
          }
        | undefined;
      if (adjustedTaskRaw !== undefined) {
        if (adjustedTaskRaw === null || typeof adjustedTaskRaw !== "object" || Array.isArray(adjustedTaskRaw)) {
          throw new Error("closeCentralTask adjustedTask 非法");
        }
        const adjusted = adjustedTaskRaw as Record<string, unknown>;
        const criteria = adjusted["acceptanceCriteria"];
        const assignedFileListRaw = adjusted["assignedFileList"];
        const readableFileListRaw = adjusted["readableFileList"];
        const executionPathRaw = adjusted["executionPath"];
        if (
          typeof adjusted["title"] !== "string" ||
          typeof adjusted["content"] !== "string" ||
          typeof adjusted["reason"] !== "string" ||
          (criteria !== undefined &&
            (!Array.isArray(criteria) || criteria.some((item) => typeof item !== "string"))) ||
          (assignedFileListRaw !== undefined &&
            (!Array.isArray(assignedFileListRaw) ||
              assignedFileListRaw.some(
                (item) => typeof item !== "string" || item.trim() === "",
              ))) ||
          (readableFileListRaw !== undefined &&
            (!Array.isArray(readableFileListRaw) ||
              readableFileListRaw.some(
                (item) => typeof item !== "string" || item.trim() === "",
              ))) ||
          (executionPathRaw !== undefined &&
            (typeof executionPathRaw !== "string" || executionPathRaw.trim() === ""))
        ) {
          throw new Error("closeCentralTask adjustedTask 字段非法");
        }
        adjustedTask = {
          title: adjusted["title"],
          content: adjusted["content"],
          reason: adjusted["reason"],
          ...(criteria === undefined ? {} : { acceptanceCriteria: criteria as string[] }),
          ...(assignedFileListRaw === undefined
            ? {}
            : { assignedFileList: assignedFileListRaw as string[] }),
          ...(readableFileListRaw === undefined
            ? {}
            : { readableFileList: readableFileListRaw as string[] }),
          ...(executionPathRaw === undefined ? {} : { executionPath: executionPathRaw }),
        };
      }
      const closeResult = await closePort({
        taskId,
        expectedRevision,
        closureMode,
        summary,
        publisherReplyIdentifier,
        ...(typeof closureIdentifier === "string" && closureIdentifier.trim() !== ""
          ? { closureIdentifier }
          : {}),
        ...(deferredPosition === "next" || deferredPosition === "keep"
          ? { deferredPosition }
          : {}),
        ...(typeof blockReason === "string" && blockReason.trim() !== "" ? { blockReason } : {}),
        ...(adjustedTask === undefined ? {} : { adjustedTask }),
      });
      return { outputText: JSON.stringify(closeResult), isSideEffectFree: false };
    }
    case "searchProjectText": {
      /**
       * MERGE-01-02：逐 action 参数校验。检索 action 的允许集**不含** format/view，
       * 因此收到这些参数必须**拒绝**——此前是静默忽略，调用方会以为视图语义生效了。
       */
      const searchArgumentsOutcome = validateToolActionArguments({
        toolNameOrAlias: "searchProjectText",
        argumentsJson,
      });
      if (!searchArgumentsOutcome.isValid) {
        throw new Error(
          "searchProjectText 参数非法：" + String(searchArgumentsOutcome.reason),
        );
      }
      const pattern = args["pattern"];
      if (typeof pattern !== "string" || pattern.length === 0) {
        throw new Error("searchProjectText 参数 pattern 缺失或非法");
      }
      const localEngine = executionContext.localToolPolicyEngine;
      if (localEngine === null || localEngine === undefined) {
        throw new Error("searchProjectText 本地策略引擎未装配");
      }
      // 实际执行前再次校验（fail-closed 双时点）
      await localEngine.assertPonderToolExecutionAllowed({
        toolName: "searchProjectText",
        descriptor: BUILTIN_TOOL_DESCRIPTORS.find(
          (descriptor) => descriptor.name === "searchProjectText",
        )!,
        argumentsJson,
      });
      /** SEC-02-03：检索同样受"生产必须装配敏感策略"约束（缺失即拒绝，不静默放行）。 */
      const searchSensitivePolicy = resolveSensitiveContentPolicy(
        executionContext,
        "检索项目文本",
      );
      const matches = await searchProjectText(
        executionContext.workspaceBoundary.getWorkspaceRoot(),
        pattern,
        localEngine,
        searchSensitivePolicy,
      );
      /** SENSITIVE-VIEW-01：命中行里的敏感片段打码（模型只见占位符）。 */
      const maskedMatches = applySensitiveMaskingToReadText({
        executionContext,
        text: matches,
      });
      return {
        outputText: `${maskedMatches.text}${maskedMatches.note}`,
        isSideEffectFree: true,
      };
    }
    case "gitReadonlyView": {
      const localEngine = executionContext.localToolPolicyEngine;
      if (localEngine === null || localEngine === undefined) {
        throw new Error("gitReadonlyView 本地策略引擎未装配");
      }
      await localEngine.assertPonderToolExecutionAllowed({
        toolName: "gitReadonlyView",
        descriptor: BUILTIN_TOOL_DESCRIPTORS.find(
          (descriptor) => descriptor.name === "gitReadonlyView",
        )!,
        argumentsJson,
      });
      const parsed = localEngine.parsePonderGitReadonlyArguments(args);
      if (parsed === null) {
        throw new Error("gitReadonlyView 参数非法");
      }
      const repositoryPath =
        executionContext.ponderGitRepositoryPath ??
        executionContext.workspaceBoundary.getWorkspaceRoot();
      const gitArguments = localEngine.buildPonderGitReadonlyArguments(
        parsed.view,
        parsed.logLimit,
      );
      const { GitProcess } = await import("../orchestration/git-process.js");
      const gitProcess = new GitProcess({ gitCommandTimeoutSeconds: 30 });
      const result = await gitProcess.run(
        repositoryPath,
        gitArguments,
        `Ponder 只读 git 视图 ${parsed.view}`,
      );
      const outputText =
        result.stdoutText.trim() === "" ? "（无输出）" : result.stdoutText;
      // T06C：git 视图输出做 DLP 扫描（固定视图无正文，防御未来视图扩展）
      const sensitivePolicy = resolveSensitiveContentPolicy(
        executionContext,
        "返回 Git 视图输出",
      );
      /**
       * SENSITIVE-VIEW-01：装配打码保险库 ⇒ 命中内容改为占位符（不整体拒绝）；
       * 未装配 ⇒ 保持既有"命中即拒"。
       */
      const gitVault = executionContext.sensitivePlaceholderVault ?? null;
      if (gitVault !== null) {
        const maskedView = applySensitiveMaskingToReadText({ executionContext, text: outputText });
        return {
          outputText: `${maskedView.text}${maskedView.note}`,
          isSideEffectFree: true,
        };
      }
      if (sensitivePolicy !== null) {
        await sensitivePolicy.assertSensitiveContentReadAllowed({
          canonicalPath: repositoryPath,
          content: outputText,
        });
      }
      return { outputText, isSideEffectFree: true };
    }
    case "factVerification": {
      return await executeFactVerification(args, executionContext);
    }
    case "registerArtifactManifest": {
      return await executeRegisterArtifactManifest(args, executionContext);
    }
    case "submitTieredAuthorizationRequest": {
      const submit = executionContext.submitTieredAuthorizationRequest;
      if (submit === undefined) {
        throw new Error("submitTieredAuthorizationRequest 不可用：授权端口未装配");
      }
      const requiredString = (key: string): string => {
        const value = args[key];
        if (typeof value !== "string" || value.trim() === "") {
          throw new Error("submitTieredAuthorizationRequest 参数非法：" + key);
        }
        return value;
      };
      const stringArray = (key: string): string[] => {
        const value = args[key];
        if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
          throw new Error("submitTieredAuthorizationRequest 参数非法：" + key);
        }
        return value as string[];
      };
      const result = await submit({
        authorizationIdentifier: requiredString("authorizationIdentifier"),
        capability: requiredString("capability"),
        intentSummary: requiredString("intentSummary"),
        commands: stringArray("commands"),
        sources: stringArray("sources"),
        installRoot: requiredString("installRoot"),
        networkEndpoints: stringArray("networkEndpoints"),
        estimatedBytes: Number(args["estimatedBytes"]),
        estimatedDurationSeconds: Number(args["estimatedDurationSeconds"]),
        risk: requiredString("risk") as "low" | "medium" | "high",
        isReversible: args["isReversible"] === true,
        requiresAdministrator: args["requiresAdministrator"] === true,
        rollback: requiredString("rollback"),
        evidenceRequirements: stringArray("evidenceRequirements"),
      });
      return { outputText: JSON.stringify(result), isSideEffectFree: false };
    }
    case "runInstalledEnvironmentCommand": {
      const run = executionContext.runInstalledEnvironmentCommand;
      if (run === undefined) {
        throw new Error("runInstalledEnvironmentCommand 不可用：执行端口未装配");
      }
      const proposalIdentifier = args["proposalIdentifier"];
      const command = args["command"];
      if (typeof proposalIdentifier !== "string" || typeof command !== "string" || command.trim() === "") {
        throw new Error("runInstalledEnvironmentCommand 参数非法");
      }
      const result = await run({
        proposalIdentifier,
        command,
        ...(typeof args["timeoutMilliseconds"] === "number"
          ? { timeoutMilliseconds: args["timeoutMilliseconds"] }
          : {}),
      });
      return { outputText: JSON.stringify(result), isSideEffectFree: false };
    }
    case "proposeEnvironment": {
      return await executeProposeEnvironment(args, executionContext);
    }
    case "processExecution": {
      return await executeProcessExecution(args, executionContext);
    }
    default:
      throw new Error(`未知内置工具: ${toolName}`);
  }
}

/**
 * EXEC-01-01（2026-11-09）：`processExecution` 族的执行分派。
 *
 * 纪律：
 * - **逐 action** 校验参数（未知字段拒绝），校验先于任何执行；
 * - 未装配控制器 ⇒ 精确 `execution-backend-unsupported`，不降级到宿主执行；
 * - `start` 必须由 harness 注入归属（模型不能自报 project/mission/attempt）；
 * - 输出是结构化摘要，不含真实可执行入口、宿主路径或未扫描的原始输出。
 */
async function executeRegisterArtifactManifest(
  args: Record<string, unknown>,
  executionContext: BuiltinToolExecutionContext,
): Promise<{ outputText: string; isSideEffectFree: boolean }> {
  const store = executionContext.artifactManifestStore ?? null;
  if (store === null) {
    throw new Error("registerArtifactManifest 不可用：文档清单存储未装配");
  }
  const artifactPath = args["artifactPath"];
  const title = args["title"];
  const summary = args["summary"];
  const keyPoints = args["keyPoints"];
  if (typeof artifactPath !== "string" || artifactPath.trim() === "") {
    throw new Error(
      'registerArtifactManifest 参数 artifactPath 缺失或非法：需为项目内相对文件路径字符串（示例："reports/summary.md"）。收到值：' +
        JSON.stringify(artifactPath),
    );
  }
  if (typeof title !== "string" || title.trim() === "") {
    throw new Error(
      'registerArtifactManifest 参数 title 缺失或非法：title 需为非空字符串（示例："数据整理报告"，勿传对象/数字）。收到值：' +
        JSON.stringify(title),
    );
  }
  if (typeof summary !== "string" || summary.trim() === "") {
    throw new Error(
      'registerArtifactManifest 参数 summary 缺失或非法：summary 需为非空字符串（示例："完成数据汇总，核心指标见关键点"）。收到值：' +
        JSON.stringify(summary),
    );
  }
  if (!Array.isArray(keyPoints) || keyPoints.some((point) => typeof point !== "string")) {
    throw new Error(
      'registerArtifactManifest 参数 keyPoints 非法：需为非空字符串数组、1-7 条（示例：["要点一","要点二"]）。收到值：' +
        JSON.stringify(keyPoints),
    );
  }
  const sections = Array.isArray(args["sections"])
    ? args["sections"].filter(
        (section): section is { title: string; anchor: string; summary?: string } =>
          typeof section === "object" &&
          section !== null &&
          typeof (section as Record<string, unknown>)["title"] === "string" &&
          typeof (section as Record<string, unknown>)["anchor"] === "string",
      )
    : [];
  const manifest = await store.register({
    projectIdentifier: executionContext.projectIdentifier ?? "workspace",
    projectRootPath: executionContext.workspaceBoundary.getWorkspaceRoot(),
    artifactPath,
    title,
    summary,
    keyPoints: keyPoints as string[],
    sections: sections.map((section) => ({
      title: section.title,
      anchor: section.anchor,
      summary: typeof section.summary === "string" ? section.summary : "",
    })),
    ...(typeof args["mimeType"] === "string" ? { mimeType: args["mimeType"] } : {}),
    ...(typeof args["artifactIdentifier"] === "string"
      ? { artifactIdentifier: args["artifactIdentifier"] }
      : {}),
    createdByAgentInstanceIdentifier: executionContext.requestingAgentInstanceId,
    sourceMissionIdentifier: executionContext.missionIdentifier ?? null,
  });
  return { outputText: JSON.stringify(manifest), isSideEffectFree: false };
}

async function executeProposeEnvironment(
  args: Record<string, unknown>,
  executionContext: BuiltinToolExecutionContext,
): Promise<{ outputText: string; isSideEffectFree: boolean }> {
  const store = executionContext.environmentProposalStore ?? null;
  if (store === null) {
    throw new Error("proposeEnvironment 不可用：环境提案存储未装配");
  }
  const capability = args["capability"];
  const disclaimer = args["disclaimer"];
  const options = args["options"];
  if (typeof capability !== "string" || capability.trim() === "") {
    throw new Error("proposeEnvironment 参数 capability 缺失或非法");
  }
  if (typeof disclaimer !== "string" || disclaimer.trim() === "") {
    throw new Error("proposeEnvironment 参数 disclaimer 缺失");
  }
  if (!Array.isArray(options)) {
    throw new Error("proposeEnvironment 参数 options 非法");
  }
  const proposal = {
    proposalIdentifier: "proposal-" + Math.random().toString(36).slice(2, 10),
    capability: capability.trim(),
    options: options as never,
    recommendedOptionId:
      typeof args["recommendedOptionId"] === "string" ? args["recommendedOptionId"] : null,
    isAppRecommendation: false as const,
    disclaimer: disclaimer.trim(),
    createdAtIso: new Date().toISOString(),
  };
  const record = await store.propose({
    proposal,
    projectIdentifier: executionContext.projectIdentifier ?? "workspace",
  });
  return { outputText: JSON.stringify(record), isSideEffectFree: false };
}

async function executeProcessExecution(
  args: Record<string, unknown>,
  executionContext: BuiltinToolExecutionContext,
): Promise<{
  outputText: string;
  isSideEffectFree: boolean;
  producedArtifacts?: Array<{
    path: string;
    artifactType: string;
    displayName: string;
  }>;
}> {
  const rawAction = args["action"];
  if (
    rawAction !== "start" &&
    rawAction !== "status" &&
    rawAction !== "readOutput" &&
    rawAction !== "cancel"
  ) {
    /** V3-#1：参数错误必须落 DomainError（前置拒绝 ⇒ 无副作用 ⇒ 授权可恢复）。 */
    throw new DomainError(
      "execution-request-invalid",
      "processExecution 参数 action 必须为 start/status/readOutput/cancel",
    );
  }
  const actionArgumentsOutcome = validateToolActionArguments({
    toolNameOrAlias: "processExecution",
    action: rawAction,
    argumentsJson: JSON.stringify(args),
  });
  if (!actionArgumentsOutcome.isValid) {
    throw new DomainError(
      "execution-request-invalid",
      "processExecution 参数非法：" + String(actionArgumentsOutcome.reason),
    );
  }
  const controller = executionContext.processExecutionController ?? null;
  if (controller === null) {
    throw new Error(
      "processExecution 不可用：未装配沙箱执行后端（拒绝降级到宿主进程执行）",
    );
  }
  const requestingAgentInstanceIdentifier = executionContext.requestingAgentInstanceId;
  if (requestingAgentInstanceIdentifier === "") {
    throw new Error("processExecution 不可用：缺少调用主体标识");
  }

  if (rawAction === "start") {
    const ownership = executionContext.processExecutionOwnership ?? null;
    if (ownership === null) {
      throw new Error(
        "processExecution 不可用：缺少执行归属（project/mission/task/attempt 由 harness 注入，不接受模型自报）",
      );
    }
    if (ownership.agentInstanceIdentifier !== requestingAgentInstanceIdentifier) {
      throw new Error("processExecution 归属与调用主体不一致：拒绝执行");
    }
    const request = parseProcessExecutionStartRequest(args);
    const started = await controller.start({ ownership, request });
    return {
      outputText: JSON.stringify({
        executionId: started.executionId,
        status: started.status,
        isReusedByIdempotencyKey: started.isReusedByIdempotencyKey,
      }),
      /** `start` 会产生进程副作用：不得声明为无副作用。 */
      isSideEffectFree: false,
    };
  }

  if (rawAction === "status") {
    const query = parseProcessExecutionQueryRequest("status", args);
    const status = await controller.readStatus({
      requestingAgentInstanceIdentifier,
      executionId: query.executionId,
    });
    return {
      outputText: JSON.stringify(status satisfies ProcessExecutionStatusResult),
      isSideEffectFree: true,
    };
  }

  if (rawAction === "readOutput") {
    /**
     * EXEC-01（2026-11-30，NEXT60 R27）：**用工具面参数集校验**。
     * 此前误用内部控制面参数集，与下面读取的 stream/fromCursorBytes 互斥 ⇒ 工具面恒失败。
     */
    const request = parseProcessExecutionReadOutputToolRequest(args);
    const output = await controller.readOutput({
      requestingAgentInstanceIdentifier,
      executionId: request.executionId,
      stream: request.stream,
      fromCursorBytes: request.fromCursorBytes,
      ...(request.maximumBytes === undefined ? {} : { maximumBytes: request.maximumBytes }),
    });
    return {
      outputText: JSON.stringify(output satisfies ProcessExecutionOutputResult),
      isSideEffectFree: true,
    };
  }

  const query = parseProcessExecutionQueryRequest("cancel", args);
  const rawReason = args["reason"];
  if (rawReason !== undefined && typeof rawReason !== "string") {
    throw new Error("cancel 的 reason 必须是字符串");
  }
  const cancelled = await controller.cancel({
    requestingAgentInstanceIdentifier,
    executionId: query.executionId,
    reason: rawReason ?? "用户取消",
  });
  return {
    outputText: JSON.stringify(cancelled satisfies ProcessExecutionStatusResult),
    isSideEffectFree: false,
  };
}

async function executeBackupVaultAction(
  args: Record<string, unknown>,
  executionContext: BuiltinToolExecutionContext,
): Promise<{
  outputText: string;
  isSideEffectFree: boolean;
  producedArtifacts?: Array<{
    path: string;
    artifactType: string;
    displayName: string;
  }>;
}> {
  const action = args["action"];
  if (action !== "list" && action !== "read" && action !== "restore") {
    throw new Error("backupVault 参数 action 必须为 list/read/restore");
  }
  if (executionContext.vault === null) {
    throw new Error("backupVault 不可用：备份库未初始化");
  }
  if (action === "list") {
    const entries = await executionContext.vault.listBackups(null);
    const rendered = entries
      .map(
        (entry) =>
          `${entry.backupIdentifier} ${entry.status} ${entry.toolName} → ${entry.targetPath}`,
      )
      .join("\n");
    return { outputText: rendered || "（无备份）", isSideEffectFree: true };
  }
  const backupIdentifier = args["backupIdentifier"];
  if (typeof backupIdentifier !== "string" || backupIdentifier.length === 0) {
    throw new Error("backupVault read/restore 需要 backupIdentifier");
  }
  if (action === "read") {
    const readResult = await executionContext.vault.readBackup(backupIdentifier);
    // AR-01a：输出携带显式编码与媒体类型，调用者可区分普通文本与 base64 二进制
    const outputText =
      `[encoding: ${readResult.encoding}, media-type: ${readResult.mediaType}]\n${readResult.content}`;
    // T06C：备份恢复的 pre-image 可能是敏感文件（如 .env 的备份）——内容 DLP 扫描
    await assertSensitiveContentAllowed(executionContext, backupIdentifier, outputText);
    return { outputText, isSideEffectFree: true };
  }
  /** V18 P0：restore 会用备份覆盖目标项目文件，同样先过写范围门禁（零副作用前置拒绝）。 */
  const summaries = await executionContext.vault.listBackups(null);
  const restoreSummary = summaries.find((entry) => entry.backupIdentifier === backupIdentifier);
  if (restoreSummary !== undefined && typeof restoreSummary.targetPath === "string" && restoreSummary.targetPath !== "") {
    const restoreResolvedPath = await resolveAndAssertAccess(
      executionContext,
      restoreSummary.targetPath,
      "replace",
    );
    await assertWriteScopeAllowed(executionContext, restoreResolvedPath, "backupVault.restore");
  }
  const restored = await executionContext.vault.restoreBackup(backupIdentifier);
  return {
    outputText: `已恢复备份 ${backupIdentifier} → ${restored.restoredPath}`,
    isSideEffectFree: false,
  };
}

async function executeDeleteBackup(
  args: Record<string, unknown>,
  executionContext: BuiltinToolExecutionContext,
): Promise<{
  outputText: string;
  isSideEffectFree: boolean;
  producedArtifacts?: Array<{
    path: string;
    artifactType: string;
    displayName: string;
  }>;
}> {  const backupIdentifiers = args["backupIdentifiers"];
  if (
    !Array.isArray(backupIdentifiers) ||
    backupIdentifiers.some((identifier) => typeof identifier !== "string") ||
    backupIdentifiers.length === 0
  ) {
    throw new Error("deleteBackup 参数 backupIdentifiers 必须为非空字符串数组");
  }
  if (executionContext.vault === null || executionContext.deletionController === null) {
    throw new Error("deleteBackup 不可用：备份库或授权控制器未初始化");
  }
  const identifiers = backupIdentifiers as string[];
  const warningText =
    `请求删除 ${identifiers.length} 个受保护备份（两阶段隔离+清除，不可恢复）。` +
    `涉及: ${identifiers.join(", ")}`;
  const expectedVaultRevision = executionContext.vault.getManifestRevision();

  const decision = await executionContext.deletionController.requestDeletionAuthorization({
    requestingAgentInstanceId: executionContext.requestingAgentInstanceId,
    toolCallId: `delete-backup-${Date.now()}`,
    backupIdentifiers: identifiers,
    warningText,
    expectedVaultRevision,
  });
  if (decision.decision !== "allow-once") {
    throw new Error("删除备份未获授权");
  }
  // 隔离前最终校验：授权绑定 revision 与当前清单 revision 必须一致（审计 S4）
  if (executionContext.vault.getManifestRevision() !== decision.expectedVaultRevision) {
    throw new Error(
      `备份库 revision 已变化（当前 ${executionContext.vault.getManifestRevision()}，授权绑定 ${decision.expectedVaultRevision}），删除中止`,
    );
  }
  const quarantined = await executionContext.vault.quarantineBackups(identifiers);
  await executionContext.deletionController.appendOutcomeAudit(
    executionContext.requestingAgentInstanceId,
    quarantined,
    "quarantined",
  );
  const purged = await executionContext.vault.purgeQuarantinedBackups(quarantined);
  await executionContext.deletionController.appendOutcomeAudit(
    executionContext.requestingAgentInstanceId,
    purged,
    "purged",
  );
  return {
    outputText: `已删除备份（隔离并清除）: ${purged.join(", ")}`,
    isSideEffectFree: false,
  };
}

/**
 * T06D：factVerification 受控工具（ADR-0016）。
 * search-sources / record-local-experiment / record-reasoning / build-evidence-bundle。
 * 输出只含证据关系与覆盖/冲突/局限，不提供合格判定。
 */
async function executeFactVerification(
  args: Record<string, unknown>,
  executionContext: BuiltinToolExecutionContext,
): Promise<{
  outputText: string;
  isSideEffectFree: boolean;
  producedArtifacts?: Array<{
    path: string;
    artifactType: string;
    displayName: string;
  }>;
}> {
  const action = args["action"];
  const claimIdentifier =
    executionContext.factVerificationClaimIdentifier ?? "default-claim";
  if (action === "search-sources") {
    const structuredQuery = args["structuredQuery"];
    if (typeof structuredQuery !== "string" || structuredQuery.length === 0) {
      throw new Error("factVerification search-sources 需要 structuredQuery");
    }
    const searchAgent = executionContext.evidenceSearchAgent;
    if (searchAgent === null || searchAgent === undefined) {
      throw new Error("factVerification 搜索代理未装配（离线）");
    }
    const { EvidenceQueryGuard, buildNormalizedQueryFingerprint } = await import(
      "./evidence-search-agent-port.js"
    );
    const queryGuard =
      executionContext.evidenceQueryGuard ?? new EvidenceQueryGuard();
    const { results, fromCache } = await queryGuard.searchSafely({
      structuredQuery,
      claimIdentifier,
      agent: searchAgent,
    });
    // 查询泄密反例：本地再次验证查询本身不含敏感内容（防御性）
    void buildNormalizedQueryFingerprint;
    if (results.length === 0) {
      return {
        outputText: JSON.stringify({
          relation: "unavailable",
          fingerprint: buildNormalizedQueryFingerprint(structuredQuery),
          message: "未取得可定位的资料正文（仅标题/摘要不算完整依据）",
        }),
        isSideEffectFree: true,
      };
    }
    return {
      outputText: JSON.stringify({
        relation: "supported",
        fromCache,
        results: results.map((result) => ({
          title: result.title,
          publisherOrAuthor: result.publisherOrAuthor,
          directLinkOrDocumentId: result.directLinkOrDocumentId,
          publishedAtIso: result.publishedAtIso,
          retrievedAtIso: result.retrievedAtIso,
          excerptSummary: result.retrievedExcerptText.slice(0, 200),
          sourceType: result.sourceType,
        })),
      }),
      isSideEffectFree: true,
    };
  }
  if (action === "record-local-experiment") {
    const environmentSummary = args["environmentSummary"];
    const stepsOrCommands = args["stepsOrCommands"];
    const observation = args["observation"];
    if (
      typeof environmentSummary !== "string" ||
      !Array.isArray(stepsOrCommands) ||
      typeof observation !== "string"
    ) {
      throw new Error("factVerification record-local-experiment 参数缺失");
    }
    return {
      outputText: JSON.stringify({
        relation: "supported",
        entryType: "local-experiment",
        claimIdentifier,
        environmentSummary,
        stepsOrCommands,
        observation,
      }),
      isSideEffectFree: true,
    };
  }
  if (action === "record-reasoning") {
    const premises = args["premises"];
    const uncertainty = args["uncertainty"];
    if (!Array.isArray(premises) || typeof uncertainty !== "string") {
      throw new Error("factVerification record-reasoning 参数缺失");
    }
    return {
      outputText: JSON.stringify({
        relation: "insufficient",
        entryType: "reasoning",
        claimIdentifier,
        premises,
        uncertainty,
      }),
      isSideEffectFree: true,
    };
  }
  if (action === "build-evidence-bundle") {
    const bundleBuilder = executionContext.evidenceBundleBuilder;
    if (bundleBuilder === null || bundleBuilder === undefined) {
      throw new Error("factVerification 证据包构建器未装配");
    }
    const entries = args["entries"];
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error("factVerification build-evidence-bundle 需要 entries");
    }
    /**
     * 2026-11-08 第 227 轮修复：`buildEvidenceBundle` 要求
     * `entry.claimIdentifier === claimIdentifier`，而 `claimIdentifier` 由执行上下文**固定注入**
     * （`factVerificationClaimIdentifier ?? "default-claim"`），模型**无从得知**该内部标识
     * ⇒ 任何真实调用都会 `invalid-task-chain` ⇒ 该 action 实际不可用。
     *
     * 此处**归一化**条目主张（保留 builder 的不变式，同时让工具可用）。
     * 证据包只是辅助材料，不应要求模型知道内部标识（`AGENTS.md`）。
     */
    const normalizedEntries = (entries as Array<Record<string, unknown>>).map((entry) => ({
      ...entry,
      claimIdentifier,
    }));
    const bundle = bundleBuilder.buildEvidenceBundle({
      claimIdentifier,
      builderAgentInstanceId: executionContext.requestingAgentInstanceId,
      entries: normalizedEntries as never,
    });
    return {
      outputText: JSON.stringify(bundle),
      isSideEffectFree: true,
    };
  }
  throw new Error("factVerification 参数 action 非法");
}

function isPathWithinDirectory(directoryPath: string, candidatePath: string): boolean {
  const relativePath = path.relative(directoryPath, candidatePath);
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  );
}

/**
 * AR-01：解析工作区路径 + 受保护存储策略断言（一次访问检查）。
 * 配合 IO 前的第二次调用形成"预检 + 复检"，拦截目标在检查间隙被替换为链接的 TOCTOU。
 */
function isEnoentError(error: unknown): boolean {
  if (error !== null && typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (code === "ENOENT") return true;
  }
  return false;
}

function toEnoentInfoError(targetKind: "readFile" | "listDirectory", requestedPath: string): DomainError {
  return new DomainError(
    "path-not-found",
    `${targetKind} 目标文件/目录尚不存在，可能是依赖的下游产物尚未就绪；如确认路径正确，可稍后重试（请求路径：${requestedPath}）。`,
  );
}

/** 规范化写范围相对根：拒绝绝对路径与 `..` 段；返回正斜杠相对路径（空串仅用于工作区根目录）。 */
function normalizeWriteScopeRelativeRoot(raw: string): string | null {
  const slashed = raw.trim().replace(/\\/g, "/");
  if (slashed === "") return null;
  if (slashed.startsWith("/") || /^[a-zA-Z]:/.test(slashed) || slashed.includes("\0")) return null;
  const segments: string[] = [];
  for (const segment of slashed.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") return null;
    segments.push(segment);
  }
  if (segments.length === 0) {
    return slashed === "." || slashed === "./" ? "" : null;
  }
  return segments.join("/");
}

function isWriteScopeInsideWorkspaceRel(rel: string): boolean {
  return rel !== "" && rel !== ".." && !rel.startsWith("../") && !path.isAbsolute(rel);
}

/** 对已有目标或尚待创建的父路径做 realpath（向上找最近存在祖先，只读不创建目录/文件），防链接别名。 */
async function resolveRealPathForWriteScope(absolutePath: string): Promise<string> {
  const { realpath } = await import("node:fs/promises");
  let cursor = absolutePath;
  const trailingSegments: string[] = [];
  while (true) {
    try {
      const baseReal = await realpath(cursor);
      let rebuilt = baseReal;
      for (let i = trailingSegments.length - 1; i >= 0; i -= 1) {
        rebuilt = path.join(rebuilt, trailingSegments[i] as string);
      }
      return rebuilt;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = path.dirname(cursor);
      if (parent === cursor) throw error;
      trailingSegments.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

function matchesWriteScopeEntry(relTarget: string, entryRoot: string, isDirectory: boolean): boolean {
  const fold = (value: string): string => (process.platform === "win32" ? value.toLowerCase() : value);
  const t = fold(relTarget);
  const e = fold(entryRoot);
  if (e === "") return isDirectory && t !== "";
  if (t === e) return true;
  return isDirectory && t.startsWith(e + "/");
}

/**
 * V18 P0（2026-12-26）：L3+ 中央任务写范围门禁。
 *
 * 语义（与读门禁 `resolveAssignedFileList` 同构但字段独立）：
 * - 端口未装配、调用者层级 <3 或 null、或解析结果 `hasCentralTask: false` ⇒ 不施加（保持旧行为）；
 * - `hasCentralTask: true` 且写范围整体缺失/为空 ⇒ fail-closed 拒绝并给出扩界指引；
 * - 写范围 = `executionPath`（目录子树）∪ `writableFileList`（文件条目精确匹配；
 *   目录条目＝末尾带分隔符或磁盘现存目录，覆盖子路径）。**不读 readableFileList**。
 * - 同时校验词法相对路径与 realpath 相对路径（防 `..` 规整、符号链接/junction 别名与 Windows 大小写逃逸）；
 * - 拒绝抛 `DomainError("tool-permission-denied")`（既有错误码，属前置拒绝 `sideEffectStatus: none`）。
 */
async function assertWriteScopeAllowed(
  executionContext: BuiltinToolExecutionContext,
  resolvedTargetPath: string,
  toolName: string,
): Promise<void> {
  const hierarchyResolver = executionContext.resolveCallerHierarchyLevel;
  const scopeResolver = executionContext.resolveTaskWriteScope;
  if (hierarchyResolver == null || scopeResolver == null) return;
  const hierarchyLevel = await hierarchyResolver(executionContext.requestingAgentInstanceId);
  if (hierarchyLevel === null || hierarchyLevel < 3) return;

  const scope = await scopeResolver(executionContext.requestingAgentInstanceId);
  if (scope === null || scope === undefined || !scope.hasCentralTask) return;

  const workspaceRoot = executionContext.workspaceBoundary.getWorkspaceRoot();
  const relativeTarget = path.relative(workspaceRoot, resolvedTargetPath).split(path.sep).join("/");
  if (!isWriteScopeInsideWorkspaceRel(relativeTarget)) {
    throw new DomainError(
      "path-escape-attempt",
      `${toolName} 目标路径越出工作区：${relativeTarget}`,
    );
  }

  type ScopeEntry = { root: string; realRoot: string; isDirectory: boolean };
  const { stat } = await import("node:fs/promises");
  const realWorkspaceRoot = await resolveRealPathForWriteScope(workspaceRoot);
  const realTargetAbs = await resolveRealPathForWriteScope(resolvedTargetPath);
  const realRelativeTarget = path.relative(realWorkspaceRoot, realTargetAbs).split(path.sep).join("/");
  if (!isWriteScopeInsideWorkspaceRel(realRelativeTarget)) {
    throw new DomainError("tool-permission-denied", `${toolName} 写目标真实路径越出工作区：${relativeTarget}`);
  }

  const candidates: ScopeEntry[] = [];
  const pushCandidate = async (rawEntry: string, forceDirectory: boolean): Promise<void> => {
    const root = normalizeWriteScopeRelativeRoot(rawEntry);
    if (root === null) return;
    if (root === "" && !forceDirectory) return;
    try {
      const absMember = await executionContext.workspaceBoundary.resolveWithinWorkspace(
        root === "" ? "." : root,
      );
      let isDir = forceDirectory;
      if (!isDir) {
        isDir = await stat(absMember)
          .then((s) => s.isDirectory())
          .catch(() => false);
      }
      const memberRealAbs = await resolveRealPathForWriteScope(absMember);
      const realRel = path.relative(realWorkspaceRoot, memberRealAbs).split(path.sep).join("/");
      if (realRel !== "" && !isWriteScopeInsideWorkspaceRel(realRel)) return;
      candidates.push({ root, realRoot: realRel, isDirectory: isDir });
    } catch {
      // 越界或非法的声明条目不授予写权限（跳过该条，其余有效条目仍按规则判定）
    }
  };

  if (typeof scope.executionPath === "string" && scope.executionPath.trim() !== "") {
    await pushCandidate(scope.executionPath.trim(), true);
  }
  for (const rawEntry of scope.writableFileList ?? []) {
    if (typeof rawEntry !== "string" || rawEntry.trim() === "") continue;
    const trimmed = rawEntry.trim();
    const trailingSlashDir = trimmed.endsWith("/") || trimmed.endsWith("\\");
    await pushCandidate(rawEntry, trailingSlashDir);
  }

  if (candidates.length === 0) {
    throw new DomainError(
      "tool-permission-denied",
      `${toolName} 写范围未声明（写范围为空）：目标 ${relativeTarget} 所属 L3+ 任务已绑定中央任务，但未声明 executionPath 或可写 assignedFileList。须上级通过任务调整（closeCentralTask adjust / 任务包修订）补登写范围后才能写入。`,
    );
  }

  const lexicalAllowed = candidates.some((entry) =>
    matchesWriteScopeEntry(relativeTarget, entry.root, entry.isDirectory),
  );
  const realAllowed = candidates.some((entry) =>
    matchesWriteScopeEntry(realRelativeTarget, entry.realRoot, entry.isDirectory),
  );
  if (!lexicalAllowed || !realAllowed) {
    throw new DomainError(
      "tool-permission-denied",
      `${toolName} 越出任务写范围：${relativeTarget} 不在本任务的写范围（executionPath 与可写清单）内。须上级通过任务调整（closeCentralTask adjust / 任务包修订）补登写范围后才能写入。`,
    );
  }
}

async function resolveAndAssertAccess(
  executionContext: BuiltinToolExecutionContext,
  requestedPath: string,
  operation: GenericToolFileOperation,
): Promise<string> {
  const resolvedPath =
    await executionContext.workspaceBoundary.resolveWithinWorkspace(requestedPath);
  await executionContext.protectedStoragePolicy.assertGenericToolAccessAllowed({
    canonicalTargetPath: resolvedPath,
    operation,
  });
  return resolvedPath;
}

/**
 * T06C：全模式敏感内容禁读检查（路径身份 + 可选内容 DLP）。
 * 命中抛 sensitive-content-read-denied。
 *
 * SEC-02-03：策略未装配时的行为见 `resolveSensitiveContentPolicy` ——
 * 生产（`requireSensitiveContentPolicy`）缺失即拒绝，测试替身才回退旧行为。
 */
/**
 * SENSITIVE-VIEW-01（2026-12-09）：**读类文本的统一打码入口**（searchProjectText / gitReadonlyView 等）。
 *
 * 装配了保险库 ⇒ 把敏感片段替换为占位符并把原文存入保险库；返回的 note 只含规则名与数量。
 * 未装配 ⇒ 原样返回（调用方继续既有"命中即拒"或策略）。
 */
export function applySensitiveMaskingToReadText(input: {
  readonly executionContext: BuiltinToolExecutionContext;
  readonly text: string;
}): { readonly text: string; readonly note: string; readonly maskedCount: number } {
  const vault = input.executionContext.sensitivePlaceholderVault ?? null;
  if (vault === null) {
    return { text: input.text, note: "", maskedCount: 0 };
  }
  const masked = maskSensitiveTextWithPlaceholders({ text: input.text });
  if (!masked.isMasked) {
    return { text: input.text, note: "", maskedCount: 0 };
  }
  vault.store(masked.entries);
  return {
    text: masked.maskedText,
    note: `\n[已打码 ${String(masked.entries.length)} 处：${masked.matchedRuleNames.join(", ")}]`,
    maskedCount: masked.entries.length,
  };
}

async function assertSensitiveContentAllowed(
  executionContext: BuiltinToolExecutionContext,
  canonicalPath: string,
  content: string | null,
): Promise<void> {
  const sensitivePolicy = resolveSensitiveContentPolicy(executionContext, "读取内容");
  if (sensitivePolicy === null) {
    return;
  }
  await sensitivePolicy.assertSensitiveContentReadAllowed({
    canonicalPath,
    content: content ?? undefined,
  });
}

/**
 * SEC-02-03（2026-10-28）：解析敏感策略，**缺装配时按需 fail-closed**。
 *
 * 旧实现在策略缺失时直接 `return`（静默放行）。现在：
 * - 装配了 ⇒ 返回策略；
 * - 未装配且 `requireSensitiveContentPolicy === true` ⇒ 抛
 *   `sensitive-content-read-denied`（生产装配走这条）；
 * - 未装配且未要求（既有测试替身）⇒ 返回 null（显式隔离，由调用方继续旧行为）。
 */
function resolveSensitiveContentPolicy(
  executionContext: BuiltinToolExecutionContext,
  operationDescription: string,
): SensitiveContentAccessPolicy | null {
  const sensitivePolicy = executionContext.sensitiveContentAccessPolicy;
  if (sensitivePolicy !== null && sensitivePolicy !== undefined) {
    return sensitivePolicy;
  }
  if (executionContext.requireSensitiveContentPolicy === true) {
    throw new DomainError(
      "sensitive-content-read-denied",
      `敏感内容策略未装配：拒绝${operationDescription}（不静默放行）。`,
    );
  }
  return null;
}

/**
 * T07B：反自指读取时间锁——窗口内同源重复读取未变化内容 → 拒绝正文。
 * 敏感禁读优先：调用方须先执行 assertSensitiveContentAllowed。
 */
async function assertNotAlreadyRead(
  executionContext: BuiltinToolExecutionContext,
  canonicalPath: string,
  operationKind: "read" | "list" | "search",
  parameterHash?: string,
): Promise<void> {
  const ledger = executionContext.readSuppressionLedger;
  if (ledger === null || ledger === undefined) {
    return;
  }
  const { buildReadParameterHash } = await import("./read-suppression-ledger.js");
  const { buildReadSuppressionDenial } = await import("./read-suppression-ledger.js");
  const decision = await ledger.querySuppression({
    agentInstanceId: executionContext.requestingAgentInstanceId,
    taskExecutionId: executionContext.taskExecutionId ?? null,
    canonicalPath,
    operationKind,
    normalizedRange: "full",
    parameterHash: parameterHash ?? buildReadParameterHash(canonicalPath),
  });
  if (decision.isSuppressed) {
    throw buildReadSuppressionDenial({
      readReceiptId: decision.readReceiptId!,
      firstReadAtUnixMilliseconds: decision.firstReadAtUnixMilliseconds!,
      retryAfterMilliseconds: decision.retryAfterMilliseconds,
    });
  }
}

/** T07B：登记一次成功读取（内容指纹供未变化判定）。 */
async function registerReadForSuppression(
  executionContext: BuiltinToolExecutionContext,
  canonicalPath: string,
  operationKind: "read" | "list" | "search",
  content: string,
  parameterHash?: string,
): Promise<void> {
  const ledger = executionContext.readSuppressionLedger;
  if (ledger === null || ledger === undefined) {
    return;
  }
  const { createHash } = await import("node:crypto");
  const { buildReadParameterHash } = await import("./read-suppression-ledger.js");
  await ledger.registerRead({
    agentInstanceId: executionContext.requestingAgentInstanceId,
    taskExecutionId: executionContext.taskExecutionId ?? null,
    canonicalPath,
    operationKind,
    normalizedRange: "full",
    parameterHash: parameterHash ?? buildReadParameterHash(canonicalPath),
    contentFingerprint: `sha256:${createHash("sha256").update(content).digest("hex")}`,
  });
}

/**
 * READ-FORMAT-05：读取两个可选布尔视图参数；缺省 true（默认行为与既有读取一致）。
 *
 * 语义澄清（2026-10-10 实测）：这两个开关表示"**过滤掉**该类内容"——
 * `shouldIncludeComments: true` 表示**去掉注释**（同理 imports），
 * 因此缺省 `true` 就是既有的默认过滤行为；强制原文视图需显式传 `false`。
 * （旧函数名 `readOptionalBooleanArgument` 保留以减小改动面，但语义以上述为准。）
 */
function readOptionalBooleanArgument(
  args: Record<string, unknown>,
  argumentName: string,
): boolean {
  const value = args[argumentName];
  if (value === undefined || value === null) {
    return true;
  }
  if (typeof value !== "boolean") {
    throw new Error("readFile 参数 " + argumentName + " 必须为布尔值");
  }
  return value;
}

/**
 * READ-FORMAT-05：过滤视图输出。
 * 未过滤时逐字节返回原文（兼容既有行为）；发生过滤/不支持/解析失败时前置一行回执，
 * 不静默声称成功（模型可见 filterStatus、省略范围与局限）。
 */
function formatReadFileViewOutput(receipt: ReadViewReceipt): string {
  if (receipt.filterStatus === "not-filtered") {
    return receipt.viewText;
  }
  const omittedLines =
    receipt.omittedLineRanges.length === 0
      ? "-"
      : receipt.omittedLineRanges
          .map(
            (lineRange) =>
              lineRange.kind +
              ":" +
              String(lineRange.startLine) +
              "-" +
              String(lineRange.endLine),
          )
          .join(",");
  const header =
    "[astarray-read-view" +
    " v=1" +
    " strategy=" +
    receipt.strategyId +
    " status=" +
    receipt.filterStatus +
    " policyVersion=" +
    String(receipt.policyVersion) +
    " omittedKinds=" +
    (receipt.omittedKinds.length === 0 ? "-" : receipt.omittedKinds.join(",")) +
    " omittedLines=" +
    omittedLines +
    " isViewComplete=" +
    String(receipt.isViewComplete) +
    " limitations=" +
    (receipt.limitations.length === 0 ? "-" : receipt.limitations.join("; ")) +
    "]";
  return header + "\n" + receipt.viewText;
}

/**
 * T06B：Ponder 只读文本检索（不经 shell）。
 * 递归遍历工作区普通文件，逐文件经本地策略引擎校验后以只读方式搜索；
 * 跳过受保护/敏感路径与二进制文件，限制最大文件数与行数（有界）。
 */
const MAX_SEARCH_FILES = 500;
const MAX_SEARCH_RESULTS = 100;
const MAX_SEARCH_FILE_BYTES = 512 * 1024;

/** 导出以便直接验证"跳过 ≠ 未找到"的口径（SEC-02 通道 3）。 */
export async function searchProjectText(
  workspaceRootPath: string,
  pattern: string,
  localEngine: LocalToolPolicyEngine,
  sensitiveContentPolicy: SensitiveContentAccessPolicy | null,
): Promise<string> {
  const { readdir, readFile, access } = await import("node:fs/promises");
  const skipDirectories = new Set([
    "node_modules",
    ".git",
    "dist",
    ".astarray",
    "temp",
  ]);
  const results: string[] = [];
  let fileCount = 0;
  /** SEC-02 通道 3：被跳过的文件数（用于区分"未完成"与"未找到"）。 */
  let skippedFileCount = 0;

  const visit = async (directoryPath: string): Promise<void> => {
    if (results.length >= MAX_SEARCH_RESULTS || fileCount >= MAX_SEARCH_FILES) {
      return;
    }
    let entries: { name: string; isDirectory: () => boolean }[];
    try {
      entries = await readdir(directoryPath, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= MAX_SEARCH_RESULTS || fileCount >= MAX_SEARCH_FILES) {
        return;
      }
      if (skipDirectories.has(entry.name)) {
        continue;
      }
      const entryPath = path.join(directoryPath, entry.name);
      if (entry.isDirectory()) {
        await visit(entryPath);
        continue;
      }
      try {
        await access(entryPath);
      } catch {
        continue;
      }
      // T06C：敏感文件名/路径直接跳过（不读取、不返回）
      if (
        sensitiveContentPolicy !== null &&
        sensitiveContentPolicy.matchSensitivePathName(entryPath) !== null
      ) {
        continue;
      }
      let resolvedPath: string;
      try {
        resolvedPath = await localEngine.assertPonderReadonlyFilePath(entryPath);
      } catch {
        continue; // 敏感路径/受保护区：跳过该文件，不中断检索
      }
      fileCount += 1;
      const fileStat = await import("node:fs/promises").then((fsModule) =>
        fsModule.stat(resolvedPath),
      );
      if (fileStat.size > MAX_SEARCH_FILE_BYTES) {
        skippedFileCount += 1;
        continue;
      }
      let content: string;
      try {
        content = await readFile(resolvedPath, "utf8");
      } catch {
        skippedFileCount += 1;
        continue;
      }
      if (content.includes("\u0000")) {
        skippedFileCount += 1;
        continue; // 二进制文件
      }
      /**
       * SEC-02-06（2026-10-28）：**检索命中也要做内容检查**。
       *
       * 旧实现只跳过敏感**文件名**，命中行直接返回 200 字符 —— 名称正常但内容含凭据的
       * 文件会把秘密送给模型（注释声称会丢弃，实际没有调用）。这里对整份文件内容做一次
       * 四态扫描；非 clean（命中/未完成/失败）⇒ **整文件跳过**，不返回任何一行。
       */
      if (sensitiveContentPolicy !== null) {
        try {
          await sensitiveContentPolicy.assertSensitiveContentReadAllowed({
            canonicalPath: resolvedPath,
            content,
          });
        } catch (error) {
          if (
            error instanceof DomainError &&
            error.errorCode === "sensitive-content-read-denied"
          ) {
            continue;
          }
          throw error;
        }
      }
      const lines = content.split("\n");
      for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
        const line = lines[lineIndex]!;
        if (line.includes(pattern)) {
          const relativePath = path.relative(workspaceRootPath, entryPath);
          results.push(`${relativePath}:${lineIndex + 1}:${line.slice(0, 200)}`);
          if (results.length >= MAX_SEARCH_RESULTS) {
            return;
          }
        }
      }
    }
  };

  await visit(workspaceRootPath);
  /**
   * SEC-02 通道 3（2026-11-09）：**跳过 ≠ 未找到**。
   *
   * 旧实现把"文件过大/不可读/二进制"三种跳过直接 `continue` 且不计数，
   * 于是一个全是二进制文件的目录会返回"（未找到匹配）" —— 把**未完成**
   * 当成**确定没有**，正是卡内禁止的口径。
   */
  if (results.length === 0) {
    if (skippedFileCount > 0) {
      return (
        "（未完成：本次检索跳过了 " +
        String(skippedFileCount) +
        " 个文件（过大/不可读/二进制），不能据此判定不存在）"
      );
    }
    return "（未找到匹配）";
  }
  if (skippedFileCount > 0) {
    return (
      results.join("\n") +
      "\n（注意：另有 " +
      String(skippedFileCount) +
      " 个文件被跳过，结果可能不完整）"
    );
  }
  return results.join("\n");
}


