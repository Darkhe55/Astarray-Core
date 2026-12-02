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
