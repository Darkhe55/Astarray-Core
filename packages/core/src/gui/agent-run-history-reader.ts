/**
 * 2026-12-20（A2 GUI 可见性）：**单个 Agent 的运行历史**只读读取层。
 *
 * 背景：GUI 名册/拓扑图只有静态档案（名字/层级/上下级），看不出
 * 「这个 Agent 干过什么」。本模块按 agentInstanceIdentifier 聚合它在
 * 本项目 mission 链中的参与痕迹：
 * - `mission-relations/<id>.json`：主个体 / 参与者登记；
 * - `summary.json` 的 origin / responsibleSecondary：委派方 / 负责次级；
 * - `devtools/raw-exchanges/*.jsonl`：该个体的真实模型请求计数（含错误数）。
 *
 * 只读边界：不写文件、不调模型、不改任务状态；
 * 损坏/缺失的 summary 与 relations 一律跳过（历史视图宁可少报，不可伪造）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { resolveRawExchangeDirectory } from "../orchestration/raw-exchange-store.js";

/** 单次返回的 mission 条目上限（防一次全量）。 */
export const AGENT_RUN_HISTORY_MISSION_CAP = 50;

export type AgentRunRole =
  | "main"
  | "participant"
  | "delegator"
  | "responsible-secondary"
  | "executor";

export interface AgentRunHistoryEntry {
  readonly missionIdentifier: string;
  readonly prompt: string | null;
  readonly recordedStatus: string | null;
  readonly createdAtIso: string | null;
  readonly roles: ReadonlyArray<AgentRunRole>;
  readonly exchangeCount: number;
}

export interface AgentRunHistory {
  readonly agentInstanceIdentifier: string;
  readonly projectIdentifier: string;
  readonly totalExchangeCount: number;
  readonly errorExchangeCount: number;
  readonly lastActivityAtIso: string | null;
  readonly missionTotalCount: number;
  readonly missions: ReadonlyArray<AgentRunHistoryEntry>;
}

interface MissionSummarySnapshot {
  readonly projectIdentifier: string | null;
  readonly prompt: string | null;
  readonly recordedStatus: string | null;
  readonly createdAtIso: string | null;
  readonly delegatorAgentInstanceId: string | null;
  readonly responsibleSecondaryAgentInstanceId: string | null;
}

async function readJsonFile(filePath: string): Promise<Record<string, unknown> | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(filePath, "utf8")) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function asNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

async function readMissionSummary(
  missionsRoot: string,
  missionIdentifier: string,
): Promise<MissionSummarySnapshot | null> {
  const document = await readJsonFile(path.join(missionsRoot, missionIdentifier, "summary.json"));
  if (document === null) return null;
  const origin =
    typeof document["origin"] === "object" && document["origin"] !== null
      ? (document["origin"] as Record<string, unknown>)
      : null;
  return {
    projectIdentifier: asNonEmptyString(document["projectIdentifier"]),
    prompt: asNonEmptyString(document["prompt"]),
    recordedStatus: asNonEmptyString(document["status"]),
    createdAtIso: asNonEmptyString(document["createdAtIso"]),
    delegatorAgentInstanceId:
      asNonEmptyString(origin?.["agentInstanceId"]) ??
      asNonEmptyString(origin?.["delegatorAgentInstanceIdentifier"]),
    responsibleSecondaryAgentInstanceId: asNonEmptyString(
      document["responsibleSecondaryAgentInstanceId"],
    ),
  };
}

async function readMissionRelations(
  stateDirectory: string,
  missionIdentifier: string,
): Promise<{ main: string | null; participants: ReadonlyArray<string> }> {
  const document = await readJsonFile(
    path.join(stateDirectory, "mission-relations", missionIdentifier + ".json"),
  );
  if (document === null) return { main: null, participants: [] };
  const participants = Array.isArray(document["agentInstanceIdentifiers"])
    ? document["agentInstanceIdentifiers"].filter(
        (value): value is string => typeof value === "string" && value !== "",
      )
    : [];
  return {
    main: asNonEmptyString(document["mainAgentInstanceIdentifier"]),
    participants,
  };
}

