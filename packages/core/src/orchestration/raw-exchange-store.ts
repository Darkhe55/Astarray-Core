/**
 * astarray-dev 第一功能的数据层：**原始请求/返回日志**的落盘与有界保留。
 *
 * 口径（与 `run-history` / `diagnostic-event-store` 一致）：
 * - 一天一个 JSONL 文件：`<state>/devtools/raw-exchanges/raw-exchange-YYYY-MM-DD.jsonl`；
 * - 追加写、按天分片，行内是一条 `RawExchangeRecord`（含完整提示词与模型原文）；
 * - **有界保留**：默认 14 天 / 256MB，先按时间删旧文件，再按总量删最旧；
 * - 写盘串行排队、失败静默：诊断采集不能成为模型请求的单点故障。
 *
 * 注意：本文件含完整提示词与工具结果，属于本机诊断数据，**不得**随公开导出外传。
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type {
  RawExchangeRecord,
  RawExchangeSink,
} from "../runtime/raw-exchange-journal.js";

/** 原始请求/返回日志目录（唯一路径口径）。 */
export function resolveRawExchangeDirectory(baseDirectory: string): string {
  return path.join(baseDirectory, "devtools", "raw-exchanges");
}

/** 一天一个文件（UTC 日期，跨时区也稳定）。 */
export function resolveRawExchangeFilePath(
  baseDirectory: string,
  completedAtIso: string,
): string {
  const dateText = /^\d{4}-\d{2}-\d{2}/u.test(completedAtIso)
    ? completedAtIso.slice(0, 10)
    : "unknown-date";
  return path.join(
    resolveRawExchangeDirectory(baseDirectory),
    `raw-exchange-${dateText}.jsonl`,
  );
}

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_APPEND_COUNT = 100;

export interface RawExchangeStoreOptions {
  readonly baseDirectory: string;
  /** 保留天数（缺省 14；`ASTARRAY_RAW_EXCHANGE_RETENTION_DAYS` 可覆盖）。 */
  readonly retentionDays?: number;
  /** 全部文件总量上限（缺省 256MB）。 */
  readonly maximumTotalBytes?: number;
}

