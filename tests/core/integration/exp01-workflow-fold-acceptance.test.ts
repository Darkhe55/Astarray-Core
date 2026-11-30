/**
 * EXP-01 / FOLD-01-02（2026-11-30，NEXT60 R42）：**工作流折叠的公开验收（四段）**。
 *
 * 卡内剩余项把"tarball 可复现受控探索"列为未做；本文件先用 public-sdk 导出做
 * **产品可达性验收**（登记 → 拒绝未授权 → 复用门禁 → 停用后拒绝），
 * tarball 安装版留待网络可用时补跑同一断言。
 */
import { describe, expect, it } from "vitest";

import {
  assessFoldCandidate,
  evaluateFoldPackageReuse,
  registerFoldPackage,
  type FoldCandidateInput,
  type RegisteredFoldPackage,
} from "../../../packages/core/src/public-sdk.js";

function candidate(overrides: Partial<FoldCandidateInput> = {}): FoldCandidateInput {
  return {
    originalWorkflowReference: "workflow:docs-export-v1",
    steps: [
      { stepIdentifier: "s1", dependsOnStepIdentifiers: [], toolName: "readFile", isFixed: true },
      { stepIdentifier: "s2", dependsOnStepIdentifiers: ["s1"], toolName: "writeFile", isFixed: true },
    ],
    inputsDescription: "源文档路径与目标路径",
    outputsDescription: "导出后的目标文件",
    parameters: [],
    preconditions: ["源文档存在且可读", "目标路径位于已授权根内"],
    failureRecoveryDescription: "写入失败时保留源文件并报错",
    acceptanceMethodDescription: "逐字节比对导出内容与源内容",
    nonApplicableBoundaries: ["跨项目借阅未授权时不得复用", "目标目录受保护存储时不得复用"],
    ...overrides,
  };
}

const verification = {
  verifierAgentInstanceId: "verifier-1",
  cases: [
    { caseIdentifier: "c1", inputFingerprint: "fp-1", outcomeKind: "passed" as const, coversBranchDifference: false, exceedsPreconditions: false },
    { caseIdentifier: "c2", inputFingerprint: "fp-2", outcomeKind: "failed" as const, coversBranchDifference: true, exceedsPreconditions: false },
  ],
  isEvidenceBacked: true,
};

describe("EXP-01 FOLD：四段公开验收", () => {
  it("① 候选缺少前置条件 ⇒ 判定拒绝；登记也随之拒绝（不静默降级）", () => {
    const rejectedCandidate = assessFoldCandidate(candidate({ preconditions: [] }));
    expect(rejectedCandidate).toMatchObject({ kind: "rejected", reasonCode: "no-preconditions" });

    const registration = registerFoldPackage({
      authorAgentInstanceId: "author-1",
      toolIdentifier: "docs-export",
      version: 1,
      candidateAssessment: rejectedCandidate,
      verification,
      expandedStepPermissions: ["file:read", "file:write"],
      previouslyApprovedStepPermissions: ["file:read", "file:write"],
      existingPackages: [],
    });
    expect(registration).toMatchObject({ kind: "rejected", reasonCode: "candidate-not-accepted" });
  });

  it("② 作者自验 ⇒ 拒绝（不能自证推广）", () => {
    const accepted = assessFoldCandidate(candidate());
    expect(accepted.kind).toBe("accepted");
    const registration = registerFoldPackage({
      authorAgentInstanceId: "author-1",
      toolIdentifier: "docs-export",
      version: 1,
      candidateAssessment: accepted,
      verification: { ...verification, verifierAgentInstanceId: "author-1" },
      expandedStepPermissions: ["file:read", "file:write"],
      previouslyApprovedStepPermissions: ["file:read", "file:write"],
      existingPackages: [],
    });
    expect(registration).toMatchObject({ kind: "rejected", reasonCode: "author-verified-own-work" });
  });

  it("③ 合法登记 ⇒ 参数匹配时允许复用；参数不符则拒绝", () => {
    const accepted = assessFoldCandidate(candidate());
    const registration = registerFoldPackage({
      authorAgentInstanceId: "author-1",
      toolIdentifier: "docs-export",
      version: 1,
      candidateAssessment: accepted,
      verification,
      expandedStepPermissions: ["file:read", "file:write"],
      previouslyApprovedStepPermissions: ["file:read", "file:write"],
      existingPackages: [],
    });
    expect(registration.kind).toBe("registered");
    if (registration.kind !== "registered") return;

    const registeredPackages: RegisteredFoldPackage[] = [
      {
        toolIdentifier: registration.toolIdentifier,
        version: registration.version,
        bundleFingerprint: registration.bundleFingerprint,
      },
    ];
    const allowed = evaluateFoldPackageReuse({
      toolIdentifier: "docs-export",
      version: 1,
      registeredPackages,
      retiredVersions: [],
      parameterNames: ["sourcePath", "targetPath"],
      expectedParameterNames: ["sourcePath", "targetPath"],
    });
    expect(allowed).toMatchObject({ kind: "allowed" });

    const mismatch = evaluateFoldPackageReuse({
      toolIdentifier: "docs-export",
      version: 1,
      registeredPackages,
      retiredVersions: [],
      parameterNames: ["sourcePath"],
      expectedParameterNames: ["sourcePath", "targetPath"],
    });
    expect(mismatch).toMatchObject({ kind: "rejected", reasonCode: "parameter-schema-mismatch" });
  });

  it("④ 停用版本 ⇒ 拒绝复用；未登记版本 ⇒ 拒绝", () => {
    const registeredPackages: RegisteredFoldPackage[] = [
      { toolIdentifier: "docs-export", version: 1, bundleFingerprint: "fp-bundle" },
    ];
    expect(
      evaluateFoldPackageReuse({
        toolIdentifier: "docs-export",
        version: 1,
        registeredPackages,
        retiredVersions: [{ toolIdentifier: "docs-export", version: 1 }],
        parameterNames: [],
        expectedParameterNames: [],
      }),
    ).toMatchObject({ kind: "rejected", reasonCode: "version-retired" });

    expect(
      evaluateFoldPackageReuse({
        toolIdentifier: "docs-export",
        version: 9,
        registeredPackages,
        retiredVersions: [],
        parameterNames: [],
        expectedParameterNames: [],
      }),
    ).toMatchObject({ kind: "rejected", reasonCode: "version-unknown" });
  });
});
