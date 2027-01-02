/**
 * V19-P1-5：provider-rate-limited（HTTP 429）单列可见化引导。
 * 用户可见失败原因以 [provider-rate-limited] 标记开头、含模型标识与「设置」引导；
 * 进入 summary 与 terminalFailure model-note 并透传到父级提取；保持 blocked、不自动重试；非限流不变。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { MissionOrchestrator } from "../../../packages/core/src/orchestration/mission-orchestrator.js";
import type { RunHistoryStore } from "../../../packages/core/src/orchestration/run-history-store.js";
import {
  formatProviderRateLimitedUserReason,
  PROVIDER_RATE_LIMITED_TAG,
} from "../../../packages/core/src/runtime/provider-failure.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const MODEL_ID = "qiniu/conatus-free";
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

describe("V19-P1-5 限流失败可执行引导", () => {
  it("① HTTP 429（provider-rate-limited）经真实 facade mission ⇒ blocked、summary 原因带标记/模型标识/设置引导、不自动重试、父级提取完整且不超 200 字", async () => {
    let httpCalls = 0;
    const server = http.createServer((request, response) => {
      request.resume();
      request.on("end", () => {
        httpCalls += 1;
        response.writeHead(429, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "free tier quota exceeded", type: "rate_limit_error" } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    runningServers.push(server);
    const endpoint = "http://127.0.0.1:" + String((server.address() as { port: number }).port) + "/v1/chat/completions";
    const stateDirectory = await makeTempDir("astarray-v19-429-e2e-");

    const providerRegistry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
      },
    });
    providerRegistry.register(createOpenAiCompatibleProviderRegistration());
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      useFeedbackProcess: false,
      providerRuntimeRegistry: providerRegistry,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: MODEL_ID,
        allowedModelIdentifiers: [MODEL_ID],
        requiredCapabilities: ["streaming"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 5_000,
      },
      maximumLoopIterations: 5,
      statusPollIntervalMilliseconds: 10,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);

    try {
      /** 2027-01-02：显式模型绑定规范——目标 Agent 创建时绑定所选模型，提交时指向该 Agent。 */
      const targetAgent = await facade.createAgentWithModel({
        projectIdentifier: "project-a",
        displayName: "限流引导测试 Agent",
        hierarchyLevel: 1,
        model: { providerId: OPENAI_COMPATIBLE_PROVIDER_ID, modelIdentifier: MODEL_ID },
        authorizeOutsidePreset: true,
      });
      facade.createSession({ sessionId: "session-429", mode: "assist" });
      const submitted = await facade.submitTask({
        sessionId: "session-429",
        taskIdentifier: "task-429-e2e",
        prompt: "测试免费模型 429 引导",
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: targetAgent.agentInstanceIdentifier,
      });
      const missionId = submitted.missionIdentifier!;
      const summaryPath = path.join(stateDirectory, "missions", missionId, "summary.json");
      const deadline = Date.now() + 20_000;
      let summary: Record<string, unknown> = { status: "running" };
      while (Date.now() < deadline) {
        summary = JSON.parse(await fs.readFile(summaryPath, "utf8")) as Record<string, unknown>;
        if (summary["status"] !== "running") break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      // 等终态写盘完成后再留 100ms 观察是否有后台自动重试继续发请求
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(summary["status"]).toBe("blocked");
      expect(httpCalls).toBe(1);

      for (const key of ["failureReason", "blockReason"]) {
        const text = String(summary[key] ?? "");
        expect(text.startsWith(PROVIDER_RATE_LIMITED_TAG)).toBe(true);
        expect(text).toContain(MODEL_ID);
        expect(text).toContain("「设置 → 模型账户」");
        expect(text).toContain("「设置 → 层级默认模型」");
        expect(text).toContain("重发任务");
      }

      const controller = (facade as unknown as { runtime: { controller: Record<string, unknown> } }).runtime.controller;
      const extracted = await (
        controller as unknown as {
          extractChildFailureReason: (mid: string, st: "done" | "cancelled" | "blocked") => Promise<string | null>;
        }
      ).extractChildFailureReason(missionId, "blocked");
      expect(extracted).not.toBeNull();
      expect(extracted!.startsWith(PROVIDER_RATE_LIMITED_TAG)).toBe(true);
      expect(extracted!.length).toBeLessThanOrEqual(200);
      expect(extracted).toContain(MODEL_ID);
      expect(extracted).toContain("「设置 → 模型账户」");
      expect(extracted).toContain("「设置 → 层级默认模型」为对应层级改选已验证可用的模型后重发任务");

      // run-history 里 P1-2 的 terminalFailure model-note 同样带标记与引导
      const historyRaw = await fs.readFile(path.join(stateDirectory, "run-history", missionId + ".json"), "utf8");
      const historyDoc = JSON.parse(historyRaw) as {
        segments: Array<{ events: Array<{ kind: string; payloadJson: string }> }>;
      };
      const terminalNotes = historyDoc.segments
        .flatMap((seg) => seg.events)
        .filter((ev) => ev.kind === "model-note" && ev.payloadJson.includes('"terminalFailure":true'));
      expect(terminalNotes.length).toBeGreaterThanOrEqual(1);
      const termPayload = JSON.parse(terminalNotes.at(-1)!.payloadJson) as { failureReason?: string };
      expect(termPayload.failureReason?.startsWith(PROVIDER_RATE_LIMITED_TAG)).toBe(true);
      expect(termPayload.failureReason).toContain("「设置 → 层级默认模型」");
    } finally {
      await facade.shutdown();
    }
  });

  it("② 非限流失败不追加引导、保持原升级前缀；formatProviderRateLimitedUserReason 幂等与纯 tag 识别", async () => {
    expect(formatProviderRateLimitedUserReason({ failureReason: "普通工具超时", failureCode: "tool-execution-failed" })).toBe("普通工具超时");
    const once = formatProviderRateLimitedUserReason({
      failureReason: "[provider-rate-limited] HTTP 429：Too Many Requests",
      failureCode: null,
      modelIdentifier: "qiniu/conatus-free",
    });
    expect(once.startsWith(PROVIDER_RATE_LIMITED_TAG)).toBe(true);
    expect(once.length).toBeLessThanOrEqual(195);
    expect(once).not.toContain("\n");
    expect(formatProviderRateLimitedUserReason({ failureReason: once, failureCode: "provider-rate-limited" })).toBe(once);

    // 编排层普通失败文案不变（无 [provider-rate-limited] 标记、无「设置」引导、升级仍带「任务 ... 失败：」前缀）
    const stateDirectory = await makeTempDir("astarray-v19-non429-");
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      statusPollIntervalMilliseconds: 10,
    });
    try {
      const controller = (facade as unknown as { runtime: { controller: Record<string, unknown> } }).runtime.controller;
      const runHistoryStore = (controller as unknown as { options: { runHistoryStore: RunHistoryStore } }).options.runHistoryStore;
      const missionId = "mission-non-429-unit";
      const missionDir = path.join(stateDirectory, "missions", missionId);
      await fs.mkdir(missionDir, { recursive: true });
      await fs.writeFile(
        path.join(missionDir, "summary.json"),
        JSON.stringify({
          schemaVersion: 1,
          missionId,
          mode: "assist",
          prompt: "普通失败任务",
          createdAtIso: new Date().toISOString(),
          status: "running",
          statusUpdatedAtIso: new Date().toISOString(),
        }),
        "utf8",
      );
      const escalations: string[] = [];
      const orchestrator = new MissionOrchestrator({
        initialChain: {
          schemaVersion: 1,
          missionId,
          revision: 1,
          updatedAtIso: new Date().toISOString(),
          tasks: [
            {
              id: "T-001",
              description: "普通任务",
              dependsOn: [],
              taskType: "data",
              toolNames: [],
              assignedAgentId: null,
              status: "pending",
              resultLocation: null,
            },
          ],
        },
        missionId,
        concurrency: 1,
        failureThreshold: 3,
        maxLoopIterations: 5,
        taskStore: {
          readTaskChain: async () => null,
          writeTaskChain: async () => {},
          updateTaskChain: async (_id: string, updater: (current: { revision: number } | null) => unknown) =>
            updater(null),
        },
        feedbackTransportFactory: async () => ({
          onMessage: () => {},
          enqueue: async () => {},
          queryHealth: async () => ({ isHealthy: true, processPid: 0, protocolVersion: 1, queuedMessageCount: 0 }),
          shutdown: async () => {},
          setAgentStatus: () => {},
        }),
        workerFactories: { runHistoryStore },
        onUserEscalation: (message: string) => escalations.push(message),
        onMissionFinished: async (status: "done" | "cancelled" | "blocked") => {
          await (
            controller as unknown as {
              finalizeMissionStatus: (mid: string, st: "done" | "cancelled" | "blocked", opts?: { bypassStandby?: boolean }) => Promise<void>;
            }
          ).finalizeMissionStatus(missionId, status, { bypassStandby: true });
        },
      } as never);
      const internals = orchestrator as unknown as {
        dagScheduler: { scheduleRound: () => Promise<unknown[]> };
        handleWorkerOutcome: (id: string, o: unknown, owner: string) => Promise<{ status: string }>;
        finishMission: (st: "done" | "cancelled" | "blocked") => Promise<void>;
      };
      await internals.dagScheduler.scheduleRound();
      await internals.handleWorkerOutcome(
        "T-001",
        {
          outcome: "failure",
          toolName: null,
          failureReason: "普通内部执行错误",
          stateSummary: "普通运行状态",
          failureCode: "tool-execution-failed",
        },
        "worker-1",
      );
      await internals.finishMission("blocked");
      const summary = JSON.parse(await fs.readFile(path.join(missionDir, "summary.json"), "utf8")) as {
        failureReason?: string;
      };
      expect(summary.failureReason).toBe("普通内部执行错误");
      expect(escalations.some((m) => m.startsWith("任务 T-001 失败：普通内部执行错误"))).toBe(true);
      expect(escalations.some((m) => m.includes("「设置 → 模型账户」"))).toBe(false);
    } finally {
      await facade.shutdown();
    }
  });
});
