/**
 * http-poll 感知源适配器（Sense Source 二期，2026-12-25）。
 *
 * 安全契约：
 * - **URL / 方法 / 请求头 / 请求体全部由宿主在注册源时固定声明**（请求头模板只含宿主给定的静态字符串）；
 *   Agent 订阅时**不能携带任何源参数**（不能带 URL、method、headers、path 等），`normalizeSubscriptionParams`
 *   对任何非空参数直接拒绝（`sense-subscription-invalid`）。
 * - **网络出口只走构造注入的 `SenseHttpFetcher` 端口**：本文件**不 import** `fetch` 类型来自全局以外的模块，
 *   不 import `node:http` / `node:https`，也不直接调用全局 `fetch`。「网络出口由宿主裁决」——
 *   生产默认 fetcher 在 `application-runtime.ts` 装配，出站前先过既有 `network.read` 权限能力门控，
 *   再用注入的 `fetchImplementation` 做有界流式读取；宿主也可自行注入 `hostFetcher` 覆盖出口实现。
 * - 超时、HTTP 非 2xx、网络错误一律如实抛错（由管理器记入 `lastError`，不阻断其他订阅），
 *   错误信息不回显请求头（避免泄露 Authorization 头等秘密）或完整 query。
 */
import { DomainError } from "../core/errors.js";
import {
  assertSenseFormatTemplate,
  assertSenseIntervalSeconds,
  assertSenseSourceId,
  type SenseSourceAdapter,
} from "./sense-source-adapter.js";

export const HTTP_POLL_DEFAULT_TIMEOUT_MS = 10_000;
export const HTTP_POLL_MAX_TIMEOUT_MS = 60_000;
export const HTTP_POLL_DEFAULT_MAX_RESPONSE_BYTES = 65_536;
export const HTTP_POLL_MAX_RESPONSE_BYTES_LIMIT = 262_144;

export type HttpPollMethod = "GET" | "POST" | "HEAD";

export interface HttpPollSenseSourceDefinition {
  readonly sourceId: string;
  readonly kind: "http-poll";
  readonly label?: string;
  readonly url: string;
  readonly method?: HttpPollMethod;
  /** 固定请求头模板（静态键值字符串，宿主装配时给全；模型不可改）。 */
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMilliseconds?: number;
  /** 响应字节上限（默认 64 KiB；超限截断，超出部分不进入观测）。 */
  readonly maximumResponseBytes?: number;
  readonly defaultFormatTemplate?: string;
  readonly defaultIntervalSeconds?: number;
}

export interface SenseHttpFetchRequest {
  readonly url: string;
  readonly method: HttpPollMethod;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMilliseconds: number;
  readonly maximumResponseBytes: number;
  readonly signal: AbortSignal;
  readonly projectIdentifier?: string;
}

export interface SenseHttpFetchResult {
  readonly status: number;
  readonly bodyText: string;
  readonly truncated: boolean;
}

export type SenseHttpFetcher = (request: SenseHttpFetchRequest) => Promise<SenseHttpFetchResult>;

/** 按 UTF-8 字节数截断字符串（不切断代理对或留下半截多字节序列）。 */
export function truncateUtf8ToBytes(text: string, maximumBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maximumBytes) return text;
  let usedBytes = 0;
  let out = "";
  for (const char of text) {
    const charBytes = Buffer.byteLength(char, "utf8");
    if (usedBytes + charBytes > maximumBytes) break;
    usedBytes += charBytes;
    out += char;
  }
  return out;
}

