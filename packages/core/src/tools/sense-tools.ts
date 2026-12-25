/**
 * 感知管理四件套工具（Sense Source 一期，2026-12-25）：
 * `sense_subscribe` / `sense_adjust` / `sense_close` / `sense_list`。
 *
 * 安全契约：
 * - 工具只在 `ToolRegistry` 注册并经 `PolicyWrapper` 调用（Worker 工具子集 + 权限能力目录
 *   `sense.*` 裁决先生效），处理器内不另起权限通道。
 * - 订阅者身份与项目标识全部来自 harness 闭包，模型参数中的同名字段被拒绝（防冒充他人）。
 * - `sense_subscribe` 只接受已注册的 `sourceId`；参数白名单显式拒绝 `command`/`arguments`/
 *   `environmentIdentifier`/`executableIdentifier` 等任何命令字段，模型永远无法写命令。
 * - 幂等：同一处理器实例内相同 `callId` 返回首次结果（有界缓存 256 条），防工具循环重试重复建订阅。
 */
import { DomainError } from "../core/errors.js";
import type { ToolCallResult, ToolDescriptor } from "../core/types.js";
import type {
  SenseSourceManager,
  SenseSubscribeRequest,
} from "../orchestration/sense-source-manager.js";
import type {
  SenseDeliveryMode,
  SenseSourceParams,
} from "../orchestration/sense-source-store.js";
import type { SenseConditionMode } from "../orchestration/sense-source-condition.js";

export const SENSE_SUBSCRIBE_TOOL_NAME = "sense_subscribe";
export const SENSE_ADJUST_TOOL_NAME = "sense_adjust";
export const SENSE_CLOSE_TOOL_NAME = "sense_close";
export const SENSE_LIST_TOOL_NAME = "sense_list";

export const SENSE_TOOL_NAMES: readonly string[] = [
  SENSE_SUBSCRIBE_TOOL_NAME,
  SENSE_ADJUST_TOOL_NAME,
  SENSE_CLOSE_TOOL_NAME,
  SENSE_LIST_TOOL_NAME,
];

const SENSE_SUBSCRIBE_DESCRIPTOR: ToolDescriptor = {
  name: SENSE_SUBSCRIBE_TOOL_NAME,
  summary:
    "订阅一个宿主已注册的感知源（如水温/含氧量传感器）：只能传 sourceId，不能写命令。" +
    "可设格式模板 formatTemplate（占位 {{value}}）、频率 intervalSeconds、投递方式 deliveryMode" +
    "（turn=随回合注入 / bubble=监控气泡 / agent=回灌 Agent 回合）、priority（越大越优先保留）。",
  category: "restricted",
  toolGroup: "sense",
  mutationKind: "create-only",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {
      sourceId: { type: "string", description: "宿主已注册的感知源标识" },
      formatTemplate: { type: "string", description: "格式模板，支持 {{value}} / {{sourceId}} / {{observedAtIso}}，默认 {{value}}" },
      intervalSeconds: { type: "number", description: "读取间隔秒数（1–86400，默认取源默认值或 60）" },
      deliveryMode: { type: "string", enum: ["turn", "bubble", "agent"], description: "turn 随回合注入（默认）/ bubble 监控气泡 / agent 回灌 Agent" },
      priority: { type: "number", description: "注入优先级整数，默认 0，越大越优先" },
      staleAfterSeconds: { type: "number", description: "超过多少秒未更新视为过期（默认 max(2*intervalSeconds, 60)）" },
      label: { type: "string", description: "可选显示名称" },
      path: {
        type: "string",
        description: "file-watch 源专用：要观测的项目相对路径（必须命中宿主 allowedPathPatterns 白名单；其它源不接受）",
      },
      conditionMode: {
        type: "string",
        enum: ["always", "on-condition", "on-change"],
        description: "触发模式（与 deliveryMode 渠道配合）：always 每轮注入/推送（默认）；on-condition 条件满足才注入/推送（condition 必填）；on-change 观测原始值与上次已投递不同才注入/推送",
      },
      condition: {
        type: "object",
        description: "声明式条件谓词（仅 conditionMode=on-condition 使用，禁 eval）：{ field, op, value }；field=value 取原始值/数字，field=text 取格式化文本，其它为 JSON 点分路径；op 支持 gt/gte/lt/lte/eq/ne/contains 或 > >= < <= == !=",
        properties: {
          field: { type: "string" },
          op: { type: "string", enum: ["gt", "gte", "lt", "lte", "eq", "ne", "contains", ">", ">=", "<", "<=", "==", "!="] },
          value: { description: "比较目标值（数字比较算子要求 number）" },
        },
        required: ["field", "op", "value"],
      },
    },
    required: ["sourceId"],
  },
};

