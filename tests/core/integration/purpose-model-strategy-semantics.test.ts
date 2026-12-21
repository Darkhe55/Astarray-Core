/**
 * ADR-0026 §5（2026-12-11 第 19 轮）：**策略语义区分**（automatic-within-list 等）。
 *
 * 现场：用途分支对所有策略都"按序尝试并写切换审计"——
 * - `fixed` 也会在首个候选失败后切下一个（违背固定=硬上限，应 fail-closed）；
 * - `automatic-within-list` 被当成"有序回退"写 AGENT_MODEL_SWITCH_V1（自动选择不是切换）；
 * - 候选耗尽时返回 null 会静默回落到默认 provider（越出允许列表）。
 *
 * 目标：
 * - fixed：只尝试首个候选；失败即失败（不切换、不写审计、不回落默认 provider）；
 * - ordered-fallback：按序尝试，切换写审计（保持）；
 * - automatic-within-list：按序尝试（候选集内自动选择），**不写切换审计**；
 * - 列表耗尽：fail-closed（任务失败），不回落默认 provider。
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
import { ManualModelSelectionStore } from "../../../packages/core/src/orchestration/manual-model-selection-store.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

async function createFacade(
  stateDirectory: string,
  failingBaseUrls: string[],
): Promise<{ application: AstarrayApplicationFacade; resolvedBaseUrls: string[] }> {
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
      if (failingBaseUrls.includes(config.baseUrl)) {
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
  return { application, resolvedBaseUrls };
}

async function seedImplementationPolicy(
  stateDirectory: string,
  strategy: "fixed" | "ordered-fallback" | "automatic-within-list" | "manual-each-run",
  allowed: string[],
): Promise<void> {
  const store = new PurposeModelPolicyStore({ baseDirectory: stateDirectory });
  await store.set({
    purposeId: "implementation",
    strategy,
    allowedModelProfileIds: allowed,
    expectedRevision: 0,
  });
}

async function readAudit(stateDirectory: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(
      path.join(stateDirectory, "model-selection", "model-switch-audit.jsonl"),
      "utf8",
    );
    return raw.split("\n").filter((line) => line.trim() !== "");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

describe("策略语义区分（第 19 轮）", () => {
  it("fixed：首个候选失败即失败，不切下一个、不写审计、不回落默认 provider", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-strategy-fixed-"));
    directories.push(stateDirectory);
    const { application, resolvedBaseUrls } = await createFacade(stateDirectory, [
      "http://127.0.0.1:9202/v1",
    ]);
    try {
      await seedImplementationPolicy(stateDirectory, "fixed", ["model-b", "model-c"]);
      application.createSession({ sessionId: "session-strategy-fixed", mode: "assist" });
      await expect(
        application.submitTask({
          sessionId: "session-strategy-fixed",
          taskIdentifier: "task-fixed",
          prompt: "固定策略",
          targetAgentInstanceIdentifier: "agent-l3",
        }),
      ).rejects.toThrow();
      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      /** 只尝试 model-b；不得切 model-c，也不得回落默认 provider（9201）。 */
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9203/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9201/v1");
      expect(await readAudit(stateDirectory)).toEqual([]);
    } finally {
      await application.shutdown();
    }
  }, 30_000);

  it("automatic-within-list：候选内自动选可用模型，但不写切换审计", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-strategy-auto-"));
    directories.push(stateDirectory);
    const { application, resolvedBaseUrls } = await createFacade(stateDirectory, [
      "http://127.0.0.1:9202/v1",
    ]);
    try {
      await seedImplementationPolicy(stateDirectory, "automatic-within-list", [
        "model-b",
        "model-c",
      ]);
      application.createSession({ sessionId: "session-strategy-auto", mode: "assist" });
      await application.submitTask({
        sessionId: "session-strategy-auto",
        taskIdentifier: "task-auto",
        prompt: "自动选择",
        targetAgentInstanceIdentifier: "agent-l3",
      });
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && !resolvedBaseUrls.includes("http://127.0.0.1:9203/v1")) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9203/v1");
      /** 自动选择不是"切换"：不得写 AGENT_MODEL_SWITCH_V1。 */
      expect(await readAudit(stateDirectory)).toEqual([]);
    } finally {
      await application.shutdown();
    }
  }, 30_000);

  it("列表耗尽：fail-closed，不回落默认 provider", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-strategy-exhausted-"));
    directories.push(stateDirectory);
    const { application, resolvedBaseUrls } = await createFacade(stateDirectory, [
      "http://127.0.0.1:9202/v1",
      "http://127.0.0.1:9203/v1",
    ]);
    try {
      await seedImplementationPolicy(stateDirectory, "ordered-fallback", ["model-b", "model-c"]);
      application.createSession({ sessionId: "session-strategy-exhausted", mode: "assist" });
      await expect(
        application.submitTask({
          sessionId: "session-strategy-exhausted",
          taskIdentifier: "task-exhausted",
          prompt: "列表耗尽",
          targetAgentInstanceIdentifier: "agent-l3",
        }),
      ).rejects.toThrow();
      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9201/v1");
      /** 两次失败 ⇒ 1 次切换审计（b→c），c 也失败后不再回退。 */
      const auditLines = await readAudit(stateDirectory);
      expect(auditLines.length).toBe(1);
    } finally {
      await application.shutdown();
    }
  }, 30_000);

  it("manual-each-run：未手选 ⇒ fail-closed，不尝试任何模型", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-strategy-manual-none-"));
    directories.push(stateDirectory);
    const { application, resolvedBaseUrls } = await createFacade(stateDirectory, []);
    try {
      await seedImplementationPolicy(stateDirectory, "manual-each-run", ["model-b", "model-c"]);
      application.createSession({ sessionId: "session-manual-none", mode: "assist" });
      await expect(
        application.submitTask({
          sessionId: "session-manual-none",
          taskIdentifier: "task-manual-none",
          prompt: "未手选",
          targetAgentInstanceIdentifier: "agent-l3",
        }),
      ).rejects.toThrow();
      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      /** 运行时不得替用户猜：允许列表内的模型与默认 provider 都不应被尝试。 */
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9202/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9203/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9201/v1");
      expect(await readAudit(stateDirectory)).toEqual([]);
    } finally {
      await application.shutdown();
    }
  }, 30_000);

  it("manual-each-run：手选后只用所选模型，一次性消费，不写切换审计", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-strategy-manual-pick-"));
    directories.push(stateDirectory);
    const { application, resolvedBaseUrls } = await createFacade(stateDirectory, []);
    const manualStore = new ManualModelSelectionStore({ baseDirectory: stateDirectory });
    try {
      await seedImplementationPolicy(stateDirectory, "manual-each-run", ["model-b", "model-c"]);
      await manualStore.record({
        projectIdentifier: null,
        agentInstanceId: "agent-l3",
        modelProfileId: "model-c",
      });
      application.createSession({ sessionId: "session-manual-pick", mode: "assist" });
      await application.submitTask({
        sessionId: "session-manual-pick",
        taskIdentifier: "task-manual-pick",
        prompt: "手选 model-c",
        targetAgentInstanceIdentifier: "agent-l3",
      });
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline && !resolvedBaseUrls.includes("http://127.0.0.1:9203/v1")) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      /** 只用所选模型：不试列表里更靠前的 model-b，也不回落默认 provider。 */
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9203/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9202/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9201/v1");
      expect(await readAudit(stateDirectory)).toEqual([]);
      /** 一次性：记录已被取走，下一次运行必须重新选。 */
      expect(
        await manualStore.peek({ projectIdentifier: null, agentInstanceId: "agent-l3" }),
      ).toBeNull();
      await expect(
        application.submitTask({
          sessionId: "session-manual-pick",
          taskIdentifier: "task-manual-again",
          prompt: "第二次运行未手选",
          targetAgentInstanceIdentifier: "agent-l3",
        }),
      ).rejects.toThrow();
    } finally {
      await application.shutdown();
    }
  }, 30_000);

  it("manual-each-run：手选模型不在允许列表 ⇒ fail-closed", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-strategy-manual-outside-"));
    directories.push(stateDirectory);
    const { application, resolvedBaseUrls } = await createFacade(stateDirectory, []);
    const manualStore = new ManualModelSelectionStore({ baseDirectory: stateDirectory });
    try {
      await seedImplementationPolicy(stateDirectory, "manual-each-run", ["model-b"]);
      await manualStore.record({
        projectIdentifier: null,
        agentInstanceId: "agent-l3",
        modelProfileId: "model-c",
      });
      application.createSession({ sessionId: "session-manual-outside", mode: "assist" });
      await expect(
        application.submitTask({
          sessionId: "session-manual-outside",
          taskIdentifier: "task-manual-outside",
          prompt: "越界手选",
          targetAgentInstanceIdentifier: "agent-l3",
        }),
      ).rejects.toThrow();
      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline) {
        await new Promise((setTimeoutResolve) => setTimeout(setTimeoutResolve, 25));
      }
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9202/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9203/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9201/v1");
      /** 记录仍被取走（一次性）：不会留给下一次运行悄悄生效。 */
      expect(
        await manualStore.peek({ projectIdentifier: null, agentInstanceId: "agent-l3" }),
      ).toBeNull();
    } finally {
      await application.shutdown();
    }
  }, 30_000);

  it("manual-each-run：所选模型不可用 ⇒ 失败，不换用其它模型", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-strategy-manual-down-"));
    directories.push(stateDirectory);
    const { application, resolvedBaseUrls } = await createFacade(stateDirectory, [
      "http://127.0.0.1:9203/v1",
    ]);
    const manualStore = new ManualModelSelectionStore({ baseDirectory: stateDirectory });
    try {
      await seedImplementationPolicy(stateDirectory, "manual-each-run", ["model-b", "model-c"]);
      await manualStore.record({
        projectIdentifier: null,
        agentInstanceId: "agent-l3",
        modelProfileId: "model-c",
      });
      application.createSession({ sessionId: "session-manual-down", mode: "assist" });
      await expect(
        application.submitTask({
          sessionId: "session-manual-down",
          taskIdentifier: "task-manual-down",
          prompt: "所选模型不可用",
          targetAgentInstanceIdentifier: "agent-l3",
        }),
      ).rejects.toThrow();
      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(resolvedBaseUrls).toContain("http://127.0.0.1:9203/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9202/v1");
      expect(resolvedBaseUrls).not.toContain("http://127.0.0.1:9201/v1");
      expect(await readAudit(stateDirectory)).toEqual([]);
    } finally {
      await application.shutdown();
    }
  }, 30_000);
});
