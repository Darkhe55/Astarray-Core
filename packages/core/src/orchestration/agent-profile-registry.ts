/**
 * 2026-12-02（S4）：核心侧 Agent 层级档案。
 *
 * GUI 的项目 Agent 清单只是界面投影；控制流必须能在核心里按 agentInstanceId
 * 解析显示名、层级、上级与默认模型，不能依赖 UI 传入的身份声明。
 *
 * 文件：`<state>/agent-profiles.json`（原子写）。
 */
import path from "node:path";

import { readJsonWithBackupRecovery, writeAtomicJson } from "../infra/atomic-json.js";

export const AGENT_PROFILE_REGISTRY_SCHEMA_VERSION = 1;

/**
 * 2026-12-21（V7 复测）：进程内按文件串行化写操作。
 *
 * 缺陷实录：主 Agent 在同一回合并行调用三次 createSecondaryAgent，
 * register 的「读全部 → 追加 → 原子写」互相交错，后写覆盖先写，
 * ReportAgentA 从 agent-profiles.json 丢失（creation registry 是追加写
 * 不受影响，两本账对不上）。
 *
 * 每个调用点各自 new Registry（无共享实例），因此锁必须是模块级、
 * 以文件路径为键的 Promise 链；只串行写操作，读取不阻塞。
 */
const mutationQueues = new Map<string, Promise<unknown>>();

function enqueueRegistryMutation<T>(
  filePath: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = mutationQueues.get(filePath) ?? Promise.resolve();
  const next = previous.then(operation, operation);
  /** 链上常驻不允许拒绝态，避免一次失败毒化后续所有写。 */
  mutationQueues.set(filePath, next.catch(() => undefined));
  return next;
}

export interface AgentProfileRecord {
  readonly agentInstanceIdentifier: string;
  readonly projectIdentifier: string | null;
  readonly displayName: string;
  readonly hierarchyLevel: number;
  readonly parentAgentInstanceIdentifier: string | null;
  readonly modelIdentifier: string | null;
  readonly registeredAtIso: string;
  /** 2026-12-03：移出工作流时间；历史保留，不再作为活跃 Agent。 */
  readonly removedAtIso?: string | null;
}

export interface AgentProfileRegistryOptions {
  readonly stateDirectory: string;
}

/**
 * 2026-12-22（用户决策 13.3）：Agent 创建层级/归属强制校验的拒绝码。
 *
 * - 主 Agent（1 级）只能由用户手动创建或秘书创建，**不得挂任何上级**；
 * - 2–4 级必须挂在自己直属上级名下：上级存在、在工作流中（未移出）、
 *   同项目、层级恰好比本级高一级（只能创建自己的下一级）；
 * - 层级范围 1–4（四级不能再创建第五级）。
 */
export type AgentHierarchyViolationCode =
  | "hierarchy-level-out-of-range"
  | "main-agent-parent-forbidden"
  | "parent-required"
  | "parent-not-found"
  | "parent-removed"
  | "parent-project-mismatch"
  | "parent-level-not-immediate";

export class AgentHierarchyViolationError extends Error {
  readonly code = "agent-hierarchy-violation";
  constructor(
    readonly violationCode: AgentHierarchyViolationCode,
    message: string,
  ) {
    super(message);
    this.name = "AgentHierarchyViolationError";
  }
}

export interface AgentHierarchyValidationOptions {
  /**
   * 缺省 `"enforce"`（新建/覆盖都校验）。
   * `"skip"` 仅供**历史数据导入**（旧存储里的记录可能带着当时规则下合法、
   * 现行规则下越界的父子关系）；运行期任何创建路径不得使用。
   */
  readonly hierarchyValidation?: "enforce" | "skip";
}

export class AgentProfileRegistry {
  private readonly filePath: string;
  private readonly backupPath: string;

  constructor(options: AgentProfileRegistryOptions) {
    this.filePath = path.join(options.stateDirectory, "agent-profiles.json");
    this.backupPath = this.filePath + ".bak";
  }

