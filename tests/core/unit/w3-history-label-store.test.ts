/**
 * W3 / 用户决策（2026-12-01）：段落标签持久化反例。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { HistorySegmentLabelStore } from "../../../packages/core/src/orchestration/history-segment-label-store.js";
import type { HistorySegmentLabels } from "../../../packages/core/src/orchestration/history-segment-labeler.js";

const directories: string[] = [];

async function makeStateDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "history-labels-"));
  directories.push(directory);
  return directory;
}

function labels(segmentIdentifier: string, extra: Partial<HistorySegmentLabels> = {}): HistorySegmentLabels {
  return {
    segmentIdentifier,
    labels: ["bugfix"],
    isDirectionDetermining: false,
    rationale: [],
    ...extra,
  };
}

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("段落标签持久化", () => {
  it("① 写入后按 Agent 读回", async () => {
    const store = new HistorySegmentLabelStore({ stateDirectory: await makeStateDirectory() });
    await store.upsert({
      agentInstanceIdentifier: "agent-1",
      labels: labels("session-1"),
      recordedAtIso: "2026-12-01T00:00:00.000Z",
    });
    const records = await store.listForAgent("agent-1");
    expect(records).toHaveLength(1);
    expect(records[0]?.labels).toEqual(["bugfix"]);
  });

  it("② Agent 隔离：查别的 Agent 读不到", async () => {
    const store = new HistorySegmentLabelStore({ stateDirectory: await makeStateDirectory() });
    await store.upsert({
      agentInstanceIdentifier: "agent-1",
      labels: labels("session-1"),
      recordedAtIso: "2026-12-01T00:00:00.000Z",
    });
    expect(await store.listForAgent("agent-2")).toEqual([]);
  });

  it("③ 同 Agent 同段落重复写入 ⇒ 幂等覆盖（不重复条目）", async () => {
    const store = new HistorySegmentLabelStore({ stateDirectory: await makeStateDirectory() });
    await store.upsert({
      agentInstanceIdentifier: "agent-1",
      labels: labels("session-1"),
      recordedAtIso: "2026-12-01T00:00:00.000Z",
    });
    await store.upsert({
      agentInstanceIdentifier: "agent-1",
      labels: labels("session-1", { labels: ["docs"], isDirectionDetermining: true }),
      recordedAtIso: "2026-12-02T00:00:00.000Z",
    });
    const records = await store.listForAgent("agent-1");
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ labels: ["docs"], isDirectionDetermining: true });
  });

  it("④ 跨实例重读（真落盘）", async () => {
    const directory = await makeStateDirectory();
    await new HistorySegmentLabelStore({ stateDirectory: directory }).upsert({
      agentInstanceIdentifier: "agent-1",
      labels: labels("session-1"),
      recordedAtIso: "2026-12-01T00:00:00.000Z",
    });
    const reopened = new HistorySegmentLabelStore({ stateDirectory: directory });
    expect(await reopened.listForAgent("agent-1")).toHaveLength(1);
  });

  it("⑤ 并发写入不丢条目", async () => {
    const store = new HistorySegmentLabelStore({ stateDirectory: await makeStateDirectory() });
    await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        store.upsert({
          agentInstanceIdentifier: "agent-1",
          labels: labels(`session-${String(index)}`),
          recordedAtIso: "2026-12-01T00:00:00.000Z",
        }),
      ),
    );
    expect(await store.listForAgent("agent-1")).toHaveLength(10);
  });

  it("⑥ 缺 Agent/段落标识 ⇒ 拒绝写盘（history-label-invalid）", async () => {
    const store = new HistorySegmentLabelStore({ stateDirectory: await makeStateDirectory() });
    await expect(
      store.upsert({
        agentInstanceIdentifier: "   ",
        labels: labels("session-1"),
        recordedAtIso: "2026-12-01T00:00:00.000Z",
      }),
    ).rejects.toMatchObject({ errorCode: "history-label-invalid" });
  });

  it("⑦ 文件损坏 ⇒ 明确报错（不静默当空表）", async () => {
    const directory = await makeStateDirectory();
    const store = new HistorySegmentLabelStore({ stateDirectory: directory });
    await store.upsert({
      agentInstanceIdentifier: "agent-1",
      labels: labels("session-1"),
      recordedAtIso: "2026-12-01T00:00:00.000Z",
    });
    await fs.appendFile(path.join(directory, "history-labels", "segments.jsonl"), "{坏\n", "utf8");
    const reopened = new HistorySegmentLabelStore({ stateDirectory: directory });
    await expect(reopened.listForAgent("agent-1")).rejects.toMatchObject({
      errorCode: "history-label-store-corrupted",
    });
  });
});
