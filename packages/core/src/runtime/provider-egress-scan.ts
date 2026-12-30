/**
 * 接线缺口第 ③ 项（2026-10-28）：**模型请求最终出口的敏感内容扫描**。
 *
 * 背景（SEC-02-06 通道 13）：仓库里有文件/搜索/Git 等入口的 DLP，但**没有任何**
 * 在"请求体真正发给模型 provider 之前"的检查 —— 也就是说，摘要、记忆、MCP 结果、
 * 子进程输出等拼进提示词后，最后一道闸不存在。
 *
 * 本模块提供**三档**行为（刻意默认保守但**不拦截**）：
 * - `off`：完全不扫描（显式关闭）；
 * - `record`：**缺省**。扫描请求体，命中即记录（环形缓冲 + 可注入审计端口），
 *   **仍然发送** —— 因为提示词里出现 `token=`/`password=` 这类字符串可能只是正常文本，
 *   误拦会让模型请求直接失败；是否拦需要实测误报率后由用户决定；
 * - `block`：命中即抛 `sensitive-content-read-denied`，**不发送**。
 *
 * 扫描范围只含**请求体**（消息内容），**不含请求头** —— 头部携带 `Authorization`/`x-api-key`
 * 是协议要求，扫描头部只会把每次正常请求都判成敏感（这一点必须说清）。
 */
import { DomainError } from "../core/errors.js";
import {
  scanSensitiveContent,
} from "../tools/sensitive-content-scan-contract.js";
import { parseSensitivePlaceholders } from "../tools/sensitive-placeholder-masking.js";
import { selectDetectorRulesForModelRead } from "../tools/credential-detector-registry.js";
import type { SensitiveScanResult } from "../tools/sensitive-content-scan-contract.js";

export type ProviderEgressScanMode = "off" | "record" | "block";

/**
 * RELEASE-01-02（2026-11-23）：**生产缺省**为 `block`。
 *
 * `record`/`off` 只用于显式隔离的诊断；旧配置仍是这两个值时应在装配层报冲突并提示迁移。
 */
export const DEFAULT_PROVIDER_EGRESS_SCAN_MODE: ProviderEgressScanMode = "block";

/**
 * RELEASE-01-02（2026-11-23）：**把配置解析成有效策略**（装配层唯一入口）。
 *
 * 规则：
 * - 缺省/空值 ⇒ 新默认 `block`；
 * - `block` ⇒ 放行；
 * - `record`/`off` ⇒ **仅显式隔离诊断允许**；生产配置出现即报冲突并回落 `block`（不静默沿用弱化档位）；
 * - 未知值 ⇒ 同上（fail-closed）。
 */
export interface ProviderEgressPolicyResolution {
  readonly mode: ProviderEgressScanMode;
  /** 非 null 表示旧/非法配置被拒绝并已回落 block；调用方必须报告该提示。 */
  readonly conflictReason: string | null;
}

export function resolveProviderEgressScanMode(input: {
  readonly configuredMode?: string | null;
  readonly isIsolatedDiagnostic?: boolean;
}): ProviderEgressPolicyResolution {
  const configured = input.configuredMode?.trim() ?? "";
  if (configured === "") {
    return { mode: DEFAULT_PROVIDER_EGRESS_SCAN_MODE, conflictReason: null };
  }
  if (configured === "block") {
    return { mode: "block", conflictReason: null };
  }
  if (configured === "record" || configured === "off") {
    if (input.isIsolatedDiagnostic === true) {
      return { mode: configured, conflictReason: null };
    }
    return {
      mode: DEFAULT_PROVIDER_EGRESS_SCAN_MODE,
      conflictReason:
        `旧配置使用 ${configured}：生产缺省已改为 block，已回落 block；` +
        "如确需该档位，仅在明确隔离的诊断环境显式开启并记录原因。",
    };
  }
  return {
    mode: DEFAULT_PROVIDER_EGRESS_SCAN_MODE,
    conflictReason: `未知的出口扫描档位 ${JSON.stringify(configured)}：已回落 block（fail-closed）。`,
  };
}
export interface ProviderEgressScanRecord {
  readonly providerIdentifier: string;
  readonly recordedAtIso: string;
  readonly outcome: SensitiveScanResult["outcome"];
  readonly ruleSetVersion: number;
  readonly matchedRuleIdentifiers: readonly string[];
  readonly limitReason: string | null;
  readonly requestBodyByteCount: number;
  readonly scannedByteCount: number;
  readonly didBlock: boolean;
  /** 本次扫描前豁免（替换为惰性哨兵）的合法敏感占位符数量；clean 直接返回 null 时不产出本记录。 */
  readonly exemptedPlaceholderCount: number;
}

