# CLI 命令与参数参考（astarray）

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

## 1. 入口、命令集与通用约定

- `package.json` 中 `bin` 声明：`{"astarray": "dist/cli.js"}`，源码入口 `packages/tui/src/cli.tsx`，经 `tsup` 构建输出为 ESM `dist/cli.js`。
- 本页所有命令、选项名与选项说明**逐字取自本仓库构建产物 `node dist/cli.js <命令路径> --help` 的真实输出**（抓取时共检查 45 个非 `help` 顶层命令、163 个命令/子命令入口，无抓取失败）。本页省略每组末尾由 commander 自动添加的 `help [command]` 项；所有命令都支持 `-h, --help`。**标有「（必填）」的选项**为源码中 `.requiredOption(...)` 声明的必填选项（commander 原生 `--help` 本身不打印必填标记，此处按 `cli.tsx` 的 `.requiredOption` 声明补齐并逐条与 `--help` 选项核对一致）。
- 源码里另有部分脚本/参数选项不在 `--help` 常规描述中的情况会在下方特别注明（如 `gemini-interactions` 协议实际支持但 `run --help` 未列出）。

### 1.1 与旧文档易混淆的命令路径对照

旧 `docs/DEVELOPER_GUIDE.md` §4.7–4.10 把若干子命令写成了顶层命令；在 `8da5a282` 的 `astarray --help` 中，它们的真实位置如下：

| 旧文档写法 | 实际命令路径 | 说明 |
|---|---|---|
| `astarray metrics` | `astarray context metrics` 或 `astarray perf overview` / `usage overview` | 顶层无 `metrics` 命令 |
| `astarray token-traces` | `astarray history token-traces --mission <id>` | 子命令 |
| `astarray perf-rotate` | `astarray obs perf-rotate`（`--apply` 才执行） | 顶层无 `perf-rotate` |
| `astarray send` | `astarray collaboration send`（或 SDK `sendAgentMessage`） | 顶层无 `send` |
| `astarray recall` | `astarray context recall` | 顶层无 `recall` |
| `astarray init` | `astarray config init` | 顶层无 `init` |
| `astarray context-budget` | `astarray config context-budget [tokens]` | 顶层无 `context-budget` |
| `astarray breakpoints` / `resume` 断点 | `astarray continuation breakpoints` / `astarray continuation resume` | 注意 `resume <mission-id>` 是恢复 mission，续断点走 `continuation` |
| `astarray restore` | `astarray preserve restore <preservation-point-id> --into <空目录>` | 本地保全恢复到新目录 |
| `astarray import` / `export` | `astarray profile import` / `profile export` / `obs export` | 顶层无 `import` / `export` |

### 1.2 退出码与 JSON 契约

通用退出码定义在 `packages/tui/src/cli/json-output.ts`：`EXIT_CODES = { SUCCESS: 0, FAILURE: 1, USAGE_ERROR: 2 }`。

| 退出码 | 含义与实例（代码核实） |
|---|---|
| `0` | 成功。如 `run` 返回 `status: "done"`、`resume` 已完成任务（`resumed: false`）、只读查询成功。 |
| `1` | 执行/业务失败。如 `run` 非 `done`（`blocked` 等）、`gui` 在公开构建中 fail-closed、`history show` 找不到该 mission 运行历史文件（实测 stderr 提示并无 stdout JSON）、`doctor` 失败。 |
| `2` | 用法/参数错误（`USAGE_ERROR`），含 CLI `RuntimeSelectionError`（如 `--runtime` 非法、`provider-endpoint` 缺失）。`goal-mode status --goal <id>` 在目标无状态时帮助文本注明退出码 `2`。 |
| 其它专项码 | 个别命令自定义退出码：`project entry` 帮助注明阻断时退出码 `3`；`similarity` 定义 `SIMILARITY_EXIT_CODES`：`ok=0`、`featureDisabled=3`、`noSnapshot=4`、`usageError=2`、`permissionDenied=5`（`similarity-command.ts`）。 |

- **JSON 输出**：带 `--json` 的命令把 JSON 写到 **stdout**；诊断提示、权限交互提示写 **stderr**（`logToStderr` 带换行与凭据安全过滤）。少数子命令默认就是 JSON 或无 `--json`（见各命令选项表），用前先核对。
- **状态目录定位**：`run`、`status`、`profile`、`history`、`recover` 等多数顶层命令**没有 `--state-dir` 选项**，统一调用 `defaultStateDirectory()`（即 `astarrayStateDirectory()`，见「参考 → 环境变量」）。要隔离状态目录，设置环境变量 **`ASTARRAY_DATA_DIR`**（实际状态目录为其下 `state/`）。`--state-dir` 主要出现在 `tool-package`、`settings parameter-authorization` 等部分子命令中（见下表）。

### 1.3 已知帮助文案与实现差异（实测/读码核实）

| 位置 | 帮助文案/旧说法 | 代码真实行为 |
|---|---|---|
| `gui` | `--help` 写「本地 GUI 工作台（loopback HTTP + SSE；默认自动打开浏览器）」 | 本公开仓 `gui` 是 fail-closed 桩：stderr 输出 `此构建不含 Web GUI。请改用 --json 命令。`，**退出码 1**（实测）。`DEVELOPER_GUIDE.md` §4.13 又称 Core 不提供 Web/HTTP 服务器，与本仓公开构建一致 |
| `run --provider-protocol` | 帮助写「缺省 openai-compatible；可选 anthropic-messages」 | `runtime-selection.ts` 的 `resolveProviderProtocol` 支持三种：`openai-compatible`、`anthropic-messages`、`gemini-interactions`；其它值报 `provider-protocol-unsupported`（退出码 2） |
| `run --timeout-seconds` | 帮助写「等待上限秒数；缺省不设固定上限，等待任务终态」 | 传给 `waitForTaskTerminal` 的**等待上限**，超时返回当时的 `running` 状态（不杀进程）；后续 `run` 收尾逻辑可能按非终态处理。不要把它当任务被杀死的保证 |
| `profile switch` / `profile export` 参数说明 | 说明写「builtin 或 profile ID」 | `parseProfileReference` 实际只把字面 `ponder`/`assist`/`devolve` 解析为内置组；传字面 `"builtin"` 会被当成 `custom: "builtin"`！自定义组传 `profileId` 或 `custom:<profileId>`（均已实测） |
| `history show` | 说明写「查看运行历史」 | **过程说明（`model-note` 等）默认隐藏**（返回 `hiddenEventCount` 和提示 notice），要看回复/说明正文需加 `--show-process-explanations`（实测） |
| `history show --kind` | 可选值含 `checkpoint`/`resume-boundary` | 这两种 kind 只为读取旧文件保留（`@deprecated`），2026-12-14 起已无新写入方（`run-history-store.ts`） |
| `run`（不带 `--json`） | 帮助列出可选 `--json` | headless `run` 代码硬要求 `--json`：不加时报 `headless run 必须使用 --json（或 TTY 下使用 TUI）` 并退出码 **2**（`run-command.ts`） |
| `node dist/cli.js`（不带子命令） | 直觉以为启动终端 TUI | 尝试动态导入 `./cli/tui.js`；公开构建 `dist/` 不含 TUI 模块，stderr 提示「此构建不含终端 UI（TUI 未随本构建发布）」并退出码 **2**（`cli.tsx` 与实测） |

## 2. 顶层命令总览（45 个）

| 顶层命令 | `--help` 描述 |
|---|---|

