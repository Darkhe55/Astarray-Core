/**
 * V3-#1（2026-12-20）：processExecution 参数协议与授权恢复。
 *
 * V3 实测死链：模型携带工具面 schema 已展示、白名单却未收的 `reason` 调用
 * start ⇒ 「未知参数: reason」；该错误以普通 Error 抛出被归类为结果未知
 * ⇒ 单次授权被消费成 requires-reconciliation ⇒ 重试恒「授权已被消费」；
 * 模型最终只能伪造 executionId 得到「执行不存在」。
 *
 * 修复四层：
 *  ① start 接受可选 `reason`（陈述性字段，随执行记录持久化）；
 *  ② `reason` 不参与逻辑操作指纹（换措辞不换操作）；
 *  ③ 参数校验失败 = 前置拒绝（sideEffectStatus none ⇒ 释放预留、恢复授权）；
 *  ④ taskSequenceStatus 缺省 sequenceId ⇒ 本人中心序列。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BUILTIN_TOOL_DESCRIPTORS,
  executeBuiltinTool,
} from "../../../packages/core/src/tools/builtins.js";
import { DomainError } from "../../../packages/core/src/core/errors.js";
import { ModeMachine } from "../../../packages/core/src/core/mode-machine.js";
import {
  PermissionDecider,
  SessionAuthorizationManager,
} from "../../../packages/core/src/core/permission-policy.js";
import { PolicyWrapper } from "../../../packages/core/src/tools/policy-wrapper.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { ToolRegistry } from "../../../packages/core/src/tools/registry.js";
import {
  ScopeAuthorizationGate,
  ScopeGatedToolPort,
} from "../../../packages/core/src/tools/scope-authorization-gate.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";

let temporaryDirectory: string;
let workspaceDirectory: string;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v3-pe-"));
  workspaceDirectory = path.join(temporaryDirectory, "workspace");
  await fs.mkdir(workspaceDirectory);
  await fs.mkdir(path.join(temporaryDirectory, "temp"));
});

afterEach(async () => {
  await fs.rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const AGENT_ID = "worker:mission-1:T-1:1";

const START_ARGUMENTS = {
  action: "start",
  environmentIdentifier: "env-node",
  executableIdentifier: "node",
  arguments: ["v3clean-calc.mjs"],
  workingDirectory: ".",
};

function fakeController(captured: { startRequest?: Record<string, unknown> }) {
  return {
    start: async (input: { request: Record<string, unknown> }) => {
      captured.startRequest = input.request;
      return { executionId: "exec-1", status: "running", isReusedByIdempotencyKey: false };
    },
    status: async () => ({ executionId: "exec-1", status: "running" }),
    readOutput: async () => ({
      executionId: "exec-1",
      stream: "stdout",
      text: "",
      nextCursorBytes: 0,
    }),
    cancel: async () => ({ executionId: "exec-1", status: "cancelled" }),
  } as never;
}

function buildOwnership() {
  return {
    projectIdentifier: "probe-project",
    agentInstanceIdentifier: AGENT_ID,
    missionIdentifier: "mission-1",
    taskIdentifier: "T-1",
    attemptNumber: 1,
    authorizationRevision: 1,
  } as never;
}

async function buildContext(overrides: Record<string, unknown> = {}) {
  return {
    workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
    temporaryDirectoryPath: path.join(temporaryDirectory, "temp"),
    requestingAgentInstanceId: AGENT_ID,
    backupServicePort: null,
    vault: null,
    deletionController: null,
    protectedStoragePolicy: new ProtectedStoragePolicy({
      stateDirectoryPath: temporaryDirectory,
    }),
    ...overrides,
  } as never;
}

describe("V3-#1：processExecution 参数协议与授权恢复", () => {
  it("① start 携带 reason ⇒ 校验通过并透传到执行请求（陈述性字段）", async () => {
    const captured: { startRequest?: Record<string, unknown> } = {};
    const context = await buildContext({
      processExecutionController: fakeController(captured),
      processExecutionOwnership: buildOwnership(),
    });
    const outcome = await executeBuiltinTool(
      "processExecution",
      JSON.stringify({ ...START_ARGUMENTS, reason: "运行生成的计算脚本验证输出" }),
      context,
    );
    expect(JSON.parse(outcome.outputText)).toMatchObject({ executionId: "exec-1" });
    expect(captured.startRequest?.["reason"]).toBe("运行生成的计算脚本验证输出");
  });

  it("①b reason 超长（>500）⇒ execution-request-invalid", async () => {
    const captured: { startRequest?: Record<string, unknown> } = {};
    const context = await buildContext({
      processExecutionController: fakeController(captured),
      processExecutionOwnership: buildOwnership(),
    });
    const error = await executeBuiltinTool(
      "processExecution",
      JSON.stringify({ ...START_ARGUMENTS, reason: "长".repeat(501) }),
      context,
    ).catch((candidate: unknown) => candidate);
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).errorCode).toBe("execution-request-invalid");
    /** 校验失败不得触达控制器（从未进入执行）。 */
    expect(captured.startRequest).toBeUndefined();
  });

  it("② reason 不参与逻辑指纹：同参不同措辞 ⇒ 成功执行后仍按重放拒绝", async () => {
    const gate = new ScopeAuthorizationGate({
      getMode: () => "assist",
      getRegisteredProjectRoots: () => [
        {
          projectIdentifier: "probe-project",
          rootPath: workspaceDirectory,
          registeredAtIso: "2026-12-20T00:00:00.000Z",
        },
      ],
      getConfiguredDecision: () => "ask",
      isInstallationEnabled: async () => false,
      getAuthorizationRevision: () => 1,
    });
    const operation = { operationKind: "process-execution" as const, targetPath: "." };
    const reasonA = JSON.stringify({ ...START_ARGUMENTS, reason: "甲" });
    const reasonB = JSON.stringify({ ...START_ARGUMENTS, reason: "乙（换个措辞）" });
    await (
      gate as unknown as {
        grantLogicalOperationAuthorization(input: {
          operation: unknown;
          argumentsJson: string;
          approvedByUserId: string | null;
        }): Promise<unknown>;
      }
    ).grantLogicalOperationAuthorization({
      operation,
      argumentsJson: reasonA,
      approvedByUserId: "probe-user",
    });

    const first = await gate.reserveForExecution({ operation, argumentsJson: reasonA });
    expect(first.status).toBe("reserved");
    await gate.settleReservation({
      reservationIdentifier: first.reservationIdentifier ?? "",
      outcome: { kind: "success" },
    });
    /**
     * 关键断言：换个 reason 措辞不得变成「另一个操作」——否则重放保护
     * 被措辞绕过。同一逻辑操作成功结算后 ⇒ 重放拒绝。
     */
    const replay = await gate.reserveForExecution({ operation, argumentsJson: reasonB });
    expect(replay.status).toBe("replay-rejected");
  });

  it("③ 参数校验失败 ⇒ sideEffectStatus none（前置拒绝，可恢复重试）", async () => {
    const modeMachine = new ModeMachine("devolve");
    const registry = new ToolRegistry();
    registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
    const captured: { startRequest?: Record<string, unknown> } = {};
    const wrapper = new PolicyWrapper({
      permissionDecider: new PermissionDecider(modeMachine, new SessionAuthorizationManager()),
      registry,
      workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
      temporaryDirectoryPath: path.join(temporaryDirectory, "temp"),
      workerAllowedToolNames: null,
      nowUnixSeconds: () => Math.floor(Date.now() / 1000),
      getCurrentMode: () => modeMachine.getCurrentMode(),
      requestingAgentInstanceId: AGENT_ID,
      taskExecutionId: "task-1",
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: temporaryDirectory,
      }),
      processExecutionController: fakeController(captured),
      processExecutionOwnership: buildOwnership(),
    });
    const result = await wrapper.execute(
      "processExecution",
      JSON.stringify({ ...START_ARGUMENTS, reason: "跑脚本", typoParam: "x" }),
      "call-invalid-param",
      new AbortController().signal,
    );
    expect(result.kind).toBe("error");
    if (result.kind === "error") {
      expect(result.errorCode).toBe("execution-request-invalid");
      /** 从未进入副作用通道 ⇒ 门禁必须能释放预留并恢复授权。 */
      expect(result.sideEffectStatus).toBe("none");
    }
    expect(captured.startRequest).toBeUndefined();
  });

  it("④ 端到端：校验失败烧不掉授权——同一逻辑操作可重试，修正后真实执行", async () => {
    const gate = new ScopeAuthorizationGate({
      getMode: () => "assist",
      getRegisteredProjectRoots: () => [
        {
          projectIdentifier: "probe-project",
          rootPath: workspaceDirectory,
          registeredAtIso: "2026-12-20T00:00:00.000Z",
        },
      ],
      getConfiguredDecision: () => "ask",
      isInstallationEnabled: async () => false,
      getAuthorizationRevision: () => 1,
    });
    const modeMachine = new ModeMachine("devolve");
    const registry = new ToolRegistry();
    registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
    const captured: { startRequest?: Record<string, unknown> } = {};
    const wrapper = new PolicyWrapper({
      permissionDecider: new PermissionDecider(modeMachine, new SessionAuthorizationManager()),
      registry,
      workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
      temporaryDirectoryPath: path.join(temporaryDirectory, "temp"),
      workerAllowedToolNames: null,
      nowUnixSeconds: () => Math.floor(Date.now() / 1000),
      getCurrentMode: () => modeMachine.getCurrentMode(),
      requestingAgentInstanceId: AGENT_ID,
      taskExecutionId: "task-1",
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: temporaryDirectory,
      }),
      processExecutionController: fakeController(captured),
      processExecutionOwnership: buildOwnership(),
    });
    const gatedPort = new ScopeGatedToolPort(wrapper, gate);
    const operation = { operationKind: "process-execution" as const, targetPath: "." };

    /** 用户批准的原始调用带了一个工具不认识的参数（V3 的 reason 场景）。 */
    const invalidArguments = JSON.stringify({
      ...START_ARGUMENTS,
      reason: "运行脚本验证",
      unknownField: "x",
    });
    await (
      gate as unknown as {
        grantLogicalOperationAuthorization(input: {
          operation: unknown;
          argumentsJson: string;
          approvedByUserId: string | null;
        }): Promise<unknown>;
      }
    ).grantLogicalOperationAuthorization({
      operation,
      argumentsJson: invalidArguments,
      approvedByUserId: "probe-user",
    });

    const signal = new AbortController().signal;
    const first = await gatedPort.execute(
      "processExecution",
      invalidArguments,
      "call-1",
      signal,
    );
    expect(first.kind).toBe("error");
    if (first.kind === "error") {
      expect(first.errorCode).toBe("execution-request-invalid");
      expect(first.sideEffectStatus).toBe("none");
    }

    /**
     * V3 死链的修复断言：同一逻辑操作立即重试**不是** replay-rejected /
     * requires-reconciliation——授权已随「确定无副作用」恢复，
     * 再次到达工具层（仍以参数错误失败，但烧不掉第二次）。
     */
    const second = await gatedPort.execute(
      "processExecution",
      invalidArguments,
      "call-2",
      signal,
    );
    expect(second.kind).toBe("error");
    if (second.kind === "error") {
      expect(second.errorCode).toBe("execution-request-invalid");
      expect(second.sideEffectStatus).toBe("none");
    }

    /** 修正参数（去掉不识别的字段）⇒ 用户重新授权后真实执行成功。 */
    const correctedArguments = JSON.stringify({ ...START_ARGUMENTS, reason: "运行脚本验证" });
    await (
      gate as unknown as {
        grantLogicalOperationAuthorization(input: {
          operation: unknown;
          argumentsJson: string;
          approvedByUserId: string | null;
        }): Promise<unknown>;
      }
    ).grantLogicalOperationAuthorization({
      operation,
      argumentsJson: correctedArguments,
      approvedByUserId: "probe-user",
    });
    const third = await gatedPort.execute(
      "processExecution",
      correctedArguments,
      "call-3",
      signal,
    );
    expect(third.kind).toBe("success");
    expect(captured.startRequest?.["reason"]).toBe("运行脚本验证");
  });

  it("⑤ taskSequenceStatus 缺省 sequenceId ⇒ 按本人名下真实序列解析（V4-#2 起）", async () => {
    /**
     * 契约变化（V4-#2，2026-12-20）：缺省不再合成 `central-<agentId>`
     * （那是中央任务存储命名，版本化序列库里恒不存在）；
     * 改为 `getDefaultSnapshot` 按 owner 解析名下真实序列；
     * `central-<本人>` 别名同样路由到缺省解析，显式其它序列仍走 getSnapshot。
     */
    const captured: { defaultCalls: number; snapshotSequenceId?: string } = { defaultCalls: 0 };
    const context = await buildContext({
      taskSequenceStatusController: {
        getDefaultSnapshot: async () => {
          captured.defaultCalls += 1;
          return { sequenceId: "task-sequence", tasks: [] };
        },
        getSnapshot: async (input: { sequenceId: string }) => {
          captured.snapshotSequenceId = input.sequenceId;
          return { sequenceId: input.sequenceId, tasks: [] };
        },
      },
    });
    await executeBuiltinTool("taskSequenceStatus", "{}", context);
    expect(captured.defaultCalls).toBe(1);
    expect(captured.snapshotSequenceId).toBeUndefined();
    /** central-<本人> 别名 ⇒ 同一缺省解析。 */
    await executeBuiltinTool(
      "taskSequenceStatus",
      JSON.stringify({ sequenceId: "central-" + AGENT_ID }),
      context,
    );
    expect(captured.defaultCalls).toBe(2);
    expect(captured.snapshotSequenceId).toBeUndefined();
    /** 显式其它序列 ⇒ 仍走 getSnapshot 原路径。 */
    await executeBuiltinTool(
      "taskSequenceStatus",
      JSON.stringify({ sequenceId: "sequence-explicit" }),
      context,
    );
    expect(captured.defaultCalls).toBe(2);
    expect(captured.snapshotSequenceId).toBe("sequence-explicit");
  });
});
