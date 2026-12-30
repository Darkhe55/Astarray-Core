/**
 * SENSITIVE-VIEW-01（2026-12-09，用户决策）：**敏感信息的占位符打码 + 用户聚焦查看**。
 *
 * 产品策略：
 * - 模型侧只会看到占位符（`[[SECRET:<rule>:<序号>]]`），**永不返回原文**；
 * - 用户侧默认也显示占位符；只有用户**聚焦**某个占位符时才显示原文，失焦/超时立即回退；
 * - 原文映射只放**内存保险库**（单会话、条目上限、TTL），不落盘、不进日志/审计/遥测。
 *
 * 本模块只提供纯函数与内存状态，不碰 I/O：
 * - `maskSensitiveTextWithPlaceholders`：按凭据检测器规则把敏感片段替换为稳定占位符；
 * - `SensitivePlaceholderVault`：占位符→原文（内存），聚焦凭证（一次性、短时、单占位符）。
 */
import { createHash } from "node:crypto";

import { DomainError } from "../core/errors.js";
import { selectCredentialMaskingRules } from "./credential-detector-registry.js";

/** 占位符前缀；UI/日志按此识别（不得携带原文）。 */
export const SENSITIVE_PLACEHOLDER_PREFIX = "[[SECRET:";
export const SENSITIVE_PLACEHOLDER_SUFFIX = "]]";

const PLACEHOLDER_RULE_NAME_SOURCE = "[A-Za-z0-9_.-]+(?::[A-Za-z0-9_.-]+)*";
const PLACEHOLDER_RULE_NAME_PATTERN = new RegExp(`^${PLACEHOLDER_RULE_NAME_SOURCE}$`, "u");
const REVEAL_BADGE_PATTERN = new RegExp(String.raw`^⟨(${PLACEHOLDER_RULE_NAME_SOURCE}):(\d+)⟩$`, "u");

function createSensitivePlaceholderRegex(): RegExp {
  return new RegExp(String.raw`\[\[SECRET:(${PLACEHOLDER_RULE_NAME_SOURCE}):(\d+)\]\]`, "gu");
}

function hashSecretText(secretText: string): string {
  return createHash("sha256").update(secretText, "utf8").digest("hex");
}

function extractOrdinalFromPlaceholder(placeholder: string): number | null {
  const match = /:(\d+)\]\]$/u.exec(placeholder);
  return match === null ? null : Number(match[1]);
}

function extractRuleNameFromPlaceholder(placeholder: string): string | null {
  const match = /^\[\[SECRET:(.+):\d+\]\]$/u.exec(placeholder);
  const ruleName = match?.[1];
  return ruleName !== undefined && PLACEHOLDER_RULE_NAME_PATTERN.test(ruleName) ? ruleName : null;
}

export interface MaskedSensitiveEntry {
  /** 出现在打码文本中的占位符。 */
  readonly placeholder: string;
  /** 命中的规则名（`vendor-anthropic-api-key` 等，来自检测器注册表）。 */
  readonly ruleName: string;
  /**
   * **原文片段**。调用方必须立刻交给保险库并丢弃引用；
   * 不得写入日志、审计、提示词或任何持久化结构。
   */
  readonly secretText: string;
  /** 该规则在打码文本中的序号（1 起，避让已有占位符与保险库已占用键）。 */
  readonly ordinal: number;
}

export interface PlaceholderMaskingResult {
  readonly maskedText: string;
  readonly entries: ReadonlyArray<MaskedSensitiveEntry>;
  readonly matchedRuleNames: ReadonlyArray<string>;
  readonly isMasked: boolean;
}

