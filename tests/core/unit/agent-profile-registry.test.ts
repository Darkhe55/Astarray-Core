import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";

let stateDirectory: string;

beforeEach(() => {
  stateDirectory = mkdtempSync(path.join(tmpdir(), "astarray-agent-profiles-"));
});

afterEach(() => {
  rmSync(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("核心 Agent 层级档案", () => {
  it("① 登记后可读取层级、上级与项目", async () => {
    const registry = new AgentProfileRegistry({ stateDirectory });
    await registry.register({
      agentInstanceIdentifier: "agent-main",
      projectIdentifier: "project-a",
      displayName: "龙猫",
      hierarchyLevel: 1,
      parentAgentInstanceIdentifier: null,
      modelIdentifier: "model-main",
    });
    await registry.register({
      agentInstanceIdentifier: "agent-secondary",
      projectIdentifier: "project-a",
      displayName: "牛牛",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: "agent-main",
      modelIdentifier: "model-secondary",
    });
    const secondary = await registry.get("agent-secondary");
    expect(secondary?.hierarchyLevel).toBe(2);
    expect(secondary?.parentAgentInstanceIdentifier).toBe("agent-main");
    expect((await registry.list("project-a")).map((profile) => profile.displayName)).toEqual([
      "龙猫",
      "牛牛",
    ]);
  });

  it("② 重复登记同一实例覆盖旧档案，不产生重复项", async () => {
    const registry = new AgentProfileRegistry({ stateDirectory });
    await registry.register({
      agentInstanceIdentifier: "agent-main",
      projectIdentifier: "project-a",
      displayName: "主 Agent",
      hierarchyLevel: 1,
      parentAgentInstanceIdentifier: null,
      modelIdentifier: null,
    });
    await registry.register({
      agentInstanceIdentifier: "agent-secondary",
      projectIdentifier: "project-a",
      displayName: "次级",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: "agent-main",
      modelIdentifier: null,
    });
    await registry.register({
      agentInstanceIdentifier: "agent-x",
      projectIdentifier: "project-a",
      displayName: "旧名",
      hierarchyLevel: 3,
      parentAgentInstanceIdentifier: "agent-secondary",
      modelIdentifier: null,
    });
    await registry.register({
      agentInstanceIdentifier: "agent-x",
      projectIdentifier: "project-a",
      displayName: "新名",
      hierarchyLevel: 3,
      parentAgentInstanceIdentifier: "agent-secondary",
      modelIdentifier: "model-x",
    });
    const all = await registry.list();
    expect(all.filter((profile) => profile.agentInstanceIdentifier === "agent-x")).toHaveLength(1);
    expect(all.find((profile) => profile.agentInstanceIdentifier === "agent-x")?.displayName).toBe(
      "新名",
    );
  });

  it("③ 层级/归属强制校验（用户决策 13.3）：越界创建一律拒绝", async () => {
    const registry = new AgentProfileRegistry({ stateDirectory });
    await registry.register({
      agentInstanceIdentifier: "agent-main",
      projectIdentifier: "project-a",
      displayName: "主 Agent",
      hierarchyLevel: 1,
      parentAgentInstanceIdentifier: null,
      modelIdentifier: null,
    });
    /** 主 Agent 不得挂上级。 */
    await expect(
      registry.register({
        agentInstanceIdentifier: "agent-main2",
        projectIdentifier: "project-a",
        displayName: "冒牌主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: "agent-main",
        modelIdentifier: null,
      }),
    ).rejects.toMatchObject({ violationCode: "main-agent-parent-forbidden" });
    /** 2 级缺上级。 */
    await expect(
      registry.register({
        agentInstanceIdentifier: "agent-orphan",
        projectIdentifier: "project-a",
        displayName: "孤儿次级",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: null,
        modelIdentifier: null,
      }),
    ).rejects.toMatchObject({ violationCode: "parent-required" });
    /** 越级：1 级直接创建 3 级。 */
    await expect(
      registry.register({
        agentInstanceIdentifier: "agent-skip",
        projectIdentifier: "project-a",
        displayName: "越级三级",
        hierarchyLevel: 3,
        parentAgentInstanceIdentifier: "agent-main",
        modelIdentifier: null,
      }),
    ).rejects.toMatchObject({ violationCode: "parent-level-not-immediate" });
    /** 上级不存在。 */
    await expect(
      registry.register({
        agentInstanceIdentifier: "agent-ghost",
        projectIdentifier: "project-a",
        displayName: "幽灵次级",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "agent-nobody",
        modelIdentifier: null,
      }),
    ).rejects.toMatchObject({ violationCode: "parent-not-found" });
    /** 层级越界：五级。 */
    await expect(
      registry.register({
        agentInstanceIdentifier: "agent-l5",
        projectIdentifier: "project-a",
        displayName: "五级",
        hierarchyLevel: 5,
        parentAgentInstanceIdentifier: "agent-main",
        modelIdentifier: null,
      }),
    ).rejects.toMatchObject({ violationCode: "hierarchy-level-out-of-range" });
    /** 合法链：1 → 2 → 3 → 4 全部放行。 */
    await registry.register({
      agentInstanceIdentifier: "agent-l2",
      projectIdentifier: "project-a",
      displayName: "次级",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: "agent-main",
      modelIdentifier: null,
    });
    await registry.register({
      agentInstanceIdentifier: "agent-l3",
      projectIdentifier: "project-a",
      displayName: "三级",
      hierarchyLevel: 3,
      parentAgentInstanceIdentifier: "agent-l2",
      modelIdentifier: null,
    });
    await registry.register({
      agentInstanceIdentifier: "agent-l4",
      projectIdentifier: "project-a",
      displayName: "四级",
      hierarchyLevel: 4,
      parentAgentInstanceIdentifier: "agent-l3",
      modelIdentifier: null,
    });
    expect((await registry.list("project-a")).map((profile) => profile.hierarchyLevel)).toEqual([
      1, 2, 3, 4,
    ]);
  });
});
