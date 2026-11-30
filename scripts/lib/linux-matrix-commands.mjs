/**
 * P9（2026-11-30，NEXT60 R32）：**Linux 矩阵取证命令清单**（纯函数）。
 *
 * 目的：把 `LINUX_MATRIX_EVIDENCE_SPEC.md` 里的步骤变成**单一事实来源**，
 * 避免"规格写 62、仓库已是 68"这类过期数字。
 */

export const LINUX_MATRIX_EXPECTED_SCRIPT_TESTS = { pass: 71, fail: 0 };

export const LINUX_MATRIX_STEPS = [
  { id: "clone", command: "git clone https://github.com/Darkhe55/Astarray-Core.git astarray-linux" },
  { id: "sha", command: "git rev-parse HEAD" },
  { id: "versions", command: "node -v && npm -v && uname -a" },
  { id: "install", command: "npm ci" },
  { id: "build", command: "npm run build" },
  { id: "typecheck", command: "npm run typecheck" },
  { id: "lint", command: "npm run lint" },
  { id: "test", command: "npm test" },
  { id: "coverage", command: "npm run test:coverage" },
  { id: "scripts", command: "npm run test:scripts" },
  { id: "privacy", command: "npm run verify:privacy" },
  { id: "decoupling", command: "npm run verify:decoupling-imports" },
  { id: "anchors", command: "node scripts/verify-mutation-kills.mjs --check-anchors" },
  {
    id: "bubblewrap",
    command:
      "npx vitest run tests/core/integration/exec01-02-bubblewrap-backend.test.ts tests/core/integration/exec01-03-preconditions-platform.test.ts",
  },
];

export function buildLinuxMatrixCommands() {
  return LINUX_MATRIX_STEPS.map((step) => step.command);
}

export function describeExpectedScriptTests() {
  return `pass ${String(LINUX_MATRIX_EXPECTED_SCRIPT_TESTS.pass)} / fail ${String(LINUX_MATRIX_EXPECTED_SCRIPT_TESTS.fail)}`;
}
