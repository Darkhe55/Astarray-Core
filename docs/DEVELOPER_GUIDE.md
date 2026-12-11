# Astarray 开发者指南（Core 仓）

> 面向在本仓库（`Astarray-Core`）使用、扩展和维护核心与 CLI 的开发者。
> 本文覆盖 **Core 的功能域与使用入口**、开发命令、架构边界、测试与扩展规范。
> 状态：2026-12-12 整理。历史验收口径见 [`PLAN_STATUS.md`](../PLAN_STATUS.md) 与 `docs/reports/`；子命令的完整参数以 `astarray <命令> --help` 为准。

## 1. 仓库边界

本仓库是公开源码仓库，包含：

- `packages/core`：核心（领域类型、编排、运行时、工具、基础设施）；
- `packages/tui`：npm CLI 与终端界面（`astarray` 包的 bin）；
- `packages/core/src/public-sdk.ts`：对外稳定 SDK 门面（CLI/TUI 共用）；
- 公开测试（`tests/`）与验收脚本（`scripts/`）。

不包含 Web GUI 与桌面版（在单独仓库）。GUI 通过同级路径引用本仓源码；不要把 UI 代码复制回本仓，也不要在本仓写私有仓库的路径描述。

## 2. 环境与安装

- Node.js **≥ 20**（工程 CI 覆盖 20 与 22 两档）；
- 依赖：`npm ci`（需要时再安装，不在检查流程里隐式安装）。

```bash
npm ci
npm run check     # privacy → typecheck → lint → build → test
```

## 3. 目录结构

```text
astarray/
├─ packages/
│  ├─ core/src/
│  │  ├─ core/             # 领域类型、Schema、状态机、权限、DAG
│  │  ├─ application/      # 装配（createApplicationRuntime、facade 依赖）
│  │  ├─ orchestration/    # 主/次/三/四级 Agent、派发、目标模式、恢复
│  │  ├─ runtime/          # AgentRuntime、工具循环、模型运行时池
│  │  ├─ tools/            # 工具描述符、注册表、权限包装、内置工具
│  │  ├─ infra/            # 存储、文件锁、原子写、审计
│  │  ├─ bridge/           # MCP/外部桥
│  │  ├─ measurement/      # 计量与质量评估
│  │  ├─ summarization/    # 摘要与上下文关闭/回访
│  │  ├─ runtime-guidance/ # 运行中指导
│  │  ├─ feedback-process/ # 独立反馈进程
│  │  ├─ public-sdk.ts     # 稳定门面（AstarrayApplicationFacade）
│  │  └─ public-sdk-facets/# 门面分区（goal、usage 等）
│  └─ tui/src/             # CLI 入口、headless CLI、Ink TUI
├─ tests/                  # core/unit|integration|orchestration|runtime|toolkit、tui、scripts
├─ docs/                   # architecture.md、adr/、reports/
├─ scripts/                # 构建、隐私、解耦、变异、验收脚本
└─ .github/workflows/      # CI 门禁
```

## 4. 功能域与使用入口

CLI 由 `packages/tui/src/cli.tsx` 注册命令组；每组都有 `--help`。下面按功能域给出入口与行为要点。

### 4.0 顶层命令总览

以下为 `astarray --help` 的顶层命令（描述取自 CLI；子命令与参数以对应 `--help` 为准）：

