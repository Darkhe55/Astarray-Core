/**
 * 2026-12-02（S7）：分层会话端到端。
 *
 * 主 Agent 决策回合 → reply 落成已完成 mission；delegate 由核心提交子任务，
 * 不依赖 UI 解析或拼装。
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
let responseIndex = 0;
const requestBodies: string[] = [];

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-multi-level-"));
  responseIndex = 0;
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      requestBodies.push(body);
      const payloads = [
        {
          decision: "delegate",
          groups: [{ title: "整理文档", description: "整理 README" }],
        },
        { text: "子任务完成" },
        { text: "直接回答" },
        {
          decision: "delegate",
          groups: [
            {
              title: "次级规划组",
              description: "整理文档",
              targetSecondary: "agent-secondary",
            },
          ],
        },
        {
          tasks: [
            {
              description: "读取 README",
              allowedToolNames: ["read_file"],
            },
          ],
        },
        { text: "子任务完成" },
        {
          decision: "delegate",
          groups: [
            { title: "组 A", description: "任务 A" },
            { title: "组 B", description: "任务 B" },
          ],
        },
        { text: "完成 A" },
        { text: "完成 B" },
      ];
      const payload = payloads[Math.min(responseIndex, payloads.length - 1)] ?? payloads[0]!;
      responseIndex += 1;
      const text = "text" in payload ? payload.text : JSON.stringify(payload);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({
            choices: [{ delta: { content: text }, finish_reason: "stop" }],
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

async function createFacade(): Promise<AstarrayApplicationFacade> {
  const address = server.address() as { port: number };
  const endpoint = "http://127.0.0.1:" + address.port + "/v1";
  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async () => true,
      readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
    },
  });
  registry.register(createOpenAiCompatibleProviderRegistration());
  return await AstarrayApplicationFacade.create({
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
}

describe("多级会话端到端", () => {
  it("主 Agent delegate 由核心提交子任务并生成汇总 mission", async () => {
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-multi", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-multi",
        prompt: "帮我整理文档",
        conversationIdentifier: "conv-delegate",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("delegated");
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      expect(turn.missionIdentifier).toContain("mission-main-");
      expect(turn.childMissionIdentifiers.length).toBe(1);
      const childSummary = JSON.parse(
        await fs.readFile(
          path.join(stateDirectory, "missions", turn.childMissionIdentifiers[0]!, "summary.json"),
          "utf8",
        ),
      ) as { conversationIdentifier?: string };
      expect(childSummary.conversationIdentifier).toBe("conv-delegate");
      const summary = JSON.parse(
        await fs.readFile(
          path.join(stateDirectory, "missions", turn.missionIdentifier, "summary.json"),
          "utf8",
        ),
      ) as { status?: string; prompt?: string };
      expect(summary.status).toBe("done");
      expect(summary.prompt).toBe("帮我整理文档");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("主 Agent 纯回答不创建子任务", async () => {
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-reply", mode: "assist" });
      /** 本用例只验证 reply：跳过前两条 delegate/子任务响应。 */
      responseIndex = 2;
      const turn = await facade.submitConversationTurn({
        sessionId: "session-reply",
        prompt: "你能做什么",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("reply");
      if (turn.kind !== "reply") throw new Error("expected reply");
      expect(turn.replyText).toContain("直接回答");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("主 Agent 指定次级时先跑次级规划，再提交三级任务", async () => {
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-plan", mode: "assist" });
      responseIndex = 3;
      const turn = await facade.submitConversationTurn({
        sessionId: "session-plan",
        prompt: "整理文档",
        conversationIdentifier: "conv-plan",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("delegated");
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      expect(turn.childMissionIdentifiers.length).toBe(1);
      const childSummary = JSON.parse(
        await fs.readFile(
          path.join(stateDirectory, "missions", turn.childMissionIdentifiers[0]!, "summary.json"),
          "utf8",
        ),
      ) as { conversationIdentifier?: string };
      expect(childSummary.conversationIdentifier).toBe("conv-plan");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("多个任务组可并行投递", async () => {
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-parallel", mode: "assist" });
      responseIndex = 6;
      const turn = await facade.submitConversationTurn({
        sessionId: "session-parallel",
        prompt: "并行处理两个文件",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("delegated");
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      expect(turn.childMissionIdentifiers.length).toBe(2);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("主 Agent 决策能读取真实会话历史，不编造", async () => {
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-history", mode: "assist" });
      await facade.submitMainAgentReply({
        sessionId: "session-history",
        prompt: "上一轮问题",
        replyText: "上一轮真实回答",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-history",
      });
      requestBodies.length = 0;
      responseIndex = 2;
      await facade.submitConversationTurn({
        sessionId: "session-history",
        prompt: "请继续说明",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-history",
        targetAgentHierarchyLevel: 1,
      });
      expect(requestBodies.some((body) => body.includes("上一轮真实回答"))).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("历史类问题注入真实记录，由模型按用户意图回答", async () => {
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-history-answer", mode: "assist" });
      await facade.submitMainAgentReply({
        sessionId: "session-history-answer",
        prompt: "上一轮问题",
        replyText: "上一轮真实回答",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-history-answer",
      });
      requestBodies.length = 0;
      responseIndex = 2;
      const turn = await facade.submitConversationTurn({
        sessionId: "session-history-answer",
        prompt: "上一个任务是什么",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-history-answer",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("reply");
      if (turn.kind !== "reply") throw new Error("expected reply");
      expect(requestBodies.some((body) => body.includes("上一轮真实回答"))).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});