/**
 * 任务结果权威摘要捕获子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 captureAuthoritativeResult（行为逐字保留）：对 mission 终态读取摘要做有界重试（最多 20 次、间隔 25ms），
 * 写回 record.summaryPreview；读取失败不改变已确认的权威状态。
 */
type AuthoritativeTaskRecord = {
  missionIdentifier: string | null;
  summaryPreview: string | null;
};

export interface AuthoritativeResultFacetHost {
  readonly runtime: {
    readMissionResultSummaries(
      missionIdentifier: string,
    ): Promise<ReadonlyArray<{ readonly summary: string }>>;
  };
}

export class AuthoritativeResultFacet {
  constructor(private readonly host: AuthoritativeResultFacetHost) {}

async captureAuthoritativeResult(record: AuthoritativeTaskRecord): Promise<void> {
    if (record.missionIdentifier === null) {
      return;
    }
    try {
      // mission 终态可能先于 Worker 存档写入到达：有界重试，避免结果预览偶发为空。
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const summaries = await this.host.runtime.readMissionResultSummaries(
          record.missionIdentifier,
        );
        const lastSummary = summaries.at(-1);
        if (lastSummary !== undefined && lastSummary.summary.length > 0) {
          record.summaryPreview = lastSummary.summary;
          return;
        }
        if (attempt < 19) {
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      }
    } catch {
      // 结果读取失败不改变已确认的权威状态
    }
  }
}
