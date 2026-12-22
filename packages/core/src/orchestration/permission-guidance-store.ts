/**
 * 13.10（2026-12-22）：**项目独立授权惯例库**。
 *
 * 随项目增长的授权先例/规则存储，供逐级授权（13.2）两条路径消费：
 * - **自动批准短路**：请求与既有批准先例**完全同指纹**（同项目/请求方/工具/参数哈希）
 *   且无同指纹拒绝先例、权限组版本未变时，不发起模型调用直接批准；
 * - **裁决上下文注入**：上级模型裁决时，只注入与本次（项目 × 裁决人 × 请求方 × 工具）
 *   严格匹配的条目——其他 agent 对、其他工具、其他项目的条目绝不进入本回合。
 *
 * 硬性安全语义（用户裁决 2026-12-22）：
 * - **绝不扩大权限范围**：本库只能"在现行权限组已允许的范围内批准"或"拒绝"；
 *   自动批准要求权限组版本与先例裁决时一致（切换权限组即失效，回退模型/用户裁决）；
 * - **拒绝先例优先**：同指纹下只要存在拒绝条目，一律禁止自动批准（防止旧批准
 *   在权限组切换后突破既有拒绝）；拒绝先例不随权限组切换失效；
 * - **来源诚实**：条目只允许来自真实发生的裁决（user-decision/superior-decision）
 *   或用户明确授意（user-instruction，附原文引用）；模型不得自行归纳生成惯例。
 *
 * v1 指纹 = sha256(toolName + "\n" + argumentsJson) **精确匹配**（保守；
 * 参数模式归并属后续蒸馏增强，不在 v1 猜测"相似"）。
 *
 * 文件：`<state>/permission-guidance/<project>.json`（+ .bak；原子写；
 * 模块级串行写队列，与 agent-profile-registry 同模式）。
 */
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import {
  backupExistingFile,
  readJsonWithBackupRecovery,
  writeAtomicJson,
} from "../infra/atomic-json.js";
import { sanitizePathSegment } from "./work-archive-store.js";

export const PERMISSION_GUIDANCE_SCHEMA_VERSION = 1;

export type PermissionGuidanceDisposition = "approve" | "reject";

export type PermissionGuidanceOrigin =
  | "user-decision"
  | "superior-decision"
  | "user-instruction";

export interface PermissionGuidanceEntry {
  readonly entryIdentifier: string;
  readonly projectIdentifier: string;
  /** 请求方；null ⇒ 项目级通配（对该工具的任何请求方生效）。 */
  readonly requesterAgentInstanceId: string | null;
  /** 裁决方；null ⇒ 通配（含用户通道裁决留下的先例）。 */
  readonly adjudicatorAgentInstanceId: string | null;
  readonly toolName: string;
  /** v1 精确参数指纹（见 buildPermissionGuidanceFingerprint）。 */
  readonly argumentsFingerprint: string;
  readonly disposition: PermissionGuidanceDisposition;
  readonly reason: string;
  readonly origin: PermissionGuidanceOrigin;
  /** origin=user-instruction 时的用户原文引用（来源诚实；其余来源为 null）。 */
  readonly evidenceQuote: string | null;
  /** 裁决时的权限组版本；null ⇒ 当时未知（不参与自动批准）。 */
  readonly permissionProfileRevision: number | null;
  readonly createdAtIso: string;
  readonly lastUsedAtIso: string | null;
  readonly useCount: number;
}

interface PermissionGuidanceDocument {
  readonly schemaVersion: typeof PERMISSION_GUIDANCE_SCHEMA_VERSION;
  readonly projectIdentifier: string;
  readonly entries: ReadonlyArray<PermissionGuidanceEntry>;
}

/** v1 指纹：工具名 + 原始参数 JSON 的精确哈希（不猜"相似"）。 */
export function buildPermissionGuidanceFingerprint(input: {
  readonly toolName: string;
  readonly argumentsJson: string;
}): string {
  return createHash("sha256")
    .update(input.toolName + "\n" + input.argumentsJson)
    .digest("hex");
}

const mutationQueues = new Map<string, Promise<unknown>>();

function enqueueMutation<T>(filePath: string, operation: () => Promise<T>): Promise<T> {
  const previous = mutationQueues.get(filePath) ?? Promise.resolve();
  const next = previous.then(operation, operation);
  mutationQueues.set(filePath, next.catch(() => undefined));
  return next;
}

export class PermissionGuidanceStore {
  private readonly guidanceDirectoryPath: string;
  private readonly nowIso: () => string;

