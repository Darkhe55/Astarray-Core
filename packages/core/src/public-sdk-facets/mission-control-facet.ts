import type { ModelBindingDocument } from "../orchestration/agent-model-binding-store.js";
import type { ControlBypassController } from "../orchestration/control-bypass.js";
import type { ArtifactRecord } from "../orchestration/artifact-record-store.js";
/**
 * Mission 控制面转发子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出仅做 assertOpen 后转发到 runtime 的一组薄方法（行为/签名逐字保留）：
 * rewireMissionTaskDependencies / reviseMissionTask / recordIndependentVerdict / appointIndependentReview /
 * dispatchMissionTask / registerAgentIdentity / setAgentModelBinding / registerArtifact / registerToolPackageVersion。
 * 宿主 runtime 的成员类型直接取自各方法自身的 Parameters/ReturnType（与迁移前 facade 直接转发的类型一致）。
 */
export interface MissionControlFacetHost {
  assertOpen(): void;
  readonly runtime: {
    rewireMissionTaskDependencies(
      ...args: Parameters<MissionControlFacet["rewireMissionTaskDependencies"]>
    ): ReturnType<MissionControlFacet["rewireMissionTaskDependencies"]>;
    reviseMissionTask(...args: Parameters<MissionControlFacet["reviseMissionTask"]>): ReturnType<MissionControlFacet["reviseMissionTask"]>;
    recordIndependentVerdict(input: Parameters<MissionControlFacet["recordIndependentVerdict"]>[0]): ReturnType<MissionControlFacet["recordIndependentVerdict"]>;
    appointIndependentReview(input: Parameters<MissionControlFacet["appointIndependentReview"]>[0]): ReturnType<MissionControlFacet["appointIndependentReview"]>;
    dispatchMissionTask(...args: Parameters<MissionControlFacet["dispatchMissionTask"]>): ReturnType<MissionControlFacet["dispatchMissionTask"]>;
    registerAgentIdentity(input: Parameters<MissionControlFacet["registerAgentIdentity"]>[0]): ReturnType<MissionControlFacet["registerAgentIdentity"]>;
    readonly agentModelBindingStore: {
      setBinding(
        input: Parameters<MissionControlFacet["setAgentModelBinding"]>[0] & { updatedByUserId: string },
      ): ReturnType<MissionControlFacet["setAgentModelBinding"]>;
    };
    readonly artifactRecordStore: {
      register(input: Parameters<MissionControlFacet["registerArtifact"]>[0]): ReturnType<MissionControlFacet["registerArtifact"]>;
    };
    readonly toolPackageLifecycleService: {
      install(registration: Parameters<MissionControlFacet["registerToolPackageVersion"]>[0]): Promise<unknown>;
    };
    removeMissionTask(...args: Parameters<MissionControlFacet["removeMissionTask"]>): ReturnType<MissionControlFacet["removeMissionTask"]>;
    updateNotificationPreferences(input: Parameters<MissionControlFacet["updateNotificationPreferences"]>[0]): ReturnType<MissionControlFacet["updateNotificationPreferences"]>;
    recomputeGoalPotential(input: Parameters<MissionControlFacet["recomputeGoalPotential"]>[0]): ReturnType<MissionControlFacet["recomputeGoalPotential"]>;
    readonly controlBypass: ControlBypassController;
  };
}

