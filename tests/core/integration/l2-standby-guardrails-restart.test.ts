/**
 * 段 3 护栏与重启补扫验证：扇出上限（MAX_ACTIVE_CHILD_AGENTS_PER_AGENT）、L4 深度护栏、待命/验收链接重启恢复与补上卷。
 * 本地 loopback 假 HTTP Provider，无外网。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { MissionRelationIndexStore } from "../../../packages/core/src/orchestration/mission-relation-index.js";
import { MAX_ACTIVE_CHILD_AGENTS_PER_AGENT } from "../../../packages/core/src/orchestration/mission-orchestrator.js";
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
      taskExecutionId: "task-exec:seg3",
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
    statusPollIntervalMilliseconds: 10,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-seg3", mode: "assist" });
  return facade;
}

async function registerChainProfiles(
  stateDirectory: string,
  chain: Array<{ id: string; level: number; parentId: string | null }>,
): Promise<void> {
  const profileRegistry = new AgentProfileRegistry({ stateDirectory });
  const creationRegistry = new AgentCreationRegistry({ stateDirectory });
  for (const item of chain) {
    await profileRegistry.register({
      agentInstanceIdentifier: item.id,
      projectIdentifier: null,
      displayName: `Agent L${item.level} ${item.id}`,
      hierarchyLevel: item.level,
      parentAgentInstanceIdentifier: item.parentId,
      modelIdentifier: null,
    });
    await creationRegistry.registerCreatedAgent({
      agentInstanceId: item.id,
      createdByAgentInstanceId: item.parentId,
    });
  }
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

async function readModelNotes(stateDirectory: string, missionId: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(path.join(stateDirectory, "run-history", missionId + ".json"), "utf8");
    const parsed = JSON.parse(raw) as {
      segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }>;
    };
    const notes: string[] = [];
    for (const event of (parsed.segments ?? []).flatMap((s) => s.events ?? [])) {
      if (event.kind !== "model-note" || typeof event.payloadJson !== "string") continue;
      const payload = JSON.parse(event.payloadJson) as { text?: unknown };
      if (typeof payload.text === "string") notes.push(payload.text);
    }
    return notes;
  } catch {
    return [];
  }
}

async function findReviewIdsForWaiting(stateDirectory: string, waitingId: string): Promise<string[]> {
  const ids = await fs.readdir(path.join(stateDirectory, "missions")).catch(() => [] as string[]);
  const found: string[] = [];
  for (const id of ids) {
    const summary = await readSummary(stateDirectory, id);
    if (typeof summary?.["prompt"] === "string" && summary["prompt"].includes(`原任务 ${waitingId}`)) {
      found.push(id);
    }
  }
  return found;
}

function getControllerInternals(facade: AstarrayApplicationFacade): {
  delegatedChildMissionIdentifiers: Map<string, Set<string>>;
  activeOrchestrators: Map<string, { scheduler: unknown }>;
} {
  return (
    facade as unknown as {
      runtime: {
        controller: {
          delegatedChildMissionIdentifiers: Map<string, Set<string>>;
          activeOrchestrators: Map<string, { scheduler: unknown }>;
        };
      };
    }
  ).runtime.controller;
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

describe("段 3：扇出上限护栏", () => {
  it(`默认上限常量为 ${MAX_ACTIVE_CHILD_AGENTS_PER_AGENT}，按已有活跃子级计数超限整批拒绝且不建子任务、边界值放行`, async () => {
    expect(MAX_ACTIVE_CHILD_AGENTS_PER_AGENT).toBe(8);
    const stateDirectory = await makeTempDir("astarray-seg3-fanout-state-");
    const l2Id = "l2-seg3-fanout";
    const childrenGate = deferred();
    let l2CallIndex = 0;
    let l2MissionId = "";
    const l2Bodies: string[] = [];
    const childCountAtCall: number[] = [];

    const makeSpawnTasks = (count: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => ({
        description: `${prefix}_${i + 1} 执行任务`,
        displayName: `${prefix}组${i + 1}`,
        allowedToolNames: ["readFile"],
      }));

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2") && body.includes("FANOUT_PARENT_TASK")) {
        l2Bodies.push(body);
        const currentCall = l2CallIndex;
        l2CallIndex += 1;
        childCountAtCall.push(
          l2MissionId === ""
            ? 0
            : (getControllerInternals(facade).delegatedChildMissionIdentifiers.get(l2MissionId)?.size ?? 0),
        );
        if (currentCall === 0) {
          return sseToolCall("agent_spawn", { tasks: makeSpawnTasks(2, "BATCH_A") }, "fanout-call-0");
        }
        if (currentCall === 1) {
          return sseToolCall("agent_spawn", { tasks: makeSpawnTasks(7, "BATCH_B") }, "fanout-call-1");
        }
        if (currentCall === 2) {
          return sseToolCall("agent_spawn", { tasks: makeSpawnTasks(6, "BATCH_C") }, "fanout-call-2");
        }
        return sseText(completionMarker());
      }
      await childrenGate.promise;
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      await registerChainProfiles(stateDirectory, [
        { id: l1Id, level: 1, parentId: null },
        { id: l2Id, level: 2, parentId: l1Id },
      ]);

      const submitted = await facade.submitTask({
        sessionId: "session-seg3",
        taskIdentifier: "seg3-fanout-parent",
        prompt: "FANOUT_PARENT_TASK 扇出护栏测试任务",
        targetAgentInstanceIdentifier: l2Id,
      });
      l2MissionId = submitted.missionIdentifier!;

      await waitForCondition(() => l2CallIndex >= 4, "L2 四轮模型请求全部完成（含一次扇出拒绝后循环继续）");

      // 各次请求发出前的已绑定子 mission 数：首批发 2 前为 0；7 连发被拒前为 2、被拒后仍 2；再放行 6 个后为 8
      expect(childCountAtCall.slice(0, 4)).toEqual([0, 2, 2, 8]);
      expect(l2Bodies).toHaveLength(4);
      // 第 3 次 L2 请求体里带着第 2 次 7 连发被整批拒绝的工具结果
      expect(l2Bodies[2]).toContain("delegation-fanout-limit");
      expect(l2Bodies[2]).toContain("当前活跃子级数 2");
      expect(l2Bodies[2]).toContain("上限 8");
      expect(l2Bodies[2]).toContain("已整批拒绝派发");
      expect(l2Bodies[3]).toContain("missionIdentifiers");
    } finally {
      childrenGate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("段 3：委派树深度护栏核验（L4 不得再建）", () => {
  it("L4 工具面不含委托三件套，且即便直调 delegationPort 也被深度上限拒绝且不建子 mission", async () => {
    const stateDirectory = await makeTempDir("astarray-seg3-depth-state-");
    const l4Gate = deferred();
    let l4RequestBody = "";

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L4")) {
        l4RequestBody = body;
        await l4Gate.promise;
      }
      return sseText(completionMarker());
    });
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      const l2Id = "l2-depth-a";
      const l3Id = "l3-depth-a";
      const l4Id = "l4-depth-a";
      await registerChainProfiles(stateDirectory, [
        { id: l1Id, level: 1, parentId: null },
        { id: l2Id, level: 2, parentId: l1Id },
        { id: l3Id, level: 3, parentId: l2Id },
        { id: l4Id, level: 4, parentId: l3Id },
      ]);

      const submitted = await facade.submitTask({
        sessionId: "session-seg3",
        taskIdentifier: "seg3-l4-depth",
        prompt: "L4_DEPTH_TASK 四级执行边界验证",
        targetAgentInstanceIdentifier: l4Id,
        allowedToolNames: ["readFile"],
      });
      const l4MissionId = submitted.missionIdentifier!;
      await waitForCondition(() => l4RequestBody !== "", "L4 Worker 请求已发出且被挂起");

      const parsedTools = (JSON.parse(l4RequestBody) as { tools?: Array<{ function?: { name?: string } }> }).tools ?? [];
      const toolNames = parsedTools.map((t) => t.function?.name);
      expect(toolNames).not.toContain("agent_spawn");
      expect(toolNames).not.toContain("agent_delegate");
      expect(toolNames).not.toContain("agent_manage");

      const internals = getControllerInternals(facade);
      const active = internals.activeOrchestrators.get(l4MissionId);
      expect(active).toBeDefined();
      const delegationPort = (active!.scheduler as unknown as {
        options: {
          delegationPort?: {
            delegate(input: {
              spawn?: boolean;
              tasks: ReadonlyArray<{ description: string; displayName?: string }>;
            }): Promise<unknown>;
          };
        };
      }).options.delegationPort;
      expect(delegationPort).toBeDefined();

      await expect(
        delegationPort!.delegate({ spawn: true, tasks: [{ description: "L4 越级创建 L5", displayName: "五级" }] }),
      ).rejects.toThrow(/委派链最深四级/);

      expect(internals.delegatedChildMissionIdentifiers.get(l4MissionId)?.size ?? 0).toBe(0);
    } finally {
      l4Gate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("段 3：重启补扫与待命/验收链接恢复核验", () => {
  it("重建 facade 复用磁盘状态：纯待命保持 running、链接恢复不重复唤醒在跑验收、已终态验收补上卷、漏报唤醒补投", async () => {
    const stateDirectory = await makeTempDir("astarray-seg3-restart-state-");
    const workspaceRoot = await makeTempDir("astarray-seg3-restart-ws-");
    const l2Id = "l2-seg3-restart";

    const server = await startFakeProvider((body) => {
      return sseText(completionMarker());
      void body;
    });

    const facade1 = await createFacade(stateDirectory, server.endpoint);
    let l1MainId = "";
    try {
      l1MainId = (facade1 as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      await registerChainProfiles(stateDirectory, [
        { id: l1MainId, level: 1, parentId: null },
        { id: l2Id, level: 2, parentId: l1MainId },
      ]);
    } finally {
      await facade1.shutdown().catch(() => undefined);
    }

    const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
    const t0 = "2026-12-24T01:00:00.000Z";
    const t1 = "2026-12-24T01:05:00.000Z";
    const writeSummary = async (
      missionId: string,
      overrides: Record<string, unknown>,
    ): Promise<void> => {
      const dir = path.join(stateDirectory, "missions", missionId);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(
        path.join(dir, "summary.json"),
        JSON.stringify(
          {
            schemaVersion: 1,
            missionId,
            mode: "assist",
            prompt: "段3重启种子任务 " + missionId,
            createdAtIso: t0,
            status: "running",
            statusUpdatedAtIso: t0,
            taskPlanningOutcome: "legacy-single-node",
            ...overrides,
          },
          null,
          2,
        ),
        "utf8",
      );
    };
    const delegatedParentOverrides = (label: string): Record<string, unknown> => ({
      origin: { kind: "agent-delegation", agentInstanceId: l1MainId },
      projectIdentifier: "project-seg3-restart",
      conversationIdentifier: "conv-seg3-restart",
      workspaceRootPath: workspaceRoot,
      targetAgentInstanceIdentifier: l2Id,
      responsibleSecondaryAgentInstanceId: l2Id,
      prompt: label,
    });

    // 1) 漏报唤醒：子任务已 done，重启后补投验收并上卷 done
    await writeSummary("w-missed", delegatedParentOverrides("w-missed"));
    await writeSummary("c-missed", { status: "done", origin: { kind: "agent-delegation", agentInstanceId: l2Id } });
    await relationStore.upsert({ missionIdentifier: "c-missed", parentMissionIdentifier: "w-missed" });

    // 2) 纯待命仍 running：子任务仍 running，重启后不得误标终态也不得唤醒验收
    await writeSummary("w-still", delegatedParentOverrides("w-still"));
    await writeSummary("c-still", { status: "running", origin: { kind: "agent-delegation", agentInstanceId: l2Id } });
    await relationStore.upsert({ missionIdentifier: "c-still", parentMissionIdentifier: "w-still" });

    // 3) 已终态验收回合补上卷：链接在关系索引，原任务 running 而验收回合已 done
    await writeSummary("w-rolled", delegatedParentOverrides("w-rolled"));
    await writeSummary("c-rolled", {
      createdAtIso: t0,
      status: "done",
      origin: { kind: "agent-delegation", agentInstanceId: l2Id },
    });
    await relationStore.upsert({ missionIdentifier: "c-rolled", parentMissionIdentifier: "w-rolled" });
    await writeSummary("r-done", {
      createdAtIso: t1,
      status: "done",
      origin: { kind: "user" },
      targetAgentInstanceIdentifier: l2Id,
      prompt: `你此前交办的任务组（原任务 w-rolled）的子任务已全部到达终态（第 1 轮验收）：验收结论通过`,
    });
    await relationStore.upsert({
      missionIdentifier: "r-done",
      rollupWaitingMissionIdentifier: "w-rolled",
    });
    await relationStore.upsert({ missionIdentifier: "w-rolled", acceptanceReviewRound: 1 });

    // 4) 在跑验收链接恢复：验收回合 summary 仍 running 且关系索引已链接 ⇒ 重启补扫不得再投第二个验收
    await writeSummary("w-inflight", delegatedParentOverrides("w-inflight"));
    await writeSummary("c-inflight", { status: "done", origin: { kind: "agent-delegation", agentInstanceId: l2Id } });
    await relationStore.upsert({ missionIdentifier: "c-inflight", parentMissionIdentifier: "w-inflight" });
    await writeSummary("r-running", {
      createdAtIso: t1,
      status: "running",
      origin: { kind: "user" },
      targetAgentInstanceIdentifier: l2Id,
      prompt: `你此前交办的任务组（原任务 w-inflight）的子任务已全部到达终态（第 1 轮验收）：执行中`,
    });
    await relationStore.upsert({
      missionIdentifier: "r-running",
      rollupWaitingMissionIdentifier: "w-inflight",
    });
    await relationStore.upsert({ missionIdentifier: "w-inflight", acceptanceReviewRound: 1 });

    const facade2 = await createFacade(stateDirectory, server.endpoint);
    try {
      // 已终态验收补上卷 + 漏报唤醒补投后完成上卷
      await waitForCondition(
        async () =>
          (await readSummary(stateDirectory, "w-rolled"))?.["status"] === "done" &&
          (await readSummary(stateDirectory, "w-missed"))?.["status"] === "done",
        "补上卷与漏报补投完成上卷",
      );

      // 纯待命 mission 重启后仍保持 running
      expect((await readSummary(stateDirectory, "w-still"))?.["status"]).toBe("running");
      expect(await findReviewIdsForWaiting(stateDirectory, "w-still")).toHaveLength(0);

      // 漏报补投的验收回合身份正确且验收链接已持久化
      const missedReviews = await findReviewIdsForWaiting(stateDirectory, "w-missed");
      expect(missedReviews).toHaveLength(1);
      expect((await readSummary(stateDirectory, missedReviews[0]!))?.["targetAgentInstanceIdentifier"]).toBe(l2Id);
      const missedRelation = await new MissionRelationIndexStore({ baseDirectory: stateDirectory }).read("w-missed");
      expect(missedRelation?.acceptanceReviewRound).toBe(1);

      // 上卷 note 落在原任务 run-history
      const rolledNotes = await readModelNotes(stateDirectory, "w-rolled");
      expect(rolledNotes.some((n) => n.includes("[验收上卷]"))).toBe(true);

      // 在跑验收不因重启补扫重复建第二个验收 mission（r-running 若被启动恢复继续跑完则自然上卷，也不能出现第二个验收）
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(await findReviewIdsForWaiting(stateDirectory, "w-inflight")).toHaveLength(1);
    } finally {
      await facade2.shutdown().catch(() => undefined);
    }
  });
});
