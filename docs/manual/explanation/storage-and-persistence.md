# 架构原理：存储与持久化

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇解释 Astarray 的状态放在哪、怎么做到「不半截写坏」「并发不丢更新」「重启能接着跑」，以及为什么代码里同时存在 mission 任务链、任务序列和运行历史这几套看似相近的账本。路径与字段明细见 [配置与状态文件 Schema 参考](../reference/config-and-state-schema.md)。

## 1. 目录分层：工作区（workspace）与状态目录（stateDirectory）分离

- **工作区 `workspaceRootPath`**：Agent 读写项目文件、产物的地方。CLI `run` 把它设为 `process.cwd()`（`run-command.ts`）。Agent 的文件工具通过 `WorkspaceBoundary` 限制在工作区内。
- **状态目录 `stateDirectory`**：任务链、mission summary、个体记忆存档、设置、权限组、备份库、凭据引用文件、运行历史、进程执行记录的地方。它**不在**默认工作区下的 `.astarray`（那是 Vitest 特例），而由 `user-data-paths.ts` 解析到平台标准用户数据目录下的 `state`（或 `ASTARRAY_DATA_DIR` 下的 `state`）。

分离的好处：
- 项目 Git 仓库不会被默认状态文件污染（`.astarray` 不随项目仓库被误提交）；
- 凭据引用文件、个体记忆跨 mission 有稳定归属，不随项目文件夹移动而丢失；
- `relocateProjectTraces`（项目痕迹搬迁服务）可以在换路径/项目重定位时按规则迁移或保留这些状态（源/目标相同或互相包含抛 `project-trace-relocation-invalid`；`relocateProjectTraces` 默认排除 `envs/` 等内部目录，见权限契约说明）。

## 2. 单文件持久化三件套：原子写、备份恢复、陈旧临时文件清理

核心基础设施在 `packages/core/src/infra/atomic-json.ts`（所有共享持久化 JSON 的底盘）：

### 2.1 `writeAtomicJson` 的精确步骤

1. `fs.mkdir(path.dirname(filePath), { recursive: true })` 确保父目录存在；
2. 构造临时文件名：`.${basename}.${process.pid}.${randomUUID()}.tmp`（放在**同一目录**，保证 rename 在同一文件系统分区内原子生效）；
3. `fs.open(tempFilePath, "w")` → `fileHandle.writeFile(serialized, "utf8")` → `fileHandle.sync()`（**fsync 把内容刷到磁盘**，再关句柄）；
4. 可选 `beforeCommit()` 钩子：在临时文件已 fsync、rename 前再复核目标状态（乐观并发守卫），变化则中止并删临时文件；
5. `renameWithRetryOnWindowsContention(tempFilePath, filePath)`：
   - 原子替换已存在目标；
   - Windows 特有瞬时锁 `EPERM` / `EBUSY` / `ENOTEMPTY`（杀软扫描、索引器、刚关闭句柄竞争）最多重试 **7 次**，退避间隔从 25ms 起指数增长至约 800ms（有界重试，非无限）；其它错误码**立即失败**；
   - rename 抛错时 catch 里 `fs.rm(tempFilePath, { force: true })` 清理临时文件再 rethrow。

**为什么它防「半截文件」**：`writeFile` 中途崩溃只留一个 `.tmp` 孤儿文件，主文件 `filePath` 仍是上一份完整 JSON，绝不会出现写了一半的 `task-chain.json` 被下次启动当合法文件解析。

### 2.2 `readJsonWithBackupRecovery` 与 `.bak`

- 主文件 `readFile` 抛 `ENOENT` → 返回 `null`（表示「还没建过该状态」，由各 store 映射成默认初始值或「不存在」语义，不混淆损坏与未创建）。
- 主文件存在但 `JSON.parse` 失败 → 尝试 `readFile(backupPath)` 并 `JSON.parse`：成功则 `writeAtomicJson(filePath, content)` 把备份回写到主文件并返回 `{ content, recoveredFromBackup: true }`。
- 主备都失败 → 抛 `DomainError("journal-corrupted", "文件与备份均损坏，无法恢复: ...")`（fail-closed，**绝不返回 `{}` 或 `[]` 把损坏伪装成空状态**）。
- 各 store 在这之后还要校验 `schemaVersion`、zod schema 或条目必填字段——JSON 语法合法但 `schemaVersion` 不对/字段缺漏同样拒（例如感知订阅抛 `sense-store-corrupted`、全局预算抛 `journal-corrupted`、run-history 读取返回 `{ kind: "invalid" }` 且不覆盖原文件）。