const SENSE_ADJUST_DESCRIPTOR: ToolDescriptor = {
  name: SENSE_ADJUST_TOOL_NAME,
  summary:
    "调整自己的感知订阅：调频（intervalSeconds）、调格式（formatTemplate）、改投递方式（deliveryMode）、" +
    "调优先级（priority）或暂停/恢复（action: pause | resume）。只能调整当前 Agent 自己的订阅。",
  category: "restricted",
  toolGroup: "sense",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {
      subscriptionId: { type: "string", description: "sense_subscribe 返回的订阅标识" },
      intervalSeconds: { type: "number", description: "新的读取间隔秒数（1–86400）" },
      formatTemplate: { type: "string", description: "新的格式模板（占位 {{value}}）" },
      deliveryMode: { type: "string", enum: ["turn", "bubble", "agent"] },
      priority: { type: "number" },
      staleAfterSeconds: { type: "number" },
      label: { type: "string" },
      action: { type: "string", enum: ["pause", "resume"], description: "pause 暂停 / resume 恢复" },
      conditionMode: { type: "string", enum: ["always", "on-condition", "on-change"] },
      condition: {
        description: "声明式条件谓词 { field, op, value }（仅 on-condition；传 null 清除；切到 on-condition 必须提供）",
      },
    },
    required: ["subscriptionId"],
  },
};

const SENSE_CLOSE_DESCRIPTOR: ToolDescriptor = {
  name: SENSE_CLOSE_TOOL_NAME,
  summary: "关闭并移除自己的一个感知订阅（停止周期读取与注入）。只能关闭当前 Agent 自己的订阅。",
  category: "restricted",
  toolGroup: "sense",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {
      subscriptionId: { type: "string", description: "要关闭的订阅标识" },
    },
    required: ["subscriptionId"],
  },
};

const SENSE_LIST_DESCRIPTOR: ToolDescriptor = {
  name: SENSE_LIST_TOOL_NAME,
  summary:
    "只读列出当前 Agent 自己的全部感知订阅（频率、投递方式、最新观测、lastError 等），" +
    "并附带宿主已注册可订阅的源清单（sourceId/kind/label，不含命令细节）。",
  category: "readonly",
  toolGroup: "sense",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {},
  },
};

export const SENSE_TOOL_DESCRIPTORS: readonly ToolDescriptor[] = [
  SENSE_SUBSCRIBE_DESCRIPTOR,
  SENSE_ADJUST_DESCRIPTOR,
  SENSE_CLOSE_DESCRIPTOR,
  SENSE_LIST_DESCRIPTOR,
];

type SenseToolHandler = (argumentsJson: string, callId: string) => Promise<ToolCallResult>;

const ALLOWED_KEYS: Record<string, ReadonlySet<string>> = {
  [SENSE_SUBSCRIBE_TOOL_NAME]: new Set([
    "sourceId",
    "formatTemplate",
    "intervalSeconds",
    "deliveryMode",
    "priority",
    "staleAfterSeconds",
    "label",
    "condition",
    "conditionMode",
    /** file-watch 白名单内相对路径；http-poll/command 源传了会被拒绝。 */
    "path",
  ]),
  [SENSE_ADJUST_TOOL_NAME]: new Set([
    "subscriptionId",
    "intervalSeconds",
    "formatTemplate",
    "deliveryMode",
    "priority",
    "staleAfterSeconds",
    "label",
    "action",
    "conditionMode",
    "condition",
  ]),
  [SENSE_CLOSE_TOOL_NAME]: new Set(["subscriptionId"]),
  [SENSE_LIST_TOOL_NAME]: new Set(),
};

