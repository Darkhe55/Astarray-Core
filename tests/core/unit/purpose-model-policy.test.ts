/**
 * 第 2 轮（2026-12-11）：ADR-0026 §3 **用途允许列表 + 选择策略**。
 *
 * 现状：`ModelSelectionPolicyResolver` 已实现六级解析，但**没有任何用途层存储与接线**
 * ⇒ 用户无法按用途（strategic-main / implementation / testing…）配置允许列表。
 *
 * 目标：
 * - `PurposeModelPolicyStore`：按 purposeId 持久化（策略/允许列表/revision），损坏拒绝覆盖；
 * - `resolvePurposeModelSelection`：把用途层插入第 4 层（index 3）后解析；
 * - fail-closed：列表耗尽不得静默使用列表外模型。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  PurposeModelPolicyStore,
  resolvePurposeModelSelection,
} from "../../../packages/core/src/orchestration/purpose-model-policy.js";
import type { ModelProviderCatalogPublicDto } from "../../../packages/core/src/orchestration/model-provider-catalog.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }),
    ),
  );
});

function catalog(models: Array<{ id: string; health: "healthy" | "disabled"; capabilities: string[] }>): {
  listPublicDtos(): ModelProviderCatalogPublicDto[];
} {
  return {
    listPublicDtos: () =>
      models.map(
        (model) =>
          ({
            modelProfileId: model.id,
            displayName: model.id,
            providerProfileId: "provider",
            modelIdentifier: model.id,
            capabilities: model.capabilities,
            healthState: model.health,
            contextWindowTokens: 32000,
            supportsVision: model.capabilities.includes("vision"),
            supportsToolCalling: model.capabilities.includes("tool-calling"),
          }) as unknown as ModelProviderCatalogPublicDto,
      ),
  };
}

describe("用途模型策略存储与解析（第 2 轮）", () => {
  it("未配置用途 ⇒ fail-closed blocked（不静默选模型）", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-purpose-"));
    directories.push(stateDirectory);
    const resolution = await resolvePurposeModelSelection({
      stateDirectory,
      purposeId: "strategic-main",
      layers: [
        { modelProfileIds: [], strategy: null, policyRevision: 0 },
        { modelProfileIds: [], strategy: null, policyRevision: 0 },
        { modelProfileIds: [], strategy: null, policyRevision: 0 },
        { modelProfileIds: [], strategy: null, policyRevision: 0 },
        { modelProfileIds: [], strategy: null, policyRevision: 0 },
      ],
      requiredCapabilities: ["tool-calling"],
      catalogPort: catalog([
        { id: "model-a", health: "healthy", capabilities: ["tool-calling"] },
      ]),
    });
    expect(resolution.outcome).toBe("blocked");
    if (resolution.outcome === "blocked") {
      expect(resolution.blockedReason).toContain("未提供允许列表");
    }
  });

  it("用途列表按 fixed 选第一个健康模型；列表耗尽 blocked 且不越界", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-purpose-"));
    directories.push(stateDirectory);
    const store = new PurposeModelPolicyStore({ baseDirectory: stateDirectory });
    await store.set({
      purposeId: "implementation",
      strategy: "fixed",
      allowedModelProfileIds: ["model-a", "model-b"],
      expectedRevision: 0,
    });
    const stored = await store.get("implementation");
    expect(stored?.allowedModelProfileIds).toEqual(["model-a", "model-b"]);
    expect(stored?.revision).toBe(1);

    const layers = [
      { modelProfileIds: [], strategy: null, policyRevision: 0 },
      { modelProfileIds: [], strategy: null, policyRevision: 0 },
      { modelProfileIds: [], strategy: null, policyRevision: 0 },
      { modelProfileIds: [], strategy: null, policyRevision: 0 },
      { modelProfileIds: [], strategy: null, policyRevision: 0 },
    ];
    const selected = await resolvePurposeModelSelection({
      stateDirectory,
      purposeId: "implementation",
      layers,
      requiredCapabilities: ["tool-calling"],
      catalogPort: catalog([
        { id: "model-a", health: "disabled", capabilities: ["tool-calling"] },
        { id: "model-b", health: "healthy", capabilities: ["tool-calling"] },
        { id: "model-c", health: "healthy", capabilities: ["tool-calling"] },
      ]),
    });
    expect(selected.outcome).toBe("selected");
    if (selected.outcome === "selected") {
      expect(selected.selectedModelProfileId).toBe("model-b");
      expect(selected.effectiveLayerIndex).toBe(3);
    }

    /** 列表耗尽：两个都 disabled ⇒ blocked，且不得选列表外的 model-c。 */
    const exhausted = await resolvePurposeModelSelection({
      stateDirectory,
      purposeId: "implementation",
      layers,
      requiredCapabilities: ["tool-calling"],
      catalogPort: catalog([
        { id: "model-a", health: "disabled", capabilities: ["tool-calling"] },
        { id: "model-b", health: "disabled", capabilities: ["tool-calling"] },
        { id: "model-c", health: "healthy", capabilities: ["tool-calling"] },
      ]),
    });
    expect(exhausted.outcome).toBe("blocked");
    if (exhausted.outcome === "blocked") {
      expect(exhausted.blockedReason).toContain("允许列表耗尽");
    }
  });

  it("revision 不匹配拒绝写入；损坏文件拒绝覆盖", async () => {
    const stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-purpose-"));
    directories.push(stateDirectory);
    const store = new PurposeModelPolicyStore({ baseDirectory: stateDirectory });
    await store.set({
      purposeId: "testing",
      strategy: "fixed",
      allowedModelProfileIds: ["model-a"],
      expectedRevision: 0,
    });
    await expect(
      store.set({
        purposeId: "testing",
        strategy: "fixed",
        allowedModelProfileIds: ["model-b"],
        expectedRevision: 0,
      }),
    ).rejects.toThrow(/revision/);

    await fs.mkdir(path.join(stateDirectory, "model-selection"), { recursive: true });
    await fs.writeFile(
      path.join(stateDirectory, "model-selection", "purpose-policies.json"),
      "{not-json",
      "utf8",
    );
    /** 主文件与备份都损坏时才拒绝（主文件坏、备份好 ⇒ 正常恢复，不抛错）。 */
    await fs.writeFile(
      path.join(stateDirectory, "model-selection", "purpose-policies.json.bak"),
      "{also-not-json",
      "utf8",
    );
    await expect(store.read()).rejects.toThrow(/不可读|结构/);
  });
});
