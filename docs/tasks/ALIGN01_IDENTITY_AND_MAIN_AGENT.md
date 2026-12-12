# ALIGN-01：稳定个体身份与只读主 Agent 主干

日期：2026-10-27。状态：**implemented-unverified（2026-11-22 对账）**：01-01/01-02/01-05/01-07 已交付；01-03 的自动提交入口已接（`isMainAgentProposalAutoSubmitEnabled`，见 2026-11-05 对账）；01-04 直投产品入口已接（2026-11-08 收口）；01-06 真实 mission 终态→索引→读回已跑通（2026-11-08 收口）。原"部分交付"表述已被后文收口记录取代；整卡仍无人工验收，不标 done。

## 验收记录（2026-12-12）

- 现状对账：稳定身份/主 Agent 主干相关实现仍在；`align01-*` 测试入口存在。
- L2 证据：`npx vitest run` `coord05-*` + `align01-*` → 23 files / 116 tests passed。
- 结论：维持 `implemented-unverified`（整卡仍无人工验收，不标 done）。
- 下一步：人工走一次主 Agent 提案→直投→mission 终态读回链路。

执行约定：只修改本卡负责范围；先备份覆盖前文件，保留并行工作。每轮一个编号步骤，超过 3 小时拆分剩余步骤继续。允许更新本卡与所属仓库索引，不授权安装依赖、提交推送或调用真实付费模型。本轮沿用用户要求，不编写/运行测试，不构建或人工验收；按源码调用链交付证据，完成只能标 implemented-unverified，不得宣称运行验证通过。既有测试和 CI 不删除、不弱化。发现相关实现已存在则复用，不重复造轮子；缺少可信授权或遇并行覆盖冲突只阻塞对应步骤。具体模型是否曾替换设计无可靠证据，不作来源归罪。

前置：ALIGN-00。负责 main-controller、个体记忆/会话目录、公共 SDK 身份透传；不改调度优先级。
## 固定实现
1. 复用稳定 projectIdentifier、conversationIdentifier、agentInstanceId；runIdentifier 与 missionIdentifier 单独使用。不存在稳定会话实体时新增最小持久映射，不以宿主进程 ID 或任务 ID 代替会话。每个角色可有多个个体，记忆键必须精确到个体。
2. 修正 ponder 每次生成新个体的路径：一次会话选择既有主个体，新调用仅新建 run；新会话是否复用个体由明确持久关联决定，不按角色名称猜测。恢复时保留个体，关闭后新建必须获得新 ID。
3. 默认用户对话进入主 Agent 交流与高层评估；主 Agent 在全部权限模式下只暴露读取工具。通过既有本地提案控制面提交任务，模型不能直接 spawn、执行、写盘或填写认证授权字段。
4. 提案包含目标次级个体、用户原始任务引用、前驱/后继、expectedRevision、来源和所需产物。由本地服务校验后写入任务序列。小型明确直投是带用户来源的显式路由，不经主模型再次拆解。
5. 任务交付提案后立即释放主 Agent 的任务等待，不等待下级执行完成；单条主 Agent 处理预算上限 180 秒，耗尽保存已知进度并明确返回待补信息/待继续，不能伪造已分发。不能用无限模型重试占住通信。
6. 下级报告进入主 Agent 的只读报告索引并带来源；到用户后续相关交流再读取，不自动把全部报告塞入主上下文。必要提醒由本地通知层发送，不改记忆归属。
7. 旧身份映射只能根据可核对关联迁移；不能按同名角色拼接历史。无唯一关联保持独立并标未知。
## 交付与关闭条件
新增外部信息之外的通用身份/提案契约文档；列出默认交流与显式直投两条生产路径。身份持久化和读入消费者均接上才完成。安全规则继承原权限引擎，不将主 Agent 只读误实现为“主 Agent 无法提出任务”。


## 检查点记录

### 01 稳定身份分层（会话／个体／运行）——implemented-unverified（2026-10-28）

**问题**（ALIGN-00 静态基线，本轮复核仍成立）：`handleUserMessage` 每条消息新建 mission；
ponder 每次生成 `main:ponder:<随机>`；`missionId`/进程内 Map 同时充当"会话"。
⇒ 重启后无法回答"新消息属于哪个会话/哪个主个体"，个体记忆与读取抑制账本没有稳定归属。

**交付**（同一检查点，不新建第二套调度）：

