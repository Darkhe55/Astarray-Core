/**
 * Headless CLI JSON 输出与退出码约定（T11）。
 * --json 模式：stdout 只输出机器可解析结果；日志与警告写 stderr。
 */

import { sanitizeLogLine } from "../../../core/src/infra/log-line-safety.js";
import { redactSensitiveText } from "../../../core/src/orchestration/diagnostic-event-store.js";
import { sanitizeRunHistoryDisplayText } from "../../../core/src/orchestration/run-history-view.js";
import { stripAnsiControlSequences } from "../../../core/src/infra/ansi-sanitizer.js";

export const EXIT_CODES = {
  SUCCESS: 0,
  FAILURE: 1,
  USAGE_ERROR: 2,
} as const;

export function printJson(output: unknown): void {
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

/**
 * 诊断输出**唯一漏斗**（SEC-02 通道 14，2026-11-09）。
 *
 * 为什么在这里收口：CLI 的报错文本会拼进异常消息、子进程 stderr、工具输出，
 * 其中可能带**换行**（可伪造额外日志行）与**凭据**。此前这里原样写出 ⇒
 * 两条风险都直接落到终端/日志文件。
 *
 * 处理顺序：先脱敏（凭据），再安全化（换行注入 + 有界截断）。
 */
export function logToStderr(message: string): void {
  writeDiagnosticText(`astarray: ${message}`);
}

/**
 * 诊断文本的**唯一写出点**（不加 `astarray:` 前缀，保持既有输出形态）。
 *
 * 供原先直接 `process.stderr.write` 的调用点使用：行为等价，但统一经过
 * 脱敏 + 换行转义 + 有界截断。
 */
export function writeDiagnosticText(text: string): void {
  /**
   * 顺序：**去 ANSI → 脱敏 → 换行转义 + 截断**。
   *
   * 为什么要去 ANSI（SEC-02 通道 14 剩余项）：子进程 stderr 与工具输出可能带
   * 颜色/光标/清屏序列，直接写终端会**覆盖已显示的报错**（攻击者可让"失败"
   * 看起来像"成功"），落到日志文件则是不可读噪声。
   */
  const withoutAnsi = sanitizeRunHistoryDisplayText(text);
  const redactedMessage = redactSensitiveText(withoutAnsi);
  const sanitized = sanitizeLogLine(redactedMessage);
  process.stderr.write(`${sanitized.text}\n`);
}

export function failWith(
  error: Error,
  exitCode: number = EXIT_CODES.FAILURE,
): never {
  logToStderr(error.message);
  process.exit(exitCode);
}

/**
 * EXEC-01-04（2026-11-14）：**结构化诊断行**（JSONL）的唯一出口。
 *
 * 为什么必须放这里：SEC-02 通道 14 的静态守卫禁止 `cli/**` 里出现裸 `process.stderr.write(`，
 * 否则新增输出会绕开脱敏与换行转义。执行状态事件行走本函数 ⇒ 仍然只有这一个漏斗。
 *
 * 约定：`lineText` 必须是**已脱敏、且不含换行**的单行 JSON（由
 * `execution-status-jsonl.ts` 保证）；本函数只负责补一个换行并写出。
 */
export function writeStructuredDiagnosticLine(lineText: string): void {
  process.stderr.write(`${lineText}` + "\n");
}

/**
 * SENSITIVE-VIEW-01（2026-12-30）：**用户显式请求**揭示占位符原文时的唯一写出点。
 *
 * 为什么不能走 `logToStderr` / `writeDiagnosticText`：那两个漏斗会 `redactSensitiveText`
 * —— 原文本来就是凭据形状，脱敏后揭示等于没揭示（用户拿到的又是一个打码串）。
 *
 * 仍然保留的安全处理：**去 ANSI 控制序列**（避免原文里的控制序列伪造终端输出）。
 * 刻意**不做**截断与换行转义：截断会给出半个凭据、换行转义会改写原文，
 * 两者都会让"揭示出来的原文"不再是原文（如实性优先于日志美观）。
 *
 * 纪律：只在调用方**已确认用户显式请求**（`--reveal-secret`）时使用；其它诊断一律走漏斗。
 */
export function writeRevealedSecretText(text: string): void {
  process.stderr.write(`${stripAnsiControlSequences(text)}\n`);
}