interface ExchangeTally {
  readonly byMission: Map<string, number>;
  totalCount: number;
  errorCount: number;
  lastActivityAtIso: string | null;
}

async function tallyAgentExchanges(
  stateDirectory: string,
  agentInstanceIdentifier: string,
): Promise<ExchangeTally> {
  const directory = resolveRawExchangeDirectory(stateDirectory);
  const tally: ExchangeTally = {
    byMission: new Map(),
    totalCount: 0,
    errorCount: 0,
    lastActivityAtIso: null,
  };
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return tally;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
    let rawText: string;
    try {
      rawText = await fs.readFile(path.join(directory, entry.name), "utf8");
    } catch {
      continue;
    }
    for (const line of rawText.split("\n")) {
      const trimmed = line.trim();
      if (trimmed === "" || !trimmed.includes(agentInstanceIdentifier)) continue;
      let record: Record<string, unknown>;
      try {
        record = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (record["agentInstanceIdentifier"] !== agentInstanceIdentifier) continue;
      tally.totalCount += 1;
      if (record["outcome"] === "error") tally.errorCount += 1;
      const missionIdentifier = asNonEmptyString(record["missionIdentifier"]);
      if (missionIdentifier !== null) {
        tally.byMission.set(
          missionIdentifier,
          (tally.byMission.get(missionIdentifier) ?? 0) + 1,
        );
      }
      const completedAtIso = asNonEmptyString(record["completedAtIso"]);
      if (
        completedAtIso !== null &&
        (tally.lastActivityAtIso === null || completedAtIso > tally.lastActivityAtIso)
      ) {
        tally.lastActivityAtIso = completedAtIso;
      }
    }
  }
  return tally;
}

/**
 * 聚合单个 Agent 在本项目的运行历史。项目归属以 summary.projectIdentifier 为准；
 * 无该字段的遗留 mission 不纳入（与 purge 同一口径，宁可少报）。
 */
export async function readAgentRunHistory(input: {
  readonly stateDirectory: string;
  readonly projectIdentifier: string;
  readonly agentInstanceIdentifier: string;
}): Promise<AgentRunHistory> {
  const { stateDirectory, projectIdentifier, agentInstanceIdentifier } = input;
  const missionsRoot = path.join(stateDirectory, "missions");
  let entries: Array<import("node:fs").Dirent>;
  try {
    entries = await fs.readdir(missionsRoot, { withFileTypes: true });
  } catch {
    entries = [];
  }

  const tally = await tallyAgentExchanges(stateDirectory, agentInstanceIdentifier);
  const historyEntries: AgentRunHistoryEntry[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const summary = await readMissionSummary(missionsRoot, entry.name);
    if (summary === null) continue;
    if (summary.projectIdentifier !== projectIdentifier) continue;

    const roles = new Set<AgentRunRole>();
    const relations = await readMissionRelations(stateDirectory, entry.name);
    if (relations.main === agentInstanceIdentifier) roles.add("main");
    if (relations.participants.includes(agentInstanceIdentifier)) roles.add("participant");
    if (summary.delegatorAgentInstanceId === agentInstanceIdentifier) roles.add("delegator");
    if (summary.responsibleSecondaryAgentInstanceId === agentInstanceIdentifier) {
      roles.add("responsible-secondary");
    }
    const exchangeCount = tally.byMission.get(entry.name) ?? 0;
    if (exchangeCount > 0) roles.add("executor");
    if (roles.size === 0) continue;

    historyEntries.push({
      missionIdentifier: entry.name,
      prompt: summary.prompt,
      recordedStatus: summary.recordedStatus,
      createdAtIso: summary.createdAtIso,
      roles: [...roles],
      exchangeCount,
    });
  }

  historyEntries.sort((left, right) =>
    (right.createdAtIso ?? "").localeCompare(left.createdAtIso ?? ""),
  );

  return {
    agentInstanceIdentifier,
    projectIdentifier,
    totalExchangeCount: tally.totalCount,
    errorExchangeCount: tally.errorCount,
    lastActivityAtIso: tally.lastActivityAtIso,
    missionTotalCount: historyEntries.length,
    missions: historyEntries.slice(0, AGENT_RUN_HISTORY_MISSION_CAP),
  };
}
