/**
 * 感知订阅管理器（Sense Source 一期 2026-12-25；二期扩展 file-watch / http-poll / condition）。
 *
 * 职责：
 * - 宿主侧注册适配器：`registerCommandSource` / `registerFileWatchSource` / `registerHttpPollSource`
 *   或通用 `registerAdapter`；Agent 只能按 `sourceId` 订阅。
 * - 订阅的增/调/关/查与事件监听生命周期，状态全部落 `SenseSubscriptionStore`（原子写、schemaVersion 1）。
 * - 投递渠道（`deliveryMode`）：`turn` 随回合拉取注入 / `bubble` 监控气泡 / `agent` 经宿主桥回灌 Agent 回合。
 * - 触发模式（`conditionMode`）与渠道正交：
 *   - `always`（默认）：每次新观测都写入缓存并在对应渠道注入/推送（一期行为）；
 *   - `on-condition`：声明式谓词满足才注入/推送（`condition` 必填；缺失值求值为 false）；
 *   - `on-change`：原始观测值 `rawValue` 与上次已成功投递到该渠道的值不同才注入/推送
 *     （比较 `rawValue` 而非 `formattedText`/`observationSequence`，模板时间戳与周期轮询不会误触发）。
 * - 网络与文件安全端口：`hostFetcher`（「网络出口由宿主裁决」，生产默认实现另过 `network.read` 门控）、
 *   `fileWatchAccessPorts`（工作区/受保护存储/敏感路径与 DLP 检查端口）均由宿主装配注入，适配器不直开出站/裸读旁路。
 */
import { randomUUID } from "node:crypto";

import { DomainError } from "../core/errors.js";
import {
  SENSE_MAX_RAW_VALUE_CHARACTERS,
  assertSenseFormatTemplate,
  assertSenseIntervalSeconds,
  assertSenseSourceId,
  createCommandSenseSourceAdapter,
  renderSenseFormatTemplate,
  type CommandSenseRunner,
  type CommandSenseSourceDefinition,
  type SenseSourceAdapter,
  type SenseSubscriptionWatcherHandle,
} from "./sense-source-adapter.js";
import {
  type FileWatchAccessPorts,
  createFileWatchSenseSourceAdapter,
  type FileWatchSenseSourceDefinition,
} from "./sense-file-watch-adapter.js";
import {
  type HttpPollSenseSourceDefinition,
  type SenseHttpFetcher,
  createHttpPollSenseSourceAdapter,
} from "./sense-http-poll-adapter.js";
import {
  evaluateSenseCondition,
  parseSenseConditionMode,
  parseSenseConditionPredicate,
  type SenseConditionMode,
  type SenseConditionPredicate,
} from "./sense-source-condition.js";
import type { SenseTurnInjectionCandidate } from "./sense-source-injection.js";
import {
  SENSE_DELIVERY_MODES,
  SenseSubscriptionStore,
  type SenseDeliveryMode,
  type SenseSourceParams,
  type SenseSubscription,
} from "./sense-source-store.js";

export interface SenseBubbleDeliveryInput {
  readonly projectIdentifier: string;
  readonly sourceId: string;
  readonly label: string;
  readonly text: string;
  readonly occurredAtIso: string;
  readonly messageIdentifier: string;
}

export interface SenseAgentTurnDeliveryInput {
  readonly projectIdentifier: string;
  readonly agentInstanceId: string;
  readonly prompt: string;
  readonly idempotencyKey: string;
}

export interface SenseAlertInput {
  readonly alertIdentifier: string;
  readonly sourceId: string;
  readonly errorMessage: string;
  readonly occurredAtIso: string;
}

export interface SenseSourceManagerOptions {
  readonly stateDirectory: string;
  readonly commandRunner: CommandSenseRunner;
  readonly bubbleDelivery?: (input: SenseBubbleDeliveryInput) => Promise<void>;
  readonly agentTurnDelivery?: (input: SenseAgentTurnDeliveryInput) => Promise<void>;
  readonly alertSink?: (input: SenseAlertInput) => Promise<void>;
  /** http-poll 网络出口端口（「网络出口由宿主裁决」；未提供时 registerHttpPollSource fail-closed）。 */
  readonly hostFetcher?: SenseHttpFetcher;
  /** file-watch 受控路径/内容读取端口（未提供时 registerFileWatchSource fail-closed）。 */
  readonly fileWatchAccessPorts?: FileWatchAccessPorts;
  /** 按项目标识解析工作区绝对根（用于路径边界与 watcher）；缺省回退 process.cwd()。 */
  readonly resolveWorkspaceRoot?: (projectIdentifier: string) => Promise<string>;
  readonly nowIso?: () => string;
  readonly defaultTurnIntervalSeconds?: number;
}

