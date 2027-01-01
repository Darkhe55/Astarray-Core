/**
 * 临时工具定义：schema 类型、解析器、规范指纹与描述符构建（2026-12-30，从 temporary-tools.ts 拆出）。
 *
 * 定义校验 fail-closed 与指纹判等语义逐字保留；temporary-tools.ts 通过 export * 继续导出本模块全部导出，
 * 既有导入路径不变。
 */
import { DomainError } from "../core/errors.js";
import type { ToolDescriptor } from "../core/types.js";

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

/** fan-in 步骤：与 workflow 步骤同形，但语义是并行合流（全部必须成功）。 */
export interface TemporaryFanInStep {
  readonly identifier: string;
  readonly toolName: string;
  readonly argumentsTemplate: Record<string, unknown>;
}

interface TemporaryToolBase {
  readonly schemaVersion: 1;
  readonly identifier: string;
  readonly displayName: string;
  readonly summary: string;
  readonly sourceSkillIdentifier: string | null;
  /**
   * 代表元别名（META-TOOL-01 分期二期）：同一代表元的别名钥匙。
   * 展示层信息，不参与归约指纹；登记时不得撞任何工具标识/别名。
   */
  readonly aliases?: string[];
  /**
   * 微调活缝（META-TOOL-01 分期三期）：声明哪些参数允许按实际情况微调。
   * 未列出的参数视为固化（frozenRationale 说明固化理由）；活缝是"泛化与
   * 可创新性"的落地口 —— 环境/目标/标准微调时只动活缝参数，不重造工具。
   * 元数据不参与归约指纹（执行语义不变，只是可调性声明不同）。
   */
  readonly tunableParameters?: string[];
  /** 固化理由：说明未列入 tunableParameters 的参数为何不可微调。 */
  readonly frozenRationale?: string;
  /**
   * 适用域声明：工具被设计覆盖的适用范围。漂移探针（分期五期）据此
   * 检测实际入参是否偏离声明域（只记录不拒绝）。
   */
  readonly applicableDomain?: TemporaryToolApplicableDomain;
  /**
   * 规范替代声明（TOOL-GROUP-01，2026-12-13）：本工具按 skill 的工程规范
   * 收编/替代了哪些既有工具。skill 对某 agent 启用期间，被替代工具从该
   * agent 的工具面临时剔除（执行侧拒绝 + 提示词面不出现），避免模型在
   * "裸工具"与"规范后的工具"之间犹豫误选；停用 skill 后自动回退。
   * 元数据不参与归约指纹（执行语义不变，只是工具面治理声明不同）。
   */
  readonly supersededToolNames?: string[];
  /** 输出变换单元（§2.4.4 缺位补齐）：参与归约指纹（改变执行语义）。 */
  readonly outputTransform?: TemporaryToolOutputTransform;
  /** 验证单元：输出后置校验；参与归约指纹。 */
  readonly validators?: TemporaryToolValidator[];
  /** 稳态存储单元：输出落盘/读回注入；参与归约指纹。 */
  readonly stableStore?: TemporaryToolStableStoreBinding;
  /** 触发器单元：执行事件钩子；参与归约指纹。 */
  readonly triggers?: TemporaryToolTrigger[];
  /** 隔离单元：参数白名单/无副作用要求；参与归约指纹。 */
  readonly isolation?: TemporaryToolIsolation;
}

/** 适用域声明（分期三期）：自由文本说明 + 可选的逐参数域约束。 */
export interface TemporaryToolApplicableDomain {
  /** 适用范围的自然语言说明（必填）。 */
  readonly notes: string;
  readonly parameterDomains?: Array<{
    readonly parameter: string;
    /** 允许的取值集合（可选；与 pattern/maxLength 至少给一个）。 */
    readonly allowedValues?: string[];
    /** 取值必须匹配的正则（可选；登记时编译一次，非法即拒）。 */
    readonly pattern?: string;
    /** 字符串最大长度（可选；正整数）。 */
    readonly maxLength?: number;
  }>;
}

/* ──────────────────── 五个可组合单元（§2.4.4 缺位补齐） ──────────────────── */

/**
 * 输出变换单元：内层成功后按**固定顺序**处理输出文本 ——
 * extractPattern（正则抽取）→ pickJsonFields（JSON 字段裁剪）→
 * maxLength（截断并追加省略标记）→ renderTemplate（模板渲染，
 * ${output} 引用变换前输出、${param.参数名} 引用入参）。
 * 至少声明一个子字段；正则登记时编译一次（非法即拒）。
 */
export interface TemporaryToolOutputTransform {
  readonly extractPattern?: string;
  /** extractPattern / pickJsonFields 不适用时的口径（缺省 fail）。 */
  readonly onNoMatch?: "fail" | "keep-original";
  /** 输出按 JSON 对象解析后只保留这些顶层字段。 */
  readonly pickJsonFields?: string[];
  /** 最大输出长度（正整数；超长截断并追加省略标记）。 */
  readonly maxLength?: number;
  readonly renderTemplate?: string;
}

/** 验证单元：对内层输出做后置校验，违反即 fail-closed（调用按失败处理）。 */
export type TemporaryToolValidator =
  | { readonly type: "output-match-pattern"; readonly pattern: string }
  | { readonly type: "output-max-length"; readonly maxLength: number }
  | { readonly type: "output-json-fields"; readonly requiredFields: string[] };

