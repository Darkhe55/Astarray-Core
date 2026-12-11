/**
 * 实验性「需求膨胀器」（EXPAND-01，2026-12-11）：
 *
 * 开启后，主 Agent 上下文装配时插入"需求膨胀"要求字段：
 * 先全角度分析需求（可执行范围/安全性/稳定性/效率等），角度不足由下级通过读取/搜索/实验获取信息，
 * 综合后把用户输入扩展成完整方案，再移交下级执行。
 *
 * 关闭时：不注入该字段（装配时临时计算，不落历史），因此"自动移除所有上下文中相关内容"。
 */
import { describe, expect, it } from "vitest";

import {
  EXPERIMENT_CATALOG,
} from "../../../packages/core/src/orchestration/experiment-catalog.js";
import {
  assembleContextPrompt,
  REQUIREMENT_EXPANDER_INSTRUCTION,
} from "../../../packages/core/src/orchestration/context-prompt-assembler.js";

describe("需求膨胀器（EXPAND-01）", () => {
  it("实验目录含 EXPAND-01：默认关闭、运行时消费者已接线", () => {
    const entry = EXPERIMENT_CATALOG.find(
      (item) => item.experimentIdentifier === "EXPAND-01",
    );
    expect(entry).toBeDefined();
    expect(entry?.defaultEnabled).toBe(false);
    expect(entry?.runtimeConsumerWired).toBe(true);
  });

  it("开启时装配提示词包含需求膨胀要求（角度清单/下级取证/方案扩展/再移交）", () => {
    const assembled = assembleContextPrompt({
      systemRulesText: "系统规则",
      necessaryConditions: [],
      globalDecisionRecords: [],
      activeFrontier: null,
      requirementExpansionInstruction: REQUIREMENT_EXPANDER_INSTRUCTION,
    });
    expect(assembled.promptText).toContain("需求膨胀器");
    expect(assembled.promptText).toContain("可执行范围");
    expect(assembled.promptText).toContain("安全性");
    expect(assembled.promptText).toContain("稳定性");
    expect(assembled.promptText).toContain("效率");
    expect(assembled.promptText).toContain("下级");
    expect(assembled.promptText).toContain("移交");
    expect(assembled.injectedRequirementExpansion).toBe(true);
  });

  it("关闭时装配提示词不包含该字段（旧行为不变）", () => {
    const assembled = assembleContextPrompt({
      systemRulesText: "系统规则",
      necessaryConditions: [],
      globalDecisionRecords: [],
      activeFrontier: null,
    });
    expect(assembled.promptText).not.toContain("需求膨胀器");
    expect(assembled.injectedRequirementExpansion).toBe(false);
  });
});
