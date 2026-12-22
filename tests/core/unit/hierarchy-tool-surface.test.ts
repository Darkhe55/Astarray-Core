/**
 * 2026-12-02（S4/S5 守卫）：分层工具面不能被后续改动悄悄移除。
 * 这里做源码契约守卫与提示词工具名合法性校验；行为由多级会话端到端测试覆盖。
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { TaskDependencyNode } from "../../../packages/core/src/core/types.js";
import { buildWorkerSystemPrompt } from "../../../packages/core/src/orchestration/worker-agent.js";

const repositoryRoot = path.resolve(import.meta.dirname, "../../..");

/** Provider function name 合法形态：只允许 a-z、A-Z、0-9、下划线与连字符。 */
const PROVIDER_TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]+$/u;

function readSource(relativePath: string): string {
  return readFileSync(path.join(repositoryRoot, relativePath), "utf8");
}

describe("分层工具面契约", () => {
  it("主/次级只保留只读工具并暴露 agent_delegate/agent_spawn/agent_manage", () => {
    const source = readSource(
      "packages/core/src/orchestration/mission-orchestrator.ts",
    );
    expect(source).toContain("agent_delegate");
    expect(source).toContain("agent_spawn");
    expect(source).toContain("agent_manage");
    expect(source).toContain("readonlyToolNames");
    expect(source).toContain("allowedToolNames");
  });

  it("委托工具 descriptor 与提示词中的工具名均符合 Provider 命名规则（无点号）", () => {
    const orchestratorSource = readSource(
      "packages/core/src/orchestration/mission-orchestrator.ts",
    );
    // 防回归：任何字面量工具 descriptor 名都不得含点号等非法字符。
    const literalToolNames = [
      ...orchestratorSource.matchAll(/\bname:\s*"([^"]+)"/gu),
    ].map((match) => match[1] as string);
    expect(literalToolNames).toEqual(
      expect.arrayContaining(["agent_delegate", "agent_spawn", "agent_manage"]),
    );
    for (const toolName of literalToolNames) {
      expect(toolName).toMatch(PROVIDER_TOOL_NAME_PATTERN);
    }

    const task: TaskDependencyNode = {
      id: "T-delegate",
      description: "派生子任务",
      dependsOn: [],
      taskType: "delegation",
      toolNames: [],
      assignedAgentId: null,
      status: "pending",
      resultLocation: null,
    };
    for (const hierarchyLevel of [1, 2, 3]) {
      const prompt = buildWorkerSystemPrompt(task, [], {
        isConversationMode: true,
        agentIdentityProfile: {
          agentInstanceIdentifier: `agent-l${String(hierarchyLevel)}`,
          displayName: "测试 Agent",
          hierarchyLevel,
          parentAgentInstanceIdentifier:
            hierarchyLevel === 1 ? null : `agent-l${String(hierarchyLevel - 1)}`,
          isUserCreated: hierarchyLevel === 1,
          delegates: [],
        },
      });
      expect(prompt).not.toContain("agent.delegate");
      expect(prompt).not.toContain("agent.spawn");
      expect(prompt).not.toContain("agent.manage");
      expect(prompt).toContain("agent_delegate");
      expect("agent_delegate").toMatch(PROVIDER_TOOL_NAME_PATTERN);
    }
  });

  it("三级工具白名单在委托参数与身份档案中贯通", () => {
    const source = readSource("packages/core/src/orchestration/agent-identity-profile.ts");
    expect(source).toContain("allowedToolNames");
    const controller = readSource(
      "packages/core/src/orchestration/main-controller.ts",
    );
    expect(controller).toContain("allowedToolNames");
  });
});
