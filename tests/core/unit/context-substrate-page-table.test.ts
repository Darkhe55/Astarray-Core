/**
 * ADR-0212 阶段 2：页表层（句柄空间 + fault 观测）单元测试。
 *
 * 反例先行：未知句柄不得抛错/发事件；重复登记不得重复事件；
 * 已驻留再注入不得发 fault（只发 hit）。
 */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ContextSubstrateEventStore } from "../../../packages/core/src/orchestration/context-substrate-event-store.js";
import {
  ContextSubstratePageTable,
  deriveContextBlockHandle,
  type SubstrateHandleEvent,
} from "../../../packages/core/src/orchestration/context-substrate-page-table.js";

const identityA = {
  agentInstanceIdentifier: "agent-1",
  contextNodeIdentifier: "node-a",
  sourceRevision: 3,
} as const;

const identityBSameContent = { ...identityA };

const identityC = {
  agentInstanceIdentifier: "agent-1",
  contextNodeIdentifier: "node-c",
  sourceRevision: 1,
} as const;

describe("deriveContextBlockHandle", () => {
  it("同一内容身份派生同一句柄（幂等、确定性）", () => {
    expect(deriveContextBlockHandle(identityA)).toBe(
      deriveContextBlockHandle(identityBSameContent),
    );
  });

  it("任一身份字段变化 ⇒ 句柄不同", () => {
    const base = deriveContextBlockHandle(identityA);
    expect(deriveContextBlockHandle({ ...identityA, sourceRevision: 4 })).not.toBe(base);
    expect(
      deriveContextBlockHandle({ ...identityA, contextNodeIdentifier: "node-x" }),
    ).not.toBe(base);
    expect(
      deriveContextBlockHandle({ ...identityA, agentInstanceIdentifier: "agent-2" }),
    ).not.toBe(base);
  });

  it("句柄格式为 ctxblk-<24 hex>", () => {
    expect(deriveContextBlockHandle(identityA)).toMatch(/^ctxblk-[0-9a-f]{24}$/);
  });
});

describe("ContextSubstratePageTable", () => {
  let events: SubstrateHandleEvent[];
  let table: ContextSubstratePageTable;

  beforeEach(() => {
    events = [];
    table = new ContextSubstratePageTable({
      eventSink: (event) => {
        // 页表只发句柄事件；overflow/pressure 信号由召回流水线直接写 sink
        if (event.eventType !== "working-set-overflow" && event.eventType !== "weak-cache-pressure") {
          events.push(event);
        }
      },
    });
  });

  it("登记后备块发出 handle-registered，初始驻留态为 evicted", () => {
    const handle = table.registerBackingBlock({
      identity: identityA,
      costTier: "L2",
      tokenSize: 120,
      nowIso: "2026-12-12T00:00:00.000Z",
    });
    expect(handle).toBe(deriveContextBlockHandle(identityA));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      schemaVersion: 1,
      eventType: "handle-registered",
      handle,
      costTier: "L2",
      tokenSize: 120,
    });
    expect(table.lookup(handle)?.residency).toBe("evicted");
  });

  it("反例：同内容重复登记 ⇒ 同句柄、不追加目录项、不重复事件", () => {
    const first = table.registerBackingBlock({
      identity: identityA,
      costTier: "L2",
      tokenSize: 120,
      nowIso: "2026-12-12T00:00:00.000Z",
    });
    const second = table.registerBackingBlock({
      identity: identityBSameContent,
      costTier: "L3",
      tokenSize: 130,
      nowIso: "2026-12-12T00:00:01.000Z",
    });
    expect(second).toBe(first);
    expect(table.listEntries()).toHaveLength(1);
    expect(events.filter((event) => event.eventType === "handle-registered")).toHaveLength(1);
    // 重复登记只刷新体积；成本档保持首次登记的值
    expect(table.lookup(first)?.tokenSize).toBe(130);
    expect(table.lookup(first)?.costTier).toBe("L2");
  });

  it("evicted → markResident 发 handle-fault（带成本档与 tokenSize）", () => {
    const handle = table.registerBackingBlock({
      identity: identityA,
      costTier: "L3",
      tokenSize: 88,
      nowIso: "2026-12-12T00:00:00.000Z",
    });
    const result = table.markResident(handle, "2026-12-12T00:00:01.000Z");
    expect(result).toEqual({ kind: "resident", wasFault: true });
    const fault = events.find((event) => event.eventType === "handle-fault");
    expect(fault).toMatchObject({ handle, costTier: "L3", tokenSize: 88 });
    expect(table.lookup(handle)?.residency).toBe("resident");
  });

  it("反例：已驻留再 markResident 只发 handle-hit，不再发 fault", () => {
    const handle = table.registerBackingBlock({
      identity: identityA,
      costTier: "L2",
      tokenSize: 10,
      nowIso: "2026-12-12T00:00:00.000Z",
    });
    table.markResident(handle, "2026-12-12T00:00:01.000Z");
    const result = table.markResident(handle, "2026-12-12T00:00:02.000Z");
    expect(result).toEqual({ kind: "resident", wasFault: false });
    expect(events.filter((event) => event.eventType === "handle-fault")).toHaveLength(1);
    expect(events.filter((event) => event.eventType === "handle-hit")).toHaveLength(1);
  });

  it("反例：未知句柄 markResident 返回 unknown-handle，不抛错、不发事件", () => {
    const result = table.markResident("ctxblk-000000000000000000000000", "2026-12-12T00:00:00.000Z");
    expect(result).toEqual({ kind: "unknown-handle" });
    expect(events).toHaveLength(0);
  });

  it("syncResidency 把缺席者记 evicted，随后再注入又发 fault（驱逐-召回循环可观测）", () => {
    const handleA = table.registerBackingBlock({
      identity: identityA,
      costTier: "L2",
      tokenSize: 10,
      nowIso: "2026-12-12T00:00:00.000Z",
    });
    const handleC = table.registerBackingBlock({
      identity: identityC,
      costTier: "L2",
      tokenSize: 20,
      nowIso: "2026-12-12T00:00:00.000Z",
    });
    table.markResident(handleA, "2026-12-12T00:00:01.000Z");
    table.markResident(handleC, "2026-12-12T00:00:01.000Z");
    // 下一次装配只含 A ⇒ C 缺席被驱逐
    table.syncResidency(new Set([handleA]), "2026-12-12T00:00:02.000Z");
    expect(table.lookup(handleA)?.residency).toBe("resident");
    expect(table.lookup(handleC)?.residency).toBe("evicted");
    expect(events.filter((event) => event.eventType === "handle-evicted")).toHaveLength(1);
    // C 再次被召回 ⇒ 第二次 fault
    const result = table.markResident(handleC, "2026-12-12T00:00:03.000Z");
    expect(result).toEqual({ kind: "resident", wasFault: true });
    expect(events.filter((event) => event.eventType === "handle-fault")).toHaveLength(3);
  });

  it("反例：markEvicted 幂等（已 evicted 不再发事件），未知句柄静默", () => {
    const handle = table.registerBackingBlock({
      identity: identityA,
      costTier: "L2",
      tokenSize: 10,
      nowIso: "2026-12-12T00:00:00.000Z",
    });
    table.markEvicted(handle, "2026-12-12T00:00:01.000Z");
    table.markEvicted("ctxblk-ffffffffffffffffffffffff", "2026-12-12T00:00:01.000Z");
    expect(events.filter((event) => event.eventType === "handle-evicted")).toHaveLength(0);
  });

  it("无 eventSink 时全部操作不抛错（诊断不破坏装配）", () => {
    const silent = new ContextSubstratePageTable();
    const handle = silent.registerBackingBlock({
      identity: identityA,
      costTier: "L1",
      tokenSize: 1,
      nowIso: "2026-12-12T00:00:00.000Z",
    });
    expect(silent.markResident(handle, "2026-12-12T00:00:01.000Z")).toEqual({
      kind: "resident",
      wasFault: true,
    });
    silent.syncResidency(new Set(), "2026-12-12T00:00:02.000Z");
    expect(silent.lookup(handle)?.residency).toBe("evicted");
  });
});

