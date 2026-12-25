# SDK API 面参考

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

## 1. 包入口与模块边界（核实 `package.json`）

- 包名 `astarray`，版本 `0.1.0`，`type: "module"`（ESM），Node 引擎 `>=20`。
- 唯一公开子路径导出 `exports["."]`：
  - 类型：`./dist/public-sdk.d.ts`
  - 运行入口：`./dist/public-sdk.js`
- `main` 字段为 `null`（无 CommonJS 入口）；`files` 只有 `["dist", "README.md", "LICENSE"]`（注意 `README.en.md` 不在 `files` 内）。
- `bin`：`{ "astarray": "dist/cli.js" }`。
- 运行期外部依赖：`commander`、`ink`、`react`、`zod`（`dependencies`）。虽然声明了 `ink`/`react`，公开构建的 `dist/cli.js` 未发布 TUI 模块（裸跑提示不含 TUI 退出码 2，`gui` 也不含 Web GUI）。

### 1.1 从包入口 `"astarray"` 能拿到什么（构建产物实测）

对 `dist/public-sdk.js` 运行时导入实测：**共 485 个运行时导出符号**（另有大量 `export type` 类型导出）。在源码 `packages/core/src/public-sdk.ts` 里所有 `export` 名称（含类型重导出）超过 1000 个。因此：

- **能**从 `"astarray"` 导入的主要类与工厂（实测在运行时导出列表中）：
  - 门面与错误：`AstarrayApplicationFacade`、`PublicApplicationError`；
  - Provider：`ProviderRuntimeRegistry`、`createOpenAiCompatibleProviderRegistration`、`createAnthropicMessagesProviderRegistration`、`createGeminiInteractionsProviderRegistration`、`AnthropicMessagesRuntime`、`GeminiInteractionsRuntime`（均已实测 `in exports` 为 true）。注意 `OpenAiCompatibleRuntime` **没有**从包根导出（`in exports` 实测为 false，用 `createOpenAiCompatibleProviderRegistration` 注册即可）；常量 `OPENAI_COMPATIBLE_PROVIDER_ID`、`OPENAI_COMPATIBLE_PROTOCOL` 也已实测导出；
  - 存储与领域类：`RunHistoryStore`、`SensitivePlaceholderVault`、`CompletionReceiptStore`、`CompletionVerdictStore`、`FolderGrantStore`、`DiagnosticClusterService` 等（均已实测在导出列表；`PermissionProfileStore` **不在**包根导出，用门面权限组方法操作权限组）；
  - 纯计划函数：`planAutoRecallInjection`（源码 `public-sdk.ts` re-export 核实）；
  - 常量：如 `ASTARRAY_SDK_VERSION`、`OPENAI_COMPATIBLE_PROVIDER_ID` / `OPENAI_COMPATIBLE_PROTOCOL`、`ANTHROPIC_MESSAGES_PROVIDER_ID`、`GEMINI_INTERACTIONS_PROVIDER_ID` 等。
- **不在**包入口导出（实测核实）：
  - **`createApplicationRuntime`**（`"createApplicationRuntime" in exports === false`）：它是内部装配函数，源码位于 `packages/core/src/application/application-runtime.ts`。本仓宿主/测试源码直接 import 该路径可用，但作为已发布 npm 包 `exports` 只暴露 `"."` 子路径，深路径导入会受 Node `exports` 封装限制。这点在做源码内集成（同仓脚本/测试）与外部 npm 包集成时要区分。
  - **感知源适配器类与工厂**（`SenseSourceManager` 之外的 `Sense*` 实现细节）：包入口**已**导出 `SenseSourceManager` **类型**（`export type`，2026-12-25 `8da5a282` 起），且 `AstarrayApplicationFacade` 已有公开只读访问器 `facade.sense: SenseSourceManager`；但三种适配器工厂（command/file-watch/http-poll 的 `create*SenseSourceAdapter`）与 `createApplicationRuntime` 仍**不**从包根导出。门面 `create` 选项不转发 `senseHttpFetcher` / `senseFileWatchSources` 等底层选项——宿主拿到 `facade.sense` 后直接调 `registerCommandSource` / `registerFileWatchSource` / `registerHttpPollSource` 注册源。感知源的宿主编程入口见 [感知源使用指南](../how-to/sense-sources.md)。

