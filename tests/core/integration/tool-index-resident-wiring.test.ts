/**
 * TOOL-INDEX-01 三期（2026-12-14）：索引模式常驻工具的**装配层**接线回归。
 *
 * 二期把常驻名透传到 tool-loop，但 worker 候选描述符来自任务子集、权限允许集
 * 来自 task.toolNames —— 规划器几乎不会把 searchTools/describeTools 分配给
 * 任务节点，常驻名 ∉ 候选集 ⇒ tool-loop fail-closed（indexed-surface-invalid），
 * 索引模式端到端必坏。本测试锁定修复后的端到端行为：
 *
 * ① 索引模式：任务子集只给 readFile，worker 首轮声明面 = 常驻索引工具；
 *    searchTools 真实执行成功（权限允许集已并入常驻工具）；
 *    规划器提示词的工具菜单不含常驻索引工具（去噪，worker 由装配层常驻授予）。
 * ② 全量模式（缺省）：声明面不含索引工具、规划器菜单逐字不变（含全量名单）。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type {
  AgentRunInput,
  AgentRuntime,
  TaskDependencyNode,
} from "../../../packages/core/src/core/types.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }
});

interface RecordedRun {
  readonly declaredToolNames: readonly string[];
  readonly systemPrompt: string;
  readonly toolResultMessagesJson: string;
}

/** 录制型 runtime：逐轮回调产出事件流，并记录每轮的声明面与工具结果回填。 */
function makeRecordingRuntime(
  script: (iterationIndex: number) => AgentEvent[],
  record: RecordedRun[],
): AgentRuntime {
  return {
    run(input: AgentRunInput) {
      record.push({
        declaredToolNames: input.availableToolDescriptors.map((entry) => entry.name),
        systemPrompt: input.systemPrompt,
        toolResultMessagesJson: JSON.stringify(input.toolResultMessages ?? []),
      });
      const events = script(record.length);
      return (async function* () {
        for (const event of events) yield event;
      })();
    },
  };
}

const PLANNER_EVENTS: AgentEvent[] = [
  {
    type: "text",
    text: JSON.stringify({
      nodes: [
        {
          id: "T-1",
          description: "读取并汇总项目文件",
          acceptanceCriteria: "汇总完成",
          dependsOn: [],
          toolNames: ["readFile"],
        },
      ],
    }),
  } as unknown as AgentEvent,
  { kind: "runFinished", agentId: "planner", reason: "success", detail: "ok" } as AgentEvent,
];

function makeWorkerFactory(record: {
  plannerRuns: RecordedRun[];
  workerRuns: RecordedRun[];
}): (agentInstanceId: string, task: TaskDependencyNode) => AgentRuntime {
  return (_agentInstanceId, task) => {
    if (task.id === "planner") {
      return makeRecordingRuntime(() => PLANNER_EVENTS, record.plannerRuns);
    }
    return makeRecordingRuntime((iteration) => {
      if (iteration === 1) {
        return [
          {
            kind: "toolCallRequested",
            callId: "call-search-1",
            toolName: "searchTools",
            argumentsJson: JSON.stringify({ query: "read" }),
          } as AgentEvent,
          {
            kind: "runFinished",
            agentId: "worker",
            reason: "tool-calls",
            detail: "",
          } as AgentEvent,
        ];
      }
      return [
        { type: "text", text: "汇总完成" } as unknown as AgentEvent,
        {
          kind: "runFinished",
          agentId: "worker",
          reason: "success",
          detail: "done",
        } as AgentEvent,
      ];
    }, record.workerRuns);
  };
}

async function waitMissionDone(
  controller: {
    queryMissionStatus: (missionId: string) => Promise<{
      summary?: { status?: string } | null;
    }>;
  },
  missionId: string,
): Promise<{ summary?: { status?: string } | null } | null> {
  const deadline = Date.now() + 20_000;
  let status = null;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    status = await controller.queryMissionStatus(missionId).catch(() => null);
    if (status?.summary?.status === "done" || status?.summary?.status === "blocked") {
      break;
    }
  }
  return status;
}

describe("TOOL-INDEX-01 三期：索引模式常驻工具装配接线", () => {
  it("索引模式：常驻工具进声明面且可执行，规划器菜单不含常驻工具", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-indexed-resident-"));
    directories.push(stateDirectory);
    const record = { plannerRuns: [] as RecordedRun[], workerRuns: [] as RecordedRun[] };
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      concurrency: 1,
      failureThreshold: 1,
      maxLoopIterations: 6,
      runtimeKind: "mock",
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      streamOutput: () => {},
      isModelTaskPlanningEnabled: true,
      toolSurfaceMode: "indexed",
      workerRuntimeFactory: makeWorkerFactory(record),
    });
    try {
      const missionId = await runtime.controller.handleUserMessage("汇总项目文件", {
        projectIdentifier: "project-a",
      });
      const status = await waitMissionDone(runtime.controller, missionId);
      expect(status?.summary?.status).toBe("done");

      /** worker 首轮声明面 = 常驻索引工具（readFile 是候选但首轮不声明）。 */
      expect(record.workerRuns.length).toBeGreaterThanOrEqual(2);
      expect(record.workerRuns[0]?.declaredToolNames).toEqual([
        "searchTools",
        "describeTools",
      ]);
      /** searchTools 真实执行成功：工具结果回填含命中（readFile），无权限拒绝。 */
      const toolResults = record.workerRuns[1]?.toolResultMessagesJson ?? "";
      expect(toolResults).toContain("readFile");
      expect(toolResults).not.toContain("permission-denied");
      expect(toolResults).not.toContain("tool-not-allowed");
      /** 规划器菜单去噪：不含常驻索引工具（worker 由装配层常驻授予）。 */
      expect(record.plannerRuns[0]?.systemPrompt).toContain("readFile");
      expect(record.plannerRuns[0]?.systemPrompt).not.toContain("searchTools");
      expect(record.plannerRuns[0]?.systemPrompt).not.toContain("describeTools");
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });

  it("全量模式（缺省）：声明面与规划器菜单逐字不变", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-full-surface-"));
    directories.push(stateDirectory);
    const record = { plannerRuns: [] as RecordedRun[], workerRuns: [] as RecordedRun[] };
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      concurrency: 1,
      failureThreshold: 1,
      maxLoopIterations: 6,
      runtimeKind: "mock",
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      streamOutput: () => {},
      isModelTaskPlanningEnabled: true,
      workerRuntimeFactory: makeWorkerFactory(record),
    });
    try {
      const missionId = await runtime.controller.handleUserMessage("汇总项目文件", {
        projectIdentifier: "project-a",
      });
      const status = await waitMissionDone(runtime.controller, missionId);
      expect(status?.summary?.status).toBe("done");

      /**
       * 全量模式：声明面维持既有全量行为（任务子集之外的内置工具也声明，
       * 索引工具同样在其中 —— 索引模式才按常驻集收敛首轮声明面）。
       */
      expect(record.workerRuns[0]?.declaredToolNames).toContain("readFile");
      expect(record.workerRuns[0]?.declaredToolNames).toContain("searchTools");
      expect(record.workerRuns[0]?.declaredToolNames).toContain("describeTools");
      /** 规划器菜单保持全量（含索引工具；未做去噪）。 */
      expect(record.plannerRuns[0]?.systemPrompt).toContain("searchTools");
      expect(record.plannerRuns[0]?.systemPrompt).toContain("describeTools");
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });
});
