/**
 * 2026-12-11：项目 Agent 名册（工作流花名册）—— Agent 身份与"是否在工作流中"的**唯一**数据端。
 *
 * 背景（用户实测）：GUI 曾经自己维护一份 `gui/project-agents.json`，读的时候把
 * 「GUI 存储 ∪ 核心档案」取并集、写的时候只落 GUI 存储，于是：
 * - 核心主 Agent 工具创建的次级 Agent 在 GUI 里"移除"必然报「Agent 不存在」；
 * - 合并进来的核心记录是现拼的假记录（模型为空、创建时间写死 1970）；
 * - 「移出工作流」有两套语义（GUI 只打标记 vs 核心回收投递地址）。
 *
 * 本模块把这件事收进核心：
 * - 身份/层级/上级/模型来自 `AgentProfileRegistry`；
 * - 上级绑定以来源登记 `AgentCreationRegistry` 为准（缺失时回落到档案声明的上级）；
 * - **移出工作流** = 档案标记 `removedAtIso` + 投递地址回收（不再可投递）；
 * - **恢复到工作流** = 两处同时撤销，恢复后地址重新可投递。
 *
 * 界面层只读这里的结果，不再合并、不再拼记录、不再自己维护移除状态。
 */
import { randomUUID } from "node:crypto";

import { AgentProfileRegistry } from "./agent-profile-registry.js";
import { AgentCreationRegistry } from "./agent-parent-binding-store.js";

export interface AgentRosterEntry {
  readonly agentInstanceIdentifier: string;
  readonly projectIdentifier: string | null;
  readonly displayName: string;
  readonly hierarchyLevel: number;
  readonly parentAgentInstanceIdentifier: string | null;
  readonly modelIdentifier: string | null;
  readonly registeredAtIso: string;
  /** 非 null ⇒ 已移出工作流（可恢复）。 */
  readonly removedAtIso: string | null;
  /** 同一名册范围内、以本条目为上级的条目（含已移出的）。 */
  readonly childAgentInstanceIdentifiers: ReadonlyArray<string>;
}

export interface AgentRosterRegistrationInput {
  readonly agentInstanceIdentifier?: string;
  readonly projectIdentifier: string | null;
  readonly displayName: string;
  readonly hierarchyLevel: number;
  readonly parentAgentInstanceIdentifier?: string | null;
  readonly modelIdentifier?: string | null;
  readonly registeredAtIso?: string;
  readonly removedAtIso?: string | null;
}

/** 名册里找不到该 Agent（消息不含内部标识，界面可直接展示）。 */
export class AgentRosterNotFoundError extends Error {
  readonly code = "agent-not-found";
  readonly agentInstanceIdentifier: string;

  constructor(agentInstanceIdentifier: string) {
    super("找不到该 Agent，可能已被永久移除。");
    this.name = "AgentRosterNotFoundError";
    this.agentInstanceIdentifier = agentInstanceIdentifier;
  }
}

/** 已经移出工作流，不能重复移出。 */
export class AgentRosterAlreadyRemovedError extends Error {
  readonly code = "agent-already-removed";
  readonly agentInstanceIdentifier: string;

  constructor(agentInstanceIdentifier: string, displayName: string) {
    super("「" + displayName + "」已经移出工作流。");
    this.name = "AgentRosterAlreadyRemovedError";
    this.agentInstanceIdentifier = agentInstanceIdentifier;
  }
}

/** 仍在工作流中，没有可恢复的移出记录。 */
export class AgentRosterNotRemovedError extends Error {
  readonly code = "agent-not-removed";
  readonly agentInstanceIdentifier: string;

  constructor(agentInstanceIdentifier: string, displayName: string) {
    super("「" + displayName + "」仍在工作流中，无需恢复。");
    this.name = "AgentRosterNotRemovedError";
    this.agentInstanceIdentifier = agentInstanceIdentifier;
  }
}

export interface AgentWorkflowRosterOptions {
  readonly stateDirectory: string;
}

export class AgentWorkflowRoster {
  private readonly profiles: AgentProfileRegistry;
  private readonly creations: AgentCreationRegistry;

  constructor(options: AgentWorkflowRosterOptions) {
    this.profiles = new AgentProfileRegistry({ stateDirectory: options.stateDirectory });
    this.creations = new AgentCreationRegistry({ stateDirectory: options.stateDirectory });
  }

  /**
   * 名册（含已移出）。`projectIdentifier` 缺省 ⇒ 全部项目。
   * 上级优先取来源登记（谁创建的），缺失时回落到档案声明的上级。
   */
  async list(projectIdentifier?: string): Promise<ReadonlyArray<AgentRosterEntry>> {
    const profiles = await this.profiles.listIncludingRemoved(projectIdentifier);
    const creationRecords = await this.creations.listAllRecords();
    const creatorByAgent = new Map(
      creationRecords.map((record) => [record.agentInstanceId, record.createdByAgentInstanceId]),
    );
    const drafts = profiles.map((profile) => ({
      agentInstanceIdentifier: profile.agentInstanceIdentifier,
      projectIdentifier: profile.projectIdentifier,
      displayName: profile.displayName,
      hierarchyLevel: profile.hierarchyLevel,
      parentAgentInstanceIdentifier:
        creatorByAgent.get(profile.agentInstanceIdentifier) ??
        profile.parentAgentInstanceIdentifier ??
        null,
      modelIdentifier: profile.modelIdentifier,
      registeredAtIso: profile.registeredAtIso,
      removedAtIso: profile.removedAtIso ?? null,
    }));
    const childrenByParent = new Map<string, string[]>();
    for (const draft of drafts) {
      if (draft.parentAgentInstanceIdentifier === null) continue;
      const bucket = childrenByParent.get(draft.parentAgentInstanceIdentifier) ?? [];
      bucket.push(draft.agentInstanceIdentifier);
      childrenByParent.set(draft.parentAgentInstanceIdentifier, bucket);
    }
    return drafts
      .map((draft) => ({
        ...draft,
        childAgentInstanceIdentifiers: childrenByParent.get(draft.agentInstanceIdentifier) ?? [],
      }))
      .sort((left, right) => {
        const byTime = left.registeredAtIso.localeCompare(right.registeredAtIso);
        return byTime !== 0
          ? byTime
          : left.agentInstanceIdentifier.localeCompare(right.agentInstanceIdentifier);
      });
  }

