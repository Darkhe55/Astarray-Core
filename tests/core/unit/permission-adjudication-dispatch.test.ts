/** 13.2 逐级授权裁决派发：解析回退、惯例短路、路由分流、上级裁决与失败兜底。 */
import { describe, expect, it, vi } from "vitest";

import { buildPermissionAskFromEscalation } from "../../../packages/core/src/orchestration/permission-ask-contract.js";
import {
  createMissionScopedAdjudicationResolvers,
  dispatchPermissionAdjudication,
  type PermissionAdjudicationDispatchDeps,
  type PermissionAdjudicationDispatchInput,
  type PermissionAdjudicationObservationEvent,
  type PermissionGuidanceStorePort,
} from "../../../packages/core/src/orchestration/permission-adjudication-dispatch.js";
import type { PermissionGuidanceEntry } from "../../../packages/core/src/orchestration/permission-guidance-store.js";

const TASK_ID = "task-1";
const MISSION_ID = "mission-1";
const TOOL_NAME = "write_file";
const ARGUMENTS_JSON = '{"path":"a.txt"}';

function buildMessage(): string {
  return `任务 ${TASK_ID} 需要权限调用 ${TOOL_NAME}（写入测试文件），参数: ${ARGUMENTS_JSON}`;
}

function makeInput(
  overrides: Partial<PermissionAdjudicationDispatchInput> = {},
): PermissionAdjudicationDispatchInput {
  return {
    ownerAgentInstanceId: "worker-1",
    taskId: TASK_ID,
    message: buildMessage(),
    missionId: MISSION_ID,
    ...overrides,
  };
}

function makePrecedent(
  overrides: Partial<PermissionGuidanceEntry> = {},
): PermissionGuidanceEntry {
  return {
    entryIdentifier: "pg-1",
    projectIdentifier: "project-a",
    requesterAgentInstanceId: "worker-1",
    adjudicatorAgentInstanceId: "leader-1",
    toolName: TOOL_NAME,
    argumentsFingerprint: "fp",
    disposition: "approve",
    reason: "此前已批准",
    origin: "superior-decision",
    evidenceQuote: null,
    permissionProfileRevision: 3,
    createdAtIso: "2026-12-22T00:00:00.000Z",
    lastUsedAtIso: null,
    useCount: 0,
    ...overrides,
  };
}

interface Harness {
  deps: PermissionAdjudicationDispatchDeps;
  guidanceStore: {
    findAutoApprovePrecedent: ReturnType<typeof vi.fn>;
    appendPrecedent: ReturnType<typeof vi.fn>;
    listRelevantForAdjudication: ReturnType<typeof vi.fn>;
    markUsed: ReturnType<typeof vi.fn>;
  };
  provider: ReturnType<typeof vi.fn>;
  grantScopeAuthorization: ReturnType<typeof vi.fn>;
  sendInstruction: ReturnType<typeof vi.fn>;
  escalateToUser: ReturnType<typeof vi.fn>;
}

function createHarness(options: {
  agents?: Record<string, { parent: string | null; granted: readonly string[] | null }>;
  precedent?: PermissionGuidanceEntry | null;
  projectIdentifier?: string | null;
  profileRevision?: number | null;
} = {}): Harness {
  const agents = options.agents ?? {
    "worker-1": { parent: "leader-1", granted: [] },
    "leader-1": { parent: null, granted: [TOOL_NAME] },
  };
  const guidanceStore = {
    findAutoApprovePrecedent: vi.fn(async () => options.precedent ?? null),
    appendPrecedent: vi.fn(async (input: Record<string, unknown>) =>
      makePrecedent(input as Partial<PermissionGuidanceEntry>),
    ),
    listRelevantForAdjudication: vi.fn(async () => [
      makePrecedent({ entryIdentifier: "pg-ctx" }),
    ]),
    markUsed: vi.fn(async () => undefined),
  };
  const provider = vi.fn(async () => null);
  const grantScopeAuthorization = vi.fn(async () => ({
    receiptIdentifier: "rc-1",
  }));
  const sendInstruction = vi.fn();
  const escalateToUser = vi.fn();

  const deps: PermissionAdjudicationDispatchDeps = {
    parseAsk: buildPermissionAskFromEscalation,
    guidanceStore: guidanceStore as PermissionGuidanceStorePort,
    resolveProjectIdentifier: () =>
      options.projectIdentifier === undefined ? "project-a" : options.projectIdentifier,
    resolvePermissionProfileRevision: () =>
      options.profileRevision === undefined ? 3 : options.profileRevision,
    resolveParentOf: (id) => agents[id]?.parent ?? null,
    resolveGrantedToolNames: (id) => agents[id]?.granted ?? null,
    adjudicationProvider: provider,
    grantScopeAuthorization,
    sendInstruction,
    escalateToUser,
  };

  return {
    deps,
    guidanceStore,
    provider,
    grantScopeAuthorization,
    sendInstruction,
    escalateToUser,
  };
}

