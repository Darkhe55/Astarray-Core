/**
 * 2026-12-02：指令窗口重启对账（防止槽位永久占满导致新消息只排队/被吞）。
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { InstructionWindowStore } from "../../../packages/core/src/orchestration/instruction-window-store.js";

let baseDirectory = "";

beforeEach(() => {
  baseDirectory = mkdtempSync(path.join(tmpdir(), "astarray-window-restart-"));
});

afterEach(() => {
  rmSync(baseDirectory, { recursive: true, force: true });
});

describe("指令窗口重启对账", () => {
  it("上个进程留下的 dispatched/queued 指令全部标记 failed，槽位重新可用", async () => {
    const first = new InstructionWindowStore({ baseDirectory, windowCapacity: 2 });
    for (let index = 0; index < 4; index += 1) {
      await first.admitInstruction({
        instructionIdentifier: "task-instruction:task-" + index,
        instructionRevision: 1,
        sourceKind: "user",
        instructionText: "消息 " + index,
        idempotencyKey: "task:session:task-" + index + ":hash",
      });
    }
    const before = await first.snapshot();
    expect(before.activeInstructions).toHaveLength(2);
    expect(before.queuedInstructions.length).toBeGreaterThan(0);

    // 模拟进程重启：新实例读取同一目录，启动时对账。
    const second = new InstructionWindowStore({ baseDirectory, windowCapacity: 2 });
    const result = await second.reconcileAfterRestart("2026-12-02T05:00:00.000Z");
    expect(result.releasedInstructionCount).toBeGreaterThan(0);
    const after = await second.snapshot();
    expect(after.activeInstructions).toHaveLength(0);
    expect(after.queuedInstructions).toHaveLength(0);
    expect(after.terminalInstructions.every((record) => record.state === "failed")).toBe(true);

    const admitted = await second.admitInstruction({
      instructionIdentifier: "task-instruction:task-new",
      instructionRevision: 1,
      sourceKind: "user",
      instructionText: "新消息",
      idempotencyKey: "task:session:task-new:hash",
    });
    expect(admitted.outcome).toBe("admitted");
  });
});
