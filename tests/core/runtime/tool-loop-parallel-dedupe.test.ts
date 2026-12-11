/**
 * 工具调用拓展（2026-12-11）：
 * 1) 同一参数下重复调用同一工具 ⇒ 上下文中只保留最后一次成功输出；相同输出只保留一条；
 * 2) 一次响应中的多个工具调用并行执行（前置检查仍串行、结果按原序回填）。
 */
import { describe, expect, it } from "vitest";

import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type {
  AgentRunInput,
  AgentRuntime,
  ToolCallResult,
} from "../../../packages/core/src/core/types.js";
import { runToolLoop } from "../../../packages/core/src/runtime/tool-loop.js";

function buildInput(): AgentRunInput {
  return {
    missionId: "mission-tools",
    agentId: "worker:mission-tools:T-001",
    systemPrompt: "系统",
    userPrompt: "执行工具",
    availableToolDescriptors: [],
    maxLoopIterations: 4,
  };
}

function toolCallEvent(
  callId: string,
  toolName: string,
  argumentsJson: string,
  estimatedDurationMilliseconds?: number,
  dependsOn?: string[],
  inputFrom?: { callId: string; parameter: string; path?: string },
): AgentEvent {
  return {
    kind: "toolCallRequested",
    callId,
    toolName,
    argumentsJson,
    ...(estimatedDurationMilliseconds === undefined
      ? {}
      : { estimatedDurationMilliseconds }),
    ...(dependsOn === undefined ? {} : { dependsOn }),
    ...(inputFrom === undefined ? {} : { inputFrom }),
  };
}

/** 记录每次 run 的输入，便于断言回填到下一轮的上下文。 */
class RecordingRuntime implements AgentRuntime {
  readonly runInputs: AgentRunInput[] = [];
  private readonly responses: AgentEvent[][];
  private index = 0;

  constructor(responses: AgentEvent[][]) {
    this.responses = responses;
  }

  async *run(agentRunInput: AgentRunInput): AsyncIterable<AgentEvent> {
    this.runInputs.push(agentRunInput);
    const events = this.responses[this.index] ?? [
      { kind: "runFinished", agentId: agentRunInput.agentId, reason: "success", detail: "完成" },
    ];
    this.index += 1;
    for (const event of events) yield event;
  }
}

async function collect(iterable: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of iterable) events.push(event);
  return events;
}

function toolMessages(runInput: AgentRunInput): Array<Record<string, unknown>> {
  const messages = (runInput as unknown as { toolResultMessages?: unknown[] }).toolResultMessages;
  return (messages ?? []).filter(
    (message): message is Record<string, unknown> =>
      message !== null && typeof message === "object" && (message as { role?: unknown }).role === "tool",
  );
}

