import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";

let stateDirectory: string;

beforeEach(() => {
  stateDirectory = mkdtempSync(path.join(tmpdir(), "astarray-main-reply-"));
});

afterEach(() => {
  rmSync(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("主 Agent 纯回答 mission", () => {
  it("写入已完成 summary 和 model-note，不启动 Worker", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      facade.createSession({ sessionId: "session-main-reply", mode: "assist" });
      const result = await facade.submitMainAgentReply({
        sessionId: "session-main-reply",
        prompt: "你能做什么",
        replyText: "我可以帮你查看项目。",
        projectIdentifier: "project-a",
      });
      const summary = JSON.parse(
        readFileSync(
          path.join(stateDirectory, "missions", result.missionIdentifier, "summary.json"),
          "utf8",
        ),
      ) as { status?: string; prompt?: string; projectIdentifier?: string };
      expect(summary.status).toBe("done");
      expect(summary.prompt).toBe("你能做什么");
      expect(summary.projectIdentifier).toBe("project-a");
      const runHistory = readFileSync(
        path.join(
          stateDirectory,
          "run-history",
          result.missionIdentifier + ".json",
        ),
        "utf8",
      );
      expect(runHistory).toContain("我可以帮你查看项目。");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
