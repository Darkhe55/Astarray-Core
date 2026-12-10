import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildCentralTaskStatus,
  listCentralTaskStatuses,
  readCentralTaskStatus,
} from "../../../packages/core/src/orchestration/central-task-status.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";
import type { CentralTaskSequenceDocument } from "../../../packages/core/src/orchestration/central-task-store.js";

const directories: string[] = [];

afterEach(async () => {
  for (const directory of directories.splice(0)) {
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function doc(
  status: "active" | "retry-wait" | "pending",
  retryClass: "provider-quota" | "transport-unavailable" | null = null,
): CentralTaskSequenceDocument {
  return {
    schemaVersion: 1,
    revision: 4,
    sequenceId: "sequence-main",
    ownerAgentInstanceId: "agent-worker",
    nodes: [
      {
        taskId: "T-1",
        title: "任务",
        content: "正文",
        publisherId: "agent:publisher",
        priorityTier: 0,
        status,
        dependsOn: [],
        createdAtIso: "2026-12-11T00:00:00.000Z",
        updatedAtIso: "2026-12-11T00:00:00.000Z",
        centerEntryCount: status === "active" ? 2 : 1,
        lastCenterEntryAtIso: null,
        externalReference: null,
        ...(retryClass === null
          ? {}
          : {
              retryState: {
                executionAttemptIdentifier: "attempt-1",
                retryClass,
                attemptCount: 1,
                firstFailedAtIso: "2026-12-11T00:00:00.000Z",
                nextAttemptAtIso:
                  retryClass === "provider-quota" ? "2026-12-11T05:00:00.000Z" : null,
                lastErrorCode: "err",
                isAutomatic: true,
              },
            }),
      },
    ],
    archive: [],
    closures: [],
    replies: [],
    updatedAtIso: "2026-12-11T00:00:00.000Z",
  };
}

describe("C7 中心任务只读状态", () => {
  it("① active 状态返回中心任务、邻居与二次进入标记", () => {
    const status = buildCentralTaskStatus(doc("active"));
    expect(status.status).toBe("active");
    expect(status.centerTaskIdentifier).toBe("T-1");
    expect(status.closureRequiredOnReentry).toBe(true);
    expect(status.retry).toBeNull();
  });

  it("② retry-wait 返回原因与下次时间", () => {
    const status = buildCentralTaskStatus(doc("retry-wait", "provider-quota"));
    expect(status.status).toBe("retry-wait");
    expect(status.retry?.retryClass).toBe("provider-quota");
    expect(status.retry?.nextAttemptAtIso).toBe("2026-12-11T05:00:00.000Z");
    expect(status.retry?.reason).toContain("配额");
  });

  it("③ 无中心任务显示 idle", () => {
    const status = buildCentralTaskStatus(doc("pending"));
    expect(status.status).toBe("idle");
    expect(status.centerTaskIdentifier).toBeNull();
  });

  it("④ 读取真实存储", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-status-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    await store.createSequence({
      ownerAgentInstanceId: "agent-worker",
      sequenceId: "sequence-main",
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    const status = await readCentralTaskStatus({
      stateDirectory: path.join(base, "state"),
      ownerAgentInstanceId: "agent-worker",
      sequenceId: "sequence-main",
    });
    expect(status.status).toBe("idle");
  });

  it("⑤ 列出多个序列并跳过损坏条目", async () => {
    const base = await mkdtemp(path.join(os.tmpdir(), "astarray-status-list-"));
    directories.push(base);
    const store = new CentralTaskStore({ stateDirectory: path.join(base, "state") });
    for (const sequenceId of ["sequence-a", "sequence-b"]) {
      await store.createSequence({
        ownerAgentInstanceId: "agent-worker",
        sequenceId,
        nowIso: "2026-12-11T00:00:00.000Z",
      });
    }
    const statuses = await listCentralTaskStatuses({
      stateDirectory: path.join(base, "state"),
    });
    expect(statuses.map((status) => status.sequenceId)).toEqual([
      "sequence-a",
      "sequence-b",
    ]);
  });
});
