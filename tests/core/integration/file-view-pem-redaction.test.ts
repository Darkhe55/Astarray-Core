/**
 * V22-1 集成回归：合成私钥正文经 readFile summary 后，
 * 在 file-views 缓存、run-history、raw-exchange 落盘三处均零命中。
 */
import http from "node:http";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAiCompatibleProviderRegistration,
} from "../../../packages/core/src/runtime/openai-compatible-provider-registration.js";
import { ProviderRuntimeRegistry } from "../../../packages/core/src/runtime/provider-runtime-registry.js";

vi.setConfig({ testTimeout: 60_000 });

const runningServers: http.Server[] = [];
const tempDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    runningServers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections?.();
        }),
    ),
  );
  for (const directory of tempDirectories.splice(0)) {
    await fs.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

function b64Line(tag: string): string {
  return `${tag}ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/`.slice(0, 64);
}

const CANARY_TAGS = [
  "E2EPEMROW1CANARYTAG",
  "E2EPEMROW2CANARYTAG",
  "E2EPEMROW3CANARYTAG",
] as const;

function expectZeroCanary(text: string): void {
  for (const tag of CANARY_TAGS) expect(text).not.toContain(tag);
}

async function readAllMatchingFiles(
  directory: string,
  predicate: (name: string) => boolean,
): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.readdir(directory);
  } catch {
    return [];
  }
  const contents: string[] = [];
  for (const name of names) {
    if (!predicate(name)) continue;
    contents.push(await fs.readFile(path.join(directory, name), "utf8"));
  }
  return contents;
}