| 层 | 位置 | 作用 |
|---|---|---|
| 契约 | `docs/adr/0044-conversation-individual-and-run-identity.md` | 五层标识分工 + 四条不变量 |
| 存储 | `packages/core/src/orchestration/conversation-identity-store.ts` | `<state>/conversation-identity/conversations.json`（原子写、`.bak` 恢复、revision 单调、互斥） |
| 装配 | `packages/core/src/application/application-runtime.ts` | 默认启用；`isConversationIdentityEnabled === false` 关闭；透传 `mainAgentInstanceId` |
| 入口 | `packages/core/src/orchestration/main-controller.ts` | `handleUserMessage({ conversationIdentifier? })` → 解析会话 → 落 mission → `beginRun` |
| 消费者 | 同文件 `getMissionConversationIdentifier`；`mission-manager.ts` 的 `summary.conversationIdentifier` | 只读查询 + 历史视图可读的会话投影 |
| 错误码 | `packages/core/src/core/errors.ts` | `conversation-identity-{not-found,closed,conflict}` |

**四条不变量（代码强制）**：
1. 会话/主个体标识命中 `mission-*`、`pid:*`、`process-*`、`host:*` ⇒ 冲突（不拿进程/任务冒充会话）；
2. 已登记会话**沿用其主个体**，不因换进程改绑（改绑只走显式 `openConversation`，参数不符即冲突）；
3. 已关闭会话拒绝继续登记运行；继续必须开新会话（新个体）；
4. 无 `projectIdentifier` 的消息不写映射（宁可不记，也不挂到默认项目上）。

**调用链**：`handleUserMessage` → `resolveConversationIdentityForMission` →
`ConversationIdentityStore.resolveOrOpenConversationForProject` → `MissionManager.createMission`
→ `beginRun`（按 mission 幂等）→ 内存 `missionConversationIdentifiers` + 摘要字段。

**验证状态（如实）**：**未编写/未运行测试、未人工验收**（沿用用户口径）。
已通过：`npm run typecheck` exit 0、`npm run lint` exit 0（顺带修掉 5 处基线 lint 红灯）、
`npm run build` 成功（沙箱内 esbuild `spawn EPERM`，经一次性放行后成功）。
⇒ 只能标 **implemented-unverified**，不得宣称"身份恢复已可用"。

**仍未完成**：02 ponder 个体复用；03 主 Agent 只读主干的提案控制面；04 提案字段与
"小型任务显式直投"；05 180 秒预算与释放等待；06 报告索引来源注入；07 旧身份迁移规则。
（03–07 的生产接线均未开始，本卡不得标 done。）

### 02 ponder 复用既有主个体——implemented-unverified（2026-10-28）

**旧行为（实测基线）**：`respondInPonderMode` 每次 `main:ponder:<8hex>` ⇒ 同一会话连续追问
换三个"个体"，个体记忆/读取抑制账本/汇报来源无法归属。

**改法**（`packages/core/src/orchestration/main-controller.ts`）：
1. `handleUserMessage` **先解析项目归属**再分模式（此前 ponder 完全拿不到项目）；
2. ponder 走与 mission 相同的 `resolveConversationIdentityForMission`：命中会话 ⇒ 用
   **登记过的主个体**；无映射但装配层有稳定 `mainAgentInstanceId` ⇒ 用它；两者都无才退回临时 id；
3. 每次调用登记一条**无 mission 的 run**（run 与 mission 正交），因此"持续追问"是
   同一会话/同一主个体/多条 run；
4. `resolveConversationIdentityForMission` 返回值扩展为
   `{ conversationIdentifier, mainAgentInstanceIdentifier }`，mission 分支行为不变。

**有意不做的**：不按角色名/模型名匹配历史个体（卡内禁止猜测）；不给已关闭会话"续命"。

**验证状态**：未编写/未运行测试、未人工验收；`npm run typecheck` exit 0、
`npx eslint main-controller.ts` exit 0。⇒ **implemented-unverified**。

### 03 只读工具面 + 本地提案边界——implemented-unverified（2026-10-28）

**审查发现（实测）**：`MainAgentReadonlyToolProjection` 虽已存在并被 `getMainAgentToolProjection`
使用，但 ponder 的工具面只看 `PONDER_READONLY_TOOL_NAMES`，**不看投影** ⇒ 两处白名单可漂移；
`ConversationTaskInsertionController` 已校验来源/优先级/锚点，但**没有面向主 Agent 的入口**，
无法阻止模型在字段里自填来源或授权。

