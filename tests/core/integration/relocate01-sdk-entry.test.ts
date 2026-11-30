/**
 * RELOCATE-01-03（2026-11-30，NEXT60 R26）：**重定位服务的公开入口**。
 *
 * 卡面"GUI 共用服务待接"：服务与 CLI 都已存在，但门面/runtime 没有入口
 * ⇒ SDK/GUI 无法在用户确认后落库重定位。本文件先红后绿。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import { ProjectLocationRegistrationStore } from "../../../packages/core/src/orchestration/project-location-registration-store.js";

let baseDirectory: string;
let stateDirectory: string;
let store: ProjectLocationRegistrationStore;

beforeEach(async () => {
  baseDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-relocate-sdk-"));
  stateDirectory = path.join(baseDirectory, ".astarray");
  store = new ProjectLocationRegistrationStore({ baseDirectory: stateDirectory });
  await store.writeWithBackup({
    schemaVersion: 1,
    projectIdentifier: "p1",
    deviceIdentifier: "device-1",
    rootPath: path.join(baseDirectory, "old-root"),
    previousRootPath: null,
    locationRevision: 1,
    confirmedBy: "user",
    confirmedAtIso: "2026-11-30T00:00:00.000Z",
  });
});

afterEach(async () => {
  await fs.rm(baseDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("RELOCATE-01-03：门面重定位入口", () => {
  it("① 用户确认 ⇒ 落库新根，保留旧根且 revision+1", async () => {
    const newRoot = path.join(baseDirectory, "new-root");
    await fs.mkdir(newRoot, { recursive: true });
    const application = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      const outcome = await application.relocateProjectRegistration({
        projectIdentifier: "p1",
        newRootPath: newRoot,
        observedProjectIdentifierAtNewRoot: "p1",
        isNewRootAccessible: true,
        expectedLocationRevision: 1,
        isHumanConfirmed: true,
      });
      expect(outcome.kind).toBe("applied");
      if (outcome.kind !== "applied") return;
      expect(outcome.registration.rootPath).toBe(newRoot);
      expect(outcome.registration.locationRevision).toBe(2);
      const readBack = await store.read("p1");
      expect(readBack.kind).toBe("valid");
      if (readBack.kind !== "valid") return;
      expect(readBack.registration.rootPath).toBe(newRoot);
      expect(readBack.registration.previousRootPath).not.toBeNull();
    } finally {
      await application.shutdown().catch(() => undefined);
    }
  });

  it("② 未经用户确认 ⇒ 拒绝且不写登记（旧根保留）", async () => {
    const application = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      const outcome = await application.relocateProjectRegistration({
        projectIdentifier: "p1",
        newRootPath: path.join(baseDirectory, "new-root"),
        observedProjectIdentifierAtNewRoot: "p1",
        isNewRootAccessible: true,
        expectedLocationRevision: 1,
        isHumanConfirmed: false,
      });
      expect(outcome.kind).toBe("rejected");
      const readBack = await store.read("p1");
      expect(readBack.kind).toBe("valid");
      if (readBack.kind !== "valid") return;
      expect(readBack.registration.rootPath).toBe(path.join(baseDirectory, "old-root"));
    } finally {
      await application.shutdown().catch(() => undefined);
    }
  });

  it("③ 新根不可达 ⇒ 拒绝(new-root-not-accessible)", async () => {
    const application = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "mock",
      useFeedbackProcess: false,
    });
    try {
      const outcome = await application.relocateProjectRegistration({
        projectIdentifier: "p1",
        newRootPath: path.join(baseDirectory, "missing-root"),
        observedProjectIdentifierAtNewRoot: "p1",
        isNewRootAccessible: false,
        expectedLocationRevision: 1,
        isHumanConfirmed: true,
      });
      expect(outcome).toMatchObject({ kind: "rejected", reasonCode: "new-root-not-accessible" });
    } finally {
      await application.shutdown().catch(() => undefined);
    }
  });
});
