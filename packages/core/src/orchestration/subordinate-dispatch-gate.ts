import { extractFirstJsonObject } from "./json-object-extraction.js";

export const SUBORDINATE_NOT_DELEGATED_REASON =
  "已创建下级但从未下派任务；请下派或说明无需下级的理由";

export const SUBORDINATE_DISPATCH_GATE_READ_FAILED_REASON =
  "读取下级委派运行历史异常，无法确认下派事实（fail-closed）";

export interface SubordinateDispatchToolEventView {
  readonly toolName: string;
  readonly result: string;
  readonly outputSummary?: string;
  readonly outputText?: string;
  readonly argumentsJson?: string;
}

const CREATE_ONLY_TOOL_NAMES = new Set(["createSecondaryAgent", "createAgent"]);
const DELEGATION_TOOL_NAMES = new Set(["agent_delegate", "agent_spawn"]);
const SEND_MESSAGE_TOOL_NAMES = new Set(["sendAgentMessage"]);
const REMOVE_TOOL_NAMES = new Set(["removeSecondaryAgent", "removeAgent"]);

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

/** 显式豁免结构：只有 `{"decision":"no-delegation","reason":"<非空理由>"}` 才豁免，散文不豁免。 */
export function parseNoDelegationExemption(
  answerText: string | null | undefined,
): { readonly reason: string } | null {
  if (typeof answerText !== "string") return null;
  const jsonObjectText = extractFirstJsonObject(answerText);
  if (jsonObjectText === null) return null;
  try {
    const parsed = JSON.parse(jsonObjectText) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const record = parsed as { decision?: unknown; reason?: unknown };
    if (
      record.decision === "no-delegation" &&
      typeof record.reason === "string" &&
      record.reason.trim() !== ""
    ) {
      return { reason: record.reason.trim() };
    }
    return null;
  } catch {
    return null;
  }
}

function isSucceeded(result: string): boolean {
  return result === "success" || result === "succeeded";
}

