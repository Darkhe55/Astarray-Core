# 附录：旧文档与代码矛盾点清单（供后续清理参考）

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

按任务约定，**本手册没有修改 `docs/` 下任何既有文档**，只在本页汇总「既有文档（含根 README 个别句子、代码内过时注释/help 文案）与当前源码/实测行为矛盾」的点，供仓库维护者决定如何清理旧文档。下面每一条都给出：旧文档原话/位置 → 源码或实测事实（含代码位置）。以代码为准时请以同一 commit `8da5a282` 复核。

## 1. 根 `README.md` 中的个别过时点

（本次任务只给 `README.md` 加了手册链接，未改其它正文。）

| # | 位置与原说法 | 代码/实测事实与出处 |
|---|---|---|
| R1 | 状态、恢复与其他入口一节：「状态默认存放于工作目录的 `.astarray/`」 | 普通 CLI `defaultStateDirectory()` 调 `astarrayStateDirectory()`（`user-data-paths.ts` + `run-command.ts:636`）：默认是平台数据目录下的 `state`（Windows `%LOCALAPPDATA%\Astarray\state`、macOS `~/Library/Application Support/Astarray/state`、Linux `${XDG_DATA_HOME:-~/.local/share}/astarray/state`）；仅 Vitest（`VITEST=true`）且未设 `ASTARRAY_DATA_DIR` 时才是 `<cwd>/.astarray` |
| R2 | SDK 与模式设置一节：「`getMetricsSnapshot()` 提供基础指标，不是完整监控平台」 | `AstarrayApplicationFacade.getMetricsSnapshot()`（`public-sdk.ts:3252`）直接返回 `this.runtime.controller.getMetricsSnapshot()`，而 `MainController.getMetricsSnapshot()`（`main-controller.ts:1660–1668`）方法体**恒为 `return null;`**。实际可用的指标入口是 CLI `usage overview`、`perf overview`、`context metrics`、`obs perf` |

## 2. `docs/DEVELOPER_GUIDE.md` 中的过时/易误导说法

