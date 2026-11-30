/**
 * COORD-05 05-05（2026-11-30，NEXT60 R16）：**决定写回后的步骤推进**。
 *
 * 缺口：门面 `applyUserDecision` 的 `advanceStep` 是 `async () => undefined` 空实现
 * ⇒ 决定写回后依赖该决定的步骤**不会被推进**（卡片"advanceStep 生产接线未做"）。
 * 本文件先红后绿。
 */
import { describe, expect, it, vi } from "vitest";

import { advanceDecisionStep } from "../../../packages/core/src/orchestration/decision-step-advance.js";

function port(outcome: { outcome: "accepted" | "refused"; reasonCode: string; reason: string }) {
  return {
    dispatchMissionTask: vi.fn(async () => outcome),
  };
}

describe("COORD-05 05-05：决定步骤推进", () => {
  it("① 派发被接受 ⇒ 正常返回（步骤真的进入调度）", async () => {
    const dispatch = port({ outcome: "accepted", reasonCode: "dispatched", reason: "已派发" });
    await expect(
      advanceDecisionStep(dispatch, { missionIdentifier: "m-1", stepIdentifier: "T-2" }),
    ).resolves.toBeUndefined();
    expect(dispatch.dispatchMissionTask).toHaveBeenCalledWith("m-1", "T-2");
  });

  it("② mission 未运行 ⇒ 延后推进（不报失败，也不声称已推进）", async () => {
    const dispatch = port({
      outcome: "refused",
      reasonCode: "mission-not-active",
      reason: "mission 不在本进程运行",
    });
    await expect(
      advanceDecisionStep(dispatch, { missionIdentifier: "m-1", stepIdentifier: "T-2" }),
    ).resolves.toBeUndefined();
  });

  it("②b 其他拒绝（如依赖未满足）⇒ 抛出明确错误", async () => {
    const dispatch = port({
      outcome: "refused",
      reasonCode: "dependencies-unmet",
      reason: "前置任务未完成",
    });
    await expect(
      advanceDecisionStep(dispatch, { missionIdentifier: "m-1", stepIdentifier: "T-2" }),
    ).rejects.toThrow(/advance-step-refused.*dependencies-unmet/);
  });

  it("③ 步骤已被推进（幂等）⇒ 仍按派发结果处理，不吞掉拒绝", async () => {
    const dispatch = port({
      outcome: "refused",
      reasonCode: "already-running",
      reason: "任务已在运行",
    });
    await expect(
      advanceDecisionStep(dispatch, { missionIdentifier: "m-1", stepIdentifier: "T-2" }),
    ).rejects.toThrow(/already-running/);
  });
});
