# 如何切换内核（运行时 / 协议 / 模型 / 模式）

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

先澄清术语：**源码里没有一个叫「切换内核」的命令**。「内核（kernel）」一词在代码里主要出现在紧急事件仲裁内核（`EventIncidentArbitrator`）、目标模式 K5 内核入口（如 `goal-mode invalidate`）和工具格节点类型 `kernel`（原子核工具）上。日常用户说「切换内核」通常指下面四件事之一，分别对应真实代码入口，不要混用：

1. 切换 **Agent 运行时类型**：`mock` ↔ 真实 `provider`；
2. 切换 **Provider 协议/端点**：OpenAI 兼容 ↔ Anthropic Messages ↔ Gemini Interactions；
3. 切换 **模型或 Provider 账户绑定**（含多账户 `configurationId` 与回退策略）；
4. 切换 **运行模式（内核行为/权限模式）**：`ponder` ↔ `assist` ↔ `devolve`（外加权限组 `profile switch`）。

## 1. 切换运行时类型：`mock` ↔ 真实 Provider

### 1.1 CLI：随 `run` 或会话启动时指定，不能在运行中途热换

CLI 的 `--runtime` **只接受两个字面值**：`mock` 或 `openai-compatible`（其他值报 `RuntimeSelectionError` `runtime-unsupported`，映射退出码 **2**）。

```bash
# mock：进程内假执行器，worker 输出「（mock 执行器）」，不联网、不花额度；useFeedbackProcess=false
ast run "测试任务" --mode assist --runtime mock --json

# provider：真实 Provider 运行时（useFeedbackProcess=true，走独立反馈进程；默认强制完成控制事件）
ast run "真实任务" --mode assist --runtime openai-compatible \
  --provider-model "<model-id>" --provider-credential-reference "<ref-id>" \
  --provider-request-timeout-seconds 120 --json
```

- 因为 CLI `run` 每次执行完就 `shutdown()`，换 `--runtime` 只需下一次命令传不同值即可。
- 运行中的进程**没有**热切换 `runtimeKind` 的门面方法（`ApplicationRuntime.runtimeKind` 为构造期只读事实，用于诊断）。

### 1.2 SDK：`AstarrayApplicationFacade.create` 的 `runtime` 选项

`PublicApplicationOptions.runtime` 取值是 **`"mock" | "provider"`**（默认 `"mock"`，代码 `const runtimeKind = options.runtime ?? "mock"`），**不是** CLI 的 `"openai-compatible"`：

- `runtime: "provider"` 时必须同时给 `providerRuntimeRegistry`（已注册匹配 `providerId` 的运行时实现）与 `provider: PublicProviderConfiguration`（或多账户 `modelConfigurations` 并解析选中）。
- `requireCompletionControlEvent` 在 SDK 装配层设为 `runtimeKind === "provider"`；`useFeedbackProcess` 默认 `runtimeKind === "provider"`（独立反馈进程），可用 `useFeedbackProcess: false` 显式覆盖。
- 要换 `mock` ↔ `provider`：关闭旧门面（`await app.shutdown()`）后用新选项重新 `create`，并确保使用一致 `stateDirectory`（或按需求换新目录）。

## 2. 切换 Provider 协议与端点

### 2.1 CLI 三种协议（以 `runtime-selection.ts` 为准）

```bash
# 1) OpenAI 兼容（--provider-protocol 可省略，默认就是它）
ast run "任务" --mode assist --runtime openai-compatible \
  --provider-protocol openai-compatible \
  --provider-endpoint "<完整 POST URL，例如 .../v1/chat/completions>" \
  --provider-model "<model>" --provider-api-key-env MY_KEY --json

# 2) Anthropic Messages（需端点为完整 messages 路径，运行时不自动补路径）
ast run "任务" --mode assist --runtime openai-compatible \
  --provider-protocol anthropic-messages \
  --provider-endpoint "https://api.anthropic.com/v1/messages" \
  --provider-model "<claude-model>" --provider-api-key-env ANTHROPIC_KEY --json

# 3) Gemini Interactions（协议 runtime 按 Gemini 协议拼模型流式路径）
ast run "任务" --mode assist --runtime openai-compatible \
  --provider-protocol gemini-interactions \
  --provider-endpoint "<Gemini interactions 基础端点>" \
  --provider-model "<gemini-model>" --provider-api-key-env GEMINI_KEY --json
```

