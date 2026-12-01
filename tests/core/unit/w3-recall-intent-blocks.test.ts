/**
 * W3 / 用户决策（2026-12-01）：召回意图 ↔ 胶囊内容适配反例。
 */
import { describe, expect, it } from "vitest";

import {
  buildRecalledBlocksForNodes,
  intentFromPlan,
  renderCapsuleRecallText,
} from "../../../packages/core/src/orchestration/context-recall-intent-blocks.js";
import type { ContextClosureCapsule } from "../../../packages/core/src/orchestration/context-closure-schemas.js";

function capsule(node: string, overrides: Partial<ContextClosureCapsule> = {}): ContextClosureCapsule {
  return {
    schemaVersion: 1,
    capsuleIdentifier: `capsule-${node}`,
    contextNodeIdentifier: node,
    agentInstanceId: "agent-1",
    missionId: "m-1",
    contextGraphRevision: 3,
    finalDecisionSummary: `决定 ${node}`,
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

describe("召回意图 ↔ 胶囊", () => {
  it("① 注入顺序与意图一致（不按胶囊数组顺序）", () => {
    const blocks = buildRecalledBlocksForNodes({
      nodeIdentifiers: ["node-b", "node-a"],
      capsules: [capsule("node-a"), capsule("node-b")],
    });
    expect(blocks.map((block) => block.contextNodeIdentifier)).toEqual(["node-b", "node-a"]);
  });

  it("② 找不到胶囊的节点被跳过（不编造内容）", () => {
    const blocks = buildRecalledBlocksForNodes({
      nodeIdentifiers: ["node-a", "node-missing"],
      capsules: [capsule("node-a")],
    });
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.contextNodeIdentifier).toBe("node-a");
  });

  it("③ 源 revision 取胶囊的上下文图 revision", () => {
    const blocks = buildRecalledBlocksForNodes({
      nodeIdentifiers: ["node-a"],
      capsules: [capsule("node-a", { contextGraphRevision: 7 })],
    });
    expect(blocks[0]).toMatchObject({ sourceRevision: 7 });
  });

  it("④ 文本含决定摘要与输入/产出（紧凑，不展开历史）", () => {
    const text = renderCapsuleRecallText(
      capsule("node-a", { inputSummary: "读配置", outputSummary: "写报告" }),
    );
    expect(text).toContain("决定 node-a");
    expect(text).toContain("输入：读配置");
    expect(text).toContain("产出：写报告");
    expect(text.length).toBeLessThan(500);
  });

  it("⑤ 同节点重复出现只注入一次", () => {
    const blocks = buildRecalledBlocksForNodes({
      nodeIdentifiers: ["node-a", "node-a"],
      capsules: [capsule("node-a")],
    });
    expect(blocks).toHaveLength(1);
  });

  it("⑥ 非召回计划 ⇒ 不产生意图（避免空意图覆盖）", () => {
    expect(
      intentFromPlan({
        agentInstanceIdentifier: "agent-1",
        missionTaskIdentifier: "T-1",
        plan: { kind: "none", reason: "no-matching-label" },
        nowIso: "2026-12-01T00:00:00.000Z",
      }),
    ).toBeNull();
  });

  it("⑦ 召回计划 ⇒ 意图携带节点顺序、预算与实际用量", () => {
    const intent = intentFromPlan({
      agentInstanceIdentifier: "agent-1",
      missionTaskIdentifier: "T-1",
      plan: {
        kind: "recall",
        nodeIdentifiers: ["node-a", "node-b"],
        selected: [],
        usedTokenCount: 12,
        budgetTokenCount: 40,
      },
      nowIso: "2026-12-01T00:00:00.000Z",
    });
    expect(intent).toMatchObject({
      nodeIdentifiers: ["node-a", "node-b"],
      estimatedTokenCount: 12,
      budgetTokenCount: 40,
      plannedAtIso: "2026-12-01T00:00:00.000Z",
    });
  });
});
