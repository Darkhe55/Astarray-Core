/**
 * 修复 5：agent_spawn / agent_delegate 清单存在性整批校验与正文未列路径提示性建议。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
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

function sseText(text: string): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }) +
    "\n\ndata: [DONE]\n\n"
  );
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
      taskExecutionId: "task-exec:fix5",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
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

async function createFacade(stateDirectory: string, endpoint: string): Promise<AstarrayApplicationFacade> {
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
      requestTimeoutMilliseconds: 15_000,
    },
    statusPollIntervalMilliseconds: 20,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-fix5", mode: "assist" });
  return facade;
}

async function registerTree(stateDirectory: string, l1Id: string, l2Id: string, l3Id: string): Promise<void> {
  const profiles = new AgentProfileRegistry({ stateDirectory });
  await profiles.register({
    agentInstanceIdentifier: l1Id,
    projectIdentifier: null,
    displayName: "主",
    hierarchyLevel: 1,
    parentAgentInstanceIdentifier: null,
    modelIdentifier: null,
  });
  await profiles.register({
    agentInstanceIdentifier: l2Id,
    projectIdentifier: null,
    displayName: "L2 负责人",
    hierarchyLevel: 2,
    parentAgentInstanceIdentifier: l1Id,
    modelIdentifier: null,
  });
  await profiles.register({
    agentInstanceIdentifier: l3Id,
    projectIdentifier: null,
    displayName: "L3 执行",
    hierarchyLevel: 3,
    parentAgentInstanceIdentifier: l2Id,
    modelIdentifier: null,
  });
  const creations = new AgentCreationRegistry({ stateDirectory });
  await creations.registerCreatedAgent({ agentInstanceId: l2Id, createdByAgentInstanceId: l1Id });
  await creations.registerCreatedAgent({ agentInstanceId: l3Id, createdByAgentInstanceId: l2Id });
}

function getBoundChildIds(facade: AstarrayApplicationFacade, parentMissionId: string): string[] {
  const map = (
    facade as unknown as {
      runtime: { controller: { delegatedChildMissionIdentifiers: Map<string, Set<string>> } };
    }
  ).runtime.controller.delegatedChildMissionIdentifiers;
  return [...(map.get(parentMissionId) ?? [])];
}

async function readSummaryStatus(stateDirectory: string, missionId: string): Promise<string | null> {
  try {
    const s = JSON.parse(
      await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
    ) as { status?: string };
    return s.status ?? null;
  } catch {
    return null;
  }
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

describe("修复 5：委派清单存在性整批拒绝与正文路径提示", () => {
  it("agent_delegate：整批含坏 readableFileList 时兄弟合法任务也不派发；修正后成功并返回未列路径提示，产出 executionPath 尚未创建也放行", async () => {
    const stateDirectory = await makeTempDir("astarray-fix5-del-state-");
    const workspaceRoot = await makeTempDir("astarray-fix5-del-ws-");
    await fs.mkdir(path.join(workspaceRoot, "inputs"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, "inputs", "data.csv"), "1,2\n", "utf8");
    await fs.writeFile(path.join(workspaceRoot, "inputs", "extra.csv"), "extra\n", "utf8");

    const l2Id = "l2-fix5-del";
    const l3Id = "l3-fix5-del";
    const l2Bodies: string[] = [];
    let l2Calls = 0;

    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2")) {
        l2Bodies.push(body);
        l2Calls += 1;
        if (l2Calls === 1) {
          return sseToolCall(
            "agent_delegate",
            {
              tasks: [
                {
                  description: "合法兄弟任务不应部分派发",
                  targetAgentInstanceIdentifier: l3Id,
                  readableFileList: ["inputs/data.csv"],
                },
                {
                  description: "含不存在读清单条目的坏任务",
                  targetAgentInstanceIdentifier: l3Id,
                  readableFileList: ["inputs/missing-input.csv"],
                },
              ],
            },
            "fix5-del-bad",
          );
        }
        if (l2Calls === 2) {
          return sseToolCall(
            "agent_delegate",
            {
              tasks: [
                {
                  description:
                    "请读取 inputs/data.csv 处理；正文顺带提及 inputs/extra.csv、notes/ghost.txt 与 and/or 短语",
                  targetAgentInstanceIdentifier: l3Id,
                  readableFileList: ["inputs/data.csv"],
                  executionPath: "outputs/future-dir",
                  allowedToolNames: ["readFile"],
                },
              ],
            },
            "fix5-del-good",
          );
        }
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      await registerTree(stateDirectory, l1Id, l2Id, l3Id);
      const submitted = await facade.submitTask({
        sessionId: "session-fix5",
        taskIdentifier: "fix5-del-parent",
        prompt: "FIX5_DEL_PARENT 委派校验任务",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: l2Id,
      });
      const parentMissionId = submitted.missionIdentifier!;
      await waitForCondition(
        async () =>
          l2Calls >= 3 && (await readSummaryStatus(stateDirectory, parentMissionId)) === "done",
        "L2 三轮模型调用并收口 done",
      );

      expect(l2Bodies).toHaveLength(3);
      // 第 2 轮请求带回了第 1 批整批拒绝的工具错误；第 2 轮发出前内存里没有任何已建子 mission
      const refusalBody = l2Bodies[1]!;
      expect(refusalBody).toContain("inputs/missing-input.csv");
      expect(refusalBody).toContain("不存在的条目");
      expect(refusalBody).toContain("已整批拒绝");
      expect(refusalBody).toContain("修正");
      expect(refusalBody).toContain("重新派发");

      // 第 3 轮请求带回了第 2 批成功结果 JSON（含 delegationHints 字段）
      const successBody = l2Bodies[2]!;
      const parsedSuccess = JSON.parse(successBody) as { messages: Array<{ role: string; content?: string }> };
      const lastToolContent = parsedSuccess.messages.filter((m) => m.role === "tool").at(-1)?.content ?? "";
      const parsedToolResult = JSON.parse(lastToolContent) as { delegationHints?: string[] };
      expect(parsedToolResult.delegationHints).toEqual([
        "检测到正文提及但未列入可读清单的路径：inputs/extra.csv。如属任务必需输入，请优先通过任务调整（closeCentralTask adjust / 重新 agent_delegate 修订清单）追加，而非新建下级重派",
      ]);

      const childIds = getBoundChildIds(facade, parentMissionId);
      expect(childIds).toHaveLength(1);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("agent_spawn：无 target 新建时坏 readableFileList 同样整批拒绝且不建下级档案；路径齐全时正常 spawn", async () => {
    const stateDirectory = await makeTempDir("astarray-fix5-spawn-state-");
    const workspaceRoot = await makeTempDir("astarray-fix5-spawn-ws-");
    await fs.mkdir(path.join(workspaceRoot, "inputs"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, "inputs", "ok.md"), "ok", "utf8");

    const l2Id = "l2-fix5-spawn";
    let l2Calls = 0;
    const l2Bodies: string[] = [];

    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2")) {
        l2Bodies.push(body);
        l2Calls += 1;
        if (l2Calls === 1) {
          return sseToolCall(
            "agent_spawn",
            {
              tasks: [
                {
                  description: "新建下级但读清单路径不存在",
                  displayName: "不该建出的下级",
                  readableFileList: ["inputs/nope.md"],
                },
              ],
            },
            "spawn-bad-1",
          );
        }
        if (l2Calls === 2) {
          return sseToolCall(
            "agent_spawn",
            {
              tasks: [
                {
                  description: "合法新建下级",
                  displayName: "合法下级",
                  readableFileList: ["inputs/ok.md"],
                },
              ],
            },
            "spawn-good-2",
          );
        }
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      await registerTree(stateDirectory, l1Id, l2Id, "l3-fix5-spawn-unused");
      const submitted = await facade.submitTask({
        sessionId: "session-fix5",
        taskIdentifier: "fix5-spawn-parent",
        prompt: "FIX5_SPAWN_PARENT spawn 清单校验",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: l2Id,
      });
      const parentMissionId = submitted.missionIdentifier!;
      await waitForCondition(
        async () =>
          l2Calls >= 3 && (await readSummaryStatus(stateDirectory, parentMissionId)) === "done",
        "L2 spawn 两批后完成",
      );

      expect(l2Bodies[1]).toContain("inputs/nope.md");
      expect(l2Bodies[1]).toContain("已整批拒绝");
      const childIds = getBoundChildIds(facade, parentMissionId);
      expect(childIds).toHaveLength(1);
      const profiles = await new AgentProfileRegistry({ stateDirectory }).list();
      expect(profiles.some((p) => p.displayName === "不该建出的下级")).toBe(false);
      expect(profiles.some((p) => p.displayName === "合法下级")).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
