/**
 * SENSITIVE-VIEW-01（2026-12-09）：读取类工具由"命中即拒"改为"占位符打码 + 用户聚焦揭示"。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BackupVault } from "../../../packages/core/src/tools/backup-vault.js";
import { executeBuiltinTool } from "../../../packages/core/src/tools/builtins.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { SensitiveContentAccessPolicy } from "../../../packages/core/src/tools/sensitive-content-access-policy.js";
import {
  SensitivePlaceholderVault,
  parseSensitivePlaceholders,
} from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";

const GITHUB_TOKEN = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";

let root: string;
let workspace: string;
let temp: string;
let vaultBackup: BackupVault;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-sv01-"));
  workspace = path.join(root, "workspace");
  temp = path.join(root, "temp");
  await fs.mkdir(workspace);
  await fs.mkdir(temp);
  vaultBackup = new BackupVault({ baseDirectory: root });
  await vaultBackup.initialize();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function context(maskingVault: SensitivePlaceholderVault | null) {
  return {
    workspaceBoundary: new WorkspaceBoundary(workspace),
    temporaryDirectoryPath: temp,
    requestingAgentInstanceId: "worker:sv01",
    backupServicePort: vaultBackup,
    vault: vaultBackup,
    deletionController: null,
    protectedStoragePolicy: new ProtectedStoragePolicy({ stateDirectoryPath: root }),
    sensitiveContentAccessPolicy: new SensitiveContentAccessPolicy({}),
    requireSensitiveContentPolicy: true,
    ...(maskingVault === null ? {} : { sensitivePlaceholderVault: maskingVault }),
  };
}

describe("SENSITIVE-VIEW-01：读取打码", () => {
  it("① 普通文件里的秘密 → 占位符；原文可经聚焦凭证揭示", async () => {
    await fs.writeFile(path.join(workspace, "notes.txt"), `配置：${GITHUB_TOKEN}\n普通说明\n`, "utf8");
    const maskingVault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-1" });
    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: "notes.txt" }),
      context(maskingVault) as never,
    );
    expect(result.outputText).not.toContain(GITHUB_TOKEN);
    const placeholders = [...result.outputText.matchAll(/\[\[SECRET:[^\]]+\]\]/gu)].map((match) => match[0]);
    expect(placeholders.length).toBeGreaterThan(0);
    expect(result.outputText).toContain("已打码");
    /** 命中可能由多条规则产出（如字段名规则 + 前缀规则）⇒ 找到能揭示出该 token 的那个。 */
    const revealed = placeholders
      .map((placeholder) => {
        const token = maskingVault.issueFocusToken({ placeholder }).focusToken;
        return maskingVault.revealWithFocusToken({ focusToken: token, placeholder });
      })
      .find((outcome) => outcome.isRevealed && outcome.secretText === GITHUB_TOKEN);
    expect(revealed).toEqual({ isRevealed: true, secretText: GITHUB_TOKEN });
  });

  it("② 敏感文件名（.env）→ 整文件占位符，聚焦后可见全文", async () => {
    const content = "IMPORTANT=1\n";
    await fs.writeFile(path.join(workspace, ".env"), content, "utf8");
    const maskingVault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-1" });
    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: ".env" }),
      context(maskingVault) as never,
    );
    expect(result.outputText).not.toContain("IMPORTANT=1");
    const placeholder = result.outputText.match(/\[\[SECRET:[^\]]+\]\]/u)![0];
    const token = maskingVault.issueFocusToken({ placeholder }).focusToken;
    expect(maskingVault.revealWithFocusToken({ focusToken: token, placeholder })).toEqual({
      isRevealed: true,
      secretText: content,
    });
  });

  it("③ 未装配保险库 ⇒ 保持既有'命中即拒'（不静默放行）", async () => {
    await fs.writeFile(path.join(workspace, "notes.txt"), `配置：${GITHUB_TOKEN}\n`, "utf8");
    await expect(
      executeBuiltinTool(
        "readFile",
        JSON.stringify({ filePath: "notes.txt" }),
        context(null) as never,
      ),
    ).rejects.toMatchObject({ errorCode: "sensitive-content-read-denied" });
  });

  it("④ 整文件占位符可被呈现层解析器识别，且用解析出的占位符能揭示原文", async () => {
    const content = "SECRET_VALUE=1\n";
    await fs.writeFile(path.join(workspace, ".env"), content, "utf8");
    const maskingVault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-1" });
    const result = await executeBuiltinTool(
      "readFile",
      JSON.stringify({ filePath: ".env" }),
      context(maskingVault) as never,
    );
    /**
     * 界面只能拿到**解析器**给出的占位符（`parseSensitivePlaceholders`）：
     * 若产出格式解析不了，用户就永远无法聚焦揭示（原文不泄漏，但功能形同没有）。
     */
    const parsed = parseSensitivePlaceholders(result.outputText).filter(
      (segment) => segment.kind === "placeholder",
    );
    expect(parsed.length).toBe(1);
    const placeholder = parsed[0]!.placeholder;
    expect(parsed[0]!.ruleName.startsWith("file:")).toBe(true);
    expect(parsed[0]!.ordinal).toBe(1);
    const token = maskingVault.issueFocusToken({ placeholder }).focusToken;
    expect(maskingVault.revealWithFocusToken({ focusToken: token, placeholder })).toEqual({
      isRevealed: true,
      secretText: content,
    });
  });
  it("⑤ 同规则多文件/多次读取各自分配占位符序号，绝不覆盖旧秘密", async () => {
    const vault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-multi" });
    const pathJoin = (...parts: string[]) => path.join(workspace, ...parts);

    await fs.writeFile(pathJoin(".env"), "ALPHA_VERSION=one\n", "utf8");
    const first = await executeBuiltinTool("readFile", JSON.stringify({ filePath: ".env" }), context(vault) as never);

    await fs.writeFile(pathJoin(".env"), "ALPHA_VERSION=two\n", "utf8");
    const second = await executeBuiltinTool("readFile", JSON.stringify({ filePath: ".env" }), context(vault) as never);

    await fs.writeFile(pathJoin(".env.local"), "BETA_VERSION=three\n", "utf8");
    const third = await executeBuiltinTool("readFile", JSON.stringify({ filePath: ".env.local" }), context(vault) as never);

    const placeholders = [first, second, third].map((r) => {
      const parsed = parseSensitivePlaceholders(r.outputText).filter((seg) => seg.kind === "placeholder");
      expect(parsed.length).toBe(1);
      return parsed[0]!.placeholder;
    });
    expect(new Set(placeholders).size).toBe(3);

    const revealedTexts = placeholders.map((placeholder) => {
      const token = vault.issueFocusToken({ placeholder }).focusToken;
      const outcome = vault.revealWithFocusToken({ focusToken: token, placeholder });
      return outcome.isRevealed ? outcome.secretText : "";
    });
    expect(revealedTexts).toEqual([
      "ALPHA_VERSION=one\n",
      "ALPHA_VERSION=two\n",
      "BETA_VERSION=three\n",
    ]);
  });

  it("⑥ 跨多次 readFile 读取同内容文件：同规则同秘密占位符稳定复用，内容变化后分配新号", async () => {
    const content = `配置：${GITHUB_TOKEN}\n普通说明\n`;
    await fs.writeFile(path.join(workspace, "stable.txt"), content, "utf8");
    const dotenvContent = "STABLE_KEY=dotenv-secret-value\n";
    await fs.writeFile(path.join(workspace, ".env"), dotenvContent, "utf8");
    const vault = new SensitivePlaceholderVault({ sessionIdentifier: "agent-stable" });

    const readOnce = async (filePath: string) => {
      const result = await executeBuiltinTool(
        "readFile",
        JSON.stringify({ filePath }),
        context(vault) as never,
      );
      expect(result.outputText).not.toContain(GITHUB_TOKEN);
      expect(result.outputText).not.toContain(dotenvContent.trim());
      return parseSensitivePlaceholders(result.outputText)
        .filter((seg) => seg.kind === "placeholder")
        .map((seg) => seg.placeholder);
    };

    const firstContentPlaceholders = await readOnce("stable.txt");
    const entryCountAfterFirst = vault.entryCount;
    const secondContentPlaceholders = await readOnce("stable.txt");
    expect(secondContentPlaceholders).toEqual(firstContentPlaceholders);
    expect(vault.entryCount).toBe(entryCountAfterFirst);

    const firstEnvPlaceholders = await readOnce(".env");
    expect(firstEnvPlaceholders).toHaveLength(1);
    const secondEnvPlaceholders = await readOnce(".env");
    expect(secondEnvPlaceholders).toEqual(firstEnvPlaceholders);

    await fs.writeFile(path.join(workspace, ".env"), "STABLE_KEY=dotenv-secret-CHANGED\n", "utf8");
    const thirdEnvPlaceholders = await readOnce(".env");
    expect(thirdEnvPlaceholders).toHaveLength(1);
    expect(thirdEnvPlaceholders[0]).not.toBe(firstEnvPlaceholders[0]);

    for (const placeholder of firstContentPlaceholders) {
      const token = vault.issueFocusToken({ placeholder }).focusToken;
      const outcome = vault.revealWithFocusToken({ focusToken: token, placeholder });
      expect(outcome.isRevealed).toBe(true);
    }
  });
});
