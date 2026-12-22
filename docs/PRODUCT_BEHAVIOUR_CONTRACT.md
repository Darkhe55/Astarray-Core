# Astarray 产品行为契约（从 AGENTS.md 拆出，2026-10-18）

> 本文件是**产品自身的行为约束**（实现与验收依据），与"施工 Agent 的工作规范"分离。
> 施工规范（命令、代码风格、提交/推送、证据与备份纪律）见 [`AGENTS.md`](../AGENTS.md)。
>
> **来源**：以下条目**逐字**来自拆分前的 `AGENTS.md`（2026-10-18 前的版本），未改写语义。
> 若与 ADR 冲突，以 ADR 为准；本文件不新增规则。

## 1. 权限与授权的执行时机

- 权限在工具实际执行前检查，不只派发时检查。
- 安装/外部软件操作（包括代码库、项目依赖、运行时、插件、工具链、系统包及会执行安装脚本或改变依赖解析结果的操作）先由本地控制面判定**实际作用范围**（S1–S7，见 `docs/adr/0039-auth-scope-and-adjudication-matrix.md` 与 `docs/adr/0043-governance-rule-migration-and-unification.md`）：项目内、作用范围已验证且受控的安装，在独立安装功能开关已开启且参数已绑定时，可由有权上级按设置批准；跨项目根、项目外缓存/环境写入、全局安装、外部软件控制及范围未知的操作必须取得逐次用户授权。任何安装仍须先询问用户是否已有可用资源；确认没有后，仅当独立安装功能开关已开启，才可发起绑定精确内容和参数的逐次授权，并在执行前复检。开关不得代替授权，不得使用会话记忆、Agent 推断或批量许可放行；`deny` 优先，未验证范围归人工裁决。
- 权限配置使用逐项三态决策 `deny/ask/allow`。放权模式的全部可配置权限默认 `allow`，协同模式使用独立默认矩阵，思索模式不可调整。用户可创建不设产品数量上限、具有唯一 ID 和可辨识名称的自定义权限模式并逐项配置。底层强制约束不进入可配置权限目录，不生成设置按钮，也不得由 TUI/CLI、帮助、导出配置、普通错误详情或模型提示向用户披露其存在或规则清单。

## 2. 模式（Ponder/Assist/Devolve）与权限组

- 主 Agent 模型在任何内置、自定义或临时提升后的模式中始终只能调用读取类工具；创建次级 Agent 和权限组控制属于本地会话控制面，不是主 Agent 工具。权限组及当前会话临时提升只决定会话内次级 Agent 的权限上限；次级 Agent 分发给三级 Agent 的权限必须是其当前有效权限的等于或更窄子集。
- 当前会话允许认证用户临时提升次级 Agent 的公开权限；默认作用于该会话全部现有及后续次级 Agent，也可显式限定具体次级 `agentInstanceId`。提升绑定会话、作用域、权限项、有效期和 revision，可随时撤销，关闭会话即失效且不修改基础 profile。关闭会话时可导出会话级公开有效权限为配置文件或新自定义模式；个体覆盖可选择分别导出，但不得导出授权 nonce、Agent 身份、会话令牌、一次性许可或内部执行信息。
- 思索模式只允许本地只读白名单工具查看项目文件、检索文本和查询只读任务状态；编辑、进程执行、网络访问、备份访问及任何未知或副作用不明确的工具必须由本地 harness 直接禁用，不能仅靠提示词约束。
- 工具副作用与敏感操作分类必须由本地确定性策略、参数检查和操作系统边界完成；云端模型或 AI 判断只能提供提示，不能成为授权依据。
- `.env`、`.env.*`、私钥、凭据库和本地敏感路径在思索、协同、放权三种模式下都禁止模型读取；该禁令由本地路径/内容策略在打开或返回内容前执行，模式升级、会话授权和模型声明均不能绕过。
- 模式中文名称固定为：Ponder＝思索模式、Assist＝协同模式、Devolve＝放权模式。

## 3. 工具行为、证据与循环保护