| # | 位置与原说法 | 代码/实测事实与出处 |
|---|---|---|
| D1 | §1：「`packages/tui`：npm CLI 与终端界面（`astarray` 包的 bin）」，给人预期公开包直接带可启动 TUI | 源码虽在 `packages/tui/src/`，但当前公开 `npm run build`（tsup）产出的 `dist/` **不含 `cli/tui.js` TUI 模块**（实测 `dist/` 列表无 tui 文件）；`cli.tsx` 用动态非字面量 specifier `./cli/tui.js` 导入，缺模块时 stderr 输出「此构建不含终端 UI（TUI 未随本构建发布）。请使用具体命令（如 `astarray run <prompt>`）或 `--json` 输出。」并退出码 **2**（`cli.tsx:190–212` + 本机 `node dist/cli.js` 裸跑实测） |
| D2 | §4.5：「`goal-mode status [--goal <id>]` … **不提供写入口**，创建契约/激活目标由宿主 API 调用」 | 与 `goal-mode --help` 和 `cli.tsx` 直接矛盾：`goal-mode` 下有 `propose`（提案）、`confirm`（确认生成契约）、`map`、`replan`、`reconcile-task`、`reconcile`、`recompute`、`invalidate`、`bind <mission-id>` 多个写/推进命令。我们用完整合法 draft JSON 实测 `propose → confirm → status` 三步退出码全部为 0（`goal-mode-command.ts`、`cli.tsx:1320–1655`） |
| D3 | §4.7–4.10 把若干子命令路径写成易读成顶层命令的形式：`metrics`、`token-traces`、`perf-rotate`、`send`、`recall`、`init`、`context-budget`、`breakpoints`、`restore`、`import` / `export` 等 | 在 `astarray --help`（45 个顶层命令）里这些都不是顶层命令。真实路径： `context metrics`（或 `perf overview`/`usage overview`）、`history token-traces`、`obs perf-rotate`、`collaboration send`、`context recall`、`config init`、`config context-budget`、`continuation breakpoints`、`preserve restore`、`profile import` / `profile export`（或 `obs export`） |
| D4 | §4.11：「`accuracy`、`similarity`、`parameter-authorization`、`graph-changes` 等实验能力**默认关闭**，只由用户显式启用」 | 参数授权与任务图变更与此相反：① `parameter-authorization` 在 `parameter-authorization-settings-store.ts` 中**默认两个开关开启**（缺省返回「默认值（两个开关开启）」，且只读查看不建文件）；② `graph-changes` 是**只读查看 mission 的任务图变更审计**命令（`cli.tsx` description 与帮助无关闭开关），不是什么默认关闭实验；③ `accuracy` 帮助写明「默认标准档」，其 `configure` 有 `--enable`/`--disable` 子开关，不是笼统「整个 accuracy 默认关闭」。只有 `similarity` 明确「默认关闭；需 `--enable`」 |
| D5 | §4.7 / §4.13 关于指标 `getMetricsSnapshot()` 提供基础指标 | 同 R2：门面该方法当前恒转发得到 `null`（`main-controller.ts:1660`） |
| D6 | §4.13 标题/行文：「Core **不提供 Web/HTTP 服务器，也不包含界面代码**」与 §4.0 `gui` 行「本地 GUI 工作台」/ `gui` 的 `--help` | `DEVELOPER_GUIDE` 这句「Core 不提供 Web/HTTP 服务器」对当前公开构建是对的；真正矛盾在 `gui` 的 `--help` 文案（写「本地 GUI 工作台（loopback HTTP + SSE；默认自动打开浏览器）」）与 `executeGuiServeCommand` 实现（fail-closed 桩，stderr `此构建不含 Web GUI。请改用 --json 命令。` 退出码 1，`commands.ts:4020` 附近及实测）自相矛盾。读者若只看 `gui --help` 会误以为能开本地 GUI |
| D7 | §4.12 SDK 示例 `provider` 字段写法 `provider: { providerId: "<provider-id>", modelIdentifier: "<model>", ... }` 本身省略字段可理解，但 §4.3 只说「CLI 协议运行时名为 openai-compatible；SDK 使用 `runtime: "provider"`」未提三种协议 | `runtime-selection.ts` 支持 `openai-compatible`、`anthropic-messages`、`gemini-interactions` 三种 `--provider-protocol`，SDK 可注册 `createOpenAiCompatibleProviderRegistration`、`createAnthropicMessagesProviderRegistration`、`createGeminiInteractionsProviderRegistration` 三个内置协议工厂（本节不算错误，属于信息不全，可顺带补充） |

## 3. `docs/architecture.md` 中的过时/冲突点

`architecture.md` 头部已声明「2026-12-19 起冲突处按 UTLA 修订」，正文下面小节仍留旧口径：

