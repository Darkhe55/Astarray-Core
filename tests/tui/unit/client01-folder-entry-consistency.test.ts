/**
 * CLIENT-01 FOLDER-01-03（2026-11-30，NEXT60 R25）：**CLI 与 SDK 入口共用同一存储**。
 *
 * 卡面"FOLDER-01-03 未开始"已过期：CLI 入口 2026-10-18 R15 已落地，SDK 入口 R24 补齐。
 * 本文件验证两者**不是两套实现**：CLI 签发的授权，SDK 立刻可见；SDK 撤销后 CLI 复检拒绝。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import {
  executeFolderApproveCommand,
  executeFolderCheckCommand,
} from "../../../packages/tui/src/cli/folder-command.js";

let stateDirectory: string;
let stdoutText: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-folder-consistency-"));
  stdoutText = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => {
    stdoutText += String(chunk);
    return true;
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("CLIENT-01：CLI 与 SDK 共用文件夹授权", () => {
  it("① CLI approve ⇒ SDK list 立即可见（同一存储）", async () => {
    const exitCode = await executeFolderApproveCommand({
      stateDirectory,
      projectIdentifier: "p1",
      requestedPath: "/outside/shared",
      permissionKind: "read-only",
      includesSubdirectories: true,
      durationKind: "until-revoked",
      grantIdentifier: "grant-1",
      projectRevision: 1,
      expiresAtIso: null,
      registeredRoots: [{ projectIdentifier: "p1", rootPath: "/work/p1" }],
      isJsonOutput: true,
    });
    expect(exitCode).toBe(0);

    const application = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      const read = await application.listFolderGrants({ projectIdentifier: "p1" });
      expect(read.kind).toBe("valid");
      if (read.kind !== "valid") return;
      expect(read.collection.grants).toHaveLength(1);
      expect(read.collection.grants[0]?.grantIdentifier).toBe("grant-1");
    } finally {
      await application.shutdown().catch(() => undefined);
    }
  });

  it("② SDK 撤销 ⇒ CLI check 拒绝且非 0 退出（fail-closed）", async () => {
    const application = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      const issued = await application.issueFolderGrant({
        candidate: {
          projectIdentifier: "p1",
          requestedPath: "/outside/shared",
          permissionKind: "read-only",
          includesSubdirectories: true,
          durationKind: "until-revoked",
          proposedBy: "user",
          resolvedRealPath: null,
        },
        registeredRoots: [{ projectIdentifier: "p1", rootPath: "/work/p1" }],
        grantIdentifier: "grant-2",
        projectRevision: 1,
        issuedAtIso: "2026-11-30T00:00:00.000Z",
        isHumanConfirmed: true,
      });
      expect(issued.kind).toBe("issued");
      await application.revokeFolderGrant({
        projectIdentifier: "p1",
        grantIdentifier: "grant-2",
        revokedAtIso: "2026-11-30T00:01:00.000Z",
        reason: "用户收回",
      });
    } finally {
      await application.shutdown().catch(() => undefined);
    }

    const exitCode = await executeFolderCheckCommand({
      stateDirectory,
      projectIdentifier: "p1",
      targetPath: "/outside/shared/docs/x.md",
      requiredPermission: "read-only",
      projectRevision: 1,
      isJsonOutput: true,
    });
    expect(exitCode).not.toBe(0);
    expect(JSON.parse(stdoutText)).toMatchObject({ outcome: "denied", reasonCode: "revoked" });
  });
});
