import { describe, expect, it } from "vitest";

import { formatConversationContext } from "../../../packages/core/src/orchestration/conversation-context.js";

const base = {
  createdAtIso: "2026-12-03T00:00:00.000Z",
  prompt: "任务",
  reply: "回复",
};

describe("主 Agent 会话上下文", () => {
  it("① 子任务有 manifest 时只注入摘要/关键点，不注入回复全文", () => {
    const context = formatConversationContext([
      {
        ...base,
        missionIdentifier: "mission-child",
        role: "child",
        prompt: "整理报告",
        reply: "FULL_CHILD_REPLY_SHOULD_NOT_APPEAR",
        artifact: {
          artifactIdentifier: "artifact-1",
          title: "报告",
          summary: "摘要内容",
          keyPoints: ["要点一", "要点二"],
          sectionTitles: ["结论"],
        },
      },
    ]);
    expect(context).toContain("[交付物] 报告");
    expect(context).toContain("[摘要] 摘要内容");
    expect(context).toContain("要点一");
    expect(context).toContain("artifact-1");
    expect(context).not.toContain("FULL_CHILD_REPLY_SHOULD_NOT_APPEAR");
  });

  it("② 子任务没有 manifest 时只保留短摘要", () => {
    const longReply = "X".repeat(2000);
    const context = formatConversationContext([
      {
        ...base,
        missionIdentifier: "mission-child",
        role: "child",
        prompt: "执行",
        reply: longReply,
      },
    ]);
    expect(context).toContain("[子任务结果摘要]");
    expect(context).not.toContain(longReply);
    expect(context!.length).toBeLessThan(600);
  });

  it("③ 主 Agent 轮次保留回复，并受总字符上限约束", () => {
    const context = formatConversationContext(
      [
        {
          ...base,
          missionIdentifier: "mission-main-1",
          role: "main",
          prompt: "问题",
          reply: "回答",
        },
        {
          ...base,
          missionIdentifier: "mission-main-2",
          role: "main",
          prompt: "问题2",
          reply: "回答2",
        },
      ],
      { maxCharacters: 50 },
    );
    expect(context).toContain("[用户] 问题");
    expect(context!.length).toBeLessThanOrEqual(50);
  });
});
