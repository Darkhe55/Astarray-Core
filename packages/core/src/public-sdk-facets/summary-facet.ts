/**
 * P2 续（2026-11-29）：**摘要（SUM-01/02）子门面**。
 *
 * 从 `public-sdk.ts` 抽出五个摘要方法（发布来源、从报告存档发布、列来源、读视图、展开章节）：
 * 行为逐字保留；宿主以窄接口注入状态目录、主 Agent 实例、索引存储与错误构造。
 *
 * 纪律：不新增/不改变对外语义；未知/缺失数据按既有错误码如实抛错，不伪造空成功。
 */
import type { SummaryChunk, SummaryDetailLevel } from "../summarization/summary-manifest.js";
import {
  createManifestChunkReader,
  createSummaryCursor,
  readSummaryPage,
} from "../summarization/summary-manifest.js";
import {
  buildConversationSummaryEntries,
  buildDeferredFileSummaryEntries,
  buildLocalExtractiveNarrative,
  buildReportSummaryEntries,
  buildWorkArchiveSummaryEntries,
  type ConversationSummaryTurn,
  type DeferredFileSummaryRecord,
  type ReportSummaryRecord,
} from "../summarization/summary-source-adapters.js";
import { measureSummaryOperation } from "../summarization/summary-resource-metrics.js";
import { advanceSummaryGeneration } from "../summarization/summary-generation-service.js";
import type { SummaryIndexStore } from "../summarization/summary-index-store.js";
import type { SummarySourceEntry } from "../summarization/summary-fact-extractor.js";
import type {
  PublicSummaryBuildResult,
  PublicSummaryChunkView,
  PublicSummarySectionView,
  PublicSummarySourceSummary,
  PublicSummaryView,
} from "../public-sdk-types.js";

export interface SummaryFacetHost {
  assertOpen(): void;
  readonly mainAgentInstanceId: string;
  readonly stateDirectory: string | null;
  createSummaryIndexStore(): Promise<SummaryIndexStore>;
  createPublicError(errorCode: string, message: string): Error;
}

export class SummaryFacet {
  constructor(private readonly host: SummaryFacetHost) {}

  async publishSummarySource(input: {
    sourceIdentifier: string;
    detailLevel?: SummaryDetailLevel;
  } & (
    | { sourceKind: "conversation"; turns: ConversationSummaryTurn[] }
    | { sourceKind: "report"; reports: ReportSummaryRecord[] }
    | { sourceKind: "deferred-file"; deferredFiles: DeferredFileSummaryRecord[] }
  )): Promise<{
    sourceKind: PublicSummarySourceSummary["sourceKind"];
    sourceIdentifier: string;
    manifestRevision: number;
    chunkCount: number;
    coveredThroughSourceRevision: number;
    entryCount: number;
    generatorVersion: string;
  }> {
    this.host.assertOpen();
    const store = await this.host.createSummaryIndexStore();
    const generatorVersion = "local-extractive-1";
    const sourceIdentifier = input.sourceIdentifier;
    const emptyOutcome = () => ({
      sourceKind: input.sourceKind,
      sourceIdentifier,
      manifestRevision: 0,
      chunkCount: 0,
      coveredThroughSourceRevision: 0,
      entryCount: 0,
      generatorVersion,
    });

    let entries: SummarySourceEntry[];
    switch (input.sourceKind) {
      case "conversation": {
        entries = buildConversationSummaryEntries({
          sessionIdentifier: sourceIdentifier,
          turns: input.turns,
        });
        break;
      }
      case "report": {
        entries = buildReportSummaryEntries({ reports: input.reports });
        break;
      }
      case "deferred-file": {
        entries = buildDeferredFileSummaryEntries({
          deferredFiles: input.deferredFiles,
        });
        break;
      }
      default: {
        // 类型系统已排除；此处 fail-closed（不猜测来源种类）。
        throw this.host.createPublicError(
          "unsupported-summary-source-kind",
          "不支持的摘要来源种类：" + String((input as { sourceKind?: unknown }).sourceKind),
        );
      }
    }

    if (entries.length === 0) {
      return emptyOutcome();
    }

    const generation = await advanceSummaryGeneration({
      store,
      agentInstanceId: this.host.mainAgentInstanceId,
      sourceKind: input.sourceKind,
      sourceIdentifier,
      entries,
      narrativeGenerator: {
        generateNarrative: async (generationInput) =>
          buildLocalExtractiveNarrative(generationInput.facts),
      },
      generatorVersion,
    });
    if (generation.manifest === null) {
      return emptyOutcome();
    }
    return {
      sourceKind: input.sourceKind,
      sourceIdentifier,
      manifestRevision: generation.manifest.manifestRevision,
      chunkCount: generation.manifest.chunks.length,
      coveredThroughSourceRevision: generation.manifest.coveredThroughSourceRevision,
      entryCount: entries.length,
      generatorVersion,
    };
  }

