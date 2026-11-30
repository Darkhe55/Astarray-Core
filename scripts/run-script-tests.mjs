/**
 * 跨 Node 版本的脚本测试运行器（P9，2026-12-01）。
 *
 * 背景：`node --test "scripts/lib/*.test.mjs"` 只在 Node 21+ 支持 glob；`node --test scripts/lib`
 * 只在 Node 20 接受目录参数、Node 22 会当成测试文件报 `not ok`。因此这里用 fs 列出文件，
 * 再把**显式文件列表**交给 `node --test`，在 Node 20/22 上行为一致。
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const directory = path.join("scripts", "lib");
const files = readdirSync(directory)
  .filter((name) => name.endsWith(".test.mjs"))
  .sort()
  .map((name) => path.join(directory, name));
if (files.length === 0) {
  console.error("未找到任何脚本测试文件（scripts/lib/*.test.mjs）");
  process.exit(1);
}
const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
if (result.error !== undefined) {
  console.error("启动测试进程失败：" + String(result.error));
  process.exit(1);
}
process.exit(result.status ?? 1);
