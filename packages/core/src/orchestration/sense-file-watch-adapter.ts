/**
 * file-watch 感知源适配器（Sense Source 二期，2026-12-25）。
 *
 * 契约与安全边界：
 * - **路径白名单**：宿主声明 `allowedPathPatterns`（项目相对路径，支持段内 `*` 与 `**` 跨段通配）；
 *   Agent 订阅只能给 `path`（项目相对路径），经规范化后必须命中白名单，且通过 `WorkspaceBoundary`
 *   （防 `..` / 符号链接逃逸）+ `ProtectedStoragePolicy` + `SensitiveContentAccessPolicy` 路径身份检查；
 *   任一不通过拒绝订阅（`sense-subscription-invalid` / 边界或敏感错误码）。每次读取与事件复查同样再验一次。
 * - **事件与兜底**：优先 `fs.watch`（`persistent: false`，绝不拖累进程退出）；同时保留低频 stat 兜底定时器
 *   （覆盖 `fs.watch` 不可用/原子保存换 inode 导致丢事件/文件暂未创建等场景）。事件去抖 `debounceMs`（默认 200ms），
 *   并有最小发射间隔 `minEmitIntervalMs`（默认 1000ms，即持续风暴下每个订阅最多 1 次/秒观测）。
 * - **观测内容默认是变更摘要**（稳定字段顺序的 JSON：`path/change/sizeBytes/mtimeMs`），不默认读全文；
 *   同一 stat 签名未变时复用上一次 `value` 字符串（保证 `on-change` 语义不被轮询自身刷新）。
 *   `contentMode: "content"` 时才经 `FileWatchAccessPorts.readFileText` 读取有界内容——该端口**强制**走
 *   受保护存储检查 + 敏感路径检查 + DLP 内容四态扫描（`assertSensitiveContentReadAllowed`），不是裸 `fs.readFile`。
 */
import { promises as fs, watch as fsWatch, type FSWatcher } from "node:fs";

import { DomainError } from "../core/errors.js";
import type { ProtectedStoragePolicy } from "../tools/protected-storage-policy.js";
import type { SensitiveContentAccessPolicy } from "../tools/sensitive-content-access-policy.js";
import { WorkspaceBoundary } from "../tools/workspace-boundary.js";
import {
  assertSenseFormatTemplate,
  assertSenseIntervalSeconds,
  assertSenseSourceId,
  type SenseSourceAdapter,
  type SenseSubscriptionWatcherHandle,
} from "./sense-source-adapter.js";
import type { SenseSourceParams } from "./sense-source-store.js";

export const FILE_WATCH_DEFAULT_DEBOUNCE_MS = 200;
export const FILE_WATCH_DEFAULT_MIN_EMIT_INTERVAL_MS = 1_000;
export const FILE_WATCH_DEFAULT_FALLBACK_POLL_MS = 2_000;
const FILE_WATCH_MAX_CONTENT_CHARACTERS = 4_000;

export interface FileWatchSenseSourceDefinition {
  readonly sourceId: string;
  readonly kind: "file-watch";
  readonly label?: string;
  /** 宿主声明的项目相对白名单路径/模板（如 ["logs/*.log", "data/sensor.json"]）。 */
  readonly allowedPathPatterns: readonly string[];
  /** 观测载荷：默认 summary 变更摘要；content 额外附带经 DLP 检查的截断内容。 */
  readonly contentMode?: "summary" | "content";
  readonly debounceMs?: number;
  readonly minEmitIntervalMs?: number;
  readonly fallbackPollIntervalMs?: number;
  readonly defaultFormatTemplate?: string;
  readonly defaultIntervalSeconds?: number;
}

export interface FileWatchAccessPorts {
  /** 解析并守卫项目内路径（工作区边界 + 符号链接 realpath + 受保护存储 + 敏感路径身份）。 */
  resolveGuardedPath(input: {
    readonly workspaceRootPath: string;
    readonly relativePath: string;
  }): Promise<string>;
  /** 受控内容读取：再次校验权限路径并做 DLP 内容扫描后返回有界文本。 */
  readFileText(input: {
    readonly absolutePath: string;
    readonly maximumCharacters: number;
  }): Promise<string>;
}