function parseRecord(text: string | undefined): Record<string, unknown> | null {
  if (typeof text !== "string" || text.trim() === "") return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function readNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function extractCreatedInfo(
  event: SubordinateDispatchToolEventView,
): { readonly id: string; readonly displayName: string | null } | null {
  for (const text of [event.outputText, event.outputSummary]) {
    const record = parseRecord(text);
    if (record === null) continue;
    const id = readNonEmptyString(record["agentInstanceIdentifier"]);
    if (id !== null) {
      return { id, displayName: readNonEmptyString(record["displayName"]) };
    }
  }
  return null;
}

export function extractCreatedSubordinateSummaries(
  toolEvents: ReadonlyArray<SubordinateDispatchToolEventView>,
): string[] {
  const labels = toolEvents
    .filter((event) => isSucceeded(event.result) && CREATE_ONLY_TOOL_NAMES.has(event.toolName))
    .map((event) => extractCreatedInfo(event))
    .filter((info): info is NonNullable<typeof info> => info !== null)
    .map((info) => (info.displayName === null ? info.id : `${info.displayName}（${info.id}）`));
  return [...new Set(labels)];
}

function collectDeliveredTargetIds(
  event: SubordinateDispatchToolEventView,
  into: Set<string>,
): void {
  const args = parseRecord(event.argumentsJson);
  if (args === null) return;
  if (DELEGATION_TOOL_NAMES.has(event.toolName)) {
    const tasks = Array.isArray(args["tasks"]) ? args["tasks"] : [];
    for (const task of tasks) {
      if (task === null || typeof task !== "object" || Array.isArray(task)) continue;
      const target = readNonEmptyString(
        (task as Record<string, unknown>)["targetAgentInstanceIdentifier"],
      );
      if (target !== null) into.add(target);
    }
    const directTarget = readNonEmptyString(args["targetAgentInstanceIdentifier"]);
    if (tasks.length === 0 && directTarget !== null) into.add(directTarget);
    return;
  }
  if (SEND_MESSAGE_TOOL_NAMES.has(event.toolName)) {
    const target = readNonEmptyString(args["toAgentInstanceIdentifier"]);
    if (target !== null) into.add(target);
  }
}

function collectGroupTargetIds(
  groups: ReadonlyArray<{ readonly targetSecondary?: unknown }>,
  into: Set<string>,
): void {
  for (const group of groups) {
    if (group === null || typeof group !== "object") continue;
    const target = readNonEmptyString(group.targetSecondary);
    if (target !== null) into.add(target);
  }
}

export function evaluateSubordinateDispatchConsistency(input: {
  readonly toolEvents: ReadonlyArray<SubordinateDispatchToolEventView>;
  readonly replyText?: string | null;
  readonly hasDispatchedGroups?: boolean;
  readonly delegationGroups?: ReadonlyArray<{ readonly targetSecondary?: unknown }>;
}): {
  readonly hasCreatedSubordinate: boolean;
  readonly hasDelegated: boolean;
  readonly isAllowed: boolean;
  readonly reason: string | null;
} {
  const createdIds = new Set<string>();
  const removedIds = new Set<string>();
  const deliveredTargetIds = new Set<string>();
  let hasCreatedSubordinate = false;
  let hasDelegatedTool = false;
  for (const event of input.toolEvents) {
    if (!isSucceeded(event.result)) continue;
    if (CREATE_ONLY_TOOL_NAMES.has(event.toolName)) hasCreatedSubordinate = true;
    if (DELEGATION_TOOL_NAMES.has(event.toolName)) hasDelegatedTool = true;
    if (CREATE_ONLY_TOOL_NAMES.has(event.toolName)) {
      const info = extractCreatedInfo(event);
      if (info !== null) createdIds.add(info.id);
    }
    if (REMOVE_TOOL_NAMES.has(event.toolName)) {
      const args = parseRecord(event.argumentsJson);
      const removedId =
        args === null
          ? null
          : (readNonEmptyString(args["agentInstanceIdentifier"]) ??
            readNonEmptyString(args["identifier"]));
      if (removedId !== null) removedIds.add(removedId);
    }
    if (DELEGATION_TOOL_NAMES.has(event.toolName)) hasDelegatedTool = true;
    if (SEND_MESSAGE_TOOL_NAMES.has(event.toolName) || DELEGATION_TOOL_NAMES.has(event.toolName)) {
      collectDeliveredTargetIds(event, deliveredTargetIds);
    }
  }

  const replyGroups = parseDelegateGroupsFromAnswer(input.replyText);
  if (replyGroups !== null) collectGroupTargetIds(replyGroups, deliveredTargetIds);
  if (input.delegationGroups !== undefined) {
    collectGroupTargetIds(input.delegationGroups, deliveredTargetIds);
  }

  const hasGroups =
    input.hasDispatchedGroups === true ||
    replyGroups !== null ||
    (input.delegationGroups !== undefined && input.delegationGroups.length > 0);
  const hasDelegated = hasDelegatedTool || hasGroups || deliveredTargetIds.size > 0;
  const effectiveCreatedIds = [...createdIds].filter((id) => !removedIds.has(id));
  const isNoDelegationExempt = parseNoDelegationExemption(input.replyText) !== null;

  let isAllowed: boolean;
  if (!hasCreatedSubordinate || isNoDelegationExempt) {
    isAllowed = true;
  } else if (effectiveCreatedIds.length === 0 && removedIds.size > 0) {
    // 本轮创建的下级已全部移除，不再存在未下派的新建下级。
    isAllowed = true;
  } else if (effectiveCreatedIds.length > 0) {
    // 统一口径：C ⊆ D（本轮创建且未移除的下级全部收到任务）。
    isAllowed = effectiveCreatedIds.every((id) => deliveredTargetIds.has(id));
  } else {
    // 兼容创建结果未回传可解析标识的旧视图：要求有明确投递目标或已派发组。
    isAllowed = deliveredTargetIds.size > 0 || input.hasDispatchedGroups === true;
  }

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
    "若需下派，可调用 sendAgentMessage 向该下级标识投递任务，或只输出一行合法 JSON（不要代码块围栏）：" +
    '{"decision":"delegate","groups":[{"title":"任务标题","description":"完整可执行任务说明","targetSecondary":"刚创建的下级标识","assignedFileList":["项目相对文件或目录"],"executionPath":"允许写入的项目相对目录"}]}' +
    "（targetSecondary 必须填上面返回的真实标识，禁止编造，也不要重复 createSecondaryAgent）；" +
    '若判断确实无需下级，不要写散文解释（散文不豁免），只输出一行显式结构 JSON：{"decision":"no-delegation","reason":"无需下级的具体理由"}。'
  );
}
