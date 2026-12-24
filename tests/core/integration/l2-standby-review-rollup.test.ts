/**
 * L2→L3 持久链段 2：委派型中间层 mission 待命 → 子任务全终态唤醒属主验收 → 返工/收口上卷 → 轮次耗尽与重启补扫。
 * 全部使用本地 loopback 假 HTTP Provider（支持 async handler 挂起子任务响应以精确控制时序），无外网。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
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
      taskExecutionId: "task-exec:seg2",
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

function hasToolRoleMessage(body: string): boolean {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string }> };
  return (parsed.messages ?? []).some((message) => message.role === "tool");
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
      requestTimeoutMilliseconds: 10_000,
    },
    statusPollIntervalMilliseconds: 10,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-seg2", mode: "assist" });
  return facade;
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
    const raw = await fs.readFile(
      path.join(stateDirectory, "run-history", missionId + ".json"),
      "utf8",
    );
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

async function findMissionIdsByPromptPart(stateDirectory: string, part: string): Promise<string[]> {
  const ids = await fs.readdir(path.join(stateDirectory, "missions")).catch(() => [] as string[]);
  const found: string[] = [];
  for (const id of ids) {
    const summary = await readSummary(stateDirectory, id);
    if (typeof summary?.["prompt"] === "string" && (summary["prompt"] as string).includes(part)) {
      found.push(id);
    }
  }
  return found.sort();
}

async function findMissionsByPromptAll(stateDirectory: string, part: string): Promise<string[]> {
  const matches = await findMissionIdsByPromptPart(stateDirectory, part);
  const result: string[] = [];
  for (const id of matches) {
    const summary = await readSummary(stateDirectory, id);
    if (summary?.["prompt"] !== undefined) {
      const prompt = String(summary["prompt"]);
      if (prompt.includes(part) && prompt.includes("请验收产物、决定返工")) result.push(id);
    }
  }
  return result;
}

function getControllerInternals(facade: AstarrayApplicationFacade): {
  getActiveMissionIds(): string[];
  delegatedChildMissionIdentifiers: Map<string, Set<string>>;
  missionWorkspaceRootPaths: Map<string, string>;
} {
  return (
    facade as unknown as {
      runtime: {
        controller: {
          getActiveMissionIds(): string[];
          delegatedChildMissionIdentifiers: Map<string, Set<string>>;
          missionWorkspaceRootPaths: Map<string, string>;
        };
      };
    }
  ).runtime.controller;
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function setupPersistentL2(facade: AstarrayApplicationFacade, stateDirectory: string, l2Id: string): Promise<string> {
  const l1MainId = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
  const { AgentCreationRegistry } = await import(
    "../../../packages/core/src/orchestration/agent-parent-binding-store.js"
  );
  const creationRegistry = new AgentCreationRegistry({ stateDirectory });
  await facade.registerAgentProfile({
    agentInstanceIdentifier: l1MainId,
    projectIdentifier: "project-seg2",
    displayName: "主 Agent",
    hierarchyLevel: 1,
    parentAgentInstanceIdentifier: null,
  });
  await facade.registerAgentProfile({
    agentInstanceIdentifier: l2Id,
    projectIdentifier: "project-seg2",
    displayName: "次级负责人",
    hierarchyLevel: 2,
    parentAgentInstanceIdentifier: l1MainId,
  });
  await creationRegistry.registerCreatedAgent({ agentInstanceId: l2Id, createdByAgentInstanceId: l1MainId });
  return l1MainId;
}

describe("段 2：待命-唤醒-验收-上卷闭环", () => {
  it("主链：L1→L2 待命（running+停循环+note）→L3 完工→L2 验收（身份/根/会话正确）→无返工上卷 done→L1 汇总唤醒", async () => {
    const stateDirectory = await makeTempDir("astarray-seg2-main-state-");
    const workspaceRoot = await makeTempDir("astarray-seg2-main-ws-");
    const l2Id = "l2-seg2-main";
    const initialL3Gate = deferred();
    let initialL3Requested = false;

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        if (body.includes("的全部子任务已到达终态")) return sseText("L1 最终汇总报告正文");
        return sseText(
          JSON.stringify({
            decision: "delegate",
            groups: [
              {
                title: "L2 主链组",
                description: "L2_GROUP_TASK 主链交办材料",
                targetSecondary: l2Id,
                assignedFileList: ["docs/a.md"],
                executionPath: "docs",
              },
            ],
          }),
        );
      }
      if (body.includes("请验收产物、决定返工")) {
        expect(body).toContain("第 1 轮验收");
        expect(body).toContain("：done");
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L2") && body.includes("L2_GROUP_TASK")) {
        if (!hasToolRoleMessage(body)) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "INITIAL_L3_TASK 初始子任务", displayName: "初始三级", allowedToolNames: ["readFile"] }] },
            "spawn-init-1",
          );
        }
        return sseText(completionMarker());
      }
      if (body.includes("INITIAL_L3_TASK")) {
        initialL3Requested = true;
        await initialL3Gate.promise;
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const l1MainId = await setupPersistentL2(facade, stateDirectory, l2Id);
      const turn = await facade.submitConversationTurn({
        sessionId: "session-seg2",
        prompt: "请把主链材料交给 L2 负责",
        projectIdentifier: "project-seg2",
        conversationIdentifier: "conv-seg2-main",
        workspaceRootPath: workspaceRoot,
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("delegated");
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      const waitingId = turn.childMissionIdentifiers[0]!;

      await waitForCondition(
        async () =>
          initialL3Requested &&
          (await readModelNotes(stateDirectory, waitingId)).some(
            (n) => n.includes("[待命]") && n.includes("交办待收 1 个子任务"),
          ),
        "L2 进入待命并落交办待收 note",
      );

      const midSummary = await readSummary(stateDirectory, waitingId);
      expect(midSummary?.["status"]).toBe("running");
      expect(midSummary?.["origin"]).toEqual({ kind: "agent-delegation", agentInstanceId: l1MainId });
      await waitForCondition(
        () => !getControllerInternals(facade).getActiveMissionIds().includes(waitingId),
        "待命原任务活跃循环已停",
      );
      // 子任务未完成前不得提前触发验收回合
      expect(await findMissionsByPromptAll(stateDirectory, "请验收产物、决定返工")).toHaveLength(0);

      initialL3Gate.resolve();

      await waitForCondition(
        async () => (await readSummary(stateDirectory, waitingId))?.["status"] === "done",
        "验收无返工后原任务上卷为 done",
      );
      const reviewIds = await findMissionIdsByPromptPart(stateDirectory, "请验收产物、决定返工");
      expect(reviewIds).toHaveLength(1);
      const reviewId = reviewIds[0]!;
      const reviewSummary = await readSummary(stateDirectory, reviewId);
      expect(reviewSummary?.["status"]).toBe("done");
      expect(reviewSummary?.["targetAgentInstanceIdentifier"]).toBe(l2Id);
      expect(reviewSummary?.["conversationIdentifier"]).toBe("conv-seg2-main");
      expect(reviewSummary?.["projectIdentifier"]).toBe("project-seg2");
      expect(getControllerInternals(facade).missionWorkspaceRootPaths.get(reviewId)).toBe(workspaceRoot);

      const waitingNotes = await readModelNotes(stateDirectory, waitingId);
      const idxStandby = waitingNotes.findIndex((n) => n.includes("交办待收 1 个子任务"));
      const idxWake = waitingNotes.findIndex((n) => n.includes("[验收唤醒]"));
      const idxRollup = waitingNotes.findIndex((n) => n.includes("[验收上卷]"));
      expect(idxStandby).toBeGreaterThanOrEqual(0);
      expect(idxWake).toBeGreaterThan(idxStandby);
      expect(idxRollup).toBeGreaterThan(idxWake);
      expect(waitingNotes.some((n) => n.includes("[验收上卷]") && n.includes("done"))).toBe(true);

      const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
      expect((await relationStore.read(reviewId))?.rollupWaitingMissionIdentifier).toBe(waitingId);
      expect((await relationStore.read(waitingId))?.acceptanceReviewRound).toBe(1);

      await waitForCondition(
        async () => {
          const summaryMissions = await findMissionIdsByPromptPart(stateDirectory, "你之前派发的任务组");
          if (summaryMissions.length === 0) return false;
          for (const id of summaryMissions) {
            if ((await readSummary(stateDirectory, id))?.["status"] !== "done") continue;
            if ((await readModelNotes(stateDirectory, id)).some((n) => n.includes("L1 最终汇总报告正文"))) return true;
          }
          return false;
        },
        "逐级上卷触发 L1 13.8 汇总并落回复",
      );
    } finally {
      initialL3Gate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("返工链：验收回合再 spawn/delegate ⇒ 新子任务改挂原 mission，原任务保持 running，二轮验收后上卷 done", async () => {
    const stateDirectory = await makeTempDir("astarray-seg2-rework-state-");
    const workspaceRoot = await makeTempDir("astarray-seg2-rework-ws-");
    const l2Id = "l2-seg2-rework";
    const initialL3Gate = deferred();
    const reworkL3Gate = deferred();
    let initialL3Requested = false;
    let reworkL3Requested = false;

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        if (body.includes("的全部子任务已到达终态")) return sseText("返工闭环汇总");
        return sseText(
          JSON.stringify({
            decision: "delegate",
            groups: [
              {
                title: "返工组",
                description: "L2_GROUP_TASK 返工链交办材料",
                targetSecondary: l2Id,
                assignedFileList: ["docs/r.md"],
                executionPath: "docs",
              },
            ],
          }),
        );
      }
      if (body.includes("请验收产物、决定返工")) {
        if (body.includes("第 1 轮验收") && !hasToolRoleMessage(body)) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "REWORK_1_TASK 返工重做", displayName: "返工三级一", allowedToolNames: ["readFile"] }] },
            "spawn-rework-1",
          );
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L2") && body.includes("L2_GROUP_TASK")) {
        if (!hasToolRoleMessage(body)) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "INITIAL_L3_TASK 初始子任务", displayName: "初始三级", allowedToolNames: ["readFile"] }] },
            "spawn-init-r",
          );
        }
        return sseText(completionMarker());
      }
      if (body.includes("INITIAL_L3_TASK")) {
        initialL3Requested = true;
        await initialL3Gate.promise;
        return sseText(completionMarker());
      }
      if (body.includes("REWORK_1_TASK")) {
        reworkL3Requested = true;
        await reworkL3Gate.promise;
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      await setupPersistentL2(facade, stateDirectory, l2Id);
      const turn = await facade.submitConversationTurn({
        sessionId: "session-seg2",
        prompt: "请把返工链材料交给 L2",
        projectIdentifier: "project-seg2",
        conversationIdentifier: "conv-seg2-rework",
        workspaceRootPath: workspaceRoot,
        targetAgentHierarchyLevel: 1,
      });
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      const waitingId = turn.childMissionIdentifiers[0]!;

      await waitForCondition(
        async () =>
          initialL3Requested &&
          (await readModelNotes(stateDirectory, waitingId)).some((n) => n.includes("交办待收")),
        "原任务进入待命",
      );
      initialL3Gate.resolve();

      await waitForCondition(async () => {
        const reviewIds = await findMissionIdsByPromptPart(stateDirectory, "第 1 轮验收");
        for (const id of reviewIds) {
          if ((await readSummary(stateDirectory, id))?.["status"] === "done") return true;
        }
        return false;
      }, "第 1 轮验收回合落 done");
      await waitForCondition(async () => {
        const ids = await findMissionIdsByPromptPart(stateDirectory, "REWORK_1_TASK");
        return ids.length === 1;
      }, "返工子任务已创建");
      expect(reworkL3Requested).toBe(true);

      const reworkChildIds = await findMissionIdsByPromptPart(stateDirectory, "REWORK_1_TASK");
      const reworkChildId = reworkChildIds[0]!;
      const reviewIds = await findMissionIdsByPromptPart(stateDirectory, "第 1 轮验收");
      const reviewId = reviewIds[0]!;
      const internals = getControllerInternals(facade);
      expect(internals.delegatedChildMissionIdentifiers.get(waitingId)?.has(reworkChildId)).toBe(true);
      expect(internals.delegatedChildMissionIdentifiers.get(reviewId)?.has(reworkChildId) ?? false).toBe(false);

      const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
      await waitForCondition(
        async () => (await relationStore.read(reworkChildId))?.parentMissionIdentifier === waitingId,
        "返工子任务关系索引 parentMissionIdentifier 持久化为原任务",
      );

      await waitForCondition(
        async () =>
          (await readModelNotes(stateDirectory, waitingId)).some(
            (n) => n.includes("[验收上卷]") && n.includes("返工子任务") && n.includes("继续待命"),
          ),
        "原任务写验收上卷返工 note",
      );
      expect((await readSummary(stateDirectory, waitingId))?.["status"]).toBe("running");

      reworkL3Gate.resolve();

      await waitForCondition(
        async () => (await readSummary(stateDirectory, waitingId))?.["status"] === "done",
        "返工完工后第 2 轮验收无返工 ⇒ 原任务上卷 done",
      );
      const allReviewIds = await findMissionIdsByPromptPart(stateDirectory, "请验收产物、决定返工");
      expect(allReviewIds).toHaveLength(2);
      expect(server.bodies.some((b) => b.includes("第 2 轮验收"))).toBe(true);
      expect(server.bodies.some((b) => b.includes("第 3 轮验收"))).toBe(false);
      expect((await relationStore.read(waitingId))?.acceptanceReviewRound).toBe(2);
    } finally {
      initialL3Gate.resolve();
      reworkL3Gate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("耗尽链：连续 3 轮验收返工后第 4 次全终态不再唤醒，原任务 blocked 且落验收轮次耗尽 note", async () => {
    const stateDirectory = await makeTempDir("astarray-seg2-exhaust-state-");
    const workspaceRoot = await makeTempDir("astarray-seg2-exhaust-ws-");
    const l2Id = "l2-seg2-exhaust";

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        if (body.includes("的全部子任务已到达终态")) return sseText("耗尽后 L1 汇总");
        return sseText(
          JSON.stringify({
            decision: "delegate",
            groups: [
              {
                title: "耗尽组",
                description: "L2_GROUP_TASK 耗尽链交办材料",
                targetSecondary: l2Id,
                assignedFileList: ["docs/e.md"],
                executionPath: "docs",
              },
            ],
          }),
        );
      }
      if (body.includes("请验收产物、决定返工")) {
        if (body.includes("第 4 轮验收")) return sseText("错误：不应出现第 4 轮验收");
        const roundMatch = body.match(/第 ([123]) 轮验收/);
        const roundNum = roundMatch?.[1] ?? "1";
        if (!hasToolRoleMessage(body)) {
          return sseToolCall(
            "agent_spawn",
            {
              tasks: [
                {
                  description: `REWORK_${roundNum}_TASK 第${roundNum}轮返工`,
                  displayName: `返工三级${roundNum}`,
                  allowedToolNames: ["readFile"],
                },
              ],
            },
            `spawn-rework-${roundNum}`,
          );
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L2") && body.includes("L2_GROUP_TASK")) {
        if (!hasToolRoleMessage(body)) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "INITIAL_L3_TASK 初始子任务", displayName: "初始三级", allowedToolNames: ["readFile"] }] },
            "spawn-init-e",
          );
        }
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      await setupPersistentL2(facade, stateDirectory, l2Id);
      const turn = await facade.submitConversationTurn({
        sessionId: "session-seg2",
        prompt: "请把耗尽链材料交给 L2",
        projectIdentifier: "project-seg2",
        conversationIdentifier: "conv-seg2-exhaust",
        workspaceRootPath: workspaceRoot,
        targetAgentHierarchyLevel: 1,
      });
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      const waitingId = turn.childMissionIdentifiers[0]!;

      await waitForCondition(
        async () => (await readSummary(stateDirectory, waitingId))?.["status"] === "blocked",
        "第 4 次全终态原任务耗尽收口 blocked",
      );
      await waitForCondition(
        async () =>
          (await readModelNotes(stateDirectory, waitingId)).some((n) => n.includes("验收轮次耗尽")),
        "耗尽 note 落盘",
      );

      const notes = await readModelNotes(stateDirectory, waitingId);
      expect(notes.some((n) => n.startsWith("[验收轮次耗尽]") && n.includes("验收轮次耗尽"))).toBe(true);
      expect(notes.filter((n) => n.includes("[验收唤醒]"))).toHaveLength(3);
      expect(server.bodies.some((b) => b.includes("第 4 轮验收"))).toBe(false);
      expect(server.bodies.some((b) => b.includes("错误：不应出现第 4 轮验收"))).toBe(false);

      const allReviews = await findMissionIdsByPromptPart(stateDirectory, "请验收产物、决定返工");
      expect(allReviews).toHaveLength(3);
      const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
      expect((await relationStore.read(waitingId))?.acceptanceReviewRound).toBe(3);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("重启补扫：进程重启后恢复持久父子关系，agent-delegation 原任务子任务已全终态仍经启动补扫触发验收", async () => {
    const stateDirectory = await makeTempDir("astarray-seg2-restart-state-");
    const workspaceRoot = await makeTempDir("astarray-seg2-restart-ws-");
    const l2Id = "l2-seg2-restart";
    let reviewSeen = 0;

    const server = await startFakeProvider((body) => {
      if (body.includes("请验收产物、决定返工")) {
        reviewSeen += 1;
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade1 = await createFacade(stateDirectory, server.endpoint);
    let l1MainId = "";
    try {
      l1MainId = await setupPersistentL2(facade1, stateDirectory, l2Id);
    } finally {
      await facade1.shutdown().catch(() => undefined);
    }

    const waitingId = "mission-waiting-restart";
    const childId = "mission-child-restart";
    await fs.mkdir(path.join(stateDirectory, "missions", waitingId), { recursive: true });
    await fs.mkdir(path.join(stateDirectory, "missions", childId), { recursive: true });
    const nowIso = new Date().toISOString();
    await fs.writeFile(
      path.join(stateDirectory, "missions", waitingId, "summary.json"),
      JSON.stringify({
        schemaVersion: 1,
        missionId: waitingId,
        mode: "assist",
        prompt: "重启前未收口的 L2 原任务",
        createdAtIso: nowIso,
        status: "running",
        statusUpdatedAtIso: nowIso,
        origin: { kind: "agent-delegation", agentInstanceId: l1MainId },
        projectIdentifier: "project-seg2",
        conversationIdentifier: "conv-seg2-restart",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: l2Id,
        responsibleSecondaryAgentInstanceId: l2Id,
        taskPlanningOutcome: "legacy-single-node",
      }, null, 2),
      "utf8",
    );
    await fs.writeFile(
      path.join(stateDirectory, "missions", childId, "summary.json"),
      JSON.stringify({
        schemaVersion: 1,
        missionId: childId,
        mode: "assist",
        prompt: "重启前已完成的三级子任务",
        createdAtIso: nowIso,
        status: "done",
        statusUpdatedAtIso: nowIso,
        origin: { kind: "agent-delegation", agentInstanceId: l2Id },
      }, null, 2),
      "utf8",
    );
    await new MissionRelationIndexStore({ baseDirectory: stateDirectory }).upsert({
      missionIdentifier: childId,
      parentMissionIdentifier: waitingId,
      projectIdentifier: "project-seg2",
      conversationIdentifier: "conv-seg2-restart",
    });

    const facade2 = await createFacade(stateDirectory, server.endpoint);
    try {
      await waitForCondition(
        async () =>
          reviewSeen >= 1 && (await readSummary(stateDirectory, waitingId))?.["status"] === "done",
        "重启补扫触发验收并上卷原任务 done",
      );
      expect(reviewSeen).toBe(1);
      const reviewIds = await findMissionIdsByPromptPart(stateDirectory, "请验收产物、决定返工");
      expect(reviewIds).toHaveLength(1);
      expect((await readSummary(stateDirectory, reviewIds[0]!))?.["targetAgentInstanceIdentifier"]).toBe(l2Id);
    } finally {
      await facade2.shutdown().catch(() => undefined);
    }
  });
});