| 命令 | 说明 |
|---|---|
| `run [options] <prompt>` | 运行一个任务 |
| `resume [options] <mission-id>` | 恢复一个任务 |
| `status [options] [mission-id]` | 查询任务状态 |
| `cancel [options] <mission-id>` | 取消一个任务 |
| `doctor [options]` | 诊断环境 |
| `config` | 配置管理（含 `provider`、凭据等） |
| `profile` | 权限组管理（认证设置控制面） |
| `session` | 会话提升与关闭导出（认证设置控制面） |
| `settings` | 设置入口（参数授权总开关与每工具细分） |
| `project` | 项目（只读；冷启动与重定位状态） |
| `workflow` | 独立工作助手纵向闭环（本地控制面；仅登记本次派出的 Agent） |
| `direct-dispatch [options]` | 把小型明确任务直投给具体次级 Agent（用户显式路由） |
| `agent-tree [options]` | 只读查看四层 Agent 结构与路由通道 |
| `collaboration` | 协作（只读拓扑与投递状态） |
| `inbox` | 协作收件箱（只读；空 ≠ 无消息） |
| `secretary` | 秘书（只读状态；启动不阻塞项目对话） |
| `goal-mode` | 目标模式（实验能力）的只读状态：契约/绑定/可还原门禁/跳过原因 |
| `task-ledger` | 两套记账对账与差异历史（只读；不改任何一边） |
| `graph-changes [options]` | 只读查看 mission 的任务图变更审计（注入/删除/修订/重连） |
| `scan-records [options]` | 只读查看持久化的提示词扫描记录（结论字段，不含正文） |
| `history` | 本地运行历史（只读；分页查看工具调用/失败/过程说明/恢复分界） |
| `context` | 上下文生命周期（预算/关闭/回访） |
| `summary` | 摘要（清单、分页读取与章节展开） |
| `guide` | 运行中指导（提交并在安全点应用） |
| `continuation` | 断点续接：产品路径 `breakpoints/resume`；`status/request` 为实验性显式判定层 |
| `recover` | 恢复中心：列出/查询/恢复/放弃 mission（只恢复安全节点） |
| `preserve` | 本地保全（远端同步失败后的独立可恢复快照） |
| `folder` | 项目文件夹授权（预览卡/批准/撤销/执行前复检） |
| `cross-project` | 跨项目授权与副本（只读；按来源/目标/个体过滤） |
| `mcp` | MCP 外部工具桥接（stdio，仅最小工具面） |
| `tool-package` | 工具包版本管理（锁定/启用/停用/升级/回滚；不自动升级） |
| `sandbox` | 受控执行沙箱诊断（只读；不启动进程） |
| `instruction` | 指令窗口（智能模式计数/排队/三分钟期限） |
| `event` | 紧急事件（只读状态；不恢复、不调模型） |
| `feedback-outbox` | 本地反馈补送死信（只读清点/人工重放/清除） |
| `obs` | 观测（只读；性能样本与诊断摘要，本地数据，不上传） |
| `metrics` / `usage` / `perf` / `token-traces` | 指标、用量、性能与 token 追踪（由已落盘账目/样本复算） |
| `accuracy` | 准确性检查档位/预算（默认标准档，仅认证用户可配置） |
| `similarity` | 实验性诊断聚类（默认关闭；需 `--enable`） |
| `human-changes` | 查看人工工作树观察记录（只读） |
| `preset` | 预设（模型/Provider 预设列表） |
| `concurrent` | 并发变更（人工/Agent 并发冲突视图） |
| `onboarding` | 首次/适时引导（只读判定：冷却、不再提示、入口位置） |
| `gui [options]` | 本地 GUI 工作台（loopback HTTP + SSE；公开构建的该子命令可能不可用） |

**通用约定**：只读命令不写状态、不调模型；"只读"不等于"无副作用"（个别诊断命令仍需按命令说明核对），以退出码 + JSON 状态为准。

### 4.1 快速开始

```bash
astarray run "一个明确的小任务" --mode assist --runtime mock --json
astarray status --json
astarray doctor --json
```

- `run`：提交一次任务并等待结果；`--runtime mock` 不触发外部模型；
- `status`：会话/任务状态；`doctor`：环境与运行时诊断（诊断不全是只读，按命令说明核对副作用）；
- 机器消费用 JSON 与退出码，不要用输出里的成功词代替状态。

### 4.2 运行模式

| 模式 | 语义 |
|---|---|
| `ponder` | 只读分析：本地只读工具边界，不出现可调整权限矩阵 |
| `assist` | 协同：按作用范围与设置由有权上级或用户裁决；项目外/外部软件/范围未知需人工确认 |
| `devolve` | 放权：默认允许，可逐项改为询问/禁止；不自动启用实验功能 |

权限模型为 `deny / ask / allow`，支持命名权限组（`profile`、`session` 命令组）。

### 4.3 模型与 Provider（ADR-0026）

