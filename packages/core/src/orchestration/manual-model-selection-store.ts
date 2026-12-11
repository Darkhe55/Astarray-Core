/**
 * ADR-0026 §5（2026-12-12）：**「每次手选」的一次性通道**。
 *
 * 用途策略为 `manual-each-run` 时，运行时不得替用户猜模型；但用户必须能在**本次运行**
 * 开始前显式选一个。控制面（GUI/TUI）在提交前登记一条手选记录，运行时在
 * `missionRuntimePreparer` 里**先取走**（consume）再使用：
 * - 记录按**具体 Agent 实例**归档（Agent 实例本身归属唯一项目，无需再按项目分桶，
 *   避免登记侧与运行时侧项目标识口径不一致导致取不到）；同一 Agent 重复登记覆盖旧值；
 * - `consume` 读出即删除 ⇒ 一次性，绝不会残留到下一次运行（每次运行都要重新选）；
 * - 记录是否在允许列表内由运行时按**当前**候选集复核（策略/目录变化即失效）；
 * - 文件或备份均损坏 ⇒ 抛 `journal-corrupted`（fail-closed，不静默当"未选择"）。
 */
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { AsyncMutex } from "../infra/async-mutex.js";
import {
  backupExistingFile,
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";

export const MANUAL_MODEL_SELECTION_SCHEMA_VERSION = 1;

export interface ManualModelSelectionRecord {
  /** 项目标识（空串 = 未限定项目）。 */
  readonly projectIdentifier: string;
  /** 具体 Agent 实例标识（手选作用于该 Agent 的下一次运行）。 */
  readonly agentInstanceId: string;
  /** 用户本次选中的模型（公开模型标识）。 */
  readonly modelProfileId: string;
  readonly recordedAtIso: string;
}

export interface ManualModelSelectionDocument {
  readonly schemaVersion: typeof MANUAL_MODEL_SELECTION_SCHEMA_VERSION;
  readonly revision: number;
  readonly selections: Readonly<Record<string, ManualModelSelectionRecord>>;
}

export interface ManualModelSelectionStoreOptions {
  readonly baseDirectory: string;
  readonly nowMilliseconds?: () => number;
}

/** 归档键：具体 Agent 实例标识（手选作用于该 Agent 的下一次运行）。 */
function selectionKey(agentInstanceId: string): string {
  return agentInstanceId.trim();
}

function emptyDocument(): ManualModelSelectionDocument {
  return {
    schemaVersion: MANUAL_MODEL_SELECTION_SCHEMA_VERSION,
    revision: 0,
    selections: {},
  };
}

function assertValidSelectionInput(input: {
  agentInstanceId: string;
  modelProfileId: string;
}): void {
  if (input.agentInstanceId.trim() === "" || input.modelProfileId.trim() === "") {
    throw new DomainError(
      "invalid-task-chain",
      "手选模型需要具体的 Agent 标识与模型标识（不能为空）。",
    );
  }
}

export class ManualModelSelectionStore {
  private readonly filePath: string;
  private readonly backupFilePath: string;
  private readonly nowMilliseconds: () => number;
  private readonly lock = new AsyncMutex();

  constructor(options: ManualModelSelectionStoreOptions) {
    const directory = path.join(options.baseDirectory, "model-selection");
    this.filePath = path.join(directory, "manual-model-selections.json");
    this.backupFilePath = this.filePath + ".bak";
    this.nowMilliseconds = options.nowMilliseconds ?? (() => Date.now());
  }

  async read(): Promise<ManualModelSelectionDocument> {
    const recovery = await readJsonWithBackupRecovery(
      this.filePath,
      this.backupFilePath,
    );
    if (recovery === null) return emptyDocument();
    const content = recovery.content as Partial<ManualModelSelectionDocument> | null;
    if (
      content === null ||
      typeof content !== "object" ||
      content.schemaVersion !== MANUAL_MODEL_SELECTION_SCHEMA_VERSION ||
      typeof content.revision !== "number" ||
      typeof content.selections !== "object" ||
      content.selections === null
    ) {
      throw new DomainError(
        "journal-corrupted",
        "手选模型记录文件结构不合法（拒绝静默当空/覆盖）。",
      );
    }
    return {
      schemaVersion: MANUAL_MODEL_SELECTION_SCHEMA_VERSION,
      revision: content.revision,
      selections: content.selections,
    };
  }

  /** 登记本次手选（同一项目 + 同一 Agent 覆盖旧值）。 */
  async record(input: {
    readonly projectIdentifier: string | null;
    readonly agentInstanceId: string;
    readonly modelProfileId: string;
  }): Promise<ManualModelSelectionRecord> {
    assertValidSelectionInput(input);
    const record: ManualModelSelectionRecord = {
      projectIdentifier: (input.projectIdentifier ?? "").trim(),
      agentInstanceId: input.agentInstanceId.trim(),
      modelProfileId: input.modelProfileId.trim(),
      recordedAtIso: new Date(this.nowMilliseconds()).toISOString(),
    };
    return this.lock.runExclusive(async () => {
      const current = await this.read();
      const next: ManualModelSelectionDocument = {
        schemaVersion: MANUAL_MODEL_SELECTION_SCHEMA_VERSION,
        revision: current.revision + 1,
        selections: {
          ...current.selections,
          [selectionKey(record.agentInstanceId)]: record,
        },
      };
      await writeAtomicJson(this.filePath, next);
      await backupExistingFile(this.filePath, this.backupFilePath);
      return record;
    });
  }

  /** 只读查看（不消费）。 */
  async peek(input: {
    readonly projectIdentifier: string | null;
    readonly agentInstanceId: string;
  }): Promise<ManualModelSelectionRecord | null> {
    const current = await this.read();
    return (
      current.selections[selectionKey(input.agentInstanceId)] ?? null
    );
  }

  /**
   * 取走本次手选：读出即删除（一次性）。
   *
   * 无记录返回 null（调用方据此 fail-closed，不得替用户猜模型）。
   */
  async consume(input: {
    readonly projectIdentifier: string | null;
    readonly agentInstanceId: string;
  }): Promise<ManualModelSelectionRecord | null> {
    return this.lock.runExclusive(async () => {
      const current = await this.read();
      const key = selectionKey(input.agentInstanceId);
      const existing = current.selections[key];
      if (existing === undefined) return null;
      const selections = { ...current.selections };
      delete selections[key];
      const next: ManualModelSelectionDocument = {
        schemaVersion: MANUAL_MODEL_SELECTION_SCHEMA_VERSION,
        revision: current.revision + 1,
        selections,
      };
      await writeAtomicJson(this.filePath, next);
      await backupExistingFile(this.filePath, this.backupFilePath);
      return existing;
    });
  }

  /** 取消手选（用户放弃发送）时清掉记录；无记录返回 false。 */
  async clear(input: {
    readonly projectIdentifier: string | null;
    readonly agentInstanceId: string;
  }): Promise<boolean> {
    return this.lock.runExclusive(async () => {
      const current = await this.read();
      const key = selectionKey(input.agentInstanceId);
      if (current.selections[key] === undefined) return false;
      const selections = { ...current.selections };
      delete selections[key];
      const next: ManualModelSelectionDocument = {
        schemaVersion: MANUAL_MODEL_SELECTION_SCHEMA_VERSION,
        revision: current.revision + 1,
        selections,
      };
      await writeAtomicJson(this.filePath, next);
      await backupExistingFile(this.filePath, this.backupFilePath);
      return true;
    });
  }
}
