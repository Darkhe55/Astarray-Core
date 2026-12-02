import { describe, expect, it } from "vitest";

import {
  buildMainAgentToolDescriptors,
  createMainAgentToolPort,
} from "../../../packages/core/src/orchestration/main-agent-tools.js";

describe("主 Agent 控制面工具", () => {
  it("① 只暴露列 Agent、创建次级、移除次级", () => {
    expect(buildMainAgentToolDescriptors().map((descriptor) => descriptor.name)).toEqual([
      "listProjectAgents",
      "createSecondaryAgent",
      "removeSecondaryAgent",
    ]);
  });

  it("② 工具端口真实调用注入的持久化端口", async () => {
    const calls: string[] = [];
    const port = createMainAgentToolPort({
      listAgents: async () => [
        { agentInstanceIdentifier: "agent-a", displayName: "牛牛", hierarchyLevel: 1 },
      ],
      createSecondaryAgent: async (input) => {
        calls.push("create:" + input.displayName);
        return {
          agentInstanceIdentifier: "agent-b",
          displayName: input.displayName,
          hierarchyLevel: 2,
        };
      },
      removeAgent: async (identifier) => {
        calls.push("remove:" + identifier);
      },
    });
    const list = await port.execute("listProjectAgents", "{}", "call-1", new AbortController().signal);
    expect(list.kind).toBe("success");
    if (list.kind === "success") expect(list.outputText).toContain("agent-a");
    const create = await port.execute(
      "createSecondaryAgent",
      JSON.stringify({ displayName: "新次级" }),
      "call-2",
      new AbortController().signal,
    );
    expect(create.kind).toBe("success");
    await port.execute(
      "removeSecondaryAgent",
      JSON.stringify({ agentInstanceIdentifier: "agent-b" }),
      "call-3",
      new AbortController().signal,
    );
    expect(calls).toEqual(["create:新次级", "remove:agent-b"]);
  });

  it("③ 空名称与未知工具失败", async () => {
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => {
        throw new Error("should not run");
      },
      removeAgent: async () => undefined,
    });
    const empty = await port.execute(
      "createSecondaryAgent",
      JSON.stringify({ displayName: "" }),
      "call-4",
      new AbortController().signal,
    );
    expect(empty.kind).toBe("error");
    const unknown = await port.execute("writeFile", "{}", "call-5", new AbortController().signal);
    expect(unknown.kind).toBe("error");
  });
});
