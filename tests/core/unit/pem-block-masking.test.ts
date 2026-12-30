import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { redactSensitiveText } from "../../../packages/core/src/orchestration/diagnostic-event-store.js";
import {
  FILE_VIEW_POLICY_VERSION,
  FileViewService,
  buildFileView,
  redactFileViewFragment,
  renderFileViewOutline,
  renderFileViewSummary,
  type FileViewDocument,
} from "../../../packages/core/src/orchestration/file-view-service.js";
import { RunHistoryStore } from "../../../packages/core/src/orchestration/run-history-store.js";
import {
  applyProviderEgressScan,
} from "../../../packages/core/src/runtime/provider-egress-scan.js";
import { Redactor } from "../../../packages/core/src/infra/redaction.js";
import { listCredentialDetectorRules } from "../../../packages/core/src/tools/credential-detector-registry.js";
import { scanSensitiveContent } from "../../../packages/core/src/tools/sensitive-content-scan-contract.js";

function b64Line(tag: string): string {
  return `${tag}ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/`.slice(0, 64);
}

const BODY_TAGS = ["FAKEPEMROW1CANARY", "FAKEPEMROW2CANARY", "FAKEPEMROW3CANARY"] as const;
const BODY_LINES = BODY_TAGS.map(b64Line);
const FULL_PEM = [
  "-----BEGIN PRIVATE KEY-----",
  ...BODY_LINES,
  "-----END PRIVATE KEY-----",
].join("\n");
const HEADLESS_BODY = BODY_LINES.join("\n");

function expectNoBodyCanary(text: string): void {
  for (const tag of BODY_TAGS) expect(text).not.toContain(tag);
  for (const line of BODY_LINES) expect(text).not.toContain(line);
}

function bodyRule() {
  const rule = listCredentialDetectorRules().find(
    (item) => item.ruleIdentifier === "key:pem-private-key-body",
  );
  if (rule === undefined) throw new Error("缺少 key:pem-private-key-body 规则");
  return rule;
}

let tempDirectory: string;
let stateDirectory: string;

beforeEach(async () => {
  tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-pem-dlp-"));
  stateDirectory = path.join(tempDirectory, "state");
  await fs.mkdir(stateDirectory, { recursive: true });
});

