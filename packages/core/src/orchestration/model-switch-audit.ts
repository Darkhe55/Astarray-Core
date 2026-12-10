/**
 * ADR-0026 §5/§6（2026-12-11，第 9 轮）：**模型切换审计与有界 fallback**。
 *
 * 每次模型切换写 `AGENT_MODEL_SWITCH_V1` 事件（切换前后模型/原因/次数）；
 * 每任务切换次数有界（超过上限拒绝，不无限回退）；审计文件损坏行拒绝静默。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { DomainError } from "../core/errors.js";

/** 每任务允许的最大模型切换次数（有界 fallback）。 */
export const MAX_MODEL_SWITCHES_PER_MISSION = 3;

export const MODEL_SWITCH_AUDIT_EVENT = "AGENT_MODEL_SWITCH_V1";

export interface ModelSwitchAuditEntry {
  readonly schemaVersion: 1;
  /** 事件名（固定 AGENT_MODEL_SWITCH_V1；审计消费者据此识别）。 */
  readonly event: typeof MODEL_SWITCH_AUDIT_EVENT;
  readonly switchIdentifier: string;
  readonly missionId: string;
  readonly agentInstanceId: string | null;
  readonly purposeId: string;
  readonly fromModelProfileId: string;
  readonly toModelProfileId: string;
  readonly reason: string;
  /** 本任务累计切换次数（1-based；有界）。 */
  readonly switchCount: number;
  readonly recordedAtIso: string;
}

export interface ModelSwitchAuditStoreOptions {
  readonly baseDirectory: string;
}

/** 校验切换预算：达到上限即拒绝（fail-closed，不无限回退）。 */
export function assertSwitchBudget(switchCount: number): void {
  if (switchCount >= MAX_MODEL_SWITCHES_PER_MISSION) {
    throw new DomainError(
      "model-switch-budget-exhausted",
      `模型切换已达上限（${MAX_MODEL_SWITCHES_PER_MISSION} 次/任务）；不再回退。`,
    );
  }
}

export class ModelSwitchAuditStore {
  private readonly filePath: string;

  constructor(options: ModelSwitchAuditStoreOptions) {
    this.filePath = path.join(
      options.baseDirectory,
      "model-selection",
      "model-switch-audit.jsonl",
    );
  }

  async append(
    entry: Omit<ModelSwitchAuditEntry, "schemaVersion" | "event">,
  ): Promise<ModelSwitchAuditEntry> {
    const record: ModelSwitchAuditEntry = {
      ...entry,
      schemaVersion: 1,
      event: MODEL_SWITCH_AUDIT_EVENT,
    };
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.appendFile(this.filePath, JSON.stringify(record) + "\n", "utf8");
    return record;
  }

  async list(): Promise<ModelSwitchAuditEntry[]> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new DomainError(
        "journal-corrupted",
        "模型切换审计不可读：" + (error instanceof Error ? error.message : String(error)),
      );
    }
    const entries: ModelSwitchAuditEntry[] = [];
    for (const line of raw.split("\n")) {
      if (line.trim() === "") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        throw new DomainError(
          "journal-corrupted",
          "模型切换审计存在损坏行（拒绝静默跳过）：" + line.slice(0, 80),
        );
      }
      const record = parsed as Partial<ModelSwitchAuditEntry>;
      if (
        record === null ||
        typeof record !== "object" ||
        record.schemaVersion !== 1 ||
        record.event !== MODEL_SWITCH_AUDIT_EVENT ||
        typeof record.switchIdentifier !== "string" ||
        typeof record.missionId !== "string"
      ) {
        throw new DomainError("journal-corrupted", "模型切换审计行结构不合法（拒绝覆盖）。");
      }
      entries.push(record as ModelSwitchAuditEntry);
    }
    return entries;
  }

  async countForMission(missionId: string): Promise<number> {
    const entries = await this.list();
    return entries.filter((entry) => entry.missionId === missionId).length;
  }
}
