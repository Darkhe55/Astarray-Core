import { extractFirstJsonObject } from "./json-object-extraction.js";

export const SUBORDINATE_NOT_DELEGATED_REASON =
  "已创建下级但从未下派任务；请下派或说明无需下级的理由";

export interface SubordinateDispatchToolEventView {
  readonly toolName: string;
  readonly result: string;
  readonly outputSummary?: string;
}

const CREATE_ONLY_TOOL_NAMES = new Set(["createSecondaryAgent", "createAgent"]);
const DELEGATION_TOOL_NAMES = new Set(["agent_delegate", "agent_spawn"]);

export function parseDelegateGroupsFromAnswer(
  answerText: string | null | undefined,
): ReadonlyArray<Record<string, unknown>> | null {
  if (answerText === null || answerText === undefined) return null;
  const jsonObjectText = extractFirstJsonObject(answerText);
  if (jsonObjectText === null) return null;
  try {
    const parsed = JSON.parse(jsonObjectText) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as { decision?: unknown; groups?: unknown };
    if (record.decision === "delegate" && Array.isArray(record.groups) && record.groups.length > 0) {
      return record.groups as ReadonlyArray<Record<string, unknown>>;
    }
    return null;
  } catch {
    return null;
  }
}

function isSucceeded(result: string): boolean {
  return result === "success" || result === "succeeded";
}

export function extractCreatedSubordinateSummaries(
  toolEvents: ReadonlyArray<SubordinateDispatchToolEventView>,
): string[] {
  const summaries: string[] = [];
  for (const event of toolEvents) {
    if (!isSucceeded(event.result) || !CREATE_ONLY_TOOL_NAMES.has(event.toolName)) continue;
    if (typeof event.outputSummary !== "string") continue;
    try {
      const parsed = JSON.parse(event.outputSummary) as {
        agentInstanceIdentifier?: unknown;
        displayName?: unknown;
      };
      if (typeof parsed.agentInstanceIdentifier === "string" && parsed.agentInstanceIdentifier !== "") {
        const label =
          typeof parsed.displayName === "string" && parsed.displayName !== ""
            ? `${parsed.displayName}（${parsed.agentInstanceIdentifier}）`
            : parsed.agentInstanceIdentifier;
        if (!summaries.includes(label)) summaries.push(label);
      }
    } catch {
      // 非 JSON 输出时跳过展示名提取
    }
  }
  return summaries;
}

export function evaluateSubordinateDispatchConsistency(input: {
  readonly toolEvents: ReadonlyArray<SubordinateDispatchToolEventView>;
  readonly replyText?: string | null;
  readonly hasDispatchedGroups?: boolean;
}): {
  readonly hasCreatedSubordinate: boolean;
  readonly hasDelegated: boolean;
  readonly isAllowed: boolean;
  readonly reason: string | null;
} {
  let hasCreatedSubordinate = false;
  let hasDelegatedTool = false;
  for (const event of input.toolEvents) {
    if (!isSucceeded(event.result)) continue;
    if (CREATE_ONLY_TOOL_NAMES.has(event.toolName)) hasCreatedSubordinate = true;
    if (DELEGATION_TOOL_NAMES.has(event.toolName)) hasDelegatedTool = true;
  }
  const hasGroups =
    input.hasDispatchedGroups === true ||
    parseDelegateGroupsFromAnswer(input.replyText) !== null;
  const hasDelegated = hasDelegatedTool || hasGroups;
  const isAllowed = !hasCreatedSubordinate || hasDelegated;
  return {
    hasCreatedSubordinate,
    hasDelegated,
    isAllowed,
    reason: isAllowed ? null : SUBORDINATE_NOT_DELEGATED_REASON,
  };
}

export function buildSubordinateDispatchCorrectionPrompt(
  toolEvents: ReadonlyArray<SubordinateDispatchToolEventView>,
): string {
  const created = extractCreatedSubordinateSummaries(toolEvents);
  const createdHint =
    created.length > 0 ? "刚创建的下级：" + created.join("、") + "。" : "";
  return (
    SUBORDINATE_NOT_DELEGATED_REASON +
    "。" +
    createdHint +
    "若需下派，请只输出一行合法 JSON（不要代码块围栏）：" +
    '{"decision":"delegate","groups":[{"title":"任务标题","description":"完整可执行任务说明","targetSecondary":"刚创建的下级标识","assignedFileList":["项目相对文件或目录"],"executionPath":"允许写入的项目相对目录"}]}' +
    "（targetSecondary 必须填上面返回的真实标识，禁止编造，也不要重复 createSecondaryAgent）；若判断无需下级也可直接说明理由，但不要重复创建。"
  );
}
