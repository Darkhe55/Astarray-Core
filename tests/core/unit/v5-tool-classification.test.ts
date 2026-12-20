/**
 * V5-#1/#2（2026-12-20）：本地状态类工具不得落入安装门禁。
 *
 * 背景：registerArtifactManifest / replyToTaskPublisher / closeCentralTask /
 * proposeEnvironment（mutationKind: none）此前未在 TOOL_NAME_CLASS 登记，
 * 被判 unknown ⇒ 走安装门禁，userPort 缺位时 fail-closed 死锁
 * （环境提案永远无法登记、发布者答复永远无法送达）。
 * 修复：新增 local-state-mutation 分类并登记上述工具（含语义归正的 proposeGoal）。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  LocalSensitiveOperationClassifier,
  OPERATION_CLASSIFICATION_RULES_VERSION,
} from "../../../packages/core/src/tools/local-sensitive-operation-classifier.js";
import { PolicyWrapper } from "../../../packages/core/src/tools/policy-wrapper.js";
import { ToolRegistry } from "../../../packages/core/src/tools/registry.js";
import { BUILTIN_TOOL_DESCRIPTORS } from "../../../packages/core/src/tools/builtins.js";
import { GOAL_PROPOSAL_TOOL_DESCRIPTOR } from "../../../packages/core/src/tools/goal-proposal-tool.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { ProtectedStoragePolicy } from "../../../packages/core/src/tools/protected-storage-policy.js";
import { ModeMachine } from "../../../packages/core/src/core/mode-machine.js";
import {
  PermissionDecider,
  SessionAuthorizationManager,
} from "../../../packages/core/src/core/permission-policy.js";
import type { ToolDescriptor } from "../../../packages/core/src/core/types.js";

let temporaryDirectory: string;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-v5-class-"));
});

afterEach(async () => {
  await fs.rm(temporaryDirectory, { recursive: true, force: true }).catch(() => {});
});

const LOCAL_STATE_TOOLS = [
  "registerArtifactManifest",
  "replyToTaskPublisher",
  "closeCentralTask",
  "proposeEnvironment",
  "proposeGoal",
] as const;

describe("V5-#1/#2：本地状态类工具分类", () => {
  it("① 五个工具归类 local-state-mutation：非只读、非敏感、规则版本 2", () => {
    const classifier = new LocalSensitiveOperationClassifier();
    for (const toolName of LOCAL_STATE_TOOLS) {
      const classification = classifier.classifyOperation({
        toolName,
        mutationKind: "none",
      });
      expect(classification.operationClass, toolName).toBe("local-state-mutation");
      expect(classification.isProvablyReadOnly, toolName).toBe(false);
      expect(classification.isSensitive, toolName).toBe(false);
      expect(classification.rulesVersion).toBe(OPERATION_CLASSIFICATION_RULES_VERSION);
    }
  });

  it("② 包装层不将这些工具送进安装门禁；进程执行/未知类仍进门禁", async () => {
    const gateCalls: string[] = [];
    const fakeGate = {
      assertInstallationAllowed: async (input: { commandName: string }) => {
        gateCalls.push(input.commandName);
        return { allowed: true };
      },
    };
    const modeMachine = new ModeMachine("assist");
    // 测试注入宽松能力目录：控制组工具名未进默认能力映射，跳过注册校验（仅测试用）。
    const lenientCatalog = {
      assertToolMapped: () => {},
    };
    const registry = new ToolRegistry(lenientCatalog as never);
    registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
    registry.registerMany([GOAL_PROPOSAL_TOOL_DESCRIPTOR]);
    // 控制组：进程执行类（名称命中 pattern）与未知类（mutationKind none 且无映射）。
    registry.register({
      name: "shellProbeControl",
      summary: "控制组：进程执行类",
      category: "restricted",
      toolGroup: "test",
      mutationKind: "none",
      backupPolicy: "not-required",
      authorizationPolicy: "standard",
      supportedTaskTypes: ["code"],
      isIdempotent: true,
      inputSchema: { type: "object", properties: {} },
    } as ToolDescriptor);
    registry.register({
      name: "zzzUnknownControl",
      summary: "控制组：未知类",
      category: "restricted",
      toolGroup: "test",
      mutationKind: "none",
      backupPolicy: "not-required",
      authorizationPolicy: "standard",
      supportedTaskTypes: ["code"],
      isIdempotent: true,
      inputSchema: { type: "object", properties: {} },
    } as ToolDescriptor);
    const wrapper = new PolicyWrapper({
      permissionDecider: new PermissionDecider(modeMachine, new SessionAuthorizationManager()),
      registry,
      workspaceBoundary: new WorkspaceBoundary(temporaryDirectory),
      temporaryDirectoryPath: path.join(temporaryDirectory, "temp"),
      workerAllowedToolNames: null,
      nowUnixSeconds: () => 1_000_000,
      getCurrentMode: () => modeMachine.getCurrentMode(),
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: temporaryDirectory,
      }),
      installationGateGuard: fakeGate as never,
    });
    const signal = new AbortController().signal;

    const calls: Array<readonly [string, string]> = [
      ["replyToTaskPublisher", JSON.stringify({
        taskId: "T-1",
        expectedRevision: 0,
        summary: "进展",
        status: "progress",
      })],
      ["closeCentralTask", JSON.stringify({
        taskId: "T-1",
        expectedRevision: 0,
        closureMode: "complete",
        summary: "完成",
        publisherReplyIdentifier: "reply-1",
      })],
      ["proposeEnvironment", JSON.stringify({
        capability: "node",
        disclaimer: "d",
        options: [],
      })],
      ["registerArtifactManifest", JSON.stringify({
        artifactPath: "a.md",
        title: "t",
        summary: "s",
        keyPoints: ["k"],
      })],
      ["proposeGoal", JSON.stringify({ goal: "g" })],
      ["shellProbeControl", "{}"],
      ["zzzUnknownControl", "{}"],
      /**
       * 语义归正钉住（2026-12-20）：processExecution 本体（mutationKind: create-only）
       * 归 process-execution 类，但**不走安装门禁**——它是受控沙箱执行
       * （环境登记表 + proposeEnvironment 审批链 + 权限能力裁决才是它的门禁），
       * 安装门禁的内层命令分类器会把工具名误判为安装尝试并 fail-closed 死锁。
       */
      ["processExecution", JSON.stringify({ action: "status", executionId: "exec-none" })],
    ];
    for (const [toolName, argumentsJson] of calls) {
      // 不关心最终结果（权限/装配失败均可），只关心门禁是否被征询。
      await wrapper.execute(toolName, argumentsJson, "call-" + toolName, signal);
    }

    expect(gateCalls).toContain("shellProbeControl");
    expect(gateCalls).toContain("zzzUnknownControl");
    expect(gateCalls).not.toContain("processExecution");
    expect(gateCalls).not.toContain("replyToTaskPublisher");
    expect(gateCalls).not.toContain("closeCentralTask");
    expect(gateCalls).not.toContain("proposeEnvironment");
    expect(gateCalls).not.toContain("registerArtifactManifest");
    expect(gateCalls).not.toContain("proposeGoal");
  });

  it("③ processExecution 归 process-execution 类（不再因 create-only 落 file-mutation）", () => {
    const classifier = new LocalSensitiveOperationClassifier();
    const classification = classifier.classifyOperation({
      toolName: "processExecution",
      mutationKind: "create-only",
    });
    expect(classification.operationClass).toBe("process-execution");
    expect(classification.isProvablyReadOnly).toBe(false);
    expect(classification.rulesVersion).toBe(OPERATION_CLASSIFICATION_RULES_VERSION);
  });
});