/** 生产文件访问端口：复用既有读侧策略类（非裸读）。 */
export function createFileWatchAccessPorts(deps: {
  readonly protectedStoragePolicy: ProtectedStoragePolicy;
  readonly sensitiveContentAccessPolicy: SensitiveContentAccessPolicy;
}): FileWatchAccessPorts {
  const assertPathPolicies = async (absolutePath: string): Promise<void> => {
    await deps.protectedStoragePolicy.assertGenericToolAccessAllowed({
      canonicalTargetPath: absolutePath,
      operation: "read",
    });
    const sensitiveMatch = await deps.sensitiveContentAccessPolicy.identifySensitiveResource(absolutePath);
    if (sensitiveMatch !== null) {
      throw new DomainError(
        "sensitive-content-read-denied",
        `敏感资源禁止作为感知观测目标（类别：${sensitiveMatch.category}）`,
      );
    }
  };

  return {
    async resolveGuardedPath({ workspaceRootPath, relativePath }) {
      if (typeof workspaceRootPath !== "string" || workspaceRootPath.trim() === "") {
        throw new DomainError("sense-subscription-invalid", "缺少项目工作区根路径");
      }
      const boundary = new WorkspaceBoundary(workspaceRootPath);
      const resolved = await boundary.resolveWithinWorkspace(relativePath);
      await assertPathPolicies(resolved);
      return resolved;
    },

    async readFileText({ absolutePath, maximumCharacters }) {
      await assertPathPolicies(absolutePath);
      /** 有界读取：只读前 maximumCharacters*4 字节，避免超大日志一次读进内存。 */
      const maximumBytes = Math.max(4, Math.min(262_144, Math.ceil(maximumCharacters * 4)));
      const handle = await fs.open(absolutePath, "r");
      let text: string;
      try {
        const buffer = Buffer.alloc(maximumBytes);
        const { bytesRead } = await handle.read(buffer, 0, maximumBytes, 0);
        text = buffer.subarray(0, bytesRead).toString("utf8").slice(0, maximumCharacters);
      } finally {
        await handle.close();
      }
      /** T06C 四态 DLP 内容扫描（路径前检 + 内容后检，非 clean 即拒绝返回）。 */
      await deps.sensitiveContentAccessPolicy.assertSensitiveContentReadAllowed({
        canonicalPath: absolutePath,
        content: text,
      });
      return text;
    },
  };
}

/** 规范化项目相对路径为 POSIX 分隔；拒绝绝对路径、`..` 段与空路径。 */
export function normalizeSenseRelativePath(rawPath: unknown): string {
  if (typeof rawPath !== "string" || rawPath.trim() === "" || rawPath.includes("\0")) {
    throw new DomainError("sense-subscription-invalid", "订阅 path 必须是非空字符串");
  }
  const slashed = rawPath.trim().replace(/\\/g, "/");
  if (slashed.startsWith("/") || /^[a-zA-Z]:/.test(slashed)) {
    throw new DomainError("sense-subscription-invalid", `订阅 path 必须是项目相对路径（拒绝绝对路径）：${rawPath}`);
  }
  const segments: string[] = [];
  for (const segment of slashed.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      throw new DomainError("sense-subscription-invalid", `订阅 path 不允许包含 ..：${rawPath}`);
    }
    segments.push(segment);
  }
  if (segments.length === 0) {
    throw new DomainError("sense-subscription-invalid", "订阅 path 不能解析为有效项目相对文件路径");
  }
  return segments.join("/");
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function segmentMatcher(segment: string): (part: string) => boolean {
  if (!segment.includes("*")) {
    return (part) => part === segment;
  }
  const pattern = "^" + segment.split("*").map(escapeRegExp).join(".*") + "$";
  const regex = new RegExp(pattern);
  return (part) => regex.test(part);
}

