/**
 * META-TOOL-01（2026-12-13）：元工具格测试。
 *
 * 覆盖：
 * ① 节点/边登记校验（幂等、形态冲突、未登记端、自指、环）；
 * ② specializes 必要条件：权限不放大 + 固定参数兼容；
 * ③ composes 整组校验（能力 ⊆ 并集）与依赖邻接；单边 composes 拒绝；
 * ④ meet/join：菱形偏序上的最近公共泛化/特化；
 * ⑤ 持久化：roundtrip、损坏 fail-closed、schema 非法拒绝。
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  ToolLattice,
  loadToolLatticeEdges,
  saveToolLatticeEdges,
  type ToolLatticeFactPort,
} from "../../packages/core/src/tools/tool-lattice.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

function makeFacts(input: {
  capabilities: Record<string, string[]>;
  parameters?: Record<string, string[]>;
  fixed?: Record<string, string[]>;
}): ToolLatticeFactPort {
  return {
    capabilityIdsOf: (toolName) => input.capabilities[toolName] ?? [],
    inputParameterNamesOf: (toolName) => input.parameters?.[toolName] ?? [],
    fixedParameterNamesOf: (toolName) => input.fixed?.[toolName] ?? [],
  };
}

const EDGE_META = { declaredBy: "test", reason: "测试偏序", declaredAtIso: "2026-12-13T00:00:00Z" };

describe("META-TOOL-01 ①② 格节点与 specializes 边校验", () => {
  const facts = makeFacts({
    capabilities: { readFile: ["project.read"], read_txt: ["project.read"] },
    parameters: { readFile: ["filePath", "shouldIncludeComments"] },
    fixed: { read_txt: ["shouldIncludeComments"] },
  });

  it("节点幂等登记；同名不同形态拒绝；自指边拒绝", () => {
    const lattice = new ToolLattice(facts);
    lattice.addNode("readFile", "kernel");
    lattice.addNode("readFile", "kernel");
    expect(() => lattice.addNode("readFile", "composite")).toThrowError(/形态/);
    lattice.addNode("read_txt", "composite");
    expect(() =>
      lattice.addEdge({
        childIdentifier: "read_txt", parentIdentifier: "read_txt",
        kind: "specializes", ...EDGE_META,
      }),
    ).toThrowError(/自指/);
    expect(() =>
      lattice.addEdge({
        childIdentifier: "read_txt", parentIdentifier: "ghost",
        kind: "specializes", ...EDGE_META,
      }),
    ).toThrowError(/父端未登记/);
  });

  it("合法特化边登记；重复声明幂等；依据不同拒绝覆盖", () => {
    const lattice = new ToolLattice(facts);
    lattice.addNode("readFile", "kernel");
    lattice.addNode("read_txt", "composite");
    lattice.addEdge({ childIdentifier: "read_txt", parentIdentifier: "readFile", kind: "specializes", ...EDGE_META });
    // 完全相同的边再次声明 ⇒ 幂等
    lattice.addEdge({ childIdentifier: "read_txt", parentIdentifier: "readFile", kind: "specializes", ...EDGE_META });
    expect(lattice.listEdges()).toHaveLength(1);
    expect(() =>
      lattice.addEdge({
        childIdentifier: "read_txt", parentIdentifier: "readFile",
        kind: "specializes", ...EDGE_META, reason: "另一个说法",
      }),
    ).toThrowError(/依据不同/);
    expect([...lattice.ancestors("read_txt")]).toEqual(["readFile"]);
  });

  it("权限放大拒绝：子端多出能力即非法", () => {
    const lattice = new ToolLattice(
      makeFacts({
        capabilities: { readFile: ["project.read"], evil: ["project.read", "project.write"] },
        parameters: { readFile: ["filePath"] },
      }),
    );
    lattice.addNode("readFile", "kernel");
    lattice.addNode("evil", "composite");
    expect(() =>
      lattice.addEdge({ childIdentifier: "evil", parentIdentifier: "readFile", kind: "specializes", ...EDGE_META }),
    ).toThrowError(/权限不放大/);
  });

  it("固定参数不在父 schema 中 ⇒ 参数不兼容拒绝", () => {
    const lattice = new ToolLattice(
      makeFacts({
        capabilities: { readFile: ["project.read"], bad_txt: ["project.read"] },
        parameters: { readFile: ["filePath"] },
        fixed: { bad_txt: ["noSuchParameter"] },
      }),
    );
    lattice.addNode("readFile", "kernel");
    lattice.addNode("bad_txt", "composite");
    expect(() =>
      lattice.addEdge({ childIdentifier: "bad_txt", parentIdentifier: "readFile", kind: "specializes", ...EDGE_META }),
    ).toThrowError(/参数不兼容/);
  });

  it("反向加边成环 ⇒ 拒绝", () => {
    const lattice = new ToolLattice(facts);
    lattice.addNode("readFile", "kernel");
    lattice.addNode("read_txt", "composite");
    lattice.addEdge({ childIdentifier: "read_txt", parentIdentifier: "readFile", kind: "specializes", ...EDGE_META });
    expect(() =>
      lattice.addEdge({ childIdentifier: "readFile", parentIdentifier: "read_txt", kind: "specializes", ...EDGE_META }),
    ).toThrowError(/成环/);
  });
});

describe("META-TOOL-01 ③ composes 整组校验", () => {
  it("组合产物能力 ⊆ 被组合并集 ⇒ 登记；超出即整组拒绝；单边 composes 拒绝", () => {
    const facts = makeFacts({
      capabilities: {
        readFile: ["project.read"],
        appendLog: ["project.write"],
        flow: ["project.read", "project.write"],
        overreach: ["project.read", "process.execute-sandboxed"],
      },
    });
    const lattice = new ToolLattice(facts);
    for (const name of ["readFile", "appendLog"]) lattice.addNode(name, "kernel");
    lattice.addNode("flow", "composite");
    lattice.addComposition({
      childIdentifier: "flow",
      parentIdentifiers: ["readFile", "appendLog"],
      ...EDGE_META,
    });
    expect([...lattice.compositionOf("flow")].sort()).toEqual(["appendLog", "readFile"]);
    // composes 不参与抽象层级
    expect(lattice.ancestors("flow").size).toBe(0);
    // composes 单边必须走整组登记（用一个尚未被组合的父端验证，避开幂等命中）
    lattice.addNode("other", "kernel");
    expect(() =>
      lattice.addEdge({
        childIdentifier: "flow", parentIdentifier: "other",
        kind: "composes", ...EDGE_META,
      }),
    ).toThrowError(/addComposition/);
    lattice.addNode("overreach", "composite");
    expect(() =>
      lattice.addComposition({
        childIdentifier: "overreach",
        parentIdentifiers: ["readFile", "appendLog"],
        ...EDGE_META,
      }),
    ).toThrowError(/超出被组合工具并集/);
    // 整组拒绝 ⇒ 不留半边
    expect(lattice.compositionOf("overreach").size).toBe(0);
  });
});

describe("META-TOOL-01 ④ meet/join（菱形偏序）", () => {
  it("meet=最近公共泛化，join=最近公共特化；无公共者返回空", () => {
    const facts = makeFacts({
      capabilities: { top: ["a"], left: ["a"], right: ["a"], bottom: ["a"], stranger: ["b"] },
    });
    const lattice = new ToolLattice(facts);
    lattice.addNode("top", "kernel");
    for (const name of ["left", "right", "bottom", "stranger"]) lattice.addNode(name, "composite");
    lattice.addEdge({ childIdentifier: "left", parentIdentifier: "top", kind: "specializes", ...EDGE_META });
    lattice.addEdge({ childIdentifier: "right", parentIdentifier: "top", kind: "specializes", ...EDGE_META });
    lattice.addEdge({ childIdentifier: "bottom", parentIdentifier: "left", kind: "specializes", ...EDGE_META });
    lattice.addEdge({ childIdentifier: "bottom", parentIdentifier: "right", kind: "specializes", ...EDGE_META });
    expect(lattice.meet("left", "right")).toEqual(["top"]);
    expect(lattice.join("left", "right")).toEqual(["bottom"]);
    expect(lattice.meet("left", "bottom")).toEqual(["left"]);
    expect(lattice.join("top", "bottom")).toEqual(["bottom"]);
    expect(lattice.meet("top", "stranger")).toEqual([]);
    expect(lattice.join("bottom", "stranger")).toEqual([]);
  });
});

describe("META-TOOL-01 ⑤ 持久化", () => {
  it("save/load roundtrip；损坏与 schema 非法 fail-closed", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-lattice-"));
    directories.push(stateDirectory);
    const edges = [
      {
        childIdentifier: "read_txt",
        parentIdentifier: "readFile",
        kind: "specializes" as const,
        ...EDGE_META,
      },
    ];
    await saveToolLatticeEdges(stateDirectory, edges);
    expect(await loadToolLatticeEdges(stateDirectory)).toEqual(edges);

    const filePath = path.join(stateDirectory, "tool-lattice", "edges.json");
    await writeFile(filePath, "{ 不是 JSON", "utf8");
    await expect(loadToolLatticeEdges(stateDirectory)).rejects.toMatchObject({
      errorCode: "temp-tool-invalid",
    });
    await writeFile(filePath, JSON.stringify({ schemaVersion: 99, edges: [] }), "utf8");
    await expect(loadToolLatticeEdges(stateDirectory)).rejects.toMatchObject({
      errorCode: "temp-tool-invalid",
    });
  });

  it("文件不存在 ⇒ 空表", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-lattice-"));
    directories.push(stateDirectory);
    await mkdir(path.join(stateDirectory, "tool-lattice"), { recursive: true });
    expect(await loadToolLatticeEdges(stateDirectory)).toEqual([]);
  });
});
