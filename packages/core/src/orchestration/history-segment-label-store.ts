/**
 * W3 / 用户决策（2026-12-01）：**段落标签持久化**。
 *
 * 召回需要"哪些段落带哪些标签"，且**只召回本 Agent** 的段落 ⇒ 标签必须按 Agent 隔离落盘。
 *
 * 设计要点（与其它 store 保持一致）：
 * - JSONL 追加 + 串行队列（并发不丢）；
 * - 同 `(agentInstanceIdentifier, segmentIdentifier)` **幂等**（覆盖为最新一次标签结果）；
 * - 读坏文件 ⇒ 明确报错，**不静默当空表**；
 * - 缺 `agentInstanceIdentifier` 的记录视为损坏（防止跨 Agent 串味）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import type {
  HistorySegmentLabel,
  HistorySegmentLabels,
} from "./history-segment-labeler.js";

export interface StoredSegmentLabels {
  readonly agentInstanceIdentifier: string;
  readonly segmentIdentifier: string;
  readonly labels: ReadonlyArray<HistorySegmentLabel>;
  readonly isDirectionDetermining: boolean;
  readonly rationale: ReadonlyArray<string>;
  readonly recordedAtIso: string;
}

interface StoredLine {
  readonly agentInstanceIdentifier: string;
  readonly labels: StoredSegmentLabels;
}

function keyOf(agentInstanceIdentifier: string, segmentIdentifier: string): string {
  return `${agentInstanceIdentifier}::${segmentIdentifier}`;
}

export class HistorySegmentLabelStore {
  private readonly filePath: string;
  private loadPromise: Promise<void> | null = null;
  private readonly entries = new Map<string, StoredSegmentLabels>();
  private serialQueue: Promise<unknown> = Promise.resolve();

  constructor(input: { readonly stateDirectory: string }) {
    this.filePath = path.join(input.stateDirectory, "history-labels", "segments.jsonl");
  }

  async upsert(input: {
    readonly agentInstanceIdentifier: string;
    readonly labels: HistorySegmentLabels;
    readonly recordedAtIso: string;
  }): Promise<{ readonly upserted: boolean }> {
    const agent = input.agentInstanceIdentifier.trim();
    if (agent === "" || input.labels.segmentIdentifier.trim() === "") {
      throw new DomainError(
        "history-label-invalid",
        "段落标签缺少 Agent 或段落标识（拒绝写盘）。",
      );
    }
    return this.enqueue(async () => {
      await this.ensureLoaded();
      const record: StoredSegmentLabels = {
        agentInstanceIdentifier: agent,
        segmentIdentifier: input.labels.segmentIdentifier,
        labels: [...input.labels.labels],
        isDirectionDetermining: input.labels.isDirectionDetermining,
        rationale: [...input.labels.rationale],
        recordedAtIso: input.recordedAtIso,
      };
      this.entries.set(keyOf(agent, record.segmentIdentifier), record);
      await this.appendLine({ agentInstanceIdentifier: agent, labels: record });
      return { upserted: true };
    });
  }

  /** 只返回某个 Agent 的段落（召回侧强制按 Agent 隔离）。 */
  async listForAgent(agentInstanceIdentifier: string): Promise<ReadonlyArray<StoredSegmentLabels>> {
    const agent = agentInstanceIdentifier.trim();
    return this.enqueue(async () => {
      await this.ensureLoaded();
      return [...this.entries.values()].filter(
        (record) => record.agentInstanceIdentifier === agent,
      );
    });
  }

  async listAll(): Promise<ReadonlyArray<StoredSegmentLabels>> {
    return this.enqueue(async () => {
      await this.ensureLoaded();
      return [...this.entries.values()];
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.serialQueue.then(operation, operation);
    this.serialQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loadPromise === null) {
      this.loadPromise = (async () => {
        let raw: string;
        try {
          raw = await fs.readFile(this.filePath, "utf8");
        } catch (error) {
          if ((error as { code?: string }).code === "ENOENT") return;
          throw new DomainError(
            "history-label-store-unreadable",
            `段落标签存储不可读（fail-closed）：${String(error)}`,
          );
        }
        for (const line of raw.split("\n")) {
          const trimmed = line.trim();
          if (trimmed === "") continue;
          let parsed: StoredLine;
          try {
            parsed = JSON.parse(trimmed) as StoredLine;
          } catch {
            throw new DomainError(
              "history-label-store-corrupted",
              "段落标签存储包含无法解析的行（fail-closed）。",
            );
          }
          if (
            typeof parsed?.agentInstanceIdentifier !== "string" ||
            parsed.agentInstanceIdentifier.trim() === "" ||
            typeof parsed?.labels?.segmentIdentifier !== "string"
          ) {
            throw new DomainError(
              "history-label-store-corrupted",
              "段落标签存储条目缺少 Agent 或段落标识（fail-closed，拒绝跨 Agent 串味）。",
            );
          }
          this.entries.set(
            keyOf(parsed.agentInstanceIdentifier, parsed.labels.segmentIdentifier),
            parsed.labels,
          );
        }
      })();
    }
    return this.loadPromise;
  }

  private async appendLine(line: StoredLine): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.appendFile(this.filePath, JSON.stringify(line) + "\n", "utf8");
  }
}