export interface SenseSubscribeRequest {
  readonly subscriberAgentInstanceId: string;
  readonly projectIdentifier: string;
  readonly sourceId: string;
  readonly formatTemplate?: string;
  readonly intervalSeconds?: number;
  readonly deliveryMode?: SenseDeliveryMode;
  readonly priority?: number;
  readonly staleAfterSeconds?: number;
  readonly label?: string;
  readonly conditionMode?: SenseConditionMode;
  readonly condition?: unknown;
  /** 源参数（file-watch 为 { path }；宿主适配器 normalizeSubscriptionParams 负责校验收敛）。 */
  readonly sourceParams?: Readonly<Record<string, unknown>>;
  /** harness 提供的工作区根（优先于 resolveWorkspaceRoot）；模型参数不可指定。 */
  readonly workspaceRootPath?: string;
}

export interface SenseAdjustRequest {
  readonly subscriptionId: string;
  readonly subscriberAgentInstanceId: string;
  readonly intervalSeconds?: number;
  readonly formatTemplate?: string;
  readonly deliveryMode?: SenseDeliveryMode;
  readonly priority?: number;
  readonly staleAfterSeconds?: number;
  readonly label?: string;
  readonly action?: "pause" | "resume";
  readonly conditionMode?: SenseConditionMode;
  /** 传 null 清除 condition；仅在（调整后的）conditionMode="on-condition" 下允许非空值。 */
  readonly condition?: unknown;
}

export interface SenseCloseResult {
  readonly subscriptionId: string;
  readonly closed: true;
}

function withOptionalCondition(
  record: SenseSubscription,
  condition: SenseConditionPredicate | undefined,
): SenseSubscription {
  const next: Record<string, unknown> = { ...record };
  if (condition === undefined) delete next["condition"];
  else next["condition"] = condition;
  return next as unknown as SenseSubscription;
}

export class SenseSourceManager {
  private readonly store: SenseSubscriptionStore;
  private readonly adapters = new Map<string, SenseSourceAdapter>();
  private readonly options: SenseSourceManagerOptions;
  private readonly nowIso: () => string;
  private readonly inFlightReads = new Map<string, Promise<unknown>>();
  private readonly watchTaskQueues = new Map<string, Promise<void>>();
  private readonly subscriptionWatchers = new Map<string, SenseSubscriptionWatcherHandle>();
  private readonly watcherStarting = new Map<string, Promise<void>>();
  private backgroundTimer: ReturnType<typeof setInterval> | null = null;
  private isDisposed = false;

  constructor(options: SenseSourceManagerOptions) {
    this.options = options;
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
    this.store = new SenseSubscriptionStore({ stateDirectory: options.stateDirectory });
  }

  /** 宿主专用：注册适配器实例（同 sourceId 重复注册拒绝）。 */
  registerAdapter(adapter: SenseSourceAdapter): void {
    if (this.isDisposed) {
      throw new DomainError("sense-manager-disposed", "感知管理器已关闭");
    }
    assertSenseSourceId(adapter.sourceId);
    if (typeof adapter.read !== "function" || typeof adapter.kind !== "string" || adapter.kind === "") {
      throw new DomainError("sense-source-invalid", "适配器契约不完整（缺 kind/read）");
    }
    if (typeof adapter.label !== "string" || adapter.label.trim() === "") {
      throw new DomainError("sense-source-invalid", "适配器 label 必须是非空字符串");
    }
    if (this.adapters.has(adapter.sourceId)) {
      throw new DomainError("sense-source-duplicate", `感知源已注册：${adapter.sourceId}`);
    }
    this.adapters.set(adapter.sourceId, adapter);
  }

  /** 宿主专用：按 command 定义注册（命令与参数在此刻冻结，Agent 只能引用 sourceId）。 */
  registerCommandSource(definition: CommandSenseSourceDefinition): SenseSourceAdapter {
    const adapter = createCommandSenseSourceAdapter(definition, this.options.commandRunner);
    this.registerAdapter(adapter);
    return adapter;
  }

  /** 宿主专用：注册 file-watch 源（白名单路径模板在此声明；同时恢复已有订阅的 watcher）。 */
  registerFileWatchSource(definition: FileWatchSenseSourceDefinition): SenseSourceAdapter {
    if (this.options.fileWatchAccessPorts === undefined) {
      throw new DomainError("sense-source-invalid", "file-watch 缺少受控文件访问端口（fileWatchAccessPorts）");
    }
    const adapter = createFileWatchSenseSourceAdapter(definition, this.options.fileWatchAccessPorts);
    this.registerAdapter(adapter);
    void this.restoreWatchersForSource(adapter.sourceId).catch(() => undefined);
    return adapter;
  }

  /** 宿主专用：注册 http-poll 源（固定 URL/方法/请求头，使用注入的 hostFetcher 出站）。 */
  registerHttpPollSource(definition: HttpPollSenseSourceDefinition): SenseSourceAdapter {
    if (this.options.hostFetcher === undefined) {
      throw new DomainError("sense-source-invalid", "http-poll 缺少 hostFetcher 网络出口端口");
    }
    const adapter = createHttpPollSenseSourceAdapter(definition, this.options.hostFetcher);
    this.registerAdapter(adapter);
    return adapter;
  }

  listAvailableSources(): Array<{ sourceId: string; kind: string; label: string }> {
    return [...this.adapters.values()]
      .map((adapter) => ({ sourceId: adapter.sourceId, kind: adapter.kind, label: adapter.label }))
      .sort((left, right) => left.sourceId.localeCompare(right.sourceId));
  }

