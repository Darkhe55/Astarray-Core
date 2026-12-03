/**
 * 2026-12-03（T1）：分层授权协议。
 *
 * 用户只批准“任务信封”（目标、范围、预算、风险、可撤销性）；
 * 三级 Agent 提交技术请求；二级 Agent 在信封内批准/拒绝/升级；
 * 策略与沙箱层执行确定性硬边界。
 *
 * 本文件是**纯契约**：不调用模型、不执行命令、不访问网络。
 */
import { createHash } from "node:crypto";
import path from "node:path";

export type AuthorizationRiskLevel = "low" | "medium" | "high";

const RISK_ORDER: Record<AuthorizationRiskLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

/** 用户批准的任务信封。 */
export interface UserAuthorizationEnvelope {
  readonly authorizationIdentifier: string;
  readonly projectIdentifier: string;
  readonly taskIdentifier: string;
  readonly projectRootPath: string;
  /** 面向非技术用户的目标说明。 */
  readonly intentSummary: string;
  readonly allowedCapabilities: ReadonlyArray<string>;
  /** 项目相对或绝对路径；为空表示不允许任何写入。 */
  readonly allowedWriteRoots: ReadonlyArray<string>;
  /** 精确匹配的允许网络端点；为空表示不允许网络。 */
  readonly allowedNetworkEndpoints: ReadonlyArray<string>;
  readonly maximumInstallBytes: number;
  readonly maximumDurationSeconds: number;
  readonly maximumRisk: AuthorizationRiskLevel;
  readonly isIrreversibleAllowed: boolean;
  readonly isAdministratorAllowed: boolean;
  readonly expiresAtIso: string;
}

/** 三级 Agent 提交的技术执行请求。 */
export interface ExecutionAuthorizationRequest {
  readonly requestIdentifier: string;
  readonly authorizationIdentifier: string;
  readonly requestingAgentInstanceIdentifier: string;
  readonly capability: string;
  readonly intentSummary: string;
  readonly commands: ReadonlyArray<string>;
  readonly sources: ReadonlyArray<string>;
  readonly installRoot: string;
  readonly networkEndpoints: ReadonlyArray<string>;
  readonly estimatedBytes: number;
  readonly estimatedDurationSeconds: number;
  readonly risk: AuthorizationRiskLevel;
  readonly isReversible: boolean;
  readonly requiresAdministrator: boolean;
  readonly rollback: string;
  readonly evidenceRequirements: ReadonlyArray<string>;
}

/** 二级 Agent 的技术授权决定。 */
export interface SupervisorAuthorizationDecision {
  readonly decision: "approved" | "denied" | "escalated";
  readonly requestIdentifier: string;
  readonly requestFingerprint: string;
  readonly approvedWriteRoots: ReadonlyArray<string>;
  readonly approvedNetworkEndpoints: ReadonlyArray<string>;
  readonly approvedMaximumBytes: number;
  readonly approvedMaximumDurationSeconds: number;
  readonly reason: string;
  readonly decidedAtIso: string;
  readonly expiresAtIso: string;
}

/** 三级 Agent 执行后的本地回执。 */
export interface ExecutionAuthorizationReceipt {
  readonly requestIdentifier: string;
  readonly requestFingerprint: string;
  readonly status: "succeeded" | "failed" | "cancelled";
  readonly actualCommandHash: string;
  readonly exitCode: number | null;
  readonly artifacts: ReadonlyArray<string>;
  readonly deviations: ReadonlyArray<string>;
  readonly evidence: ReadonlyArray<string>;
  readonly completedAtIso: string;
}

export interface AuthorizationEvaluation {
  readonly issues: ReadonlyArray<string>;
  readonly requiresUserEscalation: boolean;
  readonly escalationReasons: ReadonlyArray<string>;
}

export interface UserAuthorizationDecision {
  readonly requestIdentifier: string;
  readonly authorizationIdentifier: string;
  readonly decision: "approved" | "rejected";
  readonly decidedAtIso: string;
}

export interface UserFacingAuthorizationSummary {
  readonly authorizationIdentifier: string;
  readonly requestIdentifier: string;
  readonly title: string;
  readonly purpose: string;
  readonly why: string;
  readonly changes: ReadonlyArray<string>;
  readonly access: ReadonlyArray<string>;
  readonly scale: string;
  readonly risk: string;
  readonly isReversible: boolean;
  readonly rollback: string;
  readonly requiresAdministrator: boolean;
  readonly sourceDomains: ReadonlyArray<string>;
  readonly status: "ready" | "needs-user-decision" | "blocked";
}

