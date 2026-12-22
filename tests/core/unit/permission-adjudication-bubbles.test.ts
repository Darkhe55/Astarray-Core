/** §13.2 授权裁决气泡：标识生成、completed 终态持久化、去重、坏档跳过与分收件人落盘。 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  CollaborationInboxRevisionConflictError,
  CollaborationInboxStore,
} from "../../../packages/core/src/orchestration/collaboration-inbox-store.js";
import {
  appendPermissionAdjudicationBubble,
  buildPermissionAdjudicationBubbleIdentifiers,
} from "../../../packages/core/src/orchestration/permission-adjudication-bubbles.js";
import { buildPermissionGuidanceFingerprint } from "../../../packages/core/src/orchestration/permission-guidance-store.js";

let temporaryDirectory: string;
const NOW_ISO = "2026-12-22T12:00:00.000Z";

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "astarray-adjudication-bubbles-"),
  );
});

afterEach(async () => {
  await fs
    .rm(temporaryDirectory, { recursive: true, force: true })
    .catch(() => {});
});

function createStore(): CollaborationInboxStore {
  return new CollaborationInboxStore({ baseDirectory: temporaryDirectory });
}

function baseInput(overrides: Record<string, unknown> = {}) {
  const ids = buildPermissionAdjudicationBubbleIdentifiers({
    taskId: "task-1",
    toolName: "write_file",
    argumentsJson: '{"path":"a.txt"}',
  });
  return {
    messageIdentifier: ids.requestMessageIdentifier,
    correlationIdentifier: ids.correlationIdentifier,
    recipientAgentInstanceId: "superior-1",
    senderAgentInstanceId: "worker-1",
    taskIdentifier: "task-1",
    missionIdentifier: "mission-1",
    replyToMessageIdentifier: null,
    summary: "权限请求：worker-1 请求调用 write_file",
    nowIso: NOW_ISO,
    ...overrides,
  };
}

describe("buildPermissionAdjudicationBubbleIdentifiers", () => {
  it("同输入同标识、参数变则标识变，三种标识前缀与 12 位指纹正确", () => {
    const input = {
      taskId: "task-1",
      toolName: "write_file",
      argumentsJson: '{"path":"a.txt"}',
    };
    const first = buildPermissionAdjudicationBubbleIdentifiers(input);
    const second = buildPermissionAdjudicationBubbleIdentifiers(input);
    const changed = buildPermissionAdjudicationBubbleIdentifiers({
      ...input,
      argumentsJson: '{"path":"b.txt"}',
    });
    const fp12 = buildPermissionGuidanceFingerprint({
      toolName: input.toolName,
      argumentsJson: input.argumentsJson,
    }).slice(0, 12);

    expect(first).toEqual(second);
    expect(first.requestMessageIdentifier).toBe(
      `permission-adjudication:request:task-1:${fp12}`,
    );
    expect(first.responseMessageIdentifier).toBe(
      `permission-adjudication:response:task-1:${fp12}`,
    );
    expect(first.correlationIdentifier).toBe(
      `permission-adjudication:task-1:${fp12}`,
    );
    expect(changed.requestMessageIdentifier).not.toBe(
      first.requestMessageIdentifier,
    );
    expect(changed.correlationIdentifier).not.toBe(first.correlationIdentifier);
  });
});

describe("appendPermissionAdjudicationBubble", () => {
  it("首次追加 appended，读回验证全部字段与终态时间戳", async () => {
    const store = createStore();
    const input = baseInput();

    const result = await appendPermissionAdjudicationBubble(store, input);
    expect(result).toEqual({ outcome: "appended" });

    const snapshot = await store.read("superior-1");
    expect(snapshot.kind).toBe("valid");
    if (snapshot.kind !== "valid") return;
    expect(snapshot.snapshot.revision).toBe(1);
    expect(snapshot.snapshot.recipientAgentInstanceId).toBe("superior-1");
    expect(snapshot.snapshot.messages).toHaveLength(1);
    expect(snapshot.snapshot.messages[0]).toEqual({
      messageIdentifier: input.messageIdentifier,
      correlationIdentifier: input.correlationIdentifier,
      recipientAgentInstanceId: "superior-1",
      senderAgentInstanceId: "worker-1",
      originalSourceAgentInstanceId: "worker-1",
      isRelayedRequest: false,
      taskIdentifier: "task-1",
      missionIdentifier: "mission-1",
      replyToMessageIdentifier: null,
      artifactReferenceStatus: "not-provided",
      summary: input.summary,
      receivedAtIso: NOW_ISO,
      authorizationEpoch: 0,
      state: "completed",
      deliveryAttemptCount: 0,
      lastFailureAtIso: null,
      deliveredAtIso: NOW_ISO,
      processedAtIso: NOW_ISO,
      completedAtIso: NOW_ISO,
      duplicateDeliveryCount: 0,
    });
  });

  it("同 messageIdentifier 重复追加 ⇒ duplicate 且条目不增、原内容不覆盖", async () => {
    const store = createStore();
    await appendPermissionAdjudicationBubble(store, baseInput());
    const second = await appendPermissionAdjudicationBubble(
      store,
      baseInput({ summary: "重复投递不应覆盖首条" }),
    );

    expect(second).toEqual({ outcome: "duplicate" });
    const snapshot = await store.read("superior-1");
    if (snapshot.kind !== "valid") throw new Error("snapshot invalid");
    expect(snapshot.snapshot.messages).toHaveLength(1);
    expect(snapshot.snapshot.messages[0]?.summary).not.toBe(
      "重复投递不应覆盖首条",
    );
    expect(snapshot.snapshot.revision).toBe(1);
  });

  it("收件箱文件损坏（invalid）⇒ skipped-invalid 且不抛错、不覆盖坏文件", async () => {
    const store = createStore();
    const filePath = store.pathFor("superior-1");
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, "not-valid-json", "utf8");

    const result = await appendPermissionAdjudicationBubble(store, baseInput());

    expect(result).toEqual({ outcome: "skipped-invalid" });
    expect(await fs.readFile(filePath, "utf8")).toBe("not-valid-json");
  });

  it("答复气泡 replyTo 指回请求气泡，且请求/答复分别落在各自收件人文件", async () => {
    const store = createStore();
    const ids = buildPermissionAdjudicationBubbleIdentifiers({
      taskId: "task-1",
      toolName: "write_file",
      argumentsJson: '{"path":"a.txt"}',
    });

    await appendPermissionAdjudicationBubble(store, baseInput());
    const response = await appendPermissionAdjudicationBubble(store, {
      messageIdentifier: ids.responseMessageIdentifier,
      correlationIdentifier: ids.correlationIdentifier,
      recipientAgentInstanceId: "worker-1",
      senderAgentInstanceId: "superior-1",
      taskIdentifier: "task-1",
      missionIdentifier: "mission-1",
      replyToMessageIdentifier: ids.requestMessageIdentifier,
      summary: "权限裁决：批准 write_file —— 范围合理",
      nowIso: NOW_ISO,
    });

    expect(response).toEqual({ outcome: "appended" });
    const superiorInbox = await store.read("superior-1");
    const requesterInbox = await store.read("worker-1");
    if (superiorInbox.kind !== "valid" || requesterInbox.kind !== "valid") {
      throw new Error("expected valid inboxes");
    }
    expect(superiorInbox.snapshot.messages.map((m) => m.messageIdentifier)).toEqual([
      ids.requestMessageIdentifier,
    ]);
    expect(requesterInbox.snapshot.messages).toHaveLength(1);
    expect(requesterInbox.snapshot.messages[0]).toMatchObject({
      messageIdentifier: ids.responseMessageIdentifier,
      recipientAgentInstanceId: "worker-1",
      senderAgentInstanceId: "superior-1",
      replyToMessageIdentifier: ids.requestMessageIdentifier,
      correlationIdentifier: ids.correlationIdentifier,
      state: "completed",
    });
    expect(store.pathFor("superior-1")).not.toBe(store.pathFor("worker-1"));
  });

  it("首次乐观并发冲突 ⇒ 重读重试一次后 appended", async () => {
    const store = createStore();
    const originalSave = store.save.bind(store);
    let failOnce = true;
    store.save = async (recipient, input) => {
      if (failOnce) {
        failOnce = false;
        throw new CollaborationInboxRevisionConflictError("simulated race");
      }
      return originalSave(recipient, input);
    };

    const result = await appendPermissionAdjudicationBubble(store, baseInput());

    expect(result).toEqual({ outcome: "appended" });
    const snapshot = await store.read("superior-1");
    expect(snapshot.kind).toBe("valid");
  });
});
