/**
 * G4（2026-12-19，UTLA §6.1）：用户插话注入——回合进行中补在上下文末尾续跑。
 *
 * 覆盖：工具执行期间插话在下一个模型调用前注入（user 角色、上下文末尾）、
 * 回执上报、空白话语不注入、回合结束后队列留存（宿主另起回合时首迭代排空）、
 * 缺省不装配端口时行为逐字不变。
 */
import { describe, expect, it } from "vitest";

import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type {
  AgentRunInput,
  AgentRuntime,
  ToolCallResult,
  ToolPort,
} from "../../../packages/core/src/core/types.js";
import { InterjectionQueue } from "../../../packages/core/src/runtime/interjection-queue.js";
import {
  runToolLoop,
  type AppliedInterjection,
} from "../../../packages/core/src/runtime/tool-loop.js";

const AGENT_ID = "agent-1";

function createScriptedRuntime(options: {
  readonly onBeforeToolCallTurn?: () => void;
  readonly capturedInputs: AgentRunInput[];
}): AgentRuntime {
  let iteration = 0;
  return {
    async *run(input: AgentRunInput): AsyncIterable<AgentEvent> {
      options.capturedInputs.push(input);
      iteration += 1;
      if (iteration === 1) {
        yield {
          kind: "toolCallRequested",
          callId: "call-1",
          toolName: "write-file",
          argumentsJson: "{}",
        };
        yield {
          kind: "runFinished",
          agentId: AGENT_ID,
          reason: "tool-calls",
          detail: "需要工具",
        };
        return;
      }
      yield {
        kind: "runFinished",
        agentId: AGENT_ID,
        reason: "success",
        detail: "完成",
      };
    },
  };
}

function createToolPort(onExecute?: () => void): ToolPort {
  return {
    async execute(): Promise<ToolCallResult> {
      onExecute?.();
      return {
        kind: "success",
        callId: "call-1",
        outputText: "done",
        isSideEffectFree: true,
      };
    },
  };
}

const BASE_INPUT: AgentRunInput = {
  missionId: "mission-1",
  agentId: AGENT_ID,
  systemPrompt: "system",
  userPrompt: "user",
  availableToolDescriptors: [],
  maxLoopIterations: 4,
};

async function drain(stream: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of stream) {
    events.push(event);
  }
  return events;
}

