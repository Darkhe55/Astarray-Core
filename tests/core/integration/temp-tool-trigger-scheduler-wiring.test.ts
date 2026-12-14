/**
 * META-TOOL-01 §5（2026-12-14）：时序触发器调度器的**装配层**接线回归。
 *
 * 单元层已锁定调度器语义（假时钟/假事件源）；本测试锁定生产装配路径：
 *
 * ① 定义含 on-event 触发器但未装配事件源端口 ⇒ createApplicationRuntime
 *    拒绝（fail-closed，不静默丢弃事件订阅）；
 * ② on-schedule immediate 触发器在启动后真实派发（回走 PolicyWrapper.execute，
 *    目标 searchTools 成功执行 —— 诊断观测口无任何失败记录佐证）；
 * ③ on-event 触发器经宿主注入的事件源端口联动：载荷渲染失败（缺字段）与
 *    目标不存在（权限面拒绝）的失败都如实落诊断事件，成功载荷不落失败。
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000 });

import { createApplicationRuntime } from "../../../packages/core/src/application/application-runtime.js";
import { DiagnosticEventStore } from "../../../packages/core/src/orchestration/diagnostic-event-store.js";
import {
  MonitoringAlertStore,
  MonitoringMessageStore,
} from "../../../packages/core/src/tools/monitoring-delivery-store.js";
import type { TemporaryToolEventSourcePort } from "../../../packages/core/src/tools/temporary-tools.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    }
  }
});

/** 往 <state>/temporary-tools/ 写一份程序化登记定义（装配层启动时读取）。 */
async function registerTemporaryTool(
  stateDirectory: string,
  definition: Record<string, unknown>,
): Promise<void> {
  const directory = path.join(stateDirectory, "temporary-tools");
  await mkdir(directory, { recursive: true });
  await writeFile(
    path.join(directory, `${String(definition.identifier)}.json`),
    JSON.stringify(definition),
    "utf8",
  );
}

const baseDefinition = {
  schemaVersion: 1,
  displayName: "调度接线回归",
  summary: "调度接线回归",
  sourceSkillIdentifier: null,
  kind: "derived",
  baseToolName: "readFile",
  fixedArguments: {},
  argumentRules: [],
};

/** 假事件源：记录订阅，测试手动投递载荷。 */
function makeFakeEventSource(): {
  port: TemporaryToolEventSourcePort;
  publish: (sourceIdentifier: string, payload: unknown) => void;
  subscriptions: () => readonly string[];
} {
  const listeners = new Map<string, Array<(payload: unknown) => void>>();
  return {
    port: {
      subscribe(sourceIdentifier, listener) {
        const existing = listeners.get(sourceIdentifier) ?? [];
        existing.push(listener);
        listeners.set(sourceIdentifier, existing);
        return () => {
          listeners.set(
            sourceIdentifier,
            (listeners.get(sourceIdentifier) ?? []).filter((entry) => entry !== listener),
          );
        };
      },
    },
    publish(sourceIdentifier, payload) {
      for (const listener of listeners.get(sourceIdentifier) ?? []) listener(payload);
    },
    subscriptions: () => [...listeners.keys()],
  };
}

async function waitForDiagnosticCount(
  stateDirectory: string,
  predicate: (events: Array<{ errorCode: string; messageText: string }>) => boolean,
): Promise<Array<{ errorCode: string; messageText: string }>> {
  const deadline = Date.now() + 20_000;
  const store = new DiagnosticEventStore({ baseDirectory: stateDirectory });
  let events = (await store.readAll()).map((event) => ({
    errorCode: event.errorCode,
    messageText: event.messageText,
  }));
  while (Date.now() < deadline && !predicate(events)) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    events = (await store.readAll()).map((event) => ({
      errorCode: event.errorCode,
      messageText: event.messageText,
    }));
  }
  return events;
}

