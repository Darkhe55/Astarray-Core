/**
 * V15 修复 3：读侧硬门禁接通 central seed（含 contextPack 无 file 成员场景）、readableFileList 读写分离与 prompt 同源、
 * 旧 assignedFileList 视为可读清单、listDirectory 过同一门禁、L1/L2 不施加读门禁。
 */
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import type { ReadViewEvent } from "../../../packages/core/src/orchestration/file-view-service.js";
import { BackupVault } from "../../../packages/core/src/tools/backup-vault.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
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

function completionMarker(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:read-gate",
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

async function startFakeProvider(handler: (body: string, callIndex: number) => string): Promise<{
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
  workspaceRoot: string,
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
  facade.createSession({ sessionId: "session-rgate", mode: "assist" });
  void workspaceRoot;
  return facade;
}

async function registerProfiles(
  stateDirectory: string,
  chain: Array<{ id: string; level: number; parentId: string | null }>,
): Promise<void> {
  const profiles = new AgentProfileRegistry({ stateDirectory });
  const creations = new AgentCreationRegistry({ stateDirectory });
  for (const item of chain) {
    await profiles.register({
      agentInstanceIdentifier: item.id,
      projectIdentifier: null,
      displayName: `Agent ${item.id}`,
      hierarchyLevel: item.level,
      parentAgentInstanceIdentifier: item.parentId,
      modelIdentifier: null,
    });
    await creations.registerCreatedAgent({ agentInstanceId: item.id, createdByAgentInstanceId: item.parentId });
  }
}

async function seedWorkspaceFiles(workspaceRoot: string): Promise<void> {
  await fs.mkdir(path.join(workspaceRoot, "inputs"), { recursive: true });
  await fs.mkdir(path.join(workspaceRoot, "outputs", "b"), { recursive: true });
  await fs.writeFile(path.join(workspaceRoot, "inputs", "data.csv"), "CSV_SECRET_SHOULD_NOT_LEAK", "utf8");
  await fs.writeFile(path.join(workspaceRoot, "inputs", "SPEC.md"), "SPEC_SECRET_SHOULD_NOT_LEAK", "utf8");
  await fs.writeFile(path.join(workspaceRoot, "outputs", "b", "ok.txt"), "ALLOWED_OUTPUT_CONTENT", "utf8");
}

async function readReadViewEvents(stateDirectory: string): Promise<ReadViewEvent[]> {
  try {
    const raw = await fs.readFile(path.join(stateDirectory, "read-view-events.jsonl"), "utf8");
    return raw
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as ReadViewEvent);
  } catch {
    return [];
  }
}

async function readSummaryStatus(stateDirectory: string, missionId: string): Promise<string | null> {
  try {
    const raw = JSON.parse(
      await fs.readFile(path.join(stateDirectory, "missions", missionId, "summary.json"), "utf8"),
    ) as { status?: string };
    return raw.status ?? null;
  } catch {
    return null;
  }
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

async function readAllCentralNodes(stateDirectory: string): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name === "state.json") {
        const doc = JSON.parse(await fs.readFile(full, "utf8")) as { nodes?: Array<Record<string, unknown>> };
        out.push(...(doc.nodes ?? []));
      }
    }
  };
  await walk(path.join(stateDirectory, "central-tasks"));
  return out;
}

