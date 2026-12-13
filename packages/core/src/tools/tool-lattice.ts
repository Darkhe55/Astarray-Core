/**
 * META-TOOL-01（2026-12-13）：元工具格——工具间的"特化/泛化"偏序结构。
 *
 * 依据 docs/RESEARCH_WORKFLOW_SOLIDIFICATION_LIMITS.md §1.3：
 * 工具在特化偏序下构成格，构造操作必须落在格内可定位的产物上。
 * 本模块只维护**声明式偏序边**（不做语义自动推导——推导错了会"错得很系统"），
 * 但每条边登记时做两条必要条件自动校验，把低级错误挡在格外：
 *
 * 1. 权限不放大：子（更特化）的能力集必须 ⊆ 父（更泛化）的能力集——
 *    特化只收窄适用域，不得新增能力；
 * 2. 参数兼容：子固定（fixed）的参数名必须存在于父的入参 schema 中——
 *    特化不能凭空捏造父不认识的参数。
 *
 * 持久化：边表落 `stateDirectory/tool-lattice/edges.json`。格是**派生状态**——
 * 事实来源是各工具登记行为；启动时重建内存格，落盘文件仅供审计与跨进程观察，
 * 损坏即抛（fail-closed），不回写修剪（避免静默改写证据）。
 */
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { readJsonWithBackupRecovery, writeAtomicJson } from "../infra/atomic-json.js";

/* ──────────────────────────────── 结构 ──────────────────────────────── */

/** 格节点形态：kernel = 原子核（内置工具/外部完全定义）；composite = 组合产物。 */
export type ToolLatticeNodeKind = "kernel" | "composite";

export interface ToolLatticeEdge {
  /** 更特化（specializes）/组合产物（composes）的一端。 */
  readonly childIdentifier: string;
  /** 更泛化（specializes）/被组合（composes）的一端。 */
  readonly parentIdentifier: string;
  /**
   * 边形态：
   * - specializes：child 是 parent 的特化（适用域收窄，参与 meet/join 抽象层级）；
   * - composes：child 的组合体引用了 parent（依赖关系，不参与 meet/join，
   *   权限校验按**整组**进行：child 能力 ⊆ 全部 parent 能力并集）。
   */
  readonly kind: "specializes" | "composes";
  /** 声明来源（skill 标识 / "runtime" / "builtin"），审计用。 */
  readonly declaredBy: string;
  /** 判定依据（为什么这个偏序成立），可反驳。 */
  readonly reason: string;
  readonly declaredAtIso: string;
}

export const TOOL_LATTICE_EDGES_SCHEMA_VERSION = 1;

interface ToolLatticeEdgesDocument {
  schemaVersion: number;
  edges: ToolLatticeEdge[];
}

/** 边登记时的事实查询端口（由装配层注入，格自身不拥有注册表）。 */
export interface ToolLatticeFactPort {
  /** 工具的能力集合（权限目录）；未知工具返回空数组。 */
  capabilityIdsOf(toolName: string): readonly string[];
  /** 工具入参 schema 的属性名集合；无 schema 返回空数组。 */
  inputParameterNamesOf(toolName: string): readonly string[];
  /** 组合子固定（fixed）的参数名；非组合产物返回空数组。 */
  fixedParameterNamesOf(toolName: string): readonly string[];
}

/* ──────────────────────────────── 格 ──────────────────────────────── */

export class ToolLattice {
  private readonly nodeKindsByIdentifier = new Map<string, ToolLatticeNodeKind>();
  /** specializes 邻接：child → parents（更泛化）。meet/join 只走这组边。 */
  private readonly parentsByChild = new Map<string, Set<string>>();
  /** specializes 邻接：parent → children（更特化）。 */
  private readonly childrenByParent = new Map<string, Set<string>>();
  /** composes 邻接：组合产物 → 被组合工具（依赖面，不参与抽象层级）。 */
  private readonly compositionByChild = new Map<string, Set<string>>();
  private readonly edges: ToolLatticeEdge[] = [];

  constructor(private readonly facts: ToolLatticeFactPort) {}

