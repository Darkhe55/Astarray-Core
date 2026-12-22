/** §13.10 用户授意惯例：保守意图识别、近期唯一指纹绑定与 controller 落库字段。 */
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
import type { PermissionAskRequestRecord } from "../../../packages/core/src/orchestration/permission-ask-request-store.js";
import {
  detectPermissionGuidanceInstructionIntent,
  selectUniqueRecentlyDecidedAsk,
} from "../../../packages/core/src/orchestration/permission-guidance-user-instruction.js";
import {
  buildPermissionGuidanceFingerprint,
  PermissionGuidanceStore,
} from "../../../packages/core/src/orchestration/permission-guidance-store.js";
import type { PermissionProfileStore } from "../../../packages/core/src/tools/permission-profile-store.js";

const NOW_MS = Date.parse("2026-12-22T12:00:00.000Z");
const TOOL_NAME = "write_file";
const ARGUMENTS_JSON = '{"path":"config/a.json","content":"{}"}';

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
    path.join(os.tmpdir(), "astarray-user-instruction-"),
  );
});

afterEach(async () => {
  await fs
    .rm(temporaryDirectory, { recursive: true, force: true })
    .catch(() => {});
});

function makeRecord(
  overrides: Partial<PermissionAskRequestRecord> = {},
): PermissionAskRequestRecord {
  return {
    askIdentifier: "ask-1",
    ownerAgentInstanceId: "worker:mission-1:task-1:0",
    taskIdentifier: "task-1",
    toolName: TOOL_NAME,
    argumentsJson: ARGUMENTS_JSON,
    explanation: "写入配置",
    operationFingerprint: "sha256:fp-a",
    status: "allowed",
    requestRevision: 2,
    createdAtIso: "2026-12-22T11:55:00.000Z",
    expiresAtIso: null,
    decidedAtIso: "2026-12-22T11:58:00.000Z",
    decidedByAgentInstanceId: "user-1",
    ...overrides,
  };
}

describe("detectPermissionGuidanceInstructionIntent 保守识别", () => {
  it("批准向：持续标记 + 唯一批准词 ⇒ approve", () => {
    expect(detectPermissionGuidanceInstructionIntent("以后允许写入这类配置")).toBe("approve");
    expect(detectPermissionGuidanceInstructionIntent("今后这种命令直接批准执行")).toBe("approve");
    expect(detectPermissionGuidanceInstructionIntent("接下来此类请求不用问")).toBe("approve");
  });

  it("拒绝向：持续标记 + 唯一拒绝词 ⇒ reject（含'不允许'不被误判为双向）", () => {
    expect(detectPermissionGuidanceInstructionIntent("以后禁止删除备份")).toBe("reject");
    expect(detectPermissionGuidanceInstructionIntent("今后不允许执行外部脚本")).toBe("reject");
    expect(detectPermissionGuidanceInstructionIntent("每次别再执行这个命令")).toBe("reject");
    // "别再"与批准词"直接执行"同句 ⇒ 按双向歧义宁可不记
    expect(detectPermissionGuidanceInstructionIntent("每次别再直接执行这个命令")).toBeNull();
  });

  it("双向歧义 ⇒ null", () => {
    expect(detectPermissionGuidanceInstructionIntent("以后允许读但不要写")).toBeNull();
    expect(detectPermissionGuidanceInstructionIntent("以后批准还是拒绝由你定")).toBeNull();
    expect(detectPermissionGuidanceInstructionIntent("今后可以放行也可以拒绝")).toBeNull();
  });

  it("无持续标记 ⇒ null（一次性要求不沉淀为惯例）", () => {
    expect(detectPermissionGuidanceInstructionIntent("这次允许写入 a.txt")).toBeNull();
    expect(detectPermissionGuidanceInstructionIntent("请批准这个操作")).toBeNull();
  });

  it("超过 120 字符 ⇒ null；恰好 120 字符可识别", () => {
    const tooLong = "以后允许" + "长".repeat(117);
    expect(tooLong.length).toBe(121);
    expect(detectPermissionGuidanceInstructionIntent(tooLong)).toBeNull();

    const exact120 = "以后允许" + "长".repeat(116);
    expect(exact120.length).toBe(120);
    expect(detectPermissionGuidanceInstructionIntent(exact120)).toBe("approve");
  });

  it("只有持续标记但无裁决词 ⇒ null", () => {
    expect(detectPermissionGuidanceInstructionIntent("以后再说这件事")).toBeNull();
    expect(detectPermissionGuidanceInstructionIntent("")).toBeNull();
  });
});

