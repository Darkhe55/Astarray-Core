/**
 * V18 P2 子项 2：未配置模型绑定的静默回退显式化（方案 A：无凭据/配置不可用即 fail-closed）。
 * 验证：
 * - 绑定模型凭据引用不存在 / 不在已配置模型列表时，mission 启动失败且不调用默认模型、不写默认模型 usage；
 * - 绑定记录保留 lastFailureReason，mission 不留假 running；
 * - 已配置绑定模型正常走绑定模型；真正无绑定仍走默认模型（有意的继承语义不变）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AstarrayApplicationFacade,
  ProviderRuntimeRegistry,
} from "../../../packages/core/src/public-sdk.js";
import { UsageLedgerStore } from "../../../packages/core/src/orchestration/usage-ledger-store.js";

vi.setConfig({ testTimeout: 30_000 });

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

async function makeTempDir(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

async function listMissionStatuses(stateDirectory: string): Promise<Array<Record<string, unknown>>> {
  const missionsRoot = path.join(stateDirectory, "missions");
  const dirs = await fs.readdir(missionsRoot).catch(() => [] as string[]);
  const out: Array<Record<string, unknown>> = [];
  for (const dir of dirs) {
    try {
      out.push(
        JSON.parse(await fs.readFile(path.join(missionsRoot, dir, "summary.json"), "utf8")) as Record<
          string,
          unknown
        >,
      );
    } catch {
      // 跳过非 mission 目录
    }
  }
  return out;
}

describe("V18 P2 子项 2：绑定未配置模型拒绝静默回退", () => {
  it("① 绑定模型凭据引用不存在 ⇒ submitTask fail-closed 报「该模型未配置凭据」，默认模型 0 次调用、0 条 usage 归因到默认模型，mission 落 blocked 非假 running", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-bind-missing-cred-");
    const calledModels: string[] = [];
    const registry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async (referenceId: string) => referenceId === "cred-default-ok",
        readCredential: async (referenceId: string) =>
          referenceId === "cred-default-ok"
            ? { baseUrl: "http://127.0.0.1:9/v1", apiKey: "fake-key" }
            : null,
      },
    });
    registry.register({
      providerId: "fake-provider",
      protocol: "fake",
      protocolVersion: "1",
      supportedCapabilities: ["streaming", "tool-calling"],
      createRuntime: (config) => {
        calledModels.push(config.modelIdentifier);
        return {
          async *run() {
            yield { kind: "textDelta", deltaText: "默认模型回复" };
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
        modelIdentifier: "model-default-a",
        allowedModelIdentifiers: ["model-default-a", "model-minimax"],
        requiredCapabilities: ["tool-calling"],
        baseUrl: "http://127.0.0.1:9/v1",
        protectedCredentialReferenceId: "cred-default-ok",
      },
      modelConfigurations: [
        {
          providerId: "fake-provider",
          modelIdentifier: "model-minimax",
          baseUrl: "http://127.0.0.1:9/v1",
          protectedCredentialReferenceId: "cred-minimax-missing",
          requestTimeoutMilliseconds: 1_000,
          allowedModelIdentifiers: ["model-minimax"],
        },
      ],
      useFeedbackProcess: false,
      maximumLoopIterations: 3,
      isConversationMode: true,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    try {
      facade.createSession({ sessionId: "session-bind-1", mode: "assist" });
      await facade.setAgentModelBinding({
        scope: "session",
        scopeIdentifier: "session-bind-1",
        providerId: "fake-provider",
        modelIdentifier: "model-minimax",
        expectedRevision: 1,
      });

      const error = await facade
        .submitTask({
          sessionId: "session-bind-1",
          taskIdentifier: "task-bind-fail-1",
          prompt: "这条任务绑定的是未配置凭据的模型",
        })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("拒绝静默回退默认模型");
      expect((error as Error).message).toContain("该模型未配置凭据");

      // 默认模型 runtime 完全未被调用，usage 账目没有任何记录
      expect(calledModels).toEqual([]);
      const usageEntries = await new UsageLedgerStore({ baseDirectory: stateDirectory }).readAll().catch(() => []);
      expect(usageEntries).toEqual([]);

      const bindings = await facade.queryAgentModelBindings();
      const binding = bindings.bindings["session:session-bind-1"];
      expect(binding?.lastFailureReason).toContain("cred-minimax-missing");
      expect(binding?.lastAppliedMissionId).toBeUndefined();

      const statuses = await listMissionStatuses(stateDirectory);
      const blockedMission = statuses.find((s) => s["status"] === "blocked");
      expect(blockedMission).toBeDefined();
      expect(statuses.some((s) => s["status"] === "running")).toBe(false);
    } finally {
      await facade.shutdown();
    }
  });

  it("② 绑定模型不在已配置列表/未注册 provider ⇒ fail-closed 报模型配置不可用，不回落默认 provider", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-bind-missing-cfg-");
    const calledModels: string[] = [];
    const registry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: "http://127.0.0.1:9/v1", apiKey: "fake-key" }),
      },
    });
    registry.register({
      providerId: "fake-provider",
      protocol: "fake",
      protocolVersion: "1",
      supportedCapabilities: ["streaming", "tool-calling"],
      createRuntime: (config) => {
        calledModels.push(config.modelIdentifier);
        return {
          async *run() {
            yield { kind: "textDelta", deltaText: "默认模型回复" };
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
        modelIdentifier: "model-default-a",
        allowedModelIdentifiers: ["model-default-a"],
        requiredCapabilities: ["tool-calling"],
        baseUrl: "http://127.0.0.1:9/v1",
        protectedCredentialReferenceId: "cred-1",
      },
      useFeedbackProcess: false,
      maximumLoopIterations: 3,
      isConversationMode: true,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    try {
      facade.createSession({ sessionId: "session-bind-2", mode: "assist" });
      await facade.setAgentModelBinding({
        scope: "session",
        scopeIdentifier: "session-bind-2",
        providerId: "unregistered-provider",
        modelIdentifier: "ghost-model",
        expectedRevision: 1,
      });
      const error = await facade
        .submitTask({
          sessionId: "session-bind-2",
          taskIdentifier: "task-bind-fail-2",
          prompt: "这条任务绑定的是不存在的模型配置",
        })
        .catch((e: unknown) => e);
      expect((error as Error).message).toContain("拒绝静默回退默认模型");
      expect((error as Error).message).toContain("模型配置不存在或不在允许列表");
      expect(calledModels).toEqual([]);
    } finally {
      await facade.shutdown();
    }
  });

  it("③ 已配置模型绑定正常走绑定模型（行为不变）；真正无显式绑定的会话仍按默认模型运行（有意的继承语义保留）", async () => {
    const stateDirectory = await makeTempDir("astarray-v18-bind-positive-");
    const invokedModels: string[] = [];
    const registry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: "http://127.0.0.1:9/v1", apiKey: "fake-key" }),
      },
    });
    registry.register({
      providerId: "fake-provider",
      protocol: "fake",
      protocolVersion: "1",
      supportedCapabilities: ["streaming", "tool-calling"],
      createRuntime: (config) => ({
        async *run() {
          invokedModels.push(config.modelIdentifier);
          yield { kind: "textDelta", deltaText: "ok" };
          yield { kind: "runFinished", agentId: "agent", reason: "success", detail: "完成" };
        },
      } as never),
    });
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      providerRuntimeRegistry: registry,
      provider: {
        providerId: "fake-provider",
        modelIdentifier: "model-a",
        allowedModelIdentifiers: ["model-a", "model-b"],
        requiredCapabilities: ["tool-calling"],
        baseUrl: "http://127.0.0.1:9/v1",
        protectedCredentialReferenceId: "cred",
      },
      modelConfigurations: [
        {
          providerId: "fake-provider",
          modelIdentifier: "model-b",
          baseUrl: "http://127.0.0.1:9/v1",
          protectedCredentialReferenceId: "cred",
          requestTimeoutMilliseconds: 1_000,
          allowedModelIdentifiers: ["model-a", "model-b"],
        },
      ],
      useFeedbackProcess: false,
      maximumLoopIterations: 2,
      isConversationMode: true,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);
    try {
      facade.createSession({ sessionId: "session-bound", mode: "assist" });
      facade.createSession({ sessionId: "session-unbound", mode: "assist" });
      await facade.setAgentModelBinding({
        scope: "session",
        scopeIdentifier: "session-bound",
        providerId: "fake-provider",
        modelIdentifier: "model-b",
        expectedRevision: 1,
      });
      await facade.submitTask({
        sessionId: "session-bound",
        taskIdentifier: "task-bound-ok",
        prompt: "已配置绑定模型任务",
      });
      await facade.submitTask({
        sessionId: "session-unbound",
        taskIdentifier: "task-unbound-ok",
        prompt: "无绑定任务走默认模型",
      });

      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && (!invokedModels.includes("model-b") || !invokedModels.includes("model-a"))) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(invokedModels).toContain("model-b");
      expect(invokedModels).toContain("model-a");

      const bindings = await facade.queryAgentModelBindings();
      expect(bindings.bindings["session:session-bound"]?.lastAppliedMissionId).toBeTruthy();
      expect(bindings.bindings["session:session-unbound"]).toBeUndefined();
    } finally {
      await facade.shutdown();
    }
  });
});