export interface ProviderEgressScanOptions {
  readonly mode: ProviderEgressScanMode;
  /** 注入的审计端口（缺省只进环形缓冲）。 */
  readonly auditSink?: (record: ProviderEgressScanRecord) => void;
  readonly nowIso?: () => string;
}

/** 环形缓冲上限（只保留最近若干条，避免无界内存）。 */
export const MAXIMUM_PROVIDER_EGRESS_SCAN_RECORDS = 100;

const providerEgressScanRecords: ProviderEgressScanRecord[] = [];

/** 读取最近的扫描记录（只读副本；用于诊断与后续 UI）。 */
export function readProviderEgressScanRecords(): readonly ProviderEgressScanRecord[] {
  return [...providerEgressScanRecords];
}

/** 清空环形缓冲（便于测试/诊断；不影响任何真实请求）。 */
export function clearProviderEgressScanRecords(): void {
  providerEgressScanRecords.length = 0;
}

/**
 * V19-P0-1：出站扫描只读不改写，因此只对**送给检测器的副本**做占位符豁免。
 *
 * 合法 `[[SECRET:<rule>:<n>]]` 占位符本身不含秘密，但其中的 `SECRET:<规则名>` 文本
 * 可能误命中 `secret:xxx` 赋值规则；把合法占位符换成惰性哨兵 `【已打码】`（中文不在规则字符类内、
 * 不含 secret/token/password 关键字）。
 *
 * V22-2 残片兜底：被上游非原子预算截断（如 `[[SECRET:cloud-aws-acces`）留下的残片不含秘密，
 * 却会同样误中 `SECRET:xxx` 赋值规则。残片豁免严格收敛为：
 * ① 以 `[[SECRET:` 或 `[SECRET:` 起始，尾部仅含规则名/序号字符 `[A-Za-z0-9_.:-]`
 *    （不含 `/`、`@`、`+`、`=`，连接串与赋值形态进不来）；
 * ② 到空白、文本末尾或闭合引号前结束（lookahead，不吞后续字符；JSON 转义换行场景由解码文本扫描覆盖），且本身不构成合法完整 token；
 * ③ 候选片段不得命中真实凭据值规则（`sk-*`/`ghp_*`/`AKIA`/`eyJ` JWT 等；`field:*` 赋值规则除外——
 *    残片本身正是要避免 `SECRET:` 误中该规则），命中即视为夹带真秘密、拒绝豁免照常拦截；
 * ④ 只把片段本身替换为哨兵，片段之外文本照常扫描。闭合但非法的占位符不豁免（fail-closed）。
 */
/** 残片夹带真凭据值时的兜底检测规则（排除 `field:*` 赋值规则与多行 PEM 正文规则）。 */
const FRAGMENT_CREDENTIAL_VALUE_RULES = selectDetectorRulesForModelRead().filter(
  (rule) =>
    !rule.identifier.startsWith("field:") &&
    rule.identifier !== "key:pem-private-key-body",
);

