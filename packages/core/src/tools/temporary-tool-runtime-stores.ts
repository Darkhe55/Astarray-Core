/**
 * 临时工具运行时支撑：skill 双轨读取/兼容性校验、激活与稳态存储、调参记录、降级记录、
 * 事件触发调度器（2026-12-30，从 temporary-tools.ts 拆出；含内层派发/稳态存储端口类型）。
 *
 * 行为与错误语义逐字保留；temporary-tools.ts 通过 export * 继续导出本模块全部导出，既有导入路径不变。
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { readJsonWithBackupRecovery, writeAtomicJson } from "../infra/atomic-json.js";
import {
  parseTemporaryToolDefinition,
  type TemporaryToolDefinition,
  type TemporaryToolTrigger,
  type TemporaryToolTriggerDelivery,
} from "./temporary-tool-definition.js";

export interface TemporaryToolInnerResult {
  readonly ok: boolean;
  readonly outputText: string;
  readonly errorCode?: string;
  /** 内层结果的无副作用声明（隔离单元 requireSideEffectFree 的判定依据）。 */
  readonly isSideEffectFree?: boolean;
}

/** 内层派发端口：接线时必须回走 PolicyWrapper.execute（每个实现各自重新裁决权限）。 */
export type TemporaryToolInnerDispatch = (
  toolName: string,
  argumentsJson: string,
) => Promise<TemporaryToolInnerResult>;

/**
 * 稳态存储端口（§2.4.4 稳态存储单元）：软件自有状态目录里的键值读写。
 * 键字符集受限（登记/渲染时 fail-closed 校验）；实现必须原子写。
 */
export interface TemporaryToolStableStorePort {
  load(key: string): Promise<string | null>;
  save(key: string, value: string): Promise<void>;
}

/* ──────────────────────────────── skill 双轨读取 ──────────────────────────────── */

export interface SkillConfiguration {
  readonly skillIdentifier: string;
  /** 提示词轨：SKILL.md 正文（注入上下文）。 */
  readonly promptText: string;
  /** 配置轨：tools.json 里的临时工具定义（已校验）。 */
  readonly temporaryTools: TemporaryToolDefinition[];
}

/**
 * 读取一个 skill 目录的双轨内容。
 * SKILL.md 缺失 ⇒ 提示词轨为空（纯配置 skill 合法）；tools.json 缺失 ⇒ 纯提示词 skill。
 * tools.json 存在但非法 ⇒ 抛错（fail-closed，不静默当空配置）。
 */
