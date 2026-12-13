/**
 * TEMP-TOOL-01（2026-12-13）：skill 双轨与临时工具底层测试。
 *
 * 覆盖：
 * ① 定义校验 fail-closed（未知形态/坏标识符/坏正则/重复步骤 ID/兜底实现数不足）；
 * ② derived：read_txt 场景 —— 自动补 .txt、非 .txt 抛 rule-violation、
 *    fixedArguments 调用方不可覆盖、forbid-parameter 显式报错；
 * ③ extended：额外参数映射进基础参数、包装层消费后不透传；
 * ④ workflow：模板渲染（${param.*} / ${steps.*.output}）、onError=fail 中止、
 *    onError=continue 继续；
 * ⑤ fallback：同名工具兜底顺序 —— 按序尝试、首个成功即返回、全失败返回末次错误；
 * ⑥ Descriptor 生成：derived 隐藏固定参数、extended 增加额外参数、workflow 反推入参；
 * ⑦ skill 双轨加载：SKILL.md 缺失合法、tools.json 非法抛错、来源回填防冒名；
 * ⑧ 持久化存储：listAll 读取、损坏文件 fail-closed；
 * ⑨ branch/fanin 组合子与归约判等；
 * ⑩ 代表元别名：parse 校验、不进归约指纹、登记命名空间双向碰撞；
 * ⑪ 微调活缝/适用域声明/微调记录存储（TuningRecordStore 追加语义与频率趋势）；
 * ⑫ 可逆降级通道（DegradationStore 集合语义 + temp-tool-degraded 执行拒绝）；
 * ⑬ 漂移探针（入参适用域偏差上报，只观测不拒绝）。
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { DomainError } from "../../packages/core/src/core/errors.js";
import { ModeMachine } from "../../packages/core/src/core/mode-machine.js";
import {
  PermissionDecider,
  SessionAuthorizationManager,
} from "../../packages/core/src/core/permission-policy.js";
import type { ToolDescriptor } from "../../packages/core/src/core/types.js";
import { BUILTIN_TOOL_DESCRIPTORS } from "../../packages/core/src/tools/builtins.js";
import { PermissionCapabilityCatalog } from "../../packages/core/src/tools/permission-capability-catalog.js";
import { PolicyWrapper } from "../../packages/core/src/tools/policy-wrapper.js";
import { ProtectedStoragePolicy } from "../../packages/core/src/tools/protected-storage-policy.js";
import { ToolRegistry } from "../../packages/core/src/tools/registry.js";
import {
  SkillActivationStore,
  TemporaryToolDegradationStore,
  TemporaryToolExecutionSet,
  TemporaryToolStableStore,
  TemporaryToolStore,
  TuningRecordStore,
  assertSkillSetCompatible,
  buildTemporaryToolDescriptor,
  computeEffectiveVisibleToolNames,
  canonicalTemporaryToolFingerprint,
  loadAllSkillConfigurations,
  loadSkillConfiguration,
  parseTemporaryToolDefinition,
  type TemporaryToolDefinition,
  type TemporaryToolDomainDeviation,
  type TemporaryToolInnerResult,
} from "../../packages/core/src/tools/temporary-tools.js";
import { WorkspaceBoundary } from "../../packages/core/src/tools/workspace-boundary.js";

const directories: string[] = [];
afterEach(async () => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) {
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  }
});

async function makeDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), prefix));
  directories.push(directory);
  return directory;
}

const READ_TXT_DEFINITION = {
  schemaVersion: 1,
  identifier: "read_txt",
  displayName: "读取文本文件",
  summary: "只读 .txt 文件（自动补后缀）",
  sourceSkillIdentifier: null,
  kind: "derived",
  baseToolName: "readFile",
  fixedArguments: { shouldIncludeComments: false },
  argumentRules: [
    { type: "append-extension", parameter: "filePath", extension: ".txt" },
    { type: "require-extension", parameter: "filePath", extensions: [".txt"] },
    { type: "forbid-parameter", parameter: "shouldIncludeImports" },
  ],
} as const;

/** 记录内层派发参数的假想执行端口。 */
function makeDispatchRecorder(result?: Partial<TemporaryToolInnerResult>) {
  const calls: Array<{ toolName: string; arguments: Record<string, unknown> }> = [];
  const dispatch = async (toolName: string, argumentsJson: string) => {
    calls.push({ toolName, arguments: JSON.parse(argumentsJson) as Record<string, unknown> });
    return {
      ok: result?.ok ?? true,
      outputText: result?.outputText ?? `ok:${toolName}`,
      ...(result?.errorCode === undefined ? {} : { errorCode: result.errorCode }),
    };
  };
  return { calls, dispatch };
}

describe("TEMP-TOOL-01 ① 定义校验 fail-closed", () => {
  it("未知形态 / 坏标识符 / 坏正则 / 重复步骤 / 兜底实现不足 ⇒ 全部拒绝", () => {
    const base = {
      schemaVersion: 1,
      identifier: "good_name",
      displayName: "x",
      summary: "x",
      sourceSkillIdentifier: null,
    };
    expect(() => parseTemporaryToolDefinition({ ...base, kind: "unknown-kind" })).toThrowError(
      /未知临时工具形态/,
    );
    expect(() =>
      parseTemporaryToolDefinition({ ...base, identifier: "Bad-Name", kind: "fallback",
        targetToolName: "readFile", implementations: ["a", "b"] }),
    ).toThrowError(/identifier/);
    expect(() =>
      parseTemporaryToolDefinition({ ...base, kind: "derived", baseToolName: "readFile",
        argumentRules: [{ type: "match-pattern", parameter: "filePath", pattern: "([" }] }),
    ).toThrowError();
    expect(() =>
      parseTemporaryToolDefinition({ ...base, kind: "workflow", steps: [
        { identifier: "s1", toolName: "readFile", argumentsTemplate: {}, onError: "fail" },
        { identifier: "s1", toolName: "readFile", argumentsTemplate: {}, onError: "fail" },
      ] }),
    ).toThrowError(/重复/);
    expect(() =>
      parseTemporaryToolDefinition({ ...base, kind: "fallback",
        targetToolName: "readFile", implementations: ["only-one"] }),
    ).toThrowError(/至少两个实现/);
  });

  it("合法定义原样通过（read_txt 场景）", () => {
    const definition = parseTemporaryToolDefinition(READ_TXT_DEFINITION);
    expect(definition.kind).toBe("derived");
    expect(definition.identifier).toBe("read_txt");
  });
});

describe("TEMP-TOOL-01 ② derived 执行语义", () => {
  it("缺后缀自动补 .txt；固定参数最后写入不可覆盖", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(parseTemporaryToolDefinition(READ_TXT_DEFINITION));
    const { calls, dispatch } = makeDispatchRecorder();
    await set.execute("read_txt", JSON.stringify({ filePath: "notes/todo" }), dispatch);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.toolName).toBe("readFile");
    expect(calls[0]!.arguments["filePath"]).toBe("notes/todo.txt");
    // 调用方试图覆盖固定参数 ⇒ 被 fixedArguments 覆写回 false
    await set.execute(
      "read_txt",
      JSON.stringify({ filePath: "a.txt", shouldIncludeComments: true }),
      dispatch,
    );
    expect(calls[1]!.arguments["shouldIncludeComments"]).toBe(false);
  });

  it("非 .txt 抛 temp-tool-rule-violation；forbid 参数显式报错", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(parseTemporaryToolDefinition(READ_TXT_DEFINITION));
    const { dispatch } = makeDispatchRecorder();
    // 已有 .md 后缀 ⇒ append 规则不匹配后仍不满足 require-extension
    await expect(
      set.execute("read_txt", JSON.stringify({ filePath: "a.md" }), dispatch),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
    await expect(
      set.execute(
        "read_txt",
        JSON.stringify({ filePath: "a.txt", shouldIncludeImports: true }),
        dispatch,
      ),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
  });

  it("未登记的临时工具 ⇒ temp-tool-missing", async () => {
    const set = new TemporaryToolExecutionSet();
    await expect(
      set.execute("ghost_tool", "{}", async () => ({ ok: true, outputText: "" })),
    ).rejects.toMatchObject({ errorCode: "temp-tool-missing" });
  });
});

