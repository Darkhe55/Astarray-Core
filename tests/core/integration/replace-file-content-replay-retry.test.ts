import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ModeMachine } from "../../../packages/core/src/core/mode-machine.js";
import {
  PermissionDecider,
  SessionAuthorizationManager,
} from "../../../packages/core/src/core/permission-policy.js";
import type { ToolCallResult, ToolPort } from "../../../packages/core/src/core/types.js";
import { BackupVault } from "../../../packages/core/src/tools/backup-vault.js";
import { BUILTIN_TOOL_DESCRIPTORS } from "../../../packages/core/src/tools/builtins.js";
import { PolicyWrapper } from "../../../packages/core/src/tools/policy-wrapper.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { ToolRegistry } from "../../../packages/core/src/tools/registry.js";
import {
  ScopeAuthorizationGate,
  ScopeGatedToolPort,
  describeToolOperation,
} from "../../../packages/core/src/tools/scope-authorization-gate.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";

let root: string;
let workspace: string;
let backupVault: BackupVault;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v23-replay-"));
  workspace = path.join(root, "workspace");
  await fs.mkdir(workspace);
  backupVault = new BackupVault({ baseDirectory: root });
  await backupVault.initialize();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function buildScopeGate(options?: { configuredDecision?: "allow" | "ask"; revisionRef?: { value: number } }) {
  const gate = new ScopeAuthorizationGate({
    getMode: () => "assist",
    getRegisteredProjectRoots: () => [
      {
        projectIdentifier: "project-v23",
        rootPath: workspace,
        registeredAtIso: "2026-12-30T00:00:00.000Z",
      },
    ],
    getConfiguredDecision: () => options?.configuredDecision ?? "ask",
    isInstallationEnabled: async () => false,
    getAuthorizationRevision: () => options?.revisionRef?.value ?? 1,
  });
  return gate;
}

