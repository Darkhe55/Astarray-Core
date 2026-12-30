/**
 * 二级详略 P2（R4 边界门禁）：L3+ 读取不得越出任务分配文件清单。
 *
 * 钉住的行为：
 *  ① L3 + 清单含目标 ⇒ 允许读原文；
 *  ② L3 + 清单不含目标 ⇒ fail-closed 拒绝 + 扩界指引 + boundary-denied 事件；
 *  ③ L3 + 未声明清单（null）⇒ 不收紧；
 *  ④ 清单目录成员按前缀覆盖子树（"docs" 覆盖 "docs/a.md"）；
 *  ⑤ L2 不受门禁（下探权在 L1/L2 侧）；
 *  ⑥ 工作区外路径一律拒绝（即使清单声明同名相对路径）；
 *  ⑦ 缩略档视图同样受门禁（门禁先于一切内容出口）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  FileViewService,
  DEFAULT_FILE_VIEW_CONTENT_REDACTOR,
  type ReadViewEvent,
} from "../../../packages/core/src/orchestration/file-view-service.js";
import { BackupVault } from "../../../packages/core/src/tools/backup-vault.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";

let temporaryDirectory: string;
let workspaceDirectory: string;
let temporaryDirectoryPath: string;
let stateDirectory: string;
let vault: BackupVault;
let fileViewService: FileViewService;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-r4-gate-"));
  workspaceDirectory = path.join(temporaryDirectory, "workspace");
  temporaryDirectoryPath = path.join(temporaryDirectory, "temp");
  stateDirectory = path.join(temporaryDirectory, "state");
  await fs.mkdir(workspaceDirectory);
  await fs.mkdir(temporaryDirectoryPath);
  await fs.mkdir(stateDirectory);
  vault = new BackupVault({ baseDirectory: temporaryDirectory });
  await vault.initialize();
  fileViewService = new FileViewService({ stateDirectory, contentRedactor: DEFAULT_FILE_VIEW_CONTENT_REDACTOR });
});

afterEach(async () => {
  await fs.rm(temporaryDirectory, { recursive: true, force: true });
});

function buildExecutionContext(input: {
  hierarchyLevel: number | null;
  assignedFileList: ReadonlyArray<string> | null;
  events: ReadViewEvent[];
}): Parameters<typeof executeBuiltinTool>[2] {
  return {
    workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
    temporaryDirectoryPath,
    requestingAgentInstanceId: "worker:mission-r4:T-001:1",
    backupServicePort: vault,
    vault,
    deletionController: null,
    protectedStoragePolicy: new ProtectedStoragePolicy({
      stateDirectoryPath: stateDirectory,
    }),
    taskExecutionId: "task-exec:T-001",
    fileViewService,
    resolveCallerHierarchyLevel: async () => input.hierarchyLevel,
    recordReadViewEvent: async (event: ReadViewEvent) => {
      input.events.push(event);
    },
    resolveAssignedFileList: async () => input.assignedFileList,
  };
}

const ASSIGNED_CONTENT = "被分配的文件内容。\n";
const OUTSIDE_CONTENT = "清单外的文件内容。\n";

async function seedFiles(): Promise<void> {
  await fs.mkdir(path.join(workspaceDirectory, "docs"), { recursive: true });
  await fs.writeFile(path.join(workspaceDirectory, "assigned.txt"), ASSIGNED_CONTENT, "utf8");
  await fs.writeFile(path.join(workspaceDirectory, "outside.txt"), OUTSIDE_CONTENT, "utf8");
  await fs.writeFile(path.join(workspaceDirectory, "docs", "inner.md"), "# 内部文档\n", "utf8");
}

describe("二级详略 P2（R4）：L3 读取边界门禁", () => {
  it("① L3 + 清单含目标 ⇒ 允许读原文", async () => {
    await seedFiles();
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({
      hierarchyLevel: 3,
      assignedFileList: ["assigned.txt"],
      events,
    });
    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "assigned.txt" }),
      context,
    );
    expect(result.outputText).toContain(ASSIGNED_CONTENT.trim());
    expect(events.some((event) => event.kind === "boundary-denied")).toBe(false);
  });

  it("② L3 + 清单不含目标 ⇒ 拒绝 + 扩界指引 + boundary-denied 事件", async () => {
    await seedFiles();
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({
      hierarchyLevel: 3,
      assignedFileList: ["assigned.txt"],
      events,
    });
    await expect(
      executeBuiltinTool("readFile", JSON.stringify({ filePath: "outside.txt" }), context),
    ).rejects.toThrow(/任务分配文件清单/);
    const denied = events.filter((event) => event.kind === "boundary-denied");
    expect(denied).toHaveLength(1);
    expect(denied[0]?.hierarchyLevel).toBe(3);
  });

  it("③ L3 + 未声明清单（null）⇒ 不收紧", async () => {
    await seedFiles();
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({
      hierarchyLevel: 3,
      assignedFileList: null,
      events,
    });
    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "outside.txt" }),
      context,
    );
    expect(result.outputText).toContain(OUTSIDE_CONTENT.trim());
  });

  it("④ 清单目录成员按前缀覆盖子树", async () => {
    await seedFiles();
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({
      hierarchyLevel: 3,
      assignedFileList: ["docs"],
      events,
    });
    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "docs/inner.md" }),
      context,
    );
    expect(result.outputText).toContain("内部文档");
    await expect(
      executeBuiltinTool("readFile", JSON.stringify({ filePath: "assigned.txt" }), context),
    ).rejects.toThrow(/任务分配文件清单/);
  });

  it("⑤ L2 不受门禁（下探权在 L1/L2 侧）", async () => {
    await seedFiles();
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({
      hierarchyLevel: 2,
      assignedFileList: ["assigned.txt"],
      events,
    });
    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "outside.txt", view: "original" }),
      context,
    );
    expect(result.outputText).toContain(OUTSIDE_CONTENT.trim());
  });

  it("⑥ 工作区外路径拒绝（清单声明同名相对路径也不放行）", async () => {
    await seedFiles();
    const outsideWorkspace = path.join(temporaryDirectory, "secret-outside.txt");
    await fs.writeFile(outsideWorkspace, "工作区外内容。\n", "utf8");
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({
      hierarchyLevel: 3,
      assignedFileList: ["../secret-outside.txt"],
      events,
    });
    await expect(
      executeBuiltinTool(
        "readFile",
        JSON.stringify({ filePath: "../secret-outside.txt" }),
        context,
      ),
    ).rejects.toThrow();
  });

  it("⑦ 缩略档视图同样受门禁（门禁先于一切内容出口）", async () => {
    await seedFiles();
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({
      hierarchyLevel: 3,
      assignedFileList: ["assigned.txt"],
      events,
    });
    await expect(
      executeBuiltinTool(
        "readFile",
        JSON.stringify({ filePath: "outside.txt", view: "outline" }),
        context,
      ),
    ).rejects.toThrow(/任务分配文件清单/);
    expect(events.some((event) => event.kind === "boundary-denied")).toBe(true);
  });
});