| # | 位置与原说法 | 代码/实测事实与出处 |
|---|---|---|
| A1 | §2 标题与表格只列「三层 Agent 分工」（主/次级/三级），§2 表格写次级「独占待办偏序集持续调度」，主 Agent 只接提案 | 代码 `AgentProfileRegistry` 强制 `hierarchyLevel` 范围 **1–4**；`buildWorkerAgent` 中 L3 有 `canSpawnQuaternary` 可派生 L4（`multi-level-conversation` 测试验证）。UTLA 落地后持久三级 Worker 也有自己的权威任务列表并由 `PersistentWorkerRunner` 循环拉取（不只「次级独占偏序集」）。四级表格只在文档 §12 另补一段，§2 表未同步 |
| A2 | §6 line 98：「工具类别：`readonly`（直接 allow）、`restricted`（ask 用户）、`forbidden`（deny）」 | 这只是旧 `PermissionPolicy.evaluate` 在 `assist` 下的类别分支（`permission-policy.ts`），而且 `permissionDecider` 只在 `useConfigurablePermissionProfileEngine: false` 时走。生产 worker 工具端口走 `ConfigurablePermissionPolicyEngine` 按 **capability 目录 v3**（54 项能力）+ `toolDecisions` + 参数规则 + 会话授权裁决（如 `replaceFileContent` 在 assist 下映射 `project.modify` ask + `project.destructive-mutate` **deny**，整体是 `deny` 不是 `ask`） |
| A3 | §5.1 line 78：待办序列路径写为 `.astarray/agent-memory/<agentInstanceId>/task-sequences/<taskSequenceId>.json` | 两处不符：① 状态根目录默认不在工作区 `.astarray`（见 R1）；② 代码真实布局多一层子目录且固定文件名 `task-sequence.json`：`<state>/agent-memory/<owner编码>/task-sequences/<sequenceId编码>/task-sequence.json`（`agent-task-sequence-store.ts:56` 代码与注释第 84 行「目录结构固定为 …/`<sequenceId>`/`task-sequence.json`」+ 实测目录树） |
| A4 | §7 line 118：「`task-chain.json` 格式：版本化 JSON，含 `schema_version` 与单调递增 `revision`」 | 代码 zod `taskChainSchema`（`core/schemas.ts`）与 `task-store.ts` 用的是驼峰 **`schemaVersion`**（常量 `TASK_CHAIN_SCHEMA_VERSION = 1`），不是 snake_case `schema_version` |
| A5 | §7 line 120–121：「任务链文件是任务状态的唯一事实源（…）。这里的“唯一事实源”仅限项目任务状态」 | 代码中同时存在任务序列权威层（`AgentTaskSequenceStore` / `taskSequenceManageController`，ADR-0049「权威任务序列在 mission 投影之前」）与 mission 任务链的**两套记账对账机制**（`task-ledger` CLI 帮助：「两套记账对账与差异历史」；`task-ledger status` 显示 mission 任务链与权威序列的差异、`bind-task-map` 登记映射、`apply-writeback` 人工批准后写回）。把 `task-chain.json` 称为「任务状态唯一事实源」忽略了权威序列账本 |
| A6 | §6 line 101 / `PRODUCT_BEHAVIOUR_CONTRACT.md` §2 line 21：敏感内容「均不得进入模型」「在打开或返回内容前执行…禁止模型读取」（绝对化表述） | 现行生产 `readFile` 在默认装配了 `SensitivePlaceholderVault` 时采用 **SENSITIVE-VIEW-01「打码代替禁读」**：路径敏感或内容 DLP 命中时模型收到 `[[SECRET:...]]` **占位符**（整文件占位或片段替换），原文只进进程内存保险库，用户聚焦凭 token 揭示；无保险库或严格端口（如 `readFile` 缩略档 `view: summary/outline` 的路径敏感分支）才是直接抛 `sensitive-content-read-denied`。准确表述应为「**未打码原文绝不进入模型**，生产走占位符打码、严格端口直接拒绝」，而不是笼统「一律打开前禁读报错」。另外「全模式禁读不放宽」的核心安全底线代码仍然成立（权限组 allow 不能绕过内部强制层） |
| A7 | §4 line 53：独立反馈进程「不得退化为进程内定时器或协程（ADR-0001）」（绝对表述） | `public-sdk.ts` 与 CLI `run-command.ts` 明确默认 **`useFeedbackProcess: runtimeKind === "provider"`**（CLI `runConfig.runtime !== "mock"`）：**mock 离线路径默认进程内 noop**（代码注释「mock 离线路径保持进程内，避免测试期无谓 fork 抖动」），允许 `useFeedbackProcess` 显式覆盖。`ApplicationRuntime.isFeedbackProcessIndependent` 字段正是反映这一点。准确口径是「真实 provider 产品路径默认独立进程；mock/测试路径默认进程内」 |
| A8 | §10 line 172：「见 `IMPLEMENTATION_PLAN.md` §3 与 `AGENTS.md`」；链接到 `AGENTS.md` | 仓库当前根目录和 `docs/` **均无 `AGENTS.md`**（`ls` 核实不存在），链接已失效。工程规范在现存的 `docs/DEVELOPER_GUIDE.md` |
| A9 | §2 line 31 引 ADR-0022「每个任务链终态汇报异步写入主 Agent 报告索引，不唤醒或污染当前用户对话」 | 只符合 13.8 的 A 模式 `index-only`；现行默认是 **13.8 B 模式 `proactive`**（`application-runtime.ts` `completionReportPolicy` 注释「默认」与 `main-controller.ts` 只在 `=== "index-only"` 时跳过唤醒的代码）：用户面向主回合的全部子任务终态会唤醒主 Agent 做一次汇总（带防重与启动补扫 `resumeCompletionSummaryGaps`）。`PRODUCT_BEHAVIOUR_CONTRACT.md` §6 line 44 旧句与它自己后面追加的 §13.8 默认 B 也存在同文前后口径不同，以 §13.8 覆盖条款与代码为准 |

