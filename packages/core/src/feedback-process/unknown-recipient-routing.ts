/**
 * COMM-01-02（2026-12-01，用户决策）：**未知收件人的上报路由**（纯判定）。
 *
 * 用户决策：
 * 1. 已知地址口径 = **状态表 OR 登记表**（并集）；
 * 2. 收件 Agent 不存在 ⇒ 把**具体原因**回给**发件人**；
 * 3. 发件人也不存在 ⇒ 沿 `createdBy` **逐级上报**；
 * 4. 一路上到顶仍无人 ⇒ **兜底为"待用户处理项"并送达用户**。
 *
 * 本模块只做"该通知谁"的判定，**不发送、不写盘、不改状态**（由调用方接线）。
 */

export const UNKNOWN_RECIPIENT_REASON_CODE = "recipient-address-unknown";
export const DEFAULT_MAXIMUM_ESCALATION_DEPTH = 16;

export interface UnknownRecipientRoutingPorts {
  /** 该地址当前是否可投递（并集口径由调用方决定：状态表 OR 登记表）。 */
  isAddressKnown(agentInstanceId: string): Promise<boolean>;
  /** 创建来源（`null` = 用户/控制面直接创建 ⇒ 上报到顶）。 */
  resolveCreator(agentInstanceId: string): Promise<string | null>;
}

export interface UnknownRecipientRoutingInput {
  readonly recipientAgentInstanceId: string;
  /** 原消息发送者；系统消息可为 `null`。 */
  readonly senderAgentInstanceId: string | null;
  readonly ports: UnknownRecipientRoutingPorts;
  readonly maximumEscalationDepth?: number;
  /** 触发路由的原始原因码（缺省 `recipient-address-unknown`）。 */
  readonly reasonCode?: string;
}

export type UnknownRecipientRoutingDecision =
  | {
      readonly kind: "notify-sender";
      readonly notifyAgentInstanceId: string;
      readonly recipientAgentInstanceId: string;
      readonly reasonCode: string;
      readonly reason: string;
      readonly investigationChain: ReadonlyArray<string>;
    }
  | {
      readonly kind: "escalate-to-parent";
      readonly notifyAgentInstanceId: string;
      readonly recipientAgentInstanceId: string;
      readonly reasonCode: string;
      readonly reason: string;
      readonly investigationChain: ReadonlyArray<string>;
    }
  | {
      readonly kind: "leave-for-user";
      readonly recipientAgentInstanceId: string;
      readonly reasonCode: string;
      readonly reason: string;
      /** 从发件人往上走过的链（含判为不可用的地址），便于用户理解。 */
      readonly investigationChain: ReadonlyArray<string>;
    };

function describe(recipientAgentInstanceId: string, reasonCode: string): string {
  return `收件 ${recipientAgentInstanceId} 不是可投递地址（${reasonCode}）：消息未投递，按上报链处理。`;
}

/**
 * 判定未知收件人的通知去向。
 *
 * 顺序（严格按用户决策）：
 * ① 发件人存在且可用 ⇒ 通知发件人（带具体原因）；
 * ② 否则从发件人（或收件人，若没有发件人）沿 `createdBy` 逐级向上，**第一个可用的上级**获通知；
 * ③ 到顶（`createdBy === null`）、深度超限或出现环 ⇒ **留待用户处理**。
 */
export async function resolveUnknownRecipientRouting(
  input: UnknownRecipientRoutingInput,
): Promise<UnknownRecipientRoutingDecision> {
  const reasonCode = input.reasonCode ?? UNKNOWN_RECIPIENT_REASON_CODE;
  const reason = describe(input.recipientAgentInstanceId, reasonCode);
  const maximumDepth = input.maximumEscalationDepth ?? DEFAULT_MAXIMUM_ESCALATION_DEPTH;
  const chain: string[] = [];

  const sender = input.senderAgentInstanceId?.trim() ?? "";
  if (sender !== "" && (await input.ports.isAddressKnown(sender))) {
    return {
      kind: "notify-sender",
      notifyAgentInstanceId: sender,
      recipientAgentInstanceId: input.recipientAgentInstanceId,
      reasonCode,
      reason,
      investigationChain: [input.recipientAgentInstanceId],
    };
  }

  /** ②/③：从发件人（若有）或收件人开始向上找第一个可用地址。 */
  let cursor: string | null =
    sender !== "" ? sender : input.recipientAgentInstanceId;
  const visited = new Set<string>();
  for (let depth = 0; depth < maximumDepth; depth += 1) {
    if (cursor === null || cursor.trim() === "") break;
    if (visited.has(cursor)) {
      return {
        kind: "leave-for-user",
        recipientAgentInstanceId: input.recipientAgentInstanceId,
        reasonCode: "creator-chain-cycle",
        reason: `上报链出现环（${[...visited, cursor].join(" → ")}）：停止自动上报，留待用户处理。`,
        investigationChain: [...chain],
      };
    }
    visited.add(cursor);
    chain.push(cursor);
    if (await input.ports.isAddressKnown(cursor)) {
      return {
        kind: "escalate-to-parent",
        notifyAgentInstanceId: cursor,
        recipientAgentInstanceId: input.recipientAgentInstanceId,
        reasonCode,
        reason,
        investigationChain: [...chain],
      };
    }
    cursor = await input.ports.resolveCreator(cursor);
  }

  return {
    kind: "leave-for-user",
    recipientAgentInstanceId: input.recipientAgentInstanceId,
    reasonCode: cursor === null ? "no-reachable-superior" : "escalation-depth-exceeded",
    reason:
      cursor === null
        ? `收件 ${input.recipientAgentInstanceId} 与发件人上报链均不可用（已到创建根）：转"待用户处理"。`
        : `收件 ${input.recipientAgentInstanceId} 的上报链超过最大深度 ${String(maximumDepth)}：转"待用户处理"。`,
    investigationChain: [...chain],
  };
}
