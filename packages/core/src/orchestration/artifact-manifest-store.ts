/**
 * 2026-12-03（A2）：主 Agent 文档产物清单。
 *
 * 设计约束：
 * - 主 Agent 只看 manifest（摘要/关键点/章节），不看全文；
 * - manifest 必须绑定项目内真实文件；
 * - 路径、hash、章节、摘要长度全部校验；
 * - 校验失败一律拒绝，不返回“看起来成功”的空清单。
 */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { writeAtomicJson } from "../infra/atomic-json.js";

export interface ArtifactManifestSection {
  readonly title: string;
  readonly anchor: string;
  readonly summary: string;
}

export interface ArtifactManifest {
  readonly artifactIdentifier: string;
  readonly projectIdentifier: string;
  readonly title: string;
  readonly mimeType: string;
  readonly artifactPath: string;
  readonly summary: string;
  readonly keyPoints: ReadonlyArray<string>;
  readonly sections: ReadonlyArray<ArtifactManifestSection>;
  readonly createdByAgentInstanceIdentifier: string | null;
  readonly sourceMissionIdentifier: string | null;
  readonly contentHash: string;
  readonly byteLength: number;
  readonly isTruncatedForMainAgent: true;
  readonly createdAtIso: string;
}

export interface ArtifactManifestLimits {
  readonly maxSummaryCharacters: number;
  readonly maxKeyPoints: number;
  readonly maxSections: number;
  readonly maxTitleCharacters: number;
  readonly maxSectionSummaryCharacters: number;
}

export const ARTIFACT_MANIFEST_DEFAULT_LIMITS: ArtifactManifestLimits = {
  maxSummaryCharacters: 1200,
  maxKeyPoints: 7,
  maxSections: 50,
  maxTitleCharacters: 200,
  maxSectionSummaryCharacters: 400,
};

export const ARTIFACT_IDENTIFIER_PATTERN = /^artifact-[A-Za-z0-9][A-Za-z0-9-]*$/;
export const ANCHOR_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
export const MIME_TYPE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9.+-]*\/[a-zA-Z0-9][a-zA-Z0-9.+-]*$/;

function fail(message: string): never {
  throw new DomainError("artifact-manifest-invalid", message);
}

function isInsideRoot(rootRealPath: string, candidatePath: string): boolean {
  const relative = path.relative(rootRealPath, candidatePath);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

async function hashFile(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve());
  });
  return "sha256:" + hash.digest("hex");
}

export class ArtifactManifestStore {
  private readonly baseDirectory: string;
  private readonly limits: ArtifactManifestLimits;

  constructor(input: {
    readonly stateDirectory: string;
    readonly limits?: Partial<ArtifactManifestLimits>;
  }) {
    this.baseDirectory = path.join(input.stateDirectory, "artifacts", "manifests");
    this.limits = {
      ...ARTIFACT_MANIFEST_DEFAULT_LIMITS,
      ...(input.limits ?? {}),
    };
  }

  private directoryFor(projectIdentifier: string): string {
    const safeProject = projectIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    return path.join(this.baseDirectory, safeProject === "" ? "_empty" : safeProject);
  }

  private pathFor(projectIdentifier: string, artifactIdentifier: string): string {
    return path.join(this.directoryFor(projectIdentifier), artifactIdentifier + ".json");
  }

