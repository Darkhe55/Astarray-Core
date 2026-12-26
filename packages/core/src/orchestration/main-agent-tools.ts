/**
 * 2026-12-03（S1）：主 Agent 专用工具面。
 *
 * 只提供控制面：列 Agent、创建次级、移除次级。不提供项目写/执行工具。
 * 具体持久化通过端口注入，避免工具层直接持有 UI/存储实现。
 */
import { randomUUID } from "node:crypto";

import type { ToolCallResult, ToolDescriptor, ToolPort } from "../core/types.js";

export interface MainAgentToolPorts {
  readonly listAgents: () => Promise<
    ReadonlyArray<{
      readonly agentInstanceIdentifier: string;
      readonly displayName: string;
      readonly hierarchyLevel: number;
      readonly parentAgentInstanceIdentifier?: string | null;
    }>
  >;
  readonly createSecondaryAgent: (input: {
    readonly displayName: string;
    readonly modelIdentifier?: string;
  }) => Promise<{
    readonly agentInstanceIdentifier: string;
    readonly displayName: string;
    readonly hierarchyLevel: number;
    readonly parentAgentInstanceIdentifier?: string | null;
  }>;
  readonly removeAgent: (agentInstanceIdentifier: string) => Promise<void>;
  readonly sendMessage?: (input: {
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
  }) => Promise<{ readonly messageIdentifier: string }>;
  readonly sendCrossProjectMessage?: (input: {
    readonly toAgentInstanceIdentifier: string;
    readonly targetProjectIdentifier: string;
    readonly text: string;
  }) => Promise<{ readonly messageIdentifier: string }>;
  readonly getProjectOverview?: () => Promise<unknown>;
  readonly listArtifacts?: () => Promise<unknown>;
  readonly getArtifactSummary?: (artifactId: string) => Promise<unknown>;
  readonly createAuthorizationEnvelope?: (input: {
    readonly intentSummary: string;
    readonly allowedCapabilities: ReadonlyArray<string>;
    readonly allowedWriteRoots: ReadonlyArray<string>;
    readonly allowedNetworkEndpoints: ReadonlyArray<string>;
    readonly maximumInstallBytes: number;
    readonly maximumDurationSeconds: number;
    readonly maximumRisk: "low" | "medium" | "high";
    readonly isIrreversibleAllowed: boolean;
    readonly isAdministratorAllowed: boolean;
  }) => Promise<unknown>;
  readonly getExecutionSummary?: (requestIdentifier: string) => Promise<unknown>;
  readonly presentArtifact?: (input: {
    readonly artifactId: string;
    readonly sectionAnchor?: string;
  }) => Promise<unknown>;
  readonly readConversationHistory?: (input: {
    readonly limit?: number;
  }) => Promise<
    ReadonlyArray<{
      readonly prompt: string;
      readonly reply: string;
      readonly createdAtIso: string;
    }>
  >;
  readonly readInbox?: () => Promise<
    ReadonlyArray<{
      readonly messageIdentifier: string;
      readonly senderAgentInstanceIdentifier: string;
      readonly summary: string;
      readonly receivedAtIso: string;
    }>
  >;
  /**
   * R1-a（2026-12-15，全双工回合内先答后做）：回合中段立即向用户发送一条回复。
   * 调用后回合**不结束**，模型可继续调用其他工具；回合末的收尾文本照常输出。
   */
  readonly replyToUser?: (input: {
    readonly text: string;
    readonly kind?: "answer" | "progress" | "ack";
  }) => Promise<{ readonly delivered: true }>;
}

const delegateToolDescriptor = (
  name: string,
  summary: string,
  inputSchema: unknown,
): ToolDescriptor => ({
  name,
  summary,
  category: "restricted",
  mutationKind: "none",
  backupPolicy: "not-required",
  authorizationPolicy: "standard",
  supportedTaskTypes: ["agent-control"],
  isIdempotent: false,
  inputSchema,
});

