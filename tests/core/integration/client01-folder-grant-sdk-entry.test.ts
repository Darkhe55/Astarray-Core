/**
 * CLIENT-01 FOLDER-01-03（2026-11-30，NEXT60 R24）：**文件夹授权的公开入口**。
 *
 * 卡内状态：01-01 纯判定、01-02 存储与复检已落地，但 **01-03（SDK/CLI 共用入口）未开始**
 * ⇒ 判定与存储只能被内部工具使用，产品路径不可达。本文件先红后绿。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";

let baseDirectory: string;
let application: AstarrayApplicationFacade;

beforeEach(async () => {
  baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-folder-sdk-"));
  application = await AstarrayApplicationFacade.create({
    stateDirectory: baseDirectory,
    mode: "assist",
    runtime: "mock",
    useFeedbackProcess: false,
  });
});

afterEach(async () => {
  await application.shutdown().catch(() => undefined);
  await fs.rm(baseDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const registeredRoots = [{ projectIdentifier: "p1", rootPath: "/work/p1" }];

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    projectIdentifier: "p1",
    requestedPath: "/outside/shared",
    permissionKind: "read-only",
    includesSubdirectories: true,
    durationKind: "until-revoked",
    proposedBy: "user",
    resolvedRealPath: null,
    ...overrides,
  } as never;
}

describe("CLIENT-01 FOLDER-01-03：门面授权入口", () => {
  it("① 签发 ⇒ 可列出 ⇒ 复检允许只读（写被拒）", async () => {
    const issued = await application.issueFolderGrant({
      candidate: candidate(),
      registeredRoots,
      grantIdentifier: "grant-1",
      projectRevision: 1,
      issuedAtIso: "2026-11-30T00:00:00.000Z",
      isHumanConfirmed: true,
    });
    expect(issued.kind).toBe("issued");

    const read = await application.listFolderGrants({ projectIdentifier: "p1" });
    expect(read.kind).toBe("valid");
    if (read.kind !== "valid") return;
    expect(read.collection.grants).toHaveLength(1);

    const allowed = await application.evaluateFolderGrant({
      projectIdentifier: "p1",
      targetPath: "/outside/shared/docs/x.md",
      requiredPermission: "read-only",
      projectRevision: 1,
      nowIso: "2026-11-30T00:00:10.000Z",
    });
    expect(allowed).toMatchObject({ outcome: "allowed" });

    const writeDenied = await application.evaluateFolderGrant({
      projectIdentifier: "p1",
      targetPath: "/outside/shared/docs/x.md",
      requiredPermission: "read-write",
      projectRevision: 1,
      nowIso: "2026-11-30T00:00:10.000Z",
    });
    expect(writeDenied).toMatchObject({ outcome: "denied", reasonCode: "permission-not-granted" });
  });

  it("② 未经用户确认 ⇒ 拒绝签发（模型转述不是签字）", async () => {
    const issued = await application.issueFolderGrant({
      candidate: candidate({ proposedBy: "model" }),
      registeredRoots,
      grantIdentifier: "grant-2",
      projectRevision: 1,
      issuedAtIso: "2026-11-30T00:00:00.000Z",
      isHumanConfirmed: false,
    });
    expect(issued.kind).toBe("rejected");
  });

  it("③ 撤销后复检 ⇒ denied(revoked)，历史记录保留", async () => {
    await application.issueFolderGrant({
      candidate: candidate(),
      registeredRoots,
      grantIdentifier: "grant-3",
      projectRevision: 1,
      issuedAtIso: "2026-11-30T00:00:00.000Z",
      isHumanConfirmed: true,
    });
    const revoked = await application.revokeFolderGrant({
      projectIdentifier: "p1",
      grantIdentifier: "grant-3",
      revokedAtIso: "2026-11-30T00:01:00.000Z",
      reason: "用户收回",
    });
    expect(revoked.kind).toBe("revoked");

    const decision = await application.evaluateFolderGrant({
      projectIdentifier: "p1",
      targetPath: "/outside/shared/docs/x.md",
      requiredPermission: "read-only",
      projectRevision: 1,
      nowIso: "2026-11-30T00:02:00.000Z",
    });
    expect(decision).toMatchObject({ outcome: "denied", reasonCode: "revoked" });
  });
});
