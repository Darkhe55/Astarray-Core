/**
 * 恢复中心子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 resumeRecoveredMission（行为/签名逐字保留）：显式确认门 → 恢复概览对账门 → 核心恢复；
 * 核心拒绝原样回报（不美化为已恢复）。
 */
import type { RecoveryCenterController } from "../orchestration/recovery-center-controller.js";

export interface RecoveryFacetHost {
  assertOpen(): void;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
  readonly runtime: { readonly processInstanceId: string };
}

export class RecoveryFacet {
  private recoveryCenterController: RecoveryCenterController | null = null;
  constructor(private readonly host: RecoveryFacetHost) {}

async resumeRecoveredMission(input: {
    missionIdentifier: string;
    hasExplicitUserConfirmation: boolean;
  }): Promise<
    | { outcome: "resumed"; missionIdentifier: string;
        recoveredSafeNodes: string[];
        requiresHandoffIdentity: boolean;
        requiredReauthorizationTypes: string[] }
    | { outcome:
        | "recovery-not-explicitly-confirmed"
        | "recovery-reconciliation-required"
        | "recovery-reauthorization-required"
        | "recovery-blocked-by-core";
        missionIdentifier: string;
        detail: string;
        requiredReauthorizationTypes: string[];
        blockedDecisionItems: string[] }
  > {
    this.host.assertOpen();
    const missionIdentifier = input.missionIdentifier;
    /**
     * **第一道门必须在任何核心查找之前**（2026-11-08 反例②实测纠正）。
     *
     * 我最初把"显式确认"判在 mission 存在性检查**之后**，于是"未确认 + 未知 mission"
     * 会返回 `recovery-blocked-by-core` —— 那说明"显式"这道门**形同虚设**
     * （用户还没表态，系统就已经先替他去核心查了一圈）。
     * 现改为：**先判显式**，再谈其它。
     */
    if (input.hasExplicitUserConfirmation !== true) {
      return {
        outcome: "recovery-not-explicitly-confirmed",
        missionIdentifier,
        detail: "恢复必须由你显式确认（不提供「点开即恢复」）",
        requiredReauthorizationTypes: [],
        blockedDecisionItems: [],
      };
    }
    const controller = await this.createRecoveryCenterController();

    // 再取只读视图，作为**对账**这道门的依据（不触碰状态）。
    const overview = await controller.listMissions();
    const missionView = overview.missions.find(
      (mission) => mission.missionIdentifier === missionIdentifier,
    );
    if (missionView === undefined) {
      return {
        outcome: "recovery-blocked-by-core",
        missionIdentifier,
        detail: "恢复概览里没有该 mission（不得对未知 mission 执行恢复）",
        requiredReauthorizationTypes: [],
        blockedDecisionItems: ["mission-not-found-in-recovery-overview"],
      };
    }

    /**
     * 第二道门：**先对账**。
     *
     * `requiredReauthorizationTypes` **不在这里预判**：它由核心的分类结果给出
     * （`listMissions()` 不携带该信息）。照搬一个"先假装满足、再靠核心兜底"的写法
     * 会让这道门看起来存在、实际不生效 —— 那正是要避免的空断言。
     * 故此处**只**做可验证的两道门，第三道（重新鉴权）**由核心 `resumeMission` 强制**：
     * 核心只在 `hasBlockingItems` 与未决冲突均为空时才给 `resumed: true`，
     * 而一次性授权不随恢复延续会被计为阻塞项 ⇒ 未重新鉴权**不可能**得到 `resumed: true`。
     */
    if (missionView.reconciliationRequired === true) {
      return {
        outcome: "recovery-reconciliation-required",
        missionIdentifier,
        detail: "恢复前必须先完成对账（未知状态不得当成已恢复）",
        requiredReauthorizationTypes: [],
        blockedDecisionItems: [],
      };
    }

    // 前两道门已过 ⇒ 才调用核心；第三道门（重新鉴权）由核心强制。
    const resumeResult = await controller.resumeMission(missionIdentifier);
    if (resumeResult.resumed) {
      return {
        outcome: "resumed",
        missionIdentifier,
        recoveredSafeNodes: resumeResult.recoveredSafeNodes,
        requiresHandoffIdentity: resumeResult.requiresHandoffIdentity,
        requiredReauthorizationTypes: resumeResult.reauthorizationRequiredTypes,
      };
    }
    // 核心拒绝 ⇒ **原样回报**，不美化成"已恢复"。
    return {
      outcome: "recovery-blocked-by-core",
      missionIdentifier,
      detail:
        resumeResult.blockedDecisionItems.length > 0
          ? resumeResult.blockedDecisionItems
              .map((item) => item.item + ": " + item.reason)
              .join(" | ")
          : "核心恢复未成立（未给出具体理由 ⇒ 视为未知，不当作成功）",
      requiredReauthorizationTypes: resumeResult.reauthorizationRequiredTypes,
      blockedDecisionItems: resumeResult.blockedDecisionItems.map((item) => item.item),
    };
  }

async createRecoveryCenterController(): Promise<RecoveryCenterController> {
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "recovery-unavailable",
        "应用未绑定状态目录，无法读取恢复中心",
      );
    }
    if (this.recoveryCenterController === null) {
      const { RecoveryCenterController } = await import(
        "../orchestration/recovery-center-controller.js"
      );
      this.recoveryCenterController = new RecoveryCenterController({
        baseDirectory: this.host.stateDirectory,
        currentProcessInstanceId: this.host.runtime.processInstanceId,
      });
    }
    return this.recoveryCenterController;
  }
}
