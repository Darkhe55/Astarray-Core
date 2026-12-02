import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { buildProjectOverview } from "../../../packages/core/src/orchestration/project-overview.js";

const temporaryDirectories: string[] = [];

async function createTemporaryProject(): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), "astarray-overview-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  for (const directory of temporaryDirectories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("项目总览", () => {
  it("① 只汇总目录项与扩展名，不读取文件正文", async () => {
    const root = await createTemporaryProject();
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "README.md"), "SECRET_FILE_BODY", "utf8");
    await writeFile(path.join(root, "src", "index.ts"), "console.log(1)", "utf8");
    const overview = await buildProjectOverview({
      projectIdentifier: "project-test",
      rootPath: root,
      includeGit: false,
    });
    expect(overview.projectIdentifier).toBe("project-test");
    expect(overview.fileTreeSummary.topLevel.map((entry) => entry.name).sort()).toEqual([
      "README.md",
      "src",
    ]);
    expect(overview.fileTreeSummary.countsByExtension[".md"]).toBe(1);
    expect(overview.fileTreeSummary.totalFilesScanned).toBe(2);
    expect(JSON.stringify(overview)).not.toContain("SECRET_FILE_BODY");
    expect(overview.git.kind).toBe("unavailable");
  });

  it("② 忽略 node_modules/.git 并显式标记截断", async () => {
    const root = await createTemporaryProject();
    await mkdir(path.join(root, "node_modules"));
    await writeFile(path.join(root, "node_modules", "ignored.js"), "x", "utf8");
    await mkdir(path.join(root, "a"));
    await writeFile(path.join(root, "a", "one.ts"), "x", "utf8");
    await writeFile(path.join(root, "a", "two.ts"), "x", "utf8");
    const overview = await buildProjectOverview({
      projectIdentifier: "project-test",
      rootPath: root,
      includeGit: false,
      limits: { maxEntries: 1, maxFilesScanned: 1, maxDepth: 2 },
    });
    expect(overview.fileTreeSummary.isTruncated).toBe(true);
    expect(overview.fileTreeSummary.totalFilesScanned).toBeLessThanOrEqual(1);
    expect(JSON.stringify(overview)).not.toContain("ignored.js");
  });

  it("③ 根目录不可读时给出告警而不是伪造空项目", async () => {
    const root = path.join(os.tmpdir(), "astarray-overview-missing-" + Date.now());
    const overview = await buildProjectOverview({
      projectIdentifier: "project-missing",
      rootPath: root,
      includeGit: false,
    });
    expect(overview.warnings.length).toBeGreaterThan(0);
    expect(overview.fileTreeSummary.totalFilesScanned).toBe(0);
  });
});
