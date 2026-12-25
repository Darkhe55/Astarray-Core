/**
 * 用户授意惯例归纳子门面（2026-12-25，拆分自 public-sdk.ts）。
 *
 * 抽出 recordUserInstructionGuidanceBestEffort（行为逐字保留）：辅助能力，任何读写/解析失败都不影响用户消息回合。
 */
import {
  detectPermissionGuidanceInstructionIntent,
  selectUniqueRecentlyDecidedAsk,
} from "../orchestration/permission-guidance-user-instruction.js";
import { PermissionAskRequestStore } from "../orchestration/permission-ask-request-store.js";
import type { PermissionAskRequestRecord } from "../orchestration/permission-ask-request-store.js";
import { decodePathSegment } from "../orchestration/work-archive-store.js";

type GuidanceIntent = NonNullable<ReturnType<typeof detectPermissionGuidanceInstructionIntent>>;

export interface GuidanceRecordFacetHost {
  readonly stateDirectory: string | null;
  listAgentMemoryOwners(): Promise<string[]>;
  readonly runtime: {
    readonly controller: {
      queryMissionStatus(
        missionId: string,
      ): Promise<{ readonly summary?: { readonly projectIdentifier?: string | null } | null } | null | undefined>;
      recordUserInstructionPrecedent(input: {
        projectIdentifier: string;
        toolName: string;
        argumentsJson: string;
        disposition: GuidanceIntent;
        evidenceQuote: string;
      }): unknown;
    };
  };
}

export class GuidanceRecordFacet {
  constructor(private readonly host: GuidanceRecordFacetHost) {}

async recordUserInstructionGuidanceBestEffort(
    messageText: string,
    sessionProjectIdentifier: string | null,
  ): Promise<void> {
    try {
      const intent = detectPermissionGuidanceInstructionIntent(messageText);
      if (intent === null) {
        return;
      }
      const baseDirectory = this.host.stateDirectory;
      if (baseDirectory === null) {
        return;
      }
      const store = new PermissionAskRequestStore({ baseDirectory });
      const allRecords: PermissionAskRequestRecord[] = [];
      for (const ownerDirectoryName of await this.host.listAgentMemoryOwners()) {
        // listAgentMemoryOwners 返回转义目录名，须解码还原真实 agentInstanceId 再查存档域。
        const ownerAgentInstanceId = decodePathSegment(ownerDirectoryName);
        allRecords.push(
          ...(await store.listRequestsForOwner(ownerAgentInstanceId)),
        );
      }
      const record = selectUniqueRecentlyDecidedAsk({
        records: allRecords,
        nowMilliseconds: Date.now(),
      });
      if (record === null) {
        return;
      }
      const ownerSegments = record.ownerAgentInstanceId.split(":");
      const missionIdentifier =
        ownerSegments[0] === "worker" &&
        typeof ownerSegments[1] === "string" &&
        ownerSegments[1].startsWith("mission-")
          ? ownerSegments[1]
          : null;
      if (missionIdentifier === null) {
        return;
      }
      let projectIdentifier: string | null = null;
      try {
        const status =
          await this.host.runtime.controller.queryMissionStatus(missionIdentifier);
        projectIdentifier = status?.summary?.projectIdentifier ?? null;
      } catch {
        projectIdentifier = null;
      }
      if (projectIdentifier === null) {
        return;
      }
      if (
        sessionProjectIdentifier !== null &&
        sessionProjectIdentifier !== projectIdentifier
      ) {
        return;
      }
      await this.host.runtime.controller.recordUserInstructionPrecedent({
        projectIdentifier,
        toolName: record.toolName,
        argumentsJson: record.argumentsJson,
        disposition: intent,
        evidenceQuote: messageText,
      });
    } catch {
      // 惯例归纳是辅助能力：任何读写/解析失败都不影响用户消息回合。
    }
  }
}
