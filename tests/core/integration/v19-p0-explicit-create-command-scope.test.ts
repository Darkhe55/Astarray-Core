/**
 * V19-P0-2：显式「创建次级 Agent」命令捷径收窄为纯创建命令。
 * 携带任务内容的创建请求必须进入主 Agent 模型回合（只创建不派发受完成门禁判 blocked），
 * 纯创建命令仍走 createSecondaryAgentDirect 确定性捷径。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { ExplicitCommandFacet } from "../../../packages/core/src/public-sdk-facets/explicit-command-facet.js";
import { SUBORDINATE_NOT_DELEGATED_REASON } from "../../../packages/core/src/orchestration/subordinate-dispatch-gate.js";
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

interface ChatMessage {
  readonly role?: string;
  readonly content?: unknown;
}

async function startFakeProvider(
  handler: (messages: ChatMessage[]) => string,
): Promise<{ endpoint: string; bodies: string[] }> {
  const bodies: string[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += String(chunk)));
    request.on("end", () => {
      bodies.push(raw);
      const parsed = JSON.parse(raw) as { messages?: ChatMessage[] };
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(handler(parsed.messages ?? []));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return { endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions", bodies };
}

function systemContent(messages: ChatMessage[]): string {
  const sys = messages.find((message) => message.role === "system");
  return typeof sys?.content === "string" ? sys.content : "";
}

function lastUserContent(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === "user") {
      const content = messages[i]?.content;
      return typeof content === "string" ? content : JSON.stringify(content);
    }
  }
  return "";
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
      requestTimeoutMilliseconds: 10_000,
    },
    statusPollIntervalMilliseconds: 10,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-v19-p0", mode: "assist" });
  return facade;
}

async function readSummary(stateDirectory: string, missionId: string) {
  return JSON.parse(
    await fs.readFile(
      path.join(stateDirectory, "missions", missionId, "summary.json"),
      "utf8",
    ),
  ) as Record<string, unknown>;
}

async function waitForTerminalSummary(stateDirectory: string, missionId: string) {
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    const summary = await readSummary(stateDirectory, missionId);
    if (summary["status"] !== "running") return summary;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("等待主回合终态超时");
}

describe("V19-P0-2：创建命令捷径纯度守卫", () => {
  it("① 纯度矩阵：纯创建命令走捷径；携带任务内容或任务说明一律 return null 且不调用 createSecondaryAgentDirect", async () => {
    const createdNames: string[] = [];
    let idSeq = 0;
    const facet = new ExplicitCommandFacet({
      createSecondaryAgentDirect: async (input: { displayName: string }) => {
        createdNames.push(input.displayName);
        idSeq += 1;
        return { agentInstanceIdentifier: "agent-fake" + String(idSeq) };
      },
      submitMainAgentReply: async (input: { replyText: string }) => ({
        missionIdentifier: "m-1",
        taskIdentifier: "t-1",
        replyText: input.replyText,
      }),
    } as never);

    const pureCases: Array<[string, string]> = [
      ["创建一个叫牛牛的次级agent", "牛牛"],
      ["新建次级 Agent", "新次级"],
      ["请帮我创建一个次级agent，名称：研究员", "研究员"],
      ["请创建次级 Agent，名字叫验收次级", "验收次级"],
      ["创建次级agent，名字叫小雨", "小雨"],
    ];
    for (const [prompt, expectedName] of pureCases) {
      createdNames.length = 0;
      const result = await facet.tryExplicitMainAgentCommand({
        sessionId: "session-v19-p0",
        prompt,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result).not.toBeNull();
      expect(result?.kind).toBe("reply");
      expect(result?.replyText).toMatch(
        new RegExp(`^已创建次级 Agent：${expectedName}（agent-fake\\d+）。$`),
      );
      expect(createdNames).toEqual([expectedName]);
    }

    const impurePrompts = [
      "创建一个次级agent帮我制作太阳系html页面",
      "新建一个次级 Agent 并让它去写测试",
      "帮我新建一个 agent 做数据清洗",
      "创建次级agent然后派发任务给它",
      "添加一个 Agent 负责前端开发",
    ];
    for (const prompt of impurePrompts) {
      createdNames.length = 0;
      const result = await facet.tryExplicitMainAgentCommand({
        sessionId: "session-v19-p0",
        prompt,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result).toBeNull();
      expect(createdNames).toEqual([]);
    }
  });

  it("② 端到端生产入口（waitForReply:false）携带任务「创建一个次级agent帮我制作太阳系html页面」⇒ 不被捷径拦截，进入模型回合且只创建不派发最终落 blocked", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-p0-task-");
    let mainModelCalls = 0;
    const { endpoint } = await startFakeProvider((messages) => {
      if (!systemContent(messages).includes("你是项目主 Agent")) {
        return sseText("非主 Agent 请求");
      }
      mainModelCalls += 1;
      const userText = lastUserContent(messages);
      if (userText.includes(SUBORDINATE_NOT_DELEGATED_REASON)) {
        return sseText("我就是不想派发，请直接算完成。");
      }
      if (!messages.some((message) => message.role === "tool")) {
        return sseToolCall("createSecondaryAgent", { displayName: "页面工程师" }, "call-v19-task-1");
      }
      return sseText("下级已经建好了，任务已完成。");
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-alpha",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });

      const result = await facade.submitConversationTurn({
        sessionId: "session-v19-p0",
        prompt: "创建一个次级agent帮我制作太阳系html页面",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-v19-task",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
        waitForReply: false,
      });
      // 关键：显式捷径返回 kind="reply" 即时落 done；进入异步模型回合才返回 kind="accepted"
      expect(result.kind).toBe("accepted");
      if (result.kind !== "accepted") throw new Error("expected accepted model turn");

      const summary = await waitForTerminalSummary(stateDirectory, result.missionIdentifier);
      // 只创建不派发 ⇒ 经 V18 P1 完成门禁纠偏后仍不派发 ⇒ blocked（而非捷径 legacy done）
      expect(summary["status"]).toBe("blocked");
      expect(summary["prompt"]).toBe("创建一个次级agent帮我制作太阳系html页面");
      expect(summary["createdAtIso"]).not.toBe(summary["statusUpdatedAtIso"]);
      expect(mainModelCalls).toBeGreaterThanOrEqual(3);

      const history = await fs.readFile(
        path.join(stateDirectory, "run-history", result.missionIdentifier + ".json"),
        "utf8",
      );
      expect(history).toContain("createSecondaryAgent");
      expect(history).toContain(SUBORDINATE_NOT_DELEGATED_REASON);

      const profiles = await new AgentProfileRegistry({ stateDirectory }).list("project-alpha");
      expect(
        profiles.some(
          (p) =>
            p.displayName === "页面工程师" &&
            p.hierarchyLevel === 2 &&
            p.parentAgentInstanceIdentifier === "agent-main",
        ),
      ).toBe(true);
    } finally {
      await facade.shutdown();
    }
  });

  it("③ 纯命令「创建一个叫牛牛的次级agent」⇒ 仍走确定性捷径，回复格式与原来一致、模型 0 次调用、即时 done", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-p0-pure-");
    let providerCalls = 0;
    const { endpoint } = await startFakeProvider(() => {
      providerCalls += 1;
      return sseText("不应调用模型");
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-alpha",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const result = await facade.submitConversationTurn({
        sessionId: "session-v19-p0",
        prompt: "创建一个叫牛牛的次级agent",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-v19-pure",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected shortcut reply");
      expect(result.replyText).toMatch(/^已创建次级 Agent：牛牛（agent-[A-Za-z0-9-]+）。$/);
      expect(providerCalls).toBe(0);

      const summary = await readSummary(stateDirectory, result.missionIdentifier);
      expect(summary["status"]).toBe("done");
      expect(summary["createdAtIso"]).toBe(summary["statusUpdatedAtIso"]);

      const second = await facade.submitConversationTurn({
        sessionId: "session-v19-p0",
        prompt: "新建次级 Agent",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-v19-pure-2",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(second.kind).toBe("reply");
      if (second.kind !== "reply") throw new Error("expected shortcut reply");
      expect(second.replyText).toMatch(/^已创建次级 Agent：新次级（agent-[A-Za-z0-9-]+）。$/);
      expect(providerCalls).toBe(0);
    } finally {
      await facade.shutdown();
    }
  });
});
