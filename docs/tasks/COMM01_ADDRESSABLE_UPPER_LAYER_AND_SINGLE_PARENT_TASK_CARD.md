# COMM-01：上层明确寻址与执行层唯一上级

> 2026-10-25 拆分归档：[01 审计已完成记录](archive/completed-checkpoints/COMM01_01_COMPLETED.md)。02/03 及其证据对账仍保留本卡，见[剩余项索引](SPLIT_ARCHIVE_REMAINING.md)；以下历史原文不代表最新代码全部状态。

> 状态：**COMM-01-01 done（审计交付，2026-10-10）**；**COMM-01-02 进行中（切片① 已交付，2026-10-18）**；
> **COMM-01-03 本地可证部分已 done（2026-10-24，含 tarball 隔离安装 + 真实独立进程多实例离线闭环）**；GUI 入口与跨平台证据仍未填绿（见检查点表第 88 行）。2026-11-11 另有投递复检测试、跨任务回复拒绝与重放键更正（见文内），头行"03 pending"已过期。
> 本卡仅完成设计布置与**逐条审计**，**核心能力仍未实现**、未验收。
> COMM-01-01 的审计结论见 `docs/reports/COMM01_01_AUDIT_2026-10-10.md`（逐条附代码行号）。
> 一句话结论：**2 项未实现**（唯一上级持久化归属、`reportToParent`/`requestParentHelp` 语义）、
> **1 项组件级未接线**（`AgentCommunicationDelegationController` —— 全仓 `packages/`
> 内除定义外**零引用**、未由 `public-sdk` 导出，只在单元测试里被构造）、
> **1 项部分满足**（消息信封缺接收者实例 ID / project·session / mission 引用 /
> 关系 revision / `correlationId` / `replyToMessageId`）。
> 来源：用户要求核查主/次级全连接、对象不混淆、最低级唯一上级，并绘制 README 编排图。
> 类型：增量接线与边界返修；不另建消息总线、调度器或共享记忆系统。

## 1. 当前核查结论

已有基础，但不能宣称本卡目标已完整支持：

| 位置 | 已有能力 | 尚缺证据或约束 |
|---|---|---|
| `packages/core/src/core/schemas.ts` / `feedback-process/*` | 来源、recipientId、消息 ID、幂等键、按收件人信箱和独立反馈进程 | 收件人字符串合法不代表主体存在、有权通信且处于正确项目/会话 |
| `orchestration/main-controller.ts` / `mission-orchestrator.ts` | 主控制器到 mission 调度及 Worker 执行路径 | 多具体主/次级之间受控可达的统一路由目录与端到端矩阵 |
| `orchestration/agent-communication-delegation.ts` | 具体 grantor/recipient/target、限定消息类型、期限与失效检查 | 本轮在生产源码检索到类定义，未找到该控制器的生产实例化引用；不能以组件存在声称产品已接通 |
| `orchestration/unbounded-agent-registry.ts` | UUID 个体注册、角色、mission、资源准入 | 无统一持久化父子归属字段与跨实例唯一性约束 |
| `orchestration/quaternary-lifecycle-controller.ts` | 四级记录绑定具体三级，拒绝本控制器内重复身份 | 尚不能证明所有入口、恢复和转交路径都强制唯一上级 |

本轮为静态检查，未运行全量测试；上述引用是实施入口，不是动态通过证据。沿用 T08B、T08C、PROJECT-01、RELIABILITY 已有模块，先核查在途改动，避免重复实现。

## 2. 最小语义与边界

### 2.1 “全连接”指可寻址，不指全员广播

- 同项目内主层集合 M 与次级集合 S 默认逐对双向可达，即项目内默认全连接的二部图；无需为每一条同项目边单独申请通信授权。不要求主层内部或次级内部自动全连接；身份、任务及会话可见性校验仍逐次执行。
- 单会话仍只有一个当前用户沟通主 Agent。同项目有多个会话主 Agent 时，项目内主/次级也默认可达，但不得共享或自动注入彼此的会话历史。
- 跨项目连接按需申请，必须由目标项目有权主 Agent 或认证用户授权。授权绑定源/目标项目、具体通信对象或明确项目角色范围、消息类型、用途、有效期和 revision，可撤销；限定范围内允许请求与关联回复，不构成两个项目全部 Agent 自动互通，也不可再转授权。本卡不取消 PROJECT-01 隔离，不实现多人协作或秘书功能。
- 项目主 Agent 的批准通过认证会话输出交由本地控制面落地，不新增主模型写工具；本地验证批准者确属目标项目且有权代表该项目，模型自称项目主 Agent 不构成授权。请求方不能自批目标项目授权；主 Agent 不可用时可等待或由用户批准，不自动放行。
- 全连接不赋予所有权：每个次级保留自己的所属项目与任务权威。外来主 Agent 可提出协作/查询；非所属任务发布源的指导由所属控制面检查并转成提案，不得覆盖原任务、提权或改变优先级来源。
- 主模型保持只读工具范围；输出定向提案由本地控制面认证与投递，不为主模型开放副作用发送工具。报告只入具体主 Agent 的报告索引，不自动唤醒模型。
- 通信授权不等于文件访问、复制、安装、Git 或记忆授权。放权模式也必须受通信域和有效作用域约束，不自动开通所有项目。

### 2.1.1 跨项目只读与同层建议（用户补充）

- 跨项目连接始终为只读协作：只在明确授权范围查询状态、读取资料、交换建议与关联回复；读取资料仍遵守 PROJECT-01 的资源授权，不能因通信许可读取整项目或个体记忆。
- 主与主、次级与次级允许按需建立经目标项目有权主 Agent 或用户批准的同层建议通道；不是同层默认全连接，也不改变同项目主—次级默认全连接规则。
- 最低级执行者不新增对外通信安排：三级/四级涉及跨项目同层协作时由唯一直属上级代理转达，保留双方具体来源；执行者仍只认识一个上级。
- 外来 Agent 不得直接修改目标项目文件、配置、任务偏序集、权限、Git 分支或远端；不得通过命令、工具调用、共享目录、转发消息或自动执行建议间接绕过。建议入口只登记建议/消息，不自动转为可执行任务。
- 目标项目有权 Agent 可独立采纳建议，经本地控制面建立该项目的新任务并按本项目权限执行；记录原建议来源、采纳者及任务关联。通信批准不等于执行批准，外来来源不得伪装成用户最高优先级任务。
- 只读限制也适用于放权模式；本卡不提供跨项目写入授权升级。拒绝写入时可说明“请提交建议，由目标项目处理”。

### 2.2 执行层只认唯一直属上级

> **读法提示（2026-10-22 补，源于一次真实误读）**：本节约束的是**执行层的报告/请示方向**
> （三级/四级"只向唯一直属上级请示报告"，其他协作由上级**代理转达**），
> **不是一条普遍的"谁有资格给谁发消息"规则**。
> 上层（主层↔次级层）依 §2.1 是**默认全连接**；**反馈走任务发布者的反向通道**，
> 与上下级关系无关。把本节误读成"通信授权"会**阻断**同项目主↔次级的默认可达
> —— 本会话 2026-10-18～10-20 的交付正是这么错的（详见 §6 订正）。

- 三级固定归属一个次级，四级固定归属一个三级；同一有效关系 revision 下，任务控制、求助、完成与中断报告只通过该上级。三级即使下派四级，自己的上级仍不变。
- 最低级执行者不接收上层全网目录，不选择收件人，不承担转发规划；本地工具提供 `reportToParent` / `requestParentHelp` 等语义，运行时填入唯一目标。
- 兼容旧通信转交规则：涉及三级/四级目标的跨上级句柄改为向其直属上级的协作收件箱递交请求，由上级转达；不允许第二上级直接下令。转达保留原始来源、转达者与任务关联，不冒充直属上级原创。
- 本条明确收窄旧的“可向被转交的下级直接发送 instruction”设计；旧 grant 不静默扩大或延续。迁移时失效旧直达 grant，并返回需重新路由的明确状态。
- 原上级不可用时暂停并存档，不让执行者自行找新上级。控制面在安全检查点完成对账、撤销旧关系后才可原子接管；旧消息按关系 revision 拒绝。已回收 Agent 不复用身份，创建新个体并显式 handoff。

### 2.3 防止对象混淆

- 以不可复用 `agentInstanceId` 为地址，名称、角色、模型名仅展示，不能作为路由键。
- 复用或扩展版本化信封：`messageId`、认证发送者/接收者实例 ID、源与目标 project/session、任务或 mission 引用、关系 revision、消息类型、`correlationId`、`replyToMessageId`、幂等键；禁止用模型自由文本补齐缺失地址。
- 来源由本地身份绑定；转发记录原始来源与转发链。回复沿经过校验的原请求返回路径，不按“最近对话对象”推断。
- 入队与实际投递前均检查实例、租约/生命周期、项目会话、通信授权、任务范围与 revision；目标未知、已回收、歧义或越界时明确拒绝，不回退至同名对象。
- 不自动分享记忆。附件使用现有显式选择、来源/revision/hash 绑定和接收者作用域检查。

### 2.4 效率与恢复

- 路由由本地目录和规则执行，不调用模型决定收件人。授权边按需解析，不预建 O(|M|×|S|) 信箱或连接；闲置可达边不产生模型请求。
- 接收、投递、已处理、业务完成为不同状态；重复投递复用回执，不重复插入任务。每收件人背压、有限重试、转发跳数和关联链循环检测复用现有机制。
- 不持锁等待模型、用户或网络。忙碌接收者不阻塞其他接收者；反馈单次退避 pn 上限仍为 3 小时，不解释成授权期限或无限重试。
- 关系变更与授权撤销后，在途旧消息不得落入新任务或新个体；恢复从持久化关系与回执对账，不靠重建同名 Agent 猜测路由。

