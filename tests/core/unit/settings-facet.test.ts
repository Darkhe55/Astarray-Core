/**
 * P2 续（2026-11-30）：设置变更子门面的反例。
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SettingsFacet, type SettingsFacetHost } from "../../../packages/core/src/public-sdk-facets/settings-facet.js";

/** 一个形状合法、可由控制面受理的 `permission-profile-default` 提案。 */
function buildProposal(overrides: Record<string, unknown> = {}) {
  return {
    settingKey: "permission-profile-default",
    proposedValueJson: JSON.stringify({ kind: "builtin", profileId: "standard" }),
    scopeKind: "persistent-default",
    sourceKind: "authenticated-user",
    isExplicitUserInstruction: true,
    changeIdentifier: "change-1",
    expectedRevision: 0,
    currentRevision: 0,
    riskKinds: [],
    ...overrides,
  } as never;
}

describe("P2 续：设置变更子门面", () => {
  let stateDirectory: string;

  beforeEach(async () => {
    stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "settings-facet-"));
  });

  afterEach(async () => {
    await fs.rm(stateDirectory, { recursive: true, force: true });
  });

  function buildHost(overrides: Partial<SettingsFacetHost> = {}) {
    const host: SettingsFacetHost = {
      assertOpen: vi.fn(),
      stateDirectory,
      createPublicError: (errorCode, message) => {
        const error = new Error(message);
        (error as Error & { errorCode?: string }).errorCode = errorCode;
        return error;
      },
      switchPermissionProfile: vi.fn(async () => undefined) as never,
      getCurrentPermissionProfileReference: vi.fn(async () => ({
        kind: "builtin",
        profileId: "standard",
      })) as never,
      ...overrides,
    };
    return { host: host as never as SettingsFacetHost, rawHost: host };
  }

  it("① 无状态目录 ⇒ state-directory-required（不假装成功）", async () => {
    const { host } = buildHost({ stateDirectory: null });
    const facet = new SettingsFacet(host);
    await expect(
      facet.applyChatSettingChange({ proposal: buildProposal() }),
    ).rejects.toMatchObject({ errorCode: "state-directory-required" });
  });

  it("② 受理 ⇒ 切换权限组、读回一致、账目 revision 前移并落盘", async () => {
    const { host, rawHost } = buildHost();
    const facet = new SettingsFacet(host);
    const result = await facet.applyChatSettingChange({ proposal: buildProposal() });
    expect(result.outcome.kind).toBe("applied");
    expect(rawHost.switchPermissionProfile).toHaveBeenCalledWith({
      kind: "builtin",
      profileId: "standard",
    });
    const ledgerRaw = await fs.readFile(
      path.join(stateDirectory, "config-chat", "setting-change-ledger.json"),
      "utf8",
    );
    const ledger = JSON.parse(ledgerRaw) as { revision: number; entries: unknown[] };
    expect(ledger.revision).toBe(1);
    expect(ledger.entries).toHaveLength(1);
  });

  it("③ 读回不一致 ⇒ 失败且账目 revision 不前移（不谎报已生效）", async () => {
    const { host } = buildHost({
      getCurrentPermissionProfileReference: vi.fn(async () => ({
        kind: "builtin",
        profileId: "other",
      })) as never,
    });
    const facet = new SettingsFacet(host);
    const result = await facet.applyChatSettingChange({ proposal: buildProposal() });
    expect(result.outcome.kind).toBe("failed");
    const ledgerRaw = await fs.readFile(
      path.join(stateDirectory, "config-chat", "setting-change-ledger.json"),
      "utf8",
    );
    const ledger = JSON.parse(ledgerRaw) as { revision: number };
    expect(ledger.revision).toBe(0);
  });

  it("④ 非白名单设置键 ⇒ 显式失败（不静默成功）", async () => {
    const { host, rawHost } = buildHost();
    const facet = new SettingsFacet(host);
    const result = await facet.applyChatSettingChange({
      proposal: buildProposal({ settingKey: "model-default" }),
    });
    /** 不在公开白名单 ⇒ 契约层直接 rejected（不是 applied，也不触达切换）。 */
    expect(result.outcome.kind).toBe("rejected");
    expect(rawHost.switchPermissionProfile).not.toHaveBeenCalled();
  });

  it("⑤ 值不是合法 PermissionProfileReference ⇒ 失败（不猜测）", async () => {
    const { host, rawHost } = buildHost();
    const facet = new SettingsFacet(host);
    const result = await facet.applyChatSettingChange({
      proposal: buildProposal({ proposedValueJson: JSON.stringify({ kind: "weird" }) }),
    });
    expect(result.outcome.kind).toBe("failed");
    expect(rawHost.switchPermissionProfile).not.toHaveBeenCalled();
  });

  it("⑥ 关闭态 ⇒ 先拒绝（不触达账目与切换）", async () => {
    const { host, rawHost } = buildHost({
      assertOpen: () => {
        throw new Error("application-closed");
      },
    });
    const facet = new SettingsFacet(host);
    await expect(
      facet.applyChatSettingChange({ proposal: buildProposal() }),
    ).rejects.toThrow("application-closed");
    expect(rawHost.switchPermissionProfile).not.toHaveBeenCalled();
    await expect(
      fs.access(path.join(stateDirectory, "config-chat", "setting-change-ledger.json")),
    ).rejects.toThrow();
  });
});
