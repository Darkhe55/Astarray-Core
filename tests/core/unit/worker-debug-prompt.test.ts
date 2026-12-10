import { describe, expect, it } from "vitest";

import type { TaskDependencyNode } from "../../../packages/core/src/core/types.js";
import { buildWorkerSystemPrompt } from "../../../packages/core/src/orchestration/worker-agent.js";

function task(toolNames: string[]): TaskDependencyNode {
  return {
    id: "T-1",
    description: "运行脚本",
    dependsOn: [],
    taskType: "code",
    toolNames,
    assignedAgentId: null,
    status: "pending",
    resultLocation: null,
  };
}

describe("Worker 执行调试提示", () => {
  it("① 有 processExecution 时明确要求读错误、修复、重跑", () => {
    const prompt = buildWorkerSystemPrompt(task(["processExecution"]), []);
    expect(prompt).toContain("读取 stdout/stderr");
    expect(prompt).toContain("修复脚本或输入");
    expect(prompt).toContain("不要仅凭一次失败就放弃");
  });

  it("② 无执行工具时不注入重跑规则", () => {
    const prompt = buildWorkerSystemPrompt(task(["readFile"]), []);
    expect(prompt).not.toContain("修复脚本或输入");
  });

  it("③ 中心任务上下文注入提示，二次进入含强制闭合", () => {
    const prompt = buildWorkerSystemPrompt(task(["readFile"]), [], {
      centralTaskContext:
        "中心任务：T-1\n邻居任务（只读，不得执行或改状态）：\n- 无\n必须调用 closeCentralTask",
    });
    expect(prompt).toContain("中心任务：T-1");
    expect(prompt).toContain("必须调用 closeCentralTask");
  });
});
