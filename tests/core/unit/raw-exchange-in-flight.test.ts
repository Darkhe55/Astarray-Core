/**
 * STREAM-01：in-flight 登记表（流式气泡的数据源）的行为验证。
 *
 * 断言重点：
 * - 增量追加后即对查询可见（不等请求结束）；
 * - 与落盘采集（sink）解耦——不安装 sink 也登记；
 * - recordOnce 在任何结局下都移除条目；
 * - 查询返回快照副本，改动返回值不污染登记表。
 */
import { afterEach, describe, expect, it } from "vitest";

import {
  createRawExchangeRecorder,
  listInFlightRawExchanges,
  setRawExchangeSink,
} from "../../../packages/core/src/runtime/raw-exchange-journal.js";

afterEach(() => {
  setRawExchangeSink(null);
});

function makeRecorder(overrides?: {
  requestIdentifier?: string;
  missionIdentifier?: string | null;
}) {
  return createRawExchangeRecorder({
    requestIdentifier: overrides?.requestIdentifier ?? "request-1",
    missionIdentifier:
      overrides?.missionIdentifier === undefined
        ? "mission-1"
        : overrides.missionIdentifier,
    agentInstanceIdentifier: "agent-1",
    providerIdentifier: "openai-compatible",
    modelIdentifier: "test-model",
    requestBodyJson: "{}",
  });
}

function finishRecorder(recorder: ReturnType<typeof makeRecorder>): void {
  recorder.recordOnce({
    finishReason: "stop",
    toolCalls: [],
    usage: {
      inputTokenCount: null,
      outputTokenCount: null,
      cachedInputTokenCount: null,
    },
  });
}

describe("in-flight raw exchange registry", () => {
  it("增量追加后即对查询可见（不等请求结束）", () => {
    const recorder = makeRecorder();
    recorder.appendTextDelta("你好");
    recorder.appendTextDelta("，世界");
    recorder.appendReasoningDelta("先想一下");

    const entries = listInFlightRawExchanges();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      requestIdentifier: "request-1",
      missionIdentifier: "mission-1",
      agentInstanceIdentifier: "agent-1",
      text: "你好，世界",
      reasoningText: "先想一下",
    });
    finishRecorder(recorder);
  });

  it("不安装 sink（采集关闭）也登记进行中正文", () => {
    setRawExchangeSink(null);
    const recorder = makeRecorder();
    expect(recorder.isEnabled).toBe(false);
    recorder.appendTextDelta("片段");
    expect(listInFlightRawExchanges("mission-1")[0]?.text).toBe("片段");
    finishRecorder(recorder);
    expect(listInFlightRawExchanges("mission-1")).toHaveLength(0);
  });

  it("recordOnce 后条目被移除（请求结束不再是进行中）", () => {
    const recorder = makeRecorder();
    recorder.appendTextDelta("正文");
    expect(listInFlightRawExchanges()).toHaveLength(1);
    finishRecorder(recorder);
    expect(listInFlightRawExchanges()).toHaveLength(0);
  });

  it("按 mission 过滤，其他 mission 的进行中请求不可见", () => {
    const first = makeRecorder({ requestIdentifier: "request-a", missionIdentifier: "mission-a" });
    const second = makeRecorder({ requestIdentifier: "request-b", missionIdentifier: "mission-b" });
    first.appendTextDelta("A");
    second.appendTextDelta("B");

    const missionA = listInFlightRawExchanges("mission-a");
    expect(missionA).toHaveLength(1);
    expect(missionA[0]?.text).toBe("A");
    expect(listInFlightRawExchanges("mission-c")).toHaveLength(0);

    finishRecorder(first);
    finishRecorder(second);
  });

  it("missionIdentifier 为 null 的请求只能由无过滤查询看到", () => {
    const recorder = makeRecorder({ missionIdentifier: null });
    recorder.appendTextDelta("游离");
    expect(listInFlightRawExchanges("mission-1")).toHaveLength(0);
    expect(listInFlightRawExchanges()[0]?.text).toBe("游离");
    finishRecorder(recorder);
  });

  it("查询返回快照副本：改动返回值不污染登记表", () => {
    const recorder = makeRecorder();
    recorder.appendTextDelta("原文");
    const snapshot = listInFlightRawExchanges()[0]!;
    snapshot.text = "被调用方篡改";
    expect(listInFlightRawExchanges()[0]?.text).toBe("原文");
    finishRecorder(recorder);
  });
});