**注意 `.bak` 的生命周期边界**：调用方在写新内容前先 `backupExistingFile(filePath, backupPath)`（`fs.copyFile` 旧主文件到 `.bak`）或 `backupExistingFile` 在写后调用（个别 store 顺序不同，如 `ExperimentSettingsStore.update` 是先 `writeAtomicJson` 主文件再 `backupExistingFile`——这是代码细节，如果写主文件成功但备份抛错会影响当次返回）。`.bak` 始终只保留**上一代**，不是多代历史版本归档。`backupExistingFile` 用 `copyFile` 复制凭据文件时权限可能按目标默认 umask 而非源 0600，因此分享 `.bak` 同样要脱敏（`export-memory-and-history` 已提醒）。

### 2.3 `cleanStaleTempFiles`

启动/写入初始化时（如 `TaskStore`、`AgentTaskSequenceStore`）会调用 `cleanStaleTempFiles(directoryPath, baseFileName)` 清理匹配 `.<baseFileName>.` 前缀且以 `.tmp` 结尾的残留临时文件（`ENOENT` 直接返回，清理用 `Promise.all` 并发 `force: true` 删除）——把上次进程被强杀时留下的未 rename 临时文件扫掉，避免越积越多。

## 3. 进程内互斥、跨进程文件锁与乐观并发（CAS）

三种并发机制解决不同问题，不能互相替代：

| 机制 | 实现位置 | 解决的问题 | 典型失败码 |
|---|---|---|---|
| **`AsyncMutex`（进程内异步互斥）** | `infra/async-mutex.ts` | 同一 Node 进程内多个 async 操作（如两个并发追加同一 Agent 存档）同时进入临界区。常用于按 ID 建锁（`Map<id, AsyncMutex>`）或按实例一把锁 | 无专属错误码（排队等锁完成） |
| **模块级 Promise 写队列** | `monitoring-delivery-store.ts`、`sense-source-store.ts` | 比单实例 Mutex 更进一步：**同进程内跨多个 store 实例**共享同一份文件路径队列（`Map<filePath, Promise>`），把「读→改→写」整体串行化，避免后写覆盖先写丢记录（但跨进程仍靠下两条） | 队列内抛错不阻塞后续任务（`.then(task, task)` 接前一次失败继续） |
| **`withFileLock` 跨进程文件锁** | `infra/file-lock.ts` | 跨多个 OS 进程（如两个 CLI 同时改同一设置/任务链）互斥访问，支持锁超时 | `lock-timeout`、`scoped-settings-lock-timeout` |
| **`revision` 乐观并发 CAS** | 各 store `update`/`updateSequence` | 防止「先读后写窗口中别人已改」：写方必须携带读到的 `expectedRevision`/`revision`，store 比较不符就拒绝并 `revision + 1` 落新 revision | `stale-revision`（调用方应重新读最新再重试） |

实际组合示例：
- `TaskStore`（`infra/task-store.ts`）同时有进程内 mission 级 `AsyncMutex`、跨进程 `withFileLock`、zod schema 校验、单调 `revision` 检查、原子替换与 `.bak`。
- `PersistentWorkerRunner` 领取任务不用文件锁，而用 `sequenceStore.updateSequence(owner, sequenceId, document.revision, ...)` 的 CAS：多进程同时抢同一个 ready 节点，只有一个携带当前 `revision` 的写能成功，输的收到 `stale-revision` 后重读最新列表再选下一个，天然防双领（最多重试 3 次）。

## 4. 目录命名安全与个体隔离编码（`sanitizePathSegment`）

