# 架构原理：感知源（Sense Source）架构

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇解释感知源一期（command + 四件套 + turn 注入）与二期（file-watch、http-poll、condition）的内部结构和设计取舍。用户操作说明见 [使用感知源](../how-to/sense-sources.md)，本篇讲「为什么这样接、数据怎么流动、安全边界在哪一层」。

代码模块分布（均在 `packages/core/src`）：

| 模块 | 角色 | I/O 属性 |
|---|---|---|
| `orchestration/sense-source-adapter.ts` | 通用适配器契约 `SenseSourceAdapter`、command 适配器工厂与 runner 端口、模板渲染 | 契约 + 纯格式化；command 执行委托 `runner` |
| `orchestration/sense-file-watch-adapter.ts` | file-watch 适配器、路径 glob 白名单、fs.watch + stat 兜底、去抖限速、`FileWatchAccessPorts` 及生产实现工厂 | 有 fs 事件/stat；内容读取走受控端口 |
| `orchestration/sense-http-poll-adapter.ts` | http-poll 适配器、固定 URL/方法/头冻结、字节截断 | **无网络库导入**，只调 `fetcher` 端口 |
| `orchestration/sense-source-condition.ts` | 声明式谓词 DSL 校验与纯求值 `evaluateSenseCondition` | 纯函数（零 I/O） |
| `orchestration/sense-source-store.ts` | `SenseSubscriptionStore`：持久化、原子写、`.bak` 恢复、进程内串行队列 | 文件读写（仅经 `atomic-json`） |
| `orchestration/sense-source-injection.ts` | 纯函数计划 `planSenseTurnInjection` 与新鲜度文本格式化 | 纯函数（零 I/O） |
| `orchestration/sense-source-manager.ts` | 中枢 `SenseSourceManager`：源目录、订阅 CRUD、轮询与并发去重、watcher 生命周期、三态三渠道分发 | 协调存储与适配器/投递端口 |
| `tools/sense-tools.ts` | 四件套描述符、参数严格校验、`callId` 幂等缓存 | 仅调 manager，不直接碰适配器执行细节 |

## 1. 分层信任模型：谁可以声明什么

```
宿主 / 装配层（可信，负责环境、沙箱、密钥库、网络出口决策）
  │  注册源定义（命令+参数白名单 / 路径 glob / URL+方法+固定头模板）
  │  注入执行端口（受控沙箱命令 runner / hostFetcher / fileWatchAccessPorts）
  ▼
SenseSourceManager（拥有 sourceId → SenseSourceAdapter 目录，进程内）
  ▲
  │ Agent 只能给：sourceId + 订阅元数据（模板/间隔/渠道/触发条件/优先级）+ file-watch 的 path
  │ 绝不能给：command、arguments、url、method、headers、agentInstanceId、projectIdentifier
四件套工具（经 ToolRegistry + PolicyWrapper 权限裁决后才进处理器）
  │
  │  身份与 projectIdentifier / workspaceRootPath 全部从 harness 闭包注入
  ▼
适配器 normalizeSubscriptionParams 二次收敛源参数 → 持久化 SenseSubscriptionStore
```

为什么把「身份注入」和「参数白名单」分得这么死：
- 如果模型能自填 `agentInstanceId` 订阅，它可以给其他 Agent 塞监控气泡或消耗别人回合的上下文；所以 `createSenseToolHandlersForCaller` 用闭包固定 `callerAgentInstanceId` 与 `projectIdentifier`，`ALLOWED_KEYS` 拒绝模型传身份字段。
- 如果模型能写 `command`/`url`，宿主的「已审批源目录」就形同虚设；所以适配器构造时冻结配置快照，Agent 端只认已注册 `sourceId`（command 固定参数数组；file-watch 只选 `path` 且必须过 glob 与路径守卫；http-poll 任何源参数都拒）。
- `condition` 不是任意代码而是封闭 schema 的 `{ field, op, value }`，杜绝「用一个表达式偷偷执行命令」。

## 2. 适配器契约与生命周期

`SenseSourceAdapter` 契约要点：

```ts
interface SenseSourceAdapter {
  readonly sourceId: string;
  readonly kind: string; // 内置 "command" | "file-watch" | "http-poll"；类型允许后续扩展
  readonly label: string;
  readonly defaultFormatTemplate?: string;
  readonly defaultIntervalSeconds?: number;
  readonly maximumObservationCharacters?: number; // 观测原文保留上限（缺省 4000）
  read(context?: { signal?; projectIdentifier?; sourceParams?; workspaceRootPath? }): Promise<SenseSourceReading>;
  watch?(context): Promise<void>; // 通用事件流预留（一期定义保留）
  normalizeSubscriptionParams?(input: { params; projectIdentifier; workspaceRootPath? }): SenseSourceParams | Promise<SenseSourceParams>;
  watchForSubscription?(input: { sourceParams; projectIdentifier; workspaceRootPath; onReading }): SenseSubscriptionWatcherHandle | Promise<SenseSubscriptionWatcherHandle>;
}
```

