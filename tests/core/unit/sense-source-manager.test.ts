/**
 * SENSE-01：SenseSourceManager 推送投递（bubble/agent）、调度轮询与存储 fail-closed 单测。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { DomainError } from "../../../packages/core/src/core/errors.js";
import { SenseSourceManager } from "../../../packages/core/src/orchestration/sense-source-manager.js";
import { SenseSubscriptionStore } from "../../../packages/core/src/orchestration/sense-source-store.js";
import {
  createCommandSenseSourceAdapter,
  type CommandSenseRunRequest,
} from "../../../packages/core/src/orchestration/sense-source-adapter.js";
import type {
  SenseAgentTurnDeliveryInput,
  SenseBubbleDeliveryInput,
} from "../../../packages/core/src/orchestration/sense-source-manager.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-sense-unit-"));
  tempDirs.push(dir);
  return dir;
}

describe("SENSE-01 SenseSourceManager 与存储", () => {
  it("轮询按 interval 到期触发：bubble 写气泡口、agent 走回灌口且幂等键稳定，turn 不推送", async () => {
    const stateDirectory = await makeDir();
    let clockMs = Date.parse("2026-12-25T08:00:00.000Z");
    const nowIso = () => new Date(clockMs).toISOString();
    const bubbleDelivery = vi.fn(async (_input: SenseBubbleDeliveryInput) => {});
    const agentTurnDelivery = vi.fn(async (_input: SenseAgentTurnDeliveryInput) => {});
    const alertSink = vi.fn(async () => {});
    let commandOutput = "25.0";

    const m2 = new SenseSourceManager({
      stateDirectory,
      nowIso,
      commandRunner: async () => ({ stdout: commandOutput, exitCode: 0 }),
      bubbleDelivery,
      agentTurnDelivery,
      alertSink,
    });
    await expect(
      m2.subscribe({
        subscriberAgentInstanceId: "a",
        projectIdentifier: "p",
        sourceId: "missing-source",
      }),
    ).rejects.toBeInstanceOf(DomainError);
    expect(m2.listAvailableSources()).toEqual([]);
    m2.registerAdapter({
      sourceId: "temp",
      kind: "command",
      label: "水箱温度",
      read: async () => ({ value: commandOutput }),
    });
    const b = await m2.subscribe({
      subscriberAgentInstanceId: "agent-b",
      projectIdentifier: "project-1",
      sourceId: "temp",
      intervalSeconds: 300,
      deliveryMode: "bubble",
      formatTemplate: "水温={{value}}",
    });
    const a = await m2.subscribe({
      subscriberAgentInstanceId: "agent-a",
      projectIdentifier: "project-1",
      sourceId: "temp",
      intervalSeconds: 300,
      deliveryMode: "agent",
      formatTemplate: "水温={{value}}",
    });
    const t = await m2.subscribe({
      subscriberAgentInstanceId: "agent-t",
      projectIdentifier: "project-1",
      sourceId: "temp",
      intervalSeconds: 300,
      deliveryMode: "turn",
      formatTemplate: "水温={{value}}",
    });

    expect(bubbleDelivery).toHaveBeenCalledTimes(1);
    expect(bubbleDelivery.mock.calls[0]?.[0]).toMatchObject({
      projectIdentifier: "project-1",
      sourceId: "temp",
    });
    expect(bubbleDelivery.mock.calls[0]?.[0]?.text).toContain("水温=25.0");
    expect(agentTurnDelivery).toHaveBeenCalledTimes(1);
    expect(agentTurnDelivery.mock.calls[0]?.[0]).toMatchObject({
      projectIdentifier: "project-1",
      agentInstanceId: "agent-a",
      idempotencyKey: `sense-agent:${a.subscriptionId}:1`,
    });

    // 未到期间隔：到期扫描不读新值、不重复推送
    clockMs += 60_000;
    commandOutput = "28.8";
    expect(await m2.pollDueSubscriptions()).toEqual({
      dueCount: 0,
      succeededCount: 0,
      failedCount: 0,
    });
    expect(bubbleDelivery).toHaveBeenCalledTimes(1);

    // 到期间隔：三条同时到期 → 各刷新一次
    clockMs += 241_000;
    const polled = await m2.pollDueSubscriptions();
    expect(polled).toEqual({ dueCount: 3, succeededCount: 3, failedCount: 0 });
    expect(bubbleDelivery).toHaveBeenCalledTimes(2);
    expect(agentTurnDelivery).toHaveBeenCalledTimes(2);
    const turnCandidates = await m2.buildTurnCandidates({ agentInstanceId: "agent-t" });
    expect(turnCandidates).toHaveLength(1);
    expect(turnCandidates[0]?.formattedText).toBe("水温=28.8");

    // 持久化文件带 schemaVersion: 1 且原子写后可被另一实例读取
    const rawDoc = JSON.parse(
      await fs.readFile(path.join(stateDirectory, "sense-subscriptions.json"), "utf8"),
    ) as { schemaVersion: number };
    expect(rawDoc.schemaVersion).toBe(1);
    const reopened = await m2.listForAgent("agent-b");
    expect(reopened[0]?.subscriptionId).toBe(b.subscriptionId);
    expect(reopened[0]?.latestObservation?.formattedText).toBe("水温=28.8");
    expect(t.subscriptionId).toBeTruthy();
    await m2.dispose();
  });

  it("command 适配器冻结宿主命令白名单；外部数组后改不影响已注册源", async () => {
    const args = ["--tank", "A"];
    const runner = vi.fn(async (_req: CommandSenseRunRequest) => ({ stdout: "  26.6  ", exitCode: 0 }));
    const adapter = createCommandSenseSourceAdapter(
      {
        sourceId: "cmd-temp",
        kind: "command",
        environmentIdentifier: "env-1",
        executableIdentifier: "sensor-cli",
        arguments: args,
        workingDirectory: ".",
      },
      runner,
    );
    args.push("--evil");
    const reading = await adapter.read({ projectIdentifier: "p1" });
    expect(reading.value).toBe("26.6");
    expect(runner.mock.calls[0]?.[0]?.arguments).toEqual(["--tank", "A"]);
    expect(runner.mock.calls[0]?.[0]?.projectIdentifier).toBe("p1");
  });

  it("存储损坏 / schemaVersion 不符 / condition 非空 ⇒ fail-closed 抛错，不静默清空", async () => {
    const dir = await makeDir();
    const store = new SenseSubscriptionStore({ stateDirectory: dir });
    await expect(store.list()).resolves.toEqual([]);

    await fs.writeFile(path.join(dir, "sense-subscriptions.json"), "{bad json", "utf8");
    await fs.writeFile(path.join(dir, "sense-subscriptions.json.bak"), "{also bad", "utf8");
    await expect(store.list()).rejects.toMatchObject({ errorCode: "sense-store-corrupted" });

    await fs.writeFile(
      path.join(dir, "sense-subscriptions.json"),
      JSON.stringify({ schemaVersion: 99, subscriptions: [] }),
      "utf8",
    );
    await fs.writeFile(
      path.join(dir, "sense-subscriptions.json.bak"),
      JSON.stringify({ schemaVersion: 99, subscriptions: [] }),
      "utf8",
    );
    await expect(store.list()).rejects.toMatchObject({ errorCode: "sense-store-corrupted" });

    const m = new SenseSourceManager({
      stateDirectory: await makeDir(),
      commandRunner: async () => ({ stdout: "1", exitCode: 0 }),
    });
    m.registerAdapter({ sourceId: "s1", kind: "command", label: "s1", read: async () => ({ value: "1" }) });
    await expect(
      m.subscribe({
        subscriberAgentInstanceId: "a1",
        projectIdentifier: "p1",
        sourceId: "s1",
        condition: { field: "temp", gt: 30 },
      }),
    ).rejects.toMatchObject({ errorCode: "sense-condition-unsupported" });
    expect(await m.listAll()).toEqual([]);
    await m.dispose();
  });
});
