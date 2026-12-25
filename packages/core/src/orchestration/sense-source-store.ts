/**
 * 感知订阅持久化存储（Sense Source 一期，2026-12-25）。
 *
 * - 文件：`<stateDirectory>/sense-subscriptions.json`，`schemaVersion: 1`。
 * - 写入：同文件进程内 Promise 队列串行化「读→改→写」+ `writeAtomicJson` 原子替换，
 *   写入前把主文件复制为 `.bak` 供损坏恢复。
 * - 读取：主文件损坏时尝试 `.bak` 恢复（`readJsonWithBackupRecovery`），均失败抛
 *   `DomainError("sense-store-corrupted")`（fail-closed，绝不静默清空订阅重来）。
 */
import path from "node:path";

import { DomainError } from "../core/errors.js";
import {
  backupExistingFile,
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";

export const SENSE_SUBSCRIPTION_SCHEMA_VERSION = 1;

export type SenseDeliveryMode = "turn" | "bubble" | "agent";
export type SenseSubscriptionStatus = "active" | "paused";

export const SENSE_DELIVERY_MODES: readonly SenseDeliveryMode[] = ["turn", "bubble", "agent"];

export interface SenseLatestObservation {
  readonly rawValue: string;
  readonly formattedText: string;
  readonly observedAtIso: string;
}

export interface SenseSubscription {
  readonly subscriptionId: string;
  readonly sourceId: string;
  /** 订阅者身份：由工具 harness / 调用方上下文注入，模型参数不可指定。 */
  readonly subscriberAgentInstanceId: string;
  readonly projectIdentifier: string;
  readonly formatTemplate: string;
  readonly intervalSeconds: number;
  /** 新鲜度阈值（秒）；超过则注入块标注「最后更新于…」。 */
  readonly staleAfterSeconds?: number;
  readonly deliveryMode: SenseDeliveryMode;
  /** 数字越大优先级越高（随回合注入超预算时高优先级先保留）。 */
  readonly priority: number;
  /** 二期预留：异常条件注入条件表达式。一期恒 undefined（出现非空值即拒绝）。 */
  readonly condition?: undefined;
  readonly status: SenseSubscriptionStatus;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly nextDueAtIso: string;
  /** 单调递增观测序号：用于气泡/agent 回灌幂等键，跨重启不重复投递同一观测。 */
  readonly observationSequence: number;
  readonly latestObservation: SenseLatestObservation | null;
  readonly lastError: string | null;
  readonly label?: string;
}

const storeWriteQueues = new Map<string, Promise<unknown>>();

function enqueueStoreTask<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const previous = storeWriteQueues.get(filePath) ?? Promise.resolve();
  const next = previous.then(task, task);
  storeWriteQueues.set(
    filePath,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

function isValidObservation(value: unknown): value is SenseLatestObservation {
  if (value === null) return false;
  const entry = value as Partial<SenseLatestObservation>;
  return (
    typeof entry.rawValue === "string" &&
    typeof entry.formattedText === "string" &&
    typeof entry.observedAtIso === "string" &&
    Number.isFinite(Date.parse(entry.observedAtIso))
  );
}

function parseSubscription(value: unknown): SenseSubscription {
  if (value === null || typeof value !== "object") {
    throw new DomainError("sense-store-corrupted", "订阅条目不是对象");
  }
  const entry = value as Partial<SenseSubscription> & { condition?: unknown };
  if (
    typeof entry.subscriptionId !== "string" ||
    entry.subscriptionId === "" ||
    typeof entry.sourceId !== "string" ||
    entry.sourceId === "" ||
    typeof entry.subscriberAgentInstanceId !== "string" ||
    entry.subscriberAgentInstanceId === "" ||
    typeof entry.projectIdentifier !== "string" ||
    entry.projectIdentifier === "" ||
    typeof entry.formatTemplate !== "string" ||
    entry.formatTemplate === "" ||
    typeof entry.intervalSeconds !== "number" ||
    !Number.isFinite(entry.intervalSeconds) ||
    entry.intervalSeconds < 1 ||
    typeof entry.deliveryMode !== "string" ||
    !SENSE_DELIVERY_MODES.includes(entry.deliveryMode as SenseDeliveryMode) ||
    typeof entry.priority !== "number" ||
    !Number.isFinite(entry.priority) ||
    (entry.status !== "active" && entry.status !== "paused") ||
    typeof entry.createdAtIso !== "string" ||
    !Number.isFinite(Date.parse(entry.createdAtIso)) ||
    typeof entry.updatedAtIso !== "string" ||
    !Number.isFinite(Date.parse(entry.updatedAtIso)) ||
    typeof entry.nextDueAtIso !== "string" ||
    !Number.isFinite(Date.parse(entry.nextDueAtIso)) ||
    typeof entry.observationSequence !== "number" ||
    !Number.isInteger(entry.observationSequence) ||
    (entry.latestObservation !== null && !isValidObservation(entry.latestObservation)) ||
    (entry.lastError !== null && typeof entry.lastError !== "string")
  ) {
    throw new DomainError("sense-store-corrupted", "订阅条目字段非法");
  }
  if (entry.condition !== undefined && entry.condition !== null) {
    throw new DomainError(
      "sense-store-corrupted",
      "一期订阅 condition 必须为 undefined/null（条件注入属二期预留）",
    );
  }
  if (entry.staleAfterSeconds !== undefined) {
    if (
      typeof entry.staleAfterSeconds !== "number" ||
      !Number.isFinite(entry.staleAfterSeconds) ||
      entry.staleAfterSeconds < 1
    ) {
      throw new DomainError("sense-store-corrupted", "staleAfterSeconds 非法");
    }
  }
  const normalized: Record<string, unknown> = {
    ...entry,
    latestObservation: entry.latestObservation ?? null,
  };
  delete normalized["condition"];
  return normalized as unknown as SenseSubscription;
}

export class SenseSubscriptionStore {
  private readonly filePath: string;

  constructor(options: { readonly stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "sense-subscriptions.json");
  }

  private async readAllUnlocked(): Promise<SenseSubscription[]> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      if (error instanceof DomainError && error.errorCode === "sense-store-corrupted") throw error;
      throw new DomainError(
        "sense-store-corrupted",
        `感知订阅文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return [];
    const document = recovery.content as {
      schemaVersion?: unknown;
      subscriptions?: unknown;
    };
    if (
      document === null ||
      typeof document !== "object" ||
      document.schemaVersion !== SENSE_SUBSCRIPTION_SCHEMA_VERSION ||
      !Array.isArray(document.subscriptions)
    ) {
      throw new DomainError("sense-store-corrupted", "感知订阅文件结构或 schemaVersion 非法");
    }
    return document.subscriptions.map(parseSubscription);
  }

  private async writeAllUnlocked(subscriptions: readonly SenseSubscription[]): Promise<void> {
    await backupExistingFile(this.filePath, this.filePath + ".bak");
    await writeAtomicJson(this.filePath, {
      schemaVersion: SENSE_SUBSCRIPTION_SCHEMA_VERSION,
      subscriptions,
    });
  }

  async list(): Promise<SenseSubscription[]> {
    return enqueueStoreTask(this.filePath, () => this.readAllUnlocked());
  }

  /** 原子插入（同 subscriptionId 已存在抛 conflict，不覆盖）。 */
  async insert(subscription: SenseSubscription): Promise<void> {
    await enqueueStoreTask(this.filePath, async () => {
      const all = await this.readAllUnlocked();
      if (all.some((entry) => entry.subscriptionId === subscription.subscriptionId)) {
        throw new DomainError("sense-subscription-conflict", "订阅标识已存在");
      }
      await this.writeAllUnlocked([...all, subscription]);
    });
  }

  /** 原子替换单条（按 expected 存在性匹配；mutate 返回 null 表示删除该条）。 */
  async mutateById(
    subscriptionId: string,
    mutate: (existing: SenseSubscription) => SenseSubscription | null,
  ): Promise<SenseSubscription | null> {
    return await enqueueStoreTask(this.filePath, async () => {
      const all = await this.readAllUnlocked();
      const index = all.findIndex((entry) => entry.subscriptionId === subscriptionId);
      if (index < 0) return null;
      const nextEntry = mutate(all[index] as SenseSubscription);
      const nextAll =
        nextEntry === null
          ? all.filter((_, position) => position !== index)
          : all.map((entry, position) => (position === index ? nextEntry : entry));
      await this.writeAllUnlocked(nextAll);
      return nextEntry;
    });
  }
}
