/**
 * LESSON-01-03（2026-11-30，NEXT60 R11）：**经验记录的真实存档层**（此前完全缺失）。
 *
 * 卡内"未做：真实存档解析"——之前只有契约校验（lesson-record-contract），没有任何持久化读写。
 * 本文件先红后绿。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { LessonRecordStore } from "../../../packages/core/src/orchestration/lesson-record-store.js";
import type { LessonRecordInput } from "../../../packages/core/src/orchestration/lesson-record-contract.js";

let baseDirectory: string;

beforeEach(async () => {
  baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-lesson-store-"));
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
    recipientAgentInstanceId: "agent-b",
    publisherRole: "worker",
    recipientRole: "superior",
    communicationDirection: "publisher-to-recipient",
    communicationStage: "dispatch",
    publisherModelSnapshot: {
      providerIdentifier: "p1",
      modelIdentifier: "m1",
      modelVersionIdentifier: "v1",
      effectiveConfiguration: { reasoning: "medium" },
    },
    recipientModelSnapshot: {
      providerIdentifier: "p1",
      modelIdentifier: "m1",
      modelVersionIdentifier: "v1",
      effectiveConfiguration: { reasoning: "medium" },
    },
    snapshotSource: "runtime",
    taskContextDescription: "派发时缺少验收条件说明",
    observableFacts: ["上一轮返工两次"],
    causeHypotheses: ["验收条件未写明"],
    nextActionAdvice: ["派发时附验收条件"],
    scopeKind: "task",
    validityStatus: "unverified-observation",
    promotionStatus: "not-eligible",
    createdAtIso: "2026-11-30T00:00:00.000Z",
    verifiedAtIso: null,
    policyVersion: "1",
    ...overrides,
  };
}

describe("LESSON-01-03：经验记录存档层", () => {
  it("① 合法记录 ⇒ 落盘到该 Agent 目录并可读回（字段逐字保留）", async () => {
    const store = new LessonRecordStore({ baseDirectory });
    const written = await store.write({ record: lessonRecord() });
    expect(written.kind).toBe("written");
    const readBack = await store.read({ ownerAgentInstanceId: "agent-a", recordIdentifier: "lesson-1" });
    expect(readBack).toMatchObject({
      recordIdentifier: "lesson-1",
      ownerAgentInstanceId: "agent-a",
      nextActionAdvice: ["派发时附验收条件"],
    });
    const filePath = path.join(baseDirectory, "agent-memory", "agent-a", "lessons", "lesson-1.json");
    expect(await fs.readFile(filePath, "utf8")).toContain('"recordIdentifier": "lesson-1"');
  });

  it("② 契约校验不通过（事实/假设混写）⇒ 拒绝且不落盘", async () => {
    const store = new LessonRecordStore({ baseDirectory });
    const outcome = await store.write({
      record: lessonRecord({ causeHypotheses: ["上一轮返工两次"] }),
    });
    expect(outcome).toMatchObject({ kind: "rejected", reasonCode: "facts-hypotheses-mixed" });
    await expect(
      fs.access(path.join(baseDirectory, "agent-memory", "agent-a", "lessons", "lesson-1.json")),
    ).rejects.toThrow();
  });

  it("③ 跨个体写入（owner 与目录不符）⇒ 拒绝，不串存档", async () => {
    const store = new LessonRecordStore({ baseDirectory });
    await expect(
      store.write({ record: lessonRecord({ ownerAgentInstanceId: "agent-b" }), targetAgentInstanceId: "agent-a" }),
    ).rejects.toMatchObject({ errorCode: "lesson-cross-agent-write-forbidden" });
  });

  it("④ 目录不存在 ⇒ 空列表（不是错误，也不报假数据）", async () => {
    const store = new LessonRecordStore({ baseDirectory });
    expect(await store.list({ ownerAgentInstanceId: "agent-none" })).toEqual([]);
  });

  it("⑤ 损坏文件 ⇒ 显式失败（不静默返回空表）", async () => {
    const lessonsDirectory = path.join(baseDirectory, "agent-memory", "agent-a", "lessons");
    await fs.mkdir(lessonsDirectory, { recursive: true });
    await fs.writeFile(path.join(lessonsDirectory, "lesson-1.json"), "{broken", "utf8");
    const store = new LessonRecordStore({ baseDirectory });
    await expect(store.list({ ownerAgentInstanceId: "agent-a" })).rejects.toMatchObject({
      errorCode: "lesson-record-corrupted",
    });
  });

  it("⑥ 同名不同 revision ⇒ 覆盖为最新修订（存档只保留最新）", async () => {
    const store = new LessonRecordStore({ baseDirectory });
    await store.write({ record: lessonRecord() });
    await store.write({ record: lessonRecord({ revision: 2, nextActionAdvice: ["派发时附验收条件与范围"] }) });
    const readBack = await store.read({ ownerAgentInstanceId: "agent-a", recordIdentifier: "lesson-1" });
    expect(readBack?.revision).toBe(2);
    expect(readBack?.nextActionAdvice).toEqual(["派发时附验收条件与范围"]);
  });
});