function readPositiveInteger(
  rawValue: string | undefined,
  fallback: number,
): number {
  if (rawValue === undefined) {
    return fallback;
  }
  const parsed = Number.parseInt(rawValue, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * 原始请求/返回日志存储。
 *
 * 只负责追加与保留；读取由开发者工具按 JSONL 解析（坏行跳过，不伪装完整）。
 */
export class RawExchangeStore {
  private readonly baseDirectory: string;
  private readonly directoryPath: string;
  private readonly retentionDays: number;
  private readonly maximumTotalBytes: number;
  private appendQueue: Promise<void> = Promise.resolve();
  private appendCountSincePrune = 0;
  private hasPreparedDirectory = false;

  constructor(options: RawExchangeStoreOptions) {
    this.baseDirectory = options.baseDirectory;
    this.directoryPath = resolveRawExchangeDirectory(options.baseDirectory);
    this.retentionDays =
      options.retentionDays ??
      readPositiveInteger(
        process.env["ASTARRAY_RAW_EXCHANGE_RETENTION_DAYS"],
        14,
      );
    this.maximumTotalBytes = options.maximumTotalBytes ?? 256 * 1024 * 1024;
  }

  /** 追加一条记录（立即返回；写盘在内部串行队列中完成）。 */
  append(record: RawExchangeRecord): void {
    this.appendQueue = this.appendQueue
      .then(() => this.appendNow(record))
      .catch(() => undefined);
  }

  /** 等待当前排队写入完成（测试/退出前使用）。 */
  async flush(): Promise<void> {
    await this.appendQueue;
  }

  /** 列出已有的日志文件（按文件名升序，旧 → 新）。 */
  async listFiles(): Promise<string[]> {
    try {
      const entries = await fs.readdir(this.directoryPath, {
        withFileTypes: true,
      });
      return entries
        .filter(
          (entry) =>
            entry.isFile() &&
            entry.name.startsWith("raw-exchange-") &&
            entry.name.endsWith(".jsonl"),
        )
        .map((entry) => path.join(this.directoryPath, entry.name))
        .sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }

  /**
   * 读取全部记录（坏行跳过并计数）。
   *
   * 供开发者工具或测试使用；生产请求路径不使用本方法。
   */
  async readAll(): Promise<{
    readonly records: RawExchangeRecord[];
    readonly discardedLineCount: number;
  }> {
    const records: RawExchangeRecord[] = [];
    let discardedLineCount = 0;
    for (const filePath of await this.listFiles()) {
      let rawText: string;
      try {
        rawText = await fs.readFile(filePath, "utf8");
      } catch {
        continue;
      }
      for (const line of rawText.split("\n")) {
        const trimmed = line.trim();
        if (trimmed === "") {
          continue;
        }
        try {
          const parsed = JSON.parse(trimmed) as RawExchangeRecord;
          if (
            parsed.schemaVersion === 1 &&
            typeof parsed.exchangeIdentifier === "string" &&
            typeof parsed.requestBodyJson === "string"
          ) {
            records.push(parsed);
          } else {
            discardedLineCount += 1;
          }
        } catch {
          discardedLineCount += 1;
        }
      }
    }
    records.sort((left, right) =>
      left.startedAtIso.localeCompare(right.startedAtIso),
    );
    return { records, discardedLineCount };
  }

  private async appendNow(record: RawExchangeRecord): Promise<void> {
    try {
      if (!this.hasPreparedDirectory) {
        await fs.mkdir(this.directoryPath, { recursive: true });
        this.hasPreparedDirectory = true;
      }
      await fs.appendFile(
        resolveRawExchangeFilePath(this.baseDirectory, record.completedAtIso),
        JSON.stringify(record) + "\n",
        "utf8",
      );
      this.appendCountSincePrune += 1;
      if (
        this.appendCountSincePrune === 1 ||
        this.appendCountSincePrune >= PRUNE_INTERVAL_APPEND_COUNT
      ) {
        if (this.appendCountSincePrune >= PRUNE_INTERVAL_APPEND_COUNT) {
          this.appendCountSincePrune = 0;
        }
        void this.prune();
      }
    } catch {
      // 采集失败不影响业务；下一次追加再重试目录准备。
      this.hasPreparedDirectory = false;
    }
  }

  /** 按时间与总量裁剪旧文件（尽力而为）。 */
  async prune(): Promise<void> {
    try {
      const entries = await fs.readdir(this.directoryPath, {
        withFileTypes: true,
      });
      const files: Array<{
        filePath: string;
        modifiedAtMilliseconds: number;
        byteCount: number;
      }> = [];
      for (const entry of entries) {
        if (
          !entry.isFile() ||
          !entry.name.startsWith("raw-exchange-") ||
          !entry.name.endsWith(".jsonl")
        ) {
          continue;
        }
        const filePath = path.join(this.directoryPath, entry.name);
        const stats = await fs.stat(filePath).catch(() => null);
        if (stats === null) {
          continue;
        }
        files.push({
          filePath,
          modifiedAtMilliseconds: stats.mtimeMs,
          byteCount: stats.size,
        });
      }
      files.sort(
        (left, right) =>
          left.modifiedAtMilliseconds - right.modifiedAtMilliseconds,
      );
      const expireBeforeMilliseconds =
        Date.now() - this.retentionDays * DAY_MILLISECONDS;
      let totalBytes = files.reduce(
        (total, file) => total + file.byteCount,
        0,
      );
      for (const file of files) {
        const isExpired =
          file.modifiedAtMilliseconds < expireBeforeMilliseconds;
        const isOverLimit = totalBytes > this.maximumTotalBytes;
        if (!isExpired && !isOverLimit) {
          continue;
        }
        await fs.rm(file.filePath, { force: true }).catch(() => undefined);
        totalBytes -= file.byteCount;
      }
    } catch {
      // 裁剪失败不改变当前写入结果。
    }
  }
}

/** 把存储适配成运行时接收方。 */
export function createRawExchangeSink(store: RawExchangeStore): RawExchangeSink {
  return (record) => {
    store.append(record);
  };
}
