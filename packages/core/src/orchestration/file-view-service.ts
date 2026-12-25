/**
 * 二级详略 P1（2026-12-20，见 docs/tasks/TWO_TIER_READ_VIEWS_2026-12-20.md）：
 * **缩略档自动管线与读取视图服务**。
 *
 * 不变量：
 * - 缩略档是从原文**派生的可失效缓存**（contentHash 对账），不是第二份事实来源；
 * - 提取完全确定性（不调模型）：Markdown 标题树、JSON 顶层键、
 *   代码启发式签名行（局限如实记录在 limitations，不冒充完整）；
 * - 缓存键是 realpath 的内容地址（sha256），原文变化即失效重建；
 * - agent 主动登记的 manifest（artifact-manifest-store）是另一套增强层，
 *   本服务绝不写它，避免覆盖人工/模型撰写的摘要。
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { writeAtomicJson } from "../infra/atomic-json.js";

export const FILE_VIEW_SCHEMA_VERSION = 1;
/** 提取规则版本：规则变化时递增，旧缓存自动失效重建。 */
export const FILE_VIEW_POLICY_VERSION = 1;

export type FileViewKind = "summary" | "outline";

export interface FileViewOutlineEntry {
  readonly line: number;
  readonly kind: "heading" | "json-key" | "signature";
  readonly text: string;
  /** 仅 heading：标题层级（1-6）。 */
  readonly level?: number;
}

export interface FileViewDocument {
  readonly schemaVersion: typeof FILE_VIEW_SCHEMA_VERSION;
  readonly policyVersion: number;
  /** 规范化的源文件绝对路径（缓存键的内容）。 */
  readonly realPath: string;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly lineCount: number;
  readonly generatedAtIso: string;
  readonly outline: ReadonlyArray<FileViewOutlineEntry>;
  /** 前若干非空行预览（summary 档的主体）。 */
  readonly previewLines: ReadonlyArray<string>;
  /** 提取局限（如实记录；空数组 = 无已知局限）。 */
  readonly limitations: ReadonlyArray<string>;
}

const MARKDOWN_HEADING_PATTERN = /^(#{1,6})\s+(\S.*)$/;
/** 代码启发式签名（仅作地图用途；漏报如实记 limitations，绝不删改原文）。 */
const CODE_SIGNATURE_PATTERN =
  /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:public\s+|private\s+|protected\s+)?(?:static\s+)?(?:abstract\s+)?(class|interface|enum|struct|trait|impl|fn|func|function|def|type|const|let|var|public|func)\s+([A-Za-z_$][A-Za-z0-9_$]*)/;
const CODE_EXTENSIONS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".py", ".go", ".rs", ".java", ".c", ".h", ".cpp", ".hpp", ".cs",
]);
const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".mdx"]);
const JSON_EXTENSIONS = new Set([".json"]);

const PREVIEW_LINE_LIMIT = 12;
const OUTLINE_ENTRY_LIMIT = 200;

function sha256Text(text: string): string {
  return "sha256:" + createHash("sha256").update(text, "utf8").digest("hex");
}

