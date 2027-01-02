/**
 * AGENT-BINDING-02（取代 V18-P2 的默认回退断言）：
 * 创建 Agent 绑定不可用配置立即拒绝；创建后凭据失效则运行 fail-closed；无绑定 Agent 不调用默认 Provider。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade, ProviderRuntimeRegistry } from "../../../packages/core/src/public-sdk.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })));
});

async function setup(stateDirectory: string) {
  const invokedModels: string[] = [];
  let boundCredentialAvailable = true;
  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async (ref: string) =>
        ref === "cred-default" || (boundCredentialAvailable && ref === "cred-bound"),
      readCredential: async (ref: string) => ({
        baseUrl: "http://127.0.0.1:9/v1",
        apiKey: ref === "cred-bound" ? "fake-bound" : "fake-default",
      }),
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
      configurationId: "account-default",
      modelIdentifier: "model-default",
      allowedModelIdentifiers: ["model-default"],
      requiredCapabilities: ["tool-calling"],
      baseUrl: "http://127.0.0.1:9101/v1",
      protectedCredentialReferenceId: "cred-default",
    },
    modelConfigurations: [
      {
        configurationId: "account-bound",
        providerId: "fake-provider",
        modelIdentifier: "model-bound",
        baseUrl: "http://127.0.0.1:9/v1",
        protectedCredentialReferenceId: "cred-bound",
        requestTimeoutMilliseconds: 1000,
        allowedModelIdentifiers: ["model-bound"],
      },
    ],
    useFeedbackProcess: false,
    maximumLoopIterations: 2,
    isConversationMode: true,
  } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
  return {
    facade,
    invokedModels,
    disableBoundCredential: () => {
      boundCredentialAvailable = false;
    },
  };
}

describe("AGENT-BINDING-02：显式绑定不可用与无绑定 fail-closed", () => {
  it("① 创建时绑定凭据不可用 ⇒ 拒绝创建、不落绑定，默认模型零调用", async () => {
    const state = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-binding-unavailable-"));
    directories.push(state);
    const { facade, invokedModels, disableBoundCredential } = await setup(state);
    try {
      disableBoundCredential();
      await expect(facade.createAgentWithModel({
        projectIdentifier: "project-1",
        displayName: "不可用绑定",
        hierarchyLevel: 1,
        model: { providerId: "fake-provider", configurationId: "account-bound", modelIdentifier: "model-bound" },
        authorizeOutsidePreset: true,
      })).rejects.toThrow(/当前不可用|凭据/);
      expect(Object.keys((await facade.queryAgentModelBindings()).bindings)).toHaveLength(0);
      expect(invokedModels).toEqual([]);
    } finally {
      await facade.shutdown();
    }
  }, 30_000);

  it("② 创建时可用、运行前凭据失效 ⇒ 绑定 Agent fail-closed，不换默认模型", async () => {
    const state = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-binding-late-fail-"));
    directories.push(state);
    const { facade, invokedModels, disableBoundCredential } = await setup(state);
    try {
      const created = await facade.createAgentWithModel({
        projectIdentifier: "project-1",
        displayName: "稍后失效",
        hierarchyLevel: 1,
        model: { providerId: "fake-provider", configurationId: "account-bound", modelIdentifier: "model-bound" },
        authorizeOutsidePreset: true,
      });
      facade.createSession({ sessionId: "session-late", mode: "assist" });
      disableBoundCredential();
      await expect(facade.submitTask({
        sessionId: "session-late",
        taskIdentifier: "task-late",
        prompt: "凭据失效后不应回退",
        projectIdentifier: "project-1",
        targetAgentInstanceIdentifier: created.agentInstanceIdentifier,
      })).rejects.toThrow(/model-selection-blocked|凭据|不可用/);
      expect(invokedModels).not.toContain("model-default");
    } finally {
      await facade.shutdown();
    }
  }, 30_000);

  it("③ 无显式绑定 Agent：请求拒绝，默认模型零调用、无成功 binding 记录", async () => {
    const state = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-binding-none-"));
    directories.push(state);
    const { facade, invokedModels } = await setup(state);
    try {
      const created = await facade.createAgentWithModel({
        projectIdentifier: "project-1",
        displayName: "无绑定",
        hierarchyLevel: 1,
        model: { providerId: "fake-provider", configurationId: "account-bound", modelIdentifier: "model-bound" },
        authorizeOutsidePreset: true,
      });
      const revision = (await facade.queryAgentModelBindings()).revision;
      await facade.clearAgentModelBinding({
        scope: "agent",
        scopeIdentifier: created.agentInstanceIdentifier,
        expectedRevision: revision,
      });
      facade.createSession({ sessionId: "session-unbound", mode: "assist" });
      await expect(facade.submitTask({
        sessionId: "session-unbound",
        taskIdentifier: "task-unbound",
        prompt: "不得默认回退",
        projectIdentifier: "project-1",
        targetAgentInstanceIdentifier: created.agentInstanceIdentifier,
      })).rejects.toThrow(/没有显式模型绑定/);
      expect(invokedModels).toEqual([]);
      expect(Object.keys((await facade.queryAgentModelBindings()).bindings)).toHaveLength(0);
    } finally {
      await facade.shutdown();
    }
  }, 30_000);
});
