import { spawn, type ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import { DomainError } from "../../../packages/core/src/core/errors.js";
import {
  createDefaultNodeEnvironmentRegistration,
  resolveNodeToolchainExecutables,
  validateNodeEnvironmentArguments,
} from "../../../packages/core/src/execution/default-node-environment.js";
import type { SandboxExecutionBackend } from "../../../packages/core/src/execution/process-execution-controller.js";
import { EnvironmentProposalStore } from "../../../packages/core/src/orchestration/environment-proposal-store.js";
import { EnvironmentFacet } from "../../../packages/core/src/public-sdk-facets/environment-facet.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR } from "../../../packages/core/src/tools/environment-proposal-descriptor.js";
import { PermissionCapabilityCatalog } from "../../../packages/core/src/tools/permission-capability-catalog.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";

let root: string;
let stateDirectory: string;
let workspaceDirectory: string;
const createdRuntimes: Array<{ shutdown?: () => Promise<void> }> = [];

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v23-node-env-"));
  stateDirectory = path.join(root, "state");
  workspaceDirectory = path.join(root, "workspace");
  await fs.mkdir(stateDirectory, { recursive: true });
  await fs.mkdir(workspaceDirectory, { recursive: true });
});

afterEach(async () => {
  while (createdRuntimes.length > 0) {
    const item = createdRuntimes.pop()!;
    await item.shutdown?.().catch(() => undefined);
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** 测试沙箱后端替身：走真实后端端口协议，用本机真实 node 执行命令（不走 Windows Low IL 令牌）。 */
class RealNodeProcessSandboxBackend implements SandboxExecutionBackend {
  private readonly processes = new Map<
    string,
    { child: ChildProcess; stdout: string[]; stderr: string[]; exitCode: number | null; cancelled: boolean }
  >();
  private counter = 0;
  readonly spawnCalls: Array<{ executable: string; args: string[]; cwd: string }> = [];

  async probeCapability() {
    return {
      isAvailable: true,
      backendIdentifier: "test-real-node-process",
      isolationPrimitiveDescription: "测试宿主受控子进程（仅测试）",
      reasonUnavailable: null,
    };
  }

  async start(input: {
    readonly identity: { readonly executionId: string };
    readonly executableEntryPoint: string;
    readonly arguments: readonly string[];
    readonly workingDirectory: string;
    readonly resolvedWorkingDirectory?: string;
  }) {
    this.counter += 1;
    const handle = `test-handle-${String(this.counter)}`;
    const cwd = input.resolvedWorkingDirectory ?? input.workingDirectory;
    const child = spawn(input.executableEntryPoint, [...input.arguments], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const entry = { child, stdout: [] as string[], stderr: [] as string[], exitCode: null as number | null, cancelled: false };
    child.stdout?.on("data", (chunk) => entry.stdout.push(String(chunk)));
    child.stderr?.on("data", (chunk) => entry.stderr.push(String(chunk)));
    child.once("exit", (code) => {
      entry.exitCode = code ?? 1;
    });
    child.once("error", () => {
      entry.exitCode = 1;
    });
    this.processes.set(handle, entry);
    this.spawnCalls.push({ executable: input.executableEntryPoint, args: [...input.arguments], cwd });
    return { backendExecutionHandle: handle, status: "running" as const };
  }

  async readStatus(handle: string) {
    const entry = this.processes.get(handle);
    if (entry === undefined || entry.exitCode === null) {
      return { status: "running" as const, exitCode: null, failureReason: null };
    }
    if (entry.cancelled) {
      return { status: "cancelled" as const, exitCode: entry.exitCode, failureReason: "cancelled" };
    }
    return entry.exitCode === 0
      ? { status: "succeeded" as const, exitCode: 0, failureReason: null }
      : { status: "failed" as const, exitCode: entry.exitCode, failureReason: "exit-nonzero" };
  }

  async readOutputStream(input: { readonly backendExecutionHandle: string; readonly stream: "stdout" | "stderr"; readonly fromCursorBytes: number }) {
    const entry = this.processes.get(input.backendExecutionHandle);
    const text = (entry === undefined ? [] : input.stream === "stdout" ? entry.stdout : entry.stderr).join("");
    return { text, nextCursorBytes: Buffer.byteLength(text, "utf8"), isTruncated: false };
  }

  async cancel(handle: string) {
    const entry = this.processes.get(handle);
    if (entry !== undefined) {
      entry.cancelled = true;
      entry.child.kill();
    }
    return { status: "cancelled" as const, exitCode: entry?.exitCode ?? null, failureReason: "cancelled" };
  }
}

async function createRuntimeWithBackend(backend: SandboxExecutionBackend, extra: Record<string, unknown> = {}) {
  const runtime = await createApplicationRuntime({
    mode: "assist",
    stateDirectory,
    concurrency: 1,
    failureThreshold: 3,
    maxLoopIterations: 4,
    useFeedbackProcess: false,
    authenticatedUserId: "user-1",
    mainAgentInstanceId: "main-1",
    streamOutput: () => {},
    sandboxExecutionBackend: backend,
    ...extra,
  } as never);
  createdRuntimes.push(runtime as never);
  return runtime;
}

function ownershipFor(agentInstanceId: string) {
  return {
    projectIdentifier: "project-node",
    agentInstanceIdentifier: agentInstanceId,
    missionIdentifier: "mission-node-1",
    taskIdentifier: "T-001",
    attemptNumber: 1,
    authorizationRevision: 1,
  };
}

async function runProcessTool(
  controller: unknown,
  agentInstanceId: string,
  args: Record<string, unknown>,
) {
  return executeBuiltinTool(
    "processExecution",
    JSON.stringify(args),
    {
      workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
      temporaryDirectoryPath: root,
      requestingAgentInstanceId: agentInstanceId,
      protectedStoragePolicy: new ProtectedStoragePolicy({ stateDirectoryPath: root }),
      processExecutionController: controller,
      processExecutionOwnership: ownershipFor(agentInstanceId),
      projectIdentifier: "project-node",
    } as never,
  );
}

async function waitForSucceeded(controller: { readStatus: (i: { requestingAgentInstanceIdentifier: string; executionId: string }) => Promise<{ status: string }> }, agentId: string, executionId: string) {
  for (let i = 0; i < 100; i += 1) {
    const status = await controller.readStatus({ requestingAgentInstanceIdentifier: agentId, executionId });
    if (status.status === "succeeded" || status.status === "failed") return status;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("执行超时未完成");
}

describe("V23-1 默认受控 Node 环境装配与提案链路", () => {
  it("① 默认装配含 node 环境；processExecution 用 node 跑真实 node --version 成功（cwd 解析到项目根）", async () => {
    const backend = new RealNodeProcessSandboxBackend();
    const runtime = await createRuntimeWithBackend(backend);

    expect(runtime.executionEnvironmentRegistry.has("node")).toBe(true);
    const nodeEntry = runtime.executionEnvironmentRegistry.get("node");
    expect(nodeEntry?.policy.executableIdentifiers["node"]).toBe(process.execPath);

    const started = await runProcessTool(runtime.processExecutionController, "agent-l3-node", {
      action: "start",
      environmentIdentifier: "node",
      executableIdentifier: "node",
      arguments: ["--version"],
      workingDirectory: ".",
    });
    expect(started.isSideEffectFree).toBe(false);
    const executionId = (JSON.parse(started.outputText) as { executionId: string }).executionId;
    await waitForSucceeded(runtime.processExecutionController, "agent-l3-node", executionId);

    const output = await runProcessTool(runtime.processExecutionController, "agent-l3-node", {
      action: "readOutput",
      executionId,
      stream: "stdout",
      fromCursorBytes: 0,
    });
    expect(JSON.stringify(output)).toContain(process.versions.node);
    expect(backend.spawnCalls[0]?.cwd).toBe(workspaceDirectory);
    expect(backend.spawnCalls[0]?.executable).toBe(process.execPath);

    // npm 若存在（npm-cli.js 前缀由宿主策略固定注入）也可经 node 跑通 --version。
    const toolchain = resolveNodeToolchainExecutables();
    if (toolchain.executables["npm"] !== undefined) {
      const npmStarted = await runProcessTool(runtime.processExecutionController, "agent-l3-node", {
        action: "start",
        environmentIdentifier: "node",
        executableIdentifier: "npm",
        arguments: ["--version"],
        workingDirectory: ".",
      });
      const npmExecutionId = (JSON.parse(npmStarted.outputText) as { executionId: string }).executionId;
      await waitForSucceeded(runtime.processExecutionController, "agent-l3-node", npmExecutionId);
      const npmOutput = await runProcessTool(runtime.processExecutionController, "agent-l3-node", {
        action: "readOutput",
        executionId: npmExecutionId,
        stream: "stdout",
        fromCursorBytes: 0,
      });
      expect(JSON.stringify(npmOutput)).toMatch(/\d+\.\d+\.\d+/u);
    }
  });

  it("② 白名单拒绝危险 node/npm 参数且拒绝发生在 spawn 之前；安全参数通过", async () => {
    const backend = new RealNodeProcessSandboxBackend();
    const runtime = await createRuntimeWithBackend(backend);

    const rejectedArgs: Array<{ executableIdentifier: string; arguments: string[] }> = [
      { executableIdentifier: "node", arguments: ["-e", "process.exit(0)"] },
      { executableIdentifier: "node", arguments: ["--eval=1"] },
      { executableIdentifier: "node", arguments: ["../outside.js"] },
      { executableIdentifier: "node", arguments: ["/abs/outside.js"] },
      { executableIdentifier: "npm", arguments: ["install", "lodash", "-g"] },
      { executableIdentifier: "npm", arguments: ["install", "lodash"] },
      { executableIdentifier: "npm", arguments: ["ci"] },
      { executableIdentifier: "npm", arguments: ["run", "build", "--prefix", "/tmp/escape"] },
      { executableIdentifier: "npm", arguments: ["run", "build", "--prefix=/tmp/escape"] },
    ];
    for (const item of rejectedArgs) {
      await expect(
        runProcessTool(runtime.processExecutionController, "agent-l3-node", {
          action: "start",
          environmentIdentifier: "node",
          executableIdentifier: item.executableIdentifier,
          arguments: item.arguments,
          workingDirectory: ".",
        }),
      ).rejects.toMatchObject({ errorCode: "execution-request-invalid" });
    }
    expect(backend.spawnCalls).toHaveLength(0);

    for (const okArgs of [
      { executableIdentifier: "npm", arguments: ["run", "build"] },
      { executableIdentifier: "npm", arguments: ["test"] },
      { executableIdentifier: "npm", arguments: ["--version"] },
      { executableIdentifier: "node", arguments: ["script.js"] },
      { executableIdentifier: "node", arguments: ["--test", "tests/a.test.mjs"] },
    ]) {
      expect(validateNodeEnvironmentArguments({ environmentIdentifier: "node", ...okArgs })).toBeNull();
    }
  });

  it("③ proposeEnvironment → 提案 pending 可见 → 批准即登记 → processExecution 用 node 可用", async () => {
    const backend = new RealNodeProcessSandboxBackend();
    const runtime = await createRuntimeWithBackend(backend, { enableDefaultNodeEnvironment: false });
    const proposalStore = new EnvironmentProposalStore({ stateDirectory });

    const proposalArgs = {
      capability: "custom-node-toolchain",
      disclaimer: "Agent 提议，需用户审批。",
      recommendedOptionId: "opt-a",
      options: [
        {
          optionId: "opt-a",
          summary: "登记受控 Node 环境",
          commands: ["echo noop"],
          sourceUrls: ["https://example.com/node"],
          requestedVersion: "22",
          rollback: "移除登记",
        },
      ],
    };
    const requiredFields = (
      (PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR.inputSchema as { properties: { options: { items: { required: string[] } } } })
        .properties.options.items.required
    ).slice();
    for (const field of ["optionId", "summary", "commands", "sourceUrls", "requestedVersion", "rollback"]) {
      expect(requiredFields).toContain(field);
    }

    const proposed = await executeBuiltinTool(
      "proposeEnvironment",
      JSON.stringify(proposalArgs),
      {
        workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
        requestingAgentInstanceId: "agent-l2",
        projectIdentifier: "project-node",
        environmentProposalStore: proposalStore,
        resolveCallerHierarchyLevel: async () => 2,
      } as never,
    );
    const proposalId = (JSON.parse(proposed.outputText) as { proposal: { proposalIdentifier: string } }).proposal.proposalIdentifier;

    // 待审批队列可见（UI 环境提案卡片读取同一 store.list(projectIdentifier)）。
    const pendingList = await proposalStore.list("project-node");
    expect(pendingList.filter((item) => item.status === "pending").map((item) => item.proposal.proposalIdentifier)).toContain(proposalId);

    // 未批准前不自动登记。
    expect(runtime.executionEnvironmentRegistry.has("custom-node-toolchain")).toBe(false);

    const facet = new EnvironmentFacet({
      assertOpen: () => {},
      requireSession: () => {},
      stateDirectory,
      runtime: {
        executionEnvironmentRegistry: runtime.executionEnvironmentRegistry,
        processExecutionController: runtime.processExecutionController,
      },
      createPublicError: (code: string, message: string) => new DomainError("invalid-task-chain", `${code}:${message}`),
    });
    // 批准后由 Core 立即物化登记到共享 registry，无需重启或先点「执行安装」。
    const approved = await facet.decideEnvironmentProposal({
      sessionId: "s-env",
      proposalIdentifier: proposalId,
      projectIdentifier: "project-node",
      decision: "approve",
      optionId: "opt-a",
      projectRootPath: workspaceDirectory,
    });
    expect(approved.status).toBe("approved");
    expect(runtime.executionEnvironmentRegistry.has(proposalId)).toBe(true);
    expect(runtime.executionEnvironmentRegistry.has("custom-node-toolchain")).toBe(true);

    const started = await runProcessTool(runtime.processExecutionController, "agent-l3-node", {
      action: "start",
      environmentIdentifier: "custom-node-toolchain",
      executableIdentifier: "node",
      arguments: ["--version"],
      workingDirectory: ".",
    });
    const executionId = (JSON.parse(started.outputText) as { executionId: string }).executionId;
    await waitForSucceeded(runtime.processExecutionController, "agent-l3-node", executionId);
  });

  it("④ enableDefaultNodeEnvironment=false 禁用默认环境；processExecution 权限组映射仍受控于权限目录", async () => {
    const backend = new RealNodeProcessSandboxBackend();
    const runtime = await createRuntimeWithBackend(backend, { enableDefaultNodeEnvironment: false });
    expect(runtime.executionEnvironmentRegistry.has("node")).toBe(false);
    expect(createDefaultNodeEnvironmentRegistration().environmentIdentifier).toBe("node");

    await expect(
      runProcessTool(runtime.processExecutionController, "agent-l3-node", {
        action: "start",
        environmentIdentifier: "node",
        executableIdentifier: "node",
        arguments: ["--version"],
        workingDirectory: ".",
      }),
    ).rejects.toMatchObject({ errorCode: "execution-environment-not-found" });

    const catalog = new PermissionCapabilityCatalog();
    const mapping = catalog.listToolMappings().find((item) => item.toolName === "processExecution");
    expect(mapping?.capabilityIds).toContain("process.execute-sandboxed");
    expect(catalog.getCapability("process.execute-sandboxed")).toBeDefined();
  });
});
