/**
 * 项目痕迹搬迁（2026-12-12，ADR-0211）。
 *
 * 背景：所有 orchestration store 都以注入的 `stateDirectory` 为落盘根；
 * 当布局选择把 stateDirectory 放在项目根内（历史常见布局 `<项目>/.astarray/`），
 * agent 记忆、运行历史、对话历史、上下文图等**工作痕迹**就混进了项目目录。
 * 本服务把这些痕迹**整体搬出**到软件自有状态目录（`astarrayStateDirectory()`），
 * 项目内只保留完整可用文件（默认排除 `envs/`——agent 运行环境安装目录，
 * 属于项目可用文件，不视为痕迹）。
 *
 * 语义（fail-closed，绝不覆盖目标已有内容）：
 * - 逐文件比对：目标不存在 → 原子落位（copy 到临时文件 → rename 提交）；
 *   目标已存在且字节一致 → 幂等跳过；目标已存在且内容不同 → 记冲突，**双方都不动**；
 * - `move`（默认）：目标落位并**重新读回校验字节一致**后才删除源文件；
 *   有冲突的源文件留在原地，绝不"先删后说"；
 * - `copy`：只复制不删除（导出备份用途）；
 * - 遍历有界（默认一万个文件），超限记一条冲突并停止——重跑幂等，可续搬；
 * - 源目录不存在 = 没有痕迹，返回空报告（正常首次使用），不算失败。
 *
 * 破坏性文件 API 说明（架构守卫 T12-05）：copyFile 只写目标侧临时文件，
 * rename 提交到目标侧最终路径，rm 只删除**已成功搬迁且字节校验一致**的源文件。
 */
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { renameWithRetryOnWindowsContention } from "../infra/atomic-json.js";

/** 默认排除：`envs/` 是 agent 运行环境安装目录，属于项目可用文件，不是工作痕迹。 */
export const PROJECT_TRACE_DEFAULT_EXCLUDED_PATHS: readonly string[] = ["envs"];

/** 遍历上限：防止异常目录（误指到大型目录）造成无界扫描；超限记冲突、可重跑续搬。 */
export const PROJECT_TRACE_WALK_FILE_LIMIT = 10_000;

export type ProjectTraceRelocationMode = "move" | "copy";

export interface ProjectTraceRelocationInput {
  /** 源状态目录（通常是 `<项目根>/.astarray`）。 */
  readonly sourceStateDirectory: string;
  /** 目标状态目录（软件自有存储根，如 `astarrayStateDirectory()`）。 */
  readonly targetStateDirectory: string;
  /** `move`（默认，抽离痕迹）或 `copy`（导出备份，不删源）。 */
  readonly mode?: ProjectTraceRelocationMode;
  /** 相对源根的一级/多级排除路径（正斜杠），默认 `["envs"]`。 */
  readonly excludedRelativePaths?: readonly string[];
  /** 遍历文件数上限，默认 10000。 */
  readonly maximumFileCount?: number;
}

export type ProjectTraceConflictReason =
  /** 目标已存在同名文件且内容不同：绝不覆盖，双方保留，交人裁决。 */
  | "target-exists-different"
  /** 源文件读失败（权限/介质）：不删不动，如实报告。 */
  | "source-read-failed"
  /** 目标写入或写后校验失败：源保留，目标侧半成品已清理。 */
  | "target-write-failed"
  /** 符号链接不在搬迁语义内（状态目录不应出现），如实报告。 */
  | "unsupported-symlink"
  /** 遍历超限：已搬部分有效，重跑可续。 */
  | "walk-limit-exceeded";

export interface ProjectTraceConflict {
  readonly relativePath: string;
  readonly reason: ProjectTraceConflictReason;
  readonly detail: string;
}

