/**
 * 第 10 轮（2026-12-11，ADR-0026 §5/§6）：**有序 fallback 接入运行时 + 切换审计**。
 *
 * 现状：用途策略选中第一个候选后 acquire 失败会让任务直接失败，没有 fallback，也不写审计。
 *
 * 目标：ordered-fallback 时按顺序尝试候选；失败切下一个（有界），并写 AGENT_MODEL_SWITCH_V1。
 */
import { promises as fs } from "node:fs";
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
      fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

describe("有序 fallback 与切换审计（第 10 轮）", () => {
  it("model-b 失败后切到 model-c，并写 AGENT_MODEL_SWITCH_V1", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-purpose-fallback-"));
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
        if (config.baseUrl === "http://127.0.0.1:9202/v1") {
          throw new Error("端点不可用（模拟健康检查失败）");
        }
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
        allowedModelIdentifiers: ["model-a", "model-b", "model-c"],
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
          allowedModelIdentifiers: ["model-a", "model-b", "model-c"],
        },
        {
          configurationId: "account-c",
          providerId: "fake-provider",
          modelIdentifier: "model-c",
          baseUrl: "http://127.0.0.1:9203/v1",
          protectedCredentialReferenceId: "cred-c",
          requestTimeoutMilliseconds: 1_000,
          allowedModelIdentifiers: ["model-a", "model-b", "model-c"],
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
      const creationRegistry = new AgentCreationRegistry({ stateDirectory });
      await creationRegistry.registerCreatedAgent({
        agentInstanceId: "agent-l3",
        createdByAgentInstanceId: null,
      });
      const store = new PurposeModelPolicyStore({ baseDirectory: stateDirectory });
      await store.set({
        purposeId: "implementation",
        strategy: "ordered-fallback",
        allowedModelProfileIds: ["model-b", "model-c"],
        expectedRevision: 0,
      });

      application.createSession({ sessionId: "session-purpose-fallback", mode: "assist" });
      await application.submitTask({
        sessionId: "session-purpose-fallback",
        taskIdentifier: "task-fallback",
        prompt: "按顺序回退",
        targetAgentInstanceIdentifier: "agent-l3",
      });
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && !resolvedBaseUrls.includes("http://127.0.0.1:9203/v1")) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9202/v1");
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9203/v1");

      const auditRaw = await fs.readFile(
        path.join(stateDirectory, "model-selection", "model-switch-audit.jsonl"),
        "utf8",
      );
      const lines = auditRaw.split("\n").filter((line) => line.trim() !== "");
      expect(lines.length).toBe(1);
      const entry = JSON.parse(lines[0]!) as {
        event: string;
        fromModelProfileId: string;
        toModelProfileId: string;
        reason: string;
        switchCount: number;
      };
      expect(entry.event).toBe("AGENT_MODEL_SWITCH_V1");
      expect(entry.fromModelProfileId).toBe("model-b");
      expect(entry.toModelProfileId).toBe("model-c");
      expect(entry.reason).toContain("失败");
      expect(entry.switchCount).toBe(1);
    } finally {
      await application.shutdown();
    }
  }, 30_000);
});