function parseStrictObject(
  toolName: string,
  argumentsJson: string,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = argumentsJson.trim() === "" ? {} : JSON.parse(argumentsJson);
  } catch {
    throw new DomainError("sense-invalid-arguments", `${toolName} 参数不是合法 JSON`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new DomainError("sense-invalid-arguments", `${toolName} 参数必须是 JSON 对象`);
  }
  const record = parsed as Record<string, unknown>;
  const allowed = ALLOWED_KEYS[toolName] ?? new Set<string>();
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw new DomainError(
        "sense-invalid-arguments",
        `${toolName} 不接受参数 ${key}（身份由系统注入；命令与参数白名单由宿主声明，模型不可指定）`,
      );
    }
  }
  return record;
}

function toPublicSubscription(entry: {
  readonly subscriptionId: string;
  readonly sourceId: string;
  readonly formatTemplate: string;
  readonly intervalSeconds: number;
  readonly staleAfterSeconds?: number;
  readonly deliveryMode: string;
  readonly priority: number;
  readonly status: string;
  readonly nextDueAtIso: string;
  readonly observationSequence: number;
  readonly latestObservation: {
    readonly rawValue?: string;
    readonly formattedText: string;
    readonly observedAtIso: string;
  } | null;
  readonly lastError: string | null;
  readonly label?: string;
  readonly conditionMode?: SenseConditionMode;
  readonly condition?: unknown;
  readonly sourceParams?: SenseSourceParams;
}): Record<string, unknown> {
  return {
    subscriptionId: entry.subscriptionId,
    sourceId: entry.sourceId,
    formatTemplate: entry.formatTemplate,
    intervalSeconds: entry.intervalSeconds,
    conditionMode: entry.conditionMode ?? "always",
    ...(entry.condition === undefined ? {} : { condition: entry.condition }),
    ...(entry.sourceParams === undefined || Object.keys(entry.sourceParams).length === 0
      ? {}
      : { sourceParams: entry.sourceParams }),
    ...(entry.staleAfterSeconds === undefined ? {} : { staleAfterSeconds: entry.staleAfterSeconds }),
    deliveryMode: entry.deliveryMode,
    priority: entry.priority,
    status: entry.status,
    nextDueAtIso: entry.nextDueAtIso,
    observationSequence: entry.observationSequence,
    latestObservation:
      entry.latestObservation === null
        ? null
        : {
            ...(entry.latestObservation.rawValue === undefined ? {} : { rawValue: entry.latestObservation.rawValue }),
            formattedText: entry.latestObservation.formattedText,
            observedAtIso: entry.latestObservation.observedAtIso,
          },
    lastError: entry.lastError,
    ...(entry.label === undefined ? {} : { label: entry.label }),
  };
}

