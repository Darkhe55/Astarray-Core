/**
 * MODEL-CONSISTENCY-01：带模型选择的 Agent 创建（Core 单一权威）。
 *
 * 创建成功必须同时留下 Agent 档案与 agent 作用域的显式模型绑定；运行时
 * mission preparer 会优先消费该绑定。校验、选择与持久化都在 Core 完成，
 * 调用方只能提交用户选择的精确配置与非空模型，不得自行决定生效模型。
 */
import { randomUUID } from "node:crypto";

import { DomainError } from "../core/errors.js";
import { AgentCreationRegistry } from "./agent-parent-binding-store.js";
import { AgentModelBindingStore } from "./agent-model-binding-store.js";
import {
  AgentHierarchyViolationError,
  AgentProfileRegistry,
  validateAgentHierarchyRegistration,
  type AgentProfileRecord,
} from "./agent-profile-registry.js";

export interface AgentModelConfigurationIdentity {
  readonly providerId: string;
  readonly configurationId?: string;
  readonly modelIdentifier: string;
}

export interface CreateAgentWithModelInput {
  readonly projectIdentifier: string;
  readonly displayName: string;
  readonly hierarchyLevel: number;
  readonly parentAgentInstanceIdentifier?: string | null;
  /** 用户选择的精确模型；旧调用只给 modelIdentifier 时仅当目录中唯一匹配才接受。 */
  readonly model: {
    readonly providerId?: string;
    readonly configurationId?: string;
    readonly modelIdentifier: string;
  };
  readonly authorizeOutsidePreset: boolean;
}

export interface CreateAgentWithModelResult {
  readonly agentInstanceIdentifier: string;
  readonly projectIdentifier: string;
  readonly displayName: string;
  readonly hierarchyLevel: number;
  readonly parentAgentInstanceIdentifier: string | null;
  readonly effectiveModel: AgentModelConfigurationIdentity;
  readonly selectionSource: "agent-creation";
  readonly registeredAtIso: string;
}

export interface AgentModelCreationServiceOptions {
  readonly stateDirectory: string;
  readonly modelCandidates: ReadonlyArray<AgentModelConfigurationIdentity>;
  readonly resolveAllowedModelsForLevel?: (
    hierarchyLevel: number,
  ) => Promise<readonly string[] | null | undefined> | readonly string[] | null | undefined;
  /** 运行时可用性校验（凭据/能力等）；抛错则创建失败，不留下档案或绑定。 */
  readonly validateResolvedModel?: (
    model: AgentModelConfigurationIdentity,
  ) => Promise<void> | void;
}

const creationQueues = new Map<string, Promise<unknown>>();
const BINDING_REVISION_RETRY_LIMIT = 5;

function enqueueCreation<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = creationQueues.get(key) ?? Promise.resolve();
  const next = previous.then(operation, operation);
  creationQueues.set(key, next.catch(() => undefined));
  return next;
}

function describeModel(model: AgentModelConfigurationIdentity): string {
  const parts = [model.modelIdentifier];
  if (model.providerId !== "") parts.push("provider=" + model.providerId);
  if (model.configurationId !== undefined && model.configurationId !== "") {
    parts.push("configuration=" + model.configurationId);
  }
  return parts.join(" / ");
}

/**
 * 创建带生效模型选择的 Agent；同一状态目录内串行，绑定 revision 冲突有限重试。
 */
export class AgentModelCreationService {
  private readonly stateDirectory: string;
  private readonly modelCandidates: ReadonlyArray<AgentModelConfigurationIdentity>;
  private readonly resolveAllowedModelsForLevel:
    | AgentModelCreationServiceOptions["resolveAllowedModelsForLevel"]
    | undefined;
  private readonly validateResolvedModel: AgentModelCreationServiceOptions["validateResolvedModel"] | undefined;

  constructor(options: AgentModelCreationServiceOptions) {
    this.stateDirectory = options.stateDirectory;
    this.modelCandidates = options.modelCandidates;
    this.resolveAllowedModelsForLevel = options.resolveAllowedModelsForLevel;
    this.validateResolvedModel = options.validateResolvedModel;
  }

  async create(input: CreateAgentWithModelInput): Promise<CreateAgentWithModelResult> {
    return await enqueueCreation(this.stateDirectory, async () => await this.createExclusive(input));
  }

  private resolveModel(input: CreateAgentWithModelInput["model"]): AgentModelConfigurationIdentity {
    const modelIdentifier = input.modelIdentifier.trim();
    if (modelIdentifier === "") {
      throw new DomainError("model-unavailable", "必须选择可用的模型。");
    }
    const providerId = typeof input.providerId === "string" ? input.providerId.trim() : "";
    const configurationId =
      typeof input.configurationId === "string" ? input.configurationId.trim() : "";
    const candidates = this.modelCandidates.filter((candidate) => {
      if (candidate.modelIdentifier !== modelIdentifier) return false;
      if (providerId !== "" && candidate.providerId !== providerId) return false;
      if (configurationId !== "" && (candidate.configurationId ?? "") !== configurationId) return false;
      return true;
    });
    if (candidates.length === 0) {
      const listed = this.modelCandidates.map(describeModel).join("；");
      throw new DomainError(
        "model-unavailable",
        "所选模型不在当前已配置的模型中：" + modelIdentifier + (listed === "" ? "（当前没有已配置模型）" : "（可选：" + listed + "）"),
      );
    }
    if (candidates.length > 1) {
      throw new DomainError(
        "model-selection-ambiguous",
        "所选模型不足以唯一确定 provider/账户，请明确选择具体模型配置：" + modelIdentifier,
      );
    }
    return candidates[0]!;
  }