describe("V22-1 PEM 经 readFile summary 全链路三处零命中", () => {
  it("③ 含合成 PEM 的文件 readFile summary → file-views / run-history / raw-exchange 零正文命中", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v22-pem-e2e-"));
    tempDirectories.push(root);
    const workspaceRoot = path.join(root, "workspace");
    const stateDirectory = path.join(root, "state");
    await fs.mkdir(workspaceRoot, { recursive: true });

    const bodyLines = CANARY_TAGS.map(b64Line);
    const pemText = [
      "-----BEGIN PRIVATE KEY-----",
      ...bodyLines,
      "-----END PRIVATE KEY-----",
    ].join("\n");
    await fs.writeFile(
      path.join(workspaceRoot, "notes.txt"),
      `配置说明：\n${pemText}\n`,
      "utf8",
    );

    const requestBodies: string[] = [];
    const server = http.createServer((request, response) => {
      let raw = "";
      request.on("data", (chunk) => (raw += String(chunk)));
      request.on("end", () => {
        requestBodies.push(raw);
        response.writeHead(200, { "content-type": "text/event-stream" });
        const hasToolResult = raw.includes('"role":"tool"');
        if (!hasToolResult) {
          response.end(
            "data: " +
              JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "call-read-pem-summary",
                          function: {
                            name: "readFile",
                            arguments: JSON.stringify({
                              filePath: "notes.txt",
                              view: "summary",
                            }),
                          },
                        },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
              }) +
              "\n\ndata: [DONE]\n\n",
          );
          return;
        }
        const completionMarker =
          "ASTARRAY_TASK_COMPLETION_V1 " +
          JSON.stringify({
            taskExecutionId: "task-exec:pem-e2e",
            completionAttemptId: "attempt-pem-e2e-1",
            completedTaskIdentifiers: ["T-001"],
            claimedStatus: "complete",
            taskSequenceRevision: 1,
            declaredArtifacts: [],
          });
        response.end(
          "data: " +
            JSON.stringify({
              choices: [
                { delta: { content: `已读取摘要。\n${completionMarker}\n` }, finish_reason: "stop" },
              ],
            }) +
            "\n\ndata: [DONE]\n\n",
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    runningServers.push(server);
    const port = (server.address() as { port: number }).port;
    const endpoint = `http://127.0.0.1:${String(port)}/v1/chat/completions`;

    const registry = new ProviderRuntimeRegistry({
      protectedCredentialStore: {
        doesReferenceExist: async () => true,
        readCredential: async () => ({ baseUrl: endpoint, apiKey: "fake-key" }),
      },
    });
    registry.register(createOpenAiCompatibleProviderRegistration());
    const facade = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "assist",
      runtime: "provider",
      useFeedbackProcess: false,
      providerRuntimeRegistry: registry,
      maximumLoopIterations: 8,
      provider: {
        providerId: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelIdentifier: "fake-model",
        allowedModelIdentifiers: ["fake-model"],
        requiredCapabilities: ["streaming", "tool-calling"],
        baseUrl: endpoint,
        protectedCredentialReferenceId: "cred-pem-1",
        requestTimeoutMilliseconds: 5_000,
      },
      statusPollIntervalMilliseconds: 10,
    } as unknown as Parameters<typeof AstarrayApplicationFacade.create>[0]);

    try {
      facade.createSession({ sessionId: "session-pem-e2e", mode: "assist" });
      const submitted = await facade.submitTask({
        sessionId: "session-pem-e2e",
        taskIdentifier: "T-001",
        prompt: "请用 summary 视图读取 notes.txt 并总结密钥类型",
        workspaceRootPath: workspaceRoot,
      });
      expect(submitted.missionIdentifier).not.toBeNull();
      const deadline = Date.now() + 30_000;
      let status = "";
      while (Date.now() < deadline) {
        const queried = await facade.queryTask({ sessionId: "session-pem-e2e", taskIdentifier: "T-001" });
        status = queried.status;
        if (["done", "failed", "blocked", "cancelled"].includes(status)) break;
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
      expect(status, `任务未完成：${status}`).toBe("done");
      expect(requestBodies.length).toBeGreaterThanOrEqual(2);

      // 非空验证：第 2 次模型请求确实带上了块级占位符徽标替代文本，且不含 PEM 正文 canary。
      const secondRequest = requestBodies[1]!;
      expect(secondRequest).toContain("[REDACTED:key-pem-private-key]");
      expectZeroCanary(secondRequest);

      // 等待 fire-and-forget 的 run-history 写入落盘，再关闭门面冲刷 raw-exchange 队列。
      const runHistoryDir = path.join(stateDirectory, "run-history");
      const runHistoryDeadline = Date.now() + 10_000;
      for (;;) {
        const histories = await readAllMatchingFiles(
          runHistoryDir,
          (name) => name.endsWith(".json"),
        );
        if (histories.some((text) => text.includes("readFile"))) break;
        if (Date.now() > runHistoryDeadline) throw new Error("run-history 未写入 readFile 记录");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    } finally {
      await facade.shutdown();
    }

    const fileViews = await readAllMatchingFiles(
      path.join(stateDirectory, "file-views"),
      (name) => name.endsWith(".json"),
    );
    expect(fileViews.length).toBeGreaterThan(0);
    for (const text of fileViews) expectZeroCanary(text);

    const runHistories = await readAllMatchingFiles(
      path.join(stateDirectory, "run-history"),
      (name) => name.endsWith(".json"),
    );
    expect(runHistories.length).toBeGreaterThan(0);
    expect(runHistories.some((text) => text.includes("readFile"))).toBe(true);
    for (const text of runHistories) expectZeroCanary(text);

    const rawExchangeDir = path.join(stateDirectory, "devtools", "raw-exchanges");
    const rawExchanges = await readAllMatchingFiles(
      rawExchangeDir,
      (name) => name.startsWith("raw-exchange-") && name.endsWith(".jsonl"),
    );
    expect(rawExchanges.length).toBeGreaterThan(0);
    const joinedRawExchange = rawExchanges.join("\n");
    expect(joinedRawExchange).toContain("key-pem-private-key");
    expectZeroCanary(joinedRawExchange);
  });
});
