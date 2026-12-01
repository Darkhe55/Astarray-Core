/**
 * W3 / 用户决策（2026-12-01）：**运行历史段落的标签化**。
 *
 * 规则来自用户：
 * 1. 只召回**带相同标签**的上下文；
 * 2. 单次会话暂作**一个完整段落**（切割方案见 `USER_DECISIONS_2026-12-01` §四待办）；
 * 3. 标签算法**先用确定性算法**，并**预留决策模型接口**（换模型不改调用方）；
 * 4. 需要识别"**决定总方向**"的段落（召回优先级更高）。
 *
 * 本模块只做标签判定，不读盘、不召回、不调模型。
 */

/** 标签词表（稳定 id；新增需同步测试）。 */
export const HISTORY_SEGMENT_LABELS = [
  "direction-decision",
  "bugfix",
  "feature",
  "refactor",
  "docs",
  "test",
  "build-infra",
  "investigation",
  "review",
  "config",
  "security",
  "performance",
  "dependencies",
  "release",
] as const;

export type HistorySegmentLabel = (typeof HISTORY_SEGMENT_LABELS)[number];

export interface HistorySegmentForLabeling {
  /** 段落标识（当前 = 单次会话标识）。 */
  readonly segmentIdentifier: string;
  /** 段落所属 Agent（回收后仍按该字段隔离）。 */
  readonly agentInstanceIdentifier: string;
  /** 段落文本（单次会话的工作摘要；允许为空 ⇒ 不给标签）。 */
  readonly segmentText: string;
  /** 可选：该段落触及的文件路径（用于按目录/领域判定）。 */
  readonly touchedPathPrefixes?: ReadonlyArray<string>;
  readonly recordedAtIso: string;
}

export interface HistorySegmentLabels {
  readonly segmentIdentifier: string;
  readonly labels: ReadonlyArray<HistorySegmentLabel>;
  /** 是否"决定总方向"（召回优先级最高）。 */
  readonly isDirectionDetermining: boolean;
  /** 判定依据（可解释；不含段落正文）。 */
  readonly rationale: ReadonlyArray<string>;
}

/** 标签器接口：确定性实现与（未来的）模型实现都满足它。 */
export interface HistorySegmentLabeler {
  readonly labelerKind: "deterministic" | "model";
  label(segment: HistorySegmentForLabeling): Promise<HistorySegmentLabels>;
}

const KEYWORD_RULES: ReadonlyArray<{
  readonly label: HistorySegmentLabel;
  readonly keywords: ReadonlyArray<string>;
}> = [
  { label: "bugfix", keywords: ["修复", "缺陷", "bug", "报错", "回归", "test failed", "失败原因"] },
  { label: "feature", keywords: ["新增", "实现", "feat", "支持", "接入", "接口"] },
  { label: "refactor", keywords: ["重构", "迁移", "拆分", "facet", "提取", "重命名"] },
  { label: "docs", keywords: ["文档", "说明", "报告", "README", "证据"] },
  { label: "test", keywords: ["测试", "反例", "用例", "断言", "覆盖"] },
  { label: "build-infra", keywords: ["ci", "流水线", "workflow", "构建", "打包", "npm pack"] },
  { label: "investigation", keywords: ["排查", "定位", "评估", "调研", "核实", "取证"] },
  { label: "review", keywords: ["评审", "复核", "验收", "对账"] },
  { label: "config", keywords: ["配置", "设置", "开关", "默认值"] },
  { label: "security", keywords: ["安全", "权限", "授权", "凭据", "隐私"] },
  { label: "performance", keywords: ["性能", "耗时", "缓存", "token", "热路径"] },
  { label: "dependencies", keywords: ["依赖", "版本升级", "package.json", "node 20", "node 22"] },
  { label: "release", keywords: ["发布", "发版", "口径", "对外声明"] },
];

const DIRECTION_KEYWORDS = [
  "决策",
  "决定",
  "裁决",
  "口径",
  "定案",
  "总方向",
  "方案选择",
  "adr",
] as const;

function pathPrefixLabels(prefix: string): ReadonlyArray<HistorySegmentLabel> {
  const normalized = prefix.replaceAll("\\", "/").toLowerCase();
  const labels: HistorySegmentLabel[] = [];
  if (normalized.startsWith("docs/")) labels.push("docs");
  if (normalized.startsWith("tests/")) labels.push("test");
  if (normalized.startsWith(".github/")) labels.push("build-infra");
  if (normalized.includes("scripts/")) labels.push("build-infra");
  if (normalized.endsWith("package.json") || normalized.endsWith("package-lock.json")) {
    labels.push("dependencies");
  }
  if (normalized.includes("security") || normalized.includes("auth")) labels.push("security");
  if (normalized.includes("perf") || normalized.includes("token")) labels.push("performance");
  return labels;
}

/**
 * 确定性标签器：关键词 + 路径前缀，**同输入必同输出**（无随机、无时间依赖、不调模型）。
 */
export function createDeterministicHistorySegmentLabeler(): HistorySegmentLabeler {
  return {
    labelerKind: "deterministic",
    async label(segment: HistorySegmentForLabeling): Promise<HistorySegmentLabels> {
      const text = segment.segmentText.toLowerCase();
      const labels = new Set<HistorySegmentLabel>();
      const rationale: string[] = [];

      if (text.trim() !== "") {
        for (const rule of KEYWORD_RULES) {
          const hit = rule.keywords.find((keyword) => text.includes(keyword.toLowerCase()));
          if (hit !== undefined) {
            labels.add(rule.label);
            rationale.push(`关键词命中 ${rule.label}:「${hit}」`);
          }
        }
      }

      for (const prefix of segment.touchedPathPrefixes ?? []) {
        for (const label of pathPrefixLabels(prefix)) {
          if (!labels.has(label)) {
            labels.add(label);
            rationale.push(`路径命中 ${label}:「${prefix}」`);
          }
        }
      }

      const directionHit = DIRECTION_KEYWORDS.find((keyword) => text.includes(keyword));
      const isDirectionDetermining = directionHit !== undefined;
      if (isDirectionDetermining) {
        labels.add("direction-decision");
        rationale.push(`方向决策词命中「${directionHit}」`);
      }

      return {
        segmentIdentifier: segment.segmentIdentifier,
        labels: [...labels],
        isDirectionDetermining,
        rationale,
      };
    },
  };
}

/** 两个段落是否**共享至少一个标签**（"相同标签"召回的最小条件）。 */
export function sharesAnyLabel(
  left: HistorySegmentLabels,
  right: HistorySegmentLabels,
): boolean {
  return left.labels.some((label) => right.labels.includes(label));
}
