/**
 * TOOL-INDEX-01 / META-TOOL-01（分期六期）：检索式工具索引测试。
 *
 * 覆盖：
 * ① 索引构建：注册工具 + 别名条目 + 格坐标；降级隐藏工具不进索引；
 * ② 检索评分：名称精确/包含 > 摘要 > 类别，确定性排序与 limit 夹取；
 * ③ describe 按需加载：别名解析回代表元、未知名称显式列出、去重；
 * ④ 查询工具处理器：参数校验 fail-closed（空 query/坏 limit/超载 names）。
 */
import { describe, expect, it } from "vitest";

import { BUILTIN_TOOL_DESCRIPTORS } from "../../packages/core/src/tools/builtins.js";
import { ToolRegistry } from "../../packages/core/src/tools/registry.js";
import {
  DESCRIBE_TOOLS_TOOL_DESCRIPTOR,
  DESCRIBE_TOOLS_TOOL_NAME,
  SEARCH_TOOLS_TOOL_DESCRIPTOR,
  SEARCH_TOOLS_TOOL_NAME,
  ToolIndex,
  createToolIndexHandlers,
} from "../../packages/core/src/tools/tool-index.js";
import { ToolLattice } from "../../packages/core/src/tools/tool-lattice.js";

function buildRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
  registry.register(SEARCH_TOOLS_TOOL_DESCRIPTOR);
  registry.register(DESCRIBE_TOOLS_TOOL_DESCRIPTOR);
  return registry;
}

function buildLattice(registry: ToolRegistry): ToolLattice {
  const lattice = new ToolLattice({
    capabilityIdsOf: () => [],
    inputParameterNamesOf: () => [],
    fixedParameterNamesOf: () => [],
  });
  for (const name of registry.listRegisteredNames()) {
    lattice.addNode(name, "kernel");
  }
  return lattice;
}

describe("TOOL-INDEX-01 ① 索引构建", () => {
  it("注册工具与别名都进索引，别名标注代表元与格坐标", () => {
    const registry = buildRegistry();
    registry.registerAlias("rf", "readFile");
    const index = new ToolIndex({ registry, lattice: buildLattice(registry) });
    const entries = index.listEntries();
    const readFileEntry = entries.find((entry) => entry.name === "readFile");
    expect(readFileEntry).toMatchObject({
      canonicalName: "readFile",
      isAlias: false,
      latticeKind: "kernel",
    });
    const aliasEntry = entries.find((entry) => entry.name === "rf");
    expect(aliasEntry).toMatchObject({
      canonicalName: "readFile",
      isAlias: true,
      latticeKind: "kernel",
    });
    // 索引工具自身也可查（自引用）
    expect(entries.some((entry) => entry.name === SEARCH_TOOLS_TOOL_NAME)).toBe(true);
  });

  it("降级隐藏（isHiddenFromFull）工具不进索引", () => {
    const registry = new ToolRegistry();
    registry.register(BUILTIN_TOOL_DESCRIPTORS[0]!, {
      isHiddenFromPreview: true,
      isHiddenFromFull: true,
    });
    const index = new ToolIndex({ registry });
    expect(index.listEntries()).toHaveLength(0);
    expect(index.search("readFile")).toHaveLength(0);
  });
});

