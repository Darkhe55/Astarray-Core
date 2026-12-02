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
});
