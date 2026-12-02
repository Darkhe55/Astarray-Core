/**
 * 2026-12-03（C2/C3）：Agent 环境提案的持久化与用户裁决。
 *
 * 只登记提案与批准事实，不下载、不安装、不推荐版本。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { writeAtomicJson } from "../infra/atomic-json.js";
import {
  createInstallationPlan,
  validateEnvironmentProposal,
  type EnvironmentProposal,
  type InstallationPlan,
} from "./agent-environment-contract.js";

export type EnvironmentProposalStatus = "pending" | "approved" | "rejected";

export interface EnvironmentProposalRecord {
  readonly proposal: EnvironmentProposal;
  readonly projectIdentifier: string;
  readonly status: EnvironmentProposalStatus;
  readonly decidedAtIso: string | null;
  readonly installationPlan: InstallationPlan | null;
  readonly rejectionReason: string | null;
}

export class EnvironmentProposalStore {
  private readonly baseDirectory: string;

  constructor(input: { readonly stateDirectory: string }) {
    this.baseDirectory = path.join(input.stateDirectory, "environments", "proposals");
  }

  private pathFor(proposalIdentifier: string): string {
    const safe = proposalIdentifier.replace(/[^A-Za-z0-9._-]/g, "_");
    return path.join(this.baseDirectory, safe + ".json");
  }

  async list(projectIdentifier: string): Promise<ReadonlyArray<EnvironmentProposalRecord>> {
    let names: string[];
    try {
      names = await fs.readdir(this.baseDirectory);
    } catch {
      return [];
    }
    const records: EnvironmentProposalRecord[] = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      try {
        const record = JSON.parse(
          await fs.readFile(path.join(this.baseDirectory, name), "utf8"),
        ) as EnvironmentProposalRecord;
        if (record.projectIdentifier === projectIdentifier) records.push(record);
      } catch {
        // 单个损坏不阻断列表；get 明确报错。
      }
    }
    return records.sort((left, right) =>
      right.proposal.createdAtIso.localeCompare(left.proposal.createdAtIso),
    );
  }

  async get(
    proposalIdentifier: string,
    projectIdentifier: string,
  ): Promise<EnvironmentProposalRecord | null> {
    try {
      const record = JSON.parse(
        await fs.readFile(this.pathFor(proposalIdentifier), "utf8"),
      ) as EnvironmentProposalRecord;
      return record.projectIdentifier === projectIdentifier ? record : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async propose(input: {
    readonly proposal: EnvironmentProposal;
    readonly projectIdentifier: string;
  }): Promise<EnvironmentProposalRecord> {
    const reasons = validateEnvironmentProposal(input.proposal);
    if (reasons.length > 0) {
      throw new DomainError("environment-proposal-invalid", reasons.join("；"));
    }
    const existing = await this.get(
      input.proposal.proposalIdentifier,
      input.projectIdentifier,
    );
    if (existing !== null) {
      throw new DomainError(
        "environment-proposal-invalid",
        "提案标识已存在：" + input.proposal.proposalIdentifier,
      );
    }
    const record: EnvironmentProposalRecord = {
      proposal: input.proposal,
      projectIdentifier: input.projectIdentifier,
      status: "pending",
      decidedAtIso: null,
      installationPlan: null,
      rejectionReason: null,
    };
    await writeAtomicJson(this.pathFor(input.proposal.proposalIdentifier), record);
    return record;
  }

  async approve(input: {
    readonly proposalIdentifier: string;
    readonly projectIdentifier: string;
    readonly approvedByUserAtIso: string;
    readonly installRoot: string;
    readonly networkEndpoints: ReadonlyArray<string>;
    readonly permissions: ReadonlyArray<string>;
    readonly expiresAtIso: string;
    readonly planIdentifier: string;
    readonly optionId?: string;
  }): Promise<EnvironmentProposalRecord> {
    const record = await this.requirePending(input.proposalIdentifier, input.projectIdentifier);
    const optionId =
      input.optionId ?? record.proposal.recommendedOptionId ?? record.proposal.options[0]?.optionId;
    if (optionId === undefined) {
      throw new DomainError("environment-proposal-invalid", "提案没有可选方案。");
    }
    const plan = createInstallationPlan({
      proposal: record.proposal,
      optionId,
      approvedByUserAtIso: input.approvedByUserAtIso,
      installRoot: input.installRoot,
      networkEndpoints: input.networkEndpoints,
      permissions: input.permissions,
      expiresAtIso: input.expiresAtIso,
      planIdentifier: input.planIdentifier,
    });
    const next: EnvironmentProposalRecord = {
      ...record,
      status: "approved",
      decidedAtIso: input.approvedByUserAtIso,
      installationPlan: plan,
    };
    await writeAtomicJson(this.pathFor(input.proposalIdentifier), next);
    return next;
  }

  async reject(input: {
    readonly proposalIdentifier: string;
    readonly projectIdentifier: string;
    readonly rejectedAtIso: string;
    readonly reason: string;
  }): Promise<EnvironmentProposalRecord> {
    const record = await this.requirePending(input.proposalIdentifier, input.projectIdentifier);
    const next: EnvironmentProposalRecord = {
      ...record,
      status: "rejected",
      decidedAtIso: input.rejectedAtIso,
      rejectionReason: input.reason,
    };
    await writeAtomicJson(this.pathFor(input.proposalIdentifier), next);
    return next;
  }

  private async requirePending(
    proposalIdentifier: string,
    projectIdentifier: string,
  ): Promise<EnvironmentProposalRecord> {
    const record = await this.get(proposalIdentifier, projectIdentifier);
    if (record === null) {
      throw new DomainError("environment-proposal-invalid", "提案不存在：" + proposalIdentifier);
    }
    if (record.status !== "pending") {
      throw new DomainError(
        "environment-proposal-invalid",
        "提案已裁决，不能重复裁决：" + record.status,
      );
    }
    return record;
  }
}