function normalizedPath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isPathWithin(rootPath: string, candidatePath: string): boolean {
  const root = normalizedPath(rootPath);
  const candidate = normalizedPath(candidatePath);
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function normalizeEndpoint(value: string): string {
  return value.trim().replace(/\/+$/u, "").toLowerCase();
}

function failIfEmpty(reasons: string[], value: string, fieldName: string): void {
  if (value.trim() === "") reasons.push(fieldName + " 不能为空");
}

export function buildAuthorizationCommandHash(
  commands: ReadonlyArray<string>,
): string {
  return "sha256:" + createHash("sha256").update(commands.join("\
"), "utf8").digest("hex");
}

export function buildAuthorizationRequestFingerprint(
  request: ExecutionAuthorizationRequest,
): string {
  const canonical = JSON.stringify({
    authorizationIdentifier: request.authorizationIdentifier,
    requestingAgentInstanceIdentifier: request.requestingAgentInstanceIdentifier,
    capability: request.capability,
    intentSummary: request.intentSummary,
    commands: request.commands,
    sources: request.sources,
    installRoot: request.installRoot,
    networkEndpoints: request.networkEndpoints,
    estimatedBytes: request.estimatedBytes,
    estimatedDurationSeconds: request.estimatedDurationSeconds,
    risk: request.risk,
    isReversible: request.isReversible,
    requiresAdministrator: request.requiresAdministrator,
    rollback: request.rollback,
    evidenceRequirements: request.evidenceRequirements,
  });
  return "sha256:" + createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function validateUserAuthorizationEnvelope(
  envelope: UserAuthorizationEnvelope,
): ReadonlyArray<string> {
  const reasons: string[] = [];
  failIfEmpty(reasons, envelope.authorizationIdentifier, "authorizationIdentifier");
  failIfEmpty(reasons, envelope.projectIdentifier, "projectIdentifier");
  failIfEmpty(reasons, envelope.taskIdentifier, "taskIdentifier");
  failIfEmpty(reasons, envelope.projectRootPath, "projectRootPath");
  failIfEmpty(reasons, envelope.intentSummary, "intentSummary");
  if (envelope.allowedCapabilities.length === 0) reasons.push("至少允许一个能力");
  if (!Number.isFinite(envelope.maximumInstallBytes) || envelope.maximumInstallBytes < 0) {
    reasons.push("maximumInstallBytes 非法");
  }
  if (!Number.isFinite(envelope.maximumDurationSeconds) || envelope.maximumDurationSeconds <= 0) {
    reasons.push("maximumDurationSeconds 非法");
  }
  if (!(envelope.maximumRisk in RISK_ORDER)) reasons.push("maximumRisk 非法");
  if (envelope.expiresAtIso.trim() === "") reasons.push("expiresAtIso 不能为空");
  return reasons;
}

export function validateExecutionAuthorizationRequest(
  request: ExecutionAuthorizationRequest,
): ReadonlyArray<string> {
  const reasons: string[] = [];
  failIfEmpty(reasons, request.requestIdentifier, "requestIdentifier");
  failIfEmpty(reasons, request.authorizationIdentifier, "authorizationIdentifier");
  failIfEmpty(reasons, request.requestingAgentInstanceIdentifier, "requestingAgentInstanceIdentifier");
  failIfEmpty(reasons, request.capability, "capability");
  failIfEmpty(reasons, request.intentSummary, "intentSummary");
  failIfEmpty(reasons, request.installRoot, "installRoot");
  failIfEmpty(reasons, request.rollback, "rollback");
  if (request.commands.length === 0) reasons.push("至少需要一条命令");
  if (request.sources.length === 0) reasons.push("至少需要一个来源");
  for (const source of request.sources) {
    if (!/^https?:\/\//iu.test(source)) reasons.push("来源必须是 http(s)：" + source);
  }
  if (!(request.risk in RISK_ORDER)) reasons.push("risk 非法");
  if (!Number.isFinite(request.estimatedBytes) || request.estimatedBytes < 0) {
    reasons.push("estimatedBytes 非法");
  }
  if (!Number.isFinite(request.estimatedDurationSeconds) || request.estimatedDurationSeconds <= 0) {
    reasons.push("estimatedDurationSeconds 非法");
  }
  return reasons;
}

export function evaluateExecutionRequestAgainstEnvelope(input: {
  readonly envelope: UserAuthorizationEnvelope;
  readonly request: ExecutionAuthorizationRequest;
  readonly nowIso?: string;
}): AuthorizationEvaluation {
  const issues: string[] = [
    ...validateUserAuthorizationEnvelope(input.envelope),
    ...validateExecutionAuthorizationRequest(input.request),
  ];
  const escalationReasons: string[] = [];
  const nowIso = input.nowIso ?? new Date().toISOString();

  if (input.envelope.authorizationIdentifier !== input.request.authorizationIdentifier) {
    issues.push("请求不属于该用户授权信封");
  }
  if (Date.parse(input.envelope.expiresAtIso) <= Date.parse(nowIso)) {
    issues.push("用户授权信封已过期");
  }
  if (!input.envelope.allowedCapabilities.includes(input.request.capability)) {
    issues.push("能力不在用户授权范围内：" + input.request.capability);
  }
  if (
    RISK_ORDER[input.request.risk] > RISK_ORDER[input.envelope.maximumRisk]
  ) {
    issues.push("风险等级超过用户授权上限");
  }
  if (input.request.risk === "high") {
    escalationReasons.push("高风险操作需要用户明确确认");
  }
  if (!input.request.isReversible) {
    if (!input.envelope.isIrreversibleAllowed) {
      issues.push("用户未允许不可撤销操作");
    } else {
      escalationReasons.push("操作不可撤销，需要用户确认");
    }
  }
  if (input.request.requiresAdministrator) {
    if (!input.envelope.isAdministratorAllowed) {
      issues.push("用户未允许管理员权限");
    } else {
      escalationReasons.push("操作需要管理员权限，需要用户确认");
    }
  }

  const installRootAbsolute = path.resolve(
    input.envelope.projectRootPath,
    input.request.installRoot,
  );
  const isInsideAllowedWriteRoot = input.envelope.allowedWriteRoots.some((root) =>
    isPathWithin(path.resolve(input.envelope.projectRootPath, root), installRootAbsolute),
  );
  if (!isInsideAllowedWriteRoot) {
    issues.push("安装根不在用户允许的写入范围内");
  }

  const allowedEndpoints = new Set(
    input.envelope.allowedNetworkEndpoints.map(normalizeEndpoint),
  );
  for (const endpoint of input.request.networkEndpoints) {
    if (!allowedEndpoints.has(normalizeEndpoint(endpoint))) {
      issues.push("网络端点未获用户批准：" + endpoint);
    }
  }

  if (input.request.estimatedBytes > input.envelope.maximumInstallBytes) {
    issues.push("安装体积超过用户授权上限");
  }
  if (input.request.estimatedDurationSeconds > input.envelope.maximumDurationSeconds) {
    issues.push("预计耗时超过用户授权上限");
  }
  if (input.request.requiresAdministrator) {
    escalationReasons.push("需要管理员权限");
  }

  return {
    issues,
    requiresUserEscalation: escalationReasons.length > 0,
    escalationReasons: [...new Set(escalationReasons)],
  };
}

export function validateSupervisorAuthorizationDecision(input: {
  readonly envelope: UserAuthorizationEnvelope;
  readonly request: ExecutionAuthorizationRequest;
  readonly decision: SupervisorAuthorizationDecision;
  readonly isUserApproved?: boolean;
}): ReadonlyArray<string> {
  const issues: string[] = [];
  const evaluation = evaluateExecutionRequestAgainstEnvelope({
    envelope: input.envelope,
    request: input.request,
  });
  issues.push(...evaluation.issues);

  if (input.decision.requestIdentifier !== input.request.requestIdentifier) {
    issues.push("监管决定与请求标识不一致");
  }
  const expectedFingerprint = buildAuthorizationRequestFingerprint(input.request);
  if (input.decision.requestFingerprint !== expectedFingerprint) {
    issues.push("监管决定绑定的命令指纹与当前请求不一致");
  }
  if (input.decision.decision === "approved") {
    if (evaluation.requiresUserEscalation && input.isUserApproved !== true) {
      issues.push("存在必须升级给用户的理由，二级 Agent 不能直接批准");
    }
    if (
      input.decision.approvedMaximumBytes > input.envelope.maximumInstallBytes ||
      input.decision.approvedMaximumDurationSeconds > input.envelope.maximumDurationSeconds
    ) {
      issues.push("二级 Agent 批准的资源超过用户信封");
    }
    for (const root of input.decision.approvedWriteRoots) {
      const rootAbsolute = path.resolve(input.envelope.projectRootPath, root);
      const allowed = input.envelope.allowedWriteRoots.some((allowedRoot) =>
        isPathWithin(path.resolve(input.envelope.projectRootPath, allowedRoot), rootAbsolute),
      );
      if (!allowed) issues.push("二级 Agent 批准的写入范围越出用户信封：" + root);
    }
    const envelopeEndpoints = new Set(
      input.envelope.allowedNetworkEndpoints.map(normalizeEndpoint),
    );
    for (const endpoint of input.decision.approvedNetworkEndpoints) {
      if (!envelopeEndpoints.has(normalizeEndpoint(endpoint))) {
        issues.push("二级 Agent 批准的网络端点越出用户信封：" + endpoint);
      }
    }
  }
  return issues;
}

export function validateExecutionAuthorizationReceipt(input: {
  readonly request: ExecutionAuthorizationRequest;
  readonly receipt: ExecutionAuthorizationReceipt;
  readonly approvedDecision: SupervisorAuthorizationDecision;
}): ReadonlyArray<string> {
  const issues: string[] = [];
  const expectedFingerprint = buildAuthorizationRequestFingerprint(input.request);
  if (input.receipt.requestIdentifier !== input.request.requestIdentifier) {
    issues.push("回执与请求标识不一致");
  }
  if (input.receipt.requestFingerprint !== expectedFingerprint) {
    issues.push("回执指纹与请求不一致");
  }
  if (input.approvedDecision.decision !== "approved") {
    issues.push("没有已批准的监管决定");
  }
  if (input.receipt.actualCommandHash !== buildAuthorizationCommandHash(input.request.commands)) {
    issues.push("实际命令与批准命令指纹不一致");
  }
  if (input.receipt.deviations.length > 0) {
    issues.push("执行发生偏离：" + input.receipt.deviations.join("；"));
  }
  if (input.receipt.status === "succeeded" && input.receipt.exitCode !== 0) {
    issues.push("成功回执的退出码不是 0");
  }
  if (input.receipt.status === "succeeded" && input.receipt.evidence.length === 0) {
    issues.push("成功回执没有证据");
  }
  if (
    input.receipt.status === "succeeded" &&
    input.request.evidenceRequirements.includes("artifact") &&
    input.receipt.artifacts.length === 0
  ) {
    issues.push("成功回执缺少要求的产物证据");
  }
  return issues;
}

/** 主 Agent 只拿这个摘要；不包含命令、包名、版本、日志。 */
export function buildUserFacingAuthorizationSummary(input: {
  readonly envelope: UserAuthorizationEnvelope;
  readonly request: ExecutionAuthorizationRequest;
  readonly evaluation: AuthorizationEvaluation;
}): UserFacingAuthorizationSummary {
  const sourceDomains = [
    ...new Set(
      input.request.sources.map((source) => {
        try {
          return new URL(source).host;
        } catch {
          return "未知来源";
        }
      }),
    ),
  ];
  const status =
    input.evaluation.issues.length > 0
      ? "blocked"
      : input.evaluation.requiresUserEscalation
        ? "needs-user-decision"
        : "ready";
  const changes = [
    "在项目内准备所需能力，不修改系统设置",
    "安装目录：" + input.request.installRoot,
  ];
  const access = [
    "项目内写入范围：" + input.envelope.allowedWriteRoots.join("、"),
    input.request.networkEndpoints.length === 0
      ? "不使用网络"
      : "网络：" + input.request.networkEndpoints.join("、"),
  ];
  return {
    authorizationIdentifier: input.envelope.authorizationIdentifier,
    requestIdentifier: input.request.requestIdentifier,
    title: input.request.intentSummary,
    purpose: input.envelope.intentSummary,
    why: "完成当前任务需要这项能力；来源由执行 Agent 核对。",
    changes,
    access,
    scale:
      "约 " +
      String(Math.max(1, Math.round(input.request.estimatedBytes / (1024 * 1024)))) +
      " MB，约 " +
      String(Math.max(1, Math.round(input.request.estimatedDurationSeconds))) +
      " 秒",
    risk:
      input.request.risk === "high"
        ? "较高：需要你确认"
        : input.request.risk === "medium"
          ? "中等"
          : "较低",
    isReversible: input.request.isReversible,
    rollback: input.request.rollback,
    requiresAdministrator: input.request.requiresAdministrator,
    sourceDomains,
    status,
  };
}
/**
 * 2026-12-03（T2）：主 Agent 直接可用的非技术摘要文本。
 * 不含命令、包名、版本、日志。
 */
export function formatUserFacingAuthorizationSummary(
  summary: UserFacingAuthorizationSummary,
): string {
  const lines = [
    summary.title,
    "",
    "为什么：",
    summary.why,
    "",
    "会改变什么：",
    ...summary.changes.map((change) => "- " + change),
    "",
    "会访问什么：",
    ...summary.access.map((item) => "- " + item),
    "",
    "规模：" + summary.scale,
    "风险：" + summary.risk,
    "可撤销：" + (summary.isReversible ? "是" : "否"),
    "撤销方式：" + summary.rollback,
  ];
  if (summary.requiresAdministrator) {
    lines.push("管理员权限：需要");
  }
  if (summary.sourceDomains.length > 0) {
    lines.push("来源：" + summary.sourceDomains.join("、"));
  }
  lines.push(
    "",
    summary.status === "ready"
      ? "可以继续。"
      : summary.status === "needs-user-decision"
        ? "需要你确认后才能继续。"
        : "当前方案被阻断，未执行。",
  );
  return lines.join("\n");
}

/** 给主 Agent 的结构化摘要；只保留展示所需字段。 */
export function toMainAgentAuthorizationSummary(
  summary: UserFacingAuthorizationSummary,
): UserFacingAuthorizationSummary {
  return {
    authorizationIdentifier: summary.authorizationIdentifier,
    requestIdentifier: summary.requestIdentifier,
    title: summary.title,
    purpose: summary.purpose,
    why: summary.why,
    changes: [...summary.changes],
    access: [...summary.access],
    scale: summary.scale,
    risk: summary.risk,
    isReversible: summary.isReversible,
    rollback: summary.rollback,
    requiresAdministrator: summary.requiresAdministrator,
    sourceDomains: [...summary.sourceDomains],
    status: summary.status,
  };
}
/**
 * 2026-12-03（T3）：二级 Agent 的确定性决定。
 *
 * 只按信封/风险/用户确认生成批准、拒绝或升级；不是模型自由裁量。
 */
export function buildSupervisorAuthorizationDecision(input: {
  readonly envelope: UserAuthorizationEnvelope;
  readonly request: ExecutionAuthorizationRequest;
  readonly userDecision: UserAuthorizationDecision | null;
  readonly nowIso?: string;
  readonly reason?: string;
}): SupervisorAuthorizationDecision {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const evaluation = evaluateExecutionRequestAgainstEnvelope({
    envelope: input.envelope,
    request: input.request,
    nowIso,
  });
  const fingerprint = buildAuthorizationRequestFingerprint(input.request);
  if (evaluation.issues.length > 0) {
    return {
      decision: "denied",
      requestIdentifier: input.request.requestIdentifier,
      requestFingerprint: fingerprint,
      approvedWriteRoots: [],
      approvedNetworkEndpoints: [],
      approvedMaximumBytes: 0,
      approvedMaximumDurationSeconds: 0,
      reason: input.reason ?? evaluation.issues.join("；"),
      decidedAtIso: nowIso,
      expiresAtIso: input.envelope.expiresAtIso,
    };
  }
  if (
    evaluation.requiresUserEscalation &&
    input.userDecision?.decision !== "approved"
  ) {
    return {
      decision: "escalated",
      requestIdentifier: input.request.requestIdentifier,
      requestFingerprint: fingerprint,
      approvedWriteRoots: [],
      approvedNetworkEndpoints: [],
      approvedMaximumBytes: 0,
      approvedMaximumDurationSeconds: 0,
      reason: input.reason ?? evaluation.escalationReasons.join("；"),
      decidedAtIso: nowIso,
      expiresAtIso: input.envelope.expiresAtIso,
    };
  }
  return {
    decision: "approved",
    requestIdentifier: input.request.requestIdentifier,
    requestFingerprint: fingerprint,
    approvedWriteRoots: [input.request.installRoot],
    approvedNetworkEndpoints: [...input.request.networkEndpoints],
    approvedMaximumBytes: Math.min(
      input.request.estimatedBytes,
      input.envelope.maximumInstallBytes,
    ),
    approvedMaximumDurationSeconds: Math.min(
      input.request.estimatedDurationSeconds,
      input.envelope.maximumDurationSeconds,
    ),
    reason: input.reason ?? "在用户授权信封内",
    decidedAtIso: nowIso,
    expiresAtIso: input.envelope.expiresAtIso,
  };
}
/** 主 Agent 可安全展示的执行结果摘要；不含命令/日志。 */
export interface UserFacingExecutionSummary {
  readonly requestIdentifier: string;
  readonly title: string;
  readonly outcome: "completed" | "failed" | "blocked";
  readonly message: string;
  readonly changes: ReadonlyArray<string>;
  readonly evidence: ReadonlyArray<string>;
  readonly nextStep: string;
}

export interface AuthorizationAuditEvent {
  readonly atIso: string;
  readonly actor: "user" | "supervisor" | "executor";
  readonly action: string;
  readonly summary: string;
  /** 仅审计/高级视图使用；不进入主 Agent 摘要。 */
  readonly technicalDetail: string | null;
}

export function buildUserFacingExecutionSummary(input: {
  readonly request: ExecutionAuthorizationRequest;
  readonly receipt: ExecutionAuthorizationReceipt | null;
  readonly issues: ReadonlyArray<string>;
}): UserFacingExecutionSummary {
  const issues = input.issues;
  const receipt = input.receipt;
  if (receipt === null || issues.length > 0) {
    return {
      requestIdentifier: input.request.requestIdentifier,
      title: input.request.intentSummary,
      outcome: "blocked",
      message: "这次准备没有完成，未执行成功。",
      changes: [],
      evidence: issues.length === 0 ? [] : ["未满足授权条件"],
      nextStep: "可以让主 Agent 换一种方案，或先检查权限/体积/网络限制。",
    };
  }
  if (receipt.status !== "succeeded") {
    return {
      requestIdentifier: input.request.requestIdentifier,
      title: input.request.intentSummary,
      outcome: "failed",
      message: "执行未成功，已停止。",
      changes: [],
      evidence: ["退出码：" + String(receipt.exitCode ?? "未知")],
      nextStep: "可以让主 Agent 查看失败原因并决定是否重试。",
    };
  }
  return {
    requestIdentifier: input.request.requestIdentifier,
    title: input.request.intentSummary,
    outcome: "completed",
    message: "已完成。",
    changes: ["安装目录：" + input.request.installRoot],
    evidence: receipt.evidence,
    nextStep: "可以继续原任务。",
  };
}

export function formatUserFacingExecutionSummary(
  summary: UserFacingExecutionSummary,
): string {
  return [
    summary.title,
    "",
    summary.message,
    ...summary.changes.map((change) => "- " + change),
    ...(summary.evidence.length === 0 ? [] : ["证据：" + summary.evidence.join("、")]),
    "",
    summary.nextStep,
  ].join("\n");
}

/** 审计用完整链路；命令只在审计视图出现。 */
export function buildAuthorizationAuditTrail(input: {
  readonly envelope: UserAuthorizationEnvelope;
  readonly request: ExecutionAuthorizationRequest;
  readonly userDecision: UserAuthorizationDecision | null;
  readonly decision: SupervisorAuthorizationDecision | null;
  readonly receipt: ExecutionAuthorizationReceipt | null;
}): ReadonlyArray<AuthorizationAuditEvent> {
  const events: AuthorizationAuditEvent[] = [
    {
      atIso: input.envelope.expiresAtIso,
      actor: "user",
      action: "信封已建立",
      summary: input.envelope.intentSummary,
      technicalDetail: null,
    },
  ];
  if (input.userDecision !== null) {
    events.push({
      atIso: input.userDecision.decidedAtIso,
      actor: "user",
      action: input.userDecision.decision === "approved" ? "用户确认" : "用户取消",
      summary: input.envelope.intentSummary,
      technicalDetail: null,
    });
  }
  if (input.decision !== null) {
    events.push({
      atIso: input.decision.decidedAtIso,
      actor: "supervisor",
      action:
        input.decision.decision === "approved"
          ? "二级批准"
          : input.decision.decision === "denied"
            ? "二级拒绝"
            : "二级升级",
      summary: input.decision.reason,
      technicalDetail: input.decision.requestFingerprint,
    });
  }
  if (input.receipt !== null) {
    events.push({
      atIso: input.receipt.completedAtIso,
      actor: "executor",
      action: input.receipt.status === "succeeded" ? "执行成功" : "执行失败",
      summary: input.receipt.status === "succeeded" ? "已产生本地回执" : "未完成",
      technicalDetail:
        input.receipt.actualCommandHash + " / exit=" + String(input.receipt.exitCode),
    });
  }
  return events;
}