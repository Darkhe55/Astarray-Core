/** 模型背书的窄权限裁决 provider：JSON 契约校验、失败兜底 null、提示词窄上下文。 */
import { describe, expect, it } from "vitest";

import type { AgentRuntime } from "../../../packages/core/src/core/types.js";
import type { PermissionAdjudicationProviderInput } from "../../../packages/core/src/orchestration/permission-adjudication-dispatch.js";
import {
  createModelBackedPermissionAdjudicationProvider,
  DEFAULT_PERMISSION_ADJUDICATION_BUDGET_MILLISECONDS,
} from "../../../packages/core/src/orchestration/model-permission-adjudication-provider.js";
import type { PermissionGuidanceEntry } from "../../../packages/core/src/orchestration/permission-guidance-store.js";

function makePrecedent(
  overrides: Partial<PermissionGuidanceEntry> = {},
): PermissionGuidanceEntry {
  return {
    entryIdentifier: "pg-1",
    projectIdentifier: "project-a",
    requesterAgentInstanceId: "worker-1",
    adjudicatorAgentInstanceId: "leader-1",
    toolName: "fs.write",
    argumentsFingerprint: "fp",
    disposition: "approve",
    reason: "同目录历史写入已批准",
    origin: "superior-decision",
    evidenceQuote: null,
    permissionProfileRevision: 3,
    createdAtIso: "2026-12-22T00:00:00.000Z",
    lastUsedAtIso: null,
    useCount: 0,
    ...overrides,
  };
}

function makeProviderInput(
  overrides: Partial<PermissionAdjudicationProviderInput> = {},
): PermissionAdjudicationProviderInput {
  return {
    requesterAgentInstanceId: "worker-1",
    adjudicatorAgentInstanceId: "leader-1",
    chain: ["leader-1"],
    toolName: "fs.write",
    argumentsJson: '{"path":"src/a.ts","content":"hello"}',
    explanation: "写入源码文件",
    guidanceEntries: [],
    ...overrides,
  };
}

function buildFakeRuntime(options: {
  chunks?: string[];
  throwError?: Error;
  delayMilliseconds?: number;
  captured?: Array<{ systemPrompt: string; userPrompt: string; maxLoopIterations: number; availableToolDescriptors: unknown[] }>;
  factoryAgentIds?: string[];
}) {
  return {
    run: (
      input: {
        systemPrompt: string;
        userPrompt: string;
        maxLoopIterations: number;
        availableToolDescriptors: unknown[];
      },
      signal?: AbortSignal,
    ) => {
      options.captured?.push(input);
      return (async function* () {
        if (options.delayMilliseconds !== undefined) {
          await new Promise((resolve) => setTimeout(resolve, options.delayMilliseconds));
          if (signal?.aborted) {
            throw new Error("aborted by budget");
          }
        }
        if (options.throwError !== undefined) {
          throw options.throwError;
        }
        for (const chunk of options.chunks ?? []) {
          yield { kind: "textDelta", deltaText: chunk };
        }
      })();
    },
  } as unknown as AgentRuntime;
}

function buildProviderFor(chunks: string[] | undefined, extra?: { throwError?: Error; captured?: Parameters<typeof buildFakeRuntime>[0]["captured"]; guidanceEntries?: PermissionGuidanceEntry[] }) {
  return createModelBackedPermissionAdjudicationProvider({
    runtimeFactory: () =>
      buildFakeRuntime({
        ...(chunks === undefined ? {} : { chunks }),
        ...(extra?.throwError === undefined ? {} : { throwError: extra.throwError }),
        ...(extra?.captured === undefined ? {} : { captured: extra.captured }),
      }),
  });
}

