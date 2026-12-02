import { describe, expect, it } from "vitest";

import {
  createInstallationPlan,
  recordCapabilityProbe,
  validateEnvironmentProposal,
  type EnvironmentProposal,
} from "../../../packages/core/src/orchestration/agent-environment-contract.js";

function proposal(overrides: Partial<EnvironmentProposal> = {}): EnvironmentProposal {
  return {
    proposalIdentifier: "proposal-1",
    capability: "media.video.transcode",
    isAppRecommendation: false,
    disclaimer: "Agent 提议，软件未验证版本适用性。",
    createdAtIso: "2026-12-03T00:00:00.000Z",
    recommendedOptionId: "option-a",
    options: [
      {
        optionId: "option-a",
        summary: "Agent 选择的当前方案",
        whyNow: "Agent 调研结果",
        packageManager: "agent-selected",
        commands: ["agent-selected install command"],
        requestedVersion: "agent-selected",
        sourceUrls: ["https://example.com/source"],
        license: "unknown",
        downloadBytes: 0,
        risks: ["需要网络"],
        rollback: "agent-selected uninstall command",
      },
    ],
    ...overrides,
  };
}

describe("Agent 自主环境契约", () => {
  it("① 合法提案通过；软件推荐标记和缺失来源被拒绝", () => {
    expect(validateEnvironmentProposal(proposal())).toEqual([]);
    expect(
      validateEnvironmentProposal({
        ...proposal(),
        isAppRecommendation: true as unknown as false,
      }),
    ).toContain("isAppRecommendation 必须为 false：软件不推荐环境");
    const missingSource = proposal({
      options: [
        {
          ...proposal().options[0]!,
          sourceUrls: [],
        },
      ],
    });
    expect(validateEnvironmentProposal(missingSource).join("；")).toContain("缺少来源");
  });

  it("② 安装计划必须来自真实候选并带用户批准", () => {
    const plan = createInstallationPlan({
      proposal: proposal(),
      optionId: "option-a",
      approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
      installRoot: "project/.astarray/envs/a",
      networkEndpoints: [],
      permissions: ["environment.install"],
      expiresAtIso: "2026-12-03T00:31:00.000Z",
      planIdentifier: "plan-1",
    });
    expect(plan.commands).toEqual(["agent-selected install command"]);
    expect(() =>
      createInstallationPlan({
        proposal: proposal(),
        optionId: "missing",
        approvedByUserAtIso: "2026-12-03T00:01:00.000Z",
        installRoot: "project/.astarray/envs/a",
        networkEndpoints: [],
        permissions: [],
        expiresAtIso: "2026-12-03T00:31:00.000Z",
        planIdentifier: "plan-2",
      }),
    ).toThrow(/不存在/);
  });

  it("③ 探测记录固定 appVersionAssessment=not-performed", () => {
    const record = recordCapabilityProbe({
      capability: "media.video.transcode",
      agentDeclaredPackage: "agent-declared package/version",
      probeCommand: "agent-selected probe",
      probeExitCode: 0,
      probeOutputSummary: "ok",
      sourceProposalIdentifier: "proposal-1",
      installedAtIso: "2026-12-03T00:02:00.000Z",
    });
    expect(record.appVersionAssessment).toBe("not-performed");
  });
});
