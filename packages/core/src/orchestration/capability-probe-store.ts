/**
 * 2026-12-03（C5）：安装后能力探测记录。
 *
 * 软件只执行 Agent 给出的探测命令并记录退出码；不判断版本是否最新/合适。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { writeAtomicJson } from "../infra/atomic-json.js";
import {
  recordCapabilityProbe,
  type CapabilityProbeRecord,
} from "./agent-environment-contract.js";

export class CapabilityProbeStore {
  private readonly baseDirectory: string;

  constructor(input: { readonly stateDirectory: string }) {
    this.baseDirectory = path.join(input.stateDirectory, "environments", "probes");
  }

  private pathFor(proposalIdentifier: string): string {
    const safe = proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    return path.join(this.baseDirectory, safe + ".json");
  }

  async list(proposalIdentifier: string): Promise<ReadonlyArray<CapabilityProbeRecord>> {
    try {
      const raw = await fs.readFile(this.pathFor(proposalIdentifier), "utf8");
      const parsed = JSON.parse(raw) as { records?: CapabilityProbeRecord[] };
      return Array.isArray(parsed.records) ? parsed.records : [];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  }

  async record(input: {
    readonly proposalIdentifier: string;
    readonly capability: string;
    readonly agentDeclaredPackage: string;
    readonly probeCommand: string;
    readonly probeExitCode: number;
    readonly probeOutputSummary: string;
    readonly installedAtIso: string;
  }): Promise<CapabilityProbeRecord> {
    const record = recordCapabilityProbe({
      capability: input.capability,
      agentDeclaredPackage: input.agentDeclaredPackage,
      probeCommand: input.probeCommand,
      probeExitCode: input.probeExitCode,
      probeOutputSummary: input.probeOutputSummary,
      sourceProposalIdentifier: input.proposalIdentifier,
      installedAtIso: input.installedAtIso,
    });
    const existing = await this.list(input.proposalIdentifier);
    await writeAtomicJson(this.pathFor(input.proposalIdentifier), {
      proposalIdentifier: input.proposalIdentifier,
      records: [...existing, record],
    });
    return record;
  }
}
