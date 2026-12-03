import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { TieredAuthorizationExecutor } from "../../../packages/core/src/orchestration/tiered-authorization-executor.js";
import { TieredAuthorizationStore } from "../../../packages/core/src/orchestration/tiered-authorization-store.js";
import {
  buildAuthorizationRequestFingerprint,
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
    authorizationIdentifier: "auth-exec",
    projectIdentifier: "p1",
    taskIdentifier: "t1",
    projectRootPath: path.join(os.tmpdir(), "demo-project"),
    intentSummary: "转换视频",
    allowedCapabilities: ["video.transcode"],
    allowedWriteRoots: ["."],
    allowedNetworkEndpoints: [],
    maximumInstallBytes: 1024,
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
    requestIdentifier: "exec-run-1",
    authorizationIdentifier: "auth-exec",
    requestingAgentInstanceIdentifier: "worker-l3",
    capability: "video.transcode",
    intentSummary: "转换视频",
    commands: ["run tool"],
    sources: ["https://example.com/tool"],
    installRoot: ".astarray/envs/video",
    networkEndpoints: [],
    estimatedBytes: 10,
    estimatedDurationSeconds: 30,
    risk: "low",
    isReversible: true,
    requiresAdministrator: false,
    rollback: "remove",
    evidenceRequirements: ["exit-code"],
    ...overrides,
  };
}

function decision(requestValue: ExecutionAuthorizationRequest): SupervisorAuthorizationDecision {
  return {
    decision: "approved",
    requestIdentifier: requestValue.requestIdentifier,
    requestFingerprint: buildAuthorizationRequestFingerprint(requestValue),
    approvedWriteRoots: [".astarray/envs/video"],
    approvedNetworkEndpoints: [],
    approvedMaximumBytes: 10,
    approvedMaximumDurationSeconds: 30,
    reason: "ok",
    decidedAtIso: "2026-12-03T00:00:00.000Z",
    expiresAtIso: "2099-01-01T00:00:00.000Z",
  };
}

async function setup(
  requestValue: ExecutionAuthorizationRequest,
  decisionValue: SupervisorAuthorizationDecision,
): Promise<{ store: TieredAuthorizationStore; executor: TieredAuthorizationExecutor; state: string }> {
  const state = await mkdtemp(path.join(os.tmpdir(), "astarray-exec-auth-"));
  directories.push(state);
  const store = new TieredAuthorizationStore({ stateDirectory: state });
  await store.saveEnvelope(envelope({ maximumRisk: "high" }));
  await store.saveRequest(requestValue);
  await store.saveDecision(decisionValue);
  return {
    store,
    state,
    executor: new TieredAuthorizationExecutor({
      store,
      nowIso: () => "2026-12-03T00:00:00.000Z",
      runner: {
        run: async () => ({
          exitCode: 0,
          stdout: "ok",
          stderr: "",
          artifacts: ["out.mp4"],
          evidence: ["version"],
        }),
      },
    }),
  };
}

describe("分层授权执行器", () => {
  it("① 批准后在指纹内执行并保存回执", async () => {
    const requestValue = request();
    const { executor, store } = await setup(requestValue, decision(requestValue));
    const result = await executor.execute(requestValue.requestIdentifier);
    expect(result.issues).toEqual([]);
    expect(result.status).toBe("completed");
    expect(result.receipt?.artifacts).toEqual(["out.mp4"]);
    expect(await store.loadReceipt(requestValue.requestIdentifier)).not.toBeNull();
  });

  it("② 实际命令 hash 不一致 ⇒ 拒绝回执", async () => {
    const requestValue = request();
    const { store } = await setup(requestValue, decision(requestValue));
    const executor = new TieredAuthorizationExecutor({
      store,
      runner: {
        run: async () => ({
          exitCode: 0,
          stdout: "ok",
          stderr: "",
          artifacts: ["out.mp4"],
          executedCommandHash: "sha256:tampered",
        }),
      },
    });
    const result = await executor.execute(requestValue.requestIdentifier);
    expect(result.status).toBe("rejected");
    expect(result.issues.join("；")).toContain("实际命令与批准命令指纹不一致");
  });

  it("③ 非零退出码不伪装成功", async () => {
    const requestValue = request();
    const { store } = await setup(requestValue, decision(requestValue));
    const executor = new TieredAuthorizationExecutor({
      store,
      runner: {
        run: async () => ({ exitCode: 7, stdout: "", stderr: "boom", artifacts: [] }),
      },
    });
    const result = await executor.execute(requestValue.requestIdentifier);
    expect(result.status).toBe("failed");
    expect(result.receipt?.exitCode).toBe(7);
  });

  it("④ 高风险缺少用户确认 ⇒ 拒绝执行", async () => {
    const requestValue = request({ risk: "high" });
    const { executor } = await setup(requestValue, decision(requestValue));
    const result = await executor.execute(requestValue.requestIdentifier);
    expect(result.status).toBe("rejected");
    expect(result.issues.join("；")).toContain("需要用户明确确认");
  });
});