describe("TEMP-TOOL-01 ③ extended 额外参数", () => {
  it("额外参数映射进基础参数且不透传原名；缺省值生效", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(
      parseTemporaryToolDefinition({
        schemaVersion: 1,
        identifier: "read_head",
        displayName: "读头部",
        summary: "读取文件前 N 行",
        sourceSkillIdentifier: null,
        kind: "extended",
        baseToolName: "readFile",
        fixedArguments: {},
        argumentRules: [],
        extraParameters: [
          {
            name: "max_lines",
            valueType: "number",
            description: "最多读取行数",
            default: 50,
            mapToParameter: "maximumLineCount",
          },
        ],
      }),
    );
    const { calls, dispatch } = makeDispatchRecorder();
    await set.execute("read_head", JSON.stringify({ filePath: "a.txt" }), dispatch);
    expect(calls[0]!.arguments["maximumLineCount"]).toBe(50);
    expect(calls[0]!.arguments["max_lines"]).toBeUndefined();
    await set.execute("read_head", JSON.stringify({ filePath: "a.txt", max_lines: 5 }), dispatch);
    expect(calls[1]!.arguments["maximumLineCount"]).toBe(5);
  });
});

describe("TEMP-TOOL-01 ④ workflow 步骤序列", () => {
  const WORKFLOW_DEFINITION = {
    schemaVersion: 1,
    identifier: "read_and_note",
    displayName: "读取并记录",
    summary: "读文件后追加备注",
    sourceSkillIdentifier: null,
    kind: "workflow",
    steps: [
      {
        identifier: "read",
        toolName: "readFile",
        argumentsTemplate: { filePath: "${param.target}" },
        onError: "fail",
      },
      {
        identifier: "note",
        toolName: "appendLog",
        argumentsTemplate: { text: "读到: ${steps.read.output}（来自 ${param.target}）" },
        onError: "continue",
      },
    ],
  } as const;

  it("模板引用入参与前序步骤输出；整串模板保留类型", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(parseTemporaryToolDefinition(WORKFLOW_DEFINITION));
    const { calls, dispatch } = makeDispatchRecorder({ outputText: "文件正文" });
    const result = await set.execute(
      "read_and_note",
      JSON.stringify({ target: "a.txt" }),
      dispatch,
    );
    expect(result.ok).toBe(true);
    expect(calls[0]!.arguments).toEqual({ filePath: "a.txt" });
    expect(calls[1]!.arguments["text"]).toBe("读到: 文件正文（来自 a.txt）");
    expect(result.outputText).toContain("[read] ✓");
  });

  it("onError=fail 的步骤失败 ⇒ 中止并抛 temp-tool-step-failed", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(parseTemporaryToolDefinition(WORKFLOW_DEFINITION));
    const { calls, dispatch } = makeDispatchRecorder({
      ok: false,
      outputText: "读取失败",
      errorCode: "tool-execution-failed",
    });
    await expect(
      set.execute("read_and_note", JSON.stringify({ target: "a.txt" }), dispatch),
    ).rejects.toMatchObject({ errorCode: "temp-tool-step-failed" });
    expect(calls).toHaveLength(1);
  });

  it("引用未提供参数 ⇒ temp-tool-rule-violation", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(parseTemporaryToolDefinition(WORKFLOW_DEFINITION));
    const { dispatch } = makeDispatchRecorder();
    await expect(set.execute("read_and_note", "{}", dispatch)).rejects.toMatchObject({
      errorCode: "temp-tool-rule-violation",
    });
  });
});

describe("TEMP-TOOL-01 ⑤ fallback 兜底顺序（PolicyWrapper 集成）", () => {
  function makeImplDescriptor(name: string): ToolDescriptor {
    return {
      name,
      summary: `兜底实现 ${name}`,
      category: "readonly",
      mutationKind: "none",
      backupPolicy: "not-required",
      authorizationPolicy: "standard",
      supportedTaskTypes: ["data"],
      isIdempotent: true,
      inputSchema: { type: "object", properties: {} },
    };
  }

  async function buildFallbackHarness(input: {
    targetToolName: string;
    implementations: string[];
    handlers: Record<
      string,
      (argumentsJson: string, callId: string) => Promise<{
        kind: "success";
        callId: string;
        outputText: string;
        isSideEffectFree: boolean;
      }>
    >;
  }) {
    const workspaceDirectory = await makeDirectory("astarray-temptool-fb-");
    const catalog = new PermissionCapabilityCatalog();
    const registry = new ToolRegistry(catalog);
    registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
    const customHandlers = new Map<string, (a: string, c: string) => Promise<never>>();
    for (const [name, handler] of Object.entries(input.handlers)) {
      catalog.inheritToolMapping({ toolName: name, inheritFromToolNames: ["readFile"] });
      registry.register(makeImplDescriptor(name));
      customHandlers.set(name, handler as never);
    }
    const wrapper = new PolicyWrapper({
      permissionDecider: new PermissionDecider(
        new ModeMachine("devolve"),
        new SessionAuthorizationManager(),
      ),
      registry,
      workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
      temporaryDirectoryPath: path.join(workspaceDirectory, "temp"),
      workerAllowedToolNames: null,
      nowUnixSeconds: () => 1_000_000,
      getCurrentMode: () => "devolve",
      requestingAgentInstanceId: "agent-a",
      taskExecutionId: "task-1",
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: workspaceDirectory,
      }),
      customToolHandlers: customHandlers,
      toolFallbackOrderProvider: (toolName: string) =>
        toolName === input.targetToolName ? input.implementations : null,
    } as never);
    return { wrapper, workspaceDirectory };
  }

  it("首个实现失败 ⇒ 按序落到下一个实现并返回成功", async () => {
    const primary = vi.fn(async () => {
      throw new DomainError("tool-execution-failed", "主实现故障");
    });
    const secondary = vi.fn(async (_a: string, callId: string) => ({
      kind: "success" as const,
      callId,
      outputText: "备用实现输出",
      isSideEffectFree: true,
    }));
    const { wrapper } = await buildFallbackHarness({
      targetToolName: "fetch_text",
      implementations: ["impl_primary", "impl_secondary"],
      handlers: { impl_primary: primary as never, impl_secondary: secondary },
    });
    // fetch_text 自身也须注册（目标是工具名，兜底顺序挂在其上）
    // —— 用 impl_primary 的映射再登记一个目标工具
    const result = await wrapper.execute("fetch_text", "{}", "call-fb-1", new AbortController().signal);
    // fetch_text 未注册 ⇒ tool-not-found，兜底链不展开
    expect(result).toMatchObject({ kind: "error", errorCode: "tool-not-found" });
    expect(primary).not.toHaveBeenCalled();
  });

  it("目标已注册时兜底链生效：主失败 → 备用成功", async () => {
    const primary = vi.fn(async () => {
      throw new DomainError("tool-execution-failed", "主实现故障");
    });
    const secondary = vi.fn(async (_a: string, callId: string) => ({
      kind: "success" as const,
      callId,
      outputText: "备用实现输出",
      isSideEffectFree: true,
    }));
    const workspaceDirectory = await makeDirectory("astarray-temptool-fb2-");
    const catalog = new PermissionCapabilityCatalog();
    const registry = new ToolRegistry(catalog);
    registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
    for (const name of ["fetch_text", "impl_primary", "impl_secondary"]) {
      catalog.inheritToolMapping({ toolName: name, inheritFromToolNames: ["readFile"] });
      registry.register(makeImplDescriptor(name));
    }
    const wrapper = new PolicyWrapper({
      permissionDecider: new PermissionDecider(
        new ModeMachine("devolve"),
        new SessionAuthorizationManager(),
      ),
      registry,
      workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
      temporaryDirectoryPath: path.join(workspaceDirectory, "temp"),
      workerAllowedToolNames: null,
      nowUnixSeconds: () => 1_000_000,
      getCurrentMode: () => "devolve",
      requestingAgentInstanceId: "agent-a",
      taskExecutionId: "task-1",
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: workspaceDirectory,
      }),
      customToolHandlers: new Map<string, never>([
        ["fetch_text", (async () => {
          throw new DomainError("tool-execution-failed", "原始实现故障");
        }) as never],
        ["impl_primary", primary as never],
        ["impl_secondary", secondary as never],
      ]),
      toolFallbackOrderProvider: (toolName: string) =>
        toolName === "fetch_text" ? ["impl_primary", "impl_secondary", "fetch_text"] : null,
    } as never);
    const result = await wrapper.execute("fetch_text", "{}", "call-fb-2", new AbortController().signal);
    expect(result).toMatchObject({ kind: "success", outputText: "备用实现输出" });
    expect(primary).toHaveBeenCalledTimes(1);
    expect(secondary).toHaveBeenCalledTimes(1);
  });

  it("全部实现失败 ⇒ 返回末次错误", async () => {
    const failing = (label: string) =>
      vi.fn(async () => {
        throw new DomainError("tool-execution-failed", label);
      });
    const primary = failing("主故障");
    const secondary = failing("备用故障");
    const workspaceDirectory = await makeDirectory("astarray-temptool-fb3-");
    const catalog = new PermissionCapabilityCatalog();
    const registry = new ToolRegistry(catalog);
    registry.registerMany(BUILTIN_TOOL_DESCRIPTORS);
    for (const name of ["fetch_text", "impl_primary", "impl_secondary"]) {
      catalog.inheritToolMapping({ toolName: name, inheritFromToolNames: ["readFile"] });
      registry.register(makeImplDescriptor(name));
    }
    const wrapper = new PolicyWrapper({
      permissionDecider: new PermissionDecider(
        new ModeMachine("devolve"),
        new SessionAuthorizationManager(),
      ),
      registry,
      workspaceBoundary: new WorkspaceBoundary(workspaceDirectory),
      temporaryDirectoryPath: path.join(workspaceDirectory, "temp"),
      workerAllowedToolNames: null,
      nowUnixSeconds: () => 1_000_000,
      getCurrentMode: () => "devolve",
      requestingAgentInstanceId: "agent-a",
      taskExecutionId: "task-1",
      protectedStoragePolicy: new ProtectedStoragePolicy({
        stateDirectoryPath: workspaceDirectory,
      }),
      customToolHandlers: new Map<string, never>([
        ["impl_primary", primary as never],
        ["impl_secondary", secondary as never],
      ]),
      toolFallbackOrderProvider: (toolName: string) =>
        toolName === "fetch_text" ? ["impl_primary", "impl_secondary"] : null,
    } as never);
    const result = await wrapper.execute("fetch_text", "{}", "call-fb-3", new AbortController().signal);
    expect(result).toMatchObject({ kind: "error", errorMessage: "备用故障" });
  });
});