/** 稳态存储单元：输出落盘 / 执行前读回注入参数（软件自有状态目录）。 */
export interface TemporaryToolStableStoreBinding {
  readonly action: "save-output" | "load-into-argument";
  /** 键模板：支持 ${param.参数名}（渲染结果必须匹配键字符集）。 */
  readonly keyTemplate: string;
  /** load-into-argument 必填：读回值注入的参数名。 */
  readonly targetParameter?: string;
  /** 键不存在时：fail（缺省）/ skip（不注入，参数保持原样）。 */
  readonly onMissing?: "fail" | "skip";
}

/**
 * 触发器单元：围绕执行事件触发另一个工具调用（回走完整权限裁决）。
 * 同一事件多个触发器按声明顺序依次触发；after-failure 的触发器失败
 * 不掩盖原错误（onError=fail 时合并进原错误信息抛出）。
 *
 * 时序联动（2026-12-14）：on-schedule / on-event 不在 execute 管线内
 * 触发，由 TemporaryToolTriggerScheduler 驱动 —— 它们没有调用方上下文：
 * 参数模板只允许 ${event} / ${event.字段}（on-schedule 禁止任何模板引用），
 * 失败只能进观测口；onError=fail 的触发器首次失败即停用（不静默重试坏触发器），
 * onError=ignore 的失败记录后继续照常触发。
 */
/**
 * 时序触发结果的投递声明（2026-12-14，气泡内容规范 P2/P3）：
 * 仅限 on-schedule / on-event（它们没有调用方上下文，结果默认静默丢弃）——
 * - mode="user"：成功结果原文写给用户（项目会话气泡，带来源小标）；
 *   对应「agent 写好的脚本按监控情况自动填充气泡」的许可路径。
 * - mode="agent"：成功结果回灌一个 agent 回合（经 agent 可见并处理后再决定是否汇报）。
 * 两种模式都必须绑定 projectIdentifier（监控消息落到哪个项目）。
 * 失败一律是软件端告警（待处理中心），不走 delivery —— delivery 只分类成功结果。
 */
export interface TemporaryToolTriggerDelivery {
  readonly mode: "user" | "agent";
  readonly projectIdentifier: string;
  /** 来源标注（「来自监控：…」）；缺省回退为来源工具标识。 */
  readonly label?: string;
  /** mode="agent" 可选：指定接收的 agent 实例；缺省由装配层解析（项目主 Agent）。 */
  readonly agentInstanceId?: string;
}

export interface TemporaryToolTrigger {
  readonly event:
    | "before-execute"
    | "after-success"
    | "after-failure"
    | "on-schedule"
    | "on-event";
  readonly toolName: string;
  /** 模板同 workflow：${param.参数名} 与 ${output}（after-* 可引用输出/错误文本）。 */
  readonly argumentsTemplate: Record<string, unknown>;
  readonly onError: "fail" | "ignore";
  /** after-success/after-failure 可选：输出/错误文本匹配该正则才触发。 */
  readonly conditionPattern?: string;
  /** on-schedule 必填：固定间隔毫秒（正整数）。 */
  readonly intervalMilliseconds?: number;
  /** on-schedule 可选：调度器启动后立即触发一次（不等首个间隔）。 */
  readonly immediate?: boolean;
  /** on-event 必填：宿主机装配的事件源标识。 */
  readonly eventSource?: string;
  /** 仅 on-schedule / on-event：成功结果的投递声明（缺省 = 静默）。 */
  readonly delivery?: TemporaryToolTriggerDelivery;
}

