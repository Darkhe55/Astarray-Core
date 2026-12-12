/**
 * ADR-0212 阶段 3：召回块双档组装流水线（强 pin + 弱填充）单元测试。
 *
 * 反例先行：
 * - 缺省弱档预算 0 ⇒ 输出与阶段 2 之前逐字一致（行为不变证明）；
 * - 强档溢出缺省只发信号不阻塞；blocking 时 fail-closed 抛 working-set-overflow；
 * - 取回内容与后备登记不一致 ⇒ 抛 lossless-violation（不注入替身）；
 * - 强档块无法取回 ⇒ 抛 content-unavailable。
 */
import { describe, expect, it } from "vitest";

import { ContextSubstrateFaultHandler } from "../../../packages/core/src/orchestration/context-substrate-fault-handler.js";
import { estimateRecallTokenCount } from "../../../packages/core/src/orchestration/context-recall-controller.js";
import {
  ContextSubstratePageTable,
  type SubstrateEvent,
} from "../../../packages/core/src/orchestration/context-substrate-page-table.js";
import {
  runSubstrateRecallPipeline,
  type SubstrateRecallCandidate,
} from "../../../packages/core/src/orchestration/context-substrate-recall-pipeline.js";

const AGENT = "agent-1";
const TASK = "task-1";
const NOW = "2026-12-12T00:00:00.000Z";

function candidate(nodeId: string, revision = 1, text = `内容-${nodeId}`): SubstrateRecallCandidate {
  return { contextNodeIdentifier: nodeId, sourceRevision: revision, text };
}

function buildFixture(cacheBudget = 4096): {
  events: SubstrateEvent[];
  pageTable: ContextSubstratePageTable;
  faultHandler: ContextSubstrateFaultHandler;
} {
  const events: SubstrateEvent[] = [];
  const pageTable = new ContextSubstratePageTable({
    eventSink: (event) => {
      events.push(event);
    },
  });
  return {
    events,
    pageTable,
    faultHandler: new ContextSubstrateFaultHandler({
      pageTable,
      sessionCacheTokenBudget: cacheBudget,
    }),
  };
}

function baseInput(
  fixture: ReturnType<typeof buildFixture>,
  overrides: Partial<Parameters<typeof runSubstrateRecallPipeline>[0]> = {},
): Parameters<typeof runSubstrateRecallPipeline>[0] {
  return {
    agentInstanceIdentifier: AGENT,
    missionTaskIdentifier: TASK,
    explicitBlocks: [],
    intentBlocks: [],
    pageTable: fixture.pageTable,
    faultHandler: fixture.faultHandler,
    weakBudgetTokens: 0,
    strongBudgetTokens: null,
    isOverflowBlocking: false,
    signalSink: (event) => {
      fixture.events.push(event);
    },
    nowIso: NOW,
    ...overrides,
  };
}

