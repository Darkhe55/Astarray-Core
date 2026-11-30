/**
 * P9（2026-11-30，NEXT60 R43）：**Linux 平台证据报告模板**（纯函数）。
 *
 * 目的：让另一台机器只需按模板填数字，避免缺小节或结构与既有证据不一致。
 * 与 `linux-matrix-commands.mjs` 同源（命令清单来自那里）。
 */
import { LINUX_MATRIX_STEPS, LINUX_MATRIX_EXPECTED_SCRIPT_TESTS } from "./linux-matrix-commands.mjs";

export const LINUX_EVIDENCE_REQUIRED_SECTIONS = [
  "## 0. 环境与方法",
  "## 1. 逐项退出码与计数",
  "## 2. 失败与跳过明细",
  "## 3. 覆盖率",
  "## 4. 结论",
];

export function buildLinuxEvidenceTemplate(input) {
  const rows = LINUX_MATRIX_STEPS.map(
    (step) => `| ${step.id} | \`${step.command}\` | （待填） | （待填） |`,
  ).join("\n");
  return `# Linux 平台证据（${input.dateIso}）

- 源提交：\`${input.sourceSha}\`
- 期望 \`test:scripts\`：pass ${String(LINUX_MATRIX_EXPECTED_SCRIPT_TESTS.pass)} / fail ${String(
    LINUX_MATRIX_EXPECTED_SCRIPT_TESTS.fail,
  )}（单一来源：\`scripts/lib/linux-matrix-commands.mjs\`）

## 0. 环境与方法

| 项 | 值 |
|---|---|
| 发行版（/etc/os-release 前三行） | （待填） |
| 内核与架构（uname -a） | （待填） |
| Node / npm | （待填） |
| 仓库路径与安装方式（npm ci） | （待填） |
| 源提交 SHA | \`${input.sourceSha}\` |

## 1. 逐项退出码与计数

| 步骤 | 命令 | exit code | 关键计数 |
|---|---|---|---|
${rows}

**判定口径**：以 \`Test Files … failed\` / \`Tests … failed\` 计数为准，同时记录 exit code；两者不一致要写明差异。

## 2. 失败与跳过明细

- 跳过项（逐条 + 原因）：
- 失败项（逐条粘贴原始报错前 20 行）：

## 3. 覆盖率

| 指标 | 数值 | 阈值 |
|---|---|---|
| lines | （待填） | 85 |
| functions | （待填） | 85 |
| statements | （待填） | 85 |
| branches | （待填） | 85 |

## 4. 结论

- 可据此关闭的卡点：
- 仍缺的证据：
- 归类（疑似产品缺陷 / 疑似环境问题 / 未定位）：
`;
}

/** 模板自检：六个必填小节齐全才允许写出（缺一即返回缺失清单）。 */
export function findMissingEvidenceSections(template) {
  return LINUX_EVIDENCE_REQUIRED_SECTIONS.filter((section) => !template.includes(section));
}
