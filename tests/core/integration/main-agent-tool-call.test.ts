/**
 * 2026-12-03（S1）：主 Agent 工具调用的最小闭环。
 * 假 Provider 先返回 listProjectAgents tool_call，再返回文本。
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

let stateDirectory = "";
let server: http.Server;
let requestCount = 0;
const requestBodies: string[] = [];

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-main-tool-call-"));
  requestCount = 0;
  requestBodies.length = 0;
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      requestBodies.push(body);
      requestCount += 1;
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (requestCount === 1) {
        response.write(
          "data: " +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-list-1",
                        function: { name: "listProjectAgents", arguments: "{}" },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }) +
            "\n\ndata: [DONE]\n\n",
        );
      } else {
        response.write(
          "data: " +
            JSON.stringify({
              choices: [{ delta: { content: "工具完成" }, finish_reason: "stop" }],
            }) +
            "\n\ndata: [DONE]\n\n",
        );
      }
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** 2027-01-02：显式模型绑定规范——为指定 Agent 写入 agent 级绑定。 */
async function bindAgentModel(facade: AstarrayApplicationFacade, agentInstanceId: string): Promise<void> {
  await facade.setAgentModelBinding({
    scope: "agent",
    scopeIdentifier: agentInstanceId,
    providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
    modelIdentifier: "fake-model",
    expectedRevision: (await facade.queryAgentModelBindings()).revision,
  });
}

describe("主 Agent 工具调用", () => {
  it("listProjectAgents tool_call 被执行并继续模型回合", async () => {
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
      const mainAgentInstanceId = facade.getRuntimeDiagnostics().mainAgentInstanceId;
      await bindAgentModel(facade, mainAgentInstanceId);
      facade.createSession({ sessionId: "session-main-tool", mode: "assist" });
      const result = await facade.runMainAgentDecision({
        sessionId: "session-main-tool",
        prompt: "列出 Agent",
        agentInstanceId: mainAgentInstanceId,
      });
      expect(requestCount).toBeGreaterThanOrEqual(2);
      expect(result.answerText).toContain("工具完成");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  /**
   * 2026-12-19（用户实测：云之把自己当次级并自我委派）：
   * listProjectAgents 结果必须排除调用者自身——否则项目里只有 1 个 L1
   * 主 Agent 时，唯一候选项就是它自己，模型会自称「次级」并自我委派。
   */
  it("listProjectAgents 结果排除调用者自身，保留其他 Agent", async () => {
    const address = server.address() as { port: number };
    const endpoint = "http://127.0.0.1:" + address.port + "/v1";
    const { AgentProfileRegistry } = await import(
      "../../../packages/core/src/orchestration/agent-profile-registry.js"
    );
    const profiles = new AgentProfileRegistry({ stateDirectory });
    await profiles.register({
      agentInstanceIdentifier: "agent-self-l1",
      projectIdentifier: null,
      displayName: "自己",
      hierarchyLevel: 1,
      parentAgentInstanceIdentifier: null,
      modelIdentifier: "fake-model",
    });
    await profiles.register({
      agentInstanceIdentifier: "agent-peer-l2",
      projectIdentifier: null,
      displayName: "次级甲",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: "agent-self-l1",
      modelIdentifier: "fake-model",
    });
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
      await bindAgentModel(facade, "agent-self-l1");
      facade.createSession({ sessionId: "session-self-filter", mode: "assist" });
      await facade.runMainAgentDecision({
        sessionId: "session-self-filter",
        prompt: "列出 Agent",
        agentInstanceId: "agent-self-l1",
      });
      expect(requestCount).toBeGreaterThanOrEqual(2);
      /** 第二次请求携带工具结果：必须含其他 Agent、不含调用者自身。 */
      const followUp = JSON.parse(requestBodies[1] ?? "{}") as {
        messages?: Array<{ role?: string; content?: string }>;
      };
      const toolContent = (followUp.messages ?? [])
        .filter((message) => message.role === "tool")
        .map((message) => message.content ?? "")
        .join("\n");
      /** 2027-01-02：结果条目包含 parentAgentInstanceIdentifier（下属的上级正是调用者），按 Agent 标识断言排除自身。 */
      const listedAgents = JSON.parse(toolContent) as Array<{
        agentInstanceIdentifier?: string;
        parentAgentInstanceIdentifier?: string | null;
      }>;
      const listedIdentifiers = listedAgents.map((agent) => agent.agentInstanceIdentifier);
      expect(listedIdentifiers).toContain("agent-peer-l2");
      expect(listedIdentifiers).not.toContain("agent-self-l1");
      expect(listedAgents.find((agent) => agent.agentInstanceIdentifier === "agent-peer-l2")?.parentAgentInstanceIdentifier).toBe("agent-self-l1");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
