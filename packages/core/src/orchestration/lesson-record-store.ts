/**
 * LESSON-01-03（2026-11-30，NEXT60 R11）：**沟通经验记录的真实存档层**。
 *
 * 由来：卡内标"未做：真实存档解析"，而此前只有 `lesson-record-contract` 的纯校验，
 * 没有任何读写实现 ⇒ 三节点接线（dispatch/receive/review）只能接收**注入的**记录，
 * 无法从存档取数。
 *
 * 纪律：
 * - 写入前必须过 `validateLessonRecord`（事实/假设分离、快照取自运行时等）；
 * - **跨个体写入拒绝**（`lesson-cross-agent-write-forbidden`），不串存档；
 * - 目录不存在 ⇒ 空列表（不是错误）；**文件损坏 ⇒ 显式失败**（`lesson-record-corrupted`），
 *   不静默返回空表（否则"从没记录"和"记录坏了"无法区分）；
 * - 同一 `recordIdentifier` 只保留最新 revision（按请求幂等覆盖同一文件）。
 */
import { promises as fs } from "node:fs";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import { writeAtomicTextFile } from "../infra/atomic-json.js";
import {
  validateLessonRecord,
  type LessonRecordInput,
  type LessonRecordValidation,
} from "./lesson-record-contract.js";

export type LessonRecordWriteOutcome =
  | { readonly kind: "written"; readonly filePath: string }
  | {
      readonly kind: "rejected";
      readonly reasonCode: Extract<LessonRecordValidation, { kind: "rejected" }>["reasonCode"];
      readonly reason: string;
    };

export class LessonRecordStore {
  constructor(private readonly options: { readonly baseDirectory: string }) {}

  private directoryFor(ownerAgentInstanceId: string): string {
    return path.join(this.options.baseDirectory, "agent-memory", ownerAgentInstanceId, "lessons");
  }

  private filePathFor(ownerAgentInstanceId: string, recordIdentifier: string): string {
    return path.join(this.directoryFor(ownerAgentInstanceId), recordIdentifier + ".json");
  }

  async write(input: {
    record: LessonRecordInput;
    /** 目标 Agent 目录；缺省 = record.ownerAgentInstanceId。与 owner 不一致 ⇒ 拒绝。 */
    targetAgentInstanceId?: string;
  }): Promise<LessonRecordWriteOutcome> {
    const targetAgentInstanceId = input.targetAgentInstanceId ?? input.record.ownerAgentInstanceId;
    if (targetAgentInstanceId !== input.record.ownerAgentInstanceId) {
      throw new DomainError(
        "lesson-cross-agent-write-forbidden",
        "沟通经验只能写入所有者自己的存档：目标 " +
          targetAgentInstanceId +
          " 与所有者 " +
          input.record.ownerAgentInstanceId +
          " 不一致。",
      );
    }
    const validation = validateLessonRecord(input.record);
    if (validation.kind === "rejected") {
      return {
        kind: "rejected",
        reasonCode: validation.reasonCode,
        reason: validation.reason,
      };
    }
    const directory = this.directoryFor(targetAgentInstanceId);
    await fs.mkdir(directory, { recursive: true });
    const filePath = this.filePathFor(targetAgentInstanceId, input.record.recordIdentifier);
    await writeAtomicTextFile(filePath, JSON.stringify(input.record, null, 2) + "\n");
    return { kind: "written", filePath };
  }

  async read(input: {
    ownerAgentInstanceId: string;
    recordIdentifier: string;
  }): Promise<LessonRecordInput | null> {
    const filePath = this.filePathFor(input.ownerAgentInstanceId, input.recordIdentifier);
    let raw: string;
    try {
      raw = await fs.readFile(filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    return this.parseOrThrow(raw, filePath);
  }

  async list(input: { ownerAgentInstanceId: string }): Promise<LessonRecordInput[]> {
    const directory = this.directoryFor(input.ownerAgentInstanceId);
    let fileNames: string[];
    try {
      fileNames = await fs.readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const records: LessonRecordInput[] = [];
    for (const fileName of fileNames.filter((name) => name.endsWith(".json")).sort()) {
      const filePath = path.join(directory, fileName);
      const raw = await fs.readFile(filePath, "utf8");
      records.push(this.parseOrThrow(raw, filePath));
    }
    return records;
  }

  private parseOrThrow(raw: string, filePath: string): LessonRecordInput {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new DomainError(
        "lesson-record-corrupted",
        "经验记录文件损坏（不是合法 JSON）：" + filePath + "；" + String((error as Error).message),
      );
    }
    const record = parsed as LessonRecordInput;
    if (
      record === null ||
      typeof record !== "object" ||
      typeof record.recordIdentifier !== "string" ||
      typeof record.ownerAgentInstanceId !== "string"
    ) {
      throw new DomainError(
        "lesson-record-corrupted",
        "经验记录文件缺少必要字段（recordIdentifier/ownerAgentInstanceId）：" + filePath,
      );
    }
    return record;
  }
}
