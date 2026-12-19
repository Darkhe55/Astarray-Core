/**
 * 2026-12-19（用户实测：云之把任务委派给自己）：自我委派兜底。
 *
 * listProjectAgents 已排除调用者自身（main-agent-tool-call.test.ts 覆盖），
 * 但模型仍可能编造/复用旧会话里的自身标识 ⇒ 派发层必须拒收：
 * 不投递、不静默改为直接执行，并在汇总里如实告知。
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

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-self-delegation-"));
  server = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({
            choices: [
              {
                delta: {
                  content: JSON.stringify({
                    decision: "delegate",
                    groups: [
                      {
                        title: "自我委派组",
                        description: "创建测试文件",
                        targetSecondary: "agent-self",
                      },
                    ],
                  }),
                },
                finish_reason: "stop",
              },
            ],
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

describe("自我委派兜底（2026-12-19）", () => {
  it("targetSecondary 指向委派者自身 ⇒ 不投递任何子任务，汇总如实告知", async () => {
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
      const { AgentProfileRegistry } = await import(
        "../../../packages/core/src/orchestration/agent-profile-registry.js"
      );
      const { AgentCreationRegistry } = await import(
        "../../../packages/core/src/orchestration/agent-parent-binding-store.js"
      );
      await new AgentProfileRegistry({ stateDirectory }).register({
        agentInstanceIdentifier: "agent-self",
        projectIdentifier: null,
        displayName: "自己",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
        modelIdentifier: "fake-model",
      });
      /** 目标校验读创建登记（与生产一致：名册 = 档案 + 创建登记）。 */
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "agent-self",
        createdByAgentInstanceId: null,
      });
      facade.createSession({ sessionId: "session-self-delegation", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-self-delegation",
        prompt: "帮我创建一个测试文件",
        targetAgentInstanceIdentifier: "agent-self",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("delegated");
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      /** 自我委派被拒 ⇒ 不投递、不静默改为直接执行。 */
      expect(turn.childMissionIdentifiers).toHaveLength(0);
      /** 汇总必须如实告知（不假装已安排）。 */
      const historyDocument = JSON.parse(
        await fs.readFile(
          path.join(stateDirectory, "run-history", turn.missionIdentifier + ".json"),
          "utf8",
        ),
      ) as { segments?: Array<{ events?: Array<{ payloadJson?: string }> }> };
      const allPayloads = (historyDocument.segments ?? [])
        .flatMap((segment) => segment.events ?? [])
        .map((event) => event.payloadJson ?? "")
        .join("\n");
      expect(allPayloads).toContain("不能把任务委派给自己");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
