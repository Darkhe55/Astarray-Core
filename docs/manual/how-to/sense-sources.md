# 如何使用感知源（Sense Source）

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

感知源让 Agent 能按自己声明的频率、格式与条件订阅外部传感数据，用于「帮我养金鱼」这类长周期看护场景：水箱温度/含氧量传感器接在电脑上，宿主预先把读取它们的脚本/端点登记为源，Agent 只需订阅已注册的源，不能自己写命令或 URL。

## 0. 先弄清入口边界（重要代码事实）

1. **CLI 目前没有 `sense` 子命令**：`astarray --help` 里不包含 `sense_*`；`sense_subscribe` / `sense_adjust` / `sense_close` / `sense_list` 是**模型可调用的 Agent 工具**（不是 CLI 子命令）。
2. **门面 `AstarrayApplicationFacade` 已有公开只读 `facade.sense: SenseSourceManager`**（2026-12-25 `8da5a282` 起），包根 `astarray` 同步 re-export 了 `SenseSourceManager` **类型**（`export type`，运行期无实体）。门面 `create` 选项不转发 `senseHttpFetcher` / `senseFileWatchSources` 等底层装配选项，三种适配器工厂也不从包根导出；因此**两种宿主集成路径**：①经门面 `facade.sense.registerCommandSource/registerFileWatchSource/registerHttpPollSource` 在创建后注册源（推荐）；②做深度装配时直接用 `packages/core/src/application/application-runtime.ts` 导出的 `createApplicationRuntime(options)`（它返回的 `ApplicationRuntime.sense` 就是同一个 `SenseSourceManager` 实例）。
3. **四件套工具对谁可见**：对 L2（次级）与 L3（三级）可用，经 `PolicyWrapper` 走统一权限裁决。Ponder 白名单不含它们且权限组能力全 `deny`；L4 不暴露该描述面。它们也会出现在 `ToolRegistry` 中，但主 Agent 工具预览里被隐藏（`isHiddenFromPreview: true`）。

## 1. 快速集成示例（直接调 `createApplicationRuntime`）

下面是一个用 `file-watch` 源搭起的最小宿主骨架（源码均来自一期/二期实现）：

```ts
import { createApplicationRuntime } from "../packages/core/src/application/application-runtime.js";
// 注：若你的工程以源码包方式引用，路径指向本仓该文件；包根 "astarray" 暂未导出此函数。

const runtime = await createApplicationRuntime({
  stateDirectory: "<你的 stateDirectory 绝对路径>",
  workspaceRootPath: "<项目工作区根绝对路径>",
  projectIdentifier: "<项目ID>",
  mode: "devolve", // devolve 下 process.execute-sandboxed 默认 allow；assist 下命令轮询默认 ask
  concurrency: 1,
  failureThreshold: 3,
  maxLoopIterations: 8,
  useFeedbackProcess: false,
  streamOutput: () => {},
  // command 源要执行沙箱命令，必须提供沙箱后端；也可用 runtime 的 isSandboxBackendAutoDetected: true
  sandboxExecutionBackend: "<宿主 SandboxExecutionBackend，或 auto-detect>",
  executionEnvironmentRegistrations: [
    // 预登记沙箱环境：可执行入口白名单在环境策略里
  ],
  senseHttpFetcher: async (req) => {
    // 「网络出口由宿主裁决」：在这里执行你批准的 HTTP 出站并自行限长
    throw new Error("示例未实现");
  },
});
```

（上面为接口占位骨架，真实可跑示例见下文各源类型的完整字段表。）`createApplicationRuntime` 返回后：
- 通过 `runtime.sense.registerCommandSource(...)` / `registerFileWatchSource(...)` / `registerHttpPollSource(...)` 注册源；
- Agent 在任务里调用 `sense_*` 四件套工具；回合上下文装配（`contextPromptProvider`）自动给订阅者注入 `deliveryMode: "turn"` 的感知块；
- 结束必须 `await runtime.shutdown()`，它会调用 `senseManager.dispose()` 停定时器并关闭所有 `fs.watch` watcher。

## 2. 三种适配器：宿主怎么声明源

所有源的 `sourceId` 都必须匹配正则 `/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/`（字母开头）。同一 `sourceId` 重复注册会抛 `sense-source-duplicate`。

### 2.1 `command` 适配器（周期性本地命令读传感器）

