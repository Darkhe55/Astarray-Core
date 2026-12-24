/**
 * 长任务汇报子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 抽出 `runLongRunReportSweep`（行为/签名逐字保留）；汇报生成 `produceLongRunReport` 仍由
 * facade 回调注入（它使用会话与主 Agent 回合，属于主 Agent 交互域）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import type { AgentMode } from "../core/types.js";
import { extractFirstJsonObject } from "../orchestration/json-object-extraction.js";
import { LongRunReportStore } from "../orchestration/long-run-report-store.js";
import type { PublicSessionState } from "../public-sdk-types.js";
import type { MainAgentFacet } from "./main-agent-facet.js";

type DecisionInput = Parameters<MainAgentFacet["runMainAgentDecision"]>[0];
type DecisionResult = Awaited<ReturnType<MainAgentFacet["runMainAgentDecision"]>>;
type ReplyInput = Parameters<MainAgentFacet["submitMainAgentReply"]>[0];
type ReplyResult = Awaited<ReturnType<MainAgentFacet["submitMainAgentReply"]>>;

export interface LongRunReportFacetHost {
  readonly stateDirectory: string | null;
  readonly longRunReportThresholdMs: number;
  readonly sessionStates: Map<string, PublicSessionState>;
  createSession(input: { sessionId: string; mode: AgentMode }): PublicSessionState;
  readonly runtime: {
    readonly controller: {
      getCurrentMode(): AgentMode;
      cancelMission(missionId: string): Promise<unknown>;
    };
  };
  runMainAgentDecision(input: DecisionInput): Promise<DecisionResult>;
  submitMainAgentReply(input: ReplyInput): Promise<ReplyResult>;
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
      await this.produceLongRunReport({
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

async produceLongRunReport(input: {
    readonly missionIdentifier: string;
    readonly promptText: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly elapsedMs: number;
  }): Promise<void> {
    const sessionId = "long-run-report";
    if (!this.host.sessionStates.has(sessionId)) {
      this.host.createSession({ sessionId, mode: this.host.runtime.controller.getCurrentMode() });
    }
    const elapsedHours = (input.elapsedMs / 3_600_000).toFixed(1);
    const prompt =
      "长任务周期汇报：任务 " +
      input.missionIdentifier +
      "（" +
      input.promptText.slice(0, 200) +
      "）已连续运行 " +
      elapsedHours +
      " 小时，目前仍在执行。" +
      "请向用户汇报：目前进展、接下来的安排、需要用户决定的问题（只写这三类，不带下级执行细节）。" +
      "如确需取消某个下级任务来纠正方向，只输出一行 JSON：" +
      '{"report":"汇报正文","cancelMissionIdentifiers":["mission-..."]}；否则直接输出汇报正文。';
    const decision = await this.host.runMainAgentDecision({
      sessionId,
      prompt,
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
    });
    const raw = decision.answerText.trim();
    if (raw === "") return;
    let reportText = raw;
    let cancelMissionIdentifiers: string[] = [];
    const reportJsonObjectText = extractFirstJsonObject(raw);
    if (reportJsonObjectText !== null) {
      try {
        const parsed = JSON.parse(reportJsonObjectText) as {
          report?: unknown;
          cancelMissionIdentifiers?: unknown;
        };
        if (typeof parsed.report === "string" && parsed.report.trim() !== "") {
          reportText = parsed.report.trim();
          if (Array.isArray(parsed.cancelMissionIdentifiers)) {
            cancelMissionIdentifiers = parsed.cancelMissionIdentifiers.filter(
              (identifier): identifier is string =>
                typeof identifier === "string" &&
                identifier.startsWith("mission-") &&
                /** 汇报调整对象是下级任务；不得取消被汇报的任务本身。 */
                identifier !== input.missionIdentifier,
            );
          }
        }
      } catch {
        /* 非 JSON 按纯文本汇报 */
      }
    }
    for (const cancelMissionIdentifier of cancelMissionIdentifiers) {
      await this.host.runtime.controller
        .cancelMission(cancelMissionIdentifier)
        .catch(() => undefined);
    }
    await this.host.submitMainAgentReply({
      sessionId,
      prompt:
        "长任务周期汇报（" +
        input.missionIdentifier +
        "，已运行 " +
        elapsedHours +
        " 小时）",
      replyText: reportText,
      ...(input.projectIdentifier === undefined
        ? {}
        : { projectIdentifier: input.projectIdentifier }),
      ...(input.conversationIdentifier === undefined
        ? {}
        : { conversationIdentifier: input.conversationIdentifier }),
    });
  }
}
