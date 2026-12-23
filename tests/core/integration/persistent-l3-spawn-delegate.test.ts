/**
 * P0-2 持久 L3 / L4 创建与派发测试（本地 loopback 假 OpenAI Provider，无外网）。
 *
 * - agent_spawn：无 target 新建持久下一级（profile + creation registry 双写）并派发；
 *   带已存在直属下一级 target 时复用不重复建档；子 mission 带 L3/L4 身份档案与真实
 *   responsibleSecondaryAgentInstanceId（非 `secondary:mission-*`）。
 * - agent_delegate：只派给已存在的直属下一级；target 不存在或缺失返回明确工具错误（引导
 *   先用 agent_spawn），不静默落临时 Worker；指向合法已存在直属下级时正常派发。
 * - L3 的 agent_spawn 经 canSpawnQuaternary 创建持久 L4。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const runningServers: http.Server[] = [];
const tempDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    runningServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        }),
    ),
  );
  for (const directory of tempDirectories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

function sseToolCall(toolName: string, args: unknown, callId: string): string {
  return (
    "data: " +
    JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, id: callId, function: { name: toolName, arguments: JSON.stringify(args) } },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    }) +
    "\n\ndata: [DONE]\n\n"
  );
}

function completionMarker(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:spawn",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

function sseText(text: string): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }) +
    "\n\ndata: [DONE]\n\n"
  );
}

async function startFakeProvider(handler: (body: string) => string): Promise<{
  endpoint: string;
  bodies: string[];
}> {
  const bodies: string[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += String(chunk)));
    request.on("end", () => {
      bodies.push(raw);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(handler(raw));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return { endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions", bodies };
}

async function createAssistFacade(
  stateDirectory: string,
  endpoint: string,
): Promise<AstarrayApplicationFacade> {
  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async () => true,
      readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
    },
  });
  registry.register(createOpenAiCompatibleProviderRegistration());
  const facade = await AstarrayApplicationFacade.create({
    stateDirectory,
    mode: "assist",
    runtime: "provider",
    useFeedbackProcess: false,
    providerRuntimeRegistry: registry,
    maximumLoopIterations: 10,
    provider: {
      providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
      modelIdentifier: "fake-model",
      allowedModelIdentifiers: ["fake-model"],
      requiredCapabilities: ["streaming", "tool-calling"],
      baseUrl: endpoint,
      protectedCredentialReferenceId: "cred-1",
      requestTimeoutMilliseconds: 5_000,
    },
    statusPollIntervalMilliseconds: 10,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-spawn", mode: "assist" });
  return facade;
}

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

/** 登记测试上级个体（profile + creation registry），保证可作为 submitTask 目标和上级父档。 */
async function registerPersistentAgent(input: {
  stateDirectory: string;
  facade: AstarrayApplicationFacade;
  id: string;
  level: number;
  parentId: string | null;
  displayName: string;
  projectIdentifier?: string;
}): Promise<void> {
  await input.facade.registerAgentProfile({
    agentInstanceIdentifier: input.id,
    projectIdentifier: input.projectIdentifier ?? "project-a",
    displayName: input.displayName,
    hierarchyLevel: input.level,
    parentAgentInstanceIdentifier: input.parentId,
  });
  await new AgentCreationRegistry({ stateDirectory: input.stateDirectory }).registerCreatedAgent({
    agentInstanceId: input.id,
    createdByAgentInstanceId: input.parentId,
  });
}

async function submitL2Parent(
  facade: AstarrayApplicationFacade,
  l2Id: string,
  prompt = "L2_PARENT 任务",
  workspaceRootPath?: string,
) {
  const result = await facade.submitTask({
    sessionId: "session-spawn",
    taskIdentifier: "parent-task-" + Math.random().toString(36).slice(2, 8),
    prompt,
    projectIdentifier: "project-a",
    targetAgentInstanceIdentifier: l2Id,
    ...(workspaceRootPath === undefined ? {} : { workspaceRootPath }),
  });
  return result.missionIdentifier!;
}

async function readMissionSummary(stateDirectory: string, missionId: string) {
  return JSON.parse(
    await fs.readFile(
      path.join(stateDirectory, "missions", missionId, "summary.json"),
      "utf8",
    ),
  ) as Record<string, unknown>;
}