| [`run`](#cmd-run) | 运行一个任务 |
| [`resume`](#cmd-resume) | 恢复一个任务 |
| [`status`](#cmd-status) | 查询任务状态 |
| [`similarity`](#cmd-similarity) | 实验性诊断聚类（默认关闭；需 --enable） |
| [`human-changes`](#cmd-human-changes) | 查看人工工作树观察记录（只读） |
| [`usage`](#cmd-usage) | 用量概览（只读；由已落盘账目复算） |
| [`instruction`](#cmd-instruction) | 指令窗口（智能模式计数 / 排队 / 三分钟期限；只读优先，不冒充成果完成） |
| [`tool-package`](#cmd-tool-package) | 工具包版本管理（锁定/启用/停用/升级/回滚；不自动升级） |
| [`settings`](#cmd-settings) | 设置入口（参数授权总开关与每工具细分） |
| [`project`](#cmd-project) | 项目（只读；冷启动与重定位状态） |
| [`obs`](#cmd-obs) | 观测（只读；性能样本与诊断摘要，本地数据，不上传） |
| [`history`](#cmd-history) | 本地运行历史（只读；分页查看工具调用/失败/过程说明/恢复分界） |
| [`task-ledger`](#cmd-task-ledger) | 两套记账对账与差异历史（只读；不改任何一边） |
| [`goal-mode`](#cmd-goal-mode) | 目标模式（实验能力）的只读状态：契约/绑定/可还原门禁/跳过原因 |
| [`direct-dispatch`](#cmd-direct-dispatch) | 把小型明确任务直投给具体次级 Agent（用户显式路由；不调用主 Agent 规划） |
| [`agent-tree`](#cmd-agent-tree) | 只读查看四层 Agent 结构与路由通道（主 Agent 为唯一对话对象） |
| [`graph-changes`](#cmd-graph-changes) | 只读查看 mission 的任务图变更审计（注入/删除/修订/重连） |
| [`scan-records`](#cmd-scan-records) | 只读查看持久化的提示词扫描记录（结论字段，不含正文） |
| [`folder`](#cmd-folder) | 项目文件夹授权（预览卡/批准/撤销/执行前复检；一张卡一个文件夹） |
| [`cross-project`](#cmd-cross-project) | 跨项目授权与副本（只读；按来源/目标/个体过滤，不串数据） |
| [`perf`](#cmd-perf) | 性能概览（只读；由已落盘样本复算） |
| [`context`](#cmd-context) | 上下文生命周期 |
| [`recover`](#cmd-recover) | 恢复中心：列出/查询/恢复/放弃 mission（只恢复安全节点） |
| [`cancel`](#cmd-cancel) | 取消一个任务 |
| [`config`](#cmd-config) | 配置管理 |
| [`profile`](#cmd-profile) | 权限组管理（认证设置控制面） |
| [`session`](#cmd-session) | 会话提升与关闭导出（认证设置控制面） |
| [`workflow`](#cmd-workflow) | 独立工作助手纵向闭环（本地控制面；仅登记本次派出的 Agent） |
| [`continuation`](#cmd-continuation) | 断点续接：产品路径为 breakpoints/resume；status/request 为实验性显式判定层（默认关闭） |
| [`sandbox`](#cmd-sandbox) | 受控执行沙箱诊断（只读；不启动进程） |
| [`mcp`](#cmd-mcp) | MCP 外部工具桥接（BRIDGE-01：stdio，仅最小工具面） |
| [`guide`](#cmd-guide) | 运行中指导（GUIDE-01：提交并在安全点应用） |
| [`accuracy`](#cmd-accuracy) | 准确性检查档位/预算（ACCURACY：默认标准档，仅认证用户可配置） |
| [`event`](#cmd-event) | 紧急事件（只读状态；不恢复、不调模型） |
| [`collaboration`](#cmd-collaboration) | 协作（只读拓扑与投递状态；不投递、不改归属） |
| [`inbox`](#cmd-inbox) | 协作收件箱（只读；空 ≠ 无消息） |
| [`feedback-outbox`](#cmd-feedback-outbox) | 本地反馈补送死信（只读清点 / 人工重放 / 清除） |
| [`secretary`](#cmd-secretary) | 秘书（只读状态：默认不限预算、默认全天；启动不阻塞项目对话） |
| [`onboarding`](#cmd-onboarding) | 首次/适时引导（只读判定：冷却、不再提示、入口位置） |
| [`preserve`](#cmd-preserve) | 本地保全（GIT-PRESERVE：远端同步失败后的独立可恢复快照） |
| [`summary`](#cmd-summary) | 摘要（SUM-01：清单、分页读取与章节展开） |
| [`gui`](#cmd-gui) | 本地 GUI 工作台（loopback HTTP + SSE；默认自动打开浏览器） |
| [`preset`](#cmd-preset) | 预设（模型/Provider 预设列表） |
| [`concurrent`](#cmd-concurrent) | 并发变更（人工/Agent 并发冲突视图） |
| [`doctor`](#cmd-doctor) | 诊断环境 |

## 3. 命令与参数明细（按字母序）


<a id="cmd-accuracy"></a>

## `astarray accuracy`

准确性检查档位/预算（ACCURACY：默认标准档，仅认证用户可配置）

```text
astarray accuracy [options] [command]
```

### `astarray accuracy configure`

配置档位/预算/开关（Agent 不得自行降级或关闭）

```text
astarray accuracy configure [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--tier <tier>` | 档位：fast\|standard\|strict |
| `--enable` | 启用准确性检查 |
| `--disable` | 关闭准确性检查（不新增模型审查或人工阻塞） |
| `--max-model-calls <count>` | 模型审查次数上界 |
| `--max-wall-clock-ms <milliseconds>` | 墙钟时间上界（毫秒） |
| `--expected-revision <revision>` | 期望 revision（并发配置校验；缺省用当前 revision） |
| `--json` | JSON 输出 |

### `astarray accuracy status`

读取当前档位、预算上界与开关状态

```text
astarray accuracy status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |


<a id="cmd-agent-tree"></a>

## `astarray agent-tree`

只读查看四层 Agent 结构与路由通道（主 Agent 为唯一对话对象）

```text
astarray agent-tree [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |


<a id="cmd-cancel"></a>

## `astarray cancel`

取消一个任务

```text
astarray cancel [options] <mission-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | 输出机器可解析 JSON |


<a id="cmd-collaboration"></a>

## `astarray collaboration`

协作（只读拓扑与投递状态；不投递、不改归属）

```text
astarray collaboration [options] [command]
```

### `astarray collaboration send`

发送协作请求（同项目自动登记默认关系；跨项目须 --authorization）

```text
astarray collaboration send [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--from <agent>` **（必填）** | 发送者 agent 实例标识（须已登记） |
| `--to <agent>` **（必填）** | 收件人 agent 实例标识（须已登记且未回收） |
| `--task <identifier>` **（必填）** | 任务标识 |
| `--summary <text>` **（必填）** | 请求摘要 |
| `--mission <identifier>` | mission 标识 |
| `--reply-to <messageIdentifier>` | 回复指向的原消息 |
| `--request-id <identifier>` | 幂等请求标识（同标识复用同一消息） |
| `--role <role>` | 发送者层级：main\|secondary\|tertiary\|quaternary |
| `--scope <scope>` | 同项目/跨项目：same-project\|cross-project (default: "same-project") |
| `--authorization <identifier>` | 跨项目授权关系标识 |
| `--source-project <identifier>` | 源项目标识 |
| `--target-project <identifier>` | 目标项目标识 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray collaboration status`

只读：Agent 归属拓扑 + 投递状态

```text
astarray collaboration status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |


<a id="cmd-concurrent"></a>

## `astarray concurrent`

并发变更（人工/Agent 并发冲突视图）

```text
astarray concurrent [options] [command]
```

### `astarray concurrent status`

冲突状态视图（人工变更/意图/冲突种类/来源）

```text
astarray concurrent status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | 输出机器可解析 JSON |


<a id="cmd-config"></a>

## `astarray config`

配置管理

```text
astarray config [options] [command]
```

### `astarray config context-budget`

查看或设置全局上下文预算（token；0=不自动注入全局记录）

```text
astarray config context-budget [options] [tokens]
```

| 参数 | 说明 |
|---|---|
| `tokens` | 非负整数 token 数；缺省仅查看 |

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

### `astarray config init`

初始化配置

```text
astarray config init [options]
```

### `astarray config install-enabled`

设置 Assist 安装独立开关（true/false；开启不等于授权）

```text
astarray config install-enabled [options] <enabled>
```

| 参数 | 说明 |
|---|---|
| `enabled` | true 或 false |

### `astarray config provider`

Provider 配置：受保护凭据引用写入/登记与只读查询（凭据不回显）

```text
astarray config provider [options] [command]
```

#### `astarray config provider credential-set`

从 STDIN 写入受保护凭据引用（JSON: {referenceId, baseUrl, apiKey}）；key 不得经命令行或环境变量传入

```text
astarray config provider credential-set [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

#### `astarray config provider list`

列出已登记 Provider（公开信息；无凭据）

```text
astarray config provider list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

#### `astarray config provider register`

登记 Provider（凭据只以引用 ID 入目录；引用不存在即拒绝）

```text
astarray config provider register [options] <provider-id>
```

| 参数 | 说明 |
|---|---|
| `provider-id` | Provider 档案 ID |

| 选项 | 说明（原文） |
|---|---|
| `--protocol <protocol>` **（必填）** | 协议名（如 generic-openai-compatible） |
| `--api-version <version>` **（必填）** | 协议 API 版本 |
| `--capability <name...>` **（必填）** | 能力名（可重复；如 text tool-calling） |
| `--support-level <level>` **（必填）** | adapter-only\|fake-server-conformant\|live-smoke-verified\|product-path-verified |
| `--credential-reference <reference>` **（必填）** | 受保护凭据引用 ID |
| `--json` | JSON 输出 |
| `--verified-at <iso>` | 验证时间（ISO 8601；仅在已有实测证据时给出。未给出则保持 null，不臆造） |

#### `astarray config provider show`

查看已登记 Provider 的协议/能力/支持等级（无凭据、无响应正文）

```text
astarray config provider show [options] <provider-id>
```

| 参数 | 说明 |
|---|---|
| `provider-id` | Provider 档案 ID |

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |


<a id="cmd-context"></a>

## `astarray context`

上下文生命周期

```text
astarray context [options] [command]
```

### `astarray context metrics`

上下文运行时缓存与 token 指标（由真实装配事件复算）

```text
astarray context metrics [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

### `astarray context recall`

结构化上下文回访（ASTARRAY_CONTEXT_RECALL_REQUEST_V1 JSON）

```text
astarray context recall [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--agent <agent-id>` **（必填）** | 调用者 agentInstanceId |
| `--graph <graph-id>` **（必填）** | 上下文图标识（用于节点索引） |
| `--request <json>` **（必填）** | 结构化回访请求 JSON |
| `--json` | JSON 输出 |

### `astarray context status`

查看上下文关闭分组、待追认状态与全局上下文预算上限

```text
astarray context status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--agent <agent-id>` | 具体 agentInstanceId |
| `--graph <graph-id>` | 上下文图标识 |
| `--json` | 输出机器可解析 JSON |

### `astarray context transaction`

上下文事务只读对账；--replay 幂等补齐缺口（不重复、不覆盖旧产物）

```text
astarray context transaction [options] <mission-id> <task-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--agent <agent-id>` **（必填）** | owner agentInstanceId |
| `--mode <mode-key>` | 模式键（assist/devolve） (default: "assist") |
| `--description <text>` | 任务描述（--replay 必填） |
| `--summary <text>` | 完成摘要（--replay 必填） |
| `--replay` | 执行幂等重放（只补齐缺口） |
| `--json` | JSON 输出 |


<a id="cmd-continuation"></a>

## `astarray continuation`

断点续接：产品路径为 breakpoints/resume；status/request 为实验性显式判定层（默认关闭）

```text
astarray continuation [options] [command]
```

### `astarray continuation breakpoints`

列出某会话的断点卡（只读；产品路径，不恢复）

```text
astarray continuation breakpoints [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--conversation <id>` **（必填）** | 会话标识 |
| `--json` | 机器可读输出 |

### `astarray continuation request`

显式请求续接某任务（结构化参数；领取不等于已派发）

```text
astarray continuation request [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission>` **（必填）** | 任务链所属 mission 标识 |
| `--task <task>` **（必填）** | 目标任务标识 |
| `--expected-revision <revision>` **（必填）** | 请求所依据的任务链 revision |
| `--request-id <id>` | 显式请求 ID（缺省随机生成） |
| `--json` | 机器可读输出 |

### `astarray continuation resume`

显式请求续接（断点驱动；幂等键 + 版本复核 + 既有恢复门禁）

```text
astarray continuation resume [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--breakpoint <id>` **（必填）** | 断点标识 |
| `--mission <id>` **（必填）** | mission 标识 |
| `--revision <n>` **（必填）** | 断点当前 revision（防陈旧操作） |
| `--request <id>` **（必填）** | 幂等键（断线重连复用同一 ID） |
| `--json` | 机器可读输出 |

### `astarray continuation status`

查看续接配置、有效回执与活动领取（只读，不派发）

```text
astarray continuation status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | 机器可读输出 |


<a id="cmd-cross-project"></a>

## `astarray cross-project`

跨项目授权与副本（只读；按来源/目标/个体过滤，不串数据）

```text
astarray cross-project [options] [command]
```

### `astarray cross-project import-copy`

按授权跨项目导入副本（真实写出目标；来源零写入；拒绝陈旧覆盖人工修改）

```text
astarray cross-project import-copy [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--authorization <id>` **（必填）** | 授权标识 |
| `--source-project <project-id>` **（必填）** | 来源项目标识 |
| `--target-project <project-id>` **（必填）** | 目标项目标识 |
| `--source-resource <relative-path>` **（必填）** | 来源资源相对路径（用于授权范围判定） |
| `--target-resource <relative-path>` **（必填）** | 目标资源相对路径（用于回执） |
| `--absolute-source <absolute-path>` **（必填）** | 来源绝对路径（真正被读取） |
| `--absolute-target <absolute-path>` **（必填）** | 目标绝对路径（真正被写出） |
| `--source-revision <revision>` **（必填）** | 来源项目 revision（必须与授权绑定一致） |
| `--arguments-hash <hash>` **（必填）** | 完整规范化参数哈希（必须与授权绑定一致） |
| `--source-project-root <dir>` **（必填）** | 来源项目根（用于把来源声明路径锚定到真实文件） |
| `--target-project-root <dir>` **（必填）** | 目标项目根（用于把目标声明路径锚定到真实文件） |
| `--expected-target-content-hash <hash>` | 目标预期内容哈希（给出时可判定人工改动；未给出且目标已存在则拒绝覆盖） |
| `--now <iso>` | 显式当前时间（ISO 8601） |
| `--json` | JSON 输出 |

### `astarray cross-project list`

列出跨项目授权与副本回执（副本显式标注，人工可分辨）

```text
astarray cross-project list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--source-project <project-id>` | 限定来源项目 |
| `--target-project <project-id>` | 限定目标项目 |
| `--agent <agent-instance-id>` | 限定接收个体（多同级个体互不串数据） |
| `--json` | JSON 输出 |

### `astarray cross-project read`

按授权跨项目只读（真实读取；来源零写入；未授权不触达资源）

```text
astarray cross-project read [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--authorization <id>` **（必填）** | 授权标识 |
| `--source-project <project-id>` **（必填）** | 来源项目标识 |
| `--target-project <project-id>` **（必填）** | 目标项目标识 |
| `--resource <relative-path>` **（必填）** | 来源资源相对路径（用于授权范围判定） |
| `--absolute-resource <absolute-path>` **（必填）** | 来源资源绝对路径（真正被读取） |
| `--arguments-hash <hash>` **（必填）** | 完整规范化参数哈希（必须与授权绑定一致） |
| `--source-revision <revision>` | 来源项目当前 revision（给出时须与授权绑定一致） |
| `--source-project-root <dir>` **（必填）** | 来源项目根（用于把声明路径锚定到真实文件） |
| `--expected-content-hash <hash>` | 期望内容哈希（不符即拒绝） |
| `--now <iso>` | 显式当前时间（ISO 8601） |
| `--json` | JSON 输出 |


<a id="cmd-direct-dispatch"></a>

## `astarray direct-dispatch`

把小型明确任务直投给具体次级 Agent（用户显式路由；不调用主 Agent 规划）

```text
astarray direct-dispatch [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--target <agent-instance-id>` **（必填）** | 目标次级 Agent 个体标识 |
| `--scope <text>` **（必填）** | 任务范围描述（有界，不改架构/公共契约） |
| `--instruction <text>` **（必填）** | 用户原始任务指令（原文保留） |
| `--acceptance <text>` **（必填）** | 可核对的验收标准 |
| `--anchor <task-id>` | 插入锚点：新任务排在它之后 |
| `--context-hash <sha256:hex>` | 显式附件引用哈希（可重复） (default: []) |
| `--force <text>` | 不符合直投资格时仍强制投递，需给出确认文本（缺省则不强制） |
| `--json` | JSON 输出 |


<a id="cmd-doctor"></a>

## `astarray doctor`

诊断环境

```text
astarray doctor [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | 输出机器可解析 JSON |
| `--provider <provider-id>` | 只报告该 Provider 的配置/凭据引用/支持等级（不探测网络） |
| `--errors` | 只读诊断：错误汇总（事实与推断分列；不执行进程、不联网、不写文件） |
| `--bundle` | 只读诊断：输出脱敏诊断包预览（纯构造，不落盘） |
| `--mission <mission-id>` | 诊断：限定可见范围（mission） |
| `--agent <agent-instance-id>` | 诊断：限定可见范围（具体 agentInstanceId） |
| `--since <iso>` | 诊断：时间窗下界（ISO 8601） |
| `--until <iso>` | 诊断：时间窗上界（ISO 8601） |
| `--page-size <count>` | 诊断：分页条数 |


<a id="cmd-event"></a>

## `astarray event`

紧急事件（只读状态；不恢复、不调模型）

```text
astarray event [options] [command]
```

### `astarray event status`

只读：事故日志与当前事故状态

```text
astarray event status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |


<a id="cmd-feedback-outbox"></a>

## `astarray feedback-outbox`

本地反馈补送死信（只读清点 / 人工重放 / 清除）

```text
astarray feedback-outbox [options] [command]
```

### `astarray feedback-outbox list`

列出永久性拒绝的死信（只读）

```text
astarray feedback-outbox list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray feedback-outbox remove`

人工清除死信（不可恢复）

```text
astarray feedback-outbox remove [options] <file>
```

| 选项 | 说明（原文） |
|---|---|
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray feedback-outbox requeue`

把死信原样写回补送队列（是否再次被拒由反馈进程判定）

```text
astarray feedback-outbox requeue [options] <file>
```

| 选项 | 说明（原文） |
|---|---|
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |


<a id="cmd-folder"></a>

## `astarray folder`

项目文件夹授权（预览卡/批准/撤销/执行前复检；一张卡一个文件夹）

```text
astarray folder [options] [command]
```

### `astarray folder approve`

认证用户批准一个文件夹（落库一条授权；一张卡一个文件夹）

```text
astarray folder approve [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` **（必填）** | 项目标识 |
| `--path <path>` **（必填）** | 要纳入的文件夹绝对路径 |
| `--permission <kind>` | read-only（默认）或 read-write |
| `--include-subdirectories` | 是否包含子目录（默认不含） |
| `--duration <kind>` | session（默认）或 until-revoked |
| `--grant-id <id>` **（必填）** | 本次授权的标识（同 ID 异参会被拒绝） |
| `--revision <number>` **（必填）** | 项目 revision（陈旧写入会被拒绝） |
| `--expires-at <iso>` | 过期时间（ISO） |
| `--known-project-root <project-id>=<path>` | 显式声明的已知项目根（可重复） |
| `--json` | JSON 输出 |

### `astarray folder check`

执行前复检：该路径+该权限是否被批准（只读，拒绝即非 0 退出）

```text
astarray folder check [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` **（必填）** | 项目标识 |
| `--path <path>` **（必填）** | 待检查的目标绝对路径 |
| `--permission <kind>` | read-only（默认）或 read-write |
| `--revision <number>` **（必填）** | 项目 revision（变化后旧许可失效） |
| `--json` | JSON 输出 |

### `astarray folder request`

生成文件夹授权卡（只预览，不落库；多个 --path 逐项出卡）

```text
astarray folder request [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` **（必填）** | 项目标识 |
| `--path <path>` | 要纳入的文件夹绝对路径（可重复；每项一张卡） |
| `--permission <kind>` | read-only（默认）或 read-write |
| `--include-subdirectories` | 是否包含子目录（默认不含） |
| `--duration <kind>` | session（默认，仅本次会话）或 until-revoked |
| `--known-project-root <project-id>=<path>` | 显式声明的已知项目根（可重复；用于跨项目/父目录检查） |
| `--json` | JSON 输出 |

### `astarray folder revoke`

撤销一条文件夹授权（只影响之后的操作；历史记录保留）

```text
astarray folder revoke [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` **（必填）** | 项目标识 |
| `--grant-id <id>` **（必填）** | 授权标识 |
| `--reason <text>` **（必填）** | 撤销原因（如实记录） |
| `--json` | JSON 输出 |


<a id="cmd-goal-mode"></a>

## `astarray goal-mode`

目标模式（实验能力）的只读状态：契约/绑定/可还原门禁/跳过原因

```text
astarray goal-mode [options] [command]
```

### `astarray goal-mode bind`

把已存在的 mission 绑定到目标（事后绑定，不改变本次派发结论）

```text
astarray goal-mode bind [options] <mission-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` **（必填）** | 目标标识 |
| `--json` | JSON 输出 |

### `astarray goal-mode confirm`

用户显式确认提案，生成 revision 1 契约（必须 --yes）

```text
astarray goal-mode confirm [options] <proposal-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` **（必填）** | 目标标识 |
| `--owner <user-id>` **（必填）** | 目标所有者（认证用户） |
| `--yes` | 确认这是用户的显式确认动作 |
| `--json` | JSON 输出 |

### `astarray goal-mode invalidate`

标记证据失效（暂停目标 + 需重新规划；K5 内核入口）

```text
astarray goal-mode invalidate [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` **（必填）** | 目标标识 |
| `--requirement <requirement-id...>` **（必填）** | 失效的要求标识（可多个） |
| `--reason <text>` **（必填）** | 失效原因（外部变化的可核对描述） |
| `--json` | JSON 输出 |

### `astarray goal-mode map`

把一条要求映射到任务节点（K2；不改契约 revision）

```text
astarray goal-mode map [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` **（必填）** | 目标标识 |
| `--requirement <requirement-id>` **（必填）** | 要求标识 |
| `--tasks <task-id...>` **（必填）** | 任务节点标识（可多个） |
| `--json` | JSON 输出 |

### `astarray goal-mode propose`

提交目标提案（不落契约；需用户 confirm）——从文件或 stdin 读 JSON

```text
astarray goal-mode propose [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--source <reference>` **（必填）** | 原始要求引用（由 harness 注入，模型不可自填） |
| `--file <path>` | 提案 JSON 文件；缺省从 stdin 读 |
| `--ttl-seconds <seconds>` | 提案有效期（缺省 1800） |
| `--json` | JSON 输出 |

### `astarray goal-mode recompute`

按当前证据（含 accepted 裁决）重算 V

```text
astarray goal-mode recompute [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` **（必填）** | 目标标识 |
| `--mission <mission-id>` **（必填）** | 证据所属 mission |
| `--json` | JSON 输出 |

### `astarray goal-mode reconcile`

操作者核对副作用后收口在途组（不重放工具）

```text
astarray goal-mode reconcile [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` **（必填）** | 目标标识 |
| `--group <group-id>` **（必填）** | 在途组标识 |
| `--note <text>` **（必填）** | 对账说明（核对过哪些副作用） |
| `--json` | JSON 输出 |

### `astarray goal-mode reconcile-task`

操作者核对副作用后把在途任务重新排队（不重放已完成动作）

```text
astarray goal-mode reconcile-task [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--task <task-id>` **（必填）** | 任务标识 |
| `--note <text>` **（必填）** | 对账说明 |
| `--json` | JSON 输出 |

### `astarray goal-mode replan`

暂停后恢复：清除 requiresReplanning（记录说明；不自动继续派发）

```text
astarray goal-mode replan [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` **（必填）** | 目标标识 |
| `--note <text>` **（必填）** | 重新规划说明 |
| `--json` | JSON 输出 |

### `astarray goal-mode status`

显示契约数、mission 绑定数、可还原门禁数与 hydrate 跳过原因

```text
astarray goal-mode status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` | 只看该目标的状态视图（无状态 ⇒ 退出码 2） |
| `--json` | JSON 输出 |

### `astarray goal-mode verdicts`

只读列出最近的派发判定记录（有界 200 条，不含正文）

```text
astarray goal-mode verdicts [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--recent <count>` | 显示最近多少条 (default: "20") |
| `--export <path>` | 只读导出全部保留记录为 JSONL（每行一条） |
| `--include-archive` | 导出时一并包含已归档记录 |
| `--json` | JSON 输出 |

### `astarray goal-mode violations`

只读查看目标的不变量违规（持久 + 可选归档）

```text
astarray goal-mode violations [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--goal <goal-id>` **（必填）** | 目标标识 |
| `--recent <count>` | 显示最近多少条 (default: "20") |
| `--include-archive` | 一并读取已归档记录 |
| `--json` | JSON 输出 |


<a id="cmd-graph-changes"></a>

## `astarray graph-changes`

只读查看 mission 的任务图变更审计（注入/删除/修订/重连）

```text
astarray graph-changes [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--json` | JSON 输出 |


<a id="cmd-gui"></a>

## `astarray gui`

本地 GUI 工作台（loopback HTTP + SSE；默认自动打开浏览器）

```text
astarray gui [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--port <port>` | 监听端口（0 为自动分配） |
| `--no-open` | 不自动打开浏览器 |
| `--runtime <runtime>` | 运行时（mock \| openai-compatible；缺省 mock） |
| `--provider-endpoint <url>` | openai-compatible 协议端点（必填） |
| `--provider-model <model>` | Provider 模型标识（必填） |
| `--provider-api-key-env <name>` | 存放 API key 的环境变量名 |
| `--provider-credential-reference <reference>` | 受保护凭据引用（优先于环境变量） |
| `--provider-request-timeout-seconds <seconds>` | Provider 单次请求超时秒数（缺省 30；长任务需放宽） |
| `--runtime-diagnostics-file <path>` | 把本次选中的运行时写入公开诊断报告（供安装验收；不含凭据） |
| `--egress-authorization-file <path>` | MCP 连接授权绑定文件（缺省 <state>/mcp/egress-authorizations.json；无绑定即拒绝工具调用） |
| `--egress-target-account <id>` | 释放目的端的独立来源（缺省取绑定目标；装配建议显式提供） |


<a id="cmd-guide"></a>

## `astarray guide`

运行中指导（GUIDE-01：提交并在安全点应用）

```text
astarray guide [options] [command]
```

### `astarray guide change`

追加/修订/新建任务（必须显式选择；不明确时请求澄清）

```text
astarray guide change [options] <instruction>
```

| 参数 | 说明 |
|---|---|
| `instruction` | 指导文本 |

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--task <task-id>` | 目标任务标识（new-task 可省略） |
| `--intent <intent>` | 变更类型：append\|revise\|new-task |
| `--task-revision <revision>` | 观察到的任务 revision (default: 1) |
| `--new-task <task-id>` | new-task 的独立任务标识 |
| `--invalidate-artifact <identifiers...>` | 修订使其失效的产物标识（可多个） (default: []) |
| `--invalidate-entry <identifiers...>` | 修订使其失效的验收条目标识（可多个） (default: []) |
| `--tier <tier>` | 行为档：record-only\|safe-point-guidance\|gate-and-request-pause (default: "safe-point-guidance") |
| `--json` | JSON 输出 |

### `astarray guide history`

查看任务的指导变更历史（追加/修订保留历史）

```text
astarray guide history [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--task <task-id>` **（必填）** | 任务标识 |
| `--json` | JSON 输出 |

### `astarray guide status`

查看指导接收/应用状态与安全点应用延迟

```text
astarray guide status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--guidance <guidance-id>` | 只查看某条指导 |
| `--json` | JSON 输出 |

### `astarray guide submit`

提交运行中指导（受理不等于已应用）

```text
astarray guide submit [options] <instruction>
```

| 参数 | 说明 |
|---|---|
| `instruction` | 指导文本 |

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--task <task-id>` **（必填）** | task 标识 |
| `--tier <tier>` | 行为档：record-only\|safe-point-guidance\|gate-and-request-pause (default: "safe-point-guidance") |
| `--json` | JSON 输出 |


<a id="cmd-history"></a>

## `astarray history`

本地运行历史（只读；分页查看工具调用/失败/过程说明/恢复分界）

```text
astarray history [options] [command]
```

### `astarray history list`

列出有运行历史的 mission（最近优先，分页）

```text
astarray history list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--page-size <count>` | 每页条数 (default: "20") |
| `--page <index>` | 页码（0 起） |
| `--after <mission-id>` | 游标：只列出该 mission 之后的条目 |
| `--json` | JSON 输出 |

### `astarray history show`

查看某个 mission 的运行历史（按游标分页；只读，不重放工具）

```text
astarray history show [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--page-size <count>` | 每页条数 (default: "20") |
| `--cursor <sequence>` | 上一页最后一条的序号 |
| `--search <text>` | 关键词检索（纯子串、大小写不敏感；不解释正则） |
| `--kind <kind>` | 只显示这些种类（可重复：tool-call/tool-failure/model-note/checkpoint/resume-boundary） |
| `--hide-run-history` | 关闭总显示开关（只隐藏，不删除） |
| `--show-process-explanations` | 显示过程说明（默认为隐藏） |
| `--hide-tool-calls` | 隐藏工具调用（只隐藏，不删除） |
| `--json` | JSON 输出 |

### `astarray history token-traces`

统计某工具失败到它下一次成功之间消耗的 token（只读；含按时间排序的日志）

```text
astarray history token-traces [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--json` | JSON 输出 |


<a id="cmd-human-changes"></a>

## `astarray human-changes`

查看人工工作树观察记录（只读）

```text
astarray human-changes [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--id <identifier>` | 查看单条观察的完整记录 |


<a id="cmd-inbox"></a>

## `astarray inbox`

协作收件箱（只读；空 ≠ 无消息）

```text
astarray inbox [options] [command]
```

### `astarray inbox deliver`

把某收件人的待投递消息写入本地 outbox（入队 ≠ 已处理）

```text
astarray inbox deliver [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--recipient <agent-instance-id>` **（必填）** | 收件人 Agent 实例标识 |
| `--transport <name>` | 传输实现（目前只支持 file-outbox） (default: "file-outbox") |
| `--json` | JSON 输出 |

### `astarray inbox list`

列出某收件人的收件箱消息（只读）

```text
astarray inbox list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--recipient <agent-instance-id>` **（必填）** | 收件人 Agent 实例标识 |
| `--state <state>` | 按状态过滤：received \| delivered \| processed \| completed \| failed |
| `--json` | JSON 输出 |


<a id="cmd-instruction"></a>

## `astarray instruction`

指令窗口（智能模式计数 / 排队 / 三分钟期限；只读优先，不冒充成果完成）

```text
astarray instruction [options] [command]
```

### `astarray instruction accept`

接收一条用户指令进入指令窗口（上限默认 3，超出即排队，不丢弃）

```text
astarray instruction accept [options] <text>
```

| 选项 | 说明（原文） |
|---|---|
| `--idempotency-key <key>` | 必需：幂等键（同键同参幂等复用，同键异参拒绝） |
| `--revision <revision>` | 指令 revision（修订绑定原指令，缺省 1） |
| `--now <iso>` | 显式接收时间（ISO 8601；缺省当前时间） |
| `--json` | JSON 输出 |

### `astarray instruction deadline`

评估一条指令的三分钟处理期限（超期如实报告，不伪报已派发）

```text
astarray instruction deadline [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--idempotency-key <key>` | 必需：指令幂等键 |
| `--now <iso>` | 显式当前时间（ISO 8601；缺省当前时间） |
| `--awaiting-clarification` | 该指令正在等待用户澄清（不得视为完成） |
| `--awaiting-permission` | 该指令正在等待权限裁决（门禁优先，不被补位绕过） |
| `--resting` | 计划休息中（门禁优先） |
| `--user-stopped` | 用户显式停止（门禁优先） |
| `--long-subordinate-task` | 存在长下级任务在途（不得阻塞接收新指令） |
| `--json` | JSON 输出 |

### `astarray instruction list`

列出指令窗口（窗口内 / 排队 / 终态）

```text
astarray instruction list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |


<a id="cmd-mcp"></a>

## `astarray mcp`

MCP 外部工具桥接（BRIDGE-01：stdio，仅最小工具面）

```text
astarray mcp [options] [command]
```

### `astarray mcp serve`

以 stdio 运行 MCP 服务器（换行分隔 JSON-RPC；stdout 仅 MCP 消息）

```text
astarray mcp serve [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--runtime <runtime>` | 运行时（mock \| openai-compatible；缺省 mock） |
| `--provider-endpoint <url>` | openai-compatible 协议端点（必填） |
| `--provider-model <model>` | Provider 模型标识（必填） |
| `--provider-api-key-env <name>` | 存放 API key 的环境变量名 |
| `--provider-credential-reference <reference>` | 受保护凭据引用（优先于环境变量） |
| `--provider-request-timeout-seconds <seconds>` | Provider 单次请求超时秒数（缺省 30；长任务需放宽） |
| `--runtime-diagnostics-file <path>` | 把本次选中的运行时写入公开诊断报告（供安装验收；不含凭据） |
| `--egress-authorization-file <path>` | MCP 连接授权绑定文件（缺省 <state>/mcp/egress-authorizations.json；无绑定即拒绝工具调用） |
| `--egress-target-account <id>` | 释放目的端的独立来源（缺省取绑定目标；装配建议显式提供） |


<a id="cmd-obs"></a>

## `astarray obs`

观测（只读；性能样本与诊断摘要，本地数据，不上传）

```text
astarray obs [options] [command]
```

### `astarray obs diag`

查询诊断摘要（按指纹聚合；事实与推断分列）

```text
astarray obs diag [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <id>` | 限定 mission |
| `--agent <agent-instance-id>` | 限定具体个体（不得读取同级记录） |
| `--since <iso>` | 时间窗下界（含） |
| `--until <iso>` | 时间窗上界（含） |
| `--page-size <number>` | 每页分组数 |
| `--cursor <cursor>` | 分页游标 |
| `--json` | JSON 输出 |

### `astarray obs export`

由用户主动导出诊断证据包到指定文件（不联网上传；缺窗口/脱敏说明即拒绝）

```text
astarray obs export [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--output <path>` **（必填）** | 证据包输出路径（JSON） |
| `--since <iso>` **（必填）** | 时间窗下界（含） |
| `--until <iso>` **（必填）** | 时间窗上界（含） |
| `--platform <name>` **（必填）** | 平台标识（如 win32-x64） |
| `--redaction <text>` **（必填）** | 脱敏说明（人可读，必须非空） |
| `--sections <list>` | 章节（逗号分隔；缺省 findings-summary,coverage-window,redaction-notes） |
| `--json` | JSON 输出 |

### `astarray obs perf`

查询性能样本（摘要或明细分页；无样本不等于用量为零）

```text
astarray obs perf [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--since <iso>` | 时间窗下界（含） |
| `--until <iso>` | 时间窗上界（含） |
| `--detail` | 返回明细分页（默认摘要） |
| `--page-size <number>` | 每页条数 |
| `--cursor <cursor>` | 分页游标 |
| `--json` | JSON 输出 |

### `astarray obs perf-rotate`

预览/执行进程样本保留策略（默认只预览，不改盘；--apply 才会先备份再重写）

```text
astarray obs perf-rotate [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--apply` | 真正执行（缺省仅预览） |
| `--budget-bytes <n>` | 存储预算字节数（缺省 10MB） |
| `--retention-hours <n>` | 保留小时数（缺省 24） |
| `--prune-backups` | 顺带清理超出条数/时限的备份（默认不清理） |
| `--max-backups <n>` | 备份最多保留几份（缺省 5） |
| `--json` | JSON 输出 |

### `astarray obs process`

查询进程样本（RSS/事件循环延迟/队列深度；无样本不等于没有消耗）

```text
astarray obs process [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--since <iso>` | 时间窗下界（含） |
| `--until <iso>` | 时间窗上界（含） |
| `--limit <number>` | 最多返回条数（缺省 50） |
| `--summary` | 返回聚合摘要（逐字段 min/mean/median，缺字段不计入分母） |
| `--json` | JSON 输出 |


<a id="cmd-onboarding"></a>

## `astarray onboarding`

首次/适时引导（只读判定：冷却、不再提示、入口位置）

```text
astarray onboarding [options] [command]
```

### `astarray onboarding status`

打印引导判定与项目/秘书入口可用性（只读）

```text
astarray onboarding status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--now <iso>` | 当前时间（ISO；缺省取系统时间） |
| `--typing` | 用户正在输入 |
| `--auth-pending` | 授权裁决进行中 |
| `--error-recovery` | 错误恢复中 |
| `--emergency` | 紧急状态 |
| `--high-load` | 高负载 |
| `--milestone` | 已完成里程碑（本地可解释信号） |
| `--asked-efficiency` | 用户主动问过效率（本地可解释信号） |
| `--duplicate-work` | 发现重复工作（本地可解释信号） |
| `--migration-state-unknown` | 迁移后本地状态缺失（不得重复弹首次） |
| `--json` | JSON 输出 |


<a id="cmd-perf"></a>

## `astarray perf`

性能概览（只读；由已落盘样本复算）

```text
astarray perf [options] [command]
```

### `astarray perf overview`

性能最小概览：范围/时间窗口/分页/摘要（无法测量时报不可报告，不报零）

```text
astarray perf overview [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` | 限定可见范围（mission） |
| `--since <iso>` | 时间窗下界（ISO 8601，含） |
| `--until <iso>` | 时间窗上界（ISO 8601，含） |
| `--detail <level>` | summary \| detail（缺省 summary） |
| `--page-size <count>` | detail 模式每页条数（缺省 20） |
| `--cursor <cursor>` | detail 模式分页游标（上一页 nextCursor） |
| `--json` | JSON 输出 |


<a id="cmd-preserve"></a>

## `astarray preserve`

本地保全（GIT-PRESERVE：远端同步失败后的独立可恢复快照）

```text
astarray preserve [options] [command]
```

### `astarray preserve create`

按远端同步结果生成或复用本地保全点

```text
astarray preserve create [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--repo <repository-path>` **（必填）** | 仓库路径 |
| `--sync-status <status>` **（必填）** | 同步状态：succeeded\|not-attempted\|attempting\|failed-network\|failed-authentication\|failed-rejected\|failed-no-remote\|failed-unknown |
| `--json` | JSON 输出 |

### `astarray preserve restore`

恢复到新目录（拒绝非空目标，不覆盖当前工作区）

```text
astarray preserve restore [options] <preservation-point-id>
```

| 参数 | 说明 |
|---|---|
| `preservation-point-id` | 保全点标识 |

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--into <directory>` **（必填）** | 恢复目标目录（必须为空或不存在） |
| `--json` | JSON 输出 |

### `astarray preserve show`

查看保全点状态与逐项完整性报告

```text
astarray preserve show [options] <preservation-point-id>
```

| 参数 | 说明 |
|---|---|
| `preservation-point-id` | 保全点标识 |

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--json` | JSON 输出 |

### `astarray preserve status`

列出某 mission 的保全点（无保全点诚实为 no-preservation）

```text
astarray preserve status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--json` | JSON 输出 |


<a id="cmd-preset"></a>

## `astarray preset`

预设（模型/Provider 预设列表）

```text
astarray preset [options] [command]
```

### `astarray preset list`

列出全部预设（内置 + 自定义）

```text
astarray preset list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | 输出机器可解析 JSON |


<a id="cmd-profile"></a>

## `astarray profile`

权限组管理（认证设置控制面）

```text
astarray profile [options] [command]
```

### `astarray profile copy`

复制自定义权限组

```text
astarray profile copy [options] <profileId> <newName>
```

| 参数 | 说明 |
|---|---|
| `profileId` | 权限组 ID |
| `newName` | 新名称 |

### `astarray profile create`

创建自定义权限组（来源 blank/assist/devolve/ponder/custom:<id>）

```text
astarray profile create [options] <name>
```

| 参数 | 说明 |
|---|---|
| `name` | 显示名称 |

| 选项 | 说明（原文） |
|---|---|
| `--from <source>` | 创建来源 (default: "blank") |

### `astarray profile delete`

删除自定义权限组（当前使用组必须先切换）

```text
astarray profile delete [options] <profileId>
```

| 参数 | 说明 |
|---|---|
| `profileId` | 权限组 ID |

### `astarray profile export`

导出公开可配置字段（剥离内部字段；覆盖前自动备份）

```text
astarray profile export [options] <reference>
```

| 参数 | 说明 |
|---|---|
| `reference` | builtin 或 profile ID |

| 选项 | 说明（原文） |
|---|---|
| `--out <path>` | 输出文件 |

### `astarray profile import`

导入公开配置（只接受可配置目录字段）

```text
astarray profile import [options] <file>
```

| 参数 | 说明 |
|---|---|
| `file` | JSON 文件 |

### `astarray profile list`

列出全部权限组（分页；无产品数量上限）

```text
astarray profile list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |
| `--page <n>` | 页码 (default: "1") |
| `--page-size <n>` | 每页数量 (default: "50") |

### `astarray profile rename`

重命名自定义权限组（ID 不变）

```text
astarray profile rename [options] <profileId> <newName>
```

| 参数 | 说明 |
|---|---|
| `profileId` | 权限组 ID |
| `newName` | 新名称 |

### `astarray profile reset`

重置为来源（blank/assist/devolve/ponder/custom:<id>）

```text
astarray profile reset [options] <profileId>
```

| 参数 | 说明 |
|---|---|
| `profileId` | 权限组 ID |

| 选项 | 说明（原文） |
|---|---|
| `--to <source>` | 重置来源 (default: "blank") |

### `astarray profile set-capability`

逐项三态设置（allow/ask/deny）

```text
astarray profile set-capability [options] <profileId> <capabilityId> <decision>
```

| 参数 | 说明 |
|---|---|
| `profileId` | 权限组 ID |
| `capabilityId` | 权限 ID |
| `decision` | allow\|ask\|deny |

### `astarray profile show`

显示当前/指定权限组公开详情

```text
astarray profile show [options] [reference]
```

| 参数 | 说明 |
|---|---|
| `reference` | builtin 或 profile ID（缺省为当前选择） |

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

### `astarray profile switch`

认证用户选择当前权限组（持久化；写入自动备份）

```text
astarray profile switch [options] <reference>
```

| 参数 | 说明 |
|---|---|
| `reference` | builtin 或 profile ID |


<a id="cmd-project"></a>

## `astarray project`

项目（只读；冷启动与重定位状态）

```text
astarray project [options] [command]
```

### `astarray project entry`

进入项目时检查重定位并给出提示（阻断时退出码 3）

```text
astarray project entry [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` **（必填）** | 项目标识 |
| `--root <path>` **（必填）** | 当前选择的项目根路径 |
| `--observed-identifier <id>` | 当前根观测到的项目标识 |
| `--choice <option>` | 三选项之一：view-history-only \| relocate \| exit |
| `--confirm-new-root <path>` | 重定位：用户确认的新项目根 |
| `--expected-location-revision <n>` | 重定位：用户确认时看到的登记 revision |
| `--json` | JSON 输出 |

### `astarray project reconcile`

重定位对账：判断换路径后能否自动恢复（只读；含写需人工确认，不重放已完成操作）

```text
astarray project reconcile [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--input <path>` **（必填）** | 对账输入 JSON 文件（显式的项目状态/映射/引用/未决操作） |
| `--json` | JSON 输出 |

### `astarray project status`

查询项目的冷启动状态：能否加载旧历史、能否执行任务、需要用户做什么

```text
astarray project status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` **（必填）** | 项目标识 |
| `--root <path>` **（必填）** | 当前选择的项目根路径 |
| `--observed-identifier <id>` | 当前根观测到的项目标识（不提供则按无法验证处理） |
| `--json` | JSON 输出 |


<a id="cmd-recover"></a>

## `astarray recover`

恢复中心：列出/查询/恢复/放弃 mission（只恢复安全节点）

```text
astarray recover [options] [command]
```

### `astarray recover abandon`

只关闭调度并保留可审计存档（不删除数据）

```text
astarray recover abandon [options] <mission-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

### `astarray recover list`

只读列出磁盘上的 mission（含损坏标记与租约）

```text
astarray recover list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

### `astarray recover resume`

只恢复安全节点；需裁决项逐项 blocked（不默认允许）

```text
astarray recover resume [options] <mission-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--execute` | 安全对账通过后真正续接 mission 完成未完成任务 |
| `--json` | JSON 输出 |

### `astarray recover show`

查询单个 mission 的磁盘状态与可信检查点可用性

```text
astarray recover show [options] <mission-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |


<a id="cmd-resume"></a>

## `astarray resume`

恢复一个任务

```text
astarray resume [options] <mission-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | 输出机器可解析 JSON |


<a id="cmd-run"></a>

## `astarray run`

运行一个任务

```text
astarray run [options] <prompt>
```

| 选项 | 说明（原文） |
|---|---|
| `--mode <mode>` | 运行模式: ponder \| assist \| devolve |
| `--runtime <runtime>` | 运行时: mock \| openai-compatible |
| `--json` | 输出机器可解析 JSON |
| `--timeout-seconds <seconds>` | 等待上限秒数；缺省不设固定上限，等待任务终态 |
| `--provider-endpoint <url>` | openai-compatible 协议端点（本地协议服务器或真实服务；必填） |
| `--provider-model <identifier>` | Provider 模型标识（必填） |
| `--provider-protocol <protocol>` | Provider 协议（缺省 openai-compatible；可选 anthropic-messages） |
| `--provider-api-key-env <variable>` | 存放 API key 的环境变量名（缺省 ASTARRAY_PROVIDER_API_KEY；不落盘、不回显） |
| `--provider-credential-reference <reference>` | 受保护凭据引用（优先于环境变量） |
| `--provider-request-timeout-seconds <seconds>` | Provider 单次请求超时秒数（缺省 30；长任务需放宽） |
| `--perf-collect` | 采集本进程性能样本（默认关闭；仅 run 命令，R73） |
| `--emit-execution-events` | 执行状态事件写到 stdout（默认写 stderr，不改变 --json 的 stdout 契约） |
| `--no-emit-execution-events` | 完全关闭执行状态事件输出 |
| `--goal <goal-id>` | 把本次 mission 绑定到该目标（创建时绑定；需已存在目标契约） |
| `--goal-enforce` | 强制模式：目标门禁不通过 ⇒ 阻断派发/停止调度（缺省只观察） |
| `--goal-require-completion` | 完成耦合：目标证据不齐 ⇒ 不判 done |
| `--goal-budget <count>` | 任务级工具调用预算（与目标上限取更严） |
| `--model-planning` | 启用模型任务分解（规划器产出多节点；缺省单节点） |
| `--sandbox-weak` | 启用弱隔离（受限令牌+Low IL；写受限、读不设防；仅在强档不可用时显式选择） |
| `--conversation` | 对话模式：无工具调用、无产物时纯文本回复不要求完成控制事件 |


<a id="cmd-sandbox"></a>

## `astarray sandbox`

受控执行沙箱诊断（只读；不启动进程）

```text
astarray sandbox [options] [command]
```

### `astarray sandbox self-check`

输出受控执行验收记录（OS/架构/后端/安装包版本/可执行性）

```text
astarray sandbox self-check [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | 机器可读输出 |
| `--application-root <path>` | 安装根（含 native/sandbox-helper 与 package.json） |


<a id="cmd-scan-records"></a>

## `astarray scan-records`

只读查看持久化的提示词扫描记录（结论字段，不含正文）

```text
astarray scan-records [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--recent <count>` | 显示最近多少条 (default: "20") |
| `--json` | JSON 输出 |


<a id="cmd-secretary"></a>

## `astarray secretary`

秘书（只读状态：默认不限预算、默认全天；启动不阻塞项目对话）

```text
astarray secretary [options] [command]
```

### `astarray secretary status`

打印秘书默认值与当前判定（只读）

```text
astarray secretary status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--tokens-used <count>` | 本会话已用 token 数 |
| `--session-token-limit <count>` | 显式会话 token 上限（缺省不限） |
| `--minute-of-day <minute>` | 当前本地分钟数（0–1440） |
| `--start-minute <minute>` | 工作时段起点（本地分钟；缺省全天） |
| `--end-minute <minute>` | 工作时段终点（本地分钟；缺省全天） |
| `--project-busy` | 项目对话正在进行（秘书应推迟） |
| `--habit <habit>` | 使用习惯：project-first \| secretary-first |
| `--json` | JSON 输出 |


<a id="cmd-session"></a>

## `astarray session`

会话提升与关闭导出（认证设置控制面）

```text
astarray session [options] [command]
```

### `astarray session elevate`

认证用户创建会话/个体提升（不提供提升主 Agent）

```text
astarray session elevate [options] <sessionId> <capabilityId> <decision>
```

| 参数 | 说明 |
|---|---|
| `sessionId` | 会话 ID |
| `capabilityId` | 权限 ID |
| `decision` | allow\|ask（提升方向必须更宽） |

| 选项 | 说明（原文） |
|---|---|
| `--agent <agentInstanceId>` | 具体次级 Agent（缺省=会话级） |
| `--ttl-seconds <n>` | 到期秒数（缺省=不过期） |

### `astarray session elevation-list`

查看会话级/个体级临时提升

```text
astarray session elevation-list [options] <sessionId>
```

| 参数 | 说明 |
|---|---|
| `sessionId` | 会话 ID |

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

### `astarray session revoke-elevation`

撤销指定临时提升

```text
astarray session revoke-elevation [options] <sessionId> <elevationId>
```

| 参数 | 说明 |
|---|---|
| `sessionId` | 会话 ID |
| `elevationId` | 提升 ID |

### `astarray session shutdown`

关闭会话：收敛 → 可选导出（受控备份）→ 无条件撤销全部提升

```text
astarray session shutdown [options] <sessionId>
```

| 参数 | 说明 |
|---|---|
| `sessionId` | 会话 ID |

| 选项 | 说明（原文） |
|---|---|
| `--export <path>` | 导出公开有效配置路径 |
| `--json` | JSON 输出 |


<a id="cmd-settings"></a>

## `astarray settings`

设置入口（参数授权总开关与每工具细分）

```text
astarray settings [options] [command]
```

### `astarray settings parameter-authorization`

读取或写入参数授权设置（放宽权限需 --confirm）

```text
astarray settings parameter-authorization [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--state-dir <dir>` | 状态目录 |
| `--disable-granularity` | 关闭每工具参数细分（可能放宽权限） |
| `--disable-parameter-authorization` | 关闭参数授权总开关（可能放宽权限） |
| `--tool <spec>` | 工具授权形态：工具名:统一效果[:规则ID=效果,...]（可重复） |
| `--confirm` | 已获认证用户确认（放宽权限时必需） |
| `--json` | JSON 输出 |


<a id="cmd-similarity"></a>

## `astarray similarity`

实验性诊断聚类（默认关闭；需 --enable）

```text
astarray similarity [options] <subcommand>
```

| 参数 | 说明 |
|---|---|
| `subcommand` | status\|build\|list\|inspect\|find-related\|feedback |

| 选项 | 说明（原文） |
|---|---|
| `--project <identifier>` | 项目标识 (default: "workspace") |
| `--group <identifier>` | 组标识 |
| `--verdict <verdict>` | agree\|disagree\|note (default: "note") |
| `--note <text>` | 意见文本 (default: "") |
| `--enable` | 显式启用聚类（默认关闭） (default: false) |


<a id="cmd-status"></a>

## `astarray status`

查询任务状态

```text
astarray status [options] [mission-id]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | 输出机器可解析 JSON |


<a id="cmd-summary"></a>

## `astarray summary`

摘要（SUM-01：清单、分页读取与章节展开）

```text
astarray summary [options] [command]
```

### `astarray summary build`

把 mission 工作存档汇总为摘要并原子发布

```text
astarray summary build [options] <mission-id>
```

| 参数 | 说明 |
|---|---|
| `mission-id` | mission 标识 |

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

### `astarray summary list`

列出已发布摘要来源（无来源时状态为 no-summary）

```text
astarray summary list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--json` | JSON 输出 |

### `astarray summary publish`

发布调用方提供的摘要来源（conversation / report / deferred-file）

```text
astarray summary publish [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--source-kind <kind>` **（必填）** | 来源种类：conversation \| report \| deferred-file（work-archive 用 build） |
| `--source <identifier>` **（必填）** | 来源标识（如 session-1 / report-set / deferred-queue） |
| `--payload <path>` **（必填）** | 载荷 JSON 文件路径（形如 { "turns": [...] }） |
| `--json` | JSON 输出 |

### `astarray summary show`

读取摘要：默认概览，可用 --chunk 展开章节

```text
astarray summary show [options] <source-identifier>
```

| 参数 | 说明 |
|---|---|
| `source-identifier` | 摘要来源标识（通常为 mission id） |

| 选项 | 说明（原文） |
|---|---|
| `--level <level>` | 详细度：summary\|outline\|section\|detail (default: "summary") |
| `--page-size <size>` | 每页分块数 (default: 10) |
| `--chunk <chunk-identifier>` | 展开指定章节 |
| `--max-return-units <units>` | 单次返回计量单位上限（只裁剪本次返回） |
| `--json` | JSON 输出 |


<a id="cmd-task-ledger"></a>

## `astarray task-ledger`

两套记账对账与差异历史（只读；不改任何一边）

```text
astarray task-ledger [options] [command]
```

### `astarray task-ledger apply-writeback`

人工批准后应用写回提案（只执行 mark-sequence-done；revision 双重校验）

```text
astarray task-ledger apply-writeback [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--sequence <sequence-id>` | 序列标识（缺省用绑定索引） |
| `--owner <agent-instance-id>` | 序列 owner（缺省用绑定索引） |
| `--approved-by <user>` **（必填）** | 批准人（必需，人工） |
| `--expected-revision <n>` **（必填）** | 期望的序列 revision（防旧提案覆盖） |
| `--json` | JSON 输出 |

### `astarray task-ledger bind-task-map`

登记 mission 任务 ↔ 序列节点 的显式映射（写回提案按映射对齐）

```text
astarray task-ledger bind-task-map [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` **（必填）** | mission 标识 |
| `--sequence <sequence-id>` | 序列标识（缺省用绑定索引） |
| `--owner <agent-instance-id>` | 序列 owner（缺省用绑定索引） |
| `--mission-task <task-id>` **（必填）** | mission 任务标识（如 T-01） |
| `--sequence-task <task-id>` **（必填）** | 序列节点标识 |
| `--json` | JSON 输出 |

### `astarray task-ledger status`

显示 mission 任务链与权威序列的差异，以及最近 N 条差异历史

```text
astarray task-ledger status [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` | mission 标识 |
| `--sequence <sequence-id>` | 权威任务序列标识 |
| `--owner <agent-instance-id>` | 序列 owner（个体标识） |
| `--recent <count>` | 最近多少条差异历史 (default: "10") |
| `--list-bindings` | 只读列出已登记的 mission↔序列 索引（无需 mission） |
| `--task <task-id>` | 单任务派发只读预检（需要 --mission；不改任务链、不派发） |
| `--deferred-insertions` | 只读列出推迟到下一组的待消费插入队列（可配 --mission 过滤） |
| `--propose-writeback` | 只读生成写回提案（不执行写回；需要 --mission） |
| `--summary` | 一屏只读汇总：差异 + 写回提案 + 待消费队列 + 丢弃计数（需要 --mission） |
| `--json` | JSON 输出 |


<a id="cmd-tool-package"></a>

## `astarray tool-package`

工具包版本管理（锁定/启用/停用/升级/回滚；不自动升级）

```text
astarray tool-package [options] [command]
```

### `astarray tool-package authorize-upgrade`

为含新增副作用的升级签发重新授权记录（先展示差异；签发与执行分离）

```text
astarray tool-package authorize-upgrade [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` | 项目标识 |
| `--tool-version <version>` | 目标版本 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray tool-package cancel`

取消后续运行（保留在途调用，待按安全点收敛）

```text
astarray tool-package cancel [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` | 项目标识 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray tool-package describe`

展示两版本之间的行为/依赖/权限差异与是否需要重新授权

```text
astarray tool-package describe [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--from <version>` | 源版本 |
| `--to <version>` | 目标版本 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray tool-package disable`

停用（阻止新运行；在途调用仍按安全点收敛，不删除）

```text
astarray tool-package disable [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` | 项目标识 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray tool-package enable`

在项目内启用指定版本

```text
astarray tool-package enable [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` | 项目标识 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |
| `--tool-version <version>` | 目标版本 |

### `astarray tool-package feedback`

列出工具包管理操作的独立反馈（来源/动作/revision/结果）

```text
astarray tool-package feedback [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray tool-package list`

列出已登记版本与项目锁定（只读）

```text
astarray tool-package list [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray tool-package recover`

崩溃恢复：把半提交的版本切换收敛到可信版本

```text
astarray tool-package recover [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` | 项目标识 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray tool-package rollback`

回滚到指定版本（只切换后续使用版本，不撤销历史副作用）

```text
astarray tool-package rollback [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` | 项目标识 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |
| `--tool-version <version>` | 目标版本 |

### `astarray tool-package status`

显示项目锁定版本、启用状态与 revision（只读）

```text
astarray tool-package status [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` | 项目标识 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |

### `astarray tool-package upgrade`

升级到指定版本（含新增副作用时须 --reauthorization-record）

```text
astarray tool-package upgrade [options] <tool-package-id>
```

| 选项 | 说明（原文） |
|---|---|
| `--project <project-id>` | 项目标识 |
| `--state-dir <dir>` | 状态目录 |
| `--json` | JSON 输出 |
| `--tool-version <version>` | 目标版本 |
| `--reauthorization-record <record-id>` | 该版本新增副作用的重新授权记录标识（本地签发，须先取得） |


<a id="cmd-usage"></a>

## `astarray usage`

用量概览（只读；由已落盘账目复算）

```text
astarray usage [options] [command]
```

### `astarray usage overview`

用量最小概览：范围/明细分页/预算（只报本地账目估算，不冒充官方余额）

```text
astarray usage overview [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--mission <mission-id>` | 限定可见范围（mission） |
| `--agent <agent-instance-id>` | 限定可见范围（具体 agentInstanceId，避免读取他人明细） |
| `--source-kind <kind>` | 来源种类：work-archive（缺省）\| conversation \| report \| deferred-file |
| `--detail <level>` | summary \| detail（缺省 summary） |
| `--page-size <count>` | detail 模式每页条数（缺省 20） |
| `--cursor <cursor>` | detail 模式分页游标（上一页 nextCursor） |
| `--input-token-budget <tokens>` | 可选输入 token 预算（给出时做预算判定） |
| `--json` | JSON 输出 |


<a id="cmd-workflow"></a>

## `astarray workflow`

独立工作助手纵向闭环（本地控制面；仅登记本次派出的 Agent）

```text
astarray workflow [options] [command]
```

### `astarray workflow run`

运行纵向闭环场景：readonly-analysis | small-coding

```text
astarray workflow run [options]
```

| 选项 | 说明（原文） |
|---|---|
| `--scenario <name>` **（必填）** | readonly-analysis \| small-coding |
| `--mission <mission-id>` | mission 标识（readonly-analysis） |
| `--scope <text>` | 侦察范围描述（readonly-analysis） |
| `--digest-file <path>` | PROJECT_CONTEXT_DIGEST_V1 JSON 文件路径 |
| `--task <task-id>` | 任务标识（small-coding） |
| `--task-revision <n>` | 任务 revision（缺省 1） |
| `--appointment <appointment-id>` | 任命标识 |
| `--implementation-agent <agent-id>` | 实现者 agentInstanceId |
| `--testing-agent <agent-id>` | 测试者 agentInstanceId |
| `--acceptance-agent <agent-id>` | 验收者 agentInstanceId |
| `--commit <hash>` | 贡献提交哈希 |
| `--json` | JSON 输出 |


## 4. `package.json` scripts 参考（全部 58 个）

| script 名 | 实际命令内容 |
|---|---|
| `build` | `tsup` |
| `typecheck` | `tsc --noEmit` |
| `lint` | `eslint .` |
| `pretest` | `npm run build` |
| `test` | `vitest run` |
| `test:coverage` | `vitest run --coverage` |
| `verify:privacy` | `node scripts/check-public-privacy.mjs` |
| `verify:internal-user-walkthrough` | `node scripts/internal-user-test-walkthrough.mjs` |
| `build:sandbox-helper` | `node scripts/build-sandbox-helper.mjs` |
| `check` | `npm run verify:privacy && npm run typecheck && npm run lint && npm run build && npm run test` |
| `check:low-parallel` | `npm run verify:privacy && npm run typecheck && npm run lint && npm run build && vitest run --maxWorkers=2` |
| `prepack` | `npm run typecheck && npm run lint && npm run build && npm run test:serial` |
| `verify:sdk-consumer` | `node scripts/verify-sdk-consumer.mjs` |
| `verify:e2e01` | `node scripts/e2e01-acceptance.mjs fixture` |
| `verify:e2e01-03-harness` | `node scripts/verify-e2e01-03-concurrency-harness.mjs --allow-live-request --permission-decision allow-once --mode devolve` |
| `verify:security-coverage` | `node scripts/verify-security-coverage.mjs` |
| `verify:mutation-kills` | `node scripts/verify-mutation-kills.mjs` |
| `verify:read-format-package` | `node scripts/verify-read-format-package.mjs` |
| `verify:entry-runtime-selection` | `node scripts/verify-entry-runtime-selection.mjs` |
| `verify:cross-process-lock` | `node scripts/verify-cross-process-file-lock.mjs` |
| `verify:two-process-stale-write` | `node scripts/verify-two-process-stale-write.mjs` |
| `verify:tarball-install` | `node scripts/verify-tarball-isolation-install.mjs` |
| `verify:provider-tool-protocol` | `node scripts/verify-provider-tool-protocol.mjs` |
| `verify:provider-live-request` | `node scripts/verify-provider-request-against-endpoint.mjs` |
| `verify:t07d-r2-04-live` | `node scripts/verify-t07d-r2-04-live-write.mjs` |
| `verify:t07d-r2-04-dry` | `node scripts/verify-t07d-r2-04-live-dry-run.mjs` |
| `verify:t07d-r2-04-tarball-dry` | `node scripts/verify-t07d-r2-04-tarball-live.mjs --dry-run` |
| `verify:t07d-r2-04-tarball-live` | `node scripts/verify-t07d-r2-04-tarball-live.mjs --allow-live-request` |
| `verify:observability-entry-package` | `node scripts/verify-observability-entry-package.mjs` |
| `verify:instruction-entry-package` | `node scripts/verify-instruction-entry-package.mjs` |
| `verify:toolkit-package` | `node scripts/verify-toolkit-package.mjs` |
| `verify:exec01-06-package` | `node scripts/verify-exec01-06-package.mjs` |
| `verify:u2-flash-probe` | `node scripts/verify-u2-flash-continuous-reception.mjs --probe-only` |
| `verify:u2-flash-continuous-reception` | `node scripts/verify-u2-flash-continuous-reception.mjs` |
| `test:scripts` | `node scripts/run-script-tests.mjs` |
| `verify:contract-sdk` | `node scripts/verify-contract-sdk-package.mjs` |
| `verify:relocation-batch` | `node scripts/verify-relocation-batch-sample.mjs` |
| `verify:docview-measurement` | `node scripts/verify-docview-measurement.mjs --package-dir .tmp/docview-measurement-package/node_modules/astarray` |
| `verify:history-measurement` | `npx tsx scripts/verify-history-measurement.mjs` |
| `verify:perf-overview-package` | `node scripts/verify-perf-overview-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:project-pressure-package` | `node scripts/verify-project-pressure-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:diagnostic-package` | `node scripts/verify-diagnostic-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:guidance-package` | `node scripts/verify-guidance-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:usage-package` | `node scripts/verify-usage-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:accuracy-package` | `node scripts/verify-accuracy-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:accuracy-settings-package` | `node scripts/verify-accuracy-settings-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:accuracy-e2e-package` | `node scripts/verify-accuracy-e2e-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:comm-package` | `node scripts/verify-comm-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:secretary-package` | `node scripts/verify-secretary-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:onboarding-package` | `node scripts/verify-onboarding-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:cli-json-package` | `node scripts/verify-cli-json-package.mjs --package-dir .tmp/perf-pkg/node_modules/astarray` |
| `verify:summary-annotation` | `npx tsx scripts/verify-summary-annotation.mjs --samples docs/reports/SUM02_04_ANNOTATION_TEMPLATE.jsonl` |
| `verify:event01-criteria` | `npx tsx scripts/verify-event01-criteria.mjs --criteria docs/reports/EVENT01_ACCEPTANCE_CRITERIA_TEMPLATE.json --allow-incomplete` |
| `verify:event01-package` | `node scripts/verify-event01-package.mjs --package-dir .tmp/comm-install/node_modules/astarray` |
| `test:serial` | `vitest run --no-file-parallelism` |
| `verify:exec01-03-preconditions` | `node scripts/verify-exec01-03-preconditions.mjs` |
| `verify:decoupling-imports` | `node scripts/check-decoupling-imports.mjs` |
| `verify:exp-package` | `node scripts/verify-exp-package.mjs --package-dir .` |

> 常用核对点：`pretest` 会先执行 `npm run build`；`prepack` 实际执行 `npm run typecheck && npm run lint && npm run build && npm run test:serial`（**不是** `npm run check`）；`check` 依次执行 `verify:privacy`、`typecheck`、`lint`、`build`、`test`（会产出 `dist`）；`test:serial` 配置见上表；`verify:security-coverage` 读取覆盖率摘要，需先跑 `test:coverage`。

