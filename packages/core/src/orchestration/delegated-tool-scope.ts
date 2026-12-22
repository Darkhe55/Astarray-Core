/**
 * 2026-12-02（S5）：委托工具范围解析。
 *
 * 规则（fail-closed）：
 * - 上级显式给出 allowedToolNames ⇒ 原样使用（再由编排器按真实工具表求交）；
 * - 未给出：
 *   - 三级执行 Agent ⇒ 只读白名单；
 *   - 主/次级 ⇒ 空（它们本来就不该执行写操作）。
 */
export function resolveDelegatedToolScope(input: {
  readonly hierarchyLevel: number;
  readonly requestedToolNames?: ReadonlyArray<string>;
  readonly readonlyToolNames: ReadonlyArray<string>;
}): ReadonlyArray<string> {
  if (input.requestedToolNames !== undefined) {
    return [...new Set(input.requestedToolNames.filter((name) => name.trim() !== ""))];
  }
  return input.hierarchyLevel >= 3 ? [...input.readonlyToolNames] : [];
}

/** 只保留白名单内的工具描述符；未列出的工具不会暴露给 Worker。 */
export function filterToolDescriptorsByAllowedNames<T extends { readonly name: string }>(
  descriptors: ReadonlyArray<T>,
  allowedToolNames: ReadonlyArray<string> | null,
): ReadonlyArray<T> {
  if (allowedToolNames === null) return descriptors;
  const allowed = new Set(allowedToolNames);
  return descriptors.filter((descriptor) => allowed.has(descriptor.name));
}
/** 解析 agent_manage 入参；只接受 action=cancel 与非空 mission 列表。 */
export function parseDelegationManageRequest(
  argumentsJson: string,
): { readonly missionIdentifiers: ReadonlyArray<string> } | null {
  try {
    const parsed = JSON.parse(argumentsJson) as {
      action?: unknown;
      missionIdentifiers?: unknown;
    };
    if (parsed.action !== "cancel" || !Array.isArray(parsed.missionIdentifiers)) return null;
    const missionIdentifiers = parsed.missionIdentifiers.filter(
      (identifier): identifier is string =>
        typeof identifier === "string" && identifier.trim() !== "",
    );
    return missionIdentifiers.length === 0 ? null : { missionIdentifiers };
  } catch {
    return null;
  }
}

/**
 * 2026-12-15（P4）：委派任务的**思考强度**（由上级模型按子任务难度自分配）。
 *
 * 与 GUI composer 的展示枚举（quick/standard/deep）对齐；缺省不指定 ⇒
 * standard（现状行为）。只接受枚举值，非法值按未指定处理（不静默发明档位）。
 */
export const DELEGATED_THINKING_INTENSITIES = ["quick", "standard", "deep"] as const;
export type DelegatedThinkingIntensity = (typeof DELEGATED_THINKING_INTENSITIES)[number];

export function parseDelegatedThinkingIntensity(
  value: unknown,
): DelegatedThinkingIntensity | undefined {
  return typeof value === "string" &&
    (DELEGATED_THINKING_INTENSITIES as ReadonlyArray<string>).includes(value)
    ? (value as DelegatedThinkingIntensity)
    : undefined;
}

/** 思考强度 → 循环迭代预算倍率（quick 减半省算力、deep 加倍攻坚、standard 不变）。 */
export function thinkingIntensityLoopMultiplier(
  intensity: DelegatedThinkingIntensity,
): number {
  switch (intensity) {
    case "quick":
      return 0.5;
    case "deep":
      return 2;
    default:
      return 1;
  }
}
/**
 * B3（2026-12-03）：执行/调试任务的显式工具组合。
 *
 * 仍然必须由上级在 allowedToolNames 中显式给出；这里只是给出
 * “可执行验收所需的最小集合”，不构成默认授权。
 */
export const EXECUTION_TASK_TOOL_NAMES = [
  "readFile",
  "listDirectory",
  "searchProjectText",
  "createProjectFile",
  "writeFileTemporary",
  "processExecution",
] as const;

export function resolveExecutionTaskToolNames(input: {
  readonly hierarchyLevel: number;
  readonly grantedToolNames: ReadonlyArray<string>;
}): ReadonlyArray<string> {
  if (input.hierarchyLevel < 3) return [];
  const granted = new Set(input.grantedToolNames);
  return EXECUTION_TASK_TOOL_NAMES.filter((toolName) => granted.has(toolName));
}