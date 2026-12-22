/**
 * 契约 §13.2：逐级授权裁决派发。
 *
 * 流程顺序固定：解析升级文本 → 惯例库自动批准短路（fail-closed）→ 逐级路由 →
 * 上级裁决（批准/拒绝）→ 用户通道兜底。
 * 模块只做纯编排逻辑，存储、授权登记、指令下发与用户上报全部经 deps 注入。
 */
import { buildPermissionGuidanceFingerprint } from "./permission-guidance-store.js";
import type {
  PermissionGuidanceEntry,
  PermissionGuidanceStore,
} from "./permission-guidance-store.js";
import { resolvePermissionAdjudicationRoute } from "./permission-adjudication-router.js";

export interface PermissionAdjudicationDispatchInput {
  /** 请求方（worker 绝对身份）。 */
  readonly ownerAgentInstanceId: string;
  readonly taskId: string;
  /** 升级文本（结构化询问的解析来源）。 */
  readonly message: string;
  readonly missionId: string;
}

export type PermissionAdjudicationDisposition =
  | "auto-approved-by-guidance"
  | "adjudicated-approve"
  | "adjudicated-reject"
  | "escalated-to-user";

/** 上级模型裁决窄输入：只暴露本次裁决必需的信息与严格过滤后的惯例条目。 */
export interface PermissionAdjudicationProviderInput {
  readonly requesterAgentInstanceId: string;
  readonly adjudicatorAgentInstanceId: string;
  readonly chain: ReadonlyArray<string>;
  readonly toolName: string;
  readonly argumentsJson: string;
  readonly explanation: string;
  readonly guidanceEntries: ReadonlyArray<PermissionGuidanceEntry>;
}

export type PermissionAdjudicationProvider = (
  input: PermissionAdjudicationProviderInput,
) => Promise<{ decision: "approve" | "reject"; reason: string } | null>;

/** 惯例库端口（取实际 store 方法的子集，便于测试注入假实现）。 */
export type PermissionGuidanceStorePort = Pick<
  PermissionGuidanceStore,
  | "findAutoApprovePrecedent"
  | "appendPrecedent"
  | "listRelevantForAdjudication"
  | "markUsed"
>;

export type PermissionAdjudicationObservationEvent =
  | {
      readonly kind: "routed";
      readonly routeKind: "agent" | "user" | "refused";
      readonly chain: ReadonlyArray<string>;
      readonly superiorAgentInstanceId: string | null;
      readonly refusedReason: string | null;
    }
  | {
      readonly kind: "finished";
      readonly disposition: PermissionAdjudicationDisposition;
      /** 裁决方：上级 agent id / "user" / "guidance" / null（解析失败等无裁决方）。 */
      readonly adjudicator: string | null;
      readonly reason: string;
    };

export interface PermissionAdjudicationDispatchDeps {
  readonly parseAsk: (message: string) => {
    taskIdentifier: string;
    toolName: string;
    argumentsJson: string;
    explanation: string;
  } | null;
  readonly guidanceStore?: PermissionGuidanceStorePort | null;
  readonly resolveProjectIdentifier: (
    missionId: string,
  ) => Promise<string | null> | string | null;
  readonly resolvePermissionProfileRevision: () =>
    | Promise<number | null>
    | number
    | null;
  readonly resolveParentOf: (agentInstanceId: string) => string | null;
  readonly resolveGrantedToolNames: (
    agentInstanceId: string,
  ) => ReadonlyArray<string> | null;
  readonly adjudicationProvider?: PermissionAdjudicationProvider | null;
  readonly grantScopeAuthorization: (input: {
    toolName: string;
    argumentsJson: string;
  }) => Promise<unknown>;
  readonly sendInstruction: (
    missionId: string,
    instructionText: string,
  ) => void | Promise<void>;
  readonly escalateToUser: (
    input: PermissionAdjudicationDispatchInput,
  ) => void | Promise<void>;
  /** 裁决链观测事件（可选；best-effort，模块内部亦吞掉回调异常）。 */
  readonly recordEvent?: (
    event: PermissionAdjudicationObservationEvent,
  ) => void | Promise<void>;
}

