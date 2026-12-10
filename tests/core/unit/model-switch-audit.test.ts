/**
 * 第 9 轮（2026-12-11，ADR-0026 §5/§6）：**模型切换审计与有界 fallback**。
 *
 * 目标：
 * - `ModelSwitchAuditStore` 追加 `AGENT_MODEL_SWITCH_V1` 事件（切换前后/原因/次数）；
 * - 每任务切换次数有界（超过上限拒绝，不无限回退）；
 * - 审计文件损坏行拒绝静默（list 抛错）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  MAX_MODEL_SWITCHES_PER_MISSION,
  ModelSwitchAuditStore,
  assertSwitchBudget,
} from "../../../packages/core/src/orchestration/model-switch-audit.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

function entry(switchIdentifier: string, missionId: string, count: number) {
  return {
    schemaVersion: 1 as const,
    switchIdentifier,
    missionId,
    agentInstanceId: "agent-l3",
    purposeId: "implementation",
    fromModelProfileId: "model-a",
    toModelProfileId: "model-b",
    reason: "健康检查失败",
    switchCount: count,
    recordedAtIso: "2026-12-11T00:00:00.000Z",
  };
}

describe("模型切换审计（第 9 轮）", () => {
  it("追加事件、按任务计数、字段完整", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-switch-audit-"));
    directories.push(stateDirectory);
    const store = new ModelSwitchAuditStore({ baseDirectory: stateDirectory });
    await store.append(entry("switch-1", "mission-1", 1));
    await store.append(entry("switch-2", "mission-1", 2));
    await store.append(entry("switch-3", "mission-2", 1));

    const entries = await store.list();
    expect(entries).toHaveLength(3);
    expect(entries[0]?.switchIdentifier).toBe("switch-1");
    expect(entries[0]?.fromModelProfileId).toBe("model-a");
    expect(entries[0]?.toModelProfileId).toBe("model-b");
    expect(entries[0]?.reason).toBe("健康检查失败");
    expect(await store.countForMission("mission-1")).toBe(2);
    expect(await store.countForMission("mission-2")).toBe(1);
  });

  it("切换预算有界：超过上限拒绝", () => {
    expect(MAX_MODEL_SWITCHES_PER_MISSION).toBeGreaterThan(0);
    assertSwitchBudget(0);
    assertSwitchBudget(MAX_MODEL_SWITCHES_PER_MISSION - 1);
    expect(() => assertSwitchBudget(MAX_MODEL_SWITCHES_PER_MISSION)).toThrow(/上限|预算/);
  });

  it("损坏行拒绝静默", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-switch-audit-"));
    directories.push(stateDirectory);
    const store = new ModelSwitchAuditStore({ baseDirectory: stateDirectory });
    await store.append(entry("switch-1", "mission-1", 1));
    await fs.appendFile(
      path.join(stateDirectory, "model-selection", "model-switch-audit.jsonl"),
      "{broken-line\n",
      "utf8",
    );
    await expect(store.list()).rejects.toThrow(/损坏|不可读|结构/);
  });
});