```ts
runtime.sense.registerCommandSource({
  sourceId: "goldfish-temp",
  kind: "command",
  label: "一号缸温度",
  environmentIdentifier: "sensors-env",     // 必须已在 executionEnvironmentRegistry 登记
  executableIdentifier: "read-temp",        // 环境 policy.executableIdentifiers 中的键
  arguments: ["--tank", "tank-1"],          // 宿主固定参数白名单数组（不经 shell 拼接）
  workingDirectory: ".",                    // 项目相对目录，必须在环境 allowedInputProjectRelativePrefixes 内
  timeoutMilliseconds: 10_000,              // 默认 10000，允许 1–60000
  defaultFormatTemplate: "水温 {{value}}°C", // 可选默认模板
  defaultIntervalSeconds: 60,               // 可选默认间隔
});
```

**安全执行链（每次轮询都走）**：
`PolicyWrapper("processExecution")`（裁决 `process.execute-sandboxed` 和 `process.read` 能力）→ `ProcessExecutionController`（检查 `environmentIdentifier` 已登记、`executableIdentifier` 在环境白名单里、`workingDirectory` 在允许范围内、超时上限 ≤180s、启动沙箱后端并扫描输出敏感内容）→ `SandboxExecutionBackend`。

- **无沙箱后端或权限为 `ask`/`deny` 时命令不会启动**：权限 `ask` 或沙箱不可用时，订阅仍然建立（Agent 已表达订阅意图），但 `latestObservation` 为 `null`，`lastError` 写明原因（如 `权限...需要用户裁决` 或 `当前平台没有可用的隔离执行后端`），后续按间隔重试。
- `arguments` 在注册时拷贝并 `Object.freeze`，宿主之后改原数组不影响已登记源。

### 2.2 `file-watch` 适配器（监视项目内文件变更）

```ts
runtime.sense.registerFileWatchSource({
  sourceId: "tank-log",
  kind: "file-watch",
  label: "传感器日志",
  allowedPathPatterns: ["logs/sensor-*.log", "data/readings.json"],
  contentMode: "summary",            // 默认 summary；或 "content" 附带经 DLP 扫描的截断内容
  debounceMs: 200,                   // 默认 200ms（允许 10–30000）
  minEmitIntervalMs: 1_000,          // 默认 1000ms 速率上限（允许 50–600000）
  fallbackPollIntervalMs: 2_000,     // stat 兜底间隔默认 2000ms（允许 100–600000）
});
```

规则（代码核实 `sense-file-watch-adapter.ts`）：
- **Agent 只能给 `path`**：`sense_subscribe` 传 `path: "logs/sensor-1.log"`（项目相对路径）。`path` 不能是绝对路径、不能含 `..` 段，且必须匹配 `allowedPathPatterns`（模式支持段内 `*` 单段匹配和 `**` 跨段任意深度匹配），否则报 `sense-subscription-invalid`。
- **工作区与敏感文件守卫**：订阅时和每次读取都会调用 `resolveGuardedPath`（`WorkspaceBoundary.resolveWithinWorkspace` 含符号链接 realpath 防逃逸 + `ProtectedStoragePolicy` 拒绝访问受保护存储 + `SensitiveContentAccessPolicy.identifySensitiveResource` 拒绝敏感文件）。即使宿主模式写了 `[".env"]`，`.env` 订阅也会因敏感守卫被拒绝（`sense-subscription-invalid`）。
- **观测值默认是变更摘要 JSON**，不是文件全文：

  ```json
  {"path":"logs/sensor-1.log","change":"modified","sizeBytes":128,"mtimeMs":1798194000000}
  ```

  `change` 取值为 `modified`（首次读到已存在文件/修改）/ `created`（原缺失后新建）/ `deleted`（文件缺失）。同一 stat 签名未变时复用上一次 `value` 字符串，保证 `on-change` 不抖动。观测时间戳取文件 `mtimeMs` 对应的 ISO 时间。
- **内容读取（仅 `contentMode: "content"`）**：摘要中额外带 `content` 字段（≤4000 字符），由 `FileWatchAccessPorts.readFileText` 有界读取并执行 `assertSensitiveContentReadAllowed`（四态 DLP 内容扫描，非 `clean` 即抛 `sensitive-content-read-denied`）。命中密钥格式时该次读取失败记入 `lastError`，原文绝不写入订阅存储。
- **事件与兜底**：优先 `fs.watch`（`persistent: false`），同时保留 stat 兜底轮询（覆盖 `fs.watch` 不可用、编辑器原子保存换 inode、订阅时文件尚不存在的情况）；事件先去抖、再按 `minEmitIntervalMs` 限速，防止日志风暴撑爆存储或推送通道。

