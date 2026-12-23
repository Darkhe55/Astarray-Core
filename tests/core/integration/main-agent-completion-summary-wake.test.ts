/**
 * V11 主 Agent 委派子任务全 blocked 后无汇总复现与回归测试。
 *
 * 三条触发路径都必须满足：全部子 mission 终态（含 blocked）⇒ 恰好一次父汇总唤醒，
 * 且父关系索引的 `completionSummaryDeliveredAtIso` 落盘：
 * 1. 实时终态通知（子任务运行期耗尽早停续跑，终态 blocked 落盘后才触发）；
 * 2. 登记后核对（子任务在父子关系登记前已全部 blocked）；
 * 3. 重启补扫（关系索引已恢复，重启窗口期漏报的父回合被补扫唤醒一次）。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import type { AgentRuntime } from "../../../packages/core/src/core/types.js";
import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type { MissionManager } from "../../../packages/core/src/orchestration/mission-manager.js";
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

function sseText(text: string): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }) +
    "\n\ndata: [DONE]\n\n"
  );
}

describe("V11 复现：父主回合 done + 3 个子 mission 全 blocked ⇒ 汇总唤醒与标记落盘", () => {
  it("端到端（实时终态通知路径）：三子耗尽早停续跑 blocked 后恰好一次唤醒、上下文不丢、标记落盘", async () => {
    const stateDirectory = await makeTempDir("astarray-v11-summary-e2e-");
    const workspaceRoot = await makeTempDir("astarray-v11-summary-ws-");
    let summaryModelCalls = 0;
    let childModelCalls = 0;

    const server = http.createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += String(chunk)));
      request.on("end", () => {
        const parsed = JSON.parse(body) as {
          messages?: Array<{ role?: string; content?: unknown }>;
        };
        const systemContent = String(
          (parsed.messages ?? []).find((m) => m.role === "system")?.content ?? "",
        );
        response.writeHead(200, { "content-type": "text/event-stream" });
        if (systemContent.includes("你是项目主 Agent")) {
          const allText = (parsed.messages ?? [])
            .map((m) => String(m.content ?? ""))
            .join("\n");
          if (allText.includes("全部子任务已到达终态")) {
            summaryModelCalls += 1;
            response.end(sseText("汇总结果：派出的 3 个子任务均未完成（blocked）。"));
            return;
          }
          response.end(
            sseText(
              JSON.stringify({
                decision: "delegate",
                groups: [1, 2, 3].map((index) => ({
                  title: `子组${index}`,
                  description: `CHILD_GROUP_${index}_TASK 执行任务`,
                  assignedFileList: ["outputs"],
                })),
              }),
            ),
          );
          return;
        }
        // 子任务 Worker：永远只给普通文本、不给完成事件 → 早停续跑 2 次后 blocked。
        childModelCalls += 1;
        response.end(sseText(`第 ${childModelCalls} 次子任务尝试但没有完成标记`));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    runningServers.push(server);
    const port = (server.address() as { port: number }).port;
    const endpoint = "http://127.0.0.1:" + String(port) + "/v1/chat/completions";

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
      isConversationMode: true,
      useFeedbackProcess: false,
      isCheckpointResumeEnabled: true,
      providerRuntimeRegistry: registry,
      maximumLoopIterations: 6,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 5_000,
      },
      statusPollIntervalMilliseconds: 10,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);

    try {
      facade.createSession({ sessionId: "session-summary-e2e", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-summary-e2e",
        prompt: "V11_E2E_DELEGATE_PROMPT 请分三组并行处理",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-v11-summary",
        workspaceRootPath: workspaceRoot,
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      const parentMissionId = turn.missionIdentifier;

      const readSummary = async (missionId: string) =>
        JSON.parse(
          await fs.readFile(
            path.join(stateDirectory, "missions", missionId, "summary.json"),
            "utf8",
          ),
        ) as { status?: string; origin?: { kind?: string } };

      // 1. 先确认前置事实成立：父 done、恰好 3 个直接子 mission 且全部 summary.status=blocked。
      //    只统计 origin.kind=agent-delegation 的子 mission（汇总回合新 mission 的 origin 是 user）。
      const childIds: string[] = [];
      const deadlineChildren = Date.now() + 40_000;
      for (;;) {
        const missionsDir = path.join(stateDirectory, "missions");
        const ids = (await fs.readdir(missionsDir)).filter((id) => id !== parentMissionId);
        const parentSummary = await readSummary(parentMissionId);
        const childSummaries = await Promise.all(ids.map(async (id) => ({ id, summary: await readSummary(id).catch(() => null) })));
        const delegatedChildSummaries = childSummaries.filter(
          (entry) => entry.summary?.origin?.kind === "agent-delegation",
        );
        const allChildBlocked =
          delegatedChildSummaries.length === 3 &&
          parentSummary.status === "done" &&
          delegatedChildSummaries.every((entry) => entry.summary?.status === "blocked");
        if (allChildBlocked) {
          childIds.push(...delegatedChildSummaries.map((entry) => entry.id));
          break;
        }
        if (Date.now() > deadlineChildren) {
          throw new Error(
            `前置条件未达成：children=${JSON.stringify(ids)} parentStatus=${String(parentSummary["status"])} childModelCalls=${childModelCalls}`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      expect(childIds).toHaveLength(3);

      // 2. 子任务全部 blocked 之后：必须在有界时间内完成恰好一次汇总唤醒，并落 completionSummaryDeliveredAtIso。
      const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
      const deadlineSummary = Date.now() + 12_000;
      let deliveredAtIso: string | null = null;
      let summaryTurnIds: string[] = [];
      for (;;) {
        deliveredAtIso =
          (await relationStore.read(parentMissionId))?.completionSummaryDeliveredAtIso ?? null;
        const missionsDir = path.join(stateDirectory, "missions");
        const allIds = (await fs.readdir(missionsDir)).filter(
          (id) => id !== parentMissionId && !childIds.includes(id),
        );
        summaryTurnIds = allIds.filter((id) => id.startsWith("mission-main-"));
        if (deliveredAtIso !== null && summaryModelCalls >= 1) break;
        if (Date.now() > deadlineSummary) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      expect(deliveredAtIso, "父关系索引 completionSummaryDeliveredAtIso 应落盘").not.toBeNull();
      expect(summaryModelCalls, "汇总唤醒模型回合应恰好调用一次模型（无插话重复）").toBe(1);
      expect(summaryTurnIds).toHaveLength(1);

      // 3. 汇总回合必须保留父回合的项目与会话上下文（GUI 才能把汇总气泡放进当前会话线程）。
      const summaryMissionSummary = JSON.parse(
        await fs.readFile(
          path.join(stateDirectory, "missions", summaryTurnIds[0]!, "summary.json"),
          "utf8",
        ),
      ) as Record<string, unknown>;
      expect(summaryMissionSummary["projectIdentifier"]).toBe("project-a");
      expect(summaryMissionSummary["conversationIdentifier"]).toBe("conv-v11-summary");

      const summaryHistoryRaw = await fs.readFile(
        path.join(stateDirectory, "run-history", summaryTurnIds[0]! + ".json"),
        "utf8",
      );
      expect(summaryHistoryRaw).toContain("3 个子任务均未完成");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

function makeTaskNode(id: string) {
  return {
    id,
    description: "子任务 " + id,
    dependsOn: [],
    taskType: "data",
    toolNames: [],
    assignedAgentId: null,
    status: "pending" as const,
    resultLocation: null,
  };
}

async function buildRuntimeWithSummaryPort(
  stateDirectory: string,
  onPortCall: (event: { parentMissionIdentifier: string }) => void,
  policy?: "proactive" | "index-only",
) {
  const stubRuntime: AgentRuntime = {
    async *run(): AsyncIterable<AgentEvent> {
      yield { kind: "runFinished", agentId: "worker-1", reason: "success", detail: "完成" };
    },
  };
  return createApplicationRuntime({
    mode: "assist",
    stateDirectory,
    concurrency: 1,
    failureThreshold: 1,
    maxLoopIterations: 3,
    useFeedbackProcess: false,
    authenticatedUserId: "user-1",
    mainAgentInstanceId: "main-agent-1",
    streamOutput: () => {},
    workerRuntimeFactory: () => stubRuntime,
    ...(policy === undefined ? {} : { completionReportPolicy: policy }),
    onMainAgentTurnChildrenAllTerminal: async (event) => {
      onPortCall({ parentMissionIdentifier: event.parentMissionIdentifier });
    },
  });
}

async function seedMissionPair(
  missionManager: MissionManager,
  parentId: string,
  childIds: string[],
  origin: { kind: "user" } = { kind: "user" },
) {
  await missionManager.createMission({
    missionId: parentId,
    mode: "assist",
    prompt: "父回合",
    taskNodes: [makeTaskNode("P-1")],
    origin,
  });
  for (const childId of childIds) {
    await missionManager.createMission({
      missionId: childId,
      mode: "assist",
      prompt: "子回合 " + childId,
      taskNodes: [makeTaskNode("T-1")],
      origin: { kind: "agent-delegation" },
    });
  }
}

describe("三条触发路径：登记后核对与重启补扫", () => {
  it("防误触发：子任务仍在续跑中断态（summary 暂为 blocked）时不触发汇总，续跑终结后才恰好汇总一次", async () => {
    const stateDirectory = await makeTempDir("astarray-summary-noearly-");
    const calls: Array<{ parentMissionIdentifier: string }> = [];
    const runtime = await buildRuntimeWithSummaryPort(stateDirectory, (event) => calls.push(event));
    try {
      const missionManager = (
        runtime.controller as unknown as {
          options: { missionManager: MissionManager };
        }
      ).options.missionManager;
      const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
      const parentId = "mission-parent-noearly";
      const child1 = "c-noearly-1";
      const child2 = "c-noearly-2";
      await seedMissionPair(missionManager, parentId, [child1, child2]);

      const ctrl = runtime.controller as unknown as {
        noteDelegatedChildMission: (parent: string, child: string) => void;
        recordMissionGateBlockedStatus: (id: string, reason: string) => void;
        finalizeMissionStatus: (id: string, status: "done" | "cancelled" | "blocked") => Promise<void>;
        notifyParentTurnIfAllChildrenTerminal: (
          id: string,
          input: { isPostRestartRecovery: boolean },
        ) => Promise<boolean>;
        missionGateBlockedStatusWrites: Map<string, Promise<void>>;
      };
      ctrl.noteDelegatedChildMission(parentId, child1);
      ctrl.noteDelegatedChildMission(parentId, child2);

      // 两个子任务同时处于门禁失败续跑途中：summary 都已被临时写成 blocked。
      ctrl.recordMissionGateBlockedStatus(child1, "第 1 次早停");
      ctrl.recordMissionGateBlockedStatus(child2, "第 1 次早停");
      await ctrl.missionGateBlockedStatusWrites.get(child1);
      await ctrl.missionGateBlockedStatusWrites.get(child2);
      expect((await missionManager.getMissionStatus(child1)).summary?.status).toBe("blocked");
      expect((await missionManager.getMissionStatus(child2)).summary?.status).toBe("blocked");

      // 即使磁盘 summary 看似全 blocked，因仍处于未确认中断集合内，核对必须拒绝触发。
      expect(await ctrl.notifyParentTurnIfAllChildrenTerminal(parentId, { isPostRestartRecovery: false })).toBe(false);
      expect(calls).toHaveLength(0);

      // 子 1 先经终态单点确认 blocked；子 2 仍在临时中断集合里 ⇒ 仍不能触发汇总。
      await ctrl.finalizeMissionStatus(child1, "blocked");
      expect(calls).toHaveLength(0);

      // 子 2 续跑成功 done（finalizeMissionStatus 内已 await 父核对与标记落盘）⇒ 恰好一次汇总，状态如实 1 blocked + 1 done。
      await ctrl.finalizeMissionStatus(child2, "done");
      expect(calls).toHaveLength(1);
      expect((await relationStore.read(parentId))?.completionSummaryDeliveredAtIso).not.toBeNull();
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });
  it("登记后核对：子任务在关系登记前已全部 blocked，登记后立即唤醒一次并落标记", async () => {
    const stateDirectory = await makeTempDir("astarray-summary-reg-");
    const calls: Array<{ parentMissionIdentifier: string }> = [];
    const runtime = await buildRuntimeWithSummaryPort(stateDirectory, (event) => calls.push(event));
    try {
      const missionManager = (
        runtime.controller as unknown as {
          options: { missionManager: MissionManager };
        }
      ).options.missionManager;
      const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
      const parentId = "mission-parent-reg";
      const childIds = ["c-reg-1", "c-reg-2"];
      await seedMissionPair(missionManager, parentId, childIds);
      for (const childId of childIds) {
        await missionManager.updateMissionStatus(childId, "blocked");
      }

      await runtime.controller.registerDelegatedChildrenAndCheckSummary(parentId, childIds);
      expect(calls).toHaveLength(1);
      expect((await relationStore.read(parentId))?.completionSummaryDeliveredAtIso).not.toBeNull();

      // 重复登记幂等：不再唤醒。
      await runtime.controller.registerDelegatedChildrenAndCheckSummary(parentId, childIds);
      expect(calls).toHaveLength(1);
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });

  it("重启补扫：hydrate 后 resumeCompletionSummaryGaps 补一次唤醒并落标记；index-only 不唤醒", async () => {
    const stateDirectory = await makeTempDir("astarray-summary-restart-");
    // 模拟重启前关系索引落盘（子任务指向父回合），但尚未写完成汇总标记。
    const relationStore = new MissionRelationIndexStore({ baseDirectory: stateDirectory });
    await relationStore.upsert({ missionIdentifier: "c-rs-1", parentMissionIdentifier: "p-rs" });
    await relationStore.upsert({ missionIdentifier: "c-rs-2", parentMissionIdentifier: "p-rs" });

    const calls: Array<{ parentMissionIdentifier: string }> = [];
    const runtime = await buildRuntimeWithSummaryPort(stateDirectory, (event) => calls.push(event));
    try {
      // hydrate 已在 createApplicationRuntime 内执行过；补建与磁盘关系对应的 mission 摘要。
      const missionManager = (
        runtime.controller as unknown as {
          options: { missionManager: MissionManager };
        }
      ).options.missionManager;
      await seedMissionPair(missionManager, "p-rs", ["c-rs-1", "c-rs-2"]);
      await missionManager.updateMissionStatus("c-rs-1", "blocked");
      await missionManager.updateMissionStatus("c-rs-2", "cancelled");
      await runtime.controller.hydratePersistedMissionRelations();

      const first = await runtime.controller.resumeCompletionSummaryGaps();
      expect(first.notifiedParentCount).toBe(1);
      expect(calls).toHaveLength(1);
      expect((await relationStore.read("p-rs"))?.completionSummaryDeliveredAtIso).not.toBeNull();

      const second = await runtime.controller.resumeCompletionSummaryGaps();
      expect(second.notifiedParentCount).toBe(0);
      expect(calls).toHaveLength(1);
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }

    // index-only 策略同样路径不唤醒。
    const stateDir2 = await makeTempDir("astarray-summary-index-only-");
    const calls2: Array<{ parentMissionIdentifier: string }> = [];
    const runtime2 = await buildRuntimeWithSummaryPort(
      stateDir2,
      (event) => calls2.push(event),
      "index-only",
    );
    try {
      const missionManager = (
        runtime2.controller as unknown as {
          options: { missionManager: MissionManager };
        }
      ).options.missionManager;
      await seedMissionPair(missionManager, "p-idx", ["c-idx-1"]);
      await missionManager.updateMissionStatus("c-idx-1", "blocked");
      await runtime2.controller.registerDelegatedChildrenAndCheckSummary("p-idx", ["c-idx-1"]);
      expect(calls2).toHaveLength(0);
      expect(
        (await new MissionRelationIndexStore({ baseDirectory: stateDir2 }).read("p-idx"))
          ?.completionSummaryDeliveredAtIso ?? null,
      ).toBeNull();
    } finally {
      await runtime2.shutdown().catch(() => undefined);
    }
  });
});
