/**
 * 作用域授权预览/授权子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 evaluateOperationScope / grantScopeAuthorization（行为逐字保留）；只依赖窄 runtime.scopeAuthorizationGate。
 */
import type {
  PublicOperationScopeEvaluation,
  PublicScopeAuthorizationGrant,
} from "../public-sdk-types.js";

type ScopeOperationKind =
  | "project-file-write"
  | "project-file-read"
  | "project-build-tool"
  | "dependency-install"
  | "external-software-control"
  | "process-execution"
  | "remote-publish"
  | "backup-deletion"
  | "unknown";

export interface ScopeAuthorizationFacetHost {
  assertOpen(): void;
  readonly runtime: {
    readonly scopeAuthorizationGate: {
      previewDecision(input: {
        operationKind: ScopeOperationKind;
        targetPath: string | null;
        touchesAdditionalProjectRoots?: boolean;
        hasExternalSideEffects?: boolean;
      }): Promise<PublicOperationScopeEvaluation>;
      grantUserAuthorization(input: {
        operation: { operationKind: ScopeOperationKind; targetPath: string | null };
        approvedByUserId: string;
        expiresAtIso: string | null;
      }): Promise<{ readonly receiptIdentifier: string; readonly operationFingerprint: string }>;
    };
  };
}

export class ScopeAuthorizationFacet {
  constructor(private readonly host: ScopeAuthorizationFacetHost) {}

async evaluateOperationScope(input: {
    operationKind:
      | "project-file-write"
      | "project-file-read"
      | "project-build-tool"
      | "dependency-install"
      | "external-software-control"
      | "process-execution"
      | "remote-publish"
      | "backup-deletion"
      | "unknown";
    targetPath?: string | null;
    touchesAdditionalProjectRoots?: boolean;
    hasExternalSideEffects?: boolean;
  }): Promise<PublicOperationScopeEvaluation> {
    this.host.assertOpen();
    return this.host.runtime.scopeAuthorizationGate.previewDecision({
      operationKind: input.operationKind,
      targetPath: input.targetPath ?? null,
      ...(input.touchesAdditionalProjectRoots !== undefined
        ? { touchesAdditionalProjectRoots: input.touchesAdditionalProjectRoots }
        : {}),
      ...(input.hasExternalSideEffects !== undefined
        ? { hasExternalSideEffects: input.hasExternalSideEffects }
        : {}),
    });
  }

async grantScopeAuthorization(input: {
    operationKind:
      | "project-file-write"
      | "project-file-read"
      | "project-build-tool"
      | "dependency-install"
      | "external-software-control"
      | "process-execution"
      | "remote-publish"
      | "backup-deletion"
      | "unknown";
    targetPath?: string | null;
    approvedByUserId: string;
    expiresAtIso?: string | null;
  }): Promise<PublicScopeAuthorizationGrant> {
    this.host.assertOpen();
    const grant = await this.host.runtime.scopeAuthorizationGate.grantUserAuthorization({
      operation: {
        operationKind: input.operationKind,
        targetPath: input.targetPath ?? null,
      },
      approvedByUserId: input.approvedByUserId,
      expiresAtIso: input.expiresAtIso ?? null,
    });
    return {
      receiptIdentifier: grant.receiptIdentifier,
      operationFingerprint: grant.operationFingerprint,
      approvedByUserId: input.approvedByUserId,
    };
  }
}
