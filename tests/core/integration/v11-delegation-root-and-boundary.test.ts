/**
 * V11 委派链 P0-1 / P0-3 修复回归测试（本地 loopback 假 Provider，无外网）：
 *
 * - P0-1：L2 经 agent_delegate 派 L3 时继承父 mission 工作区根，L3 的 createProjectFile 写入与
 *   完成门禁产物核验都落在项目根，绝不落进 process.cwd()；
 * - P0-1：收件箱唤醒两条入口（SDK sendAgentMessage + 主 Agent LLM sendAgentMessage 工具桥）
 *   都把项目工作区根传给唤醒 mission，唤醒后 Worker 文件也写进项目根；
 * - P0-3：agent_delegate 的 inputSchema 与任务入参支持 assignedFileList / executionPath，
 *   透传至子 mission → central task 节点（含无清单预播种后的回填）；
 * - P0-3：主 Agent JSON 委派组缺 assignedFileList 时不阻断派发，但记 run-history [边界告警]
 *   并在父回合汇总文本中给出可见提醒。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { CollaborationInboxStore } from "../../../packages/core/src/orchestration/collaboration-inbox-store.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const runningServers: http.Server[] = [];
const tempDirectories: string[] = [];
/** 若缺陷复现导致误写进 process.cwd() 的测试相对路径（仅用于安全清理）。 */
const cwdRelativePathsToClean: string[] = [];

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
  for (const relativeFile of cwdRelativePathsToClean.splice(0)) {
    await fs.rm(path.join(process.cwd(), relativeFile), { force: true }).catch(() => undefined);
  }
  for (const directory of [...tempDirectories]) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

function sseToolCall(toolName: string, args: unknown, callId = "call-1"): string {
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
    "\n\n"
  );
}

function completionMarker(): string {
  return (
    "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:v11",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
      declaredArtifacts: [],
    }) +
    "\n"
  );
}

function sseText(text: string): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }) +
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

async function createDevolveFacade(
  stateDirectory: string,
  endpoint: string,
  extraOptions: Record<string, unknown> = {},
  mode: "assist" | "devolve" = "devolve",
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
    mode,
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
      requestTimeoutMilliseconds: 5_000,
    },
    statusPollIntervalMilliseconds: 10,
    ...extraOptions,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-v11", mode });
  return facade;
}

/** 测试内切到内置全允许权限组（builtin devolve 档案 capabilityDecisions 全 allow），避免写工具卡在 ask。 */
async function allowAllToolsViaBuiltinDevolveProfile(stateDirectory: string): Promise<void> {
  const { CurrentPermissionSelectionStore } = await import(
    "../../../packages/core/src/tools/current-permission-selection.js"
  );
  await new CurrentPermissionSelectionStore({ baseDirectory: stateDirectory }).switchSelection({
    selectedReference: { kind: "builtin", profileId: "devolve" },
    expectedRevision: 0,
  });
}

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

async function readMissionSummaryStatus(
  stateDirectory: string,
  missionIdentifier: string,
): Promise<string> {
  const summary = JSON.parse(
    await fs.readFile(
      path.join(stateDirectory, "missions", missionIdentifier, "summary.json"),
      "utf8",
    ),
  ) as { status: string };
  return summary.status;
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
}

