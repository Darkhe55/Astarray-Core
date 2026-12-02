/**
 * 2026-12-03（B5/C6）：通用脚本调试循环。
 *
 * 只编排“执行 → 读取失败 → 修复 → 重跑”；修复动作由 Agent/调用方提供。
 * 不猜测错误、不内置包名，也不判断版本。
 */
export interface DebugAttemptRecord {
  readonly attempt: number;
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface DebugLoopResult {
  readonly status: "succeeded" | "exhausted";
  readonly attempts: ReadonlyArray<DebugAttemptRecord>;
}

export async function runScriptDebugLoop(input: {
  readonly execute: (attempt: number) => Promise<{ exitCode: number; stdout: string; stderr: string }>;
  readonly repair: (
    failure: DebugAttemptRecord,
    attempt: number,
  ) => Promise<void>;
  readonly maximumAttempts?: number;
}): Promise<DebugLoopResult> {
  const maximumAttempts = Math.max(1, input.maximumAttempts ?? 3);
  const attempts: DebugAttemptRecord[] = [];
  for (let attempt = 1; attempt <= maximumAttempts; attempt += 1) {
    const result = await input.execute(attempt);
    const record: DebugAttemptRecord = {
      attempt,
      exitCode: result.exitCode,
      stdout: result.stdout.slice(0, 20_000),
      stderr: result.stderr.slice(0, 20_000),
    };
    attempts.push(record);
    if (record.exitCode === 0) {
      return { status: "succeeded", attempts };
    }
    if (attempt < maximumAttempts) {
      await input.repair(record, attempt);
    }
  }
  return { status: "exhausted", attempts };
}