describe("ContextSubstrateEventStore", () => {
  let tempDirectory: string;

  beforeEach(async () => {
    tempDirectory = await mkdtemp(path.join(os.tmpdir(), "substrate-event-store-"));
  });

  afterEach(async () => {
    await rm(tempDirectory, { recursive: true, force: true });
  });

  function buildEvent(overrides: Partial<SubstrateHandleEvent> = {}): SubstrateHandleEvent {
    return {
      schemaVersion: 1,
      eventType: "handle-registered",
      recordedAtIso: "2026-12-12T00:00:00.000Z",
      handle: deriveContextBlockHandle(identityA),
      agentInstanceIdentifier: identityA.agentInstanceIdentifier,
      contextNodeIdentifier: identityA.contextNodeIdentifier,
      sourceRevision: identityA.sourceRevision,
      costTier: "L2",
      tokenSize: 42,
      ...overrides,
    };
  }

  it("append → readAll 回环（落 <base>/context-substrate/handle-events.jsonl）", async () => {
    const store = new ContextSubstrateEventStore({ baseDirectory: tempDirectory });
    await store.append(buildEvent());
    await store.append(buildEvent({ eventType: "handle-fault" }));
    const events = await store.readAll();
    expect(events).toHaveLength(2);
    expect(events[0]?.eventType).toBe("handle-registered");
    expect(events[1]?.eventType).toBe("handle-fault");
    const raw = await readFile(
      path.join(tempDirectory, "context-substrate", "handle-events.jsonl"),
      "utf8",
    );
    expect(raw.trim().split("\n")).toHaveLength(2);
  });

  it("反例：文件不存在时 readAll 返回空（不抛错）", async () => {
    const store = new ContextSubstrateEventStore({ baseDirectory: tempDirectory });
    await expect(store.readAll()).resolves.toEqual([]);
  });

  it("反例：损坏行跳过，其余事件仍可读", async () => {
    const store = new ContextSubstrateEventStore({ baseDirectory: tempDirectory });
    await store.append(buildEvent());
    const filePath = path.join(tempDirectory, "context-substrate", "handle-events.jsonl");
    await writeFile(filePath, "{not-json}\n" + (await readFile(filePath, "utf8")), "utf8");
    const events = await store.readAll();
    expect(events).toHaveLength(1);
    expect(events[0]?.eventType).toBe("handle-registered");
  });
});
