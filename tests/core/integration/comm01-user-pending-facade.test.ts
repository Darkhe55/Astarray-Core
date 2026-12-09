/**
 * COMM-01-02 / UI 前接（2026-12-09）：待用户处理项的门面出口。
 * 只允许"列表 + 标记已处理（带备注）"；未装配失败、重复处置幂等。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { UserPendingItemsStore } from "../../../packages/core/src/feedback-process/user-pending-items-store.js";

let stateDirectory: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-pending-facade-"));
});

afterEach(async () => {
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function createFacade() {
  const facade = await AstarrayApplicationFacade.create({
    stateDirectory,
    mode: "assist",
    runtime: "mock",
    useFeedbackProcess: false,
    authenticatedUserId: "pending-user",
  });
  return facade;
}

async function appendItem() {
  const store = new UserPendingItemsStore({ stateDirectory });
  await store.appendItem({
    itemIdentifier: "pending-1",
    kind: "undeliverable-message",
    intendedRecipientAgentInstanceId: "missing-agent",
    senderAgentInstanceId: "sender-agent",
    investigationChain: ["sender-agent"],
    reasonCode: "recipient-address-unknown",
    reason: "收件人地址未知",
    sourceMessageIdentifier: "message-1",
    createdAtIso: "2026-12-09T00:00:00.000Z",
    resolvedAtIso: null,
    resolutionNote: null,
  });
}

describe("待用户处理项：门面出口", () => {
  it("① 列表 → 标记已处理（必须备注）→ 列表清空且历史保留", async () => {
    await appendItem();
    const facade = await createFacade();
    const pending = await facade.listPendingUserPendingItems();
    expect(pending.map((item) => item.itemIdentifier)).toEqual(["pending-1"]);

    expect(
      await facade.resolveUserPendingItem({
        itemIdentifier: "pending-1",
        resolutionNote: "用户已处理",
        resolvedAtIso: "2026-12-09T01:00:00.000Z",
      }),
    ).toEqual({ updated: true });

    expect(await facade.listPendingUserPendingItems()).toEqual([]);
    await facade.shutdown();
  });

  it("② 空备注 ⇒ 明确失败（不静默成功）", async () => {
    await appendItem();
    const facade = await createFacade();
    await expect(
      facade.resolveUserPendingItem({ itemIdentifier: "pending-1", resolutionNote: "  " }),
    ).rejects.toThrow(/备注/);
    /** 失败后条目仍在待处理列表（没有被"假装处理"）。 */
    expect((await facade.listPendingUserPendingItems()).map((item) => item.itemIdentifier)).toEqual([
      "pending-1",
    ]);
    await facade.shutdown();
  });

  it("③ 重复处置 ⇒ 第二次 updated=false（幂等，不改历史）", async () => {
    await appendItem();
    const facade = await createFacade();
    const first = await facade.resolveUserPendingItem({
      itemIdentifier: "pending-1",
      resolutionNote: "第一次",
    });
    const second = await facade.resolveUserPendingItem({
      itemIdentifier: "pending-1",
      resolutionNote: "第二次",
    });
    expect(first).toEqual({ updated: true });
    expect(second).toEqual({ updated: false });
    await facade.shutdown();
  });
});
