/**
 * WINDOW-RECOVERY-02：启动恢复会重新派发遗留 prompt，而不是静默标失败。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { InstructionWindowStore } from "../../../packages/core/src/orchestration/instruction-window-store.js";

let stateDirectory = "";

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-window-recovery-"));
});

afterEach(async () => {
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("启动恢复：遗留指令", () => {
  it("把上个进程的 prompt 重新派发，并按项目上限截断", async () => {
    const store = new InstructionWindowStore({ baseDirectory: stateDirectory, windowCapacity: 2 });
    await store.admitInstruction({
      instructionIdentifier: "task-instruction:old-1",
      instructionRevision: 1,
      sourceKind: "user",
      instructionText: "帮我把上次没做完的文档继续写完",
      idempotencyKey: "task:old-session:old-1:hash",
      projectIdentifier: "project-a",
    });
    await store.admitInstruction({
      instructionIdentifier: "task-instruction:old-2",
      instructionRevision: 1,
      sourceKind: "user",
      instructionText: "项目 A 的第二条",
      idempotencyKey: "task:old-session:old-2:hash",
      projectIdentifier: "project-a",
    });

    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      facade.createSession({ sessionId: "session-recovery", mode: "assist" });
      const report = await facade.recoverInterruptedInstructions({
        sessionId: "session-recovery",
        maximumPerProject: 1,
      });
      expect(report.restarted).toHaveLength(1);
      expect(report.failed.some((entry) => entry.reason.includes("恢复上限"))).toBe(true);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("用户取消 stuck/排队指令后释放项目槽位", async () => {
    const store = new InstructionWindowStore({ baseDirectory: stateDirectory, windowCapacity: 1 });
    await store.admitInstruction({
      instructionIdentifier: "task-instruction:stuck-1",
      instructionRevision: 1,
      sourceKind: "user",
      instructionText: "卡住的任务",
      idempotencyKey: "task:old:stuck-1",
      projectIdentifier: "project-stuck",
    });
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      facade.createSession({ sessionId: "session-cancel", mode: "assist" });
      const result = await facade.resolveInstruction({
        sessionId: "session-cancel",
        instructionIdentifier: "task-instruction:stuck-1",
        action: "cancel",
      });
      expect(result.status).toBe("cancelled");
      const snapshot = await new InstructionWindowStore({ baseDirectory: stateDirectory }).snapshot();
      expect(snapshot.activeInstructions).toHaveLength(0);
      expect(
        snapshot.terminalInstructions.find(
          (record) => record.instructionIdentifier === "task-instruction:stuck-1",
        )?.state,
      ).toBe("cancelled");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});