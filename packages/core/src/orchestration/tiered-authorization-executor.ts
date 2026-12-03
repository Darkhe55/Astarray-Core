/**
 * 2026-12-03（T4）：分层授权的受控执行器。
 *
 * 只做三件事：复核用户确认/监管决定/指纹 → 按顺序执行已批准命令 → 生成并校验本地回执。
 * 不解释模型文本，不扩大范围。
 */
import {
  buildAuthorizationCommandHash,
  buildAuthorizationRequestFingerprint,
  evaluateExecutionRequestAgainstEnvelope,
  validateExecutionAuthorizationReceipt,
  validateSupervisorAuthorizationDecision,
  type ExecutionAuthorizationReceipt,
  type ExecutionAuthorizationRequest,
} from "./tiered-authorization.js";
import type { TieredAuthorizationStore } from "./tiered-authorization-store.js";

export interface TieredCommandRunnerResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly artifacts?: ReadonlyArray<string>;
  readonly evidence?: ReadonlyArray<string>;
  /** 执行器实际执行的命令 hash；缺失时按请求本身计算。 */
  readonly executedCommandHash?: string;
}

export interface TieredCommandRunner {
  run(input: {
    readonly command: string;
    readonly commandIndex: number;
    readonly request: ExecutionAuthorizationRequest;
  }): Promise<TieredCommandRunnerResult>;
}

export interface TieredAuthorizationExecutionResult {
  readonly status: "completed" | "failed" | "rejected";
  readonly issues: ReadonlyArray<string>;
  readonly receipt: ExecutionAuthorizationReceipt | null;
  readonly stdout: string;
  readonly stderr: string;
}

export class TieredAuthorizationExecutor {
  private readonly store: TieredAuthorizationStore;
  private readonly runner: TieredCommandRunner;
  private readonly nowIso: () => string;

  constructor(input: {
    readonly store: TieredAuthorizationStore;
    readonly runner: TieredCommandRunner;
    readonly nowIso?: () => string;
  }) {
    this.store = input.store;
    this.runner = input.runner;
    this.nowIso = input.nowIso ?? (() => new Date().toISOString());
  }

  async execute(requestIdentifier: string): Promise<TieredAuthorizationExecutionResult> {
    const request = await this.store.loadRequest(requestIdentifier);
    if (request === null) {
      return { status: "rejected", issues: ["执行请求不存在"], receipt: null, stdout: "", stderr: "" };
    }
    const envelope = await this.store.loadEnvelope(request.authorizationIdentifier);
    if (envelope === null) {
      return { status: "rejected", issues: ["用户授权信封不存在"], receipt: null, stdout: "", stderr: "" };
    }
    const decision = await this.store.loadDecision(requestIdentifier);
    if (decision === null) {
      return { status: "rejected", issues: ["监管决定不存在"], receipt: null, stdout: "", stderr: "" };
    }
    const userDecision = await this.store.loadUserDecision(requestIdentifier);
    const evaluation = evaluateExecutionRequestAgainstEnvelope({
      envelope,
      request,
      nowIso: this.nowIso(),
    });
    if (evaluation.issues.length > 0) {
      return { status: "rejected", issues: evaluation.issues, receipt: null, stdout: "", stderr: "" };
    }
    if (
      evaluation.requiresUserEscalation &&
      userDecision?.decision !== "approved"
    ) {
      return {
        status: "rejected",
        issues: ["需要用户明确确认后才能执行"],
        receipt: null,
        stdout: "",
        stderr: "",
      };
    }
    const decisionIssues = validateSupervisorAuthorizationDecision({
      envelope,
      request,
      decision,
      isUserApproved: userDecision?.decision === "approved",
    });
    if (decisionIssues.length > 0) {
      return { status: "rejected", issues: decisionIssues, receipt: null, stdout: "", stderr: "" };
    }
    if (Date.parse(decision.expiresAtIso) <= Date.parse(this.nowIso())) {
      return { status: "rejected", issues: ["监管决定已过期"], receipt: null, stdout: "", stderr: "" };
    }

    let stdout = "";
    let stderr = "";
    const artifacts: string[] = [];
    const evidence = new Set<string>();
    const deviations: string[] = [];
    let exitCode: number | null = 0;
    let executedHash: string | null = null;
    for (let index = 0; index < request.commands.length; index += 1) {
      const result = await this.runner.run({
        command: request.commands[index] as string,
        commandIndex: index,
        request,
      });
      stdout += result.stdout;
      stderr += result.stderr;
      for (const artifact of result.artifacts ?? []) artifacts.push(artifact);
      for (const item of result.evidence ?? []) evidence.add(item);
      if (result.executedCommandHash !== undefined) {
        if (executedHash === null) {
          executedHash = result.executedCommandHash;
        } else if (executedHash !== result.executedCommandHash) {
          deviations.push("连续命令的实际 hash 不一致");
        }
      }
      exitCode = result.exitCode;
      if (result.exitCode !== 0) break;
    }
    evidence.add("exit-code");
    const receipt: ExecutionAuthorizationReceipt = {
      requestIdentifier: request.requestIdentifier,
      requestFingerprint: buildAuthorizationRequestFingerprint(request),
      status: exitCode === 0 ? "succeeded" : "failed",
      actualCommandHash: executedHash ?? buildAuthorizationCommandHash(request.commands),
      exitCode,
      artifacts,
      deviations,
      evidence: [...evidence],
      completedAtIso: this.nowIso(),
    };
    const receiptIssues = validateExecutionAuthorizationReceipt({
      request,
      receipt,
      approvedDecision: decision,
    });
    if (receiptIssues.length > 0) {
      return {
        status: "rejected",
        issues: receiptIssues,
        receipt,
        stdout,
        stderr,
      };
    }
    await this.store.saveReceipt(receipt);
    return {
      status: receipt.status === "succeeded" ? "completed" : "failed",
      issues: [],
      receipt,
      stdout,
      stderr,
    };
  }
}
