/**
 * PROJECT-01（2026-11-30，NEXT60 R18）：**授权存储的并发首读**。
 *
 * 真实缺陷：`loadFromDisk` 在 await 读盘**之前**就把 `isLoaded` 置 true，
 * 于是同一新实例上的并发调用者会立刻返回**空表** ⇒ 交叉借阅偶发 "授权不存在"。
 * 本用例先红后绿。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CrossProjectAuthorizationStore } from "../../../packages/core/src/orchestration/cross-project-authorization-store.js";

let baseDirectory: string;

beforeEach(async () => {
  baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-authz-concurrency-"));
});

afterEach(async () => {
  await fs.rm(baseDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function grant(store: CrossProjectAuthorizationStore, identifier: string): Promise<void> {
  const outcome = await store.grantAuthorization({
    authorizationIdentifier: identifier,
    sourceProjectIdentifier: "project-a",
    sourceProjectRevision: 1,
    targetProjectIdentifier: "project-b",
    targetProjectRevision: 1,
    operationKind: "import-copy",
    resourceScope: { pathPrefixes: ["docs/"], realPaths: [], isDynamicSharedDirectory: false },
    argumentsHash: "hash",
    expiresAtIso: "2030-01-01T00:00:00.000Z",
    grantedByUserId: "user-1",
    taskIdentifier: "T-1",
  });
  expect(outcome.outcome).toBe("granted");
}

describe("PROJECT-01：授权存储并发首读", () => {
  it("① 新实例并发 ensureLoaded + 读取 ⇒ 必须看到已落盘授权（不得返回空表）", async () => {
    const writer = new CrossProjectAuthorizationStore({ baseDirectory });
    await grant(writer, "auth-1");

    const reader = new CrossProjectAuthorizationStore({ baseDirectory });
    const [loaded, authorization] = await Promise.all([
      reader.ensureLoaded(),
      reader.getAuthorization("auth-1"),
    ]);
    void loaded;
    expect(authorization).not.toBeNull();
  });

  it("② 并发 listAuthorizations ⇒ 每个调用者都看到全部授权", async () => {
    const writer = new CrossProjectAuthorizationStore({ baseDirectory });
    await grant(writer, "auth-1");
    await grant(writer, "auth-2");

    const reader = new CrossProjectAuthorizationStore({ baseDirectory });
    const results = await Promise.all([
      reader.listAuthorizations({}),
      reader.listAuthorizations({}),
      reader.listAuthorizations({}),
    ]);
    for (const records of results) {
      expect(records.map((record) => record.authorizationIdentifier).sort()).toEqual([
        "auth-1",
        "auth-2",
      ]);
    }
  });
});