在 `work-archive-store.ts`（`permission-profile-store.ts` 和 `agent-individual-memory.ts` 也有同规则实现）中：

- `agentInstanceId` 常含 `:`（例如 `worker:mission-...:persistent:1`、`scheduler:mission-...`）甚至 `/`、特殊符号，不能直接当目录名。
- `sanitizePathSegment(identifier)` 规则（源码逐行核对）：字符匹配 `/[A-Za-z0-9._~-]/` 时原样保留；其他字符写成 `` `~${charCodeAt(0).toString(16).padStart(4, "0")}` ``。因此 `:`（码点 0x3a = 58）编码为 `~003a`，`~` 自身也是允许字符所以会写为 `~007e`（避免与转义前缀歧义，解码端遇到 `~` 固定读其后 4 位 hex 还原）。这套编码是**单射可逆**的（`decodePathSegment` 精确还原，无哈希碰撞），比简单替换 `_` 更安全（不会把 `a:b` 和 `a~3ab` 或两个含不同符号的 ID 映射到同一目录）。
- 个体隔离因此落到目录结构上：每个 `agentInstanceId` 拥有自己的 `agent-memory/<encodedId>/`（长期记忆 `memory-archive.json`、任务序列、上下文图、胶囊等）；mission 内工作存档在 `missions/<encodedMissionId>/agents/<encodedAgentId>/work-archive.json`。同角色、同显示名的两个不同 Agent 个体也完全分目录（`architecture.md` 与 ADR-0023 的个体隔离原则在此落实）。

## 5. 为什么有「两套账」：mission 任务链 vs 权威任务序列 vs run-history

这是理解存储设计最重要的一点，旧文档常说「task-chain.json 是唯一事实源」，那只对了早期一半：

| 账本 | 存储位置 | 谁写 / 内容性质 | 解决什么问题 |
|---|---|---|---|
| **Mission 任务链** | `missions/<id>/task-chain.json`（+ `summary.json`） | Mission 编排层（`TaskStore` / `MissionManager`）。`tasks` 为本次 mission 的执行节点 DAG（`id`、`status`、`dependsOn`、`toolNames` 等），`summary.json` 是 mission 层摘要与状态 | 驱动单次 mission 的节点状态、验收与崩溃恢复；`status` 查看 mission 进展 |
| **权威任务序列（Agent 偏序列表 / 中心任务）** | `agent-memory/<agentId>/task-sequences/<seqId>/task-sequence.json` 与 `central-tasks/.../state.json` | `AgentTaskSequenceStore` / `CentralTaskStore` 控制面（ADR-0049 权威序列在 mission 投影之前） | 持久 Agent 跨任务的待办偏序列表、优先级、领取 CAS、生命周期；一个 Agent 可有跨 mission/多轮复用的权威队列 |
| **运行历史 `run-history`** | `run-history/<missionId>.json` | `RunHistoryStore`（`recordToolCall` / `recordToolFailure` / 说明记录等唯一写入漏斗） | **只读观测与回放呈现**：发生了什么工具调用、哪次失败、模型说明（`model-note`）是什么；`WorkerAgent` 的 `onToolSucceeded`/`onToolFailed` 回调写入，写入前脱敏、按 `eventIdentifier` 幂等去重 |

- 前两者会在某些场景出现状态不一致（例如人工或外部改了其中一边），所以仓库专门有 **`task-ledger` 命令组**（`status`、`bind-task-map`、`apply-writeback`）做「两套记账对账与差异历史」：CLI 帮助明确写 `task-ledger` 是「只读；不改任何一边」，而 `apply-writeback` 只有在**人工批准**后执行指定写回（且 `mark-sequence-done`、revision 双重校验）。如果 `task-chain.json` 真是全局唯一不需要对账的事实源，就不需要这套对账账本了。
- `run-history` 与恢复状态也**刻意平行**（`RUNTIME_FLOW_OVERVIEW.md` §五 对死写入方的说明与代码一致）：恢复可信检查点由 `recovery-checkpoint` 和 continuation 断点路径负责，`run-history` 的 `checkpoint` / `resume-boundary` 事件类型自 2026-12-14 起标记 `@deprecated` **只读兼容旧文件、不再产生新事件**（源码头注释写「属兼容代码而非死代码；不再新增任何写入方」）。

