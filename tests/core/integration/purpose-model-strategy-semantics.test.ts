/**
 * AGENT-BINDING-02（取代 ADR-0026 执行期用途策略断言）：
 * 用途策略和一次性手选只保留管理/存储能力，不再为未绑定 Agent 授予执行权限；
 * Agent 的显式绑定决定真实 runtime，即使用途策略指向别的模型。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade, ProviderRuntimeRegistry } from "../../../packages/core/src/public-sdk.js";
import { PurposeModelPolicyStore } from "../../../packages/core/src/orchestration/purpose-model-policy.js";
import { AgentCreationRegistry } from "../../../packages/core/src/orchestration/agent-parent-binding-store.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

async function setup(stateDirectory: string) {
  const invokedModels: string[] = [];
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
      invokedModels.push(config.modelIdentifier);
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
    provider: {
      providerId: "fake-provider",
      configurationId: "account-a",
      modelIdentifier: "model-a",
      allowedModelIdentifiers: ["model-a", "model-b"],
      requiredCapabilities: ["tool-calling"],
      baseUrl: "http://127.0.0.1:9101/v1",
      protectedCredentialReferenceId: "cred-a",
    },
    modelConfigurations: [
      {
        configurationId: "account-b",
        providerId: "fake-provider",
        modelIdentifier: "model-b",
        baseUrl: "http://127.0.0.1:9102/v1",
        protectedCredentialReferenceId: "cred-b",
        requestTimeoutMilliseconds: 1000,
        allowedModelIdentifiers: ["model-a", "model-b"],
      },
    ],
    useFeedbackProcess: false,
    maximumLoopIterations: 2,
    isConversationMode: true,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  await new PurposeModelPolicyStore({ baseDirectory: stateDirectory }).set({
    purposeId: "implementation",
    strategy: "manual-each-run",
    allowedModelProfileIds: ["model-a", "model-b"],
    expectedRevision: 0,
  });
  return { facade, invokedModels };
}

describe("AGENT-BINDING-02：用途策略/手选不再授予执行权限", () => {
  it("未绑定 Agent 即使有用途策略和一次性手选也被拒绝，默认模型零调用", async () => {
    const state = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-legacy-policy-"));
    directories.push(state);
    const { facade, invokedModels } = await setup(state);
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-l1",
        projectIdentifier: "project-1",
        displayName: "L1",
        hierarchyLevel: 1,
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-l2",
        projectIdentifier: "project-1",
        displayName: "L2",
        hierarchyLevel: 2,
        parentAgentInstanceIdentifier: "agent-l1",
      });
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-unbound",
        projectIdentifier: "project-1",
        displayName: "只有旧策略没有绑定",
        hierarchyLevel: 3,
        parentAgentInstanceIdentifier: "agent-l2",
      });
      await new AgentCreationRegistry({ stateDirectory: state }).registerCreatedAgent({
        agentInstanceId: "agent-unbound",
        createdByAgentInstanceId: "agent-l2",
      });
      /** 旧版本遗留的一次性手选文件（直接构造历史磁盘数据，不再有写入 API）。 */
      await fs.mkdir(path.join(state, "model-selection"), { recursive: true });
      await fs.writeFile(
        path.join(state, "model-selection", "manual-model-selections.json"),
        JSON.stringify({
          schemaVersion: 1,
          revision: 1,
          selections: {
            "agent-unbound": {
              projectIdentifier: "project-1",
              agentInstanceId: "agent-unbound",
              modelProfileId: "model-b",
              recordedAtIso: "2027-01-01T00:00:00.000Z",
            },
          },
        }),
        "utf8",
      );
      facade.createSession({ sessionId: "session-policy", mode: "assist" });
      await expect(facade.submitTask({
        sessionId: "session-policy",
        taskIdentifier: "task-policy",
        prompt: "不得由旧策略授予执行",
        projectIdentifier: "project-1",
        targetAgentInstanceIdentifier: "agent-unbound",
      })).rejects.toThrow(/没有显式模型绑定/);
      expect(invokedModels).toEqual([]);
    } finally {
      await facade.shutdown();
    }
  }, 30_000);

  it("有 Agent 显式绑定 B 时实际使用 B，即使管理侧用途策略仍配置为 manual-each-run", async () => {
    const state = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-explicit-over-policy-"));
    directories.push(state);
    const { facade, invokedModels } = await setup(state);
    try {
      const created = await facade.createAgentWithModel({
        projectIdentifier: "project-1",
        displayName: "显式绑定",
        hierarchyLevel: 1,
        model: { providerId: "fake-provider", configurationId: "account-b", modelIdentifier: "model-b" },
        authorizeOutsidePreset: true,
      });
      facade.createSession({ sessionId: "session-explicit", mode: "assist" });
      await facade.submitTask({
        sessionId: "session-explicit",
        taskIdentifier: "task-explicit",
        prompt: "使用 Agent 显式绑定",
        projectIdentifier: "project-1",
        targetAgentInstanceIdentifier: created.agentInstanceIdentifier,
      });
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && !invokedModels.includes("model-b")) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(invokedModels).toContain("model-b");
      expect(invokedModels).not.toContain("model-a");
    } finally {
      await facade.shutdown();
    }
  }, 30_000);
});
