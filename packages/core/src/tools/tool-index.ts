/**
 * TOOL-INDEX-01 / META-TOOL-01（分期六期，2026-12-13）：检索式工具索引。
 *
 * 目标四（§2.4.3）：为模型查找工具提供高效轻量的索引，降低上下文损耗。
 * 索引条目是最小描述（名称 + 摘要 + 类别 + 格坐标），命中后才用
 * describeTools 加载完整入参 schema —— 工具描述从"必须常驻"变为"按需取回"
 * （与 ADR-0212 存根制同构：内容一次驻留，处处引用，无关描述不占工作记忆）。
 *
 * 设计约束：
 * - 别名条目原样出现在索引中（模型用哪个名字都能查到），但标注代表元，
 *   调用时由 PolicyWrapper 解析回代表元（分期二期）；
 * - 已降级工具（isHiddenFromFull）不进索引 —— 找不到即不会误调，
 *   与"描述面隐藏 + 执行拒绝"的降级语义一致（分期四期）；
 * - 检索是纯本地字符串评分（无模型、无网络），确定性、可复现；
 * - 两个查询工具本身注册进同一注册表与索引（自引用可查），权限走专用
 *   低险能力 tool.index.read（只读元数据，不冒充项目读取）。
 */
import type { ToolCallResult, ToolDescriptor } from "../core/types.js";
import type { ToolRegistry } from "./registry.js";
import type { ToolLattice, ToolLatticeNodeKind } from "./tool-lattice.js";

/** 索引条目：最小描述 + 格坐标。 */
export interface ToolIndexEntry {
  /** 调用名（别名条目保留别名本身）。 */
  readonly name: string;
  /** 代表元名（非别名条目等于 name）。 */
  readonly canonicalName: string;
  readonly isAlias: boolean;
  readonly summary: string;
  readonly category: string;
  /** 工具组分类（TOOL-GROUP-01；未分组为 null）。 */
  readonly toolGroup: string | null;
  /** 格节点类型；未入格（如降级隐藏工具）为 null。 */
  readonly latticeKind: ToolLatticeNodeKind | null;
}

export interface ToolIndexSearchHit extends ToolIndexEntry {
  readonly score: number;
}

export class ToolIndex {
  private readonly registry: ToolRegistry;
  private readonly entries: ToolIndexEntry[];

  constructor(input: { registry: ToolRegistry; lattice?: ToolLattice | null }) {
    this.registry = input.registry;
    const kindByIdentifier = new Map(
      (input.lattice?.listNodes() ?? []).map((node) => [node.identifier, node.kind]),
    );
    const entries: ToolIndexEntry[] = [];
    // getFullDescriptors 已排除降级隐藏工具 —— 索引与描述面保持一致
    for (const descriptor of input.registry.getFullDescriptors()) {
      entries.push({
        name: descriptor.name,
        canonicalName: descriptor.name,
        isAlias: false,
        summary: descriptor.summary,
        category: descriptor.category,
        toolGroup: descriptor.toolGroup ?? null,
        latticeKind: kindByIdentifier.get(descriptor.name) ?? null,
      });
    }
    // 别名作为独立条目可查，标注代表元（调用时解析回代表元）
    for (const alias of input.registry.listAliases()) {
      const descriptor = input.registry.getDescriptor(alias.canonicalName);
      if (descriptor === undefined) continue;
      entries.push({
        name: alias.aliasName,
        canonicalName: alias.canonicalName,
        isAlias: true,
        summary: descriptor.summary,
        category: descriptor.category,
        toolGroup: descriptor.toolGroup ?? null,
        latticeKind: kindByIdentifier.get(alias.canonicalName) ?? null,
      });
    }
    this.entries = entries;
  }

  /** 全部索引条目（只读诊断用）。 */
  listEntries(): readonly ToolIndexEntry[] {
    return this.entries;
  }

  /**
   * 关键词检索：查询按空白/中英文逗号/顿号/斜杠切词，整句也作为一个词；
   * 名称精确命中 > 名称包含 > 摘要包含 > 类别命中，代表元名匹配给小权重。
   * 确定性评分（无模型无随机），同分按名称字典序。limit 夹在 [1, 20]。
   */
  search(query: string, limit = 5): ToolIndexSearchHit[] {
    const normalizedLimit = Math.max(1, Math.min(20, Math.floor(limit)));
    const terms = [
      ...new Set(
        query
          .toLowerCase()
          .split(/[\s,，、/]+/)
          .filter((term) => term.length > 0),
      ),
    ];
    if (terms.length === 0) return [];
    const scored: ToolIndexSearchHit[] = [];
    for (const entry of this.entries) {
      const name = entry.name.toLowerCase();
      const canonical = entry.canonicalName.toLowerCase();
      const summary = entry.summary.toLowerCase();
      const category = entry.category.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (name === term) score += 20;
        else if (name.includes(term)) score += 10;
        if (entry.isAlias && canonical.includes(term)) score += 4;
        if (summary.includes(term)) score += 3;
        if (category === term) score += 2;
      }
      if (score > 0) {
        scored.push({ ...entry, score });
      }
    }
    scored.sort(
      (hitA, hitB) => hitB.score - hitA.score || (hitA.name < hitB.name ? -1 : 1),
    );
    return scored.slice(0, normalizedLimit);
  }

  /**
   * 按需加载完整描述（别名先解析回代表元）。
   * 未知名称不静默吞掉，显式列入 unknownNames 交调用方处理。
   */
  describe(toolNames: readonly string[]): {
    descriptors: ToolDescriptor[];
    unknownNames: string[];
  } {
    const descriptors: ToolDescriptor[] = [];
    const unknownNames: string[] = [];
    const seen = new Set<string>();
    for (const toolName of toolNames) {
      const canonical = this.registry.resolveAlias(toolName) ?? toolName;
      const descriptor = this.registry.getDescriptor(canonical);
      if (descriptor === undefined) {
        unknownNames.push(toolName);
        continue;
      }
      if (seen.has(descriptor.name)) continue;
      seen.add(descriptor.name);
      descriptors.push(descriptor);
    }
    return { descriptors, unknownNames };
  }
}

