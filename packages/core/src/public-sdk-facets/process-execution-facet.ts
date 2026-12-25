/**
 * 进程执行状态/取消子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 queryProcessExecution / cancelProcessExecution（行为/签名逐字保留）。
 * 状态变化观察即发布（emitExecutionStatusIfChanged），错误映射由 facade 注入。
 */
import type { ProcessExecutionController } from "../execution/process-execution-controller.js";
import type { PublicAstarrayEvent } from "../public-sdk-types.js";
import { redactSensitiveText } from "../orchestration/diagnostic-event-store.js";

export interface ProcessExecutionFacetHost {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  readonly lastEmittedExecutionStatuses: Map<string, string>;
  emit(event: PublicAstarrayEvent): void;
  nextSessionEventRevision(sessionId: string): number;
  nextEventIdempotencyId(): string;
  toProcessExecutionPublicError(error: unknown): Error;
  readonly runtime: {
    readonly processExecutionController: ProcessExecutionController;
    readonly mainAgentInstanceId: string;
  };
}

export class ProcessExecutionFacet {
  constructor(private readonly host: ProcessExecutionFacetHost) {}

async queryProcessExecution(input: {
    sessionId: string;
    executionId: string;
  }): Promise<{
    executionId: string;
    status: string;
    exitCode: number | null;
    failureReason: string | null;
    environmentIdentifier: string;
    queuedAtIso: string;
    startedAtIso: string | null;
    finishedAtIso: string | null;
    /** EXEC-01-03：终止原因分类（`null` = 尚未终止）。 */
    terminationKind: string | null;
  }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    try {
      const status = await this.host.runtime.processExecutionController.readStatus({
        requestingAgentInstanceIdentifier: this.host.runtime.mainAgentInstanceId,
        executionId: input.executionId,
      });
      /**
       * EXEC-01-04：**观察即发布**。状态变化（含终态）在查询时对外发一条脱敏事件。
       *
       * 为什么在查询时发：SDK 没有执行生命周期钩子，而调用方是通过轮询观察状态的；
       * 以"上次已发布状态"为基线，只在**真的变化**时发，避免每次轮询重复投递。
       */
      this.emitExecutionStatusIfChanged({
        sessionId: input.sessionId,
        executionId: status.executionId,
        status: status.status,
        exitCode: status.exitCode,
        failureReason: status.failureReason,
        terminationKind: status.terminationKind,
      });
      return {
        executionId: status.executionId,
        status: status.status,
        exitCode: status.exitCode,
        failureReason: status.failureReason,
        environmentIdentifier: status.environmentIdentifier,
        queuedAtIso: status.queuedAtIso,
        startedAtIso: status.startedAtIso,
        finishedAtIso: status.finishedAtIso,
        terminationKind: status.terminationKind,
      };
    } catch (error) {
      throw this.host.toProcessExecutionPublicError(error);
    }
  }

async cancelProcessExecution(input: {
    sessionId: string;
    executionId: string;
    reason: string;
  }): Promise<{ executionId: string; status: string; failureReason: string | null }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    try {
      const status = await this.host.runtime.processExecutionController.cancel({
        requestingAgentInstanceIdentifier: this.host.runtime.mainAgentInstanceId,
        executionId: input.executionId,
        reason: input.reason,
      });
      this.emitExecutionStatusIfChanged({
        sessionId: input.sessionId,
        executionId: status.executionId,
        status: status.status,
        exitCode: status.exitCode,
        failureReason: status.failureReason,
        terminationKind: status.terminationKind,
      });
      return {
        executionId: status.executionId,
        status: status.status,
        failureReason: status.failureReason,
      };
    } catch (error) {
      throw this.host.toProcessExecutionPublicError(error);
    }
  }

async readProcessExecutionOutput(input: {
    sessionId: string;
    executionId: string;
    stream: "stdout" | "stderr";
    fromCursorBytes: number;
    maximumBytes?: number;
  }): Promise<{
    stream: "stdout" | "stderr";
    outputText: string;
    nextCursorBytes: number;
    isTruncated: boolean;
  }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    try {
      const output = await this.host.runtime.processExecutionController.readOutput({
        requestingAgentInstanceIdentifier: this.host.runtime.mainAgentInstanceId,
        executionId: input.executionId,
        stream: input.stream,
        fromCursorBytes: input.fromCursorBytes,
        ...(input.maximumBytes === undefined ? {} : { maximumBytes: input.maximumBytes }),
      });
      return {
        stream: output.stream,
        outputText: redactSensitiveText(output.text),
        nextCursorBytes: output.nextCursorBytes,
        isTruncated: output.isTruncated,
      };
    } catch (error) {
      throw this.host.toProcessExecutionPublicError(error);
    }
  }

emitExecutionStatusIfChanged(input: {
    sessionId: string;
    executionId: string;
    status: string;
    exitCode: number | null;
    failureReason: string | null;
    terminationKind: string | null;
  }): void {
    const previousStatus = this.host.lastEmittedExecutionStatuses.get(input.executionId);
    if (previousStatus === input.status) return;
    this.host.lastEmittedExecutionStatuses.set(input.executionId, input.status);
    this.host.emit({
      eventType: "execution-status",
      executionId: input.executionId,
      status: input.status,
      exitCode: input.exitCode,
      failureReason:
        input.failureReason === null ? null : redactSensitiveText(input.failureReason),
      terminationKind: input.terminationKind,
      revision: this.host.nextSessionEventRevision(input.sessionId),
      idempotencyId: this.host.nextEventIdempotencyId(),
    });
  }
}