/** 隔离单元：执行边界声明（fail-closed 强制执行）。 */
export interface TemporaryToolIsolation {
  /** 执行前丢弃白名单外的调用参数（参数卫生，防余量参数污染内层调用）。 */
  readonly parameterAllowlist?: string[];
  /** 内层结果必须声明无副作用，否则本次调用 fail-closed。 */
  readonly requireSideEffectFree?: boolean;
  /**
   * 网络隔离：声明后每次内层派发（含触发器）先经网络分类端口判定，
   * 目标被分类为网络访问即 fail-closed 拒绝。登记不判（内层目标可能后注册），
   * 执行时逐次判定才是真正的边界。
   */
  readonly networkForbidden?: boolean;
  /**
   * 工作区副本隔离：声明的路径参数（非空字符串）在执行前复制进隔离区，
   * 内层只读写副本、原件不动；mergeBack=never（缺省）执行后丢弃副本，
   * mergeBack=on-success 仅在内层成功时回写原件；任何失败一律丢弃副本。
   * 副本区内层工具能否寻址取决于该工具自身的路径纪律（如只接受相对
   * 文件名的工具无法寻址绝对副本路径 ⇒ fail-closed 在内层）。
   */
  readonly workspaceCopy?: {
    readonly pathParameters: string[];
    readonly mergeBack?: "never" | "on-success";
  };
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
        readonly kind: "branch";
        /** 条件参数：按该参数的字符串值选择目标工具（值即分支键）。 */
        readonly conditionParameter: string;
        /** 分支键 → 目标工具名（目标可以是基础工具或其他临时工具）。 */
        readonly branches: Record<string, string>;
        /** 未命中分支键时的兜底目标；缺省 ⇒ 未命中即 rule-violation。 */
        readonly defaultToolName?: string;
      }
    | {
        readonly kind: "fanin";
        /** 并行合流：全部步骤成功才成功，输出按声明顺序合并。 */
        readonly steps: TemporaryFanInStep[];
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
/** 参数名模式：工具参数多为 camelCase（如 filePath），与工具标识的小写命名区分开。 */
const PARAMETER_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/;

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

/** 输出变换单元解析（fail-closed：至少一个子字段；正则登记时编译）。 */
function parseOutputTransform(raw: unknown, owner: string): TemporaryToolOutputTransform | undefined {
  if (raw === undefined) return undefined;
  const where = `${owner}: outputTransform`;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
  }
  const candidate = raw as Partial<TemporaryToolOutputTransform>;
  let extractPattern: string | undefined;
  if (candidate.extractPattern !== undefined) {
    assertString(candidate.extractPattern, `${where}.extractPattern`);
    new RegExp(candidate.extractPattern);
    extractPattern = candidate.extractPattern;
  }
  const onNoMatch = candidate.onNoMatch;
  if (onNoMatch !== undefined && onNoMatch !== "fail" && onNoMatch !== "keep-original") {
    throw new DomainError("temp-tool-invalid", `${where}.onNoMatch 必须是 fail/keep-original`);
  }
  let pickJsonFields: string[] | undefined;
  if (candidate.pickJsonFields !== undefined) {
    if (!Array.isArray(candidate.pickJsonFields) || candidate.pickJsonFields.length === 0 ||
        !candidate.pickJsonFields.every((field) => typeof field === "string" && field.length > 0)) {
      throw new DomainError("temp-tool-invalid", `${where}.pickJsonFields 必须是非空字符串数组`);
    }
    pickJsonFields = candidate.pickJsonFields as string[];
  }
  let maxLength: number | undefined;
  if (candidate.maxLength !== undefined) {
    if (typeof candidate.maxLength !== "number" ||
        !Number.isInteger(candidate.maxLength) || candidate.maxLength <= 0) {
      throw new DomainError("temp-tool-invalid", `${where}.maxLength 必须是正整数`);
    }
    maxLength = candidate.maxLength;
  }
  let renderTemplate: string | undefined;
  if (candidate.renderTemplate !== undefined) {
    assertString(candidate.renderTemplate, `${where}.renderTemplate`);
    renderTemplate = candidate.renderTemplate;
  }
  if (extractPattern === undefined && pickJsonFields === undefined &&
      maxLength === undefined && renderTemplate === undefined) {
    throw new DomainError(
      "temp-tool-invalid",
      `${where} 至少声明一个子字段（extractPattern/pickJsonFields/maxLength/renderTemplate）`,
    );
  }
  return {
    ...(extractPattern === undefined ? {} : { extractPattern }),
    ...(onNoMatch === undefined ? {} : { onNoMatch }),
    ...(pickJsonFields === undefined ? {} : { pickJsonFields }),
    ...(maxLength === undefined ? {} : { maxLength }),
    ...(renderTemplate === undefined ? {} : { renderTemplate }),
  };
}

