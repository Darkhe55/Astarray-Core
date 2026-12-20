/**
 * 2026-12-20（A1 级联清理）：项目运行态清理（purge）。
 *
 * 背景：此前「删除项目」只移除 GUI 受管记录，missions / agent-memory /
 * agent-profiles / 会话登记等运行态数据全部残留（实测已删项目残留 15 个
 * agent profile）。本模块提供按 projectIdentifier 的完整清理，供两条路径复用：
 * 1. 删除项目时级联清理；
 * 2. 显式「重置项目运行历史」（旧 agent 记忆出现不可逆错误后清空重来）。
 *
 * 覆盖范围（只动目标项目，其他项目数据一律不碰）：
 * - `missions/<id>/`、`mission-relations/<id>.json`、`run-history/<id>.json`、
 *   `main-agent-reports/<id>/`、`completion-receipts/<id>/`、
 *   `recovery-checkpoints/recovery-<id>-*.json`、`agent-handoffs/*<id>*`；
 * - `central-tasks/<owner>/`（owner 含本项目 mission/agent 标识）；
 * - `agent-memory/<owner>/`（含 lessons、summary-index、任务序列等子结构，
 *   owner 经 decodePathSegment 解码后含本项目 mission/agent 标识）；
 * - `agent-edit-intents` / `tertiary-lifecycle` 中解码后含本项目标识的文件；
 * - `agent-profiles.json`、`conversation-identity/conversations.json` 中
 *   该项目的登记记录（经各 store 的 purgeByProject，文件格式归 store 自治）。
 *
 * 刻意保留：用户项目磁盘文件、`devtools/raw-exchanges`（全局开发日志）、
 * 全局账本（task-ledger、usage、审计链等跨项目结构）。
 *
 * 安全约束：
 * - summary.json 缺失或无法解析的 mission 一律跳过（宁可残留，不误删）；
 * - 历史遗留 summary 没有 projectIdentifier 字段 ⇒ 不纳入清理；
 * - 仍在运行的 mission 一并清理，但在报告中以 removedActiveMissionCount 如实记账。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { AgentProfileRegistry } from "./agent-profile-registry.js";
import {
  ConversationIdentityStore,
  type ConversationIdentityRecord,
} from "./conversation-identity-store.js";
import { decodePathSegment } from "./work-archive-store.js";

export interface ProjectStatePurgeOptions {
  readonly stateDirectory: string;
  readonly projectIdentifier: string;
}

export interface ProjectStatePurgeReport {
  readonly projectIdentifier: string;
  readonly missionIdentifiers: ReadonlyArray<string>;
  readonly skippedLegacyMissionCount: number;
  readonly skippedUnparseableMissionCount: number;
  readonly removedActiveMissionCount: number;
  readonly removedAgentInstanceIdentifiers: ReadonlyArray<string>;
  readonly removedConversationIdentifiers: ReadonlyArray<string>;
  readonly removedDirectoryCount: number;
  readonly removedFileCount: number;
  readonly generatedAtIso: string;
}

const FINISHED_MISSION_STATUSES: ReadonlySet<string> = new Set([
  "done",
  "completed",
  "succeeded",
  "failed",
  "cancelled",
  "canceled",
  "aborted",
]);

interface MissionScanResult {
  readonly missionIdentifiers: string[];
  readonly skippedLegacyCount: number;
  readonly skippedUnparseableCount: number;
  readonly activeCount: number;
}

async function readSummaryProject(
  summaryPath: string,
): Promise<{ readonly projectIdentifier: string | null; readonly status: string | null } | null> {
  let raw: string;
  try {
    raw = await fs.readFile(summaryPath, "utf8");
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      projectIdentifier:
        typeof parsed["projectIdentifier"] === "string" ? parsed["projectIdentifier"] : null,
      status: typeof parsed["status"] === "string" ? parsed["status"] : null,
    };
  } catch {
    return null;
  }
}

async function scanProjectMissions(
  stateDirectory: string,
  projectIdentifier: string,
): Promise<MissionScanResult> {
  const missionsRoot = path.join(stateDirectory, "missions");
  let entries;
  try {
    entries = await fs.readdir(missionsRoot, { withFileTypes: true });
  } catch {
    return {
      missionIdentifiers: [],
      skippedLegacyCount: 0,
      skippedUnparseableCount: 0,
      activeCount: 0,
    };
  }
  const missionIdentifiers: string[] = [];
  let skippedLegacyCount = 0;
  let skippedUnparseableCount = 0;
  let activeCount = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const summary = await readSummaryProject(
      path.join(missionsRoot, entry.name, "summary.json"),
    );
    if (summary === null) {
      skippedUnparseableCount += 1;
      continue;
    }
    if (summary.projectIdentifier === null) {
      skippedLegacyCount += 1;
      continue;
    }
    if (summary.projectIdentifier !== projectIdentifier) continue;
    missionIdentifiers.push(entry.name);
    if (summary.status === null || !FINISHED_MISSION_STATUSES.has(summary.status)) {
      activeCount += 1;
    }
  }
  return {
    missionIdentifiers,
    skippedLegacyCount,
    skippedUnparseableCount,
    activeCount,
  };
}

function collectConversationAgentIdentifiers(
  conversations: ReadonlyArray<ConversationIdentityRecord>,
): string[] {
  const identifiers = new Set<string>();
  for (const record of conversations) {
    identifiers.add(record.mainAgentInstanceIdentifier);
    for (const run of record.runs) {
      identifiers.add(run.agentInstanceIdentifier);
    }
  }
  return [...identifiers];
}

async function removeIfExists(
  targetPath: string,
  counters: { directories: number; files: number },
): Promise<void> {
  const stat = await fs.stat(targetPath).catch(() => null);
  if (stat === null) return;
  await fs.rm(targetPath, { recursive: true, force: true });
  if (stat.isDirectory()) counters.directories += 1;
  else counters.files += 1;
}

async function listNames(directoryPath: string): Promise<string[]> {
  try {
    return await fs.readdir(directoryPath);
  } catch {
    return [];
  }
}

function matchesAnyNeedle(candidate: string, needles: ReadonlyArray<string>): boolean {
  return needles.some((needle) => candidate.includes(needle));
}

/**
 * 按项目清理运行态数据。只删除能明确归属目标项目的条目；
 * 任何一步失败直接抛出（调用方据此中止删除项目流程），已完成部分如实计数。
 */
