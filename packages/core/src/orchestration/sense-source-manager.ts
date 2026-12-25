/**
 * 感知订阅管理器（Sense Source 一期，2026-12-25）。
 *
 * 职责：
 * - 宿主侧注册适配器（一期内置 command 适配器，接口预留 `kind` 与 `watch`）；
 * - Agent 订阅的增/调/关/查（`subscribe` / `adjust` / `close` / `listForAgent`），
 *   状态全部落 `SenseSubscriptionStore`（stateDirectory 原子写，重建 facade 后恢复）；
 * - 按 `intervalSeconds` 轮询源并把最新观测写回订阅；轮询在途按 subscriptionId 去重；
 * - 三种投递并存：
 *   - `turn`（拉）：只缓存最新值，回合组装时经 `planSenseTurnInjection` 在预算内注入；
 *   - `bubble`（推）：每次新观测经 `bubbleDelivery`（生产注入 MonitoringMessageStore）写监控气泡；
 *   - `agent`（推）：每次新观测经 `agentTurnDelivery`（生产注入 monitoringAgentDeliveryBridge →
 *     `deliverMonitoringAgentTurn`）回灌订阅者 Agent 回合。
 *
 * 失败语义：读失败或推送失败写入 `lastError` 并按周期继续（推送失败另发软件端告警 `alertSink`），
 * 绝不伪造新读数、绝不把旧读数伪装成刚更新的数据（时间戳保留真实观测时刻）。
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
} from "./sense-source-adapter.js";
import type { SenseTurnInjectionCandidate } from "./sense-source-injection.js";
import {
  SENSE_DELIVERY_MODES,
  SenseSubscriptionStore,
  type SenseDeliveryMode,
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
  /** 一期预留字段：只允许 undefined/null，非空值 fail-closed 拒绝。 */
  readonly condition?: unknown;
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
}

export interface SenseCloseResult {
  readonly subscriptionId: string;
  readonly closed: true;
}

export class SenseSourceManager {
  private readonly store: SenseSubscriptionStore;
  private readonly adapters = new Map<string, SenseSourceAdapter>();
  private readonly options: SenseSourceManagerOptions;
  private readonly nowIso: () => string;
  private readonly inFlightReads = new Map<string, Promise<unknown>>();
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

  async subscribe(request: SenseSubscribeRequest): Promise<SenseSubscription> {
    if (request.condition !== undefined && request.condition !== null) {
      throw new DomainError(
        "sense-condition-unsupported",
        "一期不支持异常条件注入：condition 字段须留空（undefined）",
      );
    }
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
        `未注册的感知源：${sourceId}（Agent 只能订阅宿主已声明注册的源，不能自行创建命令源）`,
      );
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

