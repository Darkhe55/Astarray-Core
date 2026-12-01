/**
 * COMM-01-02 / 用户决策（2026-12-01）：**"待用户处理项"持久化**。
 *
 * 上报链到顶（发件人与上级链都不可用）时，消息不能静默丢、也不能无限重试；
 * 必须落成**用户可见的待办项**（含具体原因与走过的上报链），由 UI/用户处理。
 *
 * 设计要点：
 * - 单文件 JSONL 追加 + 解析；**并发安全**靠内部串行队列（避免读改写丢条目）；
 * - 同 `itemIdentifier` **幂等**（重复提交不产生重复项）；
 * - 读坏文件 ⇒ 明确报错（`DomainError`），**不静默当空表**；
 * - 处理完成 ⇒ 标记 resolved（保留历史，不物理删除）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { DomainError } from "../core/errors.js";

export interface UserPendingItem {
  readonly itemIdentifier: string;
  readonly kind: "undeliverable-message";
  /** 原本要投递的收件人（不存在/已回收）。 */
  readonly intendedRecipientAgentInstanceId: string;
  readonly senderAgentInstanceId: string | null;
  /** 从发件人往上走过的链（含不可用地址），供用户理解。 */
  readonly investigationChain: ReadonlyArray<string>;
  readonly reasonCode: string;
  readonly reason: string;
  /** 原消息标识（有则记录，便于追溯）。 */
  readonly sourceMessageIdentifier: string | null;
  readonly createdAtIso: string;
  readonly resolvedAtIso: string | null;
  readonly resolutionNote: string | null;
}

interface StoredLine {
  readonly item: UserPendingItem;
}

export class UserPendingItemsStore {
  private readonly filePath: string;
  private loadPromise: Promise<void> | null = null;
  private readonly items = new Map<string, UserPendingItem>();
  private serialQueue: Promise<unknown> = Promise.resolve();

  constructor(input: { readonly stateDirectory: string }) {
    this.filePath = path.join(input.stateDirectory, "user-pending", "items.jsonl");
  }

  /** 追加一个待办项（幂等：同标识已存在则不重复）。 */
  async appendItem(item: UserPendingItem): Promise<{ readonly added: boolean }> {
    return this.enqueue(async () => {
      await this.ensureLoaded();
      if (this.items.has(item.itemIdentifier)) return { added: false };
      this.items.set(item.itemIdentifier, item);
      await this.appendLine({ item });
      return { added: true };
    });
  }

  /** 待处理项（resolved 的默认不返回）。 */
  async listPending(): Promise<ReadonlyArray<UserPendingItem>> {
    return this.enqueue(async () => {
      await this.ensureLoaded();
      return [...this.items.values()].filter((item) => item.resolvedAtIso === null);
    });
  }

  /** 全部项（含已处理，供历史视图）。 */
  async listAll(): Promise<ReadonlyArray<UserPendingItem>> {
    return this.enqueue(async () => {
      await this.ensureLoaded();
      return [...this.items.values()];
    });
  }

  /** 标记已处理（不物理删除）。 */
  async markResolved(input: {
    readonly itemIdentifier: string;
    readonly resolvedAtIso: string;
    readonly resolutionNote: string;
  }): Promise<{ readonly updated: boolean }> {
    return this.enqueue(async () => {
      await this.ensureLoaded();
      const existing = this.items.get(input.itemIdentifier);
      if (existing === undefined || existing.resolvedAtIso !== null) {
        return { updated: false };
      }
      const updated: UserPendingItem = {
        ...existing,
        resolvedAtIso: input.resolvedAtIso,
        resolutionNote: input.resolutionNote,
      };
      this.items.set(input.itemIdentifier, updated);
      await this.appendLine({ item: updated });
      return { updated: true };
    });
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.serialQueue.then(operation, operation);
    this.serialQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loadPromise === null) {
      this.loadPromise = (async () => {
        let raw: string;
        try {
          raw = await fs.readFile(this.filePath, "utf8");
        } catch (error) {
          if ((error as { code?: string }).code === "ENOENT") return;
          throw new DomainError(
            "user-pending-store-unreadable",
            `待用户处理项存储不可读（fail-closed，不当作空表）：${String(error)}`,
          );
        }
        for (const line of raw.split("\n")) {
          const trimmed = line.trim();
          if (trimmed === "") continue;
          let parsed: StoredLine;
          try {
            parsed = JSON.parse(trimmed) as StoredLine;
          } catch {
            throw new DomainError(
              "user-pending-store-corrupted",
              "待用户处理项存储包含无法解析的行（fail-closed，不丢弃既有条目）。",
            );
          }
          if (typeof parsed?.item?.itemIdentifier !== "string") {
            throw new DomainError(
              "user-pending-store-corrupted",
              "待用户处理项存储条目缺少 itemIdentifier（fail-closed）。",
            );
          }
          this.items.set(parsed.item.itemIdentifier, parsed.item);
        }
      })();
    }
    return this.loadPromise;
  }

  private async appendLine(line: StoredLine): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.appendFile(this.filePath, JSON.stringify(line) + "\n", "utf8");
  }
}
