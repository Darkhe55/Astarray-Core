# 架构原理：上下文装配与详略分档

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇解释模型每次收到什么上下文、预算怎么管、关闭的上下文怎么回来，以及读文件和摘要的详略分档。代码主文件：`packages/core/src/orchestration/context-prompt-assembler.ts`、`context-recall-*.ts`、`packages/core/src/tools/read-format/`、`file-view-service.ts`（`orchestration/file-view-service.ts`）。

## 1. 什么时候装配上下文（`ContextPromptProvider`）

`WorkerAgent` 在执行 `runOnce()` 时（`worker-agent.ts` 约 661–677 行）调用 `contextPromptProvider({ missionId, agentInstanceId, task, phase })`：
- 若 `unsatisfiedNecessaryConditionIdentifiers` 非空 ⇒ 直接抛 `DomainError("context-mandatory-constraint-missing")` **阻塞**，不带缺失的必要约束硬跑。
- 否则返回的 `assembledContext.promptText` 放在 worker 系统提示词前面（`systemPrompt = assembledContext.promptText + "\n\n" + systemPrompt`）。之后 `worker-agent` 还会在前面拼 `taskBriefing`（任务简报，`buildTaskBriefing` 超预算抛 `task-briefing-budget-exceeded` 不截断）与协调邮箱准入消息块。

注意精确语义：`WorkerAgent.runOnce` 在**该次激活开始时**调用一次 `contextPromptProvider` 生成 `systemPrompt` 传入 `runToolLoop`（不是每个 tool-loop 内层模型 iteration 都重算一次 `contextPromptProvider`）。工具循环内的安全点更新由 `interjectionPort`（用户插话）、`guidanceSafePointPort`（运行中指导）等增量机制处理。`phase` 首次为 `"execution"`，上下文溢出重试时为 `"recall"`。

## 2. 提示词分区与装配顺序

`assembleContextPrompt`（`context-prompt-assembler.ts`）默认渲染顺序（由 `w3-assembly-sections.test.ts` 读源码正则比对守住）：

1. `[系统规则]`（`APPLICATION_CONTEXT_SYSTEM_RULES`）；
   - 可选 `[需求膨胀器（实验）]`：仅 `experiments/settings.json` 启用了 `EXPAND-01` 时出现；
   - 可选 `[Skill 提示]`：启动时合并加载的 skill 提示词轨非空时出现；
2. `[任务必要条件]`（`mandatoryConditions`，含是否满足标注）；
3. `[全局相关决策]`（全局决策记录中与本任务相关且预算内的选择结果，标注 `decisionSummary` 和 `keyRationale`）；
4. `[局部活跃前沿]`（当前上下文图活跃节点 ID/状态/内容指纹前缀；已关闭节点只显示排除计数，不注入原文）；
5. `[上下文包]`（`ContextPack` 渲染行；非法包列出拒绝标识）；
6. 可选 `[按节点回访的已关闭上下文]`（显式回访块 + 一次性召回意图块/召回管道结果）；
7. 可选 `[感知订阅实时数据]`（`SENSE-01` 加入：常量标题引用，默认预算 512 token，只有有候选才出现）；
8. 可选 `[协调消息]`（`coordinationMessages` 按同任务+同序列分组的合并块）；
9. 可选 `[未确认同一事实]`（不与合并块合并的独立消息单列，避免把不同事实捏成一句）。

末尾附上 `contentScan` 读侧扫描标签（`buildReadSideContentScanLabel`，只标注扫描结论不改正文）和各类 `injected*Identifiers` 统计字段（新增可选字段仅在非空时返回，保证无新块时旧返回对象形状逐字不变）。

### 2.1 W3 扰动跟踪分区重排

`application-runtime.ts` 默认 `createContextPromptProvider` 传入 `sectionOrderProvider: () => contextAssemblyChurnTracker.orderForNextAssembly()`：
- 每次装配后记录各分区 revision/修改频率，下次装配把「修改频率低的分区」往前排以提升前缀缓存命中；
- 首次装配或全稳定时 `orderForNextAssembly()` 返回 `undefined` ⇒ **提示词逐字不变**；
- `applyAssemblySectionOrder`（`context-assembly-section-order.ts`）只整块移动已知 `ASSEMBLY_SECTION_HEADINGS` 标题块，未在顺序中出现的块按原顺序追加在后，未知标题行归入前块/余块移动，**不增不减内容**（感知块作为常量标题文本也会被整块保留）。

