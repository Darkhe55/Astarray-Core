/**
 * OBS-01（2026-11-30，NEXT60 R20）：**停采状态呈现**的纯判定层。
 *
 * 由来：卡片"仍未做：预算耗尽后的停采状态呈现（CLI/GUI 展示）未接"。
 * 先有**真值来源**（为什么没采、还能不能采、余量多少），展示层再消费它；
 * 与 `evaluatePerfCollection` 同口径，但**不重复**它的 skip 原因字符串，而是产出可展示状态。
 *
 * 纪律：
 * - 用户关闭 ⇒ `disabled-by-decision`（**不采**，且区别于"预算耗尽"）；
 * - 已用 **≥** 预算 ⇒ `budget-exhausted`（**停采**，数值原样带出）；
 * - 已用未知（`null`）⇒ `storage-unknown`，**仍可采**（unknown ≠ 零，也不误判超限）；
 * - 未到间隔 ⇒ `interval-not-elapsed`（给出剩余秒数）；
 * - 时间不可解析 ⇒ `invalid-input`（**不**把坏时间当成"刚好到点"）。
 */

export type ObsCollectionStatus =
  | { readonly kind: "collecting"; readonly isCollecting: true; readonly remainingBudgetBytes: number | null; readonly reason: string }
  | { readonly kind: "disabled-by-decision"; readonly isCollecting: false; readonly reason: string }
  | {
      readonly kind: "budget-exhausted";
      readonly isCollecting: false;
      readonly storageBytesUsed: number;
      readonly storageBudgetBytes: number;
      readonly reason: string;
    }
  | { readonly kind: "storage-unknown"; readonly isCollecting: true; readonly reason: string }
  | { readonly kind: "interval-not-elapsed"; readonly isCollecting: false; readonly remainingSeconds: number; readonly reason: string }
  | { readonly kind: "invalid-input"; readonly isCollecting: false; readonly reason: string };

export function resolveObsCollectionStatus(input: {
  readonly isCollectionEnabled: boolean;
  readonly storageBytesUsed: number | null;
  readonly storageBudgetBytes?: number;
  readonly lastSampleAtIso: string | null;
  readonly nowIso: string;
  readonly minimumSampleIntervalSeconds?: number;
}): ObsCollectionStatus {
  if (!input.isCollectionEnabled) {
    return {
      kind: "disabled-by-decision",
      isCollecting: false,
      reason: "用户关闭了观测采集：默认关（停采不代表数据被删除）。",
    };
  }

  const budgetBytes = input.storageBudgetBytes ?? 10 * 1024 * 1024;
  if (input.storageBytesUsed === null) {
    return {
      kind: "storage-unknown",
      isCollecting: true,
      reason: "存储占用未知：不误判超限，仍按间隔采样（unknown ≠ 零）。",
    };
  }
  if (input.storageBytesUsed >= budgetBytes) {
    return {
      kind: "budget-exhausted",
      isCollecting: false,
      storageBytesUsed: input.storageBytesUsed,
      storageBudgetBytes: budgetBytes,
      reason: "存储预算已用尽：停止可选采集并报告（历史样本保留）。",
    };
  }

  if (input.lastSampleAtIso !== null) {
    const last = Date.parse(input.lastSampleAtIso);
    const now = Date.parse(input.nowIso);
    if (Number.isNaN(last) || Number.isNaN(now)) {
      return {
        kind: "invalid-input",
        isCollecting: false,
        reason: "采样时间不可解析：拒绝按'已到间隔'处理。",
      };
    }
    const intervalSeconds = input.minimumSampleIntervalSeconds ?? 5;
    const elapsedSeconds = Math.floor((now - last) / 1000);
    if (elapsedSeconds < intervalSeconds) {
      return {
        kind: "interval-not-elapsed",
        isCollecting: false,
        remainingSeconds: intervalSeconds - elapsedSeconds,
        reason: "未到最小采样间隔：跳过本次（不是故障）。",
      };
    }
  }

  return {
    kind: "collecting",
    isCollecting: true,
    remainingBudgetBytes: budgetBytes - input.storageBytesUsed,
    reason: "采集进行中。",
  };
}
