/**
 * Agent 档案列表子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 listAgentProfiles（行为逐字保留）：无状态目录返回空数组；否则列出 AgentProfileRegistry 中（可按项目过滤的）档案。
 */
import { AgentProfileRegistry } from "../orchestration/agent-profile-registry.js";

export interface AgentProfileFacetHost {
  readonly stateDirectory: string | null;
}

export class AgentProfileFacet {
  constructor(private readonly host: AgentProfileFacetHost) {}

async listAgentProfiles(projectIdentifier?: string): Promise<
    ReadonlyArray<{
      readonly agentInstanceIdentifier: string;
      readonly displayName: string;
      readonly hierarchyLevel: number;
      readonly parentAgentInstanceIdentifier: string | null;
    }>
  > {
    if (this.host.stateDirectory === null) return [];
    return await new AgentProfileRegistry({ stateDirectory: this.host.stateDirectory }).list(
      projectIdentifier,
    );
  }

async getAgentProfile(agentInstanceIdentifier: string): Promise<{
    readonly displayName: string;
    readonly hierarchyLevel: number;
    readonly parentAgentInstanceIdentifier: string | null;
    readonly projectIdentifier: string | null;
  } | null> {
    if (this.host.stateDirectory === null) return null;
    return await new AgentProfileRegistry({ stateDirectory: this.host.stateDirectory }).get(
      agentInstanceIdentifier,
    );
  }
}
