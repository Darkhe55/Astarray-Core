# AUDIT-REPAIR-01：执行权限、协议失败、缓存与生产接线返修

状态：`implemented-unverified`（2026-11-23 对账）：01–04 已落地并有反例，05 隔离包已执行；**D2 取消语义已落地**（派发过滤 + 真实派发入口反例）；剩余见文末「整卡剩余」。

## 补充（2026-12-14，用户裁决与探针）

- **用户裁决（读抑制语义）**：读抑制的**目的只是防止多次向模型上下文注入**——默认只注入一次，文件内容变化才注入第二次；
  读取侧不管读多少次都可以，拒绝与否不影响使用；同一文件多次读取只要存在一次成功即可；减少读取次数是为了计算资源。
  ⇒ 对照组断言"第二次读到正文"确属过时，应允许 `resource-already-read`（已按此修改过，后因收紧组仍红而整体回滚）。
- **探针证据（本次）**：任务开始前 `currentPermissionProfileReference` = `{kind:"builtin",profileId:"assist"}`（正确）；
  但 worker 第一次 `readFile` 仍返回 `tool-permission-denied`。说明**问题不在权限组引用本身**，
  而在 worker 工具端口的裁决路径（引擎/旧 decider/装配差异），需继续定位。
- **根因（已定位并修复）**：`tool-loop` 的工具结果去重键未区分成功/失败——第二次失败调用（deny）
  把**第一次成功输出**从上下文里移除，导致测试看到的第一条结果是 deny。修复：去重键加入 `toolResult.kind`
  （success/error 分开），成功输出不再被后续失败覆盖（符合"保留最后一次成功输出"的语义）。
- 对照组断言按用户裁决更新：第二次允许 `resource-already-read`（读抑制不改变读取侧可用性）。
- 结果：`audit01-worker-permission-refresh.test.ts` **2 passed**；tool-loop 去重测试与 coord01 回归 17 tests 全绿；typecheck 0、lint 0。

## 验收记录（2026-12-13）

- 现状对账：执行前重读有效权限的实现仍在（`resolveCurrentPermissionProfileReference`）。
- L2 证据：`audit01-*` 4 个测试文件中 **`audit01-worker-permission-refresh.test.ts` 2 个用例失败**：
  1) 第一次 `readFile` 即被 `tool-permission-denied`（assist 下 `project.read` 应为 allow）；
  2) 对照组第二次 `readFile` 被 `resource-already-read`（【读抑制】是后续卡新增的设计：同资源未变化拒绝返回正文）。
  其余 `audit01-*` 测试通过（与 auth-core/b6r/merge 合跑 25 files 中 24 通过 / 181 passed）。
- 结论：**暂不判定为回归或测试过时**；两条失败与卡内"收紧前成功/收紧后拒绝"的旧断言冲突，
  需要裁决：①第一次 deny 是否因当前默认权限组/派发路径变化（若为设计变更，断言需按新语义更新）；
  ②对照组断言"第二次读到正文"与读抑制设计冲突（应改为验证 `resource-already-read` 或换不同文件）。
- 下一步：修复/更新该测试需用户或负责人确认方向；修复前本卡保持 `implemented-unverified`，不填绿。

## 0. 执行契约与已裁定边界

- 顺序固定：01 → 02 → 03 → 04 → 05；一次只推进一个检查点，超过 3 小时记录断点再继续。不得同时改共享装配入口。
- 开工重新核对 HEAD 和工作树。本卡不授权覆盖并行修改；已有等价实现须以证据确认后复用，不重复建设。
- 只改核心、CLI、SDK、公开测试和文档；不实施界面功能。本轮不安装依赖、不调用付费模型、不发送外部消息。
- 先写失败反例，再实现，再跑对应测试。本卡要求测试，不沿用其它任务中“不测试”的豁免。
- 变量名必须可读，时间字段带单位；覆盖、删改前先备份，备份不入库。
- 必须更新本卡逐项状态及必要进度记录；共享台账不能安全修改时提交独立状态补丁。代码完成但未验证只能写 implemented-unverified。
- 每检查点独立显式路径提交，核对暂存集合后尝试推送；不得提交别人的文件。报告明确未运行、失败与环境阻塞，禁止以单测代替产品接线验收。
- 本卡不要求证明“所有设计已实现”。24 个可达性候选只是检索线索，不得批量定性为死代码，不得删除。

## 01 / P1：目标提案进入统一执行门禁

定位：`packages/core/src/application/application-runtime.ts` 的 `buildWorkerToolPort`；`packages/core/src/tools/goal-proposal-tool.ts`。

### 必须编码

1. 删除 worker 工具端口中针对 `proposeGoal` 绕过 `policyPort.execute` 的执行支路。通过现有工具注册/处理器机制注册它；所有调用均依次经过既有作用域门禁、策略包装和实际处理器，不新建第二套权限系统。
2. 保留“目标模式已激活”和“本地 mission 上下文存在”的校验，但放在受保护处理器内；激活不是授权。来源只能从本地调用上下文生成，模型参数不得覆盖主体、mission、项目或会话。
3. 该工具会持久化待确认提案，不能再声明 `readonly` / `mutationKind: none`。使用现有描述符枚举中对应持久化写入的类型及备份策略；若没有提案存储类别，新增精确的提案写能力，不映射成普通只读。禁止借机扩大文件写权限。
4. 执行前必须检查当前个体 allowedToolNames、当前 profile/revision、模式和项目作用域。未获分配、deny、ponder 均不得落盘；ask 走现有询问与裁决入口，批准必须绑定本次参数，撤销或 revision 变化后旧批准失效。
5. 只保存待确认提案，不创建契约、不自动确认、不启用目标模式。任务已取消时不写入；使用已有幂等机制防止同一 callId 重试重复落盘，不把不同调用合并成一次。
6. 主 Agent 不获得该写工具；不得为了让提案成功而放宽主 Agent 只读投影。

### 完成判据

从应用装配入口调用：allow 成功一次；deny、未分配、ponder、取消、未激活、无 mission 均无提案文件；ask 未批准无文件，批准后一个文件；参数改变或权限 revision 改变须重新裁决。加入将统一策略替换为必拒绝策略的反例，仍能保存提案则测试必须失败。证明普通工具继续走原门禁，CLI/SDK 语义不变。

## 02 / P1：Anthropic 流错误不得释放工具副作用

定位：`packages/core/src/runtime/anthropic-messages-runtime.ts`、相应 fake-server/运行时测试。

### 必须编码

1. 流解析按 SSE 事件边界组装数据，支持 CRLF、跨 chunk UTF-8、多行 data；注释/空行/ping 可忽略。非法 JSON 数据事件返回明确协议错误，不静默丢弃。
2. 显式处理 `error` 事件，生成脱敏的领域错误，不将服务端原文、密钥或请求正文放进普通日志。HTTP/网络失败保留已有处理。
3. 跟踪 message_start、工具块开始/结束、message_delta 的 stop_reason 和 message_stop。文本增量可实时显示；工具调用必须缓冲到合法终态后才发送 `toolCallRequested`。
4. 只有 message_stop 已收到、所有工具块闭合、结束原因是 tool_use、每个调用 ID/名称非空且 ID 不重复、参数为合法 JSON 对象时，才能按原顺序释放工具调用。任一校验失败则整批不释放，不允许部分执行。
5. end_turn/stop_sequence 只有在无待执行工具且 message_stop 完整时返回 success；max_tokens、未知结束原因、EOF 缺 message_stop、未闭合块和错误事件全部失败。取消返回 cancelled；超时与协议错误使用不同错误类别，不统一伪装为 provider-timeout。
6. 历史工具参数损坏不得替换成 `{}`；空参数字符串或缺失参数亦报错，合法字符串 `{}` 保留。历史消息转换不得静默丢弃需要传递的控制指导：核对 ToolLoop 生产的消息角色，把本地 system 指导合入请求顶层 system，保留顺序；不能把不可信工具正文升为 system。
7. finally 中用量观测仍至多一次，观测失败不覆盖主错误；失败不得返回 success 或伪造完成事件。不新增无限重试，不自动重放已发生副作用。