**交付**：

| 层 | 位置 | 作用 |
|---|---|---|
| 契约 | `docs/adr/0045-main-agent-task-proposal-boundary.md` | 提案字段白名单 + 六条拒绝规则 + 只读单一权威 |
| 解析/提交 | `packages/core/src/orchestration/main-agent-proposal-contract.ts` | 严格白名单、禁用身份/授权字段、用户任务引用一致性、层级 ≥1、目标≠自身；委派既有控制面 |
| 入口 | `main-controller.ts` 的 `submitMainAgentTaskProposal`（**本地控制面，非模型工具**） | 取会话主个体 + 最近用户消息引用，构造 harness 上下文 |
| 引用持久化 | `conversation-identity-store.ts` 的 `ConversationRunRecord.userMessageReference` | 提案必须对应一次真实用户消息 |
| 只读权威 | `application-runtime.ts` | 装配期校验 `PONDER_READONLY_TOOL_NAMES ⊆ 投影`（违反即启动失败）；运行时工具名 = 已注册 ∩ 投影 |

**六条拒绝规则**：未知字段拒绝；身份/授权字段拒绝（`task-sequence-permission-denied`）；
引用不一致拒绝；来源个体无法确定拒绝（不以匿名来源提交）；目标=自身拒绝；层级 0 拒绝。

**未做（如实）**：默认对话 → 主 Agent 高层评估仍缺（依赖 ALIGN-02-02 的规划与权威序列）；
`requiredArtifactIdentifiers` 属 01-04，当前提交会被"不支持的字段"拒绝；小型任务直投、
报告索引来源未接。

**验证状态**：未编写/未运行测试、未人工验收；`npm run typecheck` exit 0、
`npx eslint <本批文件>` exit 0、`npm run build` 成功。⇒ **implemented-unverified**。

### 04 提案字段：所需产物 + 直投路径审计——**部分交付**（2026-10-28）

**已交付：所需产物进入任务序列**
- `AgentTaskNode.requiredArtifactIdentifiers?: string[]`（`core/types.ts`，schema 有界 50 项）；
- `InsertTaskInput` / `TaskInsertionProposal` / `MainAgentTaskProposalContract` 三层透传；
- 校验：非字符串数组、>50 项、重复项一律拒绝；**语义明确为"声明要产出什么"，不证明已产出**
  （完成判定仍走产物登记/完成门禁，不得用本字段谎报 done）。

**审计结论（直投路径，未接线，附证据）**：
1. `DirectDispatchController.dispatchDirectTask` 已实现"用户显式路由 + 保持 user 来源/层级 0 +
   不调用主 Agent 模型"，`t08cRoutingFacade` 也已装配；
2. 但 `executeDirectDispatchCommand`（`packages/tui/src/cli/commands.ts:2176`）**未在 `cli.tsx` 注册**
   —— 全文件检索 `direct-dispatch` 命中 0；
3. 公开 SDK 检索 `directDispatch|dispatchDirectTask` 命中 0 ⇒ 没有任何产品入口能调用它；
4. 且 `insertTask` 要求目标序列已发布，而全仓**只有 `publishSequence` 定义、没有任何生产调用方**
   ⇒ 即使接上命令行，直投也会以 `task-sequence-not-found` 失败。

⇒ 直投的消费者**刻意留到 ALIGN-02-01**（权威任务序列与持续调度）一起接，避免在这里
另造一套序列创建/生命周期语义。本检查点**不标 04 完成**。

**验证状态**：未编写/未运行测试、未人工验收；`npm run typecheck` exit 0、
`npx eslint <本批文件>` exit 0、`npm run build` 成功。

### 05 主 Agent 单条处理预算（180 秒）——implemented-unverified（2026-10-28）

**审查发现（实测）**：`SMART-01-04` 的 `MAIN_AGENT_DISPATCH_DEADLINE_MILLISECONDS = 180_000`
与 `evaluateInstructionDeadline` **早就存在但没有任何执行方**：ponder 的 `AbortController`
从未被 abort，慢模型/长工具循环会一直占住会话；也没有任何"超期记账"。