describe("createModelBackedPermissionAdjudicationProvider", () => {
  it("默认预算为 60 秒，常量导出正确", () => {
    expect(DEFAULT_PERMISSION_ADJUDICATION_BUDGET_MILLISECONDS).toBe(60_000);
  });

  it("合法 approve JSON（分块且带围栏废话）⇒ 返回 approve；运行参数为单轮无工具", async () => {
    const captured: NonNullable<Parameters<typeof buildFakeRuntime>[0]["captured"]> = [];
    const factoryAgentIds: string[] = [];
    const provider = createModelBackedPermissionAdjudicationProvider({
      runtimeFactory: (agentId) => {
        factoryAgentIds.push(agentId);
        return buildFakeRuntime({
          chunks: ["好的：\n```json\n", '{"decision":"approve",', '"reason":"写入范围合理"}', "\n```"],
          captured,
        });
      },
    });

    const result = await provider(makeProviderInput());

    expect(result).toEqual({ decision: "approve", reason: "写入范围合理" });
    expect(factoryAgentIds).toHaveLength(1);
    expect(factoryAgentIds[0]).toContain("worker-1");
    expect(factoryAgentIds[0]).toContain("fs.write");
    expect(captured[0]?.maxLoopIterations).toBe(1);
    expect(captured[0]?.availableToolDescriptors).toEqual([]);
    expect(captured[0]?.systemPrompt).toContain("approve");
    expect(captured[0]?.systemPrompt).toContain("reject");
    expect(captured[0]?.userPrompt).toContain("fs.write");
    expect(captured[0]?.userPrompt).toContain('{"path":"src/a.ts","content":"hello"}');
    expect(captured[0]?.userPrompt).toContain("worker-1");
    expect(captured[0]?.userPrompt).toContain("leader-1");
    expect(captured[0]?.userPrompt).toContain("leader-1");
    expect(captured[0]?.userPrompt).toContain("写入源码文件");
  });

  it("合法 reject JSON 与多级 chain ⇒ 返回 reject，chain 用箭头拼接", async () => {
    const captured: NonNullable<Parameters<typeof buildFakeRuntime>[0]["captured"]> = [];
    const provider = createModelBackedPermissionAdjudicationProvider({
      runtimeFactory: () =>
        buildFakeRuntime({
          chunks: ['{"decision":"reject","reason":"目标路径超出职责"}'],
          captured,
        }),
    });

    const result = await provider(
      makeProviderInput({ chain: ["l2", "l1", "main"] }),
    );

    expect(result).toEqual({ decision: "reject", reason: "目标路径超出职责" });
    expect(captured[0]?.userPrompt).toContain("l2 → l1 → main");
  });

  it("prompt 中惯例条目：有则逐条列出 disposition/reason/工具名，无则明说无历史惯例", async () => {
    const prompts: string[] = [];
    const makeWithCapture = (chunks: string[]) =>
      createModelBackedPermissionAdjudicationProvider({
        runtimeFactory: () => ({
          run: (input: { userPrompt: string }) => {
            prompts.push(input.userPrompt);
            return (async function* () {
              for (const chunk of chunks) {
                yield { kind: "textDelta", deltaText: chunk };
              }
            })();
          },
        } as unknown as AgentRuntime),
      });

    await makeWithCapture(['{"decision":"approve","reason":"ok"}'])(
      makeProviderInput({
        guidanceEntries: [
          makePrecedent({ disposition: "approve", reason: "上次批准过同参数" }),
          makePrecedent({ entryIdentifier: "pg-2", disposition: "reject", reason: "另有拒绝先例" }),
        ],
      }),
    );
    await makeWithCapture(['{"decision":"reject","reason":"no"}'])(
      makeProviderInput({ guidanceEntries: [] }),
    );

    expect(prompts[0]).toContain("批准");
    expect(prompts[0]).toContain("上次批准过同参数");
    expect(prompts[0]).toContain("拒绝");
    expect(prompts[0]).toContain("另有拒绝先例");
    expect(prompts[0]).toContain("fs.write");
    expect(prompts[1]).toContain("无历史惯例");
  });

  it("无文本 ⇒ 返回 null", async () => {
    const provider = buildProviderFor([]);
    expect(await provider(makeProviderInput())).toBeNull();
  });

  it("无 JSON 对象 ⇒ 返回 null", async () => {
    const provider = buildProviderFor(["我认为可以批准这次调用。"]);
    expect(await provider(makeProviderInput())).toBeNull();
  });

  it("JSON 损坏 ⇒ 返回 null", async () => {
    const provider = buildProviderFor(['{"decision":']);
    expect(await provider(makeProviderInput())).toBeNull();
  });

  it("decision 非法 ⇒ 返回 null", async () => {
    const provider = buildProviderFor([
      '{"decision":"maybe","reason":"含糊答复"}',
    ]);
    expect(await provider(makeProviderInput())).toBeNull();
  });

  it("reason 为空或空白或缺失 ⇒ 返回 null", async () => {
    for (const text of [
      '{"decision":"approve","reason":""}',
      '{"decision":"approve","reason":"   "}',
      '{"decision":"approve"}',
    ]) {
      const provider = buildProviderFor([text]);
      expect(await provider(makeProviderInput())).toBeNull();
    }
  });

  it("运行抛错 ⇒ 返回 null 不抛出", async () => {
    const provider = buildProviderFor(undefined, {
      throwError: new Error("provider stream failed"),
    });
    expect(await provider(makeProviderInput())).toBeNull();
  });

  it("超过预算超时 ⇒ 返回 null 不抛出", async () => {
    const provider = createModelBackedPermissionAdjudicationProvider({
      budgetMilliseconds: 30,
      runtimeFactory: () =>
        buildFakeRuntime({
          chunks: ['{"decision":"approve","reason":"慢响应"}'],
          delayMilliseconds: 200,
        }),
    });
    expect(await provider(makeProviderInput())).toBeNull();
  });
});