  constructor(options: {
    readonly stateDirectory: string;
    readonly nowIso?: () => string;
  }) {
    this.guidanceDirectoryPath = path.join(
      options.stateDirectory,
      "permission-guidance",
    );
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
  }

  private documentFilePath(projectIdentifier: string): string {
    return path.join(
      this.guidanceDirectoryPath,
      sanitizePathSegment(projectIdentifier) + ".json",
    );
  }

  private async readDocument(
    projectIdentifier: string,
  ): Promise<PermissionGuidanceDocument> {
    const filePath = this.documentFilePath(projectIdentifier);
    const readResult = await readJsonWithBackupRecovery(filePath, `${filePath}.bak`);
    if (readResult === null) {
      return {
        schemaVersion: PERMISSION_GUIDANCE_SCHEMA_VERSION,
        projectIdentifier,
        entries: [],
      };
    }
    const content = readResult.content as Partial<PermissionGuidanceDocument>;
    if (
      content.schemaVersion !== PERMISSION_GUIDANCE_SCHEMA_VERSION ||
      content.projectIdentifier !== projectIdentifier ||
      !Array.isArray(content.entries)
    ) {
      throw new DomainError(
        "journal-corrupted",
        `授权惯例库非法（项目不符或 schema 不匹配）: ${projectIdentifier}`,
      );
    }
    return {
      schemaVersion: PERMISSION_GUIDANCE_SCHEMA_VERSION,
      projectIdentifier,
      entries: content.entries,
    };
  }

  /**
   * 追加一条先例（来源必须是真实裁决或用户授意；同指纹同结论去重——
   * 已存在相同指纹 + disposition 的条目时只刷新使用时间，不堆重复条目）。
   */
  async appendPrecedent(
    input: Omit<
      PermissionGuidanceEntry,
      "entryIdentifier" | "createdAtIso" | "lastUsedAtIso" | "useCount"
    >,
  ): Promise<PermissionGuidanceEntry> {
    if (input.projectIdentifier.trim() === "" || input.toolName.trim() === "") {
      throw new DomainError(
        "invalid-task-chain",
        "授权惯例必须绑定非空项目与工具名。",
      );
    }
    if (input.origin === "user-instruction" && (input.evidenceQuote ?? "").trim() === "") {
      throw new DomainError(
        "invalid-task-chain",
        "user-instruction 条目必须附用户原文引用（evidenceQuote）。",
      );
    }
    const filePath = this.documentFilePath(input.projectIdentifier);
    return enqueueMutation(filePath, async () => {
      const document = await this.readDocument(input.projectIdentifier);
      const nowIso = this.nowIso();
      const existing = document.entries.find(
        (entry) =>
          entry.requesterAgentInstanceId === input.requesterAgentInstanceId &&
          entry.adjudicatorAgentInstanceId === input.adjudicatorAgentInstanceId &&
          entry.toolName === input.toolName &&
          entry.argumentsFingerprint === input.argumentsFingerprint &&
          entry.disposition === input.disposition,
      );
      if (existing !== undefined) {
        const refreshed: PermissionGuidanceEntry = {
          ...existing,
          reason: input.reason,
          permissionProfileRevision:
            input.permissionProfileRevision ?? existing.permissionProfileRevision,
          lastUsedAtIso: nowIso,
        };
        await this.writeDocument(document, document.entries.map((entry) =>
          entry.entryIdentifier === existing.entryIdentifier ? refreshed : entry,
        ));
        return refreshed;
      }
      const entry: PermissionGuidanceEntry = {
        ...input,
        entryIdentifier:
          "pg-" +
          createHash("sha256")
            .update(
              [
                input.projectIdentifier,
                input.requesterAgentInstanceId ?? "*",
                input.adjudicatorAgentInstanceId ?? "*",
                input.toolName,
                input.argumentsFingerprint,
                input.disposition,
                nowIso,
              ].join("\n"),
            )
            .digest("hex")
            .slice(0, 16),
        createdAtIso: nowIso,
        lastUsedAtIso: null,
        useCount: 0,
      };
      await this.writeDocument(document, [...document.entries, entry]);
      return entry;
    });
  }