/* ──────────────────────────────── 查询工具（注册面 + 处理器） ──────────────────────────────── */

export const SEARCH_TOOLS_TOOL_NAME = "searchTools";
export const DESCRIBE_TOOLS_TOOL_NAME = "describeTools";

export const SEARCH_TOOLS_TOOL_DESCRIPTOR: ToolDescriptor = {
  name: SEARCH_TOOLS_TOOL_NAME,
  summary:
    "工具索引检索：按关键词查找工具，返回轻量条目（名称+摘要+格坐标）；命中后用 describeTools 按需加载完整入参 schema，避免全量工具描述占用上下文",
  category: "readonly",
  toolGroup: "index",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code", "design"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "关键词（可多个，空白分隔；中英文均可）" },
      limit: { type: "number", description: "返回条数上限（默认 5，最大 20）" },
    },
    required: ["query"],
  },
};

export const DESCRIBE_TOOLS_TOOL_DESCRIPTOR: ToolDescriptor = {
  name: DESCRIBE_TOOLS_TOOL_NAME,
  summary:
    "按需加载工具的完整描述（入参 schema 等）；接受 searchTools 返回的名称（含别名），未知名称显式列出",
  category: "readonly",
  toolGroup: "index",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code", "design"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {
      names: {
        type: "array",
        items: { type: "string" },
        description: "工具名列表（一次至多 10 个，控制上下文开销）",
      },
    },
    required: ["names"],
  },
};

/** 创建两个查询工具的自定义处理器（闭包持有索引；纯只读，无副作用）。 */
export function createToolIndexHandlers(
  toolIndex: ToolIndex,
): ReadonlyMap<string, (argumentsJson: string, callId: string) => Promise<ToolCallResult>> {
  const handlers = new Map<
    string,
    (argumentsJson: string, callId: string) => Promise<ToolCallResult>
  >();
  handlers.set(SEARCH_TOOLS_TOOL_NAME, async (argumentsJson, callId) => {
    const parsed = JSON.parse(argumentsJson) as { query?: unknown; limit?: unknown };
    if (typeof parsed.query !== "string" || parsed.query.trim() === "") {
      return {
        kind: "error",
        callId,
        errorCode: "tool-execution-failed",
        errorMessage: "searchTools: query 必须是非空字符串",
        isIdempotencyConfirmed: true,
        sideEffectStatus: "none",
      };
    }
    if (parsed.limit !== undefined &&
        (typeof parsed.limit !== "number" || !Number.isFinite(parsed.limit))) {
      return {
        kind: "error",
        callId,
        errorCode: "tool-execution-failed",
        errorMessage: "searchTools: limit 必须是有限数字",
        isIdempotencyConfirmed: true,
        sideEffectStatus: "none",
      };
    }
    const hits = toolIndex.search(
      parsed.query,
      typeof parsed.limit === "number" ? parsed.limit : 5,
    );
    return {
      kind: "success",
      callId,
      outputText: JSON.stringify(hits),
      isSideEffectFree: true,
    };
  });
  handlers.set(DESCRIBE_TOOLS_TOOL_NAME, async (argumentsJson, callId) => {
    const parsed = JSON.parse(argumentsJson) as { names?: unknown };
    if (!Array.isArray(parsed.names) || parsed.names.length === 0 ||
        !parsed.names.every((name) => typeof name === "string" && name.length > 0)) {
      return {
        kind: "error",
        callId,
        errorCode: "tool-execution-failed",
        errorMessage: "describeTools: names 必须是非空字符串数组",
        isIdempotencyConfirmed: true,
        sideEffectStatus: "none",
      };
    }
    if (parsed.names.length > 10) {
      return {
        kind: "error",
        callId,
        errorCode: "tool-execution-failed",
        errorMessage: "describeTools: 一次至多加载 10 个工具描述（控制上下文开销）",
        isIdempotencyConfirmed: true,
        sideEffectStatus: "none",
      };
    }
    const { descriptors, unknownNames } = toolIndex.describe(parsed.names as string[]);
    return {
      kind: "success",
      callId,
      outputText: JSON.stringify({ tools: descriptors, unknownNames }),
      isSideEffectFree: true,
    };
  });
  return handlers;
}
