/**
 * 用户澄清子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 answerClarification（行为/签名/错误码逐字保留）。
 */
import { UserClarificationStore } from "../orchestration/user-clarification.js";
import type { UserClarificationRequest } from "../orchestration/user-clarification.js";

export interface ClarificationFacetHost {
  assertOpen(): void;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
}

export class ClarificationFacet {
  constructor(private readonly host: ClarificationFacetHost) {}

async answerClarification(input: {
    clarificationIdentifier: string;
    answer: string;
  }): Promise<UserClarificationRequest> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "clarifications-unavailable",
        "应用未绑定状态目录，无法回答澄清请求",
      );
    }
    return new UserClarificationStore({ baseDirectory: this.host.stateDirectory }).answer({
      clarificationIdentifier: input.clarificationIdentifier,
      answer: input.answer,
      answeredAtIso: new Date().toISOString(),
    });
  }

async listPendingClarifications(
    projectIdentifier: string,
  ): Promise<ReadonlyArray<UserClarificationRequest>> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "clarifications-unavailable",
        "应用未绑定状态目录，无法读取澄清请求",
      );
    }
    return new UserClarificationStore({ baseDirectory: this.host.stateDirectory }).listPending(
      projectIdentifier,
    );
  }
}
