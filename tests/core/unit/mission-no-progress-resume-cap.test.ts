import { describe, expect, it } from "vitest";

import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type { AgentRuntime, ToolDescriptor, ToolPort } from "../../../packages/core/src/core/types.js";
import {
  CHECKPOINT_RESUME_ATTEMPT_LIMIT,
  MissionOrchestrator,
} from "../../../packages/core/src/orchestration/mission-orchestrator.js";
import { runToolLoop } from "../../../packages/core/src/runtime/tool-loop.js";

const readFileDescriptor = {
  name: "readFile",
  summary: "读取文件",
  category: "readonly",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["coding"],
  isIdempotent: true,
  inputSchema: { type: "object", properties: { filePath: { type: "string" } } },
} as ToolDescriptor;

interface OrchestratorHarness {
  readonly orchestrator: MissionOrchestrator;
  readonly handle: (
    taskId: string,
    outcome: Record<string, unknown>,
  ) => Promise<{ status: string; reason?: string }>;
  readonly seedObservation: (taskId: string, detail: string) => void;
  readonly escalations: string[];
  readonly finished: string[];
  readonly historyNotes: string[];
}

function createOrchestratorHarness(
  taskIds: ReadonlyArray<string> = ["task-1"],
  isCheckpointResumeEnabled = true,
): OrchestratorHarness {
  const escalations: string[] = [];
  const finished: string[] = [];
  const historyNotes: string[] = [];
  const orchestrator = new MissionOrchestrator({
    initialChain: {
      schemaVersion: 1,
      missionId: "mission-cap-test",
      revision: 1,
      updatedAtIso: "2026-12-30T00:00:00.000Z",
      tasks: taskIds.map((id) => ({
        id,
        description: `复核 notes.md（${id}）`,
        dependsOn: [],
        taskType: "data",
        toolNames: [],
        assignedAgentId: null,
        status: "running",
        resultLocation: null,
      })),
    },
    missionId: "mission-cap-test",
    concurrency: 2,
    isCheckpointResumeEnabled,
    taskStore: {
      readTaskChain: async () => null,
      writeTaskChain: async () => {},
      updateTaskChain: async (
        _missionId: string,
        updater: (current: { revision: number } | null) => unknown,
      ) => updater(null),
    },
    feedbackTransportFactory: async () => ({
      onMessage: () => {},
      enqueue: async () => {},
      queryHealth: async () => ({ isHealthy: true, processPid: 0, protocolVersion: 1, queuedMessageCount: 0 }),
      shutdown: async () => {},
      setAgentStatus: () => {},
    }),
    workerFactories: {
      runtimeFactory: () => ({}),
      toolPortFactory: () => ({ executeTool: async () => ({ ok: true }) }),
      runHistoryStore: {
        appendEvent: async (input: { event: { payloadJson: string } }) => {
          const payload = JSON.parse(input.event.payloadJson) as { text?: string };
          if (typeof payload.text === "string") historyNotes.push(payload.text);
        },
      },
    },
    onUserEscalation: (message: string) => escalations.push(message),
    onMissionFinished: (status: string) => {
      finished.push(status);
    },
  } as never);

  return {
    orchestrator,
    handle: async (taskId, outcome) => {
      await (
        orchestrator as unknown as {
          dagScheduler: { scheduleRound: (opts: { allowStartNewTasks: boolean }) => Promise<unknown> };
        }
      ).dagScheduler.scheduleRound({ allowStartNewTasks: true });
      return (
        orchestrator as unknown as {
          handleWorkerOutcome: (
            id: string,
            out: Record<string, unknown>,
            owner: string,
          ) => Promise<{ status: string; reason?: string }>;
        }
      ).handleWorkerOutcome(taskId, outcome, "agent-owner");
    },
    seedObservation: (taskId, detail) => {
      (
        orchestrator as unknown as {
          earlyStopObservationsByTask: Map<string, unknown>;
        }
      ).earlyStopObservationsByTask.set(taskId, {
        producedTextLength: 32,
        iterationCount: 8,
        outcomeDetail: detail,
      });
    },
    escalations,
    finished,
    historyNotes,
  };
}

