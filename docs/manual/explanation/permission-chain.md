# 架构原理：权限裁决链路

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本文按**一次真实工具调用从模型发起到落到执行器**的顺序，拆开每一道门禁，并说明为什么「`devolve` 全 allow」不等于「没有安全底线」。主要代码文件：`tools/policy-wrapper.ts`、`tools/scope-authorization-gate.ts`、`tools/configurable-permission-policy-engine.ts`、`tools/permission-capability-catalog.ts`、`tools/local-sensitive-operation-classifier.ts`、`tools/installation-gate-guard.ts`、`application/application-runtime.ts`。

## 1. 总览：两道外层门 + 策略包装内核 + 内部不可放宽底线

```
模型发起 toolCall(toolName, argumentsJson)
  │
  ▼
[Worker 外层工具端口 / ScopeGatedToolPort]   ← ScopeAuthorizationGate（AUTH-SCOPE-03）
  │  - describeToolOperation 决定是否需要范围门禁预留（未知/自定义工具返回 null 直接进内层）
  │  - 只读类与豁免类操作（如 process-query）直接放行到内层，不占重放预留
  │  - 其余：reserveForExecution 原子预留（未授权不触达内层）→ 内层执行 → settleReservation 结算
  ▼
[PolicyWrapper.execute]
  │  ① 取消信号检查（AbortSignal 已 abort ⇒ provider-cancelled）
  │  ② workWindowGateProvider（工作时间窗门禁：拒绝 ⇒ tool-permission-denied）
  │  ③ 别名解析：registry.resolveAlias(toolName) ⇒ 代表元名（代表元决定后续权限与审计主体）
  │  ④ assertRegistered：必须在 ToolRegistry 注册（否则 tool-not-found）
  │  ⑤ assertWithinWorkerSubset：若 workerAllowedToolNames 非 null，必须在子集内（否则 tool-permission-denied）
  │  ⑥ 安装门禁分类与拦截（InstallationGateGuard；isInstallationCapableOperation 才进）
  │  ⑦ decidePermission：
  │       - 优先：ConfigurablePermissionPolicyEngine（useConfigurablePermissionProfileEngine 且 profile 引用可解析）
  │       - 回退：旧 PermissionDecider.decide（如 Ponder 只读端口 useConfigurablePermissionProfileEngine=false）
  │     ask  ⇒ permission-ask-pending；deny ⇒ tool-permission-denied（均记审计、不进执行）
  │  ⑧ recordAudit("allow") → executeWithRetryOnAbort → 兜底顺序表 / 内置工具 executeBuiltinTool / customToolHandlers
  ▼
[执行器内部不可放宽强制层（Internal Enforcement，非可配置权限）]
     工作区真实路径与符号链接边界、ProtectedStoragePolicy、SensitiveContentAccessPolicy / 打码保险库、
     读取抑制账本（反自指）、破坏性工具写前 pre-image 自动备份 + TOCTOU 指纹复检、
     进程执行沙箱后端与环境白名单（ProcessExecutionController）等
```

## 2. 外层：`ScopeGatedToolPort` 与范围门禁（S1–S7）

`ScopeGatedToolPort` 包在 `PolicyWrapper` **外面**（装配顺序在 `application-runtime.ts` 为 `new ScopeGatedToolPort(createPolicyWrapperForAgent(...), scopeAuthorizationGate)`）。

- 它用 `describeToolOperation(toolName, argumentsJson)` 把工具映射成 `OperationDescriptor`（`scope-authorization-gate.ts`）。没有显式映射的工具 `default: return null` ⇒ 不建预留直接进内层（注释 GOV-02c：未注册/禁用由注册表层 fail-closed）。`sense_*` 与 `registerArtifactManifest` 等本地状态登记工具都走 `null` 分支，避免状态目录本地记录误占用项目文件路径授权。
- **只读操作不建预留**（代码注释 2026-10-02 实测修复：预留指纹不含 Agent 身份，两个不同任务并发读同一文件时第二个曾被误判 `auth-scope-replay-rejected`）：`READ_ONLY_OPERATION_KINDS` 与 `SCOPE_EXEMPT_OPERATION_KINDS`（如无路径目标的 `process-query`）直接转发内层，但仍遵守内层权限裁决。
- 非只读范围操作走 `reserveForExecution` 原子预留。预留失败返回结构化 `errorCode`（映射表）：
  - `reserved-in-flight` → `operation-already-in-flight`；
  - `replay-rejected` → `auth-scope-replay-rejected`（一次性授权已被用过，重放拒绝）；
  - `requires-reconciliation` → `operation-settlement-unknown`（上次结果不确定）；
  - `awaiting-user-authorization` → `auth-scope-awaiting-user-authorization`。