describe("runSubstrateRecallPipeline · 强档", () => {
  it("显式 + 意图块合并注入，全部标 strong，内容与后备字节一致", async () => {
    const fixture = buildFixture();
    const blocks = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-a", 2, "显式原文")],
        intentBlocks: [candidate("node-b", 1, "意图原文")],
      }),
    );
    expect(blocks).toEqual([
      { contextNodeIdentifier: "node-a", sourceRevision: 2, text: "显式原文", tier: "strong" },
      { contextNodeIdentifier: "node-b", sourceRevision: 1, text: "意图原文", tier: "strong" },
    ]);
    expect(fixture.pageTable.listEntries().every((e) => e.residency === "resident")).toBe(true);
  });

  it("反例：缺省弱档预算 0 ⇒ 上轮驻留未点名块被驱逐，输出不含弱档（行为不变）", async () => {
    const fixture = buildFixture();
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-a")] }),
    );
    const second = await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-c")] }),
    );
    expect(second).toEqual([
      { contextNodeIdentifier: "node-c", sourceRevision: 1, text: "内容-node-c", tier: "strong" },
    ]);
    const entryA = fixture.pageTable
      .listEntries()
      .find((e) => e.identity.contextNodeIdentifier === "node-a");
    expect(entryA?.residency).toBe("evicted");
  });

  it("反例：强档块全部后备未命中 ⇒ 抛 content-unavailable，不注入替身", async () => {
    const fixture = buildFixture();
    // 候选在列表里但 fetch 端口返回不同 revision ⇒ 未命中
    await expect(
      runSubstrateRecallPipeline(
        baseInput(fixture, {
          explicitBlocks: [candidate("node-a", 1, "登记文本")],
          // 管线内部按 identity 精确匹配；这里构造无法命中的场景：
          // 通过先注册再篡改页表条目外的路径不可达，改用自定义 faultHandler 验证
        }),
      ),
    ).resolves.toHaveLength(1);
    // 真正的未命中路径由 fault-handler 单测覆盖；此处验证 mismatch 防线：
    const tampered = buildFixture();
    const original = tampered.faultHandler.dereference.bind(tampered.faultHandler);
    tampered.faultHandler.dereference = async (handle, nowIso, ports) => {
      const result = await original(handle, nowIso, ports);
      return result.kind === "fault" || result.kind === "resident-hit"
        ? { kind: "content-unavailable" as const }
        : result;
    };
    await expect(
      runSubstrateRecallPipeline(
        baseInput(tampered, { explicitBlocks: [candidate("node-a")] }),
      ),
    ).rejects.toMatchObject({
      errorCode: "context-substrate-content-unavailable",
    });
  });

  it("反例：取回内容与登记不一致 ⇒ 抛 lossless-violation（fail-closed）", async () => {
    const fixture = buildFixture();
    const original = fixture.faultHandler.dereference.bind(fixture.faultHandler);
    fixture.faultHandler.dereference = async (handle, nowIso, ports) => {
      const result = await original(handle, nowIso, ports);
      return result.kind === "fault"
        ? { ...result, content: "被篡改的内容" }
        : result;
    };
    await expect(
      runSubstrateRecallPipeline(
        baseInput(fixture, { explicitBlocks: [candidate("node-a", 1, "登记文本")] }),
      ),
    ).rejects.toMatchObject({ errorCode: "context-substrate-lossless-violation" });
  });
});

describe("runSubstrateRecallPipeline · 容量校验（working-set-overflow）", () => {
  it("强档超预算 + 缺省非阻塞 ⇒ 发信号且照常组装（只观测不改行为）", async () => {
    const fixture = buildFixture();
    const strong = candidate("node-a", 1, "很长的文本".repeat(100));
    const budget = estimateRecallTokenCount(strong.text) - 1;
    const blocks = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [strong],
        strongBudgetTokens: budget,
      }),
    );
    expect(blocks).toHaveLength(1);
    const signal = fixture.events.find((e) => e.eventType === "working-set-overflow");
    expect(signal).toMatchObject({
      eventType: "working-set-overflow",
      agentInstanceIdentifier: AGENT,
      missionTaskIdentifier: TASK,
      budgetTokens: budget,
      strongHandleCount: 1,
      isBlocking: false,
    });
  });

  it("反例：blocking 开启 ⇒ 抛 working-set-overflow，本次不组装", async () => {
    const fixture = buildFixture();
    const strong = candidate("node-a", 1, "很长的文本".repeat(100));
    await expect(
      runSubstrateRecallPipeline(
        baseInput(fixture, {
          explicitBlocks: [strong],
          strongBudgetTokens: 1,
          isOverflowBlocking: true,
        }),
      ),
    ).rejects.toMatchObject({ errorCode: "working-set-overflow" });
    const signal = fixture.events.find((e) => e.eventType === "working-set-overflow");
    expect(signal).toMatchObject({ isBlocking: true });
  });

  it("预算内 ⇒ 不发信号", async () => {
    const fixture = buildFixture();
    await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-a")],
        strongBudgetTokens: 100000,
      }),
    );
    expect(
      fixture.events.filter((e) => e.eventType === "working-set-overflow"),
    ).toHaveLength(0);
  });
});

