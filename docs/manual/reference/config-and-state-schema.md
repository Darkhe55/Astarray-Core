# 配置与状态文件 Schema 参考

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

## 1. 状态目录（`stateDirectory`）在哪

所有下表中的 `<state>` 均指运行时/CLI 的 `stateDirectory`（不是 workspace 目录，也不是基础数据目录本身）：

- 平台标准默认（`astarrayStateDirectory()`）：
  - Windows：`%LOCALAPPDATA%\Astarray\state`（`LOCALAPPDATA` 缺省回退 `<用户目录>/AppData/Local`）；
  - macOS：`~/Library/Application Support/Astarray/state`；
  - Linux：`${XDG_DATA_HOME:-~/.local/share}/astarray/state`。
- 若设 `ASTARRAY_DATA_DIR`：`<ASTARRAY_DATA_DIR>/state`。
- 若处于 Vitest（`VITEST=true` 或 `1`）且未设 `ASTARRAY_DATA_DIR`：`<process.cwd()>/.astarray`（无 `/state`）。
- 显式代码配置：SDK `create({ stateDirectory })` / `createApplicationRuntime({ stateDirectory })` 必填 `stateDirectory`；部分 CLI 子命令支持 `--state-dir <dir>`（直接指定 `<state>` 本身，不追加 `/state`）。

## 2. 实测目录树骨架（真实 `run` mock 任务后生成）

下面是在隔离 `ASTARRAY_DATA_DIR` 下执行一次 `run ... --runtime mock` 后，`<state>` 下实际出现的目录/文件（代码读写路径一致，标识符经 `sanitizePathSegment` 编码）：

```text
<state>/
├── agent-handoffs/*.json
├── agent-memory/<agentId编码>/
│   ├── memory-archive.json                 # 个体长期记忆（有长期观察时写入）
│   ├── task-sequences/<sequenceId>/task-sequence.json (+ .bak)
│   ├── closure-capsules/*.json
│   └── context-graphs/<missionId>/...
├── backup-vault/manifest.json (+ 内容寻址对象)
├── central-tasks/<owner>/.../state.json
├── completion-receipts/<missionId>/<taskId>.json
├── context-runtime/events.jsonl
├── conversation-identity/conversations.json (+ .bak)
├── instruction-window/instruction-window.json
├── main-agent-reports/<missionId>/...
├── mission-relations/<missionId>.json (+ .bak)
├── missions/<missionId>/
│   ├── summary.json
│   ├── task-chain.json (+ .bak)
│   └── agents/<agentId编码>/work-archive.json
├── run-history/<missionId>.json
├── task-ledger/mission-sequences.json
├── task-ledger/mission-task-maps.json
├── tertiary-lifecycle/*.json (+ .bak)
├── tool-lattice/edges.json
└── prompt-scan-journal.json
```

首次启动**不会**预先建空文件：许多配置文件「读取缺省值但不创建文件」（如 `parameter-authorization-settings.json`、各预算/搜索/实验设置），只有显式修改或产生对应事件时才落盘。

## 3. 主要配置文件 Schema 与默认值

下表路径相对 `<state>`。「读取方式」列标明是否 zod 严格校验（坏文件抛什么错）。

### 3.1 权限组与权限策略相关