describe("dispatchPermissionAdjudication 逐级授权裁决派发", () => {
  it("升级文本解析失败 ⇒ 直接回退用户通道", async () => {
    const h = createHarness({ precedent: makePrecedent() });
    const result = await dispatchPermissionAdjudication(
      makeInput({ message: "无法解析的自由文本" }),
      h.deps,
    );

    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
    expect(h.guidanceStore.findAutoApprovePrecedent).not.toHaveBeenCalled();
    expect(h.provider).not.toHaveBeenCalled();
    expect(h.grantScopeAuthorization).not.toHaveBeenCalled();
    expect(h.sendInstruction).not.toHaveBeenCalled();
  });

  it("惯例短路命中 ⇒ grant + unblock 指令 + markUsed，不调用上级裁决与用户通道", async () => {
    const precedent = makePrecedent({ entryIdentifier: "pg-hit" });
    const h = createHarness({ precedent });
    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("auto-approved-by-guidance");
    expect(h.guidanceStore.findAutoApprovePrecedent).toHaveBeenCalledWith(
      expect.objectContaining({
        projectIdentifier: "project-a",
        requesterAgentInstanceId: "worker-1",
        toolName: TOOL_NAME,
        currentPermissionProfileRevision: 3,
      }),
    );
    expect(h.grantScopeAuthorization).toHaveBeenCalledWith({
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
    });
    expect(h.sendInstruction).toHaveBeenCalledTimes(1);
    expect(h.sendInstruction).toHaveBeenCalledWith(
      MISSION_ID,
      JSON.stringify({ action: "unblock", taskId: TASK_ID }),
    );
    expect(h.sendInstruction.mock.calls[0]?.[1]).toBe(
      '{"action":"unblock","taskId":"task-1"}',
    );
    expect(h.guidanceStore.markUsed).toHaveBeenCalledWith("project-a", "pg-hit");
    expect(h.provider).not.toHaveBeenCalled();
    expect(h.escalateToUser).not.toHaveBeenCalled();
    expect(h.guidanceStore.appendPrecedent).not.toHaveBeenCalled();
  });

  it("惯例短路 grant 抛错 ⇒ 回退用户通道，不下发 unblock、不 markUsed", async () => {
    const h = createHarness({ precedent: makePrecedent() });
    h.grantScopeAuthorization.mockRejectedValueOnce(new Error("缺少认证身份"));

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
    expect(h.sendInstruction).not.toHaveBeenCalled();
    expect(h.guidanceStore.markUsed).not.toHaveBeenCalled();
    expect(h.provider).not.toHaveBeenCalled();
  });

  it("权限组 revision 为 null ⇒ 跳过短路继续逐级路由", async () => {
    const h = createHarness({
      precedent: makePrecedent(),
      profileRevision: null,
    });
    h.provider.mockResolvedValueOnce({ decision: "approve", reason: "允许" });

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(h.guidanceStore.findAutoApprovePrecedent).not.toHaveBeenCalled();
    expect(result).toBe("adjudicated-approve");
    expect(h.provider).toHaveBeenCalledTimes(1);
  });

  it("projectId 为 null ⇒ 跳过短路且裁决时不附惯例条目", async () => {
    const h = createHarness({
      precedent: makePrecedent(),
      projectIdentifier: null,
    });
    h.provider.mockResolvedValueOnce({ decision: "approve", reason: "允许" });

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(h.guidanceStore.findAutoApprovePrecedent).not.toHaveBeenCalled();
    expect(h.provider.mock.calls[0]?.[0].guidanceEntries).toEqual([]);
    expect(h.guidanceStore.listRelevantForAdjudication).not.toHaveBeenCalled();
    expect(h.guidanceStore.appendPrecedent).not.toHaveBeenCalled();
    expect(result).toBe("adjudicated-approve");
  });

  it("路由 kind=refused ⇒ 回退用户通道", async () => {
    const h = createHarness({
      agents: {
        "worker-1": { parent: "leader-1", granted: [] },
        "leader-1": { parent: "worker-1", granted: [] },
      },
    });

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
    expect(h.provider).not.toHaveBeenCalled();
    expect(h.sendInstruction).not.toHaveBeenCalled();
  });

  it("路由 kind=user（无人覆盖）⇒ 回退用户通道", async () => {
    const h = createHarness({
      agents: {
        "worker-1": { parent: "leader-1", granted: [] },
        "leader-1": { parent: null, granted: ["read_file"] },
      },
    });

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
    expect(h.provider).not.toHaveBeenCalled();
  });

  it("路由到上级但 provider 为 null ⇒ 回退用户通道", async () => {
    const h = createHarness();
    const deps = { ...h.deps, adjudicationProvider: null };

    const result = await dispatchPermissionAdjudication(makeInput(), deps);

    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
    expect(h.grantScopeAuthorization).not.toHaveBeenCalled();
  });

  it("上级裁决 approve ⇒ grant + unblock + appendPrecedent(approve/superior-decision)", async () => {
    const h = createHarness();
    h.provider.mockResolvedValueOnce({ decision: "approve", reason: "范围合理" });

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("adjudicated-approve");
    expect(h.provider).toHaveBeenCalledWith({
      requesterAgentInstanceId: "worker-1",
      adjudicatorAgentInstanceId: "leader-1",
      chain: ["leader-1"],
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
      explanation: "写入测试文件",
      guidanceEntries: [expect.objectContaining({ entryIdentifier: "pg-ctx" })],
    });
    expect(h.guidanceStore.listRelevantForAdjudication).toHaveBeenCalledWith({
      projectIdentifier: "project-a",
      adjudicatorAgentInstanceId: "leader-1",
      requesterAgentInstanceId: "worker-1",
      toolName: TOOL_NAME,
      maxEntries: 8,
    });
    expect(h.grantScopeAuthorization).toHaveBeenCalledWith({
      toolName: TOOL_NAME,
      argumentsJson: ARGUMENTS_JSON,
    });
    expect(h.sendInstruction).toHaveBeenCalledTimes(1);
    expect(h.sendInstruction).toHaveBeenCalledWith(
      MISSION_ID,
      '{"action":"unblock","taskId":"task-1"}',
    );
    expect(h.guidanceStore.appendPrecedent).toHaveBeenCalledWith(
      expect.objectContaining({
        projectIdentifier: "project-a",
        requesterAgentInstanceId: "worker-1",
        adjudicatorAgentInstanceId: "leader-1",
        toolName: TOOL_NAME,
        disposition: "approve",
        reason: "范围合理",
        origin: "superior-decision",
        permissionProfileRevision: 3,
      }),
    );
    expect(h.escalateToUser).not.toHaveBeenCalled();
  });

  it("上级裁决 approve 但 grant 抛错 ⇒ 回退用户通道，不下发 unblock", async () => {
    const h = createHarness();
    h.provider.mockResolvedValueOnce({ decision: "approve", reason: "允许" });
    h.grantScopeAuthorization.mockRejectedValueOnce(new Error("grant failed"));

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
    expect(h.sendInstruction).not.toHaveBeenCalled();
    expect(h.guidanceStore.appendPrecedent).not.toHaveBeenCalled();
  });

  it("上级裁决 reject ⇒ fail 指令 + appendPrecedent(reject)，不 grant", async () => {
    const h = createHarness();
    h.provider.mockResolvedValueOnce({ decision: "reject", reason: "风险过高" });

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("adjudicated-reject");
    expect(h.grantScopeAuthorization).not.toHaveBeenCalled();
    expect(h.sendInstruction).toHaveBeenCalledTimes(1);
    expect(h.sendInstruction).toHaveBeenCalledWith(
      MISSION_ID,
      JSON.stringify({ action: "fail", taskId: TASK_ID }),
    );
    expect(h.sendInstruction.mock.calls[0]?.[1]).toBe(
      '{"action":"fail","taskId":"task-1"}',
    );
    expect(h.guidanceStore.appendPrecedent).toHaveBeenCalledWith(
      expect.objectContaining({
        disposition: "reject",
        reason: "风险过高",
        origin: "superior-decision",
        permissionProfileRevision: 3,
      }),
    );
    expect(h.escalateToUser).not.toHaveBeenCalled();
  });

  it("provider 返回 null ⇒ 回退用户通道", async () => {
    const h = createHarness();
    h.provider.mockResolvedValueOnce(null);

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
    expect(h.sendInstruction).not.toHaveBeenCalled();
    expect(h.guidanceStore.appendPrecedent).not.toHaveBeenCalled();
  });

  it("provider 抛异常 ⇒ 回退用户通道（不静默吞掉请求）", async () => {
    const h = createHarness();
    h.provider.mockRejectedValueOnce(new Error("model unavailable"));

    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);

    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
    expect(h.sendInstruction).not.toHaveBeenCalled();
    expect(h.grantScopeAuthorization).not.toHaveBeenCalled();
  });
});

