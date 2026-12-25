# 错误码参考（Error Codes）

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

## 1. 错误载体与代码来源

代码中同时存在多套错误码载体，不能只看一处枚举：

1. **`DomainError`**（`packages/core/src/core/errors.ts`）：携带封闭联合类型 `DomainErrorCode`。本页第 2 节**完整列出全部 158 个枚举成员**，触发条件均按源码 `DomainError(...)` 抛出点与上下文核对。部分枚举成员只在类型中预留、当前 `packages/` 源码没有抛出点，表中已如实注明，不编造触发场景。
2. **`ToolCallResult.errorCode`**（工具结果对象，`kind: "error"`）：大量经 `PolicyWrapper` 返回的 `DomainError` 也走 `errorCode` 字段；此外还有一部分**不在** `DomainErrorCode` 联合里的字面码（如 `auth-scope-*`、`tool-input-injection-failed`），见第 3 节。
3. **门面/运行时/CLI 专用错误类**：
   - `PublicApplicationError`（`public-sdk.ts`）：`errorCode: string`，常见字面码见 4.1；
   - `ProviderConfigurationError`（`runtime/provider-runtime-registry.ts`）：6 个固定码（见 4.2）；
   - CLI `RuntimeSelectionError`（`tui/src/cli/runtime-selection.ts`）：6 个固定码（见 4.3）；
   - `AgentHierarchyViolationError`（`orchestration/agent-profile-registry.ts`）：外层 `code = "agent-hierarchy-violation"`，具体原因在 `violationCode`（7 个值，见 4.4）。

> 排错通用纪律：机器消费以**退出码 + JSON `status`/`errorCode`** 为准；不要用 stderr 中的某个中文词推断成败。权限拒绝、预算拒绝、参数拒绝与执行中失败是不同证据。对 `sideEffectStatus: "unknown"` 的失败，先做对账再决定是否重试，尤其非幂等工具。

## 2. `DomainErrorCode` 全表（158 项）

按 `core/errors.ts` 中的声明顺序分组呈现；行序与枚举顺序一致。

### 2.1 联网搜索、作画与临时工具 / 监控投递 / 工具索引

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `web-search-disabled` | `webSearch` 在设置 `mode` 为 `off` 时调用，或当前处于 `vendor`（厂商原生搜索）模式却仍调用 harness `webSearch` 工具。 | 厂商模式由 Provider 在请求内完成搜索；要用自定义接口则把搜索设置切到 `custom`（`settings/web-search.json`，宿主 `updateWebSearchSettings`）。 |
| `web-search-misconfigured` | `custom` 模式下缺端点（如 `generic` 未填 `endpointUrl`）或 API Key 等配置不全，或工具参数不是合法 JSON。 | 补全 `custom` 端点/模板与受保护凭据；检查 `webSearch` 参数 JSON 合法性。不会静默改成其它模式。 |
| `web-search-request-failed` | 自定义搜索请求网络异常/超时，或上游接口返回非 2xx HTTP 状态（错误文本已脱敏 API key）。 | 检查端点可达性、查询配额与超时（`defaults.timeoutSeconds`）；重试前确认是瞬时故障。 |
| `paint-invalid-action` | `paintCompose` 缺少 `action` 或 `action` 不在支持枚举内（实验 `PAINT-01` 工具）。 | 先 `describeTools` / 查看 `paintCompose` 描述符确认支持的 action（如 `createCanvas` 等）再调用。 |
| `paint-invalid-scene` | 矢量场景形状/属性不在白名单内，或几何属性含非法字符（防注入解析约束）。 | 按描述符允许的几何形状与数值格式修正场景描述，不传入表达式字符串。 |
| `paint-invalid-canvas` | `canvasIdentifier` 不合命名规则（1–64 位字母数字/下划线/连字符）或画布宽高非规定整数范围。 | 改用合法 ID 与整数宽高重新 `createCanvas`。 |
| `paint-invalid-tile` | 像素块行数与 `tileSize` 不符，或 `palette-index` 编码前未定义调色板。 | 按 `tileSize` 切分块数据；使用索引色前先调用调色板定义步骤。 |
| `paint-invalid-color` | 颜色字符串不是 6 位 `RRGGBB` 或 8 位 `RRGGBBAA` 十六进制。 | 改为 6/8 位十六进制色值（不带 `#` 或按工具 schema 要求）。 |
| `paint-invalid-stroke` | 外部兜底笔触定义不是对象，或缺少 `schemaVersion` / `strokeIdentifier` / `displayName`。 | 按外部笔触 schema 补齐三个必填字段及对应几何数据。 |
| `paint-canvas-missing` | 对尚未创建的 `canvasIdentifier` 执行绘制（提示「先 createCanvas」）。 | 先在同一画布 ID 上执行 `createCanvas`，或核对画布 ID 拼写。 |
| `paint-canvas-corrupted` | 画布状态文件 `schemaVersion` 不受支持（损坏或跨版本）。 | 不要强行覆盖；新建画布 ID 重绘，旧画布交由人工检查备份/归档。 |
| `paint-encode-failed` | PNG 编码前像素缓冲区尺寸与声明宽高不一致。 | 检查内部像素缓冲是否被非法修改；重开画布重试。 |
| `temp-tool-invalid` | 临时工具定义/参数非法：未知形态、ID/字段违规、未登记 skill、工作流嵌套深度超限（≥8）或循环引用等。 | 按 `parseTemporaryToolDefinition` 规则修正定义；减少工作流互相嵌套，避免 A→B→A 循环。 |
| `temp-tool-rule-violation` | 临时工具参数校验规则未过（如强制后缀规则）或工作区副本隔离规则失败（副本路径不存在、副本会话不存在或已收口）。 | 核对临时工具参数规则；需要副本隔离时先建立有效工作区副本会话。 |
| `temp-tool-missing` | 按名称调用未登记的临时工具标识。 | 用 `toolIndex`/`searchTools` 或 `sense_list` 类查询确认名称（已降级工具会改报 `temp-tool-degraded`）。 |
| `temp-tool-step-failed` | 临时工具工作流某基础工具步骤失败（或非 `DomainError` 异常包装），若 `after-failure` 触发器也失败会合并报错。 | 查看错误中附带的内层 `outputText`/`failureText`；定位失败的基础工具并先单独修复该工具输入/权限。 |
| `temp-tool-degraded` | 临时工具已被登记为「降级」状态，调用时拒绝并指向替代工具（`META-TOOL-01` 四期）。（注册仍在、权限不变） | 改用错误消息指定的替代工具；或经宿主降级管理恢复后重试。 |
| `temp-tool-trigger-failed` | 临时工具 `onError=fail` 的时序触发器单元执行目标工具失败（错误中含触发器源/目标与原因）。 | 触发器失败属软件端告警；排查目标工具参数、权限与后端可用性，必要时重新登记触发器（见 `MonitoringAlertStore`）。 |
| `temp-tool-delivery-unavailable` | 触发器声明了 `delivery`（agent 回灌或消息唤醒桥）但投递桥未装配或尚未绑定门面实例（fail-closed，不丢弃结果）。 | 确认经 `AstarrayApplicationFacade` 正常创建门面（桥由门面绑定），不要在桥绑定前手工派发触发结果；告警会落 `MonitoringAlertStore`。 |
| `monitoring-store-corrupted` | `monitoring-messages.json` 或 `monitoring-alerts.json` 主文件与 `.bak` 均损坏、`schemaVersion !== 1` 或条目字段非法。 | fail-closed 不当空表。检查 `<stateDirectory>/` 下对应文件及 `.bak`，人工修复或备份后重建；写入端幂等键不重复。 |
| `monitoring-alert-resolve-rejected` | 调用 `markResolved` 将监控告警标记已处理时，`resolutionNote` 为空字符串。 | 填写非空的人工处理备注（仓库规则要求备注必填）。 |
| `indexed-surface-invalid` | 索引式工具面（`toolSurfaceMode: "indexed"`）的常驻工具集包含不在候选描述符集合里的未知工具名。 | 常驻集默认 `searchTools`/`describeTools`；若用 `indexedSurfaceInitialToolNames` 覆盖，确保每个名字都在候选描述符集合内。 |
| `execution-output-scan-blocked` | 沙箱进程输出超出完整敏感扫描预算或扫描判定非 clean，且策略为 `block`，按策略拒绝释放正文。 | 缩小单次命令输出/分批读游标；确认输出不含凭据类文本。不要绕过扫描直接读未净化流。 |

