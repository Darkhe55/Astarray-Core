/**
 * V9 GUI 验收三个阻塞修复的端到端测试（假 OpenAI Provider 走本地 loopback HTTP，不连外网）：
 *
 * - B1：收件箱消息写入后必须唤醒收件人（覆盖 SDK `sendAgentMessage` 与主 Agent LLM
 *   `sendAgentMessage` 工具端口两条入口），以收件 agent 为 target 建 origin=agent-delegation
 *   的处理 mission，回写收件箱 missionIdentifier 关联；同一消息不重复建 mission。
 * - B2：用户直发给持久 L2/L3 时，mission 责任次级=真实目标 id（不是虚拟 `secondary:mission-*`），
 *   Worker 带目标 L2 身份档案与工具面执行。
 * - B3：模型调完工具无最终文本时回复占位说明，不把工具 JSON 结果拼接当回复；有模型文本时用模型原文。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { CollaborationInboxStore } from "../../../packages/core/src/orchestration/collaboration-inbox-store.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

let stateDirectory = "";
let server: http.Server;
let requestBodies: string[] = [];
let respond: (body: string, response: http.ServerResponse, requestIndex: number) => void;

function writeSse(response: http.ServerResponse, delta: Record<string, unknown>, finishReason: string): void {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(
    "data: " +
      JSON.stringify({ choices: [{ delta, finish_reason: finishReason }] }) +
      "\n\ndata: [DONE]\n\n",
  );
  response.end();
}

function writeToolCall(response: http.ServerResponse, name: string, args: unknown, callId: string): void {
  writeSse(
    response,
    {
      tool_calls: [
        { index: 0, id: callId, function: { name, arguments: JSON.stringify(args) } },
      ],
    },
    "tool_calls",
  );
}

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v9-fixes-"));
  requestBodies = [];
  respond = (_body, response) => writeSse(response, { content: "默认回复" }, "stop");
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      requestBodies.push(body);
      respond(body, response, requestBodies.length - 1);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
});

afterEach(async () => {
  const closing = server;
  await new Promise<void>((resolve) => closing.close(() => resolve()));
  closing.closeAllConnections?.();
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

async function readSummary(missionIdentifier: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await fs.readFile(
      path.join(stateDirectory, "missions", missionIdentifier, "summary.json"),
      "utf8",
    ),
  ) as Record<string, unknown>;
}

async function waitForCondition(check: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function readModelNotes(missionIdentifier: string): Promise<string[]> {
  const historyPath = path.join(stateDirectory, "run-history", missionIdentifier + ".json");
  const history = JSON.parse(await fs.readFile(historyPath, "utf8")) as {
    segments: Array<{ events: Array<{ kind: string; payloadJson: string }> }>;
  };
  return history.segments
    .flatMap((segment) => segment.events)
    .filter((event) => event.kind === "model-note")
    .map((event) => (JSON.parse(event.payloadJson) as { text?: string }).text ?? "");
}

async function setupMainAndSecondary(facade: AstarrayApplicationFacade): Promise<string> {
  facade.createSession({ sessionId: "session-v9", mode: "assist" });
  await facade.registerAgentProfile({
    agentInstanceIdentifier: "agent-main",
    projectIdentifier: "project-a",
    displayName: "主 Agent",
    hierarchyLevel: 1,
    parentAgentInstanceIdentifier: null,
  });
  const created = await facade.createSecondaryAgentDirect({
    sessionId: "session-v9",
    projectIdentifier: "project-a",
    parentAgentInstanceIdentifier: "agent-main",
    displayName: "报告交付组",
  });
  return created.agentInstanceIdentifier;
}

describe("B1：收件箱消息唤醒收件 agent", () => {
  it("① 主 Agent LLM 调用 sendAgentMessage 工具 → 收件 L2 收到处理 mission 并被真实唤起执行", async () => {
    let targetL2IdForTool = "";
    respond = (body, response, requestIndex) => {
      // 收件 Worker 请求以 system 里的次级身份标识区分（主 Agent 第 2 次请求也会回显工具参数里的 marker）。
      if (!body.includes('"name":"listProjectAgents"') && body.includes("INBOX_TASK_MARKER_详细任务内容")) {
        writeSse(response, { content: "已处理任务包" }, "stop");
        return;
      }
      if (requestIndex === 0) {
        writeToolCall(
          response,
          "sendAgentMessage",
          { toAgentInstanceIdentifier: targetL2IdForTool, text: "INBOX_TASK_MARKER_详细任务内容：整理交付报告" },
          "call-send-msg-1",
        );
        return;
      }
      writeSse(response, { content: "已发给交付组" }, "stop");
    };
    const facade = await createFacade();
    try {
      const targetL2Id = await setupMainAndSecondary(facade);
      targetL2IdForTool = targetL2Id;

      await facade.submitConversationTurn({
        sessionId: "session-v9",
        prompt: "请调用 sendAgentMessage 工具把任务包发给报告交付组",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: "agent-main",
        targetAgentHierarchyLevel: 1,
      });

      const inboxStore = new CollaborationInboxStore({ baseDirectory: stateDirectory });
      await waitForCondition(async () => {
        const snapshot = await inboxStore.read(targetL2Id);
        return (
          snapshot.kind === "valid" &&
          snapshot.snapshot.messages.some(
            (message) => message.missionIdentifier !== null && message.missionIdentifier !== undefined,
          )
        );
      }, "LLM 工具发送的收件箱消息关联到唤醒 mission");

      const snapshot = await inboxStore.read(targetL2Id);
      if (snapshot.kind !== "valid") throw new Error("expected valid inbox");
      const message = snapshot.snapshot.messages[0]!;
      expect(message.state).toBe("delivered");
      expect(message.missionIdentifier).toBeTruthy();

      const summary = await readSummary(message.missionIdentifier!);
      expect(summary["origin"]).toMatchObject({ kind: "agent-delegation", agentInstanceId: "agent-main" });
      expect(summary["responsibleSecondaryAgentInstanceId"]).toBe(targetL2Id);
      expect(String(summary["responsibleSecondaryAgentInstanceId"])).not.toContain("secondary:mission-");

      // 收件人确实被唤醒：模型收到了打包的任务内容，且带 L2 身份提示与委托工具面。
      await waitForCondition(
        () =>
          requestBodies.some(
            (body) =>
              !body.includes('"name":"listProjectAgents"') &&
              body.includes("INBOX_TASK_MARKER_详细任务内容"),
          ),
        "收件 L2 Worker 向 Provider 发起处理请求",
      );
      const workerRequest = requestBodies.find(
        (body) => !body.includes('"name":"listProjectAgents"') && body.includes("INBOX_TASK_MARKER_详细任务内容"),
      );
      expect(workerRequest).toBeDefined();
      expect(workerRequest).toContain("agent_delegate");
      expect(workerRequest).toContain("层级 L2");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("② SDK sendAgentMessage：收件箱落盘 + 唤醒 mission 一对一关联；收件箱关联不重复建 mission", async () => {
    const facade = await createFacade();
    try {
      const targetL2Id = await setupMainAndSecondary(facade);
      const beforeMissionIds = new Set(
        await fs.readdir(path.join(stateDirectory, "missions")).catch(() => [] as string[]),
      );

      const sent = await facade.sendAgentMessage({
        sessionId: "session-v9",
        fromAgentInstanceIdentifier: "agent-main",
        toAgentInstanceIdentifier: targetL2Id,
        text: "SDK_DIRECT_WAKE_MARKER 请核对交付清单",
      });
      const afterMissionIds = (
        await fs.readdir(path.join(stateDirectory, "missions")).catch(() => [] as string[])
      ).filter((missionId) => !beforeMissionIds.has(missionId));
      // 恰好新增 1 个 mission 目录，责任者是收件 L2。
      expect(afterMissionIds.length).toBe(1);

      const inboxStore = new CollaborationInboxStore({ baseDirectory: stateDirectory });
      const snapshot = await inboxStore.read(targetL2Id);
      if (snapshot.kind !== "valid") throw new Error("expected valid inbox");
      expect(snapshot.snapshot.messages).toHaveLength(1);
      expect(snapshot.snapshot.messages[0]?.messageIdentifier).toBe(sent.messageIdentifier);
      expect(snapshot.snapshot.messages[0]?.missionIdentifier).toBe(afterMissionIds[0]);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("B2：用户直发给持久 L2/L3 的身份路由", () => {
  it("① 指定 L2（显式层级或只传目标 id）→ 责任次级=真实 id，Worker 带 L2 身份与工具面", async () => {
    const facade = await createFacade();
    try {
      const targetL2Id = await setupMainAndSecondary(facade);
      const first = await facade.submitConversationTurn({
        sessionId: "session-v9",
        prompt: "B2_DIRECT_MARKER_1 交付周报",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: targetL2Id,
        targetAgentHierarchyLevel: 2,
      });
      expect(first.kind).toBe("task");
      const second = await facade.submitConversationTurn({
        sessionId: "session-v9",
        prompt: "B2_DIRECT_MARKER_2 交付月报",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: targetL2Id,
      });
      expect(second.kind).toBe("task");

      for (const result of [first, second]) {
        if (result.missionIdentifier === null) throw new Error("expected missionIdentifier");
        const summary = await readSummary(result.missionIdentifier);
        expect(summary["responsibleSecondaryAgentInstanceId"]).toBe(targetL2Id);
        expect(summary["origin"]).toMatchObject({ kind: "user" });
      }

      await waitForCondition(
        () => requestBodies.some((body) => body.includes("B2_DIRECT_MARKER_2")),
        "L2 Worker 发起模型请求",
      );
      const workerRequest = requestBodies.find((body) => body.includes("B2_DIRECT_MARKER_2"));
      expect(workerRequest).toContain("层级 L2");
      expect(workerRequest).toContain("agent_delegate");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("② 指定持久 L3 投递 → 责任次级同样取真实目标 id", async () => {
    const facade = await createFacade();
    try {
      const parentL2Id = await setupMainAndSecondary(facade);
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-l3-direct",
        projectIdentifier: "project-a",
        displayName: "三级执行甲",
        hierarchyLevel: 3,
        parentAgentInstanceIdentifier: parentL2Id,
      });
      const { AgentCreationRegistry } = await import(
        "../../../packages/core/src/orchestration/agent-parent-binding-store.js"
      );
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "agent-l3-direct",
        createdByAgentInstanceId: parentL2Id,
      });

      const submitted = await facade.submitTask({
        sessionId: "session-v9",
        taskIdentifier: "user-to-l3-1",
        prompt: "直接给 L3 的任务",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: "agent-l3-direct",
      });
      const summary = await readSummary(submitted.missionIdentifier!);
      expect(summary["responsibleSecondaryAgentInstanceId"]).toBe("agent-l3-direct");
      expect(String(summary["responsibleSecondaryAgentInstanceId"])).not.toContain("secondary:mission-");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("B3：主 Agent 无最终文本时回复占位说明", () => {
  it("① 模型只调工具、末轮无文本 → 回复占位说明而非工具 JSON；工具事件仍落执行过程", async () => {
    respond = (_body, response, requestIndex) => {
      if (requestIndex === 0) {
        writeToolCall(response, "listProjectAgents", {}, "call-list-agents-1");
        return;
      }
      writeSse(response, {}, "stop");
    };
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-b3", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-b3",
        prompt: "请核对一下当前团队配置情况",
        targetAgentInstanceIdentifier: "agent-main",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      const deadline = Date.now() + 15_000;
      let summary = await readSummary(turn.missionIdentifier);
      while (summary["status"] === "running" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        summary = await readSummary(turn.missionIdentifier);
      }
      expect(summary["status"]).toBe("done");
      const notes = await readModelNotes(turn.missionIdentifier);
      expect(notes).toContain("已完成工具调用，详见执行过程。");
      expect(notes.some((note) => note.trim().startsWith("{") || note.trim().startsWith("["))).toBe(
        false,
      );
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("② 模型调完工具后给出自然语言文本 → 用模型原文", async () => {
    respond = (_body, response, requestIndex) => {
      if (requestIndex === 0) {
        writeToolCall(response, "listProjectAgents", {}, "call-list-agents-2");
        return;
      }
      writeSse(response, { content: "目前项目里共有 1 个主 Agent。" }, "stop");
    };
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-b3-text", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-b3-text",
        prompt: "请核对一下当前团队配置情况",
        targetAgentInstanceIdentifier: "agent-main",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      const deadline = Date.now() + 15_000;
      let summary = await readSummary(turn.missionIdentifier);
      while (summary["status"] === "running" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        summary = await readSummary(turn.missionIdentifier);
      }
      expect(summary["status"]).toBe("done");
      expect(await readModelNotes(turn.missionIdentifier)).toContain("目前项目里共有 1 个主 Agent。");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
