/**
 * 2026-12-03（C1）：Agent 自主环境决策契约。
 *
 * 软件不推荐包名/版本，也不判断版本是否合适。
 * 这里只校验 Agent 提案的结构、来源、命令和用户批准事实。
 */
export interface EnvironmentOption {
  readonly optionId: string;
  readonly summary: string;
  readonly whyNow: string;
  readonly packageManager: string;
  readonly commands: ReadonlyArray<string>;
  readonly requestedVersion: string;
  readonly sourceUrls: ReadonlyArray<string>;
  readonly license: string;
  readonly downloadBytes: number;
  readonly risks: ReadonlyArray<string>;
  readonly rollback: string;
}

export interface EnvironmentProposal {
  readonly proposalIdentifier: string;
  readonly capability: string;
  readonly options: ReadonlyArray<EnvironmentOption>;
  readonly recommendedOptionId: string | null;
  /** 恒 false：软件不提供推荐。 */
  readonly isAppRecommendation: false;
  readonly disclaimer: string;
  readonly createdAtIso: string;
}

export interface InstallationPlan {
  readonly planIdentifier: string;
  readonly proposalIdentifier: string;
  readonly approvedByUserAtIso: string;
  readonly installRoot: string;
  readonly commands: ReadonlyArray<string>;
  readonly networkEndpoints: ReadonlyArray<string>;
  readonly permissions: ReadonlyArray<string>;
  readonly expiresAtIso: string;
}

export interface CapabilityProbeRecord {
  readonly capability: string;
  readonly agentDeclaredPackage: string;
  readonly probeCommand: string;
  readonly probeExitCode: number;
  readonly probeOutputSummary: string;
  readonly installedAtIso: string;
  readonly sourceProposalIdentifier: string;
  /** 恒 not-performed：软件不做版本评价。 */
  readonly appVersionAssessment: "not-performed";
}

export function validateEnvironmentProposal(input: EnvironmentProposal): ReadonlyArray<string> {
  const reasons: string[] = [];
  if (input.isAppRecommendation !== false) {
    reasons.push("isAppRecommendation 必须为 false：软件不推荐环境");
  }
  if (input.capability.trim() === "") reasons.push("capability 不能为空");
  if (input.disclaimer.trim() === "") reasons.push("必须提供 disclaimer");
  if (input.options.length === 0) reasons.push("至少需要一个候选方案");
  const optionIds = new Set<string>();
  for (const option of input.options) {
    if (option.optionId.trim() === "") reasons.push("optionId 不能为空");
    if (optionIds.has(option.optionId)) reasons.push("optionId 重复：" + option.optionId);
    optionIds.add(option.optionId);
    if (option.commands.length === 0) {
      reasons.push("方案 " + option.optionId + " 缺少安装命令");
    }
    for (const command of option.commands) {
      if (command.trim() === "") reasons.push("安装命令不能为空");
    }
    if (option.sourceUrls.length === 0) {
      reasons.push("方案 " + option.optionId + " 缺少来源");
    }
    for (const sourceUrl of option.sourceUrls) {
      if (!/^https?:\/\//i.test(sourceUrl)) {
        reasons.push("来源必须是 http(s)：" + sourceUrl);
      }
    }
    if (option.requestedVersion.trim() === "") {
      reasons.push("方案 " + option.optionId + " 缺少 Agent 选择的版本");
    }
    if (option.rollback.trim() === "") {
      reasons.push("方案 " + option.optionId + " 缺少回滚方式");
    }
  }
  if (
    input.recommendedOptionId !== null &&
    !optionIds.has(input.recommendedOptionId)
  ) {
    reasons.push("recommendedOptionId 不在候选中");
  }
  return reasons;
}

export function createInstallationPlan(input: {
  readonly proposal: EnvironmentProposal;
  readonly optionId: string;
  readonly approvedByUserAtIso: string;
  readonly installRoot: string;
  readonly networkEndpoints: ReadonlyArray<string>;
  readonly permissions: ReadonlyArray<string>;
  readonly expiresAtIso: string;
  readonly planIdentifier: string;
}): InstallationPlan {
  const option = input.proposal.options.find(
    (candidate) => candidate.optionId === input.optionId,
  );
  if (option === undefined) {
    throw new Error("安装方案不存在：" + input.optionId);
  }
  if (input.approvedByUserAtIso.trim() === "") {
    throw new Error("安装计划缺少用户批准时间");
  }
  if (input.installRoot.trim() === "") {
    throw new Error("安装计划缺少安装目录");
  }
  return {
    planIdentifier: input.planIdentifier,
    proposalIdentifier: input.proposal.proposalIdentifier,
    approvedByUserAtIso: input.approvedByUserAtIso,
    installRoot: input.installRoot,
    commands: [...option.commands],
    networkEndpoints: [...input.networkEndpoints],
    permissions: [...input.permissions],
    expiresAtIso: input.expiresAtIso,
  };
}

export function recordCapabilityProbe(input: {
  readonly capability: string;
  readonly agentDeclaredPackage: string;
  readonly probeCommand: string;
  readonly probeExitCode: number;
  readonly probeOutputSummary: string;
  readonly sourceProposalIdentifier: string;
  readonly installedAtIso: string;
}): CapabilityProbeRecord {
  return {
    capability: input.capability,
    agentDeclaredPackage: input.agentDeclaredPackage,
    probeCommand: input.probeCommand,
    probeExitCode: input.probeExitCode,
    probeOutputSummary: input.probeOutputSummary.slice(0, 1000),
    installedAtIso: input.installedAtIso,
    sourceProposalIdentifier: input.sourceProposalIdentifier,
    appVersionAssessment: "not-performed",
  };
}
