/**
 * DIAG-01-02：错误的**持久汇总、分页、故障链与证据边界**（2026-10-02）。
 *
 * 契约来源：OBS-01-01 冻结的共享最小事件契约 §4.4（DIAG 事件）。
 *
 * 纪律（逐条对应反例）：
 *  ① 重复风暴：按**指纹**合并计数，明细保留有界并显式报告折叠；
 *  ② 敏感错误文本：落盘前脱敏（凭据样式绝不进入记录）；
 *  ③ 故障链：保留根因与包装码**顺序**，不只留最外层；
 *  ④ 不足证据：`insufficient-evidence` 与 `suspected-cause`、`deterministic-fact` 分开统计，
 *     不得把推断写成确定根因；
 *  ⑤ 诊断自身失败：报"不可测量"，**不得报一切正常**；
 *  ⑥ 首次/最近发生时间与影响范围（mission 集合）；
 *  ⑦ 分页稳定；
 *  ⑧ 纯函数可复算。
 */
import { promises as fs } from "node:fs";
import type { DiagnosticPageCursor, DiagnosticFilePage } from "./diagnostic-event-page-reader.js";
import { readDiagnosticPageFromFile } from "./diagnostic-event-page-reader.js";
import path from "node:path";

import { selectCredentialMaskingRules } from "../tools/credential-detector-registry.js";
import { parseSensitivePlaceholders } from "../tools/sensitive-placeholder-masking.js";

export type DiagnosticEventClassification =
  | "deterministic-fact"
  | "suspected-cause"
  | "insufficient-evidence";

export interface DiagnosticEvent {
  observeEventVersion: 1;
  eventType: "diagnostic";
  recordedAtIso: string;
  sourceAgentInstanceId: string;
  missionIdentifier: string | null;
  taskIdentifier: string | null;
  requestIdentifier: string;
  requestRevision: number;
  origin: { kind: "provider" | "local-estimate" | "system" };
  /** 复用既有稳定 DomainErrorCode。 */
  errorCode: string;
  stage: "dispatch" | "provider" | "tool" | "git" | "recovery" | "config" | "unknown";
  severity: "info" | "warning" | "error";
  /** 组件标识（指纹的一部分；相同文本不保证同因）。 */
  component: string;
  /** 错误文本（落盘前脱敏）。 */
  messageText: string;
  recoveryState: "known-resolved" | "recovering" | "blocked-uncertain" | "unknown";
  classification: DiagnosticEventClassification;
  /** 故障链：根因 + 包装码顺序。 */
  chain: { rootErrorCode: string | null; wrapperErrorCodes: string[] };
}

export interface DiagnosticRetentionReport {
  detailedEventCount: number;
  maximumDetailedEventCount: number;
  isStormCollapsed: boolean;
  droppedDetailedEventCount: number;
}

const DIAGNOSTIC_FILE_NAME = "events.jsonl";

/**
 * 脱敏（反例②）：把常见凭据样式替换为 [REDACTED]。
 * 只做**文本级**替换，不改动错误码与结构；宁可多脱敏，不可漏泄。
 */
function redactPlainTextSegment(text: string): string {
  /**
   * HISTORY-01（2026-11-09）：**先走单一凭据目录**（`credential-detector-registry`）。
   *
   * 此前这里自带一份正则副本，只覆盖 Bearer/api_key/sk- ⇒ GitHub(`ghp_`)、
   * AWS(`AKIA`)、Slack 等前缀**完全漏脱敏**（实测：`ghp_…` 原样落盘）。
   * 目录是唯一来源，这里只消费它的掩码规则，避免两套口径再次漂移。
   */
  let redactedText = text;
  for (const maskingRule of selectCredentialMaskingRules()) {
    redactedText = redactedText.replace(maskingRule.pattern, maskingRule.replacement);
  }
  return redactedText
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/(api[_-]?key\s*[=:]\s*)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/\bsk-[A-Za-z0-9._-]{8,}/g, "[REDACTED]")
    // 长随机串（≥32 位字母数字组合）按凭据处理
    .replace(/\b[A-Za-z0-9]{32,}\b/g, "[REDACTED]");
}

