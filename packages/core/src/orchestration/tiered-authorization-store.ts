/**
 * 2026-12-03（T2/T3/T4）：分层授权持久化与状态推进。
 *
 * 只保存信封、请求、监管决定、回执；不执行命令、不调用模型。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { writeAtomicJson } from "../infra/atomic-json.js";
import {
  buildSupervisorAuthorizationDecision,
  buildUserFacingAuthorizationSummary,
  evaluateExecutionRequestAgainstEnvelope,
  validateExecutionAuthorizationReceipt,
  validateSupervisorAuthorizationDecision,
  validateUserAuthorizationEnvelope,
  type AuthorizationEvaluation,
  type ExecutionAuthorizationReceipt,
  type ExecutionAuthorizationRequest,
  type SupervisorAuthorizationDecision,
  type UserAuthorizationDecision,
  type UserAuthorizationEnvelope,
  type UserFacingExecutionSummary,
  type UserFacingAuthorizationSummary,
} from "./tiered-authorization.js";

function safeIdentifier(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}

export class TieredAuthorizationStore {
  private readonly baseDirectory: string;

  constructor(input: { readonly stateDirectory: string }) {
    this.baseDirectory = path.join(input.stateDirectory, "authorization");
  }

  private pathFor(kind: string, identifier: string): string {
    return path.join(this.baseDirectory, kind, safeIdentifier(identifier) + ".json");
  }

  async saveEnvelope(value: UserAuthorizationEnvelope): Promise<void> {
    await writeAtomicJson(
      this.pathFor("envelopes", value.authorizationIdentifier),
      value,
    );
  }

  async loadEnvelope(identifier: string): Promise<UserAuthorizationEnvelope | null> {
    return await this.readJson<UserAuthorizationEnvelope>(
      this.pathFor("envelopes", identifier),
    );
  }

  async saveRequest(value: ExecutionAuthorizationRequest): Promise<void> {
    await writeAtomicJson(this.pathFor("requests", value.requestIdentifier), value);
  }

  async loadRequest(identifier: string): Promise<ExecutionAuthorizationRequest | null> {
    return await this.readJson<ExecutionAuthorizationRequest>(
      this.pathFor("requests", identifier),
    );
  }

  async saveDecision(value: SupervisorAuthorizationDecision): Promise<void> {
    await writeAtomicJson(this.pathFor("decisions", value.requestIdentifier), value);
  }

  async loadDecision(requestIdentifier: string): Promise<SupervisorAuthorizationDecision | null> {
    return await this.readJson<SupervisorAuthorizationDecision>(
      this.pathFor("decisions", requestIdentifier),
    );
  }

  async saveUserDecision(value: UserAuthorizationDecision): Promise<void> {
    await writeAtomicJson(
      this.pathFor("user-decisions", value.requestIdentifier),
      value,
    );
  }

  async loadUserDecision(requestIdentifier: string): Promise<UserAuthorizationDecision | null> {
    return await this.readJson<UserAuthorizationDecision>(
      this.pathFor("user-decisions", requestIdentifier),
    );
  }

  async saveReceipt(value: ExecutionAuthorizationReceipt): Promise<void> {
    await writeAtomicJson(this.pathFor("receipts", value.requestIdentifier), value);
  }

  async loadReceipt(requestIdentifier: string): Promise<ExecutionAuthorizationReceipt | null> {
    return await this.readJson<ExecutionAuthorizationReceipt>(
      this.pathFor("receipts", requestIdentifier),
    );
  }

  async saveExecutionSummary(value: UserFacingExecutionSummary): Promise<void> {
    await writeAtomicJson(
      this.pathFor("execution-summaries", value.requestIdentifier),
      value,
    );
  }

  async loadExecutionSummary(
    requestIdentifier: string,
  ): Promise<UserFacingExecutionSummary | null> {
    return await this.readJson<UserFacingExecutionSummary>(
      this.pathFor("execution-summaries", requestIdentifier),
    );
  }

  private async readJson<T>(filePath: string): Promise<T | null> {
    try {
      return JSON.parse(await fs.readFile(filePath, "utf8")) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
}

export type AuthorizationFlowStatus =
  | "blocked"
  | "needs-user-decision"
  | "ready-for-supervisor"
  | "approved"
  | "denied"
  | "completed"
  | "receipt-rejected";

export interface AuthorizationSubmissionResult {
  readonly status: AuthorizationFlowStatus;
  readonly evaluation: AuthorizationEvaluation;
  readonly summary: UserFacingAuthorizationSummary;
}

export class TieredAuthorizationCoordinator {
  private readonly store: TieredAuthorizationStore;
  private readonly nowIso: () => string;

  constructor(input: {
    readonly store: TieredAuthorizationStore;
    readonly nowIso?: () => string;
  }) {
    this.store = input.store;
    this.nowIso = input.nowIso ?? (() => new Date().toISOString());
  }

  async createEnvelope(envelope: UserAuthorizationEnvelope): Promise<ReadonlyArray<string>> {
    const issues = validateUserAuthorizationEnvelope(envelope);
    if (issues.length === 0) {
      await this.store.saveEnvelope(envelope);
    }
    return issues;
  }

  async submitRequest(request: ExecutionAuthorizationRequest): Promise<AuthorizationSubmissionResult> {
    const envelope = await this.store.loadEnvelope(request.authorizationIdentifier);
    if (envelope === null) {
      throw new Error("用户授权信封不存在：" + request.authorizationIdentifier);
    }
    const evaluation = evaluateExecutionRequestAgainstEnvelope({
      envelope,
      request,
      nowIso: this.nowIso(),
    });
    const summary = buildUserFacingAuthorizationSummary({ envelope, request, evaluation });
    await this.store.saveRequest(request);
    return {
      status:
        evaluation.issues.length > 0
          ? "blocked"
          : evaluation.requiresUserEscalation
            ? "needs-user-decision"
            : "ready-for-supervisor",
      evaluation,
      summary,
    };
  }

  async recordUserDecision(
    decision: UserAuthorizationDecision,
  ): Promise<{ readonly status: AuthorizationFlowStatus; readonly issues: ReadonlyArray<string> }> {
    const request = await this.store.loadRequest(decision.requestIdentifier);
    if (request === null) throw new Error("执行请求不存在：" + decision.requestIdentifier);
    if (request.authorizationIdentifier !== decision.authorizationIdentifier) {
      return { status: "blocked", issues: ["用户决定与请求授权标识不一致"] };
    }
    await this.store.saveUserDecision(decision);
    return {
      status: decision.decision === "approved" ? "needs-user-decision" : "denied",
      issues: [],
    };
  }

  /** T3：二级 Agent 的确定性监管；不自由裁量。 */
  async decideAutomatically(
    requestIdentifier: string,
  ): Promise<{ readonly status: AuthorizationFlowStatus; readonly issues: ReadonlyArray<string> }> {
    const request = await this.store.loadRequest(requestIdentifier);
    if (request === null) throw new Error("执行请求不存在：" + requestIdentifier);
    const envelope = await this.store.loadEnvelope(request.authorizationIdentifier);
    if (envelope === null) throw new Error("用户授权信封不存在");
    const userDecision = await this.store.loadUserDecision(requestIdentifier);
    const decision = buildSupervisorAuthorizationDecision({
      envelope,
      request,
      userDecision,
      nowIso: this.nowIso(),
    });
    return await this.recordSupervisorDecision(decision);
  }

  async recordSupervisorDecision(
    decision: SupervisorAuthorizationDecision,
  ): Promise<{ readonly status: AuthorizationFlowStatus; readonly issues: ReadonlyArray<string> }> {
    const request = await this.store.loadRequest(decision.requestIdentifier);
    if (request === null) throw new Error("执行请求不存在：" + decision.requestIdentifier);
    const envelope = await this.store.loadEnvelope(request.authorizationIdentifier);
    if (envelope === null) throw new Error("用户授权信封不存在");
    const userDecision = await this.store.loadUserDecision(decision.requestIdentifier);
    const issues = validateSupervisorAuthorizationDecision({
      envelope,
      request,
      decision,
      isUserApproved: userDecision?.decision === "approved",
    });
    if (issues.length === 0) {
      await this.store.saveDecision(decision);
    }
    return {
      status:
        issues.length > 0
          ? decision.decision === "escalated"
            ? "needs-user-decision"
            : "blocked"
          : decision.decision === "approved"
            ? "approved"
            : decision.decision === "denied"
              ? "denied"
              : "needs-user-decision",
      issues,
    };
  }

  async recordReceipt(
    receipt: ExecutionAuthorizationReceipt,
  ): Promise<{ readonly status: AuthorizationFlowStatus; readonly issues: ReadonlyArray<string> }> {
    const request = await this.store.loadRequest(receipt.requestIdentifier);
    if (request === null) throw new Error("执行请求不存在：" + receipt.requestIdentifier);
    const decision = await this.store.loadDecision(receipt.requestIdentifier);
    if (decision === null) throw new Error("监管决定不存在：" + receipt.requestIdentifier);
    const issues = validateExecutionAuthorizationReceipt({
      request,
      receipt,
      approvedDecision: decision,
    });
    if (issues.length === 0) {
      await this.store.saveReceipt(receipt);
    }
    return {
      status: issues.length === 0 ? "completed" : "receipt-rejected",
      issues,
    };
  }

  async getUserSummary(
    requestIdentifier: string,
  ): Promise<UserFacingAuthorizationSummary | null> {
    const request = await this.store.loadRequest(requestIdentifier);
    if (request === null) return null;
    const envelope = await this.store.loadEnvelope(request.authorizationIdentifier);
    if (envelope === null) return null;
    const evaluation = evaluateExecutionRequestAgainstEnvelope({
      envelope,
      request,
      nowIso: this.nowIso(),
    });
    return buildUserFacingAuthorizationSummary({ envelope, request, evaluation });
  }
}
