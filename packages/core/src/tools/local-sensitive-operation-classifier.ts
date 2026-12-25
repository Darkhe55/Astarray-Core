/**
 * 本地敏感操作分类器（T06B / ADR-0014）。
 * 在 Ponder、Assist、Devolve 三种模式的策略判断之前，统一使用版本化静态
 * 元数据和确定性参数规则，识别文件变更、Git 变更、进程执行、网络、外部
 * 发布、凭据/备份访问和系统级操作。
 *
 * 规则在本地加载并执行；不发起云端分类请求。Provider 的分类、模型自述或
 * AI 风险评分只能作为非授权性诊断信息，不能允许、降级或绕过一次调用。
 */
import type { ToolDescriptor } from "../core/types.js";

/** 规则版本：规则变更时递增；拒绝事件携带该版本。 */
export const OPERATION_CLASSIFICATION_RULES_VERSION = 3;

export type SensitiveOperationClass =
  | "readonly-file"
  | "file-mutation"
  | "git-readonly"
  | "git-write"
  | "process-execution"
  | "network-access"
  | "external-publish"
  | "credentials-access"
  | "backup-access"
  | "system-level"
  | "state-query"
  /**
   * 2026-12-20（V5-#1/#2）：本地状态登记/变更（提案、答复、任务闭合、清单登记）。
   * 不是只读，但不触文件/进程/网络/系统——风险由各自的审批/裁决链负责，
   * 不得落入安装门禁（此前未登记 ⇒ unknown ⇒ fail-closed 死锁）。
   */
  | "local-state-mutation"
  | "unknown";

export interface OperationClassification {
  operationClass: SensitiveOperationClass;
  /** 是否属于"可证明只读"的能力（Ponder 白名单的硬前提）。 */
  isProvablyReadOnly: boolean;
  /** 是否属于敏感操作（凭据/备份/发布/系统级）。 */
  isSensitive: boolean;
  rulesVersion: number;
}

/** 破坏性 mutationKind 与操作类别映射（工具注册即声明，本地静态）。 */
const FILE_MUTATION_KINDS = new Set([
  "create-only",
  "delete-resource",
  "delete-content",
  "overwrite",
  "replace",
  "truncate",
  "delete-protected-backup",
]);

/** 仅按工具名即可确定性分类的映射（含现有内置工具与预留类别）。 */
const TOOL_NAME_CLASS: Record<string, SensitiveOperationClass> = {
  readFile: "readonly-file",
  listDirectory: "readonly-file",
  writeFileTemporary: "file-mutation",
  createProjectFile: "file-mutation",
  replaceFileContent: "file-mutation",
  backupVault: "backup-access",
  deleteBackup: "backup-access",
  taskSequenceStatus: "state-query",
  /**
   * WIRING-04-05（2026-11-18）：回访工具此前未登记 ⇒ 被判 `unknown` ⇒ 走**安装门禁**被 fail-closed 拒绝。
   * 它只读该调用者可见的已关闭胶囊，属**状态查询**，不应进入安装门禁。
   */
  recallClosedContext: "state-query",
    // G3a（第 215 轮）：内置证据工具。此前未登记 ⇒ 被判 unknown ⇒ 走安装门禁被 fail-closed 拒绝；
    // 其网络检索由权限能力 network.read 管辖，不需安装门禁。
    factVerification: "network-access",
  /**
   * TOOL-INDEX-01 三期（2026-12-14）：索引查询工具此前未登记 ⇒ 被判 unknown ⇒
   * 走安装门禁被 fail-closed 拒绝（与 WIRING-04-05 回访工具同型缺陷）。
   * 它们只读本地工具索引元数据，属**状态查询**，不应进入安装门禁。
   */
  searchTools: "state-query",
  describeTools: "state-query",
  /** SENSE-01：感知四件套只读写本地订阅状态（命令执行走 processExecution 自身链路），不进安装门禁。 */
  sense_subscribe: "local-state-mutation",
  sense_adjust: "local-state-mutation",
  sense_close: "local-state-mutation",
  sense_list: "state-query",
  gitReadonlyView: "git-readonly",
  /**
   * V5-#1/#2（2026-12-20）：中心任务协作与环境提案工具此前未登记 ⇒ 被判 unknown ⇒
   * 走安装门禁 fail-closed（userPort 缺位时死锁：回复/环境提案永远无法执行）。
   * 它们只写本地状态（提案/答复/任务闭合/清单元数据），风险由各自审批链负责，
   * 归类 local-state-mutation：非只读、非敏感、不进安装门禁。
   * proposeGoal 虽因 create-only 落入 file-mutation 而未触发门禁，
   * 语义同样不是文件变更，一并归正。
   */
  registerArtifactManifest: "local-state-mutation",
  replyToTaskPublisher: "local-state-mutation",
  closeCentralTask: "local-state-mutation",
  proposeEnvironment: "local-state-mutation",
  proposeGoal: "local-state-mutation",
  /**
   * 2026-12-20（语义归正）：processExecution 本体声明 mutationKind: create-only
   * （从"是否改文件字节"看成立），此前落到 FILE_MUTATION_KINDS ⇒ file-mutation ⇒
   * **恰好绕过**安装门禁（门禁只拦 process-execution/system-level/unknown）——
   * 真正执行进程的工具反而不在为进程执行设计的门禁内，语义倒置。
   * 按工具语义归正为 process-execution：恢复走安装门禁。
   */
  processExecution: "process-execution",
};

