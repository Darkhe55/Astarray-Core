/**
 * W3 / 用户决策（2026-12-01）：召回意图交接反例。
 */
import { describe, expect, it } from "vitest";

import {
  InMemoryRecallIntentStore,
  type RecallIntent,
} from "../../../packages/core/src/orchestration/in-memory-recall-intent-store.js";

function intent(overrides: Partial<RecallIntent> = {}): RecallIntent {
  return {
    agentInstanceIdentifier: "agent-1",
    missionTaskIdentifier: "T-1",
    nodeIdentifiers: ["node-a"],
    plannedAtIso: "2026-12-01T00:00:00.000Z",
    estimatedTokenCount: 10,
    budgetTokenCount: 200,
    ...overrides,
  };
}

describe("召回意图交接", () => {
  it("① 放入后可由同一 Agent+任务取走", () => {
    const store = new InMemoryRecallIntentStore();
    store.put(intent());
    expect(
      store.takeNext({ agentInstanceIdentifier: "agent-1", missionTaskIdentifier: "T-1" })
        ?.nodeIdentifiers,
    ).toEqual(["node-a"]);
  });

  it("② 一次性：取走后再取为 null（不会重复注入）", () => {
    const store = new InMemoryRecallIntentStore();
    store.put(intent());
    store.takeNext({ agentInstanceIdentifier: "agent-1", missionTaskIdentifier: "T-1" });
    expect(
      store.takeNext({ agentInstanceIdentifier: "agent-1", missionTaskIdentifier: "T-1" }),
    ).toBeNull();
  });

  it("③ Agent 隔离：别的 Agent 取不到", () => {
    const store = new InMemoryRecallIntentStore();
    store.put(intent());
    expect(
      store.takeNext({ agentInstanceIdentifier: "agent-2", missionTaskIdentifier: "T-1" }),
    ).toBeNull();
  });

  it("④ 任务隔离：别的任务取不到", () => {
    const store = new InMemoryRecallIntentStore();
    store.put(intent());
    expect(
      store.takeNext({ agentInstanceIdentifier: "agent-1", missionTaskIdentifier: "T-2" }),
    ).toBeNull();
  });

  it("⑤ 重复触发 ⇒ 以最新一次为准（不叠加）", () => {
    const store = new InMemoryRecallIntentStore();
    store.put(intent({ nodeIdentifiers: ["node-a"] }));
    store.put(intent({ nodeIdentifiers: ["node-b"] }));
    expect(
      store.peek({ agentInstanceIdentifier: "agent-1", missionTaskIdentifier: "T-1" })
        ?.nodeIdentifiers,
    ).toEqual(["node-b"]);
  });

  it("⑥ peek 不消耗；clear 后全部消失", () => {
    const store = new InMemoryRecallIntentStore();
    store.put(intent());
    expect(store.peek({ agentInstanceIdentifier: "agent-1", missionTaskIdentifier: "T-1" })).not.toBeNull();
    store.clear();
    expect(
      store.takeNext({ agentInstanceIdentifier: "agent-1", missionTaskIdentifier: "T-1" }),
    ).toBeNull();
  });
});
