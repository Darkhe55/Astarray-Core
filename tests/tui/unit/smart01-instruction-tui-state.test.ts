/**
 * SMART-01（2026-11-30，NEXT60 R2）：**指令窗口终端视图**反例。
 *
 * 缺口来源（见 `docs/reports/STATUS_CARD_CONSISTENCY_2026-11-30.md`）：
 * 卡片引用 `tests/tui/unit/smart01-instruction-tui-state.test.ts` 但文件不存在；
 * 且 `instruction list` 的文本输出**不显示终态指令、也不提示响应期限超期**。
 *
 * 本文件先红后绿：先钉住期望行为（纯视图 + 渲染），再实现。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { executeInstructionListCommand } from "../../../packages/tui/src/cli/commands.js";

import {
  buildInstructionWindowView,
  renderInstructionWindowText,
} from "../../../packages/tui/src/cli/instruction-window-view.js";
import type { InstructionRecord, InstructionWindowSnapshot } from "../../../packages/core/src/orchestration/instruction-window-store.js";

function record(overrides: Partial<InstructionRecord> & { instructionIdentifier: string }): InstructionRecord {
  return {
    instructionRevision: 1,
    projectIdentifier: null,
    sourceKind: "user",
    instructionText: "示例指令",
    idempotencyKey: "key-" + overrides.instructionIdentifier,
    contentHash: "hash",
    state: "dispatched",
    admittedAtIso: "2026-11-30T00:00:00.000Z",
    updatedAtIso: "2026-11-30T00:00:00.000Z",
    linkedTaskIdentifiers: [],
    evidenceReferences: [],
    unresolvedQuestions: [],
    ...overrides,
  };
}

function snapshot(overrides: Partial<InstructionWindowSnapshot> = {}): InstructionWindowSnapshot {
  return {
    windowCapacity: 3,
    activeInstructions: [],
    queuedInstructions: [],
    terminalInstructions: [],
    ...overrides,
  };
}

const NOW = "2026-11-30T00:03:30.000Z";

describe("SMART-01：指令窗口终端视图", () => {
  it("① 空窗口：容量与 0 计数，且不虚报超期", () => {
    const view = buildInstructionWindowView({ snapshot: snapshot(), nowIso: NOW });
    expect(view.windowCapacity).toBe(3);
    expect(view.active).toHaveLength(0);
    expect(view.queued).toHaveLength(0);
    expect(view.terminal).toHaveLength(0);
    expect(view.overdueCount).toBe(0);
    const text = renderInstructionWindowText(view);
    expect(text).toContain("capacity: 3");
    expect(text).toContain("active: 0");
    expect(text).toContain("queued: 0");
    expect(text).toContain("terminal: 0");
  });

  it("② 活跃行包含状态、接收时间与文本；超过 3 分钟标记 OVERDUE", () => {
    const view = buildInstructionWindowView({
      snapshot: snapshot({
        activeInstructions: [
          record({ instructionIdentifier: "ins-1", instructionText: "先跑测试", admittedAtIso: "2026-11-30T00:00:30.000Z" }),
        ],
      }),
      nowIso: NOW,
    });
    expect(view.active[0]).toMatchObject({
      instructionIdentifier: "ins-1",
      deadlineStatus: "overdue",
      waitedMilliseconds: 180_000,
    });
    expect(view.overdueCount).toBe(1);
    const text = renderInstructionWindowText(view);
    expect(text).toContain("ins-1");
    expect(text).toContain("[OVERDUE]");
    expect(text).toContain("先跑测试");
  });

  it("③ 未超期 ⇒ within-deadline，且不出现 OVERDUE 标记", () => {
    const view = buildInstructionWindowView({
      snapshot: snapshot({
        activeInstructions: [
          record({ instructionIdentifier: "ins-2", admittedAtIso: "2026-11-30T00:03:00.000Z" }),
        ],
      }),
      nowIso: NOW,
    });
    expect(view.active[0]?.deadlineStatus).toBe("within-deadline");
    expect(view.overdueCount).toBe(0);
    expect(renderInstructionWindowText(view)).not.toContain("[OVERDUE]");
  });

  it("④ 终态指令必须展示（当前文本输出缺失这一区）", () => {
    const view = buildInstructionWindowView({
      snapshot: snapshot({
        terminalInstructions: [
          record({
            instructionIdentifier: "ins-0",
            state: "completed",
            instructionText: "已完成的旧指令",
            admittedAtIso: "2026-11-30T00:00:10.000Z",
          }),
        ],
      }),
      nowIso: NOW,
    });
    expect(view.terminal).toHaveLength(1);
    const text = renderInstructionWindowText(view);
    expect(text).toContain("terminal: 1");
    expect(text).toContain("ins-0");
    expect(text).toContain("已完成的旧指令");
  });

  it("⑤ 时钟不可解析 ⇒ 不谎报超期（unknown），且不崩", () => {
    const view = buildInstructionWindowView({
      snapshot: snapshot({
        activeInstructions: [record({ instructionIdentifier: "ins-3" })],
      }),
      nowIso: "not-a-timestamp",
    });
    expect(view.active[0]?.deadlineStatus).toBe("unknown");
    expect(view.active[0]?.waitedMilliseconds).toBeNull();
    expect(view.overdueCount).toBe(0);
    expect(renderInstructionWindowText(view)).not.toContain("[OVERDUE]");
  });

  it("⑥ 顺序稳定：活跃/排队保持输入顺序，终态按接收时间升序（不重排导致误导）", () => {
    const view = buildInstructionWindowView({
      snapshot: snapshot({
        activeInstructions: [
          record({ instructionIdentifier: "ins-b", admittedAtIso: "2026-11-30T00:01:00.000Z" }),
          record({ instructionIdentifier: "ins-a", admittedAtIso: "2026-11-30T00:02:00.000Z" }),
        ],
        queuedInstructions: [
          record({ instructionIdentifier: "ins-q2", state: "accepted" }),
          record({ instructionIdentifier: "ins-q1", state: "accepted" }),
        ],
        terminalInstructions: [
          record({ instructionIdentifier: "ins-t2", state: "completed", admittedAtIso: "2026-11-30T00:00:20.000Z" }),
          record({ instructionIdentifier: "ins-t1", state: "completed", admittedAtIso: "2026-11-30T00:00:10.000Z" }),
        ],
      }),
      nowIso: NOW,
    });
    expect(view.active.map((row) => row.instructionIdentifier)).toEqual(["ins-b", "ins-a"]);
    expect(view.queued.map((row) => row.instructionIdentifier)).toEqual(["ins-q2", "ins-q1"]);
    expect(view.terminal.map((row) => row.instructionIdentifier)).toEqual(["ins-t1", "ins-t2"]);
  });

  it("⑦ 自定义期限：期限 60s 时 90s 前接受的指令即超期", () => {
    const view = buildInstructionWindowView({
      snapshot: snapshot({
        activeInstructions: [record({ instructionIdentifier: "ins-4", admittedAtIso: "2026-11-30T00:02:00.000Z" })],
      }),
      nowIso: NOW,
      responseDeadlineMilliseconds: 60_000,
    });
    expect(view.responseDeadlineMilliseconds).toBe(60_000);
    expect(view.active[0]?.deadlineStatus).toBe("overdue");
    expect(renderInstructionWindowText(view)).toContain("deadline: 60000ms");
  });
});

describe("SMART-01：instruction list 接线", () => {
  it("⑧ 列表命令文本输出包含期限与终态区（证明已接新视图，而非旧实现）", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-instruction-view-"));
    const chunks: string[] = [];
    const writeSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(((chunk: string | Uint8Array) => {
        chunks.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8"));
        return true;
      }) as typeof process.stdout.write);
    try {
      const exitCode = await executeInstructionListCommand({
        stateDirectory,
        isJsonOutput: false,
        nowIso: NOW,
      });
      expect(exitCode).toBe(0);
      const output = chunks.join("");
      expect(output).toContain("(deadline: 180000ms)");
      expect(output).toContain("active: 0 (overdue: 0)");
      expect(output).toContain("terminal: 0");
    } finally {
      writeSpy.mockRestore();
      await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  });
});
