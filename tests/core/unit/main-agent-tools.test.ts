import { describe, expect, it } from "vitest";

import {
  buildMainAgentToolDescriptors,
  createMainAgentToolPort,
} from "../../../packages/core/src/orchestration/main-agent-tools.js";

describe("主 Agent 控制面工具", () => {
  it("① 只暴露列 Agent、创建次级、移除次级", () => {
    expect(buildMainAgentToolDescriptors().map((descriptor) => descriptor.name)).toEqual([
      "listProjectAgents",
      "createSecondaryAgent",
      "removeSecondaryAgent",
      "sendAgentMessage",
      "readAgentInbox",
      "getProjectOverview",
      "listProjectArtifacts",
      "getArtifactSummary",
      "presentArtifact",
      "createAuthorizationEnvelope",
      "presentAuthorizationSummary",
      "getExecutionSummary",
      "presentExecutionSummary",
      "readConversationHistory",
      "replyToUser",
      "requestCrossProjectCommunication",
    ]);
  });

  it("①-R1 replyToUser 经注入端口立即投递；kind 非法回落 answer", async () => {
    const delivered: Array<{ text: string; kind?: "answer" | "progress" | "ack" }> = [];
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => {
        throw new Error("unused");
      },
      removeAgent: async () => undefined,
      replyToUser: async (input) => {
        delivered.push(input);
        return { delivered: true as const };
      },
    });
    const ack = await port.execute(
      "replyToUser",
      JSON.stringify({ text: "好的，我先去查", kind: "ack" }),
      "call-reply-1",
      new AbortController().signal,
    );
    expect(ack.kind).toBe("success");
    const weird = await port.execute(
      "replyToUser",
      JSON.stringify({ text: "继续", kind: "bogus" }),
      "call-reply-2",
      new AbortController().signal,
    );
    expect(weird.kind).toBe("success");
    expect(delivered).toEqual([
      { text: "好的，我先去查", kind: "ack" },
      { text: "继续", kind: "answer" },
    ]);
    const empty = await port.execute(
      "replyToUser",
      JSON.stringify({ text: "  " }),
      "call-reply-3",
      new AbortController().signal,
    );
    expect(empty.kind).toBe("error");
    /** 端口未装配 ⇒ 如实报错，不假装已送达。 */
    const unwired = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => {
        throw new Error("unused");
      },
      removeAgent: async () => undefined,
    });
    const missing = await unwired.execute(
      "replyToUser",
      JSON.stringify({ text: "你好" }),
      "call-reply-4",
      new AbortController().signal,
    );
    expect(missing.kind).toBe("error");
    if (missing.kind === "error") expect(missing.errorCode).toBe("reply-unavailable");
  });

  it("①-b 授权摘要工具只返回展示结构", async () => {
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => { throw new Error("no"); },
      removeAgent: async () => undefined,
    });
    const result = await port.execute(
      "presentAuthorizationSummary",
      JSON.stringify({ summary: { title: "准备视频工具", purpose: "转格式", status: "ready" } }),
      "call-auth",
      new AbortController().signal,
    );
    expect(result.kind).toBe("success");
    if (result.kind === "success") {
      expect(result.outputText).toContain("authorization-summary");
      expect(result.outputText).not.toContain("ffmpeg");
    }
  });

  it("② 工具端口真实调用注入的持久化端口", async () => {
    const calls: string[] = [];
    const port = createMainAgentToolPort({
      listAgents: async () => [
        { agentInstanceIdentifier: "agent-a", displayName: "牛牛", hierarchyLevel: 1 },
      ],
      createSecondaryAgent: async (input) => {
        calls.push("create:" + input.displayName);
        return {
          agentInstanceIdentifier: "agent-b",
          displayName: input.displayName,
          hierarchyLevel: 2,
        };
      },
      removeAgent: async (identifier) => {
        calls.push("remove:" + identifier);
      },
    });
    const list = await port.execute("listProjectAgents", "{}", "call-1", new AbortController().signal);
    expect(list.kind).toBe("success");
    if (list.kind === "success") expect(list.outputText).toContain("agent-a");
    const create = await port.execute(
      "createSecondaryAgent",
      JSON.stringify({ displayName: "新次级" }),
      "call-2",
      new AbortController().signal,
    );
    expect(create.kind).toBe("success");
    await port.execute(
      "removeSecondaryAgent",
      JSON.stringify({ agentInstanceIdentifier: "agent-b" }),
      "call-3",
      new AbortController().signal,
    );
    expect(calls).toEqual(["create:新次级", "remove:agent-b"]);
  });

  it("③ 空名称与未知工具失败", async () => {
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => {
        throw new Error("should not run");
      },
      removeAgent: async () => undefined,
    });
    const empty = await port.execute(
      "createSecondaryAgent",
      JSON.stringify({ displayName: "" }),
      "call-4",
      new AbortController().signal,
    );
    expect(empty.kind).toBe("error");
    const unknown = await port.execute("writeFile", "{}", "call-5", new AbortController().signal);
    expect(unknown.kind).toBe("error");
  });

  it("④ 通信工具可发送并读取收件箱", async () => {
    const sent: string[] = [];
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => {
        throw new Error("unused");
      },
      removeAgent: async () => undefined,
      sendMessage: async (input) => {
        sent.push(input.toAgentInstanceIdentifier + ":" + input.text);
        return { messageIdentifier: "msg-1" };
      },
      readInbox: async () => [
        {
          messageIdentifier: "msg-1",
          senderAgentInstanceIdentifier: "agent-a",
          summary: "你好",
          receivedAtIso: "2026-12-03T00:00:00.000Z",
        },
      ],
    });
    const send = await port.execute(
      "sendAgentMessage",
      JSON.stringify({ toAgentInstanceIdentifier: "agent-b", text: "你好" }),
      "call-6",
      new AbortController().signal,
    );
    expect(send.kind).toBe("success");
    expect(sent).toEqual(["agent-b:你好"]);
    const inbox = await port.execute("readAgentInbox", "{}", "call-7", new AbortController().signal);
    expect(inbox.kind).toBe("success");
    if (inbox.kind === "success") expect(inbox.outputText).toContain("msg-1");
  });

  it("⑤ 文档工具只返回摘要并可呈现", async () => {
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => {
        throw new Error("unused");
      },
      removeAgent: async () => undefined,
      listArtifacts: async () => [
        { artifactIdentifier: "artifact-1", title: "报告", summary: "摘要" },
      ],
      getArtifactSummary: async () => ({
        artifactIdentifier: "artifact-1",
        summary: "摘要",
        keyPoints: ["要点"],
      }),
      presentArtifact: async (input) => ({ presented: true, artifactId: input.artifactId }),
    });
    const list = await port.execute("listProjectArtifacts", "{}", "call-8", new AbortController().signal);
    expect(list.kind).toBe("success");
    if (list.kind === "success") expect(list.outputText).toContain("artifact-1");
    const summary = await port.execute(
      "getArtifactSummary",
      JSON.stringify({ artifactId: "artifact-1" }),
      "call-9",
      new AbortController().signal,
    );
    expect(summary.kind).toBe("success");
    const presented = await port.execute(
      "presentArtifact",
      JSON.stringify({ artifactId: "artifact-1" }),
      "call-10",
      new AbortController().signal,
    );
    expect(presented.kind).toBe("success");
    if (presented.kind === "success") expect(presented.outputText).toContain("\"presented\":true");
  });

  it("①-c 主 Agent 创建任务信封只返回标识", async () => {
    let received: Record<string, unknown> | null = null;
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => { throw new Error("no"); },
      removeAgent: async () => undefined,
      createAuthorizationEnvelope: async (input) => {
        received = input as Record<string, unknown>;
        return { authorizationIdentifier: "auth-new" };
      },
    });
    const result = await port.execute(
      "createAuthorizationEnvelope",
      JSON.stringify({
        intentSummary: "转换视频",
        allowedCapabilities: ["video.transcode"],
        allowedWriteRoots: ["."],
        allowedNetworkEndpoints: [],
        maximumInstallBytes: 100,
        maximumDurationSeconds: 60,
        maximumRisk: "low",
      }),
      "call-envelope",
      new AbortController().signal,
    );
    expect(result.kind).toBe("success");
    if (result.kind === "success") expect(result.outputText).toContain("auth-new");
    expect((received as { intentSummary?: unknown } | null)?.intentSummary).toBe("转换视频");
  });

  it("①-d 执行结果工具只返回展示结构", async () => {
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => { throw new Error("no"); },
      removeAgent: async () => undefined,
    });
    const result = await port.execute(
      "presentExecutionSummary",
      JSON.stringify({ summary: { title: "转换视频", outcome: "completed", message: "已完成。" } }),
      "call-exec",
      new AbortController().signal,
    );
    expect(result.kind).toBe("success");
    if (result.kind === "success") expect(result.outputText).toContain("execution-summary");
  });

  it("①-e 读取执行摘要走注入端口", async () => {
    const port = createMainAgentToolPort({
      listAgents: async () => [],
      createSecondaryAgent: async () => { throw new Error("no"); },
      removeAgent: async () => undefined,
      getExecutionSummary: async (requestIdentifier) => ({
        requestIdentifier,
        outcome: "completed",
        message: "已完成。",
      }),
    });
    const result = await port.execute(
      "getExecutionSummary",
      JSON.stringify({ requestIdentifier: "exec-1" }),
      "call-summary",
      new AbortController().signal,
    );
    expect(result.kind).toBe("success");
    if (result.kind === "success") expect(result.outputText).toContain("已完成");
  });
});
