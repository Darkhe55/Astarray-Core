/**
 * Assist 次级调度 Agent（T08）。
 * 拥有自己的 mailbox（recipientId = scheduler:<missionId>）：
 * 接收主 Agent 的裁决指令与三级 Agent 的汇报，处理无法裁决时转回用户。
 */
import type { FeedbackMessage, FeedbackTransportPort } from "../core/types.js";
import { MissionOrchestrator } from "./mission-orchestrator.js";
import type { MissionOrchestratorOptions } from "./mission-orchestrator.js";

export interface SchedulerInstruction {
  action: "unblock" | "retry" | "cancel" | "reassign" | "fail";
  taskId: string;
  assignedAgentId?: string;
  /** `fail` 专用：判负原因（如"用户拒绝了权限裁决"），如实写进升级消息。 */
  reason?: string;
}

export type AssistSchedulerOptions = Omit<
  MissionOrchestratorOptions,
  "onMissionFinished" | "onUserEscalation"
> & {
  feedbackTransport: FeedbackTransportPort;
  /** 主 Agent 侧注册：接收调度层上报（mission 完成 / 需要用户裁决）。 */
  onReportToMain?: (message: FeedbackMessage) => void | Promise<void>;
  /**
   * COORD 检查点 2（2026-11-16）：**消息入库通知**。
   *
   * 收到该 mission 的任何反馈消息就回调一次，供运行层触发一次协调消息消费
   * （"入库 → 幂等消费 → 权威任务链"这条链的即时触发点）。
   * 回调不得阻塞消息处理，也不得抛错影响指令解析。
   */
  onCoordinationMessageIngested?: () => void;
};

export class AssistScheduler extends MissionOrchestrator {
  private readonly feedbackTransport: FeedbackTransportPort;

  constructor(private readonly assistOptions: AssistSchedulerOptions) {
    super({
      ...assistOptions,
      onMissionFinished: (status) => {
        return assistOptions.onReportToMain?.(
          buildSystemInstruction(
            assistOptions.missionId,
            `任务完成状态: ${status}`,
            `mission-finished:${assistOptions.missionId}:${status}`,
          ),
        );
      },
      onUserEscalation: (message) => {
        void assistOptions.onReportToMain?.(
          buildSystemInstruction(
            assistOptions.missionId,
            message,
            `escalation:${assistOptions.missionId}:${Date.now()}`,
          ),
        );
      },
      feedbackTransportFactory: async () => assistOptions.feedbackTransport,
    });
    this.feedbackTransport = assistOptions.feedbackTransport;
    assistOptions.feedbackTransport.onMessage((message) => {
      /** 入库通知：先触发消费，再按消息类型做既有处理；异常一律吞掉，不影响消息处理。 */
      try {
        assistOptions.onCoordinationMessageIngested?.();
      } catch {
        // 通知失败不得影响消息处理
      }
      if (
        message.recipientId === `scheduler:${assistOptions.missionId}` &&
        message.payload.kind === "instruction"
      ) {
        this.handleInstruction(message.payload.instructionText);
      }
    });
  }

  /** 解析主 Agent 下发的指令。无法解析时转回用户。 */
  handleInstruction(instructionText: string): void {
    const parsed = parseSchedulerInstruction(instructionText);
    if (parsed === null) {
      this.reportEscalation(`指令无法解析: ${instructionText}`);
      return;
    }
    switch (parsed.action) {
      case "unblock":
        // 指令应用失败（如任务已终态/非法迁移）不得变成未处理拒绝：升级回用户。
        void this.unblockTask(parsed.taskId).catch((error: unknown) => {
          this.reportEscalation(
            `unblock 未能应用: ${(error as Error).message}（taskId=${parsed.taskId}）`,
          );
        });
        break;
      case "retry":
      case "reassign":
        void this.reassignTask(parsed.taskId).catch((error: unknown) => {
          this.reportEscalation(
            `reassign/retry 未能应用: ${(error as Error).message}（taskId=${parsed.taskId}）`,
          );
        });
        break;
      case "cancel":
        void this.cancelTask(parsed.taskId).catch((error: unknown) => {
          this.reportEscalation(
            `cancel 未能应用: ${(error as Error).message}（taskId=${parsed.taskId}）`,
          );
        });
        break;
      case "fail":
        /**
         * 人工裁决**拒绝**（如权限询问被拒）：阻塞中的任务判负（终态），不自动重跑——
         * 重跑只会再次触发同一询问（2026-12-19 GUI 实测悬挂缺陷）。
         */
        void this.failTaskAwaitingHumanDecision(
          parsed.taskId,
          parsed.reason ?? "人工裁决判负",
        ).catch((error: unknown) => {
          this.reportEscalation(
            `fail 未能应用: ${(error as Error).message}（taskId=${parsed.taskId}）`,
          );
        });
        break;
    }
  }

  getFeedbackTransport(): FeedbackTransportPort {
    return this.feedbackTransport;
  }

  private reportEscalation(message: string): void {
    void this.assistOptions.onReportToMain?.(
      buildSystemInstruction(
        this.assistOptions.missionId,
        message,
        `escalation:${this.assistOptions.missionId}:${Date.now()}`,
      ),
    );
  }
}

export function parseSchedulerInstruction(
  instructionText: string,
): SchedulerInstruction | null {
  try {
    const parsed = JSON.parse(instructionText) as Partial<SchedulerInstruction>;
    if (
      typeof parsed.action !== "string" ||
      !["unblock", "retry", "cancel", "reassign", "fail"].includes(parsed.action) ||
      typeof parsed.taskId !== "string" ||
      parsed.taskId.length === 0
    ) {
      return null;
    }
    return {
      action: parsed.action as SchedulerInstruction["action"],
      taskId: parsed.taskId,
      assignedAgentId: parsed.assignedAgentId,
      ...(typeof parsed.reason === "string" ? { reason: parsed.reason } : {}),
    };
  } catch {
    return null;
  }
}

export function buildSystemInstruction(
  missionId: string,
  instructionText: string,
  idempotencyKey: string,
): FeedbackMessage {
  return {
    protocolVersion: 1,
    messageId: `sys-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    source: {
      sourceType: "system",
      sourceIdentifier: missionId,
      componentName: "assist-scheduler",
    },
    recipientId: `main:${missionId}`,
    priority: "instruction",
    createdAtIso: new Date().toISOString(),
    idempotencyKey,
    payload: { kind: "instruction", instructionText },
  };
}
