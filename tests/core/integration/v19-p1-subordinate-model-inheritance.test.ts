/**
 * V19-P1-1：下级模型继承与显式指定（createSecondaryAgent / agent_spawn）+ 层级可用模型列表校验。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { DomainError } from "../../../packages/core/src/core/errors.js";
import type { WorkerAgentOptions } from "../../../packages/core/src/orchestration/worker-agent.js";
import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { buildMainAgentToolDescriptors } from "../../../packages/core/src/orchestration/main-agent-tools.js";
import { MissionOrchestrator } from "../../../packages/core/src/orchestration/mission-orchestrator.js";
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

interface MainToolingPort {
  createSecondaryAgent(input: {
    projectIdentifier?: string;
    parentAgentInstanceIdentifier: string;
    agentInstanceIdentifier: string;
    displayName: string;
    modelIdentifier?: string;
  }): Promise<{ agentInstanceIdentifier: string }>;
}

interface SpawnPort {
  (input: {
    parentAgentInstanceIdentifier: string;
    displayName: string;
    modelIdentifier?: string;
    projectIdentifier?: string;
  }): Promise<{ agentInstanceIdentifier: string }>;
}

async function readControllerPorts(facade: AstarrayApplicationFacade): Promise<{
  createSecondaryAgent: MainToolingPort["createSecondaryAgent"];
  spawnSubordinateAgent: SpawnPort;
}> {
  const controller = (
    facade as unknown as { runtime: { controller: { options: Record<string, unknown> } } }
  ).runtime.controller;
  const options = controller.options as {
    mainAgentTooling: MainToolingPort;
    spawnSubordinateAgent: SpawnPort;
  };
  return {
    createSecondaryAgent: options.mainAgentTooling.createSecondaryAgent,
    spawnSubordinateAgent: options.spawnSubordinateAgent,
  };
}

describe("V19-P1-1 下级模型继承与显式指定", () => {
  it("① createSecondaryAgent 缺省继承 L1 模型（u2-flash），显式指定优先；父级为 null 保持 null", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-model-csa-");
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      statusPollIntervalMilliseconds: 10,
    });
    try {
      const registry = new AgentProfileRegistry({ stateDirectory });
      await registry.register({
        agentInstanceIdentifier: "l1-with-model",
        projectIdentifier: "project-a",
        displayName: "L1 带模型",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
        modelIdentifier: "u2-flash",
      });
      await registry.register({
        agentInstanceIdentifier: "l1-null-model",
        projectIdentifier: "project-a",
        displayName: "L1 无模型",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
        modelIdentifier: null,
      });

      const { createSecondaryAgent } = await readControllerPorts(facade);
      await createSecondaryAgent({
        projectIdentifier: "project-a",
        parentAgentInstanceIdentifier: "l1-with-model",
        agentInstanceIdentifier: "l2-inherit",
        displayName: "继承者",
      });
      await createSecondaryAgent({
        projectIdentifier: "project-a",
        parentAgentInstanceIdentifier: "l1-with-model",
        agentInstanceIdentifier: "l2-explicit",
        displayName: "显式者",
        modelIdentifier: "model-explicit-b",
      });
      await createSecondaryAgent({
        projectIdentifier: "project-a",
        parentAgentInstanceIdentifier: "l1-null-model",
        agentInstanceIdentifier: "l2-from-null",
        displayName: "空模型继承者",
      });

      expect((await registry.get("l2-inherit"))?.modelIdentifier).toBe("u2-flash");
      expect((await registry.get("l2-explicit"))?.modelIdentifier).toBe("model-explicit-b");
      expect((await registry.get("l2-from-null"))?.modelIdentifier).toBeNull();
    } finally {
      await facade.shutdown();
    }
  });

  it("② resolveLevelAllowedModels 校验：列表内通过/列表外 DomainError 含层级与列表；null/空不约束；继承路径不触发端口", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-model-allow-");
    const allowedByLevel: Record<number, readonly string[] | null> = {
      2: ["l2-ok"],
      3: ["l3-ok"],
      4: null,
    };
    const portCalls: number[] = [];
    const useAsyncPort = true;
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
      statusPollIntervalMilliseconds: 10,
      resolveLevelAllowedModels: useAsyncPort
        ? async (level: number) => {
            portCalls.push(level);
            return allowedByLevel[level] ?? null;
          }
        : undefined,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    try {
      const registry = new AgentProfileRegistry({ stateDirectory });
      await registry.register({
        agentInstanceIdentifier: "l1-root",
        projectIdentifier: "project-a",
        displayName: "L1",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
        modelIdentifier: "l2-ok",
      });
      await registry.register({
        agentInstanceIdentifier: "l2-parent",
        projectIdentifier: "project-a",
        displayName: "L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "l1-root",
        modelIdentifier: "parent-model-not-in-list",
      });

      const ports = await readControllerPorts(facade);
      // L2 显式在列表内通过、列表外报 DomainError
      await ports.createSecondaryAgent({
        projectIdentifier: "project-a",
        parentAgentInstanceIdentifier: "l1-root",
        agentInstanceIdentifier: "l2-allowed",
        displayName: "允许",
        modelIdentifier: "l2-ok",
      });
      const errL2 = await ports
        .createSecondaryAgent({
          projectIdentifier: "project-a",
          parentAgentInstanceIdentifier: "l1-root",
          agentInstanceIdentifier: "l2-disallowed",
          displayName: "不允许",
          modelIdentifier: "l2-bad",
        })
        .catch((e: unknown) => e);
      expect(errL2).toBeInstanceOf(DomainError);
      expect((errL2 as DomainError).errorCode).toBe("model-selection-blocked");
      expect((errL2 as DomainError).message).toContain("L2");
      expect((errL2 as DomainError).message).toContain("l2-bad");
      expect((errL2 as DomainError).message).toContain("l2-ok");
      expect(await registry.get("l2-disallowed")).toBeNull();

      // spawn 用 childLevel（L2 父级 → childLevel=3）校验列表，继承不校验
      await expect(
        ports.spawnSubordinateAgent({
          parentAgentInstanceIdentifier: "l2-parent",
          displayName: "孙辈允许",
          modelIdentifier: "l3-ok",
        }),
      ).resolves.toBeTruthy();
      const errL3 = await ports
        .spawnSubordinateAgent({
          parentAgentInstanceIdentifier: "l2-parent",
          displayName: "孙辈拒绝",
          modelIdentifier: "l3-bad",
        })
        .catch((e: unknown) => e);
      expect(errL3).toBeInstanceOf(DomainError);
      expect((errL3 as DomainError).message).toContain("L3");
      expect((errL3 as DomainError).message).toContain("l3-ok");

      // 继承路径：父级模型不在列表内也照继承，且解析端口调用次数不增加
      portCalls.length = 0;
      const spawnedInherit = await ports.spawnSubordinateAgent({
        parentAgentInstanceIdentifier: "l2-parent",
        displayName: "继承不校验",
      });
      expect(portCalls).toEqual([]);
      expect((await registry.get(spawnedInherit.agentInstanceIdentifier))?.modelIdentifier).toBe(
        "parent-model-not-in-list",
      );

      // 返回 null ⇒ 不加约束（allowedByLevel[4] 配为 null，故挂在 L3 父级下使 childLevel=4）
      await registry.register({
        agentInstanceIdentifier: "l3-parent",
        projectIdentifier: "project-a",
        displayName: "L3 父级",
        hierarchyLevel: 3,
        parentAgentInstanceIdentifier: "l2-parent",
        modelIdentifier: null,
      });
      await ports.spawnSubordinateAgent({
        parentAgentInstanceIdentifier: "l3-parent",
        displayName: "null 列表不约束（L4 配 null）",
        modelIdentifier: "any-model",
      });
    } finally {
      await facade.shutdown();
    }

    // 空数组与未装配端口同样不加约束
    for (const resolver of [() => [] as string[], undefined]) {
      const dir2 = await makeTempDir("astarray-v19-model-allow2-");
      const facade2 = await AstarrayApplicationFacade.create({
        stateDirectory: dir2,
        mode: "assist",
        runtime: "mock",
        useFeedbackProcess: false,
        statusPollIntervalMilliseconds: 10,
        ...(resolver === undefined ? {} : { resolveLevelAllowedModels: resolver }),
      } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
      try {
        const registry2 = new AgentProfileRegistry({ stateDirectory: dir2 });
        await registry2.register({
          agentInstanceIdentifier: "l1-root",
          projectIdentifier: "project-a",
          displayName: "L1",
          hierarchyLevel: 1,
          parentAgentInstanceIdentifier: null,
          modelIdentifier: null,
        });
        const { createSecondaryAgent } = await readControllerPorts(facade2);
        await createSecondaryAgent({
          projectIdentifier: "project-a",
          parentAgentInstanceIdentifier: "l1-root",
          agentInstanceIdentifier: "l2-any-" + String(resolver === undefined),
          displayName: "任意模型",
          modelIdentifier: "any-model-xyz",
        });
      } finally {
        await facade2.shutdown();
      }
    }
  });

  it("③ agent_spawn schema 与参数解析校验：接受非空字符串并 trim 透传；拒绝空串/纯空白/非字符串且不调用 delegate", async () => {
    const delegateInputs: Array<{
      spawn?: boolean;
      tasks: ReadonlyArray<{ modelIdentifier?: string }>;
    }> = [];
    const fakeOrchestrator = {
      options: {
        delegationPort: {
          delegate: async (input: { spawn?: boolean; tasks: ReadonlyArray<{ modelIdentifier?: string }> }) => {
            delegateInputs.push(input);
            return { missionIdentifiers: ["mission-child-x"], targetAgentInstanceIdentifiers: ["agent-child-x"] };
          },
        },
        readonlyToolNames: ["readFile"],
        delegatedToolNames: ["readFile"],
        workerFactories: {},
      },
      earlyStopObservationsByTask: new Map(),
      resumeCorrectionDirectivesByTask: new Map(),
    };
    const proto = MissionOrchestrator.prototype as unknown as {
      buildWorkerAgent: (this: unknown, options: WorkerAgentOptions) => WorkerAgentLike;
    };
    interface WorkerAgentLike {
      options: {
        availableToolDescriptors?: ReadonlyArray<{
          name: string;
          summary?: string;
          inputSchema: {
            properties?: {
              tasks?: {
                items?: { properties?: Record<string, unknown> };
              };
            };
          };
        }>;
        toolPort: { execute: (name: string, args: string, callId: string, signal: AbortSignal) => Promise<{ kind: string; errorCode?: string }> };
      };
    }
    const worker = proto.buildWorkerAgent.call(fakeOrchestrator, {
      missionId: "m-spawn-schema",
      task: {
        id: "T-001",
        description: "委派",
        dependsOn: [],
        taskType: "data",
        toolNames: [],
        assignedAgentId: null,
        status: "pending",
        resultLocation: null,
      },
      availableToolDescriptors: [],
      toolPort: { execute: async () => ({ kind: "success", callId: "c" }) },
      agentIdentityProfile: {
        agentInstanceIdentifier: "agent-l2",
        displayName: null,
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "main-1",
        isUserCreated: false,
      },
    } as unknown as WorkerAgentOptions);

    const descriptors = worker.options.availableToolDescriptors ?? [];
    const spawnDesc = descriptors.find((d) => d.name === "agent_spawn");
    const delegateDesc = descriptors.find((d) => d.name === "agent_delegate");
    const spawnTaskProps = spawnDesc?.inputSchema.properties?.tasks?.items?.properties ?? {};
    expect(spawnTaskProps.modelIdentifier).toBeDefined();
    expect((spawnTaskProps.modelIdentifier as { type?: string; minLength?: number }).type).toBe("string");
    expect((spawnTaskProps.modelIdentifier as { minLength?: number }).minLength).toBe(1);
    expect(delegateDesc?.inputSchema.properties?.tasks?.items?.properties?.modelIdentifier).toBeUndefined();
    expect(spawnDesc?.summary).toContain("缺省继承上级模型");

    const execute = worker.options.toolPort.execute;
    const ok1 = await execute(
      "agent_spawn",
      JSON.stringify({ tasks: [{ description: "子任务一", modelIdentifier: "  model-z  " }] }),
      "call-ok-1",
      new AbortController().signal,
    );
    expect(ok1.kind).toBe("success");
    expect(delegateInputs.at(-1)?.tasks[0]?.modelIdentifier).toBe("model-z");

    await execute(
      "agent_spawn",
      JSON.stringify({ tasks: [{ description: "子任务二" }] }),
      "call-ok-2",
      new AbortController().signal,
    );
    expect(delegateInputs.at(-1)?.tasks[0]).not.toHaveProperty("modelIdentifier");

    delegateInputs.length = 0;
    for (const badValue of ["", "   ", 42, null]) {
      const bad = await execute(
        "agent_spawn",
        JSON.stringify({ tasks: [{ description: "子任务", modelIdentifier: badValue }] }),
        "call-bad-" + String(badValue),
        new AbortController().signal,
      );
      expect(bad.kind).toBe("error");
      expect(bad.errorCode).toBe("delegate-model-identifier-invalid");
    }
    expect(delegateInputs).toEqual([]);

    expect(buildMainAgentToolDescriptors().find((d) => d.name === "createSecondaryAgent")?.summary).toContain(
      "modelIdentifier",
    );
  });

  it("④ 端到端 agent_spawn（L2→L3）：显式 modelIdentifier 落档案，省略时继承父级模型", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-spawn-e2e-");
    const projectRoot = await makeTempDir("astarray-v19-spawn-e2e-ws-");
    let explicitSeen = false;
    let inheritSeen = false;

    function completionMarker(): string {
      return (
        "已完成。\nASTARRAY_TASK_COMPLETION_V1 " +
        JSON.stringify({
          taskExecutionId: "task-exec:spawn",
          completionAttemptId: "attempt-" + Math.random().toString(16).slice(2),
          completedTaskIdentifiers: ["T-001"],
          claimedStatus: "complete",
          taskSequenceRevision: 1,
          declaredArtifacts: [],
        }) +
        "\n"
      );
    }

    const server = http.createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => (raw += String(chunk)));
      request.on("end", () => {
        const parsed = JSON.parse(raw) as {
          messages?: Array<{ role?: string; content?: unknown }>;
        };
        const messages = parsed.messages ?? [];
        const sysRaw = messages.find((m) => m.role === "system")?.content;
        const sys = typeof sysRaw === "string" ? sysRaw : "";
        let body: string;
        if (sys.includes("你是次级 Agent")) {
          const hasToolResult = messages.some((m) => m.role === "tool");
          if (!hasToolResult) {
            const taskPayload = raw.includes("继承任务")
              ? { description: "继承任务", displayName: "继承孙辈" }
              : {
                  description: "显式模型任务",
                  displayName: "显式孙辈",
                  modelIdentifier: "explicit-l3-model",
                };
            body =
              "data: " +
              JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "call-spawn-e2e-" + String(Math.random()).slice(2),
                          function: { name: "agent_spawn", arguments: JSON.stringify({ tasks: [taskPayload] }) },
                        },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
              }) +
              "\n\ndata: [DONE]\n\n";
          } else {
            if (raw.includes("继承任务")) inheritSeen = true;
            else explicitSeen = true;
            body =
              "data: " +
              JSON.stringify({ choices: [{ delta: { content: completionMarker() }, finish_reason: "stop" }] }) +
              "\n\ndata: [DONE]\n\n";
          }
        } else {
          body =
            "data: " +
            JSON.stringify({ choices: [{ delta: { content: completionMarker() }, finish_reason: "stop" }] }) +
            "\n\ndata: [DONE]\n\n";
        }
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end(body);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    runningServers.push(server);
    const endpoint = "http://127.0.0.1:" + String((server.address() as { port: number }).port) + "/v1/chat/completions";

    const providerRegistry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
      },
    });
    providerRegistry.register(createOpenAiCompatibleProviderRegistration());
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      useFeedbackProcess: false,
      providerRuntimeRegistry: providerRegistry,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "u2-flash",
        allowedModelIdentifiers: ["u2-flash"],
        requiredCapabilities: ["streaming", "tool-calling"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 10_000,
      },
      maximumLoopIterations: 8,
      statusPollIntervalMilliseconds: 10,
      workspaceRootPath: projectRoot,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    try {
      facade.createSession({ sessionId: "session-spawn-e2e", mode: "assist" });
      const registry = new AgentProfileRegistry({ stateDirectory });
      await registry.register({
        agentInstanceIdentifier: "l1-e2e",
        projectIdentifier: "project-alpha",
        displayName: "L1",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
        modelIdentifier: "u2-flash",
      });
      await registry.register({
        agentInstanceIdentifier: "l2-e2e",
        projectIdentifier: "project-alpha",
        displayName: "L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "l1-e2e",
        modelIdentifier: "u2-flash",
      });
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "l2-e2e",
        createdByAgentInstanceId: "l1-e2e",
      });

      await facade.submitTask({
        sessionId: "session-spawn-e2e",
        taskIdentifier: "task-spawn-explicit",
        prompt: "显式任务：派生子任务",
        projectIdentifier: "project-alpha",
        targetAgentInstanceIdentifier: "l2-e2e",
      });
      await facade.submitTask({
        sessionId: "session-spawn-e2e",
        taskIdentifier: "task-spawn-inherit",
        prompt: "继承任务：派生另一个子任务",
        projectIdentifier: "project-alpha",
        targetAgentInstanceIdentifier: "l2-e2e",
      });

      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        const profiles = await registry.list("project-alpha");
        const explicitChild = profiles.find((p) => p.displayName === "显式孙辈");
        const inheritChild = profiles.find((p) => p.displayName === "继承孙辈");
        if (explicitChild !== undefined && inheritChild !== undefined) {
          expect(explicitChild.modelIdentifier).toBe("explicit-l3-model");
          expect(inheritChild.modelIdentifier).toBe("u2-flash");
          expect(explicitChild.hierarchyLevel).toBe(3);
          expect(explicitChild.parentAgentInstanceIdentifier).toBe("l2-e2e");
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(
        `等待两个孙辈档案超时（explicitSeen=${String(explicitSeen)} inheritSeen=${String(inheritSeen)}）`,
      );
    } finally {
      await facade.shutdown();
    }
  });
});
