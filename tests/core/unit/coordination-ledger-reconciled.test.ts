/**
 * 协调台账「人工对账确认」与「禁止自动重放」（2026-12-17）：
 *
 * - `needs-reconciliation` 的语义是「证据不足、禁止自动重放」，因此
 *   `listRecoverable` 必须只含 pending / failed——此前混入会导致启动补齐盲目重放；
 * - `markReconciled` 是 GUI「确认已核对」的唯一写入口：终态、幂等、
 *   只有 needs-reconciliation 允许转入（不伪造其他状态迁移）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CoordinationTaskApplicationLedger } from "../../../packages/core/src/orchestration/coordination-task-application-ledger.js";

let stateDirectory: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "ledger-reconciled-"));
});

afterEach(async () => {
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10 });
});

function buildLedger(): CoordinationTaskApplicationLedger {
  return new CoordinationTaskApplicationLedger({
    baseDirectory: stateDirectory,
    nowIso: () => "2026-12-17T00:00:00.000Z",
  });
}

describe("协调台账：禁止自动重放与人工对账终态", () => {
  it("① listRecoverable 只含 pending / failed（needs-reconciliation 不得被自动重放）", async () => {
    const ledger = buildLedger();
    await ledger.recordIntent({
      messageIdentifier: "m-pending",
      missionIdentifier: "mission-1",
      taskIdentifier: "T-1",
    });
    await ledger.recordIntent({
      messageIdentifier: "m-failed",
      missionIdentifier: "mission-1",
      taskIdentifier: "T-2",
    });
    await ledger.markFailed({ messageIdentifier: "m-failed", reason: "模拟失败" });
    await ledger.recordIntent({
      messageIdentifier: "m-review",
      missionIdentifier: "mission-1",
      taskIdentifier: "T-3",
    });
    await ledger.markNeedsReconciliation({
      messageIdentifier: "m-review",
      reason: "journal applied 无业务意图",
    });
    await ledger.recordIntent({
      messageIdentifier: "m-done",
      missionIdentifier: "mission-1",
      taskIdentifier: "T-4",
    });
    await ledger.markCompleted({ messageIdentifier: "m-done" });

    const recoverable = await ledger.listRecoverable();
    expect(recoverable.map((entry) => entry.messageIdentifier).sort()).toEqual([
      "m-failed",
      "m-pending",
    ]);
  });

  it("② listNeedsReconciliation 只含待对账条目（GUI 数据源）", async () => {
    const ledger = buildLedger();
    await ledger.recordIntent({
      messageIdentifier: "m-pending",
      missionIdentifier: "mission-1",
      taskIdentifier: null,
    });
    await ledger.recordIntent({
      messageIdentifier: "m-review",
      missionIdentifier: "mission-1",
      taskIdentifier: "T-3",
    });
    await ledger.markNeedsReconciliation({ messageIdentifier: "m-review", reason: "待对账" });

    const review = await ledger.listNeedsReconciliation();
    expect(review.map((entry) => entry.messageIdentifier)).toEqual(["m-review"]);
  });

  it("③ markReconciled：needs-reconciliation ⇒ reconciled 终态且不再可恢复；重复调用幂等", async () => {
    const ledger = buildLedger();
    await ledger.recordIntent({
      messageIdentifier: "m-review",
      missionIdentifier: "mission-1",
      taskIdentifier: "T-3",
    });
    await ledger.markNeedsReconciliation({ messageIdentifier: "m-review", reason: "待对账" });

    const first = await ledger.markReconciled({
      messageIdentifier: "m-review",
      reason: "GUI 人工核对",
    });
    expect(first.updated).toBe(true);
    const entry = (await ledger.readAll()).get("m-review");
    expect(entry?.status).toBe("reconciled");
    expect(entry?.reason).toBe("GUI 人工核对");
    /** 终态：既不提醒也不再进入补齐。 */
    expect(await ledger.listNeedsReconciliation()).toEqual([]);
    expect(await ledger.listRecoverable()).toEqual([]);

    const again = await ledger.markReconciled({
      messageIdentifier: "m-review",
      reason: "重复点击",
    });
    expect(again.updated).toBe(false);
    expect((await ledger.readAll()).get("m-review")?.status).toBe("reconciled");
  });

  it("④ markReconciled 不伪造状态迁移：pending/completed/未知标识一律不动", async () => {
    const ledger = buildLedger();
    await ledger.recordIntent({
      messageIdentifier: "m-pending",
      missionIdentifier: "mission-1",
      taskIdentifier: null,
    });
    await ledger.recordIntent({
      messageIdentifier: "m-done",
      missionIdentifier: "mission-1",
      taskIdentifier: null,
    });
    await ledger.markCompleted({ messageIdentifier: "m-done" });

    expect(
      (await ledger.markReconciled({ messageIdentifier: "m-pending", reason: "x" })).updated,
    ).toBe(false);
    expect(
      (await ledger.markReconciled({ messageIdentifier: "m-done", reason: "x" })).updated,
    ).toBe(false);
    expect(
      (await ledger.markReconciled({ messageIdentifier: "m-missing", reason: "x" })).updated,
    ).toBe(false);
    const all = await ledger.readAll();
    expect(all.get("m-pending")?.status).toBe("pending");
    expect(all.get("m-done")?.status).toBe("completed");
  });
});