export interface AdjudicationProfileLike {
  readonly agentInstanceIdentifier: string;
  readonly parentAgentInstanceIdentifier: string | null;
  readonly allowedToolNames?: ReadonlyArray<string>;
}

/**
 * 组合"内存档案 → 创建登记表 → legacy worker 回落"的三级解析器。
 * 持久 worker 会在档案或登记表命中，绝不落到 legacy 回落（防止把自身解析为自己的上级）。
 */
export function createMissionScopedAdjudicationResolvers(input: {
  readonly requesterAgentInstanceId: string;
  /** 本次 mission 的责任 agent（worker 的直接上级）；未知传 null。 */
  readonly missionRunnerAgentInstanceId: string | null;
  /** controller 内存档案。 */
  readonly profiles: ReadonlyArray<AdjudicationProfileLike>;
  /** 运行时创建登记表查询：命中返回 creator，未命中返回 null。 */
  readonly registryResolveParentOf: (agentInstanceId: string) => string | null;
  /** 运行时授予范围查询兜底；无来源传 () => null。 */
  readonly registryResolveGrantedToolNames: (
    agentInstanceId: string,
  ) => ReadonlyArray<string> | null;
}): {
  resolveParentOf: (agentInstanceId: string) => string | null;
  resolveGrantedToolNames: (agentInstanceId: string) => ReadonlyArray<string> | null;
} {
  const findProfile = (agentInstanceId: string) =>
    input.profiles.find(
      (profile) => profile.agentInstanceIdentifier === agentInstanceId,
    );

  return {
    resolveParentOf: (agentInstanceId) => {
      const profile = findProfile(agentInstanceId);
      if (profile !== undefined) {
        return profile.parentAgentInstanceIdentifier;
      }
      const registryParent = input.registryResolveParentOf(agentInstanceId);
      if (registryParent !== null) {
        return registryParent;
      }
      if (agentInstanceId === input.requesterAgentInstanceId) {
        return input.missionRunnerAgentInstanceId;
      }
      return null;
    },
    resolveGrantedToolNames: (agentInstanceId) => {
      const profile = findProfile(agentInstanceId);
      if (profile !== undefined && profile.allowedToolNames !== undefined) {
        return profile.allowedToolNames;
      }
      return input.registryResolveGrantedToolNames(agentInstanceId) ?? null;
    },
  };
}

const GUIDANCE_CONTEXT_MAX_ENTRIES = 8;

async function emitObservation(
  deps: PermissionAdjudicationDispatchDeps,
  event: PermissionAdjudicationObservationEvent,
): Promise<void> {
  if (deps.recordEvent === undefined) {
    return;
  }
  try {
    await deps.recordEvent(event);
  } catch {
    // 观测记录失败不阻塞裁决与指令下发。
  }
}

async function escalateToUser(
  input: PermissionAdjudicationDispatchInput,
  deps: PermissionAdjudicationDispatchDeps,
  detail: { adjudicator: string | null; reason: string },
): Promise<PermissionAdjudicationDisposition> {
  await deps.escalateToUser(input);
  await emitObservation(deps, {
    kind: "finished",
    disposition: "escalated-to-user",
    adjudicator: detail.adjudicator,
    reason: detail.reason,
  });
  return "escalated-to-user";
}

/** 项目标识或权限组版本解析失败按未知处理：不参与惯例短路，但不妨碍逐级路由。 */
async function resolveGuidanceScope(
  input: PermissionAdjudicationDispatchInput,
  deps: PermissionAdjudicationDispatchDeps,
): Promise<{
  projectIdentifier: string | null;
  profileRevision: number | null;
}> {
  let projectIdentifier: string | null = null;
  let profileRevision: number | null = null;
  try {
    projectIdentifier = await deps.resolveProjectIdentifier(input.missionId);
  } catch {
    projectIdentifier = null;
  }
  try {
    profileRevision = await deps.resolvePermissionProfileRevision();
  } catch {
    profileRevision = null;
  }
  return { projectIdentifier, profileRevision };
}