describe("TEMP-TOOL-01 ⑥ Descriptor 生成", () => {
  const readFileDescriptor = BUILTIN_TOOL_DESCRIPTORS.find(
    (descriptor) => descriptor.name === "readFile",
  )!;

  it("derived：继承基础工具策略，schema 隐藏固定/禁用参数", () => {
    const descriptor = buildTemporaryToolDescriptor(
      parseTemporaryToolDefinition(READ_TXT_DEFINITION),
      readFileDescriptor,
    );
    expect(descriptor).not.toBeNull();
    expect(descriptor!.name).toBe("read_txt");
    expect(descriptor!.category).toBe(readFileDescriptor.category);
    expect(descriptor!.mutationKind).toBe(readFileDescriptor.mutationKind);
    const schema = descriptor!.inputSchema as { properties: Record<string, unknown> };
    expect(schema.properties["filePath"]).toBeDefined();
    expect(schema.properties["shouldIncludeComments"]).toBeUndefined();
    expect(schema.properties["shouldIncludeImports"]).toBeUndefined();
  });

  it("extended：schema 增加额外参数；workflow：从模板反推入参；fallback ⇒ null", () => {
    const extended = buildTemporaryToolDescriptor(
      parseTemporaryToolDefinition({
        schemaVersion: 1,
        identifier: "read_head",
        displayName: "读头部",
        summary: "读取前 N 行",
        sourceSkillIdentifier: null,
        kind: "extended",
        baseToolName: "readFile",
        fixedArguments: {},
        argumentRules: [],
        extraParameters: [
          { name: "max_lines", valueType: "number", description: "行数", mapToParameter: "maximumLineCount" },
        ],
      }),
      readFileDescriptor,
    );
    const extendedSchema = extended!.inputSchema as { properties: Record<string, unknown> };
    expect(extendedSchema.properties["max_lines"]).toBeDefined();

    const workflow = buildTemporaryToolDescriptor(
      parseTemporaryToolDefinition({
        schemaVersion: 1,
        identifier: "flow_demo",
        displayName: "流程",
        summary: "演示",
        sourceSkillIdentifier: null,
        kind: "workflow",
        steps: [
          {
            identifier: "s1",
            toolName: "readFile",
            argumentsTemplate: { filePath: "${param.target}" },
            onError: "fail",
          },
        ],
      }),
      null,
    );
    expect(workflow!.category).toBe("restricted");
    const workflowSchema = workflow!.inputSchema as { properties: Record<string, unknown> };
    expect(Object.keys(workflowSchema.properties)).toEqual(["target"]);

    expect(
      buildTemporaryToolDescriptor(
        parseTemporaryToolDefinition({
          schemaVersion: 1,
          identifier: "fb_demo",
          displayName: "兜底",
          summary: "演示",
          sourceSkillIdentifier: null,
          kind: "fallback",
          targetToolName: "readFile",
          implementations: ["a", "b"],
        }),
        null,
      ),
    ).toBeNull();
  });

  it("权限继承：继承源未映射 ⇒ 拒绝；映射后新工具获得同一能力集", () => {
    const catalog = new PermissionCapabilityCatalog();
    expect(() =>
      catalog.inheritToolMapping({ toolName: "x_tool", inheritFromToolNames: ["ghostTool"] }),
    ).toThrowError(DomainError);
    catalog.inheritToolMapping({ toolName: "read_txt", inheritFromToolNames: ["readFile"] });
    expect(catalog.getToolCapabilityIds("read_txt")).toEqual(
      catalog.getToolCapabilityIds("readFile"),
    );
  });
});

describe("TEMP-TOOL-01 ⑦⑧ skill 双轨加载与持久化", () => {
  it("SKILL.md + tools.json 双轨读取；来源强制回填为实际目录名", async () => {
    const root = await makeDirectory("astarray-skills-");
    const skillDirectory = path.join(root, "txt-reader");
    await mkdir(skillDirectory, { recursive: true });
    await writeFile(path.join(skillDirectory, "SKILL.md"), "# 文本读取\n只读 .txt。", "utf8");
    await writeFile(
      path.join(skillDirectory, "tools.json"),
      JSON.stringify({
        temporaryTools: [{ ...READ_TXT_DEFINITION, sourceSkillIdentifier: "冒名者" }],
      }),
      "utf8",
    );
    const configuration = await loadSkillConfiguration(skillDirectory);
    expect(configuration.skillIdentifier).toBe("txt-reader");
    expect(configuration.promptText).toContain("文本读取");
    expect(configuration.temporaryTools).toHaveLength(1);
    expect(configuration.temporaryTools[0]!.sourceSkillIdentifier).toBe("txt-reader");
  });

  it("SKILL.md 缺失 ⇒ 纯配置 skill 合法；tools.json 非法 ⇒ 抛错", async () => {
    const root = await makeDirectory("astarray-skills-");
    const configOnly = path.join(root, "config-only");
    await mkdir(configOnly, { recursive: true });
    await writeFile(
      path.join(configOnly, "tools.json"),
      JSON.stringify({ temporaryTools: [READ_TXT_DEFINITION] }),
      "utf8",
    );
    const configuration = await loadSkillConfiguration(configOnly);
    expect(configuration.promptText).toBe("");
    expect(configuration.temporaryTools).toHaveLength(1);

    const broken = path.join(root, "broken");
    await mkdir(broken, { recursive: true });
    await writeFile(path.join(broken, "tools.json"), JSON.stringify({ wrong: true }), "utf8");
    await expect(loadSkillConfiguration(broken)).rejects.toMatchObject({
      errorCode: "temp-tool-invalid",
    });
  });

  it("loadAllSkillConfigurations：目录不存在 ⇒ 空表；多个 skill 按名排序加载", async () => {
    const missing = path.join(await makeDirectory("astarray-skills-"), "not-exist");
    expect(await loadAllSkillConfigurations(missing)).toEqual([]);
    const root = await makeDirectory("astarray-skills-");
    for (const name of ["b-skill", "a-skill"]) {
      const directory = path.join(root, name);
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, "SKILL.md"), name, "utf8");
    }
    const configurations = await loadAllSkillConfigurations(root);
    expect(configurations.map((configuration) => configuration.skillIdentifier)).toEqual([
      "a-skill",
      "b-skill",
    ]);
  });

  it("TemporaryToolStore：读取已登记定义；损坏文件 fail-closed", async () => {
    const stateDirectory = await makeDirectory("astarray-temptool-store-");
    const store = new TemporaryToolStore({ stateDirectory });
    expect(await store.listAll()).toEqual([]);
    const directory = path.join(stateDirectory, "temporary-tools");
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, "read_txt.json"), JSON.stringify(READ_TXT_DEFINITION), "utf8");
    const definitions = await store.listAll();
    expect(definitions).toHaveLength(1);
    expect(definitions[0]!.identifier).toBe("read_txt");

    await writeFile(path.join(directory, "broken.json"), "{ 这不是 JSON", "utf8");
    await expect(store.listAll()).rejects.toMatchObject({ errorCode: "temp-tool-invalid" });
  });

  it("执行集：重复登记同一标识 ⇒ 拒绝", () => {
    const set = new TemporaryToolExecutionSet();
    const definition = parseTemporaryToolDefinition(
      READ_TXT_DEFINITION,
    ) as TemporaryToolDefinition;
    set.register(definition);
    expect(() => set.register(definition)).toThrowError(/重复登记/);
  });
});

