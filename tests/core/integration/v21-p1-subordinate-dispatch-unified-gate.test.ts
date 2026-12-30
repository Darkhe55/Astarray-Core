/**
 * V21 P1-1：委派门禁口径统一集成测试（本地 loopback 假 OpenAI Provider，无外网）。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { CollaborationInboxStore } from "../../../packages/core/src/orchestration/collaboration-inbox-store.js";
import { RunHistoryStore } from "../../../packages/core/src/orchestration/run-history-store.js";
import {
  SUBORDINATE_DISPATCH_GATE_READ_FAILED_REASON,
  SUBORDINATE_NOT_DELEGATED_REASON,
  evaluateSubordinateDispatchConsistency,
  parseNoDelegationExemption,
} from "../../../packages/core/src/orchestration/subordinate-dispatch-gate.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const runningServers: http.Server[] = [];
const tempDirectories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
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

function completionMarkerText(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:v21-p1-1",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

interface ChatMessage {
  readonly role?: string;
  readonly content?: unknown;
}

async function startFakeProvider(
  handler: (body: string, parsed: { messages: ChatMessage[] }) => string,
): Promise<{ endpoint: string }> {
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += String(chunk)));
    request.on("end", () => {
      const parsed = JSON.parse(raw) as { messages?: ChatMessage[] };
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(handler(raw, { messages: parsed.messages ?? [] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return { endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions" };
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
      requestTimeoutMilliseconds: 5_000,
    },
    statusPollIntervalMilliseconds: 10,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-v21-sub", mode: "assist" });
  return facade;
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

function systemContent(messages: ChatMessage[]): string {
  const sys = messages.find((message) => message.role === "system");
  return typeof sys?.content === "string" ? sys.content : "";
}

async function readSummary(stateDirectory: string, missionId: string) {
  return JSON.parse(
    await fs.readFile(
      path.join(stateDirectory, "missions", missionId, "summary.json"),
      "utf8",
    ),
  ) as Record<string, unknown>;
}

async function registerMainProfile(facade: AstarrayApplicationFacade): Promise<void> {
  await facade.registerAgentProfile({
    agentInstanceIdentifier: "agent-main",
    projectIdentifier: "project-alpha",
    displayName: "主 Agent",
    hierarchyLevel: 1,
    parentAgentInstanceIdentifier: null,
  });
}

function readParentChildMaps(facade: AstarrayApplicationFacade): {
  delegatedChildMissionIdentifiers: Map<string, Set<string>>;
  childToParentMissionIdentifiers: Map<string, string>;
} {
  return (facade as unknown as { runtime: { controller: unknown } }).runtime
    .controller as ReturnType<typeof readParentChildMaps>;
}

describe("V21 P1-1：委派门禁统一口径与收件箱委派关系", () => {
  it("① createSecondaryAgent + sendAgentMessage ⇒ 门禁放行，收件箱子 mission 挂入父 mission 委派关系", async () => {
    const stateDirectory = await makeTempDir("astarray-v21-inbox-ok-");
    let createdId = "";
    const { endpoint } = await startFakeProvider((_body, { messages }) => {
      if (!systemContent(messages).includes("你是项目主 Agent")) {
        return sseText(completionMarkerText());
      }
      const toolMessages = messages.filter((message) => message.role === "tool");
      if (toolMessages.length === 0) {
        return sseToolCall("createSecondaryAgent", { displayName: "执行员甲" }, "call-create-a");
      }
      if (typeof toolMessages[0]?.content === "string" && createdId === "") {
        const parsed = JSON.parse(toolMessages[0].content) as { agentInstanceIdentifier?: string };
        createdId = parsed.agentInstanceIdentifier ?? "";
      }
      if (toolMessages.length === 1) {
        return sseToolCall(
          "sendAgentMessage",
          { toAgentInstanceIdentifier: createdId, text: "请接手并完成这个子任务" },
          "call-send-msg-a",
        );
      }
      return sseText("已创建执行员甲，并通过消息把子任务交给它执行。");
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await registerMainProfile(facade);
      const result = await facade.submitConversationTurn({
        sessionId: "session-v21-sub",
        prompt: "建一个执行员并让它干活",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-inbox-ok",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(createdId).not.toBe("");
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");
      expect(result.replyText).not.toContain(SUBORDINATE_NOT_DELEGATED_REASON);
      expect((await readSummary(stateDirectory, result.missionIdentifier))["status"]).not.toBe(
        "blocked",
      );

      const inbox = await new CollaborationInboxStore({ baseDirectory: stateDirectory }).read(
        createdId,
      );
      expect(inbox.kind).toBe("valid");
      if (inbox.kind !== "valid") throw new Error("inbox not valid");
      const wakeMessage = inbox.snapshot.messages.find(
        (message) => typeof message.missionIdentifier === "string",
      );
      expect(wakeMessage?.missionIdentifier).toBeTruthy();
      const wakeChildMissionId = wakeMessage!.missionIdentifier!;

      const maps = readParentChildMaps(facade);
      expect(
        maps.delegatedChildMissionIdentifiers.get(result.missionIdentifier)?.has(wakeChildMissionId),
      ).toBe(true);
      expect(maps.childToParentMissionIdentifiers.get(wakeChildMissionId)).toBe(
        result.missionIdentifier,
      );

      const wakeSummary = await readSummary(stateDirectory, wakeChildMissionId);
      expect(wakeSummary["targetAgentInstanceIdentifier"]).toBe(createdId);
      expect((wakeSummary["origin"] as { kind?: string } | undefined)?.kind).toBe(
        "agent-delegation",
      );

      // 非 delegation origin（聊天性质）：不挂委派父子关系，原任务行为保留。
      const chatResult = await facade.deliverAgentInboxMessageAndWake({
        sessionId: "session-v21-sub",
        fromAgentInstanceIdentifier: "agent-main",
        toAgentInstanceIdentifier: createdId,
        text: "这是普通聊天留言，不是委派",
        parentMissionIdentifier: "mission-nonexistent-chat-parent",
        origin: { kind: "user" },
      });
      expect(chatResult.messageIdentifier).toBeTruthy();
      const mapsAfterChat = readParentChildMaps(facade);
      expect(
        mapsAfterChat.delegatedChildMissionIdentifiers.get("mission-nonexistent-chat-parent"),
      ).toBeUndefined();
    } finally {
      await facade.shutdown();
    }
  });

  it("② 只建未派（含散文声称已处理）仍判 blocked", async () => {
    const stateDirectory = await makeTempDir("astarray-v21-created-only-");
    const { endpoint } = await startFakeProvider((_body, { messages }) => {
      if (!systemContent(messages).includes("你是项目主 Agent")) {
        return sseText(completionMarkerText());
      }
      if (lastUserContent(messages).includes(SUBORDINATE_NOT_DELEGATED_REASON)) {
        return sseText("理由：下级自己领会意图就行了，我不想再发消息。");
      }
      if (!messages.some((message) => message.role === "tool")) {
        return sseToolCall("createSecondaryAgent", { displayName: "闲置员" }, "call-create-only");
      }
      return sseText("下级已建好，我认为这就算任务完成了。");
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await registerMainProfile(facade);
      const result = await facade.submitConversationTurn({
        sessionId: "session-v21-sub",
        prompt: "建下级后只建不派",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-created-only",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");
      expect(result.replyText).toContain(SUBORDINATE_NOT_DELEGATED_REASON);
      expect((await readSummary(stateDirectory, result.missionIdentifier))["status"]).toBe(
        "blocked",
      );
    } finally {
      await facade.shutdown();
    }
  });

  it("③ 建了 A 却派给无关旧下级 B ⇒ C ⊄ D 门禁不放行，判 blocked", async () => {
    const stateDirectory = await makeTempDir("astarray-v21-wrong-target-");
    let createdA = "";
    const { endpoint } = await startFakeProvider((_body, { messages }) => {
      if (!systemContent(messages).includes("你是项目主 Agent")) {
        return sseText(completionMarkerText());
      }
      const toolMessages = messages.filter((message) => message.role === "tool");
      if (toolMessages.length === 0) {
        return sseToolCall("createSecondaryAgent", { displayName: "新建执行员" }, "call-create-new");
      }
      if (typeof toolMessages[0]?.content === "string" && createdA === "") {
        createdA =
          (JSON.parse(toolMessages[0].content) as { agentInstanceIdentifier?: string })
            .agentInstanceIdentifier ?? "";
      }
      if (toolMessages.length === 1) {
        return sseToolCall(
          "sendAgentMessage",
          { toAgentInstanceIdentifier: "agent-old-sub", text: "派给旧的无关下级" },
          "call-send-old-b",
        );
      }
      return sseText("已经派发出去了，直接收尾。");
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await registerMainProfile(facade);
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-old-sub",
        projectIdentifier: "project-alpha",
        displayName: "旧下级乙",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "agent-main",
      });
      const result = await facade.submitConversationTurn({
        sessionId: "session-v21-sub",
        prompt: "新建一个下级并派任务给它",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-wrong-target",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(createdA).not.toBe("");
      expect(createdA).not.toBe("agent-old-sub");
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");
      expect(result.replyText).toContain(SUBORDINATE_NOT_DELEGATED_REASON);
      expect((await readSummary(stateDirectory, result.missionIdentifier))["status"]).toBe(
        "blocked",
      );
    } finally {
      await facade.shutdown();
    }
  });

  it("④ 显式 no-delegation 结构豁免生效（不触发纠偏重跑），散文与残缺结构不豁免", async () => {
    const stateDirectory = await makeTempDir("astarray-v21-no-delegation-");
    let mainCalls = 0;
    const { endpoint } = await startFakeProvider((_body, { messages }) => {
      if (!systemContent(messages).includes("你是项目主 Agent")) {
        return sseText(completionMarkerText());
      }
      mainCalls += 1;
      if (!messages.some((message) => message.role === "tool")) {
        return sseToolCall("createSecondaryAgent", { displayName: "仅建档" }, "call-create-only-nod");
      }
      return sseText(
        '{"decision":"no-delegation","reason":"用户只要求先登记岗位档案，暂不执行具体子任务"}',
      );
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await registerMainProfile(facade);
      const result = await facade.submitConversationTurn({
        sessionId: "session-v21-sub",
        prompt: "先登记一个岗位即可",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-no-delegation",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");
      expect(result.replyText).not.toContain(SUBORDINATE_NOT_DELEGATED_REASON);
      expect((await readSummary(stateDirectory, result.missionIdentifier))["status"]).toBe("done");
      expect(mainCalls).toBe(2);
    } finally {
      await facade.shutdown();
    }

    const createEvent = {
      toolName: "createSecondaryAgent",
      result: "success",
      outputText: '{"agentInstanceIdentifier":"agent-a"}',
    };
    for (const badReply of [
      '{"decision":"no-delegation"}',
      '{"decision":"no-delegation","reason":"  "}',
      "decision 是 no-delegation，因为没必要派。",
      '{"decision":"no-delegation","reason":"合理理由但多个"} {"decision":"delegate","groups":[{"targetSecondary":"agent-b"}]}',
    ]) {
      if (badReply.includes('"decision":"delegate"')) continue;
      expect(parseNoDelegationExemption(badReply)).toBeNull();
      expect(
        evaluateSubordinateDispatchConsistency({ toolEvents: [createEvent], replyText: badReply })
          .isAllowed,
      ).toBe(false);
    }
    expect(parseNoDelegationExemption('{"decision":"no-delegation","reason":"ok"}')).toEqual({
      reason: "ok",
    });

    // C ⊆ D 矩阵补充：移除后豁免、部分未派不豁免、agent_delegate 按 tasks[].target 判定。
    expect(
      evaluateSubordinateDispatchConsistency({
        toolEvents: [
          createEvent,
          {
            toolName: "removeSecondaryAgent",
            result: "success",
            argumentsJson: '{"agentInstanceIdentifier":"agent-a"}',
          },
        ],
      }).isAllowed,
    ).toBe(true);
    expect(
      evaluateSubordinateDispatchConsistency({
        toolEvents: [
          createEvent,
          {
            toolName: "agent_delegate",
            result: "success",
            argumentsJson: '{"tasks":[{"description":"t","targetAgentInstanceIdentifier":"agent-b"}]}',
          },
        ],
      }).isAllowed,
    ).toBe(false);
    expect(
      evaluateSubordinateDispatchConsistency({
        toolEvents: [
          createEvent,
          {
            toolName: "agent_delegate",
            result: "success",
            argumentsJson: '{"tasks":[{"description":"t","targetAgentInstanceIdentifier":"agent-a"}]}',
          },
        ],
      }).isAllowed,
    ).toBe(true);
  });

  it("⑤ 历史读取抛异常或损坏 ⇒ mission 门禁 fail-closed 并记诊断", async () => {
    const stateDirectory = await makeTempDir("astarray-v21-readfail-");
    const { endpoint } = await startFakeProvider(() => sseText("unused"));
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      const controller = (
        facade as unknown as {
          runtime: {
            controller: {
              projectMissionCompletionGate(id: string): Promise<{
                isAllowed: boolean;
                blockedReasons: readonly string[];
              }>;
              finalizeMissionStatus(
                id: string,
                status: "done" | "blocked" | "cancelled",
                options?: { bypassStandby?: boolean },
              ): Promise<void>;
            } & Record<string, unknown>;
          };
        }
      ).runtime.controller;

      const missionId = "mission-l2-readfail";
      const missionDirectory = path.join(stateDirectory, "missions", missionId);
      await fs.mkdir(missionDirectory, { recursive: true });
      await fs.writeFile(
        path.join(missionDirectory, "summary.json"),
        JSON.stringify({
          schemaVersion: 1,
          missionId,
          mode: "assist",
          prompt: "测试任务",
          createdAtIso: new Date().toISOString(),
          status: "running",
          statusUpdatedAtIso: new Date().toISOString(),
        }),
        "utf8",
      );
      (
        controller as unknown as { missionAgentIdentityProfiles: Map<string, unknown> }
      ).missionAgentIdentityProfiles.set(missionId, {
        agentInstanceIdentifier: "agent-owner-l2",
        displayName: "测试 L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: null,
        isUserCreated: true,
      });
      const historyStore = new RunHistoryStore({ baseDirectory: stateDirectory });
      await historyStore.appendEvent({
        missionIdentifier: missionId,
        event: {
          eventIdentifier: "ev-create-readfail",
          kind: "tool-call",
          recordedAtIso: new Date().toISOString(),
          payloadJson: JSON.stringify({
            toolName: "createSecondaryAgent",
            argumentsJson: JSON.stringify({ displayName: "下级甲" }),
            outputText: '{"agentInstanceIdentifier":"agent-child-rf"}',
          }),
        },
      });
      const optionsStore = (
        controller as unknown as { options: { runHistoryStore: RunHistoryStore } }
      ).options.runHistoryStore;

      const spyReject = vi.spyOn(optionsStore, "read").mockRejectedValueOnce(
        new Error("simulated disk io failure"),
      );
      const gateOnThrow = await controller.projectMissionCompletionGate(missionId);
      expect(gateOnThrow.isAllowed).toBe(false);
      expect(gateOnThrow.blockedReasons.join("；")).toContain(
        SUBORDINATE_DISPATCH_GATE_READ_FAILED_REASON,
      );
      spyReject.mockRestore();

      vi.spyOn(optionsStore, "read").mockRejectedValueOnce(
        new Error("simulated disk io failure 2"),
      );
      await controller.finalizeMissionStatus(missionId, "done", { bypassStandby: true });
      expect((await readSummary(stateDirectory, missionId))["status"]).toBe("blocked");
      await new Promise((resolve) => setTimeout(resolve, 100));
      const historyRaw = await fs.readFile(
        path.join(stateDirectory, "run-history", missionId + ".json"),
        "utf8",
      );
      expect(historyRaw).toContain(SUBORDINATE_DISPATCH_GATE_READ_FAILED_REASON);
    } finally {
      await facade.shutdown();
    }
  });
});
