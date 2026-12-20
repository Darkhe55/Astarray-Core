/**
 * V4 报告（2026-12-20）两处代码缺陷的回归钉住：
 *
 * **V4-#2 taskSequenceStatus 序列标识不匹配**：
 * V3-#1 的缺省 `central-<agentId>` 是中央任务存储（CentralTaskStore）的命名，
 * 版本化序列库里持久 Worker 的工作序列叫 `task-sequence`、次级 Agent 的用户
 * 任务序列叫 `sequence-<agentId>` ⇒ 缺省查询恒报「序列不存在」（V4 实测
 * `central-worker:mission-fee1daca:persistent:1` 断点）。
 * 修复：缺省 ⇒ 解析调用方**名下真实存在**的序列（getDefaultSnapshot）；
 * 模型从中央任务上下文抄来的 `central-<本人>` 视为同一缺省。
 *
 * **V4-#1 processExecution 环境断链**：
 * 「未登记的执行环境」发生在 start() 副作用通道之前，却不在前置拒绝集合 ⇒
 * 模型第一次猜错环境名就把已批单次授权烧成 requires-reconciliation，修正后
 * 重试恒被「授权已被消费」拒绝（V4 实测）。
 * 修复：①execution-environment-not-found / execution-backend-unsupported
 * 归入前置拒绝（确定无副作用，授权可恢复）；②报错携带已登记环境清单与
 * proposeEnvironment 恢复入口；③提示词与 schema 说明环境参数来源。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DomainError } from "../../../packages/core/src/core/errors.js";
import { ProcessExecutionController } from "../../../packages/core/src/execution/process-execution-controller.js";
import type { SandboxExecutionBackend } from "../../../packages/core/src/execution/process-execution-controller.js";
import { ExecutionEnvironmentRegistry } from "../../../packages/core/src/execution/execution-contract.js";
import { AgentTaskSequenceStore } from "../../../packages/core/src/orchestration/agent-task-sequence-store.js";
import {
  TaskSequenceManageController,
  TaskSequenceStatusController,
} from "../../../packages/core/src/orchestration/task-sequence-controllers.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { isExecutionRefusalErrorCode } from "../../../packages/core/src/tools/policy-wrapper.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";

let temporaryDirectory: string;
let workspaceDirectory: string;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v4-"));
  workspaceDirectory = path.join(temporaryDirectory, "workspace");
  await fs.mkdir(workspaceDirectory);
  await fs.mkdir(path.join(temporaryDirectory, "temp"));
});

afterEach(async () => {
  await fs.rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const WORKER_ID = "worker:mission-v4:persistent:1";

function buildSequenceStack() {
  const store = new AgentTaskSequenceStore({ baseDirectory: temporaryDirectory });
  const manageController = new TaskSequenceManageController(store, {
    resolveCreatorOf: () => null,
  });
  const statusController = new TaskSequenceStatusController(store);
  return { store, manageController, statusController };
}

async function seedWorkerSequence(
  stack: ReturnType<typeof buildSequenceStack>,
  sequenceId: string,
): Promise<void> {
  await stack.manageController.publishOrInsertTask({
    ownerAgentInstanceId: WORKER_ID,
    actor: { sourceKind: "user", actorId: "user-1" },
    sequenceId,
    task: {
      taskId: "task-v4-1",
      title: "V4 任务",
      priorityTier: 0,
      externalReference: "mission:mission-v4",
    },
    anchor: { predecessorTaskIds: [], successorTaskIds: [] },
  });
}

describe("V4-#2：taskSequenceStatus 缺省解析本人名下真实序列", () => {
  it("① 名下恰有一个序列（task-sequence）⇒ 缺省返回它（不再报 central- 不存在）", async () => {
    const stack = buildSequenceStack();
    await seedWorkerSequence(stack, "task-sequence");
    const snapshot = await stack.statusController.getDefaultSnapshot({
      ownerAgentInstanceId: WORKER_ID,
      viewer: { sourceKind: "agent", actorId: WORKER_ID },
    });
    expect(snapshot.sequenceId).toBe("task-sequence");
    expect(snapshot.ownerAgentInstanceId).toBe(WORKER_ID);
    expect(snapshot.nodes.map((node) => node.taskId)).toContain("task-v4-1");
  });

  it("② 名下没有任何序列 ⇒ 如实报「名下没有任务序列」（区别于指定序列不存在）", async () => {
    const stack = buildSequenceStack();
    await seedWorkerSequence(stack, "task-sequence");
    const error = await stack.statusController
      .getDefaultSnapshot({
        ownerAgentInstanceId: "worker:mission-other:persistent:1",
        viewer: { sourceKind: "agent", actorId: "worker:mission-other:persistent:1" },
      })
      .catch((candidate: unknown) => candidate);
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).errorCode).toBe("task-sequence-not-found");
    expect((error as DomainError).message).toContain("名下没有任何任务序列");
  });

  it("③ 工具面端到端：缺省与 central-<本人> 别名都解析到名下真实序列", async () => {
    const stack = buildSequenceStack();
    await seedWorkerSequence(stack, "task-sequence");
    const context = {
      workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
      temporaryDirectoryPath: path.join(temporaryDirectory, "temp"),
      requestingAgentInstanceId: WORKER_ID,
      backupServicePort: null,
      vault: null,
      deletionController: null,
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: temporaryDirectory,
      }),
      taskSequenceStatusController: stack.statusController,
    } as never;
    const defaulted = await executeBuiltinTool("taskSequenceStatus", "{}", context);
    expect(JSON.parse(defaulted.outputText)).toMatchObject({
      sequenceId: "task-sequence",
      ownerAgentInstanceId: WORKER_ID,
    });
    /** 兼容：模型从中央任务上下文抄来的 central-<本人> ⇒ 同一缺省解析。 */
    const aliased = await executeBuiltinTool(
      "taskSequenceStatus",
      JSON.stringify({ sequenceId: "central-" + WORKER_ID }),
      context,
    );
    expect(JSON.parse(aliased.outputText)).toMatchObject({
      sequenceId: "task-sequence",
    });
    /** 显式查他人命名风格的序列 ⇒ 维持「指定序列不存在」原报错。 */
    await expect(
      executeBuiltinTool(
        "taskSequenceStatus",
        JSON.stringify({ sequenceId: "sequence-not-exist" }),
        context,
      ),
    ).rejects.toThrowError(/序列不存在: sequence-not-exist/);
  });
});