function extractOutline(
  extension: string,
  lines: ReadonlyArray<string>,
  sourceText: string,
  limitations: string[],
): FileViewOutlineEntry[] {
  const entries: FileViewOutlineEntry[] = [];
  if (MARKDOWN_EXTENSIONS.has(extension)) {
    lines.forEach((line, index) => {
      const match = MARKDOWN_HEADING_PATTERN.exec(line);
      if (match !== null && entries.length < OUTLINE_ENTRY_LIMIT) {
        entries.push({
          line: index + 1,
          kind: "heading",
          text: match[2]!.trim(),
          level: match[1]!.length,
        });
      }
    });
    return entries;
  }
  if (JSON_EXTENSIONS.has(extension)) {
    try {
      const parsed = JSON.parse(sourceText) as unknown;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        for (const key of Object.keys(parsed as Record<string, unknown>)) {
          if (entries.length >= OUTLINE_ENTRY_LIMIT) break;
          const lineIndex = lines.findIndex((line) => line.includes(JSON.stringify(key)));
          entries.push({
            line: lineIndex >= 0 ? lineIndex + 1 : 0,
            kind: "json-key",
            text: key,
          });
        }
      } else {
        limitations.push("JSON 顶层不是对象（数组或标量），无顶层键大纲。");
      }
    } catch {
      limitations.push("JSON 解析失败（可能含注释或尾逗号），仅提供预览。");
    }
    return entries;
  }
  if (CODE_EXTENSIONS.has(extension)) {
    lines.forEach((line, index) => {
      const match = CODE_SIGNATURE_PATTERN.exec(line);
      if (match !== null && entries.length < OUTLINE_ENTRY_LIMIT) {
        entries.push({
          line: index + 1,
          kind: "signature",
          text: match[1]! + " " + match[2]!,
        });
      }
    });
    limitations.push("代码大纲为启发式签名提取，可能不完整；以原文为准。");
    return entries;
  }
  limitations.push("该文件类型暂无结构化大纲，仅提供预览与统计。");
  return entries;
}

/** 从源文本构建缩略档（纯函数，无 I/O）。 */
export function buildFileView(input: {
  readonly realPath: string;
  readonly sourceText: string;
  readonly generatedAtIso: string;
}): FileViewDocument {
  const limitations: string[] = [];
  const lines = input.sourceText.split("\n");
  const extension = path.extname(input.realPath).toLowerCase();
  const outline = extractOutline(extension, lines, input.sourceText, limitations);
  const previewLines: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") continue;
    previewLines.push(line.length > 200 ? line.slice(0, 200) + "…" : line);
    if (previewLines.length >= PREVIEW_LINE_LIMIT) break;
  }
  return {
    schemaVersion: FILE_VIEW_SCHEMA_VERSION,
    policyVersion: FILE_VIEW_POLICY_VERSION,
    realPath: input.realPath,
    contentHash: sha256Text(input.sourceText),
    byteLength: Buffer.byteLength(input.sourceText, "utf8"),
    lineCount: lines.length,
    generatedAtIso: input.generatedAtIso,
    outline,
    previewLines,
    limitations,
  };
}

function cacheFileName(realPath: string): string {
  return createHash("sha256").update(realPath, "utf8").digest("hex") + ".json";
}

export class FileViewService {
  private readonly cacheDirectory: string;

  constructor(input: { readonly stateDirectory: string }) {
    this.cacheDirectory = path.join(input.stateDirectory, "file-views");
  }

  private cachePath(realPath: string): string {
    return path.join(this.cacheDirectory, cacheFileName(realPath));
  }

  /** 读取缓存且仍与源文件一致（hash 对账）的缩略档；失效/缺失 ⇒ null。 */
  async readValid(realPath: string): Promise<FileViewDocument | null> {
    let cached: FileViewDocument;
    try {
      cached = JSON.parse(await fs.readFile(this.cachePath(realPath), "utf8")) as FileViewDocument;
    } catch {
      return null;
    }
    if (
      cached.schemaVersion !== FILE_VIEW_SCHEMA_VERSION ||
      cached.policyVersion !== FILE_VIEW_POLICY_VERSION
    ) {
      return null;
    }
    let sourceText: string;
    try {
      sourceText = await fs.readFile(realPath, "utf8");
    } catch {
      return null;
    }
    return sha256Text(sourceText) === cached.contentHash ? cached : null;
  }

  /** 读源文件、重建并缓存缩略档（写入后与读取缓存失效时调用）。 */
  async rebuild(realPath: string): Promise<FileViewDocument> {
    const sourceText = await fs.readFile(realPath, "utf8");
    const document = buildFileView({
      realPath,
      sourceText,
      generatedAtIso: new Date().toISOString(),
    });
    await fs.mkdir(this.cacheDirectory, { recursive: true });
    await writeAtomicJson(this.cachePath(realPath), document);
    return document;
  }