- **结算与授权恢复**：内层抛异常时标记 `unknown` 结算并 rethrow（防预留永久卡在 in-flight）；内层返回 `kind: "success"` 结算为 `settled`（此后同逻辑操作视为重放）；失败且工具自报「确定未进入副作用通道」（`SideEffectNoneError` 或前置拒绝类错误码集合 `isExecutionRefusalErrorCode`）时，恢复本次消费的授权记录使重跑不必再次要求用户批准。
- 范围判定依据 `scope-resolution.ts`：项目内相对/可解析真实路径判为项目内 S1（或项目内受控安装子类 S5 分支）、安装类 S5-installation、外部软件控制 S6、远端发布/备份删除 S7 特殊流程；目标路径动态/通配/无法真实路径解析归 **S4-unknown**（未验证范围在协同模式需人工裁决，`deny` 优先）。项目多路径（13.5）与 FolderGrant 扩展根都在 `WorkspaceBoundary` 层做真实路径校验。

## 3. `PolicyWrapper` 内部步骤细化

### 3.1 工作窗、别名与注册检查

- 取消与工作窗在 `try` 块**外**先执行：取消返回 `provider-cancelled`（`sideEffectStatus: "none"`）；工作窗拒绝返回 `errorCode: "tool-permission-denied"`（不抛栈）。
- **别名解析（`META-TOOL-01`）**：`registry.resolveAlias?.(toolName) ?? toolName` 在链最前把别名解析成**代表元（canonicalName）**。此后注册校验、Worker 子集检查、权限裁决、审计和实际执行全部以代表元名为准——别名本身不产生 Descriptor、不进描述面，审计也只记代表元。
- `assertRegistered`：未在 `ToolRegistry` 注册直接 `tool-not-found`（audit 记 `deny`）。
- `assertWithinWorkerSubset`：`workerAllowedToolNames !== null` 且集合不含该工具 → `tool-permission-denied`（Worker 子集硬边界；非 Worker 的 Devolve/次级调用视配置为 `null` 不限子集，但注册表与权限引擎仍在）。

### 3.2 安装门禁的两道分类边界

在权限 `decide` **之前**，先看 `operationClassifier.classifyOperation({ toolName, mutationKind })`（`LocalSensitiveOperationClassifier`）：

- 只有 `operationClass` 属于以下三类才调 `installationGate.assertInstallationAllowed`：
  1. `"system-level"`；
  2. `"unknown"`（未知副作用分类 **fail-closed 按安装尝试拦**，这就是新工具必须登记进 `TOOL_NAME_CLASS` 的原因——否则新本地工具会被当未知命令卡安装门禁）；
  3. `"process-execution"` 且 `toolName !== "processExecution"`（注意：`processExecution` 本体被显式豁免安装门禁，因为它本身就是受控沙箱执行，由环境登记表 + 权限能力 `process.execute-sandboxed` 把关；`local-sensitive-operation-classifier` 文件头对这条语义归正有专门注释）。
- `installationGate` 未装配（null/undefined）时不走这道外层门，但内层权限能力 `dependency.install-*` / `system.modify` 与沙箱环境门禁仍在。

## 4. `ConfigurablePermissionPolicyEngine.decide` 内部流程

生产 worker 端口 `useConfigurablePermissionProfileEngine: true`，且每次执行前通过 `resolveEffectivePermissionProfileReferenceNow()` 重新解析当前有效权限引用（**会话覆盖 > 项目覆盖 > 当前全局选择**），不是用任务启动时的旧快照。

`decide` 逐步执行（源码逐行核实）：

1. **未映射拒绝**：`!catalog.isToolMapped(toolName)` → `{ decision: "deny" }`。
2. **读权限组快照**：`profileStore.readProfile(profileReference)`。
3. **基础能力决定** `evaluateToolDecision`：
   - `catalog.evaluateToolPermission`：先取本次调用的能力 ID 集合（参数 `action` 在逐 action 映射表里有专门登记则用专门映射，否则回退整工具映射），对 `capabilityDecisions` 查各能力值（缺键写死 `?? "deny"`），任一 `deny` → `deny`、无 `deny` 有 `ask` → `ask`、全 `allow` → `allow`；
   - 若 `mapped === "deny"` → `evaluateToolDecision` 直接返回 `deny`（能力 `deny` 上限不可放宽）；否则用 `profile.toolDecisions?.[toolName] ?? mapped`（显式工具决定可在非 deny 上限内给 allow/ask/deny）。
