/**
 * Web 搜索设置子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 updateWebSearchSettings（行为逐字保留）：更新设置后按 mode 是否 custom 同步工具可见性。
 */
import type { WebSearchSettingsDocument } from "../tools/web-search-settings-store.js";

type WebSearchSettingsInput = {
  expectedRevision: number;
  mode?: "off" | "vendor" | "custom";
  vendor?: { maximumSearchUses?: number };
  custom?: {
    providerTemplate?: "tavily" | "bing" | "serpapi" | "generic";
    endpointUrl?: string;
    httpMethod?: "GET" | "POST";
    queryParameterName?: string;
    hasApiKey?: boolean;
  };
  defaults?: { maximumResultCount?: number; timeoutSeconds?: number };
};

export interface WebSearchFacetHost {
  assertOpen(): void;
  webSearchSettingsStore(): {
    update(input: WebSearchSettingsInput): Promise<WebSearchSettingsDocument>;
  };
  readonly runtime: {
    setWebSearchToolModelVisibility(isCustom: boolean): void;
  };
}

export class WebSearchFacet {
  constructor(private readonly host: WebSearchFacetHost) {}

async updateWebSearchSettings(input: {
    expectedRevision: number;
    mode?: "off" | "vendor" | "custom";
    vendor?: { maximumSearchUses?: number };
    custom?: {
      providerTemplate?: "tavily" | "bing" | "serpapi" | "generic";
      endpointUrl?: string;
      httpMethod?: "GET" | "POST";
      queryParameterName?: string;
      hasApiKey?: boolean;
    };
    defaults?: { maximumResultCount?: number; timeoutSeconds?: number };
  }): Promise<WebSearchSettingsDocument> {
    this.host.assertOpen();
    const updated = await this.host.webSearchSettingsStore().update(input);
    this.host.runtime.setWebSearchToolModelVisibility(updated.mode === "custom");
    return updated;
  }
}