function compileWhitelistPattern(rawPattern: unknown): (relPath: string) => boolean {
  if (typeof rawPattern !== "string" || rawPattern.trim() === "") {
    throw new DomainError("sense-source-invalid", "allowedPathPatterns 的每项必须是非空字符串");
  }
  const slashed = rawPattern.trim().replace(/\\/g, "/");
  if (slashed.startsWith("/") || /^[a-zA-Z]:/.test(slashed)) {
    throw new DomainError("sense-source-invalid", `白名单模式必须是项目相对路径：${rawPattern}`);
  }
  const segments: string[] = [];
  for (const segment of slashed.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      throw new DomainError("sense-source-invalid", `白名单模式不允许包含 ..：${rawPattern}`);
    }
    segments.push(segment);
  }
  if (segments.length === 0) {
    throw new DomainError("sense-source-invalid", `白名单模式不能为空：${rawPattern}`);
  }
  const matchers = segments.map((segment) =>
    segment === "**" ? null : segmentMatcher(segment),
  );
  const totalSegments = matchers.length;

  const walk = (patternIndex: number, pathIndex: number, parts: ReadonlyArray<string>): boolean => {
    if (patternIndex === totalSegments) return pathIndex === parts.length;
    const matcher = matchers[patternIndex];
    if (matcher === undefined || matcher === null) {
      /** `**` 匹配 0..n 个路径段（段数有界，常规路径 < 64 段）。 */
      for (let nextPathIndex = pathIndex; nextPathIndex <= parts.length; nextPathIndex += 1) {
        if (walk(patternIndex + 1, nextPathIndex, parts)) return true;
      }
      return false;
    }
    if (pathIndex >= parts.length) return false;
    return matcher(parts[pathIndex] as string) && walk(patternIndex + 1, pathIndex + 1, parts);
  };

  return (relPath) => walk(0, 0, relPath.split("/"));
}

