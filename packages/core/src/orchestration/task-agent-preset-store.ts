/**
 * ADR-0026 §4（2026-12-11，第 5 轮）：**任务类型预设持久化**。
 *
 * `TaskAgentPresetController` 只有内存预设（重启即丢）；这里提供持久化存储：
 * - 原子写 + 备份；结构不合法 / 损坏 ⇒ 拒绝覆盖；
 * - zod 校验（复用 `taskAgentPresetSchema`）；
 * - revision 乐观并发；按 matchedTaskType 查找。
 */
import path from "node:path";

import { DomainError } from "../core/errors.js";
import {
  backupExistingFile,
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";
import {
  TASK_AGENT_PRESET_SCHEMA_VERSION,
  taskAgentPresetSchema,
  type TaskAgentPreset,
} from "./task-agent-preset-controller.js";

export const TASK_AGENT_PRESET_STORE_SCHEMA_VERSION = 1;

export interface TaskAgentPresetStoreDocument {
  readonly schemaVersion: typeof TASK_AGENT_PRESET_STORE_SCHEMA_VERSION;
  readonly revision: number;
  readonly presets: ReadonlyArray<TaskAgentPreset>;
}

export interface TaskAgentPresetStoreOptions {
  readonly baseDirectory: string;
}

export class TaskAgentPresetStore {
  private readonly filePath: string;
  private readonly backupPath: string;

  constructor(options: TaskAgentPresetStoreOptions) {
    const directory = path.join(options.baseDirectory, "model-selection");
    this.filePath = path.join(directory, "task-agent-presets.json");
    this.backupPath = this.filePath + ".bak";
  }

  async read(): Promise<TaskAgentPresetStoreDocument> {
    let recovery;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.backupPath);
    } catch (error) {
      throw new DomainError(
        "journal-corrupted",
        "任务类型预设文件不可读（拒绝静默当空/覆盖）：" +
          (error instanceof Error ? error.message : String(error)),
      );
    }
    if (recovery === null) {
      return { schemaVersion: TASK_AGENT_PRESET_STORE_SCHEMA_VERSION, revision: 0, presets: [] };
    }
    const parsed = recovery.content as Record<string, unknown> | null;
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      parsed["schemaVersion"] !== TASK_AGENT_PRESET_STORE_SCHEMA_VERSION ||
      typeof parsed["revision"] !== "number" ||
      !Array.isArray(parsed["presets"])
    ) {
      throw new DomainError("journal-corrupted", "任务类型预设文件结构不合法；拒绝覆盖。");
    }
    return parsed as unknown as TaskAgentPresetStoreDocument;
  }

  async findByMatchedTaskType(taskType: string): Promise<TaskAgentPreset | null> {
    const document = await this.read();
    return document.presets.find((preset) => preset.matchedTaskType === taskType) ?? null;
  }

  async set(input: {
    readonly preset: TaskAgentPreset;
    readonly expectedRevision: number;
  }): Promise<TaskAgentPresetStoreDocument> {
    const parsed = taskAgentPresetSchema.safeParse(input.preset);
    if (!parsed.success) {
      throw new DomainError(
        "invalid-task-chain",
        "任务类型预设不合法：" + parsed.error.issues.map((issue) => issue.message).join("；"),
      );
    }
    const current = await this.read();
    if (current.revision !== input.expectedRevision) {
      throw new DomainError(
        "stale-revision",
        "任务类型预设 revision 不匹配: 现有 " +
          current.revision +
          "，期望 " +
          input.expectedRevision,
      );
    }
    const revision = current.revision + 1;
    const presets = current.presets.filter(
      (preset) => preset.presetId !== parsed.data.presetId,
    );
    presets.push({ ...parsed.data, revision });
    const next: TaskAgentPresetStoreDocument = {
      schemaVersion: TASK_AGENT_PRESET_STORE_SCHEMA_VERSION,
      revision,
      presets,
    };
    await writeAtomicJson(this.filePath, next);
    await backupExistingFile(this.filePath, this.backupPath);
    return next;
  }

  async remove(input: {
    readonly presetId: string;
    readonly expectedRevision: number;
  }): Promise<TaskAgentPresetStoreDocument> {
    const current = await this.read();
    if (current.revision !== input.expectedRevision) {
      throw new DomainError(
        "stale-revision",
        "任务类型预设 revision 不匹配: 现有 " +
          current.revision +
          "，期望 " +
          input.expectedRevision,
      );
    }
    const next: TaskAgentPresetStoreDocument = {
      schemaVersion: TASK_AGENT_PRESET_STORE_SCHEMA_VERSION,
      revision: current.revision + 1,
      presets: current.presets.filter((preset) => preset.presetId !== input.presetId),
    };
    await writeAtomicJson(this.filePath, next);
    await backupExistingFile(this.filePath, this.backupPath);
    return next;
  }
}


export interface TaskAgentPresetSuggestions {
  /** 用户自定义（持久化）匹配项；显式指定时优先。 */
  readonly custom: ReadonlyArray<TaskAgentPreset>;
  /** 内置建议匹配项（只建议，不授予权限/能力）。 */
  readonly builtin: ReadonlyArray<TaskAgentPreset>;
}

/**
 * 按任务类型给出预设建议（ADR-0026 §4：自动匹配只建议）。
 *
 * 自定义预设与内置建议分开返回；未匹配返回空（不猜）。
 */
export async function suggestTaskAgentPresets(input: {
  readonly stateDirectory: string;
  readonly taskType: string;
  readonly builtinPresets?: ReadonlyArray<TaskAgentPreset>;
}): Promise<TaskAgentPresetSuggestions> {
  const store = new TaskAgentPresetStore({ baseDirectory: input.stateDirectory });
  const custom = (await store.read()).presets.filter(
    (preset) => preset.matchedTaskType === input.taskType,
  );
  const builtin = (input.builtinPresets ?? []).filter(
    (preset) => preset.matchedTaskType === input.taskType,
  );
  return { custom, builtin };
}