async function appendDecisionPrecedent(
  input: PermissionAdjudicationDispatchInput,
  deps: PermissionAdjudicationDispatchDeps,
  entry: {
    projectIdentifier: string | null;
    profileRevision: number | null;
    adjudicatorAgentInstanceId: string;
    toolName: string;
    argumentsJson: string;
    disposition: "approve" | "reject";
    reason: string;
  },
): Promise<void> {
  const store = deps.guidanceStore ?? null;
  if (store === null || entry.projectIdentifier === null) {
    return;
  }
  try {
    await store.appendPrecedent({
      projectIdentifier: entry.projectIdentifier,
      requesterAgentInstanceId: input.ownerAgentInstanceId,
      adjudicatorAgentInstanceId: entry.adjudicatorAgentInstanceId,
      toolName: entry.toolName,
      argumentsFingerprint: buildPermissionGuidanceFingerprint({
        toolName: entry.toolName,
        argumentsJson: entry.argumentsJson,
      }),
      disposition: entry.disposition,
      reason: entry.reason,
      origin: "superior-decision",
      evidenceQuote: null,
      permissionProfileRevision: entry.profileRevision,
    });
  } catch {
    // 授权/拒绝指令已下发，惯例落盘失败不逆转已生效裁决，也不重复上报用户。
  }
}