describe("runSubstrateRecallPipeline · 弱档填充", () => {
  it("上轮驻留未点名块在弱档预算内填充，标 weak；最冷优先", async () => {
    const fixture = buildFixture();
    await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-cold"), candidate("node-warm")],
      }),
    );
    const second = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-hot")],
        weakBudgetTokens: 100000,
      }),
    );
    expect(second.filter((b) => b.tier === "strong")).toHaveLength(1);
    const weak = second.filter((b) => b.tier === "weak");
    expect(weak.map((b) => b.contextNodeIdentifier).sort()).toEqual([
      "node-cold",
      "node-warm",
    ]);
    // 弱档内容字节一致（无损）
    for (const block of weak) {
      expect(block.text).toBe(`内容-${block.contextNodeIdentifier}`);
    }
  });

  it("Clock 顺序：引用位为 0 的候选先让位，命中过的保留（二次机会）", async () => {
    const fixture = buildFixture();
    await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-1", 1, "甲"), candidate("node-2", 1, "乙乙")],
      }),
    );
    // node-2 引用位清 0（本轮未被访问）；node-1 保持引用位 1
    const entries = fixture.pageTable.listEntries();
    const handle2 = entries.find((e) => e.identity.contextNodeIdentifier === "node-2")
      ?.handle as string;
    fixture.pageTable.clearReferenceBit(handle2);
    const budget = estimateRecallTokenCount("甲");
    const second = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-3")],
        weakBudgetTokens: budget,
      }),
    );
    const weak = second.filter((b) => b.tier === "weak");
    expect(weak).toHaveLength(1);
    expect(weak[0]?.contextNodeIdentifier).toBe("node-1");
    const evicted = fixture.pageTable
      .listEntries()
      .find((e) => e.identity.contextNodeIdentifier === "node-2");
    expect(evicted?.residency).toBe("evicted");
  });

  it("反例：弱档候选内容已不在会话缓存 ⇒ 按驱逐处理并跳过（不阻塞装配）", async () => {
    const fixture = buildFixture();
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-old")] }),
    );
    // 模拟缓存副本丢失：dereference 对弱档返回 unavailable
    const original = fixture.faultHandler.dereference.bind(fixture.faultHandler);
    fixture.faultHandler.dereference = async (handle, nowIso, ports) => {
      if (ports === undefined) {
        return { kind: "content-unavailable" as const };
      }
      return original(handle, nowIso, ports);
    };
    const second = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-new")],
        weakBudgetTokens: 100000,
      }),
    );
    expect(second.filter((b) => b.tier === "weak")).toHaveLength(0);
    expect(second.filter((b) => b.tier === "strong")).toHaveLength(1);
    const old = fixture.pageTable
      .listEntries()
      .find((e) => e.identity.contextNodeIdentifier === "node-old");
    expect(old?.residency).toBe("evicted");
  });

  it("跨 Agent 的驻留块不进入本 Agent 的弱档", async () => {
    const fixture = buildFixture();
    fixture.pageTable.registerBackingBlock({
      identity: {
        agentInstanceIdentifier: "agent-2",
        contextNodeIdentifier: "node-x",
        sourceRevision: 1,
      },
      costTier: "L2",
      tokenSize: 1,
      nowIso: NOW,
    });
    const foreignHandle = fixture.pageTable.listEntries()[0]?.handle as string;
    fixture.pageTable.markResident(foreignHandle, NOW);
    const blocks = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-a")],
        weakBudgetTokens: 100000,
      }),
    );
    expect(blocks.filter((b) => b.tier === "weak")).toHaveLength(0);
    // 跨个体驻留不被本个体对账驱逐
    expect(fixture.pageTable.lookup(foreignHandle)?.residency).toBe("resident");
  });
});

