/**
 * 持久次级 Agent 直接创建子门面（2026-12-26，拆分自 public-sdk.ts）。
 *
 * 抽出 createSecondaryAgentDirect（行为/签名/错误码逐字保留）：登记 AgentProfileRegistry（hierarchyLevel 2）
 * 与 AgentCreationRegistry 创建者关系。
 */
import { AgentCreationRegistry } from "../orchestration/agent-parent-binding-store.js";
import { AgentProfileRegistry } from "../orchestration/agent-profile-registry.js";

export interface AgentDirectFacetHost {
  assertOpen(): void;
  requireSession(sessionId: string): void;
  readonly stateDirectory: string | null;
  createPublicError(errorCode: string, message: string): Error;
}

export class AgentDirectFacet {
  constructor(private readonly host: AgentDirectFacetHost) {}

async createSecondaryAgentDirect(input: {
    readonly sessionId: string;
    readonly projectIdentifier?: string;
    readonly parentAgentInstanceIdentifier: string;
    readonly displayName: string;
    readonly modelIdentifier?: string;
  }): Promise<{ readonly agentInstanceIdentifier: string }> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    const { randomUUID } = await import("node:crypto");
    const agentInstanceIdentifier = "agent-" + randomUUID().slice(0, 8);
    await new AgentProfileRegistry({ stateDirectory: this.host.stateDirectory }).register({
      agentInstanceIdentifier,
      projectIdentifier: input.projectIdentifier ?? null,
      displayName: input.displayName,
      hierarchyLevel: 2,
      parentAgentInstanceIdentifier: input.parentAgentInstanceIdentifier,
      modelIdentifier: input.modelIdentifier ?? null,
    });
    await new AgentCreationRegistry({ stateDirectory: this.host.stateDirectory }).registerCreatedAgent({
      agentInstanceId: agentInstanceIdentifier,
      createdByAgentInstanceId: input.parentAgentInstanceIdentifier,
    });
    return { agentInstanceIdentifier };
  }

async registerAgentProfile(input: {
    readonly agentInstanceIdentifier: string;
    readonly projectIdentifier?: string | null;
    readonly displayName: string;
    readonly hierarchyLevel: number;
    readonly parentAgentInstanceIdentifier?: string | null;
    readonly modelIdentifier?: string | null;
  }): Promise<void> {
    this.host.assertOpen();
    if (this.host.stateDirectory === null) {
      throw this.host.createPublicError("missing-state-directory", "未配置状态目录");
    }
    await new AgentProfileRegistry({ stateDirectory: this.host.stateDirectory }).register({
      agentInstanceIdentifier: input.agentInstanceIdentifier,
      projectIdentifier: input.projectIdentifier ?? null,
      displayName: input.displayName,
      hierarchyLevel: input.hierarchyLevel,
      parentAgentInstanceIdentifier: input.parentAgentInstanceIdentifier ?? null,
      modelIdentifier: input.modelIdentifier ?? null,
    });
  }

async removeAgentDirect(input: {
    readonly sessionId: string;
    readonly agentInstanceIdentifier: string;
  }): Promise<void> {
    this.host.assertOpen();
    this.host.requireSession(input.sessionId);
    if (this.host.stateDirectory === null) return;
    await new AgentProfileRegistry({ stateDirectory: this.host.stateDirectory }).remove(
      input.agentInstanceIdentifier,
    );
    await new AgentCreationRegistry({ stateDirectory: this.host.stateDirectory }).markRecycled(
      input.agentInstanceIdentifier,
    );
  }
}
