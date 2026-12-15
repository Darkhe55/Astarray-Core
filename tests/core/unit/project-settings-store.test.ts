/**
 * 2026-12-15：项目级设置存储（分工策略 planningLayer）。
 * 缺省 main；写入后可读回；revision 乐观并发冲突响亮失败。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ProjectSettingsStore } from "../../../packages/core/src/orchestration/project-settings-store.js";

let stateDirectory = "";

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-project-settings-"));
});

afterEach(async () => {
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("项目级设置存储（planningLayer）", () => {
  it("文件不存在 ⇒ 缺省 main、revision 0（缺省不视为错误）", async () => {
    const snapshot = await new ProjectSettingsStore({
      stateDirectory,
      projectIdentifier: "proj-1",
    }).read();
    expect(snapshot.planningLayer).toBe("main");
    expect(snapshot.revision).toBe(0);
  });

  it("写入 secondary 后可读回；revision 递增", async () => {
    const store = new ProjectSettingsStore({ stateDirectory, projectIdentifier: "proj-1" });
    const saved = await store.setPlanningLayer({ planningLayer: "secondary", expectedRevision: 0 });
    expect(saved.revision).toBe(1);
    const snapshot = await store.read();
    expect(snapshot.planningLayer).toBe("secondary");
    expect(snapshot.revision).toBe(1);
  });

  it("revision 冲突 ⇒ 响亮失败，不覆盖", async () => {
    const store = new ProjectSettingsStore({ stateDirectory, projectIdentifier: "proj-1" });
    await store.setPlanningLayer({ planningLayer: "secondary", expectedRevision: 0 });
    await expect(
      store.setPlanningLayer({ planningLayer: "main", expectedRevision: 0 }),
    ).rejects.toThrow("revision");
    expect((await store.read()).planningLayer).toBe("secondary");
  });

  it("不同项目的设置互不干扰", async () => {
    await new ProjectSettingsStore({ stateDirectory, projectIdentifier: "proj-a" }).setPlanningLayer({
      planningLayer: "secondary",
      expectedRevision: 0,
    });
    const other = await new ProjectSettingsStore({
      stateDirectory,
      projectIdentifier: "proj-b",
    }).read();
    expect(other.planningLayer).toBe("main");
  });
});