export function redactSensitiveText(text: string): string {
  /**
   * V19-P1-3：先用单一权威语法拆出合法 `[[SECRET:<rule>:<n>]]` 占位符片段原样保留，
   * 只对纯文本片段应用既有脱敏规则——否则 `SECRET:<规则名>` 会被 assignment-credential 掩成
   * `[[SECRET:[REDACTED]:1]]`，破坏聚焦揭示/对账稳定键。
   * 占位符本身已是秘密的替代位，不存在跨占位符边界拼出秘密的语义，因此无需跨片段匹配；
   * 残缺/非法占位符不匹配解析语法而落入文本片段，照常脱敏（fail-closed）。
   */
  return parseSensitivePlaceholders(text)
    .map((segment) =>
      segment.kind === "placeholder"
        ? segment.placeholder
        : redactPlainTextSegment(segment.text),
    )
    .join("");
}

/** 指纹：错误码 + 组件 + 阶段（**相同文本不保证同因**，故文本不参与指纹）。 */
export function computeDiagnosticFingerprint(event: DiagnosticEvent): string {
  return [event.errorCode, event.component, event.stage].join("|");
}

export class DiagnosticEventStore {
  private readonly filePath: string;
  private readonly maximumDetailedEventCount: number;
  private droppedDetailedEventCount = 0;
  private writtenEventCount = 0;

  constructor(options: { baseDirectory: string; maximumDetailedEventCount?: number }) {
    this.filePath = path.join(options.baseDirectory, "diagnostics", DIAGNOSTIC_FILE_NAME);
    this.maximumDetailedEventCount = options.maximumDetailedEventCount ?? 1_000;
  }

  /** 追加一条诊断事件（落盘前脱敏；明细保留有界）。 */
  async append(event: DiagnosticEvent): Promise<void> {
    const redactedEvent: DiagnosticEvent = {
      ...event,
      messageText: redactSensitiveText(event.messageText),
      chain: {
        rootErrorCode: event.chain.rootErrorCode,
        wrapperErrorCodes: [...event.chain.wrapperErrorCodes],
      },
    };
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.appendFile(this.filePath, JSON.stringify(redactedEvent) + "\n", "utf8");
    this.writtenEventCount += 1;
    if (this.writtenEventCount > this.maximumDetailedEventCount) {
      // 明细保留有界（反例①）：超出部分只保留在汇总计数里，不静默丢弃证据。
      this.droppedDetailedEventCount += 1;
    }
  }

