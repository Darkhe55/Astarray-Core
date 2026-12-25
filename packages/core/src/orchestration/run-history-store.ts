/**
 * HISTORY-01-02（最小历史持久化）：**运行历史数据层**（2026-10-18 第 36 轮）。
 *
 * 依据 `docs/tasks/HISTORY01_LOCAL_RUN_HISTORY_AND_RESUME_VIEW_TASK_CARD.md` §2/§3/§7：
 * - 必须能回溯：**工具调用**、**失败调用（含原因）**、模型说明、**恢复分界**；
 * - resume 追加新段并标出分界，**不覆盖**旧事件；
 * - 重复事件**去重**（幂等）；
 * - 坏日志**如实报错**，不得伪造完整。
 *
 * 只做数据层：不做视图、不做虚拟列表（那属 03）。
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { redactSensitiveText } from "./diagnostic-event-store.js";
import { stripInternalCompletionMarkers } from "../core/completion-protocol.js";

import { writeAtomicJson } from "../infra/atomic-json.js";

/**
 * 事件种类（覆盖卡内 §2 要求的最小集合）。
 *
 * 2026-12-14（用户裁决）：`checkpoint` / `resume-boundary` **正式退役**——
 * 从未有写入方（HISTORY-01 卡如实记录的采集面缺口），恢复可见性已由
 * continuation 断点卡（会话内续接）与 recovery-checkpoint（机器对账）覆盖。
 * 两个成员仅**为读取旧文件保留**（含下方的 resume 开段语义与视图层标签/计数，
 * 属兼容代码而非死代码）；不再新增任何写入方，也不把 recovery 事实镜像进来。
 */
export type RunHistoryEventKind =
  | "tool-call"
  | "tool-failure"
  | "model-note"
  | "reasoning-note"
  /** @deprecated 只为读取旧文件保留；不再产生新事件（2026-12-14 退役）。 */
  | "checkpoint"
  /** @deprecated 只为读取旧文件保留；不再产生新事件（2026-12-14 退役）。 */
  | "resume-boundary";

/** 一条历史事件（`payloadJson` 已序列化，避免存任意对象）。 */
export interface RunHistoryEvent {
  /** 去重键（同一事件重复写入只保留一条）。 */
  readonly eventIdentifier: string;
  readonly kind: RunHistoryEventKind;
  readonly recordedAtIso: string;
  readonly payloadJson: string;
}

/** 一个运行段（每次 resume 开启新段）。 */
export interface RunHistorySegment {
  readonly segmentRevision: number;
  readonly startedAtIso: string;
  readonly events: RunHistoryEvent[];
}

/** 一份运行历史文档。 */
export interface RunHistoryDocument {
  readonly schemaVersion: 1;
  readonly missionIdentifier: string;
  readonly segments: RunHistorySegment[];
}

/** 读取结论。 */
export type RunHistoryReadOutcome =
  | { readonly kind: "absent"; readonly reason: string }
  | { readonly kind: "invalid"; readonly reason: string }
  | { readonly kind: "valid"; readonly document: RunHistoryDocument };

/** 追加结论。 */
export interface RunHistoryAppendOutcome {
  /** 是否真的写入了（重复事件 ⇒ false）。 */
  readonly wasAppended: boolean;
  readonly segmentRevision: number;
  readonly reason: string;
}

/**
 * 运行历史文件的**唯一**路径规则。
 *
 * 为什么不写在类里：只读视图层（`run-history-view.ts`）与 CLI 都要读同一个文件，
 * 路径规则若各写一份就会漂移（一处改 sanitize、另一处忘了改 ⇒ 读不到自己的历史）。
 */
export function resolveRunHistoryFilePath(
  baseDirectory: string,
  missionIdentifier: string,
): string {
  const sanitized = missionIdentifier.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 96);
  const fileNameBase = sanitized === "" ? "unnamed" : sanitized;
  return path.join(baseDirectory, "run-history", `${fileNameBase}.json`);
}

/** 运行历史存储（每 mission 一份文件；写盘走白名单原子写）。 */
export class RunHistoryStore {
  private readonly baseDirectory: string;

  constructor(options: { readonly baseDirectory: string }) {
    this.baseDirectory = options.baseDirectory;
  }

  private filePath(missionIdentifier: string): string {
    return resolveRunHistoryFilePath(this.baseDirectory, missionIdentifier);
  }

  private get rootDirectory(): string {
    return path.join(this.baseDirectory, "run-history");
  }

  /**
   * 读取；文件不存在 ⇒ absent；坏 JSON 或结构非法 ⇒ invalid（**不伪造完整**）。
   * 磁盘 run-history 文件永远保留原文；默认在返回的读取视图里剥离 model-note 用户文本中的内部完成标记
   * （供 GUI 回复升格对账直接消费为干净气泡）；需要原文读取视图时传 preserveProtocolMarkers: true。
   */
  async read(
    missionIdentifier: string,
    options?: { readonly preserveProtocolMarkers?: boolean },
  ): Promise<RunHistoryReadOutcome> {
    let rawContent: string;
    try {
      rawContent = await fs.readFile(this.filePath(missionIdentifier), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { kind: "absent", reason: "该 mission 没有运行历史文件。" };
      }
      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent);
    } catch {
      return { kind: "invalid", reason: "运行历史文件不是合法 JSON；按损坏处理，不伪称完整。" };
    }