| 文件路径 | `schemaVersion` 与顶层字段（按源码 zod/schema 核实） | 默认值与写入保护 |
|---|---|---|
| `permission-profiles/<sanitizeId>.json`（自定义权限组） | `schemaVersion: 1`（`PERMISSION_PROFILE_SCHEMA_VERSION`）；`permissionProfileId`、`displayName`、`isBuiltin`（持久化自定义组为 `false`）、`revision`（≥1 整数）、`catalogVersion`（当前 `3`）、`capabilityDecisions`（`Record<string, "deny"\|"ask"\|"allow">`）、`toolDecisions?`、`fallbackDecision`（`deny\|ask\|allow`）、`frozenSignature`（string\|null）、`createdAtIso`、`updatedAtIso`（ISO datetime）。zod 校验 `permissionProfileDocumentSchema` | 自定义组从 `blank`（默认全 deny）或 `--from` 源生成；`fallbackDecision` 字段 schema 注释写「缺省项按它处理」，但 `evaluateToolPermission` 主路径对缺失能力键写死 `?? "deny"`（见 [能力目录](permission-capabilities.md)）。每次写 revision +1；内置组不存这里也不可直接改 |
| `settings/permission-profile-current.json` | 当前权限组选择（`CurrentPermissionSelectionStore`）：存 `selectedReference`（`PermissionProfileReference`：`{ kind: "builtin", profileId }` 或 `{ kind: "custom", profileId }`）等选择元数据 | 未设置时返回 `null`，按当前模式默认。有 `.bak`，走 `readJsonWithBackupRecovery` |
| `scoped-settings/settings.json` | `schemaVersion: 1`，`revision: number`，`projects: Record<string, { context?: { configuredMaximumGlobalContextTokenCount, updatedAtIso, updatedByUserId }, permission?: { permissionProfileId: string \| null, updatedAtIso, updatedByUserId } }>`，`sessions` 同 `projects` 结构。只存**覆盖值** | 会话覆盖优先于项目覆盖（`resolveScopedPermissionOverride`）。同目录还有 `settings.lock` 跨进程锁（默认锁超时 5000ms，超时抛 `scoped-settings-lock-timeout`）和 `recovery/` 目录。覆盖失败抛 `scoped-settings-backup-failed` |
| `parameter-authorization-settings.json`（直接在 `<state>` 根下） | 字段含 `isParameterAuthorizationEnabled`、`isParameterRulesEnabled`、`perToolRulesEnabled?`（每工具开关 map）等设置与 `configurationRevision` 机制 | **默认两开关开启**；读取时文件不存在返回默认值且**不创建文件**。备份后缀是 **`.backup`**（`${file}.backup`），**不是** `.bak`（`parameter-authorization-settings-store.ts` 核实） |
| `settings/assist-installation.json` | `assistInstallationSettingsSchema`（zod）：`schemaVersion: 1`、`isAssistInstallationEnabled: boolean`、`revision`（整数 ≥0）、`updatedAtIso`。有 `.bak` | 默认 `isAssistInstallationEnabled: false`、`revision: 0`（读取缺省逻辑）。`config install-enabled true/false` 修改；开启开关不等于安装授权 |
| `settings/web-search.json` | `schemaVersion: 1`、`revision`、`mode`（`"off" \| "vendor" \| "custom"`）、`vendor: { maximumSearchUses }`、`custom: { providerTemplate: "tavily"\|"bing"\|"serpapi"\|"generic", endpointUrl, httpMethod: "GET"\|"POST", queryParameterName, hasApiKey }`、`defaults: { maximumResultCount, timeoutSeconds }` | 默认 `mode: "off"`、`revision: 1`、`vendor.maximumSearchUses: 5`、`custom.providerTemplate: "tavily"`。存 `.bak`。**此文件不存 API Key**（只存 `hasApiKey` 布尔） |

### 3.2 上下文、实验、感知与监控设置

| 文件路径 | 顶层字段与 `schemaVersion`（源码核实） | 默认值与读写保护 |
|---|---|---|
| `global-context/budget-policy.json` | `globalContextBudgetPolicySchema`（`.strict()`）：`schemaVersion: 1`、`configuredMaximumGlobalContextTokenCount`（非负整数，`0` = 不自动注入全局记录）、`globalContextBudgetPolicyRevision`（正整数，单调 revision）、`updatedByUserId`、`updatedAtIso` | 默认 `configuredMaximumGlobalContextTokenCount = 4096`、revision `1`。zod 校验失败抛 `journal-corrupted`；更新需 `expectedRevision` CAS + `expectedRevision` 匹配。CLI：`config context-budget` |
| `experiments/settings.json` | `schemaVersion: 1`、`revision: number`、`enabledExperimentIdentifiers: string[]` | 默认 `{ schemaVersion: 1, revision: 1, enabledExperimentIdentifiers: [] }`。`update` 拒绝未知实验或 `runtimeConsumerWired: false` 的实验（抛 `invalid-task-chain`），需 `expectedRevision`（冲突抛 `stale-revision`）。可启用实验当前只有 `EXPAND-01`、`PAINT-01`（见下方实验表） |
| `sense-subscriptions.json`（感知订阅，直接在 `<state>` 根下） | `schemaVersion: 1`（`SENSE_SUBSCRIPTION_SCHEMA_VERSION`），`subscriptions: SenseSubscription[]`。每条含：`subscriptionId`、`sourceId`、`subscriberAgentInstanceId`、`projectIdentifier`、`formatTemplate`、`intervalSeconds`、`staleAfterSeconds?`、`deliveryMode`（`turn\|bubble\|agent`）、`conditionMode`（`always\|on-condition\|on-change`）、`condition?`（`{field,op,value}` 严格谓词）、`priority`、`sourceParams`（标量键值对象）、`status`（`active\|paused`）、`createdAtIso`、`updatedAtIso`、`nextDueAtIso`、`observationSequence`、`latestObservation`（`{rawValue, formattedText, observedAtIso}` 或 `null`）、`lastError`（string\|null）、`lastTurnInjectedRawValue`、`lastPushedRawValue`、`label?` | `schemaVersion: 1` 对一期旧文件兼容补默认值。原子写前先 `backupExistingFile` 到 `.bak`，读用 `readJsonWithBackupRecovery`；主备均坏或字段非法抛 `sense-store-corrupted`（fail-closed，绝不清空重建） |
| `monitoring-messages.json` | `schemaVersion: 1`，`messages: MonitoringMessageRecord[]`：`messageIdentifier`、`projectIdentifier`、`sourceToolIdentifier`、`triggerEvent`（`"on-schedule" \| "on-event"`）、`label`、`text`、`occurredAtIso` | 进程内按文件队列串行化读-改-写；`messageIdentifier` 幂等去重（重复 append 直接忽略）。损坏抛 `monitoring-store-corrupted` |
| `monitoring-alerts.json` | `schemaVersion: 1`，`alerts: MonitoringAlertRecord[]`：`alertIdentifier`、`sourceToolIdentifier`、`triggerEvent`、`targetToolName`、`errorMessage`、`triggerDisabled`、`occurredAtIso`、`resolvedAtIso`、`resolutionNote` | 告警默认 `resolvedAtIso: null`、`resolutionNote: null`；只允许 `markResolved` 写操作（备注非空，否则 `monitoring-alert-resolve-rejected`）。损坏抛 `monitoring-store-corrupted` |
| `mcp/egress-authorizations.json`（MCP 默认路径，可由 `--egress-authorization-file` 指定） | MCP 连接出口授权绑定（`McpEgressAuthorizationStore`） | 缺省文件不存在/无匹配绑定即**拒绝 MCP 工具调用**（`mcp serve` 帮助原文） |

