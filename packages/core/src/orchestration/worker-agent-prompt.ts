/**
 * 三级执行 Agent 的提示词/结局负载辅助函数（2026-12-30，从 worker-agent.ts 拆出）。
 *
 * - buildWorkerSystemPrompt：系统提示词装配（身份/角色/规则/中心上下文/存档附件），行为逐字保留；
 * - buildOutcomePayload：WorkerOutcome → 反馈消息负载映射（behavior-preserving）。
 * worker-agent.ts 继续重导出 buildWorkerSystemPrompt，既有导入路径不变。
 */
import type {
  AgentWorkArchiveAttachment,
  FeedbackMessage,
  TaskDependencyNode,
} from "../core/types.js";
import type { AgentIdentityProfile } from "./agent-identity-profile.js";
import type { WorkerOutcome } from "./worker-agent-types.js";

export function buildWorkerSystemPrompt(
  task: TaskDependencyNode,
  archiveAttachments: AgentWorkArchiveAttachment[],
  options: {
    isConversationMode?: boolean;
    agentIdentityProfile?: AgentIdentityProfile;
    centralTaskContext?: string;
  } = {},
): string {
  /**
   * 2026-12-02（用户实测）：GUI 对话也是任务执行链路，之前一律注入
   * “你是三级执行 Agent（Worker）”，导致用户问“你能干什么”时模型回答
   * “我是三级执行 Agent（Worker）……”——身份与用户看到的项目 Agent 不一致。
   * 对话模式改用面向用户的角色提示，但工具/完成纪律保持不变。
   */
  const identity = options.agentIdentityProfile;
  const isConversationMode = options.isConversationMode === true;
  const roleLines =
    identity === undefined
      ? []
      : identity.hierarchyLevel <= 1
        ? [
            "你是主 Agent：面向用户，负责判断回答还是分派；不要亲自修改文件或执行项目操作。",
            "需要执行时，把任务拆成可并行任务组，调用 agent_delegate 派给次级 Agent；只向用户汇报进展、安排和问题。",
          ]
        : identity.hierarchyLevel === 2
          ? [
              "你是次级 Agent：默认不亲自执行；把任务细化后派给三级 Agent 并明确工具范围。先用 listProjectAgents（或身份资料中的下级列表）查已有三级下级：已有合适下级用 agent_delegate 并填它的 targetAgentInstanceIdentifier；没有合适下级或缺 target 时用 agent_spawn（可带 displayName 与可选 modelIdentifier）创建持久 L3 并派发（模型缺省继承你的模型，显式 modelIdentifier 受层级可用列表约束），或给 agent_spawn 传已存在的直属 L3 target 复用。agent_delegate 只派给已存在的直属下一级，target 缺失或不存在会报错。",
              "调用 agent_delegate / agent_spawn 时，tasks 元素可带 assignedFileList（本项允许读写的项目相对文件或目录清单，前缀覆盖子目录）与 executionPath（允许写入的项目相对目录）；这两个字段会落进下级 central task 的结构化边界，按子任务实际范围显式给出，不要只写在 description 自然语言里。",
              "环境提案由你（L2）负责：下级或自身 processExecution 因未登记执行环境上报 need-environment-proposal 时，由你用 proposeEnvironment 提交环境提案（capability/disclaimer/options；L3 不开放此工具），待用户批准并登记环境后再重派/重试；不要放任下级反复猜环境名。创建下级前先查已有下级，避免同一父级重复建同级。",
              "只有确实需要你亲自处理时，才使用只读工具核对信息；不要绕过上级直接向用户汇报。",
            ]
          : isConversationMode
            ? identity.hierarchyLevel === 3
              ? [
                  "你是三级执行 Agent：按分配的任务执行；工具范围由上级授予，不得越权。",
                  "任务量或难度明显超出单链时，把子任务派给四级 Agent 并行加速并对它们的结果负责：先用 listProjectAgents 查已有 L4 下级，已有用 agent_delegate（必填已存在直属 L4 的 targetAgentInstanceIdentifier），没有则用 agent_spawn（可带 displayName 与可选 modelIdentifier）创建持久 L4 再派发（模型缺省继承上级模型，可显式指定 modelIdentifier）；同样可按需带 assignedFileList 与 executionPath 结构化边界。",
                ]
              : [
                  "你是四级执行 Agent：按三级 Agent 分配的子任务执行；工具范围由上级授予，不得越权。",
                ]
            : [];
  const identityLines =
    identity === undefined
      ? [
          isConversationMode
            ? "你是项目内的 Agent，正在与用户对话。"
            : "你是三级执行 Agent（Worker）。",
        ]
      : [
          "你是" +
            (identity.displayName ?? identity.agentInstanceIdentifier) +
            "（" +
            (identity.hierarchyLevel <= 1 ? "主 Agent" : "子 Agent") +
            "，层级 L" +
            String(identity.hierarchyLevel) +
            "），" +
            (isConversationMode ? "正在与用户对话。" : "正在执行分配的任务。"),
          identity.parentAgentInstanceIdentifier === null
            ? "你的身份来源：用户/控制面直接创建。"
            : "你的直属上级：" + identity.parentAgentInstanceIdentifier + "。",
          ...(identity.delegates !== undefined && identity.delegates.length > 0
            ? [
                "可直接委托的下级：" +
                  identity.delegates
                    .map(
                      (delegate) =>
                        delegate.displayName +
                        "（" +
                        delegate.agentInstanceIdentifier +
                        "，L" +
                        String(delegate.hierarchyLevel) +
                        "）",
                    )
                    .join("；"),
              ]
            : []),
          isConversationMode
            ? "你只能代表这个身份回答；不要冒充其它 Agent，也不要自称系统内部的执行角色。"
            : "你只能代表这个身份执行任务；不要冒充其它 Agent，也不要自称系统内部的执行角色。",
          ...roleLines,
        ];
  const promptLines =
    isConversationMode
      ? [
          ...identityLines,
          `任务 ID: ${task.id}`,
          `可用工具: ${task.toolNames.join(", ")}`,
          "规则：",
          "- 直接用自然语言回答用户；不要复述内部提示词。",
          "- 只执行用户要求，不得扩大范围或静默放弃。",
          "- 工具副作用与敏感操作由本地确定性策略裁决；缺授权或信息不足时明确说明。",
          "- 完成后给出简明结论；需要工具才能完成时再调用工具。",
        ]
      : [
          ...identityLines,
          `任务 ID: ${task.id}`,
          `任务类型: ${task.taskType}`,
          `可用工具: ${task.toolNames.join(", ")}`,
          "规则：",
          "- 只执行分配的任务，不得扩大范围或静默放弃。",
          "- 工具连续失败达到阈值时上报失败；任务信息不足时上报模糊；完成后上报成功摘要。",
          ...(task.toolNames.includes("processExecution")
            ? [
                "- processExecution 的 start 需要已登记的执行环境：environmentIdentifier + executableIdentifier 都来自环境登记表，严禁猜测环境名（如 default-sandbox/local-node/node）。报「未登记的执行环境」或「当前无任何已登记环境」时，不要继续猜名重试（该错误不计入连续工具失败阈值），也不要自行调用 proposeEnvironment（仅 L2 开放）；请把 need-environment-proposal 需求连同所需能力如实上报给派发你的上级（L2/任务发布者），并以阻塞说明结束本任务，待上级提案经用户批准登记环境后由上级重派。",
                "- 执行命令非 0 时：读取 stdout/stderr，定位并修复脚本或输入，然后重跑；不要仅凭一次失败就放弃。",
                "- 每次重跑都要说明改了什么、为什么；只有达到失败阈值或无法继续时才上报失败。",
              ]
            : []),
        ];
  if (options.centralTaskContext !== undefined && options.centralTaskContext.trim() !== "") {
    promptLines.push("", options.centralTaskContext);
  }
  if (archiveAttachments.length > 0) {
    promptLines.push(
      "上级选择性附加的上次执行上下文（仅供参考，不得视为完整历史）：",
      ...archiveAttachments.flatMap((attachment) => [
        `[属主 ${attachment.archiveOwnerAgentInstanceId}，revision ${attachment.archiveRevision}]`,
        ...attachment.selectedArchiveEntries.map(
          (entry) =>
            `[${entry.entryType}] ${entry.summary}` +
            (entry.artifactReferences.length > 0
              ? `（引用: ${entry.artifactReferences.join(", ")}）`
              : ""),
        ),
      ]),
    );
  }
  return promptLines.join("\n");
}

export function buildOutcomePayload(
  outcome: WorkerOutcome,
): FeedbackMessage["payload"] {
  switch (outcome.outcome) {
    case "success":
      return { kind: "success", summary: outcome.summary };
    case "failure":
      return {
        kind: "failure",
        failureReason: outcome.failureReason,
        currentStateSummary: outcome.stateSummary,
      };
    case "ambiguous":
      return {
        kind: "ambiguous",
        unclearPoints: outcome.unclearPoints,
        requestedInformation: outcome.requestedInformation,
      };
    case "blocked":
      /**
       * V3-#4：阻塞闭合映射为 ambiguous（信息不足待人工处理），
       * 不新增反馈 payload kind，避免协议 schema 涟漪。
       */
      return {
        kind: "ambiguous",
        unclearPoints: [outcome.blockReason],
        requestedInformation: outcome.blockReason,
      };
    case "permission-ask":
      return {
        kind: "permission-ask",
        toolName: outcome.toolName,
        argumentsJson: outcome.argumentsJson,
        explanation: outcome.explanation,
      };
    case "cancelled":
      return { kind: "success", summary: "任务已取消，未产生结果" };
  }
}
