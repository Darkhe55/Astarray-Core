/**
 * 感知源适配器契约（Sense Source 一期，2026-12-25）。
 *
 * 契约边界：
 * - 适配器由**宿主装配层**注册；Agent 只能按 `sourceId` 订阅，绝不提交命令字符串或参数。
 * - `read()` 是**拉取语义**（返回一次最新观测，返回 Promise 是因为底层可能是受控进程执行），
 *   不代表 JS 同步阻塞；`watch()` 是二期/事件型适配器的预留可选端口（一期 command 不实现）。
 * - `kind` 字段为一期/二期适配器类型标识：一期内置 `"command"`；
 *   `"file-watch"` / `"http-poll"` 仅作类型预留，本文件不实现它们。
 * - command 适配器本身**不直接起子进程**：所有命令执行经宿主注入的 `CommandSenseRunner`
 *   受控执行端口（生产实现走 `PolicyWrapper` → `processExecution` 工具 → `ProcessExecutionController`
 *   → 沙箱后端，权限裁决与沙箱环境白名单在既有链路逐次生效，无宿主直执降级通道）。
 */
import { DomainError } from "../core/errors.js";
import type { SenseSourceParams } from "./sense-source-store.js";

export interface SenseSubscriptionWatcherHandle {
  dispose(): void;
}

export const SENSE_SOURCE_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
export const SENSE_MAX_RAW_VALUE_CHARACTERS = 4_000;
export const SENSE_MAX_FORMATTED_TEXT_CHARACTERS = 2_000;

export type SenseSourceKind = "command" | "file-watch" | "http-poll";

export interface SenseSourceReading {
  /** 适配器读到的原始观测文本（已裁剪、已截断到上限）。 */
  readonly value: string;
  /** 观测产生时间（ISO 8601）；适配器未给时由管理器以当前时钟补齐。 */
  readonly observedAtIso?: string;
}

export interface SenseSourceWatchContext {
  readonly signal: AbortSignal;
  readonly onReading: (reading: SenseSourceReading) => void;
}

export interface SenseSourceAdapter {
  readonly sourceId: string;
  /** 适配器类型标识（一期内置 "command"；接口允许后续 kind 扩展）。 */
  readonly kind: string;
  /** 面向 Agent/用户展示的来源名称（不含命令行或路径秘密）。 */
  readonly label: string;
  readonly defaultFormatTemplate?: string;
  readonly defaultIntervalSeconds?: number;
  /** 观测原文最大保留字符数（缺省 4000；http-poll 等可声明到 maximumResponseBytes 对应上限）。 */
  readonly maximumObservationCharacters?: number;
  /** 拉取一次最新值；失败必须抛错（不得把失败伪装成有效读数）。 */
  read(context?: {
    readonly signal?: AbortSignal;
    readonly projectIdentifier?: string;
    readonly sourceParams?: SenseSourceParams;
    readonly workspaceRootPath?: string;
  }): Promise<SenseSourceReading>;
  /** 事件流通用预留（二期按订阅事件流优先用 `watchForSubscription`）。 */
  watch?(context: SenseSourceWatchContext): Promise<void>;
  /**
   * 订阅参数规范化与白名单校验（宿主源适配器实现）：Agent 传入的源参数在此被收敛为白名单内
   * 固定结构（如 file-watch 的 `{ path }`）；越界/非法参数必须抛 `DomainError("sense-subscription-invalid")`。
   * 未实现本方法的源视为**不接受任何源参数**。
   */
  normalizeSubscriptionParams?(input: {
    readonly params: Readonly<Record<string, unknown>>;
    readonly projectIdentifier: string;
    readonly workspaceRootPath?: string;
  }): Promise<SenseSourceParams> | SenseSourceParams;
  /**
   * 按订阅的事件监听（file-watch 实现）：返回幂等 disposer；观测经 `onReading` 上报。
   * 适配器内部负责去抖与速率上限。
   */
  watchForSubscription?(input: {
    readonly sourceParams: SenseSourceParams;
    readonly projectIdentifier: string;
    readonly workspaceRootPath: string;
    readonly onReading: (reading: SenseSourceReading) => void;
  }): Promise<SenseSubscriptionWatcherHandle> | SenseSubscriptionWatcherHandle;
}

