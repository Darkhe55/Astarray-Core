import { describe, expect, it } from "vitest";

import { runScriptDebugLoop } from "../../../packages/core/src/orchestration/script-debug-loop.js";

describe("脚本调试循环", () => {
  it("① 第一次失败，修复后第二次成功", async () => {
    let repaired = false;
    const result = await runScriptDebugLoop({
      execute: async () => ({
        exitCode: repaired ? 0 : 1,
        stdout: repaired ? "fixed" : "",
        stderr: repaired ? "" : "SyntaxError",
      }),
      repair: async (failure) => {
        expect(failure.stderr).toContain("SyntaxError");
        repaired = true;
      },
      maximumAttempts: 3,
    });
    expect(result.status).toBe("succeeded");
    expect(result.attempts).toHaveLength(2);
    expect(result.attempts[1]?.stdout).toBe("fixed");
  });

  it("② 超过上限返回 exhausted，不无限重试", async () => {
    let repairs = 0;
    const result = await runScriptDebugLoop({
      execute: async () => ({ exitCode: 2, stdout: "", stderr: "boom" }),
      repair: async () => {
        repairs += 1;
      },
      maximumAttempts: 3,
    });
    expect(result.status).toBe("exhausted");
    expect(repairs).toBe(2);
    expect(result.attempts).toHaveLength(3);
  });
});
