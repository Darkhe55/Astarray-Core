import { describe, expect, it } from "vitest";

import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import type { BuiltinToolExecutionContext } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";

function context(overrides: Record<string, unknown> = {}): BuiltinToolExecutionContext {
  return {
    workspaceBoundary: new WorkspaceBoundary(process.cwd()),
    temporaryDirectoryPath: process.cwd(),
    requestingAgentInstanceId: "agent-worker",
    protectedStoragePolicy: {
      isProtected: () => false,
      assertGenericToolAccessAllowed: () => undefined,
    },
    backupServicePort: null,
    vault: null,
    deletionController: null,
    ...overrides,
  } as unknown as BuiltinToolExecutionContext;
}

describe("中心任务闭合工具 C3", () => {
  it("① replyToTaskPublisher 只透传答复字段", async () => {
    let received: Record<string, unknown> | null = null;
    const ctx = context({
      replyToTaskPublisher: async (input: Record<string, unknown>) => {
        received = input;
        return { replyIdentifier: "reply-1" };
      },
    });
    const result = await executeBuiltinTool(
      "replyToTaskPublisher",
      JSON.stringify({
        taskId: "T-1",
        expectedRevision: 3,
        summary: "已完成",
        status: "completed",
      }),
      ctx,
    );
    expect(result.outputText).toContain("reply-1");
    expect(received).toMatchObject({
      taskId: "T-1",
      expectedRevision: 3,
      summary: "已完成",
      status: "completed",
    });
  });

  it("② closeCentralTask 透传 adjust 结构", async () => {
    let received: Record<string, unknown> | null = null;
    const ctx = context({
      closeCentralTask: async (input: Record<string, unknown>) => {
        received = input;
        return { closureIdentifier: "closure-1" };
      },
    });
    const result = await executeBuiltinTool(
      "closeCentralTask",
      JSON.stringify({
        taskId: "T-1",
        expectedRevision: 4,
        closureMode: "adjust",
        summary: "需要微调",
        publisherReplyIdentifier: "reply-1",
        adjustedTask: { title: "新任务", content: "新内容", reason: "范围调整" },
      }),
      ctx,
    );
    expect(result.outputText).toContain("closure-1");
    expect(received).toMatchObject({
      closureMode: "adjust",
      publisherReplyIdentifier: "reply-1",
      adjustedTask: { title: "新任务", content: "新内容", reason: "范围调整" },
    });
  });

  it("③ 端口未装配或参数缺失明确失败", async () => {
    await expect(
      executeBuiltinTool(
        "closeCentralTask",
        JSON.stringify({
          taskId: "T-1",
          expectedRevision: 4,
          closureMode: "complete",
          summary: "完成",
          publisherReplyIdentifier: "reply-1",
        }),
        context(),
      ),
    ).rejects.toThrow("closeCentralTask 端口未装配");

    await expect(
      executeBuiltinTool(
        "replyToTaskPublisher",
        JSON.stringify({ taskId: "", expectedRevision: 1, summary: "x", status: "completed" }),
        context({
          replyToTaskPublisher: async () => ({ replyIdentifier: "unused" }),
        }),
      ),
    ).rejects.toThrow("replyToTaskPublisher 参数非法");
  });
});