    const validated = validateRunHistoryDocument(parsed);
    if (validated.kind === "invalid") return validated;
    if (validated.document.missionIdentifier !== missionIdentifier) {
      return { kind: "invalid", reason: "运行历史所属 mission 与请求不一致。" };
    }
    if (options?.preserveProtocolMarkers === true) return validated;
    let changedAny = false;
    const segments = validated.document.segments.map((segment) => ({
      ...segment,
      events: segment.events.map((event) => {
        if (event.kind !== "model-note") return event;
        try {
          const payload = JSON.parse(event.payloadJson) as Record<string, unknown>;
          if (typeof payload["text"] !== "string") return event;
          const stripped = stripInternalCompletionMarkers(payload["text"] as string);
          if (stripped === payload["text"]) return event;
          changedAny = true;
          return {
            ...event,
            payloadJson: JSON.stringify({ ...payload, text: stripped }),
          };
        } catch {
          return event;
        }
      }),
    }));
    if (!changedAny) return validated;
    return {
      kind: "valid",
      document: { ...validated.document, segments },
    };
  }

  /**
   * 写入串行链（每 mission 一条）。
   *
   * 2026-12-19（真实运行实测缺陷）：`appendEvent` 是读-改-写，而调用方多为
   * fire-and-forget（`void store.appendEvent(...)`，如 worker 的 reasoning-note /
   * model-note 背靠背写入）⇒ 两次写入并发各自读到**同一个旧版本**，
   * 后写覆盖先写 ⇒ 历史丢事件（实测 model-note 整段丢失）。
   * 这里把**同一 mission** 的追加串成链：下一次追加必定读到上一次落盘后的版本。
   * 链上错误被吸收（tail 恒 resolve），拒绝/异常仍通过本次返回值如实传出。
   */
  private readonly appendChainByMission = new Map<string, Promise<void>>();

  /**
   * 追加一条事件。
   *
   * - 同一 `eventIdentifier` 已存在 ⇒ **不重复写入**（幂等）；
   * - `resume-boundary` ⇒ **开启新段**（旧段与旧事件原样保留）；
   * - 其余事件追加到**最后一段**；没有段时自动开第 1 段。
   * - 同一 mission 的并发追加**按调用顺序串行执行**（见 `appendChainByMission`）。
   */
  async appendEvent(input: {
    readonly missionIdentifier: string;
    readonly event: RunHistoryEvent;
  }): Promise<RunHistoryAppendOutcome> {
    const previous =
      this.appendChainByMission.get(input.missionIdentifier) ?? Promise.resolve();
    const chained = previous.then(() => this.appendEventSerialized(input));
    const tail: Promise<void> = chained.then(
      () => undefined,
      () => undefined,
    );
    this.appendChainByMission.set(input.missionIdentifier, tail);
    /** 链尾沉降后自清，避免 map 随 mission 数无限增长；有新写入时尾部已换 ⇒ 保留。 */
    void tail.then(() => {
      if (this.appendChainByMission.get(input.missionIdentifier) === tail) {
        this.appendChainByMission.delete(input.missionIdentifier);
      }
    });
    return chained;
  }

  private async appendEventSerialized(input: {
    readonly missionIdentifier: string;
    readonly event: RunHistoryEvent;
  }): Promise<RunHistoryAppendOutcome> {
    /**
     * HISTORY-01（2026-11-09，卡内 §3）：**写入前脱敏**。
     *
     * 此前工具输出/失败原因**原样落盘**，脱敏只发生在展示层 —— 也就是
     * "先保存再在 UI 遮挡"，与卡内"不得只靠展示层遮挡"直接冲突：
     * 密钥会先进入历史文件，任何读文件的人（含后续导出）都能拿到。
     * 这里在**唯一写入漏斗**上统一脱敏，覆盖工具输出、失败原因、模型说明与控制事件。
     */
    const redactedEvent: RunHistoryEvent = {
      ...input.event,
      payloadJson: redactSensitiveText(input.event.payloadJson),
    };
    const current = await this.read(input.missionIdentifier);

    if (current.kind === "invalid") {
      // 坏文件不得被覆盖（否则等于销毁用户历史）
      return {
        wasAppended: false,
        segmentRevision: 0,
        reason:
          "运行历史文件已损坏；拒绝写入以免覆盖（请先按待恢复处理）。" + current.reason,
      };
    }

    const baseDocument: RunHistoryDocument =
      current.kind === "valid"
        ? current.document
        : {
            schemaVersion: 1,
            missionIdentifier: input.missionIdentifier,
            segments: [],
          };

    const isDuplicate = baseDocument.segments.some((segment) =>
      segment.events.some(
        (event) => event.eventIdentifier === input.event.eventIdentifier,
      ),
    );
    if (isDuplicate) {
      return {
        wasAppended: false,
        segmentRevision:
          baseDocument.segments[baseDocument.segments.length - 1]?.segmentRevision ?? 0,
        reason: "该事件已记录（按 eventIdentifier 去重），未重复写入。",
      };
    }

    const segments = baseDocument.segments.map((segment) => ({
      ...segment,
      events: [...segment.events],
    }));

    /** resume-boundary 已退役（2026-12-14）：开段语义仅为兼容旧文件/外部写入保留。 */
    if (input.event.kind === "resume-boundary" || segments.length === 0) {
      segments.push({
        segmentRevision: segments.length + 1,
        startedAtIso: input.event.recordedAtIso,
        events: [redactedEvent],
      });
    } else {
      const lastSegment = segments[segments.length - 1];
      if (lastSegment === undefined) throw new Error("不可能状态：段列表为空");
      lastSegment.events.push(redactedEvent);
    }

    const nextDocument: RunHistoryDocument = {
      schemaVersion: 1,
      missionIdentifier: baseDocument.missionIdentifier,
      segments,
    };

    await fs.mkdir(this.rootDirectory, { recursive: true });
    await writeAtomicJson(this.filePath(input.missionIdentifier), nextDocument);

    return {
      wasAppended: true,
      segmentRevision: segments[segments.length - 1]?.segmentRevision ?? 0,
      reason: "已写入运行历史。",
    };
  }
  /** 记录一次**成功**工具调用（去重键 = 工具名 + 输出内容哈希）。 */
  async recordToolCall(input: {
    readonly missionIdentifier: string;
    readonly toolName: string;
    readonly outputText: string;
    readonly argumentsJson?: string;
    readonly recordedAtIso?: string;
  }): Promise<RunHistoryAppendOutcome> {
    /** HISTORY-01 §3：去重摘要与参数同样先脱敏，保证摘要与落盘内容一致。 */
    const redactedOutputText = redactSensitiveText(input.outputText);
    const redactedArgs =
      input.argumentsJson === undefined ? undefined : redactSensitiveText(input.argumentsJson);
    const contentDigest = createHash("sha256")
      .update(redactedArgs === undefined ? redactedOutputText : redactedOutputText + "|" + redactedArgs)
      .digest("hex");
    return this.appendEvent({
      missionIdentifier: input.missionIdentifier,
      event: {
        eventIdentifier: "tool-call:" + input.toolName + ":" + contentDigest,
        kind: "tool-call",
        recordedAtIso: input.recordedAtIso ?? new Date().toISOString(),
        payloadJson: JSON.stringify({
          toolName: input.toolName,
          outputText: redactedOutputText,
          ...(redactedArgs === undefined ? {} : { argumentsJson: redactedArgs }),
        }),
      },
    });
  }

  /** 记录一次**失败**工具调用（保留失败原因）。 */
  async recordToolFailure(input: {
    readonly missionIdentifier: string;
    readonly toolName: string;
    readonly failureReason: string;
    readonly recordedAtIso?: string;
  }): Promise<RunHistoryAppendOutcome> {
    /** HISTORY-01 §3：失败原因同样先脱敏（它常带出命令与凭据片段）。 */
    const redactedFailureReason = redactSensitiveText(input.failureReason);
    const reasonDigest = createHash("sha256").update(redactedFailureReason).digest("hex");
    return this.appendEvent({
      missionIdentifier: input.missionIdentifier,
      event: {
        eventIdentifier: "tool-failure:" + input.toolName + ":" + reasonDigest,
        kind: "tool-failure",
        recordedAtIso: input.recordedAtIso ?? new Date().toISOString(),
        payloadJson: JSON.stringify({
          toolName: input.toolName,
          failureReason: redactedFailureReason,
        }),
      },
    });
  }
}

