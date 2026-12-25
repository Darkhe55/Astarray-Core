/**
 * SENSE-02 条件 DSL 校验/求值、无 eval 安全、schemaVersion=1 旧存储无损读取、计划跳过判定。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  evaluateSenseCondition,
  parseSenseConditionPredicate,
} from "../../../packages/core/src/orchestration/sense-source-condition.js";
import { SenseSubscriptionStore } from "../../../packages/core/src/orchestration/sense-source-store.js";
import { planSenseTurnInjection } from "../../../packages/core/src/orchestration/sense-source-injection.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

async function makeDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "astarray-cond-unit-"));
  tempDirs.push(dir);
  return dir;
}

describe("SENSE-02 条件 DSL", () => {
  it("支持数值比较（JSON 字段/纯数字 value）、字符串 ==/contains、符号别名规范化", () => {
    const numericCondition = parseSenseConditionPredicate({ field: "temperature", op: ">=", value: 28 });
    expect(numericCondition).toEqual({ field: "temperature", op: "gte", value: 28 });
    expect(
      evaluateSenseCondition({
        condition: numericCondition,
        rawValue: '{"temperature": 29.4, "oxygen": 7.2}',
      }),
    ).toBe(true);
    expect(
      evaluateSenseCondition({
        condition: numericCondition,
        rawValue: '{"temperature": 25.0}',
      }),
    ).toBe(false);

    const plainNumberCondition = parseSenseConditionPredicate({ field: "value", op: "<", value: 6 });
    expect(evaluateSenseCondition({ condition: plainNumberCondition, rawValue: "5.5" })).toBe(true);
    expect(evaluateSenseCondition({ condition: plainNumberCondition, rawValue: "6.2" })).toBe(false);

    const changeCondition = parseSenseConditionPredicate({ field: "change", op: "==", value: "modified" });
    expect(changeCondition.op).toBe("eq");
    expect(
      evaluateSenseCondition({
        condition: changeCondition,
        rawValue: '{"path":"logs/a.log","change":"modified","sizeBytes":12,"mtimeMs":100}',
      }),
    ).toBe(true);
    expect(
      evaluateSenseCondition({
        condition: changeCondition,
        rawValue: '{"path":"logs/a.log","change":"deleted"}',
      }),
    ).toBe(false);

    const containsCondition = parseSenseConditionPredicate({
      field: "text",
      op: "contains",
      value: "告警",
    });
    expect(
      evaluateSenseCondition({
        condition: containsCondition,
        rawValue: "raw",
        formattedText: "温度 29°C：触发高温告警",
      }),
    ).toBe(true);
  });

  it("字段缺失时所有算子（含 ne/!=）返回 false；类型不符返回 false 不抛错", () => {
    const neCondition = parseSenseConditionPredicate({ field: "status", op: "!=", value: "ok" });
    expect(evaluateSenseCondition({ condition: neCondition, rawValue: '{"status":"bad"}' })).toBe(true);
    expect(evaluateSenseCondition({ condition: neCondition, rawValue: '{"status":"ok"}' })).toBe(false);
    expect(evaluateSenseCondition({ condition: neCondition, rawValue: '{"other":1}' })).toBe(false);
    expect(evaluateSenseCondition({ condition: neCondition, rawValue: "not json" })).toBe(false);

    const gtCondition = parseSenseConditionPredicate({ field: "temperature", op: ">", value: 28 });
    expect(
      evaluateSenseCondition({ condition: gtCondition, rawValue: '{"temperature":"很热"}' }),
    ).toBe(false);
    expect(
      evaluateSenseCondition({ condition: gtCondition, rawValue: '{"temperature":"30.1"}' }),
    ).toBe(true);
  });

  it("非法 condition 拒绝：多余键/坏算子/原型路径/数值算子传字符串/NaN/contains 空串", async () => {
    const badInputs: unknown[] = [
      null,
      "value >= 28",
      { field: "value", op: "drop-table", value: 1 },
      { field: "value", op: ">=", value: "28" },
      { field: "value", op: ">=", value: Number.NaN },
      { field: "value", op: ">=", value: Number.POSITIVE_INFINITY },
      { field: "__proto__.x", op: "eq", value: 1 },
      { field: "a.constructor.b", op: "eq", value: 1 },
      { field: "value); process.exit(1); //", op: "eq", value: 1 },
      { field: "value", op: "contains", value: "" },
      { field: "value", op: "eq", value: "x", extra: "no" },
    ];
    for (const bad of badInputs) {
      expect(() => parseSenseConditionPredicate(bad)).toThrowError(
        expect.objectContaining({ errorCode: "sense-condition-unsupported" }),
      );
    }

    /** 字符串里即使塞代码文本也只当普通字面量比较，绝不执行 */
    const markerPath = path.join(os.tmpdir(), `sense-no-eval-${String(Date.now())}.txt`);
    const literalCondition = parseSenseConditionPredicate({
      field: "value",
      op: "eq",
      value: `require('fs').writeFileSync('${markerPath.replace(/\\/g, "/")}','pwn')`,
    });
    expect(
      evaluateSenseCondition({
        condition: literalCondition,
        rawValue: "safe-value",
      }),
    ).toBe(false);
    await expect(fs.access(markerPath)).rejects.toBeDefined();
  });

  it("schemaVersion 保持 1：一期旧格式记录无损读取并补默认值，写回后 schemaVersion 仍为 1", async () => {
    const dir = await makeDir();
    const legacyRecord = {
      subscriptionId: "sense-legacy-1",
      sourceId: "legacy-source",
      subscriberAgentInstanceId: "agent-legacy",
      projectIdentifier: "project-1",
      formatTemplate: "水温 {{value}}",
      intervalSeconds: 300,
      deliveryMode: "turn",
      priority: 3,
      status: "active",
      createdAtIso: "2026-12-25T01:00:00.000Z",
      updatedAtIso: "2026-12-25T01:00:00.000Z",
      nextDueAtIso: "2026-12-25T01:05:00.000Z",
      observationSequence: 4,
      latestObservation: {
        rawValue: "26.5",
        formattedText: "水温 26.5",
        observedAtIso: "2026-12-25T01:00:01.000Z",
      },
      lastError: null,
    };
    const filePath = path.join(dir, "sense-subscriptions.json");
    await fs.writeFile(
      filePath,
      JSON.stringify({ schemaVersion: 1, subscriptions: [legacyRecord] }, null, 2),
      "utf8",
    );

    const store = new SenseSubscriptionStore({ stateDirectory: dir });
    const loaded = await store.list();
    expect(loaded).toHaveLength(1);
    const first = loaded[0];
    if (first === undefined) throw new Error("期望读取到 1 条旧订阅");
    expect(first.subscriptionId).toBe("sense-legacy-1");
    expect(first.formatTemplate).toBe("水温 {{value}}");
    expect(first.priority).toBe(3);
    expect(first.observationSequence).toBe(4);
    expect(first.conditionMode).toBe("always");
    expect(first.condition).toBeUndefined();
    expect(first.sourceParams).toEqual({});
    expect(first.lastTurnInjectedRawValue).toBeNull();
    expect(first.lastPushedRawValue).toBeNull();

    await store.mutateById("sense-legacy-1", (entry) => ({ ...entry, priority: 9 }));
    const persisted = JSON.parse(await fs.readFile(filePath, "utf8")) as {
      schemaVersion: number;
      subscriptions: Array<Record<string, unknown>>;
    };
    expect(persisted.schemaVersion).toBe(1);
    expect(persisted.subscriptions[0]?.priority).toBe(9);
    expect(persisted.subscriptions[0]?.conditionMode).toBe("always");

    // 合法 on-condition 记录可持久化并读回同一谓词
    await store.insert({
      ...first,
      subscriptionId: "sense-cond-1",
      conditionMode: "on-condition",
      condition: { field: "value", op: "gte", value: 28 },
      priority: 0,
    });
    const condLoaded = (await store.list()).find((s) => s.subscriptionId === "sense-cond-1");
    expect(condLoaded?.condition).toEqual({ field: "value", op: "gte", value: 28 });

    // 存储内 on-condition 缺 condition ⇒ 判损坏 fail-closed
    persisted.subscriptions.push({ ...legacyRecord, subscriptionId: "bad-cond", conditionMode: "on-condition" });
    await fs.writeFile(filePath, JSON.stringify(persisted), "utf8");
    await fs.writeFile(filePath + ".bak", JSON.stringify(persisted), "utf8");
    await expect(store.list()).rejects.toMatchObject({ errorCode: "sense-store-corrupted" });
  });

  it("planSenseTurnInjection 支持「本轮不注入」skipReason：跳过并记入 skippedSubscriptionIds", () => {
    const base = {
      sourceId: "s",
      observedAtIso: "2026-12-25T08:09:50.000Z",
      priority: 0,
      createdAtIso: "2026-12-25T08:00:00.000Z",
      staleAfterSeconds: 120,
    };
    const plan = planSenseTurnInjection({
      candidates: [
        { ...base, subscriptionId: "ok-1", formattedText: "keep me" },
        { ...base, subscriptionId: "skip-cond", formattedText: "drop", skipReason: "condition-not-met" },
        { ...base, subscriptionId: "skip-same", formattedText: "same", skipReason: "value-unchanged" },
      ],
      budgetTokens: 500,
      nowIso: "2026-12-25T08:10:00.000Z",
    });
    expect(plan.kind).toBe("inject");
    if (plan.kind === "inject") {
      expect(plan.injectedSubscriptionIds).toEqual(["ok-1"]);
      expect([...plan.skippedSubscriptionIds].sort()).toEqual(["skip-cond", "skip-same"]);
      expect(plan.blocks.map((b) => b.text).join(" ")).not.toContain("drop");
    }

    const allSkipped = planSenseTurnInjection({
      candidates: [
        { ...base, subscriptionId: "only-skip", formattedText: "x", skipReason: "value-unchanged" },
      ],
      budgetTokens: 500,
      nowIso: "2026-12-25T08:10:00.000Z",
    });
    expect(allSkipped.kind).toBe("none");
    if (allSkipped.kind === "none") {
      expect(allSkipped.skippedSubscriptionIds).toEqual(["only-skip"]);
    }
  });
});
