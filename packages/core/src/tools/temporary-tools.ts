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

export * from "./temporary-tool-definition.js";
export * from "./temporary-tool-runtime-stores.js";
import {
  canonicalTemporaryToolFingerprint,
  parseTemporaryToolDefinition,
} from "./temporary-tool-definition.js";
import type {
  TemporaryToolOutputTransform,
  TemporaryToolTrigger,
  TemporaryToolValidator,
  TemporaryToolDefinition,
} from "./temporary-tool-definition.js";
import type {
  TemporaryToolInnerDispatch,
  TemporaryToolInnerResult,
  TemporaryToolStableStorePort,
} from "./temporary-tool-runtime-stores.js";

/* ──────────────────────────────── 执行器 ──────────────────────────────── */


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

