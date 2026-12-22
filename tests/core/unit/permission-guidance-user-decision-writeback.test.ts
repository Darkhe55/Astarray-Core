/** §13.10 用户卡片裁决回写惯例库：字段映射、权限组版本绑定、未装配跳过。 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type {
  AgentRuntime,
  AgentStatus,
  FeedbackMessage,
  FeedbackTransportPort,
  ToolPort,
  TransportHealth,
} from "../../../packages/core/src/core/types.js";
import { ModeMachine } from "../../../packages/core/src/core/mode-machine.js";
import { SessionAuthorizationManager } from "../../../packages/core/src/core/permission-policy.js";
import { TaskStore } from "../../../packages/core/src/infra/task-store.js";
import { ToolRegistry } from "../../../packages/core/src/tools/registry.js";
import { BUILTIN_TOOL_DESCRIPTORS } from "../../../packages/core/src/tools/builtins.js";
import { WorkspaceBoundary } from "../../../packages/core/src/tools/workspace-boundary.js";
import { ScriptedRuntime } from "../../../packages/core/src/runtime/scripted-runtime.js";
import { MainController } from "../../../packages/core/src/orchestration/main-controller.js";
import { MissionManager } from "../../../packages/core/src/orchestration/mission-manager.js";
import {
  buildPermissionGuidanceFingerprint,
  PermissionGuidanceStore,
} from "../../../packages/core/src/orchestration/permission-guidance-store.js";
import type { PermissionProfileStore } from "../../../packages/core/src/tools/permission-profile-store.js";

const TOOL_NAME = "write_file";
const ARGUMENTS_JSON = '{"path":"a.txt","content":"x"}';

class NoopFeedbackTransport implements FeedbackTransportPort {
  onMessage(_handler: (message: FeedbackMessage) => void): void {}
  async enqueue(_message: FeedbackMessage): Promise<void> {}
  async queryHealth(): Promise<TransportHealth> {
    return { isHealthy: true, processPid: 0, protocolVersion: 1, queuedMessageCount: 0 };
  }
  async shutdown(): Promise<void> {}
  setAgentStatus(_recipientId: string, _status: AgentStatus): void {}
}

let temporaryDirectory: string;

beforeEach(async () => {
  temporaryDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "astarray-guidance-writeback-"),
  );
});

afterEach(async () => {
  await fs
    .rm(temporaryDirectory, { recursive: true, force: true })
    .catch(() => {});
});

function buildController(options: {
  guidanceStore?: PermissionGuidanceStore | null;
  withProfileStore?: boolean;
}): MainController {
  const taskStore = new TaskStore({ baseDirectory: temporaryDirectory });
  const missionManager = new MissionManager(taskStore, temporaryDirectory);
  const registry = new ToolRegistry();
  registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
  const fakeProfileStore = {
    buildBuiltinProfile: () => ({ revision: 7 }),
  } as unknown as PermissionProfileStore;

  return new MainController({
    modeMachine: new ModeMachine("assist"),
    sessionManager: new SessionAuthorizationManager(),
    taskStore,
    missionManager,
    registry,
    feedbackTransport: new NoopFeedbackTransport(),
    workspaceBoundary: new WorkspaceBoundary(
      path.join(temporaryDirectory, "workspace"),
    ),
    temporaryDirectoryPath: path.join(temporaryDirectory, "temp"),
    concurrency: 1,
    failureThreshold: 1,
    maxLoopIterations: 1,
    mainRuntimeFactory: (): AgentRuntime => new ScriptedRuntime([]),
    workerRuntimeFactory: (): AgentRuntime => new ScriptedRuntime([]),
    buildWorkerToolPort: (): ToolPort =>
      ({
        execute: async () => ({
          kind: "success",
          callId: "c-1",
          outputText: "ok",
          isSideEffectFree: true,
        }),
      }) as ToolPort,
    buildPermissionExplanation: (toolName: string) => `需要 ${toolName}`,
    streamOutput: () => {},
    ...(options.guidanceStore !== undefined
      ? { permissionGuidanceStore: options.guidanceStore }
      : {}),
    ...(options.withProfileStore === false
      ? {}
      : {
          permissionProfileStore: fakeProfileStore,
          currentPermissionProfileReference: {
            kind: "builtin" as const,
            profileId: "assist" as const,
          },
        }),
  });
}

describe("recordUserPermissionDecisionPrecedent 用户卡片裁决回写", () => {
  it("allowed-once ⇒ 落盘 approve、adjudicator=null、origin=user-decision、精确指纹与权限组版本", async () => {
    const store = new PermissionGuidanceStore({
      stateDirectory: temporaryDirectory,
    });
    const controller = buildController({ guidanceStore: store });

    await controller.recordUserPermissionDecisionPrecedent({
      projectIdentifier: "project-a",
      requesterAgentInstanceId: "worker:mission-1:task-1:0",
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
      decision: "allowed-once",
    });

    const entries = await store.listAll("project-a");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      projectIdentifier: "project-a",
      requesterAgentInstanceId: "worker:mission-1:task-1:0",
      adjudicatorAgentInstanceId: null,
      toolName: TOOL_NAME,
      argumentsFingerprint: buildPermissionGuidanceFingerprint({
        toolName: TOOL_NAME,
        argumentsJson: ARGUMENTS_JSON,
      }),
      disposition: "approve",
      reason: `用户在授权卡片上批准（${TOOL_NAME}）`,
      origin: "user-decision",
      evidenceQuote: null,
      permissionProfileRevision: 7,
    });
  });

  it("denied ⇒ 落盘 disposition=reject 与拒绝理由", async () => {
    const store = new PermissionGuidanceStore({
      stateDirectory: temporaryDirectory,
    });
    const controller = buildController({ guidanceStore: store });

    await controller.recordUserPermissionDecisionPrecedent({
      projectIdentifier: "project-a",
      requesterAgentInstanceId: "worker:mission-1:task-1:0",
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
      decision: "denied",
    });

    const entries = await store.listAll("project-a");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      disposition: "reject",
      reason: `用户在授权卡片上拒绝（${TOOL_NAME}）`,
      origin: "user-decision",
      adjudicatorAgentInstanceId: null,
    });
  });

  it("权限组存储缺省 ⇒ 仍记录先例但 permissionProfileRevision 为 null（不参与自动短路）", async () => {
    const store = new PermissionGuidanceStore({
      stateDirectory: temporaryDirectory,
    });
    const controller = buildController({
      guidanceStore: store,
      withProfileStore: false,
    });

    await controller.recordUserPermissionDecisionPrecedent({
      projectIdentifier: "project-a",
      requesterAgentInstanceId: "worker-1",
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
      decision: "allowed-once",
    });

    const entries = await store.listAll("project-a");
    expect(entries[0]?.permissionProfileRevision).toBeNull();
  });

  it("未装配 store（缺省或 null）⇒ 不抛错、不产生文件写入", async () => {
    await buildController({}).recordUserPermissionDecisionPrecedent({
      projectIdentifier: "project-a",
      requesterAgentInstanceId: "worker-1",
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
      decision: "allowed-once",
    });
    await buildController({ guidanceStore: null }).recordUserPermissionDecisionPrecedent({
      projectIdentifier: "project-a",
      requesterAgentInstanceId: "worker-1",
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
      decision: "denied",
    });

    const guidanceDir = path.join(temporaryDirectory, "permission-guidance");
    await expect(fs.access(guidanceDir)).rejects.toThrow();
  });
});