export async function loadSkillConfiguration(skillDirectory: string): Promise<SkillConfiguration> {
  const skillIdentifier = path.basename(skillDirectory);
  let promptText = "";
  try {
    promptText = await readFile(path.join(skillDirectory, "SKILL.md"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let temporaryTools: TemporaryToolDefinition[] = [];
  const toolsFilePath = path.join(skillDirectory, "tools.json");
  let rawTools: string | null = null;
  try {
    rawTools = await readFile(toolsFilePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (rawTools !== null) {
    const parsed = JSON.parse(rawTools) as { temporaryTools?: unknown };
    const list = parsed?.temporaryTools;
    if (!Array.isArray(list)) {
      throw new DomainError("temp-tool-invalid", `${skillIdentifier}/tools.json: 缺 temporaryTools 数组`);
    }
    temporaryTools = list.map((entry) => {
      const definition = parseTemporaryToolDefinition(entry);
      // 来源回填（声明不一致也强制改为实际目录，防止冒名）
      return { ...definition, sourceSkillIdentifier: skillIdentifier };
    });
  }
  return { skillIdentifier, promptText, temporaryTools };
}

/** 扫描 skills 根目录，加载全部 skill 双轨配置；单个 skill 损坏即整体报错（fail-closed）。 */
export async function loadAllSkillConfigurations(skillsRootDirectory: string): Promise<SkillConfiguration[]> {
  let entries: string[];
  try {
    entries = await readdir(skillsRootDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const configurations: SkillConfiguration[] = [];
  for (const entry of entries.sort()) {
    configurations.push(await loadSkillConfiguration(path.join(skillsRootDirectory, entry)));
  }
  return configurations;
}

/* ──────────────────── 多 skill 复合兼容与按 agent 启用（TOOL-GROUP-01） ──────────────────── */

/**
 * 多 skill 复合兼容检查（fail-closed，启用组合非法即整体拒绝并点名冲突方）：
 * 1. 跨 skill 临时工具标识重复；
 * 2. 别名与任何工具标识/其他别名碰撞；
 * 3. 规范替代冲突：skill A 的工具声明替代了 skill B 的工具本体，或 B 的工具
 *    直接依赖（基础工具/步骤/分支目标/兜底实现）的工具 —— A 启用会让 B 静默失效；
 * 4. 同一兜底目标的重复 fallback 定义（登记时后者会静默覆盖前者，必须显式拒绝）。
 */
export function assertSkillSetCompatible(
  configurations: readonly SkillConfiguration[],
): void {
  const ownerByIdentifier = new Map<string, string>();
  const aliasOwnerByName = new Map<string, string>();
  const fallbackOwnerByTarget = new Map<string, string>();
  for (const configuration of configurations) {
    for (const definition of configuration.temporaryTools) {
      const existingOwner = ownerByIdentifier.get(definition.identifier);
      if (existingOwner !== undefined) {
        throw new DomainError(
          "temp-tool-invalid",
          `多 skill 复合冲突：临时工具 ${definition.identifier} 同时由 ${existingOwner} 与 ${configuration.skillIdentifier} 定义`,
        );
      }
      ownerByIdentifier.set(definition.identifier, configuration.skillIdentifier);
      if (definition.kind === "fallback") {
        const fallbackOwner = fallbackOwnerByTarget.get(definition.targetToolName);
        if (fallbackOwner !== undefined) {
          throw new DomainError(
            "temp-tool-invalid",
            `多 skill 复合冲突：兜底目标 ${definition.targetToolName} 的顺序表同时由 ${fallbackOwner} 与 ${configuration.skillIdentifier} 定义`,
          );
        }
        fallbackOwnerByTarget.set(definition.targetToolName, configuration.skillIdentifier);
      }
      for (const alias of definition.aliases ?? []) {
        const aliasOwner = aliasOwnerByName.get(alias);
        if (aliasOwner !== undefined) {
          throw new DomainError(
            "temp-tool-invalid",
            `多 skill 复合冲突：别名 ${alias} 同时由 ${aliasOwner} 与 ${configuration.skillIdentifier} 使用`,
          );
        }
        aliasOwnerByName.set(alias, configuration.skillIdentifier);
      }
    }
  }
  for (const alias of aliasOwnerByName.keys()) {
    const identifierOwner = ownerByIdentifier.get(alias);
    if (identifierOwner !== undefined) {
      throw new DomainError(
        "temp-tool-invalid",
        `多 skill 复合冲突：${alias} 既是 ${identifierOwner} 的工具标识又是别名`,
      );
    }
  }
  // 规范替代冲突：被替代工具若是其他启用 skill 的工具本体/直接依赖，报冲突
  for (const configuration of configurations) {
    for (const definition of configuration.temporaryTools) {
      for (const supersededName of definition.supersededToolNames ?? []) {
        const owner = ownerByIdentifier.get(supersededName);
        if (owner !== undefined) {
          throw new DomainError(
            "temp-tool-invalid",
            `多 skill 复合冲突：${configuration.skillIdentifier} 的 ${definition.identifier} 声明替代 ${supersededName}，但该工具由 ${owner} 提供`,
          );
        }
      }
    }
  }
  for (const configuration of configurations) {
    for (const definition of configuration.temporaryTools) {
      const dependencies =
        definition.kind === "derived" || definition.kind === "extended"
          ? [definition.baseToolName]
          : definition.kind === "workflow" || definition.kind === "fanin"
            ? definition.steps.map((step) => step.toolName)
            : definition.kind === "branch"
              ? [
                  ...Object.values(definition.branches),
                  ...(definition.defaultToolName === undefined ? [] : [definition.defaultToolName]),
                ]
              : [];
      for (const other of configurations) {
        if (other.skillIdentifier === configuration.skillIdentifier) continue;
        for (const otherDefinition of other.temporaryTools) {
          const superseded = otherDefinition.supersededToolNames ?? [];
          for (const dependency of dependencies) {
            if (superseded.includes(dependency)) {
              throw new DomainError(
                "temp-tool-invalid",
                `多 skill 复合冲突：${other.skillIdentifier} 的 ${otherDefinition.identifier} 替代了 ${dependency}，但 ${configuration.skillIdentifier} 的 ${definition.identifier} 依赖它`,
              );
            }
          }
        }
      }
    }
  }
}

/**
 * 某 agent 的有效工具面（TOOL-GROUP-01）：
 * - 未启用 skill 提供的临时工具全部不可见（其他 agent 默认不受该 skill 影响）；
 * - 已启用 skill 声明替代的工具临时剔除（避免模型在裸工具与规范工具间误选）；
 * - 程序化登记（无 skill 来源）的临时工具始终可见。
 */
export function computeEffectiveVisibleToolNames(input: {
  candidateToolNames: readonly string[];
  temporaryToolDefinitions: readonly TemporaryToolDefinition[];
  skillConfigurations: readonly SkillConfiguration[];
  enabledSkillIdentifiers: readonly string[];
}): {
  visibleToolNames: Set<string>;
  suppressedToolNames: Set<string>;
  inactiveSkillToolNames: Set<string>;
} {
  const enabled = new Set(input.enabledSkillIdentifiers);
  const inactiveSkillToolNames = new Set<string>();
  for (const definition of input.temporaryToolDefinitions) {
    if (
      definition.sourceSkillIdentifier !== null &&
      !enabled.has(definition.sourceSkillIdentifier)
    ) {
      inactiveSkillToolNames.add(definition.identifier);
    }
  }
  const suppressedToolNames = new Set<string>();
  for (const configuration of input.skillConfigurations) {
    if (!enabled.has(configuration.skillIdentifier)) continue;
    for (const definition of configuration.temporaryTools) {
      for (const supersededName of definition.supersededToolNames ?? []) {
        suppressedToolNames.add(supersededName);
      }
    }
  }
  const visibleToolNames = new Set(
    input.candidateToolNames.filter(
      (toolName) => !inactiveSkillToolNames.has(toolName) && !suppressedToolNames.has(toolName),
    ),
  );
  return { visibleToolNames, suppressedToolNames, inactiveSkillToolNames };
}

/**
 * 按 agent 的 skill 启用存储（TOOL-GROUP-01）。
 * 启用状态持久化在 stateDirectory/skill-activations.json（原子写，损坏
 * fail-closed）；影响范围是**启用之后构造的执行面**（后续会话消息/任务），
 * 停用即回退默认（无启用 skill ⇒ skill 来源工具全部不可见）。
 * 内存快照供同步查询（PolicyWrapper 工厂是同步构造），写操作即时刷新快照。
 */
export class SkillActivationStore {
  private readonly filePath: string;
  private readonly snapshotByAgent = new Map<string, string[]>();

  constructor(options: { stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "skill-activations.json");
  }

  /** 启动时加载快照；损坏 fail-closed。 */
  async load(): Promise<void> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "temp-tool-invalid",
        `skill 启用状态文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return;
    const parsed = recovery.content as { schemaVersion?: unknown; activations?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.activations)) {
      throw new DomainError("temp-tool-invalid", "skill 启用状态文件结构非法");
    }
    for (const entry of parsed.activations as Array<{
      agentInstanceIdentifier?: unknown;
      enabledSkillIdentifiers?: unknown;
    }>) {
      if (typeof entry.agentInstanceIdentifier !== "string" ||
          !Array.isArray(entry.enabledSkillIdentifiers) ||
          !entry.enabledSkillIdentifiers.every((item) => typeof item === "string")) {
        throw new DomainError("temp-tool-invalid", "skill 启用状态条目非法");
      }
      this.snapshotByAgent.set(
        entry.agentInstanceIdentifier,
        entry.enabledSkillIdentifiers as string[],
      );
    }
  }

  /** 同步快照（执行面构造用；load/setEnabled 维护一致性）。 */
  getEnabledSnapshot(agentInstanceIdentifier: string): readonly string[] {
    return this.snapshotByAgent.get(agentInstanceIdentifier) ?? [];
  }

  async listEnabled(agentInstanceIdentifier: string): Promise<string[]> {
    return [...this.getEnabledSnapshot(agentInstanceIdentifier)];
  }

  /** 覆盖某 agent 的启用集合（空数组 = 回退默认）。 */
  async setEnabled(
    agentInstanceIdentifier: string,
    enabledSkillIdentifiers: readonly string[],
  ): Promise<void> {
    const deduplicated = [...new Set(enabledSkillIdentifiers)].sort();
    if (deduplicated.length === 0) {
      this.snapshotByAgent.delete(agentInstanceIdentifier);
    } else {
      this.snapshotByAgent.set(agentInstanceIdentifier, deduplicated);
    }
    const activations = [...this.snapshotByAgent.entries()].map(
      ([agentIdentifier, identifiers]) => ({
        agentInstanceIdentifier: agentIdentifier,
        enabledSkillIdentifiers: identifiers,
        updatedAtIso: new Date().toISOString(),
      }),
    );
    await writeAtomicJson(this.filePath, { schemaVersion: 1, activations });
  }
}

/**
 * 稳态存储（§2.4.4 稳态存储单元）：软件自有状态目录下的键值 JSON 文档。
 * 原子写；损坏 fail-closed（不静默当空库）；读多写少，整文档读改写。
 */
export class TemporaryToolStableStore implements TemporaryToolStableStorePort {
  private readonly filePath: string;

  constructor(options: { stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "temp-tool-stable-store.json");
  }

  private async readEntries(): Promise<Map<string, string>> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "temp-tool-invalid",
        `稳态存储文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return new Map();
    const parsed = recovery.content as { schemaVersion?: unknown; entries?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.entries)) {
      throw new DomainError("temp-tool-invalid", "稳态存储文件结构非法");
    }
    const entries = new Map<string, string>();
    for (const entry of parsed.entries as Array<{ key?: unknown; value?: unknown }>) {
      if (typeof entry.key !== "string" || typeof entry.value !== "string") {
        throw new DomainError("temp-tool-invalid", "稳态存储条目非法");
      }
      entries.set(entry.key, entry.value);
    }
    return entries;
  }

  /** 键不存在返回 null（与"存储空串"区分；调用方按 onMissing 口径处理）。 */
  async load(key: string): Promise<string | null> {
    const entries = await this.readEntries();
    return entries.get(key) ?? null;
  }

  async save(key: string, value: string): Promise<void> {
    const entries = await this.readEntries();
    entries.set(key, value);
    await writeAtomicJson(this.filePath, {
      schemaVersion: 1,
      entries: [...entries.entries()]
        .sort(([keyA], [keyB]) => (keyA < keyB ? -1 : 1))
        .map(([entryKey, entryValue]) => ({ key: entryKey, value: entryValue })),
    });
  }
}

/** 持久化存储（stateDirectory/temporary-tools）：程序化登记的临时工具（非 skill 来源）。 */
export class TemporaryToolStore {
  private readonly directory: string;

  constructor(options: { stateDirectory: string }) {
    this.directory = path.join(options.stateDirectory, "temporary-tools");
  }

  /** 读取全部已登记定义；损坏文件抛错（fail-closed，不静默跳过）。 */
  async listAll(): Promise<TemporaryToolDefinition[]> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const definitions: TemporaryToolDefinition[] = [];
    for (const name of names.sort()) {
      if (!name.endsWith(".json")) continue;
      const filePath = path.join(this.directory, name);
      let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
      try {
        recovery = await readJsonWithBackupRecovery(filePath, filePath + ".bak");
      } catch (error) {
        throw new DomainError(
          "temp-tool-invalid",
          `临时工具登记文件损坏: ${name}（${(error as Error).message}）`,
        );
      }
      if (recovery === null) {
        throw new DomainError("temp-tool-invalid", `临时工具登记文件不可读: ${name}`);
      }
      definitions.push(parseTemporaryToolDefinition(recovery.content));
    }
    return definitions;
  }
}


/* ──────────────────────────────── 微调记录（分期三期） ──────────────────────────────── */

/** 一条微调记录：活缝参数的一次实际调整（追加语义，revision 单调递增）。 */
export interface TuningRecord {
  readonly revision: number;
  readonly toolIdentifier: string;
  readonly parameter: string;
  readonly previousValue: unknown;
  readonly nextValue: unknown;
  /** 调整理由（必填，说明为什么这次微调是合理的）。 */
  readonly rationale: string;
  /** 调整后的效果备注（可选，事后回填）。 */
  readonly result?: string;
  readonly recordedAtIso: string;
}

/**
 * 微调记录存储（META-TOOL-01 分期三期）。
 *
 * 只追加不改写：记录是"工作流在实践中被如何微调"的审计轨迹，也是漂移
 * 探针（分期五期）判断"微调是否越来越频繁 ⇒ 工具可能不再贴合环境"的
 * 数据源。持久化在 stateDirectory/tuning-records/records.json（原子写），
 * 损坏 fail-closed。
 */
export class TuningRecordStore {
  private readonly filePath: string;

  constructor(options: { stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "tuning-records", "records.json");
  }

  private async readAll(): Promise<TuningRecord[]> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "temp-tool-invalid",
        `微调记录文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return [];
    const parsed = recovery.content as { schemaVersion?: unknown; records?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.records)) {
      throw new DomainError("temp-tool-invalid", "微调记录文件结构非法");
    }
    return parsed.records as TuningRecord[];
  }

  /** 追加一条微调记录（revision = 现有最大 revision + 1）。 */
  async record(input: {
    toolIdentifier: string;
    parameter: string;
    previousValue: unknown;
    nextValue: unknown;
    rationale: string;
    result?: string;
  }): Promise<TuningRecord> {
    const records = await this.readAll();
    const record: TuningRecord = {
      revision: records.reduce((maximum, entry) => Math.max(maximum, entry.revision), 0) + 1,
      toolIdentifier: input.toolIdentifier,
      parameter: input.parameter,
      previousValue: input.previousValue,
      nextValue: input.nextValue,
      rationale: input.rationale,
      ...(input.result === undefined ? {} : { result: input.result }),
      recordedAtIso: new Date().toISOString(),
    };
    await writeAtomicJson(this.filePath, { schemaVersion: 1, records: [...records, record] });
    return record;
  }

  /** 某工具的全部微调记录（按 revision 升序）。 */
  async listFor(toolIdentifier: string): Promise<TuningRecord[]> {
    return (await this.readAll())
      .filter((entry) => entry.toolIdentifier === toolIdentifier)
      .sort((entryA, entryB) => entryA.revision - entryB.revision);
  }

  /**
   * 微调频率趋势：记录按时间序对半分，后半窗口比前半密集 ⇒ "rising"
   * （工具可能正在失配，值得人工复核是否该升级工具本身）；稀少 ⇒ "flat"。
   * 少于 4 条记录样本不足，一律 "flat"。
   */
  async frequencyTrend(toolIdentifier: string): Promise<"rising" | "falling" | "flat"> {
    const records = await this.listFor(toolIdentifier);
    if (records.length < 4) return "flat";
    const midpoint = Math.floor(records.length / 2);
    const earlierCount = midpoint;
    const recentCount = records.length - midpoint;
    const earlierSpan =
      Date.parse(records[midpoint - 1]!.recordedAtIso) - Date.parse(records[0]!.recordedAtIso);
    const recentSpan =
      Date.parse(records[records.length - 1]!.recordedAtIso) -
      Date.parse(records[midpoint]!.recordedAtIso);
    // 单位时间密度比较；窗口跨度为 0 视为瞬时密集
    const earlierDensity = earlierSpan <= 0 ? Number.POSITIVE_INFINITY : earlierCount / earlierSpan;
    const recentDensity = recentSpan <= 0 ? Number.POSITIVE_INFINITY : recentCount / recentSpan;
    if (recentDensity > earlierDensity * 1.5) return "rising";
    if (recentDensity * 1.5 < earlierDensity) return "falling";
    return "flat";
  }
}


/* ──────────────────────────────── 可逆降级（分期四期） ──────────────────────────────── */

/** 一条降级记录：工具被降级的原因与指向的替代工具。 */
export interface TemporaryToolDegradationEntry {
  readonly identifier: string;
  readonly reason: string;
  readonly replacementToolName: string;
  readonly degradedAtIso: string;
}

/**
 * 降级登记存储（META-TOOL-01 分期四期）。
 *
 * 每个工具至多一条降级记录（集合语义）：重复 degrade 视为修订
 * （更新理由/替代工具/时间），restore 移除记录即恢复可用。
 * 持久化在 stateDirectory/temporary-tools/degraded.json（原子写），
 * 损坏 fail-closed。本卡只提供机制（存储 + 执行拒绝 + 启动隐藏），
 * 自动触发降级的判据由后续漂移探针/人工操作接入。
 */
export class TemporaryToolDegradationStore {
  private readonly filePath: string;

  constructor(options: { stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "temporary-tools", "degraded.json");
  }

  private async readEntries(): Promise<TemporaryToolDegradationEntry[]> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "temp-tool-invalid",
        `降级登记文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return [];
    const parsed = recovery.content as { schemaVersion?: unknown; degraded?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.degraded)) {
      throw new DomainError("temp-tool-invalid", "降级登记文件结构非法");
    }
    return parsed.degraded as TemporaryToolDegradationEntry[];
  }

  private async writeEntries(entries: TemporaryToolDegradationEntry[]): Promise<void> {
    await writeAtomicJson(this.filePath, { schemaVersion: 1, degraded: entries });
  }

  /** 当前全部降级记录。 */
  async list(): Promise<TemporaryToolDegradationEntry[]> {
    return await this.readEntries();
  }

  /** 降级一个工具；已降级则修订记录（同一工具始终至多一条）。 */
  async degrade(input: {
    identifier: string;
    reason: string;
    replacementToolName: string;
  }): Promise<TemporaryToolDegradationEntry> {
    const entries = await this.readEntries();
    const entry: TemporaryToolDegradationEntry = {
      identifier: input.identifier,
      reason: input.reason,
      replacementToolName: input.replacementToolName,
      degradedAtIso: new Date().toISOString(),
    };
    const remaining = entries.filter((existing) => existing.identifier !== input.identifier);
    await this.writeEntries([...remaining, entry]);
    return entry;
  }

  /** 恢复一个工具（移除降级记录）；返回是否存在过记录。 */
  async restore(identifier: string): Promise<boolean> {
    const entries = await this.readEntries();
    const remaining = entries.filter((existing) => existing.identifier !== identifier);
    if (remaining.length === entries.length) return false;
    await this.writeEntries(remaining);
    return true;
  }
}


/* ──────────────────── 时序触发器调度器（on-schedule / on-event） ──────────────────── */

/** 事件源端口：宿主机装配的事件流。subscribe 返回退订函数。 */
export interface TemporaryToolEventSourcePort {
  subscribe(sourceIdentifier: string, listener: (payload: unknown) => void): () => void;
}

/** 时序触发失败的观测记录（失败不得阻塞业务，只能进观测口）。 */
export interface TemporaryToolTriggerFailureEntry {
  readonly toolIdentifier: string;
  readonly event: "on-schedule" | "on-event";
  readonly targetToolName: string;
  readonly errorMessage: string;
  /** onError=fail 的触发器首次失败后停用（不静默重试坏触发器）。 */
  readonly triggerDisabled: boolean;
  readonly occurredAtIso: string;
}

export type TemporaryToolTriggerFailureSink = (
  entry: TemporaryToolTriggerFailureEntry,
) => void;

/**
 * 时序触发**成功结果**的投递记录（2026-12-14 P2）：声明了 delivery 的
 * 触发器成功时经 deliverySink 交给装配层分类投递（user→监控消息存储；
 * agent→回灌 agent 回合）；未声明 delivery 的成功结果保持静默（现状）。
 */
export interface TemporaryToolTriggerDeliveryEntry {
  readonly toolIdentifier: string;
  readonly event: "on-schedule" | "on-event";
  readonly targetToolName: string;
  readonly delivery: TemporaryToolTriggerDelivery;
  readonly outputText: string;
  readonly occurredAtIso: string;
}

export type TemporaryToolTriggerDeliverySink = (
  entry: TemporaryToolTriggerDeliveryEntry,
) => void | Promise<void>;

export interface TemporaryToolTriggerSchedulerOptions {
  /** 已登记的可执行临时工具定义（扫描其中的 on-schedule/on-event 触发器）。 */
  readonly definitions: readonly TemporaryToolDefinition[];
  /** 内层派发：必须回走 PolicyWrapper.execute（时序触发不构成权限绕行）。 */
  readonly dispatchInner: TemporaryToolInnerDispatch;
  /** 定时器端口（可注入假时钟做确定性测试；缺省全局 setInterval/clearInterval）。 */
  readonly setIntervalFn?: (handler: () => void, intervalMilliseconds: number) => unknown;
  readonly clearIntervalFn?: (handle: unknown) => void;
  /** 事件源端口；定义含 on-event 触发器但未装配 ⇒ start 时 fail-closed。 */
  readonly eventSourcePort?: TemporaryToolEventSourcePort;
  /** 失败观测口（可选；未注入 ⇒ 失败只停用/忽略，不上报）。 */
  readonly failureSink?: TemporaryToolTriggerFailureSink;
  /** 成功结果投递口（可选；未注入 ⇒ 声明了 delivery 的触发器登记时即应被装配层拦下）。 */
  readonly deliverySink?: TemporaryToolTriggerDeliverySink;
  readonly nowIso?: () => string;
}

/**
 * 时序触发器渲染：${event} = 载荷整体 JSON；${event.字段} = 载荷顶层字段
 * （缺失即抛 —— 渲染失败与执行失败同路进观测口）。on-schedule 的模板
 * 不含任何引用（登记时已 fail-closed），这里原样返回。
 */
function renderEventTriggerArguments(template: unknown, payload: unknown): unknown {
  if (typeof template === "string") {
    return template.replace(
      /\$\{event(?:\.([a-zA-Z0-9_]+))?\}/g,
      (_match, field: string | undefined) => {
        if (field === undefined) return JSON.stringify(payload ?? null);
        if (payload === null || typeof payload !== "object" || !(field in payload)) {
          throw new DomainError(
            "temp-tool-rule-violation",
            `事件载荷缺少字段: ${field}`,
          );
        }
        const value = (payload as Record<string, unknown>)[field];
        return typeof value === "string" ? value : JSON.stringify(value ?? null);
      },
    );
  }
  if (Array.isArray(template)) {
    return template.map((entry) => renderEventTriggerArguments(entry, payload));
  }
  if (template !== null && typeof template === "object") {
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(([key, value]) => [
        key,
        renderEventTriggerArguments(value, payload),
      ]),
    );
  }
  return template;
}

/**
 * 时序触发器调度器：把 on-schedule（固定间隔）与 on-event（事件源联动）
 * 触发器接到宿主机的时钟与事件流上。语义边界：
 * - 无调用方上下文 ⇒ 失败无人可抛，一律进 failureSink 观测口；
 * - onError=fail 的触发器首次失败即停用（fail-closed：不静默重试坏触发器）；
 * - onError=ignore 的失败记录后继续照常触发；
 * - start 幂等；stop 解除全部定时器与订阅（装配层 shutdown 时调用）。
 */
export class TemporaryToolTriggerScheduler {
  private isRunning = false;
  private readonly timerHandles: unknown[] = [];
  private readonly unsubscribers: Array<() => void> = [];
  /** 已停用触发器的键（onError=fail 首次失败后写入）。 */
  private readonly disabledTriggerKeys = new Set<string>();

  constructor(private readonly options: TemporaryToolTriggerSchedulerOptions) {}

  /** 全部时序触发器（定义扫描的纯函数视图，启动/测试共用）。 */
  static listScheduledTriggers(
    definitions: readonly TemporaryToolDefinition[],
  ): Array<{ readonly definition: TemporaryToolDefinition; readonly trigger: TemporaryToolTrigger; readonly index: number }> {
    const found: Array<{
      readonly definition: TemporaryToolDefinition;
      readonly trigger: TemporaryToolTrigger;
      readonly index: number;
    }> = [];
    for (const definition of definitions) {
      (definition.triggers ?? []).forEach((trigger, index) => {
        if (trigger.event === "on-schedule" || trigger.event === "on-event") {
          found.push({ definition, trigger, index });
        }
      });
    }
    return found;
  }

  start(): void {
    if (this.isRunning) return;
    const scheduled = TemporaryToolTriggerScheduler.listScheduledTriggers(this.options.definitions);
    const eventDriven = scheduled.filter((entry) => entry.trigger.event === "on-event");
    if (eventDriven.length > 0 && this.options.eventSourcePort === undefined) {
      const owners = eventDriven.map((entry) => entry.definition.identifier).join(", ");
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${owners} 声明了 on-event 触发器，但未装配事件源端口`,
      );
    }
    const withDelivery = scheduled.filter((entry) => entry.trigger.delivery !== undefined);
    if (withDelivery.length > 0 && this.options.deliverySink === undefined) {
      const owners = withDelivery.map((entry) => entry.definition.identifier).join(", ");
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${owners} 声明了触发结果投递（delivery），但未装配投递口`,
      );
    }
    this.isRunning = true;
    const setIntervalFn =
      this.options.setIntervalFn ??
      ((handler: () => void, intervalMilliseconds: number) =>
        setInterval(handler, intervalMilliseconds));
    for (const { definition, trigger, index } of scheduled) {
      if (trigger.event === "on-schedule") {
        const handler = () => {
          void this.fire(definition, trigger, index, undefined);
        };
        this.timerHandles.push(setIntervalFn(handler, trigger.intervalMilliseconds!));
        if (trigger.immediate === true) handler();
      } else {
        const unsubscribe = this.options.eventSourcePort!.subscribe(
          trigger.eventSource!,
          (payload) => {
            void this.fire(definition, trigger, index, payload);
          },
        );
        this.unsubscribers.push(unsubscribe);
      }
    }
  }

  stop(): void {
    if (!this.isRunning) return;
    const clearIntervalFn =
      this.options.clearIntervalFn ??
      ((handle: unknown) => clearInterval(handle as Parameters<typeof clearInterval>[0]));
    for (const handle of this.timerHandles.splice(0)) clearIntervalFn(handle);
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    this.isRunning = false;
  }

  private triggerKey(
    definition: TemporaryToolDefinition,
    trigger: TemporaryToolTrigger,
    index: number,
  ): string {
    return `${definition.identifier}::${index}::${trigger.event}::${trigger.toolName}`;
  }

  private async fire(
    definition: TemporaryToolDefinition,
    trigger: TemporaryToolTrigger,
    index: number,
    payload: unknown,
  ): Promise<void> {
    /** stop 后不再触发（真实定时器已清除；手动持有的 handler 引用也不得放行）。 */
    if (!this.isRunning) return;
    const key = this.triggerKey(definition, trigger, index);
    if (this.disabledTriggerKeys.has(key)) return;
    let failureMessage: string | null = null;
    try {
      const rendered = renderEventTriggerArguments(trigger.argumentsTemplate, payload);
      const result = await this.options.dispatchInner(
        trigger.toolName,
        JSON.stringify(rendered),
      );
      if (!result.ok) {
        failureMessage = result.outputText;
      } else if (trigger.delivery !== undefined) {
        /**
         * 成功结果的分类投递（P2）：投递失败按触发器失败同路进观测口
         * （工具成功了但结果没到该到的地方，绝不能静默）。
         */
        if (this.options.deliverySink === undefined) {
          failureMessage = "触发器声明了 delivery，但调度器未装配投递口";
        } else {
          try {
            await this.options.deliverySink({
              toolIdentifier: definition.identifier,
              event: trigger.event as "on-schedule" | "on-event",
              targetToolName: trigger.toolName,
              delivery: trigger.delivery,
              outputText: result.outputText,
              occurredAtIso: (this.options.nowIso ?? (() => new Date().toISOString()))(),
            });
          } catch (deliveryError) {
            failureMessage =
              "投递失败：" +
              (deliveryError instanceof Error ? deliveryError.message : String(deliveryError));
          }
        }
      }
    } catch (error) {
      failureMessage = error instanceof Error ? error.message : String(error);
    }
    if (failureMessage === null) return;
    const disabled = trigger.onError === "fail";
    if (disabled) this.disabledTriggerKeys.add(key);
    this.options.failureSink?.({
      toolIdentifier: definition.identifier,
      event: trigger.event as "on-schedule" | "on-event",
      targetToolName: trigger.toolName,
      errorMessage: failureMessage,
      triggerDisabled: disabled,
      occurredAtIso: (this.options.nowIso ?? (() => new Date().toISOString()))(),
    });
  }
}