function exemptPlaceholderFragmentsInText(text: string): {
  readonly content: string;
  readonly fragmentCount: number;
} {
  let fragmentCount = 0;
  const content = text.replace(
    /\[{1,2}SECRET:[A-Za-z0-9_.:-]{0,200}(?=\s|$|["'])/gu,
    (candidate: string) => {
      const carriesRealCredential = FRAGMENT_CREDENTIAL_VALUE_RULES.some((rule) =>
        rule.pattern.test(candidate),
      );
      if (carriesRealCredential) return candidate;
      fragmentCount += 1;
      return "【已打码】";
    },
  );
  return { content, fragmentCount };
}

export function buildProviderEgressScanSanitizedInput(requestBodyJson: string): {
  readonly content: string;
  readonly exemptedPlaceholderCount: number;
} {
  const segments = parseSensitivePlaceholders(requestBodyJson);
  let exemptedPlaceholderCount = 0;
  let fragmentCount = 0;
  const parts: string[] = [];
  for (const segment of segments) {
    if (segment.kind === "placeholder") {
      exemptedPlaceholderCount += 1;
      parts.push("【已打码】");
    } else {
      const fragmentResult = exemptPlaceholderFragmentsInText(segment.text);
      fragmentCount += fragmentResult.fragmentCount;
      parts.push(fragmentResult.content);
    }
  }
  if (exemptedPlaceholderCount === 0 && fragmentCount === 0) {
    return { content: requestBodyJson, exemptedPlaceholderCount: 0 };
  }
  return { content: parts.join(""), exemptedPlaceholderCount };
}

/** 收集 JSON 中所有字符串值（用于把转义后的 \n 还原成真实换行再做跨行块扫描）。 */
function collectJsonStringValues(value: unknown, into: string[]): void {
  if (typeof value === "string") {
    into.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectJsonStringValues(item, into);
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const item of Object.values(value)) collectJsonStringValues(item, into);
  }
}

/**
 * 在发送前扫描请求体。
 *
 * 返回 `null` 表示放行；`block` 模式命中时抛错（**不发送**）。
 */
export function applyProviderEgressScan(input: {
  readonly providerIdentifier: string;
  readonly requestBodyJson: string;
  readonly options: ProviderEgressScanOptions;
}): ProviderEgressScanRecord | null {
  const mode = input.options.mode;
  if (mode === "off") {
    return null;
  }
  const { content: scanContent, exemptedPlaceholderCount } =
    buildProviderEgressScanSanitizedInput(input.requestBodyJson);
  const rawScanResult = scanSensitiveContent({ content: scanContent });

  /**
   * JSON 字符串里的换行被转义为字面 `\n`，跨行规则（如裸 PEM 正文块）在原始 JSON 文本上匹配不到；
   * 因此对解析出的字符串值再做一次扫描（同样豁免合法占位符，且不重复计入 exemptedPlaceholderCount）。
   */
  const decodedStrings: string[] = [];
  try {
    collectJsonStringValues(JSON.parse(input.requestBodyJson), decodedStrings);
  } catch {
    // 非 JSON 请求体已由上方原文扫描覆盖
  }
  const decodedScanResult =
    decodedStrings.length > 0
      ? scanSensitiveContent({
          content: buildProviderEgressScanSanitizedInput(decodedStrings.join("\n")).content,
        })
      : null;

  const severityRank = { clean: 0, incomplete: 1, error: 1, sensitive: 2 } as const;
  const baseScanResult: SensitiveScanResult =
    decodedScanResult !== null &&
    severityRank[decodedScanResult.outcome] > severityRank[rawScanResult.outcome]
      ? decodedScanResult
      : rawScanResult;
  const scanResult: SensitiveScanResult = {
    ...baseScanResult,
    matchedRuleIdentifiers: [
      ...new Set([
        ...rawScanResult.matchedRuleIdentifiers,
        ...(decodedScanResult?.matchedRuleIdentifiers ?? []),
      ]),
    ],
  };
  if (scanResult.outcome === "clean") {
    return null;
  }
  const matchedIdentifiers =
    decodedScanResult !== null && scanResult.outcome === "sensitive"
      ? [...new Set([...rawScanResult.matchedRuleIdentifiers, ...decodedScanResult.matchedRuleIdentifiers])]
      : [...scanResult.matchedRuleIdentifiers];
  const record: ProviderEgressScanRecord = {
    providerIdentifier: input.providerIdentifier,
    recordedAtIso: input.options.nowIso?.() ?? new Date().toISOString(),
    outcome: scanResult.outcome,
    ruleSetVersion: scanResult.ruleSetVersion,
    matchedRuleIdentifiers: matchedIdentifiers,
    limitReason: scanResult.limitReason,
    requestBodyByteCount: scanResult.totalByteCount,
    scannedByteCount: scanResult.scannedByteCount,
    didBlock: mode === "block",
    exemptedPlaceholderCount,
  };
  providerEgressScanRecords.push(record);
  if (providerEgressScanRecords.length > MAXIMUM_PROVIDER_EGRESS_SCAN_RECORDS) {
    providerEgressScanRecords.shift();
  }
  input.options.auditSink?.(record);
  if (mode === "block") {
    const reason =
      scanResult.outcome === "sensitive"
        ? `命中规则 ${matchedIdentifiers.join(", ")}`
        : `${scanResult.outcome}: ${scanResult.limitReason ?? "未知原因"}`;
    throw new DomainError(
      "sensitive-content-read-denied",
      `拒绝发送模型请求（出口扫描，规则版本 ${scanResult.ruleSetVersion}）：${reason}。` +
        "（如需放行请由用户显式切换为 record/off，不能由模型决定。）",
    );
  }
  return record;
}
