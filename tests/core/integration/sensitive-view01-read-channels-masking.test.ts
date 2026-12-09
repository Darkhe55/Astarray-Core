/**
 * SENSITIVE-VIEW-01（2026-12-09）：读取类工具的**更多通道**打码反例。
 * 覆盖 searchProjectText（集成）与 gitReadonlyView（真实 git status 输出），以及统一打码入口。
 */
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PermissionDecider, SessionAuthorizationManager } from "../../../packages/core/src/core/permission-policy.js";
import { ModeMachine } from "../../../packages/core/src/core/mode-machine.js";
import { applySensitiveMaskingToReadText } from "../../../packages/core/src/tools/builtins.js";
import { LocalToolPolicyEngine } from "../../../packages/core/src/tools/local-tool-policy-engine.js";
import { PolicyWrapper } from "../../../packages/core/src/tools/policy-wrapper.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { SensitivePlaceholderVault } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { ToolRegistry } from "../../../packages/core/src/tools/registry.js";
import { BUILTIN_TOOL_DESCRIPTORS } from "../../../packages/core/src/tools/builtins.js";

const execFileAsync = promisify(execFile);
const TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

let root: string;
let workspace: string;
let stateDirectory: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-sv01-channels-"));
  workspace = path.join(root, "workspace");
  stateDirectory = path.join(root, "state");
  await fs.mkdir(workspace);
  await fs.mkdir(stateDirectory);
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function buildWrapper(input: { maskingVault: SensitivePlaceholderVault | null }) {
  const workspaceBoundary = new WorkspaceBoundary(workspace);
  const protectedStoragePolicy = new ProtectedStoragePolicy({
    stateDirectoryPath: stateDirectory,
  });
  const localToolPolicyEngine = new LocalToolPolicyEngine({
    workspaceBoundary,
    protectedStoragePolicy,
  });
  const registry = new ToolRegistry();
  registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
  const wrapper = new PolicyWrapper({
    permissionDecider: new PermissionDecider(
      new ModeMachine("devolve"),
      new SessionAuthorizationManager(),
    ),
    registry,
    workspaceBoundary,
    temporaryDirectoryPath: path.join(root, "temp"),
    workerAllowedToolNames: null,
    nowUnixSeconds: () => Math.floor(Date.now() / 1000),
    getCurrentMode: () => "devolve",
    protectedStoragePolicy,
    localToolPolicyEngine,
    ponderGitRepositoryPath: workspace,
    ...(input.maskingVault === null ? {} : { sensitivePlaceholderVault: input.maskingVault }),
  });
  return wrapper;
}

describe("SENSITIVE-VIEW-01：其他读通道", () => {
  it("① searchProjectText 命中行中的秘密 ⇒ 占位符，原文可聚焦揭示", async () => {
    await fs.writeFile(path.join(workspace, "notes.txt"), `令牌 ${TOKEN}\n`, "utf8");
    const maskingVault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-1" });
    const wrapper = buildWrapper({ maskingVault });
    const result = await wrapper.execute(
      "searchProjectText",
      JSON.stringify({ pattern: "令牌" }),
      "call-search-1",
      new AbortController().signal,
    );
    expect(result.kind).toBe("success");
    const text = (result as { outputText?: string }).outputText ?? "";
    expect(text).not.toContain(TOKEN);
    expect(text).toContain("[[SECRET:");
    expect(text).toContain("已打码");
    const placeholder = text.match(/\[\[SECRET:[^\]]+\]\]/u)![0];
    const token = maskingVault.issueFocusToken({ placeholder }).focusToken;
    expect(maskingVault.revealWithFocusToken({ focusToken: token, placeholder })).toEqual({
      isRevealed: true,
      secretText: TOKEN,
    });
  });

  it("② gitReadonlyView 的 status 输出含秘密文件 ⇒ 占位符", async () => {
    await execFileAsync("git", ["init", "--quiet"], { cwd: workspace });
    await fs.writeFile(path.join(workspace, `${TOKEN}.txt`), "content\n", "utf8");
    const maskingVault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-1" });
    const wrapper = buildWrapper({ maskingVault });
    const result = await wrapper.execute(
      "gitReadonlyView",
      JSON.stringify({ view: "status" }),
      "call-git-1",
      new AbortController().signal,
    );
    expect(result.kind).toBe("success");
    const text = (result as { outputText?: string }).outputText ?? "";
    expect(text).not.toContain(TOKEN);
    expect(text).toContain("[[SECRET:");
  });

  it("③ 统一打码入口：未装配保险库 ⇒ 原样返回（不改写）", () => {
    const outcome = applySensitiveMaskingToReadText({
      executionContext: { sensitivePlaceholderVault: null } as never,
      text: `x ${TOKEN} y`,
    });
    expect(outcome.text).toBe(`x ${TOKEN} y`);
    expect(outcome.maskedCount).toBe(0);
  });

  it("④ 统一打码入口：装配保险库 ⇒ 占位符 + 计数，不含原文", () => {
    const maskingVault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-1" });
    const outcome = applySensitiveMaskingToReadText({
      executionContext: { sensitivePlaceholderVault: maskingVault } as never,
      text: `x ${TOKEN} y`,
    });
    expect(outcome.text).not.toContain(TOKEN);
    expect(outcome.maskedCount).toBe(1);
    expect(outcome.text).toContain("[[SECRET:");
  });
});
