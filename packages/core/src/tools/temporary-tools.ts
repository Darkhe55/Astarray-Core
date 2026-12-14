/**
 * TEMP-TOOL-01（2026-12-13）：skill 驱动的临时工具底层。
 *
 * skill 双轨读取：SKILL.md 正文 = 提示词轨（注入上下文）；tools.json = 配置轨
 * （临时工具定义，调用时自动填入预设参数/校验/变换）。
 *
 * 六种临时工具形态（META-TOOL-01 组合子全集）：
 * - derived（curry）：旧工具固定部分参数 + 参数规则（校验/自动补全/防覆盖），分支为新工具。
 *   例：read_txt 衍生自 readFile —— 必须 .txt（否则抛异常），缺后缀自动补 .txt。
 * - extended（map-arguments）：在 derived 之上增加可选参数，由规则引擎消费后映射进基础参数。
 * - workflow（sequence）：全新工具 = 声明式步骤序列（模板引用入参与前序步骤输出），
 *   逐步经完整权限裁决执行；临时工具可嵌套调用，即临时工作流。
 * - branch：按条件参数的值路由到目标工具（值即分支键），未命中且无兜底即拒。
 * - fanin：并行合流，全部步骤成功才成功，输出按声明顺序合并。
 * - fallback：同名工具兜底顺序表 —— 调用目标工具名时按配置顺序尝试各实现
 *   （实现可以是基础工具或其他临时工具），全部失败返回最后一个错误。
 *
 * 五个可组合单元（§2.4.4 缺位补齐，2026-12-13）：形态覆盖时序/分支/合流/输入/
 * 参数处理/堆叠之后，以下小单元可挂在任意可执行形态上继续组合 ——
 * - outputTransform（输出变换）：抽取/字段裁剪/截断/模板渲染，按固定顺序处理内层输出；
 * - stableStore（稳态存储）：输出落盘到软件自有状态目录，或执行前读回注入参数；
 * - validators（验证）：对内层输出做后置校验，违反即 fail-closed（调用按失败处理）；
 * - triggers（触发器）：before-execute / after-success / after-failure 事件触发
 *   另一个工具调用（回走完整权限裁决；嵌套深度守卫兜底防循环）；
 *   时序联动（2026-12-14）：on-schedule（固定间隔定时，可选启动即触发）与
 *   on-event（宿主机装配的事件源联动）触发由 TemporaryToolTriggerScheduler
 *   驱动 —— 无调用方上下文，失败进观测口，onError=fail 的触发器首次失败即停用；
 * - isolation（隔离）：参数白名单（执行前丢弃白名单外参数）与无副作用要求
 *   （内层结果未声明无副作用即 fail-closed）；更强形态（2026-12-14）：
 *   networkForbidden（每次内层派发前经操作分类器判定，网络访问类目标即拒，
 *   触发器同受约束）与 workspaceCopy（声明的路径参数先复制进隔离区、内层只动
 *   副本，mergeBack=on-success 时成功后回写原件，失败一律丢弃副本）。
 *
 * 归约判等（META-TOOL-01）：组合式按规范指纹判等，等价类在工作面上只保留
 * 一个代表元；形态不同语义相同的组合式登记时即被拒并指向代表元。
 *
 * 安全边界：定义校验 fail-closed；内层调用一律回走 PolicyWrapper.execute
 * （每个实现各自重新裁决权限）；临时工具注册时继承基础工具的权限映射。
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, rmdir } from "node:fs/promises";
import path from "node:path";

import { DomainError } from "../core/errors.js";
import type { ToolDescriptor } from "../core/types.js";
import { readJsonWithBackupRecovery, writeAtomicJson } from "../infra/atomic-json.js";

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

/* ──────────────────────────────── 执行器 ──────────────────────────────── */

export interface TemporaryToolInnerResult {
  readonly ok: boolean;
  readonly outputText: string;
  readonly errorCode?: string;
  /** 内层结果的无副作用声明（隔离单元 requireSideEffectFree 的判定依据）。 */
  readonly isSideEffectFree?: boolean;
}

/** 内层派发端口：接线时必须回走 PolicyWrapper.execute（每个实现各自重新裁决权限）。 */
export type TemporaryToolInnerDispatch = (
  toolName: string,
  argumentsJson: string,
) => Promise<TemporaryToolInnerResult>;

/**
 * 稳态存储端口（§2.4.4 稳态存储单元）：软件自有状态目录里的键值读写。
 * 键字符集受限（登记/渲染时 fail-closed 校验）；实现必须原子写。
 */
export interface TemporaryToolStableStorePort {
  load(key: string): Promise<string | null>;
  save(key: string, value: string): Promise<void>;
}

/** 稳态存储键的合法字符集（渲染结果越界即 fail-closed，不静默改写键）。 */
export const TEMPORARY_TOOL_STORE_KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,199}$/;

/** 降级查询口（分期四期）：返回 null ⇒ 正常；返回条目 ⇒ 拒绝执行并指向替代工具。 */
export type TemporaryToolDegradationQuery = (
  identifier: string,
) => { readonly reason: string; readonly replacementToolName: string } | null;

/**
 * 网络分类端口（隔离单元 networkForbidden）：返回 true ⇒ 该工具被分类为
 * 网络访问，声明了网络隔离的工具拒绝向其派发。装配层用操作分类器实现
 * （classifyOperation → operationClass === "network-access"）。
 */
export type TemporaryToolNetworkClassifier = (toolName: string) => boolean;

/**
 * 工作区副本隔离端口：复制/回写/丢弃。实现必须把副本放在权限边界内的
 * 隔离区（装配层用 <state>/temp/isolated-copies/）；mergeBack 只处理
 * prepareCopy 建立映射的路径，回写完成后清理副本。
 */
export interface TemporaryToolWorkspaceCopyPort {
  prepareCopy(input: {
    readonly toolIdentifier: string;
    readonly paths: readonly string[];
  }): Promise<{
    readonly copyIdentifier: string;
    /** 声明的原路径（调用方原样值） → 隔离副本绝对路径。 */
    readonly pathMapping: Record<string, string>;
  }>;
  mergeBack(input: { readonly copyIdentifier: string }): Promise<void>;
  discardCopy(input: { readonly copyIdentifier: string }): Promise<void>;
}

/**
 * 工作区副本隔离端口的文件系统实现（装配层默认）。
 * 相对路径按 workspaceRootPath 解析；副本在 baseDirectory/isolated-copies/<id>/。
 * 回写对文件走"先写临时再改名"（失败不毁原件），目录无原子 rename 语义，
 * 先删再复制 —— 回写失败即抛（fail-closed，不伪装成功）。
 */
export class TemporaryToolWorkspaceCopyStore implements TemporaryToolWorkspaceCopyPort {
  private readonly sessions = new Map<
    string,
    { readonly copyRoot: string; readonly pathMapping: Record<string, string> }
  >();

  constructor(
    private readonly options: {
      readonly baseDirectory: string;
      readonly workspaceRootPath: string;
    },
  ) {}

  private resolveOriginal(declared: string): string {
    return path.isAbsolute(declared)
      ? declared
      : path.resolve(this.options.workspaceRootPath, declared);
  }

  async prepareCopy(input: {
    readonly toolIdentifier: string;
    readonly paths: readonly string[];
  }): Promise<{ readonly copyIdentifier: string; readonly pathMapping: Record<string, string> }> {
    const copyIdentifier = randomUUID();
    const copyRoot = path.join(this.options.baseDirectory, "isolated-copies", copyIdentifier);
    await mkdir(copyRoot, { recursive: true });
    const pathMapping: Record<string, string> = {};
    try {
      let index = 0;
      for (const declared of input.paths) {
        const absoluteOriginal = this.resolveOriginal(declared);
        if (!existsSync(absoluteOriginal)) {
          throw new DomainError(
            "temp-tool-rule-violation",
            `${input.toolIdentifier}: 工作区副本隔离的路径不存在: ${declared}`,
          );
        }
        const copyTarget = path.join(copyRoot, `${index}-${path.basename(absoluteOriginal)}`);
        await cp(absoluteOriginal, copyTarget, { recursive: true });
        pathMapping[declared] = copyTarget;
        index += 1;
      }
    } catch (error) {
      await rm(copyRoot, { recursive: true, force: true }).catch(() => undefined);
      await this.removeEmptyParent(copyRoot);
      throw error;
    }
    this.sessions.set(copyIdentifier, { copyRoot, pathMapping });
    return { copyIdentifier, pathMapping };
  }