/** 宿主声明的 command 感知源定义（命令与参数白名单的全部来源）。 */
export interface CommandSenseSourceDefinition {
  readonly sourceId: string;
  readonly kind: "command";
  readonly label?: string;
  /** 已在 ExecutionEnvironmentRegistry 登记的环境标识（沙箱环境策略含可执行标识白名单）。 */
  readonly environmentIdentifier: string;
  /** 环境 `executableIdentifiers` 中的键（真实可执行入口由环境策略解析，模型不可见）。 */
  readonly executableIdentifier: string;
  /** 宿主白名单声明的固定参数数组（不经 shell 拼接）。 */
  readonly arguments?: readonly string[];
  /** 项目相对工作目录（须落在环境 allowedInputProjectRelativePrefixes 内）。 */
  readonly workingDirectory?: string;
  /** 单次命令读取超时毫秒（默认 10000，上限 60000）。 */
  readonly timeoutMilliseconds?: number;
  readonly defaultFormatTemplate?: string;
  readonly defaultIntervalSeconds?: number;
}

export interface CommandSenseRunRequest {
  readonly sourceId: string;
  readonly environmentIdentifier: string;
  readonly executableIdentifier: string;
  readonly arguments: readonly string[];
  readonly workingDirectory: string;
  readonly timeoutMilliseconds: number;
  readonly projectIdentifier: string;
}

export interface CommandSenseRunResult {
  readonly stdout: string;
  readonly stderr?: string;
  readonly exitCode: number;
}

export type CommandSenseRunner = (
  request: CommandSenseRunRequest,
  context?: { readonly signal?: AbortSignal },
) => Promise<CommandSenseRunResult>;

export const COMMAND_SENSE_DEFAULT_TIMEOUT_MS = 10_000;
export const COMMAND_SENSE_MAX_TIMEOUT_MS = 60_000;

export function assertSenseSourceId(sourceId: unknown): string {
  if (typeof sourceId !== "string" || !SENSE_SOURCE_ID_PATTERN.test(sourceId)) {
    throw new DomainError(
      "sense-source-invalid",
      "sourceId 必须匹配 /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/",
    );
  }
  return sourceId;
}

function assertNonEmptyText(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new DomainError("sense-source-invalid", `${fieldName} 必须是非空字符串`);
  }
  return value;
}

export function assertSenseIntervalSeconds(value: unknown): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 1 ||
    value > 86_400
  ) {
    throw new DomainError(
      "sense-subscription-invalid",
      "intervalSeconds 必须是 1–86400 之间的有限数字（秒）",
    );
  }
  return value;
}

export function assertSenseFormatTemplate(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > 500) {
    throw new DomainError(
      "sense-subscription-invalid",
      "formatTemplate 必须是长度 1–500 的非空字符串模板（占位符 {{value}}）",
    );
  }
  return value;
}

export function renderSenseFormatTemplate(input: {
  readonly template: string;
  readonly value: string;
  readonly sourceId: string;
  readonly observedAtIso: string;
  readonly maximumFormattedCharacters?: number;
}): string {
  const rendered = input.template
    .replaceAll("{{value}}", input.value)
    .replaceAll("{{sourceId}}", input.sourceId)
    .replaceAll("{{observedAtIso}}", input.observedAtIso)
    .trim();
  const maximumCharacters = input.maximumFormattedCharacters ?? SENSE_MAX_FORMATTED_TEXT_CHARACTERS;
  if (rendered.length <= maximumCharacters) return rendered;
  return rendered.slice(0, maximumCharacters - 1) + "…";
}