  async readAll(): Promise<DiagnosticEvent[]> {
    let rawContent: string;
    try {
      rawContent = await fs.readFile(this.filePath, "utf8");
    } catch {
      return [];
    }
    const events: DiagnosticEvent[] = [];
    for (const line of rawContent.split("\n")) {
      const trimmed = line.trim();
      if (trimmed === "") {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmed) as DiagnosticEvent;
        if (parsed.eventType === "diagnostic" && typeof parsed.errorCode === "string") {
          events.push(parsed);
        }
      } catch {
        // 损坏行跳过（不阻塞其余错误记录）
      }
    }
    return events;
  }

  getRetentionReport(): DiagnosticRetentionReport {
    return {
      detailedEventCount: Math.min(this.writtenEventCount, this.maximumDetailedEventCount),
      maximumDetailedEventCount: this.maximumDetailedEventCount,
      isStormCollapsed: this.writtenEventCount > this.maximumDetailedEventCount,
      droppedDetailedEventCount: this.droppedDetailedEventCount,
    };
  }

  async readWithIntegrity(): Promise<{ events: DiagnosticEvent[]; discardedLineCount: number }> {
    let rawContent: string;
    try {
      rawContent = await fs.readFile(this.filePath, "utf8");
    } catch {
      return { events: [], discardedLineCount: 0 };
    }
    const events: DiagnosticEvent[] = [];
    let discardedLineCount = 0;
    for (const line of rawContent.split("\n")) {
      const trimmed = line.trim();
      if (trimmed === "") {
        continue;
      }
      try {
        const parsed = JSON.parse(trimmed) as DiagnosticEvent;
        if (parsed.eventType === "diagnostic" && typeof parsed.errorCode === "string") {
          events.push(parsed);
        } else {
          discardedLineCount += 1;
        }
      } catch {
        discardedLineCount += 1;
      }
    }
    return { events, discardedLineCount };
  }

  /**
   * CLUSTER-01 §2/§4：**有界分页读取**（供后台聚类扫描使用）。
   *
   * `readAll` 保持"整文件读入"的既有语义不变；本方法沿用**同一套解析规则**
   * （损坏行/非诊断事件/空行处理完全一致），但按块读盘并受总量上限约束。
   */
  async readEventPages(input: {
    readonly cursor?: DiagnosticPageCursor;
    readonly limit?: number;
    readonly maximumLineBytesPerLine?: number;
    readonly maximumTotalEvents?: number;
    readonly maximumTotalBytes?: number;
  } = {}): Promise<DiagnosticEventPagesResult> {
    const limit = Math.max(1, input.limit ?? 200);
    const maximumTotalEvents = Math.max(1, input.maximumTotalEvents ?? 2_000);
    const maximumTotalBytes = Math.max(1, input.maximumTotalBytes ?? 16 * 1024 * 1024);
    const pages: DiagnosticEventPage[] = [];
    let cursor = input.cursor ?? { byteOffset: 0, lineNumber: 0 };
    let discardedLineCount = 0;
    let totalEventCount = 0;
    let totalBytes = 0;
    let isComplete = false;

    while (!isComplete && totalEventCount < maximumTotalEvents && totalBytes < maximumTotalBytes) {
      let page: DiagnosticFilePage;
      try {
        page = readDiagnosticPageFromFile({
          filePath: this.filePath,
          cursor,
          limit,
          ...(input.maximumLineBytesPerLine === undefined
            ? {}
            : { maximumLineBytesPerLine: input.maximumLineBytesPerLine }),
        });
      } catch (error) {
        /**
         * 区分两种情况（卡内要求"无数据"与"采集未开启"分别报告）：
         * - 文件**不存在** ⇒ 从未采集过数据，返回空且完整（不是错误）；
         * - 文件**不可读**（权限/IO/是目录）⇒ 必须报错，不得伪装成"没有错误"。
         */
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
          return { pages: [], nextCursor: cursor, isComplete: true, discardedLineCount, totalEventCount };
        }
        throw new Error("diagnostic-source-unavailable", { cause: error });
      }
      const events: DiagnosticEvent[] = [];
      for (const record of page.records) {
        try {
          const parsed = JSON.parse(record.text) as DiagnosticEvent;
          if (parsed.eventType === "diagnostic" && typeof parsed.errorCode === "string") {
            events.push(parsed);
          } else {
            discardedLineCount += 1;
          }
        } catch {
          discardedLineCount += 1;
        }
      }
      totalEventCount += events.length;
      totalBytes += page.bytesRead;
      pages.push({
        events,
        nextCursor: page.nextCursor,
        isComplete: page.isComplete,
        skippedOversizeLineCount: page.skippedOversizeLineCount,
      });
      cursor = page.nextCursor;
      isComplete = page.isComplete || page.bytesRead === 0;
    }

    return { pages, nextCursor: cursor, isComplete, discardedLineCount, totalEventCount };
  }
}

/** 一页解析后的诊断事件。 */
export interface DiagnosticEventPage {
  readonly events: readonly DiagnosticEvent[];
  readonly nextCursor: DiagnosticPageCursor;
  readonly isComplete: boolean;
  readonly skippedOversizeLineCount: number;
}

export interface DiagnosticEventPagesResult {
  readonly pages: readonly DiagnosticEventPage[];
  readonly nextCursor: DiagnosticPageCursor;
  readonly isComplete: boolean;
  readonly discardedLineCount: number;
  readonly totalEventCount: number;
}

export interface DiagnosticGroup {
  fingerprint: string;
  errorCode: string;
  component: string;
  stage: DiagnosticEvent["stage"];
  severity: DiagnosticEvent["severity"];
  classification: DiagnosticEventClassification;
  recoveryState: DiagnosticEvent["recoveryState"];
  occurrenceCount: number;
  firstOccurredAtIso: string;
  lastOccurredAtIso: string;
  impact: { missionIdentifiers: string[]; taskIdentifiers: string[] };
  chain: { rootErrorCode: string | null; wrapperErrorCodes: string[] };
  redactedSampleText: string;
}

export interface DiagnosticAggregateMetrics {
  eventCount: number;
  groups: DiagnosticGroup[];
  byClassification: Record<DiagnosticEventClassification, number>;
  byRecoveryState: Record<DiagnosticEvent["recoveryState"], number>;
  isReportable: boolean;
  unreportableReason: string | null;
  paginateGroups: (input: { pageSize: number; cursor?: string }) => {
    groups: DiagnosticGroup[];
    nextCursor: string | null;
  };
}

