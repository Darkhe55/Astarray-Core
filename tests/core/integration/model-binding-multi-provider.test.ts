/**
 * ADR-0026 验收（反例先行）：**两个提供商（同协议、不同 endpoint/凭据）同时启用**，
 * 按会话/Agent 绑定各自使用对应配置。
 *
 * 现场（2026-12-11 用户报告）：GUI 不能同时启用多个模型提供商。
 * 根因之一在 core：`modelConfigurations` 的配置键是 (providerId, modelIdentifier)，
 * 同协议同模型的两个账户无法区分 ⇒ 绑定只能落到第一个配置。
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  AstarrayApplicationFacade,
  ProviderRuntimeRegistry,
} from "../../../packages/core/src/public-sdk.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

describe("多提供商同时启用（同协议同模型、不同 endpoint）", () => {
  it("按 configurationId 绑定的两个会话分别使用各自的 endpoint", async () => {
    const stateDirectory = await mkdtemp(path.join(os.tmpdir(), "astarray-multi-provider-"));
    directories.push(stateDirectory);
    const resolvedBaseUrls: string[] = [];
    const registry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: "http://127.0.0.1:9/v1", apiKey: "fake" }),
      },
    });
    registry.register({
      providerId: "fake-provider",
      protocol: "fake",
      protocolVersion: "1",
      supportedCapabilities: ["streaming", "tool-calling"],
      createRuntime: (config) => {
        resolvedBaseUrls.push(config.baseUrl);
        return {
          async *run() {
            yield { type: "text", text: "ok" };
            yield { type: "finish", reason: "success", detail: "完成" };
          },
        } as never;
      },
    });
    const application = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      providerRuntimeRegistry: registry,
      provider: {
        providerId: "fake-provider",
        configurationId: "account-a",
        modelIdentifier: "model-x",
        allowedModelIdentifiers: ["model-x"],
        requiredCapabilities: ["tool-calling"],
        baseUrl: "http://127.0.0.1:9101/v1",
        protectedCredentialReferenceId: "cred-a",
      },
      modelConfigurations: [
        {
          configurationId: "account-b",
          providerId: "fake-provider",
          modelIdentifier: "model-x",
          baseUrl: "http://127.0.0.1:9102/v1",
          protectedCredentialReferenceId: "cred-b",
          requestTimeoutMilliseconds: 1_000,
          allowedModelIdentifiers: ["model-x"],
        },
      ],
      useFeedbackProcess: false,
      maximumLoopIterations: 2,
      isConversationMode: true,
    });
    try {
      application.createSession({ sessionId: "session-a", mode: "assist" });
      application.createSession({ sessionId: "session-b", mode: "assist" });
      const agentA = await application.createAgentWithModel({
        projectIdentifier: "project-multi",
        displayName: "账户 A 的 Agent",
        hierarchyLevel: 1,
        model: { providerId: "fake-provider", configurationId: "account-a", modelIdentifier: "model-x" },
        authorizeOutsidePreset: true,
      });
      const agentB = await application.createAgentWithModel({
        projectIdentifier: "project-multi",
        displayName: "账户 B 的 Agent",
        hierarchyLevel: 1,
        model: { providerId: "fake-provider", configurationId: "account-b", modelIdentifier: "model-x" },
        authorizeOutsidePreset: true,
      });
      await application.submitTask({
        sessionId: "session-a",
        taskIdentifier: "task-a",
        prompt: "使用账户 A",
        projectIdentifier: "project-multi",
        targetAgentInstanceIdentifier: agentA.agentInstanceIdentifier,
      });
      await application.submitTask({
        sessionId: "session-b",
        taskIdentifier: "task-b",
        prompt: "使用账户 B",
        projectIdentifier: "project-multi",
        targetAgentInstanceIdentifier: agentB.agentInstanceIdentifier,
      });
      const deadline = Date.now() + 10_000;
      while (
        Date.now() < deadline &&
        !(resolvedBaseUrls.includes("http://127.0.0.1:9101/v1") &&
          resolvedBaseUrls.includes("http://127.0.0.1:9102/v1"))
      ) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9101/v1");
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9102/v1");
    } finally {
      await application.shutdown();
    }
  }, 20_000);
});
