# 权限能力目录（Permission Capability Catalog v3）

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

## 1. 基本事实

- 实现文件：`packages/core/src/tools/permission-capability-catalog.ts`。
- 当前版本常量 **`PERMISSION_CATALOG_VERSION = 3`**（历史：v1 → v2 增 `process.read` / `process.control` 与 `processExecution` 逐 action 映射；v2 → v3 增 `sense.read` / `sense.subscribe` / `sense.manage`）。
- 当前能力总数：**54 项**（下表全量列出，字段直接解析自 `CAPABILITY_DEFINITIONS` 与 `DEFAULT_TOOL_CAPABILITY_MAPPINGS`）。
- 权限三态取值：`deny`（拒绝）、`ask`（需批准）、`allow`（允许）。内置权限组引用为 `{ kind: "builtin", profileId: "ponder" | "assist" | "devolve" }`，自定义组为 `{ kind: "custom", profileId }`。

## 2. 全部 54 项能力总表

| 能力 ID（capabilityId） | 显示名称 | Devolve 默认 | Assist 默认 | Ponder 默认 | 适用资源 | 整工具映射（哪些工具用它） |
|---|---|---|---|---|---|---|
| `project.read` | 项目读取 | `allow` | `allow` | `allow`（白名单能力） | workspace | `listDirectory`、`proposeEnvironment`、`readFile`、`recallClosedContext`、`registerArtifactManifest`、`searchProjectText` |
| `project.create` | 项目新建 | `allow` | `ask` | `deny` | workspace | `createProjectFile`、`paintCompose`、`writeFileTemporary` |
| `project.modify` | 项目修改 | `allow` | `ask` | `deny` | workspace | `replaceFileContent` |
| `project.destructive-mutate` | 破坏性修改 | `allow` | `deny` | `deny` | workspace | `replaceFileContent` |
| `process.execute-sandboxed` | 沙箱进程执行 | `allow` | `ask` | `deny` | sandbox | `processExecution`、`runInstalledEnvironmentCommand` |
| `process.execute-host` | 宿主进程执行 | `allow` | `deny` | `deny` | host | （当前无内置工具映射；用于自定义组配置或预留） |
| `network.read` | 只读网络 | `allow` | `ask` | `deny` | network | `factVerification`、`webSearch` |
| `network.write` | 网络写入 | `allow` | `deny` | `deny` | network | （当前无内置工具映射；用于自定义组配置或预留） |
| `browser.read` | 浏览器只读 | `allow` | `ask` | `deny` | browser | （当前无内置工具映射；用于自定义组配置或预留） |
| `browser.interact` | 浏览器交互 | `allow` | `deny` | `deny` | browser | （当前无内置工具映射；用于自定义组配置或预留） |
| `connector.read` | 连接器读取 | `allow` | `ask` | `deny` | connector | （当前无内置工具映射；用于自定义组配置或预留） |
| `connector.write` | 连接器写入 | `allow` | `deny` | `deny` | connector | （当前无内置工具映射；用于自定义组配置或预留） |
| `database.read` | 数据库读取 | `allow` | `ask` | `deny` | database | （当前无内置工具映射；用于自定义组配置或预留） |
| `database.write` | 数据库写入 | `allow` | `deny` | `deny` | database | （当前无内置工具映射；用于自定义组配置或预留） |
| `cloud.read` | 云资源读取 | `allow` | `ask` | `deny` | cloud | （当前无内置工具映射；用于自定义组配置或预留） |
| `cloud.write` | 云资源写入 | `allow` | `deny` | `deny` | cloud | （当前无内置工具映射；用于自定义组配置或预留） |
| `clipboard.read` | 剪贴板读取 | `allow` | `ask` | `deny` | clipboard | （当前无内置工具映射；用于自定义组配置或预留） |
| `clipboard.write` | 剪贴板写入 | `allow` | `ask` | `deny` | clipboard | （当前无内置工具映射；用于自定义组配置或预留） |
| `environment.read` | 环境读取 | `allow` | `ask` | `deny` | environment | （当前无内置工具映射；用于自定义组配置或预留） |
| `environment.modify` | 环境修改 | `allow` | `deny` | `deny` | environment | （当前无内置工具映射；用于自定义组配置或预留） |
| `code-repository.acquire` | 代码库获取 | `allow` | `ask` | `deny` | repository | （当前无内置工具映射；用于自定义组配置或预留） |
| `dependency.install-project` | 项目依赖安装 | `allow` | `ask` | `deny` | project-dependencies | （当前无内置工具映射；用于自定义组配置或预留） |
| `dependency.install-global` | 全局依赖安装 | `allow` | `ask` | `deny` | global-dependencies | （当前无内置工具映射；用于自定义组配置或预留） |
| `extension.install` | 扩展安装 | `allow` | `ask` | `deny` | extension | （当前无内置工具映射；用于自定义组配置或预留） |
| `git.read` | Git 只读 | `allow` | `allow` | `allow`（白名单能力） | repository | `gitReadonlyView` |
| `git.write-local` | Git 本地写入 | `allow` | `ask` | `deny` | repository | （当前无内置工具映射；用于自定义组配置或预留） |
| `git.rewrite-history` | Git 历史改写 | `allow` | `deny` | `deny` | repository | （当前无内置工具映射；用于自定义组配置或预留） |
| `git.remote-write` | Git 远端写入 | `allow` | `deny` | `deny` | repository | （当前无内置工具映射；用于自定义组配置或预留） |
| `external.publish` | 外部发布 | `allow` | `deny` | `deny` | external | （当前无内置工具映射；用于自定义组配置或预留） |
| `external.communicate` | 外部通信 | `allow` | `deny` | `deny` | external | （当前无内置工具映射；用于自定义组配置或预留） |
| `financial.transact` | 资金交易 | `allow` | `deny` | `deny` | financial | （当前无内置工具映射；用于自定义组配置或预留） |
| `system.modify` | 系统修改 | `allow` | `deny` | `deny` | system | （当前无内置工具映射；用于自定义组配置或预留） |
| `backup.list` | 备份列表 | `allow` | `ask` | `deny` | backup | （当前无内置工具映射；用于自定义组配置或预留） |
| `backup.read` | 备份读取 | `allow` | `ask` | `deny` | backup | `backupVault` |
| `backup.restore` | 备份恢复 | `allow` | `ask` | `deny` | backup | （当前无内置工具映射；用于自定义组配置或预留） |
| `backup.delete` | 备份删除 | `allow` | `ask` | `deny` | backup | `deleteBackup` |
| `agent.spawn` | 三级 Agent 创建 | `allow` | `ask` | `deny` | agent | （当前无内置工具映射；用于自定义组配置或预留） |
| `agent.delegate` | 三级 Agent 派发 | `allow` | `ask` | `deny` | agent | （当前无内置工具映射；用于自定义组配置或预留） |
| `agent.manage` | 三级 Agent 管理 | `allow` | `ask` | `deny` | agent | （当前无内置工具映射；用于自定义组配置或预留） |
| `agent.communication-delegate` | 沟通句柄转交 | `allow` | `ask` | `deny` | agent | （当前无内置工具映射；用于自定义组配置或预留） |
| `goal.propose` | 提议目标 | `allow` | `ask` | `deny` | task | `proposeGoal` |
| `diagnostic.clusters.read` | 诊断聚类查询 | `allow` | `allow` | `deny` | task | `diagnosticClusters` |
| `diagnostic.clusters.build` | 诊断聚类构建 | `ask` | `ask` | `deny` | task | `diagnosticClusters` |
| `task.read` | 任务读取 | `allow` | `allow` | `allow`（白名单能力） | task | `taskSequenceStatus` |
| `task.manage` | 任务管理 | `allow` | `ask` | `deny` | task | （当前无内置工具映射；用于自定义组配置或预留） |
| `task.close` | 中心任务闭合 | `allow` | `allow` | `deny` | task | `closeCentralTask`、`replyToTaskPublisher` |
| `memory.read-selected` | 记忆选择性读取 | `allow` | `ask` | `deny` | memory | （当前无内置工具映射；用于自定义组配置或预留） |
| `memory.write` | 记忆写入 | `allow` | `ask` | `deny` | memory | （当前无内置工具映射；用于自定义组配置或预留） |
| `process.read` | 执行查询 | `allow` | `allow` | `deny` | sandbox | （当前无内置工具映射；用于自定义组配置或预留） |
| `process.control` | 执行控制 | `allow` | `ask` | `deny` | sandbox | （当前无内置工具映射；用于自定义组配置或预留） |
| `tool.index.read` | 工具索引查询 | `allow` | `allow` | `deny` | extension | `describeTools`、`searchTools` |
| `sense.read` | 感知订阅读取 | `allow` | `allow` | `deny` | environment | `sense_list` |
| `sense.subscribe` | 感知订阅创建 | `allow` | `allow` | `deny` | environment | `sense_subscribe` |
| `sense.manage` | 感知订阅管理 | `allow` | `allow` | `deny` | environment | `sense_adjust`、`sense_close` |

