/**
 * 项目痕迹搬迁（ADR-0211）单元测试。
 *
 * 反例先行：
 * - 目标已有**内容不同**的同名文件 ⇒ 记冲突、双方都不动、isFullyRelocated=false；
 * - 源与目标相同/互相包含 ⇒ DomainError(project-trace-relocation-invalid)，零副作用；
 * - 遍历超限 ⇒ 记 walk-limit-exceeded，已搬部分有效，重跑可续；
 * - 符号链接 ⇒ 记 unsupported-symlink，不跟随、不删除。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DomainError } from "../../../packages/core/src/core/errors.js";
import {
  relocateProjectTraces,
} from "../../../packages/core/src/orchestration/project-trace-relocation-service.js";

let scratchRoot = "";
let sourceDirectory = "";
let targetDirectory = "";

beforeEach(async () => {
  scratchRoot = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-trace-relocation-"));
  sourceDirectory = path.join(scratchRoot, "project", ".astarray");
  targetDirectory = path.join(scratchRoot, "software-state");
});

afterEach(async () => {
  await fs.rm(scratchRoot, { recursive: true, force: true });
});

async function writeFile(relativePath: string, content: string, root: string = sourceDirectory): Promise<void> {
  const absolutePath = path.join(root, relativePath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await fs.writeFile(absolutePath, content, "utf8");
}

async function readFileOrNull(root: string, relativePath: string): Promise<string | null> {
  try {
    return await fs.readFile(path.join(root, relativePath), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

describe("relocateProjectTraces", () => {
  it("move：嵌套痕迹全部搬到目标，源文件删除，空目录连源根一并清理", async () => {
    await writeFile(path.join("run-history", "m-1.json"), '{"mission":"m-1"}');
    await writeFile(
      path.join("missions", "m-1", "agents", "a-1", "work-archive.json"),
      '{"archive":true}',
    );
    const report = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
    });
    expect(report.isFullyRelocated).toBe(true);
    expect(report.conflicts).toEqual([]);
    expect([...report.transferredPaths].sort()).toEqual([
      "missions/m-1/agents/a-1/work-archive.json",
      "run-history/m-1.json",
    ]);
    expect(report.removedSourceFileCount).toBe(2);
    expect(await readFileOrNull(targetDirectory, "run-history/m-1.json")).toBe('{"mission":"m-1"}');
    // 源根已空 ⇒ 整个 .astarray 被清掉，项目目录恢复整洁。
    await expect(fs.lstat(sourceDirectory)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("默认排除 envs/（agent 运行环境属项目可用文件），源根因残留而保留", async () => {
    await writeFile(path.join("run-history", "m-1.json"), "{}");
    await writeFile(path.join("envs", "proposal-1", "bin", "tool.json"), '{"tool":1}');
    const report = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
    });
    expect(report.isFullyRelocated).toBe(true);
    expect(report.excludedPaths).toEqual(["envs"]);
    expect(await readFileOrNull(sourceDirectory, "envs/proposal-1/bin/tool.json")).toBe('{"tool":1}');
    // 源根仍在（envs 残留），但 run-history 已搬走。
    expect(await readFileOrNull(sourceDirectory, "run-history/m-1.json")).toBeNull();
    expect(await readFileOrNull(targetDirectory, "run-history/m-1.json")).toBe("{}");
  });

  it("幂等：目标已有字节一致副本 ⇒ identicalSkipped，move 模式删除冗余源文件", async () => {
    await writeFile("conversations.json", '{"list":[1]}');
    await writeFile("conversations.json", '{"list":[1]}', targetDirectory);
    const report = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
    });
    expect(report.conflicts).toEqual([]);
    expect(report.identicalSkippedPaths).toEqual(["conversations.json"]);
    expect(report.transferredPaths).toEqual([]);
    expect(report.removedSourceFileCount).toBe(1);
    expect(await readFileOrNull(sourceDirectory, "conversations.json")).toBeNull();
  });

  it("反例：目标已有内容不同的同名文件 ⇒ 冲突，双方保留，不覆盖不删除", async () => {
    await writeFile("conversations.json", '{"from":"project"}');
    await writeFile("conversations.json", '{"from":"global"}', targetDirectory);
    const report = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
    });
    expect(report.isFullyRelocated).toBe(false);
    expect(report.conflicts).toHaveLength(1);
    expect(report.conflicts[0]?.reason).toBe("target-exists-different");
    expect(await readFileOrNull(sourceDirectory, "conversations.json")).toBe('{"from":"project"}');
    expect(await readFileOrNull(targetDirectory, "conversations.json")).toBe('{"from":"global"}');
    expect(report.removedSourceFileCount).toBe(0);
  });

  it("反例：源与目标相同或互相包含 ⇒ DomainError，且零副作用", async () => {
    await expect(
      relocateProjectTraces({
        sourceStateDirectory: sourceDirectory,
        targetStateDirectory: sourceDirectory,
      }),
    ).rejects.toMatchObject({ errorCode: "project-trace-relocation-invalid" });
    await expect(
      relocateProjectTraces({
        sourceStateDirectory: sourceDirectory,
        targetStateDirectory: path.join(sourceDirectory, "nested"),
      }),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it("源目录不存在 = 没有痕迹：空报告且视为完整，不报错", async () => {
    const report = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
    });
    expect(report.isFullyRelocated).toBe(true);
    expect(report.transferredPaths).toEqual([]);
    expect(report.conflicts).toEqual([]);
  });

  it("copy 模式：只复制不删除（导出备份语义）", async () => {
    await writeFile(path.join("run-history", "m-1.json"), "{}");
    const report = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
      mode: "copy",
    });
    expect(report.transferredPaths).toEqual(["run-history/m-1.json"]);
    expect(report.removedSourceFileCount).toBe(0);
    expect(await readFileOrNull(sourceDirectory, "run-history/m-1.json")).toBe("{}");
    expect(await readFileOrNull(targetDirectory, "run-history/m-1.json")).toBe("{}");
  });

  it("反例：遍历超限 ⇒ walk-limit-exceeded 冲突；重跑（幂等）可续搬剩余文件", async () => {
    await writeFile("a.json", "1");
    await writeFile("b.json", "2");
    const first = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
      maximumFileCount: 1,
    });
    expect(first.isFullyRelocated).toBe(false);
    expect(first.conflicts.some((entry) => entry.reason === "walk-limit-exceeded")).toBe(true);
    expect(first.transferredPaths).toHaveLength(1);
    const second = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
    });
    expect(second.isFullyRelocated).toBe(true);
    expect(await readFileOrNull(targetDirectory, "a.json")).toBe("1");
    expect(await readFileOrNull(targetDirectory, "b.json")).toBe("2");
  });

  it("反例：符号链接不跟随不删除，记 unsupported-symlink", async () => {
    await writeFile("real.json", "{}");
    const linkPath = path.join(sourceDirectory, "linked.json");
    let symlinkCreated = true;
    try {
      await fs.symlink(path.join(sourceDirectory, "real.json"), linkPath);
    } catch {
      // Windows 无权限创建 symlink 时跳过本用例的链接断言。
      symlinkCreated = false;
    }
    if (!symlinkCreated) {
      return;
    }
    const report = await relocateProjectTraces({
      sourceStateDirectory: sourceDirectory,
      targetStateDirectory: targetDirectory,
    });
    expect(report.conflicts.some((entry) => entry.reason === "unsupported-symlink")).toBe(true);
    expect(await readFileOrNull(targetDirectory, "linked.json")).toBeNull();
  });
});