> 精确做法：要确认某个符号是否在 `"astarray"` 包里导出，可查 `packages/core/src/public-sdk.ts` 的 `export` 列表或直接 `import * as sdk from "astarray"; console.log("SymbolName" in sdk)`（注意 `type` 接口只在 TS 编译期存在，运行期 `"..." in sdk` 为 `false` 是正常的）。

## 2. `AstarrayApplicationFacade.create(options)` 与生命周期

唯一推荐创建入口：`await AstarrayApplicationFacade.create(options: PublicApplicationOptions)`。下面字段均来自 `PublicApplicationOptions` 接口源码。

### 2.1 核心必填与运行配置选项

| 选项 | 类型 / 默认 | 说明 |
|---|---|---|
| `stateDirectory` | `string`（**必填**） | 状态根目录（任务、个体存档、设置、备份库、恢复数据的根） |
| `mode` | `"ponder" \| "assist" \| "devolve"`（**必填**） | 初始模式（驱动控制器 `ModeMachine` 与初始权限 profile 默认引用） |
| `runtime` | `"mock" \| "provider"`（默认 `"mock"`） | 运行时种类：`provider` 需要配 `providerRuntimeRegistry` 与 `provider`（或 `modelConfigurations`） |
| `provider` | `PublicProviderConfiguration` | 默认 Provider 配置（见 2.2） |
| `modelConfigurations` | 数组 | 多模型/多账户配置（带 `configurationId` 区分账户） |
| `providerRuntimeRegistry` | `ProviderRuntimeRegistry` | 已注册协议运行时实现的注册表 |
| `workspaceRootPath` | `string` | 工具工作区根与产物对账根；未传时内部多处回退 `process.cwd()`，嵌入方应显式传 |
| `projectIdentifier` | `string` | 项目标识；未传时运行时常回退 `"workspace"`（注册项目根回退逻辑见 `application-runtime.ts`） |
| `projectWorkspaceRootsProvider` | `(projectIdentifier) => Promise<string[]>` | 多文件夹项目的全部工作区根解析端口（项目所有文件夹都作边界根） |
| `concurrency` | `number`（默认 `1`，门面装配默认 `options.concurrency ?? 1`） | 并发槽上限配置；CLI `run` 走 `runConfigSchema`（`concurrency` 默认 `4`） |
| `failureThreshold` | `number`（默认 `1` 于门面装配；`runConfigSchema` 默认 `3`） | 连续工具失败阈值（注意 ENOENT 类 `path-not-found` 不计入） |
| `maximumLoopIterations` | `number`（默认 `8`） | 工具循环最大迭代数（`public-sdk` 传给运行时 `maxLoopIterations`） |
| `maxLoopIterations` | — | **不存在于** `PublicApplicationOptions`！选项名是 `maximumLoopIterations`（内部 `ApplicationRuntimeOptions` 才叫 `maxLoopIterations`） |

### 2.2 `PublicProviderConfiguration` 字段

源码逐字段核对：

| 字段 | 类型 | 说明 |
|---|---|---|
| `providerId` | `string`（必填） | 协议运行时 ID：内置三个分别为 `"openai-compatible"`、`"anthropic-messages"`、`"gemini-interactions"`（对应常量 `OPENAI_COMPATIBLE_PROVIDER_ID` 等） |
| `modelIdentifier` | `string`（必填） | 模型标识 |
| `configurationId` | `string?` | 多账户/多配置唯一标识；缺省回退按 `(providerId, modelIdentifier)` 匹配 |
| `allowedModelIdentifiers` | `string[]`（必填） | 允许模型白名单；模型不在列表内报 `ProviderConfigurationError` `model-not-allowed` |
| `requiredCapabilities` | `ProviderRuntimeCapability[]?` | 需要的能力（常见 `"streaming"`、`"tool-calling"`），不满足报 `capability-unavailable` |
| `baseUrl` | `string \| null?` | 端点。`openai-compatible` 与 `anthropic-messages` 当**完整 POST URL** 逐字用；`gemini-interactions` 由运行时拼模型流式路径 |
| `protectedCredentialReferenceId` | `string \| null?` | 受保护凭据引用 ID（由 `protectedCredentialStore` 读取 key） |
| `requestTimeoutMilliseconds` | `number?` | 单次请求超时毫秒（默认 `30000`） |
| `maxOutputTokens` | `number?` | 单次输出 token 上限 |
| `isEndpointFromCredential` | `boolean?` | 标记 `baseUrl` 取自凭据（`true`）还是显式参数（`false`）的诊断来源位 |

