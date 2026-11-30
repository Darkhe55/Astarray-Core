/**
 * LESSON-01-03（2026-11-30，NEXT60 R12）：**三节点投递内容装配**（存档 → 选择 → 投递计划）。
 *
 * 此前只有：契约（lesson-record-contract）、选择（lesson-selection）、投递计划（lesson-delivery）、
 * 存档（R11 的 lesson-record-store），**缺把四者接起来的装配层**，所以三节点端口只能收注入数据。
 * 本文件先红后绿。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LessonRecordStore } from "../../../packages/core/src/orchestration/lesson-record-store.js";
import { assembleLessonDelivery } from "../../../packages/core/src/orchestration/lesson-delivery-assembly.js";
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
  baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-lesson-assembly-"));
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

const taskRequest = {
  requestingAgentInstanceId: "agent-a",
  ownerAgentInstanceId: "agent-a",
  taskIdentifier: "T-2",
  currentModelSnapshot: modelSnapshot,
  isAutoSummaryEnabled: true,
};

describe("LESSON-01-03：三节点投递内容装配", () => {
  it("① 合法记录 ⇒ dispatch 产生真实投递计划（含投递键与模型指纹）", async () => {
    await store.write({ record: lessonRecord() });
    const assembled = await assembleLessonDelivery({ ...taskRequest, store, stage: "dispatch" });
    expect(assembled.plan.kind).toBe("deliver");
    if (assembled.plan.kind !== "deliver") return;
    expect(assembled.plan.entries).toHaveLength(1);
    expect(assembled.plan.entries[0]?.deliveryKey.length).toBeGreaterThan(0);
    expect(assembled.plan.entries[0]?.modelFingerprint.length).toBeGreaterThan(0);
    /** 跨任务复用必须剔除任务细节（选择层保证，装配层如实透传）。 */
    expect(assembled.selection.entries[0]?.isTaskDetailStripped).toBe(true);
  });

  it("② 三阶段对同一记录产生不同投递键（阶段不串键）", async () => {
    await store.write({ record: lessonRecord() });
    const dispatch = await assembleLessonDelivery({ ...taskRequest, store, stage: "dispatch" });
    const receive = await assembleLessonDelivery({ ...taskRequest, store, stage: "receive" });
    const review = await assembleLessonDelivery({
      ...taskRequest,
      store,
      stage: "review",
      isReviewPassed: true,
    });
    const keyOf = (plan: { kind: string; entries?: ReadonlyArray<{ deliveryKey: string }> }) =>
      plan.kind === "deliver" ? String(plan.entries?.[0]?.deliveryKey) : null;
    const keys = [keyOf(dispatch.plan), keyOf(receive.plan), keyOf(review.plan)];
    expect(new Set(keys).size).toBe(3);
  });

  it("③ 审查节点未通过 ⇒ review-required（不能自证推广）", async () => {
    await store.write({ record: lessonRecord() });
    const assembled = await assembleLessonDelivery({ ...taskRequest, store, stage: "review" });
    expect(assembled.plan).toMatchObject({ kind: "rejected", reasonCode: "review-required" });
  });

  it("④ 自动总结/检索关闭 ⇒ no-auto-summary（不偷偷总结）", async () => {
    await store.write({ record: lessonRecord() });
    const assembled = await assembleLessonDelivery({
      ...taskRequest,
      store,
      stage: "dispatch",
      isAutoSummaryEnabled: false,
    });
    expect(assembled.plan).toMatchObject({ kind: "rejected", reasonCode: "no-auto-summary" });
  });

  it("⑤ 未验证观察 ⇒ 不自动注入（选择层按开关排除）", async () => {
    await store.write({
      record: lessonRecord({ validityStatus: "unverified-observation", verifiedAtIso: null }),
    });
    const assembled = await assembleLessonDelivery({ ...taskRequest, store, stage: "dispatch" });
    expect(assembled.selection.excludedByDisabledSwitch).toEqual(["lesson-1"]);
    expect(assembled.plan.kind).toBe("rejected");
    expect(assembled.plan).toMatchObject({ reasonCode: "empty-selection" });
  });

  it("⑥ 存档为空 ⇒ empty-selection（不报成功）", async () => {
    const assembled = await assembleLessonDelivery({ ...taskRequest, store, stage: "dispatch" });
    expect(assembled.plan).toMatchObject({ kind: "rejected", reasonCode: "empty-selection" });
  });
});
