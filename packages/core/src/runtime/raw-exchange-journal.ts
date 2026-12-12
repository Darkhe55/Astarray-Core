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

let rawExchangeSink: RawExchangeSink | null = null;

/** 安装/移除接收方（传 null 关闭采集）。 */
export function setRawExchangeSink(sink: RawExchangeSink | null): void {
  rawExchangeSink = sink;
}

/**
 * 当前是否采集。
 *
 * 运行时在 `run()` 开头调用一次：关闭时**完全不累积正文**，避免无意义的内存占用。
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
 * 纪律与 `recordRawExchange` 相同：关闭时所有方法都是 no-op（**不累积正文**），
 * 任何采集失败都不改变请求结果。缺省结局为 `success`——未显式标记的收尾路径
 * （如消费方提前中断生成器）按成功上报，与既有实现一致。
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
  let text = "";
  let reasoningText = "";
  let outcome: RawExchangeOutcome = "success";
  let error: { code: string | null; message: string } | null = null;
  let hasRecorded = false;
  return {
    isEnabled,
    appendTextDelta(deltaText) {
      if (isEnabled) {
        text += deltaText;
      }
    },
    appendReasoningDelta(deltaText) {
      if (isEnabled) {
        reasoningText += deltaText;
      }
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
          text,
          reasoningText,
          toolCalls: final.toolCalls,
          finishReason: final.finishReason,
          usage: final.usage,
        },
        error,
      });
    },
  };
}