## 3. 检查点与实施顺序

| 检查点 | 工作 | 必须交付的验收证据 |
|---|---|---|
| COMM-01-01 | 审计已交付并归档 | [原工作、验收要求及证据](archive/completed-checkpoints/COMM01_01_COMPLETED.md) |
| COMM-01-02（**2026-10-28：创建来源登记 / 地址完整性 / 反馈反向通道 / 经唯一上级转达 已落地；跨项目通道等仍未做**） | 扩展已有个体注册/关系存储与受控路由，接入独立反馈进程；实现按地址授权及唯一上级出口 | 同名对象、跨任务回复、越权、重复、迟到、撤销、并发绑定与恢复反例通过；旧转交不能绕过唯一上级 | **跨项目只读契约 done（2026-10-22）**：`cross-project-collaboration.ts`。①授权必须由**目标项目有权主 Agent 或认证用户**给出，**请求方不能自批**、批准者须属目标项目；②绑定源/目标项目、**具体对象或角色范围**、消息类型、用途、有效期、revision，**恒只读**、**不可再转授权**；③信封必备字段（发送/接收实例、源/目标项目、会话、mission/任务、授权 revision、correlationId、replyToMessageId、幂等键），**缺地址一律拒绝**（禁止模型自由文本补齐）；④投递前按「撤销/过期/revision/项目/发起者/范围/类型/写动作/接收者」逐项拒绝；⑤**跨项目写动作一律拒绝**（建议走建议入口）；⑥**建议采纳由目标项目自建任务**，`isExecutionApproved:false`（通信批准 ≠ 执行批准）。**19 条反例 + 3 条变异体**。**未做**：跨项目通道的真实传输（复用 COMM-01-03 的本地 mailbox/反馈进程，另轮）。 **用户 2026-10-22 决定：协作通信采用本机状态**（同一本地状态目录，不引入网络/远程通道）。 **本机传输 done（2026-10-22）**：`cross-project-transport.ts`。①**先判定后落盘**：拒绝时 `didWriteMailbox:false`（无半条消息）；②**幂等**：同 `idempotencyKey` 由本机账本（`collaboration/cross-project-ledger.json`）抑制，返回原 `mailboxSequence`；③**账本损坏 ⇒ `ledger-unavailable` 保守拒绝**（宁可拒绝也不重复投递）；④只写目标接收者 mailbox（不写其他个体）；⑤跨项目写动作在判定阶段即拒（无旁路）。**7 条反例 + 2 条变异体**。用户口径：协作通信采用**本机状态**。 **并发绑定/恢复反例 done（2026-10-23）**：`comm02-concurrent-binding.test.ts`（4 条）。①**并发登记 10 个个体 ⇒ 重启后 10 个都在**；②同 id 重复登记首次为准（幂等，不覆盖创建者）；③并发登记不同创建者互不覆盖；④**回收后重启：历史保留但不可投递**（`isDeliverableRecipient:false`、`resolveCreatorOf` 仍可追溯）。**发现并修复两个真实缺陷**：`ensureLoaded` 先置 `isLoaded` 再读盘 ⇒ **并发读者读到空表**（实测 9/10 为 null）；登记/回收的整文件写回未串行化。已改为共享 `loadPromise` + 写操作串行化。**2 条变异体**（加载竞态、回收不落盘）。 **跳数/环检测 done（2026-10-23）**：`collaboration-relay-chain.ts` + 接入 `routeCollaborationViaUniqueParent`。①默认上限 **1 跳**（与卡内建议一致），达上限 ⇒ `hop-limit-exceeded` 并**升级用户**；②**环检测**：目标已在 `visitedAgentInstanceIds` 里 ⇒ `relay-cycle-detected`（环检测优先于跳数）；③自我转达 ⇒ `self-relay`（不升级用户，属调用错误）。**6 条反例 + 2 条变异体**。 **协作收件箱 done（2026-10-24）**：`collaboration-inbox.ts`。①四态分离（received / delivered / processed / completed，另加 failed 终态）；②**重复投递复用回执、不重复插入任务**；③**每收件人背压**（超限明确拒绝并给理由，不静默丢弃；忙碌收件人不阻塞他人）；④**有限重试**（指数退避、上限转 failed，不无限重试）；⑤**转达跳数/环检测在入箱前复用**（`evaluateCollaborationRelayChain`）；⑥**授权撤销后在途旧消息不落新任务**（`markDelivered` 校验授权代）。**8 条反例 + 3 条变异体**。 **持久化/CLI done（2026-10-24）**：`collaboration-inbox-store.ts`（每收件人一文件、原子替换、`beforeCommit` 复核 revision、**损坏不覆盖**、重启可恢复 `fromSnapshot`）+ `inbox-command.ts`（`astarray inbox list --recipient … [--state …] [--json]`，只读；未保存过明确写「空 ≠ 无消息」，损坏退出码 2）。**5 条存储反例 + 4 条 CLI 反例 + 4 条变异体**。投递通道（真正发出去）仍未接线。 **投递通道 done（2026-10-24）**：`collaboration-inbox-delivery.ts`。①经可注入传输端口投递，成功即 `delivered` 落盘；②失败按指数退避**有限重试**，耗尽转 `failed` 且**不再发送**；③授权代变化**跳过**（不落新任务）；④落盘 `revision` 冲突时报告冲突并**放弃写入**（不覆盖他人更新）；⑤不持锁等待传输。**6 条反例 + 3 条变异体**。独立反馈进程接线仍未做。 **反馈进程映射 done（2026-10-24，用户批准扩展 a + 前缀 b）**：`collaboration-feedback-mapping.ts`（payload.kind=`collaboration-request`、recipientId=`agent:<agentInstanceId>`、idempotencyKey=messageIdentifier、priority=instruction）+ `collaboration-feedback-transport.ts`（enqueue 成功 = 已入队，入队 ≠ 收件人已处理；进程不可用 ⇒ 不标投递）+ `collaboration-outbox-transport.ts`（本地队列，幂等写入）+ `astarray inbox deliver --recipient … [--transport file-outbox] [--json]`（无收件箱/损坏/冲突 ⇒ 退出码 2）。**5 条反例 + 3 条变异体**。真实 fork 接线仍未做。
| COMM-01-03（**本地可证部分 done 2026-10-24**） | 接入共用 SDK/CLI/TUI/GUI 消息路径与只读拓扑/投递状态查询；冻结包验收并更新 README 实线/虚线 | 公共入口真实多实例离线闭环、独立进程和重启证据、tarball 隔离安装通过；未测试入口/平台不填绿 | **2026-10-20 R111 交「只读拓扑/投递状态」判定层**：``collaboration-topology-view.ts`` + ``buildCollaborationTopologyView``：①**无上级 ⇒ isOrphaned 且不可投递**（不猜上级）②**A→B→A 环 ⇒ 环内全部不可投递**且 ``hasCycle:true``③上级停用 ⇒ 不可投递④目标未登记 ⇒ ``dropped`` 如实计数⑤转达缺原来源 ⇒ ``isTraceLost``⑥``pausedCount``/``droppedCount`` 分开计⑦视图 ``isWritable:false`` 且**只含标识、不含正文**。**7 条反例 + 2 条变异体**（孤立者也可投递／隐藏追溯丢失）。**未做**：共用入口的真实多实例离线闭环与重启证据、tarball 包验收（本检查点仍 pending） | **多实例离线闭环 done（2026-10-22）**：`scripts/verify-comm-package.mjs`（`npm run verify:comm-package`）对**已安装 tarball** 用 `fork` 驱动真实独立进程 `dist/feedback-process-entry.js`：版本化 IPC `hello → enqueue → deliver`；**收到 deliver 后不 ack 直接 SIGKILL**（崩溃）⇒ 重启后 `replay` **重放同一条**（不丢）；ack 后再 `replay` 不返回该条（不重复）；**另一接收者只收到自己的消息**（隔离）；`shutdown → shutdownComplete` 优雅关闭；持久化 journal 只剩未确认消息。**本次还修掉一个真实缺陷**：journal 的 `enqueue/markDelivered/ack` 读改写未串行化，并发时**丢更新**（实测并发入池 3 条只落盘 1 条、ack 后消息复活）——已按实例串行化，并补 3 条并发反例。**默认口径（待用户确认）**：多实例共享同一本地状态目录；不引入网络/远程通道。

顺序固定为 01 → 02 → 03；每轮一个检查点，超过三小时拆成可构建小检查点。正在改公共 SDK、反馈协议或恢复模块的任务先收口再串行合入；本卡不要求中断当前 coder，也不自动领取 PROJECT/SMART 等任务。

## 4. 测试方案