- 高严谨性任务由本地规则标记，并强制调用事实验证工具形成证据包。证据优先级固定为“资料搜索依据 > 本地实验验证 > 纯推理验证”；工具只能报告来源、覆盖、冲突与局限，不能替用户给出最终合格结论。
- 文件读取和其他可重复工具必须使用本地反自指/活锁保护：同一调用源短时间重复读取未变化资源时拒绝并返回已有读取回执和剩余等待时间；循环调用、无进展重试和 Agent 互相回派必须有本地检测与有界中止。
- 反馈工具为独立进程，不得退化为进程内定时器或协程。
- 每条反馈消息必须携带经过 schema 校验的信息来源；Agent 来源必须具体到不可复用的 `agentInstanceId`，转发时保留原始来源。

## 4. 记忆、存档与个体隔离

- 主、次级、三级每个具体 Agent 都以不可复用的 `agentInstanceId` 为唯一存档所有者，使用独立记忆域、工作存档、上下文、缓存和消息视图；禁止角色级或同级共享存档。同级 Agent 之间也不得直接读写对方记忆。跨 Agent 仅可经本地控制器显式选择条目，生成带来源、revision 和哈希的不可变附件；附件只用于当前任务且不得自动并入接收方长期记忆。

## 5. Git 职责与多 Agent 分工

- 涉及 Git 写入的多 Agent 任务必须由次级 Agent 负责分支/工作树分流、差异审查、测试验证和受控合并；三级 Agent 只能提交到分配给自己的隔离分支，不得自行合并、变基、推送或删除分支。
- 每个调度 Agent 必须在自己的记忆存档域维护独立的待办任务偏序集；任务发布者可指定插入前驱/后继。用户任务默认优先级层级 0，Agent 或工具生成的任务只能使用层级 1 或更低优先级；调度从当前可执行节点中按优先级、同级稳定顺序选取。

## 6. 编排控制流与任务偏序

- 默认控制流中，主 Agent 只与用户交流、评估并生成任务插入提案；本地控制面验证来源和 revision 后把原始用户指导或主 Agent 派生设计插入次级 Agent 的待办偏序集。用户来源保持层级 0，主 Agent 派生节点仍是 Agent 来源且只能层级 1 或以下。主 Agent 提交后立即继续对话，不等待后台执行。
- 次级 Agent 持续从自己的 ready set 按偏序和优先级向三级 Agent 分发任务链，决定唤醒复用还是新建具体三级个体，并负责三级 Agent 生命周期、Git 分流/审查/合并，以及在当前有效权限允许时执行 GitHub/远端项目控制和传输。三级 Agent 是持久个体（UTLA §3）：持有自己的权威任务列表，按优先级循环拉取中心任务执行，排空后休眠而非等待关闭，完成或中断后及时向任务发布源汇报。
- 次级 Agent 的任务终态汇报只由本地接收器写入主 Agent 报告索引，常规汇报不得自动唤醒主 Agent 模型或注入当前对话（UTLA §5 反馈分档）；阻塞、需用户裁决、权限请求与告警类升级反馈可作为高优先级任务唤醒主 Agent 循环。主 Agent 仅在后续用户交流需要时只读选择相关报告。三级 Agent 排空后进入休眠；长期空转、上下文/消息预算超限或健康异常时，由次级 Agent 通过受控流程收口并回收；需要接手时创建新 `agentInstanceId`，显式选择旧存档条目形成 handoff，禁止复用身份或默认复制完整历史。
- 各层 Agent 实例不设累计、同级或存档数量的产品硬上限；单会话仍只有一个当前用户沟通主 Agent。并发、Provider、内存和磁盘限制只用于排队、暂停与回收，不得转化为历史实例数量配额。

## 7. 工具说明回执（G4）

