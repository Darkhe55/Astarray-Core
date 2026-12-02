/**
 * 2026-12-03（C6）：安装后命令编排。
 *
 * 只允许已批准环境内的命令；命令由 Agent 提供，软件不识别包、不评价版本。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import type { EnvironmentInstallRunner } from "./environment-installation-executor.js";
import type { EnvironmentProposalStore } from "./environment-proposal-store.js";
import { writeAtomicJson } from "../infra/atomic-json.js";

export interface InstalledCommandResult {
  readonly proposalIdentifier: string;
  readonly command: string;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly executedAtIso: string;
  readonly installRoot: string;
}

export class InstalledEnvironmentCommandRunner {
  private readonly store: EnvironmentProposalStore;
  private readonly runner: EnvironmentInstallRunner;
  private readonly stateDirectory: string;
  private readonly nowIso: () => string;

  constructor(input: {
    readonly store: EnvironmentProposalStore;
    readonly runner: EnvironmentInstallRunner;
    readonly stateDirectory: string;
    readonly nowIso?: () => string;
  }) {
    this.store = input.store;
    this.runner = input.runner;
    this.stateDirectory = input.stateDirectory;
    this.nowIso = input.nowIso ?? (() => new Date().toISOString());
  }

  async run(input: {
    readonly proposalIdentifier: string;
    readonly projectIdentifier: string;
    readonly projectRootPath: string;
    readonly command: string;
    readonly timeoutMilliseconds?: number;
  }): Promise<InstalledCommandResult> {
    if (input.command.trim() === "") {
      throw new Error("命令不能为空。");
    }
    const record = await this.store.get(input.proposalIdentifier, input.projectIdentifier);
    if (record === null || record.status !== "approved" || record.installationPlan === null) {
      throw new Error("拒绝执行：环境未获批准或安装计划不存在。");
    }
    const installRoot = path.resolve(input.projectRootPath, record.installationPlan.installRoot);
    const stats = await fs.stat(installRoot).catch(() => null);
    if (stats === null || !stats.isDirectory()) {
      throw new Error("拒绝执行：安装目录不存在。");
    }
    const result = await this.runner.run({
      command: input.command,
      workingDirectory: installRoot,
      timeoutMilliseconds: input.timeoutMilliseconds ?? 300_000,
    });
    const executedAtIso = this.nowIso();
    const recordResult: InstalledCommandResult = {
      proposalIdentifier: input.proposalIdentifier,
      command: input.command,
      exitCode: result.exitCode,
      stdout: result.stdout.slice(0, 20_000),
      stderr: result.stderr.slice(0, 20_000),
      executedAtIso,
      installRoot,
    };
    await writeAtomicJson(
      path.join(
        this.stateDirectory,
        "environments",
        "commands",
        input.proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_") +
          "-" +
          executedAtIso.replace(/[^A-Za-z0-9._-]/g, "_") +
          ".json",
      ),
      recordResult,
    );
    return recordResult;
  }
}