1. 上层：同项目用 2 个会话主 Agent、2 个具体次级验证默认四对双向可达且无逐边授权弹窗；不同会话只各保留一个沟通主 Agent，不泄露会话历史。跨项目未授权边拒绝，分别验证目标项目主 Agent 批准、用户批准两条路径；源项目主 Agent 自批、冒充目标项目主 Agent、越范围与转授权均拒绝。撤销或到期只影响对应授权边，在途消息复检；另覆盖默认单主多次级。
2. 防混淆：相同名称/模型/角色，不同实例和项目；交错请求、乱序回复、同 messageId 重放、伪造来源、过期关系、目标回收、不同任务复用 correlationId。断言精确目标与任务、无串档。
3. 唯一上级：两个次级并发绑定同一三级只允许一个；两个三级竞争四级同理。非直属上级直发、旧转交句柄、叶子直联兄弟或越级求助均拒绝或经正式代理路由；不得要求叶子模型自行判断对象。
4. 生命周期：投递前撤销、持久化后未投递崩溃、投递后 ack 丢失、旧进程恢复、接管中断、原上级离线。允许可恢复等待，不得双上级、重复业务副作用或错认已完成。
5. 成本与公平：N 个空闲可达 Agent 不产生 N² 初始化/广播调用；叶子提示不含全网目录。用确定性计数和虚拟时钟验证忙碌接收者不饿死其他对象、循环有界、队列可恢复，不设脆弱毫秒性能阈值。
6. 验收执行：使用已有依赖和本地 fake Provider；`npm run check`、coverage 与安全专项、`npm pack`、`verify-package.mjs` 和 `smoke-install.mjs`（按实际脚本参数传入 tarball）。证据记录 commit/dirty、运行 ID、平台、退出码、tarball SHA256 和未满足项。真实服务需另行费用授权，人工体验不由自动断言代签。
7. 跨项目只读：授权后主—主、次级—次级查询/建议可达；直接写文件、改配置/队列、推送 Git、夹带执行命令、用建议自动触发修改均拒绝，在放权模式下也相同。目标项目独立采纳后才按本地权限形成执行任务；来源与优先级不冒充用户。三级/四级同层建议只能由唯一上级代理，不能生成第二指挥关系。

## 5. 完成口径与注意事项

- 通信成功不等于任务成功；报告入档不等于已注入主模型上下文。
- 不新增全局共享 Agent 记忆或自动全员广播；不把本卡当跨项目资源通行证。
- 改动既有文件按仓库规则保留 pre-image；不得覆盖其他 Agent 的未提交工作。生产变量名完整明确，时间变量标单位，布尔名称遵循既有前缀规范。
- 本卡只有三个检查点全部满足才可 done；仅 schema/控制器/单测完成不能宣布产品全连接可用。平台、人工或包证据缺失按范围单列。
- 阶段验收通过后仅提交自己的文件，再按仓库常设规则尝试 push，最多 5 次；不夹带其他人的改动。

---

## 6. 实施进展

> ## ⚠️ 2026-10-22 重大订正：§6.1–§6.3 描述的是**错误模型**，已作废
>
> 依据 `docs/AGENT_COMMUNICATION_OVERVIEW.md` §35–54 与用户澄清，
> 我在 2026-10-18～10-20 交付的内容**基于错误模型**，三处错在：
>
> | 我实现的（错） | 设计实际要求 |
> | --- | --- |
> | "唯一上级 = **通信授权**"：一个子只能有一个上级、**只允许直属上级投递** | **同项目主层与次级层默认全连接**（不逐边申请通信授权）；跨项目按需、仅主—主/次级—次级建议通道须授权；三级/四级只向唯一直属上级**请示报告**，其他协作由直属上级**代理转达** |
> | 把投递授权挂在"上下级"上 | **反馈不按上下级关系走**：默认走**任务发布者的反向通道** |
> | 绑定记录 = 手工绑定/释放/抢占 | 绑定记录是**创建时由创建工具自动登记**的来源事实、**由创建工具一致管理**；**不是**通信授权 |
>
> **后果**：那套 `isDeliveryAllowed`（只认直属上级）会**阻断同项目主↔次级的默认可达**
> —— 不是门禁，是**功能性破坏**。
>
> **已订正**（`97cd007`）：模块改为"**创建来源登记**（谁创建了谁）+ **地址完整性**
> （**无绑定记录 ⇒ 直接拒绝**）"；删除 `bindChildToParent`/`isDeliveryAllowed`/
> `releaseChild`/`markParentRecycled` 等错误语义；投递钩子改为
> `isRecipientAddressKnown`、结果变体改为 `recipient-not-a-known-agent`；
> 删除 3 个错误模型测试文件（含断言"别人的下级不得投递"的用例），
> 新建 2 个正确语义套件（22 条，其中 2 条专门**回归**首版错误：
> 同级/跨创建者、任意已登记主体之间**必须可投递**）；变异清单同步订正 ⇒ 7/7 被拦下。
>
> **⇒ 下面 §6.1–§6.3 仅作为"我错过什么"的历史记录保留，不得据其判断现状。**
>
> **本卡主体仍未做（订正后更清楚）**：跨项目主—主/次级—次级授权通道；
> 三级/四级经唯一上级**代理转达**；**任务发布者反向通道**的反馈路由；
> 受控路由目录与端到端可达矩阵；旧转交迁移；COMM-01-03 全部。


**针对的正是本卡 §1 审计点名的两处缺口**（不是我推测的）：
`unbounded-agent-registry.ts`"无统一持久化父子归属字段与跨实例唯一性约束"、
`quaternary-lifecycle-controller.ts`"尚不能证明所有入口/恢复/转交路径都强制唯一上级"。

**交付** `packages/core/src/orchestration/agent-parent-binding-store.ts`（本地确定性，不联网/不调用模型）：

| 语义 | 实现要点 |
| --- | --- |
| 一个子**至多一个**上级 | 两个上级并发绑定 ⇒ **先到者胜**，后到者被拒（不得顶掉既有归属） |
| 重试安全 | 同一上级重复绑定同一子 ⇒ **幂等成功** |
| 按地址出口 | `isDeliveryAllowed()` **只认唯一直属上级**；越级/兄弟/伪造来源/未绑定 ⇒ 拒 |
| 防抢占 | `releaseChild()` **只有当前直属上级**能释放；释放后**允许重新绑定** |
| 回收语义 | `markParentRecycled()` 后**历史归属仍可查**（供追溯），但**不再放行新投递**；重复回收**幂等** |
| fail-closed | `schemaVersion` 不符 ⇒ 按空继续（**不伪造归属**）；缺数组 ⇒ 兜底为空不抛错 |

**反例 11 条**（先红后绿：模块不存在时 `Cannot find module` 明确红）。

**变异验证**：新增 2 个变异，**6/6 被拦下**（`dedd61b`/`a4f0042`）。
验证器**当场纠正了我一个错误**——我误把"非直属上级"那条列为唯一性变异的期望杀手，
它其实只做一次绑定、不产生冲突；我据此**收窄期望**而非改断言凑绿。

**架构守卫**：新模块用 `writeFile` 被 T12-05 判违规（**第二次**），已按规则加入白名单并写明理由。

**门禁**：`build` 0 ｜ `check` **0（410 文件 / 3100 用例）** ｜
`test:coverage` 0（**branch 85.24**，余量 0.24）｜ `verify:mutation-kills` 0（6/6）。

**本切片未覆盖（属 COMM-01-02 后续切片，故不主张 02 通过）**：
跨任务回复/重放/迟到、撤销与到期在途复检、**独立反馈进程接线**、
受控路由目录与端到端可达矩阵；以及 COMM-01-03 的
SDK/CLI/TUI/GUI 入口、只读拓扑/投递状态查询、tarball 隔离安装验收。

### 6.4 反馈反向通道已落地（2026-10-25，`98d80b0`）

**依据**（用户澄清）："反馈**不是根据上下级关系**进行的，是**每条任务的反馈路径默认走
任务发布者的反向通道**。"

**实测缺口**（真实，非推断）：`worker-agent.reportOutcome()` **硬编码**
`recipientId: scheduler:<missionId>`，而 `TaskDependencyNode` **没有"发布者"字段**
⇒ 反馈去向与"谁发布了这条任务"**无关**，别处发布的任务其反馈会**错投**到默认 scheduler 信箱。

**交付**：

- `TaskDependencyNode` 新增可选 `publishedByRecipientId`（发布者信箱；可选以兼容旧任务链文档）；
- 纯函数模块 `orchestration/task-publisher-feedback-route.ts`：
  有发布者 ⇒ **投给发布者**；未记录 ⇒ 回退默认并**返回可读回退原因**（不静默）；
  空白串视为未记录；`stampPublisherOnTasks()` 供发布者批量登记（不改其它字段、不原地修改入参）；
- `reportOutcome()` 改为按上述解析（**真实行为变更**，旧硬编码删除）。

**反例 7 条**（纯函数 5 + **真实 worker 路径 2**）；**变异 13/13 被拦下**
（新增"把去向改回硬编码 scheduler"⇒ 点名 worker 用例当场红）。

**仍未完成（故仍不主张 02 通过）**：以及跨项目授权通道、经唯一上级**代理转达**、
受控路由目录与端到端矩阵、旧转交迁移、COMM-01-03 全部。
（"生产装配侧尚未登记发布者"这一条已由 §6.5 回填，见下。）

### 6.5 反向通道已在真实编排路径**启用**（2026-10-26，`2c3eebb`）

**登记点**：`mission-orchestrator.ts` 构造 Worker 时把自己的信箱登记到任务上
（该编排器**就是**这条任务的发布者，`scheduler:<missionId>` 信箱属于它）。

**抽成可测纯函数** `resolvePublisherRecipientIdForTask()`：
未带发布者 ⇒ 登记本编排器信箱；**已带则尊重原值**（强行覆盖会把反馈从真正的发布者
改投过来，属另一种"错投"）；空白串视为未登记。

**为什么抽出来**：`MissionOrchestrator` 内部 `new WorkerAgent(...)`，
`workerFactories` **不提供 worker 注入口**，且全仓**没有**构造 `MissionOrchestrator`
的测试 ⇒ 编排层无法直接断言；抽出规则后可逐项验证。