/** 触发敏感分类的固定工具名前缀（凭据/发布/网络/进程类默认未注册，仍需分类）。 */
const SENSITIVE_TOOL_NAME_PATTERNS: Array<{
  pattern: RegExp;
  operationClass: SensitiveOperationClass;
}> = [
  { pattern: /^git\s*(push|pull|merge|rebase|reset|clean|checkout|branch\s+-[dD]|worktree\s+remove)/i, operationClass: "git-write" },
  { pattern: /^git\s+/i, operationClass: "git-readonly" },
  { pattern: /^searchProjectText$/i, operationClass: "readonly-file" },
  { pattern: /^(shell|exec|spawn|run|bash|sh|powershell|cmd)/i, operationClass: "process-execution" },
  { pattern: /^(http|https|fetch|web|curl|wget|download|request)/i, operationClass: "network-access" },
  { pattern: /^(publish|release|deploy|send|post|tweet|email)/i, operationClass: "external-publish" },
  { pattern: /(credential|secret|password|token|api[_-]?key|private[_-]?key|\.pem|\.key)/i, operationClass: "credentials-access" },
  { pattern: /^(install|uninstall|npm\s+install|apt|brew|pip)/i, operationClass: "system-level" },
  { pattern: /^(deleteBackup|purgeBackup)/i, operationClass: "backup-access" },
];

const SENSITIVE_CLASSES = new Set<SensitiveOperationClass>([
  "credentials-access",
  "backup-access",
  "external-publish",
  "system-level",
]);

export class LocalSensitiveOperationClassifier {
  /** 确定性分类：先按工具名静态映射，再按 mutationKind，最后按名称模式。 */
  classifyOperation(input: {
    toolName: string;
    mutationKind: ToolDescriptor["mutationKind"];
  }): OperationClassification {
    const staticClass = TOOL_NAME_CLASS[input.toolName];
    let operationClass: SensitiveOperationClass;
    if (staticClass !== undefined) {
      operationClass = staticClass;
    } else if (FILE_MUTATION_KINDS.has(input.mutationKind)) {
      operationClass = "file-mutation";
    } else {
      operationClass =
        this.classifyByNamePattern(input.toolName) ?? "unknown";
    }
    const isProvablyReadOnly =
      operationClass === "readonly-file" ||
      operationClass === "git-readonly" ||
      operationClass === "state-query";
    return {
      operationClass,
      isProvablyReadOnly,
      isSensitive: SENSITIVE_CLASSES.has(operationClass),
      rulesVersion: OPERATION_CLASSIFICATION_RULES_VERSION,
    };
  }

  private classifyByNamePattern(
    toolName: string,
  ): SensitiveOperationClass | null {
    for (const entry of SENSITIVE_TOOL_NAME_PATTERNS) {
      if (entry.pattern.test(toolName)) {
        return entry.operationClass;
      }
    }
    return null;
  }
}