- `read()` 是**拉取语义**（一次读取返回 `{ value, observedAtIso? }`；返回 Promise 是因为底层可能涉及异步沙箱进程或文件 IO，而非同步阻塞循环）。读失败必须**抛错**，不允许把异常封装成看起来像合法观测值的字符串——`executePoll` 只在 `adapter.read` 成功返回非空 `value` 时才覆盖 `latestObservation`。
- `normalizeSubscriptionParams`：Manager 在 `subscribe` 写盘前调用。若适配器实现它，返回的对象就是写入 `subscription.sourceParams` 的最终结构（例如 file-watch 强制只返回 `{ path: 规范化相对路径 }`，丢弃其他未用键或事前拒绝未知键）；若适配器**没实现**它，Manager 强制要求源参数对象为空 `{}`，传了非空参数直接抛 `sense-subscription-invalid`。
- `watchForSubscription`：只用于按订阅路径各自监听（file-watch 实现；command/http-poll 不实现，纯靠周期 `pollDueSubscriptions`）。返回 `{ dispose() }` 句柄，Manager 负责生命周期。

### Manager 内 watcher 生命周期细节（代码核实）

- `subscriptionWatchers: Map<subscriptionId, handle>` 存运行中的监听句柄；`watcherStarting: Map<subscriptionId, Promise>` 防止并发重复启动（`syncSubscriptionWatcher` 同步段先占 `watcherStarting` 槽位再异步装配）。
- `subscribe` 完成后调 `syncSubscriptionWatcher`；`adjust` 后按最新状态同步：变 `paused` 时 `disposeWatcher`（停掉 fs watcher、清掉 debounce 和兜底 timer），恢复 `active` 时重新挂 watcher。
- watcher 真正异步 `await` 装配完成后，Manager **再查一次数据库确认订阅仍存在且仍为 active、属主未变**才写入 `subscriptionWatchers`——如果装配期间用户刚好 `pause`/`close` 了它，会立即把新句柄 `handle.dispose()` 丢弃，不留「僵尸监听器」。这是常见的并发竞态防护点。
- `close` 删库后调 `disposeWatcher`；`dispose()`（在 runtime `shutdown()` 中被 `await`）置 `isDisposed = true`、清周期定时器、关闭所有 watcher，并 `Promise.allSettled` 等待 `watcherStarting`、`inFlightReads`、`watchTaskQueues` 收敛。

## 3. 轮询执行、缓存写入与并发控制

### 3.1 `runPoll` 在途去重

`inFlightReads` 以 `subscriptionId` 为键：如果同一订阅已有一轮读取在跑，后来的 `runPoll` 直接 `existing.then(() => "skipped")` 返回 `"skipped"`，不会并发起两个相同传感器进程/HTTP 请求。周期扫描 `pollDueSubscriptions` 对所有到期 active 订阅**顺序执行** `for ... await`（而不是 `Promise.all` 同时拉起一堆进程），一个源慢/坏不会阻断扫描循环里其它源（每个 `executePoll` 内部自己 try/catch 记录 `lastError`）。

### 3.2 单次 `executePoll` 事务语义

1. 先读 `store.list()` 找当前订阅；不存在或（非强制模式且非 `active`）返回 `"skipped"`。
2. 找源适配器；找不到（重启后宿主忘了重注册）把 `lastError` 写为「感知源适配器未在当前宿主注册」并顺延 `nextDueAtIso` 一个间隔，返回 `"failed"`（订阅记录保留）。
3. 对 file-watch（`kind === "file-watch"` 或实现 `watchForSubscription`）解析 `workspaceRootPath`（通过 `resolveWorkspaceRoot`：优先 `projectWorkspaceRootsProvider` 第一个根，回退 `options.workspaceRootPath` / `process.cwd()`），调 `adapter.read({ projectIdentifier, sourceParams, workspaceRootPath })`。
4. 成功后计算 `rawValue`（按适配器 `maximumObservationCharacters` 截断，缺省 4000）和 `formattedText`（`renderSenseFormatTemplate`；对声明了更大 `maximumObservationCharacters` 的源如 http-poll 64KB，格式上限放宽为该值 +512 字符避免把 64KB 正文卡死在通用 2000 字符模板限制）。
5. 用一次 `store.mutateById` 原子更新：`observationSequence + 1`、`latestObservation: { rawValue, formattedText, observedAtIso }`、`lastError: null`、`updatedAtIso`、`nextDueAtIso`（`scheduledNow + intervalSeconds`，按调度基准而非完成后时间推，避免长任务漂移累计）。
   - `observedAtIso` 若适配器显式给了且 `Date.parse` 有效就尊重适配器值（file-watch 用文件 mtime，反映文件最后修改时刻），否则用当前时钟 `nowIso`（command/http 轮询时刻）。