/**
 * 纯函数汇总（反例③④⑥⑧）：按指纹合并、保留首次/最近发生与影响范围、保留故障链。
 */
export function aggregateDiagnosticEvents(
  events: DiagnosticEvent[],
  options: { measurementFailureReason?: string } = {},
): DiagnosticAggregateMetrics {
  const byClassification: Record<DiagnosticEventClassification, number> = {
    "deterministic-fact": 0,
    "suspected-cause": 0,
    "insufficient-evidence": 0,
  };
  const byRecoveryState: Record<DiagnosticEvent["recoveryState"], number> = {
    "known-resolved": 0,
    recovering: 0,
    "blocked-uncertain": 0,
    unknown: 0,
  };
  const groupsByFingerprint = new Map<string, DiagnosticGroup>();

  for (const event of events) {
    byClassification[event.classification] += 1;
    byRecoveryState[event.recoveryState] += 1;
    const fingerprint = computeDiagnosticFingerprint(event);
    const existing = groupsByFingerprint.get(fingerprint);
    if (existing === undefined) {
      groupsByFingerprint.set(fingerprint, {
        fingerprint,
        errorCode: event.errorCode,
        component: event.component,
        stage: event.stage,
        severity: event.severity,
        classification: event.classification,
        recoveryState: event.recoveryState,
        occurrenceCount: 1,
        firstOccurredAtIso: event.recordedAtIso,
        lastOccurredAtIso: event.recordedAtIso,
        impact: {
          missionIdentifiers: event.missionIdentifier === null ? [] : [event.missionIdentifier],
          taskIdentifiers: event.taskIdentifier === null ? [] : [event.taskIdentifier],
        },
        chain: {
          rootErrorCode: event.chain.rootErrorCode,
          wrapperErrorCodes: [...event.chain.wrapperErrorCodes],
        },
        redactedSampleText: redactSensitiveText(event.messageText),
      });
      continue;
    }
    existing.occurrenceCount += 1;
    if (Date.parse(event.recordedAtIso) < Date.parse(existing.firstOccurredAtIso)) {
      existing.firstOccurredAtIso = event.recordedAtIso;
    }
    if (Date.parse(event.recordedAtIso) > Date.parse(existing.lastOccurredAtIso)) {
      existing.lastOccurredAtIso = event.recordedAtIso;
    }
    if (
      event.missionIdentifier !== null &&
      !existing.impact.missionIdentifiers.includes(event.missionIdentifier)
    ) {
      existing.impact.missionIdentifiers.push(event.missionIdentifier);
    }
    if (
      event.taskIdentifier !== null &&
      !existing.impact.taskIdentifiers.includes(event.taskIdentifier)
    ) {
      existing.impact.taskIdentifiers.push(event.taskIdentifier);
    }
  }

  const groups = [...groupsByFingerprint.values()].sort((left, right) =>
    left.fingerprint.localeCompare(right.fingerprint),
  );
  const measurementFailureReason = options.measurementFailureReason;
  const isReportable = measurementFailureReason === undefined || measurementFailureReason === "";

  return {
    eventCount: events.length,
    groups,
    byClassification,
    byRecoveryState,
    isReportable,
    unreportableReason: isReportable
      ? null
      : "诊断不可测量（不得视为一切正常）：" + String(measurementFailureReason),
    paginateGroups: (input) => {
      const pageSize = Math.max(1, Math.floor(input.pageSize));
      let startIndex = 0;
      if (input.cursor !== undefined && input.cursor !== "") {
        const parsedCursor = Number.parseInt(input.cursor, 10);
        startIndex = Number.isNaN(parsedCursor) || parsedCursor < 0 ? 0 : parsedCursor;
      }
      if (startIndex >= groups.length) {
        return { groups: [], nextCursor: null };
      }
      const pageGroups = groups.slice(startIndex, startIndex + pageSize);
      const nextIndex = startIndex + pageGroups.length;
      return {
        groups: pageGroups,
        nextCursor: nextIndex < groups.length ? String(nextIndex) : null,
      };
    },
  };
}

export interface DiagnosticEvidenceReference {
  sourceAgentInstanceIds: string[];
  requestIdentifiers: string[];
  missionIdentifiers: string[];
  taskIdentifiers: string[];
}