### 关于 `run-history` 默认隐藏过程说明与 V16 回复升格

- `history show` 默认过滤掉 `model-note`（过程说明）等，但落盘始终保留（「关闭显示后仍保存」，可见性开关与持久化分离）。想确认「模型真实回复了什么」必须看落盘或用 `--show-process-explanations`。
- 用户气泡看到的最终回复还会经过呈现层的标记剥离（如 `stripInternalCompletionMarkers` 剥离复述的 `ASTARRAY_TASK_COMPLETION_V1` 标记行，`completion-protocol.ts` 提供，V16 段 3 落地），而**存档/历史里保留原始文本**（分离用户视图与原始记录，不篡改证据）。

## 6. 特殊存储形态（JSON 之外）

并非所有持久化都是单个 JSON 文档，也有下列结构（均在源码对应 store 核实）：

- **JSONL 追加流**（`writeAtomicText` 或 append 封装，如 `infra/atomic-json.ts` 提供的 `writeAtomicText`）：上下文运行事件 `context-runtime/events.jsonl`、待处理用户项存储（损坏行会触发 `user-pending-store-corrupted`）、历史段落标签（`history-label-store-corrupted`）、原始请求/返回记录 `devtools/raw-exchanges/*.jsonl`（有 14 天与 256MB 有界清理）。
- **内容寻址备份库 `backup-vault/`**：破坏性工具 pre-image 对象按内容哈希存储（不可变、追加写）+ `manifest.json` 清单映射目标文件与备份记录。普通文件工具无直接访问权限（`ProtectedStoragePolicy` 保护），只能通过 `backupVault` 工具受控列出/读取/恢复，`deleteBackup` 走受保护两阶段 quarantine 删除（短锁移入 quarantine，释放锁后清理，授权等待期间不持锁防死锁）。
- **SQLite/外部数据库**：在 Core 主存储中**没有引入** SQLite 依赖（`package.json` `dependencies` 只有 commander、ink、react、zod），持久化主力就是上述本地 JSON / JSONL 文件 + 文件锁。不要按印象以为 Astarray 用了 SQLite。

## 7. 崩溃恢复语义概要

- **进程被杀/崩溃后重启**：原子 rename 保证单 JSON 文件不半截；坏文件触发 `.bak` 恢复（或 fail-closed 报错）；未完结的 `running` mission / 任务节点由 `recover`（安全对账、`--execute` 续接）或启动恢复（`startupRecoveryPolicy` / `isStartupRecoveryOnBootEnabled`）处理，非幂等不确定结果**进入 `blocked` 不盲目重放**（`architecture.md` §9 与代码一致）。
- **租约与锁**：mission 跨进程执行租约记录在 `status` / `recover list` 里（`lease.exists`/`isActive`/`isOwnedByCurrentProcess`）；活跃租约禁止直接重复接管（`mission-locked`），租约过期不可直接续约而须经恢复分类接管；过期时间/心跳参数由租约存储（`mission-lease-store.ts`）管理。
- **受控进程执行跨重启对账**：`process-executions/` 持久化了每次沙箱执行的状态与 `idempotency-index.json` / `poisoned-idempotency-keys.json`：重启后若某幂等键对应的执行是否真的跑过无法确认，会被**毒化**——之后再用同键 `start` 直接报 `execution-idempotency-conflict` 拒绝启动，防止重复非幂等副作用（代码注释 `EXEC-01-03 毒化键优先`）。
- **反馈进程 mailbox**：每个接收者独立持久化 mailbox journal；投递成功收到 ack 后才消费未投递集合，投递后 ack 前崩溃可幂等重投（`architecture.md` §4 与反馈传输设计一致）；永久性拒绝的消息进入死信（`feedback-outbox list/requeue/remove` 可人工重放或清除，`remove` 不可恢复）。