**反例 4 条**（未带 ⇒ 登记 / **已带 ⇒ 尊重原值** / 空白 ⇒ 补齐 /
**两段规则衔接**：登记后解析去向为 `isPublisherReverseChannel=true` 且 `fallbackReason=null`）；
**变异 14/14 被拦下**（新增"强行覆盖既有发布者"⇒ 点名用例当场红）。

**⚠️ 未验证（如实）**：**编排层那一次调用没有端到端断言**。
"编排器确实登记了"目前只由**类型检查 + 纯函数测试**支撑，**不是端到端证据**。
要拿到端到端证据需给 `MissionOrchestrator` 增加 worker 注入口，或写一个构造它的
集成测试 —— 属后续工作，**不在此处声称已证**。

### 6.6 上条缺口已闭环，且暴露并修掉一个**真实设计问题**（2026-10-27，`2d996f2`）

补断言时**先红了**，实测打印出构造出的任务**没有** `publishedByRecipientId`。
**根因**：发布者登记原本写在**调用点**的内联对象里 ⇒ "本编排器即发布者"这条不变量
**只在一条语句里成立**，任何**别的调用路径或覆写**都会悄悄丢掉它 ——
即上一轮的"启用"其实**不是结构性保证**。

**修法**：把登记**移入 `buildWorkerAgent()` 内部**，使其成为**无法绕过的不变量**
（任何经该方法构造的 Worker 都带发布者信箱）。移入后同一条测试立即转绿
（实测 `"publishedByRecipientId":"scheduler:mission-1"`）。

**端到端断言 2 条**（`CapturingOrchestrator extends MissionOrchestrator` 覆写
`buildWorkerAgent`，捕获**真实编排代码产出的 Worker 配置**）：
⑩ 产出配置里任务带着**编排器自己的信箱**；⑪ 任务**已带**发布者 ⇒ **不覆盖**。
**变异 15/15 被拦下**（新增"编排器不再登记发布者"⇒ 点名用例当场红）。

**诚实说明该断言的边界**：⑩⑪ 断言的是"**构造出的 Worker 配置**"，
即编排器与 Worker 之间的那层**契约**；它**不是**"跑一次完整 mission 后反馈真的到达
发布者信箱"的集成证据（那需构造完整编排依赖并驱动一次 mission，全仓暂无此类测试）。
但相较上一轮，已从"只有类型检查"提升为"**编排代码本身的产物被逐项断言 + 变异把关**"。

### 6.7 协作请求经**唯一直属上级**代理转达（2026-10-28，`d6d03ce`）

**依据 §2.2**（逐条落地）：执行者"**不选择收件人、不承担转发规划**"；跨上级协作须向
**目标的直属上级的协作收件箱**递交请求并由其转达；**不允许第二上级直接下令**；
转达**保留原始来源、转达者与任务关联，不冒充直属上级原创**；原上级不可用 ⇒
**暂停并存档**，执行者**不得自行找新上级**。

**交付** `orchestration/collaboration-relay-via-parent.ts`（纯本地确定性）：
`routeCollaborationViaUniqueParent()` 按 fail-closed 顺序判定并产出**经唯一上级**的转达请求：

| 情形 | 结果 |
| --- | --- |
| 目标未登记 / 已回收 | 拒绝（不存在或非活跃主体不得被协作） |
| 目标 == 发起者 | 拒绝（不得借"自我协作"绕开路由） |
| 目标无上级（用户/控制面直接创建） | 拒绝，明说**无从转达** |
| **上级已不可用** | **暂停并存档**，明写"执行者**不得自行另找上级**" |
| 正常 | 收件人 = 目标的**唯一直属上级**；带来源/转达者/任务关联，`isRelayedRequest: true` |

**收件人由本地按已登记归属算出** ⇒ 符合"执行者不选择收件人"。

**反例 8 条**；**变异 18/18 被拦下**（新增 3 个：收件人绕开唯一上级 / 不再标注为转达 /
上级不可用却不再暂停存档）。其中"暂停存档"那条锚点最初**不唯一**（该串出现 3 次），
按验证器"锚点必须唯一"的要求改成**带上下文的精确锚点** —— **没有放宽验证器**。

**⚠️ 仍未完成 / 未验证（如实）**：本模块**已从 `public-sdk` 导出（产品可达）但尚无生产调用点**
—— 真正让"执行者求助"走这条转达，需在**求助/协作的发起路径**上接入，
并确定"协作收件箱"在现有邮箱体系中的具体形态。**故不声称该规则已在产品中生效。**

## 8. 【历史，已作废】2026-10-18 首版"切片①"记录
> 以下记录基于**错误模型**（见上方订正），仅用于追溯我错过了什么，**不得据其判断现状**。

### 8.1 首版自查纠正（2026-10-19，`df5da47`）：该交付起初**产品不可达**

第 19 轮做了一次可达性审计，发现上面这份交付**重演了本卡 §1 点名的缺陷**：

> "在生产源码检索到类定义，**未找到该控制器的生产实例化引用**；
> **不能以组件存在声称产品已接通**。"

- `agent-parent-binding-store.ts` 生产引用 **0**、不在 `public-sdk` 导出里
  ⇒ `dist` 中**零命中**（对比本会话其它模块：`protected-storage-policy` 8 处引用 /
  `cross-project-authorization-store` 6 处 / `tool-package-version-state-store` 6 处 /
  `tool-package-operation-control` 5 处 / `tool-package-reauthorization-record-store` 2 处）。
- **已纠正**：`public-sdk.ts` 导出该入口 ⇒ `dist` 命中 0 → **8**，
  并经 `node -e "import { ParentBindingController } from './dist/public-sdk.js'"`
  实测为**真实 function**（非字符串命中）。
- 新增构建产物可达性反例 **2 条**（`comm01-parent-binding-sdk-entry.test.ts`）：
  在**真实子进程** import `dist/public-sdk.js` 并**实际执行**判定；
  另一条验证"构建产物写入 → 父进程用源码入口重开仍读到"。

**仍未完成（比上一版记录更准确）**：本次只解决"**入口可达**"。
该判定**尚未接入独立反馈进程的真实投递路径**（`recipientId` 投递链目前不调用它）
—— 这是 COMM-01-02 下一片的核心，**不得**因"已导出/已可达"就认为约束已在产品中生效。

### 8.2 首版曾接到真实投递路径（2026-10-20，`4e27aef`）

`DeliveryWorker.runDeliveryStep()` 是**独立反馈进程真正用来投递消息的那一步**
（`feedback-process/entrypoint.ts` 构造 `DeliveryWorker` 并调用它 —— 真实生产路径）。
本次在该步骤上加了**可选**的按地址授权钩子 `isDeliverySourceAuthorized?`：

- 新增结果变体 `source-not-authorized`；拒绝时**不调用 `deliverToAgent`、不标记已投递**
  ⇒ 消息**留在池中**（不丢），理由**不含消息正文**；
- **未注入钩子时行为完全不变**（现有 7 条用例全绿）⇒ 接线与改判定分开落地；
- 调用方只读 `waitSeconds` 重排下一次尝试（已核实）⇒ 新变体不会被静默误处理；
- **反例 5 条**（含**真实 `ParentBindingController`** 端到端：直属下级可投、别人的下级被拒、
  上级回收后其下级不得投递）；
- **变异验证**：新增"把该段整段短路"的变异 ⇒ **7/7 被拦下**，证明约束**确实挂在投递路径上**。

### 8.3 【已由用户澄清解决】首版的策略分歧（我不擅自选定）

**尚未在 `entrypoint.ts` 注入该钩子** ⇒ 生产投递**目前仍不强制**该约束。原因不是工作量，而是：

> **当某来源在绑定表中"没有绑定记录"时，应放行还是拒绝？**

| 选项 | 后果 |
| --- | --- |
| **放行**（宽容） | 兼容存量消息；但"未登记即通过"等于**默认信任**，与卡内"未验证归人工裁决"口径相悖 |
| **拒绝**（fail-closed） | 符合卡内 `deny` 优先口径；但**在绑定表被生产路径填充之前，会拦截全部存量投递**（功能性破坏） |

并且卡内另有硬约束"**不得要求叶子模型自行判断对象**"⇒ 判定必须落在本地控制面，
所以还须一并确定：**绑定表由哪个生产路径负责登记父子关系**（否则表永远为空，
上面这个分歧就无法回避）。


### 接管断点（2026-11-11，第 61 轮）

**已落地（不在本次范围）**：创建来源登记、地址完整性、反馈反向通道、经唯一上级转达。

**COMM-01-02 剩余切片**（卡内 §6.3 原文列举）：

| 切片 | 说明 | 与本会话已有工作的关系 |
|---|---|---|
| 跨任务回复 / 重放 / 迟到 | 回复必须绑定原任务，重放与迟到要有确定结论 | 与 `agent-communication-delegation` 的幂等/投递校验部分重叠，需先核 |
| **撤销与到期在途复检** | 撤销/到期后**在途**消息的复检 | 本会话已给 delegation 加撤销入口 + 复检拒绝；**在途消息**仍未覆盖 |
| 独立反馈进程接线 | 反馈走独立进程 | 需读 feedback 进程装配 |
| 受控路由目录 + 端到端可达矩阵 | 路由目录与可达性矩阵 | 未开始 |

**COMM-01-03**：SDK/CLI/TUI/GUI 入口、只读拓扑/投递状态查询、tarball 隔离安装验收（本地可证部分 done 2026-10-24）。

