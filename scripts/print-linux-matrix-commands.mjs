/**
 * P9（2026-11-30，NEXT60 R32）：打印 Linux 矩阵取证命令（供另一台机器直接复制）。
 */
import {
  buildLinuxMatrixCommands,
  describeExpectedScriptTests,
  LINUX_MATRIX_STEPS,
} from "./lib/linux-matrix-commands.mjs";

console.log("# Linux 矩阵取证命令（每个 Node 版本各跑一遍）");
console.log("");
console.log("> test:scripts 期望：" + describeExpectedScriptTests());
console.log("> 判定口径：以 Test Files / Tests 的 failed 计数为准，并记录 exit code。");
console.log("");
for (const step of LINUX_MATRIX_STEPS) {
  console.log(`# [${step.id}]`);
  console.log(step.command);
  console.log("");
}