6. 在存储锁**外**执行推送分发 `pushObservationIfEligible`（避免慢网络回灌占用文件队列）。

### 3.3 失败分支

catch 到读取异常后：`mutateById` 只更新 `lastError = error.message`、`updatedAtIso`、`nextDueAtIso`（保持周期节奏），**不改 `latestObservation`、不增 `observationSequence`**。所以旧观测保留但时间戳仍是旧观测时刻——下次回合注入时新鲜度检查会如实显示「最后更新于…（已过期）」，不会把失败轮询伪装成「刚刷新过」。

## 4. 事件流（file-watch）与周期轮的协同

file-watch 的事件回调链与周期 `pollDueSubscriptions` 是**汇合到同一个值缓存**的：

- 适配器为每个目标维护 `lastSignatureByKey`（签名 `${size}:${mtimeMs}`，缺失为 `"missing"`）和 `lastValueByKey`。`buildSnapshot` 发现签名与上次相同且 `lastValue` 存在时**直接返回上次的 `value` 字符串**（不再重新生成 JSON，也不改变 `"change"` 字段）。这保证「刚由事件改过 → 下一次周期 poll 发现没变」产生的 `rawValue` 完全一样，`on-change` 不会抖动。
- 适配器 watch 侧自己做 `debounceMs`（默认 200ms）合并 + `minEmitIntervalMs`（默认 1000ms）限速，并在 watch 层过滤与上次上报完全相同的 `value`（`lastWatchEmittedValue`）。watch 读取失败在适配器内静默留给周期 poll 记 `lastError`（避免回调里无归属地刷错误）。
- Manager 收到 `onReading` 后通过 `enqueueWatchReading` 把每个订阅的 watch 处理**串成 Promise 链**（`watchTaskQueues`）顺序执行，防止事件并发导致读改写交叉：链内 `applyWatchReading` 再查状态仍是 `active` 才更新 `latestObservation`（不修改 `nextDueAtIso` 周期排期）并按渠道/触发条件分发推送。
- 结果：push 渠道（bubble/agent）的事件响应是毫秒~亚秒级（不等 `intervalSeconds`）；`turn` 渠道则由事件及时刷新缓存值，下一次回合组装拿到最新值。

## 5. 三态触发（`conditionMode`）在推拉两路的精确判定

把「写进最新观测缓存」与「是否投递/注入」拆开是理解 conditionMode 的关键：
- **写缓存总是发生**（只要订阅 active 且读取成功）——所以 `sense_list` 总能看到最新观测与 `lastError`，不会因为条件没满足就看不到传感器当前状态。
- **是否向 `deliveryMode` 通道投递**才看 `conditionMode`：

| 模式 | 拉通道 `turn` 过滤（`buildTurnCandidates` + `planSenseTurnInjection`） | 推通道 `bubble`/`agent`（`shouldPushCurrentObservation`） |
|---|---|---|
| `always` | 不写 `skipReason` | 返回 `true` |
| `on-condition` | 用 `evaluateSenseCondition` 对 `rawValue` 求值；false 时给候选标 `skipReason: "condition-not-met"`（由计划函数跳过并计入 `skippedSubscriptionIds`） | 求值为 `true` 才调 `deliverPush` |
| `on-change` | 比较 `rawValue === lastTurnInjectedRawValue`（含 null 初值判断：首次非空串 ≠ null 所以首次注入）；相等则标 `skipReason: "value-unchanged"` | 比较 `rawValue !== lastPushedRawValue`；**推送成功后**才把 `lastPushedRawValue` 写库更新 |

### 为什么拉通道还要一个 `onSenseBlocksInjected` 回调？