  /** 从真实报告存档取数并发布报告来源摘要。 */
  async publishReportSummarySourceFromArchive(input: {
    missionId: string;
    sourceIdentifier: string;
    detailLevel?: SummaryDetailLevel;
  }): Promise<{
    sourceKind: PublicSummarySourceSummary["sourceKind"];
    sourceIdentifier: string;
    manifestRevision: number;
    chunkCount: number;
    coveredThroughSourceRevision: number;
    entryCount: number;
    generatorVersion: string;
  }> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "summary-unavailable",
        "应用未绑定状态目录，无法读取报告存档",
      );
    }
    const { MainAgentReportArchiveIngestor } = await import(
      "../orchestration/main-agent-report-archive.js"
    );
    const ingestor = new MainAgentReportArchiveIngestor({
      baseDirectory: this.host.stateDirectory,
    });
    const indexEntries = await ingestor.readIndex(input.missionId);
    const reports: Array<{
      reportIdentifier: string;
      taskIdentifier: string;
      summaryText: string;
      recordedAtIso: string;
    }> = [];
    for (const indexEntry of indexEntries) {
      const report = await ingestor.readReport(input.missionId, indexEntry.reportId);
      if (report === null) {
        /** 索引有、正文不可读 ⇒ **跳过该条**，不让整批失败。 */
        continue;
      }
      reports.push({
        reportIdentifier: report.reportId,
        taskIdentifier: report.taskBundleId,
        summaryText: report.summary,
        recordedAtIso: report.createdAtIso,
      });
    }
    return await this.publishSummarySource({
      sourceKind: "report",
      sourceIdentifier: input.sourceIdentifier,
      reports,
      ...(input.detailLevel === undefined ? {} : { detailLevel: input.detailLevel }),
    });
  }

  /**
   * 把一个 mission 的真实工作存档（多个 Agent 个体存档）汇总为摘要来源并原子发布。
   * 生成器默认是本地抽取式（`local-extractive-1`，不调用模型）；真实模型生成器由 SUM-02 接入。
   */
  async summarizeArchivedMission(input: {
    missionId: string;
  }): Promise<PublicSummaryBuildResult> {
    this.host.assertOpen();
    const store = await this.host.createSummaryIndexStore();
    const { AgentWorkArchiveStore } = await import(
      "../orchestration/work-archive-store.js"
    );
    const archiveStore = new AgentWorkArchiveStore({
      baseDirectory: this.host.stateDirectory ?? "",
    });
    const agentInstanceIds = await archiveStore.listAgentIdsWithArchive(input.missionId);
    const sources: Array<{
      missionId: string;
      agentInstanceId: string;
      entries: Array<{
        archiveEntryId: string;
        recordedAtIso: string;
        taskId: string | null;
        entryType:
          | "assignment"
          | "progress"
          | "decision"
          | "result"
          | "failure"
          | "handoff";
        summary: string;
        artifactReferences: string[];
      }>;
    }> = [];
    for (const agentInstanceId of agentInstanceIds) {
      const archive = await archiveStore.readArchive(input.missionId, agentInstanceId);
      if (archive === null || archive.entries.length === 0) {
        continue;
      }
      sources.push({ missionId: input.missionId, agentInstanceId, entries: archive.entries });
    }
    const entries = buildWorkArchiveSummaryEntries(sources);
    const ownerAgentInstanceId = this.host.mainAgentInstanceId;
    const generatorVersion = "local-extractive-1";
    const generation = await advanceSummaryGeneration({
      store,
      agentInstanceId: ownerAgentInstanceId,
      sourceKind: "work-archive",
      sourceIdentifier: input.missionId,
      entries,
      narrativeGenerator: {
        generateNarrative: async (generationInput) =>
          buildLocalExtractiveNarrative(generationInput.facts),
      },
      generatorVersion,
    });
    if (generation.manifest === null) {
      return {
        sourceIdentifier: input.missionId,
        manifestRevision: 0,
        chunkCount: 0,
        coveredThroughSourceRevision: 0,
        entryCount: entries.length,
        generatorVersion,
      };
    }
    return {
      sourceIdentifier: input.missionId,
      manifestRevision: generation.manifest.manifestRevision,
      chunkCount: generation.manifest.chunks.length,
      coveredThroughSourceRevision: generation.manifest.coveredThroughSourceRevision,
      entryCount: entries.length,
      generatorVersion,
    };
  }

  async listSummarySources(): Promise<PublicSummarySourceSummary[]> {
    this.host.assertOpen();
    const store = await this.host.createSummaryIndexStore();
    const views = await store.listSourceKeys(this.host.mainAgentInstanceId);
    return views.map((view) => ({ ...view }));
  }

  /** 默认摘要读取（四级详细度）。`expectedManifestRevision` 用于翻页一致性。 */
  async readSummaryView(input: {
    sourceIdentifier: string;
    sourceKind?: PublicSummarySourceSummary["sourceKind"];
    detailLevel?: SummaryDetailLevel;
    pageSize?: number;
    pageIndex?: number;
    expectedManifestRevision?: number;
    maximumExcerptCharacters?: number;
    maximumReturnUnitCount?: number;
  }): Promise<PublicSummaryView> {
    this.host.assertOpen();
    const store = await this.host.createSummaryIndexStore();
    const key = {
      agentInstanceId: this.host.mainAgentInstanceId,
      sourceKind: input.sourceKind ?? ("work-archive" as const),
      sourceIdentifier: input.sourceIdentifier,
    };
    const manifest = await store.readManifest(key);
    if (manifest === null) {
      throw this.host.createPublicError(
        "summary-not-found",
        "没有已发布的摘要来源: " + input.sourceIdentifier,
      );
    }
    if (
      input.expectedManifestRevision !== undefined &&
      input.expectedManifestRevision !== manifest.manifestRevision
    ) {
      throw this.host.createPublicError(
        "stale-cursor",
        "摘要清单已前进（期望 r" +
          String(input.expectedManifestRevision) +
          "，现有 r" +
          String(manifest.manifestRevision) +
          "），请重新取页",
      );
    }
    const detailLevel = input.detailLevel ?? "summary";
    const cursor = createSummaryCursor({
      manifest,
      detailLevel,
      nextChunkIndex: input.pageIndex ?? 0,
    });
    const page = readSummaryPage({
      manifest,
      cursor,
      pageSize: input.pageSize ?? 10,
      chunkReader: createManifestChunkReader(manifest),
      ...(input.maximumReturnUnitCount !== undefined
        ? { maximumReturnUnitCount: input.maximumReturnUnitCount }
        : {}),
    });
    const maximumExcerptCharacters = input.maximumExcerptCharacters ?? 400;
    const { metrics } = await measureSummaryOperation({
      operation: async () => page,
      readManifestFileBytes: async () => store.manifestFileSizeBytes(key),
      extract: (measured) => ({
        chunkCount: manifest.chunks.length,
        narrativeCharacterCount: manifest.narrativeText?.length ?? 0,
        returnedUnitCount: measured.returnedUnitCount,
        sourceAccessCount: 0,
        isReturnBounded: measured.isReturnBounded,
        diskReadOperationCount: 1,
      }),
    });
    return {
      kind: "page",
      sourceIdentifier: input.sourceIdentifier,
      detailLevel,
      manifestRevision: manifest.manifestRevision,
      chunks: page.chunks.map((chunk) =>
        this.toPublicSummaryChunk(chunk, maximumExcerptCharacters),
      ),
      hasMore: page.nextCursor !== null,
      nextPageIndex: page.nextCursor?.nextChunkIndex ?? null,
      coverage: {
        coveredThroughSourceRevision: page.coverage.coveredThroughSourceRevision,
        pendingSourceRevisions: [...page.coverage.pendingSourceRevisions],
        chunkCount: page.coverage.chunkCount,
      },
      themeSummaries: page.themeSummaries,
      isReturnBounded: page.isReturnBounded,
      returnedUnitCount: page.returnedUnitCount,
      resourceMetrics: { ...metrics },
    };
  }

  /** 章节展开：定点取一节（有界节选 + 证据指针）。 */
  async expandSummarySectionView(input: {
    sourceIdentifier: string;
    chunkIdentifier: string;
    sourceKind?: PublicSummarySourceSummary["sourceKind"];
    maximumExcerptCharacters?: number;
  }): Promise<PublicSummarySectionView> {
    this.host.assertOpen();
    const store = await this.host.createSummaryIndexStore();
    const key = {
      agentInstanceId: this.host.mainAgentInstanceId,
      sourceKind: input.sourceKind ?? ("work-archive" as const),
      sourceIdentifier: input.sourceIdentifier,
    };
    const manifest = await store.readManifest(key);
    if (manifest === null) {
      throw this.host.createPublicError(
        "summary-not-found",
        "没有已发布的摘要来源: " + input.sourceIdentifier,
      );
    }
    const chunk = manifest.chunks.find(
      (candidate) => candidate.chunkIdentifier === input.chunkIdentifier,
    );
    if (chunk === undefined) {
      throw this.host.createPublicError(
        "chunk-not-found",
        "摘要清单中不存在该章节: " + input.chunkIdentifier,
      );
    }
    const maximumExcerptCharacters = input.maximumExcerptCharacters ?? 800;
    const { metrics } = await measureSummaryOperation({
      operation: async () => chunk,
      readManifestFileBytes: async () => store.manifestFileSizeBytes(key),
      extract: () => ({
        chunkCount: manifest.chunks.length,
        narrativeCharacterCount: manifest.narrativeText?.length ?? 0,
        returnedUnitCount: chunk.estimatedUnitCount,
        sourceAccessCount: 0,
        isReturnBounded: chunk.summaryText.length > maximumExcerptCharacters,
        diskReadOperationCount: 1,
      }),
    });
    return {
      kind: "section",
      sourceIdentifier: input.sourceIdentifier,
      chunkIdentifier: chunk.chunkIdentifier,
      sourceRevisionFrom: chunk.sourceRevisionFrom,
      sourceRevisionTo: chunk.sourceRevisionTo,
      manifestRevision: manifest.manifestRevision,
      excerpt: chunk.summaryText.slice(0, maximumExcerptCharacters),
      isExcerptBounded: chunk.summaryText.length > maximumExcerptCharacters,
      narrativeExcerpt:
        manifest.narrativeText === null
          ? null
          : manifest.narrativeText.slice(0, maximumExcerptCharacters),
      evidencePointers: chunk.evidencePointers.map((pointer) => ({
        sourceIdentifier: pointer.sourceIdentifier,
        sourceRevision: pointer.sourceRevision,
        contentHash: pointer.contentHash,
      })),
      resourceMetrics: { ...metrics },
    };
  }

  private toPublicSummaryChunk(
    chunk: SummaryChunk,
    maximumExcerptCharacters: number,
  ): PublicSummaryChunkView {
    return {
      chunkIdentifier: chunk.chunkIdentifier,
      sourceRevisionFrom: chunk.sourceRevisionFrom,
      sourceRevisionTo: chunk.sourceRevisionTo,
      themeIdentifier: chunk.themeIdentifier,
      excerpt: chunk.summaryText.slice(0, maximumExcerptCharacters),
      isExcerptBounded: chunk.summaryText.length > maximumExcerptCharacters,
      evidencePointers: chunk.evidencePointers.map((pointer) => ({
        sourceIdentifier: pointer.sourceIdentifier,
        sourceRevision: pointer.sourceRevision,
        contentHash: pointer.contentHash,
      })),
    };
  }
}
