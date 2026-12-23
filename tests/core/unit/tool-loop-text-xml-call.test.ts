/**
 * V14-B1：tool-loop 正文 XML 工具调用转译单元测试；附 V14-B3 纠偏指令断言。
 */
import { describe, expect, it } from "vitest";

import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type {
  AgentRunInput,
  AgentRuntime,
  ToolCallResult,
  ToolDescriptor,
  ToolPort,
} from "../../../packages/core/src/core/types.js";
import {
  parseXmlTextToolCalls,
  runToolLoop,
} from "../../../packages/core/src/runtime/tool-loop.js";
import { buildEarlyStopResumeDirective } from "../../../packages/core/src/orchestration/mission-orchestrator.js";

const readFileDescriptor: ToolDescriptor = {
  name: "readFile",
  summary: "读取项目文件",
  category: "readonly",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["coding"],
  isIdempotent: true,
  inputSchema: { type: "object", properties: { path: { type: "string" } } },
} as ToolDescriptor;

function textEvents(text: string, reason: "success" | "tool-calls" = "success"): AgentEvent[] {
  return [
    { kind: "textDelta", deltaText: text },
    { kind: "runFinished", agentId: "w", reason, detail: reason === "success" ? "完成" : "工具" },
  ];
}

function makeRuntime(script: (callIndex: number, input: AgentRunInput) => AgentEvent[]): {
  runtime: AgentRuntime;
  inputs: AgentRunInput[];
} {
  const inputs: AgentRunInput[] = [];
  return {
    inputs,
    runtime: {
      async *run(input: AgentRunInput): AsyncIterable<AgentEvent> {
        const index = inputs.length;
        inputs.push(input);
        for (const event of script(index, input)) yield event;
      },
    },
  };
}

function makeToolPort(handler?: (toolName: string, args: Record<string, unknown>) => string): {
  toolPort: ToolPort;
  calls: Array<{ toolName: string; callId: string; argumentsJson: string }>;
} {
  const calls: Array<{ toolName: string; callId: string; argumentsJson: string }> = [];
  return {
    calls,
    toolPort: {
      async execute(toolName, argumentsJson, callId): Promise<ToolCallResult> {
        calls.push({ toolName, callId, argumentsJson });
        const args = JSON.parse(argumentsJson) as Record<string, unknown>;
        return {
          kind: "success",
          callId,
          outputText: handler ? handler(toolName, args) : `file-content:${String(args["path"] ?? "")}`,
          isSideEffectFree: true,
          isIdempotencyConfirmed: true,
        } as ToolCallResult;
      },
    },
  };
}

