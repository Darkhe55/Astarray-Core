# 架构原理：工具系统（元工具、工具索引与能力门控）

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇把容易混在一起的四个概念拆开：**工具注册与描述面**、**元工具/别名与工具格（META-TOOL-01）**、**临时工具与 Skill 双轨**、**工具索引模式（TOOL-INDEX-01）**，最后串起能力门控。主要代码：`tools/builtins.ts`、`tools/registry.ts`、`tools/temporary-tools.ts`、`tools/tool-lattice.ts`、`tools/tool-index.ts`、`tools/tool-lattice.ts`、`runtime/tool-loop.ts`、`application/application-runtime.ts`。

## 1. 工具描述符契约与 `ToolRegistry`

### 1.1 `ToolDescriptor` 关键字段

定义在 `packages/core/src/core/types.ts`（`ToolDescriptor`）与 `builtins.ts`：

- `name`：工具函数名；模型函数名校验限制（Orchestrator 中的委派工具用下划线 `agent_delegate`，内置工具多为 camelCase 如 `readFile`）。
- `category: ToolCategory`：`"readonly" | "restricted" | "forbidden"`。它是旧类别维度与元数据展示维度之一；**生产自定义权限裁决主要看能力目录 `capabilityId`**（见 [权限裁决链路](permission-chain.md)）。
- `mutationKind: ToolMutationKind`：`"none"`、`"create-only"`，以及破坏性集合（`DESTRUCTIVE_TOOL_MUTATION_KINDS`：`delete-resource`、`delete-content`、`overwrite`、`replace`、`truncate`、`delete-protected-backup`）。注释与代码均说明「除 `none`/`create-only` 外均属破坏性变更」。
- `backupPolicy: ToolBackupPolicy`：`"not-required"` / `"automatic-preimage"` / `"protected-vault-deletion"`。**注册硬门禁**：`ToolRegistry.register` 对破坏性 `mutationKind` 强制要求 `backupPolicy === "automatic-preimage"`（唯一例外 `delete-protected-backup` 要求 `protected-vault-deletion` + `authorizationPolicy: "backup-deletion"`），不满足直接 throw 拒绝注册。
- `authorizationPolicy`：`"standard" | "backup-vault-action" | "backup-deletion"`。
- `inputSchema`：JSON Schema 对象（工具循环/模型声明与部分运行时参数校验用；`validateToolActionArguments` 对 `processExecution`、`readFile` 等做逐 action 参数键白名单校验）。
- `isIdempotent: boolean`、`supportedTaskTypes`、`toolGroup?`、`summary`。

### 1.2 内置与自定义工具的区分

`BUILTIN_TOOL_DESCRIPTORS`（`builtins.ts` 第 282 行起）共 **16 个内置描述符**（不含文件里独立声明的 `RECALL_CLOSED_CONTEXT_TOOL_DESCRIPTOR`）：

`readFile`、`listDirectory`、`writeFileTemporary`、`createProjectFile`、`registerArtifactManifest`、`replaceFileContent`、`backupVault`、`deleteBackup`、`taskSequenceStatus`、`replyToTaskPublisher`、`closeCentralTask`、`searchProjectText`、`gitReadonlyView`、`factVerification`、`proposeEnvironment`、`processExecution`。

注意两点：
- `BUILTIN_TOOL_DESCRIPTORS` 的工具有 `executeBuiltinTool` 内置实现分支；**自定义处理器工具不能加进 `BUILTIN_TOOL_DESCRIPTORS`**（否则 `PolicyWrapper` 见它是 builtin 会优先走 `executeBuiltinTool` 报「未知内置工具」——`builtins.ts` 对 `recallClosedContext` 的注释专门解释了这一点）。自定义工具像 `proposeGoal`、`recallClosedContext`、`webSearch`、`paintCompose`（按实验）、`diagnosticClusters`（按实验）、`searchTools`/`describeTools`、`sense_*`（四个）一样，**单独 `registry.register` + 在 `PolicyWrapper` 的 `customToolHandlers` 中提供实现**。
- `PolicyWrapper.executeWithRetryOnAbort` 分派顺序：先解析 `toolFallbackOrderProvider` 兜底顺序表，再查 `BUILTIN_TOOL_DESCRIPTORS` 走 `executeBuiltinTool`，否则查 `customToolHandlers.get(toolName)` 调自定义处理器；都没有则返回 `工具 ... 未提供实现`。所有自定义处理器都是在 `PolicyWrapper` 校验过注册、Worker 子集、安装门禁和权限之后才被调用，**不是旁路**（AUDIT-REPAIR-01 对 `proposeGoal` 曾绕过端口的教训就是去掉旁路）。

