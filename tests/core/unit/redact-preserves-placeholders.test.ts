/**
 * V19-P1-3：落盘脱敏保留合法 `[[SECRET:<rule>:<n>]]` 占位符原文，普通文本秘密仍脱敏。
 * 覆盖 redactSensitiveText 单测、DiagnosticEventStore 落盘、RunHistoryStore 工具结果/失败/appendEvent 落盘。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  DiagnosticEventStore,
  redactSensitiveText,
  type DiagnosticEvent,
} from "../../../packages/core/src/orchestration/diagnostic-event-store.js";
import { RunHistoryStore } from "../../../packages/core/src/orchestration/run-history-store.js";
import { parseSensitivePlaceholders } from "../../../packages/core/src/tools/sensitive-placeholder-masking.js";

const RULE_NAMES = [
  "vendor-anthropic-api-key",
  "vendor-openai-style-api-key",
  "vcs-github-token-classic",
  "cloud-aws-access-key-id",
  "auth-jwt",
  "db-connection-string-password",
  "field-structured-credential",
  "key-pem-private-key",
] as const;
const PLACEHOLDERS = RULE_NAMES.map((rule) => `[[SECRET:${rule}:1]]`);

const SECRET_KEY = "sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAA";
const SECRET_SK = "sk-ABCDEFGHIJKLMNOP1234";
const SECRET_BEARER_TOKEN = "eyJhbGciOiJIUzI1NiJ9.secretsegment";
const REAL_SECRETS_TEXT =
  `api_key=${SECRET_KEY}；sk 形式 ${SECRET_SK}；Authorization: Bearer ${SECRET_BEARER_TOKEN}`;

const tempDirs: string[] = [];
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function expectEightOriginalPlaceholders(parsedText: string) {
  const placeholders = parseSensitivePlaceholders(parsedText).filter(
    (segment) => segment.kind === "placeholder",
  );
  expect(placeholders).toHaveLength(8);
  for (let i = 0; i < 8; i += 1) {
    const seg = placeholders[i]!;
    expect(seg.kind).toBe("placeholder");
    if (seg.kind !== "placeholder") continue;
    expect(seg.placeholder).toBe(PLACEHOLDERS[i]);
    expect(seg.ruleName).toBe(RULE_NAMES[i]);
    expect(seg.ordinal).toBe(1);
  }
  expect(parsedText).not.toContain("SECRET:[REDACTED]");
}

describe("V19-P1-3 redactSensitiveText 保留合法占位符", () => {
  it("① 8 个真实规则名占位符逐字保留且可重新解析出原规则名与序号；同文本真实秘密全部 [REDACTED]", () => {
    const input =
      "读取结果（已打码）：\n" + PLACEHOLDERS.join("\n") + "\n混杂秘密：\n" + REAL_SECRETS_TEXT;
    const redacted = redactSensitiveText(input);
    expectEightOriginalPlaceholders(redacted);
    for (const secret of [SECRET_KEY, SECRET_SK, SECRET_BEARER_TOKEN]) {
      expect(redacted).not.toContain(secret);
    }
    expect(redacted).toContain("[REDACTED]");
  });

  it("② 残缺/非法占位符不豁免，照常脱敏；普通文本重复脱敏幂等不破坏已保留占位符", () => {
    const malformed = "前缀 [[SECRET:vendor-anthropic-api-key]] 与 [[SECRET:vendor-anthropic-api-key:abc]]";
    const redacted = redactSensitiveText(malformed);
    expect(redacted).not.toContain("[[SECRET:vendor-anthropic-api-key]]");
    expect(redacted).toContain("[REDACTED]");
    expect(parseSensitivePlaceholders(redacted).filter((s) => s.kind === "placeholder")).toHaveLength(0);

    const valid = PLACEHOLDERS[0] + " 普通 " + SECRET_KEY;
    const twice = redactSensitiveText(redactSensitiveText(valid));
    expect(twice).toContain(PLACEHOLDERS[0]);
    expect(twice).not.toContain(SECRET_KEY);
  });

  it("③ DiagnosticEventStore.append 落盘 JSONL 原文保留占位符并脱敏真实秘密", async () => {
    const dir = await makeTempDir("astarray-v19-diag-redact-");
    const store = new DiagnosticEventStore({ baseDirectory: dir });
    const event: DiagnosticEvent = {
      observeEventVersion: 1,
      eventType: "diagnostic",
      recordedAtIso: "2026-12-26T00:00:00.000Z",
      sourceAgentInstanceId: "agent-diag",
      missionIdentifier: "mission-diag-1",
      taskIdentifier: "task-1",
      requestIdentifier: "req-1",
      requestRevision: 1,
      origin: { kind: "system" },
      errorCode: "tool-execution-failed",
      stage: "tool",
      severity: "warning",
      component: "tool:test",
      messageText: "脱敏输出 " + PLACEHOLDERS[0] + " " + PLACEHOLDERS[6] + " 失败携带 " + SECRET_KEY,
      recoveryState: "unknown",
      classification: "deterministic-fact",
      chain: { rootErrorCode: "tool-execution-failed", wrapperErrorCodes: [] },
    };
    await store.append(event);
    const rawJsonl = await fs.readFile(
      path.join(dir, "diagnostics", "events.jsonl"),
      "utf8",
    );
    expect(rawJsonl).toContain(PLACEHOLDERS[0]);
    expect(rawJsonl).toContain(PLACEHOLDERS[6]);
    expect(rawJsonl).not.toContain(SECRET_KEY);
    const loaded = await store.readAll();
    expect(loaded[0]?.messageText).toContain(PLACEHOLDERS[0]);
    expect(loaded[0]?.messageText).not.toContain(SECRET_KEY);
  });

  it("④ RunHistoryStore recordToolCall / recordToolFailure / appendEvent 落盘读回后占位符合法可解析、真实秘密被脱敏", async () => {
    const dir = await makeTempDir("astarray-v19-rh-redact-");
    const store = new RunHistoryStore({ baseDirectory: dir });
    const missionIdentifier = "mission-rh-v19";

    await store.recordToolCall({
      missionIdentifier,
      toolName: "readFile",
      outputText: "文件内容：" + PLACEHOLDERS.join(" ") + "\n额外秘密 " + SECRET_KEY,
      argumentsJson: JSON.stringify({ filePath: "config/.env", token: SECRET_SK }),
    });
    await store.recordToolFailure({
      missionIdentifier,
      toolName: "processExecution",
      failureReason: "工具读到 " + PLACEHOLDERS[0] + " 后遇到 " + SECRET_SK + " 与 password=" + SECRET_KEY,
    });
    await store.appendEvent({
      missionIdentifier,
      event: {
        eventIdentifier: "model-note-custom-1",
        kind: "model-note",
        recordedAtIso: "2026-12-26T00:00:05.000Z",
        payloadJson: JSON.stringify({
          text: "模型说明含占位符 " + PLACEHOLDERS[1] + " " + PLACEHOLDERS[7] + " 和秘密 api_key=" + SECRET_KEY,
        }),
      },
    });

    const rawFileText = await fs.readFile(path.join(dir, "run-history", missionIdentifier + ".json"), "utf8");
    for (const placeholder of PLACEHOLDERS) {
      expect(rawFileText).toContain(placeholder);
    }
    expect(rawFileText).not.toContain(SECRET_KEY);
    expect(rawFileText).not.toContain(SECRET_SK);

    const readResult = await store.read(missionIdentifier);
    expect(readResult.kind).toBe("valid");
    if (readResult.kind !== "valid") throw new Error("expected valid history");
    const events = readResult.document.segments.flatMap((seg) => seg.events);
    expect(events.length).toBeGreaterThanOrEqual(3);

    const toolCallEvent = events.find((e) => e.kind === "tool-call");
    const toolCallPayload = JSON.parse(toolCallEvent?.payloadJson ?? "{}") as { outputText?: string };
    expectEightOriginalPlaceholders(toolCallPayload.outputText ?? "");

    const failureEvent = events.find((e) => e.kind === "tool-failure");
    const failurePayload = JSON.parse(failureEvent?.payloadJson ?? "{}") as { failureReason?: string };
    const failurePlaceholders = parseSensitivePlaceholders(failurePayload.failureReason ?? "").filter(
      (s) => s.kind === "placeholder",
    );
    expect(failurePlaceholders).toHaveLength(1);
    expect(failurePayload.failureReason).not.toContain(SECRET_KEY);
    expect(failurePayload.failureReason).not.toContain(SECRET_SK);

    const modelNote = events.find((e) => e.eventIdentifier === "model-note-custom-1");
    const modelPayload = JSON.parse(modelNote?.payloadJson ?? "{}") as { text?: string };
    expect(modelPayload.text).toContain(PLACEHOLDERS[1]);
    expect(modelPayload.text).toContain(PLACEHOLDERS[7]);
    expect(modelPayload.text).not.toContain(SECRET_KEY);
  });
});
