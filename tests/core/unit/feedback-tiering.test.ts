/**
 * 反馈分档（UTLA §5）测试：分类器 + MainController 唤醒端口接线。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AgentStatus,
  FeedbackMessagePayload,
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
import {
  classifyFeedbackTier,
  classifyTerminalReportTier,
  shouldWakePublisherForFeedback,
  type EscalationFeedbackEvent,
} from "../../../packages/core/src/orchestration/feedback-tiering.js";
import { MainController } from "../../../packages/core/src/orchestration/main-controller.js";
import { MissionManager } from "../../../packages/core/src/orchestration/mission-manager.js";

let temporaryDirectory: string;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "astarray-tiering-"),
  );
});

afterEach(async () => {
  await fs
    .rm(temporaryDirectory, { recursive: true, force: true })
    .catch(() => {});
});

describe("反馈分档分类器", () => {
  it("success 是唯一常规档，其余全部升级", () => {
    expect(classifyFeedbackTier("success")).toBe("routine");
    const escalationKinds: Array<FeedbackMessagePayload["kind"]> = [
      "failure",
      "permission-ask",
      "backup-deletion-warning",
      "ambiguous",
      "instruction",
      "collaboration-request",
      "existing-resource-inquiry",
      "assist-installation-request",
    ];
    for (const kind of escalationKinds) {
      expect(classifyFeedbackTier(kind)).toBe("escalation");
      expect(shouldWakePublisherForFeedback(kind)).toBe(true);
    }
    expect(shouldWakePublisherForFeedback("success")).toBe(false);
  });

  it("终态报告：completed 常规，blocked/terminated 升级", () => {
    expect(classifyTerminalReportTier("completed")).toBe("routine");
    expect(classifyTerminalReportTier("blocked")).toBe("escalation");
    expect(classifyTerminalReportTier("terminated")).toBe("escalation");
  });
});

describe("MainController 升级反馈唤醒端口", () => {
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
    return new MainController({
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
  }

  function makeReport(reportKind: "completed" | "terminated" | "blocked") {
    return {
      reportId: "report-1",
      missionId: "mission-1",
      taskBundleId: "bundle-1",
      reportingAgentInstanceId: "agent-tertiary-1",
      reportKind,
      summary: "终态摘要",
      executedChecks: [],
      createdAtIso: new Date().toISOString(),
      contentHash: "",
    };
  }

  it("升级终态（blocked/terminated）：落档后唤醒端口收到事件", async () => {
    const events: EscalationFeedbackEvent[] = [];
    const ingestor = { ingestReport: vi.fn(async () => {}) };
    const controller = buildController({
      reportArchiveIngestor: ingestor,
      onEscalationFeedback: (event: EscalationFeedbackEvent) => {
        events.push(event);
      },
    });
    await controller.ingestTertiaryTerminalReport(makeReport("blocked"));
    await controller.ingestTertiaryTerminalReport(makeReport("terminated"));
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      missionIdentifier: "mission-1",
      reportKind: "blocked",
      sourceAgentInstanceId: "agent-tertiary-1",
    });
    expect(events[1]?.reportKind).toBe("terminated");
  });

  it("常规终态（completed）：只落档，不唤醒", async () => {
    const events: EscalationFeedbackEvent[] = [];
    const ingestor = { ingestReport: vi.fn(async () => {}) };
    const controller = buildController({
      reportArchiveIngestor: ingestor,
      onEscalationFeedback: (event: EscalationFeedbackEvent) => {
        events.push(event);
      },
    });
    await controller.ingestTertiaryTerminalReport(makeReport("completed"));
    expect(ingestor.ingestReport).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(0);
  });

  it("未装配唤醒端口：升级终态只落档不抛错（旧行为）", async () => {
    const ingestor = { ingestReport: vi.fn(async () => {}) };
    const controller = buildController({
      reportArchiveIngestor: ingestor,
    });
    await controller.ingestTertiaryTerminalReport(makeReport("blocked"));
    expect(ingestor.ingestReport).toHaveBeenCalledTimes(1);
  });

  it("唤醒端口抛错：不掩盖落档事实", async () => {
    const ingestor = { ingestReport: vi.fn(async () => {}) };
    const controller = buildController({
      reportArchiveIngestor: ingestor,
      onEscalationFeedback: () => {
        throw new Error("循环不可用");
      },
    });
    await controller.ingestTertiaryTerminalReport(makeReport("blocked"));
    expect(ingestor.ingestReport).toHaveBeenCalledTimes(1);
  });
});
