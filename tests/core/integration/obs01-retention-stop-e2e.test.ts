/**
 * OBS-01（2026-11-30，NEXT60 R17）：**保留策略 × 停采 的端到端联动**。
 *
 * 卡片"仍未做"写明：保留策略（10MB/24h 清理）与"停采后不删历史"的端到端联动未实测。
 * 本文件补上：① 窗口外（>24h）样本被清理、窗口内保留；② 停采后（无新样本）再次执行保留策略
 * ⇒ `no-action`，**历史不被删除**；③ 备份失败/重写异常路径由既有用例覆盖，这里只断言联动。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ProcessSampleStore } from "../../../packages/core/src/orchestration/process-sample-store.js";
import { applyProcessSampleRetention } from "../../../packages/core/src/orchestration/process-sample-retention-apply.js";

let baseDirectory: string;
let store: ProcessSampleStore;

const nowIso = "2026-11-30T12:00:00.000Z";

beforeEach(async () => {
  baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-obs-retention-"));
  store = new ProcessSampleStore({ baseDirectory });
});

afterEach(async () => {
  await fs.rm(baseDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function sample(recordedAtIso: string, queueDepth: number) {
  return {
    observeEventVersion: 1 as const,
    eventType: "process" as const,
    recordedAtIso,
    processIdentifier: 4242,
    agentInstanceIdentifier: null,
    fields: { queueDepth },
    droppedSampleCount: 0,
  };
}

describe("OBS-01：保留策略与停采联动", () => {
  it("① 24h 窗口：窗口外清理、窗口内保留（且有备份）", async () => {
    await store.append(sample("2026-11-28T12:00:00.000Z", 1)); // 48h 前
    await store.append(sample("2026-11-30T10:00:00.000Z", 2)); // 2h 前
    await store.append(sample(nowIso, 3)); // 现在

    const report = await applyProcessSampleRetention({
      baseDirectory,
      nowIso,
      retentionHours: 24,
    });
    expect(report.kind).toBe("rewritten");
    expect(report.retainedSampleCount).toBe(2);
    expect(report.discardedLineCount).toBe(0);
    const remaining = await store.readWithIntegrity();
    expect(remaining.samples.map((entry) => entry.fields.queueDepth)).toEqual([2, 3]);
    expect(report.backupFilePath).not.toBeNull();
  });

  it("② 停采后（无新样本）再次执行 ⇒ no-action，历史不被删除", async () => {
    await store.append(sample("2026-11-30T10:00:00.000Z", 7));
    await store.append(sample(nowIso, 8));

    const stopped = await applyProcessSampleRetention({
      baseDirectory,
      nowIso,
      retentionHours: 24,
    });
    expect(stopped.kind).toBe("no-action");
    expect(stopped.retainedSampleCount).toBe(2);
    const remaining = await store.readWithIntegrity();
    expect(remaining.samples).toHaveLength(2);

    /** 停采期间再跑一次也必须是 no-action（不会因为"没有新样本"而清空）。 */
    const again = await applyProcessSampleRetention({
      baseDirectory,
      nowIso,
      retentionHours: 24,
    });
    expect(again.kind).toBe("no-action");
    expect((await store.readWithIntegrity()).samples).toHaveLength(2);
  });

  it("③ 预算约束：超预算时清理最旧样本，保留最新（不整表清空）", async () => {
    await store.append(sample("2026-11-30T11:00:00.000Z", 1));
    await store.append(sample("2026-11-30T11:30:00.000Z", 2));
    await store.append(sample(nowIso, 3));

    /** 预算 = 恰好一行（最新样本）的字节数 ⇒ 只保留最新一行。 */
    const oneLineBytes = Buffer.byteLength(JSON.stringify(sample(nowIso, 3)) + "\n", "utf8");
    const report = await applyProcessSampleRetention({
      baseDirectory,
      nowIso,
      retentionHours: 24,
      budgetBytes: oneLineBytes,
    });
    expect(report.kind).toBe("rewritten");
    expect(report.retainedSampleCount).toBe(1);
    const kept = await store.readWithIntegrity();
    expect(kept.samples).toHaveLength(1);
    expect(kept.samples[0]?.fields.queueDepth).toBe(3);
  });
});
