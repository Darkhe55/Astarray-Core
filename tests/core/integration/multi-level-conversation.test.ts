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
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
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
        { text: "次级已收到整理文档" },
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
        {
          decision: "delegate",
          groups: [
            {
              title: "无授权组",
              description: "只读检查",
              targetSecondary: "agent-secondary",
            },
          ],
        },
        { text: "次级已收到只读检查" },
        { text: "子任务完成" },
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
      ) as { conversationIdentifier?: string; origin?: { kind: string; agentInstanceId?: string } };
      expect(childSummary.conversationIdentifier).toBe("conv-delegate");
      /**
       * COMM-ENVELOPE P0（2026-12-17）：核心委派的子任务必须如实标注
       * agent-delegation 来源 —— 否则呈现层会把上级扩充后的指令渲染成
       * 「用户本人发送」（真实用户实测错位）。
       */
      expect(childSummary.origin?.kind).toBe("agent-delegation");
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

  it("主 Agent 指定次级时直接投一个 L2 本人 mission（不走无工具纯文本规划）", async () => {
    await registerSecondaryProfile();
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-plan", mode: "assist" });
      responseIndex = 3;
      requestBodies.length = 0;
      const turn = await facade.submitConversationTurn({
        sessionId: "session-plan",
        prompt: "请让次级整理文档",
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
      ) as { conversationIdentifier?: string; targetAgentInstanceIdentifier?: string; responsibleSecondaryAgentInstanceId?: string };
      expect(childSummary.conversationIdentifier).toBe("conv-plan");
      expect(childSummary.targetAgentInstanceIdentifier).toBe("agent-secondary");
      expect(childSummary.responsibleSecondaryAgentInstanceId).toBe("agent-secondary");
      expect(requestBodies.some((body) => body.includes("把上级任务细化成可执行子任务"))).toBe(false);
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

  /**
   * 2026-12-14（P1）：次级规划给出的 allowedToolNames 必须直达三级 Worker 工具面；
   * 修复前该字段在 submitTask 处被丢弃，三级静默拿到全部工具。
   */
  /** 只统计**包含指定任务描述**的请求（三级 Worker 回合），排除主决策/次级规划回合。 */
  function collectRequestedToolNames(taskDescription: string): ReadonlyArray<string> {
    const names = new Set<string>();
    for (const body of requestBodies) {
      if (!body.includes(taskDescription)) continue;
      try {
        const parsed = JSON.parse(body) as {
          tools?: ReadonlyArray<{ function?: { name?: unknown } }>;
        };
        for (const tool of parsed.tools ?? []) {
          if (typeof tool.function?.name === "string") names.add(tool.function.name);
        }
      } catch {
        /* 非 JSON 请求体忽略 */
      }
    }
    return [...names];
  }

  /** 子 mission 异步启动：轮询直到三级 Worker 的请求出现（其请求必含任务描述）。 */
  async function waitForTertiaryRequest(
    taskDescription: string,
  ): Promise<ReadonlyArray<string>> {
    const deadline = Date.now() + 10_000;
    let toolNames = collectRequestedToolNames(taskDescription);
    while (toolNames.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      toolNames = collectRequestedToolNames(taskDescription);
    }
    return toolNames;
  }

  async function registerSecondaryProfile(): Promise<void> {
    const profileRegistry = new AgentProfileRegistry({ stateDirectory });
    await profileRegistry.register({
      agentInstanceIdentifier: "agent-main",
      projectIdentifier: null,
      displayName: "主 Agent",
      hierarchyLevel: 1,
      parentAgentInstanceIdentifier: null,
      modelIdentifier: null,
    });
    await profileRegistry.register({
      agentInstanceIdentifier: "agent-secondary",
      projectIdentifier: null,
      displayName: "次级",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: "agent-main",
      modelIdentifier: null,
    });
    await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
      agentInstanceId: "agent-secondary",
      createdByAgentInstanceId: "agent-main",
    });
  }

  async function waitForL2WorkerToolNames(marker: string): Promise<ReadonlyArray<string>> {
    const deadline = Date.now() + 10_000;
    const collect = (): ReadonlyArray<string> => {
      const names = new Set<string>();
      for (const body of requestBodies) {
        if (!body.includes(marker) || !body.includes("你是次级 Agent")) continue;
        try {
          const parsed = JSON.parse(body) as {
            tools?: ReadonlyArray<{ function?: { name?: unknown } }>;
          };
          for (const tool of parsed.tools ?? []) {
            if (typeof tool.function?.name === "string") names.add(tool.function.name);
          }
        } catch {
          // 忽略非 JSON 请求
        }
      }
      return [...names];
    };
    let names = collect();
    while (names.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      names = collect();
    }
    return names;
  }

  it("投给 L2 的任务组由 L2 以只读工具面加委托三件套运行（不出现写工具）", async () => {
    await registerSecondaryProfile();
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-scope", mode: "assist" });
      responseIndex = 3;
      requestBodies.length = 0;
      const turn = await facade.submitConversationTurn({
        sessionId: "session-scope",
        prompt: "请让次级整理文档",
        conversationIdentifier: "conv-scope",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("delegated");
      const toolNames = await waitForL2WorkerToolNames("整理文档");
      expect(toolNames.length).toBeGreaterThan(0);
      expect(toolNames).toContain("agent_delegate");
      expect(toolNames).toContain("agent_spawn");
      expect(toolNames).not.toContain("writeFileTemporary");
      expect(toolNames).not.toContain("createProjectFile");
      expect(toolNames).not.toContain("processExecution");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("带 targetSecondary 的组摘要登记真实 L2 目标与责任次级，L2 工具面无写工具", async () => {
    await registerSecondaryProfile();
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-scope-default", mode: "assist" });
      responseIndex = 9;
      requestBodies.length = 0;
      const turn = await facade.submitConversationTurn({
        sessionId: "session-scope-default",
        prompt: "请让次级做只读检查",
        conversationIdentifier: "conv-scope-default",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("delegated");
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      const childSummary = JSON.parse(
        await fs.readFile(
          path.join(stateDirectory, "missions", turn.childMissionIdentifiers[0]!, "summary.json"),
          "utf8",
        ),
      ) as { targetAgentInstanceIdentifier?: string; responsibleSecondaryAgentInstanceId?: string };
      expect(childSummary.targetAgentInstanceIdentifier).toBe("agent-secondary");
      expect(childSummary.responsibleSecondaryAgentInstanceId).toBe("agent-secondary");
      const toolNames = await waitForL2WorkerToolNames("只读检查");
      expect(toolNames).toContain("agent_spawn");
      expect(toolNames).not.toContain("writeFileTemporary");
      expect(toolNames).not.toContain("createProjectFile");
      expect(toolNames).not.toContain("processExecution");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  /**
   * 2026-12-15（P2）：三级可在任务量/难度超出单链时创建四级并行加速。
   * 三级保留上级授予的工具面并额外获得 delegate/spawn/manage；四级不再下发。
   */
  it("三级 Worker 获得委托三件套且保留授予工具，四级不再下发", async () => {
    const registry = new AgentProfileRegistry({ stateDirectory });
    await registry.register({
      agentInstanceIdentifier: "agent-main",
      projectIdentifier: null,
      displayName: "主 Agent",
      hierarchyLevel: 1,
      parentAgentInstanceIdentifier: null,
      modelIdentifier: null,
    });
    await registry.register({
      agentInstanceIdentifier: "agent-secondary",
      projectIdentifier: null,
      displayName: "次级",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: "agent-main",
      modelIdentifier: null,
    });
    await registry.register({
      agentInstanceIdentifier: "agent-l3",
      projectIdentifier: null,
      displayName: "三级甲",
      hierarchyLevel: 3,
      parentAgentInstanceIdentifier: "agent-secondary",
      modelIdentifier: null,
    });
    await registry.register({
      agentInstanceIdentifier: "agent-l4",
      projectIdentifier: null,
      displayName: "四级甲",
      hierarchyLevel: 4,
      parentAgentInstanceIdentifier: "agent-l3",
      modelIdentifier: null,
    });
    /** 投递校验走创建登记处：两个主体都登记为已创建。 */
    const creationRegistry = new AgentCreationRegistry({ stateDirectory });
    await creationRegistry.registerCreatedAgent({
      agentInstanceId: "agent-l3",
      createdByAgentInstanceId: "agent-secondary",
    });
    await creationRegistry.registerCreatedAgent({
      agentInstanceId: "agent-l4",
      createdByAgentInstanceId: "agent-l3",
    });
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-l3", mode: "assist" });
      requestBodies.length = 0;
      await facade.submitTask({
        sessionId: "session-l3",
        taskIdentifier: "task-l3",
        prompt: "三级任务正文标记",
        targetAgentInstanceIdentifier: "agent-l3",
        allowedToolNames: ["readFile"],
      });
      const l3ToolNames = await waitForTertiaryRequest("三级任务正文标记");
      expect(l3ToolNames).toContain("readFile");
      expect(l3ToolNames).toContain("agent_delegate");
      expect(l3ToolNames).toContain("agent_spawn");
      expect(l3ToolNames).toContain("agent_manage");
      // 防回归：发给 Provider 的全部工具名必须符合 function name 字符集（OpenAI 拒绝点号）。
      expect(l3ToolNames.length).toBeGreaterThan(0);
      for (const toolName of l3ToolNames) {
        expect(toolName).toMatch(/^[A-Za-z0-9_-]+$/u);
      }

      await facade.submitTask({
        sessionId: "session-l3",
        taskIdentifier: "task-l4",
        prompt: "四级任务正文标记",
        targetAgentInstanceIdentifier: "agent-l4",
        allowedToolNames: ["readFile"],
      });
      const l4ToolNames = await waitForTertiaryRequest("四级任务正文标记");
      expect(l4ToolNames).toContain("readFile");
      expect(l4ToolNames).not.toContain("agent_delegate");
      expect(l4ToolNames).not.toContain("agent_spawn");
      expect(l4ToolNames).not.toContain("agent_manage");
      for (const toolName of l4ToolNames) {
        expect(toolName).toMatch(/^[A-Za-z0-9_-]+$/u);
      }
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