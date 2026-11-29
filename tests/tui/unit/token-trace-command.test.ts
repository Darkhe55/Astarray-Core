/**
 * TOKTRACE-01（2026-11-29）：`history token-traces` 只读 CLI（反例优先）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RunHistoryStore } from "../../../packages/core/src/orchestration/run-history-store.js";
import { UsageLedgerStore } from "../../../packages/core/src/orchestration/usage-ledger-store.js";
import {
  collectToolFailureTokenTraces,
  executeTokenTracesCommand,
} from "../../../packages/tui/src/cli/token-trace-command.js";

let stateDirectory: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-toktrace-cli-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function seedMission(input: {
  missionIdentifier: string;
  failureAtIso: string;
  successAtIso: string;
  usage: Array<{ atIso: string; input: number | null; output: number | null }>;
}) {
  const history = new RunHistoryStore({ baseDirectory: stateDirectory });
  await history.recordToolFailure({
    missionIdentifier: input.missionIdentifier,
    toolName: "readFile",
    failureReason: "ENOENT",
    recordedAtIso: input.failureAtIso,
  });
  await history.recordToolCall({
    missionIdentifier: input.missionIdentifier,
    toolName: "readFile",
    outputText: "ok",
    recordedAtIso: input.successAtIso,
  });
  const ledger = new UsageLedgerStore({ baseDirectory: stateDirectory });
  let index = 0;
  for (const usage of input.usage) {
    index += 1;
    await ledger.append({
      requestIdentifier: "req-" + String(index),
      requestRevision: 1,
      missionIdentifier: input.missionIdentifier,
      taskIdentifier: "task-1",
      sourceAgentInstanceId: "agent-1",
      providerProfileId: "mock",
      modelIdentifier: "mock-model",
      recordedAtIso: usage.atIso,
      inputTokenCount: usage.input,
      outputTokenCount: usage.output,
      cachedTokenCount: null,
      isEstimated: false,
      inputHash: "hash-" + String(index),
      attribution: { kind: "total", parentRequestIdentifier: null },
    });
  }
}

describe("TOKTRACE-01：history token-traces CLI", () => {
  it("① 正常关联：JSON 输出含两条 trace 级字段与日志", async () => {
    await seedMission({
      missionIdentifier: "mission-1",
      failureAtIso: "2026-11-29T10:00:00.000Z",
      successAtIso: "2026-11-29T10:02:00.000Z",
      usage: [{ atIso: "2026-11-29T10:01:00.000Z", input: 40, output: 10 }],
    });
    const result = await collectToolFailureTokenTraces({
      stateDirectory,
      missionIdentifier: "mission-1",
    });
    expect(result.status).toBe("ok");
    expect(result.traces).toHaveLength(1);
    expect(result.traces[0]).toMatchObject({
      toolName: "readFile",
      totalTokenCount: 50,
      providerRequestCount: 1,
      isComplete: true,
    });
    expect(result.traces[0]?.log.map((entry) => entry.kind)).toEqual([
      "tool-failure",
      "provider-request",
      "tool-success",
    ]);
  });

  it("② 历史缺失 ⇒ 退出码非 0，stderr 说明原因（不伪造空成功）", async () => {
    const writes: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => {
      writes.push(String(chunk));
      return true;
    });
    const exitCode = await executeTokenTracesCommand({
      stateDirectory,
      missionIdentifier: "missing-mission",
      isJsonOutput: false,
    });
    expect(exitCode).not.toBe(0);
    expect(writes.join("")).toContain("无法读取 mission 运行历史");
  });

  it("③ 历史损坏 ⇒ 退出码非 0（invalid，不伪称完整）", async () => {
    const directory = path.join(stateDirectory, "run-history");
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(path.join(directory, "broken.json"), "{not json", "utf8");
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const exitCode = await executeTokenTracesCommand({
      stateDirectory,
      missionIdentifier: "broken",
      isJsonOutput: false,
    });
    expect(exitCode).not.toBe(0);
  });

  it("④ 文本输出：无收口窗口时如实说明，仍以成功退出（0 值不等于失败）", async () => {
    const history = new RunHistoryStore({ baseDirectory: stateDirectory });
    await history.recordToolFailure({
      missionIdentifier: "mission-2",
      toolName: "writeFile",
      failureReason: "EACCES",
      recordedAtIso: "2026-11-29T11:00:00.000Z",
    });
    const stdoutWrites: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      stdoutWrites.push(String(chunk));
      return true;
    });
    const exitCode = await executeTokenTracesCommand({
      stateDirectory,
      missionIdentifier: "mission-2",
      isJsonOutput: false,
    });
    expect(exitCode).toBe(0);
    const output = stdoutWrites.join("");
    expect(output).toContain("没有已收口");
    expect(output).toContain("未收口窗口: 1");
  });

  it("⑤ JSON 输出含 status/openWindowCount/skippedEventCount 与 traces", async () => {
    await seedMission({
      missionIdentifier: "mission-3",
      failureAtIso: "2026-11-29T12:00:00.000Z",
      successAtIso: "2026-11-29T12:05:00.000Z",
      usage: [
        { atIso: "2026-11-29T12:01:00.000Z", input: null, output: null },
        { atIso: "2026-11-29T12:02:00.000Z", input: 5, output: 5 },
      ],
    });
    const stdoutWrites: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
      stdoutWrites.push(String(chunk));
      return true;
    });
    const exitCode = await executeTokenTracesCommand({
      stateDirectory,
      missionIdentifier: "mission-3",
      isJsonOutput: true,
    });
    expect(exitCode).toBe(0);
    const payload = JSON.parse(stdoutWrites.join("")) as {
      status: string;
      traces: Array<{ totalTokenCount: number; missingUsageRequestCount: number; isComplete: boolean }>;
    };
    expect(payload.status).toBe("ok");
    expect(payload.traces[0]).toMatchObject({
      totalTokenCount: 10,
      missingUsageRequestCount: 1,
      isComplete: false,
    });
  });
});
