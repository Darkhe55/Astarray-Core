import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_FILE_VIEW_CONTENT_REDACTOR,
  FILE_VIEW_POLICY_VERSION,
  FileViewService,
  buildFileView,
  redactFileViewFragment,
  renderFileViewOutline,
  renderFileViewSummary,
  type FileViewDocument,
} from "../../../packages/core/src/orchestration/file-view-service.js";
import { maskSensitiveTextWithPlaceholders } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

const SECRET_SAMPLES: ReadonlyArray<{ readonly label: string; readonly secret: string }> = [
  { label: "anthropic", secret: "sk-ant-abcdefghijklmnopqrstuvwxyz012345" },
  { label: "openai", secret: "sk-openai1234567890abcdef" },
  { label: "github", secret: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" },
  { label: "aws", secret: "AKIAIOSFODNN7EXAMPLE" },
  {
    label: "jwt",
    secret: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
  },
  { label: "db", secret: "SuperSecretPass123" },
  { label: "field", secret: "superSecretValue123" },
  { label: "pem", secret: "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC" },
];

const EIGHT_CREDENTIAL_LINES = [
  `# anthropic=${SECRET_SAMPLES[0]!.secret}`,
  `openai=${SECRET_SAMPLES[1]!.secret}`,
  `github=${SECRET_SAMPLES[2]!.secret}`,
  `aws=${SECRET_SAMPLES[3]!.secret}`,
  `jwt=${SECRET_SAMPLES[4]!.secret}`,
  `db=postgresql://admin:${SECRET_SAMPLES[5]!.secret}@db.example.com/app`,
  `field={"password": "${SECRET_SAMPLES[6]!.secret}"}`,
  `pem=-----BEGIN PRIVATE KEY-----${SECRET_SAMPLES[7]!.secret}-----END PRIVATE KEY-----`,
];

function expectNoSecret(haystack: string): void {
  for (const item of SECRET_SAMPLES) {
    expect(haystack).not.toContain(item.secret);
  }
}

function sha256Of(text: string): string {
  return "sha256:" + createHash("sha256").update(text, "utf8").digest("hex");
}

let stateDirectory: string;
let workspaceDirectory: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-fv-dlp-state-"));
  workspaceDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-fv-dlp-ws-"));
});