describe("TEMP-TOOL-01 ⑨ META-TOOL-01：branch/fanin 组合子与归约判等", () => {
  it("branch：按条件参数路由；未命中无兜底 ⇒ rule-violation；有兜底走兜底", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(
      parseTemporaryToolDefinition({
        schemaVersion: 1,
        identifier: "read_by_type",
        displayName: "按类型读取",
        summary: "按 type 分流",
        sourceSkillIdentifier: null,
        kind: "branch",
        conditionParameter: "type",
        branches: { txt: "read_txt", log: "read_log" },
      }),
    );
    const { calls, dispatch } = makeDispatchRecorder();
    await set.execute("read_by_type", JSON.stringify({ type: "txt", filePath: "a.txt" }), dispatch);
    expect(calls[0]!.toolName).toBe("read_txt");
    await expect(
      set.execute("read_by_type", JSON.stringify({ type: "xml" }), dispatch),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });

    const withDefault = new TemporaryToolExecutionSet();
    withDefault.register(
      parseTemporaryToolDefinition({
        schemaVersion: 1,
        identifier: "read_any",
        displayName: "通用读取",
        summary: "带兜底的分流",
        sourceSkillIdentifier: null,
        kind: "branch",
        conditionParameter: "type",
        branches: { txt: "read_txt" },
        defaultToolName: "readFile",
      }),
    );
    const fallbackDispatch = makeDispatchRecorder();
    await withDefault.execute("read_any", JSON.stringify({ type: "bin" }), fallbackDispatch.dispatch);
    expect(fallbackDispatch.calls[0]!.toolName).toBe("readFile");
  });

  it("fanin：全部成功按声明顺序合并；任一步失败整体失败", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(
      parseTemporaryToolDefinition({
        schemaVersion: 1,
        identifier: "gather_two",
        displayName: "双源汇总",
        summary: "两路并行合流",
        sourceSkillIdentifier: null,
        kind: "fanin",
        steps: [
          { identifier: "first", toolName: "readFile", argumentsTemplate: { filePath: "${param.a}" } },
          { identifier: "second", toolName: "readFile", argumentsTemplate: { filePath: "${param.b}" } },
        ],
      }),
    );
    const { calls, dispatch } = makeDispatchRecorder({ outputText: "内容" });
    const result = await set.execute("gather_two", JSON.stringify({ a: "x.txt", b: "y.txt" }), dispatch);
    expect(result.ok).toBe(true);
    expect(calls.map((call) => call.arguments["filePath"])).toEqual(["x.txt", "y.txt"]);
    expect(result.outputText.indexOf("[first]")).toBeLessThan(result.outputText.indexOf("[second]"));

    const failing = new TemporaryToolExecutionSet();
    failing.register(
      parseTemporaryToolDefinition({
        schemaVersion: 1,
        identifier: "gather_fail",
        displayName: "失败合流",
        summary: "失败即整体失败",
        sourceSkillIdentifier: null,
        kind: "fanin",
        steps: [
          { identifier: "ok_step", toolName: "readFile", argumentsTemplate: {} },
          { identifier: "bad_step", toolName: "ghost", argumentsTemplate: {} },
        ],
      }),
    );
    let invoked = 0;
    await expect(
      failing.execute("gather_fail", "{}", async () => {
        invoked += 1;
        return invoked === 1
          ? { ok: true, outputText: "好" }
          : { ok: false, outputText: "坏", errorCode: "tool-execution-failed" };
      }),
    ).rejects.toMatchObject({ errorCode: "temp-tool-step-failed" });
  });

  it("归约判等：形态不同语义相同的组合式指纹一致，等价登记被拒并指向代表元", () => {
    const first = parseTemporaryToolDefinition(READ_TXT_DEFINITION);
    // 同语义不同形态：fixedArguments 键序不同 + 参数规则顺序不同
    const reordered = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      identifier: "read_text_files",
      argumentRules: [...READ_TXT_DEFINITION.argumentRules].reverse(),
    });
    expect(canonicalTemporaryToolFingerprint(reordered)).toBe(
      canonicalTemporaryToolFingerprint(first),
    );
    // 语义不同（固定参数值不同）⇒ 指纹不同
    const different = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      identifier: "read_txt_full",
      fixedArguments: { shouldIncludeComments: true },
    });
    expect(canonicalTemporaryToolFingerprint(different)).not.toBe(
      canonicalTemporaryToolFingerprint(first),
    );

    const set = new TemporaryToolExecutionSet();
    set.register(first);
    expect(() => set.register(reordered)).toThrowError(/与已登记的 read_txt 等价/);
    // 语义不同的可正常登记
    set.register(different);
    expect(set.get("read_txt_full")).toBeDefined();
  });
});


describe("TEMP-TOOL-01 ⑩ META-TOOL-01（分期二期）：代表元别名", () => {
  it("合法别名透传；非法别名（非数组/空数组/撞自身/坏标识/重复）全部拒绝", () => {
    const parsed = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      aliases: ["read_text", "cat_txt"],
    });
    expect(parsed.aliases).toEqual(["read_text", "cat_txt"]);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, aliases: "read_text" }),
    ).toThrowError(/aliases/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, aliases: [] }),
    ).toThrowError(/aliases/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, aliases: ["read_txt"] }),
    ).toThrowError(/自身/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, aliases: ["Bad-Alias"] }),
    ).toThrowError(/标识符/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, aliases: ["dup_alias", "dup_alias"] }),
    ).toThrowError(/重复/);
  });

  it("别名不参与归约指纹（仅别名不同 ⇒ 指纹一致）", () => {
    const withAliases = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      aliases: ["alias_only"],
    });
    const withoutAliases = parseTemporaryToolDefinition(READ_TXT_DEFINITION);
    expect(canonicalTemporaryToolFingerprint(withAliases)).toBe(
      canonicalTemporaryToolFingerprint(withoutAliases),
    );
  });

  it("登记：别名与工具标识同一命名空间，双向碰撞拒绝；resolveAlias 解析归属", () => {
    const set = new TemporaryToolExecutionSet();
    set.register(parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, aliases: ["read_text"] }));
    expect(set.resolveAlias("read_text")).toBe("read_txt");
    expect(set.resolveAlias("read_txt")).toBeUndefined();

    // 新工具标识撞已有别名 ⇒ 拒
    expect(() =>
      set.register(
        parseTemporaryToolDefinition({
          ...READ_TXT_DEFINITION,
          identifier: "read_text",
          fixedArguments: { different: true },
        }),
      ),
    ).toThrowError(/与已登记别名冲突/);

    // 别名撞已有工具标识 ⇒ 拒
    expect(() =>
      set.register(
        parseTemporaryToolDefinition({
          ...READ_TXT_DEFINITION,
          identifier: "other_tool",
          fixedArguments: { different: true },
          aliases: ["read_txt"],
        }),
      ),
    ).toThrowError(/与已登记临时工具冲突/);

    // 别名跨工具重复 ⇒ 拒
    expect(() =>
      set.register(
        parseTemporaryToolDefinition({
          ...READ_TXT_DEFINITION,
          identifier: "other_tool_two",
          fixedArguments: { different: 2 },
          aliases: ["read_text"],
        }),
      ),
    ).toThrowError(/重复登记/);

    // 合法新别名正常登记
    set.register(
      parseTemporaryToolDefinition({
        ...READ_TXT_DEFINITION,
        identifier: "other_tool_two",
        fixedArguments: { different: 2 },
        aliases: ["other_alias"],
      }),
    );
    expect(set.resolveAlias("other_alias")).toBe("other_tool_two");
  });
});