### 1.3 `ToolRegistry` 的三层隐藏与别名

`registry.ts` 对描述符分三个维度过滤：

| 集合 | 效果 |
|---|---|
| `previewHiddenToolNames`（`isHiddenFromPreview: true`） | 不进 `getPreviewDescriptors()`（主 Agent 预览面，只含 name+summary）；仍进 `getFullDescriptors()` 且可执行。例：`proposeGoal`、`recallClosedContext`、`sense_*` 四件套 |
| `fullHiddenToolNames`（`isHiddenFromFull: true`，如临时工具已降级） | **不进 `getFullDescriptors()` 也不进 `getPreviewDescriptors()`**，但仍留在注册表（权限映射与审计连续）。调用已降级临时工具由临时工具机制抛 `temp-tool-degraded` |
| `modelHiddenToolNames`（`isHiddenFromModel: true` 或 `setHiddenFromModel`） | 不进 `getPreviewDescriptors()` **也不进 `getFullDescriptors()`**（设计语义：默认不向模型暴露但仍可按运行时装配层显式允许列表执行，权限/审计不受影响）。典型实例：`webSearch` 在 `web-search.json` 的 `mode !== "custom"` 时以 `{ isHiddenFromModel: true }` 注册（`mode: "off"` 关闭；`vendor` 用厂商原生搜索注入，不再把 harness `webSearch` 工具暴露给模型造成双入口） |

## 2. 临时工具与 Skill 双轨（`TEMP-TOOL-01`）

### 2.1 Skill 双轨文件

Skill 根目录为 `<stateDirectory>/skills/`（`application-runtime.ts` `path.join(stateDirectory, "skills")`），每个子目录是一个 skill：

- `<state>/skills/<skillId>/SKILL.md`：**提示词轨**。缺失是合法的（纯配置 skill）；合并正文作为 skill 提示词在**启动时一次性快照**注入上下文提示词轨——`application-runtime.ts` 注释明确「skill 提示词改动需重启会话/runtime 生效（启动时一次性加载）」。
- `<state>/skills/<skillId>/tools.json`：**配置轨**。文件顶层必须是含 `temporaryTools` 数组的对象（缺 `temporaryTools` 数组或 JSON 非法抛 `DomainError("temp-tool-invalid")` fail-closed，不静默当空配置）；缺失 `tools.json` 是合法的纯提示词 skill。

### 2.2 临时工具 6 种形态（`TemporaryToolDefinition` 联合）

源码 `temporary-tools.ts`（约 256–293 行）定义的联合共 **6 种 `kind`**，标识符 `identifier` 必须匹配 `/^[a-z][a-z0-9_]{0,63}$/`（小写字母开头蛇形命名）：

