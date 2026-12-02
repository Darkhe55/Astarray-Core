import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

const directories: string[] = [];
const edgeShortPath = "C:\\PROGRA~2\\MICROS~1\\Edge\\APPLIC~1\\msedge.exe";

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe.skipIf(process.platform !== "win32")("C8 浏览器领域真实验收", () => {
  it("① headless 打开本地页面并导出 DOM", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "Low", "astarray-browser-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const state = path.join(base, "state");
    const installRelative = path.join(".astarray", "envs", "proposal-browser");
    const installAbsolute = path.join(projectRoot, installRelative);
    await mkdir(installAbsolute, { recursive: true });
    await writeFile(
      path.join(installAbsolute, "page.html"),
      "<html><body><h1>browser-ok</h1></body></html>",
      "utf8",
    );
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    await store.propose({
      projectIdentifier: "p",
      proposal: {
        proposalIdentifier: "proposal-browser",
        capability: "browser.automation",
        isAppRecommendation: false,
        disclaimer: "Agent 提议，软件未验证版本适用性。",
        createdAtIso: "2026-12-03T00:00:00.000Z",
        recommendedOptionId: "option-a",
        options: [
          {
            optionId: "option-a",
            summary: "Agent 选择的本机浏览器",
            whyNow: "本机已有浏览器，Agent 只做可用性探测",
            packageManager: "agent-selected",
            commands: ["agent-selected activate command"],
            requestedVersion: "agent-selected",
            sourceUrls: ["https://example.com/browser"],
            license: "agent-selected",
            downloadBytes: 0,
            risks: [],
            rollback: "remove profile",
          },
        ],
      },
    });
    await store.approve({
      proposalIdentifier: "proposal-browser",
      projectIdentifier: "p",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot: installRelative,
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: "2099-01-01T00:00:00.000Z",
      planIdentifier: "plan-browser",
    });
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "installed-browser",
      toolchainVersion: "agent-selected",
      executableIdentifiers: { installer: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      allowedAbsoluteWorkingDirectories: [installAbsolute],
      resourcePolicy: { maximumCpuMilliseconds: 60_000, maximumMemoryBytes: 1024 * 1024 * 1024, maximumProcessCount: 16, maximumDiskBytes: 256 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
    const ownership: ProcessExecutionOwnership = { projectIdentifier: "p", agentInstanceIdentifier: "agent-browser", missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
    const runner = new InstalledEnvironmentCommandRunner({
      store,
      stateDirectory: state,
      runner: new ProcessExecutionInstallRunner({ controller, ownership, environmentIdentifier: "installed-browser", executableIdentifier: "installer" }),
    });
    const pageUrl = "file:///" + path.join(installAbsolute, "page.html").replaceAll("\\", "/");
    const result = await runner.run({
      proposalIdentifier: "proposal-browser",
      projectIdentifier: "p",
      projectRootPath: projectRoot,
      command:
        edgeShortPath +
        " --headless=new --disable-gpu --no-sandbox --user-data-dir=" +
        path.join(installAbsolute, "profile") +
        " --dump-dom " +
        pageUrl,
    });
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout).toContain("browser-ok");
  });
});