export function buildMainAgentToolDescriptors(): ReadonlyArray<ToolDescriptor> {
  return [
    delegateToolDescriptor("listProjectAgents", "列出当前项目内的 Agent（只读）。", {
      type: "object",
      properties: {},
    }),
    delegateToolDescriptor(
      "createSecondaryAgent",
      "创建一个次级 Agent（2 级），归属于当前主 Agent。创建前先调用 listProjectAgents 查已有下级，避免同一父级重复建同级；创建后须立即输出 delegate JSON 把任务下派给它，只建不派将被完成门禁判不一致并阻塞为 blocked。模型缺省继承上级模型，可用 modelIdentifier 显式指定（受 L2 可用模型列表约束）。",
      {
        type: "object",
        properties: {
          displayName: { type: "string" },
          modelIdentifier: {
            type: "string",
            description: "可选：显式指定新建 L2 的模型标识（非空字符串）；省略时继承上级模型，受 L2 可用模型列表约束。",
          },
        },
        required: ["displayName"],
      },
    ),
    delegateToolDescriptor(
      "removeSecondaryAgent",
      "把指定次级 Agent 移出工作流（保留历史档案）。",
      {
        type: "object",
        properties: { agentInstanceIdentifier: { type: "string" } },
        required: ["agentInstanceIdentifier"],
      },
    ),
    delegateToolDescriptor(
      "sendAgentMessage",
      "向项目内的另一个 Agent 发送一条消息。",
      {
        type: "object",
        properties: {
          toAgentInstanceIdentifier: { type: "string" },
          text: { type: "string" },
        },
        required: ["toAgentInstanceIdentifier", "text"],
      },
    ),
    delegateToolDescriptor("readAgentInbox", "读取当前 Agent 的收件箱消息。", {
      type: "object",
      properties: {},
    }),
    delegateToolDescriptor("getProjectOverview", "读取项目总览摘要（不读取文件正文）。", {
      type: "object",
      properties: {},
    }),
    delegateToolDescriptor("listProjectArtifacts", "列出项目文档产物（只返回摘要清单）。", {
      type: "object",
      properties: {},
    }),
    delegateToolDescriptor("getArtifactSummary", "读取指定文档的摘要/关键点/章节，不读正文。", {
      type: "object",
      properties: { artifactId: { type: "string" } },
      required: ["artifactId"],
    }),
    delegateToolDescriptor("presentArtifact", "向用户呈现指定文档的摘要卡片。", {
      type: "object",
      properties: {
        artifactId: { type: "string" },
        sectionAnchor: { type: "string" },
      },
      required: ["artifactId"],
    }),
    delegateToolDescriptor(
      "createAuthorizationEnvelope",
      "创建用户任务信封（目标/范围/预算/风险），不执行命令。",
      {
        type: "object",
        properties: {
          intentSummary: { type: "string" },
          allowedCapabilities: { type: "array", items: { type: "string" } },
          allowedWriteRoots: { type: "array", items: { type: "string" } },
          allowedNetworkEndpoints: { type: "array", items: { type: "string" } },
          maximumInstallBytes: { type: "number" },
          maximumDurationSeconds: { type: "number" },
          maximumRisk: { type: "string", enum: ["low", "medium", "high"] },
          isIrreversibleAllowed: { type: "boolean" },
          isAdministratorAllowed: { type: "boolean" },
        },
        required: [
          "intentSummary",
          "allowedCapabilities",
          "allowedWriteRoots",
          "maximumInstallBytes",
          "maximumDurationSeconds",
          "maximumRisk",
        ],
      },
    ),
    delegateToolDescriptor(
      "presentAuthorizationSummary",
      "向用户展示任务级授权摘要（不含命令/版本/日志）。",
      {
        type: "object",
        properties: {
          summary: {
            type: "object",
            properties: {
              authorizationIdentifier: { type: "string" },
              requestIdentifier: { type: "string" },
              title: { type: "string" },
              purpose: { type: "string" },
              why: { type: "string" },
              changes: { type: "array", items: { type: "string" } },
              access: { type: "array", items: { type: "string" } },
              scale: { type: "string" },
              risk: { type: "string" },
              isReversible: { type: "boolean" },
              rollback: { type: "string" },
              requiresAdministrator: { type: "boolean" },
              sourceDomains: { type: "array", items: { type: "string" } },
              status: { type: "string", enum: ["ready", "needs-user-decision", "blocked"] },
            },
            required: ["title", "purpose", "status"],
          },
        },
        required: ["summary"],
      },
    ),
    delegateToolDescriptor(
      "getExecutionSummary",
      "读取已落盘的用户可读执行结果摘要（不含命令/日志）。",
      {
        type: "object",
        properties: { requestIdentifier: { type: "string" } },
        required: ["requestIdentifier"],
      },
    ),
    delegateToolDescriptor(
      "presentExecutionSummary",
      "向用户展示执行结果摘要（不含命令/日志）。",
      {
        type: "object",
        properties: {
          summary: {
            type: "object",
            properties: {
              requestIdentifier: { type: "string" },
              title: { type: "string" },
              outcome: { type: "string", enum: ["completed", "failed", "blocked"] },
              message: { type: "string" },
              changes: { type: "array", items: { type: "string" } },
              evidence: { type: "array", items: { type: "string" } },
              nextStep: { type: "string" },
            },
            required: ["title", "outcome", "message"],
          },
        },
        required: ["summary"],
      },
    ),
    delegateToolDescriptor(
      "readConversationHistory",
      "读取当前会话最近的用户/Agent 轮次（只读）。",
      {
        type: "object",
        properties: { limit: { type: "integer", minimum: 1, maximum: 20 } },
      },
    ),
    delegateToolDescriptor(
      "replyToUser",
      "立即向用户发送一条回复消息；调用后当前回合不结束，可继续调用其他工具。" +
        "kind：answer=正式回答（默认）、progress=进度更新（会被后续进度覆盖）、ack=轻量确认。",
      {
        type: "object",
        properties: {
          text: { type: "string" },
          kind: { type: "string", enum: ["answer", "progress", "ack"] },
        },
        required: ["text"],
      },
    ),
    delegateToolDescriptor(
      "requestCrossProjectCommunication",
      "向另一个项目的主 Agent 发起跨项目通信请求。",
      {
        type: "object",
        properties: {
          targetProjectIdentifier: { type: "string" },
          toAgentInstanceIdentifier: { type: "string" },
          text: { type: "string" },
        },
        required: ["targetProjectIdentifier", "toAgentInstanceIdentifier", "text"],
      },
    ),
  ];
}