## 3. 预算体系：全局上下文、模型空间、任务包与硬上限

### 3.1 全局上下文预算（`global-context/budget-policy.json`）

- 默认 **`configuredMaximumGlobalContextTokenCount = 4096`**（`DEFAULT_GLOBAL_CONTEXT_BUDGET_TOKENS`），`0` 有特殊含义：**保留决策库但本轮不自动注入全局记录**（帮助与 schema 注释一致）。
- `config context-budget [tokens]` 查看或修改（CLI 严格校验非负整数字面：`"08"` 之类会被拒，退出码 2）。
- `resolveContextBudget`：取「配置上限」与「模型可用输入空间扣掉预留后的空间」的较小有效值（当 `modelInputSpaceTokens` 提供时）；同时返回 `budgetReductionReason` 和单调 `globalContextBudgetPolicyRevision`（revision 变化会让 provider 内的选择缓存失效）。
- 被挤出的相关全局决策：当有效预算 > 0 且有 `deferredContextWriter` 时写入按 Agent/任务隔离的延后上下文（可选上下文评分器 `optionalContextScorer` 排序），主选择空间外仍留痕可后续回访。
- 若有效预算 > 0 且**最高优先级全局决策都装不下**（`selection.budgetInsufficient`）：抛 `context-budget-insufficient`，不静默丢最关键约束。

### 3.2 `maximumPromptTokenCount` 硬上限与感知块安全边界

- `assembleContextPrompt` 末尾估算提示词 token（默认 `countPromptTokens` 按 code point 数 `/4` 向上取整），若超过 `maximumPromptTokenCount` 抛 `context-budget-insufficient`（`DomainError`）。
- 新增的感知块（`senseBlocks`）走特殊安全路径：先用**不含感知块**的 `baseAssembleInput` 调一次 `assembleContextPrompt`（原有硬上限与必要预算检查行为完全不变）；若感知候选非空，用 `min(senseInjectionTokenBudget, remainingHardBudget)` 交给纯计划 `planSenseTurnInjection` 裁剪；再组一份无上限版候选 prompt 检查 `estimatedPromptTokenCount <= effectivePromptTokenLimit` 才替换，否则保留基础 prompt 返回。因此**感知块永远不会让回合因硬上限崩溃**。

### 3.3 任务包（`ContextPack`）与精确映射

- `contextPackResolver`（WIRING-04-04 方案 C）按 **mission ↔ 序列精确映射** 解析当前任务包，不用名称模糊猜：
  - `declared-but-missing`（声明有包但读不到）**总是阻塞**抛 `context-pack-unresolvable`；
  - `mapping-missing` / `mapping-imprecise` 默认过渡态不阻塞（由 `isContextPackMappingRequired` 开关决定是否严格要求），缺失原因如实记入结果。
- 解出的 `ContextPack` 经 `planContextPackAssembly` 检查字符预算（默认 `maximumContextPackCharacterCount ?? 4000`），`budget.kind !== "fits"` 抛 `context-pack-budget-exceeded`（**必要内容不截断，整包注入或阻塞**）。返回的 `injectedContextPackIdentifiers` 是实际整包注入的 pack 标识。

## 4. 关闭胶囊、显式回访与自动召回计划

### 4.1 已关闭上下文胶囊（Capsule）与隔离账本

- 上下文节点关闭时写 `ClosureCapsule`（存放在各 Agent 自己的目录下，实测路径 `<state>/agent-memory/<agentId编码>/closure-capsules/capsule-<nodeId>.json`），胶囊记录 `finalDecisionSummary`、`inputSummary`、`outputSummary` 等结构化摘要。胶囊不可覆盖（`context-graph-invalid`）。
- 每个调用者（`agentInstanceId`）有自己的回访账本（`FileContextRecallLedgerStore`），冷却/预算互不干扰（`contextRecallControllerFactory` 在 `application-runtime.ts`）。

### 4.2 显式回访（`recallClosedContext` 工具与 `context recall` CLI）

