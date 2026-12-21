/**
 * 第 4 轮（2026-12-11，ADR-0026 §3/§5）：**用途策略接入任务执行**。
 *
 * 现状：用途允许列表只能配置，解析结果没有接入 mission 的模型运行时选择
 * （无显式绑定时一律用默认 provider）。
 *
 * 目标：无显式绑定时，按 targetAgent 的层级映射用途（L3→implementation），
 * 用用途策略选中的模型配置启动 runtime；未配置用途 ⇒ 保持默认 provider。
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  AstarrayApplicationFacade,
  ProviderRuntimeRegistry,
} from "../../../packages/core/src/public-sdk.js";
import { PurposeModelPolicyStore } from "../../../packages/core/src/orchestration/purpose-model-policy.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

describe("用途策略接入任务执行（第 4 轮）", () => {
  it("L3 Agent 按 implementation 用途选中 model-b 的配置；未配置用途的 L1 保持默认", async () => {
    const stateDirectory = await mkdtemp(path.join(os.tmpdir(), "astarray-purpose-runtime-"));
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
        modelIdentifier: "model-a",
        allowedModelIdentifiers: ["model-a", "model-b"],
        requiredCapabilities: ["tool-calling"],
        baseUrl: "http://127.0.0.1:9201/v1",
        protectedCredentialReferenceId: "cred-a",
      },
      modelConfigurations: [
        {
          configurationId: "account-b",
          providerId: "fake-provider",
          modelIdentifier: "model-b",
          baseUrl: "http://127.0.0.1:9202/v1",
          protectedCredentialReferenceId: "cred-b",
          requestTimeoutMilliseconds: 1_000,
          allowedModelIdentifiers: ["model-a", "model-b"],
        },
      ],
      useFeedbackProcess: false,
      maximumLoopIterations: 2,
      isConversationMode: true,
    });
    try {
      await application.registerAgentProfile({
        agentInstanceIdentifier: "agent-l1",
        displayName: "主 Agent",
        hierarchyLevel: 1,
      });
      await application.registerAgentProfile({
        agentInstanceIdentifier: "agent-l2",
        displayName: "次级 Agent",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "agent-l1",
      });
      await application.registerAgentProfile({
        agentInstanceIdentifier: "agent-l3",
        displayName: "执行 Agent",
        hierarchyLevel: 3,
        parentAgentInstanceIdentifier: "agent-l2",
      });
      /** 目标 Agent 校验读的是创建登记表（AgentCreationRegistry），不只是档案。 */
      const creationRegistry = new AgentCreationRegistry({ stateDirectory });
      await creationRegistry.registerCreatedAgent({
        agentInstanceId: "agent-l3",
        createdByAgentInstanceId: null,
      });
      await creationRegistry.registerCreatedAgent({
        agentInstanceId: "agent-l1",
        createdByAgentInstanceId: null,
      });
      const store = new PurposeModelPolicyStore({ baseDirectory: stateDirectory });
      await store.set({
        purposeId: "implementation",
        strategy: "fixed",
        allowedModelProfileIds: ["model-b"],
        expectedRevision: 0,
      });

      application.createSession({ sessionId: "session-purpose-runtime", mode: "assist" });
      await application.submitTask({
        sessionId: "session-purpose-runtime",
        taskIdentifier: "task-l3",
        prompt: "按实现用途执行",
        targetAgentInstanceIdentifier: "agent-l3",
      });
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && !resolvedBaseUrls.includes("http://127.0.0.1:9202/v1")) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9202/v1");

      const before = resolvedBaseUrls.filter((url) => url === "http://127.0.0.1:9202/v1").length;
      await application.submitTask({
        sessionId: "session-purpose-runtime",
        taskIdentifier: "task-l1",
        prompt: "主 Agent 未配置用途",
        targetAgentInstanceIdentifier: "agent-l1",
      });
      await new Promise((resolve) => setTimeout(resolve, 500));
      const after = resolvedBaseUrls.filter((url) => url === "http://127.0.0.1:9202/v1").length;
      /** L1 的 strategic-main 未配置 ⇒ 不应再选 model-b。 */
      expect(after).toBe(before);
    } finally {
      await application.shutdown();
    }
  }, 30_000);
});
