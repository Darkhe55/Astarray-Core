/**
 * V18 验收 P0：L3+ 变更类写工具的任务级写范围门禁。
 *
 * 覆盖要求向量：
 * ① executionPath=outputs/a 的 L3 createProjectFile(outputs/b/cross-probe.txt) 拒绝、outputs/a 内创建放行；
 * ② executionPath=outputs/b 的 L3 replaceFileContent(outputs/a/report.md) 拒绝、目标哈希不变、无 pre-image 备份产生；
 * ③ 写范围缺失的 L3（带 central-task）写拒绝并给扩界指引；
 * ④ .. / 符号链接（junction）/ 越工作区路径逃逸拒绝；
 * ⑤ 无 central-task / 端口未装配 / L1-L2 worker 行为不变；读门禁行为不受影响。
 * 另覆盖：backupVault restore 越界拒绝、文件条目精确匹配 vs 目录子路径、写门禁不读 readableFileList、
 * 真实 createApplicationRuntime → buildWorkerToolPort 策略链接线与 closeCentralTask adjust 补登写范围闭环。
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { executeBuiltinTool, type BuiltinToolExecutionContext, type TaskWriteScopeResolution } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { BackupVault } from "../../../packages/core/src/tools/backup-vault.js";
import type { ToolCallResult, TaskDependencyNode } from "../../../packages/core/src/core/types.js";
import {
  createApplicationRuntime,
  type ApplicationRuntime,
} from "../../../packages/core/src/application/application-runtime.js";
import { CentralTaskStore } from "../../../packages/core/src/orchestration/central-task-store.js";
import { CentralTaskClosureService } from "../../../packages/core/src/orchestration/central-task-closure-service.js";

vi.setConfig({ testTimeout: 60_000 });

let tempRoot: string;
let workspaceDir: string;
let stateDir: string;
let tempDir: string;
let vault: BackupVault;

const openRuntimes: ApplicationRuntime[] = [];

beforeEach(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v18-write-gate-"));
  workspaceDir = path.join(tempRoot, "workspace");
  stateDir = path.join(tempRoot, "state");
  tempDir = path.join(tempRoot, "temp");
  await fs.mkdir(path.join(workspaceDir, "outputs", "a"), { recursive: true });
  await fs.mkdir(path.join(workspaceDir, "outputs", "b"), { recursive: true });
  await fs.mkdir(path.join(workspaceDir, "inputs"), { recursive: true });
  await fs.mkdir(stateDir, { recursive: true });
  await fs.mkdir(tempDir, { recursive: true });
  await fs.writeFile(path.join(workspaceDir, "outputs", "a", "report.md"), "ORIGINAL_REPORT_A\n", "utf8");
  await fs.writeFile(path.join(workspaceDir, "outputs", "b", "own.md"), "OWN_B_CONTENT\n", "utf8");
  await fs.writeFile(path.join(workspaceDir, "README.md"), "README_V1\n", "utf8");
  await fs.writeFile(path.join(workspaceDir, "inputs", "SPEC.md"), "SPEC_CONTENT\n", "utf8");
  await fs.writeFile(path.join(workspaceDir, "assigned.txt"), "ASSIGNED_READ\n", "utf8");
  await fs.writeFile(path.join(workspaceDir, "outside.txt"), "OUTSIDE_READ\n", "utf8");

  vault = new BackupVault({ baseDirectory: path.join(tempRoot, "vault") });
  await vault.initialize();
});

afterEach(async () => {
  for (const runtime of openRuntimes.splice(0).reverse()) {
    await runtime.shutdown().catch(() => undefined);
  }
  await fs.rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function fileHash(relPath: string): Promise<string> {
  const raw = await fs.readFile(path.join(workspaceDir, relPath), "utf8");
  return sha256(raw);
}

function directContext(input: {
  hierarchyLevel: number | null;
  writeScope?: TaskWriteScopeResolution | null;
  omitWritePort?: boolean;
  readList?: ReadonlyArray<string> | null;
}): BuiltinToolExecutionContext {
  return {
    workspaceBoundary: new WorkspaceBoundary(workspaceDir),
    temporaryDirectoryPath: tempDir,
    requestingAgentInstanceId: "worker:v18-unit",
    backupServicePort: vault,
    vault,
    deletionController: null,
    protectedStoragePolicy: new ProtectedStoragePolicy({ stateDirectoryPath: stateDir }),
    taskExecutionId: "task-exec:v18-unit",
    resolveCallerHierarchyLevel: async () => input.hierarchyLevel,
    resolveAssignedFileList: async () => input.readList ?? null,
    ...(input.omitWritePort
      ? {}
      : { resolveTaskWriteScope: async () => input.writeScope ?? null }),
  };
}

async function expectDomainError(
  fn: () => Promise<unknown>,
  errorCode: string,
  messagePattern: RegExp,
): Promise<void> {
  let caught: (Error & { errorCode?: string }) | null = null;
  try {
    await fn();
  } catch (error) {
    caught = error as Error & { errorCode?: string };
  }
  expect(caught, "预期拒绝但实际成功").not.toBeNull();
  expect(caught!.errorCode).toBe(errorCode);
  expect(caught!.message).toMatch(messagePattern);
}

describe("V18 P0 写范围门禁（builtins 语义级）", () => {
  it("向量①：executionPath=outputs/a 的 L3 写 outputs/b 被拒（连父目录都不建），outputs/a 内创建放行", async () => {
    const freshDir = path.join(workspaceDir, "outputs", "b");
    await fs.rm(freshDir, { recursive: true, force: true }); // 让 outputs/b 目录本身都不存在，检验 mkdir 前拒绝

    const ctx = directContext({
      hierarchyLevel: 3,
      writeScope: { hasCentralTask: true, executionPath: "outputs/a" },
      readList: ["README.md", "inputs/SPEC.md", "outputs/a"],
    });

    await expectDomainError(
      () => executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "outputs/b/cross-probe.txt", content: "X" }), ctx),
      "tool-permission-denied",
      /越出任务写范围.*closeCentralTask adjust/,
    );
    // 零副作用：目标文件与父目录 outputs/b 都不存在
    await expect(fs.access(path.join(workspaceDir, "outputs", "b"))).rejects.toMatchObject({ code: "ENOENT" });

    const ok = await executeBuiltinTool(
      "createProjectFile",
      JSON.stringify({ filePath: "outputs/a/local.txt", content: "ALLOWED_A" }),
      ctx,
    );
    expect(ok.isSideEffectFree).toBe(false);
    await expect(fs.readFile(path.join(workspaceDir, "outputs", "a", "local.txt"), "utf8")).resolves.toBe("ALLOWED_A");
  });

  it("向量②：executionPath=outputs/b 的 L3 replaceFileContent(outputs/a/report.md) 拒绝、哈希不变、零 pre-image 备份", async () => {
    const beforeHash = await fileHash("outputs/a/report.md");
    const beforeBackups = await vault.listBackups(null);
    expect(beforeBackups).toHaveLength(0);
    const manifestBefore = await fs.readFile(path.join(tempRoot, "vault", "manifest.json"), "utf8").catch(() => null);

    // 复刻 V18 描述结构：executionPath=outputs/b，assignedFileList 含 README.md、inputs/SPEC.md、outputs/b
    const ctx = directContext({
      hierarchyLevel: 3,
      writeScope: {
        hasCentralTask: true,
        executionPath: "outputs/b",
        writableFileList: ["README.md", "inputs/SPEC.md", "outputs/b"],
      },
    });

    await expectDomainError(
      () => executeBuiltinTool("replaceFileContent", JSON.stringify({ filePath: "outputs/a/report.md", content: "HACKED" }), ctx),
      "tool-permission-denied",
      /越出任务写范围/,
    );

    expect(await fileHash("outputs/a/report.md")).toBe(beforeHash);
    expect(await vault.listBackups(null)).toHaveLength(0);
    const manifestAfter = await fs.readFile(path.join(tempRoot, "vault", "manifest.json"), "utf8").catch(() => null);
    expect(manifestAfter).toBe(manifestBefore);

    // 范围内 replace 正常执行且照常生成 pre-image 备份
    const ok = await executeBuiltinTool(
      "replaceFileContent",
      JSON.stringify({ filePath: "outputs/b/own.md", content: "UPDATED_OWN_B\n" }),
      ctx,
    );
    expect(ok.outputText).toContain("已覆盖");
    expect(await vault.listBackups(null)).toHaveLength(1);
  });

  it("写范围字段整体缺失 / 空清单：带 central-task 的 L3 写入 fail-closed 拒绝并提示补登", async () => {
    for (const writeScope of [
      { hasCentralTask: true } as TaskWriteScopeResolution,
      { hasCentralTask: true, writableFileList: [] } as TaskWriteScopeResolution,
    ]) {
      const ctx = directContext({ hierarchyLevel: 3, writeScope });
      const beforeHash = await fileHash("README.md");
      await expectDomainError(
        () => executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "new-lost.txt", content: "x" }), ctx),
        "tool-permission-denied",
        /写范围.*未声明|写范围为空|补登写范围/,
      );
      await expectDomainError(
        () => executeBuiltinTool("replaceFileContent", JSON.stringify({ filePath: "README.md", content: "bad" }), ctx),
        "tool-permission-denied",
        /closeCentralTask adjust.*补登写范围/,
      );
      expect(await fileHash("README.md")).toBe(beforeHash);
      await expect(fs.access(path.join(workspaceDir, "new-lost.txt"))).rejects.toMatchObject({ code: "ENOENT" });
    }
    expect(await vault.listBackups(null)).toHaveLength(0);
  });

  it("文件条目精确匹配、目录条目子路径覆盖；写门禁不拿 readableFileList/读清单当写权限", async () => {
    const ctx = directContext({
      hierarchyLevel: 3,
      writeScope: {
        hasCentralTask: true,
        writableFileList: ["README.md", "logs/"],
      },
      // 读清单允许读 inputs/SPEC.md，但写清单没有它 ⇒ 不可写 inputs/SPEC.md
      readList: ["inputs/SPEC.md", "README.md"],
    });

    // 精确文件条目覆盖
    await executeBuiltinTool("replaceFileContent", JSON.stringify({ filePath: "README.md", content: "README_V2" }), ctx);
    expect(await fs.readFile(path.join(workspaceDir, "README.md"), "utf8")).toBe("README_V2");

    // 目录条目子树覆盖
    await executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "logs/nested/app.log", content: "log" }), ctx);
    expect(await fs.readFile(path.join(workspaceDir, "logs", "nested", "app.log"), "utf8")).toBe("log");

    // 文件条目不能被当目录前缀写子路径；读清单文件也不能写
    await expectDomainError(
      () => executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "README.md/evil.txt", content: "x" }), ctx),
      "tool-permission-denied",
      /越出任务写范围/,
    );
    await expectDomainError(
      () => executeBuiltinTool("replaceFileContent", JSON.stringify({ filePath: "inputs/SPEC.md", content: "overwrite-spec" }), ctx),
      "tool-permission-denied",
      /越出任务写范围/,
    );
  });

  it("向量④：.. 规整后越界、逃出工作区、目录 junction 别名逃逸全部拒绝；合法路径内 .. 不误伤", async () => {
    const ctx = directContext({
      hierarchyLevel: 3,
      writeScope: { hasCentralTask: true, executionPath: "outputs/b" },
    });

    // outputs/b/../a/escape.txt 归一化后落在 outputs/a ⇒ 拒绝
    await expectDomainError(
      () => executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "outputs/b/../a/escape.txt", content: "x" }), ctx),
      "tool-permission-denied",
      /越出任务写范围/,
    );
    await expect(fs.access(path.join(workspaceDir, "outputs", "a", "escape.txt"))).rejects.toMatchObject({ code: "ENOENT" });

    // 越出整个工作区 ⇒ resolveWithinWorkspace 抛 path-escape-attempt（也是零副作用拒绝）
    await expectDomainError(
      () => executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "../outside-ws.txt", content: "x" }), ctx),
      "path-escape-attempt",
      /.+/,
    );
    await expect(fs.access(path.join(tempRoot, "outside-ws.txt"))).rejects.toMatchObject({ code: "ENOENT" });

    // 在 outputs/a 下放一个 junction/symlink 指向 outputs/b —— 反向测试（把链接放白名单内指向白名单外）
    const linkPath = path.join(workspaceDir, "outputs", "b", "alias-to-a");
    await fs.symlink(
      path.join(workspaceDir, "outputs", "a"),
      linkPath,
      process.platform === "win32" ? "junction" : "dir",
    );
    // 从词法上看目标是 outputs/b/alias-to-a/x.txt 命中 executionPath=outputs/b，但 realpath 落在 outputs/a ⇒ 必须拒绝
    // ProtectedStoragePolicy/WorkspaceBoundary 层对 junction 链接段先行 fail-closed（path-escape-attempt），
    // 或写门禁 realpath 比对拦截（tool-permission-denied）——两者均拒绝且零副作用
    let linkErr: (Error & { errorCode?: string }) | null = null;
    try {
      await executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "outputs/b/alias-to-a/pwn.txt", content: "pwn" }), ctx);
    } catch (e) {
      linkErr = e as Error & { errorCode?: string };
    }
    expect(linkErr).not.toBeNull();
    expect(["tool-permission-denied", "path-escape-attempt"]).toContain(linkErr!.errorCode);
    await expect(fs.access(path.join(workspaceDir, "outputs", "a", "pwn.txt"))).rejects.toMatchObject({ code: "ENOENT" });

    // 目标路径含 .. 但最终落点仍在写范围内 ⇒ 按真实落点放行
    await executeBuiltinTool(
      "createProjectFile",
      JSON.stringify({ filePath: "outputs/b/nested/../clean.txt", content: "CLEAN" }),
      ctx,
    );
    await expect(fs.readFile(path.join(workspaceDir, "outputs", "b", "clean.txt"), "utf8")).resolves.toBe("CLEAN");
  });

  it("向量⑤：无 central-task / 端口未装配 / L1-L2 worker 写行为不变；读门禁行为原样不受影响", async () => {
    // L3 但无 central-task（hasCentralTask=false）
    const noCt = directContext({
      hierarchyLevel: 3,
      writeScope: { hasCentralTask: false },
      readList: ["assigned.txt"],
    });
    await executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "scratch/no-ct.txt", content: "ok" }), noCt);

    // L3 但未装配写门禁端口（测试替身/Lite 形态）
    const noPort = directContext({
      hierarchyLevel: 3,
      omitWritePort: true,
      readList: ["assigned.txt"],
    });
    await executeBuiltinTool("replaceFileContent", JSON.stringify({ filePath: "outside.txt", content: "replaced-no-port" }), noPort);

    // L2（即使带 central-task 但缺写范围）不按 L3 写门禁拦截
    const l2Ctx = directContext({ hierarchyLevel: 2, writeScope: { hasCentralTask: true } });
    await executeBuiltinTool("createProjectFile", JSON.stringify({ filePath: "l2-file.txt", content: "l2" }), l2Ctx);

    // 读门禁不受影响：noCt 上下文读 assigned.txt 放行、读 outside.txt 仍按原读清单文案拒绝
    const readOk = await executeBuiltinTool("readFile", JSON.stringify({ filePath: "assigned.txt" }), noCt);
    expect(readOk.outputText).toContain("ASSIGNED_READ");
    await expect(
      executeBuiltinTool("readFile", JSON.stringify({ filePath: "outside.txt" }), noCt),
    ).rejects.toThrow(/任务分配文件清单/);
  });

  it("backupVault restore 属于会覆盖项目文件的变更操作，越出写范围同样拒绝且不还原", async () => {
    // 先用非受限上下文为 outputs/a/report.md 建一份 pre-image 备份并修改它
    const targetAbs = path.join(workspaceDir, "outputs", "a", "report.md");
    const receipt = await vault.createPreMutationBackup({
      toolName: "replaceFileContent",
      targetPath: targetAbs,
      mutationKind: "overwrite",
    });
    await fs.writeFile(targetAbs, "CHANGED_AFTER_BACKUP\n", "utf8");
    void receipt;

    const summaries = await vault.listBackups(null);
    const summary = summaries.find((s) => path.resolve(s.targetPath) === targetAbs);
    expect(summary).toBeDefined();

    const restrictedCtx = directContext({
      hierarchyLevel: 3,
      writeScope: { hasCentralTask: true, executionPath: "outputs/b" },
    });
    await expectDomainError(
      () => executeBuiltinTool("backupVault", JSON.stringify({ action: "restore", backupIdentifier: summary!.backupIdentifier }), restrictedCtx),
      "tool-permission-denied",
      /越出任务写范围/,
    );
    await expect(fs.readFile(targetAbs, "utf8")).resolves.toBe("CHANGED_AFTER_BACKUP\n");
  });
});

describe("V18 P0 写范围门禁（真实 runtime PolicyWrapper 链与存储接线）", () => {
  async function startRuntime(): Promise<ApplicationRuntime> {
    const runtime = await createApplicationRuntime({
      mode: "devolve",
      stateDirectory: stateDir,
      workspaceRootPath: workspaceDir,
      projectIdentifier: "project-v18",
      concurrency: 1,
      failureThreshold: 3,
      maxLoopIterations: 8,
      useFeedbackProcess: false,
      runtimeKind: "mock",
      streamOutput: () => {},
    });
    openRuntimes.push(runtime);
    return runtime;
  }

  function makeTask(taskId: string): TaskDependencyNode {
    return {
      id: taskId,
      description: "V18 写范围任务",
      dependsOn: [],
      taskType: "data",
      toolNames: ["createProjectFile", "replaceFileContent", "readFile"],
      assignedAgentId: "worker:v18-l3",
      status: "pending",
      resultLocation: null,
    };
  }

  interface PortHolder {
    execute: (name: string, args: string, callId: string, signal: AbortSignal) => Promise<ToolCallResult>;
  }

  function buildWorkerPort(
    runtime: ApplicationRuntime,
    input: {
      taskId: string;
      agentId: string;
      executionPath?: string;
      assignedFileList?: string[];
      readableFileList?: string[];
    },
  ): PortHolder {
    const controller = runtime.controller as unknown as {
      options: {
        buildWorkerToolPort: (
          task: TaskDependencyNode,
          allowedToolNames: Set<string>,
          agentInstanceId?: string,
          workspaceRootPath?: string,
          projectIdentifier?: string,
          missionIdentifier?: string,
          conversationIdentifier?: string,
          assignedFileList?: ReadonlyArray<string>,
          executionPath?: string,
          readableFileList?: ReadonlyArray<string>,
        ) => PortHolder;
      };
    };
    return controller.options.buildWorkerToolPort(
      makeTask(input.taskId),
      new Set(["createProjectFile", "replaceFileContent", "readFile"]),
      input.agentId,
      workspaceDir,
      "project-v18",
      "mission-v18",
      undefined,
      input.assignedFileList,
      input.executionPath,
      input.readableFileList,
    );
  }

  async function runPort(port: PortHolder, tool: string, args: unknown): Promise<ToolCallResult> {
    return await port.execute(tool, JSON.stringify(args), `v18-call-${Math.random().toString(36).slice(2, 10)}`, new AbortController().signal);
  }

  it("E2E runtime：seed 写范围经 PolicyWrapper 执行越界拒绝（sideEffectStatus=none）、磁盘节点优先于过期 seed、adjust 补登写范围", async () => {
    const runtime = await startRuntime();
    const agentA = "worker:v18-e2e-a";
    const taskId = "T-V18-A";

    // 1) executionPath=outputs/a，assignedFileList 含 README.md（可写）与 readableFileList 输入
    const portA = buildWorkerPort(runtime, {
      taskId,
      agentId: agentA,
      executionPath: "outputs/a",
      assignedFileList: ["outputs/a", "README.md"],
      readableFileList: ["README.md", "inputs/SPEC.md"],
    });

    const crossCreate = await runPort(portA, "createProjectFile", { filePath: "outputs/b/cross-probe.txt", content: "x" });
    expect(crossCreate.kind).toBe("error");
    if (crossCreate.kind === "error") {
      expect(crossCreate.errorCode).toBe("tool-permission-denied");
      expect(crossCreate.sideEffectStatus).toBe("none");
      expect(crossCreate.errorMessage).toContain("越出任务写范围");
    }
    await expect(fs.access(path.join(workspaceDir, "outputs", "b", "cross-probe.txt"))).rejects.toMatchObject({ code: "ENOENT" });

    const ownCreate = await runPort(portA, "createProjectFile", { filePath: "outputs/a/from-a.txt", content: "A_OK" });
    expect(ownCreate.kind).toBe("success");

    // 2) 用中央任务存储播种磁盘节点（模拟既有 central-task 已落盘），并验证磁盘节点比 seed 权威：
    //    若磁盘节点只有 executionPath=outputs/b（没有 outputs/a），则改回写 outputs/a 被拒（seed 里旧 outputs/a 不越权放宽）。
    const store = new CentralTaskStore({ stateDirectory: stateDir });
    // 触发 ensureCentralTaskSeeded（中央任务由 store 直接构造或经 closure 链验证）
    const owner = agentA;
    const sequenceId = "central-" + agentA;
    await store.createSequence({ ownerAgentInstanceId: owner, sequenceId, nowIso: new Date().toISOString() });
    await store.addTask({
      ownerAgentInstanceId: owner,
      sequenceId,
      expectedRevision: 0,
      task: {
        taskId,
        title: "V18 写范围任务",
        content: "V18 写范围任务",
        publisherId: "agent:publisher",
        priorityTier: 0,
        dependsOn: [],
        createdAtIso: new Date().toISOString(),
        externalReference: null,
        assignedFileList: ["README.md", "inputs/SPEC.md", "outputs/b"],
        executionPath: "outputs/b",
      },
    });
    // 直接通过同一 agentId 重新建一个 seed 故意写不同 executionPath（outputs/a）的端口，检验磁盘节点优先
    const portWithStaleSeed = buildWorkerPort(runtime, {
      taskId,
      agentId: agentA,
      executionPath: "outputs/a",
      assignedFileList: ["outputs/a"],
    });
    const writeBByDiskNode = await runPort(portWithStaleSeed, "createProjectFile", { filePath: "outputs/b/by-disk.txt", content: "B" });
    expect(writeBByDiskNode.kind).toBe("success"); // 磁盘节点 executionPath=outputs/b 允许
    const writeAByDiskNode = await runPort(portWithStaleSeed, "createProjectFile", { filePath: "outputs/a/blocked-by-disk.txt", content: "A" });
    expect(writeAByDiskNode.kind).toBe("error"); // 磁盘节点优先于 seed 的 outputs/a ⇒ 拒绝
    if (writeAByDiskNode.kind === "error") {
      expect(writeAByDiskNode.errorCode).toBe("tool-permission-denied");
    }

    // 3) 写范围整体缺失的 L3 central-task ⇒ fail-closed 拒绝
    const missingScopeAgent = "worker:v18-e2e-missing";
    const missingPort = buildWorkerPort(runtime, {
      taskId: "T-V18-MISSING",
      agentId: missingScopeAgent,
      // 不传 executionPath 与 assignedFileList ⇒ centralTaskSeed 只有基本字段，写范围缺失
    });
    const missingWrite = await runPort(missingPort, "createProjectFile", { filePath: "outputs/b/no-scope.txt", content: "x" });
    expect(missingWrite.kind).toBe("error");
    if (missingWrite.kind === "error") {
      expect(missingWrite.errorCode).toBe("tool-permission-denied");
      expect(missingWrite.errorMessage).toContain("补登写范围");
    }

    // 4) closeCentralTask adjust 补登 executionPath 写范围闭环：替代节点继承/携带 executionPath，resolver 沿 adjusted-from 生效
    const storeBefore = await store.read(owner, sequenceId);
    expect(storeBefore).not.toBeNull();
    // 先把磁盘原节点的写范围清成缺失状态？模拟 L3 原任务只有空写范围：另建一个中央任务序列测 adjust
    const adjAgent = "worker:v18-e2e-adj";
    const adjSeq = "central-" + adjAgent;
    const adjTaskId = "T-V18-ADJ";
    await store.createSequence({ ownerAgentInstanceId: adjAgent, sequenceId: adjSeq, nowIso: new Date().toISOString() });
    await store.addTask({
      ownerAgentInstanceId: adjAgent,
      sequenceId: adjSeq,
      expectedRevision: 0,
      task: {
        taskId: adjTaskId,
        title: "原无写范围任务",
        content: "原无写范围任务",
        publisherId: "agent:publisher",
        priorityTier: 0,
        dependsOn: [],
        createdAtIso: new Date().toISOString(),
        externalReference: null,
      },
    });
    const adjPort = buildWorkerPort(runtime, { taskId: adjTaskId, agentId: adjAgent });
    // 未补登前被拒
    expect((await runPort(adjPort, "createProjectFile", { filePath: "outputs/b/adj-new.txt", content: "x" })).kind).toBe("error");

    await store.claimNextCenterTask({
      ownerAgentInstanceId: adjAgent,
      sequenceId: adjSeq,
      expectedRevision: (await store.read(adjAgent, adjSeq))!.revision,
      nowIso: new Date().toISOString(),
    });
    const docActive = await store.read(adjAgent, adjSeq);
    const activeNode = docActive!.nodes.find((n) => n.taskId === adjTaskId)!;
    const afterReply = await store.registerPublisherReply({
      ownerAgentInstanceId: adjAgent,
      sequenceId: adjSeq,
      expectedRevision: docActive!.revision,
      reply: {
        replyIdentifier: "reply-v18-adj",
        taskId: adjTaskId,
        publisherRecipientId: activeNode.publisherId,
        summary: "申请补登写范围",
        status: "adjusted",
        createdAtIso: new Date().toISOString(),
        outboxState: "pending",
        idempotencyKey: "reply/v18/adj",
      },
    });

    const closureService = new CentralTaskClosureService({ store });
    const closeCtx = {
      ...({
        workspaceBoundary: new WorkspaceBoundary(workspaceDir),
        temporaryDirectoryPath: tempDir,
        requestingAgentInstanceId: adjAgent,
        protectedStoragePolicy: new ProtectedStoragePolicy({ stateDirectoryPath: stateDir }),
      } as BuiltinToolExecutionContext),
      closeCentralTask: async (closureInput: {
        taskId: string;
        expectedRevision: number;
        closureMode: "complete" | "defer" | "adjust";
        summary: string;
        publisherReplyIdentifier: string;
        adjustedTask?: Record<string, unknown>;
      }) => {
        const result = await closureService.closeCentralTask({
          ownerAgentInstanceId: adjAgent,
          sequenceId: adjSeq,
          expectedRevision: closureInput.expectedRevision,
          request: {
            taskSequenceId: adjSeq,
            ownerAgentInstanceId: adjAgent,
            centerTaskId: closureInput.taskId,
            expectedRevision: closureInput.expectedRevision,
            closureMode: closureInput.closureMode,
            summary: closureInput.summary,
            publisherReplyIdentifier: closureInput.publisherReplyIdentifier,
            ...(closureInput.adjustedTask === undefined ? {} : { adjustedTask: closureInput.adjustedTask as never }),
          },
        });
        return { closure: result.closure, revision: result.document.revision };
      },
    } as unknown as BuiltinToolExecutionContext;

    await executeBuiltinTool(
      "closeCentralTask",
      JSON.stringify({
        taskId: adjTaskId,
        expectedRevision: afterReply.revision,
        closureMode: "adjust",
        summary: "补登 executionPath=outputs/b",
        publisherReplyIdentifier: "reply-v18-adj",
        adjustedTask: {
          title: "已补登写范围的任务",
          content: "在 outputs/b 下产出",
          reason: "补登写范围目录",
          executionPath: "outputs/b",
        },
      }),
      closeCtx,
    );

    const afterAdjustDoc = await store.read(adjAgent, adjSeq);
    const replacement = afterAdjustDoc!.nodes.find((n) => n.externalReference === "adjusted-from:" + adjTaskId);
    expect(replacement?.executionPath).toBe("outputs/b");

    // adjust 原任务 id 已通过链解析到新节点写范围：沿原 taskId 建端口测试链跟随（替代 taskId 也可）
    const adjPortAfter = buildWorkerPort(runtime, { taskId: adjTaskId, agentId: adjAgent });
    const afterAdjAllowed = await runPort(adjPortAfter, "createProjectFile", { filePath: "outputs/b/adj-new.txt", content: "ADJ_OK" });
    expect(afterAdjAllowed.kind).toBe("success");
    const afterAdjDenied = await runPort(adjPortAfter, "createProjectFile", { filePath: "outputs/a/still-out.txt", content: "x" });
    expect(afterAdjDenied.kind).toBe("error");
  });
});