### 2.3 审批、沙箱、反馈、模式与实验选项

| 选项 | 类型 / 说明（代码核实） |
|---|---|
| `onPermissionAsk` / `onPermissionAskWithIdentity` | 权限询问回调端口（后者带绝对主体/请求锚点身份）；CLI `run` 用后者把询问登记进请求库再裁决 |
| `installationUserPort` / `isInstallationGateOnInterface` | 安装询问交互端口 / 是否由界面承载安装门禁；两者缺位时安装 fail-closed，不自动批准 |
| `backupDeletionControlPort` | 受控备份删除交互授权端口（缺省 null，不自动批准删除备份） |
| `authenticatedUserId` | 认证用户标识；权限组/提升/放宽控制面方法要求认证主体，缺失抛 `authenticated-user-required` |
| `mainAgentInstanceId` | 主 Agent 实例标识（可选；未传时内部派生） |
| `sandboxExecutionBackend` | `SandboxExecutionBackend \| null`：受控进程执行隔离后端端口。缺省为 `null` ⇒ `processExecution` 一律 `execution-backend-unsupported`，**不降级宿主直执** |
| `isSandboxBackendAutoDetected` | 默认 `false`（CLI 在 `--sandbox-weak` 等明确分支或产品探测处显式开）：开启时自动探测沙箱后端。`sandboxApplicationRootPath` 指定含沙箱辅助程序的根 |
| `isSandboxWeakIsolationEnabled` / `isSandboxWeakIsolationForced` | 弱隔离开关（写受限、读不设防，默认 false fail-closed） |
| `executionEnvironmentRegistrations` | `RegisterExecutionEnvironmentInput[]`：**门面 `create` 在 `createApplicationRuntime` 之后**逐个调用 `runtime.executionEnvironmentRegistry.register(...)` 登记。没登记任何环境时进程执行环境查找必失败 |
| `useFeedbackProcess` | 默认 `runtime === "provider"`（provider 用独立进程，mock 用进程内 noop）。非默认覆盖由该布尔决定 |
| `isConversationMode` | 对话模式：无工具调用、无产物时不强制完成控制事件（与 CLI `--conversation` 对应） |
| `mainAgentCompletionReportPolicy` | `"proactive" \| "index-only"`：**默认 `proactive`（B 闭环模式）**——子任务组全终态唤醒主 Agent 汇总一次；`"index-only"`（A）只写报告索引（`ProductBehaviourContract` 13.8 与 `application-runtime.ts` 核实） |
| `isModelTaskPlanningEnabled` | 模型任务分解开关（默认关；开启后规划器产出多节点，失败有显式降级单节点路径） |
| `isGoalModeEnforcementEnabled` / `isGoalCompletionRequired` | 目标门禁强制 / 完成耦合（默认关/只观察） |
| `missionToolCallBudget` | 任务级工具调用预算（`null`/数字） |
| `streamOutput` | `(missionIdentifier: string \| null, text: string) => void` 流式文本回调 |
| `isPerformanceCollectionEnabled` / `isDiagnosticCollectionEnabled` / `isDiagnosticClusteringEnabled` | 性能/诊断/聚类采集开关（前两个默认 `false`，事件控制 `isEventControlEnabled` 默认 `true`） |
| `isSandboxBackendAutoDetected` 相关 / `isWorkWindowResumeMonitorEnabled` / `isWorkWindowAutoResumeEnabled` / `startupRecoveryPolicy` / `isStartupRecoveryOnBootEnabled` | 工作窗监控、启动恢复策略与启动恢复钩子 |
| `webSearchApiKeyResolver` | 宿主解析自定义搜索 API Key 的端口（核心不直接读 GUI 凭据库） |
| `onMissionPrepared` | 任务创建后、首次 provider 请求前的装配钩子（测试播种映射/上下文包用） |
| `gitIntegration` | `{ repositoryPath: string; targetBranchName: string }`，不传则 Git 集成方法抛 `git-integration-disabled` |
| `toolDocumentationRegistry` | 公开工具用法登记（G4 工具说明注入器数据源） |

