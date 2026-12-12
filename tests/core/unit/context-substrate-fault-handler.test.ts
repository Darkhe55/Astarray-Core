/**
 * ADR-0212 阶段 3：fault 链路（dereference → 分级取回 → 成本入账）单元测试。
 *
 * 反例先行：未知句柄不抛错；全部后备未命中返回显式 content-unavailable
 * （不伪造内容）；L1 缓存逐出后必须落到 L2 取回。
 */
import { describe, expect, it } from "vitest";

import { ContextSubstrateFaultHandler } from "../../../packages/core/src/orchestration/context-substrate-fault-handler.js";
import {
  ContextSubstratePageTable,
  deriveContextBlockHandle,
  type SubstrateHandleEvent,
} from "../../../packages/core/src/orchestration/context-substrate-page-table.js";

const NOW = "2026-12-12T00:00:00.000Z";
const LATER = "2026-12-12T00:00:01.000Z";

const identity = {
  agentInstanceIdentifier: "agent-1",
  contextNodeIdentifier: "node-a",
  sourceRevision: 2,
} as const;

function buildFixture(cacheBudget = 4096): {
  events: SubstrateHandleEvent[];
  pageTable: ContextSubstratePageTable;
  handler: ContextSubstrateFaultHandler;
  handle: string;
} {
  const events: SubstrateHandleEvent[] = [];
  const pageTable = new ContextSubstratePageTable({
    eventSink: (event) => {
      if (event.eventType !== "working-set-overflow" && event.eventType !== "weak-cache-pressure") {
        events.push(event);
      }
    },
  });
  const handler = new ContextSubstrateFaultHandler({
    pageTable,
    sessionCacheTokenBudget: cacheBudget,
  });
  const handle = pageTable.registerBackingBlock({
    identity,
    costTier: "L2",
    tokenSize: 10,
    nowIso: NOW,
  });
  return { events, pageTable, handler, handle };
}

