import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readAgentRunHistory } from "../../../packages/core/src/gui/agent-run-history-reader.js";

let stateDirectory: string;

beforeEach(() => {
  stateDirectory = mkdtempSync(path.join(tmpdir(), "astarray-agent-run-history-"));
});

afterEach(() => {
  rmSync(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function writeJson(relativePath: string, content: unknown): void {
  const target = path.join(stateDirectory, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, JSON.stringify(content), "utf8");
}

function seed(): void {
  writeJson("missions/mission-h1/summary.json", {
    missionId: "mission-h1",
    projectIdentifier: "project-a",
    status: "done",
    prompt: "制作太阳系页面",
    createdAtIso: "2026-12-19T01:00:00.000Z",
  });
  writeJson("mission-relations/mission-h1.json", {
    mainAgentInstanceIdentifier: "agent-target",
    agentInstanceIdentifiers: ["agent-target", "agent-other"],
  });
  writeJson("missions/mission-h2/summary.json", {
    missionId: "mission-h2",
    projectIdentifier: "project-a",
    status: "running",
    prompt: "拆分并行任务",
    createdAtIso: "2026-12-19T02:00:00.000Z",
    origin: { kind: "agent-delegation", agentInstanceId: "agent-target" },
    responsibleSecondaryAgentInstanceId: "agent-target",
  });
  // agent 未参与的本项目 mission 不得出现
  writeJson("missions/mission-h3/summary.json", {
    missionId: "mission-h3",
    projectIdentifier: "project-a",
    status: "done",
    prompt: "无关任务",
    createdAtIso: "2026-12-19T03:00:00.000Z",
  });
  // 其他项目的 mission 即使有关系也不得出现
  writeJson("missions/mission-h4/summary.json", {
    missionId: "mission-h4",
    projectIdentifier: "project-b",
    status: "done",
    prompt: "别的项目",
    createdAtIso: "2026-12-19T04:00:00.000Z",
  });
  writeJson("mission-relations/mission-h4.json", {
    mainAgentInstanceIdentifier: "agent-target",
    agentInstanceIdentifiers: ["agent-target"],
  });

  mkdirSync(path.join(stateDirectory, "devtools", "raw-exchanges"), { recursive: true });
  const lines = [
    {
      schemaVersion: 1,
      exchangeIdentifier: "ex-1",
      missionIdentifier: "mission-h1",
      agentInstanceIdentifier: "agent-target",
      requestBodyJson: "{}",
      startedAtIso: "2026-12-19T01:10:00.000Z",
      completedAtIso: "2026-12-19T01:10:05.000Z",
      outcome: "success",
      response: {},
    },
    {
      schemaVersion: 1,
      exchangeIdentifier: "ex-2",
      missionIdentifier: "mission-h1",
      agentInstanceIdentifier: "agent-target",
      requestBodyJson: "{}",
      startedAtIso: "2026-12-19T01:20:00.000Z",
      completedAtIso: "2026-12-19T01:20:05.000Z",
      outcome: "error",
      response: {},
    },
    {
      schemaVersion: 1,
      exchangeIdentifier: "ex-3",
      missionIdentifier: "mission-h2",
      agentInstanceIdentifier: "agent-target",
      requestBodyJson: "{}",
      startedAtIso: "2026-12-19T02:10:00.000Z",
      completedAtIso: "2026-12-19T02:10:05.000Z",
      outcome: "tool-calls",
      response: {},
    },
    {
      schemaVersion: 1,
      exchangeIdentifier: "ex-4",
      missionIdentifier: "mission-h1",
      agentInstanceIdentifier: "agent-other",
      requestBodyJson: "{}",
      startedAtIso: "2026-12-19T01:30:00.000Z",
      completedAtIso: "2026-12-19T01:30:05.000Z",
      outcome: "success",
      response: {},
    },
  ];
  writeFileSync(
    path.join(stateDirectory, "devtools", "raw-exchanges", "raw-exchange-2026-12-19.jsonl"),
    lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
    "utf8",
  );
}

describe("Agent 运行历史读取（A2）", () => {
  it("① 按角色与请求计数聚合，只含本项目且该 Agent 参与的 mission", async () => {
    seed();
    const history = await readAgentRunHistory({
      stateDirectory,
      projectIdentifier: "project-a",
      agentInstanceIdentifier: "agent-target",
    });

    expect(history.totalExchangeCount).toBe(3);
    expect(history.errorExchangeCount).toBe(1);
    expect(history.lastActivityAtIso).toBe("2026-12-19T02:10:05.000Z");
    expect(history.missionTotalCount).toBe(2);

    const identifiers = history.missions.map((mission) => mission.missionIdentifier);
    expect(identifiers).toEqual(["mission-h2", "mission-h1"]);

    const h1 = history.missions.find((mission) => mission.missionIdentifier === "mission-h1");
    expect([...(h1?.roles ?? [])].sort()).toEqual(["executor", "main", "participant"]);
    expect(h1?.exchangeCount).toBe(2);
    expect(h1?.prompt).toBe("制作太阳系页面");
    expect(h1?.recordedStatus).toBe("done");

    const h2 = history.missions.find((mission) => mission.missionIdentifier === "mission-h2");
    expect([...(h2?.roles ?? [])].sort()).toEqual([
      "delegator",
      "executor",
      "responsible-secondary",
    ]);
    expect(h2?.exchangeCount).toBe(1);

    expect(identifiers).not.toContain("mission-h3");
    expect(identifiers).not.toContain("mission-h4");
  });

  it("② 其他 Agent 的视角互不串扰；空状态如实为空", async () => {
    seed();
    const other = await readAgentRunHistory({
      stateDirectory,
      projectIdentifier: "project-a",
      agentInstanceIdentifier: "agent-other",
    });
    expect(other.totalExchangeCount).toBe(1);
    expect(other.missionTotalCount).toBe(1);
    expect(other.missions[0]?.missionIdentifier).toBe("mission-h1");
    expect([...(other.missions[0]?.roles ?? [])].sort()).toEqual(["executor", "participant"]);

    const nobody = await readAgentRunHistory({
      stateDirectory,
      projectIdentifier: "project-a",
      agentInstanceIdentifier: "agent-nobody",
    });
    expect(nobody.totalExchangeCount).toBe(0);
    expect(nobody.missions).toEqual([]);
    expect(nobody.lastActivityAtIso).toBeNull();
  });
});
