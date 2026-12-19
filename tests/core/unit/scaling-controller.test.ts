/**
 * 扩缩控制器决策器测试（SCALING_CONTROLLER_TASK_CARD §5）。
 *
 * 覆盖：先唤醒后新建、组上限、TTL 回收、双冷却防抖、空闲无动作。
 */
import { describe, expect, it } from "vitest";

import {
  evaluateScalingDecision,
  type ScalingSnapshot,
} from "../../../packages/core/src/orchestration/scaling-controller.js";

const MINUTE = 60_000;
const HOUR = 3_600_000;

function makeSnapshot(overrides: Partial<ScalingSnapshot> = {}): ScalingSnapshot {
  return {
    queueDepth: 0,
    oldestWaitingTaskAgeMilliseconds: null,
    sleepingAgents: [],
    runningSlotCount: 0,
    groupSize: 1,
    millisecondsSinceLastScaleUp: null,
    millisecondsSinceLastRecycle: null,
    ...overrides,
  };
}

describe("evaluateScalingDecision", () => {
  it("队列积压且无休眠同级：建议新建", () => {
    const decision = evaluateScalingDecision(
      makeSnapshot({
        queueDepth: 10,
        oldestWaitingTaskAgeMilliseconds: 2 * MINUTE,
        groupSize: 1,
      }),
    );
    expect(decision.action).toBe("create");
    expect(decision.targetAgentInstanceId).toBeNull();
  });

  it("队列积压且有休眠同级：先唤醒（休眠最久者优先），不新建", () => {
    const decision = evaluateScalingDecision(
      makeSnapshot({
        queueDepth: 10,
        oldestWaitingTaskAgeMilliseconds: 2 * MINUTE,
        groupSize: 3,
        sleepingAgents: [
          { agentInstanceId: "agent-short", sleepingForMilliseconds: MINUTE },
          { agentInstanceId: "agent-long", sleepingForMilliseconds: HOUR },
        ],
      }),
    );
    expect(decision.action).toBe("wake");
    expect(decision.targetAgentInstanceId).toBe("agent-long");
  });

  it("队列积压但组内达上限：不新建，积压由列表承接", () => {
    const decision = evaluateScalingDecision(
      makeSnapshot({
        queueDepth: 100,
        oldestWaitingTaskAgeMilliseconds: 10 * MINUTE,
        groupSize: 8,
      }),
    );
    expect(decision.action).toBe("none");
    expect(decision.reason).toContain("上限");
  });

  it("扩容冷却窗口内：不重复扩容", () => {
    const decision = evaluateScalingDecision(
      makeSnapshot({
        queueDepth: 10,
        oldestWaitingTaskAgeMilliseconds: 2 * MINUTE,
        groupSize: 1,
        millisecondsSinceLastScaleUp: 5_000,
      }),
    );
    expect(decision.action).toBe("none");
  });

  it("休眠超 TTL：回收最久休眠者", () => {
    const decision = evaluateScalingDecision(
      makeSnapshot({
        sleepingAgents: [
          { agentInstanceId: "agent-fresh", sleepingForMilliseconds: HOUR },
          {
            agentInstanceId: "agent-stale",
            sleepingForMilliseconds: 25 * HOUR,
          },
          {
            agentInstanceId: "agent-older",
            sleepingForMilliseconds: 48 * HOUR,
          },
        ],
        groupSize: 3,
      }),
    );
    expect(decision.action).toBe("recycle");
    expect(decision.targetAgentInstanceId).toBe("agent-older");
  });

  it("休眠未超 TTL：不回收", () => {
    const decision = evaluateScalingDecision(
      makeSnapshot({
        sleepingAgents: [
          { agentInstanceId: "agent-1", sleepingForMilliseconds: HOUR },
        ],
        groupSize: 1,
      }),
    );
    expect(decision.action).toBe("none");
  });

  it("回收冷却窗口内：不重复回收", () => {
    const decision = evaluateScalingDecision(
      makeSnapshot({
        sleepingAgents: [
          {
            agentInstanceId: "agent-stale",
            sleepingForMilliseconds: 48 * HOUR,
          },
        ],
        groupSize: 1,
        millisecondsSinceLastRecycle: MINUTE,
      }),
    );
    expect(decision.action).toBe("none");
  });

  it("队列积压与超 TTL 回收同时存在：扩容优先", () => {
    const decision = evaluateScalingDecision(
      makeSnapshot({
        queueDepth: 10,
        oldestWaitingTaskAgeMilliseconds: 2 * MINUTE,
        groupSize: 1,
        sleepingAgents: [
          {
            agentInstanceId: "agent-stale",
            sleepingForMilliseconds: 48 * HOUR,
          },
        ],
      }),
    );
    // 积压时休眠同级是扩容资源（唤醒），不是回收对象。
    expect(decision.action).toBe("wake");
    expect(decision.targetAgentInstanceId).toBe("agent-stale");
  });

  it("队列深度或等待龄期未达阈值：不扩容", () => {
    expect(
      evaluateScalingDecision(
        makeSnapshot({
          queueDepth: 2,
          oldestWaitingTaskAgeMilliseconds: 2 * MINUTE,
        }),
      ).action,
    ).toBe("none");
    expect(
      evaluateScalingDecision(
        makeSnapshot({
          queueDepth: 10,
          oldestWaitingTaskAgeMilliseconds: 1_000,
        }),
      ).action,
    ).toBe("none");
  });

  it("完全空闲：无动作", () => {
    const decision = evaluateScalingDecision(makeSnapshot());
    expect(decision.action).toBe("none");
  });
});
