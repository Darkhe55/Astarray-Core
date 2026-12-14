/**
 * 2026-12-15（P3）：长任务周期汇报状态。
 *
 * 每 mission 记录**上次已汇报时刻**（ISO）。持久化的目的：
 * - 重启后不重复汇报（扫描按 max(创建时刻, 上次汇报时刻) 起算）；
 * - 汇报失败也先落时刻，避免模型故障时每次扫描都触发（事件风暴）。
 *
 * 文件：`<state>/long-run-reports.json`（原子写；单写者=门面定时器）。
 */
import path from "node:path";

import {
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";

export const LONG_RUN_REPORT_STORE_SCHEMA_VERSION = 1;

export class LongRunReportStore {
  private readonly filePath: string;
  private readonly backupPath: string;

  constructor(options: { readonly stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "long-run-reports.json");
    this.backupPath = this.filePath + ".bak";
  }

  /** missionIdentifier → 上次汇报时刻（ISO）。读不到/结构不合法 ⇒ 空（不伪造已汇报）。 */
  async readAll(): Promise<Readonly<Record<string, string>>> {
    const recovery = await readJsonWithBackupRecovery(this.filePath, this.backupPath).catch(
      () => null,
    );
    if (recovery === null) return {};
    const parsed = recovery.content as Record<string, unknown> | null;
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      parsed["schemaVersion"] !== LONG_RUN_REPORT_STORE_SCHEMA_VERSION ||
      typeof parsed["reportedAtByMission"] !== "object" ||
      parsed["reportedAtByMission"] === null
    ) {
      return {};
    }
    const result: Record<string, string> = {};
    for (const [missionIdentifier, atIso] of Object.entries(
      parsed["reportedAtByMission"] as Record<string, unknown>,
    )) {
      if (typeof atIso === "string" && atIso.trim() !== "") {
        result[missionIdentifier] = atIso;
      }
    }
    return result;
  }

  async markReported(missionIdentifier: string, atIso: string): Promise<void> {
    const current = await this.readAll();
    await writeAtomicJson(this.filePath, {
      schemaVersion: LONG_RUN_REPORT_STORE_SCHEMA_VERSION,
      reportedAtByMission: { ...current, [missionIdentifier]: atIso },
    });
  }
}
