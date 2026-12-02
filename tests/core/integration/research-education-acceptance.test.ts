import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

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

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function prepareDomain(domain: string): Promise<{
  runner: InstalledEnvironmentCommandRunner;
  projectRoot: string;
  installAbsolute: string;
  pythonPath: string;
}> {
  const base = await mkdtemp(path.join(os.tmpdir(), "Low", "astarray-" + domain + "-"));
  directories.push(base);
  const projectRoot = path.join(base, "project");
  const state = path.join(base, "state");
  const installRelative = path.join(".astarray", "envs", "proposal-" + domain);
  const installAbsolute = path.join(projectRoot, installRelative);
  await mkdir(installAbsolute, { recursive: true });
  const store = new EnvironmentProposalStore({ stateDirectory: state });
  await store.propose({
    projectIdentifier: "p",
    proposal: {
      proposalIdentifier: "proposal-" + domain,
      capability: domain + ".workflow",
      isAppRecommendation: false,
      disclaimer: "Agent 提议，软件未验证版本适用性。",
      createdAtIso: "2026-12-03T00:00:00.000Z",
      recommendedOptionId: "option-a",
      options: [
        {
          optionId: "option-a",
          summary: "Agent 为 " + domain + " 选择的方案",
          whyNow: "本机 Python 可用，Agent 只做当前能力探测",
          packageManager: "agent-selected",
          commands: ["agent-selected command"],
          requestedVersion: "agent-selected",
          sourceUrls: ["https://example.com/" + domain],
          license: "agent-selected",
          downloadBytes: 0,
          risks: [],
          rollback: "remove generated files",
        },
      ],
    },
  });
  await store.approve({
    proposalIdentifier: "proposal-" + domain,
    projectIdentifier: "p",
    approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
    installRoot: installRelative,
    networkEndpoints: [],
    permissions: ["environment.install"],
    expiresAtIso: "2099-01-01T00:00:00.000Z",
    planIdentifier: "plan-" + domain,
  });
  const backend = createPlatformSandboxExecutionBackend({
    applicationRootPath: process.cwd(),
    isWeakIsolationAllowed: true,
    isWeakIsolationForced: true,
  });
  const registry = new ExecutionEnvironmentRegistry();
  registry.register({
    environmentIdentifier: "installed-" + domain,
    toolchainVersion: "agent-selected",
    executableIdentifiers: { installer: "C:\\Windows\\System32\\cmd.exe" },
    allowedInputProjectRelativePrefixes: ["."],
    allowedOutputProjectRelativePrefixes: ["."],
    allowedAbsoluteWorkingDirectories: [installAbsolute],
    resourcePolicy: { maximumCpuMilliseconds: 30_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
    isNetworkAllowed: false,
  });
  const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
  const ownership: ProcessExecutionOwnership = { projectIdentifier: "p", agentInstanceIdentifier: "agent-" + domain, missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
  return {
    runner: new InstalledEnvironmentCommandRunner({
      store,
      stateDirectory: state,
      runner: new ProcessExecutionInstallRunner({ controller, ownership, environmentIdentifier: "installed-" + domain, executableIdentifier: "installer" }),
    }),
    projectRoot,
    installAbsolute,
    pythonPath:
      execFileSync("where.exe", ["python"], { encoding: "utf8" })
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .find((line) => line !== "") ?? "python",
  };
}

describe.skipIf(process.platform !== "win32")("C8 科研/教育领域真实验收", () => {
  it("① 科研：真实数值计算并写结果", async () => {
    const context = await prepareDomain("research");
    await writeFile(
      path.join(context.installAbsolute, "research.py"),
      "values = [1, 2, 3, 4]\nprint(sum(values) / len(values))\nopen('result.txt', 'w').write(str(sum(values) / len(values)))\n",
      "utf8",
    );
    const result = await context.runner.run({
      proposalIdentifier: "proposal-research",
      projectIdentifier: "p",
      projectRootPath: context.projectRoot,
      command: context.pythonPath + " research.py",
    });
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toContain("2.5");
    expect(await readFile(path.join(context.installAbsolute, "result.txt"), "utf8")).toBe("2.5");
  });

  it("② 教育：生成讲义与题目材料", async () => {
    const context = await prepareDomain("education");
    await writeFile(
      path.join(context.installAbsolute, "lesson.py"),
      "open('lesson.md', 'w', encoding='utf-8').write('# 分数加法\\n\\n题目：1/2 + 1/3 = ?\\n答案：5/6\\n')\nprint('lesson-created')\n",
      "utf8",
    );
    const result = await context.runner.run({
      proposalIdentifier: "proposal-education",
      projectIdentifier: "p",
      projectRootPath: context.projectRoot,
      command: context.pythonPath + " lesson.py",
    });
    expect(result.exitCode, result.stderr).toBe(0);
    const lesson = await readFile(path.join(context.installAbsolute, "lesson.md"), "utf8");
    expect(lesson).toContain("分数加法");
    expect(lesson).toContain("答案：5/6");
  });
});
