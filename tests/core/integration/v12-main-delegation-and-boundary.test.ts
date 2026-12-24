/**
 * V12-FIX-CORE 回归测试（本地 loopback 假 OpenAI Provider，无外网）：
 * - 缺陷 1：异步主回合信封 summary.json 与 submitMainAgentReply 落 targetAgentInstanceIdentifier（有值才写）；
 * - 缺陷 2（段 1 改道后）：带 targetSecondary 的组直接投 L2 mission，组级边界落控制器映射且不误报缺清单；
 * - 缺陷 4：形似委派但解析失败纠偏重跑最多一次（首次 invalid + 重跑合法 ⇒ 派发；两次 invalid ⇒ 普通回复）。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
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
      taskExecutionId: "task-exec:v12",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

async function startFakeProvider(handler: (body: string) => string): Promise<{
  endpoint: string;
  bodies: string[];
}> {
  const bodies: string[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += String(chunk)));
    request.on("end", () => {
      bodies.push(raw);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(handler(raw));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return { endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions", bodies };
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
  facade.createSession({ sessionId: "session-v12", mode: "assist" });
  return facade;
}

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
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

async function findCentralNode(
  stateDirectory: string,
  predicate: (node: { assignedFileList?: string[]; executionPath?: string }) => boolean,
): Promise<{ assignedFileList?: string[]; executionPath?: string } | null> {
  const root = path.join(stateDirectory, "central-tasks");
  const walk = async (dir: string): Promise<{ assignedFileList?: string[]; executionPath?: string } | null> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const found = await walk(full);
        if (found !== null) return found;
      } else if (entry.name === "state.json") {
        const doc = JSON.parse(await fs.readFile(full, "utf8")) as {
          nodes?: Array<{ assignedFileList?: string[]; executionPath?: string }>;
        };
        const matched = (doc.nodes ?? []).find(predicate);
        if (matched !== undefined) return matched;
      }
    }
    return null;
  };
  return walk(root);
}

describe("缺陷 1：主回合 summary.json 落目标 Agent 标识", () => {
  it("异步信封有 target 写入、无 target 不写；submitMainAgentReply 有 target 也写入且既有字段不变", async () => {
    const stateDirectory = await makeTempDir("astarray-v12-d1-");
    const server = await startFakeProvider(() => sseText("普通回复文本"));
    const facade = await createAssistFacade(stateDirectory, server.endpoint);
    try {
      const withTarget = await facade.submitConversationTurn({
        sessionId: "session-v12",
        prompt: "问主 Agent 一个问题",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-d1-a",
        targetAgentInstanceIdentifier: "agent-main-d1",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (withTarget.kind !== "accepted") throw new Error("expected accepted");
      const envelopeWith = await readSummary(stateDirectory, withTarget.missionIdentifier);
      expect(envelopeWith["targetAgentInstanceIdentifier"]).toBe("agent-main-d1");
      expect(envelopeWith["origin"]).toEqual({ kind: "user" });
      expect(envelopeWith["prompt"]).toBe("问主 Agent 一个问题");
      expect(envelopeWith["projectIdentifier"]).toBe("project-a");
      expect(envelopeWith["taskPlanningOutcome"]).toBe("legacy-single-node");

      // 无目标时保持原字段集合不额外写键（用另一 conversation 避开同键插话入队）。
      const withoutTarget = await facade.submitConversationTurn({
        sessionId: "session-v12",
        prompt: "另一个问题",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-d1-b",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (withoutTarget.kind !== "accepted") throw new Error("expected accepted");
      const envelopeWithout = await readSummary(stateDirectory, withoutTarget.missionIdentifier);
      expect("targetAgentInstanceIdentifier" in envelopeWithout).toBe(false);

      const replyRecord = await facade.submitMainAgentReply({
        sessionId: "session-v12",
        prompt: "同步回复测试",
        replyText: "同步回复内容",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-d1-c",
        targetAgentInstanceIdentifier: "agent-main-d1",
      });
      const replySummary = await readSummary(stateDirectory, replyRecord.missionIdentifier);
      expect(replySummary["targetAgentInstanceIdentifier"]).toBe("agent-main-d1");
      expect(replySummary["status"]).toBe("done");
      expect(replySummary["conversationIdentifier"]).toBe("conv-d1-c");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("缺陷 2（L2 直投）：组级边界直接落 L2 mission 且无规划预拆分", () => {
  it("组带 targetSecondary 与组级边界 ⇒ 恰投 1 个 L2 mission、边界/根/身份正确落盘、无次级预规划请求与边界告警", async () => {
    const stateDirectory = await makeTempDir("astarray-v12-d2-");
    const l2Id = "l2-secondary-boundary";
    const groupPrompt = "L2_GROUP_DIRECT_TASK 带组级边界的任务组";

    let mainCalls = 0;
    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        mainCalls += 1;
        if (mainCalls > 1) return sseText("已收到子任务汇报，汇总完成");
        return sseText(
          JSON.stringify({
            decision: "delegate",
            groups: [
              {
                title: "边界测试组甲",
                description: groupPrompt,
                targetSecondary: l2Id,
                assignedFileList: ["docs/group-a/report.md", "docs/group-a/notes"],
                executionPath: "docs/group-a",
              },
            ],
          }),
        );
      }
      return sseText(completionMarkerText());
    });

    const facade = await createAssistFacade(stateDirectory, server.endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "l1-owner",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: l2Id,
        projectIdentifier: "project-a",
        displayName: "L2 负责人",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "l1-owner",
      });
      const { AgentCreationRegistry } = await import(
        "../../../packages/core/src/orchestration/agent-parent-binding-store.js"
      );
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: l2Id,
        createdByAgentInstanceId: "l1-owner",
      });

      const turn = await facade.submitConversationTurn({
        sessionId: "session-v12",
        prompt: "请把边界任务派给次级负责执行",
        projectIdentifier: "project-a",
        workspaceRootPath: stateDirectory,
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");

      await waitForCondition(async () => {
        const summary = await readSummary(stateDirectory, turn.missionIdentifier);
        return summary["status"] === "done";
      }, "父回合 done");

      const missionsDir = await fs.readdir(path.join(stateDirectory, "missions"));
      const matchingChildIds: string[] = [];
      for (const id of missionsDir) {
        if (id === turn.missionIdentifier) continue;
        const summary = await readSummary(stateDirectory, id);
        if (summary["prompt"] === groupPrompt) matchingChildIds.push(id);
      }
      expect(matchingChildIds).toHaveLength(1);
      const childId = matchingChildIds[0]!;
      const childSummary = await readSummary(stateDirectory, childId);
      expect(childSummary["targetAgentInstanceIdentifier"]).toBe(l2Id);
      expect(childSummary["responsibleSecondaryAgentInstanceId"]).toBe(l2Id);
      expect(childSummary["projectIdentifier"]).toBe("project-a");
      expect(childSummary["origin"]).toMatchObject({ kind: "agent-delegation" });

      const controllerMaps = (
        facade as unknown as {
          runtime: {
            controller: {
              missionWorkspaceRootPaths: Map<string, string>;
              missionAssignedFileLists: Map<string, string[]>;
              missionExecutionPaths: Map<string, string>;
            };
          };
        }
      ).runtime.controller;
      expect(controllerMaps.missionWorkspaceRootPaths.get(childId)).toBe(stateDirectory);
      expect(controllerMaps.missionAssignedFileLists.get(childId)).toEqual([
        "docs/group-a/report.md",
        "docs/group-a/notes",
      ]);
      expect(controllerMaps.missionExecutionPaths.get(childId)).toBe("docs/group-a");

      expect(server.bodies.some((body) => getSystemContent(body).includes("把上级任务细化成可执行子任务"))).toBe(false);

      const parentHistory = await fs.readFile(
        path.join(stateDirectory, "run-history", turn.missionIdentifier + ".json"),
        "utf8",
      );
      expect(parentHistory).not.toContain("未给文件边界清单");
      const historyFiles = await fs.readdir(path.join(stateDirectory, "run-history"));
      for (const file of historyFiles) {
        const content = await fs.readFile(path.join(stateDirectory, "run-history", file), "utf8");
        expect(content).not.toContain("[边界告警]");
      }
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("缺陷 4：委派 JSON 解析失败回合内最多一次纠偏续跑", () => {
  it("异步：首次 invalid + 重跑合法（附完成标记尾注）⇒ 正常派发、run-history 有 [委派纠偏]、主模型恰调 2 次", async () => {
    const stateDirectory = await makeTempDir("astarray-v12-retry-ok-");
    const workspaceRoot = await makeTempDir("astarray-v12-retry-ws-");
    let mainCalls = 0;
    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        mainCalls += 1;
        if (mainCalls === 1) {
          // 形似委派但 JSON 语法损坏（尾逗号 + 不合法 token）。
          return sseText('{"decision":"delegate","groups":[{"title":"坏","description":坏}]}');
        }
        // 纠偏请求（服务端也可校验收到纠偏提示，此处按第二次主调用处理）：合法 JSON + 完成标记尾注。
        expect(body).toContain("只输出合法 JSON，不要追加任何尾注/标记");
        return sseText(
          JSON.stringify({
            decision: "delegate",
            groups: [
              {
                title: "纠偏成功组",
                description: "RETRY_VALID_CHILD 执行任务",
                assignedFileList: ["docs/a.md"],
              },
            ],
          }) +
            "\nASTARRAY_TASK_COMPLETION_V1 {\"taskExecutionId\":\"ignored\"}",
        );
      }
      return sseText(completionMarkerText());
    });

    const facade = await createAssistFacade(stateDirectory, server.endpoint);
    try {
      const turn = await facade.submitConversationTurn({
        sessionId: "session-v12",
        prompt: "请安排一批子任务并行执行",
        workspaceRootPath: workspaceRoot,
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");

      await waitForCondition(async () => {
        const summary = await readSummary(stateDirectory, turn.missionIdentifier);
        return summary["status"] === "done";
      }, "主回合 done");

      // 子任务已正常派发（missions 里出现带指定子任务描述的子 mission）。
      await waitForCondition(async () => {
        const ids = await fs.readdir(path.join(stateDirectory, "missions"));
        for (const id of ids) {
          if (id === turn.missionIdentifier) continue;
          const summary = await readSummary(stateDirectory, id).catch(() => null);
          if (summary !== null && String(summary["prompt"]).includes("RETRY_VALID_CHILD")) return true;
        }
        return false;
      }, "纠偏合法后子任务正常派发");

      expect(mainCalls).toBe(2);
      const parentHistory = await fs.readFile(
        path.join(stateDirectory, "run-history", turn.missionIdentifier + ".json"),
        "utf8",
      );
      expect(parentHistory).toContain("[委派纠偏]");
      expect(parentHistory).toContain("已安排 1 个任务组");
      // 纠偏提示本身不作为给用户的回复落盘（最终正文 model-note 为派发汇报）。
      const historyDoc = JSON.parse(parentHistory) as {
        segments: Array<{ events: Array<{ kind: string; payloadJson: string }> }>;
      };
      const noteTexts = historyDoc.segments
        .flatMap((segment) => segment.events)
        .filter((event) => event.kind === "model-note")
        .map((event) => (JSON.parse(event.payloadJson) as { text: string }).text);
      expect(noteTexts.some((text) => text.startsWith("[委派纠偏]"))).toBe(true);
      expect(noteTexts.some((text) => text.startsWith("已安排 1 个任务组"))).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("同步：首次 invalid + 重跑仍 invalid ⇒ 按普通回复落盘（不无限重跑、无纠偏假气泡）；非委派普通文本不重跑", async () => {
    const stateDirectory = await makeTempDir("astarray-v12-retry-fail-");
    let mode: "double-invalid" | "non-delegate" = "double-invalid";
    let mainCalls = 0;
    const invalidRetryText = '{"decision":"delegate", broken: [1, 2';
    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        mainCalls += 1;
        if (mode === "non-delegate") {
          return sseText("这只是一段普通回答，没有任何委派结构。");
        }
        if (mainCalls === 1) {
          return sseText('{"decision":"delegate","groups":[坏内容]}');
        }
        return sseText(invalidRetryText);
      }
      return sseText(completionMarkerText());
    });
    const facade = await createAssistFacade(stateDirectory, server.endpoint);
    try {
      const result = await facade.submitConversationTurn({
        sessionId: "session-v12",
        prompt: "同步处理请求一号",
        conversationIdentifier: "conv-retry-fail",
        targetAgentHierarchyLevel: 1,
      });
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");
      expect(result.replyText).toBe(invalidRetryText);
      // 首次 + 最多一次纠偏重跑 = 恰好 2 次主模型调用（不反复重试）。
      expect(mainCalls).toBe(2);

      const summary = await readSummary(stateDirectory, result.missionIdentifier);
      expect(summary["status"]).toBe("done");
      expect(summary["targetAgentInstanceIdentifier"]).toBeUndefined();

      const historyRaw = await fs.readFile(
        path.join(stateDirectory, "run-history", result.missionIdentifier + ".json"),
        "utf8",
      );
      expect(historyRaw).toContain("[委派纠偏]");
      const historyDoc = JSON.parse(historyRaw) as {
        segments: Array<{ events: Array<{ kind: string; payloadJson: string }> }>;
      };
      const notes = historyDoc.segments
        .flatMap((segment) => segment.events)
        .filter((event) => event.kind === "model-note")
        .map((event) => JSON.parse(event.payloadJson) as { text: string; interim?: boolean });
      // 用户最终正文只有普通回复；纠偏诊断仅作为带 [ 前缀的非升格条目存在。
      const finalBubbles = notes.filter((note) => !note.text.startsWith("["));
      expect(finalBubbles.map((note) => note.text)).toEqual([invalidRetryText]);
      expect(notes.some((note) => note.text.startsWith("[委派纠偏]"))).toBe(true);

      // 非委派普通文本：不触发纠偏重跑（只调 1 次主模型）。
      mode = "non-delegate";
      const plain = await facade.submitConversationTurn({
        sessionId: "session-v12",
        prompt: "同步处理请求二号",
        conversationIdentifier: "conv-non-delegate",
        targetAgentHierarchyLevel: 1,
      });
      expect(plain.kind).toBe("reply");
      if (plain.kind !== "reply") throw new Error("expected reply");
      expect(plain.replyText).toBe("这只是一段普通回答，没有任何委派结构。");
      expect(mainCalls).toBe(3);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