export function createFileWatchSenseSourceAdapter(
  definition: FileWatchSenseSourceDefinition,
  ports: FileWatchAccessPorts,
): SenseSourceAdapter {
  const sourceId = assertSenseSourceId(definition.sourceId);
  if (definition.kind !== "file-watch") {
    throw new DomainError("sense-source-invalid", "file-watch 适配器的 kind 必须为 file-watch");
  }
  if (
    definition.allowedPathPatterns === undefined ||
    !Array.isArray(definition.allowedPathPatterns) ||
    definition.allowedPathPatterns.length === 0
  ) {
    throw new DomainError("sense-source-invalid", "file-watch 源必须声明非空 allowedPathPatterns 白名单");
  }
  if (definition.contentMode !== undefined && definition.contentMode !== "summary" && definition.contentMode !== "content") {
    throw new DomainError("sense-source-invalid", "contentMode 只能是 summary 或 content");
  }
  const contentMode = definition.contentMode ?? "summary";
  if (definition.defaultFormatTemplate !== undefined) assertSenseFormatTemplate(definition.defaultFormatTemplate);
  if (definition.defaultIntervalSeconds !== undefined) assertSenseIntervalSeconds(definition.defaultIntervalSeconds);
  const clampMs = (value: number | undefined, fallback: number, min: number, max: number, fieldName: string): number => {
    if (value === undefined) return fallback;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new DomainError("sense-source-invalid", `${fieldName} 必须在 ${String(min)}–${String(max)} 毫秒之间`);
    }
    return Math.floor(value);
  };
  const debounceMs = clampMs(definition.debounceMs, FILE_WATCH_DEFAULT_DEBOUNCE_MS, 10, 30_000, "debounceMs");
  const minEmitIntervalMs = clampMs(
    definition.minEmitIntervalMs,
    FILE_WATCH_DEFAULT_MIN_EMIT_INTERVAL_MS,
    50,
    600_000,
    "minEmitIntervalMs",
  );
  const fallbackPollIntervalMs = clampMs(
    definition.fallbackPollIntervalMs,
    FILE_WATCH_DEFAULT_FALLBACK_POLL_MS,
    100,
    600_000,
    "fallbackPollIntervalMs",
  );

  const whitelistMatchers = definition.allowedPathPatterns.map(compileWhitelistPattern);
  const label = definition.label ?? sourceId;
  const lastSignatureByKey = new Map<string, string>();
  const lastValueByKey = new Map<string, string>();

  const isWhitelisted = (relPath: string): boolean =>
    whitelistMatchers.some((matcher) => matcher(relPath));

  const requireRelativePath = (sourceParams: SenseSourceParams | undefined): string => {
    const rawPath = sourceParams?.["path"];
    if (typeof rawPath !== "string") {
      throw new DomainError("sense-subscription-invalid", "file-watch 订阅必须携带 path 参数");
    }
    const relPath = normalizeSenseRelativePath(rawPath);
    if (!isWhitelisted(relPath)) {
      throw new DomainError(
        "sense-subscription-invalid",
        `订阅路径不在宿主声明的白名单路径内：${relPath}（允许模板：${definition.allowedPathPatterns.join(", ")}）`,
      );
    }
    return relPath;
  };

  const buildSnapshot = async (input: {
    readonly relPath: string;
    readonly projectIdentifier: string;
    readonly workspaceRootPath: string;
  }): Promise<{ value: string; observedAtIso?: string }> => {
    const absolutePath = await ports.resolveGuardedPath({
      workspaceRootPath: input.workspaceRootPath,
      relativePath: input.relPath,
    });
    let stat: Awaited<ReturnType<typeof fs.stat>> | null;
    try {
      const loadedStat = await fs.stat(absolutePath);
      stat = loadedStat.isFile() ? loadedStat : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      stat = null;
    }
    const key = `${input.projectIdentifier}\u0000${input.relPath}`;
    const signature = stat === null ? "missing" : `${String(stat.size)}:${String(stat.mtimeMs)}`;
    const previousSignature = lastSignatureByKey.get(key);
    const previousValue = lastValueByKey.get(key);
    if (previousSignature === signature && previousValue !== undefined) {
      return {
        value: previousValue,
        ...(stat === null ? {} : { observedAtIso: new Date(stat.mtimeMs).toISOString() }),
      };
    }
    const change = stat === null ? "deleted" : previousSignature === "missing" ? "created" : "modified";
    const summary: Record<string, unknown> = {
      path: input.relPath,
      change,
      sizeBytes: stat?.size ?? 0,
      mtimeMs: stat === null ? 0 : Math.round(stat.mtimeMs),
    };
    if (contentMode === "content" && stat !== null) {
      summary["content"] = await ports.readFileText({
        absolutePath,
        maximumCharacters: FILE_WATCH_MAX_CONTENT_CHARACTERS,
      });
    }
    const value = JSON.stringify(summary);
    lastSignatureByKey.set(key, signature);
    lastValueByKey.set(key, value);
    return {
      value,
      ...(stat === null ? {} : { observedAtIso: new Date(stat.mtimeMs).toISOString() }),
    };
  };

  return {
    sourceId,
    kind: "file-watch",
    label,
    ...(definition.defaultFormatTemplate === undefined
      ? {}
      : { defaultFormatTemplate: definition.defaultFormatTemplate }),
    defaultIntervalSeconds: definition.defaultIntervalSeconds ?? 300,
    maximumObservationCharacters: contentMode === "content" ? 8_192 : 2_048,

    async normalizeSubscriptionParams({ params, workspaceRootPath }) {
      for (const key of Object.keys(params)) {
        if (key !== "path") {
          throw new DomainError("sense-subscription-invalid", `file-watch 订阅只接受 path 参数（收到多余字段 ${key}）`);
        }
      }
      const relPath = requireRelativePath({ path: params["path"] as string | number | boolean });
      if (workspaceRootPath !== undefined) {
        try {
          await ports.resolveGuardedPath({ workspaceRootPath, relativePath: relPath });
        } catch (error) {
          if (error instanceof DomainError && error.errorCode === "sense-subscription-invalid") throw error;
          throw new DomainError(
            "sense-subscription-invalid",
            `订阅路径未通过工作区/受保护存储/敏感路径守卫：${(error as Error).message}`,
          );
        }
      }
      return { path: relPath };
    },

    async read(context) {
      const relPath = requireRelativePath(context?.sourceParams);
      if (context?.workspaceRootPath === undefined) {
        throw new DomainError("sense-source-read-failed", "缺少工作区根路径，无法读取文件感知源");
      }
      const snapshot = await buildSnapshot({
        relPath,
        projectIdentifier: context.projectIdentifier ?? "workspace",
        workspaceRootPath: context.workspaceRootPath,
      });
      return {
        value: snapshot.value,
        ...(snapshot.observedAtIso === undefined ? {} : { observedAtIso: snapshot.observedAtIso }),
      };
    },

    async watchForSubscription({ sourceParams, projectIdentifier, workspaceRootPath, onReading }) {
      const relPath = requireRelativePath(sourceParams);
      const key = `${projectIdentifier}\u0000${relPath}`;
      const absolutePath = await ports.resolveGuardedPath({
        workspaceRootPath,
        relativePath: relPath,
      });

      let disposed = false;
      let debounceTimer: ReturnType<typeof setTimeout> | null = null;
      let watcher: FSWatcher | null = null;
      let lastEmittedAtMs = 0;
      let lastWatchEmittedValue = lastValueByKey.get(key) ?? null;

      const flush = async (): Promise<void> => {
        if (disposed) return;
        const nowMs = Date.now();
        const elapsedMs = nowMs - lastEmittedAtMs;
        if (lastEmittedAtMs !== 0 && elapsedMs < minEmitIntervalMs) {
          const waitMs = Math.max(10, minEmitIntervalMs - elapsedMs);
          debounceTimer = setTimeout(() => {
            debounceTimer = null;
            void flush();
          }, waitMs);
          debounceTimer.unref?.();
          return;
        }
        lastEmittedAtMs = nowMs;
        try {
          const snapshot = await buildSnapshot({
            relPath,
            projectIdentifier,
            workspaceRootPath,
          });
          if (disposed) return;
          if (snapshot.value !== lastWatchEmittedValue) {
            lastWatchEmittedValue = snapshot.value;
            onReading({
              value: snapshot.value,
              ...(snapshot.observedAtIso === undefined ? {} : { observedAtIso: snapshot.observedAtIso }),
            });
          }
        } catch {
          /** 事件路径读取失败留给周期 pollDueSubscriptions 写入 lastError（不在回调里伪造读数）。 */
        }
      };

      const schedule = (): void => {
        if (disposed) return;
        if (debounceTimer !== null) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          void flush();
        }, debounceMs);
        debounceTimer.unref?.();
      };

      try {
        const currentWatcher = fsWatch(absolutePath, { persistent: false }, () => schedule());
        watcher = currentWatcher;
        currentWatcher.on("error", () => {
          try {
            currentWatcher.close();
          } catch {
            /** 忽略重复关闭错误 */
          }
          if (watcher === currentWatcher) watcher = null;
        });
      } catch {
        /** fs.watch 不可用 ⇒ 仅靠下方 stat 兜底轮询 */
        watcher = null;
      }

      const fallbackTimer = setInterval(() => schedule(), fallbackPollIntervalMs);
      fallbackTimer.unref?.();

      return {
        dispose(): void {
          if (disposed) return;
          disposed = true;
          if (debounceTimer !== null) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
          }
          clearInterval(fallbackTimer);
          if (watcher !== null) {
            try {
              watcher.close();
            } catch {
              /** 忽略重复关闭 */
            }
            watcher = null;
          }
        },
      } satisfies SenseSubscriptionWatcherHandle;
    },
  };
}
