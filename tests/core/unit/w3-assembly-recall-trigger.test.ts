/**
 * W3 / 用户决策（2026-12-01）：装配完成时自动回访触发（协调层）反例。
 */
import { describe, expect, it } from "vitest";

import {
  buildRecallCandidates,
  planAssemblyTimeRecall,
} from "../../../packages/core/src/orchestration/context-recall-assembly-trigger.js";
import { createDeterministicHistorySegmentLabeler } from "../../../packages/core/src/orchestration/history-segment-labeler.js";
import type { StoredSegmentLabels } from "../../../packages/core/src/orchestration/history-segment-label-store.js";

function record(segmentIdentifier: string, input: { labels?: string[]; direction?: boolean } = {}): StoredSegmentLabels {
  return {
    agentInstanceIdentifier: "agent-1",
    segmentIdentifier,
    labels: (input.labels ?? ["bugfix"]) as never,
    isDirectionDetermining: input.direction === true,
    rationale: [],
    recordedAtIso: "2026-12-01T00:00:00.000Z",
  };
}

function labelStore(records: StoredSegmentLabels[]) {
  return {
    listForAgent: async (agentInstanceIdentifier: string) =>
      records.filter((entry) => entry.agentInstanceIdentifier === agentInstanceIdentifier),
  };
}

function capsule(contextNodeIdentifier: string, segmentIdentifier: string, tokens = 10) {
  return {
    contextNodeIdentifier,
    segmentIdentifier,
    recordedAtIso: "2026-11-30T00:00:00.000Z",
    estimatedTokenCount: tokens,
  };
}

describe("装配完成时的自动回访触发", () => {
  it("① 没有标签记录的胶囊不参与召回（不用空标签碰运气）", async () => {
    const candidates = await buildRecallCandidates({
      agentInstanceIdentifier: "agent-1",
      capsules: [capsule("node-a", "session-unlabeled")],
      labelStore: labelStore([record("session-labeled")]),
    });
    expect(candidates).toEqual([]);
  });

  it("② 只读取本 Agent 的标签（Agent 隔离）", async () => {
    const candidates = await buildRecallCandidates({
      agentInstanceIdentifier: "agent-2",
      capsules: [capsule("node-a", "session-1")],
      labelStore: labelStore([record("session-1")]),
    });
    expect(candidates).toEqual([]);
  });

  it("③ 当前段落标签由标签器产出（修复类 ⇒ bugfix）", async () => {
    const result = await planAssemblyTimeRecall({
      segmentLabeler: createDeterministicHistorySegmentLabeler(),
      currentSegment: {
        segmentIdentifier: "session-current",
        agentInstanceIdentifier: "agent-1",
        segmentText: "修复回归缺陷",
        recordedAtIso: "2026-12-01T00:00:00.000Z",
      },
      capsules: [capsule("node-a", "session-1")],
      labelStore: labelStore([record("session-1", { labels: ["bugfix"] })]),
      alreadyInjectedNodeIdentifiers: [],
      modelContextTokenCount: 1000,
    });
    expect(result.currentSegmentLabels.labels).toContain("bugfix");
    expect(result.plan).toMatchObject({ kind: "recall", nodeIdentifiers: ["node-a"] });
  });

  it("④ 本次已装配的节点被剔除", async () => {
    const result = await planAssemblyTimeRecall({
      segmentLabeler: createDeterministicHistorySegmentLabeler(),
      currentSegment: {
        segmentIdentifier: "session-current",
        agentInstanceIdentifier: "agent-1",
        segmentText: "修复回归缺陷",
        recordedAtIso: "2026-12-01T00:00:00.000Z",
      },
      capsules: [capsule("node-a", "session-1")],
      labelStore: labelStore([record("session-1", { labels: ["bugfix"] })]),
      alreadyInjectedNodeIdentifiers: ["node-a"],
      modelContextTokenCount: 1000,
    });
    expect(result.plan).toEqual({ kind: "none", reason: "all-already-injected" });
  });

  it("⑤ 模型上下文未知 ⇒ fail-closed 不召回", async () => {
    const result = await planAssemblyTimeRecall({
      segmentLabeler: createDeterministicHistorySegmentLabeler(),
      currentSegment: {
        segmentIdentifier: "session-current",
        agentInstanceIdentifier: "agent-1",
        segmentText: "修复回归缺陷",
        recordedAtIso: "2026-12-01T00:00:00.000Z",
      },
      capsules: [capsule("node-a", "session-1")],
      labelStore: labelStore([record("session-1", { labels: ["bugfix"] })]),
      alreadyInjectedNodeIdentifiers: [],
      modelContextTokenCount: null,
    });
    expect(result.plan).toEqual({ kind: "none", reason: "model-context-unknown" });
  });

  it("⑥ 方向决策段优先，且受 20% 预算约束", async () => {
    const result = await planAssemblyTimeRecall({
      segmentLabeler: createDeterministicHistorySegmentLabeler(),
      currentSegment: {
        segmentIdentifier: "session-current",
        agentInstanceIdentifier: "agent-1",
        segmentText: "修复回归缺陷",
        recordedAtIso: "2026-12-01T00:00:00.000Z",
      },
      capsules: [
        capsule("node-recent", "session-1", 8),
        capsule("node-direction", "session-2", 8),
      ],
      labelStore: labelStore([
        record("session-1", { labels: ["bugfix"] }),
        record("session-2", { labels: ["bugfix"], direction: true }),
      ]),
      alreadyInjectedNodeIdentifiers: [],
      modelContextTokenCount: 100,
    });
    expect(result.plan).toMatchObject({
      kind: "recall",
      nodeIdentifiers: ["node-direction", "node-recent"],
      budgetTokenCount: 20,
    });
  });

  it("⑦ 候选数量与[有胶囊无标签]可观测", async () => {
    const result = await planAssemblyTimeRecall({
      segmentLabeler: createDeterministicHistorySegmentLabeler(),
      currentSegment: {
        segmentIdentifier: "session-current",
        agentInstanceIdentifier: "agent-1",
        segmentText: "文档整理",
        recordedAtIso: "2026-12-01T00:00:00.000Z",
      },
      capsules: [capsule("node-a", "session-1"), capsule("node-b", "session-unlabeled")],
      labelStore: labelStore([record("session-1", { labels: ["bugfix"] })]),
      alreadyInjectedNodeIdentifiers: [],
      modelContextTokenCount: 1000,
    });
    expect(result.candidateCount).toBe(1);
    expect(result.plan).toEqual({ kind: "none", reason: "no-matching-label" });
  });
});