  /** 只列在工作流中的 Agent。 */
  async listActive(projectIdentifier?: string): Promise<ReadonlyArray<AgentRosterEntry>> {
    return (await this.list(projectIdentifier)).filter((entry) => entry.removedAtIso === null);
  }

  /** 单个条目（含已移出）；不存在 ⇒ null。 */
  async get(agentInstanceIdentifier: string): Promise<AgentRosterEntry | null> {
    const profile = await this.profiles.get(agentInstanceIdentifier);
    if (profile === null) return null;
    const entries = await this.list(profile.projectIdentifier ?? undefined);
    return (
      entries.find((entry) => entry.agentInstanceIdentifier === agentInstanceIdentifier) ?? null
    );
  }

  /**
   * 登记一个 Agent（创建）。标识缺省时由核心生成 `agent-<uuid8>`，
   * 与核心主 Agent 工具创建的次级 Agent 同一格式。
   */
  async register(
    input: AgentRosterRegistrationInput,
    options?: { readonly hierarchyValidation?: "enforce" | "skip" },
  ): Promise<AgentRosterEntry> {
    const agentInstanceIdentifier =
      input.agentInstanceIdentifier ?? "agent-" + randomUUID().slice(0, 8);
    const parentAgentInstanceIdentifier = input.parentAgentInstanceIdentifier ?? null;
    await this.profiles.register(
      {
        agentInstanceIdentifier,
        projectIdentifier: input.projectIdentifier,
        displayName: input.displayName,
        hierarchyLevel: input.hierarchyLevel,
        parentAgentInstanceIdentifier,
        modelIdentifier: input.modelIdentifier ?? null,
        removedAtIso: input.removedAtIso ?? null,
        ...(input.registeredAtIso === undefined ? {} : { registeredAtIso: input.registeredAtIso }),
      },
      ...(options === undefined ? [] : [options]),
    );
    await this.creations.registerCreatedAgent({
      agentInstanceId: agentInstanceIdentifier,
      createdByAgentInstanceId: parentAgentInstanceIdentifier,
    });
    if (input.removedAtIso != null) {
      await this.creations.markRecycled(agentInstanceIdentifier);
    }
    const entry = await this.get(agentInstanceIdentifier);
    if (entry === null) throw new Error("Agent 登记后读取失败：" + agentInstanceIdentifier);
    return entry;
  }

  /**
   * 历史数据导入：已存在 ⇒ 原样返回（核心档案是权威，不被旧数据覆盖）；
   * 不存在 ⇒ 按入参登记（保留原始创建时间与移出状态）。
   */
  async registerIfAbsent(
    input: AgentRosterRegistrationInput & { readonly agentInstanceIdentifier: string },
    options?: { readonly hierarchyValidation?: "enforce" | "skip" },
  ): Promise<AgentRosterEntry> {
    const existing = await this.get(input.agentInstanceIdentifier);
    if (existing !== null) return existing;
    return this.register(
      input,
      ...(options === undefined ? [] : [options]),
    );
  }

  /** 移出工作流（可恢复）：档案标记 + 投递地址回收。 */
  async removeFromWorkflow(agentInstanceIdentifier: string): Promise<AgentRosterEntry> {
    const profile = await this.profiles.get(agentInstanceIdentifier);
    if (profile === null) throw new AgentRosterNotFoundError(agentInstanceIdentifier);
    if (profile.removedAtIso != null) {
      throw new AgentRosterAlreadyRemovedError(agentInstanceIdentifier, profile.displayName);
    }
    await this.profiles.remove(agentInstanceIdentifier);
    await this.creations.markRecycled(agentInstanceIdentifier);
    const entry = await this.get(agentInstanceIdentifier);
    if (entry === null) throw new AgentRosterNotFoundError(agentInstanceIdentifier);
    return entry;
  }

  /** 恢复到工作流：档案标记与投递地址同时撤销。 */
  async restoreToWorkflow(agentInstanceIdentifier: string): Promise<AgentRosterEntry> {
    const profile = await this.profiles.get(agentInstanceIdentifier);
    if (profile === null) throw new AgentRosterNotFoundError(agentInstanceIdentifier);
    if (profile.removedAtIso == null) {
      throw new AgentRosterNotRemovedError(agentInstanceIdentifier, profile.displayName);
    }
    await this.profiles.restore(agentInstanceIdentifier);
    await this.creations.unmarkRecycled(agentInstanceIdentifier);
    const entry = await this.get(agentInstanceIdentifier);
    if (entry === null) throw new AgentRosterNotFoundError(agentInstanceIdentifier);
    return entry;
  }
}
