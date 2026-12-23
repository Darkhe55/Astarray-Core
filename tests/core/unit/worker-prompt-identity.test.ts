import { describe, expect, it } from "vitest";

import type { TaskDependencyNode } from "../../../packages/core/src/core/types.js";
import { buildWorkerSystemPrompt } from "../../../packages/core/src/orchestration/worker-agent.js";

function task(): TaskDependencyNode {
  return {
    id: "T-1",
    description: "执行任务",
    dependsOn: [],
    taskType: "code",
    toolNames: ["readFile"],
    assignedAgentId: null,
    status: "pending",
    resultLocation: null,
  };
}

function identity(level: number) {
  return {
    agentInstanceIdentifier: "agent-l" + String(level),
    displayName: level === 1 ? "主 Agent" : level === 2 ? "调度 Agent" : "执行 Agent",
    hierarchyLevel: level,
    parentAgentInstanceIdentifier: level === 1 ? null : "agent-l" + String(level - 1),
    isUserCreated: level === 1,
    delegates: [],
  };
}

describe("任务执行模式身份提示词", () => {
  it("L1/L2/L3 分别使用自己的身份，不再统一成三级 Worker", () => {
    const l1 = buildWorkerSystemPrompt(task(), [], { agentIdentityProfile: identity(1) });
    const l2 = buildWorkerSystemPrompt(task(), [], { agentIdentityProfile: identity(2) });
    const l3 = buildWorkerSystemPrompt(task(), [], { agentIdentityProfile: identity(3) });

    expect(l1).toContain("正在执行分配的任务");
    expect(l1).toContain("你是主 Agent：");
    expect(l1).not.toContain("你是三级执行 Agent（Worker）。");
    expect(l2).toContain("你是次级 Agent：");
    expect(l2).not.toContain("你是三级执行 Agent（Worker）。");
    expect(l3).toContain("你是执行 Agent（子 Agent，层级 L3），正在执行分配的任务。");
    expect(l3).not.toContain("你是三级执行 Agent（Worker）。");
    expect(new Set([l1, l2, l3]).size).toBe(3);
  });

  it("没有身份资料时保持原三级 Worker 提示词", () => {
    const prompt = buildWorkerSystemPrompt(task(), []);
    expect(prompt.startsWith("你是三级执行 Agent（Worker）。\n")).toBe(true);
  });

  it("提示词引导调用委托工具时使用与实际下发一致的合法工具名 agent_delegate", () => {
    const l1 = buildWorkerSystemPrompt(task(), [], {
      isConversationMode: true,
      agentIdentityProfile: identity(1),
    });
    const l2 = buildWorkerSystemPrompt(task(), [], {
      isConversationMode: true,
      agentIdentityProfile: identity(2),
    });
    for (const prompt of [l1, l2]) {
      expect(prompt).toContain("agent_delegate");
      expect(prompt).not.toContain("agent.delegate");
      expect("agent_delegate").toMatch(/^[A-Za-z0-9_-]+$/u);
    }
    // L2 分层提示区分 spawn（建持久下级）与 delegate（派给已有下级）两个合法工具名。
    expect(l2).toContain("agent_spawn");
    expect("agent_spawn").toMatch(/^[A-Za-z0-9_-]+$/u);
  });
});