- CLI 协议运行时名为 `openai-compatible`；SDK 使用 `runtime: "provider"` 并注入 `ProviderRuntimeRegistry`。
- 先配置受保护凭据引用，再运行（示例占位值需替换）：

```bash
astarray config provider credential-set --help
astarray config provider register --help
astarray run "任务" --mode assist --runtime openai-compatible \
  --provider-model "<model-id>" --provider-credential-reference "<reference-id>" \
  --timeout-seconds 120
```

- `--provider-endpoint` 使用完整请求 URL（不假定自动补全路径）；密钥优先走受保护凭据引用，不要写进提示词/命令/日志。
- **多账户与按 Agent 选择**：SDK 用 `options.modelConfigurations` 传多份配置（`configurationId` 区分账户），`setAgentModelBinding` 按 `application/project/session/agent` 作用域绑定。
- **用途允许列表与任务预设**：用途（`strategic-main`、`project-secondary`、`implementation`、`testing`、`acceptance` 等）的允许列表/策略存储在状态目录；`TaskAgentPreset` 按任务类型匹配（只建议，不自动采用）。
- **策略语义**：`fixed` 只试首个候选（失败即失败）；`ordered-fallback` 按序回退并写 `AGENT_MODEL_SWITCH_V1` 审计（有界）；`automatic-within-list` 在候选集内自动选择、不写切换审计；`manual-each-run` 由宿主逐次手选后登记。列表耗尽一律 fail-closed，不回落默认 provider。

### 4.4 权限与安全

- `profile`：权限组管理；`session`：会话提升/关闭导出；
- 安装：独立开关 + 精确参数绑定 + 执行前检查；项目外/全局变更需逐次授权；
- 敏感内容：全模式禁读敏感文件、出站内容门禁、凭据隔离（`verified` 扫描记录见 `scan-records`）；
- `parameter-authorization`：参数级授权设置；`elevate`/`revoke-elevation`：会话内权限提升与回收。

### 4.5 任务、目标与账本

- `goal-mode status [--goal <id>]`：目标模式只读视图（契约、mission 绑定、门禁重算）；**不提供写入口**，创建契约/激活目标由宿主 API 调用；
- `task-ledger`：任务账本（状态索引、摘要、漂移记录）；`reconcile`/`reconcile-task`：对账；
- `graph-changes`：任务图变更日志；`apply-writeback`：写回应用；`bind-task-map`：mission↔序列任务映射；
- 任务图编辑、乱序派发、运行时插入等由 `orchestration/` 提供，CLI 入口见各命令组 `--help`。

### 4.6 多 Agent 与协作

- `agent-tree`：Agent 层级/派生关系；
- `collaboration`、`inbox`、`send`、`direct-dispatch`、`secretary`：受权通信、信箱、直达派发、秘书职能；
- 主 Agent 只读 + 任务提案边界、次级负责 Git 分流/审查/合并、三级执行、必要时四级委派；
- 每个 Agent 独立存档与上下文隔离（工具说明按 revision 回访）。

### 4.7 上下文、摘要、指导与历史

- `context`、`context-budget`：上下文生命周期与预算；
- `summary`：会话摘要清单/动态详细度；
- `guide`：运行中指导（事件契约：来源、作用域、sequence、取消）；
- `history`、`recall`、`continuation`、`breakpoints`：历史时间线、回访、续接与断点。

### 4.8 计量、观测与反馈

- `metrics`、`usage`、`obs`、`perf`、`perf-rotate`、`token-traces`：基础指标、用量、性能与 token 追踪（`metrics` 不是完整监控平台）；
- `event`：事件流；`feedback`、`feedback-outbox`：独立反馈进程与出站队列（反馈进程独立运行，不自动唤醒主 Agent）。

### 4.9 MCP 与外部工具

- `mcp serve`：MCP stdio 服务；`tool-package`：工具包管理；`sandbox`：执行沙箱相关入口；
- MCP 结果与外部内容同样经过敏感扫描/出站门禁。

### 4.10 恢复与会话