- 次级和三级 Agent 第一次接收某工具组时获得完整公开用法；同一工具组 revision 后续只注入固定的 `ASTARRAY_TOOL_HELP_REQUEST_V1` 提醒。Agent 忘记用法或缺少工具时必须按标准格式请求；当前已分配工具由本地控制器直接返回该工具用法，未分配、不可用或不存在的能力按默认上级逐级反馈。三级 Agent 的默认工具帮助上级始终是其所属次级 Agent。工具说明回执按具体 `agentInstanceId` 隔离，不构成授权。
- 四级 Agent 的工具说明回访沿用 `ASTARRAY_TOOL_HELP_REQUEST_V1`：首次接收工具组时获得完整公开用法，同 revision 后续只收固定提醒；其默认工具帮助上级是所属三级 Agent，未分配或不可用能力再由三级逐级上报。工具说明回执仍按四级具体 `agentInstanceId` 隔离且不构成授权。

## 8. 沟通句柄转交

- 直属上级经当前权限和用户裁决授权后，可把直属低一级 Agent 的不透明沟通句柄转交给一个具体同级 Agent。转交只允许独立反馈进程中的限定通信，不暴露 IPC 地址或令牌，不转移任务所有权、记忆、偏序集、Git 职责、工具分配或权限；grant 不可再转授，Agent 回收、关系/任务/profile revision 变化、到期或撤销时失效。

## 9. 备份与删除

- 任何删除、文本删减、替换、截断或覆盖必须由执行工具在变更前自动备份；自动备份过程不经过模型。后续只能经受控备份工具读取或恢复。
- 删除备份使用独立特权入口：协同模式必须警告、暂停发起 Agent 并逐次取得用户授权；放权模式不提示但写入高查阅优先级审计日志。

## 10. 任务完成事件与有界续跑

- 每次模型任务完成时必须返回版本化的明确完成控制事件；本地运行时只有在事件合法且任务状态、验收门禁和未决调用均确认完成后才结案。输出提前结束、缺失完成事件或标识与本地状态不符时，由本地看门狗从检查点有界续跑，禁止无限重试或重复副作用。

## 11. 用户沟通与层级职责（含四级）

- 主 Agent 仍是单会话唯一的连续用户对话者，负责总体方向、全面布局、跨任务权衡和把技术反馈转写为适合用户理解水平的说明。默认消息发送给主 Agent；目标明确且无需方案讨论的小任务可由界面推荐“直接交由次级执行”，认证用户确认后由本地控制面把原始用户任务信封直投具体次级 `agentInstanceId`，但不建立用户与次级 Agent 的独立对话。次级结果默认以 `SECONDARY_USER_FACING_SUMMARY_V1` 汇报主 Agent，再由主 Agent告知用户；原始来源和关键风险不得在转述时丢失。
- 次级 Agent 是项目执行细节所有者。需要了解项目时优先派出只读 `project-reconnaissance` 三级 Agent 查阅允许范围内的源码、文档、测试和 Git 信息，并只接收带来源、revision、hash、内容指纹和 token 预算的 `PROJECT_CONTEXT_DIGEST_V1`；大量原文与工具输出保留在侦察 Agent 个体存档，不得灌入次级上下文。
- 次级 Agent 负责任务详细规划、偏序集插入、分发、三级生命周期和项目级 Git 集成，并为代码任务任命具体实现、测试和验收三级 Agent。实现者不得验收自己的产出；高风险任务的实现、测试、验收必须使用三个不同 `agentInstanceId`。次级只有在提交哈希、测试、验收、人工体验和操作授权门禁均满足时才能判定 merge-ready，否则必须返修或等待用户。
- 三级 Agent 在紧急、任务量大、存在可并行子链或用户策略允许时，可经本地控制面向四级 Agent 分发自己任务链内的严格子链。四级 Agent 使用独立不可复用身份、记忆、mailbox、缓存、存档和 worktree，权限/工具/范围/期限不得宽于三级，且不能继续创建第五级。三级可审查并把直属四级贡献合入自己获分配的三级任务分支，但仍不得向 mission 集成分支、用户目标分支或远端合并；项目级最终集成仍只由次级 Agent 执行。

## 12. 模型选择、预置与工匠