/**
 * 把敏感片段替换为占位符。
 *
 * 规则来源单一：`selectCredentialMaskingRules()`（与日志掩码同一目录），不维护第二份列表。
 * **单遍匹配原文**：所有规则都在**原始文本**上取匹配区间，再按"先到先得 + 不重叠"合并，
 * 因此不会出现"后一条规则把前一条的占位符再包一层"的双重打码。
 * **幂等与避让**：合法占位符（含多段规则名）整体跳过、逐字保留；残缺/非法占位符不匹配解析
 * 正则，落入普通文本照常扫描（fail-closed）。新序号跳过文本中已出现的序号及
 * `isPlaceholderOccupied`（如保险库）已占用的键，保证 `M(M(x)) = M(x)` 且不串号。
 */
export function maskSensitiveTextWithPlaceholders(input: {
  readonly text: string;
  readonly rules?: ReadonlyArray<{ readonly name: string; readonly pattern: RegExp }>;
  readonly isPlaceholderOccupied?: (placeholder: string) => boolean;
  /** 可选存活秘密查重：同规则名 + 相同 secretText 已存在存活占位符时直接复用。 */
  readonly resolveExistingPlaceholder?: (input: {
    readonly ruleName: string;
    readonly secretText: string;
  }) => string | undefined;
}): PlaceholderMaskingResult {
  const rules = input.rules ?? selectCredentialMaskingRules();
  const existingSpans: Array<{ start: number; end: number }> = [];
  const usedOrdinalKeys = new Set<string>();
  const usedPlaceholders = new Set<string>();
  for (const match of input.text.matchAll(createSensitivePlaceholderRegex())) {
    const startIndex = match.index ?? 0;
    const endIndex = startIndex + match[0].length;
    existingSpans.push({ start: startIndex, end: endIndex });
    usedOrdinalKeys.add(`${match[1] ?? ""}:${String(Number(match[2] ?? "0"))}`);
    usedPlaceholders.add(match[0]);
  }
  const spans: Array<{ start: number; end: number; ruleName: string }> = [];
  for (const rule of rules) {
    const pattern = new RegExp(
      rule.pattern.source,
      rule.pattern.flags.includes("g") ? rule.pattern.flags : `${rule.pattern.flags}g`,
    );
    for (const match of input.text.matchAll(pattern)) {
      const startIndex = match.index ?? 0;
      const endIndex = startIndex + match[0].length;
      if (endIndex <= startIndex) continue;
      const overlapsExisting = existingSpans.some(
        (span) => startIndex < span.end && endIndex > span.start,
      );
      const overlaps =
        overlapsExisting || spans.some((span) => startIndex < span.end && endIndex > span.start);
      if (!overlaps) spans.push({ start: startIndex, end: endIndex, ruleName: rule.name });
    }
  }
  spans.sort((left, right) => left.start - right.start);

  const entries: MaskedSensitiveEntry[] = [];
  const nextOrdinalByRule = new Map<string, number>();
  const localBySecretKey = new Map<string, { placeholder: string; ordinal: number }>();
  const allocateOrdinal = (ruleName: string): number => {
    let ordinal = nextOrdinalByRule.get(ruleName) ?? 1;
    for (;;) {
      const candidate = `${SENSITIVE_PLACEHOLDER_PREFIX}${ruleName}:${String(ordinal)}${SENSITIVE_PLACEHOLDER_SUFFIX}`;
      const isOccupied =
        usedOrdinalKeys.has(`${ruleName}:${String(ordinal)}`) ||
        usedPlaceholders.has(candidate) ||
        (input.isPlaceholderOccupied?.(candidate) ?? false);
      if (!isOccupied) break;
      ordinal += 1;
    }
    nextOrdinalByRule.set(ruleName, ordinal + 1);
    return ordinal;
  };
  const parts: string[] = [];
  let cursor = 0;
  for (const span of spans) {
    parts.push(input.text.slice(cursor, span.start));
    const secretText = input.text.slice(span.start, span.end);
    const secretKey = `${span.ruleName}:${hashSecretText(secretText)}`;
    const localExisting = localBySecretKey.get(secretKey);
    if (localExisting !== undefined) {
      entries.push({
        placeholder: localExisting.placeholder,
        ruleName: span.ruleName,
        secretText,
        ordinal: localExisting.ordinal,
      });
      parts.push(localExisting.placeholder);
      cursor = span.end;
      continue;
    }
    const resolvedPlaceholder = input.resolveExistingPlaceholder?.({
      ruleName: span.ruleName,
      secretText,
    });
    const resolvedOrdinal =
      resolvedPlaceholder === undefined ? null : extractOrdinalFromPlaceholder(resolvedPlaceholder);
    let placeholder: string;
    let ordinal: number;
    if (resolvedPlaceholder !== undefined && resolvedOrdinal !== null) {
      placeholder = resolvedPlaceholder;
      ordinal = resolvedOrdinal;
      usedOrdinalKeys.add(`${span.ruleName}:${String(ordinal)}`);
      usedPlaceholders.add(placeholder);
      nextOrdinalByRule.set(
        span.ruleName,
        Math.max(nextOrdinalByRule.get(span.ruleName) ?? 1, ordinal + 1),
      );
    } else {
      ordinal = allocateOrdinal(span.ruleName);
      placeholder = `${SENSITIVE_PLACEHOLDER_PREFIX}${span.ruleName}:${String(ordinal)}${SENSITIVE_PLACEHOLDER_SUFFIX}`;
    }
    localBySecretKey.set(secretKey, { placeholder, ordinal });
    entries.push({
      placeholder,
      ruleName: span.ruleName,
      secretText,
      ordinal,
    });
    parts.push(placeholder);
    cursor = span.end;
  }
  parts.push(input.text.slice(cursor));
  const maskedText = parts.join("");
  const matchedRuleNames = [...new Set(entries.map((entry) => entry.ruleName))];
  return {
    maskedText,
    entries,
    matchedRuleNames,
    isMasked: entries.length > 0,
  };
}

