import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { TieredAuthorizationCoordinator, TieredAuthorizationStore } from "../../../packages/core/src/orchestration/tiered-authorization-store.js";
import {
  buildAuthorizationCommandHash,
  buildAuthorizationRequestFingerprint,
  type ExecutionAuthorizationReceipt,
  type ExecutionAuthorizationRequest,
  type SupervisorAuthorizationDecision,
  type UserAuthorizationEnvelope,
} from "../../../packages/core/src/orchestration/tiered-authorization.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function envelope(overrides: Partial<UserAuthorizationEnvelope> = {}): UserAuthorizationEnvelope {
  return {
    authorizationIdentifier: "auth-1",
    projectIdentifier: "p1",
    taskIdentifier: "t1",
    projectRootPath: path.join(os.tmpdir(), "demo-project"),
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

function decision(requestValue: ExecutionAuthorizationRequest): SupervisorAuthorizationDecision {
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
  };
}

function receipt(requestValue: ExecutionAuthorizationRequest): ExecutionAuthorizationReceipt {
  return {
    requestIdentifier: requestValue.requestIdentifier,
    requestFingerprint: buildAuthorizationRequestFingerprint(requestValue),
    status: "succeeded",
    actualCommandHash: buildAuthorizationCommandHash(requestValue.commands),
    exitCode: 0,
    artifacts: ["out.mp4"],
    deviations: [],
    evidence: ["exit-code"],
    completedAtIso: "2026-12-03T00:01:00.000Z",
  };
}

async function createCoordinator(): Promise<TieredAuthorizationCoordinator> {
  const state = await mkdtemp(path.join(os.tmpdir(), "astarray-tiered-"));
  directories.push(state);
  return new TieredAuthorizationCoordinator({
    store: new TieredAuthorizationStore({ stateDirectory: state }),
    nowIso: () => "2026-12-03T00:00:00.000Z",
  });
}

describe("分层授权状态机", () => {
  it("① 信封 → 请求 → 监管批准 → 回执完成", async () => {
    const coordinator = await createCoordinator();
    expect(await coordinator.createEnvelope(envelope())).toEqual([]);
    const submitted = await coordinator.submitRequest(request());
    expect(submitted.status).toBe("ready-for-supervisor");
    const approved = await coordinator.recordSupervisorDecision(decision(request()));
    expect(approved.issues).toEqual([]);
    expect(approved.status).toBe("approved");
    const completed = await coordinator.recordReceipt(receipt(request()));
    expect(completed.issues).toEqual([]);
    expect(completed.status).toBe("completed");
    expect((await coordinator.getUserSummary("exec-1"))?.status).toBe("ready");
  });

  it("② 越界请求直接 blocked，不生成可执行批准", async () => {
    const coordinator = await createCoordinator();
    await coordinator.createEnvelope(envelope());
    const submitted = await coordinator.submitRequest(
      request({ installRoot: "C:\\Windows\\Temp\\x" }),
    );
    expect(submitted.status).toBe("blocked");
    expect(submitted.evaluation.issues.join("；")).toContain("安装根");
    const approved = await coordinator.recordSupervisorDecision(decision(request()));
    expect(approved.status).toBe("blocked");
    expect(approved.issues.join("；")).toContain("安装根");
  });

  it("③ 高风险/不可撤销必须用户升级，二级不能直接批准", async () => {
    const coordinator = await createCoordinator();
    await coordinator.createEnvelope(
      envelope({ maximumRisk: "high", isIrreversibleAllowed: true }),
    );
    const highRisk = request({ risk: "high", isReversible: false });
    const submitted = await coordinator.submitRequest(highRisk);
    expect(submitted.status).toBe("needs-user-decision");
    const approved = await coordinator.recordSupervisorDecision(decision(highRisk));
    expect(approved.status).toBe("blocked");
    expect(approved.issues.join("；")).toContain("必须升级给用户");
    const userApproved = await coordinator.recordUserDecision({
      requestIdentifier: highRisk.requestIdentifier,
      authorizationIdentifier: highRisk.authorizationIdentifier,
      decision: "approved",
      decidedAtIso: "2026-12-03T00:01:00.000Z",
    });
    expect(userApproved.issues).toEqual([]);
    const afterUser = await coordinator.recordSupervisorDecision(decision(highRisk));
    expect(afterUser.issues).toEqual([]);
    expect(afterUser.status).toBe("approved");
  });

  it("④ 回执偏离/无产物拒绝完成", async () => {
    const coordinator = await createCoordinator();
    await coordinator.createEnvelope(envelope());
    await coordinator.submitRequest(request());
    await coordinator.recordSupervisorDecision(decision(request()));
    const rejected = await coordinator.recordReceipt({
      ...receipt(request()),
      deviations: ["实际命令多了 --admin"],
      artifacts: [],
    });
    expect(rejected.status).toBe("receipt-rejected");
    expect(rejected.issues.join("；")).toContain("偏离");
    expect(rejected.issues.join("；")).toContain("没有产物证据");
  });

  it("⑤ 二级 Agent 自动决定：普通批准，高风险先升级、用户确认后批准", async () => {
    const coordinator = await createCoordinator();
    await coordinator.createEnvelope(envelope());
    await coordinator.submitRequest(request());
    const approved = await coordinator.decideAutomatically("exec-1");
    expect(approved.status).toBe("approved");
    expect(approved.issues).toEqual([]);

    const highCoordinator = await createCoordinator();
    await highCoordinator.createEnvelope(
      envelope({ authorizationIdentifier: "auth-high", maximumRisk: "high", isIrreversibleAllowed: true }),
    );
    const highRequest = request({
      authorizationIdentifier: "auth-high",
      requestIdentifier: "exec-high",
      risk: "high",
      isReversible: false,
    });
    await highCoordinator.submitRequest(highRequest);
    const escalated = await highCoordinator.decideAutomatically("exec-high");
    expect(escalated.status).toBe("needs-user-decision");
    await highCoordinator.recordUserDecision({
      requestIdentifier: "exec-high",
      authorizationIdentifier: "auth-high",
      decision: "approved",
      decidedAtIso: "2026-12-03T00:01:00.000Z",
    });
    const after = await highCoordinator.decideAutomatically("exec-high");
    expect(after.status).toBe("approved");
  });
});