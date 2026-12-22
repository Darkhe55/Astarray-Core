import { describe, expect, it } from "vitest";

import {
  EXECUTION_TASK_TOOL_NAMES,
  filterToolDescriptorsByAllowedNames,
  parseDelegatedThinkingIntensity,
  parseDelegationManageRequest,
  resolveDelegatedToolScope,
  resolveExecutionTaskToolNames,
  thinkingIntensityLoopMultiplier,
} from "../../../packages/core/src/orchestration/delegated-tool-scope.js";

describe("委托工具范围", () => {
  it("① 显式授权原样去重返回", () => {
    expect(
      resolveDelegatedToolScope({
        hierarchyLevel: 3,
        requestedToolNames: ["write_file", "write_file", "read_file"],
        readonlyToolNames: ["read_file"],
      }),
    ).toEqual(["write_file", "read_file"]);
  });

  it("② 未授权时三级默认只读，主/次级默认空", () => {
    expect(
      resolveDelegatedToolScope({
        hierarchyLevel: 3,
        readonlyToolNames: ["read_file", "list_directory"],
      }),
    ).toEqual(["read_file", "list_directory"]);
    expect(
      resolveDelegatedToolScope({
        hierarchyLevel: 2,
        readonlyToolNames: ["read_file"],
      }),
    ).toEqual([]);
  });

  it("③ 未授予的工具不会暴露给 Worker", () => {
    const descriptors = [{ name: "read_file" }, { name: "write_file" }, { name: "git_push" }];
    expect(filterToolDescriptorsByAllowedNames(descriptors, ["read_file"])).toEqual([
      { name: "read_file" },
    ]);
    expect(filterToolDescriptorsByAllowedNames(descriptors, [])).toEqual([]);
    expect(filterToolDescriptorsByAllowedNames(descriptors, null)).toHaveLength(3);
  });

  it("④ agent_manage 只接受 cancel 与非空 mission 列表", () => {
    expect(
      parseDelegationManageRequest(
        JSON.stringify({ action: "cancel", missionIdentifiers: ["m-1", "m-2"] }),
      ),
    ).toEqual({ missionIdentifiers: ["m-1", "m-2"] });
    expect(parseDelegationManageRequest(JSON.stringify({ action: "pause", missionIdentifiers: ["m-1"] }))).toBeNull();
    expect(parseDelegationManageRequest(JSON.stringify({ action: "cancel", missionIdentifiers: [] }))).toBeNull();
    expect(parseDelegationManageRequest("not-json")).toBeNull();
  });

  it("⑤ 执行任务预设只保留显式授予的执行工具", () => {
    const granted = ["readFile", "processExecution", "writeFileTemporary", "gitReadonlyView"];
    expect(resolveExecutionTaskToolNames({ hierarchyLevel: 3, grantedToolNames: granted })).toEqual([
      "readFile",
      "writeFileTemporary",
      "processExecution",
    ]);
    expect(resolveExecutionTaskToolNames({ hierarchyLevel: 2, grantedToolNames: granted })).toEqual([]);
    expect(EXECUTION_TASK_TOOL_NAMES).toContain("processExecution");
  });

  it("⑥ 思考强度只接受枚举值，倍率 quick 减半 / deep 加倍", () => {
    expect(parseDelegatedThinkingIntensity("quick")).toBe("quick");
    expect(parseDelegatedThinkingIntensity("standard")).toBe("standard");
    expect(parseDelegatedThinkingIntensity("deep")).toBe("deep");
    expect(parseDelegatedThinkingIntensity("extreme")).toBeUndefined();
    expect(parseDelegatedThinkingIntensity(42)).toBeUndefined();
    expect(parseDelegatedThinkingIntensity(undefined)).toBeUndefined();
    expect(thinkingIntensityLoopMultiplier("quick")).toBe(0.5);
    expect(thinkingIntensityLoopMultiplier("standard")).toBe(1);
    expect(thinkingIntensityLoopMultiplier("deep")).toBe(2);
  });
});