/**
 * adapter 解析工具调用保留字段（2026-12-12，批次 2/2）。
 *
 * 模型可在工具参数 JSON 顶层携带可选保留字段：
 * - estimatedDurationMilliseconds（工具预计耗时）
 * - dependsOn（同轮 callId 依赖）
 * - inputFrom（输入自动导入）
 *
 * adapter 必须把它们**从参数中剥离**（不污染真实工具参数），并透传到 ToolCallRequested 事件。
 */
import { describe, expect, it } from "vitest";

import { extractToolCallAnnotations } from "../../../packages/core/src/runtime/tool-call-annotations.js";

describe("工具调用保留字段解析", () => {
  it("剥离保留字段并透传注解", () => {
    const result = extractToolCallAnnotations(
      JSON.stringify({
        path: "a.md",
        estimatedDurationMilliseconds: 40,
        dependsOn: ["call-a"],
        inputFrom: { callId: "call-a", parameter: "content", path: "value" },
      }),
    );
    expect(JSON.parse(result.argumentsJson)).toEqual({ path: "a.md" });
    expect(result.estimatedDurationMilliseconds).toBe(40);
    expect(result.dependsOn).toEqual(["call-a"]);
    expect(result.inputFrom).toEqual({ callId: "call-a", parameter: "content", path: "value" });
  });

  it("无保留字段时原样返回（逐字不变）", () => {
    const original = JSON.stringify({ path: "a.md", mode: "read" });
    const result = extractToolCallAnnotations(original);
    expect(result.argumentsJson).toBe(original);
    expect(result.estimatedDurationMilliseconds).toBeUndefined();
    expect(result.dependsOn).toBeUndefined();
    expect(result.inputFrom).toBeUndefined();
  });

  it("非法 JSON 或非对象参数原样返回", () => {
    expect(extractToolCallAnnotations("not-json").argumentsJson).toBe("not-json");
    expect(extractToolCallAnnotations("[1,2]").argumentsJson).toBe("[1,2]");
  });

  it("保留字段类型非法时不剥离（保持原样，避免误删真实参数）", () => {
    const original = JSON.stringify({ dependsOn: "not-array", estimatedDurationMilliseconds: "x" });
    const result = extractToolCallAnnotations(original);
    expect(result.argumentsJson).toBe(original);
  });
});