describe("P0-1：委派链与收件箱唤醒工作区根不落 process.cwd()", () => {
  it("L2 经 agent_spawn 创建并派 L3：L3 createProjectFile 落在项目根，central task 落 assignedFileList 与 executionPath", async () => {
    const stateDirectory = await makeTempDir("astarray-v11-l2l3-state-");
    const projectRoot = await makeTempDir("astarray-v11-l2l3-project-");
    const relativeReportPath = "outputs/v11-l2-l3-a/report.md";
    cwdRelativePathsToClean.push(relativeReportPath);

    let l3Iteration = 0;
    const server = await startFakeProvider((body) => {
      const systemContent = getSystemContent(body);
      if (systemContent.includes("层级 L2")) {
        const hasDelegateToolResult = body.includes('"role":"tool"');
        if (!hasDelegateToolResult) {
          return sseToolCall("agent_spawn", {
            tasks: [
              {
                description: "L3_CHILD_MARKER 写报告文件",
                allowedToolNames: ["createProjectFile", "replyToTaskPublisher"],
                assignedFileList: ["outputs/v11-l2-l3-a/report.md"],
                executionPath: "outputs/v11-l2-l3-a",
              },
            ],
          }, "call-l2-delegate");
        }
        return sseText(completionMarker());
      }
      // 其余请求即 spawn 创建的持久 L3 子任务 Worker（带 L3 身份档案执行）。
      l3Iteration += 1;
      if (l3Iteration === 1) {
        return sseToolCall(
          "replyToTaskPublisher",
          { taskId: "T-001", expectedRevision: 1, summary: "收到边界", status: "progress" },
          "call-l3-reply",
        );
      }
      if (l3Iteration === 2) {
        return sseToolCall(
          "createProjectFile",
          { filePath: relativeReportPath, content: "L3 报告正文" },
          "call-l3-create",
        );
      }
      return sseText(completionMarker());
    });

    const facade = await createDevolveFacade(stateDirectory, server.endpoint, {}, "assist");
    try {
      await allowAllToolsViaBuiltinDevolveProfile(stateDirectory);
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-root-l1",
        projectIdentifier: "project-a",
        displayName: "根 L1",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-l2-parent",
        projectIdentifier: "project-a",
        displayName: "交付 L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "agent-root-l1",
      });
      const { AgentCreationRegistry } = await import(
        "../../../packages/core/src/orchestration/agent-parent-binding-store.js"
      );
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "agent-l2-parent",
        createdByAgentInstanceId: null,
      });

      const parent = await facade.submitTask({
        sessionId: "session-v11",
        taskIdentifier: "parent-l2-task",
        prompt: "L2_PARENT_TASK 拆解并写报告",
        projectIdentifier: "project-a",
        workspaceRootPath: projectRoot,
        targetAgentInstanceIdentifier: "agent-l2-parent",
      });
      expect(parent.missionIdentifier).not.toBeNull();

      const projectFilePath = path.join(projectRoot, ...relativeReportPath.split("/"));
      await waitForCondition(
        () =>
          fs
            .stat(projectFilePath)
            .then((stat) => stat.isFile())
            .catch(() => false),
        "L3 写入的文件出现在项目根下",
      );
      expect(await fs.readFile(projectFilePath, "utf8")).toBe("L3 报告正文");
      expect(
        await fs.stat(path.join(process.cwd(), relativeReportPath)).then(() => true).catch(() => false),
      ).toBe(false);

      // L2 工具 schema（agent_spawn 与 agent_delegate）均含 assignedFileList 与 executionPath。
      const l2RequestBody = server.bodies.find((body) => getSystemContent(body).includes("层级 L2"));
      const l2Tools = (JSON.parse(l2RequestBody!) as {
        tools?: Array<{ function?: { name?: string; parameters?: { properties?: { tasks?: { items?: { properties?: Record<string, unknown> } } } } } }>;
      }).tools ?? [];
      const delegateTool = l2Tools.find((tool) => tool.function?.name === "agent_delegate");
      const taskProperties =
        delegateTool?.function?.parameters?.properties?.tasks?.items?.properties ?? {};
      expect(taskProperties).toHaveProperty("assignedFileList");
      expect(taskProperties).toHaveProperty("executionPath");

      // 子 mission 终态 done（写入根与产物核验根一致才会放行）+ central task 节点落边界字段。
      await waitForCondition(async () => {
        const missionsDir = path.join(stateDirectory, "missions");
        const ids = (await fs.readdir(missionsDir)).filter((id) => !id.startsWith("mission-main"));
        for (const id of ids) {
          if (id === parent.missionIdentifier) continue;
          if ((await readMissionSummaryStatus(stateDirectory, id)) === "done") return true;
        }
        return false;
      }, "L3 子 mission 以 done 终态完成");

      await waitForCondition(async () => {
        const centralRoot = path.join(stateDirectory, "central-tasks");
        const findStateFiles = async (dir: string): Promise<string[]> => {
          const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
          const out: string[] = [];
          for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) out.push(...(await findStateFiles(full)));
            else if (entry.name === "state.json") out.push(full);
          }
          return out;
        };
        for (const file of await findStateFiles(centralRoot)) {
          const doc = JSON.parse(await fs.readFile(file, "utf8")) as {
            nodes?: Array<{ assignedFileList?: string[]; executionPath?: string }>;
          };
          const matched = (doc.nodes ?? []).find(
            (node) =>
              node.assignedFileList?.includes("outputs/v11-l2-l3-a/report.md") === true &&
              node.executionPath === "outputs/v11-l2-l3-a",
          );
          if (matched !== undefined) return true;
        }
        return false;
      }, "central task 节点落 assignedFileList 与 executionPath");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("收件箱唤醒（SDK sendAgentMessage + 项目根端口）：唤醒 Worker 把文件写进项目根而非 cwd", async () => {
    const stateDirectory = await makeTempDir("astarray-v11-wake-sdk-state-");
    const projectRoot = await makeTempDir("astarray-v11-wake-sdk-project-");
    const relativeFile = "outputs/v11-wake-sdk/result.md";
    cwdRelativePathsToClean.push(relativeFile);

    let wakeCalls = 0;
    const server = await startFakeProvider(() => {
      wakeCalls += 1;
      if (wakeCalls === 1) {
        return sseToolCall("createProjectFile", { filePath: relativeFile, content: "唤醒产出" });
      }
      return sseText(completionMarker());
    });
    const facade = await createDevolveFacade(stateDirectory, server.endpoint, {
      projectWorkspaceRootsProvider: async (projectIdentifier: string) =>
        projectIdentifier === "project-a" ? [projectRoot] : [],
    });
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-sender",
        projectIdentifier: "project-a",
        displayName: "发送方",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const { AgentCreationRegistry } = await import(
        "../../../packages/core/src/orchestration/agent-parent-binding-store.js"
      );
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "agent-sender",
        createdByAgentInstanceId: null,
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-recipient-l2",
        projectIdentifier: "project-a",
        displayName: "收件 L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "agent-sender",
      });
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "agent-recipient-l2",
        createdByAgentInstanceId: "agent-sender",
      });

      await facade.sendAgentMessage({
        sessionId: "session-v11",
        fromAgentInstanceIdentifier: "agent-sender",
        toAgentInstanceIdentifier: "agent-recipient-l2",
        text: "WAKE_ROOT_MARKER 请在项目内写文件",
      });

      const projectFile = path.join(projectRoot, ...relativeFile.split("/"));
      await waitForCondition(
        () => fs.stat(projectFile).then(() => true).catch(() => false),
        "唤醒 Worker 在项目根写出文件",
      );
      expect(
        await fs.stat(path.join(process.cwd(), relativeFile)).then(() => true).catch(() => false),
      ).toBe(false);

      const inbox = await new CollaborationInboxStore({ baseDirectory: stateDirectory }).read(
        "agent-recipient-l2",
      );
      if (inbox.kind !== "valid") throw new Error("expected inbox");
      const wakeMissionId = inbox.snapshot.messages[0]?.missionIdentifier;
      expect(wakeMissionId).toBeTruthy();
      await waitForCondition(
        async () => (await readMissionSummaryStatus(stateDirectory, wakeMissionId!)) === "done",
        "唤醒 mission 完成 done（产物核验根同为项目根）",
      );
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("收件箱唤醒（主 Agent LLM sendAgentMessage 工具、无项目根端口）：宿主回合 workspaceRootPath 透传到唤醒 mission", async () => {
    const stateDirectory = await makeTempDir("astarray-v11-wake-llm-state-");
    const projectRoot = await makeTempDir("astarray-v11-wake-llm-project-");
    const relativeFile = "outputs/v11-wake-llm/result.md";
    cwdRelativePathsToClean.push(relativeFile);

    let recipientId = "";
    let mainCalls = 0;
    let wakeCalls = 0;
    const server = await startFakeProvider((body) => {
      const systemContent = getSystemContent(body);
      if (systemContent.includes("你是项目主 Agent")) {
        mainCalls += 1;
        if (mainCalls === 1) {
          return sseToolCall(
            "sendAgentMessage",
            { toAgentInstanceIdentifier: recipientId, text: "LLM_WAKE_ROOT_MARKER 写报告" },
            "call-main-send",
          );
        }
        return sseText("已发消息");
      }
      wakeCalls += 1;
      if (wakeCalls === 1) {
        return sseToolCall("createProjectFile", { filePath: relativeFile, content: "LLM 唤醒产出" });
      }
      return sseText(completionMarker());
    });
    // 不传 projectWorkspaceRootsProvider，模拟只靠宿主回合 workspaceRootPath 的运行方式。
    const facade = await createDevolveFacade(stateDirectory, server.endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const created = await facade.createSecondaryAgentDirect({
        sessionId: "session-v11",
        projectIdentifier: "project-a",
        parentAgentInstanceIdentifier: "agent-main",
        displayName: "收件组",
      });
      recipientId = created.agentInstanceIdentifier;

      const turn = await facade.submitConversationTurn({
        sessionId: "session-v11",
        prompt: "请通知交付组把报告写好",
        projectIdentifier: "project-a",
        workspaceRootPath: projectRoot,
        targetAgentInstanceIdentifier: "agent-main",
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("reply");

      const projectFile = path.join(projectRoot, ...relativeFile.split("/"));
      await waitForCondition(
        () => fs.stat(projectFile).then(() => true).catch(() => false),
        "LLM sendAgentMessage 唤醒的 Worker 在项目根写文件",
      );
      expect(
        await fs.stat(path.join(process.cwd(), relativeFile)).then(() => true).catch(() => false),
      ).toBe(false);

      const inbox = await new CollaborationInboxStore({ baseDirectory: stateDirectory }).read(
        recipientId,
      );
      if (inbox.kind !== "valid") throw new Error("expected inbox");
      const wakeMissionId = inbox.snapshot.messages[0]?.missionIdentifier;
      expect(wakeMissionId).toBeTruthy();
      await waitForCondition(
        async () => (await readMissionSummaryStatus(stateDirectory, wakeMissionId!)) === "done",
        "唤醒 mission done",
      );
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("P0-3：委派组缺 assignedFileList 告警但不阻断", () => {
  it("主 Agent JSON 委派组缺清单：仍创建子 mission，run-history 记 [边界告警] 且汇总文本含可见提醒", async () => {
    const stateDirectory = await makeTempDir("astarray-v11-warn-state-");
    const workspaceDirectory = await makeTempDir("astarray-v11-warn-ws-");
    const delegateJson = JSON.stringify({
      decision: "delegate",
      groups: [{ title: "无边界任务组", description: "BOUNDARY_WARN_CHILD 执行只读检查" }],
    });
    const server = await startFakeProvider((body) => {
      if (body.includes("BOUNDARY_WARN_CHILD")) {
        return sseText(completionMarker());
      }
      return sseText(delegateJson);
    });
    const facade = await createDevolveFacade(stateDirectory, server.endpoint);
    try {
      facade.createSession({ sessionId: "session-v11-warn", mode: "devolve" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-v11-warn",
        prompt: "请把只读检查安排出去",
        workspaceRootPath: workspaceDirectory,
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");

      await waitForCondition(async () => {
        return (await readMissionSummaryStatus(stateDirectory, turn.missionIdentifier)) === "done";
      }, "父主回合 done");

      // 父回合 run-history 的 model-note 含汇总提醒；派发未阻断（子 mission 已建）。
      const historyRaw = await fs.readFile(
        path.join(stateDirectory, "run-history", turn.missionIdentifier + ".json"),
        "utf8",
      );
      expect(historyRaw).toContain("未给文件边界清单");
      expect(historyRaw).toContain("建议补充");

      const missionIds = await fs.readdir(path.join(stateDirectory, "missions"));
      const otherIds = missionIds.filter((id) => id !== turn.missionIdentifier);
      expect(otherIds.length).toBeGreaterThanOrEqual(1);

      let foundBoundaryWarningInChildHistory = false;
      for (const childId of otherIds) {
        const childHistory = await fs
          .readFile(path.join(stateDirectory, "run-history", childId + ".json"), "utf8")
          .catch(() => "");
        if (childHistory.includes("[边界告警]")) foundBoundaryWarningInChildHistory = true;
      }
      expect(foundBoundaryWarningInChildHistory).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