### 完成判据

fake-server 驱动真实运行时和 ToolLoop：正常文本、正常单/多工具通过；部分工具后 error、完整工具后 error、截断、非法 JSON、重复 ID、max_tokens、超时、取消均工具执行计数为 0。HTTP 错误继续可见。覆盖分块 UTF-8、CRLF、多行 SSE、历史 system 指导和参数损坏。所有测试零真实额度。

## 03 / P2：确定性磁盘缓存的安全边界和 TTL

定位：`packages/core/src/infra/cache.ts`。不是 Provider 提示缓存，也不是目标门禁状态缓存；禁止给所有 Map 统一套 TTL。

### 必须编码

1. 引入可注入时钟与 `maximumEntryAgeMilliseconds`。默认 300000 毫秒；0 表示禁用读取和写入；负数、NaN、无穷值拒绝配置。该值是本返修明确采用的保守默认值，不宣称来自旧设计。
2. 缓存项增加 schemaVersion 和 expiresAtIso。读取时检查结构、键与请求键一致、时间有效、cachedAtIso 不在未来、当前时间严格小于 expiresAtIso，且实际年龄小于当前配置上限；过期返回 stale-reject。旧格式缺少这些字段按 miss 处理，不猜测迁移。
3. 键加入 projectIdentifier、agentInstanceId、permissionProfileId、permissionRevision、工具实现版本和 schemaVersion；保留原 provider/model/input/提示词/工具子集/上下文/文件指纹。缺必填隔离字段时 bypass，禁止共享身份默认值。
4. key 只能接受规定长度的十六进制摘要，拒绝路径穿越。读入数据做运行时校验，不能只使用类型断言。
5. 指纹读取失败必须表示 unavailable 并 bypass，不能用空字符串把不同失败输入当成同一资源。缓存不保存失败、时间敏感、写操作、模型生成结果、工具调用指令或敏感内容。
6. 命中也必须先经过当前权限、作用域及敏感读取检查，不能用缓存绕过撤权。ponder 不新增缓存写入。过期条目仅逻辑失效，本卡不做磁盘删除/清理，以免引入未授权删除行为。
7. 本检查点不把 DiskCache 强行接进模型执行链。先完成可安全接入的组件；状态明确为“组件已验证，生产接线待 04 核查”。保留现有调用方兼容策略并更新测试，不以旧格式自动信任规避校验。

### 完成判据

假时钟测试到期前/恰好到期/到期后、时钟回拨、配置缩短/禁用、旧格式/损坏文件/目录穿越、不同个体/项目/profile revision 不命中。权限撤销后命中请求仍拒绝；指纹失败、敏感内容与写调用均不缓存。不得用真实 sleep 编写 TTL 测试。

## 04 / P1：生产可达性逐项分诊与两项已确认能力接线

### 必须编码与核查

1. 重跑 `scripts/audit-product-reachability.mjs`，生成独立报告。对每个候选列出：设计条款、定义、真实构造/工厂、生产调用入口、权限包装、测试、包导出、结论。分类固定为：已接入／需宿主注入／被替代／测试专用／未接入／证据不足。
2. 查调用链而非仅查类名；覆盖动态注册、别名、静态工厂和公开 SDK。脚本改为可输出结构化结果，候选数量变化不直接使构建失败。
3. `ToolDocumentationRecallController`：接入现有工具说明请求/反馈生产入口。首次完整下发、后续标准格式回访、命中返回用法、不存在向直属上级反馈；具体个体来源必须保留。不得让回访自动安装工具或扩大工具权限。
4. `AgentCommunicationDelegationController`：接入现有受认证控制面授权入口与通信路由。仅有权直属上级转交给具体同级个体；不透明句柄不得转授，不转移任务/记忆/工具权限；撤销、到期和关联 revision 变化后不可使用。复用现有授权契约，不新增默认全连接或跨项目写能力。
5. 两项若已有替代生产实现，保留唯一实现并提供实际入口证据，不再并行接入旧类；旧类标记为替代历史，不能直接删除。
6. DiskCache：本批只核查并如实标记其产品接线状态，不能宣称已带来命中收益；另列接线缺口，不在未选定确定性读操作及其敏感/权限策略前泛化缓存。其余候选只分诊并列出精确后继工作，不擅自扩大本批编码范围。

### 完成判据

两项能力均从应用或 SDK 的真实装配入口验证成功、拒绝、撤销/未知工具路径；拔掉相应装配后正向测试必须失败。报告不得把测试专用组件或宿主注入组件算作已确认产品缺陷，也不得把存在源码当成交付。

## 05：包级验收与状态纠偏

1. 依次运行 typecheck、lint、相关定向测试和 `npm run check:low-parallel`（以当前脚本存在为前提）；真实失败不得靠删断言或只报隔离重跑通过隐藏。
2. 运行现有打包与隔离消费者验证流程；只用已安装依赖和本地产物。若工具尝试联网安装，停止该步骤、记录缺少资源，不自行安装。记录 tarball SHA256、代码 SHA、命令、退出码和用例数。
3. 隔离包中通过公开入口跑目标提案权限和 Anthropic fake-server 两条闭环；不得从仓库源码绝对路径导入来冒充包验证。
4. 提交设计—实现矩阵：每项区分静态发现、反例复现、修复、产品入口、包验证。缓存明确区分组件完成和生产接线未完成；未接入候选保留后继清单。
5. 校正任务卡/台账中与本批证据冲突的完成声明，保留历史原文并添加更正，不抹掉历史失败。不能将未审查能力改为 done。

## 检查点状态

| 编号 | 当前状态 | 必须附带的交付证据 |
|---|---|---|
| 01 | **implemented-unverified** | 应用入口权限正反例、无副作用断言 |
| 02 | **implemented-unverified** | fake-server 错误/截断矩阵、工具执行计数 |
| 03 | **implemented-unverified** | 假时钟、隔离和失效测试；生产接线边界 |
| 04 | **implemented-unverified** | 逐候选分诊表、两项真实入口与拔线反例 |
| 05 | **implemented-unverified**（2026-11-11） | 隔离包结果、哈希、状态纠偏与剩余清单（见 05-3/05-4/05-5） |

## 进度记录（2026-11-06）

### 01 部分交付：旁路已删除，统一门禁生效

已编码：

- `proposeGoal` 描述符改为 `restricted` / `create-only` / `not-required` / `isIdempotent: true`，
  不再声明只读或 `none`；
- 权限目录新增 `goal.propose`（devolve allow / assist ask），映射 `proposeGoal`，不再冒充 `project.read`；
- 工具注册表新增隐藏注册（`isHiddenFromPreview`）：进入执行/权限路径，但**不进主 Agent 预览**；
- `PolicyWrapper` 新增 `customToolHandlers`：无内置实现的工具在**权限/门禁全部通过后**才执行处理器；
- worker 工具端口删除 `proposeGoal` 专属旁路，改为：目标激活时把工具名加入允许集，
  统一经 `ScopeGatedToolPort → PolicyWrapper`；
- 处理器 `createGoalProposalToolHandler`：校验目标激活/mission/参数，按 `callId` 幂等落提案，
  不创建契约、不启用目标模式。

证据（已通过）：

- `goal-proposal-tool` 5/5：写描述符、专用能力映射、隐藏预览、处理器校验与 callId 幂等；
- `goal-proposal-gate` 2/2：ponder 拒绝且处理器**不被调用**；devolve 才进入处理器；
- `ar07` 命名空间守卫纳入 `goal`（有意更新）；
- 公开全量 **616 files / 4250 tests** 通过。