### 2.3 `http-poll` 适配器（周期性 HTTP 读取）

```ts
runtime.sense.registerHttpPollSource({
  sourceId: "tank-api",
  kind: "http-poll",
  label: "水温云接口",
  url: "http://127.0.0.1:8080/sensor/temperature", // 固定 URL，仅允许 http: 或 https:
  method: "GET",                    // GET / POST / HEAD，默认 GET
  headers: { "accept": "application/json" },      // 固定请求头模板（静态字符串，禁 CR/LF）
  body: undefined,                  // POST 可选固定字符串 body
  timeoutMilliseconds: 10_000,      // 默认 10000，允许 50–60000
  maximumResponseBytes: 65_536,     // 默认 65536（64 KiB），允许 256–262144
});
```

规则（源码核实 `sense-http-poll-adapter.ts`）：
- **Agent 不能传 URL/方法/头**：`http-poll` 的 `normalizeSubscriptionParams` 对任何非空参数直接报 `sense-subscription-invalid`；`sense_subscribe` 参数白名单也直接拒绝 `url`/`method`/`headers` 键。
- **网络出口完全走注入的 `fetcher` 端口**：适配器不 import `node:http`/`https`、不调全局 fetch。通过 `createApplicationRuntime({ senseHttpFetcher })` 或 `SenseSourceManagerOptions.hostFetcher` 注入。未注入时 `registerHttpPollSource` fail-closed 抛 `sense-source-invalid`。
- **生产默认 `hostFetcher`（宿主不传自定义 fetcher 时由 `application-runtime.ts` 装配）**：
  1. 出站前检查当前权限组 `network.read` 能力：**只有 `allow` 才发请求**；`ask`/`deny` 直接报错，零网络包发出。因此 Assist 默认（`network.read` 为 `ask`）下无人值守轮询默认不会发请求（`lastError` 写明 `network.read` / `ask`）；Devolve 默认 `allow` 会发出。
  2. 用注入的 `fetchImplementation`（`options.senseHttpFetchImplementation`，缺省全局 `fetch`）发请求，`redirect: "error"`（不自动跟跳转到其他地址），带超时取消与合并 signal，流式 `getReader()` 读到 `maximumResponseBytes` 即截断并 cancel。
  3. 适配器自身再做一次 UTF-8 字节截断兜底（即使自定义 `hostFetcher` 返回了超长字符串也截断）。
- HTTP 非 2xx、超时或网络错误如实记入 `lastError`，错误信息只含安全 URL（去掉 query/hash）和状态码，**不回显请求头**（防泄露 Authorization）也不泄露 query 参数秘密；旧观测不被覆盖，其他订阅照常运行。

## 3. 四件套工具参数（Agent 侧）

四件套 schema 定义在 `packages/core/src/tools/sense-tools.ts`，严格拒绝未声明参数键。

### 3.1 `sense_subscribe`

| 参数 | 必填 | 类型 / 取值 | 说明 |
|---|---|---|---|
| `sourceId` | 是 | string | 宿主已注册的源 ID；未注册报 `sense-source-not-found` |
| `formatTemplate` | 否 | string（1–500 字符） | 支持 `{{value}}`、`{{sourceId}}`、`{{observedAtIso}}`；默认取源默认模板或 `{{value}}` |
| `intervalSeconds` | 否 | number（1–86400） | 轮询间隔秒数；默认取源默认或 60（`file-watch` 源默认 300） |
| `deliveryMode` | 否 | `turn` / `bubble` / `agent`（默认 `turn`） | 投递**渠道**，见下节 |
| `conditionMode` | 否 | `always` / `on-condition` / `on-change`（默认 `always`） | 投递**触发条件**，见下节 |
| `condition` | 视模式 | `{ field, op, value }` 对象 | 仅 `conditionMode: "on-condition"` 时必填/可用；其它模式传非空值报 `sense-condition-unsupported` |
| `priority` | 否 | 整数（\|x\|≤100000，默认 0） | 随回合注入超预算时优先级越大越先保留 |
| `staleAfterSeconds` | 否 | number（1–86400） | 超过该秒数未更新标过期；默认 `max(2*intervalSeconds, 60)` |
| `label` | 否 | string（1–120 字符） | 显示名称（注入块与气泡来源小标用） |
| `path` | 否（file-watch 用） | string | 仅 `file-watch` 源接受的项目相对路径；传给 http/command 源报 `sense-subscription-invalid` |