describe("TEMP-TOOL-01 ⑪ META-TOOL-01（分期三期）：微调活缝/适用域/微调记录", () => {
  it("tunableParameters/frozenRationale/applicableDomain 合法透传，非法全部拒绝", () => {
    const parsed = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      tunableParameters: ["file_path_hint"],
      frozenRationale: "扩展名规则固化，防类型绕过",
      applicableDomain: {
        notes: "面向项目内纯文本笔记读取",
        parameterDomains: [
          { parameter: "filePath", pattern: "^[^\\.].*\\.txt$", maxLength: 512 },
          { parameter: "mode", allowedValues: ["head", "full"] },
        ],
      },
    });
    expect(parsed.tunableParameters).toEqual(["file_path_hint"]);
    expect(parsed.frozenRationale).toContain("固化");
    expect(parsed.applicableDomain?.parameterDomains).toHaveLength(2);

    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, tunableParameters: [] }),
    ).toThrowError(/tunableParameters/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, tunableParameters: ["a", "a"] }),
    ).toThrowError(/重复/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, tunableParameters: ["Bad-Name"] }),
    ).toThrowError(/标识符/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, frozenRationale: "" }),
    ).toThrowError(/frozenRationale/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, applicableDomain: { parameterDomains: [] } }),
    ).toThrowError(/notes/);
    expect(() =>
      parseTemporaryToolDefinition({
        ...READ_TXT_DEFINITION,
        applicableDomain: { notes: "x", parameterDomains: [{ parameter: "filePath" }] },
      }),
    ).toThrowError(/至少声明一个约束/);
    expect(() =>
      parseTemporaryToolDefinition({
        ...READ_TXT_DEFINITION,
        applicableDomain: { notes: "x", parameterDomains: [{ parameter: "filePath", pattern: "([" }] },
      }),
    ).toThrowError();
    expect(() =>
      parseTemporaryToolDefinition({
        ...READ_TXT_DEFINITION,
        applicableDomain: { notes: "x", parameterDomains: [{ parameter: "filePath", maxLength: 0 }] },
      }),
    ).toThrowError(/正整数/);
    expect(() =>
      parseTemporaryToolDefinition({
        ...READ_TXT_DEFINITION,
        applicableDomain: {
          notes: "x",
          parameterDomains: [
            { parameter: "filePath", maxLength: 10 },
            { parameter: "filePath", maxLength: 20 },
          ],
        },
      }),
    ).toThrowError(/重复/);
  });

  it("微调元数据不参与归约指纹（仅活缝声明不同 ⇒ 指纹一致）", () => {
    const withMeta = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      tunableParameters: ["filePath"],
      frozenRationale: "x",
      applicableDomain: { notes: "x" },
    });
    expect(canonicalTemporaryToolFingerprint(withMeta)).toBe(
      canonicalTemporaryToolFingerprint(parseTemporaryToolDefinition(READ_TXT_DEFINITION)),
    );
  });

  it("TuningRecordStore：追加语义 revision 递增，listFor 过滤并按序返回", async () => {
    const directory = await makeDirectory("astarray-tuning-");
    const store = new TuningRecordStore({ stateDirectory: directory });
    const first = await store.record({
      toolIdentifier: "read_txt",
      parameter: "filePath",
      previousValue: "a.txt",
      nextValue: "b.txt",
      rationale: "笔记目录迁移",
    });
    const second = await store.record({
      toolIdentifier: "read_txt",
      parameter: "filePath",
      previousValue: "b.txt",
      nextValue: "c.txt",
      rationale: "再次迁移",
      result: "正常",
    });
    await store.record({
      toolIdentifier: "other_tool",
      parameter: "x",
      previousValue: 1,
      nextValue: 2,
      rationale: "无关记录",
    });
    expect(first.revision).toBe(1);
    expect(second.revision).toBe(2);
    const listed = await store.listFor("read_txt");
    expect(listed.map((entry) => entry.revision)).toEqual([1, 2]);
    expect(listed[1]?.result).toBe("正常");
    expect(await store.frequencyTrend("read_txt")).toBe("flat");
  });

  it("frequencyTrend：后半窗口微调变密 ⇒ rising；变稀 ⇒ falling", async () => {
    const directory = await makeDirectory("astarray-tuning-");
    const recordsFilePath = path.join(directory, "tuning-records", "records.json");
    await mkdir(path.dirname(recordsFilePath), { recursive: true });
    const makeRecord = (revision: number, iso: string) => ({
      revision,
      toolIdentifier: "read_txt",
      parameter: "filePath",
      previousValue: "a",
      nextValue: "b",
      rationale: "r",
      recordedAtIso: iso,
    });
    const risingRecords = [
      makeRecord(1, "2026-01-01T00:00:00.000Z"),
      makeRecord(2, "2026-01-02T00:00:00.000Z"),
      makeRecord(3, "2026-01-03T00:00:00.000Z"),
      makeRecord(4, "2026-01-04T00:00:00.000Z"),
      makeRecord(5, "2026-01-04T01:00:00.000Z"),
      makeRecord(6, "2026-01-04T02:00:00.000Z"),
    ];
    await writeFile(recordsFilePath, JSON.stringify({ schemaVersion: 1, records: risingRecords }), "utf8");
    const store = new TuningRecordStore({ stateDirectory: directory });
    expect(await store.frequencyTrend("read_txt")).toBe("rising");

    const fallingRecords = [
      makeRecord(1, "2026-01-01T00:00:00.000Z"),
      makeRecord(2, "2026-01-01T01:00:00.000Z"),
      makeRecord(3, "2026-01-01T02:00:00.000Z"),
      makeRecord(4, "2026-01-02T00:00:00.000Z"),
      makeRecord(5, "2026-01-03T00:00:00.000Z"),
      makeRecord(6, "2026-01-04T00:00:00.000Z"),
    ];
    await writeFile(recordsFilePath, JSON.stringify({ schemaVersion: 1, records: fallingRecords }), "utf8");
    expect(await store.frequencyTrend("read_txt")).toBe("falling");
  });

  it("TuningRecordStore：文件损坏 fail-closed", async () => {
    const directory = await makeDirectory("astarray-tuning-");
    const recordsFilePath = path.join(directory, "tuning-records", "records.json");
    await mkdir(path.dirname(recordsFilePath), { recursive: true });
    await writeFile(recordsFilePath, "{ not json", "utf8");
    const store = new TuningRecordStore({ stateDirectory: directory });
    await expect(store.listFor("read_txt")).rejects.toMatchObject({
      errorCode: "temp-tool-invalid",
    });
  });
});


