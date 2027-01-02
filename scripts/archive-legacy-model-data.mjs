#!/usr/bin/env node
/**
 * AGENT-BINDING-02：旧模型数据只读归档工具。
 *
 * 只把已退场的数据复制到 <state>/archive/legacy-model-data-<timestamp>/：
 * - model-selection/manual-model-selections.json
 * - model-selection/purpose-policies.json（历史策略；运行时已不使用）
 * - model-selection/model-switch-audit.jsonl
 * - model-bindings/bindings.json 中非 agent: 作用域的条目（单独导出，绝不影响 Agent 绑定）
 *
 * 永不删除或改写源文件。默认 dry-run；--apply 才创建归档目录。必须显式提供 --state-dir。
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import process from "node:process";

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 && index + 1 < process.argv.length ? process.argv[index + 1] : null;
}

const stateDirectory = argument("--state-dir");
const apply = process.argv.includes("--apply");
if (!stateDirectory) {
  process.stderr.write("必须显式提供 --state-dir <隔离/目标状态目录>；不会使用默认用户状态。\n");
  process.exit(2);
}
const root = path.resolve(stateDirectory);
const sourceFiles = [
  "model-selection/manual-model-selections.json",
  "model-selection/purpose-policies.json",
  "model-selection/model-switch-audit.jsonl",
];
const plan = [];
for (const relative of sourceFiles) {
  const absolute = path.join(root, relative);
  const raw = await fs.readFile(absolute).catch(() => null);
  if (raw === null) continue;
  plan.push({
    kind: "copy",
    relative,
    bytes: raw.length,
    sha256: createHash("sha256").update(raw).digest("hex"),
    raw,
  });
}
const bindingsRaw = await fs.readFile(path.join(root, "model-bindings", "bindings.json"), "utf8").catch(() => null);
if (bindingsRaw !== null) {
  const document = JSON.parse(bindingsRaw);
  const legacyBindings = Object.fromEntries(
    Object.entries(document.bindings ?? {}).filter(([key]) => !key.startsWith("agent:")),
  );
  if (Object.keys(legacyBindings).length > 0) {
    plan.push({
      kind: "legacy-non-agent-bindings",
      bytes: Buffer.byteLength(JSON.stringify(legacyBindings)),
      count: Object.keys(legacyBindings).length,
      legacyBindings,
    });
  }
}
if (plan.length === 0) {
  process.stdout.write("没有找到需要归档的旧模型数据；未创建任何文件。\n");
  process.exit(0);
}
for (const item of plan) {
  process.stdout.write(
    item.kind === "copy"
      ? `[copy] ${item.relative} (${item.bytes} bytes, sha256=${item.sha256})\n`
      : `[legacy-bindings] 非 Agent 绑定 ${item.count} 条（Agent 绑定保持原位且不进入归档副本）\n`,
  );
}
if (!apply) {
  process.stdout.write("dry-run：未写入。确认后加 --apply；源文件不会被删除或修改。\n");
  process.exit(0);
}
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const archiveDirectory = path.join(root, "archive", "legacy-model-data-" + timestamp);
await fs.mkdir(path.dirname(archiveDirectory), { recursive: true });
await fs.mkdir(archiveDirectory, { recursive: false });
const manifest = {
  schemaVersion: 1,
  createdAtIso: new Date().toISOString(),
  note: "只读归档；运行代码不读取本目录。源文件保持不变，确认迁移稳定后可人工清理。",
  files: [],
};
for (const item of plan) {
  if (item.kind === "copy") {
    const destination = path.join(archiveDirectory, item.relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, item.raw, { flag: "wx" });
    manifest.files.push({ relative: item.relative, bytes: item.bytes, sha256: item.sha256 });
  } else {
    const relative = "model-bindings/archived-non-agent-bindings.json";
    const destination = path.join(archiveDirectory, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(
      destination,
      JSON.stringify({ schemaVersion: 1, note: "仅归档，运行时不读取", bindings: item.legacyBindings }, null, 2),
      { flag: "wx" },
    );
    manifest.files.push({ relative, legacyBindingCount: item.count });
  }
}
await fs.writeFile(path.join(archiveDirectory, "manifest.json"), JSON.stringify(manifest, null, 2), { flag: "wx" });
process.stdout.write("已归档：" + archiveDirectory + "\n源文件未删除、未改写。\n");
