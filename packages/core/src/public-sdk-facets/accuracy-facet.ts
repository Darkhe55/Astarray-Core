/**
 * P2 续（2026-11-29）：**完成校验（ACCURACY-03）子门面**。
 *
 * 从 `public-sdk.ts` 抽出四个准确性方法：
 * `queryAccuracyPolicy`、`configureAccuracyPolicy`、`verifyTaskCompletion`、
 * `queryAccuracyVerificationAudit`。
 *
 * **状态语义（迁移的关键）**：
 * - `gate` 是**复用实例**：预算与幂等在同一进程内累计，多次调用不重置；
 * - `invocationContext` 是**调用期上下文**：`verifyTaskCompletion` 写入 → 交给 gate 端口读取 →
 *   `finally` 清空（成功/失败都清），语义与迁移前逐字一致。
 */
import {
  AccuracyCompletionGate,
  AccuracyPolicyError,
} from "../orchestration/accuracy-policy-store.js";
import type { AccuracyPolicy } from "../orchestration/accuracy-policy-store.js";
import type {
  AcceptanceEntry,
  AccuracyTier,
  CompletionDeclaration,
} from "../orchestration/task-accuracy-verifier.js";
import type {
  PublicAcceptanceEntry,
  PublicAccuracyPolicy,
  PublicAccuracyVerificationAuditRecord,
  PublicAccuracyVerificationResult,
  PublicEvidenceReference,
} from "../public-sdk-types.js";

/** 单次完成校验的调用上下文（由公共入口输入装配，不驻留于运行时）。 */
interface AccuracyInvocationContext {
  acceptanceEntries: AcceptanceEntry[];
  currentTaskSequenceRevision: number;
  expectedRecipientIdentifier: string;
  currentArtifactRevisions: Record<string, number>;
  isClarificationRequired: boolean;
}

export interface AccuracyFacetHost {
  assertOpen(): void;
  requireAuthenticatedUserId(): string;
  createPublicError(errorCode: string, message: string): Error;
  /** `AccuracyPolicyError` ⇒ 公开错误；其他错误 ⇒ null（调用方原样重抛）。 */
  toPublicError(error: unknown): Error | null;
  /** gate 的共享依赖（策略存储、attempt 日志、审计日志）；端口由 facet 注入。 */
  readonly gateBase: Omit<
    ConstructorParameters<typeof AccuracyCompletionGate>[0],
    "ports"
  >;
}

export class AccuracyFacet {
  private gate: AccuracyCompletionGate | null = null;
  private invocationContext: AccuracyInvocationContext | null = null;

  constructor(private readonly host: AccuracyFacetHost) {}

  /** 读取当前准确性策略（默认标准档 + 预算上界；关闭状态如实返回）。 */
  async queryAccuracyPolicy(): Promise<PublicAccuracyPolicy> {
    this.host.assertOpen();
    return this.toPublicAccuracyPolicy(await this.host.gateBase.policyStore.readPolicy());
  }

  /**
   * 配置准确性策略：仅认证用户可调用；`requestingAgentInstanceId` 非空表示 Agent 请求，
   * 降级或关闭会被拒绝（`accuracy-tier-downgrade-rejected`）。
   */
  async configureAccuracyPolicy(input: {
    tier?: AccuracyTier;
    isEnabled?: boolean;
    maximumModelCallCount?: number;
    maximumWallClockMilliseconds?: number;
    taskTierOverrides?: Record<string, AccuracyTier>;
    expectedRevision: number;
    updatedByUserId?: string;
    requestingAgentInstanceId?: string | null;
  }): Promise<PublicAccuracyPolicy> {
    this.host.assertOpen();
    try {
      const policy = await this.host.gateBase.policyStore.configurePolicy({
        tier: input.tier,
        isEnabled: input.isEnabled,
        budget: {
          ...(input.maximumModelCallCount === undefined
            ? {}
            : { maximumModelCallCount: input.maximumModelCallCount }),
          ...(input.maximumWallClockMilliseconds === undefined
            ? {}
            : { maximumWallClockMilliseconds: input.maximumWallClockMilliseconds }),
        },
        taskTierOverrides: input.taskTierOverrides,
        expectedRevision: input.expectedRevision,
        updatedByUserId: input.updatedByUserId ?? this.host.requireAuthenticatedUserId(),
        requestingAgentInstanceId: input.requestingAgentInstanceId ?? null,
      });
      return this.toPublicAccuracyPolicy(policy);
    } catch (error) {
      const publicError = this.host.toPublicError(error);
      if (publicError !== null) throw publicError;
      throw error;
    }
  }