  /** 读取侧入口：命中有效缓存则返回，否则现场重建（确定性引擎，不调模型）。 */
  async getOrBuild(realPath: string): Promise<FileViewDocument> {
    return (await this.readValid(realPath)) ?? (await this.rebuild(realPath));
  }
}

/** 渲染 summary 档文本（注入模型/回执用；确定性，不补全缺失信息）。 */
export function renderFileViewSummary(document: FileViewDocument): string {
  const lines: string[] = [
    "[file-view summary] " + document.realPath,
    "hash: " + document.contentHash + " · " + String(document.lineCount) + " 行 · " +
      String(document.byteLength) + " 字节",
  ];
  if (document.outline.length > 0) {
    lines.push("outline:");
    for (const entry of document.outline) {
      const indent = entry.level !== undefined ? "  ".repeat(entry.level - 1) : "";
      lines.push(
        "  L" + String(entry.line) + " " + indent + entry.text,
      );
    }
  }
  lines.push("preview:");
  for (const previewLine of document.previewLines) {
    lines.push("  " + previewLine);
  }
  for (const limitation of document.limitations) {
    lines.push("limitation: " + limitation);
  }
  return lines.join("\n");
}

/** 渲染 outline 档文本（只给结构，不给预览正文）。 */
export function renderFileViewOutline(document: FileViewDocument): string {
  const lines: string[] = [
    "[file-view outline] " + document.realPath,
    "hash: " + document.contentHash + " · " + String(document.lineCount) + " 行",
  ];
  if (document.outline.length === 0) {
    lines.push("（无结构化大纲；可用 view=original 读取原文）");
  } else {
    for (const entry of document.outline) {
      const indent = entry.level !== undefined ? "  ".repeat(entry.level - 1) : "";
      lines.push("L" + String(entry.line) + " " + indent + entry.text);
    }
  }
  for (const limitation of document.limitations) {
    lines.push("limitation: " + limitation);
  }
  return lines.join("\n");
}

/**
 * 二级详略 P1（R5 下探留痕）：读取视图事件。
 * 只记事实（谁、哪层、读了哪个文件的哪个档位），不记文件内容。
 */
export interface ReadViewEvent {
  /**
   * - drill-down-original：L1/L2 下探原文；
   * - tier-view-read：读取缩略/大纲档；
   * - boundary-denied（P2/R4）：L3+ 读取越出任务分配文件清单被拒。
   */
  readonly kind: "drill-down-original" | "tier-view-read" | "boundary-denied";
  readonly agentInstanceId: string;
  readonly hierarchyLevel: number | null;
  readonly realPath: string;
  readonly view: "original" | "outline" | "summary";
  readonly atIso: string;
  /** 可选所属 mission（读门禁按 mission 核对 boundary-denied 用；旧记录无此字段回退 agentInstanceId）。 */
  readonly missionIdentifier?: string;
}

/** 事件账本：`<state>/read-view-events.jsonl` 追加写（单调、不改写历史）。 */
export class ReadViewEventLedger {
  private readonly filePath: string;

  constructor(input: { readonly stateDirectory: string }) {
    this.filePath = path.join(input.stateDirectory, "read-view-events.jsonl");
  }

  async record(event: ReadViewEvent): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.appendFile(this.filePath, JSON.stringify(event) + "\n", "utf8");
  }

  /** 只读全部事件（文件不存在或空 ⇒ 空数组；单行损坏跳过该行不中断读取）。 */
  async listEvents(): Promise<ReadViewEvent[]> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const events: ReadViewEvent[] = [];
      for (const line of raw.split("\n")) {
        const trimmed = line.trim();
        if (trimmed === "") continue;
        try {
          events.push(JSON.parse(trimmed) as ReadViewEvent);
        } catch {
          // 跳过损坏行
        }
      }
      return events;
    } catch {
      return [];
    }
  }
}
