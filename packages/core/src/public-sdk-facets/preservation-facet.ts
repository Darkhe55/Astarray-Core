/**
 * P2 续（2026-11-29）：**本地保全（GIT-PRESERVE-03）子门面**。
 *
 * 从 `public-sdk.ts` 抽出五个保全方法：
 * `recordRemoteSyncOutcome`、`listLocalPreservationPoints`、`readLocalPreservationPoint`、
 * `verifyLocalPreservationIntegrity`、`restoreLocalPreservationPoint`。
 *
 * 形态：**纯委托组**——全部行为在 `localPreservationService`；本 facet 只做参数整形、
 * 结果投影与领域错误转换（`DomainError → 公开错误`，非领域错误原样抛）。
 */
import type { LocalPreservationManifest } from "../orchestration/local-preservation-service.js";
import type { RemoteSyncFailureClass, RemoteSyncStatus } from "../orchestration/local-preservation-service.js";
import type {
  PublicLocalPreservationIntegrityReport,
  PublicLocalPreservationPoint,
  PublicLocalPreservationRecordResult,
  PublicLocalPreservationRestoreResult,
} from "../public-sdk-types.js";

export interface PreservationFacetHost {
  assertOpen(): void;
  createPublicError(errorCode: string, message: string): Error;
  /** `DomainError` ⇒ 公开错误；非领域错误 ⇒ null（调用方原样重抛）。 */
  toPublicError(error: unknown): Error | null;
  nowIso(): string;
  readonly service: {
    preserveAfterRemoteSyncOutcome(input: {
      missionId: string;
      repositoryPath: string;
      worktreePath: string | null;
      reason: string;
      remoteSyncOutcome: {
        status: RemoteSyncStatus;
        remoteName: string | null;
        branchName: string | null;
        attemptCount: number;
        lastFailureClass: RemoteSyncFailureClass | null;
        observedAtIso: string;
        observedFailureMessage: string | null;
      };
    }): Promise<{
      shouldPreserve: boolean;
      isReused: boolean;
      manifest: LocalPreservationManifest | null;
    }>;
    listPreservationPoints(missionId: string): Promise<LocalPreservationManifest[]>;
    readPreservationPoint(
      missionId: string,
      preservationPointId: string,
    ): Promise<LocalPreservationManifest>;
    verifyPreservationPointIntegrity(input: {
      missionId: string;
      preservationPointId: string;
    }): Promise<{
      isIntact: boolean;
      missingFilePaths: string[];
      mismatchedFilePaths: string[];
      failures: string[];
      checkedItemCount: number;
    }>;
    restorePreservationPoint(input: {
      missionId: string;
      preservationPointId: string;
      restoreDirectoryPath: string;
    }): Promise<{
      preservationPointId: string;
      restoreDirectoryPath: string;
      restoredUntrackedFilePaths: string[];
      restoredIndexTreeOid: string | null;
      restoredAtIso: string;
      isOriginalRepositoryRequired: boolean;
    }>;
  };
}

export class PreservationFacet {
  constructor(private readonly host: PreservationFacetHost) {}

  async recordRemoteSyncOutcome(input: {
    missionId: string;
    repositoryPath: string;
    worktreePath?: string | null;
    reason: string;
    syncStatus: RemoteSyncStatus;
    remoteName?: string | null;
    branchName?: string | null;
    attemptCount?: number;
    observedFailureMessage?: string | null;
  }): Promise<PublicLocalPreservationRecordResult> {
    this.host.assertOpen();
    const result = await this.host.service.preserveAfterRemoteSyncOutcome({
      missionId: input.missionId,
      repositoryPath: input.repositoryPath,
      worktreePath: input.worktreePath ?? null,
      reason: input.reason,
      remoteSyncOutcome: {
        status: input.syncStatus,
        remoteName: input.remoteName ?? null,
        branchName: input.branchName ?? null,
        attemptCount: input.attemptCount ?? 1,
        lastFailureClass: input.syncStatus.startsWith("failed-")
          ? (input.syncStatus as RemoteSyncFailureClass)
          : null,
        observedAtIso: this.host.nowIso(),
        observedFailureMessage: input.observedFailureMessage ?? null,
      },
    });
    return {
      shouldPreserve: result.shouldPreserve,
      isReused: result.isReused,
      point: result.manifest === null ? null : this.toPublicPoint(result.manifest),
    };
  }

  async listLocalPreservationPoints(
    missionId: string,
  ): Promise<PublicLocalPreservationPoint[]> {
    this.host.assertOpen();
    const manifests = await this.host.service.listPreservationPoints(missionId);
    return manifests.map((manifest) => this.toPublicPoint(manifest));
  }

  async readLocalPreservationPoint(input: {
    missionId: string;
    preservationPointId: string;
  }): Promise<PublicLocalPreservationPoint> {
    this.host.assertOpen();
    return this.toPublicPoint(
      await this.callPreservationOperation(() =>
        this.host.service.readPreservationPoint(input.missionId, input.preservationPointId),
      ),
    );
  }

  async verifyLocalPreservationIntegrity(input: {
    missionId: string;
    preservationPointId: string;
  }): Promise<PublicLocalPreservationIntegrityReport> {
    this.host.assertOpen();
    const report = await this.callPreservationOperation(() =>
      this.host.service.verifyPreservationPointIntegrity(input),
    );
    return {
      isIntact: report.isIntact,
      missingFilePaths: [...report.missingFilePaths],
      mismatchedFilePaths: [...report.mismatchedFilePaths],
      failures: [...report.failures],
      checkedItemCount: report.checkedItemCount,
    };
  }

  /** 独立恢复到新目录（拒绝覆盖非空目标；不依赖原仓库）。 */
  async restoreLocalPreservationPoint(input: {
    missionId: string;
    preservationPointId: string;
    restoreDirectoryPath: string;
  }): Promise<PublicLocalPreservationRestoreResult> {
    this.host.assertOpen();
    const result = await this.callPreservationOperation(() =>
      this.host.service.restorePreservationPoint(input),
    );
    return {
      preservationPointId: result.preservationPointId,
      restoreDirectoryPath: result.restoreDirectoryPath,
      restoredUntrackedFilePaths: [...result.restoredUntrackedFilePaths],
      restoredIndexTreeOid: result.restoredIndexTreeOid,
      restoredAtIso: result.restoredAtIso,
      isOriginalRepositoryRequired: result.isOriginalRepositoryRequired,
    };
  }

  private async callPreservationOperation<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      const publicError = this.host.toPublicError(error);
      if (publicError !== null) throw publicError;
      throw error;
    }
  }

  private toPublicPoint(
    manifest: LocalPreservationManifest,
  ): PublicLocalPreservationPoint {
    return {
      preservationPointId: manifest.preservationPointId,
      missionId: manifest.missionId,
      status: manifest.localPreservation.status,
      remoteSyncStatus: manifest.remoteSync.status,
      createdAtIso: manifest.createdAtIso,
      restoredAtIso: manifest.restoredAtIso,
      referenceNames: manifest.repository.referenceOids.map(
        (reference) => reference.referenceName,
      ),
      untrackedFileCount: manifest.untrackedFiles.length,
      hasStagedChanges: manifest.index.cachedPatchPath !== null,
      hasUnstagedChanges: manifest.worktreeChanges.unstagedPatchPath !== null,
      hasObjectArchive: manifest.objectArchive.filePath !== null,
      integrityFailures: [...manifest.localPreservation.integrityResult.failures],
    };
  }
}