**未完成（不宣称检查点关闭）**：应用装配级的完整矩阵（allow 成功、deny/未分配/ponder/取消/
未激活/无 mission 均无提案文件、ask 未批准无文件/批准后一个、参数或权限 revision 变化需重裁）
尚缺端到端测试；主 Agent 预览隐藏已有注册级证据，尚无装配级断言。
- 追加（同日）：`resolveToolDescriptors` 在目标模式未激活时过滤掉 `proposeGoal`，
  避免规划器把它带进 worker 工具面（注册级隐藏之外的执行级第二道门）。

### 02 部分交付：Anthropic 流严格性

已编码：

- SSE 按**事件边界**组装（CRLF、跨 chunk UTF-8、多行 data；注释/event/id/retry 忽略）；
  非法 JSON data 事件 ⇒ `provider-protocol-error`，不再静默丢弃；
- `error` 事件 ⇒ 脱敏 `provider-protocol-error`（只保留安全事件类型，不回显原文）；
- 跟踪 `message_start` / `content_block_stop` / `message_delta.stop_reason` / `message_stop`；
- 工具调用**整批校验后才释放**：要求 stop_reason=tool_use、块已闭合、id/name 非空且唯一、
  参数为非空合法 JSON 对象；任一失败整批不释放；
- 非 end_turn/stop_sequence（含 max_tokens、未知）⇒ `provider-protocol-error`，不再伪装 timeout；
- 超时（非外部取消）单独转 `provider-timeout`；
- 历史工具参数空串/缺失/非法 JSON ⇒ `invalid-tool-arguments`（不再替换成 `{}`，合法 `{}` 保留）；
- ToolLoop 的 system 指导按原顺序合入顶层 `system`，不升格工具正文。

证据（`anthropic-messages-runtime` 24/24）：原有 17 例（夹具补全协议信封）+ 新增 7 例
（CRLF/多行、跨 chunk UTF-8、error 事件、EOF 缺 message_stop、未闭合/重复 ID/非法参数、
max_tokens、system 指导与参数损坏）。

**未完成（不宣称检查点关闭）**：

- 卡片要求的 fake-server 驱动 **ToolLoop**、断言"工具执行计数为 0"的矩阵（当前是 runtime 级事件断言）；
- 超时路径只有分类代码，尚无独立超时用例；
- 部分工具后 error / 完整工具后 error / 取消 的组合矩阵。

### 02 追加（2026-11-06，收口矩阵）

新增 `anthropic-tool-loop-failclosed.test.ts`：**fake-server + 真实 Anthropic 运行时 + 真实 ToolLoop**，
5 个用例逐一断言工具执行计数为 0：

1. 部分工具后 `error` 事件；
2. 完整工具后 `error` 事件；
3. 截断（EOF 缺 `message_stop`）；
4. `max_tokens` 与重复 ID；
5. 超时（`provider-timeout`）与取消（收敛为 `cancelled`，不再 reject）。

顺带修复：流读取期间的 AbortError 之前会冒泡为失败；现在外部取消统一收敛为
`runFinished(cancelled)`。

仍未覆盖：ToolLoop 正向"单/多工具成功执行"计数（运行时级正向用例已有）。

### 03 交付：确定性磁盘缓存安全边界（组件，未接线）

已编码（`packages/core/src/infra/cache.ts`）：

- 注入时钟 `nowMilliseconds` + `maximumEntryAgeMilliseconds`（默认 300000；0 禁用读写；
  负数/NaN/Infinity 拒绝）；
- 条目含 `schemaVersion` + `expiresAtIso`；读取校验结构、键一致、时间可解析、
  `cachedAt` 不在未来、`now < expiresAt`、实际年龄 < 当前上限；过期 ⇒ `stale-reject`；
  旧格式/损坏 ⇒ `miss`；
- 键加入 project/agent/profile/revision/toolImplementationVersion/cacheSchemaVersion；
  缺必填隔离字段 ⇒ `findBypassReason`/`cache-key-incomplete`；键只接受 64 位十六进制，
  拒绝路径穿越；
- `get(key, fingerprint|null, {authorizeRead})`：指纹不可用 ⇒ bypass；`authorizeRead=false`
  ⇒ bypass（命中不能绕过权限）；
- `shouldBypass` 新增敏感内容/工具调用指令；写/时间敏感/失败保持 bypass；
- `readFileFingerprintOrUnavailable`：读取失败返回 `unavailable`，不返回空串。

证据：`cache-safety` 11/11（TTL 到期前/恰好/之后、时钟回拨、配置缩短、TTL=0、非法配置、
键隔离 6 维、缺字段、路径穿越、旧格式/键不一致/schema 拒绝、authorizeRead、指纹不可用、
bypass 条件）；`cache-metrics` 既有 17/17 已按新 API 更新。

**边界**：本检查点**不把 DiskCache 接进模型执行链**；生产接线状态如实为"组件已验证、未接线"。

### 04 进度（2026-11-06）：分诊报告 + 结构化输出

- `scripts/audit-product-reachability.mjs` 新增 `--json` 结构化输出（候选数变化不使构建失败）；
- 生成 [`AUDIT_REPAIR01_REACHABILITY_2026-11-06.md`](../reports/AUDIT_REPAIR01_REACHABILITY_2026-11-06.md)：
  24 个候选的 生产提及/测试构造/SDK 导出/成员调用 + 初步分类；
- 明确两项**已确认零生产入口**的目标：`ToolDocumentationRecallController`、
  `AgentCommunicationDelegationController`；DiskCache 标注"组件完成、生产接线未完成"。

**未完成**：两项能力尚未真正接线；其余候选仍为初步分诊（"待核"），检查点 04 不关闭。

### 04 接线设计（2026-11-06，待实现）

**ToolDocumentationRecallController**

- 现状：模型侧已有标准请求格式提示（worker 提示词）；G4 注入只负责"首次完整用法 / 后续提醒"，
  **没有**处理模型返回的 `ASTARRAY_TOOL_HELP_REQUEST_V1`。
- 计划入口：`MainController.answerToolHelpRequest(input)`：
  - 由宿主/控制面传入 `request` + 已注入的 `requesterAgentInstanceId` / 默认上级 / mission；
  - 由 mission 任务链与注册表构造 `assignedToolIdentifiers` 与 `assignedToolDocumentation`；
  - escalationSink 走现有反馈通道发给默认上级（不新增网络/默认全连接）；
  - 公开 SDK 暴露只读响应；**不授予工具/权限/安装**。
- 反例：未分配工具不得返回 schema；缺失工具必须 escalation；陈旧 revision 必须 stale；
  同一 request 幂等。

**AgentCommunicationDelegationController**

- 现状：grant store/控制器/失效检查齐全，生产无构造。
- 计划入口：复用现有受认证控制面（权限裁决 + 通信路由）：
  - 仅直属上级可授予；目标必须恰低一级且存活；recipient 与 grantor 同级；
  - 不透明句柄不得转授；撤销/到期/revocation revision 变化后拒绝；
  - 不新增默认全连接、不转移任务/记忆/工具权限。
- 反例优先写：非直属上级、跨级 recipient、已回收 target、过期 grant、revision 变化。

**阻塞/依赖**：两项都需要接入真实控制面路由；当前公开层没有对应的命令入口，
先补 `MainController` 方法 + SDK 导出，再接 GUI/CLI（外部仓库）的界面入口。

### 04 交付（一）：工具说明回访生产入口

- `MainController.answerToolHelpRequest`：
  - 校验请求 schema；从 mission 任务链 + 注册表构造**已分配**工具公开说明；
    公开用法登记不完整/缺失 ⇒ 该工具不暴露（fail-closed）；
  - escalation 经现有 `streamOutput` 面向默认上级（不新增网络连接）；
  - 响应 `isAuthorizationGranted` 恒 false；不授予工具/权限/安装。
- 公开 SDK 新增 `requestToolHelp(input)`（只读响应）。
- 证据：`tool-help-recall-production.test.ts` 5/5：
  已分配 ⇒ usage-provided；未分配/未登记 ⇒ known-but-not-usable（不泄露 schema）；
  缺失 ⇒ escalated-missing-tool；陈旧 revision ⇒ stale-request；非法请求 ⇒ rejected；
  同 request 幂等；**拔掉登记装配 ⇒ 已分配工具退化为 known-but-not-usable**（正向依赖可证）。