  /** 登记节点（幂等；同名不同形态 ⇒ 拒绝——格位置不可悄悄改写）。 */
  addNode(identifier: string, kind: ToolLatticeNodeKind): void {
    const existing = this.nodeKindsByIdentifier.get(identifier);
    if (existing !== undefined) {
      if (existing !== kind) {
        throw new DomainError(
          "temp-tool-invalid",
          `格节点 ${identifier} 已以 ${existing} 形态登记，拒绝改为 ${kind}`,
        );
      }
      return;
    }
    this.nodeKindsByIdentifier.set(identifier, kind);
  }

  hasNode(identifier: string): boolean {
    return this.nodeKindsByIdentifier.has(identifier);
  }

  listNodes(): Array<{ identifier: string; kind: ToolLatticeNodeKind }> {
    return [...this.nodeKindsByIdentifier.entries()].map(([identifier, kind]) => ({
      identifier,
      kind,
    }));
  }

  listEdges(): ToolLatticeEdge[] {
    return [...this.edges];
  }

  /**
   * 登记一条特化偏序边（child ≤ parent，kind=specializes）。
   *
   * 校验（全部 fail-closed）：
   * - 两端节点必须已登记；
   * - 不得成环（child 不得已是 parent 的祖先——特化关系不可逆置）；
   * - 权限不放大：child 能力集 ⊆ parent 能力集；
   * - 参数兼容：child 固定的参数名必须 ∈ parent 的入参属性。
   * 同一条边重复声明幂等（事实不变），依据不同时拒绝（防悄悄改写）。
   */
  addEdge(edge: ToolLatticeEdge): void {
    if (!this.nodeKindsByIdentifier.has(edge.childIdentifier)) {
      throw new DomainError("temp-tool-invalid", `格边子端未登记: ${edge.childIdentifier}`);
    }
    if (!this.nodeKindsByIdentifier.has(edge.parentIdentifier)) {
      throw new DomainError("temp-tool-invalid", `格边父端未登记: ${edge.parentIdentifier}`);
    }
    if (edge.childIdentifier === edge.parentIdentifier) {
      throw new DomainError("temp-tool-invalid", "格边不允许自指（节点 ≤ 自身无信息量）");
    }
    const duplicate = this.edges.find(
      (candidate) =>
        candidate.childIdentifier === edge.childIdentifier &&
        candidate.parentIdentifier === edge.parentIdentifier &&
        candidate.kind === edge.kind,
    );
    if (duplicate !== undefined) {
      if (duplicate.reason !== edge.reason || duplicate.declaredBy !== edge.declaredBy) {
        throw new DomainError(
          "temp-tool-invalid",
          `格边 ${edge.childIdentifier} ≤ ${edge.parentIdentifier} 已存在但依据不同，拒绝覆盖`,
        );
      }
      return;
    }
    if (edge.kind === "composes") {
      /**
       * composes 单边的权限校验在 addComposition 整组进行（child ⊆ 并集），
       * 这里只登记依赖邻接；直接加 composes 边请走 addComposition。
       */
      throw new DomainError(
        "temp-tool-invalid",
        "composes 边必须经 addComposition 整组登记（权限按并集校验）",
      );
    }
    if (this.ancestors(edge.parentIdentifier).has(edge.childIdentifier)) {
      throw new DomainError(
        "temp-tool-invalid",
        `格边 ${edge.childIdentifier} ≤ ${edge.parentIdentifier} 会成环（特化关系不可逆置）`,
      );
    }
    const childCapabilities = new Set(this.facts.capabilityIdsOf(edge.childIdentifier));
    const parentCapabilities = new Set(this.facts.capabilityIdsOf(edge.parentIdentifier));
    const extraCapabilities = [...childCapabilities].filter(
      (capabilityId) => !parentCapabilities.has(capabilityId),
    );
    if (extraCapabilities.length > 0) {
      throw new DomainError(
        "temp-tool-invalid",
        `格边 ${edge.childIdentifier} ≤ ${edge.parentIdentifier} 违反权限不放大：` +
          `子端多出能力 ${extraCapabilities.join(", ")}`,
      );
    }
    const parentParameters = new Set(this.facts.inputParameterNamesOf(edge.parentIdentifier));
    const orphanParameters = this.facts
      .fixedParameterNamesOf(edge.childIdentifier)
      .filter((parameter) => !parentParameters.has(parameter));
    if (orphanParameters.length > 0) {
      throw new DomainError(
        "temp-tool-invalid",
        `格边 ${edge.childIdentifier} ≤ ${edge.parentIdentifier} 参数不兼容：` +
          `子端固定的参数 ${orphanParameters.join(", ")} 不在父端入参 schema 中`,
      );
    }
    this.edges.push(edge);
    (this.parentsByChild.get(edge.childIdentifier) ??
      this.parentsByChild.set(edge.childIdentifier, new Set()).get(edge.childIdentifier)!)
      .add(edge.parentIdentifier);
    (this.childrenByParent.get(edge.parentIdentifier) ??
      this.childrenByParent.set(edge.parentIdentifier, new Set()).get(edge.parentIdentifier)!)
      .add(edge.childIdentifier);
  }