function createRealBuiltinPort(input: {
  failNextPreMutationBackup?: () => boolean;
}): ToolPort {
  const modeMachine = new ModeMachine("devolve");
  const registry = new ToolRegistry();
  registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
  const policyWrapper = new PolicyWrapper({
    permissionDecider: new PermissionDecider(modeMachine, new SessionAuthorizationManager()),
    registry,
    workspaceBoundary: new WorkspaceBoundary(workspace),
    temporaryDirectoryPath: path.join(root, "temp"),
    workerAllowedToolNames: null,
    nowUnixSeconds: () => Math.floor(Date.now() / 1000),
    getCurrentMode: () => modeMachine.getCurrentMode(),
    requestingAgentInstanceId: "agent-l3-v23",
    taskExecutionId: "task-exec:l3-v23",
    protectedStoragePolicy: new ProtectedStoragePolicy({
      stateDirectoryPath: path.join(root, "protected"),
    }),
    backupServicePort: new Proxy(backupVault, {
      get(target, prop, receiver) {
        if (prop === "createPreMutationBackup") {
          return async (...args: unknown[]) => {
            if (input.failNextPreMutationBackup?.() === true) {
              throw new Error("simulated IO failure during pre-mutation backup");
            }
            return (target.createPreMutationBackup as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    }),
  } as never);

  let executeCount = 0;
  return {
    get executeCount() {
      return executeCount;
    },
    execute: async (toolName, argumentsJson, callId, signal) => {
      if (toolName === "replaceFileContent" || toolName === "createProjectFile") {
        executeCount += 1;
      }
      return policyWrapper.execute(toolName, argumentsJson, callId, signal);
    },
  } as ToolPort & { executeCount: number };
}

async function grantFor(gate: ScopeAuthorizationGate, toolName: string, argumentsJson: string) {
  const operation = describeToolOperation(toolName, argumentsJson);
  if (operation === null) throw new Error("operation must be governed");
  await gate.grantUserAuthorization({
    operation,
    approvedByUserId: "user-v23",
    argumentsJson,
  });
}

describe("V23-2 replaceFileContent 重放保护与失败不消耗授权", () => {
  it("① 端到端链路：创建文件 → 备份 IO 失败后重试修改成功 → 同参重放返回首次幂等结果且不重复执行", async () => {
    let shouldFailBackupOnce = true;
    const inner = createRealBuiltinPort({
      failNextPreMutationBackup: () => {
        if (!shouldFailBackupOnce) return false;
        shouldFailBackupOnce = false;
        return true;
      },
    });
    const gate = buildScopeGate({ configuredDecision: "ask" });
    const port = new ScopeGatedToolPort(inner, gate);

    const createArgs = JSON.stringify({ filePath: "notes.md", content: "v1 原始内容\n" });
    await grantFor(gate, "createProjectFile", createArgs);
    const created = await port.execute("createProjectFile", createArgs, "call-create", new AbortController().signal);
    expect(created.kind).toBe("success");
    const filePath = path.join(workspace, "notes.md");
    expect(await fs.readFile(filePath, "utf8")).toBe("v1 原始内容\n");

    const replaceArgs = JSON.stringify({ filePath: "notes.md", content: "v2 修复后内容\n" });
    await grantFor(gate, "replaceFileContent", replaceArgs);
    const firstReplace = await port.execute("replaceFileContent", replaceArgs, "call-replace-1", new AbortController().signal);
    expect(firstReplace.kind).toBe("error");
    expect(await fs.readFile(filePath, "utf8")).toBe("v1 原始内容\n");

    const scopeRecords = gate.listDecisionRecords().filter((r) => r.adjudicator === "authenticated-user");
    expect(scopeRecords.length).toBeGreaterThan(0);
    expect(scopeRecords.every((r) => r.consumedAtIso === null)).toBe(true);

    // 失败后重试（相同参数、不重新授权）：必须成功落盘。
    const retryReplace = await port.execute("replaceFileContent", replaceArgs, "call-replace-2", new AbortController().signal);
    expect(retryReplace.kind).toBe("success");
    expect(await fs.readFile(filePath, "utf8")).toBe("v2 修复后内容\n");
    const executionsAfterSuccess = (inner as unknown as { executeCount: number }).executeCount;

    // 同参重放：直接返回首次成功的幂等结果，内层工具不再执行，不报需重新授权。
    const replayReplace = await port.execute("replaceFileContent", replaceArgs, "call-replace-3", new AbortController().signal);
    expect(replayReplace.kind).toBe("success");
    if (replayReplace.kind === "success" && retryReplace.kind === "success") {
      expect(replayReplace.outputText).toBe(retryReplace.outputText);
      expect(replayReplace.outputText).not.toContain("该授权已被消费");
    }
    expect((inner as unknown as { executeCount: number }).executeCount).toBe(executionsAfterSuccess);
    expect(await fs.readFile(filePath, "utf8")).toBe("v2 修复后内容\n");
  });

  it("② 写入门禁/预检结构化失败（含 sideEffectStatus=unknown 的 IO 错误）不消耗授权，同参重试成功；同路径新内容不被旧已消费记录误拦", async () => {
    const gate = buildScopeGate({ configuredDecision: "allow" });
    const realInner = createRealBuiltinPort({});
    let failNextWithWriteGate = true;
    const flakyPort: ToolPort = {
      execute: async (toolName, argsJson, callId, signal): Promise<ToolCallResult> => {
        if (failNextWithWriteGate && toolName === "replaceFileContent") {
          failNextWithWriteGate = false;
          return {
            kind: "error",
            callId,
            errorCode: "tool-permission-denied",
            errorMessage: "越出任务写范围（模拟写门禁预检拒绝）",
            isIdempotencyConfirmed: true,
            sideEffectStatus: "unknown",
          };
        }
        return realInner.execute(toolName, argsJson, callId, signal);
      },
    };
    const port = new ScopeGatedToolPort(flakyPort, gate);

    const targetPath = path.join(workspace, "existing.txt");
    await fs.writeFile(targetPath, "old\n", "utf8");
    const argsJson = JSON.stringify({ filePath: targetPath, content: "fixed-content\n" });
    await grantFor(gate, "replaceFileContent", argsJson);

    const denied = await port.execute("replaceFileContent", argsJson, "call-gate-deny", new AbortController().signal);
    expect(denied.kind).toBe("error");
    expect(await fs.readFile(targetPath, "utf8")).toBe("old\n");

    const retry = await port.execute("replaceFileContent", argsJson, "call-gate-retry", new AbortController().signal);
    expect(retry.kind).toBe("success");
    expect(await fs.readFile(targetPath, "utf8")).toBe("fixed-content\n");

    // 同路径换不同内容的新逻辑操作：即使路径级 scope 记录曾被消费，也不能报「授权已被消费」。
    const secondEditArgs = JSON.stringify({ filePath: targetPath, content: "fixed-content-v3\n" });
    const secondEdit = await port.execute("replaceFileContent", secondEditArgs, "call-edit-v3", new AbortController().signal);
    expect(secondEdit.kind).toBe("success");
    expect(await fs.readFile(targetPath, "utf8")).toBe("fixed-content-v3\n");

    // 参数预检失败（缺 content）不消耗，修正参数后写入成功。
    const badParamArgs = JSON.stringify({ filePath: targetPath });
    const badParamResult = await port.execute("replaceFileContent", badParamArgs, "call-bad-param", new AbortController().signal);
    expect(badParamResult.kind).toBe("error");
    const afterBadParamArgs = JSON.stringify({ filePath: targetPath, content: "after-param-fix\n" });
    const afterBadParam = await port.execute("replaceFileContent", afterBadParamArgs, "call-after-param-fix", new AbortController().signal);
    expect(afterBadParam.kind).toBe("success");
    expect(await fs.readFile(targetPath, "utf8")).toBe("after-param-fix\n");
  });

  it("③ 授权过期与授权 revision 撤销语义保持不变（未执行成功仍不得放行）", async () => {
    const revisionRef = { value: 1 };
    const gate = buildScopeGate({ configuredDecision: "ask", revisionRef });
    const inner = createRealBuiltinPort({});
    const port = new ScopeGatedToolPort(inner, gate);

    const targetPath = path.join(workspace, "protected.txt");
    await fs.writeFile(targetPath, "untouched\n", "utf8");

    const argsJson = JSON.stringify({ filePath: targetPath, content: "should-not-write\n" });
    await grantFor(gate, "replaceFileContent", argsJson);
    revisionRef.value = 2;
    const afterRevoke = await port.execute("replaceFileContent", argsJson, "call-after-revoke", new AbortController().signal);
    expect(afterRevoke.kind).toBe("error");
    expect(await fs.readFile(targetPath, "utf8")).toBe("untouched\n");

    await gate.grantUserAuthorization({
      operation: { operationKind: "project-file-write", targetPath },
      approvedByUserId: "user-v23",
      expiresAtIso: new Date(Date.now() - 60_000).toISOString(),
    });
    const expiredDirect = await gate.authorizeForExecution({
      operationKind: "project-file-write",
      targetPath,
    });
    expect(expiredDirect.isAllowed).toBe(false);
    expect(expiredDirect.errorCode).toBe("auth-scope-authorization-expired");
  });
});