端点与凭据解析规则（`runtime-selection.ts` + `provider-runtime-registry.ts`）：
- 给了 `--provider-credential-reference` 且**没给** `--provider-endpoint`：使用凭据条目里的 `baseUrl`（并把 `isEndpointFromCredential` 标 `true`）。两者同时给：**显式 `--provider-endpoint` 优先**。
- 使用 `--provider-credential-reference` 时必须给 `--provider-model`；引用不存在直接报 `provider-credential-not-found`（退出码 2），**不回退**环境变量或 mock。
- 不用凭据引用（环境变量路径）：必须同时给 `--provider-endpoint` 与 `--provider-model`，否则报 `provider-endpoint-missing` / `provider-model-missing`（退出码 2）。API Key 从 `--provider-api-key-env`（默认 `ASTARRAY_PROVIDER_API_KEY`）读。
- `--provider-protocol` 传其他字符串会报 `provider-protocol-unsupported`（不静默回退）。`run --help` 文案只写了 `anthropic-messages` 是过时说明，代码支持上述三种。

### 2.2 `config provider register` 的目录登记 ≠ 切换运行时

很多人以为 `config provider register <provider-id>` 之后 `run` 就会自动用该 provider——**不会**（README 与代码均已核实这点）。`config provider register` 只是往本地 Provider 档案目录写公开元数据（协议名、`--support-level`、能力名、凭据引用 ID），供 `config provider list/show` 与 `doctor --provider` 查看：

- 它的选项里 `--protocol` 说明举例是 `generic-openai-compatible`（档案目录协议名）；它和 `run` 的 `--runtime openai-compatible` 是不同层面的标识。
- `run` 运行时真正用的是 `buildRuntimeSelection`（CLI 内按上面规则挑运行时注册）和显式 `--provider-*` 参数，不会去目录里「挑一个登记过的 provider 自动选中」。切换实际运行参数请直接改 `run` 的参数/凭据引用。

## 3. 切换模型绑定、账户与回退策略（SDK / 运行中模型）

### 3.1 多账户 `configurationId` 与 `modelConfigurations`

`PublicProviderConfiguration` 支持用 `configurationId` 区分同一协议下不同账户/端点/模型：

- `providerId`：协议运行时 ID（三个内置协议常量值分别是 `"openai-compatible"`、`"anthropic-messages"`、`"gemini-interactions"`）。
- `modelIdentifier`：模型标识（必填）。
- `configurationId`：可选账户/配置唯一标识；缺省回退 `(providerId, modelIdentifier)` 旧匹配语义。
- `allowedModelIdentifiers`：**必填字符串数组**，运行时解析模型时若不在列表内抛 `model-not-allowed`。
- `requiredCapabilities`：可选能力要求（如 `["streaming", "tool-calling"]`，注册工厂默认声明支持 `streaming`、`tool-calling`、`cancellation`）；不满足抛 `capability-unavailable`。
- `baseUrl`、`protectedCredentialReferenceId`（由 `protectedCredentialStore` 读取 apiKey）、`requestTimeoutMilliseconds`（默认 30_000ms）、`maxOutputTokens`、`isEndpointFromCredential`（来源标记）。

### 3.2 SDK 按作用域绑定模型（`setAgentModelBinding`）

门面提供模型绑定方法（签名在 `public-sdk.ts` 核实）：

```ts
await app.setAgentModelBinding({
  scope: "agent", // "application" | "project" | "session" | "agent"
  scopeIdentifier: "<对应作用域ID：application 级用对应标识、agent 级传 agentInstanceId>",
  providerId: "openai-compatible",
  modelIdentifier: "<model-id>",
  configurationId: "<可选多账户ID>",
  expectedRevision: 1, // CAS：首次创建/更新以 queryAgentModelBindings 查到的当前 revision 为准
});
```

相关门面方法：`queryAgentModelBindings`、`queryAgentModelCandidates`、`clearAgentModelBinding`。`scope` 类型定义在 `agent-model-binding-store.ts`：`"application" | "project" | "session" | "agent"`。

### 3.3 用途允许列表与四种选择策略（ADR-0026，代码核实四值）

用途（如 `strategic-main`、`project-secondary`、`implementation`、`testing`、`acceptance` 等）可在状态目录保存允许模型列表与策略。四种策略枚举字面量（`model-selection-policy-resolver` 等源码确认）：

