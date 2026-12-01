/**
 * COMM-01-02 / 用户决策（2026-12-01）：不可投递路由接线反例。
 */
import { describe, expect, it, vi } from "vitest";

import { createUndeliverableRoutingHandler } from "../../../packages/core/src/feedback-process/undeliverable-routing-wiring.js";
import type { JournaledMessage } from "../../../packages/core/src/feedback-process/mailbox-journal.js";

function message(input: {
  recipientId: string;
  sender?: string | null;
  idempotencyKey?: string;
}): JournaledMessage {
  return {
    messageId: "message-1",
    recipientId: input.recipientId,
    priority: "instruction",
    idempotencyKey: input.idempotencyKey ?? "task/1/1",
    createdAtIso: "2026-12-01T00:00:00.000Z",
    payload: { kind: "success", summary: "SECRET_BODY" },
    sequence: 1,
    delivered: false,
    source:
      input.sender === null
        ? { sourceType: "system", sourceIdentifier: "system-1", componentName: "test" }
        : { sourceType: "agent", agentInstanceId: input.sender ?? "sender-agent", agentRole: "tertiary" },
  } as unknown as JournaledMessage;
}

function ports(input: {
  known: string[];
  creators?: Record<string, string | null>;
  failEnqueue?: boolean;
}) {
  const notices: unknown[] = [];
  const pending: unknown[] = [];
  const stderr: string[] = [];
  return {
    notices,
    pending,
    stderr,
    value: {
      isAddressKnown: async (agentInstanceId: string) => input.known.includes(agentInstanceId),
      resolveCreator: async (agentInstanceId: string) => input.creators?.[agentInstanceId] ?? null,
      enqueueNotice: vi.fn(async (notice: unknown) => {
        if (input.failEnqueue === true) throw new Error("入队失败");
        notices.push(notice);
      }),
      appendUserPending: vi.fn(async (item: unknown) => {
        pending.push(item);
      }),
      nowIso: () => "2026-12-01T00:00:00.000Z",
      writeStderr: (text: string) => stderr.push(text),
    },
  };
}

describe("不可投递路由接线", () => {
  it("① 发件人可用 ⇒ 通知入队（收件人为发件人）", async () => {
    const harness = ports({ known: ["sender-agent"] });
    const handler = createUndeliverableRoutingHandler(harness.value);
    expect(await handler(message({ recipientId: "gone-agent" }))).toBe("notice-enqueued");
    expect(harness.notices).toHaveLength(1);
    expect((harness.notices[0] as { recipientId: string }).recipientId).toBe("sender-agent");
  });

  it("② 发件人不可用但上级可用 ⇒ 通知上级", async () => {
    const harness = ports({
      known: ["parent-agent"],
      creators: { "sender-agent": "parent-agent", "parent-agent": null },
    });
    const handler = createUndeliverableRoutingHandler(harness.value);
    await handler(message({ recipientId: "gone-agent" }));
    expect((harness.notices[0] as { recipientId: string }).recipientId).toBe("parent-agent");
  });

  it("③ 链上全不可用 ⇒ 写待用户处理项（不抛错）", async () => {
    const harness = ports({ known: [], creators: { "sender-agent": null } });
    const handler = createUndeliverableRoutingHandler(harness.value);
    expect(await handler(message({ recipientId: "gone-agent" }))).toBe("user-pending-recorded");
    expect(harness.pending).toHaveLength(1);
  });

  it("④ 输入本身是通知 ⇒ 跳过（不级联上报，防环）", async () => {
    const harness = ports({ known: [] });
    const handler = createUndeliverableRoutingHandler(harness.value);
    expect(
      await handler(
        message({ recipientId: "gone-agent", idempotencyKey: "undeliverable-notice/message-1/target" }),
      ),
    ).toBe("skipped-notice");
    expect(harness.notices).toHaveLength(0);
    expect(harness.pending).toHaveLength(0);
  });

  it("⑤ 入队异常 ⇒ routing-failed 且记录 stderr（不抛出）", async () => {
    const harness = ports({ known: ["sender-agent"], failEnqueue: true });
    const handler = createUndeliverableRoutingHandler(harness.value);
    expect(await handler(message({ recipientId: "gone-agent" }))).toBe("routing-failed");
    expect(harness.stderr.length).toBe(1);
  });

  it("⑥ 系统来源消息（无发件 Agent）⇒ 直接从收件人上溯；到顶转待办", async () => {
    const harness = ports({ known: [], creators: { "gone-agent": null } });
    const handler = createUndeliverableRoutingHandler(harness.value);
    expect(await handler(message({ recipientId: "gone-agent", sender: null }))).toBe(
      "user-pending-recorded",
    );
  });
});
