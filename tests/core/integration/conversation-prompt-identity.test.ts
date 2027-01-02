/**
 * 2026-12-02：对话模式不得注入“三级执行 Agent（Worker）”身份。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";

let stateDirectory = "";
let server: http.Server;
const requests: string[] = [];

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-conversation-prompt-"));
  requests.length = 0;
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      requests.push(body);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({
            choices: [{ delta: { content: "我能帮你整理项目。" }, finish_reason: "stop" }],
          }) +
          "\n\ndata: [DONE]\n\n",
      );
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("对话模式提示词身份", () => {
  it("系统提示使用项目 Agent 身份，不包含“三级执行 Agent（Worker）”", async () => {
    const address = server.address() as { port: number };
    const endpoint = "http://127.0.0.1:" + address.port + "/v1";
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
      isConversationMode: true,
      useFeedbackProcess: false,
      providerRuntimeRegistry: registry,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 5_000,
      },
    });
    try {
      /** 2027-01-02：显式模型绑定规范——保留无档案身份的提示语义，仅登记创建关系并写入 agent 级绑定。 */
      const targetCreationRegistry = new AgentCreationRegistry({ stateDirectory });
      await targetCreationRegistry.registerCreatedAgent({
        agentInstanceId: "agent-conversation-default",
        createdByAgentInstanceId: null,
      });
      await facade.setAgentModelBinding({
        scope: "agent",
        scopeIdentifier: "agent-conversation-default",
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        expectedRevision: (await facade.queryAgentModelBindings()).revision,
      });
      facade.createSession({ sessionId: "session-conversation", mode: "assist" });
      await facade.submitTask({
        sessionId: "session-conversation",
        taskIdentifier: "task-conversation",
        prompt: "你能干什么",
        targetAgentInstanceIdentifier: "agent-conversation-default",
      });
      const deadline = Date.now() + 20_000;
      let status = "accepted";
      while (!["done", "failed", "blocked", "cancelled"].includes(status) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        status = (
          await facade.queryTask({
            sessionId: "session-conversation",
            taskIdentifier: "task-conversation",
          })
        ).status;
      }
      expect(status).toBe("done");
      const payload = JSON.parse(requests[0] ?? "{}") as {
        messages?: Array<{ role?: string; content?: string }>;
      };
      const systemText = (payload.messages ?? [])
        .filter((message) => message.role === "system")
        .map((message) => message.content ?? "")
        .join("\n");
      /** 2027-01-02：显式模型绑定规范下，目标 Agent 身份来自创建登记（保留“对话模式使用主 Agent 身份”的原意）。 */
      expect(systemText).toContain("agent-conversation-default");
      expect(systemText).toContain("（主 Agent，层级 L1）");
      expect(systemText).toContain("正在与用户对话");
      expect(systemText).not.toContain("三级执行 Agent（Worker）");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("按真实 Agent 身份注入显示名、层级与上级", async () => {
    const address = server.address() as { port: number };
    const endpoint = "http://127.0.0.1:" + address.port + "/v1";
    const registry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
      },
    });
    registry.register(createOpenAiCompatibleProviderRegistration());
    const creationRegistry = new AgentCreationRegistry({ stateDirectory });
    await creationRegistry.registerCreatedAgent({
      agentInstanceId: "agent-longmao",
      createdByAgentInstanceId: null,
    });
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      isConversationMode: true,
      useFeedbackProcess: false,
      providerRuntimeRegistry: registry,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 5_000,
      },
    });
    try {
      await facade.setAgentModelBinding({
        scope: "agent",
        scopeIdentifier: "agent-longmao",
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        expectedRevision: (await facade.queryAgentModelBindings()).revision,
      });
      facade.createSession({ sessionId: "session-identity", mode: "assist" });
      await facade.submitTask({
        sessionId: "session-identity",
        taskIdentifier: "task-identity",
        prompt: "你能干什么",
        targetAgentInstanceIdentifier: "agent-longmao",
        targetAgentDisplayName: "龙猫",
        targetAgentHierarchyLevel: 1,
        targetAgentParentIdentifier: null,
      });
      const deadline = Date.now() + 20_000;
      let status = "accepted";
      while (!["done", "failed", "blocked", "cancelled"].includes(status) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        status = (
          await facade.queryTask({
            sessionId: "session-identity",
            taskIdentifier: "task-identity",
          })
        ).status;
      }
      expect(status).toBe("done");
      const payload = JSON.parse(requests[0] ?? "{}") as {
        messages?: Array<{ role?: string; content?: string }>;
      };
      const systemText = (payload.messages ?? [])
        .filter((message) => message.role === "system")
        .map((message) => message.content ?? "")
        .join("\n");
      expect(systemText).toContain("龙猫");
      expect(systemText).toContain("主 Agent");
      expect(systemText).toContain("层级 L1");
      expect(systemText).not.toContain("三级执行 Agent（Worker）");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("主 Agent 决策回合只注入只读决策提示，不创建任务", async () => {
    const address = server.address() as { port: number };
    const endpoint = "http://127.0.0.1:" + address.port + "/v1";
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
      isConversationMode: true,
      useFeedbackProcess: false,
      providerRuntimeRegistry: registry,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 5_000,
      },
    });
    try {
      const decisionAgentId = facade.getRuntimeDiagnostics().mainAgentInstanceId;
      await facade.setAgentModelBinding({
        scope: "agent",
        scopeIdentifier: decisionAgentId,
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        expectedRevision: (await facade.queryAgentModelBindings()).revision,
      });
      facade.createSession({ sessionId: "session-decision", mode: "assist" });
      const result = await facade.runMainAgentDecision({
        sessionId: "session-decision",
        prompt: "你能做什么",
        agentInstanceId: decisionAgentId,
      });
      expect(result.answerText).toContain("我能帮你整理项目");
      const payload = JSON.parse(requests[0] ?? "{}") as {
        messages?: Array<{ role?: string; content?: string }>;
      };
      const systemText = (payload.messages ?? [])
        .filter((message) => message.role === "system")
        .map((message) => message.content ?? "")
        .join("\n");
      expect(systemText).toContain("只输出一行 JSON");
      expect(systemText).toContain("不要自己执行");
      /**
       * 2026-12-15（委派链路修复）：targetSecondary 曾允许留空 ⇒ 委派绕过层级
       * 落到普通任务管道（用户实测：不投递已有次级也不创建新次级）。
       * 现在必须是「先查/先建、禁止留空」的硬约束。
       */
      expect(systemText).toContain("委派前必须先调用 listProjectAgents");
      expect(systemText).toContain("targetSecondary 禁止留空");
      /**
       * 2026-12-19（用户实测：云之自称次级并自我委派）：提示词必须讲清
       * L1 同级主 Agent 不是委派对象、禁止自我委派。
       */
      expect(systemText).toContain("只能指向 L2 次级 Agent");
      expect(systemText).toContain("禁止自我委派");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
