/**
 * 指令窗口子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 抽出 resolveInstruction / recoverInterruptedInstructions（行为/签名/错误码逐字保留）。
 * 恢复提示词生成与任务提交仍由 facade 回调注入（它们属于历史/提交域）。
 */
import type { InstructionWindowStore } from "../orchestration/instruction-window-store.js";

export interface InstructionFacetHost {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  readonly stateDirectory: string | null;
  getInstructionWindowStore(): Promise<InstructionWindowStore>;
  readonly runtime: {
    readonly controller: {
      cancelMission(missionId: string): Promise<unknown>;
      queryMissionStatus(missionId: string): Promise<{ readonly summary?: { readonly status?: unknown } | null } | null | undefined>;
      resumeMission(missionId: string): Promise<unknown>;
    };
  };
  buildInstructionRecoveryPrompt(record: {
    readonly instructionIdentifier: string;
    readonly instructionText: string;
    readonly missionIdentifier?: string | null;
  }): Promise<string>;
  submitTask(input: {
    readonly sessionId: string;
    readonly taskIdentifier: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly idempotencyKey?: string;
  }): Promise<unknown>;
  createPublicError(errorCode: string, message: string): Error;
}

export class InstructionFacet {
  constructor(private readonly host: InstructionFacetHost) {}

async resolveInstruction(input: {
    readonly sessionId: string;
    readonly instructionIdentifier: string;
    readonly action: "continue" | "cancel";
  }): Promise<{ readonly status: "resumed" | "restarted" | "cancelled"; readonly detail: string }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const store = await this.host.getInstructionWindowStore();
    const record = await store.getInstruction(input.instructionIdentifier);
    if (record === null) {
      throw this.host.createPublicError("instruction-not-found", "指令不存在: " + input.instructionIdentifier);
    }
    if (["completed", "failed", "cancelled", "rejected", "handed-off"].includes(record.state)) {
      return { status: "cancelled", detail: "指令已是终态，无需处理。" };
    }
    if (input.action === "cancel") {
      if (record.missionIdentifier) {
        await this.host.runtime.controller
          .cancelMission(record.missionIdentifier)
          .catch(() => undefined);
      }
      await store.cancelInstruction(input.instructionIdentifier);
      return { status: "cancelled", detail: "已取消该指令并释放项目槽位。" };
    }
    if (record.missionIdentifier) {
      const status = await this.host.runtime.controller
        .queryMissionStatus(record.missionIdentifier)
        .catch(() => null);
      const missionStatus = String(status?.summary?.status ?? "");
      if (!["done", "cancelled", "failed"].includes(missionStatus)) {
        try {
          await this.host.runtime.controller.resumeMission(record.missionIdentifier);
          await store.markHeartbeat(input.instructionIdentifier);
          return { status: "resumed", detail: "已继续原 mission。" };
        } catch {
          // 不可续接：取消旧 mission 后带上下文重启。
        }
      }
      await this.host.runtime.controller
        .cancelMission(record.missionIdentifier)
        .catch(() => undefined);
    }
    const prompt = await this.host.buildInstructionRecoveryPrompt(record);
    await store.cancelInstruction(input.instructionIdentifier);
    await this.host.submitTask({
      sessionId: input.sessionId,
      taskIdentifier:
        "gui-recovery-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
      prompt,
      ...(record.projectIdentifier === null
        ? {}
        : { projectIdentifier: record.projectIdentifier }),
      idempotencyKey:
        "window-resolve:" + input.instructionIdentifier + ":" + Date.now().toString(36),
    });
    return { status: "restarted", detail: "已带上下文重新派发。" };
  }

async recoverInterruptedInstructions(input: {
    readonly sessionId: string;
    /** 每个项目最多恢复多少条（缺省交给指令窗口容量控制）。 */
    readonly maximumPerProject?: number;
  }): Promise<{
    readonly resumed: string[];
    readonly restarted: string[];
    readonly closed: string[];
    readonly failed: Array<{ readonly instructionIdentifier: string; readonly reason: string }>;
  }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    const report = {
      resumed: [] as string[],
      restarted: [] as string[],
      closed: [] as string[],
      failed: [] as Array<{ instructionIdentifier: string; reason: string }>,
    };
    if (this.host.stateDirectory === null) return report;
    const store = await this.host.getInstructionWindowStore();
    const takeover = await store.reconcileAfterRestart();
    const perProjectCount = new Map<string, number>();
    const limit = input.maximumPerProject ?? Number.POSITIVE_INFINITY;
    for (const record of takeover.records) {
      const projectKey = record.projectIdentifier ?? "";
      const used = perProjectCount.get(projectKey) ?? 0;
      if (used >= limit) {
        report.failed.push({
          instructionIdentifier: record.instructionIdentifier,
          reason: "超过该项目本次恢复上限",
        });
        continue;
      }
      try {
        if (record.missionIdentifier) {
          const status = await this.host.runtime.controller
            .queryMissionStatus(record.missionIdentifier)
            .catch(() => null);
          const missionStatus = String(status?.summary?.status ?? "");
          if (missionStatus === "done" || missionStatus === "cancelled" || missionStatus === "failed") {
            report.closed.push(record.instructionIdentifier);
            continue;
          }
          try {
            await this.host.runtime.controller.resumeMission(record.missionIdentifier);
            report.resumed.push(record.instructionIdentifier);
            perProjectCount.set(projectKey, used + 1);
            continue;
          } catch {
            // 不可直接续接：带上下文重新派发。
          }
        }
        const prompt = await this.host.buildInstructionRecoveryPrompt(record);
        await this.host.submitTask({
          sessionId: input.sessionId,
          taskIdentifier: "gui-recovery-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
          prompt,
          ...(record.projectIdentifier === null
            ? {}
            : { projectIdentifier: record.projectIdentifier }),
          idempotencyKey: "window-recovery:" + record.instructionIdentifier,
        });
        report.restarted.push(record.instructionIdentifier);
        perProjectCount.set(projectKey, used + 1);
      } catch (error) {
        report.failed.push({
          instructionIdentifier: record.instructionIdentifier,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return report;
  }
}