### 3.3 实验目录明细（`EXPERIMENT_CATALOG`，源码核实）

实验默认全部关闭（`enabledExperimentIdentifiers: []`）。目录里 5 项实验的真实接线状态：

| 实验 ID | 显示名 | `contractStatus` | `runtimeConsumerWired` | 能否经 `update` 启用 |
|---|---|---|---|---|
| `EXPAND-01` | 需求膨胀器 | `partial` | `true` | **能**（每次提示词装配读 `experimentSettingsStore.read()` 判断是否注入需求膨胀要求字段，开启后即时影响下一轮装配） |
| `PAINT-01` | 图像合成与作画（`paintCompose`） | `runtime-ready` | `true` | **能**（但 `paintCompose` 是否在 `registry` 注册在 `createApplicationRuntime` **启动时一次性读取**决定：开启后需重启 runtime 才会出现该工具；关闭亦同理） |
| `FOLD-01` | 等价折叠与可复用工具 | `partial` | `false` | **不能**（`update` 主动抛 `invalid-task-chain`：实验缺少产品运行时消费者） |
| `EXPLORE-01` | 边界探索与方法发现 | `partial` | `false` | **不能**（同上） |
| `CURATE-01` | 授权式历史梳理 | `partial` | `false` | **不能**（同上） |

> 注意：`PAINT-01` 的 `paintCompose` 未启用时**根本不会注册进工具表**（`application-runtime.ts` `if (isPaintComposeEnabled)` 条件注册），不是「注册了但运行时报 disabled」（对比：诊断聚类 `similarity` 是有 `--enable` 且关闭时 `status` 也可查）。`PAINT-01` 的写权限能力映射到 `project.create`（`permission-capability-catalog.ts`）。

## 4. 核心任务与运行状态文件

