import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ensureCentralTaskSeeded } from "../../../packages/core/src/orchestration/central-task-seed.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

describe("C7 worker 中心任务播种", () => {
  it("① 幂等创建并 claim 当前任务", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-seed-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    const input = {
      store,
      ownerAgentInstanceId: "agent-worker",
      sequenceId: "central-agent-worker",
      nowIso: "2026-12-11T00:00:00.000Z",
      seed: {
        taskId: "T-1",
        title: "任务",
        content: "正文",
        publisherId: "agent:publisher",
        priorityTier: 0,
        dependsOn: [],
      },
    };
    await ensureCentralTaskSeeded(input);
    await ensureCentralTaskSeeded(input);
    const document = await store.read("agent-worker", "central-agent-worker");
    expect(document?.nodes).toHaveLength(1);
    expect(document?.nodes[0]?.status).toBe("active");
    expect(document?.nodes[0]?.centerEntryCount).toBe(1);
  });
});
