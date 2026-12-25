/**
 * V16 段 3：修复 7 汇总失败事实注入、修复 8 内部完成标记升格剥离（原文留盘）与禁复述提示、修复 9 blocked 小 .tmp 清理。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { RunHistoryStore } from "../../../packages/core/src/orchestration/run-history-store.js";
import { stripInternalCompletionMarkers } from "../../../packages/core/src/core/completion-protocol.js";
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
    maximumLoopIterations: 12,
    failureThreshold: 3,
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
    ...extraOptions,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-v16s3", mode: "assist" });
  return facade;
}

async function getAllTextContent(body: string): Promise<string> {
  const parsed = JSON.parse(body) as { messages?: Array<{ content?: unknown }> };
  return (parsed.messages ?? []).map((m) => (typeof m.content === "string" ? m.content : "")).join("\n");
}

async function readSummaryStatus(stateDirectory: string, missionId: string): Promise<string | null> {
  try {
    const s = JSON.parse(
      await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
    ) as { status?: string };
    return s.status ?? null;
  } catch {
    return null;
  }
}

async function writeSeedSummary(stateDirectory: string, missionId: string, fields: Record<string, unknown>): Promise<void> {
  await fs.mkdir(path.join(stateDirectory, "missions", missionId), { recursive: true });
  const nowIso = new Date().toISOString();
  await fs.writeFile(
    path.join(stateDirectory, "missions", missionId, "summary.json"),
    JSON.stringify({
      schemaVersion: 1,
      missionId,
      mode: "assist",
      prompt: "种子任务 " + missionId,
      createdAtIso: nowIso,
      status: "running",
      statusUpdatedAtIso: nowIso,
      origin: { kind: "user" },
      taskPlanningOutcome: "legacy-single-node",
      ...fields,
    }, null, 2),
    "utf8",
  );
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

describe("修复 7：完成汇总/验收的事实失败原因注入与不编造", () => {
  it("主汇总 childOutcomes 携带机器提取原因进入 prompt、含硬规则；run-history 取末条失败；done 子项不编造；facade 旧输入形状兼容", async () => {
    const stateDirectory = await makeTempDir("astarray-v16-fact-state-");
    let mainCalls = 0;
    const summaryPrompts: string[] = [];

    const server = await startFakeProvider((body) => {
      const raw = body;
      // 同步判断避免在 handler 里多 await：这里直接同步读 body 文本
      if (raw.includes('"role":"system"') && raw.includes("你是项目主 Agent") && raw.includes("的全部子任务已到达终态")) {
        mainCalls += 1;
        void getAllTextContent(raw).then((t) => summaryPrompts.push(t));
        return sseText("根据事实汇报：summary失败字段：磁盘空间不足；末条工具失败原因：输出超时被截断");
      }
      return sseText("普通回复");
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const parentId = "mission-main-parent-fact";
      await writeSeedSummary(stateDirectory, parentId, {
        status: "done",
        origin: { kind: "user" },
        projectIdentifier: "project-fact",
        conversationIdentifier: "conv-fact",
      });
      const c1 = "child-summary-fact";
      const c2 = "child-history-fact";
      const c3 = "child-done-fact";
      await writeSeedSummary(stateDirectory, c1, {
        status: "blocked",
        failureReason: "summary失败字段：磁盘空间不足",
        origin: { kind: "agent-delegation", agentInstanceId: "l1" },
      });
      await writeSeedSummary(stateDirectory, c2, {
        status: "blocked",
        origin: { kind: "agent-delegation", agentInstanceId: "l1" },
      });
      await writeSeedSummary(stateDirectory, c3, {
        status: "done",
        origin: { kind: "agent-delegation", agentInstanceId: "l1" },
      });

      const historyStore = new RunHistoryStore({ baseDirectory: stateDirectory });
      await historyStore.recordToolFailure({ missionIdentifier: c2, toolName: "writeFile", failureReason: "早期失败原因旧值" });
      await historyStore.recordToolFailure({ missionIdentifier: c2, toolName: "writeFile", failureReason: "末条工具失败原因：输出超时被截断" });

      const controller = (
        facade as unknown as {
          runtime: { controller: { registerDelegatedChildrenAndCheckSummary(p: string, ids: string[]): Promise<void> } };
        }
      ).runtime.controller;
      await controller.registerDelegatedChildrenAndCheckSummary(parentId, [c1, c2, c3]);

      await waitForCondition(async () => {
        if (summaryPrompts.length < 1) return false;
        return mainCalls >= 1;
      }, "主汇总唤醒回合已发出");

      const prompt1 = summaryPrompts[0]!;
      expect(prompt1).toContain("summary失败字段：磁盘空间不足");
      expect(prompt1).toContain("末条工具失败原因：输出超时被截断");
      expect(prompt1).not.toContain("早期失败原因旧值");
      expect(prompt1).toContain("引用子任务失败原因时必须以下方提供的事实为准，禁止推断或编造未提供的原因");
      expect(prompt1).toContain("禁止在回复正文中复述完成标记");
      const c3Line = prompt1.split("\n").find((l) => l.startsWith(`- ${c3}：done`));
      expect(c3Line).toBeDefined();
      expect(c3Line!).not.toContain("机器记录失败原因");

      // 汇总回复本身引用机器原因落盘
      await waitForCondition(async () => {
        const ids = await fs.readdir(path.join(stateDirectory, "missions"));
        for (const id of ids) {
          if (id === parentId || id === c1 || id === c2 || id === c3) continue;
          if ((await readSummaryStatus(stateDirectory, id)) === "done") {
            const rawH = await fs.readFile(path.join(stateDirectory, "run-history", id + ".json"), "utf8").catch(() => "");
            if (rawH.includes("根据事实汇报")) return true;
          }
        }
        return false;
      }, "汇总回复引用机器原因落 run-history");

      // 向后兼容：旧输入 childOutcomes 无 failureReason 字段时类型合法且 prompt 不注入任何失败原因括号
      const before = summaryPrompts.length;
      await facade.deliverMainAgentCompletionSummary({
        parentMissionIdentifier: parentId,
        childMissionIdentifiers: [c3],
        childOutcomes: [{ missionIdentifier: c3, status: "done" }],
        projectIdentifier: null,
        conversationIdentifier: null,
        mainAgentInstanceIdentifier: null,
      });
      await waitForCondition(() => summaryPrompts.length > before, "旧形状 childOutcomes 汇总 prompt 到达");
      const promptLegacy = summaryPrompts.at(-1)!;
      expect(promptLegacy).toContain("引用子任务失败原因时必须以下方提供的事实为准，禁止推断或编造未提供的原因");
      expect(promptLegacy).not.toContain("机器记录失败原因：");


    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("验收唤醒 deliverAgentDelegatedChildrenReview prompt 同样注入 failureReason 与硬规则（直接传参核验）", async () => {
    const stateDirectory = await makeTempDir("astarray-v16-rev-fact-state-");
    const l2Id = "l2-review-fact";
    let reviewPrompt = "";
    const server = await startFakeProvider((body) => {
      if (body.includes("请验收产物、决定返工")) {
        const parsed = JSON.parse(body) as { messages: Array<{ role: string; content?: unknown }> };
        reviewPrompt = parsed.messages.filter((m) => m.role === "user" && typeof m.content === "string").map((m) => String(m.content)).join("\n");
        return sseText("验收结论说明");
      }
      return sseText("ok");
    });
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const { AgentProfileRegistry } = await import("../../../packages/core/src/orchestration/agent-profile-registry.js");
      const { AgentCreationRegistry } = await import("../../../packages/core/src/orchestration/agent-parent-binding-store.js");
      await new AgentProfileRegistry({ stateDirectory }).register({ agentInstanceIdentifier: "l1-rev-fact", projectIdentifier: null, displayName: "L1", hierarchyLevel: 1, parentAgentInstanceIdentifier: null, modelIdentifier: null });
      await new AgentProfileRegistry({ stateDirectory }).register({ agentInstanceIdentifier: l2Id, projectIdentifier: null, displayName: "L2", hierarchyLevel: 2, parentAgentInstanceIdentifier: "l1-rev-fact", modelIdentifier: null });
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({ agentInstanceId: l2Id, createdByAgentInstanceId: "l1-rev-fact" });
      try {
        await facade.deliverAgentDelegatedChildrenReview({
          parentMissionIdentifier: "wait-parent-fact",
          reviewRound: 1,
          ownerAgentInstanceIdentifier: l2Id,
          ownerHierarchyLevel: 2,
          childMissionIdentifiers: ["ch-r"],
          childOutcomes: [{ missionIdentifier: "ch-r", status: "blocked", failureReason: "验收侧机器原因：依赖未产出" }],
          projectIdentifier: null,
          conversationIdentifier: null,
        });
        await waitForCondition(() => reviewPrompt !== "", "验收 prompt 已捕获");
        expect(reviewPrompt).toContain("验收侧机器原因：依赖未产出");
        expect(reviewPrompt).toContain("引用子任务失败原因时必须以下方提供的事实为准，禁止推断或编造未提供的原因");
      } finally {
        // inner close handled outer
      }
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("修复 8：内部完成标记在升格层剥离且 run-history 原文保留", () => {
  it("stripInternalCompletionMarkers 纯函数处理单行/多行附带 JSON 负载与普通散文提及", () => {
    expect(stripInternalCompletionMarkers("前文\nASTARRAY_TASK_COMPLETION_V1 {\"a\":1}\n后文")).toBe("前文\n后文");
    expect(stripInternalCompletionMarkers("前文\nASTARRAY_TASK_COMPLETION_V1\n{\n  \"a\": 1\n}\n后文")).toBe("前文\n后文");
    expect(stripInternalCompletionMarkers("请注意不要在正文输出 ASTARRAY_TASK_COMPLETION_V1 标记。")).toBe("请注意不要在正文输出 ASTARRAY_TASK_COMPLETION_V1 标记。");
  });

  it("含标记的回复经 RunHistoryStore.read 升格读取视图剥离标记（与 UI 取 payload.text 同口径），磁盘 run-history 逐字保留原文", async () => {
    const stateDirectory = await makeTempDir("astarray-v16-strip-state-");
    const server = await startFakeProvider(() => sseText("ok"));
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      await facade.submitMainAgentReply({
        sessionId: "session-v16s3",
        prompt: "用户提问",
        replyText: "给用户的第一段结论\nASTARRAY_TASK_COMPLETION_V1 {\"completedTaskIdentifiers\":[\"T-001\"],\"claimedStatus\":\"complete\"}\n给用户的补充结论",
        projectIdentifier: "project-strip",
        conversationIdentifier: "conv-strip",
        targetAgentInstanceIdentifier: "main-strip-agent",
      });
      const rhDir = path.join(stateDirectory, "run-history");
      const files = await fs.readdir(rhDir);
      const file = files.find((f) => f.endsWith(".json"))!;
      const realMissionId = path.basename(file, ".json");

      const rawOnDisk = await fs.readFile(path.join(rhDir, file), "utf8");
      expect(rawOnDisk).toContain("ASTARRAY_TASK_COMPLETION_V1");
      expect(rawOnDisk).toContain("completedTaskIdentifiers");

      const readView = await new RunHistoryStore({ baseDirectory: stateDirectory }).read(realMissionId);
      expect(readView.kind).toBe("valid");
      const bubbleTexts: string[] = [];
      if (readView.kind === "valid") {
        for (const seg of readView.document.segments) {
          for (const ev of seg.events) {
            if (ev.kind !== "model-note") continue;
            const payload = JSON.parse(ev.payloadJson) as { text?: unknown };
            // 与 UI mission-reply.ts extractModelNoteText 同一口径读取 text 字段
            if (typeof payload.text === "string") bubbleTexts.push(payload.text);
          }
        }
      }
      expect(bubbleTexts.length).toBeGreaterThanOrEqual(1);
      for (const text of bubbleTexts) {
        expect(text).not.toContain("ASTARRAY_TASK_COMPLETION_V1");
        expect(text).not.toContain("completedTaskIdentifiers");
      }
      const bubbleText = bubbleTexts.at(-1)!;
      expect(bubbleText).toBe("给用户的第一段结论\n给用户的补充结论");
      // preserveProtocolMarkers: true 原文视图仍可读回完整标记原文
      const rawView = await new RunHistoryStore({ baseDirectory: stateDirectory }).read(realMissionId, { preserveProtocolMarkers: true });
      expect(JSON.stringify(rawView)).toContain("ASTARRAY_TASK_COMPLETION_V1");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("修复 9：blocked mission 的小 .tmp 噪声清理边界", () => {
  it("blocked 终态仅清理本 mission 成功创建记录指向的 ≤64B .tmp 并落 note；其它 mission/非 .tmp/大文件/既有文件与 done 不动", async () => {
    const stateDirectory = await makeTempDir("astarray-v16-tmp-state-");
    const workspaceRoot = await makeTempDir("astarray-v16-tmp-ws-");
    await fs.mkdir(path.join(workspaceRoot, "review"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, "review", "verification.tmp"), "placeholder", "utf8");
    await fs.writeFile(path.join(workspaceRoot, "review", "big.tmp"), "x".repeat(200), "utf8");
    await fs.writeFile(path.join(workspaceRoot, "review", "keep.log"), "keep", "utf8");
    await fs.writeFile(path.join(workspaceRoot, "review", "other-mission.tmp"), "small12B", "utf8");
    await fs.writeFile(path.join(workspaceRoot, "review", "user-existing.tmp"), "user1234", "utf8");

    const server = await startFakeProvider(() => sseText("ok"));
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      const { AgentProfileRegistry } = await import("../../../packages/core/src/orchestration/agent-profile-registry.js");
      await new AgentProfileRegistry({ stateDirectory }).register({ agentInstanceIdentifier: l1Id, projectIdentifier: null, displayName: "L1", hierarchyLevel: 1, parentAgentInstanceIdentifier: null, modelIdentifier: null });

      const controller = (facade as unknown as {
        runtime: { controller: { finalizeMissionStatus(id: string, st: "done" | "blocked"): Promise<void> } };
      }).runtime.controller;
      const missionManager = (
        facade as unknown as { runtime: { controller: { options: { missionManager: { createMission(i: Record<string, unknown>): Promise<unknown>; updateMissionStatus(id: string, s: string): Promise<unknown> } } } } }
      ).runtime.controller.options.missionManager;

      const store = new RunHistoryStore({ baseDirectory: stateDirectory });
      const seedMissionWithCreates = async (id: string, files: string[]): Promise<void> => {
        await missionManager.createMission({
          missionId: id,
          mode: "assist",
          prompt: "测试任务 " + id,
          taskNodes: [{ id: "T-001", description: "任务", dependsOn: [], taskType: "data", toolNames: ["createProjectFile"], assignedAgentId: null, status: "pending", resultLocation: null }],
          origin: { kind: "user" },
          taskPlanningOutcome: "legacy-single-node",
        });
        for (const f of files) {
          await store.recordToolCall({
            missionIdentifier: id,
            toolName: "createProjectFile",
            outputText: "已新建项目文件: " + f,
            argumentsJson: JSON.stringify({ filePath: f, content: "..." }),
          });
        }
      };

      const mA = "mission-tmp-blocked";
      const mOther = "mission-tmp-other";
      const mDone = "mission-tmp-done";
      await seedMissionWithCreates(mA, ["review/verification.tmp", "review/big.tmp", "review/keep.log"]);
      await seedMissionWithCreates(mOther, ["review/other-mission.tmp"]);
      await seedMissionWithCreates(mDone, ["review/user-existing.tmp"]);

      const wsMap = (controller as unknown as { missionWorkspaceRootPaths: Map<string, string> }).missionWorkspaceRootPaths;
      for (const id of [mA, mOther, mDone]) wsMap.set(id, workspaceRoot);
      await controller.finalizeMissionStatus(mA, "blocked");
      expect(await readSummaryStatus(stateDirectory, mA)).toBe("blocked");
      // 命中本 mission 记录 + .tmp + ≤64B ⇒ 删除
      await expect(fs.stat(path.join(workspaceRoot, "review", "verification.tmp"))).rejects.toThrow();
      // 大 .tmp、非 .tmp、其它 mission 创建、未在本 mission 记录 ⇒ 全部保留
      expect((await fs.stat(path.join(workspaceRoot, "review", "big.tmp"))).size).toBe(200);
      expect((await fs.stat(path.join(workspaceRoot, "review", "keep.log"))).size).toBe(4);
      expect((await fs.stat(path.join(workspaceRoot, "review", "other-mission.tmp"))).size).toBeGreaterThan(0);
      expect((await fs.stat(path.join(workspaceRoot, "review", "user-existing.tmp"))).size).toBe(8);

      const notesA = await store.read(mA, { preserveProtocolMarkers: true });
      const texts: string[] = [];
      if (notesA.kind === "valid") {
        for (const e of notesA.document.segments.flatMap((s) => s.events)) {
          if (e.kind === "model-note") texts.push(JSON.parse(e.payloadJson).text as string);
        }
      }
      const cleanupNote = texts.find((n) => n.includes("[临时文件清理]"));
      expect(cleanupNote).toBeDefined();
      expect(cleanupNote!).toContain("review/verification.tmp");
      expect(cleanupNote!).not.toContain("big.tmp");

      // done mission 落 done 不触发清理：user-existing.tmp 由 mDone 记录创建但落 done 仍保留
      await controller.finalizeMissionStatus(mDone, "done");
      expect(await readSummaryStatus(stateDirectory, mDone)).toBe("done");
      expect((await fs.stat(path.join(workspaceRoot, "review", "user-existing.tmp"))).size).toBe(8);
      void mOther;
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