**交付**：
| 层 | 位置 | 作用 |
|---|---|---|
| 契约 | `docs/adr/0046-main-agent-turn-budget.md` | 硬上限、超期语义、记账字段、落库失败不阻塞 |
| 记账 | `packages/core/src/orchestration/main-agent-turn-budget.ts` | `MainAgentTurnProgressRecord` + 常量 180s；`isTaskDispatched` 恒 false |
| 执行 | `main-controller.ts` `respondInPonderMode` | `AbortSignal.timeout(180s)` + `AbortSignal.any(取消)`；超期当场输出 `[需要继续]` |
| 只读查询 | `getLastMainAgentTurnProgress()` | 供 UI 呈现"超时/待继续" |
| 落库 | `application-runtime.ts` | `<state>/main-agent-turns/<turnId>.json`（原子写；失败不阻塞对话） |

**assist 侧**：创建 mission 后**立即返回**、不 await 下级执行 —— 既有行为即满足
"交付后释放等待"，本轮只核实未改动。

**未做（如实）**：UI 呈现、超时后自动续跑（只有文案承诺）、assist 分支的主 Agent 模型轮次
（等 ALIGN-02-02）、记账保留策略；Provider 侧重试上限未逐一审计。
**超期路径没有用真实慢模型触发过 ⇒ 不宣称"超时一定生效"。**

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

### 06 下级报告入只读索引（带来源、按需读取）——implemented-unverified（2026-10-28）

**审查发现（实测）**：`MainAgentReportArchiveIngestor` 与 `MainAgentReportReader` 都齐备、
装配也接了来源认证端口，但 `ingestTertiaryTerminalReport` **零调用方**、
`TertiaryTerminalReport` **零生产者** ⇒ 索引永远为空；且正常流程里次级主体**从未登记**，
来源认证会一律拒绝（只有 CLI 两个合成场景硬编码登记）。

**交付**：
| 要点 | 位置 | 说明 |
|---|---|---|
| 来源登记 | `main-controller.ts` `resolveSecondaryAgentInstanceIdentifier` | 与调度器同一标识登记 `secondary` + missionId；`RegisteredAgentDirectory.hasAgent` 防重复 |
| 终态写入 | `ingestMissionTerminalReport`（assist 的 `onReportToMain` 与 `onMissionGateBlocked`） | done→completed / cancelled→terminated / blocked→blocked；**索引失败不回滚终态** |
| 不编造证据 | 同上 | `executedChecks` 无真实命令/退出码时**留空**；摘要只写计数 |
| 幂等 | 同上 | `reportId` 含摘要短哈希；同内容不重复写，状态变化生成新报告 |
| 按需读取 | `selectRelevantReports` / `listReportIndex` | token 预算 + maxReports；**无任何自动注入路径**（prompt 装配不含报告） |
| devolve 边界 | `launchDevolveMission` | 无下级 ⇒ **不登记、不写报告**（不伪造来源） |

**证据**：全仓检索 `listReportIndex|selectRelevantReports|MainAgentReportReader` 只命中
定义与这两个公开入口；`context-prompt-assembler.ts` 检索 `report` **0 命中** ⇒ 不存在自动注入。

**未做（如实）**：三级任务包级报告（属 ALIGN-03）、提醒推送、保留策略、UI 展示；
token 预算仍是"JSON 长度/4"的粗估。**没有**用真实 mission 跑通"终态 → 索引文件 → 读回"。

### 07 旧身份映射：只读迁移判定——implemented-unverified（2026-10-28）

**交付**：
| 层 | 位置 | 作用 |
|---|---|---|
| 判定 | `packages/core/src/orchestration/legacy-identity-migration.ts` | 纯函数 `analyzeLegacyIdentityAssociations`：四条规则、确定性 |
| 取样 | 同文件 `collectLegacyIdentitySnapshot` | 只读读取会话映射 / mission 摘要 / 个体记忆目录（`decodePathSegment` 反解） |
| 消费 | `packages/core/src/public-sdk.ts` `auditLegacyIdentityMapping(stateDirectory)` | 公开 SDK 入口；返回 `isMigrationApplied:false` |
| 契约 | `docs/adr/0048-legacy-identity-migration-audit.md` | 规则与"不迁移"边界 |

**四条规则**：①摘要声明 + 运行记录一致才关联；②恰好一个会话引用才关联；
③多个会话引用 ⇒ 独立 + 标歧义（不挑最近）；④`main:ponder:*`/`scheduler:*` **永不合并**；
个体记忆只在恰好一个会话引用时归属，否则独立 + 未知。**声明本身不是证据。**

**未做（如实）**：没有写回/迁移执行（需显式授权入口 + 备份回滚）；没有 CLI 子命令；
ALIGN-04 尚未消费；**没有在真实旧状态目录上跑过**；run-history/报告索引里的旧身份未纳入。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。