afterEach(async () => {
  await fs.rm(tempDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("V22-1 PEM 整块与无头正文脱敏", () => {
  it("① 合成 PEM（BEGIN + 3 行正文 + END）buildFileView 后 previewLines 只剩整块占位且零正文 canary", () => {
    const document = buildFileView({
      realPath: path.join(tempDirectory, "sample.pem"),
      sourceText: FULL_PEM,
      generatedAtIso: "2026-12-30T00:00:00.000Z",
    });
    expect(document.policyVersion).toBe(3);
    expect(document.policyVersion).toBe(FILE_VIEW_POLICY_VERSION);
    expect(document.previewLines).toEqual(["[REDACTED:key-pem-private-key]"]);
    expect(document.contentHash).toBe(
      "sha256:" + createHash("sha256").update(FULL_PEM, "utf8").digest("hex"),
    );
    expect(document.lineCount).toBe(5);
    expectNoBodyCanary(JSON.stringify(document));
    expectNoBodyCanary(renderFileViewSummary(document));
    expectNoBodyCanary(renderFileViewOutline(document));
    expect(renderFileViewSummary(document)).not.toContain("END PRIVATE KEY");

    const headlessDoc = buildFileView({
      realPath: path.join(tempDirectory, "headless.txt"),
      sourceText: `标题说明\n${HEADLESS_BODY}\n`,
      generatedAtIso: "2026-12-30T00:00:00.000Z",
    });
    expect(headlessDoc.previewLines.join("\n")).toContain("[REDACTED:key-pem-private-key-body]");
    expectNoBodyCanary(headlessDoc.previewLines.join("\n"));
  });

  it("② 裸 PEM 正文（无 BEGIN/END）被模型读取 DLP 与 egress block 拦截、被 run-history/日志/file-view 脱敏", () => {
    const scan = scanSensitiveContent({ content: HEADLESS_BODY });
    expect(scan.outcome).toBe("sensitive");
    expect(scan.matchedRuleIdentifiers).toContain("key:pem-private-key-body");

    expect(() =>
      applyProviderEgressScan({
        providerIdentifier: "openai-compatible",
        requestBodyJson: JSON.stringify({
          model: "fake",
          messages: [{ role: "user", content: `上下文如下：\n${HEADLESS_BODY}` }],
        }),
        options: { mode: "block" },
      }),
    ).toThrow(expect.objectContaining({ errorCode: "sensitive-content-read-denied" }) as never);

    expectNoBodyCanary(redactSensitiveText(`历史记录：\n${HEADLESS_BODY}`));
    expect(redactSensitiveText(`历史记录：\n${HEADLESS_BODY}`)).toContain("[REDACTED]");
    expectNoBodyCanary(new Redactor().redact(`日志：\n${HEADLESS_BODY}`));
    expect(redactFileViewFragment(`预览：\n${HEADLESS_BODY}`)).toContain(
      "[REDACTED:key-pem-private-key-body]",
    );
    expectNoBodyCanary(redactFileViewFragment(`预览：\n${HEADLESS_BODY}`));
  });

  it("②b RunHistoryStore 真实落盘文件对裸 PEM 正文无原文 canary", async () => {
    const store = new RunHistoryStore({ baseDirectory: stateDirectory });
    await store.recordToolCall({
      missionIdentifier: "mission-pem-unit",
      toolName: "readFile",
      outputText: HEADLESS_BODY,
      argumentsJson: '{"filePath":"x.txt"}',
    });
    const rawFile = await fs.readFile(
      path.join(stateDirectory, "run-history", "mission-pem-unit.json"),
      "utf8",
    );
    expect(rawFile).toContain("readFile");
    expectNoBodyCanary(rawFile);
  });

  it("④ 误报测试：普通 markdown 代码块、JWT、单行 base64、纯 hex 哈希行均不误伤正文规则", () => {
    const rule = bodyRule();
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
    const markdownCode = [
      "```ts",
      "export function computeChecksum(input: string): string {",
      "  const normalized = input.trim().toLowerCase();",
      "  return normalized.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0).toString();",
      "}",
      "```",
    ].join("\n");
    const sha256Lines =
      "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08\n" +
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    for (const benign of [markdownCode, BODY_LINES[0]!, sha256Lines]) {
      expect(rule.detectionPattern.test(benign)).toBe(false);
      expect(scanSensitiveContent({ content: benign }).outcome).toBe("clean");
      expect(redactFileViewFragment(benign)).toBe(benign);
    }
    expect(rule.detectionPattern.test(jwt)).toBe(false);
    const jwtScan = scanSensitiveContent({ content: jwt });
    expect(jwtScan.matchedRuleIdentifiers).toContain("auth:jwt");
    expect(jwtScan.matchedRuleIdentifiers).not.toContain("key:pem-private-key-body");
  });

  it("⑤ v1 与 v2 旧缓存首次访问均被物理清理并重建为 v3；v3 缓存不被后续实例误删", async () => {
    const cacheDir = path.join(stateDirectory, "file-views");
    await fs.mkdir(cacheDir, { recursive: true });

    const writeLegacyCache = async (
      name: string,
      policyVersion: number,
      bodyText: string,
    ): Promise<{ target: string; cachePath: string }> => {
      const target = path.join(tempDirectory, name);
      const sourceText = `普通首行\n${bodyText}\n`;
      await fs.writeFile(target, sourceText, "utf8");
      const cachePath = path.join(
        cacheDir,
        createHash("sha256").update(target, "utf8").digest("hex") + ".json",
      );
      const legacy: FileViewDocument = {
        schemaVersion: 1,
        policyVersion,
        realPath: target,
        contentHash: "sha256:" + createHash("sha256").update(sourceText, "utf8").digest("hex"),
        byteLength: Buffer.byteLength(sourceText, "utf8"),
        lineCount: sourceText.split("\n").length,
        generatedAtIso: "2026-12-20T00:00:00.000Z",
        outline: [],
        previewLines: bodyText.split("\n"),
        limitations: [],
      };
      await fs.writeFile(cachePath, JSON.stringify(legacy), "utf8");
      return { target, cachePath };
    };

    const v2Legacy = await writeLegacyCache("v2legacy.txt", 2, HEADLESS_BODY);
    const v1Legacy = await writeLegacyCache("v1legacy.txt", 1, FULL_PEM);
    const service = new FileViewService({
      stateDirectory,
      contentRedactor: { redactFragment: redactFileViewFragment },
    });

    for (const [item, marker] of [
      [v2Legacy, "[REDACTED:key-pem-private-key-body]"] as const,
      [v1Legacy, "[REDACTED:key-pem-private-key]"] as const,
    ]) {
      const rebuilt = await service.getOrBuild(item.target);
      expect(rebuilt.policyVersion).toBe(3);
      const onDisk = await fs.readFile(item.cachePath, "utf8");
      expectNoBodyCanary(onDisk);
      expect(onDisk).toContain(marker);
      expect(await service.readValid(item.target)).not.toBeNull();
    }

    const v3Target = path.join(tempDirectory, "v3keep.txt");
    await fs.writeFile(v3Target, "# 普通标题\n普通正文\n", "utf8");
    const first = await service.getOrBuild(v3Target);
    const secondInstance = new FileViewService({
      stateDirectory,
      contentRedactor: { redactFragment: redactFileViewFragment },
    });
    const second = await secondInstance.getOrBuild(v3Target);
    expect(second.generatedAtIso).toBe(first.generatedAtIso);
  });
});
