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