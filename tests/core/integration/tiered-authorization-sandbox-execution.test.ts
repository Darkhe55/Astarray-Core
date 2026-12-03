import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  ExecutionEnvironmentRegistry,
  type ProcessExecutionOwnership,
} from "../../../packages/core/src/execution/execution-contract.js";
import {
  InMemoryProcessExecutionStore,
  ProcessExecutionController,
} from "../../../packages/core/src/execution/process-execution-controller.js";
import { createPlatformSandboxExecutionBackend } from "../../../packages/core/src/execution/platform-sandbox-backend.js";
import { EnvironmentProposalStore } from "../../../packages/core/src/orchestration/environment-proposal-store.js";
import { InstalledEnvironmentCommandRunner } from "../../../packages/core/src/orchestration/installed-environment-command-runner.js";
import { ProcessExecutionInstallRunner } from "../../../packages/core/src/orchestration/process-execution-install-runner.js";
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

describe.skipIf(process.platform !== "win32")("分层授权 × 真实沙箱", () => {
  it("① 用户确认/监管批准后真实执行命令并写回执", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-tiered-real-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const installRoot = path.join(projectRoot, ".astarray", "envs", "a");
    await mkdir(installRoot, { recursive: true });
    const state = path.join(base, "state");

    const envStore = new EnvironmentProposalStore({ stateDirectory: state });
    await envStore.propose({
      projectIdentifier: "p1",
      proposal: {
        proposalIdentifier: "proposal-1",
        capability: "coding.command",
        isAppRecommendation: false,
        disclaimer: "Agent 提议，软件未验证版本适用性。",
        createdAtIso: "2026-12-03T00:00:00.000Z",
        recommendedOptionId: "a",
        options: [
          {
            optionId: "a",
            summary: "Agent 选择",
            whyNow: "测试",
            packageManager: "agent",
            commands: ["echo install"],
            requestedVersion: "agent",
            sourceUrls: ["https://example.com"],
            license: "unknown",
            downloadBytes: 0,
            risks: [],
            rollback: "remove",
          },
        ],
      },
    });
    await envStore.approve({
      proposalIdentifier: "proposal-1",
      projectIdentifier: "p1",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot: ".astarray/envs/a",
      networkEndpoints: [],
      permissions: [],
      expiresAtIso: "2099-01-01T00:00:00.000Z",
      planIdentifier: "plan-1",
    });

    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "tiered-env",
      toolchainVersion: "agent",
      executableIdentifiers: { installer: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      allowedAbsoluteWorkingDirectories: [installRoot],
      resourcePolicy: { maximumCpuMilliseconds: 10_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({
      environmentRegistry: registry,
      store: new InMemoryProcessExecutionStore(),
      sandboxBackend: backend,
    });
    const ownership: ProcessExecutionOwnership = {
      projectIdentifier: "p1",
      agentInstanceIdentifier: "worker-l3",
      missionIdentifier: "m",
      taskIdentifier: "t",
      attemptNumber: 1,
      authorizationRevision: 1,
    };
    const installedRunner = new InstalledEnvironmentCommandRunner({
      store: envStore,
      stateDirectory: state,
      runner: new ProcessExecutionInstallRunner({
        controller,
        ownership,
        environmentIdentifier: "tiered-env",
        executableIdentifier: "installer",
      }),
    });

    const store = new TieredAuthorizationStore({ stateDirectory: state });
    const envelope: UserAuthorizationEnvelope = {
      authorizationIdentifier: "auth-1",
      projectIdentifier: "p1",
      taskIdentifier: "t",
      projectRootPath: projectRoot,
      intentSummary: "执行命令",
      allowedCapabilities: ["coding.command"],
      allowedWriteRoots: ["."],
      allowedNetworkEndpoints: [],
      maximumInstallBytes: 1024,
      maximumDurationSeconds: 60,
      maximumRisk: "low",
      isIrreversibleAllowed: false,
      isAdministratorAllowed: false,
      expiresAtIso: "2099-01-01T00:00:00.000Z",
    };
    const request: ExecutionAuthorizationRequest = {
      requestIdentifier: "exec-real",
      authorizationIdentifier: "auth-1",
      requestingAgentInstanceIdentifier: "worker-l3",
      capability: "coding.command",
      intentSummary: "执行命令",
      commands: ["echo tiered-ok"],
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
      requestIdentifier: "exec-real",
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

    const sandboxRunner = new TieredSandboxCommandRunner({
      workingDirectory: installRoot,
      port: {
        execute: async (input) => {
          const result = await installedRunner.run({
            proposalIdentifier: "proposal-1",
            projectIdentifier: "p1",
            projectRootPath: projectRoot,
            command: input.command,
          });
          return {
            exitCode: result.exitCode,
            stdout: result.stdout,
            stderr: result.stderr,
            evidence: ["exit-code"],
          };
        },
      },
    });
    const executor = new TieredAuthorizationExecutor({ store, runner: sandboxRunner });
    const result = await executor.execute("exec-real");
    expect(result.status).toBe("completed");
    expect(result.stdout).toContain("tiered-ok");
  });
});
