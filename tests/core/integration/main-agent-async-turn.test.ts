/**
 * P1（2026-12-15，全双工即发即答）：submitConversationTurn({ waitForReply: false }) ——
 *
 * 同步路径下调用方要等整轮模型调用跑完（GUI 用户实测：发送后长时间停
 * 「正在处理这条消息…」）。异步受理必须先落 running 主回合 mission 信封即返回；
 * 后台决策完成后收尾（done + model-note），失败则 blocked + 失败说明。
 * 失败说明**不带 [种类] 前缀**——升格契约把前缀条目留在「执行过程」组，
 * 失败必须能升格为正文气泡。
 *
 * G4（2026-12-19，UTLA §6.1，用户确认版插话语义）：异步路径同会话新消息
 * **不再抢占**——回合进行中 ⇒ 话语排入插话队列，在「模型调用前安全点」补进
 * 上下文末尾续跑本回合；回合收尾时队列仍非空 ⇒ 另起后续回合处理（接力）。
 * R1-b 抢占语义只保留在同步路径（调用方阻塞等待、无法在本回合内插话）。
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
/** 每个用例覆盖：下一次（或每次）模型请求怎么应答。 */
let respond: (response: http.ServerResponse) => void;
/** 逐条捕获模型请求体（插话注入与接力 prompt 的断言依据）。 */
let requestBodies: string[] = [];

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-async-turn-"));
  requestBodies = [];
  respond = (response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(
      "data: " +
        JSON.stringify({ choices: [{ delta: { content: "直接回答" }, finish_reason: "stop" }] }) +
        "\n\ndata: [DONE]\n\n",
    );
    response.end();
  };
  server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += String(chunk)));
    request.on("end", () => {
      requestBodies.push(body);
      void respond(response);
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

async function readSummary(missionIdentifier: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await fs.readFile(
      path.join(stateDirectory, "missions", missionIdentifier, "summary.json"),
      "utf8",
    ),
  ) as Record<string, unknown>;
}

async function waitMissionTerminal(missionIdentifier: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const summary = await readSummary(missionIdentifier);
    if (summary["status"] !== "running") return summary;
    if (Date.now() > deadline) throw new Error("mission 迟迟未收尾：" + missionIdentifier);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function readModelNotes(missionIdentifier: string): Promise<string[]> {
  const historyPath = path.join(
    stateDirectory,
    "run-history",
    missionIdentifier + ".json",
  );
  const history = JSON.parse(await fs.readFile(historyPath, "utf8")) as {
    segments: Array<{ events: Array<{ kind: string; payloadJson: string }> }>;
  };
  return history.segments
    .flatMap((segment) => segment.events)
    .filter((event) => event.kind === "model-note")
    .map((event) => (JSON.parse(event.payloadJson) as { text?: string }).text ?? "");
}

describe("主 Agent 异步回合（waitForReply=false）", () => {
  it("① 受理即返回 running 信封；后台完成后 mission 置 done、回复落 model-note", async () => {
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-async", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "你好",
        conversationIdentifier: "conv-async",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      expect(turn.kind).toBe("accepted");
      if (turn.kind !== "accepted") throw new Error("expected accepted");
      /** 返回时后台尚未完成：信封必须是 running（否则说明仍在同步等待）。 */
      expect((await readSummary(turn.missionIdentifier))["status"]).toBe("running");

      const terminal = await waitMissionTerminal(turn.missionIdentifier);
      expect(terminal["status"]).toBe("done");
      expect(await readModelNotes(turn.missionIdentifier)).toContain("直接回答");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("② 后台委派：mission 置 done、汇报文案落 model-note、子任务真实创建", async () => {
    respond = (response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({
            choices: [
              {
                delta: {
                  content: JSON.stringify({
                    decision: "delegate",
                    groups: [{ title: "整理文档", description: "整理 README" }],
                  }),
                },
                finish_reason: "stop",
              },
            ],
          }) +
          "\n\ndata: [DONE]\n\n",
      );
      response.end();
    };
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-async", mode: "assist" });
      const before = await fs
        .readdir(path.join(stateDirectory, "missions"))
        .catch(() => [] as string[]);
      const turn = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "帮我整理文档",
        conversationIdentifier: "conv-async-delegate",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      expect(turn.kind).toBe("accepted");
      if (turn.kind !== "accepted") throw new Error("expected accepted");

      const terminal = await waitMissionTerminal(turn.missionIdentifier);
      expect(terminal["status"]).toBe("done");
      const notes = await readModelNotes(turn.missionIdentifier);
      expect(notes.some((note) => note.includes("已安排 1 个任务组"))).toBe(true);
      /** 委派真实发生：mission 目录里多出主回合之外的子 mission。 */
      const after = await fs
        .readdir(path.join(stateDirectory, "missions"))
        .catch(() => [] as string[]);
      expect(after.length).toBeGreaterThan(before.length + 1);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("④ R1-b 同步路径抢占：同步新消息 abort 进行中的异步回合（blocked + [打断]），同步回合直接返回回答", async () => {
    let requestIndex = 0;
    respond = (response) => {
      requestIndex += 1;
      if (requestIndex === 1) {
        /** 第一次请求挂起不写，等客户端 abort（连接关闭后收尾，不写任何内容）。 */
        response.on("close", () => {
          try {
            response.end();
          } catch {
            // 已关闭
          }
        });
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({ choices: [{ delta: { content: "第二条的回答" }, finish_reason: "stop" }] }) +
          "\n\ndata: [DONE]\n\n",
      );
      response.end();
    };
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-async", mode: "assist" });
      const first = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "第一条（会被打断）",
        conversationIdentifier: "conv-preempt",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (first.kind !== "accepted") throw new Error("expected accepted");
      /** 等第一条的模型请求真正在途，再插话。 */
      const inflightDeadline = Date.now() + 5_000;
      while (requestIndex === 0 && Date.now() < inflightDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(requestIndex).toBe(1);

      /**
       * G4：异步路径不再抢占；R1-b 抢占只保留在同步路径（调用方阻塞等待、
       * 无法在本回合内插话）。同步提交 ⇒ 先 abort 残留异步回合，自身跑决策。
       */
      const second = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "第二条（同步插话）",
        conversationIdentifier: "conv-preempt",
        targetAgentHierarchyLevel: 1,
      });
      expect(second.kind).toBe("reply");
      if (second.kind !== "reply") throw new Error("expected reply");
      expect(second.replyText).toContain("第二条的回答");

      const firstTerminal = await waitMissionTerminal(first.missionIdentifier);
      expect(firstTerminal["status"]).toBe("blocked");
      const firstNotes = await readModelNotes(first.missionIdentifier);
      /**
       * 打断收尾带 [打断] 前缀 —— 升格契约把前缀条目留在「执行过程」组，
       * 不产生用户气泡（用户已有新回合，旧回合的"被打断"不该刷屏）。
       */
      expect(firstNotes.some((note) => note.startsWith("[打断]"))).toBe(true);
      expect(firstNotes.some((note) => note.includes("主 Agent 应答失败"))).toBe(false);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("⑤ R1-a 回合内先答后做：replyToUser 中途回复先于最终文本落 run-history", async () => {
    let requestIndex = 0;
    respond = (response) => {
      requestIndex += 1;
      response.writeHead(200, { "content-type": "text/event-stream" });
      if (requestIndex === 1) {
        /** 第一轮：模型先调 replyToUser（回合不结束）。 */
        response.write(
          "data: " +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_reply_1",
                        type: "function",
                        function: {
                          name: "replyToUser",
                          arguments: JSON.stringify({ text: "好的，我先去查", kind: "ack" }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }) +
            "\n\ndata: [DONE]\n\n",
        );
        response.end();
        return;
      }
      /** 第二轮（拿到工具结果后）：产出最终文本。 */
      response.write(
        "data: " +
          JSON.stringify({ choices: [{ delta: { content: "查完了，这是结论" }, finish_reason: "stop" }] }) +
          "\n\ndata: [DONE]\n\n",
      );
      response.end();
    };
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-async", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "帮我查一下资料",
        conversationIdentifier: "conv-interim",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (turn.kind !== "accepted") throw new Error("expected accepted");

      const terminal = await waitMissionTerminal(turn.missionIdentifier);
      expect(terminal["status"]).toBe("done");
      const notes = await readModelNotes(turn.missionIdentifier);
      /** 中途回复先于最终回复落盘（升格按序 ⇒ 气泡顺序一致）。 */
      expect(notes).toEqual(["好的，我先去查", "查完了，这是结论"]);
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("⑥ G4 回合内插话：话语在下一模型调用安全点注入，同一 mission 续跑完成", async () => {
    let requestIndex = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve));
    respond = async (response) => {
      requestIndex += 1;
      if (requestIndex === 1) {
        /** 第一轮挂起等插话入队，然后让模型调 replyToUser（回合继续）。 */
        await firstGate;
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(
          "data: " +
            JSON.stringify({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_reply_g4",
                        type: "function",
                        function: {
                          name: "replyToUser",
                          arguments: JSON.stringify({ text: "好的，我先去查", kind: "ack" }),
                        },
                      },
                    ],
                  },
                  finish_reason: "tool_calls",
                },
              ],
            }) +
            "\n\ndata: [DONE]\n\n",
        );
        response.end();
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({ choices: [{ delta: { content: "查完了，这是结论" }, finish_reason: "stop" }] }) +
          "\n\ndata: [DONE]\n\n",
      );
      response.end();
    };
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-async", mode: "assist" });
      const first = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "帮我查一下资料",
        conversationIdentifier: "conv-g4-inject",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (first.kind !== "accepted") throw new Error("expected accepted");
      /** 等第一条的模型请求真正在途（挂起中），再插话。 */
      const inflightDeadline = Date.now() + 5_000;
      while (requestIndex === 0 && Date.now() < inflightDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(requestIndex).toBe(1);

      const second = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "顺带说下进度要求",
        conversationIdentifier: "conv-g4-inject",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (second.kind !== "accepted") throw new Error("expected accepted");
      /** G4：回合进行中插话 ⇒ 入队续跑，返回进行中回合的同一个 mission。 */
      expect(second.missionIdentifier).toBe(first.missionIdentifier);
      releaseFirst();

      const terminal = await waitMissionTerminal(first.missionIdentifier);
      expect(terminal["status"]).toBe("done");
      /**
       * 插话在第二（及以后）次模型调用的安全点注入：第二轮请求体必须
       * 携带插话文本（user 角色补在上下文末尾），且全程只有一次回合。
       */
      expect(requestBodies.length).toBe(2);
      expect(requestBodies[1]).toContain("顺带说下进度要求");
      expect(requestBodies[0]).not.toContain("顺带说下进度要求");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("⑦ G4 回合收尾时队列非空：另起后续回合处理（接力），消息不丢", async () => {
    let requestIndex = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve));
    respond = async (response) => {
      requestIndex += 1;
      if (requestIndex === 1) {
        /** 第一轮挂起等插话入队，然后直接给最终文本（回合就此结束）。 */
        await firstGate;
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(
          "data: " +
            JSON.stringify({ choices: [{ delta: { content: "第一条的回答" }, finish_reason: "stop" }] }) +
            "\n\ndata: [DONE]\n\n",
        );
        response.end();
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({ choices: [{ delta: { content: "接力回合的回答" }, finish_reason: "stop" }] }) +
          "\n\ndata: [DONE]\n\n",
      );
      response.end();
    };
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-async", mode: "assist" });
      const first = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "第一条",
        conversationIdentifier: "conv-g4-relay",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (first.kind !== "accepted") throw new Error("expected accepted");
      const inflightDeadline = Date.now() + 5_000;
      while (requestIndex === 0 && Date.now() < inflightDeadline) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(requestIndex).toBe(1);

      const second = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "后续问题",
        conversationIdentifier: "conv-g4-relay",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      if (second.kind !== "accepted") throw new Error("expected accepted");
      expect(second.missionIdentifier).toBe(first.missionIdentifier);
      releaseFirst();

      /** 第一回合正常完成（最终文本回合没有注入机会）。 */
      const firstTerminal = await waitMissionTerminal(first.missionIdentifier);
      expect(firstTerminal["status"]).toBe("done");
      expect(await readModelNotes(first.missionIdentifier)).toContain("第一条的回答");

      /**
       * 接力：插话在回合收尾时被排空，另起后续回合（新 mission 信封），
       * 以插话为 prompt 跑完——消息绝不丢失。
       */
      const relayDeadline = Date.now() + 15_000;
      let relayMissionIdentifier = "";
      for (;;) {
        const entries = await fs
          .readdir(path.join(stateDirectory, "missions"))
          .catch(() => [] as string[]);
        const candidate = entries.find(
          (entry) => entry.startsWith("mission-main-") && entry !== first.missionIdentifier,
        );
        if (candidate !== undefined) {
          relayMissionIdentifier = candidate;
          break;
        }
        if (Date.now() > relayDeadline) throw new Error("接力回合迟迟未创建");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const relayTerminal = await waitMissionTerminal(relayMissionIdentifier);
      expect(relayTerminal["status"]).toBe("done");
      expect(await readModelNotes(relayMissionIdentifier)).toContain("接力回合的回答");
      expect(requestBodies.length).toBe(2);
      expect(requestBodies[1]).toContain("后续问题");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });

  it("③ 后台失败如实收尾：mission 置 blocked、失败说明可作正文气泡（无 [种类] 前缀）", async () => {
    respond = (response) => {
      response.writeHead(500, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "provider-down" }));
    };
    const facade = await createFacade();
    try {
      facade.createSession({ sessionId: "session-async", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-async",
        prompt: "你好",
        conversationIdentifier: "conv-async-fail",
        targetAgentHierarchyLevel: 1,
        waitForReply: false,
      });
      expect(turn.kind).toBe("accepted");
      if (turn.kind !== "accepted") throw new Error("expected accepted");

      const terminal = await waitMissionTerminal(turn.missionIdentifier);
      expect(terminal["status"]).toBe("blocked");
      const notes = await readModelNotes(turn.missionIdentifier);
      const failure = notes.find((note) => note.includes("主 Agent 应答失败"));
      expect(failure).toBeDefined();
      /** 升格契约：[种类] 前缀会留在「执行过程」组 ⇒ 失败说明禁止带前缀。 */
      expect(failure!.startsWith("[")).toBe(false);
      expect(failure).toContain("请重发");
    } finally {
      await facade.shutdown().catch(() => undefined);
    }
  });
});
