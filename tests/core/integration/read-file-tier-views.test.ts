/**
 * 二级详略 P1：readFile 视图三态 + 默认档位 + 下探留痕（产品工具路径集成测试）。
 *
 * 钉住的行为：
 *  ① L1/L2 无显式 view ⇒ summary 档 + tier-view-read 事件；
 *  ② L1 显式 view=original ⇒ 原文 + drill-down-original 事件；
 *  ③ L3+ 无显式 view ⇒ 原文、无档位事件；
 *  ④ outline 档渲染结构；非法 view 拒绝；
 *  ⑤ fileViewService 未装配 + 缩略档请求 ⇒ 明确报错（不静默回退原文）；
 *  ⑥ createProjectFile / replaceFileContent 写后缩略档缓存随内容重建（hash 对账）。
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
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-tier-view-"));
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
  events: ReadViewEvent[];
  withFileViewService?: boolean;
}): Parameters<typeof executeBuiltinTool>[2] {
  return {
    workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
    temporaryDirectoryPath,
    requestingAgentInstanceId: "worker:mission-tier:T-001:1",
    backupServicePort: vault,
    vault,
    deletionController: null,
    protectedStoragePolicy: new ProtectedStoragePolicy({
      stateDirectoryPath: stateDirectory,
    }),
    taskExecutionId: "task-exec:T-001",
    ...(input.withFileViewService === false ? {} : { fileViewService }),
    resolveCallerHierarchyLevel: async () => input.hierarchyLevel,
    recordReadViewEvent: async (event: ReadViewEvent) => {
      input.events.push(event);
    },
  };
}

/**
 * 样例必须超过 previewLines（前 12 非空行），否则小文件整体落进预览，
 * "缩略档不含章节正文"的断言就测不到真正的截断行为。
 */
const sampleMarkdown = [
  "# 设计文档",
  "",
  "第一段正文，说明整体目标。",
  "",
  "## 章节一",
  "",
  ...Array.from({ length: 16 }, (_, index) => `填充行 ${String(index + 1)}，用于把章节二挤出预览窗口。`),
  "",
  "## 章节二",
  "",
  "章节二的内容。",
].join("\n");

describe("二级详略 P1：readFile 分档视图", () => {
  it("① L1 无显式 view ⇒ 缩略档（summary）+ tier-view-read 事件，不含章节正文", async () => {
    await fs.writeFile(path.join(workspaceDirectory, "doc.md"), sampleMarkdown, "utf8");
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({ hierarchyLevel: 1, events });

    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "doc.md" }),
      context,
    );

    expect(result.isSideEffectFree).toBe(true);
    expect(result.outputText).toContain("章节一");
    expect(result.outputText).not.toContain("章节二的内容");
    expect(events).toHaveLength(1);
    expect(events[0]?.kind).toBe("tier-view-read");
    expect(events[0]?.view).toBe("summary");
    expect(events[0]?.hierarchyLevel).toBe(1);
  });

  it("② L1 显式 view=original ⇒ 原文视图 + drill-down-original 事件", async () => {
    await fs.writeFile(path.join(workspaceDirectory, "doc.md"), sampleMarkdown, "utf8");
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({ hierarchyLevel: 1, events });

    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "doc.md", view: "original" }),
      context,
    );

    expect(result.outputText).toContain("章节二的内容");
    const drillDownEvents = events.filter((event) => event.kind === "drill-down-original");
    expect(drillDownEvents).toHaveLength(1);
    expect(drillDownEvents[0]?.hierarchyLevel).toBe(1);
  });

  it("③ L3 无显式 view ⇒ 原文视图、无任何档位事件", async () => {
    await fs.writeFile(path.join(workspaceDirectory, "doc.md"), sampleMarkdown, "utf8");
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({ hierarchyLevel: 3, events });

    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "doc.md" }),
      context,
    );

    expect(result.outputText).toContain("章节二的内容");
    expect(events).toHaveLength(0);
  });

  it("④ outline 档渲染结构大纲；非法 view 拒绝", async () => {
    await fs.writeFile(path.join(workspaceDirectory, "doc.md"), sampleMarkdown, "utf8");
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({ hierarchyLevel: 2, events });

    const outlineResult = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "doc.md", view: "outline" }),
      context,
    );
    expect(outlineResult.outputText).toContain("章节一");
    expect(outlineResult.outputText).toContain("章节二");
    expect(outlineResult.outputText).not.toContain("第一段正文");
    expect(events).toHaveLength(1);
    expect(events[0]?.view).toBe("outline");

    await expect(
      executeBuiltinTool(
        "readFile",
        JSON.stringify({ filePath: "doc.md", view: "full" }),
        context,
      ),
    ).rejects.toThrow(/view 非法/);
  });

  it("⑤ fileViewService 未装配 + 缩略档请求 ⇒ 明确报错（不静默回退原文）", async () => {
    await fs.writeFile(path.join(workspaceDirectory, "doc.md"), sampleMarkdown, "utf8");
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({
      hierarchyLevel: 1,
      events,
      withFileViewService: false,
    });

    await expect(
      executeBuiltinTool("readFile", JSON.stringify({ filePath: "doc.md" }), context),
    ).rejects.toThrow(/缩略档服务未装配/);
  });

  it("⑥ createProjectFile 建缓存；replaceFileContent 写后缓存随新内容重建", async () => {
    const events: ReadViewEvent[] = [];
    const context = buildExecutionContext({ hierarchyLevel: 1, events });

    await executeBuiltinTool(
      "createProjectFile",
      JSON.stringify({ filePath: "note.md", content: "# 标题V1\n\nV1 正文。\n" }),
      context,
    );
    const firstRead = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "note.md" }),
      context,
    );
    expect(firstRead.outputText).toContain("标题V1");

    await executeBuiltinTool(
      "replaceFileContent",
      JSON.stringify({ filePath: "note.md", content: "# 标题V2\n\nV2 正文。\n" }),
      context,
    );
    const secondRead = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "note.md" }),
      context,
    );
    expect(secondRead.outputText).toContain("标题V2");
    expect(secondRead.outputText).not.toContain("标题V1");
  });
});
