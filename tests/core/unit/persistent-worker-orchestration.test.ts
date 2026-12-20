/**
 * #2A 阶段 A（2026-12-20，UTLA）：持久 Worker 运行器接管的编排测试。
 *
 * 覆盖：
 * 1. 编排器级：入列 → runner 拉取 → 激活 → DAG done + 序列 done，
 *    且实例身份跨任务复用（`worker:<mission>:persistent:1`）；
 * 2. 编排器级：permission-ask ⇒ DAG blocked **且**序列 blocked（不是 done），
 *    用户批准 unblock 后序列回 pending 并最终 done；
 * 3. 编排器级：激活抛异常 ⇒ 序列 failed、循环不中断（后续任务照常完成）；
 * 4. 运行器级：requeue ⇒ 序列节点回 pending、被重拉，不重复入列新节点；
 * 5. 运行器级：blocked ⇒ 序列节点落 blocked 并保留原因。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type {
  AgentStatus,
  AgentRuntime,
  FeedbackMessage,
  FeedbackTransportPort,
  TaskChainDocument,
  TaskDependencyNode,
  ToolPort,
  TransportHealth,
} from "../../../packages/core/src/core/types.js";
import { ModeMachine } from "../../../packages/core/src/core/mode-machine.js";
import {
  PermissionDecider,
  SessionAuthorizationManager,
} from "../../../packages/core/src/core/permission-policy.js";
import { TaskStore } from "../../../packages/core/src/infra/task-store.js";
import { PolicyWrapper } from "../../../packages/core/src/tools/policy-wrapper.js";
import { ToolRegistry } from "../../../packages/core/src/tools/registry.js";
import { BUILTIN_TOOL_DESCRIPTORS } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";
import { AssistScheduler } from "../../../packages/core/src/orchestration/assist-scheduler.js";
import { AgentTaskSequenceStore } from "../../../packages/core/src/orchestration/agent-task-sequence-store.js";
import { PersistentWorkerRunner } from "../../../packages/core/src/orchestration/persistent-worker-runner.js";
import type { WorkerActivationResult } from "../../../packages/core/src/orchestration/persistent-worker-runner.js";
import type { AgentTaskNode } from "../../../packages/core/src/core/types.js";

const NOW_UNIX_SECONDS = 1_800_000_000;

class FakeFeedbackTransport implements FeedbackTransportPort {
  private readonly handlers: Array<(message: FeedbackMessage) => void> = [];
  readonly deliveredMessages: FeedbackMessage[] = [];

  onMessage(handler: (message: FeedbackMessage) => void): void {
    this.handlers.push(handler);
  }

  async enqueue(message: FeedbackMessage): Promise<void> {
    this.deliveredMessages.push(message);
    for (const handler of this.handlers) {
      handler(message);
    }
  }

  async queryHealth(): Promise<TransportHealth> {
    return {
      isHealthy: true,
      processPid: 0,
      protocolVersion: 1,
      queuedMessageCount: 0,
    };
  }

  async shutdown(): Promise<void> {}

  setAgentStatus(_recipientId: string, _status: AgentStatus): void {}
}

let temporaryDirectory: string;
let taskStore: TaskStore;
let workspaceDirectory: string;
let temporaryDirectoryPath: string;
let registry: ToolRegistry;
let feedbackTransport: FakeFeedbackTransport;
let sequenceStore: AgentTaskSequenceStore;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "astarray-persistent-orch-"),
  );
  taskStore = new TaskStore({ baseDirectory: temporaryDirectory });
  workspaceDirectory = path.join(temporaryDirectory, "workspace");
  temporaryDirectoryPath = path.join(temporaryDirectory, "temp");
  await fs.mkdir(workspaceDirectory);
  await fs.mkdir(temporaryDirectoryPath);
  registry = new ToolRegistry();
  registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
  feedbackTransport = new FakeFeedbackTransport();
  sequenceStore = new AgentTaskSequenceStore({
    baseDirectory: temporaryDirectory,
  });
});

afterEach(async () => {
  await fs.rm(temporaryDirectory, { recursive: true, force: true }).catch(
    () => {},
  );
});

function makeTask(
  id: string,
  dependsOn: string[] = [],
  toolNames: string[] = ["readFile"],
): TaskDependencyNode {
  return {
    id,
    description: `任务 ${id}`,
    dependsOn,
    taskType: "data",
    toolNames,
    assignedAgentId: null,
    status: "pending",
    resultLocation: null,
  };
}

async function makeInitialChain(
  missionId: string,
  tasks: TaskDependencyNode[],
): Promise<TaskChainDocument> {
  const chain: TaskChainDocument = {
    schemaVersion: 1,
    missionId,
    revision: 1,
    updatedAtIso: "2026-08-12T10:00:00.000Z",
    tasks,
  };
  await taskStore.writeTaskChain(chain);
  return chain;
}

const successFinish = {
  type: "finish",
  reason: "success",
  detail: "完成",
} as const;
const toolCallsFinish = {
  type: "finish",
  reason: "tool-calls",
  detail: "请求工具",
} as const;

function buildPersistentScheduler(input: {
  missionId: string;
  tasks: TaskDependencyNode[];
  scriptsByAttempt: Array<Array<unknown>>;
  escalationMessages: string[];
  capturedInstanceIds?: string[];
  runtimeFactoryOverride?: (agentInstanceId: string) => AgentRuntime;
  sessionManager?: SessionAuthorizationManager;
}): AssistScheduler {
  const missionId = input.missionId;
  const modeMachine = new ModeMachine("assist");
  const sessionManager =
    input.sessionManager ?? new SessionAuthorizationManager();
  const permissionDecider = new PermissionDecider(modeMachine, sessionManager);
  const initialChain: TaskChainDocument = {
    schemaVersion: 1,
    missionId,
    revision: 1,
    updatedAtIso: "2026-08-12T10:00:00.000Z",
    tasks: input.tasks,
  };
  let attemptIndex = 0;
  return new AssistScheduler({
    missionId,
    initialChain,
    taskStore,
    concurrency: 4,
    failureThreshold: 3,
    maxLoopIterations: 5,
    feedbackTransport,
    workerFactories: {
      runtimeFactory: (agentInstanceId: string): AgentRuntime => {
        input.capturedInstanceIds?.push(agentInstanceId);
        if (input.runtimeFactoryOverride !== undefined) {
          return input.runtimeFactoryOverride(agentInstanceId);
        }
        const script =
          input.scriptsByAttempt[
            Math.min(attemptIndex, input.scriptsByAttempt.length - 1)
          ] ?? [];
        attemptIndex += 1;
        return new ScriptedRuntime(script as never);
      },
      toolPortFactory: (task: TaskDependencyNode): ToolPort =>
        new PolicyWrapper({
          permissionDecider,
          registry,
          workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
          temporaryDirectoryPath,
          workerAllowedToolNames: new Set(task.toolNames),
          nowUnixSeconds: () => NOW_UNIX_SECONDS,
          getCurrentMode: () => modeMachine.getCurrentMode(),
          protectedStoragePolicy: new ProtectedStoragePolicy({
            stateDirectoryPath: temporaryDirectory,
          }),
        }),
      buildPermissionExplanation: (toolName: string) =>
        `需要 ${toolName} 完成分配任务`,
    },
    feedbackTransportFactory: async () => feedbackTransport,
    onReportToMain: (message) => {
      if (message.payload.kind === "instruction") {
        input.escalationMessages.push(message.payload.instructionText);
      }
    },
    persistentWorkerRuntime: {
      workerInstanceId: `worker:${missionId}:persistent:1`,
      sequenceStore,
      sequenceId: "task-sequence",
    },
  });
}

async function waitForCondition(
  predicate: () => boolean | Promise<boolean>,
  timeoutMilliseconds: number,
  description: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMilliseconds;
  while (!(await predicate())) {
    if (Date.now() > deadline) {
      throw new Error(`等待超时: ${description}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

async function readSequenceNodeStatus(
  workerInstanceId: string,
  taskId: string,
): Promise<string | null> {
  const document = await sequenceStore.readSequence(
    workerInstanceId,
    "task-sequence",
  );
  return document?.nodes.find((node) => node.taskId === taskId)?.status ?? null;
}

describe("#2A 持久 Worker 编排", () => {
  it("入列 → runner 拉取 → 激活：DAG done + 序列 done，实例身份跨任务复用", async () => {
    const tasks = [makeTask("T-001"), makeTask("T-002")];
    const missionId = "mission-persistent-success";
    await makeInitialChain(missionId, tasks);
    const escalationMessages: string[] = [];
    const capturedInstanceIds: string[] = [];
    const scheduler = buildPersistentScheduler({
      missionId,
      tasks,
      scriptsByAttempt: [[successFinish], [successFinish]],
      escalationMessages,
      capturedInstanceIds,
    });
    void scheduler.start();
    await waitForCondition(
      async () => {
        const chain = await taskStore.readTaskChain(missionId);
        return chain?.tasks.every((task) => task.status === "done") === true;
      },
      8_000,
      "DAG 全部任务 done",
    );
    const workerInstanceId = `worker:${missionId}:persistent:1`;
    await waitForCondition(
      async () => {
        const first = await readSequenceNodeStatus(workerInstanceId, "T-001");
        const second = await readSequenceNodeStatus(workerInstanceId, "T-002");
        return first === "done" && second === "done";
      },
      8_000,
      "序列节点全部 done",
    );
    // 实例身份跨任务复用（UTLA 持久个体），不是每任务一次性实例。
    expect(capturedInstanceIds.length).toBeGreaterThan(0);
    expect(new Set(capturedInstanceIds).size).toBe(1);
    expect(capturedInstanceIds[0]).toBe(workerInstanceId);
    await scheduler.cancel();
  });

  it("permission-ask ⇒ DAG blocked 且序列 blocked；批准 unblock 后回 pending 最终 done", async () => {
    const tasks = [makeTask("T-001", [], ["writeFileTemporary"])];
    const missionId = "mission-persistent-ask";
    await makeInitialChain(missionId, tasks);
    const escalationMessages: string[] = [];
    const sessionManager = new SessionAuthorizationManager();
    const scheduler = buildPersistentScheduler({
      missionId,
      tasks,
      scriptsByAttempt: [
        [
          {
            type: "tool-call",
            toolName: "writeFileTemporary",
            argumentsJson: '{"fileName":"out.txt","content":"数据"}',
            callId: "call-write",
          },
          toolCallsFinish,
        ],
        [successFinish],
      ],
      escalationMessages,
      sessionManager,
    });
    void scheduler.start();
    await waitForCondition(
      () => escalationMessages.length > 0,
      8_000,
      "权限升级消息",
    );
    const chainBefore = await taskStore.readTaskChain(missionId);
    expect(chainBefore?.tasks[0]?.status).toBe("blocked");
    const workerInstanceId = `worker:${missionId}:persistent:1`;
    // 关键断言：permission-ask 后序列节点必须是 blocked，**不得**笼统标 done。
    await waitForCondition(
      async () =>
        (await readSequenceNodeStatus(workerInstanceId, "T-001")) === "blocked",
      8_000,
      "序列节点 blocked",
    );

    // 用户批准 ⇒ unblock：序列节点回 pending，被 runner 重拉，最终 done。
    const argumentsJson = JSON.stringify({
      fileName: "out.txt",
      content: "数据",
    });
    sessionManager.grant(
      "writeFileTemporary",
      argumentsJson,
      NOW_UNIX_SECONDS,
    );
    scheduler.handleInstruction(
      JSON.stringify({ action: "unblock", taskId: "T-001" }),
    );
    await waitForCondition(
      async () => {
        const chain = await taskStore.readTaskChain(missionId);
        return chain?.tasks[0]?.status === "done";
      },
      8_000,
      "DAG 任务 done",
    );
    await waitForCondition(
      async () =>
        (await readSequenceNodeStatus(workerInstanceId, "T-001")) === "done",
      8_000,
      "序列节点 done",
    );
    await scheduler.cancel();
  });

  it("激活抛异常 ⇒ 序列 failed、循环不中断（后续任务照常完成）", async () => {
    const tasks = [makeTask("T-001"), makeTask("T-002")];
    const missionId = "mission-persistent-throw";
    await makeInitialChain(missionId, tasks);
    const escalationMessages: string[] = [];
    let factoryCalls = 0;
    const scheduler = buildPersistentScheduler({
      missionId,
      tasks,
      scriptsByAttempt: [[successFinish], [successFinish]],
      escalationMessages,
      runtimeFactoryOverride: (): AgentRuntime => {
        factoryCalls += 1;
        if (factoryCalls === 1) {
          throw new Error("运行时构造爆炸");
        }
        return new ScriptedRuntime([successFinish] as never);
      },
    });
    void scheduler.start();
    const workerInstanceId = `worker:${missionId}:persistent:1`;
    await waitForCondition(
      async () => {
        const first = await readSequenceNodeStatus(workerInstanceId, "T-001");
        const second = await readSequenceNodeStatus(workerInstanceId, "T-002");
        return first === "failed" && second === "done";
      },
      8_000,
      "T-001 序列 failed 且 T-002 序列 done（循环未中断）",
    );
    expect(
      escalationMessages.some((message) =>
        message.includes("持久 Worker 激活失败"),
      ),
    ).toBe(true);
    await scheduler.cancel();
  });
});

describe("#2A 持久 Worker 运行器终态契约", () => {
  function makeNode(taskId: string): AgentTaskNode {
    return {
      taskId,
      title: `任务 ${taskId}`,
      dependsOn: [],
      sourceKind: "agent",
      publisherId: "test",
      priorityTier: 1,
      status: "pending",
      blockReason: null,
      externalReference: taskId,
      sequenceOrdinal: 1,
      createdAtIso: new Date().toISOString(),
    };
  }

  async function seedSequence(
    workerInstanceId: string,
    nodes: AgentTaskNode[],
  ): Promise<void> {
    await sequenceStore.writeSequenceDirect({
      schemaVersion: 1,
      sequenceId: "task-sequence",
      ownerAgentInstanceId: workerInstanceId,
      revision: 1,
      updatedAtIso: new Date().toISOString(),
      nodes,
      bundles: [],
      auditEntries: [],
    });
  }

  it("requeue ⇒ 序列节点回 pending 并被重拉，不重复入列新节点", async () => {
    const workerInstanceId = "worker:test:requeue:1";
    await seedSequence(workerInstanceId, [makeNode("T-100")]);
    const activationResults: WorkerActivationResult[] = [
      { status: "requeue" },
      { status: "done" },
    ];
    let activationCount = 0;
    const runner = new PersistentWorkerRunner({
      sequenceStore,
      ownerAgentInstanceId: workerInstanceId,
      sequenceId: "task-sequence",
      dwellMilliseconds: 20,
      activationRunner: async (): Promise<WorkerActivationResult> => {
        activationCount += 1;
        return activationResults[
          Math.min(activationCount - 1, activationResults.length - 1)
        ] ?? { status: "done" };
      },
    });
    runner.start();
    runner.notifyTaskEnqueued();
    await waitForCondition(
      async () =>
        (await readSequenceNodeStatus(workerInstanceId, "T-100")) === "done" &&
        activationCount >= 2,
      5_000,
      "重拉后 done",
    );
    const document = await sequenceStore.readSequence(
      workerInstanceId,
      "task-sequence",
    );
    expect(document?.nodes.length).toBe(1);
    await runner.stop();
  });

  it("blocked ⇒ 序列节点落 blocked 并保留原因", async () => {
    const workerInstanceId = "worker:test:blocked:1";
    await seedSequence(workerInstanceId, [makeNode("T-200")]);
    const runner = new PersistentWorkerRunner({
      sequenceStore,
      ownerAgentInstanceId: workerInstanceId,
      sequenceId: "task-sequence",
      dwellMilliseconds: 20,
      activationRunner: async (): Promise<WorkerActivationResult> => ({
        status: "blocked",
        reason: "等待用户裁决权限",
      }),
    });
    runner.start();
    runner.notifyTaskEnqueued();
    await waitForCondition(
      async () => {
        const document = await sequenceStore.readSequence(
          workerInstanceId,
          "task-sequence",
        );
        const node = document?.nodes.find((entry) => entry.taskId === "T-200");
        return node?.status === "blocked" && node.blockReason !== null;
      },
      5_000,
      "序列节点 blocked",
    );
    const document = await sequenceStore.readSequence(
      workerInstanceId,
      "task-sequence",
    );
    expect(
      document?.nodes.find((entry) => entry.taskId === "T-200")?.blockReason,
    ).toBe("等待用户裁决权限");
    await runner.stop();
  });
});
