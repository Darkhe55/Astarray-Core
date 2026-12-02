import { describe, expect, it } from "vitest";

import { buildPermissionExplanation } from "../../../packages/core/src/orchestration/permission-explanation.js";

describe("权限询问命令说明", () => {
  it("① processExecution 展示可执行文件、参数与工作目录", () => {
    const text = buildPermissionExplanation(
      "processExecution",
      JSON.stringify({
        executableIdentifier: "cmd",
        arguments: ["/c", "echo safe"],
        workingDirectory: ".",
      }),
    );
    expect(text).toContain("cmd /c echo safe");
    expect(text).toContain("工作目录：.");
  });

  it("② 非法参数回退通用说明，不抛出", () => {
    expect(buildPermissionExplanation("processExecution", "{")).toBe(
      "执行任务需要调用工具 processExecution",
    );
    expect(buildPermissionExplanation("readFile", "{}")).toBe(
      "执行任务需要调用工具 readFile",
    );
  });
});
