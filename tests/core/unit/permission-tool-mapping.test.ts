import { describe, expect, it } from "vitest";

import { PermissionCapabilityCatalog } from "../../../packages/core/src/tools/permission-capability-catalog.js";
import {
  toolNamesAllowedByDefault,
  toolNamesForCapabilities,
} from "../../../packages/core/src/orchestration/permission-tool-mapping.js";

describe("权限能力到工具映射", () => {
  it("① 只返回已映射能力的工具并去重", () => {
    const catalog = new PermissionCapabilityCatalog();
    const expected = catalog.getCapability("project.read")?.toolMappings ?? [];
    const tools = toolNamesForCapabilities(catalog, [
      "project.read",
      "project.read",
      "unknown.capability",
    ]);
    expect(tools).toEqual(expected);
    expect(new Set(tools).size).toBe(tools.length);
  });

  it("② 未映射能力不产生工具", () => {
    const catalog = new PermissionCapabilityCatalog();
    expect(toolNamesForCapabilities(catalog, ["unknown.capability"])).toEqual([]);
  });

  it("③ 默认只收集 assistDefault=allow 的能力", () => {
    const catalog = new PermissionCapabilityCatalog();
    const tools = toolNamesAllowedByDefault(catalog, "assist");
    expect(tools.length).toBeGreaterThan(0);
    expect(tools).not.toContain("write_file");
  });
});