注意：CLI `run` 内部建门面时显式传了 `isModelTaskPlanningEnabled: options.isModelTaskPlanningEnabled === true` 等参数；`toolSurfaceMode`（`"full" | "indexed"`）**只在内部 `ApplicationRuntimeOptions`**，不在 `PublicApplicationOptions`（见 [工具系统解释](../explanation/tools-and-index.md)）。

### 2.4 创建后的标准生命周期

```ts
import { AstarrayApplicationFacade } from "astarray";

const app = await AstarrayApplicationFacade.create({
  stateDirectory: "/abs/path/to/state",
  workspaceRootPath: "/abs/path/to/project",
  projectIdentifier: "project-a",
  mode: "assist",
  runtime: "mock",
});

// createSession 模式必须与门面当前模式一致，否则抛 PublicApplicationError("mode-mismatch")；重复 ID 抛 "session-already-exists"
app.createSession({ sessionId: "s-1", mode: "assist" });

const sub = app.subscribe((event) => {
  // 事件含 revision 与 idempotencyId（可用于去重）；事件是状态通知，不是渲染契约
  console.log(event);
});

try {
  await app.submitTask({
    sessionId: "s-1",
    taskIdentifier: "t-1",
    prompt: "一个明确任务",
    // 可选：projectIdentifier、workspaceRootPath、targetAgentInstanceIdentifier、idempotencyKey 等（以签名类型为准）
  });
} finally {
  sub.unsubscribe();
  await app.shutdown();
}
```

- 幂等：`submitTask` 支持 `(sessionId, idempotencyKey)` 绑定规范化参数哈希；同键同参复用已受理结果（跨重启持久化 `idempotency-ledger`），**同键异参拒绝**（错误含 `idempotency-key-conflict` 语义）。默认幂等账目损坏时 fail-closed（`idempotency-ledger-corrupted`），除非显式传 `allowCorruptedIdempotencyLedger: true`。
- `shutdown()` 幂等（内部 `isClosedFlag`）：停监控与定时器、flush 卸载原始请求记录接收方、等待在途 poll、清会话状态与监听器，最后 `await this.runtime.shutdown()`（runtime 再停感知定时器、触发器调度器、controller 收敛、supervisor 停反馈子进程、后台派生写有界 drain）。对关闭后的门面调业务方法抛 `application-closed`。

## 3. 门面核心方法分组速查（均核实存在于原型）

`AstarrayApplicationFacade.prototype` 上实测有 **323 个方法名**（含内部 `create*Facet` 分区工厂与公共委托）。日常宿主应优先用**公开业务方法 / 命名分区入口**（`app.mission.*`、`app.goal.*`、`app.summary.*`、`app.permission.*` 等命名 getter 对应 facet），而不是依赖内部 `create*Facet` 方法。按用途列出已核实的方法名（参数签名以 `dist/public-sdk.d.ts` 或 `public-sdk.ts` 为准）：