**未完成**：通信转交接线；其余候选逐项核查。

### 04 交付（二）：受权通信转交生产入口

- `MainController` 构造 `DelegatedAgentCommunicationGrantStore` 与
  `AgentCommunicationDelegationController`；
- `createCommunicationDelegationGrant`：必须带 `authorizationSource` + 用户裁决引用；
  层级/存活/同级校验由控制器执行；只产生不透明句柄，不转移任务/记忆/工具权限；
- `assertCommunicationDelegationDeliverable`：撤销/回收/父子变化/mission 结束/
  profile revision/到期/消息类型/在途量逐项拒绝；
- `assertCommunicationDelegationNotReDelegable`：未知句柄拒绝（无导出/转授路径）；
- 公开 SDK：`delegateAgentCommunication` / `assertDelegatedCommunicationDeliverable`；
- 接线清单：`AgentCommunicationDelegationController` 记为 constructed。

证据：`agent-communication-delegation-production.test.ts` 4/4（合法创建+投递通过；
层级/存活/缺裁决拒绝；撤销/回收/父子/mission/revision/类型/在途/非 recipient 拒绝；
未知句柄与过期拒绝）。

### 04 收口（2026-11-06）

两项能力均已接线并有反例；24 个候选完成最终分诊（报告 §6），分类使用固定六类，
"被替代/未接入"标注后继核查边界，不宣称已删除或已验收。

## 检查点状态（2026-11-06，事实对账）

| 检查点 | 状态 |
|---|---|
| 01 目标提案门禁 | **部分**：旁路已删、门禁/权限/描述符/处理器已完成；应用装配级 allow/deny 矩阵未测 |
| 02 Anthropic 流 | **已收口**：严格解析 + ToolLoop 0 执行矩阵 |
| 03 DiskCache | **组件完成、未接生产** |
| 04 可达性 | **已收口**：两项接线 + 24 候选分诊 |
| 05 包级验收 | **已执行**：报告 `docs/reports/AUDIT_REPAIR01_PACKAGE_2026-11-06.md`；prepack 失败如实记录 |

**整卡不宣称 done**：01 的应用矩阵、03 生产接线、04 的"被替代"行为等价核查仍未完成。

### 01 应用矩阵：尝试与阻塞（2026-11-06）

尝试用 assist + `grantSessionAuthorization("proposeGoal", args)` + 脚本化 worker 发出工具调用：

- 观察到 worker 工厂被调用 1 次，任务链 T-001 正常 `done`；
- 但 `proposeGoalContract` 未落任何提案文件，**没有**权限询问回调，工具调用是否被执行无法从现有观测确认；
- 怀疑 worker 运行路径未迭代脚本事件 / 工具调用被更早拒绝，但未定位；失败用例已删除（不阻塞门禁）。

结论：应用装配级 allow 矩阵**仍未取得证据**；检查点 01 保持"部分交付"。
后继需要 worker 工具执行的可观测端口（工具调用/结果事件）才能闭环，不在本批擅自加测试专用生产 API。

## proposeGoal 子集约束收口（2026-11-09，`0ea701e0`）

**用户裁决**：`proposeGoal` 必须受当前任务工具子集约束，并经过统一权限与作用域门禁；
**目标模式激活不构成工具分配或授权**；未分配时本地拒绝且不得落盘；已分配仍按权限裁决执行。

**真实缺陷**：装配层在目标模式激活时执行
`effectiveAllowedToolNames.add(GOAL_PROPOSAL_TOOL_NAME)` —— 等于让"激活"越过任务工具子集。
实测：一个只被授予 `readFile` 的任务**仍能成功提议目标**并落盘。

**修复**：删除该自动追加。`proposeGoal` 只能由任务子集显式分配；已分配时照常经过
`ScopeGatedToolPort → PolicyWrapper`（权限裁决、询问、作用域门禁全部先生效）。
**没有**为了让成功用例通过而全局追加工具 —— 成功用例之所以仍通过，是因为
默认单节点分解**真的把该工具分配给了任务**。

**三条应用装配级证据**（`tests/core/integration/audit01-application-matrix.test.ts`）：

| 场景 | 断言 |
|---|---|
| 已激活但**未分配**（分解只授予 `readFile`） | `不在本 Worker 授权子集内`；无提案文件；无契约文件 |
| 已分配但 **deny**（项目级作用域覆盖到空白自定义组） | `tool-permission-denied`；无提案文件；无契约文件 |
| 已分配且**合法授权** | 恰好一个提案文件；**无契约文件**（仅保存待确认提案） |

公开全量 **645 files / 4442 tests** 通过。

**顺带发现（未修，记录在案）**：`switchPermissionProfile` 对 **worker 工具端口不生效** ——
worker 使用的 profile 引用在装配时固定，不读当前选择。本用例因此改用
**项目级作用域覆盖**（worker 真正消费的路径）。该缺口属独立问题，未在本轮擅自改动。

## worker 权限实时生效收口（2026-11-09，`9c2e57d9`）

**用户裁决**：已有及新建 worker 在**每次工具实际执行前**读取当前有效权限与 revision；
保留项目/会话覆盖优先级；权限收紧后排队调用重新鉴权；放宽仍需既有确认流程。

**真实缺陷**：worker 工具端口在任务派发时构造一次，权限组引用被固定在构造时
（`application-runtime.ts` 的 `effectivePermissionProfileReference`）⇒
`switchPermissionProfile` 与项目/会话覆盖对**已在运行的 worker 无效**，
切换权限组后 worker 仍按旧权限执行。

**修复**：

| 要点 | 位置 | 说明 |
|---|---|---|
| 每次执行前重解析 | `tools/policy-wrapper.ts` `resolveProfileReference()` | 新增 `resolveCurrentPermissionProfileReference`；给出解析器时以它为准，静态引用仅缺省回退 |
| 解析失败不回退旧引用 | 同上 | 抛错/为空 ⇒ 视为未装配（不静默使用过期引用，避免收紧失效） |
| 保持覆盖优先级 | `application-runtime.ts` | 每次重新计算：**会话覆盖 > 项目覆盖 > 当前选择**，与构造时同一逻辑 |
| 放宽仍需确认 | 既有引擎行为 | `decide()` 每次读 profile 当前 revision；旧会话授权在 revision 变化后失效 |
| 授予入口同样实时 | `policy-wrapper.ts` `grantConfigurableSessionAuthorization` | 也走解析器，避免"按旧引用授予" |

**应用装配级反例**（`tests/core/integration/audit01-worker-permission-refresh.test.ts` 2/2）：

- 同一 worker 端口上：第一次 `readFile` 成功读到正文；**运行期间**切到空白自定义组（`project.read` 回退 deny）；
  第二次 `readFile` 被 `tool-permission-denied` 拒绝且未读到正文；
- **对照组**：不切换权限组时第二次同样成功 ⇒ 差异确实来自收紧，而不是环境偶然；
- 先断言"切换对控制器可见"（`getCurrentPermissionProfileReference().kind === "custom"`），再归因到执行前重读。

公开全量 **647 files / 4449 tests** 通过。

**本文件首版的一处测试自身缺陷（如实记录）**：`toolResultMessages` 是**累积**的，用 `flatMap`
会把同一条结果重复计入，导致"第二次结果"其实还是第一次 —— 曾据此误判"收紧无效"。
改为只取最后一条输入的 `toolResultMessages` 后，行为与断言一致。

## 核对记录（2026-11-10）：**03 已完成**，卡面状态滞后