describe("V4-#1：processExecution 环境断链修复", () => {
  it("④ 环境未登记/无后端归入前置拒绝（授权可恢复）；幂等毒化不得放宽", () => {
    expect(isExecutionRefusalErrorCode("execution-environment-not-found")).toBe(true);
    expect(isExecutionRefusalErrorCode("execution-backend-unsupported")).toBe(true);
    /** 既有集合不回归。 */
    expect(isExecutionRefusalErrorCode("execution-request-invalid")).toBe(true);
    expect(isExecutionRefusalErrorCode("tool-permission-denied")).toBe(true);
    /** 毒化幂等键是「副作用可能已发生」，绝不许按无副作用释放。 */
    expect(isExecutionRefusalErrorCode("execution-idempotency-conflict")).toBe(false);
  });

  it("⑤ 未登记环境报错携带已登记清单与 proposeEnvironment 恢复入口", async () => {
    const environmentRegistry = new ExecutionEnvironmentRegistry();
    environmentRegistry.register({
      environmentIdentifier: "env-node",
      toolchainVersion: "node-20",
      executableIdentifiers: { node: "node" },
      allowedInputProjectRelativePrefixes: ["."],
      allowedOutputProjectRelativePrefixes: ["."],
      resourcePolicy: {
        maximumCpuMilliseconds: 60_000,
        maximumMemoryBytes: 268_435_456,
        maximumProcessCount: 4,
        maximumDiskBytes: 67_108_864,
      },
      isNetworkAllowed: false,
    });
    const availableBackend: SandboxExecutionBackend = {
      probeCapability: async () => ({
        isAvailable: true,
        backendIdentifier: "fake",
        isolationPrimitiveDescription: "测试后端",
        reasonUnavailable: null,
      }),
      start: async () => ({ backendExecutionHandle: "h-1", status: "running" }),
      readStatus: async () => ({ status: "running", exitCode: null, failureReason: null }),
      readOutputStream: async () => ({ text: "", nextCursorBytes: 0, isTruncated: false }),
      cancel: async () => ({ status: "cancelled", exitCode: null, failureReason: null }),
    };
    const controller = new ProcessExecutionController({
      environmentRegistry,
      sandboxBackend: availableBackend,
    });
    const error = await controller
      .start({
        ownership: {
          projectIdentifier: "probe-project",
          agentInstanceIdentifier: WORKER_ID,
          missionIdentifier: "mission-v4",
          taskIdentifier: "T-1",
          attemptNumber: 1,
          authorizationRevision: 1,
        } as never,
        request: {
          environmentIdentifier: "sandbox",
          executableIdentifier: "node",
          arguments: ["calc.mjs"],
          workingDirectory: ".",
        },
      })
      .catch((candidate: unknown) => candidate);
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).errorCode).toBe("execution-environment-not-found");
    /** 可恢复指引：已登记清单 + 提案入口（模型据此自我纠正，不再瞎猜）。 */
    expect((error as DomainError).message).toContain("已登记环境：env-node");
    expect((error as DomainError).message).toContain("proposeEnvironment");
  });
});