  async mergeBack(input: { readonly copyIdentifier: string }): Promise<void> {
    const session = this.sessions.get(input.copyIdentifier);
    if (session === undefined) {
      throw new DomainError(
        "temp-tool-rule-violation",
        `工作区副本会话不存在或已收口: ${input.copyIdentifier}`,
      );
    }
    for (const [declared, copyPath] of Object.entries(session.pathMapping)) {
      const absoluteOriginal = this.resolveOriginal(declared);
      /** 副本被内层删空 ⇒ 语义是"清空原件"，等价于删除后无内容可回写。 */
      if (!existsSync(copyPath)) {
        await rm(absoluteOriginal, { recursive: true, force: true });
        continue;
      }
      const temporaryTarget = `${absoluteOriginal}.merge-${randomUUID().slice(0, 8)}`;
      await cp(copyPath, temporaryTarget, { recursive: true });
      await rm(absoluteOriginal, { recursive: true, force: true });
      await rename(temporaryTarget, absoluteOriginal);
    }
    await rm(session.copyRoot, { recursive: true, force: true }).catch(() => undefined);
    this.sessions.delete(input.copyIdentifier);
    await this.removeEmptyParent(session.copyRoot);
  }

  async discardCopy(input: { readonly copyIdentifier: string }): Promise<void> {
    const session = this.sessions.get(input.copyIdentifier);
    if (session === undefined) return;
    await rm(session.copyRoot, { recursive: true, force: true }).catch(() => undefined);
    this.sessions.delete(input.copyIdentifier);
    await this.removeEmptyParent(session.copyRoot);
  }

  /** 父目录（isolated-copies）空了顺手清掉；非空/失败均忽略（best-effort 整洁）。 */
  private async removeEmptyParent(copyRoot: string): Promise<void> {
    const parent = path.dirname(copyRoot);
    await rmdir(parent).catch(() => undefined);
  }
}

/**
 * 入参漂移观测（分期五期）：一次"实际入参偏离适用域声明"的记录。
 * 只观测不拒绝 —— 漂移是信号不是错误；频率升高 ⇒ 工具可能失配，
 * 是"该微调活缝还是该升级工具"的判据来源。
 */
export interface TemporaryToolDomainDeviation {
  readonly toolIdentifier: string;
  readonly parameter: string;
  readonly violatedConstraint: "allowed-values" | "pattern" | "max-length";
  /** 被违反约束的文本描述（如允许值列表/正则原文/长度上限）。 */
  readonly constraintDescription: string;
  /** 实际值预览（截断，避免把大对象写进诊断）。 */
  readonly actualValuePreview: string;
}

/** 漂移观测上报口（可选；未注入 ⇒ 不观测，行为与分期四期一致）。 */
export type TemporaryToolDomainDeviationSink = (
  deviation: TemporaryToolDomainDeviation,
) => void;

export class TemporaryToolExecutionSet {
  private readonly definitionsByIdentifier = new Map<string, TemporaryToolDefinition>();
  /** targetToolName → 兜底顺序（fallback 定义登记处）。 */
  private readonly fallbackOrdersByTarget = new Map<string, string[]>();
  /** 归约指纹 → 代表元标识（等价类在工作面上保持单例，META-TOOL-01）。 */
  private readonly identifierByFingerprint = new Map<string, string>();
  /** 别名 → 所属代表元标识（别名归属唯一，与工具标识同一命名空间）。 */
  private readonly aliasOwnerByName = new Map<string, string>();

  constructor(
    private readonly degradationQuery?: TemporaryToolDegradationQuery,
    private readonly domainDeviationSink?: TemporaryToolDomainDeviationSink,
    private readonly stableStorePort?: TemporaryToolStableStorePort,
    private readonly networkClassifier?: TemporaryToolNetworkClassifier,
    private readonly workspaceCopyPort?: TemporaryToolWorkspaceCopyPort,
  ) {}

