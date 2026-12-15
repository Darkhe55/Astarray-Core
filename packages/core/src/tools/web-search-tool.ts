/**
 * WEB-SEARCH-01（2026-12-15）：webSearch 工具描述符与执行器（custom 模式）。
 *
 * 只在「用户自己配置接口」（mode=custom）时注册到工具表；
 * 「厂商原生」（mode=vendor）由运行时在请求层注入 server 端搜索，
 * 不在模型面前同时摆两个等价入口（等价类只抽一个代表元）。
 *
 * 安全：
 * - API Key 只经受保护凭据引用解析，绝不进输出/错误/日志；
 *   抛错前统一把秘密替换为 `***`（generic 模板 key 可能在 URL 里）。
 * - 只发 GET/POST 只读请求，映射 network.read 权限；
 * - 结果截断（单条摘要 300 字符、总数 ≤10），避免把整页 HTML 灌进上下文。
 */
import { DomainError } from "../core/errors.js";
import type { ToolDescriptor } from "../core/types.js";
import type { WebSearchSettingsDocument } from "./web-search-settings-store.js";

export const WEB_SEARCH_TOOL_NAME = "webSearch";

export const WEB_SEARCH_TOOL_DESCRIPTOR: ToolDescriptor = {
  name: WEB_SEARCH_TOOL_NAME,
  summary:
    "联网搜索（用户配置的搜索接口）：按查询词返回标题/链接/摘要列表；" +
    "需要时事、文档、报错信息等最新资料时使用",
  category: "readonly",
  toolGroup: "network",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code", "design"],
  isIdempotent: true,
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", description: "搜索查询词" },
      maximumResultCount: {
        type: "number",
        description: "返回条数上限（缺省用设置中的默认值）",
      },
    },
    required: ["query"],
    additionalProperties: false,
  },
};

export interface WebSearchToolContext {
  /** 每次调用重读（设置保存后无需重启即生效）。 */
  readSettings(): Promise<WebSearchSettingsDocument>;
  /** 解析自定义接口的 API Key；未配置返回 null。 */
  resolveApiKey(): Promise<string | null>;
  /** 测试注入用；缺省全局 fetch。 */
  fetchImplementation?: typeof fetch;
}

export interface WebSearchToolResult {
  outputText: string;
  isSideEffectFree: boolean;
}

interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
}

const SNIPPET_MAXIMUM_LENGTH = 300;
const RAW_FALLBACK_MAXIMUM_LENGTH = 2000;

function truncateText(text: string, maximumLength: number): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maximumLength) return collapsed;
  return collapsed.slice(0, maximumLength - 1) + "…";
}

/** 秘密脱敏：任何往外抛的文本都先过这一道。 */
function redactSecret(text: string, apiKey: string | null): string {
  if (apiKey === null || apiKey === "") return text;
  return text.split(apiKey).join("***");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function pickString(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return "";
}

/** 从任意 JSON 里找"最像搜索结果"的对象数组（generic 兜底）。 */
function findResultArray(root: unknown): Array<Record<string, unknown>> | null {
  const queue: unknown[] = [root];
  const preferredKeys = new Set([
    "results",
    "organic_results",
    "organicResults",
    "value",
    "items",
    "data",
    "webPages",
  ]);
  while (queue.length > 0) {
    const current = queue.shift();
    if (Array.isArray(current)) {
      const objects = current.filter(
        (entry): entry is Record<string, unknown> => asRecord(entry) !== null,
      );
      if (objects.length > 0) return objects;
      continue;
    }
    const record = asRecord(current);
    if (record === null) continue;
    const entries = Object.entries(record).sort(([left], [right]) => {
      const leftScore = preferredKeys.has(left) ? 0 : 1;
      const rightScore = preferredKeys.has(right) ? 0 : 1;
      return leftScore - rightScore;
    });
    for (const [, value] of entries) queue.push(value);
  }
  return null;
}

function extractItems(payload: unknown, maximumResultCount: number): WebSearchResultItem[] {
  const candidates = findResultArray(payload) ?? [];
  const items: WebSearchResultItem[] = [];
  for (const candidate of candidates) {
    const title = pickString(candidate, ["title", "name", "headline"]);
    const url = pickString(candidate, ["url", "link", "href"]);
    const snippet = pickString(candidate, ["content", "snippet", "description", "body", "text"]);
    if (title === "" && url === "" && snippet === "") continue;
    items.push({
      title: truncateText(title, 120),
      url,
      snippet: truncateText(snippet, SNIPPET_MAXIMUM_LENGTH),
    });
    if (items.length >= maximumResultCount) break;
  }
  return items;
}

interface BuiltSearchRequest {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
}

function buildRequest(input: {
  settings: WebSearchSettingsDocument;
  query: string;
  maximumResultCount: number;
  apiKey: string;
}): BuiltSearchRequest {
  const custom = input.settings.custom;
  const template = custom.providerTemplate;
  if (template === "tavily") {
    return {
      url: custom.endpointUrl.trim() !== "" ? custom.endpointUrl : "https://api.tavily.com/search",
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        api_key: input.apiKey,
        query: input.query,
        max_results: input.maximumResultCount,
      }),
    };
  }
  if (template === "bing") {
    const endpoint =
      custom.endpointUrl.trim() !== "" ? custom.endpointUrl : "https://api.bing.microsoft.com/v7.0/search";
    const url = new URL(endpoint);
    url.searchParams.set(custom.queryParameterName || "q", input.query);
    url.searchParams.set("count", String(input.maximumResultCount));
    return {
      url: url.toString(),
      method: "GET",
      headers: { "Ocp-Apim-Subscription-Key": input.apiKey },
    };
  }
  if (template === "serpapi") {
    const endpoint =
      custom.endpointUrl.trim() !== "" ? custom.endpointUrl : "https://serpapi.com/search.json";
    const url = new URL(endpoint);
    url.searchParams.set("engine", "google");
    url.searchParams.set(custom.queryParameterName || "q", input.query);
    url.searchParams.set("api_key", input.apiKey);
    url.searchParams.set("num", String(input.maximumResultCount));
    return { url: url.toString(), method: "GET", headers: {} };
  }
  /** generic：端点模板里的 {query} / {apiKey} 占位符替换；POST 时带 JSON body。 */
  if (custom.endpointUrl.trim() === "") {
    throw new DomainError(
      "web-search-misconfigured",
      "网络搜索未配置完整：generic 模板缺少端点地址。请到 设置 → 网络搜索 补全。",
    );
  }
  const url = custom.endpointUrl
    .split("{query}")
    .join(encodeURIComponent(input.query))
    .split("{apiKey}")
    .join(encodeURIComponent(input.apiKey));
  if (custom.httpMethod === "GET") {
    return { url, method: "GET", headers: {} };
  }
  return {
    url,
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: input.query, max_results: input.maximumResultCount }),
  };
}