describe("ContextSubstrateFaultHandler.dereference", () => {
  it("驻留 + L1 有副本 ⇒ resident-hit，不再发 fault 事件", async () => {
    const { events, pageTable, handler, handle } = buildFixture();
    pageTable.markResident(handle, NOW, { fetchPath: "L2" });
    handler.rememberContent(handle, "原文内容", 10, NOW);
    const faultEventCount = events.filter((e) => e.eventType === "handle-fault").length;
    const result = await handler.dereference(handle, LATER);
    expect(result).toEqual({ kind: "resident-hit", content: "原文内容" });
    expect(events.filter((e) => e.eventType === "handle-fault")).toHaveLength(faultEventCount);
  });

  it("反例：未知句柄 ⇒ unknown-handle，不抛错、不发事件", async () => {
    const { events, handler } = buildFixture();
    const result = await handler.dereference(
      "ctxblk-000000000000000000000000",
      LATER,
    );
    expect(result).toEqual({ kind: "unknown-handle" });
    expect(events).toHaveLength(1); // 仅 register 事件
  });

  it("已驱逐 + L1 命中 ⇒ minor fault（fetchPath=L1），内容字节一致", async () => {
    const { events, pageTable, handler, handle } = buildFixture();
    pageTable.markResident(handle, NOW, { fetchPath: "L2" });
    handler.rememberContent(handle, "缓存原文", 10, NOW);
    pageTable.markEvicted(handle, LATER);
    const result = await handler.dereference(handle, LATER);
    expect(result).toEqual({ kind: "fault", content: "缓存原文", fetchPath: "L1" });
    const fault = [...events].reverse().find((e) => e.eventType === "handle-fault");
    expect(fault).toMatchObject({ fetchPath: "L1" });
  });

  it("已驱逐 + L1 未命中 + L2 命中 ⇒ major fault，recallCount+1 且事件带 fetchPath=L2", async () => {
    const { events, pageTable, handler, handle } = buildFixture();
    const result = await handler.dereference(handle, LATER, {
      l2Fetch: () => "后备原文",
    });
    expect(result).toEqual({ kind: "fault", content: "后备原文", fetchPath: "L2" });
    expect(pageTable.lookup(handle)?.residency).toBe("resident");
    expect(pageTable.lookup(handle)?.recallCount).toBe(1);
    expect(pageTable.lookup(handle)?.lastRecallAtIso).toBe(LATER);
    expect(events.filter((e) => e.eventType === "handle-fault").slice(-1)[0]).toMatchObject({
      fetchPath: "L2",
    });
  });

  it("L2 未命中落到 L3 ⇒ fetchPath=L3，同样累计 recallCount", async () => {
    const { pageTable, handler, handle } = buildFixture();
    const result = await handler.dereference(handle, LATER, {
      l2Fetch: () => null,
      l3Fetch: () => "长期记忆原文",
    });
    expect(result).toEqual({ kind: "fault", content: "长期记忆原文", fetchPath: "L3" });
    expect(pageTable.lookup(handle)?.recallCount).toBe(1);
  });

  it("取回内容进 L1：下一次驱逐后的 dereference 是 minor fault 而非 major", async () => {
    const { pageTable, handler, handle } = buildFixture();
    await handler.dereference(handle, NOW, { l2Fetch: () => "后备原文" });
    pageTable.markEvicted(handle, LATER);
    const result = await handler.dereference(handle, LATER);
    expect(result).toEqual({ kind: "fault", content: "后备原文", fetchPath: "L1" });
    // L1 minor fault 不再累计 recallCount
    expect(pageTable.lookup(handle)?.recallCount).toBe(1);
  });

  it("反例：全部后备未命中 ⇒ content-unavailable（显式信号，不伪造内容、驻留不变）", async () => {
    const { events, pageTable, handler, handle } = buildFixture();
    const result = await handler.dereference(handle, LATER, {
      l2Fetch: () => null,
      l3Fetch: () => null,
    });
    expect(result).toEqual({ kind: "content-unavailable" });
    expect(pageTable.lookup(handle)?.residency).toBe("evicted");
    expect(events.filter((e) => e.eventType === "handle-fault")).toHaveLength(0);
  });

  it("L1 预算逐出最冷块：被逐出块再次取回必须落到 L2", async () => {
    const { pageTable, handler, handle } = buildFixture(10);
    // 预算 10：放入 10 token 的块后，再放第二个会把第一个挤出
    handler.rememberContent(handle, "甲", 10, NOW);
    const handleB = pageTable.registerBackingBlock({
      identity: { ...identity, contextNodeIdentifier: "node-b" },
      costTier: "L2",
      tokenSize: 10,
      nowIso: NOW,
    });
    handler.rememberContent(handleB, "乙", 10, LATER);
    expect(handler.getSessionCacheTokenCount()).toBe(10);
    const result = await handler.dereference(handle, LATER, {
      l2Fetch: () => "甲-后备",
    });
    expect(result).toEqual({ kind: "fault", content: "甲-后备", fetchPath: "L2" });
  });

  it("major fault 多次召回累计 recallCount（晋升输入）", async () => {
    const { pageTable, handler, handle } = buildFixture();
    for (const iso of [NOW, LATER, "2026-12-12T00:00:02.000Z"]) {
      await handler.dereference(handle, iso, { l2Fetch: () => "后备原文" });
      pageTable.markEvicted(handle, iso);
    }
    // 第一次之后内容已进 L1 ⇒ 后两次是 minor fault（不累计）
    expect(pageTable.lookup(handle)?.recallCount).toBe(1);
  });
});

describe("deriveContextBlockHandle 与 fault 事件（阶段 3 扩展）", () => {
  it("handle-fault 事件携带 fetchPath 与成本字段", () => {
    const events: SubstrateHandleEvent[] = [];
    const pageTable = new ContextSubstratePageTable({
      eventSink: (event) => {
        if (event.eventType !== "working-set-overflow" && event.eventType !== "weak-cache-pressure") {
          events.push(event);
        }
      },
    });
    const handle = pageTable.registerBackingBlock({
      identity,
      costTier: "L3",
      tokenSize: 88,
      nowIso: NOW,
    });
    pageTable.markResident(handle, LATER, { fetchPath: "L3" });
    const fault = events.find((e) => e.eventType === "handle-fault");
    expect(fault).toMatchObject({
      handle,
      fetchPath: "L3",
      costTier: "L3",
      tokenSize: 88,
    });
    expect(fault?.handle).toBe(deriveContextBlockHandle(identity));
  });
});
