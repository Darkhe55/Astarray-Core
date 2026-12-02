/**
 * 2026-12-03（A1）：主 Agent 项目总览。
 *
 * 只读取目录项与 Git 元信息，不读取任何文件正文。
 * 所有列表都有硬上限；超限必须显式标记 truncated。
 */
import { promises as fs } from "node:fs";
import type { Dirent } from "node:fs";
import path from "node:path";

import { GitProcess } from "./git-process.js";

export const PROJECT_OVERVIEW_DEFAULT_LIMITS = {
  maxDepth: 2,
  maxEntries: 300,
  maxFilesScanned: 2000,
  maxTopLevel: 40,
  maxExtensions: 20,
  maxRecentCommits: 5,
} as const;

export interface ProjectOverviewLimits {
  readonly maxDepth: number;
  readonly maxEntries: number;
  readonly maxFilesScanned: number;
  readonly maxTopLevel: number;
  readonly maxExtensions: number;
  readonly maxRecentCommits: number;
}

export interface ProjectOverview {
  readonly projectIdentifier: string;
  readonly generatedAtIso: string;
  readonly rootPath: string;
  readonly fileTreeSummary: {
    readonly topLevel: ReadonlyArray<{
      readonly name: string;
      readonly kind: "file" | "directory";
    }>;
    readonly countsByExtension: Readonly<Record<string, number>>;
    readonly totalFilesScanned: number;
    readonly isTruncated: boolean;
  };
  readonly git: {
    readonly kind: "repository" | "not-a-repository" | "unavailable";
    readonly branch: string | null;
    readonly isDirty: boolean | null;
    readonly recentCommits: ReadonlyArray<{ readonly hash: string; readonly subject: string }>;
    readonly reason: string | null;
  };
  readonly tasks: {
    readonly running: number;
    readonly blocked: number;
    readonly recent: ReadonlyArray<{ readonly missionIdentifier: string; readonly status: string }>;
  } | null;
  readonly artifacts: {
    readonly count: number;
    readonly recent: ReadonlyArray<{ readonly artifactIdentifier: string; readonly title: string }>;
  } | null;
  readonly warnings: ReadonlyArray<string>;
}

const IGNORED_DIRECTORY_NAMES = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  ".cache",
]);

const IGNORED_FILE_NAMES = new Set([".DS_Store", "Thumbs.db"]);

function extensionOf(fileName: string): string {
  const extension = path.extname(fileName).toLowerCase();
  return extension === "" ? "(none)" : extension;
}

async function readGitSummary(input: {
  readonly rootPath: string;
  readonly maxRecentCommits: number;
}): Promise<ProjectOverview["git"]> {
  const gitProcess = new GitProcess({ gitCommandTimeoutSeconds: 10 });
  try {
    const branchResult = await gitProcess.run(
      input.rootPath,
      ["rev-parse", "--abbrev-ref", "HEAD"],
      "项目总览：读取分支",
    );
    const statusResult = await gitProcess.run(
      input.rootPath,
      ["status", "--porcelain"],
      "项目总览：读取工作区状态",
    );
    const logResult = await gitProcess.run(
      input.rootPath,
      [
        "log",
        "-n",
        String(input.maxRecentCommits),
        "--pretty=format:%h%x09%s",
      ],
      "项目总览：读取最近提交",
    );
    const recentCommits = logResult.stdoutText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "")
      .map((line) => {
        const [hash, ...subjectParts] = line.split("\t");
        return { hash: hash ?? "", subject: subjectParts.join("\t") };
      })
      .filter((commit) => commit.hash !== "");
    return {
      kind: "repository",
      branch: branchResult.stdoutText.trim() || null,
      isDirty: statusResult.stdoutText.trim() !== "",
      recentCommits,
      reason: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/not a git repository/i.test(message)) {
      return {
        kind: "not-a-repository",
        branch: null,
        isDirty: null,
        recentCommits: [],
        reason: null,
      };
    }
    return {
      kind: "unavailable",
      branch: null,
      isDirty: null,
      recentCommits: [],
      reason: message.slice(0, 300),
    };
  }
}