### 2.2 锁、本地状态存储与产物/环境提案完整性

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `task-sequence-node-cancelled` | 派发/建 mission 前，目标任务序列节点已被取消（D2 规则，禁止为已取消节点建 mission）。 | 刷新任务序列视图；取消状态不可直接派发，需由控制面重新创建或调整任务节点。 |
| `lock-timeout` | `withFileLock` 跨进程文件锁在限定时间内未获得（错误含超时毫秒与最后错误）。 | 检查是否有进程崩溃残留锁或长任务持锁；稍后重试，不要绕过锁直接改 JSON。底层并发写应走 revision CAS。 |
| `user-pending-store-unreadable` | 待用户处理项存储文件不可读或读取抛错（fail-closed，不当成空待办表）。 | 检查存储路径权限与文件状态；从 `.bak` / 快照人工恢复，切勿删除文件强行清零。 |
| `user-pending-store-corrupted` | 待用户处理项存储 JSONL/条目含无法解析行、缺 `itemIdentifier` 等非法字段。 | 与上同：fail-closed 保留现场，人工按行核对修复后再读取。 |
| `history-label-store-unreadable` | 历史段落标签存储不可读/损坏（W3 召回标签，`fail-closed`）。 | 检查段落标签文件可读性；从备份恢复，避免无标签时跨 Agent 错召回。 |
| `history-label-store-corrupted` | 段落标签存储含不可解析行、缺 Agent 或段落标识（防跨 Agent 串味）。 | 停止自动重写，人工核对标签行归属 Agent 后修复。 |
| `history-label-invalid` | 写入历史段落标签时缺少 Agent 标识或段落标识（写盘前拒绝）。 | 调用方补齐合法 `agentInstanceIdentifier` 与段落标识再写。 |
| `artifact-manifest-invalid` | 文档产物清单注册/校验失败：参数非法（`title`/`summary`/`keyPoints`/章节）、路径越出项目根、文件不存在或内容 hash 不一致（`artifact-manifest-store.ts` 统一抛此码）。 | 按报错 message 修正：`artifactPath` 用项目内相对路径，文件存在且未在读取后被改，`keyPoints` 为 1–7 条非空字符串。 |
| `environment-proposal-invalid` | `proposeEnvironment` 提案非法：提案 ID 已存在、无 `options` 方案或提案状态不允许操作。 | 换唯一提案标识；`options` 提供非空环境方案数组；已裁决提案不要重复提交。 |

### 2.3 模型选择、任务链、模式与权限询问

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `model-switch-budget-exhausted` | 有界模型 fallback 切换次数达任务上限（错误含「次/任务」），不再继续回退（ADR-0026 §5）。 | 检查任务模型允许列表是否过短或 Provider 持续故障；修复上游后由宿主/用户显式重置策略再跑。 |
| `model-selection-blocked` | 用途模型允许列表为空；或策略为 `manual-each-run`（每次手选）但本次运行未显式选模型；策略要求候选但无可用项（拒绝回落默认 provider）。 | 在对应用途允许列表中加入至少一个已授权模型，或在 `manual-each-run` 下先调用绑定/显式指定模型接口再派发。 |
| `invalid-task-chain` | 多个编排/配置校验共用码：任务链结构非法、主 Agent 只读投影缺白名单导致装配拒绝、重新规划缺 `note`、目标重规划参数错误、`agent_delegate`/`agent_spawn` 预检失败（委派读清单含不存在条目、写清单越界、缺身份档案、层级超四级、target 非直属下级）等。 | 读具体 message 判断来源子系统；委派失败时按提示修正 `readableFileList`（必须真实存在）或 `assignedFileList`/`executionPath`（项目内相对路径）。 |
| `path-not-found` | 读取/检查的文件或目录 `ENOENT` 尚未就绪（V16 语义分离：信息性失败，**不计入**连续工具失败阈值）。 | 若是依赖下游产物，先核对上游任务完成再读；稍后重试即可，不必当破坏性故障处理。 |
| `dag-cycle` | 任务依赖偏序图检测到环（任务依赖成环）。 | 移除或调整构成环的 `dependsOn` 边，使依赖图保持 DAG。 |
| `dependency-not-found` | 任务依赖引用了不存在的任务 ID，或查询/操作的任务节点不存在。 | 核对任务序列中实际 `taskId` 与 `dependsOn` 列表；先创建前置节点再声明依赖。 |
| `concurrency-limit-exceeded` | **预留枚举码**：已声明于 `DomainErrorCode`，当前 `packages/` 源码中无抛出点（实际并发受限由 `UnboundedAgentInstanceRegistry` 占用槽位与调度排队/`queuedCount` 表达）。 | 客户端一般无需专门处理；遇到 `queued`/`queuedCount` 时按排队语义轮询状态。 |
| `invalid-mode-transition` | 模式状态机 `ModeMachine` 拒绝指定模式+触发器的迁移（如非 `user-request` 触发下不允许的方向），或 Ponder 模式拒绝 mission 续接（Ponder 不产生 mission）。 | 用户侧模式切换用 `transitionMode`（触发器为 `user-request`，六个跨模式方向均允许）；Ponder 下恢复任务先切到 `assist`/`devolve`。 |
| `work-window-resting` | 项目处于工作窗「休息/暂停」时段，`main-controller.ts` 在用户提交或恢复任务时抛 `work-windowDecision.reason`。 | 等到工作时段开始后再提交/恢复，或由宿主 `updateWorkWindowConfig` 调整项目工作时段规则。 |
| `tool-not-found` | 工具名未在 `ToolRegistry` 注册（含被移除/未注册实验工具），或诊断聚类工具未装配服务上下文。 | 先用 `searchTools` / `agent-tree` 或工具目录确认工具已注册；确认实验开关（如 `PAINT-01` 需开启并重启 runtime）与模式工具面。 |
| `tool-permission-denied` | 权限策略拒绝：能力 `deny`、Worker 工具子集不含该工具、安装门禁拒绝、删除备份缺授权通道、超出预授权范围不能自批、备份删除/高风险能力被权限组拒绝等。 | 查看 stderr/工具 `errorMessage` 中的具体拒绝原因；需要执行时经 `allow-once` 审批或让用户切换/调整权限组；不要重试绕过。 |
| `tool-budget-exhausted` | 目标工具调用预算已用尽（预算与权限分离，错误含已执行次数与上限），执行前拒绝。 | 核对任务 `missionToolCallBudget` / 目标预算；确需扩展时由用户/宿主提高预算后重新触发，不伪造已完成。 |
| `permission-ask-pending` | 可配置权限引擎裁决为 `ask`（尚未获得有效会话授权），或缺少可信认证身份无法登记作用域授权。`PolicyWrapper` 转成 `permission-ask-pending` 工具错误。 | 见 how-to「权限与审批」：交互 `run` 可输入 `allow-once`，或管道输入 `echo allow-once \|`；也可先切到已批准权限组/参数规则。 |
| `permission-ask-not-found` | 对未在 `PermissionAskRequestStore` 登记的 `askIdentifier` 查询或裁决。 | 先用 `listPendingPermissionAskRequests` 或门面查询获取当前有效的 `askIdentifier`（不凭旧 ID 猜）。 |
| `permission-ask-not-authorized` | 裁决主体对该权限询问无裁决权（知道 ID/指纹不等于有批准权）。 | 换有权主体（该作用域内认证用户/控制面）；宿主不得伪造主体绕过。 |
| `permission-ask-expired` | 权限询问请求已过有效期，不得复用批准。 | 让发起方重新发起新的权限询问（新 ID/新 revision）。 |
| `permission-ask-already-decided` | 同一权限询问实体已被裁决（重复裁决幂等拒绝）。 | 不要重复提交裁决；查询请求当前状态获取已有结论。 |
| `permission-ask-stale-revision` | 权限询问请求 revision 已前进，裁决携带的是旧 revision。 | 重新读取最新请求实体（revision、operationFingerprint），基于最新参数重新裁决。 |
| `permission-ask-fingerprint-mismatch` | 裁决时操作指纹与登记请求不一致（参数发生变化）。 | 拒绝旧批准复用是正确行为；让请求方按新参数重新发起询问。 |
| `permission-ask-invalid` | 权限询问登记/裁决参数非法（如有效期秒数为负或非法值）。 | 修正请求参数（非负整数秒 TTL、合法枚举字段）。 |
| `permission-ask-csrf-required` | 裁决入口缺少 CSRF 令牌或令牌不匹配（GUI-02-01 准入规则）。 | 由宿主 UI/受控客户端从权威会话获取正确 CSRF token；不要硬编码旧 token。 |
| `permission-ask-unauthenticated` | 裁决入口缺少认证主体（未登录/未传入认证身份）。 | 由宿主认证控制面传入已认证用户身份后再裁决。 |
| `permission-ask-not-visible` | 项目或会话对当前裁决主体不可见（GUI 可见性准入拒绝）。 | 确认当前主体对该 `projectIdentifier` / `sessionIdentifier` 有可见权限。 |

