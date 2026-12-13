/**
 * TEMP-TOOL-01（2026-12-13）：skill 驱动的临时工具底层。
 *
 * skill 双轨读取：SKILL.md 正文 = 提示词轨（注入上下文）；tools.json = 配置轨
 * （临时工具定义，调用时自动填入预设参数/校验/变换）。
 *
 * 四种临时工具形态：
 * - derived：旧工具固定部分参数 + 参数规则（校验/自动补全/防覆盖），分支为新工具。
 *   例：read_txt 衍生自 readFile —— 必须 .txt（否则抛异常），缺后缀自动补 .txt。
 * - extended：在 derived 之上增加可选参数，由规则引擎消费后映射进基础参数。
 * - workflow：全新工具 = 声明式步骤序列（模板引用入参与前序步骤输出），
 *   逐步经完整权限裁决执行；临时工具可嵌套调用，即临时工作流。
 * - fallback：同名工具兜底顺序表 —— 调用目标工具名时按配置顺序尝试各实现
 *   （实现可以是基础工具或其他临时工具），全部失败返回最后一个错误。
 *
 * 安全边界：定义校验 fail-closed；内层调用一律回走 PolicyWrapper.execute
 * （每个实现各自重新裁决权限）；临时工具注册时继承基础工具的权限映射。
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import type { ToolDescriptor } from "../core/types.js";
import { readJsonWithBackupRecovery } from "../infra/atomic-json.js";

/* ──────────────────────────────── 定义 schema ──────────────────────────────── */

export type TemporaryToolArgumentRule =
  | { readonly type: "require-extension"; readonly parameter: string; readonly extensions: string[] }
  | { readonly type: "append-extension"; readonly parameter: string; readonly extension: string }
  | { readonly type: "match-pattern"; readonly parameter: string; readonly pattern: string }
  | { readonly type: "forbid-parameter"; readonly parameter: string }
  | { readonly type: "require-parameter"; readonly parameter: string };

export interface TemporaryToolExtraParameter {
  readonly name: string;
  readonly valueType: "string" | "number" | "boolean";
  readonly description: string;
  readonly default?: unknown;
  /** 消费后映射进基础参数（可选；不映射则只参与规则校验，不进内层调用）。 */
  readonly mapToParameter?: string;
}

export interface TemporaryWorkflowStep {
  readonly identifier: string;
  readonly toolName: string;
  /** 字符串值支持模板：${param.参数名} 与 ${steps.步骤ID.output}。 */
  readonly argumentsTemplate: Record<string, unknown>;
  readonly onError: "fail" | "continue";
}

interface TemporaryToolBase {
  readonly schemaVersion: 1;
  readonly identifier: string;
  readonly displayName: string;
  readonly summary: string;
  readonly sourceSkillIdentifier: string | null;
}

export type TemporaryToolDefinition = TemporaryToolBase &
  (
    | {
        readonly kind: "derived";
        readonly baseToolName: string;
        readonly fixedArguments: Record<string, unknown>;
        readonly argumentRules: TemporaryToolArgumentRule[];
      }
    | {
        readonly kind: "extended";
        readonly baseToolName: string;
        readonly fixedArguments: Record<string, unknown>;
        readonly argumentRules: TemporaryToolArgumentRule[];
        readonly extraParameters: TemporaryToolExtraParameter[];
      }
    | {
        readonly kind: "workflow";
        readonly steps: TemporaryWorkflowStep[];
      }
    | {
        readonly kind: "fallback";
        readonly targetToolName: string;
        /** 兜底顺序（元素 = 工具名；targetToolName 自身出现表示原始实现）。 */
        readonly implementations: string[];
      }
  );

export const TEMPORARY_TOOL_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const STEP_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{0,32}$/;

function assertString(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new DomainError("temp-tool-invalid", `临时工具定义缺字段或非法: ${field}`);
  }
}