| `kind` | 关键字段（源码核实） | 执行/权限要点 |
|---|---|---|
| `derived` | `baseToolName`、`fixedArguments`、`argumentRules` | 基于基础工具的固定参数派生变体；`argumentRules` 做参数校验（规则违规报 `temp-tool-rule-violation`） |
| `extended` | `baseToolName`、`fixedArguments`、`argumentRules`、`extraParameters` | 在 derived 基础上声明额外线参数 `extraParameters` 透传给基础工具 |
| `workflow` | `steps: TemporaryWorkflowStep[]` | 顺序工作流步骤执行；步骤失败按 `onError` 处理（失败触发 `after-failure` 单元；失败码 `temp-tool-step-failed`） |
| `branch` | `conditionParameter`（条件参数名）、`branches`（条件字符串值 → 目标工具名映射）、`defaultToolName?`（可选兜底） | 按条件参数值选分支目标；未命中且无 `defaultToolName` 时按规则拒绝（`temp-tool-rule-violation` 语义） |
| `fanin` | `steps: TemporaryFanInStep[]` | 并行合流：源码注释「全部步骤成功才成功，输出按声明顺序合并」 |
| `fallback` | `targetToolName`、`implementations: string[]`（兜底顺序表；元素等于目标工具名自身表示原始实现） | 同名兜底工具：注册为 fallback 描述符后由 `PolicyWrapper` 的 `toolFallbackOrderProvider` 展开顺序表逐个尝试（嵌套深度防循环） |

### 2.3 临时工具执行与权限继承

- 临时工具定义可挂 `trigger`（时序触发器：`on-schedule` / `on-event`，以及执行管线内触发器），`delivery`（`mode: "user" | "agent"`，绑定 `projectIdentifier` 等）**只允许挂在 `on-schedule`/`on-event` 触发器上**（`temporary-tools.ts` 校验第 603 行附近）。触发失败一律写软件端 `MonitoringAlertStore` 告警（成功 `mode: "user"` 写 `MonitoringMessageStore` 气泡、`mode: "agent"` 走回灌桥；`delivery` 声明了但 `deliverySink` 未装配时调度器拒绝启动/报告不可用）。
- **权限继承不放大**：`derived`/`extended`/`workflow`/`branch`/`fanin`/`fallback` 的权限通过 `permissionCatalog.inheritToolMapping` 继承基础工具或步骤工具能力的并集（代码 `temporary-tools` 注册段）——继承源未映射直接拒绝登记（`temp-tool-invalid`），不能凭空给临时工具发明一套比基础工具更宽的能力映射。
- **Worker 内执行临时工具仍回走 `PolicyWrapper`**：`application-runtime.ts` 为每个临时工具生成 handler，handler 里调 `temporaryToolExecutionSet.execute` 时把每个内层基础工具调用通过 `policyWrapperInstance.execute(innerToolName, ..., callId + "/inner:...")` 派发（带嵌套深度计数防 A→B→A 循环）。**临时工具不构成权限绕行**：内层每个基础工具都重新过 Worker 子集、权限/安装门禁、范围门禁。
- **可见性过滤 `computeEffectiveVisibleToolNames`**：有效工具面 = 候选任务工具子集 − 未启用 skill 的临时工具 − 已启用 skill 声明替代的工具。提示词描述面与执行面 `workerAllowedToolNames` 共用这一份过滤结果（所以模型不会看到一个调不了、或能调却没给描述的工具）。

### 2.4 Skill 启停存储

`SkillActivationStore`（`temporary-tools.ts`）按 `agentInstanceId` 持久化每个 Agent 启用的 skill 集合；`application-runtime.ts` 每建一个 `PolicyWrapper` 时用 `skillActivationStore.getEnabledSnapshot(input.agentInstanceId)` 计算 `effectiveVisibility`。宿主可经门面 `listSkillCatalog` / `listAgentEnabledSkills` / `setAgentEnabledSkills` 查看与设置。

## 3. 元工具（META-TOOL-01）：代表元别名与工具格

代码里的 `META-TOOL-01` 包含几个分期机制，核心是「减少近义重复工具暴露、以代表元收敛执行身份」：

### 3.1 代表元别名（Aliases）

