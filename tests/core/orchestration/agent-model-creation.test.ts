/**
 * MODEL-CONSISTENCY-01：带模型选择创建 Agent 的权威解析与持久化。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { AgentModelCreationService } from "../../../packages/core/src/orchestration/agent-model-creation.js";
import { AgentModelBindingStore } from "../../../packages/core/src/orchestration/agent-model-binding-store.js";
import { AgentProfileRegistry } from "../../../packages/core/src/orchestration/agent-profile-registry.js";

const directories: string[] = [];

async function makeDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-agent-model-creation-"));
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

const models = [
  { providerId: "provider-a", configurationId: "account-a", modelIdentifier: "model-default-a" },
  { providerId: "provider-a", configurationId: "account-b", modelIdentifier: "model-selected-b" },
  { providerId: "provider-b", configurationId: "account-b", modelIdentifier: "model-selected-b" },
] as const;

function service(
  stateDirectory: string,
  allowedModels: readonly string[] | null = null,
): AgentModelCreationService {
  return new AgentModelCreationService({
    stateDirectory,
    modelCandidates: models,
    resolveAllowedModelsForLevel: async () => allowedModels,
  });
}

describe("MODEL-CONSISTENCY-01：创建选择与实际绑定", () => {
  it("① 预设内模型/显式越界模型：写入精确 agent 绑定与档案，越界未授权时不留下半成品", async () => {
    const stateDirectory = await makeDirectory();
    const creator = service(stateDirectory, ["model-default-a"]);

    const created = await creator.create({
      projectIdentifier: "project-1",
      displayName: "所选 B",
      hierarchyLevel: 1,
      model: {
        providerId: "provider-b",
        configurationId: "account-b",
        modelIdentifier: "model-selected-b",
      },
      authorizeOutsidePreset: true,
    });
    expect(created.effectiveModel).toEqual({
      providerId: "provider-b",
      configurationId: "account-b",
      modelIdentifier: "model-selected-b",
    });
    const bindings = await new AgentModelBindingStore({ baseDirectory: stateDirectory }).read();
    const binding = bindings.bindings["agent:" + created.agentInstanceIdentifier];
    expect(binding).toMatchObject({
      providerId: "provider-b",
      configurationId: "account-b",
      modelIdentifier: "model-selected-b",
      selectionSource: "agent-creation",
    });
    expect(Object.keys(bindings.bindings)).toHaveLength(1);
    const profile = await new AgentProfileRegistry({ stateDirectory }).get(created.agentInstanceIdentifier);
    expect(profile).toMatchObject({
      displayName: "所选 B",
      hierarchyLevel: 1,
      modelIdentifier: "model-selected-b",
    });

    await expect(
      creator.create({
        projectIdentifier: "project-1",
        displayName: "越界未启用",
        hierarchyLevel: 1,
        model: {
          providerId: "provider-a",
          configurationId: "account-b",
          modelIdentifier: "model-selected-b",
        },
        authorizeOutsidePreset: false,
      }),
    ).rejects.toMatchObject({ errorCode: "model-outside-level-preset" });
    const afterReject = await new AgentModelBindingStore({ baseDirectory: stateDirectory }).read();
    expect(Object.keys(afterReject.bindings)).toHaveLength(1);
    expect(await new AgentProfileRegistry({ stateDirectory }).list("project-1")).toHaveLength(1);
  });

  it("② 同名模型按 provider/账户精确区分；仅给名称且产生歧义时拒绝且无写入", async () => {
    const stateDirectory = await makeDirectory();
    const creator = service(stateDirectory);
    await expect(
      creator.create({
        projectIdentifier: "project-1",
        displayName: "歧义",
        hierarchyLevel: 1,
        model: { modelIdentifier: "model-selected-b" },
        authorizeOutsidePreset: true,
      }),
    ).rejects.toMatchObject({ errorCode: "model-selection-ambiguous" });
    expect(await new AgentProfileRegistry({ stateDirectory }).list()).toHaveLength(0);
    expect(Object.keys((await new AgentModelBindingStore({ baseDirectory: stateDirectory }).read()).bindings)).toHaveLength(0);

    const created = await creator.create({
      projectIdentifier: "project-1",
      displayName: "精确账户 B",
      hierarchyLevel: 1,
      model: {
        providerId: "provider-b",
        configurationId: "account-b",
        modelIdentifier: "model-selected-b",
      },
      authorizeOutsidePreset: true,
    });
    const bindings = await new AgentModelBindingStore({ baseDirectory: stateDirectory }).read();
    expect(bindings.bindings["agent:" + created.agentInstanceIdentifier]).toMatchObject({
      providerId: "provider-b",
      configurationId: "account-b",
      modelIdentifier: "model-selected-b",
    });
  });

  it("③ 不存在的模型与非法层级被拒，档案/绑定均不落盘", async () => {
    const stateDirectory = await makeDirectory();
    const creator = service(stateDirectory);
    await expect(
      creator.create({
        projectIdentifier: "project-1",
        displayName: "不存在",
        hierarchyLevel: 1,
        model: { providerId: "provider-x", modelIdentifier: "ghost" },
        authorizeOutsidePreset: true,
      }),
    ).rejects.toMatchObject({ errorCode: "model-unavailable" });
    await expect(
      creator.create({
        projectIdentifier: "project-1",
        displayName: "无上级 L2",
        hierarchyLevel: 2,
        model: { modelIdentifier: "model-default-a" },
        authorizeOutsidePreset: true,
      }),
    ).rejects.toMatchObject({ errorCode: "parent-required" });
    expect(await new AgentProfileRegistry({ stateDirectory }).list()).toHaveLength(0);
    expect(Object.keys((await new AgentModelBindingStore({ baseDirectory: stateDirectory }).read()).bindings)).toHaveLength(0);
  });

  it("④ 并发创建不丢失任一绑定，各 Agent 的选择互不覆盖", async () => {
    const stateDirectory = await makeDirectory();
    const creator = service(stateDirectory);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        creator.create({
          projectIdentifier: "project-1",
          displayName: "并行 " + String(index),
          hierarchyLevel: 1,
          model:
            index % 2 === 0
              ? {
                  providerId: "provider-a",
                  configurationId: "account-b",
                  modelIdentifier: "model-selected-b",
                }
              : {
                  providerId: "provider-a",
                  configurationId: "account-a",
                  modelIdentifier: "model-default-a",
                },
          authorizeOutsidePreset: true,
        }),
      ),
    );
    const bindings = await new AgentModelBindingStore({ baseDirectory: stateDirectory }).read();
    expect(results).toHaveLength(8);
    for (const [index, result] of results.entries()) {
      expect(bindings.bindings["agent:" + result.agentInstanceIdentifier]).toMatchObject({
        providerId: "provider-a",
        configurationId: index % 2 === 0 ? "account-b" : "account-a",
        modelIdentifier: index % 2 === 0 ? "model-selected-b" : "model-default-a",
        selectionSource: "agent-creation",
      });
    }
    expect(await new AgentProfileRegistry({ stateDirectory }).list("project-1")).toHaveLength(8);
  });
});
