/**
 * ADR-0026 §3（2026-12-11，第 2 轮）：**用途允许列表**持久化与解析接线。
 *
 * 用途（strategic-main / implementation / testing / …）是六级配置里的第 4 层；
 * 用户允许列表是硬上限：列表耗尽 ⇒ blocked，不得静默使用列表外模型。
 * 策略与 revision 绑定：修改后未开始的运行重新解析（revision 不匹配拒绝写入）。
 */
import path from "node:path";

import { DomainError } from "../core/errors.js";
import {
  backupExistingFile,
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";
import {
  ModelSelectionPolicyResolver,
  type ModelCatalogAccessPort,
  type ModelSelectionLayer,
  type ModelSelectionResolution,
  type ModelSelectionStrategy,
  type PurposeModelPolicy,
} from "./model-selection-policy-resolver.js";
import type { ModelCapabilityTag } from "./model-provider-catalog.js";

export const PURPOSE_MODEL_POLICY_SCHEMA_VERSION = 1;

/**
 * 层级 → 用途的默认映射（ADR-0026 §3 的用途分类）。
 *
 * 1 级主 Agent = 战略主；2 级次级 = 项目次级；3 级执行 = 实现；4 级 = 四级子任务。
 * 未登记层级时按项目次级处理（不猜战略层）。
 */
export function purposeForHierarchy(hierarchyLevel: number): string {
  switch (hierarchyLevel) {
    case 1:
      return "strategic-main";
    case 2:
      return "project-secondary";
    case 3:
      return "implementation";
    case 4:
      return "quaternary-subtask";
    default:
      return "project-secondary";
  }
}

export interface PurposeModelPolicyDocument {
  readonly schemaVersion: typeof PURPOSE_MODEL_POLICY_SCHEMA_VERSION;
  readonly revision: number;
  readonly policies: Readonly<Record<string, PurposeModelPolicy>>;
}

export interface PurposeModelPolicyStoreOptions {
  readonly baseDirectory: string;
}

export class PurposeModelPolicyStore {
  private readonly filePath: string;
  private readonly backupPath: string;

  constructor(options: PurposeModelPolicyStoreOptions) {
    const directory = path.join(options.baseDirectory, "model-selection");
    this.filePath = path.join(directory, "purpose-policies.json");
    this.backupPath = this.filePath + ".bak";
  }

  async read(): Promise<PurposeModelPolicyDocument> {
    let recovery;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.backupPath);
    } catch (error) {
      throw new DomainError(
        "journal-corrupted",
        "用途模型策略文件不可读（拒绝静默当空/覆盖）：" +
          (error instanceof Error ? error.message : String(error)),
      );
    }
    if (recovery === null) {
      return { schemaVersion: PURPOSE_MODEL_POLICY_SCHEMA_VERSION, revision: 0, policies: {} };
    }
    const parsed = recovery.content as Record<string, unknown> | null;
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      parsed["schemaVersion"] !== PURPOSE_MODEL_POLICY_SCHEMA_VERSION ||
      typeof parsed["revision"] !== "number" ||
      typeof parsed["policies"] !== "object" ||
      parsed["policies"] === null
    ) {
      throw new DomainError("journal-corrupted", "用途模型策略文件结构不合法；拒绝覆盖。");
    }
    return parsed as unknown as PurposeModelPolicyDocument;
  }

  async get(purposeId: string): Promise<PurposeModelPolicy | null> {
    const document = await this.read();
    return document.policies[purposeId] ?? null;
  }

  async list(): Promise<ReadonlyArray<PurposeModelPolicy>> {
    const document = await this.read();
    return Object.values(document.policies);
  }

  async set(input: {
    readonly purposeId: string;
    readonly strategy: ModelSelectionStrategy;
    readonly allowedModelProfileIds: ReadonlyArray<string>;
    readonly expectedRevision: number;
  }): Promise<PurposeModelPolicyDocument> {
    if (input.purposeId.trim() === "") {
      throw new DomainError("invalid-task-chain", "用途标识不能为空。");
    }
    const current = await this.read();
    if (current.revision !== input.expectedRevision) {
      throw new DomainError(
        "stale-revision",
        "用途模型策略 revision 不匹配: 现有 " +
          current.revision +
          "，期望 " +
          input.expectedRevision,
      );
    }
    const revision = current.revision + 1;
    const policy: PurposeModelPolicy = {
      purposeId: input.purposeId,
      strategy: input.strategy,
      allowedModelProfileIds: [...input.allowedModelProfileIds],
      revision,
    };
    const next: PurposeModelPolicyDocument = {
      schemaVersion: PURPOSE_MODEL_POLICY_SCHEMA_VERSION,
      revision,
      policies: { ...current.policies, [input.purposeId]: policy },
    };
    await writeAtomicJson(this.filePath, next);
    await backupExistingFile(this.filePath, this.backupPath);
    return next;
  }

  async remove(input: {
    readonly purposeId: string;
    readonly expectedRevision: number;
  }): Promise<PurposeModelPolicyDocument> {
    const current = await this.read();
    if (current.revision !== input.expectedRevision) {
      throw new DomainError(
        "stale-revision",
        "用途模型策略 revision 不匹配: 现有 " +
          current.revision +
          "，期望 " +
          input.expectedRevision,
      );
    }
    const policies = { ...current.policies };
    delete policies[input.purposeId];
    const next: PurposeModelPolicyDocument = {
      schemaVersion: PURPOSE_MODEL_POLICY_SCHEMA_VERSION,
      revision: current.revision + 1,
      policies,
    };
    await writeAtomicJson(this.filePath, next);
    await backupExistingFile(this.filePath, this.backupPath);
    return next;
  }
}

/**
 * 把用途层插入第 4 层（index 3）后解析。
 *
 * `layers` 传入其余五层（index 0-2 = 任务固定/Agent 覆盖/任务预设，index 4-5 = 层级默认/会话默认）；
 * 用途层由 store 读取（未配置 ⇒ 空层，继续解析更宽泛的层）。
 */
export async function resolvePurposeModelSelection(input: {
  readonly stateDirectory: string;
  readonly purposeId: string;
  readonly layers: ReadonlyArray<ModelSelectionLayer>;
  readonly requiredCapabilities: ReadonlyArray<ModelCapabilityTag>;
  readonly catalogPort: ModelCatalogAccessPort;
  readonly resolver?: ModelSelectionPolicyResolver;
}): Promise<ModelSelectionResolution> {
  const store = new PurposeModelPolicyStore({ baseDirectory: input.stateDirectory });
  const policy = await store.get(input.purposeId);
  const purposeLayer: ModelSelectionLayer =
    policy === null
      ? { modelProfileIds: [], strategy: null, policyRevision: 0 }
      : {
          modelProfileIds: [...policy.allowedModelProfileIds],
          strategy: policy.strategy,
          policyRevision: policy.revision,
        };
  const layers = [
    ...input.layers.slice(0, 3),
    purposeLayer,
    ...input.layers.slice(3),
  ];
  const resolver = input.resolver ?? new ModelSelectionPolicyResolver();
  return resolver.resolveModelSelection({
    layers,
    requiredCapabilities: [...input.requiredCapabilities],
    catalogPort: input.catalogPort,
  });
}
