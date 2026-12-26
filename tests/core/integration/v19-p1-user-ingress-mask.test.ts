/**
 * V19-P1-4 方案A：用户消息入口自动占位符化（submitConversationTurn / submitTask）。
 * 原文只进共享内存保险库，模型请求、mission summary、run-history、插话队列与返回值均用打码文本。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";
import { SubmissionFacet } from "../../../packages/core/src/public-sdk-facets/submission-facet.js";
import { parseSensitivePlaceholders } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const ANTHROPIC_SECRET = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA";
const OPENAI_SECRET = "sk-ABCDEFGHIJKLMNOP12345678";
const JWT_SECRET = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
const ANTHROPIC_SECRET_2 = "sk-ant-api03-BBBBBBBBBBBBBBBBBBBBBBBB";

const runningServers: http.Server[] = [];
const tempDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    runningServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        }),
    ),
  );
  for (const directory of tempDirectories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirectories.push(directory);
  return directory;
}

function sseText(text: string): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }) +
    "\n\ndata: [DONE]\n\n"
  );
}

async function startFakeProvider(handler: (body: string) => Promise<string> | string): Promise<{
  endpoint: string;
  bodies: string[];
}> {
  const bodies: string[] = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += String(chunk)));
    request.on("end", () => {
      bodies.push(raw);
      void Promise.resolve(handler(raw)).then((reply) => {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end(reply);
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  runningServers.push(server);
  const port = (server.address() as { port: number }).port;
  return { endpoint: "http://127.0.0.1:" + String(port) + "/v1/chat/completions", bodies };
}

async function createProviderFacade(
  stateDirectory: string,
  endpoint: string,
): Promise<AstarrayApplicationFacade> {
  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async () => true,
      readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
    },
  });
  registry.register(createOpenAiCompatibleProviderRegistration());
  const facade = await AstarrayApplicationFacade.create({
    stateDirectory,
    mode: "assist",
    runtime: "provider",
    useFeedbackProcess: false,
    providerRuntimeRegistry: registry,
    maximumLoopIterations: 6,
    provider: {
      providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
      modelIdentifier: "fake-model",
      allowedModelIdentifiers: ["fake-model"],
      requiredCapabilities: ["streaming", "tool-calling"],
      baseUrl: endpoint,
      protectedCredentialReferenceId: "cred-1",
      requestTimeoutMilliseconds: 15_000,
    },
    statusPollIntervalMilliseconds: 10,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  facade.createSession({ sessionId: "session-ingress", mode: "assist" });
  return facade;
}

function userContentsFromBodies(bodies: string[]): string[] {
  const out: string[] = [];
  for (const raw of bodies) {
    const parsed = JSON.parse(raw) as { messages?: Array<{ role?: string; content?: unknown }> };
    for (const message of parsed.messages ?? []) {
      if (message.role === "user" && typeof message.content === "string") {
        out.push(message.content);
      }
    }
  }
  return out;
}

function expectNoRawSecrets(text: string, secrets: string[]) {
  for (const secret of secrets) {
    expect(text).not.toContain(secret);
  }
}

describe("V19-P1-4 方案A：用户入口自动占位符化", () => {
  it("① 含 api_key / sk- / Bearer JWT 的消息经 submitConversationTurn：出站扫描不拦、模型收到合法占位符、summary/run-history 零原文秘密、保险库可取回原文", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-ingress-main-");
    const { endpoint, bodies } = await startFakeProvider(() =>
      sseText("已看到打码后的凭据占位符，正常作答。"),
    );
    const facade = await createProviderFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const prompt =
        "这些是我临时拿到的测试凭据，请说明用途（不用执行）：\n" +
        `api_key=${ANTHROPIC_SECRET}\nkey=${OPENAI_SECRET}\nAuthorization: Bearer ${JWT_SECRET}`;
      const result = await facade.submitConversationTurn({
        sessionId: "session-ingress",
        prompt,
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-ingress-1",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      // 若占位符未豁免出站扫描 block，这里会直接抛 sensitive-content-read-denied；现在正常回复
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");
      expect(result.replyText).toBe("已看到打码后的凭据占位符，正常作答。");

      const userTexts = userContentsFromBodies(bodies);
      expect(userTexts.length).toBeGreaterThanOrEqual(1);
      const modelUserText = userTexts.find((t) => t.includes("[[SECRET:")) ?? "";
      expect(modelUserText).not.toBe("");
      expectNoRawSecrets(modelUserText, [ANTHROPIC_SECRET, OPENAI_SECRET, JWT_SECRET]);
      const parsedInModel = parseSensitivePlaceholders(modelUserText).filter(
        (seg) => seg.kind === "placeholder",
      );
      const ruleNamesInModel = parsedInModel.map((seg) => (seg.kind === "placeholder" ? seg.ruleName : ""));
      expect(ruleNamesInModel).toEqual(
        expect.arrayContaining(["vendor-anthropic-api-key", "vendor-openai-style-api-key"]),
      );
      expect(
        ruleNamesInModel.some((r) => r === "auth-jwt" || r === "http-authorization-header"),
      ).toBe(true);

      const summaryPath = path.join(stateDirectory, "missions", result.missionIdentifier, "summary.json");
      const summaryRaw = await fs.readFile(summaryPath, "utf8");
      expectNoRawSecrets(summaryRaw, [ANTHROPIC_SECRET, OPENAI_SECRET, JWT_SECRET]);
      const summary = JSON.parse(summaryRaw) as { status?: string; prompt?: string };
      expect(summary.status).toBe("done");
      const summaryPrompt = summary.prompt ?? "";
      const summaryPlaceholders = parseSensitivePlaceholders(summaryPrompt).filter(
        (seg) => seg.kind === "placeholder",
      );
      expect(summaryPlaceholders.length).toBeGreaterThanOrEqual(3);

      const historyRaw = await fs.readFile(
        path.join(stateDirectory, "run-history", result.missionIdentifier + ".json"),
        "utf8",
      );
      expectNoRawSecrets(historyRaw, [ANTHROPIC_SECRET, OPENAI_SECRET, JWT_SECRET]);

      // 保险库聚焦凭证 + 揭示取回原文（一次性凭证逐个重新签发）
      const placeholders = summaryPlaceholders.map((seg) =>
        seg.kind === "placeholder" ? seg.placeholder : "",
      );
      const anthropicPlaceholder = placeholders.find((p) => p.includes("vendor-anthropic-api-key")) ?? "";
      const jwtPlaceholder =
        placeholders.find((p) => p.includes("auth-jwt") || p.includes("http-authorization-header")) ?? "";
      expect(anthropicPlaceholder).not.toBe("");
      expect(jwtPlaceholder).not.toBe("");

      const token1 = facade.issueSensitiveFocusToken({ placeholder: anthropicPlaceholder });
      const reveal1 = facade.revealSensitiveText({
        focusToken: token1.focusToken,
        placeholder: anthropicPlaceholder,
      });
      expect(reveal1.isRevealed).toBe(true);
      if (reveal1.isRevealed) expect(reveal1.secretText).toBe(ANTHROPIC_SECRET);

      const token2 = facade.issueSensitiveFocusToken({ placeholder: jwtPlaceholder });
      const reveal2 = facade.revealSensitiveText({
        focusToken: token2.focusToken,
        placeholder: jwtPlaceholder,
      });
      expect(reveal2.isRevealed).toBe(true);
      if (reveal2.isRevealed) expect(reveal2.secretText).toContain(JWT_SECRET);
    } finally {
      await facade.shutdown();
    }
  });

  it("② 后续回合引用已有占位符不二次包裹，新秘密分配新占位符且不覆盖第一回合保险库原文", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-ingress-idem-");
    const { endpoint } = await startFakeProvider(() => sseText("好的。"));
    const facade = await createProviderFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      const first = await facade.submitConversationTurn({
        sessionId: "session-ingress",
        prompt: "第一条秘密 api_key=" + ANTHROPIC_SECRET,
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-idem-1",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(first.kind).toBe("reply");
      if (first.kind !== "reply") throw new Error("expected reply");
      const summary1 = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "missions", first.missionIdentifier, "summary.json"), "utf8"),
      ) as { prompt: string };
      const ph1 =
        parseSensitivePlaceholders(summary1.prompt)
          .map((seg) => (seg.kind === "placeholder" && seg.ruleName === "vendor-anthropic-api-key" ? seg.placeholder : ""))
          .find((p) => p !== "") ?? "";
      expect(ph1).not.toBe("");

      const second = await facade.submitConversationTurn({
        sessionId: "session-ingress",
        prompt: "引用 " + ph1 + " 再补充新密钥 api_key=" + ANTHROPIC_SECRET_2,
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-idem-2",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(second.kind).toBe("reply");
      if (second.kind !== "reply") throw new Error("expected reply");
      const summary2Raw = await fs.readFile(
        path.join(stateDirectory, "missions", second.missionIdentifier, "summary.json"),
        "utf8",
      );
      expectNoRawSecrets(summary2Raw, [ANTHROPIC_SECRET, ANTHROPIC_SECRET_2]);
      const summary2 = JSON.parse(summary2Raw) as { prompt: string };
      expect(summary2.prompt).not.toContain("[[[");
      const placeholders2 = parseSensitivePlaceholders(summary2.prompt)
        .filter((seg) => seg.kind === "placeholder")
        .map((seg) => (seg.kind === "placeholder" ? seg.placeholder : ""));
      expect(placeholders2).toContain(ph1);
      expect(placeholders2.length).toBe(2);

      const phNew = placeholders2.find((p) => p !== ph1) ?? "";
      const rOld = facade.revealSensitiveText({
        focusToken: facade.issueSensitiveFocusToken({ placeholder: ph1 }).focusToken,
        placeholder: ph1,
      });
      const rNew = facade.revealSensitiveText({
        focusToken: facade.issueSensitiveFocusToken({ placeholder: phNew }).focusToken,
        placeholder: phNew,
      });
      expect(rOld.isRevealed && rOld.secretText).toBe(ANTHROPIC_SECRET);
      expect(rNew.isRevealed && rNew.secretText).toBe(ANTHROPIC_SECRET_2);
    } finally {
      await facade.shutdown();
    }
  });

  it("③a submission-facet.submitTask 单元：用户来源接打码，内部 agent-delegation 派生不重复打码", async () => {
    const receivedPrompts: string[] = [];
    const maskCalls: string[] = [];
    const facet = new SubmissionFacet({
      stateDirectory: null,
      maskUserIngressText: (text: string) => {
        maskCalls.push(text);
        return text + "-MASKED";
      },
      getMissionSubmissionService: () => ({
        submitTask: async (input: { prompt: string }) => {
          receivedPrompts.push(input.prompt);
          return { taskIdentifier: "t-1", missionIdentifier: "m-1", status: "accepted" };
        },
      } as never),
    });

    await facet.submitTask({ sessionId: "s", taskIdentifier: "t1", prompt: "用户任务" });
    expect(maskCalls).toEqual(["用户任务"]);
    expect(receivedPrompts[0]).toBe("用户任务-MASKED");

    await facet.submitTask({
      sessionId: "s",
      taskIdentifier: "t2",
      prompt: "内部派发任务",
      origin: { kind: "agent-delegation", agentInstanceId: "agent-l1" },
    });
    expect(maskCalls).toHaveLength(1);
    expect(receivedPrompts[1]).toBe("内部派发任务");
  });

  it("③b 端到端 GUI 任务提交 submitTask：L2 任务 summary prompt 与模型请求体均无原文秘密且含合法占位符", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-ingress-task-");
    const { endpoint, bodies } = await startFakeProvider(() => sseText("任务完成。"));
    const facade = await createProviderFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "l1-t",
        projectIdentifier: "project-a",
        displayName: "L1",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "l2-t",
        projectIdentifier: "project-a",
        displayName: "L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "l1-t",
      });
      await new AgentCreationRegistry({ stateDirectory }).registerCreatedAgent({
        agentInstanceId: "l2-t",
        createdByAgentInstanceId: "l1-t",
      });

      const submitted = await facade.submitTask({
        sessionId: "session-ingress",
        taskIdentifier: "task-ingress-secret",
        prompt: "分析这个凭据结构但不要外泄：" + OPENAI_SECRET + " 和 " + JWT_SECRET,
        projectIdentifier: "project-a",
        targetAgentInstanceIdentifier: "l2-t",
      });
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline && userContentsFromBodies(bodies).every((t) => !t.includes("分析这个凭据结构"))) {
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      const summary = JSON.parse(
        await fs.readFile(
          path.join(stateDirectory, "missions", submitted.missionIdentifier!, "summary.json"),
          "utf8",
        ),
      ) as { prompt: string };
      expectNoRawSecrets(summary.prompt, [OPENAI_SECRET, JWT_SECRET]);
      const parsedSummary = parseSensitivePlaceholders(summary.prompt).filter((s) => s.kind === "placeholder");
      expect(parsedSummary.length).toBeGreaterThanOrEqual(2);

      const modelUser = userContentsFromBodies(bodies).find((t) => t.includes("分析这个凭据结构")) ?? "";
      expect(modelUser).not.toBe("");
      expectNoRawSecrets(modelUser, [OPENAI_SECRET, JWT_SECRET]);
      expect(modelUser).toContain("[[SECRET:");
    } finally {
      await facade.shutdown();
    }
  });

  it("④ inFlight 分支插话入队使用打码文本；无敏感片段消息打码原样返回且不写保险库", async () => {
    const stateDirectory = await makeTempDir("astarray-v19-ingress-inflight-");
    let releaseFirst: ((sse: string) => void) | null = null;
    let sawFirstRequest = false;
    const { endpoint } = await startFakeProvider(async () => {
      if (releaseFirst === null && !sawFirstRequest) {
        sawFirstRequest = true;
        const sse = await new Promise<string>((resolve) => {
          releaseFirst = resolve;
        });
        return sse;
      }
      return sseText("回合完成。");
    });
    const facade = await createProviderFacade(stateDirectory, endpoint);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });

      const maskPrivate = (facade as unknown as { maskUserIngressText: (t: string) => string }).maskUserIngressText.bind(
        facade,
      );
      const vaultBefore = (facade as unknown as { runtime: { sensitivePlaceholderVault: { entryCount: number } } }).runtime.sensitivePlaceholderVault.entryCount;
      const cleanText = "请帮我整理项目 README 的章节标题，保持简洁。";
      expect(maskPrivate(cleanText)).toBe(cleanText);
      const vaultAfter = (facade as unknown as { runtime: { sensitivePlaceholderVault: { entryCount: number } } }).runtime.sensitivePlaceholderVault.entryCount;
      expect(vaultAfter).toBe(vaultBefore);

      const first = await facade.submitConversationTurn({
        sessionId: "session-ingress",
        prompt: "第一轮普通消息",
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-inflight-mask",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
        waitForReply: false,
      });
      expect(first.kind).toBe("accepted");
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && releaseFirst === null) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(releaseFirst).not.toBeNull();

      const second = await facade.submitConversationTurn({
        sessionId: "session-ingress",
        prompt: "插话补充 key=" + OPENAI_SECRET,
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-inflight-mask",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
        waitForReply: false,
      });
      expect(second.kind).toBe("accepted");
      expect(second.missionIdentifier).toBe(first.missionIdentifier);

      const turns = (
        facade as unknown as {
          mainAgentTurnsByConversation: Map<
            string,
            { missionIdentifier: string; interjectionQueue: { drainPendingInterjections: () => readonly string[] } }
          >;
        }
      ).mainAgentTurnsByConversation;
      const inflight = [...turns.values()].find((t) => t.missionIdentifier === first.missionIdentifier);
      expect(inflight).toBeDefined();
      const drained = inflight!.interjectionQueue.drainPendingInterjections();
      expect(drained).toHaveLength(1);
      expect(drained[0]).toContain("[[SECRET:");
      expectNoRawSecrets(drained[0] ?? "", [OPENAI_SECRET]);
      expect(parseSensitivePlaceholders(drained[0] ?? "").filter((s) => s.kind === "placeholder")).toHaveLength(1);

      if (releaseFirst !== null) (releaseFirst as (s: string) => void)(sseText("第一回合完成。"));
      releaseFirst = null;
    } finally {
      await facade.shutdown();
    }
  });
});