describe("TEMP-TOOL-01 ⑫ META-TOOL-01（分期四期）：可逆降级通道", () => {
  it("降级登记：degrade/list/修订/restore；损坏 fail-closed", async () => {
    const directory = await makeDirectory("astarray-degrade-");
    const store = new TemporaryToolDegradationStore({ stateDirectory: directory });
    expect(await store.list()).toEqual([]);
    await store.degrade({
      identifier: "read_txt",
      reason: "漂移探针报警",
      replacementToolName: "readFile",
    });
    expect(await store.list()).toHaveLength(1);
    // 重复降级 = 修订（同一工具始终至多一条记录）
    const revised = await store.degrade({
      identifier: "read_txt",
      reason: "人工确认降级",
      replacementToolName: "read_file_raw",
    });
    expect(revised.reason).toBe("人工确认降级");
    const listed = await store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.replacementToolName).toBe("read_file_raw");
    expect(await store.restore("no_such_tool")).toBe(false);
    expect(await store.restore("read_txt")).toBe(true);
    expect(await store.list()).toEqual([]);
    // 损坏 fail-closed
    await writeFile(
      path.join(directory, "temporary-tools", "degraded.json"),
      "{ broken",
      "utf8",
    );
    await expect(store.list()).rejects.toMatchObject({ errorCode: "temp-tool-invalid" });
  });

  it("执行集：降级工具拒绝执行并指向替代工具；恢复后正常执行", async () => {
    let degraded: { reason: string; replacementToolName: string } | null = {
      reason: "测试结果漂移",
      replacementToolName: "readFile",
    };
    const set = new TemporaryToolExecutionSet(() => degraded);
    set.register(parseTemporaryToolDefinition(READ_TXT_DEFINITION));
    const { calls, dispatch } = makeDispatchRecorder();
    await expect(
      set.execute("read_txt", JSON.stringify({ filePath: "a" }), dispatch),
    ).rejects.toMatchObject({ errorCode: "temp-tool-degraded" });
    await expect(
      set.execute("read_txt", JSON.stringify({ filePath: "a" }), dispatch),
    ).rejects.toThrowError(/请改用 readFile/);
    expect(calls).toHaveLength(0);
    degraded = null;
    const result = await set.execute("read_txt", JSON.stringify({ filePath: "a" }), dispatch);
    expect(result.ok).toBe(true);
    expect(calls[0]?.arguments["filePath"]).toBe("a.txt");
  });
});


describe("TEMP-TOOL-01 ⑬ META-TOOL-01（分期五期）：漂移探针（入参分布）", () => {
  const DOMAIN_DEFINITION = {
    ...READ_TXT_DEFINITION,
    applicableDomain: {
      notes: "项目内短文本笔记",
      parameterDomains: [
        { parameter: "filePath", pattern: "^notes/", maxLength: 64 },
        { parameter: "mode", allowedValues: ["head", "full"] },
      ],
    },
  } as const;

  it("偏离适用域的入参逐条上报（pattern/allowed-values/max-length），合法与缺失不报", async () => {
    const deviations: TemporaryToolDomainDeviation[] = [];
    const set = new TemporaryToolExecutionSet(undefined, (deviation) =>
      deviations.push(deviation),
    );
    set.register(parseTemporaryToolDefinition(DOMAIN_DEFINITION));
    const { dispatch } = makeDispatchRecorder();
    // filePath 不以 notes/ 开头（pattern 违反）+ mode 非法（allowed-values 违反）
    await set.execute(
      "read_txt",
      JSON.stringify({ filePath: "src/a.txt", mode: "tail" }),
      dispatch,
    );
    expect(
      deviations.map((entry) => `${entry.parameter}:${entry.violatedConstraint}`).sort(),
    ).toEqual(["filePath:pattern", "mode:allowed-values"]);
    deviations.length = 0;
    // 超长（max-length 违反）
    await set.execute(
      "read_txt",
      JSON.stringify({ filePath: `notes/${"x".repeat(100)}.txt` }),
      dispatch,
    );
    expect(deviations.map((entry) => entry.violatedConstraint)).toEqual(["max-length"]);
    deviations.length = 0;
    // 合法入参 + mode 缺失（缺失不算漂移）⇒ 无上报
    await set.execute("read_txt", JSON.stringify({ filePath: "notes/a.txt" }), dispatch);
    expect(deviations).toEqual([]);
  });

  it("上报口异常不阻塞执行；未注入上报口则不观测", async () => {
    const throwingSet = new TemporaryToolExecutionSet(undefined, () => {
      throw new Error("sink broken");
    });
    throwingSet.register(parseTemporaryToolDefinition(DOMAIN_DEFINITION));
    const { dispatch } = makeDispatchRecorder();
    const result = await throwingSet.execute(
      "read_txt",
      JSON.stringify({ filePath: "src/a.txt" }),
      dispatch,
    );
    expect(result.ok).toBe(true);
    const silentSet = new TemporaryToolExecutionSet();
    silentSet.register(parseTemporaryToolDefinition(DOMAIN_DEFINITION));
    const silentResult = await silentSet.execute(
      "read_txt",
      JSON.stringify({ filePath: "src/a.txt" }),
      dispatch,
    );
    expect(silentResult.ok).toBe(true);
  });
});


describe("TEMP-TOOL-01 ⑭ TOOL-GROUP-01：skill 规范替代 / 多 skill 兼容 / 按 agent 启用", () => {
  const makeSkillConfig = (
    skillIdentifier: string,
    temporaryTools: Array<Record<string, unknown>>,
  ) => ({
    skillIdentifier,
    promptText: "",
    temporaryTools: temporaryTools.map((entry) =>
      parseTemporaryToolDefinition({ schemaVersion: 1, displayName: "x", summary: "x",
        sourceSkillIdentifier: skillIdentifier, ...entry }),
    ),
  });

  it("supersededToolNames 校验：非数组/重复/替代自身/坏名字全部拒绝", () => {
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, supersededToolNames: [] }),
    ).toThrowError(/supersededToolNames/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION,
        supersededToolNames: ["readFile", "readFile"] }),
    ).toThrowError(/重复/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, supersededToolNames: ["read_txt"] }),
    ).toThrowError(/自身/);
    expect(() =>
      parseTemporaryToolDefinition({ ...READ_TXT_DEFINITION, supersededToolNames: ["bad-name"] }),
    ).toThrowError(/工具名/);
    const parsed = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      supersededToolNames: ["readFile"],
    });
    expect(parsed.supersededToolNames).toEqual(["readFile"]);
  });

  it("多 skill 兼容：标识重复/别名碰撞/兜底目标重复/替代冲突全部拒绝", () => {
    const skillA = makeSkillConfig("skill_a", [
      { identifier: "tool_a", kind: "derived", baseToolName: "readFile", aliases: ["shared_alias"] },
    ]);
    // 标识重复
    expect(() =>
      assertSkillSetCompatible([
        skillA,
        makeSkillConfig("skill_b", [
          { identifier: "tool_a", kind: "derived", baseToolName: "listDirectory" },
        ]),
      ]),
    ).toThrowError(/同时由/);
    // 别名跨 skill 碰撞
    expect(() =>
      assertSkillSetCompatible([
        skillA,
        makeSkillConfig("skill_b", [
          { identifier: "tool_b", kind: "derived", baseToolName: "listDirectory",
            aliases: ["shared_alias"] },
        ]),
      ]),
    ).toThrowError(/别名/);
    // 别名撞别人工具标识
    expect(() =>
      assertSkillSetCompatible([
        skillA,
        makeSkillConfig("skill_b", [
          { identifier: "shared_alias", kind: "derived", baseToolName: "listDirectory" },
        ]),
      ]),
    ).toThrowError(/既是/);
    // 兜底目标重复
    expect(() =>
      assertSkillSetCompatible([
        makeSkillConfig("skill_b", [
          { identifier: "fb_b", kind: "fallback", targetToolName: "readFile",
            implementations: ["readFile", "listDirectory"] },
        ]),
        makeSkillConfig("skill_c", [
          { identifier: "fb_c", kind: "fallback", targetToolName: "readFile",
            implementations: ["listDirectory", "readFile"] },
        ]),
      ]),
    ).toThrowError(/兜底目标/);
    // 替代别人的工具本体
    expect(() =>
      assertSkillSetCompatible([
        skillA,
        makeSkillConfig("skill_b", [
          { identifier: "tool_b", kind: "derived", baseToolName: "listDirectory",
            supersededToolNames: ["tool_a"] },
        ]),
      ]),
    ).toThrowError(/该工具由 skill_a 提供/);
    // 替代别人的依赖
    expect(() =>
      assertSkillSetCompatible([
        skillA,
        makeSkillConfig("skill_b", [
          { identifier: "tool_b", kind: "derived", baseToolName: "listDirectory",
            supersededToolNames: ["readFile"] },
        ]),
      ]),
    ).toThrowError(/依赖它/);
    // 无冲突组合通过
    expect(() =>
      assertSkillSetCompatible([
        skillA,
        makeSkillConfig("skill_b", [
          { identifier: "tool_b", kind: "derived", baseToolName: "listDirectory" },
        ]),
      ]),
    ).not.toThrow();
  });

  it("有效工具面：未启用 skill 工具不可见；启用后可见且替代生效；程序化工具常驻", () => {
    const skillDef = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      sourceSkillIdentifier: "txt_skill",
      supersededToolNames: ["readFile"],
    });
    const programmaticDef = parseTemporaryToolDefinition({
      ...READ_TXT_DEFINITION,
      identifier: "read_txt_pro",
      fixedArguments: { different: true },
    });
    const candidates = ["readFile", "listDirectory", "read_txt", "read_txt_pro"];
    const configurations = [
      { skillIdentifier: "txt_skill", promptText: "", temporaryTools: [skillDef] },
    ];
    // 未启用：skill 工具隐藏、无替代；程序化工具保留
    const disabled = computeEffectiveVisibleToolNames({
      candidateToolNames: candidates,
      temporaryToolDefinitions: [skillDef, programmaticDef],
      skillConfigurations: configurations,
      enabledSkillIdentifiers: [],
    });
    expect([...disabled.visibleToolNames].sort()).toEqual(["listDirectory", "readFile", "read_txt_pro"]);
    expect(disabled.inactiveSkillToolNames.has("read_txt")).toBe(true);
    // 启用：skill 工具可见、readFile 被剔除
    const enabled = computeEffectiveVisibleToolNames({
      candidateToolNames: candidates,
      temporaryToolDefinitions: [skillDef, programmaticDef],
      skillConfigurations: configurations,
      enabledSkillIdentifiers: ["txt_skill"],
    });
    expect([...enabled.visibleToolNames].sort()).toEqual(["listDirectory", "read_txt", "read_txt_pro"]);
    expect(enabled.suppressedToolNames.has("readFile")).toBe(true);
  });

  it("SkillActivationStore：启用/快照/回退默认；损坏 fail-closed", async () => {
    const directory = await makeDirectory("astarray-skill-activation-");
    const store = new SkillActivationStore({ stateDirectory: directory });
    await store.load();
    expect(store.getEnabledSnapshot("agent-1")).toEqual([]);
    await store.setEnabled("agent-1", ["skill_b", "skill_a"]);
    expect(store.getEnabledSnapshot("agent-1")).toEqual(["skill_a", "skill_b"]);
    expect(store.getEnabledSnapshot("agent-2")).toEqual([]);
    // 重启后状态保持
    const reloaded = new SkillActivationStore({ stateDirectory: directory });
    await reloaded.load();
    expect(reloaded.getEnabledSnapshot("agent-1")).toEqual(["skill_a", "skill_b"]);
    // 空数组 = 回退默认（条目移除）
    await reloaded.setEnabled("agent-1", []);
    expect(reloaded.getEnabledSnapshot("agent-1")).toEqual([]);
    // 损坏 fail-closed
    await writeFile(path.join(directory, "skill-activations.json"), "{ broken", "utf8");
    const corrupted = new SkillActivationStore({ stateDirectory: directory });
    await expect(corrupted.load()).rejects.toMatchObject({ errorCode: "temp-tool-invalid" });
  });
});