function parseArgumentRules(raw: unknown, owner: string): TemporaryToolArgumentRule[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    throw new DomainError("temp-tool-invalid", `${owner}: argumentRules 必须是数组`);
  }
  return raw.map((entry, index) => {
    const rule = entry as Partial<TemporaryToolArgumentRule> & { type?: unknown };
    const where = `${owner}: argumentRules[${index}]`;
    if (rule === null || typeof rule !== "object") {
      throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
    }
    switch (rule.type) {
      case "require-extension":
        assertString((rule as { parameter?: unknown }).parameter, `${where}.parameter`);
        if (!Array.isArray((rule as { extensions?: unknown }).extensions) ||
            (rule as { extensions: unknown[] }).extensions.length === 0 ||
            !(rule as { extensions: unknown[] }).extensions.every(
              (extension) => typeof extension === "string" && /^\.[a-z0-9]+$/i.test(extension),
            )) {
          throw new DomainError("temp-tool-invalid", `${where}.extensions 必须是非空扩展名数组（形如 .txt）`);
        }
        return rule as TemporaryToolArgumentRule;
      case "append-extension":
        assertString((rule as { parameter?: unknown }).parameter, `${where}.parameter`);
        assertString((rule as { extension?: unknown }).extension, `${where}.extension`);
        if (!/^\.[a-z0-9]+$/i.test((rule as { extension: string }).extension)) {
          throw new DomainError("temp-tool-invalid", `${where}.extension 必须形如 .txt`);
        }
        return rule as TemporaryToolArgumentRule;
      case "match-pattern":
        assertString((rule as { parameter?: unknown }).parameter, `${where}.parameter`);
        assertString((rule as { pattern?: unknown }).pattern, `${where}.pattern`);
        // 正则先编译一次，非法模式在登记时即拒（fail-closed）
        new RegExp((rule as { pattern: string }).pattern);
        return rule as TemporaryToolArgumentRule;
      case "forbid-parameter":
      case "require-parameter":
        assertString((rule as { parameter?: unknown }).parameter, `${where}.parameter`);
        return rule as TemporaryToolArgumentRule;
      default:
        throw new DomainError("temp-tool-invalid", `${where} 未知规则类型: ${String(rule.type)}`);
    }
  });
}

