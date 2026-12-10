/**
 * 第 5 轮（2026-12-11，ADR-0026 §4）：**任务类型预设持久化**。
 *
 * 现状：`TaskAgentPresetController` 只有内存预设（重启即丢），没有存储与 revision；
 * 用户创建的自定义预设无法跨重启保存，也无法按任务类型查找。
 *
 * 目标：`TaskAgentPresetStore` 持久化（原子写+备份、zod 校验、revision 冲突拒绝、损坏拒绝覆盖），
 * 支持按 matchedTaskType 查找。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  TaskAgentPresetStore,
  suggestTaskAgentPresets,
} from "../../../packages/core/src/orchestration/task-agent-preset-store.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

function preset(presetId: string, matchedTaskType: string, modelIds: string[]) {
  return {
    schemaVersion: 1 as const,
    presetId,
    displayName: "自定义 " + presetId,
    matchedTaskType,
    targetAgentUsage: "implementation",
    allowedModelProfileIds: modelIds,
    selectionStrategy: "fixed" as const,
    requiredCapabilities: ["tool-calling"],
    toolSubsetUpperBound: ["project.read"],
    permissionProfileUpperBound: "assist",
    concurrencyBudget: 1,
    costBudgetUnits: 0,
    fallbackBehavior: "block-on-exhaustion" as const,
    revision: 1,
    createdAtIso: "2026-12-11T00:00:00.000Z",
    updatedAtIso: "2026-12-11T00:00:00.000Z",
  };
}

async function expectRejectsWith(promise: Promise<unknown>, pattern: RegExp) {
  try {
    await promise;
  } catch (error) {
    expect(String(error)).toMatch(pattern);
    return;
  }
  throw new Error("期望被拒绝，但 promise resolved");
}

describe("任务类型预设持久化（第 5 轮）", () => {
  it("保存/读回/按任务类型查找；revision 冲突与损坏文件拒绝", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-preset-store-"));
    directories.push(stateDirectory);
    const store = new TaskAgentPresetStore({ baseDirectory: stateDirectory });

    const empty = await store.read();
    expect(empty.revision).toBe(0);
    expect(empty.presets).toEqual([]);

    const saved = await store.set({ preset: preset("preset:custom-1", "custom-task", ["model-a"]), expectedRevision: 0 });
    expect(saved.revision).toBe(1);
    expect(saved.presets).toHaveLength(1);

    const found = await store.findByMatchedTaskType("custom-task");
    expect(found?.presetId).toBe("preset:custom-1");

    await expectRejectsWith(
      store.set({ preset: preset("preset:custom-2", "other", ["model-b"]), expectedRevision: 0 }),
      /revision/,
    );

    await store.remove({ presetId: "preset:custom-1", expectedRevision: 1 });
    expect((await store.read()).presets).toEqual([]);

    await fs.mkdir(path.join(stateDirectory, "model-selection"), { recursive: true });
    await fs.writeFile(
      path.join(stateDirectory, "model-selection", "task-agent-presets.json"),
      "{broken",
      "utf8",
    );
    /** 主文件与备份都损坏时才拒绝（主文件坏、备份好 ⇒ 正常恢复）。 */
    await fs.writeFile(
      path.join(stateDirectory, "model-selection", "task-agent-presets.json.bak"),
      "{also-broken",
      "utf8",
    );
    await expectRejectsWith(store.read(), /不可读|结构/);
  });

  it("按任务类型给出建议：自定义优先于内置，未匹配不猜", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-preset-store-"));
    directories.push(stateDirectory);
    const store = new TaskAgentPresetStore({ baseDirectory: stateDirectory });
    await store.set({
      preset: preset("preset:custom-frontend", "frontend", ["model-a"]),
      expectedRevision: 0,
    });
    const builtinFrontend = preset("preset:builtin-frontend", "frontend", ["model-b"]);
    const suggestions = await suggestTaskAgentPresets({
      stateDirectory,
      taskType: "frontend",
      builtinPresets: [builtinFrontend],
    });
    expect(suggestions.custom.map((item) => item.presetId)).toEqual(["preset:custom-frontend"]);
    expect(suggestions.builtin.map((item) => item.presetId)).toEqual(["preset:builtin-frontend"]);

    const unknown = await suggestTaskAgentPresets({
      stateDirectory,
      taskType: "unknown-task",
      builtinPresets: [builtinFrontend],
    });
    expect(unknown.custom).toEqual([]);
    expect(unknown.builtin).toEqual([]);
  });

  it("非法预设（缺允许列表）被 zod 拒绝，不落盘", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-preset-store-"));
    directories.push(stateDirectory);
    const store = new TaskAgentPresetStore({ baseDirectory: stateDirectory });
    const invalid = { ...preset("preset:bad", "bad", []), allowedModelProfileIds: [] };
    await expectRejectsWith(store.set({ preset: invalid, expectedRevision: 0 }), /预设/);
    expect((await store.read()).presets).toEqual([]);
  });
});