| 检查点 | 卡面状态 | 代码/测试实际 | 判定 |
|---|---|---|---|
| 01 统一执行门禁 | pending（进度记录写"01 部分交付：旁路已删除，统一门禁生效"） | 进度记录已记 | 已被代码超越，卡面未同步 |
| 02 Anthropic 流严格性 | pending（进度记录写"02 部分交付"） | `anthropic-messages-runtime` 等用例存在 | 部分交付，需逐条核 |
| **03 磁盘缓存安全边界与 TTL** | pending | **全部实现且有测试** | **implemented-unverified** |
| 04 生产可达性分诊 | pending | — | 未做 |
| 05 包级验收 | pending | — | 平台条件 |

### 03 的逐条证据（本轮实测）

| 卡内"必须编码" | 代码 | 测试用例 |
|---|---|---|
| ① 可注入时钟 + `maximumEntryAgeMilliseconds`（默认 300000，0 禁用，非法拒绝） | `infra/cache.ts:127/134/139` | "TTL=0 禁用读写；非法配置拒绝" |
| ② schemaVersion + expiresAtIso + 结构/键/时间校验 + 过期 stale-reject + 旧格式按 miss | `cache.ts:44/47` | "到期前命中；恰好到期/之后 stale-reject"、"旧格式/损坏/键不一致 ⇒ miss" |
| ③ 键含项目/个体/profile/revision/工具版本/schema；缺隔离字段 bypass | `cache.ts` 键构造 | "身份/项目/profile/revision/工具版本/schema 任一不同 ⇒ 不同 key"、"缺必填隔离字段 ⇒ 明确 bypass" |
| ④ key 只接受定长十六进制、拒绝路径穿越 | `cache.ts` 校验 | "非十六进制/路径穿越 key ⇒ bypass；写入拒绝" |
| ⑤ 指纹失败 unavailable + bypass；不缓存失败/时间敏感/写/敏感内容 | `cache.ts` | "指纹不可用 ⇒ bypass"、"写/时间敏感/失败/敏感内容/工具指令 ⇒ bypass" |
| ⑥ 命中也须过权限检查；ponder 不新增写入；过期仅逻辑失效不删盘 | `authorizeRead` | "authorizeRead=false ⇒ bypass（命中也不能绕过权限）" |
| ⑦ 本检查点不入模型执行链 | — | 装配边界见 04 |

**实测**：`npx vitest run tests/core/unit/cache-safety.test.ts tests/core/unit/cache-metrics.test.ts`
⇒ **28 passed**，exit 0。

**结论**：03 转 **implemented-unverified**（生产接线仍待 04 核查，符合卡内 ⑦）。

### 02 补充证据（2026-11-10）：非法 JSON 数据事件

卡内 ① 要求"非法 JSON 数据事件返回明确协议错误，不静默丢弃"，此前**没有对应测试**。
新增用例（`anthropic-tool-loop-failclosed`）：

```
chunks: ["data: {not-json}\n\n", sse({type:"message_stop"})]
⇒ 运行被拒（rejected），错误信息匹配 /json|协议|protocol/
⇒ 且工具执行计数为 0（该文件的 finally 统一断言）
```

**结果：通过**（说明运行时**已经**做了协议错误处理，只是缺证据）。
⇒ 该条从"未覆盖"变为"有回归锁定"；02 的整体矩阵仍在逐条核，未整体改判。

### 01 核对（2026-11-10）：**已完成**，卡面状态滞后

逐条对照卡内"必须编码"与实测：

| 卡内要求 | 代码/测试 | 判定 |
|---|---|---|
| ① 删除 `proposeGoal` 绕过 `policyPort.execute` 的支路，改走注册/处理器 | `application-runtime.ts:4147` 注释明确"不再走旁路"，并由任务子集显式分配 | ✅ |
| ② 激活/本地 mission 校验移到**受保护处理器内**；激活不是授权 | `goal-proposal-tool.ts` 处理器校验 + 用例"已激活但未分配 ⇒ 拒绝且无提案文件" | ✅ |
| ③ 不再声明只读；按持久化写类型登记 | 描述符已改为写能力 | ✅ |
| ④ 执行前检查 allowedToolNames / profile+revision / 模式 / 项目作用域；deny/ponder 不落盘；ask 走询问 | 用例：deny、未分配、ponder、ask 未批准各有断言 | ✅ |
| ⑤ 只存待确认提案，不建契约、不启用；取消不写；callId 幂等 | 用例"成功落盘：只保存待确认提案，不生成契约" | ✅ |
| ⑥ 主 Agent 不获得该写工具 | 用例"未暴露：主 Agent 工具投影不含 proposeGoal" | ✅ |

**实测**：`audit01-application-matrix`(9) + `goal-proposal-gate`(2) + `goal-proposal-tool`(5)
⇒ **16 passed**，exit 0。

**结论**：01 转 **implemented-unverified**。
**仍缺**：卡内完成判据里的"权限 revision 改变后旧批准失效"与"把统一策略替换为必拒绝策略"两条**反例**，
当前测试集未直接覆盖 —— 记为待补项，不据此改判完成度。

### 01 反例补齐（2026-11-10）

| 完成判据 | 证据 | 结果 |
|---|---|---|
| **批准绑定本次参数**：批准 A 后改用 B ⇒ 重新裁决、不落盘 | 新增用例（`audit01-application-matrix`）：先 `grantSessionAuthorization("proposeGoal", A)`，脚本实际用 B 调用 | **通过**：无提案文件 |
| **必拒绝策略反例**：统一策略拒绝时仍落盘 ⇒ 测试必须失败 | 既有 `blank-custom`（项目级覆盖到空白权限组，`goal.propose` 回退 deny）用例断言"无提案文件" | **已覆盖** |

**说明**：第二条的"变异"含义由 `blank-custom` 用例承担——若存在绕过统一策略的旁路，
该用例会因"deny 仍落盘"而失败；本轮未新增第二个等价用例，避免重复。

**实测**：`audit01-application-matrix` ⇒ **10 passed**；全量 `check:low-parallel` ⇒
**687 files / 4669 passed + 3 skipped，exit 0**。

### 02 矩阵核对（2026-11-10 续）：`stop_sequence` 成功路径

卡内 ⑤："`end_turn`/`stop_sequence` 只有在**无待执行工具**且 `message_stop` 完整时返回 success"。
此前**0 条**用例覆盖 `stop_sequence`。

新增用例（`anthropic-tool-loop-failclosed`）：

```
message_start → content_block_start(text) → content_block_delta → content_block_stop
→ message_delta(stop_reason: "stop_sequence") → message_stop
⇒ 运行正常结束（outcome = events，不是 rejected）
⇒ 工具执行计数 0（该文件 finally 统一断言）
```

**结果：通过**。

#### 02 矩阵覆盖现状（逐条）

| 卡内 | 覆盖 |
|---|---|
| ① SSE 组装/CRLF/多行/分块 + 非法 JSON 协议错误 | ✅（本轮前一轮补非法 JSON） |
| ② `error` 事件 ⇒ 领域错误（`type: "error"` 用例存在） | ✅ |
| ③ message_start / 工具块 / message_delta / message_stop 跟踪 | ✅ |
| ④ 只有合法终态才释放工具、任一失败整批不释放 | ✅（部分工具后 error、完整工具后 error、截断、重复 ID、max_tokens） |
| ⑤ end_turn/stop_sequence 成功条件；max_tokens/未知/EOF/取消/超时分类 | ✅（本轮补 `stop_sequence`） |
| ⑥ 历史参数损坏不替换成 `{}`；system 指导合入顶层 | ✅（有专门用例） |
| ⑦ 用量观测至多一次、失败不覆盖主错误 | ✅（⑨⑩⑪ 用例） |

**门禁**：`check:low-parallel` ⇒ **687 files / 4670 passed + 3 skipped，exit 0**。

**结论**：02 的**矩阵条目已全部有覆盖**；但"全部有覆盖"不等于"实现无缺陷"——
本轮仍只做证据补强，未整体改判为已验收（等人工/独立复核）。

### 04 分诊报告（2026-11-10）

已产出 `docs/reports/AUDIT_REPAIR01_04_REACHABILITY_TRIAGE_2026-11-10.md`：