async function collectLoop(
  input: Partial<AgentRunInput>,
  runtime: AgentRuntime,
  toolPort: ToolPort,
  maxLoopIterations = 5,
): Promise<AgentEvent[]> {
  const stream = await runToolLoop(
    {
      missionId: "mission-b1",
      agentId: "worker-b1",
      systemPrompt: "sys",
      userPrompt: "读文件",
      availableToolDescriptors: [readFileDescriptor],
      maxLoopIterations,
      ...input,
    },
    { runtime, toolPort, maxLoopIterations, cancellationSignal: new AbortController().signal },
  );
  const events: AgentEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe("B1：tool-loop 正文 XML 工具调用转译", () => {
  it("XML 文本转译为真实 readFile 执行、结果回填 tool 消息、callId 带 textcall- 前缀且结果摘要标注来源", async () => {
    const { runtime, inputs } = makeRuntime((callIndex) =>
      callIndex === 0
        ? textEvents("<readFile>\n<path>inputs/SPEC.md</path>\n</readFile>")
        : textEvents("已读取完成"),
    );
    const { toolPort, calls } = makeToolPort(() => "SPEC 正文内容");

    const events = await collectLoop({}, runtime, toolPort);

    expect(inputs).toHaveLength(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.toolName).toBe("readFile");
    expect(JSON.parse(calls[0]!.argumentsJson)).toEqual({ path: "inputs/SPEC.md" });
    expect(calls[0]!.callId).toMatch(/^textcall-/);

    const secondTurnMessages = inputs[1]!.toolResultMessages as Array<Record<string, unknown>>;
    const assistantToolMsg = secondTurnMessages.find((m) => m["role"] === "assistant") as
      | { tool_calls?: Array<{ id: string }> }
      | undefined;
    expect(assistantToolMsg?.tool_calls?.[0]?.id).toBe(calls[0]!.callId);
    const toolResultMsg = secondTurnMessages.find((m) => m["role"] === "tool");
    expect(toolResultMsg?.["tool_call_id"]).toBe(calls[0]!.callId);
    expect(String(toolResultMsg?.["content"])).toContain("SPEC 正文内容");

    expect(events.some((e) => e.kind === "toolCallRequested" && e.callId.startsWith("textcall-"))).toBe(true);
    const finished = events.find((e) => e.kind === "toolCallFinished" && e.callId.startsWith("textcall-"));
    expect(finished).toMatchObject({
      result: "success",
      outputSummary: expect.stringContaining("[文本工具调用转译]") as unknown as string,
    });
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "success" });
  });

  it("parseXmlTextToolCalls：多子标签多键与数值/布尔标量、多块按文本顺序；无子标签/残缺块/未声明名不转译", () => {
    const declared = new Set(["readFile", "writeLines"]);
    const parsed = parseXmlTextToolCalls(
      [
        "<writeLines><path>b.md</path><count>3</count><flag>true</flag></writeLines>",
        "<readFile><path>a.md</path></readFile>",
      ].join("\n"),
      declared,
    );
    expect(parsed).toHaveLength(2);
    expect(parsed[0]!.toolName).toBe("writeLines");
    expect(JSON.parse(parsed[0]!.argumentsJson)).toEqual({ path: "b.md", count: 3, flag: true });
    expect(JSON.parse(parsed[1]!.argumentsJson)).toEqual({ path: "a.md" });

    expect(parseXmlTextToolCalls("<readFile>只是提到路径 inputs/a.md</readFile>", declared)).toHaveLength(0);
    expect(parseXmlTextToolCalls("<readFile><path>a.md</path>", declared)).toHaveLength(0);
    expect(parseXmlTextToolCalls("<otherTool><path>a.md</path></otherTool>", declared)).toHaveLength(0);
    expect(parseXmlTextToolCalls("<readFile><path>a.md</path></readFile>", new Set())).toHaveLength(0);
  });

  it("未声明工具名与形态不符的正文不转译（toolPort 不执行）", async () => {
    const { runtime, inputs } = makeRuntime(() => [
      { kind: "textDelta", deltaText: "<undeclaredTool><path>x</path></undeclaredTool> 和 <readFile>无参数标签</readFile>" },
      { kind: "runFinished", agentId: "w", reason: "success", detail: "完成" },
    ]);
    const { toolPort, calls } = makeToolPort();
    await collectLoop({}, runtime, toolPort);
    expect(calls).toHaveLength(0);
    expect(inputs).toHaveLength(1);
  });

  it("真实调用与 XML 同轮时只执行真实调用，不转译 XML", async () => {
    const { runtime, inputs } = makeRuntime((callIndex) =>
      callIndex === 0
        ? [
            { kind: "textDelta", deltaText: "<readFile><path>xml.md</path></readFile>" },
            {
              kind: "toolCallRequested",
              callId: "real-call-1",
              toolName: "readFile",
              argumentsJson: '{"path":"real.md"}',
            },
            { kind: "runFinished", agentId: "w", reason: "tool-calls", detail: "工具" },
          ]
        : textEvents("真实读取完成"),
    );
    const { toolPort, calls } = makeToolPort();

    await collectLoop({}, runtime, toolPort);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ callId: "real-call-1", toolName: "readFile" });
    expect(JSON.parse(calls[0]!.argumentsJson)).toEqual({ path: "real.md" });
    const secondMessages = inputs[1]!.toolResultMessages as Array<Record<string, unknown>>;
    expect(secondMessages.filter((m) => m["role"] === "tool")).toHaveLength(1);
    expect(secondMessages.find((m) => m["role"] === "tool")?.["tool_call_id"]).toBe("real-call-1");
  });

  it("工具面为空绝不转译", async () => {
    const { runtime, inputs } = makeRuntime(() => textEvents("<readFile><path>x.md</path></readFile>"));
    const { toolPort, calls } = makeToolPort();
    await collectLoop({ availableToolDescriptors: [] }, runtime, toolPort);
    expect(calls).toHaveLength(0);
    expect(inputs).toHaveLength(1);
  });

  it("模型每轮都输出 XML 工具调用时，达到 maxLoopIterations 即止", async () => {
    const { runtime, inputs } = makeRuntime(() => textEvents("<readFile><path>loop.md</path></readFile>"));
    const { toolPort, calls } = makeToolPort();
    const events = await collectLoop({ maxLoopIterations: 3 }, runtime, toolPort, 3);

    expect(inputs).toHaveLength(3);
    expect(calls).toHaveLength(3);
    expect(events.at(-1)).toMatchObject({ kind: "runFinished", reason: "max-iterations" });
  });
});

describe("B3：buildEarlyStopResumeDirective 推理-only 纠偏补强", () => {
  it("推理-only 分支末尾追加禁止 XML 假调用约束，其它分支不变", () => {
    const text = buildEarlyStopResumeDirective({
      producedTextLength: 0,
      iterationCount: 2,
      outcomeDetail: "推理-only 空输出：模型只输出思考内容",
    });
    expect(text.endsWith("不要以 XML 文本形式假装调用工具，工具必须经 tool_calls 协议真实发起。")).toBe(true);

    const lengthText = buildEarlyStopResumeDirective({
      producedTextLength: 20,
      iterationCount: 1,
      outcomeDetail: "输出被长度截断",
    });
    expect(lengthText).not.toContain("不要以 XML 文本形式假装调用工具");
  });
});
