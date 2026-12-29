/**
 * 摘要分块 → 公共只读视图（2026-12-30，从 public-sdk.ts 拆出）。
 *
 * 纯函数（无运行时依赖），行为逐字保留。
 */
import type { PublicSummaryChunkView } from "./public-sdk-types.js";
import type { SummaryChunk } from "./summarization/summary-manifest.js";

export function toPublicSummaryChunk(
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