  private async readAll(): Promise<ReadonlyArray<AgentProfileRecord>> {
    const recovery = await readJsonWithBackupRecovery(this.filePath, this.backupPath);
    if (recovery === null) return [];
    const parsed = recovery.content as Record<string, unknown> | null;
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      parsed["schemaVersion"] !== AGENT_PROFILE_REGISTRY_SCHEMA_VERSION ||
      !Array.isArray(parsed["profiles"])
    ) {
      throw new Error("Agent 档案文件结构不合法；拒绝覆盖。");
    }
    return parsed["profiles"] as ReadonlyArray<AgentProfileRecord>;
  }

  async get(agentInstanceIdentifier: string): Promise<AgentProfileRecord | null> {
    const profiles = await this.readAll();
    return (
      profiles.find((profile) => profile.agentInstanceIdentifier === agentInstanceIdentifier) ??
      null
    );
  }

  async list(projectIdentifier?: string): Promise<ReadonlyArray<AgentProfileRecord>> {
    const profiles = await this.readAll();
    const active = profiles.filter((profile) => profile.removedAtIso == null);
    return projectIdentifier === undefined
      ? active
      : active.filter((profile) => profile.projectIdentifier === projectIdentifier);
  }

  /**
   * 2026-12-11：含已移出记录的列举（名册视图用）。
   * `list` 只返回活跃档案；需要"待命/可恢复"清单时必须用这里。
   */
  async listIncludingRemoved(
    projectIdentifier?: string,
  ): Promise<ReadonlyArray<AgentProfileRecord>> {
    const profiles = await this.readAll();
    return projectIdentifier === undefined
      ? profiles
      : profiles.filter((profile) => profile.projectIdentifier === projectIdentifier);
  }

  /**
   * 2026-12-11：恢复到工作流（清掉 `removedAtIso`）。
   * 找不到该实例 ⇒ 返回 `false`（不伪造存在性）。
   */
  async restore(agentInstanceIdentifier: string): Promise<boolean> {
    return await enqueueRegistryMutation(this.filePath, async () => {
      const profiles = [...(await this.readAll())];
      const index = profiles.findIndex(
        (profile) => profile.agentInstanceIdentifier === agentInstanceIdentifier,
      );
      if (index < 0) return false;
      profiles[index] = {
        ...profiles[index]!,
        removedAtIso: null,
      };
      await writeAtomicJson(this.filePath, {
        schemaVersion: AGENT_PROFILE_REGISTRY_SCHEMA_VERSION,
        profiles,
      });
      return true;
    });
  }

  async remove(agentInstanceIdentifier: string): Promise<void> {
    await enqueueRegistryMutation(this.filePath, async () => {
      const profiles = [...(await this.readAll())];
      const index = profiles.findIndex(
        (profile) => profile.agentInstanceIdentifier === agentInstanceIdentifier,
      );
      if (index < 0) return;
      profiles[index] = {
        ...profiles[index]!,
        removedAtIso: new Date().toISOString(),
      };
      await writeAtomicJson(this.filePath, {
        schemaVersion: AGENT_PROFILE_REGISTRY_SCHEMA_VERSION,
        profiles,
      });
    });
  }

  /**
   * 2026-12-20（A1 级联清理）：按项目硬删除档案记录（含已移出的），
   * 返回被删除的实例标识列表。项目删除/运行历史重置时使用；
   * 与 `remove`（软移出、保留历史）语义不同，调用方必须是清理路径。
   */
  async purgeByProject(projectIdentifier: string): Promise<ReadonlyArray<string>> {
    return await enqueueRegistryMutation(this.filePath, async () => {
      const profiles = [...(await this.readAll())];
      const removed = profiles
        .filter((profile) => profile.projectIdentifier === projectIdentifier)
        .map((profile) => profile.agentInstanceIdentifier);
      if (removed.length === 0) return [];
      const kept = profiles.filter((profile) => profile.projectIdentifier !== projectIdentifier);
      await writeAtomicJson(this.filePath, {
        schemaVersion: AGENT_PROFILE_REGISTRY_SCHEMA_VERSION,
        profiles: kept,
      });
      return removed;
    });
  }

  /**
   * 2026-12-11：`registeredAtIso` 可显式传入（历史数据导入要保留原始创建时间）；
   * 缺省仍取当前时间。
   */
  async register(
    input: Omit<AgentProfileRecord, "registeredAtIso"> & { readonly registeredAtIso?: string },
    options?: AgentHierarchyValidationOptions,
  ): Promise<AgentProfileRecord> {
    return await enqueueRegistryMutation(this.filePath, async () => {
      const profiles = [...(await this.readAll())];
      if (options?.hierarchyValidation !== "skip") {
        validateAgentHierarchyRegistration(input, profiles);
      }
      const record: AgentProfileRecord = {
        ...input,
        registeredAtIso: input.registeredAtIso ?? new Date().toISOString(),
      };
      const index = profiles.findIndex(
        (profile) => profile.agentInstanceIdentifier === record.agentInstanceIdentifier,
      );
      if (index >= 0) profiles[index] = record;
      else profiles.push(record);
      await writeAtomicJson(this.filePath, {
        schemaVersion: AGENT_PROFILE_REGISTRY_SCHEMA_VERSION,
        profiles,
      });
      return record;
    });
  }
}