describe("createMissionScopedAdjudicationResolvers 组合解析器", () => {
  it("profiles 优先命中：普通上级如实返回，主层 parent=null 如实返回 null 不再下查", () => {
    const resolvers = createMissionScopedAdjudicationResolvers({
      requesterAgentInstanceId: "worker-1",
      missionRunnerAgentInstanceId: "runner-1",
      profiles: [
        { agentInstanceIdentifier: "leader-1", parentAgentInstanceIdentifier: "main-1" },
        { agentInstanceIdentifier: "main-1", parentAgentInstanceIdentifier: null },
      ],
      registryResolveParentOf: () => "registry-parent-should-not-win",
      registryResolveGrantedToolNames: () => null,
    });

    expect(resolvers.resolveParentOf("leader-1")).toBe("main-1");
    expect(resolvers.resolveParentOf("main-1")).toBeNull();
  });

  it("profile 未命中时 registry 命中 ⇒ 返回 registry 的 creator", () => {
    const resolvers = createMissionScopedAdjudicationResolvers({
      requesterAgentInstanceId: "worker-1",
      missionRunnerAgentInstanceId: "runner-1",
      profiles: [],
      registryResolveParentOf: (id) => (id === "worker-1" ? "creator-from-registry" : null),
      registryResolveGrantedToolNames: () => null,
    });

    expect(resolvers.resolveParentOf("worker-1")).toBe("creator-from-registry");
  });

  it("legacy worker（不在 profile 与 registry）⇒ 回落 missionRunnerAgentInstanceId", () => {
    const resolvers = createMissionScopedAdjudicationResolvers({
      requesterAgentInstanceId: "legacy-worker",
      missionRunnerAgentInstanceId: "runner-1",
      profiles: [],
      registryResolveParentOf: () => null,
      registryResolveGrantedToolNames: () => null,
    });

    expect(resolvers.resolveParentOf("legacy-worker")).toBe("runner-1");
  });

  it("持久 worker 在 registry 中 ⇒ 不回落 missionRunner（避免把自身解析为自己成环）", () => {
    const resolvers = createMissionScopedAdjudicationResolvers({
      requesterAgentInstanceId: "persistent-worker",
      missionRunnerAgentInstanceId: "persistent-worker",
      profiles: [],
      registryResolveParentOf: (id) => (id === "persistent-worker" ? "real-creator" : null),
      registryResolveGrantedToolNames: () => null,
    });

    const parent = resolvers.resolveParentOf("persistent-worker");
    expect(parent).toBe("real-creator");
    expect(parent).not.toBe("persistent-worker");
  });

  it("profile 命中但 parent=null 的 legacy worker 不回落 missionRunner", () => {
    const resolvers = createMissionScopedAdjudicationResolvers({
      requesterAgentInstanceId: "worker-1",
      missionRunnerAgentInstanceId: "runner-1",
      profiles: [
        { agentInstanceIdentifier: "worker-1", parentAgentInstanceIdentifier: null },
      ],
      registryResolveParentOf: () => null,
      registryResolveGrantedToolNames: () => null,
    });

    expect(resolvers.resolveParentOf("worker-1")).toBeNull();
  });

  it("未知身份（非请求方、不在 profile/registry）⇒ resolveParentOf 返回 null", () => {
    const resolvers = createMissionScopedAdjudicationResolvers({
      requesterAgentInstanceId: "worker-1",
      missionRunnerAgentInstanceId: "runner-1",
      profiles: [],
      registryResolveParentOf: () => null,
      registryResolveGrantedToolNames: () => null,
    });

    expect(resolvers.resolveParentOf("stranger")).toBeNull();
  });

  it("resolveGrantedToolNames：profile allowedToolNames 优先（含空数组）→ registry 兜底 → null", () => {
    const resolvers = createMissionScopedAdjudicationResolvers({
      requesterAgentInstanceId: "worker-1",
      missionRunnerAgentInstanceId: "runner-1",
      profiles: [
        {
          agentInstanceIdentifier: "a-with-tools",
          parentAgentInstanceIdentifier: null,
          allowedToolNames: ["write_file"],
        },
        {
          agentInstanceIdentifier: "a-empty-tools",
          parentAgentInstanceIdentifier: null,
          allowedToolNames: [],
        },
        {
          agentInstanceIdentifier: "a-no-tools-field",
          parentAgentInstanceIdentifier: null,
        },
      ],
      registryResolveParentOf: () => null,
      registryResolveGrantedToolNames: (id) =>
        id === "a-no-tools-field" || id === "in-registry"
          ? ["registry_tool"]
          : null,
    });

    expect(resolvers.resolveGrantedToolNames("a-with-tools")).toEqual(["write_file"]);
    expect(resolvers.resolveGrantedToolNames("a-empty-tools")).toEqual([]);
    expect(resolvers.resolveGrantedToolNames("a-no-tools-field")).toEqual([
      "registry_tool",
    ]);
    expect(resolvers.resolveGrantedToolNames("in-registry")).toEqual([
      "registry_tool",
    ]);
    expect(resolvers.resolveGrantedToolNames("unknown")).toBeNull();
  });
});

