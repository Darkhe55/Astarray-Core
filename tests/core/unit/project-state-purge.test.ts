import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";
import { ConversationIdentityStore } from "../../../packages/core/src/orchestration/conversation-identity-store.js";
import { purgeProjectRuntimeState } from "../../../packages/core/src/orchestration/project-state-purge.js";
import { sanitizePathSegment } from "../../../packages/core/src/orchestration/work-archive-store.js";

let stateDirectory: string;

beforeEach(() => {
  stateDirectory = mkdtempSync(path.join(tmpdir(), "astarray-project-purge-"));
});

afterEach(() => {
  rmSync(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function writeJson(relativePath: string, content: unknown): void {
  const target = path.join(stateDirectory, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(content), "utf8");
}

function writeText(relativePath: string, content: string): void {
  const target = path.join(stateDirectory, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content, "utf8");
}

function exists(relativePath: string): boolean {
  return existsSync(path.join(stateDirectory, relativePath));
}

/** 搭两个项目的运行态数据 + 一个无 projectIdentifier 的遗留 mission。 */
async function seedTwoProjects(): Promise<void> {
  writeJson("missions/mission-a1/summary.json", {
    missionId: "mission-a1",
    projectIdentifier: "project-a",
    status: "running",
  });
  writeJson("missions/mission-a2/summary.json", {
    missionId: "mission-a2",
    projectIdentifier: "project-a",
    status: "completed",
  });
  writeJson("missions/mission-b1/summary.json", {
    missionId: "mission-b1",
    projectIdentifier: "project-b",
    status: "running",
  });
  writeJson("missions/mission-legacy/summary.json", { missionId: "mission-legacy" });

  writeJson("mission-relations/mission-a1.json", { mainAgentInstanceIdentifier: "agent-a-main" });
  writeJson("mission-relations/mission-b1.json", { mainAgentInstanceIdentifier: "agent-b-main" });
  writeJson("completion-receipts/mission-a1/T-001.json", { schemaVersion: 1 });
  writeJson("completion-receipts/mission-b1/T-001.json", { schemaVersion: 1 });
  writeJson("run-history/mission-a1.json", { ok: true });
  writeJson("run-history/mission-b1.json", { ok: true });
  writeText("main-agent-reports/mission-a1/report.md", "a");
  writeText("main-agent-reports/mission-b1/report.md", "b");
  writeText("recovery-checkpoints/recovery-mission-a1-123-T-001-0001.json", "{}");
  writeText("recovery-checkpoints/recovery-mission-b1-456-T-001-0001.json", "{}");
  writeText("agent-handoffs/worker_mission-a1_T-001-1.json", "{}");
  writeText("agent-handoffs/worker_mission-b1_T-001-1.json", "{}");
  writeJson("central-tasks/worker_mission-a1_T-001_1/state.json", { schemaVersion: 1 });
  writeJson("central-tasks/worker_mission-b1_T-001_1/state.json", { schemaVersion: 1 });
  writeJson("central-tasks/agent-a-main/seq-1/state.json", { schemaVersion: 1 });

  writeText("agent-memory/" + sanitizePathSegment("agent-a-main") + "/memory-archive.json", "{}");
  writeText("agent-memory/" + sanitizePathSegment("agent-b-main") + "/memory-archive.json", "{}");
  writeText(
    "agent-memory/" + sanitizePathSegment("scheduler:mission-a1") + "/memory-archive.json",
    "{}",
  );
  writeText(
    "agent-memory/" + sanitizePathSegment("worker:mission-a1:T-001:1") + "/memory-archive.json",
    "{}",
  );
  writeText(
    "agent-memory/" + sanitizePathSegment("scheduler:mission-b1") + "/memory-archive.json",
    "{}",
  );
  writeText(
    "agent-edit-intents/" + sanitizePathSegment("worker:mission-a1:T-001:1") + ".json",
    "{}",
  );
  writeText(
    "agent-edit-intents/" + sanitizePathSegment("worker:mission-b1:T-001:1") + ".json",
    "{}",
  );
  writeText("tertiary-lifecycle/" + sanitizePathSegment("worker:mission-a1:T-001") + ".json", "{}");
  writeText("tertiary-lifecycle/" + sanitizePathSegment("worker:mission-b1:T-001") + ".json", "{}");

  const registry = new AgentProfileRegistry({ stateDirectory });
  await registry.register({
    agentInstanceIdentifier: "agent-a-main",
    projectIdentifier: "project-a",
    displayName: "云之",
    hierarchyLevel: 1,
    parentAgentInstanceIdentifier: null,
    modelIdentifier: null,
  });
  await registry.register({
    agentInstanceIdentifier: "agent-b-main",
    projectIdentifier: "project-b",
    displayName: "牛牛",
    hierarchyLevel: 1,
    parentAgentInstanceIdentifier: null,
    modelIdentifier: null,
  });

  const conversations = new ConversationIdentityStore({ baseDirectory: stateDirectory });
  await conversations.openConversation({
    projectIdentifier: "project-a",
    conversationIdentifier: "conversation-a",
    mainAgentInstanceIdentifier: "agent-a-main",
  });
  await conversations.openConversation({
    projectIdentifier: "project-b",
    conversationIdentifier: "conversation-b",
    mainAgentInstanceIdentifier: "agent-b-main",
  });
}

describe("项目运行态清理（A1 级联清理）", () => {
  it("① 只清目标项目：mission/记忆/名册/会话全删，其他项目与遗留 mission 完整保留", async () => {
    await seedTwoProjects();
    const report = await purgeProjectRuntimeState({
      stateDirectory,
      projectIdentifier: "project-a",
    });

    expect([...report.missionIdentifiers].sort()).toEqual(["mission-a1", "mission-a2"]);
    expect(report.removedActiveMissionCount).toBe(1);
    expect(report.skippedLegacyMissionCount).toBe(1);
    expect(report.removedAgentInstanceIdentifiers).toEqual(["agent-a-main"]);
    expect(report.removedConversationIdentifiers).toEqual(["conversation-a"]);

    // 目标项目痕迹全部清除
    expect(exists("missions/mission-a1")).toBe(false);
    expect(exists("missions/mission-a2")).toBe(false);
    expect(exists("mission-relations/mission-a1.json")).toBe(false);
    expect(exists("completion-receipts/mission-a1")).toBe(false);
    expect(exists("run-history/mission-a1.json")).toBe(false);
    expect(exists("main-agent-reports/mission-a1")).toBe(false);
    expect(exists("recovery-checkpoints/recovery-mission-a1-123-T-001-0001.json")).toBe(false);
    expect(exists("agent-handoffs/worker_mission-a1_T-001-1.json")).toBe(false);
    expect(exists("central-tasks/worker_mission-a1_T-001_1")).toBe(false);
    expect(exists("central-tasks/agent-a-main")).toBe(false);
    expect(exists("agent-memory/" + sanitizePathSegment("agent-a-main"))).toBe(false);
    expect(exists("agent-memory/" + sanitizePathSegment("scheduler:mission-a1"))).toBe(false);
    expect(exists("agent-memory/" + sanitizePathSegment("worker:mission-a1:T-001:1"))).toBe(false);
    expect(
      exists("agent-edit-intents/" + sanitizePathSegment("worker:mission-a1:T-001:1") + ".json"),
    ).toBe(false);
    expect(
      exists("tertiary-lifecycle/" + sanitizePathSegment("worker:mission-a1:T-001") + ".json"),
    ).toBe(false);

    // 其他项目与遗留数据一律不碰
    expect(exists("missions/mission-b1")).toBe(true);
    expect(exists("missions/mission-legacy")).toBe(true);
    expect(exists("mission-relations/mission-b1.json")).toBe(true);
    expect(exists("completion-receipts/mission-b1")).toBe(true);
    expect(exists("run-history/mission-b1.json")).toBe(true);
    expect(exists("main-agent-reports/mission-b1")).toBe(true);
    expect(exists("recovery-checkpoints/recovery-mission-b1-456-T-001-0001.json")).toBe(true);
    expect(exists("agent-handoffs/worker_mission-b1_T-001-1.json")).toBe(true);
    expect(exists("central-tasks/worker_mission-b1_T-001_1")).toBe(true);
    expect(exists("agent-memory/" + sanitizePathSegment("agent-b-main"))).toBe(true);
    expect(exists("agent-memory/" + sanitizePathSegment("scheduler:mission-b1"))).toBe(true);
    expect(
      exists("agent-edit-intents/" + sanitizePathSegment("worker:mission-b1:T-001:1") + ".json"),
    ).toBe(true);
    expect(
      exists("tertiary-lifecycle/" + sanitizePathSegment("worker:mission-b1:T-001") + ".json"),
    ).toBe(true);

    const registry = new AgentProfileRegistry({ stateDirectory });
    expect(await registry.get("agent-b-main")).not.toBeNull();
    const conversations = new ConversationIdentityStore({ baseDirectory: stateDirectory });
    const document = await conversations.readDocument();
    expect(Object.keys(document.conversations)).toEqual(["conversation-b"]);
  });

  it("② purge 后名册可重建同名 agent，且二次 purge 幂等为空", async () => {
    await seedTwoProjects();
    await purgeProjectRuntimeState({ stateDirectory, projectIdentifier: "project-a" });

    const registry = new AgentProfileRegistry({ stateDirectory });
    expect(await registry.listIncludingRemoved("project-a")).toEqual([]);
    await registry.register({
      agentInstanceIdentifier: "agent-a-main",
      projectIdentifier: "project-a",
      displayName: "云之",
      hierarchyLevel: 1,
      parentAgentInstanceIdentifier: null,
      modelIdentifier: null,
    });
    expect((await registry.get("agent-a-main"))?.displayName).toBe("云之");

    const second = await purgeProjectRuntimeState({
      stateDirectory,
      projectIdentifier: "project-a",
    });
    expect(second.missionIdentifiers).toEqual([]);
    expect(second.removedAgentInstanceIdentifiers).toEqual(["agent-a-main"]);
    expect(second.removedConversationIdentifiers).toEqual([]);
  });

  it("③ 会话登记的主个体记忆域一并回收", async () => {
    await seedTwoProjects();
    // conversation-a 的主个体 agent-a-main 的记忆已在 ① 覆盖；
    // 这里补一个只有会话个体、不在名册里的记忆域。
    writeText(
      "agent-memory/" + sanitizePathSegment("agent-a-main") + "/memory-archive.json",
      "{}",
    );
    const report = await purgeProjectRuntimeState({
      stateDirectory,
      projectIdentifier: "project-a",
    });
    expect(report.removedConversationIdentifiers).toEqual(["conversation-a"]);
    expect(exists("agent-memory/" + sanitizePathSegment("agent-a-main"))).toBe(false);
  });
});