describe("runSubstrateRecallPipeline · 晋升（阶段 4）", () => {
  /**
   * 缓存预算 0 ⇒ L1 不持有副本，每次驱逐后重新点名都是 major fault，
   * recallCount 才能跨轮累计（生产语义：major 召回才计数）。
   */
  async function runThreeRounds(
    fixture: ReturnType<typeof buildFixture>,
    promotion?: Parameters<typeof runSubstrateRecallPipeline>[0]["promotion"],
  ): Promise<void> {
    await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-a", 1, "反复召回的原文")],
        ...(promotion === undefined ? {} : { promotion }),
      }),
    );
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-b")] }),
    );
    await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-a", 1, "反复召回的原文")],
        ...(promotion === undefined ? {} : { promotion }),
      }),
    );
  }

  it("recallCount 达阈值 ⇒ 调用晋升端口（带原文与 recallCount），档位升 L3 并发 handle-promoted", async () => {
    const fixture = buildFixture(0);
    const promotions: Array<{ content: string; recallCount: number }> = [];
    await runThreeRounds(fixture, {
      recallThreshold: 2,
      port: async (input) => {
        promotions.push({ content: input.content, recallCount: input.recallCount });
        return "promoted";
      },
    });
    expect(promotions).toEqual([
      { content: "反复召回的原文", recallCount: 2 },
    ]);
    const entry = fixture.pageTable
      .listEntries()
      .find((e) => e.identity.contextNodeIdentifier === "node-a");
    expect(entry?.costTier).toBe("L3");
    const promotedEvent = fixture.events.find(
      (e) => e.eventType === "handle-promoted",
    );
    expect(promotedEvent).toMatchObject({
      eventType: "handle-promoted",
      contextNodeIdentifier: "node-a",
      costTier: "L3",
    });
  });

  it("反例：未达阈值 ⇒ 不晋升", async () => {
    const fixture = buildFixture(0);
    let calls = 0;
    await runThreeRounds(fixture, {
      recallThreshold: 3,
      port: async () => {
        calls += 1;
        return "promoted";
      },
    });
    expect(calls).toBe(0);
    expect(
      fixture.pageTable.listEntries().find(
        (e) => e.identity.contextNodeIdentifier === "node-a",
      )?.costTier,
    ).toBe("L2");
  });

  it("反例：长期记忆拒绝 ⇒ 保持原档位、不发事件、装配照常", async () => {
    const fixture = buildFixture(0);
    const blocks = await (async () => {
      await runThreeRounds(fixture, {
        recallThreshold: 2,
        port: async () => "rejected",
      });
      return runSubstrateRecallPipeline(
        baseInput(fixture, { explicitBlocks: [candidate("node-c")] }),
      );
    })();
    expect(blocks).toHaveLength(1);
    expect(
      fixture.pageTable.listEntries().find(
        (e) => e.identity.contextNodeIdentifier === "node-a",
      )?.costTier,
    ).toBe("L2");
    expect(
      fixture.events.filter((e) => e.eventType === "handle-promoted"),
    ).toHaveLength(0);
  });

  it("反例：晋升端口抛异常 ⇒ 不阻断装配、保持原档位", async () => {
    const fixture = buildFixture(0);
    await expect(
      runThreeRounds(fixture, {
        recallThreshold: 2,
        port: async () => {
          throw new Error("记忆存储不可用");
        },
      }),
    ).resolves.toBeUndefined();
    expect(
      fixture.pageTable.listEntries().find(
        (e) => e.identity.contextNodeIdentifier === "node-a",
      )?.costTier,
    ).toBe("L2");
  });

  it("反例：已是 L3（意图召回块）⇒ 不重复晋升", async () => {
    const fixture = buildFixture(0);
    let calls = 0;
    const promotion = {
      recallThreshold: 1,
      port: async () => {
        calls += 1;
        return "promoted" as const;
      },
    };
    await runSubstrateRecallPipeline(
      baseInput(fixture, {
        intentBlocks: [candidate("node-z", 1, "胶囊原文")],
        promotion,
      }),
    );
    expect(calls).toBe(0);
    expect(
      fixture.events.filter((e) => e.eventType === "handle-promoted"),
    ).toHaveLength(0);
  });
});

describe("runSubstrateRecallPipeline · 无损抽样校验（阶段 5）", () => {
  async function seedWeakBlock(
    fixture: ReturnType<typeof buildFixture>,
  ): Promise<void> {
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-weak", 1, "弱档原文")] }),
    );
  }

  it("抽样命中且 match ⇒ 照常注入并记 handle-audited(match)", async () => {
    const fixture = buildFixture();
    await seedWeakBlock(fixture);
    const blocks = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-new")],
        weakBudgetTokens: 100000,
        losslessAudit: {
          sampleRate: 1,
          random: () => 0,
          port: async () => "match",
        },
      }),
    );
    expect(blocks.filter((b) => b.tier === "weak")).toHaveLength(1);
    const audited = fixture.events.find((e) => e.eventType === "handle-audited");
    expect(audited).toMatchObject({
      eventType: "handle-audited",
      contextNodeIdentifier: "node-weak",
      auditOutcome: "match",
    });
  });

  it("反例：mismatch ⇒ 驱逐不注入（宁可缺块不注入坏内容）", async () => {
    const fixture = buildFixture();
    await seedWeakBlock(fixture);
    const blocks = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-new")],
        weakBudgetTokens: 100000,
        losslessAudit: {
          sampleRate: 1,
          random: () => 0,
          port: async () => "mismatch",
        },
      }),
    );
    expect(blocks.filter((b) => b.tier === "weak")).toHaveLength(0);
    expect(
      fixture.events.find((e) => e.eventType === "handle-audited"),
    ).toMatchObject({ auditOutcome: "mismatch" });
    expect(
      fixture.pageTable.listEntries().find(
        (e) => e.identity.contextNodeIdentifier === "node-weak",
      )?.residency,
    ).toBe("evicted");
  });

  it("未命中抽样（random >= sampleRate）⇒ 不校验、照常注入", async () => {
    const fixture = buildFixture();
    await seedWeakBlock(fixture);
    let portCalls = 0;
    const blocks = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-new")],
        weakBudgetTokens: 100000,
        losslessAudit: {
          sampleRate: 0.5,
          random: () => 0.9,
          port: async () => {
            portCalls += 1;
            return "mismatch";
          },
        },
      }),
    );
    expect(portCalls).toBe(0);
    expect(blocks.filter((b) => b.tier === "weak")).toHaveLength(1);
    expect(
      fixture.events.filter((e) => e.eventType === "handle-audited"),
    ).toHaveLength(0);
  });

  it("反例：校验端口抛异常 ⇒ 按 unverifiable 记账，不影响注入", async () => {
    const fixture = buildFixture();
    await seedWeakBlock(fixture);
    const blocks = await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-new")],
        weakBudgetTokens: 100000,
        losslessAudit: {
          sampleRate: 1,
          random: () => 0,
          port: async () => {
            throw new Error("后备不可用");
          },
        },
      }),
    );
    expect(blocks.filter((b) => b.tier === "weak")).toHaveLength(1);
    expect(
      fixture.events.find((e) => e.eventType === "handle-audited"),
    ).toMatchObject({ auditOutcome: "unverifiable" });
  });
});

