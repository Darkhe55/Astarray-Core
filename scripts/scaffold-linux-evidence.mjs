/**
 * P9（2026-11-30，NEXT60 R43）：生成 Linux 证据报告模板文件。
 *
 * 用法：node scripts/scaffold-linux-evidence.mjs --date 2026-11-30 --sha <commit>
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { buildLinuxEvidenceTemplate, findMissingEvidenceSections } from "./lib/linux-evidence-template.mjs";

function readArgument(name) {
  const index = process.argv.indexOf("--" + name);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
}

const dateIso = readArgument("date") ?? new Date().toISOString().slice(0, 10);
const sourceSha = readArgument("sha") ?? "（待填）";
const template = buildLinuxEvidenceTemplate({ dateIso, sourceSha });
const missing = findMissingEvidenceSections(template);
if (missing.length > 0) {
  console.error("模板缺少必填小节：" + missing.join("、"));
  process.exit(1);
}
const outputPath = path.join("docs", "reports", `LINUX_PLATFORM_EVIDENCE_${dateIso}.md`);
await fs.mkdir(path.dirname(outputPath), { recursive: true });
await fs.writeFile(outputPath, template, "utf8");
console.log("wrote " + outputPath);
