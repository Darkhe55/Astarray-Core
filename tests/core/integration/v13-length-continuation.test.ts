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

      const turnBodies = server.bodies.filter(
        (body) =>
          getAllTextContent(body).includes("请安排这批材料处理") &&
          !getAllTextContent(body).includes("的全部子任务已到达终态："),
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

describe("原生 continuationPrefill 续跑与 prompt 回退", () => {
  async function runPrefillScenario(supportsPrefill: boolean): Promise<{
    stateDirectory: string;
    missionIdentifier: string;
    turnInputs: Array<{ userPrompt: string; continuationPrefill?: string; toolCount: number }>;
  }> {
    const stateDirectory = await makeTempDir(
      supportsPrefill ? "astarray-v13-prefill-yes-" : "astarray-v13-prefill-no-",
    );
    const partial1 = '{"decision":"delegate","groups":[{"title":"原生续写组","description":"';
    const part2 = '原生 prefill 拼合描述","assignedFileList":["docs/a.md"]}]}';
    const receivedInputs: Array<{
      systemPrompt: string;
      userPrompt: string;
      continuationPrefill?: string;
      toolCount: number;
    }> = [];
    const fakeRuntime = {
      ...(supportsPrefill ? { supportsContinuationPrefill: true } : {}),
      async *run(input: {
        systemPrompt: string;
        userPrompt: string;
        continuationPrefill?: string;
        availableToolDescriptors: unknown[];
      }): AsyncIterable<
        | { kind: "textDelta"; deltaText: string }
        | { kind: "runFinished"; agentId: string; reason: "success" | "error"; detail: string }
      > {
        receivedInputs.push({
          systemPrompt: input.systemPrompt,
          userPrompt: input.userPrompt,
          ...(input.continuationPrefill === undefined
            ? {}
            : { continuationPrefill: input.continuationPrefill }),
          toolCount: input.availableToolDescriptors.length,
        });
        if (input.systemPrompt.includes("你是项目主 Agent")) {
          const isContinuation =
            input.continuationPrefill !== undefined || input.userPrompt.includes("请只从断点继续");
          if (isContinuation) {
            yield { kind: "textDelta", deltaText: part2 };
            yield { kind: "runFinished", agentId: input.systemPrompt, reason: "success", detail: "续写完成" };
            return;
          }
          yield { kind: "textDelta", deltaText: partial1 };
          yield {
            kind: "runFinished",
            agentId: input.systemPrompt,
            reason: "error",
            detail: "provider-output-truncated: 输出被长度截断（finish_reason=length）",
          };
          return;
        }
        yield { kind: "textDelta", deltaText: completionMarkerText() };
        yield { kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" };
      },
    };

    const server = await startFakeProvider(() => sseText(completionMarkerText()));
    const facade = await createFacade(stateDirectory, server.endpoint, {
      isConversationMode: false,
      isCheckpointResumeEnabled: true,
    });
    const controller = (
      facade as unknown as {
        runtime: {
          controller: {
            options: { mainRuntimeFactory: (agentInstanceId: string) => unknown };
          };
        };
      }
    ).runtime.controller;
    controller.options.mainRuntimeFactory = () => fakeRuntime;
    try {
      const turn = await facade.submitConversationTurn({
        sessionId: "session-v13-d4",
        prompt: "请安排这批材料处理",
        conversationIdentifier: supportsPrefill ? "conv-prefill-yes" : "conv-prefill-no",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      let childMissionIds: string[] = [];
      await waitForCondition(
        async () => {
          if ((await readSummaryStatus(stateDirectory, turn.missionIdentifier)) !== "done") return false;
          const missions = await fs.readdir(path.join(stateDirectory, "missions"));
          childMissionIds = missions.filter((id) => id !== turn.missionIdentifier);
          return childMissionIds.length === 1;
        },
        "父回合 done 且生成 1 个子 mission",
      );
      await waitForCondition(
        async () => (await readSummaryStatus(stateDirectory, childMissionIds[0]!)) === "done",
        "子任务 done",
      );
      const turnInputs = receivedInputs
        .filter(
          (item) =>
            !item.userPrompt.includes("的全部子任务已到达终态：") &&
            (item.continuationPrefill !== undefined ||
              item.userPrompt.includes("请只从断点继续") ||
              (item.systemPrompt.includes("你是项目主 Agent") &&
                item.userPrompt.includes("请安排这批材料处理"))),
        )
        .map((item) => ({
          userPrompt: item.userPrompt,
          ...(item.continuationPrefill === undefined
            ? {}
            : { continuationPrefill: item.continuationPrefill }),
          toolCount: item.toolCount,
        }));
      return { stateDirectory, missionIdentifier: turn.missionIdentifier, turnInputs };
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  }

  it("supportsContinuationPrefill=true 的运行时走原生 prefill：传半截文本、userPrompt 保持原文、诊断含（prefill）", async () => {
    const partial1 = '{"decision":"delegate","groups":[{"title":"原生续写组","description":"';
    const { stateDirectory, missionIdentifier, turnInputs } = await runPrefillScenario(true);
    expect(turnInputs).toHaveLength(2);
    expect(turnInputs[0]?.continuationPrefill).toBeUndefined();
    expect(turnInputs[1]?.continuationPrefill).toBe(partial1);
    expect(turnInputs[1]?.userPrompt).toBe(turnInputs[0]?.userPrompt);
    expect(turnInputs[1]?.userPrompt).not.toContain("请只从断点继续");
    expect(turnInputs[1]?.toolCount).toBe(0);

    const texts = await readRunHistoryTexts(stateDirectory, missionIdentifier);
    expect(texts.some((text) => text.includes("[长度续跑] 第 1 次续跑") && text.includes("（prefill）"))).toBe(true);
    expect(texts.some((text) => text.startsWith("已安排 1 个任务组"))).toBe(true);
    expect(texts.some((text) => text.includes("[委派纠偏]"))).toBe(false);
  });

  it("无能力位的运行时回退 prompt 续跑：input 不带 continuationPrefill、诊断含（prompt）", async () => {
    const partial1 = '{"decision":"delegate","groups":[{"title":"原生续写组","description":"';
    const { stateDirectory, missionIdentifier, turnInputs } = await runPrefillScenario(false);
    expect(turnInputs).toHaveLength(2);
    expect(turnInputs[1]?.continuationPrefill).toBeUndefined();
    expect(turnInputs[1]?.userPrompt).toContain("请只从断点继续");
    expect(turnInputs[1]?.userPrompt).toContain(partial1);

    const texts = await readRunHistoryTexts(stateDirectory, missionIdentifier);
    expect(texts.some((text) => text.includes("[长度续跑] 第 1 次续跑") && text.includes("（prompt）"))).toBe(true);
    expect(texts.some((text) => text.includes("（prefill）"))).toBe(false);
    expect(texts.some((text) => text.startsWith("已安排 1 个任务组"))).toBe(true);
  });
});

describe("DeepSeek / Kimi OpenAI 私有 prefill 传输集成", () => {
  function makeSseResponse(text: string, finishReason: "stop" | "length"): Response {
    return new Response(
      "data: " +
        JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: finishReason }] }) +
        "\n\ndata: [DONE]\n\n",
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  }

  it("DeepSeek prefill 走 /beta/chat/completions，末条 assistant 带 prefix:true，流事件正常拼合", async () => {
    const { OpenAiCompatibleRuntime } = await import(
      "../../../packages/core/src/runtime/openai-compatible-runtime.js"
    );
    const prefillText = '{"decision":"delegate","groups":[{"description":"前缀 ';
    const tailText = '续写完成"}]}';
    const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      captured.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return makeSseResponse(tailText, "stop");
    }) as unknown as typeof fetch;
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://api.deepseek.com/v1/chat/completions",
      apiKey: "fake-key",
      model: "deepseek-chat",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    expect(runtime.supportsContinuationPrefill).toBe(true);

    const events = [];
    for await (const event of runtime.run(
      {
        missionId: null,
        agentId: "main-agent",
        systemPrompt: "你是主 Agent",
        userPrompt: "原始用户问题",
        continuationPrefill: prefillText,
        availableToolDescriptors: [],
        maxLoopIterations: 1,
      },
      new AbortController().signal,
    )) {
      events.push(event);
    }

    expect(captured).toHaveLength(1);
    expect(captured[0]!.url).toBe("https://api.deepseek.com/beta/chat/completions");
    const messages = captured[0]!.body["messages"] as Array<Record<string, unknown>>;
    expect(messages.at(-1)).toEqual({ role: "assistant", content: prefillText, prefix: true });
    expect(messages.find((m) => m["role"] === "user")?.["content"]).toBe("原始用户问题");
    const outText = events
      .filter((e): e is Extract<typeof e, { kind: "textDelta" }> => e.kind === "textDelta")
      .map((e) => e.deltaText)
      .join("");
    expect(prefillText + outText).toContain('续写完成"}]}');
    expect(outText).toBe(tailText);
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "success" });
  });

  it("Kimi partial prefill 保留原 URL 与尾空白，末条 assistant 带 partial:true", async () => {
    const { OpenAiCompatibleRuntime } = await import(
      "../../../packages/core/src/runtime/openai-compatible-runtime.js"
    );
    const prefillText = "半截回答尾部  ";
    const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      captured.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return makeSseResponse("继续部分", "stop");
    }) as unknown as typeof fetch;
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://api.moonshot.cn/v1/chat/completions",
      apiKey: "fake-key",
      model: "kimi-k2",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });
    expect(runtime.supportsContinuationPrefill).toBe(true);

    const events = [];
    for await (const event of runtime.run(
      {
        missionId: null,
        agentId: "main-agent",
        systemPrompt: "你是主 Agent",
        userPrompt: "原始问题",
        continuationPrefill: prefillText,
        availableToolDescriptors: [],
        maxLoopIterations: 1,
      },
      new AbortController().signal,
    )) {
      events.push(event);
    }

    expect(captured[0]!.url).toBe("https://api.moonshot.cn/v1/chat/completions");
    const messages = captured[0]!.body["messages"] as Array<Record<string, unknown>>;
    expect(messages.at(-1)).toEqual({ role: "assistant", content: prefillText, partial: true });
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "success" });
  });

  it("DeepSeek 端点形态不符时本次 run 自动回退：原 URL 且请求体不带私有 prefill 字段", async () => {
    const { OpenAiCompatibleRuntime } = await import(
      "../../../packages/core/src/runtime/openai-compatible-runtime.js"
    );
    const captured: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      captured.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return makeSseResponse("普通回复", "stop");
    }) as unknown as typeof fetch;
    const runtime = new OpenAiCompatibleRuntime({
      baseUrl: "https://api.deepseek.com/custom-endpoint",
      apiKey: "fake-key",
      model: "deepseek-chat",
      requestTimeoutMilliseconds: 5_000,
      fetchImpl,
    });

    for await (const _event of runtime.run(
      {
        missionId: null,
        agentId: "main-agent",
        systemPrompt: "sys",
        userPrompt: "问题",
        continuationPrefill: "半截内容",
        availableToolDescriptors: [],
        maxLoopIterations: 1,
      },
      new AbortController().signal,
    )) {
      // 排空事件流
    }
    expect(captured[0]!.url).toBe("https://api.deepseek.com/custom-endpoint");
    const messages = captured[0]!.body["messages"] as Array<Record<string, unknown>>;
    expect(messages).toHaveLength(2);
    expect(messages.some((m) => m["prefix"] === true || m["partial"] === true)).toBe(false);
  });
});