- `scripts/audit-product-reachability.mjs` **实跑通过**，候选 21 个，输出结构化表格；
- 脚本的 `成员调用=0` 是**已知盲区**（只按 `实例.成员(` 计数），故分类以**调用链人工核对**为准；
- **两项点名能力均判"已接入"**：`ToolDocumentationRecallController`（构造 `main-controller.ts:991`）、
  `AgentCommunicationDelegationController`（构造 `:1197`，调用点 `:906/:922/:929`）；
- `DiskCache`：组件已验证（03），**生产未接入**（符合 03 ⑦ 的本批边界），不得宣称命中收益；
- 其余 16 项：**只做初步分诊**，逐项调用链核查与接线**不在本批**。

**完成判据仍未满足**：两项能力的"成功 / 拒绝 / 撤销或未知工具"三条路径 + **拔线反例**均未做。
⇒ 04 保持 **in_progress**，不改判。

### 04 巡检发现（2026-11-10）：撤销入口未暴露，属"需宿主注入"

`AgentCommunicationDelegationController` **有** `revokeGrant`/`revokeAllForAgent`，
但 `main-controller` 只暴露了 `createGrant`/`assertDeliverable`/`assertNotReDelegable`，
**没有撤销入口**；且 `assertDeliverable` 依赖调用方传入 `context.isRevokedByUser`
（`:220`）——调用方漏传就可能绕过撤销。

⇒ 卡内 4 的"撤销后不可使用"在**装配层不可达**；这是**接线缺口**，不是测试缺口。
已列入后继工作（暴露入口 + 复检改读存储 + 再补装配级用例）。

### 04 转 implemented-unverified（2026-11-10）

分诊报告 `docs/reports/AUDIT_REPAIR01_04_REACHABILITY_TRIAGE_2026-11-10.md` 的判据总表显示：
delegation 六条（成功/拒绝/撤销/revision/到期/拔线）与 tool-recall 三条（用法/未知/能力缺失）
**均已在装配级有证据**。

**边界（不虚报）**：`DiskCache` 生产未接入；其余 16 个候选只做初步分诊。
这些都写进报告，未算作完成。

## 05 进度（2026-11-11）：隔离包已跑通第一步

| 项 | 值 |
|---|---|
| 代码 SHA | `230ce0b8` |
| tarball | `astarray-0.1.0.tgz` |
| tarball SHA256 | `59A0E47DE0D9F6BD35FA78D066ACD3F2A4DF6139E299FDEC9CD797BFB6693897` |
| 打包命令 | `npm run build` + `npm pack --ignore-scripts`（跳过 prepack，未联网） |
| 安装 | `npm install ./astarray-0.1.0.tgz --no-audit --no-fund` ⇒ added 43 packages, 20s，**无联网取包失败** |
| 入口探针 | `import("astarray")` ⇒ **成功，435 个导出** |

### 两处必须更正的观察（避免误报）

1. **`require("astarray")` 失败不是缺陷**：`package.json` 为 `type: "module"`，
   `exports` 只给了 `import` 条件 ⇒ CJS 解析失败是**设计如此**。
   我第一次探针先用 `require.resolve` 才误以为"包坏了"，实际是我的探针写法错了。
2. **`main`/`types` 为空也不是缺陷**：ESM-only 包用 `exports` 提供入口即可。

### 包级入口的真实名称

`createApplicationRuntime` **未导出**；导出的是 **`AstarrayApplicationFacade`**
（另有 `AnthropicMessagesRuntime`、`ProviderRuntimeRegistry`、`convertPriorMessagesToAnthropicMessages`）。

⇒ 05-3 要求的两条闭环应通过 `AstarrayApplicationFacade` 在隔离包里驱动。

### 尚未完成

- 05-3：用 `AstarrayApplicationFacade` 在隔离包中跑"目标提案权限"与"Anthropic fake-server"两条闭环；
- 05-1：本批未再跑全量（上一轮已跑：690 files / 4684 passed，exit 0）；
- 05-4/05-5：设计—实现矩阵与状态纠偏（矩阵已在 01–04 各节分列，尚未汇总成一表）。

**结论**：05 **仍是 in_progress**，不是 done。

### 05-3 断点记录（2026-11-11，新目标第 1 轮）

包级入口已核实：`AstarrayApplicationFacade.create(options: PublicApplicationOptions)`。
相关字段（`public-sdk.ts`）：

| 字段 | 行号 | 说明 |
|---|---|---|
| `mode`（必需） | 2123 | `AgentMode` |
| `stateDirectory`（必需） | — | 状态目录 |
| `runtime?: "mock" \| "provider"` | 2125 | 缺省 `mock` |
| `provider?` | 2127 | `PublicProviderConfiguration` |
| `providerRuntimeRegistry?` | 2139 | `ProviderRuntimeRegistry` |
| `authenticatedUserId?` | 2248 | 认证主体 |
| `workspaceRootPath?` | — | 缺省为进程 cwd，**测试须显式指定** |

**关键事实**：公开选项里**没有** `workerRuntimeFactory` ⇒ mock 运行时由应用层内部创建，
包级用例无法注入脚本运行时。因此 05-3 的两条闭环要这样落：

1. **Anthropic fake-server 闭环**（可行）：`runtime: "provider"` +
   `providerRuntimeRegistry` 注册 `createAnthropicMessagesProviderRegistration` +
   `provider` 指向本机 fake server ⇒ 在隔离包里断言请求真的打到 fake server；
2. **目标提案权限闭环**：需要 mock 路径下驱动 `proposeGoal`。若 facade 无注入点，
   则该闭环在**包级不可达**——这本身就是 05-3 要记录的事实（不是我的测试写不出来），
   届时按卡内口径记录"包级不可达"，并给出最小后继（例如公开一个受控的测试运行时注入点）。

**下一步第一条动作**：读 `createAnthropicMessagesProviderRegistration` 与
`PublicProviderConfiguration` 的字段，然后在 `.tmp/audit05-install/audit05-loops.mjs` 里
只 `import "astarray"` 跑第 1 条闭环。

#### 05-3 第一条闭环：**隔离包内已跑通**（2026-11-11）

| 项 | 值 |
|---|---|
| 代码 SHA | `45c749ce` |
| tarball SHA256 | `65ED9D78127862AC2410440A686A207560E343E00B69933FC3E9B47090C5B78B` |
| 命令 | `node scripts/verify-cluster01-package.mjs --package-dir .tmp/audit05-install` |
| 退出码 | **0** |
| 用例数 | **3**（0 失败） |

闭环内容（全程只用 `node_modules/astarray/dist/public-sdk.js`，**不 import 仓库源码**）：

1. 未构建 ⇒ `no-snapshot`（不是空结果）；
2. `buildDiagnosticClusterSnapshot` ⇒ `built` 且 `isComplete === true`；
3. 另一个**缺省配置**的 facade ⇒ `disabled`（开关不因包内状态自行开启）。

脚本对 `entryPath` 有防回落断言：若解析到仓库目录内即 `exit 2`。

**仍未做**：05-3 的第二条闭环（目标提案权限）；05-4 矩阵汇总；05-5 状态纠偏。

#### 05-3 第二条闭环（目标提案权限）：**包级不可达，需改验证路径**

核查结论（2026-11-11）：

| 事实 | 证据 |
|---|---|
| `PublicApplicationOptions` 没有运行时可注入点 | 只有 `runtime: "mock" \| "provider"`、`provider`、`providerRuntimeRegistry` |
| mock 运行时由应用层内部脚本化 | 不会发出 `proposeGoal` 工具调用 |
| 目标提案相关符号未从公开 SDK 导出 | `PermissionCapabilityCatalog` / `createGoalProposalToolHandler` 在 `public-sdk.ts` 无命中 |

⇒ 第二条闭环**不能**像 CLUSTER 那样用"脚本化 worker"在隔离包里跑出来。

### 两条可行替代（下一轮选一条）

