/**
 * COMM-ENVELOPE P2（2026-12-17）：来源头投影（L0 事实信封 → L2 提供方消息）。
 *
 * 规则（设计文档，勿偏离）：
 * - user   ⇒ 原文，不加来源头（与旧行为一致）；
 * - agent  ⇒ `[来自上级 Agent「<label>」｜任务派发]` + 原文；
 * - system ⇒ `[系统通知｜<label>]` + 原文。
 *
 * 投影只发生在 runtime 装配点；提供方 role 恒为 user（对话位置），
 * 事实身份只存在于来源头，角色不许反推身份。
 */
import type { AgentRunPromptOrigin } from "../core/types.js";

export function projectPromptWithOrigin(
  userPrompt: string,
  origin: AgentRunPromptOrigin | undefined,
): string {
  if (origin === undefined || origin.kind === "user") return userPrompt;
  if (origin.kind === "agent") {
    return `[来自上级 Agent「${origin.label ?? "未知"}」｜任务派发]\n${userPrompt}`;
  }
  return `[系统通知${origin.label === undefined ? "" : `｜${origin.label}`}]\n${userPrompt}`;
}