4. **参数授权规则叠加**：读取持久化参数授权配置（`parameterAuthorizationProvider` 每次读设置；读失败返回 `null` 回退基线），评估命中的参数规则：`evaluateParameterAuthorizationForCall` 若命中参数规则（`source === "parameter-rule"`），规则决定覆盖第 3 步基线；否则用基线。
5. **最终三态**：
   - `deny` → 直接返回 `{ decision: "deny" }`；
   - `allow` → 直接返回 `{ decision: "allow" }`；
   - `ask` → 查内存 `this.authorizations` 中的**会话参数授权**：
     - 键：`toolName + ":" + hashArguments(argumentsJson)`，其中 `hashArguments` 用 `hashToolArguments`（内部对 JSON 对象**递归按键排序**做规范化序列化再哈希，所以对象键顺序不同但语义等价的参数哈希一致）；
     - 记录必须存在，且 `expiresAtUnixSeconds > now`（默认 TTL `600` 秒 = 10 分钟），且 `profileReference` 类型/ID 匹配、内置/自定义不混用；
     - `profileRevision` 必须等于当前 `profile.revision`、`catalogVersion` 必须等于当前文档 `catalogVersion`、`parameterAuthorizationRevision` 必须等于当前配置修订号、`argumentHash` 必须等于本次参数哈希；
     - 任一不符即删除记录返回 `ask`；全部匹配返回 `allow`。
- `PolicyWrapper` 拿到 `ask` 后抛 `DomainError("permission-ask-pending")` 转成工具错误结果（对 ScopeGatedToolPort 而言带 `isExecutionRefusalErrorCode` 归属的拒绝释放预留）；用户 `allow-once` 裁决会调门面 `grantSessionAuthorization`（往上述 map 写一条精确参数授权）并下发 `unblock`（见 [权限与审批操作指南](../how-to/permissions-and-approvals.md)）。

### 4.1 回退 `PermissionDecider` 路径（仍在用于 Ponder 等端口）

当 `useConfigurablePermissionProfileEngine: false`（如 `ponderReadonlyToolingFactory` 构造的端口）或 profile 引用为 null 时，走 `this.options.permissionDecider.decide({ toolName, category, argumentsJson }, now)`。

`permissionDecider` 在 `application-runtime.ts` 由 `PermissionDecider(modeMachine, sessionManager, isPonderReadonlyAllowed)` 构造，第三个参数回调执行 `localToolPolicyEngine.assertPonderToolExecutionAllowed(decisionInput)`。`PermissionPolicy.evaluate` 逻辑：
- `ponder` 模式：`isPonderReadonlyAllowed` 为 true 才 `allow`，否则 `deny`（**不是** Ponder 全 deny，而是本地白名单 + `LocalToolPolicyEngine` 双检）；
- `devolve` 模式：`allow`（但前置注册表、Worker 子集、范围与执行器内部强制门禁仍生效）；
- `assist` 模式：`readonly` → `allow`，`restricted` → 会话授权有效则 `allow` 否则 `ask`，`forbidden` → `deny`。旧 `SessionAuthorizationManager` 默认 TTL 为 `ASSIST_SESSION_AUTHORIZATION_TTL_MINUTES = 10` 分钟。

## 5. 不可放宽的内部强制层（不进权限目录、不可被 allow 绕过）

权限目录头注释与 AR-07 守卫测试明确规定：**内部强制层不进入可配置权限目录、不生成设置项、不向模型披露内部规则清单**。它们在工具实际执行器内部生效，即使 `devolve` 全 `allow` 或会话授权已批也不能放宽：

