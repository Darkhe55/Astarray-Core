/**
 * gemini-interactions Provider 运行时注册。
 *
 * 与 `createAnthropicMessagesProviderRegistration` 平行：不同协议各自注册，
 * 由调用方（CLI/装配层）按现行受控选择决定用哪一条；不改变默认协议。
 */
import {
  GEMINI_INTERACTIONS_PROTOCOL,
  GEMINI_INTERACTIONS_RUNTIME_PROTOCOL_VERSION,
  GeminiInteractionsRuntime,
} from "./gemini-interactions-runtime.js";
import type { ProviderRuntimeRegistration } from "./provider-runtime-registry.js";

export const GEMINI_INTERACTIONS_PROVIDER_ID = "gemini-interactions";

export function createGeminiInteractionsProviderRegistration(): ProviderRuntimeRegistration {
  return {
    providerId: GEMINI_INTERACTIONS_PROVIDER_ID,
    protocol: GEMINI_INTERACTIONS_PROTOCOL,
    protocolVersion: GEMINI_INTERACTIONS_RUNTIME_PROTOCOL_VERSION,
    supportedCapabilities: ["streaming", "tool-calling", "cancellation"],
    createRuntime: (config) =>
      new GeminiInteractionsRuntime({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: config.modelIdentifier,
        requestTimeoutMilliseconds: config.requestTimeoutMilliseconds,
        ...(config.maxOutputTokens === undefined ? {} : { maxTokens: config.maxOutputTokens }),
        providerIdentifier: config.providerId,
        ...(config.providerRequestUsageObserver === undefined
          ? {}
          : { providerRequestUsageObserver: config.providerRequestUsageObserver }),
        ...(config.vendorWebSearch === undefined
          ? {}
          : { vendorWebSearch: config.vendorWebSearch }),
      }),
  };
}
