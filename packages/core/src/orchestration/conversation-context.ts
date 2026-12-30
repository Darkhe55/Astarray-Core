import { sliceAtPlaceholderBoundary } from "../tools/sensitive-placeholder-masking.js";

/**
 * 2026-12-03（A5）：主 Agent 会话上下文格式化。
 *
 * 约束：
 * - 主 Agent 不接收子 Agent 的完整回复；
 * - 有 manifest 的子任务只注入标题/摘要/关键点/artifactId；
 * - 无 manifest 的子任务只注入短结果摘要；
 * - 总字符与轮次有硬上限。
 */
export interface ConversationContextTurn {
  readonly missionIdentifier: string;
  readonly role: "main" | "child";
  readonly prompt: string;
  readonly reply: string;
  readonly createdAtIso: string;
  readonly artifact?: {
    readonly artifactIdentifier: string;
    readonly title: string;
    readonly summary: string;
    readonly keyPoints: ReadonlyArray<string>;
    readonly sectionTitles: ReadonlyArray<string>;
  };
}

export interface ConversationContextLimits {
  readonly maxTurns: number;
  readonly maxCharacters: number;
  readonly promptCharacters: number;
  readonly mainReplyCharacters: number;
  readonly childReplyCharacters: number;
}

export const CONVERSATION_CONTEXT_DEFAULT_LIMITS: ConversationContextLimits = {
  maxTurns: 8,
  maxCharacters: 7000,
  promptCharacters: 800,
  mainReplyCharacters: 1600,
  childReplyCharacters: 400,
};

export function formatConversationContext(
  turns: ReadonlyArray<ConversationContextTurn>,
  limits: Partial<ConversationContextLimits> = {},
): string | undefined {
  const effective: ConversationContextLimits = {
    ...CONVERSATION_CONTEXT_DEFAULT_LIMITS,
    ...limits,
  };
  const recent = turns
    .slice()
    .sort((left, right) => left.createdAtIso.localeCompare(right.createdAtIso))
    .slice(-effective.maxTurns);
  if (recent.length === 0) return undefined;
  const lines: string[] = [];
  let total = 0;
  for (const turn of recent) {
    const prompt = sliceAtPlaceholderBoundary(turn.prompt, effective.promptCharacters);
    let line: string;
    if (turn.role === "main") {
      line =
        "[用户] " +
        prompt +
        "\n[Agent] " +
        sliceAtPlaceholderBoundary(turn.reply, effective.mainReplyCharacters);
    } else if (turn.artifact !== undefined) {
      line =
        "[子任务] " +
        prompt +
        "\n[交付物] " +
        turn.artifact.title +
        "\n[摘要] " +
        turn.artifact.summary +
        "\n[关键点] " +
        turn.artifact.keyPoints.join("；") +
        (turn.artifact.sectionTitles.length === 0
          ? ""
          : "\n[章节] " + turn.artifact.sectionTitles.join("；")) +
        "\n[artifactId] " +
        turn.artifact.artifactIdentifier;
    } else {
      line =
        "[子任务] " +
        prompt +
        "\n[子任务结果摘要] " +
        sliceAtPlaceholderBoundary(turn.reply, effective.childReplyCharacters);
    }
    if (total + line.length > effective.maxCharacters) break;
    lines.push(line);
    total += line.length;
  }
  return lines.length === 0 ? undefined : lines.join("\n\n");
}