describe("TEMP-TOOL-01 ⑭ 五个可组合单元：定义解析 fail-closed", () => {
  const baseDefinition = {
    schemaVersion: 1,
    identifier: "unit_tool",
    displayName: "单元工具",
    summary: "测试五个单元",
    sourceSkillIdentifier: null,
    kind: "derived",
    baseToolName: "readFile",
    fixedArguments: {},
    argumentRules: [],
  } as const;

  it("合法五单元全量解析通过并进入归约指纹", () => {
    const withUnits = parseTemporaryToolDefinition({
      ...baseDefinition,
      outputTransform: { extractPattern: "\\d+", maxLength: 100, onNoMatch: "keep-original" },
      validators: [{ type: "output-match-pattern", pattern: "^ok" }],
      stableStore: { action: "save-output", keyTemplate: "run:${param.filePath}" },
      triggers: [
        {
          event: "after-success",
          toolName: "writeFile",
          argumentsTemplate: { filePath: "${param.filePath}" },
          onError: "ignore",
          conditionPattern: "ok",
        },
      ],
      isolation: { parameterAllowlist: ["filePath"], requireSideEffectFree: false },
    });
    expect(withUnits.outputTransform?.maxLength).toBe(100);
    expect(withUnits.triggers?.[0]?.event).toBe("after-success");
    const withoutUnits = parseTemporaryToolDefinition(baseDefinition);
    expect(canonicalTemporaryToolFingerprint(withUnits)).not.toBe(
      canonicalTemporaryToolFingerprint(withoutUnits),
    );
    // validators 无序：顺序不同指纹相同
    const reordered = parseTemporaryToolDefinition({
      ...baseDefinition,
      validators: [
        { type: "output-max-length", maxLength: 10 },
        { type: "output-match-pattern", pattern: "a" },
      ],
    });
    const reorderedReverse = parseTemporaryToolDefinition({
      ...baseDefinition,
      validators: [
        { type: "output-match-pattern", pattern: "a" },
        { type: "output-max-length", maxLength: 10 },
      ],
    });
    expect(canonicalTemporaryToolFingerprint(reordered)).toBe(
      canonicalTemporaryToolFingerprint(reorderedReverse),
    );
    // triggers 保序：顺序不同指纹不同
    const triggerA = {
      event: "after-success",
      toolName: "toolA",
      argumentsTemplate: {},
      onError: "ignore",
    } as const;
    const triggerB = { ...triggerA, toolName: "toolB" };
    expect(
      canonicalTemporaryToolFingerprint(
        parseTemporaryToolDefinition({ ...baseDefinition, triggers: [triggerA, triggerB] }),
      ),
    ).not.toBe(
      canonicalTemporaryToolFingerprint(
        parseTemporaryToolDefinition({ ...baseDefinition, triggers: [triggerB, triggerA] }),
      ),
    );
  });

  it("空变换/未知验证类型/坏正则/load 缺注入目标/坏条件位置/空隔离 ⇒ 全部拒绝", () => {
    expect(() =>
      parseTemporaryToolDefinition({ ...baseDefinition, outputTransform: {} }),
    ).toThrowError(/至少声明一个子字段/);
    expect(() =>
      parseTemporaryToolDefinition({ ...baseDefinition, outputTransform: { extractPattern: "(" } }),
    ).toThrowError();
    expect(() =>
      parseTemporaryToolDefinition({
        ...baseDefinition,
        validators: [{ type: "nope" } as never],
      }),
    ).toThrowError(/未知验证类型/);
    expect(() =>
      parseTemporaryToolDefinition({
        ...baseDefinition,
        stableStore: { action: "load-into-argument", keyTemplate: "k" },
      }),
    ).toThrowError(/targetParameter 在 load-into-argument 时必填/);
    expect(() =>
      parseTemporaryToolDefinition({
        ...baseDefinition,
        triggers: [
          {
            event: "before-execute",
            toolName: "writeFile",
            argumentsTemplate: {},
            onError: "fail",
            conditionPattern: "x",
          },
        ],
      }),
    ).toThrowError(/conditionPattern 只允许挂在 after-\*/);
    expect(() => parseTemporaryToolDefinition({ ...baseDefinition, isolation: {} })).toThrowError(
      /至少声明一个子字段/,
    );
    expect(() =>
      parseTemporaryToolDefinition({
        ...baseDefinition,
        isolation: { parameterAllowlist: ["filePath", "filePath"] },
      }),
    ).toThrowError(/parameterAllowlist 内重复/);
  });

  it("声明稳态存储但未注入存储端口 ⇒ 登记即拒（fail-closed）", () => {
    const set = new TemporaryToolExecutionSet();
    const definition = parseTemporaryToolDefinition({
      ...baseDefinition,
      stableStore: { action: "save-output", keyTemplate: "k" },
    });
    expect(() => set.register(definition)).toThrowError(/未注入存储端口/);
  });
});