**下一轮第一步（精确）**：选"**撤销与到期在途复检**"——它最贴近本会话已完成的 delegation 撤销工作，
可直接扩展反例：已撤销/已到期时**已在途**的消息必须被拒绝或标记失效，而不是靠发送时检查。
先读 `agent-communication-delegation.ts` 的投递路径，确认"在途"状态是否存在。

### 切片交付：投递前复检的**测试空白**已补（2026-11-11，第 62 轮）

**实测缺口（真实，非推断）**：`assertDeliverable`（投递前复检）在 `tests/` 下**零引用** —— 撤销/到期/在途量/profile revision 的复检行为**从未被自动化测试锁住**。

**交付**：`tests/core/unit/comm01-delegation-requalification.test.ts`（5 条，全绿）

| 用例 | 断言 |
|---|---|
| ① 合法状态 | 可投递（基线，确认前置成立） |
| ② **用户已撤销** | 投递被拒 ⇒ 证明不是"只在发送时检查一次" |
| ③ **在途量达上限** | 投递被拒（`maxInFlightMessages: 2`，计 2 时拒） |
| ④ **profile revision 变化** | 投递被拒（比对 `grant.revision`） |
| ⑤ **已到期** | 投递被拒 |

**性质说明**：这**不是修复**——实现本身已正确（`main-controller` 每次投递前调用复检，含在途量）；
缺的是**证据**。按卡内"不得因已可达就认为约束已生效"的要求，补的是"约束真的在运行时生效"的自动化证据。

**本切片仍未覆盖**：跨任务回复/重放/迟到、独立反馈进程接线、受控路由目录与端到端可达矩阵。

### 切片进展：跨任务回复（跨 mission）已被拒并有证据（2026-11-11，第 63 轮）

- 新增用例 ⑥：**同一句柄、不同 mission 投递 ⇒ 拒绝**（`mission-2` 对 `mission-1` 的授权）。
  这证明"回复绑定在授权所属任务/mission 上"，不能借他人句柄跨任务投递。
- 该文件现 6 条用例（撤销 / 在途量 / profile revision / 到期 / 跨 mission / 合法基线），全绿。

**仍未实现的切片**（**无任何实现，不是缺证据**）：

| 切片 | 现状 |
|---|---|
| 跨任务**回复路由** | 仅有 `replyRoute: to-recipient / to-grantor / both` 三种静态路由；**没有**"回复必须指回原任务"的显式校验字段 |
| **重放**（幂等） | 委派模块**无**幂等键（`git grep 'replay|幂等'` 在该文件 0 命中） |
| **迟到** | **无**时间窗判定（无 `late`/窗口字段） |

⇒ 这三项属**新增行为**，需先定语义（重放键用哪个 ID、迟到窗口多长、回复指向如何绑定任务），
不适合在单轮内臆造实现。下一轮先读消息发送路径，确认是否存在既有的幂等键可复用。

### 重放键核查（2026-11-11，第 64 轮）：**无可复用的幂等键** ⚠️ **本节结论已被同日更正取代**（重放在协同收件箱与 mailbox journal 已有实现，见下方"更正"节）

```
git grep 'messageIdentifier|messageId' -- orchestration/agent-mailbox*.ts orchestration/main-controller.ts
→ 仅 1 处：main-controller.ts:4688 `messageId: randomUUID()`
```

即：消息标识是**发送方本地随机生成**，不是调用方提供、也不参与去重判定
⇒ **重放保护不能靠现有字段实现**，必须新增"发送方幂等键"语义（谁生成、冲突如何裁决、何时清理）。

**结论**：COMM-01-02 的"重放/迟到/回复路由"三项都属**新增语义**，不在"接线/补证据"范围内。
按本会话确立的判别标准，这三项**应走产品语义决策**，不再以返修名义消耗轮次。

COMM-01-02 目前已完成并可交付的部分：
- 创建来源登记 / 地址完整性 / 反馈反向通道 / 经唯一上级转达（既有）；
- **投递前复检**（撤销/在途量/revision/到期）与**跨 mission 拒绝**的自动化证据（本会话补齐，6 条用例）。

### 更正（2026-11-11，用户澄清后核对）：重放/迟到由**队列消费口**统一管理

用户澄清：消息统一推入任务消息序列，幂等与迟到由队列消费口统一管理，只有**投递失败**是投递层问题。

**代码核对结论：用户说法成立，我此前的判断有误（仅对"委派授权层"成立，对消息投递层不成立）**：

| 关注点 | 实际位置 | 证据 |
|---|---|---|
| **重放/幂等** | 协同收件箱 + 反馈进程 mailbox journal | `collaboration-inbox.enqueue`：以 `messageIdentifier` 判重，命中返回 `duplicate` 并**复用回执**（`duplicateDeliveryCount += 1`）；`mailbox-journal.enqueue` 有**幂等入库**（`idempotencyKey`，同键异内容拒绝，ALIGN-03-06） |
| **投递失败** | 反馈进程 `delivery-worker` | `runDeliveryStep`：`peekNext` → 收件人非 idle ⇒ `recipient-busy` + 素数退避；**只有成败与退避**，无重放/迟到判定 |
| **消息→任务绑定** | 同上 | `enqueue` 必填 `taskIdentifier`、`correlationIdentifier`；`buildCollaborationFeedbackMessage` 把 `taskIdentifier`/`correlationIdentifier` 透传进 `FeedbackMessagePayload` |

⇒ 三项中**两项已有实现**，我先前把它们列为"需新增语义"是**错误分类**，已更正。

**真正的缺口（用户指出的那一条）**：回复**只带 `taskIdentifier`，不带"原任务产物"引用**。
`FeedbackMessagePayload` 目前是 `{kind, messageIdentifier, correlationIdentifier, taskIdentifier, summary, authorizationEpoch, hopCount}`，
没有任何 artifact / 产物 revision 字段 ⇒ 接收方无法把回复与其依据的产物绑定。

**下一步（可编码）**：给回复载荷增加**产物引用**（沿用既有产物标识 + revision 口径，不新造 ID 体系），
反例：空产物标识被拒、revision 缺失被拒、无产物的回复仍然合法（向后兼容）。

### 修正落地 ①：主控指令身份与幂等键（2026-11-11）

用户澄清"消息身份由汇报路径自动填写"，据此修正 `main-controller` 里主控指令的幂等键：

| 修正前 | 修正后 |
|---|---|
| `main-instruction:${missionId}:${Date.now()}` | `buildMainInstructionIdempotencyKey({ missionIdentifier, messageIdentifier })` ⇒ `main-instruction:<mission>:<messageId>` |

**修正前的两个真实缺陷**：
1. 同一毫秒的两条**不同**指令撞同一个键 ⇒ `mailbox-journal` 以"同键异内容"**拒收第二条合法指令**；
2. 键随时间变化 ⇒ 跨重试**无法去重**（重试生成新键）。

**交付**：`packages/core/src/orchestration/main-instruction-identity.ts` + 5 条反例用例
（同毫秒不同指令键不同 / 键与时间无关 / 键含 mission 与消息标识 / 空 mission 拒绝 / 空消息标识拒绝）。

**仍未做**："同一指令跨重试只入队一次"需要**上游提供指令标识**（当前由框架每次生成新消息标识），属后续切片。

### 修正落地 ②：回复绑定**原任务产物**（2026-11-11）

用户指出："回复应该确实带上绑定原任务产物的信息"。核对后确认载荷原来**只有 `taskIdentifier`**，无产物引用。

**交付**：

| 位置 | 变更 |
|---|---|
| `core/types.ts` `FeedbackMessagePayload.collaboration-request` | 新增可选 `artifactReferences?: Array<{ artifactIdentifier, revision }>` |
| `collaboration-inbox.ts` | 消息类型与 `enqueue` 入参新增可选 `artifactReferences`；**入箱校验**：空 `artifactIdentifier`、非正整数 `revision` ⇒ `rejected-invalid` |
| `collaboration-feedback-mapping.ts` | 透传进反馈载荷 |

**反例（4 条，全绿）**：空产物标识拒收 / revision=0 拒收 / **无产物回复仍合法**（向后兼容）/ 合法产物保留并透传。

**边界**：本轮只做"携带与校验"。**未做**"接收方按产物 revision 核对是否陈旧"（需先定陈旧判定口径）。

### 修正落地 ③：未填产物时**显式告知**投递者（2026-11-11）

用户要求：产物由 worker 通过新工具填写；**未填时要告知被投递者"没有产物相关信息"**，而不是字段留空任其误解。

**交付**：消息与反馈载荷新增 `artifactReferenceStatus: "provided" | "not-provided"`；
`not-provided` 覆盖两种情况：字段缺失、**空数组**（防止用空数组冒充"已检查"）。

**用例增至 6 条**：①空标识拒收、②revision=0 拒收、③无产物仍合法、④合法产物保留且 `provided`、
⑤未填 ⇒ `not-provided` 且透传到载荷、⑥空数组同样 `not-provided`。

**仍待做**：① 让 worker 填写产物的**新工具**（需走注册表能力映射 + 工具子集分配）；
② 指令入队改走**统一任务入队接口**（待确认目标接口）。

## 语义裁决记录（2026-11-14，用户给定）

这三条此前是"待决策"项，现已由用户给定口径，实现必须与之一致：

### 1. 回复路由

> agent 执行任务时标记**当前任务 id**；该期间发出任务回复时**直接使用该任务 id 对应的原路径**返回，
> 而**不是** agent 可能正在使用的对话/传呼其他 agent 的工具时的通信对象。

⇒ 没有当前任务、或任务未登记原路径时，**一律拒绝**，不得按"最近通信对象"推断（卡内 L71 同义）。