describe("selectUniqueRecentlyDecidedAsk 窗口唯一绑定", () => {
  it("同指纹多条近期记录 ⇒ 返回 decidedAtIso 最新的一条", () => {
    const older = makeRecord({
      askIdentifier: "ask-old",
      decidedAtIso: "2026-12-22T11:56:00.000Z",
    });
    const newer = makeRecord({
      askIdentifier: "ask-new",
      decidedAtIso: "2026-12-22T11:59:00.000Z",
    });

    const selected = selectUniqueRecentlyDecidedAsk({
      records: [older, newer],
      nowMilliseconds: NOW_MS,
    });

    expect(selected?.askIdentifier).toBe("ask-new");
  });

  it("窗口内存在多个不同指纹 ⇒ null（放弃歧义绑定）", () => {
    const a = makeRecord({ operationFingerprint: "sha256:fp-a" });
    const b = makeRecord({
      askIdentifier: "ask-2",
      operationFingerprint: "sha256:fp-b",
      decidedAtIso: "2026-12-22T11:59:00.000Z",
    });

    expect(
      selectUniqueRecentlyDecidedAsk({ records: [a, b], nowMilliseconds: NOW_MS }),
    ).toBeNull();
  });

  it("超出默认 10 分钟窗口 ⇒ null", () => {
    const stale = makeRecord({ decidedAtIso: "2026-12-22T11:49:59.000Z" });
    expect(
      selectUniqueRecentlyDecidedAsk({ records: [stale], nowMilliseconds: NOW_MS }),
    ).toBeNull();
  });

  it("pending / expired / revoked 状态被忽略，仅绑定 allowed/denied", () => {
    const ignored = [
      makeRecord({ status: "pending", decidedAtIso: null, operationFingerprint: "fp-p" }),
      makeRecord({ status: "expired", decidedAtIso: null, operationFingerprint: "fp-e" }),
      makeRecord({ status: "revoked", decidedAtIso: null, operationFingerprint: "fp-r" }),
    ];
    const valid = makeRecord({
      status: "denied",
      decidedAtIso: "2026-12-22T11:58:00.000Z",
    });

    expect(
      selectUniqueRecentlyDecidedAsk({
        records: [...ignored, valid],
        nowMilliseconds: NOW_MS,
      })?.status,
    ).toBe("denied");
    expect(
      selectUniqueRecentlyDecidedAsk({ records: ignored, nowMilliseconds: NOW_MS }),
    ).toBeNull();
  });

  it("status 已终态但 decidedAtIso 为 null 或不可解析 ⇒ 忽略", () => {
    const noTime = makeRecord({ decidedAtIso: null });
    const badTime = makeRecord({ askIdentifier: "ask-bad", decidedAtIso: "not-a-date" });
    expect(
      selectUniqueRecentlyDecidedAsk({
        records: [noTime, badTime],
        nowMilliseconds: NOW_MS,
      }),
    ).toBeNull();
  });
});

function buildController(options: {
  guidanceStore?: PermissionGuidanceStore | null;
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
    workspaceBoundary: new WorkspaceBoundary(path.join(temporaryDirectory, "workspace")),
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
    permissionProfileStore: fakeProfileStore,
    currentPermissionProfileReference: {
      kind: "builtin" as const,
      profileId: "assist" as const,
    },
  });
}

describe("recordUserInstructionPrecedent 用户授意落库", () => {
  it("写入 origin=user-instruction、evidenceQuote 原文、requester/adjudicator 双 null，disposition 取授意方向", async () => {
    const store = new PermissionGuidanceStore({ stateDirectory: temporaryDirectory });
    const controller = buildController({ guidanceStore: store });
    const quote = "以后写入这个配置文件直接批准，不用再问";

    await controller.recordUserInstructionPrecedent({
      projectIdentifier: "project-a",
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
      disposition: "approve",
      evidenceQuote: quote,
    });

    const entries = await store.listAll("project-a");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      projectIdentifier: "project-a",
      requesterAgentInstanceId: null,
      adjudicatorAgentInstanceId: null,
      toolName: TOOL_NAME,
      argumentsFingerprint: buildPermissionGuidanceFingerprint({
        toolName: TOOL_NAME,
        argumentsJson: ARGUMENTS_JSON,
      }),
      disposition: "approve",
      reason: `用户授意：${quote}`,
      origin: "user-instruction",
      evidenceQuote: quote,
      permissionProfileRevision: 7,
    });
  });

  it("evidenceQuote 截断 reason 至 80 字而 evidenceQuote 保留完整原文", async () => {
    const store = new PermissionGuidanceStore({ stateDirectory: temporaryDirectory });
    const controller = buildController({ guidanceStore: store });
    const longQuote = "以后一律允许 " + "测".repeat(150);

    await controller.recordUserInstructionPrecedent({
      projectIdentifier: "project-a",
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
      disposition: "reject",
      evidenceQuote: longQuote,
    });

    const entries = await store.listAll("project-a");
    expect(entries[0]?.evidenceQuote).toBe(longQuote);
    expect(entries[0]?.reason).toBe("用户授意：" + longQuote.slice(0, 80));
    expect(entries[0]?.disposition).toBe("reject");
  });

  it("空或纯空白 evidenceQuote ⇒ 不抛错、不落库", async () => {
    const store = new PermissionGuidanceStore({ stateDirectory: temporaryDirectory });
    const controller = buildController({ guidanceStore: store });

    for (const evidenceQuote of ["", "   ", "\n\t"]) {
      await controller.recordUserInstructionPrecedent({
        projectIdentifier: "project-a",
        toolName: TOOL_NAME,
        argumentsJson: ARGUMENTS_JSON,
        disposition: "approve",
        evidenceQuote,
      });
    }

    expect(await store.listAll("project-a")).toEqual([]);
  });

  it("store 缺省或 null ⇒ 不抛错", async () => {
    for (const controller of [
      buildController({}),
      buildController({ guidanceStore: null }),
    ]) {
      await controller.recordUserInstructionPrecedent({
        projectIdentifier: "project-a",
        toolName: TOOL_NAME,
        argumentsJson: ARGUMENTS_JSON,
        disposition: "reject",
        evidenceQuote: "以后禁止这个操作",
      });
    }
    await expect(
      fs.access(path.join(temporaryDirectory, "permission-guidance")),
    ).rejects.toThrow();
  });
});