| 文件路径（相对 `<state>`） | 字段与版本（源码核实） | 说明 |
|---|---|---|
| `missions/<missionId>/task-chain.json` | `taskChainSchema`（zod）：`schemaVersion: number`（常量 `TASK_CHAIN_SCHEMA_VERSION = 1`）、`missionId`、`revision`（≥1 整数）、`updatedAtIso`、**`tasks: TaskDependencyNode[]`**（min 1），可选 `coordinationApplicationEvidence`、写回/决定证据数组等 | **驼峰 `schemaVersion` 与 `missionId`**！`architecture.md` 写的 `schema_version` 与代码不符。写前检查单调 revision 与 schema，`TaskStore` 进程内 mission 锁 + 跨进程 `withFileLock` + 原子替换 + `.bak`；损坏文件进入 recovery，绝不静默覆盖。任务节点字段：`id`、`description`、`dependsOn`、`taskType`、`toolNames`、`status`、`resultLocation` 等 |
| `missions/<missionId>/summary.json` | `schemaVersion: 1`（`mission-manager.ts`），含 mission 概要字段（如 `missionId`、`status`、`projectIdentifier`、目标/路由元数据如 `targetAgentInstanceIdentifier`、`responsibleSecondaryAgentInstanceId`、origin 等，具体以 `MissionManager` summary 结构为准） | `status` 命令用它检查 `hasSummary` 和 `summaryCorrupted` |
| `run-history/<missionId>.json` | `RunHistoryDocument`：`{ schemaVersion: 1, missionIdentifier, segments: RunHistorySegment[] }` | 事件 `kind`：`tool-call`、`tool-failure`、`model-note`、`reasoning-note`（加只读兼容的废弃 `checkpoint`、`resume-boundary`）。按 `eventIdentifier` 幂等，写入前脱敏，坏文件读取结论为 `kind: "invalid"`（不覆盖） |
| `missions/<missionId>/agents/<agentId>/work-archive.json` | `AgentWorkArchiveStore` 管理：含递增 `revision` 与存档条目数组（任务分配、进度、决策、结果、失败、交接与产物引用） | 只追加条目（revision 递增）+ 原子替换；不存完整原始超长模型上下文或明文秘密 |
| `agent-memory/<agentId>/memory-archive.json` | `AgentIndividualMemoryStore` 个体长期记忆存档（按 `agentInstanceId` 隔离） | 个体目录名经 `sanitizePathSegment` 编码（非直写未转义 ID） |
| `agent-memory/<agentId>/task-sequences/<sequenceId>/task-sequence.json` | `AgentTaskSequenceStore`：含 `revision` 与 `nodes: AgentTaskNode[]`（节点 `taskId`、`status`（pending/running/done/failed/blocked 等）、`priorityTier`、`sequenceOrdinal` 等） | **注意目录多一层 `<sequenceId>/`**。`PersistentWorkerRunner` 用 `expectedRevision` CAS 把节点 `pending → running`，领取冲突报 `stale-revision` 自动重读（上限 3 次） |
| `process-executions/`（进程执行记录目录） | 目录常量 `EXECUTION_DIRECTORY_NAME = "process-executions"`；内含执行记录 `<executionId>.json`、`idempotency-index.json`、`poisoned-idempotency-keys.json` | `FileSystemProcessExecutionStore`：执行状态持久化与重启对账；幂等键毒化跨重启保留（`execution-idempotency-conflict`） |

## 5. 持久化与备份机制通则（所有文件通用规则）

源码 `packages/core/src/infra/atomic-json.ts` 与各 store 共同遵守以下规则：

1. **原子写 `writeAtomicJson`**：
   - 目标目录 `mkdir(recursive)`；写同目录临时文件 `.<basename>.<pid>.<uuid>.tmp` → `fileHandle.writeFile` → `fileHandle.sync()`（fsync）→ close → **同目录 rename 替换目标**。
   - Windows rename 偶发 `EPERM`/`EBUSY`/`ENOTEMPTY`（杀软/索引器瞬时锁）时做**最多 7 次、25→800ms 指数退避**重试；非可重试错误立即抛；失败清理临时文件。
   - 可选 `beforeCommit` 回调在 rename 前复核磁盘状态（乐观并发提交守卫）。
2. **备份与恢复读取**：
   - `backupExistingFile(filePath, backupPath)` 把现有主文件 `copyFile` 到 `.bak`（多数 store 在写前调用；少数 store 如实验设置是先写主文件再备份，以各 store 代码为准）。
   - `readJsonWithBackupRecovery(filePath, backupPath)`：主文件不存在返回 `null`；主文件 JSON 解析失败则读 `.bak`，成功则把恢复内容回写主文件并返回 `recoveredFromBackup: true`；**主备都失败抛 `DomainError("journal-corrupted")`**。
   - 各 store 在解析出 JSON 后还会各自校验 `schemaVersion` 和 zod/字段形状：形状不合法通常抛各自专属 `*-corrupted` 或 `journal-corrupted` 或 `stale-revision`（见各表）。
3. **备份文件后缀不统一**（排障找文件时特别注意）：
   - 大多数是 `<file>.bak`；
   - `parameter-authorization-settings.json` 是 **`.backup`**（它的临时文件清理逻辑走自己的实现）；
   - 临时残留清理 `cleanStaleTempFiles` 会匹配 `.basename.<pid>.<uuid>.tmp` 或同前缀 `.tmp` 清理陈旧临时文件。
4. **并发锁**：
   - `AsyncMutex` 管进程内临界区；
   - `infra/file-lock.ts`（`withFileLock`）做跨进程文件锁，超时抛 `lock-timeout`；
   - 逻辑数据本身的 `revision` 是**乐观并发控制（CAS）**，与文件锁互补：写方必须带读时的 `expectedRevision`/`document.revision`，不符抛 `stale-revision`。
5. **凭据文件的特殊写法**：`providers/provider-credentials.json` 用 `writeCredentialSecurely`：`wx` 独占创建临时文件、mode `0o600`、`fsync`、非 Windows 平台 `chmod 0o600` 后 rename 并清理临时文件；`.bak` 由 `copyFile` 生成（注意 `.bak` 的权限可能与普通 copyFile 默认一致，分享目录时两个都要排除）。

更多原理与反例说明见 [存储与持久化解释](../explanation/storage-and-persistence.md) 与 [错误码表](error-codes.md)。
