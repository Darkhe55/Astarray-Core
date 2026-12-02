/**
 * 2026-12-03（C4）：通用安装执行器。
 *
 * 只执行**已批准**的 InstallationPlan；不推荐包/版本，不判断版本适用性。
 * 命令由 Agent 生成，软件只负责边界、顺序、超时、审计与失败停止。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import type { EnvironmentProposalRecord } from "./environment-proposal-store.js";
import { writeAtomicJson } from "../infra/atomic-json.js";

export interface InstallCommandExecution {
  readonly command: string;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMilliseconds: number;
}

export interface InstallExecutionRecord {
  readonly planIdentifier: string;
  readonly proposalIdentifier: string;
  readonly status: "succeeded" | "failed";
  readonly startedAtIso: string;
  readonly finishedAtIso: string;
  readonly installRoot: string;
  readonly commands: ReadonlyArray<InstallCommandExecution>;
  readonly failureReason: string | null;
}

export interface EnvironmentInstallRunner {
  run(input: {
    readonly command: string;
    readonly workingDirectory: string;
    readonly timeoutMilliseconds: number;
  }): Promise<{ exitCode: number; stdout: string; stderr: string }>;
}

function isInsideRoot(rootRealPath: string, candidatePath: string): boolean {
  const relative = path.relative(rootRealPath, candidatePath);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

export async function executeApprovedInstallationPlan(input: {
  readonly record: EnvironmentProposalRecord;
  readonly projectRootPath: string;
  readonly runner: EnvironmentInstallRunner;
  readonly stateDirectory: string;
  readonly nowIso?: string;
  readonly commandTimeoutMilliseconds?: number;
  readonly maximumCommands?: number;
  readonly prepareInstallRoot?: (installRoot: string) => Promise<void>;
}): Promise<InstallExecutionRecord> {
  if (input.record.status !== "approved" || input.record.installationPlan === null) {
    throw new Error("拒绝执行：安装计划未获用户批准。");
  }
  const plan = input.record.installationPlan;
  const nowIso = input.nowIso ?? new Date().toISOString();
  if (Date.parse(plan.expiresAtIso) <= Date.parse(nowIso)) {
    throw new Error("拒绝执行：安装计划已过期。");
  }
  const maximumCommands = input.maximumCommands ?? 20;
  if (plan.commands.length === 0) {
    throw new Error("拒绝执行：安装计划没有命令。");
  }
  if (plan.commands.length > maximumCommands) {
    throw new Error("拒绝执行：安装命令数量超过上限 " + String(maximumCommands));
  }

  const projectRootRealPath = await fs.realpath(input.projectRootPath).catch(() => null);
  if (projectRootRealPath === null) throw new Error("项目根目录不存在。");
  const requestedInstallRoot = path.resolve(input.projectRootPath, plan.installRoot);
  const installRoot = path.resolve(requestedInstallRoot);
  if (!isInsideRoot(projectRootRealPath, installRoot)) {
    throw new Error("拒绝执行：安装目录越出项目根。");
  }
  await fs.mkdir(installRoot, { recursive: true });
  await input.prepareInstallRoot?.(installRoot);

  const startedAtIso = nowIso;
  const executions: InstallCommandExecution[] = [];
  let failureReason: string | null = null;
  for (const command of plan.commands) {
    const commandStartedAt = Date.now();
    try {
      const result = await input.runner.run({
        command,
        workingDirectory: installRoot,
        timeoutMilliseconds: input.commandTimeoutMilliseconds ?? 300_000,
      });
      executions.push({
        command,
        exitCode: result.exitCode,
        stdout: result.stdout.slice(0, 20_000),
        stderr: result.stderr.slice(0, 20_000),
        durationMilliseconds: Date.now() - commandStartedAt,
      });
      if (result.exitCode !== 0) {
        failureReason = "安装命令退出码 " + String(result.exitCode) + "：" + command;
        break;
      }
    } catch (error) {
      failureReason = "安装命令执行失败：" + (error instanceof Error ? error.message : String(error));
      break;
    }
  }

  const record: InstallExecutionRecord = {
    planIdentifier: plan.planIdentifier,
    proposalIdentifier: plan.proposalIdentifier,
    status: failureReason === null ? "succeeded" : "failed",
    startedAtIso,
    finishedAtIso: new Date().toISOString(),
    installRoot,
    commands: executions,
    failureReason,
  };
  await writeAtomicJson(
    path.join(
      input.stateDirectory,
      "environments",
      "installations",
      plan.planIdentifier.replace(/[^A-Za-z0-9._-]/g, "_") + ".json",
    ),
    record,
  );
  return record;
}