### 逐 action 映射（`DEFAULT_TOOL_ACTION_CAPABILITY_MAPPINGS`）

当前目录的逐 action 映射表**只登记了 `processExecution`** 一个工具：

| 工具 | 参数 `action` | 本次调用实际映射的能力 |
|---|---|---|
| `processExecution` | `start` | `process.execute-sandboxed` |
| `processExecution` | `status` | `process.read` |
| `processExecution` | `readOutput` | `process.read` |
| `processExecution` | `cancel` | `process.control` |
| `processExecution` | 缺 `action` 或未知 action | 回退整工具映射 `process.execute-sandboxed`（取最严兜底，不会因参数不全而放宽） |

> 其它工具即使参数里有 `action` 字段（如 `sense_adjust` 的 `pause`/`resume`），**不会**走逐 action 能力映射，而是按整工具映射裁决。

## 3. 组合、优先级与边界规则（按代码核实）

1. **注册与执行前置**：`ToolRegistry.register` 调用 `permissionCatalog.assertToolMapped`，未映射能力的新工具直接拒绝注册；`ConfigurablePermissionPolicyEngine.decide` 对 `!isToolMapped(toolName)` 一律返回 `deny`。
2. **能力集合内取最严**：一次调用映射到多个能力时，任一 `deny` → `deny`；否则任一 `ask` → `ask`；全 `allow` → `allow`。若 profile 的 `capabilityDecisions` 里缺某能力键，`evaluateToolPermission` 代码直接 `?? "deny"`（注意：`permissionProfileDocumentSchema` 注释提到 `fallbackDecision`，但在 `evaluateToolPermission` 这条主路径上实际回退值写死为 `deny`）。
3. **`toolDecisions` 与 `capabilityDecisions` 的上下限关系**：`evaluateToolDecision` 先算 `mapped = catalog.evaluateToolPermission(...)`，若 `mapped === "deny"` 直接返回 `deny`（**能力 `deny` 是不可放宽的上限**）；否则取 `profile.toolDecisions[toolName] ?? mapped`。也就是说 `toolDecisions` 只能在不违反能力 `deny` 的前提下收紧（如把 `allow` 改 `ask`/`deny`）或按显式记录给 `ask`/`allow`。
4. **Ponder 内置组的固定规则**（`PermissionProfileStore.buildBuiltinProfile("ponder")`）：
   - `PONDER_READONLY_TOOL_NAMES`（`local-tool-policy-engine.ts`）恰好 5 个工具：`readFile`、`listDirectory`、`searchProjectText`、`taskSequenceStatus`、`gitReadonlyView`。
   - 由这 5 个工具整工具映射汇总出的允许能力恰好是 **`project.read`、`task.read`、`git.read`** 三项；其余 51 项能力在 Ponder 内置组里全部是 `deny`。
   - 与白名单共享上述三项能力的非白名单工具会被显式写入 `toolDecisions: "deny"`，当前恰好 3 个：`recallClosedContext`、`registerArtifactManifest`、`proposeEnvironment`（防止它们借共享能力被 Ponder 放行）。Ponder 的 `frozenSignature` 为非空哈希（内置组不可写）。
   - `Ponder` 在 `createPolicyWrapperForAgent` 还走 `LocalToolPolicyEngine`（只读路径、`gitReadonlyView` 仅支持 `status` / `diff` / `log` 且 log 上限 20 条）双重硬约束。
5. **Devolve / Assist 内置组**：Devolve 所有能力置 `allow`（内部强制门禁仍生效，见解释卷权限链）；Assist 用上表 `Assist 默认` 列。自定义组从 `--from` 源克隆或 `blank`（全 `deny` 由 fallback / 初始值构造，创建后用 `profile show` 核对实际矩阵）。
6. **会话临时提升（`session elevate`）**：要求方向更宽（`allow` / `ask`）且不能提升主 Agent；绑定会话、revision 与有效期（`--ttl-seconds` 缺省不过期，随撤销/关闭会话失效），不修改基础 profile 文件。

> 版本升级影响：持久化权限文档带有 `catalogVersion`，权限询问/会话授权同时绑定 `profile.revision`、`catalogVersion` 与参数授权修订号；目录升版或权限组改 revision 后旧会话授权自动失效，需重新裁决。

