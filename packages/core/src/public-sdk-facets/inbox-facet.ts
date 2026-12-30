/**
 * Agent 收件箱投递与唤醒子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 deliverAgentInboxMessageAndWake（行为/签名/错误码逐字保留）：投递消息到收件箱、
 * 对未回收且存在的 Agent 去重唤醒（agent-inbox-wake 会话）、回写 mission 关联。
 */
import type { AgentMode } from "../core/types.js";
import { AgentCreationRegistry } from "../orchestration/agent-parent-binding-store.js";
import { AgentProfileRegistry } from "../orchestration/agent-profile-registry.js";
import { CollaborationInboxStore } from "../orchestration/collaboration-inbox-store.js";
import type { MissionOrigin } from "../orchestration/mission-manager.js";
import type { PublicAstarrayEvent, PublicSessionState } from "../public-sdk-types.js";
import type { SubmissionFacet } from "./submission-facet.js";

type SubmitTaskInput = Parameters<SubmissionFacet["submitTask"]>[0];
type SubmitTaskResult = Awaited<ReturnType<SubmissionFacet["submitTask"]>>;

export interface InboxFacetHost {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  readonly stateDirectory: string | null;
  readonly sessionStates: Map<string, PublicSessionState>;
  readonly agentInboxWakeInFlightMessageIds: Set<string>;
  readonly runtime: {
    readonly controller: {
      getCurrentMode(): AgentMode;
      registerDelegatedChildrenAndCheckSummary?: (
        parentMissionIdentifier: string,
        childMissionIdentifiers: ReadonlyArray<string>,
      ) => Promise<unknown>;
      noteDelegatedChildMission?: (
        parentMissionIdentifier: string,
        childMissionIdentifier: string,
      ) => void;
    };
  };
  resolveProjectWorkspaceRootPath(projectIdentifier: string | null | undefined): Promise<string | undefined>;
  submitTask(input: SubmitTaskInput): Promise<SubmitTaskResult>;
  emit(event: PublicAstarrayEvent): void;
  nextSessionEventRevision(sessionId: string): number;
  nextEventIdempotencyId(): string;
  createPublicError(errorCode: string, message: string): Error;
}

