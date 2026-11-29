/**
 * P2 续（2026-11-29）：摘要子门面的反例（窄宿主注入、错误码逐字保持）。
 */
import { describe, expect, it, vi } from "vitest";

import { SummaryFacet, type SummaryFacetHost } from "../../../packages/core/src/public-sdk-facets/summary-facet.js";

function buildHost(overrides: Partial<SummaryFacetHost> = {}) {
  const store = {
    listSourceKeys: vi.fn(async () => [
      { sourceKind: "work-archive", sourceIdentifier: "source-1", manifestRevision: 2 },
    ]),
    readManifest: vi.fn(async () => null),
    manifestFileSizeBytes: vi.fn(async () => 0),
  };
  const host: SummaryFacetHost = {
    assertOpen: vi.fn(),
    mainAgentInstanceId: "main-agent-1",
    stateDirectory: "C:/state",
    createSummaryIndexStore: async () => store as never,
    createPublicError: (errorCode, message) => {
      const error = new Error(message);
      (error as Error & { errorCode?: string }).errorCode = errorCode;
      return error;
    },
    ...overrides,
  };
  return { host, store };
}

describe("P2 续：摘要子门面", () => {
  it("① listSummarySources：按主 Agent 实例列出来源并复制视图", async () => {
    const { host, store } = buildHost();
    const facet = new SummaryFacet(host);
    const sources = await facet.listSummarySources();
    expect(sources).toEqual([
      { sourceKind: "work-archive", sourceIdentifier: "source-1", manifestRevision: 2 },
    ]);
    expect(store.listSourceKeys).toHaveBeenCalledWith("main-agent-1");
  });

  it("② readSummaryView：清单不存在 ⇒ summary-not-found（不伪造空页）", async () => {
    const { host } = buildHost();
    const facet = new SummaryFacet(host);
    await expect(
      facet.readSummaryView({ sourceIdentifier: "missing" }),
    ).rejects.toMatchObject({ errorCode: "summary-not-found" });
  });

  it("③ readSummaryView：期望 revision 与现有不一致 ⇒ stale-cursor", async () => {
    const { host, store } = buildHost();
    store.readManifest.mockResolvedValue({
      manifestRevision: 5,
      chunks: [],
      narrativeText: null,
    } as never);
    const facet = new SummaryFacet(host);
    await expect(
      facet.readSummaryView({ sourceIdentifier: "source-1", expectedManifestRevision: 4 }),
    ).rejects.toMatchObject({ errorCode: "stale-cursor" });
  });

  it("④ expandSummarySectionView：章节不存在 ⇒ chunk-not-found", async () => {
    const { host, store } = buildHost();
    store.readManifest.mockResolvedValue({
      manifestRevision: 1,
      chunks: [],
      narrativeText: null,
    } as never);
    const facet = new SummaryFacet(host);
    await expect(
      facet.expandSummarySectionView({ sourceIdentifier: "source-1", chunkIdentifier: "nope" }),
    ).rejects.toMatchObject({ errorCode: "chunk-not-found" });
  });

  it("⑤ 从报告存档发布：无状态目录 ⇒ summary-unavailable（不读盘）", async () => {
    const { host } = buildHost({ stateDirectory: null });
    const facet = new SummaryFacet(host);
    await expect(
      facet.publishReportSummarySourceFromArchive({ missionId: "m", sourceIdentifier: "s" }),
    ).rejects.toMatchObject({ errorCode: "summary-unavailable" });
  });

  it("⑥ publishSummarySource：条目为空 ⇒ manifestRevision=0 的诚实空结果（不发布空清单）", async () => {
    const { host, store } = buildHost();
    const facet = new SummaryFacet(host);
    const outcome = await facet.publishSummarySource({
      sourceKind: "conversation",
      sourceIdentifier: "session-empty",
      turns: [],
    });
    expect(outcome).toMatchObject({
      sourceKind: "conversation",
      sourceIdentifier: "session-empty",
      manifestRevision: 0,
      chunkCount: 0,
      entryCount: 0,
    });
    expect(store.readManifest).not.toHaveBeenCalled();
  });

  it("⑦ publishSummarySource：未知来源种类 ⇒ unsupported-summary-source-kind（fail-closed）", async () => {
    const { host } = buildHost();
    const facet = new SummaryFacet(host);
    await expect(
      facet.publishSummarySource({
        sourceKind: "unknown-kind",
        sourceIdentifier: "x",
      } as never),
    ).rejects.toMatchObject({ errorCode: "unsupported-summary-source-kind" });
  });

  it("⑧ 关闭态 ⇒ 所有入口先拒绝（不触达存储）", async () => {
    const { host, store } = buildHost({
      assertOpen: () => {
        throw new Error("application-closed");
      },
    });
    const facet = new SummaryFacet(host);
    await expect(facet.listSummarySources()).rejects.toThrow("application-closed");
    expect(store.listSourceKeys).not.toHaveBeenCalled();
  });
});