describe("G4 用户插话注入", () => {
  it("回合进行中插话在下一个模型调用前补到上下文末尾（user 角色），回合继续", async () => {
    const queue = new InterjectionQueue();
    const capturedInputs: AgentRunInput[] = [];
    const applied: AppliedInterjection[] = [];
    const runtime = createScriptedRuntime({ capturedInputs });
    const stream = await runToolLoop(BASE_INPUT, {
      runtime,
      toolPort: createToolPort(() => {
        // 工具执行期间用户插话（长工具场景）。
        queue.enqueue("等一下，先别写这个文件");
      }),
      maxLoopIterations: 4,
      cancellationSignal: new AbortController().signal,
      interjectionPort: queue,
      onInterjectionApplied: (interjection) => applied.push(interjection),
    });
    const events = await drain(stream);

    expect(capturedInputs).toHaveLength(2);
    // 第一轮模型调用时插话尚未到达 ⇒ 上下文不含插话（缺省行为不变）。
    expect(
      JSON.stringify(capturedInputs[0]?.toolResultMessages ?? []),
    ).not.toContain("先别写这个文件");
    // 第二轮模型调用的上下文末尾追加 user 角色插话。
    const secondTurnMessages = capturedInputs[1]?.toolResultMessages ?? [];
    const lastMessage = secondTurnMessages[secondTurnMessages.length - 1] as {
      role: string;
      content: string;
    };
    expect(lastMessage.role).toBe("user");
    expect(lastMessage.content).toBe("等一下，先别写这个文件");
    expect(applied).toEqual([
      { text: "等一下，先别写这个文件", appliedAtIteration: 2 },
    ]);
    // 回合不被抢占：同一回合跑完并 success。
    expect(
      events.some(
        (event) => event.kind === "runFinished" && event.reason === "success",
      ),
    ).toBe(true);
    expect(queue.pendingCount).toBe(0);
  });

  it("空白话语不注入（队列拒收 + 循环侧再过滤）", async () => {
    const queue = new InterjectionQueue();
    queue.enqueue("   ");
    expect(queue.pendingCount).toBe(0);
    queue.enqueue("有效插话");
    const capturedInputs: AgentRunInput[] = [];
    const runtime = createScriptedRuntime({ capturedInputs });
    const stream = await runToolLoop(BASE_INPUT, {
      runtime,
      toolPort: createToolPort(),
      maxLoopIterations: 4,
      cancellationSignal: new AbortController().signal,
      interjectionPort: {
        drainPendingInterjections: () => ["", "  ", ...queue.drainPendingInterjections()],
      },
    });
    await drain(stream);
    const messages = capturedInputs[0]?.toolResultMessages ?? [];
    const userMessages = (messages as Array<{ role: string; content?: string }>).filter(
      (message) => message.role === "user",
    );
    expect(userMessages).toEqual([
      { role: "user", content: "有效插话" },
    ]);
  });

  it("回合结束后插话留存队列；宿主另起回合时首迭代即排空", async () => {
    const queue = new InterjectionQueue();
    const firstInputs: AgentRunInput[] = [];
    const firstStream = await runToolLoop(BASE_INPUT, {
      runtime: createScriptedRuntime({ capturedInputs: firstInputs }),
      toolPort: createToolPort(),
      maxLoopIterations: 4,
      cancellationSignal: new AbortController().signal,
      interjectionPort: queue,
    });
    await drain(firstStream);
    // 回合已结束，插话到达 ⇒ 留在队列（不 retro-inject 到已结束的回合）。
    queue.enqueue("补充：改成写另一个文件");
    expect(queue.pendingCount).toBe(1);
    expect(
      JSON.stringify(firstInputs.at(-1)?.toolResultMessages ?? []),
    ).not.toContain("补充：改成写另一个文件");

    // 宿主另起回合：新回合首迭代（模型调用前安全点）立即排空注入。
    const secondInputs: AgentRunInput[] = [];
    const applied: AppliedInterjection[] = [];
    const secondStream = await runToolLoop(BASE_INPUT, {
      runtime: createScriptedRuntime({ capturedInputs: secondInputs }),
      toolPort: createToolPort(),
      maxLoopIterations: 4,
      cancellationSignal: new AbortController().signal,
      interjectionPort: queue,
      onInterjectionApplied: (interjection) => applied.push(interjection),
    });
    await drain(secondStream);
    expect(applied).toEqual([
      { text: "补充：改成写另一个文件", appliedAtIteration: 1 },
    ]);
    const messages = secondInputs[0]?.toolResultMessages ?? [];
    expect(JSON.stringify(messages)).toContain("补充：改成写另一个文件");
    expect(queue.pendingCount).toBe(0);
  });

  it("缺省不装配插话端口 ⇒ 行为逐字不变（上下文无 user 注入消息）", async () => {
    const capturedInputs: AgentRunInput[] = [];
    const stream = await runToolLoop(BASE_INPUT, {
      runtime: createScriptedRuntime({ capturedInputs }),
      toolPort: createToolPort(),
      maxLoopIterations: 4,
      cancellationSignal: new AbortController().signal,
    });
    await drain(stream);
    for (const input of capturedInputs) {
      const messages = (input.toolResultMessages ?? []) as Array<{ role: string }>;
      expect(messages.some((message) => message.role === "user")).toBe(false);
    }
  });
});

describe("InterjectionQueue", () => {
  it("FIFO 入队/排空；排空后队列清空", () => {
    const queue = new InterjectionQueue();
    queue.enqueue("甲");
    queue.enqueue("乙");
    expect(queue.pendingCount).toBe(2);
    expect(queue.drainPendingInterjections()).toEqual(["甲", "乙"]);
    expect(queue.pendingCount).toBe(0);
    expect(queue.drainPendingInterjections()).toEqual([]);
  });
});
