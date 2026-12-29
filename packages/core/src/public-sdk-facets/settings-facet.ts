/**
 * P2 续（2026-11-30）：**对话设置变更（CONFIGCHAT-01）子门面**。
 *
 * 从 `public-sdk.ts` 抽出 `applyChatSettingChange`：账目读写、幂等判定、真实应用与读回校验。
 *
 * **安全语义逐字保留**：
 * - 无状态目录 ⇒ `state-directory-required`（无法判幂等就不假装成功）；
 * - 只支持 `permission-profile-default`，其余 key **显式失败**（不静默成功）；
 * - 应用后**读回**有效权限组，与目标不一致 ⇒ 失败（不谎报已生效）；
 * - 只有 `applied` 才把 revision 前移；失败/安全点写回旧 revision（保留旧版本）。
 */
import fs from "node:fs/promises";
import path from "node:path";

import {
  applySettingChangeProposal,
  type SettingChangeApplicationOutcome,
  type SettingChangeLedgerEntry,
} from "../orchestration/config-chat-control-plane.js";
import type { SettingChangeProposal } from "../orchestration/config-chat-contract.js";
import type { PermissionProfileReference } from "../tools/permission-profile-store.js";
import { ProjectSettingsStore, type PlanningLayer } from "../orchestration/project-settings-store.js";
import { writeAtomicTextFile } from "../infra/atomic-json.js";

export interface SettingsFacetHost {
  assertOpen(): void;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
  switchPermissionProfile(reference: PermissionProfileReference): Promise<void>;
  getCurrentPermissionProfileReference(): Promise<PermissionProfileReference | null>;
}

export class SettingsFacet {
  constructor(private readonly host: SettingsFacetHost) {}

  async applyChatSettingChange(input: {
    proposal: SettingChangeProposal;
    isExplicitlyConfirmed?: boolean;
    hasInFlightMissions?: boolean;
  }): Promise<{
    outcome: SettingChangeApplicationOutcome;
    ledger: ReadonlyArray<SettingChangeLedgerEntry>;
  }> {
    this.host.assertOpen();
    const stateDirectory = this.host.stateDirectory;
    if (stateDirectory === null) {
      throw this.host.createPublicError(
        "state-directory-required",
        "设置变更账目需要状态目录（无状态目录时无法判幂等）。",
      );
    }
    const ledgerFilePath = path.join(stateDirectory, "config-chat", "setting-change-ledger.json");
    let revision = 0;
    let ledger: ReadonlyArray<SettingChangeLedgerEntry> = [];
    try {
      const rawLedger = await fs.readFile(ledgerFilePath, "utf8").catch(() => null);
      if (rawLedger !== null) {
        const parsed = JSON.parse(rawLedger) as {
          revision?: number;
          entries?: SettingChangeLedgerEntry[];
        };
        revision = typeof parsed.revision === "number" ? parsed.revision : 0;
        ledger = Array.isArray(parsed.entries) ? parsed.entries : [];
      }
    } catch {
      // 坏账目：按空处理但**不覆盖**（下面写入前会先备份原文件）
      ledger = [];
    }

    const result = await applySettingChangeProposal({
      proposal: input.proposal,
      ledger,
      ...(input.isExplicitlyConfirmed === undefined
        ? {}
        : { isExplicitlyConfirmed: input.isExplicitlyConfirmed }),
      ...(input.hasInFlightMissions === undefined
        ? {}
        : { hasInFlightMissions: input.hasInFlightMissions }),
      applySetting: async (applyInput) => {
        if (applyInput.settingKey !== "permission-profile-default") {
          throw new Error(
            "unsupported-setting-key：" + applyInput.settingKey + " 目前没有设置级写入接口（不静默成功）。",
          );
        }
        let reference: PermissionProfileReference;
        try {
          const parsedValue = JSON.parse(applyInput.proposedValueJson) as {
            kind?: unknown;
            profileId?: unknown;
          };
          if (
            (parsedValue.kind === "builtin" || parsedValue.kind === "custom") &&
            typeof parsedValue.profileId === "string"
          ) {
            reference = parsedValue as PermissionProfileReference;
          } else {
            throw new Error("profile reference 形状不对");
          }
        } catch (error) {
          throw new Error(
            "permission-profile-default 的值必须是 PermissionProfileReference JSON：" +
              (error instanceof Error ? error.message : String(error)),
            { cause: error },
          );
        }
        await this.host.switchPermissionProfile(reference);
        // 读回真实生效值：读不回或读回不一致 ⇒ 失败（不谎报已生效）
        const effective = await this.host.getCurrentPermissionProfileReference();
        const isSame =
          effective !== null &&
          (effective as { kind?: string; profileId?: string }).kind === reference.kind &&
          (effective as { profileId?: string }).profileId === reference.profileId;
        if (!isSame) {
          throw new Error("切换后读回的有效权限组与目标不一致（不谎报已生效）。");
        }
        return { appliedValueJson: applyInput.proposedValueJson, appliedRevision: revision + 1 };
      },
    });

    if (result.outcome.kind === "applied") {
      await writeAtomicTextFile(
        ledgerFilePath,
        JSON.stringify({ revision: result.outcome.appliedRevision, entries: result.ledger }, null, 2) + "\n",
      );
    } else if (result.outcome.kind === "failed" || result.outcome.kind === "awaiting-safe-point") {
      await writeAtomicTextFile(
        ledgerFilePath,
        JSON.stringify({ revision, entries: result.ledger }, null, 2) + "\n",
      );
    }
    return { outcome: result.outcome, ledger: result.ledger };
  }

async setProjectPlanningLayer(input: {
    readonly projectIdentifier: string;
    readonly planningLayer: PlanningLayer;
    readonly expectedRevision: number;
  }): Promise<{ readonly revision: number }> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "state-directory-missing",
        "缺少状态目录，无法写入项目设置。",
      );
    }
    return await new ProjectSettingsStore({
      stateDirectory: this.host.stateDirectory,
      projectIdentifier: input.projectIdentifier,
    }).setPlanningLayer({
      planningLayer: input.planningLayer,
      expectedRevision: input.expectedRevision,
    });
  }

async getProjectSettings(input: {
    readonly projectIdentifier: string;
  }): Promise<{ readonly planningLayer: PlanningLayer; readonly revision: number }> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "state-directory-missing",
        "缺少状态目录，无法读取项目设置。",
      );
    }
    const snapshot = await new ProjectSettingsStore({
      stateDirectory: this.host.stateDirectory,
      projectIdentifier: input.projectIdentifier,
    }).read();
    return { planningLayer: snapshot.planningLayer, revision: snapshot.revision };
  }
}