### 2.4 安装询问、权限组与备份删除

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `installation-inquiry-not-found` | 读取或回答的安装询问 ID 不存在、已失效或已清理；门面 `PublicApplicationError` 也复用该字符串。 | 调用 `listPendingInstallationInquiries()` 获取当前真实待处理项；已处理项不要重复回答。 |
| `installation-inquiry-invalid` | 安装询问登记/回答参数非法（如缺发起个体身份、非法字段）。 | 确保请求由具体 Agent 个体发起并携带完整身份字段。 |
| `installation-inquiry-stage-mismatch` | 安装询问当前处于某阶段（如已有资源询问阶段 vs 安装授权阶段），却给了另一阶段的回答。 | 按当前阶段先回答「是否已有可用资源」（先做只读兼容性验证），确认无资源且开关开启后才进入安装授权阶段。 |
| `installation-inquiry-already-answered` | 安装询问已被回答或已关闭，重复回答。 | 查询询问状态即可，不要重复消费一次性授权。 |
| `installation-inquiry-stale-revision` | 安装询问的 revision 已变化（计划/参数已更新），旧回答失效。 | 重新读取最新询问详情，基于当前 revision 与精确参数计划裁决。 |
| `permission-profile-not-found` | 权限组 ID 不存在（源权限组复制/重置/读取或目标组不存在；CLI `profile` 对不存在组也报错退出）。 | `astarray profile list` 查现有 `permissionProfileId`；自定义组传纯 ID（或 `custom:<id>`），内置组传 `assist`/`devolve`/`ponder`（不是字面 `builtin`）。 |
| `backup-deletion-authorization-pending` | **预留枚举码**：`DomainErrorCode` 声明，当前 `packages/` 源码无字面抛出点（备份删除待授权状态由控制器状态字段表达）。 | 如外部系统遇到该码，按「等待授权」处理，不重复发起删除。 |
| `backup-deletion-authorization-invalid` | **预留枚举码**：`DomainErrorCode` 声明，当前 `packages/` 源码无字面抛出点。 | 通过受控 `backupVault`/`deleteBackup` 流程查询当前授权状态，异常时重新走授权申请。 |

### 2.5 反馈进程、Provider 与缓存

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `feedback-protocol-mismatch` | 独立反馈子进程协议版本与主进程期望版本不兼容。 | 确认 CLI/SDK 运行的是同一构建版本（不要混用旧 `dist/` 与新源码）；重新 `npm run build` 后重启。 |
| `feedback-process-unavailable` | 独立反馈进程启动失败、客户端未创建或 IPC 连接已断开。 | 检查 `feedback-process` 入口文件存在性（`doctor` 的 `feedbackProcessEntryExists`）；必要时先用 `useFeedbackProcess: false` 隔离进程问题，并重启。 |
| `feedback-message-rejected` | 反馈进程拒绝了非法消息（schema/来源校验失败或拒绝码，消息带原因）。 | 检查消息是否携带合法不可变来源（具体 `agentInstanceId` 与角色）；坏消息进入死信时用 `feedback-outbox` 处理，不盲重放。 |
| `provider-timeout` | Provider 请求在单次请求超时（默认 30_000ms，由 `--provider-request-timeout-seconds` 或 `requestTimeoutMilliseconds` 控制）内未完成或流异常超时。 | 调大 `--provider-request-timeout-seconds`（长推理模型建议 120+），确认端点连通性；检查是否代理/网络阻断。 |
| `provider-cancelled` | 请求被外部取消（`AbortSignal` 中止：用户取消、预算中止或外层关闭）或 SSE 流被中止。 | 确认是否人为取消/超时联动；用户取消的任务不要自动重跑。 |
| `provider-protocol-error` | Provider 返回内容违反协议：SSE JSON 非法、Anthropic SSE 非法 JSON、输出因 `finish_reason=length` 达最大续跑次数仍未完成等。 | 确认 `--provider-protocol`（`openai-compatible` / `anthropic-messages` / `gemini-interactions`）与端点实际协议一致；调大 `maxOutputTokens` 或减少单次输出长度。 |
| `invalid-tool-arguments` | 回放历史消息时，历史工具调用缺少 `arguments` 或参数不是合法 JSON（拒绝伪造 `{}` 替换）。 | 不要在恢复时伪造空参数；修复原始消息记录/历史日志或跳过不可恢复的非幂等历史步骤。 |
| `cache-key-incomplete` | 确定性缓存键所需要素不全（`infra/cache.ts` 抛此码并附 `bypass` 说明）。 | 缓存只针对确定性无副作用调用；按提示补齐键要素或让调用方正常 bypass 缓存。 |
| `invalid-cache-key` | 缓存键格式非法（必须 64 位十六进制 SHA-256 摘要，拒绝路径穿越）。 | 通过统一哈希函数生成缓存键，不要手工拼文件路径当键。 |
| `invalid-cache-entry` | 缓存条目 `schemaVersion` 与当前版本不一致，拒绝写入/读取复用。 | 清理/淘汰旧版本缓存条目或升级读取器；缓存 miss 后重新计算。 |
| `invalid-cache-configuration` | 缓存配置非法（如 `maximumEntryAgeMilliseconds` 非非负有限数）。 | 修正缓存配置数值（`0` 表示禁用缓存）。 |
| `provider-network-error` | 无法建立到 Provider 的网络连接（DNS/TCP/TLS 失败，错误含底层 code）。 | 检查网络、代理设置与 `baseUrl` 域名/端口；确认防火墙放行。 |
| `provider-auth-failed` | Provider 返回 401/403 认证失败（HTTP 状态映射）。 | 检查 API Key 是否有效/过期/有权限；更新凭据引用（`credential-set`）或切换环境变量中的 key。 |
| `provider-endpoint-not-found` | Provider 返回 HTTP 404（端点路径不存在）。 | `openai-compatible`/`anthropic-messages` 把 `baseUrl` 当**完整 POST URL 逐字使用**，不会自动补 `/chat/completions` 或 `/v1/messages`；检查完整路径（`gemini-interactions` 由运行时拼模型流式路径）。 |
| `provider-rate-limited` | Provider 返回 HTTP 429（限流或额度耗尽）。 | 降低并发、稍后重试或检查账户额度；若配置了 `ordered-fallback` 模型列表由策略按预算回退。 |
| `provider-server-error` | Provider 返回 5xx 等服务端异常状态码。 | 稍后重试；持续失败联系服务商或切换已授权备用端点。 |
| `provider-http-error` | Provider 返回其它未单列的 4xx HTTP 状态（模型/请求参数/权限配置被拒绝）。 | 核对 `modelIdentifier` 是否拼写正确、`allowedModelIdentifiers` 与工具/流式参数是否被该模型支持。 |
| `provider-context-overflow` | Provider 返回上下文窗口溢出错误（HTTP 状态映射为 context-overflow）。 | 降低单次注入上下文/历史预算，或换更大上下文窗口模型；系统也会走有界上下文压缩/续跑策略。 |

