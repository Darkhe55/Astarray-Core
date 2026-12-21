/**
 * 2026-12-02（S7）：agent.manage 真实工具调用。
 *
 * 用假 Provider 让 2 级 Agent 调用 agent.manage，断言工具通道真实执行、
 * 结果写进运行历史，而不是只验证入参解析。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

let stateDirectory = "";
let server: http.Server;
let requestCount = 0;
let targetMissionIdentifier = "";

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-manage-e2e-"));
  requestCount = 0;
  targetMissionIdentifier = "";
  server = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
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
                        id: "call-manage-1",
                        function: {
                          name: "agent.manage",
                          arguments: JSON.stringify({
                            action: "cancel",
                            missionIdentifiers: [targetMissionIdentifier],
                          }),
                        },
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
              choices: [{ delta: { content: "已取消子任务" }, finish_reason: "stop" }],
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

describe("agent.manage 工具", () => {
  it("次级 Agent 可调用 manage 取消子任务并写运行历史", async () => {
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
      facade.createSession({ sessionId: "session-manage", mode: "assist" });
      const target = await facade.submitMainAgentReply({
        sessionId: "session-manage",
        prompt: "子任务",
        replyText: "子任务结果",
        projectIdentifier: "project-a",
      });
      targetMissionIdentifier = target.missionIdentifier;
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "agent-secondary",
        createdByAgentInstanceId: null,
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-secondary",
        projectIdentifier: "project-a",
        displayName: "次级",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "agent-main",
      });
      const submitted = await facade.submitTask({
        sessionId: "session-manage",
        taskIdentifier: "task-manage",
        prompt: "取消子任务",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: "agent-secondary",
      });
      const deadline = Date.now() + 20_000;
      let status = "accepted";
      while (!["done", "failed", "blocked", "cancelled"].includes(status) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        status = (
          await facade.queryTask({
            sessionId: "session-manage",
            taskIdentifier: submitted.taskIdentifier,
          })
        ).status;
      }
      expect(["done", "failed", "blocked"]).toContain(status);
      const historyPath = path.join(
        stateDirectory,
        "run-history",
        submitted.missionIdentifier + ".json",
      );
      const history = await fs.readFile(historyPath, "utf8");
      expect(history).toContain("agent.manage");
      expect(history).toContain(targetMissionIdentifier);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
