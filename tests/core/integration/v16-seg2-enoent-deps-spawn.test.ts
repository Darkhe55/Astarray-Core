/**
 * V16 段 2：修复 4 ENOENT 信息性与阈值豁免、修复 5 dependsOn 编排提示、修复 6 返工重叠 spawn 提示。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { DomainError } from "../../../packages/core/src/core/errors.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { BackupVault } from "../../../packages/core/src/tools/backup-vault.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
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
      taskExecutionId: "task-exec:v16s2",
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

function lastToolPayload(body: string): Record<string, unknown> {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const toolMsgs = (parsed.messages ?? []).filter((m) => m.role === "tool" && typeof m.content === "string");
  const last = toolMsgs.at(-1);
  if (last === undefined) return {};
  try {
    return JSON.parse(String(last.content)) as Record<string, unknown>;
  } catch {
    return { raw: String(last.content) };
  }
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
          response.end("err");
        });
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
  facade.createSession({ sessionId: "session-v16s2", mode: "assist" });
  return facade;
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

async function readToolFailureReasons(stateDirectory: string, missionId: string): Promise<string[]> {
  try {
    const doc = JSON.parse(
      await fs.readFile(path.join(stateDirectory, "run-history", missionId + ".json"), "utf8"),
    ) as { segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }> };
    const reasons: string[] = [];
    for (const event of (doc.segments ?? []).flatMap((s) => s.events ?? [])) {
      if (event.kind !== "tool-failure" || typeof event.payloadJson !== "string") continue;
      const p = JSON.parse(event.payloadJson) as { toolName?: unknown; failureReason?: unknown };
      if (typeof p.failureReason === "string") reasons.push(`${String(p.toolName)}:${p.failureReason}`);
    }
    return reasons;
  } catch {
    return [];
  }
}

async function registerL1L2L3(stateDirectory: string, facade: AstarrayApplicationFacade, l2Id: string, l3Id?: string): Promise<string> {
  const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
  const profiles = new AgentProfileRegistry({ stateDirectory });
  await profiles.register({ agentInstanceIdentifier: l1Id, projectIdentifier: null, displayName: "L1", hierarchyLevel: 1, parentAgentInstanceIdentifier: null, modelIdentifier: null });
  await profiles.register({ agentInstanceIdentifier: l2Id, projectIdentifier: null, displayName: "L2", hierarchyLevel: 2, parentAgentInstanceIdentifier: l1Id, modelIdentifier: null });
  if (l3Id !== undefined) {
    await profiles.register({ agentInstanceIdentifier: l3Id, projectIdentifier: null, displayName: "L3", hierarchyLevel: 3, parentAgentInstanceIdentifier: l2Id, modelIdentifier: null });
  }
  const creations = new AgentCreationRegistry({ stateDirectory });
  await creations.registerCreatedAgent({ agentInstanceId: l2Id, createdByAgentInstanceId: l1Id });
  if (l3Id !== undefined) await creations.registerCreatedAgent({ agentInstanceId: l3Id, createdByAgentInstanceId: l2Id });
  return l1Id;
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

async function readMissionWorkArchiveText(stateDirectory: string, missionId: string): Promise<string> {
  let text = "";
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.name === "work-archive.json") text += await fs.readFile(full, "utf8").catch(() => "");
    }
  };
  await walk(path.join(stateDirectory, "missions", missionId));
  return text;
}

describe("修复 4：ENOENT 信息性文案与连续失败阈值豁免", () => {
  it("单元：readFile/listDirectory 不存在返回专用 path-not-found 与指定文案；boundary-denied 与工作区外拒绝不被混淆", async () => {
    const base = await makeTempDir("astarray-v16-enoent-unit-");
    const ws = path.join(base, "ws");
    const st = path.join(base, "state");
    await fs.mkdir(path.join(ws, "inputs"), { recursive: true });
    await fs.writeFile(path.join(ws, "inputs", "real.txt"), "real", "utf8");
    const vault = new BackupVault({ baseDirectory: st });
    await vault.initialize();

    const context = {
      workspaceBoundary: new WorkspaceBoundary(ws),
      temporaryDirectoryPath: st,
      requestingAgentInstanceId: "l3-enoent-unit",
      backupServicePort: vault,
      vault,
      deletionController: null,
      protectedStoragePolicy: new ProtectedStoragePolicy({ stateDirectoryPath: st }),
      taskExecutionId: "task-exec:enoent-unit",
      resolveCallerHierarchyLevel: async () => 3,
      resolveAssignedFileList: async () => ["inputs"],
      recordReadViewEvent: async () => undefined,
    } as unknown as Parameters<typeof executeBuiltinTool>[2];

    for (const [tool, args] of [
      ["readFile", { filePath: "inputs/not-yet.csv" }],
      ["listDirectory", { directoryPath: "inputs/not-yet-dir" }],
    ] as const) {
      try {
        await executeBuiltinTool(tool, JSON.stringify(args), context);
        throw new Error("应当抛 ENOENT 信息错误");
      } catch (error) {
        expect(error instanceof DomainError).toBe(true);
        expect((error as DomainError).errorCode).toBe("path-not-found");
        expect((error as Error).message).toContain("文件/目录尚不存在，可能是依赖的下游产物尚未就绪；如确认路径正确，可稍后重试");
      }
    }

    // boundary-denied：清单外已存在文件仍走原拒绝语义，不变 ENOENT
    await expect(
      executeBuiltinTool("readFile", JSON.stringify({ filePath: "README.md" }), {
        ...context,
        resolveAssignedFileList: async () => ["outputs"],
      } as Parameters<typeof executeBuiltinTool>[2]),
    ).rejects.toThrow(/任务分配文件清单/);
    await fs.writeFile(path.join(ws, "README.md"), "hi", "utf8");
    try {
      await executeBuiltinTool("readFile", JSON.stringify({ filePath: "README.md" }), {
        ...context,
        resolveAssignedFileList: async () => ["outputs"],
      } as Parameters<typeof executeBuiltinTool>[2]);
      throw new Error("应被拒绝");
    } catch (error) {
      expect(error instanceof DomainError ? (error as DomainError).errorCode : "tool-execution-failed").not.toBe("path-not-found");
      expect((error as Error).message).toContain("任务分配文件清单");
    }
    // 工作区外越界路径不转 ENOENT
    await expect(
      executeBuiltinTool("readFile", JSON.stringify({ filePath: "../outside.csv" }), context),
    ).rejects.not.toThrow("path-not-found");
  });

  it("集成：连续 5 次 ENOENT（阈值 3）不触发 blocked 阈值且照常落 tool-failure；对照连续非 ENOENT 触发阈值", async () => {
    const stateA = await makeTempDir("astarray-v16-enoent-a-state-");
    const wsA = await makeTempDir("astarray-v16-enoent-a-ws-");
    await fs.mkdir(path.join(wsA, "inputs"), { recursive: true });
    let callsA = 0;
    const serverA = await startFakeProvider(() => {
      callsA += 1;
      if (callsA <= 5) return sseToolCall("readFile", { filePath: "inputs/not-ready.csv" }, "enoent-call-" + String(callsA));
      return sseText(completionMarker());
    });
    const facadeA = await createFacade(stateA, serverA.endpoint, { failureThreshold: 3 });
    try {
      const t = await facadeA.submitTask({
        sessionId: "session-v16s2",
        taskIdentifier: "enoent-loop-a",
        prompt: "FIX4_ENOENT_TASK 读下游产物",
        workspaceRootPath: wsA,
        allowedToolNames: ["readFile"],
      });
      const midA = t.missionIdentifier!;
      await waitForCondition(async () => (await readSummaryStatus(stateA, midA)) === "done", "5 次 ENOENT 后正常完成 done");
      expect(callsA).toBe(6);
      const histA = await fs.readFile(path.join(stateA, "run-history", midA + ".json"), "utf8");
      const archiveA = await readMissionWorkArchiveText(stateA, midA);
      expect(histA).toContain("尚不存在，可能是依赖的下游产物尚未就绪");
      expect(archiveA).not.toContain("连续失败达到阈值");
      expect((await readToolFailureReasons(stateA, midA)).some((r) => r.includes("尚不存在"))).toBe(true);
    } finally {
      await facadeA.shutdown().catch(() => undefined);
    }

    const stateB = await makeTempDir("astarray-v16-enoent-b-state-");
    const wsB = await makeTempDir("astarray-v16-enoent-b-ws-");
    await fs.mkdir(path.join(wsB, "inputs"), { recursive: true });
    await fs.mkdir(path.join(wsB, "outputs"), { recursive: true });
    await fs.writeFile(path.join(wsB, "inputs", "outside.txt"), "outside", "utf8");
    await fs.writeFile(path.join(wsB, "outputs", "allowed.txt"), "inside", "utf8");
    let callsB = 0;
    const serverB = await startFakeProvider(() => {
      callsB += 1;
      return sseToolCall("readFile", { filePath: "inputs/outside.txt" }, "denied-call-" + String(callsB));
    });
    const facadeB = await createFacade(stateB, serverB.endpoint, { failureThreshold: 3 });
    try {
      const tB = await facadeB.submitTask({
        sessionId: "session-v16s2",
        taskIdentifier: "enoent-loop-b",
        prompt: "FIX4_NON_ENOENT_TASK 对照越界失败",
        workspaceRootPath: wsB,
        assignedFileList: ["outputs/allowed.txt"],
        allowedToolNames: ["readFile"],
      });
      const midB = tB.missionIdentifier!;
      await waitForCondition(async () => {
        const st = await readSummaryStatus(stateB, midB);
        if (st !== "blocked" && st !== "failed") return false;
        const active = (
          facadeB as unknown as { runtime: { controller: { getActiveMissionIds(): string[] } } }
        ).runtime.controller.getActiveMissionIds();
        return !active.includes(midB);
      }, "连续非 ENOENT（boundary-denied）失败触发阈值后 mission 收口退出活跃循环");
      const histB = await fs.readFile(path.join(stateB, "run-history", midB + ".json"), "utf8").catch(() => "");
      const sumB = await fs.readFile(path.join(stateB, "missions", midB, "summary.json"), "utf8");
      const archiveText = await readMissionWorkArchiveText(stateB, midB);
      const combined = archiveText + histB;
      expect(combined).not.toContain("下游产物尚未就绪");
    } finally {
      await facadeB.shutdown().catch(() => undefined);
    }
  });
});

describe("修复 5：dependsOn 编排提示", () => {
  it("主决策 prompt 含 dependsOn 依赖规则；委派预检对无 dependsOn 验收语义任务附 hint、声明后不再附", async () => {
    const stateDirectory = await makeTempDir("astarray-v16-deps-state-");
    let l2Calls = 0;
    const l2Bodies: string[] = [];
    let mainSystemPrompt = "";
    const childGate = deferred();

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        mainSystemPrompt = sys;
        return sseText("直接回答无需创建任务");
      }
      if (sys.includes("层级 L2")) {
        l2Bodies.push(body);
        l2Calls += 1;
        if (l2Calls === 1) {
          return sseToolCall(
            "agent_spawn",
            {
              tasks: [
                { description: "编写并产出报告文件" },
                { description: "验收核对刚产出的报告产物" },
              ],
            },
            "dep-spawn-1",
          );
        }
        if (l2Calls === 2) {
          return sseToolCall(
            "agent_spawn",
            {
              tasks: [
                { description: "第二批产出文件甲", executionPath: "out-a" },
                { description: "review 核对第二批产出", dependsOn: ["task-produce-a"] },
              ],
            },
            "dep-spawn-2",
          );
        }
        return sseText(completionMarker());
      }
      await childGate.promise;
      return sseText(completionMarker());
    });
    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const turn = await facade.submitConversationTurn({
        sessionId: "session-v16s2",
        prompt: "你好直接回答即可",
        conversationIdentifier: "conv-deps-prompt",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("reply");
      expect(mainSystemPrompt).toContain("验收/检查/核对类任务组必须通过 dependsOn 依赖其验收对象的产出组，不得与产出组并发");
      expect(mainSystemPrompt).toContain("dependsOn");

      const l2Id = "l2-v16-deps";
      await registerL1L2L3(stateDirectory, facade, l2Id);
      const sub = await facade.submitTask({
        sessionId: "session-v16s2",
        taskIdentifier: "deps-l2-task",
        prompt: "L2 分批委派测试",
        targetAgentInstanceIdentifier: l2Id,
      });
      await waitForCondition(() => l2Calls >= 3, "L2 完成 3 次模型调用");

      expect(l2Calls).toBe(3);
      const firstHints = lastToolPayload(l2Bodies[1]!).delegationHints as string[] | undefined;
      expect(firstHints).toContain("检测到验收语义任务未声明依赖，如验收对象为本批产出物，请加 dependsOn 避免 ENOENT 竞态");
      const secondHints = lastToolPayload(l2Bodies[2]!).delegationHints as string[] | undefined;
      expect(secondHints ?? []).not.toContain("检测到验收语义任务未声明依赖，如验收对象为本批产出物，请加 dependsOn 避免 ENOENT 竞态");
      void sub;
    } finally {
      childGate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("修复 6：新建 spawn 同目标重叠提示（不拒绝）", () => {
  it("同 executionPath/assignedFileList 重叠的新 spawn 仍创建但附复用建议 hint；无重叠的新 spawn 无该 hint", async () => {
    const stateDirectory = await makeTempDir("astarray-v16-ovl-state-");
    const workspaceRoot = await makeTempDir("astarray-v16-ovl-ws-");
    await fs.mkdir(path.join(workspaceRoot, "docs"), { recursive: true });
    await fs.writeFile(path.join(workspaceRoot, "docs", "a.md"), "A", "utf8");
    await fs.writeFile(path.join(workspaceRoot, "docs", "other.md"), "B", "utf8");

    const l2Id = "l2-v16-ovl";
    const childGate = deferred();
    let l2Calls = 0;
    const l2Bodies: string[] = [];

    const server = await startFakeProvider(async (body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2")) {
        l2Bodies.push(body);
        l2Calls += 1;
        if (l2Calls === 1) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "首个子级负责目录甲", displayName: "下级甲", executionPath: "out/a", assignedFileList: ["docs/a.md"] }] },
            "ovl-s1",
          );
        }
        if (l2Calls === 2) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "重叠新建子级乙", displayName: "下级乙", executionPath: "out/a", assignedFileList: ["docs/a.md"] }] },
            "ovl-s2",
          );
        }
        if (l2Calls === 3) {
          return sseToolCall(
            "agent_spawn",
            { tasks: [{ description: "无重叠新子级丙", displayName: "下级丙", executionPath: "out/c", assignedFileList: ["docs/other.md"] }] },
            "ovl-s3",
          );
        }
        return sseText(completionMarker());
      }
      await childGate.promise;
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint);
    try {
      const l1Id = await registerL1L2L3(stateDirectory, facade, l2Id);
      void l1Id;
      const sub = await facade.submitTask({
        sessionId: "session-v16s2",
        taskIdentifier: "ovl-l2-parent",
        prompt: "重叠 spawn 测试父任务",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: l2Id,
      });
      const parentId = sub.missionIdentifier!;
      await waitForCondition(() => l2Calls >= 4, "L2 完成 4 轮模型调用");

      const map = (
        facade as unknown as { runtime: { controller: { delegatedChildMissionIdentifiers: Map<string, Set<string>> } } }
      ).runtime.controller.delegatedChildMissionIdentifiers;
      const childMissionIds = [...(map.get(parentId) ?? [])];
      // 第 2 次重叠 spawn 没有被拒绝，正常新建了第 2 个下级；共 3 个子任务 mission
      expect(childMissionIds).toHaveLength(3);

      const secondToolResult = lastToolPayload(l2Bodies[2]!);
      const firstHints = secondToolResult.delegationHints as string[] | undefined;
      expect(firstHints).toBeDefined();
      expect(firstHints!.some((h) => h.includes("检测到与既有下级") && h.includes("（同目标）重叠，建议优先 agent_delegate 复用或 closeCentralTask adjust 调整，而非新建"))).toBe(true);

      const thirdToolResult = lastToolPayload(l2Bodies[3]!);
      const secondHints = thirdToolResult.delegationHints as string[] | undefined;
      expect(secondHints ?? []).not.toContainEqual(expect.stringContaining("重叠，建议优先 agent_delegate") as unknown as string);
    } finally {
      childGate.resolve();
      await facade.shutdown().catch(() => undefined);
    }
  });
});