## 4. `docs/PRODUCT_BEHAVIOUR_CONTRACT.md` 中的问题

| # | 位置与原说法 | 代码事实与出处 |
|---|---|---|
| P1 | 文件头第 4 行链接（文字「AGENTS.md」，目标写为 `../AGENTS.md`） | `AGENTS.md` 已不存在，死链（见 A8）。工程规范应改指 `DEVELOPER_GUIDE.md` |
| P2 | §2 line 21 与 §6 line 44：与 A6 / A9 同款的绝对口径 | 与 `SensitivePlaceholderVault` 打码逻辑、13.8 默认 B 模式代码不一致，清理时加「占位符打码」与「以 §13.8 默认 B 为准」的修订注记即可，无需推翻该文件仍有效的安全约束原文（文件本身第 77 行已声明 §13 覆盖旧条款，只是 §6/§2 正文没有内联标注已被覆盖） |

## 5. `docs/RUNTIME_FLOW_OVERVIEW.md` 与 `docs/AGENT_COMMUNICATION_OVERVIEW.md`

| # | 位置与原说法 | 代码事实与出处 |
|---|---|---|
| RFO1 | 表二中大量 `文件:行` 锚点，如 `main-controller.ts:1467`（模式分流）、`main-controller.ts:1487`、`main-controller.ts:1504`、`application-runtime.ts:6190`（主 Agent 兜底） | 这些文件此后大量修改，行号已漂移：实测 `main-controller.ts` 里 `transitionMode` 在 1651 行，`handleUserMessage` 方法定义在 1674 行（`main-controller.ts` 总计近万行）；`application-runtime.ts` 的主 Agent 零文本兜底 `mainRuntimeFactory` 在约 7045 行。读该文档时**只看函数名（`handleUserMessage`、`mainRuntimeFactory`），不要按旧行号跳转**。其 mock 主回合零文本如实失败与 worker 保留「（mock 执行器）」的描述与 `application-runtime.ts:7045–7063` 代码一致（这部分没过时） |
| RFO2 | §四.2「`runMainAgentDecision` / `submitMainAgentReply` 在 GUI 是死接线（GUI 仓核查）」 | 属于外部 `Astarray-UI` 仓路由接线结论，本 Core 仓无法独立证实/证伪；Core 侧这两个门面方法本身存在且可调用。清理时建议把它标明为「外部 UI 仓某日期核查结论」 |
| C1 | `AGENT_COMMUNICATION_OVERVIEW.md`：顶部标「2026-10-05 静态核查」、四级画成虚线「可选四级委派组件」、§新增目标标题写「上层受控全连接，下层唯一上级（待实施）」、末尾 COMM-01 标 `(pending，含旧转交规则迁移、测试与实施顺序)` | 四级创建已由 L3 的委托三件套实际接通并有通过中的集成测试（`canSpawnQuaternary` / `agent_spawn` 创建持久 L4）；`agent_delegate` / `agent_spawn` / `direct-dispatch` 等已上线。该文档自己声明「迁移不代表重新验收」、链接了 `README_STATUS_ARCHIVE.md`，属**历史快照状态未刷新**；建议保留快照但更新头部「已部分落地（见使用手册）」提示。`COMM01_..._TASK_CARD.md` 文件当前存在于 `docs/tasks/`（链接有效，状态字段未在本篇核查） |

## 6. CLI `--help` 文案与源码内注释的矛盾（严格说属于代码库文案）

