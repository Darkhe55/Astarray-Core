/**
 * 13.8 完成汇报双模式（2026-12-22）：同一主 Agent 回合派生的全部子任务
 * 到达终态时，B 模式（默认）唤醒主 Agent 汇总一次；A 模式只写报告索引。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type {
  AgentStatus,
  FeedbackTransportPort,
  ToolPort,
  TransportHealth,
} from "../../../packages/core/src/core/types.js";
import { ModeMachine } from "../../../packages/core/src/core/mode-machine.js";
import { SessionAuthorizationManager } from "../../../packages/core/src/core/permission-policy.js";
import { TaskStore } from "../../../packages/core/src/infra/task-store.js";
import { ToolRegistry } from "../../../packages/core/src/tools/registry.js";
import { BUILTIN_TOOL_DESCRIPTORS } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { MainController } from "../../../packages/core/src/orchestration/main-controller.js";
import {
  MissionManager,
  type MissionOrigin,
} from "../../../packages/core/src/orchestration/mission-manager.js";
import { MissionRelationIndexStore } from "../../../packages/core/src/orchestration/mission-relation-index.js";

let temporaryDirectory: string;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "astarray-completion-report-"),
  );
});

afterEach(async () => {
  await fs
    .rm(temporaryDirectory, { recursive: true, force: true })
    .catch(() => {});
});

interface CompletionSummaryEvent {
  parentMissionIdentifier: string;
  childMissionIdentifiers: ReadonlyArray<string>;
  childOutcomes: ReadonlyArray<{
    missionIdentifier: string;
    status: "done" | "cancelled" | "blocked";
  }>;
  projectIdentifier: string | null;
  conversationIdentifier: string | null;
  mainAgentInstanceIdentifier: string | null;
}

function buildController(extraOptions: Record<string, unknown> = {}) {
  const modeMachine = new ModeMachine("assist");
  const sessionManager = new SessionAuthorizationManager();
  const taskStore = new TaskStore({ baseDirectory: temporaryDirectory });
  const missionManager = new MissionManager(taskStore, temporaryDirectory);
  const registry = new ToolRegistry();
  registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
  const feedbackTransport: FeedbackTransportPort = {
    onMessage: () => {},
    enqueue: async () => {},
    queryHealth: async (): Promise<TransportHealth> => ({
      isHealthy: true,
      processPid: 0,
      protocolVersion: 1,
      queuedMessageCount: 0,
    }),
    shutdown: async () => {},
    setAgentStatus: (_recipientId: string, _status: AgentStatus) => {},
  };
  const controller = new MainController({
    modeMachine,
    sessionManager,
    taskStore,
    missionManager,
    registry,
    feedbackTransport,
    workspaceBoundary: new WorkspaceBoundary(temporaryDirectory),
    temporaryDirectoryPath: path.join(temporaryDirectory, "temp"),
    concurrency: 1,
    failureThreshold: 3,
    maxLoopIterations: 3,
    mainRuntimeFactory: () => ({ run: async function* () {} }) as never,
    workerRuntimeFactory: () => ({ run: async function* () {} }) as never,
    buildWorkerToolPort: (): ToolPort => ({
      execute: async () => ({
        kind: "success",
        callId: "c",
        outputText: "ok",
        isSideEffectFree: true,
      }),
    }),
    buildPermissionExplanation: () => "说明",
    streamOutput: () => {},
    ...extraOptions,
  });
  return { controller, missionManager };
}

function makeTaskNode(id: string) {
  return {
    id,
    description: "占位任务",
    dependsOn: [],
    taskType: "execution",
    toolNames: [],
    assignedAgentId: null,
    status: "pending" as const,
    resultLocation: null,
  };
}

async function seedMission(
  missionManager: MissionManager,
  missionId: string,
  origin: MissionOrigin,
) {
  await missionManager.createMission({
    missionId,
    mode: "assist",
    prompt: "占位提示词",
    taskNodes: [makeTaskNode(`${missionId}-task-1`)],
    origin,
  });
}

describe("13.8 完成汇报双模式：子任务组全终态唤醒", () => {
  it("全部子任务终态才唤醒一次；先到终态的子任务不触发", async () => {
    const events: CompletionSummaryEvent[] = [];
    const { controller, missionManager } = buildController({
      onMainAgentTurnChildrenAllTerminal: (event: CompletionSummaryEvent) => {
        events.push(event);
      },
    });
    await seedMission(missionManager, "parent-1", { kind: "user" });
    await seedMission(missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    await seedMission(missionManager, "child-2", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    controller.noteDelegatedChildMission("parent-1", "child-1");
    controller.noteDelegatedChildMission("parent-1", "child-2");

    await controller.cancelMission("child-1");
    expect(events).toHaveLength(0);

    await controller.cancelMission("child-2");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      parentMissionIdentifier: "parent-1",
      childMissionIdentifiers: ["child-1", "child-2"],
      childOutcomes: [
        { missionIdentifier: "child-1", status: "cancelled" },
        { missionIdentifier: "child-2", status: "cancelled" },
      ],
    });
  });

  it("同一父 mission 最多唤醒一次（dedup）", async () => {
    const events: CompletionSummaryEvent[] = [];
    const { controller, missionManager } = buildController({
      onMainAgentTurnChildrenAllTerminal: (event: CompletionSummaryEvent) => {
        events.push(event);
      },
    });
    await seedMission(missionManager, "parent-1", { kind: "user" });
    await seedMission(missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    controller.noteDelegatedChildMission("parent-1", "child-1");

    await controller.cancelMission("child-1");
    expect(events).toHaveLength(1);

    /** 终态可被真实完成覆盖（done 覆盖 blocked/cancelled）后再终态 ⇒ 不重复唤醒。 */
    await missionManager.updateMissionStatus("child-1", "running");
    await controller.cancelMission("child-1");
    expect(events).toHaveLength(1);
  });

  it("A 模式（index-only）：全终态也不唤醒", async () => {
    const events: CompletionSummaryEvent[] = [];
    const { controller, missionManager } = buildController({
      completionReportPolicy: "index-only",
      onMainAgentTurnChildrenAllTerminal: (event: CompletionSummaryEvent) => {
        events.push(event);
      },
    });
    await seedMission(missionManager, "parent-1", { kind: "user" });
    await seedMission(missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    controller.noteDelegatedChildMission("parent-1", "child-1");

    await controller.cancelMission("child-1");
    expect(events).toHaveLength(0);
  });

  it("父回合是委派链中间层（agent-delegation）：不唤醒", async () => {
    const events: CompletionSummaryEvent[] = [];
    const { controller, missionManager } = buildController({
      onMainAgentTurnChildrenAllTerminal: (event: CompletionSummaryEvent) => {
        events.push(event);
      },
    });
    await seedMission(missionManager, "parent-delegated", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    await seedMission(missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-secondary-1",
    });
    controller.noteDelegatedChildMission("parent-delegated", "child-1");

    await controller.cancelMission("child-1");
    expect(events).toHaveLength(0);
  });

  it("唤醒端口抛错：不掩盖子任务终态落盘", async () => {
    const { controller, missionManager } = buildController({
      onMainAgentTurnChildrenAllTerminal: () => {
        throw new Error("唤醒通道不可用");
      },
    });
    await seedMission(missionManager, "parent-1", { kind: "user" });
    await seedMission(missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    controller.noteDelegatedChildMission("parent-1", "child-1");

    await controller.cancelMission("child-1");
    const status = await missionManager.getMissionStatus("child-1");
    expect(status.summary?.status).toBe("cancelled");
  });

  it("未装配唤醒端口：全终态只落档不抛错（旧行为）", async () => {
    const { controller, missionManager } = buildController();
    await seedMission(missionManager, "parent-1", { kind: "user" });
    await seedMission(missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    controller.noteDelegatedChildMission("parent-1", "child-1");

    await expect(controller.cancelMission("child-1")).resolves.toBeUndefined();
    const status = await missionManager.getMissionStatus("child-1");
    expect(status.summary?.status).toBe("cancelled");
  });
});

describe("13.8 方案1+2：重启后委派关系恢复与启动补扫", () => {
  it("方案1：父子关系仅从关系索引落盘恢复（重启场景），终态照常唤醒", async () => {
    const events: CompletionSummaryEvent[] = [];
    const relationStore = new MissionRelationIndexStore({
      baseDirectory: temporaryDirectory,
    });
    /** 重启前：委派时登记的关系已落盘（此处直接落盘模拟，不走内存登记）。 */
    await relationStore.upsert({
      missionIdentifier: "child-1",
      parentMissionIdentifier: "parent-1",
    });
    const { controller, missionManager } = buildController({
      missionRelationIndexStore: relationStore,
      onMainAgentTurnChildrenAllTerminal: (event: CompletionSummaryEvent) => {
        events.push(event);
      },
    });
    await seedMission(missionManager, "parent-1", { kind: "user" });
    await seedMission(missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    await controller.hydratePersistedMissionRelations();

    await controller.cancelMission("child-1");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      parentMissionIdentifier: "parent-1",
      isPostRestartRecovery: false,
    });
    /** 唤醒成功后：汇总标记双写落盘（重启去重依据）。 */
    const parentRecord = await relationStore.read("parent-1");
    expect(parentRecord?.completionSummaryDeliveredAtIso).not.toBeNull();
  });

  it("方案2：启动补扫补唤醒重启窗口期漏报的父回合；已汇总的不重复", async () => {
    const events: CompletionSummaryEvent[] = [];
    const relationStore = new MissionRelationIndexStore({
      baseDirectory: temporaryDirectory,
    });
    await relationStore.upsert({
      missionIdentifier: "child-1",
      parentMissionIdentifier: "parent-gap",
    });
    await relationStore.upsert({
      missionIdentifier: "child-2",
      parentMissionIdentifier: "parent-done",
    });
    /** parent-done 重启前已汇总过 ⇒ 补扫不得重复。 */
    await relationStore.upsert({
      missionIdentifier: "parent-done",
      completionSummaryDeliveredAtIso: new Date().toISOString(),
    });
    const { controller, missionManager } = buildController({
      missionRelationIndexStore: relationStore,
      onMainAgentTurnChildrenAllTerminal: (event: CompletionSummaryEvent) => {
        events.push(event);
      },
    });
    await seedMission(missionManager, "parent-gap", { kind: "user" });
    await seedMission(missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    await seedMission(missionManager, "parent-done", { kind: "user" });
    await seedMission(missionManager, "child-2", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    /** 重启窗口期：两个父回合的子任务都已到终态。 */
    await missionManager.updateMissionStatus("child-1", "done");
    await missionManager.updateMissionStatus("child-2", "cancelled");
    await controller.hydratePersistedMissionRelations();

    const first = await controller.resumeCompletionSummaryGaps();
    expect(first.notifiedParentCount).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      parentMissionIdentifier: "parent-gap",
      isPostRestartRecovery: true,
    });

    /** 幂等：再扫不重复唤醒。 */
    const second = await controller.resumeCompletionSummaryGaps();
    expect(second.notifiedParentCount).toBe(0);
    expect(events).toHaveLength(1);
  });

  it("唤醒端口失败：不登记汇总标记，下一次（重启后）补扫重试", async () => {
    const relationStore = new MissionRelationIndexStore({
      baseDirectory: temporaryDirectory,
    });
    const failing = buildController({
      missionRelationIndexStore: relationStore,
      onMainAgentTurnChildrenAllTerminal: () => {
        throw new Error("唤醒通道不可用");
      },
    });
    await seedMission(failing.missionManager, "parent-1", { kind: "user" });
    await seedMission(failing.missionManager, "child-1", {
      kind: "agent-delegation",
      agentInstanceId: "agent-main-1",
    });
    failing.controller.noteDelegatedChildMission("parent-1", "child-1");
    await failing.controller.cancelMission("child-1");
    expect(
      (await relationStore.read("parent-1"))?.completionSummaryDeliveredAtIso ??
        null,
    ).toBeNull();

    /** 模拟重启：新进程从同一磁盘状态恢复，换可用端口 ⇒ 补扫重试成功。 */
    const events: CompletionSummaryEvent[] = [];
    const recovered = buildController({
      missionRelationIndexStore: relationStore,
      onMainAgentTurnChildrenAllTerminal: (event: CompletionSummaryEvent) => {
        events.push(event);
      },
    });
    await recovered.controller.hydratePersistedMissionRelations();
    const result = await recovered.controller.resumeCompletionSummaryGaps();
    expect(result.notifiedParentCount).toBe(1);
    expect(events[0]).toMatchObject({
      parentMissionIdentifier: "parent-1",
      isPostRestartRecovery: true,
    });
  });
});
