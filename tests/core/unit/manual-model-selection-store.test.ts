/**
 * ADR-0026 §5（2026-12-12）：「每次手选」一次性通道的存储契约。
 *
 * - 登记按（项目, 具体 Agent）归档，同键覆盖；
 * - consume 读出即删除（一次性），无记录返回 null；
 * - 文件与备份均损坏 ⇒ journal-corrupted（fail-closed，不静默当"未选择"）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ManualModelSelectionStore } from "../../../packages/core/src/orchestration/manual-model-selection-store.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

async function createStore(): Promise<{
  stateDirectory: string;
  store: ManualModelSelectionStore;
  filePath: string;
}> {
  const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-manual-selection-"));
  directories.push(stateDirectory);
  return {
    stateDirectory,
    store: new ManualModelSelectionStore({ baseDirectory: stateDirectory }),
    filePath: path.join(stateDirectory, "model-selection", "manual-model-selections.json"),
  };
}

describe("手选模型一次性通道", () => {
  it("未登记时 consume 返回 null（调用方据此 fail-closed）", async () => {
    const { store } = await createStore();
    expect(
      await store.consume({ projectIdentifier: null, agentInstanceId: "agent-a" }),
    ).toBeNull();
    expect(
      await store.peek({ projectIdentifier: null, agentInstanceId: "agent-a" }),
    ).toBeNull();
  });

  it("登记后 peek 可见、consume 取走即消失（一次性）", async () => {
    const { store } = await createStore();
    const recorded = await store.record({
      projectIdentifier: "project-1",
      agentInstanceId: "agent-a",
      modelProfileId: "model-b",
    });
    expect(recorded.modelProfileId).toBe("model-b");
    expect(
      (await store.peek({ projectIdentifier: "project-1", agentInstanceId: "agent-a" }))
        ?.modelProfileId,
    ).toBe("model-b");
    const consumed = await store.consume({
      projectIdentifier: "project-1",
      agentInstanceId: "agent-a",
    });
    expect(consumed?.modelProfileId).toBe("model-b");
    /** 第二次取不到：每次运行都要重新选。 */
    expect(
      await store.consume({ projectIdentifier: "project-1", agentInstanceId: "agent-a" }),
    ).toBeNull();
  });

  it("同键重复登记覆盖旧值；不同 Agent 互不影响", async () => {
    const { store } = await createStore();
    await store.record({
      projectIdentifier: null,
      agentInstanceId: "agent-a",
      modelProfileId: "model-b",
    });
    await store.record({
      projectIdentifier: null,
      agentInstanceId: "agent-a",
      modelProfileId: "model-c",
    });
    await store.record({
      projectIdentifier: null,
      agentInstanceId: "agent-z",
      modelProfileId: "model-a",
    });
    expect(
      (await store.peek({ projectIdentifier: null, agentInstanceId: "agent-a" }))
        ?.modelProfileId,
    ).toBe("model-c");
    expect(
      (await store.peek({ projectIdentifier: null, agentInstanceId: "agent-z" }))
        ?.modelProfileId,
    ).toBe("model-a");
  });

  it("clear 清掉记录；无记录返回 false", async () => {
    const { store } = await createStore();
    await store.record({
      projectIdentifier: null,
      agentInstanceId: "agent-a",
      modelProfileId: "model-b",
    });
    expect(
      await store.clear({ projectIdentifier: null, agentInstanceId: "agent-a" }),
    ).toBe(true);
    expect(
      await store.clear({ projectIdentifier: null, agentInstanceId: "agent-a" }),
    ).toBe(false);
    expect(
      await store.peek({ projectIdentifier: null, agentInstanceId: "agent-a" }),
    ).toBeNull();
  });

  it("Agent 或模型标识为空 ⇒ 拒绝登记", async () => {
    const { store } = await createStore();
    await expect(
      store.record({
        projectIdentifier: null,
        agentInstanceId: "  ",
        modelProfileId: "model-b",
      }),
    ).rejects.toThrow();
    await expect(
      store.record({
        projectIdentifier: null,
        agentInstanceId: "agent-a",
        modelProfileId: "",
      }),
    ).rejects.toThrow();
  });

  it("文件与备份均损坏 ⇒ journal-corrupted（不静默当未选择）", async () => {
    const { store, filePath } = await createStore();
    await store.record({
      projectIdentifier: null,
      agentInstanceId: "agent-a",
      modelProfileId: "model-b",
    });
    await fs.writeFile(filePath, "{ 不是 JSON", "utf8");
    await fs.writeFile(filePath + ".bak", "{ 也不是 JSON", "utf8");
    await expect(
      store.consume({ projectIdentifier: null, agentInstanceId: "agent-a" }),
    ).rejects.toThrow(/损坏|无法恢复/u);
  });

  it("结构不合法（schemaVersion 不符）⇒ 拒绝，不静默当空", async () => {
    const { store, filePath } = await createStore();
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(
      filePath,
      JSON.stringify({ schemaVersion: 99, revision: 1, selections: {} }),
      "utf8",
    );
    await expect(
      store.peek({ projectIdentifier: null, agentInstanceId: "agent-a" }),
    ).rejects.toThrow(/结构不合法/u);
  });
});
