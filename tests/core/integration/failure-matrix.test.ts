/**
 * B7（2026-12-03）：失败模式矩阵。
 * 只验证已实现的 fail-closed 语义，不引入新的绕行路径。
 */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  ExecutionEnvironmentRegistry,
  type ProcessExecutionOwnership,
} from "../../../packages/core/src/execution/execution-contract.js";
import { ProcessExecutionController } from "../../../packages/core/src/execution/process-execution-controller.js";
import { InMemoryProcessExecutionStore } from "../../../packages/core/src/execution/process-execution-controller.js";
import { executeApprovedInstallationPlan } from "../../../packages/core/src/orchestration/environment-installation-executor.js";
import type { EnvironmentProposalRecord } from "../../../packages/core/src/orchestration/environment-proposal-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function ownership(): ProcessExecutionOwnership {
  return {
    projectIdentifier: "p",
    agentInstanceIdentifier: "a",
    missionIdentifier: "m",
    taskIdentifier: "t",
    attemptNumber: 1,
    authorizationRevision: 1,
  };
}

function approvedRecord(expiresAtIso: string): EnvironmentProposalRecord {
  return {
    projectIdentifier: "p",
    status: "approved",
    decidedAtIso: "2026-12-03T00:00:00.000Z",
    rejectionReason: null,
    proposal: {
      proposalIdentifier: "proposal-1",
      capability: "x",
      isAppRecommendation: false,
      disclaimer: "d",
      createdAtIso: "2026-12-03T00:00:00.000Z",
      recommendedOptionId: null,
      options: [],
    },
    installationPlan: {
      planIdentifier: "plan-1",
      proposalIdentifier: "proposal-1",
      approvedByUserAtIso: "2026-12-03T00:00:00.000Z",
      installRoot: ".astarray/envs/a",
      commands: ["echo x"],
      networkEndpoints: [],
      permissions: [],
      expiresAtIso,
    },
  };
}

describe("B7 失败矩阵", () => {
  it("① 没有沙箱后端 ⇒ 拒绝执行，不降级宿主", async () => {
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "env",
      toolchainVersion: "t",
      executableIdentifiers: { cmd: "cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      resourcePolicy: { maximumCpuMilliseconds: 1000, maximumMemoryBytes: 1024, maximumProcessCount: 1, maximumDiskBytes: 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({
      environmentRegistry: registry,
      store: new InMemoryProcessExecutionStore(),
      sandboxBackend: null,
    });
    await expect(
      controller.start({
        ownership: ownership(),
        request: { environmentIdentifier: "env", executableIdentifier: "cmd", arguments: [], workingDirectory: ".", timeoutMilliseconds: 1000 },
      }),
    ).rejects.toMatchObject({ errorCode: "execution-backend-unsupported" });
  });

  it("② 过期安装计划 ⇒ 拒绝；任意安装目录越界 ⇒ 拒绝", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-failure-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    await mkdir(projectRoot, { recursive: true });
    await expect(
      executeApprovedInstallationPlan({
        record: approvedRecord("2000-01-01T00:00:00.000Z"),
        projectRootPath: base,
        stateDirectory: path.join(base, "state"),
        runner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) },
      }),
    ).rejects.toThrow(/过期/);
    const outside = approvedRecord("2099-01-01T00:00:00.000Z");
    outside.installationPlan!.installRoot as string;
    await expect(
      executeApprovedInstallationPlan({
        record: { ...outside, installationPlan: { ...outside.installationPlan!, installRoot: "..\\outside" } },
        projectRootPath: projectRoot,
        stateDirectory: path.join(base, "state"),
        runner: { run: async () => ({ exitCode: 0, stdout: "", stderr: "" }) },
      }),
    ).rejects.toThrow(/越出项目根/);
  });
});