/** 呈现层片段：纯文本 或 占位符（UI 据此渲染徽标/聚焦揭示）。 */
export type SensitivePlaceholderSegment =
  | { readonly kind: "text"; readonly text: string }
  | {
      readonly kind: "placeholder";
      /** 完整占位符（原样传给 `issueFocusToken`/`revealWithFocusToken`）。 */
      readonly placeholder: string;
      /** 规则名（用于界面解释"为什么打码"，不含原文）。 */
      readonly ruleName: string;
      readonly ordinal: number;
    };

/**
 * SENSITIVE-VIEW-01：把含占位符的文本拆成**呈现片段**（UI 单一解析口径）。
 *
 * 识别本模块**与调用方**产出的格式 `[[SECRET:<规则名>:<序号>]]`：
 * - 规则名可以是**多段**（用 `:` 分隔），例如整文件打码产出的 `[[SECRET:file:private-key:1]]`
 *   （`tools/builtins.ts` 的敏感路径分支）——只认两段时该占位符在任何界面都**无法识别、
 *   也就无法聚焦揭示**（原文虽未泄漏，但用户只看到一串裸文本）；
 * - **最后一段必须是纯数字序号**（`[[SECRET:a:1:2]]` ⇒ 规则名 `a:1`、序号 `2`）；
 * - 其它形似文本（缺序号、序号非数字、规则名为空）一律按普通文本保留（不猜）。
 */
/**
 * 按字符预算原子截断：不切断任何合法 `[[SECRET:<规则名>:<序号>]]` token，
 * 也不在末尾留下未闭合的 `[[SECRET:` 前缀残片（切点落在 token 内时回退到该 token 起始处整段丢弃）。
 */
export function sliceAtPlaceholderBoundary(text: string, maximumCharacters: number): string {
  if (maximumCharacters <= 0) return "";
  if (text.length <= maximumCharacters) return text;
  let end = maximumCharacters;
  for (const match of text.matchAll(createSensitivePlaceholderRegex())) {
    const startIndex = match.index ?? 0;
    const tokenEnd = startIndex + match[0].length;
    if (startIndex < end && tokenEnd > end) {
      end = startIndex;
    }
  }
  const head = text.slice(0, end);
  const lastOpen = head.lastIndexOf(SENSITIVE_PLACEHOLDER_PREFIX);
  if (lastOpen !== -1 && lastOpen > head.lastIndexOf(SENSITIVE_PLACEHOLDER_SUFFIX)) {
    return head.slice(0, lastOpen);
  }
  return head;
}

