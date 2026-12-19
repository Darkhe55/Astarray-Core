/**
 * 2026-12-19（用户实测：新项目的新 Agent 注入旧项目历史）：
 * GUI 切到没有任务的新项目时残留旧会话标识，发送时把旧
 * conversationIdentifier 带给新项目；核心 `loadConversationContext`
 * 只按会话过滤 ⇒ 旧项目 mission 历史被注入新 Agent 的提示词。
 * 修复：会话过滤之外再加项目过滤（summary 显式属于别的项目 ⇒ 排除）。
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
const requestBodies: string[] = [];

/** 造一个带会话归属的 mission（summary + run-history 模型回复）。 */
async function seedMission(input: {
  readonly missionIdentifier: string;
  readonly conversationIdentifier: string;
  readonly projectIdentifier: string;
  readonly prompt: string;
  readonly reply: string;
  readonly createdAtIso: string;
}): Promise<void> {
  const missionDirectory = path.join(stateDirectory, "missions", input.missionIdentifier);
  await fs.mkdir(missionDirectory, { recursive: true });
  await fs.writeFile(
    path.join(missionDirectory, "summary.json"),
    JSON.stringify({
      schemaVersion: 1,
      missionId: input.missionIdentifier,
      mode: "assist",
      prompt: input.prompt,
      createdAtIso: input.createdAtIso,
      status: "done",
      projectIdentifier: input.projectIdentifier,
      conversationIdentifier: input.conversationIdentifier,
    }),
  );
  await fs.mkdir(path.join(stateDirectory, "run-history"), { recursive: true });
  await fs.writeFile(
    path.join(stateDirectory, "run-history", input.missionIdentifier + ".json"),
    JSON.stringify({
      segments: [
        {
          events: [
            {
              kind: "model-note",
              payloadJson: JSON.stringify({ text: input.reply }),
            },
          ],
        },
      ],
    }),
  );
}

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-conv-isolation-"));
  requestBodies.length = 0;
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      requestBodies.push(body);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({
            choices: [{ delta: { content: "直接回答。" }, finish_reason: "stop" }],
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

describe("会话上下文项目隔离", () => {
  it("同会话标识跨项目误传时，只注入本项目的 mission 历史", async () => {
    await seedMission({
      missionIdentifier: "mission-main-old",
      conversationIdentifier: "conversation-shared",
      projectIdentifier: "project-old",
      prompt: "旧项目任务提示词 OLD_PROMPT_MARKER",
      reply: "旧项目回复 OLD_REPLY_MARKER",
      createdAtIso: "2026-12-18T00:00:00.000Z",
    });
    await seedMission({
      missionIdentifier: "mission-main-new",
      conversationIdentifier: "conversation-shared",
      projectIdentifier: "project-new",
      prompt: "新项目任务提示词 NEW_PROMPT_MARKER",
      reply: "新项目回复 NEW_REPLY_MARKER",
      createdAtIso: "2026-12-19T00:00:00.000Z",
    });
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
      facade.createSession({ sessionId: "session-isolation", mode: "assist" });
      const result = await facade.submitConversationTurn({
        sessionId: "session-isolation",
        prompt: "继续",
        projectIdentifier: "project-new",
        conversationIdentifier: "conversation-shared",
        targetAgentInstanceIdentifier: "agent-new-l1",
        targetAgentHierarchyLevel: 1,
      });
      expect(result.kind === "reply" || result.kind === "delegated").toBe(true);
      expect(requestBodies.length).toBeGreaterThanOrEqual(1);
      const firstRequest = JSON.parse(requestBodies[0] ?? "{}") as {
        messages?: Array<{ role?: string; content?: string }>;
      };
      const userText = (firstRequest.messages ?? [])
        .filter((message) => message.role === "user")
        .map((message) => message.content ?? "")
        .join("\n");
      expect(userText).toContain("NEW_PROMPT_MARKER");
      expect(userText).toContain("NEW_REPLY_MARKER");
      expect(userText).not.toContain("OLD_PROMPT_MARKER");
      expect(userText).not.toContain("OLD_REPLY_MARKER");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