export function createCommandSenseSourceAdapter(
  definition: CommandSenseSourceDefinition,
  runner: CommandSenseRunner,
): SenseSourceAdapter {
  const sourceId = assertSenseSourceId(definition.sourceId);
  if (definition.kind !== "command") {
    throw new DomainError("sense-source-invalid", "command 适配器的 kind 必须为 command");
  }
  assertNonEmptyText(definition.environmentIdentifier, "environmentIdentifier");
  assertNonEmptyText(definition.executableIdentifier, "executableIdentifier");
  const workingDirectory = definition.workingDirectory ?? ".";
  if (
    workingDirectory.trim() === "" ||
    workingDirectory.startsWith("/") ||
    workingDirectory.startsWith("\\") ||
    /^[a-zA-Z]:/.test(workingDirectory) ||
    workingDirectory.split(/[\\/]/u).includes("..")
  ) {
    throw new DomainError(
      "sense-source-invalid",
      "workingDirectory 必须是项目相对目录且不得包含 ..",
    );
  }
  const timeoutMilliseconds =
    definition.timeoutMilliseconds ?? COMMAND_SENSE_DEFAULT_TIMEOUT_MS;
  if (
    typeof timeoutMilliseconds !== "number" ||
    !Number.isFinite(timeoutMilliseconds) ||
    timeoutMilliseconds < 1 ||
    timeoutMilliseconds > COMMAND_SENSE_MAX_TIMEOUT_MS
  ) {
    throw new DomainError(
      "sense-source-invalid",
      `timeoutMilliseconds 必须在 1–${String(COMMAND_SENSE_MAX_TIMEOUT_MS)} 之间`,
    );
  }
  const rawArguments = definition.arguments ?? [];
  if (!Array.isArray(rawArguments) || rawArguments.some((arg) => typeof arg !== "string")) {
    throw new DomainError("sense-source-invalid", "arguments 必须是宿主声明的字符串数组");
  }
  if (definition.defaultFormatTemplate !== undefined) {
    assertSenseFormatTemplate(definition.defaultFormatTemplate);
  }
  if (definition.defaultIntervalSeconds !== undefined) {
    assertSenseIntervalSeconds(definition.defaultIntervalSeconds);
  }

  /** 拷贝并冻结宿主白名单快照：注册后外部对象被改不会影响已登记适配器。 */
  const frozenDefinition = Object.freeze({
    sourceId,
    environmentIdentifier: definition.environmentIdentifier,
    executableIdentifier: definition.executableIdentifier,
    arguments: Object.freeze([...rawArguments]),
    workingDirectory,
    timeoutMilliseconds: Math.floor(timeoutMilliseconds),
    label: definition.label ?? sourceId,
  });
  if (typeof runner !== "function") {
    throw new DomainError("sense-source-invalid", "command 适配器缺少受控命令执行端口");
  }

  return {
    sourceId: frozenDefinition.sourceId,
    kind: "command",
    label: frozenDefinition.label,
    ...(definition.defaultFormatTemplate === undefined
      ? {}
      : { defaultFormatTemplate: definition.defaultFormatTemplate }),
    ...(definition.defaultIntervalSeconds === undefined
      ? {}
      : { defaultIntervalSeconds: definition.defaultIntervalSeconds }),
    async read(context) {
      const result = await runner(
        {
          sourceId: frozenDefinition.sourceId,
          environmentIdentifier: frozenDefinition.environmentIdentifier,
          executableIdentifier: frozenDefinition.executableIdentifier,
          arguments: [...frozenDefinition.arguments],
          workingDirectory: frozenDefinition.workingDirectory,
          timeoutMilliseconds: frozenDefinition.timeoutMilliseconds,
          projectIdentifier: context?.projectIdentifier ?? "workspace",
        },
        { ...(context?.signal === undefined ? {} : { signal: context.signal }) },
      );
      if (result.exitCode !== 0) {
        throw new DomainError(
          "sense-source-read-failed",
          `感知源命令退出码非 0（${String(result.exitCode)}）：${(result.stderr ?? "").slice(0, 200)}`,
        );
      }
      const value = result.stdout.trim();
      if (value === "") {
        throw new DomainError("sense-source-read-failed", "感知源命令 stdout 为空");
      }
      return {
        value: value.slice(0, SENSE_MAX_RAW_VALUE_CHARACTERS),
      };
    },
  };
}