  private assertDeliveryMode(value: unknown): SenseDeliveryMode {
    if (typeof value !== "string" || !SENSE_DELIVERY_MODES.includes(value as SenseDeliveryMode)) {
      throw new DomainError(
        "sense-subscription-invalid",
        `deliveryMode 必须是 ${SENSE_DELIVERY_MODES.join(" / ")} 之一`,
      );
    }
    return value as SenseDeliveryMode;
  }

  private assertPriority(value: unknown): number {
    if (typeof value !== "number" || !Number.isInteger(value) || Math.abs(value) > 100_000) {
      throw new DomainError("sense-subscription-invalid", "priority 必须是整数（绝对值 ≤100000）");
    }
    return value;
  }

  private assertStaleAfterSeconds(value: unknown): number {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 1 || value > 86_400) {
      throw new DomainError("sense-subscription-invalid", "staleAfterSeconds 必须是 1–86400 的数字");
    }
    return value;
  }

  private assertLabel(value: unknown): string {
    if (typeof value !== "string" || value.trim() === "" || value.length > 120) {
      throw new DomainError("sense-subscription-invalid", "label 必须是 1–120 字符的非空字符串");
    }
    return value;
  }

  private assertSourceParamsObject(value: unknown): Record<string, unknown> {
    if (value === undefined) return {};
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new DomainError("sense-subscription-invalid", "sourceParams 必须是 JSON 对象");
    }
    return value as Record<string, unknown>;
  }

  private async resolveWorkspaceRootFor(projectIdentifier: string, explicit?: string): Promise<string> {
    if (explicit !== undefined && explicit.trim() !== "") return explicit;
    if (this.options.resolveWorkspaceRoot !== undefined) {
      return await this.options.resolveWorkspaceRoot(projectIdentifier);
    }
    return process.cwd();
  }

  async subscribe(request: SenseSubscribeRequest): Promise<SenseSubscription> {
    if (
      typeof request.subscriberAgentInstanceId !== "string" ||
      request.subscriberAgentInstanceId.trim() === "" ||
      typeof request.projectIdentifier !== "string" ||
      request.projectIdentifier.trim() === ""
    ) {
      throw new DomainError("sense-subscription-invalid", "缺少订阅者身份或项目标识");
    }
    const sourceId = assertSenseSourceId(request.sourceId);
    const adapter = this.adapters.get(sourceId);
    if (adapter === undefined) {
      throw new DomainError(
        "sense-source-not-found",
        `未注册的感知源：${sourceId}（Agent 只能订阅宿主已声明注册的源，不能自行创建命令/文件/HTTP 源）`,
      );
    }

    const conditionMode =
      request.conditionMode === undefined ? "always" : parseSenseConditionMode(request.conditionMode);
    let condition: SenseConditionPredicate | undefined;
    if (request.condition !== undefined && request.condition !== null) {
      if (conditionMode !== "on-condition") {
        throw new DomainError(
          "sense-condition-unsupported",
          "condition 仅在 conditionMode=on-condition 模式下使用（always / on-change 不接受 condition）",
        );
      }
      condition = parseSenseConditionPredicate(request.condition);
    } else if (conditionMode === "on-condition") {
      throw new DomainError("sense-subscription-invalid", "conditionMode=on-condition 时 condition 必填");
    }

    const intervalSeconds = assertSenseIntervalSeconds(
      request.intervalSeconds ?? adapter.defaultIntervalSeconds ?? this.options.defaultTurnIntervalSeconds ?? 60,
    );
    const formatTemplate = assertSenseFormatTemplate(
      request.formatTemplate ?? adapter.defaultFormatTemplate ?? "{{value}}",
    );
    const deliveryMode = this.assertDeliveryMode(request.deliveryMode ?? "turn");
    const priority = request.priority === undefined ? 0 : this.assertPriority(request.priority);
    const staleAfterSeconds =
      request.staleAfterSeconds === undefined
        ? undefined
        : this.assertStaleAfterSeconds(request.staleAfterSeconds);
    const label = request.label === undefined ? undefined : this.assertLabel(request.label);

    const rawSourceParams = this.assertSourceParamsObject(request.sourceParams);
    let workspaceRootPath: string | undefined;
    if (adapter.normalizeSubscriptionParams !== undefined || adapter.watchForSubscription !== undefined) {
      workspaceRootPath = await this.resolveWorkspaceRootFor(
        request.projectIdentifier,
        request.workspaceRootPath,
      );
    }
    let normalizedSourceParams: SenseSourceParams;
    if (adapter.normalizeSubscriptionParams !== undefined) {
      normalizedSourceParams = await adapter.normalizeSubscriptionParams({
        params: rawSourceParams,
        projectIdentifier: request.projectIdentifier,
        ...(workspaceRootPath === undefined ? {} : { workspaceRootPath }),
      });
    } else if (Object.keys(rawSourceParams).length > 0) {
      throw new DomainError(
        "sense-subscription-invalid",
        `感知源 ${sourceId} 不接受订阅参数（URL/命令/路径等均由宿主声明）`,
      );
    } else {
      normalizedSourceParams = {};
    }

    const nowIso = this.nowIso();
    const nowMs = Date.parse(nowIso);
    let subscription: SenseSubscription = {
      subscriptionId: "sense-" + randomUUID(),
      sourceId,
      subscriberAgentInstanceId: request.subscriberAgentInstanceId,
      projectIdentifier: request.projectIdentifier,
      formatTemplate,
      intervalSeconds,
      ...(staleAfterSeconds === undefined ? {} : { staleAfterSeconds }),
      deliveryMode,
      conditionMode,
      priority,
      sourceParams: normalizedSourceParams,
      status: "active",
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      nextDueAtIso: new Date(nowMs + intervalSeconds * 1000).toISOString(),
      observationSequence: 0,
      latestObservation: null,
      lastError: null,
      lastTurnInjectedRawValue: null,
      lastPushedRawValue: null,
      ...(label === undefined ? {} : { label }),
    };
    if (condition !== undefined) subscription = withOptionalCondition(subscription, condition);
    await this.store.insert(subscription);
    /** 订阅即做一次初读填充缓存（失败记 lastError，不让订阅凭空丢失）；后续按 intervalSeconds 周期刷新。 */
    await this.runPoll(subscription.subscriptionId, { force: true });
    const created = await this.requireSubscription(subscription.subscriptionId);
    await this.syncSubscriptionWatcher(created);
    return created;
  }

  async adjust(request: SenseAdjustRequest): Promise<SenseSubscription> {
    const current = await this.requireOwned(request.subscriptionId, request.subscriberAgentInstanceId);
    const hasAnyField =
      request.intervalSeconds !== undefined ||
      request.formatTemplate !== undefined ||
      request.deliveryMode !== undefined ||
      request.priority !== undefined ||
      request.staleAfterSeconds !== undefined ||
      request.label !== undefined ||
      request.action !== undefined ||
      request.conditionMode !== undefined ||
      request.condition !== undefined;
    if (!hasAnyField) {
      throw new DomainError("sense-subscription-invalid", "sense_adjust 至少需要一个调整字段");
    }
    if (
      request.action !== undefined &&
      request.action !== "pause" &&
      request.action !== "resume"
    ) {
      throw new DomainError("sense-subscription-invalid", "action 只能是 pause 或 resume");
    }
    const intervalSeconds =
      request.intervalSeconds === undefined ? undefined : assertSenseIntervalSeconds(request.intervalSeconds);
    const formatTemplate =
      request.formatTemplate === undefined ? undefined : assertSenseFormatTemplate(request.formatTemplate);
    const deliveryMode =
      request.deliveryMode === undefined ? undefined : this.assertDeliveryMode(request.deliveryMode);
    const priority = request.priority === undefined ? undefined : this.assertPriority(request.priority);
    const staleAfterSeconds =
      request.staleAfterSeconds === undefined ? undefined : this.assertStaleAfterSeconds(request.staleAfterSeconds);
    const label = request.label === undefined ? undefined : this.assertLabel(request.label);

    const nextConditionMode =
      request.conditionMode === undefined
        ? current.conditionMode
        : parseSenseConditionMode(request.conditionMode);
    let nextCondition: SenseConditionPredicate | undefined;
    if (request.condition === null) {
      nextCondition = undefined;
    } else if (request.condition !== undefined) {
      nextCondition = parseSenseConditionPredicate(request.condition);
      if (nextConditionMode !== "on-condition") {
        throw new DomainError(
          "sense-condition-unsupported",
          "condition 仅在 conditionMode=on-condition 模式下使用",
        );
      }
    } else {
      /** 切离 on-condition 自动清掉旧条件；留在 on-condition 未传新条件则沿用旧条件。 */
      nextCondition = nextConditionMode === "on-condition" ? current.condition : undefined;
    }
    if (nextConditionMode === "on-condition" && nextCondition === undefined) {
      throw new DomainError(
        "sense-subscription-invalid",
        "切换到 conditionMode=on-condition 时必须提供 condition",
      );
    }
    if (nextConditionMode !== "on-condition" && nextCondition !== undefined) {
      throw new DomainError("sense-subscription-invalid", "非 on-condition 模式不保留 condition");
    }

    const nowIso = this.nowIso();
    const nowMs = Date.parse(nowIso);
    const updated = await this.store.mutateById(request.subscriptionId, (latest) => {
      const nextInterval = intervalSeconds ?? latest.intervalSeconds;
      const nextStatus =
        request.action === "pause"
          ? "paused"
          : request.action === "resume"
            ? "active"
            : latest.status;
      const shouldResetDue =
        intervalSeconds !== undefined || request.action === "resume";
      const nextBase = {
        ...latest,
        ...(intervalSeconds === undefined ? {} : { intervalSeconds }),
        ...(formatTemplate === undefined ? {} : { formatTemplate }),
        ...(deliveryMode === undefined ? {} : { deliveryMode }),
        ...(priority === undefined ? {} : { priority }),
        ...(staleAfterSeconds === undefined ? {} : { staleAfterSeconds }),
        ...(label === undefined ? {} : { label }),
        conditionMode: nextConditionMode,
        status: nextStatus,
        updatedAtIso: nowIso,
        nextDueAtIso: shouldResetDue
          ? new Date(nowMs + nextInterval * 1000).toISOString()
          : latest.nextDueAtIso,
      };
      return withOptionalCondition(nextBase, nextCondition);
    });
    if (updated === null) {
      throw new DomainError("sense-subscription-not-found", "订阅不存在（可能刚被关闭）");
    }
    await this.syncSubscriptionWatcher(updated);
    return updated;
  }

  async close(input: {
    readonly subscriptionId: string;
    readonly subscriberAgentInstanceId: string;
  }): Promise<SenseCloseResult> {
    await this.requireOwned(input.subscriptionId, input.subscriberAgentInstanceId);
    await this.store.mutateById(input.subscriptionId, () => null);
    this.disposeWatcher(input.subscriptionId);
    return { subscriptionId: input.subscriptionId, closed: true };
  }

  async listForAgent(subscriberAgentInstanceId: string): Promise<SenseSubscription[]> {
    const all = await this.store.list();
    return all
      .filter((entry) => entry.subscriberAgentInstanceId === subscriberAgentInstanceId)
      .sort((left, right) => left.createdAtIso.localeCompare(right.createdAtIso));
  }

  async listAll(): Promise<SenseSubscription[]> {
    return await this.store.list();
  }

  /** 主动立即刷新一条订阅（宿主诊断/测试用；权限与出站门禁照常生效）。 */
  async refreshSubscription(subscriptionId: string): Promise<SenseSubscription> {
    await this.requireSubscription(subscriptionId);
    await this.runPoll(subscriptionId, { force: true });
    return await this.requireSubscription(subscriptionId);
  }

  /** 扫描到期 active 订阅并逐个轮询（顺序执行避免一次拉起过多进程/请求；单源失败不影响其它源）。 */
  async pollDueSubscriptions(nowIsoOverride?: string): Promise<{
    readonly dueCount: number;
    readonly succeededCount: number;
    readonly failedCount: number;
  }> {
    if (this.isDisposed) return { dueCount: 0, succeededCount: 0, failedCount: 0 };
    const nowIso = nowIsoOverride ?? this.nowIso();
    const nowMs = Date.parse(nowIso);
    const all = await this.store.list();
    const due = all.filter(
      (entry) => entry.status === "active" && Date.parse(entry.nextDueAtIso) <= nowMs,
    );
    let succeededCount = 0;
    let failedCount = 0;
    for (const entry of due) {
      const result = await this.runPoll(entry.subscriptionId, {
        force: false,
        scheduledNowIso: nowIso,
      });
      if (result === "succeeded") succeededCount += 1;
      else if (result === "failed") failedCount += 1;
    }
    return { dueCount: due.length, succeededCount, failedCount };
  }

  /** 构造某 Agent 当前回合候选（active + deliveryMode="turn" + 属于本 Agent + 已有观测；条件未满足等标 skipReason）。 */
  async buildTurnCandidates(input: {
    readonly agentInstanceId: string;
  }): Promise<SenseTurnInjectionCandidate[]> {
    const all = await this.store.list();
    const candidates: SenseTurnInjectionCandidate[] = [];
    for (const entry of all) {
      if (
        entry.subscriberAgentInstanceId !== input.agentInstanceId ||
        entry.status !== "active" ||
        entry.deliveryMode !== "turn" ||
        entry.latestObservation === null
      ) {
        continue;
      }
      const rawValue = entry.latestObservation.rawValue;
      let skipReason: string | undefined;
      if (entry.conditionMode === "on-condition") {
        const satisfied =
          entry.condition !== undefined &&
          evaluateSenseCondition({
            condition: entry.condition,
            rawValue,
            formattedText: entry.latestObservation.formattedText,
          });
        if (!satisfied) skipReason = "condition-not-met";
      } else if (entry.conditionMode === "on-change") {
        if (rawValue === entry.lastTurnInjectedRawValue) skipReason = "value-unchanged";
      }
      candidates.push({
        subscriptionId: entry.subscriptionId,
        sourceId: entry.sourceId,
        formattedText: entry.latestObservation.formattedText,
        observedAtIso: entry.latestObservation.observedAtIso,
        priority: entry.priority,
        createdAtIso: entry.createdAtIso,
        staleAfterSeconds:
          entry.staleAfterSeconds ?? Math.max(entry.intervalSeconds * 2, 60),
        rawValue,
        ...(skipReason === undefined ? {} : { skipReason }),
        ...(entry.label === undefined ? {} : { label: entry.label }),
      });
    }
    return candidates;
  }

  /** 装配真正注入后回写 lastTurnInjectedRawValue（仅更新 on-change 订阅，带原值竞态安全）。 */
  async markTurnObservationsInjected(input: {
    readonly agentInstanceId: string;
    readonly entries: ReadonlyArray<{ readonly subscriptionId: string; readonly rawValue?: string }>;
  }): Promise<void> {
    for (const item of input.entries) {
      await this.store.mutateById(item.subscriptionId, (current) => {
        if (current.subscriberAgentInstanceId !== input.agentInstanceId || current.conditionMode !== "on-change") {
          return current;
        }
        const rawValue = item.rawValue ?? current.latestObservation?.rawValue;
        if (rawValue === undefined) return current;
        return { ...current, lastTurnInjectedRawValue: rawValue };
      });
    }
  }

  /** 重启后为持久化的 active 订阅恢复事件监听（文件源适配器重注册后或运行时启动时调用）。 */
  async restorePersistedSubscriptions(): Promise<void> {
    if (this.isDisposed) return;
    let all: SenseSubscription[];
    try {
      all = await this.store.list();
    } catch {
      /** 存储读取失败由工具/显式查询路径 fail-closed 报告，不在启动钩子内抛出阻断 runtime */
      return;
    }
    await Promise.all(all.map(async (entry) => {
      if (entry.status !== "active") return;
      try {
        await this.syncSubscriptionWatcher(entry);
      } catch {
        /** 单订阅 watcher 恢复失败不影响其它订阅 */
      }
    }));
    await Promise.allSettled([...this.watcherStarting.values()]);
  }

  startBackgroundTimer(tickIntervalMilliseconds = 1_000): void {
    if (this.backgroundTimer !== null || this.isDisposed) return;
    this.backgroundTimer = setInterval(() => {
      if (this.isDisposed) return;
      void this.pollDueSubscriptions().catch(() => undefined);
    }, Math.max(50, tickIntervalMilliseconds));
    this.backgroundTimer.unref?.();
  }

  async dispose(): Promise<void> {
    this.isDisposed = true;
    if (this.backgroundTimer !== null) {
      clearInterval(this.backgroundTimer);
      this.backgroundTimer = null;
    }
    for (const subscriptionId of [...this.subscriptionWatchers.keys()]) {
      this.disposeWatcher(subscriptionId);
    }
    await Promise.allSettled([
      ...this.watcherStarting.values(),
      ...this.inFlightReads.values(),
      ...this.watchTaskQueues.values(),
    ]);
  }

  private disposeWatcher(subscriptionId: string): void {
    const handle = this.subscriptionWatchers.get(subscriptionId);
    if (handle !== undefined) {
      this.subscriptionWatchers.delete(subscriptionId);
      try {
        handle.dispose();
      } catch {
        /** 忽略重复关闭 */
      }
    }
  }

  private async syncSubscriptionWatcher(subscription: SenseSubscription): Promise<void> {
    const adapter = this.adapters.get(subscription.sourceId);
    const wantsWatcher =
      adapter !== undefined &&
      adapter.watchForSubscription !== undefined &&
      subscription.status === "active" &&
      !this.isDisposed;
    if (!wantsWatcher || adapter === undefined || adapter.watchForSubscription === undefined) {
      this.disposeWatcher(subscription.subscriptionId);
      return;
    }
    if (
      this.subscriptionWatchers.has(subscription.subscriptionId) ||
      this.watcherStarting.has(subscription.subscriptionId)
    ) {
      return;
    }
    const watchForSubscription = adapter.watchForSubscription.bind(adapter);
    const task = (async () => {
      try {
        const workspaceRootPath = await this.resolveWorkspaceRootFor(
          subscription.projectIdentifier,
        );
        const handle = await watchForSubscription({
          sourceParams: subscription.sourceParams,
          projectIdentifier: subscription.projectIdentifier,
          workspaceRootPath,
          onReading: (reading) => {
            this.enqueueWatchReading(subscription.subscriptionId, reading.value, reading.observedAtIso);
          },
        });
        if (this.isDisposed) {
          handle.dispose();
          return;
        }
        /** 启动 watcher 期间订阅可能被关闭/暂停 ⇒ 复查后再登记句柄。 */
        const stillActive = (await this.store.list()).some(
          (entry) =>
            entry.subscriptionId === subscription.subscriptionId &&
            entry.status === "active" &&
            entry.subscriberAgentInstanceId === subscription.subscriberAgentInstanceId,
        );
        if (!stillActive || this.isDisposed) {
          handle.dispose();
          return;
        }
        this.subscriptionWatchers.set(subscription.subscriptionId, handle);
      } catch (error) {
        const message = "事件监听启动失败：" + (error instanceof Error ? error.message : String(error));
        await this.store
          .mutateById(subscription.subscriptionId, (entry) => ({
            ...entry,
            lastError: message,
            updatedAtIso: this.nowIso(),
          }))
          .catch(() => undefined);
      }
    })().finally(() => {
      this.watcherStarting.delete(subscription.subscriptionId);
    });
    this.watcherStarting.set(subscription.subscriptionId, task);
    await task;
  }

  private async restoreWatchersForSource(sourceId: string): Promise<void> {
    if (this.isDisposed) return;
    let all: SenseSubscription[];
    try {
      all = await this.store.list();
    } catch {
      return;
    }
    for (const entry of all) {
      if (entry.sourceId !== sourceId || entry.status !== "active") continue;
      await this.syncSubscriptionWatcher(entry);
    }
  }

  private enqueueWatchReading(subscriptionId: string, value: string, observedAtIso?: string): void {
    const previous = this.watchTaskQueues.get(subscriptionId) ?? Promise.resolve();
    const next = previous
      .then(async () => {
        await this.applyWatchReading(subscriptionId, value, observedAtIso);
      })
      .catch(() => undefined);
    this.watchTaskQueues.set(
      subscriptionId,
      next.then(
        () => undefined,
        () => undefined,
      ),
    );
  }

  private async applyWatchReading(
    subscriptionId: string,
    rawValueInput: string,
    observedAtIsoInput?: string,
  ): Promise<void> {
    if (this.isDisposed) return;
    const nowIso = this.nowIso();
    const all = await this.store.list();
    const current = all.find((entry) => entry.subscriptionId === subscriptionId);
    if (current === undefined || current.status !== "active") return;
    const adapter = this.adapters.get(current.sourceId);
    const maximumObservationCharacters = adapter?.maximumObservationCharacters ?? SENSE_MAX_RAW_VALUE_CHARACTERS;
    const rawValue = rawValueInput.slice(0, maximumObservationCharacters);
    if (rawValue.trim() === "") return;
    const observedAtIso =
      observedAtIsoInput !== undefined && Number.isFinite(Date.parse(observedAtIsoInput))
        ? observedAtIsoInput
        : nowIso;
    const formattedText = renderSenseFormatTemplate({
      template: current.formatTemplate,
      value: rawValue,
      sourceId: current.sourceId,
      observedAtIso,
      ...(adapter?.maximumObservationCharacters === undefined
        ? {}
        : { maximumFormattedCharacters: adapter.maximumObservationCharacters + 512 }),
    });
    const updated = await this.store.mutateById(subscriptionId, (entry) => {
      if (entry.status !== "active") return entry;
      return {
        ...entry,
        observationSequence: entry.observationSequence + 1,
        latestObservation: { rawValue, formattedText, observedAtIso },
        lastError: null,
        updatedAtIso: nowIso,
      };
    });
    if (updated !== null && updated.status === "active" && updated.deliveryMode !== "turn") {
      await this.pushObservationIfEligible(updated);
    }
  }

  private shouldPushCurrentObservation(subscription: SenseSubscription): boolean {
    const observation = subscription.latestObservation;
    if (observation === null) return false;
    if (subscription.conditionMode === "always") return true;
    if (subscription.conditionMode === "on-condition") {
      if (subscription.condition === undefined) return false;
      return evaluateSenseCondition({
        condition: subscription.condition,
        rawValue: observation.rawValue,
        formattedText: observation.formattedText,
      });
    }
    return observation.rawValue !== subscription.lastPushedRawValue;
  }

  private async pushObservationIfEligible(subscription: SenseSubscription): Promise<void> {
    if (subscription.deliveryMode === "turn") return;
    if (!this.shouldPushCurrentObservation(subscription)) return;
    const rawValueToMark = subscription.latestObservation?.rawValue ?? null;
    try {
      await this.deliverPush(subscription);
      if (subscription.conditionMode === "on-change") {
        await this.store.mutateById(subscription.subscriptionId, (entry) => ({
          ...entry,
          lastPushedRawValue: rawValueToMark,
        }));
      }
    } catch (deliveryError) {
      const message =
        "推送投递失败：" +
        (deliveryError instanceof Error ? deliveryError.message : String(deliveryError));
      await this.store.mutateById(subscription.subscriptionId, (entry) => ({
        ...entry,
        lastError: message,
        updatedAtIso: this.nowIso(),
      }));
      await this.emitAlert(subscription, message).catch(() => undefined);
    }
  }

  private async requireSubscription(subscriptionId: string): Promise<SenseSubscription> {
    const all = await this.store.list();
    const found = all.find((entry) => entry.subscriptionId === subscriptionId);
    if (found === undefined) {
      throw new DomainError("sense-subscription-not-found", `订阅不存在：${subscriptionId}`);
    }
    return found;
  }

  private async requireOwned(
    subscriptionId: string,
    subscriberAgentInstanceId: string,
  ): Promise<SenseSubscription> {
    if (typeof subscriptionId !== "string" || subscriptionId.trim() === "") {
      throw new DomainError("sense-subscription-invalid", "subscriptionId 必须是非空字符串");
    }
    const all = await this.store.list();
    const found = all.find(
      (entry) =>
        entry.subscriptionId === subscriptionId &&
        entry.subscriberAgentInstanceId === subscriberAgentInstanceId,
    );
    if (found === undefined) {
      throw new DomainError(
        "sense-subscription-not-found",
        `订阅不存在或不属于当前 Agent：${subscriptionId}`,
      );
    }
    return found;
  }

  private runPoll(
    subscriptionId: string,
    options: { force: boolean; scheduledNowIso?: string },
  ): Promise<"succeeded" | "failed" | "skipped"> {
    const existing = this.inFlightReads.get(subscriptionId);
    if (existing !== undefined) {
      return existing.then(() => "skipped");
    }
    const task = this.executePoll(subscriptionId, options).finally(() => {
      this.inFlightReads.delete(subscriptionId);
    });
    this.inFlightReads.set(subscriptionId, task);
    return task;
  }

  private async executePoll(
    subscriptionId: string,
    options: { force: boolean; scheduledNowIso?: string },
  ): Promise<"succeeded" | "failed" | "skipped"> {
    const before = await this.store.list();
    const current = before.find((entry) => entry.subscriptionId === subscriptionId);
    if (current === undefined || (!options.force && current.status !== "active")) {
      return "skipped";
    }
    const nowIso = options.scheduledNowIso ?? this.nowIso();
    const nowMs = Date.parse(nowIso);
    const adapter = this.adapters.get(current.sourceId);
    if (adapter === undefined) {
      const message = `感知源适配器未在当前宿主注册：${current.sourceId}`;
      await this.store.mutateById(subscriptionId, (entry) => ({
        ...entry,
        lastError: message,
        updatedAtIso: nowIso,
        nextDueAtIso: new Date(nowMs + entry.intervalSeconds * 1000).toISOString(),
      }));
      return "failed";
    }

    try {
      const needsWorkspaceRoot = adapter.kind === "file-watch" || adapter.watchForSubscription !== undefined;
      const workspaceRootPath = needsWorkspaceRoot
        ? await this.resolveWorkspaceRootFor(current.projectIdentifier)
        : undefined;
      const reading = await adapter.read({
        projectIdentifier: current.projectIdentifier,
        sourceParams: current.sourceParams,
        ...(workspaceRootPath === undefined ? {} : { workspaceRootPath }),
      });
      if (typeof reading.value !== "string" || reading.value.trim() === "") {
        throw new DomainError("sense-source-read-failed", "适配器返回了空观测值");
      }
      const observedAtIso =
        reading.observedAtIso !== undefined && Number.isFinite(Date.parse(reading.observedAtIso))
          ? reading.observedAtIso
          : nowIso;
      const rawValue = reading.value.slice(0, adapter.maximumObservationCharacters ?? SENSE_MAX_RAW_VALUE_CHARACTERS);
      const formattedText = renderSenseFormatTemplate({
        template: current.formatTemplate,
        value: rawValue,
        sourceId: current.sourceId,
        observedAtIso,
        ...(adapter.maximumObservationCharacters === undefined
          ? {}
          : { maximumFormattedCharacters: adapter.maximumObservationCharacters + 512 }),
      });
      const updated = await this.store.mutateById(subscriptionId, (entry) => ({
        ...entry,
        observationSequence: entry.observationSequence + 1,
        latestObservation: { rawValue, formattedText, observedAtIso },
        lastError: null,
        updatedAtIso: nowIso,
        nextDueAtIso: new Date(nowMs + entry.intervalSeconds * 1000).toISOString(),
      }));
      if (updated !== null && updated.status === "active") {
        await this.pushObservationIfEligible(updated);
      }
      return "succeeded";
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.store.mutateById(subscriptionId, (entry) => ({
        ...entry,
        lastError: message,
        updatedAtIso: nowIso,
        nextDueAtIso: new Date(nowMs + entry.intervalSeconds * 1000).toISOString(),
      }));
      return "failed";
    }
  }

  private async deliverPush(subscription: SenseSubscription): Promise<void> {
    const observation = subscription.latestObservation;
    if (observation === null) return;
    const sourceLabel =
      subscription.label ?? this.adapters.get(subscription.sourceId)?.label ?? subscription.sourceId;
    if (subscription.deliveryMode === "bubble") {
      if (this.options.bubbleDelivery === undefined) {
        throw new DomainError("sense-delivery-unavailable", "监控气泡投递口未装配");
      }
      await this.options.bubbleDelivery({
        projectIdentifier: subscription.projectIdentifier,
        sourceId: subscription.sourceId,
        label: `感知：${sourceLabel}`,
        text: `${observation.formattedText}\n（观测于 ${observation.observedAtIso}）`,
        occurredAtIso: observation.observedAtIso,
        messageIdentifier: `sense-bubble:${subscription.subscriptionId}:${String(subscription.observationSequence)}`,
      });
      return;
    }
    if (subscription.deliveryMode === "agent") {
      if (this.options.agentTurnDelivery === undefined) {
        throw new DomainError("sense-delivery-unavailable", "agent 回灌桥未装配");
      }
      await this.options.agentTurnDelivery({
        projectIdentifier: subscription.projectIdentifier,
        agentInstanceId: subscription.subscriberAgentInstanceId,
        prompt:
          `【感知数据】来源：${sourceLabel}（订阅 ${subscription.subscriptionId}，` +
          `观测于 ${observation.observedAtIso}）。\n\n${observation.formattedText}\n\n` +
          "请判断是否需要处理或向用户汇报；不需要则不必回复。",
        idempotencyKey: `sense-agent:${subscription.subscriptionId}:${String(subscription.observationSequence)}`,
      });
    }
  }

  private async emitAlert(subscription: SenseSubscription, errorMessage: string): Promise<void> {
    if (this.options.alertSink === undefined) return;
    const occurredAtIso = this.nowIso();
    await this.options.alertSink({
      alertIdentifier: `sense-delivery-failure:${subscription.subscriptionId}:${String(subscription.observationSequence)}`,
      sourceId: subscription.sourceId,
      errorMessage,
      occurredAtIso,
    });
  }
}