describe("dispatchPermissionAdjudication 观测事件 recordEvent", () => {
  it("路由 agent：先发 routed(agent)，裁决后按 approve 发 finished（adjudicator=上级 id）", async () => {
    const events: PermissionAdjudicationObservationEvent[] = [];
    const h = createHarness();
    h.provider.mockResolvedValueOnce({ decision: "approve", reason: "职责范围内" });
    const deps: PermissionAdjudicationDispatchDeps = {
      ...h.deps,
      recordEvent: (event) => {
        events.push(event);
      },
    };

    const result = await dispatchPermissionAdjudication(makeInput(), deps);

    expect(result).toBe("adjudicated-approve");
    expect(events).toEqual([
      {
        kind: "routed",
        routeKind: "agent",
        chain: ["leader-1"],
        superiorAgentInstanceId: "leader-1",
        refusedReason: null,
      },
      {
        kind: "finished",
        disposition: "adjudicated-approve",
        adjudicator: "leader-1",
        reason: "职责范围内",
      },
    ]);
  });

  it("reject 终态：finished(adjudicated-reject) 携带裁决人与理由", async () => {
    const events: PermissionAdjudicationObservationEvent[] = [];
    const h = createHarness();
    h.provider.mockResolvedValueOnce({ decision: "reject", reason: "越权写入" });

    const result = await dispatchPermissionAdjudication(makeInput(), {
      ...h.deps,
      recordEvent: async (event) => {
        events.push(event);
      },
    });

    expect(result).toBe("adjudicated-reject");
    expect(events[1]).toEqual({
      kind: "finished",
      disposition: "adjudicated-reject",
      adjudicator: "leader-1",
      reason: "越权写入",
    });
  });

  it("路由 user：routed(user, superior=null) + finished(escalated-to-user, adjudicator='user')", async () => {
    const events: PermissionAdjudicationObservationEvent[] = [];
    const h = createHarness({
      agents: {
        "worker-1": { parent: "leader-1", granted: [] },
        "leader-1": { parent: null, granted: ["read_file"] },
      },
    });

    const result = await dispatchPermissionAdjudication(makeInput(), {
      ...h.deps,
      recordEvent: (event) => {
        events.push(event);
      },
    });

    expect(result).toBe("escalated-to-user");
    expect(events[0]).toEqual({
      kind: "routed",
      routeKind: "user",
      chain: ["leader-1"],
      superiorAgentInstanceId: null,
      refusedReason: null,
    });
    expect(events[1]).toMatchObject({
      kind: "finished",
      disposition: "escalated-to-user",
      adjudicator: "user",
    });
  });

  it("路由 refused：routed(refused, chain=[], refusedReason 非空) + finished 回退", async () => {
    const events: PermissionAdjudicationObservationEvent[] = [];
    const h = createHarness({
      agents: {
        "worker-1": { parent: "leader-1", granted: [] },
        "leader-1": { parent: "worker-1", granted: [] },
      },
    });

    const result = await dispatchPermissionAdjudication(makeInput(), {
      ...h.deps,
      recordEvent: (event) => {
        events.push(event);
      },
    });

    expect(result).toBe("escalated-to-user");
    expect(events[0]).toMatchObject({
      kind: "routed",
      routeKind: "refused",
      chain: [],
      superiorAgentInstanceId: null,
    });
    expect(
      (events[0] as Extract<PermissionAdjudicationObservationEvent, { kind: "routed" }>)
        .refusedReason,
    ).toBeTruthy();
    expect(events[1]).toMatchObject({
      kind: "finished",
      disposition: "escalated-to-user",
      adjudicator: "user",
    });
  });

  it("惯例短路命中：不经过路由只发 finished(guidance)，reason 含先例 id", async () => {
    const events: PermissionAdjudicationObservationEvent[] = [];
    const h = createHarness({ precedent: makePrecedent({ entryIdentifier: "pg-guid" }) });

    const result = await dispatchPermissionAdjudication(makeInput(), {
      ...h.deps,
      recordEvent: (event) => {
        events.push(event);
      },
    });

    expect(result).toBe("auto-approved-by-guidance");
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      kind: "finished",
      disposition: "auto-approved-by-guidance",
      adjudicator: "guidance",
      reason: "命中授权惯例先例 pg-guid",
    });
  });

  it("解析失败回退用户：只发 finished(escalated-to-user, adjudicator=null)", async () => {
    const events: PermissionAdjudicationObservationEvent[] = [];
    const h = createHarness();

    const result = await dispatchPermissionAdjudication(
      makeInput({ message: "非升级文本" }),
      {
        ...h.deps,
        recordEvent: (event) => {
          events.push(event);
        },
      },
    );

    expect(result).toBe("escalated-to-user");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "finished",
      disposition: "escalated-to-user",
      adjudicator: null,
    });
  });

  it("recordEvent 同步或异步抛错均不影响裁决 disposition 与指令下发", async () => {
    const hSync = createHarness();
    hSync.provider.mockResolvedValueOnce({ decision: "approve", reason: "ok" });
    const syncResult = await dispatchPermissionAdjudication(makeInput(), {
      ...hSync.deps,
      recordEvent: () => {
        throw new Error("sync observation failure");
      },
    });
    expect(syncResult).toBe("adjudicated-approve");
    expect(hSync.sendInstruction).toHaveBeenCalledTimes(1);

    const hAsync = createHarness();
    const asyncResult = await dispatchPermissionAdjudication(makeInput(), {
      ...hAsync.deps,
      recordEvent: async () => {
        throw new Error("async observation failure");
      },
    });
    expect(asyncResult).toBe("escalated-to-user");
    expect(hAsync.escalateToUser).toHaveBeenCalledTimes(1);
  });

  it("未注入 recordEvent ⇒ 流程照常执行", async () => {
    const h = createHarness();
    const result = await dispatchPermissionAdjudication(makeInput(), h.deps);
    expect(result).toBe("escalated-to-user");
    expect(h.escalateToUser).toHaveBeenCalledTimes(1);
  });
});
