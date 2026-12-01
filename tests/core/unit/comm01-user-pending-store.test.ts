/**
 * COMM-01-02 / 用户决策（2026-12-01）：待用户处理项存储反例。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { UserPendingItemsStore } from "../../../packages/core/src/feedback-process/user-pending-items-store.js";

const directories: string[] = [];

async function makeStateDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "user-pending-"));
  directories.push(directory);
  return directory;
}

function makeItem(overrides: Record<string, unknown> = {}) {
  return {
    itemIdentifier: "item-1",
    kind: "undeliverable-message" as const,
    intendedRecipientAgentInstanceId: "gone-agent",
    senderAgentInstanceId: "sender-agent",
    investigationChain: ["sender-agent", "gone-agent"],
    reasonCode: "recipient-address-unknown",
    reason: "收件 gone-agent 不可投递",
    sourceMessageIdentifier: "message-1",
    createdAtIso: "2026-12-01T00:00:00.000Z",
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

describe("待用户处理项存储", () => {
  it("① 追加后可在 pending 列表读到（含原因与上报链）", async () => {
    const directory = await makeStateDirectory();
    const store = new UserPendingItemsStore({ stateDirectory: directory });
    expect(await store.appendItem(makeItem())).toEqual({ added: true });
    const pending = await store.listPending();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      intendedRecipientAgentInstanceId: "gone-agent",
      investigationChain: ["sender-agent", "gone-agent"],
    });
  });

  it("② 同标识重复追加 ⇒ 幂等（不产生重复项）", async () => {
    const directory = await makeStateDirectory();
    const store = new UserPendingItemsStore({ stateDirectory: directory });
    await store.appendItem(makeItem());
    expect(await store.appendItem(makeItem())).toEqual({ added: false });
    expect(await store.listAll()).toHaveLength(1);
  });

  it("③ 标记已处理后不在 pending 中，但历史仍可查", async () => {
    const directory = await makeStateDirectory();
    const store = new UserPendingItemsStore({ stateDirectory: directory });
    await store.appendItem(makeItem());
    expect(
      await store.markResolved({
        itemIdentifier: "item-1",
        resolvedAtIso: "2026-12-02T00:00:00.000Z",
        resolutionNote: "用户已处理",
      }),
    ).toEqual({ updated: true });
    expect(await store.listPending()).toHaveLength(0);
    const all = await store.listAll();
    expect(all[0]).toMatchObject({ resolvedAtIso: "2026-12-02T00:00:00.000Z" });
  });

  it("④ 跨实例重读：新实例能读到旧实例写入的项（真落盘）", async () => {
    const directory = await makeStateDirectory();
    await new UserPendingItemsStore({ stateDirectory: directory }).appendItem(makeItem());
    const reopened = new UserPendingItemsStore({ stateDirectory: directory });
    expect(await reopened.listPending()).toHaveLength(1);
  });

  it("⑤ 并发追加不丢条目（串行队列）", async () => {
    const directory = await makeStateDirectory();
    const store = new UserPendingItemsStore({ stateDirectory: directory });
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        store.appendItem(makeItem({ itemIdentifier: `item-${String(index)}` })),
      ),
    );
    expect(await store.listPending()).toHaveLength(12);
  });

  it("⑥ 文件损坏 ⇒ 明确报错（不静默当空表）", async () => {
    const directory = await makeStateDirectory();
    const store = new UserPendingItemsStore({ stateDirectory: directory });
    await store.appendItem(makeItem());
    await fs.appendFile(path.join(directory, "user-pending", "items.jsonl"), "{ 坏行\n", "utf8");
    const reopened = new UserPendingItemsStore({ stateDirectory: directory });
    await expect(reopened.listPending()).rejects.toMatchObject({
      errorCode: "user-pending-store-corrupted",
    });
  });
});
