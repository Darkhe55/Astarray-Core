/**
 * 契约 §13.2：模型背书的窄权限裁决 provider。
 *
 * 只把本次请求事实与严格过滤后的历史惯例交给单轮受限运行时；输出必须是
 * {"decision":"approve"|"reject","reason":"简短中文理由"}。
 * 任何解析失败、字段非法或运行异常/超时都返回 null（由调用方回退用户通道）。
 */
import type { AgentRuntime } from "../core/types.js";
import { extractJsonObject } from "./model-task-decomposition-planner.js";
import type {
  PermissionAdjudicationProvider,
  PermissionAdjudicationProviderInput,
} from "./permission-adjudication-dispatch.js";

export const DEFAULT_PERMISSION_ADJUDICATION_BUDGET_MILLISECONDS = 60_000;

export interface ModelBackedPermissionAdjudicationProviderOptions {
  readonly runtimeFactory: (
    adjudicatorAgentInstanceIdentifier: string,
  ) => AgentRuntime;
  readonly budgetMilliseconds?: number;
}

const ADJUDICATION_SYSTEM_PROMPT =
  "你是上级 Agent，裁决下级的权限调用请求。只依据给出的请求事实与历史惯例条目判断，不臆测未提供的信息。\n" +
  '只输出一个 JSON 对象：{"decision":"approve"|"reject","reason":"简短中文理由"}，不要输出任何其他内容。';

function buildUserPrompt(input: PermissionAdjudicationProviderInput): string {
  const lines = [
    `请求方：${input.requesterAgentInstanceId}`,
    `裁决人：${input.adjudicatorAgentInstanceId}`,
    `上报链路：${input.chain.length > 0 ? input.chain.join(" → ") : "（无上级链路）"}`,
    `工具名：${input.toolName}`,
    `参数 JSON：${input.argumentsJson}`,
    `用途说明：${input.explanation}`,
  ];
  if (input.guidanceEntries.length === 0) {
    lines.push("历史惯例：无历史惯例");
  } else {
    lines.push("历史惯例：");
    for (const entry of input.guidanceEntries) {
      lines.push(
        `- ${entry.disposition === "approve" ? "批准" : "拒绝"}｜工具：${entry.toolName}｜理由：${entry.reason}`,
      );
    }
  }
  return lines.join("\n");
}

export function createModelBackedPermissionAdjudicationProvider(
  options: ModelBackedPermissionAdjudicationProviderOptions,
): PermissionAdjudicationProvider {
  const budgetMilliseconds =
    options.budgetMilliseconds ??
    DEFAULT_PERMISSION_ADJUDICATION_BUDGET_MILLISECONDS;

  return async (
    input: PermissionAdjudicationProviderInput,
  ): Promise<{ decision: "approve" | "reject"; reason: string } | null> => {
    try {
      const adjudicatorAgentInstanceIdentifier = `adjudicator:${input.requesterAgentInstanceId}:${input.toolName}`;
      const runtime = options.runtimeFactory(adjudicatorAgentInstanceIdentifier);
      const cancellationSignal = AbortSignal.timeout(budgetMilliseconds);
      const events = runtime.run(
        {
          missionId: null,
          agentId: adjudicatorAgentInstanceIdentifier,
          systemPrompt: ADJUDICATION_SYSTEM_PROMPT,
          userPrompt: buildUserPrompt(input),
          availableToolDescriptors: [],
          maxLoopIterations: 1,
        },
        cancellationSignal,
      );

      let collectedText = "";
      for await (const event of events) {
        if (event.kind === "textDelta") {
          collectedText += event.deltaText;
        }
      }

      const parsed = extractJsonObject(collectedText);
      if (parsed === null || typeof parsed !== "object") {
        return null;
      }
      const record = parsed as Record<string, unknown>;
      if (record.decision !== "approve" && record.decision !== "reject") {
        return null;
      }
      if (
        typeof record.reason !== "string" ||
        record.reason.trim() === ""
      ) {
        return null;
      }
      return { decision: record.decision, reason: record.reason.trim() };
    } catch {
      // 模型异常、超时或输出不合规一律交回用户通道，绝不替用户/上级默认放行。
      return null;
    }
  };
}
