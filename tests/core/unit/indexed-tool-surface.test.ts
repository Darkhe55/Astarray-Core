/**
 * TOOL-INDEX-01 二期（2026-12-13）：索引式工具面（上下文面接线）。
 *
 * 覆盖：
 * ① 缺省（未开启）⇒ 声明面逐字不变（全量候选每轮都声明）；
 * ② 常驻集含未知名 ⇒ fail-closed（indexed-surface-invalid）；
 * ③ 候选集内未激活 ⇒ 不执行，返回 tool-not-loaded 引导（拒绝语义）；
 * ④ describeTools 激活后下一轮进入声明面、调用放行；
 * ⑤ 别名经 resolveToolName 解析回代表元后激活。
 */
import { describe, expect, it, vi } from "vitest";

import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type {
  AgentRunInput,
  AgentRuntime,
  ToolDescriptor,
} from "../../../packages/core/src/core/types.js";
import { runToolLoop } from "../../../packages/core/src/runtime/tool-loop.js";

function descriptor(name: string): ToolDescriptor {
  return {
    name,
    summary: `${name} 摘要`,
    category: "restricted",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data"],
    isIdempotent: true,
    inputSchema: { type: "object" },
  };
}

const SEARCH = descriptor("searchTools");
const DESCRIBE = descriptor("describeTools");
const READ_FILE = descriptor("readFile");
const CANDIDATES = [SEARCH, DESCRIBE, READ_FILE];

/** 脚本化 runtime：逐轮回调产出事件流，并记录每轮收到的声明面。 */
function makeScriptedRuntime(
  script: (iterationIndex: number, input: AgentRunInput) => AgentEvent[],
) {
  const declaredNamesByIteration: string[][] = [];
  const runtime: AgentRuntime = {
    run(input) {
      declaredNamesByIteration.push(
        input.availableToolDescriptors.map((entry) => entry.name),
      );
      const events = script(declaredNamesByIteration.length, input);
      return (async function* () {
        for (const event of events) yield event;
      })();
    },
  };
  return { runtime, declaredNamesByIteration };
}

function toolCall(callId: string, toolName: string, argumentsJson: string): AgentEvent {
  return { kind: "toolCallRequested", callId, toolName, argumentsJson } as AgentEvent;
}

/** 工具调用轮的收尾事件（真实适配器 stop_reason=tool_use 时发出）。 */
function toolCallsFinish(agentId: string): AgentEvent {
  return { kind: "runFinished", agentId, reason: "tool-calls", detail: "" } as AgentEvent;
}

function finish(agentId: string): AgentEvent {
  return { kind: "runFinished", agentId, reason: "success", detail: "done" } as AgentEvent;
}

function buildInput(): AgentRunInput {
  return {
    missionId: "mission-indexed",
    agentId: "worker:indexed",
    systemPrompt: "系统",
    userPrompt: "任务",
    availableToolDescriptors: CANDIDATES,
    maxLoopIterations: 5,
  };
}

async function drain(
  stream: AsyncIterable<AgentEvent>,
): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe("TOOL-INDEX-01 二期 ①② 索引式工具面：缺省不变 / 非法常驻集 fail-closed", () => {
  it("未开启 indexedToolSurface ⇒ 每轮声明面都是全量候选", async () => {
    const { runtime, declaredNamesByIteration } = makeScriptedRuntime((iteration, input) => [
      finish(input.agentId),
    ]);
    const execute = vi.fn(async () => ({
      kind: "success" as const,
      callId: "c",
      outputText: "ok",
      isSideEffectFree: true,
    }));
    await drain(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort: { execute },
        maxLoopIterations: 5,
        cancellationSignal: new AbortController().signal,
      }),
    );
    expect(declaredNamesByIteration).toEqual([["searchTools", "describeTools", "readFile"]]);
  });

  it("常驻集含未知名 ⇒ fail-closed（indexed-surface-invalid）", async () => {
    const { runtime } = makeScriptedRuntime((_iteration, input) => [finish(input.agentId)]);
    await expect(
      runToolLoop(buildInput(), {
        runtime,
        toolPort: { execute: vi.fn() },
        maxLoopIterations: 5,
        cancellationSignal: new AbortController().signal,
        indexedToolSurface: {
          initialToolNames: ["searchTools", "ghostTool"],
          candidateDescriptors: CANDIDATES,
        },
      }),
    ).rejects.toMatchObject({ errorCode: "indexed-surface-invalid" });
  });
});

