import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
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

const makeDocxScript = [
  "import zipfile",
  "z = zipfile.ZipFile('out.docx', 'w')",
  "z.writestr('[Content_Types].xml', '<?xml version=\"1.0\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>')",
  "z.writestr('_rels/.rels', '<?xml version=\"1.0\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>')",
  "z.writestr('word/document.xml', '<?xml version=\"1.0\"?><w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:p><w:r><w:t>Hello Office</w:t></w:r></w:p></w:body></w:document>')",
  "z.close()",
  "print('docx-created')",
].join("\n");

describe.skipIf(process.platform !== "win32")("C8 Office 领域真实验收", () => {
  it("① 生成真实可解压 docx 并读回正文", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "Low", "astarray-office-"));
    directories.push(base);
    const projectRoot = path.join(base, "project");
    const state = path.join(base, "state");
    const installRelative = path.join(".astarray", "envs", "proposal-office");
    const installAbsolute = path.join(projectRoot, installRelative);
    await mkdir(installAbsolute, { recursive: true });
    await writeFile(path.join(installAbsolute, "make_docx.py"), makeDocxScript, "utf8");
    await writeFile(
      path.join(installAbsolute, "read_docx.py"),
      "import zipfile\nprint(zipfile.ZipFile('out.docx').read('word/document.xml').decode('utf-8'))\n",
      "utf8",
    );
    const pythonPath = execFileSync("where.exe", ["python"], { encoding: "utf8" })
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line !== "") ?? "python";
    const store = new EnvironmentProposalStore({ stateDirectory: state });
    await store.propose({
      projectIdentifier: "p",
      proposal: {
        proposalIdentifier: "proposal-office",
        capability: "office.document",
        isAppRecommendation: false,
        disclaimer: "Agent 提议，软件未验证版本适用性。",
        createdAtIso: "2026-12-03T00:00:00.000Z",
        recommendedOptionId: "option-a",
        options: [
          {
            optionId: "option-a",
            summary: "Agent 选择的文档脚本",
            whyNow: "本机 Python 可用，Agent 只探测当前能力",
            packageManager: "agent-selected",
            commands: ["agent-selected activate command"],
            requestedVersion: "agent-selected",
            sourceUrls: ["https://example.com/office-tool"],
            license: "agent-selected",
            downloadBytes: 0,
            risks: [],
            rollback: "remove generated docx",
          },
        ],
      },
    });
    await store.approve({
      proposalIdentifier: "proposal-office",
      projectIdentifier: "p",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot: installRelative,
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: "2099-01-01T00:00:00.000Z",
      planIdentifier: "plan-office",
    });
    const backend = createPlatformSandboxExecutionBackend({
      applicationRootPath: process.cwd(),
      isWeakIsolationAllowed: true,
      isWeakIsolationForced: true,
    });
    const registry = new ExecutionEnvironmentRegistry();
    registry.register({
      environmentIdentifier: "installed-office",
      toolchainVersion: "agent-selected",
      executableIdentifiers: { installer: "C:\\Windows\\System32\\cmd.exe" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      allowedAbsoluteWorkingDirectories: [installAbsolute],
      resourcePolicy: { maximumCpuMilliseconds: 30_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
      isNetworkAllowed: false,
    });
    const controller = new ProcessExecutionController({ environmentRegistry: registry, store: new InMemoryProcessExecutionStore(), sandboxBackend: backend });
    const ownership: ProcessExecutionOwnership = { projectIdentifier: "p", agentInstanceIdentifier: "agent-office", missionIdentifier: "m", taskIdentifier: "t", attemptNumber: 1, authorizationRevision: 1 };
    const runner = new InstalledEnvironmentCommandRunner({
      store,
      stateDirectory: state,
      runner: new ProcessExecutionInstallRunner({ controller, ownership, environmentIdentifier: "installed-office", executableIdentifier: "installer" }),
    });
    const created = await runner.run({
      proposalIdentifier: "proposal-office",
      projectIdentifier: "p",
      projectRootPath: projectRoot,
      command: `${pythonPath} make_docx.py`,
    });
    expect(created.exitCode, created.stderr).toBe(0);
    expect(created.stdout).toContain("docx-created");
    const docxPath = path.join(installAbsolute, "out.docx");
    const info = await stat(docxPath);
    expect(info.size).toBeGreaterThan(0);
    expect((await readFile(docxPath)).subarray(0, 2).toString("latin1")).toBe("PK");
    const readBack = await runner.run({
      proposalIdentifier: "proposal-office",
      projectIdentifier: "p",
      projectRootPath: projectRoot,
      command: `${pythonPath} read_docx.py`,
    });
    expect(readBack.exitCode, readBack.stderr).toBe(0);
    expect(readBack.stdout).toContain("Hello Office");
  });
});
