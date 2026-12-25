/**
 * 升级请示子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 queryEscalation / openEscalation（行为/签名逐字保留）。
 */
import { AgentCreationRegistry } from "../orchestration/agent-parent-binding-store.js";
import type { EscalationRecord } from "../orchestration/escalation-contract.js";
import { writeEscalationDecisionWriteBack, writeEscalationUserSubmission } from "../orchestration/escalation-user-channel-store.js";
import {
  EscalationRequestStore,
  EscalationWorkflow,
  type EscalationHandleOutcome,
  type EscalationOpenOutcome,
} from "../orchestration/escalation-workflow.js";

export interface EscalationFacetHost {
  assertOpen(): void;
  requireStateDirectory(): string;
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
    return this.createEscalationWorkflow().open({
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

createEscalationWorkflow(): EscalationWorkflow {
    const stateDirectory = this.host.requireStateDirectory();
    const registry = new AgentCreationRegistry({ stateDirectory });
    return new EscalationWorkflow({
      store: new EscalationRequestStore({ baseDirectory: stateDirectory }),
      resolveCreatorOf: async (agentInstanceId) => {
        const record = await registry.getRecord(agentInstanceId);
        return record?.createdByAgentInstanceId ?? null;
      },
      isAgentKnown: async (agentInstanceId) => {
        const record = await registry.getRecord(agentInstanceId);
        return record !== null && record.recycledAtIso === null;
      },
      /**
       * COORD-05-04（2026-11-30）：**用户呈交落盘**。
       *
       * 此前门面没有该端口 ⇒ 到达用户通道时"声称已呈交但什么也没发生"。
       * 现在至少产生**持久化呈交回执**（可复查、幂等覆盖同一请求），并返回回执标识；
       * 真实用户界面通道仍属宿主职责（GUI 侧消费该回执），不在此冒充。
       */
      onSubmitToUser: async (record) =>
        await writeEscalationUserSubmission({
          stateDirectory,
          record,
          submittedAtIso: new Date().toISOString(),
        }),
      onResolved: async (record) =>
        await writeEscalationDecisionWriteBack({
          stateDirectory,
          record,
          resolvedAtIso: new Date().toISOString(),
        }),
    });
  }

async handleEscalation(input: {
    readonly requestIdentifier: string;
    readonly expectedVersion: number;
    readonly handlerAgentInstanceId: string;
    readonly disposition: "resolved" | "forwarded" | "needs-user";
    readonly reason: string;
    readonly referencedDocumentIdentifiers: ReadonlyArray<string>;
    readonly forwardToAgentInstanceId?: string | null;
  }): Promise<EscalationHandleOutcome> {
    this.host.assertOpen();
    return this.createEscalationWorkflow().handle({
      requestIdentifier: input.requestIdentifier,
      expectedVersion: input.expectedVersion,
      handlerAgentInstanceId: input.handlerAgentInstanceId,
      disposition: input.disposition,
      reason: input.reason,
      referencedDocumentIdentifiers: input.referencedDocumentIdentifiers,
      handledAtIso: new Date().toISOString(),
      ...(input.forwardToAgentInstanceId === undefined
        ? {}
        : { forwardToAgentInstanceId: input.forwardToAgentInstanceId }),
    });
  }
}