describe("runSubstrateRecallPipeline · 预取（阶段 5）", () => {
  it("按 recallCount 暖入 L1：下次点名为 minor fault；驻留与输出不变", async () => {
    // 预算恰容 node-a 一块：第二轮 node-b 取回会把 node-a 挤出 L1，
    // 只有预取把它暖回来，第三轮才是 minor fault（否则 recallCount 会再累计）。
    const fixture = buildFixture(estimateRecallTokenCount("预取原文"));
    // 第一轮：node-a 被点名（major，recallCount 1）
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-a", 1, "预取原文")] }),
    );
    // 第二轮：只点名 node-b ⇒ node-a 被驱逐；预取端口按身份取回原文暖入 L1
    await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-b")],
        prefetch: {
          maxCount: 1,
          fetch: (identity) =>
            identity.contextNodeIdentifier === "node-a" ? "预取原文" : null,
        },
      }),
    );
    const prefetchEvent = fixture.events.find(
      (e) => e.eventType === "handle-prefetched",
    );
    expect(prefetchEvent).toMatchObject({
      eventType: "handle-prefetched",
      contextNodeIdentifier: "node-a",
    });
    // 驻留状态不变：node-a 仍是 evicted（预取不进窗口）
    const entryA = fixture.pageTable
      .listEntries()
      .find((e) => e.identity.contextNodeIdentifier === "node-a");
    expect(entryA?.residency).toBe("evicted");
    // 第三轮：node-a 再次被点名 ⇒ L1 命中（minor fault），recallCount 不累计
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-a", 1, "预取原文")] }),
    );
    expect(entryA && fixture.pageTable.lookup(entryA.handle)?.recallCount).toBe(1);
    const l1Fault = fixture.events
      .filter(
        (e) =>
          e.eventType === "handle-fault" &&
          e.contextNodeIdentifier === "node-a" &&
          e.fetchPath === "L1",
      );
    expect(l1Fault).toHaveLength(1);
  });

  it("反例：缺省 maxCount 0 ⇒ 不预取、无事件", async () => {
    const fixture = buildFixture();
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-a")] }),
    );
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-b")] }),
    );
    expect(
      fixture.events.filter((e) => e.eventType === "handle-prefetched"),
    ).toHaveLength(0);
  });

  it("反例：后备已查不到的内容跳过预取（不是错误）", async () => {
    const fixture = buildFixture(0);
    await runSubstrateRecallPipeline(
      baseInput(fixture, { explicitBlocks: [candidate("node-a", 1, "原文")] }),
    );
    // 预取端口查不到文本（后备侧移除）⇒ 跳过，无事件、不抛错
    await runSubstrateRecallPipeline(
      baseInput(fixture, {
        explicitBlocks: [candidate("node-b")],
        prefetch: { maxCount: 1, fetch: () => null },
      }),
    );
    expect(
      fixture.events.filter((e) => e.eventType === "handle-prefetched"),
    ).toHaveLength(0);
  });
});