/**
 * 构建项目总览。
 *
 * 注意：本函数只调用 `readdir`，不调用 `readFile`；不得加入文件正文。
 */
export async function buildProjectOverview(input: {
  readonly projectIdentifier: string;
  readonly rootPath: string;
  readonly limits?: Partial<ProjectOverviewLimits>;
  readonly includeGit?: boolean;
  readonly tasks?: ProjectOverview["tasks"];
  readonly artifacts?: ProjectOverview["artifacts"];
  readonly nowIso?: string;
}): Promise<ProjectOverview> {
  const limits: ProjectOverviewLimits = {
    ...PROJECT_OVERVIEW_DEFAULT_LIMITS,
    ...(input.limits ?? {}),
  };
  const warnings: string[] = [];
  const countsByExtension: Record<string, number> = {};
  const topLevel: Array<{ name: string; kind: "file" | "directory" }> = [];
  let totalFilesScanned = 0;
  let isTruncated = false;

  const walk = async (directoryPath: string, depth: number): Promise<void> => {
    if (isTruncated) return;
    let entries: Dirent<string>[];
    try {
      entries = (await fs.readdir(directoryPath, { withFileTypes: true })) as Dirent<string>[];
    } catch (error) {
      if (depth === 0) {
        warnings.push(
          "无法读取项目根目录：" + (error instanceof Error ? error.message : String(error)),
        );
      }
      return;
    }
    for (const entry of entries) {
      if (isTruncated) return;
      const name = entry.name;
      if (IGNORED_FILE_NAMES.has(name)) continue;
      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORY_NAMES.has(name)) continue;
        if (depth === 0 && topLevel.length < limits.maxTopLevel) {
          topLevel.push({ name, kind: "directory" });
        } else if (depth === 0) {
          isTruncated = true;
        }
        if (depth + 1 < limits.maxDepth) {
          await walk(path.join(directoryPath, name), depth + 1);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (depth === 0 && topLevel.length < limits.maxTopLevel) {
        topLevel.push({ name, kind: "file" });
      } else if (depth === 0) {
        isTruncated = true;
      }
      totalFilesScanned += 1;
      if (totalFilesScanned > limits.maxFilesScanned) {
        totalFilesScanned = limits.maxFilesScanned;
        isTruncated = true;
        return;
      }
      const extension = extensionOf(name);
      if (
        countsByExtension[extension] === undefined &&
        Object.keys(countsByExtension).length >= limits.maxExtensions
      ) {
        isTruncated = true;
        continue;
      }
      countsByExtension[extension] = (countsByExtension[extension] ?? 0) + 1;
    }
  };

  await walk(input.rootPath, 0);

  const git =
    input.includeGit === false
      ? {
          kind: "unavailable" as const,
          branch: null,
          isDirty: null,
          recentCommits: [],
          reason: "Git 总览已关闭",
        }
      : await readGitSummary({
          rootPath: input.rootPath,
          maxRecentCommits: limits.maxRecentCommits,
        });
  if (git.kind === "unavailable") {
    warnings.push("Git 总览不可用：" + (git.reason ?? "未知原因"));
  }
  if (input.tasks === undefined) warnings.push("任务统计尚未接入总览。");
  if (input.artifacts === undefined) warnings.push("产物统计尚未接入总览。");

  return {
    projectIdentifier: input.projectIdentifier,
    generatedAtIso: input.nowIso ?? new Date().toISOString(),
    rootPath: input.rootPath,
    fileTreeSummary: {
      topLevel,
      countsByExtension,
      totalFilesScanned,
      isTruncated,
    },
    git,
    tasks: input.tasks ?? null,
    artifacts: input.artifacts ?? null,
    warnings,
  };
}