describe("工具结果剔除与并行（2026-12-11）", () => {
  it("同参数重复调用只保留最后一次成功输出；相同输出只留一条", async () => {
    const runtime = new RecordingRuntime([
      [
        toolCallEvent("call-1", "readProjectFile", '{"path":"a.md"}'),
        toolCallEvent("call-2", "readProjectFile", '{"path":"a.md"}'),
        { kind: "runFinished", agentId: "worker", reason: "tool-calls", detail: "继续" },
      ],
      [
        { kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" },
      ],
    ]);
    let executeCount = 0;
    const toolPort = {
      execute: async (_toolName: string, _argumentsJson: string, callId: string) => {
        executeCount += 1;
        return {
          kind: "success",
          callId,
          outputText: "内容 A",
          isSideEffectFree: true,
        } as ToolCallResult;
      },
    };
    const events = await collect(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort,
        maxLoopIterations: 4,
        cancellationSignal: new AbortController().signal,
      }),
    );
    expect(events.length).toBeGreaterThan(0);
    expect(executeCount).toBe(2);
    /** 第二轮 run 的上下文里，同一工具同参数的输出只保留 1 条。 */
    expect(runtime.runInputs.length).toBe(2);
    const messages = toolMessages(runtime.runInputs[1]!);
    const sameToolMessages = messages.filter((message) =>
      String(message["content"] ?? "").includes("内容 A"),
    );
    expect(sameToolMessages.length).toBe(1);
  });

  it("一次响应多个工具调用并行执行（总耗时明显小于串行和）", async () => {
    const runtime = new RecordingRuntime([
      [
        toolCallEvent("call-1", "toolA", "{}"),
        toolCallEvent("call-2", "toolB", "{}"),
        { kind: "runFinished", agentId: "worker", reason: "tool-calls", detail: "继续" },
      ],
      [
        { kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" },
      ],
    ]);
    const startedAt: number[] = [];
    const toolPort = {
      execute: async (_toolName: string, _argumentsJson: string, callId: string) => {
        startedAt.push(Date.now());
        await new Promise((resolve) => setTimeout(resolve, 80));
        return {
          kind: "success",
          callId,
          outputText: "ok",
          isSideEffectFree: true,
        } as ToolCallResult;
      },
    };
    const begin = Date.now();
    await collect(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort,
        maxLoopIterations: 4,
        cancellationSignal: new AbortController().signal,
      }),
    );
    const total = Date.now() - begin;
    expect(startedAt.length).toBe(2);
    expect(Math.abs(startedAt[0]! - startedAt[1]!)).toBeLessThan(40);
    expect(total).toBeLessThan(150);
  });

  it("按工具估算时长分组预算：超预算的后续调用不启动，已有结果回填后继续下一轮", async () => {
    const runtime = new RecordingRuntime([
      [
        toolCallEvent("call-1", "toolA", "{}", 40),
        toolCallEvent("call-2", "toolB", "{}", 40),
        { kind: "runFinished", agentId: "worker", reason: "tool-calls", detail: "继续" },
      ],
      [
        { kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" },
      ],
    ]);
    const executed: string[] = [];
    const toolPort = {
      execute: async (toolName: string, _argumentsJson: string, callId: string) => {
        executed.push(toolName);
        return {
          kind: "success",
          callId,
          outputText: "ok:" + toolName,
          isSideEffectFree: true,
        } as ToolCallResult;
      },
    };
    await collect(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort,
        maxLoopIterations: 4,
        cancellationSignal: new AbortController().signal,
        toolGroupEstimatedDurationBudgetMilliseconds: 60,
      }),
    );
    expect(executed).toEqual(["toolA"]);
    expect(runtime.runInputs.length).toBe(2);
  });

  it("工具组合：依赖调用在依赖成功后才执行", async () => {
    const runtime = new RecordingRuntime([
      [
        toolCallEvent("call-a", "readFile", "{}"),
        toolCallEvent("call-b", "writeFile", "{}", undefined, ["call-a"]),
        { kind: "runFinished", agentId: "worker", reason: "tool-calls", detail: "继续" },
      ],
      [{ kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" }],
    ]);
    const order: string[] = [];
    const toolPort = {
      execute: async (toolName: string, _argumentsJson: string, callId: string) => {
        order.push(toolName);
        return {
          kind: "success",
          callId,
          outputText: "ok:" + toolName,
          isSideEffectFree: true,
        } as ToolCallResult;
      },
    };
    await collect(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort,
        maxLoopIterations: 4,
        cancellationSignal: new AbortController().signal,
      }),
    );
    expect(order).toEqual(["readFile", "writeFile"]);
  });

  it("工具组合：依赖失败时下游调用不执行（fail-closed）", async () => {
    const runtime = new RecordingRuntime([
      [
        toolCallEvent("call-a", "readFile", "{}"),
        toolCallEvent("call-b", "writeFile", "{}", undefined, ["call-a"]),
        { kind: "runFinished", agentId: "worker", reason: "tool-calls", detail: "继续" },
      ],
      [{ kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" }],
    ]);
    const executed: string[] = [];
    const toolPort = {
      execute: async (toolName: string, _argumentsJson: string, callId: string) => {
        executed.push(toolName);
        return toolName === "readFile"
          ? ({
              kind: "error",
              callId,
              errorCode: "read-failed",
              errorMessage: "读取失败",
              isIdempotencyConfirmed: true,
            } as ToolCallResult)
          : ({
              kind: "success",
              callId,
              outputText: "ok",
              isSideEffectFree: true,
            } as ToolCallResult);
      },
    };
    await collect(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort,
        maxLoopIterations: 4,
        cancellationSignal: new AbortController().signal,
      }),
    );
    expect(executed).toEqual(["readFile"]);
    expect(runtime.runInputs.length).toBe(2);
  });

  it("输入自动导入：上游成功输出按路径注入下游参数", async () => {
    const runtime = new RecordingRuntime([
      [
        toolCallEvent("call-up", "readJson", "{}"),
        toolCallEvent("call-down", "writeFile", '{"path":"a.md"}', undefined, undefined, {
          callId: "call-up",
          parameter: "content",
          path: "value",
        }),
        { kind: "runFinished", agentId: "worker", reason: "tool-calls", detail: "继续" },
      ],
      [{ kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" }],
    ]);
    const receivedArguments: Array<{ toolName: string; argumentsJson: string }> = [];
    const toolPort = {
      execute: async (toolName: string, argumentsJson: string, callId: string) => {
        receivedArguments.push({ toolName, argumentsJson });
        return {
          kind: "success",
          callId,
          outputText: toolName === "readJson" ? '{"value":"hello"}' : "ok",
          isSideEffectFree: true,
        } as ToolCallResult;
      },
    };
    await collect(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort,
        maxLoopIterations: 4,
        cancellationSignal: new AbortController().signal,
      }),
    );
    const downstream = receivedArguments.find((entry) => entry.toolName === "writeFile");
    expect(downstream).toBeDefined();
    expect(JSON.parse(downstream!.argumentsJson)).toEqual({ path: "a.md", content: "hello" });
  });

  it("输入自动导入：上游失败时下游不执行（fail-closed）", async () => {
    const runtime = new RecordingRuntime([
      [
        toolCallEvent("call-up", "readJson", "{}"),
        toolCallEvent("call-down", "writeFile", '{"path":"a.md"}', undefined, undefined, {
          callId: "call-up",
          parameter: "content",
        }),
        { kind: "runFinished", agentId: "worker", reason: "tool-calls", detail: "继续" },
      ],
      [{ kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" }],
    ]);
    const executed: string[] = [];
    const toolPort = {
      execute: async (toolName: string, _argumentsJson: string, callId: string) => {
        executed.push(toolName);
        return toolName === "readJson"
          ? ({ kind: "error", callId, errorCode: "read-failed", errorMessage: "失败", isIdempotencyConfirmed: true } as ToolCallResult)
          : ({ kind: "success", callId, outputText: "ok", isSideEffectFree: true } as ToolCallResult);
      },
    };
    await collect(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort,
        maxLoopIterations: 4,
        cancellationSignal: new AbortController().signal,
      }),
    );
    expect(executed).toEqual(["readJson"]);
  });

  it("运行时兜底解析保留字段：参数中的 inputFrom 被剥离并生效", async () => {
    const runtime = new RecordingRuntime([
      [
        toolCallEvent("call-up", "readJson", "{}"),
        toolCallEvent(
          "call-down",
          "writeFile",
          '{"path":"a.md","inputFrom":{"callId":"call-up","parameter":"content","path":"value"}}',
        ),
        { kind: "runFinished", agentId: "worker", reason: "tool-calls", detail: "继续" },
      ],
      [{ kind: "runFinished", agentId: "worker", reason: "success", detail: "完成" }],
    ]);
    const received: Array<{ toolName: string; argumentsJson: string }> = [];
    const toolPort = {
      execute: async (toolName: string, argumentsJson: string, callId: string) => {
        received.push({ toolName, argumentsJson });
        return {
          kind: "success",
          callId,
          outputText: toolName === "readJson" ? '{"value":"hello"}' : "ok",
          isSideEffectFree: true,
        } as ToolCallResult;
      },
    };
    await collect(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort,
        maxLoopIterations: 4,
        cancellationSignal: new AbortController().signal,
      }),
    );
    const downstream = received.find((entry) => entry.toolName === "writeFile");
    expect(downstream).toBeDefined();
    const parsed = JSON.parse(downstream!.argumentsJson) as Record<string, unknown>;
    expect(parsed["inputFrom"]).toBeUndefined();
    expect(parsed).toEqual({ path: "a.md", content: "hello" });
  });
});
