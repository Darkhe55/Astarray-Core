/**
 * P9（2026-11-30，NEXT60 R32）：Linux 矩阵命令清单反例。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  buildLinuxMatrixCommands,
  describeExpectedScriptTests,
  LINUX_MATRIX_STEPS,
} from "./linux-matrix-commands.mjs";

describe("Linux 矩阵命令清单", () => {
  it("① 必须包含六项门禁与取证步骤（缺一即红）", () => {
    const ids = LINUX_MATRIX_STEPS.map((step) => step.id);
    for (const required of ["install", "build", "typecheck", "lint", "test", "scripts", "privacy", "decoupling", "anchors", "coverage"]) {
      assert.ok(ids.includes(required), `缺少步骤 ${required}`);
    }
  });

  it("② 命令按步骤顺序输出（clone 在前、bubblewrap 在后）", () => {
    const commands = buildLinuxMatrixCommands();
    assert.equal(commands.length, LINUX_MATRIX_STEPS.length);
    assert.match(commands[0], /git clone/);
    assert.match(commands[commands.length - 1], /bubblewrap-backend/);
  });

  it("③ test:scripts 期望数字是单一来源（规格不得另写）", () => {
    assert.match(describeExpectedScriptTests(), /pass 71 \/ fail 0/);
  });
});
