/**
 * 2026-12-15：项目级设置存储（研究文档 RESEARCH_FULL_DUPLEX_TURN_AND_HIERARCHY_DIVISION §4）。
 *
 * 首个设置项：`planningLayer` —— 分工策略开关：
 * - "main"（缺省）：主 Agent 负责用户交互 + 任务完整规划（方案乙）；
 * - "secondary"：主 Agent 只做用户交互，规划整体委派给「规划者」次级（方案甲，高并发降级形态）。
 *
 * 文件：`<state>/project-settings/<projectIdentifier>.json`（原子写；损坏响亮失败，不静默当默认）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { readJsonWithBackupRecovery, writeAtomicJson } from "../infra/atomic-json.js";

export const PROJECT_SETTINGS_SCHEMA_VERSION = 1;

export type PlanningLayer = "main" | "secondary";

export interface ProjectSettingsSnapshot {
  readonly schemaVersion: typeof PROJECT_SETTINGS_SCHEMA_VERSION;
  readonly revision: number;
  readonly planningLayer: PlanningLayer;
}

export class ProjectSettingsStore {
  private readonly filePath: string;
  private readonly backupPath: string;

  constructor(options: { readonly stateDirectory: string; readonly projectIdentifier: string }) {
    const safeIdentifier = options.projectIdentifier.replace(/[^a-zA-Z0-9_-]/g, "_");
    this.filePath = path.join(
      options.stateDirectory,
      "project-settings",
      safeIdentifier + ".json",
    );
    this.backupPath = `${this.filePath}.bak`;
  }

  async read(): Promise<ProjectSettingsSnapshot> {
    let recovery;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.backupPath);
    } catch (error) {
      throw new Error(
        "项目设置文件不可读（拒绝静默当默认、拒绝覆盖）：" +
          (error instanceof Error ? error.message : String(error)),
      );
    }
    if (recovery === null) {
      return { schemaVersion: PROJECT_SETTINGS_SCHEMA_VERSION, revision: 0, planningLayer: "main" };
    }
    const parsed = recovery.content as Record<string, unknown> | null;
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      parsed["schemaVersion"] !== PROJECT_SETTINGS_SCHEMA_VERSION
    ) {
      throw new Error("项目设置文件结构不合法；拒绝覆盖。");
    }
    const planningLayer = parsed["planningLayer"] === "secondary" ? "secondary" : "main";
    return {
      schemaVersion: PROJECT_SETTINGS_SCHEMA_VERSION,
      revision: typeof parsed["revision"] === "number" ? (parsed["revision"] as number) : 0,
      planningLayer,
    };
  }

  async setPlanningLayer(input: {
    readonly planningLayer: PlanningLayer;
    readonly expectedRevision: number;
  }): Promise<{ readonly revision: number }> {
    const snapshot = await this.read();
    if (snapshot.revision !== input.expectedRevision) {
      throw new Error("项目设置 revision 已变化（乐观并发冲突）。");
    }
    const nextRevision = snapshot.revision + 1;
    await writeAtomicJson(
      this.filePath,
      {
        schemaVersion: PROJECT_SETTINGS_SCHEMA_VERSION,
        revision: nextRevision,
        updatedAtIso: new Date().toISOString(),
        planningLayer: input.planningLayer,
      },
      {
        beforeCommit: async () => {
          await fs.mkdir(path.dirname(this.filePath), { recursive: true });
          const latest = await this.read();
          if (latest.revision !== input.expectedRevision) {
            throw new Error("项目设置 revision 已变化。");
          }
        },
      },
    );
    return { revision: nextRevision };
  }
}