### 2. 重放

> **静默去重**，返回原结果，并在结果中带**重复次数标记**。

⇒ 不抛错、不告警、不覆盖首次结果；`occurrenceCount` 如实累加。

### 3. 迟到 / 乱序

> 同一 agent 会接收不同 agent 的消息序列与信号，分属不同任务意图，可能重叠或易混；
> 同一序列的消息可能**不是首尾衔接**地被接收（中间插入其它内容）。
> 做法：**上下文装配时区分开**，只有确实判断同属一个事实的内容才能合在一起送给模型。

⇒ 分组依据是"同任务 + 同序列"，**不依赖相邻性**；未确认同一事实的内容单列，不并入任何组。

### 已交付的判定层（2026-11-14）

| 内容 | 位置 |
|---|---|
| 三条裁决的纯判定（去重/路由/装配分组） | `packages/core/src/orchestration/comm-message-routing-decisions.ts` |
| 反例 9 条 | `tests/core/unit/comm-message-routing-decisions.test.ts` |

**仍是判定层，尚未接线**：真正的投递通道、已投递记录持久化、装配调用点均未接。
接线时必须保持上述语义，不得在通道层再加入"按通信对象兜底"的路径。

### 装配调用点接线（2026-11-14）

用户裁决第 3 条要求的"装配时区分开"已接到**真正的装配入口** `assembleContextPrompt`：

| 行为 | 说明 |
|---|---|
| 未提供协调消息 | **不注入该区块**，提示词与旧行为完全一致（旧调用方无感） |
| 提供了协调消息 | 按「同任务 + 同序列」分块渲染；**分组不依赖相邻性**（序列被打断仍聚合） |
| 未确认同一事实 | 单列在「[未确认同一事实]」小节，**绝不并入合并块** |
| 返回值 | 新增 `injectedCoordinationMessageIdentifiers` / `unmergedCoordinationMessageIdentifiers`，便于调用方与测试核对 |

反例 3 条：`tests/core/unit/context-assembly-coordination-messages.test.ts`。

**渲染顺序约定**：分块顺序 = 每组首条消息的**到达顺序**（不是逐条交错）。
用户口径只要求"区分开、同事实才合并"，未要求交错渲染；三条消息都会被注入，且跨任务不合并。

### 重放去重的持久化（2026-11-14）

用户口径第 2 条要求"静默去重、返回原结果、带重复次数"——只在内存里去重**不成立**：
服务重启后同一条消息会被当成新消息再执行一次。本轮补持久化：

| 内容 | 位置 |
|---|---|
| 去重存档（原子写 + 备份恢复 + 互斥） | `packages/core/src/orchestration/comm-delivered-message-store.ts` |
| 反例 6 条 | `tests/core/unit/comm-delivered-message-store.test.ts` |

关键语义：

- **重启后仍是重复**：用全新实例读同一磁盘（用例③），返回首次结果、次数 2；
- 重复**不覆盖**首次结果，次数如实累加（用例②⑥）；
- 不同消息标识互不影响（用例④，防串档）；
- **存档损坏 ⇒ 拒绝记录**（fail-closed，用例⑤）：否则会把已投递消息当新消息再执行，
  那比"报错"危险得多。

**过程记录（架构守卫抓到我一次）**：初版带了一个测试用的 `clear()`（内部 `fs.rm`），
被 `tests/architecture/destructive-file-api-guard.test.ts` 判红（"不在白名单却使用破坏性 API rm"）。
已删除该方法——测试用临时目录清理，不需要生产代码提供破坏性入口。**没有给守卫加白名单**。

### 回复路由接线（2026-11-14，投递通道勘察 + 强制）

**发送路径勘察结果**（本机可证的全部出口）：

| 出口 | 位置 | 是否已强制原路径 |
|---|---|---|
| 跨项目投递判定 | `cross-project-collaboration.ts` → `evaluateCrossProjectDelivery` | ✅ 本轮已加规则 |
| 跨项目实际发送（写账本 + 信箱） | `cross-project-transport.ts` → `sendCrossProjectMessage` | ✅ 本轮接线（先取账本再判定） |
| ~~同项目邮箱追加~~ | ~~`main-controller.ts:3764`~~ | ❌ **勘察更正：那不是消息通道**，而是任务账本差异诊断日志（`taskLedgerDivergenceJournal`），与回复路由无关 |
| 同项目（项目内）消息入队 | `feedback-process/entrypoint.ts:138` → `MailboxJournal.enqueue(FeedbackMessage)` | ⏳ 未接：`FeedbackMessage` 目前**没有** `replyToMessageIdentifier`，详见下方勘察 |
| 回复产物核对 | `reply-artifact-verification.ts`（被消费步调用） | ✅ 已有版本核对，非路径问题 |

**新增规则（放在授权检查之前）**：

- `correlated-reply` 必须带 `replyToMessageIdentifier`，且该消息必须存在于本机账本；
- 回复的收件人必须是**原请求发起者**（沿原路返回）；
- 任一不成立 ⇒ `reply-without-original` / `reply-target-mismatch` 拒绝，**不写信箱**。

**账本扩展**：投递记录新增 `senderAgentInstanceId`（证明"谁是原请求发起者"）。
旧账本没有该字段 ⇒ 回复会被**保守拒绝**（宁可拒，不猜）。

**测试修正说明**：`comm02-transport.test.ts` 用例⑦原来直接发一条"关联回复"却没有原请求——
那正是新规则要拒绝的形态。已改为**先投递原请求（b→a 方向，含反向授权），再发回复**，
断言仍是"回复被排队且保留 correlation/replyTo"。

反例 5 条：`tests/core/unit/cross-project-reply-routing.test.ts`。

### 同项目消息通道勘察（2026-11-14）

**先更正上一轮我自己写错的一条**：`main-controller.ts:3764` 的 `journal.append` 是**任务账本差异诊断日志**
（`taskLedgerDivergenceJournal`），**不是**消息通道。上一轮把它列为"未接的消息出口"是错的。

真实的消息写入点只有两处：

| 写入点 | 场景 | 是否已强制原路径 |
|---|---|---|
| `cross-project-transport.ts:181` | 跨项目投递 | ✅ 已强制（回复必须指向已投递原请求且发给原发起者） |
| `feedback-process/entrypoint.ts:138` | **项目内**消息入队（反馈子进程） | ❌ 未接 |

`FeedbackMessage` 现有字段：`messageId` / `source` / `recipientId` / `priority` / `createdAtIso` / `idempotencyKey` /
可选 `projectIdentifier`、`taskIdentifier` / `payload`。
**没有** `replyToMessageIdentifier`、也没有 `correlationIdentifier`（后者仅存在于跨项目信封）。

### 三个可选口径（需用户选定其一）

| 方案 | 做法 | 优点 | 代价 |
|---|---|---|---|
| **A. 任务 id 绑定** | 执行任务 T 期间发出的消息必带 `taskIdentifier = T`；回复收件人 = **T 的派发者**（须先把"任务→派发者"落盘） | 与用户裁决原话最贴合（"用该任务 id 对应的原路径"） | 需新增任务→派发者映射与持久化 |
| **B. 消息级关联** | 给 `FeedbackMessage` 加 `replyToMessageIdentifier`；回复必须指向已投递消息且收件人是其 `source` | 与跨项目规则对称，可用邮箱日志本地验证 | 改消息 schema；旧消息无该字段 ⇒ 回复只能拒绝 |
| **C. 来源通道绑定** | 回复发回触发消息的 `source`（邮箱已记录） | 无需生产者改动 | "通道"≠"任务原路径"，容易退回"最近交互对象"的老问题（用户已明确否掉） |

**建议：A + B 合用** —— A 决定"是哪条任务的路径"，B 提供"可验证的关联"，
避免任何一方靠推断。C 不建议（正是被否掉的做法）。

### 项目内回复路由：A+B 判定层（2026-11-14，用户认可推荐方案）

`packages/core/src/orchestration/in-project-reply-routing.ts` + 7 条反例。

判定顺序（刻意固定：先证"回的是哪条消息"，再证"该走哪条任务路径"）：

| 步骤 | 规则 | 拒绝码 |
|---|---|---|
| B1 | 回复必须带 `replyToMessageIdentifier` | `reply-without-original` |
| B2 | 该原消息必须存在于投递记录 | `reply-without-original` |
| B3 | 收件人必须是**原消息发起者** | `reply-target-mismatch` |
| A1 | 回复必须标记 `taskIdentifier`（可选字段不能成为后门） | `reply-without-task` |
| A2 | 声明的任务必须与原消息任务一致 | `reply-original-mismatch` |
| A3 | 任务派发者必须已知 | `task-dispatcher-unknown` |
| A4 | 收件人必须是**任务派发者** | `task-dispatcher-mismatch` |

通过时返回 `pathIdentifier = "<taskId>-><dispatcherId>"`，便于日志与诊断核对"走的确实是原路"。

**尚未接线（下一轮唯一动作）**：`MailboxJournal.enqueue` 是项目内唯一写入点，
需要在入库前调用 `assertInProjectReplyRouting`；还需：
① 给 `FeedbackMessage` 增加 `replyToMessageIdentifier` 字段；
② 提供"任务 → 派发者"查询（来自任务链存储）；
③ 原消息查找（同一收件人文档内的 `messageId`）。

### 项目内回复路由：接线完成（2026-11-14）

