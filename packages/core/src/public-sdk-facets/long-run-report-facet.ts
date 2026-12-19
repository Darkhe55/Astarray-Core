/**
 * 长任务汇报子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 抽出 `runLongRunReportSweep`（行为/签名逐字保留）；汇报生成 `produceLongRunReport` 仍由
 * facade 回调注入（它使用会话与主 Agent 回合，属于主 Agent 交互域）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { LongRunReportStore } from "../orchestration/long-run-report-store.js";

export interface LongRunReportFacetHost {
  readonly stateDirectory: string | null;
  readonly longRunReportThresholdMs: number;
  produceLongRunReport(input: {
    readonly missionIdentifier: string;
    readonly promptText: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly elapsedMs: number;
  }): Promise<void>;
}

export class LongRunReportFacet {
  constructor(private readonly host: LongRunReportFacetHost) {}

async runLongRunReportSweep(): Promise<void> {
    const stateDirectory = this.host.stateDirectory;
    if (stateDirectory === null || this.host.longRunReportThresholdMs <= 0) return;
    const missionsDirectory = path.join(stateDirectory, "missions");
    const entries = await fs
      .readdir(missionsDirectory, { withFileTypes: true })
      .catch(() => null);
    if (entries === null) return;
    const store = new LongRunReportStore({ stateDirectory });
    const reportedAtByMission = await store.readAll();
    const nowMs = Date.now();
    for (const entry of entries) {
      /** mission-main-* 是主 Agent 回复类记录，不产生汇报对象。 */
      if (
        !entry.isDirectory() ||
        !entry.name.startsWith("mission-") ||
        entry.name.startsWith("mission-main-")
      ) {
        continue;
      }
      const summary = await fs
        .readFile(path.join(missionsDirectory, entry.name, "summary.json"), "utf8")
        .then(
          (raw) =>
            JSON.parse(raw) as {
              status?: unknown;
              createdAtIso?: unknown;
              prompt?: unknown;
              projectIdentifier?: unknown;
              conversationIdentifier?: unknown;
            },
        )
        .catch(() => null);
      if (summary === null || summary.status !== "running") continue;
      if (typeof summary.createdAtIso !== "string") continue;
      const createdAtMs = Date.parse(summary.createdAtIso);
      if (!Number.isFinite(createdAtMs)) continue;
      const reportedAtIso = reportedAtByMission[entry.name];
      const baselineMs =
        reportedAtIso === undefined ? createdAtMs : Date.parse(reportedAtIso);
      if (!Number.isFinite(baselineMs)) continue;
      if (nowMs - baselineMs < this.host.longRunReportThresholdMs) continue;
      /**
       * 先落汇报时刻再生成：模型故障也不会在下一扫描周期风暴重试
       * （下一轮仍按阈值后移，不会每 60s 打一次）。
       */
      await store
        .markReported(entry.name, new Date(nowMs).toISOString())
        .catch(() => undefined);
      await this.host.produceLongRunReport({
        missionIdentifier: entry.name,
        promptText: typeof summary.prompt === "string" ? summary.prompt : "",
        ...(typeof summary.projectIdentifier === "string"
          ? { projectIdentifier: summary.projectIdentifier }
          : {}),
        ...(typeof summary.conversationIdentifier === "string"
          ? { conversationIdentifier: summary.conversationIdentifier }
          : {}),
        elapsedMs: nowMs - createdAtMs,
      }).catch(() => undefined);
    }
  }
}