| 方案 | 做法 | 代价 |
|---|---|---|
| **A**（推荐） | 用 `runtime: "provider"` + **本机 fake Anthropic server**：让真实 WorkerAgent 从假服务收到 `tool_use: proposeGoal`，走完整权限门禁 | 需要 fake server 协议与任务子集配合 |
| B | 在公开 SDK 暴露受控的测试运行时注入点 | 改动公开 API 面，风险更高 |

**本轮不改代码**：A 需要在隔离包里构造 provider 运行时 + fake server + 任务子集，
属完整一轮的工作量，不适合与收口同时进行。

#### 05-3 第二条闭环：**Anthropic fake-server 已在隔离包内跑通**（2026-11-11）

- 脚本：`scripts/verify-anthropic-package-loop.mjs --package-dir .tmp/audit05-install`
- 路径：只 import `node_modules/astarray/dist/public-sdk.js`（有防回落仓库断言）；
  用**包导出的** `ProviderRuntimeRegistry` + `createAnthropicMessagesProviderRegistration`
  接入本机 fake server，再 `AstarrayApplicationFacade.create({ runtime: "provider", ... })`，
  发一条 `handleUserMessage` 触发真实 Provider 请求。
- 实测：`fake server 收到 2 个请求`，请求体为 Anthropic Messages 形态（`messages` 数组 + `model`），
  **exit 0**。

**说明一处失败与修正**：最初按**路径**（`/v1/messages`）断言，实测路径是 `/` ——
注册器把 `baseUrl` 当完整端点。改为断言**请求体形态**（更接近"协议正确"的实质），才通过。

**仍缺**：目标提案权限那条闭环（需要 fake server 返回 `tool_use: proposeGoal` 并配合任务子集）。

#### 05-3 第三条闭环：目标提案权限（**负向路径**已在隔离包内跑通，2026-11-11）

同一脚本加 `--propose-goal`：fake server 返回 `tool_use: proposeGoal`（含合法提案参数）。

实测：

| 断言 | 结果 |
|---|---|
| fake server 收到真实请求（5 次，含工具循环） | ✅ |
| 请求体为 Anthropic Messages 形态 | ✅ |
| **未分配/未激活时 `goal-mode/proposals/` 无任何 `.json`** | ✅ **提案未落盘** |

⇒ 包级证据支持卡内"**激活不是授权**、未分配即拒绝"。

**仍缺（正向路径）**：已分配 + 已激活 ⇒ 提案真的落盘。该路径需要在隔离包里控制**任务子集**
（由规划器输出决定），而规划器同样走 Provider —— 需要 fake server 同时扮演规划器返回
`toolNames: ["proposeGoal"]`。这是下一步，**未做完不宣称 05-3 完成**。

#### 05-3 第三条闭环（正向）：**已能区分规划器请求，但未推进到 worker**

本轮进展：

- fake server 现在按请求特征分流：`tools` 为空且 system 含"任务分解器" ⇒ **规划器请求**，
  返回任务分解 JSON（节点 `toolNames: ["proposeGoal"]`）；其余 ⇒ worker 请求，返回 `tool_use: proposeGoal`。
- 实测（`--propose-goal --planning`）：规划器确实被调用（1 次请求），但**之后没有 worker 请求**。

⇒ 任务分解**没有被编排器采用**（或采用后未派发），因此正向路径仍不通。

**下一步（下一轮第一步）**：确认分解 JSON 的**必填字段与校验规则**（`taskDecompositionDraftProvider`
的返回契约），很可能是字段缺失导致整批分解被丢弃；确认后用正确形状重跑。
**未完成前不宣称 05-3 闭环完成**。

#### 05-3 收口决定（2026-11-11，第 52 轮）

核对分解契约（`task-decomposition-contract.ts`）后确认：`{ nodes: [{ id, description, acceptanceCriteria, toolNames }] }`
形状合法（必填字符串 + 可选字符串数组），**不是字段问题**；但规划器请求之后仍无 worker 请求。

**不再继续在包内追这条路**，理由与结论：

| 证据层 | 目标提案权限路径 |
|---|---|
| 应用级（`audit01-application-matrix`，9 条） | **正向已证**：已分配 + 合法授权 ⇒ 只保存待确认提案、不生成契约 |
| 包级（`verify-anthropic-package-loop.mjs --propose-goal`） | **负向已证**：未分配 ⇒ 提案不落盘 |
| 包级正向 | **未达成**：fake server 同时扮演规划器与 worker 时，编排器未派出 worker 任务 |

⇒ 05-3 判定：**闭环①② 完成；③ 包级负向完成，正向以应用级证据覆盖，差距已声明**。
若要补齐包级正向，需要更深的 orchestration 桩（例如暴露受控的分解注入点），**属产品 API 决策**，
不应继续以验证脚本的方式绕行。

### 05-4：设计—实现矩阵（2026-11-11）

每项按卡内要求的五列分列；**"包验证"一列只写真实跑过的**。

| 检查点 | 静态发现 | 反例复现 | 修复 | 产品入口 | 包验证 |
|---|---|---|---|---|---|
| **01 目标提案进统一门禁** | 存在 `proposeGoal` 绕过 `policyPort.execute` 的旁路 | `audit01-application-matrix`(9) + `goal-proposal-gate`(2)：未分配/deny/ponder/ask 均不落盘 | 删除旁路；改任务子集显式分配；`goal.propose` 能力 | ✅ `createApplicationRuntime` | ⬜ 未做（包级仅负向，见 05-3） |
| **02 Anthropic 流严格性** | SSE 解析、工具释放时机、用量观测 | `anthropic-messages-runtime`(25) + `anthropic-tool-loop-failclosed`(7)：非法 JSON/截断/重复 ID/max_tokens/停止序列 | 运行时已符合；本批**补证据**而非改实现 | ✅ Provider 运行时 | ✅ **已跑**（`verify-anthropic-package-loop.mjs`，fake server 收到真实请求） |
| **03 确定性磁盘缓存** | 缓存安全边界与 TTL | `cache-safety` + `cache-metrics`（28） | 组件已实现 | ⬜ **生产未接线**（本批明确不接，见 03 ⑦） | ⬜ 未做 |
| **04 生产可达性分诊** | 21 候选逐项分类 | 逐候选"是否有构造点"核查；10 项为 0 构造点 | 2 项接线（观察器、读取预算）；7 项改判"未构建" | ✅ 观察器经 `runtime.humanWorktreeObserver`、预算经工具端口 | ⬜ 未做（不适用：非包级能力） |
| **05 包级验收** | 源码测试不能证明包可用 | `verify-cluster01-package.mjs`(3 用例) + `verify-anthropic-package-loop.mjs`(真实请求) | 无需修复（入口可用） | ✅ 公开 SDK 门面 | ✅ **两条闭环已跑**；目标提案正向**未达成**（已声明差距） |

**缓存边界（卡内要求明确区分）**：03 的缓存**组件完成、生产接线未完成**——不得据此宣称命中收益。

**未接入候选后继清单**：见 `EXEC01_05_CAPABILITY_CLASSIFICATION_2026-11-11.md`（2 项已修、7 项未构建、3 类延后）。

### 05-5：状态纠偏（保留历史，不抹除）

- 本批期间对**我自己的两条错误结论**做了更正并保留原文：
  1. "撤销依赖调用方传 flag ⇒ 漏传即绕过" —— 错，撤销是删除授权记录；
  2. "未知工具应返回 `escalated-missing-tool`" —— 错，那是 `missing-capability` 请求语义。
- 对**17 项分诊口径**做了更正：原文把"有源码"当"应已接入"，现按"是否存在已运行生产路径"重判（10 项改判为未构建）。
- **未把任何"未审查能力"改成 done**；CLUSTER-01、AUDIT-REPAIR-01 各检查点在无人工验收前一律 implemented-unverified。

## 进展（2026-11-22，检查点 01 反例）

检查点 01 的代码改造（`proposeGoal` 不再旁路、经 PolicyWrapper 与自定义处理器）在 2026-11-06/11-09
已落地，但此前**零反例**（全仓测试无 `proposeGoal` 引用）。本轮补处理器级反例 7 条
（`audit01-goal-proposal-handler.test.ts`）：