async function listChildMissionIdsOfParent(
  stateDirectory: string,
  parentMissionId: string,
): Promise<string[]> {
  const ids = (await fs.readdir(path.join(stateDirectory, "missions")).catch(() => [] as string[])).filter(
    (id) => id !== parentMissionId,
  );
  const out: string[] = [];
  for (const id of ids) {
    const summary = await readMissionSummary(stateDirectory, id).catch(() => null);
    if (summary === null) continue;
    const relations = JSON.parse(
      await fs
        .readFile(path.join(stateDirectory, "mission-relations", id + ".json"), "utf8")
        .catch(() => "{}"),
    ) as { parentMissionIdentifier?: string | null };
    if (relations.parentMissionIdentifier === parentMissionId) out.push(id);
  }
  return out;
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 25_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe("P0-2：agent_spawn 创建持久 L3 并派发", () => {
  it("L2 调 agent_spawn 无 target（带 displayName）→ 建档双写、createdBy 正确、子 mission 责任=真实 L3、L3 Worker 以 L3 身份执行", async () => {
    const stateDirectory = await makeTempDir("astarray-spawn-create-state-");
    let l3Requests = 0;
    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2")) {
        if (!body.includes('"role":"tool"')) {
          return sseToolCall(
            "agent_spawn",
            {
              tasks: [
                {
                  description: "子任务：整理报告甲",
                  displayName: "三级报告专员",
                  allowedToolNames: ["readFile"],
                },
              ],
            },
            "call-spawn-1",
          );
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L3")) {
        l3Requests += 1;
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });
    const facade = await createAssistFacade(stateDirectory, server.endpoint);
    try {
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l1-root",
        level: 1,
        parentId: null,
        displayName: "主 Agent",
      });
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l2-parent",
        level: 2,
        parentId: "l1-root",
        displayName: "次级 L2",
      });

      const parentMissionId = await submitL2Parent(facade, "l2-parent");
      await waitForCondition(async () => {
        const childIds = await listChildMissionIdsOfParent(stateDirectory, parentMissionId);
        return childIds.length === 1 && l3Requests >= 1;
      }, "L3 子 mission 已建且 L3 Worker 已发起模型请求");

      const profilesDoc = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "agent-profiles.json"), "utf8"),
      ) as { profiles: Array<Record<string, unknown>> };
      const spawnedL3List = profilesDoc.profiles.filter(
        (profile) =>
          profile["parentAgentInstanceIdentifier"] === "l2-parent" &&
          profile["hierarchyLevel"] === 3,
      );
      expect(spawnedL3List).toHaveLength(1);
      const l3Id = String(spawnedL3List[0]!["agentInstanceIdentifier"]);
      expect(spawnedL3List[0]!["displayName"]).toBe("三级报告专员");
      expect(spawnedL3List[0]!["projectIdentifier"]).toBe("project-a");

      const creationRecord = await new AgentCreationRegistry({ stateDirectory }).getRecord(l3Id);
      expect(creationRecord).not.toBeNull();
      expect(creationRecord?.createdByAgentInstanceId).toBe("l2-parent");
      expect(creationRecord?.recycledAtIso).toBeNull();

      const childIds = await listChildMissionIdsOfParent(stateDirectory, parentMissionId);
      expect(childIds).toHaveLength(1);
      const childSummary = await readMissionSummary(stateDirectory, childIds[0]!);
      expect(childSummary["responsibleSecondaryAgentInstanceId"]).toBe(l3Id);
      expect(String(childSummary["responsibleSecondaryAgentInstanceId"])).not.toContain("secondary:mission-");
      expect(childSummary["origin"]).toMatchObject({ kind: "agent-delegation", agentInstanceId: "l2-parent" });

      // L3 Worker 以 L3 身份档案执行（显示名 + 层级 L3），并最终 done。
      const l3Request = server.bodies.find((body) => getSystemContent(body).includes("层级 L3"));
      expect(l3Request).toBeDefined();
      expect(l3Request).toContain("三级报告专员");
      await waitForCondition(
        async () => (await readMissionSummary(stateDirectory, childIds[0]!))["status"] === "done",
        "L3 子 mission 完成 done",
      );

      // agent_spawn 工具结果向模型回报了新建个体 id（createdAgentInstanceIdentifiers）。
      const l2SecondRequest = server.bodies.find(
        (body) => getSystemContent(body).includes("层级 L2") && body.includes('"role":"tool"'),
      );
      expect(l2SecondRequest).toBeDefined();
      expect(l2SecondRequest).toContain(l3Id);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("L2 调 agent_spawn 带已存在直属 L3 target → 复用不重复建档，createdAgentInstanceIdentifiers 为空", async () => {
    const stateDirectory = await makeTempDir("astarray-spawn-reuse-state-");
    let l3Calls = 0;
    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2")) {
        if (!body.includes('"role":"tool"')) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "复用任务", targetAgentInstanceIdentifier: "agent-l3-existing" }] },
            "call-spawn-reuse",
          );
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L3")) l3Calls += 1;
      return sseText(completionMarker());
    });
    const facade = await createAssistFacade(stateDirectory, server.endpoint);
    try {
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l1-root",
        level: 1,
        parentId: null,
        displayName: "主 Agent",
      });
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l2-parent",
        level: 2,
        parentId: "l1-root",
        displayName: "次级 L2",
      });
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "agent-l3-existing",
        level: 3,
        parentId: "l2-parent",
        displayName: "已有三级",
      });

      const parentMissionId = await submitL2Parent(facade, "l2-parent");
      await waitForCondition(async () => {
        const childIds = await listChildMissionIdsOfParent(stateDirectory, parentMissionId);
        return childIds.length === 1 && l3Calls >= 1;
      }, "复用 L3 的子 mission 已执行");

      const profilesDoc = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "agent-profiles.json"), "utf8"),
      ) as { profiles: Array<Record<string, unknown>> };
      const directL3Profiles = profilesDoc.profiles.filter(
        (profile) =>
          profile["parentAgentInstanceIdentifier"] === "l2-parent" &&
          profile["hierarchyLevel"] === 3,
      );
      expect(directL3Profiles).toHaveLength(1);
      expect(directL3Profiles[0]!["agentInstanceIdentifier"]).toBe("agent-l3-existing");

      const childIds = await listChildMissionIdsOfParent(stateDirectory, parentMissionId);
      const childSummary = await readMissionSummary(stateDirectory, childIds[0]!);
      expect(childSummary["responsibleSecondaryAgentInstanceId"]).toBe("agent-l3-existing");

      // 工具结果里 createdAgentInstanceIdentifiers 为空数组（未新建个体）。
      const l2Second = server.bodies.find(
        (body) => getSystemContent(body).includes("层级 L2") && body.includes('"role":"tool"'),
      );
      expect(l2Second).toBeDefined();
      const l2SecondMessages = (JSON.parse(l2Second!) as {
        messages: Array<{ role: string; content?: string | null }>;
      }).messages.filter((message) => message.role === "tool");
      const toolOutputs = l2SecondMessages.map((message) =>
        JSON.parse(String(message.content)) as {
          createdAgentInstanceIdentifiers?: string[];
          targetAgentInstanceIdentifiers?: string[];
        },
      );
      expect(toolOutputs[0]?.createdAgentInstanceIdentifiers).toEqual([]);
      expect(toolOutputs[0]?.targetAgentInstanceIdentifiers).toEqual(["agent-l3-existing"]);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("P0-2：agent_delegate 收紧到已存在直属下一级", () => {
  it("target 指向不存在个体 → 工具返回明确错误（含 agent_spawn 引导），不建子 mission；随后 agent_delegate 派给已有 L3 正常成功", async () => {
    const stateDirectory = await makeTempDir("astarray-delegate-strict-state-");
    let l2Calls = 0;
    let l3Calls = 0;
    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2")) {
        l2Calls += 1;
        if (l2Calls === 1) {
          return sseToolCall(
            "agent_delegate",
            { tasks: [{ description: "错误目标子任务", targetAgentInstanceIdentifier: "agent-missing" }] },
            "call-del-missing",
          );
        }
        if (l2Calls === 2) {
          return sseToolCall(
            "agent_delegate",
            { tasks: [{ description: "缺 target 的子任务" }] },
            "call-del-notarget",
          );
        }
        if (l2Calls === 3) {
          return sseToolCall(
            "agent_delegate",
            { tasks: [{ description: "合法派给已有 L3", targetAgentInstanceIdentifier: "agent-l3-real" }] },
            "call-del-valid",
          );
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L3")) l3Calls += 1;
      return sseText(completionMarker());
    });
    const facade = await createAssistFacade(stateDirectory, server.endpoint);
    try {
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l1-root",
        level: 1,
        parentId: null,
        displayName: "主 Agent",
      });
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l2-parent",
        level: 2,
        parentId: "l1-root",
        displayName: "次级 L2",
      });
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "agent-l3-real",
        level: 3,
        parentId: "l2-parent",
        displayName: "真实三级",
      });

      const parentMissionId = await submitL2Parent(facade, "l2-parent");
      await waitForCondition(async () => {
        const childIds = await listChildMissionIdsOfParent(stateDirectory, parentMissionId);
        return childIds.length === 1 && l3Calls >= 1;
      }, "仅合法 delegate 产生了 1 个子 mission");

      // 错误 1（不存在目标）出现在第 2 次 L2 请求的工具结果里，含 agent_spawn 引导。
      const l2Requests = server.bodies.filter((body) => getSystemContent(body).includes("层级 L2"));
      expect(l2Requests[1]).toContain("不存在或不是当前 Agent 的直属下一级");
      expect(l2Requests[1]).toContain("agent_spawn");
      expect(l2Requests[1]).toContain("agent-missing");

      // 错误 2（缺 target）出现在第 3 次 L2 请求里，列出已有直属下级标识 agent-l3-real。
      expect(l2Requests[2]).toContain("必须提供 targetAgentInstanceIdentifier");
      expect(l2Requests[2]).toContain("agent_spawn");
      expect(l2Requests[2]).toContain("agent-l3-real");

      // 前两次失败均未建子 mission；只有第 3 次合法 delegate 建了 1 个且责任为真实 L3。
      const childIds = await listChildMissionIdsOfParent(stateDirectory, parentMissionId);
      expect(childIds).toHaveLength(1);
      expect(
        (await readMissionSummary(stateDirectory, childIds[0]!))["responsibleSecondaryAgentInstanceId"],
      ).toBe("agent-l3-real");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("P0-2：L3 agent_spawn 创建持久 L4（canSpawnQuaternary）", () => {
  it("持久 L3 调 agent_spawn 无 target → 创建 L4（parent=L3、level=4、createdBy=L3）并派发，L4 Worker 不再持有 spawn", async () => {
    const stateDirectory = await makeTempDir("astarray-spawn-l4-state-");
    let l4Calls = 0;
    let l3ToolsSnapshot = "";
    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L3")) {
        if (!body.includes('"role":"tool"')) {
          l3ToolsSnapshot = body;
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "四级子任务说明", displayName: "四级小组甲" }] },
            "call-l3-spawn-l4",
          );
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L4")) l4Calls += 1;
      return sseText(completionMarker());
    });
    const facade = await createAssistFacade(stateDirectory, server.endpoint);
    try {
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l1-root",
        level: 1,
        parentId: null,
        displayName: "主 Agent",
      });
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l2-root",
        level: 2,
        parentId: "l1-root",
        displayName: "上级 L2",
      });
      await registerPersistentAgent({
        stateDirectory,
        facade,
        id: "l3-spawner",
        level: 3,
        parentId: "l2-root",
        displayName: "三级 L3",
      });

      const result = await facade.submitTask({
        sessionId: "session-spawn",
        taskIdentifier: "l3-parent-task",
        prompt: "L3 委派创建四级",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: "l3-spawner",
      });
      const parentMissionId = result.missionIdentifier!;

      await waitForCondition(async () => {
        const childIds = await listChildMissionIdsOfParent(stateDirectory, parentMissionId);
        return childIds.length === 1 && l4Calls >= 1;
      }, "L4 子 mission 已建且 L4 Worker 已执行");

      const profilesDoc = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "agent-profiles.json"), "utf8"),
      ) as { profiles: Array<Record<string, unknown>> };
      const l4Profiles = profilesDoc.profiles.filter(
        (profile) =>
          profile["parentAgentInstanceIdentifier"] === "l3-spawner" &&
          profile["hierarchyLevel"] === 4,
      );
      expect(l4Profiles).toHaveLength(1);
      const l4Id = String(l4Profiles[0]!["agentInstanceIdentifier"]);
      expect(l4Profiles[0]!["displayName"]).toBe("四级小组甲");
      expect(l4Profiles[0]!["projectIdentifier"]).toBe("project-a");

      const creationRecord = await new AgentCreationRegistry({ stateDirectory }).getRecord(l4Id);
      expect(creationRecord?.createdByAgentInstanceId).toBe("l3-spawner");

      const childIds = await listChildMissionIdsOfParent(stateDirectory, parentMissionId);
      const childSummary = await readMissionSummary(stateDirectory, childIds[0]!);
      expect(childSummary["responsibleSecondaryAgentInstanceId"]).toBe(l4Id);

      // L3 持有 agent_spawn（canSpawnQuaternary）；L4 不再下发 agent_spawn。
      expect(l3ToolsSnapshot).toContain('"name":"agent_spawn"');
      const l4Request = server.bodies.find((body) => getSystemContent(body).includes("层级 L4"));
      expect(l4Request).toBeDefined();
      expect(l4Request).not.toContain('"name":"agent_spawn"');
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