## 2026-11-05 对账：01-03 成功提交已补齐

- 规则矛盾已修复（ADR-0208）：提案契约禁止主 Agent 投自己，而序列层只允许用户/所有者管理
  ⇒ 允许**创建者**管理派生次级的序列，创建关系只能由宿主登记；
- 派生关系**持久化**到 `AgentCreationRegistry`，重启后仍可提交；
- 证据：`tests/core/integration/align01-03-proposal-success.test.ts`、
  `align01-03-persisted-derivation.test.ts`；公开全量 601 files / 4200 tests 通过。
- 本卡 01-04（直投消费）与 01-06 仍为部分交付，整卡不判通过。

## 04 收口（2026-11-08）：直投产品入口接通

**此前结论**："`executeDirectDispatchCommand` 未注册、SDK 无导出 ⇒ 没有任何产品入口能调用它"。
本轮逐条补齐，并把旧的缺陷一并修正：

| 层 | 位置 | 变化 |
|---|---|---|
| 核心入口 | `main-controller.ts` `dispatchDirectTask` | **认证身份由本地注入**，调用方自带的 `authenticatedUserId` 不被采纳；目标序列必须已发布（不存在 ⇒ `序列不存在`，不静默建序列） |
| 附件 | 同文件 | 不再用全零占位哈希凑 schema：`attachedContextReferenceHashes` 由调用方给出，无真实哈希 ⇒ schema 拒绝 |
| revision | 同文件 | `expectedSequenceRevision <= 0` 时取**真实快照** revision（旧 CLI 硬编码 1） |
| SDK | `public-sdk.ts` | `dispatchDirectTask` 加入 `PublicApplicationService` 与 facade |
| CLI | `cli.tsx` | 注册 `direct-dispatch`（`--target/--scope/--instruction/--acceptance/--anchor/--context-hash/--force/--json`）与 `agent-tree`（此前两者都只有实现、没有注册） |
| 错误呈现 | `cli/commands.ts` | 被拒时输出人话并置非零退出码（此前抛裸栈、退出码丢失） |
| 只读视图 | `application-runtime.ts` | 暴露 `taskSequenceStatusController`（测试与诊断可读序列，不派发） |

**验证**：`direct-dispatch-production` 8/8：
产品入口成功投递（插入节点 `sourceKind=user`、`priorityTier=0`）、
缺认证身份被拒、伪造用户来源被拒、目标次级不存在被拒、
不符合资格且未强制 ⇒ 无损回主 Agent、序列不存在 ⇒ 如实失败；
CLI 实测：`direct-dispatch --help` 正常、未知目标输出 `astarray: 序列不存在: …` 且 exit 1；
`agent-tree --json` 输出四层视图。
公开全量 **626 files / 4311 tests** 通过。

**仍未做（如实）**：TUI/GUI 内的直投交互入口（本轮只补 CLI/SDK）；直投任务的产品级端到端
（投递 → 次级实际执行 → 回执）未实测；跨项目直投拒绝仅在控制器层校验，"项目"字段尚未进入信封。
本检查点标 **implemented-unverified**。

## 06 收口（2026-11-08）：真实 mission 终态 → 索引 → 读回

**此前缺口**（卡内如实记录）：所有报告索引证据都是**合成调用**
（直接 `ingestTertiaryTerminalReport` 手填数据），从未用真实 mission 跑通终态写入路径。

**本轮补齐**（`tests/core/integration/report-index-real-mission.test.ts` 2/2）：

| 断言 | 结果 |
|---|---|
| 真实 mission 跑到终态 ⇒ 索引非空 | 通过（assist + mock runtime，最多 30s 等终态，再给终态写入 5s 落盘窗口） |
| 索引条目带 mission、来源个体、`sha256:<hex>` 内容哈希 | 通过 |
| `selectRelevantReports` 按需读回，且来源与索引一致 | 通过 |
| `tokenBudgetTokens = 0` ⇒ 返回空（预算优先，不静默超发） | 通过 |
| 未登记来源写入 ⇒ `报告来源认证失败` 且索引保持为空 | 通过 |

**仍未做（如实）**：三级任务包级报告（属 ALIGN-03）、提醒推送、保留策略（索引文件目前无上限/清理）、
UI 展示、token 预算仍是 `JSON 长度/4` 粗估。本检查点标 **implemented-unverified**（自动化已过，
未做人工/真实模型验收）。