export function createSenseToolHandlersForCaller(input: {
  readonly manager: SenseSourceManager;
  readonly callerAgentInstanceId: string;
  readonly projectIdentifier: string;
  readonly workspaceRootPath?: string;
}): Map<string, SenseToolHandler> {
  const callIdResultCache = new Map<string, ToolCallResult>();
  const remember = (callId: string, result: ToolCallResult): void => {
    if (callIdResultCache.size >= 256) {
      const firstKey = callIdResultCache.keys().next().value;
      if (firstKey !== undefined) callIdResultCache.delete(firstKey);
    }
    callIdResultCache.set(callId, result);
  };

  const wrap = (
    toolName: string,
    isSideEffectFree: boolean,
    run: (args: Record<string, unknown>) => Promise<unknown>,
  ): SenseToolHandler =>
    async (argumentsJson, callId) => {
      const cached = callIdResultCache.get(callId);
      if (cached !== undefined) return cached;
      try {
        const parsed = parseStrictObject(toolName, argumentsJson);
        const payload = await run(parsed);
        const result: ToolCallResult = {
          kind: "success",
          callId,
          outputText: JSON.stringify(payload),
          isSideEffectFree,
        };
        remember(callId, result);
        return result;
      } catch (error) {
        if (error instanceof DomainError) {
          const result: ToolCallResult = {
            kind: "error",
            callId,
            errorCode: error.errorCode,
            errorMessage: error.message,
            isIdempotencyConfirmed: true,
            sideEffectStatus: "none",
          };
          return result;
        }
        return {
          kind: "error",
          callId,
          errorCode: "sense-tool-failed",
          errorMessage: error instanceof Error ? error.message : String(error),
          isIdempotencyConfirmed: false,
          sideEffectStatus: "unknown",
        };
      }
    };

  const subscribeHandler = wrap(SENSE_SUBSCRIBE_TOOL_NAME, false, async (args) => {
    const request: SenseSubscribeRequest = {
      subscriberAgentInstanceId: input.callerAgentInstanceId,
      projectIdentifier: input.projectIdentifier,
      sourceId: args["sourceId"] as string,
      ...(args["formatTemplate"] === undefined ? {} : { formatTemplate: args["formatTemplate"] as string }),
      ...(args["intervalSeconds"] === undefined ? {} : { intervalSeconds: args["intervalSeconds"] as number }),
      ...(args["deliveryMode"] === undefined
        ? {}
        : { deliveryMode: args["deliveryMode"] as SenseDeliveryMode }),
      ...(args["priority"] === undefined ? {} : { priority: args["priority"] as number }),
      ...(args["staleAfterSeconds"] === undefined
        ? {}
        : { staleAfterSeconds: args["staleAfterSeconds"] as number }),
      ...(args["label"] === undefined ? {} : { label: args["label"] as string }),
      ...(args["condition"] === undefined ? {} : { condition: args["condition"] }),
      ...(args["conditionMode"] === undefined
        ? {}
        : { conditionMode: args["conditionMode"] as SenseConditionMode }),
      ...(args["path"] === undefined ? {} : { sourceParams: { path: args["path"] } }),
      ...(input.workspaceRootPath === undefined ? {} : { workspaceRootPath: input.workspaceRootPath }),
    };
    const created = await input.manager.subscribe(request);
    return {
      subscription: toPublicSubscription(created),
      ...(created.lastError === null
        ? {}
        : { initialReadNote: "订阅已建立，但首次读取未成功，详情见 lastError；权限批准或源恢复后会按周期重试。" }),
    };
  });

  const adjustHandler = wrap(SENSE_ADJUST_TOOL_NAME, false, async (args) => {
    const adjusted = await input.manager.adjust({
      subscriptionId: args["subscriptionId"] as string,
      subscriberAgentInstanceId: input.callerAgentInstanceId,
      ...(args["intervalSeconds"] === undefined ? {} : { intervalSeconds: args["intervalSeconds"] as number }),
      ...(args["formatTemplate"] === undefined ? {} : { formatTemplate: args["formatTemplate"] as string }),
      ...(args["deliveryMode"] === undefined
        ? {}
        : { deliveryMode: args["deliveryMode"] as SenseDeliveryMode }),
      ...(args["priority"] === undefined ? {} : { priority: args["priority"] as number }),
      ...(args["staleAfterSeconds"] === undefined
        ? {}
        : { staleAfterSeconds: args["staleAfterSeconds"] as number }),
      ...(args["label"] === undefined ? {} : { label: args["label"] as string }),
      ...(args["action"] === undefined
        ? {}
        : { action: args["action"] as "pause" | "resume" }),
      ...(args["conditionMode"] === undefined
        ? {}
        : { conditionMode: args["conditionMode"] as SenseConditionMode }),
      ...(args["condition"] === undefined ? {} : { condition: args["condition"] }),
    });
    return { subscription: toPublicSubscription(adjusted) };
  });

  const closeHandler = wrap(SENSE_CLOSE_TOOL_NAME, false, async (args) => {
    return await input.manager.close({
      subscriptionId: args["subscriptionId"] as string,
      subscriberAgentInstanceId: input.callerAgentInstanceId,
    });
  });

  const listHandler = wrap(SENSE_LIST_TOOL_NAME, true, async () => {
    const subscriptions = await input.manager.listForAgent(input.callerAgentInstanceId);
    return {
      subscriptions: subscriptions.map(toPublicSubscription),
      availableSources: input.manager.listAvailableSources(),
    };
  });

  return new Map<string, SenseToolHandler>([
    [SENSE_SUBSCRIBE_TOOL_NAME, subscribeHandler],
    [SENSE_ADJUST_TOOL_NAME, adjustHandler],
    [SENSE_CLOSE_TOOL_NAME, closeHandler],
    [SENSE_LIST_TOOL_NAME, listHandler],
  ]);
}
