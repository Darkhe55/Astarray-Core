/**
 * 2026-12-03（S7）：主 Agent 显式命令通道端到端。
 * 不依赖模型 tool_call，验证创建/列出/发送/移除与真实运行历史。
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";

let stateDirectory: string;

beforeEach(() => {
  stateDirectory = mkdtempSync(path.join(tmpdir(), "astarray-main-command-"));
});

afterEach(() => {
  rmSync(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("主 Agent 显式命令通道", () => {
  it("创建 → 列出 → 发送 → 移除，并写入工具事件", async () => {
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      facade.createSession({ sessionId: "session-command", mode: "assist" });
      /**
       * 2026-12-22（13.3）：创建次级必须挂在**已登记**的直属上级名下；
       * 先把主 Agent 档案登记为 L1，命令通道的创建才有合法父级。
       */
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });

      const created = await facade.submitConversationTurn({
        sessionId: "session-command",
        prompt: "请创建次级 Agent，名字叫验收次级",
        projectIdentifier: "project-a",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(created.kind).toBe("reply");
      if (created.kind !== "reply") throw new Error("expected reply");
      const createdIdMatch = created.replyText.match(/agent-[A-Za-z0-9-]+/);
      expect(createdIdMatch).not.toBeNull();
      const createdId = createdIdMatch![0]!;
      expect(created.replyText).toContain("验收次级");

      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main-b",
        projectIdentifier: "project-b",
        displayName: "B 项目主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const crossProject = await facade.submitConversationTurn({
        sessionId: "session-command",
        prompt: "跨项目发送给 agent-main-b（项目 project-b）：你好",
        projectIdentifier: "project-a",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      if (crossProject.kind !== "reply") throw new Error("expected reply");
      expect(crossProject.replyText).toContain("已跨项目发送消息");

      const listed = await facade.submitConversationTurn({
        sessionId: "session-command",
        prompt: "列出项目内有哪些 Agent",
        projectIdentifier: "project-a",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      if (listed.kind !== "reply") throw new Error("expected reply");
      expect(listed.replyText).toContain("验收次级");

      const sent = await facade.submitConversationTurn({
        sessionId: "session-command",
        prompt: "请调用 sendAgentMessage 向 " + createdId + " 发送：你好",
        projectIdentifier: "project-a",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      if (sent.kind !== "reply") throw new Error("expected reply");
      expect(sent.replyText).toContain("已发送消息");

      const inboxPath = path.join(
        stateDirectory,
        "collaboration",
        "inbox",
        createdId + ".json",
      );
      expect(readFileSync(inboxPath, "utf8")).toContain("你好");

      const removed = await facade.submitConversationTurn({
        sessionId: "session-command",
        prompt: "请移除次级 Agent，实例 " + createdId,
        projectIdentifier: "project-a",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      if (removed.kind !== "reply") throw new Error("expected reply");
      expect(removed.replyText).toContain("已移出工作流");

      const history = readFileSync(
        path.join(stateDirectory, "run-history", created.missionIdentifier + ".json"),
        "utf8",
      );
      expect(history).toContain("createSecondaryAgent");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
