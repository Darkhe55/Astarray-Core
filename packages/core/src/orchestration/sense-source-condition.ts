/**
 * 感知异常条件谓词 DSL（Sense Source 二期，2026-12-25）。
 *
 * 安全契约：
 * - **纯声明式对象**，绝不使用 eval / new Function / 正则表达式注入：
 *   `{ field, op, value }`，只接受这三个键（多余键拒绝）。
 * - `field` 点分路径段只允许字母数字下划线（拒绝 `__proto__` / `prototype` / `constructor`）：
 *   - `"text"`：取格式化后文本 `formattedText`；
 *   - 其余字段（含 `"value"`）：若 `rawValue` 是 JSON 对象/数组则按 own-property 点分路径取值
 *     （如 `{"temperature": 29.2}` 配 `field: "temperature"`，`{"change": "modified"}` 配 `field: "change"`）；
 *     若 `rawValue` 不是 JSON 对象（纯数字/普通文本）且 `field === "value"` → 取 `rawValue` 本身；
 *   - 字段找不到 ⇒ 所有算子（含 `ne`）一律返回 **false**（遥测缺字段不能误触发 `!=` 告警）。
 * - 算子：`gt/gte/lt/lte/eq/ne/contains`，输入侧同时接受符号别名 `> >= < <= == !=`，内部统一规范为小写单词。
 * - 数值比较接受有限 number 或纯数字字符串；类型不匹配一律返回 false（求值绝不抛错）。
 */
import { DomainError } from "../core/errors.js";

export const SENSE_CONDITION_MODES = ["always", "on-condition", "on-change"] as const;
export type SenseConditionMode = (typeof SENSE_CONDITION_MODES)[number];

export type SenseConditionOperator = "gt" | "gte" | "lt" | "lte" | "eq" | "ne" | "contains";

export interface SenseConditionPredicate {
  readonly field: string;
  readonly op: SenseConditionOperator;
  readonly value: number | string | boolean;
}

const OPERATOR_ALIASES: Readonly<Record<string, SenseConditionOperator>> = {
  gt: "gt",
  ">": "gt",
  gte: "gte",
  ">=": "gte",
  lt: "lt",
  "<": "lt",
  lte: "lte",
  "<=": "lte",
  eq: "eq",
  "==": "eq",
  ne: "ne",
  "!=": "ne",
  contains: "contains",
};

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "prototype", "constructor"]);
const FIELD_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)*$/;
const NUMERIC_TEXT_PATTERN = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

export function parseSenseConditionMode(value: unknown): SenseConditionMode {
  if (typeof value !== "string" || !SENSE_CONDITION_MODES.includes(value as SenseConditionMode)) {
    throw new DomainError(
      "sense-subscription-invalid",
      `conditionMode 必须是 ${SENSE_CONDITION_MODES.join(" / ")} 之一`,
    );
  }
  return value as SenseConditionMode;
}

