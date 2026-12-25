import type { ToolDescriptor } from "../core/types.js";

export const PROPOSE_ENVIRONMENT_TOOL_DESCRIPTOR: ToolDescriptor = {
  name: "proposeEnvironment",
  summary:
    "由 L2 次级 Agent 提交环境安装提案（L3 执行层不开放，环境登记权不下放）；只登记待用户批准提案，不安装、不推荐版本。用户批准并登记环境后即可重试执行。",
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
          required: ["optionId", "summary", "commands", "sourceUrls"],
        },
      },
    },
    required: ["capability", "disclaimer", "options"],
  },
};