afterEach(async () => {
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  await fs.rm(workspaceDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("file-views 内容级 DLP（P0-2）", () => {
  it("① 8 种合成凭据在 buildFileView 后 previewLines/outline 无原文、含 [REDACTED:<规则名>]，且大纲结构保留", () => {
    const sourceText = EIGHT_CREDENTIAL_LINES.join("\n") + "\n";
    const document = buildFileView({
      realPath: "/ws/notes.md",
      sourceText,
      generatedAtIso: "2026-12-30T00:00:00.000Z",
    });

    const summary = renderFileViewSummary(document);
    const outline = renderFileViewOutline(document);
    for (const text of [
      JSON.stringify(document.previewLines),
      JSON.stringify(document.outline),
      summary,
      outline,
    ]) {
      expectNoSecret(text);
      expect(text).toContain("[REDACTED:");
      expect(text).not.toContain("[[SECRET:");
    }
    expect(document.redactionStatus).toBe("redacted");

    expect(document.outline[0]).toMatchObject({ line: 1, kind: "heading", level: 1 });
    expect(document.outline[0]!.text).toContain("anthropic=");
    expect(document.outline[0]!.text).toContain("[REDACTED:");
    expect(document.previewLines.length).toBeGreaterThan(0);
  });

  it("①b redactFileViewFragment 幂等且不可逆、不落保险库键格式", () => {
    const line = "token = ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const once = redactFileViewFragment(line);
    expect(once).toContain("[REDACTED:vcs-github-token-classic]");
    expect(once).not.toContain("ghp_");
    expect(redactFileViewFragment(once)).toBe(once);
  });

  it("② contentHash 仍为原文 sha256，readValid 对账命中不失配，磁盘缓存无 canary", async () => {
    const canary = "ghp_canarycanarycanarycanary123456";
    const sourceText = `# 部署密钥 ${canary}\n正文 ${canary}\n`;
    const target = path.join(workspaceDirectory, "config.md");
    await fs.writeFile(target, sourceText, "utf8");
    const service = new FileViewService({
      stateDirectory,
      contentRedactor: DEFAULT_FILE_VIEW_CONTENT_REDACTOR,
    });

    const document = await service.getOrBuild(target);
    expect(document.contentHash).toBe(sha256Of(sourceText));
    expect(document.policyVersion).toBe(FILE_VIEW_POLICY_VERSION);

    const valid = await service.readValid(target);
    expect(valid).not.toBeNull();
    expect(valid!.contentHash).toBe(sha256Of(sourceText));
    expect(valid!.generatedAtIso).toBe(document.generatedAtIso);

    const cacheDir = path.join(stateDirectory, "file-views");
    const cacheFiles = await fs.readdir(cacheDir);
    expect(cacheFiles.length).toBe(1);
    const rawCache = await fs.readFile(path.join(cacheDir, cacheFiles[0]!), "utf8");
    expect(rawCache).not.toContain(canary);
  });

  it("③ policyVersion=1 旧缓存被物理清理且重建合规；v2 缓存不被误删；删除失败记诊断且不致命", async () => {
    const legacyTarget = path.join(workspaceDirectory, "legacy.md");
    const legacySource = `# 标题 ${SECRET_SAMPLES[2]!.secret}\n正文\n`;
    await fs.writeFile(legacyTarget, legacySource, "utf8");

    const cacheDir = path.join(stateDirectory, "file-views");
    await fs.mkdir(cacheDir, { recursive: true });
    const legacyFileName = createHash("sha256").update(legacyTarget, "utf8").digest("hex") + ".json";
    const legacyFilePath = path.join(cacheDir, legacyFileName);
    const legacyDocument: FileViewDocument = {
      schemaVersion: 1,
      policyVersion: 1,
      realPath: legacyTarget,
      contentHash: sha256Of(legacySource),
      byteLength: Buffer.byteLength(legacySource, "utf8"),
      lineCount: 3,
      generatedAtIso: "2026-12-01T00:00:00.000Z",
      outline: [{ line: 1, kind: "heading", text: `标题 ${SECRET_SAMPLES[2]!.secret}`, level: 1 }],
      previewLines: [`# 标题 ${SECRET_SAMPLES[2]!.secret}`],
      limitations: [],
    };
    await fs.writeFile(legacyFilePath, JSON.stringify(legacyDocument), "utf8");

    const service = new FileViewService({
      stateDirectory,
      contentRedactor: DEFAULT_FILE_VIEW_CONTENT_REDACTOR,
    });
    const rebuilt = await service.getOrBuild(legacyTarget);
    expect(rebuilt.policyVersion).toBe(FILE_VIEW_POLICY_VERSION);
    expect(rebuilt.generatedAtIso).not.toBe("2026-12-01T00:00:00.000Z");
    expectNoSecret(await fs.readFile(legacyFilePath, "utf8"));
    expectNoSecret(JSON.stringify(rebuilt));

    const otherTarget = path.join(workspaceDirectory, "keep.md");
    await fs.writeFile(otherTarget, "# 普通标题\n普通正文\n", "utf8");
    const firstInstance = new FileViewService({
      stateDirectory,
      contentRedactor: DEFAULT_FILE_VIEW_CONTENT_REDACTOR,
    });
    const keptV2 = await firstInstance.getOrBuild(otherTarget);
    const secondInstance = new FileViewService({
      stateDirectory,
      contentRedactor: DEFAULT_FILE_VIEW_CONTENT_REDACTOR,
    });
    const afterSecondInstance = await secondInstance.getOrBuild(otherTarget);
    expect(afterSecondInstance.generatedAtIso).toBe(keptV2.generatedAtIso);

    const diagnostics: string[] = [];
    const failingPurge = new FileViewService({
      stateDirectory,
      contentRedactor: DEFAULT_FILE_VIEW_CONTENT_REDACTOR,
      onDiagnostic: (message) => {
        diagnostics.push(message);
        throw new Error("diagnostic sink boom");
      },
    });
    await fs.writeFile(legacyFilePath, JSON.stringify(legacyDocument), "utf8");
    const unlinkSpy = vi.spyOn(fs, "unlink").mockRejectedValueOnce(
      Object.assign(new Error("simulated EPERM"), { code: "EPERM" }),
    );
    try {
      const stillWorks = await failingPurge.getOrBuild(legacyTarget);
      expect(stillWorks.policyVersion).toBe(FILE_VIEW_POLICY_VERSION);
      expect(diagnostics.length).toBeGreaterThan(0);
      expect(diagnostics[0]).toContain("物理删除失败");
    } finally {
      unlinkSpy.mockRestore();
    }
  });

  it("④ 扫描 incomplete / error / scanSource 抛错 ⇒ 不写原文派生字段并标记状态；强制注入校验", async () => {
    const target = path.join(workspaceDirectory, "scan.md");
    const sourceText = `# 标题 ${SECRET_SAMPLES[2]!.secret}\n${SECRET_SAMPLES[1]!.secret}\n`;
    await fs.writeFile(target, sourceText, "utf8");

    for (const scenario of [
      { status: "incomplete" as const, throwInScan: false },
      { status: "error" as const, throwInScan: false },
      { status: "error" as const, throwInScan: true },
    ]) {
      const service = new FileViewService({
        stateDirectory,
        contentRedactor: {
          redactFragment: redactFileViewFragment,
          scanSource: async () => {
            if (scenario.throwInScan) throw new Error("scanner crashed");
            return { status: scenario.status };
          },
        },
      });
      const document = await service.getOrBuild(target);
      expect(document.previewLines).toEqual([]);
      expect(document.outline).toEqual([]);
      expect(document.redactionStatus).toBe(scenario.status);
      expect(document.contentHash).toBe(sha256Of(sourceText));
      expectNoSecret(renderFileViewSummary(document));
      expectNoSecret(renderFileViewOutline(document));

      const cacheDir = path.join(stateDirectory, "file-views");
      for (const name of await fs.readdir(cacheDir)) {
        expectNoSecret(await fs.readFile(path.join(cacheDir, name), "utf8"));
      }
    }

    expect(
      () => new FileViewService({ stateDirectory } as never),
    ).toThrow(/contentRedactor\.redactFragment/u);
  });

  it("⑤ renderFileView* 输出纵深防御：即使缓存对象混入裸秘密也被幂等掩码兜住", () => {
    const clean = buildFileView({
      realPath: "/ws/plain.md",
      sourceText: "# 正常标题\n正文\n",
      generatedAtIso: "2026-12-30T00:00:00.000Z",
    });
    const contaminated: FileViewDocument = {
      ...clean,
      previewLines: [`leaked=${SECRET_SAMPLES[2]!.secret}`],
      outline: [{ line: 1, kind: "heading", text: `标题 ${SECRET_SAMPLES[0]!.secret}`, level: 1 }],
    };
    for (const rendered of [renderFileViewSummary(contaminated), renderFileViewOutline(contaminated)]) {
      expectNoSecret(rendered);
      expect(rendered).toContain("[[SECRET:");
      expect(maskSensitiveTextWithPlaceholders({ text: rendered }).maskedText).toBe(rendered);
    }
  });
});