export interface ProjectTraceRelocationReport {
  readonly sourceStateDirectory: string;
  readonly targetStateDirectory: string;
  readonly mode: ProjectTraceRelocationMode;
  /** 本次新落位到目标的相对路径（正斜杠）。 */
  readonly transferredPaths: readonly string[];
  /** 目标已有字节一致副本、幂等跳过的相对路径。 */
  readonly identicalSkippedPaths: readonly string[];
  /** 命中排除规则的相对路径（保留在源侧）。 */
  readonly excludedPaths: readonly string[];
  readonly conflicts: readonly ProjectTraceConflict[];
  /** `move` 模式下实际删除的源文件数（含目标侧已有字节一致副本的冗余源文件）。 */
  readonly removedSourceFileCount: number;
  /** 无冲突即视为完整搬迁；有冲突时对应源文件留在原地，报告逐条列出。 */
  readonly isFullyRelocated: boolean;
}

interface WalkedFile {
  readonly relativePath: string;
  readonly absolutePath: string;
}

function toReportPath(relativePath: string): string {
  return relativePath.split(path.sep).join("/");
}

function isUnderDirectory(candidatePath: string, directoryPath: string): boolean {
  const relative = path.relative(directoryPath, candidatePath);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function pathExists(absolutePath: string): Promise<boolean> {
  try {
    await fs.lstat(absolutePath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

export async function relocateProjectTraces(
  input: ProjectTraceRelocationInput,
): Promise<ProjectTraceRelocationReport> {
  const mode: ProjectTraceRelocationMode = input.mode ?? "move";
  const excluded = new Set(
    (input.excludedRelativePaths ?? PROJECT_TRACE_DEFAULT_EXCLUDED_PATHS).map((entry) =>
      entry.split("\\").join("/").replace(/\/+$/, ""),
    ),
  );
  const maximumFileCount = input.maximumFileCount ?? PROJECT_TRACE_WALK_FILE_LIMIT;
  const sourceRoot = path.resolve(input.sourceStateDirectory);
  const targetRoot = path.resolve(input.targetStateDirectory);

  if (sourceRoot === targetRoot) {
    throw new DomainError(
      "project-trace-relocation-invalid",
      "源状态目录与目标状态目录相同，拒绝搬迁：" + sourceRoot,
    );
  }
  if (isUnderDirectory(targetRoot, sourceRoot) || isUnderDirectory(sourceRoot, targetRoot)) {
    throw new DomainError(
      "project-trace-relocation-invalid",
      "源状态目录与目标状态目录互相包含，拒绝搬迁：" + sourceRoot + " ↔ " + targetRoot,
    );
  }

  const transferredPaths: string[] = [];
  const identicalSkippedPaths: string[] = [];
  const excludedPaths: string[] = [];
  const conflicts: ProjectTraceConflict[] = [];
  let removedSourceFileCount = 0;

  if (!(await pathExists(sourceRoot))) {
    // 源目录不存在 = 该项目没有历史痕迹（正常首次使用），空报告即可。
    return {
      sourceStateDirectory: sourceRoot,
      targetStateDirectory: targetRoot,
      mode,
      transferredPaths,
      identicalSkippedPaths,
      excludedPaths,
      conflicts,
      removedSourceFileCount,
      isFullyRelocated: true,
    };
  }

  const walkedFiles: WalkedFile[] = [];
  const walkedDirectories: string[] = [];
  let walkLimitExceeded = false;

  const isExcluded = (relativePath: string): boolean => {
    const normalized = toReportPath(relativePath);
    for (const entry of excluded) {
      if (normalized === entry || normalized.startsWith(entry + "/")) {
        return true;
      }
    }
    return false;
  };

  const walk = async (directoryPath: string): Promise<void> => {
    if (walkLimitExceeded) {
      return;
    }
    const entries = await fs.readdir(directoryPath, { withFileTypes: true });
    for (const entry of entries) {
      if (walkLimitExceeded) {
        return;
      }
      const absolutePath = path.join(directoryPath, entry.name);
      const relativePath = path.relative(sourceRoot, absolutePath);
      if (entry.isDirectory()) {
        if (isExcluded(relativePath)) {
          excludedPaths.push(toReportPath(relativePath));
          continue;
        }
        walkedDirectories.push(absolutePath);
        await walk(absolutePath);
        continue;
      }
      if (entry.isSymbolicLink()) {
        conflicts.push({
          relativePath: toReportPath(relativePath),
          reason: "unsupported-symlink",
          detail: "状态目录中的符号链接不在搬迁语义内，未触碰",
        });
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      if (isExcluded(relativePath)) {
        excludedPaths.push(toReportPath(relativePath));
        continue;
      }
      if (walkedFiles.length >= maximumFileCount) {
        walkLimitExceeded = true;
        conflicts.push({
          relativePath: "",
          reason: "walk-limit-exceeded",
          detail: "遍历超过上限 " + String(maximumFileCount) + " 个文件，已停止；重跑可续搬",
        });
        return;
      }
      walkedFiles.push({ relativePath, absolutePath });
    }
  };
  await walk(sourceRoot);

  for (const file of walkedFiles) {
    const reportPath = toReportPath(file.relativePath);
    let sourceContent: Buffer;
    try {
      sourceContent = await fs.readFile(file.absolutePath);
    } catch (error) {
      conflicts.push({
        relativePath: reportPath,
        reason: "source-read-failed",
        detail: (error as Error).message,
      });
      continue;
    }
    const targetPath = path.join(targetRoot, file.relativePath);
    if (await pathExists(targetPath)) {
      const targetContent = await fs.readFile(targetPath);
      if (targetContent.equals(sourceContent)) {
        // 目标已有字节一致副本：幂等跳过；move 模式下源副本是冗余痕迹，安全删除。
        identicalSkippedPaths.push(reportPath);
        if (mode === "move") {
          await fs.rm(file.absolutePath, { force: true });
          removedSourceFileCount += 1;
        }
      } else {
        conflicts.push({
          relativePath: reportPath,
          reason: "target-exists-different",
          detail: "目标已存在同名但内容不同的文件，双方均保留，需人工裁决",
        });
      }
      continue;
    }
    try {
      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      const tempPath = path.join(
        path.dirname(targetPath),
        `.${path.basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`,
      );
      try {
        await fs.copyFile(file.absolutePath, tempPath);
        await renameWithRetryOnWindowsContention(tempPath, targetPath);
      } catch (error) {
        await fs.rm(tempPath, { force: true }).catch(() => {});
        throw error;
      }
      // 写后校验：重新读回目标，字节一致才算落位成功。
      const writtenContent = await fs.readFile(targetPath);
      if (!writtenContent.equals(sourceContent)) {
        conflicts.push({
          relativePath: reportPath,
          reason: "target-write-failed",
          detail: "目标写入后字节校验不一致，源文件保留",
        });
        continue;
      }
      transferredPaths.push(reportPath);
    } catch (error) {
      conflicts.push({
        relativePath: reportPath,
        reason: "target-write-failed",
        detail: (error as Error).message,
      });
      continue;
    }
    if (mode === "move") {
      await fs.rm(file.absolutePath, { force: true });
      removedSourceFileCount += 1;
    }
  }

  if (mode === "move") {
    // 自底向上清理空目录（排除目录与仍有残留的目录 rmdir 会失败，静默跳过）。
    const deepestFirst = [...walkedDirectories].sort((a, b) => b.length - a.length);
    for (const directoryPath of deepestFirst) {
      if (isExcluded(path.relative(sourceRoot, directoryPath))) {
        continue;
      }
      await fs.rmdir(directoryPath).catch(() => {});
    }
    await fs.rmdir(sourceRoot).catch(() => {});
  }

  return {
    sourceStateDirectory: sourceRoot,
    targetStateDirectory: targetRoot,
    mode,
    transferredPaths,
    identicalSkippedPaths,
    excludedPaths,
    conflicts,
    removedSourceFileCount,
    isFullyRelocated: conflicts.length === 0,
  };
}