  async get(
    projectIdentifier: string,
    artifactIdentifier: string,
  ): Promise<ArtifactManifest | null> {
    try {
      const raw = await fs.readFile(
        this.pathFor(projectIdentifier, artifactIdentifier),
        "utf8",
      );
      return JSON.parse(raw) as ArtifactManifest;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async list(projectIdentifier: string): Promise<ReadonlyArray<ArtifactManifest>> {
    let fileNames: string[];
    try {
      fileNames = await fs.readdir(this.directoryFor(projectIdentifier));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const manifests: ArtifactManifest[] = [];
    for (const fileName of fileNames) {
      if (!fileName.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(
          path.join(this.directoryFor(projectIdentifier), fileName),
          "utf8",
        );
        manifests.push(JSON.parse(raw) as ArtifactManifest);
      } catch {
        // 单个损坏文件不应吞掉其它清单；由 get 明确报错。
      }
    }
    return manifests.sort((left, right) =>
      right.createdAtIso.localeCompare(left.createdAtIso),
    );
  }

  /**
   * 2026-12-03（A6）：仅由用户触发的文档预览读取。
   * 不进入模型上下文；读取时复核路径与 hash，文件被修改即拒绝。
   */
  async readContent(input: {
    readonly projectIdentifier: string;
    readonly projectRootPath: string;
    readonly artifactIdentifier: string;
    readonly maxBytes?: number;
  }): Promise<{
    readonly manifest: ArtifactManifest;
    readonly content: string;
    readonly isTruncated: boolean;
  }> {
    const manifest = await this.get(input.projectIdentifier, input.artifactIdentifier);
    if (manifest === null) fail("文档产物不存在：" + input.artifactIdentifier);
    if (!manifest.mimeType.startsWith("text/") && manifest.mimeType !== "application/json") {
      fail("暂不支持该类型的文本预览：" + manifest.mimeType);
    }
    const rootRealPath = await fs.realpath(input.projectRootPath).catch(() => null);
    if (rootRealPath === null) fail("项目根目录不存在。");
    const fileRealPath = await fs.realpath(
      path.resolve(input.projectRootPath, manifest.artifactPath),
    ).catch(() => null);
    if (fileRealPath === null) fail("文档文件已不存在：" + manifest.artifactPath);
    if (!isInsideRoot(rootRealPath, fileRealPath)) {
      fail("文档文件越出项目根目录：" + manifest.artifactPath);
    }
    const currentHash = await hashFile(fileRealPath);
    if (currentHash !== manifest.contentHash) {
      fail("文档文件已变更，hash 与 manifest 不一致。");
    }
    const maxBytes = Math.max(1, Math.min(input.maxBytes ?? 64 * 1024, 256 * 1024));
    const content = await fs.readFile(fileRealPath);
    const isTruncated = content.byteLength > maxBytes;
    return {
      manifest,
      content: content.subarray(0, maxBytes).toString("utf8"),
      isTruncated,
    };
  }
  async register(input: {
    readonly projectIdentifier: string;
    readonly projectRootPath: string;
    readonly artifactPath: string;
    readonly title: string;
    readonly summary: string;
    readonly keyPoints: ReadonlyArray<string>;
    readonly sections?: ReadonlyArray<{
      readonly title: string;
      readonly anchor: string;
      readonly summary: string;
    }>;
    readonly mimeType?: string;
    readonly artifactIdentifier?: string;
    readonly createdByAgentInstanceIdentifier?: string | null;
    readonly sourceMissionIdentifier?: string | null;
    readonly expectedContentHash?: string;
  }): Promise<ArtifactManifest> {
    const artifactIdentifier =
      input.artifactIdentifier ?? "artifact-" + randomUUID().slice(0, 8);
    if (!ARTIFACT_IDENTIFIER_PATTERN.test(artifactIdentifier)) {
      fail(
        "artifactIdentifier 非法：需匹配 ^artifact-[A-Za-z0-9][A-Za-z0-9-]*$" +
          "（必须以 artifact- 开头、后接字母或数字，其余仅含字母、数字和连字符 -；" +
          "合法示例：artifact-report-a、artifact-v1；不要传 UUID 或 urn）。可不传 artifactIdentifier 由系统自动生成。收到值：" +
          JSON.stringify(artifactIdentifier),
      );
    }
    if (input.title.trim() === "") {
      fail('标题不能为空：title 需为非空字符串（示例："数据整理报告"）。收到值：' + JSON.stringify(input.title));
    }
    if (input.title.length > this.limits.maxTitleCharacters) {
      fail(`标题超过长度上限（上限 ${String(this.limits.maxTitleCharacters)} 字符，当前 ${String(input.title.length)} 字符，示例：简短报告标题）。`);
    }
    if (input.summary.trim() === "") {
      fail('摘要不能为空：summary 需为非空字符串（示例："汇总了输入数据并生成三张图表"）。收到值：' + JSON.stringify(input.summary));
    }
    if (input.summary.length > this.limits.maxSummaryCharacters) {
      fail(
        `摘要超过长度上限：主 Agent 不应接收全文（上限 ${String(this.limits.maxSummaryCharacters)} 字符，当前 ${String(input.summary.length)} 字符，请压缩为要点概述）。`,
      );
    }
    if (input.keyPoints.length === 0) {
      fail('至少需要一个关键点：keyPoints 需为非空字符串数组（示例：["核心结论一"]）。');
    }
    if (input.keyPoints.length > this.limits.maxKeyPoints) {
      fail(`关键点数量超过上限（最多 ${String(this.limits.maxKeyPoints)} 条，当前 ${String(input.keyPoints.length)} 条）。`);
    }
    for (const keyPoint of input.keyPoints) {
      if (keyPoint.trim() === "") fail('关键点不能为空：每条 keyPoints 需为非空字符串（示例："结论一"）。收到值：' + JSON.stringify(keyPoint));
    }
    const sections = input.sections ?? [];
    if (sections.length > this.limits.maxSections) {
      fail("章节数量超过上限。");
    }
    const seenAnchors = new Set<string>();
    for (const section of sections) {
      if (!ANCHOR_PATTERN.test(section.anchor)) {
        fail(
          "章节 anchor 非法：需匹配 ^[a-z0-9][a-z0-9-]*$" +
            "（小写字母或数字开头，仅含小写字母、数字和连字符 -，不含大写/下划线/中文；合法示例：overview、section-1）。收到值：" +
            JSON.stringify(section.anchor),
        );
      }
      if (seenAnchors.has(section.anchor)) {
        fail("章节 anchor 重复：" + section.anchor + "（同一文档内 anchor 需唯一，合法示例：overview、details-2）。");
      }
      seenAnchors.add(section.anchor);
      if (section.title.trim() === "") fail('章节标题不能为空：sections.title 需为非空字符串（示例："核心结论"）。');
      if (section.summary.length > this.limits.maxSectionSummaryCharacters) {
        fail(`章节摘要超过长度上限（上限 ${String(this.limits.maxSectionSummaryCharacters)} 字符，当前 ${String(section.summary.length)} 字符）。`);
      }
    }
    const mimeType = input.mimeType ?? "text/markdown";
    if (!MIME_TYPE_PATTERN.test(mimeType)) {
      fail(
        "mimeType 非法：需匹配 ^[a-zA-Z0-9][a-zA-Z0-9.+-]*/[a-zA-Z0-9][a-zA-Z0-9.+-]*$" +
          "（标准 type/subtype 形态；合法示例：text/markdown、application/json、text/csv）。收到值：" +
          JSON.stringify(mimeType),
      );
    }

    if (path.isAbsolute(input.artifactPath)) {
      fail('artifactPath 必须是项目内相对路径（示例："reports/summary.md"）。收到值：' + JSON.stringify(input.artifactPath));
    }
    const rootRealPath = await fs.realpath(input.projectRootPath).catch(() => null);
    if (rootRealPath === null) fail("项目根目录不存在。");
    const candidateAbsolutePath = path.resolve(input.projectRootPath, input.artifactPath);
    const fileRealPath = await fs.realpath(candidateAbsolutePath).catch(() => null);
    if (fileRealPath === null) fail("产出文件不存在：" + input.artifactPath);
    if (!isInsideRoot(rootRealPath, fileRealPath)) {
      fail("产出文件越出项目根目录：" + input.artifactPath);
    }
    const stats = await fs.stat(fileRealPath);
    if (!stats.isFile()) fail("产出路径不是文件：" + input.artifactPath);
    const contentHash = await hashFile(fileRealPath);
    if (
      input.expectedContentHash !== undefined &&
      input.expectedContentHash !== contentHash
    ) {
      fail("产出文件 hash 与声明不一致。");
    }

    const existing = await this.get(input.projectIdentifier, artifactIdentifier);
    if (existing !== null) fail("artifactIdentifier 已存在：" + artifactIdentifier);

    const manifest: ArtifactManifest = {
      artifactIdentifier,
      projectIdentifier: input.projectIdentifier,
      title: input.title.trim(),
      mimeType,
      artifactPath: path.relative(rootRealPath, fileRealPath).split(path.sep).join("/"),
      summary: input.summary.trim(),
      keyPoints: input.keyPoints.map((point) => point.trim()),
      sections: sections.map((section) => ({
        title: section.title.trim(),
        anchor: section.anchor,
        summary: section.summary.trim(),
      })),
      createdByAgentInstanceIdentifier:
        input.createdByAgentInstanceIdentifier ?? null,
      sourceMissionIdentifier: input.sourceMissionIdentifier ?? null,
      contentHash,
      byteLength: stats.size,
      isTruncatedForMainAgent: true,
      createdAtIso: new Date().toISOString(),
    };
    await writeAtomicJson(
      this.pathFor(input.projectIdentifier, artifactIdentifier),
      manifest,
    );
    return manifest;
  }
}
const DOCUMENT_ARTIFACT_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".txt",
  ".rst",
  ".html",
  ".htm",
  ".pdf",
  ".docx",
  ".pptx",
  ".xlsx",
]);

export function isDocumentArtifactPath(artifactPath: string): boolean {
  return DOCUMENT_ARTIFACT_EXTENSIONS.has(path.extname(artifactPath).toLowerCase());
}

/**
 * A3 完成门禁：文档类产物必须有同一 mission 的 manifest。
 * 非文档产物（脚本/图片等）不触发本门禁。
 */
export async function evaluateDocumentArtifactManifestGuard(input: {
  readonly store: ArtifactManifestStore;
  readonly projectIdentifier: string;
  readonly sourceMissionIdentifier: string;
  readonly artifactPaths: ReadonlyArray<string>;
}): Promise<{ readonly isAllowed: boolean; readonly reason: string | null }> {
  const documentPaths = input.artifactPaths
    .map((artifactPath) => artifactPath.split(path.sep).join("/"))
    .filter((artifactPath) => isDocumentArtifactPath(artifactPath));
  if (documentPaths.length === 0) return { isAllowed: true, reason: null };
  const manifests = await input.store.list(input.projectIdentifier);
  const coveredPaths = new Set(
    manifests
      .filter((manifest) => manifest.sourceMissionIdentifier === input.sourceMissionIdentifier)
      .map((manifest) => manifest.artifactPath),
  );
  const missing = documentPaths.filter((artifactPath) => !coveredPaths.has(artifactPath));
  if (missing.length === 0) return { isAllowed: true, reason: null };
  return {
    isAllowed: false,
    reason: "文档任务缺少 manifest：" + missing.join(", "),
  };
}