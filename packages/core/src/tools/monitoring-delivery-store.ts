/**
 * 监控投递存储（2026-12-14，气泡内容规范 P2/P3）：
 *
 * 时序触发器（on-schedule / on-event）结果的分类出口——
 * - MonitoringMessageStore：声明了 delivery.mode="user" 的触发器**成功结果**，
 *   面向用户的监控消息（项目相关）；由呈现层（GUI）幂等投影成会话气泡，
 *   气泡带来源小标（来自监控：…）。
 * - MonitoringAlertStore：触发器失败 / 被停用 / agent 投递桥未装配等**软件端告警**，
 *   只进待处理中心，绝不成气泡；支持「标记已处理」。
 *
 * 两个文件都在软件自有状态目录（stateDirectory）下，原子写、损坏 fail-closed。
 */
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { readJsonWithBackupRecovery, writeAtomicJson } from "../infra/atomic-json.js";

/**
 * 进程内按文件串行化读改写：触发器并发派发（fire 不串行）时两个 append
 * 会同时读到旧快照再各自原子写，后写覆盖先写丢记录。读→改→写整体进队列。
 */
const fileWriteQueues = new Map<string, Promise<void>>();

function enqueueFileWrite(filePath: string, task: () => Promise<void>): Promise<void> {
  const queued = (fileWriteQueues.get(filePath) ?? Promise.resolve()).then(task, task);
  fileWriteQueues.set(filePath, queued);
  return queued;
}

/* ──────────────────── 用户向监控消息（→ 会话气泡） ──────────────────── */

export interface MonitoringMessageRecord {
  readonly messageIdentifier: string;
  readonly projectIdentifier: string;
  /** 来源临时工具标识（注册监控脚本的工具）。 */
  readonly sourceToolIdentifier: string;
  readonly triggerEvent: "on-schedule" | "on-event";
  /** 来源标注（缺省由写入方回退为工具标识）；气泡上「来自监控：…」用它。 */
  readonly label: string;
  readonly text: string;
  readonly occurredAtIso: string;
}

export class MonitoringMessageStore {
  private readonly filePath: string;

  constructor(options: { readonly stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "monitoring-messages.json");
  }