export function parseSenseConditionPredicate(input: unknown): SenseConditionPredicate {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new DomainError("sense-condition-unsupported", "condition 必须是 { field, op, value } 对象");
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "field" && key !== "op" && key !== "value") {
      throw new DomainError("sense-condition-unsupported", `condition 不支持字段 ${key}（仅允许 field/op/value）`);
    }
  }
  const field = record["field"];
  if (
    typeof field !== "string" ||
    field.length === 0 ||
    field.length > 128 ||
    !FIELD_PATTERN.test(field) ||
    field.split(".").some((segment) => FORBIDDEN_PATH_SEGMENTS.has(segment))
  ) {
    throw new DomainError("sense-condition-unsupported", "condition.field 必须是合法的点分字段路径（禁止特殊原型段）");
  }
  const op =
    typeof record["op"] === "string" ? OPERATOR_ALIASES[record["op"] as string] : undefined;
  if (op === undefined) {
    throw new DomainError(
      "sense-condition-unsupported",
      "condition.op 必须是 gt/gte/lt/lte/eq/ne/contains 或 > >= < <= == !=",
    );
  }
  const value = record["value"];
  const isPrimitiveValue =
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value));
  if (!isPrimitiveValue) {
    throw new DomainError("sense-condition-unsupported", "condition.value 只能是有限数字、字符串或布尔值");
  }
  if (op === "gt" || op === "gte" || op === "lt" || op === "lte") {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new DomainError("sense-condition-unsupported", `数值比较算子 ${op} 的 value 必须是有限数字`);
    }
  }
  if (op === "contains" && (typeof value !== "string" || value.length === 0 || value.length > 500)) {
    throw new DomainError("sense-condition-unsupported", "contains 算子的 value 必须是 1–500 字符的非空字符串");
  }
  if (typeof value === "string" && value.length > 500) {
    throw new DomainError("sense-condition-unsupported", "condition.value 字符串长度不得超过 500");
  }
  return Object.freeze({ field, op, value: value as number | string | boolean });
}

function tryParseJson(text: string): { parsed: true; value: unknown } | { parsed: false } {
  const trimmed = text.trim();
  if (trimmed === "") return { parsed: false };
  try {
    return { parsed: true, value: JSON.parse(trimmed) as unknown };
  } catch {
    return { parsed: false };
  }
}

function resolveFieldValue(
  condition: SenseConditionPredicate,
  rawValue: string,
  formattedText: string | undefined,
): { found: true; value: unknown } | { found: false } {
  if (condition.field === "text") {
    return { found: true, value: formattedText ?? rawValue };
  }
  const json = tryParseJson(rawValue);
  if (json.parsed && json.value !== null && typeof json.value === "object") {
    let current: unknown = json.value;
    for (const segment of condition.field.split(".")) {
      if (current === null || typeof current !== "object") return { found: false };
      if (!Object.prototype.hasOwnProperty.call(current, segment)) return { found: false };
      current = (current as Record<string, unknown>)[segment];
    }
    return { found: true, value: current };
  }
  if (condition.field === "value") {
    if (json.parsed && typeof json.value === "number" && Number.isFinite(json.value)) {
      return { found: true, value: json.value };
    }
    return { found: true, value: rawValue.trim() };
  }
  return { found: false };
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!NUMERIC_TEXT_PATTERN.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** 纯函数求值：任何缺字段/类型不符/异常都返回 false，绝不抛出或执行任意代码。 */
export function evaluateSenseCondition(input: {
  readonly condition: SenseConditionPredicate;
  readonly rawValue: string;
  readonly formattedText?: string;
}): boolean {
  const resolved = resolveFieldValue(
    input.condition,
    input.rawValue,
    input.formattedText,
  );
  if (!resolved.found) return false;
  const left = resolved.value;
  const expected = input.condition.value;

  switch (input.condition.op) {
    case "gt":
    case "gte":
    case "lt":
    case "lte": {
      const leftNumber = toFiniteNumber(left);
      if (leftNumber === null || typeof expected !== "number") return false;
      if (input.condition.op === "gt") return leftNumber > expected;
      if (input.condition.op === "gte") return leftNumber >= expected;
      if (input.condition.op === "lt") return leftNumber < expected;
      return leftNumber <= expected;
    }
    case "eq":
    case "ne": {
      let equal: boolean;
      if (typeof expected === "number") {
        const leftNumber = toFiniteNumber(left);
        equal = leftNumber !== null && leftNumber === expected;
      } else if (typeof expected === "boolean") {
        equal = left === expected;
      } else {
        equal = (typeof left === "string" ? left : String(left)) === expected;
      }
      return input.condition.op === "eq" ? equal : !equal;
    }
    case "contains": {
      if (typeof expected !== "string") return false;
      return (typeof left === "string" ? left : String(left)).includes(expected);
    }
    default:
      return false;
  }
}