/** 验证单元解析（fail-closed：未知类型即拒；正则登记时编译）。 */
function parseValidators(raw: unknown, owner: string): TemporaryToolValidator[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new DomainError("temp-tool-invalid", `${owner}: validators 必须是非空数组（或缺省）`);
  }
  return raw.map((entry, index) => {
    const where = `${owner}: validators[${index}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
    }
    const validator = entry as { type?: unknown; pattern?: unknown; maxLength?: unknown; requiredFields?: unknown };
    switch (validator.type) {
      case "output-match-pattern":
        assertString(validator.pattern, `${where}.pattern`);
        new RegExp(validator.pattern as string);
        return { type: "output-match-pattern", pattern: validator.pattern as string };
      case "output-max-length":
        if (typeof validator.maxLength !== "number" ||
            !Number.isInteger(validator.maxLength) || validator.maxLength <= 0) {
          throw new DomainError("temp-tool-invalid", `${where}.maxLength 必须是正整数`);
        }
        return { type: "output-max-length", maxLength: validator.maxLength };
      case "output-json-fields":
        if (!Array.isArray(validator.requiredFields) || validator.requiredFields.length === 0 ||
            !validator.requiredFields.every((field) => typeof field === "string" && field.length > 0)) {
          throw new DomainError("temp-tool-invalid", `${where}.requiredFields 必须是非空字符串数组`);
        }
        return { type: "output-json-fields", requiredFields: validator.requiredFields as string[] };
      default:
        throw new DomainError("temp-tool-invalid", `${where} 未知验证类型: ${String(validator.type)}`);
    }
  });
}

/** 稳态存储单元解析（fail-closed：load 必须声明注入目标参数）。 */
function parseStableStoreBinding(
  raw: unknown,
  owner: string,
): TemporaryToolStableStoreBinding | undefined {
  if (raw === undefined) return undefined;
  const where = `${owner}: stableStore`;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
  }
  const candidate = raw as Partial<TemporaryToolStableStoreBinding>;
  if (candidate.action !== "save-output" && candidate.action !== "load-into-argument") {
    throw new DomainError("temp-tool-invalid", `${where}.action 必须是 save-output/load-into-argument`);
  }
  assertString(candidate.keyTemplate, `${where}.keyTemplate`);
  let targetParameter: string | undefined;
  if (candidate.targetParameter !== undefined) {
    assertString(candidate.targetParameter, `${where}.targetParameter`);
    if (!PARAMETER_NAME_PATTERN.test(candidate.targetParameter)) {
      throw new DomainError("temp-tool-invalid", `${where}.targetParameter 标识符非法`);
    }
    targetParameter = candidate.targetParameter;
  }
  if (candidate.action === "load-into-argument" && targetParameter === undefined) {
    throw new DomainError("temp-tool-invalid", `${where}.targetParameter 在 load-into-argument 时必填`);
  }
  const onMissing = candidate.onMissing;
  if (onMissing !== undefined && onMissing !== "fail" && onMissing !== "skip") {
    throw new DomainError("temp-tool-invalid", `${where}.onMissing 必须是 fail/skip`);
  }
  return {
    action: candidate.action,
    keyTemplate: candidate.keyTemplate,
    ...(targetParameter === undefined ? {} : { targetParameter }),
    ...(onMissing === undefined ? {} : { onMissing }),
  };
}

/** 事件源标识模式（宿主机装配的事件流名；小写开头，允许分层分隔符）。 */
const EVENT_SOURCE_IDENTIFIER_PATTERN = /^[a-z][a-z0-9_.:-]{0,63}$/;

/**
 * 时序触发器参数模板的令牌校验（登记时 fail-closed）：
 * on-schedule 没有任何调用上下文 ⇒ 禁止一切 ${} 引用；
 * on-event 只允许 ${event} 与 ${event.字段}（载荷顶层字段）；
 * 执行期事件（before/after-*）禁止 ${event*}（永远不会被替换，静默字面量是隐患）。
 */
function assertTriggerTemplateTokens(
  template: unknown,
  event: TemporaryToolTrigger["event"],
  where: string,
): void {
  const text = JSON.stringify(template) ?? "";
  for (const match of text.matchAll(/\$\{([^}]*)\}/g)) {
    const token = match[1] ?? "";
    if (event === "on-schedule") {
      throw new DomainError(
        "temp-tool-invalid",
        `${where}.argumentsTemplate 不允许模板引用 \${${token}}（on-schedule 无调用上下文）`,
      );
    }
    if (event === "on-event") {
      if (token !== "event" && !/^event\.[a-zA-Z0-9_]+$/.test(token)) {
        throw new DomainError(
          "temp-tool-invalid",
          `${where}.argumentsTemplate 只允许 \${event} / \${event.字段}，收到 \${${token}}`,
        );
      }
      continue;
    }
    if (token === "event" || token.startsWith("event.")) {
      throw new DomainError(
        "temp-tool-invalid",
        `${where}.argumentsTemplate 的 \${${token}} 只允许挂在 on-event 触发器上`,
      );
    }
  }
}

/** 触发器单元解析（fail-closed：条件正则只允许挂在 after-* 事件上；时序字段按事件类型互斥）。 */
function parseTriggers(raw: unknown, owner: string): TemporaryToolTrigger[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new DomainError("temp-tool-invalid", `${owner}: triggers 必须是非空数组（或缺省）`);
  }
  return raw.map((entry, index) => {
    const where = `${owner}: triggers[${index}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
    }
    const trigger = entry as Partial<TemporaryToolTrigger>;
    const event = trigger.event;
    if (event !== "before-execute" && event !== "after-success" &&
        event !== "after-failure" && event !== "on-schedule" && event !== "on-event") {
      throw new DomainError(
        "temp-tool-invalid",
        `${where}.event 必须是 before-execute/after-success/after-failure/on-schedule/on-event`,
      );
    }
    assertString(trigger.toolName, `${where}.toolName`);
    if (trigger.argumentsTemplate === null || typeof trigger.argumentsTemplate !== "object" ||
        Array.isArray(trigger.argumentsTemplate)) {
      throw new DomainError("temp-tool-invalid", `${where}.argumentsTemplate 必须是对象`);
    }
    if (trigger.onError !== "fail" && trigger.onError !== "ignore") {
      throw new DomainError("temp-tool-invalid", `${where}.onError 必须是 fail/ignore`);
    }
    let conditionPattern: string | undefined;
    if (trigger.conditionPattern !== undefined) {
      assertString(trigger.conditionPattern, `${where}.conditionPattern`);
      new RegExp(trigger.conditionPattern);
      if (event === "before-execute" || event === "on-schedule" || event === "on-event") {
        throw new DomainError("temp-tool-invalid", `${where}.conditionPattern 只允许挂在 after-* 事件`);
      }
      conditionPattern = trigger.conditionPattern;
    }
    const isScheduled = event === "on-schedule";
    const isEventDriven = event === "on-event";
    let intervalMilliseconds: number | undefined;
    let immediate: boolean | undefined;
    let eventSource: string | undefined;
    if (isScheduled) {
      if (typeof trigger.intervalMilliseconds !== "number" ||
          !Number.isInteger(trigger.intervalMilliseconds) || trigger.intervalMilliseconds <= 0) {
        throw new DomainError(
          "temp-tool-invalid",
          `${where}.intervalMilliseconds 在 on-schedule 时必填且必须是正整数`,
        );
      }
      intervalMilliseconds = trigger.intervalMilliseconds;
      if (trigger.immediate !== undefined) {
        if (typeof trigger.immediate !== "boolean") {
          throw new DomainError("temp-tool-invalid", `${where}.immediate 必须是布尔值`);
        }
        immediate = trigger.immediate;
      }
    } else if (trigger.intervalMilliseconds !== undefined || trigger.immediate !== undefined) {
      throw new DomainError(
        "temp-tool-invalid",
        `${where}.intervalMilliseconds/immediate 只允许挂在 on-schedule 触发器上`,
      );
    }
    if (isEventDriven) {
      assertString(trigger.eventSource, `${where}.eventSource`);
      if (!EVENT_SOURCE_IDENTIFIER_PATTERN.test(trigger.eventSource!)) {
        throw new DomainError("temp-tool-invalid", `${where}.eventSource 标识非法`);
      }
      eventSource = trigger.eventSource;
    } else if (trigger.eventSource !== undefined) {
      throw new DomainError(
        "temp-tool-invalid",
        `${where}.eventSource 只允许挂在 on-event 触发器上`,
      );
    }
    let delivery: TemporaryToolTriggerDelivery | undefined;
    if (trigger.delivery !== undefined) {
      if (!isScheduled && !isEventDriven) {
        throw new DomainError(
          "temp-tool-invalid",
          `${where}.delivery 只允许挂在 on-schedule/on-event 触发器上（执行管线内的触发器有调用方上下文）`,
        );
      }
      const candidate = trigger.delivery as Partial<TemporaryToolTriggerDelivery>;
      if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) {
        throw new DomainError("temp-tool-invalid", `${where}.delivery 必须是对象`);
      }
      if (candidate.mode !== "user" && candidate.mode !== "agent") {
        throw new DomainError("temp-tool-invalid", `${where}.delivery.mode 必须是 user/agent`);
      }
      if (typeof candidate.projectIdentifier !== "string" || candidate.projectIdentifier.trim() === "") {
        throw new DomainError(
          "temp-tool-invalid",
          `${where}.delivery.projectIdentifier 必填（监控消息必须绑定项目）`,
        );
      }
      let label: string | undefined;
      if (candidate.label !== undefined) {
        assertString(candidate.label, `${where}.delivery.label`);
        label = candidate.label;
      }
      let agentInstanceId: string | undefined;
      if (candidate.agentInstanceId !== undefined) {
        if (candidate.mode !== "agent") {
          throw new DomainError(
            "temp-tool-invalid",
            `${where}.delivery.agentInstanceId 只在 mode=agent 时有意义`,
          );
        }
        assertString(candidate.agentInstanceId, `${where}.delivery.agentInstanceId`);
        agentInstanceId = candidate.agentInstanceId;
      }
      delivery = {
        mode: candidate.mode,
        projectIdentifier: candidate.projectIdentifier,
        ...(label === undefined ? {} : { label }),
        ...(agentInstanceId === undefined ? {} : { agentInstanceId }),
      };
    }
    assertTriggerTemplateTokens(trigger.argumentsTemplate, event, where);
    return {
      event,
      toolName: trigger.toolName,
      argumentsTemplate: trigger.argumentsTemplate as Record<string, unknown>,
      onError: trigger.onError,
      ...(conditionPattern === undefined ? {} : { conditionPattern }),
      ...(intervalMilliseconds === undefined ? {} : { intervalMilliseconds }),
      ...(immediate === undefined ? {} : { immediate }),
      ...(eventSource === undefined ? {} : { eventSource }),
      ...(delivery === undefined ? {} : { delivery }),
    };
  });
}