### 2.6 Mission、租约锁与并发写控制

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `mission-not-found` | 指定 mission 不存在或无状态摘要/契约目标不存在。 | `astarray status --json` 或 `recover list --json` 确认 `missionId` 拼写及对应 `stateDirectory`（是否设了同一个 `ASTARRAY_DATA_DIR`）。 |
| `mission-locked` | mission 被其它活跃租约/进程锁定：租约仍活跃禁止直接接管，或租约已过期不可直接续约而需走恢复分类接管。 | 确认没有另一个 `astarray` 进程正在执行该 mission；跨进程占用先 `recover list/show` 查看租约，走恢复对账流程。 |
| `stale-revision` | 乐观并发写冲突：任务链/租约/配置/目标修订的 revision 与当前不符（期望 revision 过期）。 | 重新读取最新文档拿到最新 `revision` 后重算变更再提交（CAS 纪律，不要强行覆盖）。 |
| `sequence-vanished` | `PersistentWorkerRunner` 在领取任务（CAS）期间发现任务序列文档被移除。 | 停止当前领取循环并触发恢复对账；不要凭空重建同名序列导致双份任务。 |
| `scoped-settings-backup-failed` | 写入作用域配置（项目/会话覆盖）前，把旧版本复制为 `.bak` 备份失败。 | 拒绝覆盖是正确的 fail-closed 行为；检查磁盘空间/权限/目录只读属性后重试。 |
| `scoped-settings-lock-timeout` | 作用域配置跨进程写锁等待超时（报错含持有者 pid）。 | 检查报错 pid 是否仍在运行；确认无并发写卡死后重试，避免手工删锁。 |
| `permission-preview-not-found` | 权限放宽变更预览记录不存在或已过期清理（`previewScopedPermissionChange` 未先调用或已失效）。 | 重新调用预览流程获取新预览标识后再确认。 |
| `permission-preview-expired` | 权限放宽预览已过有效期。 | 重新生成预览，基于当前权限组 revision 确认。 |
| `permission-preview-stale` | 权限预览后参数/主体/权限组内容发生变化（预览与确认不一致）。 | 重新预览变更差异，让认证用户基于最新差异确认。 |
| `journal-corrupted` | 多种持久化文档共用：文件损坏/版本不符/状态 revision 与契约不一致（目标证据等）/提案重复确认等。 | 先查具体 message 判断文件类型；损坏 JSON 走 `.bak` 恢复流程，revision 不一致先对账，绝不静默覆盖。 |
| `operation-not-idempotent` | 同一幂等键/`messageId` 被用于不同内容参数，或重放记录与邮箱状态不一致。 | 同一 `idempotencyKey` 必须携带相同规范化参数；需要新操作就换新的幂等键。 |
| `coordination-completion-rejected` | 协调任务完成申请被权威完成门禁拒绝（来源不符、跨项目、任务非执行中、缺完成收据或已有审查结论）。 | 由任务执行属主按权威任务序列和收据协议申报完成；先读门禁返回的具体拒绝原因。 |

### 2.7 任务简报、上下文包与完成门禁

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `task-briefing-budget-exceeded` | 任务简报（任务描述、依赖、验收等必需内容）估算字符超过预算（默认 4000 字符），规则是不截断直接阻塞。 | 拆小任务描述、精简重复说明，或由宿主调高 `taskBriefingMaximumCharacterCount`（必需内容不应靠截断丢失）。 |
| `context-pack-unresolvable` | `contextPackResolver` 报告任务包 `declared-but-missing`，或开启映射必填时 `mapping-missing`/`mapping-imprecise`，`context-prompt-assembler` 抛出解析原因。 | 核对 mission↔序列精确映射表（`mission-task-sequence-map` / `mission-relations`）与任务包定义是否存在且精确到具体任务。 |
| `completion-not-authorized` | 任务尝试直接写 `done` 但缺少权威完成校验凭证/闭合授权（不可绕过本地完成验收器直改任务链）。 | 通过正常工具/闭合流程（`closeCentralTask` 等）带合法完成控制事件与证据结案。 |
| `context-pack-budget-exceeded` | 任务包（ContextPack）在 `planContextPackAssembly` 中超最大字符预算（默认 4000），规则是不截断。 | 拆分任务包成员、只保留当前任务必要引用；或提高 `maximumContextPackCharacterCount`。 |
| `working-set-overflow` | 强档（pin）召回块 token 估算超过强档预算（`strongBudgetTokens`）；缺省配置只发信号不阻塞，硬阻断开关开启时抛错。 | 减少同时 pin 的召回节点数，或调高召回强档预算；区分强 pin 与弱填充（weak）。 |
| `context-substrate-content-unavailable` | ADR-0212 虚拟化召回中，强档块按内容身份从后备（页表/fault 后端/L2 真源）取回失败。 | 检查胶囊与后备存储是否完整落盘；故障恢复后重试装配，系统不会注入替身内容。 |
| `context-substrate-lossless-violation` | ADR-0212 字节一致性校验发现取回的召回块内容与后备登记内容哈希/字节不一致（无损公理被破坏）。 | 属于数据完整性告警：停止信任该缓存/页表副本，按后备真源重新装载并对账，排查并发写入。 |
| `tool-execution-failed` | 通用工具执行失败包装：自定义处理器抛出非 `DomainError` 异常时 `PolicyWrapper` 返回该码；内部分支也可能用于合并冲突/恢复点应用失败等。 | 看 `errorMessage` 与 `sideEffectStatus`：若 `unknown`（执行中失败）先核对文件/外部副作用实际是否已发生再决定是否重试。 |

### 2.8 路径边界、任务序列与中心任务闭合

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `path-escape-attempt` | 路径越界或标识非法：目标路径经解析/符号链接 realpath 后逃出工作区根，或 `missionId` 含非法字符/为空/超长（`WorkspaceBoundary` 等）。 | 只传项目内相对路径；不要手工拼接 `..` 或跨项目绝对路径。确需跨项目访问走 `cross-project` 授权或 `folder` 授权根扩展。 |
| `task-sequence-not-found` | 中心任务序列或对应 worker 任务分配记录不存在。 | 确认目标 `sequenceId` / `ownerAgentInstanceId` 正确；持久个体序列在任务首次播种后才落盘。 |
| `central-task-not-found` | `closeCentralTask` / `replyToTaskPublisher` 引用的中心任务 ID 不存在。 | 先调 `taskSequenceStatus` 或 `central-task-store` 查询当前激活的中心任务 ID。 |
| `central-task-not-active` | 只能对 `active` 状态的中心任务登记答复或执行闭合；当前节点状态非 `active`。 | 先查询当前中心任务状态；已闭合任务不要重复闭合（模型重发受完成/重放保护）。 |
| `central-task-not-deferred` | 调用重新激活操作的目标中心任务不是 `deferred` 状态。 | 只对处于 deferred 的顺延节点执行重激活；其他状态走对应分支。 |
| `central-task-invalid-closure` | 闭合中心任务时缺发布者答复记录、答复与任务/发布者不绑定或闭合方式参数非法（ADR-0209 绑定规则）。 | 先完成向任务发布者汇报（`replyToTaskPublisher`）再携带其标识闭合；核对 `closureMode` 与条件。 |
| `task-priority-denied` | 优先级层级提权拒绝：Agent（如主 Agent 派生任务）试图写入层级 0（用户专属优先级层）。 | Agent 派生节点使用 `priorityTier >= 1`；只有真实用户来源保持层级 0（身份由本地来源判定）。 |

