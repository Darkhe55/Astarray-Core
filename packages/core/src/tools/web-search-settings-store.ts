/**
 * WEB-SEARCH-01（2026-12-15）：网络搜索设置存储。
 *
 * 两种主流接入方式（互斥，由 mode 选择）：
 * - `vendor`：模型厂商提供的搜索可调用接口（Anthropic server tool
 *   `web_search_20250305` / OpenAI `web_search_options`），由运行时在请求层注入，
 *   harness 不再向模型暴露 webSearch 工具（同一功能不出现两个等价入口）；
 * - `custom`：用户自己配置的搜索接口（tavily / bing / serpapi / 通用模板），
 *   harness 注册 webSearch 工具，调用时经受保护凭据引用取 key 发出请求。
 *
 * 凭据（API Key）**不落本文件**：只存受保护凭据引用标识，
 * 秘密由 `provider-credentials.json`（GUI 凭据库/DPAPI）保管。
 */
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { AsyncMutex } from "../infra/async-mutex.js";
import {
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";

export const WEB_SEARCH_MODES = ["off", "vendor", "custom"] as const;
export type WebSearchMode = (typeof WEB_SEARCH_MODES)[number];

export const WEB_SEARCH_CUSTOM_TEMPLATES = [
  "tavily",
  "bing",
  "serpapi",
  "generic",
] as const;
export type WebSearchCustomTemplate = (typeof WEB_SEARCH_CUSTOM_TEMPLATES)[number];

/** 自定义搜索的受保护凭据引用标识（固定，凭据库中的一条）。 */
export const WEB_SEARCH_CREDENTIAL_REFERENCE_ID = "web-search-custom";

export interface WebSearchSettingsDocument {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly mode: WebSearchMode;
  /** 厂商原生：单次回答允许的最大搜索次数（Anthropic max_uses 语义）。 */
  readonly vendor: {
    readonly maximumSearchUses: number;
  };
  /** 自定义接口：模板决定端点/方法/参数名的默认值，generic 时以显式字段为准。 */
  readonly custom: {
    readonly providerTemplate: WebSearchCustomTemplate;
    /** generic 必填；支持 {query} 与 {apiKey} 占位符。模板模式下留空即用模板默认端点。 */
    readonly endpointUrl: string;
    readonly httpMethod: "GET" | "POST";
    /** 查询参数名（模板默认 q；tavily 用 body 字段 query）。 */
    readonly queryParameterName: string;
    /** 是否已配置 API Key（只存布尔与引用，不回显秘密）。 */
    readonly hasApiKey: boolean;
  };
  /** 默认调用设置：模型未显式给参数时的取值。 */
  readonly defaults: {
    readonly maximumResultCount: number;
    readonly timeoutSeconds: number;
  };
}

export const WEB_SEARCH_SETTINGS_DEFAULTS: WebSearchSettingsDocument = {
  schemaVersion: 1,
  revision: 1,
  mode: "off",
  vendor: { maximumSearchUses: 5 },
  custom: {
    providerTemplate: "tavily",
    endpointUrl: "",
    httpMethod: "POST",
    queryParameterName: "q",
    hasApiKey: false,
  },
  defaults: { maximumResultCount: 5, timeoutSeconds: 15 },
};

function clampInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}

function normalize(document: Partial<WebSearchSettingsDocument>): WebSearchSettingsDocument {
  const mode = WEB_SEARCH_MODES.includes(document.mode as WebSearchMode)
    ? (document.mode as WebSearchMode)
    : "off";
  const template = WEB_SEARCH_CUSTOM_TEMPLATES.includes(
    document.custom?.providerTemplate as WebSearchCustomTemplate,
  )
    ? (document.custom?.providerTemplate as WebSearchCustomTemplate)
    : "tavily";
  return {
    schemaVersion: 1,
    revision: typeof document.revision === "number" ? document.revision : 1,
    mode,
    vendor: {
      maximumSearchUses: clampInteger(document.vendor?.maximumSearchUses, 5, 1, 10),
    },
    custom: {
      providerTemplate: template,
      endpointUrl: typeof document.custom?.endpointUrl === "string" ? document.custom.endpointUrl : "",
      httpMethod: document.custom?.httpMethod === "GET" ? "GET" : "POST",
      queryParameterName:
        typeof document.custom?.queryParameterName === "string" &&
        document.custom.queryParameterName.trim() !== ""
          ? document.custom.queryParameterName.trim()
          : "q",
      hasApiKey: document.custom?.hasApiKey === true,
    },
    defaults: {
      maximumResultCount: clampInteger(document.defaults?.maximumResultCount, 5, 1, 10),
      timeoutSeconds: clampInteger(document.defaults?.timeoutSeconds, 15, 3, 60),
    },
  };
}

export class WebSearchSettingsStore {
  private readonly filePath: string;
  private readonly backupFilePath: string;
  private readonly lock = new AsyncMutex();

  constructor(options: { baseDirectory: string }) {
    const directory = path.join(options.baseDirectory, "settings");
    this.filePath = path.join(directory, "web-search.json");
    this.backupFilePath = path.join(directory, "web-search.json.bak");
  }

  async read(): Promise<WebSearchSettingsDocument> {
    const readResult = await readJsonWithBackupRecovery(this.filePath, this.backupFilePath);
    if (readResult === null) {
      return { ...WEB_SEARCH_SETTINGS_DEFAULTS };
    }
    return normalize(readResult.content as Partial<WebSearchSettingsDocument>);
  }

  /**
   * 乐观并发更新。`hasApiKey` 只能由凭据写入方（GUI 保存路由）翻转，
   * 普通设置更新不得伪造"已配置 key"。
   */
  async update(input: {
    expectedRevision: number;
    mode?: WebSearchMode;
    vendor?: { maximumSearchUses?: number };
    custom?: {
      providerTemplate?: WebSearchCustomTemplate;
      endpointUrl?: string;
      httpMethod?: "GET" | "POST";
      queryParameterName?: string;
      hasApiKey?: boolean;
    };
    defaults?: { maximumResultCount?: number; timeoutSeconds?: number };
  }): Promise<WebSearchSettingsDocument> {
    return this.lock.runExclusive(async () => {
      const current = await this.read();
      if (current.revision !== input.expectedRevision) {
        throw new DomainError("stale-revision", "网络搜索设置已被修改，请刷新。");
      }
      if (input.mode !== undefined && !WEB_SEARCH_MODES.includes(input.mode)) {
        throw new DomainError("invalid-task-chain", "未知搜索模式: " + String(input.mode));
      }
      const next = normalize({
        revision: current.revision + 1,
        mode: input.mode ?? current.mode,
        vendor: {
          maximumSearchUses:
            input.vendor?.maximumSearchUses ?? current.vendor.maximumSearchUses,
        },
        custom: {
          providerTemplate: input.custom?.providerTemplate ?? current.custom.providerTemplate,
          endpointUrl: input.custom?.endpointUrl ?? current.custom.endpointUrl,
          httpMethod: input.custom?.httpMethod ?? current.custom.httpMethod,
          queryParameterName:
            input.custom?.queryParameterName ?? current.custom.queryParameterName,
          hasApiKey: input.custom?.hasApiKey ?? current.custom.hasApiKey,
        },
        defaults: {
          maximumResultCount:
            input.defaults?.maximumResultCount ?? current.defaults.maximumResultCount,
          timeoutSeconds: input.defaults?.timeoutSeconds ?? current.defaults.timeoutSeconds,
        },
      });
      await writeAtomicJson(this.filePath, next);
      return next;
    });
  }
}