- Agent 调 `recallClosedContext` 工具：`executeRecallToolCall` 拒绝模型自填身份，调用者取 harness 注入的 `agentInstanceId`；回访结果同样做敏感打码（`sensitivePlaceholderVault`）。
- 在装配阶段，`recalledContextBlocksProvider` 合并两类**有来源**的块：
  1. `recalledContextBlockStore.listFor(mission, agent, task)` 里显式请求的块；
  2. `recallIntentStore.takeNext(...)` 取走的一次性召回意图块（`buildRecalledBlocksForNodes`：只注入该意图点名的节点、内容来自**本 Agent 自己的关闭胶囊**；找不到胶囊的节点跳过，不编造；跨 Agent 不生效；意图**取走即清**）。
- 这些块随后可经过 `runSubstrateRecallPipeline`（ADR-0212 阶段 3 双档：强 pin + 弱填充）做页表/后备取回、字节一致性校验与可选晋升长期记忆。弱档默认预算 `weakContextBlockBudgetTokens ?? 0`（默认 0 保持旧行为）。

### 4.3 自动召回计划与 `planAutoRecallInjection` 思路

代码里有几层「计划」纯函数，职责不同（常被文档混为一谈）：
- **`planAutoRecallInjection`**（`orchestration/context-recall-auto-injection.ts`）：纯函数，输入 `policy: ContextRecallTriggerPolicy`（开关/次数/预算等触发策略）与 `observation`（含 `trimmedNodeIdentifiers` 候选节点等观测）和调用方确认的 `availableNodeIdentifiers`（**确实存在可用胶囊**的节点）。它把候选与 `available` 取交集——没有可用胶囊直接返回 `{ kind: "none", reason: "no-capsule-available" }`，避免「声称召回却拿不出内容」；再交给 `evaluateContextRecallTrigger` 判定 skip 或 inject，估算 token 默认按 `候选数 × perNodeEstimatedTokenCount`（缺省 `perNodeEstimatedTokenCount = 0`）。它由 `public-sdk.ts` re-export 给外部/宿主策略使用，本身**不做 I/O、不写账本、不直接改运行时**。
- **运行时装配内的自动召回协调**：`contextPromptProvider` 包装器在每次装配完成后调 `planNextRecallIntent`（`context-recall-runtime-coordinator.ts`）为**下一次**装配写一次性意图到 `recallIntentStore`：
  - 触发前置条件：`options.modelInputSpaceTokens` 非空（上下文未知 ⇒ 不召回，fail-closed）；
  - 候选：本 Agent 胶囊，剔除本次已装配的 `injectedRecalledContextNodeIdentifiers`，带标签/近期/方向性排序；
  - 预算上限：设计注释与参数为 `模型上下文 × 20%`（`modelContextTokenCount: options.modelInputSpaceTokens`）；
  - 计划为空不写意图（避免空意图覆盖）；规划异常被 catch 掉不阻断当次装配（`context-recall-assembly-trigger.ts` 头注释也写明：默认标签匹配需有标签段落，未打标签段落不参与标签召回）。