| 改动 | 位置 |
|---|---|
| 消息新增 `replyToMessageIdentifier?` | `packages/core/src/core/types.ts`（`FeedbackMessage`） |
| 邮箱守卫（可选注入）+ 入库前校验 + 原消息查询 | `packages/core/src/feedback-process/mailbox-journal.ts` |
| 反例 5 条 | `tests/core/unit/mailbox-reply-routing-wiring.test.ts` |

行为：

| 场景 | 结果 |
|---|---|
| 带 `replyToMessageIdentifier` 但**未装配守卫** | **拒绝**（fail-closed，"没人管就放行"不成立） |
| 装配守卫且判定通过 | 正常入库 |
| 守卫判定拒绝 | **不落盘**（不会先写入再报错） |
| 不带 `replyToMessageIdentifier` | 完全不变（旧行为零影响） |

设计要点：

- 校验放在**幂等判断之前**：一条路径不合规的回复，不能因为"同幂等键已入库"而被当成已受理；
- 原消息只在**回复方自己的邮箱文档**里查（它当初是收件人），不做跨收件人扫描——
  那样既慢，又会把别人的消息误当原消息；
- 守卫是**注入式**的：邮箱不知道"任务派发者"从哪来，装配层用任务链存储接上即可。

**剩余（诚实列出）**：装配层（`application-runtime`）尚未注入真实守卫实现，
即当前生产路径对"带回复标记的消息"是**拒绝**状态——这是刻意的保守默认，不是已完成。
注入时需要提供「任务标识 → 派发者」查询。

### 项目内回复守卫：默认实现（2026-11-15）

关键发现：**"任务 → 派发者"早已存在**，不必新建映射。

| 已有能力 | 位置 |
|---|---|
| 任务记录发布者信箱 `publishedByRecipientId` | `core/types.ts`（`TaskDependencyNode`，COMM-01-02 落地） |
| 从任务解析反馈去向 + 回退原因 | `orchestration/task-publisher-feedback-route.ts` → `resolveFeedbackRecipient` |

新增 `orchestration/in-project-reply-routing-guard.ts`：把 A 与 B 接成可注入 `MailboxJournal` 的守卫。

**与普通反馈刻意不同的一条**：普通反馈在"任务未记录发布者"时可以**回退**到默认调度信箱并如实说明；
**回复不接受回退** —— 回退本质就是"按默认对象推断去向"，正是用户裁决否掉的做法。
因此 `publishedByRecipientId === null` ⇒ 回复按 `task-dispatcher-unknown` 拒绝。

反例 6 条：`tests/core/unit/in-project-reply-routing-guard.test.ts`
（放行、未记录发布者拒绝、任务不存在拒绝、原消息缺失拒绝、改投拒绝、非回复不触发）。

**剩余（诚实列出）**：守卫尚未在装配层注入——`application-runtime.ts:1150` 构造
`MailboxJournal` 时需提供 `resolveTask`（读任务链）+ `defaultSchedulerRecipientId`。
在此之前，带 `replyToMessageIdentifier` 的消息在项目内仍为**拒绝**态。

### 回复路由：补上 mission 归属（2026-11-15）

接线时发现一处**必须先解决的缺口**：任务链按 mission 存放
（`.astarray/missions/<missionId>/task-chain.json`），而 `FeedbackMessage` 只有可选的
`taskIdentifier`——**只有任务标识无法定位任务链**，也就无法解析发布者。

处置：

| 改动 | 位置 |
|---|---|
| `FeedbackMessage` 新增 `missionIdentifier?` | `core/types.ts`（与既有 `projectIdentifier`/`taskIdentifier` 同族可选键） |
| 守卫要求 mission + task 才能解析任务 | `in-project-reply-routing-guard.ts` |
| 新增反例"缺 mission ⇒ 拒绝" | `tests/core/unit/in-project-reply-routing-guard.test.ts`（共 7 条） |

拒绝文案写明原因："无法定位任务链，拒绝推断收件人"——缺 mission 时**不扫全库猜**。

**剩余断点（下一轮第一件事）**：`application-runtime.ts:1150` 注入守卫，`resolveTask` 用
`taskStore.readTaskChain(missionIdentifier)` 取任务再按 `taskIdentifier` 定位；
`defaultSchedulerRecipientId` 仅用于判定回退，不作回复去向。

### 回复路由：装配层注入完成（2026-11-15）

装配顺序核实结果：`taskStore` 在 `application-runtime.ts:1086` 构造，**早于** 邮箱（1150）⇒ 可直接引用，
不需要惰性闭包（上一轮担心的构造顺序问题不存在）。

| 改动 | 位置 |
|---|---|
| 邮箱构造注入守卫 | `application-runtime.ts:1150`（`new MailboxJournal(stateDirectory, { replyRoutingGuard })`） |
| 任务解析 | `taskStore.readTaskChain(missionIdentifier)` + 按 `taskIdentifier` 定位 |
| 回退信箱约定 | `scheduler:<missionId>`（与 `worker-agent.ts:913` 现有约定一致） |
| 装配守卫（防回退） | `tests/architecture/comm-reply-routing-wiring-guard.test.ts`（2 条） |

守卫内容（静态断言，防止以后有人为了"让它能用"把守卫删掉）：

1. 运行时必须以 `new MailboxJournal(stateDirectory, { ... })` 形式构造，且包含
   `replyRoutingGuard: createInProjectReplyRoutingGuard({`；
2. 解析任务必须走 `readTaskChain(missionIdentifier)`，**不得**扫全库或按默认对象推断；
3. 回退信箱按 mission 计算；
4. 守卫实现自身仍导出且仍调用判定函数与路由解析（防改名胜空转）。

至此 COMM-01 裁决第 1 条（回复走任务原路径）**端到端接通**：
判定层 → 守卫实现 → 邮箱入库校验 → 装配注入 → 静态守卫。

**仍属边界**：反馈子进程（`feedback-process/entrypoint.ts:239`）自己的 `MailboxJournal` 未注入守卫
⇒ 子进程侧带回复标记的消息仍为拒绝态。是否要在子进程也注入，取决于子进程能否读到任务链（需评估）。

### 回复路由：反馈子进程注入（2026-11-15 收口）

上一轮遗留的边界已闭合。核实发现这不是"要不要做"的问题，而是**必须做**：

> `feedback-process/entrypoint.ts` 的 `handleEnqueueMessage` 会对**每一条**经由反馈进程的消息调用
> `journal.enqueue(...)`。若子进程不注入守卫，带 `replyToMessageIdentifier` 的消息就从这条路径
> **绕过校验**——规则只在一半路径上成立。

| 改动 | 位置 |
|---|---|
| 子进程邮箱注入守卫 | `feedback-process/entrypoint.ts`（`new MailboxJournal(baseDirectory, { replyRoutingGuard })`） |
| 子进程读任务链 | `new TaskStore({ baseDirectory })`（与主进程共用 stateDirectory） |
| 装配守卫扩到子进程 | `tests/architecture/comm-reply-routing-wiring-guard.test.ts`（增至 3 条） |

至此项目内消息的两个真实入队点（运行时邮箱、反馈子进程邮箱）**都**带校验，
装配静态守卫同时覆盖两处，防止任一处被删。

验证：`feedback-process` 相关 13 条 + 装配守卫 3 条通过；全量门禁 5,276 passed
（1 个无关抖动 `g4-tool-documentation-e2e`，隔离重跑 2 条全过）。

### 功能侧：发送端标记 mission 与回复指向（2026-11-15）

前面的接线下，**没有任何发送端会带 `missionIdentifier` / `replyToMessageIdentifier`**，
因此回复永远无法通过校验——规则"安全但不可用"。本轮补功能侧：

| 改动 | 位置 |
|---|---|
| 协作消息携带 mission 与回复指向 | `orchestration/collaboration-inbox.ts`（入箱信封与消息结构） |
| 转成反馈消息时写入信封 | `orchestration/collaboration-feedback-mapping.ts` |
| 反例 4 条 | `tests/core/unit/collaboration-feedback-mapping.test.ts` |

语义：**未提供时保持缺省**（不塞 `null` 冒充已标记），旧消息形状不变。
显式 `null` 与缺省等价处理——避免把"没标记"和"标记为空"混为一谈。

**剩余（下一轮第一件事）**：尚未找到 `CollaborationInbox.enqueue` 的生产者调用点
（`git grep 'inbox.enqueue('` 无命中，可能通过 store 层间接调用），
需要确认后把 `CrossProjectEnvelope.missionIdentifier` / `.replyToMessageIdentifier`
传进入箱，否则发送端仍不会真正带上这两项。

### 功能侧：outbox 落盘不再丢字段（2026-11-15）

上一轮遗留断点的实际根因**不是"没有生产者"**，而是**生产者写出时把字段丢了**：

`collaboration-outbox-transport.ts` 的 `send()` 只写固定几个字段
（message/correlation/recipient/sender/task/summary/authorizationEpoch/时间），
`missionIdentifier` 与 `replyToMessageIdentifier` **被静默丢弃**——
消息对象上明明带着标记，落盘后没了，接收方回复必然失败。

| 改动 | 位置 |
|---|---|
| 落盘包含 mission 与回复指向（缺省不写，保持旧文件形状） | `orchestration/collaboration-outbox-transport.ts` |
| 反例 4 条（含幂等未回归） | `tests/core/unit/collaboration-outbox-transport-fields.test.ts` |

**已澄清（2026-11-16 复核，见下节「接口分层」）**：outbox 文件是**跨进程交付产物**，
仓内没有读取方是设计而非缺口；落盘修复保证了任何消费方都能拿到这两个字段。
此前"读取侧需同步解析"的表述已作废——那不是待办，而是消费方实现时的责任。

### outbox 读取方核对结果（2026-11-16）