export function parseSensitivePlaceholders(text: string): ReadonlyArray<SensitivePlaceholderSegment> {
  const segments: SensitivePlaceholderSegment[] = [];
  const pattern = createSensitivePlaceholderRegex();
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const startIndex = match.index ?? 0;
    if (startIndex > cursor) {
      segments.push({ kind: "text", text: text.slice(cursor, startIndex) });
    }
    segments.push({
      kind: "placeholder",
      placeholder: match[0],
      ruleName: match[1] ?? "",
      ordinal: Number(match[2] ?? "0"),
    });
    cursor = startIndex + match[0].length;
  }
  if (cursor < text.length) {
    segments.push({ kind: "text", text: text.slice(cursor) });
  }
  return segments;
}

/**
 * SENSITIVE-VIEW-01（2026-12-30）：把文本里的占位符渲染成**给人看的徽标** `⟨规则:序号⟩`。
 *
 * 规则名可解释"为什么打码"，值永不可见；非占位符文本**逐字不变**（不猜、不改写）。
 * 解析口径与 `parseSensitivePlaceholders` 完全一致（形似文本按普通文本保留）。
 */
export function renderSensitivePlaceholderBadges(text: string): string {
  return parseSensitivePlaceholders(text)
    .map((segment) =>
      segment.kind === "text"
        ? segment.text
        : "⟨" + segment.ruleName + ":" + String(segment.ordinal) + "⟩",
    )
    .join("");
}

export type SensitiveRevealTargetResolution =
  | { readonly kind: "ok"; readonly placeholder: string }
  | { readonly kind: "invalid"; readonly reason: string };

/**
 * SENSITIVE-VIEW-01（2026-12-30）：把**用户显式给出的揭示目标**解析成原样占位符。
 *
 * 只接受两种写法（原样占位符 / 徽标），其余一律 `invalid`：
 * - **一次只允许一个占位符**（不提供"全部展开"）；
 * - 徽标写法必须与渲染口径同构（规则名可多段、最后一段为纯数字序号）；
 * - 片段、多个、空、畸形一律拒绝（**不猜**）。
 */
export function resolveSensitiveRevealTarget(input: string): SensitiveRevealTargetResolution {
  const trimmed = typeof input === "string" ? input.trim() : "";
  if (trimmed === "") {
    return { kind: "invalid", reason: "揭示目标不能为空。" };
  }
  const segments = parseSensitivePlaceholders(trimmed);
  const only = segments.length === 1 ? segments[0] : undefined;
  if (only !== undefined && only.kind === "placeholder" && only.placeholder === trimmed) {
    return { kind: "ok", placeholder: trimmed };
  }
  const badge = REVEAL_BADGE_PATTERN.exec(trimmed);
  if (badge !== null) {
    return {
      kind: "ok",
      placeholder: "[[SECRET:" + (badge[1] ?? "") + ":" + (badge[2] ?? "") + "]]",
    };
  }
  return {
    kind: "invalid",
    reason:
      "揭示目标必须是**一个**原样占位符 [[SECRET:规则:序号]] 或徽标 ⟨规则:序号⟩（不猜、不接受片段或多个）。",
  };
}

export type FocusTokenRejectionReason =
  | "unknown-placeholder"
  | "token-unknown"
  | "token-expired"
  | "token-used"
  | "token-mismatch"
  | "entry-expired";

export type FocusRevealResult =
  | { readonly isRevealed: true; readonly secretText: string }
  | { readonly isRevealed: false; readonly reason: FocusTokenRejectionReason };

interface VaultEntry {
  readonly secretText: string;
  readonly storedAtMilliseconds: number;
}

