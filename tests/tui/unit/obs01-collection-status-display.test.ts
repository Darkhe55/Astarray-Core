/**
 * OBS-01（2026-11-30，NEXT60 R21）：**停采状态在 CLI 上的呈现**。
 *
 * 上一轮只有判定层（`resolveObsCollectionStatus`）；本轮把它接进 `obs perf`：
 * `--json` 带 `collectionStatus`，文本模式给一行可读状态。
 * 反例：关闭 / 预算耗尽 / 未提供开关（不假装知道状态）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProcessSampleStore } from "../../../packages/core/src/public-sdk.js";
import { executeObsPerfCommand } from "../../../packages/tui/src/cli/observability-command.js";

let stateDirectory: string;
let stdoutText: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-obs-status-cli-"));
  stdoutText = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    stdoutText += String(chunk);
    return true;
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function writeSample(): Promise<void> {
  const store = new ProcessSampleStore({ baseDirectory: stateDirectory });
  await store.append({
    observeEventVersion: 1,
    eventType: "process",
    recordedAtIso: new Date().toISOString(),
    processIdentifier: 4242,
    agentInstanceIdentifier: null,
    fields: { queueDepth: 1 },
    droppedSampleCount: 0,
  });
}

describe("OBS-01：停采状态的 CLI 呈现", () => {
  it("① JSON：关闭采集 ⇒ collectionStatus=disabled-by-decision 且 isCollecting=false", async () => {
    await writeSample();
    await executeObsPerfCommand({
      stateDirectory,
      isJsonOutput: true,
      isCollectionEnabled: false,
    });
    const payload = JSON.parse(stdoutText);
    expect(payload.collectionStatus).toMatchObject({
      kind: "disabled-by-decision",
      isCollecting: false,
    });
  });

  it("② JSON：存储已超预算 ⇒ budget-exhausted，并带出真实数值", async () => {
    await writeSample();
    await executeObsPerfCommand({
      stateDirectory,
      isJsonOutput: true,
      isCollectionEnabled: true,
      storageBudgetBytes: 1,
    });
    const payload = JSON.parse(stdoutText);
    expect(payload.collectionStatus).toMatchObject({ kind: "budget-exhausted", isCollecting: false });
    expect(payload.collectionStatus.storageBudgetBytes).toBe(1);
  });

  it("③ 文本：给出一行可读采集状态（不静默省略）", async () => {
    await writeSample();
    await executeObsPerfCommand({
      stateDirectory,
      isJsonOutput: false,
      isCollectionEnabled: true,
    });
    expect(stdoutText).toContain("采集状态：");
  });

  it("④ 未提供开关（CLI 不知道配置）⇒ 不输出 collectionStatus（不假装知道）", async () => {
    await writeSample();
    await executeObsPerfCommand({ stateDirectory, isJsonOutput: true });
    const payload = JSON.parse(stdoutText);
    expect(payload.collectionStatus).toBeUndefined();
  });
});
