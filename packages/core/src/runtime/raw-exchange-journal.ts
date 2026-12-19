/**
 * 开发者工具：**原始请求 / 原始返回**的进程内采集端口（astarray-dev 第一功能）。
 *
 * 与 `provider-egress-scan`、`prompt-scan-journal` 同一纪律：
 * - **不阻断业务**：采集失败、没有接收方、写盘失败都不能改变请求结果；
 * - **只在装配层接线**（`public-sdk` 决定状态目录与落盘位置），运行时只上报事实；
 * - **不采集请求头**：`Authorization` / `x-api-key` 属于协议要求，绝不进入记录；
 * - 正文按用户要求**原样**保留（system 提示词、工具结果、模型输出），
 *   这是本机诊断数据，落盘位置与保留策略由接收方负责。
 *
 * 关闭方式：`ASTARRAY_RAW_EXCHANGE_LOG=0`（装配层不安装接收方，运行时不累积）。
 */
import { randomUUID } from "node:crypto";

/** 单次请求的原始返回（流式内容在运行时聚合后上报）。 */
export interface RawExchangeResponse {
  /** 模型正文增量拼起来的原文（不含被丢弃的 SSE 包装）。 */
  readonly text: string;
  /** 思考 / reasoning 增量原文（Provider 支持时；不支持则为空串）。 */
  readonly reasoningText: string;
  /** 工具调用（按模型声明顺序；参数为模型给出的原始 JSON 文本）。 */
  readonly toolCalls: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly argumentsJson: string;
  }>;
  /** Provider 给出的结束原因（缺省 null）。 */
  readonly finishReason: string | null;
  /** Provider 权威 usage（没有则为 null；不得用本地估算替代）。 */
  readonly usage: {
    readonly inputTokenCount: number | null;
    readonly outputTokenCount: number | null;
    readonly cachedInputTokenCount: number | null;
  };
}

/** 一次请求的最终结果分类（只描述结果，不推断原因）。 */
export type RawExchangeOutcome =
  | "success"
  | "tool-calls"
  | "cancelled"
  | "error";

/** 一条原始请求/返回记录（JSONL 的一行）。 */
export interface RawExchangeRecord {
  readonly schemaVersion: 1;
  /** 记录标识（UI 用作稳定 key）。 */
  readonly exchangeIdentifier: string;
  /** 运行时生成的请求标识（与用量账目、生命周期事实同源）。 */
  readonly requestIdentifier: string;
  readonly missionIdentifier: string | null;
  readonly agentInstanceIdentifier: string;
  readonly providerIdentifier: string;
  readonly modelIdentifier: string;
  readonly startedAtIso: string;
  readonly completedAtIso: string;
  readonly durationMilliseconds: number;
  readonly outcome: RawExchangeOutcome;
  /** 实际发送的请求体（已序列化 JSON；不含请求头/凭据）。 */
  readonly requestBodyJson: string;
  readonly response: RawExchangeResponse;
  readonly error: {
    readonly code: string | null;
    readonly message: string;
  } | null;
}

/** 落盘接收方（缺省不安装）。 */
export type RawExchangeSink = (record: RawExchangeRecord) => void;

/**
 * STREAM-01（2026-12-19）：**进行中**请求的进程内在-flight 登记表。
 *
 * GUI 气泡需要「流式渐进显示」——模型正文还没生成完时，先把已有片段摆上屏。
 * 落盘采集（sink）由 `ASTARRAY_RAW_EXCHANGE_LOG` 控制；本登记表**始终维护**，
 * 因为它只存活于单次请求期间（`recordOnce` 在任何结局下都会移除条目），
 * 内存占用以一次请求为界，不会跨请求累积。
 *
 * 纪律与 sink 相同：只读查询、绝不阻断业务；查询方拿到的是快照副本。
 */
export interface InFlightRawExchange {
  readonly requestIdentifier: string;
  readonly missionIdentifier: string | null;
  readonly agentInstanceIdentifier: string;
  readonly startedAtIso: string;
  /** 已收到的正文增量（随流追加）。 */
  text: string;
  /** 已收到的思考增量（随流追加）。 */
  reasoningText: string;
}

