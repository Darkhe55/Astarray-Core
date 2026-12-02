/**
 * B4/B6（2026-12-03）：完整运行时策略链下的强档执行。
 *
 * 与 worker-strong-execution 的区别：这里走 application-runtime 的工具注册、
 * 能力映射、策略包装与 Worker 工具端口，而不是直接调用 builtin。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import type { AgentEvent } from "../../../packages/core/src/core/events.js";
import type { AgentRunInput, AgentRuntime } from "../../../packages/core/src/core/types.js";

let stateDirectory: string;
let streamed: string[];

beforeEach(async () => {
  stateDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-policy-strong-"));
  streamed = [];
});

afterEach(async () => {
  await fs.rm(stateDirectory, { recursive: true, force: true, maxRetries: 6 });
});

function runtimeWith(recordedInputs: AgentRunInput[]): AgentRuntime {
  return {
    async *run(runInput: AgentRunInput): AsyncIterable<AgentEvent> {
      recordedInputs.push(runInput);
      if (recordedInputs.length === 1) {
        yield {
          kind: "toolCallRequested",
          callId: "call-policy-strong",
          toolName: "processExecution",
          argumentsJson: JSON.stringify({
            action: "start",
            environmentIdentifier: "policy-strong",
            executableIdentifier: "cmd",
            arguments: ["/c", "echo policy-strong-ok"],
            workingDirectory: ".",
            timeoutMilliseconds: 15_000,
          }),
        };
        yield { kind: "runFinished", agentId: "worker-policy", reason: "tool-calls", detail: "执行" };
        return;
      }
      yield { kind: "runFinished", agentId: "worker-policy", reason: "success", detail: "完成" };
    },
  } as AgentRuntime;
}

describe.skipIf(process.platform !== "win32")("完整策略链 × 强档沙箱", () => {
  it("① devolve 下 Worker 真实执行并回填 stdout", async () => {
    const installDirectory = path.join(process.env["LOCALAPPDATA"] ?? "", "Programs", "Astarray");
    const previousWorkingDirectory = process.cwd();
    process.chdir(installDirectory);
    try {
      const recordedInputs: AgentRunInput[] = [];
      const runtime = await createApplicationRuntime({
        mode: "devolve",
        stateDirectory,
        concurrency: 1,
        failureThreshold: 1,
        maxLoopIterations: 4,
        useFeedbackProcess: false,
        authenticatedUserId: "user-1",
        mainAgentInstanceId: "main-agent-1",
        isSandboxBackendAutoDetected: true,
        sandboxApplicationRootPath: path.join(installDirectory, "resources", "app"),
        streamOutput: (_missionIdentifier, text) => {
          streamed.push(text);
        },
        workerRuntimeFactory: () => runtimeWith(recordedInputs),
      });
      try {
        runtime.executionEnvironmentRegistry.register({
          environmentIdentifier: "policy-strong",
          toolchainVersion: "test-1",
          executableIdentifiers: { cmd: "C:\\Windows\\System32\\cmd.exe" },
          allowedInputProjectRelativePrefixes: ["."],
          allowedOutputProjectRelativePrefixes: ["."],
          resourcePolicy: { maximumCpuMilliseconds: 10_000, maximumMemoryBytes: 256 * 1024 * 1024, maximumProcessCount: 4, maximumDiskBytes: 64 * 1024 * 1024 },
          isNetworkAllowed: false,
        });
        const missionIdentifier = await runtime.controller.handleUserMessage(
          "在强档沙箱执行命令",
          { projectIdentifier: "project-test" },
        );
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline) {
          if (recordedInputs.length >= 2) break;
          const status = (await runtime.controller.queryMissionStatus(missionIdentifier))?.summary?.status ?? "";
          if (["done", "blocked", "failed", "cancelled"].includes(status)) break;
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const observed = JSON.stringify(recordedInputs) + "\n" + streamed.join("\n");
        expect(observed).toContain("policy-strong-ok");
        expect(observed).not.toContain("permission-ask-pending");
      } finally {
        await runtime.shutdown().catch(() => undefined);
      }
    } finally {
      process.chdir(previousWorkingDirectory);
    }
  }, 120_000);
});
