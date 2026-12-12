/**
 * ADR-0212 阶段 2：句柄级基底事件存储（JSONL 追加，供指标复算与审计）。
 *
 * 与 ContextRuntimeEventStore 同纪律：损坏行跳过（不阻塞其余事件），
 * 追加写、不覆盖既有行。落点为 `<state>/context-substrate/handle-events.jsonl`。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import type { SubstrateHandleEvent } from "./context-substrate-page-table.js";

export class ContextSubstrateEventStore {
  private readonly filePath: string;

  constructor(options: { readonly baseDirectory: string }) {
    this.filePath = path.join(
      options.baseDirectory,
      "context-substrate",
      "handle-events.jsonl",
    );
  }

  async append(event: SubstrateHandleEvent): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.appendFile(this.filePath, JSON.stringify(event) + "\n", "utf8");
  }

  async readAll(): Promise<SubstrateHandleEvent[]> {
    let rawContent: string;
    try {
      rawContent = await fs.readFile(this.filePath, "utf8");
    } catch {
      return [];
    }
    const events: SubstrateHandleEvent[] = [];
    for (const line of rawContent.split("\n")) {
      const trimmed = line.trim();
      if (trimmed === "") {
        continue;
      }
      try {
        events.push(JSON.parse(trimmed) as SubstrateHandleEvent);
      } catch {
        // 损坏行跳过（不阻塞其余事件）
      }
    }
    return events;
  }
}