  /**
   * 登记一组 composes 依赖（组合产物 → 全部被组合工具）。
   * 权限校验按整组并集：child 能力集 ⊆ ⋃ parents 能力集（组合不放大）。
   * 部分成功不存在：任一校验失败整组不入格（fail-closed 原子性）。
   */
  addComposition(input: {
    childIdentifier: string;
    parentIdentifiers: readonly string[];
    declaredBy: string;
    reason: string;
    declaredAtIso: string;
  }): void {
    if (input.parentIdentifiers.length === 0) {
      throw new DomainError("temp-tool-invalid", "composes 组至少需要一个被组合工具");
    }
    if (!this.nodeKindsByIdentifier.has(input.childIdentifier)) {
      throw new DomainError("temp-tool-invalid", `组合产物未登记: ${input.childIdentifier}`);
    }
    for (const parent of input.parentIdentifiers) {
      if (!this.nodeKindsByIdentifier.has(parent)) {
        throw new DomainError("temp-tool-invalid", `被组合工具未登记: ${parent}`);
      }
    }
    const unionCapabilities = new Set<string>();
    for (const parent of input.parentIdentifiers) {
      for (const capabilityId of this.facts.capabilityIdsOf(parent)) {
        unionCapabilities.add(capabilityId);
      }
    }
    const extraCapabilities = this.facts
      .capabilityIdsOf(input.childIdentifier)
      .filter((capabilityId) => !unionCapabilities.has(capabilityId));
    if (extraCapabilities.length > 0) {
      throw new DomainError(
        "temp-tool-invalid",
        `组合产物 ${input.childIdentifier} 的能力超出被组合工具并集：` +
          `${extraCapabilities.join(", ")}（组合不放大）`,
      );
    }
    const compositionSet =
      this.compositionByChild.get(input.childIdentifier) ??
      this.compositionByChild.set(input.childIdentifier, new Set()).get(input.childIdentifier)!;
    for (const parent of input.parentIdentifiers) {
      if (compositionSet.has(parent)) continue;
      compositionSet.add(parent);
      this.edges.push({
        childIdentifier: input.childIdentifier,
        parentIdentifier: parent,
        kind: "composes",
        declaredBy: input.declaredBy,
        reason: input.reason,
        declaredAtIso: input.declaredAtIso,
      });
    }
  }

  /** 组合产物的直接依赖（composes 邻接；无组合关系返回空集）。 */
  compositionOf(identifier: string): Set<string> {
    return new Set(this.compositionByChild.get(identifier) ?? []);
  }

  /** 全部祖先（含自身之外的传递闭包；结果不含自身）。 */
  ancestors(identifier: string): Set<string> {
    return this.reach(identifier, this.parentsByChild);
  }

  /** 全部后代（传递闭包；结果不含自身）。 */
  descendants(identifier: string): Set<string> {
    return this.reach(identifier, this.childrenByParent);
  }

