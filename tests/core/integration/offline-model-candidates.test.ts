/**
 * 第 17 轮（2026-12-11，ADR-0026 §2）：离线运行时（mock）也要让 GUI 看到模型候选。
 *
 * 现场：凭据不可解密 ⇒ GUI 以离线/mock 运行时启动 ⇒ configuredModels 未构造 ⇒
 * `/settings/model-candidates` 返回 [] ⇒ 会话绑定面板没有候选，用户无法选择模型。
 *
 * 期望：只要传了 modelConfigurations，候选就可见（只读；执行仍 fail-closed）。
 */
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

describe("离线运行时模型候选（第 17 轮）", () => {
  it("mock runtime + modelConfigurations ⇒ 候选可见（带 configurationId）", async () => {
    const stateDirectory = await mkdtemp(path.join(os.tmpdir(), "astarray-offline-candidates-"));
    directories.push(stateDirectory);
    const application = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      modelConfigurations: [
        {
          configurationId: "account-b",
          providerId: "fake-provider",
          modelIdentifier: "model-b",
          baseUrl: "http://127.0.0.1:9202/v1",
          protectedCredentialReferenceId: "cred-b",
          requestTimeoutMilliseconds: 1_000,
          allowedModelIdentifiers: ["model-b"],
        },
      ],
    });
    try {
      const candidates = await application.queryAgentModelCandidates();
      expect(candidates).toHaveLength(1);
      expect(candidates[0]?.modelIdentifier).toBe("model-b");
      expect(candidates[0]?.configurationId).toBe("account-b");
    } finally {
      await application.shutdown();
    }
  }, 30_000);
});
