import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  AgentRosterAlreadyRemovedError,
  AgentRosterNotFoundError,
  AgentRosterNotRemovedError,
  AgentWorkflowRoster,
} from "../../../packages/core/src/orchestration/agent-workflow-roster.js";
import {
  AgentAddressGuard,
  AgentCreationRegistry,
} from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";

let stateDirectory: string;

beforeEach(() => {
  stateDirectory = mkdtempSync(path.join(tmpdir(), "astarray-agent-roster-"));
});

afterEach(() => {
  rmSync(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function addressGuard(): AgentAddressGuard {
  return new AgentAddressGuard({
    registry: new AgentCreationRegistry({ stateDirectory }),
  });
}

describe("核心 Agent 工作流名册", () => {
  it("① 登记后名册给出层级、上级与下级，标识由核心生成", async () => {
    const roster = new AgentWorkflowRoster({ stateDirectory });
    const main = await roster.register({
      projectIdentifier: "project-a",
      displayName: "龙猫",
      hierarchyLevel: 1,
      modelIdentifier: "model-main",
    });
    const secondary = await roster.register({
      projectIdentifier: "project-a",
      displayName: "牛牛",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: main.agentInstanceIdentifier,
      modelIdentifier: "model-secondary",
    });
    expect(main.agentInstanceIdentifier).toMatch(/^agent-[0-9a-f]{8}$/u);
    const entries = await roster.list("project-a");
    expect(entries.map((entry) => entry.displayName)).toEqual(["龙猫", "牛牛"]);
    expect(entries[1]?.parentAgentInstanceIdentifier).toBe(main.agentInstanceIdentifier);
    expect(entries[0]?.childAgentInstanceIdentifiers).toEqual([secondary.agentInstanceIdentifier]);
    expect((await roster.listActive("project-a")).length).toBe(2);
  });

  it("② 只写核心档案的次级 Agent 也能移出工作流（GUI 旧链路在这里报「Agent 不存在」）", async () => {
    const roster = new AgentWorkflowRoster({ stateDirectory });
    const main = await roster.register({
      projectIdentifier: "project-a",
      displayName: "龙猫",
      hierarchyLevel: 1,
    });
    const secondary = await roster.register({
      agentInstanceIdentifier: "agent-75ba7fab",
      projectIdentifier: "project-a",
      displayName: "新次级",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: main.agentInstanceIdentifier,
    });
    const removed = await roster.removeFromWorkflow(secondary.agentInstanceIdentifier);
    expect(removed.removedAtIso).not.toBeNull();
    expect(await addressGuard().isDeliverableRecipient(secondary.agentInstanceIdentifier)).toBe(false);
    // 移出后仍在名册里（待命、可恢复），但不再算活跃。
    const entries = await roster.list("project-a");
    expect(entries.map((entry) => entry.displayName)).toEqual(["龙猫", "新次级"]);
    expect((await roster.listActive("project-a")).map((entry) => entry.displayName)).toEqual(["龙猫"]);
  });

  it("③ 恢复后回到原位置：层级、上级不变，地址重新可投递", async () => {
    const roster = new AgentWorkflowRoster({ stateDirectory });
    const main = await roster.register({
      projectIdentifier: "project-a",
      displayName: "龙猫",
      hierarchyLevel: 1,
    });
    const secondary = await roster.register({
      projectIdentifier: "project-a",
      displayName: "牛牛",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: main.agentInstanceIdentifier,
    });
    await roster.removeFromWorkflow(secondary.agentInstanceIdentifier);
    const restored = await roster.restoreToWorkflow(secondary.agentInstanceIdentifier);
    expect(restored.removedAtIso).toBeNull();
    expect(restored.parentAgentInstanceIdentifier).toBe(main.agentInstanceIdentifier);
    expect(restored.hierarchyLevel).toBe(2);
    expect(await addressGuard().isDeliverableRecipient(secondary.agentInstanceIdentifier)).toBe(true);
  });

  it("④ 不存在 / 重复移出 / 未移出就恢复 ⇒ 各自报可读原因，且不泄露内部标识", async () => {
    const roster = new AgentWorkflowRoster({ stateDirectory });
    await expect(roster.removeFromWorkflow("agent-deadbeef")).rejects.toBeInstanceOf(
      AgentRosterNotFoundError,
    );
    await expect(roster.removeFromWorkflow("agent-deadbeef")).rejects.toThrow(/找不到该 Agent/u);
    const agent = await roster.register({
      projectIdentifier: "project-a",
      displayName: "牛牛",
      hierarchyLevel: 1,
    });
    await expect(roster.restoreToWorkflow(agent.agentInstanceIdentifier)).rejects.toBeInstanceOf(
      AgentRosterNotRemovedError,
    );
    await roster.removeFromWorkflow(agent.agentInstanceIdentifier);
    await expect(roster.removeFromWorkflow(agent.agentInstanceIdentifier)).rejects.toBeInstanceOf(
      AgentRosterAlreadyRemovedError,
    );
    await expect(roster.removeFromWorkflow(agent.agentInstanceIdentifier)).rejects.toThrow(
      /已经移出工作流/u,
    );
  });

  it("⑤ 历史导入不覆盖核心已有档案（核心是权威）", async () => {
    const roster = new AgentWorkflowRoster({ stateDirectory });
    await roster.register({
      agentInstanceIdentifier: "agent-main",
      projectIdentifier: "project-a",
      displayName: "主 Agent",
      hierarchyLevel: 1,
      modelIdentifier: null,
    });
    await roster.register({
      agentInstanceIdentifier: "agent-legacy01",
      projectIdentifier: "project-a",
      displayName: "核心里的名字",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: "agent-main",
      modelIdentifier: "model-core",
    });
    const imported = await roster.registerIfAbsent({
      agentInstanceIdentifier: "agent-legacy01",
      projectIdentifier: "project-a",
      displayName: "旧文件里的名字",
      hierarchyLevel: 3,
      modelIdentifier: null,
    });
    expect(imported.displayName).toBe("核心里的名字");
    expect(imported.hierarchyLevel).toBe(2);
    expect((await roster.list("project-a")).length).toBe(2);
  });

  it("⑥ 导入保留原始创建时间与已移出状态", async () => {
    const roster = new AgentWorkflowRoster({ stateDirectory });
    /**
     * 2026-12-22（13.3）：本用例模拟旧存储记录（当时规则下合法、现行规则下
     * 没有上级）；历史导入路径显式跳过层级校验，运行期创建不走这里。
     */
    const imported = await roster.registerIfAbsent(
      {
        agentInstanceIdentifier: "agent-legacy02",
        projectIdentifier: "project-a",
        displayName: "待命的老 Agent",
        hierarchyLevel: 2,
        registeredAtIso: "2026-01-02T03:04:05.000Z",
        removedAtIso: "2026-02-03T04:05:06.000Z",
      },
      { hierarchyValidation: "skip" },
    );
    expect(imported.registeredAtIso).toBe("2026-01-02T03:04:05.000Z");
    expect(imported.removedAtIso).toBe("2026-02-03T04:05:06.000Z");
    expect(await addressGuard().isDeliverableRecipient("agent-legacy02")).toBe(false);
  });
});
