/**
 * COORD-05 05-05（2026-11-30，NEXT60 R16）：**决定写回后的步骤推进**（窄适配器）。
 *
 * 由来：门面 `applyUserDecision` 的 `advanceStep` 是空实现 ⇒ 决定写回后依赖它的步骤
 * 不会被推进。这里把"推进"定义为**真实调度派发**（`dispatchMissionTask`），并规定：
 * 派发被拒 ⇒ 抛出明确错误，**不把没推进报成已推进**。
 */
export interface DecisionStepDispatchPort {
  dispatchMissionTask(
    missionIdentifier: string,
    taskIdentifier: string,
  ): Promise<{
    readonly outcome: "accepted" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }>;
}

export async function advanceDecisionStep(
  port: DecisionStepDispatchPort,
  input: { missionIdentifier: string; stepIdentifier: string },
): Promise<void> {
  const outcome = await port.dispatchMissionTask(input.missionIdentifier, input.stepIdentifier);
  if (outcome.outcome === "accepted") return;
  /**
   * `mission-not-active`（mission 未在本进程运行）⇒ **延后推进**：
   * 答复已写回任务链，步骤保持 `waiting-on-decision`，mission 恢复后再派发；
   * 此时**不报失败**（否则"停机时答复"会被当成错误），但也**不声称已推进**。
   */
  if (outcome.reasonCode === "mission-not-active") return;
  throw new Error("advance-step-refused: " + outcome.reasonCode + ": " + outcome.reason);
}