- 主、次级、三级、四级每个具体 Agent 均可在用户允许的模型/Provider 列表内独立选择或在安全检查点切换模型；模型切换不得改变 `agentInstanceId`、记忆域、任务所有权、工具、权限、Git 职责或优先级。用户可按层级、用途和具体任务类型设置不设产品数量上限的模型列表，并创建办公文档、前端、编码、debug、测试、验收、侦察、绘图等 `TaskAgentPreset`。固定列表是硬上限，列表耗尽时阻塞而不是使用未授权模型；Provider 凭据不得进入模型上下文、日志、导出或反馈。
- 内置“工匠”是休眠的三级 Agent预设 `tertiary-preset:craftsman-v1`，只用所属次级已能分发的现有已授权基础工具定制可复用工作流。会话开始时不得创建实例或向次级 Agent注入完整说明；本地确定性阶段控制器根据活跃会话时长、已验收任务链、版本化里程碑、项目记忆公开索引规模或重复工作流指纹，在策略命中后经独立反馈进程向具体次级 Agent发送 `CRAFTSMAN_PRESET_AVAILABLE_V1`。用户可配置不设数量上限的阶段模板、`any/all` 阈值、提示词和披露动作；自动提示节点只能使用优先级层级 1 或以下，且不构成安装、权限、合并或验收授权。工匠产物必须生成 `CRAFTSMAN_WORKFLOW_BUNDLE_V1` 并由不同 Agent测试/验收。

## 13. 用户决策修订（2026-12-21，覆盖性条款）

以下条款由用户当面决策，优先级高于与本文件旧条款及既有契约的冲突处。

- **13.1 秘书定位**：秘书 Agent **不属于任何项目的等级体系**，默认定位是协助用户调度各项目运作。为统一上报路由代码，可把秘书**视为所有项目主 Agent 的名义上级**；但用户可不创建秘书、或越过秘书直接沟通主 Agent。与项目内上级的关键差异：项目内上级在自己已获授权范围内可直接批准下级授权请求（间接授权）；秘书因不属于任何具体项目、可能看不到项目内授权情况，**不具备该间接授权机制**，收到授权请求时只能转呈用户裁决。
- **13.2 逐级授权气泡**：agent 发出的授权请求默认向上级发起；上级权限可覆盖则由上级批准或拒绝，不可覆盖则逐级上报。每一级请求与答复都必须产生对应的向上请求气泡和答复结果气泡并逐级持久化。上报至用户时，授权按钮卡片必须包含**具体调用的命令**与**授权用途说明**；上报路径与原始发起 agent 名字为非必需。
- **13.3 Agent 创建规则**：主 Agent 只能由**用户手动创建**或**秘书创建**；主 Agent、次级、三级只能创建**自己下一级**的 Agent，且必须挂在自己名下。所有 Agent 必须持久化；运行历史至少以会话气泡消息格式提供用户翻阅入口。
- **13.4 空对象投递**：项目中没有任何 Agent 时，投递按钮显示为空对象；用户发送消息直接明确提示"未选择发送对象"。**禁止**在接收消息时自动创建主 Agent 或任何 Agent。点击投递按钮打开 Agent 列表，无需额外创建引导。
- **13.5 项目多路径做实**：一个项目可指向多个已有文件夹，**所有**项目文件夹都是工作区边界根（不只第一个）；agent 在项目外文件的操作一律按权限表（FolderGrant 等）规则判定。
- **13.6 委派循环**：用户向主 Agent 投递操作文件的任务时，主 Agent 因只读限制必须选择下级递出详尽方案；名下无下级时自行创建下一级后投递。次级收到任务下派时同样判断复用已有下级还是创建新下级，并负责任务执行的实际调度。所有 agent 间沟通信息必须用户可见，统一显示在各 agent 自己的会话气泡中，显示详细程度可在设置中调整。
- **13.7 气泡视角**：每个 agent 的会话视图以该 agent 为视角：左侧为接收内容（来自用户、秘书、上级、下级），右侧为自己的输出、工具调用与绑定自身的监控消息。
- **13.8 完成汇报双模式（默认 B）**：主 Agent 委派出去的任务组全部到达终态后的汇报方式支持两种模式，用户可在设置中随时切换，**默认 B**：
  - **A 索引模式（index-only）**：终态报告只写主 Agent 报告索引，不主动打扰；用户下次交流时由主 Agent 按需转述（契约 §6 原行为）。
  - **B 闭环模式（proactive）**：同一主 Agent 回合派生的全部子任务到达终态（done/blocked/cancelled）时，以高优先级唤醒主 Agent 做一次汇总回复，向用户报告结果与需要决定的问题。同一父任务最多唤醒一次，汇报回合自身不得再触发唤醒（防循环）。
  - **重启连续性（方案1+2）**：委派父子关系与汇总标记双写进 mission 关系索引（`parentMissionIdentifier` / `completionSummaryDeliveredAtIso`），重启后由 hydrate 恢复；门面桥绑定完成后做一次**启动补扫**——重启窗口期已到齐终态但未汇总的父回合补一次汇总唤醒，提示词如实标注「软件重启前结束的任务组」。唤醒端口成功才登记汇总标记，失败不登记、后续终态或补扫重试，不静默漏报。