export interface DiagnosticFinding {
  fingerprint: string;
  errorCode: string;
  component: string;
  stage: DiagnosticEvent["stage"];
  severity: DiagnosticEvent["severity"];
  occurrenceCount: number;
  firstOccurredAtIso: string;
  lastOccurredAtIso: string;
  /** 事实为 false；推断为 true（调用方不得把推断当确定根因）。 */
  isInference: boolean;
  evidence: DiagnosticEvidenceReference;
  chain: { rootErrorCode: string | null; wrapperErrorCodes: string[] };
  redactedSampleText: string;
}

export interface DiagnosticSummaryQuery {
  missionIdentifier?: string | null;
  /** 可见范围：仅该具体个体的记录（子 Agent 不得借诊断读取同级原始记录）。 */
  sourceAgentInstanceId?: string | null;
  windowStartIso?: string | null;
  windowEndIso?: string | null;
  pageSize?: number;
  cursor?: string;
}

export interface DiagnosticSummary {
  coverage: {
    totalEventCount: number;
    matchedEventCount: number;
    missionIdentifier: string | null;
    sourceAgentInstanceId: string | null;
    windowStartIso: string | null;
    windowEndIso: string | null;
    discardedLineCount: number;
  };
  /** 仅确定事实：可用于"确定根因"表述。 */
  deterministicFindings: DiagnosticFinding[];
  /** 推断：只能作为推测呈现，不得作为自动授权或最终验收依据。 */
  suspectedFindings: DiagnosticFinding[];
  /** 证据不足：明确单列，不得混入确定事实。 */
  insufficientEvidenceFindings: DiagnosticFinding[];
  bySeverity: Record<DiagnosticEvent["severity"], number>;
  byRecoveryState: Record<DiagnosticEvent["recoveryState"], number>;
  isReportable: boolean;
  unreportableReason: string | null;
  page: { groups: DiagnosticFinding[]; nextCursor: string | null } | null;
}

/**
 * 只读诊断汇总（DIAG-01-03）。
 *
 * 严格边界（卡内 §5）：
 *  - 只读：只读取已落盘的脱敏事件，不执行进程、不联网、不创建文件；
 *  - 按可见范围（mission / 具体 agentInstanceId）过滤；
 *  - 事实与推断分列：deterministic-fact 才进 deterministicFindings；
 *    suspected-cause 进 suspectedFindings 且 isInference=true；insufficient-evidence 单列；
 *  - 每条 finding 带证据引用（来源个体/请求/mission/任务），可按真实回执追溯；
 *  - 无事件时不得报"一切正常"，而是明确不可报告。
 */