/**
 * 2026-12-22（用户决策 13.3）：层级/归属纯校验（注册关口，所有创建路径共用）。
 * 判定只看档案事实，不猜、不自动补挂上级。
 */
export function validateAgentHierarchyRegistration(
  input: {
    readonly agentInstanceIdentifier: string;
    readonly projectIdentifier: string | null;
    readonly hierarchyLevel: number;
    readonly parentAgentInstanceIdentifier: string | null;
  },
  existingProfiles: ReadonlyArray<AgentProfileRecord>,
): void {
  if (
    !Number.isInteger(input.hierarchyLevel) ||
    input.hierarchyLevel < 1 ||
    input.hierarchyLevel > 4
  ) {
    throw new AgentHierarchyViolationError(
      "hierarchy-level-out-of-range",
      "Agent 层级只能是 1–4（四级不能再创建第五级）。",
    );
  }
  if (input.hierarchyLevel === 1) {
    if (input.parentAgentInstanceIdentifier !== null) {
      throw new AgentHierarchyViolationError(
        "main-agent-parent-forbidden",
        "主 Agent（1 级）只能由用户手动创建或秘书创建，不得挂在任何上级名下。",
      );
    }
    return;
  }
  const parentIdentifier = input.parentAgentInstanceIdentifier;
  if (parentIdentifier === null || parentIdentifier.trim() === "") {
    throw new AgentHierarchyViolationError(
      "parent-required",
      "2–4 级 Agent 必须挂在直属上级名下（只能创建自己的下一级）。",
    );
  }
  const parent = existingProfiles.find(
    (profile) => profile.agentInstanceIdentifier === parentIdentifier,
  );
  if (parent === undefined) {
    throw new AgentHierarchyViolationError(
      "parent-not-found",
      "上级 Agent 不存在：" + parentIdentifier,
    );
  }
  if (parent.removedAtIso != null) {
    throw new AgentHierarchyViolationError(
      "parent-removed",
      "上级 Agent 已移出工作流，不能作为新 Agent 的上级：" + parentIdentifier,
    );
  }
  if (
    input.projectIdentifier !== null &&
    parent.projectIdentifier !== null &&
    parent.projectIdentifier !== input.projectIdentifier
  ) {
    throw new AgentHierarchyViolationError(
      "parent-project-mismatch",
      "上级 Agent 属于其他项目，必须挂在自己项目内的直属上级名下。",
    );
  }
  if (parent.hierarchyLevel !== input.hierarchyLevel - 1) {
    throw new AgentHierarchyViolationError(
      "parent-level-not-immediate",
      "上级层级必须恰好比本级高一级（只能创建自己的下一级）：上级 L" +
        String(parent.hierarchyLevel) +
        "，本级 L" +
        String(input.hierarchyLevel) +
        "。",
    );
  }
}
