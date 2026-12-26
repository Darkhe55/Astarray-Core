/**
 * Provider 连接/HTTP 失败的稳定分类（2026-10-25）。
 *
 * 目标：用户能看到**具体错误码与可执行提示**，而不是笼统的“请求失败或超时”。
 * 纪律：错误消息只含状态码/网络错误码/Provider 的简短错误文本，
 * **绝不含 API Key、Authorization 头或完整请求体**。
 */
import { DomainError } from "../core/errors.js";

function extractErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const record = error as { code?: unknown; cause?: unknown; message?: unknown };
  if (typeof record.code === "string" && record.code !== "") return record.code;
  if (typeof record.cause === "object" && record.cause !== null) {
    const cause = record.cause as { code?: unknown };
    if (typeof cause.code === "string" && cause.code !== "") return cause.code;
  }
  // Node 的 fetch 失败常是 `TypeError: fetch failed`，真正原因在 cause；
  // 测试/部分实现直接 `throw new Error("ECONNREFUSED")`，从消息里提取已知网络码。
  if (typeof record.message === "string") {
    const matched = /(ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)/.exec(
      record.message,
    );
    if (matched !== null) return matched[1] ?? null;
  }
  return null;
}

export function describeProviderNetworkFailure(input: {
  readonly error: unknown;
  readonly isTimeout: boolean;
  readonly timeoutMilliseconds: number;
}): DomainError {
  if (input.isTimeout) {
    return new DomainError(
      "provider-timeout",
      `[provider-timeout] 请求超时（${input.timeoutMilliseconds}ms）：Provider 未在时限内响应；` +
        "请检查网络、端点地址或调大请求超时。",
    );
  }
  const code = extractErrorCode(input.error);
  return new DomainError(
    "provider-network-error",
    `[provider-network-error] 无法连接 Provider${code === null ? "" : `（${code}）`}：` +
      "连接失败，请检查网络、端点地址、代理或 TLS 设置。",
  );
}

function isContextOverflowDetail(detail: string): boolean {
  return /(?:context[_ -]?length|maximum context|context window|too many tokens|prompt is too long|input is too long|request too large)/iu.test(
    detail,
  );
}

/**
 * P5：上下文窗口溢出的稳定判定。
 *
 * 413 一律按溢出处理；400 只在 Provider 详情明确指向 context length/window
 * 时处理，避免把普通参数错误误判为可降级重试。
 */
export function isProviderContextOverflowError(error: unknown): boolean {
  return (
    error instanceof DomainError &&
    error.errorCode === "provider-context-overflow"
  );
}

/**
 * V18 P2：供应商侧内容过滤（content_filter）单列分类构造器。
 * 语义是供应商安全/内容策略拦截了请求或输出，不是模型执行任务的能力失败。
 * 默认 isRecoverable=false：同一提示词原样重试大概率再次触发过滤。
 */
export function describeProviderContentFilter(input: {
  readonly providerLabel: string;
  readonly signal: string;
}): DomainError {
  return new DomainError(
    "provider-content-filtered",
    `供应商内容过滤中断（${input.providerLabel} ${input.signal}）：非任务本身失败，不会自动重试同一提示词。` +
      "可操作提示：请调整措辞或拆分任务后重试。",
  );
}

async function readProviderErrorPayload(
  response: Response,
): Promise<{ readonly detail: string; readonly structuredCode: string | null }> {
  try {
    const text = (await response.text()).trim();
    if (text === "") return { detail: "", structuredCode: null };
    try {
      const parsed = JSON.parse(text) as {
        error?: { message?: unknown; code?: unknown; type?: unknown } | string;
        code?: unknown;
        type?: unknown;
        message?: unknown;
      };
      const errorObject =
        typeof parsed.error === "object" && parsed.error !== null ? parsed.error : null;
      const rawCode = errorObject?.code ?? parsed.code ?? errorObject?.type ?? parsed.type;
      const structuredCode = typeof rawCode === "string" ? rawCode.toLowerCase() : null;
      const candidate =
        typeof parsed.error === "string"
          ? parsed.error
          : typeof errorObject?.message === "string"
            ? errorObject.message
            : typeof parsed.message === "string"
              ? parsed.message
              : "";
      return {
        detail: candidate !== "" ? candidate.slice(0, 200) : text.slice(0, 200),
        structuredCode,
      };
    } catch {
      return { detail: text.slice(0, 200), structuredCode: null };
    }
  } catch {
    return { detail: "", structuredCode: null };
  }
}