export async function executeWebSearch(
  argumentsJson: string,
  context: WebSearchToolContext,
): Promise<WebSearchToolResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(argumentsJson);
  } catch {
    throw new DomainError("web-search-misconfigured", "webSearch 参数不是合法 JSON。");
  }
  const record = asRecord(parsed);
  const query = typeof record?.["query"] === "string" ? record["query"].trim() : "";
  if (query === "") {
    throw new DomainError("web-search-misconfigured", "webSearch 缺少非空 query 参数。");
  }

  const settings = await context.readSettings();
  if (settings.mode === "off") {
    throw new DomainError(
      "web-search-disabled",
      "网络搜索未启用（当前为关闭）。可在 设置 → 网络搜索 选择厂商原生或自定义接口后使用。",
    );
  }
  if (settings.mode === "vendor") {
    throw new DomainError(
      "web-search-disabled",
      "网络搜索当前为厂商原生模式：搜索由模型供应商在请求内完成，harness 不另暴露工具。",
    );
  }

  const maximumResultCount =
    typeof record?.["maximumResultCount"] === "number" &&
    Number.isFinite(record["maximumResultCount"])
      ? Math.min(10, Math.max(1, Math.round(record["maximumResultCount"])))
      : settings.defaults.maximumResultCount;

  const apiKey = await context.resolveApiKey();
  if (apiKey === null || apiKey === "") {
    throw new DomainError(
      "web-search-misconfigured",
      "网络搜索未配置完整：缺少搜索接口的 API Key。请到 设置 → 网络搜索 补全。",
    );
  }

  let request: BuiltSearchRequest;
  try {
    request = buildRequest({ settings, query, maximumResultCount, apiKey });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    throw new DomainError(
      "web-search-misconfigured",
      redactSecret("网络搜索端点配置非法：" + (error instanceof Error ? error.message : String(error)), apiKey),
    );
  }

  const fetchImplementation = context.fetchImplementation ?? fetch;
  let response: Response;
  try {
    response = await fetchImplementation(request.url, {
      method: request.method,
      headers: request.headers,
      ...(request.body === undefined ? {} : { body: request.body }),
      signal: AbortSignal.timeout(settings.defaults.timeoutSeconds * 1000),
    });
  } catch (error) {
    throw new DomainError(
      "web-search-request-failed",
      redactSecret(
        "网络搜索请求失败：" + (error instanceof Error ? error.message : String(error)),
        apiKey,
      ),
      true,
    );
  }
  if (!response.ok) {
    const detail = truncateText(await response.text().catch(() => ""), 200);
    throw new DomainError(
      "web-search-request-failed",
      redactSecret(
        `网络搜索接口返回 HTTP ${String(response.status)}${detail === "" ? "。" : "：" + detail}`,
        apiKey,
      ),
      true,
    );
  }

  const rawText = await response.text();
  let payload: unknown = null;
  try {
    payload = JSON.parse(rawText);
  } catch {
    payload = null;
  }
  const items = payload === null ? [] : extractItems(payload, maximumResultCount);
  if (items.length === 0) {
    /** 结构认不出来时如实给一段原文（截断），不伪造空结果。 */
    const fallback = truncateText(rawText, RAW_FALLBACK_MAXIMUM_LENGTH);
    return {
      outputText:
        `搜索「${query}」未解析到结构化结果（接口返回格式与预期不一致）。原始返回片段：\n` +
        fallback,
      isSideEffectFree: true,
    };
  }
  const lines = items.map(
    (item, index) =>
      `${String(index + 1)}. ${item.title === "" ? "(无标题)" : item.title}\n` +
      (item.url === "" ? "" : `   ${item.url}\n`) +
      (item.snippet === "" ? "" : `   ${item.snippet}`),
  );
  return {
    outputText: `搜索「${query}」命中 ${String(items.length)} 条：\n` + lines.join("\n"),
    isSideEffectFree: true,
  };
}