function success(callId: string, outputText: string): ToolCallResult {
  return { kind: "success", callId, outputText, isSideEffectFree: false };
}

function failure(callId: string, errorCode: string, errorMessage: string): ToolCallResult {
  return {
    kind: "error",
    callId,
    errorCode,
    errorMessage,
    isIdempotencyConfirmed: false,
  };
}

export function createMainAgentToolPort(ports: MainAgentToolPorts): ToolPort {
  return {
    execute: async (toolName, argumentsJson, callId) => {
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(argumentsJson) as Record<string, unknown>;
      } catch {
        return failure(callId, "main-tool-arguments-invalid", "工具参数不是合法 JSON。");
      }
      try {
        if (toolName === "listProjectAgents") {
          return success(callId, JSON.stringify(await ports.listAgents()));
        }
        if (toolName === "createSecondaryAgent") {
          const displayName =
            typeof parsed["displayName"] === "string" ? parsed["displayName"].trim() : "";
          if (displayName === "") {
            return failure(callId, "display-name-required", "displayName 不能为空。");
          }
          const created = await ports.createSecondaryAgent({
            displayName,
            ...(typeof parsed["modelIdentifier"] === "string"
              ? { modelIdentifier: parsed["modelIdentifier"] }
              : {}),
          });
          let siblings: ReadonlyArray<{
            agentInstanceIdentifier: string;
            displayName: string;
            hierarchyLevel: number;
          }> = [];
          try {
            const agents = await ports.listAgents();
            siblings = agents
              .filter(
                (agent) =>
                  agent.agentInstanceIdentifier !== created.agentInstanceIdentifier &&
                  agent.hierarchyLevel === created.hierarchyLevel &&
                  (agent.parentAgentInstanceIdentifier === undefined ||
                    agent.parentAgentInstanceIdentifier === null ||
                    created.parentAgentInstanceIdentifier === undefined ||
                    agent.parentAgentInstanceIdentifier === created.parentAgentInstanceIdentifier),
              )
              .map((agent) => ({
                agentInstanceIdentifier: agent.agentInstanceIdentifier,
                displayName: agent.displayName,
                hierarchyLevel: agent.hierarchyLevel,
              }));
          } catch {
            siblings = [];
          }
          return success(
            callId,
            JSON.stringify({
              ...created,
              ...(siblings.length === 0
                ? {}
                : {
                    existingSubordinates: siblings,
                    siblingHint:
                      "提示：当前同级下已存在未移除的同级下级（" +
                      siblings.map((s) => `${s.displayName}（${s.agentInstanceIdentifier}）`).join("、") +
                      "）。建议优先复用已有下级（将其标识作为 targetSecondary 下派任务），避免重复建同级；本次创建未拒绝，请记得下派任务。",
                  }),
            }),
          );
        }
        if (toolName === "sendAgentMessage") {
          if (ports.sendMessage === undefined) {
            return failure(callId, "messaging-unavailable", "通信端口未装配。");
          }
          const toAgentInstanceIdentifier =
            typeof parsed["toAgentInstanceIdentifier"] === "string"
              ? parsed["toAgentInstanceIdentifier"].trim()
              : "";
          const text = typeof parsed["text"] === "string" ? parsed["text"].trim() : "";
          if (toAgentInstanceIdentifier === "" || text === "") {
            return failure(callId, "message-invalid", "收件人和消息正文不能为空。");
          }
          const sent = await ports.sendMessage({ toAgentInstanceIdentifier, text });
          return success(callId, JSON.stringify(sent));
        }
        if (toolName === "listProjectArtifacts") {
          if (ports.listArtifacts === undefined) {
            return failure(callId, "artifacts-unavailable", "文档清单端口未装配。");
          }
          return success(callId, JSON.stringify(await ports.listArtifacts()));
        }
        if (toolName === "getArtifactSummary") {
          if (ports.getArtifactSummary === undefined) {
            return failure(callId, "artifacts-unavailable", "文档清单端口未装配。");
          }
          const artifactId =
            typeof parsed["artifactId"] === "string" ? parsed["artifactId"].trim() : "";
          if (artifactId === "") {
            return failure(callId, "artifact-id-required", "artifactId 不能为空。");
          }
          return success(callId, JSON.stringify(await ports.getArtifactSummary(artifactId)));
        }
        if (toolName === "presentArtifact") {
          if (ports.presentArtifact === undefined) {
            return failure(callId, "artifacts-unavailable", "文档呈现端口未装配。");
          }
          const artifactId =
            typeof parsed["artifactId"] === "string" ? parsed["artifactId"].trim() : "";
          if (artifactId === "") {
            return failure(callId, "artifact-id-required", "artifactId 不能为空。");
          }
          return success(
            callId,
            JSON.stringify(
              await ports.presentArtifact({
                artifactId,
                ...(typeof parsed["sectionAnchor"] === "string" &&
                parsed["sectionAnchor"].trim() !== ""
                  ? { sectionAnchor: parsed["sectionAnchor"].trim() }
                  : {}),
              }),
            ),
          );
        }
        if (toolName === "getProjectOverview") {
          if (ports.getProjectOverview === undefined) {
            return failure(callId, "overview-unavailable", "项目总览端口未装配。");
          }
          return success(callId, JSON.stringify(await ports.getProjectOverview()));
        }
        if (toolName === "createAuthorizationEnvelope") {
          if (ports.createAuthorizationEnvelope === undefined) {
            return failure(callId, "authorization-envelope-unavailable", "授权信封端口未装配。");
          }
          const intentSummary = parsed["intentSummary"];
          const allowedCapabilities = parsed["allowedCapabilities"];
          const allowedWriteRoots = parsed["allowedWriteRoots"];
          const allowedNetworkEndpoints = parsed["allowedNetworkEndpoints"] ?? [];
          const maximumRisk = parsed["maximumRisk"];
          if (
            typeof intentSummary !== "string" ||
            !Array.isArray(allowedCapabilities) ||
            !Array.isArray(allowedWriteRoots) ||
            !Array.isArray(allowedNetworkEndpoints) ||
            (maximumRisk !== "low" && maximumRisk !== "medium" && maximumRisk !== "high")
          ) {
            return failure(callId, "tool-arguments-invalid", "授权信封参数非法");
          }
          return success(
            callId,
            JSON.stringify(await ports.createAuthorizationEnvelope({
              intentSummary,
              allowedCapabilities: allowedCapabilities.map(String),
              allowedWriteRoots: allowedWriteRoots.map(String),
              allowedNetworkEndpoints: allowedNetworkEndpoints.map(String),
              maximumInstallBytes: Number(parsed["maximumInstallBytes"]),
              maximumDurationSeconds: Number(parsed["maximumDurationSeconds"]),
              maximumRisk,
              isIrreversibleAllowed: parsed["isIrreversibleAllowed"] === true,
              isAdministratorAllowed: parsed["isAdministratorAllowed"] === true,
            })),
          );
        }
        if (toolName === "presentAuthorizationSummary") {
          const summary = parsed["summary"];
          if (summary === null || typeof summary !== "object" || Array.isArray(summary)) {
            return failure(callId, "tool-arguments-invalid", "summary 必须是对象");
          }
          const record = summary as Record<string, unknown>;
          if (typeof record["title"] !== "string" || typeof record["purpose"] !== "string") {
            return failure(callId, "tool-arguments-invalid", "summary 缺少 title/purpose");
          }
          const status = record["status"];
          if (status !== "ready" && status !== "needs-user-decision" && status !== "blocked") {
            return failure(callId, "tool-arguments-invalid", "summary.status 非法");
          }
          return success(callId, JSON.stringify({ kind: "authorization-summary", summary: record }));
        }
        if (toolName === "getExecutionSummary") {
          if (ports.getExecutionSummary === undefined) {
            return failure(callId, "execution-summary-unavailable", "执行摘要端口未装配。");
          }
          const requestIdentifier = parsed["requestIdentifier"];
          if (typeof requestIdentifier !== "string" || requestIdentifier.trim() === "") {
            return failure(callId, "tool-arguments-invalid", "requestIdentifier 不能为空");
          }
          const summary = await ports.getExecutionSummary(requestIdentifier);
          if (summary === null) {
            return failure(callId, "execution-summary-missing", "执行摘要不存在");
          }
          return success(callId, JSON.stringify(summary));
        }
        if (toolName === "presentExecutionSummary") {
          const summary = parsed["summary"];
          if (summary === null || typeof summary !== "object" || Array.isArray(summary)) {
            return failure(callId, "tool-arguments-invalid", "summary 必须是对象");
          }
          const record = summary as Record<string, unknown>;
          if (typeof record["title"] !== "string" || typeof record["message"] !== "string") {
            return failure(callId, "tool-arguments-invalid", "summary 缺少 title/message");
          }
          if (record["outcome"] !== "completed" && record["outcome"] !== "failed" && record["outcome"] !== "blocked") {
            return failure(callId, "tool-arguments-invalid", "summary.outcome 非法");
          }
          return success(callId, JSON.stringify({ kind: "execution-summary", summary: record }));
        }
        if (toolName === "readConversationHistory") {
          if (ports.readConversationHistory === undefined) {
            return failure(callId, "history-unavailable", "历史读取端口未装配。");
          }
          const rawLimit = parsed["limit"];
          const limit =
            typeof rawLimit === "number" && Number.isFinite(rawLimit)
              ? Math.max(1, Math.min(20, Math.floor(rawLimit)))
              : 8;
          return success(
            callId,
            JSON.stringify(await ports.readConversationHistory({ limit })),
          );
        }
        if (toolName === "requestCrossProjectCommunication") {
          if (ports.sendCrossProjectMessage === undefined) {
            return failure(callId, "cross-project-unavailable", "跨项目通信端口未装配。");
          }
          const targetProjectIdentifier =
            typeof parsed["targetProjectIdentifier"] === "string"
              ? parsed["targetProjectIdentifier"].trim()
              : "";
          const toAgentInstanceIdentifier =
            typeof parsed["toAgentInstanceIdentifier"] === "string"
              ? parsed["toAgentInstanceIdentifier"].trim()
              : "";
          const text = typeof parsed["text"] === "string" ? parsed["text"].trim() : "";
          if (targetProjectIdentifier === "" || toAgentInstanceIdentifier === "" || text === "") {
            return failure(callId, "cross-project-message-invalid", "目标项目、收件人和正文不能为空。");
          }
          const sent = await ports.sendCrossProjectMessage({
            targetProjectIdentifier,
            toAgentInstanceIdentifier,
            text,
          });
          return success(callId, JSON.stringify(sent));
        }
        if (toolName === "replyToUser") {
          if (ports.replyToUser === undefined) {
            return failure(callId, "reply-unavailable", "用户回复端口未装配。");
          }
          const text = typeof parsed["text"] === "string" ? parsed["text"].trim() : "";
          if (text === "") {
            return failure(callId, "reply-invalid", "回复正文不能为空。");
          }
          const kindRaw = parsed["kind"];
          const kind = kindRaw === "progress" || kindRaw === "ack" ? kindRaw : "answer";
          return success(callId, JSON.stringify(await ports.replyToUser({ text, kind })));
        }
        if (toolName === "readAgentInbox") {
          if (ports.readInbox === undefined) {
            return failure(callId, "messaging-unavailable", "通信端口未装配。");
          }
          return success(callId, JSON.stringify(await ports.readInbox()));
        }
        if (toolName === "removeSecondaryAgent") {
          const identifier =
            typeof parsed["agentInstanceIdentifier"] === "string"
              ? parsed["agentInstanceIdentifier"].trim()
              : "";
          if (identifier === "") {
            return failure(callId, "agent-identifier-required", "agentInstanceIdentifier 不能为空。");
          }
          await ports.removeAgent(identifier);
          return success(callId, JSON.stringify({ removed: identifier }));
        }
        return failure(callId, "main-tool-unknown", "未知的主 Agent 工具：" + toolName);
      } catch (error) {
        return failure(callId, "main-tool-failed", error instanceof Error ? error.message : String(error));
      }
    },
  };
}

export function createSecondaryAgentIdentifier(): string {
  return "agent-" + randomUUID().slice(0, 8);
}