describe("读门禁接通 central seed 与 readableFileList 同源", () => {
  it("E2E：agent_delegate 传 readableFileList ⇒ prompt 机器拼接同源清单；L3 读/列清单外被拒并落 boundary-denied 与扩界指引，清单内放行", async () => {
    const stateDirectory = await makeTempDir("astarray-rg-e2e-state-");
    const workspaceRoot = await makeTempDir("astarray-rg-e2e-ws-");
    await seedWorkspaceFiles(workspaceRoot);
    const l2Id = "l2-rgate-e2e";
    const l3Id = "l3-rgate-e2e";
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
                  description: "L3_DELEGATE_TASK 按上级口头说明可任意读取 inputs 目录",
                  targetAgentInstanceIdentifier: l3Id,
                  assignedFileList: ["outputs/b"],
                  readableFileList: ["outputs/b"],
                  executionPath: "outputs/b",
                  allowedToolNames: ["readFile", "listDirectory"],
                },
              ],
            },
            "delegate-rgate-1",
          );
        }
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L3")) {
        l3Bodies.push(body);
        const l3Turn = l3Bodies.length;
        if (l3Turn === 1) return sseToolCall("readFile", { filePath: "outputs/b/ok.txt" }, "l3-call-1");
        if (l3Turn === 2) return sseToolCall("readFile", { filePath: "inputs/data.csv" }, "l3-call-2");
        if (l3Turn === 3) return sseToolCall("listDirectory", { directoryPath: "outputs/b" }, "l3-call-3");
        if (l3Turn === 4) return sseToolCall("listDirectory", { directoryPath: "inputs" }, "l3-call-4");
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });

    const facade = await createFacade(stateDirectory, server.endpoint, workspaceRoot);
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      await registerProfiles(stateDirectory, [
        { id: l1Id, level: 1, parentId: null },
        { id: l2Id, level: 2, parentId: l1Id },
        { id: l3Id, level: 3, parentId: l2Id },
      ]);

      const parent = await facade.submitTask({
        sessionId: "session-rgate",
        taskIdentifier: "l2-parent-rgate",
        prompt: "L2 请派给 L3",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: l2Id,
      });

      // 精确等待 L3 完成标记请求已发出且 run-history 记录完整
      await waitForCondition(() => l3Bodies.length >= 5, "L3 完成 5 轮模型请求");

      const joinedL3 = l3Bodies.join("\n---\n");
      // 1) 允许读与允许列目录正常返回
      expect(l3Bodies[1]!).toContain("ALLOWED_OUTPUT_CONTENT");
      expect(l3Bodies[3]!).toContain("ok.txt");
      // 2) 越清单 readFile 被拒且未泄露文件内容、报错带扩界指引
      expect(l3Bodies[2]!).toContain("任务分配文件清单");
      expect(l3Bodies[2]!).toContain("追加清单条目");
      expect(l3Bodies[2]!).not.toContain("CSV_SECRET_SHOULD_NOT_LEAK");
      // 3) 越清单 listDirectory 同样被拒且带扩界指引
      expect(l3Bodies[4]!).toContain("listDirectory");
      expect(l3Bodies[4]!).toContain("越出任务分配文件清单");
      expect(l3Bodies[4]!).toContain("追加清单条目");
      expect(joinedL3).not.toContain("CSV_SECRET_SHOULD_NOT_LEAK");

      // 4) boundary-denied 事件已落盘（readFile 与 listDirectory 各一条）
      await waitForCondition(
        async () => (await readReadViewEvents(stateDirectory)).filter((e) => e.kind === "boundary-denied").length >= 2,
        "boundary-denied 事件落盘",
      );
      const deniedEvents = (await readReadViewEvents(stateDirectory)).filter(
        (e) => e.kind === "boundary-denied" && e.agentInstanceId === l3Id,
      );
      expect(deniedEvents.length).toBeGreaterThanOrEqual(2);
      expect(deniedEvents.some((e) => e.realPath.endsWith(path.join("inputs", "data.csv")))).toBe(true);
      expect(deniedEvents.some((e) => e.hierarchyLevel === 3)).toBe(true);

      // 5) prompt 同源：L3 收到的 prompt 带机器拼接的 readableFileList 清单，且 central seed 持久化 readableFileList
      const userText = getUserText(l3Bodies[0]!);
      expect(userText).toContain("【系统生成的可读文件范围");
      expect(userText).toContain("- outputs/b");
      const seededNodes = await readAllCentralNodes(stateDirectory);
      const centralNode = seededNodes.find(
        (n) => typeof n.content === "string" && n.content.includes("L3_DELEGATE_TASK") && n.readableFileList !== undefined,
      );
      expect(centralNode).toBeDefined();
      expect(centralNode?.readableFileList).toEqual(["outputs/b"]);
      expect(centralNode?.assignedFileList).toEqual(["outputs/b"]);
      expect(centralNode?.executionPath).toBe("outputs/b");
      void parent;
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("兼容与层级豁免：旧单一 assignedFileList 落 seed 后 L3 读清单外被拒/清单内放行；L2 带同清单读清单外不受门禁", async () => {
    const stateDirectory = await makeTempDir("astarray-rg-compat-state-");
    const workspaceRoot = await makeTempDir("astarray-rg-compat-ws-");
    await seedWorkspaceFiles(workspaceRoot);
    const l2Id = "l2-rgate-compat";
    const l3Id = "l3-rgate-compat";
    let l3Calls = 0;
    let l2Calls = 0;
    let l3Bodies: string[] = [];
    let l2Bodies: string[] = [];

    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("层级 L2")) {
        l2Bodies.push(body);
        l2Calls += 1;
        if (l2Calls === 1) return sseToolCall("readFile", { filePath: "inputs/data.csv" }, "l2-c1");
        return sseText(completionMarker());
      }
      if (sys.includes("层级 L3")) {
        l3Bodies.push(body);
        l3Calls += 1;
        if (l3Calls === 1) return sseToolCall("readFile", { filePath: "inputs/data.csv" }, "l3-c1");
        if (l3Calls === 2) return sseToolCall("readFile", { filePath: "outputs/b/ok.txt" }, "l3-c2");
        return sseText(completionMarker());
      }
      return sseText(completionMarker());
    });
    const facade = await createFacade(stateDirectory, server.endpoint, workspaceRoot);
    try {
      const l1Id = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      await registerProfiles(stateDirectory, [
        { id: l1Id, level: 1, parentId: null },
        { id: l2Id, level: 2, parentId: l1Id },
        { id: l3Id, level: 3, parentId: l2Id },
      ]);

      const l3Task = await facade.submitTask({
        sessionId: "session-rgate",
        taskIdentifier: "l3-legacy-assigned",
        prompt: "LEGACY_L3_TASK 旧字段清单任务",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: l3Id,
        assignedFileList: ["outputs/b"],
        allowedToolNames: ["readFile"],
      });
      const l2Task = await facade.submitTask({
        sessionId: "session-rgate",
        taskIdentifier: "l2-assigned-check",
        prompt: "L2_ASSIGNED_TASK L2 不受读门禁",
        workspaceRootPath: workspaceRoot,
        targetAgentInstanceIdentifier: l2Id,
        assignedFileList: ["outputs/b"],
        allowedToolNames: ["readFile"],
      });

      await waitForCondition(
        async () =>
          (await readSummaryStatus(stateDirectory, l3Task.missionIdentifier!)) === "done" &&
          (await readSummaryStatus(stateDirectory, l2Task.missionIdentifier!)) === "done",
        "L3 与 L2 任务均收口 done",
      );

      // L3：第 2 个请求含越界拒绝（且不含 data.csv 内容），第 3 个请求含清单内允许读取的内容。
      expect(l3Bodies).toHaveLength(3);
      expect(l3Bodies[1]!).toContain("任务分配文件清单");
      expect(l3Bodies[1]!).not.toContain("CSV_SECRET_SHOULD_NOT_LEAK");
      expect(l3Bodies[2]!).toContain("ALLOWED_OUTPUT_CONTENT");

      // L2：同清单下读取清单外 inputs/data.csv 不被读门禁拦截
      expect(l2Bodies).toHaveLength(2);
      expect(l2Bodies[1]!).toContain("CSV_SECRET_SHOULD_NOT_LEAK");
      const deniedEvents = (await readReadViewEvents(stateDirectory)).filter((e) => e.kind === "boundary-denied");
      expect(deniedEvents.some((e) => e.agentInstanceId === l2Id)).toBe(false);

      // central 节点只有旧 assignedFileList、没有 readableFileList，读取侧仍按 readable 语义执行
      const seededNodes = await readAllCentralNodes(stateDirectory);
      const node = seededNodes.find((n) => n.assignedFileList !== undefined);
      expect(node).toBeDefined();
      expect(node?.assignedFileList).toEqual(["outputs/b"]);
      expect(node?.readableFileList).toBeUndefined();
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("listDirectory 读门禁直接分支核验", () => {
  async function buildContext(input: {
    hierarchyLevel: number | null;
    assignedFileList: ReadonlyArray<string> | null;
    workspaceRoot: string;
    stateDir: string;
    events: ReadViewEvent[];
  }): Promise<Parameters<typeof executeBuiltinTool>[2]> {
    const tmpDir = path.join(input.stateDir, "tmp");
    await fs.mkdir(tmpDir, { recursive: true });
    const vault = new BackupVault({ baseDirectory: input.stateDir });
    await vault.initialize();
    return {
      workspaceBoundary: new WorkspaceBoundary(input.workspaceRoot),
      temporaryDirectoryPath: tmpDir,
      requestingAgentInstanceId: "agent-rgate-unit",
      backupServicePort: vault,
      vault,
      deletionController: null,
      protectedStoragePolicy: new ProtectedStoragePolicy({ stateDirectoryPath: input.stateDir }),
      taskExecutionId: "task-exec:unit-rgate",
      resolveCallerHierarchyLevel: async () => input.hierarchyLevel,
      resolveAssignedFileList: async () => input.assignedFileList,
      recordReadViewEvent: async (event: ReadViewEvent) => {
        input.events.push(event);
      },
    } as Parameters<typeof executeBuiltinTool>[2];
  }

  it("L3+ 列声明目录与子目录放行、列未声明目录拒绝并落 boundary-denied 与扩界指引；未声明清单或 L2 放行", async () => {
    const base = await makeTempDir("astarray-rg-listdir-");
    const ws = path.join(base, "ws");
    const st = path.join(base, "state");
    await fs.mkdir(path.join(ws, "docs"), { recursive: true });
    await fs.mkdir(path.join(ws, "docs", "sub"), { recursive: true });
    await fs.mkdir(path.join(ws, "secret-dir"), { recursive: true });
    await fs.writeFile(path.join(ws, "docs", "a.txt"), "a", "utf8");

    const events: ReadViewEvent[] = [];
    const ctxL3 = await buildContext({ hierarchyLevel: 3, assignedFileList: ["docs"], workspaceRoot: ws, stateDir: st, events });
    const okRoot = await executeBuiltinTool("listDirectory", JSON.stringify({ directoryPath: "docs" }), ctxL3);
    expect(okRoot.outputText).toContain("a.txt");
    await executeBuiltinTool("listDirectory", JSON.stringify({ directoryPath: "docs/sub" }), ctxL3);
    await expect(
      executeBuiltinTool("listDirectory", JSON.stringify({ directoryPath: "secret-dir" }), ctxL3),
    ).rejects.toThrow(/追加清单条目/);
    expect(events.filter((e) => e.kind === "boundary-denied")).toHaveLength(1);

    const eventsNull: ReadViewEvent[] = [];
    const ctxNull = await buildContext({ hierarchyLevel: 3, assignedFileList: null, workspaceRoot: ws, stateDir: st, events: eventsNull });
    await executeBuiltinTool("listDirectory", JSON.stringify({ directoryPath: "secret-dir" }), ctxNull);

    const ctxL2 = await buildContext({ hierarchyLevel: 2, assignedFileList: ["docs"], workspaceRoot: ws, stateDir: st, events: [] });
    await executeBuiltinTool("listDirectory", JSON.stringify({ directoryPath: "secret-dir" }), ctxL2);
  });
});