| # | 位置 | 矛盾与真实代码行为 |
|---|---|---|
| H1 | `run --provider-protocol` 的 `--help` 文案 | 写「缺省 openai-compatible；可选 anthropic-messages」，漏了 `gemini-interactions`；`resolveProviderProtocol`（`runtime-selection.ts:33`）实际支持三种协议且常量在代码里已注册 `createGeminiInteractionsProviderRegistration` |
| H2 | `gui` 的 `--help` 描述 | 写「本地 GUI 工作台（loopback HTTP + SSE；默认自动打开浏览器）」，实现是 fail-closed 桩退出码 1（见 D6） |
| H3 | `profile switch` / `profile export` 参数的 `--help` 描述 | 写「builtin 或 profile ID」，暗示传字面 `builtin`；`parseProfileReference`（`commands.ts:811`）实际只认 `ponder`/`assist`/`devolve` 为内置组，字面 `"builtin"` 落入 `custom: "builtin"`（`permissions-and-approvals.md` 已给出实测正确写法） |
| H4 | `permission-profile-store.ts` 的 `capabilityDecisions` schema 字段注释 | 注释写「缺省项按 fallbackDecision 处理」，但 `PermissionCapabilityCatalog.evaluateToolPermission`（`permission-capability-catalog.ts`）源码对 `capabilityDecisions[capabilityId]` 写死回退 `?? "deny"`（主裁决路径缺键直接 `deny`，不看 `profile.fallbackDecision`） |
| H5 | `permission-ask-adjudication.ts` 文件头注释 vs `hasDecisionInputChannel` 代码 | 文件头注释写「非交互（`--json` 管道、无 TTY）一律 fail-closed：不授权、不 unblock，只输出结构化询问，由用户显式重提」。但同文件 `hasDecisionInputChannel()` 是 `return process.stdin.isTTY !== true`（非 TTY 管道也算显式输入通道），使 `isInteractive()` 在有管道 stdin 时也为 true，从而 `echo "allow-once" \| astarray run ...` 会被 `readDecision` 读取并按 `allow-once` 授权（同文件函数底部注释反而写了 `echo allow-once` 例子，前后注释自己矛盾）。无输入 EOF/120s 超时时仍 fail-closed 不授权。清理时统一头注释为「无输入即 fail-closed；显式 stdin 输入 `allow-once` 或 TTY 才授权」 |
| H6 | 工具 `processExecution` 类别 / 只读描述 | `history show --kind` 帮助列出 `checkpoint`/`resume-boundary` 虽然它们已无新写入方——这不是 bug（故意兼容旧文件过滤），但帮助未说明这两个 kind 已退役，读者可能期待新任务产生它们。已在参考 CLI 页注明 |

## 7. 不是矛盾但容易误读的设计与实现边界（供清理时加注释而非删设计）

1. **UTLA 设计文档 §7 的 skill 工作模式三变体**：`docs/design/UNIFIED_TASK_LOOP_ARCHITECTURE_2026-12-19.md` §7 写「默认 / 变体一（次级检查） / 变体二（四级验收）」由 skill 切换循环验收骨架；源码里 Skill 只切换**提示词轨与临时工具启停集合**（`SkillActivationStore` + `computeEffectiveVisibleToolNames`），没有切换 `AgentTaskLoop` 验收骨架的分支代码。设计文档本身可以保留为目标设计，但读者文档里应注明「变体自动切换骨架未接线；当前已落地的验收闭环是委派属主的 L2 验收上卷与独立审查门禁组件」。
2. **`toolSurfaceMode: "indexed"` 索引模式**：源码完整实现了 `tool-loop.ts` 的激活集循环和 `searchTools`/`describeTools` 工具，但 `toolSurfaceMode` 只挂在内部 `ApplicationRuntimeOptions` 上，未透传到门面 `PublicApplicationOptions` 或 CLI（全仓 grep 只有 `application-runtime.ts` 两处）。设计/注释若说「用户可开工具索引模式」需注明开启层级，避免用户去 CLI 找一个不存在的参数。
3. **感知源公开入口范围**：`SenseSourceManager`、三种适配器与 `createApplicationRuntime` 都已在源码中。门面缺口已于 2026-12-25 `8da5a282` 补齐：`public-sdk.ts` 现在 re-export `SenseSourceManager` 类型并给门面加了公开只读 `sense` 访问器。仍未透传的是：门面 `create` 选项不转发 `senseHttpFetcher` / `senseFileWatchSources` 等底层装配选项，三种适配器工厂也不从包根导出——宿主经 `facade.sense.register*Source(...)` 注册源即可。文档若说「在 SDK 里 `import { createFileWatchSenseSourceAdapter } from 'astarray'`」当前会编译失败；正确方式见 [使用感知源](../how-to/sense-sources.md)。
