/**
 * 升级请示子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 queryEscalation / openEscalation（行为/签名逐字保留）。
 */
import type { EscalationRecord } from "../orchestration/escalation-contract.js";
import {
  EscalationRequestStore,
  type EscalationOpenOutcome,
  type EscalationWorkflow,
} from "../orchestration/escalation-workflow.js";

export interface EscalationFacetHost {
  assertOpen(): void;
  requireStateDirectory(): string;
  createEscalationWorkflow(): EscalationWorkflow;
}

export class EscalationFacet {
  constructor(private readonly host: EscalationFacetHost) {}

async queryEscalation(input: {
    readonly requestIdentifier: string;
  }): Promise<EscalationRecord | null> {
    this.host.assertOpen();
    const store = new EscalationRequestStore({ baseDirectory: this.host.requireStateDirectory() });
    return store.get(input.requestIdentifier);
  }

async openEscalation(input: {
    readonly requestIdentifier: string;
    readonly senderAgentInstanceIdentifier: string;
    readonly originalInitiatorAgentInstanceIdentifier?: string | null;
    readonly projectIdentifier: string;
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly affectedStepIdentifiers: ReadonlyArray<string>;
    readonly questionSummary: string;
    readonly documentReferences: ReadonlyArray<{
      readonly documentIdentifier: string;
      readonly revision: number;
    }>;
    readonly proposedRecipientAgentInstanceIdentifier?: string | null;
  }): Promise<EscalationOpenOutcome> {
    this.host.assertOpen();
    return this.host.createEscalationWorkflow().open({
      requestIdentifier: input.requestIdentifier,
      senderAgentInstanceId: input.senderAgentInstanceIdentifier,
      ...(input.originalInitiatorAgentInstanceIdentifier === undefined ||
      input.originalInitiatorAgentInstanceIdentifier === null
        ? {}
        : {
            originalInitiatorAgentInstanceId:
              input.originalInitiatorAgentInstanceIdentifier,
          }),
      projectIdentifier: input.projectIdentifier,
      missionIdentifier: input.missionIdentifier,
      taskIdentifier: input.taskIdentifier,
      affectedStepIdentifiers: input.affectedStepIdentifiers,
      questionSummary: input.questionSummary,
      documentReferences: input.documentReferences,
      ...(input.proposedRecipientAgentInstanceIdentifier === undefined ||
      input.proposedRecipientAgentInstanceIdentifier === null
        ? {}
        : {
            proposedRecipientAgentInstanceId:
              input.proposedRecipientAgentInstanceIdentifier,
          }),
      nowIso: new Date().toISOString(),
    });
  }
}