export class MissionControlFacet {
  constructor(private readonly host: MissionControlFacetHost) {}

rewireMissionTaskDependencies(
    missionIdentifier: string,
    taskIdentifier: string,
    dependsOn: readonly string[],
  ): Promise<{
    readonly outcome: "rewired" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    this.host.assertOpen();
    return this.host.runtime.rewireMissionTaskDependencies(
      missionIdentifier,
      taskIdentifier,
      dependsOn,
    );
  }

reviseMissionTask(
    missionIdentifier: string,
    taskIdentifier: string,
    patch: { readonly description?: string; readonly toolNames?: readonly string[] },
  ): Promise<{
    readonly outcome: "revised" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    this.host.assertOpen();
    return this.host.runtime.reviseMissionTask(
      missionIdentifier,
      taskIdentifier,
      patch,
    );
  }

recordIndependentVerdict(input: {
    readonly appointmentIdentifier: string;
    readonly verdict: {
      readonly acceptingAgentInstanceIdentifier: string;
      readonly boundTaskIdentifier: string;
      readonly boundTaskRevision: number;
      readonly boundCommitHash: string | null;
      readonly verdict: "rework" | "merge-ready" | "blocked-human-review";
      readonly evidenceReferences: readonly string[];
      readonly reason: string;
      readonly createdAtIso?: string;
    };
  }): Promise<void> {
    this.host.assertOpen();
    return this.host.runtime.recordIndependentVerdict(input);
  }

appointIndependentReview(input: {
    readonly appointmentIdentifier: string;
    readonly missionIdentifier: string;
    readonly taskIdentifier: string;
    readonly taskRevision: number;
    readonly riskLevel: "low" | "high";
    readonly appointingSecondaryAgentInstanceIdentifier: string;
    readonly implementationAgentInstanceIdentifier: string;
    readonly testingAgentInstanceIdentifier: string;
    readonly acceptanceAgentInstanceIdentifier: string;
    readonly allowsSharedTestAndAcceptance?: boolean;
  }): { readonly appointmentIdentifier: string } {
    this.host.assertOpen();
    return this.host.runtime.appointIndependentReview(input);
  }

dispatchMissionTask(
    missionIdentifier: string,
    taskIdentifier: string,
    options?: { readonly allowUnmetDependencies?: boolean },
  ): {
    readonly outcome: "accepted" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  } {
    this.host.assertOpen();
    return this.host.runtime.dispatchMissionTask(missionIdentifier, taskIdentifier, options);
  }

registerAgentIdentity(input: {
    readonly agentInstanceId: string;
    readonly agentRole: "main" | "secondary" | "tertiary" | "quaternary";
    readonly missionId: string | null;
    readonly owningSecondaryAgentInstanceId: string | null;
    readonly boundTaskBundleId?: string | null;
    /** ALIGN-01-03：创建者（派生关系；宿主注入，用于主 Agent 管理派生序列）。 */
    readonly createdByAgentInstanceId?: string | null;
  }): void {
    this.host.assertOpen();
    this.host.runtime.registerAgentIdentity(input);
  }

async setAgentModelBinding(input: {
    /** AGENT-BINDING-02：公开写入口只允许 Agent 级显式绑定。 */
    scope: "agent";
    scopeIdentifier: string;
    providerId: string;
    modelIdentifier: string;
    configurationId?: string;
    expectedRevision: number;
}): Promise<ModelBindingDocument> {
    this.host.assertOpen();
    if ((input.scope as string) !== "agent") {
      throw new Error("模型绑定仅支持 Agent 级作用域；project/session/application 绑定已退场。");
    }
    return this.host.runtime.agentModelBindingStore.setBinding({
      ...input,
      updatedByUserId: "authenticated-user",
    });
  }

async registerArtifact(input: {
    projectIdentifier: string;
    missionIdentifier: string;
    taskIdentifier: string;
    sourceAgentInstanceId?: string | null;
    artifactType: string;
    displayName: string;
    location: string;
    contentDigest?: string | null;
  }): Promise<ArtifactRecord> {
    this.host.assertOpen();
    return this.host.runtime.artifactRecordStore.register(input);
  }

async registerToolPackageVersion(registration: {
    toolPackageId: string;
    version: number;
    contentHash: string;
    sourceProjectIdentifier: string;
    declaredSideEffects: string[];
    declaredDependencies: string[];
    permissionRequirements: string[];
  }): Promise<void> {
    this.host.assertOpen();
    await this.host.runtime.toolPackageLifecycleService.install(registration);
  }

removeMissionTask(
    missionIdentifier: string,
    taskIdentifier: string,
  ): Promise<{
    readonly outcome: "removed" | "refused";
    readonly reasonCode: string;
    readonly reason: string;
  }> {
    this.host.assertOpen();
    return this.host.runtime.removeMissionTask(missionIdentifier, taskIdentifier);
  }

updateNotificationPreferences(input: {
    readonly projectIdentifier?: string;
    readonly preferences: unknown;
    readonly expectedRevision?: number;
  }): Promise<{
    readonly preferences: { complete: boolean; failure: boolean; pending: boolean; system: boolean };
    readonly revision: number;
  }> {
    this.host.assertOpen();
    return this.host.runtime.updateNotificationPreferences(input);
  }

recomputeGoalPotential(input: {
    readonly goalIdentifier: string;
    readonly missionIdentifier: string;
  }): Promise<{
    readonly status: "computed" | "unknown" | "skipped";
    readonly potentialValue: number | null;
    readonly reason: string | null;
  }> {
    this.host.assertOpen();
    return this.host.runtime.recomputeGoalPotential(input);
  }

applyCoordinationControlEvent(event: {
    eventIdentifier: string;
    kind: "cancel" | "pause" | "revoke" | "emergency-stop";
    source: { sourceKind: "user" | "system" | "agent"; sourceIdentifier: string };
    targetMissionIdentifier: string;
    issuedAtIso: string;
  }) {
    this.host.assertOpen();
    return this.host.runtime.controlBypass.applyControlEvent({ event });
  }
}
