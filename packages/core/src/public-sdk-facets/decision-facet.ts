/**
 * 决策提交/用户裁决子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 submitDecisionSummary / applyUserDecision（行为/签名逐字保留）。
 */
import { TaskStore } from "../infra/task-store.js";
import { createClarificationUserChannel } from "../orchestration/clarification-decision-channel.js";
import {
  applyUserDecision as applyUserDecisionUseCase,
  type ApplyUserDecisionOutcome,
} from "../orchestration/decision-application.js";
import { advanceDecisionStep } from "../orchestration/decision-step-advance.js";
import {
  DecisionSubmissionStore,
  submitDecision,
  type SubmitDecisionOutcome,
} from "../orchestration/decision-submission.js";
import { DecisionWritebackStore } from "../orchestration/decision-writeback.js";
import {
  createSecretaryDecisionChannel,
  type SecretaryDecisionDispatcher,
} from "../orchestration/secretary-decision-channel.js";
import { UserClarificationStore } from "../orchestration/user-clarification.js";

export interface DecisionFacetHost {
  assertOpen(): void;
  requireStateDirectory(): string;
  readonly runtime: {
    readonly controller: {
      dispatchMissionTask(targetMission: string, taskId: string): {
        readonly outcome: "accepted" | "refused";
        readonly reasonCode: string;
        readonly reason: string;
      };
      markDecisionAppliedForMission(input: {
        missionIdentifier: string;
        decisionIdentifier: string;
      }): unknown;
    };
  };
}

export class DecisionFacet {
  constructor(private readonly host: DecisionFacetHost) {}

async submitDecisionSummary(input: {
    readonly submissionIdentifier: string;
    readonly projectIdentifier: string;
    readonly decisionId: string;
    readonly ownerAgentInstanceId: string;
    readonly taskIdentifier: string;
    readonly summary: string;
    readonly recommendedReason?: string | null;
    readonly affectedStepIdentifiers?: ReadonlyArray<string>;
    readonly candidates?: ReadonlyArray<{
      readonly candidateIdentifier: string;
      readonly label: string;
      readonly value: string;
    }>;
    readonly nowIso?: string;
    readonly secretary?: {
      readonly isActivated: () => boolean | Promise<boolean>;
      readonly dispatcher: SecretaryDecisionDispatcher;
    };
  }): Promise<SubmitDecisionOutcome> {
    this.host.assertOpen();
    const stateDirectory = this.host.requireStateDirectory();
    const nowIso = input.nowIso ?? new Date().toISOString();
    const secretary = input.secretary;
    return submitDecision(
      {
        store: new DecisionSubmissionStore({ baseDirectory: stateDirectory }),
        isSecretaryActivated:
          secretary === undefined ? async () => false : () => Promise.resolve(secretary.isActivated()),
        secretaryChannel:
          secretary === undefined
            ? {
                submit: async () => {
                  throw new Error("秘书通道未配置");
                },
              }
            : createSecretaryDecisionChannel({
                isActivated: secretary.isActivated,
                dispatcher: secretary.dispatcher,
              }),
        userChannel: createClarificationUserChannel({
          store: new UserClarificationStore({ baseDirectory: stateDirectory }),
          nowIso: () => nowIso,
        }),
      },
      {
        submissionIdentifier: input.submissionIdentifier,
        projectIdentifier: input.projectIdentifier,
        decisionId: input.decisionId,
        ownerAgentInstanceId: input.ownerAgentInstanceId,
        taskIdentifier: input.taskIdentifier,
        summary: input.summary,
        recommendedReason: input.recommendedReason ?? null,
        affectedStepIdentifiers: input.affectedStepIdentifiers ?? [],
        candidates: input.candidates ?? [],
        nowIso,
      },
    );
  }

async applyUserDecision(input: {
    readonly submissionIdentifier: string;
    readonly projectIdentifier: string;
    readonly answer: string;
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly answeredAtIso?: string;
    readonly escalationRequestIdentifier?: string | null;
  }): Promise<ApplyUserDecisionOutcome> {
    this.host.assertOpen();
    const stateDirectory = this.host.requireStateDirectory();
    return applyUserDecisionUseCase(
      {
        submissionStore: new DecisionSubmissionStore({ baseDirectory: stateDirectory }),
        writebackStore: new DecisionWritebackStore({ baseDirectory: stateDirectory }),
        taskStore: new TaskStore({ baseDirectory: stateDirectory }),
        advanceStep: async (missionIdentifier: string, stepIdentifier: string) =>
          await advanceDecisionStep(
            {
              dispatchMissionTask: async (targetMission, taskId) =>
                await this.host.runtime.controller.dispatchMissionTask(targetMission, taskId),
            },
            { missionIdentifier, stepIdentifier },
          ),
        onDecisionApplied: ({ missionIdentifier, decisionIdentifier }) => {
          this.host.runtime.controller.markDecisionAppliedForMission({
            missionIdentifier,
            decisionIdentifier,
          });
        },
      },
      {
        submissionIdentifier: input.submissionIdentifier,
        projectIdentifier: input.projectIdentifier,
        answer: input.answer,
        answeredAtIso: input.answeredAtIso ?? new Date().toISOString(),
        missionIdentifier: input.missionIdentifier,
        taskIdentifier: input.taskIdentifier,
        ...(input.escalationRequestIdentifier === undefined
          ? {}
          : { escalationRequestIdentifier: input.escalationRequestIdentifier }),
      },
    );
  }
}
