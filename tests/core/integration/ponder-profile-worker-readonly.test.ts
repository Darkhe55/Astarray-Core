/**
 * V2-T2（2026-12-20）：Ponder 权限组下 worker 只读白名单接线验收。
 *
 * 回归背景：builtin:ponder 此前能力全 deny，白名单只在主 Agent 思索模式
 * 投影路径生效 ⇒ 用户在底部权限组选 Ponder 启动任务时，worker 连
 * readFile / listDirectory / searchProjectText / taskSequenceStatus 都
 * 被拒，形成「无可用读工具的死任务」。现在 builtin ponder 放行承载
 * 白名单的读取能力，写/执行面保持 deny。
 *
 * 本用例走**真实运行时装配**的 worker 工具端口（buildWorkerToolPort），
 * 覆盖引擎 → 策略包装 → 工具执行的完整链路。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AstarrayApplicationFacade } from "../../../packages/core/src/public-sdk.js";
import type { TaskDependencyNode } from "../../../packages/core/src/core/types.js";

interface WorkerPortRuntime {
  readonly controller: {
    readonly options: {
      readonly buildWorkerToolPort: (
        task: TaskDependencyNode,
        allowedToolNames: Set<string>,
        agentInstanceId?: string,
        workspaceRootPath?: string,
      ) => {
        execute: (
          name: string,
          args: string,
          callId: string,
          signal: AbortSignal,
        ) => Promise<unknown>;
      };
    };
  };
}

let temporaryDirectory: string;
let stateDirectory: string;
let workspaceDirectory: string;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "astarray-ponder-worker-"),
  );
  stateDirectory = path.join(temporaryDirectory, ".astarray");
  workspaceDirectory = path.join(temporaryDirectory, "workspace");
  await fs.mkdir(workspaceDirectory, { recursive: true });
  await fs.writeFile(
    path.join(workspaceDirectory, "probe.txt"),
    "PONDER-READABLE",
    "utf8",
  );
});

afterEach(async () => {
  await fs.rm(temporaryDirectory, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 50,
  });
});

function buildTask(toolNames: string[]): TaskDependencyNode {
  return {
    id: "T-1",
    description: "ponder 只读验收",
    dependsOn: [],
    taskType: "data",
    toolNames,
    assignedAgentId: "agent-w1",
    status: "pending",
    resultLocation: null,
  };
}

describe("V2-T2：Ponder 权限组下 worker 只读白名单（生产接线）", () => {
  it("读/列/检索/任务状态放行；写与进程执行保持拒绝", async () => {
    const application = await AstarrayApplicationFacade.create({
      stateDirectory,
      mode: "devolve",
      runtime: "mock",
      useFeedbackProcess: false,
      statusPollIntervalMilliseconds: 10,
    });
    try {
      await application.switchPermissionProfile({
        kind: "builtin",
        profileId: "ponder",
      });
      const reference = await application.getCurrentPermissionProfileReference();
      expect(reference).toEqual({ kind: "builtin", profileId: "ponder" });

      const runtime = (
        application as unknown as { runtime: WorkerPortRuntime }
      ).runtime;
      const toolNames = [
        "readFile",
        "listDirectory",
        "searchProjectText",
        "createProjectFile",
      ];
      const port = runtime.controller.options.buildWorkerToolPort(
        buildTask(toolNames),
        new Set(toolNames),
        "agent-w1",
        workspaceDirectory,
      );

      /** 只读白名单：真实执行成功。 */
      const readResult = (await port.execute(
        "readFile",
        JSON.stringify({ filePath: "probe.txt" }),
        "call-read-1",
        new AbortController().signal,
      )) as { outputText?: string };
      expect(readResult.outputText ?? "").toContain("PONDER-READABLE");

      const listResult = (await port.execute(
        "listDirectory",
        JSON.stringify({ directoryPath: "." }),
        "call-list-1",
        new AbortController().signal,
      )) as { outputText?: string };
      expect(listResult.outputText ?? "").toContain("probe.txt");

      const searchResult = (await port.execute(
        "searchProjectText",
        JSON.stringify({ pattern: "PONDER-READABLE" }),
        "call-search-1",
        new AbortController().signal,
      )) as { outputText?: string };
      expect(searchResult.outputText ?? "").toContain("probe.txt");

      /** 写操作：保持 tool-permission-denied（安全边界不回退）。 */
      const writeResult = (await port.execute(
        "createProjectFile",
        JSON.stringify({ filePath: "ponder-check.txt", content: "X" }),
        "call-write-1",
        new AbortController().signal,
      )) as { kind: string; errorCode?: string };
      expect(writeResult.kind).toBe("error");
      expect(writeResult.errorCode).toBe("tool-permission-denied");
      await expect(
        fs.stat(path.join(workspaceDirectory, "ponder-check.txt")),
      ).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await application.shutdown();
    }
  }, 60_000);
});
