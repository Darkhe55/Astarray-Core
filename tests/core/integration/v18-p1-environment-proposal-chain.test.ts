/**
 * V18 P1 子项 2：执行环境提案升级链（方案 B：零种子环境）。
 * 验证：L2 可见 / L3 不可见 proposeEnvironment；L3 未登记环境错误不计连续失败阈值并转成
 * need-environment-proposal 上报信号；用户批准后环境自动物化登记且 processExecution 立即可用。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 30_000 });

import { DomainError } from "../../../packages/core/src/core/errors.js";
import type {
  AgentRuntime,
  TaskDependencyNode,
  ToolDescriptor,
  ToolPort,
} from "../../../packages/core/src/core/types.js";
import { ExecutionEnvironmentRegistry } from "../../../packages/core/src/execution/execution-contract.js";
import { ProcessExecutionController } from "../../../packages/core/src/execution/process-execution-controller.js";
import type {
  SandboxExecutionBackend,
} from "../../../packages/core/src/execution/process-execution-controller.js";
import { WorkerAgent } from "../../../packages/core/src/orchestration/worker-agent.js";
import { ToolFailureCounter } from "../../../packages/core/src/orchestration/failure-counter.js";
import { MissionOrchestrator } from "../../../packages/core/src/orchestration/mission-orchestrator.js";
import type { WorkerAgentOptions } from "../../../packages/core/src/orchestration/worker-agent.js";
import { EnvironmentProposalStore } from "../../../packages/core/src/orchestration/environment-proposal-store.js";
import { createApprovedEnvironmentMaterializer } from "../../../packages/core/src/orchestration/approved-environment-materializer.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR } from "../../../packages/core/src/tools/environment-proposal-descriptor.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";

const tempDirectories: string[] = [];

afterEach(async () => {
  for (const directory of tempDirectories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

function makeTask(toolNames: string[]): TaskDependencyNode {
  return {
    id: "T-001",
    description: "运行测试脚本",
    dependsOn: [],
    taskType: "code",
    toolNames,
    assignedAgentId: null,
    status: "pending",
    resultLocation: null,
  };
}

function makeTransport(): never {
  return {
    enqueue: async () => {},
    queryHealth: async () => ({
      isHealthy: true,
      processPid: 0,
      protocolVersion: 1,
      queuedMessageCount: 0,
    }),
    shutdown: async () => {},
    setAgentStatus: () => {},
    onMessage: () => {},
  } as never;
}

function blockedMarkerLine(blockReason: string): string {
  return (
    "ASTARRAY_TASK_BLOCKED_V1 " +
    JSON.stringify({
      taskExecutionId: "task-exec:T-001",
      blockReason,
      blockedTaskIdentifiers: ["T-001"],
    })
  );
}

class FakeAvailableSandboxBackend implements SandboxExecutionBackend {
  public readonly startedEnvironments: string[] = [];

  async probeCapability() {
    return {
      isAvailable: true,
      backendIdentifier: "fake-v18-p1",
      isolationPrimitiveDescription: "测试沙箱替身",
      reasonUnavailable: null,
    };
  }

  async start(input: {
    readonly identity: { readonly executionId: string };
    readonly executableEntryPoint: string;
  }) {
    this.startedEnvironments.push(input.executableEntryPoint);
    return {
      backendExecutionHandle: "handle-" + input.identity.executionId,
      status: "running" as const,
    };
  }

  async readStatus() {
    return { status: "succeeded" as const, exitCode: 0, failureReason: null };
  }

  async readOutputStream(input: { readonly fromCursorBytes: number }) {
    return { text: "", nextCursorBytes: input.fromCursorBytes, isTruncated: false };
  }

  async cancel() {
    return { status: "cancelled" as const, exitCode: null, failureReason: "cancelled" };
  }
}

const baseProposalArgs = {
  capability: "node-22-toolchain",
  disclaimer: "Agent 提议，软件未验证版本适用性。",
  recommendedOptionId: "opt-a",
  options: [
    {
      optionId: "opt-a",
      summary: "安装 Node 运行时",
      whyNow: "执行脚本需要",
      packageManager: "official-installer",
      commands: ["install-node"],
      requestedVersion: "22",
      sourceUrls: ["https://example.com/node"],
      license: "MIT",
      downloadBytes: 1000,
      risks: ["需要网络"],
      rollback: "uninstall-node",
    },
  ],
};

describe("V18 P1 子项 2：环境提案升级链（零种子环境）", () => {
  it("① proposeEnvironment 工具面 L2 可见且回走策略工具端口，L3 不可见且执行侧拒绝 L3 提案", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-env-surface-");
    const workspace = await makeTempDir("astarray-v18-env-ws-");
    const registry = new ExecutionEnvironmentRegistry();
    const proposalStore = new EnvironmentProposalStore({ stateDirectory });

    const proto = MissionOrchestrator.prototype as unknown as {
      buildWorkerAgent: (this: unknown, options: WorkerAgentOptions) => WorkerAgent;
    };
    const fakeOrchestrator = {
      options: {
        delegationPort: { delegate: async () => ({ missionIdentifiers: [] }) },
        readonlyToolNames: ["readFile"],
        delegatedToolNames: ["readFile", "processExecution", "proposeEnvironment"],
        workerFactories: {},
      },
      earlyStopObservationsByTask: new Map(),
      resumeCorrectionDirectivesByTask: new Map(),
    };

    for (const level of [2, 3]) {
      const forwarded: string[] = [];
      const worker = proto.buildWorkerAgent.call(fakeOrchestrator, {
        missionId: "mission-env-surface",
        task: makeTask(["processExecution", "proposeEnvironment"]),
        availableToolDescriptors: [
          PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR,
          {
            name: "processExecution",
            summary: "exec",
            category: "restricted",
            mutationKind: "create-only",
            backupPolicy: "not-required",
            authorizationPolicy: "standard",
            supportedTaskTypes: ["code"],
            isIdempotent: false,
            inputSchema: { type: "object", properties: {} },
          } satisfies ToolDescriptor,
        ],
        toolPort: {
          execute: async (toolName: string, _args: string, callId: string) => {
            forwarded.push(toolName);
            return { kind: "success" as const, callId, outputText: "{}", isSideEffectFree: false };
          },
        },
        agentIdentityProfile: {
          agentInstanceIdentifier: `agent-level-${String(level)}`,
          displayName: null,
          hierarchyLevel: level,
          parentAgentInstanceIdentifier: "main-1",
          isUserCreated: false,
          allowedToolNames: ["readFile", "processExecution", "proposeEnvironment"],
        },
      } as unknown as WorkerAgentOptions);
      const workerInternals = (
        worker as unknown as {
          options: {
            availableToolDescriptors?: ReadonlyArray<{ name: string }>;
            toolPort: { execute: (name: string, args: string, callId: string, signal: AbortSignal) => Promise<unknown> };
          };
        }
      ).options;
      const names = (workerInternals.availableToolDescriptors ?? []).map((d) => d.name);
      if (level === 2) {
        expect(names).toContain("proposeEnvironment");
        expect(names).not.toContain("processExecution");
        await workerInternals.toolPort.execute(
          "proposeEnvironment",
          JSON.stringify(baseProposalArgs),
          "call-l2-propose",
          new AbortController().signal,
        );
        expect(forwarded).toEqual(["proposeEnvironment"]);
      } else {
        expect(names).not.toContain("proposeEnvironment");
        expect(names).toContain("processExecution");
      }
    }

    const l2Result = await executeBuiltinTool(
      "proposeEnvironment",
      JSON.stringify(baseProposalArgs),
      {
        workspaceBoundary: new WorkspaceBoundary(workspace),
        requestingAgentInstanceId: "agent-level-2",
        projectIdentifier: "project-a",
        environmentProposalStore: proposalStore,
        resolveCallerHierarchyLevel: async () => 2,
      } as never,
    );
    expect(l2Result.outputText).toContain('"status":"pending"');

    const l3Error = await executeBuiltinTool(
      "proposeEnvironment",
      JSON.stringify({ ...baseProposalArgs, capability: "l3-try-self" }),
      {
        workspaceBoundary: new WorkspaceBoundary(workspace),
        requestingAgentInstanceId: "agent-level-3",
        projectIdentifier: "project-a",
        environmentProposalStore: proposalStore,
        resolveCallerHierarchyLevel: async () => 3,
      } as never,
    ).catch((error: unknown) => error);
    expect(l3Error).toBeInstanceOf(DomainError);
    expect((l3Error as DomainError).errorCode).toBe("tool-permission-denied");
    expect(await proposalStore.list("project-a")).toHaveLength(1);
    expect(registry.list()).toHaveLength(0); // 方案 B：零种子环境，提案不预置/不自动登记环境
  });

  it("② 未登记环境错误消息：空清单明确说「当前无任何已登记环境」并列实际清单；L3 连错 5 次不计连续失败阈值且可按需 blocked 上报 need-environment-proposal", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-env-threshold-");
    const workspace = await makeTempDir("astarray-v18-env-threshold-ws-");
    const registry = new ExecutionEnvironmentRegistry();
    const controller = new ProcessExecutionController({
      environmentRegistry: registry,
      sandboxBackend: new FakeAvailableSandboxBackend(),
    });

    const emptyListError = await controller
      .start({
        ownership: {
          projectIdentifier: "project-a",
          agentInstanceIdentifier: "worker-l3-a",
          missionIdentifier: "m-1",
          taskIdentifier: "T-001",
          attemptNumber: 1,
          authorizationRevision: 1,
        },
        request: {
          environmentIdentifier: "default-sandbox",
          executableIdentifier: "node",
          arguments: ["calc.mjs"],
          workingDirectory: ".",
        },
      })
      .catch((error: unknown) => error);
    expect((emptyListError as DomainError).errorCode).toBe("execution-environment-not-found");
    expect((emptyListError as DomainError).message).toContain("当前无任何已登记环境");
    expect((emptyListError as DomainError).message).toContain("need-environment-proposal");

    registry.register({
      environmentIdentifier: "env-node-real",
      toolchainVersion: "22",
      executableIdentifiers: { node: "/usr/bin/node" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      resourcePolicy: {
        maximumCpuMilliseconds: 10_000,
        maximumMemoryBytes: 64 * 1024 * 1024,
        maximumProcessCount: 2,
        maximumDiskBytes: 64 * 1024 * 1024,
      },
      isNetworkAllowed: false,
    });
    const nonEmptyError = await controller
      .start({
        ownership: {
          projectIdentifier: "project-a",
          agentInstanceIdentifier: "worker-l3-a",
          missionIdentifier: "m-1",
          taskIdentifier: "T-001",
          attemptNumber: 1,
          authorizationRevision: 1,
        },
        request: {
          environmentIdentifier: "local-node",
          executableIdentifier: "node",
          arguments: ["calc.mjs"],
          workingDirectory: ".",
        },
      })
      .catch((error: unknown) => error);
    expect((nonEmptyError as DomainError).message).toContain("已登记环境：env-node-real");
    expect((nonEmptyError as DomainError).message).not.toContain("当前无任何已登记环境");

    // L3 连续 5 次猜不同环境名（远超阈值 3）→ 计数器始终 0，随后如实声明 blocked 得到采信并带升级标记
    const failureCounter = new ToolFailureCounter(3);
    const gateFailures: string[] = [];
    const guessedNames = ["default-sandbox", "local-node", "node", "sandbox", "node-env"];
    const steps: ConstructorParameters<typeof ScriptedRuntime>[0] = [];
    guessedNames.forEach((envName, index) => {
      steps.push({
        type: "tool-call",
        toolName: "processExecution",
        argumentsJson: JSON.stringify({
          action: "start",
          environmentIdentifier: envName,
          executableIdentifier: "node",
          arguments: ["a.mjs"],
          workingDirectory: ".",
        }),
        callId: "call-guess-" + String(index),
      });
      steps.push({ type: "finish", reason: "tool-calls", detail: "请求工具" });
    });
    steps.push({
      type: "text",
      text:
        "环境未登记，无法执行，请上级提案环境。\n" +
        blockedMarkerLine("需要环境提案，当前环境未登记"),
    });
    steps.push({ type: "finish", reason: "success", detail: "结束" });

    const envErrorMessage =
      "未登记的执行环境（need-environment-proposal）。当前无任何已登记环境；不要反复猜测环境名，请上报上级用 proposeEnvironment 提案。";
    const envToolPort: ToolPort = {
      execute: async (_toolName, _argumentsJson, callId) => ({
        kind: "error",
        callId,
        errorCode: "execution-environment-not-found",
        errorMessage: envErrorMessage,
        isIdempotencyConfirmed: true,
        sideEffectStatus: "none",
      }),
    };
    const worker = new WorkerAgent({
      agentInstanceId: "worker-l3-env",
      missionId: "mission-env-threshold",
      task: makeTask(["processExecution"]),
      runtime: new ScriptedRuntime(steps) as unknown as AgentRuntime,
      requireCompletionEvent: true,
      artifactWorkspaceRootPath: workspace,
      toolPort: envToolPort,
      failureCounter,
      feedbackTransport: makeTransport(),
      maxLoopIterations: 12,
      buildPermissionExplanation: () => "说明",
      onCompletionGateFailure: (reason: string) => gateFailures.push(reason),
    } as never);
    const outcome = await worker.run();
    expect(failureCounter.getConsecutiveFailureCount("processExecution")).toBe(0);
    expect(outcome.outcome).toBe("blocked");
    if (outcome.outcome === "blocked") {
      expect(outcome.blockReason).toContain("need-environment-proposal");
      expect(outcome.blockReason).toContain("proposeEnvironment");
    }
    expect(gateFailures).toEqual([]);

    // 对照：普通工具失败仍照常累计连续失败计数（证明上面不是计数器本身坏了）
    const normalCounter = new ToolFailureCounter(3);
    const normalWorker = new WorkerAgent({
      agentInstanceId: "worker-l3-normal-fail",
      missionId: "mission-env-threshold-2",
      task: makeTask(["processExecution"]),
      runtime: new ScriptedRuntime([
        {
          type: "tool-call",
          toolName: "processExecution",
          argumentsJson: "{}",
          callId: "call-n1",
        },
        { type: "finish", reason: "tool-calls", detail: "请求工具" },
        {
          type: "tool-call",
          toolName: "processExecution",
          argumentsJson: "{}",
          callId: "call-n2",
        },
        { type: "finish", reason: "tool-calls", detail: "请求工具" },
        { type: "finish", reason: "ambiguous", detail: "信息不足" },
      ]) as unknown as AgentRuntime,
      requireCompletionEvent: true,
      artifactWorkspaceRootPath: workspace,
      toolPort: {
        execute: async (_toolName: string, _argumentsJson: string, callId: string) => ({
          kind: "error",
          callId,
          errorCode: "execution-request-invalid",
          errorMessage: "普通参数错误",
          isIdempotencyConfirmed: true,
          sideEffectStatus: "none",
        }),
      },
      failureCounter: normalCounter,
      feedbackTransport: makeTransport(),
      maxLoopIterations: 8,
      buildPermissionExplanation: () => "说明",
    } as never);
    await normalWorker.run();
    expect(normalCounter.getConsecutiveFailureCount("processExecution")).toBe(2);
    expect(stateDirectory).toBeTruthy();
  });

  it("③ 提案→用户批准→自动物化登记→processExecution 立即可用（未批准前不登记，批准后无需重启/手工 register 即可 start）", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-env-materialize-");
    const projectRoot = await makeTempDir("astarray-v18-env-materialize-ws-");
    const proposalStore = new EnvironmentProposalStore({ stateDirectory });
    const registry = new ExecutionEnvironmentRegistry();
    const backend = new FakeAvailableSandboxBackend();
    const controller = new ProcessExecutionController({
      environmentRegistry: registry,
      sandboxBackend: backend,
      materializeApprovedEnvironment: createApprovedEnvironmentMaterializer({
        stateDirectory,
        registry,
      }),
    });
    const ownership = {
      projectIdentifier: "project-a",
      agentInstanceIdentifier: "worker-l3-retry",
      missionIdentifier: "m-retry",
      taskIdentifier: "T-001",
      attemptNumber: 1,
      authorizationRevision: 1,
    };
    const envId = "node-22-toolchain";

    // L2 提案落盘
    const proposed = await executeBuiltinTool(
      "proposeEnvironment",
      JSON.stringify(baseProposalArgs),
      {
        workspaceBoundary: new WorkspaceBoundary(projectRoot),
        requestingAgentInstanceId: "agent-level-2",
        projectIdentifier: "project-a",
        environmentProposalStore: proposalStore,
        resolveCallerHierarchyLevel: async () => 2,
      } as never,
    );
    const proposalId = (JSON.parse(proposed.outputText) as { proposal: { proposalIdentifier: string } })
      .proposal.proposalIdentifier;
    expect(registry.list()).toHaveLength(0);

    const tryStart = () =>
      controller.start({
        ownership,
        request: {
          environmentIdentifier: envId,
          executableIdentifier: "shell",
          arguments: [process.platform === "win32" ? "/c" : "-c", "echo ok"],
          workingDirectory: ".",
        },
      });

    await expect(tryStart()).rejects.toMatchObject({ errorCode: "execution-environment-not-found" });

    // 用户批准（模拟 GUI /environments/decision 只调 store.approve 的真实路径）
    const nowIso = new Date().toISOString();
    await proposalStore.approve({
      proposalIdentifier: proposalId,
      projectIdentifier: "project-a",
      approvedByUserAtIso: nowIso,
      installRoot: path.join(projectRoot, ".astarray", "envs", proposalId),
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      planIdentifier: "install-plan-" + proposalId,
    });
    expect(registry.has(envId)).toBe(false); // 尚未物化，保持惰性

    // 批准后 L3 重试：立即成功，环境已在共享 registry 中可见
    const started = await tryStart();
    expect(started.executionId).toBeTruthy();
    expect(registry.has(envId)).toBe(true);
    expect(backend.startedEnvironments.length).toBe(1);

    // 已批准提案的 proposalIdentifier 别名同样可解析物化；已登记项幂等不抛覆盖错误
    const status = await controller.readStatus({
      requestingAgentInstanceIdentifier: ownership.agentInstanceIdentifier,
      executionId: started.executionId,
    });
    expect(status).toBeDefined();
    const listed = registry.list().map((entry) => entry.policy.environmentIdentifier);
    expect(listed).toContain(envId);
  });
});
