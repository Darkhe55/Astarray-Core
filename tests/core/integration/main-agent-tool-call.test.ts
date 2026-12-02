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

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-main-tool-call-"));
  requestCount = 0;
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
      facade.createSession({ sessionId: "session-main-tool", mode: "assist" });
      const result = await facade.runMainAgentDecision({
        sessionId: "session-main-tool",
        prompt: "列出 Agent",
      });
      expect(requestCount).toBeGreaterThanOrEqual(2);
      expect(result.answerText).toContain("工具完成");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
