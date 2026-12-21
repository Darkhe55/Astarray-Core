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
  ): Promise<AgentProfileRecord> {
    return await enqueueRegistryMutation(this.filePath, async () => {
      const profiles = [...(await this.readAll())];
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