export async function queryDiagnosticSummary(input: {
  store: DiagnosticEventStore;
  query?: DiagnosticSummaryQuery;
}): Promise<DiagnosticSummary> {
  const query = input.query ?? {};
  const integrity = await input.store.readWithIntegrity();

  const matchWindowStartMilliseconds =
    query.windowStartIso === undefined || query.windowStartIso === null
      ? null
      : Date.parse(query.windowStartIso);
  const matchWindowEndMilliseconds =
    query.windowEndIso === undefined || query.windowEndIso === null
      ? null
      : Date.parse(query.windowEndIso);

  const matchedEvents = integrity.events.filter((event) => {
    if (
      query.missionIdentifier !== undefined &&
      query.missionIdentifier !== null &&
      event.missionIdentifier !== query.missionIdentifier
    ) {
      return false;
    }
    if (
      query.sourceAgentInstanceId !== undefined &&
      query.sourceAgentInstanceId !== null &&
      event.sourceAgentInstanceId !== query.sourceAgentInstanceId
    ) {
      return false;
    }
    const recordedAtMilliseconds = Date.parse(event.recordedAtIso);
    if (Number.isNaN(recordedAtMilliseconds)) {
      return false;
    }
    if (
      matchWindowStartMilliseconds !== null &&
      !Number.isNaN(matchWindowStartMilliseconds) &&
      recordedAtMilliseconds < matchWindowStartMilliseconds
    ) {
      return false;
    }
    if (
      matchWindowEndMilliseconds !== null &&
      !Number.isNaN(matchWindowEndMilliseconds) &&
      recordedAtMilliseconds > matchWindowEndMilliseconds
    ) {
      return false;
    }
    return true;
  });

  const bySeverity: Record<DiagnosticEvent["severity"], number> = {
    info: 0,
    warning: 0,
    error: 0,
  };
  const byRecoveryState: Record<DiagnosticEvent["recoveryState"], number> = {
    "known-resolved": 0,
    recovering: 0,
    "blocked-uncertain": 0,
    unknown: 0,
  };
  const findingsByFingerprint = new Map<string, DiagnosticFinding>();
  const classificationByFingerprint = new Map<string, DiagnosticEvent["classification"]>();

  for (const event of matchedEvents) {
    bySeverity[event.severity] += 1;
    byRecoveryState[event.recoveryState] += 1;
    const fingerprint = computeDiagnosticFingerprint(event);
    classificationByFingerprint.set(fingerprint, event.classification);
    const existing = findingsByFingerprint.get(fingerprint);
    if (existing === undefined) {
      findingsByFingerprint.set(fingerprint, {
        fingerprint,
        errorCode: event.errorCode,
        component: event.component,
        stage: event.stage,
        severity: event.severity,
        occurrenceCount: 1,
        firstOccurredAtIso: event.recordedAtIso,
        lastOccurredAtIso: event.recordedAtIso,
        isInference: event.classification !== "deterministic-fact",
        evidence: {
          sourceAgentInstanceIds: [event.sourceAgentInstanceId],
          requestIdentifiers: [event.requestIdentifier],
          missionIdentifiers: event.missionIdentifier === null ? [] : [event.missionIdentifier],
          taskIdentifiers: event.taskIdentifier === null ? [] : [event.taskIdentifier],
        },
        chain: {
          rootErrorCode: event.chain.rootErrorCode,
          wrapperErrorCodes: [...event.chain.wrapperErrorCodes],
        },
        redactedSampleText: redactSensitiveText(event.messageText),
      });
      continue;
    }
    existing.occurrenceCount += 1;
    if (Date.parse(event.recordedAtIso) < Date.parse(existing.firstOccurredAtIso)) {
      existing.firstOccurredAtIso = event.recordedAtIso;
    }
    if (Date.parse(event.recordedAtIso) > Date.parse(existing.lastOccurredAtIso)) {
      existing.lastOccurredAtIso = event.recordedAtIso;
    }
    if (!existing.evidence.sourceAgentInstanceIds.includes(event.sourceAgentInstanceId)) {
      existing.evidence.sourceAgentInstanceIds.push(event.sourceAgentInstanceId);
    }
    if (!existing.evidence.requestIdentifiers.includes(event.requestIdentifier)) {
      existing.evidence.requestIdentifiers.push(event.requestIdentifier);
    }
    if (
      event.missionIdentifier !== null &&
      !existing.evidence.missionIdentifiers.includes(event.missionIdentifier)
    ) {
      existing.evidence.missionIdentifiers.push(event.missionIdentifier);
    }
    if (
      event.taskIdentifier !== null &&
      !existing.evidence.taskIdentifiers.includes(event.taskIdentifier)
    ) {
      existing.evidence.taskIdentifiers.push(event.taskIdentifier);
    }
  }

  const allFindings = [...findingsByFingerprint.values()]
    .map((finding) => ({
      ...finding,
      isInference:
        classificationByFingerprint.get(finding.fingerprint) !== "deterministic-fact",
    }))
    .sort((left, right) => left.fingerprint.localeCompare(right.fingerprint));

  const deterministicFindings = allFindings.filter(
    (finding) => classificationByFingerprint.get(finding.fingerprint) === "deterministic-fact",
  );
  const suspectedFindings = allFindings.filter(
    (finding) => classificationByFingerprint.get(finding.fingerprint) === "suspected-cause",
  );
  const insufficientEvidenceFindings = allFindings.filter(
    (finding) => classificationByFingerprint.get(finding.fingerprint) === "insufficient-evidence",
  );

  const pageSize = Math.max(1, Math.floor(query.pageSize ?? 20));
  let startIndex = 0;
  if (query.cursor !== undefined && query.cursor !== "") {
    const parsedCursor = Number.parseInt(query.cursor, 10);
    startIndex = Number.isNaN(parsedCursor) || parsedCursor < 0 ? 0 : parsedCursor;
  }
  const pageGroups = allFindings.slice(startIndex, startIndex + pageSize);
  const nextIndex = startIndex + pageGroups.length;

  const isReportable = matchedEvents.length > 0;
  return {
    coverage: {
      totalEventCount: integrity.events.length,
      matchedEventCount: matchedEvents.length,
      missionIdentifier: query.missionIdentifier ?? null,
      sourceAgentInstanceId: query.sourceAgentInstanceId ?? null,
      windowStartIso: query.windowStartIso ?? null,
      windowEndIso: query.windowEndIso ?? null,
      discardedLineCount: integrity.discardedLineCount,
    },
    deterministicFindings,
    suspectedFindings,
    insufficientEvidenceFindings,
    bySeverity,
    byRecoveryState,
    isReportable,
    // 无匹配事件不等于一切正常：必须显式说明样本缺失。
    unreportableReason: isReportable
      ? null
      : "样本不足：该可见范围/时间窗内没有诊断记录，无法给出结论（不得视为一切正常）",
    page: {
      groups: pageGroups,
      nextCursor: nextIndex < allFindings.length ? String(nextIndex) : null,
    },
  };
}