- **13.9 委派任务执行模式**：委派子任务（origin=agent-delegation）是执行任务，不得继承对话模式的完成门禁豁免；一律走执行模式与严格完成门禁（修复 V8 实测的 0 工具空转 done）。

### 13.2 补充：逐级授权裁决链（2026-12-22 落地）

以下为本条 13.2 在核心裁决派发、收件箱请求/答复气泡持久化与 run-history 观测层的已实现口径（2026-12-22 落地）。

- **路由**：worker 权限请求（`buildPermissionAskFromEscalation` 解析升级文本；解析失败直接回退用户通道）沿创建链逐级上探（上级来源优先级：controller 内存身份档案 `parentAgentInstanceIdentifier` → 运行时创建登记表 `AgentCreationRegistry` 对应的 creator 映射 → 仅 legacy 未注册 worker 回落本次 mission 责任 agent）。第一个"自身被授予工具名覆盖请求工具"的上级为裁决人；上级授予范围未知（`null`）按不覆盖处理；到主层仍无人覆盖 ⇒ 用户通道；请求方未登记、创建链成环或超深 ⇒ `refused`（fail-closed 回退用户通道，不回退放行）。覆盖工具范围为 `allowedToolNames` 或注入的授予工具名查询结果。
- **惯例短路**：进入创建链路由之前先查项目授权惯例库（要求项目标识与当前权限组版本均非 null）。同指纹批准先例、无同指纹拒绝、权限组版本一致 ⇒ 不发起模型调用，直接登记作用域授权并下发 `{"action":"unblock","taskId":...}` 指令；登记抛错（如无认证身份）或版本/项目标识未知 ⇒ 不短路，继续路由或回退用户。
- **上级裁决**：路由到覆盖上级且已装配裁决 provider 时，调用一次性窄模型裁决（默认 60 秒预算、单轮 `maxLoopIterations: 1`、无可用工具描述符）。输入只含请求方、裁决人、上报链路、工具名、参数 JSON、用途说明与隔离过滤后的惯例条目（≤8 条；项目标识或权限组版本不可得时传空数组）。`approve` ⇒ 登记作用域授权（失败回退用户）+ 下发 unblock + 以 `origin="superior-decision"` 写入惯例库；`reject` ⇒ 下发 `{"action":"fail","taskId":...}` 结案 + 以 `origin="superior-decision"` 写入惯例库。provider 未装配、返回 `null`、抛异常或输出非法 JSON ⇒ 一律回退用户通道（fail-visible，不静默放行）。装配层默认在提供 `workerRuntimeFactory` 时启用该 provider（可用 `isSuperiorPermissionAdjudicationEnabled: false` 关闭）。
  - **知识注入口径（2026-12-22 用户裁定）**：目标是抑制 mission 内**项目无关**知识注入，而非隔离一切——与裁决**相关**的项目知识（如目标路径在项目中的性质、相关约定）应经相关性辅助判断后引入。当前一次性窄调用是 v1 保守实现：零注入保证无关知识为零，代价是相关知识也不会进入裁决上下文（仅显式传递的请求事实与过滤惯例条目可用）。后续方向：在裁决输入装配处增加相关性过滤的知识注入，不得退回全量注入。