describe("任务 A：无进展续跑/重排统一有界上限", () => {
  it("① 同一任务连续早停无进展：1/2、2/2 后第 3 次落可解释诊断并终止 mission 为 blocked（幂等）", async () => {
    const h = createOrchestratorHarness(["task-1"]);
    const failureOutcome = {
      outcome: "failure",
      toolName: null,
      failureReason: "反复读取 notes.md 未产出新结果（达到最大迭代次数）",
      stateSummary: "执行中",
    };

    h.seedObservation("task-1", "循环未产生结果");
    const first = await h.handle("task-1", failureOutcome);
    expect(first.status).toBe("requeue");
    expect(h.escalations.at(-1)).toContain("1/2");

    h.seedObservation("task-1", "循环未产生结果");
    const second = await h.handle("task-1", failureOutcome);
    expect(second.status).toBe("requeue");
    expect(h.escalations.at(-1)).toContain("2/2");

    h.seedObservation("task-1", "循环未产生结果");
    const third = await h.handle("task-1", failureOutcome);
    expect(third.status).not.toBe("requeue");
    expect(h.finished).toEqual(["blocked"]);
    expect(
      (
        h.orchestrator as unknown as {
          dagScheduler: { getCurrentGraph: () => { getNode: (id: string) => { status: string } | undefined } };
        }
      ).dagScheduler.getCurrentGraph().getNode("task-1")?.status,
    ).toBe("failed");
    const combinedDiagnostic = [...h.escalations, ...h.historyNotes].join("\n");
    expect(combinedDiagnostic).toContain("[无进展续跑上限]");
    expect(combinedDiagnostic).toContain("notes.md");
    expect(combinedDiagnostic).toContain("尝试次数");
    expect(combinedDiagnostic).toContain("最后错误=");
    expect(CHECKPOINT_RESUME_ATTEMPT_LIMIT).toBe(2);

    h.seedObservation("task-1", "循环未产生结果");
    await h.handle("task-1", failureOutcome);
    expect(h.finished).toEqual(["blocked"]);
  });

  it("② 跨任务连续无进展累计与 cancelled 重排也受同一上限约束；出口扫描拒绝不进入早停续跑", async () => {
    const crossTask = createOrchestratorHarness(["task-1", "task-2"]);
    const fail = {
      outcome: "failure",
      toolName: null,
      failureReason: "读取结果不一致且未产出新结论",
      stateSummary: "执行中",
    };
    crossTask.seedObservation("task-1", "达到最大迭代次数 8");
    expect((await crossTask.handle("task-1", fail)).status).toBe("requeue");
    crossTask.seedObservation("task-2", "达到最大迭代次数 8");
    expect((await crossTask.handle("task-2", fail)).status).toBe("requeue");
    crossTask.seedObservation("task-2", "达到最大迭代次数 8");
    const thirdCross = await crossTask.handle("task-2", fail);
    expect(thirdCross.status).not.toBe("requeue");
    expect(crossTask.finished).toEqual(["blocked"]);
    expect(crossTask.escalations.at(-1)).toContain("mission 连续无进展重排累计 2 次");

    const cancelledHarness = createOrchestratorHarness(["task-1"]);
    const cancelled = { outcome: "cancelled" };
    expect((await cancelledHarness.handle("task-1", cancelled)).status).toBe("requeue");
    expect((await cancelledHarness.handle("task-1", cancelled)).status).toBe("requeue");
    expect((await cancelledHarness.handle("task-1", cancelled)).status).not.toBe("requeue");
    expect(cancelledHarness.finished).toEqual(["blocked"]);

    const egressHarness = createOrchestratorHarness(["task-1"]);
    egressHarness.seedObservation("task-1", "达到最大迭代次数 8");
    const egress = await egressHarness.handle("task-1", {
      outcome: "failure",
      toolName: null,
      failureCode: "sensitive-content-read-denied",
      failureReason: "拒绝发送模型请求（出口扫描，规则版本 3）：疑似凭据",
      stateSummary: "运行时异常终止",
    });
    expect(egress.status).not.toBe("requeue");
    expect(egressHarness.escalations.join("\n")).not.toContain("正在纠偏续跑");
  });

  it("③ runToolLoop 达最大迭代时早停观测携带归一后的「达到最大迭代次数」而非默认占位文案", async () => {
    let callSeq = 0;
    const runtime: AgentRuntime = {
      async *run(): AsyncIterable<AgentEvent> {
        callSeq += 1;
        yield { kind: "textDelta", deltaText: "再读取一次 " + String(callSeq) };
        yield {
          kind: "toolCallRequested",
          callId: "call-" + String(callSeq),
          toolName: "readFile",
          argumentsJson: JSON.stringify({ filePath: "notes.md" }),
        };
        yield {
          kind: "runFinished",
          agentId: "agent-x",
          reason: "tool-calls",
          detail: "工具调用",
        };
      },
    };
    const observations: Array<{ outcomeDetail: string }> = [];
    const toolPort: ToolPort = {
      async execute(_toolName, _argumentsJson, callId) {
        return {
          kind: "success" as const,
          callId,
          outputText: "different-content-" + String(Math.random()),
          isSideEffectFree: true,
        };
      },
    };
    const stream = await runToolLoop(
      {
        missionId: "m-loop",
        agentId: "agent-x",
        systemPrompt: "sys",
        userPrompt: "读",
        availableToolDescriptors: [readFileDescriptor],
        maxLoopIterations: 3,
      },
      {
        runtime,
        toolPort,
        maxLoopIterations: 3,
        cancellationSignal: new AbortController().signal,
        onEarlyStopDetected: (observation: { outcomeDetail: string }) =>
          observations.push(observation),
      } as never,
    );
    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);

    expect(observations.length).toBe(1);
    expect(observations[0]!.outcomeDetail).toContain("达到最大迭代次数 3");
    expect(observations[0]!.outcomeDetail).not.toContain("循环未产生结果");
    expect(events.some((event) => event.kind === "runFinished" && event.reason === "max-iterations")).toBe(true);
  });
});