/** 解析并校验临时工具定义；任何字段非法即抛（fail-closed）。 */
export function parseTemporaryToolDefinition(raw: unknown): TemporaryToolDefinition {
  const candidate = raw as Partial<TemporaryToolDefinition> & { kind?: unknown };
  if (candidate === null || typeof candidate !== "object") {
    throw new DomainError("temp-tool-invalid", "临时工具定义必须是对象");
  }
  if (candidate.schemaVersion !== 1) {
    throw new DomainError("temp-tool-invalid", "schemaVersion 必须为 1");
  }
  assertString(candidate.identifier, "identifier");
  if (!TEMPORARY_TOOL_IDENTIFIER_PATTERN.test(candidate.identifier!)) {
    throw new DomainError(
      "temp-tool-invalid",
      `identifier 必须是小写字母开头的标识符（a-z0-9_）: ${candidate.identifier}`,
    );
  }
  assertString(candidate.displayName, "displayName");
  assertString(candidate.summary, "summary");
  if (candidate.sourceSkillIdentifier !== null && candidate.sourceSkillIdentifier !== undefined &&
      typeof candidate.sourceSkillIdentifier !== "string") {
    throw new DomainError("temp-tool-invalid", "sourceSkillIdentifier 必须是字符串或 null");
  }
  const base = {
    schemaVersion: 1 as const,
    identifier: candidate.identifier!,
    displayName: candidate.displayName!,
    summary: candidate.summary!,
    sourceSkillIdentifier: candidate.sourceSkillIdentifier ?? null,
  };
  switch (candidate.kind) {
    case "derived":
    case "extended": {
      const baseToolName = (candidate as { baseToolName?: unknown }).baseToolName;
      assertString(baseToolName, "baseToolName");
      const fixedArguments = (candidate as { fixedArguments?: unknown }).fixedArguments ?? {};
      if (fixedArguments === null || typeof fixedArguments !== "object" || Array.isArray(fixedArguments)) {
        throw new DomainError("temp-tool-invalid", "fixedArguments 必须是对象");
      }
      const argumentRules = parseArgumentRules(
        (candidate as { argumentRules?: unknown }).argumentRules,
        base.identifier,
      );
      if (candidate.kind === "derived") {
        return { ...base, kind: "derived", baseToolName, fixedArguments: fixedArguments as Record<string, unknown>, argumentRules };
      }
      const extraParameters = (candidate as { extraParameters?: unknown }).extraParameters;
      if (!Array.isArray(extraParameters)) {
        throw new DomainError("temp-tool-invalid", "extended 需要 extraParameters 数组");
      }
      const parsedExtra = extraParameters.map((entry, index) => {
        const parameter = entry as Partial<TemporaryToolExtraParameter>;
        const where = `${base.identifier}: extraParameters[${index}]`;
        if (parameter === null || typeof parameter !== "object") {
          throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
        }
        assertString(parameter.name, `${where}.name`);
        if (!TEMPORARY_TOOL_IDENTIFIER_PATTERN.test(`${parameter.name}`)) {
          throw new DomainError("temp-tool-invalid", `${where}.name 标识符非法`);
        }
        if (parameter.valueType !== "string" && parameter.valueType !== "number" && parameter.valueType !== "boolean") {
          throw new DomainError("temp-tool-invalid", `${where}.valueType 必须是 string/number/boolean`);
        }
        assertString(parameter.description, `${where}.description`);
        return parameter as TemporaryToolExtraParameter;
      });
      return {
        ...base,
        kind: "extended",
        baseToolName,
        fixedArguments: fixedArguments as Record<string, unknown>,
        argumentRules,
        extraParameters: parsedExtra,
      };
    }
    case "workflow": {
      const steps = (candidate as { steps?: unknown }).steps;
      if (!Array.isArray(steps) || steps.length === 0) {
        throw new DomainError("temp-tool-invalid", "workflow 需要非空 steps 数组");
      }
      const seenStepIdentifiers = new Set<string>();
      const parsedSteps = steps.map((entry, index) => {
        const step = entry as Partial<TemporaryWorkflowStep>;
        const where = `${base.identifier}: steps[${index}]`;
        if (step === null || typeof step !== "object") {
          throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
        }
        assertString(step.identifier, `${where}.identifier`);
        if (!STEP_IDENTIFIER_PATTERN.test(step.identifier!)) {
          throw new DomainError("temp-tool-invalid", `${where}.identifier 非法`);
        }
        if (seenStepIdentifiers.has(step.identifier!)) {
          throw new DomainError("temp-tool-invalid", `${where}.identifier 重复`);
        }
        seenStepIdentifiers.add(step.identifier!);
        assertString(step.toolName, `${where}.toolName`);
        if (step.argumentsTemplate === null || typeof step.argumentsTemplate !== "object" || Array.isArray(step.argumentsTemplate)) {
          throw new DomainError("temp-tool-invalid", `${where}.argumentsTemplate 必须是对象`);
        }
        if (step.onError !== "fail" && step.onError !== "continue") {
          throw new DomainError("temp-tool-invalid", `${where}.onError 必须是 fail/continue`);
        }
        return step as TemporaryWorkflowStep;
      });
      return { ...base, kind: "workflow", steps: parsedSteps };
    }
    case "fallback": {
      const targetToolName = (candidate as { targetToolName?: unknown }).targetToolName;
      assertString(targetToolName, "targetToolName");
      const implementations = (candidate as { implementations?: unknown }).implementations;
      if (!Array.isArray(implementations) || implementations.length < 2 ||
          !implementations.every((entry) => typeof entry === "string" && entry.length > 0)) {
        throw new DomainError("temp-tool-invalid", "fallback 需要至少两个实现名（顺序即兜底顺序）");
      }
      return { ...base, kind: "fallback", targetToolName, implementations: implementations as string[] };
    }
    default:
      throw new DomainError("temp-tool-invalid", `未知临时工具形态: ${String(candidate.kind)}`);
  }
}

