import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildAuthorizationRequestFingerprint,
  buildSupervisorAuthorizationDecision,
  buildAuthorizationCommandHash,
  buildUserFacingExecutionSummary,
  buildAuthorizationAuditTrail,
  buildUserFacingAuthorizationSummary,
  evaluateExecutionRequestAgainstEnvelope,
  validateExecutionAuthorizationReceipt,
  validateSupervisorAuthorizationDecision,
  formatUserFacingAuthorizationSummary,
  type ExecutionAuthorizationReceipt,
  type ExecutionAuthorizationRequest,
  type SupervisorAuthorizationDecision,
  type UserAuthorizationEnvelope,
} from "../../../packages/core/src/orchestration/tiered-authorization.js";

function envelope(overrides: Partial<UserAuthorizationEnvelope> = {}): UserAuthorizationEnvelope {
  return {
    authorizationIdentifier: "auth-1",
    projectIdentifier: "p1",
    taskIdentifier: "t1",
    /** 2026-12-09：原写死 Windows 路径 ⇒ Linux CI 上"越界路径"会被当成项目内相对名。改用临时目录，两平台都落在项目根之外。 */
    projectRootPath: path.join(os.tmpdir(), "astarray-auth-project"),
    intentSummary: "把视频转成 mp4",
    allowedCapabilities: ["video.transcode"],
    allowedWriteRoots: ["."],
    allowedNetworkEndpoints: ["https://download.example.com"],
    maximumInstallBytes: 200 * 1024 * 1024,
    maximumDurationSeconds: 600,
    maximumRisk: "medium",
    isIrreversibleAllowed: false,
    isAdministratorAllowed: false,
    expiresAtIso: "2099-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function request(overrides: Partial<ExecutionAuthorizationRequest> = {}): ExecutionAuthorizationRequest {
  return {
    requestIdentifier: "exec-1",
    authorizationIdentifier: "auth-1",
    requestingAgentInstanceIdentifier: "worker-l3",
    capability: "video.transcode",
    intentSummary: "使用本地视频工具转换 3 个文件",
    commands: ["ffmpeg -i a.mov out.mp4"],
    sources: ["https://download.example.com/tool"],
    installRoot: ".astarray/envs/video",
    networkEndpoints: ["https://download.example.com"],
    estimatedBytes: 80 * 1024 * 1024,
    estimatedDurationSeconds: 120,
    risk: "low",
    isReversible: true,
    requiresAdministrator: false,
    rollback: "删除安装目录",
    evidenceRequirements: ["version", "exit-code"],
    ...overrides,
  };
}

function decision(
  requestValue: ExecutionAuthorizationRequest,
  overrides: Partial<SupervisorAuthorizationDecision> = {},
): SupervisorAuthorizationDecision {
  return {
    decision: "approved",
    requestIdentifier: requestValue.requestIdentifier,
    requestFingerprint: buildAuthorizationRequestFingerprint(requestValue),
    approvedWriteRoots: [".astarray/envs/video"],
    approvedNetworkEndpoints: ["https://download.example.com"],
    approvedMaximumBytes: 80 * 1024 * 1024,
    approvedMaximumDurationSeconds: 120,
    reason: "在信封内",
    decidedAtIso: "2026-12-03T00:00:00.000Z",
    expiresAtIso: "2099-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("分层授权协议", () => {
  it("① 信封内请求通过；主 Agent 摘要不含命令与版本", () => {
    const evaluation = evaluateExecutionRequestAgainstEnvelope({
      envelope: envelope(),
      request: request(),
      nowIso: "2026-12-03T00:00:00.000Z",
    });
    expect(evaluation.issues).toEqual([]);
    expect(evaluation.requiresUserEscalation).toBe(false);
    const summary = buildUserFacingAuthorizationSummary({
      envelope: envelope(),
      request: request(),
      evaluation,
    });
    expect(summary.status).toBe("ready");
    expect(summary.sourceDomains).toContain("download.example.com");
    expect(JSON.stringify(summary)).not.toContain("ffmpeg");
    expect(JSON.stringify(summary)).not.toContain("version");
  });

  it("② 能力/路径/网络/体积/风险越界必须拒绝", () => {
    const evaluation = evaluateExecutionRequestAgainstEnvelope({
      envelope: envelope(),
      request: request({
        capability: "system.admin",
        installRoot: path.join(os.tmpdir(), "astarray-outside-install"),
        networkEndpoints: ["https://evil.example.com"],
        estimatedBytes: 999 * 1024 * 1024,
        risk: "high",
      }),
    });
    const joined = evaluation.issues.join("；");
    expect(joined).toContain("能力不在用户授权范围内");
    expect(joined).toContain("安装根不在用户允许的写入范围内");
    expect(joined).toContain("网络端点未获用户批准");
    expect(joined).toContain("安装体积超过用户授权上限");
    expect(joined).toContain("风险等级超过用户授权上限");
  });

  it("③ 不可撤销/管理员/高风险必须升级用户，二级不能直接批准", () => {
    const requestValue = request({
      isReversible: false,
      requiresAdministrator: true,
      risk: "high",
    });
    const evaluation = evaluateExecutionRequestAgainstEnvelope({
      envelope: envelope({
        isAdministratorAllowed: true,
        isIrreversibleAllowed: true,
        maximumRisk: "high",
      }),
      request: requestValue,
    });
    expect(evaluation.issues).toEqual([]);
    expect(evaluation.requiresUserEscalation).toBe(true);
    expect(evaluation.escalationReasons.join("；")).toContain("高风险");
    expect(evaluation.escalationReasons.join("；")).toContain("不可撤销");
    expect(evaluation.escalationReasons.join("；")).toContain("管理员权限");

    const issues = validateSupervisorAuthorizationDecision({
      envelope: envelope({
        isAdministratorAllowed: true,
        isIrreversibleAllowed: true,
        maximumRisk: "high",
      }),
      request: requestValue,
      decision: decision(requestValue),
    });
    expect(issues.join("；")).toContain("必须升级给用户");
  });

  it("④ 监管决定指纹不一致或批准范围越界必须拒绝", () => {
    const requestValue = request();
    const mismatched = validateSupervisorAuthorizationDecision({
      envelope: envelope(),
      request: requestValue,
      decision: decision(requestValue, { requestFingerprint: "sha256:bad" }),
    });
    expect(mismatched.join("；")).toContain("指纹");

    const outOfEnvelope = validateSupervisorAuthorizationDecision({
      envelope: envelope(),
      request: requestValue,
      decision: decision(requestValue, { approvedWriteRoots: ["..\\outside"] }),
    });
    expect(outOfEnvelope.join("；")).toContain("写入范围越出用户信封");
  });

  it("⑤ 回执偏离/指纹不一致/假成功必须拒绝", () => {
    const requestValue = request({ evidenceRequirements: ["artifact"] });
    const approved = decision(requestValue);
    const receipt: ExecutionAuthorizationReceipt = {
      requestIdentifier: requestValue.requestIdentifier,
      requestFingerprint: buildAuthorizationRequestFingerprint(requestValue),
      status: "succeeded",
      actualCommandHash: "sha256:actual",
      exitCode: 0,
      artifacts: [],
      deviations: ["实际命令多了 --admin"],
      evidence: ["exit-code"],
      completedAtIso: "2026-12-03T00:01:00.000Z",
    };
    const issues = validateExecutionAuthorizationReceipt({
      request: requestValue,
      receipt,
      approvedDecision: approved,
    });
    const joined = issues.join("；");
    expect(joined).toContain("执行发生偏离");
    expect(joined).toContain("缺少要求的产物证据");

    const badFingerprint = validateExecutionAuthorizationReceipt({
      request: requestValue,
      receipt: { ...receipt, deviations: [], artifacts: ["out.mp4"], requestFingerprint: "sha256:bad" },
      approvedDecision: approved,
    });
    expect(badFingerprint.join("；")).toContain("回执指纹与请求不一致");
  });

  it("⑥ 主 Agent 摘要文本只讲影响，不泄露命令/版本", () => {
    const evaluation = evaluateExecutionRequestAgainstEnvelope({
      envelope: envelope(),
      request: request(),
      nowIso: "2026-12-03T00:00:00.000Z",
    });
    const summary = buildUserFacingAuthorizationSummary({
      envelope: envelope(),
      request: request(),
      evaluation,
    });
    const text = formatUserFacingAuthorizationSummary(summary);
    expect(text).toContain("会改变什么");
    expect(text).toContain("可撤销：是");
    expect(text).not.toContain("ffmpeg");
    expect(text).not.toContain("version");
  });

  it("⑦ 二级 Agent 确定性决定：批准/升级/拒绝", () => {
    const approved = buildSupervisorAuthorizationDecision({
      envelope: envelope(),
      request: request(),
      userDecision: null,
      nowIso: "2026-12-03T00:00:00.000Z",
    });
    expect(approved.decision).toBe("approved");
    expect(approved.requestFingerprint).toBe(buildAuthorizationRequestFingerprint(request()));

    const escalated = buildSupervisorAuthorizationDecision({
      envelope: envelope({ maximumRisk: "high", isIrreversibleAllowed: true }),
      request: request({ risk: "high", isReversible: false }),
      userDecision: null,
      nowIso: "2026-12-03T00:00:00.000Z",
    });
    expect(escalated.decision).toBe("escalated");

    const afterUser = buildSupervisorAuthorizationDecision({
      envelope: envelope({ maximumRisk: "high", isIrreversibleAllowed: true }),
      request: request({ risk: "high", isReversible: false }),
      userDecision: {
        requestIdentifier: "exec-1",
        authorizationIdentifier: "auth-1",
        decision: "approved",
        decidedAtIso: "2026-12-03T00:00:00.000Z",
      },
      nowIso: "2026-12-03T00:00:00.000Z",
    });
    expect(afterUser.decision).toBe("approved");

    const denied = buildSupervisorAuthorizationDecision({
      envelope: envelope(),
      request: request({ installRoot: path.join(os.tmpdir(), "astarray-outside-install") }),
      userDecision: null,
      nowIso: "2026-12-03T00:00:00.000Z",
    });
    expect(denied.decision).toBe("denied");
  });

  it("⑧ 执行结果摘要不泄露命令，审计保留技术链", () => {
    const requestValue = request();
    const receipt: ExecutionAuthorizationReceipt = {
      requestIdentifier: "exec-1",
      requestFingerprint: buildAuthorizationRequestFingerprint(requestValue),
      status: "succeeded",
      actualCommandHash: buildAuthorizationCommandHash(requestValue.commands),
      exitCode: 0,
      artifacts: ["out.mp4"],
      deviations: [],
      evidence: ["exit-code", "artifact:out.mp4"],
      completedAtIso: "2026-12-03T00:02:00.000Z",
    };
    const summary = buildUserFacingExecutionSummary({
      request: requestValue,
      receipt,
      issues: [],
    });
    expect(summary.outcome).toBe("completed");
    expect(JSON.stringify(summary)).not.toContain("ffmpeg");
    expect(summary.evidence).toContain("exit-code");

    const failed = buildUserFacingExecutionSummary({
      request: requestValue,
      receipt: { ...receipt, status: "failed", exitCode: 3 },
      issues: [],
    });
    expect(failed.outcome).toBe("failed");
    expect(failed.message).toContain("未成功");

    const audit = buildAuthorizationAuditTrail({
      envelope: envelope(),
      request: requestValue,
      userDecision: null,
      decision: decision(requestValue),
      receipt,
    });
    expect(audit.map((event) => event.actor)).toEqual(["user", "supervisor", "executor"]);
    expect(audit[2]?.technicalDetail).toContain("exit=0");
  });
});
