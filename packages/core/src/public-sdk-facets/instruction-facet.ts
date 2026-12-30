/**
 * 指令窗口子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 抽出 resolveInstruction / recoverInterruptedInstructions（行为/签名/错误码逐字保留）。
 * 恢复提示词生成与任务提交仍由 facade 回调注入（它们属于历史/提交域）。
 */
import {
  evaluateInstructionDeadline,
  type InstructionDeadlineEvaluation,
} from "../orchestration/main-agent-deadline-supervisor.js";
import type { InstructionWindowStore } from "../orchestration/instruction-window-store.js";
import { RunHistoryStore } from "../orchestration/run-history-store.js";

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
  userInstructionCounter: number;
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

async acceptUserInstruction(input: {
    sessionId: string;
    instructionText: string;
    idempotencyKey: string;
    /** 指令 revision（修订绑定原指令；缺省 1）。 */
    instructionRevision?: number;
    /** 显式接收时间（缺省当前时间；供确定性判定与恢复对账使用）。 */
    nowIso?: string;
    /** 指令来源；默认 `user`。Agent 派生节点只能传 `agent`（层级 1 或以下，不能规避窗口计数）。 */
    sourceKind?: "user" | "agent";
  }): Promise<{
    instructionIdentifier: string;
    instructionRevision: number;
    admissionOutcome: "admitted" | "queued" | "duplicate-idempotent" | "idempotency-conflict";
    admittedAtIso: string;
    windowCapacity: number;
    activeInstructionCount: number;
    detail: string;
  }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    const instructionText = input.instructionText.trim();
    if (instructionText === "") {
      throw this.host.createPublicError("invalid-arguments", "指令文本为空，拒绝接收");
    }
    if (input.idempotencyKey.trim() === "") {
      throw this.host.createPublicError("invalid-arguments", "指令幂等键为空，拒绝接收");
    }
    const instructionRevision = input.instructionRevision ?? 1;
    const nowIso = input.nowIso ?? new Date().toISOString();
    this.host.userInstructionCounter += 1;
    const defaultIdentifier =
      "user-instruction-" + nowIso + "-" + String(this.host.userInstructionCounter);
    const store = await this.host.getInstructionWindowStore();
    const result = await store.admitInstruction({
      instructionIdentifier: defaultIdentifier,
      instructionRevision,
      sourceKind: input.sourceKind ?? "user",
      instructionText,
      idempotencyKey: input.idempotencyKey,
      nowIso,
    });
    const snapshot = await store.snapshot();
    const admittedRecord = [...snapshot.activeInstructions, ...snapshot.queuedInstructions].find(
      (record) => record.instructionIdentifier === result.instructionIdentifier,
    );
    return {
      instructionIdentifier: result.instructionIdentifier,
      instructionRevision,
      admissionOutcome: result.outcome,
      admittedAtIso: admittedRecord?.admittedAtIso ?? nowIso,
      windowCapacity: snapshot.windowCapacity,
      activeInstructionCount: snapshot.activeInstructions.length,
      detail: result.detail,
    };
  }

async evaluateInstructionHandlingDeadline(input: {
    sessionId: string;
    idempotencyKey: string;
    nowIso?: string;
    dispatchedAtIso?: string | null;
    isAwaitingClarification?: boolean;
    isAwaitingPermissionDecision?: boolean;
    isResting?: boolean;
    isExplicitUserStop?: boolean;
    hasLongRunningSubordinateTask?: boolean;
  }): Promise<InstructionDeadlineEvaluation & { admittedAtIso: string }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    const snapshot = await (await this.host.getInstructionWindowStore()).snapshot();
    const allRecords = [
      ...snapshot.activeInstructions,
      ...snapshot.queuedInstructions,
      ...snapshot.terminalInstructions,
    ];
    const record = allRecords.find(
      (candidate) => candidate.idempotencyKey === input.idempotencyKey,
    );
    if (record === undefined) {
      throw this.host.createPublicError(
        "unknown-instruction",
        "未知指令幂等键：拒绝评估（不得伪造一条指令）",
      );
    }
    const evaluation = evaluateInstructionDeadline({
      instructionIdentifier: record.instructionIdentifier,
      acceptedAtIso: record.admittedAtIso,
      nowIso: input.nowIso ?? new Date().toISOString(),
      ...(input.dispatchedAtIso === undefined ? {} : { dispatchedAtIso: input.dispatchedAtIso }),
      ...(input.isAwaitingClarification === undefined
        ? {}
        : { isAwaitingClarification: input.isAwaitingClarification }),
      ...(input.isAwaitingPermissionDecision === undefined
        ? {}
        : { isAwaitingPermissionDecision: input.isAwaitingPermissionDecision }),
      ...(input.isResting === undefined ? {} : { isResting: input.isResting }),
      ...(input.isExplicitUserStop === undefined
        ? {}
        : { isExplicitUserStop: input.isExplicitUserStop }),
      ...(input.hasLongRunningSubordinateTask === undefined
        ? {}
        : { hasLongRunningSubordinateTask: input.hasLongRunningSubordinateTask }),
    });
    return { ...evaluation, admittedAtIso: record.admittedAtIso };
  }

async buildInstructionRecoveryPrompt(record: {
    readonly instructionIdentifier: string;
    readonly instructionText: string;
    readonly missionIdentifier?: string | null;
  }): Promise<string> {
    const lines: string[] = [
      "[启动恢复] 请继续此前未完成的任务，不要从头重复已完成的步骤。",
      "",
      "原始要求：",
      record.instructionText,
    ];
    if (record.missionIdentifier) {
      const history = await new RunHistoryStore({ baseDirectory: this.host.stateDirectory! })
        .read(record.missionIdentifier)
        .catch(() => null);
      if (history?.kind === "valid") {
        const events = history.document.segments.flatMap((segment) => segment.events);
        const lastNote = [...events].reverse().find((event) => event.kind === "model-note");
        if (lastNote !== undefined) {
          const text = this.runHistoryPayloadText(lastNote.payloadJson).trim();
          if (text !== "") {
            lines.push("", "上次已产生的回复（可能被截断）：", text.slice(-4000));
          }
        }
        const toolEvents = events.filter(
          (event) => event.kind === "tool-call" || event.kind === "tool-failure",
        );
        if (toolEvents.length > 0) {
          lines.push("", "已发起的工具调用（按时间序，后面是结果）：");
          for (const event of toolEvents.slice(-8)) {
            const detail = this.runHistoryPayloadText(event.payloadJson).trim();
            lines.push("- " + event.kind + "：" + detail.slice(0, 800));
          }
        }
      }
    }
    lines.push(
      "",
      "要求：从中断处继续；已成功的工具不要重复执行；缺少授权或无法安全继续时明确说明，不要伪造结果。",
    );
    return lines.join(String.fromCharCode(10));
  }

runHistoryPayloadText(payloadJson: string): string {
    try {
      const payload = JSON.parse(payloadJson) as Record<string, unknown>;
      for (const key of ["text", "outputText", "failureReason", "summary", "detail"]) {
        const value = payload[key];
        if (typeof value === "string" && value !== "") return value;
      }
      return payloadJson;
    } catch {
      return payloadJson;
    }
  }
}

