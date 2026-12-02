import { describe, expect, it } from "vitest";

import { resolveDelegatedToolScope } from "../../../packages/core/src/orchestration/delegated-tool-scope.js";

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
});
