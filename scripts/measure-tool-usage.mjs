#!/usr/bin/env node
/**
 * TOOL-INDEX-01 三期（2026-12-14）：常驻集实测标定工具。
 *
 * 从一个 state 目录的 run-history 统计真实工具使用分布，按阈值规则给出
 * 常驻集（indexedSurfaceInitialToolNames）调整建议。测量是可重复的：
 * 使用量增长后重跑本脚本即可再标定。
 *
 * 用法：
 *   node scripts/measure-tool-usage.mjs <stateDirectory> [--resident a,b] [--threshold 0.2]
 *
 * 阈值规则（启发式，记录在 §2.4.3）：
 *   常驻成本 = 工具 schema 随每轮声明反复计费（所有任务都付）；
 *   常驻收益 = 使用该工具的任务省下的一次 describeTools 激活往返。
 *   简化：任务覆盖率 ≥ threshold（缺省 0.2 ≈ 平均 5 轮任务中 1 次激活往返
 *   与全程声明同价的平衡点）才建议常驻；searchTools/describeTools 是索引
 *   模式的基础设施，恒常驻、不参与阈值判定。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const INFRASTRUCTURE_TOOL_NAMES = new Set(["searchTools", "describeTools"]);

function parseArguments(argv) {
  const options = { stateDirectory: null, resident: [], threshold: 0.2 };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--resident") {
      options.resident = String(argv[index + 1] ?? "").split(",").filter((name) => name !== "");
      index += 1;
    } else if (argv[index] === "--threshold") {
      options.threshold = Number.parseFloat(argv[index + 1]);
      index += 1;
    } else if (options.stateDirectory === null) {
      options.stateDirectory = argv[index];
    }
  }
  return options;
}

const options = parseArguments(process.argv.slice(2));
if (options.stateDirectory === null || !Number.isFinite(options.threshold)) {
  console.error("用法: node scripts/measure-tool-usage.mjs <stateDirectory> [--resident a,b] [--threshold 0.2]");
  process.exit(2);
}

const runHistoryDirectory = path.join(options.stateDirectory, "run-history");
if (!existsSync(runHistoryDirectory)) {
  console.error(`未找到 run-history 目录: ${runHistoryDirectory}`);
  process.exit(2);
}

let missionCount = 0;
let missionsWithCalls = 0;
const usageByTool = new Map();
const callCountByTool = new Map();
const malformedNames = new Map();

for (const fileName of readdirSync(runHistoryDirectory)) {
  if (!fileName.endsWith(".json")) continue;
  let document;
  try {
    document = JSON.parse(readFileSync(path.join(runHistoryDirectory, fileName), "utf8"));
  } catch {
    continue;
  }
  missionCount += 1;
  const usedHere = new Set();
  for (const segment of document.segments ?? []) {
    for (const event of segment.events ?? []) {
      let payload;
      try {
        payload = JSON.parse(event.payloadJson ?? "{}");
      } catch {
        continue;
      }
      const toolName = typeof payload.toolName === "string" ? payload.toolName : null;
      if (toolName === null) continue;
      if (event.kind === "tool-call") {
        usedHere.add(toolName);
        callCountByTool.set(toolName, (callCountByTool.get(toolName) ?? 0) + 1);
      } else if (event.kind === "tool-failure" && /null/.test(toolName)) {
        malformedNames.set(toolName, (malformedNames.get(toolName) ?? 0) + 1);
      }
    }
  }
  if (usedHere.size > 0) missionsWithCalls += 1;
  for (const toolName of usedHere) {
    usageByTool.set(toolName, (usageByTool.get(toolName) ?? 0) + 1);
  }
}

console.log(`state 目录: ${options.stateDirectory}`);
console.log(`mission 总数: ${missionCount}（其中 ${missionsWithCalls} 个有真实工具调用）`);
console.log(`常驻阈值: ≥ ${(options.threshold * 100).toFixed(0)}% 任务覆盖率\n`);

console.log("工具".padEnd(32) + "调用".padStart(6) + "  覆盖率  常驻建议");
const rows = [...callCountByTool.entries()].sort((a, b) => b[1] - a[1]);
const recommended = new Set(INFRASTRUCTURE_TOOL_NAMES);
for (const [toolName, calls] of rows) {
  const coverage = missionCount === 0 ? 0 : (usageByTool.get(toolName) ?? 0) / missionCount;
  const infrastructure = INFRASTRUCTURE_TOOL_NAMES.has(toolName);
  const resident = infrastructure || coverage >= options.threshold;
  if (resident) recommended.add(toolName);
  const advice = infrastructure ? "常驻(基础设施)" : resident ? "建议常驻" : "按需激活";
  console.log(
    toolName.padEnd(32) +
    String(calls).padStart(6) +
    `  ${(coverage * 100).toFixed(1).padStart(5)}%  ${advice}`,
  );
}
if (rows.length === 0) console.log("（无真实工具调用记录）");

if (malformedNames.size > 0) {
  console.log("\n幻觉/畸形工具名（模型拼接错误，tool-not-loaded 引导可缓解）:");
  for (const [name, count] of [...malformedNames.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${String(count).padStart(3)}  ${name}`);
  }
}

const current = new Set(options.resident);
const toAdd = [...recommended].filter((name) => !current.has(name));
const toRemove = options.resident.filter(
  (name) => !recommended.has(name) && !INFRASTRUCTURE_TOOL_NAMES.has(name),
);
console.log("\n常驻集建议:");
console.log(`  推荐: ${[...recommended].join(", ") || "（仅基础设施）"}`);
if (options.resident.length > 0) {
  console.log(`  当前: ${options.resident.join(", ")}`);
  console.log(`  建议加入: ${toAdd.join(", ") || "无"}`);
  console.log(`  建议移出: ${toRemove.join(", ") || "无"}`);
}
