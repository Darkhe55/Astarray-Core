import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { TieredAuthorizationExecutor } from "../../../packages/core/src/orchestration/tiered-authorization-executor.js";
import { TieredAuthorizationStore } from "../../../packages/core/src/orchestration/tiered-authorization-store.js";
import { TieredSandboxCommandRunner } from "../../../packages/core/src/orchestration/tiered-sandbox-command-runner.js";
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

describe("沙箱命令适配", () => {
  it("① 授权执行器通过沙箱端口执行并保留工作目录", async () => {
    const state = await mkdtemp(path.join(os.tmpdir(), "astarray-tiered-sandbox-"));
    directories.push(state);
    const root = path.join(state, "project");
    const store = new TieredAuthorizationStore({ stateDirectory: state });
    const envelope: UserAuthorizationEnvelope = {
      authorizationIdentifier: "auth-sb",
      projectIdentifier: "p1",
      taskIdentifier: "t1",
      projectRootPath: root,
      intentSummary: "执行",
      allowedCapabilities: ["video.transcode"],
      allowedWriteRoots: ["."],
      allowedNetworkEndpoints: [],
      maximumInstallBytes: 100,
      maximumDurationSeconds: 60,
      maximumRisk: "low",
      isIrreversibleAllowed: false,
      isAdministratorAllowed: false,
      expiresAtIso: "2099-01-01T00:00:00.000Z",
    };
    const request: ExecutionAuthorizationRequest = {
      requestIdentifier: "exec-sb",
      authorizationIdentifier: "auth-sb",
      requestingAgentInstanceIdentifier: "worker",
      capability: "video.transcode",
      intentSummary: "执行",
      commands: ["echo sandbox"],
      sources: ["https://example.com"],
      installRoot: ".astarray/envs/a",
      networkEndpoints: [],
      estimatedBytes: 10,
      estimatedDurationSeconds: 10,
      risk: "low",
      isReversible: true,
      requiresAdministrator: false,
      rollback: "remove",
      evidenceRequirements: ["exit-code"],
    };
    const decision: SupervisorAuthorizationDecision = {
      decision: "approved",
      requestIdentifier: "exec-sb",
      requestFingerprint: buildAuthorizationRequestFingerprint(request),
      approvedWriteRoots: [".astarray/envs/a"],
      approvedNetworkEndpoints: [],
      approvedMaximumBytes: 10,
      approvedMaximumDurationSeconds: 10,
      reason: "ok",
      decidedAtIso: "2026-12-03T00:00:00.000Z",
      expiresAtIso: "2099-01-01T00:00:00.000Z",
    };
    await store.saveEnvelope(envelope);
    await store.saveRequest(request);
    await store.saveDecision(decision);
    let observedWorkingDirectory = "";
    const port = new TieredSandboxCommandRunner({
      workingDirectory: path.join(root, ".astarray/envs/a"),
      port: {
        execute: async (input) => {
          observedWorkingDirectory = input.workingDirectory;
          return { exitCode: 0, stdout: "sandbox-ok", stderr: "", artifacts: ["out.mp4"] };
        },
      },
    });
    const executor = new TieredAuthorizationExecutor({ store, runner: port });
    const result = await executor.execute("exec-sb");
    expect(result.status).toBe("completed");
    expect(result.stdout).toContain("sandbox-ok");
    expect(observedWorkingDirectory).toBe(path.join(root, ".astarray/envs/a"));
  });
});
