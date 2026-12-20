/**
 * V3-#2（2026-12-20）：拒绝判负的收口识别——mapMissionStatus 回归测试。
 *
 * 背景：Assist 拒绝授权 ⇒ failBlockedTask 把任务落成 failed、
 * onMissionGateBlocked 把 mission summary 落成 blocked。此前映射只认
 * summary 的 done/failed/cancelled，「blocked + 链上 failed」落到非终态
 * blocked ⇒ 任务监视器永不到达终态 ⇒ 指令槽位不释放、排队消息永不消费、
 * GUI 挂「运行中」（V3 实测 mission-ecefba27）。
 *
 * 边界（R84 必须保住）：早停续跑期间任务仍 blocked（可续跑），不得收口。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";

let stateDirectory = "";
let facade: AstarrayApplicationFacade;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-deny-map-"));
  facade = await AstarrayApplicationFacade.create({
    stateDirectory,
    mode: "assist",
    useFeedbackProcess: false,
  });
});

afterEach(async () => {
  await facade.shutdown().catch(() => undefined);
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function makeTask(status: string, id: string): Record<string, unknown> {
  return {
    id,
    description: "探针任务",
    dependsOn: [],
    taskType: "general",
    toolNames: ["readFile"],
    assignedAgentId: null,
    status,
    resultLocation: null,
  };
}

async function fabricateMission(input: {
  readonly missionIdentifier: string;
  readonly summaryStatus: string;
  readonly taskStatuses: ReadonlyArray<string>;
}): Promise<void> {
  const missionDirectory = path.join(stateDirectory, "missions", input.missionIdentifier);
  await fs.mkdir(missionDirectory, { recursive: true });
  await fs.writeFile(
    path.join(missionDirectory, "summary.json"),
    JSON.stringify({
      schemaVersion: 1,
      missionId: input.missionIdentifier,
      mode: "assist",
      prompt: "探针",
      createdAtIso: new Date().toISOString(),
      status: input.summaryStatus,
      statusUpdatedAtIso: new Date().toISOString(),
    }),
  );
  await fs.writeFile(
    path.join(missionDirectory, "task-chain.json"),
    JSON.stringify({
      schemaVersion: 1,
      missionId: input.missionIdentifier,
      revision: 1,
      updatedAtIso: new Date().toISOString(),
      tasks: input.taskStatuses.map((status, index) =>
        makeTask(status, "T-" + String(index + 1).padStart(3, "0")),
      ),
    }),
  );
}

describe("V3-#2：拒绝判负收口的任务状态映射", () => {
  it("① summary blocked + 任务链全部 failed ⇒ 终态 failed（拒绝判负收口）", async () => {
    await fabricateMission({
      missionIdentifier: "mission-deny-all-failed",
      summaryStatus: "blocked",
      taskStatuses: ["failed"],
    });
    const mission = await facade.queryMission("mission-deny-all-failed");
    expect(mission.status).toBe("failed");
  });

  it("② 部分 done 部分 failed 的全终态链 ⇒ 终态 failed", async () => {
    await fabricateMission({
      missionIdentifier: "mission-deny-mixed-terminal",
      summaryStatus: "blocked",
      taskStatuses: ["done", "failed"],
    });
    const mission = await facade.queryMission("mission-deny-mixed-terminal");
    expect(mission.status).toBe("failed");
  });

  it("③ R84 保护：任务仍 blocked（早停可续跑）⇒ 不收口，保持 blocked", async () => {
    await fabricateMission({
      missionIdentifier: "mission-early-stop",
      summaryStatus: "blocked",
      taskStatuses: ["blocked"],
    });
    const mission = await facade.queryMission("mission-early-stop");
    expect(mission.status).toBe("blocked");
  });

  it("④ 重试窗口：failed + running 混合（未全终态）⇒ 不提前收口", async () => {
    await fabricateMission({
      missionIdentifier: "mission-retry-window",
      summaryStatus: "blocked",
      taskStatuses: ["failed", "running"],
    });
    const mission = await facade.queryMission("mission-retry-window");
    expect(mission.status).toBe("blocked");
  });

  it("⑤ summary 直落 failed ⇒ failed（既有路径不受影响）", async () => {
    await fabricateMission({
      missionIdentifier: "mission-direct-failed",
      summaryStatus: "failed",
      taskStatuses: ["failed"],
    });
    const mission = await facade.queryMission("mission-direct-failed");
    expect(mission.status).toBe("failed");
  });
});
