/**
 * EXP-01 / FOLD-01-02（2026-11-30，NEXT60 R46）：**安装包消费验证**（tarball 版四段）。
 *
 * 用法：node scripts/verify-exp-package.mjs --package-dir <已安装包目录>
 *
 * 与 `exp01-workflow-fold-acceptance.test.ts` 断言一致，但只经由**安装包导出的**
 * `dist/public-sdk.js` 调用，证明打包产物自身可消费折叠契约（不依赖仓库源码）。
 */
import path from "node:path";
import { pathToFileURL } from "node:url";

function readArgument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index === -1 || index + 1 >= process.argv.length) return fallback;
  return process.argv[index + 1];
}

const packageDirectoryPath = readArgument("--package-dir", null);
if (packageDirectoryPath === null) {
  console.error("缺少 --package-dir <已安装包目录>");
  process.exit(2);
}

const sdkUrl = pathToFileURL(path.join(packageDirectoryPath, "dist", "public-sdk.js")).href;
const sdk = await import(sdkUrl);
for (const name of [
  "assessFoldCandidate",
  "registerFoldPackage",
  "evaluateFoldPackageReuse",
]) {
  if (typeof sdk[name] !== "function") {
    console.error("安装包未导出 " + name + "：打包产物不可消费折叠契约");
    process.exit(1);
  }
}

const candidate = {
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
};

const verification = {
  verifierAgentInstanceId: "verifier-1",
  cases: [
    { caseIdentifier: "c1", inputFingerprint: "fp-1", outcomeKind: "passed", coversBranchDifference: false, exceedsPreconditions: false },
    { caseIdentifier: "c2", inputFingerprint: "fp-2", outcomeKind: "failed", coversBranchDifference: true, exceedsPreconditions: false },
  ],
  isEvidenceBacked: true,
};

function assertStep(stepName, condition, detail) {
  if (!condition) {
    console.error("失败于 [" + stepName + "]：" + detail);
    process.exit(1);
  }
  console.log("ok [" + stepName + "] " + detail);
}

/** ① 候选校验：缺前置条件必须拒绝，登记也随之拒绝。 */
const rejectedCandidate = sdk.assessFoldCandidate({ ...candidate, preconditions: [] });
assertStep(
  "候选校验",
  rejectedCandidate.kind === "rejected" && rejectedCandidate.reasonCode === "no-preconditions",
  "缺前置条件 => " + rejectedCandidate.reasonCode,
);
const rejectedRegistration = sdk.registerFoldPackage({
  authorAgentInstanceId: "author-1",
  toolIdentifier: "docs-export",
  version: 1,
  candidateAssessment: rejectedCandidate,
  verification,
  expandedStepPermissions: ["file:read", "file:write"],
  previouslyApprovedStepPermissions: ["file:read", "file:write"],
  existingPackages: [],
});
assertStep(
  "拒绝未授权候选",
  rejectedRegistration.kind === "rejected" && rejectedRegistration.reasonCode === "candidate-not-accepted",
  "登记拒绝 => " + rejectedRegistration.reasonCode,
);

/** ② 作者自验必须拒绝。 */
const acceptedCandidate = sdk.assessFoldCandidate(candidate);
assertStep("候选通过", acceptedCandidate.kind === "accepted", "accepted");
const selfVerified = sdk.registerFoldPackage({
  authorAgentInstanceId: "author-1",
  toolIdentifier: "docs-export",
  version: 1,
  candidateAssessment: acceptedCandidate,
  verification: { ...verification, verifierAgentInstanceId: "author-1" },
  expandedStepPermissions: ["file:read", "file:write"],
  previouslyApprovedStepPermissions: ["file:read", "file:write"],
  existingPackages: [],
});
assertStep(
  "拒绝自验",
  selfVerified.kind === "rejected" && selfVerified.reasonCode === "author-verified-own-work",
  "自验拒绝 => " + selfVerified.reasonCode,
);

/** ③ 合法登记 + 复用门禁（参数匹配允许 / 参数不符拒绝）。 */
const registered = sdk.registerFoldPackage({
  authorAgentInstanceId: "author-1",
  toolIdentifier: "docs-export",
  version: 1,
  candidateAssessment: acceptedCandidate,
  verification,
  expandedStepPermissions: ["file:read", "file:write"],
  previouslyApprovedStepPermissions: ["file:read", "file:write"],
  existingPackages: [],
});
assertStep("合法登记", registered.kind === "registered", "registered v" + String(registered.version ?? "?"));
const registeredPackages = [
  { toolIdentifier: registered.toolIdentifier, version: registered.version, bundleFingerprint: registered.bundleFingerprint },
];
const allowedReuse = sdk.evaluateFoldPackageReuse({
  toolIdentifier: "docs-export",
  version: 1,
  registeredPackages,
  retiredVersions: [],
  parameterNames: ["sourcePath", "targetPath"],
  expectedParameterNames: ["sourcePath", "targetPath"],
});
assertStep("复用门禁允许", allowedReuse.kind === "allowed", "allowed");
const mismatchReuse = sdk.evaluateFoldPackageReuse({
  toolIdentifier: "docs-export",
  version: 1,
  registeredPackages,
  retiredVersions: [],
  parameterNames: ["sourcePath"],
  expectedParameterNames: ["sourcePath", "targetPath"],
});
assertStep(
  "复用门禁拒绝参数不符",
  mismatchReuse.kind === "rejected" && mismatchReuse.reasonCode === "parameter-schema-mismatch",
  "rejected => " + mismatchReuse.reasonCode,
);

/** ④ 停用与未登记版本均拒绝。 */
const retired = sdk.evaluateFoldPackageReuse({
  toolIdentifier: "docs-export",
  version: 1,
  registeredPackages,
  retiredVersions: [{ toolIdentifier: "docs-export", version: 1 }],
  parameterNames: [],
  expectedParameterNames: [],
});
assertStep("停用拒绝", retired.kind === "rejected" && retired.reasonCode === "version-retired", "version-retired");
const unknown = sdk.evaluateFoldPackageReuse({
  toolIdentifier: "docs-export",
  version: 9,
  registeredPackages,
  retiredVersions: [],
  parameterNames: [],
  expectedParameterNames: [],
});
assertStep("未登记拒绝", unknown.kind === "rejected" && unknown.reasonCode === "version-unknown", "version-unknown");

console.log("");
console.log("EXP tarball 消费验证通过（4 段全部符合预期）。");