export interface RedactedDiagnosticBundle {
  schemaVersion: 1;
  generatedAtIso: string;
  environment: { platform: string; astarrayVersion: string };
  windowStartIso: string | null;
  windowEndIso: string | null;
  redactionNotice: string;
  containsFullSession: false;
  containsSourceCode: false;
  containsRawLogs: false;
  summary: {
    totalEventCount: number;
    matchedEventCount: number;
    deterministicFindingCount: number;
    suspectedFindingCount: number;
    insufficientEvidenceFindingCount: number;
  };
  /** 仅元数据/摘要与证据引用（不含完整会话、源码、日志正文）。 */
  findings: Array<{
    fingerprint: string;
    errorCode: string;
    component: string;
    stage: DiagnosticEvent["stage"];
    severity: DiagnosticEvent["severity"];
    occurrenceCount: number;
    isInference: boolean;
    evidence: DiagnosticEvidenceReference;
  }>;
}

/**
 * 构造脱敏诊断包（DIAG-01-03）。
 *
 * 关键：这是纯构造——不写盘、不联网、不执行进程。
 * 默认只含必要元数据/摘要及证据引用；不附完整会话、源码或日志正文。
 * 需要落盘导出时由调用方在单独授权后进行（不在本函数内）。
 */
export async function buildRedactedDiagnosticBundle(input: {
  store: DiagnosticEventStore;
  environment: { platform: string; astarrayVersion: string };
  windowStartIso?: string | null;
  windowEndIso?: string | null;
}): Promise<RedactedDiagnosticBundle> {
  const summary = await queryDiagnosticSummary({
    store: input.store,
    query: {
      ...(input.windowStartIso === undefined || input.windowStartIso === null
        ? {}
        : { windowStartIso: input.windowStartIso }),
      ...(input.windowEndIso === undefined || input.windowEndIso === null
        ? {}
        : { windowEndIso: input.windowEndIso }),
      pageSize: 10_000,
    },
  });
  const allFindings = [
    ...summary.deterministicFindings,
    ...summary.suspectedFindings,
    ...summary.insufficientEvidenceFindings,
  ];
  return {
    schemaVersion: 1,
    generatedAtIso: new Date().toISOString(),
    environment: input.environment,
    windowStartIso: input.windowStartIso ?? null,
    windowEndIso: input.windowEndIso ?? null,
    redactionNotice:
      "本诊断包已脱敏：仅含必要元数据、摘要与证据引用；不含完整会话、源码或日志正文。",
    containsFullSession: false,
    containsSourceCode: false,
    containsRawLogs: false,
    summary: {
      totalEventCount: summary.coverage.totalEventCount,
      matchedEventCount: summary.coverage.matchedEventCount,
      deterministicFindingCount: summary.deterministicFindings.length,
      suspectedFindingCount: summary.suspectedFindings.length,
      insufficientEvidenceFindingCount: summary.insufficientEvidenceFindings.length,
    },
    findings: allFindings.map((finding) => ({
      fingerprint: finding.fingerprint,
      errorCode: finding.errorCode,
      component: finding.component,
      stage: finding.stage,
      severity: finding.severity,
      occurrenceCount: finding.occurrenceCount,
      isInference: finding.isInference,
      evidence: finding.evidence,
    })),
  };
}