export async function purgeProjectRuntimeState(
  options: ProjectStatePurgeOptions,
): Promise<ProjectStatePurgeReport> {
  const projectIdentifier = options.projectIdentifier.trim();
  if (projectIdentifier === "") {
    throw new Error("purgeProjectRuntimeState 需要非空 projectIdentifier。");
  }
  const stateDirectory = options.stateDirectory;
  const counters = { directories: 0, files: 0 };

  const missionScan = await scanProjectMissions(stateDirectory, projectIdentifier);

  // 名册与会话登记：先取出被删记录，回收其中的个体标识用于记忆域清理。
  const registry = new AgentProfileRegistry({ stateDirectory });
  const removedAgentIdentifiers = await registry.purgeByProject(projectIdentifier);
  const conversationStore = new ConversationIdentityStore({ baseDirectory: stateDirectory });
  const removedConversations = await conversationStore.purgeByProject(projectIdentifier);

  const needles: string[] = [
    ...missionScan.missionIdentifiers,
    ...removedAgentIdentifiers,
    ...collectConversationAgentIdentifiers(removedConversations),
  ];

  // ── mission 直属条目 ────────────────────────────────────────────────
  for (const missionIdentifier of missionScan.missionIdentifiers) {
    await removeIfExists(path.join(stateDirectory, "missions", missionIdentifier), counters);
    await removeIfExists(
      path.join(stateDirectory, "mission-relations", missionIdentifier + ".json"),
      counters,
    );
    await removeIfExists(
      path.join(stateDirectory, "mission-relations", missionIdentifier + ".json.bak"),
      counters,
    );
    // completion-receipts 的目录名是 `_` 替换式 sanitize；mission 标识本身安全，目录名即标识。
    await removeIfExists(
      path.join(stateDirectory, "completion-receipts", missionIdentifier),
      counters,
    );
    await removeIfExists(
      path.join(stateDirectory, "run-history", missionIdentifier + ".json"),
      counters,
    );
    await removeIfExists(
      path.join(stateDirectory, "run-history", missionIdentifier + ".json.bak"),
      counters,
    );
    await removeIfExists(
      path.join(stateDirectory, "main-agent-reports", missionIdentifier),
      counters,
    );
  }

  // ── 文件名含 mission 标识的散文件 ───────────────────────────────────
  for (const name of await listNames(path.join(stateDirectory, "recovery-checkpoints"))) {
    if (matchesAnyNeedle(name, needles)) {
      await removeIfExists(path.join(stateDirectory, "recovery-checkpoints", name), counters);
    }
  }
  for (const name of await listNames(path.join(stateDirectory, "agent-handoffs"))) {
    if (matchesAnyNeedle(name, needles)) {
      await removeIfExists(path.join(stateDirectory, "agent-handoffs", name), counters);
    }
  }

  // ── central-tasks：owner 目录（`_` 替换式 sanitize）含本项目标识即删 ──
  const centralTasksRoot = path.join(stateDirectory, "central-tasks");
  for (const name of await listNames(centralTasksRoot)) {
    if (matchesAnyNeedle(name, needles)) {
      await removeIfExists(path.join(centralTasksRoot, name), counters);
    }
  }

  // ── agent-memory：目录名是 ~XXXX 单射编码，解码后判定归属 ──────────
  const agentMemoryRoot = path.join(stateDirectory, "agent-memory");
  for (const name of await listNames(agentMemoryRoot)) {
    if (matchesAnyNeedle(decodePathSegment(name), needles)) {
      await removeIfExists(path.join(agentMemoryRoot, name), counters);
    }
  }

  // ── agent-edit-intents / tertiary-lifecycle：同编码的散文件 ────────
  for (const directoryName of ["agent-edit-intents", "tertiary-lifecycle"] as const) {
    const root = path.join(stateDirectory, directoryName);
    for (const name of await listNames(root)) {
      const encoded = name.replace(/\.json(\.bak)?$/, "");
      if (encoded === "") continue;
      if (matchesAnyNeedle(decodePathSegment(encoded), needles)) {
        await removeIfExists(path.join(root, name), counters);
      }
    }
  }

  return {
    projectIdentifier,
    missionIdentifiers: missionScan.missionIdentifiers,
    skippedLegacyMissionCount: missionScan.skippedLegacyCount,
    skippedUnparseableMissionCount: missionScan.skippedUnparseableCount,
    removedActiveMissionCount: missionScan.activeCount,
    removedAgentInstanceIdentifiers: removedAgentIdentifiers,
    removedConversationIdentifiers: removedConversations.map(
      (record) => record.conversationIdentifier,
    ),
    removedDirectoryCount: counters.directories,
    removedFileCount: counters.files,
    generatedAtIso: new Date().toISOString(),
  };
}
