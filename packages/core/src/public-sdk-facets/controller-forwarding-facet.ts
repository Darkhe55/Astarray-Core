/**
 * 控制器权限/会话转发子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出仅做 assertOpen 后转发到 runtime.controller 的一组薄方法（行为/签名逐字保留）：
 * listPermissionCapabilities / readPermissionProfile / resetPermissionProfile / createSessionElevation /
 * assertDelegatedCommunicationDeliverable / grantSessionAuthorization。宿主只需 assertOpen 与 MainController。
 */
import type {
  DelegatedMessageType,
  DelegationValidationContext,
} from "../orchestration/agent-communication-delegation.js";
import type { MainController } from "../orchestration/main-controller.js";

export interface ControllerForwardingFacetHost {
  assertOpen(): void;
  readonly runtime: { readonly controller: MainController };
}

export class ControllerForwardingFacet {
  constructor(private readonly host: ControllerForwardingFacetHost) {}

async listPermissionCapabilities(): Promise<
    Array<{
      capabilityId: string;
      displayName: string;
      description: string;
      devolveDefault: "allow" | "ask" | "deny";
      assistDefault: "allow" | "ask" | "deny";
      applicableResources: string[];
      riskSummary: string;
      toolMappings: string[];
      actionToolMappings: Array<{ toolName: string; actions: string[] }>;
    }>
  > {
    this.host.assertOpen();
    return this.host.runtime.controller.listPermissionCapabilities();
  }

async readPermissionProfile(input:
    | { readonly kind: "builtin"; readonly profileId: "ponder" | "assist" | "devolve" }
    | { readonly kind: "custom"; readonly profileId: string }): Promise<{
    permissionProfileId: string;
    displayName: string;
    isBuiltin: boolean;
    revision: number;
    catalogVersion: number;
    capabilityDecisions: Record<string, "allow" | "ask" | "deny">;
    toolDecisions: Record<string, "allow" | "ask" | "deny">;
    fallbackDecision: "allow" | "ask" | "deny";
  }> {
    this.host.assertOpen();
    return this.host.runtime.controller.readPermissionProfile(input);
  }

async resetPermissionProfile(input: {
    readonly permissionProfileId: string;
    readonly source:
      | { readonly kind: "blank" }
      | { readonly kind: "builtin"; readonly profileId: "ponder" | "assist" | "devolve" }
      | { readonly kind: "custom"; readonly permissionProfileId: string };
    readonly expectedRevision: number;
  }): Promise<{ permissionProfileId: string; revision: number }> {
    this.host.assertOpen();
    return this.host.runtime.controller.resetPermissionProfile(input);
  }

async createSessionElevation(input: {
    sessionId: string;
    agentInstanceId: string | null;
    capabilityId: string;
    resourceScope: string;
    elevatedDecision: "allow" | "ask";
    expiresAtIso: string | null;
  }): Promise<{ elevationId: string; originalDecision: string; elevatedDecision: string }> {
    this.host.assertOpen();
    return this.host.runtime.controller.createSessionElevation({
      ...input,
      userDecisionReference: "authenticated-user",
      currentSessionPermissionRevision: 1,
    });
  }

async assertDelegatedCommunicationDeliverable(input: {
    readonly communicationHandleIdentifier: string;
    readonly senderAgentInstanceId: string;
    readonly messageType: DelegatedMessageType;
    readonly missionId: string;
    readonly currentProfileRevision: number;
    readonly context: DelegationValidationContext;
    readonly currentInFlightMessages: number;
  }): Promise<void> {
    this.host.assertOpen();
    this.host.runtime.controller.assertCommunicationDelegationDeliverable(input);
  }

async grantSessionAuthorization(
    toolName: string,
    argumentsJson: string,
    nowUnixSeconds: number,
  ): Promise<void> {
    return this.host.runtime.controller.grantSessionAuthorization(
      toolName,
      argumentsJson,
      nowUnixSeconds,
    );
  }

async listSkillCatalog(): Promise<
    ReadonlyArray<{
      readonly skillIdentifier: string;
      readonly temporaryToolCount: number;
      readonly hasPromptTrack: boolean;
    }>
  > {
    this.host.assertOpen();
    return this.host.runtime.controller.listSkillCatalog();
  }

async setAgentEnabledSkills(input: {
    agentInstanceIdentifier: string;
    enabledSkillIdentifiers: readonly string[];
  }): Promise<void> {
    this.host.assertOpen();
    await this.host.runtime.controller.setAgentEnabledSkills(
      input.agentInstanceIdentifier,
      input.enabledSkillIdentifiers,
    );
  }

async createPermissionProfile(input: {
    readonly displayName: string;
    readonly source:
      | { readonly kind: "blank" }
      | { readonly kind: "builtin"; readonly profileId: "ponder" | "assist" | "devolve" }
      | { readonly kind: "custom"; readonly permissionProfileId: string };
  }): Promise<{ permissionProfileId: string; displayName: string; revision: number }> {
    this.host.assertOpen();
    return this.host.runtime.controller.createPermissionProfile(input);
  }

async updatePermissionCapabilityDecision(input: {
    readonly permissionProfileId: string;
    readonly capabilityId: string;
    readonly decision: "allow" | "ask" | "deny";
    readonly expectedRevision: number;
  }): Promise<{ permissionProfileId: string; revision: number }> {
    this.host.assertOpen();
    return this.host.runtime.controller.updatePermissionCapabilityDecision(input);
  }

async updatePermissionToolDecision(input: {
    readonly permissionProfileId: string;
    readonly toolName: string;
    readonly decision: "allow" | "ask" | "deny";
    readonly expectedRevision: number;
  }): Promise<{ permissionProfileId: string; revision: number }> {
    this.host.assertOpen();
    return this.host.runtime.controller.updatePermissionToolDecision(input);
  }
}
