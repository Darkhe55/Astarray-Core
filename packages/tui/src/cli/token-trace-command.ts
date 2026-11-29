/**
 * TOKTRACE-01（2026-11-29）：`history token-traces` 只读 CLI。
 *
 * 回答"某工具失败后到它下一次成功，中途烧了多少 token"，供调试与优化：
 * - 只读两份既有持久数据：运行历史（工具成功/失败）+ 用量账目（每请求 token）；
 * - 纯关联逻辑在 `orchestration/tool-failure-token-trace.ts`（已单测）；
 * - 不恢复 mission、不调模型、不写文件。
 */
import { UsageLedgerStore } from "../../../core/src/orchestration/usage-ledger-store.js";
import { RunHistoryStore } from "../../../core/src/orchestration/run-history-store.js";
import {
  buildToolFailureTokenTraces,
  extractToolActivityEvents,
  type ToolFailureTokenTraceReport,
} from "../../../core/src/orchestration/tool-failure-token-trace.js";
import { EXIT_CODES, logToStderr, printJson } from "./json-output.js";

export interface TokenTracesCommandInput {
  readonly stateDirectory: string;
  readonly missionIdentifier: string;
  readonly isJsonOutput: boolean;
}

export type TokenTracesCommandResult = ToolFailureTokenTraceReport & {
  readonly status: "ok" | "absent" | "invalid";
  readonly reason: string | null;
};

/** 读取并关联（独立于门面；便于 CLI 与测试直接使用）。 */
export async function collectToolFailureTokenTraces(input: {
  readonly stateDirectory: string;
  readonly missionIdentifier: string;
}): Promise<TokenTracesCommandResult> {
  const history = await new RunHistoryStore({
    baseDirectory: input.stateDirectory,
  }).read(input.missionIdentifier);
  if (history.kind !== "valid") {
    return {
      traces: [],
      openWindowCount: 0,
      skippedEventCount: 0,
      status: history.kind,
      reason: history.reason,
    };
  }
  const extracted = extractToolActivityEvents(history.document);
  const entries = await new UsageLedgerStore({
    baseDirectory: input.stateDirectory,
  }).readAll();
  const report = buildToolFailureTokenTraces({
    toolEvents: extracted.events,
    usageObservations: entries.map((entry) => ({
      missionIdentifier: entry.missionIdentifier,
      inputTokenCount: entry.inputTokenCount,
      outputTokenCount: entry.outputTokenCount,
      observedAtIso: entry.recordedAtIso,
      requestIdentifier: entry.requestIdentifier,
    })),
  });
  return {
    ...report,
    skippedEventCount: report.skippedEventCount + extracted.skippedEventCount,
    status: "ok",
    reason: null,
  };
}

/** 执行 `history token-traces --mission <id>`。返回进程退出码。 */
export async function executeTokenTracesCommand(
  input: TokenTracesCommandInput,
): Promise<number> {
  let result: TokenTracesCommandResult;
  try {
    result = await collectToolFailureTokenTraces(input);
  } catch (error) {
    logToStderr(
      "读取工具失败 token 轨迹失败：" +
        (error instanceof Error ? error.message : String(error)),
    );
    return EXIT_CODES.FAILURE;
  }

  if (result.status !== "ok") {
    logToStderr(
      `无法读取 mission 运行历史（${result.status}）：${result.reason ?? "未知原因"}`,
    );
    return EXIT_CODES.FAILURE;
  }

  if (input.isJsonOutput) {
    printJson({
      missionIdentifier: input.missionIdentifier,
      status: result.status,
      reason: result.reason,
      openWindowCount: result.openWindowCount,
      skippedEventCount: result.skippedEventCount,
      traces: result.traces,
    });
    return EXIT_CODES.SUCCESS;
  }

  if (result.traces.length === 0) {
    process.stdout.write(
      "该 mission 没有已收口的「工具失败 → 下一次成功」窗口" +
        "（未收口窗口: " +
        String(result.openWindowCount) +
        "；跳过事件: " +
        String(result.skippedEventCount) +
        "）\n",
    );
    return EXIT_CODES.SUCCESS;
  }

  process.stdout.write(
    "工具失败 → 下一次成功 的 token 消耗（mission: " + input.missionIdentifier + "）\n",
  );
  for (const trace of result.traces) {
    const missing =
      trace.missingUsageRequestCount === 0
        ? ""
        : "；用量未知请求 " + String(trace.missingUsageRequestCount) + " 条（总额未补 0）";
    process.stdout.write(
      "- " +
        trace.toolName +
        "：失败 " +
        trace.failedAtIso +
        " → 成功 " +
        trace.resolvedAtIso +
        "（" +
        String(trace.durationMilliseconds ?? "未知") +
        " ms，失败 " +
        String(trace.failureCount) +
        " 次，请求 " +
        String(trace.providerRequestCount) +
        " 次）\n  输入 " +
        String(trace.inputTokenCount) +
        " / 输出 " +
        String(trace.outputTokenCount) +
        " = 总 " +
        String(trace.totalTokenCount) +
        missing +
        (trace.failureReason === null ? "" : "；原因: " + trace.failureReason) +
        "\n",
    );
  }
  if (result.openWindowCount > 0 || result.skippedEventCount > 0) {
    process.stdout.write(
      "未收口窗口: " +
        String(result.openWindowCount) +
        "；跳过事件: " +
        String(result.skippedEventCount) +
        "\n",
    );
  }
  return EXIT_CODES.SUCCESS;
}
