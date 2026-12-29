/**
 * 运行时诊断只读视图子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 getRuntimeDiagnostics（行为逐字保留）：纯投影，不修改状态。
 */

export interface RuntimeDiagnosticsFacetHost {
  readonly runtime: {
    readonly runtimeKind: "mock" | "provider";
    readonly isFeedbackProcessIndependent: boolean;
    readonly requiresCompletionControlEvent: boolean;
    readonly hasBackupDeletionControlPort: boolean;
    readonly hasInstallationUserPort: boolean;
    readonly authenticatedUserSource: "explicit" | "host" | "absent";
    readonly authenticatedUserId: string | null;
    readonly mainAgentInstanceId: string;
  };
}

export class RuntimeDiagnosticsFacet {
  constructor(private readonly host: RuntimeDiagnosticsFacetHost) {}

getRuntimeDiagnostics(): {
    runtimeKind: "mock" | "provider";
    isFeedbackProcessIndependent: boolean;
    requiresCompletionControlEvent: boolean;
    hasBackupDeletionControlPort: boolean;
    hasInstallationUserPort: boolean;
    authenticatedUserSource: "explicit" | "host" | "absent";
    authenticatedUserId: string | null;
    mainAgentInstanceId: string;
  } {
    return {
      runtimeKind: this.host.runtime.runtimeKind,
      isFeedbackProcessIndependent: this.host.runtime.isFeedbackProcessIndependent,
      requiresCompletionControlEvent: this.host.runtime.requiresCompletionControlEvent,
      hasBackupDeletionControlPort: this.host.runtime.hasBackupDeletionControlPort,
      hasInstallationUserPort: this.host.runtime.hasInstallationUserPort,
      authenticatedUserSource: this.host.runtime.authenticatedUserSource,
      authenticatedUserId: this.host.runtime.authenticatedUserId,
      mainAgentInstanceId: this.host.runtime.mainAgentInstanceId,
    };
  }
}
