/**
 * WINDOW-RECOVERY-02 S1：指令窗口按项目独立计数与补位。
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { InstructionWindowStore } from "../../../packages/core/src/orchestration/instruction-window-store.js";

let baseDirectory = "";

beforeEach(() => {
  baseDirectory = mkdtempSync(path.join(tmpdir(), "astarray-window-project-"));
});

afterEach(() => {
  rmSync(baseDirectory, { recursive: true, force: true });
});

async function admit(
  store: InstructionWindowStore,
  projectIdentifier: string,
  name: string,
) {
  return store.admitInstruction({
    instructionIdentifier: "task-instruction:" + name,
    instructionRevision: 1,
    sourceKind: "user",
    instructionText: name,
    idempotencyKey: "task:session:" + name,
    projectIdentifier,
  });
}

describe("指令窗口：按项目独立计数", () => {
  it("项目 A 满不影响项目 B；A 释放只补 A 的队首", async () => {
    const store = new InstructionWindowStore({ baseDirectory, windowCapacity: 2 });
    expect((await admit(store, "project-a", "a1")).outcome).toBe("admitted");
    expect((await admit(store, "project-a", "a2")).outcome).toBe("admitted");
    expect((await admit(store, "project-a", "a3")).outcome).toBe("queued");

    expect((await admit(store, "project-b", "b1")).outcome).toBe("admitted");
    expect((await admit(store, "project-b", "b2")).outcome).toBe("admitted");
    expect((await admit(store, "project-b", "b3")).outcome).toBe("queued");

    const before = await store.snapshot();
    expect(before.activeInstructions.map((record) => record.projectIdentifier)).toEqual([
      "project-a",
      "project-a",
      "project-b",
      "project-b",
    ]);

    await store.submitReceipt({
      instructionIdentifier: "task-instruction:a1",
      instructionRevision: 1,
      receiptOutcome: "completed",
      taskIdentifiers: ["task-a1"],
      evidenceReferences: [],
      unresolvedQuestions: [],
    });

    const after = await store.snapshot();
    const states = new Map(
      after.activeInstructions.map((record) => [record.instructionIdentifier, record.state]),
    );
    expect(states.get("task-instruction:a3")).toBe("dispatched");
    expect(states.get("task-instruction:b3")).toBeUndefined();
    const queued = after.queuedInstructions.map((record) => record.instructionIdentifier);
    expect(queued).toEqual(["task-instruction:b3"]);
  });
});