- `recover list/show/resume`：只恢复安全节点；`--execute` 才真正续接；需裁决项逐项 blocked（不默认允许）；
- `preserve`、`restore`、`import`、`export`：本地保全、恢复、导入导出；
- `workflow`、`project`、`folder`、`init`、`onboarding`、`settings`：项目/文件夹/初始化/设置入口。

### 4.11 实验功能

`accuracy`、`similarity`、`parameter-authorization`、`graph-changes` 等实验能力**默认关闭**，只由用户显式启用；启用一项不连带开启其他项。

### 4.12 SDK 使用（稳定门面）

只从包入口导入公开类型，不导入仓库内部文件：

```ts
import { AstarrayApplicationFacade, ProviderRuntimeRegistry } from "astarray";

const registry = new ProviderRuntimeRegistry({
  protectedCredentialStore: {
    doesReferenceExist: async (reference) => true,
    readCredential: async (reference) => ({ baseUrl: "<endpoint>", apiKey: "<key>" }),
  },
});
registry.register({
  providerId: "<provider-id>",
  protocol: "openai-compatible",
  protocolVersion: "1",
  supportedCapabilities: ["streaming", "tool-calling"],
  createRuntime: (config) => createRuntimeFor(config),
});

const app = await AstarrayApplicationFacade.create({
  stateDirectory: "<state-dir>",
  mode: "assist",
  runtime: "provider",
  providerRuntimeRegistry: registry,
  provider: { providerId: "<provider-id>", modelIdentifier: "<model>", ... },
  modelConfigurations: [{ configurationId: "<account>", providerId: "<provider-id>", modelIdentifier: "<model>", ... }],
});
app.createSession({ sessionId: "s-1", mode: "assist" });
await app.submitTask({ sessionId: "s-1", taskIdentifier: "t-1", prompt: "…" });
await app.shutdown();   // 结束必须关闭并回收子进程
```

- `getRuntimeDiagnostics()` / `getMetricsSnapshot()`：运行时诊断与基础指标；
- `backupDeletionControlPort`、`installationUserPort` 由宿主注入；缺少交互端口或身份时不得自动批准；
- 导入包本身不应启动后台任务；身份由宿主上下文或显式传入（一个字符串不是远程认证）。

### 4.13 宿主界面（UI）接入契约

Core **不提供 Web/HTTP 服务器，也不包含界面代码**。UI（Web 前端、桌面壳、TUI、外部服务）作为**宿主**，自己实现传输层（HTTP/SSE/WebSocket/桌面 IPC），通过 `AstarrayApplicationFacade`（SDK）驱动 Core：

```text
宿主进程（界面服务端 / 桌面主进程 / 其他集成方）
  ├─ AstarrayApplicationFacade.create(options)     创建应用（唯一入口）
  ├─ createSession({ sessionId, mode })             建立会话
  ├─ submitTask({ sessionId, taskIdentifier, … })   提交任务 / 对话消息
  ├─ subscribe(listener) → { unsubscribe }          订阅事件并推给前端
  ├─ onPermissionAsk / installationUserPort / …     审批与安装通道（宿主实现）
  └─ shutdown()                                     关闭并回收子进程
```

#### 创建（`AstarrayApplicationFacade.create`）

关键选项（完整字段见 `public-sdk-types.ts` 的 `PublicApplicationOptions`）：

| 选项 | 说明 |
|---|---|
| `stateDirectory` | **必填**：任务、Agent 存档、配置、恢复数据的根目录 |
| `workspaceRootPath` / `projectIdentifier` | 工具写入与产物对账的工作区根、所属项目标识（嵌入方应显式指定） |
| `mode` | `ponder` / `assist` / `devolve` |
| `runtime` + `provider` + `providerRuntimeRegistry` | `runtime: "provider"` 时三者必须匹配；`provider` 只含受保护凭据引用（不含明文密钥） |
| `modelConfigurations` | 可选的多模型/多账户配置（`configurationId` 区分账户，ADR-0026） |
| `isConversationMode` | 聊天界面开启：无工具/产物时不强制完成控制事件 |
| `onPermissionAsk` | 权限询问回调（工具名 + 精确参数 + 说明），宿主呈现给用户并回传裁决 |
| `installationUserPort` / `isInstallationGateOnInterface` | 安装询问通道（二选一；两者都缺 ⇒ 安装 fail-closed） |
| `backupDeletionControlPort` | 受控备份删除的交互授权端口（缺端口即拒绝） |
| `authenticatedUserId` / `mainAgentInstanceId` | 宿主身份与主 Agent 实例标识（缺省运行时生成） |
| `streamOutput` | 流式输出钩子（headless/界面增量渲染） |