- 注册入口：`registry.registerAlias(aliasName, canonicalName)`（`registry.ts`）。临时工具定义里声明的 `aliases` 数组会在 `application-runtime.ts` 登记临时工具描述符后循环调用 `registerAlias(alias, definition.identifier)`。
- 别名**不生成 Descriptor、不进预览/完整描述面、不进 `listRegisteredNames()`**（`listRegisteredNames` 只列真实 descriptor 名）。
- 执行时在 `PolicyWrapper.execute` 第一步就 `registry.resolveAlias(toolName) ?? toolName` 解析回代表元名：**Worker 子集、权限裁决、审计、分派执行全部以代表元记**，等价调用收敛到同一个权限主体（`ToolIndex` 索引里会把别名作为独立可搜条目列出并标注 `canonicalName` / `isAlias: true`，但 `isToolMapped` 校验按解析后的代表元通过）。

### 3.2 工具格（`ToolLattice`）与派生状态

`tools/tool-lattice.ts`：
- 节点形态 `ToolLatticeNodeKind`： **`"kernel"`（原子核：内置工具/外部完全定义工具）与 `"composite"`（组合产物：临时工具）**——这里的 `kernel` 是工具格节点术语，和「切换内核」的运行时无关。
- 边类型 `ToolLatticeEdge.kind`：**`"specializes"`（特化：child 是 parent 的特化，适用域收窄，参与 meet/join 抽象层级）与 `"composes"`（组合：child 组合体引用 parent 作为步骤/目标依赖，不参与抽象层级）**。
  - `derived`/`extended` 与基础工具之间建 `specializes` 边（并校验参数兼容：特化不能凭空捏造父不认识的参数名等，代码头注释「参数兼容」）；
  - `workflow`/`fanin`/`branch` 与步骤/目标工具之间建 `composes` 依赖边。
- **启动时按登记行为重建内存格**，持久化文件 `<stateDirectory>/tool-lattice/edges.json` 仅供审计与跨进程观察；损坏即抛（fail-closed），不回写修剪避免静默改写证据（源码头注释明确「格是派生状态」）。`ToolIndex` 用 `lattice.listNodes()` 给每个工具索引条目标注 `latticeKind`（找不到格节点时为 `null`）。

## 4. 工具索引模式（TOOL-INDEX-01）与 `searchTools` / `describeTools`

### 4.1 两个索引工具本身

- `searchTools`：检索工具索引并按需返回匹配的工具（名称/摘要/别名/格节点类型等元数据）；权限映射到 `tool.index.read`（`assistDefault: "allow"`，低险只读元数据能力）。
- `describeTools`：按需加载工具的完整描述（入参 schema 等，参数接收工具名数组 `names`）；同样映射 `tool.index.read`。
- 二者**常驻注册进 `registry`**（`application-runtime.ts` 启动时 `registry.register(SEARCH_TOOLS_TOOL_DESCRIPTOR)` 与 `DESCRIBE_TOOLS_TOOL_DESCRIPTOR`），它们的处理器 `toolIndexHandlers` 在 `createPolicyWrapperForAgent` 的 `mergedCustomToolHandlers` 中常驻兜底加入（同名显式处理器优先，不静默覆盖装配方意图）。
- `ToolIndex` 构建于 `ToolLattice` 之后：条目来自 `registry.getFullDescriptors()`（所以**已降级隐藏 `isHiddenFromFull` 和 `modelHidden` 的工具不进索引**，找不到就不会误调，见 `tool-index.ts` 注释），并为别名生成 `isAlias: true` 指向代表元的条目。

### 4.2 索引式工具面怎么开启、怎么运转（精确代码边界）

**开启方式（源码核实，容易误写之处）**：
- `toolSurfaceMode` 是 `ApplicationRuntimeOptions` 的字段，类型 `"full" | "indexed"`（缺省非 `"indexed"` 即全量模式）。
- 全仓搜索 `toolSurfaceMode` 只命中 `packages/core/src/application/application-runtime.ts` 两处（选项定义与判断）：**`PublicApplicationOptions`（`AstarrayApplicationFacade.create`）和 CLI 均没有透传 `toolSurfaceMode`**（也没有 `--tool-index` 之类 CLI flag）。因此当前要用索引式工具面，只能在使用 `createApplicationRuntime({ toolSurfaceMode: "indexed", ... })` 的装配层开启，不能靠 CLI 参数或门面 `create` 选项打开。