### 2.9 上下文图、胶囊、回访与人工验收

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `context-pack-invalid` | 上下文包（ContextPack）字段校验失败（成员定义/标识等非法，`validateContextPack`）。 | 按 ContextPack schema 修正成员来源、标识与内容格式后再注入。 |
| `context-budget-insufficient` | 两类硬预算失败：装配后提示词超 `maximumPromptTokenCount` 硬上限（不静默截断）；或最高优先级全局决策在有效预算内装不下。 | 降低全局/召回注入量、设 `config context-budget` 合理值（0=不自动注入全局记录）或拆分任务。 |
| `context-budget-invalid` | 上下文预算/阶段参数非法（`maximumPromptTokenCount` 非非负整数、`contextPhase` 未知等）。 | 修正为合法非负整数预算和已定义的 `ContextPhase`。 |
| `task-bundle-invalid` | 任务包派发信封非法：非 JSON 对象、重发完整工具库说明（违反按 revision 注入规则）等。 | 信封只携带必要任务信息与引用，工具用法交给工具说明/索引机制。 |
| `task-sequence-permission-denied` | 权限组/序列操作权限拒绝：权限放宽预览或确认缺认证主体、内置权限组不可写等。 | 权限组修改通过自定义组进行（内置组不可直接改），并由认证用户主体调用。 |
| `sensitive-content-read-denied` | 敏感内容/路径禁读（`SensitiveContentAccessPolicy`）：命中敏感路径/文件（未装配打码保险库或严格端口）、内容 DLP 四态扫描非 clean（含扫描不完整/扫描出错），或 MCP/记忆写入被扫描门禁拦截。**注意**：生产 `readFile` 默认装配保险库走「打码代替禁读」，只有严格端口/无保险库路径抛此码。 | 不要试图用权限组放宽绕过（不可配置的内部强制层）；改用非敏感路径或在授权 UI 中经聚焦令牌查看本地打码原文。检查输出是否误带了凭据格式字符串。 |
| `resource-already-read` | 读取抑制账本（T07B 反自指）：同一 `agentInstanceId + taskExecutionId` 在时间锁窗口内重复读取未变化且已覆盖的同视图资源，抛出的 JSON 消息含 `readReceiptId` 与剩余窗口。 | 直接复用已有读取结果/回执，不要原样重读；文件真实修改或窗口过后才可重读（只改 view 参数哈希不同可重读）。 |
| `livelock-guard-triggered` | 局部循环/反自指守卫触发：搜索换词预算耗尽、A→B→A 调用环、自环或连续无进展重试。 | 错误消息列出循环链与解除条件：需要用户新信息、资源真实变化或新证据；不要换汤不换药继续重试。 |
| `stale-human-change` | 人工并行修改守卫（`AgentEditIntentGuard` / 工作树守卫）：`replaceFileContent` 检测到读取后人工改过文件，或仓库有未提交人工改动拒绝自动切分支/合并。 | 重新读取最新文件内容，基于人工新版本合并修改意图；不要强行覆盖人工未保存改动。 |
| `context-graph-not-found` | 指定 Agent/mission 的局部上下文图（ContextGraph）不存在。 | 确认 `agentInstanceId` 与 `missionId` 是否匹配该图所属域，或先在运行时建立上下文图。 |
| `context-graph-invalid` | 上下文图节点或关闭胶囊（ClosureCapsule）结构非法、或试图覆盖不可变的既有胶囊。 | 胶囊一旦写入不可覆盖；用新 revision/新节点走关闭流程。 |
| `context-node-not-closable` | 节点当前状态不允许关闭（须先本地验收或等待人工验收），或已 superseded 节点缺关闭胶囊。 | 先完成该节点的验收条件；若状态已前进则重新读取上下文图。 |
| `global-decision-not-found` | 按标识查找全局决策记录（GlobalDecision）不存在。 | 从 `GlobalDecisionStore.listRecords()` 获取真实存在的决策标识。 |
| `global-decision-invalid` | 全局决策记录或延后上下文片段 schema 校验失败。 | 按 zod schema 补齐字段并修正 `schemaVersion` 后再写入。 |
| `human-verification-policy-invalid` | 人工验收策略配置非法：Ponder 下要求不产生关闭写入不提供策略切换，或自定义模式未显式给默认人工验收策略。 | 在 Assist/Devolve 下配置；自定义模式显式提供默认策略字段。 |
| `context-recall-invalid` | `recallClosedContext` 工具或回访请求参数非法：调用者身份缺失、缺节点/revision/原因码/所需信息/最大 token 或参数格式不合法（身份不接受模型自填）。 | 工具调用不要传伪造身份字段（harness 注入）；补全 schema 要求的节点标识、原因与预算字段。 |
| `context-mandatory-constraint-missing` | `WorkerAgent` 装配上下文后存在未满足的 `mandatoryConditions`（`unsatisfiedNecessaryConditionIdentifiers` 非空），阻塞而非带缺失约束执行。 | 补齐任务必要条件（权限、前置文件、环境检查等），或核对装配条件判定逻辑。 |

### 2.10 本地保全、工具包、会话身份与任务分解

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `preservation-point-not-restorable` | `preserve restore` 目标保全点状态为 `failed`，标记不可恢复。 | 选择状态有效的保全点恢复；`failed` 保全点仅供诊断。 |
| `preservation-object-missing` | 本地保全归档所需对象或基线提交对象缺失（归档不完整）。 | 保全点不完整不能伪装可恢复；找回对应 Git 对象或改用原始仓库副本。 |
| `restore-target-not-empty` | `preserve restore --into` 目标目录非空（拒绝覆盖当前工作区/已有文件）。 | 指定一个不存在或空的目录作为恢复目标。 |
| `restore-target-invalid` | 恢复目标路径不可用（如指向文件、无权限或不可创建）。 | 换可写的有效目录路径并确保父目录可写。 |
| `tool-package-project-not-locked` | 申请工具包升级重新授权前，项目尚未锁定该工具包的版本（无法计算两版本差异）。 | 先 `lockProjectToVersion` / `tool-package` 锁定当前版本，再用 `describe` 查看差异与 `authorize-upgrade`。 |
| `tool-package-upgrade-not-authorized` | 请求签发工具升级重新授权记录的主体没有对应角色权限（默认仅用户本人持有；Agent 须经显式不放大授权）。 | 由认证用户本人执行 `tool-package authorize-upgrade`，或先显式授予相应角色。 |
| `conversation-identity-not-found` | `conversationIdentifier` 未在会话身份存储登记。 | 用 `beginConversation` / 正常用户消息入口建立会话映射，不要伪造 conversation ID 追加 run。 |
| `conversation-identity-closed` | 对已关闭会话追加运行（规则：已关闭会话必须开新会话/新主个体，不得静默复用身份）。 | 新建 `conversationIdentifier`（或显式开新会话）继续对话。 |
| `conversation-identity-conflict` | 同一 `conversationIdentifier` 绑定了不同项目/不同主个体，或 run 未绑定具体执行个体、会话未绑项目。 | 不要复用其他项目的会话 ID；为不同项目/主体使用各自会话标识并确保身份字段非空。 |
| `task-decomposition-invalid` | 模型任务分解校验失败：规划超时（超过规划预算秒数）、规划模型零文本输出、候选稿节点数/ID/依赖环/验收/工具名/越权字段未过本地校验。 | 查看降级摘要原因（代码常降级为单节点继续或阻塞）；检查模型输出遵循分解 JSON schema，缩小单次规划范围。 |

