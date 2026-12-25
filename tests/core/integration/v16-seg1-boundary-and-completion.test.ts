/**
 * V16 段 1：写目标自动并入可读、虚假 PASS 完成门禁（交付目标被拒且未读写→blocked）、提示文案升级、adjust 修订 readableFileList。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";
import { CentralTaskClosureService } from "../../../packages/core/src/orchestration/central-task-closure-service.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { BUILTIN_TOOL_DESCRIPTORS, executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import type { BuiltinToolExecutionContext } from "../../../packages/core/src/tools/builtins.js";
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
    "已完成 PASS。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:v16s1",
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

function getUserText(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  return (parsed.messages ?? [])
    .filter((m) => m.role === "user" && typeof m.content === "string")
    .map((m) => m.content as string)
    .join("\n");
}

async function startFakeProvider(handler: (body: string) => string | Promise<string>): Promise<{
  endpoint: string;
  bodies: string[];
}> {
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
    maximumLoopIterations: 12,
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
  facade.createSession({ sessionId: "session-v16", mode: "assist" });
  return facade;
}

async function registerL1L2L3(stateDirectory: string, facade: AstarrayApplicationFacade, l2Id: string, l3Id: string): Promise<string> {
  const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
  const profiles = new AgentProfileRegistry({ stateDirectory });
  for (const item of [
    { id: l1Id, level: 1, parentId: null as string | null },
    { id: l2Id, level: 2, parentId: l1Id as string | null },
    { id: l3Id, level: 3, parentId: l2Id as string | null },
  ]) {
    await profiles.register({
      agentInstanceIdentifier: item.id,
      projectIdentifier: null,
      displayName: item.id,
      hierarchyLevel: item.level,
      parentAgentInstanceIdentifier: item.parentId,
      modelIdentifier: null,
    });
  }
  const creations = new AgentCreationRegistry({ stateDirectory });
  for (const item of [{ id: l2Id, by: l1Id }, { id: l3Id, by: l2Id }]) {
    await creations.registerCreatedAgent({ agentInstanceId: item.id, createdByAgentInstanceId: item.by });
  }
  return l1Id;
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

async function readModelNotes(stateDirectory: string, missionId: string): Promise<string[]> {
  try {
    const raw = JSON.parse(
      await fs.readFile(path.join(stateDirectory, "run-history", missionId + ".json"), "utf8"),
    ) as { segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }> };
    const notes: string[] = [];
    for (const event of (raw.segments ?? []).flatMap((s) => s.events ?? [])) {
      if (event.kind !== "model-note" || typeof event.payloadJson !== "string") continue;
      const payload = JSON.parse(event.payloadJson) as { text?: unknown };
      if (typeof payload.text === "string") notes.push(payload.text);
    }
    return notes;
  } catch {
    return [];
  }
}

async function readBoundaryDeniedLines(stateDirectory: string): Promise<Array<Record<string, unknown>>> {
  try {
    const raw = await fs.readFile(path.join(stateDirectory, "read-view-events.jsonl"), "utf8");
    return raw
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "")
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((e) => e["kind"] === "boundary-denied");
  } catch {
    return [];
  }
}

async function readAllCentralDocs(stateDirectory: string): Promise<Array<{ ownerAgentInstanceId: string; sequenceId: string; revision: number; nodes: Array<Record<string, unknown>> }>> {
  const docs: Array<{ ownerAgentInstanceId: string; sequenceId: string; revision: number; nodes: Array<Record<string, unknown>> }> = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name === "state.json") {
        docs.push(JSON.parse(await fs.readFile(full, "utf8")));
      }
    }
  };
  await walk(path.join(stateDirectory, "central-tasks"));
  return docs;
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

describe("V16 修复 1：写目标自动并入可读清单", () => {
  it("declared readableFileList 漏写目标时并集去重保序，落盘与 prompt 机器块一致，L3 读写自己的目标不触发 boundary-denied", async () => {
    const stateDirectory = await makeTempDir("astarray-v16-union-state-");
    const workspaceRoot = await makeTempDir("astarray-v16-union-ws-");
    await fs.mkdir(path.join(workspaceRoot, "outputs", "a"), { recursive: true });
    await fs.mkdir(path.join(workspaceRoot, "outputs", "b"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, "outputs", "a", "report.md"), "PARTNER_REPORT_CONTENT", "utf8");

    const l2Id = "l2-v16-union";
    const l3Id = "l3-v16-union";
    const l3Bodies: string[] = [];

    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2")) {
        if (!body.includes('"role":"tool"')) {
          return sseToolCall(
            "agent_delegate",
            {
              tasks: [
                {
                  description: "汇总对方报告并产出核对清单",
                  targetAgentInstanceIdentifier: l3Id,
                  readableFileList: ["outputs/a/report.md"],
                  assignedFileList: ["outputs/b/checklist.json"],
                  executionPath: "outputs/b",
                  allowedToolNames: ["readFile", "createProjectFile"],
                },
              ],
            },
            "v16-union-delegate",
          );
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L3")) {
        l3Bodies.push(body);
        const turn = l3Bodies.length;
        if (turn === 1) return sseToolCall("createProjectFile", { filePath: "outputs/b/checklist.json", content: "MY_OWN_CHECKLIST" }, "u-c1");
        if (turn === 2) return sseToolCall("readFile", { filePath: "outputs/b/checklist.json" }, "u-c2");
        if (turn === 3) return sseToolCall("readFile", { filePath: "outputs/a/report.md" }, "u-c3");
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      await registerL1L2L3(stateDirectory, facade, l2Id, l3Id);
      const parent = await facade.submitTask({
        sessionId: "session-v16",
        taskIdentifier: "v16-union-l2",
        prompt: "L2 派任务给 L3",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: l2Id,
      });
      void parent;
      await waitForCondition(() => l3Bodies.length >= 4, "L3 完成 4 轮模型调用");

      // 并集顺序：declared ["outputs/a/report.md"] → assigned ["outputs/b/checklist.json"] → executionPath ["outputs/b"]，无重复
      const expectedReadable = ["outputs/a/report.md", "outputs/b/checklist.json", "outputs/b"];
      const nodes = (await readAllCentralDocs(stateDirectory)).flatMap((d) => d.nodes);
      const node = nodes.find(
        (n) => typeof n["readableFileList"] !== "undefined" && (n["readableFileList"] as string[]).includes("outputs/a/report.md"),
      );
      expect(node).toBeDefined();
      expect(node!["readableFileList"]).toEqual(expectedReadable);

      const userText = getUserText(l3Bodies[0]!);
      expect(userText).toContain("【系统生成的可读文件范围");
      for (const item of expectedReadable) expect(userText).toContain("- " + item);
      // 并集结果顺序在 prompt 机器块里也按序出现
      const blockLines = userText.split("\n").filter((line) => line.startsWith("- "));
      expect(blockLines).toEqual(["- outputs/a/report.md", "- outputs/b/checklist.json", "- outputs/b"]);

      // L3 读自己写目标成功且全程无 boundary-denied
      expect(l3Bodies[2]).toContain("MY_OWN_CHECKLIST");
      expect(l3Bodies[3]).toContain("PARTNER_REPORT_CONTENT");
      const denied = await readBoundaryDeniedLines(stateDirectory);
      expect(denied.filter((e) => e["agentInstanceId"] === l3Id)).toHaveLength(0);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("V16 修复 2：交付目标虚假 PASS 完成门禁", () => {
  async function runScenario(mode: "false-pass" | "normal-read" | "review-exempt"): Promise<{
    status: string | null;
    notes: string[];
  }> {
    const stateDirectory = await makeTempDir("astarray-v16-gate-state-");
    const workspaceRoot = await makeTempDir("astarray-v16-gate-ws-");
    await fs.mkdir(path.join(workspaceRoot, "outputs", "a"), { recursive: true });
    await fs.mkdir(path.join(workspaceRoot, "outputs", "b"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, "outputs", "a", "report.md"), "ALLOWED_A", "utf8");
    await fs.writeFile(path.join(workspaceRoot, "outputs", "b", "checklist.json"), "TARGET_JSON_CONTENT", "utf8");

    let workerTurn = 0;
    const workerBodies: string[] = [];
    const finalReplyGate = deferred();
    const workerId = "l3-v16-gate";
    let facadeForHook: AstarrayApplicationFacade | null = null;

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L3")) {
        workerBodies.push(body);
        workerTurn += 1;
        if (workerTurn === 1) return sseToolCall("readFile", { filePath: "outputs/a/report.md" }, "g-c1");
        if (mode === "normal-read" && workerTurn === 2) {
          return sseToolCall("readFile", { filePath: "outputs/b/checklist.json" }, "g-c2-normal");
        }
        if (mode !== "normal-read" && workerTurn === 2) {
          return sseToolCall("readFile", { filePath: "outputs/b/checklist.json" }, "g-c2-denied");
        }
        if (mode === "review-exempt" && workerTurn === 3) {
          await finalReplyGate.promise;
        }
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    facadeForHook = facade;
    void facadeForHook;
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      const profiles = new AgentProfileRegistry({ stateDirectory });
      await profiles.register({ agentInstanceIdentifier: l1Id, projectIdentifier: null, displayName: "L1", hierarchyLevel: 1, parentAgentInstanceIdentifier: null, modelIdentifier: null });
      const l2MidId = workerId + "-l2-mid";
      await profiles.register({ agentInstanceIdentifier: l2MidId, projectIdentifier: null, displayName: "L2", hierarchyLevel: 2, parentAgentInstanceIdentifier: l1Id, modelIdentifier: null });
      await profiles.register({ agentInstanceIdentifier: workerId, projectIdentifier: null, displayName: "L3", hierarchyLevel: 3, parentAgentInstanceIdentifier: l2MidId, modelIdentifier: null });
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({ agentInstanceId: workerId, createdByAgentInstanceId: l1Id });

      const controller = (facade as unknown as { runtime: { controller: { handleUserMessage(m: string, o: Record<string, unknown>): Promise<string> } } }).runtime.controller;
      const missionId = await controller.handleUserMessage("V16_GATE_TASK " + mode, {
        sessionIdentifier: "session-v16",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: workerId,
        requestedDelegatedToolNames: ["readFile"],
        assignedFileList: ["outputs/b/checklist.json"],
        ...(mode === "normal-read" ? {} : { readableFileList: ["outputs/a/report.md"] }),
        agentIdentityProfile: {
          agentInstanceIdentifier: workerId,
          displayName: "L3",
          hierarchyLevel: 3,
          parentAgentInstanceIdentifier: l2MidId,
          isUserCreated: false,
        },
      });
      if (mode === "review-exempt") {
        await waitForCondition(() => workerTurn >= 3, "验收回合已读到 boundary-denied 并停在最终回复前");
        (
          facade as unknown as {
            runtime: { controller: { registerReviewMissionLink(r: string, w: string, n: number): void } };
          }
        ).runtime.controller.registerReviewMissionLink(missionId, "wait-exempt-parent", 1);
        finalReplyGate.resolve();
      }

      await waitForCondition(
        async () => {
          const st = await readSummaryStatus(stateDirectory, missionId);
          return st === "done" || st === "blocked";
        },
        mode + " 终态落盘",
      );
      const status = await readSummaryStatus(stateDirectory, missionId);
      const notes = await readModelNotes(stateDirectory, missionId);
      await facade.shutdown().catch(() => undefined);
      return { status, notes };
    } finally {
      finalReplyGate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  }

  it("目标被 boundary-denied 且从未成功读写却报 PASS ⇒ 落 blocked 而非 done，落指定 model-note", async () => {
    const { status, notes } = await runScenario("false-pass");
    expect(status).toBe("blocked");
    expect(notes.some((n) => n.includes("声明交付目标从未成功读取/写入，存在 1 次门禁拒绝"))).toBe(true);
  });

  it("正常读过目标文件的 mission 正常落 done，不触发虚假 PASS 门禁", async () => {
    const { status, notes } = await runScenario("normal-read");
    expect(status).toBe("done");
    expect(notes.some((n) => n.includes("声明交付目标从未成功读取/写入"))).toBe(false);
  });

  it("验收回合（已登记 rollup 链接的 review mission）豁免该门禁，同样情形仍落 done", async () => {
    const { status } = await runScenario("review-exempt");
    expect(status).toBe("done");
  });
});

describe("V16 修复 3b：closeCentralTask adjust 修订 readableFileList 与 resolver 生效", () => {
  it("adjust 工具链透传并持久化新 readableFileList，原任务后续 resolver 返回新清单（新清单内文件可读）", async () => {
    const stateDirectory = await makeTempDir("astarray-v16-adj-state-");
    const workspaceRoot = await makeTempDir("astarray-v16-adj-ws-");
    await fs.mkdir(path.join(workspaceRoot, "docs"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, "docs", "old.txt"), "OLD_CONTENT", "utf8");
    await fs.writeFile(path.join(workspaceRoot, "docs", "new.txt"), "NEW_LIST_ALLOWED_CONTENT", "utf8");

    const l3Id = "l3-v16-adj";
    const beforeAdjustGate = deferred();
    const workerBodies: string[] = [];

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L3")) {
        workerBodies.push(body);
        if (workerBodies.length === 1) {
          await beforeAdjustGate.promise;
          return sseToolCall("readFile", { filePath: "docs/new.txt" }, "adj-read-new");
        }
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      const profiles = new AgentProfileRegistry({ stateDirectory });
      await profiles.register({ agentInstanceIdentifier: l1Id, projectIdentifier: null, displayName: "L1", hierarchyLevel: 1, parentAgentInstanceIdentifier: null, modelIdentifier: null });
      const l2ForAdj = "l2-v16-adj-mid";
      await profiles.register({ agentInstanceIdentifier: l2ForAdj, projectIdentifier: null, displayName: "L2", hierarchyLevel: 2, parentAgentInstanceIdentifier: l1Id, modelIdentifier: null });
      await profiles.register({ agentInstanceIdentifier: l3Id, projectIdentifier: null, displayName: "L3", hierarchyLevel: 3, parentAgentInstanceIdentifier: l2ForAdj, modelIdentifier: null });
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({ agentInstanceId: l3Id, createdByAgentInstanceId: l1Id });

      await (facade as unknown as { runtime: { controller: { handleUserMessage(m: string, o: Record<string, unknown>): Promise<string> } } }).runtime.controller.handleUserMessage(
        "ADJUST_L3_TASK 调整读清单测试",
        {
          sessionIdentifier: "session-v16",
          workspaceRootPath: workspaceRoot,
          targetAgentInstanceIdentifier: l3Id,
          requestedDelegatedToolNames: ["readFile"],
          readableFileList: ["docs/old.txt"],
          agentIdentityProfile: {
            agentInstanceIdentifier: l3Id,
            displayName: "L3",
            hierarchyLevel: 3,
            parentAgentInstanceIdentifier: l2ForAdj,
            isUserCreated: false,
          },
        },
      );

      await waitForCondition(() => workerBodies.length >= 1, "L3 首轮请求已到达且 central seed 已落盘");
      const docs = await readAllCentralDocs(stateDirectory);
      const doc = docs.find((d) => d.nodes.some((n) => typeof n["content"] === "string" && (n["content"] as string).includes("ADJUST_L3_TASK")));
      expect(doc).toBeDefined();
      const originalNode = doc!.nodes.find((n) => typeof n["content"] === "string" && (n["content"] as string).includes("ADJUST_L3_TASK"))!;
      const taskId = String(originalNode["taskId"]);
      const publisherId = String(originalNode["publisherId"]);

      const store = new CentralTaskStore({ stateDirectory });
      const closureService = new CentralTaskClosureService({ store });
      const afterReply = await store.registerPublisherReply({
        ownerAgentInstanceId: doc!.ownerAgentInstanceId,
        sequenceId: doc!.sequenceId,
        expectedRevision: doc!.revision,
        reply: {
          replyIdentifier: "reply-adjust-rg",
          taskId,
          publisherRecipientId: publisherId,
          summary: "请求扩界读新清单",
          status: "adjusted",
          createdAtIso: new Date().toISOString(),
          outboxState: "pending",
          idempotencyKey: "reply/adjust-rg",
        },
      });

      const closeContext = {
        closeCentralTask: async (closureInput: {
          taskId: string;
          expectedRevision: number;
          closureMode: "complete" | "defer" | "adjust";
          summary: string;
          publisherReplyIdentifier: string;
          adjustedTask?: {
            title: string;
            content: string;
            reason: string;
            assignedFileList?: string[];
            readableFileList?: string[];
          };
        }) => {
          const result = await closureService.closeCentralTask({
            ownerAgentInstanceId: doc!.ownerAgentInstanceId,
            sequenceId: doc!.sequenceId,
            expectedRevision: closureInput.expectedRevision,
            request: {
              taskSequenceId: doc!.sequenceId,
              ownerAgentInstanceId: doc!.ownerAgentInstanceId,
              centerTaskId: closureInput.taskId,
              expectedRevision: closureInput.expectedRevision,
              closureMode: closureInput.closureMode,
              summary: closureInput.summary,
              publisherReplyIdentifier: closureInput.publisherReplyIdentifier,
              ...(closureInput.adjustedTask === undefined ? {} : { adjustedTask: closureInput.adjustedTask }),
            },
          });
          return { closure: result.closure, revision: result.document.revision };
        },
      } as unknown as BuiltinToolExecutionContext;

      await executeBuiltinTool(
        "closeCentralTask",
        JSON.stringify({
          taskId,
          expectedRevision: afterReply.revision,
          closureMode: "adjust",
          summary: "修订读清单加入 new.txt",
          publisherReplyIdentifier: "reply-adjust-rg",
          adjustedTask: {
            title: "调整后的任务",
            content: "调整后读取 docs/new.txt",
            reason: "需要补充读取新交付物",
            readableFileList: ["docs/new.txt"],
          },
        }),
        closeContext,
      );

      // 存储层断言：替代节点持久化了新 readableFileList（契约 zod 未剥离）
      const updatedDoc = await store.read(doc!.ownerAgentInstanceId, doc!.sequenceId);
      const replacement = updatedDoc?.nodes.find((n) => typeof n.externalReference === "string" && n.externalReference.includes("adjusted-from:"));
      expect(replacement?.readableFileList).toEqual(["docs/new.txt"]);

      beforeAdjustGate.resolve();

      await waitForCondition(
        async () => {
          const ids = await fs.readdir(path.join(stateDirectory, "missions"));
          for (const id of ids) {
            if ((await readSummaryStatus(stateDirectory, id)) === "done" && workerBodies.length >= 2) {
              const promptMatch = (await readAllCentralDocs(stateDirectory)).some((d) => d.nodes.some((n) => typeof n["content"] === "string" && (n["content"] as string).includes("ADJUST_L3_TASK")));
              if (promptMatch) return true;
            }
          }
          return false;
        },
        "L3 读取新清单文件后 mission 正常落 done",
      );
      expect(workerBodies.length).toBeGreaterThanOrEqual(2);
      expect(workerBodies[1]).toContain("NEW_LIST_ALLOWED_CONTENT");
      expect(workerBodies[1]).not.toContain("任务分配文件清单");
      const denied = await readBoundaryDeniedLines(stateDirectory);
      expect(denied.some((e) => String(e["realPath"]).endsWith(path.join("docs", "new.txt")))).toBe(false);

      // schema 声明核对
      const closeDesc = BUILTIN_TOOL_DESCRIPTORS.find((d) => d.name === "closeCentralTask");
      const adjProps = (closeDesc!.inputSchema as { properties: Record<string, unknown> }).properties["adjustedTask"] as {
        properties: Record<string, unknown>;
      };
      expect(adjProps.properties).toHaveProperty("readableFileList");
      expect(adjProps.properties).toHaveProperty("assignedFileList");
    } finally {
      beforeAdjustGate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });
});
