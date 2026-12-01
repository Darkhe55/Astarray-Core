/**
 * COMM-01-02 / UI 消费前置（2026-12-02）：待用户处理项必须经 **public-sdk** 可达。
 *
 * 为什么要有这条：UI 仓不允许直接解析核心内部 JSONL（会与内部布局耦合）。
 * 本测试先红后绿：未从 public-sdk 导出时导入即失败。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { UserPendingItemsStore, type UserPendingItem } from "../../../packages/core/src/public-sdk.js";

const directories: string[] = [];

async function makeStateDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "user-pending-sdk-"));
  directories.push(directory);
  return directory;
}

function makeItem(overrides: Partial<UserPendingItem> = {}): UserPendingItem {
  return {
    itemIdentifier: "item-1",
    kind: "undeliverable-message",
    intendedRecipientAgentInstanceId: "gone-agent",
    senderAgentInstanceId: "sender-agent",
    investigationChain: ["sender-agent"],
    reasonCode: "recipient-address-unknown",
    reason: "收件不可投递",
    sourceMessageIdentifier: "message-1",
    createdAtIso: "2026-12-02T00:00:00.000Z",
    resolvedAtIso: null,
    resolutionNote: null,
    ...overrides,
  };
}

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("待用户处理项的 SDK 出口", () => {
  it("① 经 public-sdk 可读写：追加 → 列出 → 标记已处理（保留历史）", async () => {
    const store = new UserPendingItemsStore({ stateDirectory: await makeStateDirectory() });
    expect(await store.appendItem(makeItem())).toEqual({ added: true });
    expect(await store.listPending()).toHaveLength(1);

    expect(
      await store.markResolved({
        itemIdentifier: "item-1",
        resolvedAtIso: "2026-12-02T01:00:00.000Z",
        resolutionNote: "用户已处理",
      }),
    ).toEqual({ updated: true });
    expect(await store.listPending()).toHaveLength(0);
    expect(await store.listAll()).toHaveLength(1);
  });

  it("② markResolved 幂等：重复标记不再次更新", async () => {
    const store = new UserPendingItemsStore({ stateDirectory: await makeStateDirectory() });
    await store.appendItem(makeItem());
    await store.markResolved({
      itemIdentifier: "item-1",
      resolvedAtIso: "2026-12-02T01:00:00.000Z",
      resolutionNote: "第一次",
    });
    expect(
      await store.markResolved({
        itemIdentifier: "item-1",
        resolvedAtIso: "2026-12-02T02:00:00.000Z",
        resolutionNote: "第二次",
      }),
    ).toEqual({ updated: false });
  });

  it("③ 坏存储经 SDK 读仍 fail-closed（不静默当空表）", async () => {
    const directory = await makeStateDirectory();
    const store = new UserPendingItemsStore({ stateDirectory: directory });
    await store.appendItem(makeItem());
    await fs.appendFile(path.join(directory, "user-pending", "items.jsonl"), "{坏\n", "utf8");
    const reopened = new UserPendingItemsStore({ stateDirectory: directory });
    await expect(reopened.listPending()).rejects.toMatchObject({
      errorCode: "user-pending-store-corrupted",
    });
  });
});