### 2.11 受控进程执行、经验记录、痕迹搬迁与感知源

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `execution-environment-invalid` | 宿主向 `ExecutionEnvironmentRegistry` 登记环境时字段不合规（空字符串、非项目相对前缀、绝对工作目录含 `..`、资源限额非法、`isNetworkAllowed` 非 false 等）。 | 按 `normalizeExecutionEnvironment` 校验规则修正环境策略（所有限额/白名单必填全，网络首版恒 false）。 |
| `execution-environment-not-found` | `processExecution` 的 `environmentIdentifier` 未在环境登记表注册（不允许模型临时创建环境）。 | 宿主先用 `executionEnvironmentRegistrations` 注册环境，或先经 `proposeEnvironment` 提案批准后执行。查看错误消息附带的已登记环境列表。 |
| `execution-request-invalid` | `processExecution` 请求参数非法：含未知字段、`arguments` 非字符串数组（传了命令字符串）、`workingDirectory` 非项目相对或越出环境输入范围、超时越界（1–180000ms）、可执行标识未在环境登记。 | 只用 `environmentIdentifier` + `executableIdentifier`（白名单键）+ `arguments` 字符串数组 + 项目相对 `workingDirectory`；不要传宿主命令行。 |
| `execution-backend-unsupported` | 沙箱隔离后端探测不可用或未装配（bubblewrap 不可用 / 当前平台无后端 / `sandboxBackend` 为 null），**拒绝降级到宿主直执**。 | 先运行 `astarray sandbox self-check` 查后端能力；Linux 安装 bubblewrap，Windows 检查原生 sandbox-helper。不可用时不要指望回退到裸 shell。 |
| `execution-not-found` | 查询的 `executionId` 在存储或后端句柄中不存在，或尚未启动就请求输出。 | 核对 `start` 返回的 `executionId`；按 start → status → readOutput 顺序调用。 |
| `execution-not-authorized` | 查询/读取/取消他人发起的进程执行（执行归属 `agentInstanceIdentifier` 非本主体，且无上级管理授权）。 | 只能访问本 Agent 发起的执行；上级查询需装配相应上级管理权限。 |
| `execution-idempotency-conflict` | 同一 `idempotencyKey` 被用于不同请求参数（`requestFingerprint` 不同），或该键在重启对账中被标为「毒化」（副作用不确定）。 | 换一个新的幂等键（不同任务/参数必须换键）；毒化键禁止复用以防重复副作用。 |
| `lesson-cross-agent-write-forbidden` | 经验/记忆记录写入所有者不是调用方自己的存档（跨个体写入他人存档被禁）。 | 只能写自己的个体存档；跨 Agent 经验传递由本地选择器生成带哈希的附件。 |
| `lesson-record-corrupted` | 经验记录文件不是合法 JSON 或缺 `recordIdentifier`/`ownerAgentInstanceId` 必要字段。 | 隔离损坏经验文件并检查备份；写入端应使用 schema 校验。 |
| `project-trace-relocation-invalid` | `relocateProjectTraces` 参数非法：源/目标状态目录相同、互相包含或目标不可写前的输入校验失败。 | 选择互不包含的不同目录路径；先确保目标目录可写且路径合法。 |
| `sense-source-invalid` | 宿主注册感知源定义非法（sourceId 格式不符、命令超时越界、白名单为空或模式非法、file-watch 缺 `fileWatchAccessPorts`、http-poll 非 http/https URL/方法/头 CR-LF 注入、http-poll 缺 `hostFetcher` 等）。 | 按各适配器定义 schema 修正宿主源声明（`sourceId` 匹配 `^[a-zA-Z][a-zA-Z0-9_-]{0,63}$`）；确认宿主装配了必要端口。 |
| `sense-source-not-found` | `sense_subscribe` 的 `sourceId` 不在宿主已注册的适配器目录中。 | 用 `sense_list` 返回的 `availableSources` 查看可订阅源；Agent 不能自己传命令新建源。 |
| `sense-source-duplicate` | 同一 `sourceId` 在同一 `SenseSourceManager` 上重复注册（`registerAdapter` 不静默覆盖）。 | 每个源只注册一次；需要更换定义时在宿主重建 runtime 时注册新定义。 |
| `sense-source-read-failed` | 感知拉取失败：命令退出码非 0 或 stdout 为空、命令未获 `process.execute-sandboxed` 权限（含 `permission-ask-pending`）或沙箱无后端、http-poll 超时/非 2xx/权限 `network.read` 未放行/网络异常、file-watch 读取越界/IO 失败。 | 看订阅 `lastError`（`sense_list` 可查）：命令类查沙箱与权限，http 类查 `network.read` 权限与端点可达性，file-watch 查文件存在/权限。失败不覆盖旧观测。 |
| `sense-subscription-invalid` | 订阅/调整参数非法：缺源标识或间隔非 1–86400 数字、模板为空或 >500 字符、`deliveryMode`/`conditionMode`/`action` 枚举非法、file-watch `path` 不在白名单或含 `..`、http-poll 带参数、`on-condition` 缺 condition、无调整字段等。 | 对照 `sense-tools.ts` 的 `inputSchema` 修正参数；`on-condition` 必须同时给合法 `condition`。 |
| `sense-subscription-not-found` | `sense_adjust` / `sense_close` 的 `subscriptionId` 不存在或不属于当前调用 Agent（越权访问他人订阅按不存在处理，防泄露）。 | `sense_list` 只列当前 Agent 自己的订阅；从自己的 `sense_list` 拿 `subscriptionId`。 |
| `sense-subscription-conflict` | 持久化插入时同 `subscriptionId` 已存在（内部生成的 UUID 冲突或外部手工插入同 ID）。 | 订阅由系统自动生成 ID，正常工具调用不会遇到；若直接调用 `store.insert`，换唯一 ID。 |
| `sense-condition-unsupported` | condition 用法不支持：在 `always` / `on-change` 模式下传了非空 `condition`，或 DSL 非法（非 `{field,op,value}` 对象、多余键、坏算子、数值算子传字符串值、NaN/Infinity、`__proto__` 等路径段、空 contains 值）。 | 只在 `conditionMode: "on-condition"` 下使用 condition；按 `{ field, op, value }` 格式与允许算子书写。 |
| `sense-store-corrupted` | `sense-subscriptions.json` 主文件与 `.bak` 均损坏、`schemaVersion !== 1`、订阅条目字段非法、`on-condition` 记录缺 condition 或 `sourceParams` 含非标的键值。 | fail-closed 不当空表。检查 `<stateDirectory>/sense-subscriptions.json` 与 `.bak`，人工修复/恢复备份；期间工具返回 `sense-store-corrupted` 拒绝操作。 |
| `sense-manager-disposed` | 对已经 `dispose()`（或随 runtime `shutdown()`）的 `SenseSourceManager` 继续注册源。 | 在 runtime 生命周期内注册源；关闭后需要新源请新建 facade/runtime 实例。 |
| `sense-delivery-unavailable` | 感知订阅投递渠道需要的端口未装配：bubble 缺 `bubbleDelivery`、agent 缺 `agentTurnDelivery`（如直接 `createApplicationRuntime` 未提供 `monitoringAgentDeliveryBridge`）。 | 经完整 `AstarrayApplicationFacade` 运行（门面已接回灌桥），或由宿主在装配选项中注入对应投递端口。 |
| `sense-invalid-arguments` | 四件套工具入参不是合法 JSON 对象，或携带了白名单外的参数键（如给命令/HTTP 源传 `command`、`url`、`agentInstanceId`）。 | 只传该工具 `inputSchema` 声明的键；身份与命令由 harness/宿主注入，模型不传。 |

### 2.12 兜底码

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `unknown` | 兜底错误码：`PolicyWrapper` 对未匹配 `DomainError` 的异常在工具结果中返回 `errorCode: "unknown"`（同时 `DomainErrorCode` 类型允许该值）。 | 按 `errorMessage` 与 `isIdempotencyConfirmed` / `sideEffectStatus` 判断副作用是否确定；非只读且副作用未知时先人工/工具对账，不盲目重试。 |

## 3. 不在 `DomainErrorCode` 联合中的 `ToolCallResult` / 诊断字面错误码

这些字符串在源码中以 `errorCode: "..."` 字面形式直接赋给工具结果或诊断对象，**不属于** `errors.ts` 的 `DomainErrorCode` 类型联合（运行时照样可能出现在工具返回里）。下表由全量扫描 `errorCode: "..."` 字面量并与 158 个枚举做差集得到（28 项）：

