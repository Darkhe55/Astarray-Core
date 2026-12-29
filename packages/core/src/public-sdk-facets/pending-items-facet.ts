/**
 * 待用户处理项处置子门面（2026-12-30，拆分自 public-sdk.ts）。
 *
 * 抽出 resolveUserPendingItem（行为逐字保留）：校验备注非空并写入 UserPendingItemsStore。
 */
import { UserPendingItemsStore } from "../feedback-process/user-pending-items-store.js";

export interface PendingItemsFacetHost {
  readonly stateDirectory: string | null;
}

export class PendingItemsFacet {
  constructor(private readonly host: PendingItemsFacetHost) {}

async resolveUserPendingItem(input: {
    itemIdentifier: string;
    resolutionNote: string;
    resolvedAtIso?: string;
  }): Promise<{ updated: boolean }> {
    if (this.host.stateDirectory === null) {
      throw new Error("状态目录未装配：无法处置待用户处理项。");
    }
    if (typeof input.resolutionNote !== "string" || input.resolutionNote.trim() === "") {
      throw new Error("标记已处理必须填写备注。");
    }
    const store = new UserPendingItemsStore({ stateDirectory: this.host.stateDirectory });
    return await store.markResolved({
      itemIdentifier: input.itemIdentifier,
      resolvedAtIso: input.resolvedAtIso ?? new Date().toISOString(),
      resolutionNote: input.resolutionNote.trim(),
    });
  }
}
