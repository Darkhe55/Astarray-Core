/**
 * 作用域权限设置子门面（2026-12-25，拆分自 public-sdk.ts）。
 *
 * 抽出 updateScopedPermission（行为/签名/错误码逐字保留）：认证主体校验 → 放宽权限检测 →
 * scoped 存储更新；DomainError 映射为公共错误。
 */
import { DomainError } from "../core/errors.js";
import type { ScopedPermissionChangePreview } from "../orchestration/scoped-permission-change-service.js";
import type { ScopedSettingsDocument } from "../orchestration/scoped-settings-store.js";

export interface ScopedPermissionFacetHost {
  assertOpen(): void;
  readonly runtime: {
    getAuthenticatedUserId(): string | null;
    isScopedPermissionChangeWidening(input: {
      permissionProfileId: string;
      scope: "project" | "session";
      identifier: string;
    }): Promise<boolean>;
    readonly scopedSettingsStore: {
      updatePermission(input: {
        scope: "project" | "session";
        identifier: string;
        expectedRevision: number;
        permissionProfileId: string | null;
        updatedByUserId: string;
      }): Promise<ScopedSettingsDocument>;
    };
    previewScopedPermissionChange(input: {
      scope: "project" | "session";
      identifier: string;
      permissionProfileId: string;
      expectedRevision: number;
    }): Promise<ScopedPermissionChangePreview>;
  };
  createPublicError(errorCode: string, message: string): Error;
}

export class ScopedPermissionFacet {
  constructor(private readonly host: ScopedPermissionFacetHost) {}

async updateScopedPermission(input: {
    scope: "project" | "session";
    identifier: string;
    expectedRevision: number;
    permissionProfileId: string | null;
  }): Promise<ScopedSettingsDocument> {
    this.host.assertOpen();
    const subject = this.host.runtime.getAuthenticatedUserId();
    if (subject === null) {
      throw this.host.createPublicError(
        "task-sequence-permission-denied",
        "作用域权限写入需要已认证主体。",
      );
    }
    if (
      input.permissionProfileId !== null &&
      (await this.host.runtime.isScopedPermissionChangeWidening({
        permissionProfileId: input.permissionProfileId,
        scope: input.scope,
        identifier: input.identifier,
      }))
    ) {
      throw this.host.createPublicError(
        "permission-widening-confirmation-required",
        "该变更为放宽权限：请先预览并由用户单独确认。",
      );
    }
    try {
      return await this.host.runtime.scopedSettingsStore.updatePermission({
        ...input,
        updatedByUserId: subject,
      });
    } catch (error) {
      if (error instanceof DomainError) {
        throw this.host.createPublicError(error.errorCode, error.message);
      }
      throw error;
    }
  }

async previewScopedPermissionChange(input: {
    scope: "project" | "session";
    identifier: string;
    permissionProfileId: string;
    expectedRevision: number;
  }): Promise<ScopedPermissionChangePreview> {
    this.host.assertOpen();
    try {
      return await this.host.runtime.previewScopedPermissionChange(input);
    } catch (error) {
      if (error instanceof DomainError) {
        throw this.host.createPublicError(error.errorCode, error.message);
      }
      throw error;
    }
  }
}