| 错误码 | 触发条件（代码核实） | 处理建议 |
|---|---|---|
| `auth-scope-denied` | 范围授权门禁（ScopeGatedToolPort）明确拒绝本次操作范围（如项目外/未验证范围且策略 deny）。 | 缩小操作范围到项目内或显式目标路径；跨项目/外部操作改走 folder / cross-project 授权。 |
| `auth-scope-replay-rejected` | 范围门禁拒绝「同一逻辑操作第二次使用同一一次性授权」（防重放）。 | 如需再次执行必须重新申请/裁决一次新授权；同参数不要盲目重发。 |
| `auth-scope-awaiting-user-authorization` | 范围门禁判定需要认证用户授权，当前尚无生效授权（返回的 errorCode 在 reservation 拒绝表映射为 `auth-scope-awaiting-user-authorization` 或预留失败结果）。 | 等待用户在授权卡片/询问中裁决；超时或拒绝后保持未执行。 |
| `auth-scope-awaiting-superior-approval` | 协同模式下范围门禁正在等待上级 Agent 审批（上级审批端口未返回通过）。 | 由直属/覆盖上级按裁决链审批；不要自行改用更高权限。 |
| `auth-scope-authorization-expired` | 已持有的范围授权已过期（有效期到期）。 | 重新走范围授权审批获取新授权记录。 |
| `operation-already-in-flight` | 相同逻辑操作指纹已有未结算的在途预留（预留表去重）。 | 等在途调用结束并结算后再发起；若上次进程异常中断，先对账清理预留。 |
| `operation-settlement-unknown` | 上次执行结果未知（`unknown` 结算）或预留需要人工对账，拒绝直接复用原逻辑操作重跑。 | 先人工/只读工具确认实际副作用是否发生，再决定人工重提。 |
| `tool-input-injection-failed` | 工具循环向工具参数注入 harness 侧参数时失败（`tool-loop.ts`）。 | 检查注入参数 schema 与目标工具参数冲突；查运行历史中的失败详情。 |
| `tool-dependency-unresolved` | 工具循环中声明了未满足的依赖工具关系，依赖未解析（`tool-loop.ts`）。 | 先执行/提供依赖工具，或检查工具声明的依赖配置。 |
| `tool-dependency-failed` | 前置依赖工具调用失败导致依赖它的工具不执行（级联失败，`tool-loop.ts`）。 | 先修前置依赖工具的失败原因，重跑前置步骤。 |
| `tool-not-loaded` | 索引式工具面下模型调用了**尚未激活加载**的工具名（不在当前 `activatedToolNames` 激活集中，`tool-loop.ts`）。 | 先用 `searchTools` 检索并用 `describeTools` 加载该工具名（下一轮才进入激活集）。 |
| `work-window-gate-denied` | 工具执行前工作时段门禁拒绝（`workWindowGate` 在 tool-loop / PolicyWrapper 判定暂停）。 | 等待工作时段恢复或调整工作窗规则。 |
| `progress-guard-violation` | 进展守卫（G2 `progressGuard`）检测到无进展循环并触发有界中止（`tool-loop.ts` 的 `isProgressGuardAborted`）。 | 换思路/拆任务，避免重复相同工具路径与参数；查看中止前最后结果签名。 |
| `guidance-gate-requested-pause` | 运行中指导（GUIDE-01）的安全点门禁请求任务暂停（指导门禁控制）。 | 由宿主处理指导请求（查看/应用/撤销指导后恢复）。 |
| `context-recall-refused` | `recallClosedContext` 回访被拒绝的业务拒绝码（`executeRecallToolCall` 返回 `isOk: false`，经装配处理器包装）。 | 读取工具返回的说明文本（缺胶囊/预算/资格限制等），不要强行改身份参数。 |
| `goal-mode-not-active` | `proposeGoal` 在目标模式未激活时被调用。 | 由用户/宿主显式激活目标模式（`activateGoalMode`）后再调用；否则用普通任务路径。 |
| `mission-context-missing` | `proposeGoal` 缺少 mission 上下文（无 `missionIdentifier`）。 | 在 mission 内调用，或提供明确任务上下文。 |
| `goal-proposal-invalid` | `proposeGoal` 参数不合要求（如缺非空 `objectiveText` 或 `requirements` 数组为空/不合法）及提案校验失败。 | 按 `GOAL_PROPOSAL_TOOL_DESCRIPTOR` 补齐 `objectiveText` 与含 `requirementIdentifier`/`description`/`weight` 的 requirements。 |
| `invalid-arguments` | 工具参数基本类型校验失败（`proposeGoal` 非合法 JSON / 非字符串字段等通用字面码）。 | 按对应工具 `inputSchema` 修正参数类型。 |
| `delegate-tasks-empty` | `agent_delegate` / `agent_spawn` 的 `tasks` 数组为空或无有效任务项。 | `tasks` 至少包含一个非空 `description` 任务对象。 |
| `delegate-failed` | `agent_delegate`/`agent_spawn` 在委派端口执行或预检中抛异常时，`mission-orchestrator` 包装返回的兜底码（message 含原始错误）。 | 读 `errorMessage`（常含具体原因，如 `invalid-task-chain` 文案），按原因修正后重派。 |
| `manage-failed` | `agent_manage` 执行取消子任务抛异常时的包装码。 | 核对 `missionIdentifiers` 是否为当前 Agent 的子任务及任务当前状态。 |
| `manage-invalid` | `agent_manage` 参数解析失败（只接受 `action: "cancel"` 与非空 `missionIdentifiers`）。 | 按 `{ action: "cancel", missionIdentifiers: [...] }` 结构重传。 |
| `delegation-fanout-limit` | 委派扇出上限：当前活跃下级数 + 本批预计新增子级超过配置上限（`mission-orchestrator` 在派发前整批拒绝，未创建任何子任务）。 | 等部分下级收尾，或用 `agent_manage` 取消部分下级后减小批次重试。 |
| `temp-tool-trigger-failure` | 临时工具触发器失败写入诊断事件时的 `eventType`/诊断 `errorCode` 字段字面（诊断事件记录，非工具返回码）。 | 去 `MonitoringAlertStore` / 待处理中心看对应软件告警详情。 |
| `temp-tool-domain-deviation` | 临时工具漂移探针检测到入参偏离声明适用域时写入诊断事件的错误码字段（只观测不拦截）。 | 检查临时工具定义声明的适用域与实际用法是否偏离。 |
| `temp-tool-tuning-rising` | 启动漂移趋势扫描发现微调记录频率上升的观测标记字段。 | 结合工具说明与降级记录评估是否需要修订临时工具定义。 |
| `sense-tool-failed` | 感知四件套处理器捕获到非 `DomainError` 意外异常时的兜底 `errorCode`（`sense-tools.ts`）。 | 查 `errorMessage` 与状态目录读写权限；必要时 `sense_list` 检查状态存储是否异常。 |


## 4. 门面、Provider、CLI 运行时与层级错误类

### 4.1 `PublicApplicationError` 字面错误码（`public-sdk.ts`）

门面方法前置校验失败抛 `PublicApplicationError`（`errorCode` 为字符串，不在 `DomainErrorCode` 联合内，部分与 Domain 码同字符串）。以下 27 个字面值由源码 `new PublicApplicationError("...")` 统计核实：

