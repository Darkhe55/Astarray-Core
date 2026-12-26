/**
 * 显式管理/通信命令子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 tryExplicitMainAgentCommand（行为/签名逐字保留）：Provider 不可靠地忽略 tool_choice 时，
 * 明确动作（跨项目发送、发送、读收件箱、创建/移出/列出次级 Agent）走确定性通道。
 */
import type { MainAgentFacet } from "./main-agent-facet.js";

/**
 * V19-P0-2：显式「创建次级」捷径只接纯创建命令。
 * 剥离名称说明、创建动词、层级/工具名、量词、礼貌前缀与空白标点后仍有剩余 ⇒ 视为携带任务内容。
 */
function isPureSecondaryCreationCommand(text: string): boolean {
  const remainder = text
    .replace(/(?:名字叫|名称[:：=]?|叫)\s*[^\s，。]+/g, "")
    .replace(/创建|新建|添加/g, "")
    .replace(/次级/g, "")
    .replace(/agent/gi, "")
    .replace(/请帮我|麻烦你|帮我|给我|替我|麻烦|请/g, "")
    .replace(/一名|一位|一个|个|一/g, "")
    .replace(/[\s，。,.、：:;；!！?？（）()【】"“”'‘’]+/g, "");
  return remainder === "";
}

type ReplyInput = Parameters<MainAgentFacet["submitMainAgentReply"]>[0];
type ReplyResult = Awaited<ReturnType<MainAgentFacet["submitMainAgentReply"]>>;

export interface ExplicitCommandFacetHost {
  submitMainAgentReply(input: ReplyInput): Promise<ReplyResult>;
  sendCrossProjectMessage(input: {
    readonly sessionId: string;
    readonly fromAgentInstanceIdentifier: string;
    readonly fromProjectIdentifier?: string;
    readonly targetProjectIdentifier: string;
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
  }): Promise<{ readonly messageIdentifier: string }>;
  sendAgentMessage(input: {
    readonly sessionId: string;
    readonly fromAgentInstanceIdentifier: string;
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
    readonly workspaceRootPath?: string;
  }): Promise<{ readonly messageIdentifier: string }>;
  readAgentInbox(input: {
    readonly sessionId: string;
    readonly agentInstanceIdentifier: string;
  }): Promise<
    ReadonlyArray<{
      readonly messageIdentifier: string;
      readonly senderAgentInstanceIdentifier: string;
      readonly summary: string;
      readonly receivedAtIso: string;
    }>
  >;
  createSecondaryAgentDirect(input: {
    readonly sessionId: string;
    readonly projectIdentifier?: string;
    readonly parentAgentInstanceIdentifier: string;
    readonly displayName: string;
    readonly modelIdentifier?: string;
  }): Promise<{ readonly agentInstanceIdentifier: string }>;
  removeAgentDirect(input: {
    readonly sessionId: string;
    readonly agentInstanceIdentifier: string;
  }): Promise<void>;
  listAgentProfiles(projectIdentifier?: string): Promise<
    ReadonlyArray<{
      readonly agentInstanceIdentifier: string;
      readonly displayName: string;
      readonly hierarchyLevel: number;
      readonly parentAgentInstanceIdentifier: string | null;
    }>
  >;
}

export class ExplicitCommandFacet {
  constructor(private readonly host: ExplicitCommandFacetHost) {}

async tryExplicitMainAgentCommand(input: {
    readonly sessionId: string;
    readonly prompt: string;
    readonly projectIdentifier?: string;
    readonly conversationIdentifier?: string;
    readonly targetAgentInstanceIdentifier?: string;
  }): Promise<{ readonly kind: "reply"; readonly missionIdentifier: string; readonly taskIdentifier: string; readonly replyText: string } | null> {
    const text = input.prompt;
    const fromAgent = input.targetAgentInstanceIdentifier ?? "main-agent";
    const targetAgentMatch = text.match(/agent-[A-Za-z0-9-]+/i);
    const reply = async (
      replyText: string,
      toolEvents?: ReadonlyArray<{
        readonly toolName: string;
        readonly result: "success" | "error";
        readonly outputSummary: string;
      }>,
    ) => {
      const record = await this.host.submitMainAgentReply({
        sessionId: input.sessionId,
        prompt: text,
        replyText,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        ...(input.conversationIdentifier === undefined
          ? {}
          : { conversationIdentifier: input.conversationIdentifier }),
        ...(input.targetAgentInstanceIdentifier === undefined
          ? {}
          : { targetAgentInstanceIdentifier: input.targetAgentInstanceIdentifier }),
        ...(toolEvents === undefined ? {} : { toolEvents }),
      });
      return { kind: "reply" as const, ...record, replyText };
    };

    if (/跨项目/.test(text) && targetAgentMatch !== null) {
      const targetProjectMatch = text.match(/project-[A-Za-z0-9-]+/i);
      const targetProjectIdentifier =
        targetProjectMatch?.[0] ?? input.projectIdentifier ?? "";
      const afterColon = text.split(/[：:]/).slice(1).join("：").trim();
      if (targetProjectIdentifier === "" || afterColon === "") {
        return await reply("跨项目发送需要目标项目和正文。");
      }
      const sent = await this.host.sendCrossProjectMessage({
        sessionId: input.sessionId,
        fromAgentInstanceIdentifier: fromAgent,
        ...(input.projectIdentifier === undefined
          ? {}
          : { fromProjectIdentifier: input.projectIdentifier }),
        targetProjectIdentifier,
        toAgentInstanceIdentifier: targetAgentMatch[0],
        text: afterColon,
      });
      return await reply("已跨项目发送消息 " + sent.messageIdentifier + " 给 " + targetAgentMatch[0] + "。", [
        { toolName: "requestCrossProjectCommunication", result: "success", outputSummary: sent.messageIdentifier },
      ]);
    }
    if (/发送|发给/.test(text) && targetAgentMatch !== null) {
      const afterColon = text.split(/[：:]/).slice(1).join("：").trim();
      const messageText = afterColon === "" ? text : afterColon;
      const sent = await this.host.sendAgentMessage({
        sessionId: input.sessionId,
        fromAgentInstanceIdentifier: fromAgent,
        toAgentInstanceIdentifier: targetAgentMatch[0],
        text: messageText,
      });
      return await reply("已发送消息 " + sent.messageIdentifier + " 给 " + targetAgentMatch[0] + "。", [
        { toolName: "sendAgentMessage", result: "success", outputSummary: sent.messageIdentifier },
      ]);
    }
    if (/收件箱|读取消息/.test(text)) {
      const inbox = await this.host.readAgentInbox({
        sessionId: input.sessionId,
        agentInstanceIdentifier: fromAgent,
      });
      return await reply(
        inbox.length === 0
          ? "收件箱为空。"
          : "收件箱共 " + String(inbox.length) + " 条：\n" +
            inbox.map((message) => "- " + message.senderAgentInstanceIdentifier + "：" + message.summary).join("\n"),
      );
    }
    if (/创建|新建|添加/.test(text) && /agent|次级/i.test(text)) {
      if (!isPureSecondaryCreationCommand(text)) return null;
      const nameMatch = text.match(/(?:名字叫|名称[:：=]?|叫)\s*([^\s，。]+)/);
      const rawDisplayName = nameMatch?.[1]?.trim() || "";
      const displayName =
        rawDisplayName.replace(/^(.+?)\s*的(?:次级\s*)?agent$/iu, "$1").trim() ||
        rawDisplayName ||
        "新次级";
      const created = await this.host.createSecondaryAgentDirect({
        sessionId: input.sessionId,
        ...(input.projectIdentifier === undefined
          ? {}
          : { projectIdentifier: input.projectIdentifier }),
        parentAgentInstanceIdentifier: fromAgent,
        displayName,
      });
      return await reply("已创建次级 Agent：" + displayName + "（" + created.agentInstanceIdentifier + "）。", [
        { toolName: "createSecondaryAgent", result: "success", outputSummary: created.agentInstanceIdentifier },
      ]);
    }
    if (/移除|删除|移出/.test(text) && targetAgentMatch !== null) {
      await this.host.removeAgentDirect({
        sessionId: input.sessionId,
        agentInstanceIdentifier: targetAgentMatch[0],
      });
      return await reply("已移出工作流：" + targetAgentMatch[0] + "。", [
        { toolName: "removeSecondaryAgent", result: "success", outputSummary: targetAgentMatch[0] },
      ]);
    }
    if (/列出|哪些|查看/.test(text) && /agent|次级/i.test(text)) {
      const profiles = await this.host.listAgentProfiles(input.projectIdentifier);
      const listText =
        profiles.length === 0
          ? "项目内没有活跃 Agent。"
          : "项目内 Agent：\n" +
            profiles
              .map((profile) => "- " + profile.displayName + "（L" + String(profile.hierarchyLevel) + "，" + profile.agentInstanceIdentifier + "）")
              .join("\n");
      return await reply(listText, [
        {
          toolName: "listProjectAgents",
          result: "success",
          outputSummary: listText,
        },
      ]);
    }
    return null;
  }
}
