/**
 * 项目重定位登记子门面（2026-12-24，拆分自 public-sdk.ts）。
 *
 * 抽出 relocateProjectRegistration（行为/签名/错误码逐字保留）。
 */
import { ProjectLocationRegistrationStore } from "../orchestration/project-location-registration-store.js";
import {
  relocateProjectRegistration as relocateProjectRegistrationUseCase,
  type RelocateProjectOutcome,
} from "../orchestration/project-relocation-service.js";

export interface ProjectLocationFacetHost {
  assertOpen(): void;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
}

export class ProjectLocationFacet {
  constructor(private readonly host: ProjectLocationFacetHost) {}

async relocateProjectRegistration(input: {
    projectIdentifier: string;
    newRootPath: string;
    observedProjectIdentifierAtNewRoot: string | null;
    isNewRootAccessible: boolean;
    expectedLocationRevision: number;
    isHumanConfirmed: boolean;
    confirmedAtIso?: string;
  }): Promise<RelocateProjectOutcome> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError(
        "missing-state-directory",
        "未配置状态目录：无法落库重定位（拒绝隐式落盘到当前目录）",
      );
    }
    return await relocateProjectRegistrationUseCase({
      store: new ProjectLocationRegistrationStore({ baseDirectory: this.host.stateDirectory }),
      projectIdentifier: input.projectIdentifier,
      newRootPath: input.newRootPath,
      observedProjectIdentifierAtNewRoot: input.observedProjectIdentifierAtNewRoot,
      isNewRootAccessible: input.isNewRootAccessible,
      expectedLocationRevision: input.expectedLocationRevision,
      isHumanConfirmed: input.isHumanConfirmed,
      confirmedAtIso: input.confirmedAtIso ?? new Date().toISOString(),
    });
  }
}