  register(definition: TemporaryToolDefinition): void {
    if (definition.kind === "fallback") {
      this.fallbackOrdersByTarget.set(definition.targetToolName, [...definition.implementations]);
      return;
    }
    /** 稳态存储单元必须有存储端口，登记时即拒（fail-closed，不等到执行才暴露）。 */
    if (definition.stableStore !== undefined && this.stableStorePort === undefined) {
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${definition.identifier} 声明了稳态存储，但未注入存储端口`,
      );
    }
    /** 隔离更强形态同理：声明了但端口未装配 ⇒ 登记即拒（边界不静默降级）。 */
    if (definition.isolation?.networkForbidden === true && this.networkClassifier === undefined) {
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${definition.identifier} 声明了网络隔离，但未注入网络分类端口`,
      );
    }
    if (definition.isolation?.workspaceCopy !== undefined && this.workspaceCopyPort === undefined) {
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${definition.identifier} 声明了工作区副本隔离，但未注入副本端口`,
      );
    }
    if (this.definitionsByIdentifier.has(definition.identifier)) {
      throw new DomainError("temp-tool-invalid", `临时工具重复登记: ${definition.identifier}`);
    }
    // 别名与工具标识同一命名空间：双向碰撞都拒绝（fail-closed）
    if (this.aliasOwnerByName.has(definition.identifier)) {
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具标识 ${definition.identifier} 与已登记别名冲突`,
      );
    }
    for (const alias of definition.aliases ?? []) {
      if (this.definitionsByIdentifier.has(alias)) {
        throw new DomainError("temp-tool-invalid", `别名 ${alias} 与已登记临时工具冲突`);
      }
      const owner = this.aliasOwnerByName.get(alias);
      if (owner !== undefined) {
        throw new DomainError("temp-tool-invalid", `别名 ${alias} 重复登记（已属于 ${owner}）`);
      }
    }
    const fingerprint = canonicalTemporaryToolFingerprint(definition);
    const representative = this.identifierByFingerprint.get(fingerprint);
    if (representative !== undefined) {
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${definition.identifier} 与已登记的 ${representative} 等价` +
          "（归约指纹相同）；等价类只保留一个代表元，请直接调用代表元",
      );
    }
    this.definitionsByIdentifier.set(definition.identifier, definition);
    this.identifierByFingerprint.set(fingerprint, definition.identifier);
    for (const alias of definition.aliases ?? []) {
      this.aliasOwnerByName.set(alias, definition.identifier);
    }
  }

  /** 别名 → 所属代表元标识；非别名返回 undefined。 */
  resolveAlias(aliasName: string): string | undefined {
    return this.aliasOwnerByName.get(aliasName);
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

  /**
   * 漂移探针（分期五期）：逐参数对照适用域声明，偏离即上报（不拒绝）。
   * 缺失参数不算漂移（缺失由 require 类规则管）；上报口异常吞掉，
   * 观测失败不得阻塞工具执行。
   */
  private reportDomainDeviations(
    definition: TemporaryToolDefinition,
    callerArguments: Record<string, unknown>,
  ): void {
    const domains = definition.applicableDomain?.parameterDomains;
    if (domains === undefined || this.domainDeviationSink === undefined) return;
    const sink = this.domainDeviationSink;
    const report = (deviation: TemporaryToolDomainDeviation): void => {
      try {
        sink(deviation);
      } catch {
        // 观测失败不得阻塞业务
      }
    };
    const previewOf = (value: unknown): string => {
      const text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
      return text.length > 120 ? text.slice(0, 120) + "…" : text;
    };
    for (const domain of domains) {
      const value = callerArguments[domain.parameter];
      if (value === undefined || value === null) continue;
      const text = typeof value === "string" ? value : JSON.stringify(value) ?? String(value);
      if (domain.allowedValues !== undefined && !domain.allowedValues.includes(text)) {
        report({
          toolIdentifier: definition.identifier,
          parameter: domain.parameter,
          violatedConstraint: "allowed-values",
          constraintDescription: domain.allowedValues.join(" | "),
          actualValuePreview: previewOf(value),
        });
      }
      if (domain.pattern !== undefined && !new RegExp(domain.pattern).test(text)) {
        report({
          toolIdentifier: definition.identifier,
          parameter: domain.parameter,
          violatedConstraint: "pattern",
          constraintDescription: domain.pattern,
          actualValuePreview: previewOf(value),
        });
      }
      if (domain.maxLength !== undefined && text.length > domain.maxLength) {
        report({
          toolIdentifier: definition.identifier,
          parameter: domain.parameter,
          violatedConstraint: "max-length",
          constraintDescription: `≤ ${domain.maxLength} 字符`,
          actualValuePreview: `长度 ${text.length}`,
        });
      }
    }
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

  /** 触发器模板渲染：支持 ${param.参数名} 与 ${output}（after-* 事件的输出/错误文本）。 */
  private renderTriggerArguments(
    template: unknown,
    parameters: Record<string, unknown>,
    outputText: string | null,
  ): unknown {
    if (typeof template === "string") {
      const resolve = (token: string): string => {
        if (token === "output") {
          if (outputText === null) {
            throw new DomainError(
              "temp-tool-rule-violation",
              "触发器模板在 before-execute 引用了 ${output}",
            );
          }
          return outputText;
        }
        const name = token.slice("param.".length);
        if (parameters[name] === undefined) {
          throw new DomainError("temp-tool-rule-violation", `触发器模板引用了未提供的参数: ${name}`);
        }
        return String(parameters[name]);
      };
      const whole = /^\$\{(output|param\.[a-zA-Z0-9_]+)\}$/.exec(template);
      if (whole !== null) return resolve(whole[1]!);
      return template.replace(
        /\$\{(output|param\.[a-zA-Z0-9_]+)\}/g,
        (_match, token: string) => resolve(token),
      );
    }
    if (Array.isArray(template)) {
      return template.map((entry) => this.renderTriggerArguments(entry, parameters, outputText));
    }
    if (template !== null && typeof template === "object") {
      return Object.fromEntries(
        Object.entries(template as Record<string, unknown>).map(([key, value]) => [
          key,
          this.renderTriggerArguments(value, parameters, outputText),
        ]),
      );
    }
    return template;
  }

  /** 触发一组事件的触发器（声明顺序，条件正则过滤）；onError=fail 失败即抛。 */
  private async fireTriggers(
    definition: TemporaryToolDefinition,
    event: TemporaryToolTrigger["event"],
    parameters: Record<string, unknown>,
    outputText: string | null,
    dispatchInner: TemporaryToolInnerDispatch,
  ): Promise<void> {
    for (const trigger of (definition.triggers ?? []).filter((entry) => entry.event === event)) {
      if (
        trigger.conditionPattern !== undefined &&
        (outputText === null || !new RegExp(trigger.conditionPattern).test(outputText))
      ) {
        continue;
      }
      const rendered = this.renderTriggerArguments(
        trigger.argumentsTemplate,
        parameters,
        outputText,
      );
      const result = await dispatchInner(trigger.toolName, JSON.stringify(rendered));
      if (!result.ok && trigger.onError === "fail") {
        throw new DomainError(
          "temp-tool-trigger-failed",
          `${definition.identifier}: 触发器（${event} → ${trigger.toolName}）失败：${result.outputText}`,
        );
      }
    }
  }

  /** 丢弃工作区副本会话（best-effort：丢弃失败不掩盖原错误/原结果）。 */
  private async discardCopySession(copySessionIdentifier: string | null): Promise<void> {
    if (copySessionIdentifier === null || this.workspaceCopyPort === undefined) return;
    await this.workspaceCopyPort
      .discardCopy({ copyIdentifier: copySessionIdentifier })
      .catch(() => undefined);
  }

  /** 稳态存储键渲染：模板只支持 ${param.参数名}；渲染结果必须匹配键字符集（fail-closed）。 */
  private renderStoreKey(keyTemplate: string, parameters: Record<string, unknown>): string {
    const rendered = keyTemplate.replace(
      /\$\{param\.([a-zA-Z0-9_]+)\}/g,
      (_match, name: string) => {
        if (parameters[name] === undefined) {
          throw new DomainError(
            "temp-tool-rule-violation",
            `稳态存储键模板引用了未提供的参数: ${name}`,
          );
        }
        return String(parameters[name]);
      },
    );
    if (!TEMPORARY_TOOL_STORE_KEY_PATTERN.test(rendered)) {
      throw new DomainError(
        "temp-tool-rule-violation",
        `稳态存储键非法: ${rendered.slice(0, 64)}`,
      );
    }
    return rendered;
  }

  /** 验证单元：违反即抛（fail-closed，调用按失败处理）。 */
  private applyValidators(
    identifier: string,
    validators: readonly TemporaryToolValidator[],
    outputText: string,
  ): void {
    for (const validator of validators) {
      switch (validator.type) {
        case "output-match-pattern":
          if (!new RegExp(validator.pattern).test(outputText)) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${identifier}: 输出未通过验证（应匹配 ${validator.pattern}）`,
            );
          }
          break;
        case "output-max-length":
          if (outputText.length > validator.maxLength) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${identifier}: 输出长度 ${outputText.length} 超过验证上限 ${validator.maxLength}`,
            );
          }
          break;
        case "output-json-fields": {
          let parsed: unknown;
          try {
            parsed = JSON.parse(outputText);
          } catch {
            parsed = null;
          }
          if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${identifier}: 输出不是 JSON 对象，无法验证字段`,
            );
          }
          const missing = validator.requiredFields.filter(
            (field) => !(field in (parsed as Record<string, unknown>)),
          );
          if (missing.length > 0) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${identifier}: 输出缺少验证字段: ${missing.join(", ")}`,
            );
          }
          break;
        }
      }
    }
  }

  /** 输出变换单元：extractPattern → pickJsonFields → maxLength → renderTemplate（固定顺序）。 */
  private applyOutputTransform(
    identifier: string,
    transform: TemporaryToolOutputTransform,
    outputText: string,
    parameters: Record<string, unknown>,
  ): string {
    const onNoMatch = transform.onNoMatch ?? "fail";
    let current = outputText;
    if (transform.extractPattern !== undefined) {
      const matched = new RegExp(transform.extractPattern).exec(current);
      if (matched === null) {
        if (onNoMatch === "fail") {
          throw new DomainError(
            "temp-tool-rule-violation",
            `${identifier}: 输出变换无匹配（extractPattern: ${transform.extractPattern}）`,
          );
        }
      } else {
        current = matched[0];
      }
    }
    if (transform.pickJsonFields !== undefined) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(current);
      } catch {
        parsed = null;
      }
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        if (onNoMatch === "fail") {
          throw new DomainError(
            "temp-tool-rule-violation",
            `${identifier}: 输出不是 JSON 对象，无法裁剪字段`,
          );
        }
      } else {
        const record = parsed as Record<string, unknown>;
        current = JSON.stringify(
          Object.fromEntries(
            transform.pickJsonFields
              .filter((field) => field in record)
              .map((field) => [field, record[field]]),
          ),
        );
      }
    }
    if (transform.maxLength !== undefined && current.length > transform.maxLength) {
      current = current.slice(0, transform.maxLength) + "…（已按 outputTransform.maxLength 截断）";
    }
    if (transform.renderTemplate !== undefined) {
      current = transform.renderTemplate.replace(
        /\$\{(output|param\.([a-zA-Z0-9_]+))\}/g,
        (_match, token: string, parameterName: string | undefined) => {
          if (token === "output") return current;
          if (parameters[parameterName!] === undefined) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `输出变换模板引用了未提供的参数: ${parameterName}`,
            );
          }
          return String(parameters[parameterName!]);
        },
      );
    }
    return current;
  }

  /**
   * 执行一个可执行临时工具（derived/extended/branch/fanin/workflow；fallback 不是可执行工具）。
   * 处理管线：隔离（参数白名单）→ 漂移观测 → 稳态存储（读回）→ before-execute 触发器 →
   * 形态派发 → 隔离（无副作用要求）→ 验证 → 输出变换 → 稳态存储（落盘）→
   * after-success 触发器；任何失败先触发 after-failure 再原样上抛。
   */
  async execute(
    identifier: string,
    argumentsJson: string,
    dispatchInner: TemporaryToolInnerDispatch,
  ): Promise<TemporaryToolInnerResult> {
    const definition = this.definitionsByIdentifier.get(identifier);
    if (definition === undefined) {
      throw new DomainError("temp-tool-missing", `临时工具未登记: ${identifier}`);
    }
    /**
     * 可逆降级（分期四期）：降级工具保留登记但拒绝执行，
     * 错误明确指向替代工具；恢复（restore）后即重新可用。
     */
    const degraded = this.degradationQuery?.(identifier);
    if (degraded !== null && degraded !== undefined) {
      throw new DomainError(
        "temp-tool-degraded",
        `临时工具 ${identifier} 已降级（${degraded.reason}），请改用 ${degraded.replacementToolName}`,
      );
    }
    let callerArguments = JSON.parse(argumentsJson) as Record<string, unknown>;
    // 隔离单元：参数白名单（执行前丢弃白名单外参数）
    if (definition.isolation?.parameterAllowlist !== undefined) {
      const allowlist = new Set(definition.isolation.parameterAllowlist);
      callerArguments = Object.fromEntries(
        Object.entries(callerArguments).filter(([key]) => allowlist.has(key)),
      );
    }
    /**
     * 隔离单元：网络禁止 —— 包装本次执行的全部内层派发（含触发器与
     * 复合形态步骤），目标被网络分类端口判为网络访问即 fail-closed。
     * 逐次判定（不在登记时静态判）：内层目标可能后注册，执行时才是边界。
     */
    const effectiveDispatch: TemporaryToolInnerDispatch =
      definition.isolation?.networkForbidden === true
        ? async (toolName, innerArgumentsJson) => {
            if (this.networkClassifier!(toolName)) {
              throw new DomainError(
                "temp-tool-rule-violation",
                `${identifier}: 隔离声明禁止网络访问，内层目标 ${toolName} 被分类为网络访问`,
              );
            }
            return dispatchInner(toolName, innerArgumentsJson);
          }
        : dispatchInner;
    this.reportDomainDeviations(definition, callerArguments);
    // 稳态存储单元：执行前读回注入参数
    if (definition.stableStore?.action === "load-into-argument") {
      const storeKey = this.renderStoreKey(definition.stableStore.keyTemplate, callerArguments);
      const stored = await this.stableStorePort!.load(storeKey);
      if (stored === null) {
        if ((definition.stableStore.onMissing ?? "fail") === "fail") {
          throw new DomainError(
            "temp-tool-rule-violation",
            `${identifier}: 稳态存储键不存在: ${storeKey}`,
          );
        }
      } else {
        callerArguments[definition.stableStore.targetParameter!] = stored;
      }
    }
    // 触发器：before-execute（看到的是调用方原参数，不含副本改写）
    await this.fireTriggers(definition, "before-execute", callerArguments, null, effectiveDispatch);
    /** 工作区副本会话（本次执行一次prepare、成功/失败恰好收口一次）。 */
    let copySessionIdentifier: string | null = null;
    try {
      /**
       * 隔离单元：工作区副本 —— 声明的路径参数复制进隔离区并改写为副本
       * 绝对路径，内层只动副本。改写发生在 before-execute 触发器之后：
       * 触发器是语义钩子，看到的是声明侧原参数。
       */
      if (definition.isolation?.workspaceCopy !== undefined) {
        const workspaceCopy = definition.isolation.workspaceCopy;
        const declaredPaths = workspaceCopy.pathParameters.map((parameter) => {
          const value = callerArguments[parameter];
          if (typeof value !== "string" || value === "") {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${identifier}: 工作区副本隔离要求参数 ${parameter} 是非空字符串路径`,
            );
          }
          return value;
        });
        const prepared = await this.workspaceCopyPort!.prepareCopy({
          toolIdentifier: identifier,
          paths: declaredPaths,
        });
        copySessionIdentifier = prepared.copyIdentifier;
        callerArguments = { ...callerArguments };
        for (const parameter of workspaceCopy.pathParameters) {
          const mapped = prepared.pathMapping[callerArguments[parameter] as string];
          if (mapped === undefined) {
            throw new DomainError(
              "temp-tool-rule-violation",
              `${identifier}: 工作区副本端口未返回参数 ${parameter} 的副本映射`,
            );
          }
          callerArguments[parameter] = mapped;
        }
      }
      const inner = await this.executeKind(definition, identifier, callerArguments, effectiveDispatch);
      /** 内层显式失败（ok:false）：触发 after-failure 后原样返回（不改变返回契约）。 */
      if (!inner.ok) {
        /** 副本隔离：失败一律丢弃副本（原件不动），丢弃失败不掩盖原错误。 */
        await this.discardCopySession(copySessionIdentifier);
        copySessionIdentifier = null;
        try {
          await this.fireTriggers(
            definition,
            "after-failure",
            callerArguments,
            inner.outputText,
            effectiveDispatch,
          );
        } catch (triggerError) {
          throw new DomainError(
            inner.errorCode === "temp-tool-rule-violation"
              ? "temp-tool-rule-violation"
              : "temp-tool-step-failed",
            `${inner.outputText}（after-failure 触发器亦失败：${
              triggerError instanceof Error ? triggerError.message : String(triggerError)
            }）`,
          );
        }
        return inner;
      }
      // 隔离单元：无副作用要求（严格 fail-closed：必须显式声明无副作用）
      if (
        definition.isolation?.requireSideEffectFree === true &&
        inner.isSideEffectFree !== true
      ) {
        throw new DomainError(
          "temp-tool-rule-violation",
          `${identifier}: 隔离声明要求无副作用，但内层结果未声明无副作用`,
        );
      }
      /**
       * 隔离单元：工作区副本收口 —— mergeBack=on-success 回写原件
       * （回写失败即抛，走 after-failure 路径，不伪装成功）；
       * 缺省 never 直接丢弃副本。收口后清空会话标识，catch 不再重复丢弃。
       */
      if (copySessionIdentifier !== null) {
        if ((definition.isolation?.workspaceCopy?.mergeBack ?? "never") === "on-success") {
          await this.workspaceCopyPort!.mergeBack({ copyIdentifier: copySessionIdentifier });
        } else {
          await this.discardCopySession(copySessionIdentifier);
        }
        copySessionIdentifier = null;
      }
      // 验证单元
      this.applyValidators(identifier, definition.validators ?? [], inner.outputText);
      // 输出变换单元
      const outputText =
        definition.outputTransform === undefined
          ? inner.outputText
          : this.applyOutputTransform(
              identifier,
              definition.outputTransform,
              inner.outputText,
              callerArguments,
            );
      // 稳态存储单元：输出落盘
      if (definition.stableStore?.action === "save-output") {
        const storeKey = this.renderStoreKey(definition.stableStore.keyTemplate, callerArguments);
        await this.stableStorePort!.save(storeKey, outputText);
      }
      // 触发器：after-success
      await this.fireTriggers(definition, "after-success", callerArguments, outputText, effectiveDispatch);
      return { ...inner, outputText };
    } catch (error) {
      /** 副本隔离：失败一律丢弃副本（原件不动），丢弃失败不掩盖原错误。 */
      await this.discardCopySession(copySessionIdentifier);
      /**
       * 触发器：after-failure。触发器自身失败不得掩盖原错误；
       * onError=fail 的触发器失败合并进原错误信息一并上抛（fail-closed 不吞事实）。
       */
      const failureText = error instanceof Error ? error.message : String(error);
      try {
        await this.fireTriggers(definition, "after-failure", callerArguments, failureText, effectiveDispatch);
      } catch (triggerError) {
        throw new DomainError(
          error instanceof DomainError ? error.errorCode : "temp-tool-step-failed",
          `${failureText}（after-failure 触发器亦失败：${
            triggerError instanceof Error ? triggerError.message : String(triggerError)
          }）`,
        );
      }
      throw error;
    }
  }

  /** 形态派发（六形态的既有语义；复合形态的副作用声明按步骤聚合，从严）。 */
  private async executeKind(
    definition: TemporaryToolDefinition,
    identifier: string,
    callerArguments: Record<string, unknown>,
    dispatchInner: TemporaryToolInnerDispatch,
  ): Promise<TemporaryToolInnerResult> {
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
    if (definition.kind === "branch") {
      // 分支：按条件参数的字符串值路由，未命中且无兜底即拒（fail-closed）
      const rawValue = callerArguments[definition.conditionParameter];
      const branchKey = rawValue === undefined || rawValue === null ? "" : String(rawValue);
      const target = definition.branches[branchKey] ?? definition.defaultToolName;
      if (target === undefined) {
        throw new DomainError(
          "temp-tool-rule-violation",
          `${identifier}: 条件参数 ${definition.conditionParameter} 的值 ${branchKey === "" ? "（缺失）" : branchKey} 无对应分支`,
        );
      }
      return await dispatchInner(target, JSON.stringify(callerArguments));
    }
    if (definition.kind === "fanin") {
      /**
       * 并行合流：步骤语义上无依赖（模板不引用 steps.*.output），按声明顺序
       * 依次派发以保持确定性输出；任一步失败整体失败（合流不吞错）。
       */
      const parts: string[] = [];
      let allSideEffectFree = true;
      for (const step of definition.steps) {
        const rendered = this.renderWorkflowTemplate(step.argumentsTemplate, callerArguments, {});
        const result = await dispatchInner(step.toolName, JSON.stringify(rendered));
        if (!result.ok) {
          throw new DomainError(
            result.errorCode === "temp-tool-rule-violation" ? "temp-tool-rule-violation" : "temp-tool-step-failed",
            `${identifier}: 合流步骤 ${step.identifier}（${step.toolName}）失败：${result.outputText}`,
          );
        }
        if (result.isSideEffectFree !== true) allSideEffectFree = false;
        parts.push(`[${step.identifier}] ${result.outputText}`);
      }
      return { ok: true, outputText: parts.join("\n"), isSideEffectFree: allSideEffectFree };
    }
    if (definition.kind !== "workflow") {
      // register 已拦截 fallback 登记，此处仅为类型收窄兜底（fail-closed）。
      throw new DomainError("temp-tool-invalid", `临时工具 ${identifier} 形态不可执行: ${definition.kind}`);
    }
    // workflow：逐步模板渲染 + 派发；任一步 fail 且 onError=fail 即中止
    const stepOutputs: Record<string, string> = {};
    const transcript: string[] = [];
    let allSideEffectFree = true;
    for (const step of definition.steps) {
      const rendered = this.renderWorkflowTemplate(step.argumentsTemplate, callerArguments, stepOutputs);
      const result = await dispatchInner(step.toolName, JSON.stringify(rendered));
      if (!result.ok && step.onError === "fail") {
        throw new DomainError(
          result.errorCode === "temp-tool-rule-violation" ? "temp-tool-rule-violation" : "temp-tool-step-failed",
          `${identifier}: 步骤 ${step.identifier}（${step.toolName}）失败：${result.outputText}`,
        );
      }
      if (result.isSideEffectFree !== true) allSideEffectFree = false;
      stepOutputs[step.identifier] = result.outputText;
      transcript.push(`[${step.identifier}] ${result.ok ? "✓" : "✗（继续）"} ${result.outputText.slice(0, 200)}`);
    }
    return { ok: true, outputText: transcript.join("\n"), isSideEffectFree: allSideEffectFree };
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

/* ──────────────────── 多 skill 复合兼容与按 agent 启用（TOOL-GROUP-01） ──────────────────── */

/**
 * 多 skill 复合兼容检查（fail-closed，启用组合非法即整体拒绝并点名冲突方）：
 * 1. 跨 skill 临时工具标识重复；
 * 2. 别名与任何工具标识/其他别名碰撞；
 * 3. 规范替代冲突：skill A 的工具声明替代了 skill B 的工具本体，或 B 的工具
 *    直接依赖（基础工具/步骤/分支目标/兜底实现）的工具 —— A 启用会让 B 静默失效；
 * 4. 同一兜底目标的重复 fallback 定义（登记时后者会静默覆盖前者，必须显式拒绝）。
 */
export function assertSkillSetCompatible(
  configurations: readonly SkillConfiguration[],
): void {
  const ownerByIdentifier = new Map<string, string>();
  const aliasOwnerByName = new Map<string, string>();
  const fallbackOwnerByTarget = new Map<string, string>();
  for (const configuration of configurations) {
    for (const definition of configuration.temporaryTools) {
      const existingOwner = ownerByIdentifier.get(definition.identifier);
      if (existingOwner !== undefined) {
        throw new DomainError(
          "temp-tool-invalid",
          `多 skill 复合冲突：临时工具 ${definition.identifier} 同时由 ${existingOwner} 与 ${configuration.skillIdentifier} 定义`,
        );
      }
      ownerByIdentifier.set(definition.identifier, configuration.skillIdentifier);
      if (definition.kind === "fallback") {
        const fallbackOwner = fallbackOwnerByTarget.get(definition.targetToolName);
        if (fallbackOwner !== undefined) {
          throw new DomainError(
            "temp-tool-invalid",
            `多 skill 复合冲突：兜底目标 ${definition.targetToolName} 的顺序表同时由 ${fallbackOwner} 与 ${configuration.skillIdentifier} 定义`,
          );
        }
        fallbackOwnerByTarget.set(definition.targetToolName, configuration.skillIdentifier);
      }
      for (const alias of definition.aliases ?? []) {
        const aliasOwner = aliasOwnerByName.get(alias);
        if (aliasOwner !== undefined) {
          throw new DomainError(
            "temp-tool-invalid",
            `多 skill 复合冲突：别名 ${alias} 同时由 ${aliasOwner} 与 ${configuration.skillIdentifier} 使用`,
          );
        }
        aliasOwnerByName.set(alias, configuration.skillIdentifier);
      }
    }
  }
  for (const alias of aliasOwnerByName.keys()) {
    const identifierOwner = ownerByIdentifier.get(alias);
    if (identifierOwner !== undefined) {
      throw new DomainError(
        "temp-tool-invalid",
        `多 skill 复合冲突：${alias} 既是 ${identifierOwner} 的工具标识又是别名`,
      );
    }
  }
  // 规范替代冲突：被替代工具若是其他启用 skill 的工具本体/直接依赖，报冲突
  for (const configuration of configurations) {
    for (const definition of configuration.temporaryTools) {
      for (const supersededName of definition.supersededToolNames ?? []) {
        const owner = ownerByIdentifier.get(supersededName);
        if (owner !== undefined) {
          throw new DomainError(
            "temp-tool-invalid",
            `多 skill 复合冲突：${configuration.skillIdentifier} 的 ${definition.identifier} 声明替代 ${supersededName}，但该工具由 ${owner} 提供`,
          );
        }
      }
    }
  }
  for (const configuration of configurations) {
    for (const definition of configuration.temporaryTools) {
      const dependencies =
        definition.kind === "derived" || definition.kind === "extended"
          ? [definition.baseToolName]
          : definition.kind === "workflow" || definition.kind === "fanin"
            ? definition.steps.map((step) => step.toolName)
            : definition.kind === "branch"
              ? [
                  ...Object.values(definition.branches),
                  ...(definition.defaultToolName === undefined ? [] : [definition.defaultToolName]),
                ]
              : [];
      for (const other of configurations) {
        if (other.skillIdentifier === configuration.skillIdentifier) continue;
        for (const otherDefinition of other.temporaryTools) {
          const superseded = otherDefinition.supersededToolNames ?? [];
          for (const dependency of dependencies) {
            if (superseded.includes(dependency)) {
              throw new DomainError(
                "temp-tool-invalid",
                `多 skill 复合冲突：${other.skillIdentifier} 的 ${otherDefinition.identifier} 替代了 ${dependency}，但 ${configuration.skillIdentifier} 的 ${definition.identifier} 依赖它`,
              );
            }
          }
        }
      }
    }
  }
}

/**
 * 某 agent 的有效工具面（TOOL-GROUP-01）：
 * - 未启用 skill 提供的临时工具全部不可见（其他 agent 默认不受该 skill 影响）；
 * - 已启用 skill 声明替代的工具临时剔除（避免模型在裸工具与规范工具间误选）；
 * - 程序化登记（无 skill 来源）的临时工具始终可见。
 */
export function computeEffectiveVisibleToolNames(input: {
  candidateToolNames: readonly string[];
  temporaryToolDefinitions: readonly TemporaryToolDefinition[];
  skillConfigurations: readonly SkillConfiguration[];
  enabledSkillIdentifiers: readonly string[];
}): {
  visibleToolNames: Set<string>;
  suppressedToolNames: Set<string>;
  inactiveSkillToolNames: Set<string>;
} {
  const enabled = new Set(input.enabledSkillIdentifiers);
  const inactiveSkillToolNames = new Set<string>();
  for (const definition of input.temporaryToolDefinitions) {
    if (
      definition.sourceSkillIdentifier !== null &&
      !enabled.has(definition.sourceSkillIdentifier)
    ) {
      inactiveSkillToolNames.add(definition.identifier);
    }
  }
  const suppressedToolNames = new Set<string>();
  for (const configuration of input.skillConfigurations) {
    if (!enabled.has(configuration.skillIdentifier)) continue;
    for (const definition of configuration.temporaryTools) {
      for (const supersededName of definition.supersededToolNames ?? []) {
        suppressedToolNames.add(supersededName);
      }
    }
  }
  const visibleToolNames = new Set(
    input.candidateToolNames.filter(
      (toolName) => !inactiveSkillToolNames.has(toolName) && !suppressedToolNames.has(toolName),
    ),
  );
  return { visibleToolNames, suppressedToolNames, inactiveSkillToolNames };
}

/**
 * 按 agent 的 skill 启用存储（TOOL-GROUP-01）。
 * 启用状态持久化在 stateDirectory/skill-activations.json（原子写，损坏
 * fail-closed）；影响范围是**启用之后构造的执行面**（后续会话消息/任务），
 * 停用即回退默认（无启用 skill ⇒ skill 来源工具全部不可见）。
 * 内存快照供同步查询（PolicyWrapper 工厂是同步构造），写操作即时刷新快照。
 */
export class SkillActivationStore {
  private readonly filePath: string;
  private readonly snapshotByAgent = new Map<string, string[]>();

  constructor(options: { stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "skill-activations.json");
  }

  /** 启动时加载快照；损坏 fail-closed。 */
  async load(): Promise<void> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "temp-tool-invalid",
        `skill 启用状态文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return;
    const parsed = recovery.content as { schemaVersion?: unknown; activations?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.activations)) {
      throw new DomainError("temp-tool-invalid", "skill 启用状态文件结构非法");
    }
    for (const entry of parsed.activations as Array<{
      agentInstanceIdentifier?: unknown;
      enabledSkillIdentifiers?: unknown;
    }>) {
      if (typeof entry.agentInstanceIdentifier !== "string" ||
          !Array.isArray(entry.enabledSkillIdentifiers) ||
          !entry.enabledSkillIdentifiers.every((item) => typeof item === "string")) {
        throw new DomainError("temp-tool-invalid", "skill 启用状态条目非法");
      }
      this.snapshotByAgent.set(
        entry.agentInstanceIdentifier,
        entry.enabledSkillIdentifiers as string[],
      );
    }
  }

  /** 同步快照（执行面构造用；load/setEnabled 维护一致性）。 */
  getEnabledSnapshot(agentInstanceIdentifier: string): readonly string[] {
    return this.snapshotByAgent.get(agentInstanceIdentifier) ?? [];
  }

  async listEnabled(agentInstanceIdentifier: string): Promise<string[]> {
    return [...this.getEnabledSnapshot(agentInstanceIdentifier)];
  }

  /** 覆盖某 agent 的启用集合（空数组 = 回退默认）。 */
  async setEnabled(
    agentInstanceIdentifier: string,
    enabledSkillIdentifiers: readonly string[],
  ): Promise<void> {
    const deduplicated = [...new Set(enabledSkillIdentifiers)].sort();
    if (deduplicated.length === 0) {
      this.snapshotByAgent.delete(agentInstanceIdentifier);
    } else {
      this.snapshotByAgent.set(agentInstanceIdentifier, deduplicated);
    }
    const activations = [...this.snapshotByAgent.entries()].map(
      ([agentIdentifier, identifiers]) => ({
        agentInstanceIdentifier: agentIdentifier,
        enabledSkillIdentifiers: identifiers,
        updatedAtIso: new Date().toISOString(),
      }),
    );
    await writeAtomicJson(this.filePath, { schemaVersion: 1, activations });
  }
}

/**
 * 稳态存储（§2.4.4 稳态存储单元）：软件自有状态目录下的键值 JSON 文档。
 * 原子写；损坏 fail-closed（不静默当空库）；读多写少，整文档读改写。
 */
export class TemporaryToolStableStore implements TemporaryToolStableStorePort {
  private readonly filePath: string;

  constructor(options: { stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "temp-tool-stable-store.json");
  }

  private async readEntries(): Promise<Map<string, string>> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "temp-tool-invalid",
        `稳态存储文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return new Map();
    const parsed = recovery.content as { schemaVersion?: unknown; entries?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.entries)) {
      throw new DomainError("temp-tool-invalid", "稳态存储文件结构非法");
    }
    const entries = new Map<string, string>();
    for (const entry of parsed.entries as Array<{ key?: unknown; value?: unknown }>) {
      if (typeof entry.key !== "string" || typeof entry.value !== "string") {
        throw new DomainError("temp-tool-invalid", "稳态存储条目非法");
      }
      entries.set(entry.key, entry.value);
    }
    return entries;
  }

  /** 键不存在返回 null（与"存储空串"区分；调用方按 onMissing 口径处理）。 */
  async load(key: string): Promise<string | null> {
    const entries = await this.readEntries();
    return entries.get(key) ?? null;
  }

  async save(key: string, value: string): Promise<void> {
    const entries = await this.readEntries();
    entries.set(key, value);
    await writeAtomicJson(this.filePath, {
      schemaVersion: 1,
      entries: [...entries.entries()]
        .sort(([keyA], [keyB]) => (keyA < keyB ? -1 : 1))
        .map(([entryKey, entryValue]) => ({ key: entryKey, value: entryValue })),
    });
  }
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


