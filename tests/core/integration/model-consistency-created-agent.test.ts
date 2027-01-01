/**
 * MODEL-CONSISTENCY-01：创建时选择的模型在真实运行准备链里生效。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  AstarrayApplicationFacade,
  ProviderRuntimeRegistry,
} from "../../../packages/core/src/public-sdk.js";

const directories: string[] = [];

async function makeDirectory(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

function makeFacade(stateDirectory: string, selectedModelAvailable: boolean) {
  const resolvedModels: string[] = [];
  const resolvedBaseUrls: string[] = [];
  const registry = new ProviderRuntimeRegistry({
    protectedCredentialStore: {
      doesReferenceExist: async (referenceId: string) =>
        referenceId === "cred-a" || (selectedModelAvailable && referenceId === "cred-b"),
      readCredential: async (referenceId: string) =>
        referenceId === "cred-a"
          ? { baseUrl: "http://127.0.0.1:9101/v1", apiKey: "fake-a" }
          : { baseUrl: "http://127.0.0.1:9102/v1", apiKey: "fake-b" },
    },
  });
  registry.register({
    providerId: "fake-provider",
    protocol: "fake",
    protocolVersion: "1",
    supportedCapabilities: ["streaming", "tool-calling"],
    createRuntime: (config) => {
      resolvedModels.push(config.modelIdentifier);
      resolvedBaseUrls.push(config.baseUrl);
      return {
        async *run() {
          yield { kind: "textDelta", deltaText: "选定模型已应答" };
          yield { kind: "runFinished", agentId: "agent", reason: "success", detail: "完成" };
        },
      } as never;
    },
  });
  const facadePromise = AstarrayApplicationFacade.create({
    stateDirectory,
    mode: "assist",
    runtime: "provider",
    providerRuntimeRegistry: registry,
    provider: {
      providerId: "fake-provider",
      configurationId: "account-a",
      modelIdentifier: "model-default-a",
      allowedModelIdentifiers: ["model-default-a"],
      requiredCapabilities: ["tool-calling"],
      baseUrl: "http://127.0.0.1:9101/v1",
      protectedCredentialReferenceId: "cred-a",
    },
    modelConfigurations: [
      {
        configurationId: "account-b",
        providerId: "fake-provider",
        modelIdentifier: "model-selected-b",
        baseUrl: "http://127.0.0.1:9102/v1",
        protectedCredentialReferenceId: "cred-b",
        requestTimeoutMilliseconds: 1_000,
        allowedModelIdentifiers: ["model-selected-b"],
      },
    ],
    resolveLevelAllowedModels: async (hierarchyLevel) =>
      hierarchyLevel === 1 ? ["model-default-a"] : null,
    useFeedbackProcess: false,
    maximumLoopIterations: 2,
    isConversationMode: true,
  });
  return { facadePromise, resolvedModels, resolvedBaseUrls };
}

async function waitFor(check: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 12_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("等待超时：" + label);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

describe("MODEL-CONSISTENCY-01：创建选择 → 实际运行模型", () => {
  it("① 选择预设外的模型 B 并显式启用：创建写 agent 绑定，实际 runtime 用 B，默认 A 调用 0 次", async () => {
    const stateDirectory = await makeDirectory("astarray-model-consistency-run-");
    const { facadePromise, resolvedModels, resolvedBaseUrls } = makeFacade(stateDirectory, true);
    const facade = await facadePromise;
    try {
      const created = await facade.createAgentWithModel({
        projectIdentifier: "project-1",
        displayName: "实际使用 B",
        hierarchyLevel: 1,
        model: {
          providerId: "fake-provider",
          configurationId: "account-b",
          modelIdentifier: "model-selected-b",
        },
        authorizeOutsidePreset: true,
      });
      const bindings = await facade.queryAgentModelBindings();
      expect(bindings.bindings["agent:" + created.agentInstanceIdentifier]).toMatchObject({
        providerId: "fake-provider",
        configurationId: "account-b",
        modelIdentifier: "model-selected-b",
        selectionSource: "agent-creation",
      });

      facade.createSession({ sessionId: "session-consistency", mode: "assist" });
      const turn = await facade.submitConversationTurn({
        sessionId: "session-consistency",
        prompt: "请用创建时选择的模型应答",
        projectIdentifier: "project-1",
        targetAgentInstanceIdentifier: created.agentInstanceIdentifier,
        targetAgentDisplayName: created.displayName,
        targetAgentHierarchyLevel: 1,
      });
      expect(turn.kind).toBe("reply");
      if (turn.kind === "reply") expect(turn.replyText).toContain("选定模型已应答");
      await waitFor(() => resolvedModels.includes("model-selected-b"), "绑定模型 B 获取 runtime");
      expect(resolvedModels).toContain("model-selected-b");
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9102/v1");
      expect(resolvedModels).not.toContain("model-default-a");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9101/v1");
      const afterRun = await facade.queryAgentModelBindings();
      expect(afterRun.bindings["agent:" + created.agentInstanceIdentifier]?.lastAppliedMissionId).toBeTruthy();
    } finally {
      await facade.shutdown();
    }
  }, 30_000);

  it("② 越界未启用/所选模型不可用：创建失败且不留档案、绑定，不调用默认模型", async () => {
    const stateDirectory = await makeDirectory("astarray-model-consistency-reject-");
    const { facadePromise, resolvedModels } = makeFacade(stateDirectory, false);
    const facade = await facadePromise;
    try {
      await expect(
        facade.createAgentWithModel({
          projectIdentifier: "project-1",
          displayName: "越界未启用",
          hierarchyLevel: 1,
          model: {
            providerId: "fake-provider",
            configurationId: "account-b",
            modelIdentifier: "model-selected-b",
          },
          authorizeOutsidePreset: false,
        }),
      ).rejects.toThrow(/预设表内/);
      await expect(
        facade.createAgentWithModel({
          projectIdentifier: "project-1",
          displayName: "模型不可用",
          hierarchyLevel: 1,
          model: {
            providerId: "fake-provider",
            configurationId: "account-b",
            modelIdentifier: "model-selected-b",
          },
          authorizeOutsidePreset: true,
        }),
      ).rejects.toThrow(/当前不可用/);
      expect(Object.keys((await facade.queryAgentModelBindings()).bindings)).toHaveLength(0);
      const profilesPath = path.join(stateDirectory, "agent-profiles.json");
      const profilesExist = await fs
        .access(profilesPath)
        .then(() => true)
        .catch(() => false);
      if (profilesExist) {
        const document = JSON.parse(await fs.readFile(profilesPath, "utf8")) as { profiles?: unknown[] };
        expect(document.profiles ?? []).toHaveLength(0);
      }
      expect(resolvedModels).toEqual([]);
    } finally {
      await facade.shutdown();
    }
  }, 30_000);

  it("③ 没有显式绑定的 Agent：直接对话被拒绝，不回落默认 Provider，也不创建任何 runtime", async () => {
    const stateDirectory = await makeDirectory("astarray-model-consistency-unbound-");
    const { facadePromise, resolvedModels, resolvedBaseUrls } = makeFacade(stateDirectory, true);
    const facade = await facadePromise;
    try {
      await facade.registerAgentProfile({
        agentInstanceIdentifier: "agent-unbound",
        projectIdentifier: "project-unbound",
        displayName: "没有绑定的 Agent",
        hierarchyLevel: 1,
      });
      facade.createSession({ sessionId: "session-unbound", mode: "assist" });
      await expect(
        facade.submitConversationTurn({
          sessionId: "session-unbound",
          prompt: "不应调用默认模型",
          projectIdentifier: "project-unbound",
          targetAgentInstanceIdentifier: "agent-unbound",
          targetAgentDisplayName: "没有绑定的 Agent",
          targetAgentHierarchyLevel: 1,
        }),
      ).rejects.toThrow(/没有显式模型绑定/);
      expect(resolvedModels).toEqual([]);
      expect(resolvedBaseUrls).toEqual([]);
    } finally {
      await facade.shutdown();
    }
  }, 30_000);
});
