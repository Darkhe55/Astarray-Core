/**
 * V19-P2：L1 主 Agent 回合 provider 请求 usage 落账归因（mission-main-*）与跨回合 requestIdentifier 去撞。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { UsageLedgerStore, queryUsageOverview } from "../../../packages/core/src/orchestration/usage-ledger-store.js";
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

function sseTextWithUsage(text: string, promptTokens: number, outputTokens: number): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }) +
    "\n\ndata: " +
    JSON.stringify({
      choices: [],
      usage: { prompt_tokens: promptTokens, completion_tokens: outputTokens, total_tokens: promptTokens + outputTokens },
    }) +
    "\n\ndata: [DONE]\n\n"
  );
}

function sseToolCallWithUsage(toolName: string, args: unknown, callId: string, promptTokens: number): string {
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
    "\n\ndata: " +
    JSON.stringify({
      choices: [],
      usage: { prompt_tokens: promptTokens, completion_tokens: 6, total_tokens: promptTokens + 6 },
    }) +
    "\n\ndata: [DONE]\n\n"
  );
}

function completionMarkerText(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:usage",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

async function startUsageProvider(handler: (body: string, requestIndex: number) => string): Promise<{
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
      response.end(handler(raw, bodies.length));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return { endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions", bodies };
}

async function createFacadeWithModel(
  stateDirectory: string,
  endpoint: string,
  modelIdentifier = "main-model-test",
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
    maximumLoopIterations: 8,
    provider: {
      providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
      modelIdentifier,
      allowedModelIdentifiers: [modelIdentifier],
      requiredCapabilities: ["streaming", "tool-calling"],
      baseUrl: endpoint,
      protectedCredentialReferenceId: "cred-1",
      requestTimeoutMilliseconds: 15_000,
    },
    statusPollIntervalMilliseconds: 10,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-usage-main", mode: "assist" });
  return facade;
}

function isMainTurnBody(body: string): boolean {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const sys = (parsed.messages ?? []).find((m) => m.role === "system");
  return typeof sys?.content === "string" && sys.content.includes("你是项目主 Agent");
}

async function readDiskEntries(stateDirectory: string) {
  return new UsageLedgerStore({ baseDirectory: stateDirectory }).readAll();
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

describe("V19-P2 L1 主回合 usage 归因", () => {
  it("① 同步 L1 主回合：usage 条目带该回合 mission-main-*、主模型标识与主 Agent 身份，且 queryUsageOverview 按 mission 可查", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-main-usage-sync-");
    let mainRequestCount = 0;
    const { endpoint } = await startUsageProvider((body, index) => {
      if (isMainTurnBody(body)) {
        mainRequestCount += 1;
        return sseTextWithUsage("主 Agent 正常回答。", 20 + mainRequestCount, 5);
      }
      void index;
      return sseTextWithUsage("已完成。\n" + completionMarkerText(), 10, 4);
    });
    const facade = await createFacadeWithModel(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const result = await facade.submitConversationTurn({
        sessionId: "session-usage-main",
        prompt: "你好主模型，报一下可用 Agent",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-usage-sync-1",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");
      expect(result.missionIdentifier.startsWith("mission-main-")).toBe(true);

      const entries = await readDiskEntries(stateDirectory);
      const mine = entries.filter((e) => e.missionIdentifier === result.missionIdentifier);
      expect(mine).toHaveLength(mainRequestCount);
      expect(mine.length).toBe(1);
      expect(mine[0]?.modelIdentifier).toBe("main-model-test");
      expect(mine[0]?.sourceAgentInstanceId).toBe("agent-main");
      expect(mine[0]?.inputTokenCount).toBe(21);
      expect(mine[0]?.outputTokenCount).toBe(5);

      const overview = await queryUsageOverview({
        store: new UsageLedgerStore({ baseDirectory: stateDirectory }),
        query: { missionIdentifier: result.missionIdentifier },
      });
      expect(overview.coverage.matchedEntryCount).toBe(1);
      expect(overview.coverage.missionIdentifier).toBe(result.missionIdentifier);
    } finally {
      await facade.shutdown();
    }
  });

  it("② 连续两个同步主回合 + 单回合 3 次模型请求的工具循环：每个 mission-main-* 按实际请求次数各落条目，无跨回合 requestIdentifier 撞键丢账", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-main-usage-multi-");
    let turn3Requests = 0;
    const { endpoint } = await startUsageProvider((body) => {
      if (!isMainTurnBody(body)) {
        return sseTextWithUsage("非主回合回复", 5, 2);
      }
      const parsed = JSON.parse(body) as { messages?: Array<{ role?: string }> };
      const toolMsgCount = (parsed.messages ?? []).filter((m) => m.role === "tool").length;
      // 工具循环回合标记：用户提示含「工具循环」时走 2 次工具调用 → 共 3 次模型请求
      if (JSON.stringify(parsed.messages).includes("工具循环多轮验证")) {
        turn3Requests += 1;
        if (toolMsgCount === 0) return sseToolCallWithUsage("listProjectAgents", {}, "call-u-1", 30);
        if (toolMsgCount === 1) return sseToolCallWithUsage("readAgentInbox", {}, "call-u-2", 40);
        return sseTextWithUsage("多轮工具循环完成总结。", 50, 9);
      }
      return sseTextWithUsage("普通单轮回答 " + String(Math.random()).slice(2), 15, 4);
    });
    const facade = await createFacadeWithModel(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const t1 = await facade.submitConversationTurn({
        sessionId: "session-usage-main",
        prompt: "第一轮普通问题",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-usage-m1",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      const t2 = await facade.submitConversationTurn({
        sessionId: "session-usage-main",
        prompt: "第二轮不同问题",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-usage-m2",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      const t3 = await facade.submitConversationTurn({
        sessionId: "session-usage-main",
        prompt: "请工具循环多轮验证：先查两次项目 Agent 再总结",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-usage-m3",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(t3.kind).toBe("reply");

      const entries = await readDiskEntries(stateDirectory);
      expect(entries.filter((e) => e.missionIdentifier === t1.missionIdentifier)).toHaveLength(1);
      expect(entries.filter((e) => e.missionIdentifier === t2.missionIdentifier)).toHaveLength(1);
      const t3Entries = entries.filter((e) => e.missionIdentifier === t3.missionIdentifier);
      expect(turn3Requests).toBe(3);
      expect(t3Entries).toHaveLength(3);
      expect(new Set(t3Entries.map((e) => e.requestIdentifier)).size).toBe(3);
      expect(new Set(t3Entries.map((e) => e.inputTokenCount)).size).toBe(3);
      for (const e of t3Entries) {
        expect(e.modelIdentifier).toBe("main-model-test");
        expect(e.sourceAgentInstanceId).toBe("agent-main");
      }
      // 主回合记录全部归属于各自 mission-main-*，不再出现 missionIdentifier=null 的主模型漏归属条目
      const nullMissionEntries = entries.filter((e) => e.missionIdentifier === null);
      expect(nullMissionEntries).toEqual([]);
    } finally {
      await facade.shutdown();
    }
  });

  it("③ GUI 异步路径（waitForReply: false）主回合：usage 落盘归属信封 mission-main-*", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-main-usage-async-");
    const { endpoint } = await startUsageProvider((body) => {
      if (isMainTurnBody(body)) return sseTextWithUsage("异步主回合完成。", 25, 6);
      return sseTextWithUsage(completionMarkerText(), 10, 3);
    });
    const facade = await createFacadeWithModel(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const accepted = await facade.submitConversationTurn({
        sessionId: "session-usage-main",
        prompt: "异步主回合 usage 测试",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-usage-async",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
        waitForReply: false,
      });
      expect(accepted.kind).toBe("accepted");
      await waitForCondition(async () => {
        const entries = await readDiskEntries(stateDirectory);
        return entries.some((e) => e.missionIdentifier === accepted.missionIdentifier);
      }, "异步主回合 usage 落盘");

      const entries = (await readDiskEntries(stateDirectory)).filter(
        (e) => e.missionIdentifier === accepted.missionIdentifier,
      );
      expect(entries.length).toBeGreaterThanOrEqual(1);
      expect(entries[0]?.modelIdentifier).toBe("main-model-test");
      expect(entries[0]?.sourceAgentInstanceId).toBe("agent-main");
      expect(entries[0]?.inputTokenCount).toBe(25);
    } finally {
      await facade.shutdown();
    }
  });

  it("④ worker 路径归因保持不变：任务 missionId 归 worker 调用，不误标成 mission-main-*", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-worker-usage-unchanged-");
    const { endpoint } = await startUsageProvider((body) => {
      if (isMainTurnBody(body)) return sseTextWithUsage("主回合文本", 10, 2);
      return sseTextWithUsage(completionMarkerText(), 33, 7);
    });
    const facade = await createFacadeWithModel(stateDirectory, endpoint, "worker-or-default-model");
    try {
      const targetAgentId = "l2-usage-target";
      await facade.registerAgentProfile({
        agentInstanceIdentifier: targetAgentId,
        projectIdentifier: "project-a",
        displayName: "L2 目标",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: null,
      }).catch(async () => {
        // L1 parent 不存在时改为先建 L1 再建 L2
        await facade.registerAgentProfile({
          agentInstanceIdentifier: "l1-for-usage",
          projectIdentifier: "project-a",
          displayName: "L1",
          hierarchyLevel: 1,
          parentAgentInstanceIdentifier: null,
        });
        await facade.registerAgentProfile({
          agentInstanceIdentifier: targetAgentId,
          projectIdentifier: "project-a",
          displayName: "L2 目标",
          hierarchyLevel: 2,
          parentAgentInstanceIdentifier: "l1-for-usage",
        });
      });
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: targetAgentId,
        createdByAgentInstanceId: "l1-for-usage",
      });
      const submitted = await facade.submitTask({
        sessionId: "session-usage-main",
        taskIdentifier: "task-worker-usage",
        prompt: "worker 执行普通任务",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: targetAgentId,
      });
      await waitForCondition(async () => {
        const entries = await readDiskEntries(stateDirectory);
        return entries.some((e) => e.missionIdentifier === submitted.missionIdentifier);
      }, "worker usage 条目落盘");

      const entries = await readDiskEntries(stateDirectory);
      const workerEntries = entries.filter((e) => e.missionIdentifier === submitted.missionIdentifier);
      expect(workerEntries.length).toBeGreaterThanOrEqual(1);
      expect(workerEntries.every((e) => e.missionIdentifier === submitted.missionIdentifier)).toBe(true);
      expect(workerEntries.every((e) => !String(e.missionIdentifier).startsWith("mission-main-"))).toBe(true);
      expect(workerEntries[0]?.modelIdentifier).toBe("worker-or-default-model");
      expect(workerEntries.some((e) => e.inputTokenCount === 33)).toBe(true);
    } finally {
      await facade.shutdown();
    }
  });
});