/** 错误展示用的安全 URL（只含 origin+pathname，去掉 query/hash 防泄露）。 */
function safeUrlForMessage(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`.slice(0, 200);
  } catch {
    return "<invalid-url>";
  }
}

export function createHttpPollSenseSourceAdapter(
  definition: HttpPollSenseSourceDefinition,
  fetcher: SenseHttpFetcher,
): SenseSourceAdapter {
  const sourceId = assertSenseSourceId(definition.sourceId);
  if (definition.kind !== "http-poll") {
    throw new DomainError("sense-source-invalid", "http-poll 适配器的 kind 必须为 http-poll");
  }
  if (typeof fetcher !== "function") {
    throw new DomainError("sense-source-invalid", "http-poll 缺少宿主注入的 fetcher 网络出口端口");
  }
  if (typeof definition.url !== "string" || definition.url.trim() === "") {
    throw new DomainError("sense-source-invalid", "http-poll 必须声明非空 url");
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(definition.url);
  } catch {
    throw new DomainError("sense-source-invalid", "http-poll url 不是合法 URL");
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new DomainError("sense-source-invalid", "http-poll url 仅允许 http: 或 https: 协议");
  }
  const method: HttpPollMethod = definition.method ?? "GET";
  if (method !== "GET" && method !== "POST" && method !== "HEAD") {
    throw new DomainError("sense-source-invalid", "http-poll method 只支持 GET / POST / HEAD");
  }
  const rawHeaders = definition.headers ?? {};
  const headerEntries: Array<[string, string]> = [];
  for (const [headerName, headerValue] of Object.entries(rawHeaders)) {
    if (typeof headerValue !== "string") {
      throw new DomainError("sense-source-invalid", `http-poll 请求头 ${headerName} 的值必须是字符串`);
    }
    if (/[\r\n]/u.test(headerName) || /[\r\n]/u.test(headerValue)) {
      throw new DomainError("sense-source-invalid", `http-poll 请求头 ${headerName} 不允许 CR/LF 换行注入`);
    }
    headerEntries.push([headerName, headerValue]);
  }
  const frozenHeaders = Object.freeze(Object.fromEntries(headerEntries));
  if (definition.body !== undefined && typeof definition.body !== "string") {
    throw new DomainError("sense-source-invalid", "http-poll body 必须是字符串");
  }
  const timeoutMilliseconds = definition.timeoutMilliseconds ?? HTTP_POLL_DEFAULT_TIMEOUT_MS;
  if (
    typeof timeoutMilliseconds !== "number" ||
    !Number.isFinite(timeoutMilliseconds) ||
    timeoutMilliseconds < 50 ||
    timeoutMilliseconds > HTTP_POLL_MAX_TIMEOUT_MS
  ) {
    throw new DomainError("sense-source-invalid", `http-poll timeoutMilliseconds 必须在 50–${String(HTTP_POLL_MAX_TIMEOUT_MS)} 之间`);
  }
  const maximumResponseBytes = definition.maximumResponseBytes ?? HTTP_POLL_DEFAULT_MAX_RESPONSE_BYTES;
  if (
    typeof maximumResponseBytes !== "number" ||
    !Number.isInteger(maximumResponseBytes) ||
    maximumResponseBytes < 256 ||
    maximumResponseBytes > HTTP_POLL_MAX_RESPONSE_BYTES_LIMIT
  ) {
    throw new DomainError(
      "sense-source-invalid",
      `http-poll maximumResponseBytes 必须是 256–${String(HTTP_POLL_MAX_RESPONSE_BYTES_LIMIT)} 的整数`,
    );
  }
  if (definition.defaultFormatTemplate !== undefined) assertSenseFormatTemplate(definition.defaultFormatTemplate);
  if (definition.defaultIntervalSeconds !== undefined) assertSenseIntervalSeconds(definition.defaultIntervalSeconds);

  const frozenUrl = parsedUrl.toString();
  const safeUrl = safeUrlForMessage(frozenUrl);
  const frozenBody = definition.body;

  return {
    sourceId,
    kind: "http-poll",
    label: definition.label ?? sourceId,
    /** 观测原文保留上限与响应字节上限对齐（上限再封顶 65536 字符防状态文件膨胀）。 */
    maximumObservationCharacters: Math.min(maximumResponseBytes, 65_536),
    ...(definition.defaultFormatTemplate === undefined
      ? {}
      : { defaultFormatTemplate: definition.defaultFormatTemplate }),
    ...(definition.defaultIntervalSeconds === undefined
      ? {}
      : { defaultIntervalSeconds: definition.defaultIntervalSeconds }),

    normalizeSubscriptionParams({ params }) {
      if (Object.keys(params).length > 0) {
        throw new DomainError(
          "sense-subscription-invalid",
          "http-poll 源的 URL/方法/请求头由宿主固定声明，订阅不接受任何源参数（如 url/path/headers/method）",
        );
      }
      return {};
    },

    async read(context) {
      const timeoutSignal = AbortSignal.timeout(Math.floor(timeoutMilliseconds));
      const signal =
        context?.signal === undefined ? timeoutSignal : AbortSignal.any([context.signal, timeoutSignal]);
      let result: SenseHttpFetchResult;
      try {
        result = await fetcher({
          url: frozenUrl,
          method,
          headers: frozenHeaders,
          ...(frozenBody === undefined ? {} : { body: frozenBody }),
          timeoutMilliseconds: Math.floor(timeoutMilliseconds),
          maximumResponseBytes: maximumResponseBytes,
          signal,
          ...(context?.projectIdentifier === undefined ? {} : { projectIdentifier: context.projectIdentifier }),
        });
      } catch (error) {
        if (error instanceof DomainError) throw error;
        const isTimeout = timeoutSignal.aborted || (error as { name?: string }).name === "TimeoutError";
        throw new DomainError(
          "sense-source-read-failed",
          isTimeout
            ? `http-poll 请求超时（${String(timeoutMilliseconds)}ms）：${safeUrl}`
            : `http-poll 网络出口调用失败：${(error as Error).message}（${safeUrl}）`,
        );
      }
      if (!Number.isFinite(result.status) || result.status < 200 || result.status >= 300) {
        throw new DomainError(
          "sense-source-read-failed",
          `http-poll HTTP 状态码错误：${String(result.status)}（${safeUrl}）`,
        );
      }
      if (typeof result.bodyText !== "string") {
        throw new DomainError("sense-source-read-failed", "http-poll fetcher 返回的 bodyText 不是字符串");
      }
      const bodyText = truncateUtf8ToBytes(result.bodyText, maximumResponseBytes);
      return { value: bodyText.trim() === "" ? "(empty response)" : bodyText };
    },
  };
}