const inFlightRawExchanges = new Map<string, InFlightRawExchange>();

/**
 * 查询当前进行中的请求（可按 mission 过滤）。返回**快照副本**，
 * 调用方改动返回值不影响登记表。
 */
export function listInFlightRawExchanges(
  missionIdentifier?: string,
): InFlightRawExchange[] {
  const entries: InFlightRawExchange[] = [];
  for (const entry of inFlightRawExchanges.values()) {
    if (missionIdentifier !== undefined && entry.missionIdentifier !== missionIdentifier) {
      continue;
    }
    entries.push({ ...entry });
  }
  return entries;
}

let rawExchangeSink: RawExchangeSink | null = null;

/** 安装/移除接收方（传 null 关闭采集）。 */
export function setRawExchangeSink(sink: RawExchangeSink | null): void {
  rawExchangeSink = sink;
}

/**
 * 当前是否采集（落盘）。
 *
 * 运行时在 `run()` 开头调用一次。关闭只影响**落盘**：进行中的正文仍累积在
 * in-flight 登记表里供流式气泡读取（请求结束即移除，不跨请求占用内存）。
 */
export function isRawExchangeCaptureEnabled(): boolean {
  return rawExchangeSink !== null;
}

/** 从任意异常提取稳定错误码（非 DomainError 只留消息，不伪造错误码）。 */
export function describeRawExchangeError(error: unknown): {
  readonly code: string | null;
  readonly message: string;
} {
  if (typeof error === "object" && error !== null) {
    const candidate = error as { errorCode?: unknown; message?: unknown };
    const code = typeof candidate.errorCode === "string" ? candidate.errorCode : null;
    const message =
      typeof candidate.message === "string" ? candidate.message : String(error);
    return { code, message };
  }
  return { code: null, message: String(error) };
}

/**
 * 上报一条记录（同步、尽力而为）。
 *
 * 接收方（`RawExchangeStore`）自己排队写盘；这里不等待 IO，也不让任何异常冒泡。
 */
export function recordRawExchange(input: {
  readonly requestIdentifier: string;
  readonly missionIdentifier: string | null;
  readonly agentInstanceIdentifier: string;
  readonly providerIdentifier: string;
  readonly modelIdentifier: string;
  readonly startedAtIso: string;
  readonly requestBodyJson: string;
  readonly outcome: RawExchangeOutcome;
  readonly response: RawExchangeResponse;
  readonly error: { readonly code: string | null; readonly message: string } | null;
}): void {
  const sink = rawExchangeSink;
  if (sink === null) {
    return;
  }
  const completedAtMilliseconds = Date.now();
  const startedAtMilliseconds = Date.parse(input.startedAtIso);
  const record: RawExchangeRecord = {
    schemaVersion: 1,
    exchangeIdentifier: "raw-exchange:" + randomUUID(),
    requestIdentifier: input.requestIdentifier,
    missionIdentifier: input.missionIdentifier,
    agentInstanceIdentifier: input.agentInstanceIdentifier,
    providerIdentifier: input.providerIdentifier,
    modelIdentifier: input.modelIdentifier,
    startedAtIso: input.startedAtIso,
    completedAtIso: new Date(completedAtMilliseconds).toISOString(),
    durationMilliseconds: Number.isNaN(startedAtMilliseconds)
      ? 0
      : Math.max(0, completedAtMilliseconds - startedAtMilliseconds),
    outcome: input.outcome,
    requestBodyJson: input.requestBodyJson,
    response: input.response,
    error: input.error,
  };
  try {
    sink(record);
  } catch {
    // 采集失败不得阻塞模型请求。
  }
}

/**
 * 单次请求的采集聚合器（运行时共享）。
 *
 * 把"是否开启 / 正文累积 / 结局与错误 / 幂等上报"收进一处，两个 Provider 适配器
 * 只喂增量与结局，不再各自复制一套脚手架（2026-12-11：两侧曾各维护约 50 行
 * 近乎相同的代码，已出现错误口径不一致的漂移）。
 *
 * 纪律与 `recordRawExchange` 相同：任何采集失败都不改变请求结果；关闭采集时
 * 只是不落盘（in-flight 登记表仍维护，供流式气泡读取）。缺省结局为 `success`——
 * 未显式标记的收尾路径（如消费方提前中断生成器）按成功上报，与既有实现一致。
 */