不允许传 `command`、`arguments`、`url`、`headers`、`agentInstanceId`、`projectIdentifier`（身份与命令全由 harness/宿主注入）。同一处理器实例内相同 `callId` 重试幂等返回首次结果，不会重复建订阅。

### 3.2 `sense_adjust`

- 必填 `subscriptionId`；可调整字段：`intervalSeconds`、`formatTemplate`、`deliveryMode`、`priority`、`staleAfterSeconds`、`label`、`action`（`pause` 暂停 / `resume` 恢复）、`conditionMode`、`condition`（传 `null` 清除条件）。
- 至少带一个调整字段，否则报 `sense-subscription-invalid`。
- 只能从自己的订阅调整（`subscriberAgentInstanceId` 由 harness 注入）。越权操作他人订阅返回 `sense-subscription-not-found`（不泄露订阅存在性）。
- 切换 `conditionMode` 到 `on-condition` 必须同时带 `condition`（或之前已是 `on-condition` 有旧条件）；切离 `on-condition` 时旧 `condition` 自动清除。
- `pause` 后：`status` 变 `paused`（持久化），不再随回合注入、不推送、文件 watcher 停用。`resume` 后恢复 `active` 并重新排定下次轮询。

### 3.3 `sense_close` 与 `sense_list`

- `sense_close`：必填 `subscriptionId`；从持久化存储**删除**该订阅（不是暂停），关闭对应 watcher，返回 `{ subscriptionId, closed: true }`。只能关自己的。
- `sense_list`：参数 `{}`；返回 `{ subscriptions: [...自己的订阅含 status/最新观测/lastError...], availableSources: [{ sourceId, kind, label }] }`（`availableSources` 只暴露公开元数据，不暴露命令参数、路径白名单细节或密钥头）。

## 4. `deliveryMode`（渠道）× `conditionMode`（触发）组合规则

两个维度正交，共 3×3 组合：

### 4.1 渠道 `deliveryMode`

| `deliveryMode` | 中文习惯叫法 | 代码出口 | 行为特点 |
|---|---|---|---|
| `turn` | 随回合注入（拉模式） | `contextPromptProvider` → `[感知订阅实时数据]` 分区 | 不写外部消息；缓存最新观测，回合组装时按预算注入给订阅者本人；同一值在 `always` 下每轮都出现 |
| `bubble` | 监控气泡（推） | `MonitoringMessageStore`（`<state>/monitoring-messages.json`） | 每次符合触发条件的新观测追加一条用户向监控消息（`triggerEvent: "on-schedule"`，`sourceToolIdentifier: "sense:<sourceId>"`，label `感知：<源label>`，`messageIdentifier` 按观测序号幂等） |
| `agent` | Agent 回灌（推） | `monitoringAgentDeliveryBridge` → 门面 `deliverMonitoringAgentTurn` | 提交一个回灌 Agent 回合给订阅者（`prompt` 带 `【感知数据】` 来源头与观测时间，`idempotencyKey` 按观测序号去重）；桥未装配时记 `lastError` 与软件端告警 |

### 4.2 触发 `conditionMode`

| `conditionMode` | `condition` | 随回合（`turn`）判定 | 推送（`bubble`/`agent`）判定 |
|---|---|---|---|
| `always`（默认） | 不可传非空 | 有最新观测即注入（值没变也每轮注入） | 每次轮询新观测都推送（一期原行为） |
| `on-condition` | 必填 | 回合组装时对最新观测求值 `condition`，满足才注入 | 每次新观测求值 `condition`，为 `true` 才推送 |
| `on-change` | 不可传非空 | 当前观测 `rawValue` 与上次**已成功注入**回合的 `lastTurnInjectedRawValue` 不同才注入；首次值会注入一次 | 当前 `rawValue` 与上次**已成功推送**的 `lastPushedRawValue` 不同才推送；首次值推送一次 |

注意细节：
- 比较的是 **`rawValue`（适配器原始输出字符串）**，不是格式化后的模板文本。所以自定义模板里即使带 `{{observedAtIso}}` 也不会让 `on-change` 误判值变了。
- 推送失败时 `lastPushedRawValue` **不更新**，下次有相同变化值时会重试推送；失败原因写入 `lastError` 并写 `MonitoringAlertStore` 软件告警（`triggerDisabled: false`）。

## 5. 条件 DSL（`condition`）怎么写

`condition` 是声明式 JSON 对象 `{ field, op, value }`，**没有 eval**，只接受这 3 个键：

