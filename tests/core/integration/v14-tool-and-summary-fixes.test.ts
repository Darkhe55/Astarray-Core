/**
 * V14 验收修复集成测试（B1/B2 XML 工具转译全链、A1 主回合根落盘、A2 汇总根继承与未解析诊断）。
 * 全部使用本地 loopback 假 HTTP Provider，无外网请求。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import type { MissionManager } from "../../../packages/core/src/orchestration/mission-manager.js";
import type { AgentRuntime, TaskDependencyNode } from "../../../packages/core/src/core/types.js";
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

function completionMarker(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:v14",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

async function startFakeProvider(handler: (body: string, index: number) => string): Promise<{
  endpoint: string;
  bodies: string[];
}> {
  const bodies: string[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += String(chunk)));
    request.on("end", () => {
      const index = bodies.length;
      bodies.push(raw);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(handler(raw, index));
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
    maximumLoopIterations: 8,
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
  facade.createSession({ sessionId: "session-v14", mode: "assist" });
  return facade;
}

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

async function readSummary(
  stateDirectory: string,
  missionIdentifier: string,
): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(
      await fs.readFile(
        path.join(stateDirectory, "missions", missionIdentifier, "summary.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function findSummaryMissionByConversation(
  stateDirectory: string,
  conversationIdentifier: string,
): Promise<string | null> {
  const entries = await fs.readdir(path.join(stateDirectory, "missions")).catch(() => [] as string[]);
  for (const missionId of entries) {
    const summary = await readSummary(stateDirectory, missionId);
    if (summary?.["conversationIdentifier"] === conversationIdentifier) return missionId;
  }
  return null;
}

async function readRunHistoryModelNotes(stateDirectory: string, missionId: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(
      path.join(stateDirectory, "run-history", missionId + ".json"),
      "utf8",
    );
    const parsed = JSON.parse(raw) as {
      segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }>;
    };
    const texts: string[] = [];
    for (const event of (parsed.segments ?? []).flatMap((s) => s.events ?? [])) {
      if (event.kind !== "model-note" || typeof event.payloadJson !== "string") continue;
      const payload = JSON.parse(event.payloadJson) as { text?: unknown };
      if (typeof payload.text === "string") texts.push(payload.text);
    }
    return texts;
  } catch {
    return [];
  }
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 25_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

function getActiveMissionIds(facade: AstarrayApplicationFacade): string[] {
  return (
    facade as unknown as { runtime: { controller: { getActiveMissionIds(): string[] } } }
  ).runtime.controller.getActiveMissionIds();
}

describe("B1+B2：Worker XML 工具文本经真实 tool_calls 链执行并注入硬约束提示", () => {
  it("首轮输出 <readFile><filePath>…</filePath></readFile> 被转译执行、结果回填，二轮完成标记结案 done", async () => {
    const stateDirectory = await makeTempDir("astarray-v14-b-state-");
    const workspaceRoot = await makeTempDir("astarray-v14-b-ws-");
    await fs.mkdir(path.join(workspaceRoot, "inputs"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, "inputs", "SPEC.md"), "SPEC-CONTENT-V14-XYZ", "utf8");

    let workerCalls = 0;
    const server = await startFakeProvider(() => {
      workerCalls += 1;
      return workerCalls === 1
        ? sseText("<readFile>\n<filePath>inputs/SPEC.md</filePath>\n</readFile>")
        : sseText(completionMarker());
    });
    const facade = await createFacade(stateDirectory, server.endpoint, {
      isConversationMode: false,
    });
    try {
      const submitted = await facade.submitTask({
        sessionId: "session-v14",
        taskIdentifier: "v14-xml-task",
        prompt: "读取 inputs/SPEC.md 并给出结论",
        workspaceRootPath: workspaceRoot,
        allowedToolNames: ["readFile"],
      });
      const missionId = submitted.missionIdentifier!;
      await waitForCondition(
        async () =>
          (await readSummary(stateDirectory, missionId))?.["status"] === "done" &&
          !getActiveMissionIds(facade).includes(missionId),
        "Worker XML 转译后任务 done 收口",
      );

      expect(workerCalls).toBe(2);
      expect(getSystemContent(server.bodies[0]!)).toContain("【工具调用硬约束】");
      expect(getSystemContent(server.bodies[0]!)).toContain("严禁在正文输出 XML/伪代码形式的工具调用");

      const secondBody = JSON.parse(server.bodies[1]!) as {
        messages?: Array<{ role?: string; tool_call_id?: string; content?: unknown }>;
      };
      const toolMessage = (secondBody.messages ?? []).find((m) => m.role === "tool");
      expect(toolMessage).toBeDefined();
      expect(toolMessage!.tool_call_id).toMatch(/^textcall-/);
      expect(String(toolMessage!.content)).toContain("SPEC-CONTENT-V14-XYZ");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("A1+A2：主回合信封 workspaceRootPath 落盘与汇总根确定性继承", () => {
  it("A1：异步主回合 beginMainAgentTurnMission 把 workspaceRootPath 写入 summary.json", async () => {
    const stateDirectory = await makeTempDir("astarray-v14-a1-state-");
    const workspaceRoot = await makeTempDir("astarray-v14-a1-ws-");
    const server = await startFakeProvider(() => sseText("收到，正常答复"));
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const turn = await facade.submitConversationTurn({
        sessionId: "session-v14",
        prompt: "请确认收到这条消息",
        conversationIdentifier: "conv-v14-a1",
        workspaceRootPath: workspaceRoot,
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      const summary = await readSummary(stateDirectory, turn.missionIdentifier);
      expect(summary?.["workspaceRootPath"]).toBe(workspaceRoot);
      expect(summary?.["conversationIdentifier"]).toBe("conv-v14-a1");
      await waitForCondition(
        async () => (await readSummary(stateDirectory, turn.missionIdentifier))?.["status"] === "done",
        "主回合 done",
      );
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("A2：notifyParentTurnIfAllChildrenTerminal 从父 summary 读 workspaceRootPath 传给 port", async () => {
    const stateDirectory = await makeTempDir("astarray-v14-a2-port-state-");
    const workspaceRoot = await makeTempDir("astarray-v14-a2-port-ws-");
    const received: Array<{ workspaceRootPath?: string; conversationIdentifier: string | null }> = [];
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
        received.push({
          ...(event.workspaceRootPath === undefined ? {} : { workspaceRootPath: event.workspaceRootPath }),
          conversationIdentifier: event.conversationIdentifier,
        });
      },
    });
    try {
      const missionManager = (
        runtime.controller as unknown as { options: { missionManager: MissionManager } }
      ).options.missionManager;
      const taskNode = {
        id: "P-1",
        description: "父任务",
        dependsOn: [],
        taskType: "data",
        toolNames: [],
        assignedAgentId: null,
        status: "pending",
        resultLocation: null,
      } satisfies TaskDependencyNode;
      await missionManager.createMission({
        missionId: "parent-a2-v14",
        mode: "assist",
        prompt: "父主回合信封",
        taskNodes: [taskNode],
        origin: { kind: "user" },
        conversationIdentifier: "conv-parent-a2-v14",
      });
      const parentSummaryPath = path.join(stateDirectory, "missions", "parent-a2-v14", "summary.json");
      const rawSummary = JSON.parse(await fs.readFile(parentSummaryPath, "utf8")) as Record<string, unknown>;
      rawSummary["workspaceRootPath"] = workspaceRoot;
      await fs.writeFile(parentSummaryPath, JSON.stringify(rawSummary, null, 2), "utf8");

      for (const childId of ["c-v14-1", "c-v14-2"]) {
        await missionManager.createMission({
          missionId: childId,
          mode: "assist",
          prompt: "子任务 " + childId,
          taskNodes: [taskNode],
          origin: { kind: "agent-delegation" },
        });
        await missionManager.updateMissionStatus(childId, "done");
      }
      await runtime.controller.registerDelegatedChildrenAndCheckSummary("parent-a2-v14", ["c-v14-1", "c-v14-2"]);

      expect(received).toHaveLength(1);
      expect(received[0]).toEqual({
        workspaceRootPath: workspaceRoot,
        conversationIdentifier: "conv-parent-a2-v14",
      });
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });

  it("A2：deliverMainAgentCompletionSummary 优先用 port 根；两根皆无时仍提交并落未解析 model-note", async () => {
    const stateDirectory = await makeTempDir("astarray-v14-a2-sdk-state-");
    const workspaceRoot = await makeTempDir("astarray-v14-a2-sdk-ws-");
    const server = await startFakeProvider(() => sseText("汇总结果已汇报"));
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      await facade.deliverMainAgentCompletionSummary({
        parentMissionIdentifier: "parent-done-1",
        childMissionIdentifiers: ["child-1"],
        childOutcomes: [{ missionIdentifier: "child-1", status: "done" }],
        projectIdentifier: null,
        conversationIdentifier: "conv-a2-port-root",
        mainAgentInstanceIdentifier: null,
        workspaceRootPath: workspaceRoot,
      });
      const portRootMissionId = await findSummaryMissionByConversation(stateDirectory, "conv-a2-port-root");
      expect(portRootMissionId).not.toBeNull();
      await waitForCondition(
        async () => (await readSummary(stateDirectory, portRootMissionId!))?.["status"] === "done",
        "port 根汇总回合 done",
      );
      expect((await readSummary(stateDirectory, portRootMissionId!))?.["workspaceRootPath"]).toBe(workspaceRoot);
      const portRootNotes = await readRunHistoryModelNotes(stateDirectory, portRootMissionId!);
      expect(portRootNotes.some((text) => text.includes("工作区根未解析到"))).toBe(false);

      await facade.deliverMainAgentCompletionSummary({
        parentMissionIdentifier: "parent-done-2",
        childMissionIdentifiers: ["child-2"],
        childOutcomes: [{ missionIdentifier: "child-2", status: "done" }],
        projectIdentifier: null,
        conversationIdentifier: "conv-a2-no-root",
        mainAgentInstanceIdentifier: null,
      });
      const noRootMissionId = await findSummaryMissionByConversation(stateDirectory, "conv-a2-no-root");
      expect(noRootMissionId).not.toBeNull();
      await waitForCondition(
        async () => (await readSummary(stateDirectory, noRootMissionId!))?.["status"] === "done",
        "无根汇总回合仍正常提交并 done",
      );
      const noRootNotes = await readRunHistoryModelNotes(stateDirectory, noRootMissionId!);
      expect(noRootNotes).toContain("工作区根未解析到，汇总工具基于登记根");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
