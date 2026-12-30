/**
 * 作用域设置（上下文预算/恢复条目）子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 updateScopedContextBudget / restoreScopedSettingsRecoveryEntry（行为逐字保留）；
 * DomainError 映射为公共错误。
 */
import { DomainError } from "../core/errors.js";
import type { ScopedSettingsDocument } from "../orchestration/scoped-settings-store.js";

export interface ScopedSettingsFacetHost {
  assertOpen(): void;
  readonly runtime: {
    getAuthenticatedUserId(): string | null;
    readonly scopedSettingsStore: {
      restoreRecoveryEntry(input: {
        recordedAtIso: string;
        expectedRevision: number;
      }): Promise<ScopedSettingsDocument>;
      listRecoveryEntries(): Promise<
        Array<{
          readonly recordedAtIso: string;
          readonly reason: string;
          readonly previous: { readonly revision: number };
        }>
      >;
      updateContext(input: {
        scope: "project" | "session";
        identifier: string;
        expectedRevision: number;
        configuredMaximumGlobalContextTokenCount: number;
        updatedByUserId: string;
      }): Promise<ScopedSettingsDocument>;
    };
    confirmScopedPermissionChange(input: {
      previewIdentifier: string;
      fingerprint: string;
      expectedRevision: number;
    }): Promise<ScopedSettingsDocument>;
  };
  createPublicError(errorCode: string, message: string): Error;
}

export class ScopedSettingsFacet {
  constructor(private readonly host: ScopedSettingsFacetHost) {}

async updateScopedContextBudget(input: {
    scope: "project" | "session";
    identifier: string;
    expectedRevision: number;
    configuredMaximumGlobalContextTokenCount: number;
  }): Promise<ScopedSettingsDocument> {
    this.host.assertOpen();
    try {
      return await this.host.runtime.scopedSettingsStore.updateContext({
        ...input,
        updatedByUserId: "authenticated-user",
      });
    } catch (error) {
      if (error instanceof DomainError) {
        throw this.host.createPublicError(error.errorCode, error.message);
      }
      throw error;
    }
  }

async restoreScopedSettingsRecoveryEntry(input: {
    recordedAtIso: string;
    expectedRevision: number;
  }): Promise<ScopedSettingsDocument> {
    this.host.assertOpen();
    const subject = this.host.runtime.getAuthenticatedUserId();
    if (subject === null) {
      throw this.host.createPublicError(
        "task-sequence-permission-denied",
        "恢复作用域配置需要已认证主体。",
      );
    }
    try {
      return await this.host.runtime.scopedSettingsStore.restoreRecoveryEntry(input);
    } catch (error) {
      if (error instanceof DomainError) {
        throw this.host.createPublicError(error.errorCode, error.message);
      }
      throw error;
    }
  }

async listScopedSettingsRecoveryEntries(): Promise<
    Array<{
      recordedAtIso: string;
      reason: string;
      previousRevision: number;
    }>
  > {
    this.host.assertOpen();
    const entries = await this.host.runtime.scopedSettingsStore.listRecoveryEntries();
    return entries.map((entry) => ({
      recordedAtIso: entry.recordedAtIso,
      reason: entry.reason,
      previousRevision: entry.previous.revision,
    }));
  }

async confirmScopedPermissionChange(input: {
    previewIdentifier: string;
    fingerprint: string;
    expectedRevision: number;
  }): Promise<ScopedSettingsDocument> {
    this.host.assertOpen();
    try {
      return await this.host.runtime.confirmScopedPermissionChange(input);
    } catch (error) {
      if (error instanceof DomainError) {
        throw this.host.createPublicError(error.errorCode, error.message);
      }
      throw error;
    }
  }
}
