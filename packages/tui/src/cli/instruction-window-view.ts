/**
 * SMART-01（2026-11-30）：指令窗口的**终端视图**（纯函数）。
 *
 * 存在理由（见 `docs/reports/STATUS_CARD_CONSISTENCY_2026-11-30.md`）：
 * `instruction list` 的文本输出此前**不显示终态指令、也不提示响应期限超期**，
 * 用户无法从终端判断"主 Agent 是否已超过三分钟未响应"。
 *
 * 纪律：
 * - 纯视图：不读写存储、不推导业务状态，只做展示映射；
 * - **不谎报**：时钟不可解析时标 `unknown`，不把未知当超期或正常；
 * - 顺序稳定：活跃/排队保持存储返回顺序，终态按接收时间升序（便于对账）。
 */
import type {
  InstructionRecord,
  InstructionWindowSnapshot,
} from "../../../core/src/orchestration/instruction-window-store.js";

/** 主 Agent 响应期限（卡片 §6：三分钟）。 */
export const DEFAULT_INSTRUCTION_RESPONSE_DEADLINE_MILLISECONDS = 180_000;

export type InstructionDeadlineStatus = "within-deadline" | "overdue" | "unknown";

export interface InstructionWindowViewRow {
  instructionIdentifier: string;
  state: string;
  instructionText: string;
  admittedAtIso: string;
  /** 已等待毫秒；时钟不可解析时为 null（未知，不猜）。 */
  waitedMilliseconds: number | null;
  deadlineStatus: InstructionDeadlineStatus;
}

export interface InstructionWindowView {
  windowCapacity: number;
  responseDeadlineMilliseconds: number;
  active: InstructionWindowViewRow[];
  queued: InstructionWindowViewRow[];
  terminal: InstructionWindowViewRow[];
  /** 活跃区中已超期的条数（用于一行摘要）。 */
  overdueCount: number;
}

function toRow(
  record: InstructionRecord,
  nowMilliseconds: number | null,
  deadlineMilliseconds: number,
): InstructionWindowViewRow {
  const admittedMilliseconds =
    record.admittedAtIso.trim() === "" ? Number.NaN : Date.parse(record.admittedAtIso);
  let waitedMilliseconds: number | null = null;
  let deadlineStatus: InstructionDeadlineStatus = "unknown";
  if (nowMilliseconds !== null && Number.isFinite(admittedMilliseconds)) {
    waitedMilliseconds = Math.max(0, nowMilliseconds - admittedMilliseconds);
    deadlineStatus =
      waitedMilliseconds >= deadlineMilliseconds ? "overdue" : "within-deadline";
  }
  return {
    instructionIdentifier: record.instructionIdentifier,
    state: record.state,
    instructionText: record.instructionText,
    admittedAtIso: record.admittedAtIso,
    waitedMilliseconds,
    deadlineStatus,
  };
}

export function buildInstructionWindowView(input: {
  snapshot: InstructionWindowSnapshot;
  nowIso: string;
  responseDeadlineMilliseconds?: number;
}): InstructionWindowView {
  const deadlineMilliseconds =
    input.responseDeadlineMilliseconds ??
    DEFAULT_INSTRUCTION_RESPONSE_DEADLINE_MILLISECONDS;
  const parsedNow = Date.parse(input.nowIso);
  const nowMilliseconds = Number.isFinite(parsedNow) ? parsedNow : null;

  const active = input.snapshot.activeInstructions.map((record) =>
    toRow(record, nowMilliseconds, deadlineMilliseconds),
  );
  const queued = input.snapshot.queuedInstructions.map((record) =>
    toRow(record, nowMilliseconds, deadlineMilliseconds),
  );
  const terminal = input.snapshot.terminalInstructions
    .map((record) => toRow(record, nowMilliseconds, deadlineMilliseconds))
    .sort((left, right) => left.admittedAtIso.localeCompare(right.admittedAtIso));

  return {
    windowCapacity: input.snapshot.windowCapacity,
    responseDeadlineMilliseconds: deadlineMilliseconds,
    active,
    queued,
    terminal,
    overdueCount: active.filter((row) => row.deadlineStatus === "overdue").length,
  };
}

function describeRow(row: InstructionWindowViewRow): string {
  const waited =
    row.waitedMilliseconds === null ? "waited=unknown" : "waited=" + String(Math.round(row.waitedMilliseconds / 1000)) + "s";
  const overdueMarker = row.deadlineStatus === "overdue" ? " [OVERDUE]" : "";
  return (
    "  " +
    row.instructionIdentifier +
    " [" +
    row.state +
    "] " +
    row.admittedAtIso +
    " " +
    waited +
    overdueMarker +
    " " +
    row.instructionText
  );
}

/** 终端文本渲染：容量/期限、三区计数、逐行明细；无条目时不输出空行块。 */
export function renderInstructionWindowText(view: InstructionWindowView): string {
  const lines: string[] = [
    "capacity: " +
      String(view.windowCapacity) +
      " (deadline: " +
      String(view.responseDeadlineMilliseconds) +
      "ms)",
    "active: " + String(view.active.length) + " (overdue: " + String(view.overdueCount) + ")",
    ...view.active.map(describeRow),
    "queued: " + String(view.queued.length),
    ...view.queued.map(describeRow),
    "terminal: " + String(view.terminal.length),
    ...view.terminal.map(describeRow),
  ];
  return lines.join("\n") + "\n";
}
