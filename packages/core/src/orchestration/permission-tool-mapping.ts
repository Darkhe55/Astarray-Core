/**
 * 2026-12-02（S5）：权限能力 → 工具名映射。
 *
 * 只做本地确定性映射；能力目录未映射的工具不会被返回。
 */
import type { PermissionCapabilityCatalog } from "../tools/permission-capability-catalog.js";

export function toolNamesForCapabilities(
  catalog: PermissionCapabilityCatalog,
  capabilityIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const toolNames = new Set<string>();
  for (const capabilityId of capabilityIds) {
    const capability = catalog.getCapability(capabilityId);
    if (capability === undefined) continue;
    for (const toolName of capability.toolMappings) toolNames.add(toolName);
  }
  return [...toolNames];
}

/**
 * 按目录默认裁决收集工具：只收集 `assistDefault`（或指定模式）为 allow 的能力。
 * 这是“未显式授权时的安全默认”，不会把 ask/deny 能力静默放行。
 */
export function toolNamesAllowedByDefault(
  catalog: PermissionCapabilityCatalog,
  mode: "assist" | "devolve" = "assist",
): ReadonlyArray<string> {
  const capabilityIds = catalog
    .listCapabilities()
    .filter((capability) =>
      mode === "assist" ? capability.assistDefault === "allow" : capability.devolveDefault === "allow",
    )
    .map((capability) => capability.capabilityId);
  return toolNamesForCapabilities(catalog, capabilityIds);
}