**开启后的运行机制**（`application-runtime.ts` 与 `tool-loop.ts` 核实）：
1. **常驻集（resident）**：`indexedResidentToolNames = options.toolSurfaceMode === "indexed" ? (options.indexedSurfaceInitialToolNames ?? ["searchTools", "describeTools"]) : null`。
   - 若自定义了 `indexedSurfaceInitialToolNames`，里面的名字必须在候选描述符集合里，否则 `runToolLoop` 一启动就抛 `DomainError("indexed-surface-invalid")`（fail-closed）。
   - 规划器菜单（`availableToolNames` 给任务分解规划器用）会**剔除**常驻索引工具名（注释说明：索引工具由装配层常驻授予，列进规划菜单只是噪音并诱导规划器把基础设施当任务工具分配；规划器就算写了这些名字也不会判非法降级）。
2. **装配层并入允许集与候选描述符**：worker 工具端口 `buildWorkerToolPort` 把 `indexedResidentToolNames` 里已注册的工具并入 `effectiveAllowedToolNames`（`WorkerAllowedToolNames` 子集）；`resolveToolDescriptors` 与 `main-controller` 候选也确保常驻工具进描述符列表（否则常驻名 ∉ 候选集会被 tool-loop fail-closed 拒绝）。
3. **逐轮激活集（`activatedToolNames`）**：`runToolLoop` 启动时 `activatedToolNames = new Set(initialToolNames)`；模型一开始只看到常驻工具声明（加激活工具名集合交集后的可用面）。
4. **激活器加载**：当 `describeTools`（或自定义 `activatorToolName`）工具调用**成功**时，`tool-loop.ts` 解析本次 `toolCall.argumentsJson` 中的 `names` 数组，把每个名字经 `resolveToolName`（支持别名映射代表元）映射后，若存在于 `candidateDescriptorsByName`（候选全集）就加入 `activatedToolNames`——**下一轮迭代起**这些工具才进入发给 Provider 的函数声明面。激活解析失败只跳过该次激活不阻塞业务。
5. **未加载拒绝**：模型若在工具尚未激活加载时直接构造调用，工具循环返回非 Domain 字面错误码 `tool-not-loaded`（`tool-loop.ts` 字面码之一，见错误码表第 3 节），避免偷偷放行未声明工具。
6. **模型隐藏与索引过滤联动**：由于 `getFullDescriptors()` 排除了 `modelHidden` 和 `isHiddenFromFull` 工具，被降级/隐藏的临时工具即使模型搜名字也进不了候选集；若硬调旧名字，注册仍在的执行端会返回 `temp-tool-degraded` 或权限拒绝，不会静默执行已降级实现。

## 5. 能力门控一览（四层过滤器合起来看）

从「一个工具最终能不能被模型看到并成功执行」的角度，依次是四层门：

1. **注册与映射门**：必须在 `ToolRegistry` 注册（或被定义为特殊控制工具并由外层包装处理），且 `permissionCatalog` 已映射能力；描述符本身的 `mutationKind`/`backupPolicy` 过注册硬校验。
2. **描述面可见门**（决定模型看不看得到它）：`ToolRegistry` 的 preview/full/model 三层隐藏 + Skill 启用过滤 + 层级角色工具面（如 L2 只读 + 委派三件套、L4 无委派工具、Ponder 只读白名单）+ 索引模式激活集。
3. **Worker 子集与权限执行门**（决定模型喊它时能不能跑）：`ScopeGatedToolPort` 范围门禁 → `PolicyWrapper` 的 Worker 子集 + `ConfigurablePermissionPolicyEngine`（capability / `toolDecisions` / 参数规则 / 会话授权）或 `permissionDecider`。
4. **执行器内部强制门**：路径边界、敏感 DLP/打码、自动 pre-image 备份、沙箱后端与环境白名单、反自指读取抑制——权限组 `allow` 也不能绕过。
