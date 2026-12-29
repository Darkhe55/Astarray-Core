/**
 * Agent 记忆归属列表子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 listAgentMemoryOwners（行为逐字保留）：读 stateDirectory/agent-memory 下的目录名（转义形式）并排序；
 * 无状态目录或 ENOENT 返回空数组，其它错误原样抛出。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

export interface AgentMemoryFacetHost {
  readonly stateDirectory: string | null;
}

export class AgentMemoryFacet {
  constructor(private readonly host: AgentMemoryFacetHost) {}

async listAgentMemoryOwners(): Promise<string[]> {
    if (this.host.stateDirectory === null) {
      return [];
    }
    try {
      const entries = await fs.readdir(
        path.join(this.host.stateDirectory, "agent-memory"),
        { withFileTypes: true },
      );
      return entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return [];
      }
      throw error;
    }
  }
}