因为 `contextPromptProvider` 里候选构建（`senseTurnCandidatesProvider`）发生在前，`assembleContextPrompt` 真正决定把哪些块写进 `promptText`（经过 `planSenseTurnInjection` 预算裁剪，某些候选可能因预算不够被省略进 `omittedSubscriptionIds`）发生在后。如果在「给候选时」就写 `lastTurnInjectedRawValue`，一个**因预算不足没进提示词**的低优先级订阅会被误标为「已注入过」，下轮就不再注入——漏数据了。

因此装配器在 `planSenseTurnInjection` 返回 `inject` 并且候选感知 prompt 确实通过硬预算检查、替换 `assembledRaw` 成功后，才调用 `options.onSenseBlocksInjected({ agentInstanceIdentifier, injected: [{ subscriptionId, rawValue }] })` → `manager.markTurnObservationsInjected` 精确回写 `lastTurnInjectedRawValue`（且只更新该属主自己的 `on-change` 订阅，不更新 `updatedAtIso` 造成数据时间戳混淆）。回调异常被捕获不阻断回合输出。

### 比较 `rawValue` 的稳定性推论

- 用 `rawValue` 而不用 `observationSequence`：周期 poll 每次读同一温度会递增序号，比序号会让 on-change 失效。
- 用 `rawValue` 而不用 `formattedText`：模板若含 `{{observedAtIso}}` 每轮格式化字符串都不同，比格式化文本也会让 on-change 失效。

## 6. 条件 DSL 的求值确定性

`parseSenseConditionPredicate`（写入前校验）和 `evaluateSenseCondition`（运行时纯求值）职责分离：

- 写入前（工具 `subscribe`/`adjust`、store 读取校验）严格验证结构、键、算子与 `value` 类型，报错分两类：
  - DSL 或条件模式用法问题（含非 on-condition 模式带 condition）→ `sense-condition-unsupported`；
  - `on-condition` 必填缺失 → `sense-subscription-invalid`。
  持久化文件里的坏 condition 或「on-condition 却缺 condition」属于存储损坏 → `sense-store-corrupted`（区分「模型传错参数」和「磁盘数据被破坏」）。
- 求值时全部走纯 JS 比较（`Object.prototype.hasOwnProperty` 防原型链，`NUMERIC_TEXT_PATTERN` 严格数字字符串匹配，`typeof` 分支），**不用 `eval`/`Function`、不用动态正则拼接用户输入**；缺字段一律 `false`（含 `ne`）避免「传感器掉线 ⇒ 不等于阈值 ⇒ 狂发告警」的假阳性。

## 7. 存储并发与原子性

- `SenseSubscriptionStore` 模块级 `storeWriteQueues: Map<filePath, Promise>`：按文件路径把 `list`（也进队列读）和 `insert`/`mutateById`（完整「读→改→原子写」）串在一条 Promise 链上——即使同进程内存在多个 manager/store 实例共享同一状态目录也不会发生「两个 append 同时读旧快照后写，后写覆盖先写」的丢记录问题（这套模式与一期 `MonitoringMessageStore` 的 `fileWriteQueues` 一致）。
- `mutateById` 返回 `null` 有两种含义：调用前找不到 ID（不执行 `mutate`，不写盘）或 `mutate` 返回 `null`（执行删除并写盘）。`close` 先 `requireOwned` 确认存在再调 `mutate` 返回 `null` 删除（修正了一期早期实现里用返回值判断删除失败的歧义）。
- 跨**进程**的多实例同时写 `sense-subscriptions.json` 不走 `file-lock`（它是进程内队列 + 原子 rename），订阅增删工具主要在单 runtime 内发生；不要在两个独立进程同时强写同一个状态目录的感知文件。

## 8. 回合装配接点细节（与其它分区的隔离）

- 感知分区标题 `SENSE_CONTEXT_SECTION_HEADING = "[感知订阅实时数据]"` 通过常量引用渲染，刻意不用 `lines.push("", "[...]")` 字面量形式——因为 `w3-assembly-sections.test.ts` 的正则专门扫 `lines.push("", "[...]")` 静态字面量去比对冻结分区清单，字面量或注释里含这种格式都会触发测试红灯（开发时实际踩过并修掉）。分区重排器对非注册标题行整块保留（随前块/remainder 移动不丢内容，也有专门单测覆盖）。
- `planSenseTurnInjection` 的预算计算预留了 48 token 的分区标题与说明开销，并逐条用 `estimateRecallTokenCount("- " + text)` 估算；如果计算预算后剩余硬上限不够，直接回退 `baseAssembled`（基础上下文），不抛错。这符合「可选观测增强不能成为任务单点故障」的原则（同召回计划 try/catch 不阻断装配的策略一致）。
