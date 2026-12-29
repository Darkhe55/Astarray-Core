/**
 * SENSITIVE-VIEW-01（2026-12-30）：headless CLI 的**流式留档 / 显示分离**与**显式揭示**反例。
 *
 * 纪律：
 * - 留档必须是原样文本（权限询问解析与 JSON 输出依赖原样占位符），显示才渲染徽标；
 * - 揭示必须先申请一次性凭证；任何失败都只写原因、**绝不写出原文**；
 * - 端口抛错（未知占位符 / 保险库未装配）不得逃到调用方之外；
 * - 揭示原文的写出点**不得脱敏**（否则揭示等于没揭示），但必须去 ANSI。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createRunStreamSink,
  executeRunCommand,
} from "../../../packages/tui/src/cli/run-command.js";
import { revealRequestedSecretPlaceholder } from "../../../packages/tui/src/cli/sensitive-secret-reveal.js";
import { writeRevealedSecretText } from "../../../packages/tui/src/cli/json-output.js";

let stateDirectory: string;
let originalCwd: string;

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-cli-reveal-"));
  originalCwd = process.cwd();
});

afterEach(async () => {
  process.chdir(originalCwd);
  await fs.rm(stateDirectory, { recursive: true, force: true }).catch(() => {});
});

describe("run 流式正文的留档 / 显示分离", () => {
  it("① 留档保持原样占位符，显示渲染成徽标", () => {
    const displayed: string[] = [];
    const sink = createRunStreamSink({ writeDisplayText: (text) => displayed.push(text) });
    sink.append("密钥 [[SECRET:api-key:1]] 已打码");
    expect(sink.answerChunks).toEqual(["密钥 [[SECRET:api-key:1]] 已打码"]);
    expect(displayed).toEqual(["密钥 ⟨api-key:1⟩ 已打码"]);
  });

  it("② 权限升级文本按原样留档（渲染不得影响裁决解析）", () => {
    const displayed: string[] = [];
    const sink = createRunStreamSink({ writeDisplayText: (text) => displayed.push(text) });
    const escalation =
      '任务 T-001 需要权限调用 createProjectFile（执行任务需要调用工具 createProjectFile），参数: {"filePath":"tasks/PROBE-001.md","content":"[[SECRET:api-key:1]]"}';
    sink.append(escalation);
    expect(sink.escalationMessages).toEqual([escalation]);
    expect(displayed).toEqual([
      '任务 T-001 需要权限调用 createProjectFile（执行任务需要调用工具 createProjectFile），参数: {"filePath":"tasks/PROBE-001.md","content":"⟨api-key:1⟩"}',
    ]);
    sink.clearEscalationMessages();
    expect(sink.escalationMessages).toEqual([]);
  });
});

describe("显式揭示（--reveal-secret）", () => {
  it("③ 成功：先申请一次性凭证再取原文，且只揭示点名的那一个", () => {
    const calls: string[] = [];
    const notices: string[] = [];
    const secrets: string[] = [];
    revealRequestedSecretPlaceholder({
      application: {
        issueSensitiveFocusToken: (input) => {
          calls.push("issue:" + input.placeholder);
          return { focusToken: "focus-1", expiresAtIso: "2026-12-30T00:00:00.000Z" };
        },
        revealSensitiveText: (input) => {
          calls.push("reveal:" + input.focusToken + ":" + input.placeholder);
          return { isRevealed: true, secretText: "sk-secret-value" };
        },
      },
      placeholder: "[[SECRET:api-key:1]]",
      writeNotice: (line) => notices.push(line),
      writeSecretText: (text) => secrets.push(text),
    });
    expect(calls).toEqual([
      "issue:[[SECRET:api-key:1]]",
      "reveal:focus-1:[[SECRET:api-key:1]]",
    ]);
    expect(secrets).toEqual(["sk-secret-value"]);
    /** 提示里绝不能夹带原文。 */
    expect(notices.join("\n")).not.toContain("sk-secret-value");
  });

  it("④ 凭证被拒（isRevealed:false）⇒ 只写原因，绝不写出任何原文", () => {
    const notices: string[] = [];
    const secrets: string[] = [];
    revealRequestedSecretPlaceholder({
      application: {
        issueSensitiveFocusToken: () => ({
          focusToken: "focus-1",
          expiresAtIso: "2026-12-30T00:00:00.000Z",
        }),
        revealSensitiveText: () => ({ isRevealed: false, reason: "token-expired" }),
      },
      placeholder: "[[SECRET:api-key:1]]",
      writeNotice: (line) => notices.push(line),
      writeSecretText: (text) => secrets.push(text),
    });
    expect(secrets).toEqual([]);
    expect(notices.join("\n")).toContain("token-expired");
    expect(notices.join("\n")).toContain("无法显示原文");
  });

  it("⑤ 端口抛错（未知占位符 / 保险库未装配）⇒ 如实原因，不把异常抛到调用方之外", () => {
    const notices: string[] = [];
    const secrets: string[] = [];
    expect(() =>
      revealRequestedSecretPlaceholder({
        application: {
          issueSensitiveFocusToken: () => {
            throw new Error("未知占位符：不能为不存在的条目签发聚焦凭证。");
          },
          revealSensitiveText: () => ({ isRevealed: true, secretText: "不该走到这里" }),
        },
        placeholder: "[[SECRET:api-key:1]]",
        writeNotice: (line) => notices.push(line),
        writeSecretText: (text) => secrets.push(text),
      }),
    ).not.toThrow();
    expect(secrets).toEqual([]);
    expect(notices.join("\n")).toContain("未知占位符");

    const revealNotices: string[] = [];
    const revealSecrets: string[] = [];
    expect(() =>
      revealRequestedSecretPlaceholder({
        application: {
          issueSensitiveFocusToken: () => ({
            focusToken: "focus-1",
            expiresAtIso: "2026-12-30T00:00:00.000Z",
          }),
          revealSensitiveText: () => {
            throw new Error("敏感信息打码保险库未装配：无法揭示。");
          },
        },
        placeholder: "[[SECRET:api-key:1]]",
        writeNotice: (line) => revealNotices.push(line),
        writeSecretText: (text) => revealSecrets.push(text),
      }),
    ).not.toThrow();
    expect(revealSecrets).toEqual([]);
    expect(revealNotices.join("\n")).toContain("保险库未装配");
  });

  it("⑥ --reveal-secret 目标非法 ⇒ 退出码 2（不猜、不揭示）", async () => {
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit called");
    });
    await expect(
      executeRunCommand({
        prompt: "任务",
        mode: "assist",
        runtime: "mock",
        isJsonOutput: true,
        stateDirectory,
        revealSecretPlaceholder: "api-key:1",
      }),
    ).rejects.toThrow("process.exit called");
    expect(exitSpy).toHaveBeenCalledWith(2);
    exitSpy.mockRestore();
  });

  it("⑦ 真实 run + --reveal-secret（保险库无此条目）⇒ 不崩、退出码不变、如实写原因", async () => {
    const stderrChunks: string[] = [];
    const stderrSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((chunk: string | Uint8Array) => {
        stderrChunks.push(String(chunk));
        return true;
      });
    const exitCode = await executeRunCommand({
      prompt: "揭示探针任务",
      mode: "assist",
      runtime: "mock",
      isJsonOutput: true,
      stateDirectory,
      revealSecretPlaceholder: "[[SECRET:api-key:1]]",
    });
    stderrSpy.mockRestore();
    expect(exitCode).toBe(0);
    expect(stderrChunks.join("")).toContain("无法显示原文");
  }, 60_000);

  it("⑧ 揭示原文写出点不得脱敏（否则揭示等于没揭示），但必须去 ANSI", () => {
    const chunks: string[] = [];
    const spy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((chunk: string | Uint8Array) => {
        chunks.push(String(chunk));
        return true;
      });
    writeRevealedSecretText("k=ghp_abcdefghijklmnopqrstuvwxyz0123456789\u001b[31mX");
    spy.mockRestore();
    const written = chunks.join("");
    expect(written).toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789");
    expect(written).not.toContain("\u001b[31m");
  });
});