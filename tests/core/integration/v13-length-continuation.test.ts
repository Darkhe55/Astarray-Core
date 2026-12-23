/**
 * V13-FIX-CORE 集成测试（D2 默认上限常量、D4 主回合与 Worker 长度截断有界续跑与诊断）。
 * 全部使用本地 loopback 假 HTTP Provider，无外网请求。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import type { PublicAstarrayEvent } from "../../../packages/core/src/public-sdk-types.js";
import { ANTHROPIC_DEFAULT_MAX_TOKENS } from "../../../packages/core/src/runtime/anthropic-messages-runtime.js";
import { GEMINI_DEFAULT_MAX_OUTPUT_TOKENS } from "../../../packages/core/src/runtime/gemini-interactions-runtime.js";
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

function sseWithFinish(text: string, finishReason: "stop" | "length"): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finishReason }] }) +
    "\n\ndata: [DONE]\n\n"
  );
}

function sseText(text: string): string {
  return sseWithFinish(text, "stop");
}

function sseLength(text: string): string {
  return sseWithFinish(text, "length");
}

function completionMarkerText(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:v13-d4",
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
  facade.createSession({ sessionId: "session-v13-d4", mode: "assist" });
  return facade;
}

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

function getAllTextContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ content?: unknown }> };
  return (parsed.messages ?? [])
    .map((message) => (typeof message.content === "string" ? message.content : ""))
    .join("\n");
}

async function readSummaryStatus(stateDirectory: string, missionIdentifier: string): Promise<string | null> {
  try {
    const raw = await fs.readFile(
      path.join(stateDirectory, "missions", missionIdentifier, "summary.json"),
      "utf8",
    );
    return (JSON.parse(raw) as { status?: string }).status ?? null;
  } catch {
    return null;
  }
}

async function readRunHistoryTexts(stateDirectory: string, missionIdentifier: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(
      path.join(stateDirectory, "run-history", missionIdentifier + ".json"),
      "utf8",
    );
    const parsed = JSON.parse(raw) as {
      segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }>;
    };
    const texts: string[] = [];
    const events = (parsed.segments ?? []).flatMap((segment) => segment.events ?? []);
    for (const event of events) {
      if (event.kind !== "model-note" || typeof event.payloadJson !== "string") continue;
      try {
        const payload = JSON.parse(event.payloadJson) as { text?: unknown };
        if (typeof payload.text === "string") texts.push(payload.text);
      } catch {
        // 忽略非 JSON 负载
      }
    }
    return texts;
  } catch {
    return [];
  }
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function getActiveMissionIds(facade: AstarrayApplicationFacade): string[] {
  return (
    facade as unknown as { runtime: { controller: { getActiveMissionIds(): string[] } } }
  ).runtime.controller.getActiveMissionIds();
}

describe("D2：Anthropic / Gemini 默认输出上限", () => {
  it("默认 max_tokens / maxOutputTokens 均为 8192", () => {
    expect(ANTHROPIC_DEFAULT_MAX_TOKENS).toBe(8192);
    expect(GEMINI_DEFAULT_MAX_OUTPUT_TOKENS).toBe(8192);
  });
});

describe("D4-a：主回合 length 截断有界续跑", () => {
  it("首次 length 截断半截委派 JSON → 续跑 1 次从断点拼出完整 JSON 并正常派发，落 [长度续跑] 诊断", async () => {
    const stateDirectory = await makeTempDir("astarray-v13-d4-main-ok-");
    const partial1 = '{"decision":"delegate","groups":[{"title":"续跑组","description":"';
    const part2 = '续跑拼合子任务描述","assignedFileList":["docs/a.md"]}]}';
    let mainCalls = 0;
    const server = await startFakeProvider((body) => {
      if (getSystemContent(body).includes("你是项目主 Agent")) {
        mainCalls += 1;
        if (mainCalls === 1) return sseLength(partial1);
        return sseText(part2);
      }
      return sseText(completionMarkerText());
    });
    const facade = await createFacade(stateDirectory, server.endpoint, {
      isConversationMode: false,
      isCheckpointResumeEnabled: true,
    });
    try {
      const turn = await facade.submitConversationTurn({
        sessionId: "session-v13-d4",
        prompt: "请安排这批材料处理",
        conversationIdentifier: "conv-d4-ok",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      let childMissionIds: string[] = [];
      await waitForCondition(
        async () => {
          if ((await readSummaryStatus(stateDirectory, turn.missionIdentifier)) !== "done") return false;
          const missions = await fs.readdir(path.join(stateDirectory, "missions"));
          childMissionIds = [];
          for (const missionId of missions) {
            if (missionId === turn.missionIdentifier) continue;
            childMissionIds.push(missionId);
          }
          return childMissionIds.length === 1;
        },
        "父回合 done 且生成 1 个子 mission",
      );
      await waitForCondition(
        async () => (await readSummaryStatus(stateDirectory, childMissionIds[0]!)) === "done",
        "子任务 done",
      );

      const turnBodies = server.bodies.filter((body) =>
        getAllTextContent(body).includes("请安排这批材料处理"),
      );
      expect(turnBodies).toHaveLength(2);
      expect(getAllTextContent(turnBodies[0]!)).not.toContain("请只从断点继续");
      expect(getAllTextContent(turnBodies[1]!)).toContain("请只从断点继续");
      expect(getAllTextContent(turnBodies[1]!)).toContain(partial1);
      expect(server.bodies.some((body) => getAllTextContent(body).includes("上一轮解析错误"))).toBe(false);

      const texts = await readRunHistoryTexts(stateDirectory, turn.missionIdentifier);
      expect(texts.some((text) => text.includes("[长度续跑] 第 1 次续跑") && text.includes(`截断时已产出 ${String(partial1.length)} 字符`))).toBe(true);
      expect(texts.some((text) => text.startsWith("已安排 1 个任务组"))).toBe(true);
      expect(texts.some((text) => text.includes(partial1))).toBe(false);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("持续 length 截断 → 最多续跑 2 次（共 3 次请求）后落 blocked，诊断与 main-turn-finished blocked 齐全", async () => {
    const stateDirectory = await makeTempDir("astarray-v13-d4-main-max-");
    let mainCalls = 0;
    const server = await startFakeProvider(() => {
      mainCalls += 1;
      return sseLength("超长截断片段");
    });
    const facade = await createFacade(stateDirectory, server.endpoint, {
      isConversationMode: false,
      isCheckpointResumeEnabled: true,
    });
    const finishedEvents: PublicAstarrayEvent[] = [];
    const subscription = facade.subscribe((event) => {
      if (event.eventType === "main-turn-finished") finishedEvents.push(event);
    });
    try {
      const turn = await facade.submitConversationTurn({
        sessionId: "session-v13-d4",
        prompt: "请处理这批资料汇总",
        conversationIdentifier: "conv-d4-max",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      await waitForCondition(
        async () =>
          (await readSummaryStatus(stateDirectory, turn.missionIdentifier)) === "blocked" &&
          finishedEvents.some(
            (event) =>
              event.eventType === "main-turn-finished" &&
              event.missionIdentifier === turn.missionIdentifier &&
              event.status === "blocked",
          ),
        "超上限后 summary blocked 且发出 blocked 事件",
      );

      expect(mainCalls).toBe(3);
      const texts = await readRunHistoryTexts(stateDirectory, turn.missionIdentifier);
      expect(texts.some((text) => text.includes("[长度续跑] 第 1 次续跑"))).toBe(true);
      expect(texts.some((text) => text.includes("[长度续跑] 第 2 次续跑"))).toBe(true);
      expect(texts.filter((text) => text.includes("[长度续跑]"))).toHaveLength(2);
      expect(texts.some((text) => text.includes("2 次续跑后仍未完成"))).toBe(true);
    } finally {
      subscription.unsubscribe();
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("D4-b：Worker length 截断续跑与诊断", () => {
  it("Worker 首次 length 截断 → 第 1 次续跑后完成 done，run-history 落 [长度续跑] 诊断", async () => {
    const stateDirectory = await makeTempDir("astarray-v13-d4-worker-ok-");
    let workerCalls = 0;
    const server = await startFakeProvider(() => {
      workerCalls += 1;
      return workerCalls === 1 ? sseLength("半截产出") : sseText(completionMarkerText());
    });
    const facade = await createFacade(stateDirectory, server.endpoint, {
      isConversationMode: false,
      isCheckpointResumeEnabled: true,
    });
    try {
      const submitted = await facade.submitTask({
        sessionId: "session-v13-d4",
        taskIdentifier: "d4-worker-ok",
        prompt: "处理这份资料并给出结论",
      });
      const missionId = submitted.missionIdentifier!;
      await waitForCondition(
        async () =>
          (await readSummaryStatus(stateDirectory, missionId)) === "done" &&
          !getActiveMissionIds(facade).includes(missionId),
        "Worker 续跑后 done 且编排器收口",
      );

      expect(workerCalls).toBe(2);
      const texts = await readRunHistoryTexts(stateDirectory, missionId);
      expect(
        texts.some(
          (text) =>
            text.includes("[长度续跑] 第 1 次续跑") &&
            text.includes(`截断时已产出 ${String("半截产出".length)} 字符`),
        ),
      ).toBe(true);
      expect(texts.some((text) => text.includes("第 2 次续跑"))).toBe(false);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("Worker 持续 length 截断 → 最多续跑 2 次（共 3 次请求）后落 blocked 且诊断齐全", async () => {
    const stateDirectory = await makeTempDir("astarray-v13-d4-worker-max-");
    let workerCalls = 0;
    const server = await startFakeProvider(() => {
      workerCalls += 1;
      return sseLength("半截");
    });
    const facade = await createFacade(stateDirectory, server.endpoint, {
      isConversationMode: false,
      isCheckpointResumeEnabled: true,
    });
    try {
      const submitted = await facade.submitTask({
        sessionId: "session-v13-d4",
        taskIdentifier: "d4-worker-max",
        prompt: "处理这份资料并给出结论",
      });
      const missionId = submitted.missionIdentifier!;
      await waitForCondition(
        async () =>
          (await readSummaryStatus(stateDirectory, missionId)) === "blocked" &&
          !getActiveMissionIds(facade).includes(missionId),
        "Worker 耗尽续跑 blocked 且编排器收口",
      );

      expect(workerCalls).toBe(3);
      const texts = await readRunHistoryTexts(stateDirectory, missionId);
      expect(texts.some((text) => text.includes("[长度续跑] 第 1 次续跑"))).toBe(true);
      expect(texts.some((text) => text.includes("[长度续跑] 第 2 次续跑"))).toBe(true);
      expect(texts.some((text) => text.includes("[长度续跑] 已达续跑上限"))).toBe(true);
      expect(texts.some((text) => text.includes("[早停诊断]") && text.includes("输出被长度截断"))).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