/** 隔离单元解析（fail-closed：至少一个子字段；白名单元素去重）。 */
function parseIsolation(raw: unknown, owner: string): TemporaryToolIsolation | undefined {
  if (raw === undefined) return undefined;
  const where = `${owner}: isolation`;
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
  }
  const candidate = raw as Partial<TemporaryToolIsolation>;
  let parameterAllowlist: string[] | undefined;
  if (candidate.parameterAllowlist !== undefined) {
    if (!Array.isArray(candidate.parameterAllowlist) || candidate.parameterAllowlist.length === 0) {
      throw new DomainError("temp-tool-invalid", `${where}.parameterAllowlist 必须是非空字符串数组`);
    }
    const seen = new Set<string>();
    for (const parameter of candidate.parameterAllowlist) {
      if (typeof parameter !== "string" || !PARAMETER_NAME_PATTERN.test(parameter)) {
        throw new DomainError("temp-tool-invalid", `${where}.parameterAllowlist 元素非法: ${String(parameter)}`);
      }
      if (seen.has(parameter)) {
        throw new DomainError("temp-tool-invalid", `${where}.parameterAllowlist 内重复: ${parameter}`);
      }
      seen.add(parameter);
    }
    parameterAllowlist = candidate.parameterAllowlist as string[];
  }
  const requireSideEffectFree = candidate.requireSideEffectFree;
  if (requireSideEffectFree !== undefined && typeof requireSideEffectFree !== "boolean") {
    throw new DomainError("temp-tool-invalid", `${where}.requireSideEffectFree 必须是布尔值`);
  }
  const networkForbidden = candidate.networkForbidden;
  if (networkForbidden !== undefined && typeof networkForbidden !== "boolean") {
    throw new DomainError("temp-tool-invalid", `${where}.networkForbidden 必须是布尔值`);
  }
  let workspaceCopy: TemporaryToolIsolation["workspaceCopy"];
  if (candidate.workspaceCopy !== undefined) {
    const rawCopy = candidate.workspaceCopy;
    if (rawCopy === null || typeof rawCopy !== "object" || Array.isArray(rawCopy)) {
      throw new DomainError("temp-tool-invalid", `${where}.workspaceCopy 必须是对象`);
    }
    if (!Array.isArray(rawCopy.pathParameters) || rawCopy.pathParameters.length === 0) {
      throw new DomainError(
        "temp-tool-invalid",
        `${where}.workspaceCopy.pathParameters 必须是非空字符串数组`,
      );
    }
    const seenPaths = new Set<string>();
    for (const parameter of rawCopy.pathParameters) {
      if (typeof parameter !== "string" || !PARAMETER_NAME_PATTERN.test(parameter)) {
        throw new DomainError(
          "temp-tool-invalid",
          `${where}.workspaceCopy.pathParameters 元素非法: ${String(parameter)}`,
        );
      }
      if (seenPaths.has(parameter)) {
        throw new DomainError(
          "temp-tool-invalid",
          `${where}.workspaceCopy.pathParameters 内重复: ${parameter}`,
        );
      }
      seenPaths.add(parameter);
    }
    if (rawCopy.mergeBack !== undefined && rawCopy.mergeBack !== "never" &&
        rawCopy.mergeBack !== "on-success") {
      throw new DomainError(
        "temp-tool-invalid",
        `${where}.workspaceCopy.mergeBack 必须是 never/on-success`,
      );
    }
    workspaceCopy = {
      pathParameters: rawCopy.pathParameters as string[],
      ...(rawCopy.mergeBack === undefined ? {} : { mergeBack: rawCopy.mergeBack }),
    };
  }
  if (parameterAllowlist === undefined && requireSideEffectFree === undefined &&
      networkForbidden === undefined && workspaceCopy === undefined) {
    throw new DomainError(
      "temp-tool-invalid",
      `${where} 至少声明一个子字段（parameterAllowlist/requireSideEffectFree/networkForbidden/workspaceCopy）`,
    );
  }
  return {
    ...(parameterAllowlist === undefined ? {} : { parameterAllowlist }),
    ...(requireSideEffectFree === undefined ? {} : { requireSideEffectFree }),
    ...(networkForbidden === undefined ? {} : { networkForbidden }),
    ...(workspaceCopy === undefined ? {} : { workspaceCopy }),
  };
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
  const rawAliases = (candidate as { aliases?: unknown }).aliases;
  let aliases: string[] | undefined;
  if (rawAliases !== undefined) {
    if (!Array.isArray(rawAliases) || rawAliases.length === 0) {
      throw new DomainError("temp-tool-invalid", "aliases 必须是非空字符串数组（或缺省）");
    }
    const seenAliases = new Set<string>();
    for (const aliasEntry of rawAliases) {
      if (typeof aliasEntry !== "string" || !TEMPORARY_TOOL_IDENTIFIER_PATTERN.test(aliasEntry)) {
        throw new DomainError(
          "temp-tool-invalid",
          `aliases 元素必须是小写字母开头的标识符: ${String(aliasEntry)}`,
        );
      }
      if (aliasEntry === candidate.identifier) {
        throw new DomainError("temp-tool-invalid", "别名不得与自身 identifier 相同");
      }
      if (seenAliases.has(aliasEntry)) {
        throw new DomainError("temp-tool-invalid", `aliases 内重复: ${aliasEntry}`);
      }
      seenAliases.add(aliasEntry);
    }
    aliases = rawAliases as string[];
  }
  const rawSuperseded = (candidate as { supersededToolNames?: unknown }).supersededToolNames;
  let supersededToolNames: string[] | undefined;
  if (rawSuperseded !== undefined) {
    if (!Array.isArray(rawSuperseded) || rawSuperseded.length === 0) {
      throw new DomainError("temp-tool-invalid", "supersededToolNames 必须是非空字符串数组（或缺省）");
    }
    const seenSuperseded = new Set<string>();
    for (const supersededEntry of rawSuperseded) {
      // 工具名允许 camelCase（如 readFile），与参数名同形
      if (typeof supersededEntry !== "string" || !PARAMETER_NAME_PATTERN.test(supersededEntry)) {
        throw new DomainError(
          "temp-tool-invalid",
          `supersededToolNames 元素必须是合法工具名: ${String(supersededEntry)}`,
        );
      }
      if (supersededEntry === candidate.identifier) {
        throw new DomainError("temp-tool-invalid", "工具不得声明替代自身");
      }
      if (seenSuperseded.has(supersededEntry)) {
        throw new DomainError("temp-tool-invalid", `supersededToolNames 内重复: ${supersededEntry}`);
      }
      seenSuperseded.add(supersededEntry);
    }
    supersededToolNames = rawSuperseded as string[];
  }
  const rawTunable = (candidate as { tunableParameters?: unknown }).tunableParameters;
  let tunableParameters: string[] | undefined;
  if (rawTunable !== undefined) {
    if (!Array.isArray(rawTunable) || rawTunable.length === 0) {
      throw new DomainError("temp-tool-invalid", "tunableParameters 必须是非空字符串数组（或缺省）");
    }
    const seenTunable = new Set<string>();
    for (const tunableEntry of rawTunable) {
      if (typeof tunableEntry !== "string" || !PARAMETER_NAME_PATTERN.test(tunableEntry)) {
        throw new DomainError(
          "temp-tool-invalid",
          `tunableParameters 元素必须是合法标识符: ${String(tunableEntry)}`,
        );
      }
      if (seenTunable.has(tunableEntry)) {
        throw new DomainError("temp-tool-invalid", `tunableParameters 内重复: ${tunableEntry}`);
      }
      seenTunable.add(tunableEntry);
    }
    tunableParameters = rawTunable as string[];
  }
  const rawFrozenRationale = (candidate as { frozenRationale?: unknown }).frozenRationale;
  if (rawFrozenRationale !== undefined &&
      (typeof rawFrozenRationale !== "string" || rawFrozenRationale.length === 0)) {
    throw new DomainError("temp-tool-invalid", "frozenRationale 必须是非空字符串（或缺省）");
  }
  const rawDomain = (candidate as { applicableDomain?: unknown }).applicableDomain;
  let applicableDomain: TemporaryToolApplicableDomain | undefined;
  if (rawDomain !== undefined) {
    if (rawDomain === null || typeof rawDomain !== "object" || Array.isArray(rawDomain)) {
      throw new DomainError("temp-tool-invalid", "applicableDomain 必须是对象");
    }
    const domainCandidate = rawDomain as Partial<TemporaryToolApplicableDomain>;
    assertString(domainCandidate.notes, "applicableDomain.notes");
    const rawParameterDomains = domainCandidate.parameterDomains;
    let parameterDomains: TemporaryToolApplicableDomain["parameterDomains"];
    if (rawParameterDomains !== undefined) {
      if (!Array.isArray(rawParameterDomains) || rawParameterDomains.length === 0) {
        throw new DomainError("temp-tool-invalid", "applicableDomain.parameterDomains 必须是非空数组（或缺省）");
      }
      const seenDomainParameters = new Set<string>();
      parameterDomains = rawParameterDomains.map((entry, index) => {
        const where = `applicableDomain.parameterDomains[${index}]`;
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
          throw new DomainError("temp-tool-invalid", `${where} 必须是对象`);
        }
        const domainEntry = entry as {
          parameter?: unknown; allowedValues?: unknown; pattern?: unknown; maxLength?: unknown;
        };
        assertString(domainEntry.parameter, `${where}.parameter`);
        if (!PARAMETER_NAME_PATTERN.test(domainEntry.parameter!)) {
          throw new DomainError("temp-tool-invalid", `${where}.parameter 标识符非法`);
        }
        if (seenDomainParameters.has(domainEntry.parameter!)) {
          throw new DomainError("temp-tool-invalid", `${where}.parameter 重复`);
        }
        seenDomainParameters.add(domainEntry.parameter!);
        let allowedValues: string[] | undefined;
        if (domainEntry.allowedValues !== undefined) {
          if (!Array.isArray(domainEntry.allowedValues) || domainEntry.allowedValues.length === 0 ||
              !domainEntry.allowedValues.every((value) => typeof value === "string")) {
            throw new DomainError("temp-tool-invalid", `${where}.allowedValues 必须是非空字符串数组`);
          }
          allowedValues = domainEntry.allowedValues as string[];
        }
        let pattern: string | undefined;
        if (domainEntry.pattern !== undefined) {
          assertString(domainEntry.pattern, `${where}.pattern`);
          // 正则先编译一次，非法模式在登记时即拒（fail-closed）
          new RegExp(domainEntry.pattern!);
          pattern = domainEntry.pattern!;
        }
        let maxLength: number | undefined;
        if (domainEntry.maxLength !== undefined) {
          if (typeof domainEntry.maxLength !== "number" ||
              !Number.isInteger(domainEntry.maxLength) || domainEntry.maxLength <= 0) {
            throw new DomainError("temp-tool-invalid", `${where}.maxLength 必须是正整数`);
          }
          maxLength = domainEntry.maxLength;
        }
        if (allowedValues === undefined && pattern === undefined && maxLength === undefined) {
          throw new DomainError(
            "temp-tool-invalid",
            `${where} 至少声明一个约束（allowedValues/pattern/maxLength）`,
          );
        }
        return {
          parameter: domainEntry.parameter!,
          ...(allowedValues === undefined ? {} : { allowedValues }),
          ...(pattern === undefined ? {} : { pattern }),
          ...(maxLength === undefined ? {} : { maxLength }),
        };
      });
    }
    applicableDomain = {
      notes: domainCandidate.notes!,
      ...(parameterDomains === undefined ? {} : { parameterDomains }),
    };
  }
  const outputTransform = parseOutputTransform(
    (candidate as { outputTransform?: unknown }).outputTransform,
    candidate.identifier!,
  );
  const validators = parseValidators(
    (candidate as { validators?: unknown }).validators,
    candidate.identifier!,
  );
  const stableStore = parseStableStoreBinding(
    (candidate as { stableStore?: unknown }).stableStore,
    candidate.identifier!,
  );
  const triggers = parseTriggers(
    (candidate as { triggers?: unknown }).triggers,
    candidate.identifier!,
  );
  const isolation = parseIsolation(
    (candidate as { isolation?: unknown }).isolation,
    candidate.identifier!,
  );
  const base = {
    schemaVersion: 1 as const,
    identifier: candidate.identifier!,
    displayName: candidate.displayName!,
    summary: candidate.summary!,
    sourceSkillIdentifier: candidate.sourceSkillIdentifier ?? null,
    ...(aliases === undefined ? {} : { aliases }),
    ...(supersededToolNames === undefined ? {} : { supersededToolNames }),
    ...(tunableParameters === undefined ? {} : { tunableParameters }),
    ...(rawFrozenRationale === undefined ? {} : { frozenRationale: rawFrozenRationale as string }),
    ...(applicableDomain === undefined ? {} : { applicableDomain }),
    ...(outputTransform === undefined ? {} : { outputTransform }),
    ...(validators === undefined ? {} : { validators }),
    ...(stableStore === undefined ? {} : { stableStore }),
    ...(triggers === undefined ? {} : { triggers }),
    ...(isolation === undefined ? {} : { isolation }),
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
    case "branch": {
      const conditionParameter = (candidate as { conditionParameter?: unknown }).conditionParameter;
      assertString(conditionParameter, "conditionParameter");
      if (!TEMPORARY_TOOL_IDENTIFIER_PATTERN.test(conditionParameter)) {
        throw new DomainError("temp-tool-invalid", "conditionParameter 标识符非法");
      }
      const branches = (candidate as { branches?: unknown }).branches;
      if (branches === null || typeof branches !== "object" || Array.isArray(branches) ||
          Object.keys(branches as Record<string, unknown>).length === 0) {
        throw new DomainError("temp-tool-invalid", "branch 需要非空 branches 对象（分支键 → 目标工具名）");
      }
      for (const [branchKey, target] of Object.entries(branches as Record<string, unknown>)) {
        if (branchKey.length === 0 || branchKey.length > 64) {
          throw new DomainError("temp-tool-invalid", `分支键非法: ${branchKey}`);
        }
        if (typeof target !== "string" || target.length === 0) {
          throw new DomainError("temp-tool-invalid", `分支 ${branchKey} 的目标工具名非法`);
        }
      }
      const defaultToolName = (candidate as { defaultToolName?: unknown }).defaultToolName;
      if (defaultToolName !== undefined &&
          (typeof defaultToolName !== "string" || defaultToolName.length === 0)) {
        throw new DomainError("temp-tool-invalid", "defaultToolName 必须是非空字符串（或缺省）");
      }
      return {
        ...base,
        kind: "branch",
        conditionParameter,
        branches: branches as Record<string, string>,
        ...(defaultToolName === undefined ? {} : { defaultToolName: defaultToolName as string }),
      };
    }
    case "fanin": {
      const steps = (candidate as { steps?: unknown }).steps;
      if (!Array.isArray(steps) || steps.length === 0) {
        throw new DomainError("temp-tool-invalid", "fanin 需要非空 steps 数组");
      }
      const seenStepIdentifiers = new Set<string>();
      const parsedSteps = steps.map((entry, index) => {
        const step = entry as Partial<TemporaryFanInStep>;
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
        return step as TemporaryFanInStep;
      });
      return { ...base, kind: "fanin", steps: parsedSteps };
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

/* ──────────────────────────────── 归约：组合式的规范指纹 ──────────────────────────────── */

/**
 * 递归稳定序列化（键排序、忽略空白差异），等价组合式产出同一串。
 * 这是格代数里"幂等/吸收"律的落地：形态不同语义相同的组合式归约到同一节点。
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([keyA], [keyB]) => (keyA < keyB ? -1 : 1));
  return `{${entries
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`)
    .join(",")}}`;
}

/**
 * 临时工具的归约指纹：只含语义字段（displayName/summary/来源标识不参与），
 * 无序集合（参数规则、额外参数）排序后纳入，有序语义（workflow 步骤序、
 * fallback 兜底序）保持原序。两定义指纹相同 ⇒ 同一等价类。
 */
/**
 * 五个可组合单元的指纹段：validators 为无序集合（排序纳入）；
 * triggers 顺序即触发顺序（保序）；其余对象稳定序列化。
 */
function unitsFingerprint(definition: TemporaryToolDefinition): string {
  const parts: string[] = [];
  if (definition.outputTransform !== undefined) {
    parts.push(`transform=${stableStringify(definition.outputTransform)}`);
  }
  if (definition.validators !== undefined) {
    parts.push(
      `validators=${definition.validators.map((validator) => stableStringify(validator)).sort().join("&")}`,
    );
  }
  if (definition.stableStore !== undefined) {
    parts.push(`store=${stableStringify(definition.stableStore)}`);
  }
  if (definition.triggers !== undefined) {
    parts.push(
      `triggers=${definition.triggers.map((trigger) => stableStringify(trigger)).join("&")}`,
    );
  }
  if (definition.isolation !== undefined) {
    parts.push(`isolation=${stableStringify(definition.isolation)}`);
  }
  return parts.join("|");
}

export function canonicalTemporaryToolFingerprint(definition: TemporaryToolDefinition): string {
  const units = unitsFingerprint(definition);
  const suffix = units.length === 0 ? "" : `|${units}`;
  switch (definition.kind) {
    case "derived": {
      const rules = definition.argumentRules.map((rule) => stableStringify(rule)).sort();
      return `derived|${definition.baseToolName}|${stableStringify(definition.fixedArguments)}|${rules.join("&")}${suffix}`;
    }
    case "extended": {
      const rules = definition.argumentRules.map((rule) => stableStringify(rule)).sort();
      const extras = definition.extraParameters
        .map((extra) =>
          stableStringify({
            name: extra.name,
            valueType: extra.valueType,
            mapToParameter: extra.mapToParameter ?? null,
            default: extra.default ?? null,
          }))
        .sort();
      return `extended|${definition.baseToolName}|${stableStringify(definition.fixedArguments)}|${rules.join("&")}|${extras.join("&")}${suffix}`;
    }
    case "workflow":
      return `workflow|${definition.steps
        .map((step) =>
          `${step.identifier}>${step.toolName}|${stableStringify(step.argumentsTemplate)}|${step.onError}`)
        .join("&")}${suffix}`;
    case "branch":
      return `branch|${definition.conditionParameter}|${stableStringify(definition.branches)}|${definition.defaultToolName ?? ""}${suffix}`;
    case "fanin":
      return `fanin|${definition.steps
        .map((step) => `${step.identifier}>${step.toolName}|${stableStringify(step.argumentsTemplate)}`)
        .join("&")}${suffix}`;
    case "fallback":
      return `fallback|${definition.targetToolName}|${definition.implementations.join(">")}${suffix}`;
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
      toolGroup: "temp",
      inputSchema: { ...baseSchema, type: "object", properties, ...(required.length > 0 ? { required } : {}) },
    };
  }
  if (definition.kind === "branch") {
    // 分支：入参以条件参数为必填，其余透传由目标工具各自校验
    return {
      name: definition.identifier,
      summary: `${definition.summary}（临时工具·分支）`,
      category: "restricted",
      toolGroup: "temp",
      mutationKind: "none",
      backupPolicy: "not-required",
      authorizationPolicy: "standard",
      supportedTaskTypes: ["data", "doc", "code"],
      isIdempotent: false,
      inputSchema: {
        type: "object",
        properties: {
          [definition.conditionParameter]: {
            type: "string",
            enum: Object.keys(definition.branches),
          },
        },
        required: [definition.conditionParameter],
      },
    };
  }
  // workflow / fanin：入参 = 模板中引用过的 param.* 集合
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
    summary: `${definition.summary}（临时工具·${definition.kind === "workflow" ? "工作流" : "并行合流"}）`,
    category: "restricted",
    toolGroup: "temp",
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