interface FocusTokenRecord {
  readonly placeholder: string;
  readonly expiresAtMilliseconds: number;
  isUsed: boolean;
}

export const DEFAULT_VAULT_MAXIMUM_ENTRIES = 256;
export const DEFAULT_VAULT_ENTRY_TTL_MILLISECONDS = 10 * 60 * 1000;
export const DEFAULT_FOCUS_TOKEN_TTL_MILLISECONDS = 60 * 1000;
export const DEFAULT_FOCUS_TOKEN_MAXIMUM_COUNT = 64;

/**
 * **内存**保险库：占位符 → 原文；只在当前会话/Agent 内有效。
 *
 * 失效方向：任何不确定（未知占位符、凭证过期/已用/不匹配、条目过期）⇒ 一律**不返回原文**。
 */
export class SensitivePlaceholderVault {
  private readonly sessionIdentifier: string;
  private readonly maximumEntries: number;
  private readonly entryTtlMilliseconds: number;
  private readonly focusTokenTtlMilliseconds: number;
  private readonly maximumFocusTokens: number;
  private readonly nowMilliseconds: () => number;
  private readonly entries = new Map<string, VaultEntry>();
  private readonly focusTokens = new Map<string, FocusTokenRecord>();
  private readonly nextOrdinalByRule = new Map<string, number>();
  /** sha256 索引（不含明文秘密）：`${ruleName}:${sha256(secretText)}` → 存活占位符。 */
  private readonly placeholderBySecretHash = new Map<string, string>();
  private focusTokenCounter = 0;

  constructor(options: {
    readonly sessionIdentifier: string;
    readonly maximumEntries?: number;
    readonly entryTtlMilliseconds?: number;
    readonly focusTokenTtlMilliseconds?: number;
    readonly maximumFocusTokens?: number;
    readonly nowMilliseconds?: () => number;
  }) {
    if (typeof options.sessionIdentifier !== "string" || options.sessionIdentifier.trim() === "") {
      throw new DomainError("invalid-task-chain", "保险库必须绑定会话标识。");
    }
    const maximumEntries = options.maximumEntries ?? DEFAULT_VAULT_MAXIMUM_ENTRIES;
    const entryTtl = options.entryTtlMilliseconds ?? DEFAULT_VAULT_ENTRY_TTL_MILLISECONDS;
    const tokenTtl = options.focusTokenTtlMilliseconds ?? DEFAULT_FOCUS_TOKEN_TTL_MILLISECONDS;
    const maxTokens = options.maximumFocusTokens ?? DEFAULT_FOCUS_TOKEN_MAXIMUM_COUNT;
    for (const value of [maximumEntries, entryTtl, tokenTtl, maxTokens]) {
      if (!Number.isInteger(value) || value <= 0) {
        throw new DomainError("invalid-task-chain", "保险库上限/TTL 必须是正整数。");
      }
    }
    this.sessionIdentifier = options.sessionIdentifier;
    this.maximumEntries = maximumEntries;
    this.entryTtlMilliseconds = entryTtl;
    this.focusTokenTtlMilliseconds = tokenTtl;
    this.maximumFocusTokens = maxTokens;
    this.nowMilliseconds = options.nowMilliseconds ?? (() => Date.now());
  }

  get sessionKey(): string {
    return this.sessionIdentifier;
  }

  get entryCount(): number {
    this.prune(this.nowMilliseconds());
    return this.entries.size;
  }

