/**
 * 工具包生命周期子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 updateToolPackageLifecycle（行为/签名逐字保留）：lock/enable/disable/upgrade/rollback 转发到
 * runtime.toolPackageLifecycleService。
 */
import type { ToolPackageLifecycleService } from "../toolkit/tool-package-lifecycle-service.js";

export interface ToolPackageFacetHost {
  assertOpen(): void;
  readonly runtime: {
    readonly toolPackageLifecycleService: ToolPackageLifecycleService;
  };
}

export class ToolPackageFacet {
  constructor(private readonly host: ToolPackageFacetHost) {}

async updateToolPackageLifecycle(input:
    | { action: "lock"; projectIdentifier: string; toolPackageId: string; version: number; contentHash: string }
    | { action: "enable"; projectIdentifier: string; toolPackageId: string; version: number }
    | { action: "disable"; projectIdentifier: string; toolPackageId: string }
    | {
        action: "upgrade";
        projectIdentifier: string;
        toolPackageId: string;
        targetVersion: number;
        targetContentHash: string;
        isReauthorized: boolean;
      }
    | { action: "rollback"; projectIdentifier: string; toolPackageId: string; targetVersion: number }
  ) {
    this.host.assertOpen();
    const service = this.host.runtime.toolPackageLifecycleService;
    switch (input.action) {
      case "lock":
        return service.lock(input);
      case "enable":
        return service.enable(input);
      case "disable":
        return service.disable(input);
      case "upgrade":
        return service.upgrade(input);
      case "rollback":
        return service.rollback(input);
    }
  }
}
