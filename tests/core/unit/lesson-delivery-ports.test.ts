/**
 * LESSON-01-03（2026-11-30，NEXT60 R13）：**三节点端口的装配驱动实现**。
 *
 * 缺口：`lessonDispatchPort/lessonReceivePort/lessonReviewPort` 至今只有测试注入实现，
 * 生产端没有"读存档 → 装配 → 返回投递键"的端口工厂；本文件先红后绿。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LessonRecordStore } from "../../../packages/core/src/orchestration/lesson-record-store.js";
import {
  createLessonDeliveryPorts,
  type LessonDeliveryPortEvent,
} from "../../../packages/core/src/orchestration/lesson-delivery-ports.js";
import type { LessonRecordInput } from "../../../packages/core/src/orchestration/lesson-record-contract.js";

let baseDirectory: string;
let store: LessonRecordStore;

const modelSnapshot = {
  providerIdentifier: "p1",
  modelIdentifier: "m1",
  modelVersionIdentifier: "v1",
  effectiveConfiguration: { reasoning: "medium" },
};

beforeEach(async () => {
  baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-lesson-ports-"));
  store = new LessonRecordStore({ baseDirectory });
});

afterEach(async () => {
  await fs.rm(baseDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function lessonRecord(overrides: Partial<LessonRecordInput> = {}): LessonRecordInput {
  return {
    ownerAgentInstanceId: "agent-a",
    recordIdentifier: "lesson-1",
    revision: 1,
    sourceTaskIdentifier: "T-1",
    sourceEvidenceReferences: ["tests/unit/x.test.ts"],
    publisherAgentInstanceId: "agent-a",
    recipientAgentInstanceId: "agent-a",
    publisherRole: "worker",
    recipientRole: "superior",
    communicationDirection: "publisher-to-recipient",
    communicationStage: "dispatch",
    publisherModelSnapshot: modelSnapshot,
    recipientModelSnapshot: modelSnapshot,
    snapshotSource: "runtime",
    taskContextDescription: "派发时缺少验收条件说明",
    observableFacts: ["上一轮返工两次"],
    causeHypotheses: ["验收条件未写明"],
    nextActionAdvice: ["派发时附验收条件"],
    scopeKind: "project",
    validityStatus: "verified",
    promotionStatus: "candidate",
    createdAtIso: "2026-11-30T00:00:00.000Z",
    verifiedAtIso: "2026-11-30T00:00:00.000Z",
    policyVersion: "1",
    ...overrides,
  };
}

function buildPorts(overrides: Record<string, unknown> = {}) {
  const events: Array<Record<string, unknown>> = [];
  const ports = createLessonDeliveryPorts({
    store,
    ownerAgentInstanceId: "agent-a",
    currentModelSnapshot: modelSnapshot,
    isAutoSummaryEnabled: true,
    onDelivery: (event: LessonDeliveryPortEvent) => {
      events.push(event as unknown as Record<string, unknown>);
    },
    ...overrides,
  } as never);
  return { ports, events };
}

describe("LESSON-01-03：端口工厂（存档驱动）", () => {
  it("① dispatch：存档命中 ⇒ deliver + 投递键，且记录一次投递事件", async () => {
    await store.write({ record: lessonRecord() });
    const { ports, events } = buildPorts();
    const outcome = await ports.dispatch({ missionId: "m-1", taskIdentifier: "T-2" });
    expect(outcome).toMatchObject({ kind: "deliver" });
    if (outcome.kind !== "deliver") return;
    expect(outcome.deliveryKeys).toHaveLength(1);
    expect(events[0]).toMatchObject({ stage: "dispatch", kind: "deliver" });
  });

  it("② dispatch：自动总结关闭 ⇒ rejected(no-auto-summary)，不返回 deliver", async () => {
    await store.write({ record: lessonRecord() });
    const { ports } = buildPorts({ isAutoSummaryEnabled: false });
    const outcome = await ports.dispatch({ missionId: "m-1", taskIdentifier: "T-2" });
    expect(outcome).toMatchObject({ kind: "rejected" });
    if (outcome.kind !== "rejected") return;
    expect(outcome.reason).toContain("no-auto-summary");
  });

  it("③ receive：存档读取失败 ⇒ 不上抛（建议性），但投递事件记录失败", async () => {
    const failingStore = {
      list: async () => {
        throw new Error("disk-failed");
      },
    };
    const { ports, events } = buildPorts({ store: failingStore });
    await expect(
      ports.receive({ missionId: "m-1", taskIdentifier: "T-2" }),
    ).resolves.toBeUndefined();
    expect(events[0]).toMatchObject({ stage: "receive", kind: "failed" });
    expect(String(events[0]?.reason)).toContain("disk-failed");
  });

  it("④ review：真实结局决定 isReviewPassed（失败/模糊不得算审查通过）", async () => {
    await store.write({ record: lessonRecord() });
    const { ports, events } = buildPorts();
    await ports.review({ missionId: "m-1", taskIdentifier: "T-2", outcome: "failure" });
    expect(events[0]).toMatchObject({ stage: "review", kind: "rejected" });
    expect(String(events[0]?.reason)).toContain("review-required");

    await ports.review({ missionId: "m-1", taskIdentifier: "T-2", outcome: "success" });
    expect(events[1]).toMatchObject({ stage: "review", kind: "deliver" });
  });

  it("⑤ 空存档 ⇒ dispatch rejected(empty-selection)，不报成功", async () => {
    const { ports } = buildPorts();
    const outcome = await ports.dispatch({ missionId: "m-1", taskIdentifier: "T-2" });
    expect(outcome).toMatchObject({ kind: "rejected" });
    if (outcome.kind !== "rejected") return;
    expect(outcome.reason).toContain("empty-selection");
  });
});