  /**
   * 存入映射；同键同秘密幂等保留，**同键不同秘密抛错拒绝覆盖**（防串号）；
   * 超过上限时**淘汰最旧**（不静默丢弃最新）。
   */
  store(entries: ReadonlyArray<Pick<MaskedSensitiveEntry, "placeholder" | "secretText">>): void {
    const now = this.nowMilliseconds();
    this.prune(now);
    for (const entry of entries) {
      if (typeof entry.placeholder !== "string" || entry.placeholder === "") {
        throw new DomainError("invalid-task-chain", "占位符为空，拒绝入保险库。");
      }
      const existing = this.entries.get(entry.placeholder);
      if (existing !== undefined) {
        if (existing.secretText !== entry.secretText) {
          throw new DomainError("invalid-task-chain", "占位符已被其它秘密占用，拒绝覆盖保险库条目。");
        }
        // 同键同秘密幂等命中：顺带刷新 TTL 并确保索引完整。
        this.entries.set(entry.placeholder, { secretText: entry.secretText, storedAtMilliseconds: now });
        this.indexStoredEntry(entry.placeholder, entry.secretText);
        continue;
      }
      this.entries.set(entry.placeholder, { secretText: entry.secretText, storedAtMilliseconds: now });
      this.indexStoredEntry(entry.placeholder, entry.secretText);
    }
    while (this.entries.size > this.maximumEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestEntry = this.entries.get(oldestKey);
      if (oldestEntry !== undefined) this.unindexPlaceholder(oldestKey, oldestEntry);
      this.entries.delete(oldestKey);
    }
  }

  /** 判断占位符当前是否已在保险库中（先清理过期项）。 */
  hasPlaceholder(placeholder: string): boolean {
    this.prune(this.nowMilliseconds());
    return this.entries.has(placeholder);
  }

  private secretIndexKey(ruleName: string, secretText: string): string {
    return `${ruleName}:${hashSecretText(secretText)}`;
  }

  private indexStoredEntry(placeholder: string, secretText: string): void {
    const ruleName = extractRuleNameFromPlaceholder(placeholder);
    if (ruleName !== null) {
      this.placeholderBySecretHash.set(this.secretIndexKey(ruleName, secretText), placeholder);
    }
  }

  private unindexPlaceholder(placeholder: string, entry: VaultEntry): void {
    const ruleName = extractRuleNameFromPlaceholder(placeholder);
    if (ruleName === null) return;
    const indexKey = this.secretIndexKey(ruleName, entry.secretText);
    if (this.placeholderBySecretHash.get(indexKey) === placeholder) {
      this.placeholderBySecretHash.delete(indexKey);
    }
  }

  /** 查找同规则名 + 相同 secretText 的存活占位符（先清过期；不存在返回 null）。 */
  findLivePlaceholder(ruleName: string, secretText: string): string | null {
    this.prune(this.nowMilliseconds());
    const indexKey = this.secretIndexKey(ruleName, secretText);
    const candidate = this.placeholderBySecretHash.get(indexKey);
    if (candidate === undefined) return null;
    const entry = this.entries.get(candidate);
    if (entry === undefined || entry.secretText !== secretText) {
      if (this.placeholderBySecretHash.get(indexKey) === candidate) {
        this.placeholderBySecretHash.delete(indexKey);
      }
      return null;
    }
    return candidate;
  }

  /**
   * 分配唯一且未占用的占位符。序号在保险库生命周期内按规则单调递增，
   * 即使旧条目被 TTL/容量淘汰也不复用旧序号；同时跳过现存键。
   */
  allocatePlaceholder(ruleName: string): string {
    if (!PLACEHOLDER_RULE_NAME_PATTERN.test(ruleName)) {
      throw new DomainError("invalid-task-chain", "非法占位符规则名，拒绝分配。");
    }
    this.prune(this.nowMilliseconds());
    let ordinal = this.nextOrdinalByRule.get(ruleName) ?? 1;
    let placeholder: string;
    do {
      placeholder = `${SENSITIVE_PLACEHOLDER_PREFIX}${ruleName}:${String(ordinal)}${SENSITIVE_PLACEHOLDER_SUFFIX}`;
      ordinal += 1;
    } while (this.entries.has(placeholder));
    this.nextOrdinalByRule.set(ruleName, ordinal);
    return placeholder;
  }