  private async createExclusive(input: CreateAgentWithModelInput): Promise<CreateAgentWithModelResult> {
    const displayName = typeof input.displayName === "string" ? input.displayName.trim() : "";
    const projectIdentifier =
      typeof input.projectIdentifier === "string" ? input.projectIdentifier.trim() : "";
    if (displayName === "") {
      throw new DomainError("agent-name-required", "Agent 名称不能为空。");
    }
    if (projectIdentifier === "") {
      throw new DomainError("invalid-task-chain", "创建 Agent 必须指定项目。");
    }
    if (
      !Number.isInteger(input.hierarchyLevel) ||
      input.hierarchyLevel < 1 ||
      input.hierarchyLevel > 4
    ) {
      throw new DomainError("invalid-task-chain", "Agent 层级只能是 1–4。");
    }

    const agentInstanceIdentifier = "agent-" + randomUUID().slice(0, 8);
    const parentAgentInstanceIdentifier =
      input.parentAgentInstanceIdentifier === undefined ||
      input.parentAgentInstanceIdentifier === null ||
      input.parentAgentInstanceIdentifier.trim() === ""
        ? null
        : input.parentAgentInstanceIdentifier.trim();
    const profiles = new AgentProfileRegistry({ stateDirectory: this.stateDirectory });
    const existingProfiles = await profiles.listIncludingRemoved();
    try {
      validateAgentHierarchyRegistration(
        {
          agentInstanceIdentifier,
          projectIdentifier,
          hierarchyLevel: input.hierarchyLevel,
          parentAgentInstanceIdentifier,
        },
        existingProfiles,
      );
    } catch (error) {
      if (error instanceof AgentHierarchyViolationError) {
        throw new DomainError(error.violationCode, error.message);
      }
      throw error;
    }

    const selectedModel = this.resolveModel(input.model);
    const allowedModels =
      (await this.resolveAllowedModelsForLevel?.(input.hierarchyLevel)) ?? [];
    if (
      allowedModels.length > 0 &&
      !allowedModels.includes(selectedModel.modelIdentifier) &&
      input.authorizeOutsidePreset !== true
    ) {
      throw new DomainError(
        "model-outside-level-preset",
        "模型 `" +
          selectedModel.modelIdentifier +
          "` 不在层级 " +
          String(input.hierarchyLevel) +
        " 的预设表内（预设：" +
          allowedModels.join(" / ") +
          "）。选择该层级预设模型以外的模型需要显式选择对应选项。",
      );
    }
    if (this.validateResolvedModel !== undefined) {
      await this.validateResolvedModel(selectedModel);
    }

    // 先落显式选择，再落档案；若档案写入失败则回收刚写入的绑定，避免无主绑定。
    const bindingStore = new AgentModelBindingStore({ baseDirectory: this.stateDirectory });
    let appliedRevision: number | null = null;
    for (let attempt = 0; attempt < BINDING_REVISION_RETRY_LIMIT; attempt += 1) {
      const current = await bindingStore.read();
      try {
        await bindingStore.setBinding({
          scope: "agent",
          scopeIdentifier: agentInstanceIdentifier,
          providerId: selectedModel.providerId,
          modelIdentifier: selectedModel.modelIdentifier,
          ...(selectedModel.configurationId === undefined
            ? {}
            : { configurationId: selectedModel.configurationId }),
          expectedRevision: current.revision,
          updatedByUserId: "authenticated-user",
          selectionSource: "agent-creation",
        });
        appliedRevision = current.revision + 1;
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes("revision") || attempt === BINDING_REVISION_RETRY_LIMIT - 1) {
          throw error;
        }
      }
    }
    if (appliedRevision === null) {
      throw new DomainError("model-selection-blocked", "创建 Agent 时未能写入模型绑定。");
    }

    let created: AgentProfileRecord;
    try {
      created = await profiles.register({
        agentInstanceIdentifier,
        projectIdentifier,
        displayName,
        hierarchyLevel: input.hierarchyLevel,
        parentAgentInstanceIdentifier,
        modelIdentifier: selectedModel.modelIdentifier,
      });
    } catch (error) {
      // 回收本次刚写的绑定；回收失败不掩盖原始错误。
      await bindingStore
        .clearBinding({
          scope: "agent",
          scopeIdentifier: agentInstanceIdentifier,
          expectedRevision: appliedRevision,
        })
        .catch(() => undefined);
      throw error;
    }
    await new AgentCreationRegistry({
      stateDirectory: this.stateDirectory,
    }).registerCreatedAgent({
      agentInstanceId: agentInstanceIdentifier,
      createdByAgentInstanceId: parentAgentInstanceIdentifier,
    });
    return {
      agentInstanceIdentifier: created.agentInstanceIdentifier,
      projectIdentifier,
      displayName,
      hierarchyLevel: input.hierarchyLevel,
      parentAgentInstanceIdentifier,
      effectiveModel: {
        providerId: selectedModel.providerId,
        ...(selectedModel.configurationId === undefined
          ? {}
          : { configurationId: selectedModel.configurationId }),
        modelIdentifier: selectedModel.modelIdentifier,
      },
      selectionSource: "agent-creation",
      registeredAtIso: created.registeredAtIso,
    };
  }
}