- CLI `context recall`（结构化回访）则是走控制面 `executeContextRecallCommand` 处理 `ASTARRAY_CONTEXT_RECALL_REQUEST_V1` JSON，字段格式见 [CLI 常用操作](../how-to/cli-daily-operations.md#4-上下文预算与上下文生命周期)。

## 5. 读取与摘要的详略分档（三级详略 / 二级详略）

代码里有两类「详略分档」概念，注意不要混：

### 5.1 文件读取三档：`original` / `outline` / `summary`（`readFile` 参数 `view`）

`builtins.ts` `readFile` 分支（注释「二级详略 P1（2026-12-20）」）规定：
- `view` 合法值只有三个：`"original"`（原文视图）、`"outline"`（结构大纲档）、`"summary"`（缩略档）。传其他值直接拒绝。
- **默认档位按调用者层级**：
  - 通过 `resolveCallerHierarchyLevel(agentInstanceId)` 查 `AgentProfileRegistry` 档案层级；查不到档案但 `agentInstanceId.startsWith("worker:")` 映射为 **3 级**（V6 P1-6 修复：mission 级持久 Worker 属三级执行者，不在名册也按 3 级处理）；其他未知返回 `null`。
  - 调用者层级 **L1 / L2** 缺省为 **`summary`**；**L3+ 或未知（`null`）** 缺省为 **`original`**。
  - 显式传 `view` 永远优先于默认档位（如 L2 显式 `view: "original"` 下探原文，装配层有「下探留痕」`recordReadViewEvent` 记录 `tier-view-read`）。
- `format` 参数与 `view` 是正交的另一维：`format` 只接受 `"auto"`（默认）或 `"text"`（强制原文视图格式策略）；`format` 其它值拒绝。`readFile` 描述符 summary 也写明了这个三档语义。
- **缩略档与敏感/预算规则**：
  - `summary` / `outline` 分支对**路径级敏感目标一律 fail-closed**（因为缩略结构/预览也会泄露敏感文件信息，不走原文打码保险库豁免），且必须装配 `FileViewService`（`fileViewService.getOrBuild`），未装配时报错而不是拿原文冒充缩略档。
  - `original` 原文视图在装配了 `SensitivePlaceholderVault` 时走**打码代替禁读**：把敏感路径整文件或内容 DLP 命中片段替换成 `[[SECRET:...]]` 占位符（原文只存本进程内存保险库），未装配保险库则保持命中即拒（`sensitive-content-read-denied`）。L1/L2 默认 summary 因此同时也是一种上下文瘦身与额外保护。

### 5.2 L3+ 任务分配文件清单门禁（读边界，V16 强化）

- 对 `callerHierarchyLevel >= 3`（或 L3+ worker 映射）的 `readFile`/`listDirectory`：若解析到 `assignedFileList`（非 null），目标路径必须等于清单成员或其子前缀（归一化相对路径比对），否则拒绝并报越出分配清单、`boundary-denied` 留痕（`recordReadViewEvent`）。清单为 `null`（未声明）时不收紧（这是明确的过渡口径）。
- 清单来源优先级（`application-runtime.ts` `resolveAssignedFileList` 注释与逻辑核实）：**① 中心任务序列节点的显式 `readableFileList` → ② 序列节点 `contextPack` 中 `sourceKind: "file"` 的成员标识 → ③ 旧 `assignedFileList`（兼容视为可读清单） → null（无声明不收紧）**。V15 修复了「contextPack 无 file 成员就提前 return null」导致不查 central seed 的缺陷。
- V16 段 1 又把写目标清单（`assignedFileList` / `executionPath`）与可读清单做并集/补齐处理，保证已分配的写入目标自身可读，不因只声明写清单而读写自己的产出被边界拒绝（`v16-seg1` 测试覆盖）。

### 5.3 摘要详略（`summary` 与 `summary show --level`）

摘要读取的另一套四档（CLI `summary show --level <level>`）：`summary`（概览，默认）、`outline`、`section`、`detail`。它读取已发布摘要清单，支持 `--chunk <chunk-identifier>` 展开特定章节、`--max-return-units` 限制单次返回的计量单位（只裁剪本次返回，不改源文件）。不要把 `readFile` 的三档 `view` 和 `summary show` 的四档 `--level` 混成一套枚举。

## 6. 上下文优化的目标指标（README 优化目标对应的代码思路）

README 的 6 条优化目标（提高缓存有效率而非单纯命中率、减少总调用/token、并发与队列约束、主/子通信脱离、安全确定性基线、方案一次部署终身自动化）在上下文层对应的可测量项包括（代码如 `context-lifecycle-metrics`、召回账本与装配事件）：
- 普通缓存命中率之外，还跟踪可复用 token 比率、已关闭上下文 token 节省率、关闭节点回访率、同一 revision 重复回访率、过早关闭率、延迟人工验收被否决后的下游影响范围；
- 工具说明按 revision 回访（`ToolDocumentationRecallInjector`：首次给完整公开用法，同 revision 后续只给固定提醒 `ASTARRAY_TOOL_HELP_REQUEST_V1`，回执按 `agentInstanceId` 隔离）。

这些指标的解释原则与全手册一致：**报告估算值时看 `estimated` 标记，不把本地账目估算冒充官方精确账单**（`usage overview` 描述也写明了这点）。