- **用户裁决回写**：GUI 与 Lite 共用的 `decidePermissionAskRequest` 在本地裁决成功后，以 best-effort 钩子按 `ownerAgentInstanceId` 解析 mission 并查询其项目标识，回写惯例库（`origin="user-decision"`、`adjudicatorAgentInstanceId=null`）；项目标识不可得或记账失败不影响已生效裁决的返回。
- **观测**：非短路路径在路由解析后写一条 `routed` 观测，各终态写一条 `finished` 观测（短路命中只写 `finished`），由 controller 以 `model-note` 追加进该 mission 的 `RunHistoryStore`（事件去重键 `permission-adjudication:routed|finished:<taskId>`，`RunHistoryStore` 按 `eventIdentifier` 去重——**首条为准，同一 taskId 重复询问不覆盖旧观测**）。观测写入 best-effort，失败不影响裁决。
- **请求/答复气泡持久化**：裁决派发过程同时向 `CollaborationInboxStore`（GUI agent 会话视图读取源）写入终态气泡（`state: "completed"`，`receivedAtIso`/`deliveredAtIso`/`processedAtIso`/`completedAtIso` 齐填）：请求气泡在路由到覆盖上级（`routed` 且 `routeKind="agent"`）时落入**上级收件箱**（`sender` 为请求方、`replyTo` 为 null）；答复气泡在上级批准/拒绝（`finished` 且 `disposition` 为 `adjudicated-approve`/`adjudicated-reject`）时落入**请求方收件箱**（`sender` 为裁决上级、`replyToMessageIdentifier` 指回请求气泡标识，供 GUI 配对展示）。气泡标识为 `permission-adjudication:request|response:<taskId>:<fp12>`（`fp12` 为参数指纹前 12 位），同一任务同一工具同一参数重复触发只保留首条气泡，参数变化则生成新标识的气泡；同一气泡共享 `correlationIdentifier`。惯例短路命中（`auto-approved-by-guidance`）与回退用户路径不写这类气泡——不伪造"惯例库"发送者身份（用户卡片仍走既有授权卡片通道），由 run-history `model-note` 观测覆盖。气泡写入 best-effort，失败不影响裁决；坏档收件箱拒绝写入。
- **导出**：惯例库位于 `<stateDirectory>/permission-guidance/`，属状态目录内普通文件，随 ADR-0211 `relocateProjectTraces` 在 `sourceStateDirectory` 内整体搬迁/导出（服务仅默认排除 `envs/`，相对目录布局不变，无需额外接线）。

### 13.10 项目授权惯例库（2026-12-22 落地）