export class InboxFacet {
  constructor(private readonly host: InboxFacetHost) {}

async deliverAgentInboxMessageAndWake(input: {
    readonly sessionId: string;
    readonly fromAgentInstanceIdentifier: string;
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
    readonly workspaceRootPath?: string;
    /** 发送方当前主回合 mission 标识（宿主透传；仅 agent-delegation 时用于登记父子关系）。 */
    readonly parentMissionIdentifier?: string;
    /** 消息来源（默认 agent-delegation；非委派/聊天消息传 { kind: "user" } 时不登记委派关系）。 */
    readonly origin?: MissionOrigin;
  }): Promise<{ readonly messageIdentifier: string }> {
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const stateDirectory = this.host.stateDirectory;
    if (!this.host.sessionStates.has(input.sessionId)) {
      this.createSession({ sessionId: input.sessionId, mode: this.host.runtime.controller.getCurrentMode() });
    }
    const store = new CollaborationInboxStore({ baseDirectory: stateDirectory });
    const current = await store.read(input.toAgentInstanceIdentifier);
    if (current.kind === "invalid") {
      throw this.host.createPublicError("inbox-corrupted", "收件箱损坏：" + current.reason);
    }
    const { randomUUID } = await import("node:crypto");
    const messageIdentifier = "agent-message-" + randomUUID().slice(0, 8);
    const nowIso = new Date().toISOString();
    await store.save(input.toAgentInstanceIdentifier, {
      expectedRevision: current.kind === "valid" ? current.snapshot.revision : 0,
      updatedAtIso: nowIso,
      messages: [
        ...(current.kind === "valid" ? current.snapshot.messages : []),
        {
          messageIdentifier,
          correlationIdentifier: messageIdentifier,
          recipientAgentInstanceId: input.toAgentInstanceIdentifier,
          senderAgentInstanceId: input.fromAgentInstanceIdentifier,
          originalSourceAgentInstanceId: input.fromAgentInstanceIdentifier,
          isRelayedRequest: false,
          taskIdentifier: "agent-message-" + messageIdentifier,
          missionIdentifier: null,
          replyToMessageIdentifier: null,
          artifactReferenceStatus: "not-provided",
          summary: input.text,
          receivedAtIso: nowIso,
          authorizationEpoch: 0,
          state: "received",
          deliveryAttemptCount: 0,
          lastFailureAtIso: null,
          deliveredAtIso: null,
          processedAtIso: null,
          completedAtIso: null,
          duplicateDeliveryCount: 0,
        },
      ],
    });

    const creationRecord = await new AgentCreationRegistry({ stateDirectory })
      .getRecord(input.toAgentInstanceIdentifier)
      .catch(() => null);
    if (creationRecord === null || creationRecord.recycledAtIso !== null) {
      return { messageIdentifier };
    }
    if (this.host.agentInboxWakeInFlightMessageIds.has(messageIdentifier)) {
      return { messageIdentifier };
    }
    this.host.agentInboxWakeInFlightMessageIds.add(messageIdentifier);
    try {
      const wakeSessionId = "agent-inbox-wake";
      if (!this.host.sessionStates.has(wakeSessionId)) {
        this.createSession({
          sessionId: wakeSessionId,
          mode: this.host.runtime.controller.getCurrentMode(),
        });
      }
      const recipientProfile = await new AgentProfileRegistry({ stateDirectory })
        .get(input.toAgentInstanceIdentifier)
        .catch(() => null);
      const wakePrompt = [
        `请处理发给你的收件箱消息（消息编号 ${messageIdentifier}，发件人 ${input.fromAgentInstanceIdentifier}）：`,
        input.text,
        "这是本次唤醒你处理的任务内容；请据此执行与答复，不要仅复述收件动作。",
      ].join("\n");
      const resolvedWakeWorkspaceRoot =
        input.workspaceRootPath ??
        (await this.host.resolveProjectWorkspaceRootPath(
          recipientProfile?.projectIdentifier ?? null,
        ));
      const effectiveOrigin: MissionOrigin =
        input.origin ?? {
          kind: "agent-delegation",
          agentInstanceId: input.fromAgentInstanceIdentifier,
        };
      const submitted = await this.host.submitTask({
        sessionId: wakeSessionId,
        taskIdentifier: "inbox-wake-" + messageIdentifier,
        prompt: wakePrompt,
        idempotencyKey: "agent-inbox-wake:" + messageIdentifier,
        origin: effectiveOrigin,
        targetAgentInstanceIdentifier: input.toAgentInstanceIdentifier,
        ...(recipientProfile?.projectIdentifier !== null &&
        recipientProfile?.projectIdentifier !== undefined
          ? { projectIdentifier: recipientProfile.projectIdentifier }
          : {}),
        ...(resolvedWakeWorkspaceRoot !== undefined
          ? { workspaceRootPath: resolvedWakeWorkspaceRoot }
          : {}),
        ...(recipientProfile !== null &&
        recipientProfile !== undefined &&
        recipientProfile.hierarchyLevel >= 2
          ? { responsibleSecondaryAgentInstanceId: input.toAgentInstanceIdentifier }
          : {}),
      });
      if (submitted.missionIdentifier !== null && submitted.missionIdentifier !== undefined) {
        const wakeMissionIdentifier = submitted.missionIdentifier;
        // 回写关联失败不推翻已建好的 mission（只影响观察关联，不影响执行）。
        await (async () => {
          const latest = await store.read(input.toAgentInstanceIdentifier);
          if (latest.kind !== "valid") return;
          await store.save(input.toAgentInstanceIdentifier, {
            expectedRevision: latest.snapshot.revision,
            updatedAtIso: new Date().toISOString(),
            messages: latest.snapshot.messages.map((message) =>
              message.messageIdentifier === messageIdentifier
                ? {
                    ...message,
                    missionIdentifier: wakeMissionIdentifier,
                    state: "delivered",
                    deliveredAtIso: new Date().toISOString(),
                  }
                : message,
            ),
          });
        })().catch(() => undefined);

        const parentMissionIdentifier = input.parentMissionIdentifier;
        if (
          effectiveOrigin.kind === "agent-delegation" &&
          typeof parentMissionIdentifier === "string" &&
          parentMissionIdentifier.trim() !== "" &&
          parentMissionIdentifier !== wakeMissionIdentifier
        ) {
          const controller = this.host.runtime.controller;
          if (typeof controller.registerDelegatedChildrenAndCheckSummary === "function") {
            await controller
              .registerDelegatedChildrenAndCheckSummary(
                parentMissionIdentifier,
                [wakeMissionIdentifier],
              )
              .catch(() => undefined);
          } else if (typeof controller.noteDelegatedChildMission === "function") {
            try {
              controller.noteDelegatedChildMission(parentMissionIdentifier, wakeMissionIdentifier);
            } catch {
              // 关系登记失败不影响已受理的收件人唤醒
            }
          }
        }
      }
    } finally {
      this.host.agentInboxWakeInFlightMessageIds.delete(messageIdentifier);
    }
    return { messageIdentifier };
  }

async readAgentInbox(input: {
    readonly sessionId: string;
    readonly agentInstanceIdentifier: string;
  }): Promise<
    ReadonlyArray<{
      readonly messageIdentifier: string;
      readonly senderAgentInstanceIdentifier: string;
      readonly summary: string;
      readonly receivedAtIso: string;
    }>
  > {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) return [];
    const current = await new CollaborationInboxStore({
      baseDirectory: this.host.stateDirectory,
    }).read(input.agentInstanceIdentifier);
    if (current.kind !== "valid") return [];
    return current.snapshot.messages.map((message) => ({
      messageIdentifier: message.messageIdentifier,
      senderAgentInstanceIdentifier: message.senderAgentInstanceId,
      summary: message.summary,
      receivedAtIso: message.receivedAtIso,
    }));
  }

createSession(input: { sessionId: string; mode: AgentMode }): PublicSessionState {
    this.host.assertOpen();
    if (this.host.sessionStates.has(input.sessionId)) {
      throw this.host.createPublicError(
        "session-already-exists",
        "会话已存在: " + input.sessionId,
      );
    }
    if (input.mode !== this.host.runtime.controller.getCurrentMode()) {
      throw this.host.createPublicError(
        "mode-mismatch",
        "会话模式与应用模式不一致: " + input.mode,
      );
    }
    const state: PublicSessionState = {
      sessionId: input.sessionId,
      mode: input.mode,
      status: "idle",
    };
    this.host.sessionStates.set(input.sessionId, state);
    this.host.emit({
      eventType: "session-status",
      sessionId: input.sessionId,
      status: "idle",
      revision: this.host.nextSessionEventRevision(input.sessionId),
      idempotencyId: this.host.nextEventIdempotencyId(),
    });
    return { ...state };
  }

async sendAgentMessage(input: {
    readonly sessionId: string;
    readonly fromAgentInstanceIdentifier: string;
    readonly toAgentInstanceIdentifier: string;
    readonly text: string;
    /** 调用方已知的发送方任务工作区根（优先于项目根解析）。 */
    readonly workspaceRootPath?: string;
  }): Promise<{ readonly messageIdentifier: string }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    return await this.deliverAgentInboxMessageAndWake(input);
  }
}