1. **工作区与路径真实身份**：`WorkspaceBoundary.resolveWithinWorkspace`（拒绝 `..` 逃逸与跨平台盘符/UNC 前缀混用、`assertNoSymlinkEscape` 用最近存在祖先 realpath 校验符号链接）；`ProtectedStoragePolicy.assertGenericToolAccessAllowed`（拒绝访问保管库/状态保护分区，含符号链接别名真实路径比对）。普通工具默认工作区根包含项目的**所有**文件夹根 + 有效 FolderGrant 扩展根（`additionalRootsProvider` 每次读撤销/过期状态）。
2. **敏感内容与 DLP（分两种模式）**：
   - **SENSITIVE-VIEW-01 打码保险库（生产 `application-runtime.ts` 默认装配 `SensitivePlaceholderVault`）**：`readFile` 原文视图在装配保险库时先 `evaluateSensitiveRead`：
     - 命中路径级敏感（如 `.env`）：整文件原文存进内存保险库，模型收到整文件占位符 `[[SECRET:file:<category>:1]]` 和「敏感文件已打码」提示；
     - 内容 DLP 命中：用 `maskSensitiveTextWithPlaceholders` 把敏感片段替换为占位符返回，原文片段存内存保险库；
     - `scan-incomplete` / `scan-error`（没扫完或扫描器报错）：按保险侧打码为 `[[SECRET:unscanned:1]]`，**不把未判定原文放进模型**。
     原文只在进程内存里，用户在界面聚焦时需向门面申请 `issueFocusToken`（一次性、带 TTL 的聚焦凭证，默认 TTL 配置见 `SensitivePlaceholderVault` 常量 `DEFAULT_FOCUS_TOKEN_TTL_MILLISECONDS`）再调 `revealSensitiveText` / `revealWithFocusToken` 才能看原文；失焦/超时回退占位符。
   - **未装配保险库或严格端口**（例如 `context recall` 某些严格路径、`proposeGoal` 严格门禁或二期 `file-watch` 内容读取端口）：执行 `assertSensitiveContentReadAllowed`，四态 DLP 只有 `clean` 才放行，`sensitive`/`incomplete`/`error` 一律抛 `sensitive-content-read-denied`（路径敏感也拒）。缩略档 `readFile` `view: summary/outline` 因预览同样泄露信息，对路径敏感目标**始终 fail-closed 拒绝**。
   - 所以旧文档写的「`.env` 内容一律抛错拒绝」在生产默认读文件端口上准确说法是：**原始秘密绝不进入模型上下文**（生产走占位符打码，严格端口/无保险库走直接拒绝）；旧文档的「用户会话授权可以放宽敏感禁读」则是错的，两者都不能靠权限组放宽绕过。
3. **反自指读取抑制与编辑意图守卫**：`readFile` 读前 `assertNotAlreadyRead`（同 `agentInstanceId + taskExecutionId + 资源 + 视图参数哈希` 在默认时间锁窗口内重复读未变化文件抛 `resource-already-read` 并返回带 `readReceiptId` 的 JSON 回执；窗口默认 **`UNCHANGED_READ_SUPPRESSION_WINDOW_MILLISECONDS = 30_000`（30 秒）**（`read-suppression-ledger.ts` 常量，可通过 `unchangedReadSuppressionWindowMilliseconds` 注入覆盖；`application-runtime` 未覆盖时用默认 30 秒））；读后登记内容指纹基线供 `agentEditIntentGuard` 检测人工并行改动（`stale-human-change`）。
4. **破坏性工具自动备份（T06 / ADR-0009）**：`ToolRegistry.register` 拒绝未声明 `backupPolicy: "automatic-preimage"` 的破坏性 `mutationKind`（`delete-resource`/`delete-content`/`overwrite`/`replace`/`truncate`；唯一例外 `delete-protected-backup` 必须配 `protected-vault-deletion` 与专用 `authorizationPolicy: "backup-deletion"`）。执行前把目标完整 pre-image 写入 `backup-vault` 受保护区并落 manifest，变更前复检目标指纹（TOCTOU 变了就中止重来）。`backupVault` 受控读/恢复，`deleteBackup` 是独立特权删除（协同模式警告+逐次用户授权，放权不提示但写不可删除高优先级审计，思索禁止）。
5. **受控沙箱进程执行**：`processExecution` 后端无隔离能力时抛 `execution-backend-unsupported`，不降级宿主 shell；环境登记表校验 `executableIdentifier` 白名单、`workingDirectory` 项目相对且在允许前缀内、网络策略默认禁、资源限额取自环境策略；输出过敏感流扫描（`execution-output-scan-blocked` 拦截未证 clean 的输出释放）。ownership（项目/mission/task/attempt/agent 身份）由 harness 注入，模型参数不能自报（`processExecution` `start` 会校验 `ownership.agentInstanceIdentifier === requestingAgentInstanceIdentifier`）。

## 6. 权限组修改与范围门禁的关系（`scope-resolution` 与参数授权）

- 权限组（`profile`）控制的是**可配置能力的 allow/ask/deny** 与工具级收紧；它不能关闭第 5 节的强制层。
- `PolicyWrapper` 的 `protectedStoragePolicy` 是必填构造选项（普通工具执行前强制检查），`sensitiveContentAccessPolicy` 在生产标记 `requireSensitiveContentPolicy: true`（缺失即拒绝读取而不是回退放行）。
- 权限组内的 `project.create`/`project.modify`/`project.destructive-mutate` 等决定文件写类工具（`writeFileTemporary`/`createProjectFile`/`replaceFileContent`）能否过 PolicyWrapper，但写文件前还会过 `ScopeGatedToolPort` 范围预留与破坏性 pre-image 备份——这三层各管一件事，缺一不可，也不互相替代。
