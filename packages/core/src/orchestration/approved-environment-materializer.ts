import { promises as fs } from "node:fs";
import path from "node:path";

import type { ExecutionEnvironmentRegistry } from "../execution/execution-contract.js";
import { resolveNodeToolchainExecutables } from "../execution/default-node-environment.js";
import type { EnvironmentProposalRecord } from "./environment-proposal-store.js";

const ENVIRONMENT_RESOURCE_DEFAULTS = {
  maximumCpuMilliseconds: 300_000,
  maximumMemoryBytes: 512 * 1024 * 1024,
  maximumProcessCount: 8,
  maximumDiskBytes: 512 * 1024 * 1024,
} as const;

function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}

function matchesRequestedIdentifier(
  record: EnvironmentProposalRecord,
  requestedIdentifier: string,
): boolean {
  const proposalId = record.proposal.proposalIdentifier;
  const trimmedCapability = record.proposal.capability.trim();
  return (
    requestedIdentifier === "approved-" + safeSegment(proposalId) ||
    requestedIdentifier === "installed-" + safeSegment(proposalId) ||
    requestedIdentifier === proposalId ||
    (trimmedCapability !== "" && requestedIdentifier === trimmedCapability)
  );
}

export async function materializeApprovedProposalEnvironment(input: {
  readonly stateDirectory: string;
  readonly registry: ExecutionEnvironmentRegistry;
  readonly environmentIdentifier: string;
  readonly projectRootPathForInstallRoot?: (projectIdentifier: string) => string | undefined;
}): Promise<boolean> {
  const requested = input.environmentIdentifier.trim();
  if (requested === "") return false;
  if (input.registry.has(requested)) return true;

  const proposalsDirectory = path.join(input.stateDirectory, "environments", "proposals");
  const names = await fs.readdir(proposalsDirectory).catch(() => [] as string[]);
  const candidates: EnvironmentProposalRecord[] = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    try {
      const record = JSON.parse(
        await fs.readFile(path.join(proposalsDirectory, name), "utf8"),
      ) as EnvironmentProposalRecord;
      if (
        record !== null &&
        typeof record === "object" &&
        record.status === "approved" &&
        record.installationPlan !== null &&
        matchesRequestedIdentifier(record, requested)
      ) {
        candidates.push(record);
      }
    } catch {
      // 单文件损坏跳过；不阻塞其它已批准提案
    }
  }
  if (candidates.length === 0) return false;
  candidates.sort((left, right) =>
    right.proposal.createdAtIso.localeCompare(left.proposal.createdAtIso),
  );
  const chosen = candidates[0]!;
  const baseRoot =
    input.projectRootPathForInstallRoot?.(chosen.projectIdentifier) ??
    path.join(input.stateDirectory, "environments");
  const resolvedInstallRoot = path.isAbsolute(chosen.installationPlan!.installRoot)
    ? chosen.installationPlan!.installRoot
    : path.resolve(baseRoot, chosen.installationPlan!.installRoot);
  const shellPath =
    process.platform === "win32"
      ? path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "cmd.exe")
      : "/bin/sh";

  if (!input.registry.has(requested)) {
    try {
      const nodeToolchain = resolveNodeToolchainExecutables();
      input.registry.register({
        environmentIdentifier: requested,
        toolchainVersion: "approved-proposal:" + chosen.proposal.proposalIdentifier,
        executableIdentifiers: {
          shell: shellPath,
          installer: shellPath,
          ...nodeToolchain.executables,
        },
        ...(Object.keys(nodeToolchain.argumentPrefixes).length === 0
          ? {}
          : { executableArgumentPrefixes: nodeToolchain.argumentPrefixes }),
        allowedInputProjectRelativePrefixes: ["."],
        allowedOutputProjectRelativePrefixes: ["."],
        allowedAbsoluteWorkingDirectories: [resolvedInstallRoot],
        resourcePolicy: { ...ENVIRONMENT_RESOURCE_DEFAULTS },
        isNetworkAllowed: false,
      });
    } catch {
      return input.registry.has(requested);
    }
  }
  return input.registry.has(requested);
}

export function createApprovedEnvironmentMaterializer(input: {
  readonly stateDirectory: string;
  readonly registry: ExecutionEnvironmentRegistry;
  readonly projectRootPathForInstallRoot?: (projectIdentifier: string) => string | undefined;
}): (environmentIdentifier: string) => Promise<boolean> {
  return async (environmentIdentifier) =>
    await materializeApprovedProposalEnvironment({
      stateDirectory: input.stateDirectory,
      registry: input.registry,
      environmentIdentifier,
      ...(input.projectRootPathForInstallRoot === undefined
        ? {}
        : { projectRootPathForInstallRoot: input.projectRootPathForInstallRoot }),
    });
}
