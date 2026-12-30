/**
 * 环境安装/探测与分层授权执行子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 抽出 executeTieredAuthorization / probeInstalledEnvironment / executeApprovedEnvironmentInstallation
 * （行为/签名/错误码逐字保留）。host 只暴露 stateDirectory、窄 runtime（环境注册表 + 进程执行控制器）
 * 与错误构造，不 import application 层。
 */
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";

import type { ExecutionEnvironmentRegistry } from "../execution/execution-contract.js";
import type { ProcessExecutionController } from "../execution/process-execution-controller.js";
import type { CapabilityProbeRecord } from "../orchestration/agent-environment-contract.js";
import { CapabilityProbeStore } from "../orchestration/capability-probe-store.js";
import {
  executeApprovedInstallationPlan,
  type InstallExecutionRecord,
} from "../orchestration/environment-installation-executor.js";
import {
  EnvironmentProposalStore,
  type EnvironmentProposalRecord,
} from "../orchestration/environment-proposal-store.js";
import { materializeApprovedProposalEnvironment } from "../orchestration/approved-environment-materializer.js";
import { ProcessExecutionInstallRunner } from "../orchestration/process-execution-install-runner.js";
import { TieredAuthorizationExecutor, type TieredAuthorizationExecutionResult } from "../orchestration/tiered-authorization-executor.js";
import { TieredAuthorizationStore } from "../orchestration/tiered-authorization-store.js";
import { TieredSandboxCommandRunner } from "../orchestration/tiered-sandbox-command-runner.js";

export interface EnvironmentFacetHost {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  readonly stateDirectory: string | null;
  readonly runtime: {
    readonly executionEnvironmentRegistry: ExecutionEnvironmentRegistry;
    readonly processExecutionController: ProcessExecutionController;
  };
  createPublicError(errorCode: string, message: string): Error;
}

export class EnvironmentFacet {
  constructor(private readonly host: EnvironmentFacetHost) {}

async decideEnvironmentProposal(input: {
    readonly sessionId: string;
    readonly proposalIdentifier: string;
    readonly projectIdentifier: string;
    readonly decision: "approve" | "reject";
    readonly optionId?: string;
    readonly reason?: string;
    readonly projectRootPath?: string;
  }): Promise<EnvironmentProposalRecord> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const stateDirectory = this.host.stateDirectory;
    const store = new EnvironmentProposalStore({ stateDirectory });
    const nowIso = new Date().toISOString();
    if (input.decision === "reject") {
      return await store.reject({
        proposalIdentifier: input.proposalIdentifier,
        projectIdentifier: input.projectIdentifier,
        rejectedAtIso: nowIso,
        reason: input.reason !== undefined && input.reason.trim() !== "" ? input.reason.trim() : "用户拒绝",
      });
    }
    const safeProposalId = input.proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    const installRoot =
      input.projectRootPath !== undefined && input.projectRootPath.trim() !== ""
        ? path.join(input.projectRootPath, ".astarray", "envs", input.proposalIdentifier)
        : path.join(stateDirectory, "environments", safeProposalId);
    const record = await store.approve({
      proposalIdentifier: input.proposalIdentifier,
      projectIdentifier: input.projectIdentifier,
      approvedByUserAtIso: nowIso,
      installRoot,
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      planIdentifier: "install-plan-" + input.proposalIdentifier,
      ...(input.optionId !== undefined && input.optionId !== "" ? { optionId: input.optionId } : {}),
    });
    const registry = this.host.runtime.executionEnvironmentRegistry;
    const identifiersToMaterialize = new Set<string>([
      record.proposal.proposalIdentifier,
      record.proposal.capability,
    ]);
    for (const identifier of identifiersToMaterialize) {
      if (identifier.trim() === "") continue;
      await materializeApprovedProposalEnvironment({
        stateDirectory,
        registry,
        environmentIdentifier: identifier,
        ...(input.projectRootPath === undefined
          ? {}
          : { projectRootPathForInstallRoot: () => input.projectRootPath }),
      }).catch(() => false);
    }
    return record;
  }