  /**
   * 校验完成声明：关闭时返回 `quality-check-skipped(accuracy-disabled)` 且不发起校验层；
   * 标准/严格档受预算约束；同一 `completionAttemptId` 重放返回既有结论。
   */
  async verifyTaskCompletion(input: {
    taskIdentifier: string;
    completionAttemptId: string;
    taskSequenceRevision: number;
    completedEntryIdentifiers: string[];
    evidenceReferences: PublicEvidenceReference[];
    deliveredToRecipientIdentifier: string;
    understandingConfirmation?: { restatedGoal: string; confirmedAtIso: string } | null;
    acceptanceEntries: PublicAcceptanceEntry[];
    currentArtifactRevisions?: Record<string, number>;
    currentTaskSequenceRevision?: number;
    expectedRecipientIdentifier?: string;
    isClarificationRequired?: boolean;
  }): Promise<PublicAccuracyVerificationResult> {
    this.host.assertOpen();
    const declaration: CompletionDeclaration = {
      taskIdentifier: input.taskIdentifier,
      completionAttemptId: input.completionAttemptId,
      taskSequenceRevision: input.taskSequenceRevision,
      completedEntryIdentifiers: [...input.completedEntryIdentifiers],
      evidenceReferences: input.evidenceReferences.map((evidence) => ({ ...evidence })),
      understandingConfirmation: input.understandingConfirmation ?? null,
      deliveredToRecipientIdentifier: input.deliveredToRecipientIdentifier,
    };
    this.invocationContext = {
      acceptanceEntries: input.acceptanceEntries.map((entry) => ({ ...entry })),
      currentTaskSequenceRevision:
        input.currentTaskSequenceRevision ?? input.taskSequenceRevision,
      expectedRecipientIdentifier:
        input.expectedRecipientIdentifier ?? this.host.requireAuthenticatedUserId(),
      currentArtifactRevisions: { ...(input.currentArtifactRevisions ?? {}) },
      isClarificationRequired: input.isClarificationRequired ?? false,
    };
    try {
      const result = await this.createGate().verifyCompletion({ declaration });
      return {
        verdict: result.verdict,
        tier: result.tier,
        isSkipped: result.isSkipped,
        skipReason: result.skipReason,
        budgetStatus: result.budgetStatus,
        reasons: [...result.reasons],
        isIdempotentReplay: result.verification?.isIdempotentReplay ?? false,
      };
    } finally {
      this.invocationContext = null;
    }
  }

  /** 读取逐次校验审计（跨进程）；用于证明关闭/跳过时未发起校验层。 */
  async queryAccuracyVerificationAudit(input?: {
    taskIdentifier?: string;
  }): Promise<PublicAccuracyVerificationAuditRecord[]> {
    this.host.assertOpen();
    const records = await this.createGate().readVerificationAudit();
    const selected =
      input?.taskIdentifier === undefined
        ? records
        : records.filter((record) => record.taskIdentifier === input.taskIdentifier);
    return selected.map((record) => ({ ...record }));
  }

  private toPublicAccuracyPolicy(policy: AccuracyPolicy): PublicAccuracyPolicy {
    return {
      isEnabled: policy.isEnabled,
      tier: policy.tier,
      budget: { ...policy.budget },
      taskTierOverrides: { ...policy.taskTierOverrides },
      revision: policy.revision,
      updatedByUserId: policy.updatedByUserId,
      updatedAtIso: policy.updatedAtIso,
    };
  }

  private requireInvocationContext(): AccuracyInvocationContext {
    if (this.invocationContext === null) {
      throw this.host.createPublicError(
        "accuracy-invocation-missing",
        "完成校验缺少本次调用的验收上下文",
      );
    }
    return this.invocationContext;
  }

  /** 复用同一门实例：预算与幂等在同一进程内累计，不因多次调用重置。 */
  private createGate(): AccuracyCompletionGate {
    if (this.gate === null) {
      this.gate = new AccuracyCompletionGate({
        ...this.host.gateBase,
        ports: {
          getAcceptanceEntries: async () => this.requireInvocationContext().acceptanceEntries,
          getCurrentTaskSequenceRevision: async () =>
            this.requireInvocationContext().currentTaskSequenceRevision,
          getExpectedRecipientIdentifier: async () =>
            this.requireInvocationContext().expectedRecipientIdentifier,
          getArtifactRevision: async (evidence) =>
            this.requireInvocationContext().currentArtifactRevisions[
              evidence.evidenceIdentifier
            ] ?? null,
          isClarificationRequired: async () =>
            this.requireInvocationContext().isClarificationRequired,
        },
      });
    }
    return this.gate;
  }
}

export { AccuracyPolicyError };
