/**
 * P10（2026-11-30，NEXT60 R31）：**任务卡状态快照**。
 *
 * 只读：扫描 docs/tasks/*.md，解析标题与状态行，按规范桶分组输出 Markdown 表格。
 * 目的：把"62 张卡现在到底什么状态"变成可重复生成的事实，而不是人工记忆。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { classifyTaskCardStatus, parseTaskCardStatus } from "./lib/task-card-status.mjs";

const rootDirectory = process.cwd();
const tasksDirectory = path.join(rootDirectory, "docs", "tasks");
const outputPath = path.join(rootDirectory, "docs", "reports", "TASK_CARD_STATUS_SNAPSHOT_2026-11-30.md");

const fileNames = (await fs.readdir(tasksDirectory))
  .filter((name) => name.endsWith(".md"))
  .sort();

const rows = [];
for (const fileName of fileNames) {
  const source = await fs.readFile(path.join(tasksDirectory, fileName), "utf8");
  const parsed = parseTaskCardStatus(source);
  rows.push({
    fileName,
    title: parsed.title ?? fileName,
    status: parsed.status,
    bucket: classifyTaskCardStatus(parsed.status),
  });
}

const buckets = ["done", "implemented-unverified", "in_progress", "pending", "blocked", "superseded", "other", "missing"];
const lines = [
  "# 任务卡状态快照（2026-11-30，NEXT60 R31）",
  "",
  "- 生成方式：`node scripts/report-task-card-status.mjs`（只读扫描 `docs/tasks/*.md`）。",
  "- 口径：只解析标题附近的“状态：…”，**不改卡**；无法解析的记 `missing`（不猜）。",
  `- 卡数：${String(rows.length)}。`,
  "",
  "## 汇总",
  "",
  "| 状态桶 | 数量 |",
  "|---|---|",
];
for (const bucket of buckets) {
  lines.push(`| ${bucket} | ${String(rows.filter((row) => row.bucket === bucket).length)} |`);
}
lines.push("", "## 明细", "", "| 卡文件 | 标题 | 状态原文 | 桶 |", "|---|---|---|---|");
for (const row of rows) {
  const status = row.status === null ? "（未解析到状态行）" : row.status.replaceAll("|", "\\|");
  lines.push(`| ${row.fileName} | ${row.title.replaceAll("|", "\\|")} | ${status} | ${row.bucket} |`);
}
lines.push("");

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, lines.join("\n"), "utf8");
console.log(`wrote ${outputPath} (${String(rows.length)} cards)`);