async executeTieredAuthorization(input: {
    readonly sessionId: string;
    readonly requestIdentifier: string;
  }): Promise<TieredAuthorizationExecutionResult> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const store = new TieredAuthorizationStore({ stateDirectory: this.host.stateDirectory });
    const request = await store.loadRequest(input.requestIdentifier);
    if (request === null) {
      throw this.host.createPublicError("authorization-request-missing", "授权请求不存在");
    }
    const envelope = await store.loadEnvelope(request.authorizationIdentifier);
    if (envelope === null) {
      throw this.host.createPublicError("authorization-envelope-missing", "用户授权信封不存在");
    }
    const installRoot = path.resolve(envelope.projectRootPath, request.installRoot);
    await fs.mkdir(installRoot, { recursive: true });
    const environmentIdentifier =
      "tiered-" + input.requestIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    const executablePath =
      process.platform === "win32"
        ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe")
        : "/bin/sh";
    if (!this.host.runtime.executionEnvironmentRegistry.has(environmentIdentifier)) {
      this.host.runtime.executionEnvironmentRegistry.register({
        environmentIdentifier,
        toolchainVersion: "tiered-authorization",
        executableIdentifiers: { executor: executablePath },
        allowedInputProjectRelativePrefixes: ["."],
        allowedOutputProjectRelativePrefixes: ["."],
        allowedAbsoluteWorkingDirectories: [installRoot],
        resourcePolicy: {
          maximumCpuMilliseconds: 600_000,
          maximumMemoryBytes: 768 * 1024 * 1024,
          maximumProcessCount: 8,
          maximumDiskBytes: 1024 * 1024 * 1024,
        },
        isNetworkAllowed: false,
      });
    }
    const processRunner = new ProcessExecutionInstallRunner({
      controller: this.host.runtime.processExecutionController,
      ownership: {
        projectIdentifier: envelope.projectIdentifier,
        agentInstanceIdentifier: "tiered-authorization-executor",
        missionIdentifier: request.requestIdentifier,
        taskIdentifier: request.requestIdentifier,
        attemptNumber: 1,
        authorizationRevision: 1,
      },
      environmentIdentifier,
      executableIdentifier: "executor",
    });
    const sandboxRunner = new TieredSandboxCommandRunner({
      workingDirectory: installRoot,
      port: {
        execute: async (commandInput) => {
          const result = await processRunner.run({
            command: commandInput.command,
            workingDirectory: commandInput.workingDirectory,
            timeoutMilliseconds: commandInput.timeoutMilliseconds,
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
    return await new TieredAuthorizationExecutor({
      store,
      runner: sandboxRunner,
    }).execute(input.requestIdentifier);
  }

async probeInstalledEnvironment(input: {
    readonly sessionId: string;
    readonly projectIdentifier: string;
    readonly projectRootPath: string;
    readonly proposalIdentifier: string;
    readonly capability: string;
    readonly agentDeclaredPackage: string;
    readonly probeCommand: string;
  }): Promise<CapabilityProbeRecord> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const store = new EnvironmentProposalStore({ stateDirectory: this.host.stateDirectory });
    const record = await store.get(input.proposalIdentifier, input.projectIdentifier);
    if (record === null || record.installationPlan === null) {
      throw this.host.createPublicError("environment-plan-missing", "安装计划不存在");
    }
    const plannedProbeRoot = path.resolve(
      input.projectRootPath,
      record.installationPlan.installRoot,
    );
    const environmentIdentifier =
      "probe-" + input.proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    const executablePath =
      process.platform === "win32"
        ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe")
        : "/bin/sh";
    if (!this.host.runtime.executionEnvironmentRegistry.has(environmentIdentifier)) {
      this.host.runtime.executionEnvironmentRegistry.register({
        environmentIdentifier,
        toolchainVersion: "agent-probe",
        executableIdentifiers: { probe: executablePath },
        allowedInputProjectRelativePrefixes: ["."],
        allowedOutputProjectRelativePrefixes: ["."],
        allowedAbsoluteWorkingDirectories: [plannedProbeRoot],
        resourcePolicy: {
          maximumCpuMilliseconds: 120_000,
          maximumMemoryBytes: 256 * 1024 * 1024,
          maximumProcessCount: 4,
          maximumDiskBytes: 64 * 1024 * 1024,
        },
        isNetworkAllowed: false,
      });
    }
    const runner = new ProcessExecutionInstallRunner({
      controller: this.host.runtime.processExecutionController,
      ownership: {
        projectIdentifier: input.projectIdentifier,
        agentInstanceIdentifier: "environment-prober",
        missionIdentifier: null,
        taskIdentifier: null,
        attemptNumber: 1,
        authorizationRevision: 1,
      },
      environmentIdentifier,
      executableIdentifier: "probe",
    });
    const result = await runner.run({
      command: input.probeCommand,
      workingDirectory: record.installationPlan.installRoot,
      timeoutMilliseconds: 120_000,
    });
    return await new CapabilityProbeStore({ stateDirectory: this.host.stateDirectory }).record({
      proposalIdentifier: input.proposalIdentifier,
      capability: input.capability,
      agentDeclaredPackage: input.agentDeclaredPackage,
      probeCommand: input.probeCommand,
      probeExitCode: result.exitCode,
      probeOutputSummary: (result.stdout + "\n" + result.stderr).trim(),
      installedAtIso: new Date().toISOString(),
    });
  }

async executeApprovedEnvironmentInstallation(input: {
    readonly sessionId: string;
    readonly projectIdentifier: string;
    readonly projectRootPath: string;
    readonly proposalIdentifier: string;
  }): Promise<InstallExecutionRecord> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const store = new EnvironmentProposalStore({ stateDirectory: this.host.stateDirectory });
    const record = await store.get(input.proposalIdentifier, input.projectIdentifier);
    if (record === null || record.installationPlan === null) {
      throw this.host.createPublicError("environment-proposal-missing", "环境提案或安装计划不存在");
    }
    const plannedInstallRoot = path.resolve(
      input.projectRootPath,
      record.installationPlan.installRoot,
    );
    const environmentIdentifier =
      "install-" + input.proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    const executablePath =
      process.platform === "win32"
        ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe")
        : "/bin/sh";
    if (!this.host.runtime.executionEnvironmentRegistry.has(environmentIdentifier)) {
      this.host.runtime.executionEnvironmentRegistry.register({
        environmentIdentifier,
        toolchainVersion: "agent-install-plan",
        executableIdentifiers: { installer: executablePath },
        allowedInputProjectRelativePrefixes: ["."],
        allowedOutputProjectRelativePrefixes: ["."],
        allowedAbsoluteWorkingDirectories: [plannedInstallRoot],
        resourcePolicy: {
          maximumCpuMilliseconds: 600_000,
          maximumMemoryBytes: 512 * 1024 * 1024,
          maximumProcessCount: 8,
          maximumDiskBytes: 512 * 1024 * 1024,
        },
        isNetworkAllowed: false,
      });
    }
    const runner = new ProcessExecutionInstallRunner({
      controller: this.host.runtime.processExecutionController,
      ownership: {
        projectIdentifier: input.projectIdentifier,
        agentInstanceIdentifier: "environment-installer",
        missionIdentifier: null,
        taskIdentifier: null,
        attemptNumber: 1,
        authorizationRevision: 1,
      },
      environmentIdentifier,
      executableIdentifier: "installer",
    });
    return await executeApprovedInstallationPlan({
      record,
      projectRootPath: input.projectRootPath,
      runner,
      stateDirectory: this.host.stateDirectory,
      prepareInstallRoot: async (installRoot) => {
        if (process.platform !== "win32") return;
        await new Promise<void>((resolve) => {
          execFile(
            "icacls",
            [installRoot, "/setintegritylevel", "(OI)(CI)Low"],
            { windowsHide: true },
            () => resolve(),
          );
        });
      },
    });
  }
}

