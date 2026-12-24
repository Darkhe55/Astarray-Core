/**
 * L2→L3 持久链段 1：主 Agent JSON 委派带 targetSecondary 的任务组直接投 L2 本人 mission。
 * 本地 loopback 假 OpenAI Provider，无外网。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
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
      taskExecutionId: "task-exec:l2-direct",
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

function getSystemContent(body: string): string {
  const parsed = JSON.parse(body) as { messages?: Array<{ role?: string; content?: unknown }> };
  const system = (parsed.messages ?? []).find((message) => message.role === "system");
  return typeof system?.content === "string" ? system.content : "";
}

async function waitForCondition(check: () => Promise<boolean> | boolean, label: string): Promise<void> {
  const deadline = Date.now() + 25_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

describe("段 1：targetSecondary 任务组直投 L2 本人 mission", () => {
  it("2 组各带 targetSecondary 与边界 ⇒ 恰产生 2 个 L2 mission（target/责任/来源/边界/根齐全），无预规划与临时 worker mission", async () => {
    const stateDirectory = await makeTempDir("astarray-l2-direct-state-");
    const workspaceRoot = await makeTempDir("astarray-l2-direct-ws-");
    const l2Alpha = "l2-alpha-direct";
    const l2Beta = "l2-beta-direct";
    let mainDecisionCalls = 0;

    const server = await startFakeProvider((body) => {
      const sys = getSystemContent(body);
      if (sys.includes("你是项目主 Agent")) {
        mainDecisionCalls += 1;
        if (mainDecisionCalls > 1) return sseText("已分派给两位次级负责人");
        return sseText(
          JSON.stringify({
            decision: "delegate",
            groups: [
              {
                title: "甲组",
                description: "ALPHA_L2_GROUP 处理甲材料",
                targetSecondary: l2Alpha,
                assignedFileList: ["src/a.ts", "docs/a"],
                executionPath: "src",
              },
              {
                title: "乙组",
                description: "BETA_L2_GROUP 处理乙材料",
                targetSecondary: l2Beta,
                assignedFileList: ["src/b.ts"],
                executionPath: "src/b",
              },
            ],
          }),
        );
      }
      return sseText(completionMarker());
    });

    const registry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: server.endpoint, apiKey: "fake-key" }),
      },
    });
    registry.register(createOpenAiCompatibleProviderRegistration());
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      isConversationMode: false,
      useFeedbackProcess: false,
      providerRuntimeRegistry: registry,
      maximumLoopIterations: 8,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming", "tool-calling"],
        baseUrl: server.endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 5_000,
      },
      statusPollIntervalMilliseconds: 10,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    facade.createSession({ sessionId: "session-l2-direct", mode: "assist" });

    try {
      const l1MainId = (facade as unknown as { runtime: { mainAgentInstanceId: string } }).runtime.mainAgentInstanceId;
      await facade.registerAgentProfile({
        agentInstanceIdentifier: l1MainId,
        projectIdentifier: "project-l2",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      for (const [id, name] of [
        [l2Alpha, "次级甲"],
        [l2Beta, "次级乙"],
      ] as const) {
        await facade.registerAgentProfile({
          agentInstanceIdentifier: id,
          projectIdentifier: "project-l2",
          displayName: name,
          hierarchyLevel: 2,
          parentAgentInstanceIdentifier: l1MainId,
        });
        await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
          agentInstanceId: id,
          createdByAgentInstanceId: l1MainId,
        });
      }

      const turn = await facade.submitConversationTurn({
        sessionId: "session-l2-direct",
        prompt: "请把甲乙两组材料分派给两个次级负责",
        projectIdentifier: "project-l2",
        conversationIdentifier: "conv-l2-two-groups",
        workspaceRootPath: workspaceRoot,
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("delegated");
      if (turn.kind !== "delegated") throw new Error("expected delegated");
      expect(turn.childMissionIdentifiers).toHaveLength(2);
      expect("planSecondaryTasks" in facade).toBe(false);

      const controller = (
        facade as unknown as {
          runtime: {
            controller: {
              missionWorkspaceRootPaths: Map<string, string>;
              missionAssignedFileLists: Map<string, string[]>;
              missionExecutionPaths: Map<string, string>;
              delegatedChildMissionIdentifiers: Map<string, Set<string>>;
            };
          };
        }
      ).runtime.controller;
      expect([...(controller.delegatedChildMissionIdentifiers.get(turn.missionIdentifier) ?? [])].sort()).toEqual(
        [...turn.childMissionIdentifiers].sort(),
      );

      const expected = [
        {
          id: l2Alpha,
          prompt: "ALPHA_L2_GROUP 处理甲材料",
          files: ["src/a.ts", "docs/a"],
          execPath: "src",
        },
        {
          id: l2Beta,
          prompt: "BETA_L2_GROUP 处理乙材料",
          files: ["src/b.ts"],
          execPath: "src/b",
        },
      ];

      for (let i = 0; i < 2; i++) {
        const childId = turn.childMissionIdentifiers[i]!;
        const exp = expected[i]!;
        const summary = JSON.parse(
          await fs.readFile(path.join(stateDirectory, "missions", childId, "summary.json"), "utf8"),
        ) as Record<string, unknown>;
        expect(summary["targetAgentInstanceIdentifier"]).toBe(exp.id);
        expect(summary["responsibleSecondaryAgentInstanceId"]).toBe(exp.id);
        expect(summary["origin"]).toEqual({ kind: "agent-delegation", agentInstanceId: l1MainId });
        expect(summary["projectIdentifier"]).toBe("project-l2");
        expect(summary["conversationIdentifier"]).toBe("conv-l2-two-groups");
        expect(summary["prompt"]).toBe(exp.prompt);

        expect(controller.missionWorkspaceRootPaths.get(childId)).toBe(workspaceRoot);
        expect(controller.missionAssignedFileLists.get(childId)).toEqual(exp.files);
        expect(controller.missionExecutionPaths.get(childId)).toBe(exp.execPath);
      }

      const missionsDir = await fs.readdir(path.join(stateDirectory, "missions"));
      const delegatedMissions: string[] = [];
      for (const id of missionsDir) {
        const summary = JSON.parse(
          await fs.readFile(path.join(stateDirectory, "missions", id, "summary.json"), "utf8"),
        ) as Record<string, unknown>;
        const origin = summary["origin"] as { kind?: string } | undefined;
        if (origin?.kind === "agent-delegation") delegatedMissions.push(id);
      }
      expect(delegatedMissions.sort()).toEqual([...turn.childMissionIdentifiers].sort());

      await waitForCondition(
        () =>
          expected.every((item) =>
            server.bodies.some(
              (body) => getSystemContent(body).includes("你是次级 Agent") && body.includes(item.prompt),
            ),
          ),
        "两个 L2 本人 Worker 请求均已发出（带 L2 身份与组原文）",
      );
      expect(
        server.bodies.some(
          (body) =>
            (body.includes("ALPHA_L2_GROUP") || body.includes("BETA_L2_GROUP")) &&
            getSystemContent(body).includes("你是次级 Agent") &&
            body.includes("agent_spawn"),
        ),
      ).toBe(true);
      expect(server.bodies.some((body) => getSystemContent(body).includes("把上级任务细化成可执行子任务"))).toBe(false);
      expect(mainDecisionCalls).toBe(1);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
