/**
 * V13-FIX-CORE 集成测试（A1/A2/B/C，本地 loopback 假 Provider + 本地注册表/窗口存储，无外网）。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import type { PublicAstarrayEvent } from "../../../packages/core/src/public-sdk-types.js";
import { CollaborationInboxStore } from "../../../packages/core/src/orchestration/collaboration-inbox-store.js";
import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import { MissionRelationIndexStore } from "../../../packages/core/src/orchestration/mission-relation-index.js";
import type { MissionManager } from "../../../packages/core/src/orchestration/mission-manager.js";
import type { AgentRuntime } from "../../../packages/core/src/core/types.js";
import type { AgentEvent } from "../../../packages/core/src/core/events.js";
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
      taskExecutionId: "task-exec:v13",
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

async function createFacade(
  stateDirectory: string,
  endpoint: string,
  extraOptions: Record<string, unknown> = {},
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
    ...extraOptions,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-v13", mode: "assist" });
  return facade;
}

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 25_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe("A1：主回合终态发 main-turn-finished 公开事件", () => {
  it("异步主回合 done 与 blocked 各发一次 main-turn-finished，字段齐全且订阅方可据此读到回复/失败历史", async () => {
    const stateDirectory = await makeTempDir("astarray-v13-a1-");
    let failNext = false;
    const server = await startFakeProvider(() =>
      failNext ? sseText("   ") : sseText("主回合正常回答"),
    );
    const facade = await createFacade(stateDirectory, server.endpoint);
    const received: PublicAstarrayEvent[] = [];
    const subscription = facade.subscribe((event) => {
      if (event.eventType === "main-turn-finished") received.push(event);
    });
    try {
      const okTurn = await facade.submitConversationTurn({
        sessionId: "session-v13",
        prompt: "先问一个正常问题",
        conversationIdentifier: "conv-a1-ok",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (okTurn.kind !== "accepted") throw new Error("expected accepted");
      await waitForCondition(
        () => received.some((event) => event.eventType === "main-turn-finished" && event.missionIdentifier === okTurn.missionIdentifier),
        "done 事件到达",
      );
      const doneEvents = received.filter(
        (event) => event.eventType === "main-turn-finished" && event.missionIdentifier === okTurn.missionIdentifier,
      );
      expect(doneEvents).toHaveLength(1);
      expect(doneEvents[0]).toMatchObject({
        eventType: "main-turn-finished",
        missionIdentifier: okTurn.missionIdentifier,
        status: "done",
        revision: expect.any(Number) as unknown as number,
        idempotencyId: expect.any(String) as unknown as string,
      });
      expect(typeof (doneEvents[0] as { idempotencyId: string }).idempotencyId).toBe("string");
      expect((doneEvents[0] as { idempotencyId: string }).idempotencyId.length).toBeGreaterThan(0);
      // 事件发出时 run-history 已可读到回复正文（先落历史再发终态事件）。
      const okHistory = await fs.readFile(
        path.join(stateDirectory, "run-history", okTurn.missionIdentifier + ".json"),
        "utf8",
      );
      expect(okHistory).toContain("主回合正常回答");

      failNext = true;
      const badTurn = await facade.submitConversationTurn({
        sessionId: "session-v13",
        prompt: "再问一个会失败的问题",
        conversationIdentifier: "conv-a1-bad",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (badTurn.kind !== "accepted") throw new Error("expected accepted");
      await waitForCondition(
        () =>
          received.some(
            (event) =>
              event.eventType === "main-turn-finished" &&
              event.missionIdentifier === badTurn.missionIdentifier &&
              event.status === "blocked",
          ),
        "blocked 事件到达",
      );
      const badEvents = received.filter(
        (event) => event.eventType === "main-turn-finished" && event.missionIdentifier === badTurn.missionIdentifier,
      );
      expect(badEvents).toHaveLength(1);
      expect(badEvents[0]).toMatchObject({ status: "blocked" });
    } finally {
      subscription.unsubscribe();
      await facade.shutdown().catch(() => undefined);
    }
  });
});


describe("A2：汇总 mainAgentInstanceIdentifier 回退父 summary 的 targetAgentInstanceIdentifier", () => {
  it("内存 profile Map 无父信封记录时取父 summary.targetAgentInstanceIdentifier，port 与 relation 落盘都用真实值", async () => {
    const stateDirectory = await makeTempDir("astarray-v13-a2-");
    const portEvents: Array<{ mainAgentInstanceIdentifier: string | null }> = [];
    const stubRuntime: AgentRuntime = {
      async *run(): AsyncIterable<AgentEvent> {
        yield { kind: "runFinished", agentId: "w", reason: "success", detail: "完成" };
      },
    };
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      concurrency: 1,
      failureThreshold: 1,
      maxLoopIterations: 3,
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      mainAgentInstanceId: "main-agent-default",
      streamOutput: () => {},
      workerRuntimeFactory: () => stubRuntime,
      onMainAgentTurnChildrenAllTerminal: async (event) => {
        portEvents.push({ mainAgentInstanceIdentifier: event.mainAgentInstanceIdentifier });
      },
    });
    try {
      const missionManager = (
        runtime.controller as unknown as { options: { missionManager: MissionManager } }
      ).options.missionManager;
      await missionManager.createMission({
        missionId: "parent-a2",
        mode: "assist",
        prompt: "父主回合信封",
        taskNodes: [
          {
            id: "P-1",
            description: "父任务",
            dependsOn: [],
            taskType: "data",
            toolNames: [],
            assignedAgentId: null,
            status: "pending",
            resultLocation: null,
          },
        ],
        origin: { kind: "user" },
      });
      // 模拟 V12 beginMainAgentTurnMission 写入的 summary.json（带 target，且未进 controller 内存 Map）。
      const parentSummaryPath = path.join(stateDirectory, "missions", "parent-a2", "summary.json");
      const rawSummary = JSON.parse(await fs.readFile(parentSummaryPath, "utf8")) as Record<string, unknown>;
      rawSummary["targetAgentInstanceIdentifier"] = "agent-real-main-a2";
      await fs.writeFile(parentSummaryPath, JSON.stringify(rawSummary, null, 2), "utf8");

      for (const childId of ["c-a2-1", "c-a2-2"]) {
        await missionManager.createMission({
          missionId: childId,
          mode: "assist",
          prompt: "子任务 " + childId,
          taskNodes: [
            {
              id: "T-1",
              description: "子任务",
              dependsOn: [],
              taskType: "data",
              toolNames: [],
              assignedAgentId: null,
              status: "pending",
              resultLocation: null,
            },
          ],
          origin: { kind: "agent-delegation" },
        });
        await missionManager.updateMissionStatus(childId, "blocked");
      }

      await runtime.controller.registerDelegatedChildrenAndCheckSummary("parent-a2", ["c-a2-1", "c-a2-2"]);
      expect(portEvents).toHaveLength(1);
      expect(portEvents[0]!.mainAgentInstanceIdentifier).toBe("agent-real-main-a2");

      const parentRelation = await new MissionRelationIndexStore({ baseDirectory: stateDirectory }).read("parent-a2");
      expect(parentRelation?.mainAgentInstanceIdentifier).toBe("agent-real-main-a2");
      expect(parentRelation?.completionSummaryDeliveredAtIso).not.toBeNull();
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });
});

describe("B：centralTaskContextProvider seed 带边界（0 工具任务不落 closure 也有边界）", () => {
  it("Worker 0 次工具调用且最终 blocked：central task 节点仍带 assignedFileList 与 executionPath", async () => {
    const stateDirectory = await makeTempDir("astarray-v13-b-state-");
    const workspaceRoot = await makeTempDir("astarray-v13-b-ws-");
    // 模型只输出普通文本、从不调任何工具也不给完成事件 → 永走不到 closure 工具种子回填。
    const server = await startFakeProvider(() => sseText("只说不做，不调工具"));

    const facade = await createFacade(stateDirectory, server.endpoint, {
      isConversationMode: false,
    });
    try {
      const submitted = await facade.submitTask({
        sessionId: "session-v13",
        taskIdentifier: "b-zero-tool-task",
        prompt: "带边界但不调工具的任务 B-ZERO-MARKER",
        workspaceRootPath: workspaceRoot,
        assignedFileList: ["docs/bound-file.md", "docs/bound-dir"],
        executionPath: "docs",
      } as Parameters<typeof facade.submitTask>[0]);
      expect(submitted.missionIdentifier).not.toBeNull();
      const missionId = submitted.missionIdentifier!;

      const findNode = async () => {
        const root = path.join(stateDirectory, "central-tasks");
        const walk = async (dir: string): Promise<Record<string, unknown> | null> => {
          const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
          for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              const found = await walk(full);
              if (found !== null) return found;
            } else if (entry.name === "state.json") {
              const doc = JSON.parse(await fs.readFile(full, "utf8")) as {
                nodes?: Array<Record<string, unknown>>;
              };
              const matched = (doc.nodes ?? []).find((node) => node["taskId"] === "T-001");
              if (matched !== undefined) return matched;
            }
          }
          return null;
        };
        return walk(root);
      };

      await waitForCondition(async () => (await findNode()) !== null, "central task 节点已播种");
      const node = await findNode();
      expect(node).not.toBeNull();
      // 边界字段直接来自 contextProvider 预播种（不依赖工具 closure 回填）。
      expect(node!["assignedFileList"]).toEqual(["docs/bound-file.md", "docs/bound-dir"]);
      expect(node!["executionPath"]).toBe("docs");

      // 确认任务确实 0 工具最终 blocked（证明不是回填路径救的）。
      await waitForCondition(async () => {
        const summary = JSON.parse(
          await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
        ) as { status: string };
        return summary.status === "blocked";
      }, "0 工具任务最终 blocked");
      expect(server.bodies.every((body) => !body.includes('"role":"tool"'))).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});


describe("C：指令窗口满排队→出队快照恢复（不丢项目/来源/责任/边界/会话/目标身份）", () => {
  it("窗口满后 queued 任务出队创建 mission：保留 projectIdentifier/agent-delegation/responsible/边界/conversation/L3 目标身份", async () => {
    const stateDirectory = await makeTempDir("astarray-v13-c-state-");
    const workspaceRoot = await makeTempDir("astarray-v13-c-ws-");
    const server = await startFakeProvider(() => sseText(completionMarkerText()));
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "l1-q-owner",
        projectIdentifier: "project-q-snap",
        displayName: "主 Agent L1",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "l2-q-owner",
        projectIdentifier: "project-q-snap",
        displayName: "上级 L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "l1-q-owner",
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "l3-q-target",
        projectIdentifier: "project-q-snap",
        displayName: "目标三级专员",
        hierarchyLevel: 3,
        parentAgentInstanceIdentifier: "l2-q-owner",
      });
      await new (await import("../../../packages/core/src/orchestration/agent-parent-binding-store.js")).AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "l3-q-target",
        createdByAgentInstanceId: "l2-q-owner",
      });

      // 预填真实指令窗口直到再投一条返回 queued（窗口确实已满）。
      const windowStore = await (
        facade as unknown as {
          getInstructionWindowStore: () => Promise<{
            admitInstruction: (input: {
              instructionIdentifier: string;
              instructionRevision: number;
              sourceKind: "user";
              instructionText: string;
              projectIdentifier: string;
              sessionIdentifier: string;
              idempotencyKey: string;
            }) => Promise<{ outcome: string }>;
          }>;
        }
      ).getInstructionWindowStore();
      let windowFull = false;
      for (let index = 1; index <= 64; index += 1) {
        const result = await windowStore.admitInstruction({
          instructionIdentifier: "prefill-window-" + String(index),
          instructionRevision: 1,
          sourceKind: "user",
          instructionText: "预填占位指令 " + String(index),
          projectIdentifier: "project-q-snap",
          sessionIdentifier: "session-v13",
          idempotencyKey: "prefill-idem-" + String(index),
        });
        if (result.outcome === "queued") {
          windowFull = true;
          break;
        }
      }
      expect(windowFull).toBe(true);

      const queued = await facade.submitTask({
        sessionId: "session-v13",
        taskIdentifier: "task-c-snapshot-queued",
        prompt: "QUEUED_SNAPSHOT_MARKER 排队任务正文",
        projectIdentifier: "project-q-snap",
        conversationIdentifier: "conv-q-snap-special",
        workspaceRootPath: workspaceRoot,
        origin: { kind: "agent-delegation", agentInstanceId: "l2-q-owner" },
        responsibleSecondaryAgentInstanceId: "l2-q-snap-responsible",
        assignedFileList: ["docs/q-snap/a.md", "docs/q-snap/b"],
        executionPath: "docs/q-snap",
        targetAgentInstanceIdentifier: "l3-q-target",
        allowedToolNames: ["readFile"],
        thinkingIntensity: "deep",
      });
      expect(queued.status).toBe("queued");

      // 窗口槽位回执释放不必跑别的任务：直接触发门面真实 dispatchNextQueuedTask 补位路径。
      await (
        facade as unknown as { dispatchNextQueuedTask: () => Promise<void> }
      ).dispatchNextQueuedTask();

      const taskAfter = await facade.queryTask({
        sessionId: "session-v13",
        taskIdentifier: "task-c-snapshot-queued",
      });
      expect(taskAfter.status).not.toBe("queued");
      expect(taskAfter.missionIdentifier).not.toBeNull();
      const missionId = taskAfter.missionIdentifier!;

      const summary = await fs.readFile(
        path.join(stateDirectory, "missions", missionId, "summary.json"),
        "utf8",
      ).then((raw) => JSON.parse(raw) as Record<string, unknown>);
      expect(summary["projectIdentifier"]).toBe("project-q-snap");
      expect(summary["origin"]).toEqual({ kind: "agent-delegation", agentInstanceId: "l2-q-owner" });
      expect(summary["conversationIdentifier"]).toBe("conv-q-snap-special");
      expect(summary["responsibleSecondaryAgentInstanceId"]).toBe("l2-q-snap-responsible");

      // 边界字段落 central task 节点（含 B 的预播种，直接查该内容对应节点）。
      await waitForCondition(async () => {
        const centralRoot = path.join(stateDirectory, "central-tasks");
        const walk = async (dir: string): Promise<boolean> => {
          const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
          for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              if (await walk(full)) return true;
            } else if (entry.name === "state.json") {
              const text = await fs.readFile(full, "utf8");
              if (
                text.includes("QUEUED_SNAPSHOT_MARKER") &&
                text.includes("docs/q-snap/a.md") &&
                text.includes('"executionPath": "docs/q-snap"')
              ) {
                return true;
              }
            }
          }
          return false;
        };
        return walk(centralRoot);
      }, "出队任务 central task 节点带 assignedFileList 与 executionPath");

      // 目标身份：Worker 请求以 l3-q-target 的显示名与层级 L3 执行。
      await waitForCondition(
        () =>
          server.bodies.some((body) => {
            const sys = getSystemContent(body);
            return sys.includes("目标三级专员") && sys.includes("层级 L3");
          }),
        "出队任务 Worker 带目标 L3 身份档案执行",
      );
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
