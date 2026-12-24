/**
 * V15 闭环断链修复集成测试：
 * 1a controlPlane 直入跳过窗口排队同步拿 mission id；1b queued 意图快照+磁盘持久化与补位补登链接；
 * 1c 链接落盘失败 streamOutput 告警；2 验收回合工具面剔除 taskSequenceStatus。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { MissionRelationIndexStore } from "../../../packages/core/src/orchestration/mission-relation-index.js";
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

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolveFn: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: () => resolveFn() };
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

function completionMarker(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:v15-fix",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

function getToolNames(body: string): string[] {
  const parsed = JSON.parse(body) as { tools?: Array<{ function?: { name?: unknown } }> };
  return (parsed.tools ?? [])
    .map((tool) => tool.function?.name)
    .filter((name): name is string => typeof name === "string");
}

async function startFakeProvider(
  handler: (body: string) => string | Promise<string>,
): Promise<{ endpoint: string; bodies: string[] }> {
  const bodies: string[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += String(chunk)));
    request.on("end", () => {
      bodies.push(raw);
      void Promise.resolve()
        .then(() => handler(raw))
        .then((sse) => {
          response.writeHead(200, { "content-type": "text/event-stream" });
          response.end(sse);
        })
        .catch(() => {
          response.writeHead(500);
          response.end("handler-error");
        });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return { endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions", bodies };
}

async function createFacade(stateDirectory: string, endpoint: string): Promise<AstarrayApplicationFacade> {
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
      requestTimeoutMilliseconds: 15_000,
    },
    statusPollIntervalMilliseconds: 20,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-v15", mode: "assist" });
  return facade;
}

async function setupL2(stateDirectory: string, facade: AstarrayApplicationFacade, l2Id: string): Promise<string> {
  const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
  const profileRegistry = (
    await import("../../../packages/core/src/orchestration/agent-profile-registry.js")
  ).AgentProfileRegistry;
  await new profileRegistry({ stateDirectory }).register({
    agentInstanceIdentifier: l1Id,
    projectIdentifier: null,
    displayName: "主 Agent",
    hierarchyLevel: 1,
    parentAgentInstanceIdentifier: null,
    modelIdentifier: null,
  });
  await new profileRegistry({ stateDirectory }).register({
    agentInstanceIdentifier: l2Id,
    projectIdentifier: null,
    displayName: "次级",
    hierarchyLevel: 2,
    parentAgentInstanceIdentifier: l1Id,
    modelIdentifier: null,
  });
  const creations = new AgentCreationRegistry({ stateDirectory });
  await creations.registerCreatedAgent({ agentInstanceId: l2Id, createdByAgentInstanceId: l1Id });
  return l1Id;
}

async function readSummary(stateDirectory: string, missionId: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(
      await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
    ) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function findReviewIds(stateDirectory: string): Promise<string[]> {
  const ids = await fs.readdir(path.join(stateDirectory, "missions")).catch(() => [] as string[]);
  const out: string[] = [];
  for (const id of ids) {
    const s = await readSummary(stateDirectory, id);
    if (typeof s?.["prompt"] === "string" && (s["prompt"] as string).includes("请验收产物、决定返工")) out.push(id);
  }
  return out;
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

describe("V15 修复 1a + 2：验收回合控制面直入与工具面剔除序列工具", () => {
  it("指令窗口满时普通任务仍 queued，验收回合 controlPlane 直入同步拿 id 建链接、工具面无 taskSequenceStatus 并正常上卷", async () => {
    const stateDirectory = await makeTempDir("astarray-v15-a-state-");
    const workspaceRoot = await makeTempDir("astarray-v15-a-ws-");
    const l2Id = "l2-v15-a";
    const childGate = deferred();
    let childRequested = false;
    let l2WorkToolNames: string[] = [];
    let reviewToolNames: string[] | null = null;
    let reviewSeenWhileWindowFull = false;
    let facadeRef: AstarrayApplicationFacade | null = null;

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        return sseText(
          JSON.stringify({
            decision: "delegate",
            groups: [
              {
                title: "V15组",
                description: "L2_GROUP_V15 任务组原文",
                targetSecondary: l2Id,
                assignedFileList: ["docs/a.md"],
                executionPath: "docs",
              },
            ],
          }),
        );
      }
      if (body.includes("请验收产物、决定返工")) {
        reviewToolNames = getToolNames(body);
        if (facadeRef !== null) {
          const probe = await facadeRef.queryTask({ sessionId: "session-v15", taskIdentifier: "probe-normal-task" });
          reviewSeenWhileWindowFull = probe.status === "queued" && probe.missionIdentifier === null;
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L2")) {
        if (!body.includes('"role":"tool"')) l2WorkToolNames = getToolNames(body);
        if (!body.includes('"role":"tool"')) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "CHILD_V15_TASK 子任务", displayName: "子级", allowedToolNames: ["readFile"] }] },
            "spawn-v15-a",
          );
        }
        return sseText(completionMarker());
      }
      if (body.includes("CHILD_V15_TASK")) {
        childRequested = true;
        await childGate.promise;
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    facadeRef = facade;
    try {
      await setupL2(stateDirectory, facade, l2Id);
      // 窗口容量设为 1：L2 组 mission 占用唯一窗口槽位，L2 待命期间窗口始终满。
      await facade.updateInstructionWindowCapacity(1);
      const turn = await facade.submitConversationTurn({
        sessionId: "session-v15",
        prompt: "请让 L2 负责这组材料",
        projectIdentifier: "project-v15",
        conversationIdentifier: "conv-v15-a",
        workspaceRootPath: workspaceRoot,
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      void turn.missionIdentifier;

      const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
      let waitingId = "";
      await waitForCondition(async () => {
        const ids = await fs.readdir(path.join(stateDirectory, "missions"));
        for (const id of ids) {
          const s = await readSummary(stateDirectory, id);
          if (s?.["prompt"] === "L2_GROUP_V15 任务组原文" && s["targetAgentInstanceIdentifier"] === l2Id) {
            waitingId = id;
            return true;
          }
        }
        return false;
      }, "L2 mission 已创建");
      void relationStore;

      await waitForCondition(async () => {
        const { promises: fsp } = await import("node:fs");
        try {
          const raw = JSON.parse(await fsp.readFile(path.join(stateDirectory, "run-history", waitingId + ".json"), "utf8"));
          return JSON.stringify(raw).includes("交办待收");
        } catch {
          return false;
        }
      }, "L2 进入待命（窗口仍被 L2 占用）");

      // 对照组：普通任务在无 controlPlane 时仍走窗口准入并排队，同步拿不到 mission id。
      const probe = await facade.submitTask({
        sessionId: "session-v15",
        taskIdentifier: "probe-normal-task",
        prompt: "普通对照探测任务",
      });
      expect(probe.status).toBe("queued");
      expect(probe.missionIdentifier).toBeNull();

      childGate.resolve();

      await waitForCondition(
        async () => (await readSummary(stateDirectory, waitingId))?.["status"] === "done",
        "窗口满下验收直入跑完且原待命任务上卷 done",
      );
      expect(reviewToolNames).not.toBeNull();
      expect(reviewSeenWhileWindowFull).toBe(true);
      // 修复 2：验收回合请求声明的工具列表不含 taskSequenceStatus
      expect(l2WorkToolNames).toContain("taskSequenceStatus");
      expect(reviewToolNames!.includes("taskSequenceStatus")).toBe(false);

      const reviewIds = await findReviewIds(stateDirectory);
      expect(reviewIds).toHaveLength(1);
      const reviewId = reviewIds[0]!;
      const reviewRelation = await new MissionRelationIndexStore({ baseDirectory: stateDirectory }).read(reviewId);
      expect(reviewRelation?.rollupWaitingMissionIdentifier).toBe(waitingId);
      expect((await new MissionRelationIndexStore({ baseDirectory: stateDirectory }).read(waitingId))?.acceptanceReviewRound).toBe(1);
      // 内存链接同样已同步登记（controller 已建立的 rollup 映射在验收结束后仍保留 reviewToWaiting 键）
      const maps = (
        facade as unknown as { runtime: { controller: { reviewToWaitingMissionIdentifiers: Map<string, string> } } }
      ).runtime.controller.reviewToWaitingMissionIdentifiers;
      expect(maps.get(reviewId)).toBe(waitingId);
      void l2WorkToolNames;
    } finally {
      childGate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("V15 修复 1b：普通排队路径的 rollup 意图快照/磁盘持久化与补位补登链接", () => {
  it("无 controlPlane 排队时意图随快照与磁盘持久化；内存快照丢失后补位仍从磁盘恢复意图并登记链接", async () => {
    const stateDirectory = await makeTempDir("astarray-v15-b-state-");
    const l2Id = "l2-v15-b";
    const occupierGate = deferred();

    const server = await startFakeProvider(async (body) => {
      if (body.includes("OCCUPIER_TASK")) {
        await occupierGate.promise;
      }
      return sseText(completionMarker());
    });
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      await setupL2(stateDirectory, facade, l2Id);
      await facade.updateInstructionWindowCapacity(1);

      // 种子一个真实存在的待命 mission summary（origin=agent-delegation 且 running），供链接指向。
      const waitingId = "mission-waiting-seed-v15";
      await fs.mkdir(path.join(stateDirectory, "missions", waitingId), { recursive: true });
      await fs.writeFile(
        path.join(stateDirectory, "missions", waitingId, "summary.json"),
        JSON.stringify({
          schemaVersion: 1,
          missionId: waitingId,
          mode: "assist",
          prompt: "待命的 L2 原任务",
          createdAtIso: new Date().toISOString(),
          status: "running",
          statusUpdatedAtIso: new Date().toISOString(),
          origin: { kind: "agent-delegation", agentInstanceId: "l1" },
          targetAgentInstanceIdentifier: l2Id,
          responsibleSecondaryAgentInstanceId: l2Id,
          taskPlanningOutcome: "legacy-single-node",
        }, null, 2),
        "utf8",
      );

      const occupier = await facade.submitTask({
        sessionId: "session-v15",
        taskIdentifier: "occupier-task-v15",
        prompt: "OCCUPIER_TASK 占窗口任务",
        targetAgentInstanceIdentifier: l2Id,
      });
      expect(occupier.missionIdentifier).not.toBeNull();
      // 确保 occupier 请求已发出（窗口槽已占用且任务仍在跑）。
      await waitForCondition(() => server.bodies.some((b) => b.includes("OCCUPIER_TASK")), "occupier 已发模型请求");

      const queued = await facade.submitTask({
        sessionId: "session-v15",
        taskIdentifier: "queued-review-task-v15",
        prompt: "需要排队兜底链接的验收任务",
        targetAgentInstanceIdentifier: l2Id,
        rollupLinkIntent: { waitingMissionIdentifier: waitingId, reviewRound: 2 },
        excludeToolNames: ["taskSequenceStatus"],
      } as Parameters<typeof facade.submitTask>[0]);
      expect(queued.status).toBe("queued");
      expect(queued.missionIdentifier).toBeNull();

      // 磁盘意图文件已持久化（重启不丢证据）。
      const intentsFile = path.join(stateDirectory, "delegation-rollup-link-intents.json");
      const persisted = JSON.parse(await fs.readFile(intentsFile, "utf8")) as {
        intents: Record<string, { waitingMissionIdentifier: string; reviewRound: number }>;
      };
      expect(persisted.intents["queued-review-task-v15"]).toEqual({
        waitingMissionIdentifier: waitingId,
        reviewRound: 2,
      });

      // 模拟重启/内存丢失：抹掉内存任务记录上的 queuedSubmission 快照，磁盘文件仍在。
      const registry = (facade as unknown as {
        missionTaskRegistry: { findTaskRecord(id: string): { queuedSubmission?: unknown } | undefined };
      }).missionTaskRegistry;
      const record = registry.findTaskRecord("queued-review-task-v15");
      expect(record).toBeDefined();
      delete record!.queuedSubmission;

      // 手动触发补位（dequeue → submitPrompt → handleUserMessage → 控制器统一补登链接）。
      await (facade as unknown as { dispatchNextQueuedTask(): Promise<void> }).dispatchNextQueuedTask();

      const dequeuedRecord = registry.findTaskRecord("queued-review-task-v15") as {
        missionIdentifier: string | null;
        status: string;
      };
      expect(dequeuedRecord.status).toBe("accepted");
      expect(dequeuedRecord.missionIdentifier).not.toBeNull();
      const newMissionId = dequeuedRecord.missionIdentifier!;

      await waitForCondition(
        async () =>
          (await new MissionRelationIndexStore({ baseDirectory: stateDirectory }).read(newMissionId))
            ?.rollupWaitingMissionIdentifier === waitingId,
        "补位后新 mission 的验收链接已写入关系索引",
      );
      expect(
        (
          facade as unknown as {
            runtime: { controller: { reviewToWaitingMissionIdentifiers: Map<string, string> } };
          }
        ).runtime.controller.reviewToWaitingMissionIdentifiers.get(newMissionId),
      ).toBe(waitingId);

      // 意图文件条目补位后已清除；新任务剔除 taskSequenceStatus 若发模型请求也不含它。
      const afterIntents = JSON.parse(await fs.readFile(intentsFile, "utf8")) as {
        intents: Record<string, unknown>;
      };
      expect("queued-review-task-v15" in afterIntents.intents).toBe(false);
    } finally {
      occupierGate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("V15 修复 1c：链接关系索引 upsert 失败告警不静默", () => {
  it("registerReviewMissionLink 内 upsert reject 时发 streamOutput 告警，内存链接仍生效且不抛异常", async () => {
    const stateDirectory = await makeTempDir("astarray-v15-c-state-");
    const server = await startFakeProvider(() => sseText("ok"));
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const controller = (
        facade as unknown as {
          runtime: {
            controller: {
              options: {
                missionRelationIndexStore: { upsert: (...args: unknown[]) => Promise<unknown> };
                streamOutput: (missionId: string | null, text: string) => void;
              };
              registerReviewMissionLink(r: string, w: string, round: number): void;
              reviewToWaitingMissionIdentifiers: Map<string, string>;
            };
          };
        }
      ).runtime.controller;
      const warnings: string[] = [];
      const origStream = controller.options.streamOutput;
      controller.options.streamOutput = (m, text) => {
        if (text.includes("[验收链接]")) warnings.push(text);
        return origStream(m, text);
      };
      const store = controller.options.missionRelationIndexStore;
      const origUpsert = store.upsert.bind(store);
      store.upsert = async () => {
        throw new Error("模拟磁盘只读 upsert 失败");
      };
      try {
        expect(() => controller.registerReviewMissionLink("rev-c-1", "wait-c-1", 3)).not.toThrow();
        expect(controller.reviewToWaitingMissionIdentifiers.get("rev-c-1")).toBe("wait-c-1");
        await waitForCondition(() => warnings.length >= 2, "两条 upsert 失败告警均经 streamOutput 发出");
      } finally {
        store.upsert = origUpsert;
      }
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
