import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BackupVault } from "../../../packages/core/src/tools/backup-vault.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { SensitiveContentAccessPolicy } from "../../../packages/core/src/tools/sensitive-content-access-policy.js";
import { SensitivePlaceholderVault } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import {
  FileViewService,
  redactFileViewFragment,
  type FileViewContentRedactor,
} from "../../../packages/core/src/orchestration/file-view-service.js";

const CANARIES = [
  "ghp_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
  "sk-ant-zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
  "AKIAZZZZZZZZZZZZZZZZ",
] as const;

function expectNoCanary(text: string): void {
  for (const canary of CANARIES) {
    expect(text).not.toContain(canary);
  }
}

let root: string;
let workspace: string;
let temp: string;
let stateDirectory: string;
let vaultBackup: BackupVault;
let sensitivePolicy: SensitiveContentAccessPolicy;
let fileViewService: FileViewService;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-fv-dlp-int-"));
  workspace = path.join(root, "workspace");
  temp = path.join(root, "temp");
  stateDirectory = path.join(root, "state");
  await fs.mkdir(workspace);
  await fs.mkdir(temp);
  await fs.mkdir(stateDirectory);
  vaultBackup = new BackupVault({ baseDirectory: root });
  await vaultBackup.initialize();
  sensitivePolicy = new SensitiveContentAccessPolicy({});

  const contentRedactor: FileViewContentRedactor = {
    redactFragment: redactFileViewFragment,
    scanSource: async ({ realPath, sourceText }) => {
      try {
        const evaluation = await sensitivePolicy.evaluateSensitiveRead({
          canonicalPath: realPath,
          content: sourceText,
        });
        if (evaluation.kind === "clean" || evaluation.kind === "content") return { status: "ok" };
        return evaluation.kind === "scan-incomplete" ? { status: "incomplete" } : { status: "error" };
      } catch {
        return { status: "error" };
      }
    },
  };
  fileViewService = new FileViewService({ stateDirectory, contentRedactor });
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function context() {
  return {
    workspaceBoundary: new WorkspaceBoundary(workspace),
    temporaryDirectoryPath: temp,
    requestingAgentInstanceId: "worker:fv-dlp",
    backupServicePort: vaultBackup,
    vault: vaultBackup,
    deletionController: null,
    protectedStoragePolicy: new ProtectedStoragePolicy({ stateDirectoryPath: root }),
    sensitiveContentAccessPolicy: sensitivePolicy,
    requireSensitiveContentPolicy: true,
    sensitivePlaceholderVault: new SensitivePlaceholderVault({ sessionIdentifier: "fv-dlp-test" }),
    fileViewService,
    resolveCallerHierarchyLevel: async () => 1,
  };
}

async function expectCacheDirectoryClean(): Promise<string[]> {
  const cacheDir = path.join(stateDirectory, "file-views");
  const files = (await fs.readdir(cacheDir)).filter((name) => name.endsWith(".json"));
  for (const name of files) {
    expectNoCanary(await fs.readFile(path.join(cacheDir, name), "utf8"));
  }
  return files;
}

describe("P0-2 file-views DLP：readFile / 写入重建集成路径", () => {
  it("① readFile summary/outline 不含 canary，落盘缓存目录无 canary，预置 v1 明文缓存被物理清除", async () => {
    await fs.writeFile(
      path.join(workspace, "notes.md"),
      [
        `# 发布密钥 ${CANARIES[0]}`,
        `anthropic=${CANARIES[1]}`,
        `aws=${CANARIES[2]}`,
        "## 普通章节",
        "普通正文说明。",
      ].join("\n") + "\n",
      "utf8",
    );

    const summary = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "notes.md", view: "summary" }),
      context() as never,
    );
    expectNoCanary(summary.outputText);
    expect(summary.outputText).toContain("[REDACTED:");

    const outline = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "notes.md", view: "outline" }),
      context() as never,
    );
    expectNoCanary(outline.outputText);
    expect(outline.outputText).toContain("普通章节");

    const files = await expectCacheDirectoryClean();
    expect(files.length).toBe(1);

    const staleTarget = path.join(workspace, "legacy-notes.md");
    await fs.writeFile(staleTarget, `# 旧缓存标题 ${CANARIES[0]}\n正文\n`, "utf8");
    const cacheDir = path.join(stateDirectory, "file-views");
    const staleCachePath = path.join(
      cacheDir,
      createHash("sha256").update(staleTarget, "utf8").digest("hex") + ".json",
    );
    await fs.writeFile(
      staleCachePath,
      JSON.stringify({
        schemaVersion: 1,
        policyVersion: 1,
        realPath: staleTarget,
        contentHash:
          "sha256:" + createHash("sha256").update(`# 旧缓存标题 ${CANARIES[0]}\n正文\n`, "utf8").digest("hex"),
        byteLength: 100,
        lineCount: 2,
        generatedAtIso: "2026-12-01T00:00:00.000Z",
        outline: [],
        previewLines: [`# 旧缓存标题 ${CANARIES[0]}`],
        limitations: [],
      }),
      "utf8",
    );

    const legacySummary = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "legacy-notes.md", view: "summary" }),
      context() as never,
    );
    expectNoCanary(legacySummary.outputText);
    expectNoCanary(await fs.readFile(staleCachePath, "utf8"));
    expect(JSON.parse(await fs.readFile(staleCachePath, "utf8")).policyVersion).toBe(3);
  });

  it("② createProjectFile / replaceFileContent 写后自动重建的缓存同样无明文 canary", async () => {
    const ctx = context() as never;
    await executeBuiltinTool(
      "createProjectFile",
      JSON.stringify({
        filePath: "created.md",
        content: `# 创建标题 ${CANARIES[0]}\nsecret=${CANARIES[1]}\n`,
      }),
      ctx,
    );
    await expectCacheDirectoryClean();

    await executeBuiltinTool(
      "replaceFileContent",
      JSON.stringify({
        filePath: "created.md",
        content: `# 替换标题 ${CANARIES[2]}\nbody\n`,
      }),
      ctx,
    );
    await expectCacheDirectoryClean();

    const readBack = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "created.md", view: "summary" }),
      ctx,
    );
    expectNoCanary(readBack.outputText);
    expect(readBack.outputText).toContain("[REDACTED:");
  });
});