export interface RawExchangeRecorder {
  /** 当前是否采集（供调用方跳过昂贵的参数转换等准备工作）。 */
  readonly isEnabled: boolean;
  /** 追加正文增量（流式 text delta）。 */
  appendTextDelta(deltaText: string): void;
  /** 追加思考增量（reasoning/thinking delta）。 */
  appendReasoningDelta(deltaText: string): void;
  /** 标记结局（cancelled / tool-calls；error 请走 captureError）。 */
  setOutcome(outcome: RawExchangeOutcome): void;
  /** 记录最终抛出的错误（自动把结局置为 error；只提取 code/message，不伪造）。 */
  captureError(error: unknown): void;
  /**
   * 结束时上报一次（幂等；成功/取消/失败任何路径都应在 finally 里调用）。
   * 工具调用与 usage 由运行时以最终聚合值传入。
   */
  recordOnce(final: {
    readonly finishReason: string | null;
    readonly toolCalls: ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly argumentsJson: string;
    }>;
    readonly usage: {
      readonly inputTokenCount: number | null;
      readonly outputTokenCount: number | null;
      readonly cachedInputTokenCount: number | null;
    };
  }): void;
}

/** 创建一次请求的采集聚合器；`run()` 开头调用一次。 */
export function createRawExchangeRecorder(input: {
  readonly requestIdentifier: string;
  readonly missionIdentifier: string | null;
  readonly agentInstanceIdentifier: string;
  readonly providerIdentifier: string;
  readonly modelIdentifier: string;
  readonly requestBodyJson: string;
}): RawExchangeRecorder {
  const isEnabled = isRawExchangeCaptureEnabled();
  const startedAtIso = new Date().toISOString();
  /**
   * STREAM-01：正文累积**始终进行**（in-flight 表是流式气泡的数据源）；
   * 是否落盘仍只看 isEnabled —— 关闭采集只是不写盘，不影响进行中的可观测性。
   */
  const inFlight: InFlightRawExchange = {
    requestIdentifier: input.requestIdentifier,
    missionIdentifier: input.missionIdentifier,
    agentInstanceIdentifier: input.agentInstanceIdentifier,
    startedAtIso,
    text: "",
    reasoningText: "",
  };
  inFlightRawExchanges.set(input.requestIdentifier, inFlight);
  let outcome: RawExchangeOutcome = "success";
  let error: { code: string | null; message: string } | null = null;
  let hasRecorded = false;
  return {
    isEnabled,
    appendTextDelta(deltaText) {
      inFlight.text += deltaText;
    },
    appendReasoningDelta(deltaText) {
      inFlight.reasoningText += deltaText;
    },
    setOutcome(nextOutcome) {
      outcome = nextOutcome;
    },
    captureError(caught) {
      if (!isEnabled) {
        return;
      }
      outcome = "error";
      error = describeRawExchangeError(caught);
    },
    recordOnce(final) {
      /** 任何结局都先摘表：请求已结束，进行中文本不再有效。 */
      inFlightRawExchanges.delete(input.requestIdentifier);
      if (!isEnabled || hasRecorded) {
        return;
      }
      hasRecorded = true;
      recordRawExchange({
        requestIdentifier: input.requestIdentifier,
        missionIdentifier: input.missionIdentifier,
        agentInstanceIdentifier: input.agentInstanceIdentifier,
        providerIdentifier: input.providerIdentifier,
        modelIdentifier: input.modelIdentifier,
        startedAtIso,
        requestBodyJson: input.requestBodyJson,
        outcome,
        response: {
          text: inFlight.text,
          reasoningText: inFlight.reasoningText,
          toolCalls: final.toolCalls,
          finishReason: final.finishReason,
          usage: final.usage,
        },
        error,
      });
    },
  };
}
