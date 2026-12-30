/**
 * V18 P1 子项 1：L1/L2「创建下级未下派」完成一致性门禁 + 重复建同级软提示。
 * 本地 loopback 假 OpenAI Provider，无外网。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import {
  buildMainAgentToolDescriptors,
  createMainAgentToolPort,
} from "../../../packages/core/src/orchestration/main-agent-tools.js";
import {
  SUBORDINATE_NOT_DELEGATED_REASON,
  evaluateSubordinateDispatchConsistency,
} from "../../../packages/core/src/orchestration/subordinate-dispatch-gate.js";
import { RunHistoryStore } from "../../../packages/core/src/orchestration/run-history-store.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const runningServers: http.Server[] = [];
const tempDirectories: string[] = [];

afterEach(async () => {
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
      taskExecutionId: "task-exec:v18-subgate",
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
  facade.createSession({ sessionId: "session-v18-sub", mode: "assist" });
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

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 25_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

describe("V18 P1 子项 1：创建下级未下派完成门禁", () => {
  it("① 手工 L1 只 createSecondaryAgent 不下派：纠偏后仍不派 ⇒ 判 blocked 并如实反馈（不判 done）", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-subgate-block-");
    let mainCalls = 0;
    const { endpoint } = await startFakeProvider((_body, { messages }) => {
      if (!systemContent(messages).includes("你是项目主 Agent")) {
        return sseText(completionMarkerText());
      }
      mainCalls += 1;
      const userText = lastUserContent(messages);
      if (userText.includes(SUBORDINATE_NOT_DELEGATED_REASON)) {
        return sseText("我已经把任务交给刚创建的下级思路处理，无需再调用派发工具，直接算完成。");
      }
      const hasToolResult = messages.some((message) => message.role === "tool");
      if (!hasToolResult) {
        return sseToolCall("createSecondaryAgent", { displayName: "分析员" }, "call-create-1");
      }
      return sseText("已为您创建好下级 Agent「分析员」，本轮工作已完成。");
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-alpha",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const result = await facade.submitConversationTurn({
        sessionId: "session-v18-sub",
        prompt: "拆解并落地子项功能",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-subgate-block",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");
      expect(result.replyText).toContain(SUBORDINATE_NOT_DELEGATED_REASON);
      const summary = await readSummary(stateDirectory, result.missionIdentifier);
      expect(summary["status"]).toBe("blocked");
      // 首轮工具循环 2 次模型调用 + 纠偏重跑 1 次 = 恰 3 次（有界，不无限重跑）
      expect(mainCalls).toBe(3);

      const historyRaw = await fs.readFile(
        path.join(stateDirectory, "run-history", result.missionIdentifier + ".json"),
        "utf8",
      );
      expect(historyRaw).toContain("[委派纠偏] 已创建下级但从未下派任务");
      expect(historyRaw).toContain("[完成门禁] " + SUBORDINATE_NOT_DELEGATED_REASON);
      expect(historyRaw).toContain("createSecondaryAgent");
      expect(historyRaw).toContain("tool-call");
    } finally {
      await facade.shutdown();
    }
  });

  it("①b 异步手工主回合（waitForReply: false）创建未下派同样收尾为 blocked 并发出 blocked 终态事件", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-subgate-async-");
    const { endpoint } = await startFakeProvider((_body, { messages }) => {
      if (!systemContent(messages).includes("你是项目主 Agent")) {
        return sseText(completionMarkerText());
      }
      const userText = lastUserContent(messages);
      if (userText.includes(SUBORDINATE_NOT_DELEGATED_REASON)) {
        return sseText("仍不派发，说明无需下级的理由是我想直接收尾。");
      }
      if (!messages.some((message) => message.role === "tool")) {
        return sseToolCall("createSecondaryAgent", { displayName: "调研员" }, "call-create-async");
      }
      return sseText("下级已建好。");
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-alpha",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const accepted = await facade.submitConversationTurn({
        sessionId: "session-v18-sub",
        prompt: "异步调研并执行",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-subgate-async",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
        waitForReply: false,
      });
      expect(accepted.kind).toBe("accepted");
      if (accepted.kind !== "accepted") throw new Error("expected accepted");
      await waitForCondition(
        async () => (await readSummary(stateDirectory, accepted.missionIdentifier))["status"] !== "running",
        "异步主回合收尾",
      );
      const summary = await readSummary(stateDirectory, accepted.missionIdentifier);
      expect(summary["status"]).toBe("blocked");
    } finally {
      await facade.shutdown();
    }
  });

  it("② 创建下级后经纠偏正常输出 delegate 下派 ⇒ 派发真实 L2 子 mission，不误判阻塞", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-subgate-delegate-");
    let mainCalls = 0;
    let createdIdFromTool = "";
    const { endpoint } = await startFakeProvider((_body, { messages }) => {
      if (!systemContent(messages).includes("你是项目主 Agent")) {
        return sseText(completionMarkerText());
      }
      mainCalls += 1;
      const userText = lastUserContent(messages);
      if (userText.includes(SUBORDINATE_NOT_DELEGATED_REASON)) {
        return sseText(
          JSON.stringify({
            decision: "delegate",
            groups: [
              {
                title: "执行子任务",
                description: "承接并执行完整子任务",
                targetSecondary: createdIdFromTool,
              },
            ],
          }),
        );
      }
      const toolMessage = messages.find((message) => message.role === "tool");
      if (toolMessage === undefined) {
        return sseToolCall("createSecondaryAgent", { displayName: "执行员" }, "call-create-2");
      }
      if (typeof toolMessage.content === "string" && createdIdFromTool === "") {
        try {
          const parsedTool = JSON.parse(toolMessage.content) as { agentInstanceIdentifier?: string };
          createdIdFromTool = parsedTool.agentInstanceIdentifier ?? "";
        } catch {
          createdIdFromTool = "";
        }
      }
      return sseText("已创建执行员，准备交给他执行。");
    });
    const facade = await createAssistFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-alpha",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const result = await facade.submitConversationTurn({
        sessionId: "session-v18-sub",
        prompt: "实现一个小组件",
        projectIdentifier: "project-alpha",
        conversationIdentifier: "conv-subgate-ok",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result.kind).toBe("delegated");
      if (result.kind !== "delegated") throw new Error("expected delegated");
      expect(result.childMissionIdentifiers).toHaveLength(1);
      expect(mainCalls).toBe(3);
      expect(createdIdFromTool).not.toBe("");

      const childMissionId = result.childMissionIdentifiers[0]!;
      await waitForCondition(
        async () => (await readSummary(stateDirectory, childMissionId))["status"] === "done",
        "L2 子 mission 完成",
      );
      const childSummary = await readSummary(stateDirectory, childMissionId);
      expect(childSummary["targetAgentInstanceIdentifier"]).toBe(createdIdFromTool);
      const parentSummary = await readSummary(stateDirectory, result.missionIdentifier);
      expect(parentSummary["status"]).not.toBe("blocked");
    } finally {
      await facade.shutdown();
    }
  });

  it("③ mission 级收口门禁：L1/L2 mission 有创建记录零派发时 projectMissionCompletionGate 拒绝 done 且 finalizeMissionStatus 落 blocked；有派发则放行", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-mission-gate-");
    const workspaceRoot = await makeTempDir("astarray-v18-mission-gate-ws-");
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

      const seedMission = async (missionId: string, hierarchyLevel: number, withDelegate: boolean) => {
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
        const profilesMap = (
          controller as unknown as { missionAgentIdentityProfiles: Map<string, unknown> }
        ).missionAgentIdentityProfiles;
        profilesMap.set(missionId, {
          agentInstanceIdentifier: "agent-owner-" + hierarchyLevel,
          displayName: "测试上级",
          hierarchyLevel,
          parentAgentInstanceIdentifier: null,
          isUserCreated: true,
        });
        const historyStore = new RunHistoryStore({ baseDirectory: stateDirectory });
        await historyStore.appendEvent({
          missionIdentifier: missionId,
          event: {
            eventIdentifier: "ev-create-" + missionId,
            kind: "tool-call",
            recordedAtIso: new Date().toISOString(),
            payloadJson: JSON.stringify({
              toolName: "createSecondaryAgent",
              argumentsJson: JSON.stringify({ displayName: "下级甲" }),
              outputText: '{"agentInstanceIdentifier":"agent-child-1"}',
            }),
          },
        });
        if (withDelegate) {
          await historyStore.appendEvent({
            missionIdentifier: missionId,
            event: {
              eventIdentifier: "ev-delegate-" + missionId,
              kind: "tool-call",
              recordedAtIso: new Date().toISOString(),
              payloadJson: JSON.stringify({
                toolName: "agent_delegate",
                argumentsJson: JSON.stringify({ tasks: [{ description: "子任务", targetAgentInstanceIdentifier: "agent-child-1" }] }),
                outputText: '{"missionIdentifiers":["mission-child-1"]}',
              }),
            },
          });
        }
      };

      await seedMission("mission-l2-created-only", 2, false);
      await seedMission("mission-l2-delegated", 2, true);

      const blockedGate = await controller.projectMissionCompletionGate("mission-l2-created-only");
      expect(blockedGate.isAllowed).toBe(false);
      expect(blockedGate.blockedReasons.join("；")).toContain(SUBORDINATE_NOT_DELEGATED_REASON);
      expect((await controller.projectMissionCompletionGate("mission-l2-delegated")).isAllowed).toBe(true);

      await controller.finalizeMissionStatus("mission-l2-created-only", "done", { bypassStandby: true });
      expect((await readSummary(stateDirectory, "mission-l2-created-only"))["status"]).toBe("blocked");

      await controller.finalizeMissionStatus("mission-l2-delegated", "done", { bypassStandby: true });
      expect((await readSummary(stateDirectory, "mission-l2-delegated"))["status"]).toBe("done");
      expect(workspaceRoot).toBeTruthy();
    } finally {
      await facade.shutdown();
    }
  });

  it("④ 纯判定例外：未创建下级时不误伤普通问答；创建后即使 replyText 含合法 delegate 组也不算零派发", () => {
    expect(
      evaluateSubordinateDispatchConsistency({
        toolEvents: [{ toolName: "listProjectAgents", result: "success" }],
        replyText: "直接回答即可",
      }).isAllowed,
    ).toBe(true);
    expect(
      evaluateSubordinateDispatchConsistency({
        toolEvents: [
          { toolName: "createSecondaryAgent", result: "error" },
          { toolName: "createSecondaryAgent", result: "success" },
        ],
        replyText: "已创建但不知道下派",
      }).isAllowed,
    ).toBe(false);
    expect(
      evaluateSubordinateDispatchConsistency({
        toolEvents: [{ toolName: "createSecondaryAgent", result: "success" }],
        replyText:
          '{"decision":"delegate","groups":[{"title":"t","description":"d","targetSecondary":"agent-1"}]}',
      }).isAllowed,
    ).toBe(true);
  });

  it("⑤ 重复建同级软提示：已有未移除同级档案时 createSecondaryAgent 返回附带已有下级提示且不拒绝；移除后不再提示；工具说明含先查引导", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-sibling-hint-");
    const registry = new AgentProfileRegistry({ stateDirectory });
    await registry.register({
      agentInstanceIdentifier: "parent-l1",
      projectIdentifier: "project-a",
      displayName: "主 Agent",
      hierarchyLevel: 1,
      parentAgentInstanceIdentifier: null,
      modelIdentifier: null,
    });
    const first = await registry.register({
      agentInstanceIdentifier: "child-existing-1",
      projectIdentifier: "project-a",
      displayName: "分析员",
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: "parent-l1",
      modelIdentifier: null,
    });
    expect(first.removedAtIso ?? null).toBeNull();

    const port = createMainAgentToolPort({
      listAgents: async () =>
        (await registry.list("project-a")).map((p) => ({
          agentInstanceIdentifier: p.agentInstanceIdentifier,
          displayName: p.displayName,
          hierarchyLevel: p.hierarchyLevel,
          parentAgentInstanceIdentifier: p.parentAgentInstanceIdentifier,
        })),
      createSecondaryAgent: async (input) => {
        const record = await registry.register({
          agentInstanceIdentifier: "child-new-" + String(Math.random()).slice(2, 8),
          projectIdentifier: "project-a",
          displayName: input.displayName,
          hierarchyLevel: 2,
          parentAgentInstanceIdentifier: "parent-l1",
          modelIdentifier: input.modelIdentifier ?? null,
        });
        return {
          agentInstanceIdentifier: record.agentInstanceIdentifier,
          displayName: record.displayName,
          hierarchyLevel: record.hierarchyLevel,
          parentAgentInstanceIdentifier: record.parentAgentInstanceIdentifier,
        };
      },
      removeAgent: async (identifier) => registry.remove(identifier),
    });

    const firstCreate = await port.execute(
      "createSecondaryAgent",
      JSON.stringify({ displayName: "分析员" }),
      "call-sibling-1",
      new AbortController().signal,
    );
    expect(firstCreate.kind).toBe("success");
    if (firstCreate.kind !== "success") throw new Error("create failed");
    const parsedFirst = JSON.parse(firstCreate.outputText) as {
      existingSubordinates?: Array<{ agentInstanceIdentifier: string; displayName: string }>;
      siblingHint?: string;
    };
    expect(parsedFirst.existingSubordinates?.map((s) => s.agentInstanceIdentifier)).toContain(
      "child-existing-1",
    );
    expect(parsedFirst.siblingHint).toContain("建议优先复用已有下级");
    expect(await registry.list("project-a")).toHaveLength(3); // 未硬拒绝，档案确实新建

    await registry.remove("child-existing-1");
    for (const profile of await registry.list("project-a")) {
      if (profile.agentInstanceIdentifier !== "parent-l1") {
        await registry.remove(profile.agentInstanceIdentifier);
      }
    }
    const afterRemoval = await port.execute(
      "createSecondaryAgent",
      JSON.stringify({ displayName: "全新岗位" }),
      "call-sibling-2",
      new AbortController().signal,
    );
    expect(afterRemoval.kind).toBe("success");
    if (afterRemoval.kind !== "success") throw new Error("create failed");
    expect(JSON.parse(afterRemoval.outputText)).not.toHaveProperty("existingSubordinates");

    const descriptor = buildMainAgentToolDescriptors().find((d) => d.name === "createSecondaryAgent");
    expect(descriptor?.summary).toContain("listProjectAgents");
    expect(descriptor?.summary).toContain("只建不派");
  });
});