/* ──────────────────────────────── Descriptor 生成 ──────────────────────────────── */

interface JsonSchemaObject {
  type?: string;
  properties?: Record<string, unknown>;
  required?: string[];
  [key: string]: unknown;
}

/**
 * 由临时工具定义生成可注册的 ToolDescriptor。
 *
 * - derived/extended：继承基础工具的 category/mutationKind/备份与授权策略
 *   （权限不放大），inputSchema 从基础 schema 派生 —— 移除被 fixedArguments
 *   固定与 forbid-parameter 禁用的参数，加上 extended 的额外参数；
 * - workflow：最保守的 restricted/none 形态，入参 schema 从模板里的
 *   `${param.*}` 引用反推（只声明模型可见的入参）；
 * - fallback 不是可执行工具，返回 null。
 */
export function buildTemporaryToolDescriptor(
  definition: TemporaryToolDefinition,
  baseDescriptor: ToolDescriptor | null,
): ToolDescriptor | null {
  if (definition.kind === "fallback") {
    return null;
  }
  if (definition.kind === "derived" || definition.kind === "extended") {
    if (baseDescriptor === null) {
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${definition.identifier} 的基础工具 ${definition.baseToolName} 无 Descriptor，无法派生`,
      );
    }
    const baseSchema = (baseDescriptor.inputSchema ?? {}) as JsonSchemaObject;
    const hiddenParameters = new Set<string>(Object.keys(definition.fixedArguments));
    for (const rule of definition.argumentRules) {
      if (rule.type === "forbid-parameter") {
        hiddenParameters.add(rule.parameter);
      }
    }
    const properties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(baseSchema.properties ?? {})) {
      if (!hiddenParameters.has(key)) {
        properties[key] = value;
      }
    }
    if (definition.kind === "extended") {
      for (const extra of definition.extraParameters) {
        properties[extra.name] = { type: extra.valueType, description: extra.description };
      }
    }
    const required = (baseSchema.required ?? []).filter((key) => !hiddenParameters.has(key));
    return {
      ...baseDescriptor,
      name: definition.identifier,
      summary: `${definition.summary}（临时工具·派生自 ${definition.baseToolName}）`,
      inputSchema: { ...baseSchema, type: "object", properties, ...(required.length > 0 ? { required } : {}) },
    };
  }
  // workflow：入参 = 模板中引用过的 param.* 集合
  const parameterNames = new Set<string>();
  const collect = (value: unknown): void => {
    if (typeof value === "string") {
      for (const match of value.matchAll(/\$\{param\.([a-zA-Z0-9_]+)\}/g)) {
        parameterNames.add(match[1]!);
      }
    } else if (Array.isArray(value)) {
      value.forEach(collect);
    } else if (value !== null && typeof value === "object") {
      Object.values(value).forEach(collect);
    }
  };
  for (const step of definition.steps) {
    collect(step.argumentsTemplate);
  }
  return {
    name: definition.identifier,
    summary: `${definition.summary}（临时工具·工作流）`,
    category: "restricted",
    mutationKind: "none",
    backupPolicy: "not-required",
    authorizationPolicy: "standard",
    supportedTaskTypes: ["data", "doc", "code"],
    // 工作流步骤可能含副作用，保守声明非幂等
    isIdempotent: false,
    inputSchema: {
      type: "object",
      properties: Object.fromEntries([...parameterNames].map((name) => [name, { type: "string" }])),
    },
  };
}

/* ──────────────────────────────── 执行器 ──────────────────────────────── */

export interface TemporaryToolInnerResult {
  readonly ok: boolean;
  readonly outputText: string;
  readonly errorCode?: string;
}

/** 内层派发端口：接线时必须回走 PolicyWrapper.execute（每个实现各自重新裁决权限）。 */
export type TemporaryToolInnerDispatch = (
  toolName: string,
  argumentsJson: string,
) => Promise<TemporaryToolInnerResult>;

export class TemporaryToolExecutionSet {
  private readonly definitionsByIdentifier = new Map<string, TemporaryToolDefinition>();
  /** targetToolName → 兜底顺序（fallback 定义登记处）。 */
  private readonly fallbackOrdersByTarget = new Map<string, string[]>();

  register(definition: TemporaryToolDefinition): void {
    if (definition.kind === "fallback") {
      this.fallbackOrdersByTarget.set(definition.targetToolName, [...definition.implementations]);
      return;
    }
    if (this.definitionsByIdentifier.has(definition.identifier)) {
      throw new DomainError("temp-tool-invalid", `临时工具重复登记: ${definition.identifier}`);
    }
    this.definitionsByIdentifier.set(definition.identifier, definition);
  }

  get(identifier: string): TemporaryToolDefinition | undefined {
    return this.definitionsByIdentifier.get(identifier);
  }

  listExecutable(): TemporaryToolDefinition[] {
    return [...this.definitionsByIdentifier.values()];
  }

  /** 目标工具名的兜底顺序；无配置返回 null（保持原始单实现行为）。 */
  fallbackOrderFor(toolName: string): string[] | null {
    return this.fallbackOrdersByTarget.get(toolName) ?? null;
  }

  /** 参数规则应用：先 append-extension 补全，再做校验类规则；forbid 规则先于合并执行。 */
  applyArgumentRules(
    definition: Extract<TemporaryToolDefinition, { kind: "derived" | "extended" }>,
    callerArguments: Record<string, unknown>,
  ): Record<string, unknown> {
    const merged: Record<string, unknown> = { ...callerArguments };
    for (const rule of definition.argumentRules) {
      if (rule.type === "append-extension") {
        const value = merged[rule.parameter];
        if (typeof value === "string") {
          /**
           * 只在末段路径**没有任何扩展名**时补全 —— "notes/todo" ⇒ "notes/todo.txt"；
           * "a.md" 已有别的扩展名 ⇒ 不补（交给 require-extension 拒绝），
           * 否则会被加成 "a.md.txt" 而绕过类型校验。
           */
          const lastSegment = value.split(/[\\/]/).pop() ?? value;
          if (!/\.[a-z0-9]+$/i.test(lastSegment)) {
            merged[rule.parameter] = value + rule.extension;
          }
        }
      }
    }
    for (const rule of definition.argumentRules) {
      const value = merged[rule.parameter];
      switch (rule.type) {
        case "require-extension": {
          const text = typeof value === "string" ? value : "";
          if (!rule.extensions.some((extension) => text.toLowerCase().endsWith(extension.toLowerCase()))) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${definition.identifier}: 参数 ${rule.parameter} 必须是 ${rule.extensions.join("/")} 类型（当前: ${text || "缺失"}）`,
            );
          }
          break;
        }
        case "match-pattern":
          if (typeof value !== "string" || !new RegExp(rule.pattern).test(value)) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${definition.identifier}: 参数 ${rule.parameter} 不满足模式 ${rule.pattern}`,
            );
          }
          break;
        case "forbid-parameter":
          if (callerArguments[rule.parameter] !== undefined) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${definition.identifier}: 参数 ${rule.parameter} 由预设固定，调用方不得覆盖`,
            );
          }
          break;
        case "require-parameter":
          if (value === undefined || value === null || value === "") {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${definition.identifier}: 缺少必填参数 ${rule.parameter}`,
            );
          }
          break;
        case "append-extension":
          break;
      }
    }
    // 固定参数最后写入（调用方无法覆盖；forbid 规则只是更明确的报错文案）
    for (const [key, value] of Object.entries(definition.fixedArguments)) {
      merged[key] = value;
    }
    return merged;
  }

  private renderWorkflowTemplate(
    template: unknown,
    parameters: Record<string, unknown>,
    stepOutputs: Record<string, string>,
  ): unknown {
    if (typeof template === "string") {
      const whole = /^\$\{(param\.[a-zA-Z0-9_]+|steps\.[a-z0-9_]+\.output)\}$/.exec(template);
      const resolve = (token: string): string => {
        if (token.startsWith("param.")) {
          const name = token.slice("param.".length);
          if (parameters[name] === undefined) {
            throw new DomainError("temp-tool-rule-violation", `工作流模板引用了未提供的参数: ${name}`);
          }
          return String(parameters[name]);
        }
        const stepIdentifier = token.slice("steps.".length, -".output".length);
        if (stepOutputs[stepIdentifier] === undefined) {
          throw new DomainError("temp-tool-rule-violation", `工作流模板引用了尚无输出的步骤: ${stepIdentifier}`);
        }
        return stepOutputs[stepIdentifier]!;
      };
      if (whole !== null) {
        return resolve(whole[1]!);
      }
      return template.replace(/\$\{(param\.[a-zA-Z0-9_]+|steps\.[a-z0-9_]+\.output)\}/g, (_match, token: string) => resolve(token));
    }
    if (Array.isArray(template)) {
      return template.map((entry) => this.renderWorkflowTemplate(entry, parameters, stepOutputs));
    }
    if (template !== null && typeof template === "object") {
      return Object.fromEntries(
        Object.entries(template as Record<string, unknown>).map(([key, value]) => [
          key,
          this.renderWorkflowTemplate(value, parameters, stepOutputs),
        ]),
      );
    }
    return template;
  }

  /** 执行一个可执行临时工具（derived/extended/workflow；fallback 不是可执行工具）。 */
  async execute(
    identifier: string,
    argumentsJson: string,
    dispatchInner: TemporaryToolInnerDispatch,
  ): Promise<TemporaryToolInnerResult> {
    const definition = this.definitionsByIdentifier.get(identifier);
    if (definition === undefined) {
      throw new DomainError("temp-tool-missing", `临时工具未登记: ${identifier}`);
    }
    const callerArguments = JSON.parse(argumentsJson) as Record<string, unknown>;
    if (definition.kind === "derived" || definition.kind === "extended") {
      let merged = this.applyArgumentRules(definition, callerArguments);
      if (definition.kind === "extended") {
        merged = { ...merged };
        for (const extra of definition.extraParameters) {
          const value = callerArguments[extra.name] ?? extra.default;
          if (extra.mapToParameter !== undefined && value !== undefined) {
            merged[extra.mapToParameter] = value;
          }
          // 额外参数由包装层消费，不透传给基础工具
          delete merged[extra.name];
        }
      }
      return await dispatchInner(definition.baseToolName, JSON.stringify(merged));
    }
    // workflow：逐步模板渲染 + 派发；任一步 fail 且 onError=fail 即中止
    if (definition.kind !== "workflow") {
      // register 已拦截 fallback 登记，此处仅为类型收窄兜底（fail-closed）。
      throw new DomainError("temp-tool-invalid", `临时工具 ${identifier} 形态不可执行: ${definition.kind}`);
    }
    const stepOutputs: Record<string, string> = {};
    const transcript: string[] = [];
    for (const step of definition.steps) {
      const rendered = this.renderWorkflowTemplate(step.argumentsTemplate, callerArguments, stepOutputs);
      const result = await dispatchInner(step.toolName, JSON.stringify(rendered));
      if (!result.ok && step.onError === "fail") {
        throw new DomainError(
          result.errorCode === "temp-tool-rule-violation" ? "temp-tool-rule-violation" : "temp-tool-step-failed",
          `${identifier}: 步骤 ${step.identifier}（${step.toolName}）失败：${result.outputText}`,
        );
      }
      stepOutputs[step.identifier] = result.outputText;
      transcript.push(`[${step.identifier}] ${result.ok ? "✓" : "✗（继续）"} ${result.outputText.slice(0, 200)}`);
    }
    return { ok: true, outputText: transcript.join("\n") };
  }
}

/* ──────────────────────────────── skill 双轨读取 ──────────────────────────────── */

export interface SkillConfiguration {
  readonly skillIdentifier: string;
  /** 提示词轨：SKILL.md 正文（注入上下文）。 */
  readonly promptText: string;
  /** 配置轨：tools.json 里的临时工具定义（已校验）。 */
  readonly temporaryTools: TemporaryToolDefinition[];
}

/**
 * 读取一个 skill 目录的双轨内容。
 * SKILL.md 缺失 ⇒ 提示词轨为空（纯配置 skill 合法）；tools.json 缺失 ⇒ 纯提示词 skill。
 * tools.json 存在但非法 ⇒ 抛错（fail-closed，不静默当空配置）。
 */
export async function loadSkillConfiguration(skillDirectory: string): Promise<SkillConfiguration> {
  const skillIdentifier = path.basename(skillDirectory);
  let promptText = "";
  try {
    promptText = await readFile(path.join(skillDirectory, "SKILL.md"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  let temporaryTools: TemporaryToolDefinition[] = [];
  const toolsFilePath = path.join(skillDirectory, "tools.json");
  let rawTools: string | null = null;
  try {
    rawTools = await readFile(toolsFilePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (rawTools !== null) {
    const parsed = JSON.parse(rawTools) as { temporaryTools?: unknown };
    const list = parsed?.temporaryTools;
    if (!Array.isArray(list)) {
      throw new DomainError("temp-tool-invalid", `${skillIdentifier}/tools.json: 缺 temporaryTools 数组`);
    }
    temporaryTools = list.map((entry) => {
      const definition = parseTemporaryToolDefinition(entry);
      // 来源回填（声明不一致也强制改为实际目录，防止冒名）
      return { ...definition, sourceSkillIdentifier: skillIdentifier };
    });
  }
  return { skillIdentifier, promptText, temporaryTools };
}

/** 扫描 skills 根目录，加载全部 skill 双轨配置；单个 skill 损坏即整体报错（fail-closed）。 */
export async function loadAllSkillConfigurations(skillsRootDirectory: string): Promise<SkillConfiguration[]> {
  let entries: string[];
  try {
    entries = await readdir(skillsRootDirectory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const configurations: SkillConfiguration[] = [];
  for (const entry of entries.sort()) {
    configurations.push(await loadSkillConfiguration(path.join(skillsRootDirectory, entry)));
  }
  return configurations;
}

/** 持久化存储（stateDirectory/temporary-tools）：程序化登记的临时工具（非 skill 来源）。 */
export class TemporaryToolStore {
  private readonly directory: string;

  constructor(options: { stateDirectory: string }) {
    this.directory = path.join(options.stateDirectory, "temporary-tools");
  }

  /** 读取全部已登记定义；损坏文件抛错（fail-closed，不静默跳过）。 */
  async listAll(): Promise<TemporaryToolDefinition[]> {
    let names: string[];
    try {
      names = await readdir(this.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
    const definitions: TemporaryToolDefinition[] = [];
    for (const name of names.sort()) {
      if (!name.endsWith(".json")) continue;
      const filePath = path.join(this.directory, name);
      let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
      try {
        recovery = await readJsonWithBackupRecovery(filePath, filePath + ".bak");
      } catch (error) {
        throw new DomainError(
          "temp-tool-invalid",
          `临时工具登记文件损坏: ${name}（${(error as Error).message}）`,
        );
      }
      if (recovery === null) {
        throw new DomainError("temp-tool-invalid", `临时工具登记文件不可读: ${name}`);
      }
      definitions.push(parseTemporaryToolDefinition(recovery.content));
    }
    return definitions;
  }
}
