/**
 * ALIGN-02-06（2026-11-05）：运行中插入。
 *
 * 目标：安全点插入成功后，任务同时出现在 mission 任务链与**权威序列**；
 * 无法插入时推迟并登记到序列（不丢任务）。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import { AgentTaskSequenceStore } from "../../../packages/core/src/orchestration/agent-task-sequence-store.js";
import { DeferredInsertionQueueStore } from "../../../packages/core/src/orchestration/deferred-insertion-queue.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }
});

describe("ALIGN-02 运行中插入", () => {
  it("安全点插入：mission 链与权威序列都出现该任务", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-align02-insert-"));
    directories.push(stateDirectory);
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      /** 0 并发：任务保持 pending，mission 仍 running ⇒ 安全点（无 running 任务）。 */
      concurrency: 0,
      failureThreshold: 1,
      maxLoopIterations: 8,
      runtimeKind: "mock",
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      streamOutput: () => {},
    });
    try {
      const missionId = await runtime.controller.handleUserMessage("插入测试", {
        projectIdentifier: "project-a",
      });
      const deadline = Date.now() + 10_000;
      let status = await runtime.controller.queryMissionStatus(missionId);
      while (
        (status?.summary?.status !== "running" || !status?.taskChain) &&
        Date.now() < deadline
      ) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        status = await runtime.controller.queryMissionStatus(missionId);
      }
      expect(status?.summary?.status).toBe("running");
      const sequenceId = String(status?.summary?.taskSequenceIdentifier);
      const ownerAgentInstanceId = sequenceId.slice("sequence-".length);
      const store = new AgentTaskSequenceStore({ baseDirectory: stateDirectory });
      /** 终态回执与插入可能并发：先等 revision 稳定再读（有界）。 */
      let before = await store.readSequence(ownerAgentInstanceId, sequenceId);
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const next = await store.readSequence(ownerAgentInstanceId, sequenceId);
        if (next?.revision === before?.revision) break;
        before = next;
      }
      expect(before).not.toBeNull();

      const outcome = await runtime.controller.requestRuntimeTaskInsertion({
        missionIdentifier: missionId,
        requestIdentifier: "insert-request-1",
        expectedGroupRevision: before?.revision ?? 0,
        anchorTaskIdentifier: null,
        title: "插入的任务",
        description: "运行中插入",
        acceptanceCriteria: "完成",
        dependsOn: [],
      });
      expect(outcome.outcome, outcome.reason).toBe("inserted");
      const insertedTaskIdentifier = outcome.taskIdentifier;
      expect(typeof insertedTaskIdentifier).toBe("string");

      const after = await store.readSequence(ownerAgentInstanceId, sequenceId);
      expect(
        after?.nodes.some((node) => node.taskId === insertedTaskIdentifier),
      ).toBe(true);
      const duplicate = await runtime.controller.requestRuntimeTaskInsertion({
        missionIdentifier: missionId,
        requestIdentifier: "insert-request-1",
        expectedGroupRevision: after?.revision ?? 0,
        anchorTaskIdentifier: null,
        title: "插入的任务",
        description: "运行中插入",
        acceptanceCriteria: "完成",
        dependsOn: [],
      });
      expect(duplicate.outcome).toBe("duplicate");
      const afterDuplicate = await store.readSequence(ownerAgentInstanceId, sequenceId);
      expect(
        afterDuplicate?.nodes.filter((node) =>
          String(node.taskId).startsWith("task-runtime-insert-"),
        ).length,
      ).toBe(1);

      const missionStatus = await runtime.controller.queryMissionStatus(missionId);
      expect(
        missionStatus?.taskChain?.tasks.some(
          (task) => task.id === insertedTaskIdentifier,
        ),
      ).toBe(true);
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });
});

  it("组已关闭时推迟：登记到序列并进入推迟队列", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-align02-defer-"));
    directories.push(stateDirectory);
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      concurrency: 1,
      failureThreshold: 1,
      maxLoopIterations: 8,
      runtimeKind: "mock",
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      streamOutput: () => {},
    });
    try {
      const missionId = await runtime.controller.handleUserMessage("推迟插入", {
        projectIdentifier: "project-a",
      });
      const deadline = Date.now() + 20_000;
      let status = await runtime.controller.queryMissionStatus(missionId);
      while (status?.summary?.status !== "done" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        status = await runtime.controller.queryMissionStatus(missionId);
      }
      expect(status?.summary?.status).toBe("done");

      const sequenceId = String(status?.summary?.taskSequenceIdentifier);
      const ownerAgentInstanceId = sequenceId.slice("sequence-".length);
      const store = new AgentTaskSequenceStore({ baseDirectory: stateDirectory });
      /** 终态回执与插入可能并发：先等 revision 稳定再读（有界）。 */
      let before = await store.readSequence(ownerAgentInstanceId, sequenceId);
      for (let attempt = 0; attempt < 40; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        const next = await store.readSequence(ownerAgentInstanceId, sequenceId);
        if (next?.revision === before?.revision) break;
        before = next;
      }
      expect(before).not.toBeNull();

      /**
       * 2026-12-01（run 97，Node 20）：**revision 冲突重试**（测试侧修正，断言不变）。
       *
       * 终态回执的写入与插入请求并发：读到 revision N 之后仍可能被推进到 N+1。
       * 产品语义要求"不得盲目重试覆盖"，正确做法是**重新读取 revision 再提交**；
       * 这里按该语义做有界重试，而不是把冲突当成断言失败。
       */
      let outcome: Awaited<ReturnType<typeof runtime.controller.requestRuntimeTaskInsertion>> | null =
        null;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const current = await store.readSequence(ownerAgentInstanceId, sequenceId);
        try {
          outcome = await runtime.controller.requestRuntimeTaskInsertion({
            missionIdentifier: missionId,
            requestIdentifier: "deferred-request-1",
            expectedGroupRevision: current?.revision ?? 0,
            anchorTaskIdentifier: null,
            title: "推迟的任务",
            description: "组已关闭",
            acceptanceCriteria: "完成",
            dependsOn: [],
          });
          break;
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes("组 revision 已变化")) {
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      }
      expect(outcome, "插入请求未在重试窗口内完成").not.toBeNull();
      if (outcome === null) throw new Error("unreachable");
      expect(outcome.outcome, outcome.reason).toBe("deferred-to-sequence");
      const deferredTaskIdentifier = outcome.taskIdentifier;
      expect(typeof deferredTaskIdentifier).toBe("string");

      const after = await store.readSequence(ownerAgentInstanceId, sequenceId);
      expect(
        after?.nodes.some((node) => node.taskId === deferredTaskIdentifier),
      ).toBe(true);
      const queue = new DeferredInsertionQueueStore({ baseDirectory: stateDirectory });
      const pending = await queue.listPending(missionId);
      expect(
        pending.some((entry) => entry.taskIdentifier === deferredTaskIdentifier),
      ).toBe(true);

      /** ALIGN-02-06：组边界消费（消费 ≠ 派发），重复消费幂等。 */
      await runtime.controller.consumeDeferredInsertionsForMission(missionId);
      const afterConsume = await queue.listPending(missionId);
      expect(afterConsume).toHaveLength(0);
      const state = await queue.read();
      expect(
        state.consumed.some(
          (entry) => entry.taskIdentifier === deferredTaskIdentifier,
        ),
      ).toBe(true);
      await runtime.controller.consumeDeferredInsertionsForMission(missionId);
      expect(await queue.listPending(missionId)).toHaveLength(0);
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });
