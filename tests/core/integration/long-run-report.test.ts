/**
 * 2026-12-15（P3）：长任务周期汇报。
 *
 * mission 连续运行超阈值 ⇒ 主 Agent 只读回合生成「进展/安排/问题」汇报，
 * 落成主 Agent 回复（mission-main-*）；上次汇报时刻持久化，不重复汇报。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

let stateDirectory = "";
let server: http.Server;
let responseIndex = 0;
const requestBodies: string[] = [];

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-long-run-"));
  responseIndex = 0;
  requestBodies.length = 0;
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      requestBodies.push(body);
      const payloads = [
        { text: "进展：已完成 60%；安排：继续跑剩余部分；问题：暂无。" },
        {
          report: "进展：过半；安排：取消跑偏的下级；问题：暂无。",
          cancelMissionIdentifiers: ["mission-child-1", "mission-running-self"],
        },
      ];
      const payload = payloads[Math.min(responseIndex, payloads.length - 1)] ?? payloads[0]!;
      responseIndex += 1;
      const text = "text" in payload ? payload.text : JSON.stringify(payload);
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({
            choices: [{ delta: { content: text }, finish_reason: "stop" }],
          }) +
          "\n\ndata: [DONE]\n\n",
      );
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function createFacade(): Promise<AstarrayApplicationFacade> {
  const address = server.address() as { port: number };
  const endpoint = "http://127.0.0.1:" + address.port + "/v1";
  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async () => true,
      readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
    },
  });
  registry.register(createOpenAiCompatibleProviderRegistration());
  return await AstarrayApplicationFacade.create({
    stateDirectory,
    mode: "assist",
    runtime: "provider",
    isConversationMode: true,
    useFeedbackProcess: false,
    providerRuntimeRegistry: registry,
    provider: {
      providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
      modelIdentifier: "fake-model",
      allowedModelIdentifiers: ["fake-model"],
      requiredCapabilities: ["streaming"],
      baseUrl: endpoint,
      protectedCredentialReferenceId: "cred-1",
      requestTimeoutMilliseconds: 5_000,
    },
  });
}

/** 造一个"已运行 6 小时"的 running mission 摘要（默认阈值 5h ⇒ 立即到期）。 */
async function seedRunningMission(missionIdentifier: string): Promise<void> {
  const missionDirectory = path.join(stateDirectory, "missions", missionIdentifier);
  await fs.mkdir(missionDirectory, { recursive: true });
  await fs.writeFile(
    path.join(missionDirectory, "summary.json"),
    JSON.stringify({
      schemaVersion: 1,
      missionId: missionIdentifier,
      status: "running",
      createdAtIso: new Date(Date.now() - 6 * 3_600_000).toISOString(),
      prompt: "长跑任务",
      projectIdentifier: "project-a",
      conversationIdentifier: "conv-long",
    }),
  );
}

async function readMainReplySummaries(): Promise<
  ReadonlyArray<{ missionId?: string; prompt?: string; replyText?: string }>
> {
  const missionsDirectory = path.join(stateDirectory, "missions");
  const entries = await fs.readdir(missionsDirectory, { withFileTypes: true });
  const summaries: Array<{ missionId?: string; prompt?: string; replyText?: string }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("mission-main-")) continue;
    const summary = JSON.parse(
      await fs.readFile(path.join(missionsDirectory, entry.name, "summary.json"), "utf8"),
    ) as { missionId?: string; prompt?: string };
    /** 回复正文在 run-history 的 model-note 事件里（与核心上下文构建同源）。 */
    let replyText = "";
    try {
      const history = JSON.parse(
        await fs.readFile(
          path.join(stateDirectory, "run-history", entry.name + ".json"),
          "utf8",
        ),
      ) as { segments?: Array<{ events?: Array<{ kind?: string; payloadJson?: string }> }> };
      for (const segment of history.segments ?? []) {
        for (const event of segment.events ?? []) {
          if (event.kind !== "model-note" || typeof event.payloadJson !== "string") continue;
          const payload = JSON.parse(event.payloadJson) as { text?: unknown };
          if (typeof payload.text === "string" && payload.text.trim() !== "") {
            replyText = payload.text;
          }
        }
      }
    } catch {
      /* 无历史 ⇒ 空回复 */
    }
    summaries.push({ ...summary, replyText });
  }
  return summaries;
}

describe("长任务周期汇报", () => {
  it("超阈值 running mission 触发一次主 Agent 进展汇报并记录时刻", async () => {
    await seedRunningMission("mission-running-self");
    const facade = await createFacade();
    try {
      responseIndex = 0;
      await facade.runLongRunReportSweep();
      const replies = await readMainReplySummaries();
      expect(replies.length).toBe(1);
      expect(replies[0]!.replyText).toContain("进展：已完成 60%");
      expect(replies[0]!.prompt).toContain("mission-running-self");
      /** 汇报时刻已持久化：紧接着再扫不重复汇报。 */
      await facade.runLongRunReportSweep();
      const repliesAfter = await readMainReplySummaries();
      expect(repliesAfter.length).toBe(1);
      const reportState = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "long-run-reports.json"), "utf8"),
      ) as { reportedAtByMission?: Record<string, string> };
      expect(reportState.reportedAtByMission?.["mission-running-self"]).toBeDefined();
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("汇报可顺带取消下级任务（JSON 约定），正文不带 JSON 残片", async () => {
    await seedRunningMission("mission-running-self");
    const facade = await createFacade();
    try {
      responseIndex = 1;
      await facade.runLongRunReportSweep();
      const replies = await readMainReplySummaries();
      expect(replies.length).toBe(1);
      expect(replies[0]!.replyText).toBe("进展：过半；安排：取消跑偏的下级；问题：暂无。");
      expect(replies[0]!.replyText).not.toContain("cancelMissionIdentifiers");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("阈值关闭（<=0）时不产生汇报", async () => {
    await seedRunningMission("mission-running-self");
    const facade = await createFacade();
    try {
      /** 通过创建选项关闭后重建门面。 */
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
    const address = server.address() as { port: number };
    const endpoint = "http://127.0.0.1:" + address.port + "/v1";
    const registry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
      },
    });
    registry.register(createOpenAiCompatibleProviderRegistration());
    const disabledFacade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      isConversationMode: true,
      useFeedbackProcess: false,
      providerRuntimeRegistry: registry,
      longRunReportThresholdMs: 0,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 5_000,
      },
    });
    try {
      await disabledFacade.runLongRunReportSweep();
      const replies = await readMainReplySummaries();
      expect(replies.length).toBe(0);
    } finally {
      await disabledFacade.shutdown().catch(() => undefined);
    }
  });
});
