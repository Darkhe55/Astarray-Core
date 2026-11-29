/**
 * P2 续（2026-11-29）：本地保全子门面的反例。
 */
import { describe, expect, it, vi } from "vitest";

import {
  PreservationFacet,
  type PreservationFacetHost,
} from "../../../packages/core/src/public-sdk-facets/preservation-facet.js";

function buildManifest(overrides: Record<string, unknown> = {}) {
  return {
    preservationPointId: "pp-1",
    missionId: "mission-1",
    createdAtIso: "2026-11-29T10:00:00.000Z",
    restoredAtIso: null,
    localPreservation: { status: "ready", integrityResult: { failures: [] } },
    remoteSync: { status: "failed-network" },
    repository: { referenceOids: [{ referenceName: "refs/heads/main" }] },
    untrackedFiles: [{ path: "a.txt" }],
    index: { cachedPatchPath: "cached.patch" },
    worktreeChanges: { unstagedPatchPath: null },
    objectArchive: { filePath: "objects.tar" },
    ...overrides,
  };
}

function buildHost(overrides: Partial<PreservationFacetHost> = {}) {
  const service = {
    preserveAfterRemoteSyncOutcome: vi.fn(async () => ({
      shouldPreserve: true,
      isReused: false,
      manifest: buildManifest(),
    })),
    listPreservationPoints: vi.fn(async () => [buildManifest()]),
    readPreservationPoint: vi.fn(async () => buildManifest()),
    verifyPreservationPointIntegrity: vi.fn(async () => ({
      isIntact: false,
      missingFilePaths: ["missing-a"],
      mismatchedFilePaths: ["mismatch-b"],
      failures: ["hash-mismatch"],
      checkedItemCount: 3,
    })),
    restorePreservationPoint: vi.fn(async () => ({
      preservationPointId: "pp-1",
      restoreDirectoryPath: "C:/restore",
      restoredUntrackedFilePaths: ["a.txt"],
      restoredIndexTreeOid: null,
      restoredAtIso: "2026-11-29T10:05:00.000Z",
      isOriginalRepositoryRequired: false,
    })),
  };
  const host: PreservationFacetHost = {
    assertOpen: vi.fn(),
    createPublicError: (errorCode, message) => {
      const error = new Error(message);
      (error as Error & { errorCode?: string }).errorCode = errorCode;
      return error;
    },
    toPublicError: (error) => {
      const domainErrorLike = error as { errorCode?: string; message?: string };
      if (typeof domainErrorLike.errorCode !== "string") return null;
      return Object.assign(new Error(domainErrorLike.message ?? ""), {
        errorCode: domainErrorLike.errorCode,
      });
    },
    nowIso: () => "2026-11-29T10:00:00.000Z",
    service: service as never,
    ...overrides,
  };
  return { host, service };
}