约定：

- **缺交互端口或身份时不得自动批准**（安装、危险操作、权限提升一律 fail-closed，不静默降级）；
- `isInstallationGateOnInterface: true` 时由界面承载安装询问，宿主通过 `listPendingInstallationInquiries()` / `answerInstallationInquiry()` / `decideInstallationAllowOnce()` 读取与回答；
- 导入 SDK 本身不启动后台任务；结束必须 `shutdown()` 并回收子进程。

#### 会话、任务与事件

```ts
app.createSession({ sessionId: "s-1", mode: "assist" });
await app.submitTask({
  sessionId: "s-1",
  taskIdentifier: "t-1",
  prompt: "…",
  targetAgentInstanceIdentifier: "agent-x", // 可选：显式路由到具体 Agent
});
const sub = app.subscribe((event) => pushToFrontend(event));
sub.unsubscribe();
```

- `subscribe` 监听 `PublicAstarrayEvent`（含 `revision` 与 `idempotencyId`，可用于去重）；宿主负责把事件转发到前端（SSE/WS/IPC）；
- 事件流是**状态通知**，不是渲染契约；界面结构、分页、文案由宿主决定；
- `queryMissionHistory` / `queryMissionStatus` / `getActiveMissionIds` 只读查询；`getRuntimeDiagnostics()` 与 `getMetricsSnapshot()` 用于诊断与指标展示。

#### 错误与退出语义

- 失败抛 `PublicApplicationError`（含 `errorCode`）；宿主应如实展示，**不要伪造成功状态**；
- 任务/权限失败是**真实失败**，宿主不得自动重试或自动切换 Provider 来"掩盖"错误（除非有显式策略与审计）；
- CLI/TUI 的退出码约定同样适用：机器消费以退出码 + JSON 状态为准。

#### 职责边界

- Core 负责：任务编排、权限判定、模型选择、恢复、审计；
- 宿主负责：传输层、页面/渲染、用户输入、审批呈现、凭据录入（通过受保护凭据引用交给 Core）；
- **门面不实现第二套规则**：宿主不要复制权限/模型判定逻辑，否则会与 Core 的门禁语义分叉。

## 5. 命令与门禁

### 本地常用

| 命令 | 作用 |
|---|---|
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | `eslint .`（CI 硬门禁） |
| `npm run build` | `tsup` 打包 |
| `npm test` | `vitest run`（先自动 build） |
| `npm run test:serial` | 串行跑（排查并行 flaky） |
| `npm run check` | privacy → typecheck → lint → build → test |
| `npm run check:low-parallel` | 同 check，测试限 2 worker |
| `npm run verify:privacy` | 公开仓隐私检查（凭据/本地路径等） |
| `npm run verify:decoupling-imports` | 解耦与 CLI 依赖规则 |
| `npm run test:scripts` | 脚本测试 |
| `npm run verify:mutation-kills` | 变异锚点自检/注入验证 |

### CI 门禁

`gates` 矩阵（Node 20 / Node 22）依次执行：`npm ci` → `build` → `typecheck` → `lint` → `npm test` → `test:scripts` → `verify:privacy` → `verify:decoupling-imports`；另有 `coverage` job（信息性）。本地全绿不替代 CI 绿。

## 6. 架构总览

```text
public-sdk.ts (AstarrayApplicationFacade)
   └─ application-runtime.ts（装配：provider 运行时、调度循环、目标模式、反馈进程）
        ├─ orchestration/  main-controller、mission、dispatch loop、goal mode、recovery
        ├─ runtime/        AgentRuntime 与工具循环、ModelRuntimePool
        ├─ tools/          ToolRegistry（descriptor + 权限 + 备份策略）
        ├─ infra/          JSON/JSONL 存储（原子写+备份）、文件锁、审计
        └─ measurement/ summarization/ feedback-process/
```

