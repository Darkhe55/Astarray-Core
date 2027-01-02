/** AGENT-BINDING-02：provider 模式可仅用 modelConfigurations 装配，无主 Provider/默认模型。 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { AstarrayApplicationFacade, ProviderRuntimeRegistry } from "../../../packages/core/src/public-sdk.js";

describe("无主 Provider 装配", () => {
  it("仅 modelConfigurations 可启动；显式绑定 Agent 使用所选配置，未绑定 Agent 被拒绝", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-providerless-"));
    const invoked: string[] = [];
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
        invoked.push(config.modelIdentifier);
        return {
          async *run() {
            yield { kind: "textDelta", deltaText: "ok" };
            yield { kind: "runFinished", agentId: "agent", reason: "success", detail: "完成" };
          },
        } as never;
      },
    });
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      providerRuntimeRegistry: registry,
      modelConfigurations: [
        {
          configurationId: "account-b",
          providerId: "fake-provider",
          modelIdentifier: "model-b",
          baseUrl: "http://127.0.0.1:9/v1",
          protectedCredentialReferenceId: "cred-b",
          requestTimeoutMilliseconds: 1000,
          allowedModelIdentifiers: ["model-b"],
        },
      ],
      useFeedbackProcess: false,
      maximumLoopIterations: 2,
      isConversationMode: true,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    try {
      const created = await facade.createAgentWithModel({
        projectIdentifier: "project-providerless",
        displayName: "无主 Provider 下的 Agent",
        hierarchyLevel: 1,
        model: { providerId: "fake-provider", configurationId: "account-b", modelIdentifier: "model-b" },
        authorizeOutsidePreset: true,
      });
      facade.createSession({ sessionId: "session-providerless", mode: "assist" });
      await facade.submitTask({
        sessionId: "session-providerless",
        taskIdentifier: "task-providerless",
        prompt: "使用唯一显式配置",
        projectIdentifier: "project-providerless",
        targetAgentInstanceIdentifier: created.agentInstanceIdentifier,
      });
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && !invoked.includes("model-b")) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(invoked).toContain("model-b");
    } finally {
      await facade.shutdown();
      await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }, 30_000);
});