/** 非 2xx 的分类；错误码稳定，文案直接可展示给用户。 */
export async function describeProviderHttpFailure(
  response: Response,
  context?: { readonly modelIdentifier?: string | null },
): Promise<DomainError> {
  const status = response.status;
  const statusText = response.statusText === "" ? "" : ` ${response.statusText}`;
  const { detail, structuredCode } = await readProviderErrorPayload(response);
  const suffix = detail === "" ? "" : `（Provider: ${detail}）`;

  if (structuredCode === "content_filter") {
    return describeProviderContentFilter({
      providerLabel: `Provider HTTP ${status}`,
      signal: "错误 code/type=content_filter",
    });
  }

  if (status === 401 || status === 403) {
    return new DomainError(
      "provider-auth-failed",
      `[provider-auth-failed] HTTP ${status}${statusText}：连接失败，请检查 API Key 是否有效、未过期且有权限。${suffix}`,
    );
  }
  if (status === 404) {
    return new DomainError(
      "provider-endpoint-not-found",
      `[provider-endpoint-not-found] HTTP 404：端点路径不存在，请检查 Base URL / 协议是否匹配。${suffix}`,
    );
  }
  if (status === 429) {
    const modelSuffix =
      typeof context?.modelIdentifier === "string" && context.modelIdentifier.trim() !== ""
        ? `（模型：${context.modelIdentifier.trim()}）`
        : "";
    return new DomainError(
      "provider-rate-limited",
      `[provider-rate-limited] HTTP 429：请求过于频繁或额度不足。${suffix}${modelSuffix}`,
    );
  }
  if (status === 413 || (status === 400 && isContextOverflowDetail(detail))) {
    return new DomainError(
      "provider-context-overflow",
      `[provider-context-overflow] HTTP ${status}${statusText}：请求超过上下文窗口；` +
        "已识别为可降级上下文，不应按普通参数错误重试。" +
        suffix,
    );
  }
  if (status >= 500) {
    return new DomainError(
      "provider-server-error",
      `[provider-server-error] HTTP ${status}${statusText}：Provider 服务端异常，请稍后重试。${suffix}`,
    );
  }
  return new DomainError(
    "provider-http-error",
    `[provider-http-error] HTTP ${status}${statusText}：Provider 拒绝了请求，请检查模型/端点配置。${suffix}`,
  );
}

export const PROVIDER_RATE_LIMITED_TAG = "[provider-rate-limited]";
const RATE_LIMITED_GUIDANCE_ANCHOR = "「设置 → 模型账户」";

/**
 * V19-P1-5：把 provider-rate-limited 的用户可见原因统一整理为
 * 「`[provider-rate-limited]` 开头 + 完整可执行引导（含模型标识）+ 截断原信息」的单行文本。
 *
 * 长度刻意压在 195 字符内、且引导放在原信息之前：父级汇总 `extractChildFailureReason`
 * 的 `clipReason` 会截取前 2 行并截到 200 字符，这样汇总链路不会把标记或引导截断。
 * 非限流输入原样返回；已是本格式幂等返回，不做自动重试或退避。
 */
export function formatProviderRateLimitedUserReason(input: {
  readonly failureReason: string;
  readonly failureCode?: string | null;
  readonly modelIdentifier?: string | null;
}): string {
  const isRateLimited =
    input.failureCode === "provider-rate-limited" ||
    input.failureReason.includes(PROVIDER_RATE_LIMITED_TAG);
  if (!isRateLimited) return input.failureReason;
  if (
    input.failureReason.startsWith(PROVIDER_RATE_LIMITED_TAG) &&
    input.failureReason.includes(RATE_LIMITED_GUIDANCE_ANCHOR)
  ) {
    return input.failureReason;
  }
  const inlineModelMatch = input.failureReason.match(/（模型：([^）]+)）/);
  const modelLabel =
    typeof input.modelIdentifier === "string" && input.modelIdentifier.trim() !== ""
      ? input.modelIdentifier.trim()
      : inlineModelMatch?.[1]?.trim() ?? "";
  const modelPart = modelLabel !== "" ? `（模型：${modelLabel}）` : "";
  const head =
    `${PROVIDER_RATE_LIMITED_TAG} 该模型账户${modelPart}请求过于频繁或额度不足（限流非任务失败，可重发任务）；` +
    "请前往「设置 → 模型账户」切换默认模型账户，或在「设置 → 层级默认模型」为对应层级改选已验证可用的模型后重发任务。";
  const rawSingleLine = input.failureReason
    .replace(PROVIDER_RATE_LIMITED_TAG, "")
    .replace(/\s+/g, " ")
    .trim();
  const remainingBudget = 195 - head.length - 6;
  if (remainingBudget < 16 || rawSingleLine === "") return head.slice(0, 195);
  const rawSlice =
    rawSingleLine.length > remainingBudget
      ? rawSingleLine.slice(0, remainingBudget - 1) + "…"
      : rawSingleLine;
  return `${head}（原信息：${rawSlice}）`;
}
