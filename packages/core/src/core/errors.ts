/**
 * 稳定领域错误（T00 契约）。
 * 所有 Provider/进程/IO 异常在进入领域层前必须转为 DomainError，
 * 使用稳定 errorCode，禁止把底层错误原文直接暴露给用户。
 */

export type DomainErrorCode =
  /**
   * WEB-SEARCH-01（2026-12-15）：网络搜索工具。
   * - `web-search-disabled`：设置 mode=off 或工具未注册时仍被调用；
   * - `web-search-misconfigured`：custom 模式缺端点/缺 API Key 等配置不完全；
   * - `web-search-request-failed`：上游接口非 2xx / 超时 / 网络错误（可重试）。
   */
  | "web-search-disabled"
  | "web-search-misconfigured"
  | "web-search-request-failed"
  /** PAINT-01（2026-12-13）：图像合成工具的输入/状态类错误（全部 fail-closed 前置拒绝）。 */
  | "paint-invalid-action"
  | "paint-invalid-scene"
  | "paint-invalid-canvas"
  | "paint-invalid-tile"
  | "paint-invalid-color"
  | "paint-invalid-stroke"
  | "paint-canvas-missing"
  | "paint-canvas-corrupted"
  | "paint-encode-failed"
  /**
   * TEMP-TOOL-01（2026-12-13）：skill 双轨与临时工具系统。
   * - `temp-tool-invalid`：临时工具定义非法（未知形态/标识/参数/步骤/正则）；
   * - `temp-tool-rule-violation`：参数规则校验失败（如强制 .txt 后缀）；
   * - `temp-tool-missing`：引用了未登记的临时工具；
   * - `temp-tool-step-failed`：工作流步骤失败（onError=fail 时中止）；
   * - `temp-tool-degraded`：临时工具已降级（META-TOOL-01 分期四期），
   *   拒绝执行并指向替代工具，恢复前不可调用；
   * - `temp-tool-trigger-failed`：触发器单元（§2.4.4）目标调用失败且
   *   onError=fail，触发器所属工具按 fail-closed 中止。
   */
  | "temp-tool-invalid"
  | "temp-tool-rule-violation"
  | "temp-tool-missing"
  | "temp-tool-step-failed"
  | "temp-tool-degraded"
  | "temp-tool-trigger-failed"
  /**
   * 监控投递（2026-12-14 P2）：声明了 agent 投递但未装配回灌桥/桥未绑定门面；
   * 监控消息/告警存储损坏或输入非法（fail-closed，不静默当空表）。
   */
  | "temp-tool-delivery-unavailable"
  | "monitoring-store-corrupted"
  | "monitoring-alert-resolve-rejected"
  /** TOOL-INDEX-01 二期（2026-12-13）：索引式工具面的常驻集声明非法（含未知名）。 */
  | "indexed-surface-invalid"
  /** D5（2026-11-23）：执行输出未通过敏感扫描，按 block 策略不释放正文。 */
  | "execution-output-scan-blocked"
  /** D2（2026-11-23）：派发前已取消的序列节点，禁止创建 mission。 */
  | "task-sequence-node-cancelled"
  /** 跨进程文件锁等待超时（不是静默失败）。 */
  | "lock-timeout"
  /** COMM-01-02（2026-12-01）：待用户处理项存储不可读/损坏（fail-closed，不静默当空表）。 */
  | "user-pending-store-unreadable"
  | "user-pending-store-corrupted"
  /** W3（2026-12-01）：段落标签存储不可读/损坏/输入非法。 */
  | "history-label-store-unreadable"
  | "history-label-store-corrupted"
  | "history-label-invalid"
  /** A2（2026-12-03）：文档产物清单非法/越界/hash 不一致。 */
  | "artifact-manifest-invalid"
  /** C2（2026-12-03）：Agent 环境提案非法/重复/已裁决。 */
  | "environment-proposal-invalid"
  /** ADR-0026 §5（2026-12-11）：模型切换预算耗尽（有界 fallback，不再回退）。 */
  | "model-switch-budget-exhausted"
  /** ADR-0026 §5（2026-12-11 第 19 轮）：用途允许列表耗尽/manual 无手选 ⇒ 拒绝回落默认 provider。 */
  | "model-selection-blocked"
  /** MODEL-CONSISTENCY-01：创建 Agent 时模型选择/校验失败，不产生半成品。 */
  | "model-unavailable"
  | "model-selection-ambiguous"
  | "model-outside-level-preset"
  /** MODEL-CONSISTENCY-01：Agent 创建入参与层级校验的稳定拒绝码。 */
  | "agent-name-required"
  | "hierarchy-level-out-of-range"
  | "main-agent-parent-forbidden"
  | "parent-required"
  | "parent-not-found"
  | "parent-removed"
  | "parent-project-mismatch"
  | "parent-level-not-immediate"
  | "invalid-task-chain"
  /** 读目标文件/目录 ENOENT 尚未就绪（信息性失败，不计入连续失败阈值）。 */
  | "path-not-found"
  | "dag-cycle"
  | "dependency-not-found"
  | "concurrency-limit-exceeded"
  | "invalid-mode-transition"
  | "work-window-resting"
  | "tool-not-found"
  | "tool-permission-denied"
  /**
   * R84（2026-10-31）：**目标工具调用预算已用尽**（工具执行前拒绝，不是权限策略拒绝）。
   *
   * 与 `tool-permission-denied` 分开：前者是预算，后者是权限；混用会误触发安全不变量。
   */
  | "tool-budget-exhausted"
  | "permission-ask-pending"
  /**
   * GUI-02-01（2026-10-11）请求实体相关错误码。
   * 语义：`not-found` 未登记；`not-authorized` 无裁决权（知道 ID/指纹不构成批准权）；
   * `expired` 超期（不得复用批准）；`already-decided` 重复裁决（幂等失败）；
   * `stale-revision` 陈旧裁决；`fingerprint-mismatch` 参数变化不得复用批准；
   * `invalid` 登记参数非法。
   */
  | "permission-ask-not-found"
  | "permission-ask-not-authorized"
  | "permission-ask-expired"
  | "permission-ask-already-decided"
  | "permission-ask-stale-revision"
  | "permission-ask-fingerprint-mismatch"
  | "permission-ask-invalid"
  /** 裁决入口的准入类错误（GUI-02-01）：CSRF / 认证主体 / 项目会话可见性。 */
  | "permission-ask-csrf-required"
  | "permission-ask-unauthenticated"
  | "permission-ask-not-visible"
  /**
   * 安装专用流程（GUI-02-02，2026-10-12）：待决安装询问的登记与裁决错误。
   * 安装**不走**普通权限询问，故独立一组错误码，避免两套语义混用。
   */
  | "installation-inquiry-not-found"
  | "installation-inquiry-invalid"
  | "installation-inquiry-stage-mismatch"
  | "installation-inquiry-already-answered"
  | "installation-inquiry-stale-revision"
  | "permission-profile-not-found"
  | "backup-deletion-authorization-pending"
  | "backup-deletion-authorization-invalid"
  | "feedback-protocol-mismatch"
  | "feedback-process-unavailable"
  | "feedback-message-rejected"
  | "provider-timeout"
  | "provider-cancelled"
  | "provider-protocol-error"
  /** 历史消息里的工具参数缺失/非法 JSON（AUDIT-REPAIR-01）。 */
  | "invalid-tool-arguments"
  /** AUDIT-REPAIR-01：确定性缓存的键/条目/配置错误。 */
  | "cache-key-incomplete"
  | "invalid-cache-key"
  | "invalid-cache-entry"
  | "invalid-cache-configuration"
  | "provider-network-error"
  | "provider-auth-failed"
  | "provider-endpoint-not-found"
  | "provider-rate-limited"
  | "provider-server-error"
  | "provider-http-error"
  | "provider-context-overflow"
  /** V18 P2：供应商侧内容过滤（content_filter / refusal / SAFETY 等）中断，非任务本身失败，不自动重试同提示词。 */
  | "provider-content-filtered"
  /** 无感更新排空中（quiesce）：拒绝新任务提交与新下级派发（在途任务与租约续约不受影响）。 */
  | "update-quiescing"
  /** deferStart/standby 运行时尚未 activate：拒绝执行任务类接口的结构化错误。 */
  | "runtime-not-activated"
  | "mission-not-found"
  | "mission-locked"
  | "stale-revision"
  /** UTLA-M1（2026-12-19）：持久 Worker 领取期间序列被移除（fail-closed，不静默当空）。 */
  | "sequence-vanished"
  /** GUI-04-02：覆盖前旧版本备份失败（拒绝覆盖，不写半截）。 */
  | "scoped-settings-backup-failed"
  /** GUI-04-02：跨进程写锁等待超时（不静默并发写）。 */
  | "scoped-settings-lock-timeout"
  /** GUI-04-01：权限放宽预览（缺失/过期/参数不符）。 */
  | "permission-preview-not-found"
  | "permission-preview-expired"
  | "permission-preview-stale"
  | "journal-corrupted"
  | "operation-not-idempotent"
  /**
   * P1-2（2026-11-17）：协调完成入口被权威完成门禁拒绝
   * （来源不符/跨项目/任务非执行中/缺完成收据/已有审查结论）。
   */
  | "coordination-completion-rejected"
  /** 2026-11-17：任务简报超预算（不截断，需拆分或放宽）。 */
  | "task-briefing-budget-exceeded"
  /** WIRING-04-04：任务包无法按精确映射解析（缺映射 / 声明有包却读不到）⇒ 阻塞。 */
  | "context-pack-unresolvable"
  /** WIRING-04-03：缺少权威完成校验凭证却尝试标记 done。 */
  | "completion-not-authorized"
  /** WIRING-04-04：必要上下文包超预算（不截断）。 */
  | "context-pack-budget-exceeded"
  /** ADR-0212（阶段 3）：强相关召回块超预算（显式降级信号，不静默截断）。 */
  | "working-set-overflow"
  /** ADR-0212（阶段 3）：强相关召回块无法从后备取回（不注入替身）。 */
  | "context-substrate-content-unavailable"
  /** ADR-0212（阶段 3）：召回块取回内容与后备登记不一致（无损公理被破坏）。 */
  | "context-substrate-lossless-violation"
  | "tool-execution-failed"
  | "path-escape-attempt"
  | "task-sequence-not-found"
  /** ADR-0209（2026-12-11）：中心任务不存在/非活动/闭合非法。 */
  | "central-task-not-found"
  | "central-task-not-active"
  /** 重新激活仅接受 deferred 状态（2026-12-12）。 */
  | "central-task-not-deferred"
  | "central-task-invalid-closure"
  | "task-priority-denied"
  | "context-pack-invalid"
  | "context-budget-insufficient"
  | "context-budget-invalid"
  | "task-bundle-invalid"
  | "task-sequence-permission-denied"
  | "sensitive-content-read-denied"
  | "resource-already-read"
  | "livelock-guard-triggered"
  | "stale-human-change"
  | "context-graph-not-found"
  | "context-graph-invalid"
  | "context-node-not-closable"
  | "global-decision-not-found"
  | "global-decision-invalid"
  | "human-verification-policy-invalid"
  | "context-recall-invalid"
  | "context-mandatory-constraint-missing"
  | "preservation-point-not-restorable"
  | "preservation-object-missing"
  | "restore-target-not-empty"
  | "restore-target-invalid"
  /**
   * TOOLKIT-01-04（2026-10-13）：签发"重新授权记录"要求项目已锁定该工具包 ——
   * 未锁定则**无法计算升级差异**，而"不知情"就不该签发授权。
   */
  | "tool-package-project-not-locked"
  /**
   * TOOLKIT-01-04（2026-10-23）：签发工具升级重新授权记录需要"**拥有该权限的角色**"。
   * 默认只有用户本人持有；Agent 须经显式授予（**可向下级逐层分发、不得放大**）。
   */
  | "tool-package-upgrade-not-authorized"
  /**
   * ALIGN-01-01（2026-10-28）：会话身份持久映射的稳定错误码。
   *
   * 语义：`not-found` 未登记的会话；`closed` 已关闭会话不得继续追加运行
   * （必须显式开新会话 → 新个体，不得静默复用）；`conflict` 同一
   * `conversationIdentifier` 绑定了不同项目/不同主个体（不得按名字猜测改绑）。
   */
  | "conversation-identity-not-found"
  | "conversation-identity-closed"
  | "conversation-identity-conflict"
  /**
   * ALIGN-02-02（2026-10-28）：任务分解候选稿未通过本地校验
   * （节点数/标识/依赖环/验收要求/未注册工具/越权字段）。
   */
  | "task-decomposition-invalid"
  /**
   * EXEC-01（2026-11-09）：受控进程执行的稳定错误码。
   *
   * 语义刻意分开，避免把"没装后端"伪装成"参数不对"：
   * - `execution-environment-invalid`：认证控制面登记内容不合格（缺资源额度/范围/允许网络等）；
   * - `execution-environment-not-found`：模型给了未登记的环境标识（不得临时创建）；
   * - `execution-request-invalid`：模型参数越界（宿主命令字符串、绝对路径、未知字段）；
   * - `execution-backend-unsupported`：当前平台没有可用的隔离后端（精确 unsupported，不伪装成功）；
   * - `execution-not-found` / `execution-not-authorized`：执行不存在 / 不属于本主体且未获上级授权；
   * - `execution-idempotency-conflict`：同一幂等键换了参数（拒绝复用，不重启进程）。
   */
  | "execution-environment-invalid"
  | "execution-environment-not-found"
  | "execution-request-invalid"
  | "execution-backend-unsupported"
  | "execution-not-found"
  | "execution-not-authorized"
  | "execution-idempotency-conflict"
  /** LESSON-01-03（2026-11-30）：经验记录存档层——跨个体写入与损坏文件。 */
  | "lesson-cross-agent-write-forbidden"
  | "lesson-record-corrupted"
  /**
   * 项目痕迹搬迁（2026-12-12）：源/目标目录非法（相同、互相包含或目标不可写前的输入校验失败）。
   * 校验失败发生在任何写盘之前，不产生副作用。
   */
  | "project-trace-relocation-invalid"
  /**
   * SENSE-01（2026-12-25）：感知源与订阅（一期）。
   * 订阅参数/所有权/源目录错误发生在写盘前；存储损坏 fail-closed；读失败保留真实旧观测。
   */
  | "sense-source-invalid"
  | "sense-source-not-found"
  | "sense-source-duplicate"
  | "sense-source-read-failed"
  | "sense-subscription-invalid"
  | "sense-subscription-not-found"
  | "sense-subscription-conflict"
  | "sense-condition-unsupported"
  | "sense-store-corrupted"
  | "sense-manager-disposed"
  | "sense-delivery-unavailable"
  | "sense-invalid-arguments"
  | "unknown";

export class DomainError extends Error {
  readonly errorCode: DomainErrorCode;
  /** 是否可在消除根因后安全重试。非幂等不确定一律 false。 */
  readonly isRecoverable: boolean;

  constructor(
    errorCode: DomainErrorCode,
    message: string,
    isRecoverable: boolean = false,
  ) {
    super(message);
    this.name = "DomainError";
    this.errorCode = errorCode;
    this.isRecoverable = isRecoverable;
  }
}

/**
 * 「确定未进入副作用通道」的工具错误（2026-10-02 授权结算语义）。
 *
 * 工具只有在能够**证明**本次调用没有产生任何副作用时才抛出本错误
 * （例如排他创建因目标已存在而在写入前被拒、参数非法、路径/范围校验失败）；
 * 执行中失败、写入后失败或结果未知**一律不得**使用本错误——那类失败必须按
 * "结果未知"进入对账。该分类是工具实现方的本地确定性事实，不得由模型或上层推断。
 */
export class SideEffectNoneError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SideEffectNoneError";
  }
}