describe("TOOL-INDEX-01 ② 检索评分", () => {
  it("名称精确命中排最前；中文摘要命中；确定性排序", () => {
    const registry = buildRegistry();
    const index = new ToolIndex({ registry, lattice: buildLattice(registry) });
    const exact = index.search("readFile");
    expect(exact[0]?.name).toBe("readFile");
    expect(exact[0]?.score).toBeGreaterThanOrEqual(20);
    const chinese = index.search("读取工作区");
    expect(chinese.length).toBeGreaterThan(0);
    expect(chinese.some((hit) => hit.name === "readFile")).toBe(true);
    // 同查询两次结果一致（确定性，无模型无随机）
    expect(index.search("读取工作区")).toEqual(chinese);
    // 无命中返回空
    expect(index.search("zzz_no_such_keyword")).toHaveLength(0);
    // 空查询返回空
    expect(index.search("   ")).toHaveLength(0);
  });

  it("limit 夹取 [1,20]，别名条目可被检索并标注代表元", () => {
    const registry = buildRegistry();
    registry.registerAlias("rf", "readFile");
    const index = new ToolIndex({ registry, lattice: buildLattice(registry) });
    const limited = index.search("e", 1);
    expect(limited).toHaveLength(1);
    const capped = index.search("e", 999);
    expect(capped.length).toBeLessThanOrEqual(20);
    const aliasHits = index.search("rf");
    expect(aliasHits[0]?.name).toBe("rf");
    expect(aliasHits[0]?.canonicalName).toBe("readFile");
    expect(aliasHits[0]?.isAlias).toBe(true);
  });
});

describe("TOOL-INDEX-01 ③ describe 按需加载", () => {
  it("别名解析回代表元并去重；未知名称显式列出", () => {
    const registry = buildRegistry();
    registry.registerAlias("rf", "readFile");
    const index = new ToolIndex({ registry, lattice: buildLattice(registry) });
    const result = index.describe(["rf", "readFile", "no_such_tool"]);
    expect(result.descriptors).toHaveLength(1);
    expect(result.descriptors[0]?.name).toBe("readFile");
    expect(result.descriptors[0]?.inputSchema).toHaveProperty("properties");
    expect(result.unknownNames).toEqual(["no_such_tool"]);
  });
});

describe("TOOL-INDEX-01 ④ 查询工具处理器", () => {
  it("searchTools 正常返回轻量条目；参数非法 fail-closed", async () => {
    const registry = buildRegistry();
    const handlers = createToolIndexHandlers(
      new ToolIndex({ registry, lattice: buildLattice(registry) }),
    );
    const searchHandler = handlers.get(SEARCH_TOOLS_TOOL_NAME)!;
    const success = await searchHandler(JSON.stringify({ query: "readFile" }), "c1");
    expect(success.kind).toBe("success");
    if (success.kind === "success") {
      const hits = JSON.parse(success.outputText) as Array<{ name: string; score: number }>;
      expect(hits[0]?.name).toBe("readFile");
      expect(success.isSideEffectFree).toBe(true);
    }
    for (const badArguments of [
      JSON.stringify({}),
      JSON.stringify({ query: "  " }),
      JSON.stringify({ query: "x", limit: "many" }),
    ]) {
      const rejected = await searchHandler(badArguments, "c2");
      expect(rejected.kind).toBe("error");
      if (rejected.kind === "error") {
        expect(rejected.sideEffectStatus).toBe("none");
      }
    }
  });

  it("describeTools 返回完整描述；超载与非法 names 拒绝", async () => {
    const registry = buildRegistry();
    const handlers = createToolIndexHandlers(
      new ToolIndex({ registry, lattice: buildLattice(registry) }),
    );
    const describeHandler = handlers.get(DESCRIBE_TOOLS_TOOL_NAME)!;
    const success = await describeHandler(
      JSON.stringify({ names: ["readFile", "ghost_tool"] }),
      "c3",
    );
    expect(success.kind).toBe("success");
    if (success.kind === "success") {
      const payload = JSON.parse(success.outputText) as {
        tools: Array<{ name: string }>;
        unknownNames: string[];
      };
      expect(payload.tools.map((tool) => tool.name)).toEqual(["readFile"]);
      expect(payload.unknownNames).toEqual(["ghost_tool"]);
    }
    const overloaded = await describeHandler(
      JSON.stringify({ names: Array.from({ length: 11 }, (_, index) => `tool_${index}`) }),
      "c4",
    );
    expect(overloaded.kind).toBe("error");
    const invalid = await describeHandler(JSON.stringify({ names: [] }), "c5");
    expect(invalid.kind).toBe("error");
  });
});