export async function dispatchPermissionAdjudication(
  input: PermissionAdjudicationDispatchInput,
  deps: PermissionAdjudicationDispatchDeps,
): Promise<PermissionAdjudicationDisposition> {
  const ask = deps.parseAsk(input.message);
  if (ask === null) {
    return escalateToUser(input, deps, {
      adjudicator: null,
      reason: "升级文本无法解析，回退用户通道",
    });
  }

  const guidanceStore = deps.guidanceStore ?? null;
  const { projectIdentifier, profileRevision } =
    await resolveGuidanceScope(input, deps);

  if (
    guidanceStore !== null &&
    projectIdentifier !== null &&
    profileRevision !== null
  ) {
    let precedent: PermissionGuidanceEntry | null = null;
    try {
      precedent = await guidanceStore.findAutoApprovePrecedent({
        projectIdentifier,
        requesterAgentInstanceId: input.ownerAgentInstanceId,
        toolName: ask.toolName,
        argumentsFingerprint: buildPermissionGuidanceFingerprint({
          toolName: ask.toolName,
          argumentsJson: ask.argumentsJson,
        }),
        currentPermissionProfileRevision: profileRevision,
      });
    } catch {
      precedent = null;
    }
    if (precedent !== null) {
      try {
        await deps.grantScopeAuthorization({
          toolName: ask.toolName,
          argumentsJson: ask.argumentsJson,
        });
      } catch {
        // 作用域授权登记失败（如无认证身份）不能放行，回退用户裁决。
        return escalateToUser(input, deps, {
          adjudicator: "user",
          reason: "惯例命中但作用域授权登记失败，回退用户通道",
        });
      }
      await deps.sendInstruction(
        input.missionId,
        JSON.stringify({ action: "unblock", taskId: input.taskId }),
      );
      try {
        await guidanceStore.markUsed(
          projectIdentifier,
          precedent.entryIdentifier,
        );
      } catch {
        // 使用计数是观测记账，失败不影响已下发的唤醒。
      }
      // 惯例短路不经过创建链路由，故不发 routed 事件。
      await emitObservation(deps, {
        kind: "finished",
        disposition: "auto-approved-by-guidance",
        adjudicator: "guidance",
        reason: `命中授权惯例先例 ${precedent.entryIdentifier}`,
      });
      return "auto-approved-by-guidance";
    }
  }

  const route = resolvePermissionAdjudicationRoute(
    {
      requestingAgentInstanceId: input.ownerAgentInstanceId,
      requestedToolName: ask.toolName,
    },
    {
      resolveParentOf: deps.resolveParentOf,
      resolveGrantedToolNames: deps.resolveGrantedToolNames,
    },
  );
  await emitObservation(deps, {
    kind: "routed",
    routeKind: route.kind,
    chain: route.kind === "refused" ? [] : route.chain,
    superiorAgentInstanceId:
      route.kind === "agent" ? route.superiorAgentInstanceId : null,
    refusedReason: route.kind === "refused" ? route.reason : null,
  });
  if (route.kind !== "agent") {
    return escalateToUser(input, deps, {
      adjudicator: "user",
      reason:
        route.kind === "user"
          ? "路由到主层无人覆盖，转用户裁决"
          : `路由拒绝（${route.reason}），回退用户通道`,
    });
  }

  const provider = deps.adjudicationProvider ?? null;
  if (provider === null) {
    return escalateToUser(input, deps, {
      adjudicator: "user",
      reason: "上级裁决提供者未装配，回退用户通道",
    });
  }

  let guidanceEntries: ReadonlyArray<PermissionGuidanceEntry> = [];
  if (
    guidanceStore !== null &&
    projectIdentifier !== null &&
    profileRevision !== null
  ) {
    try {
      guidanceEntries = await guidanceStore.listRelevantForAdjudication({
        projectIdentifier,
        adjudicatorAgentInstanceId: route.superiorAgentInstanceId,
        requesterAgentInstanceId: input.ownerAgentInstanceId,
        toolName: ask.toolName,
        maxEntries: GUIDANCE_CONTEXT_MAX_ENTRIES,
      });
    } catch {
      guidanceEntries = [];
    }
  }

  let decision: { decision: "approve" | "reject"; reason: string } | null = null;
  try {
    decision = await provider({
      requesterAgentInstanceId: input.ownerAgentInstanceId,
      adjudicatorAgentInstanceId: route.superiorAgentInstanceId,
      chain: route.chain,
      toolName: ask.toolName,
      argumentsJson: ask.argumentsJson,
      explanation: ask.explanation,
      guidanceEntries,
    });
  } catch {
    decision = null;
  }
  if (decision === null) {
    return escalateToUser(input, deps, {
      adjudicator: "user",
      reason: "上级裁决不可用或无结论，回退用户通道",
    });
  }

  if (decision.decision === "approve") {
    try {
      await deps.grantScopeAuthorization({
        toolName: ask.toolName,
        argumentsJson: ask.argumentsJson,
      });
    } catch {
      return escalateToUser(input, deps, {
        adjudicator: "user",
        reason: "上级批准但作用域授权登记失败，回退用户通道",
      });
    }
    await deps.sendInstruction(
      input.missionId,
      JSON.stringify({ action: "unblock", taskId: input.taskId }),
    );
    await appendDecisionPrecedent(input, deps, {
      projectIdentifier,
      profileRevision,
      adjudicatorAgentInstanceId: route.superiorAgentInstanceId,
      toolName: ask.toolName,
      argumentsJson: ask.argumentsJson,
      disposition: "approve",
      reason: decision.reason,
    });
    await emitObservation(deps, {
      kind: "finished",
      disposition: "adjudicated-approve",
      adjudicator: route.superiorAgentInstanceId,
      reason: decision.reason,
    });
    return "adjudicated-approve";
  }

  await deps.sendInstruction(
    input.missionId,
    JSON.stringify({ action: "fail", taskId: input.taskId }),
  );
  await appendDecisionPrecedent(input, deps, {
    projectIdentifier,
    profileRevision,
    adjudicatorAgentInstanceId: route.superiorAgentInstanceId,
    toolName: ask.toolName,
    argumentsJson: ask.argumentsJson,
    disposition: "reject",
    reason: decision.reason,
  });
  await emitObservation(deps, {
    kind: "finished",
    disposition: "adjudicated-reject",
    adjudicator: route.superiorAgentInstanceId,
    reason: decision.reason,
  });
  return "adjudicated-reject";
}