  private reach(
    identifier: string,
    adjacency: Map<string, Set<string>>,
  ): Set<string> {
    const visited = new Set<string>();
    const queue = [...(adjacency.get(identifier) ?? [])];
    while (queue.length > 0) {
      const current = queue.pop()!;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const next of adjacency.get(current) ?? []) {
        queue.push(next);
      }
    }
    return visited;
  }

  /**
   * meet：最大公共泛化（最近公共祖先集合）。
   * DAG 上可能不唯一（多父），返回全部极大元；无公共祖先返回空数组。
   */
  meet(first: string, second: string): string[] {
    const common = this.commonWithSelf(first, second, (identifier) =>
      this.ancestors(identifier),
    );
    return this.maximal(common, (identifier) => this.ancestors(identifier));
  }

  /**
   * join：最小公共特化（最近公共后代集合）。
   * 无公共后代返回空数组（两工具当前没有已登记的组合下界）。
   */
  join(first: string, second: string): string[] {
    const common = this.commonWithSelf(first, second, (identifier) =>
      this.descendants(identifier),
    );
    return this.minimal(common, (identifier) => this.ancestors(identifier));
  }

  private commonWithSelf(
    first: string,
    second: string,
    closure: (identifier: string) => Set<string>,
  ): Set<string> {
    const firstSet = closure(first);
    firstSet.add(first);
    const secondSet = closure(second);
    secondSet.add(second);
    const common = new Set<string>();
    for (const candidate of firstSet) {
      if (secondSet.has(candidate)) common.add(candidate);
    }
    return common;
  }

  /**
   * meet 用：保留公共集合中**最低**的元素（最近公共泛化）。
   * 排除条件：候选 c 是另一候选 o 的祖先（c 更高，不是"最近"）。
   */
  private maximal(candidates: Set<string>, ancestorsOf: (identifier: string) => Set<string>): string[] {
    return [...candidates].filter((candidate) => {
      for (const other of candidates) {
        if (other !== candidate && ancestorsOf(other).has(candidate)) return false;
      }
      return true;
    });
  }

  /**
   * join 用：保留公共集合中**最高**的元素（最近公共特化）。
   * 排除条件：候选 c 有另一候选 o 是其祖先（c 更低，不是"最近"）。
   */
  private minimal(candidates: Set<string>, ancestorsOf: (identifier: string) => Set<string>): string[] {
    return [...candidates].filter((candidate) => {
      for (const other of candidates) {
        if (other !== candidate && ancestorsOf(candidate).has(other)) return false;
      }
      return true;
    });
  }
}

/* ──────────────────────────────── 持久化 ──────────────────────────────── */

function edgesFilePathOf(stateDirectory: string): string {
  return path.join(stateDirectory, "tool-lattice", "edges.json");
}

/** 读取已声明边；文件不存在返回空表，损坏即抛（fail-closed）。 */
export async function loadToolLatticeEdges(stateDirectory: string): Promise<ToolLatticeEdge[]> {
  const filePath = edgesFilePathOf(stateDirectory);
  let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
  try {
    recovery = await readJsonWithBackupRecovery(filePath, filePath + ".bak");
  } catch (error) {
    throw new DomainError(
      "temp-tool-invalid",
      `工具格边表损坏（${(error as Error).message}）`,
    );
  }
  if (recovery === null) return [];
  const document = recovery.content as ToolLatticeEdgesDocument;
  if (document === null || typeof document !== "object" ||
      document.schemaVersion !== TOOL_LATTICE_EDGES_SCHEMA_VERSION ||
      !Array.isArray(document.edges)) {
    throw new DomainError("temp-tool-invalid", "工具格边表 schema 非法");
  }
  for (const [index, edge] of document.edges.entries()) {
    if (edge === null || typeof edge !== "object" ||
        typeof edge.childIdentifier !== "string" || edge.childIdentifier.length === 0 ||
        typeof edge.parentIdentifier !== "string" || edge.parentIdentifier.length === 0 ||
        (edge.kind !== "specializes" && edge.kind !== "composes") ||
        typeof edge.declaredBy !== "string" ||
        typeof edge.reason !== "string" ||
        typeof edge.declaredAtIso !== "string") {
      throw new DomainError("temp-tool-invalid", `工具格边表第 ${index} 条字段非法`);
    }
  }
  return document.edges;
}

/** 落盘当前边表（原子写；格是派生状态，本文件仅供审计与跨进程观察）。 */
export async function saveToolLatticeEdges(
  stateDirectory: string,
  edges: readonly ToolLatticeEdge[],
): Promise<void> {
  const document: ToolLatticeEdgesDocument = {
    schemaVersion: TOOL_LATTICE_EDGES_SCHEMA_VERSION,
    edges: [...edges],
  };
  await writeAtomicJson(edgesFilePathOf(stateDirectory), document);
}