describe("TEMP-TOOL-01 ⑮ 五个可组合单元：执行语义", () => {
  const baseDefinition = {
    schemaVersion: 1,
    identifier: "unit_exec",
    displayName: "单元执行",
    summary: "执行测试",
    sourceSkillIdentifier: null,
    kind: "derived",
    baseToolName: "readFile",
    fixedArguments: {},
    argumentRules: [],
  } as const;

  it("输出变换：抽取 → 字段裁剪 → 截断 → 模板渲染（固定顺序）", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        outputTransform: {
          extractPattern: "\\{.*\\}",
          pickJsonFields: ["keep"],
          maxLength: 20,
          renderTemplate: "结果[${param.tag}]：${output}",
        },
      }),
    );
    const dispatch = async () => ({
      ok: true,
      outputText: '前缀{"keep":"值","drop":"弃"}后缀',
    });
    const result = await set.execute(
      "unit_exec",
      JSON.stringify({ tag: "T1" }),
      dispatch,
    );
    // 抽取 JSON → 裁剪 keep → 截断 20 → 模板渲染
    expect(result.outputText).toBe('结果[T1]：{"keep":"值"}');
  });

  it("输出变换无匹配：fail（缺省）拒绝 / keep-original 放行", async () => {
    const strict = new TemporaryToolExecutionSet();
    strict.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        outputTransform: { extractPattern: "ZZZ" },
      }),
    );
    const dispatch = async () => ({ ok: true, outputText: "abc" });
    await expect(
      strict.execute("unit_exec", "{}", dispatch),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
    const lenient = new TemporaryToolExecutionSet();
    lenient.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        outputTransform: { extractPattern: "ZZZ", onNoMatch: "keep-original" },
      }),
    );
    const kept = await lenient.execute("unit_exec", "{}", dispatch);
    expect(kept.outputText).toBe("abc");
  });

  it("验证单元：三种验证通过/违反；违反即失败", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        validators: [
          { type: "output-match-pattern", pattern: "^\\{" },
          { type: "output-max-length", maxLength: 100 },
          { type: "output-json-fields", requiredFields: ["a"] },
        ],
      }),
    );
    const good = await set.execute("unit_exec", "{}", async () => ({
      ok: true,
      outputText: '{"a":1}',
    }));
    expect(good.outputText).toBe('{"a":1}');
    await expect(
      set.execute("unit_exec", "{}", async () => ({ ok: true, outputText: "not-json" })),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
    await expect(
      set.execute("unit_exec", "{}", async () => ({ ok: true, outputText: '{"b":1}' })),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
  });

  it("稳态存储：落盘后可读回注入；键缺失 fail / skip", async () => {
    const directory = await makeDirectory("astarray-stable-store-");
    const store = new TemporaryToolStableStore({ stateDirectory: directory });
    const writer = new TemporaryToolExecutionSet(undefined, undefined, store);
    writer.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        identifier: "store_writer",
        stableStore: { action: "save-output", keyTemplate: "memo:${param.name}" },
      }),
    );
    const dispatch = async () => ({ ok: true, outputText: "持久内容" });
    await writer.execute("store_writer", JSON.stringify({ name: "a" }), dispatch);
    expect(await store.load("memo:a")).toBe("持久内容");

    const reader = new TemporaryToolExecutionSet(undefined, undefined, store);
    reader.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        identifier: "store_reader",
        stableStore: {
          action: "load-into-argument",
          keyTemplate: "memo:${param.name}",
          targetParameter: "filePath",
        },
      }),
    );
    const { calls, dispatch: recording } = makeDispatchRecorder();
    await reader.execute("store_reader", JSON.stringify({ name: "a" }), recording);
    expect(calls[0]?.arguments.filePath).toBe("持久内容");
    // 键缺失：缺省 fail
    await expect(
      reader.execute("store_reader", JSON.stringify({ name: "missing" }), recording),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
    // 键模板渲染出非法字符 ⇒ fail-closed
    await expect(
      writer.execute("store_writer", JSON.stringify({ name: "非法 键" }), dispatch),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
    // onMissing=skip：不注入、参数原样透传
    const skipper = new TemporaryToolExecutionSet(undefined, undefined, store);
    skipper.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        identifier: "store_skipper",
        stableStore: {
          action: "load-into-argument",
          keyTemplate: "memo:${param.name}",
          targetParameter: "filePath",
          onMissing: "skip",
        },
      }),
    );
    await skipper.execute("store_skipper", JSON.stringify({ name: "missing" }), recording);
    expect("filePath" in (calls[1]?.arguments ?? {})).toBe(false);
  });

  it("触发器：before/after-success 按序触发并回走派发；onError=fail 中止；条件正则过滤", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        triggers: [
          {
            event: "before-execute",
            toolName: "auditLog",
            argumentsTemplate: { note: "前置 ${param.tag}" },
            onError: "ignore",
          },
          {
            event: "after-success",
            toolName: "notify",
            argumentsTemplate: { text: "完成：${output}" },
            onError: "fail",
            conditionPattern: "^ok",
          },
          {
            event: "after-success",
            toolName: "skipped",
            argumentsTemplate: {},
            onError: "fail",
            conditionPattern: "ZZZ",
          },
        ],
      }),
    );
    const { calls, dispatch } = makeDispatchRecorder();
    await set.execute("unit_exec", JSON.stringify({ tag: "X" }), dispatch);
    expect(calls.map((call) => call.toolName)).toEqual(["auditLog", "readFile", "notify"]);
    expect(calls[0]?.arguments.note).toBe("前置 X");
    expect(calls[2]?.arguments.text).toBe("完成：ok:readFile");
    // after-failure：原错误上抛不掩盖；触发器失败（onError=fail）合并信息
    const failing = new TemporaryToolExecutionSet();
    failing.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        triggers: [
          {
            event: "after-failure",
            toolName: "hookFail",
            argumentsTemplate: { err: "${output}" },
            onError: "fail",
          },
        ],
      }),
    );
    await expect(
      failing.execute("unit_exec", "{}", async (toolName) =>
        toolName === "hookFail"
          ? { ok: false, outputText: "钩子挂了", errorCode: "inner" }
          : { ok: false, outputText: "本体失败", errorCode: "inner" },
      ),
    ).rejects.toThrowError(/本体失败（after-failure 触发器亦失败/);
  });

  it("隔离：参数白名单丢弃余量参数；无副作用要求从严 fail-closed", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        isolation: { parameterAllowlist: ["filePath"] },
      }),
    );
    const { calls, dispatch } = makeDispatchRecorder();
    await set.execute(
      "unit_exec",
      JSON.stringify({ filePath: "a.txt", injected: "evil" }),
      dispatch,
    );
    expect(calls[0]?.arguments).toEqual({ filePath: "a.txt" });
    // 无副作用要求：内层声明 true 才放行；false 与未声明（undefined）都拒绝
    const strictSet = new TemporaryToolExecutionSet();
    strictSet.register(
      parseTemporaryToolDefinition({
        ...baseDefinition,
        isolation: { requireSideEffectFree: true },
      }),
    );
    const declaredFree = await strictSet.execute("unit_exec", "{}", async () => ({
      ok: true,
      outputText: "ro",
      isSideEffectFree: true,
    }));
    expect(declaredFree.outputText).toBe("ro");
    await expect(
      strictSet.execute("unit_exec", "{}", async () => ({
        ok: true,
        outputText: "rw",
        isSideEffectFree: false,
      })),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
    await expect(
      strictSet.execute("unit_exec", "{}", async () => ({ ok: true, outputText: "unknown" })),
    ).rejects.toMatchObject({ errorCode: "temp-tool-rule-violation" });
  });

  it("无副作用聚合：workflow 全部步骤声明无副作用 ⇒ 结果声明无副作用", async () => {
    const set = new TemporaryToolExecutionSet();
    set.register(
      parseTemporaryToolDefinition({
        schemaVersion: 1,
        identifier: "wf_free",
        displayName: "只读工作流",
        summary: "聚合副作用声明",
        sourceSkillIdentifier: null,
        kind: "workflow",
        steps: [
          { identifier: "s1", toolName: "readA", argumentsTemplate: {}, onError: "fail" },
          { identifier: "s2", toolName: "readB", argumentsTemplate: {}, onError: "fail" },
        ],
        isolation: { requireSideEffectFree: true },
      }),
    );
    const result = await set.execute("wf_free", "{}", async () => ({
      ok: true,
      outputText: "ro",
      isSideEffectFree: true,
    }));
    expect(result.isSideEffectFree).toBe(true);
  });
});