按上一轮断点核对"读取侧是否也会丢字段"：

| 核对范围 | 命令 | 结果 |
|---|---|---|
| 公开库写入/读取 | `git grep 'collaboration.*outbox'` | **只有写入侧**（`collaboration-outbox-transport.ts`）与其 SDK 导出 |
| 私有库 | `git grep 'COLLABORATION_OUTBOX\|collaboration-outbox'` | **无任何命中**（GUI 的 outbox 是聊天排队目录，非协作 outbox） |

结论：**协作 outbox 目前没有任何读取方**（写文件但无消费者）。

因此：

- 上一轮的落盘修复是**必要且充分**的——字段不再在写出时丢失；
- "读取侧需同步解析"这条**当前无对象可改**，不是遗漏；
- 未验证的部分：outbox 文件 → 消费方的**往返**没有被任何测试覆盖（因为没有消费者）。

**下一轮建议（若继续此线）**：要么为 outbox 增加带字段解析的读取入口并补往返用例（会引入暂无生产消费者的 API，需先确认是否值得），
要么把这条链标记为"写侧已闭合、读侧待消费者出现时再核对"，转去其它可编码项。

### 接口分层：协作消息链（2026-11-16，避免把端口实现当"孤儿接口"）

有同事（或未来的模型）看到 `CollaborationOutboxTransport` 只有 `send()`、仓内没有读取方，
容易判断成"孤立的半成品接口"。实际是**四层分工**，每一层都有对应接口：

| 层 | 接口/类 | 位置 | 职责 |
|---|---|---|---|
| 收件箱（读侧） | `CollaborationInbox` / `CollaborationInboxStore` | `orchestration/collaboration-inbox.ts`、`collaboration-inbox-store.ts` | 持久化消息队列；`enqueue` 入箱，`markDelivered/Processed/Completed` 迁移状态 |
| 投递编排 | `CollaborationInboxDeliveryService` | `orchestration/collaboration-inbox-delivery.ts` | 取 pending → 调传输端口 → 按结果更新状态与重试 |
| **传输端口（契约）** | `CollaborationInboxTransportPort` | 同上文件 | 只有 `send()`：端口的职责是"交出去"，**不负责读回** |
| 传输实现（本地文件） | `CollaborationOutboxTransport` | `orchestration/collaboration-outbox-transport.ts` | 写 `<base>/collaboration/outbox/<recipient>/<id>.json`（原子写、幂等） |

CLI 侧已接通两条命令（`packages/tui/src/cli/inbox-command.ts`）：

- `inbox list`：读收件箱（状态过滤）；
- `inbox deliver`：从收件箱取该收件人的 pending 消息，经 outbox 写出（**入队 ≠ 收件人已处理**）。

### 为什么 outbox "只写不读"是设计

`collaboration-outbox-transport.ts` 头注释原文：

> 本地文件队列投递适配器（用户允许新增 `inbox deliver`）。
> 用途：在没有真实 IPC 的开发/演示环境里，端到端验证投递语义……
> 写入成功 = `delivered`（**交给下游消费者读取后删除**）。

即：**那是跨进程交付边界**，消费者在进程外（另一个 agent 运行时或后续接入）。仓库内没有它，不是遗漏。

### 字段往返核对（与 outbox 丢字段事故对照）

| 路径 | 处理方式 | 会否丢新字段 |
|---|---|---|
| 收件箱快照还原 | `collaboration-inbox-store.ts:251` 用 `...message` 展开后归一旧字段 | **不会**（未知字段随展开保留） |
| 收件箱入箱构造 | `collaboration-inbox.ts` 显式写入 mission/回复指向 | 已补 |
| **outbox 落盘** | 原先**固定字段列表** | **会丢** → 2026-11-15 已修 |
| outbox 读取 | 仓内不存在（消费方实现） | 不适用；消费方需解析这两字段 |

结论：仓内唯一的丢字段缺陷在 outbox 写入侧，已修复并有反例；收件箱侧不存在同类问题。

### 重放去重：接线与"先判顺序"（2026-11-16，用户裁决 A）

**先承认问题**：`CommDeliveredMessageStore` 此前只有测试调用、生产零引用
（`scripts/audit-product-reachability.mjs` 实跑：生产提及 0、测试构造 7）——
裁决第 2 条在生产上**并未生效**，卡内"已做"是夸大。本轮接线修正。

| 改动 | 位置 |
|---|---|
| 邮箱入库接入重放去重端口 | `feedback-process/mailbox-journal.ts`（`replayDedupeStore` 选项） |
| 主进程装配 | `application-runtime.ts`（`new CommDeliveredMessageStore({ baseDirectory: stateDirectory })`） |
| 子进程装配 | `feedback-process/entrypoint.ts` |
| 反例 5 条 + 装配守卫 1 条 | `tests/core/unit/mailbox-replay-dedupe-wiring.test.ts`、`tests/architecture/comm-reply-routing-wiring-guard.test.ts` |

### 为什么 messageId（重放）必须**先于** idempotencyKey（幂等）

两者是**不同维度**，不能混用：

| 键 | 含义 | 语义 |
|---|---|---|
| `messageId` | **消息实体**身份 | 同一条消息重发 ⇒ **静默去重 + 次数累加**，跨重启有效 |
| `idempotencyKey` | **业务意图**身份 | 同一次意图重发 ⇒ 同键同内容复用序号；同键异内容 ⇒ 拒绝 |

**顺序差异的实际后果**：

| 场景 | 先判 messageId（本轮实现） | 先判 idempotencyKey（若反过来） |
|---|---|---|
| 同 messageId + 同 idempotencyKey（普通重发） | 命中重放 ⇒ **次数 +1** | 命中幂等 ⇒ 直接返回序号，**次数不增** |
| 同 messageId + 换 idempotencyKey | 命中重放 ⇒ 去重 + 次数 +1 | 不命中幂等 ⇒ 继续入库 ⇒ **重复入队** |
| 同 idempotencyKey + 换 messageId | 不命中 ⇒ 走幂等 ⇒ 同内容复用/异内容拒绝（保持既有） | 同左 |
| 同 messageId + 同 idempotencyKey + **内容不同** | 命中重放且内容摘要不同 ⇒ **拒绝** `operation-not-idempotent` | 命中幂等 ⇒ 拒绝（同样拒绝，但**计数值不涨**） |

**结论**：把幂等放前面，"带重复次数"永远只能得到 1（普通重发全被幂等短路），
裁决等于没实现；而且换 key 重发会真重复入队。因此**必须先判 messageId**。

**风险控制**：先判 messageId 的固有风险是"同 id 不同内容被静默吞掉一份"，
所以实现里对**内容摘要**做了比较（source/recipient/priority/project/mission/task/replyTo/payload），
不一致即 `operation-not-idempotent` 拒绝——静默只对"真正同一条消息"生效。

**写入顺序**：重放记录在**邮箱写盘成功之后**登记，避免写盘失败时留下"已投递但邮箱无此消息"的幽灵记录。

> **2026-11-30（NEXT60 R29）：投递地址探测实现（接线未落地，已回滚）**
>
> - 新增 `feedback-process/delivery-address-probe.ts`：按个体登记表判定"已知地址"（存在且未回收；
>   读不到登记表 ⇒ **fail-closed**），与 `DeliveryWorker.isRecipientAddressKnown` 的契约一致。
> - 反例 3 条（已登记/未知/空地址）。
> - **接线尝试失败（已回滚）**：把探测挂到 `feedback-process/entrypoint.ts` 的默认 worker 后，
>   **9 个既有入口测试失败** —— 它们使用**未登记的合成收件人**验证投递，新口径把它们判为未知地址。
>   这说明该测试族需要"先登记收件人"，属于**测试夹具改造**而非实现缺陷；本轮时间不足以完成改造，
>   为不破坏门禁**整体回滚接线**，只保留可独立验证的探测模块。
> - **仍未做（如实）**：把探测接入生产投递路径（需同批改造入口测试夹具）；跨项目授权通道等其余项不变。

> **2026-11-30（NEXT60 R34 状态更正）**
>
> 投递地址完整性：**探测实现已交付，接线未落地（待决策）**。
> - R29：`feedback-process/delivery-address-probe.ts`（登记表口径、fail-closed，提交 `ad009ecb`）；
>   反例 `tests/core/unit/comm01-delivery-address-probe.test.ts`。
> - R30：接线两次尝试分别导致 9 / 8 个入口测试失败并回滚；证据与决策请求见
>   [COMM01_DELIVERY_ADDRESS_EVIDENCE_2026-11-30](../reports/COMM01_DELIVERY_ADDRESS_EVIDENCE_2026-11-30.md)。
> **待决策**："已知地址"口径（登记表 vs 状态表）与主 Agent 是否登记。**未改产品行为**。

> **2026-11-30（NEXT60 R37 接线落地）**
>
> R30 的接线阻塞已解除：采用**登记表口径**（存在且未回收 = 已知地址；读不到登记表 ⇒ fail-closed）。
> - `feedback-process/entrypoint.ts` 默认投递 worker 现在挂 `isRecipientAddressKnown`；
> - 同批改造入口测试夹具：投递前**登记收件人**（此前夹具只登记发送方）；
> - 新增反例：未登记收件人 ⇒ **不投递**（`feedback-entrypoint-refactor.test.ts` ⑨）；
> - 既有 37 条入口测试全部通过（`feedback-entrypoint*.test.ts`）。
>
> **仍未做**：跨项目授权通道、经唯一上级代理转达、UI 投递状态展示（不因本次接线而声称完成）。
