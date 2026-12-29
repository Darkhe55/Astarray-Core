/**
 * Mission/任务调度转发子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 dispatchDirectTask / requestRuntimeTaskInsertion / injectMissionTask / delegateAgentCommunication
 * （行为/签名逐字保留）：仅做 assertOpen 校验后转发到 runtime 的对应方法。
 */
import type {
  DelegatedAgentCommunicationGrant,
  DelegatedMessageType,
} from "../orchestration/agent-communication-delegation.js";

export interface MissionTaskFacetHost {
  assertOpen(): void;
  readonly runtime: {
    readonly controller: {
      dispatchDirectTask(
        input: Parameters<MissionTaskFacet["dispatchDirectTask"]>[0],
      ): ReturnType<MissionTaskFacet["dispatchDirectTask"]>;
      requestRuntimeTaskInsertion(
        payload: unknown,
      ): ReturnType<MissionTaskFacet["requestRuntimeTaskInsertion"]>;
      createCommunicationDelegationGrant(
        input: Parameters<MissionTaskFacet["delegateAgentCommunication"]>[0],
      ): DelegatedAgentCommunicationGrant;
    };
    injectMissionTask(
      missionIdentifier: string,
      node: Parameters<MissionTaskFacet["injectMissionTask"]>[1],
    ): ReturnType<MissionTaskFacet["injectMissionTask"]>;
  };
}

export class MissionTaskFacet {
  constructor(private readonly host: MissionTaskFacetHost) {}

async dispatchDirectTask(input: {
    readonly targetSecondaryAgentInstanceId: string;
    readonly scopeDescription: string;
    readonly originalUserInstruction: string;
    readonly acceptanceCriteria: string;
    readonly anchor: {
      readonly predecessorTaskIds: readonly string[];
      readonly successorTaskIds: readonly string[];
    };
    /** 显式附件引用哈希（`sha256:<hex>`）；无真实附件时不得用占位值凑数。 */
    readonly attachedContextReferenceHashes: readonly string[];
    readonly expectedSequenceRevision: number;
    readonly forceDispatchConfirmationText?: string | null;
    readonly eligibilityCharacteristics?: {
      readonly requiresDesignDiscussion: boolean;
      readonly modifiesArchitectureOrPublicContract: boolean;
      readonly hasUnresolvedHighRiskRuling: boolean;
      readonly requiresCrossProjectCoordination: boolean;
    };
  }): Promise<{
    readonly outcome: "dispatched" | "returned-to-main-agent";
    readonly targetSequenceId: string | null;
    readonly reason: string | null;
  }> {
    this.host.assertOpen();
    return this.host.runtime.controller.dispatchDirectTask(input);
  }

async requestRuntimeTaskInsertion(payload: unknown): Promise<{
    readonly outcome:
      | "insert-now"
      | "deferred-to-next-group"
      | "duplicate"
      | "stale-revision-rejected"
      | "invalid-anchor-rejected"
      | "idempotency-conflict"
      | "inserted"
      | "deferred-to-sequence";
    readonly reason: string;
    readonly taskSequenceIdentifier: string | null;
    readonly taskIdentifier: string | null;
  }> {
    this.host.assertOpen();
    return this.host.runtime.controller.requestRuntimeTaskInsertion(payload);
  }

injectMissionTask(
    missionIdentifier: string,
    node: {
      readonly id: string;
      readonly description: string;
      readonly dependsOn: readonly string[];
      readonly taskType: string;
      readonly toolNames: readonly string[];
    },
  ): Promise<{
    readonly outcome: "injected" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    this.host.assertOpen();
    return this.host.runtime.injectMissionTask(missionIdentifier, node);
  }

async delegateAgentCommunication(input: {
    readonly authorizationSource: string;
    readonly userDecisionReference: string;
    readonly grantorSuperiorAgentInstanceId: string;
    readonly recipientPeerAgentInstanceId: string;
    readonly targetAgentInstanceId: string;
    readonly grantorRole: "main" | "secondary" | "tertiary";
    readonly recipientRole: "main" | "secondary" | "tertiary";
    readonly targetRole: "main" | "secondary" | "tertiary";
    readonly isTargetAlive: boolean;
    readonly missionId: string;
    readonly taskScope: string | null;
    readonly allowedMessageTypes: readonly DelegatedMessageType[];
    readonly isInstructionAllowed: boolean;
    readonly replyRoute: DelegatedAgentCommunicationGrant["replyRoute"];
    readonly isCopyToGrantorRequired: boolean;
    readonly expiresAtIso: string | null;
    readonly maxInFlightMessages: number;
  }): Promise<DelegatedAgentCommunicationGrant> {
    this.host.assertOpen();
    return this.host.runtime.controller.createCommunicationDelegationGrant(input);
  }
}