    const nowIso = this.nowIso();
    const nowMs = Date.parse(nowIso);
    const subscription: SenseSubscription = {
      subscriptionId: "sense-" + randomUUID(),
      sourceId,
      subscriberAgentInstanceId: request.subscriberAgentInstanceId,
      projectIdentifier: request.projectIdentifier,
      formatTemplate,
      intervalSeconds,
      ...(staleAfterSeconds === undefined ? {} : { staleAfterSeconds }),
      deliveryMode,
      priority,
      status: "active",
      createdAtIso: nowIso,
      updatedAtIso: nowIso,
      nextDueAtIso: new Date(nowMs + intervalSeconds * 1000).toISOString(),
      observationSequence: 0,
      latestObservation: null,
      lastError: null,
      ...(label === undefined ? {} : { label }),
    };
    await this.store.insert(subscription);
    /** 订阅即做一次初读填充缓存（失败记 lastError，不让订阅凭空丢失）；后续按 intervalSeconds 周期刷新。 */
    await this.runPoll(subscription.subscriptionId, { force: true });
    return await this.requireSubscription(subscription.subscriptionId);
  }

  async adjust(request: SenseAdjustRequest): Promise<SenseSubscription> {
    await this.requireOwned(request.subscriptionId, request.subscriberAgentInstanceId);
    const hasAnyField =
      request.intervalSeconds !== undefined ||
      request.formatTemplate !== undefined ||
      request.deliveryMode !== undefined ||
      request.priority !== undefined ||
      request.staleAfterSeconds !== undefined ||
      request.label !== undefined ||
      request.action !== undefined;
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

    const nowIso = this.nowIso();
    const nowMs = Date.parse(nowIso);
    const updated = await this.store.mutateById(request.subscriptionId, (current) => {
      const nextInterval = intervalSeconds ?? current.intervalSeconds;
      const nextStatus =
        request.action === "pause"
          ? "paused"
          : request.action === "resume"
            ? "active"
            : current.status;
      const shouldResetDue =
        intervalSeconds !== undefined || request.action === "resume";
      return {
        ...current,
        ...(intervalSeconds === undefined ? {} : { intervalSeconds }),
        ...(formatTemplate === undefined ? {} : { formatTemplate }),
        ...(deliveryMode === undefined ? {} : { deliveryMode }),
        ...(priority === undefined ? {} : { priority }),
        ...(staleAfterSeconds === undefined ? {} : { staleAfterSeconds }),
        ...(label === undefined ? {} : { label }),
        status: nextStatus,
        updatedAtIso: nowIso,
        nextDueAtIso: shouldResetDue
          ? new Date(nowMs + nextInterval * 1000).toISOString()
          : current.nextDueAtIso,
      };
    });
    if (updated === null) {
      throw new DomainError("sense-subscription-not-found", "订阅不存在（可能刚被关闭）");
    }
    return updated;
  }

  async close(input: {
    readonly subscriptionId: string;
    readonly subscriberAgentInstanceId: string;
  }): Promise<SenseCloseResult> {
    await this.requireOwned(input.subscriptionId, input.subscriberAgentInstanceId);
    await this.store.mutateById(input.subscriptionId, () => null);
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

  /** 主动立即刷新一条订阅（宿主诊断/测试用；权限与沙箱门禁照常生效）。 */
  async refreshSubscription(subscriptionId: string): Promise<SenseSubscription> {
    await this.requireSubscription(subscriptionId);
    await this.runPoll(subscriptionId, { force: true });
    return await this.requireSubscription(subscriptionId);
  }

  /** 扫描到期 active 订阅并逐个轮询（顺序执行避免一次拉起过多进程；单源失败不影响其它源）。 */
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

  /** 构造某 Agent 当前回合可注入的候选（active + deliveryMode="turn" + 属于本 Agent + 已有观测）。 */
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
      candidates.push({
        subscriptionId: entry.subscriptionId,
        sourceId: entry.sourceId,
        formattedText: entry.latestObservation.formattedText,
        observedAtIso: entry.latestObservation.observedAtIso,
        priority: entry.priority,
        createdAtIso: entry.createdAtIso,
        staleAfterSeconds:
          entry.staleAfterSeconds ?? Math.max(entry.intervalSeconds * 2, 60),
        ...(entry.label === undefined ? {} : { label: entry.label }),
      });
    }
    return candidates;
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
    await Promise.allSettled([...this.inFlightReads.values()]);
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
      const reading = await adapter.read({
        projectIdentifier: current.projectIdentifier,
      });
      if (typeof reading.value !== "string" || reading.value.trim() === "") {
        throw new DomainError("sense-source-read-failed", "适配器返回了空观测值");
      }
      const observedAtIso =
        reading.observedAtIso !== undefined && Number.isFinite(Date.parse(reading.observedAtIso))
          ? reading.observedAtIso
          : nowIso;
      const rawValue = reading.value.slice(0, SENSE_MAX_RAW_VALUE_CHARACTERS);
      const formattedText = renderSenseFormatTemplate({
        template: current.formatTemplate,
        value: rawValue,
        sourceId: current.sourceId,
        observedAtIso,
      });
      const updated = await this.store.mutateById(subscriptionId, (entry) => ({
        ...entry,
        observationSequence: entry.observationSequence + 1,
        latestObservation: { rawValue, formattedText, observedAtIso },
        lastError: null,
        updatedAtIso: nowIso,
        nextDueAtIso: new Date(nowMs + entry.intervalSeconds * 1000).toISOString(),
      }));
      if (updated !== null && updated.deliveryMode !== "turn") {
        try {
          await this.deliverPush(updated);
        } catch (deliveryError) {
          const message =
            "推送投递失败：" +
            (deliveryError instanceof Error ? deliveryError.message : String(deliveryError));
          await this.store.mutateById(subscriptionId, (entry) => ({
            ...entry,
            lastError: message,
            updatedAtIso: this.nowIso(),
          }));
          await this.emitAlert(updated, message).catch(() => undefined);
        }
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