  private async readEntries(): Promise<MonitoringMessageRecord[]> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "monitoring-store-corrupted",
        `监控消息文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return [];
    const parsed = recovery.content as { schemaVersion?: unknown; messages?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.messages)) {
      throw new DomainError("monitoring-store-corrupted", "监控消息文件结构非法");
    }
    for (const entry of parsed.messages as Array<Partial<MonitoringMessageRecord>>) {
      if (
        typeof entry.messageIdentifier !== "string" ||
        typeof entry.projectIdentifier !== "string" ||
        typeof entry.sourceToolIdentifier !== "string" ||
        (entry.triggerEvent !== "on-schedule" && entry.triggerEvent !== "on-event") ||
        typeof entry.label !== "string" ||
        typeof entry.text !== "string" ||
        typeof entry.occurredAtIso !== "string"
      ) {
        throw new DomainError("monitoring-store-corrupted", "监控消息条目非法");
      }
    }
    return parsed.messages as MonitoringMessageRecord[];
  }

  async listForProject(projectIdentifier: string): Promise<MonitoringMessageRecord[]> {
    const entries = await this.readEntries();
    return entries.filter((entry) => entry.projectIdentifier === projectIdentifier);
  }

  /** 追加一条；messageIdentifier 由写入方给定（触发器侧幂等键）。 */
  async append(entry: MonitoringMessageRecord): Promise<void> {
    await enqueueFileWrite(this.filePath, async () => {
      const entries = await this.readEntries();
      if (entries.some((existing) => existing.messageIdentifier === entry.messageIdentifier)) {
        return;
      }
      await writeAtomicJson(this.filePath, {
        schemaVersion: 1,
        messages: [...entries, entry],
      });
    });
  }
}

/* ──────────────────── 软件端告警（→ 待处理中心，绝不成气泡） ──────────────────── */

export interface MonitoringAlertRecord {
  readonly alertIdentifier: string;
  readonly sourceToolIdentifier: string;
  readonly triggerEvent: "on-schedule" | "on-event";
  readonly targetToolName: string;
  readonly errorMessage: string;
  /** onError=fail 的触发器首次失败后停用（不静默重试坏触发器）。 */
  readonly triggerDisabled: boolean;
  readonly occurredAtIso: string;
  readonly resolvedAtIso: string | null;
  readonly resolutionNote: string | null;
}

export class MonitoringAlertStore {
  private readonly filePath: string;

  constructor(options: { readonly stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "monitoring-alerts.json");
  }

  private async readEntries(): Promise<MonitoringAlertRecord[]> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "monitoring-store-corrupted",
        `监控告警文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return [];
    const parsed = recovery.content as { schemaVersion?: unknown; alerts?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.alerts)) {
      throw new DomainError("monitoring-store-corrupted", "监控告警文件结构非法");
    }
    for (const entry of parsed.alerts as Array<Partial<MonitoringAlertRecord>>) {
      if (
        typeof entry.alertIdentifier !== "string" ||
        typeof entry.sourceToolIdentifier !== "string" ||
        (entry.triggerEvent !== "on-schedule" && entry.triggerEvent !== "on-event") ||
        typeof entry.targetToolName !== "string" ||
        typeof entry.errorMessage !== "string" ||
        typeof entry.triggerDisabled !== "boolean" ||
        typeof entry.occurredAtIso !== "string" ||
        (entry.resolvedAtIso !== null && typeof entry.resolvedAtIso !== "string") ||
        (entry.resolutionNote !== null && typeof entry.resolutionNote !== "string")
      ) {
        throw new DomainError("monitoring-store-corrupted", "监控告警条目非法");
      }
    }
    return parsed.alerts as MonitoringAlertRecord[];
  }

  private async writeEntries(entries: MonitoringAlertRecord[]): Promise<void> {
    await writeAtomicJson(this.filePath, { schemaVersion: 1, alerts: entries });
  }

  /** 未处理告警（待处理中心「软件告警」区块数据源）。 */
  async listPending(): Promise<MonitoringAlertRecord[]> {
    const entries = await this.readEntries();
    return entries
      .filter((entry) => entry.resolvedAtIso === null)
      .sort((left, right) => right.occurredAtIso.localeCompare(left.occurredAtIso));
  }

  async append(
    entry: Omit<MonitoringAlertRecord, "resolvedAtIso" | "resolutionNote">,
  ): Promise<void> {
    await enqueueFileWrite(this.filePath, async () => {
      const entries = await this.readEntries();
      if (entries.some((existing) => existing.alertIdentifier === entry.alertIdentifier)) {
        return;
      }
      await this.writeEntries([
        ...entries,
        { ...entry, resolvedAtIso: null, resolutionNote: null },
      ]);
    });
  }

  /** 只允许「标记已处理」这一种写操作；备注必填。 */
  async markResolved(input: {
    readonly alertIdentifier: string;
    readonly resolutionNote: string;
    readonly resolvedAtIso?: string;
  }): Promise<{ readonly updated: boolean }> {
    if (input.resolutionNote.trim() === "") {
      throw new DomainError("monitoring-alert-resolve-rejected", "处理备注不能为空。");
    }
    let updated = false;
    await enqueueFileWrite(this.filePath, async () => {
      const entries = await this.readEntries();
      const target = entries.find(
        (entry) => entry.alertIdentifier === input.alertIdentifier && entry.resolvedAtIso === null,
      );
      if (target === undefined) return;
      await this.writeEntries(
        entries.map((entry) =>
          entry === target
            ? {
                ...entry,
                resolvedAtIso: input.resolvedAtIso ?? new Date().toISOString(),
                resolutionNote: input.resolutionNote,
              }
            : entry,
        ),
      );
      updated = true;
    });
    return { updated };
  }
}