| 字段 | 允许值与规则 |
|---|---|
| `field` | 字符串点分路径（段只允许字母数字下划线；禁 `__proto__`/`prototype`/`constructor`）：<br>• `"value"`：原始观测值（`rawValue` 是 JSON 对象则找其 `value` 键；纯数字/普通文本则取文本本身）<br>• `"text"`：模板格式化后的 `formattedText`<br>• 其他（如 `"temperature"`、`"temp.value"`、`"change"`）：`rawValue` 按 JSON 解析后沿 own-property 点分路径取值 |
| `op` | `gt`/`gte`/`lt`/`lte`/`eq`/`ne`/`contains`，或符号别名 `>` `>=` `<` `<=` `==` `!=`（内部规范化为单词） |
| `value` | 有限数字、字符串或布尔。`gt`/`gte`/`lt`/`lte` 必须传**数字**；`contains` 必须传 1–500 字符非空字符串 |

求值规则（`evaluateSenseCondition` 纯函数，绝不抛异常）：
- **字段缺失时所有算子（含 `ne` / `!=`）都返回 `false`**——避免遥测字段丢失时误触发「不等于正常」告警。
- 数值比较接受 number 或纯数字字符串（如 `"26.8"`），非数字文本返回 `false`；`eq`/`ne` 若目标是数字则按数值比，若是字符串则按字符串比。
- 非 JSON 普通文本只能直接用 `field: "value"`（或 `"text"`）比较；要按子字段提取，`rawValue` 需为 JSON。

常用示例：
- 水温超过 28 度才注入（脚本输出纯数字 `"28.6"`）：

  ```json
  { "field": "value", "op": ">=", "value": 28 }
  ```

- HTTP 接口返回 JSON `{"temperature": 29.2, "oxygen": 7.1}`，当含氧量低于 6 时告警：

  ```json
  { "field": "oxygen", "op": "<", "value": 6 }
  ```

- 只关心文件变更类型为 `modified`（`file-watch` 摘要 JSON）：

  ```json
  { "field": "change", "op": "==", "value": "modified" }
  ```

## 6. 随回合注入块长什么样、预算怎么算

在订阅者本人回合的上下文中会出现独立分区：

```text
[感知订阅实时数据]
（以下为感知订阅最新观测值，非完整历史；请结合时间戳与新鲜度判断。）
- 一号缸温度（goldfish-temp） / 订阅 sense-xxx：水温 26.5°C 〔更新于 2026-12-25T08:09:30.000Z（新鲜，距今 30 秒）〕
```

- **过期标记**：当距今秒数超过 `staleAfterSeconds`（默认 `max(2*intervalSeconds, 60)`）时，标记变为 `最后更新于 <observedAtIso>（已过期，距今 X 秒）`（`observedAtIso` 无法解析时也按过期处理）。注意时间戳是**真实观测时刻**，不会因轮询重发旧值而伪装成刚观测。
- **预算与优先级**：由纯函数 `planSenseTurnInjection` 计算。默认感知预算 512 token（`ApplicationRuntimeOptions.senseInjectionTokenBudget` 可配），若配置了提示词硬上限 `maximumPromptTokenCount`，还会取「剩余硬预算」与感知预算的较小值。按 `priority` 降序（同分按创建时间、ID 字典序）装入；放不下的低优先级项跳过、记入 `omittedSubscriptionIds`，**绝不截断半条观测**，且感知块永远不会挤爆提示词硬上限导致回合报错。
- **持久化与重启**：订阅存于 `<stateDirectory>/sense-subscriptions.json`（`schemaVersion: 1`），原子写并带 `.bak` 恢复。重启（重建 runtime）后订阅连同 `conditionMode`、`condition`、`sourceParams`、`lastTurnInjectedRawValue` 一起恢复；宿主需重新注册源适配器（若忘记重注册适配器，订阅不丢，`lastError` 提示「感知源适配器未在当前宿主注册」）。file-watch 适配器重注册后已有 active 订阅的 watcher 会自动恢复。

## 7. 一期/二期边界（当前明确不做的）

- `kind` 类型虽预留了字符串位，但内置适配器只有 `command`、`file-watch`、`http-poll` 三种；没有 GUI 感知配置面板。
- 条件 DSL 仅支持单谓词（`field/op/value`），**不支持多条件 AND/OR 嵌套组合、正则匹配或脚本表达式**；不支持按「变化百分比」触发（比较的是值字符串相等性）。
- CLI 和包根 SDK 入口尚未暴露 sense 便捷封装（见本文第 0 节）。

想深入内部实现见 [感知源架构](../explanation/sense-source-architecture.md)；报错速查见 [错误码表](../reference/error-codes.md)。