describe("P2 续：本地保全子门面", () => {
  it("① 远端失败 ⇒ 保全；失败分类来自 syncStatus，观察时间来自宿主时钟", async () => {
    const { host, service } = buildHost();
    const facet = new PreservationFacet(host);
    const result = await facet.recordRemoteSyncOutcome({
      missionId: "mission-1",
      repositoryPath: "/repo",
      reason: "network-error",
      syncStatus: "failed-network",
    });
    const input = (service.preserveAfterRemoteSyncOutcome as unknown as { mock: { calls: unknown[][] } })
      .mock.calls[0]?.[0] as {
      worktreePath: string | null;
      remoteSyncOutcome: {
        lastFailureClass: string | null;
        attemptCount: number;
        observedAtIso: string;
      };
    };
    expect(input.worktreePath).toBeNull();
    expect(input.remoteSyncOutcome).toMatchObject({
      lastFailureClass: "failed-network",
      attemptCount: 1,
      observedAtIso: "2026-11-29T10:00:00.000Z",
    });
    expect(result.shouldPreserve).toBe(true);
    expect(result.point).toMatchObject({
      preservationPointId: "pp-1",
      referenceNames: ["refs/heads/main"],
      hasStagedChanges: true,
      hasUnstagedChanges: false,
      hasObjectArchive: true,
      untrackedFileCount: 1,
    });
  });

  it("② 成功且未失败 ⇒ 不保全，point=null（不伪造保全点）", async () => {
    const { host, service } = buildHost();
    (service.preserveAfterRemoteSyncOutcome as unknown as () => Promise<unknown>) = async () => ({
      shouldPreserve: false,
      isReused: false,
      manifest: null,
    });
    const facet = new PreservationFacet(host);
    const result = await facet.recordRemoteSyncOutcome({
      missionId: "mission-1",
      repositoryPath: "/repo",
      reason: "sync-ok",
      syncStatus: "succeeded" as never,
    });
    expect(result).toMatchObject({ shouldPreserve: false, point: null });
  });

  it("③ 列表投影：integrityFailures 复制、状态/时间逐字映射", async () => {
    const { host, service } = buildHost();
    (service.listPreservationPoints as unknown as () => Promise<unknown>) = async () => [
      buildManifest({
        localPreservation: { status: "incomplete", integrityResult: { failures: ["f1"] } },
      }),
    ];
    const facet = new PreservationFacet(host);
    const points = await facet.listLocalPreservationPoints("mission-1");
    expect(points[0]).toMatchObject({
      status: "incomplete",
      integrityFailures: ["f1"],
      createdAtIso: "2026-11-29T10:00:00.000Z",
    });
  });

  it("④ 读取：领域错误 ⇒ 公开错误；非领域错误 ⇒ 原对象重抛", async () => {
    const { host, service } = buildHost();
    (service.readPreservationPoint as unknown as () => Promise<unknown>) = async () => {
      throw Object.assign(new Error("保全点不存在"), { errorCode: "preservation-not-found" });
    };
    const facet = new PreservationFacet(host);
    await expect(
      facet.readLocalPreservationPoint({ missionId: "mission-1", preservationPointId: "missing" }),
    ).rejects.toMatchObject({ errorCode: "preservation-not-found" });

    const originalError = new Error("disk exploded");
    (service.readPreservationPoint as unknown as () => Promise<unknown>) = async () => {
      throw originalError;
    };
    await expect(
      facet.readLocalPreservationPoint({ missionId: "mission-1", preservationPointId: "pp-1" }),
    ).rejects.toBe(originalError);
  });

  it("⑤ 完整性校验：数组复制（调用方修改不污染报告）", async () => {
    const { host } = buildHost();
    const facet = new PreservationFacet(host);
    const report = await facet.verifyLocalPreservationIntegrity({
      missionId: "mission-1",
      preservationPointId: "pp-1",
    });
    expect(report.missingFilePaths).toEqual(["missing-a"]);
    report.missingFilePaths.push("mutated");
    const again = await facet.verifyLocalPreservationIntegrity({
      missionId: "mission-1",
      preservationPointId: "pp-1",
    });
    expect(again.missingFilePaths).toEqual(["missing-a"]);
  });

  it("⑥ 恢复：字段映射（含 null tree oid）且关闭态先拒绝", async () => {
    const { host } = buildHost();
    const facet = new PreservationFacet(host);
    const result = await facet.restoreLocalPreservationPoint({
      missionId: "mission-1",
      preservationPointId: "pp-1",
      restoreDirectoryPath: "C:/restore",
    });
    expect(result).toMatchObject({
      restoreDirectoryPath: "C:/restore",
      restoredIndexTreeOid: null,
      isOriginalRepositoryRequired: false,
    });

    const closed = buildHost({
      assertOpen: () => {
        throw new Error("application-closed");
      },
    });
    await expect(
      new PreservationFacet(closed.host).restoreLocalPreservationPoint({
        missionId: "mission-1",
        preservationPointId: "pp-1",
        restoreDirectoryPath: "C:/restore",
      }),
    ).rejects.toThrow("application-closed");
    expect(closed.service.restorePreservationPoint).not.toHaveBeenCalled();
  });
});
