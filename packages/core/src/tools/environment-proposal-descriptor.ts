import type { ToolDescriptor } from "../core/types.js";

export const PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR: ToolDescriptor = {
  name: "proposeEnvironment",
  summary:
    "由 L2 次级 Agent 提交环境安装提案（L3 执行层不开放，环境登记权不下放）；提案落盘后立即进入用户待处理中心待裁决卡片（不自动安装、不推荐版本）。用户批准即自动物化登记可执行环境（含 node/npm/shell），返回的 capability 或 proposalIdentifier 即可作为 environmentIdentifier 重试 processExecution。options 每项必填 optionId、summary、commands、sourceUrls(http)、requestedVersion、rollback。",
  category: "restricted",
  toolGroup: "environment",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["data", "doc", "code"],
  isIdempotent: false,
  inputSchema: {
    type: "object",
    properties: {
      capability: { type: "string" },
      disclaimer: { type: "string" },
      recommendedOptionId: { type: "string" },
      options: {
        type: "array",
        items: {
          type: "object",
          properties: {
            optionId: { type: "string" },
            summary: { type: "string" },
            whyNow: { type: "string" },
            packageManager: { type: "string" },
            commands: { type: "array", items: { type: "string" } },
            requestedVersion: { type: "string" },
            sourceUrls: { type: "array", items: { type: "string" } },
            license: { type: "string" },
            downloadBytes: { type: "number" },
            risks: { type: "array", items: { type: "string" } },
            rollback: { type: "string" },
          },
          required: [
            "optionId",
            "summary",
            "commands",
            "sourceUrls",
            "requestedVersion",
            "rollback",
          ],
        },
      },
    },
    required: ["capability", "disclaimer", "options"],
  },
};