| 错误码 | 触发条件与处理建议 |
|---|---|
| `application-closed` | 对已经 `shutdown()` 的门面继续调业务方法。处理：重新创建门面实例，不要复用已关实例。 |
| `authenticated-user-required` | 认证设置控制面方法要求 `authenticatedUserId`，但门面创建时未提供。处理：创建门面时传认证用户 ID，由宿主完成认证。 |
| `clarifications-unavailable` / `permission-ask-unavailable` / `recovery-unavailable` / `settings-unavailable` / `summary-unavailable` | 门面被调用的对应子能力/控制面在当前装配配置下未启用或未装配。处理：查对应开关/装配端口（如澄清、恢复、设置、摘要控制面）。 |
| `execution-query-failed` | 进程执行状态/输出查询底层失败。处理：核对 `executionId` 与沙箱后端状态。 |
| `git-integration-disabled` | 调 Git 集成接口但未传 `gitIntegration` 选项启用。处理：创建 facade 时配置 `gitIntegration`（`repositoryPath`、`targetBranchName`）。 |
| `idempotency-ledger-corrupted` | 提交任务幂等账目文件损坏且未显式允许损坏覆盖（`allowCorruptedIdempotencyLedger` 缺省 false）。处理：人工检查恢复幂等账目文件，不盲目允许覆盖。 |
| `installation-inquiry-not-found` | 与第 2 节同名码一致（回答/查询不存在的安装询问）。 |
| `invalid-arguments` | 门面方法入参基础校验失败。处理：核对方法签名与必填字段。 |
| `invalid-window-capacity` | 指令窗口容量设置非正整数等非法值。处理：设置合法正整数容量。 |
| `missing-state-directory` / `state-directory-missing` | 需要状态目录的操作未提供有效 `stateDirectory`（`PublicApplicationOptions.stateDirectory` 为必填）。处理：创建门面时传可写绝对路径。 |
| `mode-mismatch` | 两种典型场景：`createSession({ mode })` 与门面当前控制器模式不同；或会话操作指定的模式与会话当前模式不符。处理：先 `transitionMode(mode)` 或按当前模式建会话（代码核实：`createSession` 硬校验 `input.mode === controller.getCurrentMode()`）。 |
| `provider-config-missing` | `runtime: "provider"` 时未给 `provider` 或缺 `modelIdentifier`/`baseUrl` 等关键项。处理：补齐 `PublicProviderConfiguration` 或 `modelConfigurations` 并匹配 `providerRuntimeRegistry`。 |
| `runtime-unsupported` | 不支持的运行时种类或协议选择（同 CLI `RuntimeSelectionError` 字符串）。处理：CLI 用 `--runtime mock` 或 `--runtime openai-compatible`；SDK 用 `runtime: "mock"` 或 `"provider"`。 |
| `session-already-exists` | `createSession` 的 `sessionId` 已存在。处理：换新 sessionId 或复用已有会话（`openSession`/`requireSession`）。 |
| `session-mismatch` | 后续调用携带的 `sessionId` 与目标任务/上下文绑定会话不一致。处理：核对提交任务时的 sessionId。 |
| `session-not-found` | 对未 `createSession` 的 `sessionId` 提交任务或查询。处理：先 `createSession({ sessionId, mode })`。 |
| `settings-write-rejected` | 设置写入被控制面拒绝（如内置组只读、校验不过）。处理：按返回原因改自定义组或修正设置值。 |
| `submit-failed` | `submitTask` 提交底层失败（如目标门禁阻断派发前被拒）。处理：查任务/mission 落盘状态与 stderr 原因，不盲目重提同幂等键不同参数。 |
| `target-agent-invalid` | 指定的 `targetAgentInstanceIdentifier` 无效、层级与目标不匹配或不可接收。处理：用 `listAgentProfiles` / `agent-tree` 确认目标 Agent 存在且层级正确。 |
| `task-not-found` | 按任务标识查询不到任务节点。处理：核对 `taskIdentifier` 或 `queryTask` 的 session 归属。 |
| `task-sequence-permission-denied` | 任务序列写操作权限拒绝（如未认证主体）。处理：由认证主体执行。 |
| `workspace-root-invalid` | 传入的工作区根路径无效/不存在/不可解析。处理：传真实存在的绝对目录路径。 |

### 4.2 `ProviderConfigurationError`（6 个 `ProviderConfigurationErrorCode`）

| 错误码 | 触发条件 | 处理建议 |
|---|---|---|
| `runtime-unsupported` | `ProviderRuntimeRegistry` 未注册对应 `providerId` 的运行时实现（不静默回退 mock）。 | 向 `registry.register(...)` 注册对应 Provider（如 `createOpenAiCompatibleProviderRegistration()`）。 |
| `provider-already-registered` | 同一 `providerId` 重复 `register` 到同一个 `ProviderRuntimeRegistry`。 | 不要重复注册同名 providerId；更换 registry 或避免重复调用注册代码。 |
| `provider-config-missing` | `resolveRuntime` 解析后仍缺 `baseUrl` 或 `modelIdentifier`（且环境变量无 key 时 `apiKey` 为空的后续校验由运行时负责）。 | 检查 `baseUrl`（或凭据中的 baseUrl）与 `modelIdentifier` 非空。 |
| `model-not-allowed` | 请求的 `modelIdentifier` 不在配置的 `allowedModelIdentifiers` 内。 | 把目标模型加入 `allowedModelIdentifiers`，或改用允许列表内模型。 |
| `capability-unavailable` | Provider 注册声明的 `supportedCapabilities` 不含 `requiredCapabilities` 要求项（如缺 `streaming` 或 `tool-calling`）。 | 换支持所需能力的 Provider 注册/模型，或修正 `requiredCapabilities` 声明。 |
| `credential-reference-missing` | 给了 `protectedCredentialReferenceId`，但 `protectedCredentialStore` 不存在该引用或读取为 null。 | 先用 `config provider credential-set` 写入引用，或检查宿主凭据库引用 ID。 |

### 4.3 CLI `RuntimeSelectionError`（`runtime-selection.ts`，CLI 捕获后映射退出码 2）

| 错误码 | 触发条件与处理建议 |
|---|---|
| `runtime-unsupported` | `--runtime` 传了 `mock`、`openai-compatible` 以外的值。处理：只用这两个 `--runtime` 取值（协议由 `--provider-protocol` 选）。 |
| `provider-protocol-unsupported` | `--provider-protocol` 不是 `openai-compatible` / `anthropic-messages` / `gemini-interactions`。处理：三选一（`run --help` 文案漏写了 `gemini-interactions`，代码实际支持）。 |
| `provider-endpoint-missing` | `--runtime openai-compatible` 未给 `--provider-endpoint`，且也没给 `--provider-credential-reference` 分支。处理：显式传完整 POST 端点 URL。 |
| `provider-model-missing` | Provider 路径缺 `--provider-model`。处理：必传模型标识。 |
| `provider-credential-not-found` | `--provider-credential-reference` 指定的引用在 `<state>/providers/provider-credentials.json` 中不存在。处理：先 `credential-set` 写入，核对 `ASTARRAY_DATA_DIR` 是否一致。 |
| `provider-state-directory-missing` | 给了 `--provider-credential-reference` 但装配未传 `stateDirectory`。处理：CLI 正常传默认状态目录，SDK/内嵌调用显式补 `stateDirectory`。 |

### 4.4 `AgentHierarchyViolationError`

`name = "AgentHierarchyViolationError"`，外层 `code = "agent-hierarchy-violation"`，细分字段为 `violationCode`（`validateAgentHierarchyRegistration`）：

| `violationCode` | 触发条件与处理建议 |
|---|---|
| `hierarchy-level-out-of-range` | 层级不是 1–4 的整数（四级不能建第五级）。处理：限制在 1–4。 |
| `main-agent-parent-forbidden` | `hierarchyLevel: 1`（主 Agent）携带了非 null 的 `parentAgentInstanceIdentifier`（主 Agent 只能由用户手动或秘书创建，不挂上级名下）。处理：主 Agent 建档 `parent` 传 null。 |
| `parent-required` | 2–4 级 Agent 建档缺 `parentAgentInstanceIdentifier`。处理：必须指定直属上级个体 ID。 |
| `parent-not-found` | 指定的上级 ID 在名册档案里不存在。处理：先创建上级档案。 |
| `parent-removed` | 上级档案有 `removedAtIso`（已移出工作流）。处理：挂到仍在工作流中的上级名下。 |
| `parent-project-mismatch` | 子与父都声明了项目但 `projectIdentifier` 不同。处理：只能挂在同项目直属上级名下。 |
| `parent-level-not-immediate` | 上级 `hierarchyLevel` 不等于子级 `hierarchyLevel - 1`（不能跨级挂靠）。处理：上级层级恰为 `本级 - 1`。 |

---

### 内部文件路径说明

上文引用的相对源码路径均相对仓库根：`packages/core/src/` 简写为 `core/src/`，`packages/tui/src/` 简写为 `tui/src/`。