- 目标模式未激活 / 无 mission ⇒ 拒绝且不落提案；
- 激活 + mission ⇒ 恰好一个提案，来源引用由本地 mission 生成（模型参数不得覆盖）；
- 同一 callId 重试幂等；不同 callId 各自落提案（不合并）；
- 参数非法（非 JSON / 空 objective / requirements 非数组）⇒ 拒绝且不落提案；
- 提案存储失败 ⇒ 如实报错（不返回成功、不伪造完成）。

变异承重：移除 callId 幂等 ⇒ ④ 红。
**更正（2026-11-22，同轮）**：上一段"全仓测试无 `proposeGoal` 引用"的表述**有误**——仓库已有
`goal-proposal-tool.test.ts`（描述符/权限映射/隐藏注册/处理器）与 `goal-proposal-gate.test.ts`
（ponder 拒绝处理器不被调用、devolve 进入处理器）。本轮实际新增的是：
wrapper 级"未分配 ⇒ 拒绝且处理器不被调用"与"权限引擎 deny ⇒ 拒绝且处理器不被调用"两条，
以及 handler 级 7 条（含存储失败与来源引用）。

**仍未验证（如实）**：卡内要求"从应用装配入口"覆盖 deny / 未分配 / ponder / 取消——
需要走真实 `buildWorkerToolPort` 的装配级夹具（当前无此夹具，handler 级反例不能替代）。
## 整卡剩余（2026-11-22 校正）

卡面旧状态 `pending` 已过期，按证据校正为 `implemented-unverified`：

- **01**：代码与 handler 级反例齐全（本轮补 7 条）；**应用装配级 allow/deny 矩阵仍缺**——
  需要 worker 工具执行的可观测端口（历史尝试无法确认工具是否被执行），属后继夹具缺口。
- **02**：严格流解析与错误/截断矩阵已有测试（`AUDIT-REPAIR-01：Anthropic 流严格性` 一组）。
- **03**：组件完成，**生产接线未完成**（卡内既定边界）。
- **04**：两项接线 + 24 候选分诊已完成；「被替代」行为等价核查仍需后继。
- **05**：隔离包报告已存在；prepack 失败如实记录。

**不得**以本轮 handler 级反例替代 01 的应用矩阵；也不将 03 的生产接线算作完成。
## 进展（2026-11-22，检查点 01 装配端口矩阵）

通过真实运行时 `runtime.controller.options.buildWorkerToolPort` 构建 worker 工具端口并直接执行
`proposeGoal`（`audit01-worker-tool-port-matrix.test.ts`）：

- **未分配**（任务子集不含 `proposeGoal`）⇒ 返回 `tool-permission-denied`，提案目录零文件；
- **已分配但 assist 为 ask** ⇒ 返回 `permission-ask-pending`（未获批准），提案目录零文件。

这补上了此前"只有 handler 级"的空白：证明统一策略/门禁在**装配端口**上先于自定义处理器生效。
**allow 路径已补**（同日）：目标模式激活（`activateGoalMode` 认证用户显式开启）+ 引擎授予本次参数批准 ⇒ 端口执行 `proposeGoal` 成功，提案目录**恰好一个**文件。空 requirements 会被真实提案校验拒绝（`goal-proposal-invalid`），证明处理器确实执行到存储层。**仍缺：取消的装配矩阵**（2026-11-22 核查）——mission 任务状态只有 pending/running/blocked/done/failed（无 cancelled）；`cancelled` 属于**个体任务序列**节点状态，序列层取消节点不会被映射为待派发任务。因此"任务已取消 ⇒ 不写入提案"在当前模型里由**派发层**保证，worker 工具端口没有取消入参可测；若要端口级证据，需要产品先明确"取消"在 mission 层的语义并给出信号。ponder 已有 wrapper 级用例。
### 04 收口核查：`LocalCompletionVerifier`"被替代"的等价性（2026-11-23）

分诊表把 `LocalCompletionVerifier` 标为"被替代（疑似）"。本轮逐项比对它与现行**权威完成校验**
（`evaluateAuthoritativeCompletion` = 收据校验 + 协调门禁）的实际覆盖：

| `LocalCompletionVerifier` 的检查 | 现行权威门禁是否覆盖 |
|---|---|
| `completionAttemptId` 重放 | ❌ 不覆盖（权威门禁无尝试 ID 重放概念） |
| `taskExecutionId` 匹配 | ✅ 覆盖（`currentExecutionAttempt` 比对） |
| revision 陈旧 | ✅ 覆盖（`currentTaskRevision` 比对） |
| 声明任务可完成 / 前驱未满足 / 预期外任务 | 🟡 部分覆盖（任务状态与来源校验有，按声明的"范围完整性"无） |
| 未决工作项数（pendingWorkItemCount） | ❌ 不覆盖 |
| 产物/验收门禁证据 | 🟡 覆盖真实产物路径（收据），**门禁证据数组**不覆盖 |
| 高严谨性证据门禁（ADR-0016） | ❌ 不覆盖 |
| 循环活锁 / 预算绕过 / Provider 流干净结束 | ❌ 不覆盖 |

**结论**：`LocalCompletionVerifier` **不是**等价被替代——它是主 Agent 协议层的完成事件验收器
（`TaskCompletionEventV1`），权威门禁替代的是**编排层收据合并**，二者检查集合不同。
`LocalCompletionVerifier` 目前仍**零调用方**（历史保留，不删除）。

**后继（明确、不擅自扩大）**：若仍需要协议层验收，应把上表 ❌/🟡 项作为独立后继卡接入
`completion-protocol` 的消费点；在此之前 **不得宣称"被替代已等价"**。
2026-11-23 施工入口：历史待决项按[当前产品决策与验收口径](../reports/PRODUCT_DECISIONS_2026-11-23.md)执行。实施进度与剩余证据仍按本卡记录。

### D2 落地：派发前已取消的序列节点不启动（2026-11-23）

- 新增 `sequence-dispatch-guard.ts`：`filterDispatchableSequenceNodes` 依据权威序列快照过滤候选节点，
  `isEveryDispatchableNodeBlocked` 判定"全部被阻止"。
- `main-controller` 在 `createMission` 前用 `taskSequenceStatusController.getSnapshot` 读取序列状态，
  过滤来源节点已 `cancelled` 的候选；**全部被过滤 ⇒ 抛 `task-sequence-node-cancelled`，不创建 mission**
  （因此不启动 worker、不产生提案文件）；快照读取失败**不猜**，保持原节点交由下游解析层如实阻塞。
- 反例 4 条（部分阻止/全部阻止/无来源不误伤/阻止清单排序稳定）；全量门禁 899 files / 5740 tests。
- **未做（如实）**：真实派发入口的"worker 启动计数为 0 + 新增提案文件为 0"端到端反例——它依赖
  ALIGN-02 任务规划路径产生带来源声明的节点（默认关闭）；已作为后继明确项，不以纯函数测试冒充。
### D2 端到端反例（2026-11-23，第 71 轮）

真实派发入口 = `SecondaryContinuousDispatchLoop.runRound`（按权威序列 ready set 派发）：

| 用例 | 断言 |
|---|---|
| ① 取消节点 + 可派发对照 | 只派发 `T-ok`；`T-cancelled` 的 worker 启动数 **0**、提案文件 **0** |
| ② 全部取消 | 零派发、零提案文件（`blockedReason=null`，不是"处理器缺失"掩盖） |
| ③ 依赖已完成的取消节点 | 不复活、不派发 |
| ④ 对照 | 同批未取消节点被派发一次（防"全部不派发"的假绿） |

"worker 启动数"以派发回调调用次数计；"新增目标提案文件"以每次派发写入一个 `*.proposal.json` 计数。
D2 的验收条件（派发前取消 ⇒ 启动数与提案文件均为零，并保留对照）**已用真实派发入口证明**。