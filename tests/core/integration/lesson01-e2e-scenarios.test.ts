/**
 * LESSON-01-03（2026-11-30，NEXT60 R15）：**场景 A/B/C 端到端**。
 *
 * 链路：写真实存档 → 端口工厂装配 → 运行时真实派发 → onDelivery 事件。
 * A：合法经验 ⇒ deliver（带投递键）；B：关闭自动总结 ⇒ rejected(no-auto-summary)；
 * C：模型快照切换 ⇒ excludedByModelMismatch + empty-selection（不串给新模型）。
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import { LessonRecordStore } from "../../../packages/core/src/orchestration/lesson-record-store.js";
import { createLessonDeliveryPorts } from "../../../packages/core/src/orchestration/lesson-delivery-ports.js";
import { assembleLessonDelivery } from "../../../packages/core/src/orchestration/lesson-delivery-assembly.js";
import type { LessonRecordInput } from "../../../packages/core/src/orchestration/lesson-record-contract.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }
});

const modelSnapshot = {
  providerIdentifier: "p1",
  modelIdentifier: "m1",
  modelVersionIdentifier: "v1",
  effectiveConfiguration: { reasoning: "medium" },
};

function lessonRecord(overrides: Partial<LessonRecordInput> = {}): LessonRecordInput {
  return {
    ownerAgentInstanceId: "main-agent-1",
    recordIdentifier: "lesson-e2e",
    revision: 1,
    sourceTaskIdentifier: "T-1",
    sourceEvidenceReferences: ["tests/unit/x.test.ts"],
    publisherAgentInstanceId: "main-agent-1",
    recipientAgentInstanceId: "main-agent-1",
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

async function runMissionWithPorts(input: {
  stateDirectory: string;
  events: Array<Record<string, unknown>>;
  isAutoSummaryEnabled: boolean;
}): Promise<void> {
  const store = new LessonRecordStore({ baseDirectory: input.stateDirectory });
  const ports = createLessonDeliveryPorts({
    store,
    ownerAgentInstanceId: "main-agent-1",
    currentModelSnapshot: modelSnapshot,
    isAutoSummaryEnabled: input.isAutoSummaryEnabled,
    onDelivery: (event) => {
      input.events.push(event as unknown as Record<string, unknown>);
    },
  });
  const runtime = await createApplicationRuntime({
    mode: "assist",
    stateDirectory: input.stateDirectory,
    concurrency: 1,
    failureThreshold: 1,
    maxLoopIterations: 4,
    runtimeKind: "mock",
    useFeedbackProcess: false,
    authenticatedUserId: "user-1",
    streamOutput: () => {},
    lessonDeliveryPorts: ports,
    workerRuntimeFactory: () =>
      new ScriptedRuntime([
        { type: "text", text: "已完成。" },
        { type: "finish", reason: "success", detail: "ok" },
      ]),
  });
  try {
    await runtime.controller.handleUserMessage("跑一个任务", { projectIdentifier: "project-a" });
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline && input.events.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  } finally {
    await runtime.shutdown().catch(() => undefined);
  }
}

describe("LESSON-01-03：场景 A/B/C 端到端", () => {
  it("A：存档合法经验 ⇒ 真实派发触发 deliver，事件含投递键", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-lesson-e2e-a-"));
    directories.push(stateDirectory);
    await new LessonRecordStore({ baseDirectory: stateDirectory }).write({ record: lessonRecord() });
    const events: Array<Record<string, unknown>> = [];
    await runMissionWithPorts({ stateDirectory, events, isAutoSummaryEnabled: true });
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]).toMatchObject({ stage: "dispatch", kind: "deliver" });
    expect((events[0]?.deliveryKeys as string[] | undefined)?.length).toBe(1);
  });

  it("B：关闭自动总结 ⇒ 事件为 rejected(no-auto-summary)，不投递", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-lesson-e2e-b-"));
    directories.push(stateDirectory);
    await new LessonRecordStore({ baseDirectory: stateDirectory }).write({ record: lessonRecord() });
    const events: Array<Record<string, unknown>> = [];
    await runMissionWithPorts({ stateDirectory, events, isAutoSummaryEnabled: false });
    expect(events[0]).toMatchObject({ stage: "dispatch", kind: "rejected" });
    expect(String(events[0]?.reason)).toContain("no-auto-summary");
    expect(events[0]?.deliveryKeys).toBeUndefined();
  });

  it("C：模型快照切换 ⇒ excludedByModelMismatch + empty-selection（不串给新模型）", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-lesson-e2e-c-"));
    directories.push(stateDirectory);
    const store = new LessonRecordStore({ baseDirectory: stateDirectory });
    await store.write({
      record: lessonRecord({
        scopeKind: "role-model-config",
        recipientModelSnapshot: {
          providerIdentifier: "p2",
          modelIdentifier: "m2",
          modelVersionIdentifier: "v2",
          effectiveConfiguration: { reasoning: "high" },
        },
      }),
    });
    const assembled = await assembleLessonDelivery({
      store,
      stage: "dispatch",
      requestingAgentInstanceId: "main-agent-1",
      ownerAgentInstanceId: "main-agent-1",
      taskIdentifier: "T-2",
      currentModelSnapshot: modelSnapshot,
      isAutoSummaryEnabled: true,
    });
    expect(assembled.selection.excludedByModelMismatch).toEqual(["lesson-e2e"]);
    expect(assembled.plan).toMatchObject({ kind: "rejected", reasonCode: "empty-selection" });
  });
});