  /** 同规则同秘密存活则复用原占位符并刷新 TTL；否则分配新唯一占位符并写入（绝不覆盖已有键）。 */
  storeNewSecret(ruleName: string, secretText: string): string {
    const existingPlaceholder = this.findLivePlaceholder(ruleName, secretText);
    if (existingPlaceholder !== null) {
      this.store([{ placeholder: existingPlaceholder, secretText }]);
      return existingPlaceholder;
    }
    const placeholder = this.allocatePlaceholder(ruleName);
    this.store([{ placeholder, secretText }]);
    return placeholder;
  }

  /** 打码并写入本保险库：存活同秘密复用原占位符，新秘密避开已占用键单调发号。 */
  maskAndStore(text: string): PlaceholderMaskingResult {
    const result = maskSensitiveTextWithPlaceholders({
      text,
      resolveExistingPlaceholder: ({ ruleName, secretText }) =>
        this.findLivePlaceholder(ruleName, secretText) ?? undefined,
      isPlaceholderOccupied: (placeholder) => this.hasPlaceholder(placeholder),
    });
    if (result.isMasked) {
      this.store(result.entries);
    }
    return result;
  }

  /** 申请聚焦凭证（一次性、短时、只对指定占位符有效）。 */
  issueFocusToken(input: { readonly placeholder: string }): { readonly focusToken: string; readonly expiresAtIso: string } {
    this.prune(this.nowMilliseconds());
    if (!this.entries.has(input.placeholder)) {
      throw new DomainError("invalid-task-chain", "未知占位符：不能为不存在的条目签发聚焦凭证。");
    }
    const now = this.nowMilliseconds();
    while (this.focusTokens.size >= this.maximumFocusTokens) {
      const oldest = this.focusTokens.keys().next().value;
      if (oldest === undefined) break;
      this.focusTokens.delete(oldest);
    }
    this.focusTokenCounter += 1;
    const focusToken = `focus-${this.sessionIdentifier}-${String(this.focusTokenCounter)}`;
    const expiresAtMilliseconds = now + this.focusTokenTtlMilliseconds;
    this.focusTokens.set(focusToken, {
      placeholder: input.placeholder,
      expiresAtMilliseconds,
      isUsed: false,
    });
    return { focusToken, expiresAtIso: new Date(expiresAtMilliseconds).toISOString() };
  }

  /** 用聚焦凭证取原文；任何异常都不返回原文。 */
  revealWithFocusToken(input: {
    readonly focusToken: string;
    readonly placeholder: string;
  }): FocusRevealResult {
    const now = this.nowMilliseconds();
    this.prune(now);
    const token = this.focusTokens.get(input.focusToken);
    if (token === undefined) return { isRevealed: false, reason: "token-unknown" };
    if (token.isUsed) return { isRevealed: false, reason: "token-used" };
    if (token.placeholder !== input.placeholder) return { isRevealed: false, reason: "token-mismatch" };
    if (now > token.expiresAtMilliseconds) return { isRevealed: false, reason: "token-expired" };
    const entry = this.entries.get(input.placeholder);
    if (entry === undefined) return { isRevealed: false, reason: "entry-expired" };
    token.isUsed = true;
    if (now - entry.storedAtMilliseconds > this.entryTtlMilliseconds) {
      return { isRevealed: false, reason: "entry-expired" };
    }
    return { isRevealed: true, secretText: entry.secretText };
  }

  /** 清理过期条目与凭证（按时间判定，不依赖 GC）。 */
  prune(nowMilliseconds: number): void {
    for (const [placeholder, entry] of this.entries) {
      if (nowMilliseconds - entry.storedAtMilliseconds > this.entryTtlMilliseconds) {
        this.unindexPlaceholder(placeholder, entry);
        this.entries.delete(placeholder);
      }
    }
    /**
     * 凭证**不按过期删除**：过期后仍保留记录，才能如实区分 token-expired 与 token-unknown；
     * 数量由 \`issueFocusToken\` 的上限淘汰（最旧优先）。
     */
  }
}
