/**
 * 项目独立授权惯例库（13.10）单元测试：持久化、去重、来源校验、自动批准短路、
 * 裁决上下文隔离、使用计数与跨项目隔离。
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  buildPermissionGuidanceFingerprint,
  PermissionGuidanceStore,
} from "../../../packages/core/src/orchestration/permission-guidance-store.js";

type AppendInput = Parameters<PermissionGuidanceStore["appendPrecedent"]>[0];

let temporaryDirectory: string;
let currentNow: string;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "astarray-guidance-"),
  );
  currentNow = "2026-12-22T00:00:00.000Z";
});

afterEach(async () => {
  await fs
    .rm(temporaryDirectory, { recursive: true, force: true })
    .catch(() => {});
});

function createStore(stateDirectory = temporaryDirectory): PermissionGuidanceStore {
  return new PermissionGuidanceStore({
    stateDirectory,
    nowIso: () => currentNow,
  });
}

function makeInput(overrides: Partial<AppendInput> = {}): AppendInput {
  return {
    projectIdentifier: "project-a",
    requesterAgentInstanceId: "worker-1",
    adjudicatorAgentInstanceId: "leader-1",
    toolName: "fs.write",
    argumentsFingerprint: buildPermissionGuidanceFingerprint({
      toolName: "fs.write",
      argumentsJson: '{"path":"a.txt"}',
    }),
    disposition: "approve",
    reason: "用户允许写入 a.txt",
    origin: "user-decision",
    evidenceQuote: null,
    permissionProfileRevision: 3,
    ...overrides,
  };
}

describe("buildPermissionGuidanceFingerprint 参数指纹", () => {
  it("按 toolName + 换行 + argumentsJson 计算精确 sha256，任一变化即不同", () => {
    const fingerprint = buildPermissionGuidanceFingerprint({
      toolName: "fs.write",
      argumentsJson: '{"path":"a.txt"}',
    });
    const expected = createHash("sha256")
      .update('fs.write\n{"path":"a.txt"}')
      .digest("hex");

    expect(fingerprint).toBe(expected);
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(
      buildPermissionGuidanceFingerprint({
        toolName: "fs.read",
        argumentsJson: '{"path":"a.txt"}',
      }),
    ).not.toBe(fingerprint);
    expect(
      buildPermissionGuidanceFingerprint({
        toolName: "fs.write",
        argumentsJson: '{"path": "a.txt"}',
      }),
    ).not.toBe(fingerprint);
  });
});

describe("appendPrecedent 持久化、去重与来源校验", () => {
  it("落盘到 <state>/permission-guidance/<project>.json 并可 listAll 读回", async () => {
    const store = createStore();
    const appended = await store.appendPrecedent(
      makeInput({
        origin: "user-instruction",
        evidenceQuote: "以后这个文件直接写",
      }),
    );

    const expectedFile = path.join(
      temporaryDirectory,
      "permission-guidance",
      "project-a.json",
    );
    const raw = JSON.parse(await fs.readFile(expectedFile, "utf8")) as {
      projectIdentifier: string;
      entries: unknown[];
    };
    expect(raw.projectIdentifier).toBe("project-a");
    expect(raw.entries).toHaveLength(1);

    const reloadedStore = createStore();
    const all = await reloadedStore.listAll("project-a");
    expect(all).toHaveLength(1);
    expect(all[0]).toEqual(appended);
    expect(all[0]).toMatchObject({
      createdAtIso: currentNow,
      lastUsedAtIso: null,
      useCount: 0,
      evidenceQuote: "以后这个文件直接写",
    });
  });

  it("同（requester/adjudicator/tool/指纹/disposition）重复 append 去重并刷新字段", async () => {
    const store = createStore();
    const first = await store.appendPrecedent(makeInput());

    currentNow = "2026-12-22T01:00:00.000Z";
    const refreshed = await store.appendPrecedent(
      makeInput({
        reason: "再次确认允许",
        permissionProfileRevision: 4,
      }),
    );
    expect(refreshed.entryIdentifier).toBe(first.entryIdentifier);
    expect(refreshed.createdAtIso).toBe(first.createdAtIso);
    expect(refreshed.reason).toBe("再次确认允许");
    expect(refreshed.permissionProfileRevision).toBe(4);
    expect(refreshed.lastUsedAtIso).toBe("2026-12-22T01:00:00.000Z");

    const all = await store.listAll("project-a");
    expect(all).toHaveLength(1);

    await store.appendPrecedent(makeInput({ disposition: "reject", reason: "改为拒绝" }));
    await store.appendPrecedent(makeInput({ toolName: "fs.read" }));
    expect(await store.listAll("project-a")).toHaveLength(3);
  });

  it("user-instruction 缺 evidenceQuote（null / 空串 / 纯空白）抛错且不落盘", async () => {
    const store = createStore();
    for (const evidenceQuote of [null, "", "   "]) {
      await expect(
        store.appendPrecedent(
          makeInput({ origin: "user-instruction", evidenceQuote }),
        ),
      ).rejects.toThrow(/evidenceQuote/);
    }
    expect(await store.listAll("project-a")).toHaveLength(0);
    expect(await store.listAll("project-b")).toHaveLength(0);
  });

  it("非 user-instruction 来源允许 evidenceQuote 为 null", async () => {
    const store = createStore();
    const entry = await store.appendPrecedent(
      makeInput({ origin: "superior-decision", evidenceQuote: null }),
    );
    expect(entry.origin).toBe("superior-decision");
    expect(await store.listAll("project-a")).toHaveLength(1);
  });
});

describe("findAutoApprovePrecedent 自动批准短路", () => {
  it("指纹匹配且权限组版本一致 ⇒ 命中；指纹或工具不同 ⇒ null", async () => {
    const store = createStore();
    const input = makeInput();
    const appended = await store.appendPrecedent(input);

    const hit = await store.findAutoApprovePrecedent({
      projectIdentifier: input.projectIdentifier,
      requesterAgentInstanceId: "worker-1",
      toolName: input.toolName,
      argumentsFingerprint: input.argumentsFingerprint,
      currentPermissionProfileRevision: 3,
    });
    expect(hit).toEqual(appended);

    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: "project-a",
        requesterAgentInstanceId: "worker-1",
        toolName: input.toolName,
        argumentsFingerprint: "0".repeat(64),
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toBeNull();

    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: "project-a",
        requesterAgentInstanceId: "worker-1",
        toolName: "fs.delete",
        argumentsFingerprint: input.argumentsFingerprint,
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toBeNull();
  });

  it("权限组版本不一致 ⇒ null", async () => {
    const store = createStore();
    const input = makeInput({ permissionProfileRevision: 3 });
    await store.appendPrecedent(input);

    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: input.projectIdentifier,
        requesterAgentInstanceId: "worker-1",
        toolName: input.toolName,
        argumentsFingerprint: input.argumentsFingerprint,
        currentPermissionProfileRevision: 4,
      }),
    ).resolves.toBeNull();
  });

  it("entry 或 current 任一侧权限组版本为 null ⇒ null", async () => {
    const store = createStore();
    const unknownEntry = makeInput({ permissionProfileRevision: null });
    await store.appendPrecedent(unknownEntry);

    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: unknownEntry.projectIdentifier,
        requesterAgentInstanceId: "worker-1",
        toolName: unknownEntry.toolName,
        argumentsFingerprint: unknownEntry.argumentsFingerprint,
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toBeNull();

    const knownInput = makeInput({
      argumentsFingerprint: "f".repeat(64),
      permissionProfileRevision: 3,
    });
    await store.appendPrecedent(knownInput);
    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: knownInput.projectIdentifier,
        requesterAgentInstanceId: "worker-1",
        toolName: knownInput.toolName,
        argumentsFingerprint: knownInput.argumentsFingerprint,
        currentPermissionProfileRevision: null,
      }),
    ).resolves.toBeNull();
  });

  it("同指纹存在 reject ⇒ null（即使同时存在版本一致的 approve）", async () => {
    const store = createStore();
    const approveInput = makeInput();
    await store.appendPrecedent(approveInput);
    await store.appendPrecedent(
      makeInput({
        disposition: "reject",
        reason: "后来拒绝了同参数操作",
        permissionProfileRevision: null,
      }),
    );
    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: approveInput.projectIdentifier,
        requesterAgentInstanceId: "worker-1",
        toolName: approveInput.toolName,
        argumentsFingerprint: approveInput.argumentsFingerprint,
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toBeNull();

    const otherFingerprint = "a".repeat(64);
    await store.appendPrecedent(
      makeInput({ argumentsFingerprint: otherFingerprint, disposition: "reject" }),
    );
    await store.appendPrecedent(
      makeInput({ argumentsFingerprint: otherFingerprint, disposition: "approve" }),
    );
    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: approveInput.projectIdentifier,
        requesterAgentInstanceId: "worker-1",
        toolName: approveInput.toolName,
        argumentsFingerprint: otherFingerprint,
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toBeNull();
  });

  it("requester 为 null 的通配 approve 可命中具体请求方，绑定其他具体 requester 的不命中", async () => {
    const store = createStore();
    const wildcard = await store.appendPrecedent(
      makeInput({ requesterAgentInstanceId: null }),
    );
    const boundToOther = makeInput({
      requesterAgentInstanceId: "worker-other",
      argumentsFingerprint: "b".repeat(64),
    });
    await store.appendPrecedent(boundToOther);

    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: wildcard.projectIdentifier,
        requesterAgentInstanceId: "worker-99",
        toolName: wildcard.toolName,
        argumentsFingerprint: wildcard.argumentsFingerprint,
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toMatchObject({ entryIdentifier: wildcard.entryIdentifier });

    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: wildcard.projectIdentifier,
        requesterAgentInstanceId: "worker-99",
        toolName: boundToOther.toolName,
        argumentsFingerprint: boundToOther.argumentsFingerprint,
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toBeNull();
  });
});

describe("listRelevantForAdjudication 裁决上下文隔离", () => {
  it("只返回 adjudicator/requester 精确匹配或为 null（通配）的条目", async () => {
    const store = createStore();
    const exact = await store.appendPrecedent(makeInput());
    const wildcardBoth = await store.appendPrecedent(
      makeInput({ adjudicatorAgentInstanceId: null, requesterAgentInstanceId: null, toolName: "git.status" }),
    );
    const wildcardAdjudicator = await store.appendPrecedent(
      makeInput({ adjudicatorAgentInstanceId: null }),
    );
    const wildcardRequester = await store.appendPrecedent(
      makeInput({ requesterAgentInstanceId: null }),
    );
    await store.appendPrecedent(
      makeInput({ adjudicatorAgentInstanceId: "other-leader" }),
    );
    await store.appendPrecedent(
      makeInput({ requesterAgentInstanceId: "other-worker" }),
    );
    await store.appendPrecedent(
      makeInput({
        adjudicatorAgentInstanceId: "other-leader",
        requesterAgentInstanceId: "other-worker",
      }),
    );

    const relevant = await store.listRelevantForAdjudication({
      projectIdentifier: "project-a",
      adjudicatorAgentInstanceId: "leader-1",
      requesterAgentInstanceId: "worker-1",
      toolName: "fs.write",
      maxEntries: 20,
    });
    const ids = relevant.map((entry) => entry.entryIdentifier).sort();
    expect(ids).toEqual(
      [
        exact.entryIdentifier,
        wildcardAdjudicator.entryIdentifier,
        wildcardRequester.entryIdentifier,
      ].sort(),
    );
    expect(ids).not.toContain(wildcardBoth.entryIdentifier);

    const toolWildcardRelevant = await store.listRelevantForAdjudication({
      projectIdentifier: "project-a",
      adjudicatorAgentInstanceId: "leader-1",
      requesterAgentInstanceId: "worker-1",
      toolName: "git.status",
      maxEntries: 20,
    });
    expect(toolWildcardRelevant.map((e) => e.entryIdentifier)).toEqual([
      wildcardBoth.entryIdentifier,
    ]);
  });

  it("toolName 为 '*' 的通配条目对任意工具返回，绑定其他具体工具的不返回", async () => {
    const store = createStore();
    const starTool = await store.appendPrecedent(makeInput({ toolName: "*" }));
    const exactTool = await store.appendPrecedent(makeInput({ toolName: "fs.write" }));
    await store.appendPrecedent(makeInput({ toolName: "fs.read" }));

    const relevant = await store.listRelevantForAdjudication({
      projectIdentifier: "project-a",
      adjudicatorAgentInstanceId: "leader-1",
      requesterAgentInstanceId: "worker-1",
      toolName: "fs.write",
      maxEntries: 20,
    });
    expect(relevant.map((e) => e.entryIdentifier).sort()).toEqual(
      [starTool.entryIdentifier, exactTool.entryIdentifier].sort(),
    );
  });

  it("按 lastUsedAtIso ?? createdAtIso 降序排列并按 maxEntries 截断", async () => {
    const store = createStore();
    currentNow = "2026-12-22T00:01:00.000Z";
    const oldest = await store.appendPrecedent(makeInput({ argumentsFingerprint: "fp-1" }));
    currentNow = "2026-12-22T00:02:00.000Z";
    const second = await store.appendPrecedent(makeInput({ argumentsFingerprint: "fp-2" }));
    currentNow = "2026-12-22T00:03:00.000Z";
    const third = await store.appendPrecedent(makeInput({ argumentsFingerprint: "fp-3" }));
    currentNow = "2026-12-22T00:04:00.000Z";
    const newestCreated = await store.appendPrecedent(makeInput({ argumentsFingerprint: "fp-4" }));

    currentNow = "2026-12-22T00:05:00.000Z";
    await store.markUsed("project-a", oldest.entryIdentifier);

    const relevant = await store.listRelevantForAdjudication({
      projectIdentifier: "project-a",
      adjudicatorAgentInstanceId: "leader-1",
      requesterAgentInstanceId: "worker-1",
      toolName: "fs.write",
      maxEntries: 3,
    });
    expect(relevant.map((e) => e.entryIdentifier)).toEqual([
      oldest.entryIdentifier,
      newestCreated.entryIdentifier,
      third.entryIdentifier,
    ]);
    expect(relevant.map((e) => e.entryIdentifier)).not.toContain(second.entryIdentifier);

    await expect(
      store.listRelevantForAdjudication({
        projectIdentifier: "project-a",
        adjudicatorAgentInstanceId: "leader-1",
        requesterAgentInstanceId: "worker-1",
        toolName: "fs.write",
        maxEntries: 0,
      }),
    ).resolves.toEqual([]);
  });
});

describe("markUsed 使用记录", () => {
  it("useCount 累加 1 并刷新 lastUsedAtIso，持久化且不影响其他条目", async () => {
    const store = createStore();
    const target = await store.appendPrecedent(makeInput());
    const untouched = await store.appendPrecedent(makeInput({ toolName: "fs.read" }));

    currentNow = "2026-12-22T02:00:00.000Z";
    await store.markUsed("project-a", target.entryIdentifier);
    currentNow = "2026-12-22T03:00:00.000Z";
    await store.markUsed("project-a", target.entryIdentifier);

    const reloaded = createStore();
    const all = await reloaded.listAll("project-a");
    const updated = all.find((e) => e.entryIdentifier === target.entryIdentifier);
    const other = all.find((e) => e.entryIdentifier === untouched.entryIdentifier);

    expect(updated?.useCount).toBe(2);
    expect(updated?.lastUsedAtIso).toBe("2026-12-22T03:00:00.000Z");
    expect(other?.useCount).toBe(0);
    expect(other?.lastUsedAtIso).toBeNull();
  });
});

describe("跨项目隔离", () => {
  it("不同项目的 listAll、自动批准、裁决注入、reject 优先级与 markUsed 完全互不影响", async () => {
    const store = createStore();
    const sharedFingerprint = buildPermissionGuidanceFingerprint({
      toolName: "fs.write",
      argumentsJson: '{"path":"shared.txt"}',
    });
    const inA = await store.appendPrecedent(
      makeInput({
        projectIdentifier: "project-a",
        argumentsFingerprint: sharedFingerprint,
      }),
    );
    const inB = await store.appendPrecedent(
      makeInput({
        projectIdentifier: "project-b",
        argumentsFingerprint: sharedFingerprint,
        disposition: "reject",
        reason: "B 项目拒绝",
      }),
    );

    expect((await store.listAll("project-a")).map((e) => e.entryIdentifier)).toEqual([
      inA.entryIdentifier,
    ]);
    expect((await store.listAll("project-b")).map((e) => e.entryIdentifier)).toEqual([
      inB.entryIdentifier,
    ]);

    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: "project-a",
        requesterAgentInstanceId: "worker-1",
        toolName: "fs.write",
        argumentsFingerprint: sharedFingerprint,
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toMatchObject({ projectIdentifier: "project-a" });

    await expect(
      store.findAutoApprovePrecedent({
        projectIdentifier: "project-b",
        requesterAgentInstanceId: "worker-1",
        toolName: "fs.write",
        argumentsFingerprint: sharedFingerprint,
        currentPermissionProfileRevision: 3,
      }),
    ).resolves.toBeNull();

    const relevantB = await store.listRelevantForAdjudication({
      projectIdentifier: "project-b",
      adjudicatorAgentInstanceId: "leader-1",
      requesterAgentInstanceId: "worker-1",
      toolName: "fs.write",
      maxEntries: 10,
    });
    expect(relevantB.map((e) => e.entryIdentifier)).toEqual([inB.entryIdentifier]);

    currentNow = "2026-12-22T05:00:00.000Z";
    await store.markUsed("project-a", inA.entryIdentifier);
    expect((await store.listAll("project-b"))[0]?.useCount).toBe(0);
    expect((await store.listAll("project-a"))[0]?.useCount).toBe(1);
  });
});