describe("META-TOOL-01 §5：时序触发器调度器装配接线", () => {
  it("on-event 触发器未装配事件源端口 ⇒ 启动 fail-closed 拒绝", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-sched-novoid-"));
    directories.push(stateDirectory);
    await registerTemporaryTool(stateDirectory, {
      ...baseDefinition,
      identifier: "sched_event_no_port",
      triggers: [
        {
          event: "on-event",
          toolName: "searchTools",
          argumentsTemplate: { query: "${event.query}" },
          onError: "ignore",
          eventSource: "test-events",
        },
      ],
    });
    await expect(
      createApplicationRuntime({
        mode: "assist",
        stateDirectory,
        concurrency: 1,
        failureThreshold: 1,
        maxLoopIterations: 6,
        runtimeKind: "mock",
        useFeedbackProcess: false,
        authenticatedUserId: "user-1",
        streamOutput: () => {},
      }),
    ).rejects.toThrow(/未装配事件源端口/);
  });

  it("on-schedule immediate 真实派发成功；on-event 渲染失败/目标不存在如实落诊断", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-sched-wired-"));
    directories.push(stateDirectory);
    /** 成功路径：immediate 触发 searchTools（常驻只读，任何失败都会落诊断）。 */
    await registerTemporaryTool(stateDirectory, {
      ...baseDefinition,
      identifier: "sched_immediate_ok",
      triggers: [
        {
          event: "on-schedule",
          toolName: "searchTools",
          argumentsTemplate: { query: "readFile" },
          onError: "fail",
          intervalMilliseconds: 3_600_000,
          immediate: true,
        },
      ],
    });
    /** 失败路径①：immediate 派发不存在的目标 ⇒ 权限面/注册面拒绝，落诊断。 */
    await registerTemporaryTool(stateDirectory, {
      ...baseDefinition,
      identifier: "sched_immediate_ghost",
      triggers: [
        {
          event: "on-schedule",
          toolName: "ghostToolNeverRegistered",
          argumentsTemplate: {},
          onError: "ignore",
          intervalMilliseconds: 3_600_000,
          immediate: true,
        },
      ],
    });
    /** 事件路径：载荷渲染（${event.query}）+ 成功/失败两方向。 */
    await registerTemporaryTool(stateDirectory, {
      ...baseDefinition,
      identifier: "sched_event_render",
      triggers: [
        {
          event: "on-event",
          toolName: "searchTools",
          argumentsTemplate: { query: "${event.query}" },
          onError: "ignore",
          eventSource: "test-events",
        },
      ],
    });
    const fakeSource = makeFakeEventSource();
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      concurrency: 1,
      failureThreshold: 1,
      maxLoopIterations: 6,
      runtimeKind: "mock",
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      streamOutput: () => {},
      isDiagnosticCollectionEnabled: true,
      temporaryToolEventSourcePort: fakeSource.port,
    });
    try {
      /** 事件订阅已建立（调度器 start 真实接线）。 */
      expect(fakeSource.subscriptions()).toEqual(["test-events"]);

      /** 失败路径①先落定：ghost 目标派发失败落诊断。 */
      const ghostEvents = await waitForDiagnosticCount(stateDirectory, (events) =>
        events.some(
          (event) =>
            event.errorCode === "temp-tool-trigger-failure" &&
            event.messageText.includes("sched_immediate_ghost"),
        ),
      );
      expect(
        ghostEvents.some(
          (event) =>
            event.errorCode === "temp-tool-trigger-failure" &&
            event.messageText.includes("sched_immediate_ghost") &&
            event.messageText.includes("ghostToolNeverRegistered"),
        ),
      ).toBe(true);

      /** 事件路径：畸形载荷 ⇒ 渲染失败落诊断（证明订阅→派发链真实在跑）。 */
      fakeSource.publish("test-events", { wrong: 1 });
      const renderEvents = await waitForDiagnosticCount(
        stateDirectory,
        (events) =>
          events.filter((event) => event.errorCode === "temp-tool-trigger-failure")
            .length >= 2,
      );
      expect(
        renderEvents.some(
          (event) =>
            event.messageText.includes("sched_event_render") &&
            event.messageText.includes("事件载荷缺少字段"),
        ),
      ).toBe(true);

      /**
       * 成功路径佐证：良性载荷再投一次并等待一拍，失败计数不得增加；
       * sched_immediate_ok 自始至终无失败记录（onError=fail 失败必落诊断，
       * 无记录 ⇒ immediate 派发 searchTools 成功穿过 PolicyWrapper）。
       */
      const failureCountBefore = renderEvents.filter(
        (event) => event.errorCode === "temp-tool-trigger-failure",
      ).length;
      fakeSource.publish("test-events", { query: "readFile" });
      await new Promise((resolve) => setTimeout(resolve, 500));
      const finalEvents = await waitForDiagnosticCount(stateDirectory, () => true);
      const finalFailures = finalEvents.filter(
        (event) => event.errorCode === "temp-tool-trigger-failure",
      );
      expect(finalFailures.length).toBe(failureCountBefore);
      expect(
        finalFailures.some((event) => event.messageText.includes("sched_immediate_ok")),
      ).toBe(false);
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });

  it("P2 分类出口：user 成功结果落监控消息存储；失败/agent 桥未装配落软件告警（不依赖诊断开关）", async () => {
    const stateDirectory = await mkdtemp(path.join(tmpdir(), "astarray-sched-delivery-"));
    directories.push(stateDirectory);
    /** user 直投：声明 label 的成功结果应成监控消息。 */
    await registerTemporaryTool(stateDirectory, {
      ...baseDefinition,
      identifier: "sched_deliver_user",
      triggers: [
        {
          event: "on-schedule",
          toolName: "searchTools",
          argumentsTemplate: { query: "readFile" },
          onError: "fail",
          intervalMilliseconds: 3_600_000,
          immediate: true,
          delivery: { mode: "user", projectIdentifier: "p-weather", label: "每日天气" },
        },
      ],
    });
    /** agent 回灌：未装配桥 ⇒ 软件端告警（fail-closed，结果不静默丢弃）。 */
    await registerTemporaryTool(stateDirectory, {
      ...baseDefinition,
      identifier: "sched_deliver_agent_no_bridge",
      triggers: [
        {
          event: "on-schedule",
          toolName: "searchTools",
          argumentsTemplate: { query: "readFile" },
          onError: "ignore",
          intervalMilliseconds: 3_600_000,
          immediate: true,
          delivery: { mode: "agent", projectIdentifier: "p-weather" },
        },
      ],
    });
    /** 失败告警：不开诊断采集也必须落告警存储（此前只挂诊断开关 ⇒ 用户完全看不见）。 */
    await registerTemporaryTool(stateDirectory, {
      ...baseDefinition,
      identifier: "sched_alert_without_diag",
      triggers: [
        {
          event: "on-schedule",
          toolName: "ghostToolNeverRegistered",
          argumentsTemplate: {},
          onError: "ignore",
          intervalMilliseconds: 3_600_000,
          immediate: true,
        },
      ],
    });
    /** 注意：不开 isDiagnosticCollectionEnabled —— 告警不得依赖诊断开关。 */
    const runtime = await createApplicationRuntime({
      mode: "assist",
      stateDirectory,
      concurrency: 1,
      failureThreshold: 1,
      maxLoopIterations: 6,
      runtimeKind: "mock",
      useFeedbackProcess: false,
      authenticatedUserId: "user-1",
      streamOutput: () => {},
    });
    try {
      const messageStore = new MonitoringMessageStore({ stateDirectory });
      const alertStore = new MonitoringAlertStore({ stateDirectory });
      const deadline = Date.now() + 20_000;
      let messages = await messageStore.listForProject("p-weather");
      let alerts = await alertStore.listPending();
      while (Date.now() < deadline && (messages.length === 0 || alerts.length < 2)) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        messages = await messageStore.listForProject("p-weather");
        alerts = await alertStore.listPending();
      }
      /** user 直投：原文 + 来源标注 + 项目绑定都如实落库。 */
      expect(messages).toHaveLength(1);
      expect(messages[0]?.label).toBe("每日天气");
      expect(messages[0]?.sourceToolIdentifier).toBe("sched_deliver_user");
      expect(messages[0]?.text).not.toBe("");
      /** 软件端告警两条：agent 桥未装配 + ghost 目标失败（诊断采集未开也在）。 */
      expect(
        alerts.some(
          (alert) =>
            alert.sourceToolIdentifier === "sched_deliver_agent_no_bridge" &&
            alert.errorMessage.includes("未装配 agent 回灌桥"),
        ),
      ).toBe(true);
      expect(
        alerts.some((alert) => alert.sourceToolIdentifier === "sched_alert_without_diag"),
      ).toBe(true);
    } finally {
      await runtime.shutdown().catch(() => undefined);
    }
  });
});
