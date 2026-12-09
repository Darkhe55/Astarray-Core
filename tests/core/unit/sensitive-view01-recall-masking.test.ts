/**
 * SENSITIVE-VIEW-01（2026-12-09）：回访结果从"命中即丢弃"改为"打码 + 保险库"。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ContextClosureCapsuleStore } from "../../../packages/core/src/orchestration/context-closure-capsule-store.js";
import { ContextRecallController } from "../../../packages/core/src/orchestration/context-recall-controller.js";
import { SensitivePlaceholderVault } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
let root: string;
let capsuleStore: ContextClosureCapsuleStore;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-recall-mask-"));
  capsuleStore = new ContextClosureCapsuleStore({ baseDirectory: root });
  await capsuleStore.createCapsule({
    capsuleIdentifier: "capsule-node-1-1",
    ownerAgentInstanceId: "agent-a",
    contextNodeIdentifier: "node-1",
    missionId: "mission-1",
    contextGraphRevision: 1,
    finalDecisionSummary: `关闭结论包含令牌 ${TOKEN}`,
    inputSummary: "输入摘要",
    outputSummary: "输出摘要",
    verificationState: "accepted-closed",
    artifactOrCommitReferences: ["commit:abc"],
    testEvidenceReferences: ["npm run check"],
    informationSource: { sourceType: "user", userId: "u-1" },
    unresolvedItems: [],
    reopenCondition: "人工否决",
  });
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function controller(maskingVault: SensitivePlaceholderVault | null) {
  return new ContextRecallController({
    capsuleStore,
    nowMilliseconds: () => 1_800_000_000_000,
    containsSensitiveContent: (text: string) => text.includes("ghp_"),
    nodeIndexProvider: async () => ({ missionId: "mission-1", state: "accepted-closed" }),
    maskingVault,
  } as never);
}

const request = {
  schemaVersion: 1,
  requestId: "req-1",
  taskExecutionId: "task-exec-1",
  contextNodeIdentifier: "node-1",
  nodeRevision: 1,
  reasonCode: "capsule-insufficient",
  requiredInformation: "当时接口约束",
  maximumTokenCount: 10_000,
};

describe("SENSITIVE-VIEW-01：回访结果打码", () => {
  it("① 装配保险库 ⇒ 不再丢弃；令牌变占位符，可聚焦揭示", async () => {
    const maskingVault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-a" });
    const result = await controller(maskingVault).recall({
      callerAgentInstanceId: "agent-a",
      request,
    });
    expect(result.status).toBe("ok");
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(TOKEN);
    expect(serialized).toContain("[[SECRET:");
    expect(serialized).toContain("已打码");
    if (result.status !== "ok") return;
    const placeholder = result.capsule?.finalDecisionSummary.match(/\[\[SECRET:[^\]]+\]\]/u)?.[0] ?? null;
    expect(placeholder).not.toBeNull();
    const token = maskingVault.issueFocusToken({ placeholder: placeholder! }).focusToken;
    expect(maskingVault.revealWithFocusToken({ focusToken: token, placeholder: placeholder! })).toEqual({
      isRevealed: true,
      secretText: TOKEN,
    });
  });

  it("② 未装配保险库 ⇒ 保持既有'命中即丢弃'（fail-closed）", async () => {
    const result = await controller(null).recall({ callerAgentInstanceId: "agent-a", request });
    expect(result).toMatchObject({ status: "refused", errorCode: "sensitive-content-read-denied" });
  });

  it("③ 干净内容 ⇒ 不打码、不写保险库", async () => {
    const maskingVault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-a" });
    const cleanController = new ContextRecallController({
      capsuleStore,
      nowMilliseconds: () => 1_800_000_000_000,
      containsSensitiveContent: () => false,
      nodeIndexProvider: async () => ({ missionId: "mission-1", state: "accepted-closed" }),
      maskingVault,
    } as never);
    /** 无胶囊的节点 ⇒ 没有可打码文本（不因"会话里有规则"就产生占位符）。 */
    const result = await cleanController.recall({
      callerAgentInstanceId: "agent-a",
      request: { ...request, contextNodeIdentifier: "node-2", requestId: "req-2" },
    });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.maskedSensitiveCount).toBe(0);
    expect(JSON.stringify(result)).not.toContain("[[SECRET:");
    expect(maskingVault.entryCount).toBe(0);
  });
});