| 策略值 | 语义（源码与文档核实） |
|---|---|
| `fixed` | 只试首个候选（固定且锁定时 Agent 不能自行切换；失败即失败） |
| `ordered-fallback` | 按序回退并写 `AGENT_MODEL_SWITCH_V1` 审计（受任务切换预算限制，预算耗尽报 `model-switch-budget-exhausted`） |
| `automatic-within-list` | 在候选允许集内自动选择，不写切换审计 |
| `manual-each-run` | 每次运行由宿主手选后登记（未选手选运行报 `model-selection-blocked`，不自动回落默认 provider） |

安全底线：允许列表耗尽一律 **fail-closed**（`model-selection-blocked` / `model-switch-budget-exhausted`），绝不回落未授权默认 provider；模型切换只在安全检查点发生，不改变 `agentInstanceId`、记忆、任务所有权、工具与权限。

## 4. 切换运行模式（`ponder` / `assist` / `devolve`）

### 4.1 CLI

- 运行 `run` 时用 `--mode ponder | assist | devolve` 指定；不传时 `run` 默认配置为 `assist`（以 `run-config` 为准）。
- CLI **没有**独立的 `mode switch` 子命令给已存在的会话热改模式；会话级的临时放宽权限用 `session elevate`（不改模式机），切换权限组用 `profile switch`（也不改模式机）。

### 4.2 SDK 运行中切模式：`transitionMode(mode)`

门面公开方法（`public-sdk.ts` 核实）：`app.transitionMode(mode)`，内部调用 `controller.transitionMode(mode)` → `ModeMachine.transition(nextMode, "user-request")`。

`ModeMachine`（`core/mode-machine.ts`）完整迁移规则表（源码逐字核对）：

| 当前模式 \ 目标模式 | `ponder` | `assist` | `devolve` |
|---|---|---|---|
| `ponder` | 同模式无操作 | 允许触发器：`user-request`、`tool-requirement` | 允许触发器：`user-request` |
| `assist` | 允许触发器：`user-request`、`degrade`、`completion` | 同模式无操作 | 允许触发器：`user-request`、`permission-requirement`、`complexity` |
| `devolve` | 允许触发器：`user-request`、`degrade`、`completion` | 允许触发器：`user-request`、`degrade` | 同模式无操作 |

所以通过 `app.transitionMode`（固定用 `"user-request"`）**六个跨模式方向都能切**。非法触发器组合报 `invalid-mode-transition`（`DomainError`）。

切模式的生效语义：
- 切换后**所有后续工具调用按新模式重新鉴权**（`PolicyWrapper` 每次执行前解析当前有效权限引用；已开始的原子工具调用可正常结束）。
- 权限组与会话/项目覆盖的关系：最终有效权限组解析顺序是 **会话覆盖 > 项目覆盖 > 当前选择**（`profile switch` 改「当前选择」）；切换 `profile switch` 只改权限组，不改模式机当前 mode。反过来模式从 `assist` 切到 `devolve` 时，如果没有更高优先级的项目/会话覆盖组，能力默认就会按新有效 profile 生效。

### 4.3 `createSession` 的模式一致性校验（易踩坑）

`app.createSession({ sessionId, mode })` 会硬校验 `input.mode === this.runtime.controller.getCurrentMode()`，不一致抛 `PublicApplicationError("mode-mismatch", "会话模式与应用模式不一致: ...")`。所以在切换模式后建新会话时，传的 `mode` 要和刚切完的模式一致。

## 5. 速查决策表

| 你想做的事 | 正确入口 |
|---|---|
| 离线先跑通流程，不花模型钱 | `run --runtime mock` 或 SDK `create({ runtime: "mock" })` |
| 接 OpenAI 兼容模型 | `--runtime openai-compatible --provider-protocol openai-compatible` + 完整端点/凭据 |
| 换成 Anthropic / Gemini 协议模型 | `--provider-protocol anthropic-messages` 或 `gemini-interactions` + 对应格式端点 |
| 给不同项目/会话/Agent 换模型 | SDK `setAgentModelBinding({ scope, ... })` 或配置 `modelConfigurations` + 用途允许列表 |
| 当前会话从协同切到放权 / 收回只读 | SDK `app.transitionMode("devolve")` / `app.transitionMode("ponder")` |
| 只想调整次级 Agent 权限上限，不改模式 | `ast profile switch <reference>`（或自定义组 `profile create`/`set-capability`） |
| 只想给当前会话某段短暂放宽某项能力 | `ast session elevate ...`（用完 `session revoke-elevation` 或随会话关闭失效） |
