/**
 * V10 验收修复测试（本地 loopback 假 Provider，无外网）：
 *
 * - C1：推理-only 空输出与 `finish_reason=length` 截断走同一条有界续跑（首试 + 最多 2 次续跑），
 *   续跑任务提示带上一轮具体纠偏指令（不是原样重放）；终态 blocked，run-history 有 `[早停诊断]`。
 * - C2：主 Agent 委派提示要求非空 `assignedFileList` 与可读范围；主回合 JSON 携带 `assignedFileList`
 *   时 central task 种子落结构化文件清单。
 * - C3：主回合经 `dispatchMainAgentGroups` 派出的子任务全部终态（含 blocked）时触发一次父汇总唤醒，
 *   子任务结果如实包含 blocked。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import { TaskStore } from "../../../packages/core/src/infra/task-store.js";
import type { MissionManager } from "../../../packages/core/src/orchestration/mission-manager.js";
import type { AgentRuntime } from "../../../packages/core/src/core/types.js";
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
  for (const directory of [...tempDirectories]) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

function sseLine(payload: unknown): string {
  return "data: " + JSON.stringify(payload) + "\n\n";
}

function sseText(text: string, finishReason = "stop"): string {
  return sseLine({ choices: [{ delta: { content: text }, finish_reason: finishReason }] }) + "data: [DONE]\n\n";
}

function sseReasoningOnly(reasoning: string, finishReason = "stop"): string {
  return (
    sseLine({ choices: [{ delta: { reasoning_content: reasoning }, finish_reason: finishReason }] }) +
    "data: [DONE]\n\n"
  );
}

function completionMarkerLine(): string {
  return (
    "ASTARRAY_TASK_COMPLETION_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:v10",
      completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
      completedTaskIdentifiers: ["T-001"],
      claimedStatus: "complete",
      taskSequenceRevision: 1,
    }) +
    "\n"
  );
}

async function createProviderFacade(
  stateDirectory: string,
  endpoint: string,
): Promise<AstarrayApplicationFacade> {
  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async () => true,
      readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
    },
  });
  registry.register(createOpenAiCompatibleProviderRegistration());
  return AstarrayApplicationFacade.create({
    stateDirectory,
    mode: "assist",
    runtime: "provider",
    useFeedbackProcess: false,
    isCheckpointResumeEnabled: true,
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
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
}

async function startCaptureServer(
  handler: (body: string, requestIndex: number) => string,
): Promise<{ endpoint: string; bodies: string[]; count: () => number }> {
  const bodies: string[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      const index = bodies.length;
      bodies.push(body);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.end(handler(body, index));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return {
    endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions",
    bodies,
    count: () => bodies.length,
  };
}

function extractLastUserMessage(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const userMessages = (parsed.messages ?? []).filter((message) => message.role === "user");
  return String(userMessages.at(-1)?.content ?? "");
}

async function runTaskToTerminal(
  facade: AstarrayApplicationFacade,
  taskIdentifier: string,
  prompt: string,
) {
  facade.createSession({ sessionId: "session-v10", mode: "assist" });
  await facade.submitTask({ sessionId: "session-v10", taskIdentifier, prompt });
  let result = await facade.queryTask({ sessionId: "session-v10", taskIdentifier });
  const deadline = Date.now() + 40_000;
  while (
    !["done", "failed", "blocked", "cancelled"].includes(result.status) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    result = await facade.queryTask({ sessionId: "session-v10", taskIdentifier });
  }
  return result;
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

async function readAllRunHistoryText(stateDirectory: string): Promise<string> {
  const dir = path.join(stateDirectory, "run-history");
  const files = await fs.readdir(dir).catch(() => [] as string[]);
  const parts: string[] = [];
  for (const file of files) {
    if (file.endsWith(".json")) {
      parts.push(await fs.readFile(path.join(dir, file), "utf8"));
    }
  }
  return parts.join("\n");
}

describe("C1：推理-only 空输出与 length 截断的纠偏续跑", () => {
  it("① 持续推理-only 空输出：明确区分原因、续跑 prompt 带纠偏指令、2 次续跑后 blocked 且写 run-history", async () => {
    const stateDirectory = await makeTempDir("astarray-c1-reasoning-");
    const server = await startCaptureServer(() =>
      sseReasoningOnly("只思考不行动的长篇推理过程", "stop"),
    );
    const facade = await createProviderFacade(stateDirectory, server.endpoint);
    try {
      const result = await runTaskToTerminal(facade, "T-001", "请处理这个任务并产出结果");
      expect(result.missionIdentifier).not.toBeNull();
      const missionStatus = await readMissionSummaryStatus(
        stateDirectory,
        result.missionIdentifier!,
      );
      expect(missionStatus).toBe("blocked");

      // 1 次首试 + 2 次有界续跑 = 恰好 3 次模型请求。
      expect(server.count()).toBe(3);
      const userPrompts = server.bodies.map(extractLastUserMessage);
      expect(userPrompts[0]).not.toContain("【上一轮诊断与本轮纠偏要求】");
      for (const retryPrompt of [userPrompts[1], userPrompts[2]]) {
        expect(retryPrompt).toContain("【上一轮诊断与本轮纠偏要求】");
        expect(retryPrompt).toContain(
          "上一轮你只输出了思考内容、没有任何可见输出或工具调用，本轮请直接以可见文本或工具调用行动",
        );
      }
      expect(userPrompts[1]).not.toBe(userPrompts[0]);

      const historyText = await readAllRunHistoryText(stateDirectory);
      expect(historyText).toContain("[早停诊断]");
      expect(historyText).toContain("模型只输出思考内容，没有可见输出或工具调用");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("② 持续 length 截断：运行时不抛 provider-timeout，续跑带精简思考纠偏，2 次后 blocked", async () => {
    const stateDirectory = await makeTempDir("astarray-c1-length-");
    const server = await startCaptureServer(() =>
      sseReasoningOnly("冗长思考直到 token 耗尽", "length"),
    );
    const facade = await createProviderFacade(stateDirectory, server.endpoint);
    try {
      const result = await runTaskToTerminal(facade, "T-001", "输出一份超长报告");
      const missionStatus = await readMissionSummaryStatus(
        stateDirectory,
        result.missionIdentifier!,
      );
      expect(missionStatus).toBe("blocked");
      expect(server.count()).toBe(3);
      for (const retryBody of [server.bodies[1], server.bodies[2]]) {
        expect(extractLastUserMessage(retryBody!)).toContain(
          "上一轮输出被长度截断，请精简思考、直接行动",
        );
      }
      const historyText = await readAllRunHistoryText(stateDirectory);
      expect(historyText).toContain("输出被长度截断");
      expect(historyText).not.toContain("Provider 异常结束: finish_reason=length");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("③ length 截断后续跑可恢复正常完成（纠偏不是把任务直接打死）", async () => {
    const stateDirectory = await makeTempDir("astarray-c1-length-recover-");
    const server = await startCaptureServer((_body, index) =>
      index === 0 ? sseReasoningOnly("首轮思考被截断", "length") : sseText(completionMarkerLine()),
    );
    const facade = await createProviderFacade(stateDirectory, server.endpoint);
    try {
      const result = await runTaskToTerminal(facade, "T-001", "先想清楚再回答");
      const missionStatus = await readMissionSummaryStatus(
        stateDirectory,
        result.missionIdentifier!,
      );
      expect(missionStatus).toBe("done");
      expect(server.count()).toBe(2);
      expect(extractLastUserMessage(server.bodies[1]!)).toContain(
        "上一轮输出被长度截断，请精简思考、直接行动",
      );
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

async function findFileContainingAssignedList(
  rootDirectory: string,
  expectedFiles: ReadonlyArray<string>,
): Promise<boolean> {
  async function walk(directory: string): Promise<boolean> {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (await walk(fullPath)) return true;
      } else if (entry.name.endsWith(".json")) {
        const content = await fs.readFile(fullPath, "utf8").catch(() => "");
        if (!content.includes("assignedFileList")) continue;
        try {
          const parsed = JSON.parse(content) as { nodes?: Array<{ assignedFileList?: string[] }> };
          for (const node of parsed.nodes ?? []) {
            if (
              expectedFiles.every((file) => node.assignedFileList?.includes(file) === true)
            ) {
              return true;
            }
          }
        } catch {
          // 非 JSON 对象结构跳过
        }
      }
    }
    return false;
  }
  return walk(rootDirectory);
}

describe("C2：委派任务组 assignedFileList 提示与 central task 落盘", () => {
  it("委派提示明确要求非空 assignedFileList 与可读范围；组级 assignedFileList 落进 central task 节点", async () => {
    const stateDirectory = await makeTempDir("astarray-c2-state-");
    const workspaceDirectory = await makeTempDir("astarray-c2-workspace-");
    await fs.mkdir(path.join(workspaceDirectory, "docs"), { recursive: true });
    await fs.writeFile(path.join(workspaceDirectory, "docs", "report.md"), "报告正文", "utf8");
    await fs.mkdir(path.join(workspaceDirectory, "docs", "notes"), { recursive: true });

    const delegateJson = JSON.stringify({
      decision: "delegate",
      groups: [
        {
          title: "整理报告",
          description: "C2_WORKER_MARKER 整理报告，可读范围 docs/ 目录",
          assignedFileList: ["docs/report.md", "docs/notes"],
          executionPath: "docs",
        },
      ],
    });

    let workerRequestCount = 0;
    const server = await startCaptureServer((body) => {
      if (body.includes("C2_WORKER_MARKER")) {
        workerRequestCount += 1;
        if (workerRequestCount === 1) {
          return (
            sseLine({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call-read-c2",
                        function: {
                          name: "replyToTaskPublisher",
                          arguments: JSON.stringify({
                            taskId: "T-001",
                            expectedRevision: 1,
                            summary: "已核对报告范围",
                            status: "progress",
                          }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }) + "data: [DONE]\n\n"
          );
        }
        return sseText("已读取并整理报告");
      }
      return sseText(delegateJson);
    });

    const facade = await createProviderFacade(stateDirectory, server.endpoint);
    try {
      facade.createSession({ sessionId: "session-c2", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-c2",
        prompt: "【C2_DELEGATE】请安排整理项目报告",
        workspaceRootPath: workspaceDirectory,
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      expect(turn.kind).toBe("accepted");

      // 主回合是异步受理：先轮询等到主 Agent 请求与 Worker 中央任务种子都落盘。
      const deadline = Date.now() + 20_000;
      let landed = false;
      for (;;) {
        landed = await findFileContainingAssignedList(stateDirectory, [
          "docs/report.md",
          "docs/notes",
        ]);
        if (landed || Date.now() > deadline) break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }

      // 主回合请求的系统提示必须包含强制的 assignedFileList 与可读范围要求。
      const mainRequestBody = server.bodies.find((body) =>
        body.includes("【C2_DELEGATE】"),
      );
      expect(mainRequestBody).toBeDefined();
      expect(mainRequestBody).toContain("每个执行型任务组都必须给出非空 assignedFileList");
      expect(mainRequestBody).toContain("可读范围");

      // 无清单的抢先播种不会丢掉清单：带清单的种子回填后节点持久化 assignedFileList。
      expect(landed).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});

describe("C3：子任务终态（含 blocked）触发一次父汇总", () => {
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

  it("全部子任务 blocked/done 终态才触发一次汇总且如实带状态；未到齐不触发；去重只报一次", async () => {
    const stateDirectory = await makeTempDir("astarray-c3-runtime-");
    const portCalls: Array<{
      parentMissionIdentifier: string;
      childOutcomes: ReadonlyArray<{ missionIdentifier: string; status: string }>;
    }> = [];
    const stubRuntime: AgentRuntime = {
      async *run(): AsyncIterable<AgentEvent> {
        yield { kind: "runFinished", agentId: "worker-1", reason: "success", detail: "完成" };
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
      mainAgentInstanceId: "main-agent-1",
      streamOutput: () => {},
      workerRuntimeFactory: () => stubRuntime,
      onMainAgentTurnChildrenAllTerminal: async (event) => {
        portCalls.push({
          parentMissionIdentifier: event.parentMissionIdentifier,
          childOutcomes: event.childOutcomes,
        });
      },
    });
    try {
      const missionManager = (
        runtime.controller as unknown as {
          options: { missionManager: MissionManager };
        }
      ).options.missionManager;
      const parentMissionId = "mission-parent-c3";
      const childIds = ["mission-child-c3-1", "mission-child-c3-2", "mission-child-c3-3"];
      await missionManager.createMission({
        missionId: parentMissionId,
        mode: "assist",
        prompt: "父回合",
        taskNodes: [makeTaskNode("P-1")],
        origin: { kind: "user" },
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
      await missionManager.updateMissionStatus(childIds[0]!, "done");
      await missionManager.updateMissionStatus(childIds[1]!, "blocked");

      // 第 3 个子任务仍在 running：登记关系后不触发汇总。
      await runtime.controller.registerDelegatedChildrenAndCheckSummary(
        parentMissionId,
        childIds,
      );
      expect(portCalls).toHaveLength(0);

      // 第 3 个经真实终态收口路径置 blocked → childToParent 反查命中父回合 → 触发一次汇总。
      await (
        runtime.controller as unknown as {
          finalizeMissionStatus: (missionId: string, status: "blocked") => Promise<void>;
        }
      ).finalizeMissionStatus(childIds[2]!, "blocked");
      expect(portCalls).toHaveLength(1);
      expect(portCalls[0]!.parentMissionIdentifier).toBe(parentMissionId);
      expect(portCalls[0]!.childOutcomes.map((outcome) => outcome.status).sort()).toEqual([
        "blocked",
        "blocked",
        "done",
      ]);

      // 重复调用不再触发第二次汇总。
      await runtime.controller.registerDelegatedChildrenAndCheckSummary(
        parentMissionId,
        childIds,
      );
      expect(portCalls).toHaveLength(1);
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });

  it("public-sdk 主回合 JSON 委派（含异步路径）确实调用父子关系登记触发父汇总链路", async () => {
    const stateDirectory = await makeTempDir("astarray-c3-sdk-state-");
    const workspaceDirectory = await makeTempDir("astarray-c3-sdk-ws-");
    const delegateJson = JSON.stringify({
      decision: "delegate",
      groups: [
        { title: "组一", description: "C3_CHILD_ONE 只读检查" },
        { title: "组二", description: "C3_CHILD_TWO 只读检查" },
      ],
    });
    const server = await startCaptureServer((body) => {
      if (body.includes("C3_CHILD_")) return sseText("子任务已看完");
      return sseText(delegateJson);
    });
    const facade = await createProviderFacade(stateDirectory, server.endpoint);
    try {
      facade.createSession({ sessionId: "session-c3-sdk", mode: "assist" });
      const controller = (
        facade as unknown as {
          runtime: { controller: { registerDelegatedChildrenAndCheckSummary: unknown } };
        }
      ).runtime.controller as unknown as {
        registerDelegatedChildrenAndCheckSummary: (
          parent: string,
          children: ReadonlyArray<string>,
        ) => Promise<void>;
      };
      const original = controller.registerDelegatedChildrenAndCheckSummary.bind(controller);
      const recordedCalls: Array<{ parent: string; children: ReadonlyArray<string> }> = [];
      controller.registerDelegatedChildrenAndCheckSummary = async (parent, children) => {
        recordedCalls.push({ parent, children });
        // 本用例只验证 facade → controller 的接线参数；子任务仍在跑，直接走原方法即可（不会误触发）。
        return original(parent, children);
      };

      const turn = await facade.submitConversationTurn({
        sessionId: "session-c3-sdk",
        prompt: "请把检查工作分给下面两组并行处理",
        workspaceRootPath: workspaceDirectory,
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      const deadline = Date.now() + 15_000;
      while (recordedCalls.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(recordedCalls.length).toBe(1);
      expect(recordedCalls[0]!.parent).toBe(turn.missionIdentifier);
      expect(recordedCalls[0]!.children.length).toBe(2);
      expect(new Set(recordedCalls[0]!.children).size).toBe(2);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