| 域 | 常用公开方法 / 分区入口 |
|---|---|
| 会话与模式 | `createSession`、`openSession`、`listSessions`、`transitionMode`、`requireSession`、`shutdown`、`isClosed` |
| 对话与任务提交 | `handleUserMessage`、`submitTask`、`submitConversationTurn`、`runOneMainAgentTurn`、`runMainAgentTurnInBackground`、`abortMainAgentTurn`、`cancelMission`、`cancelTask`、`transitionMode` |
| 任务与 mission 查询/变更 | `queryTask`、`queryMission`、`queryMissionStatus`、`queryMissionRawStatus`、`queryMissionTaskSequence`、`queryMissionHistory`、`queryArtifacts`、`queryMissionArtifacts`、`getActiveMissionIds`、`sendMissionInstruction`、`dispatchMissionTask`、`injectMissionTask`、`reviseMissionTask`、`rewireMissionTaskDependencies`、`reconcileMissionTask`、`removeMissionTask` |
| 分区属性（SDK 子门面入口） | `mission`、`goal`、`permission`、`context`、`summary`、`settings`、`ops`、`guidance`、`verification`、`accuracy`、`crossProject`、`preservation`、`goal`（`PublicApplicationService` 接口也有对应签名） |
| 权限组与授权 | `listPermissionProfiles`、`readPermissionProfile`、`listPermissionCapabilities`、`listPermissionToolOverview`、`createPermissionProfile`、`updatePermissionCapabilityDecision`、`updatePermissionToolDecision`、`renamePermissionProfile`、`resetPermissionProfile`、`exportPermissionProfile`、`importPermissionProfile`、`deletePermissionProfile`、`switchPermissionProfile`、`getCurrentPermissionProfileReference`、`grantSessionAuthorization`、`previewScopedPermissionChange`、`confirmScopedPermissionChange`、`queryScopedSettings` |
| 会话提升与权限询问 | `createSessionElevation`、`revokeSessionElevation`、`querySessionElevations`、`listPendingPermissionAskRequests`、`decidePermissionAskRequest`、`registerPermissionAskRequest`、`configurePermissionAskAdjudication` |
| 文件夹与跨项目 | `issueFolderGrant`、`listFolderGrants`、`evaluateFolderGrant`、`revokeFolderGrant`、`evaluateOperationScope`、`grantScopeAuthorization`、`grantScopeAuthorizationForToolCall`、`queryScopeAuthorizations`、`listRegisteredProjectRoots`、`listCrossProjectAuthorizations`、`listCrossProjectCopyReceipts`、`readCrossProjectResource`、`importCrossProjectResource`、`sendCrossProjectMessage` |
| 安装与备份 | `listPendingInstallationInquiries`、`answerInstallationInquiry`、`decideInstallationAllowOnce`、`executeApprovedEnvironmentInstallation`、`executeTieredAuthorization` |
| Agent 身份/树/模型绑定/技能 | `listAgentProfiles`、`getAgentProfile`、`listAgentMemoryOwners`、`registerAgentProfile`、`createSecondaryAgentDirect`、`removeAgentDirect`、`setAgentModelBinding`、`clearAgentModelBinding`、`queryAgentModelBindings`、`queryAgentModelCandidates`、`listSkillCatalog`、`listAgentEnabledSkills`、`setAgentEnabledSkills`、`sendAgentMessage` |
| 目标模式（goal） | `proposeGoalContract`、`confirmGoalContract`、`activateGoalMode`、`getGoalModeActivation`、`describeGoalStatus`、`createGoalContract`、`bindMissionToGoal`、`unbindMissionFromGoal`、`deactivateGoal`、`closeGoalExperiment`、`invalidateGoalEvidence`、`replanGoal`、`recomputeGoalPotential`、`appointIndependentReview`、`recordIndependentVerdict` |
| 模型切换与实验 | `queryExperimentCatalog`、`updateExperimentSettings({ enabledExperimentIdentifiers, expectedRevision })`（校验未知/未接线实验并 CAS revision）、`updateWorkWindowConfig`、`queryWorkWindowConfig` |
| 运行历史/摘要/记忆 | `queryMissionHistory`、`queryToolFailureTokenTraces`、`getSharedRunHistoryStore`、`listSummarySources`、`summarizeArchivedMission`、`publishSummarySource`、`readSummaryView`、`expandSummarySectionView`、`publishReportSummarySourceFromArchive`、`produceLongRunReport`、`runLongRunReportSweep` |
| 上下文与工具帮助/诊断 | `updateContextBudget`、`queryContextSettings`、`updateScopedContextBudget`、`requestToolHelp`、`getRuntimeDiagnostics()`、`getMetricsSnapshot()`、`getWebSearchSettings`、`updateWebSearchSettings` |
| 受控进程与恢复/保全 | `queryProcessExecution`、`queryProcessExecutionOutput`、`cancelProcessExecution`、`inspectRecoveryMission`、`resumeRecoveredMission`、`queryRecoveryOverview`、`runStartupRecoveryNow`、`queryStartupRecoveryState`、`listLocalPreservationPoints`、`readLocalPreservationPoint`、`verifyLocalPreservationIntegrity`、`restoreLocalPreservationPoint`、`relocateProjectRegistration` |
| 诊断聚类/模糊任务/其他 | `buildDiagnosticClusterSnapshot`、`findRelatedDiagnosticCases`、`getDiagnosticClusteringStatus`、`listPendingClarifications`、`answerClarification`、`listPendingUserPendingItems`、`resolveUserPendingItem`、`listPendingVerifications`、`recordVerificationDecision` |
| 敏感占位符聚焦揭示 | `issueSensitiveFocusToken`、`revealSensitiveText`（配合 `getRuntimeDiagnostics` / `SensitivePlaceholderVault` 使用） |

