/**
 * 二级详略 P1：缩略档自动管线（file-view-service）。
 * 见 docs/tasks/TWO_TIER_READ_VIEWS_2026-12-20.md R1/R2。
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  buildFileView,
  FileViewService,
  DEFAULT_FILE_VIEW_CONTENT_REDACTOR,
  renderFileViewOutline,
  renderFileViewSummary,
  ReadViewEventLedger,
} from "../../../packages/core/src/orchestration/file-view-service.js";

let stateDirectory: string;
let workspaceDirectory: string;

beforeEach(() => {
  stateDirectory = mkdtempSync(path.join(tmpdir(), "astarray-file-view-state-"));
  workspaceDirectory = mkdtempSync(path.join(tmpdir(), "astarray-file-view-ws-"));
});

afterEach(() => {
  rmSync(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  rmSync(workspaceDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function writeWorkspaceFile(name: string, content: string): string {
  const target = path.join(workspaceDirectory, name);
  writeFileSync(target, content, "utf8");
  return target;
}

describe("buildFileView（确定性提取）", () => {
  it("① Markdown 提取标题树（含层级与行号）", () => {
    const document = buildFileView({
      realPath: "/ws/doc.md",
      sourceText: "# 标题\n\n正文\n## 小节\n更多\n### 细节\n",
      generatedAtIso: "2026-12-20T00:00:00.000Z",
    });
    expect(document.outline).toEqual([
      { line: 1, kind: "heading", text: "标题", level: 1 },
      { line: 4, kind: "heading", text: "小节", level: 2 },
      { line: 6, kind: "heading", text: "细节", level: 3 },
    ]);
    expect(document.limitations).toEqual([]);
    expect(document.lineCount).toBe(7);
    expect(document.previewLines[0]).toBe("# 标题");
  });

  it("② JSON 提取顶层键；代码提取启发式签名并如实记局限", () => {
    const jsonDocument = buildFileView({
      realPath: "/ws/data.json",
      sourceText: '{\n  "alpha": 1,\n  "beta": {}\n}\n',
      generatedAtIso: "2026-12-20T00:00:00.000Z",
    });
    expect(jsonDocument.outline.map((entry) => entry.text)).toEqual(["alpha", "beta"]);
    expect(jsonDocument.limitations).toEqual([]);

    const codeDocument = buildFileView({
      realPath: "/ws/app.ts",
      sourceText:
        'import { x } from "./x";\nexport class Foo {}\nexport async function bar() {}\nconst z = 1;\n',
      generatedAtIso: "2026-12-20T00:00:00.000Z",
    });
    expect(codeDocument.outline.map((entry) => entry.text)).toContain("class Foo");
    expect(codeDocument.outline.map((entry) => entry.text)).toContain("function bar");
    expect(codeDocument.limitations.length).toBeGreaterThan(0);
  });

  it("③ 未知类型：无大纲、如实记局限", () => {
    const document = buildFileView({
      realPath: "/ws/blob.bin",
      sourceText: "abc\ndef\n",
      generatedAtIso: "2026-12-20T00:00:00.000Z",
    });
    expect(document.outline).toEqual([]);
    expect(document.limitations[0]).toContain("暂无结构化大纲");
  });
});

describe("FileViewService（缓存与失效对账）", () => {
  it("④ getOrBuild 命中有效缓存；源文件变化后旧缓存失效重建", async () => {
    const service = new FileViewService({ stateDirectory, contentRedactor: DEFAULT_FILE_VIEW_CONTENT_REDACTOR });
    const target = writeWorkspaceFile("a.md", "# 一\n甲\n");
    const first = await service.getOrBuild(target);
    expect(first.outline.map((entry) => entry.text)).toEqual(["一"]);

    // 命中缓存：手工篡改磁盘缓存无效——以 hash 对账为准。
    const cachedAgain = await service.getOrBuild(target);
    expect(cachedAgain.generatedAtIso).toBe(first.generatedAtIso);

    writeFileSync(target, "# 二\n乙\n", "utf8");
    expect(await service.readValid(target)).toBeNull();
    const rebuilt = await service.getOrBuild(target);
    expect(rebuilt.outline.map((entry) => entry.text)).toEqual(["二"]);
    expect(rebuilt.contentHash).not.toBe(first.contentHash);
  });
});

describe("渲染与留痕", () => {
  it("⑤ summary 含大纲与预览；outline 只含结构；事件账本追加 jsonl", async () => {
    const document = buildFileView({
      realPath: "/ws/doc.md",
      sourceText: "# 标题\n正文甲\n正文乙\n",
      generatedAtIso: "2026-12-20T00:00:00.000Z",
    });
    const summary = renderFileViewSummary(document);
    expect(summary).toContain("[file-view summary]");
    expect(summary).toContain("标题");
    expect(summary).toContain("preview:");
    const outline = renderFileViewOutline(document);
    expect(outline).toContain("[file-view outline]");
    expect(outline).toContain("L1 标题");
    expect(outline).not.toContain("preview:");

    const ledger = new ReadViewEventLedger({ stateDirectory });
    await ledger.record({
      kind: "drill-down-original",
      agentInstanceId: "agent-x",
      hierarchyLevel: 1,
      realPath: "/ws/doc.md",
      view: "original",
      atIso: "2026-12-20T00:00:00.000Z",
    });
    const lines = readFileSync(
      path.join(stateDirectory, "read-view-events.jsonl"),
      "utf8",
    ).trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      kind: "drill-down-original",
      agentInstanceId: "agent-x",
    });
  });
});
