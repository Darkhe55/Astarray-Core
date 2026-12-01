/**
 * W3 / 用户决策（2026-12-01）：运行时召回协调器反例。
 */
import { describe, expect, it, vi } from "vitest";

import {
  capsuleSegmentIdentifier,
  estimateCapsuleTokenCount,
  planNextRecallIntent,
} from "../../../packages/core/src/orchestration/context-recall-runtime-coordinator.js";
import { createDeterministicHistorySegmentLabeler } from "../../../packages/core/src/orchestration/history-segment-labeler.js";
import type { ContextClosureCapsule } from "../../../packages/core/src/orchestration/context-closure-schemas.js";
import type { StoredSegmentLabels } from "../../../packages/core/src/orchestration/history-segment-label-store.js";

function capsule(node: string, overrides: Partial<ContextClosureCapsule> = {}): ContextClosureCapsule {
  return {
    schemaVersion: 1,
    capsuleIdentifier: `capsule-${node}`,
    contextNodeIdentifier: node,
    agentInstanceId: "agent-1",
    missionId: "m-1",
    contextGraphRevision: 2,
    finalDecisionSummary: "修复回归缺陷并补充测试",
    promotedGlobalDecisionIdentifiers: [],
    inputSummary: "",
    outputSummary: "",
    verificationState: "verified",
    artifactOrCommitReferences: [],
    testEvidenceReferences: [],
    informationSource: "runtime",
    contentHash: "hash",
    unresolvedItems: [],
    reopenCondition: "无",
    createdAtIso: "2026-12-01T00:00:00.000Z",
    ...overrides,
  } as ContextClosureCapsule;
}

function makeLabelStore(initial: StoredSegmentLabels[] = []) {
  const records = [...initial];
  const upserts: StoredSegmentLabels[] = [];
  return {
    records,
    upserts,
    listForAgent: vi.fn(async (agentInstanceIdentifier: string) =>
      records.filter((record) => record.agentInstanceIdentifier === agentInstanceIdentifier),
    ),
    upsert: vi.fn(async (input: {
      agentInstanceIdentifier: string;
      labels: StoredSegmentLabels;
      recordedAtIso: string;
    }) => {
      const record = {
        ...input.labels,
        agentInstanceIdentifier: input.agentInstanceIdentifier,
      };
      records.push(record);
      upserts.push(record);
      return { upserted: true };
    }),
  } as unknown as {
    records: StoredSegmentLabels[];
    upserts: StoredSegmentLabels[];
    listForAgent: ReturnType<typeof vi.fn>;
    upsert: ReturnType<typeof vi.fn>;
  };
}

const base = {
  agentInstanceIdentifier: "agent-1",
  missionTaskIdentifier: "T-1",
  taskDescriptionText: "修复回归缺陷",
  segmentLabeler: createDeterministicHistorySegmentLabeler(),
  alreadyInjectedNodeIdentifiers: [] as string[],
  modelContextTokenCount: 1000,
  nowIso: "2026-12-01T01:00:00.000Z",
};

describe("运行时召回协调器", () => {
  it("① 没有胶囊 ⇒ 不产生意图", async () => {
    const labelStore = makeLabelStore();
    expect(await planNextRecallIntent({ ...base, capsules: [], labelStore } as never)).toBeNull();
  });

  it("② 无标签的胶囊段落被即时打标签并持久化（幂等）", async () => {
    const labelStore = makeLabelStore();
    await planNextRecallIntent({ ...base, capsules: [capsule("node-a")], labelStore } as never);
    expect(labelStore.upserts.length).toBeGreaterThan(0);
    expect(labelStore.records.some((record) => record.segmentIdentifier === "m-1")).toBe(true);
  });

  it("③ 已装配节点被剔除 ⇒ 不产生意图", async () => {
    const labelStore = makeLabelStore();
    const intent = await planNextRecallIntent({
      ...base,
      capsules: [capsule("node-a")],
      alreadyInjectedNodeIdentifiers: ["node-a"],
      labelStore,
    } as never);
    expect(intent).toBeNull();
  });

  it("④ 同标签且有预算 ⇒ 意图包含该节点，预算来自 20% 上下文", async () => {
    const labelStore = makeLabelStore();
    const intent = await planNextRecallIntent({ ...base, capsules: [capsule("node-a")], labelStore } as never);
    expect(intent).toMatchObject({
      agentInstanceIdentifier: "agent-1",
      missionTaskIdentifier: "T-1",
      nodeIdentifiers: ["node-a"],
      budgetTokenCount: 200,
    });
  });

  it("⑤ 模型上下文未知 ⇒ fail-closed（不产生意图）", async () => {
    const labelStore = makeLabelStore();
    expect(
      await planNextRecallIntent({
        ...base,
        modelContextTokenCount: null,
        capsules: [capsule("node-a")],
        labelStore,
      } as never),
    ).toBeNull();
  });

  it("⑥ 段落标识与 token 估算口径可解释", () => {
    expect(capsuleSegmentIdentifier(capsule("node-a"))).toBe("m-1");
    expect(
      capsuleSegmentIdentifier(capsule("node-a", { sourceTaskIdentifier: "T-9" })),
    ).toBe("T-9");
    expect(estimateCapsuleTokenCount(capsule("node-a"))).toBeGreaterThan(0);
  });
});