必须理解的边界：

- **门面不实现第二套规则**：权限、任务、Provider 判定在运行时/编排层，`public-sdk` 只做稳定投影。
- **工具注册是硬门禁**：破坏性 `mutationKind`（overwrite/replace/truncate/delete-*）必须声明 `backupPolicy: "automatic-preimage"`，否则注册直接抛错（ADR-0009）。
- **运行证据**：跨进程/真实端点验收要留可复查证据（日志、报告、退出码），不要用"测试通过"替代实机结论。

## 7. 测试体系

- **unit**：纯逻辑（策略解析、存储、门禁判定），优先无 I/O；
- **integration**：fake provider（`ProviderRuntimeRegistry.register` + `createRuntime` 桩）跑通 facade 全链，不依赖真实网络；
- **orchestration**：多 Agent/派发/恢复/目标模式；用完临时 state 目录并在 `afterEach` 清理（保留重试删除）；
- **脚本测试**：`tests/scripts` 用 `node --test`；
- **变异锚点**：`find` 必须恰好命中 1 次；锚点匹配对行尾不敏感（CRLF/LF 均可），不要放宽锚点；
- **flaky**：先单独复现，修根因，不要重试掩盖。

## 8. 扩展指南

### 新增工具

1. `packages/core/src/tools/builtins.ts` 增加 descriptor（`name/summary/category/mutationKind/backupPolicy/authorizationPolicy/supportedTaskTypes/inputSchema`）；
2. 破坏性工具必须 `backupPolicy: "automatic-preimage"`；只登记/只建议类工具用非破坏性 `mutationKind`；
3. 在 `permission-capability-catalog` 映射权限能力（未映射拒绝注册）；
4. 实现执行分支 + 测试（拒绝/权限/备份路径）。

### 新增 Provider

1. `ProviderRuntimeRegistry.register({ providerId, protocol, protocolVersion, supportedCapabilities, createRuntime })`；
2. 配置经 `options.modelConfigurations`（多账户用 `configurationId`）；
3. 测试用凭据桩 + `createRuntime` 记录 baseUrl，断言选中的配置。

### 新增持久化存储

- 复用 `infra/atomic-json.ts`：`writeAtomicJson` + `backupExistingFile` + `readJsonWithBackupRecovery`；
- 结构损坏默认拒绝覆盖（fail-closed），不要静默当空；
- revision 乐观并发（stale-revision）与主/备双损坏测试是标配。

## 9. 提交与文档纪律

- 只按显式路径 `git add <files>`；不用 `-A`/`-u`/`.`；
- 一个任务卡一次提交，信息 `type(scope): 一句话`，正文列关键改动与验证命令；
- 行为/设计变化先写 ADR（`docs/adr/`）或更新对应 ADR 的未完成/验证状态节；
- 文档链接用相对路径；验收口径以事实为准。

## 10. 常见陷阱

| 现象 | 原因/处理 |
|---|---|
| Lint 失败 | `npm run lint` 是 CI 硬门禁；`consistent-type-imports`、`prefer-const`、未用变量最常见 |
| 锚点自检命中 0 次 | 锚点匹配对行尾敏感的同义变体（如 CRLF）会被脚本归一化处理；仍失败时检查文本是否真的唯一 |
| 临时目录删除失败 | `fs.rm` 带 `maxRetries/retryDelay` 重试；测试 `afterEach` 统一清理 |
| 凭据不可用 | 凭据密钥失效属宿主/凭据存储问题：用显式重置入口重建后重新录入，Core 不静默换密钥 |
| 同一状态目录并发写 | 文件锁 + 原子写；读-改-写要 revision 校验 |
| 破坏性工具注册报错 | descriptor 缺 `automatic-preimage`，见 ADR-0009 |

## 11. 参考

- [架构说明](architecture.md)
- [ADR 索引](adr/README.md)（新增 ADR 后重新生成索引）
- [计划与状态](../PLAN_STATUS.md)、[实施计划](../IMPLEMENTATION_PLAN.md)
- [组织约定](../ORGANIZATION.md)、[README](../README.md)