### 3.1 两个需要特别说明的门面方法

- **`getMetricsSnapshot()` 恒返回 `null`**：门面实现是 `return this.runtime.controller.getMetricsSnapshot()`，而 `MainController.getMetricsSnapshot()` 方法体直接 `return null;`（`main-controller.ts:1660` 代码核实）。README 和旧 `DEVELOPER_GUIDE` 说它能「提供基础指标」**不准确**。要读指标请用门面查询或 CLI `usage overview` / `perf overview` / `context metrics` / `obs perf`。
- **感知源宿主管理没有门面公开访问器**：如上所述，用源码内 `createApplicationRuntime` 的 `runtime.sense`（`SenseSourceManager`）直接管理；`deliverMonitoringAgentTurn({ projectIdentifier, agentInstanceId, prompt, idempotencyKey })` 门面方法本身是公开的（监控/感知 `agent` 渠道回灌最终调用的就是它，内部走专用会话 `monitoring-delivery` 并 `submitTask`）。

## 4. ProviderRuntimeRegistry 与三种注册工厂

```ts
import {
  AstarrayApplicationFacade,
  ProviderRuntimeRegistry,
  createOpenAiCompatibleProviderRegistration,
  createAnthropicMessagesProviderRegistration,
  createGeminiInteractionsProviderRegistration,
} from "astarray";

const registry = new ProviderRuntimeRegistry({
  protectedCredentialStore: {
    doesReferenceExist: async (referenceId) => true,
    readCredential: async (referenceId) => ({
      baseUrl: "https://api.example.com/v1/chat/completions",
      apiKey: "从你自己的密钥库读取的明文（只在此回调内返回）",
    }),
  },
});
registry.register(createOpenAiCompatibleProviderRegistration());
// 按需注册其他协议：registry.register(createAnthropicMessagesProviderRegistration());
// registry.register(createGeminiInteractionsProviderRegistration());
```

关键规则（`provider-runtime-registry.ts` 核实）：
- `register` 同 `providerId` 重复注册抛 `ProviderConfigurationError("provider-already-registered")`。
- `resolveRuntime` 要求 `providerId` 已注册（否则 `runtime-unsupported`）、`protectedCredentialReferenceId` 在凭据存储存在且能读到（否则 `credential-reference-missing`）、`baseUrl` 与 `modelIdentifier` 非空（否则 `provider-config-missing`）、`modelIdentifier` 在 `allowedModelIdentifiers` 内（否则 `model-not-allowed`）、`requiredCapabilities` 全部在注册的 `supportedCapabilities` 内（否则 `capability-unavailable`）。
- `createOpenAiCompatibleProviderRegistration()` 默认常量：`providerId: "openai-compatible"`、`protocol: "openai-compatible"`、`protocolVersion: "chat-completions/stream-tools-2026-09-10"`、`supportedCapabilities: ["streaming", "tool-calling", "cancellation"]`。

## 5. 错误、权限端口与「不做第二套规则」

- 门面校验抛 `PublicApplicationError`；领域运行失败常抛 `DomainError`（见 [错误码表](error-codes.md) 全部分类）。宿主不要把失败吞掉显示成「已完成」，也不要未经授权自动切 Provider 掩盖失败。
- 内部强制门禁（敏感内容扫描、备份 pre-image、工作区真实路径边界、凭据隔离）**不进入权限目录**，不会因为 `devolve` 或自定义 `allow` 而关闭；缺交互端口或身份时不得自动批准安装/删除备份/权限提升。
- 权限、模型选择与完成判定在 core 内实现。宿主只负责：身份认证、呈现交互询问、凭据录入与传输层、调用门面；不要在外层另写一套并行规则。

完整选项字段请以 `packages/core/src/public-sdk-types.ts` 的 `PublicApplicationOptions` 和 `packages/core/src/public-sdk.ts` 方法签名（或构建出的 `dist/public-sdk.d.ts`）为最终准绳。
