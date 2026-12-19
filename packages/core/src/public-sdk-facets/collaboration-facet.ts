/**
 * 协作请求子门面（2026-12-19，拆分自 public-sdk.ts）。
 *
 * 从 \`AstarrayApplicationFacade\` 抽出 \`sendCollaborationRequest\`（行为/签名/错误码逐字保留）。
 */
import type { AgentRole } from "../core/types.js";
import { AgentCreationRegistry } from "../orchestration/agent-parent-binding-store.js";
import { CollaborationInboxStore } from "../orchestration/collaboration-inbox-store.js";
import { CollaborationOutboxTransport } from "../orchestration/collaboration-outbox-transport.js";
import type { CrossProjectAuthorizationStore } from "../orchestration/cross-project-authorization-store.js";
import {
  sendCollaborationRequest,
  type CollaborationRequestOutcome,
} from "../orchestration/collaboration-request-service.js";

export interface CollaborationFacetHost {
  readonly stateDirectory: string | null;
  getCrossProjectAuthorizationStore(): Promise<CrossProjectAuthorizationStore>;
  createPublicError(errorCode: string, message: string): Error;
}

export class CollaborationFacet {
  constructor(private readonly host: CollaborationFacetHost) {}

async sendCollaborationRequest(input: {
    readonly senderAgentInstanceIdentifier: string;
    readonly senderRole?: AgentRole | null;
    readonly recipientAgentInstanceIdentifier: string;
    readonly taskIdentifier: string;
    readonly summary: string;
    readonly missionIdentifier?: string | null;
    readonly requestIdentifier?: string | null;
    readonly replyToMessageIdentifier?: string | null;
    readonly artifactReferences?: ReadonlyArray<{
      readonly artifactIdentifier: string;
      readonly revision: number;
    }>;
    readonly projectScope: "same-project" | "cross-project";
    readonly authorizationIdentifier?: string | null;
    readonly sourceProjectIdentifier?: string | null;
    readonly targetProjectIdentifier?: string | null;
  }): Promise<CollaborationRequestOutcome> {
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "missing-state-directory",
        "未配置状态目录：无法发送协作请求",
      );
    }
    const registry = new AgentCreationRegistry({ stateDirectory: this.host.stateDirectory });
    return sendCollaborationRequest(
      {
        inboxStore: new CollaborationInboxStore({ baseDirectory: this.host.stateDirectory }),
        authorizationStore: await this.host.getCrossProjectAuthorizationStore(),
        transport: new CollaborationOutboxTransport({ baseDirectory: this.host.stateDirectory }),
        isRecipientKnown: async (agentInstanceId) => {
          const record = await registry.getRecord(agentInstanceId);
          return record !== null && record.recycledAtIso === null;
        },
        uniqueParentOf: async (agentInstanceId) => {
          const record = await registry.getRecord(agentInstanceId);
          return record?.createdByAgentInstanceId ?? null;
        },
      },
      {
        senderAgentInstanceId: input.senderAgentInstanceIdentifier,
        ...(input.senderRole === null || input.senderRole === undefined
          ? {}
          : { senderRole: input.senderRole }),
        recipientAgentInstanceId: input.recipientAgentInstanceIdentifier,
        taskIdentifier: input.taskIdentifier,
        summary: input.summary,
        nowIso: new Date().toISOString(),
        projectScope: input.projectScope,
        ...(input.missionIdentifier === null || input.missionIdentifier === undefined
          ? {}
          : { missionIdentifier: input.missionIdentifier }),
        ...(input.requestIdentifier === null || input.requestIdentifier === undefined
          ? {}
          : { requestIdentifier: input.requestIdentifier }),
        ...(input.replyToMessageIdentifier === null ||
        input.replyToMessageIdentifier === undefined
          ? {}
          : { replyToMessageIdentifier: input.replyToMessageIdentifier }),
        ...(input.artifactReferences === undefined
          ? {}
          : { artifactReferences: input.artifactReferences }),
        ...(input.authorizationIdentifier === null || input.authorizationIdentifier === undefined
          ? {}
          : { authorizationIdentifier: input.authorizationIdentifier }),
        ...(input.sourceProjectIdentifier === null ||
        input.sourceProjectIdentifier === undefined
          ? {}
          : { sourceProjectIdentifier: input.sourceProjectIdentifier }),
        ...(input.targetProjectIdentifier === null ||
        input.targetProjectIdentifier === undefined
          ? {}
          : { targetProjectIdentifier: input.targetProjectIdentifier }),
      },
    );
  }
}
