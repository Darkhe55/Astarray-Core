/**
 * 共享 JSON 对象配平提取器 extractFirstJsonObject 单测 + 任务分解 extractJsonObject 联动。
 */
import { describe, expect, it } from "vitest";

import { extractFirstJsonObject } from "../../../packages/core/src/orchestration/json-object-extraction.js";
import { extractJsonObject } from "../../../packages/core/src/orchestration/model-task-decomposition-planner.js";

describe("extractFirstJsonObject", () => {
  it("JSON 后追加 ASTARRAY_TASK_COMPLETION_V1 尾注（含 JSON）时只取第一个完整对象", () => {
    const text =
      '{"decision":"delegate","groups":[{"title":"组一"}]}\n' +
      'ASTARRAY_TASK_COMPLETION_V1 {"taskExecutionId":"local-1","completedTaskIdentifiers":["T-001"]}';
    const extracted = extractFirstJsonObject(text);
    expect(extracted).not.toBeNull();
    expect(JSON.parse(extracted!)).toEqual({ decision: "delegate", groups: [{ title: "组一" }] });
  });

  it("JSON 前有散文、后有散文说明时准确截取 JSON 对象", () => {
    const text = '好的，下面按你的要求给出计划：\n\n{"a":1,"b":{"c":[2,3]}}\n以上是我的安排。';
    expect(JSON.parse(extractFirstJsonObject(text)!)).toEqual({ a: 1, b: { c: [2, 3] } });
  });

  it("字符串内含花括号与转义引号、反斜杠时不打乱配平深度", () => {
    const value = {
      desc: '字符串里有 } 和 { 以及转义引号 \\" 和反斜杠 \\\\ 结尾还有个 \\"',
      nested: { list: [{ deep: "}" }] },
    };
    const text = "前言 " + JSON.stringify(value) + ' 尾注 {"other":true}';
    const extracted = extractFirstJsonObject(text)!;
    expect(extracted).not.toBeNull();
    expect(JSON.parse(extracted)).toEqual(value);
  });

  it("多个 JSON 对象并列时只返回第一个配平对象", () => {
    const text = '{"first":1} {"second":2}';
    expect(extractFirstJsonObject(text)).toBe('{"first":1}');
  });

  it("未闭合或不含 { 时返回 null；空对象 {} 正常返回", () => {
    expect(extractFirstJsonObject("没有括号")).toBeNull();
    expect(extractFirstJsonObject('{"a":[1,2')).toBeNull();
    expect(extractFirstJsonObject('{"a":"未闭合字符串')).toBeNull();
    expect(extractFirstJsonObject("{}")).toBe("{}");
  });

  it("任务分解 extractJsonObject 联动：带完成标记尾注也能解析出候选 JSON", () => {
    const text =
      '说明文字\n{"nodes":[{"id":"T-01","description":"节点"}]}\nASTARRAY_TASK_COMPLETION_V1 {"taskExecutionId":"x"}';
    expect(extractJsonObject(text)).toEqual({
      nodes: [{ id: "T-01", description: "节点" }],
    });
  });
});
