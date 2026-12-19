/**
 * PersistentWorkerRunner 测试（UTLA-M1，2026-12-19）。
 *
 * 覆盖：ready 集拉取顺序（优先级层 → 层内 FIFO）、CAS 领取置 running、
 * 入列信号唤醒 → 执行 → 落 done → 休眠、依赖链门禁、激活失败落 failed
 * 且循环继续、stale-revision 竞态重试、闭合工具已落终态时不覆盖权威状态。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

import { DomainError } from "../../../packages/core/src/core/errors.js";
import {
  AGENT_TASK_SEQUENCE_SCHEMA_VERSION,
  type AgentTaskNode,
} from "../../../packages/core/src/core/types.js";
import { AgentTaskSequenceStore } from "../../../packages/core/src/orchestration/agent-task-sequence-store.js";
import { PersistentWorkerRunner } from "../../../packages/core/src/orchestration/persistent-worker-runner.js";

const OWNER_ID = "agent-worker-1";
const SEQUENCE_ID = "seq-1";

let stateDirectory: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "astarray-persistent-worker-"),
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(stateDirectory, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 50,
  });
});

function makeNode(
  taskId: string,
  overrides: Partial<AgentTaskNode> = {},
): AgentTaskNode {
  return {
    taskId,
    title: taskId,
    dependsOn: [],
    sourceKind: "user",
    publisherId: "user",
    priorityTier: 0,
    status: "pending",
    blockReason: null,
    externalReference: null,
    sequenceOrdinal: 1,
    createdAtIso: "2026-12-19T00:00:00.000Z",
    ...overrides,
  };
}

async function writeSequence(
  store: AgentTaskSequenceStore,
  nodes: AgentTaskNode[],
): Promise<void> {
  await store.writeSequenceDirect({
    schemaVersion: AGENT_TASK_SEQUENCE_SCHEMA_VERSION,
    sequenceId: SEQUENCE_ID,
    ownerAgentInstanceId: OWNER_ID,
    revision: 1,
    updatedAtIso: "2026-12-19T00:00:00.000Z",
    nodes,
    bundles: [],
    auditEntries: [],
  });
}

interface Harness {
  runner: PersistentWorkerRunner;
  store: AgentTaskSequenceStore;
  executed: string[];
  errors: Array<{ taskId: string; message: string }>;
}

function makeHarness(
  activation: (task: AgentTaskNode) => Promise<void>,
): Harness {
  const store = new AgentTaskSequenceStore({ baseDirectory: stateDirectory });
  const harness: Harness = {
    store,
    executed: [],
    errors: [],
    runner: undefined as unknown as PersistentWorkerRunner,
  };
  harness.runner = new PersistentWorkerRunner({
    sequenceStore: store,
    ownerAgentInstanceId: OWNER_ID,
    sequenceId: SEQUENCE_ID,
    activationRunner: async (task) => {
      harness.executed.push(task.taskId);
      await activation(task);
    },
    dwellMilliseconds: 0,
    onActivationError: (task, error) => {
      harness.errors.push({ taskId: task.taskId, message: error.message });
    },
  });
  return harness;
}

async function waitFor(
  condition: () => boolean,
  description: string,
): Promise<void> {
  // Windows 下原子写重命名可能触发 EPERM 退避重试，必须按墙钟时间等待。
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    if (condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("等待超时: " + description);
}

async function readNode(
  store: AgentTaskSequenceStore,
  taskId: string,
): Promise<AgentTaskNode> {
  const document = await store.readSequence(OWNER_ID, SEQUENCE_ID);
  const node = document?.nodes.find((candidate) => candidate.taskId === taskId);
  if (node === undefined) {
    throw new Error("节点不存在: " + taskId);
  }
  return node;
}

describe("PersistentWorkerRunner", () => {
  it("拉取领取最高优先 ready 任务并置 running，完成后落 done", async () => {
    const harness = makeHarness(async () => {});
    await writeSequence(harness.store, [
      makeNode("task-low", { priorityTier: 2, sequenceOrdinal: 1 }),
      makeNode("task-high", { priorityTier: 1, sequenceOrdinal: 2 }),
    ]);
    harness.runner.start();
    await waitFor(() => harness.executed.length === 2, "两个任务都应被执行");
    expect(harness.executed).toEqual(["task-high", "task-low"]);
    expect((await readNode(harness.store, "task-high")).status).toBe("done");
    expect((await readNode(harness.store, "task-low")).status).toBe("done");
    await harness.runner.stop();
  });

  it("空序列休眠；入列信号唤醒 → 执行 → 落 done", async () => {
    const harness = makeHarness(async () => {});
    await writeSequence(harness.store, []);
    harness.runner.start();
    await waitFor(
      () => harness.runner.getLoopState() === "asleep",
      "空序列应进入休眠",
    );
    // 发布者追加任务（层一写入）后发入列信号。
    await harness.store.updateSequence(OWNER_ID, SEQUENCE_ID, 1, (current) => {
      if (current === null) {
        throw new Error("序列不应缺失");
      }
      return {
        ...current,
        revision: current.revision + 1,
        updatedAtIso: "2026-12-19T00:01:00.000Z",
        nodes: [...current.nodes, makeNode("task-wake")],
      };
    });
    harness.runner.notifyTaskEnqueued();
    await waitFor(() => harness.executed.length === 1, "唤醒后应执行新任务");
    expect(harness.executed).toEqual(["task-wake"]);
    expect((await readNode(harness.store, "task-wake")).status).toBe("done");
    await harness.runner.stop();
  });

  it("依赖链：前驱未 done 时后继不被拉取", async () => {
    const harness = makeHarness(async () => {});
    await writeSequence(harness.store, [
      makeNode("task-a", { sequenceOrdinal: 1 }),
      makeNode("task-b", { dependsOn: ["task-a"], sequenceOrdinal: 2 }),
    ]);
    harness.runner.start();
    await waitFor(() => harness.executed.length === 2, "两个任务都应被执行");
    expect(harness.executed).toEqual(["task-a", "task-b"]);
    await harness.runner.stop();
  });

  it("激活抛错 ⇒ 任务落 failed（含原因）、后继依赖不解锁、循环继续", async () => {
    const harness = makeHarness(async (task) => {
      if (task.taskId === "task-a") {
        throw new Error("激活失败-甲");
      }
    });
    await writeSequence(harness.store, [
      makeNode("task-a", { sequenceOrdinal: 1 }),
      makeNode("task-independent", { sequenceOrdinal: 2 }),
      makeNode("task-dependent", {
        dependsOn: ["task-a"],
        sequenceOrdinal: 3,
      }),
    ]);
    harness.runner.start();
    await waitFor(
      () => harness.executed.length === 2,
      "失败任务与独立任务都应被激活",
    );
    expect(harness.executed).toEqual(["task-a", "task-independent"]);
    const failedNode = await readNode(harness.store, "task-a");
    expect(failedNode.status).toBe("failed");
    expect(failedNode.blockReason).toBe("激活失败-甲");
    expect((await readNode(harness.store, "task-independent")).status).toBe(
      "done",
    );
    // 前驱 failed ≠ done ⇒ 后继永远不得被拉取。
    expect((await readNode(harness.store, "task-dependent")).status).toBe(
      "pending",
    );
    expect(harness.errors).toEqual([
      { taskId: "task-a", message: "激活失败-甲" },
    ]);
    await harness.runner.stop();
  });

  it("领取遭遇 stale-revision 竞态 ⇒ 重读重试后正常领取执行", async () => {
    const harness = makeHarness(async () => {});
    await writeSequence(harness.store, [makeNode("task-race")]);
    const originalUpdate = harness.store.updateSequence.bind(harness.store);
    let injected = false;
    vi.spyOn(harness.store, "updateSequence").mockImplementation(
      async (owner, sequenceId, expectedRevision, updater) => {
        if (!injected) {
          injected = true;
          throw new DomainError("stale-revision", "模拟并发写竞态");
        }
        return originalUpdate(owner, sequenceId, expectedRevision, updater);
      },
    );
    harness.runner.start();
    await waitFor(() => harness.executed.length === 1, "竞态重试后应执行");
    expect(harness.executed).toEqual(["task-race"]);
    expect((await readNode(harness.store, "task-race")).status).toBe("done");
    await harness.runner.stop();
  });

  it("闭合工具已先落终态 ⇒ 兜底不覆盖权威状态（ADR-0209）", async () => {
    const harness = makeHarness(async (task) => {
      // 模拟闭合工具：激活内部自行把任务标 failed（权威终态）。
      const store = new AgentTaskSequenceStore({
        baseDirectory: stateDirectory,
      });
      const document = await store.readSequence(OWNER_ID, SEQUENCE_ID);
      if (document === null) {
        throw new Error("序列不应缺失");
      }
      await store.updateSequence(
        OWNER_ID,
        SEQUENCE_ID,
        document.revision,
        (current) => {
          if (current === null) {
            throw new Error("序列不应缺失");
          }
          return {
            ...current,
            revision: current.revision + 1,
            updatedAtIso: "2026-12-19T00:02:00.000Z",
            nodes: current.nodes.map((node) =>
              node.taskId === task.taskId
                ? {
                    ...node,
                    status: "failed" as const,
                    blockReason: "闭合工具裁决失败",
                  }
                : node,
            ),
          };
        },
      );
    });
    await writeSequence(harness.store, [makeNode("task-closed")]);
    harness.runner.start();
    // 循环排空进入休眠 ⇒ executeTask（含兜底 markTerminal）已完整结束。
    await waitFor(
      () => harness.runner.getLoopState() === "asleep",
      "循环应排空并休眠",
    );
    expect(harness.executed).toEqual(["task-closed"]);
    const node = await readNode(harness.store, "task-closed");
    expect(node.status).toBe("failed");
    expect(node.blockReason).toBe("闭合工具裁决失败");
    await harness.runner.stop();
  });
});