  private async writeDocument(
    previous: PermissionGuidanceDocument,
    entries: ReadonlyArray<PermissionGuidanceEntry>,
  ): Promise<void> {
    const filePath = this.documentFilePath(previous.projectIdentifier);
    await fs.mkdir(this.guidanceDirectoryPath, { recursive: true });
    await writeAtomicJson(
      filePath,
      {
        schemaVersion: PERMISSION_GUIDANCE_SCHEMA_VERSION,
        projectIdentifier: previous.projectIdentifier,
        entries,
      },
      {
        // 备份必须在 rename 提交前完成：先写主文件再"备份"会让 .bak 变成新内容副本，
        // 主文件损坏时无从恢复上一版。
        beforeCommit: async () => {
          await backupExistingFile(filePath, `${filePath}.bak`);
        },
      },
    );
  }

  /**
   * **自动批准判定**（13.10）：同指纹批准先例 + 无同指纹拒绝 + 权限组版本一致。
   * 返回批准条目；任一条件不满足 ⇒ null（回退模型/用户裁决，不静默放行）。
   */
  async findAutoApprovePrecedent(input: {
    readonly projectIdentifier: string;
    readonly requesterAgentInstanceId: string;
    readonly toolName: string;
    readonly argumentsFingerprint: string;
    readonly currentPermissionProfileRevision: number | null;
  }): Promise<PermissionGuidanceEntry | null> {
    const document = await this.readDocument(input.projectIdentifier);
    const matches = document.entries.filter(
      (entry) =>
        (entry.requesterAgentInstanceId === input.requesterAgentInstanceId ||
          entry.requesterAgentInstanceId === null) &&
        entry.toolName === input.toolName &&
        entry.argumentsFingerprint === input.argumentsFingerprint,
    );
    /** 拒绝先例优先：同指纹存在拒绝 ⇒ 永不自动批准（防权限组切换后旧批准突破）。 */
    if (matches.some((entry) => entry.disposition === "reject")) {
      return null;
    }
    const approved = matches.find((entry) => {
      if (entry.disposition !== "approve") return false;
      /** 权限组版本必须一致；任一侧未知 ⇒ 不参与自动批准（fail-closed）。 */
      if (
        entry.permissionProfileRevision === null ||
        input.currentPermissionProfileRevision === null
      ) {
        return false;
      }
      return (
        entry.permissionProfileRevision === input.currentPermissionProfileRevision
      );
    });
    return approved ?? null;
  }

  /**
   * **裁决上下文注入查询**（隔离边界）：只返回与本次（项目 × 裁决人 × 请求方 × 工具）
   * 匹配的条目；null 绑定是通配槽，绝不返回绑定到**其他**具体 agent 的条目。
   * 按最近使用/创建排序，条数有界。
   */
  async listRelevantForAdjudication(input: {
    readonly projectIdentifier: string;
    readonly adjudicatorAgentInstanceId: string;
    readonly requesterAgentInstanceId: string;
    readonly toolName: string;
    readonly maxEntries: number;
  }): Promise<ReadonlyArray<PermissionGuidanceEntry>> {
    const document = await this.readDocument(input.projectIdentifier);
    return document.entries
      .filter(
        (entry) =>
          (entry.adjudicatorAgentInstanceId ===
            input.adjudicatorAgentInstanceId ||
            entry.adjudicatorAgentInstanceId === null) &&
          (entry.requesterAgentInstanceId === input.requesterAgentInstanceId ||
            entry.requesterAgentInstanceId === null) &&
          (entry.toolName === input.toolName || entry.toolName === "*"),
      )
      .sort((left, right) =>
        (right.lastUsedAtIso ?? right.createdAtIso).localeCompare(
          left.lastUsedAtIso ?? left.createdAtIso,
        ),
      )
      .slice(0, Math.max(0, input.maxEntries));
  }

  /** 读取某项目全部条目（导出/界面展示用；只读）。 */
  async listAll(
    projectIdentifier: string,
  ): Promise<ReadonlyArray<PermissionGuidanceEntry>> {
    return (await this.readDocument(projectIdentifier)).entries;
  }

  /** 记录一次使用（自动批准/注入命中后刷新 lastUsedAtIso 与 useCount）。 */
  async markUsed(
    projectIdentifier: string,
    entryIdentifier: string,
  ): Promise<void> {
    const filePath = this.documentFilePath(projectIdentifier);
    await enqueueMutation(filePath, async () => {
      const document = await this.readDocument(projectIdentifier);
      const nowIso = this.nowIso();
      await this.writeDocument(
        document,
        document.entries.map((entry) =>
          entry.entryIdentifier === entryIdentifier
            ? { ...entry, lastUsedAtIso: nowIso, useCount: entry.useCount + 1 }
            : entry,
        ),
      );
    });
  }
}
