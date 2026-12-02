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
      agentInstanceIdentifier: "agent-x",
      projectIdentifier: "project-a",
      displayName: "旧名",
      hierarchyLevel: 3,
      parentAgentInstanceIdentifier: null,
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
    expect(all).toHaveLength(1);
    expect(all[0]?.displayName).toBe("新名");
    expect(all[0]?.parentAgentInstanceIdentifier).toBe("agent-secondary");
  });
});