- **数据结构**：按项目存储于 `PermissionGuidanceStore`（`permission-guidance-store.ts`）。v1 指纹为 `sha256(toolName + "\n" + argumentsJson)`（工具名、换行、原始参数 JSON 逐字参与哈希，精确匹配，不猜"相似"）。条目字段：`entryIdentifier`、`projectIdentifier`、`requesterAgentInstanceId`（null=项目内通配请求方）、`adjudicatorAgentInstanceId`（null=通配裁决人，用户裁决写入即为 null）、`toolName`、`argumentsFingerprint`、`disposition`（`"approve"|"reject"`）、`reason`、`origin`、`evidenceQuote`、`permissionProfileRevision`（null=版本未知，不参与自动批准）、`createdAtIso`、`lastUsedAtIso`、`useCount`。
- **来源 `origin` 三值**：`"user-decision"`（真实用户裁决）、`"superior-decision"`（上级模型裁决）、`"user-instruction"`（用户明确授意；此时 `evidenceQuote` 必须非空，否则拒绝写入，保证来源诚实）。模型不得自行归纳生成条目。
- **去重**：同一项目内，若已存在 `requesterAgentInstanceId` + `adjudicatorAgentInstanceId` + `toolName` + `argumentsFingerprint` + `disposition` 全部相同的条目，只刷新其 `reason`、非空 `permissionProfileRevision` 与 `lastUsedAtIso`，不堆叠重复条目。
- **自动批准三条件**（`findAutoApprovePrecedent`）：① 存在同项目、工具名相同、请求方等于该请求方或为 `null` 通配、参数指纹相同的批准条目；② 同指纹匹配集合中**不存在**拒绝条目（拒绝先例优先：防止旧批准在权限组切换后突破拒绝）；③ 该批准条目的 `permissionProfileRevision` 非 null 且等于当前权限组版本（任一侧未知即不命中）。
- **权限组版本绑定**：切换权限组后，旧批准先例因版本不一致不再命中自动批准（回退模型/用户裁决）；拒绝先例不依赖版本匹配，仍继续压制同指纹自动批准。
- **隔离过滤**（`listRelevantForAdjudication`）：仅返回同一项目内满足以下条件的条目——`adjudicatorAgentInstanceId` 等于本裁决人或为 `null`、`requesterAgentInstanceId` 等于本请求方或为 `null`、`toolName` 等于本工具名或为 `"*"`；按 `lastUsedAtIso ?? createdAtIso` 倒序排序并截取 `maxEntries`（裁决链路传 8）。绝不返回绑定到其他具体裁决人或请求方的条目。
- **持久化与搬迁**：落盘于 `<stateDirectory>/permission-guidance/<sanitizePathSegment(projectIdentifier)>.json`（schemaVersion=1），经临时文件 rename 原子写入；`.bak` 备份在 `writeAtomicJson` 的 `beforeCommit` 钩子里完成——**先把旧主文件复制为 `.bak`，再 rename 提交新内容**（主文件损坏时可由 `.bak` 恢复上一版；读取端在主文件不可读时尝试 `.bak` 恢复，坏档/schema 不符抛 `journal-corrupted`）。随 ADR-0211 `relocateProjectTraces` 搬迁/导出。
- **user-instruction 自动归纳（2026-12-22 落地）**：在用户会话消息入口（`AstarrayApplicationFacade.submitConversationTurn`）以 fire-and-forget 方式（不 await、不影响回合结果，失败静默吞错）做保守归纳，**拿不准一律不记**：
  - **识别条件（同时满足）**：消息 trim 后非空且 ≤120 字符；含持续性标记之一（以后/今后/接下来/一律/总是/每次）；裁决词方向唯一——批准向（允许/批准/同意/放行/不用问/不必问/直接做/直接执行，匹配前剔除子串 `"不允许"`）或拒绝向（拒绝/禁止/不允许/不要再/别再/不要），双向同时命中或均无命中 ⇒ 返回 null 不识别。
  - **10 分钟窗口唯一绑定**：扫描各 agent 存档域权限询问记录，取 `status` 为 `allowed`/`denied` 且 `decidedAtIso` 在 10 分钟内的记录（按裁决时间倒序）；候选集合按 `toolName + operationFingerprint` 去重后必须**唯一**才绑定，多指纹歧义直接放弃。
  - **歧义与跨项目放弃**：除双向词、多操作指纹外，还要求能从绑定记录的 `ownerAgentInstanceId` 按 `worker:<mission-...>` 解析出 mission 且经 `queryMissionStatus` 取到非空 `projectIdentifier`；若本次会话自带 `projectIdentifier` 且与解析出的项目标识不一致 ⇒ 放弃（防跨项目误归类）。
  - **落库字段与通配边界**：`origin: "user-instruction"`、`evidenceQuote` = 用户消息原文（非空强制校验通过来源诚实约束）、`disposition` 取**本次授意方向**（不沿用历史裁决方向）、`requesterAgentInstanceId: null` 与 `adjudicatorAgentInstanceId: null` 双通配。`requester` 通配的理由是 worker 身份逐 mission 临时生成，绑定具体 worker 身份的先例后续永远命不中；其安全边界在于仍要求**工具名与精确参数指纹（`sha256(toolName + "\n" + argumentsJson)`）完全一致**，且受权限组版本一致与拒绝优先约束，不因通配而扩大放行范围。
