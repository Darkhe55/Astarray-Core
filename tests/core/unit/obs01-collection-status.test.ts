/**
 * OBS-01（2026-11-30，NEXT60 R20）：**停采状态呈现**的纯判定层。
 *
 * 卡片"仍未做"：预算耗尽后的停采状态呈现（CLI/GUI 展示）未接。
 * 本文件先把"到底采没采、为什么没采"判定成**可展示状态**（不接 UI，先有真值来源）。
 * 先红后绿。
 */
import { describe, expect, it } from "vitest";

import { resolveObsCollectionStatus } from "../../../packages/core/src/orchestration/observability-collection-status.js";

const nowIso = "2026-11-30T12:00:00.000Z";

describe("OBS-01：停采状态判定", () => {
  it("① 用户关闭采集 ⇒ disabled-by-decision，且不采", async () => {
    const status = resolveObsCollectionStatus({
      isCollectionEnabled: false,
      storageBytesUsed: 0,
      lastSampleAtIso: null,
      nowIso,
    });
    expect(status).toMatchObject({ kind: "disabled-by-decision", isCollecting: false });
  });

  it("② 已用 ≥ 预算 ⇒ budget-exhausted（停采并给出数值）", () => {
    const status = resolveObsCollectionStatus({
      isCollectionEnabled: true,
      storageBytesUsed: 10 * 1024 * 1024,
      storageBudgetBytes: 10 * 1024 * 1024,
      lastSampleAtIso: null,
      nowIso,
    });
    expect(status).toMatchObject({
      kind: "budget-exhausted",
      isCollecting: false,
      storageBytesUsed: 10 * 1024 * 1024,
      storageBudgetBytes: 10 * 1024 * 1024,
    });
  });

  it("③ 已用未知（null）⇒ storage-unknown，but 仍可采（unknown ≠ 零）", () => {
    const status = resolveObsCollectionStatus({
      isCollectionEnabled: true,
      storageBytesUsed: null,
      storageBudgetBytes: 10 * 1024 * 1024,
      lastSampleAtIso: null,
      nowIso,
    });
    expect(status).toMatchObject({ kind: "storage-unknown", isCollecting: true });
  });

  it("④ 未到采样间隔 ⇒ interval-not-elapsed，并给出剩余秒数", () => {
    const status = resolveObsCollectionStatus({
      isCollectionEnabled: true,
      storageBytesUsed: 0,
      storageBudgetBytes: 1024,
      lastSampleAtIso: "2026-11-30T11:59:57.000Z",
      nowIso,
      minimumSampleIntervalSeconds: 10,
    });
    expect(status).toMatchObject({ kind: "interval-not-elapsed", isCollecting: false });
    if (status.kind !== "interval-not-elapsed") return;
    expect(status.remainingSeconds).toBe(7);
  });

  it("⑤ 正常可采 ⇒ collecting（附预算余量）", () => {
    const status = resolveObsCollectionStatus({
      isCollectionEnabled: true,
      storageBytesUsed: 1024,
      storageBudgetBytes: 4096,
      lastSampleAtIso: null,
      nowIso,
    });
    expect(status).toMatchObject({ kind: "collecting", isCollecting: true });
    if (status.kind !== "collecting") return;
    expect(status.remainingBudgetBytes).toBe(3072);
  });

  it("⑥ 时间不可解析 ⇒ invalid-input（不把坏时间当成'刚好到点'）", () => {
    const status = resolveObsCollectionStatus({
      isCollectionEnabled: true,
      storageBytesUsed: 0,
      storageBudgetBytes: 1024,
      lastSampleAtIso: "not-a-time",
      nowIso,
    });
    expect(status).toMatchObject({ kind: "invalid-input", isCollecting: false });
  });
});