/* ──────────────────────────────── 微调记录（分期三期） ──────────────────────────────── */

/** 一条微调记录：活缝参数的一次实际调整（追加语义，revision 单调递增）。 */
export interface TuningRecord {
  readonly revision: number;
  readonly toolIdentifier: string;
  readonly parameter: string;
  readonly previousValue: unknown;
  readonly nextValue: unknown;
  /** 调整理由（必填，说明为什么这次微调是合理的）。 */
  readonly rationale: string;
  /** 调整后的效果备注（可选，事后回填）。 */
  readonly result?: string;
  readonly recordedAtIso: string;
}

/**
 * 微调记录存储（META-TOOL-01 分期三期）。
 *
 * 只追加不改写：记录是"工作流在实践中被如何微调"的审计轨迹，也是漂移
 * 探针（分期五期）判断"微调是否越来越频繁 ⇒ 工具可能不再贴合环境"的
 * 数据源。持久化在 stateDirectory/tuning-records/records.json（原子写），
 * 损坏 fail-closed。
 */
export class TuningRecordStore {
  private readonly filePath: string;

  constructor(options: { stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "tuning-records", "records.json");
  }

  private async readAll(): Promise<TuningRecord[]> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "temp-tool-invalid",
        `微调记录文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return [];
    const parsed = recovery.content as { schemaVersion?: unknown; records?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.records)) {
      throw new DomainError("temp-tool-invalid", "微调记录文件结构非法");
    }
    return parsed.records as TuningRecord[];
  }

  /** 追加一条微调记录（revision = 现有最大 revision + 1）。 */
  async record(input: {
    toolIdentifier: string;
    parameter: string;
    previousValue: unknown;
    nextValue: unknown;
    rationale: string;
    result?: string;
  }): Promise<TuningRecord> {
    const records = await this.readAll();
    const record: TuningRecord = {
      revision: records.reduce((maximum, entry) => Math.max(maximum, entry.revision), 0) + 1,
      toolIdentifier: input.toolIdentifier,
      parameter: input.parameter,
      previousValue: input.previousValue,
      nextValue: input.nextValue,
      rationale: input.rationale,
      ...(input.result === undefined ? {} : { result: input.result }),
      recordedAtIso: new Date().toISOString(),
    };
    await writeAtomicJson(this.filePath, { schemaVersion: 1, records: [...records, record] });
    return record;
  }

  /** 某工具的全部微调记录（按 revision 升序）。 */
  async listFor(toolIdentifier: string): Promise<TuningRecord[]> {
    return (await this.readAll())
      .filter((entry) => entry.toolIdentifier === toolIdentifier)
      .sort((entryA, entryB) => entryA.revision - entryB.revision);
  }

  /**
   * 微调频率趋势：记录按时间序对半分，后半窗口比前半密集 ⇒ "rising"
   * （工具可能正在失配，值得人工复核是否该升级工具本身）；稀少 ⇒ "flat"。
   * 少于 4 条记录样本不足，一律 "flat"。
   */
  async frequencyTrend(toolIdentifier: string): Promise<"rising" | "falling" | "flat"> {
    const records = await this.listFor(toolIdentifier);
    if (records.length < 4) return "flat";
    const midpoint = Math.floor(records.length / 2);
    const earlierCount = midpoint;
    const recentCount = records.length - midpoint;
    const earlierSpan =
      Date.parse(records[midpoint - 1]!.recordedAtIso) - Date.parse(records[0]!.recordedAtIso);
    const recentSpan =
      Date.parse(records[records.length - 1]!.recordedAtIso) -
      Date.parse(records[midpoint]!.recordedAtIso);
    // 单位时间密度比较；窗口跨度为 0 视为瞬时密集
    const earlierDensity = earlierSpan <= 0 ? Number.POSITIVE_INFINITY : earlierCount / earlierSpan;
    const recentDensity = recentSpan <= 0 ? Number.POSITIVE_INFINITY : recentCount / recentSpan;
    if (recentDensity > earlierDensity * 1.5) return "rising";
    if (recentDensity * 1.5 < earlierDensity) return "falling";
    return "flat";
  }
}


/* ──────────────────────────────── 可逆降级（分期四期） ──────────────────────────────── */

/** 一条降级记录：工具被降级的原因与指向的替代工具。 */
export interface TemporaryToolDegradationEntry {
  readonly identifier: string;
  readonly reason: string;
  readonly replacementToolName: string;
  readonly degradedAtIso: string;
}

/**
 * 降级登记存储（META-TOOL-01 分期四期）。
 *
 * 每个工具至多一条降级记录（集合语义）：重复 degrade 视为修订
 * （更新理由/替代工具/时间），restore 移除记录即恢复可用。
 * 持久化在 stateDirectory/temporary-tools/degraded.json（原子写），
 * 损坏 fail-closed。本卡只提供机制（存储 + 执行拒绝 + 启动隐藏），
 * 自动触发降级的判据由后续漂移探针/人工操作接入。
 */
export class TemporaryToolDegradationStore {
  private readonly filePath: string;

  constructor(options: { stateDirectory: string }) {
    this.filePath = path.join(options.stateDirectory, "temporary-tools", "degraded.json");
  }

  private async readEntries(): Promise<TemporaryToolDegradationEntry[]> {
    let recovery: Awaited<ReturnType<typeof readJsonWithBackupRecovery>>;
    try {
      recovery = await readJsonWithBackupRecovery(this.filePath, this.filePath + ".bak");
    } catch (error) {
      throw new DomainError(
        "temp-tool-invalid",
        `降级登记文件损坏（${(error as Error).message}）`,
      );
    }
    if (recovery === null) return [];
    const parsed = recovery.content as { schemaVersion?: unknown; degraded?: unknown };
    if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.degraded)) {
      throw new DomainError("temp-tool-invalid", "降级登记文件结构非法");
    }
    return parsed.degraded as TemporaryToolDegradationEntry[];
  }

  private async writeEntries(entries: TemporaryToolDegradationEntry[]): Promise<void> {
    await writeAtomicJson(this.filePath, { schemaVersion: 1, degraded: entries });
  }

  /** 当前全部降级记录。 */
  async list(): Promise<TemporaryToolDegradationEntry[]> {
    return await this.readEntries();
  }

  /** 降级一个工具；已降级则修订记录（同一工具始终至多一条）。 */
  async degrade(input: {
    identifier: string;
    reason: string;
    replacementToolName: string;
  }): Promise<TemporaryToolDegradationEntry> {
    const entries = await this.readEntries();
    const entry: TemporaryToolDegradationEntry = {
      identifier: input.identifier,
      reason: input.reason,
      replacementToolName: input.replacementToolName,
      degradedAtIso: new Date().toISOString(),
    };
    const remaining = entries.filter((existing) => existing.identifier !== input.identifier);
    await this.writeEntries([...remaining, entry]);
    return entry;
  }

  /** 恢复一个工具（移除降级记录）；返回是否存在过记录。 */
  async restore(identifier: string): Promise<boolean> {
    const entries = await this.readEntries();
    const remaining = entries.filter((existing) => existing.identifier !== identifier);
    if (remaining.length === entries.length) return false;
    await this.writeEntries(remaining);
    return true;
  }
}


/* ──────────────────── 时序触发器调度器（on-schedule / on-event） ──────────────────── */

/** 事件源端口：宿主机装配的事件流。subscribe 返回退订函数。 */
export interface TemporaryToolEventSourcePort {
  subscribe(sourceIdentifier: string, listener: (payload: unknown) => void): () => void;
}

/** 时序触发失败的观测记录（失败不得阻塞业务，只能进观测口）。 */
export interface TemporaryToolTriggerFailureEntry {
  readonly toolIdentifier: string;
  readonly event: "on-schedule" | "on-event";
  readonly targetToolName: string;
  readonly errorMessage: string;
  /** onError=fail 的触发器首次失败后停用（不静默重试坏触发器）。 */
  readonly triggerDisabled: boolean;
  readonly occurredAtIso: string;
}

export type TemporaryToolTriggerFailureSink = (
  entry: TemporaryToolTriggerFailureEntry,
) => void;

/**
 * 时序触发**成功结果**的投递记录（2026-12-14 P2）：声明了 delivery 的
 * 触发器成功时经 deliverySink 交给装配层分类投递（user→监控消息存储；
 * agent→回灌 agent 回合）；未声明 delivery 的成功结果保持静默（现状）。
 */
export interface TemporaryToolTriggerDeliveryEntry {
  readonly toolIdentifier: string;
  readonly event: "on-schedule" | "on-event";
  readonly targetToolName: string;
  readonly delivery: TemporaryToolTriggerDelivery;
  readonly outputText: string;
  readonly occurredAtIso: string;
}

export type TemporaryToolTriggerDeliverySink = (
  entry: TemporaryToolTriggerDeliveryEntry,
) => void | Promise<void>;

export interface TemporaryToolTriggerSchedulerOptions {
  /** 已登记的可执行临时工具定义（扫描其中的 on-schedule/on-event 触发器）。 */
  readonly definitions: readonly TemporaryToolDefinition[];
  /** 内层派发：必须回走 PolicyWrapper.execute（时序触发不构成权限绕行）。 */
  readonly dispatchInner: TemporaryToolInnerDispatch;
  /** 定时器端口（可注入假时钟做确定性测试；缺省全局 setInterval/clearInterval）。 */
  readonly setIntervalFn?: (handler: () => void, intervalMilliseconds: number) => unknown;
  readonly clearIntervalFn?: (handle: unknown) => void;
  /** 事件源端口；定义含 on-event 触发器但未装配 ⇒ start 时 fail-closed。 */
  readonly eventSourcePort?: TemporaryToolEventSourcePort;
  /** 失败观测口（可选；未注入 ⇒ 失败只停用/忽略，不上报）。 */
  readonly failureSink?: TemporaryToolTriggerFailureSink;
  /** 成功结果投递口（可选；未注入 ⇒ 声明了 delivery 的触发器登记时即应被装配层拦下）。 */
  readonly deliverySink?: TemporaryToolTriggerDeliverySink;
  readonly nowIso?: () => string;
}

/**
 * 时序触发器渲染：${event} = 载荷整体 JSON；${event.字段} = 载荷顶层字段
 * （缺失即抛 —— 渲染失败与执行失败同路进观测口）。on-schedule 的模板
 * 不含任何引用（登记时已 fail-closed），这里原样返回。
 */
function renderEventTriggerArguments(template: unknown, payload: unknown): unknown {
  if (typeof template === "string") {
    return template.replace(
      /\$\{event(?:\.([a-zA-Z0-9_]+))?\}/g,
      (_match, field: string | undefined) => {
        if (field === undefined) return JSON.stringify(payload ?? null);
        if (payload === null || typeof payload !== "object" || !(field in payload)) {
          throw new DomainError(
            "temp-tool-rule-violation",
            `事件载荷缺少字段: ${field}`,
          );
        }
        const value = (payload as Record<string, unknown>)[field];
        return typeof value === "string" ? value : JSON.stringify(value ?? null);
      },
    );
  }
  if (Array.isArray(template)) {
    return template.map((entry) => renderEventTriggerArguments(entry, payload));
  }
  if (template !== null && typeof template === "object") {
    return Object.fromEntries(
      Object.entries(template as Record<string, unknown>).map(([key, value]) => [
        key,
        renderEventTriggerArguments(value, payload),
      ]),
    );
  }
  return template;
}

/**
 * 时序触发器调度器：把 on-schedule（固定间隔）与 on-event（事件源联动）
 * 触发器接到宿主机的时钟与事件流上。语义边界：
 * - 无调用方上下文 ⇒ 失败无人可抛，一律进 failureSink 观测口；
 * - onError=fail 的触发器首次失败即停用（fail-closed：不静默重试坏触发器）；
 * - onError=ignore 的失败记录后继续照常触发；
 * - start 幂等；stop 解除全部定时器与订阅（装配层 shutdown 时调用）。
 */
export class TemporaryToolTriggerScheduler {
  private isRunning = false;
  private readonly timerHandles: unknown[] = [];
  private readonly unsubscribers: Array<() => void> = [];
  /** 已停用触发器的键（onError=fail 首次失败后写入）。 */
  private readonly disabledTriggerKeys = new Set<string>();

  constructor(private readonly options: TemporaryToolTriggerSchedulerOptions) {}

  /** 全部时序触发器（定义扫描的纯函数视图，启动/测试共用）。 */
  static listScheduledTriggers(
    definitions: readonly TemporaryToolDefinition[],
  ): Array<{ readonly definition: TemporaryToolDefinition; readonly trigger: TemporaryToolTrigger; readonly index: number }> {
    const found: Array<{
      readonly definition: TemporaryToolDefinition;
      readonly trigger: TemporaryToolTrigger;
      readonly index: number;
    }> = [];
    for (const definition of definitions) {
      (definition.triggers ?? []).forEach((trigger, index) => {
        if (trigger.event === "on-schedule" || trigger.event === "on-event") {
          found.push({ definition, trigger, index });
        }
      });
    }
    return found;
  }

  start(): void {
    if (this.isRunning) return;
    const scheduled = TemporaryToolTriggerScheduler.listScheduledTriggers(this.options.definitions);
    const eventDriven = scheduled.filter((entry) => entry.trigger.event === "on-event");
    if (eventDriven.length > 0 && this.options.eventSourcePort === undefined) {
      const owners = eventDriven.map((entry) => entry.definition.identifier).join(", ");
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${owners} 声明了 on-event 触发器，但未装配事件源端口`,
      );
    }
    const withDelivery = scheduled.filter((entry) => entry.trigger.delivery !== undefined);
    if (withDelivery.length > 0 && this.options.deliverySink === undefined) {
      const owners = withDelivery.map((entry) => entry.definition.identifier).join(", ");
      throw new DomainError(
        "temp-tool-invalid",
        `临时工具 ${owners} 声明了触发结果投递（delivery），但未装配投递口`,
      );
    }
    this.isRunning = true;
    const setIntervalFn =
      this.options.setIntervalFn ??
      ((handler: () => void, intervalMilliseconds: number) =>
        setInterval(handler, intervalMilliseconds));
    for (const { definition, trigger, index } of scheduled) {
      if (trigger.event === "on-schedule") {
        const handler = () => {
          void this.fire(definition, trigger, index, undefined);
        };
        this.timerHandles.push(setIntervalFn(handler, trigger.intervalMilliseconds!));
        if (trigger.immediate === true) handler();
      } else {
        const unsubscribe = this.options.eventSourcePort!.subscribe(
          trigger.eventSource!,
          (payload) => {
            void this.fire(definition, trigger, index, payload);
          },
        );
        this.unsubscribers.push(unsubscribe);
      }
    }
  }

  stop(): void {
    if (!this.isRunning) return;
    const clearIntervalFn =
      this.options.clearIntervalFn ??
      ((handle: unknown) => clearInterval(handle as Parameters<typeof clearInterval>[0]));
    for (const handle of this.timerHandles.splice(0)) clearIntervalFn(handle);
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    this.isRunning = false;
  }

  private triggerKey(
    definition: TemporaryToolDefinition,
    trigger: TemporaryToolTrigger,
    index: number,
  ): string {
    return `${definition.identifier}::${index}::${trigger.event}::${trigger.toolName}`;
  }

  private async fire(
    definition: TemporaryToolDefinition,
    trigger: TemporaryToolTrigger,
    index: number,
    payload: unknown,
  ): Promise<void> {
    /** stop 后不再触发（真实定时器已清除；手动持有的 handler 引用也不得放行）。 */
    if (!this.isRunning) return;
    const key = this.triggerKey(definition, trigger, index);
    if (this.disabledTriggerKeys.has(key)) return;
    let failureMessage: string | null = null;
    try {
      const rendered = renderEventTriggerArguments(trigger.argumentsTemplate, payload);
      const result = await this.options.dispatchInner(
        trigger.toolName,
        JSON.stringify(rendered),
      );
      if (!result.ok) {
        failureMessage = result.outputText;
      } else if (trigger.delivery !== undefined) {
        /**
         * 成功结果的分类投递（P2）：投递失败按触发器失败同路进观测口
         * （工具成功了但结果没到该到的地方，绝不能静默）。
         */
        if (this.options.deliverySink === undefined) {
          failureMessage = "触发器声明了 delivery，但调度器未装配投递口";
        } else {
          try {
            await this.options.deliverySink({
              toolIdentifier: definition.identifier,
              event: trigger.event as "on-schedule" | "on-event",
              targetToolName: trigger.toolName,
              delivery: trigger.delivery,
              outputText: result.outputText,
              occurredAtIso: (this.options.nowIso ?? (() => new Date().toISOString()))(),
            });
          } catch (deliveryError) {
            failureMessage =
              "投递失败：" +
              (deliveryError instanceof Error ? deliveryError.message : String(deliveryError));
          }
        }
      }
    } catch (error) {
      failureMessage = error instanceof Error ? error.message : String(error);
    }
    if (failureMessage === null) return;
    const disabled = trigger.onError === "fail";
    if (disabled) this.disabledTriggerKeys.add(key);
    this.options.failureSink?.({
      toolIdentifier: definition.identifier,
      event: trigger.event as "on-schedule" | "on-event",
      targetToolName: trigger.toolName,
      errorMessage: failureMessage,
      triggerDisabled: disabled,
      occurredAtIso: (this.options.nowIso ?? (() => new Date().toISOString()))(),
    });
  }
}
