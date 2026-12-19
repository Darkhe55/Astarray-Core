/**
 * 反馈分档（UTLA §5，docs/design/UNIFIED_TASK_LOOP_ARCHITECTURE_2026-12-19.md）。
 *
 * 反馈统一先落盘（层一），是否唤醒发布者由档位决定：
 * - routine（常规汇报）：完成类终态，入报告索引，**不唤醒**；
 * - escalation（升级反馈）：阻塞、需裁决、权限请求、告警、指令、协作/资源询问，
 *   作为高优先级任务**唤醒**发布者循环。
 *
 * 分类依据是 payload.kind / 报告终态（事实字段），与信封 priority 的顺序
 * （MESSAGE_PRIORITY_ORDER：success 最低）一致——success 是唯一常规档。
 */
import type { FeedbackMessagePayload } from "../core/types.js";

export type FeedbackTier = "routine" | "escalation";

/** 终态报告的三类终态（与 main-agent-report-archive 的 reportKind 对齐）。 */
export type TerminalReportKind = "completed" | "terminated" | "blocked";

/** 反馈消息的档位：只有成功汇报是常规档，其余一律升级。 */
export function classifyFeedbackTier(
  payloadKind: FeedbackMessagePayload["kind"],
): FeedbackTier {
  return payloadKind === "success" ? "routine" : "escalation";
}

/** 终态报告的档位：completed 常规；blocked/terminated 升级。 */
export function classifyTerminalReportTier(
  reportKind: TerminalReportKind,
): FeedbackTier {
  return reportKind === "completed" ? "routine" : "escalation";
}

/** 该反馈是否应唤醒发布者循环（UTLA §5：常规不唤醒，升级唤醒）。 */
export function shouldWakePublisherForFeedback(
  payloadKind: FeedbackMessagePayload["kind"],
): boolean {
  return classifyFeedbackTier(payloadKind) === "escalation";
}

/** 升级反馈唤醒事件（落档后发给发布者循环的事实）。 */
export interface EscalationFeedbackEvent {
  readonly missionIdentifier: string;
  readonly reportKind: Extract<TerminalReportKind, "blocked" | "terminated">;
  readonly summary: string;
  readonly sourceAgentInstanceId: string;
}