describe("TOOL-INDEX-01 二期 ③④⑤ 索引式工具面：引导 / 激活 / 别名", () => {
  it("未激活工具不执行并返回 tool-not-loaded；激活后声明面扩大且调用放行", async () => {
    const { runtime, declaredNamesByIteration } = makeScriptedRuntime(
      (iteration, input) => {
        if (iteration === 1) {
          // 首轮就调用未激活的 readFile ⇒ 应被引导
          return [
            toolCall("c1", "readFile", '{"filePath":"a.txt"}'),
            toolCall("c2", "describeTools", '{"names":["readFile"]}'),
            toolCallsFinish(input.agentId),
          ];
        }
        if (iteration === 2) {
          // 第二轮 readFile 已激活 ⇒ 调用放行
          return [toolCall("c3", "readFile", '{"filePath":"a.txt"}'), toolCallsFinish(input.agentId)];
        }
        return [finish(input.agentId)];
      },
    );
    const executedToolNames: string[] = [];
    const execute = vi.fn(async (toolName: string, _argumentsJson: string, callId: string) => {
      executedToolNames.push(toolName);
      return {
        kind: "success" as const,
        callId,
        outputText: `ok:${toolName}`,
        isSideEffectFree: true,
      };
    });
    const events = await drain(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort: { execute },
        maxLoopIterations: 5,
        cancellationSignal: new AbortController().signal,
        indexedToolSurface: {
          initialToolNames: ["searchTools", "describeTools"],
          candidateDescriptors: CANDIDATES,
        },
      }),
    );
    // 首轮声明面只有常驻集；第二轮起含 readFile
    expect(declaredNamesByIteration[0]?.sort()).toEqual(["describeTools", "searchTools"]);
    expect(declaredNamesByIteration[1]?.sort()).toEqual([
      "describeTools",
      "readFile",
      "searchTools",
    ]);
    // readFile 的首次调用被拦截（未执行），激活后才真正执行
    expect(executedToolNames).toEqual(["describeTools", "readFile"]);
    const refusal = events.find(
      (event) =>
        event.kind === "toolCallFinished" &&
        (event as { callId?: string }).callId === "c1",
    ) as { result?: string; errorCode?: string } | undefined;
    expect(refusal?.result).toBe("error");
    expect(refusal?.errorCode).toBe("tool-not-loaded");
  });

  it("别名经 resolveToolName 解析回代表元后激活", async () => {
    const aliasOf = new Map([["read_txt_alias", "readFile"]]);
    const { runtime, declaredNamesByIteration } = makeScriptedRuntime(
      (iteration, input) =>
        iteration === 1
          ? [toolCall("c1", "describeTools", '{"names":["read_txt_alias"]}'), toolCallsFinish(input.agentId)]
          : iteration === 2
            ? [toolCall("c2", "readFile", "{}"), toolCallsFinish(input.agentId)]
            : [finish(input.agentId)],
    );
    const executedToolNames: string[] = [];
    const execute = vi.fn(async (toolName: string, _argumentsJson: string, callId: string) => {
      executedToolNames.push(toolName);
      return {
        kind: "success" as const,
        callId,
        outputText: "ok",
        isSideEffectFree: true,
      };
    });
    await drain(
      await runToolLoop(buildInput(), {
        runtime,
        toolPort: { execute },
        maxLoopIterations: 5,
        cancellationSignal: new AbortController().signal,
        indexedToolSurface: {
          initialToolNames: ["describeTools"],
          candidateDescriptors: CANDIDATES,
          resolveToolName: (name) => aliasOf.get(name) ?? name,
        },
      }),
    );
    expect(declaredNamesByIteration[1]).toContain("readFile");
    expect(executedToolNames).toEqual(["describeTools", "readFile"]);
  });
});
