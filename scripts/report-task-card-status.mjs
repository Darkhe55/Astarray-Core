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

/**
 * 非任务卡：索引、计划、交接、基线、规格、审计报告、覆盖矩阵等。
 * 它们没有（也不需要）"状态行"，若参与解析会长期占据 missing，掩盖真任务卡的缺口。
 */
const NON_TASK_CARD_FILES = new Set([
  "README.md",
  "ACCEPTANCE_PLAYBOOK.md",
  "AGENT_WORKFLOW_80_ROUND_ROADMAP.md",
  "AGENT_WORKFLOW_BASELINE_2026-12-03.md",
  "ALIGN_CORE_HANDOFF.md",
  "B6R00_BASELINE.md",
  "LINUX_MATRIX_EVIDENCE_SPEC.md",
  "MULTI_LEVEL_AGENT_RUNTIME_AUDIT_2026-12-02.md",
  "NEXT60_PLAN_2026-10-29.md",
  "NEXT60_WIRING_CLOSURE_PLAN.md",
  "PRODUCT_INTEGRATION_ROLLOUT.md",
  "RESUME02_IMPLEMENTATION_HANDOFF.md",
  "SEC02_CHANNEL_MATRIX.md",
  "SEC02_CREDENTIAL_COVERAGE.md",
  "SMART01_INSTRUCTION_WINDOW_AND_DEADLINE.md",
  "SPLIT_ARCHIVE_REMAINING.md",
  "T07D00_PROVIDER_AUDIT.md",
]);

const fileNames = (await fs.readdir(tasksDirectory))
  .filter((name) => name.endsWith(".md"))
  .filter((name) => !NON_TASK_CARD_FILES.has(name))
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
