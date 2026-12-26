/**
 * V19-P1-4 续：公开 maskUserIngressTextForDisplay 端口——供 GUI 持久化前打码，
 * 与 submitConversationTurn 共用同一内存保险库且幂等不二次包裹。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 60_000 });

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import type { PublicApplicationService } from "../../../packages/core/src/public-sdk-types.js";
import { parseSensitivePlaceholders } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

const SECRET = "sk-ant-api03-CCCCCCCCCCCCCCCCCCCCCCCC";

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

function sseText(text: string): string {
  return (
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: "stop" }] }) +
    "\n\ndata: [DONE]\n\n"
  );
}

describe("V19-P1-4 续：公开 maskUserIngressTextForDisplay", () => {
  it("公开方法返回合法占位符文本，与后续 submitConversationTurn 共用保险库、占位符不变且不二次包裹", async () => {
    const bodies: string[] = [];
    const server = http.createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => (raw += String(chunk)));
      request.on("end", () => {
        bodies.push(raw);
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end(sseText("收到打码文本，正常完成。"));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    runningServers.push(server);
    const endpoint = "http://127.0.0.1:" + String((server.address() as { port: number }).port) + "/v1/chat/completions";

    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v19-display-mask-"));
    tempDirectories.push(stateDirectory);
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
      maximumLoopIterations: 5,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming", "tool-calling"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-1",
        requestTimeoutMilliseconds: 10_000,
      },
      statusPollIntervalMilliseconds: 10,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);

    try {
      facade.createSession({ sessionId: "session-display", mode: "assist" });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-main",
        projectIdentifier: "project-a",
        displayName: "主 Agent",
        hierarchyLevel: 1,
        parentAgentInstanceIdentifier: null,
      });

      // 通过 PublicApplicationService 类型视图调用（验证接口声明生效）
      const service: PublicApplicationService = facade;
      const rawUserText = "我的临时 key 是 " + SECRET + "，请别外传。";
      const maskedForDisplay = service.maskUserIngressTextForDisplay(rawUserText);
      expect(maskedForDisplay).not.toBe(rawUserText);
      expect(maskedForDisplay).not.toContain(SECRET);
      const phBefore =
        parseSensitivePlaceholders(maskedForDisplay).find(
          (seg) => seg.kind === "placeholder" && seg.ruleName === "vendor-anthropic-api-key",
        ) ?? null;
      expect(phBefore).not.toBeNull();
      if (phBefore === null || phBefore.kind !== "placeholder") throw new Error("expected placeholder");
      const placeholder = phBefore.placeholder;

      // 无敏感片段直接原样返回
      expect(service.maskUserIngressTextForDisplay("普通消息无凭据")).toBe("普通消息无凭据");

      // GUI 把公开方法打码后的文本交给 submitConversationTurn（二次经过入口打码）
      const result = await facade.submitConversationTurn({
        sessionId: "session-display",
        prompt: maskedForDisplay,
        projectIdentifier: "project-a",
        conversationIdentifier: "conv-display-mask",
        targetAgentHierarchyLevel: 1,
        targetAgentInstanceIdentifier: "agent-main",
      });
      expect(result.kind).toBe("reply");
      if (result.kind !== "reply") throw new Error("expected reply");

      const summary = JSON.parse(
        await fs.readFile(path.join(stateDirectory, "missions", result.missionIdentifier, "summary.json"), "utf8"),
      ) as { prompt: string; status?: string };
      expect(summary.status).toBe("done");
      // 占位符逐字不变、不二次包裹、无秘密
      expect(summary.prompt).toContain(placeholder);
      expect(summary.prompt).not.toContain("[[[");
      expect(summary.prompt).not.toContain(SECRET);
      expect(parseSensitivePlaceholders(summary.prompt).filter((s) => s.kind === "placeholder")).toHaveLength(1);

      const modelUserBodies = bodies
        .map((raw) => JSON.parse(raw) as { messages?: Array<{ role?: string; content?: unknown }> })
        .flatMap((parsed) => parsed.messages ?? [])
        .filter((m) => m.role === "user" && typeof m.content === "string")
        .map((m) => m.content as string);
      expect(modelUserBodies.some((t) => t.includes(placeholder))).toBe(true);
      expect(modelUserBodies.every((t) => !t.includes(SECRET))).toBe(true);

      // 聚焦揭示证明公开方法与后续 submitConversationTurn 用的是同一保险库
      const token = facade.issueSensitiveFocusToken({ placeholder });
      const revealed = facade.revealSensitiveText({ focusToken: token.focusToken, placeholder });
      expect(revealed.isRevealed).toBe(true);
      if (revealed.isRevealed) expect(revealed.secretText).toBe(SECRET);
    } finally {
      await facade.shutdown();
    }
  });
});