/**
 * 文档结构校验结论（**不比对**请求的 mission 标识 —— 见下方说明）。
 */
export type RunHistoryDocumentValidation =
  | { readonly kind: "invalid"; readonly reason: string }
  | { readonly kind: "valid"; readonly document: RunHistoryDocument };

/**
 * 只校验**文档结构**（不比对文件名/请求的 mission 标识）。
 *
 * 为什么单独暴露：枚举历史文件时，文件名是 `sanitize` 后的结果，
 * 可能与文档内自述的 `missionIdentifier` 不同（例如含空格/中文的标识）。
 * 此时**不得**把合法文档误判成损坏，也不能因为文件名对不上就丢掉真实标识。
 */
export function validateRunHistoryDocument(
  raw: unknown,
): RunHistoryDocumentValidation {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { kind: "invalid", reason: "运行历史不是对象。" };
  }
  const record = raw as Record<string, unknown>;
  if (record["schemaVersion"] !== 1) {
    return { kind: "invalid", reason: "不认识的运行历史版本；拒绝按 v1 解释。" };
  }
  if (typeof record["missionIdentifier"] !== "string") {
    return { kind: "invalid", reason: "运行历史缺少 missionIdentifier。" };
  }
  if (!Array.isArray(record["segments"])) {
    return { kind: "invalid", reason: "运行历史缺少 segments。" };
  }
  return { kind: "valid", document: raw as RunHistoryDocument };
}
