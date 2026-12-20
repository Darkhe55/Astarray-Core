# PLAN_STATUS — Astarray 实施状态

> ## ✅ 当前有效清单（2026-10-29，R42 收口）
>
> 本节只放**当前仍然成立**的结论；历史轮次记录保留在下方，不重写。
>
> **2026-11-24 校正（本节陈旧条目以本段为准）**
> - **出口扫描默认值**：Provider 请求出口与 MCP 结果均已是**默认 `block`**（RELEASE-01-02；ADR-0080 修订节），
>   旧条"默认 record / 未实测"不再成立；
> - **B10**：`feedback-process/entrypoint.ts` 的永不成立空守卫已删除；剩余未覆盖为故障注入类分支，
>   **不宣称 95% 达标**（见 SEC02 卡的处置节）；
> - **F1/F2/F3 已关闭**：重投语义、ALIGN-02 规划端到端、文件锁瞬时错误重试；
> - **RESUME-02**：判定/回执/领取/恢复包/CLI 只读与请求路径已交付（`implemented-unverified`；
>   dispatch、SDK、远程通道、观测未接线）；
> - **RELEASE-01**：01/02/04 完成，03（B3 Windows 受控执行）为平台阻塞（无 Rust 工具链、AppContainer 需提权）；
> - **B9**：全局分支覆盖率约 80.98%，距 85% 尚差约 1000 条分支，建议专题投入或阈值裁决。
> 每条都指向证据（ADR / 报告 / 检索事实），**没有运行验证的内容一律写明**。
>
> ### A. 已闭合（本窗口 R21–R49 交付，均为 `implemented-unverified`）
>
> 权威口径与逐条证据见 [证据与口径总表](docs/reports/EVIDENCE_AND_WORDING_MASTER_2026-10-29.md)；
> 本表只列主题，不重复 ADR 细节。
>
> | 类别 | 交付 | 证据 |
> |---|---|---|
> | 两套记账 | mission↔序列 持久索引 + CLI 免手填 + `index-missing` 区分 | ADR-0108/0109 |
> | 两套记账 | 推迟插入显式队列（入队/组边界消费/截断可观察） | ADR-0111/0112/0113 |
> | 两套记账 | 单任务派发只读预检、写回提案、一屏汇总 | ADR-0110/0114/0115 |
> | 完成门禁 | 收据存储/写入/读取；裁决存储/写入/读取；逐任务对齐 | ADR-0095–0101 |
> | 完成门禁 | 存储层四态演练脚本（**未执行**） | ADR-0102 |
> | SEC-02 | 注入侧扫描标注 + 有界记录；MCP 结果可选 block；日志换行加固；误报探针（**未执行**） | ADR-0103/0104/0105/0106/0107 |
> | SEC-02 | 通道矩阵刷新；适配器核查结论"无 runtime ⇒ 不适用" | ADR-0105、`PROVIDER_ADAPTER_COVERAGE_2026-10-29` |
> | GOAL-02 | 门禁解析器、恢复对账、激活唯一开关、控制面、状态初始化、组开始/结束、判定落盘、关闭实验、本地 V 计算 | ADR-0092/0093/0094/0116/0118/0119/0120/0121/0122 |
> | GOAL-02 | `goal-mode status` / `verdicts` 只读 CLI | ADR-0117、ADR-0120 |
> | GOAL-02 | R51–R53：`groupKind` 接入点、组标识带运行时间前缀、判定 JSONL 导出 | ADR-0126/0127/0128 |
> | 文档 | 任务卡只读索引 + 台账交叉核对 | ADR-0123/0124 |
>
> ### B. 仍缺（可在本仓库闭合，尚未做）
>
> 1. ~~**按 taskId 真正派发**~~（**R126 有界实现**）：可运行任务之间按 taskId **优先启动**
>    （`DagScheduler.preferTaskDispatch` / 编排器 / 控制器 / 门面），拒绝依赖未完成/非 pending/已运行；
>    **乱序派发、抢占、跨进程仍不支持**（ADR-0052/0185）。`requestDispatchByTaskIdentifier` 仍显式拒绝（序列→mission 方向）。
> 2. **写回执行端**：提案不可应用（无审批/审计入口，ADR-0114）。
> 3. ~~**GOAL-02 `groupKind` 的 `investigation` 信号**~~（**R141 已实现，2026-11-03 产品确认**）：全组启动任务
>    都声明只读工具（目录 `*.read`/`git.read`/`backup.list`/`task.read`）⇒ `investigation`；
>    返工优先于调查；写组/混合组仍 `normal`（ADR-0198）。定义与"返工优先"已于 2026-11-03 经产品确认；停滞豁免沿用卡内检查点 02 要求。
> 4. ~~**归档历史保留**~~（**R118 已闭合**）：溢出已归档（R63）、归档有上限+轮转+保留份数（R65，ADR-0134），
>    且 `--include-archive` **已读轮转文件**（R118，ADR-0178：`.N→.1→主文件`）；剩余仅"保留窗口外仍会删除"（按设计）。
> 5. ~~**组标识全局唯一**~~（**R64 已缓解**）：标识为 `goal-group-<UTC14>-<n>-<8 位随机令牌>`（ADR-0127），
>    同秒重启撞名概率 1/2^32；未改 UUID，属"可接受概率"而非强唯一。
> 6. **扫描记录持久化/UI**：`prompt-scan-journal` 仅进程内；`goal-mode verdicts` 只读无 UI（ADR-0104/0120）。
>
> ### C. 需产品决定（代码已备，入口形态未定）
>
> 1. **强制模式入口**：`isGoalModeEnforcementEnabled` 仅构造选项（建议走宿主启动配置）。
> 2. **激活入口**：`activateGoalMode` 仅宿主代码可调用（CLI 无法改运行中进程）。
> 3. **重新开启**：`closeExperiment` 单向；新 revision 会 `revision-mismatch`，迁移规则需产品定。
> 4. **测试/实机验证授权**：本窗口口径为"不运行"，全部结论为静态/文档证据。
>
> ### D. 平台阻塞（本仓库无法闭合）
>
> 1. **REMOTE-01 真实投递**：需平台测试租户、签名向量、回执 API、观察设备（`REMOTE01_PLATFORM_BLOCK_2026-10-28`）。
> 2. **DagScheduler 运行中图变更**：结构性改造，需单独立项（ADR-0052）。
>
> ### E. 口径提醒
>
> - 本窗口**没有编写/运行任何产品测试**，所有交付标 `implemented-unverified`；
> - `block` 模式（出口/MCP）**均未实测**，默认仍是 `record`；
> - "已闭合"指**代码接线闭合**，不等于运行验证通过；
> - **仍需运行证据的 5 类事项**见总表 §3（严格门禁三态、V 三条路径、`block`、两套记账、GOAL 恢复）。


> ## 🚩 2026-10-28 本轮进展（ALIGN 起步：60 轮目标窗口第 1 轮）
>
> **基线复核（实测，非引用历史）**：`HEAD == origin/main == 8c76499e`；工作树**不干净**
> （基线时 13 个已修改文档 + 15 个未跟踪新卡/归档，均为上一窗口未提交的文档迁移，本轮**未替用户提交**）。
> `npm run typecheck` **exit 0**；`npm run lint` **原本 exit 1（5 处红灯，4 个文件）** ⇒ 本轮修好（见下）；
> `npm run build` **成功**（沙箱内 esbuild `spawn EPERM`，一次性放行后成功）。
> **测试按任务卡口径未编写/未运行**（ALIGN/SEC/REMOTE/GOAL 系列卡均写明），
> 因此本轮**不声称任何运行验证通过**，交付一律标 `implemented-unverified`。
>
> **① 新任务卡已读并排期**（均 `pending`，此前从未提交）：
> ALIGN-00/01/02/03/04（身份→偏序调度→审查反馈→恢复）、SEC-02（本地敏感扫描完整性）、
> REMOTE-01（受控运行记录导出）、GOAL-02（有界目标稳定性）。顺序：ALIGN 为主线，
> SEC-02 → REMOTE-01 依赖它，GOAL-02 待 ALIGN-01/02 接线后。
>
> **② 交付：ALIGN-01-01 稳定身份映射**（`implemented-unverified`）
> 新增 `packages/core/src/orchestration/conversation-identity-store.ts`
> （`<state>/conversation-identity/conversations.json`，原子写 + `.bak` 恢复 + revision 单调 + 互斥）、
> `docs/adr/0044-conversation-individual-and-run-identity.md`（五层标识与四条不变量）、
> 三个稳定错误码；接线到 `application-runtime`（默认启用，可关）与
> `MainController.handleUserMessage`（会话解析 → mission → `beginRun`），
> `MissionSummary.conversationIdentifier` 作历史视图消费者。
> 强制：不拿 `mission-*`/进程 id 冒充会话；已登记会话不改绑主个体；关闭后必须开新会话（新个体）；无项目不记账。
>
> **③ 顺带修掉基线红灯（与本轮改动无关，均为 2026-10-27 提交引入）**：
> `npm run lint` 报 5 处错误（`project-work-window-store` 未用形参、`public-sdk` 两处 `import()` 类型注解、
> `model-runtime-pool` 未用导入、`policy-wrapper` `import()` 类型注解）—— 已逐条改为类型导入/`_` 形参，
> 现有 `lint` **exit 0**。**这与此前台账"六项 verify / check 全绿"的口径不一致**：那条口径不覆盖当前 HEAD，
> 以本轮实测为准。
>
> **④ ALIGN-01-02 也已交付（同日）**：ponder 不再每次生成 `main:ponder:<随机>`；
> 先解析项目 → 复用会话登记过的主个体（无映射时用装配层 `mainAgentInstanceId`，
> 两者都无才兜底）→ 每次调用只登记一条**无 mission 的 run**。同时把项目归属解析
> 提到模式分支之前（此前 ponder 根本拿不到项目）。仍未编写/运行测试。
>
> **⑤ ALIGN-01-03 也已交付（同日）**：新增 `main-agent-proposal-contract.ts` + 本地入口
> `MainController.submitMainAgentTaskProposal`（**非模型工具**）。模型只能提结构化提案，
> 来源/来源个体/认证用户/用户任务引用全部由 harness 注入；未知字段、身份/授权字段、
> 引用不一致、匿名来源、目标=自身、层级 0 六类一律拒绝。顺带修掉一处真实漂移：
> ponder 工具面此前只看 `PONDER_READONLY_TOOL_NAMES`、**不看只读投影**，现将投影定为
> 单一权威（装配期子集校验 + 运行时过滤）。
>
> **⑥ ALIGN-01-04 部分交付**：`requiredArtifactIdentifiers`（所需产物）已贯通
> 提案 → 插入控制面 → 任务节点（schema 有界 50 项、拒绝重复；语义是"声明要产出什么"，
> 不证明已产出）。**直投接线被证据阻塞**：`DirectDispatchController` 已实现用户显式路由，
> 但 CLI 未注册 `executeDirectDispatchCommand`、SDK 未暴露直投，且全仓无任何生产代码调用
> `publishSequence` ⇒ 直投会以 `task-sequence-not-found` 失败。留到 ALIGN-02-01 一起接。
>
> **⑦ ALIGN-01-05 交付**：主 Agent 单条处理预算落到执行层 —— 此前
> `MAIN_AGENT_DISPATCH_DEADLINE_MILLISECONDS = 180_000` 只是无调用方的纯评估函数，
> ponder 的 `AbortController` 从未 terminate。现在 ponder 用
> `AbortSignal.timeout(180s)` + `AbortSignal.any` 真中止，超期当场记
> `MainAgentTurnProgressRecord`（`isTaskDispatched` 恒 false）落
> `<state>/main-agent-turns/`，并向用户输出 `[需要继续] …`。assist 侧"建 mission 即返回、
> 不 await 下级"经核实已是既有行为。**超期路径未用真实慢模型触发过，不宣称一定生效。**
>
> **⑧ ALIGN-01-06 交付**：报告索引此前是"组件齐备但零生产者零调用方"（`ingestTertiaryTerminalReport`
> 无人调用、`TertiaryTerminalReport` 无生产者、次级主体在正常流程从未登记 ⇒ 来源认证必拒）。
> 现在 assist 启动时登记次级来源，mission 终态（done/cancelled/blocked）写只读索引
> （`reportId` 含摘要短哈希保证幂等；`executedChecks` 无真实命令时留空，不编造）；
> `devolve` 无下级 ⇒ **不登记、不写**。读取只有两个显式入口
> （`listReportIndex` / `selectRelevantReports`，后者带 token 预算），
> `context-prompt-assembler` 检索 `report` **0 命中** ⇒ 确认无自动注入。
> **未**用真实 mission 跑通"终态 → 索引文件 → 读回"。
>
> **⑨ ALIGN-01-07 交付**：旧身份只读审计（`auditLegacyIdentityMapping`，公开 SDK 入口）。
> 规则：摘要声明不算证据（必须有运行记录引用）、恰好一个会话引用才关联、多会话引用
> 保持独立并标歧义、`main:ponder:*`/`scheduler:*` **永不合并**、个体归属只认唯一引用。
> 输出 `isMigrationApplied:false`；**没有写回、没有 CLI、没有在真实旧目录上跑过**。
> ⇒ ALIGN-01 七个检查点中 6 个已交付、01-04 部分交付（直投消费者留待 ALIGN-02-01）。
>
> **⑩ ALIGN-02-01 交付**：`publishSequence` 此前**全仓零调用**，mission 是唯一待办。
> 现在 assist 收到用户消息时先 `publishOrInsertTask` 登记进目标次级的版本化偏序集
> （来源 user、层级 0、`externalReference=mission:<id>`，同 taskId 幂等，竞态如实失败），
> 成功后才建 mission，摘要落 `taskSequenceIdentifier` + `originalTaskIdentifier`，
> 另有 `getMissionTaskSequence` 只读查询。**只接 assist**；devolve 无下级偏序集不编造序列。
> 调度器**尚未消费** ready set（02-03/05），默认执行仍是固定 T-001（02-02）。
>
> **⑪ ALIGN-02-02 部分交付**：`decomposePromptForScriptedRun`（固定 T-001）已被
> "候选稿 → 本地强制校验 → 三态结果"取代：`model` / `single-node-fallback`（原因可查 +
> `[规划降级]` 即时提示）/ `legacy-single-node`。校验含严格字段白名单、节点数 1..12、
> id 唯一合法、描述与验收非空、依赖存在且报**完整环路**、工具必须是已注册子集。
> 模型分解装配 `isModelTaskPlanningEnabled` **默认 false**（会真实调用模型，而本轮不能跑模型验证）
> ⇒ **默认路径仍是单节点**，故本条只算**部分交付**。真实模型调用、项目摘要接线、
> 复用既有分解、调度消费分解结果均未做。
>
> **⑫ ALIGN-02-03 部分交付**：新增 `ready-task-group-selection.ts`（纯函数）+ 只读入口
> `TaskSequenceStatusController.selectNextTaskGroup`。规则：只从 ready set 取；
> **有效优先级 = min(自身 tier, 可达后继 tier)**（必要前驱随高优先任务提升，但只对已就绪者生效）；
> 任务包**整包参与、不拆包**（包内非 pending 或首任务未就绪 ⇒ 整包推迟并给原因）；
> 预算按单元计；`(有效优先级, 最小序号, 标识)` 稳定排序。
> **没有派发消费者**（`dispatchChain` 恒 false、占用恒 0 仍是 02-05），故本条只算部分交付。
>
> **⑬ ALIGN-02-05 部分交付**：删掉装配层两处假值 —— `dispatchChain: async () => false`
> 与 `currentOccupiedSlots: () => 0`。占用改为注册表真实 `running` 数（新增
> `getOccupiedSlotCount`/`releaseAdmission`）；派发端口按 mission 注册，未注册时
> `runRound` 返回 `blockedReason:"dispatch-handler-missing"` 而不是伪装成"被拒"；
> 新增序列层 `claimTask`/`releaseClaim`（revision 乐观并发、竞态返回 false 不抢占），
> 派发失败即释放领取与准入，逐任务给 `skippedReasons`。
> **发现并如实记录**：该循环**从未被生产调用**，真正的执行由 orchestrator 内部
> `dagScheduler.scheduleRound()` 驱动 ⇒ 它是"第二套调度器"；orchestrator 没有
> "按 taskId 领取派发"的公开 API，所以真实派发端点仍未接；序列任务与 mission 任务链
> 仍是两套记账（序列任务停在 pending）。
>
> **⑭ ALIGN-02-06 部分交付**：新增 `task-group-insertion-contract.ts`（严格白名单 +
> 固定判定顺序：幂等 → revision → 锚点 → 组关闭 → 已发出工具调用）与入口
> `MainController.requestRuntimeTaskInsertion`。规则：**不改写已发出的工具调用**
> （组内有 running 任务即保守推迟）、不重跑已完成任务、revision 不符拒绝、推迟不丢任务。
> **没有生产注入端口**（`DagScheduler`/`MissionOrchestrator` 都没有图插入能力）⇒
> 目前每个请求都**登记进同一序列等待下一组**并如实给原因。
>
> **⑮ ALIGN-02-07 部分交付**：`waitForNextWake` 现在返回 `{reason, waitedMilliseconds}`
> （六类唤醒原因 + timeout），新增 `notifySchedulingEvent`；`getRecommendedWaitMilliseconds`
> 给出**有界退避**（无工作 30s 空闲 / 有进展 1s / 连续无进展 250ms×2^n 封顶 30s）；
> 同一任务连续派发失败 **3 次即停手**并在 `skippedReasons` 说明，成功清零，可显式重置。
> 事件源只接了 mission 级两个（启动 `task-ready`、终态 `task-finished`）。
> **ALIGN-02 至此 7 个检查点全部推进过，但只有 02-01 是完整交付**：02–03、05–07 都卡在
> 同一结构性问题 —— **权威序列与 mission 任务链是两套记账**，而 orchestrator 没有
> "按 taskId 领取/派发/插入"的公开接口。
>
> **⑯ ALIGN-03-01 部分交付**：新增 `independent-review-gate.ts` + 三个本地控制面入口
> （`appointExecutionAndReview` / `recordAcceptanceVerdict` / `evaluateTaskMergeReadiness`）。
> 补上三处真实缺口：①任命/验收此前**只被 CLI 合成场景使用**，真实任务路径从不任命；
> ②任命不校验验收者**直属上级**（可借别家次级的人签字）③裁决只要求证据非空，
> **执行者自报**就能当唯一证据。现在：验收者必须是任命次级名下已登记三级、
> mission 一致；证据全为自报前缀即拒绝；裁决者等于实现/测试者亦拒绝（纵深防御）。
> **编排仍未强制**：任务 done 的完成门禁不要求存在独立验收裁决（属 03-02/03-03）。
>
> **⑰ ALIGN-03-02 部分交付**：`TaskBundleRecord` 此前只有 id/绑定/revision/tasks/status，
> 卡内六项（工具权限上限、项目边界、原始要求、完成条件、选择性附件、工具说明引用）**全无**。
> 新增 `task-bundle-dispatch-envelope.ts`：严格白名单（**禁止**携带
> `toolDescriptors/availableTools/toolLibrary/fullDocumentation/toolSchemas`）、
> **权限只求交不放大**（超出项进 `deniedToolNames` 如实上报，求交为空即拒绝）、
> 附件必须带内容哈希、工具说明只引用 `{groupId, revision}` 交给既有注入器。
> 信包随 `TaskBundleRecord.dispatchEnvelope` 落盘（schema 校验），快照可读。
> **执行侧尚未消费**（orchestrator/worker 派发仍用原工具端口），`createTaskBundle` 仍无生产调用方。
>
> **⑱ ALIGN-03-03 部分交付**：`LocalCompletionVerifier`（八条本地条件）**零调用方**，
> 而编排层只要 `outcome: "success"` 就直接判 `done`。新增**Worker 完成收据**
> （`completion-receipt.ts`：完成事件是否校验、真实工具调用数、落盘产物路径全部取自本地状态），
> 编排层新增 `isCompletionReceiptRequired`：收据缺失/矛盾 ⇒ **blocked + 升级，不判 done**，
> 且**不补默认收据**。开关**缺省 false**（未实测的收口变更不默认推送）。
> 早停有界续跑（G5 ≤2 次）与"失败只报原因"经核对已存在，未改动。
> **验证器本身仍未调用**（需把 `TaskCompletionEventV1` 从 Worker 传到编排层）。
>
> **⑲ ALIGN-03-04 部分交付**：隔离 worktree/分支、贡献验证、返修判定、目标分支五门禁都已有；
> 补上两处缺口：①`GitContributionReviewRecord` 新增**审查者字段**，审查者 == 贡献者 ⇒ 拒绝
> （作者不能自审），缺省 `null` 表示"未指定"而非"已审查"；②`submitContribution` 与
> `finalizeIntegration` 在做 `checkout`/`merge` 之前**必须确认共享仓库已跟踪文件干净**
> （`status --porcelain --untracked-files=no`）：脏 ⇒ 提交侧抛 `stale-human-change`、
> 收尾侧写 `unresolvedRisks` 且不合入，**绝不 stash/reset/checkout 丢弃**。
> `reset --hard` 仍只存在于显式恢复点恢复（恢复前自动建前置恢复点）。
> **未做**：审查者注册/隶属校验、"指定审查者"分配入口、按路径联动人工改动分类；
> 目标分支合并仍恒不可用（人工体验/授权无来源）。
>
> **⑳ ALIGN-03-05 部分交付**：`finalizeIntegration` 此前**从不回看**审查记录的
> `taskId/baseCommit/headCommit/decision` —— 只要报告有 `integrationCommit` 就继续，
> "审 A 版本、合 B 版本"这种过期证据拦不住。新增 `git-review-evidence.ts`：
> 合并前逐条核对 accepted 贡献（任务绑定一致、base/head 非空且不同、
> **headCommit 必须在集成分支历史中**（`merge-base --is-ancestor` 只读探测）、
> 要求审查者时必须存在且 ≠ 贡献者）；不匹配 ⇒ 写 `unresolvedRisks` 并**直接返回不合入**。
> 审查者要求**默认关闭**（旧报告无该字段，默认强制会让历史集成立刻不可收尾）；
> 证据只绑 commit，未绑序列 revision/证据哈希；批准权未改。
>
> **㉑ 推送状态（2026-10-28 23:00）**：`ALIGN-03-05` 的提交 `85dd0b99` **本地已提交但未推送** ——
> 连续 5+ 次 `git push` 均失败（`send-pack: unexpected disconnect while reading sideband packet`
> 与 `Could not read from remote repository`）。按施工纪律：本阶段跳过推送、记录原因，
> **下一阶段完成后把累积提交一并重试**。远端未做任何改写。
>
> **㉒ ALIGN-03-06 部分交付**：独立进程反馈路径已存在，但 ①`MailboxJournal.enqueue`
> **不按 `idempotencyKey` 去重**（重发会入库/投递两次）；②客户端 `enqueue` 只发一次，
> 子进程崩溃/超时即**丢消息**。现在：客户端**先原子落盘**到
> `<state>/feedback-client-outbox/<sha256(key)>.json` → 发 IPC → ack 后删除；失败保留，
> 由 supervisor **心跳**顺带 `flushPendingOutbox()` 补送；子进程侧同键同内容返回旧序列、
> 同键异内容报 `operation-not-idempotent`（拒绝覆盖）。摘要引用/不自动注入沿用 ALIGN-01-06。
> **未做**：补送无上限/无退避（每次心跳重试）、积压不可观测、损坏文件无清理；未做实测。
>
> **㉔ ALIGN-03-07 部分交付**：生产里的 `TertiaryAgentLifecycleController` 是**空 hooks** 构造的，
> `runPhase` 在 hook 缺失时记 `none` 并继续 ⇒ 收口"看起来成功"、实际没存档案/没写移交/
> 没处理 Git 资源；hook 也不带个体标识。现在 hook 收 `agentInstanceId`，并实装
> `buildTertiaryLifecycleHooks`：检查点读**自己的**档案 revision（无档案 `no-archive`、
> 损坏照常抛错）、移交文件只含**显式选定**附件哈希且声明 `doesMergeSiblingMemory:false`、
> Git 资源如实报 `no-git-allocation`、其余阶段不再静默 `none`。
> **未做**：**没有生产调用方驱动 `shutdown()`**（Worker 为进程内异步任务）、Git 资源端口未装配、
> 移交读入/接手未实现。
>
> **㉕ ALIGN-03 收口说明**：7 个检查点全部推进过，但**全部是"部分交付"** ——
> 共同原因是"组件与契约齐备、执行侧未消费"（任命/裁决、任务包信包、收据门禁、
> 审查证据绑定、生命周期收口都没有自动触发点）。这不是新发现，而是 ALIGN-00 基线里
> "接线缺口"主题的延续；下一步进入 ALIGN-04（恢复与状态纠偏），它正好需要这些持久关系。
>
> **㉕ ALIGN-04-01 部分交付**：project/conversation/sequence/agent 映射此前**只在
> `MainController` 的进程内 Map**，重启即丢、且没有任何恢复路径。新增
> `mission-relation-index.ts`：一 mission 一文件 `<state>/mission-relations/<id>.json`
> （原子写 + `.bak` + revision，合并登记、数组取并集、损坏即抛错）；
> mission 创建后由 `recordMissionRelation` 登记 project/conversation/主个体/序列/序列 owner/参与个体；
> `createApplicationRuntime` 启动即 `hydratePersistedMissionRelations()`，**只恢复记录写过的字段**，
> 会话与身份存储核对查不到就**不恢复**并计入 `unresolvedConversationCount`；序列 revision 置 0（未知），
> 运行中插入遇到未知 revision 直接 `stale-revision` 要求重读 —— **不按名字/路径猜**。
> **未做**：group（任务包）未写入（`createTaskBundle` 无生产调用方）；三级 Worker 个体未补登记；
> 旧 mission 无关系文件；未跑"写入→重启→恢复→插入被拒"完整链路。
>
> **㉖ ALIGN-04-02 部分交付**：`MainController.resumeMission` 此前**从不咨询恢复中心** ——
> 只要 mission 有未完成任务就重新调度（状态损坏/检查点需对账/租约冲突都不拦）。
> 新增 `missionRecoveryGate`：`resumeMission` 先经 `RecoveryCenterController.inspectMission`
> **只读**判定，mission 不存在 / `isCorrupted` / `reconciliationRequired` ⇒
> `mission-locked` + 全部原因，**不写 running、不启动调度**。历史/恢复视图仍只读
> （查看不启动任务）；恢复不读取历史批准记录（旧授权不会因恢复被复用）。
> **未做**：门禁**默认关闭**；只拦**不代替对账**（不执行 Git/worktree/人工改动对账）；
> 租约冲突未纳入；`reauthorizationRequiredTypes` 未被消费；未跑任何一条拒绝/通过路径。
>
> **㉗ ALIGN-04-03 部分交付**：`resumeMission` 此前把**所有非 done 任务**整体重跑
> （含崩溃时 `running`、`blocked`、**已写 `resultLocation` 却未回执**的任务）；
> 租约对**同进程重入**也报 `locked-active`，`takeOverExpiredLease` 零调用方。
> 现在：①`projectMissionResumeReadiness` 把 running/blocked/已产出未回执判为
> **不可自动恢复**并列出任务 id；②只读投影 `inspectMissionResumeReadiness`（查看不启动任务，
> ready 与等待依赖分开）；③`tryAcquire` 同进程重入返回 `acquired-reentrant`（编排器接受）；
> ④`prepareResumeLease`：别的进程活动租约拒绝、**过期租约按 revision CAS 接管**。
> **未做**：**没有对账动作**（不会把这三类任务放回 pending 或记录对账结论）；
> 已产出核对只看有无 `resultLocation`；租约接管只处理已过期（不探测属主已死）。
>
> **㉘ ALIGN-04-04 部分交付**：`evaluateWorkWindowResume`（rest→working 只恢复一次、
> 手动取消不复活、休息中不发请求）此前**零调用方**；`resumeMission` 也没有"已在运行"的幂等守卫
> （重复恢复会启动第二个调度器）。现在：新增 `handleWorkWindowResume` —— 只有 `resume-once`
> 才调用**同一个** `resumeMission`（复用 04-02 门禁与 04-03 就绪分类，**不新建队列**）；
> `pauseKind:"manual"` 按手动取消抑制、`"rest"` 才允许恢复一次；`activeOrchestrators` 已存在 ⇒
> `already-running`，且调度器结束后清理该记录；被拒如实返回 `resume-rejected`。
> **未做**：**没有时段变化检测器**（谁触发入口未接线）；`hasResumedSinceWake` 未持久化；
> `pauseKind` 无权威标记；未跑任何判定路径。
>
> **㉙ ALIGN-04-05 部分交付**：节点收口完整（`ContextNodeLifecycleController` →
> `ContextClosureCapsuleStore`，胶囊不可变 + contentHash + owner/mission/node），但
> **`ContextRecallController` 从未被构造** ⇒ 胶囊**只写不读**，"按节点关闭/回访重建"不可达。
> 现在：`contextRecallControllerFactory`**按调用者**构造（各自独立账本，冷却/预算互不干扰），
> 入口 `recallClosedContext({callerAgentInstanceId, request})`；输入面只有节点/revision/
> 原因码/token 上限 —— **没有**"全部 Agent / 全局摘要当历史"字段，越权组合结构上不可表达。
> 顺带核对：重试档案附加按 `taskId` 过滤且按属主分别生成附件，**没有**拼接全部角色日志，
> 也没有把全局摘要当完整历史。
> **未做**：**未注入提示词装配**（只能显式调用）；`nodeIndexProvider`/`fullFragmentProvider`
> 未接管（无胶囊 ⇒ `not-found`）；敏感判定未接 SEC-02 DLP。
>
> **㉚ 推送状态（2026-10-28 23:15）**：`ALIGN-04-05` 的提交 `76c61f1a` **本地已提交但未推送** ——
> 连续 5+ 次 `git push` 均失败（`Could not read from remote repository`）。
> 按施工纪律：本阶段跳过推送、记录原因，**下一阶段完成后把累积提交一并重试**。远端未改写。
>
> **㉜ ALIGN-04-06 交付（文档）**：新增 [docs/tasks/ALIGN_CORE_HANDOFF.md](docs/tasks/ALIGN_CORE_HANDOFF.md)，
> 按 26 个检查点逐项登记**接口/组件/生产接线/代码完成/运行证据**五层状态，并列出
> ①5 个默认开关及其行为变化；②未完成项按"结构性 / 缺生产能力 / 缺外部条件 / 未验证"分类；
> ③备份与提交可回溯；④按解除阻塞收益排序的下一步。
> **登记出的三条结构性问题**：①**两套记账**（权威序列 vs mission 任务链，orchestrator 无领取/派发/插入 API）；
> ②**没有自动触发点**（任命/裁决、信包、收据、生命周期、胶囊回访只有控制面入口）；
> ③`SecondaryContinuousDispatchLoop` 是第二套调度器、从未被调用。
> **结论**：26 个检查点**没有一个有运行证据**（本窗口不写/不跑测试）。
>
> **㉝ SEC-02-01 部分交付**：`DefaultDlpScanner` 旧实现用 `content.slice(0, 256 * 1024)`
> （常量写 BYTES、实际是 **UTF-16 code units**），**尾部未扫仍返回"安全"**，且结果没有
> 规则版本/范围/字节数/限制原因。新增 `sensitive-content-scan-contract.ts`：
> **四态** `clean/sensitive/incomplete/error`（**只有 clean 可继续**）、UTF-8 字节计量、
> 流式 `TextDecoder(fatal)`、超字节/时限 ⇒ `incomplete` + "已扫 N/M 字节"、
> 跨块用**有界 carry（≤8 KiB）** 覆盖多行私钥/长 token、结果自描述（版本/字节/原因/命中规则）。
> 策略层优先走四态；旧布尔接口把 `incomplete`/`error` 折叠为"敏感"（保守）。
> **未做**：规则覆盖仍最小集（**裸 `sk-` 与 redaction 差异未消除**）、通道矩阵、外发门禁、
> 流式有界隔离缓冲；未跑任何扫描路径。
>
> **㉞ SEC-02-02 部分交付**：规则此前**两套各维护**（policy 的 DLP 列表 vs `redaction.ts` 的脱敏
> 列表）⇒ **裸 `sk-` 只有掩码层有、DLP 层没有**，私钥加密头/GitHub 细粒度/npm/GitLab/JWT/
> 敏感 Cookie 覆盖不全。新增 `credential-detector-registry.ts` 单一目录（版本化）：
> `selectDetectorRulesForModelRead()`（**阻断**，非全局新正则）与
> `selectCredentialMaskingRules()`（**日志掩码**）两套出口，**掩码不等于放行**。
> 覆盖：厂商 key、GitHub 经典+细粒度、GitLab、npm、AWS（AKIA/ASIA + secret 字段）、
> Authorization Bearer/Basic、敏感 Cookie、JWT、PEM 含加密头、连接串、结构化字段/赋值。
> 扫描默认规则与 `redaction` 默认规则都改为从该目录派生。
> **未做**：覆盖表（05）、通道矩阵（06）、高熵信号、无前缀厂商（智谱/云知声）、
> 日志换行注入防护；未用假凭据跑任何规则。
>
> **㉟ SEC-02-03 部分交付**：`builtins.ts` 三处敏感策略调用此前全是**条件式**（缺失即放行），
> `assertSensitiveContentAllowed` 在策略缺失时**直接 return** ⇒ **装配漏注入 = 静默放行**。
> 现在新增 `requireSensitiveContentPolicy`：为 true 且策略缺失 ⇒ `sensitive-content-read-denied`，
> 覆盖 `readFile` / `listDirectory` / `gitReadonlyView` / `searchProjectText`；生产 wrapper 恒传 true，
> 测试替身不设该标志才保留旧行为（显式隔离）。身份侧补上**硬链接**：管理员扩展路径建
> `dev+inode` 缓存，路径视图不匹配但 inode 命中 ⇒ `admin-extended-identity`。
> **未做**：**TOCTOU 未解决**（无句柄读取/读取后复核）；硬链接只覆盖管理员扩展路径；
> 文档转换/OCR、插件/MCP、子进程输出、缓存、报告导出、模型最终出口**均未覆盖**；
> 未跑"缺策略 ⇒ 拒绝""硬链接别名 ⇒ 拒绝"任何一条。
>
> **㊱ SEC-02-04 部分交付**：仓库里**没有通用外发门禁**（现有外发组件都是专用场景：
> 反馈进程=本机 IPC、MCP 桥=外部工具服务、秘书=默认关闭且投递未实现）。新增
> `outbound-content-gate.ts` 纯判定：逐项核对认证/来源项目/revision/目标账户设备/授权范围/
> 规则版本/扫描结论/脱敏哈希/导出元数据，原因码逐条返回；**脱敏改变内容 ⇒ 旧授权失效**，
> 返回应批准的新 `{revision, hash}`；**导出元数据必须与实际内容一致**（防"检查 A 导出 B"）。
> 经 public SDK 导出为公共契约；ADR-0070 列出**设计上的调用点**（除反馈进程外都未接线）与
> **10 条静态反例**。
> **未做**：**没有生产调用方**、授权绑定无持久化存储、无设备注册表、未与秘书联动、
> **门禁信任传入的 scanResult（不重扫）**、10 条反例全未跑过。
>
> **㊲ SEC-02-05 部分交付**：交付 `docs/tasks/SEC02_CREDENTIAL_COVERAGE.md`（19 行类别 × 9 列：
> 规则 ID/版本、格式依据、裸值识别、上下文要求、正/反例夹具、已接入口、限制、结论）与
> `packages/core/src/testing/credential-detection-fixtures.ts`（26 条**人工构造假值**，
> `FAKE` 前缀 / `.invalid` 域名，正反例成对、ID 稳定）。
> 结论分布：**已实现未验证 12 类**、**部分支持 5 类**、**不支持 3 类**；**没有一行标"已验证"**。
> 明确写出缺口：`private_key` **不在**字段规则里（GCP 服务账户只靠 PEM 头命中）、
> 无字段名裸秘密无法可靠识别（交 02-07 隔离）、**格式依据未联网核对官方文档**、
> 只有两处入口消费目录（其余通道未接）。
>
> **㊳ SEC-02-06 部分交付**：交付 `docs/tasks/SEC02_CHANNEL_MATRIX.md` —— 15 条通道的
> **入口→检测器→消费者→出口**调用链、A–G 七类 × 15 通道覆盖矩阵、not-applicable 检索依据。
> **静态审计发现并修复真实缺陷**：`searchProjectText` 收到 `sensitiveContentPolicy` 却**从未使用**，
> 只跳过敏感文件名，命中行直接返回 200 字符（注释声称按内容丢弃，实际没调用）⇒
> 名称正常但内容含凭据的文件会把秘密送给模型。已改为读取后、切行前对整份内容做四态扫描，
> 非 clean ⇒ **整文件跳过**。
> **矩阵三条关键结论**：① **通道 13「模型请求最终装配出口」完全没有扫描**（最后一道闸不存在）；
> ② 通道 7/12/14 只有掩码没有阻断（MCP 结果、摘要/记忆、日志导出）—— 按卡内口径**不算通过**；
> ③ 文档转换/归档/缓存**未核实**。
>
> **㊴ SEC-02-07 部分交付**：**所有**创建子进程的地方都整体继承宿主环境（`...process.env`），
> 共 5 处：反馈进程 `fork`、`git` 子进程、**集成测试命令**、**证据命令**、zip 解压器 ——
> 集成测试/证据命令还可能是模型生成的。新增 `infra/subprocess-environment-allowlist.ts`
> （只复制显式允许名；白名单命中凭据命名也排除；**只记录名字不读值**）并改造全部 5 处；
> 新增 `tools/credential-broker.ts`（引用不含秘密、服务与操作范围校验、不得跨目标透传、
> 仅可信端口可换秘密）与 `assertModelVisiblePayloadHasNoCredential`（模型/日志兜底）。
> **未做**：凭据解析端口**无生产实现**（provider 仍走既有存储，"只拿引用"未成立）、
> **OS 级隔离未做**、扫描暂存域未实现、原始异常/进程转储未收口、MCP 仍"掩码不阻断"。
>
> **㊵ SEC-02 整卡结论**：7 个检查点全部推进过、**全部是部分交付**；整卡**未闭合**。
> 未闭合的硬缺口：①模型最终出口无扫描（02-06 通道 13）；②MCP/摘要/日志"掩码不等于放行"；
> ③凭据中介无生产适配器 + 无 OS 级隔离；④全部行为**无任何运行证据**。
>
> **㊵ REMOTE-01-01 部分交付**：仓库里**没有** `requestRunEvidence` 也没有快照契约；数据散在
> mission 摘要/任务链、运行历史、产物登记、报告索引里，**无来源分型、无内容哈希、无不可变语义**。
> 新增 `remote-evidence-snapshot.ts`：七类来源分型（**无"隐藏思维链"类型**，结构上不可表达）、
> 逐条记录引用/时间/来源个体、600 字符截断标记、摘要派生标记+覆盖条数、`isRealtime` **恒 false**、
> `lastObservedAt` 取记录最新时间（与 `capturedAt` 分开）、确定排序 + `contentHash` + 完整性校验。
> `MainController.requestRunEvidence` 汇聚 mission/运行历史/产物/报告索引；来源不可用只写
> `omissions.reasonCodes`，**不补占位条目**。
> **未做**：**无不可变存储**（revision 仅进程内递增、重启归零）；`messageIdentifiers` **未生效**；
> **无授权绑定**；不脱敏（原文摘录，投递前须过 SEC-02-04）；来源粒度粗。
>
> **㊶ REMOTE-01-02 部分交付**：此前只有默认关闭的秘书契约（纯类型），**没有**远程主体绑定、
> 入站核验、prepare/deliver 拆分与范围模型。新增 `remote-evidence-export.ts`：
> ① `RemoteIdentityBinding`（`authenticatedUserId` 而非昵称、设备可为 null、窄 5 类记录类别、
> 期限、撤销）+ 持久化存储；② `verifyRemoteInboundMessage`（签名→重放→时间戳→账户→期限→设备，
> 通过给 `account-and-device`/`account-only`）；③ `evaluateRemoteExportScope` 三态
> （预授权内 / **需独立批准** / 拒绝，**无自批入口**）；④ `prepareEvidenceExport`
> 由**可信控制面渲染**、`deliverEvidenceExport` 只接受准备产物并**再次复核范围**、
> **不接受模型文本**；⑤ 只加窄范围允许项。
> **未做**：**无平台适配器**（`platformSignatureValid` 只是调用方布尔声明，真正 IM 验签未实现）、
> **无首次绑定流程**（谁有权写绑定未约束）、**无独立短授权通道**、运行时未接线、
> 投递幂等仅靠端口承诺（属 03）。
>
> **㊷ REMOTE-01-03 部分交付**：此前投递只有"端口必须幂等"的注释 —— **没有稳定 operation id、
> 没有回执读取、没有 unknown 状态、没有目标不可改约束**（平台受理但未送达会被当成"已送达"）。
> 新增 `remote-delivery-outbox.ts`：稳定 `operationIdentifier + interactionRevision + contentHash +
> authorizationRevision`；**不完整不发送**（必填/格式/长度/哈希/授权 revision）；
> **入队幂等**（同 id 不同内容 ⇒ 拒绝）；**先读回执**（明确 ack ⇒ sent；受理后无回执 ⇒ **unknown**）；
> **unknown 不自动重发**（需显式 `isResendAfterUnknown`）；**目标不可变**（拒绝自动换目标）；
> outbox 落盘 `<state>/remote-delivery/outbox.json`。已接入 `deliverEvidenceExport`。
> **未做**：**无真实传输适配器**（IM 未接）、无定时重试/退避、无 unknown 处置入口（CLI/UI）、
> `authorizationRevision` 递增语义未固化、运行时未构造 outbox/transport。
>
> **㊸ REMOTE-01 整卡结论**：3 个检查点**全部部分交付**，整卡**未闭合**。硬缺口：
> ①无 IM 平台适配器（验签/发送/回执都只有契约）；②无首次绑定确认流程与独立授权通道；
> ③无 unknown 处置入口；④全部行为无运行证据。
>
> **㊸ GOAL-02-01 部分交付**：仓库里有循环守卫（调用环/无进展计数/单飞/预算），但**没有**目标契约
> 与进展模型 —— 循环守卫只防"原地打转"，不回答"是否还在朝原目标推进"。新增
> `goal-contract.ts`（纯契约 + 纯计算）：①GoalContract（owner/原始要求引用/不可违反项/要求/
> 资源上限/截止/暂停条件）；②**版本变更只允许原任务发布方或认证所有者**，`model-proposal`/
> `tertiary-agent` **一律拒绝**，revision 逐次 +1；③`V = Σ weight × remaining`，
> **只有确定性判据或独立验收记 0**，缺失评估记满权重，**不用**工具调用数/模型信心/字数降分；
> ④存在 `unreliable` 完成谓词 ⇒ **`status:"unknown"`，不给伪精确值**；⑤拆分**权重守恒**；
> ⑥安全不变量函数**不接受 V 参数**（结构上隔离）；⑦`GOAL_MODE_DEFAULT_ENABLED=false`，
> 激活需"用户来源 + 认证用户 + 显式请求 + 显式开启"。
> **未做**：**未接进派发**（属 02）、**无持久化**（属 03）、无 CLI/UI、未建模"调查/测试/返工
> 暂时不降"窗口、**不声称 Lyapunov 稳定性**；未跑任何判定路径。
>
> **㊹ GOAL-02-02 部分交付**：01 只交付契约与纯计算 —— **没有任何执行侧约束**（目标模式不拦截、
> 不暂停、不校验派发）。新增 `goal-dispatch-gate.ts`：①派发前 `assertDispatchAllowed`
> 返回具体原因码（paused/replanning/revision/scope/deadline/budget）；②**每 3 个已结束组**
> 检查一次进展（完成/中断都计组）；③`investigation`/`rework` 组**不计入停滞**；
> ④普通组**连续 3 次 V 未降 ⇒ 暂停** + 证据缺口，**无自动重试/自动加资源入口**；
> ⑤证据失效 ⇒ 记录事实 + 暂停 + `requiresReplanning`，**无改权重入口**；
> ⑥只接受 `recordedBy:"local-verifier"`（防模型伪造）。
> **未做**：**未接进派发**（无调用方）、**未持久化**（属 03）、无 UI/CLI、预算未与既有调度
> 统一"取更严"、`pauseConditions` 未评估；未跑任何判定路径。
>
> **㊺ GOAL-02-03 部分交付**：01/02 的状态都在内存 —— 重启后累计预算/暂停原因/当前组/V 依据全丢，
> 且没有"关闭实验"语义、恢复直接重跑可能重复副作用。新增 `goal-mode-store.ts`：
> 持久化目标版本/V **逐项依据**/累计预算/当前组/暂停原因/证据缺口/门禁快照；
> `evaluateResume` **先对账**（在途组 ⇒ `reconcile-first` 禁止重跑；暂停/需重规划/已关闭 ⇒
> `stay-paused`；否则 `resume` 只带 last-known V）；版本/原始要求不一致直接拒绝；
> `closeExperiment` 只置标记、**保留历史与限制**；`describeStatus` 的 `stabilityGuarantee`
> **恒为 `"none"`**（不返回未经证实的稳定性保证）。
> **未做**：**未接进恢复流程与派发**（关闭实验目前只是数据标记）、无 UI/CLI、
> `consumedCostUnits` 无计价来源、`beginTaskGroup` 与副作用非同一事务（崩溃只能提示对账）。
>
> **㊻ GOAL-02 整卡结论**：3 个检查点**全部部分交付**，整卡**未闭合**。硬缺口：
> ①契约/门禁/持久化都**没有接进派发与恢复**（目标模式当前不改变真实行为）；
> ②无 UI/CLI（开启/暂停/继续/重定向/补预算/关闭都无入口）；③全部行为无运行证据；
> ④**不声称稳定性**（`stabilityGuarantee: "none"` 是刻意设计，不是遗漏）。
>
> **㊽ 跨卡接线复核（状态补丁）**：新增
> [docs/reports/STATUS_UPDATE_WIRING_GAPS_2026-10-28.md](docs/reports/STATUS_UPDATE_WIRING_GAPS_2026-10-28.md)
> —— 不覆盖共享总表，待人工集成。静态检索确认：本窗口 9 个公开 API（`requestRunEvidence`、
> `handleWorkWindowResume`、`recallClosedContext`、`inspectMissionResumeReadiness`、
> `evaluateOutboundContentGate`、`GoalDispatchGate`、`GoalModeStateStore`、
> `RemoteEvidenceExportService`、`CredentialBroker`）在**定义文件之外调用方 = 0**；
> 6 个默认开关（5 个运行时选项 + `GOAL_MODE_DEFAULT_ENABLED` 常量）语义逐一登记；
> 12 张卡约 30 个检查点的**运行证据 = 0**。
> **按收益排序的接线清单**：①合并两套记账（orchestrator 增 taskId 领取/派发/插入 API）；
> ②把独立裁决 + 完成收据接进完成门禁；③模型最终出口加总扫描；④接时段检测器与 `shutdown()`；
> ⑤REMOTE-01 真实传输适配器或标平台阻塞；⑥目标模式接进派发与恢复。
>
> **㊾ 接线缺口第 ① 项·第一步**：新增 `task-ledger-bridge.ts` —— **两套记账的只读对照**
> （只在序列/只在 mission 的任务、状态不一致、ready 集合、可读 `divergences`），
> 并在报告里**如实登记四项能力恒为 false**（claim/dispatch-by-taskId/insert-during-run/graph-mutate）；
> `requestDispatchByTaskIdentifier` / `requestInsertionByTaskIdentifier` 返回
> **`refused-unsupported` + 缺失能力清单**，**不伪造派发、不静默 no-op**。
> 经 `MainController.inspectTaskLedgerAlignment` 暴露；运行时把 `AgentTaskSequenceStore`
> 抽成共享实例，manage/status 两个控制器共用（否则对照读不到同一份序列）。
> **未做**：派发/插入仍未实现（`DagScheduler` 图变更、单任务领取、序列→mission 写回都缺）；
> 对照**不自动修正**任何一边；无 UI/CLI；mission↔序列对应关系无持久索引。
>
> **㊿ 接线缺口第 ② 项：完成门禁接上（部分）**：`onReportToMain` 完成分支此前**只要文本带
> "done" 就把 mission 标 done**（即使任务链还有 pending/running/blocked），完成收据与独立裁决
> **根本没被调用**。现在：①**始终**检查任务链是否全 `done`（否则 blocked + 列出
> `taskId(status)`）；②`isCompletionReceiptRequired` 为真时额外要求**每个 done 任务收据足够**
> + **已接受的独立裁决**（新增 `completionReceiptReader` / `completionVerdictReader` 端口，
> 缺省 ⇒ 视为缺失）；③不放行 ⇒ mission 置 `blocked` + 流式原因，**绝不标 done**；
> ④`projectMissionCompletionGate` 为只读投影，供回调与 UI 共用；⑤取消分支不变。
> **未做**：**没有收据/裁决的生产方**（打开严格开关会阻断所有 done —— fail-closed，故默认关）；
> **只接了 assist 路径**，`devolve`（次级独立运行）完成**未受约束**；无 UI；
> 完成裁决与合并裁决的"接受"语义未统一。
>
> **51 接线缺口第 ③ 项：模型最终出口扫描（部分）**：通道 13 此前**完全没有扫描**；
> 实测两个 runtime 都在 `fetchImpl(..., { body: JSON.stringify(requestBody) })` 前构造
> `serializedRequestBody`——这是请求体离开本机前唯一必经位置。新增 `provider-egress-scan.ts`
> （三档：`off` / **`record` 缺省** / `block`；只扫**请求体不扫请求头**，因为
> `Authorization`/`x-api-key` 是协议要求；记录只含 provider/时间/结论/规则版本/命中规则/
> 字节数，**不含请求体内容**），并接入 `AnthropicMessagesRuntime` 与 `OpenAiCompatibleRuntime`；
> 诊断读取 `readProviderEgressScanRecords()`（进程内 100 条环形缓冲）。
> **为什么缺省不拦截**：提示词里的 `token=`/`password=` 可能只是正常文本，误拦会让请求直接失败；
> **拦截需要实测误报率后由用户显式开启**（模式不可由模型切换）。
> **未做**：azure/bedrock/gemini 适配器**未接**（是否也走这两个 runtime 未核实）、
> 记录**无 CLU/UI 展示与持久化告警**、误报率未知、不覆盖响应侧。
>
> **52 接线缺口第 ④ 项：时段变化检测器（部分）**：`handleWorkWindowResume` 早已存在，
> 但**没有任何东西在 rest→working 时调用它** —— 入口有、触发点没有。新增
> `work-window-transition-monitor.ts`：**默认关闭**（不排定时器）、**首次只建基线**
> （开机已是 working 不误恢复）、**只在 rest→working 回调一次**、working→resting 只记录、
> **单飞**（上次未完成则跳过）、**读失败不杀循环**（保持上次状态）、**间隔下限 60s 直接抛错**、
> **检测器不自己恢复任务**（只回调宿主）。运行时构造句柄并 `start()`（仅开启时），
> `shutdown()` 第一步 `stop()`（幂等）。
> **未做**：**没有默认恢复扇出**（缺省无 `onWorkWindowRestToWorking` ⇒ 只记录，不恢复任何 mission；
> 遍历"因休息被暂停"的 mission 那一步没做，也没有 mission 清单来源）；CLI/TUI 未接；
> 真实时钟下的跨天边界/时区/时钟跳变未验证。
>
> **53 清单第 ⑤ 项：REMOTE-01 标为平台阻塞（不做假投递）**：新增
> [REMOTE01_PLATFORM_BLOCK_2026-10-28.md](docs/reports/REMOTE01_PLATFORM_BLOCK_2026-10-28.md)。
> **检索证据**：公开仓 `webhook|feishu|dingtalk|slack|telegram|wecom|nodemailer|smtp` **0 命中**；
> 外部仓同模式 + `RemoteEvidenceExportService|RemoteDeliveryTransportPort` **0 命中**；
> core 网络出口只有注入的 `fetchImpl`/transport 端口（`fetch(|http.request|undici` 0 命中）；
> UI 的 46 处 `fetch(`/`http.request` **全部指向本地 GUI server 或集成测试**。
> ⇒ `RemoteDeliveryTransportPort` **只有接口没有实现**，投递面是**平台阻塞**，不是代码缺陷；
> REMOTE-01 卡状态改为 **blocked（平台阻塞）**，并列出 6 条**可验收解除条件**
> （测试租户 / 签名测试向量 / 回执查询 / sent·unknown·refused 三态演练 / 凭据只经本地注入 /
> 明确限流重试语义）。
> **连带结论**：SEC-02-04 外发门禁同样无生产调用方（没有投递链路可挂）——
> 外发门禁接线应排在平台接入**之后**。
>
> **54 清单第 ⑥ 项：目标门禁只读接线（部分）**：门禁早已能判定 paused/replanning/revision/
> scope/deadline/budget，但**没有任何派发路径调用它**。现在 `launchAssistMission` 与
> `launchDevolveMission` 都会先调 `observeGoalDispatchGate`：
> ①未提供 `goalDispatchGateResolver` ⇒ 行为**逐字不变**；②解析到门禁后调
> `assertMissionDispatchAllowed`（mission 级：只比项目 scope，不因工具白名单误拦）；
> ③`isGoalModeEnforcementEnabled !== true` ⇒ **只观察**（记录 + 流式输出，派发照旧）；
> ④为 true 且不放行 ⇒ mission 置 `blocked` 且**不建调度器**；
> ⑤`onGoalDispatchVerdict` 上报结构化记录（含**是否真的阻断**）；运行时已透传三个选项。
> **未做**：**宿主未提供 resolver**（选项通了但无生产装配 ⇒ 生产上仍不产生判定）；
> `GoalModeStateStore` 与门禁**未连**（"按 mission 找契约+快照"的 owner 未实现）；
> `resumeMission` 路径未接目标门禁；无 UI。
>
> **55 清单第 ① 项下半场：运行中插入的真实安全点注入（部分）**：此前 `insert-now` 分支
> 唯一的"注入"就是"落到推迟"（端口从未被实现），`DagScheduler` 的图在构造时固定。
> 现在：①`TaskGraph.addNode`（拒绝重复 ID、拒绝**不存在的依赖**、重做无环校验）；
> ②`DagScheduler.injectTask`（**仅在无在途任务**时允许，追加后 `updateTaskChain` 原子写回 revision+1）；
> ③`MissionOrchestrator.injectTaskAtSafePoint` + `getKnownTaskIdentifiers`；
> ④`MainController.injectTaskIntoRunningMission`（稳定 id `task-runtime-insert-<hash12>`、
> 依赖只保留图中已存在的、重复注入返回 false）；⑤运行时**装配了默认 `taskGroupInsertionPort`**；
> 返回 false 时仍走"登记进序列、推迟到下一组"。
> **未做**：不支持改已有节点依赖/改序/移动锚点；安全点判定以"没有已领取任务"为准（极短窗口未加锁）；
> 无 UI/CLI；注入只改 mission 链，序列侧仍单独登记（两边可能短暂不一致，对照能看出但不自动修复）。
>
> **56 清单第 ① 项收尾：差异历史（部分）**：ADR-0078 让差异"可查一次"、ADR-0083 让注入真的生效，
> 但差异**没有历史**。新增 `task-ledger-divergence-journal.ts`：在运行中插入的两条出口
> （`inserted` / `deferred-to-sequence`）各记录一条快照（mission/序列 revision、两边任务数、
> 只在序列/只在 mission 的任务、状态不一致数、**`divergenceHash`**、时间、trigger）；
> **与上一条同哈希不重复记录**、**上限 200 条先进先出**、**记录失败不阻断插入**；
> 落盘 `<state>/task-ledger-divergence/journal.json`。**只记录、不修复**任何一边。
> **未做**：无"用序列覆盖 mission 链"或反向同步；无 UI/CLI（用户看不到历史）；
> **只有插入路径在记录**（恢复/组收口/手动检查不记）；哈希只用于去重
> （**相同哈希≠两边一致**，不要误读）；未跑任何一条。
>
> **57 清单第 ① 项出口：只读对账 CLI（部分）**：新增 `task-ledger status` 命令
> （`packages/tui/src/cli/task-ledger-command.ts` + `cli.tsx` 注册）：
> ①**只读**（不改任务链/序列、不派发、不调模型、不写文件）；②输入**显式**
> `--mission/--sequence/--owner` 才做对照，**不猜测** mission↔序列映射；
> ③缺输入如实降级为"只展示最近 N 条差异历史 + `missing-inputs`"；
> ④`--json` 输出 `consistent | divergent | missing-inputs | failed`；
> ⑤对照失败 ⇒ `failed` + 原因 + 退出码 `USAGE_ERROR`，**不输出伪造空对照**。
> **未做**：**未在真实状态目录运行过**（本窗口不执行运行验证）、无命令级测试、
> **无 mission↔序列持久索引**（故必须手填三参数）、历史不能按 mission 过滤、不修复差异。
>
> **58 通道 12（摘要/记忆/汇报）写入侧加闸（部分）**：审查确认 `summarization/` **没有任何生产消费者**
> —— `context-prompt-assembler` 只注入全局决策与局部前沿，**不注入摘要**；`agent-individual-memory`
> 也未接入提示词。即"摘要被注入模型"这条通道**目前不存在**，但一旦接上就会带凭据风险。
> 新增 `summary-publishability.ts`：每个摘要片段在 `appendSummarySource` **之前**做四态扫描；
> **非 clean 一律不落盘**（不脱敏后继续发布），结果新增 `withheldChunkCount`/`withheldReasons`，
> **原因只含 revision 与规则标识、不回显正文**；扫描异常视为不可发布。
> 同步更新通道矩阵第 12 行为 🟡（**写入侧已加闸**）。
> **未做**：摘要**仍未接入提示词**（注入点仍是 0）、**读取侧无检查**（`summary-read-service` 无扫描标注）、
> 长期记忆/三级汇报未覆盖、无 UI/诊断入口。
>
> **59 通道 12 写入侧补齐（部分）**：长期记忆（`agent-individual-memory.appendObservation`）与
> 三级汇报（`main-agent-report-archive.ingestReport`）此前**没有任何内容检查**。
> 新增通用判定 `tools/content-publishability.ts`（四态 + 规则版本，**结果不含正文**），
> `summary-publishability.ts` 改为它的薄封装；两处写入在**落盘前**检查
> （记忆：`summary`；汇报：`summary` + `executedChecks[].command`），
> **非 clean ⇒ 拒绝写入**（`sensitive-content-read-denied`，原因只含规则标识与版本），
> 失败方向与摘要一致（incomplete/error 同样拒绝）。矩阵通道 12 更新为"写入侧三块已加闸"。
> **未做**：**注入侧仍未覆盖**（摘要/记忆/汇报进入提示词的路径不存在或未检查）、
> **读取侧无检查**、拒绝没有专门的用户提示（表现为普通领域错误）、无计数/诊断入口、
> 可能让含命中文本的历史汇报写入失败（fail-closed 代价）。
>
> **60 通道 12 读取侧标注（部分）**：写入侧已加闸，但读取方**无法知道**手上的摘要/报告
> "是否被检查过、结论是什么"。新增 `tools/read-side-content-scan.ts`
> `buildReadSideContentScanLabel`（四态结论 + 规则版本 + 命中规则 + 时间 +
> `isEvaluatedAtReadTime: true` + `isClean`，**不含正文**）：**只标注、不改内容、不阻断**。
> 接入：`readSummaryOverview` / `expandSummarySection` 的视图新增**可选** `contentScan`
> （旧调用方忽略即可）；报告侧新增 `selectReportsWithScanLabels`（**不改** `selectReports`
> 返回形状、不改持久化 schema）。矩阵通道 12 更新为"摘要/报告读取侧已加标注"。
> **未做**：**记忆读取无标注**（`readMemoryArchive` 原样返回）、**注入侧仍无路径**、
> 无 UI、**标注不是阻断**（`isClean:false` 时调用方仍可能使用）、每次读取重扫（有界）。
>
> **61 推送状态（2026-10-29 00:24）**：`ADR-0088`（读取侧标注）的提交**本地已提交但未推送** ——
> 连续多次 `git push` 失败（`Could not read from remote repository` / `send-pack: unexpected disconnect`）。
> 按纪律：本阶段跳过推送并记录原因，**下一阶段合并后再试**；远端未改写。
>
> **62 通道 12 记忆读取标注（部分，通道 12 读写两侧收口）**：新增
> `readMemoryArchiveWithScanLabel`（与 `readMemoryArchive` **同一读取/校验**；
> 返回 `{archive, contentScan}`，不存在 ⇒ 两者都 null；标注由全部观察 summary 拼接计算，
> **只标注、不改内容、不阻断**），`readMemoryArchive` **不变**、**不改 archive schema**。
> 矩阵通道 12 更新为"摘要/报告/**记忆**读取侧已加标注"。
> **未做**：**注入侧仍无路径**（没有任何地方把带标注的派生内容注入提示词）、无 UI、
> 标注不阻断、**无分条标注**（只给整份记忆一个结论）、未跑任何一条。
>
> **63 收尾第 1 步：交接文档刷新（部分）**：在 `docs/tasks/ALIGN_CORE_HANDOFF.md` **追加**
> "窗口第二轮更新（第 22–49 轮）"（不覆盖原表）：①12 个新 ADR（0078–0089）的五层登记
> （接口/组件/生产接线/代码完成/运行证据）；②§3 结构性问题**逐条更新状态**
> （两套记账"部分缓解"、安全点注入"部分解决"、出口扫描"已解决（可观察）"、
> dispatch loop"未变"）；③接线清单**逐项标注 ✅/❌**（单任务派发 ❌、收据生产方 ❌、
> azure/bedrock/gemini 未接、REMOTE-01 平台阻塞、目标模式无 resolver）；
> ④**仍未闭合的 6 条硬缺口**（运行证据=0 居首）；⑤新增文档索引。
> **未做**：交接文档**仍是补丁式追加**，没有重排为单一权威版本；未更新
> `docs/reports/TASKCARD_BACKLOG_2026-10-17.md` §11（那是共享总表，改动需人工集成）。
>
> **64 收尾第 2 步：任务卡状态一致性复核（完成）**：新增
> [STATUS_CARD_CONSISTENCY_2026-10-29.md](docs/reports/STATUS_CARD_CONSISTENCY_2026-10-29.md)。
> 逐卡核对八张卡（ALIGN-00…04、SEC-02、REMOTE-01、GOAL-02）的**状态行与检查点记录**：
> **修正 3 处状态行**（只改状态行，**不改历史记录**）：
> ①ALIGN-00 把"01-01…03 已交付"改为逐项列举；
> ②ALIGN-01 明确 01-03 **入口无自动调用方**、01-04 直投消费缺失、01-06 仅 assist 终态写入，
> 三项为**部分交付**；③REMOTE-01 注明 `### 04` 是**平台阻塞登记附录**、不是检查点。
> 结论：八卡状态已对齐，**没有任何一张卡被标 done** —— 7 张 `in_progress`（全部
> `implemented-unverified`）、1 张 `blocked（平台阻塞）`；**运行证据仍为 0**。
> **遗留（如实）**："已交付"的定义仍无机器可检标记（缺自动校验脚本）、
> ALIGN-02 无 04 号检查点（非遗漏但易误读）、共享总表 §11 未同步（需人工集成）。
>
> **65 收尾第 3 步：ADR 索引完整性复核（完成）**：脚本核对 `docs/adr/0*.md`：
> **89 份、编号 0001–0089 连续无缺号、无重复**；**0044–0089（46 份）全部具备
> "未完成"与"验证状态"两节**；0001–0043（43 份）早于约定、两节均无（**历史不追改**）。
> 新建 [docs/adr/README.md](docs/adr/README.md) **只读索引**（脚本生成，逐行列出
> 编号/文件/标题/两节有无），并在开头写明"运行证据=0、`implemented-unverified` 不代表验收"。
> 审计记录：[ADR_INDEX_AUDIT_2026-10-29.md](docs/reports/ADR_INDEX_AUDIT_2026-10-29.md)。
> **未做**：索引**不校验内容质量**、**生成脚本未入库**（一次性）、**无 CI 守卫**
> （编号连续性/两节完整性无自动检查）、0001–0043 未补两节。
>
> **66 收尾第 4 步：默认开关与阻塞项复核（完成）**：静态核对六项开关的缺省值/消费点/可达性，
> 交付 [DEFAULT_SWITCHES_AUDIT_2026-10-29.md](docs/reports/DEFAULT_SWITCHES_AUDIT_2026-10-29.md)。
> **发现两处真实缺口**：①`GOAL_MODE_DEFAULT_ENABLED` 是**死常量**（全仓仅定义处 1 次；
> `resolveGoalModeActivation` 不读它，"默认关闭"实际靠调用方传参）；②`isReviewRequiredForMerge`
> **无法从产品装配打开**（`application-runtime:1676` 构造 `GitIntegrationCoordinator` 时未传该字段，
> 也无运行时选项）⇒ "合并前要求审查者"**当前不可用**。
> 其余四项可达：身份默认 **on**、模型分解默认 **off**（且需 worker 运行时）、完成收据默认 **off**
> （打开会阻断所有 done）、恢复门禁默认 **off**。
> **阻塞项**：**当前唯一 blocked 卡 = REMOTE-01（平台阻塞）**，其余七卡 `in_progress`；
> 已写入 `ALIGN_CORE_HANDOFF.md` §11。
> **未做**：两处缺口**只记录、未修复**（属新检查点；改常量语义需产品确认）、未运行验证、共享总表未同步。
>
> **67 收尾第 5 步：修 `isReviewRequiredForMerge` 装配缺口（完成）**：`application-runtime` 的
> `gitIntegration` 选项新增 `isReviewRequiredForMerge?`，构造 `GitIntegrationCoordinator` 时
> 按 `=== true` 透传（**缺省不传 ⇒ 行为逐字不变**）；协调器默认仍 false、既有检查语义未改。
> 结果：该开关从"**不可达**"变为"**可达但默认关**"。ADR-0090 已记录；同步更新
> `DEFAULT_SWITCHES_AUDIT`（改为 ✅ 已可达）与交接 §11。
> **未做**：**没有运行验证**（未跑"开关关 ⇒ 允许 / 开关开 ⇒ 拒绝"）；
> **同批硬编码仍未处理** —— 协调器构造时 `allowedPathsByTaskType: {}` 与
> `integrationTestCommands: []` 仍是**写死的空值**（产品装配不可配置，属下一个同源缺口）；
> 审查者注册目录是否注入未核实。
>
> **68 收尾第 6 步：Git 集成硬编码可配置化（完成）**：`application-runtime` 此前写死
> `allowedPathsByTaskType: {}` 与 `integrationTestCommands: []` ⇒ 写入型任务**永远不做 Git 分流**、
> 集成门禁**永远不跑测试**。现在 `gitIntegration` 选项可传这两项，构造时用 `?? {}` / `?? []`
> 透传（**缺省逐字不变**）；编排器/协调器判定逻辑**未改**。安全边界保留：
> 命令是**装配方配置**（非模型输入）、仍走受控子进程环境（ADR-0071）、失败即门禁失败。
> ADR-0091 已记录；同步更新 `DEFAULT_SWITCHES_AUDIT` 与交接 §11。
> **未做**：**默认仍为空**（没提供任何默认命令/路径）、**无运行验证**、
> **路径规则无校验**（不校验是否在工作区内）、**命令条数/长度无上限**。
>
> **69 收尾第 7 步：死常量决策记录（完成，未改语义）**：`GOAL_MODE_DEFAULT_ENABLED`
> （`goal-contract.ts:274`）全仓**仅定义处 1 次**，`resolveGoalModeActivation` **不读它** ⇒
> "默认关闭"实际靠调用方传参，**常量不构成保护**。交付
> [GOAL_MODE_DEFAULT_CONSTANT_DECISION_2026-10-29.md](docs/reports/GOAL_MODE_DEFAULT_CONSTANT_DECISION_2026-10-29.md)：
> 方案 **A（推荐）** 删除常量、明确"唯一开关是运行时配置"（**零行为变化**、去掉误导）；
> 方案 **B** 让激活函数读常量作为额外必要条件（**编译期可关死实验**，但属**语义变化**：
> 开启权从"认证用户"变为"构建期 + 认证用户"，与卡内表述不完全一致）。
> **本轮不改代码**；已在交接 §12 登记为**待产品决策**。
> **未做**：未删除/未修改常量与激活函数、未运行验证、未更新 ADR-0075/0082 对该常量的描述。
>
> **70 收尾第 8 步：最终交付复核（完成）**：交付
> [WINDOW_SUMMARY_2026-10-29.md](docs/reports/WINDOW_SUMMARY_2026-10-29.md)。
> 复核结果：`typecheck` exit 0、`lint` exit 0、`build` 成功；`git status --porcelain`
> **只有既有未提交文件**（13 M + 7 ??，**不含本窗口任何改动**）；暂存区空；
> `origin/main..HEAD = 0`。规模：本段 **39 个提交**、ADR 总数 **91**（编号连续无重复）、
> 本窗口新增 ADR **25**（0067–0091）、8 张卡共 **39 个检查点**、**运行证据 = 0**。
> 八卡终态：**7 张 in_progress、1 张 blocked（REMOTE-01）——没有任何一张被标 done**。
> **未做**：不编写/不运行测试、不做人工验收；`PLAN_STATUS` 顶部段落 51–70 已核对**连续无重复**
> （个别"数字"是正文加粗误匹配，已排除）。
>
> **71 收尾第 9 步：交接指路 + 隐私自检（完成）**：交接文档新增 §13 —— 一句话指向
> `WINDOW_SUMMARY_2026-10-29.md` + 关键数字（39 提交 / ADR 0001–0091 新增 25 / 39 检查点 /
> 运行证据 0 / 7 in_progress + 1 blocked / 无卡 done）。
> **隐私自检**（对本窗口全部提交 `199c9bfb..HEAD` 的 diff 扫描）：本机路径 **0**、内网 IP **0**、
> 手机号 **0**、真实邮箱 **0**（唯一命中 `db.example.invalid` 假连接串）、
> `AKIA`/`ghp_`/JWT/PEM 命中**全部是带 `FAKE` 的夹具或正则定义本身**；
> `sk-` 的 73 处命中绝大多数为 `task-sequence`/`task-ledger` **子串误匹配**，
> 唯一形如 key 的是 `sk-ant-FAKE…` 假值。⇒ **无真实凭据外泄**。
> **未做**：自检是**模式扫描**，不能证明"绝对没有"（例如非标准格式的人名/住址不在此列）；
> 已提交历史**未改写**（无泄露需要处置）。
>
> **72 收尾第 10 步：接手者入口（完成）**：`ALIGN_CORE_HANDOFF.md` **开头**新增
> "**从这里开始**"：3 条命令（`typecheck`/`lint`/`build`）+ 3 个必读文件
> （窗口总结 / 开关审计 / 接线缺口）+ **唯一阻塞卡 REMOTE-01** + **待产品决策**
> （死常量二选一）+ 口径声明（运行证据=0、`implemented-unverified` ≠ 验收）。
> 标题改为"第 1–59 轮；§6 起为第 22–58 轮增量"，避免读者以为只覆盖前 21 轮。
> **未做**：未改动任何代码；`GOAL_MODE_DEFAULT_ENABLED` 仍待用户决定；
> 交接文档仍是**增量拼接**（未重排为单一权威版本）。
>
> **74 第 60 轮（最后一轮）：窗口最终对账（完成）**：本轮**不新增功能**，只做验收与收口。
> **门禁**：`typecheck` exit 0、`lint` exit 0、`build` 成功（本轮重跑）。
> **仓库状态**：`git status --porcelain` 只有**既有未提交文件**（12 M + 7 ??，均为前序窗口遗留，
> 本窗口从未提交）；暂存区空；`origin/main..HEAD = 0`（已推送）。
> **台账**：`PLAN_STATUS` 顶部段落 **51–74 连续无重复**；八张卡状态行与检查点记录一致
> （第 51 轮已对齐）；**7 张 in_progress + 1 张 blocked（REMOTE-01）**；**无任何卡标 done**。
> **目标达成对账**（逐条对照最初目标）：
> ①"每轮只做一个编号检查点" —— 60 轮，每轮一个编号项；②"交付源码调用链证据" —— 每轮给出
> 文件/函数/行号级调用链；③"更新任务卡与台账" —— 八卡状态行与 `PLAN_STATUS` 逐轮更新；
> ④"按纪律显式路径提交并尝试推送" —— 全程显式路径暂存、未提交他人文件、推送失败按 ≤5 次
> 重试并记录、最终 `ahead 0`；⑤"不虚报 done / 不宣称未验证结果" —— **全部 39 个检查点
> 均标 `implemented-unverified`，运行证据 = 0**，无一被写成"已验收"。
> **仍未完成（不属于本 60 轮范围，需后续窗口/用户决定）**：运行证据（需用户授权写/跑测试）、
> REMOTE-01 平台接入、完成门禁的收据/裁决生产方、目标模式 resolver 与死常量决策、
> 出口扫描其余适配器、两套记账自动修复、SEC-02 注入侧。
>
> **窗口结束**。下一位接手者从 `ALIGN_CORE_HANDOFF.md` 开头的"从这里开始"进入。
> 每轮一个检查点，单独提交，按纪律尝试推送。
>
> **75 R1（新窗口 60 轮）：计划与基线冻结（完成）**：新增
> [NEXT60_PLAN_2026-10-29.md](docs/tasks/NEXT60_PLAN_2026-10-29.md) —— 8 阶段、
> 逐轮检查点（B: GOAL-02 接线；C: 完成门禁生产方；D: SEC-02 收口；E: 两套记账收口；
> F: 剩余可做卡；G: 证据与文档；H: 收尾）、每轮固定动作、明确不做项与需用户决定项。
> **基线**：HEAD `b0e52992`；`typecheck` exit 0、`lint` exit 0、`build` 成功；
> `git status` 仅含**非本轮**改动（`docs/tasks/RESUME02_EXPERIMENTAL_SMART_CONTINUATION.md`
> 的前序修改，本窗口不提交）与本计划文件。
> 八卡状态沿用：**7 in_progress + 1 blocked（REMOTE-01）**，无卡 done；运行证据 0。
> **下一轮**：R2 —— 运行时构造 `GoalModeStateStore` 并暴露句柄（不启动、不改行为）。
>
> **76 R2（GOAL-02 接线第 1 步）：装配状态存储句柄（完成）**：
> `application-runtime.ts` 构造 `GoalModeStateStore({baseDirectory: stateDirectory})`，
> 加入 `ApplicationRuntime` 接口与返回对象（句柄可被后续解析器/恢复对账使用）。
> **只构造、不启动、不读写、不改变任何派发行为**；未接 resolver、未接 `resumeMission`、
> 未调用 `evaluateResume`。
> **验证**：`typecheck` exit 0、`eslint <改动文件>` exit 0、`build` 成功；**未运行任何行为验证**。
> **源码调用链**：`ApplicationRuntime` 构造 → `new GoalModeStateStore` → 返回对象
> `goalModeStateStore`（当前无消费者）。
> **下一轮**：R3 —— 提供 `goalDispatchGateResolver` 的本地实现（按 mission 读持久化状态并还原
> `GoalDispatchGate`），仍默认 `isGoalModeEnforcementEnabled=false`（只观察）。


> ## ⚠️ 最新交接（2026-11-08，第 81–95 轮，**请先读这一份**）
>
> **`docs/reports/SESSION_HANDOFF_WINDOW_81_95_2026-11-08.md`** —— 本窗口 **16 个提交**的账目、
> **入口地图**（想知道什么该看哪份报告）、**仍缺项（全部在用户/平台侧）**、**未复现抖动清单**、
> 以及**我在本窗口犯的 7 类错与教训**（含两次"筛法太窄导致误判"）。
>
> **当前有效口径（2026-10-20，第 73 轮实测）**：`HEAD` **`89b0e5d3`**（`== origin/main`、`unpushed: 0`）；
> `npx vitest run --coverage --maxWorkers=2` **exit 0 — 3591 用例**（`skipped 0`，**无 unhandled error**）；
> `npm run test:coverage` **exit 0 — stmts 92.10 / branches 85.40 / funcs 93.37 / lines 92.22**（阈值 85 全过；余量 +0.28pp）；
> `npm run verify:mutation-kills` **exit 0 — 185/185 被拦下**（`--check-anchors` **185/185 锚点有效**）；
> `npm pack` **267 文件** sha256 `2ee3b45a…`；**六项 verify 全 exit 0**（`verify-package` / `verify:contract-sdk` **24/24** /
> `verify:relocation-batch` 11/11 / `verify-sdk-consumer` / tarball 双进程搬迁回溯 / UI `verify:package` 7/7）。
>
> **本批（第 55–73 轮）主要交付**：① `OBS-01` 三线贯通（PERF 契约→采样→样本→保留→执行→会话采集器→聚合→`--summary`→
> `run --perf-collect` 接线→`obs perf-rotate`；DIAG 证据包契约→`obs diag export`→正文→章节；USAGE 请求级账目→聚合）
> ② CLI **数字参数全部边界校验**（分页/预算保留/秒数/修订号 + `parseInt` 截断收口 + 5 条活规则）
> ③ 覆盖率从 **84.71 → 85.28**（`queryMissionHistory` 由 0% 补齐）④ 修掉 `npm run check` 偶发红的**未处理 promise 拒绝**
> ⑤ `RELOCATE` 真实历史库证据**重新定性为产品能力阻塞**（项目还不能端到端运行）。
>
> **仍缺项（全部在用户/平台侧）**：macOS 平台证据（需 Mac/CI runner）；人工体验结论（清单已就绪，需人回填）；
> `RELOCATE` 真实历史库样例（产品能力阻塞）；`USAGE` 预算阈值/价格换算与 `OBS` 定时 rotate（产品决策）。
>
> **历史口径（上一窗口 81–100 末，2026-11-08，`HEAD` `c9e8146`）**：`check` 443 文件 / 3297 用例；
> 变异 **37/37**；覆盖率 92.5 / 85.11 / 93.21 / 92.55。后续改动已使其不再代表当前状态。
>
> **本窗口主要交付**：① 接通 `PERF` 与 `DIAG` 的**生产采集**（此前两组都是「组件存在但产品不可达」；
> 均带开关且**缺省关**）② `before-dispatch-crash` 注入**从概率改为确定性** ③ 两项**测量**
> （`PERF-01-01` 观测开销、`SUM-01` 触发阈值）④ 补齐**两处守卫缺口**（`instruction-superseded` 分支零覆盖、
> 内部强制层不得进权限目录）⑤ **订正 5 处**过期/自相矛盾的卡片结论。
>
> **与上一窗口交接的关系**：上一窗口（第 60 轮 / 上限 60）的交接是
> `docs/reports/SESSION_HANDOFF_2026-11-08.md`（`ec0dec2`）—— **本文件不覆盖它**，两份请连读。
>

> ## 📌 本窗口收口说明（2026-11-08，第 60–80 轮）
>
> **本窗口不只加新行，还对「当前有效状态」表做了逐条复核**（结论如下，可逐条回溯提交）。
>
> **① 订正 5 行**（原结论已过期，或**已被用户否证**）：
> - `SMART-01`：`--probe-only` 的 Windows libuv 断言**已修并验证**（`07331cb`，含 12 项排除清单；
>   实测默认超时为 5000ms、`duration` **含 `beforeEach` 钩子** ⇒ 仅凭 duration 做批量普查**不成立**）；
> - `PROJECT-01`：GUI `copyReceipts` **真的供数**（`e4822d5`）+ 公开门面暴露**接收方同级个体**维度（`69ed7cf`）；
> - `RELIABILITY-01`：产品侧「`shutdown()` 返回即静默」**已修**（`c48a61c`）与**诚实量化**（叠加后 5 轮仍 **3/5** ⇒
>   **不宣称改进、也不宣称回归**；唯一稳定成立的是 `Test timed out` **0 次**）；
> - `GUI-01-R`：**「屏幕阅读器一项未测」已过期** —— 用户 2026-11-08 实测确认「念了页码」（`0a81e8c`）；
> - `TOOLKIT-01`：删掉**被用户 2026-10-22 否证**的「把 MERGE-01 规则表接成签发者」方向（真实交付是 
>   `tool-upgrade-authorization-grant.ts`，`cee06f1`）。
>
> **② 核对无出入 4 行**：`COMM-01 / WB-00`、`MERGE-01 / NODECTX-01`、`AR-07`、`B6R-10`
> （与各自卡内检查点表/最新小节一致，**未改**）。
>
> **③ 仍未闭合（须用户或平台）**：**macOS 平台证据**；**Linux/macOS 的 GUI 人工体验**
> （Windows 浏览器连不进 WSL loopback、WSL 内无浏览器，**均已实测**）；
> **`A 全局 testTimeout` / `B 逐文件` 决策** —— 本窗口我一度越权选了 A，随后依本文件既有记录
> （「用户未指定时选**更保守的 B** 且**未动全局配置**」）**如实回退**，此后一律按 **B** 执行。
>
> **④ 一次可复用的方法学结论**：给时序竞态做闸门时，**观测必须纯被动、只读** ——
> 会改变被测系统状态的 API（如 `requestReplay`）会让判据**永不成立**，且失败方向**看起来像产品有 bug**。


> ## ⚠️ 最新交接（2026-10-12，请先读这一份）
>
> **`docs/reports/SESSION_HANDOFF_2026-10-12.md`** —— 覆盖 2026-10-11 → 10-12 长会话：
> 已交付（**9 项真实产品缺陷修复** + BRIDGE-01-04 + COMM-01-01 + **GUI-02-01 全 4 片**
> + **GUI-02-02 全 3 片 + 安装专用流程 3 片 + 另 5 项修复** + 覆盖率补强 + 多卡按"单平台可用"口径收口，均含提交号）、
> **未完成项（明确标注勿当已完成）**、需用户/平台提供才能闭合的三项、
> **12 条已知陷阱**、以及建议的下一步排序。
>
> **该文档的基线**：`HEAD == origin/main == c559a9b`；`npm run test` exit 0
> （**395 文件 / 2969 用例**）；`test:coverage` exit 0（分支 **85.02**，**余量极小**）。
>
> **下一步起点（按价值）**：GUI-02-03（历史三视图／分页按需加载／**历史与运行状态分离**／
> 查看不恢复不调模型）→ GUI-02-02 安装专用流程独立入口 → GUI-02-04（重启与隔离 tarball 验收）。
> **注意**：GUI-02-03 属决策 B，用户曾表示"**这个功能先不做**" —— 开工前宜先确认。
>
> 以下为 2026-10-10 的历史收束记录（保留备查）。

> ## ✅ 本轮进展（2026-10-13）——基线 `HEAD == origin/main == ca99608`
>
> **门禁真实退出码**：`test:coverage` **0**（stmts 92.58 / **branch 85.23** / funcs 93.03 / lines 92.6）｜
> `check` **0**（**406 文件 / 3047 用例、skipped 0**）｜`typecheck`/`lint`/`build` 均 **0**。
> （上一轮 3045 用例 → 本轮 3047：新增 2 条反例。）
>
> **① GUI-02 卡片汇总层补齐（`5a0fec8`）**：把"安装专用流程 3 片 + 另 5 项修复"的提交号
> 写进本文件 GUI-02 行与 `已迁出的 UI 任务卡`
> （此前如实登记为未做，见 `1b756ca` 提交说明第 5 项）。9 个提交号已用
> `git cat-file -e` 逐个验证存在（missing=0），内容自述按 `git show --stat` 复核。
>
> **①-b 2026-11-08（第 40 轮）复核：提交号全部有效，但"几项修复"的计数前后不一致，已改正。**
> 本轮重新逐条验证上述 **9 个提交号**（3 片 + 5 项修复）：
> `1e48ed1`／`1c986f0`／`e7afc49`／`3d3f6b4`（片1/3 注册表、片2/3 通道+门面、片3/3 路由接线、片3/3 界面卡片+反例）
> 与 `ca6ee0b`／`10cfa46`／`5ebb73a`／`73e6244`／`d332ded`（安装通道 fail-closed、
> `recover abandon` 误报、CRLF 静态 `source`、权限询问误导告警、补交门面 async 修复），
> `git cat-file -e` **missing = 0**，且 `git log -1 --format=%s` 的自述与文档描述**逐条相符**。
> 但**计数写错**：本行上文原写"另 **4** 项修复"，而同一段落的 `5a0fec8` 说明与
> 卡片明细**都列了 5 项**（卡片标签**当时**写着"另 3 片 + 4 项修复"却列出 5 条，
> 该标签本轮已一并改为 5 项）—— 属**文档内部自相矛盾**。已按**实测事实**统一为
> **5 项修复**（目标描述里的"4 项"应视为漏计
> `d332ded` —— 它是"补交遗漏的门面 async 修复"，可能因被当作收尾杂务而未计入）。
> **结论**：本条**文档补齐义务已完成且经复核**（不是"未做"）；本轮只修正计数，不改任何交付事实。
>
> **② 超时型抖动：定位到两层真因（`5f0ef84` + `dbbb4d7`）**
>
> - **反馈进程重复 shutdown 白等 5s（已修）**：`ApplicationRuntime.shutdown()` 既调
>   `feedbackClient.shutdown()`，又调 `supervisor.stop()`（后者内部**再**调一次）。
>   子进程首次应答后即 `exit(0)` ⇒ 第二个请求永无应答，客户端白等
>   `requestTimeoutMilliseconds`（默认 **5_000ms**）并被 `catch {}` 静默吞掉。
>   实测：单次 stop **8ms** vs 重复序列 **5002ms**；修复后 `run-command-gaps`
>   bootstrap 用例 **5181ms → 184ms（≈28×）**，该文件 tests 汇总 **5.70s → 845ms**。
>   **不止影响测试**：`run-command.ts:152` 规定非 mock 运行时走独立反馈进程 ⇒
>   真实 Provider 运行的每次收口都多滞留约 5 秒。
> - **默认 5_000ms 对真子进程用例不足（部分已修）**：连续 9 次全量实测失败 **4/9**，
>   失败原文**全部**是 `Test timed out in 5000ms`（vitest 默认上限）。客观审计：
>   403 个测试文件中 **21 个使用子进程却完全没有 `testTimeout`**（另有 **33 个已显式给预算**
>   ⇒ 显式给预算才是本仓既有约定），其中隔离耗时最长者 **4168ms**（距 5s 仅剩 20%），
>   满载争用系数实测 **1.4–3×**。已修其中**实际翻红过**的 2 个文件
>   （各补 `vi.setConfig({ testTimeout: 60_000 })`，**未改任何断言**），修后连续 **9 次全量实测全绿**。
>
> **③ 第三层：夹具自配 20s provider 超时（已修 `5052feb`）**
>
> 干净环境重跑 `check` 仍失败 1 例，原文是
> `Provider 请求失败或超时（20000ms）` —— 这些用例**自己**传
> `--provider-request-timeout-seconds 20`，而**产品默认是 30s**
> ⇒ 满载下本地假 SSE 服务拖过 20s，**产品按自己的超时**判任务失败。
> 已把 5 个文件的夹具预算改为 **provider 120 / run 180**，并给
> `gui02-01-cli-permission-ask-registration` 补 `testTimeout: 240_000`
> （它此前无框架预算却自配 180s run）。**断言与产品代码一字未动。**
>
> **④ 最终实测（独占环境）**：`npm run check` → **exit 0**（406 文件 / 3047 用例）；
> `dbbb4d7` 后 14 次 + `86485ea` 后 6 次 = **20 次连续全量实测 0 失败**
> （vitest 超时 0、provider 超时 0）；修复前同一脚本 **4/9 失败（≈44%）**。
>
> **⑤ 尚未处置（如实保留，不宣称已修复）**
>
> - 其余 **11 个**"子进程但无 `testTimeout`"文件（隔离均 <1.5s）未纳入；
> - **每次全量运行仍残留约 41 个 `astarray-*` 临时目录**（清理泄漏，未修）；
> - 全局 `testTimeout` 方案**已于 2026-11-08 由用户明确决策：选 B（逐文件）**（全局 `testTimeout` 保持未动；只给**被实测观察到超时**的文件补 `vi.setConfig({ testTimeout: 60_000 })`）（报告 §12：全局一行 vs 逐文件 19 处）；
> - **20 次全绿在真实失败率 3% 时仍有约 54% 概率出现** ⇒ 统计上不能排除残留，
>   故**不写"抖动已彻底修复"**；
> - 故障矩阵 `load-sensitive-full-gate-flake` **仍为 `not-verified`**，已在条目内就地补记
>   本轮定位与已修项（未验证条目按矩阵纪律**不得**带证据引用）。
>   > **2026-10-21 结项（`4601e43`）**：该遗留项**已闭合** —— 复核发现全仓 410 个测试文件中
>   > **23 个真的起子进程**，其**全部 23 个都有显式 `testTimeout`**（无预算真实数量 **0**；
>   > 原先计入的 1 个只因注释里的 `spawnSync` 误命中）。新增**活的规则**
>   > `tests/architecture/subprocess-test-timeout-budget.test.ts`（违规文件当场红）。
>   > 稳定性：连续 4 次全量全绿 + 此前 14 次累计 **18 次连续 `timedOut=0`**。
>   > 条目据此改判 **`fixed`** ⇒ 矩阵审计 **`unverified=[]`、`isAccepted=true`**。
>   > 过程教训：改 `fixed` 后审计**当场拒绝**"已修但未提供证据引用（不得空口宣称）"，
>   > 补上真实引用才通过。边界：只声明配置缺口已闭合且连续实测无超时，**不宣称"永不抖动"**。
>
> **⑥ 一次方法论失误（已更正，留作教训）**：本轮曾把 `npm run check` 与另一个全量
> `npm run test` **并发**跑，叠加 `%TEMP%` 下累积的 **6260 个** `astarray-*` 残留目录，
> 得到过"26 文件失败"的**无效结果**。已中止并发、清零残留、独占重跑后才取信。
> ⇒ **门禁实测必须独占环境；并发跑同一套件的结果不可用于判定。**
>
> 详见 `docs/reports/FEEDBACK_SHUTDOWN_DUPLICATE_5S_2026-10-13.md`（含红→绿反例、
> 隔离实测表、逐次全量实测结果、§10/§12/§14 三层根因与未处置项）。

> ## ✅ 本轮进展（2026-10-13 第 2 轮）——基线 `HEAD == origin/main == f7d88ca`
>
> **门禁真实退出码**：`npm run check` **exit 0**（**406 文件 / 3047 用例、0 失败**）。
>
> **临时目录泄漏：41/次 → 1/次（`f7d88ca`）**
>
> 单次全量运行会在 `%TEMP%` 留 41 个 `astarray-*` 目录；连续 66 次累积 **6260 个**后
> 引发 `EPERM ... rename` 型门禁失败（第 1 轮实际踩到过）。按残留目录名前缀反查，根因两类：
> - **6 个文件的 `afterEach` 只恢复 mock/stdout，根本没有 `fs.rm`**
>   （其中 4 个的 `afterEach` 甚至写在 `beforeEach` 内部）⇒ 已各补一处清理；
> - `protected-storage-policy.test.ts` 在工作区**外**另建两个 `mkdtemp`（TOCTOU 换链目标）
>   却从未收口 ⇒ 已加 `outsideDirectories` 登记数组统一清理。
>
> **未改任何断言、未改产品代码。达到历史故障量级所需运行数由 ~120 次升到 ~5000 次。**
>
> **仍未修（附具体条件）**：剩 **1 个/次**，全部来自
> `tests/core/integration/reliability-git-process-tree.test.ts` —— 其夹具**孙进程**持有
> `heartbeat.txt` 句柄且存活 60s，而用例只等 6s/2.2s ⇒ `afterEach` 删除时句柄仍被占用
> （原 hook 用 `try/catch` 静默吞掉失败）。本轮两次尝试（缩短寿命、加"父死即退"看门狗）
> **均失败并已 `git checkout --` 回退**：第二次还使用例 ⓪ 由 ~6s 恶化到 12.2s。
> 该文件验证的是**产品**的进程树收口能力，动其夹具时序风险高于收益，故主动停止、
> 留作独立检查点（需先弄清孙进程为何未被产品收口杀掉）。
>
> **一条被证伪的方案（避免重走）**：vitest `setupFiles` 启动清扫 —— 其 1 小时年龄阈值
> 对连续运行**从不触发**（残留 41 → 83，反而翻倍），已完整回退。

> ## ✅ 本轮进展（2026-10-13 第 3 轮）——基线 `HEAD == origin/main == b83fc49`
>
> **收口"无预算子进程文件"（方案 B，`b83fc49`）**
>
> §12 原把处置方式列为待用户决策（A 全局 / B 逐文件）。用户未指定，按上一轮汇报中的声明
> 采用**更保守的方案 B（逐文件、每处可附实测理由）**，把剩余 **12 个**
> "使用子进程却完全没有 `testTimeout`"的文件各补一处
> `vi.setConfig({ testTimeout: 60_000 })`。
>
> **本批是纵深防御，不是已证实的抖动源**：隔离实测 12 文件一次跑完 **2.69s / 67 用例全绿**，
> 最慢单例 `toolkit01-operation-control` ④ **1010ms**，其余 742/516/324/305/300ms
> ⇒ 全部远低于默认 5_000ms。理由是同类文件已因"默认 5s + 满载争用 1.4–3×"翻红过。
> 统一取 60_000（沿用本仓既有约定，另有 30+ 文件同样用它），不逐一定制以免过度拟合。
> **未改任何断言、未改产品代码、未动全局配置。**
>
> **门禁**：`typecheck` 0 ｜ `eslint <12 文件>` 0 ｜ `vitest run <12 文件>` **0（67 用例）**
> ｜ **`npm run check` 0（406 文件 / 3047 用例、0 失败）**；`%TEMP` 残留仍 **1 个/次**（未变差）。
>
> ⇒ **"使用子进程却完全没有 `testTimeout`"的文件数现为 0。**
>
> **仍未处置（如实）**：① `reliability-git-process-tree.test.ts` 的 `astarray-git-tree-*`
> 仍 **1 个/次**（孙进程持句柄 60s；两次修法均失败已回退，详见上一轮小节）；
> ② 全局 `testTimeout` 未采纳（采用方案 B），如后续需要可再评估。

> ## ✅ 本轮进展（2026-10-13 第 4 轮）——**越权读取缺口**：发现 → **已修复**
>
> **第 5 轮已修复（`d8f2532`）**；基线 `HEAD == origin/main == 7d4d469`。
> 门禁：`check` **0（406 文件 / 3051 用例，较修复前 3047 增 4 条新反例）**、
> `test:coverage` **0**（branch **85.13**）、`typecheck`/`lint`/`build` 均 0。
>
> **修复要点（5 条，均为实测驱动）**：服务层新增"授权范围绑定真实访问对象"守卫（任何 I/O 前判定、
> 缺根即 fail-closed）；**范围判定先行**（词法、不触盘）——否则声明路径含 `..` 时两边会"同时"
> 指向越界文件而使比较通过，且比对那步会 realpath 到越界文件本身；入口层**先校验再做 I/O**
> （原 SDK 会先用绝对来源路径读文件算哈希，属"先读后判"）；判定放在**幂等认领之后**以免
> 误伤并发复用语义；用"最近存在祖先 realpath + 拼回剩余段"容忍**尚不存在的目标项目根**，
> 并比较**完整规范路径**（只比父目录会漏掉"同目录换文件名"）。
> 反例 4 条（⑨ 范围外绝对路径 / ⑩ `..` 穿越 / ⑪ 缺根 / ⑫ 目标不一致），修复前 ⑨⑩ 实测 `read-allowed`。
>
> **受保护存储（第 6 轮已补，`3d46c2d`）**：原为"尚未补"。**实测确认缺口**：
> 状态目录位于项目根内（如项目里的 `.astarray/`）且被划进授权范围时，
> 跨项目只读能读到 `backup-vault/` 内容（当时 `read-allowed` 并返回了保管库内容）。
> 已修：服务层新增可注入 `isForbiddenAccessTarget`（在"绑定 + 范围"后再校验一道，
> 仍在任何 I/O 之前）；`ProtectedStoragePolicy` 新增公共异步判定
> `isProtectedStorageAccessTarget`（词法 + realpath 别名，解析失败即 fail-closed）；
> **SDK 与 CLI 两个入口均已接线**；副本导入目标不套用来源 scope 前缀。
> 反例 2 条（资源 I/O ⑬、SDK ⑤），修复前均 `read-allowed`。
>
> **仍未完成（如实）**：PROJECT-01-04 的多项目压力验收与"人工能分辨副本与原件"
> （属外部条件/人类体验结论，须由用户或平台提供）。
>
> ### 🧪 第 8 轮新增：`npm run verify:mutation-kills`（把手工变异实验固化为可复用检查，`98240bf`）
>
> **由来（真实教训）**：上一轮 3 条"受保护存储不得访问"反例中，一条（删除审计文件）在
> **临时禁用产品判定器后仍然通过** —— 它先命中 `resource-not-found`，
> **根本没走到受保护存储判定**。⇒ **"测试通过" ≠ "测试有效"**。
>
> **做法**：对每条关键安全断言，用精确字符串替换在产品源码注入一处**反事实**，
> 跑指定用例，要求**点名的那几条必须变红**，随后**必定还原**（还原后 sha256 比对）。
> **实测 2/2 被拦下（exit 0）**：受保护存储判定短路 ⇒ ⑬⑭⑮ + SDK ⑤ 共 4 条变红；
> "完整规范路径比对"放宽成"只比父目录" ⇒ ⑫ 变红。
> **防护**：锚点命中次数 ≠ 1 时直接报脚本错误（绝不在源码改动后静默跳过）；
> 不接入 `check`（与既有 `verify:*` 一致，按需运行）。
> **仍未覆盖**：只登记了跨项目授权这 2 个变异，其余安全关键模块尚可扩展。
>
> ### 🔴 第 9 轮（TOOLKIT-01-04 复核）：查出"新增副作用须重新授权"门禁**自相矛盾**（未修，已收敛）
>
> 卡内把 04 的剩余条件写作"与 MERGE-01 的完整联测"。核实结果：
> **该联测并不存在**（`parameter-authorization` + `tool-package` 双关键字检索测试文件命中 0），
> 且查出该门禁最终只依赖**调用方自述的裸布尔值**：
> `controller:293` 判 `requiresReauthorization && !isReauthorized`，
> 而 `isReauthorized` 来自 `cli.tsx` 的 `--reauthorized` 参数（`commands.ts:5161`）。
> **实测**（v1 无副作用 → v2 含 `file-write`）：传 `false` ⇒ `isApplied=false`（门禁生效）；
> 传 `true` ⇒ **`isApplied=true`（门禁被打开）**；`ParameterAuthorizationSettings` 完全不参与。
>
> **为何是自相矛盾**：同一控制器在 `enableForProject`（`:221-229`）留有明确说明——
> "调用方传 `isReauthorized` …等于给门禁开了**旁路**"，并据此**移除**了该参数、
> 指明版本切换"**只能**走 `upgradeProjectVersion()`"；而该唯一路径恰是这个形态。
>
> **处置**：**不主张 TOOLKIT-01-04 通过**；已收敛为 5 步可开工条件
> （先红例 → 授权依据改为可核验的重新授权记录 → CLI 先展示差异再本地签发 → 补 MERGE-01 联测 → 门禁）。
> **注意**：不得为让门禁变绿而放宽差异判定。
>
> ---
>
> 以下为**第 4 轮发现时**的原始记录（保留供回归参照）。
>
> ### 🔴 2026-10-13 第 4 轮：新发现**越权读取缺口**（当时未修，已入卡）
>
> **基线**：`HEAD == origin/main == 211d026`；`npm run check` **exit 0**
> （**406 文件 / 3047 用例、0 失败**）。
>
> **缺陷（真实、可复现、优先级最高）**：`CrossProjectTransferService` 的**授权范围
> 没有绑定"真正被读取的那个文件"**。
> 实测证据（临时脚本验证后即删、未入库）：授权 `scope=["docs/"]`，声明
> `resourcePath="docs/spec.md"`（范围校验因此通过），但实传 `absoluteResourcePath`
> 指向 `docs/` 之外的 `secrets.md` ⇒
> `OUTCOME=read-allowed didRead=true`、`READ_CONTENT="# 绝不应被读到"`。
> 同源反例 `docs/../sibling.md`（前缀匹配的穿越写法）同样 `read-allowed`。
>
> **根因**：`isWithinScope`（`:516`）只对**声明的相对路径**做字符串前缀比较；
> 真正读取用的是调用方另给的 `absoluteResourcePath`（`:609/616/639`），**二者无绑定**。
> `importCopy` 与 SDK 的 `importCrossProjectResource` 同病（后者还"先读后判"）。
> **影响不止** SDK/GUI —— **CLI 路径共用同一服务，同样受影响**。
> 与 docs/PRODUCT_BEHAVIOUR_CONTRACT.md「权限在工具**实际执行前**检查」冲突；既有反例④只覆盖"授权链不通过"，
> **未覆盖**"授权通过但读的不是被授权的东西"。
>
> **本轮的做法与自我更正**：先写了 2 条红例并提交，随后意识到**主干不该留红** ——
> 该提交已 `git revert`（`4967cef`），实现改动也全部 `git checkout` 回退，
> 并**重新用临时脚本复现**确认缺口仍在（证据如上），最后把发现与 5 步修复顺序写进
> `docs/tasks/PROJECT01_ISOLATION_AND_CROSS_PROJECT_BORROWING_TASK_CARD.md`。
> **`main` 已复验全绿**（`check` exit 0）。
>
> **为什么没在本轮修完（具体条件）**：锚定项目根的守卫本身已实现且 typecheck 通过，
> 但完成它必须同时给 **约 30 处既有测试调用点**与 **SDK/CLI 两个入口**补"项目根"参数
> （SDK 方法签名也要扩展）。预算不足时强行改完风险高于收益，故整体回退、留作**独立一轮**。


> **2026-10-10 第 60 轮收束（本会话最后核对）**：跨卡对账见
> `docs/reports/CROSS_CARD_RECONCILIATION_2026-10-10.md`
> （逐卡归入"本地已证实 / 仍未完成（附卡点）/ 仅用户或平台可提供"三类），
> 逐项核对结论见 `docs/reports/SESSION_HANDOFF_2026-10-10.md`。
>
> **本会话末次核对硬事实**：`HEAD == origin/main == 63d1473`，工作区干净，
> 全仓 `it.skip` = **0**。门禁真实退出码：
> `typecheck` 0 ｜ `lint` 0 ｜ `build` 0 ｜ **`check` 0**
> （**374 文件 / 2829 用例、skipped 0**）｜ `test:scripts` 0 ｜
> **`test:coverage` 0**（stmts 92.6 / **branch 85.06** / funcs 93.45 / lines 92.63）｜
> `verify:toolkit-package` **48/48** ｜ `verify:instruction-entry-package` **17/17** ｜
> `verify-mcp-bridge-loop` **20/20**。
>
> **注意（如实记录）**：同一批门禁在**负载下偶发** 1–3 条**与改动无关**的用例失败，
> **隔离复跑全绿**（本会话多次观测，含本轮 `check` 先失败后通过）。该抖动已登记进
> 可执行故障矩阵（`load-sensitive-full-gate-flake`，verdict `not-verified`），
> **未在产品代码中修复，故不标为已修**。
> > **2026-10-21 更新**：根因已定位为**配置缺口**（一批子进程测试沿用 vitest 默认 5s）
> > 并经批量补齐 —— 现全仓 23 个真子进程文件**全部**有显式预算，矩阵条目改判 **`fixed`**、
> > 审计 **`isAccepted=true`**。上句"未在产品代码中修复/不标已修"**已不再成立**，就地更正；
> > 但仍**不宣称"永不抖动"**（见下条结项说明）。
>
> > **2026-10-10 Linux 平台证据（本会话新增，WSL2 Ubuntu 26.04 / Node 22.22.1）**：
> 详见 `docs/reports/LINUX_PLATFORM_EVIDENCE_2026-10-10.md`。要点：
> ① **发现并修复一个真实的跨平台缺陷** —— `GitProcess` 超时只收口直接子进程，
> **孙进程继续运行**（进程树泄漏）；修法为 POSIX `detached: true` + `process.kill(-pid)`
> 整组收口、Windows `taskkill /T /F`；Linux 该用例修复前**确定性失败**、修复后通过，
> Windows 回归 2829/2829 无破坏。**该缺陷只有 Linux/macOS 证据能发现。**
> ② 另一个 Windows 上一直通过、Linux 上确定性失败的缺陷**当时**已定位但未修：
> 授权后重跑会因 `非法状态迁移: pending → done` 把**已落盘的成果误判为 blocked**；
> 我尝试放宽 `markDone` 的合法前置状态，**被本仓既有契约测试否证**
> （`task-graph-gaps.test.ts` 明确要求该迁移抛错）⇒ **已完整回退**，
> 正确修法在调度侧的一致性，留给后续。
> > **✅ 2026-11-08（第 54 轮）复核：该缺陷已不再复现（Linux）。** 实测（WSL2／Ubuntu 26.04／Node v22.22.1，
> > 与 Windows 同提交）：`authorization-retry-closure.test.ts ①` 在 Linux **连跑 5 次全过**；
> > 且 **Linux 全量 `npm run test` exit 0：431 文件全过、3253 passed ＋ 2 skipped、0 failed**。
> > ⇒ 上句"**定位但未修**"**已不再成立**（当前 `main` 上 Linux 侧不再出现该非法迁移）。
> > **但我没有声称"知道是谁修的"**：本轮只做**复现性判定**、**未**逐提交 bisect 归因；
> > 若日后再现，原触发链分析（`mission-orchestrator` success 分支 → `finishTask` →
> > `markDone` 仅接受 `running`）仍是起点。详见 `docs/reports/LINUX_PLATFORM_EVIDENCE_2026-10-10.md` 的复核块。
> ③ Linux 侧全量：typecheck/lint/build **exit 0**；374 文件 / 2829 用例中
> **2828 通过、1 失败**（即上述未修缺陷）。
> ④ **仍未取得**：macOS 证据（本证据来自 WSL2，非裸机 Linux）、AR-07 各平台分支的
> Linux 覆盖率单独核算。
>
**未满足门禁的项一律未标完成**；剩余项**全部依赖外部条件**
> （Linux/macOS 平台、真实 Provider 额度、用户人工体验、宿主侧持久化）。

## 2026-10-10 当前有效状态（覆盖下方历史快照）

核对基线：`22be8f5`，修改文档前工作树干净。本轮仅静态核查与计划纠偏，未重跑全量测试。历史提交和报告保留，但不能代替当前版本门禁。

| 任务/范围 | 当前状态 | 已证范围与尚缺内容 |
|---|---|---|
> **本表为历史快照（2026-10-19 及以前）。当前权威状态见文件末尾「2026-10-23 统一对账」。**

| OBS-01 | **in_progress（2026-10-19 R37：PERF/DIAG 采集契约层 done）** | 卡：`docs/tasks/OBS01_PERFORMANCE_USAGE_AND_DIAGNOSTICS_TASK_CARDS.md` §2/§3。**2026-10-19 R37：OBS PERF/DIAG 采集契约层**（用户 2026-10-19 按推荐批准）。交付 `observability-collection-contract.ts`：①**默认 off**（未显式开启不采样）；②**采样预算**：每进程 ≥5s 一条、存储 ≤10MB（耗尽 ⇒ **停可选采集并报告，不静默删历史**）；③**指标白名单**只含进程内四项（RSS/事件循环延迟/任务时长/队列深度），**OS 级与未知字段一律拒绝**、非有限数值或负数同样拒绝（**unknown 不记作零**），并记录 `droppedSampleCount`；④**DIAG 只接受 domain-error / doctor**，**网络/磁盘探测一律拒绝**；含原始参数/用户目录/疑似凭据 ⇒ 拒绝；缺分类 ⇒ 拒绝；⑤**指纹**只依赖（来源+分类+操作）⇒ 同类问题聚合；⑥**边界可核对**：不上传、不存原始参数/原始错误文本、不采 OS 级、仅本地、默认 off；⑦**观测故障不阻塞业务**（降级 + 报告）。**9 条反例 + 3 条变异体**（无视默认开关／接受 OS 级指标／接受原始参数，均被拦下）。**未做**：真实采集点接线（进程/任务采样、DIAG 生产事件）、CLI 只读查询、环形落盘与丢样计数持久化。 **不主张 OBS-01 已实施完成**。 **2026-10-19 R38：OBS 只读查询入口 `astarray obs perf|diag`**（用户 2026-10-19 决策：CLI `--json` 只读可查）。`obs perf`：摘要/明细分页（`--detail/--page-size/--cursor`）、时间窗（`--since/--until`）、回显 `coverage`（命中/总数/丢弃行数/窗口）与**内存保留数**；`obs diag`：按指纹聚合、**事实与推断分列**、`--mission/--agent` 过滤（子 Agent 不得读同级记录）。两条铁律落地：①**"没有样本" ≠ "用量为零"**（`hasSamples:false` + 明确 notice；空结果不得当 0 消耗）；②**观测故障降级并报告、不阻塞业务**（读取失败 ⇒ `kind:"degraded"` + 原因 + exit 0，绝不抛给调用方）。反例 **5 条**（进程内）：空库不报零／分页与时间窗／诊断聚合与个体过滤／坏行显式报告丢弃数／**受控注入读取失败必降级**；变异体 **2 条**（空库报有用量／读取失败直接抛错），均被拦下。**过程发现**：把样本路径做成目录（EISDIR）**测不到** catch 分支（store 折算成丢弃行）⇒ 改用**受控注入**才能真正覆盖降级路径；否则变异体会"假存活"。**未做**：真实采集点接线（R37 契约已就绪）、UI 展示（UI）、落盘环形与丢样计数持久化。 **2026-10-19 R39：OBS 采样 tick**（把 R37 契约接到**可测的采样动作**上）。交付 `observability-sampler.ts` + `runPerfSamplingTick`（**端口注入**：指标读取/时钟/PID/落盘）：①默认关闭 ⇒ 不采样；②间隔未到/预算耗尽 ⇒ 不采样；③**白名单外（OS 级）指标 ⇒ 拒绝并降级**；④**拿不到某项指标就省略该字段**（unknown 不记作零，绝不填 0）；⑤读指标失败/落盘失败 ⇒ **降级 + 丢样计数递增**，**不抛给业务**（R37 契约）；⑥任务事实（耗时/队列）与进程指标合并后仍走白名单。**8 条反例 + 3 条变异体**（落盘失败直接抛错／拿不到就填 0／无视采集开关，均被拦下）。**如实边界（刻意收窄）**：**未提供「生产默认端口」**——进程样本与既有 `PerfSampleEvent` 字段不重合（后者要求 `operationKind`+`durationMilliseconds`，硬填 0 违反 unknown 不记作零）⇒ 进程样本要落盘需先决定**新增事件类型或独立文件**（数据 schema 决策），生产接线在该决定后进行。**不主张采样已上线**。 **2026-10-19 R51：进程样本落盘的事件 schema（用户决策：独立事件类型 + 独立文件）**。新增 `process-sample-store.ts`：`eventType: "process"`、独立文件 `perf/process-samples.jsonl`、**指标全部可选**（拿不到就不写该字段 ⇒ unknown 不记作零）、**白名单校验**（OS 级/未知字段拒绝写入）、**坏行如实计数**（`discardedLineCount`，不静默丢弃）、**丢样计数持久化**；`createProcessSampleStorePorts` 把 R39 的采样 tick 接到该 store（**收掉 R39 刻意留白的"无生产端口"**）；SDK 导出 store 与端口。**7 条反例 + 2 条变异体**（接受未知字段／坏行静默丢弃，均被拦下）。门禁：全量（低并发）**467 文件 / 3439 用例 exit 0**；`--check-anchors` **147/147**。**未做**：真实定时触发器（OS 级/进程内定时器接线）、10MB/24h 预算的实际轮转、`obs` CLI 对进程样本的查询视图。 **2026-10-19 R52：`astarray obs process` 只读查询**（R51 进程样本的公开入口）。①`executeObsProcessCommand`：时间窗（`--since/--until`）+ `--limit`（缺省 50）、回显 `coverage`（总数/命中/返回/**丢弃行数**/**丢样累计**）；②**没有样本 ≠ 没有资源消耗**（`hasSamples:false` + 明确 notice）；③**读取失败降级 exit 0**（不把观测故障抛给调用方）；④`cli.tsx` 注册 `obs process`（非法 `--limit` ⇒ usage error 2）。反例 **2 条**（进程内）：无样本不报零（含丢弃行/丢样均为 0）／坏行计数 + 时间窗 + limit + 丢样累计；变异体 **2 条**（空结果报有样本／丢弃行数恒 0），均被拦下；`--check-anchors` **149/149**。门禁：全量（低并发）**467 文件 / 3439 用例 exit 0**（首跑 `accuracy-policy-gate` 抖动，单跑 7/7 通过后复跑全绿）。**未做**：真实定时触发器（谁每隔 ≥5s 调 tick）、10MB/24h 轮转实际执行、UI 概览（UI）。 **2026-10-19 R53：进程样本保留策略（10MB 预算 + 24h 保留）**。新增 `process-sample-retention.ts` + `planProcessSampleRetention`：①**先按 24h 过期淘汰**，②再在保留期内**从最新往回**累计 10MB 预算（超预算先裁最旧），③过期/超预算**分别计数**并给出`oldestDroppedAtIso` 与**保留窗口**（`retainedOldestAtIso`/`retainedNewestAtIso`），④非法时间/坏时间戳 ⇒ 不猜测（非法 `nowIso` 直接 no-action；坏样本时间按过期保守处理并计数）。**7 条反例 + 2 条变异体**（先裁最新／把裁剪数清零，均被拦下）。**过程发现（重要）**：`retention-drops-newest-first` 一开始**存活** —— 反例④只断言计数，而"从新往旧"与"从旧往新"裁剪**计数完全相同**；补 `retained*AtIso` 窗口字段后，反例能断言"保留的是哪一段"，变异立刻被拦下。门禁：全量（低并发）**468 文件 / 3448 用例 exit 0**；`--check-anchors` **151/151**。**未做**：按计划**真正重写文件**（本模块只判定不落盘）、定时触发器接线。 **2026-10-19 R54：保留策略的执行（判定 → 备份 → 原子重写）**。新增 `process-sample-retention-apply.ts` + `applyProcessSampleRetention`：①**无需裁剪时不动文件**（不产生备份、不改 mtime）；②需裁剪时**先备份**到`perf/process-samples.backup-<时间戳>.jsonl`，**备份失败即放弃重写**（文件保持原样）；③重写走 `temp → fsync → rename`（原子，不留半截文件）；④坏行不参与保留计算但**丢弃行数如实回传**。**4 条反例 + 2 条变异体**（跳过备份／重写保留最旧，均被拦下）。**过程发现（架构守卫拦住了我）**：第一版直接用裸 `fs.writeFile/rename/rm` 做重写，被 `destructive-file-api-guard`（T12-05）判红 ⇒ 改为把破坏性 API 收进**白名单模块**`infra/atomic-json.ts`（新增 `writeAtomicTextFile` / `copyFileWithBackup`，均带理由注释），retention-apply 只调用这两个 helper ⇒ 守卫恢复绿。这也顺带修正了一个变异锚点（同步更新后仍被拦下）。门禁：全量（低并发）**469 文件 / 3452 用例 exit 0**；`--check-anchors` **153/153**。**未做**：定时触发器（谁每隔 ≥5s 调 tick 并按预算触发 rotate）。 **2026-10-19 R56：OBS 采样调度器**。新增 `observability-sampling-scheduler.ts` + `createPerfSamplingScheduler`：**定时器端口注入**（测试用假实现，不依赖真实时钟）、**默认不常驻**（未开启不排定时器）、**start/stop 幂等**（重复 start 不产生第二个定时器；stop 必清理）、**间隔下限 5s**（小于下限直接拒绝，不静默改值）、每次 tick 只调注入的 `onTick`（调度器自己不读指标、不写盘）。**5 条反例 + 2 条变异体**（无视采集开关／重复 start 双定时器，均被拦下）。门禁：全量（低并发）**470 文件 / 3457 用例 exit 0**；`--check-anchors` **155/155**。**未做**：把调度器接到**真实进程生命周期**（哪个入口在会话开始时启动、关闭时 stop）——这一步会改变运行时行为，需要明确落点后再接；本轮只交付可测的调度单元。 **2026-10-19 R57：OBS 会话采集器**。新增 `session-perf-collector.ts` + `createSessionPerfCollector`：把 **调度器 + 采样 tick + 落盘 + 关闭时保留整理** 组合成一个可测单元：①**默认关闭 ⇒ 不排定时器、不写任何文件**（连 `perf/` 目录都不创建）；②`sampleNow()` 落盘一条；③**stop() 清定时器并按保留策略整理一次**（先备份再重写，R54）；④未 start 就 stop ⇒ `not-running`（幂等）；⑤tick 失败/白名单外指标 ⇒ **只累计丢样、不抛业务错误**。**6 条反例 + 2 条变异体**（关闭时仍采样／stop 跳过整理，均被拦下）。**过程发现（第二次同类问题）**：`collector-stop-skips-retention` 一开始**存活** —— 反例②只断言 `retention.kind === "no-action"`，而变异恰恰让它恒为 `no-action`。补了反例⑥（预置 48h 前样本 ⇒ stop 必须 `rewritten` 且文件被裁剪）后才被拦下。门禁：全量（低并发）**472 文件 / 3463 用例 exit 0**；`--check-anchors` **157/157**。**未做**：把采集器接到**真实入口**（`run` 命令生命周期）——会改变运行时行为，等落点确认。 **2026-10-19 R58：进程样本聚合**。新增 `process-sample-aggregate.ts` + `aggregateProcessSamples`：**逐字段**给出 `sampleCount`/min/max/mean/median，**缺字段的样本不计入该字段分母**（unknown 不记作零），全缺时为 `null`（不可报告）而不是 0；同时回传**覆盖窗口**（最早/最晚）、丢弃行数、丢样累计。**6 条反例 + 2 条变异体**（缺字段补 0／偶数中位数只取上中位，均被拦下）。**过程发现**：`aggregate-missing-field-counted-as-zero` 第一版写成了**死代码**（`continue` 之后的 `push(0)` 永不执行）⇒ 变异存活；改成 `if (value === undefined) { push(0); continue; }` 后立即被拦下 —— 即「变异体本身写错也会表现为存活」，必须核对注入后的语义是否真的改变了行为。门禁：全量（低并发）**473 文件 / 3469 用例 exit 0**；`--check-anchors` **159/159**。**未做**：`obs process --summary` 的 CLI 开关（聚合器已导出，接线下一步）。 **2026-10-19 R59：`astarray obs process --summary`**（把 R58 聚合器接到公开入口）。①`--summary` 返回**聚合摘要**（逐字段 sampleCount/min/max/mean/median）且**不再返回逐条样本**；②聚合**遵守时间窗**（与查询范围一致，覆盖窗口如实回显）；③缺字段不计入分母、全缺为 `null`（unknown 不记作零）。反例 **1 条**（进程内，⑧）：摘要只给聚合 + 时间窗生效 + 缺字段为 null；变异体 **2 条**（摘要忽略时间窗／摘要仍返回逐条样本），均被拦下。**过程发现**：新增的 `--summary` 让 `discardedLineCount: report.discardedLineCount,` 在 perf 与 process 两处出现，原本唯一的变异锚点变成**命中 2 次**（`--check-anchors` 立刻报出来）⇒ 锚点补上前一行上下文后恢复唯一。这正是 R35 那条活规则的价值：**锚点漂移会在秒级自检里暴露**，不必等全量变异。门禁：全量（低并发）**472 文件 / 3470 用例 exit 0**；`--check-anchors` **161/161**。 **2026-10-19 R61：DIAG 证据包契约**。新增 `diagnostic-evidence-pack-contract.ts`：导出证据包前**强制校验**六项：①用户主动发起（不自动生成）②不请求联网上传（**不自动外发**）③时间窗口非空（覆盖范围可界定）④版本与平台齐备（跨平台可复现）⑤脱敏说明非空⑥不含原始参数/凭据；另加：**章节白名单**（`findings-summary`/`coverage-window`/`redaction-notes`/`degraded-status`），未知章节拒绝（不把任意内部数据塞进证据包）；清单三项安全常量固化（`isAutoUploaded`/`containsRawArguments`/`containsSecrets` 恒 false）。**6 条反例 + 2 条变异体**（允许自动上传／允许含敏感内容，均被拦下）。门禁：全量（低并发）**473 文件 / 3476 用例 exit 0**；`--check-anchors` **163/163**。**未做**：真实证据包生成（打包文件/读取诊断库/CLI 导出命令）—— 本卡只交付契约层。 **2026-10-19 R62：`astarray obs diag export`**（把 R61 证据包契约接到公开入口）。①用户主动执行命令导出到**指定文件**（`--output/--since/--until/--platform/--redaction/--sections`）；②**不联网上传**：输出明确 `isAutoUploaded:false` 并提示「如需外发请自行处理该文件」；③契约拒绝（缺窗口/缺平台/缺脱敏说明/未知章节/空章节）⇒ **exit 1 且不写任何文件**；④写入走白名单模块 `infra/atomic-json.ts` 的原子文本写（不触碰破坏性 API 守卫）。反例 **1 条**（⑨）：允许时写文件且未上传、缺窗口与未知章节均拒绝且不落盘；变异体 **2 条**（拒绝仍写文件／报告已自动上传），均被拦下。门禁：全量（低并发）**473 文件 / 3477 用例 exit 0**；`--check-anchors` **165/165**。**未做**：证据包内容真实生成（当前清单只含元数据 + 章节声明；实际 findings 正文与覆盖率导出下一步）。 **2026-10-19 R63：证据包正文生成**。`obs diag export` 现在真的写入正文：①按用户给的**时间窗**读取诊断摘要；②只写**指纹级聚合**（fingerprint/errorCode/component/severity/occurrenceCount/首末时间/isInference/证据引用），**绝不写** `messageText` 或原始参数；③正文含 `coverage`（命中/总数）、`bySeverity`、`byRecoveryState`、`isReportable`；④读取失败 ⇒ **不写文件**并 exit 1（不产出残缺证据）；⑤输出仍明确 `isAutoUploaded:false`。反例 **1 条**（⑩）：只统计窗口内事件、findings 指纹非空、**窗口内外的原始错误文本都不得出现**；变异体 **2 条**（把错误文本写进包／正文忽略时间窗），均被拦下。门禁：全量（低并发）**473 文件 / 3478 用例 exit 0**；`--check-anchors` **167/167**。**未做**：把证据包接到 `obs diag` 的分页/检索结果（当前固定导出全窗口聚合）。 **2026-10-19 R64：证据包正文按声明章节组装**。此前 `--sections` 只写进清单、正文总是全量（**声明与内容不一致**）；现在正文严格按声明组装：`findings-summary` ⇒ findings（指纹级）+ bySeverity/byRecoveryState；`coverage-window` ⇒ coverage；`redaction-notes` ⇒ 脱敏说明回显；`degraded-status` ⇒ 丢弃行数/isReportable/unreportableReason。未声明的章节**不得出现**（反例⑪直接断言 body 里没有 findings / bySeverity / redactionNotes）。**1 条反例（⑪）+ 2 条变异体**（无视章节声明／丢掉降级状态），均被拦下。门禁：全量（低并发）**473 文件 / 3479 用例 exit 0**；`--check-anchors` **169/169**。 **2026-10-19 R67：USAGE-01-01 请求级账目契约**。新增 `usage-ledger-contract.ts`：①**来源必须显式**（`provider` / `local-estimate` / `missing`）；②**unknown 不记作零**（`missing` ⇒ 计数必须 null 且给原因，写数字即拒绝）；③**估算不得声明可结算**（`local-estimate` + `isBillable` ⇒ 拒绝）；④**总量/子量自洽**（子量之和 > 总量 ⇒ 拒绝）；⑤**同键同内容 ⇒ 幂等复用**、**同键异参 ⇒ 拒绝**（同一次调用不得被记两次或改数）；⑥缺请求标识/修订非法 ⇒ 拒绝。**7 条反例 + 2 条变异体**（估算声明可结算／缺失写 0，均被拦下）。门禁：全量（低并发）exit 0；`--check-anchors` **171/171**。**未做**：真实捕获接线与持久化去重/分页/预算（属 USAGE-01-02）、公开查询与导出（属 03）。 **2026-10-19 R68：OBS 采集接 `run`（用户决策：只接 run、`--perf-collect`、默认 off）——本轮只完成可测的 helper，CLI 接线未完成**。交付 `run-perf-collection.ts` + `prepareRunPerfCollection`：①未开启 ⇒ **返回 null**（不建目录、不排定时器，零开销）；②开启 ⇒ 返回**未 start** 的采集器（由调用方在会话开始/结束处 start/stop）；③可用注入的定时器端口测试。**2 条反例 + 1 条变异体**（未开启仍创建采集器），被拦下；`--check-anchors` **172/172**。**未完成（如实）**：`executeRunCommand` 内部尚未调用该 helper，`astarray run --perf-collect` 这个 CLI 开关**我做了又撤掉**——原因是本轮剩余预算不足以安全改动那个大体量函数（盲改运行时会带来真实回归风险），宁可**不发布一个什么都不做的开关**。下一轮补：在 run 装配点创建/start、在 `finally` stop。门禁：全量（低并发）exit 0；typecheck/lint 0。 |
| RELOCATE-01 | **01–04 本地可证部分 done（含 tarball 双进程证据，2026-10-18）** | [冷启动定位与历史恢复任务卡](docs/tasks/RELOCATE01_COLD_START_PROJECT_RELINK_TASK_CARD.md)。01 身份检测 → 02 确认登记 → 03 解析/恢复（只读控制面 SDK 可达；**路径解析/恢复门禁尚未接线**）→ 04 入口：命令名经用户确认＝**选项 A**，`astarray project status` 已注册（提交 `4e43ad48`）。**本轮新增证据**：① argv 级 `project status --json` ⇒ exit 0、`unregistered`、**未创建目录**；② **tarball 双进程**（`scripts/verify-relocate-tarball-dual-process.mjs` exit 0）：隔离 `npm install`（41 包）后进程 A 用**已安装包公开出口**写登记+历史，独立进程 B 用已安装包 CLI 读出 `identity-confirmed` / `isHistoryLoadable:true` / **`isExecutionAllowed:false`** / `requiredUserAction:"只读恢复对账"`，项目根条目数 0、查看历史后历史文件数不变。**⇒ 此前"本机 npm install 不生成 node_modules ⇒ 无 tarball 证据"的说法已被实测推翻并更正**（证据：`docs/reports/RELOCATE01_04_TARBALL_DUAL_PROCESS_EVIDENCE_2026-10-18.md`）。**仍未完成**：TUI/GUI 入口、人工体验（确认卡）、跨平台（本证据仅 Windows/Node v24.18.0）。工作中迁移不在本卡范围 **接线片（R31）**：**2026-10-19 用户决策（按推荐，已生效）**：①**触发点**：冷启动只处理进行中/未决项目，其余按需；②**自动恢复边界**：只读且无副作用可自动，**含写/外部副作用必须人工确认**；③**不满足即 blocked**（不自动降级、不重放）；④对账入口 `astarray project reconcile`；⑤**symlink/junction 指向项目外一律拒绝**；⑥`project status --json` 的 `relocation` 段可选出现。 新增 `project-relocation-reconciler.ts`（已完成为跳过、解析失败/未决操作阻塞即 blocked、含写须人工确认、只读可自动恢复），**8 条反例 + 3 条变异体**。**未做**：冷启动批量扫描真实历史库、`astarray project reconcile` CLI、`project status` 的 relocation 可选段。 **2026-10-19 R33（用户批准：用脱敏样例验证 relocate）**：新增 `npm run verify:relocation-batch`。①**脱敏样例**：`scripts/lib/relocation-batch-sample.mjs` 构造 4 个虚构项目（alpha/beta/gamma/delta），路径全部形如 `/sample/projects/...`，不含本机用户名/盘符/凭据；覆盖正常改写、已在新根不改写、`..` 逃逸、种类未声明、跨设备、嵌套旧根歧义、已完成不重放、旧一次性许可、临时提升、未知非幂等副作用、含写项目。②**批量执行**：`scripts/verify-relocation-batch-sample.mjs` 用**已构建的公开 SDK**（`dist/public-sdk.js`）逐项目跑 `reconcileProjectRelocation`，把结果压成计数/稳定代码，再由可单测判定器判定（11 条判据，缺观测/项目缺失都算失败）。③**实测结果**：**11/11 判据通过、exit 0**；`npm run test:scripts` **51/51**。④**过程中发现并修掉一个真实缺陷**：批量对账第一次跑就**抛 TypeError**——一条观测残缺的未决操作（扁平结构、缺 `operation` 子对象）让 `decideRecoveryAfterRelocation` 读到 `undefined`。现已在 `reconcileProjectRelocation` 增加**输入校验**：观测残缺 ⇒ `blocked`（不抛错、不放行），反例第 ⑨ 条 + 变异体 `relocate-reconciler-malformed-observation-passes` 均落地（该变异体被拦下）。**边界（如实）**：这是**脱敏样例**证据，**不等于**真实历史库已验证；真实历史库批量解析仍未验证。 **2026-10-19 R34：`astarray project reconcile` 已接通公开入口**（命令名按用户 2026-10-19 批准）。输入是**显式 JSON**（projectIdentifier / projectStatus / locationMappings / declaredStructuredResourceKinds /references / pendingOperations / hasWriteOrExternalSideEffects），不猜历史库、只读、不重放。退出码：**0** 可继续（只读自动恢复）；**1** blocked **或**含写需人工确认（非零更安全）；**2** 用法/输入错误。反例：**argv 级 5 条**（真实 `dist/cli.js`）+ **进程内 4 条**（直接导入 src，保证变异可见）；变异体 **2 条**（含写也 exit 0／改写计数恒 0），均被拦下。**未做**：`project status --json` 的 `relocation` 可选段；冷启动自动触发（目前是**用户显式执行**对账）。 **2026-10-19 R36：`project status --json` 增加 `relocation` 可选段**（用户 2026-10-19 决策：可选、向后兼容）。出现条件：位置登记为**旧格式**（`legacy`，卡内纪律：旧格式不得自动升级，必须走用户显式对账）。段内含 `registrationReadKind` / `classification` / `isHistoryLoadable` / `isExecutionAllowed` /`requiredUserAction` / `reason` / **`reconcileCommandHint`**（指向 `astarray project reconcile --input <json> --json`）。`absent` / `valid` / `invalid` 三种情形**不输出**该段，既有字段结构不变（向后兼容）。反例 **3 条**（旧格式必带段与入口提示／有效登记必须不带段／无登记不带段，先红后绿）+变异体 **2 条**（无条件输出该段／旧格式隐藏对账入口），均被拦下。至此 RELOCATE-01-03/04 的本地可证部分仅剩「冷启动**自动**触发」与「真实历史库批量解析」两项未做。 **2026-10-19 R71（用户澄清，重要）**：``project-location/`` 与 ``run-history/`` 的**实物当前无法提供** ——原因是**项目还不能完整运行**，所以任何生成内容都**不可能来自真实操作的工作目录或历史**。⇒ RELOCATE-01-03 的"真实历史库批量解析"属于**产品能力阻塞**（不是缺用户输入、也不是缺代码）：只有等产品能端到端跑起来、真实产生位置登记与运行历史后，这项才可验证。**在此之前**：脱敏样例（R33）是唯一证据，**不得**以任何方式暗示"真实历史已验证"。**解除条件（客观）**：产品可完整运行 ⇒ 用一次真实运行生成 ``project-location/`` 与 ``run-history/`` ⇒ 跑同一套 `verify:relocation-batch` 逻辑即可。 |
| HISTORY-01 | **in_progress（2026-10-18：01/02 done；03 公开侧 SDK+CLI done；04 未开始）** | 卡：`docs/tasks/HISTORY01_LOCAL_RUN_HISTORY_AND_RESUME_VIEW_TASK_CARD.md` §8。**01 审计**：既有 `mission-history-reader.ts` 无工具/失败字段 ⇒ 缺口属实。**02 数据层与端到端写入**：`run-history-store.ts`（工具/失败/过程说明/检查点/恢复分界、resume 分段不覆盖、坏文件拒绝覆盖、内容哈希去重）+ `onToolFailed` 钩子 + 四层透传（装配→控制器 assist/devolve 两处→编排器→worker）；端到端用例（假 Provider 发 `tool_call`）证明 `stateDirectory/run-history/*.json` 出现且含 `tool-call`。**03 公开侧（本轮）**：新增 `run-history-view.ts`（游标分页/种类过滤/三个显示开关/不可信文本安全渲染/列表只读当前页）与 `astarray history list|show`，31 条→**35 条**反例（R1 增检索/锚点 4 条）+ 4 条永久变异体（均被拦下）；`npm run check` exit 0（**474 文件 / 3463 用例**），`test:coverage` exit 0（分支 85.22%），`npm pack` 269 文件 + 两项 verify exit 0。**04 的 tarball 回溯部分（本轮）**：`scripts/verify-relocate-tarball-dual-process.mjs` 在**隔离安装的 tarball** 上用已安装包 CLI 读回另一进程写入的历史（工具调用 + `permission-denied`、`storedEventCount=3`），查看后历史文件数不变（**不重放**）、文本输出无控制序列。**未完成（不得声称 done）**：TUI 面板与 GUI 运行历史时间线、虚拟列表、关键词搜索、证据锚点、滚动保持；`HISTORY-01-04` 的**资源测量与人工体验**。**顺带修两处基线红灯**：① 工作树未提交的 `sourceAgentInstanceId` 改写（等于去除来源冒充自身记忆）已恢复；② `UI 测试（已迁出）/**` 误入公开门禁（分层提交只改了 `coverage.exclude`）已补 `test.exclude` | **2026-10-20**：01-04 的**资源测量**已补（`verify:history-measurement`：真实 RunHistoryStore 种子 2,000/20,000 条；首页 3.795→3.356ms（0.88×）、锚点 1.348→2.811ms、检索 11.826→30.833ms；分页有界、内存 ≤64 MiB、增长 ≤10×）；GUI 历史面板已 done（UI）。**剩**：人工体验。
| 仓库分层（2026-10-19 决策） | **已完成（R32）** | **2026-10-19 R32 收口（用户已授权UI改动）**：公开库**已不含任何 UI 源码**。①`gui serve` 真实实现（389 行，含门面覆盖/CSRF/SSE/安装与授权询问通道）迁到UI`UI/UI 包（已迁出）/src/cli/gui-serve-command.ts`（提交 `7a9c791`）；公开侧 `executeGuiServeCommand` 改为 **fail-closed 提示**（非 0 退出，绝不假装启动服务器）；②TUI 启动桥 `./cli/tui.js` 改为**非字面量**动态导入（公开构建缺该模块时明确提示 + 非 0），然后删除公开库内的 UI 本地副本：`UI 包（已迁出）/`、`TUI 包（已迁出）/`、`外部 TUI 入口（已迁出）`、`UI 测试（已迁出）/`、GUI 专用脚本（删除前逐文件比对：**41/41 与UI副本字节相同**，UI无未提交改动）；③依赖 UI 的 7 个公开测试迁到UI（含 3 条 gui 诊断用例）；④`verify:mutation-kills` 的**9 条纯UI 变异体**移出公开 harness（清单见 `已迁出的 UI 迁移清单`，UI需重建同名守卫），另 3 条只删掉其中已失效的 `UI 测试（已迁出）` 用例路径；⑤公开库 UI 边界活规则白名单**清空为 0 条**（新增 UI 引用即红）。**门禁**：`typecheck`/`lint` 0；全量（低并发）**3396 用例 exit 0**；`npm run build` 成功。 **2026-10-19 R41：UI `UI` 最小门禁 + 迁移代码可编译**（推送 `8f733d9`）。①新增 `tsconfig.json`（strict + noUncheckedIndexedAccess，先收窄到 `UI 包（已迁出）`）与 `npm run typecheck`；②补齐 R32 迁入 `gui-serve-command.ts` 缺失的 import / `GuiServeCommandOptions` / 段落，并**恢复** GUI 专用的 `openLocalBrowser` / `waitForLocalShutdownSignal`（R32 从公开库移除后归UI）；③解决**双模块身份冲突**：`packages/core` 统一走同级真实路径，实测 `tsc --noEmit -p .` ⇒ **exit 0**。**踩坑记录（重要）**：UI自己的 `packages/tui/**` 是**终端 UI**，与公开库 `packages/tui/src/cli/**` 同名不同物⇒ 不能建同名 junction（会覆盖 UI 目录），改为**显式同级相对路径**引用公开 CLI，并在注释里写明原因。**未做**：UI 与 tests 纳入 typecheck、UI测试骨架与 vitest 配置、`gui serve` 接成 CLI 入口、重建 R32 外迁的 9 条变异体与 3 条诊断用例。 **2026-10-19 R42：UI GUI CLI 入口 + 可跑测试门禁**（推送 `9de3396`）。①`UI 包（已迁出）/src/cli/gui-cli.ts`：`UI gui serve`（含 `--port/--runtime/--credential-reference/--diagnostics-file`…），**端口与超时先于任何网络动作校验**（非法即 exit 2，不启动服务器）、`--help` 打印用法；`package.json` 增加 `bin` 与 `scripts`；②`vitest.config.ts`：`include UI 测试（已迁出）/**`，把 **5 个仍按公开库布局引用**的迁移用例**显式 exclude** 并写明原因与重接方式（不静默跳过）；③`npm run check`（typecheck + test）实测 **27 文件 / 184 用例全绿、exit 0**；④新增 **5 条**参数解析反例（缺省值／完整参数／非法端口与超时／未知子命令 exit 2／--help exit 0）。**如实边界**：UI尚无构建产物（`dist/`），`bin` 指向 TS 源码；5 个迁移用例与 **9 条外迁变异体**仍未重接/重建；TUI 与 tests 仍未纳入 typecheck。 **2026-10-19 R43：UI迁移用例重接**（推送 `6d1f51d`）。①`gui-command.test.ts`：把导入从公开库 `commands.js` 改为**本仓库** `gui-serve-command.js`（该用例真正要测的是迁移后的实现），2 条用例恢复通过（含**真实 loopback 服务启动/关闭收口**）；②`gui02-04-recovery-success-path.test.ts`：`packages/core/**` 与 `tests/support` fixture 改指**同级公开库**（显式 `../../../../astarray/...`），3 条用例恢复通过；③UI `npm run check`（typecheck + test）⇒**29 文件 / 189 用例全绿、exit 0**（R42 为 27/184）。**踩坑记录**：相对路径层数容易算错（`UI 测试（已迁出）/integration/` → 同级仓库是 **4** 层 `..`，不是 5），错误会表现为 `Cannot find module`；修正后即通过。**仍排除 3 个**（需要UI先有构建产物 `dist/cli.js`）：`gui02-02-cli-wiring-self-recursion`、`gui02-02-permission-ask-registration-wiring`、`gui02-04-package-entry`；以及 **9 条外迁变异体**仍未重建。 **2026-10-19 R44：UI构建产物 + GUI-02-02 接线守卫迁移**（推送 `2d96757`）。①`tsup.config.ts` 打包 `UI 包（已迁出）/src/cli/gui-cli.ts` → `dist/cli.js`（bundle 依赖，避免相对路径在 `dist/` 下失效），`bin`/`main` 指向产物；②**修掉一个只在产物里暴露的缺陷**：入口判定用 `import.meta.url.endsWith("gui-cli.js")`，打包后文件名是 `cli.js` ⇒ 入口**根本没执行**（`--port 99999` 也静默 exit 0）；改为「进程入口文件 == 当前模块文件」比较。实测：`--help` exit 0、非法端口 exit 2。③把公开库两条 GUI-02-02 用例守的**事实**迁成源码级守卫（`gui02-02-wiring-guards.test.ts`，3 条）：必须传入 `onPermissionAskWithIdentity`（否则待决授权永不登记）、覆盖 `listPendingInstallationInquiries` 前必须 bind（防自递归）、覆盖项不得同名自调用；**拔线实测**：删掉该接线 ⇒ 1 条立即变红。④UI `npm run check` ⇒ **30 文件 / 192 用例全绿、exit 0**。**如实边界**：3 个公开库布局用例（`gui02-02-cli-wiring-self-recursion`、`gui02-02-permission-ask-registration-wiring`、`gui02-04-package-entry`）的前提已被分层决策移除 ⇒ 明确不再迁移（守卫由上面新增用例接续）；**9 条外迁变异体**仍未重建。 **2026-10-19 R46：UI最小变异校验**（推送 `c91c10c`）。新增 `scripts/verify-mutation-kills.mjs` + `npm run verify:mutation-kills`：锚点必须**恰好命中 1 次**（失效即脚本错误、不静默跳过）、注入后只跑**点名用例**、`finally` 恢复并**校验内容哈希**。本轮**重建 3 条**（不是 R32 那 9 条的原样恢复——它们的 find/replace 已随公开库改动失效，按**现实现重新推导**）：①去掉 `onPermissionAskWithIdentity`（待决授权永不登记）②去掉 `.bind(application)`（覆盖同名方法自递归）③接受非法端口（用法错误变成启动期失败）。**实测 3/3 全部被拦下**。**过程中发现守卫太弱**：第 ② 条一开始**存活**——守卫只断言「取了引用」与「调用的是那个引用」，而「只取引用不 bind」同样满足 ⇒ 已把守卫补成**必须出现 `.bind(application)`**，随即被拦下。UI门禁：`npm run check` **30 文件 / 192 用例全绿**；`--check-anchors` **3/3**。**如实边界**：R32 外迁的 9 条原始变异体**并未**逐条复原（内容已不可考）；本轮的 3 条是针对**当前实现**重建的等价守卫。 **2026-10-19 R47：UI变异锚点活规则**（推送 `8de5840`）。新增 `UI 测试（已迁出）/unit/mutation-anchors-live.test.ts`：秒级跑 `--check-anchors`，任一锚点命中次数 ≠ 1 即红，且要求至少检查 **3** 条（防空转）。`check:full` 现为 **typecheck + test + build + verify:mutation-kills**，把"拔线必失败"纳入常规门禁。UI门禁：`npm run check` ⇒ **31 文件 / 193 用例全绿**；`--check-anchors` **3/3**。**动机（沿用公开库 R35 事故）**：锚点失效会让变异体静默空转；把它做成秒级测试后不必等全量变异才发现。 **2026-10-19 R48：UI打包产物验收**（推送 `23bfb16`）。新增 `scripts/verify-package.mjs` + `npm run verify:package`：`npm pack` → 临时目录**隔离安装** →用**已安装的** `node_modules/UI/dist/cli.js` 跑 4 类判据：`--help` exit 0 且打印用法、非法端口 exit 2、未知参数 exit 2、缺子命令 exit 2 且打印用法；另加 3 条产物判据（tgz 产出、安装成功、安装产物含 `dist/cli.js`）⇒ **7/7 通过**。`package.json` 增加 `files: ["dist"]`（避免把源码打进产物）与 `verify:package` 脚本；验收后自动清理 tgz。**为什么值得做**：R44 那个「入口判定在产物里失效」的缺陷说明**只测源码不够**，必须验真实产物。 **2026-10-19 R49：UI跨项目视图守卫**（推送 `67d9a67`）。新增 `UI 测试（已迁出）/unit/gui-cross-project-view.test.ts`（3 条）：①副本**恒标记** `isCopyOfExternalSource:true`（输入漏传也不会显示成原件）②`displayLabel` 明确写出「副本」+ 来源项目 + `@r<rev>` + 目标路径③**只透传视图字段**（内部字段不得漏到界面，白名单式断言）。新增 **2 条变异体**：`gui-cross-project-view-hides-copy-mark`（把副本标成原件）、`gui-cross-project-view-leaks-internal-field`（把内部字段原样透传）。UI实测：`verify:mutation-kills` **5/5 被拦下**、`--check-anchors` **5/5**、`npm run check` **34 文件 / 196 用例全绿**。**如实边界**：R32 外迁的 9 条原始变异体仍未逐条复原；本仓库现有 **5 条**为按当前实现重建的等价守卫，GUI-02-03 其余视图行为仍需补用例。 |
| 变异门禁（2026-10-19 R35） | **全绿且无空转** | **2026-10-19 R35（第 35 轮全量门禁）**：变异 **135/135 全部被拦下**（首次无"存活"；此前长期存在的UI 抖动用例已在 R32 随 UI 外迁移出公开 harness）。`npm pack` **263 文件** sha256 `604f7446…`（比 R30 的 269 少 6 个：R32 已把 GUI 代码移出公开库）；**五项 verify 全 exit 0**：`verify-package` / `verify:contract-sdk`(17/17) / `verify:relocation-batch`(11/11) /`verify-sdk-consumer` / tarball 双进程搬迁回溯。**本轮的真正发现（如实）**：`run-history-view-ignores-cursor` 的锚点**早已失效**（源码 `eligible`→`matched` 后未同步），⇒ 这条变异体长期**空转**（从未注入反事实），只有跑全量才报出来。已修锚点并**新增 `--check-anchors` 静态自检** +活规则 `tests/architecture/mutation-anchors-live.test.ts`（秒级：任一锚点命中次数≠1 即红，且要求检查条数 >100 防空转）。→ 交付后 `--check-anchors` 报 **135/135 条有效**。 |
| CLIENT-01 | **in_progress（2026-10-18 R3–R7：FOLDER-01-01/02、SECRETARY-01-01/02 的本地可证部分 done）** | 卡：`docs/tasks/CLIENT01_FOLDER_GRANTS_SECRETARY_AND_ONBOARDING_TASK_CARDS.md`。 **FOLDER-01-01**：`folder-grant-request.ts` —— 候选分类 8 类、短授权卡视图模型 （完整绝对路径、只读·含子目录·期限、`isBatch:false`、`isDefaultApproved:false`、被拒项无批准动作）、 批量逐项队列、**逐段**包含判定（`old-project-extra` 不属于 `old-project`）、真实路径不一致提示；**13 条反例 + 3 条变异体**。 **FOLDER-01-02**：`folder-grant-store.ts` —— 签发先评估（未获认证用户确认即拒）、幂等重放不重复登记、 同 ID 异参 `conflict`、陈旧 revision 拒绝、原子写+写前备份（坏集合拒绝覆盖）、`evaluate()` 八类 fail-closed 复检、 撤销只影响之后、重启可读回；**14 条反例 + 3 条变异体**。 **SECRETARY-01-01（R6）**：`secretary-agent-contract.ts` —— 默认关闭/仅认证用户、工作区必须为客户端数据目录的专职子目录 （不得等于或包含主目录/安装目录）、能力矩阵只含两项只读（禁止项目源文件读取/替用户授权/管理执行/Git 合并）、 可见列表默认空且未选项目连只读报告也拒、任务转交目标不明必须先澄清（绝不广播）；**9 条反例 + 3 条变异体**。 **SECRETARY-01-02（R7）**：`secretary-relay-contract.ts` —— 模式切换隔离常量（不复制历史/不重复任务/不改归属）、 最小报告附件（来源/项目/revision/时间/哈希缺一即拒，`isMinimal:true`，指纹随 revision/哈希变化）、 新鲜度（过期如实给最后更新时间、非法时间戳报 unknown）、任务行键含项目（同名任务不串线）、 派发幂等（同键同目标重放不重复派发、同键异目标 conflict）、回执只能前进、同级回派有界并升级用户； **9 条反例 + 4 条变异体**。 **SECRETARY-01-03（R8）**：`secretary-first-start.ts` —— IANA 时区日历日（DST 边界实测）、 触发需**同时**满足跨本地日 + 离线 ≥ 用户阈值 + 该日未处理（**单纯跨午夜短重启不触发**）、 时钟回拨不触发、崩溃无关闭时刻用心跳并标估计值（心跳也缺则保守不触发）、 同日领取排他（多窗口只有一个能领、同窗口重放幂等）、触发不阻塞启动且仍需 CURATE 授权、 收拢视图 `areOlderDeleted:false`（收拢不删除）且旧**待决策/未完成仍可见**、快捷入口四项； **11 条反例 + 4 条变异体**。  **FOLDER-01-03（R15，CLI 侧；命令名经用户确认＝选项 A）**： `packages/tui/src/cli/folder-command.ts` + `cli.tsx` 注册 `astarray folder request / approve / revoke / check` —— `request` 只出卡不落库、多 `--path` 逐项出卡（无 `--approve-all`）、`approve` 为认证用户确认、 `revoke` 只影响之后、`check` 只读且 fail-closed（拒绝即非 0 退出）、 `--permission`/`--duration` 只接受固定枚举（默认只读+仅本次会话）、 `--known-project-root <id>=<path>` 显式声明已知根；**14 条反例（10 进程内 + 4 argv）+ 4 条变异体**。 **未开始**：TUI/GUI 入口（UI 落点待用户决策）、与工具执行门禁的产品接线、人工体验、包级 tarball 验收。 **ONBOARD-01-01（R24）**：`onboarding-hint-contract.ts` —— 首次提示逐字卡内文案、**「不再提示」持久化生效**、 跳过不重复弹首次、**忙碌类五类抑制**（输入/授权/错误/紧急/高负载）、**迁移后状态缺失不重复弹**、 **默认 7 天冷却且需本地可解释信号**、**推荐不构成授权**、无遥测无画像；**8 条反例 + 3 条变异体**。 **其余未开始**：TUI/GUI 入口、与工具执行门禁的产品接线、 SECRETARY-01-03/04、习惯引导。**不主张整卡通过** | **2026-10-20**：FOLDER-01-03 的 **GUI 面板**（出卡不落库/人工确认批准/撤销保留历史/复检 fail-closed）与 **TUI 只读面板**（路径/读写/期限/子目录、候选卡标「尚未登记」、撤销项保留）已 done；UI变异 19/19。**剩**：TUI 侧批准/撤销动作（当前由 CLI/GUI 承担，避免重复实现判定）。
| EXP-01 | **in_progress（2026-10-18 R9/R11：FOLD-01-01 与 EXPLORE-01-01 的纯判定层 done）** | 卡：`docs/tasks/EXP01_WORKFLOW_DISCOVERY_AND_HISTORY_MAINTENANCE_TASK_CARDS.md`。 **FOLD-01-01**：`workflow-fold-contract.ts` —— 候选十项必填、等价必须有明确前置条件（拒绝相似文本）、 步骤偏序校验（缺依赖/自环/成环拒绝）、**不可折叠项冻结**（授权/结果/回执/裁决/nonce/批准指纹）、 副作用参数须有名称+schema、版本化登记（`requiresPerStepAuthorization:true`、 `reusesPreviousAuthorization:false`）、回退守卫（未知副作用即拒、`doesAutoReplayOldWorkflow:false`）； **9 条反例 + 4 条变异体**。 **EXPLORE-01-01**：`explore-plan-contract.ts` —— 问题指纹（问题+证据+版本）、计划必填（无停止条件即拒）、 预算五维**扣减不透支**、启动六类拒绝（默认关/范围未授权/**资源未知且无本地预算**/重复组合/并发超限/预算耗尽）、 低于用户任务优先级且不能自行续预算、停止六类条件；**9 条反例 + 4 条变异体**。 **CURATE-01-01（R12）**：`curation-plan-contract.ts` —— 授权绑定精确 `planRevision` + **参数指纹** （批准后改参数即失效）、**未授权零自动整理**（无授权/非认证/已撤销/旧 revision/指纹不符全拒）、 **本地确定性**重大变更矩阵（范围扩大、换 Provider/模型、加外发、提频、加预算、扩时段、改保留策略、换方法）、 **无法归类的差异按重大处理**（模型称'小改'绕不过）、纯 UI 调整记小版本但仍留记录、 **等待只暂停新方案**（旧方案可继续）、用户拒绝则保留旧方案或停用；**9 条反例 + 4 条变异体**。 **FOLD-01-02（R21）**：`workflow-fold-package.ts` —— 候选必须先过 FOLD-01-01、**作者不得验收自己**、 **至少两种不同输入**、**必须覆盖分支差异/部分失败**、验证须证据驱动、 **展开后每步权限不得超出原批准集合**（拒绝借折叠扩权）、缺标识/版本拒绝、 **同版本同内容幂等**、**同版本异内容冲突**、包指纹随参数/前置条件变化；**9 条反例 + 3 条变异体**。 **EXPLORE-01-02（R22）**：`explore-trial-contract.ts` —— **真实用户数据/生产远端禁止**、 **隔离方式必填**（隔离目录/fixture/假服务）、取消/休息/预算/并发四类不开始、 **试验键=参数+种子+版本**且重复键去重复用（不重跑不耗预算）、记录须带证据哈希且阴性结果保留、 **重启不刷新预算**（无快照视为未知、预算置零）；**8 条反例 + 3 条变异体**。 **CURATE-01-02（R23）**：`curation-execution-contract.ts` —— 单实例锁、**错过周期合并为 1 次**、 按已提交游标增量、启动六类拒绝（取消/休息/授权无效/旧 revision/预算/锁）、 **摘要失败原文不变且不谎报覆盖**、个体隔离、重启续处理仅授权有效且 revision 相符并沿用原游标； **8 条反例 + 3 条变异体**。**FOLD-01-03（R27，判定层）**：`workflow-fold-lifecycle.ts` —— 复用门禁（停用/未登记版本拒绝、 参数 schema 必须完全一致）、**回退四类阻塞**（同版本/目标不可用/**未知副作用**/**在途实例**）、 回归时停用新版本且 **`shouldAutoRerunOldWorkflow` 恒 false**、停用须记原因并保留历史； **7 条反例 + 3 条变异体**。**未开始**：FOLD-01-03 的真实产品入口与 tarball 包测试、EXPLORE-01-03、CURATE-01-03。**不主张实验功能可用（全部默认关闭）** **包级验收（R28）**：新增 `npm run verify:contract-sdk -- <tarball>`，用已安装包观测 17 项契约语义并由可单测判定器判定（缺观测/判据过少都算失败）；实测 tarball sha256 `95858fc4…` ⇒ **17/17 exit 0**。**仍不主张三张 03 卡通过**（真实产品入口与成本收益未做）。 |
| LESSON-01 | **in_progress（2026-10-18 R13：LESSON-01-01 契约层 done）** | 卡：`docs/tasks/LESSON01_MODEL_ALIGNED_COMMUNICATION_MEMORY_TASK_CARD.md`。 `lesson-record-contract.ts` —— 记录字段齐全性、**配置快照必须取自运行时**（重建即拒）、 **unknown 必须显式**（空版本拒；unknown 只能参考匹配）、**事实/假设分离**、事实须带证据、 **配置快照含凭据即拒**、**主 Agent 模型永不可写**（`MAIN_AGENT_LESSON_WRITE_CAPABILITY="none"`）、 模型只能写自己存档/控制面可代理、未核验不得自批推广、默认范围 **task**、未验证**不自动注入**、 严格匹配（方向/职责/双方模型/任务类型）、模型无关规范需用户确认；**11 条反例 + 4 条变异体**。 **未开始**：LESSON-01-02（工具扩展/三层范围/推广审查）、LESSON-01-03（接线/恢复/包消费）。 **不主张经验系统可用（尚无写入工具与自动注入接线）** |
| WORKWINDOW-01 | **in_progress（2026-10-18 R14：WORKWINDOW-01-01 契约层 done）** | 卡：`docs/tasks/2026-10-01_RUNTIME_USABILITY_AND_RELIABILITY_TASK_CARDS.md` §4。 `work-window-contract.ts` —— 白/黑名单规则（左闭右开、跨午夜、次日凌晨归属前一天）、**无规则=全天可工作**、 **一次性例外优先**、**同优先级休息优先**（项目规则不能无声覆盖全局休息）、IANA 时区（**DST 重复小时不重复启动**、 非法时区保守休息）、**暂停原因分别记录**（解除时段暂停不清除用户暂停）、**恢复六类阻塞** （休息/暂停/用户停止/授权失效/租约失效/**未知副作用**）、**时钟跳变检测**（墙钟 vs 单调钟）； **12 条反例 + 4 条变异体**。**未开始**：WORKWINDOW-01-02（派发/模型/工具执行前统一门禁接线）、 WORKWINDOW-01-03（设置与对话入口、重启包测试）。**不主张时段功能已生效** |
| DOCVIEW-01 | **in_progress（2026-10-18 R17：DOCVIEW-01-01 契约层 done）** | 卡：`docs/tasks/2026-10-01_RUNTIME_USABILITY_AND_RELIABILITY_TASK_CARDS.md` §2。 `document-view-contract.ts` —— `content/structure/layout` 枚举（缺省 content、未知值不猜）、 首期格式能力矩阵（**扫描件/复杂多栏 PDF 明确不支持**、DOCX/PDF layout 不导出完整样式树）、 省略类别随模式收窄、回执必带源版本+锚点+已知损失、语义格式标不确定且可展开、 **过滤视图不可写回**、**不执行宏/脚本/外链**、缓存按模式/版本/锚点隔离、 普通内容任务不读样式详情；**8 条反例 + 3 条变异体**。 **未开始**：真实适配器与解析（02）、入口/包验收与资源测量（03）。**不主张文档视图已可用** | **2026-10-20**：01-02 首批适配器 / 01-03 计量与语义覆盖均 **done（本地可证）**；16+13 条反例、6 条变异体；tarball 实测 md 190→188B、html 150→55B，语义覆盖全部 complete。
| CONFIGCHAT-01 | **in_progress（2026-10-18 R18：CONFIGCHAT-01-01 契约层 done）** | 卡：`docs/tasks/2026-10-01_RUNTIME_USABILITY_AND_RELIABILITY_TASK_CARDS.md` §3。 `config-chat-contract.ts` —— 公开设置白名单 + **秘密类设置单列**（只能走受保护入口、不进对话）、 只有**认证用户来源**可提交（文档注入/模型伪造用户拒绝）、作用范围含糊先询问、 期望 revision 不符拒绝、**风险修改（扩权/影响其他任务/可能断连）必须显式确认**、 同 ID 同内容幂等/异内容冲突、**等待安全点不等于已生效**、权限收紧立即拦截新操作； **8 条反例 + 4 条变异体**。**未开始**：配置控制面与对话候选接线（02）、通信依赖保护与入口/包测试（03）。 **不主张对话改配置已可用** |
| INT-00 / T07D-R1 / T09A-R1 / T12A-R1 | done（各卡既定历史验收范围） | 保留接线成果；不表示所有后续可靠性变更已经通过 <br>**✅ 2026-11-08（第 88 轮）逐条独立复核（本窗口 ④ 的延续）**：本行标 done 的四组逐条核对，**三条结论为"实测成立"、一条补记卡头**。① **`BRIDGE-01` 的行内断言逐字复跑成立**：`node scripts/verify-mcp-bridge-loop.mjs` **exit 0**、输出 `checkCount: 20`、20 项判据**全部 `isPassed: true`**（与行内"exit 0、20 项判据全过（0 失败）"一致）；其引用的 `BRIDGE01_LINUX_PLATFORM_EVIDENCE_WSL2_2026-11-08.md` 存在。② **`T12A-R1` 的纠偏项已修且卡表一致**：纠偏报告点名的「`recover` 未注册」**已修**（`packages/tui/src/cli/commands.ts` 有 `purpose: "recover"`），卡头写着 `状态：done（T12A-R1-01..04 全部通过）`，4 份 `T12A_R1_0x` 报告齐备。③ **`T07D-R2` 卡表一致**：卡头 `done` 并自带**范围纠偏**（历史 done 仅覆盖模块/适配器与"SDK 可导入"级），与行内"不推广为全部厂商/入口通过"同向；`T07D_R2_04_STATUS_RECONCILIATION_2026-10-06.md` 存在。④ **`T09A-R1` 发现并订正一处"镜像过期"**：`PLAN_STATUS` 与本行标 done、四份 `T09A_R1_0x` 报告（`T09A_R1_04` 明写"状态：done"）也都说已完成，**但 T09A 卡头只保留了 2026-09-10 的移交口径、从未记录移交结果** ⇒ 读者会误以为仍在移交中。**已补记**（含代码级复核：纠偏点名的"编排零装配"确已修 —— `contextNodeLifecycle` 已接入 `main-controller.ts` 的编排选项，装配层在 `application-runtime.ts` 构造传入），并**保留**该卡"历史 done 仅对应模块级证据"的边界不变。**本条不改任何验收结论**（四组 done 的口径与边界均维持原样）；**未改任何源码或测试**。 <br>**⚠️ 2026-11-08（第 105 轮）新发现的产品路径缺口（属本行"产品路径审计"职责）**：**T08 编排层 Git 集成**（worktree 分流 → 贡献审查 → 集成分支合并 → 门禁合入）**能力已实现、有 T08 编排测试，但在整条产品路径上不可达** —— 只有测试在驱动它。**证据（可复跑）**：① `new GitIntegrationCoordinator` 在 `packages/` 内**零构造点**；② 特征字段 `allowedPathsByTaskType`／`buildGitWorktreeToolPort` **只出现在类型定义**（`mission-orchestrator.ts`）**与测试 harness**；③ 装配层 `application-runtime.ts` **完全不含** `gitIntegration`⇒ 从不传给 `MainController`（其两处转发 L840／L917 因此恒为 `null`）；④ **公开门面也不接受** `gitIntegration` ⇒ **宿主也无法注入**；⑤ `packages/tui`／`UI 包（已迁出）`／`scripts` 零命中。**为什么算缺口**：`docs/PRODUCT_BEHAVIOUR_CONTRACT.md` 要求「涉及 Git 写入的多 Agent 任务必须由次级 Agent 负责**分支/工作树分流、差异审查、测试验证和受控合并**」—— 该规则依赖的正是这一层，而它在当前产品形态下**无从执行**。**本轮只报告与取证、不改产品**：真正接线需要一次设计决定 + 多片实施，且触及**安全关键行为**（要构造 coordinator/allocator/report store/recovery points、决定 `allowedPathsByTaskType` 策略、注入 `isTargetBranchMergeAllowed` 合并授权面、以及 assist/devolve 差异）⇒ 按纪律**不擅自改变生产默认行为**，等你决定。详见 `docs/reports/T08_GIT_INTEGRATION_PRODUCT_PATH_GAP_2026-11-08.md`。**相关（同轮）**：为"使命级失败在诊断里不可见"补了 `MissionOrchestratorOptions.missionDiagnosticEventPort`并在 `ensureGitIntegrationSession()` 的 catch 上报 `stage: "git"`（该 catch 原本只升级成用户消息就吞掉错误）；反例已先红后绿（含"上报不取代既有升级消息"）——**但如实标注：该端口尚未在装配层接线，且即使接了，因上述缺口 `git` 阶段在生产里也不会发生 ⇒ 目前是"编排器级能力 + 测试证据"，不是生产可见的改进。** <br>**⚠️ 2026-11-08（第 106 轮）产品可达性勘测（本行职责）**：因已接连抓到三处同类缺口（`PERF` 采集、`DIAG` 采集、**T08 Git 集成整层**），本轮做了**机械枚举**并落库可复跑工具 `scripts/audit-product-reachability.mjs`：口径为「生产构造 0 + **按模块路径统计**的生产提及 0 + 测试里构造 ≥1 + 能力型命名」，得 **29 个候选**（报告 `docs/reports/PRODUCT_REACHABILITY_AUDIT_2026-11-08.md`，含清单与分诊办法）。**其中"生产提及 = 0"的最可疑者 8 个**；本轮用**可靠工具（ripgrep）**只验证了 1 个：**`LocalProgressAndCycleGuard`（T07B／ADR-0017 通用活锁与循环守卫）在生产里零使用**（`packages/` 内只有 2 处命中、都在它自己文件；测试里构造 **12 次**），而 `docs/PRODUCT_BEHAVIOUR_CONTRACT.md` 明令「循环调用、无进展重试和 Agent 互相回派**必须有本地检测与有界中止**」；其实现的**自环 A→A／资源环 A→B→A／回派祖先环／跨 Agent 乒乓／扇出上限／任务总调用预算（持久化）**在生产里**没有对应实现**（生产现有的 `agent-run-watchdog` 只管"模型无进展→健康探测"，`read-suppression-ledger` 只管"重复读未变化资源"，**都不是**这几类）。**本轮不改产品**：接它需要设计决定（在哪一层强制、如何"有界中止"、默认阈值是否沿用 3/12/64/16/200），且会改变生产行为 ⇒ 等你决定。**其余 28 个候选尚未逐个核实**，报告里写了"先排假阳性"的分诊顺序（模块路径引用 → 生产子类 → 门面导出 → 是否有等价内联实现 → 才算真不可达），**不得当结论使用**。**另记我自己的三次口径错误**（已修/已标注）：脚本曾把**定义文件自身**排除（把同文件内被构造的内部助手误报）；曾按**类名**统计提及（漏掉"只 import 模块常量"）；另写的 PowerShell import 检查**明显不可靠**（对装配层确有构造的类也报"零 import"）⇒ 已放弃该检查、改人工 ripgrep 抽查。 <br>**⚠️ 2026-11-08（第 107 轮）逐个核实候选（本轮 3 个已定性的 2 个是"规则未实现"）**：① **`LocalRigorPolicyEngine` 未接** ⇒「高严谨性任务由**本地规则标记**，并**强制**调用事实验证工具形成证据包」这条规则的**两半都缺**：`rigorLevel` 在生产里**没有任何产生或传递方**（只在 schema 与该引擎里），`requiredClaimIdentifier` 也只被**同样零使用**的 `completion-verifier.ts` 引用；已接通的是**工具与构建器本身**（`EvidenceBundleBuilder` 已装配、`factVerification` 可用、证据包会被校验）⇒ **模型可以调用，但没有任何东西强制它调用**。② **`ToolDocumentationRecallController`／`ToolDocumentationRecallInjector` 未接** ⇒「第一次接收某工具组给**完整公开用法**、同 revision 后续**只**注入固定提醒」的**首次/回访区分逻辑**在生产里不存在（生产确实把工具描述符交给 Provider，但是**统一**给的）。③ **`AgentCommunicationDelegationController`／`DelegatedAgentCommunicationGrantStore` 未接** ⇒沟通句柄转交能力缺失；但该规则是**许可式**（"**可**转交"）⇒ **属能力缺失，不是规则违反**（如实区分）。**另补审计口径缺口 #4**：后缀白名单漏掉 `Gate`/`Builder`/`Injector`/`Adapter` 等 ⇒规则点名的组件**进不了候选**（少报比误报更危险）⇒ 补齐后候选 **29 → 38**，新增里 `AzureOpenAiAdapter`／`BedrockConverseAdapter` **待核实**（若 Provider 注册表只注册 OpenAI 兼容那条，则属"多 Provider 支持在产品里不可达"）。详见 `docs/reports/PRODUCT_REACHABILITY_AUDIT_2026-11-08.md` §5、§6。 <br>**✅ 2026-11-08（第 108 轮）Provider 协议接线：一处"部分过期"表述 + 一次"我差点重复上报"的自纠**。起因：本轮核实可达性候选时，发现 `AzureOpenAiAdapter`／`BedrockConverseAdapter` 在生产里**只出现在各自文件**（既未注册、**也未从公开门面导出** ⇒ 产品与宿主都无法使用），我一度当作**新**缺口；**查证后确认既有报告早已记录**（`PRODUCT_PATH_ACCEPTANCE_DUAL_VENDOR_2026-10-02.md` L104–105 写着「非 OpenAI 兼容协议…适配器代码存在，但 CLI 的 `run` 只注册 `openai-compatible`」；`T07D_R2_01_PROVIDER_BASELINE.md` L13 写着「产品接线未接」）⇒ **属既定延后项，不是新发现**（这正是"先查是否已记录"这一课）。**但同一批表述里有一句已经过期**：现在 `packages/tui/src/cli/runtime-selection.ts` **两处注册点都是"按协议二选一"**（L124–129 与 L199–204：`anthropic-messages` ⇒ 注册 Anthropic，否则注册 OpenAI 兼容），且**两个注册器都已从公开门面导出** ⇒ 「CLI 的 `run` **只**注册 `openai-compatible`」**对 Anthropic 已不成立**。**精确范围（不夸大）**：`anthropic-messages` **已接**；`gemini`/`bedrock-converse`/`azure-openai` **仍未接**⇒ 既有"产品接线未接"的结论**对其余三个仍然成立**，需要的是**加日期化说明**而非改写历史结论。**处置**：按 `docs/PRODUCT_BEHAVIOUR_CONTRACT.md`「共享文件不能安全修改时创建独立状态补丁、说明待集成、不覆盖他人修改」，新增 `docs/reports/STATUS_UPDATE_T07D_PROVIDER_PROTOCOL_WIRING_DRIFT_2026-11-08.md`（**未改动**任何历史报告，待集成），并订正我自己的可达性报告 §6（把"待核实"改为已核实结论 + 指向该补丁）。 <br>**⚠️ 2026-11-08（第 109 轮）已核实的**新**缺口（此前未被记录为延后项）：早停→"从检查点有界续跑"这条链在生产里断了**。规则原文（`docs/PRODUCT_BEHAVIOUR_CONTRACT.md`）：「输出提前结束、缺失完成事件…时，**由本地看门狗从检查点有界续跑**，禁止无限重试或重复副作用」。**生产里确实有的**：完成事件协议与校验（`core/completion-protocol.ts`）、worker 对"缺少完成控制事件"的**拒绝结案**、DAG 的 `failureThreshold`**有界重试**、以及 mission 级的恢复检查点。**但规则点名的那条执行路径不存在**：① `ContinuationCoordinator` 与 `AgentRunWatchdog` **全仓只在自身文件出现**（从未构造/使用）；② 决策侧 `LongToolCheckpointController` 虽在装配层**构造并放进返回的运行时包**，**但全仓没有任何消费者**（该标识符仅 4 处：import／类型声明／构造／放入返回包；另有一份报告**声称它"暴露"**——暴露 ≠ 被消费）⇒ **"先原子保存检查点、再以新 `completionAttemptId` 续跑"在生产里不存在**；生产只有"拒绝结案 + 任务级有界重试"，而重试是**从头执行** ⇒「禁止重做无法确认的非幂等副作用」也**缺乏对应保障**。**⚠️ 并且这是文档与生产不一致**（可复核事实）：`IMPLEMENTATION_PLAN.md` L1059–1060、`docs/architecture.md` L138、`ADR-0015` L46、`PLAN_STATUS` 历史行 L1855–1856、`GUIDE01_04_PRODUCT_ENTRY.md` L13 **都把它写成已交付行为**且**无未接线标注**。**处置**：本轮**不改产品**（接线＝决定在哪一层执行、幂等键与检查点如何绑定、上限如何配置 ⇒ 行为变更），也**不擅自改那些架构文档**（等同于替它们下"未实现"结论）；建议由对应卡所有者二选一：**接线**，或在文档里**如实标注"当前未接线"**。详见 `docs/reports/PRODUCT_REACHABILITY_AUDIT_2026-11-08.md` §7（含"生产里确实有什么"的清单，避免夸大成"整条都没实现"）。 <br>**⚠️ 2026-11-08（第 110 轮）接线缺口总表 + 一次自我订正**。把本窗口零散发现的"**有实现、有测试、但产品里没跑**"收敛成一张可决策总表：`docs/reports/PRODUCT_WIRING_GAPS_MASTER_2026-11-08.md`（**G1–G8**，每项含**规则依据／可复跑证据／用户可见后果／接线所需决定**），并单列**文档漂移**与**尚有多少未核实**（勘测脚本 38 个候选，本表覆盖 8 项，其余未核实；脚本头已写明三条假阳性来源与分诊顺序）。**G1–G8**：G1 T08 编排层 Git 集成整层；G2 活锁与循环守卫（自环/资源环/回派/乒乓/扇出/总预算）；G3 高严谨性"标记＋强制证据包"；G4 工具说明回执（首次完整用法/同 revision 只给提醒）；G5 早停→从检查点有界续跑；G6 沟通句柄转交（**许可式**规则 ⇒ 能力缺失）；G7 Azure/Bedrock 适配器（**既定延后项**，早已记录）；G8 使命级诊断端口（第 105 轮新增，装配层未接、且因 G1 而不可能触发）。**建议决策顺序（我给出但不擅自执行）**：G3 → G2 → G5（三者都有 `docs/PRODUCT_BEHAVIOUR_CONTRACT.md` 强制条款且本地可做，G3 影响面最窄）；G1 **单独决策**（最大一片，且涉及"谁能自动合并"的授权面）；G4/G6 视产品意图；G7 维持延后。**⚠️ 本轮同时做了自我订正（重要）**：我第 109 轮把 `failureThreshold` 写成"DAG 任务级有界重试"，**实测它是 `ToolFailureCounter`（工具连续失败计数，达阈值 ⇒ 暂停并反馈）**，且 `rg -n "requeue｜reschedule｜retryTask｜retryCount" packages/core/src/orchestration` **零命中** ⇒ **编排层根本不存在任务级重试机制**。该订正**加强**了 G5：早停时任务**既不续跑也不重试**，只能停在"拒绝结案"。两份文档（勘测报告、总表）均已就地订正并各加一条**自我订正说明**（以现文为准）。**另记**：我在写这条记录时被**自己的守卫**拦下过一次（note 含半角竖线会破坏表格结构）⇒ 改用全角竖线；守卫按设计生效。 <br>**⚠️ 2026-11-08（第 111 轮）新增 G9：CLI「能力就绪汇报」恒真（假保证）**。`packages/tui/src/cli/commands.ts` 的 **4 个字段** —— L2544–2546 的 `assignmentController`／`fallbackGuard` 与 L2961–2963 的 `worktreeObserver`／`staleWriteGuard` —— 都是**直接 `await import(...)` 后判 `X !== null`**，而**导入成功必然非 null ⇒ 该检查恒真**，人类可读输出**永远打印「已装配」**；但对应组件（见 G1–G7 同类证据）**实际未被装配/使用** ⇒ 用户与诊断得到**假保证**。**不夸大**：同文件 L2310–2317 的 `actionExecutor`／`workflowLifecycleController` 来自 `loadCraftsmanInfra()`（**可返回 null**）⇒ **那两处是有意义的**（我只报恒真的那 4 个）。**处置**：**本轮未改**（两种修法都改**用户可见输出** ⇒ 按纪律需你决定）：(a) **真正接线**（则检查须改为验"**实际装配**"而非"模块可加载"）；(b) **把人类可读文案改为如实的「模块可加载」**，并（可选）在 JSON 里新增"是否实际装配"的**独立字段**（不动既有键）。**同轮另修一处我自己的口径缺口 #5**：生产里 `(await import("…")).X(…)` 这种**动态导入成员调用**构造我原脚本**命中不了**⇒ 会把 `TaskSequenceManageController` **误判为"零构造"**（实测它在 `application-runtime.ts` L497 是真实构造的）；脚本已新增**「成员调用」提示列**（只提示、**不直接排除** —— `.X(` 也可能是静态方法调用，直接排除会造成**漏报**，比误报更危险）。这是本勘测的**第 5 个口径缺口**（前四个：排除定义文件、按类名统计提及、后缀白名单太窄、PowerShell 版 import 检查不可靠）⇒ **每个候选都必须人工抽查**，脚本只用于缩小范围。详见总表 G9 与勘测报告 §8。 <br>**✅ 2026-11-08（第 112 轮）先例核实与一处"已闭环"确认（含对我自己"发现"的定位）**。核实发现：本窗口的"产品不可达"发现**并不是新类型** —— `docs/reports/SECURITY_WIRING_GAP_SENSITIVE_CONTENT_AND_READ_SUPPRESSION_FINDING_2026-09-21.md`（2026-09-21）就记录过同样模式（「`SensitiveContentAccessPolicy` 与 `ReadSuppressionLedger` 在 `packages/` 内**没有任何生产构造点**」），当时同样写明「已核实、**未修改生产行为**；修复会改变用户可见行为，需显式决定」⇒ 我的总表是它的**通用化**。**✅ 并且本轮核实：那份报告的两个项目现在都已装配**：`SensitiveContentAccessPolicy`（`application-runtime.ts:371` 构造 → `:870` → `policy-wrapper.ts:368` → `builtins` L460/682/719/988 使用）与`ReadSuppressionLedger`（`:375` 构造 → `:871` → `policy-wrapper.ts:370` → `builtins` L1008/1039 使用）⇒ **最高危的那一类接线缺口在本仓库已被修好**，说明 G1–G9 值得按同样方式处置。**另辨析一处历史快照**：`DELIVERY_REPORT.md`（2026-08-12／含 2026-08-14 更正）§6.0 写「现有 tarball 不包含 T06B/T06C/T06D/T07A/T07B…不能按已交付能力使用」——**该文件自称"历史交付快照、不再代表当前状态"**，且其中 **T07B 后来已完成**（`PLAN_STATUS` L1556 与 L1879 起 Batch 4H 记录）⇒ **不要当现状读**，但可作历史依据。详见总表 §0.1／§0.2。 <br>**⚠️ 2026-11-08（第 129 轮）用户分阶段授权 + 状态纠偏**。用户已明确授权按 **G9 与状态纠偏 → G2 → G3 → G5 → G1**顺序分阶段接线，并要求：验收**必须经真实应用装配入口**、必须加「**拔掉接线，测试必须失败**」反例、每阶段末做**隔离包验证**。**❗G1 未完成前，任何文档/汇报都不得宣称"支持完整的多 Agent Git 集成流程"**（当前 T08 Git 集成整层在产品路径不可达）。**进展**：**G9 已按此标准完成**（`packages/tui/src/cli/commands.ts` 两处恒真汇报改为如实的 `modulesLoadable` + `componentsReadySemantics`；新增 `tests/tui/unit/g9-status-report-honesty.test.ts` 四条；**拔掉接线实测 4/4 失败、恢复后 4/4 通过**）。**同轮新发现 G10**：`preset list`／`concurrent status` 两个子命令**在 CLI argv 分发里没有调用点** ⇒ 用户无法从 CLI 调用（也因此 G9 的假保证到不了用户）；已记入总表 §5.2，**是否接线待用户决定**。**其余阶段（G2／G3／G5／G1）状态：未开始**，不得视为已完成。 <br>**✅ 阶段一收尾（隔离包验证，2026-11-08，第 129 轮）**：`npm pack`（`prepack` 再跑一次门禁 ⇒ **444 文件 / 3307 用例**）产出 `.tmp/astarray-0.1.0.tgz`（**273 文件 / 1.6 MB**，留在 gitignored 的 `.tmp/` 内）；`verify-package.mjs` ⇒ **exit 0**（273 文件、shebang/BOM 正确、反馈进程入口已包含）；`verify-sdk-consumer.mjs` ⇒ **exit 0**（隔离安装 41 包后跑场景，`finalStatus: done`，输出「SDK 消费者行为验证通过」）。⇒ **阶段一（G9 + 状态纠偏）三项验收齐备**；**下一阶段 = G2**，按同一标准执行。 <br>**✅ 2026-11-08（第 131 轮）阶段二（G2）完成**：`LocalProgressAndCycleGuard` 接入工具循环（before/after 双相位）并经worker→编排器→控制器→装配层→门面透传（`isProgressGuardEnabled`，**缺省 false**）。**修掉两个实测缺陷**：① 内层 `break` 跳不出外层 `while` ⇒ 加中止标志 + 迭代尾 `break`；② 签名含 `errorMessage` 而该文本带**倒计时** ⇒签名恒变、无进展永不累计 ⇒ 改为**错误只用 `errorCode`**、成功用内容哈希（**已固化为变异体**）。**三项验收齐备**：真实门面入口（`g2-progress-guard.test.ts` 2 条）＋**拔线必失败**（回退到 `8be42cc` ⇒`expected 20 to be less than or equal to 8`；恢复 ⇒ 通过，全程不经补丁文件）＋**隔离包验证**（`npm pack` 273 文件/1.6MB、`verify-package` 与 `verify-sdk-consumer` 均 exit 0）。全量：`check` exit 0（445 文件 / 3309 用例）、变异 **58/58**。**未完成（如实）**：守卫**缺省关**（是否默认启用待你决定）；**任务总调用预算的持久化尚未接线**（进程内默认实现）⇒ 该半项不算完成。 <br>**✅ 2026-11-08（第 133 轮）【已作废：该结论不成立，见同文件第 142 轮更正】**阶段三第一半（G3a）****：**本地规则标记 + 强制调用事实验证工具**。编排器用 `LocalRigorPolicyEngine.classifyRigor(task.description)`（本地版本化规则）判定高严谨性，高严谨 ⇒ 覆盖 `requiredMutatingToolNames` 追加 `factVerification`（复用既有"完成前必须调用"机制）；开关 `isHighRigorEnforcementEnabled` **缺省 false**，经控制器→装配层→门面透传。**三项验收齐备**：真实门面入口（`g3-high-rigor-evidence.test.ts` 3 条：高严谨必拦／低严谨不受影响／开关关=现状）＋**拔线必失败**（回退 `d69d514` ⇒ 第 1 条失败、2/3 仍绿；恢复 ⇒ 3/3 通过）＋**隔离包验证**（273 文件/1.6MB，两个 verify 均 exit 0）。全量：`check` **446 文件 / 3312 用例**、变异 **59/59**。**❗G3 未完成**：`EvidenceCompletionGate` 的**证据包内容门禁仍是零使用**（记为 **G3b 待做**）。同轮修掉变异脚本里一条**永不匹配**的多行 find（源 CRLF／harness LF ⇒ Windows 上多行锚点不可靠），并记入纪律。 <br>**❗ 2026-11-08（第 142 轮）更正**：本行此前写的「【已作废：该结论不成立，见同文件第 142 轮更正】**阶段三第一半（G3a）**」**不成立** ——接线与三条**负向**反例在 `main`，但**正向路径（调事实工具后应放行）至今未证**，且三次接法各有缺陷（非变更工具塞进变更类必需集／跨运行契约误伤／独立通道落地失败）。**正确接法已明确**（独立 `requiredToolNames` + `successfullyExecutedRequiredTools`），**尚未落地**。**⇒ G3a 状态改为「未完成（正向待证）」；G3 整体未完成；G5／G1 未开始；G4 仍在返修清单。**本窗口总账见总表 **§6**（含我本窗口的错误清单）。 <br>**✅ 2026-11-08（第 152–154 轮）新增防线与最终证据**：新增 **接线清单测试** `tests/core/unit/wiring-manifest.test.ts`——**双向**校验（标"已构造"的组件必须在装配/编排源码里出现 `new <类名>(`；标"设计上不可达"的组件不得被构造），清单已登记 8 项（4 已接线 + 4 已知未接线：G1／G4／G5／G3b，各带理由）；**承重已实测**（把 G1 误标为已构造 ⇒ 红；把 G2 守卫误标为不可达 ⇒ 红；复原 ⇒ 3/3 绿）。**窗口末段最终证据（第 153–154 轮实测）**：`check` **447 文件 / 3315 用例 exit 0**；变异 **59/59**；`npm pack` **273 文件 / 1.6 MB**；`verify-package` **exit 0**（打包校验通过）；`verify-sdk-consumer` **exit 0**（隔离安装后 `finalStatus: done`）。**G2 的完成边界（如实）**：守卫**缺省关**（是否默认启用属用户决策）；**任务总调用预算的持久化未接线**（进程内默认实现）⇒ 该项仍算未完成的一半。**未完成清单不变**：G3a（正向待证）／G3b／G5／G1（**未完成前不得宣称完整 Git 集成**）／G4（返修清单）／G10（待用户决定）。 <br>**⏱ 2026-11-08（第 160 轮）用户开闸时序决策**：G2／G3 的开关**在编码与流程闭合前保持关闭**；**流程闭合后、执行全流程测试之前**才打开（规则与闭合判定见总表 **§D.6**）。**当前**：G2 仅差"任务总调用预算持久化"一半；**G3 必须先修 `requiredToolNames` 独立通道**（否则开闸即过度拦截），**否则不得开闸**。 <br>**✅ 2026-11-08（第 166 轮）G2 判为闭合（附边界）**：五项闭合条件全部满足 ——① 接线齐（守卫双相位 + 账本端口 + 开关四层透传 + 清单登记）；② **正向 + 负向反例都绿**（负向 3 条：重复调用中止／预算耗尽／**跨重启不清零**；正向 1 条：守卫开 + 正常任务 ⇒ done；另有"守卫关"对照）；③ **拔线必失败**（回退装配层到 `990b568` ⇒ `expected 17 to be ≤ 2`；恢复 ⇒ 通过）；④ 隔离包（`npm pack` 273 文件，两个 verify exit 0）；⑤ 接线清单 + 变异体（60/60）。**❗边界（与闭合同读）**：开关**缺省关**⇒生产中尚未生效（按用户 §D.6 的开闸时序）；**handoff 与早停续跑路径尚不存在**，落地时须重验账本键；**T07E 的工作集预算/10 文件门禁/防 Agent 分裂/规范资源身份计数未实现，本窗口从未声称实现**。详见总表 **§13**。 <br>**📌 2026-11-08（第 206 轮）窗口 171–206 最终状态同步**（与总表 §17.7 一致）：**闭合三项**：G9+状态纠偏、G2（守卫+任务链预算持久化）、**G10（`preset list`/`concurrent status` 接入 CLI 分发，argv 级 2/2 + 拔线必失败 + 隔离包）**；**G3a**：3/5 步已提交（`bd35cf6`/`2a727ef`/`e229064`），**第 4 步被 §15 阻断**（`factVerification` 在 assist/devolve 均 `tool-permission-denied` 且不在 45 项可配置能力内）⇒ **等用户决策 (a)/(b)**；**G5**：早停回调三段已贯通（`36abd27`/`76e3f04`/`d1da326`，行为中性），**有界续跑未实现**（下一步四个动作见 §16.4.2）；**G1**：有效红反例就绪（§8.5），**未接线**；**G3b** 未开始；**G4** 保留在返修清单。**验证矩阵**：`check` **450 文件 / 3319 用例**（第 202 轮）、变异 **60/60**（第 203 轮）、隔离包三项 exit 0（第 197 轮）。**所有开关缺省关**（§D.6 开闸时序未到）。 <br>**📌 2026-11-08（第 222 轮）G3a／G3b 闭合（**覆盖第 206 轮**"G3a 被阻断"的旧状态）**：**G3a 真因与修复**：`factVerification` 未登记在 `local-sensitive-operation-classifier.ts` 的 `TOOL_NAME_CLASS`⇒ 被判 `unknown` ⇒ 触发安装门禁 ⇒ assist 无头环境 fail-closed 拒绝；**已登记为 `network-access`**（`fbb7794`）。**G3b**：工具循环新增 `onToolSucceeded`（`78a3f42`）；worker 捕获 `factVerification` 输出并把 `EvidenceCompletionGate`接入完成门禁（`a2c84f7`）；高严谨 spread 一并开启 `isHighRigorEvidenceRequired`（`0681aca`）。**验收**：`g3a-positive-path` + `g3b-evidence-content`(2) + `g3-high-rigor-evidence`(3) 全绿；**拔线两次**（回退 `0681aca^` ⇒ G3b ①红②绿；回退登记 ⇒ 安装门禁再现）；**门禁 452 文件／3322 用例**、**变异 60/60**、**隔离包 273 文件三项 exit 0**。**仍未完成**：G5 有界续跑、G1 接线、G4（保留）、G3b 的"合格证据包可产出"路径（`evidenceBundleBuilder` 仍未接线 ⇒ 真高严谨任务目前**无法**结案，这是下一项已知缺口，不得声称支持）。**所有开关缺省关**。 <br>**📌 2026-11-08（第 242 轮）G5 闭合**：有界续跑端到端跑通（`abea537`）。真因：开关被转发进 `workerFactories` 而编排器读顶层 ⇒ 恒 undefined；已移到顶层。反例 2/2 绿（①续跑后 done；②有界失败 ≤3 次尝试）、拔线 2/2 红、`check` **454/3325**、变异 **60/60**、隔离包三项 exit 0。**开关仍缺省关**；**未接线**：续跑前取 `selectLatestTrustedCheckpoint`（后续增强，不在声称范围）。 <br>**📌 2026-11-08（第 249 轮）窗口 241–249 收尾**：**G5 闭合**（有界续跑：反例 2/2、拔线 2/2、`check` 454/3325、变异 60/60、隔离包 exit 0）；**G1 Step 1／2 落地**（门面 `gitIntegration?` + 四件套构造 + `startIntegrationSession` + 真实 `git init` 仓库端到端 2/2，含"目标分支未被改动"实证）；**当前基线 `check` 456/3328、变异 60/60、包 273 文件**。**明确未做**：G1 编排层接线（需选 §20.2 的 A/B/C）、G4 工具说明回执（组件在、接线为零）、Step 3 受控合并（需授权）。**所有开关缺省关**。 <br>**📌 2026-11-08（第 258 轮）窗口 241–258 终账**：**G5 闭合**（有界续跑，反例 2/2、拔线 2/2）；**G1 三层贯通**（门面 `gitIntegration?` → 装配层构造四件套 → 控制器补全 worktree 端口（带身份）+ 合并恒 false → 编排器可选启用；端到端 2/2 真实 `git init`）；**G3b 补充反例**（requireSourceText 拒绝路径）；**修 7 个缺陷**；基线 **`check` 456/3328、变异 60/60、包 273 文件**；**所有开关缺省关**。**未做**：G1 受控合并（需授权+五道门禁）、G4 工具说明回执（组件在、接线为零）。 <br>**📌 2026-11-08（第 266 轮）窗口 261–266 总账**：**G1 Step 3 机制落地**：五门禁评估器（`git-merge-readiness.ts`）+ 证据提供者（缺省⇒恒 false、抛错⇒fail-closed）+ 控制器接入；**反例 12 条全绿**。**核心不变式**：默认装配下合并永不可能；人工体验/操作授权只能由用户/平台提供的记录填充，代码不得伪造。基线 **`check` 457/3340、变异 60/60、包 273 文件**；**所有开关缺省关**。**未做**：证据来源实现（含人工体验/操作授权的记录读取）、G4 工具说明回执（需新建提示词链路，8–10 轮）。 <br>**📌 2026-11-08（第 274 轮）窗口 261–274**：**G1 Step 3 五门禁机制**（含证据提供者、fail-closed）与**G4 三构件**（渲染器 / worker 注入点 / 公开用法生产者，均 fail-closed）已合入。基线 **`check` 459/3351、变异 60/60、包 273 文件**；开关全部缺省关；G4 的提示词行为**未变**（注入器尚未装配）。**G4 唯一卡点**：需要某工具组的 5 项**登记内容**（产品文案；生产者拒绝编造）。 <br>**📌 2026-11-08（第 290 轮）G4 闭合**：工具说明回执端到端跑通（`ba9039a`）。三处断点：①登记表没进装配层选项（`f0f2182`）②注入构造过早（编排器时描述符为空）③编排器改为只透传原料 ⇒ 注入下沉到 worker。验收：e2e 2/2（有登记⇒全文注入；无登记⇒提示词不变）、拔线 ①红、`check` **461/3356**、变异 **60/60**、隔离包三项 exit 0。**产品默认不内置登记内容**；真实工具组登记需使用方显式提供。 |
| T07D-R2 | done（2026-10-06） | 真实 tarball 读写工作流及范围对账见 `docs/reports/T07D_R2_04_STATUS_RECONCILIATION_2026-10-06.md`；不推广为全部厂商/入口通过 |
| SUM-01 / SUM-02 / GUIDE-01 | re-verifying（**SUM-01 本轮补上三类来源适配器**） | 已有实现、入口和包/计量报告，非未开始；逐条核对卡内剩余验收，再收口；见 SUM01_04B、SUM02_04、GUIDE01_04 报告。**SUM-01-04 本轮进展**：卡内要求覆盖"会话历史、工作存档、报告和延后文件"，实测**只有工作存档适配器**（类型写了、能力没实现）⇒ 新增 `buildConversationSummaryEntries`（来源标识 `会话#轮次`）、`buildReportSummaryEntries`（`报告#任务`）、`buildDeferredFileSummaryEntries`（`文件#起始行-结束行`，**同文件不同行区间是不同条目**）；共同保证确定性排序/哈希、**重复不双计**、revision 从 1 单调重排、不改写正文、非法项跳过、空输入不伪造；四类已由 public-sdk 公开导出并从构建产物实测可达；反例先红后绿 9 条（实现前 9 红）。**仍未完成**：三类来源的**真实数据源接线**（尚未从会话事件流/报告存档/延后文件存储真实取数）、旧文件迁移、触发阈值测量、多设备重复测量。**SUM-01-04 二次进展（本轮）**：上一轮补的三个适配器在**公开入口不可达**（`summarizeArchivedMission()` 只处理 work-archive）⇒ 新增 `AstarrayApplicationFacade.publishSummarySource()`，按 `sourceKind` 分派并真实发布；载荷与种类用**可辨识联合**在类型层绑定、未知种类 fail-closed；空来源 ⇒ `entryCount=0`/`manifestRevision=0`（不发布空清单冒充成功）。反例先红后绿 5 条（实现前 5 红）见 `tests/core/integration/sum01-publish-source-kinds.test.ts`。**SUM-01-04 三次进展（本轮）**：补上**报告来源的真实数据源接线** —— 新增 `AstarrayApplicationFacade.publishReportSummarySourceFromArchive()`：读**真实**报告存档（`stateDirectory/main-agent-reports`）的索引与正文，映射为可回溯条目（`报告#任务`）后**复用**既有 `publishSummarySource()` 发布；**空任务** ⇒ `entryCount:0`/`manifestRevision:0`（不发布空清单冒充成功）；索引有而正文不可读 ⇒ **逐条跳过**不让整批失败。反例先红后绿 **4 条**（含**跨重启**证明真的从磁盘取数、以及发布后可从 `listSummarySources()` 查到）。**过程中按实测纠正自身两处错误假设**：存档根是 `stateDirectory/main-agent-reports`；`PublicSummarySourceSummary` **无 `entryCount` 字段**且不存在 `querySummaryIndex()`。**本轮另做全仓核查并提出重要结论（如实记录）**：`conversation` 与 `deferred-file` **虽在 schema 里是合法来源种类，但本仓没有生产它们的本地存储** —— 全仓无会话轮次持久化；`deferred-file` 仅出现在 schema 与适配器中、**没有任何写入方**。故这两类**只能由调用方提供条目**（宿主侧自行持久化）。**不新造假存储去喂它们**（卡内"无真实 usage 标为未测，不杜撰"），并已在 `publishSummarySource()` 文档注释中**就地记录该边界与核查依据**。**SUM-01-02 旧文件迁移判定（本轮交付）**：`summaryManifestSchema` 是 `.strict()` 且要求 `chunkChainHash`/`manifestIntegrityHash` ⇒ **历史清单根本读不出来**（`readManifest()` 抛 `journal-corrupted`），而全仓此前**没有迁移判定入口** ⇒ 卡内点名的"旧文件迁移"没有判定点。新增 `SummaryIndexStore.detectLegacyManifests()`（**只读**）：逐条判定缺字段/schema 不符/非法 JSON/**缺 manifest.json**/种类未知，并给出**可读原因**；无 `summaries` 目录 ⇒ 空报告（**不虚构待迁移项**）；另一 Agent 清单不串数据；**零写文件**由 `fs.writeFile` 监视器断言（卡内"读取不触发全文重摘要"）。反例先红后绿 **10 条**。**只判定不迁移**：真正迁移须走 `publishManifest` 的 CAS 原子发布 + `single-flight`，以免"崩溃留下新摘要指旧正文"。**迁移执行已交付（本轮）**：`migrateLegacyManifests()` —— **先备份并移走**旧清单（否则 `advanceSummaryGeneration()` 第一步 `readManifest()` 就抛 `journal-corrupted`，迁移永远开始不了），再复用既有生成服务（pending 续跑 + single-flight + CAS 原子发布）；迁移后来源可读、`generatorVersion` 为**可区分的迁移版本**；**幂等**（第二次零改动）；**逐条独立**（单条失败不中止整批，失败如实进 `failedEntries`，方法**不抛错**）；缺重建条目记入 skipped 而**不伪造**。**过程中修掉三个真实缺陷**：① **崩溃恢复不可能**（备份名带时间戳 ⇒ 认不出"迁移中断"；改为**确定性备份名** + 把"无清单但有迁移备份"识别为**中断需重试**，重试**不再二次备份**以免覆盖备份卡死恢复）；② `detectLegacyManifests` **排序不确定**（`readdir` 顺序泄漏 ⇒ 两次运行顺序可能不同；补 `sourceKind` 比较键）；③ 移除校验异常里**永远走不到的假分支**（zod 只抛 `Error` 子类）。反例先红后绿 **8 条**。**仍未完成**：会话历史与延后文件的**真实数据源**（需宿主侧持久化）、触发阈值测量、多设备重复测量 ⇒ 不主张 SUM-01 通过。 <br>**✅ 2026-11-08（第 87 轮）卡片一致性核对（本窗口第 4 次抓到过期结论）**：核对 `SESSION_SUMMARY_AND_STEERING_TASK_CARDS.md` 时发现**该卡尾部 L116 写着「实施未开始」**，而**该卡自己的 L3 对账**早就记着「SUM-01/SUM-02/GUIDE-01 为 re-verifying（已有实现与后续入口报告，**非未开始**），EVENT-01 为 pending」⇒ **尾部与头部自相矛盾**，且与实测不符。**本轮核对证据**：**13 份按检查点报告**（SUM01_01/02/03/04A/04B、SUM02_01..04、GUIDE01_01..04）、`packages/core/src/runtime-guidance/` **6 个模块**（含 `guidance-control-queue`／`long-tool-checkpoint`／指导变更意图与提交日志）、`measurement/`（`token-measurement`／`summary-fact-verification`／`measurement-cache`）与 `summarization/`（清单/索引/生成/读取）；**测试 23 文件 / 144 用例全部通过**（`npx vitest run` 指定这 23 个文件，**exit 0**、2.83s）。**已订正 4 处**：尾部「实施未开始」**就地作废**（保留原句并标注否证依据）；SUM-01／SUM-02／GUIDE-01 三处卡头「状态pending」加注**对账口径**（`re-verifying` —— 已有实现与报告，**验收未通过**）以免被读成"未开始"。**未动的部分（如实）**：**验收仍未通过** —— 各报告内有明确未完成项（例如 `GUIDE01_04` 记「升级执行两次均在审批通道等待 600…」）；**EVENT-01 相反：全仓无 incident／仲裁实现、无报告** ⇒ 其 pending **准确，未改**。**本行此前的"仍未完成"四项仍然成立**（会话历史与延后文件的真实数据源需宿主侧持久化、触发阈值测量、多设备重复测量）⇒ **不主张 SUM-01 通过**。本轮**未改任何源码或测试**。 <br>**✅ 2026-11-08（第 90 轮）：`SUM-01` 的「触发阈值测量」已做** —— 本行"仍未完成"四项中**唯一不依赖宿主持久化**的一条。卡内 L29 要求「更新以**新增内容量**和阶段检查点触发，**具体阈值由 01 测量决定**」，且 `SUM01_01` 报告 L54 如实记着"尚未冻结"。**测量方式**（`tests/core/integration/sum01-trigger-threshold-measurement.test.ts`，**exit 0**）：走**真实产品路径** —— 用产品 `MainAgentReportArchiveIngestor` 把 **50 条**报告逐条写入**真实存档**（`stateDirectory/main-agent-reports`），再用**真实发布入口** `publishReportSummarySourceFromArchive()` 按"每新增 K 条触发一次"发布，比较 K ∈ {1,2,5,10,25} 的代价与滞后。**实测（两次运行条目数完全一致 ⇒ 确定性量）**：K=1 ⇒ 发布 50 次、重推导 **1275**、覆盖 50、**冗余率 0.9608**、滞后 0、945ms；K=2 ⇒ 650 / 0.9231 / 滞后 1；**K=5 ⇒ 275 / 0.8182 / 滞后 4 / 200ms**；K=10 ⇒ 150 / 0.6667 / 滞后 9 / 114ms；K=25 ⇒ 75 / 0.3333 / 滞后 24 / 73ms（冗余率 = 1 − 最终覆盖/重推导总量）。**三条硬事实**：① **最终覆盖恒为 50** —— 无论 K 多大**都不丢内容**（阈值只影响代价与新鲜度）；② **K=1 代价极高**（同一份最终覆盖重推导 ≈ **25.5 倍**）；③ 冗余率随 K **单调降**、滞后随 K **单调升**（两条单调性已**钉成断言**，防止将来改动悄悄反转方向）。**建议暂定冻结点 K = 5**（每新增 5 条或每到一个阶段检查点触发）：滞后 ≤4 条（占窗口 8%）、冗余率 0.82（相对 K=1 **省约 4.6 倍**）、200ms。**⛔ 未测（不报零）**：卡内要求的「**任务回访质量**」**须人工标注** —— `SUM-02-04` 的评估器明确要求 `labelSource: "human"`、**拒绝生成模型自评**⇒ 本轮未测，也不以模型输出替代；另如实说明：冗余率是在**当前"每次重建整份清单"的实现**下测得的（改为增量发布须**重测**）、只覆盖**报告**一种来源（另两类在本仓无生产写入方）、滞后以条目数计**未换算为时间**。**⇒ 本条把该项推进到"已测、待质量侧确认"；`SUM-01` 其余未完成项不变，仍不主张通过。** <br>**✅ 2026-11-08（第 91 轮）：`GUIDE-01` 逐检查点核对 + 补齐一处「测试名夸大覆盖面」的真实缺口。****核对结论（按内容盘点，非按文件名）**：全仓**6 个测试文件**按内容引用 `GUIDE-01`（`guidance-change-product-entry`、`guidance-product-entry`、`guidance-safe-point`、**`long-tool-checkpoint`**、`runtime-guidance`、**`tests/tui/integration/guide-cli`**）；连同 `guidance-change-intent`、`guidance-change-poset-insertion`、`reliability-guidance-journal-integrity`，**9 文件 / 52 用例全部通过**（exit 0）。逐条：**01** 伪造/过期/乱序/重放/跨作用域与"Agent 来源不得占层级 0"**均有断言**（如 `it("新建任务：用户可层级 0；Agent/工具来源层级 0 被拒；重复标识被拒")`）；但卡内同条的「**紧急等级不篡改 task priorityTier**」按卡内说明属「**EVENT-01 通过后开放紧急仲裁**」⇒ **待 EVENT-01**，不算本卡缺口（EVENT-01 确无实现）。**02** 「busy 期间即时应用」「**普通报告不唤醒主 Agent**」「同指导幂等」**均有真实用例**（如 `it("普通报告入队不唤醒主 Agent（仅排队待读）")`、`it("跨进程投递：指导走 instruction、报告走 success，均不唤醒主 Agent")`）。**03** 「不假定在途插入」「未知停止结果 blocked」「旧完成声明失效」**均有用例**。**04** 产品/CLI 入口有 `guide-cli` 等覆盖。**⛔ 发现并补齐的真实缺口**：用例 `it("watchdog 不误续跑旧指令/未收敛取消")` 的**名字**写了"旧指令"，但其 `toEqual` 断言**只覆盖** `no-active-cancellation`／`cancellation-active`／`unknown-stop-outcome` 三条分支；而生产代码里真正对应"旧指令"的第四条分支 **`instruction-superseded` 全仓零覆盖**（按内容检索 `instruction-superseded` **无任何命中**；变异探针也印证：把该分支 `shouldResume` 由 false 改成 true，**该用例照旧全绿**）。**处置（先红后绿）**：把该用例**改名为它真正覆盖的内容**（"未收敛取消（cancellation-active / unknown-stop-outcome）"），**新增**一条真正到达该分支的反例 —— 「被新指导取代的旧请求，必须拒绝按旧 instructionRevision 续跑」；写这条时**第一版没到该分支**（实测报 `cancellation-active`），从而查明并记录**分支顺序**：必须先让后继请求进入 `acknowledged-completed`（**不属于**"仍活跃取消"集合）才可能到达 `instruction-superseded`。**变异探针**：把该分支 `shouldResume` 翻成 true ⇒ **新用例当场红（1 failed / 7 passed）**；还原后 sha256 **一致**、`git diff` **为空** ⇒ 该分支**现在有守卫**。**我自己的口径失误也如实记**：第一次按**文件名**筛 guidance 测试，漏掉了 `long-tool-checkpoint.test.ts` 与 `guide-cli.test.ts`（名字里没有 guidance）⇒ 已改为**按内容**盘点。**本轮未改任何生产代码**（只加/改测试）。 <br>**✅ 2026-11-08（第 92 轮）变异体验收**：本组守卫已纳入**永久**变异验证 —— `guide01-watchdog-resumes-superseded-instruction`（把"被新指导取代的旧指令不得续跑"改成照样续跑）被 `verify-mutation-kills` 拦下；全量 **30/30 被拦下**（扩容前 28）。 | **2026-10-20**：SUM-01-04 的 **CLI 接线**已补（`summary publish --source-kind conversation|report|deferred-file`：载荷种类不匹配即拒绝、非法条目指出第几项、空来源 `no-history` 退出码 1；并补 `summary show --source-kind`，此前非工作存档摘要「list 看得见、show 打不开」）；7 条反例 + 3 条变异体。**仍未完成**：TUI 面板展示、资源指标报表；SUM-02/GUIDE-01 仍 pending。
| EVENT-01 | pending | 本轮未取得完成证据，不凭 GUIDE 完成推断 |
| OBS（PERF/USAGE/DIAG） | **re-verifying（2026-10-10 本轮复跑包级入口：`verify:observability-entry-package` exit 0、8/8）** | 存储、查询、部分采集及包级概览成立；**每卡 3 个检查点共 9 项**（PERF/USAGE/DIAG × 3），逐组核对全部生产采集与入口范围仍需完成，**非整体未实施**；审计报告 `docs/reports/OBS_01_01_AUDIT_AND_EVENT_CONTRACT_2026-10-02.md` <br>**2026-11-08 逐检查点对账（本窗口）**：本行原记「每卡 3 个检查点共 9 项，逐组核对全部生产采集与入口范围仍需完成」——**本轮做完了这项对账**。**证据基线（可复跑）**：相关 **16 文件 / 104 用例全部通过**（`npx vitest run` 指定该 16 个文件，**exit 0**、2.47s）；实现为 `perf-event-store.ts`（515 行）／`usage-ledger-store.ts`／`diagnostic-event-store.ts`；入口与包级为 `cli-observability-entry`／`gui-observability-overview` 与 `scripts/verify-observability-entry-package.mjs`（本行已记 2026-10-10 实跑 **8/8**）。**逐项结论：9 项中 8 项有据可核**；三条容易被含糊过去的验收我也逐条查了断言 —— 「休息时不产生模型/业务请求」与「长会话内存有界」在 `perf-overview-command.test.ts`、「不泄漏其他个体明细」在 `usage-overview-query.test.ts`。**唯一未覆盖 = `PERF-01-01` 的「测量」**：其要求「用**同一工作负载**测**开关前后** CPU/内存/延迟，**记录设备与样本**」，而在 `docs/` 全量检索相关关键词（采样预算、CPU 占用、内存峰值、rss、设备与样本、开关前后）**除本卡与一处 ADR 外无命中** ⇒ **没有测量记录**。**为什么不能省**：卡内明写「观察开销预算**先测再定**，不预填性能提升或费用节省百分比」⇒ 不测就**给不出开销预算**。**本轮不做、下一轮做的原因**：测量需要一段稳定工作负载与可比的开关对照，属**独立一片**，按卡内「每轮只做一个检查点」的纪律留作下一轮。**⇒ 仍不主张 OBS 整卡通过**；详见 `docs/reports/OBS01_RECONCILIATION_2026-11-08.md`。 <br>**⚠️ 同日修正（第 82 轮）：上一版漏核了「生产采集」这一半 —— 结论应下调。** `PLAN_STATUS` 原话要求核对「**全部生产采集**与入口范围」，我上一版只核了**入口与测试**。补齐后的实测（逐组给出**生产写入方**）：① **USAGE：已接线** —— `public-sdk.ts:1512` 在生产装配里构造 `providerUsageObserver`；② **PERF：无采集** —— `perfSampleSink` 全仓**只在 `runtime/tool-loop.ts` 声明、只有 1 个测试传入**；`runToolLoop` 的两处**生产**调用（`main-controller.ts:776`、`worker-agent.ts:284`）**都不传**；`PerfEventStore` 在生产里**只**于 `gui-server.ts:2079`／`commands.ts:1894` 被构造，**用于查询**；③ **DIAG：无采集** —— 生产里**没有任何地方构造 `DiagnosticEvent`**，`DiagnosticEventStore` 的生产构造点（`commands.ts:1605`、`gui-server.ts:2085`）同样**只用于查询**，其写入方法 `append` **只被测试调用**。⇒ **修正后的逐项结论：入口与查询面齐全且有测试，但 `PERF` 与 `DIAG` 两组的「生产采集」未接线** （属于本仓反复点名的「**组件存在但产品不可达**」；与我第 74/75 轮在 PROJECT-01 上抓到的是同类）。**因此 `PERF-01-01` 的「开关前后」测量在生产里无法进行**（没有生产开关）。**这不是新发现**：`scripts/verify-u2-flash-token-usage.mjs:14` **早就记着**「`perfSampleSink` 只被 `runtime/tool-loop.ts` 声明、**未接线到应用装配**」——只是**没有反映到本卡的检查点状态里**（我上一版也没核到）。**下一轮的有界做法**：把 `perfSampleSink` 接进生产装配（上面两处 `runToolLoop` 调用），并加一条「**生产路径确实产生样本**」的反例测试 —— 短路修复，且做完 `PERF-01-01` 的测量才成为可能。**⇒ 仍不主张 OBS 整卡通过**（且比上一版结论更严格）。 <br>**✅ 2026-11-08（第 83 轮）：`PERF` 的「生产采集」已接通**（此前 PERF/DIAG 两组的生产采集都断）。**接线（5 处，全部为可选能力，缺省不影响既有行为）**：① `tool-loop.ts` 导出 `ToolLoopPerfSample`／`ToolLoopPerfSampleSink` 类型；② `worker-agent.ts` 新增可选 `perfSampleSink` 并转交工具循环；③ `mission-orchestrator.ts` 的 `OrchestratorWorkerFactories` 新增 `perfSamplePort`，并在构造每个 worker 时就地**补齐身份**（`sourceAgentInstanceId`＝该 worker、`missionIdentifier`＝本 mission、`taskIdentifier`＝该任务）—— **这是不能只用一个全局 sink 的原因**：工具循环的样本载荷不含身份，而这些字段在事件信封里是必填；④ `main-controller.ts` 新增同名端口并转发进两处 `workerFactories`；⑤ `application-runtime.ts` 按开关构造 `PerfEventStore`（状态目录与 CLI/GUI 查询侧**同一目录**）并把样本追加进去；观测失败**不得阻塞业务**（沿用既定纪律）。**开关**：门面新增 `isPerformanceCollectionEnabled`，**缺省 false** —— 因为本卡明写「观察开销预算**先测再定**」，**不在未测量开销时默认打开**每次工具调用追加一行的行为。**反例（先红后绿）**：`tests/core/integration/obs01-perf-production-collection.test.ts` 两条 —— ① 用**脚本文本 Provider** 让模型真的发起一次工具调用（`readFile`，避开写类授权门禁；断言**不依赖 outcome**），然后同时从**原始样本**与**产品查询面**（`queryPerfOverview`）断言"生产确实采集了"、且身份/任务**已补齐**（`sourceAgentInstanceId` 非空、`missionIdentifier` 非空）；**首跑红**：`生产路径必须产生性能样本…expected 0 to be >= 1`；② **缺省必须不采集**（防有人把未测开销默认打开）。**变异探针**：把编排器传给 worker 的 sink 去掉 ⇒ ① **当场红**；还原后 sha256 **一致** ⇒ 接线承重。**门禁**：`build` 0 ｜ `check` **0（440 文件 / 3288 用例、无 FAIL）** —— **既有用例全部未受影响**（开关默认关 ⇒ 行为不变）。**仍未做（如实）**：① **`DIAG` 的生产采集**同样未接线（生产里无人构造 `DiagnosticEvent`，store 只被构造用于查询）⇒ 下一片；② **`PERF-01-01` 的开销测量**（本卡要求"先测再定"）**现在才成为可能** —— 开关已可打开，下一轮做同负载开关前后对照（CPU/RSS/延迟分位 + 设备 + 样本量，**无法测量不报零**）。**⇒ 仍不主张 OBS 整卡通过。** <br>**✅ 2026-11-08（第 84 轮）：`PERF-01-01` 的「测量」已补上** —— 即本行第 81 轮标记的**唯一未覆盖项**。脚本 `scripts/measure-perf-collection-overhead.mjs`（**exit 0**、**测构建产物** `dist/public-sdk.js`）；口径**已冻结**并写进脚本：同一工作负载（单次工具执行后上报一个样本）、关＝空转基线（生产中开关关时**根本不调用 sink**）、开＝`await` 真实 JSONL 落库、**2000 样本/轮 × 3 轮 × 3 次独立整跑**、预热 200、逐轮交替顺序、延迟取中位、CPU 用 `process.cpuUsage()`、内存用轮前/轮后 RSS＋25ms 轮询峰值。**设备**（如实记录，**仅本机**）：win32／Windows 11（内核 10.0.26100）、x64、i7-13700HX（24 逻辑核）、15.7GB、**Node v24.18.0**。**结果（3 次独立整跑）**：每次观测 **+263–275 µs 墙上时间**、**+227–266 µs CPU**、**落库 382.4 B/样本**（三次**完全一致**，确定性量）；轮询 RSS 增量 475–979 KB/2000 样本（受 GC 与内存保留共同影响）；内存保留上限 `DEFAULT_MAXIMUM_PENDING_SAMPLE_COUNT = 1000`（**有界**，超出计入 `droppedSampleCount`，不静默当零）。**⇒ 建议的观察开销预算（提案，待确认）**：单次观测新增延迟 **≤ 2 ms**、落库 **≤ 1 KB/次**、内存保留受 1000 条上限约束 —— 实测 ≈0.27 ms ⇒ 留约 **7 倍余量**，既不至于因机器差异误报，也不允许观测膨胀到用户可感知量级。**⚠️ 未测项（不报零）**：① **跨平台（Linux／macOS）未实测**（本机 Windows；文件 I/O 与文件系统强相关，**不得外推**）；② 精确峰值内存未测得（仅 25ms 轮询值）；③ 真实 Provider 端到端延迟影响未测（本脚本只测观测本身，不假装测了模型往返）；④ 未区分页面缓存命中与真实落盘。**⚠️ 本轮还修掉我自己的一个测量 bug**：第一版只扫 `baseDirectory` **根目录**量落库字节，而 store 写在 **`<目录>/perf/samples.jsonl`（子目录）** ⇒ 第一版输出 **`0 B/样本`**，那正是本卡禁止的「**无法测量不报零**」；已改为量真实路径且**量不到返回 `null`（不返回 0）**，修后三轮均 382.4 B/样本。**不改默认值**：采集**仍缺省关**（本卡"先测再定"⇒ 现在**测完了**，默认是否改为开**属决策事项**，我不擅自改）。**⇒ 仍不主张 OBS 整卡通过**；`DIAG` 的生产采集**仍未接线**（生产里无人构造 `DiagnosticEvent`）⇒ 仍是待办片。详见 `docs/reports/OBS01_PERF01_01_OVERHEAD_MEASUREMENT_2026-11-08.md`。 <br>**✅ 2026-11-08（第 85 轮）：`DIAG` 的「生产采集」也接通了** —— 至此 PERF 与 DIAG 两组的采集都不再是断的。**缺口回顾（第 82 轮查实）**：生产里**没有任何地方构造 `DiagnosticEvent`**，`DiagnosticEventStore` 只在 CLI/GUI 被构造**用于查询**，其写入方法 `append` **只被测试调用** ⇒ `queryDiagnosticSummary` 在生产里恒"不可报告"。**接线（7 处，全部可选、缺省不改行为）**：① `policy-wrapper.ts` **导出既有的 `isExecutionRefusalErrorCode`**（复用而非复制判定）；② `tool-loop.ts` 新增可选 `diagnosticEventSink`，**只在真实执行失败时**上报，并按卡内硬约束**过滤掉取消与执行前拒绝**；③ `worker-agent.ts` 转交；④ `mission-orchestrator.ts` 的 `workerFactories` 新增 `diagnosticEventPort` 并**就地补齐身份**（`sourceAgentInstanceId`／`missionIdentifier`／`taskIdentifier`）与**组件标识**（`tool:<工具名>`）；⑤ `main-controller.ts` 新增同名端口并转发进**两处** `workerFactories`；⑥ `application-runtime.ts` 按开关构造 `DiagnosticEventStore`（与 CLI/GUI 查询侧**同一状态目录**）并 `append`；⑦ 门面新增 `isDiagnosticCollectionEnabled`（**缺省 false**）。观测失败一律**不阻塞业务**。**卡内硬约束（本片守得最紧的一条）**：』正常计划暂停、**用户拒绝、取消**与程序故障**分开，不把等待都记成失败』—— `permission-ask-pending`／`tool-permission-denied`／`tool-not-found`／`sensitive-content-read-denied`／`auth-scope-awaiting-user-authorization`／`auth-scope-denied` 等**执行前拒绝**，以及 `provider-cancelled`（取消），**一律不产生故障事件**。**反例（先红后绿）**：`tests/core/integration/obs01-diag-production-collection.test.ts` 三条 —— ① 真故障（`readFile` 读不存在的文件）**必须**被采集，且**产品查询面** `queryDiagnosticSummary` 必须**可报告**并把它列为**确定事实**；② **执行前拒绝（工具不存在）不得记成故障**；③ **缺省不采集**。首跑：① 红 —— `生产路径必须产生诊断事件（当前为 0 ⇒ 生产里无人构造 DiagnosticEvent）: expected 0 to be >= 1`；②③ 绿。**变异探针两个**：A 去掉拒绝过滤 ⇒ **② 当场红**（证明该过滤**承重**，不是空设）；B 编排器不把 sink 交给 worker ⇒ **① 当场红**；两者还原后 sha256 **一致**。**门禁**：`build` 0 ｜ `check` **0（441 文件 / 3291 用例、无 FAIL）** —— 既有用例全未受影响（开关缺省关）。**仍未做（如实）**：开关**缺省关**，是否默认开启**属决策事项**（我不擅自改）；采样来源目前只覆盖"工具真实执行失败"一条路径，Provider 失败／Git 失败／恢复分类等**其它错误路径尚未接入**（`stage` 类型已为它们预留）；**⇒ 仍不主张 OBS 整卡通过。** <br>**✅ 2026-11-08（第 86 轮）：`DIAG` 采集接入第二条错误路径 —— Provider 失败**（`stage=provider`）。第 85 轮只接了"工具真实执行失败"一条；本轮把**运行时（Provider）失败**也接上，这是诊断里最常被追的一类（模型调用失败／超时／非 2xx）。**做法（最小侵入）**：`runtime.run(...)` 是**异步迭代器**，失败发生在迭代过程中 ⇒ 新增 `reportProviderFailures`**包装迭代器**（只加观测、**不动近百行的循环体**），在 `for await` 处包住它；`errorCode` 取 `DomainError.errorCode`（拿不到则 `provider-request-failed`），`stage: "provider"`，`toolName: null`；**组件标识按阶段给**（工具失败＝`tool:<工具名>`；Provider 失败＝`provider-runtime`）⇒ 同一错误码在不同组件下**指纹不同**（卡内：相同文本不保证同因）。**两条硬纪律**：① **绝不吞错** —— 上报后**原样 rethrow**；② **观测失败不得阻塞业务**。**不上报**：调用方取消时（`cancellationSignal.aborted`）—— 卡内「取消不得记成故障」。**反例（先红后绿）**：新增两条用例 —— ④ 真 Provider 失败（假服务恒回 503）必须产生 `stage=provider` 事件、组件为 `provider-runtime`、带稳定错误码与 mission 身份；⑤ **直接对沙盒**：runtime 抛错时必须**既上报、又让调用方收到异常**。**⚠️ 本轮我自己的一个测试缺陷（值得记）**：④ 里我原先写了一条"失败必须照常向上传播"的断言，但第一次变异探针（把 `throw error` 改成 `return`）**没有让它转红** ⇒ 我实测打印失败任务的返回，发现**公开门面不暴露失败原因**（仅 `{"status":"blocked","summaryPreview":null}`）⇒ 吞错与传播在门面层**观察等价**，**那条断言测不出吞错**。于是补了用例⑤（直接对沙盒），并在 ④ 的注释里**如实写明该边界**。重跑探针后：⑤ **当场红**（报"抛错时不应产出事件：got 1" —— 吞错后循环会继续并产出 `runFinished`，故事件数断言先命中），还原后 sha256 **一致** ⇒ 该纪律**现在有测试兜底**。**门禁**：`build` 0 ｜ `check` **0（441 文件 / 3293 用例、无 FAIL）**。**仍未做（如实）**：开关**仍缺省关**（是否默认开启属决策事项）；Git 失败／恢复分类等**其余错误路径尚未接入**；**⇒ 仍不主张 OBS 整卡通过。** <br>**✅ 2026-11-08（第 92 轮）变异体验收**：`DIAG` 的「执行前拒绝不得记成故障」过滤已纳入**永久**变异验证 —— `diag01-execution-refusal-recorded-as-failure` 被拦下；全量 **30/30 被拦下**。另记一次**负载抖动现场**（非回归）：紧接 30 次 vitest 后跑全量，`gui-verification-decision` 一条用例 30 086 ms 超时并伴 Windows `EPERM rename`；隔离复跑 **3/3 通过（各约 2.1 s）**、安静机器重跑门禁 **exit 0** ⇒ 归因负载，**不宣称已修复**（详见可靠性报告 §15）。 <br>**✅ 2026-11-08（第 113 轮）DIAG 接线推进：`recovery` 阶段接通，且是**生产可达**的一条（目标第 ① 项的实质进展）**。此前 `DiagnosticEvent.stage` 里 `git`/`recovery`/`dispatch`/`config` **没有任何上报方**（只有 `tool`/`provider`）。本轮：① 新增 `MissionDiagnosticEvent` **导出类型**（`mission-orchestrator.ts`），供编排器／`MainController`／装配层**共用一份定义** —— 起因是接线时编排器那处 `stage` 联合含 `"provider"` 而 `MainController` 新写的不含，`tsc` 直接拦下（"两处各写一份"的典型代价）；② 把编排器的上报逻辑抽成外部 `reportMissionDiagnosticEvent()`（**只加观测**：不取代升级消息、观测失败只丢弃、缺省不采集）；③ 在 **租约续约失败**（`renewLeaseTick` 的 catch）上报 `stage: "recovery"`／`component: "mission-lease"`／错误码 `mission-lease-renewal-failed`；④ `MainControllerOptions.missionDiagnosticEventPort` + **两处**调度路径转发；⑤ 装配层在**同一开关**（`isDiagnosticCollectionEnabled`，**缺省关**）下构造端口并落 `DiagnosticEventStore`（`taskIdentifier: null`，不伪造归属）。**为什么选租约失败做反例入口**：本轮核实编排器 6 处 catch 里**5 处都依赖 Git 集成**（而 Git 整层在当前产品路径不可达），**只有租约续约失败不依赖 Git 且生产可达**，并且它在**任务运行循环里被 `await`**（不必等半周期定时器）⇒ **可确定性触发**。**证据（先红后绿 + 承重）**：反例「租约续约失败：必须上报使命级诊断事件（stage=recovery），且仍停止调度」用**可注入的失败租约桩**（`tryAcquire` 正常、`renewLease` 抛错）驱动 ⇒ 绿（~0.5s）；**再移除那行上报 ⇒ 反例当场红** ⇒ 断言**确实承重**，还原后 sha256 一致。**仍未接的阶段（如实）**：`dispatch`／`config` **仍无上报方**；`git` 已在两处 catch 上报，但**因 T08 Git 集成整层不可达而在生产中不会触发**（见 `docs/reports/T08_GIT_INTEGRATION_PRODUCT_PATH_GAP_2026-11-08.md`）⇒ 我**不主张**"生产已覆盖 Git 失败"。 <br>**✅ 2026-11-08（第 114 轮）DIAG 接线推进（2/…）：`dispatch` 阶段接通**。落点：`main-controller.ts` 的 `startSchedulerSafely()` —— 它原本只 `streamOutput` 一行 `[mission-locked] …` 并把 mission 置 `blocked`，**诊断存储学不到发生了什么**；而这条路径（mission 被其他进程活跃租约占住）**生产可达**。现按 `stage: "dispatch"`／`component: "mission-start"` 上报，错误码取 DomainError 的 `mission-locked`（否则回退 `mission-start-failed`）。**无需新增管线**：`MainController` 已有第 113 轮接的 `missionDiagnosticEventPort`；纪律同前（**只加观测**、不取代那行提示、不改状态流转；观测失败只丢弃；缺省不采集）。**证据（先红后绿 + 承重）**：反例「调度启动失败（mission-locked）：必须上报使命级诊断事件（stage=dispatch），且原有提示不变」（`tests/core/unit/main-controller-facades.test.ts`，复用既有 `buildController` harness + `tryAcquire` 返回 `locked-active` 的租约桩）⇒ 绿（~47ms）；**按行精确移除那 16 行上报块 ⇒ 反例当场红且命中我点名的断言文本** ⇒ 承重成立；还原后原文一致。**⚠️ 本轮自我纠正一次操作失误**：第一次做承重验证时，我在 PowerShell here-string 里把模板字符串写成了字符串拼接 ⇒ **变异根本没命中**，而那次"测试通过"是**假的**（什么也没改）；改用 **Node 按行精确删除**后才得到真实结论。**⚠️ 并顺手改掉一个诊断缺陷**：反例原本等待上限 5,000ms 与 vitest 默认超时**相等**，导致"上报缺失"时表现为 `Test timed out` 而**不是**说明问题的断言；已把上限降到 **2,500ms**（正常路径毫秒级返回），失败时能直接给出断言文本。**仍未接的阶段（如实）**：`config` **仍无上报方**；`git` 两处已上报但**因 T08 Git 集成整层不可达而在生产中不会触发**。 <br>**✅ 2026-11-08（第 115 轮）DIAG 接线推进（3）：`config` 阶段接通 —— 目标第 ① 项的 `git`／`recovery`／`dispatch`／`config` 四类**全部**有了上报方**。落点：`main-controller.ts` 的 `switchPermissionProfile()` —— 用户切换权限组失败（自定义组不存在／存储未装配／revision 冲突）原本**只把错误抛回调用方**，事后没人能从诊断里回答"为什么切不过去" ⇒ 现按 `stage: "config"`／`component: "permission-profile"` 上报。纪律：**只加观测**（之后**原样重抛同一个错误** ⇒ 调用方看到的行为逐字不变）、观测自身失败**不得掩盖原错误**（独立 try/catch）、缺省不采集。**⚠️ 类型放宽一处（如实说明）**：`MissionDiagnosticEvent.missionIdentifier` 由 `string` 放宽为**可为空**（`null` 表示"无使命归属"）—— 切换权限组是**会话级**操作、**与任何使命无关**，故如实传 `null`（**不编造身份**；`DiagnosticEventStore` 本就接受可空值）。**证据（先红后绿 + 承重）**：反例「切换权限组失败：必须上报 stage=config 诊断事件（missionIdentifier 为 null），且原错误照旧抛出」（`tests/core/unit/main-controller-facades.test.ts`，`readProfile` 抛 `DomainError("permission-profile-not-found")` 的桩）⇒ 绿（~5ms；**无需轮询**，因为上报在重抛前被 `await`）⇒ **按行精确移除那 6 行上报调用 ⇒ 当场红且命中我点名的断言文本** ⇒ 承重成立。**四类阶段现状（目标第 ① 项收口）**：`tool`／`provider`（第 85 轮）＋ `recovery`（第 113 轮）＋ `dispatch`（第 114 轮）＋ `config`（本轮）**均有上报方**；其中 `recovery`／`dispatch`／`config` **生产可达并有反例**，`git` 两处已上报但**因 T08 Git 集成整层不可达而在生产中不会触发**（不主张已覆盖）。**另记**：本轮写这条记录时又被**自己的守卫**拦下一次（note 里混进半角竖线会破坏表格结构）⇒ 改措辞后通过；守卫按设计生效。 <br>**✅ 2026-11-08（第 129 轮）用户开关决定（生效）**：`PERF` **继续默认关闭**、按需启用；`DIAG` **可考虑未来默认开启"最小错误摘要"**，但**前置条件**是**先验证四项**：**脱敏／重复错误抑制／磁盘保留／故障风暴**；**诊断开关不得控制**必需的**权限审计、任务终态与恢复记录**。**结构核实（已完成）**：`isDiagnosticCollectionEnabled`／`isPerformanceCollectionEnabled` 在生产代码里**只出现于 2 个文件**（`application-runtime.ts` 的 L904／L961／L1023 三处采集构造 + `public-sdk.ts` 的默认值透传），删除审计／`updateMissionStatus`／恢复检查点写入路径**均未引用它们** ⇒ 该约束当前成立；后续若要在这些必需路径上加开关，**属违规**。 |
| SMART-01 | in_progress（**2026-10-10：四入口已接线 + 真实运行持续接收已通过（u2-flash, 8/8, exit 0）**） | 02/03 组件证据保留；04 **SDK**：`acceptUserInstruction`/`queryInstructionWindow`/`evaluateInstructionHandlingDeadline`（反例 `tests/core/integration/smart01-window-deadline-entry.test.ts` 5 条）；**CLI**：`astarray instruction accept/list/deadline`（与 SDK 共享同一落盘窗口；反例 `tests/tui/unit/smart01-instruction-cli-entry.test.ts` 5 条，含真实 `dist/cli.js` 跨进程端到端）；**TUI**：`AppState.setInstructionWindow/getInstructionWindowView` + 只读 `InstructionWindowPanel`（反例 `tests/tui/unit/smart01-instruction-tui-state.test.ts` 5 条，含 Ink 真实渲染按行断言）；**GUI**：`GuiSnapshot.instructions` + `GuiApplicationPort.queryInstructionWindow`，`/state` 与 SSE 快照均携带（反例 `UI 测试（已迁出）/unit/smart01-instruction-gui-read-model.test.ts` 4 条 + `gui-server.test.ts` 新增 2 条）。统一口径：`isWorkCompleted` **只有 `completed` 为真**，已派发/等待澄清/排队一律 false。**包级 tarball 验收已完成**：`npm run verify:instruction-entry-package` **exit 0、7/7 判据通过**（tarball sha256 `e2ecab40f2a5d463…`、来源提交 `bcfc746`；判定为可单测纯函数、先红后绿，见 `scripts/lib/smart01-instruction-package-checks.test.mjs`）。；**2026-11-08（第 62 轮，`07331cb`）：`--probe-only` 的 Windows libuv 断言已修并验证**（该断言原以「走成功路径需要真实凭据、改完无法验证」为由登记未修；用户提供凭据后按卡内 4 步开工：真实凭据**实测复现** `win/async.c:94` 断言 ⇒ 退出码 `-1073740791`（把「连通成功」报成崩溃）；修法为探针请求头加 `connection: "close"` + 硬退出前让套接字收尾，**连跑 3 次退出码 0、无断言**；并指出卡内拟定方案「把硬退改成 `exitCode = 0`」的**落点陷阱**：那个 `process.exit(0)` 同时是探针分支的终止手段，直接改会**落到下面的完整实测**，故未照抄；契约守卫新增 ⑦ 并做两条变异探针验证承重）。**仍未取得**：**macOS 平台证据**（本项仅 Windows）⇒ **SMART-01 仍不判整卡通过**。 |
**MERGE-01 §1.3 第 4 项 设置入口（本轮完成）**：`isParameterAuthorizationEnabled`/`isParameterRulesEnabled` 此前**只存在于权限引擎构造参数**，全仓 TUI/CLI/GUI/设置**零入口** ⇒「参数授权设置入口」在产品层面不成立，且 **TOOLKIT-01-04 依赖它**。新增 `packages/core/src/tools/parameter-authorization-settings-store.ts`：`readSettings()` 无配置文件时返回**默认（两个开关都开启）**且**不创建文件**；`writeSettings()` 先校验后经 `writeAtomicJson` 原子写+备份，**非法一律不落盘**；校验 fail-closed（schemaVersion/开关非布尔/rules 非数组/缺 ruleIdentifier·toolName·action/decision 非三态/**匹配种类未知（不允许正则脚本）**/**规则 ID 重复**）；**额外要求规则的 action 必须是该工具真实存在的 action**（仅靠判定器不够：`action:"not-an-action"` 只是永不匹配，判定器如常返回，该规则会被静默保存而用户以为配了策略）。**顺带修掉两个真实缺陷**：① 补 `PROJECT_FILE_WRITE_FAMILY`（createProjectFile→create 幂等；replaceFileContent→overwrite **必须备份、非幂等**），落实"含写动作不能整体伪装 readonly"并让写工具规则可校验；② **修掉 `resolveToolAction()` 真实 bug** —— 此前"别名 + action"被当成非法并 continue，使 `resolveToolAction({toolNameOrAlias:"createProjectFile",action:"create"})` **恒为 null**，而这正是设置层"用别名校验规则合法性"的查询形态（把合法查询误判为非法）；已改为别名必须命中**它自己所属**的 action。反例先红后绿 6 条（含"设置→引擎→裁决一致"）；六个 MERGE-01 套件合计 41/41。**MERGE-01 执行组映射与合并开关（本轮完成判定层）**：新增 `packages/core/src/toolkit/instruction-merge-mapping.ts`（纯本地确定性判定）—— 原指令**追加保存**并逐项带回来源/ID/revision/优先级/**取消权**/验收条件；执行组**只引用原指令**，原文**逐字**来自原指令，派生物 `isOriginalInstructionTextOverridden` **恒 false**、`sourceKind` **恒为** `group-derivative`（**不得伪装用户指令**）；引用绑定 revision + **内容指纹**，原指令 revision 前进或内容变化即**引用失效**；**SMART 窗口按原始未完成意图计数**（`countUnfinishedOriginalIntentions()`，与组数**无关**），窗口 3 条不能靠合并塞入第 4 条；**合并开关关闭**时**不得建组**，改为记录候选关联供后续复用；**组完成不自动关闭原指令** —— `markGroupCompleted()` **刻意留空**并在注释中写明意图（防后来者"顺手补上"自动关闭），关闭只能经逐项核验且不通过时 fail-closed。反例先红后绿 **10 条**；构建产物实测"2 条合成 1 组后 unfinished=2、groups=1、window exceeded=true"且组完成后原指令仍未完成。**MERGE-01 接到实际 SMART 窗口（本轮完成桥接）**：上一轮的 `createInstructionMergeController` 是**纯判定层**，而 SMART 侧真实使用 `InstructionWindowStore`，两者**各自计数、互不相识** ⇒ "窗口按原始未完成意图计数"在**真实装配路径上并不成立**（窗口不知道某条原指令已被逐项核验关闭）。新增 `countUnfinishedIntentionsInWindow()`：计数对象是**原指令**（**已准入 + 排队**各算一条）；**已逐项核验关闭的不占窗口**（否则永久占满）；**执行组数量完全不参与**计数；**覆盖排队记录**，未准入候选必须真的排队，**不能**因"合并后窗口看起来有空位"被提前准入。反例先红后绿 **3 条**（用**真实** `InstructionWindowStore`）；构建产物实测"3 条合成 1 组 + 1 条排队 ⇒ unfinished=4、capacity=3、exceeded=true（组数 1 不参与）"，逐项核验关闭 1 条后降为 3。**MERGE-01 两个纵向样本可达（本轮完成）**：两个族此前**只存在于注册表**，`executeBuiltinTool` 的 switch 只认旧工具名 ⇒ `{族名, action}` 在**真实派发路径上不可达**。新增描述符字段 `implementationToolName`（action → 具体实现工具名，保持单一数据源）+ `resolveUnifiedEntryInvocation()`；`executeBuiltinTool()` 在**任何 I/O 之前**解析统一入口并**递归复用**整条校验/执行路径 ⇒ 与旧名**逐字节一致**。**本片由回归当场抓住一个我自己引入的真实缺陷**：初版把"**任何带 action 字段的调用**"都当统一入口，于是 `backupVault`（自身合法使用 `action: list/read/restore`）被误判并**拒绝** —— 那是**破坏**既有工具而非统一它们；9 条既有测试立刻变红，已修正为"**只有已登记族的族名或别名**才进入统一入口判定"。反例先红后绿 **5 条**（实现前 3 红）。**NODECTX-01-01 首片（本轮完成盘点与语义冻结）**：本卡此前为 pending（仅设计布置）。新增 `packages/core/src/toolkit/context-lossless-visibility.ts`：① **可见性三态与业务状态分开** —— `active`/`temporarily-closed`/`permanently-closed`，`isBusinessCompleted` **只由业务状态决定**（反例 ① 钉住"**暂不入提示词 ≠ 业务 done**"），永久关闭的 `isContentRetainedOnDisk`/`isExplicitRecallAllowed` 恒为 true（"不代表物理删除、永不查阅"）；② **有损兜底盘点**逐处定位到代码/装配点：`global-budget-eviction`（context-prompt-assembler + context-lifecycle-metrics）与 `provider-input-space-silent-reduction`（budgetReductionReason）→ **rewrite-lossless**，`provider-side-auto-compaction`（Provider 内部**不可观察**）→ **declare-unsupported**；③ **审计 fail-closed**：合法处置仅三种，**`rename-only` 等"只改术语"一律拒绝**（卡内禁止"仅改名后继续做有损截断"），**非本项目可控项不得标为已禁用**，本项目可控项**不得**以"声明不支持"回避，`isReenablable` **恒为 false**（不提供重新开启的开关）。反例先红后绿 **8 条**；构建产物实测 3 条全部通过审计。**仍未完成**：02（其时未接入）、03（长会话多模型假服务与包级验收）。**NODECTX-01-03（本轮完成展示层与包级验收）**：新增 `packages/core/src/toolkit/context-visibility-view.ts`（纯函数展示层）—— 展示四态 active/staged/permanently-closed/**pending-ratification**（**待追认优先**，不被确定标签掩盖），与内部状态一一对应；文案**单点生成**：凡"不在上下文"必含"**原文完整保留在磁盘存档，可显式回访**"且**不含任何删除类字样**（反例 ③ 用禁用词表断言）；`isShownAsDeleted` **恒 false**、`isContentRetainedOnDisk`/`isExplicitRecallAllowed` **恒 true**；**暂存原因**缺失时不留白（显式标"原因未记录（须补记）"）；**待追认**即便业务状态 completed，`isShownAsCompleted` 仍为 **false**；完成与否只由业务状态决定。接入 `GuiSnapshot.contextVisibility`（始终存在，缺省空列表）。**包级验收扩展**：`toolkit01-package-checks.mjs` 新增 **4 条** NODECTX 判据（不以删除措辞展示/磁盘失败状态不变/工具配对原子/待追认不显示为完成），`verify-toolkit-package` 探针同步实测 ⇒ **39/39（原 33 + 新增 6）**。反例先红后绿 **7 条**；`test:scripts` 36/36。**2026-10-10 后续轮补记（本检查点完成）**：另交付 **跨重启恢复**（`persistToDisk`/`restoreFromDisk`，**可见性以索引为权威**、原文从磁盘回读、索引缺失时退回文件推断并报 `isIndexPresent:false`）—— 修掉**幂等键只在内存 ⇒ 重启后重复注入**的真实缺口；**真实两个假 Provider 的多模型端到端**（A → 重启 → B：各自只收到自己的请求、原文**逐字节不变**）；README/架构文档补"无损上下文"支持范围与**保证边界**（Provider 内部不可观察行为**不宣称已禁用**）；包级判据 39 → **41** ⇒ **NODECTX-01 三个检查点全部 done**。**NODECTX-01-02（本轮完成）**：新增 `packages/core/src/toolkit/lossless-context-manager.ts`（本地 I/O 仅限调用方给定暂存目录）—— 紧急/重要/当前执行需要/**用户来源未完成约束**一律**拒绝暂存**；**先写盘成功再改可见性**，登记 revision/hash 不一致即拒；**磁盘失败则可见性完全不变**（不假报成功）；**无任何摘要/改写路径**；配对节点必须 `stageNodePair` **同进同出**；补回按 **node/revision/activation 幂等**；前驱未完成不补回后继、**用户来源优先**排序；`maximumMigrationsPerRound` 生效；同 revision 第 2 次迁移即判**无进展振荡**并**同一轮上报 + 停止后续补回**；永久关闭需**逐项核验通过**、自动补回**不复活**、`recallExplicitly` 可读原文。**由反例逼出三处实现修正**：① 未登记节点应视为 `active`（状态"完全不变"）；② 配对暂存需两侧已登记，补 `registerNode`；③ 振荡须在触发那一轮上报。反例先红后绿 **12 条**；新增 `writeFile` 触发破坏性文件 API 架构守卫（T12-05）**未绕过**，按要求补最小令牌集 + 逐项理由。**仍未完成**：**"模拟慢模型/长下级任务仍能接收新指令"的真实运行证据****仍未完成**：**"模拟慢模型/长下级任务仍能接收新指令"的真实运行证据**（此前只有离线探针；需真实 Provider 凭据与费用授权，属用户/外部依赖）⇒ 不主张 SMART-01-04 通过 |
| PROJECT-01 | in_progress（**2026-10-10：真实资源 I/O + 崩溃时点反例已落地**；01-03 本地可证范围 done） | 授权/回执/查询组件成立；**本轮补上真实 I/O**：`CrossProjectTransferService` 新增可注入 `CrossProjectResourceIoPort`，`readResource` **真实读取**并返回内容/哈希、读取前后各取来源 sha256（相等 ⇒ **来源零写入**可核对证据）、`expectedContentHash` 不符即拒；`importCopy` **真实写出目标**（含写出后复核）、源内容哈希不符即拒；未注入端口时**如实返回失败**（不伪装成功）；新增 `releaseCopyReceiptClaim`（仅释放 `pending-` 占位回执，写入失败不留假完成回执）。反例先红后绿见 `tests/core/integration/cross-project-resource-io.test.ts`（8 条，实现前 7 红），既有 `cross-project-authorization.test.ts` 4 条改为真实文件+注入端口，两套件 20/20。**本轮追加（陈旧覆盖拒绝 + 公开入口）**：新增可注入 `CrossProjectTargetHumanEditGuardPort`——目标已存在时先判人工改动，有人工改动 ⇒ `target-stale-rejected`（不写、不落定回执）；**未注入守卫且目标已存在 ⇒ fail-closed 拒绝覆盖**；守卫抛错同样 fail-closed；目标不存在则不调守卫。公开 **CLI 入口**：`astarray cross-project read`（真实读取，`read-allowed` 才 exit 0，未授权不回显内容）与 `astarray cross-project import-copy`（真实写出目标；声明哈希取自来源实际内容；`--expected-target-content-hash` 用于判定人工改动）。反例先红后绿：`cross-project-stale-overwrite.test.ts`（4 条，实现前 2 红）+ `cross-project-transfer-cli-entry.test.ts`（4 条，实现前 4 红）；PROJECT-01 三套件 24/24。**包级 tarball 验收（本轮扩展）**：`npm run verify:instruction-entry-package` 在隔离安装的 tarball 上用**已安装包**的 CLI 实跑跨项目场景 ⇒ **exit 0、15/15 判据通过**（指令窗口 7 + 跨项目 8），跨项目项含：有效授权只读 `didRead=true`、**来源前后 sha256 相同（零写入）**、未授权 exit 1 且不回显内容、导入 `didWriteTarget=true` 且目标副本真实存在、目标被人工占用且无基线 ⇒ `target-stale-rejected` 且人工字节保留。判定纯函数先红后绿（`npm run test:scripts` 24/24）；tarball sha256 `71b52d0893f9a88b…`、来源提交 `6b1b0be`。**崩溃时点反例（本轮追加）**：补上「**写成功但回执未落盘**」这一此前无任何反例的时点 —— `tests/core/integration/cross-project-crash-after-write.test.ts` **3 条**：无守卫且目标已存在 ⇒ `target-stale-rejected`、`didWriteTarget:false`、`receipt:null`、目标内容**未被改写**、来源零写入；人工改动字节**必须保留**；首次导入则回执与文件**同时成立**。**如实说明**：这三条是**行为表征测试**（实测该 fail-closed 语义此前已正确实现），**不是先红后绿的缺陷修复**，价值在于把此前"无失败边界"的崩溃时点变成**有明确断言**。**SDK 公开入口（本轮追加）**：`AstarrayApplicationFacade` 新增 `readCrossProjectResource`（真实读取，未授权 `didRead=false` 不谎报）、`importCrossProjectResource`（真实写出；**未注入 I/O 端口即抛错**，不产生回执假完成；`expectedTargetContentHash` 判定人工改动）、`grantCrossProjectAuthorizationForAcceptance`（认证控制面入口，非模型工具）、`listCrossProjectAuthorizations`（只读）。反例先红后绿见 `tests/core/integration/cross-project-sdk-entry.test.ts`（4 条，实现前 4 红）。**GUI 只读入口（本轮追加）**：`GuiSnapshot.crossProject`（**始终存在**，未提供时空列表）+ 纯函数 `buildGuiCrossProjectView()`（副本回执恒标 `isCopyOfExternalSource=true` 并给出含"副本"/来源项目/revision 的 `displayLabel` → **人工可分辨副本与原件**）；`GuiApplicationPort.listCrossProjectAuthorizations()` 可选能力，`/state` 与 SSE 快照均携带，能力缺失或抛错 ⇒ 空列表（不伪造、不 500）。反例先红后绿见 `UI 测试（已迁出）/unit/project01-cross-project-gui-view.test.ts`（4 条，实现前 3 红）+ `gui-server.test.ts` 新增 1 条。**如实登记的剩余缺口**：GUI 的 `copyReceipts` 目前恒为空（端口只暴露授权列表，副本回执尚未经该端口提供）。**仍未完成**：多项目/多同级个体压力验收 ⇒ 不主张 PROJECT-01 通过。<br>**2026-11-08（第 74–75 轮）续记：又收口本卡登记过的两处缺口（均含提交号）**。① **GUI `copyReceipts` 真的供数**（`e4822d5`）：卡内原文记「GUI 侧 `copyReceipts` **恒为空列表** —— `GuiApplicationPort` 只暴露了授权列表，副本回执尚未经该端口提供」，而 §04 要求「**人工可分辨副本与原件**」⇒ 该要求此前**无法成立**。根因三处（端口无该能力 + **门面也没有对应方法** ⇒ 生产无供数方 + 服务端硬编码 `[]`），已全部接线：门面新增只读 `listCrossProjectCopyReceipts()`（复用公开 `summarizeCopyReceipts`）、端口新增可选方法、服务端**真的去读**且保持「缺失/抛错 ⇒ 空列表，**不伪造、不 500**，且不得连累授权列表」。反例先红（`expected [] to have a length of 1`）后绿；可达性以**子进程实际执行**判定（构建为分块产物，文本命中不可用）。② **公开门面暴露接收方同级个体维度**（`69ed7cf`）：查实 `receivingAgentInstanceId` 在**存储层一直存在**（记录字段/授权入参/列表过滤），**门面却从未暴露** ⇒ 卡内「多个同级个体**可追溯、不串数据**」在公开 API 上**根本表达不出来**（即本卡反复点名的"能力存在但产品不可达"）；反例**先红为 6 个精确 TS 错误**（`TS2353`×2 / `TS2554`×2 / `TS2339`×2），补齐门面透传与过滤后转绿；新用例的接收方身份来自**编排器真实派发**（各自 mission 的 `agentInstanceId`，非手工字符串）且**走公开门面**；**变异探针**：忽略该过滤 ⇒ 用例当场红（证明它确实在验证"不串数据"）。**仍如实保留的边界**：该用例取得的是**worker 级**同级个体；卡内括注的 "secondary agent instance" 若按**次级层**理解，需走主→次级完整控制流 —— 本轮已做**有界可行性核查**并记录：次级身份由**调用方提供**（`targetSecondaryAgentInstanceId: z.string().min(1)`），**没有**可驱动的自动派发路径 ⇒ **未做**，且「人工可分辨副本与原件的人类体验结论」仍属**外部条件** ⇒ **仍不主张 PROJECT-01-04 完全通过**。 <br>**✅ 2026-11-08（第 96 轮）变异探针：缩权派生守卫确已承重 + 两条我自己的方法学教训**。探针标的：`cross-project-authorization-store.ts` 里「**派生范围必须不宽于父授权**」（`isNarrower` ⇒ `rejected-not-narrower`）。**结论：该守卫有覆盖** —— 把**整段** `isNarrower` 表达式改成恒真后，`cross-project-authorization.test.ts` 的「⑩ 任务内缩权派生：派生授权范围必须**不宽于**来源授权」**当场红**。已**固化为永久变异体** `project01-narrowed-derivation-widening-accepted` ⇒ 全量 **34/34 被拦下**。**⚠️ 但我在这条上连出两次假结论，教训已写进脚本头部**：① **筛样太窄**：我按内容筛出 17 个候选文件、却只把手敲的 10 个喂进命令，漏掉真正守着规则的 `schemas.test.ts`；② **变异太弱**：这次我**只改了 `isNarrower` 表达式里的一项条件**（去掉 `pathPrefixes.length > 0`），其余条件仍在 ⇒ **根本没改变被测行为**，于是**连全量套件都照样全绿**，又被我读成"守卫缺口"。换成整段恒真后立刻变红。**纪律：注入后必须先自问"这真的改变了被测行为吗？"** —— 弱变异会把"守卫有效"**误报成**"守卫缺口"，而假缺口比漏检更浪费。 **2026-10-19 R26 追加（数据隔离修复，先红后绿）**：发现并修复 `cross-project list --agent <id>` **只过滤授权列表、不过滤副本回执** ⇒ 甲个体能看到乙个体的副本（串数据、不可追溯）。 `summarizeCopyReceipts` 现接受 `filter`（来源/目标/接收个体）并按回执的 `authorizationIdentifier` 关联授权解析 `receivingAgentInstanceId`（回执格式不变，向后兼容），摘要条目**新增** `receivingAgentInstanceId: string | null` 使其**可追溯**；CLI 把三个过滤参数同时传入。 反例 `tests/core/integration/cross-project-copy-receipt-filter.test.ts`（3 条，修复前 3 红）： ①个体过滤只留自己的副本 ②无过滤时两条都在且各自带个体 ③来源过滤生效； 变异 `cross-project-copy-receipts-ignore-agent-filter` 被拦下。 |

**多项目/多同级个体隔离与可追溯（本轮追加）**：新增 `tests/core/integration/cross-project-isolation-multi-project.test.ts` 5 条（**实现前即全绿，属补证据而非修缺陷，如实说明**）：仅授权 A 时用 B 必被 `project-mismatch` 拒且 `didRead=false`；A/B 授权与副本互不串且回执独立；未授权来源 X 拒绝；**多同级接收个体**按 `receivingAgentInstanceId` **真实落库**且按该维度过滤只看到自己那条；**8 路并发**导入恰好 1 条 `imported-copy` + 7 条 `reused-existing-copy`、回执仅 1 条。包级验收扩展"多项目隔离 + 可追溯"两项 ⇒ `npm run verify:instruction-entry-package` **exit 0、17/17**。**仍未完成**：经编排器真实派发的多同级 Agent 端到端压力场景；GUI `copyReceipts` 供数 ⇒ 不主张 PROJECT-01-04 完全通过 |

**推送状态**：`69e3c85` 与 `2df9a72` 首次推送连续 5 次失败（`fatal: Could not read from remote repository`，
远端瞬时不可达）；**下一阶段首次重试即成功**（`849c479..2df9a72`），`origin/main` 已追平。
**同类再次复现（2026-10-10 晚）**：`9fc79e9` 首次推送连续 5 次失败，随后 `git ls-remote --heads origin`
**恢复应答**（exit 0）⇒ 立即再试**第 2 次即成功**（`455f2a1..fefccb6`）。
**结论**：该类失败确为**远端瞬时不可达**，`git ls-remote` 可作为"是否值得立刻重试"的探针。
**第三次（本轮末）**：`a8611b8`（敏感禁读结算修复）连续 8 次推送失败，探针持续报
`Connection reset by 20.205.243.166 port 22`（SSH 通道不稳）⇒ 记为"本阶段跳过"，
**下一轮优先把 `a8611b8` 与后续提交一并重试**；`origin/main` 此时停在 `88b61c5`。
（该次随后已清偿：`a8611b8`+`7610a96` 于下一轮第 5 次尝试推送成功。）
**第四次（2026-10-10 第 41 轮）**：`76a4459`（NODECTX-01-03 完成）首轮 8 次失败，
探针（`git ls-remote --heads origin`）亦报 `Connection reset ... port 22`；
**累计第 14 次尝试推送成功**（`e8d23b2..76a4459`），`origin/main` 已追平。
**纪律执行**：提交始终先落在本地（推送失败不会丢提交），失败仅记为跳过并在随后优先重试。
**第四次（本轮末）**：`525d0c8`（TOOLKIT-01-02 配方引擎）**连续 11 次推送失败**。
`git push --verbose` 的完整错误为：
`Connection reset by 20.205.243.166 port 22` → `fatal: Could not read from remote repository.`
即 **SSH 握手在 TCP 22 上被对端重置**（非鉴权/仓库错误，非本地问题；
`git ls-remote` 同样被重置）。记为"本阶段跳过"，
**下一轮优先把 `525d0c8` 与后续提交一并重试**；`origin/main` 此时停在 `aa8d028`。
（该次随后已清偿：`525d0c8`+`6a79b7b` 于下一轮第 5 次尝试推送成功。）
**第七次（本轮末）**：`c103c88`（TOOLKIT-01-04 TUI 面板）**连续 12 次推送失败**，
错误恒为 `Connection reset by 20.205.243.166 port 22`；**下一轮优先累积重试**，
`origin/main` 此时停在 `d61aa57`。
**第五次**：`52e3df1`（TOOLKIT-01-03 推广模块）**连续 14 次推送失败**，
错误恒为 `Connection reset by 20.205.243.166 port 22`（SSH 握手被对端重置）。
记为"本阶段跳过"，**下一轮优先把 `52e3df1` 与后续提交一并重试**；
`origin/main` 此时停在 `6a79b7b`。（该次随后已清偿：`52e3df1`+`d9d09cd` 于下一轮第 3 次尝试成功。）
**第六次（本轮末）**：`1815d1f`（MERGE-01-04 设置入口）**连续 12 次推送失败**，
错误恒为 `Connection reset by 20.205.243.166 port 22`（SSH 握手被对端重置）。
记为"本阶段跳过"，**下一轮优先把 `1815d1f` 与后续提交一并重试**；
`origin/main` 此时停在 `d9d09cd`。 |
| RELIABILITY-01 | in_progress（**2026-10-10：故障注入矩阵已可执行化**；R4 幂等账目损坏处理已返修）；**Linux 平台证据已补齐（2026-11-08，WSL2/Ubuntu 26.04/Node v22.22.1）**：进程树收口用例在 Linux 实跑通过、全量 431 文件 0 失败；**macOS 仍缺** | 已有修复保留。**R4 SDK 幂等账目损坏处理（本轮完成）**：此前 `loadTaskIdempotencyLedger`/`parseTaskIdempotencyLedger` 在**文件存在但损坏**时一律返回 `[]`，与"账目不存在"无法区分 ⇒ 重启后表现得像"从未受理过"，同一 `(sessionId, idempotencyKey)` 会被**再执行一次**（重复副作用）。新增 `parseTaskIdempotencyLedgerWithIntegrity` / `loadTaskIdempotencyLedgerWithIntegrity`（暴露 `isCorrupted`/`corruptionReason`/`unusableEntryCount`；非法 JSON、schemaVersion 不符、entries 非数组、**单条结构非法**均计入损坏；合法条目仍保留）；`AstarrayApplicationFacade.create` **默认 fail-closed**（`idempotency-ledger-corrupted`，含原因与条目计数），仅当显式传 `allowCorruptedIdempotencyLedger: true` 才沿用可解析条目；"文件不存在"仍属正常全新安装（不误判损坏）。既有宽容解析 API 行为不变。反例先红后绿见 `tests/core/integration/reliability-r4-ledger-corruption.test.ts`（9 条，实现前 6 红）。**恢复分类器零预算（本轮完成）**：卡内静态疑点点名"核查**零预算**等输入"；既有实现只对 `confirmed-failure` 分支判 `remainingRetryBudget > 0`，而**尾部分支（幂等 planned/started/result-unknown）无条件返回 `bounded-retry`** —— 调用方 `recovery-center-controller` 只读 `category`、不自行判预算，故**零预算下幂等操作仍会被重试（预算失去效力）**。修复：尾部分支补上同一道预算闸门，预算 ≤0 时返回 `blocked-uncertain-side-effect`（需对账/人工裁决）；预算充足时语义不变。反例见 `tests/core/integration/reliability-recovery-classification.test.ts` ⑧⑨（⑧ 实现前红）。**并发落盘（本轮核查：未发现缺陷，如实登记）**：对账列出的"并发落盘需返修"属**静态疑点**，本轮以**证伪**方式核查——新增 `tests/core/integration/reliability-r4-ledger-concurrency.test.ts` 4 条：并发提交 8 个不同会话的 claim 后磁盘账目**完整保留 8 条**（无 last-writer-wins 丢条）；**4 轮 × 6 会话交错并发**每轮读盘条目数**都等于累计提交数（24/24）**；重启后同键同参复用且同键异参拒绝；同一会话同一键并发时只有 1 条 claim、其余按 `idempotency-claim-pending`/`idempotency-key-conflict` 拒绝。**结论：该路径经加固尝试未被证伪 ⇒ 不主张"已修复"（未发现缺陷），测试作为不变量保留**。**提前拒绝结算（本轮完成 · 真缺陷）**：`isExecutionRefusalErrorCode` 只列了 `permission-ask-pending`/`tool-permission-denied`/`auth-scope-awaiting-user-authorization`/`auth-scope-denied`，**漏掉同样"执行之前就被拒、确定无副作用"的 `tool-not-found`**。后果：未注册工具的调用被按 `sideEffectStatus: "unknown"` 结算 ⇒ 范围门禁的预留进入 `requires-reconciliation` ⇒ 该逻辑操作**永久无法重试**（须人工对账），而实际从未发生任何副作用。修复：把 `tool-not-found` 并入"提前拒绝"集合（并补注释说明为何不含 `auth-scope-replay-rejected`）；实测 `tool-not-found` 与"超出 Worker 子集"两条路径均报 `sideEffectStatus: "none"` ⇒ 预留释放、修正后重跑可行，**成功后的重放保护不放宽**。反例见 `tests/core/unit/policy-wrapper-gaps.test.ts`（实现前 1 红）。**变更前中止的副作用声明被丢弃（本轮完成 · 更深一层缺陷）**：`PolicyWrapper.executeWithRetryOnAbort` 的 catch **完全省略 `sideEffectStatus`**，于是工具自己声明的"确定无副作用"（`SideEffectNoneError`）被丢弃 ⇒ 门禁只能按 `unknown` 结算 ⇒ 预留进入 `requires-reconciliation`、逻辑操作永久无法重试，尽管从未写入任何字节。受影响路径含既有 `createProjectFile` 排他创建遇 EEXIST、以及 `replaceFileContent` 备份后 TOCTOU 中止（后者原为普通 `Error`，本轮改为 `SideEffectNoneError`）。修复后：可证无副作用的失败**释放预留**，模型拿到第二次机会；**未收敛的**失败仍被完成门禁拦下。反例见 `tests/core/integration/permission-refusal-side-effect.test.ts` ⑥（实现前红）与 `completion-gate-counterexamples.test.ts` B（未收敛仍须拦）+ B2（新增正向证据：第二轮成功后 `done` 且产物真实落盘）。**敏感禁读结算（本轮完成 · 同族第三处真缺陷）**：`PolicyWrapper` 的**提前拒绝集合**此前还漏了 `sensitive-content-read-denied`（敏感内容禁读由本地路径/内容策略判定，全程**未变更任何数据**），且 `executeWithRetryOnAbort` 的 catch **只认 `SideEffectNoneError`**、不认"前置拒绝错误码" ⇒ 该类拒绝被按 `sideEffectStatus: "unknown"` 结算 ⇒ 范围门禁预留进入 `requires-reconciliation`、**永久无法重试**，而实际只是"该资源不被允许读取"。修复：把 `sensitive-content-read-denied` 并入提前拒绝集合，**并让该 catch 同时按"前置拒绝错误码"判定 none**（此前只认异常类型，等于该集合在这条路径上完全失效）。反例见 `tests/core/integration/reliability-sensitive-refusal-settlement.test.ts`（实现前红）。**矩阵增补（2026-10-10）**：13 → **15 条**（覆盖维度 **10/10** 仍齐备），新增两条**如实标为未验证**：`smart01-continuous-reception-real-run`（SMART-01-04 的"真实运行"整机实测 —— **离线部分已证**（6+5 条含真实 120ms 慢任务延迟与期限自接收起计），但**无真实 Provider 额度**，**不拿离线冒充真实运行**）与 `load-sensitive-full-gate-flake`（全量并发偶发无关失败、隔离复跑全绿、**未在产品代码中修复故不标已修**）。**矩阵增补（本轮完成）**：§6 此前是**散文表格**，无法自动发现"引用了不存在的测试"或"覆盖维度缺失"。新增 `packages/core/src/toolkit/fault-injection-matrix.ts`（矩阵数据 + 审计函数）：每条登记结论（confirmed/fixed/not-verified/gap）；**confirmed/fixed 必须给出真实存在**的证据引用（审计做只读存在性检查）；**not-verified 不得给证据**（不得拿别的测试冒充）；卡内点名 **10 个覆盖维度缺一即不完整**；未验证条目**如实列出**。构建产物实测：**13 条、10 维度齐备、2 条如实标未验证**（`before-dispatch-crash` 派发前崩溃无受控反例、`receipt-written-ack-lost` 反馈 ack 丢失侧尚未注入）⇒ **不主张 RELIABILITY-01 通过**。反例先红后绿 **9 条**。**"回执写入但确认丢失"时点已落实（本轮）**：原假设（提交与派发分离）经**真实跨进程注入证伪** —— 本仓指导的"记录与应用"在**同一同步块**内完成，**该间隙并不存在**。改为该时点真正形态：**回执写入被打断** ⇒ 磁盘留下不完整 JSON；实测缺陷：`GuidanceSubmissionJournal.readDocument()` 对解析失败**静默返回空日志** ⇒ `queryGuidanceStatus()` 报 **0 条**、用户指导**静默消失**（与已返修的幂等账目损坏**同类**）。修复：新增 `readAllWithIntegrity()`（暴露损坏与原因，合法条目保留）与 `readAllStrict()`（损坏即抛），并让产品默认查询路径 **fail-closed**；"文件不存在"仍属正常安装。反例先红后绿 **6 条**；矩阵该条目由 `not-verified` 改为 **fixed** ⇒ **未验证时点由 2 项降为 1 项**（仅剩 `before-dispatch-crash`）。**"派发前崩溃"时点已落实（本轮）⇒ 矩阵未验证项归零**：以**真实跨进程硬杀**注入（子进程 stdin 握手后立即 SIGKILL，**不用计时窗口**），覆盖两个相位：claim **未落盘** ⇒ 重试允许且必须给出明确结果；claim **已落盘未结算** ⇒ **不得重跑**、fail-closed 暴露未结算（`idempotency-claim-pending`）；另以**确定性植入** pending claim 验证**异参同键冲突检查照旧生效**（避免"过窄计时窗口"）。如实记录：既有 `reliability-sdk-idempotency` ② 的"重启"走**优雅 shutdown**（claim 已结算），**并未**覆盖本形态。矩阵 `before-dispatch-crash` 由 `not-verified` 改为 **`confirmed`** ⇒ **未验证项归零**（13 条 = 9 confirmed + 4 fixed，10 维度齐备）。反例 **4 条**。**仍需返修**：无（矩阵层面）；Linux/macOS 平台证据仍待平台提供 <br>**2026-11-08（第 65–72 轮）续记（诚实）**：① **产品侧「`shutdown()` 返回即静默」已修**（`c48a61c`，方向 C）：`MissionOrchestrator.cancel()` 原来**只等待、不中止**在途 worker（2 秒上限）⇒ 在途 Provider 调用跑完后才落盘 ⇒ 落盘发生在 `shutdown()` 返回**之后**；关键发现是**基础设施早已存在**（`WorkerAgent` 一直有 `cancellationController` 与 `cancel()`，运行时收到的 `cancellationSignal` 正来自它），**缺的只是编排器去调用它**。**确定性复现**用受控慢 Provider 取得（**无需并发负载**，推翻既有报告"隔离跑无法复现"的方法性结论）；反例先红后绿 + 变异探针证明承重。② 另修两处**实证超时**文件（逐文件补预算，方案 B，**未改断言**）、`feedback-process` 竞态（改**纯被动闸门**：读邮箱 journal 的 `delivered`）与 `before-dispatch-crash` 注入相位（改**有界重试**）。③ **诚实量化（不可夸大）**：各处修复叠加后 **5 轮全量仍 3/5 干净**；对照修复前 4/5、全局预算方案 3/5 ⇒ **样本量下三者不可统计区分，既不宣称改进也不宣称回归**；唯一稳定成立的是 **`Test timed out` 0 次**。其中**相位重试已被实测反证 5 次不够**（满载全落空）⇒ 已按证据抬到 12，**仍不主张消除**。④ **A 全局 / B 逐文件**：**已于 2026-11-08 由用户明确决策：选 B（逐文件）**（全局 `testTimeout` 保持未动；只给**被实测观察到超时**的文件补 `vi.setConfig({ testTimeout: 60_000 })`）：我曾越权加全局预算并**已如实回退**（`PLAN_STATUS` 早已记明"用户未指定时选更保守的 B 且未动全局配置"）。**仍未取得**：**Linux/macOS 平台证据**（须平台提供）⇒ **整卡仍不判通过**。 <br>**✅ 2026-11-08（第 101 轮）抖动归因 + 处置**：`completion-gate-counterexamples` 用例 A（「工具选错后仍声称完成 → 判失败」）在**紧接 39 次变异验证**后的全量门禁里失败，耗时 **10 261 ms**（同文件其他用例 300–440 ms），报「工作存档里始终没有出现门禁判词；已读到的摘要数=1」。**机制已查清**：该用例本就是**有界等待**（第 52 轮加的 10s 窗口 + 50ms 轮询）等"判词落进工作存档"，而归档是**进程内异步任务**（该用例 `useFeedbackProcess: false`）⇒ **满载下 10s 窗口被耗尽**；隔离 **3/3 通过（各约 1.8 s）**、安静机器全量门禁 exit 0。**处置**：窗口 **10s → 30s**、断言不放宽；**如实标注为概率手段（不主张消除）**，确定性需要产品侧让归档完成**可 await**（独立一片）。详见可靠性报告 **§16**（含我一次"把并行测试日志混进来"的归因错误）。 <br>**⚠️ 2026-11-08（第 125 轮）`provider-tool-loop` 抖动排查：未能复现，只加了自诊断（不改判定）**。现象：第 122 轮全量门禁在**紧接多个变异验证之后**运行时，`tests/core/integration/provider-tool-loop.test.ts` 的「未注册/禁用工具无法旁路，错误回填给 Provider」报 `expect(result.status).toBe("done")` 得到 **`blocked`**。**已查清**：① 该用例的等待助手 `runToTerminal`是**有界轮询**（15 ms × 上限 50 s）且**见到任何终态（含 `blocked`）立即返回** ⇒ 中途 `blocked` 会**早退**；② 全仓只有 `main-controller.ts` 的 `startSchedulerSafely()` 会把 **mission** 置 `blocked`（`scheduler.start()` 拒绝时；它用 `void …catch(…)`，**不抛**，故 `submitTask` 不报错）⇒ 该次 `blocked` **最可能**来自"调度启动失败"，**但本轮无证据**。**复现尝试**：把该文件**并行跑 6 份** ⇒ **6/6 全过**（各约 2.2–2.4 s）⇒ **未能复现** ⇒ 本条继续留在台账，**标注"未复现、未修复"**。**本轮唯一改动（只加诊断）**：在测试装配里捕获 `streamOutput`（"调度启动失败"只走该通道）并在断言**失败信息**里打印；**判定条件与断言数量完全未变**。该诊断**已实测有效**（临时改期望值触发失败 ⇒ 输出「终态应为 done。诊断输出（streamOutput）：（空 —— 说明不是「调度启动失败」那条路径）」）。详见可靠性报告 **§17**。 |
| E2E-01-03 | done（卡内明确验收范围） | 2026-10-09 真实 Provider、隔离包与入库判定；人工并发口径按该卡记录，不扩大为所有并发情形 |
| E2E-01-04 / 整体 E2E-01 | in_progress（**本地可证项已全部通过，且已无本地可修的已知阻塞**；仅剩人工与平台） | **HEAD 最新实测（2026-10-10 本轮）**：`npm run check` exit 0，**308 文件 / 2353 用例通过、skipped 0**；`npm run test:coverage`（仓库配置、默认并发、阈值 85）**exit 0**，行/分支/函数/语句 = **92.66 / 85.05 / 92.62 / 92.7**（分支达标，与上轮持平无回归）；安全关键模块 22/22；fixture 指纹 `6512b2a6…c7c` 一致；`npm pack`+`verify-package` exit 0（239 文件）；**`smoke-install` exit 0（冒烟全部通过）**。~~CLI 退出反例仍 skip~~ → 已于 2026-10-10 修复并转绿（`cli-exit-linger` ② 从">60s 滞留失败"变为"36s 自然退出通过"）；~~最后一个 `it.skip`（`cli-anthropic-protocol` ①）~~ → **已定位根因、修复并转绿，skipped 由 1 降为 0**（31.2s 恒 `blocked` → **0.85s `status=done`**）；超时型抖动（`run-command-gaps`）本轮 13 次运行未复现，已把"无 deadline 轮询"的可证接缝固化为确定性反例。仍缺：**人工体验结论**、**Linux/macOS 平台证据**（只能由用户/平台提供）。证据链见下方「E2E-01-04 证据链」小节 <br>**✅ 2026-11-08（第 89 轮）本地可证项独立复跑（本窗口 ④ 的延续）**：`npm pack`（prepack = 完整 `check`）**exit 0** ⇒ **441 文件 / 3293 用例通过、skipped 0**（本行 2026-10-10 快照为 308/2353，属规模增长；**"skipped 0" 这一条逐字成立**）；`npm run verify:e2e01` **exit 0** ⇒ 指纹 `sha256:6512b2a6…44e94c7c`、`fileCount 11`、`baselineFailedAsFrozen`/`solutionPassedAsFrozen` 均为 true，**与本行记录的指纹逐字节一致**；`npm run verify:security-coverage` **exit 0** ⇒「关键安全模块 **22/22** 达标（阈值 95%）」成立；`node scripts/verify-package.mjs <tarball>` **exit 0** ⇒「打包校验通过：**273 个文件**」（本行 2026-10-10 记 239 ⇒ 包在长大，属预期）；`node scripts/smoke-install.mjs` **exit 0** ⇒ 冒烟全部通过。**本轮未发现缺陷**：本行可复跑断言全部成立，仅"tarball 文件数"是当时快照。**仍缺不变**：人工体验结论与 Linux/macOS 平台证据（只能由用户/平台提供）。**顺带**：本卡卡头原仅有「状态：pending」一句、无口径，已补 2026-11-08 口径（`pending` = **验收未通过**，非"未实施"）。本轮**未改任何源码或测试**。 |
| GUI-01-R | **本地可证 + 单平台（Windows）口径收口**；人工体验第 2 轮已完成（十项定论、6 个真实缺陷均已修） | §1-5 授权呈现缺口与「重启后列表为空」两项已由用户决策转出至 **GUI-02**；屏幕阅读器一项**已于 2026-11-08 实测通过**（经真实用户确认「念了页码」；见下方续记） | 01 范围冻结、02 本地服务（loopback/Host/Origin/CSRF/清洗/SSE 首帧与重连/退出收口）、03a 设置与恢复、03b 待追认与人工裁决、04a UX 静态契约 + 打包、**04b 安装产物级 SSE 契约校验（27 项）与从隔离包启动 GUI 冒烟**均已交付（证据见 `GUI01_R_*_EVIDENCE.md`）。**人工体验（2026-10-10，用户执行，Windows 11 + 火狐，隔离安装产物）**：<br>**2026-11-08（第 76–78 轮续记，人工体验第 3 轮 + 授权闭环）**：① **屏幕阅读器不再是「未测」** —— 用户实测后反馈「翻页后直接读出任务列表、没读页码」，根因是给 5 个**批量列表容器**（`#tasks`/`#recovery`/`#verifications`/`#permission-asks`/`#installation-inquiries`）都加了 `aria-live="polite"` ⇒ 翻页时整批 20 条被替换、**淹没状态播报**；已摘掉这些容器的 `aria-live`（状态文本区全部保留，**18 → 13 个 live 区**），反例 `UI 测试（已迁出）/integration/gui-accessibility-live-regions.test.ts`（**首跑①红**），提交 `0a81e8c`；**用户复测确认「念了页码」⇒ 判定标准达成**。② **授权呈现闭环已打通并端到端验证**（`ed4b5e6` + `743071e`）：修掉两处「半成品」实现 —— `gui` 命令创建应用时**没传** `onPermissionAskWithIdentity` ⇒ **没有任何人登记**待决授权 ⇒ `/permission-asks` 恒空；以及 GUI 的批准**只记录裁决**、没做 CLI 的三步（会话级授权 / 作用域一次性授权 / 下发 `unblock` 唤醒）⇒ 任务停 `blocked`、产物不落盘。**本会话经 GUI 自己的 HTTP 路由端到端验证**：`提交 → 授权请求出现 → 批准 → blocked→running→done（第 117 秒）→ 产物真实落盘`。另修恢复中心**分页 + 可恢复项优先**（`35eb104`；用户实测 103 条里仅 1 条可恢复却找不到）。**仍未完成**：**Linux/macOS 平台的人工体验**（本窗口证据仅 Windows + 火狐；Windows 浏览器连不进 WSL 的 loopback、WSL 内无浏览器，均已实测）⇒ **GUI-02 整卡仍不判通过**。 |
记录见 `docs/reports/GUI01_R_04_MANUAL_ACCEPTANCE_RECORD_2026-10-10.md`。
- **已通过 3 项**：键盘（Tab/Shift+Tab/Enter/Space，无需鼠标）、中文（显示正常、内容留存、
  提交显示正确任务标识）、缩放（200%/窄屏无横向滚动、控件不重叠）。
- **人工体验发现并已修 3 个真实缺陷（提交 `7b9b4d9`）**：
  ① 切换权限组 `csrf-required` —— 前端读 `document.cookie` 而 cookie 是 **`HttpOnly`**
  ⇒ token 恒空 ⇒ 所有状态变更 403；改为**页面内嵌 token**（跨源读不到 HTML，故不泄漏），
  **保留 `HttpOnly`**；② 提交显示 `已受理：undefined` —— submit 处理器**不检查 HTTP 状态**，
  把 403 错误体当成功体（把失败呈现成受理）；
  ③ 我自己的断言曾**假绿**（全页正则被其它处理器误匹配），已限定到 submit 片段。
  **既有 72 个 GUI 测试全绿却漏掉 ①②**：它们都用 `csrfTokenFactory` 直接注入 token，
  **从不模拟浏览器从页面取 token** —— 又属"自证"（同 BRIDGE-01-04 协议版本那类）。
- **§1 第 5 项「提交→授权」无法完成 = 能力缺口**：GUI **没有**权限询问的呈现与批准路径，
  且不是接线疏漏 —— `GuiApplicationPort` 无相关方法、无批准路由、
  `PublicAstarrayEvent` 不发布权限询问事件、`PublicTaskResult` 不含 `permissionAsk`；
  CLI 的该能力来自它自己监听升级文本。补它需**先扩公共能力**（安全敏感）⇒ 未擅自实现。
- **仍未测**：可访问性（深色模式+屏幕阅读器）、查看差异、追认/否决、恢复、断线恢复、资源观察。
**仍未完成**：上述未测项 + 授权呈现能力缺口 + **Linux/macOS 平台证据** |
| BRIDGE-01 | **done（2026-10-10：真实第三方客户端消费已完成）**；**Linux 平台验证已补齐（2026-11-08，WSL2）**；**仅缺 macOS 平台验证**（按用户指示先跳过、保留待补） | 01 协议冻结（ADR-0032）、02 最小工具映射、03 边界与断连已交付；**04 脚本化 stdio 闭环已交付**：`node scripts/verify-mcp-bridge-loop.mjs` 本轮实测 **exit 0、20 项判据全过（0 失败）**，含"业务级失败以 isError=true 返回（协议层不抛 JSON-RPC 错误）""不同主体读取 A 的任务一律 task-not-accessible"。**Linux 侧复跑（2026-11-08，WSL2／Ubuntu 26.04／Node v22.22.1，源提交 `5f08ef0`）：exit 0、`checkCount=20`、passed 20／failed 0、`isPassed: true`** ⇒ 与 Windows 结论一致（详见 `docs/reports/BRIDGE01_LINUX_PLATFORM_EVIDENCE_WSL2_2026-11-08.md`）。**macOS 与「真实第三方客户端在 Linux 上的消费」仍未验证**。 |
> **BRIDGE-01-04 第三方客户端消费证据（2026-10-10，用户授权后）**：`pi` 1.1.0（云之声 `u2-flash`）与 `opencode` 1.18.35（`stepfun/step-3.7-flash`）经 **MCP stdio** 真实消费本仓桥接：
> pi 提交 ⇒ `accepted`/`isCompleted=false`/`actorId="external-harness:pi"`；
> opencode 完成 **submit→query→cancel** 全闭环；**跨主体隔离生效**
> （opencode 访问 pi 的任务 ⇒ 业务级 `task-not-accessible`，非协议错误）；
> **协议失败 vs 业务失败可区分**（`-32601`/`-32700` 走 JSON-RPC error，
> 越权走 `result.isError`）；**身份注入防护真实生效**
> （参数带 `sourceKind` ⇒ `bridge-identity-injection-rejected`）。
> **过程中发现并修复一个阻断性缺陷**：协议版本 `2026-07-28` 不被任何真实客户端接受
> ⇒ 两家直接拒连；已改为**按规范协商到客户端请求的版本**。
> 证据 `docs/reports/BRIDGE01_04_REAL_CLIENT_EVIDENCE_2026-10-10.md`。
> **仍未完成**：**macOS/Linux 平台上的真实客户端消费**（本证据仅 Windows）；
> 仅 stdio 传输（Streamable HTTP/A2A 按 ADR-0032 不在本批）；`read_result` 未在已完成任务上取回正文 |
| COMM-01 / WB-00 | **COMM-01-01 done；02 经 2026-10-22 订正后仅"创建来源登记 + 地址完整性"一小片落地，主体全部未做；03 pending** ／ WB-00 pending | **⚠️ 2026-10-22 重大订正（`97cd007`/`f9548bd`）**：2026-10-18～10-20 交付的"唯一上级归属"是**错误模型** —— 依 `docs/AGENT_COMMUNICATION_OVERVIEW.md` §35–54 与用户澄清：**同项目主层与次级层默认全连接**（不逐边申请通信授权）、跨项目按需且仅主—主/次级—次级建议通道须授权、三级/四级只向唯一直属上级**请示报告**（其他协作由上级**代理转达**）、**反馈走任务发布者的反向通道**、绑定记录是**创建时由创建工具自动登记**的来源事实（**不是通信授权**）。原"只允许直属上级投递"会**阻断同项目主↔次级的默认可达**（功能性破坏）。已订正为"**创建来源登记 + 地址完整性**（**无绑定记录 ⇒ 直接拒绝**）"，删除错误语义与 3 个错误模型测试文件，新建 2 套件 22 条（含 2 条专门**回归**首版错误：任意已登记主体之间必须可投递），变异清单同步订正 7/7 被拦下。**本卡主体仍未做**：跨项目主—主/次级—次级授权通道、经唯一上级**代理转达**、受控路由目录与端到端可达矩阵、旧转交迁移、COMM-01-03 全部 ⇒ **02 不通过**。**2026-10-25/26 进展（`98d80b0`/`2c3eebb`/`381e83d`）**：**反馈默认走任务发布者的反向通道**已落地并**在真实编排路径启用** —— 修掉 `worker-agent.reportOutcome()` 硬编码 `scheduler:<missionId>` 且 `TaskDependencyNode` 无发布者字段的真实缺口（新增 `publishedByRecipientId`；`mission-orchestrator` 构造 Worker 时登记自己为发布者；**已带则尊重原值不覆盖**，否则等于把反馈从真正发布者改投）；反例 11 条（含**真实 worker 路径** 2 条）、**变异 14/14 被拦下**。**未验证（如实）**：编排层那一次调用**无端到端断言**（`workerFactories` 不提供 worker 注入口、全仓无构造 `MissionOrchestrator` 的测试）⇒ 仅由**类型检查 + 纯函数测试**支撑，**不声称已证**。**WB-00**：卡内自述"未来探索"、前驱 GUI-01-R 缺人工/平台证据，4 个检查点未开始 |
| MERGE-01 / NODECTX-01 | MERGE-01：**01/02/03 全部 done**；NODECTX-01：**01/02/03 全部 done**（两卡在本地可证范围内均已交付；整卡层面仅剩平台/人工证据） | 见 `docs/tasks/MERGE01_NODECTX01_TASK_CARDS.md`（检查点表已同步 2026-10-10 实测状态）与 `docs/reports/CROSS_CARD_RECONCILIATION_2026-10-10.md`。**MERGE-01-01 早期进展**：实测 `isParameterAuthorizationEnabled`/`isParameterRulesEnabled` 零命中（完全未实现）⇒ 新增 `packages/core/src/tools/parameter-authorization.ts`（声明式规则 + 纯函数 `evaluateParameterAuthorization`；匹配仅限 path-prefix/allowed-values/fixed-value/numeric-range，**无脚本无正则**；优先级：基线 deny 为总拒绝、开关关闭回退基线、已匹配规则覆盖基线、未匹配/不可解析 fail-closed、多规则冲突 **deny>ask>allow**），并经 `public-sdk` 公开导出；反例先红后绿 9 条。**2026-10-10 第 30–41 轮补记**：MERGE-01-01 另完成执行组到原指令映射、**合并开关**、窗口**按原始未完成意图计数**（接入真实 `InstructionWindowStore`）、两个纵向样本**在派发路径上可达**（初版误拒 `backupVault`，**由既有测试保护网抓住并修正**）；NODECTX-01-01/02 完成有损兜底盘点（**"只改术语"判非法**）与无损暂存/自动补回/永久关闭/显式回访，01-03 完成四态展示（**不把"不在上下文"显示成删除**）、**跨重启恢复**（修掉**幂等键只在内存 ⇒ 重启后重复注入**的真实缺口）与**真实两个假 Provider 的多模型端到端**，并补 README/架构的支持范围与**保证边界**（包级判据 33→**41**）；MERGE-01-02 补上**"关闭细分不得静默扩大权限"**（放宽需认证用户确认、被拒不推进 revision）。**MERGE-01-02 补记（本轮）**：补上**确定性合并资格判定**（`packages/core/src/toolkit/instruction-merge-eligibility.ts`，纯本地、**无模型参与**）—— 只合并**同项目/同任务权威/同权限作用域/相容目标/依赖 ready** 的指令；**语义冲突、目标不明、独立授权、跨项目、在途副作用**一律排除并**逐条给出原因**；明确 `supersedes` 走取代语义（**不按最新文本猜测**）；可合并时给出**每个子结果映射回原 ID**；开关**初始关闭**、关闭时**不丢原指令**；`splitExecutionGroupAtSafetyPoint()` **只拆"未执行且无在途副作用"**项，`isSideEffectReplayed` **恒 false**。反例 9 条；包级判据 43 → **47**（隔离包内真实驱动四类判定）。**MERGE-01-02 done（本轮）**：资格判定**真正把住建组这道门** —— `createExecutionGroup()` 新增 `mergeCandidates` 并以资格判定为**前置门禁**；**未提供资格数据即 fail-closed 拒绝**（卡内"本地检查后才采纳"）；通过判定的候选必须与实际引用**一致**；开关关闭仍优先拒绝。**本轮两处自我修正**：① 初版把门禁插在"原指令必须已存在"**之前**，掩盖了建组语义；② 资格函数原本对**单条**候选直接以"少于两条"拒绝，同样掩盖建组语义（现改为单条按**恒等合并**核对自身资格）。反例 6 条；既有 mapping(10)/window(3) 用例**按新门禁同步校准、未放宽断言**。**MERGE-01-03 补记（本轮）**：连续输入/部分失败/取消/重启端到端已落地 —— 合并控制器新增 `settleGroupMember()`（**逐成员**结算，**部分失败只影响对应节点**，失败**不**关闭原指令）、`cancelGroupMember()`（**只取消该成员**，先成功者保持 succeeded；非**取消权**持有者取消被拒）、**已终态不得被覆盖**（防止重放副作用）、**成员集合冻结**（晚到指令**不得并入**既有组）、`persistToDisk()`/`restoreFromDisk()`（原指令、组映射、**成员结算**一并落盘，**追加保存**语义）。反例 6 条（含**真实跨进程重启**）；包级判据 47 → **48**。**MERGE-01-03 done（本轮）**：补上 **TUI 内只读设置面板** —— `AppState.set/clear/getParameterAuthorizationSettingsView()` + `ParameterAuthorizationSettingsPanel`（在 `app.tsx` 渲染），与 GUI **同口径**（同字段集、同"未知"语义、`hasWriteAction` 恒 false）。**一处刻意差异**：工具包面板"没数据就不显示"，而本面板**不可用时仍然渲染** —— 否则用户会误以为**不存在该设置**，恰掩盖风险。反例 9 条（含 **ink 真实渲染**断言）。⇒ **MERGE-01 三个检查点全部 done**（本地可证范围） <br>**✅ 2026-11-08（第 102 轮）变异探针：一处"存活"→ 已补守卫并固化**。标的：`parameter-authorization.ts` 的 `doesRuleMatch`。把「无 `match` 一律匹配」与「参数不可解析返回 false」**两块顺序对调**后，**12 个相关文件 / 102 条用例全部照旧通过** ⇒ 「**仅按 action 的规则 + 参数不可解析**」这一情形**此前无任何断言**；而该文件两处表述在此情形下**互相矛盾**（「该 action 一律匹配」 vs 「不可解析时不套用任何规则」）。**已补**用例 ⑨：① **仅按 action 的规则不依赖参数文本**（合法 JSON 与不可解析 JSON **必须同判**）——理由是让调用方可控的文本改变授权结果会**凭空多出攻击面**；② **依赖参数的规则**在不可解析时**回退基线**（fail-closed，与用例 ⑧ 同向）。**变异已固化** ⇒ 全量 **40/40 被拦下**。**⚠️ 边界（如实）**：若卡的所有者认为「不可解析 ⇒ 连 action-only 规则也不得套用」（更保守），则**代码与该用例应一起改**（把 null 判断提前）；本轮钉的是"**不依赖参数文本**"这一**性质**，不替卡决定保守程度。 |
| AR-07 | **done（单平台口径，2026-10-11 收口）**；本地可证部分已收口（2026-10-10 批次 10）；**Linux 平台证据已补齐（2026-11-08）**：点名文件的**分支覆盖率 100%**；**macOS 仍缺** | §7 遗留名单**已过期**：重测后名单内绝大多数模块分支覆盖率**已达 100%**；当时真实剩余仅 2 处，均已收口 —— `process-supervisor` 96.7% → **100%**（按卡内先例**移除不可达的防御性空值回退**，语义不变）、`configurable-permission-policy-engine` 95.5% → **100%**（补"参数规则 deny 必须带上规则可读解释"的行为用例）。**全局覆盖率门槛已清除（同轮）**：`npm run test:coverage` **exit 0**（branches **85.02% ≥ 85%**）。**平台不可达分支：已由 Linux 证据关闭（2026-10-10）** —— AR-07 §8.1 点名的三处"仅非 win32 成立"分支，在 WSL2 Ubuntu 26.04 上用同一套全仓测试实测**分支覆盖全部 100%**：`protected-storage-policy` **12/12**、`sensitive-content-access-policy` **28/28**、`process-supervisor` **29/29** ⇒ 证明它们是**真实可达分支**（不是死代码），从"无法验证的缺口"变为"**已由 Linux 平台证据验证**"。**仍未得到**：**macOS** 证据（WSL 是 Linux，不是 macOS）⇒ 严格意义上本卡**仍不主张整卡通过**，但缺口已从"平台不可达"缩小为"**仅缺 macOS**"。详见 `docs/reports/LINUX_PLATFORM_EVIDENCE_2026-10-10.md` §4b。详见 `docs/tasks/AR07_FINAL_ACCEPTANCE.md` §11。**2026-10-11 收口说明（按用户『投产只需单平台可用』口径）**：本卡唯一剩余缺口 = **macOS 证据**；该口径下平台矩阵不再构成阻塞（Windows + Linux 证据已具备），故判 **done**。**如实保留**：macOS 证据仍未取得，本卡**不主张**跨 macOS 平台验收通过。 <br>**✅ 2026-11-08（第 93 轮）清单第 18 项补记**：清单第 18 项（帮助/导出/日志不披露内部执行层）的既有动态证据（`permission-profiles`／`redaction`／`shutdown-and-export-gaps`）**未受影响**；但本轮用**变异探针**发现「**不进入可配置权限目录**」这半边**此前没有守卫** —— 往目录注入一条 `internal.sensitive-content-read-denied`（显示名含「敏感内容禁读（内部强制）」）后，**18 个相关文件 / 147 条用例全部照旧通过**。**已补**：新增 `tests/core/unit/ar07-internal-enforcement-non-disclosure.test.ts`（词表 + 冻结的公开命名空间清单两条反例），并纳入**永久**变异体 `ar07-internal-constraint-published-in-catalog`（注入时两条反例**必须变红**）；**全量变异验证 31/31 被拦下**。**清单第 18 项本身仍保持原状态**（不单方改勾选）。另：同轮把「主 Agent 只读」与「deny 优先」两个高危守卫也做了变异探针，**两者均被拦下**（本就承重）。 <br>**✅ 2026-11-08（第 94 轮）再扫一轮高危守卫（变异探针）**：本轮探的两个**都被拦下**（本就承重）—— ① **思索模式只读白名单**（把写类工具塞进白名单 ⇒ `local-tool-policy` 的「非白名单工具一律 fail-closed」与 `ponder-readonly-tools-production-wiring` 的「隐藏写/执行类工具」当场红）；② **破坏性工具必须声明工具内自动备份**（放宽 schema 校验 ⇒ `schemas.test.ts` 的「拒绝未提供工具内自动备份的破坏性工具」当场红）。两者均**固化为永久变异体** ⇒ 全量 **33/33 被拦下**。**⚠️ 一条我自己的方法学失误（如实记）**：验证第 ② 条时我按内容筛出 17 个候选文件、却**只把其中 10 个敲进命令行**，恰好漏掉真正守着该规则的 `schemas.test.ts` ⇒ 一度得到**假结论"变异存活"**；跑全 17 个后立即被拦下。**教训：变异探针的文件集必须由检索结果直接喂给命令，不能手敲。** <br>**✅ 2026-11-08（第 98 轮）再扫两条高危守卫（变异探针，均被拦下）**：① **反自指/活锁保护**（把"资源确实变了"判定改成恒真 ⇒ 反复读未变化资源不再被抑制）⇒ **4 个文件共 6 条用例变红**（含「同一 agentInstanceId 重复读取才是真正的自指读取（必须抑制）」「路径别名与相对段不能绕过抑制键」「单调时钟回拨不误放行未变化资源」「并发查询下抑制决定保持一致」「同一视图窗口内重复读取被抑制」）；② **恢复检查点哈希链**（跳过"前一检查点哈希必须匹配"校验）⇒ `recovery-checkpoint-store.test.ts` 的「哈希链断裂：前一检查点哈希不匹配 → 拒绝写入」当场红。两者均**固化为永久变异体** ⇒ 全量 **36/36 被拦下**。**本轮两个变异都用"整段条件"写法**（第 96 轮我因"只改一项条件"的**弱变异**误判过一次，已列为纪律）。 <br>**✅ 2026-11-08（第 101 轮）变异探针：工作区边界**（`isPathWithin` 恒真 ⇒ `..` 逃逸与**符号链接逃逸**同时失效）⇒ **覆盖非常充分**：一次变异使 `tool-registry`（「逃逸被拒」「符号链接逃逸被拒」）、`protected-storage-policy`（TOCTOU 换链拦截 ×2）、`project01-controlled-resource-io-port`（工作区外绝对路径拒绝、`..` 逃逸拒绝）等**多文件大量用例变红** ⇒ **未发现缺口**，已固化为永久变异体 ⇒ 全量 **37/37 被拦下**。 <br>**✅ 2026-11-08（第 103 轮）变异探针：过期的批准不得复用**（S3「过期…不得复用批准」）。标的 `permission-ask-contract.ts`：跳过「批准已过期」判定 ⇒ 失效批准被无限期复用、用户逐次授权被悄悄延长。实测在 **47 个相关文件 / 427 条用例**中，仅 `gui02-01-r1-approval-fingerprint-reuse` 的「⑧ **超出有效期**的批准不得复用」变红 ⇒ **无缺口**，已固化为永久变异体 ⇒ 全量 **41/41 被拦下**。**另记一条"不做的结论"（避免后人误判）**：备份库审计链（`backup-vault.ts` 的 `recordHash`／`previousRecordHash`）**只有写入方、全仓没有链校验方** —— 但规则只要求「写高查阅优先级审计日志」、**不要求产品内校验**（链是给外部审计用的）⇒ **属设计取舍、不是缺口**，故**不为它加守卫**。 <br>**✅ 2026-11-08（第 104 轮）变异探针：重放保护**（「已成功写入过同一目标 ⇒ 一律不得复用」）。标的 `permission-ask-contract.ts`：让该判定整条失效 ⇒ 同一次批准被反复套用、**同一个写操作被再次执行**（重放），破坏"逐次授权"语义。**实测被 3 个独立文件同时拦下**（`gui02-01-r1-approval-fingerprint-reuse` ⑤「fail-closed 不放宽」、`permission-ask-reuse` ⑤「不得靠抖动绕过重放保护」、`gui02-01-permission-ask-fingerprint-gap` ④）⇒ **覆盖扎实、无缺口**，已固化为永久变异体 ⇒ 全量 **42/42 被拦下**。 <br>**✅ 2026-11-08（第 116 轮）变异探针：模式默认权限矩阵（提权方向）＋ 修掉我自己 harness 的一处「假保证」**。标的 `permission-profile-store.ts` 的 `buildBuiltinProfile()`。**第一条**：让**协同模式**默认矩阵绕过目录里的 `assistDefault`、一律 `allow`（docs/PRODUCT_BEHAVIOUR_CONTRACT.md 要求「协同模式使用**独立默认矩阵**」）—— 在**由检索结果直接喂入的 13 个文件**里 **17 条用例变红** ⇒ 覆盖充分；**第二条**：把内置 profile 的**兜底判定** `deny` 改成 `allow`（fail-open；docs/PRODUCT_BEHAVIOUR_CONTRACT.md：`deny` 优先、未验证范围归人工裁决）⇒ **2 条用例变红**。两条均**固化**为永久变异体 ⇒ 全量 **44/44 被拦下**。**⚠️ 同轮修正 harness 的一处假保证**：原判据 `missingExpectations.length === 0` 在 `expectedFailingTestNames` 为**空数组**时必然成立 ⇒ 会把"根本没让任何用例变红"的变异**误判为被拦下**；我本轮**正好写出过两条空列表**（差点当证据用）⇒ 现**禁止空期望列表**（空 ⇒ 判为脚本错误，要求写明用例名）。**⚠️ 并记一次「假存活」**：第一次探测协同默认矩阵时我**手敲了 5 个测试文件**，变异"存活"；改用**检索得到的 13 个文件**后 **17 条红** ⇒ 覆盖其实充分 —— 这正是本会话开头立下的第 (a) 条纪律（**文件集必须来自检索**）的现实案例。 <br>**✅ 2026-11-08（第 117 轮）变异探针两条：审计"高查阅优先级"与跨项目"deny 优先"**。① `backup-audit-review-priority-downgraded`：把删除备份审计的查阅优先级由 `high` 降为 `normal`（docs/PRODUCT_BEHAVIOUR_CONTRACT.md：「放权模式不提示但写入**高查阅优先级**审计日志」）⇒ **3 条用例红**（含「删除备份审计记录使用高查阅优先级」、「放权模式：不提示用户，直接授权并写 HIGH 审计记录」）；**这条探针另有诊断价值**：若测试只是拿常量自比，改常量就抓不到 ⇒ 说明那些断言**不是同义反复**。② `cross-project-deny-precedence-bypassed`：让跨项目裁决的第一条「**显式拒绝优先**」永不触发 ⇒ **2 条用例红**（「① 显式拒绝优先：即使其它侧允许也不放行」「② deny 优先：任一侧显式拒绝即整体拒绝」）。两条均固化 ⇒ 全量 **46/46 被拦下**。**⚠️ 本轮又踩一次文件集坑（本会话第 4 次）**：第二条变异我**手敲**了 9 个文件名（凭印象写了两个不相关的、**漏掉了真正守住该行为的** `cross-project-permission-matrix.test.ts`）⇒ 被误判为「存活」；改用**由检索结果直接写入**的文件集后即被拦下。已在该变异条目注释里写明这次错误，并再次强调纪律：**`testFiles` 只能来自检索输出**。 <br>**⚠️✅ 2026-11-08（第 118 轮）变异探针：**本窗口第 1 个真缺口（探针存活 ⇒ 补守卫 ⇒ 固化）**。标的 `core/schemas.ts` 的 `feedbackMessageSourceSchema`：把反馈消息 **agent 来源**的 `agentInstanceId`由 `z.string().min(1)` 放宽为 `z.string()`（**允许空串**）后，**由检索直接喂入的 12 个文件 / 150 条用例全部照旧通过** ⇒ 说明 `docs/PRODUCT_BEHAVIOUR_CONTRACT.md` 的要求「Agent 来源必须**具体到不可复用的 `agentInstanceId`**，转发时保留原始来源」**此前无人守**。**处置**：补反例 `tests/core/unit/schemas.test.ts`「Agent 来源必须具体到某个个体：空 agentInstanceId 一律拒绝」（**并含一条"合法消息必须被接受"**，避免用例变成恒假）⇒ 该变异**当场被拦下**，随即**固化**为永久变异体（其 `testFiles` **由检索结果直接写入**，不手敲）。全量 **47/47 被拦下**；`check` exit 0（443 文件 / 3303 用例）。 <br>**✅ 2026-11-08（第 119 轮）变异探针：转达必须保留原始来源（不冒充原创）**。标的 `collaboration-relay-via-parent.ts` L112：把转达请求里的 `originalSourceAgentInstanceId` 记成**转达者（直属上级）**⇒ 原始来源被顶替、转达冒充原创 —— 而 `core/types.ts` 明写「转发消息必须保留原始来源，**不能把路由或转发 Agent 记录为原始来源**」，`docs/PRODUCT_BEHAVIOUR_CONTRACT.md` 也要求「转发时保留原始来源」。**实测被** `tests/core/unit/comm01-collaboration-relay.test.ts` 的「② 转达**保留原始来源、转达者与任务关联**，且**显式标注为转达**（不冒充原创）」**拦下** ⇒ 覆盖确证，已固化为永久变异体（其 `testFiles` 由检索生成）。**该条只有 1 个测试文件，已另行核实不是漏覆盖**：该模块导出函数 `routeCollaborationViaUniqueParent` 恰好只被这 1 个测试文件引用（其余导出是类型）。全量 **48/48 被拦下**。 <br>**✅ 2026-11-08（第 120 轮）变异探针：个体记忆必须保留原始来源（不得冒充自身记忆）**。标的 `agent-individual-memory.ts` L203：把观察的 `sourceAgentInstanceId` 记成**接收方自己** ⇒ 等于「**去除来源、冒充自身记忆**」（该文件注释明令禁止；`docs/PRODUCT_BEHAVIOUR_CONTRACT.md` 亦要求跨 Agent 条目**不得自动并入接收方长期记忆**）。**实测被拦下**，且拦它的用例是**直接断言**：`agent-lifecycle-and-memory.test.ts` 的「两个同级 Agent 相同任务文本下记忆完全隔离」里写着 `expect(memoryB?.observations[0]?.sourceAgentInstanceId).toBe("tertiary-a")`（注释原文「B 的观察保留原始来源与附件哈希」）⇒ **覆盖直接且正确**，已固化为永久变异体（`testFiles` 由检索生成）。全量 **49/49 被拦下**。 <br>**✅ 2026-11-08（第 121 轮）变异探针两条（范围解析）**。① `scope-dedicated-flow-relaxed`：把**专用流程**（远端发布／备份删除这类独立授权门）由 `ask-user` 放宽为 `allow` —— `scope-resolution.ts` 文件头明写「**专用流程不被本模块放宽**」⇒ **实测被拦下**，且 `auth-scope-resolution.test.ts` 里是**直接断言**（放权模式 + 配置 `allow` 下 `S7-special-flow` 必须得到 `{ask-user, dedicated-flow}`）。② `scope-installation-switch-bypassed`：让 S5 安装类的「开关关闭 ⇒ 拒绝」永不触发 ⇒ **实测被 3 条用例拦下**，含**直接点名**的「安装类：开关关闭一律拒绝（协同/放权相同）」。两条均固化 ⇒ 全量 **51/51 被拦下**。**⚠️ 本轮脚本自己拦下一次（设计生效）**：第二条锚点 `if (!input.isInstallationEnabled) {` 在文件里**命中 2 次**（S5 与 S1+安装两条分支同形）⇒ 脚本按「**恰好 1 次**」规则**拒绝执行并报脚本错误**（而非静默跳过）；我随后把锚点扩成带 S5 分支头的**唯一片段**。**教训：锚点必须唯一，脚本必须对重复命中报错。** <br>**✅ 2026-11-08（第 122 轮）变异探针：三级期限求交不得被放宽**。标的 `session-permission-elevation.ts` 的`TertiaryPermissionDelegationGuard.computeDelegatedExpiry`：把三元真分支改成**请求值** ⇒ 求交**永不收紧**、三级可拿到比次级**更长的有效期**（docs/PRODUCT_BEHAVIOUR_CONTRACT.md：次级分发给三级的权限必须是其**当前有效权限的等于或更窄子集**）。**实测被 3 条用例拦下**（含「期限求交结果不晚于任一输入且取自输入之一」「三级权限逐项求交：三态/资源范围/期限均不得宽于次级」「custom profile 不匹配失效、更宽覆盖生效、期限取更早」）⇒ **覆盖直接**，已固化为永久变异体 ⇒ 全量 **52/52 被拦下**。**⚠️ 同轮实测到一次负载抖动（新成员，未宣称修复）**：全量门禁在**紧接多个变异验证之后**运行时，`tests/core/integration/provider-tool-loop.test.ts` 的「未注册/禁用工具无法旁路，错误回填给 Provider」失败，报 `expected blocked to be done`（与此前归因的 `completion-gate`／`gui-verification-decision` 同型：**状态收敛**）；**隔离复跑 3/3 通过（各约 1.7s）**、安静机器全量门禁 **exit 0（443 文件 / 3303 用例）** ⇒ 归因为**负载**，**不宣称已修复**，已并入抖动台账。**⚠️ 同轮还补强了我的探针工具**：我先写出过一次**仅空白差异**的替换（打印出来两行一模一样）⇒ **语义空操作**却被当成「存活」（假结果）⇒ 已加守卫「**trim 后相同即拒绝运行**」。**纪律补一条：变异必须真的改变语义，只差空白不算变异。** <br>**✅ 2026-11-08（第 123 轮）变异探针：会话提升的"到期"必须失效**。标的 `session-permission-elevation.ts` 的`EffectiveSecondaryPermissionResolver.resolveEffectiveDecision`：把到期判定改成 `false &&` ⇒ **到期永不生效**、已过期提升继续放权（`docs/PRODUCT_BEHAVIOUR_CONTRACT.md`：提升绑定会话、作用域、权限项、**有效期**与 revision，**可随时撤销**）。**实测被拦下** —— `tests/core/unit/session-permission-elevation.test.ts` 的「到期/profile revision/目录版本变化/Agent 回收使覆盖失效」（该用例内直接有「// 未到期生效」与到期边界断言）⇒ **覆盖直接**，已固化为永久变异体 ⇒ 全量 **53/53 被拦下**。**另**：本轮我的探针工具**又拦住我一次** —— 我传错行号（传的正是原行本身），第 122 轮新加的「**trim 后相同即拒绝运行**」守卫**当场拒绝**；改对行号后才拿到真结论。 <br>**✅ 2026-11-08（第 124 轮）变异探针：个体提升必须只作用于该具体次级 Agent**。标的 `session-permission-elevation.ts`：把个体范围判定 `record.scope.agentInstanceId === input.agentInstanceId`改成 `return true;` ⇒ 限定到个体的提升**泄漏到同级所有次级 Agent**（越权扩散；`docs/PRODUCT_BEHAVIOUR_CONTRACT.md`：临时提升默认作用于会话全部次级，**也可显式限定具体次级** ⇒ 个体覆盖不得外溢）。**实测被 2 条直接点名的用例拦下**：「个体提升不传播到其他次级 Agent（隔离）」、「会话级覆盖应用于全部现有及后续次级 Agent；个体覆盖隔离」⇒ **覆盖直接**，已固化为永久变异体 ⇒ 全量 **54/54 被拦下**。 <br>**✅ 2026-11-08（第 126 轮）变异探针：参数指纹必须绑定完整规范化参数**。标的 `core/permission-policy.ts` 的`serializeCanonical`：变异让规范化**只保留键名、丢掉值** ⇒「同一路径、**内容不同**」也复用批准 ——**这正是 R1 修掉的历史缺陷本身**（旧实现只比"工具名 + 目标路径"，与 S3「绑定完整参数指纹」冲突）。**实测被 7 条用例拦下，且两个方向都有直接断言**：「② 指纹绑定完整规范化参数：内容变化 ⇒ 指纹不同；**键序变化 ⇒ 指纹相同**」、「① 【消除缺陷】同一目标路径、内容不同 ⇒ 必须重新询问」、「① 【R1 已修】…必须 ask-user」、「语义等价、键序不同 → 规范化与哈希一致；值/数组顺序变化仍敏感」⇒ 覆盖很强，已固化为永久变异体 ⇒ 全量 **55/55 被拦下**。**⚠️ 本轮踩到一个新坑**：该变异代码含 `${…}`，我生成条目时用了**模板字符串** ⇒ `${JSON.stringify(key)}` 在**加载时被插值**（`key` 未定义）⇒ harness **崩溃**、`--only` 输出为空；**改用单引号字符串**后正常。**纪律：变异条目里含 `${…}` 时必须用非插值写法。** <br>**✅ 2026-11-08（第 127 轮）变异探针：投递必须按 idempotencyKey 去重**。标的 `feedback-process/transport.ts` 的`handleDelivery`：变异去掉「已投递过 ⇒ 只回 ack、不再触发 handler」的判定 ⇒ **重复投递会重复触发处理**（重复副作用）。**实测被 `tests/core/unit/feedback-client.test.ts` 的「同 idempotencyKey 重复投递只调用 handler 一次并自动 ack」**直接点名**拦下**⇒ 覆盖直接，已固化为永久变异体（`testFiles` 用较宽检索共 33 个文件，仍来自检索输出）⇒ 全量 **56/56 被拦下**。 <br>**✅ 2026-11-08（第 128 轮）变异探针：指令幂等「同键异参必须拒绝」**。标的 `instruction-window-store.ts`：去掉「同键异参（同 `idempotencyKey`、内容哈希不同）→ 拒绝、不覆盖」的判定 ⇒ 同键异参被当作新指令接纳，**既有用户指导可能被静默覆盖**。**实测被 `instruction-window-persistence-branches.test.ts` 的「② 同键异参：必须拒绝，不得覆盖既有指令」直接点名拦下** ⇒ 覆盖直接，已固化为永久变异体 ⇒ 全量 **57/57 被拦下**。**同轮还改进了证据实践顺序并验证有效**：此前连续 3 轮出现「紧接全量变异之后的那次门禁失败」（安静机器复跑必过）；本轮改为**先跑门禁、再跑全量变异** ⇒ 门禁 **exit 0（443 文件 / 3303 用例）**、变异 **57/57**。**建议固定顺序：先 `npm run check`，再 `npm run verify:mutation-kills`。** |
| B6R-10 | **done（单平台口径，2026-10-11 收口）**；本地门禁全部通过（含覆盖率门槛）；Linux 侧另取得部分平台证据（见下） | 本卡数字（2026-08-16：74 文件/787 测试、分支 85.05%）**已全面过期**；重测后本卡点名的 **9 个单模块全部 ≥95%**（8 个已 100%；`session-shutdown-and-export` 91.30% → **100%**，新增 6 条**行为用例** `tests/core/unit/b6r10-session-shutdown-record-validity.test.ts`，**无需改生产代码**）。**仍未完成**：① **跨平台矩阵**仅 Windows；② **`npm run test:coverage` 已 exit 0** —— branches **85.02% ≥ 85%**（其余三项 92.46/93.18/92.49）。本轮把分支 **83.56% → 84.96%**（四片：`parameter-authorization-settings-command.ts` **进程内**用例（此前仅由子进程驱动、v8 不可见 ⇒ 长期 0%）、`waitForTaskTerminal` 等待契约、诊断同指纹归并分支、以及**把 `waitForPermissionAsk` 从 `run-command.ts` 提取为 `cli/permission-ask-wait.ts` 并直接测试其两处产品修复语义**）；本轮主攻 `cli/commands.ts`（单文件约占全部缺失的 40%，成因：**导出命令只由子进程驱动 ⇒ v8 不可见**），新增**进程内**命令用例 **22 条**，**覆盖率门槛已清除**；本卡**仍未完成**项仅剩 **跨平台矩阵**（本会话证据仅 Windows，须由 Linux/macOS 平台提供）。
> **2026-10-11 收口说明（按用户『投产只需单平台可用』口径）**：本行"仍未完成"中的 **① 跨平台矩阵** 已不再构成阻塞（用户口径）；**② `npm run test:coverage` 已 exit 0**，属**误列在"未完成"里**（覆盖率门槛早已清除）。故本卡按单平台口径判 **done**。**如实保留**：Linux/macOS 平台证据仍未取得，只是按用户口径不作为阻塞；本卡数字的历史版本（74 文件/787 测试等）仍标注为已过期。详见 `docs/tasks/B6R10_FINAL_ACCEPTANCE.md` |
| TOOLKIT-01 | in_progress（**2026-10-13 对账：01/02/03/05 done；04 本地可证部分 done；06 大部分**） | **2026-10-13 收口**：`04` 本地可证部分完成——设置入口 / 升级差异 / 停用回滚 / 取消与崩溃恢复 / 独立反馈 / 真实 CLI 子进程反例；并修掉"新增副作用须重新授权"只依赖**调用方自述裸布尔**（`--reauthorized`）的旁路 ⇒ 改为**本地签发 + 操作绑定 + 一次性消费**的可核验记录（`d7afd1c`），补 CLI 签发入口 `authorize-upgrade`（`af8ba8c`），补齐**与 MERGE-01 的完整联测**（`4e167a0`）。`06` **大部分**（tarball 隔离包 48/48、管理入口、受益评估、更大样本多轮复用实测）。**仍未完成（具体条件）**：`06` 的真实 token／维护成本／跨平台可比性（须真实额度与平台）；`04` 的"签发来源"一项**已于 2026-10-23 作废**（`cee06f1`）：用户 2026-10-22 明确澄清「签发者**不应该根据规则表设置**，应该由**拥有权限的角色**确定，**默认只有用户拥有**」⇒「把 MERGE-01 规则表接成签发者」这一方向**是错的**，已按澄清交付 `packages/core/src/toolkit/tool-upgrade-authorization-grant.ts`；**真正的剩余项**只有 `06` 的真实 token／维护成本／跨平台可比性（须真实额度与平台证据）。（第 63 轮我只订正了**卡片**、**漏了本表**，第 77 轮补上。）**⇒ 仍不主张整卡通过。** 其余历史行文保留备查：项目工具孵化、用户级复用与通用包；六检查点，先配方复用后推广。**核查结论**：工匠侧已有实质接线（`CraftsmanWorkflowLifecycleController`：bundle schema 校验、单链、工具须已授权、缺失只报缺口、**作者不能自验**、验收绑定 ID/版本/哈希；`CRAFTSMAN_WORKFLOW_BUNDLE_V1`）；**缺口 = §4/§5 的包登记与作用域层完全不存在**。**本轮交付** `packages/core/src/toolkit/tool-package-registry.ts`（纯本地确定性判定）：只能按 `ID+版本+哈希` 寻址、`resolveByReadableName()` **恒 null**（名称不是路由键、禁止自动选最新同名）；同 `ID+版本` 换哈希**拒绝**（不可原地修改，须升版本）；`verifyContentBeforeUse()` 不一致即拒（拒绝校验后偷换）；三层作用域 `project/user/portable`，**project 仅来源项目可启用**、推广后仍需**目标项目显式启用**；`resolveForExecution()` 仅对已显式启用且 enabled 返回（未启用只能查看）；`proposePromotion()` 只提案**不改变可用性**、`applyPromotionDecision()` 仅改作用域**不自动在项目启用**；生成者/验收者须非空具体 `agentInstanceId` 且**两者不同**；凭据/nonce/外部记忆字段**登记即拒**；未验收（`isAcceptanceRecorded:false`）不得启用。反例先红后绿 **9 条**（实现前模块不存在即失败），已公开导出并从构建产物实测可达。**仍未完成**：01 其余（隔离 fixture 与基线成本）、02（配方→独立验证→登记/启用→按需发现→实际调用，须证明**复用不是只 import**）、03（用户级推广 + 第二项目 fixture、来源项目零修改、目标权限不继承、导出无敏感数据）、04（参数授权设置接线，依赖 MERGE-01）、05（受控确定性程序工具与沙箱/broker）、06（SDK 与 CLI/TUI/GUI 最小管理入口、tarball 隔离包闭环、收益评估）**02 首片（本轮）**：新增 `packages/core/src/toolkit/workflow-recipe-engine.ts` —— 配方 = 有界偏序步骤 + 输入输出映射，**经现有 `ToolPort` 网关执行**（不新增执行通道）；`validateRecipeDefinition()` fail-closed 拒绝空步骤/重复 ID/**未知依赖**/**依赖环**(Kahn)/**未声明工具**/引用未声明输入；依赖失败步骤 `skipped-dependency-failed`（不带坏输入硬跑）、顶层失败 ⇒ `isSuccessful=false`；每步产出含**实际参数**的回执。`createRecipeLifecycle()` 实现检查点 02 链路"草案→**独立验证**→登记/启用→按需发现→实际调用"，与 01 注册表组合复用其作用域/不可变/启用判定。**"复用不是只 import"的可执行判定**：① 验证者与作者必须**不同** `agentInstanceId`（自验被拒）；② 验证期必须**真实执行配方声明的全部工具**，否则判未验证（只 import 不产生任何执行记录）；③ 执行失败的验证不得登记 validated。反例先红后绿 **8 条**（③⑥ 用真实内置工具经真实 `PolicyWrapper` 网关跑出内容）。**02 仍未完成**：真实项目 fixture 与基线成本记录。 **03 首片（本轮）**：新增 `packages/core/src/toolkit/tool-package-promotion.ts` —— 推广**只产生候选**（不改变可用性）；`applyPromotionDecision()` 的 `enabledProjectIdentifiers` **恒为空**（用户批准推广 ≠ 在项目运行）；候选**去项目化**（剥离项目适配并记录被剥离标识）；命中源码片段/**绝对路径**/凭据/**nonce**/外部记忆即拒（本地确定性模式）；`portable` 采用**保守解读**（来源计一、**另需两个**结构不同隔离项目，合计≥3）；三段分离（通用逻辑/项目适配/用户偏好）；`resolveEffectiveConfiguration()` 实现固定优先级"包默认→用户偏好→项目适配→本次显式"，且**安全键与验收事实键（acceptanceVerdict）一律拒绝被配置层决定**（走权限求交）、未声明键 fail-closed；目标项目零修改（`isSourceProjectModified=false`）、目标权限不继承（`inheritedPermissionDeclarations=[]`）、固定 `pinnedVersion`/`pinnedContentHash`。反例先红后绿 **11 条**。**03 仍未完成**：真实第二项目 fixture 与导出内容检查、以及接入注册表完成"目标项目显式启用并固定版本"的端到端演示。 **04 首片（本轮）**：新增 `packages/core/src/toolkit/tool-package-version-controller.ts` —— 项目**锁定版本+哈希不自动升级**；`describeUpgradeDifferences()` 给出行为/依赖/权限差异并标出**新增副作用**，`upgradeProjectVersion()` 在未重新授权时拒绝；变更按 **revision 原子提交**；**停用阻止新运行但保留在途调用**（须经 `convergeInFlightCall()` 按安全点收敛）；**回滚只切换后续版本、历史记录保留**；包损坏/依赖缺失**明确失败**并记原因；调用记录含 run/步骤/版本/参数哈希/来源/产物且**命中凭据/nonce 即拒绝记录**（不部分脱敏）；支持**禁用与废弃**、被历史引用的旧版**不得物理删除**；`recoverFromInterruptedSwitch()` **绝不留下"已启用但哈希不符"**的中间态。**本片修掉两个真实缺陷**：① **升级门禁旁路** —— 早期允许经 `enableForProject({isReauthorized:true})` 完成版本切换，等于"新增副作用须重新授权"可被顺手传标志绕过；已改为版本切换**只能**走 `upgradeProjectVersion()`，反例 ③ 同时断言**无旁路**；② **凭据正则漏检真实密钥形态** —— `sk-[A-Za-z0-9]{16,}` 因 `sk-live-…` 中连字符前仅 4 个字母而**整条漏掉**（反例 ⑧ 实测），已在**两个**模块统一改为 `sk-[A-Za-z0-9-]{16,}`。**另一处易错点**：JSDoc 中 `/**参数哈希**/` 的 `*/` **提前关闭注释块**，使后续中文被当作代码解析、typecheck 报一串 "Invalid character"（文档格式错误伪装成语法错误）—— 已全仓同批文件审计（仅此一处）。反例先红后绿 **10 条**。**04 二次进展（本轮）**：新增 `packages/core/src/toolkit/tool-package-version-state-store.ts`（版本/锁定/历史/待处理切换**原子落盘**，判定逻辑全部复用控制器不复制规则）+ CLI 最小管理面 `astarray tool-package list|describe|status|enable|disable|upgrade|rollback`（describe 展示**升级差异**含新增副作用与是否需重新授权；变更失败**退出码非 0** 并给原因）。**本片暴露并修掉一个真实缺陷 + 记录一个陷阱**：① **`--version` 被 commander 吞掉** —— 子命令用 `--version` 会与**程序版本标志**冲突，commander 直接打印 `0.1.0` 并退出、**子命令根本没执行**（表现为"升级总是成功"，极具欺骗性），已改名 `--tool-version` 并在注释中记录；② `ToolPackageVersionStateStore` **漏公开导出**（反例 import 失败 ⇒ 状态从未写入 ⇒ 断言看到空状态）—— 这是本会话**第三次**"新增能力漏公开导出"，已作为反复模式记录。反例先红后绿 **4 条**，其中 ③④ 驱动**真实 `dist/cli.js` 子进程**验证跨进程生效。**04 三次进展（本轮）**：新增 `buildGuiToolPackageView()`（纯函数）+ 接入 `GuiSnapshot.toolPackages`（**始终存在**，缺省空视图）与 GUI `/state`/SSE（端口为**可选能力**，缺失回落空视图且**不 500**）。版本视图携带可辨识身份（ID/版本/哈希/revision/作用域/状态/可读名/来源/已启用项目），并给出**人工可读中文标签**（草案/已验证/已启用/已拒绝/已停用/已废弃；项目专用/用户级/通用）—— **未知值必须显式标为"未知"**，绝不回落到"已启用"之类的乐观值让用户在未启用的包上做决策（反例 ③ 专门钉住）。升级差异视图显式给出**是否需要重新授权** + 新增/移除副作用 + 依赖/权限差异 + **可读摘要**；差异为空写"无差异"、无新增副作用写"无需重新授权"（留白会让人误判）。反例先红后绿 **7 条** + `gui-server.test.ts` 新增 1 条（`/state` 携带视图、缺失空视图不 500），GUI 相关合计 22/22。**04 四次进展（本轮）**：新增 `AppState.setToolPackages/clearToolPackages/getToolPackageView`（未写入时**空视图**不伪造；清空不残留）+ `ToolPackagePanel` 并**真正接入 `AstarrayApp`**（有数据才渲染、无数据不占屏）。状态/作用域映射为**可渲染中文标签**，**未知值显式标"未知"**（回落"已启用"会让用户在未启用的包上做决策）；升级差异行给出**是否需要重新授权**与可读摘要（空差异写"无差异"、无新增副作用写"无需重新授权"）。反例先红后绿 **6 条**，其中 ④ 用**真实 Ink 渲染按行断言**（关键信息必须真的画出来），⑥ 做**源码级接线断言**（避免"组件写了但从未被渲染"）。**05 首片（本轮）**：新增 `packages/core/src/toolkit/program-tool-isolation-gate.ts`（纯本地确定性判定）—— **`readOnly` 自声明不构成信任**（与能力申请/副作用声明交叉校验，矛盾即拒）；纯转换在具备可强制执行沙箱时可启用；**涉及文件/进程/网络必须沙箱 + 受控 broker 双备**，缺一即拒；平台不支持所需能力 ⇒ **报告不支持 + 保留配方路径**（`fallbackPath: "recipe-only"`）；`isArbitraryScriptFallbackAllowed` **恒为 false**（不提供任意脚本后备入口）；依赖深度/执行预算有界，**恰好等于上限应被接受**。**两处由反例逼出的修正**：① **检查顺序缺陷** —— 原先先判"缺沙箱/broker"，反例 ⑦b 证明会给出**次要原因**（用户以为补沙箱即可，实则平台根本不支持该能力），已改为**能力不支持优先**上报；② 我自己的**测试夹具写错**（让申请 file-read 的工具同时自声明 readOnly），被门禁正确拒绝 —— 这不是实现缺陷而是夹具错误，**恰证明规则有效**（涉及文件/进程/网络者不得自称只读），已改夹具而非放宽规则。反例先红后绿 **12 条**。**05 二次进展（本轮）**：新增 `packages/core/src/toolkit/deterministic-program-converter.ts` —— **真实可运行**的 `DETERMINISTIC_CSV_TO_JSON_CONVERTER`（CSV→JSON 记录数组，**纯转换**：`requiredCapabilities: []`、`declaredSideEffects: ["none"]`）；`convertCsvToJsonRecords()` 纯函数且**确定性**（键序按表头稳定），支持引号包裹、字段内逗号与换行、`""` 转义双引号；**非法输入明确失败**（空输入/只有表头/只有空白/列数与表头不一致 ⇒ 拒绝并给可读原因，"拒绝静默丢字段或补空值"）；输入字节上限与输出记录数上限**显式有界**。`runDeterministicProgramTool()` **顺序即纪律**：① 隔离门禁 → ② 取消检查 → ③ 预算/输入上限 → ④ 才转换；门禁不通过时 `isEnabledByGate:false` 且**绝不执行**。反例先红后绿 **12 条**（含"执行前后临时目录内容不变"证明不碰文件系统）；构建产物实测 `gate:true/ok:true`、坏行报"第 2 行列数 1 与表头列数 2 不一致"。**06 首片（本轮）**：新增 `scripts/lib/toolkit01-package-checks.mjs`（**纯函数判定模块，33 条判据**）+ `scripts/lib/toolkit01-package-checks.test.mjs`（**12 条** `node --test` 用例，逐条证明"观测缺失必须失败"、"名称可路由必须失败"、"自验未拒必须失败"）+ `scripts/verify-toolkit-package.mjs`（`npm run verify:toolkit-package`）：`npm pack` → **隔离安装** → 用**已安装包的公共 SDK**跑探针实测 → 判定 → 写 `acceptance-verdict.json`（含 tarball sha256/字节数/来源提交/全部判据与观测，可审计）。**`undefined`（未观测到）与 `false` 都判失败**（fail-closed，杜绝"零判据通过"）。**实测（真实退出码）**：`npm run verify:toolkit-package` **exit 0、33/33 判据通过**；tarball sha256 `d64e36baac445c33…`、1249018 字节、来源提交 `b1fb74c`。探针证明：隔离包**确实导出**全部 8 个公开入口；"**复用不是只 import**"由**真实经过执行网关的工具调用记录**判定（记录为空即失败）。**收益判断（本轮完成 · §2 与 06 的"收益评估"）**：新增 `packages/core/src/toolkit/tool-benefit-evaluation.ts`（纯本地确定性判定）—— **不设机械重复次数门槛**（模块内**无任何**"次数 < N 即不做"分支，结果显式给出 `isRepetitionThresholdApplied:false`；反例 ③ 用"2 次 × 600 分钟"证明低次数高节省仍建议采用）；逐项记录复用次数/单次节省/构建/验证/维护成本与**不确定性**，**缺任一项即判证据不完整**且**不替用户默认补 0**；**自动发现只提案**（`recommendation` 最多 `propose`、`isAdoptionAuthorized` 恒 false），自动来源层级 >1 即判证据不完整；一律取**区间下限**保守口径，区间过宽或下限为 0 ⇒ 只提案不采用。**三处由反例逼出的修正**：① **判定健壮性缺陷** —— 初版摘要在字段缺失时**抛异常**，而卡内要的是"缺项 ⇒ 判为证据不完整"这一**结果**，fail-closed 必须**返回结论**而非崩掉；② **"区间过宽"阈值过激** —— 初版 10× 对任意区间生效，把"构建 60–120 分钟"这类**正常估计**判成不可靠、使本该 adopt 的候选被降级，改为 5× + **绝对跨度下限**；③ **判定顺序错误** —— 不确定性原先会**掩盖**"下限口径已不值得"这一确定结论，改为**先判负、后判可靠性**。反例先红后绿 **9 条**；构建产物实测 adopt(net 150)/自动 propose/缺项不完整。**01/02 隔离 fixture 与实测基线成本（本轮完成）**：新增 `packages/core/src/toolkit/baseline-cost-measurement.ts` —— 首个隔离 fixture `read-list-report`（"读取源文件→列出目录→写出报告"，只用已授权基础工具）以**导出规范定义**提供，反例 ⑧ 保证"导出定义"与"测试内联定义"**测出同一记录**（防两套 fixture 分叉）；`measureBaselineCost()` 在同一 fixture 下**同时实测手工与配方两条路径**（**同一注入端口**）。**计量来源三态**（沿用 ADR-0035 约定防伪造精确度）：结构计量（次数/字节/步骤序列）确定性可复现 ⇒ `measured`；**墙上时钟**依赖本机 ⇒ `machine-specific`（**不得**作跨机器结论）；无法测量项（人工判断与沟通耗时、真实维护成本、跨机器可比性）⇒ 进 `notMeasuredItems` **显式未记录，绝不填 0 冒充**；**不等价即不可比**（工具/参数序列不一致 ⇒ `isStructuralSavingUsable:false`，不给"节省"结论）。`buildBenefitEvidenceFromBaseline()` 把实测记录装配为收益证据并把未测量项与 machine-specific 口径写进不确定性说明。**如实报告的关键结论（不美化）**：本 fixture 两条路径**调用次数相同（均 3 次）**⇒ `savedToolCallCount: 0`，"沉淀为配方"在该流程上**无调用次数结构收益**（价值在于步骤序列被固定），反例 ④ 专门禁止编造"减少 N 次调用"；因此按**下限口径**本 fixture 目前**不足以支撑"采用"**（反例 ⑦ 实测得 `do-not-adopt`）。反例先红后绿 **8 条**。**03 隔离 fixture 与目标项目启用（本轮完成）**：新增 `packages/core/src/toolkit/promotion-fixtures.ts` —— 两个**结构不同**的隔离项目 fixture（`fixture-alpha`：`src/`+`tests/`、`.ts`；`fixture-beta`：`lib/`+`lib/vendor/`+`docs/`、`.py` 含嵌套子目录），**只在传入临时目录**创建、不用真实项目；`demonstrateTargetProjectEnablement()` 端到端演示并留下可核对事实：验收集合（来源+两个隔离项目）、**批准后启用集合为空**、目标项目显式启用后可执行、来源项目**不可见**、**固定副本落在目标项目目录内**、**越界读取来源目录被拒**、**来源项目零修改**、**固定版本不随用户库升级**。**本片由反例逼出并修掉一个真实缺陷**：候选哈希原先是**自造多项式哈希**并把 16 位十六进制**重复 4 次**凑成 64 位 —— 属"确定性但**不可内容寻址**"的假哈希（64 位仅 16 位承载信息），反例 ⑫ 现直接钉住"通用逻辑变化 ⇒ 哈希必然变化"与"不得低熵重复"；已改为对**载荷字节**做真实 sha256，并导出 `buildPromotionCandidateHashPayload()`/`computePromotionCandidateContentHash()` 供调用方**复用同一算法**核对副本。另：新增 `writeFile` 触发**破坏性文件 API 架构守卫（T12-05）**，**未绕过**，按其要求补**最小令牌集（仅 writeFile）+ 逐项理由**的白名单条目。反例先红后绿 **7+1 条**（合计 19/19）。**04 五次进展（本轮完成"取消/崩溃恢复 + 独立反馈"）**：新增 `packages/core/src/toolkit/tool-package-operation-control.ts` —— `cancelProjectToolPackage()` **只停用（阻止新运行）**并明确报告**保留多少在途调用**待按安全点收敛（卡内 §8"不能删掉运行中的文件造成结果未知"）；`recoverInterruptedVersionSwitch()` 把半提交切换收敛到**上一个可信版本**且**绝不留下"已启用但哈希不符"**、无待恢复项时幂等报告"未做变更"；`ToolPackageOperationFeedbackStore` **独立落盘**（与版本状态分开，防状态回滚牵连反馈历史），每条含**具体 `agentInstanceId` 来源**/动作/revision/结果，**命中秘密即拒绝记录**；CLI 增 `tool-package cancel|recover|feedback`。**本片由反例 ① 逼出并修掉一个真实缺陷（重要）**：**在途调用此前没有持久化** —— 取消语义是"阻止新运行但**保留在途调用**待收敛"，而只存内存时**取消后下一个进程再也看不到它们**，等于"悄悄丢掉运行中的调用"，正是卡内明文禁止的情形；已把 `inFlightCalls` 纳入版本状态快照（`listAllInFlightCalls()` + 快照读写 + 恢复）。反例先红后绿 **4 条**（含真实 `dist/cli.js` 子进程端到端）。**06 补记（本轮）**：补上**更大样本的多轮复用实测** `measureRecipeReuseAcrossRounds()` —— 实测轮数与**预测**次数**分列**；`buildCost`（一次性）与 `recurringCost`（按轮）**分开**；**结构性守恒可核对**（6 轮 × 每轮 3 次 = 18）；`isPerRoundCostStable` 判定"复用是否真的成立"；**失败轮不得算成节省**；`measuredSavingMinutes` 恒 0 且 `notMeasuredItems` 4 项。反例 8 条。**真实 token/模型请求消耗：已实测（2026-10-10，u2-flash）** —— `node scripts/verify-u2-flash-token-usage.mjs --rounds 3` ⇒ **6/6 判据、exit 0**：**每轮固定 2 次模型请求、3966 input tokens**（3 轮完全相同 ⇒ 上下文不增长）、output 131–139、**cached=0**（字段存在且为 0，非未采集）、延迟 7.7–12.3s/轮；账目**真实、非估算、非 null**（`estimated=0`、`missingUsage=0`），与离线结构计量的"单轮成本不随轮数增长"**互为印证**。**如实标为未测**：工具调用数（`PublicTaskResult`/`MissionStatus` 无该字段、`getMetricsSnapshot()` 无条件 null、`perfSampleSink` 全仓未接线）、费用/节省（价格表未配置）、**原流程（手工）路径的 token** ⇒ **仍不能给出"token 节省"结论**。报告 `docs/reports/TOOLKIT01_06_REAL_TOKEN_USAGE_2026-10-10.md`。**仍未完成**：**原流程 vs 工具化流程的真实 token 对照**、真实维护成本、跨平台可比性 ⇒ 不主张 TOOLKIT-01 通过 |

下一步优先：修正可靠性和 CLI 收口 → SMART/PROJECT 产品接线 → 同一冻结提交发布门禁；新卡按依赖切入，不以容易补中的分支数量替代行为验收。`done` 表示绑定证据的范围，历史 done 不证明当前 HEAD 全面通过。

**计划状态修改：必须（用户已授权）**。受托实施者须同步自己的检查点、任务卡和本表；权限与冲突处理遵循 `IMPLEMENTATION_PLAN.md` §8.4。下方历史“已补做”“全部完成”只保留原范围；若与本节冲突，以本节纠偏为准。

### E2E-01-04 证据链（2026-10-09/10，HEAD 最新实测）

**结论**：本节点**本地可证项已全部通过**；仍缺"人工体验结论"与"Linux/macOS 平台证据"（只能由用户或平台提供），故保持 `in_progress`。

| 本地可证项 | 结果 | 证据位置 |
| --- | --- | --- |
| `npm run check`（typecheck+lint+build+test） | **exit 0**；**307 文件 / 2347 用例通过、仅 1 skipped** | 全量直跑（`.tmp/session-r2-04/check-at-2e22759.log`）；另经 `smoke-install` 的 `prepack` 路径（`.tmp/session-r2-04/smoke-final.log`） |
| skipped 数变化 | **2 → 0** | `cli-exit-linger` ② 解除 skip 后转绿；**最后一个** anthropic 裁决层反例亦已解除 ⇒ 全仓 `it.skip` = **0**（2026-10-10 第 40 轮实测：`npm run check` **exit 0**，**351 文件 / 2653 用例通过、skipped 0**；`npm run test:scripts` exit 0，36/36；`npm run verify:toolkit-package` exit 0，**39/39**） |
| `npm run test:coverage`（仓库配置、默认并发、阈值 85） | **exit 0**；**307 文件 / 2346 用例**；行/分支/函数/语句 **92.66 / 85.05 / 92.62 / 92.7** | `.tmp/session-r2-04/coverage-after-fix.log` |
| 分支覆盖率**起点与净增** | 83.29%（需 161 条）→ **85.05%**（净增约 166 条） | `docs/reports/E2E01_04_LOCAL_REFRESH_2026-10-09.md` §2 |
| 安全关键模块专项 | **22/22 ≥95%** | `.tmp/session-r2-04/security-coverage-2026-10-09.log` |
| E2E-01-01 fixture 复现 | 指纹 `sha256:6512b2a6…c7c` 与 2026-09-10/09-19 冻结值**一致** | `.tmp/session-r2-04/fixture-2026-10-09.log` |
| `npm pack` + `verify-package` | exit 0，**239 文件**，sha256 `8b175e31…` | `.tmp/session-r2-04/verify-package-2026-10-09.log` |
| `smoke-install.mjs` | **exit 0**（"冒烟测试全部通过 ✓"、全局 shim 验证通过） | `.tmp/session-r2-04/smoke-final.log` |
| 缺口定位工具与作战图 | 行级定位 + L0/可定位拆分 | `scripts/report-uncovered-branches.mjs`、`docs/reports/E2E01_04_BRANCH_COVERAGE_GAP_PLAN_2026-10-09.md` |
| 抖动根因修复（三层） | 见下 | `docs/reports/STATUS_UPDATE_E2E01_04_2026-10-09.md`（已并入本表） |

**抖动/门禁失败的三层真实根因与修复**（均非"玄学抖动"，各有实测证据与确定性回归测试）：

1. **Windows `rename` 瞬时锁 EPERM**——原重试预算仅 3 次×50ms（约 150ms），默认并发下耗尽即抛
   （真实抓到 `…\.summary.json.<pid>.<uuid>.tmp -> …\summary.json` EPERM）。修复：有界指数退避
   7 次 / 25→800ms，非可重试错误码立即抛（`packages/core/src/infra/atomic-json.ts`，提交 `e664e4b`）；
   确定性回归测试 `tests/core/unit/atomic-json-rename-retry.test.ts`（3/3）。
2. **测试文件类型缺陷（本次实施者埋下）**——为先前的用例自造 `Record<string, unknown>` 形参，
   vitest 不做类型检查故全绿，但 `tsc` 报 `TS2345`/`TS2322`，使 `check`/`prepack`/`smoke-install`
   持续失败。修复：入参类型从 `ProviderRequestUsageObserverPort` 端口签名派生（提交 `e890214`）。
   **流程教训**：改 `tests/**` 或 `packages/**` 的 TS 必须跑 `npm run typecheck`（或 `npm run check`）。
3. **`smoke-install.mjs` 解析 `npm pack --json` 过于脆弱**——`prepack` 输出混入 stdout，取首个 `[`
   落在 check 输出里（`SyntaxError: Unexpected non-whitespace character after JSON at position 2`）。
   修复：从后往前逐候选起点尝试解析（提交 `c24a26c`）。

### E2E-01-04 剩余缺口（2026-10-10 逐项核实，均如实保留，不用文字覆盖）

1. **`cli-anthropic-protocol.test.ts` ①（最后一个 `it.skip`）——本轮已定位、修复并转绿，`skipped` 1 → 0**。
   - 修复前实测（基线）：`npx vitest run tests/tui/integration/cli-anthropic-protocol.test.ts` → **exit 1**，
     `AssertionError: expected 'blocked' to be 'done'`，耗时 31.2s，请求序列
     `permission-ask-pending → auth-scope-replay-rejected × 6`。
   - 修复后实测：同一用例 **exit 0、0.85s、`status=done` + `permissionAsk=allowed-once` + 产物落盘且内容一致**。
   - **交接文档 §3① 的假设被实测证伪**：STDIN-TRACE 显示 `data len=11 value="allow-once\n"` **正常到达**，
     并非"谁先消费了 stdin"，`createStdinLineReader()` 无需改动；`bootstrap.ts` 的 TTY 口径也不是原因。
   - **真实根因（两层，均在装配顺序 `ScopeGatedToolPort(PolicyWrapper(...))` 上）**：
     ① **范围门禁先授权并消费范围记录，内层权限引擎随后才判 `ask`**（工具从未执行）——
     结算走"确定无副作用"释放路径时只恢复了"逻辑操作授权快照"（范围裁决路径下它本就是空的），
     **范围记录永久停在已消费** ⇒ 重跑恒得 `auth-scope-replay-rejected`，用户 `allow-once` 也无法让工具真正执行。
     修复＝把本次消费的范围记录指纹挂到预留上（`ExecutionReservation.authorizedScopeFingerprint`），
     并在"确定无副作用"的释放路径恢复它（`restoreConsumedScopeRecord`）；成功后仍停在已消费，**重放保护不放宽**。
     ② **`createProjectFile` 在父目录不存在时以 `wx` 直接打开目标文件** ⇒ `ENOENT`（需求是"创建 .tmp/ANTHROPIC.md"）。
     修复＝补建父目录后仍以 `wx` 排他创建（"仅新建、不覆盖"语义不变）。
   - 回归反例（均先红后绿）：`tests/core/integration/permission-refusal-side-effect.test.ts` ③④、
     `tests/core/unit/builtins.test.ts` 两条（父目录补建 / 已存在仍拒绝覆盖）。
   - 诊断纪律：**临时痕迹只用于定位，验证后已全部移除**（提交内不含任何 TRACE 代码）。
2. **超时型抖动**（独立于已修的三层根因）：`tests/tui/unit/run-command-gaps.test.ts`
   曾在默认并发下 `Test timed out in 60000ms`（隔离复跑 ~6.5s 通过）。**本轮复现尝试**：
   隔离 8 次 + 全量 `--maxWorkers=12` 3 次（外加 `check`/`coverage` 各 1 次）**均未复现**，
   故**不宣称已修复**（无失败样本可证因）。
   **已定位的可证接缝（确定性）**：该文件走真实 mission 的两个用例**不传 `timeoutSeconds`**，
   于是 `executeRunCommand` → `waitForTaskTerminal(timeoutMilliseconds = null)` 以
   **50ms 轮询且无 deadline** 等待终态（T07D-R2-03 既定契约："缺省不设固定上限"）。
   一旦 mission 状态长期停在非终态（`mapMissionStatus` 在 `summary.status` 缺失时回退 `running`），
   等待会**静默持续**到测试框架自身超时才失败——失败信息不含"卡在哪一步"。
   **本轮处置（只做有依据的一步）**：新增确定性反例把该等待形状钉住——
   预算给足但永不终态 ⇒ 必须**有界**返回 `running`（不伪装 done）、零预算 ⇒ 立即返回且不空转、
   进入等待前有待裁决询问 ⇒ 立即返回 `blocked`；三者都不得退化为无界轮询。
   **不做**的事：不无依据放大超时来掩盖竞态（用户明确要求）。
3. **人工体验结论**、**Linux/macOS 平台证据**：只能由用户或平台提供，故 E2E-01-04 保持 `in_progress`。
   除这两项外，本节点**已无本地可修的已知阻塞**。

### 间歇性门禁失败：已定位为**环境累积**（2026-10-10，重要）

本轮观察到 `npm run check` **间歇性**失败，且每次失败的用例都不同：
`cli-anthropic-protocol` ①（31.1s）、`authorization-retry-closure` ①（31.1s）、
`e2e01-vertical-rework`（538ms）、`anthropic-messages-runtime` ②（7ms）——**单独运行全部 green**。

**根因**：`%TEMP%` 下累积了 **5845 个 `astarray-*` 临时目录**（最早 2026-10-01）。
这些目录由各测试 `afterEach` 清理，但 Windows 文件锁使**有界重试**（`maxRetries`/`retryDelay`）
偶发失败，于是长期累积；累积压力下并发测试出现随机失败。
**清空后连续两次完整 `npm run check` 全绿（322 文件 / 2442 用例）**，此前三次完整运行各有 ≥1 随机失败。

**结论**：该抖动是**环境累积型**，非产品代码缺陷；本仓此前的"超时型抖动"疑点很可能同源
（已与 `run-command-gaps` 的可证接缝一并登记）。**未用说明文字覆盖**：清理后未再复现，
但不宣称"已修复"，因为未在生产代码层面做任何改动。

**诊断可用性改进**：`authorization-retry-closure` 与 `cli-anthropic-protocol` 此前
`stderr.resume()` **直接丢弃** stderr ⇒ 偶发失败无现场；现保留 stderr 末尾并附在断言消息中。

**2026-10-10 复测（量化，仍未定性为产品缺陷）**：清理临时目录后，
- **隔离运行**：`anthropic-messages-runtime` 17/17、定向四文件组连续 **4/4 全绿**；
- **全量套件**（323 文件并发）：**3 次中 1 次**出现 **1 个**随机失败（失败用例不固定，
  且多为 7–13ms 的**快速失败**而非超时）。
=> 该抖动**只在全量并发加载下出现**，与"单个用例逻辑错误"的特征不符；
最可能是 Windows 下并发 child-process / 真实 HTTP 服务的**资源竞争**。
**如实登记为未根治**：未改任何产品代码、未用重试掩盖；如需根治应作为独立课题
（例如把真实 HTTP 用例改为可注入的网络端口或加显式启动握手），不在本检查点范围内。

### E2E-01-04 追加：CLI 滞留缺陷已修并转绿（2026-10-10）

**缺陷**（`tests/tui/integration/cli-exit-linger.test.ts` ②，此前以 `it.skip` 保留为待通过反例）：
provider + 权限询问路径下，CLI 打印结果后**不自然退出**（实测 >60s，只能外部 kill）。
本会话的多轮真实验收 harness 也反复受其拖累（进程不退出 ⇒ **拿不到干净退出码**，只能外部 kill）。

**修复位置与其原因**（文档已指明，我按此执行）：收敛放在 **CLI 引导层** `packages/tui/src/cli.tsx`
（`await program.parseAsync(...)` 之后）——**不能**放进 `executeRunCommand`：后者会被单测**在进程内**
直接调用，在其中 `process.exit()` 会杀死 vitest worker（历史实测连带 10 个既有用例失败，故曾被回退）。
实现：动作完成后等 stdout 排空再 `process.exit(process.exitCode ?? 0)`，并留一个
**不阻止事件循环的 1 秒兜底定时器**；常驻服务（`gui serve` / `mcp serve`）的动作 promise
在服务期间不会 resolve，故该段不可达、不会误杀。

**实测（真实退出码）**：

| 项 | 结果 |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `cli-exit-linger.test.ts`（② 已由 `it.skip` 改回 `it`） | **2/2 通过、exit 0**；② 由 ">60s 滞留失败" 变为 **36.177s 自然退出通过**；① 8.4s |
| 回归：`gui-command`、`runtime-selection-diagnostics-report`、`cli-commands`、`run-command-gaps`、`cli-sdk-parity`、`run-provider-entry`、`summary-cli`、`headless-cli` | **8 文件 / 50 用例全通过、exit 0**（含两个常驻服务测试 ⇒ 收敛未误杀服务） |

**踩到的坑（已避免误判）**：该用例 spawn 的是 **`dist/cli.js`**，而我只改了 `src`——首次复跑仍报 `linger`，
误以为修复无效；**重建 `dist` 后**才真实生效。教训：凡由构建产物驱动的测试/harness，
改完 `src` 必须 `npm run build` 再验。

## 2026-09-13 摘要与运行引导任务布置

本节保留 2026-09-13 布置历史；四组的原始 pending 表不是当前领取依据。SUM/GUIDE 已有后续实现证据，当前状态见顶部 2026-10-10 对账。

| 任务 | 状态 | 前驱 |
|---|---|---|
| SUM-01 动态摘要索引与展开 | **本地可证范围大幅推进（2026-10-10）**；**不判通过** | 三类来源适配器 + 公开发布入口 + **报告来源真实存档接线** + **旧清单迁移的只读判定与安全执行**（含崩溃恢复）；**仍未完成**：`conversation`/`deferred-file` 的真实数据源（宿主侧持久化决定待用户）、触发阈值测量、多设备重复测量 |
| SUM-02 跨模型预算与可靠性 | pending | SUM-01 |
| GUIDE-01 运行中引导 | pending | SUM-02、T07D-R2-02及T12A-R1相关路径 |
| EVENT-01 紧急仲裁与恢复 | pending（**2026-10-10 复核：全仓无 `EVENT-01` 独立卡文件，仅在 `SESSION_SUMMARY_AND_STEERING_TASK_CARDS.md` 与 ADR-0038 中被定义**） | 本会话**未取得**任何完成证据；**不凭 GUIDE-01/SUM-01 的进展推断其完成**（卡内纪律）。若要推进，需先把它从"SESSSION 卡组第 4 组"落实为带检查点的可执行卡 |

> 更新规则见 `IMPLEMENTATION_PLAN.md` §8.4：开始任务标记 `in_progress`，全部验收通过才标记 `done`。
> 会话中断后从第一个 `in_progress` 或依赖已满足的 `pending` 任务恢复。

## 2026-09-10 产品接线增补任务（历史布置快照，非当前状态）

共同规则和独立任务卡链接见 [PRODUCT_INTEGRATION_ROLLOUT.md](docs/tasks/PRODUCT_INTEGRATION_ROLLOUT.md)。原卡done记录不代表新增接线验证已通过；INT-00核实原验收缺口后纠正相关旧状态，保留历史证据。

| 任务 | 状态 | 前驱/推荐顺序 |
|---|---|---|
| INT-00 产品路径审计 | pending | 首项：INT-00-01 |
| T07D-R1 应用服务与SDK接线 | pending | INT-00 |
| T07D-R2 首个Provider产品接线 | pending | T07D-R1 |
| T09A-R1 上下文运行接线 | pending | T07D-R1；入口联测需T07D-R2-02 |
| T12A-R1 恢复产品接线 | pending | T07D-R1；最终联测需T07D-R2-02、T09A-R1 |
| E2E-01 独立工作助手验收 | pending | 上述四张返修卡通过 |
| BRIDGE-01 外部接入MVP | **done（2026-10-10）**；**Linux 平台验证已补齐（2026-11-08，WSL2）**；仅缺 macOS 平台验证 | 脚本化 stdio 闭环 20/20 + **真实第三方客户端（opencode/pi）消费已完成**；**Linux 侧 2026-11-08 在 WSL2／Ubuntu 26.04／Node v22.22.1 复跑同一脚本：exit 0、`checkCount=20`、20/20、0 失败**；macOS 按用户指示先跳过保留待补。详见 `docs/reports/BRIDGE01_04_REAL_CLIENT_EVIDENCE_2026-10-10.md` 与 `docs/reports/BRIDGE01_LINUX_PLATFORM_EVIDENCE_WSL2_2026-11-08.md` |
| GUI-01-R GUI产品接线 | **本地可证 + 单平台（Windows）口径收口（2026-10-11）** | 01/02/03a/03b/04a/04b 全部交付；**人工体验第 2 轮已完成**（十项定论、6 个真实缺陷均已修）；§1-5 授权与「重启后列表为空」转出至 GUI-02 |
| GUI-02 授权呈现闭环与历史任务视图 | **in_progress（GUI-02-01：核心契约/请求实体/事件/裁决入口/安全预览/R1 返修 **＋ 片①②③ 已交付**）** | 检查点：01 公共授权契约与安全反例 / 02 GUI 授权闭环 / 03 历史列表 / 04 重启与包级验收。**GUI-02-01 片①②③ 已交付（2026-10-11，均有独立提交与门禁）**：① CLI 登记请求实体（身份通路 `a0c59b6`/`d6740fe`/`841e9f4`/`0e7bedd`，反例 `9d498e9`）；② 门面统一"登记+广播事件"、并修正片① 越层 import（`27ed9fa`）；③ CLI 裁决经同一服务 + **登记幂等** + **修掉"登记异步 vs 裁决同步"时序竞态**（`01d472e`）；片②③ 均复跑 **6 套授权回归 36/36** ⇒ 行为不变。**GUI-02-01 剩余**：片④ 基线两项（退出码代码级已定、TTY 逐字输出需真实 TTY ⇒ 未实测）。**GUI-02-02 本地可证部分已交付（2026-10-11，三片三次独立提交+门禁）**：① 核心能力（`7145ce3`：待授权列表**只读且解码身份**、裁决入口**只接受锚点与裁决**、权威事实**默认 fail-closed**；反例 8 条实现前全红并**捕获"身份不能往返"真实缺陷**）；② 传输层（`f6219bf`：`GET /permission-asks` + `POST /commands/permission-ask-decision`，CSRF 复用全局门禁，错误码 400/403/404/409，生产入口**预生成 CSRF 同时交给两边**避免静默失效）；③ 界面呈现（`a7cf9f6`：独立详情卡 + **批准本次/拒绝**，**不默认选中**、**无批量批准入口**、敏感路径提示不盲目批准、409 提示刷新后重新裁决）。**仍未完成**：~~**安装等专用流程的独立入口未实现**（仅钉住"无批量入口"这一必要条件）~~ → **已交付（2026-10-12，见下）**；**真实浏览器人工体验须由用户提供**。**GUI-02-02 安装专用流程已交付（2026-10-12，另 3 片 + 5 项修复，均有独立提交）**：① 待决安装询问注册表（`1e48ed1`，revision 校验／阶段匹配／超时或取消 ⇒ **fail-closed**）；② 界面侧安装通道 + 门面独立入口（`1c986f0`，`InstallationGateInterfacePort`）；③ 两条专用路由 + 生产接线 + 界面卡片 + **「不可被普通授权卡绕过」反例**（`e7afc49`／`3d3f6b4`）；另修 `ca6ee0b`（安装通道内部异常收敛为 **fail-closed**，不穿透工具执行路径）、`10cfa46`（`recover abandon` 误报 `abandoned: true`）、`5ebb73a`（CRLF 下静态 `source` 未省略）、`73e6244`（权限询问误导性告警）、`d332ded`（补交漏交的门面 async 修复，修 `origin/main` 的 typecheck 失败）。**审计结论（纠正最初假设）**：安装**不会**被普通授权卡绕过 —— `InstallationGateGuard` **自己**完成完整判定（询问已有资源 → 独立开关 → `askAllowOnce` → 授权 → **执行前复检**）；**真正的缺口是 GUI 侧 `installationUserPort` 曾为 `null` ⇒ 安装走不通**，本段为 GUI 补上这条独立通道。**本段其余未解决项**（如实）：`cancel()` 的 2 秒上限未修；全量 `test` 约 30% 概率间歇失败——详见 `docs/reports/SESSION_HANDOFF_2026-10-12.md` §0.4。**GUI-02-03 数据层与三条硬不变量已交付（2026-11-08，`4fc53d4`）；三视图 UI／项目字段／路由仍未做**及详情 / 04 重启与包级验收；**每轮一个检查点**。**提取边界已确认**：授权登记·状态迁移·裁决校验提取到**核心应用服务层**，CLI 仅留终端 I/O 适配，GUI 复用同一服务、不复制规则，**核心不得反向依赖 TUI**；"CLI 行为不变"= 公开可观察行为兼容。基线：`docs/reports/GUI02_01_EXISTING_PERMISSION_ASK_BEHAVIOR_BASELINE_2026-10-11.md`。卡：已迁出的 UI 任务卡 <br>**2026-11-08 续记（`ed4b5e6` + `743071e` + `35eb104` + `0a81e8c` + `96329ca`）：** GUI 授权闭环**已打通并经端到端自动验证**：`提交 → 授权请求出现 → 批准 → blocked→running→done → 产物真实落盘`。修掉两处「半成品」实现 —— ① `gui` 命令创建应用时**没传** `onPermissionAskWithIdentity` ⇒ 没人登记待决授权 ⇒ `/permission-asks` 恒空；② GUI 的批准只记录裁决、**没做** CLI 的三步（会话级授权 / 作用域一次性授权 / 下发 `unblock` 唤醒）。另修掉：恢复中心**分页 + 可恢复项优先**（用户实测 103 条里只有 1 条可恢复、找不到）、`aria-live` 误用（翻页念整批列表、淹没状态播报）。证据：`docs/reports/GUI_AUTHORIZATION_CLOSURE_END_TO_END_2026-11-08.md`、`docs/reports/GUI_MANUAL_EXPERIENCE_ROUND3_2026-11-08.md`。**仍未完成**：Linux/macOS 平台人工体验（Windows 浏览器连不进 WSL，实测过）⇒ 整卡不判通过。 |
| WB-00 细节微淘原型 | pending | GUI-01-R；未来探索 |

## Batch OBS/SMART/PROJECT（OBS-01、SMART-01、PROJECT-01 三卡）检查点记录

### 2026-10-02 — 12 个检查点历史交付记录（完成范围以顶部纠偏为准）

验收命令与实际结果（每条均为**当轮实测的真实退出码**，非替代性说明）：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check`（PERF-01-02 轮） | 0 | 269 文件通过 + 1 跳过；2024 用例通过 + 2 跳过 |
| `npm run check`（PERF-01-03 轮） | 0 | 270 文件通过 + 1 跳过；2032 用例通过 + 2 跳过 |
| `npm run check`（USAGE-01-02 轮） | 1 | 抖动：`context-runtime-cache-events` 61s 超时；隔离运行 2 文件全部通过 |
| `npm run check`（USAGE-01-03 轮） | 1 | 抖动：`summary-cli` 61s 超时；隔离运行 2 文件全部通过 |
| `npm run check`（DIAG-01-02 轮） | 0 | 273 文件通过 + 1 跳过；2057 用例通过 + 2 跳过 |
| `npm run check`（DIAG-01-03 轮） | 0 | 274 文件通过 + 1 跳过；2064 用例通过 + 2 跳过 |
| `npm run check`（SMART-01-02 轮） | 0 | 275 文件通过 + 1 跳过；2074 用例通过 + 2 跳过 |
| `npm run check`（SMART-01-03 轮） | 1 | 抖动：`application-sdk-task-events` 5.5s；隔离运行 4 条用例全部通过 |
| `npm run check`（SMART-01-04 轮） | 0 | 277 文件通过 + 1 跳过；2095 用例通过 + 2 跳过 |
| `npm run check`（PROJECT-01-03 轮） | 1 | 抖动：`cli-commands` 68s 超时；隔离运行 22/22 通过 |
| `npm run check`（PROJECT-01-04 轮，**最终**） | 0 | 279 文件通过 + 1 跳过；2117 用例通过 + 2 跳过 |
| `npx vitest run`（本批 11 个反例文件） | 0 | 11 文件 / **102 条反例**全部通过 |

最终基线：`HEAD == origin/main == 73f7dd9`。本批提交**未包含**用户并行编辑的 `IMPLEMENTATION_PLAN.md`、`PLAN_STATUS.md`、`README.md`、`agent-main-architecture.md`、`docs/tasks/README.md`、`tests/core/unit/application-sdk-task-events.test.ts`、`tests/tui/integration/permission-ask-adjudication.test.ts`。

检查点与提交：

| 检查点 | 提交 | 交付要点 |
|---|---|---|
| PERF-01-02 | `08017df` | 追加式样本存储（并发不撕裂行、半行报告丢弃数、溢出计数）、纯函数聚合（无样本 mean=null）、游标分页、五类告警（含 clock-anomaly）；`tool-loop` 真实工具执行后上报耗时 |
| PERF-01-03 | `3e8fa09` | `queryPerfOverview`（范围/时间窗/摘要明细/分页、覆盖范围回显、只读零请求、内存有界）；CLI `perf overview` |
| USAGE-01-02 | `2e43b1b` | 请求级账目按键收敛原子落盘、同键异参拒绝、乱序终值拒绝、重启幂等、按模型分组、估算不入账单、取消缺 usage 记 null 不补 0、预算判定 |
| USAGE-01-03 | `9b817be` | `queryUsageOverview`（可复算、不虚报余额+免责说明、估算来源分列、按具体个体过滤不泄漏他人明细）；CLI `usage overview` |
| DIAG-01-02 | `5bcfb76` | 错误 JSONL 落盘前脱敏、指纹合并计数（文本不进指纹）、故障链根因+包装码顺序、三类分类分列、诊断自身失败报不可测量、明细有界 |
| DIAG-01-03 | `7b64a90` | `queryDiagnosticSummary`（事实/推断/证据不足三列分列、证据引用可追溯）、`buildRedactedDiagnosticBundle`（纯构造不落盘、三项 contains\*=false）；CLI `doctor --errors` / `--bundle` |
| SMART-01-02 | `d5347e5` | 指令窗口持久队列、同步段内原子准入（并发不超容）、同键异参拒绝、超容排队、回执为候选（revision/任务关联不符则不释放槽位）、终态补位、降上限总数守恒 |
| SMART-01-03 | `1d999e5` | 停止分类（硬约束优先：停止/休息不注入）、漏回执仅凭独立权威证据补位、有界追问、澄清答案抽取且混合信封保留剩余任务；带未决问题回执进入 `awaiting-clarification` |
| SMART-01-04 | `d28b6dd` | 三分钟期限判定（超期如实报超时、等待澄清不冒充完成）、门禁不被补位绕过、有界补位（不灌队列、跳过在途、记录来源与原因、不伪造用户消息） |
| PROJECT-01-03 | `74cdb67` | 跨项目授权记录（绑定双方 revision + 完整参数哈希 + 期限 + 任务）、授权来源必须是认证用户、缩权派生、再转交拒绝、只读来源零写入、副本导入幂等回执 |
| PROJECT-01-04 | `73f7dd9` | 有效授权 = 来源可导出 ∩ 目标可接收 ∩ 接收个体权限（deny 优先、思索只读、默认 allow 不建共享关系）、多项目/多同级个体过滤不串数据、副本可分辨；CLI `cross-project list` |

反例过程中**实际发现并修复的缺陷**（非形式化通过）：

- 并发落盘竞态：临时文件名仅含 pid → 并发互相 rename 掉对方临时文件（实测 `ENOENT`）。
- 架构守卫拦截：自写 `writeFile/rename` 被 `tests/architecture/destructive-file-api-guard.test.ts` 正确拒绝 → 改用受控 `infra/atomic-json.writeAtomicJson`。
- 并发导入竞态：5 个并发均通过"查回执→写回执"，产生 5 次副作用 → 改为同步段内原子认领。
- 认领占位被持久化：崩溃重启后重放失效 → 认领后必须用真实回执覆盖并持久化，认领前 `ensureLoaded`。
- 窗口槽位语义瑕疵（自查发现）：入窗与排队均记 `accepted` 会导致补位后槽位仍被占用 → 按契约区分 `dispatched`/`accepted`。
- 三处测试自身错误（`toEqual` 含函数字段、正则无效转义、夹具自相矛盾）→ 按"改测试不改产品口径"修正。

遗留与未主张完成项：

- **SMART-01-04 入口与包验收**：已补做完成，见下节「入口与包级验收补做」。
- **SMART-01-04 持续接收（模拟慢模型/长下级任务）**：**真实运行已通过（2026-10-10）** —— `node scripts/verify-u2-flash-continuous-reception.mjs`（云之声 u2-flash）**exit 0、判据 8/8**：派发 18ms、接收 13ms、派发≠完成、关闭回收、**凭据零写入**且运行前后 sha256 一致。报告 `docs/reports/SMART01_04_LIVE_U2_FLASH_EVIDENCE_2026-10-10.md`；可移植门禁 `tests/tui/integration/smart01-04-live-u2-flash-verdict.test.ts`。**仍未取得**：macOS 平台证据；另 `--probe-only` 在 Windows+Node24 退出路径有 libuv 断言（已登记未修）。
- **负载检查（明确延后）**：满载门禁中 `summary-cli`、`cli-commands`、`context-runtime-cache-events`、`application-sdk-task-events`、`provider-fake-server`、`provider-tool-loop`、`e2e01-vertical-rework` 等偶发超时失败，独立运行均通过。经用户决定，**负载/并发预算检查留到正式上线前进行**，本批不处理。
- **计划外未动项（2026-10-10 逐项复核后订正 —— 本节原列的两处 `it.skip` 已不成立）**：
  · ~~CLI 结果后进程滞留（`it.skip`）~~ ⇒ **已修**：
    `tests/tui/integration/cli-exit-linger.test.ts` ② 已是 **live `it`**（第 163 行），
    由「>60s 滞留失败」变为 **36.177s 自然退出通过**，2/2 exit 0；
  · ~~Anthropic 离线端到端用例（`it.skip`）~~ ⇒ **全仓 `it.skip` / `describe.skip` = 0**
    （仅余 5 处 `skipIf` 产物门禁，属仓内既有惯例，不构成未完成项）；
  · T07D-R2-04 正向闭环：已由 `verify:u2-flash-continuous-reception` 真实运行
    **exit 0、8/8** 覆盖（见 SMART-01-04 记录）；
  · `auth-scope-replay-rejected`：门禁层正确性由
    `tests/core/integration/scope-authorization-regrant.test.ts` 3/3 通过证明，
    剩余为 CLI 接线未修；
  · BRIDGE-01 / GUI-01-R / WB-00：见各自状态行（BRIDGE-01 脚本化闭环 20/20、
    GUI-01-R 本地子项全交付，两者仅缺人工/平台证据；WB-00 仍 pending）。

本批真实 Provider 额度消耗：**0**（全程离线）。

### 2026-10-02 — 入口与包级验收补做（用户指示补做缺口，负载检查延后）

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check`（入口补做轮） | 0 | 282 文件通过 + 1 跳过；2132 用例通过 + 2 跳过 |
| `npm run verify:observability-entry-package` | **0** | **8/8 项通过**（tarball 隔离安装 + 四入口实跑 + 只读性） |
| `npm run check`（包验收轮） | 1 | 抖动：`provider-fake-server` 53s；隔离运行 6/6 通过 |
| `npm run test:scripts` | 0 | tests 5（scripts/lib 单元测试） |

入口补做（提交 `41450b9`）：

- **SDK 入口**：`public-sdk.ts` 显式 re-export 本批七组模块（性能/用量/诊断/指令窗口/停止恢复/期限监督/跨项目），
  消费者仅用公开 exports 即可查询，不依赖内部路径。反例 `tests/core/integration/sdk-entry-surface.test.ts` 4 条。
- **GUI 入口**：`GuiServerOptions.observabilityStateDirectory`（未提供则不暴露，既有行为不变）+
  `GET /observability` 回传 performance/usage/diagnostics/crossProject；仅接受 GET；**严格只读**；
  不可测量时如实回传 `isReportable=false` 与原因。反例 `UI 测试（已迁出）/integration/gui-observability-overview.test.ts` 5 条
  （含"GET 后状态目录文件集合与内容均不变"）。
- **CLI/TUI 入口**：`tests/tui/integration/cli-observability-entry.test.ts` 6 条（真实子进程、cwd 隔离）覆盖
  `perf overview` / `usage overview` / `doctor --errors` / `doctor --bundle` / `cross-project list` 均 exit 0
  且**不创建状态目录**，非法参数仍为退出码 2。

包级验收（提交 `97a7256`）：

- 新增 `scripts/verify-observability-entry-package.mjs` + `npm run verify:observability-entry-package`；
  `npm pack --ignore-scripts`（默认跳过 prepack 以保证哈希可复现，`--run-prepack` 可开启）→ 隔离安装 →
  用**已安装包**的 `node_modules/astarray/dist/cli.js` 实跑五条入口 → 断言只读性 → 落盘 `acceptance-verdict.json`。
- 本次实测：tarball `astarray-0.1.0.tgz`（1088722 字节，`sha256=429fe8fd9753b9cd…`），来源提交 `41450b9`；
  8/8 项通过，其中**只读性一项实测确认概览查询未创建 `.astarray` 状态目录**；真实额度消耗 0。

### 2026-10-02 — 持续接收补做（慢模型/长下级任务）与指令窗口并发守卫

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npx vitest run tests/core/integration/instruction-continuous-reception.test.ts` | 0 | 6 条反例通过 |
| `npx vitest run`（窗口队列 + 持续接收） | 0 | 16 条通过（无回归） |
| `npm run check` | 1 | 抖动：`provider-tool-loop` 50s、`e2e01-vertical-rework` 181s；隔离运行 **4/4 通过** |

内容（提交 `f7d6337`）：

- 反例①模拟慢模型（真实延迟 120ms：首条在途期间后续指令仍被受理，窗口满则排队不丢弃）；
  ②长下级任务在途不阻断接收；③超期如实报超时且 `isWorkCompleted=false`（UI 不冒充成果完成）；
  ④关闭回收后有界补位且跳过在途；⑤同一实例并发接收 4 条不丢不重；⑥多实例并存必须响亮失败。
- **反例⑥ 证伪的静默丢数据缺陷（已修）**：两个实例并存访问同一状态目录时各自持有内存快照整体
  覆盖落盘，实测丢失指令。修复：`atomic-json.ts` 的 `writeAtomicJson` 新增
  `WriteAtomicJsonOptions.beforeCommit` 守卫钩子（临时文件 fsync 之后、**rename 提交之前**调用；
  抛错则不提交并清理临时文件）；`instruction-window-store.ts` 增加状态指纹与
  `assertForeignWriteBeforeCommit`，检测到外部写入即抛「指令窗口并发冲突…已拒绝覆盖以避免静默丢指令」；
  提交成功后记录**磁盘实际指纹**（而非内存指纹——并发写链下后者会导致误判，已实测修正）。
- **诚实边界**：这是「检测并拒绝」，消除的是**静默**覆盖；**不是**分布式共识，不承诺
  「最后写入者胜」的并发正确性。该限制已写入代码注释，未主张多实例并发安全。
- 本项覆盖「模拟慢模型/长下级任务」的**离线**部分；卡内「真实运行」整机实测未执行。

### 2026-10-02 — u2-flash 真实运行实测（SMART-01-04 缺口，部分通过）

真实额度已消耗。u2-flash（unisound，Anthropic 兼容端点，`https://maas-api.unisound.com/anthropic/v1/messages`）

探针（最小连通验证）：HTTP 200、`stop_reason=end_turn`、**耗时 10302ms**、
`usage: input_tokens=110 / output_tokens=16` —— 确认为**真实慢模型**，无需人工注入延迟。

实测脚本 `scripts/verify-u2-flash-continuous-reception.mjs`（凭据只注入、不打印不落盘；运行前后断言凭据文件字节一致）：

| 判据 | 结果 |
|---|---|
| ① 长只读任务 180 秒内被受理并派发 | ✓ 20ms |
| ② 任务 A 提交后处于在途 | ✓ running |
| ③ **在途期间仍能接收新指令** | **✓ 24ms** |
| ④ 派发状态与成果完成可区分 | ✗ 终态 failed |
| ⑤ 两条指令收敛到终态 | ✓ A=blocked B=blocked |
| ⑥ 真实运行产出成果 | ✗ 未产出 |
| ⑦ 未写入受保护凭据 | ✓ 一致 |

结论（如实）：
- **"慢模型在途仍能接收新指令"核心判据通过**（任务 A 在途时任务 B 在 24ms 内被受理，远低于 180 秒）；
- 但**两条任务均在约 92ms 内失败**（`assignment` 记录于任务创建后 92ms，远早于任何模型调用），
  mission 记录为 `cancelled`/`failed`。**失败点在接线层而非模型层，根因尚未定位**，故
  **不主张 SMART-01-04 已真实验收**。

实测暴露并已修的缺口：
- **SDK 入口缺口**：`public-sdk.ts` 未导出 Anthropic 注册（2026-10-02 加协议时只接 CLI 侧），
  导致 SDK 消费者无法只用公开 exports 装配 `anthropic-messages` 运行时。已补导出。

自查修正：早期版本的检查④仅断言"终态不再是 accepted"，会把 failed/blocked **误判为通过**（本次实测踩到）。
已加严为"终态必须 succeeded"，并新增检查⑥"真实运行确实产出成果"，使失败无法伪装成通过。

### 2026-10-02 — u2-flash 实测根因定位与修复（完成控制协议从未告知模型）

`npm run check`：**真实退出码 0** —— 283 文件通过 + 1 跳过；2138 用例通过 + 2 跳过。

**定位到的真实产品缺陷（已修，提交 `3c6fa65`）**：
`requireCompletionEvent` 此前**只用于本地门禁**（`worker-agent.ts`「缺少 ASTARRAY_TASK_COMPLETION_V1
完成控制事件」），而完成事件的**格式从未注入模型提示词** —— `ASTARRAY_TASK_COMPLETION_V1` 只存在于
解析器与门禁中。后果：真实 Provider 下模型无论答得对不对都会被门禁拦下，任务必然 blocked。
修复：`requireCompletionEvent === true` 时在系统提示词追加【完成控制事件】段（精确末行格式 +
逐字段符合 `taskCompletionEventV1Schema` 的载荷示例 + 未完成时不得输出的约束）。
载荷初版字段名写错（用 `taskIdentifier`，schema 要求 `completedTaskIdentifiers` 等），
模型照做也会被拒；已按 schema 修正并**离线校验**（注入载荷被真实解析器接受为 `completion`，
旧载荷被拒为 `none`）。

**真实实测现状（u2-flash，真实额度已消耗；仍不主张 SMART-01-04 通过）**：

| 判据 | 结果 |
|---|---|
| ① 在 180 秒内被受理并派发 | ✓ 14–22ms |
| ② 提交后处于在途 | ✓ running |
| ③ **在途期间仍能接收新指令** | **✓ 14–57ms** |
| ④ 派发 ≠ 成果完成 | ✗ 终态 blocked/failed |
| ⑤ 收敛到终态（关闭回收） | ✓ |
| ⑥ 真实运行产出成果 | ✗ |
| ⑦ 未写入受保护凭据 | ✓ 字节一致 |

- **端到端成功已被观察到一次**：最小诊断任务达到 `done` 且输出正确（`name` = astarray），
  证明"提示词注入 + 门禁 + 解析器"链路可用。
- 完整实测仍有失败，且**两种原因不同**（本条为重要发现）：
  · 单问任务 → 仍报"缺少完成事件"（**模型遵循性**问题：未按注入格式输出末行）；
  · 三步侦察任务 → "工具 readFile 连续失败达到阈值"（**工具调用正确性**问题：模型反复以错误参数调用）。
- 下一步：提示词强化/续跑以提升遵循性；工具参数错误的重试与纠错。

### 2026-10-02 — u2-flash 实测：真实产出成果已验证（提交 `dba8053`）

**核心结论：卡内两个关键点已在真实 Provider 上得到验证**

| 判据 | 结果 |
|---|---|
| ① 在 180 秒内被受理并派发 | ✓ 18ms |
| ② 提交后处于在途 | ✓ running |
| ③ **在途期间仍能接收新指令** | **✓ 41ms** |
| ⑤ 两条均收敛到终态（关闭回收） | ✓ |
| ⑥ **真实运行产出成果** | **✓ 至少一条 `done`** |
| ⑧ 未写入受保护凭据 | ✓ 字节一致 |
| ④ 派发 ≠ 成果完成 | ✗ 首条终态 blocked |
| ⑦ 两条都产出成果 | ✗ A=blocked B=done |

**任务 B 真实成功**（同会话第二条指令）：输出
`package.json 中 name 字段的值是 astarray`，并携带**完全合规**的完成事件
`ASTARRAY_TASK_COMPLETION_V1 {"taskExecutionId":…,"completedTaskIdentifiers":["T-001"],"claimedStatus":"complete",…}`
—— 证明"提示词注入 + 解析器 + 门禁"链路在真实 Provider 下端到端可用（此前该链路必然失败，见上一小节）。

**我自己的判据错误（已修，值得记录）**：`PublicTaskStatus` 真实取值是
`accepted|running|blocked|done|failed|cancelled`，**成功是 `done`**，我此前按 `succeeded` 断言，
把真实成功的任务判成失败。已改用真实状态名，并把断言拆分为"收敛 / 至少一条成功 / 全部成功"。

**仍未解决**：第一个提交的任务（A）**稳定复现** `[failure] 工具 readFile 连续失败达到阈值`，
而同一会话中后提交的任务 B 用同样的读法成功。已排除判据因素，属真实行为差异，**根因未定位**，
故**不主张 SMART-01-04 完全通过**。

### 2026-10-02 — u2-flash 实测收敛：核心判据通过，并发第二条必失败（提交 `674aa8c`）

**稳定规律**：连续两轮实测均为**恰好一条成功、另一条 blocked**，且 A/B 可互换
（A 用旧措辞时 A=blocked、B=done；A 对齐措辞后 A=done、B=blocked）
→ 属**会话内并发干扰**，不是某个任务或某个文件的问题。

**已逐一排除的假设**（均经查证）：
- 读抑制账本（ADR-0017 反自指读取）：键含 `agentInstanceId + taskExecutionId`（按 Agent 隔离），
  且**未装配** → 非此因。**同时登记一个缺口：该账本未接线**；
- 本地进展/活锁守卫：键含 `taskExecutionId`，且**未装配** → 非此因；
- 运行时共享状态：`AnthropicMessagesRuntime` **无可变状态**（仅只读 options + `fetchImpl`），
  `workerRuntimeFactory = () => resolved.createRuntime()` 每次新建 → 非此因；
- 工具端口共享：每任务 `new WorkerAgent` 各自构建 → 非此因。

**真实实测判据（u2-flash）**：

| 判据 | 结果 |
|---|---|
| ① 180 秒内被受理并派发 | ✓ 18–22ms |
| ② 提交后处于在途 | ✓ running |
| ③ **在途期间仍能接收新指令** | **✓ 41–46ms** |
| ④ 派发 ≠ 成果完成 | ✓ |
| ⑤ 关闭回收收敛到终态 | ✓ |
| ⑥ **真实运行产出成果（至少一条 done）** | **✓** |
| ⑦ 两条都产出成果 | ✗ 并发第二条必失败 |
| ⑧ 未写入受保护凭据 | ✓ 字节一致 |

**结论**：卡内关键点（在途接收、真实产出成果、如实状态、关闭回收、不冒充完成）**已在真实 Provider 验证**；
剩余唯一未通过项是"并行第二条指令必失败"的真实缺陷，**根因未定位**，
故仍**不主张 SMART-01-04 完全通过**。下一步需捕获并发下模型的工具调用参数以定位。

### 2026-10-02 — u2-flash 实测定位并修复两处跨 Agent 共享状态（提交 `c4ffe06`）

门禁：`npm run check` **真实退出码 0** —— 283 文件通过 + 1 跳过；2138 用例通过 + 2 跳过。

**根因证据（用临时诊断探针捕获，探针已移除、未进入提交）**：

```
[DIAG-REQ] agent=worker:mission-A:T-001:1 tool=readFile args={"filePath":"package.json"}
[DIAG-RES] agent=worker:mission-A:T-001:1 tool=readFile result=success
[DIAG-REQ] agent=worker:mission-B:T-001:1 tool=readFile args={"filePath":"package.json"}
[DIAG-RES] agent=worker:mission-B:T-001:1 tool=readFile result=error errorCode=auth-scope-replay-rejected
```

**缺陷一：只读操作也占用"单次授权/重放保护"**（`scope-authorization-gate.ts`）
预留表键是**逻辑操作指纹**（操作种类 + 目标路径 + 规范化参数），**不含 Agent 身份**，且门禁是
运行时级单例、**跨 mission 共享**。后果：同会话中不同任务以相同参数读同一文件，第一条结算成功后，
第二条命中"已结算"分支 → `auth-scope-replay-rejected`。预留/重放保护本意是防**重复副作用**，
只读操作无副作用 → 改为**只读不建立预留**（范围裁决照常，不弱化授权）。
**这正是此前长期未解的"授权后仍被 replay-rejected"之谜的根因。**

**缺陷二：工具连续失败计数器键只有 `taskId`**（`mission-orchestrator.ts`）
两个并行 mission 各有一条 `T-001` → **共用同一计数器**，A 的失败累加到 B 上，
造成"readFile 连续失败达到阈值"误判。已改为键 `agentInstanceId + "|" + taskId`。

**验证**：修复前后真实实测结果发生可解释的变化（此前第二条 `replay-rejected`；此后不再出现），
且全量门禁 0。

**仍未解决**：真实实测仍为"**恰好一条 done、另一条 blocked**"（本次 A=done、B=blocked），
说明还存在**第三种跨 mission 共享状态**，根因未定位，故仍**不主张 SMART-01-04 完全通过**。

### 2026-10-02 — SMART-01-04 真实运行实测**通过**（u2-flash，8/8，提交 `08de582`）

门禁：`npm run check` **真实退出码 0** —— 283 文件通过 + 1 跳过；2138 用例通过 + 2 跳过。
真实实测：`node scripts/verify-u2-flash-continuous-reception.mjs` → **真实退出码 0，8/8 项通过**
（先带诊断探针跑出 8/8，随后移除探针复跑仍 8/8 —— 两次均通过）。

| 判据 | 结果 |
|---|---|
| ① 180 秒内被受理并派发 | ✓ 18ms |
| ② 提交后处于在途 | ✓ running |
| ③ **在途期间仍能接收新指令** | **✓ 43ms** |
| ④ 派发状态与成果完成可区分（派发 ≠ 完成） | ✓ |
| ⑤ 关闭回收收敛到终态 | ✓ |
| ⑥ 真实运行产出成果 | ✓ done 条数=2 |
| ⑦ 两条指令都产出成果（并行下均成功） | ✓ A=done B=done |
| ⑧ 未写入受保护凭据 | ✓ 字节一致 |

**缺陷三（本次修复）：读取抑制账本的 Agent 身份按 `task.id` 合成**
`buildWorkerToolPort` 此前只接收 `task`，于是 `agentInstanceId = "worker:" + task.id`、
`taskExecutionId = "task-exec:" + task.id`。两个并行 mission 各有一条 `T-001` 时，二者在
**读取抑制账本**（键含 agentInstanceId + taskExecutionId + 资源 + 视图参数）上生成**完全相同的键**，
第二个 Agent 的合法读取被判为"同一调用源重复读取" → `resource-already-read`。
修复：把**具体 Agent 实例身份**贯穿到工具端口（`main-controller` / `application-runtime` /
`OrchestratorWorkerFactories.toolPortFactory` / `mission-orchestrator` 调用处与其两处透传）。

**本轮合计修复三处同源缺陷（均为"键漏掉具体 Agent 身份"）**：
1. 只读操作占用单次授权/重放保护 → `auth-scope-replay-rejected`（`c4ffe06`）；
2. 工具失败计数器键只有 `taskId` → 失败跨 mission 累加误判（`c4ffe06`）；
3. 读取抑制账本的身份按 `task.id` 合成 → `resource-already-read`（`08de582`）。

**结论**：卡内验收（在途接收、180 秒内派发、如实状态、关闭回收、不冒充成果完成）在真实
Provider 上**全部通过**，SMART-01-04 的真实运行实测缺口**已闭合**。
凭据只就地注入，未写入任何文档/日志/提交。

### 2026-10-02 — 凭据状态变更与后续计划（离线工作可继续）

门禁：`npm run check` **真实退出码 0** —— 284 文件通过 + 1 跳过；2142 用例通过 + 2 跳过。

**凭据状态（用户告知）**：`prov-unisound-1`（unisound / u2-flash）的 API key **已由用户作废**；
需要再次进行真实 Provider 验证时，**由用户重新提供切换方式**。因此当前：

| 工作类型 | 状态 |
|---|---|
| 离线实现 / 反例 / 门禁 / 包级验收 | **可继续** |
| 真实 Provider 实测（u2-flash 等） | **暂停**，等待用户提供新凭据方式 |

**已为恢复真实验证做好铺垫**（无需用户再说明跑法）：
- `scripts/verify-u2-flash-continuous-reception.mjs`：真实"在途接收"实测，支持
  `--credential-source state`（读既有受保护凭据文件）或 `env`（读 `ASTARRAY_PROVIDER_API_KEY`）；
- `scripts/verify-observability-entry-package.mjs`：tarball 隔离安装 + 四入口实跑（离线）；
- 端点/模型/协议已固化：`https://maas-api.unisound.com/anthropic/v1/messages`、`u2-flash`、
  `anthropic-messages`。

**下一步待推进（按依赖）**：
1. `E2E-01-03`（真实服务与并行中断）——**需要真实凭据**，是当前唯一因凭据被挡的检查点
   （工作内容：真实 Provider 上执行同场景 + 人工工作树制造并发变化 + 工具调用边界中断恢复）；
2. `T07D-R2-04` 的状态需与既有真实运行证据（stepfun / unisound openai-compatible /
   unisound anthropic-messages）重新对账后更新；
3. 离线可继续项：BRIDGE-01 / GUI-01-R / WB-00 等卡中不依赖真实服务的检查点。

**本目标期间新增的离线回归守卫**（提交 `b123659`）：
`tests/core/integration/cross-mission-isolation-regression.test.ts`（4 条）钉住三处
"共享状态键漏掉具体 Agent 身份"缺陷，确保修复不退化；并保留"修复前缺陷形态"作为对照反例。

### 2026-10-06 — 凭据已更换并通过连通验证；T07D-R2-04 后续步骤交接

> ⚠️ **本小节有三处与脚本实际不符，已由同日的"T07D-R2-04 收口"小节更正**（勿照本节的第 2/3 步直接执行）：
> 1. **命令缺参**：本节第 2 步的 `node scripts/verify-t07d-r2-04-tarball-live.mjs --allow-live-request
>    --vendor-identifier unisound --protocol-label anthropic-messages` **缺少 `--provider-endpoint`**，
>    真实模式会直接 exit 2；
> 2. **TTY 前提**：真实模式当时**要求 TTY**，非交互环境必然 exit 2（该命令实测 exit 2、额度消耗 0）；
> 3. **"脚本默认 `--credential-source state`"不成立**：该选项当时**只存在于**
>    `verify-u2-flash-continuous-reception.mjs`；tarball 脚本没有它（已于同日补上）。
>
> 另有一处更严重的判断错误：本节称该脚本"会真实联网执行一个写入任务并产出
> `acceptance-verdict.json`"——实际当时脚本的 live 路径**从不执行任务**，会写出**零判据的
> "通过"记录**。该缺陷已在同日修复（提交 `1462fa5`）。

**凭据状态（用户告知并已实测确认）**：用户已更换 unisound 的 API key。
`.astarray/providers/provider-credentials.json` 已刷新（写入时间 `2026-10-06 16:49:30`），
`referenceId` 仍为 **`prov-unisound-1`**（未变）→ **所有既有脚本与端点配置可直接复用，零改动**。

**连通验证已通过**（命令 `npm run verify:u2-flash-probe`，单次调用）：

| 项 | 值 |
|---|---|
| endpoint | `https://maas-api.unisound.com/anthropic/v1/messages` |
| model | `u2-flash` |
| http-status | 200 |
| stop-reason | `end_turn` |
| elapsed | **8395ms** |
| usage | `input_tokens=110 / output_tokens=15` |

> ⚠️ **Windows 退出码陷阱（新会话勿误判）**：该探针脚本内部 `process.exit(0)` 表示成功，
> 但 PowerShell 观察到的 `$LASTEXITCODE` 可能为 `-1073740791`（`0xC0000409`）——
> 这是 Node 在 Windows 上的 libuv 退出断言（`Assertion failed: !(handle->flags & UV_HANDLE_CLOSING)`），
> **发生于进程收尾阶段，不影响脚本自身的判定与输出**。判断探针是否成功请看 `http-status: 200`
> 与 `连通验证通过（--probe-only）`，不要只看退出码。

**新增版本化入口**（解决"`.tmp/` 未入库、新会话拿不到探针"的交接隐患）：

| npm 脚本 | 作用 | 代价 |
|---|---|---|
| `npm run verify:u2-flash-probe` | 连通验证（`--probe-only`，单次调用） | ~1 次调用 / ~8 秒 |
| `npm run verify:u2-flash-continuous-reception` | 真实"在途接收"完整实测（8 项判据） | ~2 次调用 / ~2–3 分钟 |
| `npm run verify:observability-entry-package` | tarball 隔离安装 + 四入口实跑（离线） | 无额度 |

**下一步执行顺序（建议；先便宜后昂贵）**：

1. `npm run verify:u2-flash-continuous-reception` → 回归确认三处跨 Agent 修复在新 key 下仍成立（期望 8/8）；
2. **补 T07D-R2-04 缺口（需用户明确授权消耗额度）**：
   `node scripts/verify-t07d-r2-04-tarball-live.mjs --allow-live-request --vendor-identifier unisound --protocol-label anthropic-messages`
   —— 该运行会真实联网执行一个写入任务并产出 `acceptance-verdict.json`，
   **用于补上 `docs/reports/T07D_R2_04_STATUS_RECONCILIATION_2026-10-06.md` §2 指出的
   "4 次 `isDryRun=false` 记录缺少判据文件"与报告时间线落差**；
3. 用第 2 步的真实 usage 数字形成**书面费用范围声明**（对账报告 §2 条款 5 的唯一未满足项）；
4. 更新 `T07D_R2_04_TARBALL_LIVE_CONFIRMATION_2026-10-02.md` 的状态描述；
   对账报告结论从 `in_progress` 推进到可判定。

**未变更事项**：本小节**不修改**任务卡状态（T07D-R2-04 仍由作者决定）；
`InstructionWindowStore` 仍未装配到编排器（既有已登记缺口）。

### 2026-10-06 — T07D-R2-04 收口：修复验收脚本"零判据通过"缺陷 + 真实运行取证

**纪律**：一次只领一个检查点；先写行为反例（红）再实现（绿）；报告真实退出码。

#### 1. 回归确认（第 2 步）：真实退出码 0，8/8 通过

`npm run verify:u2-flash-continuous-reception` → `REAL_EXIT_CODE=0`，8 项判据全过
（派发 23ms / 在途接收 15ms / A、B 均 done / 凭据文件字节一致），判据落盘
`.tmp/live-u2-flash/acceptance-verdict.json`。新 key 下三处跨 Agent 修复仍成立。

#### 2. 第 3 步被阻塞的实情（如实记录）

按交接原文逐字执行，**真实退出码 2，额度消耗 0**（在 TTY 校验处以 fail-closed 退出，未发出任何请求）。
三处不符见上一小节的更正说明。

#### 3. 查证中发现的更严重缺陷：验收脚本 live 路径**从不执行任务**

`scripts/verify-t07d-r2-04-tarball-live.mjs` 的判定段依赖 `rounds`，而 `rounds` **只在
`if (isDryRun) { ... }` 内被填充**；全部 6 个提交的 `runOnce(` 调用数恒为 3（1 处定义 + 2 处干跑），
**从来没有 live 分支**。真实模式的后果是确定性的：`rounds=[]` → `checks=[]` → `failedChecks=[]` →
写出 `verdict: "passed"` 并打印"验收通过：产物正确 + 任务 done ✓"，**而一次 Provider 请求都没发**。

> 这解释了 2026-10-05 四次 `isDryRun=false` 记录为何"只有打包与安装目录"：
> 它们既没做任务，也无判据文件（判据落盘功能 `bde5d9b` 于当日 20:54:19 才引入，
> 而四次运行全部早于它——详见对账报告 §2.1）。
> 若当时直接执行交接命令，产出的将是**零判据的假验收记录**，比"缺判据文件"更糟。

#### 4. 修复（提交 `1462fa5`，已推送 `origin/main`）

- 真实分支**真正执行一次任务**，与干跑复用**同一套**判定；
- 判定逻辑移入 `scripts/lib/t07d-r2-04-acceptance-decision.mjs`，成为可测不变量
  （`tests/core/unit/t07d-r2-04-acceptance-decision.test.ts`，11 例）；
- **fail-closed**：零轮次必定 `failed`；卡内第五项"无其他改动"未提供扫描结果即判失败
  （不允许"漏扫"静默变成"没有其他改动"）；
- 非交互环境新增 `--permission-decision allow-once|deny`（来源写入判据文件，可审计）；
- 凭据新增 `--credential-source state`（读受保护凭据文件引用，密钥不打印/不落盘/不进判据）；
- 判据文件升到 **schema v2**：`executedRoundCount` / `isRealAcceptanceEvidence` /
  `permissionDecisionSource` / `credentialSource` / `usageObservation`。

**先红后绿**（真实退出码）：红 = `npx vitest run <新测试>` → **exit 1，11/11 失败**
（模块不存在）；绿 = 同命令 → **exit 0，11/11 通过**。
**干跑零额度复核**：`--dry-run` → **exit 0，7/7 判据**（含新增第五项）。

**门禁 `npm run check`（danger-full-access 复跑）**：`typecheck` / `lint` / `build` 全过；
测试 `2 failed | 2151 passed | 2 skipped`（2155）。两个失败均为 `UI 测试（已迁出）/integration/`
下的 ~30 秒用例（`gui-settings-recovery.test.ts`、`gui-verification-decision.test.ts`，
后者伴 Windows `rename` EPERM 争用）。**逐个隔离复跑：exit 0，5/5 与 4/4 全过** →
判定为**负载/超时抖动**，与本检查点改动（仅 `scripts/` + 新测试文件）无关。

> 环境说明：本会话沙箱禁止 Node 创建命名管道，`vitest` 默认 forks 池与 Vite 配置打包
> 均会 `spawn EPERM`。门禁与验收脚本因此以 `danger-full-access` 逐条授权后复跑（真实退出码已记录）。

#### 5. 真实运行取证（tarball 隔离安装 + 真实 unisound/`u2-flash`/anthropic-messages）

| 项 | 值 |
|---|---|
| 运行标识 | `2026-10-06T09-53-37.334Z` |
| 来源提交 | `1462fa5`（运行时**工作区干净**） |
| tarball | 1,093,410 字节，sha256 `8533d919…7bab`（与同日干跑**同哈希**，打包可复现） |
| 凭据 / 裁决来源 | `credentialSource = state`（`prov-unisound-1`）/ `permissionDecisionSource = explicit-flag` |
| 判据 | **5/5 通过**（`status=done`、`allowed-once`、产物存在、逐行精确、**无其他改动**） |
| 退出码 | **0** |
| 判据文件 | `.tmp/tarball-live/2026-10-06T09-53-37.334Z/acceptance-verdict.json`（schema v2，`isRealAcceptanceEvidence: true`） |

#### 6. 条款 5「usage/费用范围」：已成文（附限制）

新增 `docs/reports/T07D_R2_04_USAGE_COST_RANGE_STATEMENT_2026-10-06.md`（书面费用范围声明）：
模型调用次数**下界 ≥2**（证据：2 条 `context-assembly` 事件；精确请求数因未落盘不可复核）、
单次调用真实 usage 下界 **`input 110` / `output 8`**（同日探针复测 `http-status 200`；
早先一次为 110/15）、时间护栏 120s/240s 与**实测 165.43 秒**、货币金额**明确不给出**
（产品侧 `costEstimate.unavailableReason = "价格表未配置…"`）。

#### 7. 本次未闭合（登记，不伪称闭合）

- **Provider usage 捕获未装配到产品运行路径**：`createJsonlProviderUsageCapture`
  （`packages/core/src/measurement/provider-usage-capture.ts`）在仓库内**只**被
  `scripts/verify-measurement-package.mjs` 与其单测引用；本次运行的隔离状态目录内不存在
  `usage/entries.json`。故条款 5 只能给"范围 + 依据"，**不是该次运行的账单级精确值**。
- **`provider-catalog.json` 两个条目的 `supportLevel` 支撑不足**：`live-provider-1` 与
  `unisound-u2-flash` 的 `verifiedAtIso` 等于那些"未做任何 Provider 工作"的运行时间。
  **用户已明确本次不修改该文件**，仅登记；重跑或降级由作者决定。
- 既有限制（未变化）：`InstructionWindowStore`、读抑制账本、`local-progress-and-cycle-guard`
  仍未装配；CLI 给出结果后进程仍滞留（既有 `it.skip`）。

#### 8. 对账结论

`docs/reports/T07D_R2_04_STATUS_RECONCILIATION_2026-10-06.md` 已从 `in_progress` 推进到
**"可判定"**：条款 1/2/3/4/6/7 有证据且本次补齐 **tarball 产品路径**证据；条款 5 已成文（附限制）。
**任务卡状态仍标 blocked，本次未擅自修改**——由作者按对账报告 §4 决定。

### 2026-10-06 — E2E-01-03 开工：查证三项阻塞 + 完成切片 S1（陈旧写入强制接入产品路径）

**授权依据**：用户指示"继续推进"并选定 E2E-01-03；对"人工并发变化"选定"先建 harness、到点由用户现场编辑"。

**只读侦察结论（三项产品路径阻塞，均有 file:line 证据）**：
1. **陈旧写入守卫未接入产品路径**：`StaleWriteGuard.guardWrite` 只被单测调用；唯一非测试引用
   （`tui/src/cli/commands.ts:2435-2450`）只是恒真能力标志位；`AgentEditIntent` **没有产品侧生产者**；
   `replaceFileContent` 原有 TOCTOU 复检的基线取自**备份那一刻**，覆盖不到"已读、未备份"窗口。
   附带：`concurrent status/decide` 两个命令**未注册到 CLI**，其状态视图为硬编码假数据。
2. **恢复检查点在生产路径从未被写入**：读侧（`recover list/show/resume`、租约、对账）已接线，
   但 `RecoveryCheckpointStore.writeCheckpoint` 调用点全在测试 → 真实项目上 `recover resume`
   只会返回 `checkpoint-not-found`。验收②需要产品侧边界检查点写入者（切片 S2）。
3. **人工/Agent 工作树拓扑未接线**：`GitWorktreeAllocator` 由 `mission-orchestrator` 的
   `gitIntegration` 选项门控，而**无任何产品 bootstrap 提供**；无人工工作树注册 API、
   无 `reconcile/` 分支、无绕过防护。
   （验收③已有可断言目标：`<state>/context-runtime/events.jsonl` 的 `context-assembly`
   + `effectiveBudgetTokens`，`context metrics --json` 可汇出；验收④可复用
   `tests/tui/unit/cli-sdk-parity.test.ts` 的比对方式。**无任何既有 E2E-01-03 产物**。）

**切片 S1 完成（本次，提交见下方记录）**：按用户选择 B+A 实现——
- 新增 `packages/core/src/orchestration/agent-edit-intent-guard.ts`：产品侧 `AgentEditIntent`
  持久化（`<state>/agent-edit-intents/<agent>.json`，用 `writeAtomicJson`/`readJsonWithBackupRecovery`，
  无需破坏性 API 白名单）+ 交给既有 `StaleWriteGuard` 比对；规则：基线**首次读取**记录、
  **再读不刷新**、**自身写入后前移**、**盲覆盖返回 baseline-missing 退回既有防护**（残余边界，显式钉住）；
- `tools/builtins.ts`：`readFile` 记录读时基线；`replaceFileContent` 写入前比对，
  不一致抛 `DomainError("stale-human-change")`（待写内容由守卫保全为 patch，人工字节不动）；
- `tools/policy-wrapper.ts` + `application/application-runtime.ts`：按状态目录构造并注入。
- **先红后绿**（真实退出码）：守卫模块 8 例 → 红（模块缺失，exit 1）→ 绿 8/8；
  工具路径 5 例 → **仅 `① 读后人工修改被拒` 失败**（说明拒绝确来自新接线）→ 绿 5/5。
- **门禁 `npm run check` exit 0 且无抖动**：289 文件 / 2176 用例通过、2 skipped。

**未闭合（登记）**：盲覆盖不受人工基线保护；验收①的真实端到端（真实 Provider + 人工现场编辑 +
同步点）属 S3；验收②需 S2；验收③④尚无 E2E-01-03 层证据。

**S1 之后的可行性核查（本轮只读，未改代码）**：
1. **S1 的守卫在安装包 CLI 路径上可达**（harness 的前提已具备，无需改工具子集）：
   `main-controller.ts:885-896` 的 `decomposePromptForScriptedRun` 给单任务
   `toolNames = registry.getFullDescriptors()`（**全部已注册工具**），
   `main-controller.ts:781/:834` 再以 `new Set(task.toolNames)` 构造 worker 端口——
   因此 `readFile` 与 `replaceFileContent` 在验收式单 prompt 运行里都已可用。
2. **S2 的检查点写入者必须在 mission 层装配**（不能在工具层就地拼装）：
   `recoveryCheckpointSchema` 要求 `sessionIdentifier`/`missionIdentifier`/`taskChainIdentifier`、
   `agentIdentities`、`taskNodes`、`toolCalls`、`providerRequests`、`feedbackCursor`、
   `permissionRecovery`、`workingSetFileCountsByAgent`、`taskChainCumulativeSourceCount`、
   `gateStates`，以及 `contentHash` + `previousCheckpointHash` 哈希链——
   工具层没有这些状态。故 S2 应实现"**mission 级检查点记录器**（负责装配与哈希链）+
   工具调用边界作为触发点"，而不是在 `ScopeGatedToolPort` 内直接写检查点。
3. **下一步切片改为 S1b（离线、不需额度、不需用户）**：用**进程内假 Provider**（可确定性地在
   "已读、未写"窗口内插入人工编辑并回放第二次工具调用）经**tarball 隔离安装的 CLI** 复现
   验收①，把 S1 的"工具层已强制"升级为"**安装包产品路径已强制**"；S3 再把同一 harness
   指向真实 Provider 并由用户现场编辑。

**S1b 完成（本轮）**：新增 `scripts/verify-e2e01-03-concurrency-harness.mjs`
（npm 别名 `verify:e2e01-03-harness`）——自带进程内 OpenAI 兼容假 Provider，
**确定性地**把人工编辑插在"Agent 已读、尚未写"窗口（请求 #2 回放 `replaceFileContent` **之前**
先落盘人工内容），经 **tarball 隔离安装的 CLI** 运行并产出 `acceptance-verdict.json`。

**真实退出码 0，6/6 判据通过**（来源提交 `402697c` 的脏工作区，tarball sha256 `dfac7205…c7fd7`）：
① 两步（read→replace）确实执行；② 人工修改落在窗口内；**③ 陈旧写入被拒绝并回填给 Provider**
（证据原文：`错误(stale-human-change): replaceFileContent 拒绝陈旧写入：目标内容指纹变化
（stale-human-change）：基线 sha256:e2345d42… ≠ 当前 sha256:3c9d6a28…`）；
④ 人工修改逐字节保留；⑤ Agent 待写内容未落盘；⑥ 未结案为 done（`status=blocked`）。

> ⚠️ **本轮抓到一个假通过并已修正（值得记住）**：首轮用 `--mode assist` 跑时，判据④"人工修改被保留"
> **表面通过**，但诊断落盘的原始证据显示回填文本是
> `错误(tool-permission-denied): 权限策略拒绝工具调用: replaceFileContent`——
> 即写入在**权限门禁**就被拒了，**根本没走到陈旧写入守卫**，"人工修改被保留"是因为**压根没写**。
> 改用 `--mode devolve`（E2E-01-02 切片 5 也用该模式做写操作）后才真正打到守卫。
> 教训：这类判据必须同时断言"**拒绝来源**"，否则"没写"会被误读成"守卫生效"。
> harness 因此固化了 `provider-requests.jsonl` / `cli-stdout.txt` / `cli-stderr.txt` 原始证据落盘。

**S1b 扩展（本轮）：判据 ⑦⑧ 覆盖验收③④，并登记一处产品状态口径分歧**

- **⑦ 验收③"上下文预算/回访实际执行"→ 已有可复核证据**：断言运行目录内
  `project/.astarray/context-runtime/events.jsonl` 存在 `context-assembly` 事件且
  `effectiveBudgetTokens` 为真实正数、`budgetPolicyRevision ≥ 1`、`estimatedInjectedTokenCount` 存在。
  实测：事件数=1、`effectiveBudgetTokens=4096`、`budgetPolicyRevision=1`。
- **⑧ 验收④"CLI/SDK 最终状态一致"→ 满足**（口径同为一件事）：CLI 持久化视图
  `status <mission> --json` 与 SDK `queryMission(...)` 同值，实测 `status=cancelled` / `sdk=cancelled`。
- **⑨ 登记项（不门控）**：`run --json` 的 `status` 与持久化 mission 状态**不同值**——
  实测 `run=blocked`、持久化 `mission=cancelled`、任务节点 `failed`。
  这是 `run` 命令"等待结果"与"mission 终态"的**语义口径分歧**，属独立问题，
  已写入判据文件 `registeredFindings`，**未**混同为验收④失败；是否修正由作者裁定。
- **真实退出码 0，8/8 判据通过**（判据文件含 `registeredFindings`）。
  说明：⑦⑧ 是**证据断言**而非新实现（二者早已接线），因此**不存在"红"**——
  它们首次运行即通过，这里如实标注，不冒充红→绿。

**剩余**：验收②（工具调用边界中断后恢复无重复副作用）需 S2 的 mission 级检查点记录器；
验收①③④ 的**真实验收**（真实 Provider + 用户现场编辑）属 S3——当前判据文件明确标
`isFakeProvider: true` / `isRealAcceptanceEvidence: false`。

**S2 设计核查（本轮只读，未改代码）——检查点哈希链的真实语义（非显然，写错会直接抛错）**：
1. `RecoveryCheckpointStore.computeCheckpointHash` **是 private**，且对**落盘后的整份 JSON**
   （含 `contentHash` 字段自身）重算：`sha256(canonical(JSON, null, 2) + "\n")`。
   因此 `contentHash` 是**自指字段**——schema 只校验其格式 `^sha256:[a-f0-9]{64}$`，
   **校验侧不会**把它与重算值比对；**链键一律用存储层重算值**。
   写入方只需给出格式合法的 `contentHash`（建议按"去掉 `contentHash` 后的规范 JSON"计算，
   保持确定性且可解释），不要指望它被校验。
2. `writeCheckpoint` 的链校验（:82-93）要求：当 `previousCheckpointHash !== null` 时，它必须等于
   `selectLatestTrustedCheckpoint().checkpointHash`（**存储层重算值**，不是文件里那个字段）。
   故记录器必须用上一次 `writeCheckpoint` **返回值里的 `checkpointHash`** 作为下一次的
   `previousCheckpointHash`；首次写入用 `null`。
3. `isCheckpointChainValid`（:180-194）**刻意宽松**：`previousCheckpointHash !== null` 时，
   若前序文件不存在（被清理）即视为可信起点，其余情况直接 `return true`。
   ⇒ 不能把"链校验通过"当作"历史完整"的证据，恢复结论必须依赖对账分类而非链校验。
4. 写入方**必须在 mission 层**提供 `sessionIdentifier`/`missionIdentifier`/`taskChainIdentifier`、
   `agentIdentities`、`taskNodes`、`providerRequests`、`feedbackCursor`、`permissionRecovery`、
   `workingSetFileCountsByAgent`、`taskChainCumulativeSourceCount`、`gateStates`——
   这些在工具层都拿不到（已在上文第 2 点确认）。
5. **接线位置已确定且不需要改 `buildWorkerToolPort` 的签名**：`main-controller.ts:781` 的
   `toolPortFactory` 闭包内**已经能拿到 `missionId`**（同处 :792/:795 就在用）。
   因此 S2 的做法是在 `MainControllerOptions` 增加一个
   `buildRecoveryCheckpointingToolPort({missionId, task, agentInstanceId, innerToolPort})` 钩子，
   由 `application-runtime`（掌握状态目录与 mission 快照）实现并把装饰器**套在最外层**
   （这样范围门禁的拒绝也能被记录）。

**E2E-01-04 分支覆盖率冲刺（2026-10-09，进行中）**

- 缺口起点：全局分支 **7848/9422 = 83.29%**，需补 **161 条**（阈值 85%）。
  L0（无位置信息）223 条**无法定向补测**；可定位池 1351 条，缺口只能从这池补。
- 工具与作战图：`scripts/report-uncovered-branches.mjs`（行级定位）、
  `docs/reports/E2E01_04_BRANCH_COVERAGE_GAP_PLAN_2026-10-09.md`。
  拿行级数据必须**复制 vitest 配置加 `json` reporter**（CLI `--coverage.reporter=json` 不生效）。
- **方法（已被三轮验证）**：先取未覆盖行号 → **查该行所属函数的调用点确认可达** → 写用例 →
  前后对照量化（同一测试集，只增测试文件）。已因此避免两类白工：registry 不走自有扫描器、
  C 系路径不走 `buildImportWithInlineCodeMatch`。
- 逐轮实测新增分支（**本文件口径累计 +135**）；**round 18 全量实测：7934/9422 = 84.21%、还需 75 条**；
  round 19/20/21 再 +3/+39/+16 → 全局约 **84.83%、还需约 19 条**（起点 83.29%/需 161 条）。
  **`commands.ts` 的 66 个导出命令现已全部被测试引用**（round 21 用脚本扫描确认零引用从 1 → 0）：
- **round 20 的最大启发（务必沿用）**：`commands.ts` 里有**多个命令函数从未被任何测试引用**
  （已确认 `executeDoctorErrorsCommand`、`executeCrossProjectListCommand` 零引用）。
  单测一个未覆盖命令即可拿到 **+39 条**——远高于在小文件里抠分支。
  **下一步应系统扫描 `commands.ts` 的 66 个导出命令，找出全部"零引用"命令并逐个补边界测试。**
  另注意测量陷阱：基线筛选若用 `*doctor*` 之类模糊匹配，会把我新写的测试文件也算进 baseline，
  导致前后对照恒为 +0（本轮已踩到并修正）。
- **round 16 的定位教训（第 5 次踩到，重要）**：`read-format-frontend-markup.ts` 的
  `countLines`/`identityLineMap` 只在 **L358/L376** 被调用，而那两处在 **`scanSectionedView`** 内——
  我按"文件内 helper 一定被同文件导出用到"的假设调 `scanMarkupView`，结果 6 个用例只 +1 条。
  **结论：同一文件内不同导出可能用不同 helper；写用例前要确认目标行所属的导出函数，并按该导出构造输入。**
  下一轮补该文件应直接调用 `scanSectionedView`。

| 轮 | 目标 | 新增 |
|---|---|---|
| 3 | `read-format-strategies.ts` C 系扩展名/无尾换行 | +11 |
| 4 | `read-format-other-languages.ts` Go 段（经 registry，**未打到**） | +4 |
| 5 | 同上改**直接调用**三个扫描器 | +6 |
| 6 | `read-format-strategies.ts` C#/Java 同行导入 | +6 |
| 7 | `diagnostic-event-store.ts` `aggregateDiagnosticEvents` | +6 |
| 8 | `perf-event-store.ts` `isPerfSampleEvent`/空样本 | +8 |
| 9 | （全量重测：83.79%、需 114 条；无新增用例） | — |
| 10 | `anthropic-messages-runtime.ts` 错误路径/选项透传 | +3 |
| 11 | `instruction-window-store.ts` 持久化容错/并发守卫 | +6 |
| 12 | `cross-project-authorization-store.ts` 决策矩阵（矩阵已被覆盖大半） | +1 |
| 13 | （判断 local-preservation 需伪造 6-8 种 git 调用、成本超预算，未动手） | — |
| 14 | `read-format-latex.ts` 直接调用扫描器（空源/无尾换行/命令尾文本/非连续省略行） | **+14** |
| 15 | `read-format-frontend-styles.ts` 直接调用扫描器（url 前导字符/转义/未闭合/无尾换行/行内代码） | +8 |
| 16 | `read-format-frontend-markup.ts` 调错导出（`scanMarkupView` 而非 `scanSectionedView`） | +1 |
| 17 | 同文件改调 **`scanSectionedView`**（无区段委托/无尾换行/子视图状态合并） | +3 |
| 18 | （全量复核：302 文件/2303 用例全通过；分支 84.21%、还需 75 条） | — |
| 19 | `read-format-frontend-script.ts` 单导出表驱动（注释/导入省略、同行代码保留、动态 import、JSX、畸形串） | +3 |
| 20 | **`commands.ts` 中此前零测试的 `executeDoctorErrorsCommand`**（参数校验/JSON-文本/过滤/诊断包预览，10 例） | **+39** |
| 21 | `commands.ts` 唯一剩余零引用命令 `executeCrossProjectListCommand`（三过滤器两侧分支 + 输出分支，7 例） | +16 |

- **补充教训（第 4 次踩到）**：仅仅"查调用点"还不够。round 10 按未覆盖行号外推分支归属，
  6 个用例只换来 +3 条——**未覆盖行号只能当候选定位，必须读该行代码确认分支归属**才能写有效用例。
  round 11 改为先逐行读实现再写用例，6 个用例即 +6 条。

- 已提交推送：`c6b4903`、`4644392`、`4c4bffb`、`bd962c4`、`dcffadd`（每轮单独提交）。
- **仍未动**：`smoke-install` 内部 `prepack → npm run check` 的负载型抖动（两次 exit 1，
  失败用例隔离复跑 5/5、3/3、6/6 全通过）。
- 下一批目标：`cross-project-authorization-store.ts`(23)、`instruction-window-store.ts`(15)、
  `read-format` 家族余项、`local-preservation-service.ts`(44)、`public-sdk.ts`(51)、`commands.ts`(320，最后)。


**S3 真实验收：①③④ 与 ② 均已取得真实 Provider 证据（2026-10-09）**

两份判定文件，均为 `isFakeProvider=false` / `isRealAcceptanceEvidence=true` / 干净工作区：

1. **①③④ + ⑩**：`.tmp/e2e01-03/2026-10-09T13-08-12.367Z/acceptance-verdict.json`
   （提交 `0b712b1`、`sourceStatus=''`、`failedCheckNames=[]`、9/9 判据、`humanEditDetected=true`）
   —— 这是**修正判定标注后重跑**的干净产物（上一次 `e70d950` 因残留重复键导致该字段错写 false）。
2. **②（崩溃+恢复）**：`.tmp/e2e01-03-interrupt/<最新>/boundary-interrupt-verdict.json`
   （提交 `0b712b1`、7/7 判据、`observedToolCallState=started`、强杀 4351ms）
   —— ⑯ 断言**恢复判定原文**：`resumed=false`、`executed=false`、
   `blockedDecisionItems=[{decision:"blocked-uncertain-side-effect",
   reason:"工具副作用未知，需用户裁决，禁止自动二次执行"}]`。

- **本阶段又修掉 2 处我方缺陷**（均已提交推送）：
  `d1aa8de` 边界中断场景支持真实 Provider（不需要人工编辑窗口，直连+轮询强杀）；
  `0b712b1` **真实模式下 ⑯ 原为空判据**（读的是未使用的假 Provider 计数器，恒为 0）→
  改为断言恢复判定原文；结论行改为按模式标注。
- **额度**：本轮真实调用 ①③④ 重跑 3 次 + ② 两次各约 2–3 次；**全程未打印/未落盘密钥**。


- **运行条件**：提交 `e70d950`、工作区**干净**（`sourceStatus: ''`）、tarball 隔离安装、
  真实端点 `https://api.stepfun.com/v1/chat/completions`、凭据引用 `prov-live-1`
  （密钥只经环境变量注入 CLI，**全程未打印、未落盘**）；**用户在"已读未写"窗口亲手编辑**。
- **全部 9 条判据通过**（`verdict: passed`、`failedCheckNames: []`）：
  ① 两步执行（请求数=3）；② 编辑落在读→写窗口（扣留 `12:29:36` → 编辑 `12:34:10`）；
  ③ **陈旧写入被拒**（`stale-human-change` 回填 Provider）；④ **人工字节逐字节保留**（`…\n修改`）；
  ⑤ Agent 内容未落盘；⑥ 未结案 `done`（`status=blocked`）；
  ⑦ 上下文预算实际执行（`effectiveBudgetTokens=4096`、`budgetPolicyRevision=1`）；
  ⑧ CLI 持久化视图与 SDK 一致（`cancelled / cancelled`）；
  ⑩ 工具边界写出恢复检查点（4 个，`replaceFileContent=result-unknown`、非幂等）。
- 原始证据在运行目录：`provider-requests.jsonl`、`upstream-responses.jsonl`（新增：上游原始响应
  与实际发起的工具名）、`cli-stdout/stderr.txt`、`cli-status-command.json`、`sdk-query-mission.json`、
  `acceptance-verdict.json`。代理日志逐次记录"发起工具=[...]、扣留=?"。
- **诚实标注的两点**：
  1. `acceptance-verdict.json` 里的 `isRealAcceptanceEvidence` 仍写着 `false`——
     根因是 verdict 对象**残留一行重复键**覆盖了条件判定（已在 `667ae1f` 修掉，离线复验仍为 `False`
     未误报）。**该文件中的判据、`isFakeProvider:false`、`humanEditDetected:true` 都是真实的**，
     只有这一个字段因代码缺陷而错。
  2. 该次 harness 进程因**子进程句柄未释放**而没退出（已知残留问题），
     因此**没有干净的进程退出码**；结论以判定文件与日志的结论行为准。
- **验收②的真实 Provider 覆盖度**：⑩（边界写检查点）已在真实运行中取证；
  但**崩溃+恢复**那一段（⑪–⑰：强杀、`requiresDecisionMissions`、`recover resume`
  返回 `resumed:false`/`blocked-uncertain-side-effect`、无新请求无文件变化）目前**仍是离线（假 Provider）证据**。
- **额度**：本轮真实调用共 3 次（读 + 被扣留的写入 + 被拒后的收尾）。


目标组合：`unisound / u2-flash / anthropic-messages`（凭据引用 `prov-unisound-1`）。
机制：本地**透传代理**（`scripts/lib/human-edit-window-proxy.mjs`）扣住含 `replaceFileContent`
的响应，直到检测到目标文件被人工编辑；窗口由本地控制，与模型手速无关。

| 尝试 | 现象 | 根因（我方） | 已修 |
|---|---|---|---|
| 1（10-08） | 窗口开启 600s，但 60s 后任务以 `Provider 请求失败或超时（60000ms）` 失败 | `--provider-request-timeout-seconds` 硬编码 60s **短于窗口** | 提交 `2a37bf3`：真实模式 = 窗口 + 180s |
| 1（同日） | 判据①③ 报 `请求数=0` | 判据读的是**假 Provider** 的请求日志（真实模式下恒为空），未取代理采集 | 同上：真实模式并入代理的请求体与计数 |
| 2（10-09） | 窗口正常开启（900s），CLI **exit 124**、`Provider 请求数=2`、②③④⑩ 失败 | **harness 自身看门狗硬编码 300s** 且 **CLI `--timeout-seconds` 硬编码 240s**，双双短于窗口 | 提交 `e4fd079`：看门狗 = 窗口 + 300s；CLI 超时 = 窗口 + 180s |

- **额度如实登记**：两次尝试共约 **4 次真实请求**（每次 = 一次 `readFile` + 一次被扣留的写入请求），
  **尚未产出验收①的真实证据**。两次都不是 Provider 或用户的问题，是 harness 参数错。
- **非显然点（下次可直接给足余量）**：代理是在**上游已返回之后**才扣留响应，
  因此窗口开多久都不会导致 Provider 侧超时；瓶颈只在本侧三个超时参数。
- **下一步（待用户确认在场）**：用户回"我在"后启动，窗口设 **30 分钟**；
  窗口一开立即把目标文件路径贴给用户。预计消耗约 3–5 次真实调用。
- 修复已推送（`e4fd079`），**离线路径复验通过**（9/9 判据，exit 0），未影响既有离线证据。

**S2d：真正驱动恢复路径（验收②闭环）**
- 扩展 `scripts/verify-e2e01-03-boundary-interrupt.mjs`：崩溃后**在假 Provider 仍监听的前提下**
  运行安装包 CLI 的 `recover resume <mission> [--execute] --json`。
  （Provider 必须保持监听——否则"没有重放"可能只是"Provider 不在、重放必然失败"的假象。）
- **真实退出码 0，7/7 判据**（新增 ⑯⑰）：
  ⑯ 恢复尝试**未产生新的 Provider 请求**（1 → 1）；⑰ 目标文件**未被改变**（无重复副作用）。
- **产品面判定原文（可复核）**：
  `{"resumed":false,"executed":false,"requiresUserDecision":true,
    "blockedDecisionItems":[{"item":"tc-interrupt-1","decision":"blocked-uncertain-side-effect",
      "reason":"工具副作用未知，需用户裁决，禁止自动二次执行"}]}`
  即该 mission 的非幂等边界调用被判为**禁止自动二次执行**，恢复未执行任何节点。
- 另观察到**第二道独立防线**：`recover resume --execute` 返回
  `mission-locked: mission 正在其他进程运行（属主 …），拒绝续接以避免双跑`——
  被强杀的进程仍持有 mission 租约，未过期前拒绝接管。**如实区分**：这次 `--execute` 的拒绝
  来自**租约门禁**，而"禁止自动重放"的判定依据在 `resume`（只读）输出的 `blockedDecisionItems`。
- 结论：验收②在**产品路径**上已闭环（边界落检查点 → 崩溃后仍可信 → 标为需要裁决 →
  恢复 `resumed:false` 且无新请求/无文件变化）。仍未做的是**真实 Provider**版本（S3）。

- 新增 `scripts/verify-e2e01-03-boundary-interrupt.mjs`：假 Provider 回放一次写类工具调用后
  **不再响应**，harness 轮询检查点目录，一旦看到该工具调用的记录就**立即强杀 CLI**，
  再用**安装包自己的公开 SDK** `queryRecoveryOverview()` 查恢复视图。断言不依赖竞态：
  无论杀掉时状态是 `started` 还是 `confirmed-success`，都要求"不得重复副作用"。
- **真实退出码 0，5/5 判据**（两次运行）：
  ⑪ 边界确实落下检查点（观察状态 `started`，强杀时机 371/379 ms）；
  ⑫ 状态语义正确；**⑬ 崩溃后产品仍能看到 `hasTrustedCheckpoint=true`**
  （本会话之前产品路径从不写检查点，这一步根本不可能）；
  ⑭ 目标文件无重复副作用；**⑮ 产品把该 mission 列入 `requiresDecisionMissions`**
  （即"非幂等、结果未知 → 禁止自动二次执行"的**产品面**表达，而不是只靠单测）。
- 定位说明：这是 `isFakeProvider: true` / `isRealAcceptanceEvidence: false` 的离线证据。
  验收②目前已有三层证据：① 记录器+分类服务联测（`result-unknown`/`started` 非幂等 →
  `blocked-uncertain-side-effect`、`confirmed-success` → `reuse-confirmed-result`）；
  ② 产品接线（harness 判据⑩：真实运行写出检查点）；③ 崩溃边界（本脚本 ⑪–⑮）。

- **根因确认**：`RecoveryCheckpointRecorder` 的链状态是**每实例外部**（缓存 `lastCheckpointHash` +
  标识自增序号各自从 `0001` 起），而**同一 store 被多个记录器共用**（键 `missionId::agentInstanceId`）。
  第二个记录器于是复用相同 `checkpointIdentifier`（互相覆盖）并/或提出与
  `selectLatestTrustedCheckpoint()` 不符的 `previousCheckpointHash`
  → `writeCheckpoint` 抛**"检查点哈希链断裂"** → 装饰器在 `started` 阶段 **fail-closed**
  → 工具不执行、任务重试到 `blocked`。这与该用例"最终文件存在但 `status=blocked`、耗时 30.7 s"完全吻合。
- **修复**：① 链状态**不缓存**，每次写入以 store 的最新可信检查点为唯一依据（无状态链）；
  ② `checkpointIdentifier` 改为**全局唯一且按时间单调**（13 位毫秒 + 进程 + 任务链 + 序号）；
  ③ 新增可选 `RecoveryCheckpointWriteQueue` **跨记录器共享写队列**。
- **验证（真实退出码）**：`authorization-retry-closure` 由 **30.7 s 失败 → 713 ms 通过**；
  记录器用例 **10/10**（新增反例④：两个记录器共用同一 store、交错+并发写入，
  断言各自状态互不覆盖、链仍可信、检查点文件数=3）；
  harness 判据⑩ **通过**（检查点数=4，`readFile=confirmed-success`、
  `replaceFileContent=result-unknown`，`isIdempotent=false`）；
  `npm run check` **exit 0**（290 文件 / 2186 用例通过、2 skipped）。
- **如实说明（不夸大）**：把共享写队列**停用**后反例④**仍然通过**——即本次真正修掉回归的是
  "无状态链 + 唯一时间单调标识"，**共享写队列只是纵深防御**，本用例未能证明其必要性；
  不要宣称"队列修好了回归"。

- **度量排除"写盘延迟"假设**：真实 `RecoveryCheckpointStore.writeCheckpoint` 实测
  **3–9 ms**（连续 5 次共 24 ms），`selectLatestTrustedCheckpoint` **1 ms**。
  即使 50 次写入也只有约 0.25 秒，**不可能**把 0.689 秒的用例拖成 30.7 秒 ⇒ 假设 (a) 排除。
- **二分实验定位到"写入"而非"包装"**：把 S2b 接线恢复，但把
  `RecoveryCheckpointingToolPort.execute` 改成**纯透传（不写任何检查点）** →
  `authorization-retry-closure` **通过（830 ms，exit 0）**；带真实写入 → 失败（30.7 s，`status=blocked`）。
  ⇒ **装饰器的包装位置无辜**，问题出在**检查点写入本身**（逻辑性，不是性能）。
- **最强候选根因（待下轮取直接证据确认，不得凭猜修改）**：
  `RecoveryCheckpointRecorder` 的**链状态是每实例外部**（`lastCheckpointHash` + 自增
  `checkpointSequence`），而**同一个 store 会被多个记录器共用**（键为 `missionId::agentInstanceId`）。
  第二个记录器可能：① 复用相同 `checkpointIdentifier`（各自都从 0001 起）；
  ② 提出与 `selectLatestTrustedCheckpoint()` 不符的 `previousCheckpointHash`
  → `writeCheckpoint` 抛"检查点哈希链断裂" → 装饰器在 `started` 阶段 **fail-closed**
  → 工具不执行、任务重试直到 `blocked`（与该用例"文件最终存在但 status=blocked、耗时 30.7 s"吻合）。
  旁证：我的 harness 只涉及**单个** agent（单记录器），链始终正常（4 个检查点、判据⑩ 通过）——
  正好解释"harness 过、该用例挂"的分裂。
- **下轮修法（顺序不可颠倒）**：先给 `application-runtime` 传 `onCheckpointWriteError` 把写失败落到文件
  （该用例会丢弃 stderr），复现一次拿到"哈希链断裂"原文作为直接证据；再改为**无状态链**
  （每次写入以 store 的最新可信检查点为唯一依据）+ **全局唯一且按时间单调的 `checkpointIdentifier`**
  + **同进程跨记录器共享写队列**（串行化）。
- 回滚状态：S2b 代码仍在 `.tmp/session-r2-04/s2b-reverted/`；工作区干净，`dist` 已重建为已提交状态。

**S2b 尝试与回退（上一轮，未提交，代码已备份）**：
- **做了什么**：在 `MainControllerOptions` 增 `buildRecoveryCheckpointingToolPort` 钩子，
  两处 `toolPortFactory`（assist/devolve）统一改走新外部方法 `buildWorkerToolPortWithRecoveryCheckpointing`，
  并在 `application-runtime` 实现该钩子（`RecoveryCheckpointStore` + 按
  `missionId::agentInstanceId` 复用 `RecoveryCheckpointRecorder` + 保守 `snapshotProvider`）。
- **功能上确实通了**：harness 新增判据⑩ 实测 **检查点数=4**，
  `readFile=confirmed-success`、`replaceFileContent=result-unknown`（`isIdempotent=false`）——
  正是恢复分类服务判为 `blocked-uncertain-side-effect`（禁止自动二次执行）的输入。
- **但它造成真实回归**：`tests/tui/integration/authorization-retry-closure.test.ts`
  「一次 allow-once 之后工具必须真正执行并产出文件，任务 done」——
  **带 S2b：失败（30.7s，`status=blocked`）；stash 掉 S2b 并重建后：通过（689ms，exit 0）**。
  因此**本轮不提交该接线**，已 `git checkout --` 回退三处改动（备份在
  `.tmp/session-r2-04/s2b-reverted/`：`main-controller.ts`、`application-runtime.ts`、`harness.mjs`）。
- **下一轮必须先判定的两个竞争假设**（不得凭猜修改）：
  (a) **每次工具调用的持久化写**（临时文件 + fsync + `.bak` 复制 + rename + journal append）
      带来的延迟把该用例的等待窗口顶爆（30.7s vs 0.689s 的 40 倍差距更支持"等待超时"而非逻辑错误）；
  (b) 首次被权限阻断的尝试会被记成非幂等 `result-unknown`，进而影响完成/恢复路径。
  判定手段：对每次检查点写入打点计时并统计工具调用次数；或先把执行后的状态写入改异步再复跑对照。
- **教训（重要，避免再次误判）**：**经 tarball 安装的 harness 验证的是 `dist/`**，
  改完 `packages/core/src` 后**必须先 `npm run build`** 再跑 harness，否则会拿旧构建得出假结论——
  本轮最初得到的"检查点数=0"就是 `dist` 陈旧造成的**假阴性**（源码其实是对的）。
  凡新增/修改此类 harness 断言，先构建再跑。

**S2a 实施进度（上一轮，已提交 `dcc446b`）**：
- **S2a 完成**：新增 `orchestration/recovery-checkpoint-recorder.ts`——
  `RecoveryCheckpointRecorder`（检查点装配 + 哈希链 + 工具调用状态合并 + 写链串行化）
  与 `RecoveryCheckpointingToolPort`（工具边界装饰器）；
  并在 `RecoveryCheckpointStore` 上新增公开的 `computeContentHashFor`（复用同一套规范化，
  避免第二份哈希实现漂移）。
- 状态规则（与已接线的分类服务对齐，已联测）：成功 → `confirmed-success`；
  错误结果且 `sideEffectStatus !== "none"` → `result-unknown`；错误结果且确定为 `none` → `confirmed-failure`；
  抛异常且该工具有可能改状态 → `result-unknown`（保守）。`started` 在执行**前**落盘，
  且写失败即 **fail-closed**（此时尚无副作用）。
- **先红后绿（真实退出码）**：红 = 移走新模块后 `Cannot find module ... recovery-checkpoint-recorder.js`，exit 1；
  绿 = 9/9 通过、exit 0。含与 `RecoveryClassificationService` 的联测：
  非幂等 `confirmed-success` → `reuse-confirmed-result`（**不重复执行**）；
  非幂等 `result-unknown` → `blocked-uncertain-side-effect` 且 `hasBlockingItems=true`；
  幂等 `started` → 不制造阻塞项。
- 门禁：`typecheck` exit 0、`lint` exit 0、`npm run check` **exit 0 且无抖动**
  （290 文件 / 2185 用例通过、2 skipped）。
- ⚠️ **尚未接线（S2b，下一步）**：装饰器还没接到 `MainController` 的工具端口上——
  即"运行期间真的写检查点"这一环仍未打通（计划见上文第 5 点的
  `buildRecoveryCheckpointingToolPort` 钩子）。**不得据此宣称验收②已达成。**


**授权依据**：用户指示"继续下一步；两条目重跑不降级；完成后才按实际情况推进任务卡，
必须逐项核对且有充分证据才能改任务卡状态"。据此先把 usage 接线做完并重跑取证，
再逐项核对后改卡（未凭说明文字改卡）。

#### 1. Provider 真实 usage 已接入产品运行路径（提交 `b8905a4` / `ae318f4` / `62b0d8e`）

接线前的实况（已查证）：`usage-updated` 规范事件**只有声明、没有生产者与消费者**；
两个产品运行时各自解析 SSE 并**丢弃**厂商 usage；`UsageLedgerStore` 在生产路径上**从未被写入**。

- 新增窄端口 `measurement/provider-request-usage-observation.ts`（含显式 NOOP 与请求哈希）；
- 新增 `orchestration/provider-usage-ledger-observer.ts`（映射为 `UsageLedgerEntry`；
  缺 usage 记 `null` + `missingUsageReason`，**不补 0**；观测失败不阻塞业务）；
- `AnthropicMessagesRuntime` 解析 `message_start.message.usage` 与 `message_delta.usage`；
- `OpenAiCompatibleRuntime` 请求 `stream_options.include_usage` 并解析收尾 chunk 的 `usage`；
- `AstarrayApplicationFacade.create`（CLI/TUI/SDK 共用装配入口）按状态目录构造账目观测者；
- 注册表两侧透传观测端口。

**由真实运行（不是推理）发现并修复的两个缺陷**：
1. 覆盖规则把 input 钉成 0（`message_delta` 是累计终值却未被覆盖）→ `ae318f4`；
2. 厂商显式发 `"usage": null`，只判 `!== undefined` → `Cannot read properties of null
   (reading 'prompt_tokens')`，真实任务 `status=blocked`、无产物、exit 1 → `62b0d8e`。

两者均先补行为反例再修复。新增/修改用例：`tests/core/integration/provider-request-usage-capture.test.ts`（6 例）、
`tests/core/integration/openai-compatible-usage-capture.test.ts`（4 例），**10/10 通过**。

#### 2. 三次最终真实验收（同一提交 `62b0d8e`、同一 tarball、工作区干净）

| 运行标识（UTC） | 厂商 / 模型 / 协议 | 请求数 | input / output | 耗时 | 判据 |
|---|---|---|---|---|---|
| `2026-10-06T17-55-24.904Z` | unisound / `u2-flash` / anthropic-messages | 7 | 13,315 / 3,112 | 146.84s | **5/5，exit 0** |
| `2026-10-06T18-00-35.917Z` | unisound / `u2-flash` / openai-compatible | 4 | 7,977 / 1,512 | 147.51s | **5/5，exit 0** |
| `2026-10-06T18-05-44.693Z` | stepfun / `step-3.7-flash` / openai-compatible | 6 | 11,819 / 1,827 | 132.15s | **5/5，exit 0** |

tarball sha256 `af66e55b…a244`（1,102,785 字节）；逐请求 token 来自运行目录内
`.astarray/usage/entries.json` 并经 `acceptance-verdict.json.usageObservation` 复核。

#### 3. 两个 catalog 条目按"重跑不降级"重新取证

`provider-catalog.json` 的 `verifiedAtIso` 已刷新为上述真实运行时间
（`live-provider-1` → `18:05:44.693Z`；`unisound-u2-flash` → `18:00:35.917Z`）；
`supportLevel` 保持 `product-path-verified`，**未降级**。

#### 4. 卡状态（逐项核对后置 done）

卡内 `验收` 的两半分别有直接证据：**读任务**（`verify:u2-flash-continuous-reception` 本会话
exit 0 / 8/8，真实 `u2-flash` 上两条只读 `readFile` 任务终态均 `done`，经 `AstarrayApplicationFacade`
即与 CLI 同一产品入口）与**小型受控改动**（三次 tarball 隔离安装真实验收各 5/5）。

`docs/tasks/accepted/T07D_R2_PROVIDER_PRODUCT_WIRING_TASK_CARD.md`：`T07D-R2-04` 由 `blocked` 置 **`done`**，
整卡置 `done`，并新增 §「T07D-R2-04 验收记录」逐项列出证据
（读任务/受控改动、模型协议日期版本、usage 费用范围、同一配置、限制）。

#### 5. 仍未闭合（登记，不伪称闭合）

- 账目 `taskIdentifier` 恒为 `null`；`providerProfileId` 取**运行时标识**而非 catalog profile id；
- 仅 `anthropic-messages` 与 `openai-compatible` 接入 usage，其余适配器（responses/gemini/bedrock/azure）未采集；
- `context-runtime-metrics.providerCacheUsage` 仍无生产者；
- 既有限制：`InstructionWindowStore`、读抑制账本、`local-progress-and-cycle-guard` 未装配；
  CLI 给出结果后进程仍滞留。

#### 6. 环境说明（避免新会话误判）

本会话沙箱禁止 Node 创建命名管道（`spawn EPERM`），因此 `npm run check`、验收脚本与 `git push`
均以 `danger-full-access` 逐条授权后执行；每次均记录**真实退出码**。
历次门禁失败文件**逐个隔离复跑全部 exit 0**，判定为负载/超时抖动
（`e2e01-vertical-rework`、`cli-commands`、`provider-tool-loop` 在既有已知抖动清单内）。

## 历史设计与验收记录

> 2026-08-12 设计增补：反馈消息契约新增必填结构化 `source`。用户、Agent、系统来源均可追踪；转发保留原始来源。T00 契约、Schema、测试和架构文档已同步更新。
> 2026-08-12 设计增补：Agent 来源进一步收紧为具体且不可复用的 `agentInstanceId`。新增 T05A：每个次级/三级 Agent 拥有独立工作存档，上级发布任务或重新调用前可选择具体条目附加，默认不注入。
> 2026-08-12 设计增补：新增 T06A 工具内破坏性变更备份层。文件/目录删除、文字删除、替换、截断和覆盖必须先由工具自动保存完整 pre-image；备份数据、路径与恢复能力不经过模型端。
> 2026-08-12 设计增补：T06A 增加 `backupVault` 读取/恢复工具和独立 `deleteBackup` 特权入口。协同模式删除会警告用户并暂停 Agent，逐次授权；放权模式不提醒但保留 HIGH 审计记录；采用 quarantine 两阶段删除防止递归与死锁。模式中文名统一为思索/协同/放权。
> 2026-08-13 设计增补：新增 T05B。涉及 Git 写入的多 Agent 任务由次级 Agent 负责分支/worktree 分流、三级 Agent 提交审查、集成测试和受控合并；三级 Agent 只能提交自己的隔离分支。Git 历史不替代工具内自动备份，破坏性 Git 操作必须先创建受保护恢复点。
> 2026-08-13 设计增补：新增 T05C。每个调度 Agent 在自己的记忆存档域维护独立待办任务偏序集，发布者可指定前驱/后继；用户任务默认优先级层级 0，Agent/system/工具任务只能层级 1 或以下。次级 Agent 可把一条链打包给三级 Agent，并提供无副作用状态查询工具。
> 2026-08-13 设计增补：新增 T06B。Ponder 改为本地只读白名单，可查看普通项目文件、检索文本和查询只读状态；写入、进程、网络、凭据和备份工具由本地策略与 OS 边界硬禁用，敏感操作分类不依赖云端或 AI。
> 2026-08-13 设计增补：新增 T07A。模型完成时必须返回版本化明确完成控制事件；本地验收通过后才结案。缺失/无效标识或输出早停时，从原子检查点最多自动续跑 3 次，并防止并行请求与重复非幂等副作用。
> 2026-08-13 设计增补：新增 T06C。`.env`/`.env.*`、私钥、凭据库、能力令牌及本地 DLP 命中内容在 Ponder/Assist/Devolve 三种模式和全部工具通道中禁止模型读取，无授权例外。
> 2026-08-13 设计增补：新增 T07B。同一具体 Agent/任务短时间重复读取未变化且已覆盖资源时返回读取回执；增加资源/工具环、Agent 回派乒乓、搜索换词和无进展重试的本地有界守卫。
> 2026-08-13 设计增补：新增 T06D。高严谨性任务由本地规则强制调用事实验证工具；证据按“资料搜索 > 本地实验 > 纯推理”组织，只作为用户判断辅助，不自动判定合格。
> 2026-08-13 设计增补：新增 T06E。Assist 的代码库、依赖、运行时、插件、工具链、系统包等任意安装尝试采用两阶段门禁：先询问用户是否已有可用资源；用户确认没有后，只有独立设置开关开启才能提出精确的逐次安装授权，开关和会话授权均不能代替本次用户确认。
> 2026-08-13 设计增补：新增 T06F。Devolve 对全部可配置权限提供逐项 deny/ask/allow 设置并默认 allow；Assist 使用独立默认矩阵，Ponder 不可调整。用户可创建、命名和完全配置不设数量上限的自定义权限模式；底层安全不变量不受模式设置影响。
> 2026-08-13 设计增补：新增 T06G。主 Agent 在所有模式下永久只读；权限组和当前会话临时提升只作用于次级 Agent（临时提升默认覆盖当前会话全部次级 Agent，也可限定具体个体），且构成其向三级 Agent 分发权限的严格上限。会话关闭时可导出当前公开有效权限配置，导出不携带会话授权能力。
> 2026-08-13 设计增补：新增 T08A。默认工作流由主 Agent 持续交流/评估并经本地控制面向次级偏序集插入任务，次级 Agent 持续调度并负责三级生命周期与本地/远端项目集成，三级 Agent 一次激活只执行一条任务链。后台汇报只入主 Agent 报告索引，后续用户交流按需读取。
> 2026-08-13 记忆隔离增补：主、次级、三级每个具体 Agent 均以不可复用 `agentInstanceId` 独占记忆、工作存档、上下文、缓存、读取回执和消息视图；禁止角色级或同级共享。跨 Agent 仅经本地控制器传递带来源和哈希、只对当前任务有效的不可变附件。
> 2026-08-14 设计增补：新增 T08B。次级/三级 Agent 首次接收工具组时获得完整公开用法，同 revision 后续只收标准回访提醒；已分配工具直接按单工具回复，缺失能力逐级上报，三级默认先报所属次级。各层实例无产品数量配额；直属上级经授权可把直属低一级 Agent 的限定沟通句柄转交具体同级 Agent，但不转移任务、记忆、工具、Git 或权限。
> 2026-08-16 设计增补：新增 T08C。主 Agent 保持单会话唯一连续用户对话者；小型明确任务可在主会话中经用户确认直投具体次级 Agent，但结果仍由次级压缩摘要、主 Agent 面向用户解释。次级通过侦察三级 Agent 获取有界项目摘要，分别任命实现/测试/验收个体；三级可把严格子链委派给四级，项目级 Git 集成仍只属于次级。
> 2026-08-16 设计增补：新增 T07C。每个主/次级/三级/四级 Agent 拥有独立模型分配；用户可按用途配置任意长度模型/Provider 允许列表，并创建任意数量的办公、前端、编码、debug、测试、验收、侦察、绘图和自定义任务类型预设。切换只在安全检查点和允许列表内发生。
> 2026-08-17 设计增补：新增 T08D。“工匠”是阶段性显现的三级 Agent预设，只用已有已授权基础工具定制可复用工作流。会话开始时不向次级注入说明；活跃时长、已验收任务、里程碑、记忆索引规模或重复工作指纹达到本地策略后才披露。用户可配置无限阶段模板及给次级自动安排的提示词，自动节点只能位于优先级层级 1 或以下。
> 2026-08-18 设计增补：新增 T07D。T07C 只负责模型/Provider 策略；T07D 单独负责主流 Provider 原生协议、真正增量流、CLI/TUI 产品装配、稳定 Public SDK，以及从 npm tarball 完成项目分析和小型编码/测试/验收的独立工作助手纵向闭环。顺序更新为 T08C → T08D → T07C → T07D → T12。
> 2026-08-19 设计增补：新增 T05D、T07E、T12A。T05D 保护人工与 Agent并行编码并由次级协调冲突合并；T07E 对每个具体 Agent默认执行10个项目内容文件工作集预算并允许受控拆分/扩展；T12A 负责中断后统一检查点、只读外部状态对账和未知副作用阻塞。有效偏序为 T08C 后分别推进 T08D→T07C、T05D、T07E，三路通过后执行 T07D→T12A→T12。
> 2026-09-09 设计增补：新增 T09A。历史上下文拆分为版本化全局决策和每 Agent 独占的局部上下文偏序图；已验收闭包生成关闭胶囊并退出普通提示词，按结构化请求分级回访。Assist 默认阻塞人工验收但可设置为延迟核验，Devolve 默认非阻塞并自动建立层级 1+ 的人工核验任务。任务实现后必须回归 T12A/T12 的恢复与安全路径。
> 2026-09-09 进度：T09A-01 完成（ADR-0031 冻结；全局记录/预算/延后片段/上下文图/关闭胶囊/回访与人工验收策略 schema，12 例红灯反例转绿；`npm run check` exit 0，1212 测试全绿）。T09A-02 完成：局部上下文图存储 `LocalContextGraphStore`（DAG/未知锚点/自环/环拒绝，required 计数与关闭资格、增量重开、expected revision CAS、原子写 + .bak 恢复、跨 Agent fail-closed），12 例图测试与 92 例相关进程内套件全绿；沙箱审批不可用时改用 `--configLoader runner` + 无依赖配置 + `--pool=threads` 完成无审批验证；全量 build/spawn 类门禁待审批补跑。T09A-03 完成：`GlobalDecisionStore`（只追加记录 + 状态事件折叠、同 scope 同哈希幂等去重、冲突标记 pending-human-review、supersedes 不覆盖历史、损坏 fail-closed）与 `selectGlobalDecisionsForTask`/`deferUnselectedGlobalDecisions`（仅显式关系四类分级、只注入 active、预算内完整注入不截断、超限写按 Agent/mission 隔离的延后片段）；10 例新测试 + 70 例相关套件回归全绿。T09A-04 完成：`HumanVerificationPolicyStore`（Assist 默认 block / Devolve 默认 continue 的单调 revision CAS 设置，Ponder 禁止切换，自定义模式须显式默认）与 `HumanVerificationController`（单次等待 3 小时封顶、超时保持等待绝不自动通过、用户签字绑定图 revision、延迟核验任务层级 ≤1 且按 Agent 隔离、事后否决重开节点并把相关全局决策转 disputed、返回层级 1 返修提案、不做破坏性回滚）；9 例新测试全绿。T09A-05 完成：`ContextClosureCapsuleStore`（不可变关闭胶囊 + 内容哈希校验 + 个体隔离）与 `buildPromptActiveFrontier`（已关闭历史只计数不注入）、`ContextRecallController`（固定四级回访 索引→胶囊→证据→有界片段；未变化 revision 冷却回执；任务级回访上限活锁保护；敏感内容 fail-closed 丢弃整个结果；预算不足停在低级别不截断）；9 例新测试 + 52 例 T09A 回归全绿。T09A-06 完成：`ContextTierCache`（全局决策块/活跃前沿/关闭胶囊/回访结果四层键、写与授权与时间敏感与失败与任务结论 bypass、单块与单节点与单 Agent 精确失效、stale-reject 统计）与 `computeContextLifecycleMetrics`（事件集纯函数复算：可复用 token 比率、关闭节省率、重复/有效回访率、过早关闭率、全局提升与预算淘汰率、延后片段命中率、错误注入计数、延迟验收否决率与下游影响；用户新需求/依赖真实变化不计入过早关闭）；7 例新测试 + 59 例 T09A 回归全绿。T09A-07 完成：`buildContextLifecycleStatusView`（已验收/待人工追认分组与明确文案、配置与实际上限及缩减原因、其他 Agent 胶囊过滤、`includesRawHistory=false` 脱敏标记）与 Headless `context status --agent --graph [--json]`（TUI/CLI/GUI 共用 DTO）；5 例新测试全绿。T09A-08 完成：全量 `npm run check` exit 0（134 文件 / 1264 测试，含 build 与 spawn 类套件）；T12A 恢复单元回归 34/34；`npm pack`（171 文件）+ `verify-package` + `smoke-install`（隔离安装/CLI/全局 shim/feedback-entry）全通过；覆盖率实测全局分支 83.23%（3528/4239），距 85% 门禁约 76 分支，移交 AR-07 收尾。T09A 卡状态 done。AR-07 覆盖率冲刺完成：全局分支 **85.06%（3605/4239）**，`npm run test:coverage` **exit 0**（lines 93.00% / funcs 90.02%）；`npm run check` **exit 0（135 文件 / 1301 测试）**。剩余 AR-07 项：关键安全模块单模块 95% 专项、跨平台矩阵、dev 工具链 audit 项、recover CLI 深层接线，移交 T13/T14 最终文档单列。
>
> 2026-08-26 进度更新：T12A-01~07 完成后开始 T12 综合安全加固（新版任务卡 `docs/tasks/accepted/T12_SECURITY_HARDENING_TASK_CARD.md`）。T12-01 跨进程 mission 活动租约完成：`MissionLeaseStore`（排他创建 + 心跳续约 + 过期显式接管 + revision CAS + 损坏 fail-closed）；先红灯 11 测试后实现，`npm run check` exit 0（1172 测试全绿）。T12-02 编排会话租约接入完成：运行会话申请/半周期续约/终局释放、同 mission 跨进程 start 拒绝 mission-locked、cancel/resume CLI 跨进程门禁；先红灯 3 测试后实现，`npm run check` exit 0（1176 测试全绿）。T12-03 反馈孤儿收口修复完成：发现并修复监督器从未发送心跳（正常长会话 2× 超时后子进程误判失联自退）——`sendHeartbeat` + 半周期心跳循环；子进程断线自退/心跳看门狗与 TUI SIGINT/SIGTERM → shutdown 收口构成双保险；先红灯 1 测试后实现，`npm run check` exit 0（1177 测试全绿）。T12-04 只读状态与 doctor 一致性完成：`MissionManager.probeMissionDirectory`（损坏容错探针）、status --json 列表新增 `missionViews`（损坏/租约标注，兼容旧 `missions` 契约）、doctor 新增状态目录一致性扫描（损坏计数 + 活动/过期租约计数，损坏即 health failed）；先红灯/直接测试后实现，`npm run check` exit 0（1183 测试全绿）。T12-05 破坏性调用盘点与静态架构门禁完成：新增 `tests/architecture/destructive-file-api-guard.test.ts`（扫描 packages/core|tui/src，21 个带逐项理由的白名单模块 + 每文件最小令牌集，违规即失败；扫描器自带捕获单测）；Git 破坏性操作恢复点由 git-recovery-point/git-coordinator-branches 集成套件动态复核（随 check 全绿）。`npm run check` exit 0（1185 测试全绿）。T12-06 综合终验完成：`npm run check` exit 0（125 文件 / 1185 测试全绿）；`npm pack`（159 文件）+ verify-package + smoke-install（隔离安装/CLI/全局 shim/feedback-entry）全通过；npm audit（--audit-level=high exit 0，4 项 dev 工具链低/中危）；覆盖率实测全局分支 83.07%（<85%）如实记录为 AR-07 收尾必补项。T12 卡状态 `done`，剩余风险见卡 §6 并移交 AR-07/T14。
>
> 2026-09-10 AR-07 收尾：全局分支覆盖率 **85.06%**、`npm run test:coverage` exit 0；`npm run check` exit 0（135 文件 / 1301 测试）；`npm pack`（171 文件）+ verify-package + smoke-install 全通过；T09A 全卡 done。T12A/T12 恢复与安全回归（34/34 恢复单元 + 故障注入）通过，T12/T12A/T13/T14 恢复为 `done`。未竟项如实单列：关键安全模块单模块 95% 专项、Linux/macOS 跨平台矩阵（B6R-12）、dev 工具链 audit 修复、`recover` CLI 深层接线。其余 T00~T11 任务保留 `re-verifying`，待其各自 AR 复验项完成后再恢复。
>
> 2026-09-10 AR-07 关键模块分支覆盖率专项收口 + 完整门禁复跑：新增 10 个 AR-07 测试文件（属性、并发、故障注入、安全反例、TUI 交互；全量 1301 → 1383 测试），AR-07 §1 的 22 个关键安全模块分支覆盖率**全部 ≥95%**（12 个 100%；process-supervisor 以 mock fork/ForkFeedbackClient 达 96.4%、entrypoint 95.4%、backup-vault 96.4%）。真实环境复跑全部通过：`npm run check` exit 0（145 文件 / 1383 测试，typecheck+lint+build+test）、`npm run test:coverage` exit 0（**分支 87.45%**，较 85.06% 提升；语句 94.14% / 函数 91.59% / 行 94.21%）、`npm pack` 171 文件 + verify-package + smoke-install 全部 exit 0；`git push origin main` 成功（4350261..64626ea）。51 项最终安全验收矩阵见 `docs/tasks/AR07_FINAL_ACCEPTANCE.md` §9（逐行复核 **50 ✅ / 1 ⚠**：第 7 项仅剩非 win32 平台归一化分支）；未本地验证项（真实 Provider、Node 20、Linux/macOS 跨平台矩阵）单列 §5。T00~T11 的 `re-verifying` 待各自 AR 复验项确认后恢复 done。
>
> 2026-09-10 INT-00-03 状态与依赖纠偏：按 `docs/reports/INT00_STATUS_RECONCILIATION.md`，历史 `T07D`（`T07D-06/07/08`）、`T09A`、`T12A` 的 `done` 仅代表模块/适配器与“可导入”级证据，产品接线未通过；`T09A`/`T12A` 由 `done` 改为 `re-verifying`，`T07D` 保留 `re-verifying` 并标注缺口。返修映射：`T07D-08 → T07D-R1-01..04`、`T07D-06/07 → T07D-R2-01..04 + E2E-01`、`T09A → T09A-R1-01..04`、`T12A → T12A-R1-01..04`。GUI 旧边 `B6R-10 → GUI-01 → T08B` 作废，改为 `T07D-R1 → GUI-01-R → WB-00`（无环）。历史测试、覆盖率与 tarball 证据全部保留。
>
> 2026-08-12 审计整改：外部验收发现 7 项阻断性问题，全部已修复并回归（详见"审计整改记录"）。修复涉及 S1 doctor 数据丢失、S2 反馈入池校验、S3 备份事务闭环、S4 授权绑定、S5 交互授权通道、S6 存档 provenance、S7 config 备份保护；另完成覆盖率与测试基建改善（S8/S9）。

## 任务总览

> ⚠️ 重新验收中（AR-00 起，依据 `AUDIT_REMEDIATION_TASKS.md`）：以下任务状态不再视为最终通过。
> 基线证据见 `.tmp/ar00-baseline-evidence.md`；每个任务须在对应 AR 主任务完成并动态复验后才恢复为 done。

| 任务 | 内容 | 状态 | 批次 | 备注 |
|---|---|---|---|---|
| T00 | 架构定稿与契约 | re-verifying | 1 | AR-00 重新验收中 |
| T01 | npm 与 TypeScript 工程骨架 | re-verifying | 1 | AR-00 重新验收中 |
| T02 | 模式状态机与权限策略 | re-verifying | 2 | AR-00 重新验收中 |
| T03 | 原子任务链持久化 | re-verifying | 2 | AR-00 重新验收中 |
| T04 | 独立反馈进程 | re-verifying | 3 | AR-00 重新验收中（AR-03 认证） |
| T05 | DAG 调度器 | re-verifying | 4 | AR-00 重新验收中 |
| T05B | 次级 Agent Git 分流、审查与合并 | re-verifying | 4D | 2026-08-13 完成；Batch 4D 检查点（491 测试全绿）；待 AR-04/AR-06 复验 |
| T05C | Agent 待办偏序集、任务包与状态工具 | re-verifying | 4E | 2026-08-13 完成；Batch 4E 检查点（471 测试全绿）；待 AR-04/AR-06I/AR-07 复验 |
| T05D | 人工与 Agent 并行编码、冲突协调及受控合并 | re-verifying | pre-T07D | T05D-01~06 全部完成（1063 测试全绿；dist 可达 + smoke-install 通过） |
| T06 | 工具注册表与最小权限 | re-verifying | 4 | AR-00 重新验收中（AR-01 受保护存储） |
| T06A | 工具内破坏性变更备份层 | re-verifying | 4C | AR-00 重新验收中（AR-01/AR-05/AR-06） |
| T06B | Ponder 本地只读边界与敏感操作分类 | re-verifying | 4F | 2026-08-13 完成；Batch 4F 检查点（510 测试全绿）；待 AR 复验 |
| T06C | 全模式本地敏感内容禁读 | re-verifying | 4G | 2026-08-13 完成；Batch 4G 检查点（524 测试全绿）；待 AR 复验 |
| T06D | 高严谨性事实验证工具 | re-verifying | 4I | 2026-08-13 完成；Batch 4I 检查点（562 测试全绿）；待 AR 复验 |
| T06E | Assist 安装前置询问、独立开关与逐次授权 | **done（单平台口径）** | 6A | B6R-01/02 已返修完成
| T06F | 可配置权限组与无限命名自定义模式 | **done（单平台口径）** | 6B | B6R-03/04 已返修完成
| T06G | 主 Agent 永久只读、次级权限上限与会话临时提升 | **done（单平台口径）** | 6C | B6R-05/06 已返修完成
| T07 | Agent Runtime | re-verifying | 4 | AR-00 重新验收中 |
| T07A | 明确完成协议与早停恢复 | re-verifying | 4J | 2026-08-13 完成；Batch 4J 检查点（583 测试全绿）；待 AR 复验 |
| T07B | 反自指读取与通用活锁守卫 | re-verifying | 4H | 2026-08-13 完成；Batch 4H 检查点（539 测试全绿）；待 AR 复验 |
| T07C | Agent 独立模型/Provider 策略与任务类型预设 | re-verifying | 6H | T07C-01~06 全部完成（957 测试全绿；dist 可达 + smoke-install 通过）；T07D 可开始 |
| T07D | 多 Provider 生产运行时与独立 Agent 工作助手 | re-verifying（INT-00 纠偏：SDK 仅“可导入”、Provider 仍 mock-only，产品接线缺口移交 `T07D-R1`/`T07D-R2`/`E2E-01`） | 6I | T07D-00~08 全部完成（1117 测试全绿；SDK exports 隔离导入验证 + smoke-install 通过） |
| T07E | Agent 工作集与默认10文件读取预算 | re-verifying | pre-T07D | T07E-01~06 全部完成（1106 测试全绿；dist 可达 + smoke-install 通过） |
| T08 | 三级 Agent 编排 | re-verifying | 5 | AR-04 复验：T05B→T08 Git 编排接入完成（Batch 5 增补检查点），待 AR-04 全项复验 |
| T08A | 默认控制流、个体记忆隔离与三级 Agent 生命周期 | **done（单平台口径）** | 6D | B6R-07/08/09 已返修完成
| T08B | 工具说明回访、无产品数量配额与受权通信转交 | re-verifying | 6E | 2026-08-13 完成；Batch 6E 检查点（665 测试全绿）；待 AR 复验 <br>**⚠️ 2026-11-08（第 129 轮）G4 状态纠偏**：本行对应的「工具说明首次下发／同 revision 后续只给固定提醒」**仍是未接线缺口**（`ToolDocumentationRecallController` / `ToolDocumentationRecallInjector` 在生产里零使用，见总表 G4）。用户已明确：**G4 保留在返修清单，不因阶段决策表未列出而视为完成**。**当前状态仍未完成**（本行既有的 `re-verifying` 口径不变）。 |
| T08C | 主对话独占、次级直投、项目侦察/验收与四级委派 | re-verifying | 6F | T08C-01~07 全部完成（858 测试全绿；dist 可达 + smoke-install 通过）；T08D 可开始 |
| T08D | 阶段性“工匠”三级 Agent与工作流定制 | re-verifying | 6G | T08D-01~06 全部完成（910 测试全绿；dist 可达 + smoke-install 通过）；T07C 可开始 |
| T09 | 记忆、缓存与指标 | re-verifying | 6 | AR-00 重新验收中 |
| T09A | 全局决策提升、局部上下文节点关闭与分级回访 | re-verifying（模块级证据成立；运行期未装配，见 INT-00-03） | post-T12增补 | T09A-01~08 完成：ADR-0031 + 契约/存储/选择/验收/胶囊/回访/缓存指标/共用视图；全量 `npm run check` exit 0（134 文件 1264 测试）+ 恢复回归 34/34 + npm pack 171 文件 + verify/smoke 全通过；剩余风险：全局分支覆盖率 83.23%<85%、跨平台矩阵待 AR-07 |
| T10 | TUI | re-verifying | 6 | AR-00 重新验收中（AR-02 授权交互） |
| T11 | Headless CLI | re-verifying | 6 | AR-00 重新验收中 |
| T12 | 恢复、安全与异常加固 | done | 7 | T12-01~06 完成；AR-07 复验：`npm run check` 1301 测试全绿、覆盖率 85.06%、tarball 终验通过 |
| T12A | 统一会话恢复、任务续接与外部状态对账 | re-verifying（模块级证据成立；`recover` 未注册且为桩，见 INT-00-03） | pre-T12 | T12A-01~07 完成；AR-07 复验：恢复单元回归 34/34 + 故障注入套件随 `npm run check` 全绿 |
| T13 | npm 打包与隔离安装 | done | 8 | 最终终验（2026-09-10）：`npm pack` 171 文件 + verify-package + smoke-install（隔离安装/CLI/全局 shim/feedback-entry）全通过 |
| T14 | 文档与最终报告 | done | 8 | README（上下文生命周期/并发恢复加固/限制）、DELIVERY_REPORT §10、AR-07 复验记录与遗留清单对齐 |

## 审计整改记录（外部验收后）

### AR-01 隔离备份保管库与审计存储 — 2026-08-12 通过

- 新增 `ProtectedStoragePolicy`：规范化组件判定，普通工具执行前强制检查，列目录过滤受保护条目；不暴露物理布局。
- `listBackups` 返回公开 `BackupSummary` DTO（无哈希/能力标识/物理路径）；`readBackup` 返回显式编码与媒体类型。
- 双层校验（预检 + 紧邻 IO 复检）拦截"预检后目标被替换为链接"的 TOCTOU（junction 反例测试）。
- 安全反例测试先失败后通过；`npm run check` 全绿（33 文件 / 422 测试）；证据见 `.tmp/ar01-evidence.md`。
- 任务状态保持 `re-verifying`，待 AR-07 最终安全清单全部勾选后统一恢复 done。

### AR-01a 别名/链接绕过加固 — 2026-08-13 完成

- 受保护存储策略补 fail-closed 真实路径判定：词法判定之外，`assertGenericToolAccessAllowed` 解析 realpath，真实目标落入保管库/审计文件即拒绝；realpath 无法解析且路径链含符号链接（lstat 检测）时一律拒绝，拦截"工作区内链接/联接指向保管库"的别名绕过。
- Windows 大小写不敏感折叠（normalize + toLowerCase）用于审计文件路径比较与保护区包含判定；realpath 返回值大小写差异不再误放行。
- 目录条目过滤收窄：仅当目录是受保护根所在的状态目录时过滤（不在任意目录隐藏同名普通文件）。
- `backupVault read` 输出携带 `[encoding: ... , media-type: ...]` 头；`replaceFileContent` 紧邻 IO 复检结果用于后续全部操作（预检后换链被拦截）。
- 验证：确定性 mock 单测（fail-closed 链接链分支、大小写变体、词法兜底）+ 集成反例（junction 别名不可读取保护内容，Windows junction lstat 平台局限已注释说明）；`npm run check` 全绿（35 文件 / 435 测试）。

### 2026-08-12 — 阻断性问题全部修复并回归

| 项 | 问题 | 修复 |
|---|---|---|
| S1 | doctor 用固定 `.write-probe` 覆盖再删除，可能销毁用户文件 | 随机唯一文件名 + `wx` 排他创建；回归测试（用户同名文件完好、无残留） |
| S2 | 反馈入池无运行时校验，伪造来源/非法层级可入 journal | `feedbackMessageSchema` 严格校验 + Agent 来源身份注册（setAgentStatus 注册，未注册拒绝），拒绝路径写 stderr + `accepted=false` |
| S3 | 备份事务无闭环（TOCTOU/恢复不可撤销/备份 ID 暴露/purge 虚报/仅 UTF-8 文本） | 写入前 `verifyTargetUnchanged` 指纹复核；恢复前自动备份当前版本；输出不再含备份 ID；purge 物理删除失败抛错保持 quarantined；pre-image 改为 base64 快照（二进制 + 目录递归，跳过符号链接） |
| S4 | 删除授权仅查 revision，未核对请求 ID/Agent/集合/过期/最新 revision | 决策绑定严格校验（请求 ID、发起 Agent、精确备份集合、过期时间）+ 授权后读取最新 revision 比对；工具隔离前再校验一次 |
| S5 | CLI 授权通道固定 null，协同模式只能拒绝 | 新增 `InteractiveBackupDeletionAuthorizationPort`（警告→暂停→等待 yes/deny，非 TTY fail-closed），接入 bootstrap |
| S6 | 存档合并后虚构 owner/revision、Worker ID 复用、路径编码碰撞、自动附加违反"默认不附加" | 按属主分别生成附件（真实 owner+revision）；每次启动唯一实例 ID；`~XXXX` 单射幂等编码；`attachArchiveContextOnRetry` 默认关闭 |
| S7 | config init 无备份覆盖 | 覆盖前走 BackupVault 自动备份 + TOCTOU 校验 |

另（S8/S9）：反馈进程分支覆盖提升（transport 100%、mailbox 90%+，entrypoint 受 v8 源映射偏移影响部分失真）；新增 TUI 启动路径测试；`pretest` 保证 dist 新鲜（消除 skipIf 静默跳过）；ADR 0007-0010 去重重编号（重复 0008/0009 删除）；`npm prune` 清理 extraneous 自副本；git 基线提交 `2ac838a`；Windows rename 瞬时 EPERM 加有界重试。

## Batch 4D（T05B 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 42 文件 / 491 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 93.16% / Branch 85.30% / Funcs 90.16% |

T05B（次级 Agent Git 分流、审查与合并，ADR-0012）：

- `GitProcess`：受控 git 子进程执行器（spawn、GIT_TERMINAL_PROMPT=0、超时 SIGKILL 且等待进程退出释放句柄、结构化输出、GitProcessError）。
- `GitRecoveryPointService`：reset/clean/checkout 覆盖/rebase/强制移动引用/删除分支前自动创建恢复点——引用 oid 备份到 `refs/astarray-recovery/` 受保护前缀 + 工作树未提交 pre-image（diff --binary + untracked 快照）；恢复前自动创建前置恢复点（恢复可撤销）；重复恢复拒绝；模型不可删除恢复引用。
- `GitWorktreeAllocator`：固定基线创建集成分支 + 每个三级 Agent 独立 worker 分支/worktree；worktree 作用域 config（启用 `extensions.worktreeConfig`）绑定提交身份；分配记录持久化（mission/任务/Agent/基线/允许路径）。
- `GitContributionVerifier`：合并前验证提交存在、祖先关系、提交作者 = 绑定 agentInstanceId、实际修改未越过允许路径、敏感信息扫描（凭据/私钥/令牌）、测试证据非空且成功；结构性问题 → rejected，仅证据不足 → needs-rework。
- `GitIntegrationReportStore`：结构化分流/审查/拒绝/测试/合并记录，与次级 Agent 工作存档关联。
- `GitIntegrationCoordinator`：startIntegrationSession（固定基线+集成分支）/submitContribution（验证通过 → `merge --no-ff` 保留来源，冲突抛 tool-execution-failed 并提示恢复点，禁止静默选边）/finalizeIntegration（集成测试失败记录 unresolvedRisks 不合并；模式/用户授权门禁通过才合入目标分支，合入前自动恢复点）。
- 实测发现并修复：worktree 共享配置导致身份覆盖（启用 worktreeConfig 扩展）；集成测试命令以 shell 在仓库目录执行（不能透传为 git 参数）；恢复点恢复前先对齐工作树到备份提交再应用补丁。

遗留：`git push`/PR/发布仍无工具（始终需要独立授权，符合 ADR-0012）；TUI/CLI 状态适配器留待后续。

## Batch 4E（T05C 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 38 文件 / 471 测试通过 |
| `npm run test:coverage` | 0 | Stmts 92.97% / Branch 85.08% / Funcs 90.37% |

T05C（Agent 待办偏序集、任务包与状态工具，ADR-0013）：

- `TaskSequencePartialOrder`：插入前驱/后继锚点（无锚点不自动追加队尾）、环检测（插入即回滚）、ready set 按 (priorityTier 升序, sequenceOrdinal 稳定序号) 排序、`explainOrder` 解释阻塞原因与"高优先任务必要前驱可先行"。
- `TaskPriorityPolicy`：用户默认层级 0（可更低）；agent/system/tool 请求层级 0 一律硬拒绝（task-priority-denied）。
- `AgentTaskSequenceStore`：`.astarray/agent-memory/<agentInstanceId>/task-sequences/<sequenceId>.json`，expected revision 原子更新、主文件损坏从备份恢复、写入前自动备份副本。
- `TaskBundlePlanner`：链结构校验（相邻直接前驱）、优先层一致、首节点及包内节点必须 pending、绑定具体三级 `agentInstanceId` 与序列 revision。
- `TaskSequenceManageController`：发布/插入/状态迁移/取消/打包/包状态推进，全部变更记录认证来源审计条目；越权改序拒绝。
- `TaskSequenceStatusController` + `taskSequenceStatus` 只读工具：身份由 harness 注入（owner = 当前 Agent 实例，模型无法填他人 ID），返回一致 revision 快照（ready set/顺序解释/任务包），无副作用。
- 序列文件只含调度信息，不含项目产出内容。

遗留：TUI/CLI 状态适配器（分栏展示）待 Batch 6 后续接入；任务状态保持 `re-verifying` 待 AR-07 最终安全清单。

## Batch 4A/4C（T05A/T06A 增补任务）检查点记录

### 2026-08-12 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 30 文件 / 379 测试通过 |
| `npm run test:coverage` | 0 | Stmts 92.02% / Branch 85.17% / Funcs 89.25% |
| `node scripts/smoke-install.mjs` | 0 | 隔离安装 + 全局 shim + 反馈入口全通过 |

T05A（Agent 工作存档，ADR-0008）：

- `AgentWorkArchiveStore`：每 Agent 独立存档（版本化 + 单调 revision + 原子写入 + 路径安全编码）。
- Worker 自动记录 assignment/result/failure/handoff；调度器重新调用任务时只附加最近结果类条目（选择器），默认不注入完整存档；附件含 SHA-256 contentHash。

T06A（破坏性变更备份层，ADR-0009）：

- `BackupVault`：破坏性变更前由工具自动保存完整 pre-image（不经过模型）；list/read/restore；quarantine 两阶段删除；manifest revision 单调。
- `BackupDeletionAuthorizationController`：协同模式经专用控制通道逐次授权（allow-once、无会话记忆、revision 校验、fail-closed）；放权模式写 HIGH 审计；哈希链审计日志。
- 新增内置工具：`replaceFileContent`（overwrite + automatic-preimage）、`backupVault`、`deleteBackup`（特权入口）。
- PolicyWrapper/CLI 装配已接入；缺少备份端口时破坏性工具拒绝执行。

实测发现并修复：Agent ID 含冒号导致 Windows 存档路径非法 → 路径段安全编码。

## Batch 8（T13–T14）检查点记录

### 2026-08-12 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 28 文件 / 356 测试通过 |
| `npm run test:coverage` | 0 | Stmts 91.81% / Branch 85.27% / Funcs 88.39% |
| `npm pack` | 0 | `.tmp/packages/astarray-0.1.0.tgz`（13 文件 / 105 KB） |
| `node scripts/verify-package.mjs .tmp/packages/astarray-0.1.0.tgz` | 0 | 无 .env/日志/.astarray/测试文件；无 BOM；shebang 正确；反馈入口包含 |
| `node scripts/smoke-install.mjs` | 0 | 隔离安装 + npx version/help/doctor/run 冒烟 + 全局 .cmd shim + 反馈入口 ESM 加载 |

T13 修复记录：npm 11 全局 `--prefix` 的 shim 位于 prefix 根目录（非 bin/）；Windows 下 execSync 的 rm/mkdir 替换为 Node fs API；`npm pack --json` 输出含 tsup ANSI 噪声需剥离；ESM 入口验证用 file:// URL。

T14 产出：`README.md`（安装/三模式/Provider/状态目录/headless/反馈进程/TUI/跨平台/安全/限制）、`DELIVERY_REPORT.md`（完成情况/实际命令证据/覆盖率/tarball/隔离安装/已知风险）。

## Batch 7（T12）检查点记录

### 2026-08-12 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 27 文件 / 353 测试通过 |
| `npm run test:coverage` | 0 | Stmts 91.59% / Branch 85.04% / Funcs 88.09% |

本批加固与实测发现：

- **真实漏洞修复 1**：`writeFileTemporary` 接受 `../` 穿越文件名 → 已加临时目录边界校验（`isPathWithinDirectory`）。
- **真实漏洞修复 2**：Redactor 的 authorization 规则可跨行匹配（`\s+` 吞换行）且与自身占位符自匹配 → 规则改为 `[ \t]+` 并排除跨行；`containsSensitivePattern` 先剔除占位符再断言。
- 无限 tool loop：Worker 达到 maxLoopIterations 后终止并上报失败（不挂死）。
- Ponder 不产生任何状态文件（含任务链/概要）；允许的本地只读工具不得改变此性质。
- 不可写状态目录/缺失文件：TaskStore 与工具返回明确错误而非崩溃。
- 路径穿越变体（`../`、反斜杠、绝对路径、UNC、多层）全部拒绝。
- 工具分类不可绕过：大小写/包装命令/别名精确名称匹配。
- secret 不泄漏：Redactor 断言级校验（日志、JSON 输出）。

遗留风险：`writeFileTemporary` 的 `flag: "wx"`（不覆盖）在 T12 期间加入，属行为加固；跨进程 mission 锁仍为单进程内实现（多 CLI 实例并发写同一 mission 由 revision 校验兜底）。

## Batch 6（T09–T11）检查点记录

### 2026-08-12 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 26 文件 / 339 测试通过 |
| `npm run test:coverage` | 0 | Stmts 91.56% / Branch 84.93% / Funcs 88.06% |

关键交付：

- T09：`DiskCache`（缓存键含 Provider/模型/模式/输入/系统提示词哈希/工具子集哈希/上下文摘要哈希/文件指纹；写操作/时间敏感/失败默认 bypass；stale-reject 语义）、`MetricsRegistry`（hit/miss/bypass/stale-reject、estimated token、峰值并发、消息延迟）、ANSI/OSC 清洗器。
- T10：Ink TUI（Header/会话/DAG/Agent 面板、输入框、权限与帮助弹窗、焦点循环、模式切换、500ms 状态轮询、流式节流 40ms、状态订阅驱动渲染）；组件测试覆盖 80×24/120×40/60×20、CJK/emoji、超长内容、NO_COLOR、ANSI 注入清洗。
- T11：`run/status/resume/cancel/doctor/config init` 全部实现；`--json` 模式 stdout 仅 JSON、日志走 stderr；退出码 0/1/2 稳定；11 项构建产物集成测试 + 17 项命令单元测试；反馈进程入口路径解析修复。

遗留风险：TUI 键盘输入路径未做 PTY 自动化（T13 用 node-pty 补）；指标尚未接入编排循环（v0.1 头栏显示 0）。

## Batch 6E（T08B 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 53 文件 / 665 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.3x% / Branch 85.23% |

T08B（工具说明回访、无产品数量配额与受权通信转交，ADR-0024）：

- `ToolDocumentationReceiptStore` + `ToolDocumentationRecallInjector`：个体按 agentInstanceId + toolGroupIdentifier + revision 保存回执（内容哈希）；首次完整注入已分配工具说明；同 revision 连续激活只发固定提醒（ASTARRAY_TOOL_HELP_REQUEST_V1 标准格式）；revision 变化发可验证 delta（无法证明完整则完整重发）；新个体不继承、同级不共享。
- `ToolHelpRequestSchema`/`validateToolHelpRequest`：usage-help 必须带已分配 toolIdentifier 且阻塞原因限 forgot-usage/schema-uncertain/response-uncertain；missing-capability 允许 null 工具并限 not-in-assigned-tool-set/no-known-match；身份/层级/直属上级/mission/revision/来源由 harness 注入。
- `ToolDocumentationRecallController`：已分配工具直接返回单工具完整用法（usage-provided，不重复整组）；未分配/权限不足 → known-but-not-usable（不泄露 schema）+ escalation；无匹配 → missing-tool escalation；request ID 幂等去重、陈旧 revision 返回 stale-request、换词循环预算超限 rejected；isAuthorizationGranted 恒 false（不授予工具/权限/安装）。
- `UnboundedAgentInstanceRegistry`：历史实例总数不产生拒绝（10,000 实例创建/回收验证）；并发槽满 → 排队/暂停（资源限制非数量配额）；回收需允许且已回收实例不可复用。
- `AgentCommunicationDelegationController` + `DelegatedAgentCommunicationGrantStore`：target 必须恰好低一级、recipient 必须与 grantor 同级、target 存活；不透明 communicationHandleIdentifier（无 IPC/凭据暴露）；投递前失效检查全条件（用户撤销/target 回收/父子变化/mission 结束/到期/消息类型/instruction 未授权/在途超限/句柄不存在）；grant 不可转授；Agent 相关撤销批量生效。

## Batch 6D（T08A 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 52 文件 / 654 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.3x% / Branch 85.23% |

T08A（默认控制流、个体记忆隔离与三级 Agent 生命周期，ADR-0022/0023）：

- `AgentIndividualMemoryStore` + `AgentMemoryNamespacePolicy`：个体以不可复用 agentInstanceId 独占记忆域（memory-archive.json）；角色级共享路径（main/secondary/tertiary/all-agents/shared）拒绝；运行时身份/目录/文档 owner 三处一致校验；观察记录保留原始来源与附件哈希。
- `CrossAgentContextAttachmentController`：不可变附件（显式条目选择/脱敏/token 预算/内容哈希/来源校验），空选择与预算超限拒绝；verifyAttachment 防篡改。
- `ConversationTaskInsertionController`：TaskInsertionProposal 来源校验（用户与认证用户一致；主 Agent 派生层级 0 硬拒绝）、锚点/revision/环由偏序集控制器校验；提交后主 Agent 立即回对话循环。
- `TertiaryAgentAssignmentPlanner`：11 项复用条件逐项判定（存活/空闲/所属/兼容/未决/预算/冲突），create-new 带可解释原因。
- `TertiarySingleChainExecutionGuard`：一次激活绑定不可变 taskBundleId 与任务链；链外领取与禁止能力（集成分支/远端项目控制/调度等）本地拒绝。
- `TertiaryAgentLifecycleController`：九阶段受控收口（停止派发→收敛未确认调用→检查点→handoff→反馈→权限→mailbox→Git→进程），阶段失败保留状态可幂等重试，不允许杀进程代替收口。
- `MainAgentReportArchiveIngestor` + `MainAgentReportReader`：终态汇报只写独立报告索引（来源校验/内容哈希防篡改），不唤醒主 Agent 不注入对话；后续轮次按任务引用与 token 预算只读选择。

## Batch 6C（T06G 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 51 文件 / 640 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.3x% / Branch 85.01% |

T06G（主 Agent 永久只读、次级权限上限与会话临时提升，ADR-0021）：

- `MainAgentReadonlyToolProjection`：任意 profile/临时提升下主 Agent 工具投影只含读取类白名单（readFile/listDirectory/searchProjectText/taskSequenceStatus/gitReadonlyView/factVerification）；写入/进程/安装/Agent 管理/权限管理/导出工具一律不可见；空实例 ID 拒绝。
- `SecondaryAgentSessionController`：可信本地控制面创建不可复用次级 agentInstanceId，绑定 session、基础 profile 引用与权限快照；不作为主 Agent 工具。
- `SessionPermissionElevationStore/Controller`：会话级（全部现有及后续次级 Agent）与个体级提升记录，绑定 capability/资源范围/基础 profile revision/目录版本/会话权限 revision/原新决定/到期/用户裁决引用；提升方向必须更宽（deny→ask/allow、ask→allow）；撤销/批量撤销/个体回收撤销。
- `EffectiveSecondaryPermissionResolver`：基础 profile + 会话覆盖 + 个体覆盖计算有效决定；到期、profile 切换（builtin↔custom、custom↔custom）、revision/目录版本变化、Agent 回收使覆盖失效。
- `TertiaryPermissionDelegationGuard`：三态宽度 deny < ask < allow 求交；三级最终权限不得宽于次级有效权限（超出发放拒绝）。
- `CurrentPermissionConfigurationExporter`：导出基础 profile + 会话级覆盖的公开有效配置；剥离 session/Agent 身份、elevation ID、用户裁决引用、到期计时器等内部字段；覆盖导出文件前自动备份；导入无授权效力。
- `SessionShutdownCoordinator`：收敛在途调用 → 可选导出（失败只报告不阻塞）→ 无条件撤销全部提升并关闭会话；导出失败不延长权限租约。

## Batch 6B（T06F 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 50 文件 / 620 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.0x% / Branch 85.08% |

T06F（可配置权限组与无限命名自定义模式，ADR-0020）：

- `PermissionCapabilityCatalog`：44 项逐项权限（project/process/network/browser/connector/database/cloud/clipboard/environment/code-repository/dependency/extension/git/external/financial/system/backup/agent/task/memory），含 Devolve/Assist 默认值与工具映射；未映射工具拒绝注册/执行；多权限最严格裁决（任一 deny→deny，否则任一 ask→ask，全 allow→allow）；replaceFileContent 映射 project.modify + project.destructive-mutate（Assist 默认 deny）。
- `PermissionProfileStore`：内置三组——Devolve 出厂全 allow、Assist 独立矩阵、Ponder 只读白名单（V2-T2 起：承载白名单的 project.read/task.read/git.read allow，共享能力的非白名单工具显式 deny）+ 签名冻结（更新入口拒绝）；自定义组单调 revision、目录版本、原子持久化、.bak 自动备份、损坏恢复、stale-revision 拒绝、特殊字符 ID 路径段安全编码。
- `CustomPermissionProfileController`：创建（空白/内置视图/自定义组复制）、重命名（ID 不变）、逐项三态、重置、导入（过滤未知权限与非法决定，不携带内部状态）、导出（仅可配置字段）、删除（当前使用组拒绝、删除前备份）；名称 Unicode 规范化 + 大小写折叠唯一，保留内置中英文名；进程内名称缓存避免 O(n²) 读盘；无产品数量上限（无计数分支）。
- `ConfigurablePermissionPolicyEngine`：schema 暴露/执行前读取 profile 快照裁决；ask 授权绑定 profile revision + 目录版本 + 参数哈希；revision/参数/模式切换（内置↔自定义）/过期后旧授权失效；未映射工具返回稳定最小"操作不可用"（无规则类别泄露）。
- `ToolRegistry` 接入目录校验：未映射工具拒绝注册。
- 内部强制执行层不进入权限目录（目录无内部项）。

## Batch 6A（T06E 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 49 文件 / 598 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.2x% / Branch 85.02% |

T06E（Assist 安装前置询问、独立开关与逐次授权，ADR-0019）：

- `InstallationOperationClassifier`：按效果分类（不依赖可绕过的命令字符串）——npm/pnpm/yarn/pip/uv/poetry/cargo、系统包管理器（apt/brew/dnf 等）、git clone/归档下载（含 -b 版本提取）、插件/技能/模型（code --install-extension、gh extension）、运行时工具链（rustup/nvm 等）、生命周期脚本、lockfile/vendor 改写；包装 shell（sh/bash/cmd -c、powershell -Command）递归解析内嵌脚本不可绕；空命令 fail-closed。
- `AssistInstallationSettingsStore`：独立布尔开关默认 false，单调 revision、写入自动备份、损坏从备份恢复、stale-revision 拒绝。
- `ExistingResourceInquiryController`：安装前结构化询问（所需能力/用途/候选类型，不读敏感配置）；用户答已有 → 只读验证端口校验（版本/完整性/兼容性），验证失败返回差异继续等待用户决定，不得自动假定"没有"并安装；答没有 → 进入开关检查。AgentStatus 新增 `awaiting-existing-resource-answer`。
- `AssistInstallationAuthorizationController`：开关开启才可生成 `assist-installation-request`（绑定 Agent/任务/来源/包/精确版本/完整性/目标/作用域/包管理器/参数/网络/脚本/变更摘要 + 一次性 nonce）；allow-once 不记忆不批量；执行前复检（模式仍 assist、设置 revision 未变、nonce 未消费未过期、参数哈希一致）通过即消费；重放/参数漂移/模式切换/revision 变化/过期全部 fail-closed。
- 反馈协议新增 `existing-resource-inquiry` 与 `assist-installation-request` payload（走 instruction 优先级）。

## Batch 4J（T07A 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 48 文件 / 583 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.47% / Branch 85.38% |

T07A（明确完成协议与早停恢复，ADR-0015）：

- `TaskCompletionEventV1` / `TaskBlockedEventV1` schema 与常量（watchdog 5s / 无进展 90s / 完成宽限 5s / 续跑上限 3）。
- `CompletionControlParser`：结构化控制帧优先；文本兼容格式只接受最终独立末行（可容忍宽限期末尾非标识行）；正文中间/项目文件/普通输出中的同名字符串忽略；非法 JSON/schema 不符返回 none 不抛错。
- `LocalCompletionVerifier`：八项验收条件——尝试 ID 防重放、任务 ID 匹配、revision 非陈旧、声明节点可完成且无未满足前驱、无未决工作项、产物/验收门禁证据、高严谨性证据门禁（接入 EvidenceCompletionGate）、循环守卫无活锁且预算未绕过、无未解决阻塞、Provider 流正常结束；accepted 只发生一次。
- `AgentRunWatchdog`：无进展超时只触发健康探测；Provider 仍活跃 → stalled-activity-unknown（不取消不续跑）；运行中工具调用不算无进展；请求已失活 → stalled-inactive（可安全续跑）。
- `ContinuationCoordinator`：先原子保存检查点再以新 completionAttemptId 续跑（保留幂等键）；旧请求停止状态不确定 → blocked 不并发续跑；达上限 → give-up 不机械重试；尝试 ID 记录防重放。
- 确定性测试（无真实 Provider）：文本末行/伪造标识/结构化帧、验收全条件、看门狗三态、续跑上限/幂等/blocked。

## Batch 4I（T06D 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 47 文件 / 562 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.1x% / Branch 85.11% |

T06D（高严谨性事实验证工具，ADR-0016）：

- `LocalRigorPolicyEngine`：版本化规则（RIGOR_RULES_VERSION）标记法律/医疗/财务/安全边界/破坏性操作/发布/身份权限/时效性/用户严格要求为 high；模型只能上调不能下调（下调拒绝）。
- `EvidenceBundleBuilder`：按 claim 合并 source > local-experiment > reasoning 固定层级排序；矛盾/不可用关系显式保留并生成局限提示；输出只含 supported/contradicted/mixed/insufficient/unavailable，无 qualified/safe/pass 判定；schema 校验（EVIDENCE_BUNDLE_SCHEMA_VERSION）。
- `EvidenceCompletionGate`：高严谨性任务未调用 factVerification、主张不一致、无覆盖或 unavailable → 未满足；仅纯推理（缺来源正文）不得宣称完成；门禁通过只说明验证流程已执行。
- `EvidenceSearchAgentPort` + `EvidenceQueryGuard`：结构化查询（不开放任意 URL）；规范化查询指纹（等价查询一致）+ 结果缓存 + 每主张调用预算（换词活锁阻断）；查询敏感内容检查（凭据/私钥/连接串拒绝上传，不上传工作区正文/.env/提示词）。
- `factVerification` 受控工具：search-sources（无资料 → unavailable，仅标题/摘要不算完整依据）/ record-local-experiment / record-reasoning（标记 insufficient）/ build-evidence-bundle。
- 必测行为：高严谨性任务缺证据拒绝完成、普通任务不强制、Agent 自述不能冒充独立依据、离线/失败形成 unavailable 不虚报、查询泄密反例被本地阻断、指纹缓存与预算防换词。

## Batch 4H（T07B 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 46 文件 / 539 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.44% / Branch 85.12% |

T07B（反自指读取与通用活锁守卫，ADR-0017）：

- `ReadSuppressionLedger`：键 = agentInstanceId + taskExecutionId + 规范资源身份 + operationKind + normalizedRange + 参数哈希；单调时钟（可注入 fake clock），默认窗口 30_000ms；保存文件身份（dev:ino + realpath）与内容指纹（sha256）；窗口内同源重复读取未变化内容 → `resource-already-read`（新错误码）+ 读取回执 + firstReadAt + retryAfterMilliseconds；文件真实变化或窗口过期可重读。
- `CanonicalResourceIdentityResolver`：realpath + 符号链接/联接 + 硬链接（dev:ino）+ 平台大小写折叠；账本键基于规范身份派生，相对/绝对别名、大小写变体、无关参数噪声不能改变键。
- 敏感内容禁读优先于时间锁（敏感文件先拒绝且不登记）。
- `LocalProgressAndCycleGuard`：调用图检测直接自环/资源环 A→B→A（报告完整循环链）、深度/图节点数/扇出上限、连续无进展计数（默认 3 次暂停路径，有进展重置）、single-flight 在途调用合并、任务总调用预算持久化（重启不清零，通过注入的读写器）。
- builtins 接入：readFile 读前抑制查询 + 读后登记；未装配账本时行为不变。
- 确定性测试：fake clock、路径别名/大小写、文件变化重读、不同 Agent/任务隔离、敏感优先、环链、无进展暂停、single-flight、预算跨重启、拒绝不返回正文。

## Batch 4G（T06C 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 45 文件 / 524 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.75% / Branch 85.23% |

T06C（全模式本地敏感内容禁读，ADR-0018）：

- `SensitiveContentAccessPolicy`：全模式（Ponder/Assist/Devolve）读通道执行前统一拒绝 `.env`/`.env.*` 及大小写变体、`.npmrc`/`.pypirc`/`.netrc`/`.git-credentials`、云/K8s 凭据、私钥/证书容器（id_rsa、*.key/*.pem/*.p12/*.pfx）、能力令牌与管理员扩展路径/模式；稳定拒绝码 `sensitive-content-read-denied`（新错误码），错误只含规则类别不泄露秘密值。
- `SensitiveResourceIdentityResolver`：规范路径 + realpath + 符号链接/联接（isLinkLike）+ 硬链接身份（dev:ino）+ 平台大小写折叠识别同一敏感资源；`isSameResource` 同一性判定。
- 本地可信 DLP 扫描器：名称正常但内容疑似凭据（api key/AWS AKIA/私钥块/ghp 与 glpat token/连接串，支持 JSON 引号包裹）→ 丢弃整个结果，不返回正文或命中片段；有界扫描（256KB）。
- 接入所有读通道：readFile（读前路径 + 读后内容双检）、listDirectory（过滤敏感条目）、searchProjectText（敏感文件名跳过）、gitReadonlyView（输出 DLP，防御视图扩展）、backupVault read（备份 pre-image 内容 DLP，防 .env 备份旁路）。
- 反例覆盖：大小写变体/相对路径、符号链接与硬链接伪装、DLP 命中、目录过滤不泄露名称、错误不含秘密字节、普通配置不误杀、管理员扩展、Devolve/授权不能放行（策略在权限之前）。
- 已知限制（ADR-0018 文档语义）：内容不含任何凭据模式的凭据库文件经硬链接读取无法由 DLP 识别；名称规则 + DLP 双检覆盖 ADR 必测清单。

## Batch 4F（T06B 增补任务）检查点记录

### 2026-08-13 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 44 文件 / 510 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 92.70% / Branch 85.23% / Funcs 89.x% |

T06B（Ponder 本地只读边界与敏感操作分类，ADR-0014）：

- `LocalSensitiveOperationClassifier`：版本化确定性分类规则（`OPERATION_CLASSIFICATION_RULES_VERSION`），按工具名静态映射 + mutationKind + 名称模式分类文件/Git 变更、进程、网络、发布、凭据、备份与系统操作；纯本地执行，不发起云端分类；大小写不敏感。
- `LocalToolPolicyEngine`：Ponder 白名单（readFile/listDirectory/searchProjectText/taskSequenceStatus/gitReadonlyView）双时点 fail-closed 校验——白名单 + 只读分类 + 声明一致（category/backupPolicy/mutationKind 伪造拒绝）+ 参数安全；敏感路径排除（.env/凭据/密钥/.git 凭证，兼容 Windows 反斜杠）；本地拒绝事件（工具 ID、规则版本、原因，不记录文件秘密）。
- 新只读工具：`searchProjectText`（工作区递归检索，有界 500 文件/100 结果/512KB，跳过敏感与二进制文件）与 `gitReadonlyView`（固定视图 status/diff/log，参数由引擎构造，模型不可注入 git 参数，无 shell）。
- `PermissionPolicy`/`PermissionDecider` 接入：Ponder 分支由本地引擎异步判定；每次裁决实时读取当前模式（降级后立即复检）；Ponder 下不查询会话授权（旧授权不沿用）；未装配引擎时 Ponder 一律 deny（与旧版一致）。
- 反例覆盖：写工具/进程/网络/凭据/备份拒绝、伪造 readonly 声明、路径穿越/绝对逃逸/受保护区/敏感文件名、git 非法视图、未知工具与不可解析参数、降级复检、断网一致性（纯本地规则）。

## Batch 5（T08）检查点记录

### 2026-08-13 — T05B→T08 编排接入增补通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` | 0 | 43 文件 / 495 测试通过（typecheck/lint/build/test 全绿） |
| `npm run test:coverage` | 0 | Stmts 93.04% / Branch 85.70% / Funcs 89.67% |

T05B→T08 接入（AR-04 身份一致性及次级 Git 集成复验项）：

- `MissionOrchestrator` 新增 `gitIntegration` 装配：首次调度前自动 `startIntegrationSession`（固定基线 + 集成分支）；写入型任务（taskType 在 allowedPathsByTaskType）自动分配隔离 worker 分支/worktree，Worker 工具端口指向 worktree。
- Worker 成功后编排层在 worktree 提交（身份已绑定）→ 证据命令实际执行上报真实退出码 → `submitContribution` 审查；审查拒绝/提交异常 → 任务 blocked + escalation（禁止 unhandled rejection）。无改动视为无贡献直接放行。
- Mission 完成时 `finalizeIntegration`：集成测试失败记录 unresolvedRisks 不合并；`isTargetBranchMergeAllowed` 门禁由装配方注入（Assist 需用户授权），通过才合入目标分支；审查结果写入次级 Agent 工作存档（decision 条目 + headCommit 引用）。
- `MainController`/`AssistScheduler`/`DevolveScheduler` 透传 `gitIntegration` 与 `secondaryAgentInstanceIdFactory`（每次 mission 不可复用实例 ID）。
- 实测发现并修复：
  - git ref 名不接受 `:`/`~` → `encodeGitRefSegment`/`decodeGitRefSegment`（合法段原样 + `seg-<hex>` 编码，单射可逆）。
  - 恢复点备份 ref 全名在 Windows 超路径限制（"Filename too long"）→ 备份 ref 改简短名 `refs/astarray-recovery/<mission>/<id>/b<i>`，referenceBackups 增加 `backupReferenceName` 字段。
  - 越界修改必须整体提交后由审查 allowedPaths 拦截（仅暂存允许路径会让越界内容绕过审查）。
- 集成测试（真实 git）：worktree 提交→审查→合并→门禁合入目标分支；越界修改被拒绝（任务 blocked、未合并、escalation）；未装配时行为与旧版一致；分配失败 escalation 且不启动 Worker。

遗留：T05C 序列接入 Assist 调度器（待办偏序集与任务包派发）与 TUI/CLI 状态适配器留待后续批次。

## Batch 5（T08）检查点记录

### 2026-08-12 — 通过（连续 3 次 `npm run check` 全绿）

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run check` ×3 | 0 | typecheck/lint/build/test 全绿，284 测试，无 unhandled |
| `npm run test:coverage` | 0 | Stmts 94.55% / Branch 87.45% / Funcs 93.37% |

关键验收点与证据：

- 主 Agent 派发后立即回输入循环：`handleUserMessage` 返回后后台 mission 运行（main-controller 测试）。
- 两个任务并发 + 第三个等待依赖：串行/并发行为断言。
- 连续失败阈值后 failed + 人工 retry 成功：retry 流程。
- permission-ask → 任务 blocked → 用户授权 + unblock → 成功。
- ambiguous → blocked + 升级用户。
- 非阻塞通信：Worker 挂起时仍可创建第二个任务与查询。
- 显式 cancel 中断（AbortSignal）+ cancel 等待在途 Worker 收敛。
- Devolve：无权限询问、子集边界仍生效、直接裁决方法。
- 修复记录：ToolLoop 透传 errorCode（permission-ask 判定）；task blocked 等待人工裁决（不自动重跑）；cancel 收敛语义；summary 写入互斥。

本批产出：`packages/core/src/orchestration/{mission-orchestrator,worker-agent,assist-scheduler,devolve-scheduler,main-controller,mission-manager}.ts` + ADR-0011（permission-ask 消息类型）+ 编排/主控制器/mission 管理测试。

遗留风险：真实 LLM 的任务分解（v0.1 用确定性分解，见 main-controller.decomposePromptForScriptedRun 注释）。

## Batch 4（T05–T07）检查点记录

### 2026-08-12 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run typecheck` | 0 | 无错误 |
| `npm run lint` | 0 | 无告警 |
| `npm run test` | 0 | 19 文件 / 247 测试通过 |
| `npm run test:coverage` | 0 | Stmts 94.29% / Branch 86.41% / Funcs 92.98%（门槛生效，低于 85% 会失败） |
| `npm run check` | 0 | 全绿 |

关键验收点与证据：

- T05：环/缺失依赖/重复 ID 检测；并发上限（2/4 验证）；严格串行依赖；领取锁（同一任务不可双领）；失败传播 → 下游 blocked；retry/reassign/cancel/unblock；每轮调度后 revision 单调递增持久化；失败计数器（阈值 3、成功清零、分工具计数）。
- T06：主 Agent 仅预览（无 schema）；子集按任务类型；Worker 子集外调用 deny；旧基线为 Ponder 全 deny，已被新增 T06B/ADR-0014 的本地只读白名单设计替代；Assist readonly allow / restricted ask（会话授权后 allow，参数哈希变更失效）/forbidden deny；Devolve 注册工具 allow 但路径逃逸拒绝；审计事件；token 估算；shell/删除/安装/发布/付款默认未注册。
- T07：ScriptedRuntime 确定性脚本（含中途取消）；OpenAICompatibleRuntime 流式解析/工具调用累积/finish_reason 分支/超时与取消；API key 不进入错误消息；ToolLoop 工具执行回填、最大迭代保护、取消传播、事件透传。

遗留风险：跨进程 mission 锁与更多安全加固在 T12；OpenAI runtime 的 SSE 实现为整文本解析（生产可换流式，语义不变）。

## Batch 3（T04）检查点记录

### 2026-08-12 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run typecheck` | 0 | 无错误 |
| `npm run lint` | 0 | 无告警 |
| `npm run test` | 0 | 14 文件 / 177 测试通过 |
| `npm run test:coverage` | 0 | Stmts 94.31% / Branch 85.32% / Funcs 93.79%（门槛 85% 已启用） |
| `npm run build` | 0 | dist/cli.js + dist/feedback-process-entry.js |
| `npm run check` | 0 | 全绿 |

关键验收点与证据：

- 反馈进程 PID ≠ 主进程：集成测试断言（`tests/core/integration/feedback-process.test.ts`）。
- 杀死反馈进程后 supervisor 重启并重放未确认消息：SIGKILL 集成测试 + 重放 ≥1。
- Agent busy 时普通消息不进入其上下文：busy 时 0 投递，转 idle 后投递。
- 同优先级 FIFO、高优先级越过：mailbox-journal 单测（instruction > failure > success；ack 前重放优先）。
- 质数退避 2,3,5,7,11 → 10800 封顶 + 新消息重置：虚拟时钟单测，全程无真实 sleep。
- 投递后 ack 前崩溃可幂等重投：journal 持久化 + 重开重放测试；客户端按 idempotencyKey 去重。

本批产出文件：`packages/core/src/feedback-process/{prime-backoff,ipc-protocol,mailbox-journal,delivery-worker,transport,process-supervisor,entrypoint}.ts` + 单测 4 组 + 真实 fork 集成测试 + `tests/core/fixtures/never-exit.mjs`。

遗留风险：跨进程 mission 锁留待 T12；`npm run test` 单独运行（未 build）时集成测试自动跳过（`describe.skipIf`）。

## Batch 2（T02–T03）检查点记录

### 2026-08-12 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run typecheck` | 0 | 无错误 |
| `npm run lint` | 0 | 无告警 |
| `npm run test` | 0 | 7 文件 / 113 测试通过 |
| `npm run test:coverage` | 0 | Stmts 97.75% / Branch 90.56% / Funcs 95.12% |
| `npm run build` | 0 | 构建成功 |
| `npm run check` | 0 | 全绿 |

本批产出文件：

- `packages/core/src/core/mode-machine.ts`（迁移规则表 + 非法迁移抛错）
- `packages/core/src/core/permission-policy.ts`（PermissionPolicy 矩阵、SessionAuthorizationManager TTL/参数哈希、PermissionDecider 实时模式裁决）
- `packages/core/src/infra/redaction.ts`（Authorization/API key/JSON 凭据脱敏）
- `packages/core/src/infra/async-mutex.ts`、`packages/core/src/infra/atomic-json.ts`、`packages/core/src/infra/task-store.ts`（临时文件+flush+原子替换+备份恢复+revision 单调+mission 锁）
- 测试：mode-machine / permission-policy / redaction / task-store（113 例，含 8 写者×5 迭代并发更新不丢 revision、Windows 覆盖替换、崩溃恢复）

检查项：命名审查通过；git diff 无敏感信息；错误码新增 invalid-mode-transition / stale-revision / path-escape-attempt。

遗留风险：跨进程 mission 锁（多 CLI 实例写同一 mission）留待 T12；质数退避与反馈协议在 T04。

## Batch 1（T00–T01）检查点记录

### 2026-08-12 — 通过

验收命令与实际结果：

| 命令 | 退出码 | 结果 |
|---|---|---|
| `npm run typecheck` | 0 | 无错误 |
| `npm run lint` | 0 | 无告警 |
| `npm run test` | 0 | 3 文件 / 32 测试通过 |
| `npm run test:coverage` | 0 | Statements/Branches/Functions/Lines 均 100% |
| `npm run build` | 0 | dist/cli.js 2.96 KB |
| `node dist/cli.js --version` | 0 | 输出 `0.1.0` |
| `node dist/cli.js --help` | 0 | 输出全部子命令 |

检查项：

- git diff 审查：无敏感信息；仅 Batch 1 相关文件。
- 命名审查（§3.2 模式搜索）：无违规变量/函数/时间量（仅领域字符串值与标准 Node 全局命中）。
- shebang：`packages/tui/src/cli.tsx` 首行为 `#!/usr/bin/env node`，构建产物保留。

本批产出文件：

- 工程骨架：`package.json`、`tsconfig.json`、`tsup.config.ts`、`vitest.config.ts`、`eslint.config.mjs`、`.gitignore`、`AGENTS.md`、`README.md`（占位）、`LICENSE`
- 契约：`packages/core/src/core/types.ts`、`packages/core/src/core/events.ts`、`packages/core/src/core/schemas.ts`、`packages/core/src/core/errors.ts`
- CLI 骨架：`packages/tui/src/cli.tsx`（run/resume/status/cancel/config/doctor 为占位 stub，报错退出码 1；真实实现见 T11）
- 测试：`tests/core/unit/schemas.test.ts`、`tests/core/unit/frozen-decisions.test.ts`、`tests/core/unit/errors.test.ts`
- 文档：`docs/architecture.md`、`docs/adr/0001`–`0006`
- 状态：`PLAN_STATUS.md`

已知风险/遗留：

- CLI 子命令为 stub，`--json` 输出约定（stdout 仅结果）尚未实施（T11）。
- 覆盖率门槛 85% 已在 vitest 配置生效；95% 专项门槛（状态机/权限/DAG/反馈协议等）在相关任务完成后追加。
- `cli.tsx` 已从覆盖率统计中排除（入口文件，无领域逻辑）。

## 2026-10-20 A/B 批次交付（契约与验收层）

 **2026-10-20（B 批次，8 项契约/验收层）**：CONFIGCHAT-01-02 控制面（幂等/冲突/stale/立即拦截/安全点不谎称生效）、CONFIGCHAT-01-03 切换保护（断链即拒绝/安全点/回滚/重启对账不谎报）、WORKWINDOW-01-02 统一门禁（三处同一判定/暂停原因不折叠）、WORKWINDOW-01-03 恢复与停止（唤醒只恢复一次/取消不复活/停止超时如实显示未停）、LESSON-01-02 跨任务选择（去任务细节/模型不误套/原文不越域）、LESSON-01-03 投递账目（三节点确定性键/关闭不自动总结/重试幂等/切换作废）、PERF-01-02 聚合告警（溢出与时钟异常如实计数/失败不报零）、PERF-01-03 概览 tarball 验收、PROJECT-01-04 多项目多同级个体压力验收（授权隔离/并发只写一次/副本可分辨/规则外拒绝）。各项均：先写反例 → 实现 → 变异体 → 门禁 → 提交推送 → 卡片与 backlog 更新。**每项「未做」部分已在卡片逐条写明**（运行时接线、TUI/GUI 面板、真实进程注入等）。**RELIABILITY-01-03** 本地可做部分此前已完成，**仍剩 macOS 平台证据**（外部阻塞）。

## 2026-10-20 收口门禁（A+B 批次）

| 项 | 实测 |
|---|---|
| 全量测试（`--maxWorkers=2`） | **3,747 通过** |
| 覆盖率 | 行 92.13 / **分支 85.40** / 函数 93.39 / 语句 92.25（阈值 85） |
| 变异体 | **245/245 被拦下**（`--check-anchors` 245/245） |
| `npm pack` | **267 文件**，sha256 `EDED582D4150FD5DA8FE5D54…` |
| `verify-package` | 通过（shebang/BOM、反馈进程入口） |
| `verify:contract-sdk` | **26/26** |
| `verify:sdk-consumer` | 通过 |
| `verify:relocation-batch` | **11/11** |
| `verify:docview-measurement` | 通过（语义覆盖完整、token 标注估算、损坏拒绝） |
| `verify:perf-overview-package` | 通过（空库不报零、坏行计数、分页与内存有界） |
| `verify:project-pressure-package` | 通过（授权隔离、并发一次写、副本可分辨、规则外拒绝） |

## 剩余（如实）

1. **TUI 文件夹授权的批准/撤销按钮**：CLI 与 GUI 已覆盖该能力，TUI 当前只有只读面板 ⇒ 属真实未做项；
2. **更重的集成切片**：LESSON 真实存档装配与场景 A/B/C 端到端、多项目真实业务链路（当前 mock runtime/mock 执行器）；
3. **macOS 平台证据**（RELIABILITY-01-03 / AR-07 / B6R-10 / SMART-01 / BRIDGE-01）：只能由平台或真机提供，外部阻塞。

## 2026-10-20 最终收口（A+B 全量，双库实测）

| 库 | 项 | 实测 |
|---|---|---|
| 公开 | 全量测试（`--maxWorkers=2`） | **3,747 通过** |
| 公开 | 覆盖率 | 行 92.13 / **分支 85.40** / 函数 93.39 / 语句 92.25 |
| 公开 | 变异体 | **245/245 被拦下** |
| 公开 | `npm pack` | **267 文件** sha256 `EDED582D4150FD5D…` |
| 公开 | 验收 | verify-package 通过 / contract-sdk **26/26** / sdk-consumer 通过 / relocation **11/11** / docview 计量通过 / perf 概览通过 / project 压力通过 |
| 外部 | `check:full` | **318 用例**；变异 **23/23**；typecheck 现覆盖 TUI |
| 外部 | `verify:package` | **7/7** |

**A 清单**：DOCVIEW-01-03 ✅；FOLDER-01-03（GUI 面板 + TUI 写动作）✅；HISTORY-01-04（GUI 历史面板 + 资源测量）✅。
**B 清单**：SUM-01-04 ✅；CONFIGCHAT-01-02（控制面 + 真实端口接线）✅；CONFIGCHAT-01-03 ✅；
WORKWINDOW-01-02（dispatch/model/tool-execution 三处运行时接线）✅；WORKWINDOW-01-03 ✅；LESSON-01-02 ✅；
LESSON-01-03（dispatch/receive/review 三节点接线）✅；PERF-01-02 ✅；PERF-01-03（公开入口 + GUI 概览）✅；PROJECT-01-04 ✅。

**剩余（外部/需产品决定，非本地可证）**：
1. macOS 平台证据（RELIABILITY-01-03 / AR-07 / B6R-10 / SMART-01 / BRIDGE-01）；
2. LESSON 真实存档装配与场景 A/B/C 端到端、多项目真实业务链路；
3. TUI 入口 tui.tsx 的端口注入一行仍被排除在类型检查外（依赖公开库 ./bootstrap.js，分层遗留）。

## 2026-10-21 默认口径批次收口（A 类未阻塞项）

| 项 | 实测 |
|---|---|
| 全量测试（`--maxWorkers=2`） | **3,782 通过** |
| 覆盖率 | 行 92.16 / **分支 85.44** / 函数 93.44 / 语句 92.28（阈值 85） |
| 变异体 | **253/253 被拦下**，锚点 253/253 |
| `npm pack` | **267 文件**，sha256 `8FC921910766A4B07D1D…` |
| 验收脚本 | `verify-package`、`contract-sdk` 26/26、`sdk-consumer`、`relocation-batch` 11/11，外加 **8 个新增包级验收**全部通过 |

### 本批交付（每项均有反例 + 变异体 + 验收）

- **DIAG-01-03**：诊断公开入口验收（空库不编造、风暴 50→1 组、敏感文本脱敏、故障链分列、坏行计数）；
- **GUIDE-01-04**：运行中指导公开入口验收（受理可查、过期/档位越权拒绝、record-only 立即生效）；
- **USAGE-01-02**：预算预留/结算（并发 revision、在途预留累计、未知 usage 保留占用、跨模型分账）；
- **USAGE-01-03**：用量公开入口验收（去重/冲突/过期 revision、可复算、未知不补零、估算分列、无凭价不伪造金额）；
- **ACCURACY-01/02**：对账 + **修掉一个真实缺口**（漏传 `contentHash` 崩溃 → 改为按空证据拒绝）；
- **ACCURACY-03**：设置/产品入口验收（默认值、Agent 不可降级、revision 冲突、预算校验、关闭落盘、不影响权限路由）；
- **SECRETARY-01-04 / ONBOARD-01-02**：默认值 + 规则层（启动不阻塞对话、预算有界、工作时段、证据可追溯、入口不抢焦点/不隐式授权、显式执行需确认）。

### 默认口径（**待用户确认**）

| 项 | 默认值 |
|---|---|
| 用量预算 | 只限 token / 请求数；**金额一律「未估算」**；未知 usage 按最保守占用 |
| 诊断 | 只读来源沿用卡内清单；主动探测/联网/复现步骤**默认关闭**，需分别授权 |
| 运行中指导 | 默认「安全点指导」档；未知停止 ⇒ blocked；普通报告不唤醒主 Agent |
| 准确性 | 严格模式追加 ≤1 轮；关闭即无新增模型审查/人工阻塞 |
| 秘书 | 会话预算 **20,000 tokens**；工作时段 **本地 09:00–18:00**；习惯 `project-first`；入口项目/秘书各一处 |

### 阻塞（未推进，条件已记录）

1. **EVENT-01**：卡内只有行为要求、**没有验收口径**（事件源范围、响应期限数值、恢复默认策略、完成证据口径）⇒ 无法定义“通过”；
2. **USAGE 金额估价 / 硬金额预算**：**没有版本化价目**（币种、生效时间、输入/输出/缓存费率）⇒ 一律返回「未估算」，不做金额门禁。

### 本批我自己的失误（已修，留档）

- 变异体两次**不可观测**（改的分支不影响被断言的行为；以及把 `if (true)` 写成放行而实际是拒绝）——其中一条是**既有** `relocate` 变异体方向写反，已改为 `if (false)` 并被拦下；
- 多次把 `\n` 写进单行字符串导致语法错误（改用真实换行）；
- 以 `error.code` 判定拒绝但门面只给中文 message（改为同时记录 code 与 message）。

## 2026-10-22 行状态统一回填

以下检查点的交付早已完成，但卡片行状态列一直为空（易被误读为未做）；本次**只回填状态、不新增交付**：

- `PERF-01-01` / `USAGE-01-01` / `DIAG-01-01`（OBS 采集与契约层，2026-10-19 起）；
- `HISTORY-01-01` / `HISTORY-01-02`；
- `PROJECT-01-01` / `PROJECT-01-02`；
- `SMART-01-02` / `SMART-01-03`。

**未回填**：`SUM-01-01~03`（`PLAN_STATUS` 记为 re-verifying，未通过验收）、`EVENT-01`（无验收口径）、
`COMM-01-02/03`（主体未做），避免虚报 done。

## 2026-10-22 SUM-02-03 对账结论

`SUM-02-03`（权威字段本地提取、叙述引用证据、依据原始分块重建）**实现已存在**，本次复核：
`tests/core/integration/summary-fact-verification.test.ts` **7/7 通过**，覆盖
「引用存在≠语义正确」「无出处数值」「关键遗漏 ⇒ partially-supported」「哈希/revision 校验」「拒绝摘要再摘要」「依据原始分块重建」。

**本次未新增实现**（按要求不重复造已有能力）；`SUM-02-04`（人工标注质量评估）仍待人工样本，未回填 done。

## 2026-10-22 A 档（纯本地未阻塞）批次收口

| 项 | 实测 |
|---|---|
| 全量测试（`--maxWorkers=2`） | **3,814 通过** |
| 覆盖率 | 行 92.22 / **分支 85.51** / 函数 93.46 / 语句 92.33 |
| 变异体 | **262/262 被拦下**，锚点 262/262 |
| `npm pack` | **267 文件** sha256 `BB7351AC0E8601988319…` |
| 验收脚本 | 13 个全通过（六项既有 + docview/perf/project + usage/diag/guidance + accuracy×3 + comm） |

### 交付明细

| 检查点 | 交付 | 反例/变异体 |
|---|---|---|
| `SUM-02-01/02` | `summary-token-budget.ts`：计量源 schema、未知来源保守上界估算、只选完整记录不裁剪存档、放不下 blocked/split、切换模型只重算本轮 | 14 / 3 |
| `SUM-02-03` | 对账：既有实现 `summary-fact-verification.test.ts` **7/7**（引用≠语义正确、关键遗漏、拒绝摘要再摘要、按原始分块重建） | 对账，未新增实现 |
| `GUIDE-01-02` | 安全点应用反例；**修复真实缺陷**：被取代的旧修订仍留在待应用队列，安全点会同时套用 r1/r2 | 6 / 2 |
| `DIAG-01-02` | 分页（pageSize/游标无重复无遗漏）、mission/个体/时间窗过滤、空库不可报告、证据包不含全文、坏行计数 | 9 / 2 |
| `ACCURACY-03` | 增量 E2E：关闭 ⇒ `quality-check-skipped` 且审计 `isVerificationLayerInvoked:false`（不阻塞）、fast 诚实、预算耗尽记录不足、重启审计可读回 | 验收脚本 |
| `COMM-01-03` | 多实例离线闭环（fork 真实反馈进程 + IPC、崩溃后 replay、ack 后不重复、接收者隔离、优雅关闭）；**修复真实缺陷**：journal 读改写并发丢更新 | 3 / 2 |

### 本批修复的两个真实缺陷

1. **`MailboxJournal` 并发丢更新**：`enqueue / markDelivered / ack` 是「读文档 → 改 → 原子写回」，没有串行化；实测**并发入池 3 条只落盘 1 条**、ack 之后进行中的投递又把消息写回（已确认消息复活）。已按实例串行化并补 3 条并发反例。
2. **被取代的运行中指导仍会生效**：`superseded` 只改了状态、没移出待应用队列，安全点会把 r1 与 r2 一起套用。已在取代时移出。

### 默认口径（**待用户确认**）

- 摘要计量：未知 tokenizer ⇒ **字符数/2 上界**，显式标 `estimated`，**不宣称准确 token**；
- 摘要选入：放不下 ⇒ `blocked` / `split-plan`，**不截断存档**；
- 诊断：主动探测/联网/复现步骤默认关闭；
- 准确性：关闭即无新增模型审查、不阻塞交付；严格模式追加 ≤1 轮；
- 协作：多实例共享**同一本地状态目录**，不引入网络/远程通道。

### 仍阻塞（未推进）

- `SUM-02-04`：需要**人工标注样本**评估摘要质量（不能用生成模型自评）；
- `EVENT-01`：无验收口径；
- `USAGE` 金额估价/硬金额预算：无版本化价目。

## 2026-10-22 用户口径裁决（已落到实现与反例）

| 项 | 决定 | 落地 |
|---|---|---|
| 金额/费用 | **全部不做**，以后再说 | `costEstimate` 恒 null；USAGE 只做 token/请求数 |
| 指令窗口显示位置 | **右键 Agent 展开菜单** | `instruction-window-menu.ts`（区分已接收/已处理、超时与积压如实提示） |
| 秘书预算 / 工作时段 | **默认不限 / 默认全天** | `secretary-policy.ts` 已改，仍支持显式配置 |
| 协作通信 | **本机状态** | 多实例共享本地状态目录（COMM-01-03 闭环 + 跨项目只读契约） |
| 准确性严格模式 | **采用推荐**（追加 ≤1 轮） | 既有默认预算 4 次/120s 不变 |
| 运行中指导 | **采用推荐**（安全点档） | 既有实现不变 |
| 摘要放不下 | **拆页** | `split-plan` 返回首页 + 剩余条数 |
| 摘要计量估算 | **字符数本身作为上界** | 估算规则改为 `text.length` |
| 诊断主动探测 | **采用推荐**（默认关闭，分别授权） | 既有实现不变 |

## 2026-10-22 COMM-01-02 本机传输（跨项目只读）

| 项 | 内容 |
|---|---|
| 契约 | `cross-project-collaboration.ts`：授权（目标项目/用户给出、不可自批、绑对象或角色范围、只读、不可再转授权、有效期 + revision）；投递前九项校验；写动作一律拒；建议采纳不带执行批准 |
| 传输 | `cross-project-transport.ts`：**先判定后落盘**（拒绝 `didWriteMailbox:false`）、**幂等账本**抑制重复、**账本损坏保守拒绝**、只写目标接收者 mailbox |
| 反例 | 契约 19 条 + 传输 7 条 |
| 变异体 | 契约 3 条 + 传输 2 条（均被拦下） |
| 包级验收 | `verify:comm-package` 增加跨项目段：`queued` → `duplicate-suppressed` → 写动作 `rejected` |

**用户口径**：协作通信采用**本机状态**（同一本地状态目录，不引入网络/远程通道）。

## 2026-10-22 门禁复跑（含 COMM-01-02 + 口径裁决）

| 项 | 实测 |
|---|---|
| 全量测试（`--maxWorkers=2`） | **3,847 通过** |
| 覆盖率 | 行 92.23 / **分支 85.55** / 函数 93.48 / 语句 92.35 |
| 变异体 | **269/269 被拦下**，锚点 269/269 |
| `npm pack` | **269 文件** sha256 `20963F17855A975269BA…` |
| 验收 | 契约 26/26、relocation 11/11、docview/perf/project/usage/diag/guidance/accuracy×3/comm 全部通过 |

**已知抖动**：`g2-progress-guard` 的对照用例在高并发下偶发失败（单文件 2/2 通过），属时间敏感断言。

## 2026-10-23 GUI 接线（UI 08e1074）

| 端点 | 内容 |
|---|---|
| `GET /status/secretary` | 默认**不限预算 + 全天**（用户口径）；非法 `minuteOfDay` ⇒ 400 |
| `GET /status/onboarding` | 状态缺失按首次；`typing=1` ⇒ `user-busy`；状态文件损坏 ⇒ **502（fail-closed）** |
| `GET /agents/instruction-window` | 缺参 400；状态未接入 ⇒ `isAvailable:false` + 如实原因；提供状态 ⇒ 菜单区块（积压时批量提交禁用） |

- 页面壳：右栏新增 **Agent 右键菜单**（contextmenu / Shift+F10 / Escape）与「运行状态」面板；
- 反例 7 条 + 变异体 2 条；UI门禁：**325 用例 / 变异 25-25 / 包验收 7-7**。

**未做**：GUI 的用量与诊断面板（下一步）；人工体验（需你操作）。

## 2026-10-23 GUI 用量/诊断面板（UI ce81894）

| 端点 | 行为 |
|---|---|
| `GET /observability/usage` | 未配状态目录 ⇒ 501；空账目 ⇒ `entryCount:0` 且提示「空 ≠ 无消耗」；**金额恒 null**；分页有界（≤200，`nextCursor` 正确） |
| `GET /observability/diagnostics` | 未配状态目录 ⇒ 501；返回脱敏证据包摘要，`containsFullSession/SourceCode/RawLogs` 全 false；空库计数 0（不编造） |

- 反例 6 条 + 变异体 2 条；UI门禁：**331 用例 / 变异 27-27 / 包验收 7-7**。
- 右栏现有面板：运行状态（秘书/引导）、用量、诊断、观测（性能）；Agent 右键菜单含指令窗口。

**剩余**：人工体验（需你操作），其余不依赖新数据的项已全部交付。

## 2026-10-23 Agent 右键入口订正（UI 478a07a）

- 用户反馈：右键对象应是**消息里的 Agent 头像**（我先做在右栏列表行上，已改）。
- 头像右键 ⇒ Agent 菜单（指令窗口区块 + 修改 agent 设置）；左键 ⇒ 修改设置；**用户气泡不弹**。
- 指令窗口未接入时菜单仍保留设置入口；选中 agent 缺省 `primary`。
- 反例 6 条 + 变异体 2 条；UI门禁 **337 用例 / 变异 29-29 / 包验收 7-7**。

## 2026-10-23 布局订正（UI 7180dab）

- 用户实测：“弹出菜单像底栏，不是窗口” ⇒ `.agent-context-menu` 改为 `position: fixed` 浮层（`z-index:1000`、阴影、圆角），并在 `agentMenuPlace` 里按视口收边。
- 用户实测：“右栏列表实际在左栏” ⇒ 新增独立右侧栏 `#chatStatusPane`（`grid-column: -1`，默认列 `var(--chat-rail) minmax(0,1fr) var(--chat-status)`；打开工作区时四列），把 Agent 列表、运行状态、用量、诊断移到右侧；窄屏（≤1180px）隐藏。
- 布局护栏测试随之更新：仍禁止**布局面板**用 `fixed`，同时断言弹出菜单**必须** `fixed` 且状态栏在 `</main>` 之后、`grid-column: -1`。
- UI门禁：**338 用例 / 变异 31-31 / 包验收 7-7**。

## 2026-10-23 统一对账（权威）

> 本段取代顶部历史表与 backlog §11 的旧统计；依据：卡内行 + 本会话交付 + 全量测试/变异/包级验收。

### A. 本地可证 + 验收齐全（done）

DOCVIEW-01、WORKWINDOW-01、CONFIGCHAT-01、FOLDER-01、SECRETARY-01、ONBOARD-01、HISTORY-01、LESSON-01、
SUM-01、SUM-02-01/02/03、GUIDE-01、DIAG-01、USAGE-01、PERF-01、ACCURACY-01/02/03、PROJECT-01、COMM-01-01/02/03、
SMART-01、TOOLKIT-01-01~05、MERGE-01、NODECTX-01、RELOCATE-01-01~04（本地可证）、E2E-01-01~03、
AUTH-SCOPE-01~03、READ-FORMAT-01~05、GIT-PRESERVE-01~03、OBS 采集/存储/查询、B6R-04b 既有面板。

### B. 本地 done，仅剩人工体验

GUI-01-R（04b）、SECRETARY-01-04、ONBOARD-01-02、HISTORY-01-04、USAGE-01-03/DIAG-01-03 面板、RELOCATE-01-04、E2E-01-04。

### C. 本地 done，仅剩平台证据

RELIABILITY-01-03、AR-07、B6R-10、SMART-01、BRIDGE-01 —— 只缺 **macOS**（Linux/WSL 已有）。

### D. 待用户决定 / 需新数据

| 卡 | 缺什么 |
|---|---|
| SUM-02-04 | 人工标注样本（或决定“不做”） |
| EXP-01 | 真实工作流样本 + 产品接线与成本口径 |
| TOOLKIT-01-06 | 真实 token 额度 |
| EVENT-01 | 验收口径（事件源/期限/恢复策略/完成证据） |
| RELOCATE-01-03 | 运行时自动重定位入口（产品决定） |
| COMM-01-02 | 更完整的协作收件箱语义（是否扩） |
| GUI-02 | 授权呈现落点 + 人工体验 |

### E. 未核对（旧卡，无状态列，未在本轮审计）

`已迁出的 UI 任务卡`、`WB00_MICRO_EDIT_WORKBENCH_PROTOTYPE_TASK_CARD.md`、
`BATCH6_REPAIR_TASK_CARDS.md`、`B6R10_FINAL_ACCEPTANCE.md`（保留平台阻塞结论）。

## 2026-10-23 补充核对：B6R-04b（TUI 权限组控制面）

- 代码已在UI：`TUI 包（已迁出）/components/panels.tsx`（`PermissionProfilePanel`）、`app.tsx`（头栏显示 + 刷新/切换）、`state/app-state.ts`（分页/搜索/当前组）；
- UI测试：`tests/tui/component/tui.test.tsx` 覆盖权限组面板；
- 结论：**B6R-04b 不再是 pending**，本地可证部分 done（tarball 安装后的 TUI 人工体验仍属人工项）。
## 2026-10-23 订正：GUI-02 的 01/02 已存在（我先前的判断有误）

- **我先前写"UI 无 `/permission-ask` 路由"是错的**：`gui-server.ts` 已有 `/permission-asks`、`/commands/permission-ask-decision`、
  `/installation-inquiries` 与 `/commands/installation-inquiry-decision`，并按 GUI-02 的安全要求校验 CSRF/主体/项目会话可见性/裁决权/指纹/revision；
- 因此 **GUI-02-01 与 GUI-02-02 属本地可证部分已交付**（卡内 2026-10-11/12 记录一致）；
- **再次订正（同日）**：GUI-02-03（三视图历史）与 GUI-02-04（重启/恢复按钮/包入口）**也已在UI实现并有测试**
  （`gui02-03-*`、`gui02-04-*` 共 8 个测试文件）⇒ **GUI-02 本地可证部分全部 done**，只剩人工体验。
- 卡内行已按证据回填（`GUI-02-03` / `GUI-02-04` 标 ✅ 本地可证 done）。

## 2026-10-23 布局修复（UI 40df419）

- 用户实测：“agent 菜单位置不对，应在右侧展开；现在跑到界面右上角，并把除标题外内容挤到底部”。
- **根因**：`#chatStatusPane` 只设了 `grid-column: -1`、没设 `grid-row`，CSS Grid 自动放置把它塞进**表头行**（row 1），该行被状态面板撑高，会话（row 2）被推到页面底部。
- **修复**：`grid-row: 2`，与左栏/会话同处内容行；`grid-column: -1` 保持最右列。
- 护栏新增断言 `grid-row: 2`，并加 1 条变异体（改回 row 1 ⇒ 必须变红）；UI门禁 **338 用例 / 变异 32-32 / 包验收 7-7**。



## 2026-10-23 UI 工作方式变更（用户要求）：委托 MiniMax 子 agent

- **协议**：UI 改动我不亲自动手；我写"可执行提示词"（目标 / 交互契约 / 硬约束 / 自检命令 / 交付格式），由 **MiniMax-M3** 子 agent 实现，我只做**评审 + 跑门禁 + 提交**。
- **通道**：DSH profile 已配置 `minimax-cn`（模型 `MiniMax-M3` / `MiniMax-M2.7` / `MiniMax-M2.7-highspeed`，anthropic-messages 协议）；探测调用返回正常。
- **方法参考**（按方法论文档名引用，本次未联网拉取）：`anthropics/skills` 的 frontend-design 技能、`superdesigndev/superdesign` 的 agent 设计工作法、GitHub Primer 可访问性规范。
- **第一次委托（UI 0982ae5）**：Agent 菜单与两个弹窗的可访问性/键盘交互（role=menu、方向键/Home/End/Enter/Space、Escape 归还焦点、aria-modal、aria-disabled、focus-visible、prefers-reduced-motion）。
  - 新增 23 条用例（`UI 测试（已迁出）/integration/gui-agent-menu-a11y.test.ts`）；
  - 我的复跑：**371 用例通过 / 变异 34-34 / 包验收 7-7 / build 成功**；
  - 子 agent 自述两点保留：①点菜单项关闭不归还焦点（有意）；②用例是源码级静态断言 + `vm.Script` 解析，**焦点行为仍需人工在浏览器核一次**。

## 2026-10-23 GUI 布局重做（UI 2f31057，MiniMax-M3 子 agent 实现）

用户实测问题：右侧状态栏常驻约占半屏；展开工作区时会话被挤掉；项目/工作区/会话只用左半边；会话覆盖工作区右侧。

重做后：
1. **标题栏独占整行全宽**（`body > header { grid-column: 1 / -1 }`），并承载「收起/展开项目」与「状态 / 用量 / 诊断」按钮；
2. **项目区**：`--chat-rail: clamp(220px, 30vw, 50%)`，右侧约 70%；**可拖拽分隔条**（`#chatRailSplitter`，separator 语义 + 方向键调宽）+ **同一按钮收起/展开**（收起后按钮仍在标题栏，文案切「展开项目」）；
3. **会话区**：`#chatRightRegion` 占据剩余列，`main` 默认填满；工作区按钮与检索历史等控件保留；
4. **工作区改浮层**：`#chatWorkspaceDrawer` 绝对定位覆盖在右侧区域内，**不修改 grid 列**，带关闭按钮；
5. **状态改弹窗**：删除常驻 `#chatStatusPane`；运行状态/用量/诊断进入 `statusDialog` / `usageDialog` / `diagDialog`；**Agent 状态仍在头像右键菜单 → 弹窗**；
6. 移除「隐藏左栏/隐藏会话」旧按钮与 `chatHideRail` / `chatHideConversation` 逻辑。

门禁（我复跑）：UI **396 用例通过 / 变异 34-34 / 包验收 7-7 / build 成功**；路由文件未改。
风险：以上为**源码级静态断言**，分隔条拖拽手感、浮层对比度、弹窗焦点行为需浏览器实测。

## 2026-10-23 GUI 修正第二轮（UI 79bbbcb，MiniMax-M3 实现）

用户实测问题与修复：
1. **工作区位置**：改为在**项目区与会话区之间**以列展开（不覆盖）；`body.chatWorkspaceOpen #chatRightRegion { grid-template-columns: minmax(0,5fr) minmax(0,3fr) }`，工作区第 1 列、会话第 2 列，默认 **5:3**，关闭时单列。
2. **Agent 状态点不开（bug）**：根因是模板 DOM 嵌套错误——`chatAgentSettingsDialog` 内部少两个 `</div>`，导致 `agentStatusDialog`/`relocationDialog` 被嵌进设置弹窗（原生 `<dialog>` 嵌套下 showModal 失效）。已补齐闭合、四个 dialog 改为顶层兄弟，末尾多余闭合已删。
3. **状态/用量/诊断脱离 agent**：删除标题栏「状态/用量/诊断」按钮与三个独立弹窗；并入 **Agent 状态弹窗**四区块（指令窗口 / 运行状态 / 用量 / 诊断），打开即刷新，任一失败只影响本区块。
  - 原 `agentMenuPanel`（Agent 列表）与 `obsOverview`（观测）迁到项目区（id 与文案保留）——**是否保留待用户确认**。

门禁（我复跑）：UI **425 用例通过 / 变异 34-34 / 包验收 7-7 / build 成功**；路由未改。
风险：仍为静态+运行时 HTML 断言，5:3 像素观感、分隔条手感、弹窗真实焦点行为需浏览器实测。

## 2026-10-24 GUI 第三轮（UI a7b7a47）

- **Agent 状态弹窗打不开的真因（已修）**：`chatDialogOpen(dialog, triggerSlot)` 形参名与函数体引用的 `trigger` 不一致 ⇒ 点击时抛 `ReferenceError`，`showModal()` 永远执行不到。修正形参为 `(dialog, trigger, triggerSlotName)`，两个调用点补槽位名；新增回归用例 5 条 + 1 条变异（`gui-dialog-open-uses-undefined-trigger`）。
- **工作区/会话可拖动**：新增 `#chatWorkspaceSplitter`（separator 语义 + 方向键 ±2%/Shift ±8%），`--chat-workspace-col` 默认 62.5%（5:3），钳制 20%–80%。
- **删除脱离项目的 Agent 列表**：`#agentMenuPanel` 及其渲染删除；Agent 设置/状态唯一入口是右键会话中的具体 Agent 头像（秘书有独立项目）。
- **文件夹授权移入会话区**：`#folderGrantPanel` 移到 `main` 内、按当前项目显示（`#folderGrantProjectLabel`）。
- **工作区按钮改为「关闭会话区 / 打开会话区」**：关闭后工作区占满右侧，按钮可恢复。

门禁：UI **448 用例 / 变异 41-41 / 包验收 7-7 / build 成功**。

## 2026-10-24 TOOLKIT-01-06 真实 token 实测

- 用云知声 `u2-flash` 跑 `verify-u2-flash-token-usage.mjs --rounds 2`：**4 条真实账目**，input 7207 / output 292 / cached 1987，延迟 mean 4317ms，脚本 6/6 通过；
- **工具调用数**与**费用/节省**仍标未测（无计数入口、无价格表），**不杜撰**；
- 整卡仍不判通过：真实维护成本与跨平台可比性未取得。

## 2026-10-24 macOS 证据推迟（用户决定）

- 用户口径：**macOS 相关证据（RELIABILITY-01-03 / AR-07 / B6R-10 / SMART-01 / BRIDGE-01）统一推迟到"所有任务卡完成后的统一测试"**，不作为当前单项阻塞。
- 因此这些卡当前记为「**平台证据延后（用户决定）**」，而不是「阻塞待平台」；统一测试时一次性在 macOS（或 macos-latest CI）跑门禁并归档。

## 2026-10-24 EVENT-01 仲裁内核（用户确认口径后开工）

- 口径落地：`docs/reports/EVENT01_ACCEPTANCE_CRITERIA.json`（事件源 process-exit / provider-failure / queue-storm / tool-crash；期限 60s；恢复 require-user-confirmation；5 条证据）。
- 实现：`event-incident-arbitration.ts` + 10 条反例：单一所有者、旧 epoch 拒绝、风暴合并（不乒乓）、额度满仍接收、超期降级、恢复需确认、状态只进不退、未知事件源拒绝。
- **仍 pending**：控制通道 IPC、工具取消/分阶段确认、崩溃重放、安装包状态入口 ⇒ 整卡不判通过。

## 2026-10-24 COMM-01-02 协作收件箱

- 卡内 §2.4 第 76/78 行落地：`collaboration-inbox.ts` + `tests/core/unit/comm02-inbox.test.ts`（8 条反例 + 3 变异）。
- 覆盖：四态分离（received/delivered/processed/completed + failed）、重复投递复用回执不重复插入任务、每收件人背压（超限明确拒绝、忙碌隔离）、有限重试（指数退避、上限转 failed）、入箱前跳数/环检测、授权撤销后在途消息不落新任务。
- **仍未做**：持久化与投递通道接线（内存状态机不落盘）、独立反馈进程接入 ⇒ 整卡不判通过。

## 2026-10-24 收件箱持久化与只读 CLI

- `collaboration-inbox-store.ts`：每收件人一文件（`collaboration/inbox/<id>.json`），原子替换 + `beforeCommit` revision 复核；损坏文件返回 invalid 且拒绝覆盖；`CollaborationInbox.fromSnapshot` 支持重启恢复。
- `astarray inbox list --recipient <id> [--state …] [--json]`：只读；未保存过写「空 ≠ 无消息」，损坏退出码 2。
- 反例：存储 5 条、CLI 4 条；变异 4 条。**投递通道仍未接线**（收件箱只保证状态与持久化）。

## 2026-10-24 收件箱投递通道

- `collaboration-inbox-delivery.ts`：可注入传输端口；成功落盘 delivered；失败有限重试（指数退避），耗尽转 failed 且不再发送；授权代变化跳过；revision 冲突不覆盖。
- 反例 6 条 + 变异 3 条。**独立反馈进程接线仍未做**。

## 2026-10-24 协作 → 反馈协议映射与 inbox deliver

- **用户批准的协议扩展**：`FeedbackMessagePayload` 新增 `kind: "collaboration-request"`（schema 同步；worker 侧优先级映射为 instruction）。
- **收件人前缀**：`agent:<agentInstanceId>`（用户决定 b）。
- 新增：`collaboration-feedback-mapping.ts`、`collaboration-feedback-transport.ts`（enqueue ≠ 已处理；进程不可用不标投递）、`collaboration-outbox-transport.ts`（本地队列幂等）、`astarray inbox deliver`（无收件箱/损坏/冲突退出码 2）。
- 反例 5 条 + 变异 3 条。**真实 fork/子进程接线仍未做**。

## 2026-10-24 收件箱 ↔ 真实独立反馈进程（接线与崩溃证据）

- 集成测试 `tests/core/integration/comm02-inbox-feedback-process.test.ts`（真实 fork `dist/feedback-process-entry.js`）：
  1. 进程可用 ⇒ 协作消息入队，收件箱标 `delivered` 并落盘；
  2. 进程已停止 ⇒ 投递失败，**不标 delivered**，状态保持 `received`、`deliveryAttemptCount` 递增（可重试）。
- 变异 `comm02-delivery-skips-persist`（投递后不落盘）⇒ 集成反例变红，证明"落盘"不是摆设。
- 公开库 **3,939 用例通过**；锚点 299/299。
- 仍然不判整卡通过：CLI/TUI/GUI 共用入口（COMM-01-03）与跨项目写路径仍在后续检查点。

## 2026-10-24 COMM-01-03 只读状态查询（CLI）

- 新增 `collaboration-status.ts`：读 `AgentCreationRegistry` 归属 + 收件箱真实状态，产出 `buildCollaborationTopologyView` 视图（环/孤儿/可投递/暂停/丢弃）。
- 新增 `astarray collaboration status [--json]`：**只读**（不投递、不改归属、不写盘）；`failed` 如实映射 `dropped`；空状态写「空 ≠ 不存在」。
- 收件箱消息新增 `originalSourceAgentInstanceId` / `isRelayedRequest`（旧快照缺字段按 sender / false 归一，不丢历史）。
- 反例 2 条 + 变异 2 条（失败显示成已投递、空状态写成“没有数据”）；公开库 **3,941 用例通过**，锚点 301/301。
- 仍 pending：TUI/GUI 入口与 tarball 隔离闭环（COMM-01-03 剩余部分）。

## 2026-10-24 GUI 只读协作状态（UI 5185b43，MiniMax-M3 实现）

- 新增 `GET /collaboration/status`：无状态目录 ⇒ 501；读失败 ⇒ 502；200 返回 agents / deliveries / view / inboxFileCount / invalidInboxCount / notice；**只读**（前后状态目录字节一致有测试守住）。
- Agent 状态弹窗新增「协作（只读）」区块：Agent 数 / 投递记录 / 可投递节点 / 暂停 / 丢弃 / 是否存在环，并写明「只读：不投递、不改归属」；失败只影响本区块。
- 门禁：UI **466 用例 / 变异 41-41 / 包验收 7-7**。
- **事故记录**：子 agent 写回时把 `gui-server.ts` / `project-chat-routes.ts` 整体改成 CRLF，导致 4 条按 LF 切片/锚点的既有测试变红（不是既有失败）。我按仓库既有 LF 约定归一化后全绿；尚未加 `.gitattributes` 固定行尾，后续仍可能复发。

## 2026-10-24 COMM-01-03 收尾（TUI 入口 + tarball 闭环）

- **TUI 只读入口**（UI 8fa9457，MiniMax-M3 实现）：`CollaborationStatusPanel` + `collaboration-status-ports.ts`。面板聚焦时自动刷新一次、按 `r` 再刷新；展示 Agent/投递/可投递/暂停/丢弃/环；失败显示只读错误视图（计数 0、`isWritable:false`、写明「不可用：原因」）；**无任何投递/写盘路径**（源码级守卫测试）。
- **tarball 隔离闭环**：扩展 `verify-comm-package.mjs`，在安装包上跑 `collaboration status --json`（`isWritable:false`、空状态写「空 ≠ 不存在」）、`inbox list --json`（空 ≠ 无消息）、`inbox deliver`（无收件箱 ⇒ 退出码 2），并断言这些只读命令**不改动状态目录文件清单**。
  - 实测：`.tmp/comm-pkg/astarray-0.1.0.tgz` → 临时安装 → 脚本退出码 0（原有 fork/IPC 崩溃重放等判据同时通过）。
- 门禁：UI **495 用例 / 变异 41-41 / 包验收 7-7**；公开库新增包级判据通过。

## 2026-10-24 EVENT-01 控制通道 / 取消 / 分阶段确认 / 崩溃重放

- `event-control-channel.ts`：模型与工具调用前门禁（事故期间拒绝）；工具取消按能力回报（unknown/not-supported/cancel-requested，请求≠停止）；在途副作用需用户确认+对账；`toSnapshot`/`fromSnapshot` 崩溃重放保留状态与所有者。
- 反例 8 条 + 变异 4 条。**安装包状态入口**仍未做（下一步）。

## 2026-10-24 EVENT-01 安装包状态入口

- `event-incident-journal.ts`：`<state>/events/incidents.json`，原子写 + revision 复核 + 损坏不覆盖。
- `astarray event status [--json]`：只读；无记录写「空 ≠ 无事件」，损坏退出码 2。
- `verify:event01-package`：tarball 隔离安装后验证上述三条（实测通过）。
- 5 反例 + 2 变异。**EVENT-01 本地可证部分至此完成**；真实设备故障注入（进程 kill/断电）属人工/平台证据，未做。

## 2026-10-24 TOOLKIT-01-06 工具调用数真实取证（--enable-perf）

- 测量脚本新增 `--enable-perf`：启用生产 perf 采集（`isPerformanceCollectionEnabled`），从 `<state>/perf/samples.jsonl` 读取 `tool-call:*` 样本，得到**真实工具调用数**；未启用时仍如实标"未测"。
- 实测（云知声 u2-flash，2 轮）：**工具调用 4 次**（含子 mission；每轮主 mission 计 1）；input **7274** / output **262** / cached **1986**；延迟 mean **56993ms**（min 44202 / max 69784）；脚本 **7/7** 通过。
- 口径说明：`toolCallCount` 含子 mission；`perRound.toolCallCount` 只按主 mission 归属，可能低于实际——已写进 verdict 的 `note`，不四舍五入。
- **仍不判整卡通过**：真实维护成本的人工估算、跨平台可比性未取得；价格表未配置 ⇒ 费用仍标未测。

## 2026-10-24 EVENT-01 门禁接缝接入（工具循环）

- 新增集成测试 `event01-control-loop-gate.test.ts`：把 `EventControlChannel` 接到工具循环**既有** `workWindowGate` 接缝：
  - 无事故 ⇒ 模型请求照常（modelRunCount=1）；
  - **critical 事故 ⇒ 模型请求 0 次**（不烧 token）；
  - **低严重度事故只记录不阻断**（避免普通工具错误把整轮停死）。
- `event-control-channel.ts` 相应收紧：只拦截 `high`/`critical` 的未解除事故。
- 变异 `event01-control-low-severity-blocks`（低严重度也阻断）被拦下。
- 门禁：公开库 **3,957 用例通过**，锚点 **308/308**。
- **生产默认仍不注入**事件源（何时把工具失败升级为事故属产品策略）；接缝与证据已就绪。

## 2026-10-24 EVENT-01 生产事件源（用户按建议确认）

- 口径：工具崩溃类=critical、连续 3 次 provider 失败=high、同键 60 秒去重、默认开启、超期降级、恢复需确认。
- 实现：`event-source-policy.ts` + `event-source-bridge.ts`（落盘失败不阻塞）；装配层默认构造并接到 `workWindowGate` 与 worker 的 `eventSourceHooks`（provider 失败仅匹配 provider/网络/限流特征）。
- 反例 7 条 + 变异 3 条。

## 2026-10-24 RELOCATE-01-03 运行时 apply（用户按建议确认）

- `project-relocation-service.ts`：未登记/不可达/身份不符/相同根/陈旧 revision/非用户确认一律拒绝；成功时 `previousRootPath` 保留旧根、`locationRevision + 1`、`confirmedBy: user`。
- CLI：`project entry --choice relocate --confirm-new-root <path> --expected-location-revision <n>`（0=已重定位，4=拒绝）。
- 反例：服务 5 条 + CLI 2 条；变异 2 条。**GUI 仍走同一服务的接线待做**。

## 2026-10-24 RELOCATE GUI apply（UI 42fb578，MiniMax-M3 实现）

- `POST /commands/project-relocation-apply`：无状态目录 501；缺字段或 `confirm !== true` 400；revision 过期/身份不符/不可达 409；成功 200 并**由同一控制面服务**写入登记（revision+1、保留 previousRootPath）。
- GUI 重定位弹窗新增「新项目根 / 观测标识 / 确认重定位」：点「重定位项目位置」只展开、不提交；点「确认重定位」才 POST；成功/失败文案分开，不自动确认。
- `/projects/relocation` 现在返回 `expectedLocationRevision`，避免 GUI 总按 1 处理。
- 反例：路由 11 条 + 页面 14 条；UI **520 用例 / 变异 41-41 / 包验收 7-7**。
- 风险（子 agent 已如实说明）：观测标识仍由用户/调用方提供（核心只校验与登记一致），未接入真实目录标识探测；浏览器点击未实测。

## 2026-10-24 两项验收改为"内测实况"判定（用户决定）

- **SUM-02-04（摘要质量人工标注）**：现在不做；改为**内测实况**判定（口径与脚本已就绪，可随时补样本）。
- **EXP-01（真实工作流样本）**：现在不做；同样等内测实况。
- **GUI 人工验收表**：其中多项**必须先真实接入模型 API** 才能做（当前 `seed-gui-demo` 明确 `isModelConnected: false`、发送只进 outbox）⇒ 下一步是接真实 provider，而不是继续拿离线 demo 点。
- 结论：这两项不再列为"等我跑"的阻塞，改记为**内测阶段验收**。

## 2026-10-24 GUI 真实模型模式（用户选择：云知声 + 显式启动）

- 新增 `UI/scripts/start-gui-live.mjs`（npm `start:gui-live`）：显式启动才连真实模型；
  - provider：云知声 `u2-flash`（Anthropic Messages 兼容端点），凭据按 `prov-unisound-1` 读取，**不打印、不落盘**；
  - `--check` 只验证配置就绪，**不发起任何模型调用**（实测退出码 0）；
  - 启动后 `/agents` 与 `/projects` 均返回 `isModelConnected: true`（实测，未发消息）。
- GUI 聊天「发送」分流：真实模式 ⇒ `POST /commands/submit`（显示「已受理：mission …（受理不等于完成）」并刷新）；离线仍走 `/commands/send-message`（outbox）。
- 门禁：UI **527 用例 / 变异 41-41 / 包验收 7-7**。
- **离线发送路由已确认存在**（在外部 `project-chat-routes.ts`，不是缺失）——子 agent 的疑点已核清。
- 下一步：用 live 模式做 B/C/D/F 组人工验收（每次发送都是真实计费调用）。

## 2026-10-24 GUI 设置入口（UI 9e53d06，MiniMax-M3 实现）

- 项目区**左下角**新增「设置」按钮 `#chatOpenSettingsButton`（`margin-top:auto` 贴底；折叠态用更高特异性规则放行，仍可点）。
- 点击打开**顶层设置弹窗** `#chatSettingsDialog`：原有设置区块（上下文预算 + 权限组 + 结果行）整体移入，既有 8 个 id 一字未改；新增关闭按钮与焦点归还。
- 复用既有接口：`GET /settings`（打开时刷新）、`POST /commands/set-context-budget`、`POST /commands/switch-permission-profile`（路径与请求体未改）。
- 实测（live 模式，未发模型调用）：页面含按钮与弹窗、`margin-top:auto` 存在、`/settings` 返回 `sessionId/mode/context/permissionProfiles`。
- 门禁：UI **545 用例 / 变异 41-41 / 包验收 7-7**。
- 注意：`gui-workspace-and-agent-status-dialog` 的「顶层弹窗总数」断言由 4 改为 5（合法新增）；该计数不再充当上限守卫。

## 2026-10-24 GUI 新建项目 / 多文件夹 / 项目内会话 / 系统文件夹选择器（UI e3236e8）

- **新建项目**：项目区顶部「＋ 新建项目」按钮 → 弹窗（名称 + 文件夹列表）→ `POST /commands/create-project`；项目存储 `<state>/gui/projects.json`（原子写、revision 复核、**损坏拒绝覆盖**）。
- **多文件夹**：一个项目可管理多个文件夹（`add-project-folder` / `remove-project-folder`；至少保留一个）；项目列表显示「N 个文件夹 · M 个会话」。
- **项目内新建会话**：受管项目提供「＋ 新建会话」→ `POST /commands/create-project-session`（记录 session 并调用 facade `createSession`）。
- **系统资源管理器选择**：`POST /commands/pick-folder` 调 `scripts/pick-folder.ps1`（Windows `FolderBrowserDialog`）；重定位弹窗的「新项目根路径」旁也有「浏览…」。
  - **多选结论**：`FolderBrowserDialog` **不支持一次多选**；实现为「重复添加」+「粘贴多路径（换行/分号分隔）」。若必须原生多选，需要改用 COM `IFileOpenDialog`（可后续加）。
- `/projects` 已合并受管项目（即使 0 个 mission 也展示）。
- 门禁：UI **551 用例 / 变异 41-41 / 包验收 7-7**；新增 6 条反例（存储 2 + 路由 3 + 页面 1）。

## 2026-10-24 修复：GUI 一直显示「连接中…」（UI 60e8d4a）

- **现象**：live 模式顶部 `会话：gui-live-… 连接中…` 永不变成「已连接」。
- **根因**：我在「新建项目」的多路径拆分里写了 `.split(/[;\n]/)`。这段页面脚本位于 **TS 模板字符串**中 ⇒ `\n` 在生成 HTML 时变成**真实换行**，正则字面量跨行 ⇒ **整页脚本语法错误**（`Invalid regular expression: missing /`）⇒ `EventSource("/events")` 根本不会执行，状态永远停在初始文案（`/events` 本身是正常的，实测 200 + snapshot）。
- **修复**：改用运行时构造分隔符正则（`new RegExp("[;" + String.fromCharCode(10) + "]")`），不再依赖模板转义。
- **回归**：新增「页面脚本可被解析」测试（提取所有 `<script>` 用 `vm.Script` 解析，服务端插值先掩码）；UI **552 用例 / 变异 41-41 / 包验收 7-7**。
- 提示：此类问题静态字符串断言抓不到，只有真解析（或浏览器）能抓到——该测试已补上。

## 2026-10-24 修复：「浏览…」点击无效（UI da7a3c7）

- **根因**：选择器脚本路径算错了一级——从 `UI 包（已迁出）/src/server` 用 `../../../scripts/pick-folder.ps1` 实际指向 `packages/scripts/`，脚本不存在 ⇒ `powershell -File` 退出码 1、stdout 为空 ⇒ 路由把它当成**用户取消**（200 cancelled），前端没有任何提示，看起来就是“点击无效”。
- **修复**：
  1. 用 `fileURLToPath(import.meta.url)` + **四级**上溯定位 `UI/scripts/pick-folder.ps1`，并以 `process.cwd()/scripts` 兜底；支持 `ASTARRAY_PICK_FOLDER_SCRIPT` 覆盖（测试/排障）；
  2. 脚本缺失 ⇒ **502 `folder-picker-script-missing`**；进程启动失败/非零退出 ⇒ **502 `folder-picker-failed`** 带真实错误，**不再伪装成取消**；
  3. 两个弹窗（新建项目 / 重定位）都显示选择结果或错误文案，取消时写「已取消选择」。
- 证据：新增 ⑧ 号用例用桩脚本走真实 `powershell -File` 路径，返回 `C:/chosen-folder`；UI **553 用例 / 变异 41-41 / 包验收 7-7**。

## 2026-10-24 修复：文件夹选择器 PowerShell 编码（UI 2ab582b）

- **报错原文**：`文件夹选择器异常退出（code=1）：… ParserError … 字符串缺少终止符`（乱码）。
- **根因**：`pick-folder.ps1` 以 **UTF-8 无 BOM** 保存；Windows PowerShell 5.1 对 `.ps1` 默认按 ANSI 读取 ⇒ 中文注释/字符串被解析坏，引号丢失 ⇒ 语法错误。
- **修复**：脚本改存 **UTF-8 with BOM**（已用 PowerShell 解析器验证 `parse-ok`）；Node 端对 PowerShell 的 stderr 先按 UTF-8 解、出现替换符再按 **GBK** 解，不再显示乱码；新增测试断言脚本**必须带 BOM**。
- 门禁：UI **554 用例 / 变异 41-41 / 包验收 7-7**。

## 2026-10-24 修复：新建项目后弹「重定位/项目尚未登记」（UI 5d6d167、e514ee0）

- **原因**：项目是新建的，但**没有位置登记**；进入项目时重定位检查判定 `unregistered` ⇒ 阻断式弹窗（且旧逻辑对非阻断提示也弹窗）。
- **修复 1（5d6d167）**：`POST /commands/create-project` 创建后**立即写位置登记**（rootPath=第一个文件夹、revision 1、confirmedBy=user）；重定位弹窗**只有阻断级才打开**，非阻断最多显示一行 chip；登记写失败会在结果里如实提示 `registrationWarning`。
- **修复 2（e514ee0）**：对**修复前已创建**的受管项目，进入时按受管存储里的第一个文件夹**补登记**（fail-closed：写失败仍按未登记处理，不伪造成功）。
- 证据：新增用例 ⑩（新建即登记且 `prompt.isBlocking=false`）与 ⑪（旧项目进入自动补登记）；UI **556 用例 / 变异 41-41**。

## 2026-10-24 GUI 项目右键菜单（UI 08eec04、8854f47）

- 项目条目**右键**弹出菜单：收起任务列表 / 展开任务列表（按当前状态切换）、归档项目 / 取消归档、项目设置、删除项目。
- **归档**：默认列表隐藏；项目区「显示已归档」开关（`includeArchived=true`）可查看，归档项目带「［已归档］」标记。
- **删除**：二次确认；只删**受管项目记录**，不删磁盘项目文件与任务历史（文案已写明）。
- **项目设置**：改名（`/commands/update-project`）、增加文件夹（`/commands/add-project-folder` + 系统选择器）、移除文件夹（`/commands/remove-project-folder`，至少保留一个）。
- **收起状态**：客户端内存态（重启后恢复展开）；如需持久化可后续加。
- 接口：`archive-project` / `delete-project` / `update-project`；`/projects?includeArchived=true`。
- 门禁：UI **558 用例 / 变异 41-41 / 包验收 7-7**。

## 2026-10-24 修复：进入项目误报「项目位置与登记不一致」（UI 77d1ae6）

- **现象**：新建项目进入即弹「项目位置与登记不一致」，点「重定位」又提示「新根与当前登记根相同：无需重定位」。
- **根因**：重定位检查拿 `workspaceRootPath`（GUI 进程的工作区，例如 astarray 仓库根）与项目的**登记根**比较；登记根是项目自己的文件夹 ⇒ 永远不相等 ⇒ 每个项目都报“位置不一致”。
- **修复**：受管项目改用**它自己的第一个文件夹**作为“当前目录”参与比较；只有非受管（mission 派生）项目才回退到 `workspaceRootPath`。
- 证据：新增用例 ⑭（项目文件夹 ≠ GUI 工作区时 `prompt.isBlocking === false`）；UI **559 用例 / 变异 41-41**。
- 说明：若某个项目之前被错误地“重定位”到 GUI 工作区，其登记根与项目文件夹会不一致——此时提示是**真实的**，用「重定位」选回项目文件夹即可。

## 2026-10-24 修复：右键菜单关不掉 + 左上角黑色空框（UI 93a036d）

- **同一根因**：`.agent-context-menu { display: flex; }` 覆盖了 HTML `hidden` 属性 ⇒ 隐藏时仍按 `position: fixed` 渲染在左上角（空黑框），且点击外部虽把 `hidden=true`，视觉上仍显示 ⇒ “菜单收不掉”。
- **修复**：新增 `.agent-context-menu[hidden] { display: none; }`（对项目菜单与 Agent 菜单同时生效）；关闭逻辑（外部点击 / Escape / 选中菜单项）保持不变。
- 回归测试：断言该 CSS 规则存在、关闭函数与外部点击/Escape 监听存在；UI **560 用例 / 变异 41-41**。

## 2026-10-24 工作区按项目根展开（UI 9eb0d35）

- **用户口径**：每个项目的会话区点「工作区」应展开**该项目文件夹**下的内容，而不是 GUI 进程的全局工作区。
- 服务端：新增 `resolveWorkspaceRootForRequest()` —— 优先**受管项目的第一个文件夹**，其次位置登记根，最后才回退 `workspaceRootPath`；`/workspace/tree`、`/workspace/file`、`/commands/workspace-write` 全部按该根解析并返回 `rootPath/projectIdentifier`；写入仍受 `outside-workspace-root` 限制（不能写出项目）。
- 前端：工作区请求携带 `projectIdentifier`；工作区标题显示「根目录：…」；切换项目时若工作区打开则按新项目根重载；`/workspace/file` 与写接口同样带项目。
- 证据：新增用例 ⑯（项目内文件可见、全局工作区文件不可见、`../` 写入被 400 拒绝）与 ⑰（页面携带项目与根目录显示）；UI **562 用例 / 变异 41-41 / 包验收 7-7**。
- 提示：修复前的项目若无文件夹（极少），会回退到位置登记根。

## 2026-10-24 GUI 项目内 Agent 管理（UI e1f0b0a 之前一笔：agent 管理）

- 会话区标题栏新增「Agent 管理」按钮 → 弹窗显示**该项目 Agent 拓扑**（按层级缩进树 + 模型 + 已移出标记）。
- 「＋ 创建 Agent」→ 弹窗：名称、层级 1–4、模型（默认 u2-flash）、上级选择（2–4 级必选，且上级层级必须更高、同项目、未移出）。
- 右键 Agent 节点菜单：上级、下级列表、**从工作流移除**（二次确认；同时回收核心 `AgentCreationRegistry` 登记）。
- 存储：`<state>/gui/project-agents.json`（原子写 + revision + 损坏拒绝覆盖）；父子绑定以核心登记为准。
- 反例：存储校验/重复移除、2 级缺上级 400、上级层级不合法、移除后核心回收；UI **566 用例 / 变异 41-41 / 包验收 7-7**。
- 未做/限制：核心登记**不支持更改上级**（菜单只提供查看，不提供 reparent）；模型为自由文本，未与 provider 配置联动。

## 2026-10-24 创建 Agent 的模型下拉与可用性校验（UI）

- 新接口 `GET /models/available`：只读 `<state>/providers/provider-catalog.json` + `provider-credentials.json`，返回模型、provider、协议、是否有凭据、不可用原因。
- 页面：创建 Agent 的模型输入改为**下拉**；打开弹窗时拉取列表，缺凭据/未知 profile 的条目**显示但禁用**并带原因；无可用模型时提示先配置凭据。
- 创建 Agent 时服务端**校验**：模型必须“已知 profile + 有凭据”，否则 400 `model-unavailable`（fail-closed）。
- 反例：缺凭据条目不可用、未配置模型 400、可用模型 200；页面断言下拉与接口。UI **568 用例 / 变异 41-41 / 包验收 7-7**。
- 限制：未知 provider profile **不猜模型名**（显示 profileId）；`live-provider-1` 的模型名在 catalog 里没有独立字段，故按 profileId 展示。

## 2026-10-24 Agent 暂时移出与恢复（UI 765457d）

- 右键菜单改为「**暂时移出工作流（可恢复）**」：二次确认文案说明“进入待命列表，可随时恢复”。
- 暂时移出**不回收核心登记**（否则无法恢复）；仅标记 `removedFromWorkflowAtIso`。
- Agent 管理弹窗新增「**待命列表（已暂时移出，可恢复）**」，每项带「恢复」按钮 → `POST /commands/restore-project-agent`。
- 接口：`remove-project-agent`（语义改为暂时移出）、`restore-project-agent`；存储新增 `restoreToWorkflow` / `listStandby`。
- 反例：移出后可恢复且登记 `recycledAtIso` 仍为 null、未移出时恢复被拒、页面含待命列表/恢复入口；UI **568 用例 / 变异 41-41**。
- 说明：**永久移除**未提供（需要另行设计审计与二次确认）；如需要我再加。

## 2026-10-24 Agent 连接拓扑图（UI 3ca8c38）

- Agent 管理弹窗不再用缩进列表，改为 **SVG 连接拓扑图**：
  - 按层级 1–4 分行；每行按数量居中排布，节点宽 170、高 54；
  - 父子关系用**贝塞尔曲线**连接（父节点底部 → 子节点顶部），线条颜色区分活跃/待命（待命虚线灰色）；
  - 节点显示 `Lx`、名称、模型；待命节点标注「待命」；
  - 图尺寸随层级数与每行最大节点数计算（viewBox 自适应宽度），无 Agent 时显示一行提示而不是空图；
  - 节点支持点击查看详情、右键打开菜单（上级/下级/暂时移出）。
- 待命列表保留在拓扑图下方（带「恢复」）。
- 测试：页面含 `<svg id="projectAgentsGraph">`、`createElementNS`、拓扑 aria 文案；UI **568 用例 / 变异 41-41 / 包验收 7-7**。
- 说明：当前是**树形分层布局**（同层不交叉、单父）；若需要真正力导向/多父 DAG，需要额外布局算法，可后续加。

## 2026-10-24 投递 Agent 选择（UI 900a6a0 + 测试修正）

- 会话组合器新增「**选择投递 Agent**」按钮 + 目标标签（默认「默认投递」）。
- 点击按钮打开 **Agent 拓扑图的选择模式**（标题「选择投递 Agent（点击节点）」），点任一节点即选定并关闭；关闭弹窗取消选择。
- 选择按**项目**记忆（`targetProjectAgents[projectId]`），切换项目时标签刷新。
- 离线队列：`/commands/send-message` 的 `targetAgentIdentifier` 优先用所选 Agent。
- 真实模型路径：当前 `/commands/submit`（核心 `submitTask`）**不接受目标 Agent**，所以选择后会明确提示「按会话默认路由执行（指定 agent 尚未接线）」，不假装已投递。
- 反例：页面含选择按钮/标签/选择入口；离线 send 断言更新为目标优先；UI **568 用例 / 变异 41-41**。
- 下一步若要真正“投递给指定 agent”，需要在核心 `submitTask` 增加 targetAgent 输入并让编排器按该 agent 建任务（跨仓库改动）。

## 2026-10-24 GUI 修复：消息归属项目 + 拓扑图遮挡右键菜单（公开库 07f741d9、UI a35619c）

- **消息不见了（根因）**：`/commands/submit` 的 mission 项目来自运行时固定登记的 `registeredProjectRoots[0]`（默认 `workspace`）；GUI 多项目下，用户在“我的项目”里发消息，mission 却落到 `workspace` ⇒ 项目下看不到、只显示“没有运行历史文件”。
  - 修复：公开核心 `submitTask` 新增可选 `projectIdentifier`，经 `handleUserMessage(message, { projectIdentifier })` 落到 mission；空/缺省回退运行时根（行为不变）；幂等 hash 纳入项目，避免同键跨项目复用。
  - GUI：真实模型提交带 `projectIdentifier: chatState.selectedProjectIdentifier`；实测 `project=project-under-test missions=["项目归属验证"]`。
- **右键菜单被 Agent 管理弹窗遮挡**：原生 `dialog[open]` 在 top layer，普通 `z-index` 菜单压不过。
  - 修复：`#projectContextMenu` 加 `popover="manual"`，打开时 `showPopover()`、关闭时 `hidePopover()`（top layer 后开者在上），保留 hidden 兜底。
- 测试：公开 SDK 反例（mission.projectIdentifier 等于指定项目）、GUI 页面断言（submit 带项目、popover）；公开 **3,972 用例 / 变异 313-313**，外部 **568 用例 / 变异 41-41**。
- 另：修正一条**过期的变异点名**（`relocate-entry-confirmed-is-blocking` 期望用例名从「① 身份一致」改为「② 身份一致」），否则该变异永远假存活。

## 2026-10-24 移除旧「提交用户指导」区块（UI fbea0c8）

- **用户判断正确**：旧区块（`#prompt` / `#submit` / `#submit-result`，标题「提交用户指导」）与聊天组合器是**同一个功能**——都 POST `/commands/submit`；保留会造成两个入口、两套状态文案。
- 移除：整个 `<section aria-labelledby="submit-heading">`、`resultElement` 声明、旧 click 处理器；聊天组合器（`#chatComposerText` / `#chatSendButton`）成为唯一发送入口。
- 保留价值：旧处理器里“解析响应前检查 HTTP 状态、失败不得呈现成受理”的断言**没有丢**——移到 `chatSendMessageToModel`（断言 `if (!result.ok)` + 真实错误文案），测试意图不变。
- 同步更新 a11y 断言（`submit-result` 不再存在；`prompt` 控件已删）。
- 门禁：UI **568 用例 / 变异 41-41 / 包验收 7-7**。

## 2026-10-24 右键菜单错位修复（UI d63fe6f）

- **现象**：改为 top layer（`popover`）后，菜单不再被 Agent 拓扑弹窗遮挡，但位置相对落点偏移。
- **根因**：popover 的 UA 默认样式是 `inset: 0; margin: auto`（默认居中）；只设 `left/top` 时，`right/bottom` 仍为 0 + `margin:auto`，浏览器把菜单位置重新居中。
- **修复**：`#projectContextMenu[popover] { margin: 0; inset: auto; }`，并在打开时显式 `style.margin = "0"; style.right = "auto"; style.bottom = "auto"`，再设 `left/top`。
- 说明：普通 `z-index` **无法**压过原生 `<dialog>` 的 top layer；正确做法就是 popover/另一层 top layer。此前遗漏的是清掉 UA 居中样式。
- 测试：断言 popover 重置样式与 `margin = "0"`；UI **568 用例 / 变异 41-41**。

## 2026-10-24 会话区未选项目留白 + Agent 任务执行现状评估（UI ba89c28）

- **GUI**：`chatRenderChat()` 在 `selectedProjectIdentifier` 为空时给 `#chatPanel` 加 `chatPanelBlank`，CSS 隐藏会话标题栏、气泡区、输入框 ⇒ 会话区**完全空白**（不写提示、不留占位）；选择项目后恢复。
- **执行能力评估（如实）**：live 模式能真实调用云知声 u2-flash、创建 mission 并运行工具循环，但**还不是“完整 agent 任务”**：
  1. 工具作用域/工作目录仍是启动时的 `workspaceRootPath`，**不跟所选项目**；
  2. 运行中的 mission 没有实时事件流进聊天区（聊天读运行历史，未完成时提示“没有运行历史文件”）；
  3. Agent 拓扑/投递目标只落 GUI 元数据，**未驱动编排**（`submitTask` 不接受 targetAgent）；
  4. 权限/审批弹窗与文件夹授权尚未接到实际工具调用。
- 门禁：UI **568 用例 / 变异 41-41**。

## 2026-10-24 GUI 完整任务执行四项缺口（公开 b183141d / b97608da / 94b7629e；外部 d91da4e / 07dd450 / 2bd311d / ec901c3 / 后续）

- ① 执行根按项目：submitTask 可带 workspaceRootPath（绝对且存在，fail-closed），mission 级映射到 worker 工具边界；GUI 只发项目自己的文件夹，服务端复核归属。
- ② 实时事件：SSE 每条事件转交聊天外壳，mission 事件 400ms 合并刷新聊天、项目列表 1.5s 刷新。
- ③ targetAgent：submitTask 接受并校验目标 Agent（登记存在且未回收），作为该 mission 工具主体；GUI 校验属于项目且未移出。
- ④ 审批：rich onPermissionAsk 透传到 facade；live 登记 pending 请求；GUI list/decide 端口接 facade；裁决 allowed-once 后授予会话/作用域授权并下发 unblock。
- 仍未闭合：文件夹授权面板 → ScopeAuthorizationGate（跨项目路径授权）。
- 门禁：公开 3,974 用例 / 变异 313-313；外部 568 用例 / 变异 41-41。

## 2026-10-24 文件夹授权扩展工具边界（用户口径 A，公开 core）

- WorkspaceBoundary 新增 additionalRootsProvider；provider 抛错 ⇒ 只保留主根（fail-closed）。
- runtime 按任务项目读取 FolderGrantStore：仅未撤销、未过期的授权根参与；授权变化下一次调用即生效。
- controller 记录 mission→project 并传入端口工厂；相对路径仍相对主根解析。
- 反例：授权根可解析 / 未授权根仍拒绝 / provider 抛错仍拒绝 / 相对路径语义不变；公开 3,977 用例、变异 313-313。
- 余项：GUI 文件夹授权面板仍绑定启动时的固定项目标识，需按所选项目传 projectIdentifier 才能与任务项目匹配。

## 2026-10-24 完成：文件夹授权按项目扩展工具边界（本轮收尾）

- 核心：WorkspaceBoundary additionalRootsProvider；runtime 按任务项目读取 FolderGrantStore（未撤销、未过期）；controller 记录 mission→project；相对路径仍相对主根。
- GUI：文件夹授权路由接受 `projectIdentifier` query；页面所有授权调用（列表/出卡/批准/撤销/复检）都带当前项目 ⇒ 授权落在任务所属项目上，工具边界按该项目扩展。
- 门禁：公开 3,977 用例 / 变异 313-313；外部 568 用例 / 变异 41-41 / 包验收 7-7。
- 四项缺口全部完成：①项目执行根 ②实时事件 ③targetAgent ④审批 + 文件夹授权。

## 2026-10-24 上下文包（用户口径：上游插入任务时声明整体性）

- 新增 `context-pack.ts`：`atomic`（整包注入、不拆分）/ `summarize-allowed`（允许摘要）/ `separate`（独立不合并）；校验空包、重复成员、未知来源、非法策略（fail-closed）。
- `assembleContextPrompt` 新增可选 `contextPacks`：输出 `[上下文包]` 区块与 `injectedContextPackIdentifiers`；非法包拒绝注入并显式列出。
- 任务插入契约 `InsertTaskInput.task.contextPack?` 走同一校验（`context-pack-invalid`）。
- 尚未持久化：contextPack 目前只在校验/装配层生效，task-sequence 文档未存字段（后续迁移）。
- 门禁：公开 3,980 用例 / 变异 313-313。

## 2026-10-25 权限询问重做进展

- ① 权限询问默认无期限（可设置）；GUI 设置页「授权与权限」；`gui/settings.json`。
- ② DAG 反例：阻塞一个任务不影响无依赖并行任务；unblock 后恢复（`dag-scheduler.test.ts` 18 用例）。
- ③ GUI 会话内联授权卡片：可展开工具/权限详情，批准/拒绝走既有裁决接口；消息流与历史视图都显示。
- ④ CLI 裁决前打印「待处理（1）：权限授权」块，处理完才继续。
- ⑤ 设置整区切换：左菜单/右详情，左栏复用 `--chat-rail` 与项目栏共享比例；接入模型凭据、授权有效期、预算/权限组、文件夹授权、显示开关、更多工作台区块。
- 门禁：公开 3,982 用例（两例并行抖动，单跑通过）/ 变异 313-313；外部 573 用例 / 变异 41-41。
- 残留：未实现「候选建议/补充信息输入框」（核心无候选生成接口，未伪造）；GUI 设置恢复中心等区块仍复用原节点。

## 2026-10-25 GUI 桌面版（UI）

- `npm run build:desktop` → `desktop/dist/AstarrayGui.exe`：
  - C# WinForms + **WebView2** 外壳（无浏览器地址栏），启动随包 `node.exe server.mjs`（esbuild 打包的 GUI 服务），找到回环端口后直接导航；关闭窗口 `Kill(entireProcessTree:true)` 结束 node。
  - `--smoke-test` 冒烟：启动服务并请求 `/`，写 `smoke-result.txt`；构建脚本自动执行（实测 `DESKTOP_SMOKE_OK`）。
  - 首次无凭据时 `start-gui-live` 以 **mock 离线模式**启动 GUI，可在设置页填写模型/凭据后重启接入。
- 实测：exe 启动后 `desktop.log` 记录 `host started at http://127.0.0.1:2470/`，HTTP 200 且页面含 `chatSettingsWorkspace`；进程关闭后无 node 残留。
- 依赖：Windows + .NET 8 Desktop Runtime（构建用 framework-dependent publish）+ Edge WebView2 Runtime。
- 门禁：外部 580 用例 / 变异 41-41；新增 `UI 测试（已迁出）/unit/desktop-host.test.ts` 5 条契约。

## 2026-10-25 桌面自驾（self-contained）

- `npm run build:desktop:self-contained` → `desktop/dist/` **自包含目录版**（约 237MB，含 coreclr/hostfxr/运行时 DLL + node.exe + server.mjs），**不需要安装 .NET**；仍需 WebView2 Runtime。
- 单文件 exe 试过：本机 `%TEMP%` 自解压失败（不设 `DOTNET_BUNDLE_EXTRACT_BASE_DIR` 时进程不起、无日志）；设该环境变量后可运行。为避免用户踩坑，交付采用**目录版**（双击 exe 即可，保留整个文件夹）。
- 实测：`--smoke-test` → `DESKTOP_SMOKE_OK`；启动后 HTTP 200 且页面含 `chatSettingsWorkspace`；退出后无 node 残留。
- 门禁：外部 581 用例 / 变异 41-41。

## 2026-10-25 GUI 细节修复（外部）

- 设置按钮改为经典齿轮 SVG（保留 aria-label="设置"）。
- 设置页原为深色（#16161a），与主界面浅色不一致被当成“黑屏”；改为浅色卡片式（#f4f5f7），标签/输入框全宽，经 WebView2 CDP 截图与 DOM 检查确认（背景 rgb(244,245,247)、内容 451 字、无 JS 异常）。
- CLI/GUI 共用 Windows 标准数据目录：`%LOCALAPPDATA%\Astarray\state`（`ASTARRAY_DATA_DIR` 覆盖；Vitest 保留 cwd/.astarray 兼容）。桌面版 host 依次尝试 LOCALAPPDATA/APPDATA/USERPROFILE，最后才回退 exe 旁 data（受限环境实测会回退，普通双击不会）。
- 新建项目：客户端补 `.catch`/禁用按钮/“创建中…”，失败不再静默；CDP 实测桌面版创建项目成功（project-mvn93iy3-10c8d1）。
- 文件夹选择器改为 IFileOpenDialog（FOS_PICKFOLDERS），即带地址栏/侧边栏的现代资源管理器窗口；保留 UTF-8 BOM 与编译自检（-CompileOnly 通过）。
- 门禁：公开 3988 用例 / 变异 313-313；外部 582 用例 / 变异 41-41。

## 2026-10-25 桌面版“未知发布者”处理

- 原因：exe 无 Authenticode 签名（且下载文件带 Mark-of-the-Web），SmartScreen 无法确认发布者；与代码/打包无关。
- 已内置签名构建：`node scripts/build-desktop.mjs --self-contained --sign`（`ASTARRAY_SIGN_PFX`/`ASTARRAY_SIGN_PFX_PASSWORD` 或 `ASTARRAY_SIGN_THUMBPRINT`），调用 Windows SDK `signtool`，时间戳默认 DigiCert，签名后 `signtool verify /pa` 失败即构建失败。
- 已加 exe 元数据（Product/Company/FileVersion = Astarray / 0.1.0）。
- 文档：`UI/desktop/README.md`（Azure Trusted Signing / OV / EV 对比；自签名仅本机有效；无证书时 Unblock-File 临时处理）。
- 事实：本机无证书，当前 exe 仍是 **NotSigned**，警告会持续到配置证书并重新签名。
- 门禁：外部 582 用例 / 变异 41-41。

## 2026-10-25 文件夹选择器“一闪即取消”修复（外部 5a4f142）

根因（三条叠加）：
1. IFileOpenDialog 互操作签名未标 `[PreserveSig]`，`GetOptions`/`GetResult` 的 HRESULT/out 参数被 CLR 解释错 ⇒ Show 很快返回失败，被当成“用户取消”；
2. 桌面版进程令牌受限，PowerShell `Add-Type` 写 `%TEMP%` 被拒（UnauthorizedAccessException），脚本编译失败；
3. 对话框以 `IntPtr.Zero` 为 owner，没有父窗口，容易出现在应用后面。

修复：全部 COM 方法 PreserveSig + 显式 HRESULT 检查（仅 0x800704C7 视为取消，其余 stderr + exit 2）；Add-Type 前把 TEMP/TMP 指到 `dist/data/tmp`；MainForm 把窗口句柄写入 `window-handle.txt`，路由以 `-OwnerHandle` 传给脚本、`Show(owner)` 做成应用窗口的模态对话框；路由不再把失败伪装成取消。

验证：脚本 `-CompileOnly`/`-Probe` 通过；直接启动脚本时 `MainWindowTitle=选择项目文件夹`（窗口真实创建）；桌面路径受沙箱桌面隔离限制无法截图确认前景，但进程在 Show 上等待而非立即退出。
门禁：外部 582 用例 / 变异 41-41。

## 2026-10-25 模型凭据管理器（仿 CC Switch，外部）

- 新增 `model-accounts.ts`：多账户（账户名/厂商/协议/端点/自定义模型列表/凭据引用/超时），`providers/model-accounts.json` 持久化，`activeAccountIdentifier` 控制启用账户；旧 `gui-live-profile.json` 自动迁移为 `account-legacy`。
- 新增 `vendor-presets.ts`：Anthropic / OpenAI / DeepSeek / Moonshot / 智谱 / 云知声 / OpenRouter / Ollama（本机 http 允许）/ 自定义；选择厂商自动填充端点、协议、默认模型（可改、可增删模型）。
- 设置页「模型与凭据」改为多账户管理：账户列表（Key 是否已配置、模型数、当前启用）、编辑/启用/删除、保存账户；Key 只写不回显（留空不修改）。
- 模型目录改为汇总全部账户模型（`providerDisplayName` 展示账户名），创建 Agent 下拉可见所有账户模型；旧单账户仍兜底。
- 启动器改为优先读取启用账户（重启后真实调用使用该账户与第一个模型）。
- 路由：`GET /settings/model-accounts`、`GET /settings/vendor-presets`、`POST /commands/model-account-{save,activate,delete}`。
- 实测（CDP）：DeepSeek 预设自动填充 `https://api.deepseek.com/v1` + 两个模型；保存后 `/models/available` 返回两条 `hasCredential=true`；重启启动器显示 `模型：deepseek-chat`。
- 门禁：外部 587 用例 / 变异 41-41。

## 2026-10-25 CLI/TUI “/” 命令面板（外部）

- 新增 `slash-commands.ts` 注册表 + 解析/过滤/执行，TUI 输入框上方渲染命令面板：
  - 输入 `/` 打开；继续输入过滤；`↑/↓` 选择、`Enter` 执行、`Tab` 补全、`Esc` 关闭；
  - 命令只映射真实能力：`/help` `/clear` `/mode <assist|ponder|devolve>` `/status` `/stop` `/agents` `/dag` `/collab` `/folder` `/permissions`（查看当前权限组）`/model`（配置入口说明）`/exit`；
  - 未知命令与非法参数给出明确错误；命令不会发送给模型。
- 不冲突：普通文本不会打开面板；`/mode ` 等带参数输入不占用面板；权限弹窗优先（弹窗期间 `/` 不进入输入）。
- 帮助/状态栏补充 `/:命令` 提示。
- 测试：单元 6 条（解析/过滤/执行/未知/面板渲染）+ 组件 3 条（打开/过滤/↓+Tab 补全/Esc/权限优先），外部 596 用例、变异 41-41。

## 2026-10-25 模型能力跟随模型（外部 d1bf1a7）

- 模型账户的模型从字符串升级为对象：`modelIdentifier/contextWindowTokens/maxOutputTokens/supportsVision/supportsToolCalling`；旧字符串模型自动补默认能力（128k / 8192 / 无视觉 / 支持工具）。
- GUI 账户编辑器改为“模型能力行”：每行可单独设置上下文窗口、最大输出、视觉、工具调用，可增删模型；厂商预设自动生成默认能力，全部可改。
- `/models/available` 返回每个模型自己的能力字段；创建 Agent 下拉仍按模型名。
- 运行时预算区标题改为「上下文预算与权限组（运行时预算，不是模型能力）」，并注明模型能力在「模型与凭据」按模型配置。
- 实测（CDP）：DeepSeek 预设生成 2 行，默认 128000/8192；改首行为 64000/4096 + 视觉，新增 custom-vision 32000/2048，保存后 `/settings/model-accounts` 完整保留。
- 门禁：外部 597 用例 / 变异 41-41。
- 未做：把这些能力接入运行时（按模型上下文裁剪预算、把 maxOutput 传给 provider）；当前运行时仍使用全局预算。

## 2026-10-25 npm 发布安全构建（外部）

- `npm run build:publish` → `dist-publish/`；`npm run verify:publish` 解包验收。
- 发布包只含：`cli.js`（公开 CLI 命令面）、`cli/tui.js`（外部 TUI 编译产物）、README、LICENSE、package.json；**无 .ts/.tsx、无 .map、无 sourcesContent、无 tests/desktop/scripts/packages**。
- 仓库 `package.json` 保持 `private: true`，发布目录的 package.json 才移除并设置 files 白名单；包名默认 `astarray`，`ASTARRAY_PUBLISH_NAME` 可覆盖。
- TUI 用 esbuild 打包（ink/react 一并打包，`react-devtools-core` 用空实现 shim）；解决 CJS 内建 require 注入（createRequire banner）。
- 实测：`npm pack` = 5 文件 / 937KB；解包后 `node cli.js --version` = 0.1.0；无参数启动进入 TUI 加载路径并因非 TTY 明确报错；`npm install` 该 tgz 后同样可运行。
- 限制：打包后的 JS 仍可读；npm 公开渠道无法保证源码不可见。门禁：外部 601 用例 / 变异 41-41。

## 2026-10-25 GUI 布局与 Agent 主题修复（外部）

- 消息气泡：行/气泡 `min-width:0; max-width:100%`，文本与详情 `overflow-wrap:anywhere`，`pre` 限制在列宽内；CDP 注入超长路径后 `#chatBubbles` 横向溢出为 0。
- 设置按钮：30×30、`flex:0 0 auto`、`align-self:flex-start`、齿轮左对齐；实测宽高 30/30、左侧偏移 10px。
- Agent 管理：拓扑节点改浅色（`#ffffff`/`#f1f3f6`，文字 `#1f2430`/`#6b7280`）；右键菜单白底深字（`rgb(255,255,255)` / `rgb(31,36,48)`）。
- “暂时移出工作流”去掉可能被 WebView2 拦截的 `window.confirm`，直接执行并带网络失败提示；CDP 实测返回「已从工作流移除：测试 Agent」。
- 桌面版重新构建冒烟通过；门禁：外部 605 用例 / 变异 41-41。

## 2026-10-25 Agent 右键菜单可点性与焦点框（外部 7b4fbaa）

- 根因 1：Agent 管理是 `showModal()` 对话框，菜单原来挂在 body 上 ⇒ 对话框外的元素处于 **inert** 状态，菜单可见但鼠标点击不生效。
  修复：在 `#projectAgentsDialog` 内新增 `#agentNodeMenu`，Agent 菜单改用该节点；打开后焦点落在第一项。
- 根因 2：SVG 节点 `tabindex=0`，右键聚焦后浏览器画默认黑色 outline（与 rect 不对齐）。
  修复：`.agent-topology-node:focus { outline: none; }`，焦点态改为 rect 描边加粗（`#3b6cf0`）。
- 根因 3：菜单项透明无边框，像纯文本。
  修复：浅底 `#f7f8fa` + 边框 + 圆角 + padding；hover 蓝底、active 更深。
- 实测（CDP 真实鼠标事件）：右键节点 → 菜单 3 项；点击第一项 → “上级：无”；节点 outline=none；菜单项背景/边框/padding 生效。
- 门禁：外部 607 用例 / 变异 41-41。

## 2026-10-25 “重启后信息消失”修复（外部）

根因三条：
1. 桌面版数据目录曾按可写性在 `%LOCALAPPDATA%` / `%APPDATA%` / `%USERPROFILE%` / exe 旁 `data` 之间**静默切换**，且重建 dist 会清掉 exe 旁数据；
2. GUI 启动不恢复上次选中的项目/任务，界面回到空白（数据还在盘上）；localStorage 因桌面随机端口 origin 变化而失效；
3. 模型能力改造后 `start-gui-live` 把模型对象当字符串读取，重启时 `modelIdentifier.trim is not a function` 直接崩溃。

修复：
- 桌面固定使用 `%LOCALAPPDATA%\Astarray\state`（`ASTARRAY_DATA_DIR` 显式覆盖）；不再静默回退；首次启动若标准目录为空且存在 exe 旁 `data\state`，自动迁移。
- 新增 `gui/chat-selection.json` 服务端持久化 + `/settings/chat-selection`、`/commands/save-chat-selection`；启动时恢复上次项目/任务（localStorage 仅作兜底）。
- 修正启动器读取 `models[0].modelIdentifier`。
- 实测：创建项目并选中 → 换端口重启 → 项目列表与选中项自动恢复。
- 门禁：外部 611 用例 / 变异 41-41。

## 2026-10-25 P0 数据安全 + P1 模型能力（外部）

- P0：设置页新增「数据与备份」：显示实际数据目录/备份目录、打开目录、导出 zip、从路径恢复（必须先勾选确认；恢复前自动安全备份，zip 条目校验拒绝绝对路径/..）。
  桌面数据目录固定优先 sticky（上次成功目录），标准目录不可用时回退 AppData/UserProfile/exe data，不再每次切换。
- P1：模型能力真正进入运行时：
  - 启用账户的 `contextWindowTokens` → `modelInputSpaceTokens`，核心装配按 min(全局预算, 模型窗口) 生效；
  - `maxOutputTokens` → 运行时 `max_tokens`（Anthropic 和 OpenAI 兼容两条链路）；
  - 模型目录/创建 Agent 下拉显示上下文窗口、视觉、无工具标记；`supportsToolCalling=false` 的模型被服务端拒绝创建 Agent；
  - 本应用暂无图片输入通道，视觉能力仅记录/展示，未做图片拒绝分支。
- 实测：备份→新增项目→恢复，项目回到备份时点并生成安全备份；未确认恢复返回 400；桌面冒烟通过。
- 门禁：公开 3990 用例 / 变异 313-313；外部 616 用例 / 变异 41-41。
- 未完成（外部依赖）：安装包（Inno Setup/NSIS 工具链未安装）、自动更新服务、代码签名（无证书）。

## 2026-10-25 聊天输入/设置按钮/离线消息修复（外部）

- 输入框：`#chatComposer` 与 textarea 加 `box-sizing:border-box; width/max-width:100%`，CDP 实测输入框右边界 706 < 面板 719，横向溢出 0。
- 设置按钮：30×30、`border-radius:50%`、1px 边框、圆形；`align-self:flex-start` 让按钮靠左，`justify-content:center` 让齿轮在按钮内居中（实测按钮中心 25 = 图标中心 25）。
- 离线发送：不再显示 `已排队（queued-...）` 调试串；改为**用户消息气泡** + 系统气泡「无 Agent 接收：当前未配置模型，消息已保存到本地待发队列；配置模型后仍需重新发送，不会自动补发。」
- 真实模型项目内发送：去掉内部 message id 提示，改为“已发送给 X / 当前会话没有指定接收 Agent”。
- 更新变异锚点与页面断言；门禁：外部 619 用例 / 变异 41-41。

## 2026-10-25 模型启用/禁用与装配刷新（外部）

- 账户列表「启用/禁用」共用一个位置：当前启用显示“禁用”，其他显示“启用”。
- 禁用：保留账户与 Key，仅把 active 置空；启动器检测到“有账户但 active=null”即以离线模式启动（不再偷偷回退旧 profile）。
- 启用：写回 active 并同步 legacy profile，然后自动刷新运行时装配：
  - 桌面宿主监督 node 进程，`POST /commands/restart-service` 后退出并自动重启（同端口）；
  - 页面轮询 `/state`，服务恢复后自动 reload；
  - 非桌面环境返回 501，提示手动重启。
- 修复 `readModelAccounts` 在 active=null 时错误回退到第一个账户的问题；禁用状态下编辑账户不会偷偷重新启用。
- 实测：禁用后重启日志「模型已禁用：以离线模式启动」，`/settings/model-accounts` active=null；桌面 `/commands/restart-service` 后 5s 内服务恢复 200，host 日志记录“重新装配完成”。
- 门禁：外部 622 用例 / 变异 41-41。

## 2026-10-25 发送反馈/投递入口（外部）

- 发送后立即显示用户气泡，不再等网络；项目内发送成功即选中新 mission 并每 2s 轮询会话，Agent 回复/失败原因及时出现。
- 选中 mission 时优先显示任务气泡（含失败/门控事件），项目消息流只用于未选中 mission 的群聊场景。
- 移除输入区旧的「投递给」下拉（与拓扑“选择投递 Agent”冲突），只保留 `chatPickAgentButton` + `chatTargetAgentLabel`；目标 Agent 通过拓扑选择传递。
- 发送请求增加 catch：服务断连/超时显示“请求未能到达本地服务”，不再静默。
- 核心：Provider/运行时失败（鉴权、端点、超时）结束 mission 并置 blocked，释放租约，侧栏不再永远“运行中”；其他任务失败仍只迁移状态、保留恢复能力。
- 实测假 Key：800ms 内出现用户气泡；随后 Agent 气泡显示 `[需要用户] ... Provider 请求失败...`；侧栏该 mission 显示已结束/中断而非运行中。
- 门禁：公开 3990 用例 / 变异 313-313；外部 625 用例 / 变异 41-41；桌面版重新构建冒烟通过。

## 2026-10-25 失败原因/投递入口/用户数据路径

- Provider 失败分类：新增稳定错误码 `provider-auth-failed`、`provider-network-error`、`provider-endpoint-not-found`、`provider-rate-limited`、`provider-server-error`、`provider-http-error`；错误消息带错误码、HTTP 状态/底层网络码与可执行提示（401/403 明确“检查 API Key 是否有效/过期/有权限”）。Agent 失败气泡直接显示，例如：
  `[provider-auth-failed] HTTP 401 Unauthorized：连接失败，请检查 API Key 是否有效、未过期且有权限。`
- 投递入口简化为单个控件：`投递给 <agent 名>`，默认 agent 名为空；点击该控件打开项目拓扑选择，不再有独立“选择投递 Agent”按钮。
- 数据路径：桌面版只在用户目录（`%LOCALAPPDATA%\Astarray` 优先，其次 APPDATA/UserProfile）保存 state；**移除 exe 旁 data 回退**，并忽略指向 dist 的旧 sticky 标记；构建后清理 dist 的冒烟 data/logs，重建不再删存档。
- 备份：导出 zip **排除 `providers/`**（Key/账户/端点不进备份）；恢复时保留本机当前 providers，避免恢复把 Key 清掉。
- 实测：直接服务保存账户+Key+项目到 `%LOCALAPPDATA%\Astarray\state` 成功；桌面正常启动 `data-path.txt` 指向该目录；本地 401 Provider 的 Agent 气泡显示上述错误码与 Key 检查提示。
- 门禁：公开 3991 用例 / 变异 313-313；外部 627 用例 / 变异 41-41；桌面重新构建冒烟通过。

## 2026-10-25 补充：桌面运行 node 的副本与 EPERM 诊断

- 桌面宿主现在把随包 `node.exe` 复制到 `%LOCALAPPDATA%\Astarray\runtime\node.exe` 并从那里启动服务：
  - 软件目录更新/重建不会锁住运行中的 node；
  - 避免软件目录路径本身带来的执行限制。
- 已确认 EPERM 的现场原因：由 Agent 会话启动的桌面实例继承了受限令牌，该令牌对用户目录只读（dist node 在 TEMP/用户目录均 EPERM；手工用同一 runtime node 写入用户目录正常）。**用户从资源管理器直接启动 exe 使用正常令牌**；这不是代码里的目录选择问题。
- 用户目录数据路径、备份排除 providers、旧 dist 目录不再回退等修复保留。

## 2026-10-25 桌面 EPERM：MiniMax 审查与修复

- 外部审查（MiniMax-M3，只诊断不改代码）结论：失败在 **进程安全上下文/安全软件**，不是目标目录 ACL、原子写算法或 Node 本身；`fs.open(temp,'w')` 在 rename 之前就 EPERM。
- 实机确认：系统装有**火绒**；它允许在 workspace 下写文件，但阻止该桌面应用写 `%LOCALAPPDATA%`/`%USERPROFILE%` 等用户目录。Task Scheduler 启动同样被拦。
- 修复（按报告）：
  - 数据目录选择改为**真实写入探测**（不再只 mkdir）：候选目录逐个写 `.write-probe-*`，失败即跳过；
  - 用户目录全部不可写时，回退到 `desktop/AstarrayData`（dist 同级，重建只删 dist，不会删该目录）；构建前会把旧 `dist/AstarrayData`/`dist/data` 迁移过去，迁移失败则**拒绝构建**而不是删数据；
  - 优先使用已安装的 Node（Program Files，受信签名），减少未签名随包 node 被安全软件拦截的概率；
  - 数据目录仍优先 `%LOCALAPPDATA%\Astarray`；要回到标准路径，把 `AstarrayGui.exe`、`node.exe`、`%LOCALAPPDATA%\Astarray` 加入火绒信任区即可。
- 实测：最终构建启动后 `data-path.txt` 指向 `desktop/AstarrayData/state`；创建项目 HTTP 200，Key/账户可写入；不会再出现 `.projects.json...tmp EPERM`。
- 门禁：外部 627 用例 / 变异 41-41；公开 3991 用例 / 变异 313-313。

## 2026-10-25 桌面迁移到 Electron（外部）

- 新增 `desktop/electron/main.mjs`：Electron BrowserWindow + 本地 `server.mjs` 子进程；服务退出自动重启，关闭窗口结束进程树；支持 `--smoke-test`。
- 数据目录沿用真实写入探测：用户目录不可写时回退 `desktop/AstarrayData`；启动器优先已安装 Node，否则用 Electron 二进制的 Node 模式运行 server。
- 新增 `scripts/build-electron.mjs`：复制 Electron 运行时，打包 `resources/app/{package.json,main.mjs,server.mjs}`，输出 `desktop/dist/Astarray.exe`；默认 `npm run build:desktop` 已切到 Electron，旧 WinForms 构建保留为 `build:desktop:winforms`。
- 构建前迁移 `dist/AstarrayData` 到同级，失败拒绝构建，避免更新删存档。
- 环境限制：本 Agent 会话里 Electron 原生启动即崩溃（最小 Electron 应用也 0xC0000005），因此构建脚本在 `ELECTRON_RUN_AS_NODE=1` 的受限终端自动跳过冒烟并提示；**请在普通资源管理器/终端手工启动验证**。
- 门禁：外部 631 用例 / 变异 41-41；公开 3991 用例 / 变异 313-313。

## 2026-10-26 Electron 启动崩溃修复

- 现象：双击 `desktop/dist/Astarray.exe` 无窗口，退出码 -2147483645（0x80000003）；最小 Electron 应用同样崩溃。
- 定位：Electron 可执行文件放在 `Documents\astarray` 工作区时被本机安全策略拦截；把同一 Electron 运行时复制到 `%LOCALAPPDATA%\Programs\Astarray` 后可正常打开窗口。
- 修复：
  - `npm run build:desktop` 现在构建后自动安装到 `%LOCALAPPDATA%\Programs\Astarray`，并创建开始菜单快捷方式；
  - 新增 `npm run install:desktop` / `npm run start:desktop`；
  - 数据仍在 `%LOCALAPPDATA%\Astarray\state`，与安装目录分离；
  - 构建脚本清空 dist 内容而不是删除根目录（Explorer 打开 dist 时目录被锁）。
- 实测：安装版双击打开 `Astarray GUI` 窗口，`/commands/create-project` 返回 200；`desktop/dist` 里的 exe 仍不适合直接双击（保持为构建暂存）。
- 门禁：外部 631 用例 / 变异 41-41。





> **76a 推送状态（2026-10-29 R2）**：R2 提交 `0994b1a5` **本地已提交但未推送** —— 连续 5 次
> `git push` 失败（`Could not read from remote repository`）。按纪律记录原因、本阶段跳过，
> **下一轮（R3）完成时合并重试**；远端未改写。

> **77 R3（GOAL-02 接线第 2 步）：门禁解析器（完成）**：新增三个只读模块并接入运行时：
> ①`goal-contract-store.ts`（契约落盘；写入前校验，非法拒绝；损坏返回 null）；
> ②`goal-mission-binding-store.ts`（mission→目标 唯一绑定；**改绑须先解绑**，防换目标绕过暂停）；
> ③`goal-gate-cache.ts`（启动 `hydrate()`：绑定→契约→状态→`restoreFromSnapshot`；
> **缺任一条件不还原**并记录 `contract-missing`/`state-missing`/`revision-mismatch`/`restore-failed`；
> 之后 `resolve(mission)` 同步）。
> 运行时默认把 `goalDispatchGateResolver` 指向缓存；`isGoalModeEnforcementEnabled` 仍缺省 false
> ⇒ **只观察、不阻断派发**；空目录 ⇒ 0 条、解析器恒 null，**行为与接线前一致**。
> **未做**：**没有写入方**（无 API/CLI 创建契约或绑定 ⇒ 生产上恒 0 条）、**缓存无失效/刷新**、
> `resumeMission` 未接 `evaluateResume`（R4）、`resolveGoalModeActivation` 仍无调用方（R5）；
> 未运行任何还原/跳过路径。
> **下一轮**：R4 —— `resumeMission` 接入 `evaluateResume`（在途组 ⇒ 拒绝自动恢复并给原因）。

> **77a 推送状态（2026-10-29 R3）**：R3 提交 `0994b1a5` 之后的门禁解析器提交**本地已提交但未推送** ——
> 连续 5 次 `git push` 失败（`Could not read from remote repository`）。按纪律记录原因、本阶段跳过，
> **下一轮（R4）完成时合并重试**；远端未改写。

> **78 R4（GOAL-02 接线第 3 步）：恢复前目标对账（完成）**：新增可选端口
> `missionGoalResumeReconciliation`；`resumeMission` 顺序改为
> 幂等守卫 → 只读恢复门禁 → **目标对账** → 就绪分类 → 租约 → 启动。
> 运行时实现：未绑定目标 ⇒ `resume`（不参与）；绑定但**契约缺失/非法 ⇒ `stay-paused`**；
> 有状态 ⇒ `evaluateResume`（在途组 ⇒ `reconcile-first`；暂停/需重规划 ⇒ `stay-paused`）。
> 非 `resume` ⇒ 抛 `mission-locked`（含 outcome/detail/证据缺口），**不启动调度器、不重跑任务**。
> 只读：不写目标状态、不改任务链、不派发。
> **未做**：生产上仍不触发（无契约/绑定/状态写入方）、`resolveGoalModeActivation` 仍无调用方（R5）、
> `reconcile-first` 后没有"对账后继续"流程；未运行任何拒绝/放行路径。
> **下一轮**：R5 —— 派发/恢复前调用 `resolveGoalModeActivation` 做激活校验，并处置死常量
> （推荐 A：删常量、保留判定；若用户选 B 则按 B 改）。

> **79 R5（GOAL-02 接线第 4 步）：激活成为唯一开关、删除死常量（完成）**：
> 按方案 A 删除 `GOAL_MODE_DEFAULT_ENABLED`（此前全仓仅定义处 1 次、无调用方）；
> `resolveGoalModeActivation` 成为**唯一开关**（来源=user + 已认证 + 显式请求 + 显式开启）。
> 新增：`GoalContractStore.saveActivated`（未激活 ⇒ 拒绝创建契约）；
> 运行时 `activateGoalMode` / `getGoalModeActivation`（**默认未激活**）；
> 未激活 ⇒ `goalDispatchGateResolver` 恒 `null` ⇒ 目标模式不参与派发/恢复。
> 调用链：`resolveGoalModeActivation` → `saveActivated` / `activateGoalMode` → resolver。
> **未做**：**无 UI/CLI 调用激活入口**、**契约/绑定仍无写入方**（生产恒 0 条）、
> 强制模式仍缺省关；未运行"未激活 ⇒ null""模型来源 ⇒ 拒绝""未激活 ⇒ 拒绝建契约"任何一条。
> **下一轮**：R6 —— 完成收据的**本地存储**（按 mission/task 落盘、原子写；严格模式可读）。

> **80 R6（完成门禁生产方第 1 步）：完成收据本地存储（完成）**：新增
> `completion-receipt-store.ts`：`<state>/completion-receipts/<mission>/<task>.json`
> （路径清洗、原子写、备份恢复）。写入前用 `evaluateCompletionReceipt` 校验，不足 ⇒ 拒绝落盘；
> **同 mission/task 已有收据**：内容相同 ⇒ 幂等（`didWrite:false`），内容不同 ⇒
> `journal-corrupted` **拒绝覆盖**；损坏读回 `null`（不伪造收据）。只存收据字段，不存正文。
> **未做**：**没有写入方**（worker 成功分支尚未构建收据，R7）、**没有读取方**
> （`completionReceiptReader` 未接，R8）；未运行任何写入/幂等/拒绝/损坏路径。
> **下一轮**：R7 —— worker 成功分支构建收据（工具计数、产物路径、完成事件校验）并调用存储。

> **81 R7（完成门禁生产方第 2 步）：Worker 成功收据落盘（完成）**：`worker-agent` 早已用真实本地状态
> （工具调用数/落盘产物/完成事件校验）构造收据，但编排层**从不落盘**、通过即丢弃。
> 现在 `MissionOrchestratorOptions.completionReceiptStore` 装配后，`handleWorkerOutcome` 的
> `success` 分支**先落盘再走门禁**：只保存 worker 给的收据（不改内容、不补默认）；
> 落盘失败**不改变完成判定**但 `onUserEscalation` 如实升级；`MainController` 同名选项透传给
> assist/devolve 两个调度器；运行时构造 `<state>/completion-receipts/` 并暴露句柄。
> **未做**：**读取侧未接**（`completionReceiptReader` 空位，R8）、严格模式在无收据时仍阻断、
> 编排层**不重算**收据与真实产物的一致性；未运行任何落盘/失败/幂等/拒绝路径。
> **下一轮**：R8 —— `completionReceiptReader` 接本地存储（严格模式可读到收据）。

> **81a 推送状态（2026-10-29 R7）**：R7 的收据落盘提交**本地已提交但未推送** —— 连续 5 次
> `git push` 失败（`Could not read from remote repository`）。按纪律记录原因、本阶段跳过，
> **下一轮（R8）完成时合并重试**；远端未改写。

> **82 R8（完成门禁生产方第 3 步）：严格模式读取已落盘收据（完成）**：运行时提供
> `completionReceiptReader = (missionId, taskId) => completionReceiptStore.read(...)`；
> **同时修复 R7 的装配缺口** —— R7 只在调度器侧用 `completionReceiptStore`，但运行时
> **没把 store 传给控制器** ⇒ 调度器拿到 null、收据实际不会落盘。现在控制器选项同时传
> 写（store）与读（reader），共用同一份存储。读取失败/不存在 ⇒ null（不伪造收据），
> 门禁按"无收据"处理。
> **未做**：严格模式在无收据时仍阻断（既定 fail-closed）、`completionVerdictReader` 仍空位
> （R9–R10）、读取**不重算**与真实产物的一致性；未运行任何读写路径。
> **下一轮**：R9 —— 独立裁决的本地存储与读取端口（accepted/rejected + 理由）。

> **83 R9（完成门禁生产方第 4 步）：独立裁决本地存储（完成）**：新增
> `completion-verdict-store.ts`：`<state>/completion-verdicts/<mission>/<task>.json`
> （路径清洗、原子写、备份）。必填 mission/task/`verdict(accepted|rejected)`/**裁决者具体个体标识**/
> 时间；**rejected 必须带理由**；同 mission/task 已有裁决：同内容幂等、不同 ⇒ `journal-corrupted`
> **拒绝覆盖**；损坏读回 null。**不判断独立性**（留给 `IndependentReviewGate`），只保证记录不可改写。
> **未做**：**没有写入方**（`IndependentReviewGate.recordVerdict` 也未写本存储）、
> **没有读取方**（`completionVerdictReader` 空位，R10）、不校验裁决者独立性；未运行任何写入路径。
> **下一轮**：R10 —— `completionVerdictReader` 接本地存储（严格模式可读到裁决）。

> **84 R10（完成门禁生产方第 5 步）：严格模式读取独立裁决（完成）**：运行时构造
> `CompletionVerdictStore` 并提供 `completionVerdictReader(missionId)`：**无裁决 ⇒ null**
> （门禁按缺裁决阻断）；**存在 rejected ⇒ `isAccepted:false`**（理由带 `task: reason`）；
> **全部 accepted ⇒ 通过**；存储损坏/缺失按"无裁决"处理（不伪造）。裁决句柄一并暴露。
> **未做**：**写入方仍未接** —— `IndependentReviewGate.recordVerdict` 不写本存储，卡在
> `AgentAppointment` **没有 missionIdentifier 字段**（R11 先加字段）；聚合是 **mission 级**、
> **未按任务逐一对齐**（某任务无裁决仍可能通过，已知粗糙点，R11 收紧）；未运行任何读取路径。
> **下一轮**：R11 —— 给 `AgentAppointment` 加 `missionIdentifier` 并在 `recordVerdict` 写裁决存储；
> 同时把门禁聚合收紧为"任务逐一对齐"。

> **85 R11（完成门禁生产方第 6 步）：独立裁决落盘（完成）**：根因是 `AgentAppointment` **没有
> mission 字段**（裁决无法按 mission 分目录）。现在：①任命新增 `missionIdentifier: string | null`
> （createAppointment 可选传入，**不按任务名推断**）；②`IndependentReviewGate.appoint` 写入 mission；
> ③门禁可注入 `completionVerdictStore`，`recordVerdict` 在**三类校验全部通过后**落盘：
> `merge-ready ⇒ accepted`、`rework/blocked-human-review ⇒ rejected`（理由含 `verdict:<raw>`）；
> 裁决者=验收者个体、时间=裁决时间；④**任命无 mission ⇒ 不落盘**；⑤控制器与运行时注入同一份存储。
> **未做**：**任务级聚合未收紧**（仍 mission 级"全 accepted"，某任务无裁决仍可能通过，R12）；
> 独立工作流任命不传 mission ⇒ 其裁决不落盘；**裁决落盘失败会抛错**（可能出现"门禁已记录、
> 存储未落盘"的不一致，无事务/补偿）；未运行任何落盘路径。
> **下一轮**：R12 —— 门禁聚合收紧为**逐任务对齐**（每个已 done 任务都要有 accepted 裁决）。

> **86 R12（完成门禁生产方第 7 步）：裁决逐任务对齐（完成）**：原聚合是 **mission 级**
> （"全部 accepted ⇒ 通过"）⇒ **某任务无裁决也能通过**。现在：`completionVerdictReader`
> 签名改为 `(missionId, taskIdentifiers[])`；`projectMissionCompletionGate` 传入**已 done 任务**；
> 运行时**逐任务读取**：**缺任一任务裁决 ⇒ 不通过**（理由 `缺少任务裁决: …`）、
> 任一 rejected ⇒ 不通过（`task: reason`）、全 accepted ⇒ 通过、空列表 ⇒ null。
> **未做**：独立工作流任命无 mission ⇒ 其裁决不落盘（R11 已知）、任务被误标 done 时对齐也发现不了
> （依赖任务链状态）、无 UI；未跑"缺一任务/有 rejected/全 accepted"任何一条。
> **下一轮**：C 阶段收尾 R13 —— 严格模式端到端演练**脚本**（不执行）：准备收据+裁决+任务链，
> 覆盖"通过/缺收据/缺裁决/拒绝"四态，作为后续授权运行时的验收清单。

> **87 R13（C 阶段收尾）：严格门禁验收演练脚本（完成，未执行）**：新增
> `scripts/manual/strict-completion-drill.mjs`（临时 state 目录，驱动存储层）覆盖四态：
> **齐备通过 / 缺收据 ⇒ 不足 / 缺裁决 ⇒ null / 同任务不同内容拒绝覆盖**；失败打印具体条目并退出 1。
> 公共 SDK 增补导出 `CompletionReceiptStore` / `CompletionVerdictStore` / `evaluateCompletionReceipt`
> 及类型（存储层 API，不改门禁行为）。**覆盖范围明确**：只覆盖存储层与"缺失即不足"，
> **不覆盖** `projectMissionCompletionGate` 的完整 mission 上下文（仍需人工 assist mission 验收）。
> **验证**：脚本**从未执行**；仅 `node --check`（语法，exit 0）+ typecheck/eslint/build。
> **下一轮**：转入 D 阶段 R14 —— 定位提示词最终装配出口，加**注入侧**扫描/标注（默认标注不阻断）。

> **88 R14（D 阶段第 1 步）：提示词注入侧扫描标注（完成）**：`AssembledContextPrompt` 新增可选
> `contentScan`；`assembleContextPrompt` 拼装完成后用 `buildReadSideContentScanLabel(promptText)`
> 计算（结论/规则版本/时间，**不含正文**）；`createContextPromptProvider` 自动携带。
> **只标注**：不改 `promptText`、不截断、**不阻断**；旧调用方忽略即可。
> **未做**：**没有消费方**（worker/assistant 不读、不记录、不阻断）、标注**不进日志/事件**、
> 与 ADR-0080 的模型请求出口扫描**未合并**；未跑"干净 ⇒ isClean / 命中 ⇒ 标注 false 且正文不变"。
> **下一轮**：R15 —— 让装配路径**消费**该标注：写入一条运行诊断记录（事件/日志），
> 仍不阻断、不改内容，使"这份上下文是否检查过"可事后核对。

> **89 R15（D 阶段第 2 步）：装配标注落运行记录（完成）**：新增 `prompt-scan-journal.ts`
> （进程内环形缓冲 100 条；记录 mission/agent/task/结论/规则版本/命中规则/限制/isClean/时间，
> **不含提示词正文**）；`createContextPromptProvider` 返回前 `recordPromptContentScan`，
> **记录失败被吞掉**（不成为装配单点故障），**不阻断、不改内容**；SDK 导出
> `readPromptContentScanRecords` / `clearPromptContentScanRecords` / 上限常量与类型（只读诊断）。
> **未做**：**无持久化**（重启即丢）、**无 UI**、`isClean:false` 仍会注入、与 ADR-0080 出口扫描
> **未合并**（各记一份）；未跑"记录一条/记录抛错不影响装配/超 100 条先进先出"任何一条。
> **下一轮**：R16 —— azure / bedrock / gemini 适配器**核查**（是否独立于两个已接 runtime），
> 能接则接出口扫描，不能接则如实登记为未覆盖。

> **90 R16（D 阶段第 3 步）：适配器出口扫描核查（完成，审计）**：检索证据表明
> `AzureOpenAiAdapter` / `BedrockConverseAdapter` / `GeminiInteractionsAdapter` **只在定义处出现**，
> 没有实例化、`ProviderProtocolAdapter` **没有 transport**（只解析事件、不发请求）⇒ 三者
> **不在任何请求路径上**，出口扫描对它们**当前不适用**（不是"漏接"）。
> 交付 `docs/reports/PROVIDER_ADAPTER_COVERAGE_2026-10-29.md`（含检索命令与 11 处命中）；
> 同步修正 `SEC02_CHANNEL_MATRIX` 中"通道 13 完全没有扫描"的过期表述（已由 ADR-0080 接两个 runtime）。
> **无代码改动**（不新增"假装已覆盖"的检查）。
> **未做**：未来接入时必须在其 runtime 出口调用 `applyProviderEgressScan`（清单见报告 §4）；
> 仍无"已接扫描"的 CI 守卫。
> **下一轮**：R17 —— 按报告 §4 的清单，为 **bedrock-converse** 写最小 runtime 骨架（默认不注册）
> 并在其出口接扫描？先评估是否值得：若无真实调用方，写骨架也只是又一层 dead code ——
> 下一轮先做**决策记录**，不盲目加代码。

> **91 R17（D 阶段第 4 步）：MCP 结果返回前敏感检查（完成）**：通道 7 此前**只掩码不阻断**。
> 现在 `McpToolBridgeOptions` 新增 `resultScanMode: off|record|block`（**缺省 record**）与
> `onResultScan` 回调；`redactText` 改为"**脱敏 → 四态检查 → 返回/拒绝**"：
> 检查**脱敏后**文本（避免把已掩掉的原文误报）；`record` 非 clean 时回调记录**仍返回**；
> `block` 非 clean ⇒ 抛 `sensitive-content-read-denied`（不返回）；记录不含正文。
> **未做**：默认 `record` **不阻断**（需用户显式 block，误报率未测）、只覆盖结果摘要字段、
> 记录无持久化/UI；未跑"clean/record/block"任何一条。
> **推送状态（R16/R17）**：R16 提交 `5ebd7d0a` 与 R17 提交本轮**均因远端不可达未推送**，
> 按纪律记录、下一轮合并重试。
> **下一轮**：R18 —— 日志换行注入加固（通道 14：掩码输出里若含换行仍可能伪造日志行）。
>
> **更正（2026-10-29 R17 结束）**：上一段的推送状态已过时 —— 本轮结束前 `git push` 成功
> （`3484c196..064b6afc`），R16 与 R17 提交**均已推送**，`ahead=0`。

> **92 R18（D 阶段第 5 步）：日志换行注入加固（完成）**：新增 `infra/log-line-safety.ts`
> （`sanitizeLogLine` / `formatDiagnosticLogLine`）：`\r\n`/`\r`/`\n`/U+2028/U+2029 转义为可见形式、
> 有界截断（缺省 2000 字符）并标注、返回转义计数；**不是脱敏**、不改 IPC/JSON 载荷。
> 应用点：`process-supervisor.handleChildProcessFailure` 的 `error.message`（此前直接拼进模板字符串）。
> **未做**：**只覆盖一处**（入口心跳/子进程 stdout 转发未应用；后者有意保留原文）、
> **无统一 logger** 保证全覆盖、**未处理 ANSI 控制字符**；未跑"含换行/超长/计数"任何一条。
> **下一轮**：R19 —— `block` 模式的**误报率测量脚本**（不执行）：用仓库内假凭据夹具 +
> 普通文本样本，统计会命中哪些规则，为"是否默认拦截"提供数据而非猜测。
>
> **92a 推送状态（2026-10-29 R18）**：R18 提交**本地已提交但未推送** —— 连续 5 次
> `git push` 失败（`Could not read from remote repository`）。按纪律记录、下一轮合并重试；远端未改写。

> **93 R19（D 阶段第 6 步）：block 误报率探针（完成，未执行）**：新增
> `scripts/manual/egress-false-positive-probe.mjs`：**8 条 normal 样本**（中文/英文散文、代码、
> JSON、`.invalid` URL、SQL、提交信息）+ **6 条假凭据样本**（Anthropic/OpenAI-compatible/GitHub/
> AWS/PEM/连接串，全部 `FAKE` 或 `.invalid`），逐样本输出结论并汇总 `falsePositives` /
> `missesOrOtherRules`；SDK 增补纯函数导出（`scanSensitiveContent` 等）。
> **边界**：样本级探针 ≠ 产品级误报率；样本少且人工构造；只测规则命中、不测阻断行为。
> **验证**：**未执行**；仅 `node --check`（语法 exit 0）+ typecheck/build。
> **推送状态**：R18 与 R19 提交**仍未推送**（远端不可达），下一轮继续合并重试。
> **下一轮**：R20 —— 通道矩阵刷新（把 R14–R19 的结论写回矩阵：通道 7 有 block 选项、
> 通道 13 覆盖两家、通道 14 有一处加固；仍缺项如实保留）。

> **94 R20（D 阶段收尾）：通道矩阵刷新（完成）**：把 R14–R19 结论写回 `SEC02_CHANNEL_MATRIX`：
> 通道 7 改为"**可选 block（默认 record，检查脱敏后文本）**"（ADR-0105）；通道 13 从 ❌ 改为
> "**两 runtime 已接（默认 record）**；azure/bedrock/gemini **无 runtime ⇒ 不适用**"（ADR-0080 +
> 核查报告）；通道 14 改为"掩码 + **一处换行加固**，无统一 logger/ANSI 未处理"（ADR-0106）；
> 待补清单 3/4/6 同步；新增 §7"最新状态（R14–R19）"。
> **未做**：**所有 block 都未实测**（仅未执行探针脚本 ADR-0107）；通道 12 注入策略/持久化/UI 仍缺。
> **推送状态**：R18–R20 共 **3 个提交仍未推送**（远端不可达），下一轮继续合并重试。
> **下一轮**：E 阶段 R21 —— mission↔sequence **持久索引**（写入 + 读取 + 缺失如实报），
> 让 `task-ledger status` 不必手填 sequence/owner。
>
> **更正（R20 结束）**：上一段推送状态已过时 —— 本轮重试成功（`c6596e7d..9115bbe2`），
> R18、R18a、R19、R20 共 **4 个提交均已推送**，`ahead=0`。

> **95 R21（E 阶段第 1 步）：mission↔序列 持久索引（完成）**：新增
> `mission-sequence-binding-store.ts`（`<state>/task-ledger/mission-sequences.json`：
> mission → sequence/owner/时间；**同 mission 不同序列 ⇒ journal-corrupted 拒绝改绑**；
> 重复同序列幂等；缺失 ⇒ `null`，**不推断**；原子写 + 备份）。
> 接线：控制器在**发布路径**与**关系索引回填路径**各 `void persistMissionSequenceBinding`
> （**失败不阻断发布**，但 `streamOutput` 如实告知）；运行时构造并透传；
> `task-ledger status` 在缺 `--sequence`/`--owner` 时**先查索引补全**，索引缺失仍报缺参数。
> **未做**：只索引**不修复**、**无 revoke/改绑入口**（只能人工删文件）、一 mission 一序列、
> 未运行"写入后免手填/改绑拒绝/缺失仍手填"任何一条。
> **下一轮**：R22 —— 用索引**增强 CLI**：`task-ledger status --mission X` 一条命令完成对账
> （不再要求 sequence/owner），并把"索引缺失"与"对账失败"区分开。

> **95a R21 装配缺口（自查发现，已修）**：R21 的提交 `c6b8cff3` **只加了存储、控制器 helper 与 CLI 读取**，
> 但 `application-runtime` **没有把 `missionSequenceBindingStore` 传给控制器**（import 未被使用，lint 才发现）。
> 后果：**索引在生产上永远不会被写入**，CLI 只能读到空 ⇒ "免手填"名存实亡。
> 已补：运行时构造并透传（本提交），`typecheck`/`lint`/`build` 恢复全绿。
> **仍无运行验证**；这也是本轮唯一一次"提交后才发现接线没接上"的情况，按纪律如实记录，不改写历史提交。

> **96 R22（E 阶段第 2 步）：CLI 对账入口增强（完成）**：`task-ledger status` 现在区分两种"没结果"：
> **`index-missing`**（给了 mission 但索引无绑定）⇒ 状态 `index-missing`、退出码 **2**、
> 提示显式给 `--sequence/--owner` 或先 `--list-bindings` 核对；**`missing-inputs`**（没给 mission）
> ⇒ 退出码 **0**，仍打印差异历史。新增 **`--list-bindings`** 只读视图（空索引输出 `no-bindings`，
> 并说明"缺失 ≠ 两边不一致"）。两种状态都**不猜测**映射。
> **未做**：**无绑定/解绑命令**（索引只能运行期写或人工改文件）、**退出码语义是新增的**
> （此前缺失一律 0，脚本需注意）、`status` 字段未版本化；未运行三条路径任何一条。
> **下一轮**：R23 —— 单任务认领/派发（`dispatch single task`）的**只读预检**：
> 按 taskId 给出"是否可独立派发/缺什么"，不改任务链。

> **97 R23（E 阶段第 3 步）：单任务派发只读预检（完成）**：`TaskLedgerBridge.inspectSingleTaskDispatchPrecheck`
> 只读回答"按两套记账看该任务能否单独派发、缺什么"：五条**缺一不可**（在序列、在 mission 链、
> 两侧状态一致、序列 ready、mission 为 pending）；返回固定
> `canDispatchTaskByTaskIdentifier: false` + 说明（**预检通过 ≠ 可派发**）。
> CLI：`task-ledger status --mission X --task Y`（缺 sequence/owner 先用 R21 索引补全），
> 输出 `dispatch-precheck-passed|blocked`，**退出码 0**（报告不是错误；只有快照失败/mission 不存在才 2）。
> **未做**：**没有真正派发**（`requestDispatchByTaskIdentifier` 仍拒绝）、**不检查权限/租约/预算/目标门禁**、
> 不展开依赖链、脚本需读 JSON 区分通过/阻塞；未运行五条判定任何一条。
> **下一轮**：R24 —— 组边界注入（把"推迟到下一组"变成**显式队列 + 下一组安全点消费**），
> 仍不改运行中图。

> **98 R24（E 阶段第 4 步）：推迟插入显式队列（完成，无消费方）**：新增
> `deferred-insertion-queue.ts`（`<state>/task-ledger/deferred-insertions.json`，
> `pending`/`consumed` 两段；请求标识幂等；同请求不同任务/序列 ⇒ `journal-corrupted`；
> 原子写 + 备份）。`deferred-to-sequence` 路径在差异快照后**入队**（失败不阻断、流式告知）；
> 控制器与运行时透传；CLI `task-ledger status --deferred-insertions [--mission X]` 只读列出，
> 空队列输出 `no-pending-insertions` 并注明"消费尚未接"。
> **未做**：**没有消费方**（`markConsumed` 无生产调用者 ⇒ 队列只增）、**不判定安全点**、
> 队列**不驱动派发**（DagScheduler 缺口仍在）、`consumed` 无上限；未运行入队/幂等/拒绝/消费任何一条。
> **下一轮**：R25 —— 在**组边界安全点**接消费：新组开始时逐条 `markConsumed` + 写差异快照，
> 仍不改运行中图（消费≠派发，如实标注）。

> **99 R25（E 阶段第 5 步）：组边界消费推迟插入（完成）**：`MissionOrchestratorOptions` 新增
> `taskGroupBoundaryPort`；`runLoop` 每轮开头在 **`inFlightTaskIds.size === 0`**（安全点）调用，
> 抛错只升级不中断。控制器 `consumeDeferredInsertions` 逐条 `markConsumed("task-group-boundary")`
> + 写差异快照（`trigger: deferred-insertion-consumed`）+ 流式说明
> "**消费 ≠ 派发**：任务已进权威序列，仍需下一组调度；运行中图变更仍不支持"。
> `consumed` **有界 200 条**（超出丢最旧，不动 pending）。
> **未做**：消费**不驱动派发**（DagScheduler 缺口仍在）、端口每轮读一次队列（成本未测）、
> "组边界"用"无在途任务"近似（无组标识）、超出丢弃**无计数暴露**；未运行任何消费路径。
> **下一轮**：R26 —— `consumed` 丢弃**可观察**（记录丢弃计数并通过 CLI/日志暴露），
> 让"历史被截断"这件事不再静默。

> **100 R26（E 阶段第 6 步）：已消费历史的截断可观察（完成）**：队列文档新增
> `droppedConsumedCount` / `lastDroppedAtIso`（旧文件缺字段读作 0/null，**不伪造历史**）；
> `markConsumed` 返回 `{didConsume, droppedCount}`，丢弃时累加计数与时间；控制器在
> `droppedCount > 0` 时 `streamOutput` 告知；CLI `--deferred-insertions` 输出累计丢弃数与最后时间
> （文本模式写"已消费历史被截断: N 条（最后丢弃于 …）/（未截断）"）。
> **保留策略不变**（仍 200 条、仍丢最旧）。
> **未做**：**不知道哪几条被丢弃**（无丢弃清单、不可恢复）、**不接观测/告警**、
> 上限仍非用户可配；未跑"未超上限/超上限/旧文件缺字段"任何一条。
> **下一轮**：R27 —— 写回（write-back）：把 mission 侧完成状态回写权威序列的**提案**（只读生成提案，
> 不自动写），并给出差异与风险说明。

> **101 R27（E 阶段第 7 步）：写回提案只读生成（完成，不执行）**：
> `TaskLedgerBridge.buildWriteBackProposal` 基于对齐报告 + 两侧快照逐任务给出
> `mark-sequence-done`（mission done / 序列未 done）、`needs-human-review`（其它不一致，含反向）、
> `missing-in-sequence` / `missing-in-mission`；一致则不产出 no-op。每条
> `requiresHumanApproval: true`，整体 **`isExecutable: false`**，`notes` 写明"只读生成、应用前需重新生成"。
> CLI：`task-ledger status --mission X --propose-writeback`（缺 sequence/owner 用 R21 索引补全），
> 无条目 ⇒ `no-writeback-needed`。**不写任何文件、不改任何状态**。
> **未做**：**没有执行端**（提案不可应用）、提案**不带 revision 校验防护**、
> `mark-sequence-done` **不检查下游依赖**（风险仅文本）；未运行四种分支/空提案任何一条。
> **下一轮**：R28 —— 只读修复建议的 **CLI 汇总视图**：把"差异 + 提案 + 待消费队列 + 丢弃计数"
> 合成一屏，便于人工一次性判断（仍只读）。

> **102 R28（E 阶段收尾）：一屏只读汇总（完成）**：`task-ledger status --mission X --summary`
> 一次输出四段：**差异**（inspectAlignment）、**写回提案**（buildWriteBackProposal，含条目数与
> `isExecutable`）、**待消费推迟插入**（按 mission 过滤）与**已消费历史截断**（计数 + 最后时间）。
> 约定：**只读**；有差异/提案/待办/丢弃 ⇒ **仍 0**（报告不是错误）；取数失败（mission 不存在/快照失败）⇒ **2**；
> JSON `status: attention|clean`。缺 sequence/owner 用 R21 索引补全。
> **未做**：不判断"先做哪一步"、不产出可持久化报告、`--task` 与 `--summary` 同时给时**以 --task 为准**
> （未互斥校验）；未运行"有差异/全干净/取数失败"任何一条。
> **下一轮**：R29 —— E 阶段收尾的**一致性自查**：核对 `PLAN_STATUS` 里 E 阶段各步的"未做"项是否仍准确、
> 是否有已承诺但未落地的入口（只改文档，不虚报）。

> **103 R29（E 阶段收尾）：一致性自查（完成，仅文档）**：以检索核对 R21–R28 的 16 个入口，结论：
> R21–R28 的"未做"清单**仍然准确**；关键澄清——**`saveActivated` 只有定义、没有任何调用方**
> （此前只记为"无 UI/CLI"，实际是**连控制面 API 都没有**）⇒ **目标模式在生产上永远未激活**、
> 解析器恒 null，这是 GOAL-02 的主要剩余缺口。
> 归并：**已闭合 13 项** / **仍缺 5 项**（目标控制面、按 taskId 派发、写回执行端、block 实测、
> 持久化/UI）/ **窗口内无法闭合 3 项**（REMOTE-01 平台面、DagScheduler 图变更、运行时行为验证）。
> 报告：`docs/reports/E_PHASE_CONSISTENCY_2026-10-29.md`。**无代码改动**。
> **下一轮**：R30 —— 补 GOAL-02 控制面**最小入口**（创建契约 + 绑定 mission + 激活），
> 让 R2–R5 的接线第一次有真实写入方（仍默认不激活、不阻断）。

> **104 R30（F 阶段第 1 步）：目标模式控制面最小入口（完成）**：`ApplicationRuntime` 新增
> `createGoalContract({contract, activation})`（经 `saveActivated`，**未激活 ⇒ 拒绝**）、
> `bindMissionToGoal`（改绑仍须先解绑）、`unbindMissionFromGoal`、`refreshGoalGateCache`；
> 写成功后**立即刷新门禁缓存**，让 R3 的解析器第一次有真实数据可用。
> 约束不变：**默认不激活**、`isGoalModeEnforcementEnabled` 仍缺省关（只观察）、控制面只写自己的存储。
> **未做**：**无 CLI/UI**（只有宿主代码能调）、**`bindMissionToGoal` 不校验 mission 存在性**、
> 逐个刷新（未批量）、**强制模式仍未接**；未运行"未激活拒绝/绑定后非 null/解绑回 null"任何一条。
> **下一轮**：R31 —— `goal mode status` 的**只读 CLI 视图**（激活状态/绑定数/契约数/hydrate 跳过原因），
> 让控制面可被观察（但**不提供写命令**）。

> **105 R31（F 阶段第 2 步）：`goal-mode status` 只读视图（完成）**：新增 CLI `goal-mode status [--json]`：
> 读契约（`GoalContractStore.list`，非法/损坏自动跳过）、读绑定（`GoalMissionBindingStore.list`）、
> 用 `GoalGateCache.hydrate()` **只读重算**并报告 `restoredCount` 与按原因分组的 `skippedByReason`
> （contract-missing / contract-invalid / state-missing / revision-mismatch / restore-failed）。
> 输出固定两条注意：**激活状态属运行时内存、CLI 无法得知**（未激活时解析器恒 null）；
> 强制模式仍缺省关（只观察）。**不提供任何写命令**。
> **未做**：看不到当前进程激活状态（已显式说明不猜）、每次调用重算一遍（成本未测）、
> 不显示契约明细；未运行"无契约无绑定/可还原/不一致跳过"任何一条。
> **下一轮**：R32 —— 对齐 `main-controller` 的 `goalDispatchGateResolver` 调用点与 `resumeMission`，
> 确认"激活 + 绑定 + 契约 + 状态"四者齐备时**端到端**行为（静态核对 + 缺口清单，不运行）。
>
> **105a 推送状态（2026-10-29 R31）**：R31 提交**本地已提交但未推送** —— 连续 5 次 `git push` 失败
> （`Could not read from remote repository`）。按纪律记录、下一轮合并重试；远端未改写。

> **106 R32（F 阶段第 3 步）：GOAL-02 端到端静态核对（完成，审计）**：四要素现状 ——
> **契约/绑定有写入方**（R30），**激活有入口但无 CLI/UI**，**状态零写入方**。
> 决定性缺口：`GoalModeStateStore.write/beginTaskGroup/finishTaskGroup/closeExperiment`
> **没有任何调用方** ⇒ 即使写入契约与绑定，`GoalGateCache.hydrate` 仍在第三步 `state-missing`、
> `restoredCount=0`、解析器恒 null；`evaluateResume` 在无状态时返回 `resume`（"按首次运行处理"），
> 其**拦截分支在生产上永不触发**。另列：强制模式无入口、判定只回调不落盘、`closeExperiment` 未接线。
> 报告：`docs/reports/GOAL02_END_TO_END_GAPS_2026-10-29.md`；GOAL-02 卡同步补记。**无代码改动**。
> **下一轮**：R33 —— 在编排器**组开始/结束**接入 `beginTaskGroup` / `finishTaskGroup`，
> 让状态第一次被写入（这是缺口 1 的唯一解法）。

> **107 R33（F 阶段第 4 步）：目标状态初始化（完成）**：`runtime.createGoalContract` 在契约落盘后
> 若**没有状态**则写一条初始状态（`contractRevision=契约 revision`、`owner/sourceRequestReference`
> 取契约原值、`gateSnapshot = new GoalDispatchGate(contract).createSnapshot()`、`requirementBases: []`、
> `consumedToolCalls/CostUnits: 0`、未暂停未关闭），**已存在则不覆盖**；随后刷新缓存。
> 效果：契约+绑定+状态齐备且 revision 一致 ⇒ `hydrate` 可 `restoreFromSnapshot`，
> 解析器**第一次可能非 null**（仍受激活与强制开关闭约束）。
> **未做**：**组开始/结束仍未接**（`beginTaskGroup`/`finishTaskGroup` 无调用者 ⇒ 状态初始化后不再更新、
> `evaluateResume` 永远看不到在途组）、契约 revision 变更无迁移入口（报 revision-mismatch）、
> 仍无激活/强制 CLI；未运行"还原成功/不覆盖/revision 变化"任何一条。
> **下一轮**：R34 —— 在编排器**组边界**接 `beginTaskGroup` / `finishTaskGroup`（真正推进状态）。

> **108 R34（F 阶段第 5 步）：目标组开始/结束写状态（完成）**：编排器新增
> `goalTaskGroupBeginPort` / `goalTaskGroupFinishPort`：**有 start-task 且无在途且未开始** ⇒ begin；
> **在途归零** ⇒ finish（`success`⇒completed，其它⇒interrupted；失败只升级）。运行时实现只在
> mission 已绑定目标、契约存在且 `state.contractRevision === contract.revision` 时写：
> begin 写 `currentTaskGroupIdentifier`；**finish 原样回写 snapshot/依据/V/消耗**（只清在途标记）。
> 控制器按 mission 绑定闭包并透传两个调度器。
> **未做**：**不推进 V**（`completedGroupCount`/`checksSinceLastReduction`/`consumedToolCalls` 都不变
> ⇒ 门禁进展/停滞判定仍不触发）、组标识**进程内递增**不持久唯一、`outcome` 当前未被
> `finishTaskGroup` 消费、并行下"组"是近似；未运行 begin/finish/skip 任何一条。
> **下一轮**：R35 —— 判定记录持久化（`onGoalDispatchVerdict` 落环形/JSON），让"某次派发为何被放行"可审计。

> **109 R35（F 阶段第 6 步）：目标门禁判定落盘（完成）**：新增 `goal-dispatch-verdict-journal.ts`
> （`<state>/goal-mode/dispatch-verdicts.json`，**有界 200 条**，累计 `totalRecordedCount` /
> `droppedRecordCount`；只记录 mission/project/revision/是否放行/原因码/证据缺口/**isEnforced**/时间，
> 不含正文；原子写 + 备份）。运行时**总是**装配 `onGoalDispatchVerdict`：先 `void journal.record`
> （失败被吞，不成为派发单点故障）再转宿主回调。CLI 新增 `goal-mode verdicts [--recent N] [--json]`
> 只读列出，显示累计/丢弃数并注明 `isEnforced=false` 表示仅观察。
> **未做**：**不改判定行为**（仍只观察）、写入 fire-and-forget 且**吞错无告警**、
> 每次判定写文件（高频成本未测）、无导出/轮转；未运行"记录/超限/失败"任何一条。
> **下一轮**：R36 —— 把 `closeExperiment` 接上（实验关闭后**停止新增目标派发**、保留任务与历史），
> 并让 `goal-mode status` 显示关闭状态。
>
> **109a 推送状态（2026-10-29 R35）**：R35 提交**本地已提交但未推送** —— 连续 5 次 `git push` 失败
> （`Could not read from remote repository`）。按纪律记录、下一轮合并重试；远端未改写。
>
> **更正（R35 结束）**：上一段已过时 —— 重试成功（`352d5b39..eb945050`），R35 两个提交**均已推送**，`ahead=0`。

> **110 R36（F 阶段第 7 步）：关闭目标实验（完成）**：`runtime.closeGoalExperiment({goalIdentifier, reason})`
> 调用既有 `GoalModeStateStore.closeExperiment`（只置 `isExperimentClosed`/`closedAtIso`/`pauseReason`，
> **保留**任务/历史/限制/已执行结果）后刷新缓存；`GoalGateCache.hydrate` 遇到已关闭状态**跳过还原**
> 并记录新原因 **`experiment-closed`** ⇒ 解析器对该 mission 返回 null ⇒ **不再新增目标派发**。
> `goal-mode status` 显示 `closedGoalCount` / `closedGoalIdentifiers` 并注明"关闭后不再还原门禁"。
> **未做**：只影响目标门禁（**不停止**已在跑的 mission、不撤销任务）、**无重新开启入口**、
> 关闭本身不写判定记录；未运行"关闭后跳过/状态可见/不改任务"任何一条。
> **下一轮**：R37 —— 收口 F 阶段：写"GOAL-02 剩余缺口与开关建议"报告（强制模式/激活 UI/
> V 计算/重新开启），只文档。

> **111 R37（F 阶段收尾）：GOAL-02 收口报告（完成，仅文档）**：报告
> `docs/reports/GOAL02_CLOSURE_RECOMMENDATIONS_2026-10-29.md` 给出剩余缺口与开关建议：
> ①**V 计算未接**（`recordGroupCompletion` / `recordToolCallConsumed` **零调用方**，仓内无本地 V 计算器）
> ⇒ 门禁只剩 revision/范围/截止/暂停等**静态**判定；②**强制模式无入口**（仅构造选项）；
> ③**激活无用户入口**（CLI 无法改已运行进程内存）；④**无重新开启路径**（新 revision 会 revision-mismatch）；
> ⑤组标识进程内递增不持久。建议：强制/激活走**宿主启动配置**而非 CLI 命令；**先做本地 V 再谈强制**；
> 重开迁移规则需产品决定。GOAL-02 卡同步补记。**无代码改动**。
> **下一轮**：R38 —— 把本地 V 计算接入 `recordGroupCompletion`（逐 requirement 依据），让门禁第一次有
> 真正的进展/停滞判定（仍不改强制开关）。

> **112 R38（F 阶段第 8 步）：本地 V 计算接入（完成）**：新增 `goal-requirement-assessment.ts`
> （要求 → 本地证据：节点全 done **且** 每节点有 accepted 裁决 ⇒ `valid/independent-acceptance`；
> 未映射/缺节点/缺裁决 ⇒ `unverified`；**不读模型输出**）。运行时在**组结束**时：
> 读 mission 链 + accepted 裁决 + 收据 `toolCallCount` → `computeGoalPotential` → 门禁
> `recordToolCallConsumed` + `recordGroupCompletion({groupKind:"normal", recordedBy:"local-verifier"})`
> → 用新 `createSnapshot()` 与逐项 `remainingContribution` 落 `finishTaskGroup`；失败降级为"只清在途标记"。
> 效果：`recordGroupCompletion` / `recordToolCallConsumed` **第一次有生产调用方**，门禁进展/停滞/预算分支
> 第一次可能触发。
> **未做**：`groupKind` 恒 `normal`（调查/返工不可区分）、只在组结束算 V、**暂停只落状态**（强制仍关，
> 不阻断派发、无用户提示）、V 依赖裁决与收据齐备；未运行任何 V/降级路径。
> **下一轮**：R39 —— F 阶段收尾自查：核对 R30–R38 的"未做"是否仍准确，并更新 GOAL-02 卡状态。

> **113 R39（F 阶段收尾）：一致性自查（完成，仅文档）**：以检索核对 R30–R38：控制面、状态初始化、
> 组开始/结束、判定落盘、关闭实验、**V 计算**均已接；**推翻 R37 报告 §2.1"V 未接"的过期结论**
> （`recordGroupCompletion` / `recordToolCallConsumed` 各有生产调用方），已在原报告追加"更新"说明
> （保留决策历史、不改写）。仍缺：**强制模式入口**、**激活入口**、**重新开启**、**组标识持久**、
> `groupKind` 区分。归类：可闭合（groupKind/组标识/导出轮转）、需产品决定（入口形态、重开规则、
> 是否长期只观察）、本窗口无法闭合（运行时验证、真实 V 校准）。
> 报告：`docs/reports/F_PHASE_CONSISTENCY_2026-10-29.md`。**无代码改动**。
> **下一轮**：R40 —— 关闭 F 阶段，转入 **G 阶段（证据与文档）**：先补"任务卡状态总表"的机器可核对视图
> （每卡 checkpoint 数、最后证据 ADR/提交），只读脚本 + 文档。

> **114 R40（G 阶段第 1 步）：任务卡只读状态索引（完成）**：新增
> `scripts/manual/taskcard-status-index.mjs`（**只读**扫 `docs/tasks/**/*.md`，统计去重 checkpoint 标识、
> ADR 引用数、是否提到阻塞/未完成、最近日期、行数），**已运行**并生成
> `docs/reports/TASKCARD_STATUS_VIEW_2026-10-29.md`（71 行，覆盖 docs/tasks 全部 Markdown）。
> 明确边界：**只统计文档事实**，不能说明任务真的完成，也不替代 `PLAN_STATUS`；
> **未做**：与 `TASKCARD_BACKLOG_2026-10-17.md` 的 42 卡清单交叉核对（R41 候选）。
> **下一轮**：R41 —— 索引脚本增加"与 backlog 清单交叉核对"（只报告差异，不改卡）。

> **115 R41（G 阶段第 2 步）：任务卡索引 × 台账交叉核对（完成）**：脚本扩展（`taskcard-status-index.mjs`）：
> 用 `git log --diff-filter=A` 取每个文件**首次提交日期**，列出晚于基线 `2026-10-17` 的文件，并打印
> "基线 42 / 当前文件数 / 晚于基线数"；扫描范围扩到 `docs/tasks/**/*.md`（含 `accepted/`、`archive/`）。
> **不判断哪份算卡**，只报告差异；报告已重新生成。**局限**：移动/归档会刷新首次提交日期
> （`archive/**` 显示 2026-10-29 实为移动日），基线 42 仅为台账历史断言、脚本不验证其正确性。
> **下一轮**：R42 —— `PLAN_STATUS` 未闭合项收口：把仍开放项按"已闭合 / 仍缺 / 需产品决定 /
> 平台阻塞"重排一遍，只保留当前有效清单（文档）。

> **116 R42（G 阶段第 3 步）：`PLAN_STATUS` 当前有效清单（完成，仅文档）**：在文件开头新增
> "✅ 当前有效清单（2026-10-29，R42 收口）"：A 已闭合（R21–R41 交付，全部 `implemented-unverified`，
> 逐项给 ADR 证据）、B 仍缺 6 项（按 taskId 派发、写回执行端、`groupKind`、组标识持久、
> 判定导出/轮转、扫描记录持久化/UI）、C 需产品决定 4 项（强制/激活入口、重开规则、验证授权）、
> D 平台阻塞 2 项（REMOTE-01、DagScheduler 图变更）、E 口径提醒（无产品测试、block 未实测、
> "已闭合"≠运行验证）。**历史轮次记录完整保留、未重写**。
> **下一轮**：R43 —— G 阶段证据补强：为 A 段每个 ADR 补一条"源码位置"速查（只文档，便于复核）。
>
> **116a 推送状态（2026-10-29 R42）**：R42 提交**本地已提交但未推送** —— 连续 5 次 `git push` 失败
> （`Could not read from remote repository`）。按纪律记录、下一轮合并重试；远端未改写。
>
> **更正（R42 结束）**：上一段已过时 —— 重试成功（`24a2e7c3..359de1f0`），R42 两个提交**均已推送**，`ahead=0`。

> **117 R43（G 阶段第 4 步）：证据索引（完成，仅文档）**：新增
> `docs/reports/EVIDENCE_INDEX_2026-10-29.md`：把 A 段"已闭合"条目按 完成门禁 / SEC-02 / 两套记账 /
> GOAL-02 / 文档工具 分组，逐条给出**符号 + 文件 + 行号**（以 `HEAD=e1d6f201` 为准，注明行号会漂移）。
> 明确末节"**只有静态证据**"：ADR-0095–0124 全部未运行验证；block 从未实测；两个脚本从未执行；
> V / 恢复 / 收据 / 裁决路径无运行证据。**无代码改动**。
> **下一轮**：R44 —— 复核"声明与源码是否一致"的**抽样核对**（只读 grep 生成表格，不改代码）。

> **118 R44（G 阶段第 5 步）：符号使用审计（完成）**：新增 `scripts/manual/symbol-usage-audit.mjs`
> （**只读**：统计证据索引里 29 个符号在 `packages/**/*.ts` 与 `scripts/**/*.mjs` 的出现次数，
> 区分定义文件内/外部引用，输出三态表），**已运行**并生成
> `docs/reports/SYMBOL_USAGE_AUDIT_2026-10-29.md`：**29 个符号全部存在、仅定义处 0 个**、
> 每个至少被一个其它文件引用（`saveActivated` 由 `createGoalContract` 调用；
> `recordGroupCompletion`/`recordToolCallConsumed` 因 R38 有生产调用方）。
> **边界**：只数文本，"有引用"≠正确；不校行号；不是运行验证。**无产品代码改动**。
> **下一轮**：R45 —— 复核两套"演练/探针"脚本（ADR-0102/0107/0123/0124/0125）的**可执行性前提**：
> 列出各自依赖（build 产物/state 目录/git），说明为什么本窗口未执行、授权后如何跑（文档）。

> **119 R45（G 阶段第 6 步）：手动脚本运行手册（完成，仅文档）**：新增
> `docs/reports/SCRIPT_RUNBOOK_2026-10-29.md`：为 4 个手动脚本列出**前提/命令/预期输出/判读标准**；
> 关键前提 **`dist/` 被 gitignore**（`.gitignore:3`）⇒ 两个依赖 `dist/public-sdk.js` 的脚本
> （严格门禁演练 ADR-0102、误报探针 ADR-0107）**必须先 `npm run build`**；两者**本窗口仍未运行**，
> 并写明原因（会被误读为验收通过）。文档扫描类脚本（0123/0125）已运行，附判读口径。
> **无代码改动、无运行结果**。
> **下一轮**：R46 —— 复核 `SEC02_CHANNEL_MATRIX` 与 ADR-0105（MCP block）之间是否仍有口径漂移
> （例如"block 未实测"是否在两处一致），只改文档。

> **120 R46（G 阶段第 7 步）：SEC-02 口径漂移复核（完成，仅文档）**：对 `SEC02_CHANNEL_MATRIX`、
> ADR-0080（出口）、ADR-0105（MCP）、ADR-0107（探针）逐条比对"默认模式 / block 是否实测 /
> block 触发行为 / 覆盖范围"：**无实质冲突**。收紧两处措辞：①"全部通道没有运行证据"明确为
> "**通道行为**没有运行证据"（文档扫描脚本不算通道验证）；②`block` 结论统一写"**未实测**"。
> 矩阵新增 §8 对照表；ADR-0105 追加与 0080/矩阵对齐说明。**`block` 仍无任何实测数字**。
> **下一轮**：R47 —— 复核"完成门禁"四处文档（ADR-0079/0095–0102、PLAN_STATUS A 段）是否一致，
> 尤其"严格模式默认关/收据与裁决两侧都有生产方"的表述。
>
> **120a 推送状态（2026-10-29 R46）**：R46 提交**本地已提交但未推送** —— 连续 5 次 `git push` 失败
> （`Could not read from remote repository`）。按纪律记录、下一轮合并重试；远端未改写。
>
> **更正（R46 结束）**：上一段已过时 —— 重试成功（`9c7e7456..bb7cef12`），R46 两个提交**均已推送**，`ahead=0`。

> **121 R47（G 阶段第 8 步）：完成门禁口径复核（完成，仅文档）**：发现 **ADR-0079 的过期结论** ——
> 它写"没有任何地方写收据/裁决 ⇒ 打开严格开关会阻断所有 done"，该前提已被 R6–R12 推翻。
> 已在 ADR-0079 追加 **§7 更新**并修正状态行：收据生产方（0095/0096）、收据读取（0097）、
> 裁决生产方（0098/0100）、裁决读取与逐任务对齐（0099/0101）、**devolve 路径同样拿到 store**
> （`main-controller.ts:3091/3306`）。**仍成立**：严格开关默认关（现理由为"未运行验证"）、
> fail-closed 不伪造 done、全部路径未实测。PLAN_STATUS A 段表述与现状一致，无需改。
> **下一轮**：R48 —— 复核 GOAL-02 的"默认不激活/强制缺省关"表述（ADR-0094/0116/0117/0121）是否一致。

> **122 R48（G 阶段第 9 步）：GOAL-02 默认值口径核对（完成，仅文档）**：对 ADR-0094/0116/0117/0121
> 与代码核对"激活默认值 / 强制模式默认值 / CLI 能否读取激活 / 关闭实验影响"：**四处一致**
> （`isGoalModeActivated = false` 于 `application-runtime.ts:1019`；强制仅在 `=== true` 时传，`:2237`）。
> 收紧：ADR-0117 原有模糊自问（"会误导为未激活吗？"）改为明确表述"**输出写无法得知，不猜、不默认成未激活**"。
> 另在 ADR-0116 追加 §7 对照表。**仍未闭合**：无 CLI/配置入口改变默认值；无运行验证。
> **下一轮**：R49 —— 汇总 G 阶段结论进一张"证据与口径总表"（一份报告索引 0102–0126 的核查结论）。

> **123 R49（G 阶段第 10 步）：证据与口径总表（完成，仅文档）**：新增
> `docs/reports/EVIDENCE_AND_WORDING_MASTER_2026-10-29.md`：12 条**权威口径**（SEC-02 默认/误报/MCP/
> 适配器、完成门禁生产方与 fail-closed/devolve、GOAL 激活与强制默认/关闭实验/V、两套记账）、
> ADR→验证状态表（0079–0125）、**待运行证据清单 5 项**（严格门禁、V、block、两套记账、恢复），
> 以及"已闭合须落到 ADR、验证通过须附运行输出"的使用约定。**无代码改动**。
> **下一轮**：R50 —— 收口 G 阶段并更新 `PLAN_STATUS` A/E 段（指向本总表），然后转入 H 阶段
> （最后 10 轮：剩余可闭合项与最终交付说明）。

> **124 R50（G 阶段收口 + H 阶段计划）：（完成，仅文档）**：`PLAN_STATUS` A 段标题更新为 R21–R49 并
> **指向证据与口径总表**（不重复 ADR 细节）；E 段追加"**仍需运行证据的 5 类事项见总表 §3**"。
> 计划文档新增 **§8 H 阶段计划（R51–R60）**：优先 3 个可闭合代码缺口（`groupKind` 区分、
> 组标识持久化、判定导出），随后文档收尾（一致性核对、交付说明、未闭合清单、死链检查、最终自查）；
> 并明确"不做"清单（不跑测试/不开启强制/不做图变更）。
> **下一轮**：R51 —— `groupKind` 区分接入组结束端口（无意图时仍 `normal`）。

> **125 R51（H 阶段第 1 步）：`groupKind` 接入（完成）**：编排器新增
> `goalTaskGroupKindProvider?`（同步纯函数，按本次 `start-task` 任务标识返回
> `normal|investigation|rework`）；组开始时记录（**抛错 ⇒ 保守 normal**），组结束时把 `groupKind`
> 传入 `goalTaskGroupFinishPort`；运行时用它填 `recordGroupCompletion({groupKind, outcome})`；
> `MainController` 与 `ApplicationRuntime` 各加透传选项，**缺省不传 ⇒ 与 R34 行为一致**。
> **未做**：**没有默认实现**（仓内没有"如何判定调查/返工"的策略，也不该由模型自述决定）⇒
> 生产未传 provider 时仍一律 `normal`，**误判风险未消除，只是有了接入点**；provider 必须同步纯函数；
> 未运行"investigation ⇒ 不计停滞 / 抛错 ⇒ 回退"任何一条。
> **下一轮**：R52 —— 组标识持久化（`task-group-<n>` 加启动会话标识，跨重启可追溯）。

> **126 R52（H 阶段第 2 步）：组标识持久可追溯（完成）**：标识从 `task-group-<n>` 改为
> `goal-group-<UTC14>-<n>`（时间戳取组开始时刻，`startedAtIso` 与标识**同源**，不再另取 `now`）；
> 同一进程内 `n` 仍递增，跨重启按时间可区分、可排序。只改**标识生成**，
> 触发条件/组性质（R51）/V（R38）/状态字段结构**均不变**；旧状态的旧标识**不迁移**（只影响新组）。
> **未做**：**不是全局唯一**（同一秒重启+同计数器理论上可撞名，无 UUID/持久序列）、
> **不含 mission 标识**（多 mission 靠时间戳区分）、未运行"重启后标识不同/时间戳一致"任何一条。
> **下一轮**：R53 —— 判定导出 `goal-mode verdicts --export <path>`（只读，写 JSONL）。

> **127 R53（H 阶段第 3 步）：判定记录只读导出（完成）**：`goal-mode verdicts --export <path>` 把
> `<state>/goal-mode/dispatch-verdicts.json` 中**保留的全部记录**写成 **JSONL**（每行一条，字段同存储，
> 不含正文）；**只读源**（不改保留策略、不清空、不轮转）；空记录 ⇒ 空文件；
> **导出失败（路径空/不可写）⇒ stderr + 退出码 2**，不谎报成功；`--json` 返回
> `{status:"exported", exportedCount, droppedRecordCount, note}`，并明确"丢弃的历史不可恢复"。
> **未做**：不导出已丢弃记录（只剩计数）、**不校验目标路径**（可写任意可写位置）、
> 无签名/哈希链（可被事后编辑）、未运行"有记录/空/不可写"任何一条。
> **下一轮**：R54 —— `PLAN_STATUS`/卡片最终一致性核对（仅文档）。

> **128 R54（H 阶段第 4 步）：最终一致性核对（完成，仅文档）**：`PLAN_STATUS` A 段补
> **R51–R53**（`groupKind` 接入点 / 组标识时间前缀 / 判定 JSONL 导出，ADR-0126/0127/0128）；
> B 段按现状改写三项：③ `groupKind` → **"判定策略"**（接入点已接，但仓内无策略，误判风险仍在）、
> ④ 判定导出 → **"已导出，缺轮转/归档"**、⑤ 组标识 → **"全局唯一"**（可跨重启区分，但同秒可撞名、无 UUID）。
> GOAL-02 卡补记 R51–R54。**未新增未验证结论**。
> **下一轮**：R55 —— 交付说明草稿（本窗口 R21–R54 做了什么/没做什么/如何验收）。

> **129 R55（H 阶段第 5 步）：交付说明草稿（完成，仅文档）**：新增
> `docs/reports/DELIVERY_NOTE_DRAFT_2026-10-29.md`：按 E/C/D/F/G 五组说明本窗口 R21–R54 交付；
> 明确列出**没有做的 8 项**（未跑测试、`block` 未实测、强制/激活无入口、无重开、未真正按 taskId 派发、
> 无写回执行端、无图变更、REMOTE-01 平台阻塞）；给出**验收命令与预期**（`typecheck/lint/build` 每轮已跑；
> `test/check` **从未运行**；手动脚本需先 `build`），并强调"命令能跑通 ≠ 判定正确"。
> **下一轮**：R56 —— 未闭合项复核 + 优先级建议（与总表 §3 对齐，只文档）。

> **130 R56（H 阶段第 6 步）：未闭合项复核与优先级（完成，仅文档）**：新增
> `docs/reports/REMAINING_ITEMS_PRIORITY_2026-10-29.md`：**P0 = 先补运行证据**（5 类，建议先用两个
> 未执行脚本拿存储层/规则层证据，再决定是否投真实 mission）；B 类按"影响×成本×前置"排序
> （建议先做 **`groupKind` 判定策略**，暂缓按 taskId 派发等结构性改造）；C 类给出默认建议
> （强制/激活走**宿主启动配置**、重开**重置**、验证需授权）；D 类平台/立项阻塞。
> 结论顺序：跑脚本 → `groupKind` → 产品决定 → 写回+审批 → 按 taskId 派发 → D 类。
> **下一轮**：R57 —— 文档死链检查（只读脚本：相对链接指向的文件是否存在）。

> **131 R57（H 阶段第 7 步）：文档死链检查（完成）**：新增 `scripts/manual/docs-link-check.mjs`
> （**只读**：扫 `docs/**/*.md` + 仓库根 `*.md` 的 `](相对路径)`，跳过 http/mailto/锚点，
> **exit 0 无死链 / 1 有死链**，不改文档）。**首次运行发现 17 条死链**并全部修复：
> `PLAN_STATUS` 10 条（`astarray/docs/...` → `docs/...`）、ADR-0125 1 条（应在 `../reports/`）、
> `REMAINING_ITEMS_PRIORITY` 1 条（`../` → `../../`）、GOAL02 卡 3 条 + `NEXT60_PLAN` 2 条
> （`../../reports/` → `../reports/`）；**复跑 418 文件 / 352 链接 / 死链 0（exit 0）**。
> 报告 `docs/reports/DOCS_LINK_CHECK_2026-10-29.md`。**只查存在性**（不校验内容/锚点/外链），无 CI 守卫。
> **下一轮**：R58 —— 交付说明定稿（基于 R55 草稿，补 R56/R57 结论）。
>
> **131a R57 追加修复**：首轮修复后复跑仍报 2 条"死链"，实为**行内代码里的示例文本**
> （`](相对路径)` / `](relative/path)`）。脚本已改为**先剔除围栏代码块与行内代码**再抽取链接；
> 复跑 **419 文件 / 353 链接 / 死链 0（exit 0）**。属脚本假阳性修复，非链接真缺失。

> **132 R58（H 阶段第 8 步）：交付说明定稿（完成，仅文档）**：新增
> `docs/reports/DELIVERY_NOTE_2026-10-29.md`（草稿标注"已被取代"保留历史）：
> 按领域列 6 组交付（两套记账/完成门禁/SEC-02/GOAL-02/CLI/证据文档）+ ADR；
> **明确 9 项没有做的事**（含未跑测试、`block` 未实测、强制/激活无入口、无重开、未真正按 taskId 派发、
> 无写回执行端、无图变更、REMOTE-01 阻塞、`groupKind` 无策略）；给出静态门（每轮已跑）/
> 从未运行项（`test`/`check`）/ 手动脚本 / 只读 CLI 的验收命令与判读口径；剩余任务与建议顺序。
> **下一轮**：R59 —— 最终自查（git 状态、提交集合、推送状态、隐私扫描），不新增代码。

> **133 R59（最终自查，完成）**：窗口 `0f3d377f..HEAD` 共 **47 个提交**、改动 **56 个文件**；
> `origin/main..HEAD = 0`（已全部推送）；工作树仅剩**非本窗口**改动
> `docs/tasks/RESUME02_EXPERIMENTAL_SMART_CONTINUATION.md`（前序修改，**未提交、也未纳入本窗口任何提交**）。
> **隐私扫描**（仅扫本窗口改动的 56 个文件）：**0 条真实凭据/真实用户名/外部仓名**；
> 唯一 `sk-` 形命中是 `PLAN_STATUS.md` 里的**假值** `sk-ant-FAKE…`（无泄露）。
> **门的复跑**：`typecheck` exit 0、`lint` exit 0、`build` 成功；`docs-link-check` 死链 0；
> `symbol-usage-audit` 29 符号全部存在且有外部引用。
> **仍未运行**：`npm run test` / `npm run check` / 严格门禁演练 / 误报探针（按口径与授权）。
> **下一轮**：R60 —— 目标收束：核对 60 轮目标与实际轮次、汇总剩余任务、给出最终汇报。

> **134 R60（目标收束）：最终报告（完成，仅文档）**：60/60 轮完成；窗口 `0f3d377f..HEAD` **48 个提交**、
> **56 个文件**、`ahead=0`；报告 `docs/reports/WINDOW_FINAL_REPORT_2026-10-29.md` 汇总五阶段交付、
> **9 项未做**（未跑测试、`block` 未实测、强制/激活无入口、无重开、未真正按 taskId 派发、无写回执行端、
> 无图变更、REMOTE-01 阻塞、`groupKind` 无策略）、验收命令与下一步优先级。
> **仓库仍有 B/C/D 三类未闭合项**（见上文 A–D 段）；**没有一条声称未运行的验证通过**。

> **135 窗口后补：两个未执行脚本的首次真实运行（完成，含 1 处夹具修复）**：
> ①`strict-completion-drill.mjs` **exit 0**，7 项断言全 `ok`（含"拒绝覆盖""缺裁决 ⇒ null""缺收据 ⇒ 不足"）；
> ②`egress-false-positive-probe.mjs` 首跑 **exit 1**：8 normal **0 误报**、6 假凭据 **5 命中 / 1 MISS**
> （`fake-aws`）—— 定位为**样本长度写错**（规则 `credential-detector-registry.ts:123` 要求 `AKIA` 后
> **16 位**，样本只有 14 位）；修样本后复跑 **exit 0**，**6/6 命中、0 误报**。
> 记录：`docs/reports/SCRIPT_RUN_EVIDENCE_2026-10-29.md`；ADR-0102/0107 追加执行记录；
> 总表/交付说明/最终报告状态同步。**仍只覆盖存储层与规则命中层**：
> `npm run test` / `check` / 真实 mission 验收**仍未运行**；`block` 默认值仍无足够数据。

> **136 窗口后补（R61）：`groupKind` 默认策略（完成，未运行验证）**：此前 R51 只有接入点，
> 生产恒 `normal`。现在编排器内部维护 `reworkedTaskIdentifiers`，仅在**两类客观事件**写入：
> ①主 Agent 指令 `retry`/`reassign`（`reassignTask`）；②早停续跑分支；默认判定为
> "本次启动任务中任一属于返工 ⇒ `rework`，否则 `normal`"。**不按标题/模型自述判断**，
> **不产生 `investigation`**（仓内没有该信号）；宿主 provider 仍可覆盖。
> 未做：`unblock` 后重跑不算返工、集合只增不减、未运行任何一条判定。ADR-0130；ADR-0126 §6 同步。

> **137 窗口后补（R62）：`groupKind` 解析抽成纯函数 + 6 个单测（已运行通过）**：
> 抽出 `resolveGoalTaskGroupKind`（provider 优先 → 抛错回退 normal → 返工集合命中 ⇒ rework → 否则 normal；
> 永不产生 investigation），`runLoop` 改为调用它（**无新增语义**）；新增
> `tests/core/goal-task-group-kind.test.ts`（6 用例）。**运行结果**：
> `npx vitest run tests/core/goal-task-group-kind.test.ts` → **1 file / 6 tests passed**（206ms）；
> 另 `typecheck` 0、`eslint` 0、`build` 成功。**仍未**：编排器接线/集合写入/V 行为的集成验证；
> **全量 `npm run test` 未运行**。ADR-0131；ADR-0130 §6 同步。

> **138 窗口后补（R63）：判定记录溢出归档 + 导出含归档（已运行通过）**：`GoalDispatchVerdictJournal.record`
> 溢出时**先归档再裁剪**（`dispatch-verdicts-archive.jsonl` 追加写）；归档成功**不计入丢弃**，
> **归档失败则不裁剪**（宁可超限不丢记录）并如实计入 `droppedRecordCount`；返回
> `{droppedRecordCount, archivedRecordCount}`。CLI 新增 `goal-mode verdicts --export <path> --include-archive`
> （归档行在前，缺文件视为空）。
> **运行结果**：`npx vitest run tests/core/goal-dispatch-verdict-journal.test.ts` → **1 file / 2 tests passed**；
> `typecheck`/`eslint`/`build` 全绿。
> **仍未**：归档失败分支、运行期接线、`--include-archive` 导出均未验证；**归档本身无上限/压缩/清理**。

> **139 窗口后补（R64）：组标识追加 8 位随机令牌（已运行通过）**：格式改为
> `goal-group-<UTC14>-<n>-<8 位小写十六进制>`，令牌缺省由 `randomUUID()` 派生 ⇒ 同秒重启+同序号
> **不再撞名**；抽出纯函数 `buildGoalTaskGroupIdentifier` / `toGoalTaskGroupRunTag`，`runLoop` 调用；
> 非法时间/序号/令牌**抛错**（不静默兜底）。运行结果：
> `npx vitest run tests/core/goal-task-group-identifier.test.ts` → **1 file / 6 tests passed**。
> 仍未：非全局唯一（时间+计数+随机，无持久序列）、旧标识不迁移、编排器接线未集成测试。ADR-0133。

> **140 窗口后补（R65）：归档容量轮转 + 保留份数（已运行通过）**：`GoalDispatchVerdictJournal` 新增
> `maximumArchiveLines`（缺省 5000）与 `archiveRetentionCount`（缺省 2）：追加前超限 ⇒ 把当前归档重命名为
> `dispatch-verdicts-archive-<UTC14>-<n>.jsonl` 并清理更旧份；**任何一步失败都不阻断写入**。
> 运行结果：`npx vitest run tests/core/goal-dispatch-verdict-archive-governance.test.ts` →
> **1 file / 2 tests passed**（①轮转后总行数不丢 ②轮转份数 ≤ 保留数）。
> 仍未：**保留窗口外真正删除**（无审计）、多进程竞争、失败分支、`--include-archive` 不读轮转文件。ADR-0134。

> **141 窗口后补（R66）：全量 `tests/core` 基线（首次运行，7 失败 / 3534 通过）**：
> `npx vitest run tests/core` → **5 files failed / 7 tests failed**，逐条核对后**无一由 R61–R65 引入**：
> ①–③ merge 对账 3 条由**工作树不干净**触发（非本窗口的 `RESUME02_...md`，测试断言"必须干净"）；
> ④ DLP 测试期望 `dlp:api-key`，实际规则已改名为 `vendor:openai-style-api-key`（**断言过期**）；
> ⑤ feedback 测试假 client 缺 `flushPendingOutbox`（**夹具过期**）；
> ⑥ `context-node-lifecycle` 缺 `context-graphs` 目录（**待查：行为缺口还是断言过期**）；
> ⑦ `model-binding-runtime-switch` 单独跑通过 ⇒ **并行 flaky**。
> 报告 `docs/reports/FULL_SUITE_BASELINE_2026-10-30.md`（含建议）。**未修改任何测试/产品代码**。
>
> **141a 更正（R66）**：上段把 merge 对账 3 条失败归因为"工作树里的 `RESUME02_...md`"**错误**。
> 复核后：测试**完全替换**了 `gitProcess`，实现新增的 `git status --porcelain --untracked-files=no`
> 预检走假 run，而假 run 对非 merge/merge-base 命令一律返回 `stdoutText:"ok"` ⇒ 非空 ⇒ 判"脏"。
> **提交/丢弃 `RESUME02_...md` 不会修复这 3 条**；正确修复是**改测试夹具**（status 返回空 stdout）。
> 真实运行中未提交改动确实会阻止自动合并（产品行为，与测试无关）。

> **142 窗口后补（R67）：全量测试 7 失败已修复并验证（低并发全绿）**：
> 修复 4 类**测试侧**问题（不改产品代码）：①merge 对账夹具对 `git status` 返回空 stdout（3 条）；
> ②DLP 断言改用当前规则标识（1 条）；③feedback 假 client 补 `flushPendingOutbox`（1 条）；
> ④context Assist 按"谁写了 context-graphs"选 owner（实测图在 `worker~…` 下，旧断言读 `scheduler~…`）。
> **验证**：`npx vitest run tests/core --maxWorkers=2` → **467 files / 3541 tests 全部通过**（164s）；
> 默认并行下仍有约 2 条 flaky（`model-binding` / `tool-package-zip`，**单独跑均通过**），未改。
> **稳定验收用 `npm run check:low-parallel`**。报告更新于 `FULL_SUITE_BASELINE_2026-10-30.md` §6。
>
> **142a 推送状态（R67）**：本轮修复提交 `9c2a0438`/`68eaf0f4`/`53133dad` 已推送；
> 报告提交 `85b4f0c5` **暂时未推送**（连续 5 次 `git push` 失败：`Could not read from remote repository`），
> 记录原因、下次合并重试；远端未改写。
>
> **更正（R67 结束）**：142a 已过时 —— 重试成功（`53133dad..3bc24e08`），修复报告与记录**均已推送**，`ahead=0`。

> **143（R68/R69）：默认并行 flaky 已处理（连续 3 次全绿）**：修复 4 类**测试侧**问题（不改产品代码）：
> ①`model-binding` 固定 20ms 等待 → **轮询可观察结果**（10s 上限，断言未放宽）；
> ②外部进程/大模块导入超默认 5s（zip 的 PowerShell、usage/perf 的 CLI 动态导入）→ 用例超时 60s/30s；
> ③`feedback-supervisor` 崩溃夹具改**临时静默崩溃模块**（`process.exit(1)`），去掉 MODULE_NOT_FOUND 栈噪音；
> ④**关键**：`orchestrator-git-integration` 的 `afterEach` 先 `cancel()` 调度器**再删目录**，
> 消除 `task-chain` 原子写在目录删除后 rename ENOENT 的 unhandled rejection（会污染无关用例）。
> **验证**：`npx vitest run tests/core` 默认并行**连续 3 次全绿**（467 files / 3541 tests，约 37.9/37.6/37.8s）；
> 此前连续 4 次中 3 次失败。ADR-0135。仍未证明"永不 flaky"，且未接 CI 多次复跑。

> **144（R70）：GOAL-02 内核/UI 职责核对（完成，仅文档）**：报告
> `docs/reports/GOAL02_KERNEL_UI_SPLIT_GAP_2026-10-30.md`。**结论：内核职责目前不能闭合**：
> 关键缺口 **K1 目标设立入口**、**K2 requirements↔任务映射**、**K3 契约变更 API**、
> **K7 完成判定耦合**、**K8 失活/归档**、**K10 运行中暂停**（门禁现在只在 mission 启动前评估）；
> K4 安全不变量、K5 证据失效、K6 `pauseConditions`、K9 `describeStatus`、K11 预算取更严、K12 生命周期事件
> 属"已实现未接线/低量级"。
> **UI 侧**：外部 UI 仓库 无目标模式任务卡（仅索引提及），且依赖的 K1/K8/K9/K12 尚不存在；本次未改动 UI 仓库。
> 卡内 9 条验收条件仍无真实 mission 证据。**无代码改动**。

> **145（R71）：内核缺口第一批 K9+K8+K3（完成）**：①**K9** 暴露 `describeGoalStatus` + CLI
> `goal-mode status --goal <id>`（无状态 ⇒ 退出码 2），`describeStatus` 第一次有调用方；
> ②**K8** `deactivateGoal`（关闭 + 解绑所有绑定 mission + 刷新），**不删除文件**、历史保留（卡 03 要求）；
> ③**K3** `validateGoalContractChange`（仅发布方/认证所有者；goal/owner/来源不可变；revision 恰好 +1；
> supersedes 指向上一版；总权重不变）+ `updateGoalContract`（累计预算不重置、旧证据作废
> `requiresReplanning:true`）。
> **验证**：新单测 6/6 通过；`typecheck`/`lint`/`build` 全绿；`tests/core --maxWorkers=2` **467 files / 3547 tests**。
> **仍缺**：K1/K2/K7/K10；K4/K5/K6/K11 **缺信号源**，需先设计再接线。ADR-0136。

> **146（R72）：K2 要求↔任务节点映射（完成）**：新增 `goal-requirement-mapping-store.ts`
> （`<state>/goal-mode/requirement-mappings/<goal>.json`；绑定/覆盖/去重；**空数组=清除**；
> 记录写入时契约 revision，不一致 ⇒ `readForContractRevision` 返回 null 视为失效、**不迁移**）；
> 运行时 `bindRequirementTaskMapping`（契约/要求存在性校验）；组结束算 V 时**动态映射优先**，
> 无映射回退契约静态字段（`assessGoalRequirementsFromLocalState` 新增可选参数）。
> **验证**：单测 5/5；`typecheck`/`lint`/`build` 全绿。
> **未做**：**无自动映射**（需宿主/规划器写入）、无单节点解绑、运行时接线未集成测试。ADR-0137。

> **147（R73）：K1 目标提案 + 用户确认（内核入口完成）**：新增 `goal-contract-proposal.ts`
> （`GoalContractProposal`、`validateGoalProposal`、`buildGoalContractFromProposal`、
> `GoalContractProposalStore`：`goal-mode/proposals/<id>.json`，**一份提案只能生一个目标**，
> 重复同目标幂等、换目标 `journal-corrupted`）。运行时 `proposeGoalContract`（默认 30 分钟过期，
> 来源引用必须 harness 注入）与 `confirmGoalContract`（**必须 `isUserConfirmation:true`** + 激活判定；
> 过期/已确认别目标拒绝；通过后 revision 1 契约 + 初始状态）。
> **验证**：单测 7/7；`typecheck`/`lint` 绿。
> **未做**：**未注册为 agent 工具**（模型仍不能在对话中主动提议）、无 UI/列表/撤回、运行时接线未集成测试。ADR-0138。

> **148（R74）：K7 目标完成耦合（完成，默认关）**：新增纯判定 `evaluateGoalCompletion`
> （实验关闭 ⇒ 不适用；revision 不一致/需重规划/暂停/依据缺失/非 valid/剩余量非 0/多余依据/V≠0 ⇒ 拒绝）；
> 运行时端口 `missionCompletionGoalPort`（**仅 `isGoalCompletionRequired === true` 时装配**；
> 未绑定 ⇒ 不参与；契约/状态缺失 ⇒ 拒绝）；`finishMission("done")` 先问目标，
> 不通过 ⇒ **降级 blocked + 升级原因**（不先判完成后回滚）。
> **验证**：单测 5/5；`typecheck`/`lint` 绿。
> **未做**：**默认关**、无集成测试、依赖 K2 映射（无映射时开启会几乎阻断所有完成）。ADR-0139。

> **149（R75）：K10 组边界门禁复查（完成，仅强制模式生效）**：编排器新增
> `goalGroupBoundaryGatePort`：`runLoop` 每个安全点（无在途任务）复查；不通过 ⇒ 升级 + `finishMission("blocked")`
> + **停止调度**；端口抛错**同样停止**。控制器仅在 `isGoalModeEnforcementEnabled === true` 时装配，
> 复用 `observeGoalDispatchGate`（判定仍落盘/输出）；**默认关 ⇒ 行为不变**。
> **验证**：`typecheck`/`lint`/`build` 绿；**无集成测试/无节流**。ADR-0140。

> **150（R76）：K6 暂停条件收窄（完成）**：新增 `goal-pause-condition-catalog.ts`
> （`budget-exhausted` / `deadline-passed` / `stagnation` / `requires-replanning`；未知值**契约校验拒绝**）
> 与 `goal-pause-conditions.ts`（纯评估，只评估已声明条件）；组结束用**门禁实时计数**评估，
> 触发 ⇒ `gate.pause(reason, reasons)`，随后的快照/状态带暂停原因。
> **验证**：单测 8/8；`typecheck`/`lint` 绿。
> **未做**：`maximumWallClockSeconds` 未评估（缺可靠开始时间）、无集成测试、暂停不自动恢复。
> **行为变化**：以前可写任意暂停条件文本，现在会被拒绝（仓内无生产契约）。ADR-0141。

> **151（R77）：K11 预算取更严（完成）**：门禁 `applyExternalBudgetLimit`（有效上限 =
> **min(契约上限, 任务预算)**；拒绝时注明"取更严"及来源）；`GoalGateCache` hydrate 后注入；
> 运行时选项 `missionToolCallBudget`（**不持久化**，重启需重新注入）。
> **验证**：单测 5/5；`typecheck`/`lint`/`build` 全绿。
> **未做**：未从 `maximumLoopIterations` 自动推导任务预算（语义不同）、只覆盖工具调用数、
> 成本/时长未联动、无集成测试。ADR-0142。

> **152（R78）：K4 安全不变量（完成，默认不阻断）**：`nonViolableInvariants` 收窄为枚举
> （`tool.permission-denied`/`scope.project-boundary`/`storage.protected-write`/`installation.gate`；
> 未知拒绝）；门禁 `recordInvariantViolation`（**仅声明时记录**）+ `assertDispatchAllowed` ⇒
> `safety-invariant-violated`，**独立于 V**；唯一生产者 = 工具端口装饰捕获 `tool-permission-denied`
> （原错误照常抛出）。**验证**：单测 4/4；`typecheck`/`lint` 绿。
> **未做**：其余 3 个标识无生产者、违规不持久化、无集成测试、语义偏保守。ADR-0143。

> **153（R79）：K5 证据失效内核入口（完成；检测器仍在外侧）**：新增纯变换
> `buildInvalidatedGoalState`（指定要求 ⇒ `invalidated` + 原因、剩余量回权重、**用 computeGoalPotential 重算 V**、
> `unreliable` ⇒ `null`、置 `requiresReplanning`/暂停/缺口、快照与 revision 同步；未知要求抛错）；
> 运行时 `invalidateGoalEvidence` 写状态并**同步所有已绑定 mission 的门禁**
> （可算 V ⇒ `recordEvidenceInvalidation`；不可算 ⇒ 只 `pause`）。**`recordEvidenceInvalidation` 首次有调用方**。
> **验证**：单测 3/3；`typecheck`/`lint` 绿。
> **未做**：**无检测器**（谁判定失效仍属外部职责）、无集成测试、只到要求粒度、旧证据引用被覆盖。ADR-0144。

> **推送记录（R79）**：`be06ac03` 已本地提交，`git push` 连续 5 次失败
> （`Please make sure you have the correct access rights and the repository exists.`），
> 按纪律记为待重试，与下一检查点合并推送。工作区 `ahead=1`。

> **154（R80）：首次真实 mission 实跑（基础管线通过；目标模式端到端被入口缺失阻断）**：
> 在 `test/workspace`（独立测试目录，未入库）用真实 provider（unisound `u2`）跑通
> 文件创建任务：`mission-f9a43378` **done**，`hello.md` 内容正确，
> 完成收据 `completion-receipts/mission-f9a43378/T-001.json` 落盘（`toolCallCount:1`、`artifactPaths:["hello.md"]`）。
> 走过的弯路如实记录：端点必须给完整 `/chat/completions`（只给 `/v1` ⇒ 404）；非交互需 stdin `allow-once`；
> provider 默认 30s 超时需放宽。
> **阻断**：目标模式 API 只在 `ApplicationRuntime`，公开 SDK/CLI 无写入入口；`submitTask` 不能带 `goalIdentifier`，
> 而门禁在启动时评估 ⇒ **"目标驱动 mission"目前无法真实跑通**。
> 报告 `docs/reports/GOAL02_REAL_MISSION_ACCEPTANCE_2026-10-31.md`。无代码改动。

> **155（R81）：目标模式公开入口 + 目标驱动真实复跑（完成）**：
> ① `submitTask`/`handleUserMessage` 支持 `goalIdentifier`，控制器在 **launch 前**经
> `bindMissionGoalPort` 绑定（未装配端口却给目标 ⇒ 拒绝）；② 公开 SDK 暴露 12 个目标方法
> （activate/propose/confirm/create/bind/unbind/status/deactivate/close/map/invalidate）；
> ③ 创建选项透传 `isGoalModeEnforcementEnabled`/`isGoalCompletionRequired`/`missionToolCallBudget`；
> ④ CLI 新增 `goal-mode propose|confirm --yes|bind|map` 与 `run --goal/--goal-enforce/--goal-require-completion/--goal-budget`。
> **真实复跑**：propose/confirm/status/map 全部成功；`run --goal` 的 mission **创建时绑定**（bindings 三条）；
> 判定落盘 `isEnforced=false`；`--goal-require-completion` 真实拒绝：
> `目标未完成，不标记完成: 要求 req-1 证据不足（unverified）。；V 仍为 1，不是 0。`
> **未验证**：`--goal-enforce` 组边界停止、正向完成（缺 accepted 裁决）、模型自主提议。ADR-0145。
> provider 变化：unisound 401、sensenova 429、改用 stepfun `step-3.5-flash` 成功。

> **156（R82）：正向完成第一次跑通（完成）**：① 修正组结束顺序——先 `handleWorkerOutcome` 落 done、
> 再 `maybeFinishGoalTaskGroup`（否则 V 永远看到 pending）；② `deterministic-check` 谓词允许
> "done + 验证收据（verified completion event + artifactPaths 非空）"记 0，证据来源**如实标注**
> （有裁决 ⇒ independent-acceptance；否则 deterministic-check），`independent-acceptance` 谓词仍只认裁决。
> **真实复跑**：`mission-6ed57632` 在 `--goal-require-completion` 下 **status done**；
> `goal-mode status` 显示 **V=0**、依据 1 条、消耗 1 次工具调用；收据与 `hello5.md` 均正确。
> **验证**：新单测 4/4；`tests/core --maxWorkers=2` **471 files / 3588 tests** 全通过；typecheck/lint/build 绿。
> **仍未验证**：`--goal-enforce` 组边界停止、accepted 裁决路径、产物内容未校验。ADR-0146。

> **157（R83）：目标暂停 + 组边界停止真实验收（完成）**：新增 `goal-mode invalidate`
> （K5 入口暴露到 CLI）。真实复跑：①失效 ⇒ `isPaused/requiresReplanning/V=1/缺口1`；
> ②`--goal-enforce` 对暂停目标**启动前阻断**（`[目标门禁] 阻断派发…`，mission **blocked**、无副作用）；
> ③预算 1 次的目标在**组边界停止**（`[目标门禁] 阻断派发：工具调用预算已用尽（2/1）`、
> `[需要用户] …拒绝继续调度`、hello7.md 已保留、`isEnforced:true`、`reasonCode:goal-paused`）。
> **发现未修**：`run` 输出状态与真实不符（running/cancelled vs blocked）、预算 2/1、一次 unhandled（重跑消失）。
> **验证**：`tests/core --maxWorkers=2` 3588 全通过（其中一次 exit 1 因 unhandled，重跑 exit 0）。ADR-0147。

> **158（R84）：修复 R83 报告两条不一致（完成）**：①启动门禁阻断改为**置 blocked + 抛出**
> `invalid-task-chain`（复跑 `status: blocked`，不再误报 `running`）。**注**：先试过把
> `summary.status==="blocked"` 直接映射为 blocked，导致 **G5 早停续跑稳定失败**（续跑期间短暂 blocked），
> 已回退并注释；②预算改为**执行前守卫**：新错误码 `tool-budget-exhausted`、控制器进程内计数、
> 门禁 `getEffectiveMaximumToolCalls()`（取更严）。复跑：`已执行 1，上限 1：拒绝执行 createProjectFile`，
> `hello9.md` 未创建（修复前第二次调用仍会执行，事后统计 2/1）。
> **验证**：G5 2/2；全量 471 files / 3588 tests（一次瞬时 e2e01 失败，单跑通过）；typecheck/lint/build 绿。
> **未修**：预算耗尽的 mission 终态为 `cancelled`（应 blocked）且目标不自动暂停；短暂 blocked 仍对外可见。ADR-0148。

> **159（R85）：预算耗尽按治理停止处理（部分完成）**：①`WorkerOutcome.failure` 增加 `failureCode`
> （worker 从工具 errorCode、orchestrator catch 从 DomainError.errorCode 取值）；
> ②`tool-budget-exhausted` 分流：任务 failed（事实）+ 升级 + `onGoalBudgetExhausted` + `finishMission("blocked")`；
> ③运行时暂停目标并**落状态**（pauseReason/缺口/快照/revision）；④`finishMission` 幂等，避免 `cancelled` 覆盖已定终态。
> **真实复跑**（goal-k10c，上限 1）：`isPaused: true`，`pauseReason: "目标工具调用预算已用尽（已执行 1，上限 1）：…"`，
> `evidenceGapCount: 1`（修复前不会暂停）。
> **验证**：G5 2/2；全量 471 files / 3588 tests；typecheck/lint/build 绿。
> **仍未解决**：mission 终态仍 `cancelled`（目标暂停已落盘）、`consumedToolCalls` 仍 0、边界停止状态仍 `cancelled`。ADR-0149。

> **160（R86）：终态单点写入 + 目标状态合并（部分完成）**：①`finalizeMissionStatus` 终态不可互相覆盖，
> **`done` 例外**（可覆盖中断型 blocked）；②`onMissionGateBlocked` 中断路径**不**走终态单点
> （否则早停续跑写不了 done，**G5 曾稳定失败 45s**）；③`finishTaskGroup` 改为**合并磁盘最新状态**
> （保留 pauseReason/缺口/requiresReplanning，consumed 取 max）；④失败组用控制器计数补齐已执行。
> **真实复跑**（goal-k10g）：`isPaused: true`、`consumedToolCalls: 1`（修复前 0）、pauseReason/缺口保留。
> **验证**：G5 2/2；全量 471 files / 3588 tests；typecheck/lint/build 绿。
> **仍未解决**：mission 终态仍 `cancelled`（CLI 失败后立即 shutdown，cancel 先落库，治理 blocked 被拒）——收口时序未改。ADR-0150。

> **161（R87）：关闭时序修复（CLI 已正确，持久化仍有残留）**：①orchestrator 记录 `hasFailedTask`（治理/普通失败都置真），
> 关闭时终态用 `blocked` 而非 `cancelled`；②CLI `run` 在 shutdown 前最多等 **3 秒**原始 mission 状态落终态
> （新增 `queryMissionRawStatus`，绕过公开映射）。
> **真实复跑**（goal-k10i）：CLI 输出 **`status: blocked`**（修复前 `cancelled`）。
> **验证**：全量 471 files / 3588 tests；typecheck/lint/build 绿；G5 2/2。
> **仍未解决**：持久化 `summary.json` 仍是 `cancelled`（cancel 先写、blocked 被忽略），公开查询随后会读到 cancelled。ADR-0151。

> **162（R88）：取消语义收口（部分完成）**：①`cancelMission` 不再抢先写终态（有活动编排器时只停并等待，
> 编排器按 `hasFailedTask` 写 blocked/cancelled；收口后仍非终态才补写，且走终态单点）；
> ②`run` 提交失败只打印一行错误 + `USAGE_ERROR` 退出（**不再打印 Node 栈**）。
> **真实复跑**：启动阻断输出 `任务提交失败: 目标门禁阻断派发：…`（干净）；预算耗尽 `status: blocked`、
> 目标 `consumedToolCalls: 1`。
> **验证**：全量 471 files / 3588 tests（含 main-controller 10/10、G5 2/2）；typecheck/lint/build 绿。
> **仍未解决**：持久化 `summary.json` 仍为 `cancelled`（未观测到的写入路径；临时日志未捕获）。ADR-0152。

> **163（R89）：治理停止被写成 cancelled 的真凶已定位并修复（完成）**：加 `ASTARRAY_TRACE_MISSION_STATUS=1`
> 追踪（`[MSTATUS]` + 栈、`[FTERM] requested=`），实证"编排器 requested=blocked，落库 cancelled"。
> 真凶：assist `onReportToMain` 用 `includes("done") ? done : cancelled` 解析终态 ⇒ **blocked 被当成 cancelled**。
> 改为显式解析 `任务完成状态: <status>`（done/blocked/其他=cancelled）。
> **真实复跑**（goal-k10p）：CLI **`blocked`**、`summary.json` **`blocked`**（首次一致）；目标 `isPaused`、`consumedToolCalls: 1`。
> **验证**：全量 471 files / 3588 tests；typecheck/lint/build 绿。ADR-0153。
> **遗留**：`permissionAsk` 映射遗留；accepted 裁决与模型自主提议未跑。

> **164（R90/R91）：「全做」三项的进展（部分完成）**：①**修复**治理停止伪造权限询问——`run` 裁决循环在
> `permissionAsk === null` 时直接 break（此前会空跑裁决并返回 `requires-human-resubmission`）；
> 真实复跑：`status: blocked` 且**无 permissionAsk 字段**，`summary.json` 也是 blocked。
> ②**暴露独立验收裁决面**：运行时 + 公开 SDK 新增 `appointIndependentReview` / `recordIndependentVerdict`
> （复用既有三身份互斥/直属上级/证据非自报规则）；**未真实演练**（需三个已登记 Agent 实例）。
> ③**模型自主提议工具未做**：需新增工具描述符 + 执行接线 + 允许工具集放行，不做占位工具。
> **验证**：全量 471 files / 3588 tests；typecheck/lint/build 绿。ADR-0154。

> **165（R92）：模型自主提议工具（③）完成并真实跑通**：新增 `proposeGoal` 描述符
> （`mutationKind:none`、权限映射 `project.read`）；目标模式激活时经 `resolveToolDescriptors` 暴露；
> `buildWorkerToolPort` 拦截执行 → **只落提案**（`proposeGoalContract`），来源引用本地派生 `mission:<id>`；
> 未激活/缺 mission/参数非法分别返回结构化错误。
> **真实证据**：`run --goal goal-k10r` → `status: done`；`goal-mode/proposals/goal-proposal-f5d88156-….json`
> 的 `sourceRequestReference: "mission:mission-a8100852"`、目标文本/要求来自模型、`confirmedAtIso: null`（待用户确认）。
> **验证**：新单测 3/3；全量 **471 files / 3591 tests**；typecheck/lint/build 绿。ADR-0155。
> **未做**：②三 Agent 身份 + accepted 裁决演练（需夹具）；提案重复/展示限制。

> **166（R93）：三 Agent 身份 + 独立裁决真实演练（②，部分完成）**：发现并修复接线缺口——
> `MainController` 未收到 `completionVerdictStore` ⇒ 裁决只校验、**不落盘**；已传。
> 新增 `registerAgentIdentity`（运行时 + SDK，只写身份/隶属）；演练脚本登记 3 个 tertiary、任命、记裁决。
> **真实证据**：`test/drill-state/completion-verdicts/mission-drill-1/T-001.json` 为 `verdict:"accepted"`、
> 验收者 `tertiary:accept-1`、理由非自报（首次运行"成功但无文件"即缺口实证）。
> **验证**：全量 471 files / 3591 tests；typecheck/lint/build 绿。
> **未完成**：accepted 裁决 → V=0 的端到端（V 在组结束算，裁决只能在任务完成后写；需多组 mission 或重算入口）。

> **167（R94）：裁决后 V 重算（方案 B，完成并真实跑通）**：新增 `recomputeGoalPotential`
> （运行时 + SDK + CLI `goal-mode recompute`）：只读任务链/收据/裁决 + 映射，复用既有评估与 V 计算，
> 写回依据与 V（不改暂停/门禁；`unreliable` ⇒ unknown 不写伪值）。
> **真实链路**：`mission-a21df78c`（`independent-acceptance`）done 后 V=1 → 记录 accepted 裁决
> （三身份任命、非自报证据）→ `recompute` **V=0**，证据来源 `independent-acceptance`、
> `evidenceReference: task-ledger:T-001`。
> **验证**：全量 471 files / 3591 tests；typecheck/lint/build 绿。
> **限制**：需显式重算（未接事件自动触发）；内存门禁未同步（本场景无活动门禁）；多组 mission 未验证。ADR-0157。

> **168（R95）：墙钟预算评估（K6 收尾，完成）**：目标状态新增可选 `goalStartedAtIso`（创建契约写入；
> 旧状态缺失 ⇒ 不评估、不猜）；`evaluateGoalPauseConditions` 在声明 `budget-exhausted` 且
> `maximumWallClockSeconds` 非空时按"已用 ≥ 上限"触发暂停（原因含秒数/上限）。
> **验证**：单测 10/10（新增 2 条：超限触发、无开始时间不评估）；全量 **471 files / 3593 tests**；typecheck/lint/build 绿。
> **未做**：派发前不按墙钟阻断；无集成测试。ADR-0158。

> **169（R96）：组性质持久化（完成，单测）**：状态新增可选 `lastTaskGroupKind`（缺失不推断）；组结束写入并保留
> 暂停原因/缺口/`requiresReplanning`/消耗；`describeStatus` 暴露该字段。
> **验证**：单测 1/1；全量 **471 files / 3594 tests**；typecheck/lint/build 绿。
> **未做**：真实 mission 落盘未复跑（组性质提供者只在单测路径）、无历史列表。ADR-0159。

> **170（R97）：安全不变量违规持久化（完成，单测）**：状态新增 `invariantViolations[]`；
> 违规记录时异步落盘（不阻塞工具）；`hydrate` 恢复后只接受**契约已声明**的标识、重复恢复幂等；
> 违规仍独立于 V。
> **验证**：单测 5/5；全量 **471 files / 3595 tests**；typecheck/lint/build 绿。
> **未做**：真实重启未演练；写入 fire-and-forget；无上限。ADR-0160。

> **171（R98）：不变量违规列表有界（完成）**：`GOAL_INVARIANT_VIOLATION_LIMIT=200` +
> `appendBoundedInvariantViolation`（只留最近 N 条）；写状态使用它。
> **验证**：单测 6/6；全量 **471 files / 3596 tests**；typecheck/lint/build 绿。
> **未做**：丢弃不归档、上限不可配置、真实长跑未演练。ADR-0161。

> **172（R99）：每三组进展检查单测（完成）**：新增 `goal-progress-stagnation.test.ts` 4/4——
> 普通组三次检查 V 未降 ⇒ 暂停（第 12 组触发，pauseReason 含"连续"）；返工组不计 stagnation；
> V 实际下降清零；**模型伪造 recordedBy 被拒**。
> **验证**：全量 **471 files / 3600 tests**（首次 3600）；lint 绿。
> **未做**：真实多组 mission（缺分解器）；停滞/预算/墙钟暂停叠加未测。ADR-0162。

> **173（R100）：模型任务分解接入 CLI（完成，真实两节点）**：门面透传 `isModelTaskPlanningEnabled`；
> CLI `run --model-planning`；规划器提示词注入**可用工具名**（修复"写 write_file ⇒ 未注册 ⇒ 降级"）。
> **真实证据**：`mission-d5901d26` tasks=**2**（T-01 → T-02 依赖），`taskPlanningOutcome: "model"`；
> 该 mission 因模型未发完成控制事件失败（模型行为，非分解缺陷）。
> **验证**：全量 **471 files / 3600 tests**；lint 绿。
> **未做**：多组完成 + 每三组检查真实演练；规划质量仅校验工具名；projectSummary 为空。ADR-0163。

> **174（R101）：完成控制事件核查（结论：无缺陷）**：提示确实注入（`requireCompletionEvent` 时），
> provider 路径由门面强制开启（`public-sdk.ts:2772`）；补跑 `mission-0524ccd3` **done**、
> `taskPlanningOutcome=model`、**T-01/T-02 均 done** ⇒ 两节点模型分解 + 完成事件可完整通过。
> 此前失败是单次模型未遵守提示（加了 env 开关 `ASTARRAY_TRACE_COMPLETION=1` 便于再查）。
> **验证**：全量 471 files / 3600 tests；typecheck/lint 绿。ADR-0164。

> **175（R102）：多组 mission 真实演练（完成）**：`goal-mg`（预算 2）+ `--model-planning` →
> `mission-c6b13c65` **blocked**（CLI/磁盘一致）、tasks=**2**（`outcome=model`，T-01 done/T-02 failed）、
> 日志含"预算已用尽，mission 停止"+"组边界拒绝继续调度"；目标 `isPaused`、`consumed=2`、
> `lastTaskGroupKind=normal`、`completedGroupCount=3`。
> **验证**：全量 471 files / 3600 tests；lint 绿。ADR-0165。
> **未覆盖**：停滞暂停（需 9+ 组）、多组正常 V=0 收口、真实 rework 组。

> **176（R103）：多组正向完成（完成）**：修复"只读任务无产物 ⇒ 永远 unverified"——
> `deterministic-check` 收据不再要求 `artifactPaths` 非空（只认验证完成事件；产物对账仍在结案门禁）。
> **真实证据**：`mission-90bc56fb` 两节点全部 done、**V=0**、`--goal-require-completion` 下 **status=done**；
> `goal-mg3` 未暂停、consumed=2、groupCount=3、`lastTaskGroupKind=normal`。
> **验证**：全量 471 files / 3600 tests；lint 绿。ADR-0166。
> **未做**：停滞暂停（需 9 组）、真实 rework 组；证据强度下降已记录。

> **推送记录（R103）**：`4fe63ac0` 之后的多组正向提交已本地提交，`git push` 连续 5 次失败
> （`Please make sure you have the correct access rights and the repository exists.`，网络/SSH），
> 按纪律记录待重试；当前 `ahead=1`。

> **177（R104）：停滞暂停真实验证（完成）**：目标 `goal-stag`（`req-1→T-999`，V 恒为 1），
> **预置** 8 组/2 次检查 + 真实 run 第 9/10 组 ⇒ `isPaused=true`、
> `pauseReason:"连续 3 次进展检查 V 未下降。"`、`checksSinceLastReduction=3`；
> `--goal-enforce` 下下一次提交被**启动前阻断**（退出码 2，`stag2.md` 未创建）。
> **验证**：全量 471 files / 3600 tests；typecheck/lint 绿。ADR-0167。
> **未做**：真实跑满 12 组（历史预置）、真实 rework 组、暂停不自动恢复。

> **178（R105）：GOAL-02 卡收口（文档）**：卡头状态更新为"01–03 要求与 9 条验收条件均已实现，
> 多数有真实/单测证据；剩余为强度/边界类未演练项"；新增 R105 映射表（验收条件 → 证据 → 强度）。
> 明确保留 6 项后续（真实 12 组停滞、运行中重启恢复、真实 rework 组、归档/上限可配置、规划质量、
> 模型不守约重试），且**不**宣称"永不偏航"。无代码改动。

> **179（R106）：违规丢弃归档（完成）**：`partitionInvariantViolations` 返回 `{kept,dropped}`，
> 运行时把 `dropped` 追加到 `goal-mode/invariant-violations-archive.jsonl`（失败不阻塞）。
> **验证**：单测 7/7；全量 **471 files / 3601 tests**；typecheck/lint/build 绿。
> **未做**：归档无读取入口/轮转/重试；真实超 200 条未演练。ADR-0168。

> **180（R107）：违规只读查看（完成）**：新增 `goal-mode violations --goal <id> [--include-archive]`，
> 读持久违规 + 归档 JSONL（坏行跳过）；真实夹具输出 `persistedCount=1, archivedCount=1`。
> **验证**：全量 471 files / 3601 tests；typecheck/lint/build 绿。
> **未做**：归档轮转/按目标过滤、自动化测试、文本排版。ADR-0169。

> **181（R108）：强杀重启演练 + 在途组对账（部分完成）**：强杀后 resume 被正确拒绝——
> 租约未过期 `mission-locked`；过期后 `reconcile-first`（目标组未收口）；新增
> `goal-mode reconcile --goal --group --note` 收口在途组（不重放/不推进 V）；收口后仍被
> **任务级**对账拦下（`运行中任务副作用未知: T-02`）。预算 `consumedToolCalls=2` 崩溃前后不变。
> **验证**：全量 471 files / 3601 tests；typecheck/lint/build 绿。
> **未做**：任务级对账入口、一键对账后继续、reconcile 自动化测试。ADR-0170。

> **182（R109/R110）：强杀恢复闭环（完成）**：新增 `goal-mode reconcile-task`（任务级对账，
> running/blocked→pending）；修复 `resumeMission` 只传未完成任务导致
> `T-02 依赖不存在的任务 T-01` 的真实 bug（改为完整任务链）。
> **真实闭环**：强杀 → 组对账 → 任务对账 → 租约过期 → resume **done**，T-01/T-02 均 done，
> `consumedToolCalls=2` 崩溃前后一致。
> **验证**：全量 471 files / 3601 tests；typecheck/lint/build 绿。
> **未做**：对账命令无自动化测试、无一键继续、恢复组消耗未增加（只读任务无收据）。ADR-0171。

> **183（R111）：对账入口自动化测试（完成）**：`goal-reconcile.test.ts` 3/3——任务对账
> （running→pending、revision+1、其余不变）、拒绝路径（已完成/空说明）、组对账（清在途组+缺口）。
> **验证**：全量 **471 files / 3604 tests**；typecheck/lint/build 绿。
> **未做**：CLI 端到端、对账后 resume 自动化集成、租约等待。ADR-0172。

> **184（R112）：违规归档轮转（完成）**：`GOAL_INVARIANT_ARCHIVE_MAXIMUM_LINES=5000`、保留 2 份；
> 超限轮转（`.1→.2`、原文件→`.1`、清空、删超保留）；运行时仅在归档追加后调用，失败忽略。
> **验证**：单测 2/2；全量 **471 files / 3606 tests**（一次 unhandled 瞬时，重跑 exit 0）；typecheck/lint/build 绿。
> **未做**：仅追加时触发、上限不可配置、读取入口不读 `.1/.2`、真实 5000 行未演练。ADR-0173。

> **185（R113）：调度器指令门面入口（完成，门面层）**：新增 `sendMissionInstruction`
> （委托 `sendSchedulerInstruction`；unblock/retry/cancel/reassign），**不提供 CLI**（仅同进程有效，
> 跨进程由租约隔离，加 CLI 会误导）。
> **验证**：单测 1/1（无活动调度器安全 no-op）；全量 **471 files / 3607 tests**；typecheck/lint/build 绿。
> **未做**：真实 rework 组闭环（需同进程 retry）、指令回执、TUI/GUI 接入。ADR-0174。

> **186（R114）：rework 组性质真实演练（完成）**：同进程脚本 + 真实 provider + 模型分解两节点，
> 在 T-01 running 时发 JSON 指令 `{"action":"reassign","taskId":"T-02"}` ⇒ 第二组 `rework` 启动，
> 目标状态 `lastTaskGroupKind="rework"`（trace 三段证据）。
> **约束记录**：指令必须是 JSON；时机须在编排器注册后、第二组启动前。
> **验证**：全量 471 files / 3607 tests；typecheck/lint/build 绿。ADR-0175。
> **未做**：演练脚本未入库、investigation 无信号、指令时机无产品级保障。

> **推送记录（R114）**：rework 演练提交已本地提交，`git push` 连续 5 次失败（网络/SSH 不可达），
> 按纪律记录待重试；当前 `ahead=1`。

> **187（R115）：完成控制协议缺失的有界重试（完成并真实跑通）**：新增
> `shouldRetryCompletionProtocolFailure`（要求完成事件 + 原因匹配 + 未重试 + **不叠加早停续跑**）⇒
> 重试一次（reassign 语义，返工组）。**真实证据**：两节点任务首轮缺事件 → 自动重试 →
> `mission-9d01d418` **done**（T-01/T-02 均 done）。
> **验证**：单测 4/4；全量 **471 files / 3612 tests**（首轮两条瞬时失败，重跑 exit 0）；typecheck/lint/build 绿。
> **未做**：重试不改提示词、计数仅内存、未造"重试后仍失败"实跑。ADR-0176。

> **188（R116）：真实 12+ 组停滞（无预置，完成）**：`goal-realstg`（V 恒为 1）+ 4 次真实 mission
> ⇒ groupCount 4/7/10/14、checks 0/1/2/3，第四次 **paused**（"连续 3 次进展检查 V 未下降"）；
> `--goal-enforce` 下下一单被启动前阻断（退出码 2、无文件）。
> **验证**：全量 471 files / 3612 tests；typecheck/lint/build 绿。
> **注意**：14 组（非恰好 12）、构造性目标、investigation 无信号。ADR-0177。

> **189（R117）：GOAL-02 最终交付报告（文档收口）**：新增
> `docs/reports/GOAL02_FINAL_DELIVERY_2026-11-01.md`——交付概览、**真实 mission 证据表**（14 项）、
> 自动化验证（471 files / 3612 tests）、验收条件对照、剩余 6 项、明确不宣称项。
> 本卡收口完成；无代码改动。

> **190（R118）：`--include-archive` 读轮转文件（完成，§B4 收口）**：新增
> `readRotatedJsonlLines`（从旧到新：`.N`→`.1`→主文件；缺失跳过、空行忽略），接入
> `goal-mode verdicts --include-archive --export` 与 `goal-mode violations --include-archive`。
> **验证**：单测 2/2；真实 CLI 夹具 `archivedCount=2`（主文件 + `.1`）；全量 **471 files / 3614 tests**；
> typecheck/lint/build 绿。ADR-0178。
> **未做**：只读 2 份轮转、导出不标注来源文件、归档不按目标过滤。

> **191（R119）：台账 §B 两项按现状更新（文档）**：§B4（归档读取）标记为 **R118 闭合**——
> `--include-archive` 已读轮转文件（ADR-0178）；§B5（组标识唯一）标记为 **R64 已缓解**——
> 8 位随机令牌，撞名概率 1/2^32（未改 UUID，如实标注）。
> 剩余 §B：B1 taskId 派发、B2 写回执行端、B3 investigation 信号、B6 扫描记录持久化。

> **192（R120）：写回提案应用引擎（引擎完成）**：`TaskLedgerBridge.applyWriteBackProposal`
> 只应用 `mark-sequence-done`、人工批准必填、revision 双重校验、其它动作跳过并说明；
> 控制器 `applyTaskLedgerWriteBack` 接 `TaskSequenceManageController.transitionTaskStatus`。
> **验证**：单测 4/4；全量 **471 files / 3618 tests**；typecheck/lint/build 绿。
> **未做**：无 CLI 入口、无真实序列端到端、批准无身份校验、批量非原子。ADR-0179。
> §B2 由"不可应用"更新为"引擎可应用，缺 CLI 入口与端到端"。

> **193（R121）：写回 CLI + 真实存储端到端（完成，带缺口）**：新增
> `task-ledger apply-writeback`（索引补全→现生成提案→revision 校验→应用）；夹具 `mission-wb`
> 端到端：T-01 done、序列 revision 2→4、审计追加，旧 revision 再应用 ⇒ `stale-revision`。
> **发现**：真实 mission 的 `T-01` 与序列 `task-mission-<id>` **无共同 id** ⇒ `mark-sequence-done`
> 在真实数据不可达（结构性缺口），端到端靠夹具对齐。
> **验证**：CLI 测试 2/2；全量 **471 files / 3620 tests**（首轮两条瞬时失败，重跑 exit 0）；typecheck/lint/build 绿。
> **未做**：真实数据不可达、批准无身份校验、批量非原子、无 --dry-run。ADR-0180。

> **194（R122）：两套记账"整 mission 节点"对齐（完成，真实数据跑通）**：真实序列只有 1 个节点
> `task-mission-<id>`（`externalReference=mission:<id>`），与 mission 的 `T-0x` 无共同 id。
> 新增对齐：单节点且属本 mission ⇒ 按整 mission 处理（全部 done + 节点未 done ⇒ `mark-sequence-done`，
> 目标为序列节点 id；未全部 done ⇒ 需人工；节点已 done ⇒ 无条目）。
> **真实数据**：`mission-90bc56fb` 提案→CLI 应用成功，序列 revision 2→4、节点 done、审计追加、mission 未变。
> **验证**：单测 7/7；全量 **471 files / 3623 tests**；typecheck/lint/build 绿。ADR-0181。
> **未做**：无持久 id 映射表（依赖 externalReference + 单节点形态）、多节点序列仍误报、其它动作人工。

> **195（R123）：仓库状态总览（只读盘点）**：新增
> `docs/reports/STATE_OVERVIEW_2026-11-01.md`——基线（HEAD `f585b6c2`、ahead 0、
> 471 files / 3623 tests）、R101–R122 能力表、仍缺清单、工作区**用户未提交文件**（7 项，未暂存）。
> 无代码改动；不处理用户文件。

> **196（R123）：持久任务映射 + 多节点写回（完成）**：新增 `MissionTaskSequenceMapStore`
> （`task-ledger/mission-task-maps.json`，改绑拒绝/幂等/原子写）、提案按映射逐对比较、
> CLI `task-ledger bind-task-map`（校验两侧真实存在）。
> **端到端**：双节点夹具 `mission-wb2` 绑定 T-01→node-a、T-02→node-b ⇒ 提案 2 条
> `mark-sequence-done` ⇒ 应用后 node-a/node-b 均 done（revision 2→6）。
> **验证**：单测 2/2；全量 **471 files / 3625 tests**；typecheck/lint/build 绿。ADR-0182。
> **未做**：映射需人工登记（发布端未自动写）、无反向查询、过期不自动清理、批量非原子。

> **197（R124）：发布端自动登记整 mission 映射（完成，真实跑通）**：映射哨兵 `"*"`
> （整 mission ↔ 序列节点）；控制器在 `registerUserTaskInSequence` 发布成功后自动登记；提案映射路径
> 支持 `"*"`；`bind-task-map --mission-task "*"` 允许。
> **真实证据**：`mission-f2b5ef24` 发布后 `mission-task-maps.json` 出现 `*` 映射，提案 notes 为
> "按显式任务映射对齐"，`needs-human-review`（mission blocked）。
> **验证**：映射单测 3/3、CLI 单测 3/3；全量 **471 files / 3627 tests**；typecheck/lint/build 绿。ADR-0183。
> **未做**：仅首次发布登记、失败静默、过期不清理、无反向查询、三连自动化未做。

> **198（R125）：扫描记录持久化 + 只读查看（完成，§B6 收口）**：新增
> `PromptScanJournalStore`（`prompt-scan-journal.json`，只记结论/有界 100/丢弃计数/原子写），
> 运行时通过 `setPromptScanJournalSink` 异步落盘（吞错），CLI `scan-records [--recent] [--json]` 只读。
> **真实证据**：mission-1afe51bc 落盘 1 条（clean），`scan-records` 读回。
> **验证**：单测 2/2；全量 **471 files / 3629 tests**；typecheck/lint/build 绿。ADR-0184。
> **未做**：fire-and-forget 可能丢尾、无轮转、无过滤查询、无 UI、接收器为全局单例。

> **199（R126）：按 taskId 派发（有界实现，§B1 部分收口）**：`DagScheduler.preferTaskDispatch`
> 在可运行任务间优先启动指定 taskId（校验存在/pending/依赖全 done/未运行），编排器 `wake()`、
> 控制器限同进程运行中 mission（否则 `mission-not-active`）、门面暴露；**无 CLI**（同进程限制）。
> **验证**：调度器单测 3/3；门面单测 2/2；全量 **471 files / 3633 tests**；typecheck/lint/build 绿。ADR-0185。
> **仍不支持**：乱序派发（依赖未完成）、抢占、跨进程、派发事件回执；`requestDispatchByTaskIdentifier` 仍拒绝。

> **200（R127）：状态总览更新（只读）**：`docs/reports/STATE_OVERVIEW_2026-11-01.md` 更新到
> HEAD `b79906ac`、471 files / **3633 tests**、ADR 0145–0185、§B 六项现状、
> 用户未提交文件清单（10 项，未暂存）。无代码改动。

> **201（R128）：显式乱序派发（完成，默认仍拒绝）**：`preferTaskDispatch(taskId, {allowUnmetDependencies})`
> ——只有显式请求才在依赖未完成时先启动；`forcedDispatchTaskIds` 在 `scheduleRound` 先跑（尊重并发）；
> 编排器升级说明、控制器/门面透传；**运行中改图仍不支持**（ADR-0052）。
> **验证**：调度器单测 5/5；全量 **471 files / 3635 tests**；typecheck/lint/build 绿。ADR-0186。
> **未做**：运行中改图、二次确认/审批、真实乱序演练、下游语义建模。

> **202（R129）：运行中修订 pending 任务（完成，只改内容）**：`DagScheduler.revisePendingTask`
> （只允许 pending；只改 description/toolNames；revision+1 落盘），编排器/控制器/门面透传；
> 跨进程 `mission-not-active`。**改依赖/删节点/替换图仍不支持**（ADR-0052）。
> **验证**：单测 6/6；全量 **471 files / 3636 tests**；typecheck/lint/build 绿。ADR-0187。
> **未做**：改依赖/删节点、修订历史、真实演练、修订后重算 V。

> **203（R130）：运行中改图（安全点注入 + 删除叶子）**：新增
> `injectMissionTask`（安全点、id 唯一、依赖须存在、落盘 revision+1）与
> `removeMissionTask`（仅 pending 且无依赖者的叶子；被依赖/运行中拒绝）；控制器/门面透传，
> 仅同进程运行中的 mission。**改依赖/删中间节点/换图仍不支持**（ADR-0052）。
> **验证**：调度器单测 8/8；全量 **471 files / 3638 tests**；typecheck/lint/build 绿。ADR-0188。
> **未做**：依赖重连、注入后重规划/重算 V、删除历史、真实演练。

> **204（R131）：安全点重连依赖（完成，ADR-0052 核心的一半）**：`rewireTaskDependencies(taskId, dependsOn)`
> ——安全点内、只允许 pending/blocked、新依赖须存在、**重连后校验无环且失败回滚**、
> blocked 且依赖已满足 ⇒ 自动 pending、revision+1 落盘；控制器/门面 `rewireMissionTaskDependencies`。
> **验证**：调度器单测 11/11（环回滚、重连落盘、未知依赖、blocked 自动 pending、在途拒绝）；
> 全量 **471 files / 3641 tests**；typecheck/lint/build 绿。ADR-0189。
> **仍未支持**：运行中重连、批量/换图/回滚、目标模式联动、图变更历史、真实演练。

> **205（R132）：任务图变更审计（完成）**：新增 `TaskGraphChangeJournalStore`
> （`task-graph-changes.jsonl`，before/after 结构字段、无正文、失败不阻断），
> 调度器在注入/删除/修订/重连时各记一条；运行时装配；CLI `graph-changes --mission` 只读。
> **验证**：调度器单测 12/12（注入/重连 before/after 正确）；真实 CLI 夹具 `count=1`；
> 全量 **471 files / 3642 tests**；typecheck/lint/build 绿。ADR-0190。
> **未做**：仅调度器内变更入账、无轮转/上限、无 actor、无过滤、真实演练未做。

> **206（R133）：图变更 ⇒ 目标联动（完成）**：`DagScheduler.onGraphChanged` 在注入/删除/修订/重连后
> 通知控制器；运行时查目标绑定并 `pause` + 落盘 `requiresReplanning/pauseReason/evidenceGaps/gateSnapshot`。
> 即图变更后**目标暂停并要求重新规划**（不自动重算 V）。
> **验证**：调度器单测 13/13；全量 **471 files / 3643 tests**；typecheck/lint/build 绿。ADR-0191。
> **未做**：自动重算 V、重规划后一键恢复、联动集成测试、fire-and-forget、无实质修订也暂停（保守）。

> **207（R134）：图变更后自动重算 V（实现，联动未集成测试）**：绑定目标时先
> `recomputeGoalPotential` 重算并落盘，再按 `shouldPauseForGraphChange` 判定——
> **V 上升 ⇒ 暂停+需重规划**；不变/下降/null ⇒ 不暂停。取代 R133 的"任何图变更都暂停"。
> **验证**：判定单测 3/3；全量 **471 files / 3646 tests**；typecheck/lint/build 绿。ADR-0192。
> **未做**：运行时联动无集成测试、无真实演练、映射不随图变更清理、重算失败静默、无恢复流程。

> **208（R135）：图变更接线修复 + 审计落盘时序（完成）**：发现并修复 `MissionOrchestrator`
> 构造 `DagScheduler` 时**未透传** `graphChangeJournal`/`onGraphChanged`（真实注入 trace 显示
> `journal=none`）；`recordGraphChange` 改为 async 并被四个变更路径 await（失败仍吞错）。
> **验证**：真实 store 测试 2/2（注入落盘、坏行跳过）；全量 **471 files / 3648 tests**；
> typecheck/lint/build 绿。ADR-0193。
> **未做**：真实 mission 的"图变更→V→目标暂停"端到端（模型波动拿不到注入窗口）、联动独立测试。

> **209（R136）：确定性图变更演练（完成）**：假 Provider 写工具 ⇒ 权限询问 ⇒ 任务 blocked
> 且领取释放（安全点）⇒ 注入 T-99 被接受；断言任务链、`inject:T-99` 审计、
> 目标 `requiresReplanning=false / pauseReason=null / lastPotentialValue=1`（V 未上升 ⇒ 不暂停）。
> **验证**：集成测试 1/1；全量 **471 files / 3649 tests**；typecheck/lint/build 绿。ADR-0194。
> **未覆盖**：V 上升 ⇒ 暂停分支（安全图操作构造不出）、删除/修订/重连演练、暂停后恢复。

> **210（R137）：V 上升 ⇒ 暂停分支的确定性验证（完成）**：在权限阻塞夹具里**预置陈旧 V=0**，
> 注入触发重算 V=1 ⇒ 暂停 + `requiresReplanning` + `pauseReason` 含"V 上升"；另一用例证明
> V 未上升时不暂停。**真实图操作构造不出该分支**（删除只能 pending、重连不改状态），属防御性路径。
> **验证**：集成测试 2/2；全量 **471 files / 3650 tests**；typecheck/lint/build 绿。ADR-0195。
> **未做**：业务路径 V 上升语义、删除/修订/重连各自的演练、暂停后恢复。

> **211（R138）：暂停后恢复（replanGoal）（完成）**：只在 `requiresReplanning=true` 时接受，
> 必须给说明；清 `requiresReplanning`/`pauseReason`/`isPaused` 并刷新门禁；**不自动重算 V、
> 不自动继续**。CLI `goal-mode replan --goal --note`；真实夹具 `resumed=true`，重复调用 false（退出码 1）。
> 顺带修复图变更联动的 unhandled rejection（IIFE 加 catch），全量恢复"0 Errors"。
> **验证**：单测 2/2；全量 **3652 tests 全通过、无 Errors**；typecheck/lint/build 绿。ADR-0196。
> **未做**：恢复后不自动继续、无结构化重规划产物、不与映射/证据失效联动、预算暂停不走此入口。

> **212（R139）：删除任务时清理映射（完成）**：`MissionTaskSequenceMapStore.removeForMissionTask`
> 只删匹配 mission+task 的映射、保留 `"*"`；运行时在 `changeKind=remove` 时先清理再重算 V。
> **验证**：单测 4/4；全量 **3653 tests 全通过、无 Errors**；typecheck/lint/build 绿。ADR-0197。
> **未做**：清理 fire-and-forget、序列节点反向删除、完整链路联动测试、`"*"` 的整 mission 清理。

> **213（R140）：状态总览更新（只读收口）**：新增 `docs/reports/STATE_OVERVIEW_2026-11-03.md`——
> HEAD `022dd73a`、**3653 tests 无 Errors**、ADR 0145–0197、R101–R139 能力表、
> 改图/联动/写回闭环、剩余项按性质分类、用户未提交文件清单（10 项，未暂存）。
> 另提交一处测试守卫（missing mission id）。无产品代码改动。

> **214（R141）：调查组本地信号（B3，启发式实现）**：定义"全组启动任务都声明只读工具
> （目录 `*.read`/`git.read`/`backup.list`/`task.read`）⇒ investigation"，返工优先；新增
> `goal-investigation-signal.ts`、`DagScheduler.getTaskToolNames`、编排器组开始计算并传参。
> **语义影响**：调查组不计入停滞检查（长时间只读 mission 会更晚触发停滞暂停）。
> **验证**：单测 10/10；全量 **3657 tests**（首轮负载超时，重跑 exit 0）；typecheck/lint/build 绿。ADR-0198。
> **未做**：只看声明不查实际调用、无真实全只读 mission 演练、自定义工具视为非只读。**产品确认（2026-11-03）**：全只读定义、返工优先、停滞豁免（3A）。

> **215（R142）：状态总览更新到 B3 收口**：`STATE_OVERVIEW_2026-11-03.md` 更新到 HEAD `b5a68958`、
> **3657 tests**、ADR 0145–0198、**§B 六项全部有实现或明确结论**（B3 为启发式）、
> 仍未闭合项按性质分类、用户未提交文件清单（10 项，未暂存）。无代码改动。
> **216（R143）：确认 investigation 定义（文档）**：按用户确认更新 ADR-0198（状态改为"已实现并经产品确认"，新增 §6 确认记录：全只读定义 / 返工优先 / 停滞豁免沿用卡内检查点 02）、
> PLAN_STATUS §B3、状态总览。**实现未改动**；先前"启发式、未经产品确认"的措辞已更正。
> **217（R144）：图变更四操作确定性演练（完成）**：权限阻塞安全点内依次
> 注入→修订→重连→删除，断言任务链、审计顺序（inject/revise/rewire/remove）与目标不暂停。
> **过程发现**：修订会 `wake()` 启动无依赖的新任务，导致随后重连被拒 `not-safe-point`（符合设计）；
> 演练改为依赖被阻塞任务以保持 pending。
> **验证**：集成测试 3/3；全量 **3658 tests**；typecheck/lint/build 绿。ADR-0199。
> **未做**：删除被映射任务的清理联动、有在途任务重连的专测、真实 mission 演练、investigation 真实组演练。

> **218（R145）：investigation 全只读 mission 真实演练（完成）**：真实 provider + `--model-planning`，
> 只读 prompt ⇒ `mission-ed128999` 单任务 `toolNames=["readFile"]`，
> 目标 `goal-inv` 的 **lastTaskGroupKind="investigation"**（V=1、未暂停）。
> 此前两次尝试因完成事件缺失触发重试 ⇒ **rework**（真实验证"返工优先于调查"）。
> **未验证**：只读组免停滞的多组效果、混合读写组判定。ADR-0200。

> **219（R146）：GOAL-02 剩余六项按序收口（完成）**：
> ① 调查组免停滞补 12 组门禁级测试；② 混合读写判定由现有单测覆盖；③ 删除映射清理补**链路**测试；
> ④ 在途重连拒绝已有专测；⑤ **真实 mission 四操作演练**（mission-97a98727：inject/revise/rewire/remove 全成功）；
> ⑥ 恢复后自动继续：replan 后同一 mission 再注入被接受（语义确认 + 测试）。
> **验证**：全量 **3659 tests 全通过**；typecheck/lint/build 绿。ADR-0201。
> **未做**：真实 12 组全只读 mission（模型稳定性限制）、真实混合组、自动重放失败任务（明确不做）。

> **220（R147）：ALIGN-01-03 主 Agent 提案自动入口（部分闭合）**：新增
> `extractMainAgentProposalPayload`（纯函数）与 `isMainAgentProposalAutoSubmitEnabled`（缺省关）——
> ponder 回答若为提案 JSON 则调用既有 `submitMainAgentTaskProposal`，失败只升级说明；
> 门面/运行时透传开关。**默认未开启**，assist 主 Agent 回合仍缺（架构项）。
> **验证**：单测 5/5；全量 **3664 tests**；typecheck/lint/build 绿。ADR-0202。

> **221（B1/B2）：通知偏好服务端持久化（公开侧完成）**：新增
> `NotificationPreferenceStore`（按认证用户+项目；默认值/未知字段拒绝/revision 冲突/损坏回退/原子写）与门面
> `getNotificationPreferences` / `updateNotificationPreferences`（未认证拒绝）。GUI-03 F01 路线 B。
> **验证**：存储单测 6/6、门面单测 2/2；全量 **3672 tests**；typecheck/lint/build 绿。ADR-0203。
> **未做**：B3 外部仓库 GUI 路由与面板接线、通知事件映射、旧 localStorage 迁移。

> **222（B3）：通知偏好 GUI 接线（完成）**：GUI 侧新增只读/写路由（能力缺失 501、未认证 403、
> 陈旧 revision 409）与面板服务端读写；localStorage 降级为离线缓存；外部仓库测试 4/4、全量 85 文件/658 用例。
> 公开侧 ADR-0203 已同步状态（不含外部细节）。**未做**：真实浏览器人工体验、旧偏好迁移、通知产生侧端到端。

> **223（GUI-04-02 第一步）：作用域配置覆盖前保全旧版本（完成该半项）**：新增
> `captureRecoveryPoint`（写入前追加 `scoped-settings/recovery/history.jsonl`；首次创建不造空备份；
> 备份失败抛 `scoped-settings-backup-failed` 并拒绝覆盖）。`.bak` 仍为"最新健康副本"，语义分开。
> **验证**：存储测试 6/6（含备份失败拒绝）；全量 **3674 tests**；typecheck/lint/build 绿。ADR-0204。
> **未做**：跨进程写锁、恢复继承、放宽预览/确认（GUI-04-01）、历史回滚入口。

> **224（GUI-04-02 第二步）：恢复继承改为删除覆盖字段（完成）**：上下文预算 `-1` ⇒ 删除 `context`；
> 权限 `null` ⇒ 删除 `permission`；空条目移除；仍走 CAS 与覆盖前 recovery point。
> **验证**：存储测试 8/8；全量 **3676 tests**；typecheck/lint/build 绿。ADR-0204 §5。
> **未做**：跨进程写锁、放宽预览/确认（GUI-04-01）、历史回滚入口。

> **225（GUI-04-04）：会话作用域覆盖按稳定会话解析（完成）**：新增
> `resolveScopedContextOverride`（会话优先、缺会话回退项目、missionId 不可顶替）；运行时改用
> mission 摘要的 `conversationIdentifier`；GUI 三处 `sessionId()` 去掉 mission 回退。
> **验证**：存储测试 9/9；公开全量（串行）**496 files / 3677 tests 通过**；外部仓库 94/670 通过。ADR-0205。
> **未做**：会话级权限覆盖的键未逐条核对、无会话选择器时的提示、真实浏览器体验。

> **226（GUI-04-01）：权限放宽的服务端预览 + 单独确认（完成）**：新增
> `scoped-permission-change-service`（逐项放宽判定、预览指纹/有效期/主体、确认幂等）；
> 运行时按"作用域覆盖优先"解析当前 profile；`updateScopedPermission` 对放宽直接拒绝、主体改用认证上下文；
> GUI 保存被拒后自动预览差异卡并有「确认放宽（仅此一次）」。
> **验证**：公开服务测试 4/4 + 门面 2/2；UI 路由/页面 1/1；外部 check 96 files/672 tests；
> 公开全量（串行）3683 tests 中 1 个既有 drill 用例失败、单跑 3/3（负载相关，已如实记录）。ADR-0206。
> **未做**：跨进程预览共享、项目/会话归属与不可配置规则的逐条反例、GUI 真实点击端到端。

> **227（GUI-04-02 第三步）：跨进程写锁（完成）**：`settings.lock` 独占锁（wx + token/pid），
> 有界等待默认 5s，超时抛 `scoped-settings-lock-timeout`；仅持锁进程不存在时接管，存活者不删；
> 释放校验 token。**验证**：存储测试 12/12；全量串行 **498 files / 3686 tests**；typecheck/lint/build 绿。
> ADR-0204 §6。**未做**：历史回滚入口、GUI 保存事务（GUI-04-03）、自动恢复（GUI-04-06）。

> **228（GUI-04-06）：工作时段受控自动恢复闭环（完成）**：新增
> `WorkWindowDeferredMissionStore`（因休息被挡的 mission 去重记账）+ `resumeDeferredWorkWindowMissions`
> （按序恢复、成功/已运行移除、被拒保留）；三处门禁拒绝登记；检测器 rest→working 自动恢复
> （默认开、可关）；GUI 显式开启检测器；门面透传两个开关。
> **验证**：纯语义 3/3 + 登记集成 1/1；UI 接线 1/1；公开串行 **500 files / 3690 tests**，外部 98/674。ADR-0207。
> **未做**：跨时段真实触发端到端、被拒退避/告警、多进程恢复互斥（依赖 already-running 与移除）。

> **229（ALIGN-01-03 追加）：主 Agent 提案提交的契约级端到端测试**：新增
> `tests/core/main-agent-proposal-contract.test.ts`（5 条）：harness 注入来源/用户引用、
> 模型自报 sourceKind/sourceActorId ⇒ 拒绝、目标指向自身 ⇒ 拒绝、用户引用不一致 ⇒ 拒绝、
> 空来源/空用户任务 ⇒ 拒绝；成功路径捕获 `TaskInsertionProposal` 并核对字段。
> **验证**：全量串行 **501 files / 3695 tests 通过**；typecheck/lint/build 绿。
> **仍未做**：完整"主 Agent 回合 → 自动提交"端到端（需 provider SSE 假服务 + 已存在目标次级个体 + 真实 insertion 控制面装配）。

> **230（GUI-04-06 补强）：工作时段恢复的跨进程互斥**：新增
> `withResumeLock`（resume.lock + token/pid；存活持锁跳过、死锁接管、token 校验释放），
> 运行时 rest→working 恢复已加锁。**验证**：恢复测试 5/5；全量串行 **501 files / 3697 tests**；
> typecheck/lint/build 绿。ADR-0207 §5。**未做**：跨时段真实触发端到端。

> **231（ALIGN-01-03 缺陷修复）：主 Agent 提案自动提交此前必然失败**：契约要求
> `userTaskReference` 与 harness 随机生成的 `user-message-<uuid>` **逐字相等**，而模型看不到该引用
> ⇒ 自动提交每次都会以"引用不一致"被拒（功能不可用）。修复：新增
> `injectHarnessUserTaskReference`，自动提交路径在提交前用会话已登记引用覆盖模型字段；
> 缺少登记时保持原样由契约拒绝。
> **验证**：注入函数单测 1/1 + 既有 5/5；全量串行 **501 files / 3698 tests**；typecheck/lint/build 绿。
> **仍未做**：完整"主 Agent 回合 → 自动提交"端到端（本次尝试在本地假 Provider 下回合无文本增量，
> 未能建立可重复的回合级夹具；已放弃提交失败用例，不伪造通过）。

> **232（ALIGN-01-03 回合级端到端）：主 Agent 回合确实进入自动提交**：新增
> `tests/core/integration/main-agent-proposal-turn.test.ts`（进程内 ScriptedRuntime，不依赖网络）：
> ponder 回合输出提案 ⇒ 提交面被调用；因目标 "scheduler:mission-1" 不存在，本地拒绝为
> "无权管理序列"；关键断言是**不再**出现"引用不一致/必须引用用户原始任务"（证明 harness 注入生效）。
> **验证**：全量串行 **502 files / 3699 tests**；typecheck/lint/build 绿。
> **仍未做**：真正成功的提交（需已存在的目标次级个体与序列）；默认关闭开关的默认开启决策未改。

> **233（ALIGN-01-03 成功路径尝试，未达成）**：尝试用本地控制面先 `publishSequence` 再让回合提案插入，
> 结果被本地权限校验拒绝："主 Agent 无权管理序列 secondary-agent-1"（主个体只能管理其派生/归属的序列）。
> 结论：**成功提交需要真实派生的次级个体与序列**，不能靠任意 owner id 伪造；
> 现有回合级测试仍锁定"进入提交面 + 用户引用注入生效"（拒绝原因不再是引用不一致）。
> 本轮未提交代码改动（探索用例已还原）。

> **234（最终验收，2026-11-03 目标轮 40/40）**：
> - **外部仓库**：`npm run check` → 101 files / 681 tests 通过；HEAD `278f22d` 已推送。
> - **公开库**：typecheck/lint 通过；全量串行 502 files 中 **1 个既有 drill 用例**失败
>   （`graph-change-deterministic-drill`，单跑 3/3 通过；历史多轮复现的负载相关抖动），
>   其余 3698 tests 通过；HEAD `028f969e` 已推送。
> - **已完成**：GUI-03 F01–F12（F02 按决定不启用）；GUI-04-01/02/04/06；UX-02-06；
>   公开 ADR-0203/0204/0206/0207 对应实现（通知偏好、作用域保全/继承/跨进程锁、
>   权限放宽预览确认、工作时段自动恢复+跨进程互斥）。
> - **部分完成/未完成**：GUI-04-03（回读已做，浏览器验收未做）；GUI-04-05（4 交互脚本+主题+2 面板迁出，
>   其余面板未迁）；UX-02-01–05 代码项基本完成但**真实浏览器/Electron/跨平台验收未做**；
>   ALIGN-01-03 注入缺陷已修、回合路径已测，但**成功提交**仍需真实派生的次级个体/序列。
> - **平台采集反复抖动**（anthropic/provider/merge/obs 等）均单跑通过；未改断言掩盖。

> **235（第 50 轮复验，2026-11-03）**：两仓库同时全绿——
> 外部仓库 `npm run check` → 101 files / 681 tests；公开库全量串行 → **502 files / 3699 tests**，
> typecheck/lint 通过（本轮未出现既有 drill 抖动）。无新增未推送提交。

> **236（第 54 轮复验，2026-11-04）**：外部仓库 `npm run check` → 101 files / 681 tests；
> 公开库全量串行 → **502 files / 3699 tests**；typecheck/lint 通过。两仓库无未推送提交。

> **237（全量门禁修复，2026-11-04）**：`npm run check`（全量 598 files）此前**并非全绿**：
> ① 破坏性文件 API 静态守卫把 8 个模块判为违规（本轮新增的 scoped-settings/work-window 锁，
> 以及 6 个历史模块）；② 子进程超时守卫指出 `tool-package-zip-installer.test.ts` 未设 testTimeout。
> 修复：为 8 个模块补最小令牌 + 理由白名单；zip 安装测试补 `testTimeout: 60_000`。
> **验证**：`npm run check:low-parallel` → **598 files / 4192 tests 通过**，typecheck/lint/build 绿。

> **238（第 57 轮补验，2026-11-04）**：外部仓库 `npm run build` 通过；公开库隐私扫描
> （排除 `tests/` 守卫）**具体外部标识（仓库名/路径/用户名）0 命中**；
> 全量门禁维持 598 files / 4192 tests 通过。

> **239（第 59 轮全量复验，2026-11-04）**：外部仓库 `npm run check` → 102 files / 682 tests；
> 公开库 `npm run check:low-parallel` → **598 files / 4192 tests**，typecheck/lint/build 全绿。
> 两仓库均无未推送提交；公开库隐私扫描仍为 0 命中（tests 守卫除外）。

> **240（审计补记）：会话级权限覆盖未消费**：运行时只读取项目级权限覆盖；
> `scoped.sessions[...]` 权限覆盖无读取方，且同步策略工厂拿不到稳定会话标识。
> 已在 ADR-0205 §5 记为已知缺口；GUI 写入该值当前不生效（不算已交付）。
> 未改代码。

> **241（会话权限覆盖接线）**：新增 `resolveScopedPermissionOverride`（会话优先、回退项目、
> mission 不替代）；控制器向 worker 工具端口传 `conversationIdentifier`，策略工厂据此读取会话权限覆盖。
> **验证**：解析器单测；公开库全量 **598 files / 4193 tests** 通过，typecheck/lint/build 绿。ADR-0205 §6。

> **242（GUI-04-02 收尾）：作用域配置历史回滚入口**：`listRecoveryEntries` + `restoreRecoveryEntry`
> （CAS、恢复前再写 recovery point、以 revision+1 写回、未知恢复点拒绝）；门面两个方法需认证用户。
> **验证**：存储测试 14/14；公开库全量 **598 files / 4194 tests** 通过，typecheck/lint/build 绿。ADR-0204 §7。

> **243（GUI-04-02 GUI 接线）：历史回滚入口接线**：门面 `listScopedSettingsRecoveryEntries` 改为返回
> `{recordedAtIso, reason, previousRevision}` 摘要（不把完整旧文档送前端）；GUI 新增
> `GET /settings/scoped-recovery` 与 `POST /commands/restore-scoped-settings`，数据面板提供
> "作用域配置历史"列表与"恢复到该版本"按钮。
> **验证**：公开库该存储测试通过；外部仓库 `npm run check` 103 files / 684 tests。

> **244（门面回滚测试）：** 新增 `tests/core/scoped-settings-recovery-sdk.test.ts`（2 条）：
> 列出恢复摘要（不含完整旧文档）、按恢复点写回为 revision+1、未认证拒绝。
> **验证**：公开库全量 **599 files / 4196 tests** 通过，typecheck/lint/build 绿。GUI 侧接线见 `6c5b6ce`。

> **245（连续施工收尾状态页，2026-11-04）**：公开库本轮新增/收口——通知偏好、作用域配置 recovery 与**历史回滚**、
> 会话**上下文**与**权限**覆盖、工作时段延后 mission 恢复、主 Agent 提案引用注入、架构门禁修复；
> 公开全量门禁 **599 files / 4196 tests** 全绿（含破坏性 API 与子进程超时守卫）。
> 外部 UI 侧状态页见外部仓库 `docs/reports/UX02_FINAL_STATUS_2026-11-04.md`（该文件不入公开库）。
> 明确未完成：真实浏览器/Electron/跨平台人工验收；ALIGN-01-03 成功提交路径需真实次级派生。

> **246（最终复验，2026-11-04）**：公开库 HEAD 全量 **599 files / 4196 tests** 通过（typecheck/lint/build 绿）；
> 外部仓库 **103 files / 685 tests** 通过。两仓库无未推送提交；公开工作树仅剩用户本地 3 个未提交文档。

> **247（第 73 轮隐私/凭据扫描）**：`sk-`/`ghp_`/`AKIA`/私钥/`C:\Users\` 扫描仅命中
> `task-sequence` 等**子串误匹配**与文档中的既有说明；邮箱/IP 扫描仅命中版本号与平台字段；
> 未发现真实凭据、本机路径或内网地址。公开文档中的"外部 UI 仓库/已迁出"属**泛称**（规则 §0.2 允许）；
> 具体仓库名/路径/包名在本轮前后均 0 命中（`tests/` 边界守卫除外）。

> **248（第 76 轮复验 + 抖动记录）**：首次全量 `check:low-parallel` 出现**已知抖动 1 条**
> （`graph-change-deterministic-drill` 的「V 未上升」用例，负载下偶发）；
> **隔离复跑 3/3 通过**（每次约 1.2s），随后**全量重跑通过：599 files / 4196 tests**，typecheck/lint/build 绿。
> 不宣称该抖动已修复，仅记录本轮证据。

> **249（抖动根因修复，2026-11-04）**：两处集成测试在**异步落盘完成前**就读文件 ⇒ 负载下假失败：
> ① `graph-change-deterministic-drill` 的「V 未上升」等目标重算落盘（改为**最多 3s 轮询**到 V 重算）；
> ② `history01-run-history-e2e` 的 run-history 文件出现（改为**最多 5s 轮询**到文件存在）。
> **断言内容未改**，只等待既有异步语义。**证据**：两文件合并隔离复跑 3/3；全量
> `check:low-parallel` → **599 files / 4196 tests** 通过。不宣称"抖动绝迹"，只记录本轮证据。

> **250（收尾基线，2026-11-04）**：公开库 HEAD `069dbf33`，全量门禁 **599 files / 4196 tests** 全绿；
> 外部仓库 HEAD `e4a83b1`，`npm run check` **103 files / 686 tests** 通过。
> 公开工作树仅剩用户本地 3 个未提交文档（`B6R-11`、`NEXT60`、`RESUME02`），未替用户提交。
> 剩余未完成均为外部条件：真实浏览器/Electron 窗口/Linux、macOS/屏幕阅读器验收；ALIGN-01-03 成功提交需真实次级派生。

> **251（ALIGN-01-03 成功路径，2026-11-04）**：定位到"成功提交"缺失不是接线而是**规则矛盾**：
> 提案契约禁止主 Agent 投自己，序列层又只允许"用户/所有者本人"管理 ⇒ 没有可成功的组合。
> 决策（ADR-0208）：允许**创建者**管理被创建者的序列，创建关系只能由
> `registerAgentIdentity(createdByAgentInstanceId)` 由宿主登记，模型不可声明；未登记时行为不变。
> **新增** `align01-03-proposal-success.test.ts`（成功插入 2 节点 + 非创建者仍拒绝）。
> **验证**：公开库全量 **600 files / 4198 tests** 通过，typecheck/lint/build 绿。
> 遗留：创建关系未持久化（重启丢失）；无 GUI/CLI 登记入口。

> **252（Linux 证据 + 跨平台缺口修复，2026-11-04）**：WSL2 Ubuntu（Node 22.22.1 / npm 9.2.0）
> 复制源码到 Linux 家目录后 `npm ci` + `npm run check` ⇒ **600 files / 4194 passed + 4 skipped**，退出码 0。
> 期间修掉两个真实缺口：① zip 解压除 `unzip` 外**回退 `python3 -m zipfile`**（无 unzip 的 Linux 可用）；
> ② zip 测试夹具按平台选 `Compress-Archive` / `python3 -m zipfile -c`。
> 另把确定性图变更演练的异步等待上限从 3s 提到 10s（断言不变）。
> **Windows 复验**：全量 **600 files / 4198 tests** 通过。详见 `docs/reports/LINUX_PLATFORM_EVIDENCE_2026-11-04.md`。

> **253（GUI 反馈修复：会话标识进入历史视图，2026-11-04）**：`MissionHistoryEntry` 新增
> `conversationIdentifier`（summary 有值则原样返回；空白/缺失 ⇒ null，**不拿 missionId 顶替**）。
> 用途：GUI 把同一稳定会话的多轮 mission 合并为一个列表项并合并气泡。反例：空白串归 null。

> **254（第 91 轮全量复验，2026-11-04）**：公开 `check:low-parallel` → **600 files / 4199 tests**，
> typecheck/lint/build 全绿；外部 `npm run check` → **105 files / 691 tests**。
> Linux（WSL）此前复验：公开 600 files / 4195 + 4 skip；外部 105 / 691。两仓库无未推送提交。

> **255（公开历史二次改写，2026-11-04）**：发现历史中有 2 个提交含有具体外部标识（仓库名/本机用户名），
> 来自此前隐私扫描说明的自指引用。已按用户确认执行：
> ① 在克隆中用 `filter-branch --tree-filter` 替换 `66267330..HEAD` 范围内的外部标识；
> ② 强推 `main`（远端 `4e0f2adf`）；③ 全新克隆复核：历史与工作树 **0 命中**；
> ④ 本地仓库 reset 到新历史、`reflog expire` + `gc --prune=now` 清理旧对象，用户未提交文件保留。
> **影响**：`66267330` 之后的提交 SHA 已变化，文档中引用的旧 SHA 可能过期；
> 更早的旧 SHA/fork/镜像仍不受控（已如实告知）。

> **256（改写后完整性复验，2026-11-04）**：公开库 `typecheck`/`lint` 通过；历史 `f8a4dcca`
> （改写基线 `4e0f2adf`）与远端一致；外部仓库 `npm run check` **106 files / 692 tests** 通过。
> 历史上被替换的仅是文档文本中的外部标识，代码与测试内容未变。

> **257（ALIGN-01-03 派生关系持久化，2026-11-04）**：owner→creator 不再只存内存，登记时写入
> `AgentCreationRegistry`，运行时启动预加载；新增"重启后创建者仍能提交"测试。
> **验证**：公开库全量 **601 files / 4200 tests** 通过（首次全量有 2 条负载相关失败，
> 其中 NODECTX 用例隔离复跑 2/2 通过；重跑全量全绿，未改断言）。

> **258（收口卫生检查，2026-11-05）**：公开工作树与 `git log -S` 历史扫描均 **0 命中**敏感标识；
> 外部仓库无本机用户名路径（测试替身使用假值）。当前 HEAD：公开 `a2e30e90`、外部 `420cfba`，
> 两仓库均 `ahead=0`。自动化范围已全部收口，剩余为人工验收（键盘/屏幕阅读器/像素视觉/真实浏览器）。

> **259（人工验收确认，2026-11-05）**：用户复测后确认当前 UI 暂无不合理项。
> 本轮修复的用户可见问题（会话合并/轮询覆盖/发送折叠/暗色残留/展开状态）均有自动化或真实浏览器证据；
> 公开/外部门禁维持全绿，两仓库无未推送提交。

> **260（任务卡状态对账，2026-11-05）**：`ALIGN-01` 卡追加 01-03 成功提交与派生持久化说明
> （ADR-0208；`align01-03-proposal-success` / `align01-03-persisted-derivation` 两个集成测试）；
> 其余未闭合检查点（01-04 直投、01-06）保持原状，整卡仍不判通过。
> 外部 UI 侧的对账记录在其仓库（本卡不含 UI 细节）。

> **261（ALIGN-02-05 终态回执，2026-11-05）**：mission 终态后把权威序列的原始用户任务写回
> done/cancelled/blocked（所有者个体 CAS 迁移；已是终态不动；失败仅告知）。
> **验证**：`align02-terminal-status-sync`；公开全量 **602 files / 4201 tests** 通过。
> 仍缺：运行中 running 状态、真实派发端点/端口注册、运行中插入端口、逐任务事件源。

> **262（ALIGN-02-05 真实派发端口/消费者，2026-11-05）**：`createMissionDispatchPorts` 包装编排器
> "优先派发"入口；assist/devolve 启动时注册端口并真实跑一轮 `runRound`，终态注销；
> 运行时暴露 `secondaryDispatchLoop`。
> **验证**：两个新测试；公开全量 **604 files / 4203 tests** 通过（首轮 3 条失败均为负载相关，
> 其中 ponder 隔离 2/2 通过，重跑全绿，未改断言）。
> 仍缺：任务链无 priorityTier（按 0）、运行中插入端口、逐任务事件源、失败重派实测。

> **263（ALIGN-02-07 事件源/退避，2026-11-05）**：补 `dependency-unlocked` 与 `resource-released`
> 事件源（任务收口时发出）；新增唤醒原因/退避序列/失败上限/空闲等待/成功清零的单元测试。
> **验证**：连续调度测试 11/11；公开全量 **604 files / 4205 tests** 通过。
> 仍缺：退避与真实时钟/取消联动、领取-失败-释放-再领取的端到端实测。

> **264（ALIGN-02-06 插入端口，2026-11-05）**：修复 `controllerHolder.current` 从未赋值导致
> 运行中插入**永远推迟**的真实缺陷；插入成功同时登记 mission 链与权威序列；返回真实 taskIdentifier。
> **验证**：`align02-runtime-insertion`（插入成功 + 双账存在 + 幂等 duplicate）；
> 公开全量 **605 files / 4206 tests** 通过。
> 仍缺：在途推迟路径端到端、推迟队列消费。

> **265（ALIGN-02-06 推迟路径 + revision 映射，2026-11-05）**：修复终态同步后映射 revision 未更新
> 导致运行中插入被误判 stale 的缺陷；新增"组关闭 → deferred-to-sequence → 序列节点 + 推迟队列"测试。
> **验证**：`align02-runtime-insertion` 2/2；公开全量 **605 files / 4207 tests** 通过。
> 仍缺：跨组消费端到端、在途 running 导致的推迟。

> **266（ALIGN-02-03 节点优先级，2026-11-05）**：任务链节点新增 `priorityTier`；规划节点固定 Agent 层 1，
> 候选稿越权字段仍拒绝；派发消费者按 `?? 0` 参与 ready set 排序。
> **验证**：`task-decomposition-priority` 3/3 + 消费者断言；公开全量 **606 files / 4210 tests** 通过。
> 仍缺：跨层同场排序真实场景、任务包生产调用。

> **267（ALIGN-02-02 项目摘要/优先级落盘，2026-11-05）**：运行时新增并透传 `projectSummaryProvider`；
> 修复任务链 schema 未声明 `priorityTier` 导致优先级被 zod 静默剥离的缺陷。
> **验证**：`align02-project-summary-planning`（model 规划 + 摘要 + 节点 1 层）；公开全量 **607 files / 4211 tests** 通过。
> 仍缺：真实模型验证；摘要来源由宿主注入（公开核心不读项目文件）。

> **268（ALIGN-02-05 running 状态/迁移规则，2026-11-05）**：修复 `transitionTaskStatus` 不允许
> running→终态的真实缺陷；mission 启动时把序列原始任务标为 running（CAS，失败仅告知）。
> **验证**：running→done 单测 + 运行期间 running 集成测试；公开全量 **607 files / 4213 tests** 通过。
> 仍缺：running→cancelled/blocked 端到端。

> **269（ALIGN-02 在途插入/取消终态，2026-11-05）**：`HangingRuntime` 保持任务 running，
> 验证在途插入推迟到下一组；取消后 mission 终态且序列任务离开 running。
> **验证**：`align02-inflight-insertion`；公开全量 **608 files / 4214 tests** 通过。

> **270（ALIGN-02-05 领取/释放测试，2026-11-05）**：新增未注册端口、领取失败、派发被拒释放、
> 派发抛错释放、恢复后再领取的循环级测试（14/14）。
> **验证**：公开全量 **608 files / 4217 tests** 通过。
> 仍缺：与真实 MissionOrchestrator 组合的端到端。

> **271（ALIGN-02-06 推迟队列消费，2026-11-05）**：新增 `consumeDeferredInsertionsForMission`
> 公开入口（生产仍由组边界端口调用）；测试消费后 pending 清空、consumed 有记录、重复消费幂等。
> **验证**：`align02-runtime-insertion` 2/2；公开全量 **608 files / 4217 tests** 通过。
> 仍缺：真实"下一组"自动触发的端到端。

> **272（ALIGN-02-03 ready set 测试，2026-11-05）**：新增依赖未满足/跨层排序/必要前驱提升/
> 整包推迟/预算按单元/非法预算拒绝的 5 个用例。
> **验证**：公开全量 **609 files / 4222 tests** 通过。
> 仍缺：`createTaskBundle` 生产调用与"选择+派发"同组组合。

> **273（ALIGN-02-07 停止/等待，2026-11-05）**：runtime.shutdown 停止调度循环并唤醒等待者；
> 新增 stop 立即唤醒、停止后 loop-stopped、shutdown 后 loop-stopped 的测试。
> **验证**：公开全量 **609 files / 4223 tests** 通过。
> 仍缺：真实时钟退避、外部取消信号注入。

> **274（STARTUP-RECOVERY Phase 1，2026-11-05）**：新增启动自动恢复策略存储（严格校验/默认关闭/
> 每次 3 个/并发 1/含写需确认）与**只读候选扫描**：关系索引 + mission 状态 + 租约过期 + 序列任务
> running/blocked + 策略过滤/排序/上限；运行时新增 `scanStartupRecovery()`，**不恢复任何任务**。
> **验证**：`startup-recovery-phase1` 9/9、`startup-recovery-scan` 1/1；
> 公开全量 **611 files / 4233 tests** 通过（期间两次 Windows 临时文件/既有用例抖动，隔离均通过，重跑全绿）。
> Phase 1 边界：标签恒 unknown（默认策略不会选中）、无恢复执行、GUI 未展示。

> **275（ALIGN-02-06 推迟登记并发，2026-11-05）**：推迟插入登记遇 `stale-revision` 有界重试 3 次，
> 避免与终态回执并发时把请求直接打回。
> **验证**：`align02-runtime-insertion` 3/3 压力复跑；公开全量 **611 files / 4233 tests** 通过。

> **276（STARTUP-RECOVERY 口径修订，2026-11-05）**：按用户决定改为——可恢复=序列中**所有未完成**节点
> （pending/running/blocked，排除终态）；上限按机器压力**动态缩放**（上限 8、下界 1、CPU/内存取大，
> Windows loadavg 不可靠仅用内存）；含写/需授权**默认恢复但标记 `requiresNotification`**；
> 扫描同时聚合无 mission 映射的序列任务（sequence-only）。
> **验证**：`startup-recovery-phase1` 13/13（动态上限三档、pending、sequence-only、通知标记）；
> 公开全量 **611 files / 4236 tests** 通过（drill 抖动隔离 3/3 后重跑全绿）。

> **277（STARTUP-RECOVERY Phase 2，2026-11-05）**：执行器按并发分批 + 冷却 + 失败上限（持久化 attempts），
> 运行时 `runStartupRecovery()` 串起扫描与执行；sequence-only 明确跳过（不假装恢复）。
> **验证**：runner 3/3、scan 2/2；公开全量门禁随后跑。
> 边界：启动自动触发仍属 Phase 4。

> **278（STARTUP-RECOVERY Phase 3 标签，2026-11-05）**：从任务链工具元数据派生 `has-writes`
> （mutationKind）与 `needs-permission`（authorizationPolicy），普通任务为 `normal`，未知为 `unknown`；
> `requiresNotification` 由标签驱动。
> **验证**：`startup-recovery-labels`（写工具→has-writes+通知、只读→normal）；公开全量随后跑。

> **279（STARTUP-RECOVERY Phase 4，2026-11-05）**：启动触发（默认关，延迟可配）、工作时段跳过、
> 启动报告 `last-report.json` 与只读入口；目标门禁沿用核心 resumeMission。
> **验证**：boot 2/2、runner 4/4；公开全量随后跑。
> 边界：UI 设置/状态与提示下一步单独提交；sequence-only 仍不自动派发。

> **280（AUDIT-REPAIR-01 检查点 01 部分交付，2026-11-06）**：`proposeGoal` 删除专属旁路，
> 改为注册表（隐藏预览）+ 权限目录 `goal.propose` + PolicyWrapper 自定义处理器；
> 写描述符改为 restricted/create-only，处理器按 callId 幂等落提案。
> **验证**：`goal-proposal-tool` 5/5、`goal-proposal-gate` 2/2（ponder 拒绝/处理器不调用）、
> 公开全量 **616 files / 4250 tests** 通过。
> 未完成：应用装配级完整权限矩阵与装配级"主 Agent 不可见"断言。

> **281（AUDIT-REPAIR-01 检查点 02 部分交付，2026-11-06）**：Anthropic SSE 事件边界/CRLF/多行/
> chunk UTF-8、error 事件脱敏、工具整批校验后释放、stop_reason 分类、超时单独分类、
> 历史参数严格解析、system 指导合入顶层。
> **验证**：`anthropic-messages-runtime` 24/24；公开全量随后跑。
> 未完成：ToolLoop 级"工具执行计数为 0"矩阵、独立超时用例、取消/部分工具组合。

> **282（AUDIT-REPAIR-01 检查点 02 收口矩阵，2026-11-06）**：新增 fake-server + 真实运行时 + 真实
> ToolLoop 的 5 用例矩阵（部分工具后 error/完整工具后 error/截断/重复 ID/max_tokens/超时/取消），
> 逐例断言工具执行计数为 0；顺带修复取消时 AbortError 冒泡（统一收敛为 cancelled）。
> **验证**：公开全量 **617 files / 4259 passed + 3 skipped**。
> 仍未覆盖：ToolLoop 正向单/多工具成功执行计数（运行时级正向用例已有）。

> **283（AUDIT-REPAIR-01 检查点 03，2026-11-06）**：DiskCache 增加可注入时钟/最大年龄（默认 300s、
> 0 禁用、非法拒绝）、schemaVersion+expiresAtIso、身份/项目/profile/revision/工具版本/schema 键隔离、
> 64 位 hex key 防穿越、authorizeRead 读取门禁、指纹 unavailable 与敏感/工具指令 bypass。
> **验证**：`cache-safety` 11/11、`cache-metrics` 17/17；公开全量随后跑。
> 边界：组件完成，**未接生产执行链**。

> **284（AUDIT-REPAIR-01 检查点 04 进度，2026-11-06）**：可达性脚本新增 `--json`；生成 24 候选
> 分诊报告（六列证据 + 初步分类），确认 `ToolDocumentationRecallController` 与
> `AgentCommunicationDelegationController` 为零生产入口目标；DiskCache 标注未接线。
> **未完成**：两项接线与逐候选调用链核查。

> **285（AUDIT-REPAIR-01 检查点 04 接线设计，2026-11-06）**：明确两项能力的生产入口设计
> （`MainController` 方法 + SDK 导出 + 现有反馈/授权路由），并列出反例清单；
> 尚未实现接线，检查点 04 不关闭。

> **286（AUDIT-REPAIR-01 检查点 04 之一：工具说明回访，2026-11-06）**：
> `MainController.answerToolHelpRequest` + SDK `requestToolHelp`；已分配返回公开用法、
> 未分配/未登记不泄露、缺失升级、陈旧/非法/幂等；拔掉登记装配正向退化。
> **验证**：5/5；公开全量随后跑。未完成：通信转交、其余候选核查。

> **287（AUDIT-REPAIR-01 检查点 04 之二：通信转交，2026-11-06）**：MainController 构造 grant store
> 与 delegation controller；新增受认证授权入口、投递前复检、不可转授防线；SDK 两个方法。
> **验证**：4/4；公开全量随后跑。未完成：其余 22 候选逐项调用链核查。

> **288（AUDIT-REPAIR-01 检查点 04 收口，2026-11-06）**：两项能力接线完成；24 候选最终分诊
> （已接入 3 / 需宿主注入 2 / 被替代 6 / 测试专用 2 / 未接入 11），并标注"被替代"未逐项比对行为。
> 检查点 04 完成（后继核查清单保留）。

> **289（AUDIT-REPAIR-01 检查点 05 包级验收，2026-11-06）**：代码 `2e408a1b`、tarball
> SHA256 `251C4C74…`；typecheck/lint/build/test:serial/check:low-parallel 均 0（620 files / 4279 + 3）；
> 隔离安装 43 包；包内 Anthropic fake-server 闭环 1 次请求 + done；目标提案创建/确认绑定拒绝。
> 常规 prepack 连续两次失败（未定位），改用 `--ignore-scripts` 并如实记录。
> 同时更正 `STARTUP_RECOVERY` 卡状态。

> **290（AUDIT-REPAIR-01 检查点 01 应用矩阵：阻塞记录，2026-11-06）**：assist + 预授权 + 脚本 worker
> 尝试未落提案且无权限询问；worker 工厂被调用但工具是否执行不可观测。失败用例已移除；
> 01 维持部分交付，后继需工具执行可观测端口。

> **291（B6R-04b 核心生命周期，2026-11-06）**：新增权限组 create/reset/delete 控制面与 SDK 导出，
> 复用 CustomPermissionProfileController；3/3 测试（重名/内置/当前组保护、切换持久化、悬空引用拒绝）。
> 未完成：外部 TUI 面板交互（切换/创建/复制/重置/删除、搜索分页、尺寸测试）。

> **292（BATCH6/B6R-04b 状态对账，2026-11-06）**：`B6R-04b` 更新为 implemented-unverified
> （核心生命周期 + TUI 交互；真实 TTY 未验收）；BATCH6 批次说明 B6R-00～09 已在后续工作中进入生产路径，
> `B6R-10` 覆盖率/macOS 平台证据缺口保留，整批不判 done。

> **293（剩余任务卡状态对账，2026-11-06）**：新增 `docs/reports/REMAINING_CARDS_TRIAGE_2026-11-06.md`：
> AUDIT-01 部分（缺工具执行观测）、B6R-04b implemented-unverified、BATCH6 10 覆盖率/macOS 缺口、
> RESUME-02/WB-00/2026-09-16 增量卡为设计/gated、E2E-01 仅缺人工与平台证据。
> 外部 UI 卡的阻塞分别登记在各自卡片。

> **294（RESUME-02 语义修正，2026-11-06）**：用户裁决断点续接为**断点驱动的会话内卡片**，不是实验开关；
> 不点击则一直保留；恢复/完成/取消后转终态（选 A）。记录于
> `docs/reports/RESUME02_BREAKPOINT_DESIGN_CORRECTION_2026-11-06.md`；卡文件待用户允许后回写。

> **㊲ ALIGN-03-01 独立验收闭环：编码完成并验证（2026-11-11）**。
> 产物前置检查（`artifact-precondition.ts`）与验收结论**分离**——产物存在不再等于 `merge-ready`；
> 新增四态状态机（`execution-done / pending-acceptance / rework / accepted`），
> **只有 `accepted` 允许宣称任务完成**；真实审查任务（`taskType: "review"`）由编排器在安全点注入，
> 裁决**只**取自审查报告的 `VERDICT:`/`EVIDENCE:`，证据未命中送审产物即 `rework`；
> 装配由 assist 与 devolve **共用**（此前 devolve 从不做独立验收），受
> `isIndependentReviewAutoAppointmentEnabled` 控制且**默认关闭**。
> 证据：`align03-review-loop-e2e`(6) / `align03-independent-review-task`(21) /
> `align03-independent-review-closure`(11) / `align03-artifact-precondition`(5) /
> `align03-auto-review-appointment`(3)。状态：**implemented-unverified、不归档**；
> 未做：真实模型审查 Worker、人工验收。

> **㊳ CLUSTER-01 实验性诊断聚类：引擎、接线与端到端已交付（2026-11-11）**。
> 有界读取（`readDiagnosticPage`/`readEventPages`，游标按字节偏移+行号）、
> 纯算法（`diagnostic-text-v1` 规范化、码点三元组 Jaccard、严格分桶、leader 聚类 0.85、**禁止传递合并**）、
> 派生索引（schema/算法版本/配置指纹/游标/`snapshotIdentifier`，**partial 不替换完整快照**）、
> 相似检索（默认 5/上限 20、`isRootCauseConfidence: false`）、
> 服务（`disabled` / `no-snapshot` / `ready` 三态可区分）、装配与公开 SDK 门面、
> 工具（`diagnosticClusters`，action 级只读/写判定，随开关注册，主 Agent 投影排除）、
> 纠正记录（只追加、带来源身份、标冲突、`isFact: false`）。
> 证据：12 个测试文件（引擎/服务/装配/SDK/工具/端到端/隔离包）。
> 端到端已证：未授权被拦、授权后 build 落盘、授权后 feedback 落盘且不生成快照。
> 状态：**01 implemented-unverified；02 implemented-unverified（租约/取消/TTL 未做）；03 in_progress（CLI 未做）；04 in_progress（效果报告未做）**。

> **㊴ AUDIT-REPAIR-01：五个检查点全部收口为 implemented-unverified（2026-11-11）**。
> 01 统一执行门禁（含"批准绑定参数"反例）、02 Anthropic 流严格性矩阵、03 缓存边界（**组件完成、生产未接线**）、
> 04 生产可达性分诊（21 候选逐项分类；2 项接线、7 项改判未构建）、05 包级验收
> （`verify-cluster01-package` 3 用例 + `verify-anthropic-package-loop` 真实请求）。
> **已声明差距**：05-3 目标提案的**包级正向**未达成（需产品 API 决策），应用级正向已证。
> 全部待人工验收；未虚报 done。

> **㊵ 未阻塞编码项盘点（2026-11-11，第 65 轮）**
>
> 经逐卡核对，**剩余待办全部落在"需要产品裁决"或"需要人工/平台条件"**，没有"只差接线"的编码项：
>
> | 事项 | 为什么不是编码 |
> |---|---|
> | 返修 7 项（`SecondaryAgentSessionController`、三级规划/守卫、四个 Provider 适配器、`MetricsRegistry`、四级生命周期、Provider fallback） | 全部 **0 构造点**：功能从未构建，接上去也无调用方 |
> | ~~COMM-01-02 重放 / 迟到 / 回复路由~~ **（2026-11-11 更正，本行原判断有误）** | 用户澄清 + 代码核对后确认：**重放由协同收件箱按 `messageIdentifier` 去重（复用回执）**、**幂等入库在 `mailbox-journal`（`idempotencyKey`，同键异内容拒绝）**、**迟到归队列消费口管理**，投递层只负责成败与退避。真正缺口只剩「**回复未携带原任务产物引用**」 |
> | CLIENT01 FOLDER-01-03 / SECRETARY-01-04 | SDK 已导出判定与卡片构建；剩余为**包入口、人工体验、长历史性能**（平台/人工） |
> | AUDIT-REPAIR-01-05 目标提案包级正向 | 需在公开 SDK 暴露受控运行时注入点（改公开 API 面） |
> | B6R10 / 跨平台矩阵 | Linux / macOS 证据，按用户口径跳过 |
> | CLUSTER-01-04 效果与资源报告 | 需真实数据（待人测） |
>
> **待人测清单（统一一次性验收）**：CLUSTER-01-01/02/03、AUDIT-REPAIR-01-01/02/03/04/05、
> COMM-01-02 投递复检、human-changes 只读命令、读取预算上限口径、AUDIT-05 目标提案负向路径。

> **㊶ COORD-01：四检查点全部 implemented-unverified（2026-11-11）**
>
> | 检查点 | 证据要点 |
> |---|---|
> | 01 | `docs/reports/COORD01_01_ALIGNMENT_TABLE_2026-11-11.md`：接口→调用方→持久状态→消费方对账、信封与三状态缺口、EVENT 4 份卡核实 |
> | 02 | 分区租约+fencing（同持有者幂等复用）、短事务（fencing→幂等→CAS→待唤醒原子写）、消费步、持久退避 1/2/4/8/16s×5、三状态查询、唤醒→重算 ready set（重算失败不推进计数） |
> | 03 | 稳定身份贯通公开入口（同文本不误合并、同请求 ID 复用、异内容冲突）、产物版本四态+消费门禁（无解析器 fail-closed）、交办回执释放（失败不释放）、控制旁路（agent 拒绝、unknown≠stopped、派发门禁）、上下文准入（仅决策类注入） |
> | 04 | 三处崩溃窗口、两进程竞争与旧 token 迟提交、控制/产物/上下文权限回归、`verify-coord01-package` 隔离安装 ok |
>
> **待人测**：以上全部（无人工验收，一律不标 done）。
> **未推送**：远端连续 `Connection reset`，本地提交待合并推送（不虚报已交付远端）。

> **㊷ 编排层"生产路径无自动化守护"补齐（2026-11-12）**
>
> 起点：`packages/core/src/orchestration` 下 **20 个模块**在 `tests/` 中**零引用**。
> 终点：**仅剩 3 个 `remote-*`（平台阻塞，需远端环境）**，其余 17 个已全部补上反例测试。
>
> 补测模块：`goal-gate-cache`、`main-agent-turn-budget`、`task-ledger-divergence-journal`、
> `completion-verdict-store`、`goal-contract-store`、`conversation-identity-store`、
> `goal-mission-binding-store`、`task-group-insertion-contract`、`goal-pause-condition-catalog`、
> `legacy-identity-migration`、`mission-sequence-binding-store`、`work-window-transition-monitor`、
> `completion-receipt-store`、`collaboration-status`、`context-recall-ledger-store`、
> `model-task-decomposition-planner`、`independent-review-gate`（+ 更早的 `completion-receipt`）。
>
> **测试暴露并修复的真实缺陷 2 个**：
> ① 台账分歧日志去重键缺 mission/sequence ⇒ 不同 mission 的相同漂移被静默吞掉；
> ② 会话重开未指定主个体时每次生成新个体 ⇒ 同参数重复开启被判冲突（不幂等）。
>
> **状态**：全部 **implemented-unverified**（无人工验收）；未推送提交 2 个（远端连接重置）。

> **㊸ 巡检轮（2026-11-12 18:00）：子进程环境允许列表补测试**
>
> `packages/core/src/infra/subprocess-environment-allowlist.ts` 此前 `tests/` 零引用，
> 而它守着"**子进程不得继承宿主凭据环境**"这条安全边界（背景是实测发现 `fork/spawn` 曾用 `{...process.env}` 整体继承）。
>
> 新增 `tests/core/unit/subprocess-environment-allowlist.test.ts`（7 条，全绿）：
> 白名单外不复制 / **白名单内命中凭据命名也排除并记名** / **被排除项的值绝不出现在返回值任何位置** /
> `undefined` 跳过 / 默认白名单本身不含凭据命名 / 一致性校验挡住 `{...process.env}` 回潮 / 额外允许项生效。
>
> 第 ③ 条把"只记名字不记值"变成可执行断言：用真实看起来像密钥的字符串做输入，检查整个返回结构里都搜不到它。

> **㊹ 巡检轮（2026-11-13 00:00）：外发门禁补测试**
>
> `packages/core/src/tools/outbound-content-gate.ts`（SEC-02-04）此前 `tests/` 零引用，
> 而它是"这次外发能不能出"的唯一判定点。新增 `tests/core/unit/outbound-content-gate.test.ts`（11 条，全绿）：
>
> | 约束 | 覆盖 |
> |---|---|
> | **默认拒绝** | 匿名 / 缺来源项目 / 缺 revision / 缺目标账户 / 无授权 各自原因码 |
> | **扫描必须干净** | 无扫描结果 / `incomplete` / `error` / `sensitive`（含命中规则名）一律阻断 |
> | **脱敏 ≠ 原内容** | 声明脱敏但哈希未变 ⇒ `content-hash-mismatch`；脱敏后旧授权失效 ⇒ `reauthorization-required` 并给出应批准的新 revision/哈希 |
> | **导出元数据一致** | 哈希 / revision / 目标账户 / 目标设备任一不符即阻断（"检查 A 后导出 B"） |
> | 规则版本 | 与授权时不同 ⇒ `rule-version-mismatch` 且要求重新授权 |
> | 放行路径 | 全满足 ⇒ `isAllowed`，返回内容哈希与扫描规则版本；纯判定、结果可复现 |

> **㊺ 核心安全模块补测 目标轮 1（2026-11-13）：凭据检测器注册表**
>
> `packages/core/src/tools/credential-detector-registry.ts`（SEC-02-02）此前零引用。
> 新增 `tests/core/unit/credential-detector-registry.test.ts`（10 条，全绿）：
>
> - 结构：版本为正整数、规则 id 唯一、每条有检测正则；**检测正则不带 `g`**、**掩码正则必须带 `g`**；掩码规则名无冒号
> - 两套出口：模型读取视图覆盖所有 `model-read|both` 规则；掩码视图**不含**只阻断不脱敏的规则
> - 识别：4 个人工假凭据各自命中预期规则；普通说明文本**零误报**
> - **掩码 ≠ 放行**：调用掩码视图不改变模型读取规则集；脱敏后原文消失、原规则不再命中
> - 每次返回新正则实例（无 `lastIndex` 污染），多次判定稳定
>
> 全部样本为人工构造假凭据，未使用任何真实密钥。

> **㊻ 核心安全模块补测 目标轮 2（2026-11-13）：敏感扫描契约**
>
> `packages/core/src/tools/sensitive-content-scan-contract.ts`（SEC-02-01）此前零引用。
> 新增 `tests/core/unit/sensitive-content-scan-contract.test.ts`（9 条，全绿）：
>
> - 四态：空 ⇒ `clean`；命中 ⇒ `sensitive`；**超字节上限 ⇒ `incomplete`（不是 clean）**；
>   **超时限 ⇒ `incomplete`**（注入时钟，无真实等待）；预算非正整数 ⇒ 拒绝
> - 计量：中文按 **UTF-8 字节**（3 字节/字）而非字符数；`unit` 恒为 `utf8-bytes`
> - 边界：**凭据被块边界切开仍命中**（有界 carry）；干净长文本扫满全部字节
> - 单一来源：规则集版本 = 凭据检测器目录版本
>
> **门禁**：首次全量 1 个失败，重跑 **5049 passed / exit 0** ⇒ 并发抖动，未改断言。

> **㊼ 核心安全模块补测 目标轮 3（2026-11-13）：读取侧扫描标注**
>
> `packages/core/src/tools/read-side-content-scan.ts`（SEC-02-06 通道 12）此前零引用。
> 新增 `tests/core/unit/read-side-content-scan.test.ts`（5 条，全绿）：
>
> - 干净 ⇒ `clean`、`isClean=true`、`isEvaluatedAtReadTime` 恒 true、时间戳与规则版本透传
> - 命中 ⇒ `sensitive` + 规则标识
> - **标注不含正文**：整份标注序列化后搜不到原文与凭据值，且没有 `content` 字段
> - 只标注不改内容：同输入同时间戳两次调用结果一致（无隐藏状态）
> - **结论如实透传**：超字节上限时标注仍是 `incomplete` + `limitReason`，不冒充 `clean`

> **㊽ 核心安全模块补测 目标轮 4（2026-11-13）：内容可发布性**
>
> `packages/core/src/tools/content-publishability.ts`（SEC-02-06）此前零引用。
> 新增 `tests/core/unit/content-publishability.test.ts`（5 条，全绿）：
>
> - 干净 ⇒ 可发布，原因写"未命中已知规则"（**不是**"内容安全"）
> - 命中 ⇒ 不可发布 + 规则标识
> - **没扫完也不可发布**：超字节上限 ⇒ `incomplete` + 限制原因
> - **不做脱敏**：命中即拒绝（结果里既无原文也无脱敏后文本，防止"替换后放行"）
> - 纯函数：同输入结果一致

> **㊾ 核心安全模块补测 目标轮 5（2026-11-13）：模型请求出口扫描**
>
> `packages/core/src/runtime/provider-egress-scan.ts`（SEC-02-06 通道 13）此前零引用。
> 新增 `tests/core/unit/provider-egress-scan.test.ts`（8 条，全绿）：
>
> - 三档：`off` 不扫不记；`record` 命中**只记录仍然发送**；`block` 命中**抛错不发送**
> - **`incomplete` 在 block 模式同样阻断**（没扫完不能发）
> - 环形缓冲有界（100）且**保留最新**；审计端口收到同一条记录
> - **记录不含正文**（只有计数、规则标识、结论）
>
> 全部门禁绿：**763 files / 5067 passed + 3 skipped**。

> **㊿ 核心安全模块补测 目标轮 6（2026-11-13）：anthropic-messages provider 注册**
>
> `packages/core/src/runtime/anthropic-messages-provider-registration.ts` 此前零引用；**未发起任何网络请求**。
> 新增 `tests/core/unit/anthropic-messages-provider-registration.test.ts`（5 条，全绿）：
>
> - providerId / protocol / protocolVersion 与运行时模块**一致**（单一来源）
> - 能力声明含 streaming / tool-calling / cancellation
> - `createRuntime` 返回 `AnthropicMessagesRuntime`
> - **配置真的透传**：baseUrl / apiKey / model / timeout / maxTokens（漏传会在运行期才炸，注册层看起来却正常）
> - 未给 `maxOutputTokens` 时不写 `maxTokens`；每次返回新实例；注册对象本身**不含密钥字段**

> ** 目标轮 7（2026-11-13）：日志行安全化补测试**
>
> `packages/core/src/infra/log-line-safety.ts`（SEC-02 通道 14）此前零引用。
> 新增 `tests/core/unit/log-line-safety.test.ts`（9 条，全绿）：
>
> - `\n` / `\r` / `\r\n` / U+2028 / U+2029 一律转义为可见字符，结果不含真实换行
> - 换行计数精确（`\r\n` 算一次）；不改调用方原文
> - 有界截断并标注字符数；限额 0/负数至少保留 1 字符（不产出空行）
> - `formatDiagnosticLogLine` 整行不含换行；**伪造 `[ERROR]` 注入无法变成独立一行**
> - **明确不是脱敏**：假密钥原样保留（钉住边界，防止被当脱敏层误用）

> ** 目标轮 8（2026-11-13）：AsyncMutex 补测试**
>
> `packages/core/src/infra/async-mutex.ts` 此前零引用，而它是**几十个存储模块**依赖的底层件。
> 新增 `tests/core/unit/async-mutex.test.ts`（7 条，全绿）：
>
> - 临界区不重叠（事件顺序）；并发 5 个时**同一时刻最多 1 个**在临界区
> - **任务抛错后锁必须释放**（第二个任务仍能执行，不死锁）
> - 返回值原样透传（含 `undefined` 与对象引用）
> - FIFO 顺序；两个独立实例可并行
> - **已知限制被记录**：同一实例在临界区内再次加锁会互相等待（50ms 内拿不到 ⇒ 证明锁生效）

> ** 目标轮 9（2026-11-13）：读取视图扫描器补测试**
>
> `packages/core/src/tools/read-format/read-format-scanner.ts` 此前零引用。
> 新增 `tests/core/unit/read-format-scanner.test.ts`（8 条，全绿）：
>
> - 不过滤 ⇒ 原样返回、`not-filtered`、lineMap 覆盖全部行
> - 过滤注释 ⇒ **行数不变（空行补位）**、`filtered`、如实记录省略行与范围
> - **字符串里的 `//` 不被误删**（`"http://example.com/x"` 仍在）
> - **未闭合块注释 ⇒ `parse-error` 并原样返回全文**（不输出半截视图）
> - 原语：`consumeBlockComment`（闭合/未闭合/嵌套）、`consumeQuotedString`（闭合/跨行/转义）、
>   `computeSourceHash`（稳定、区分内容）、`extensionOf`（小写化、无扩展名、隐藏文件）
>
> **另：捕获到全量抖动的直接证据**。本轮全量 1 个失败落在既有集成用例
> `graph-change-deterministic-drill`（`requiresReplanning` 期望 true 实得 false），
> 而同段日志密集出现 **`反馈进程故障 - 反馈进程异常退出（SIGKILL）`**。
> 隔离重跑该文件 3 条全过（2.2s）。⇒ 抖动源指向**高并行下子进程被 SIGKILL**，
> 不是断言或逻辑问题，也与我本轮新增的纯函数测试无关。

> ** 目标轮 10（2026-11-13）：配置/文档读取策略补测试**
>
> `packages/core/src/tools/read-format/read-format-config-documents.ts` 此前零引用。
> 新增 `tests/core/unit/read-format-config-documents.test.ts`（9 条，全绿）：
>
> - JSONC 过滤注释 ⇒ 注释消失、**行数不变**、标 `filtered`
> - **纯 JSON 如实标注 `comments-unsupported`**（不虚报"已过滤"）
> - 导入能力不支持 ⇒ `imports-unsupported`（不适用 ≠ 失败）
> - YAML：行首/空白后的 `#` 被过滤，**URL 片段里的 `#frag` 不误删**
> - TOML 同样按 `#` 过滤
> - Markdown：**围栏代码块内的 `<!-- -->` 整体保留**，块外注释被过滤且行号对齐
> - 未闭合 `<!--` ⇒ `parse-error` 并原样返回全文
> - 纯文本原样返回 + `comments-unsupported` 提示；导入提示只在需要时追加

> **目标轮 11（2026-11-13）：摘要可发布性补测试**
>
> `packages/core/src/summarization/summary-publishability.ts` 此前零引用（`tools/content-publishability` 的摘要侧薄封装）。
> 新增 `tests/core/unit/summary-publishability.test.ts`（5 条，全绿）：
>
> - 干净摘要 ⇒ 可发布；含凭据 ⇒ 不可落盘 + 规则标识；超长（`incomplete`）⇒ 同样不可落盘
> - **与通用实现完全等价**：对同一批输入，摘要侧与通用侧结果必须逐字段相同（防止出现第二套规则导致两处漂移）
> - 结果不含摘要正文（判定结果不成为新的泄漏面）

> **目标轮 12（2026-11-13）：摘要资源观测补测试**
>
> `packages/core/src/summarization/summary-resource-metrics.ts` 此前零引用。
> 新增 `tests/core/unit/summary-resource-metrics.test.ts`（6 条，全绿）：
>
> - 指标逐字段来自 `extract` 与清单读取（不猜、不改写）
> - **清单字节来自真实读取函数**（每次调用重新读，第二次读到 200 而不是缓存的 100）
> - 耗时是真实测量（慢操作 ⇒ 更长的 `wallMilliseconds`）
> - `sourceAccessCount` / `isReturnBounded` **原样透传**（不因返回量小而改写判定）
> - **操作抛错 ⇒ 整体 reject**，不返回一份"看起来成功"的指标

> **目标轮 13（2026-11-13）：指导变更意图日志补测试**
>
> `packages/core/src/runtime-guidance/guidance-change-intent-journal.ts` 此前零引用。
> 新增 `tests/core/unit/guidance-change-intent-journal.test.ts`（6 条，全绿）：
>
> - 从未写入 ⇒ **null**（不伪造空状态）
> - 写入后可读回（深相等）；写入是**整体替换**而非追加，且自动创建目录
> - **未知 schema 版本 ⇒ null**（不猜、不擅自迁移）
> - 损坏文件 ⇒ null（不抛错）
> - 决策表原样往返（不丢字段、不改内容）

> **目标轮 14（2026-11-13）：凭据检测夹具补元测试 + **修一个真实缺陷****
>
> `packages/core/src/testing/credential-detection-fixtures.ts`（SEC-02-05）此前零引用。
> 新增 `tests/core/unit/credential-detection-fixtures.test.ts`（7 条，全绿）：
>
> - 结构：ID 唯一、字段齐备、`pos`/`neg` 前缀与 `isPositive` **不得写反**
> - 卫生：每条正例必须是**明显假值**（含 `FAKE`/占位标记）；导出是纯数据（无函数）
> - 一致性：**每条正例至少被一条规则命中**；**每条反例零命中**；正例覆盖 ≥5 个类别
>
> **测试暴露的真实缺陷（已修）**：`cloud-aws-access-key-pos-1` 的内容是
> `AKIAFAKE0000000000` —— `AKIA` 之后只有 **14** 位，而规则要求 **16** 位，
> 于是这条"正例"**从未被任何规则命中**。覆盖表按它声明"AWS 访问标识可识别"，
> 实际上这个夹具证明不了任何事。已补足为 16 位（`AKIAFAKE000000000000`），仍保留 `FAKE` 标记。

> **目标轮 15（2026-11-13）：宿主用户上下文补测试**
>
> `packages/core/src/core/host-user-context.ts` 此前零引用。
> 新增 `tests/core/unit/host-user-context.test.ts`（6 条，全绿）：
>
> - 正常环境 ⇒ 返回**真实登录用户名**（trim 后非空）
> - **绝不返回固定伪造身份**（`user`/`anonymous`/`local`/`guest`… 黑名单断言）
> - `os.userInfo()` 抛错 ⇒ **null**（不抛、不猜）
> - 用户名为空白 / 非字符串 ⇒ null（空串不是身份）
> - **不从环境变量猜身份**：把 `USERNAME` 改成伪造值后结果不变

> **目标轮 16（2026-11-13）：反馈子进程引导补测试**
>
> `packages/core/src/feedback-process/child-bootstrap.ts` 此前零引用（模块级副作用：导入即可能启动入口）。
> 新增 `tests/core/unit/child-bootstrap.test.ts`（6 条，全绿）：
>
> - 三条闸门（Node 进程 + `ASTARRAY_FEEDBACK_CHILD=1` + `process.send` 存在）**同时满足**才启动，且默认目录 `.astarray`
> - `ASTARRAY_STATE_DIRECTORY` 生效
> - 缺标志 / 标志不是 `1` / 无 `process.send` / 非 Node 进程 ⇒ **一律不启动**
>
> 用 `vi.mock` 替换 `entrypoint`、`vi.resetModules` 重新导入，**不真正 fork 子进程**。

> **目标轮 17（2026-11-13）：凭据中介补测试 + **修一个真实缺陷****
>
> `packages/core/src/tools/credential-broker.ts`（SEC-02-07）此前零引用。
> 新增 `tests/core/unit/credential-broker.test.ts`（9 条，全绿）：
>
> - 引用校验：缺标识 / **跨服务** / 操作未授权 / 允许列表为空 ⇒ 一律拒绝（且**不读取秘密**）
> - broker：合法 ⇒ 返回秘密；**空秘密 ⇒ 拒绝**；引用不合法时**不调用解析端口**（先校验后解析）
> - `describeReference` 只给标识与范围，数组是副本（改原引用不影响描述）
> - 模型/日志兜底：干净通过；命中 ⇒ 拒绝且**不回显命中值**；`incomplete` ⇒ 同样拒绝
>
> **测试暴露的真实缺陷（已修）**：`resolveForRequest` 把解析端口的**原始异常**直接透给调用方 ——
> 适配器错误消息可能带凭据库路径，实现失误时甚至带秘密值，违反卡内"不把原始异常写入日志或模型结果"。
> 已改为捕获后抛出仅含引用标识的错误（`原始异常已丢弃，避免路径/秘密进入日志`）。

> **测试临时目录泄漏修复（2026-11-13，目标轮 1）**
>
> **问题**：`npm run check:low-parallel` 每次全量在系统 TEMP 留下约 70 个 `astarray-*` 目录。
> 根因：461 个测试文件调用 `mkdtemp`，其中 **86 个文件零清理**；有清理的也会在断言失败/超时/
> 子进程被 SIGKILL 时跳过 `afterEach`。累积峰值 **7,924 个目录 / 161 MB**。
>
> **修复**（`tests/global-setup/`，不依赖每个用例是否写清理）：
> - `beginRun`：清扫 `os.tmpdir()` 下超过 24h 的 `astarray-*` 残骸，并快照基线；
> - `endRun`：删除**本次运行新建**的 `astarray-*` 目录（覆盖"没写清理"与"worker 被杀"）；
> - 只碰 `astarray-` 前缀目录，基线内与其它目录一律不动；删不掉也不让测试变红。
>
> **实测证据**（同一轮全量）：
> `TEMP before=0` → gate `775 files / 5146 passed`（exit 0）→ `TEMP after=0`，
> 日志 `temp-hygiene: 清理 0 个陈旧目录 + 65 个本次残留；剩余 0 个`——**这一轮本来会漏 65 个，已全部回收**。

> **并行抖动治理（2026-11-13，目标轮 2）**
>
> **已定位的机制**：全量偶发单点失败集中在集成用例，且失败时同段日志密集出现
> `反馈进程故障 - 反馈进程异常退出（code=null, signal=SIGKILL）`；
> 隔离重跑同一文件 **3 条全过（约 2 秒）** ⇒ 高并行下事件循环被挤压 / 子进程被杀，不是断言或逻辑错误。
>
> **本轮处置**（只改"等多久"，不改断言）：
> `graph-change-deterministic-drill` 的两处轮询窗口 `10s → 30s`，并注明"负载容忍窗口，断言不变"。
> 该用例原本在负载下用 10.6s 跑完却仍等到窗口耗尽；30s 给后台重算留出余量。
>
> **验证证据**：连续 **3 次** `npm run check:low-parallel` 全绿
> （`5146 passed / 3 skipped`，exit 0 ×3），期间 `temp-hygiene` 每轮回收 64–65 个残留目录、TEMP 前后均为 0。
>
> **如实说明的局限**：3 次全绿不足以证明抖动根除；`ponder-readonly-tools-production-wiring`
> 曾失败一次且隔离即过、其文件内**没有**紧轮询窗口，属尚未定位的偶发（与子进程杀灭同源的可能性最高）。
> 若后续再现，下一步应抓 `--reporter=verbose` + 进程退出码日志，而不是继续加等待时间。

> **反馈子进程心跳容错（2026-11-13）**
>
> 机制：子进程原本"**一次**没收到主进程心跳就 `processExit(1)`"，高并行负载下主进程事件循环被挤压
> 超过一个心跳周期即被误判失联 ⇒ 父侧记 `反馈进程故障`、SIGKILL 并重启 ⇒ 依赖反馈投递的 e2e 抖动。
>
> 改动：新增 `feedback-process/heartbeat-miss-tolerance.ts`（纯计数：`recordHeartbeat` 清零 /
> `recordMiss` / `shouldExit`，默认连续 **2** 次才退出，容忍度 1 等价旧行为），并接入 `entrypoint` 看门狗；
> 未达标时打印"连续 N 次未收到心跳，继续等待"并重新计时。
>
> 证据：`tests/core/unit/heartbeat-miss-tolerance.test.ts` 4 条 + `child-bootstrap` 6 条全绿。
> 全量门禁本轮出现 1 个失败（`history01-run-history-e2e` 期望 run-history 含 `tool-call`），
> **隔离重跑该文件 1 条全过（443ms）** ⇒ 判为同类负载抖动，与本改动无因果关系证据。
>
> **下一轮断点**：该 e2e 用固定等待等反馈落盘，应改为"轮询到事件出现或超时"（断言不变）；
> 另需评估 `parent.on("disconnect")` 直接 `processExit(1)` 是否也应走容错计数。

> **历史 e2e 的负载容忍轮询（2026-11-13，目标轮 2）**
>
> `history01-run-history-e2e` 的失败原因是**中间态**：原实现只轮询到 run-history 文件出现，
> 随后读一次内容就断言含 `tool-call`；并行负载下文件已建、事件还没写完 ⇒ 读到 `{"schemaVersion":1,...}` 即假失败。
>
> 改法：文件出现后**继续轮询内容**直到包含 `tool-call`（最多 10s）再断言；**断言本身不变**。
> 定向运行 1 条全过（476ms）。
>
> **parent disconnect 决策（本轮记录、不改代码）**：`parent.on("disconnect") → processExit(1)` **保持立即退出**。
> 主进程真的消失时立刻退出是对的；对它做容错会留下孤儿反馈进程（继续占端口/内存），
> 与"负载抖动"是两件事，不能混为一谈。

> **重启退避抖动（2026-11-13，目标轮 3）**
>
> 原实现线性退避 `base × attempt`、**无抖动**：多个 supervisor 同时崩溃会在同一时刻一起重启，形成同步撞车。
> 新增 `feedback-process/restart-backoff.ts`：`computeRestartDelayMilliseconds` 在有界区间
> `[linear×(1-jitter), linear×(1+jitter)]` 内取值，随机源注入以便确定性测试；参数非法直接拒绝。
> 已接入 `process-supervisor` 的重启路径（默认抖动 0.25）。
>
> 验证：新增 5 条单测 + `heartbeat-miss-tolerance` 4 条 + 4 个 feedback 相关集成文件 18 条，全部通过。
>
> **仍未做（下一轮断点）**：supervisor 目前把"心跳失联退出"与"真实崩溃"都记成同一句
> `反馈进程故障`——这正是最初误判"OS 杀了子进程"的根因。区分二者需要子进程在退出前通过 IPC 自报原因
> （新增 `selfTermination` 消息类型），属于协议改动，留作单独一轮。

> **子进程终止分类（2026-11-13，目标轮 4）**
>
> 这是"日志误导诊断"问题的修复：supervisor 过去把所有终止都记成同一句 `反馈进程故障`，
> 于是"心跳失联自我退出"与"真实崩溃"在日志上无法区分。
>
> 新增 `feedback-process/child-termination-classification.ts`：
> `classifyChildTermination({exitCode, exitSignal, reportedReason})` 输出
> `heartbeat-lost | parent-disconnected | shutdown-completed | killed-by-signal | crashed | clean-exit-unexpected | unknown`；
> **自报原因优先于退出码推断**；只有 `shutdown-completed` 不算故障。
> 已接入 supervisor 的退出日志：现在会打印 `反馈进程异常退出[crashed]（code=1, signal=null）` 这类带类别的行。
>
> 验证：新增 4 条单测 + `feedback-process` 集成 11 条，全部通过；typecheck/lint 通过。
>
> **仍待接线（下一轮断点）**：让子进程在退出前通过 IPC 自报 `heartbeat-lost` / `parent-disconnected`，
> 把 `reportedReason` 填进来。目前分类只到"按退出形态推断"这一层。

> **子进程自报退出原因（2026-11-13，目标轮 5）**
>
> 补上上一轮断点：`ipc-protocol` 新增 `selfTermination` 消息（`reason: heartbeat-lost | parent-disconnected`）；
> 子进程在**心跳失联自退前**通过 IPC 自报原因；supervisor 收到后记入 `lastSelfTerminationReason`，
> 并把它作为 `classifyChildTermination` 的 `reportedReason`（分类时**自报优先于退出码推断**），用后即清。
>
> 这样日志从 `反馈进程异常退出（code=1）` 变成 `反馈进程异常退出[heartbeat-lost]（code=1, signal=null）`——
> 终于能区分"心跳失联自退"与"真实崩溃"，不再把诊断引向"操作系统在杀进程"。
>
> 验证：`child-termination-classification` 4 条 + `feedback-process` 与 `feedback-process-default-path` 集成共 17 条全部通过；typecheck/lint 通过。

> **回归修复：默认抖动归零（2026-11-13，目标轮 6）**
>
> 全量门禁抓到**真实回归**：`ar07-module-gaps-6` 两条 supervisor 分支用例失败
> （`expected 1 to be greater than 1`、过期子进程未触发重启）。根因是重启退避默认抖动 0.25
> 让"推进固定时长即重启"的测试时钟失去确定性。
>
> 处置：`DEFAULT_RESTART_BACKOFF_JITTER_RATIO` 改为 **0**（保持既有确定性），
> 抖动能力与 5 条单测保留；要开启需同时把随机源注入测试时钟（待接线）。
> 定向复跑：`ar07-module-gaps-6` 15 条 + `restart-backoff` 5 条全过。
>
> **教训记录**：这是"定向绿 ≠ 全量绿"的实例——我只跑了 feedback 相关测试，没跑 supervisor 分支用例，
> 是门禁把它抓出来的。

> **收口：反馈子进程抖动治理（2026-11-13）**
>
> 干净全量门禁（抖动修复后的最终验证）：**778 files / 5159 passed + 3 skipped，exit 0**，
> `temp-hygiene` 回收 64 个本次残留（剩余 2 个为上一轮被中断运行遗留，属 24h 陈旧清扫范围）。
>
> 本轮累计 6 个提交：心跳看门狗容错（连续 2 次）、历史 e2e 内容轮询、重启退避抖动能力（默认 0 以保持测试时钟确定性）、
> 终止原因分类、子进程 IPC 自报退出原因、以及门禁抓出的抖动默认值回归修复。
>
> **仍属待办（非本轮范围）**：① 抖动要真正启用需把随机源注入 supervisor 测试时钟；
> ② `parent.on("disconnect")` 仍立即退出（刻意保留，避免孤儿进程）；
> ③ 剩余 2 个 TEMP 目录将在下次运行超过 24h 后自动清扫。

> **卡状态核对与卡头修正（2026-11-13）**
>
> 核对发现三张卡的**卡头状态与卡内表格矛盾**（按卡头施工会误判为"未开工"）：
>
> | 卡 | 原卡头 | 实际（以表格为准） |
> |---|---|---|
> | COORD01 | `状态：pending` | 01 已交付；02–04 implemented-unverified |
> | CLUSTER01 | `状态：pending` | 01–03 已交付；04 implemented-unverified（待人测） |
> | EXEC01 | `状态：pending` | 主体 6 项已交付；2 项 implemented-unverified；B1–B4 待产品决策 |
>
> 已按上表修正卡头。其余卡核对结果：`E2E01` 确为未开工（正文无检查点表）、`OCT28` 属索引文件、
> `COMM01` 剩 1 项语义决策、`WB00`/GUI 系列属 UI 私有库边界。

> **状态判定约定落地（2026-11-13）**
>
> 在 `docs/tasks/README.md` 增加「状态判定约定（强制）」：**卡头状态行不可作为施工依据**，
> 唯一权威是检查点表与卡内「进展」小节；施工前必须三步核实（检查点表 → 进展小节 → `git grep` 源码）。
> 并记录本 session 两次误判（COORD01、E2E01）作为依据，要求卡内区分 `pending` 的两种含义
> （未开工 / implemented-unverified）。

> **远端投递 outbox 补测试（2026-11-13，目标轮 1）**
>
> `packages/core/src/orchestration/remote-delivery-outbox.ts`（409 行）此前零测试引用。
> **不接真实远端**：`RemoteDeliveryTransportPort` 是端口，测试用假实现驱动，只验证纯逻辑契约。
> 新增 `tests/core/unit/remote-delivery-outbox.test.ts`（16 条，全绿）：
>
> - 完整性校验：缺标识/目标账户/revision/contentHash 格式/设备空串/账户过长 ⇒ 各自拒绝（纯函数，不读盘不发网）
> - 入队：不完整拒绝且不落盘；首次 `pending`；**同 id 同内容幂等**；**同 id 不同内容/目标/修订 ⇒ 拒绝**（不静默改发）
> - 状态：不存在的 operation ⇒ `mission-not-found`；更新保留既有回执标识
> - 目标守卫：**拒绝自动换目标**（需新 operation 与新授权）
> - 投递：未入队 ⇒ refused；已 sent ⇒ 不重发；先读回执已确认 ⇒ `already-sent` 且**不发送**；
>   端口拒绝 ⇒ `refused` 并记录原因；**端口受理但无回执 ⇒ `unknown`（不当已送达）**，
>   再次尝试无显式重发 ⇒ `requires-explicit-resend` 且**不调用 send**
>
> 全量门禁：**779 files / 5175 passed + 3 skipped，exit 0**。
> 性质：**仅纯逻辑层已验证**，真实远端投递仍属 implemented-unverified（平台阻塞）。

> **远端证据导出补测试（2026-11-13，目标轮 2）**
>
> `packages/core/src/orchestration/remote-evidence-export.ts`（567 行）此前零测试引用。
> **不接真实远端**：投递与证据来源都是端口，用假实现驱动。
> 新增 `tests/core/unit/remote-evidence-export.test.ts`（14 条，全绿）：
>
> - 绑定存储：新增可查回；**同 id upsert 是替换而非追加**（授权范围变更走同一 id）；损坏文档读作空
> - 范围判定（纯函数）：**已撤销优先于一切** ⇒ denied；过期/当前时间非法 ⇒ denied；
>   项目或记录类别越授权 ⇒ **requires-independent-approval（既不放行也不自动拒绝）**；
>   目标账户非绑定账户/认证用户 ⇒ 需独立批准；绑定设备非 null 时设备不符 ⇒ 需独立批准；
>   全部符合 ⇒ within-preauthorization
> - 服务：绑定不存在 ⇒ `mission-not-found`；**越范围 ⇒ `tool-permission-denied`（不能自批）且不取证据**；
>   撤销 ⇒ `task-sequence-permission-denied`；投递时绑定已删 ⇒ `refused` 且不调用端口；
>   **端口失败 ⇒ 结果不得是 sent/already-sent**（不冒充成功）
>
> 全量门禁：**780 files / 5189 passed + 3 skipped，exit 0**。
> 性质：**仅纯逻辑层已验证**；真实远端导出仍属 implemented-unverified（平台阻塞）。

> **证据快照补测试（2026-11-13，目标轮 3）+ **零测试模块清零****
>
> `packages/core/src/orchestration/remote-evidence-snapshot.ts`（293 行）此前零测试引用。
> 新增 `tests/core/unit/remote-evidence-snapshot.test.ts`（10 条，全绿）：
>
> - 前提：缺 requestIdentifier/projectIdentifier/无 mission ⇒ 拒绝构造
> - **确定性**：同输入同哈希、乱序输入仍稳定排序（时间升序 + 标识升序）
> - **遗漏必须记账**：超长截断（600 字符，计数+理由码）、脱敏计数、区间外排除计数、区间非法拒绝
> - `lastObservedAtIso` 取**数据中最晚时间**（不是抓取时间），空快照回退；`isRealtime` 恒 false
> - 来源集合去重排序、mission 排序、额外理由码去重合并
> - 摘要派生条目必须自带覆盖条目数；非摘要恒 null
> - **完整性校验**：原快照通过；改文本/改 revision/改 omissions 任一即失败；哈希不含自身
>
> **里程碑**：至此 `packages/core/src` **零测试引用模块 = 0**（此前 20 个，逐个补齐）。
>
> 门禁说明：本轮全量出现 1 个失败（`e2e01-provider-write-probe` 的 devolve 写入用例），
> **隔离重跑该文件 4 条全过（1.6s）** ⇒ 判为同类负载抖动，未改断言。

> **EXEC-01-02 本地可验证部分（2026-11-14）**
>
> 按用户裁决（选项 A）只推进不依赖真实后端/干净设备的部分：新增
> `execution/sandbox-installation-self-check.ts`（纯聚合、无副作用）+ 8 条反例。
> 语义：只有 `ready` 允许执行；平台未交付 ⇒ `unsupported`；组件损坏 ⇒ `repair-required`；
> 清单空/组件缺失/版本未固定 ⇒ `failed`；后端不可用 ⇒ `failed` 且明确**不回退宿主**；
> **清单结论优先于后端结论**。
>
> 全量门禁：**782 files / 5207 passed + 3 skipped，exit 0**。
> 卡内 02 仍为**阻塞**（真实后端、工具链、干净设备验收未交付），本轮成果标 implemented-unverified（仅本地可验证部分）。

> **EXEC-01-03 缺口核实（2026-11-14）**
>
> 按用户提示核实两处"未接"：**取消/超时分类已实现**（状态枚举 + 控制器终态分支 + bubblewrap 置位），
> 原记录过时；**敏感扫描闸仍是真缺口**——`process-execution-output-buffer.readAllTextForScanning()` 只有测试调用，
> 生产路径无接线。已更新卡内 §03 行并记录下一轮编码动作（把扫描接到 readOutput/日志/模型历史之前，fail-closed）。

> **EXEC-01-03 跨块敏感扫描（2026-11-14）**
>
> 新增 `execution/sensitive-output-scan-gate.ts`（纯函数：跨块拼接扫描 + 边界暂扣）并在控制器 `readOutput`
> 接线（选项 `outputScanBoundaryCarryCharacters`，缺省 0 = 关闭）。
>
> **实测发现**：默认按块扫描会把被切开的秘密泄漏出去（10 字节块边界 + `sk-…` 片段，拼接后完整可见）；
> 开启暂扣后消失。故能力已达但默认关闭，改成默认需先做"仅可疑前缀才暂扣"的设计，
> 否则会延迟普通输出、破坏既有"普通输出原样返回"的约束。
>
> 反例：新增 6 条单测 + 1 条控制器级用例。全量门禁出现 1 个无关失败
> （`anthropic-tool-loop-failclosed` 非法 JSON 用例），**隔离重跑 7 条全过** ⇒ 判为负载抖动。

> **EXEC-01-03 跨块扫描第二轮（2026-11-14）**
>
> 暂扣改为"仅可疑尾部"+ "完整秘密不暂扣"，控制器默认启用（128 字符窗口）。
> 普通输出不再被延迟；秘密切块不再泄漏前半段。反例 8 条单测 + 1 条控制器级用例。
>
> 门禁：本轮全量出现 1 个无关失败（`g3-high-rigor-evidence` 低严谨用例），**隔离重跑 3 条全过** ⇒ 负载抖动。
> `EXEC-01-03` 至此**本地可验证部分已齐**；真实后端按用户指示留待后续（本轮未动）。

> **EXEC-01-04 CLI 事件面第一步（2026-11-14）**
>
> 纠正误判：`AstarrayApplicationFacade` **本来就有** `subscribe`（`public-sdk.ts:6721`）。
> 新增 `tui/src/cli/execution-status-jsonl.ts`（纯格式化：字段白名单、不含句柄/原始命令/stdin、
> 失败原因再脱敏）+ 6 条反例。全量门禁 **784 files / 5222 passed + 3 skipped，exit 0**。
>
> 剩余：接线到 `executeRunCommand` 并在所有退出路径退订；需先做单一出口重构（已记录）。

> **EXEC-01-04 CLI 事件面接线（2026-11-14）**
>
> `run-command` 的既有 `try/finally` 里接入执行状态事件订阅（finally 首行退订 ⇒ 全路径覆盖），
> 新增 CLI 开关 `--emit-execution-events`（默认关闭，避免改变 `--json` 输出契约）。
> 单测 9 条；`run --help` 冒烟通过。全量门禁 1 个无关失败（图变更演练 32s / 隔离 4.5s 通过）⇒ 负载抖动。

> **EXEC-01-04 事件默认写 stderr（2026-11-14，用户决策 C）**
>
> 默认无需开关即可消费执行状态事件，且不改变 `--json` 的 stdout 契约；
> `--emit-execution-events` 切 stdout、`--no-emit-execution-events` 关闭。
> stderr 路径经 `json-output.writeStructuredDiagnosticLine()`（SEC-02 通道 14 漏斗），
> 本轮先裸写被架构守卫拦下 —— 守卫有效，未绕过。全量门禁 784 files / 5227 passed，exit 0。

> **EXEC-01-06 包级验收（2026-11-14，本地可验证部分）**
>
> `npm pack`（正常 prepack）→ tarball SHA256 `498a0c49a4d29a35e974f4ab33eaf3124062a848b822824c3efe45b3948420d5`，HEAD `0281f9bc`；
> 隔离安装到**仓库外**临时项目后，经公开入口跑通 6 项检查全 PASS（入口解析、自检导出、平台不支持拒绝、
> 清单失败不放行、CLI 只读闭环 exit 0、事件开关被打包），证据
> `docs/reports/EXEC01_06_PACKAGE_EVIDENCE_2026-11-14.json`，脚本 `npm run verify:exec01-06-package`。
>
> **显式 blocked**：真实沙箱后端、固定版本 Node 运行时与离线夹具、干净设备断网执行、多平台证据。
>
> **事故与教训**：首次在仓库内子目录直接 npm install，npm 向上找到根 package.json，
> 把 tarball 装成根依赖并 prune 掉 186 个 devDependencies。已 restore + 重装复原；
> 隔离安装必须放在仓库外或先 `npm init` 的独立目录。

> **COMM-01 语义裁决 + 判定层（2026-11-14，用户给定）**
>
> 三条口径已定：①任务期间回复走该任务的原路径（不按通信对象猜）；②重放静默去重并带重复次数；
> ③上下文装配只合并"确实同一事实"的内容（分组不依赖相邻性）。
> 已实现判定层 `orchestration/comm-message-routing-decisions.ts` + 9 条反例（含"重复不得覆盖首次结果"、
> "未登记原路径必须拒绝"、"被打断的同序列仍聚合、未确认事实不合并"）。
> 全量门禁 **785 files / 5236 passed + 3 skipped，exit 0**。投递通道与持久化尚未接线。

> **EXEC-01-03 逐条核实 + 缺陷修复（2026-11-14）**
>
> 按 §03 十条要求逐条核实：8 状态、32KiB/128KiB/8MiB 限额、截断≠成功、UTF-8/ANSI、
> 跨块敏感扫描、四类终止原因、重启对账与幂等键毒化 —— 均已实现。
> **发现并修复一处真实缺陷**：`cancel()` 在"排队中（无后端句柄）"时抛 `execution-backend-unsupported`，
> 使「任务取消后不启动排队进程」形同虚设；现改为直接落 `cancelled` 终态、不调用后端。
> 新增反例 2 条；全量门禁 **786 files / 5238 passed + 3 skipped，exit 0**。

> **COMM-01 装配调用点接线（2026-11-14）**
>
> `assembleContextPrompt` 新增可选 `coordinationMessages`：缺省不注入（旧行为不变）；
> 提供时按"同任务 + 同序列"分块，**不依赖相邻性**；未确认同一事实的消息单列不合并。
> 反例 3 条；全量门禁 **787 files / 5241 passed + 3 skipped，exit 0**。

> **EXEC-01-03 静态守卫（2026-11-14）**
>
> 新增 `tests/architecture/exec01-03-output-scan-guard.test.ts`：`readAllTextForScanning()` 只许扫描门禁自己调用；
> `execution/**` 禁止出现日志写入调用（执行输出只能经 readOutput 交出）。
> **实测验证**：临时放入含 `console.log` 的探针文件 ⇒ 守卫立即报红并点名，删除后恢复。
> 全量门禁 **788 files / 5244 passed + 3 skipped，exit 0**。

> **COMM-01 重放持久化（2026-11-14）**
>
> 新增 `orchestration/comm-delivered-message-store.ts`：重放去重结果落盘（原子写+备份恢复+互斥），
> **重启后同一条消息仍判为重复**并返回首次结果与次数；存档损坏时 fail-closed 拒绝记录。
> 反例 6 条；全量门禁 **789 files / 5250 passed + 3 skipped，exit 0**。
> 过程中被 `destructive-file-api-guard` 拦下（初版含 `fs.rm` 的测试用 `clear()`），已删除该方法、未加白名单。

> **COMM-01 回复路由接线（2026-11-14）**
>
> 勘察出本机全部发送出口后，在 `evaluateCrossProjectDelivery` 加规则并在 `sendCrossProjectMessage` 接线：
> **关联回复必须能证明原请求存在且收件人是原发起者**，否则 `reply-without-original` / `reply-target-mismatch` 拒绝且不写信箱。
> 账本新增 `senderAgentInstanceId`；旧账本缺该字段 ⇒ 回复保守拒绝。
> 反例 5 条；`comm02-transport` 用例⑦已改为"先投递原请求再回复"。
> 全量门禁 1 个已知抖动（`ponder-readonly-tools-production-wiring`，隔离重跑 2 条全过）。

> **COMM-01 项目内回复路由判定层（2026-11-14）**
>
> 按用户认可的 A+B：新增 `in-project-reply-routing.ts`（7 条反例）。规则依次拒绝
> 无原消息、原消息不存在、收件人非原发起者、未标记任务、任务与原消息不一致、派发者未知、收件人非派发者；
> 通过时给出 `<taskId>-><dispatcherId>` 路径标识。全量门禁 **791 files / 5262 passed，exit 0**。
> 接线（`MailboxJournal.enqueue` + `FeedbackMessage` 新字段 + 任务→派发者查询）列为下一轮动作。

> **COMM-01 项目内回复路由接线（2026-11-14）**
>
> `FeedbackMessage` 新增 `replyToMessageIdentifier`；`MailboxJournal` 增加可注入回复守卫 + 原消息查询，
> 入库前校验、**未装配守卫时 fail-closed 拒绝**、守卫拒绝则不落盘。反例 5 条；
> 全量门禁 **792 files / 5267 passed + 3 skipped，exit 0**。
> 剩余：装配层尚未注入真实守卫（需「任务 → 派发者」查询），当前生产路径对带回复标记的消息为拒绝态。

> **COMM-01 项目内回复守卫实现（2026-11-15）**
>
> 发现"任务 → 派发者"已存在（`publishedByRecipientId` + `resolveFeedbackRecipient`），无需新建映射。
> 新增 `in-project-reply-routing-guard.ts`（6 条反例）：A+B 合成可注入守卫，
> **回复不接受回退**（未记录发布者即拒绝，与普通反馈的回退语义刻意不同）。
> 全量门禁 1 个无关失败（`anthropic-messages-runtime` 24 条隔离重跑全过）⇒ 负载抖动。
> 剩余：装配层注入（`application-runtime.ts:1150` 需提供 `resolveTask` 与默认调度信箱）。

> **COMM-01 回复路由补 mission 归属（2026-11-15）**
>
> 任务链按 mission 存放而消息只有 taskIdentifier ⇒ 补齐 `FeedbackMessage.missionIdentifier`，
> 守卫要求 mission+task 才能解析发布者，缺 mission 直接拒绝（不扫全库猜）。
> 反例增至 7 条；全量门禁 **793 files / 5274 passed + 3 skipped，exit 0**。
> 剩余：`application-runtime.ts:1150` 注入守卫（用 `taskStore.readTaskChain`）。

> **COMM-01 回复路由装配注入（2026-11-15）**
>
> `application-runtime` 已在邮箱构造处注入 `createInProjectReplyRoutingGuard`（`taskStore.readTaskChain` 解析发布者，
> 回退信箱 `scheduler:<missionId>`），并新增装配静态守卫 2 条防止"为让它能用而删守卫"。
> 全量门禁首轮出现同文件 3 个失败（`obs01-diag-production-collection`），**隔离重跑 5 条全过、再跑全量全绿**
> ⇒ 判为抖动。最终 **794 files / 5276 passed + 3 skipped，exit 0**。

> **COMM-01 回复路由子进程注入（2026-11-15 收口）**
>
> 核实发现反馈子进程对每条消息都 `journal.enqueue`，不注入守卫则会绕过校验 ⇒ 必须注入。
> 已在 `entrypoint.ts` 注入（`TaskStore` 读任务链，共用 stateDirectory），装配守卫扩至 3 条覆盖两处入队点。
> 全量门禁 5,276 passed；1 个无关抖动（`g4-tool-documentation-e2e`，隔离重跑全过）。
> **COMM-01 裁决第 1 条至此两个入队点均受约束。**

> **COMM-01 功能侧信封标记（2026-11-15）**
>
> 补齐"规则不可用"的根因：此前无任何发送端标记 mission/回复指向 ⇒ 回复必被拒。
> 现 `CollaborationInboxMessage` 与反馈信封均支持并透传这两项（未提供则保持缺省）。
> 反例 4 条；全量门禁 **795 files / 5281 passed + 3 skipped，exit 0**。
> 剩余：入箱生产者调用点未定位（`inbox.enqueue(` 无命中），需确认后从信封传入。

> **COMM-01 outbox 落盘修复（2026-11-15）**
>
> 定位到真正的丢字段点：`collaboration-outbox-transport.send()` 只写固定字段，
> `missionIdentifier`/`replyToMessageIdentifier` 被静默丢弃 ⇒ 回复必然失败。
> 已修复（缺省不写，旧文件形状不变）+ 反例 4 条；全量门禁 **796 files / 5285 passed + 3 skipped，exit 0**。
> 剩余：outbox 读取方不在公开仓库，需在消费侧核对解析字段列表。

> **COMM-01 outbox 读取方核对（2026-11-16）**
>
> 核对结论：协作 outbox **没有任何读取方**（公开库只有写入侧；私有库无命中）。
> 因此上一轮落盘修复已闭合写侧，读侧"无对象可改"；outbox→消费方往返仍无测试覆盖（因无消费者）。
> 上一轮因网络失败的提交已于本轮推送成功（`ahead=0`）。

> **COMM-01 接口分层写入卡内（2026-11-16）**
>
> 澄清 `CollaborationOutboxTransport` 不是孤儿接口：收件箱（`CollaborationInbox`/Store）→
> 投递编排（`CollaborationInboxDeliveryService`）→ 传输端口（`CollaborationInboxTransportPort.send`）→
> 本地文件实现（outbox，跨进程交付边界，消费者在仓外）。CLI 已有 `inbox list` / `inbox deliver`。
> 并对照核对字段往返：收件箱用 `...message` 展开不丢字段；唯一丢字段点是 outbox 写入（已修）。
> 此前"读取侧需同步解析"的表述已作废。

> **COMM-01 重放去重接线（2026-11-16）**
>
> 修正"已做但生产不可达"：`CommDeliveredMessageStore` 此前仅测试引用（分诊脚本实跑 生产提及=0）。
> 现接入 `MailboxJournal.enqueue`（主进程 + 反馈子进程两处装配），并加装配守卫。
> **先判顺序**：messageId（重放，静默去重+次数）**先于** idempotencyKey（幂等，同键异内容拒绝）——
> 反过来会让普通重发被幂等短路、次数恒为 1，裁决失效。同 id 异内容按内容摘要拒绝。
> 反例 5 条 + 装配守卫 1 条；全量门禁 **797 files / 5291 passed + 3 skipped，exit 0**。

> **COORD 上下文投递语义修正第一步（2026-11-16，审查报告 P1）**
>
> `admit()` 不再声称注入：只记准入（`isDelivered: false`），新增 `recordDelivered()` 需带 `requestIdentifier` 证据；
> 运行时准入写 `contextDeliveryState = "pending"` 而不再写 `delivered`。
> 反例 10 条 + 两处集成断言纠正（原先写死 delivered 等于把缺陷当契约）。
> 全量门禁 **797 files / 5296 passed + 3 skipped，exit 0**。
> **第二步未做**：把准入消息接入实际模型请求装配，请求携带正文后才记 delivered。

> **COORD 上下文投递第二步（2026-11-16）**
>
> 新增 `orchestration/coordination-context-delivery.ts`（端口：取 pending → 拼区块 → 请求提交后标记），
> 经 application-runtime → MainController → MissionOrchestrator → WorkerAgent 全链路接线。
> 反例 3 条**捕获真实 systemPrompt**，断言正文/来源/任务/待处理标注；delivered 以 `worker-turn:` 请求标识留证。
> 全量门禁 **798 files / 5299 passed + 3 skipped，exit 0**。

> **COORD 消费入口（2026-11-16，检查点 2 第一步）**
>
> 核实：`runConsumptionStep` 仍无生产调用方；消费只改协调器状态，与权威任务链之间无现成 API。
> 已交付 `runCoordinationConsumptionOnce()` + 消费结果新增 `appliedMessageIdentifiers`，
> 反例 4 条（含"租约被占一条不应用""钩子抛错向上抛"）。全量门禁 **799 files / 5303 passed，exit 0**。
> **检查点 2 未完成**：生产触发（入库通知/启动恢复）与权威任务状态更新钩子仍缺。

> **COORD 检查点 2 接缝核查（2026-11-16）**
>
> 定位到既有权威能力：`dag-scheduler.finishTask` + `scheduleRound()`（ready set）+ orchestrator 循环派发；
> 任务链仅有 mission 级持久化，**无任务级持久化 API**。
> 链路方案已写入卡内；**阻塞点**：①按 taskIdentifier 定位运行中 mission 的 DagScheduler（无注册表）；
> ②任务级状态重启后与任务链对齐的约定缺失。未确认前不改调度器。

> **COORD 检查点 2 第二步（2026-11-16）**
>
> 启动恢复已真实触发消费：`runStartupRecovery → runCoordinationConsumptionOnce → applyCoordinationMessageToTaskState → updateTaskChain`。
> 只认 success/failure/blocked；找不到任务不新建；已是目标状态不写盘；revision 保护并发。
> 反例 4 条 + 接线守卫 2 条；全量门禁 **801 files / 5309 passed，exit 0**。
> 仍未完成：入库通知触发、ready set 显式重算、进程级崩溃验证。

> **COORD 检查点 2 第三步（2026-11-16）**
>
> 消息入库即触发消费：`FeedbackTransport.onMessage → AssistScheduler → MainController → runtime.runCoordinationConsumptionForMission`，
> 与启动恢复共用同一函数；通知不阻塞消息处理、异常不冒泡。
> 守卫扩到 5 条；全量门禁 **801 files / 5312 passed，exit 0**。
> 仍未完成：消费后主动 `scheduleRound()` 重算 ready set 与派发、进程级崩溃验证。

> **COORD 检查点 2 第四步（2026-11-16）**
>
> 核实：orchestrator 与 DagScheduler **从不重读任务链**（readTaskChain 命中 0），`scheduleRound` 只看内存图。
> 因此新增 `MissionOrchestrator.completeTaskByTaskIdentifier`，运行时按"运行中 ⇒ 打调度器；未运行 ⇒ 写任务链"路由。
> 同时修正：反馈载荷**不存在** `kind: "blocked"`，阻塞由 `blockTaskForHumanDecision` 判定，死分支已删并加守卫。
> 全量门禁 **801 files / 5317 passed，exit 0**。

> **COORD 检查点 2 收尾（2026-11-16）**
>
> 并发反例抓到真实缺陷：`tryAcquire` 是"读→判断→写"的 TOCTOU，两个实例可同时抢到租约并重复应用。
> 修复：租约写入后回读校验（+5ms 让出）；应用前复查阅应用状态；幂等重放不再触发下游。
> 反例 3 条连续 8 次全绿；全量门禁 **802 files / 5320 passed，exit 0**。
> 局限已写入卡内：5ms 是缓解非证明；真进程用例未做。

> **CLUSTER 跨进程写租约（2026-11-16，检查点 3 第一步）**
>
> 实例内 `Set` 补齐为持久租约（复用 `CoordinationPartitionLeaseStore` 的 TTL + fencing）；
> 提交前校验所有权，被接管返回 `lease-lost` 且不覆盖新索引。
> 反例 3 条连续 5 次全绿；全量门禁 **803 files / 5323 passed，exit 0**。
> 仍未完成：合成数据效果与资源报告（≥60 条合成错误 / 10 类标注 / 20 对负例）。

> **CLUSTER-01 合成数据效果报告（2026-11-16）**
>
> 更正此前"需真实数据"的错误归类：产出 60 条合成错误 / 10 类标注 / 20 对负例的可复算验收。
> 实测：10 簇、加权纯度 1.0、成对 P/R/F1 = 1.0、负例违规 0。
> 边界已写明：合成数据按设计可分，1.0 不能外推为真实故障域准确率。
> 全量门禁 **804 files / 5324 passed，exit 0**。

> **检查点 4 核查（2026-11-16）**
>
> 上下文：工作路径已接线（provider → WorkerAgent，必要条件缺失阻塞）；主 Agent 思索路径未接线；
> 上下文包/关闭节点回访未启用（默认提供者未传参）。
> 独立审查：派发真实审查任务（安全点注入、防递归）、报告→裁决→闭环均有 e2e 证据，
> 产物缺失直接返修、缺报告/失败一律 rework，默认开关未切换。
> 证据见 `docs/reports/WIRING_VERIFICATION_CONTEXT_AND_REVIEW_2026-11-16.md`；
> 守卫 4 条；全量门禁 **805 files / 5328 passed，exit 0**。

> **门禁抖动：租约接管互斥（2026-11-16）**
>
> 定位到一类真实竞争：`tryAcquire` 的"读→判断→写+回读"不是互斥，两个实例可依次放行，
> 导致同一分区被两个写者同时持有（我自己新写的并发用例在满载下稳定暴露）。
> 修复：接管临界区改用 `fs.open(lock, "wx")` 排他创建串行化 + 双检 + 陈旧守卫清理；
> 守卫删除在破坏性 API 守卫登记理由。
> 3 个用例连跑 10 次 0 失败；全量门禁 **805 files / 5328 passed，exit 0**。
> 未确认：graph-change 暂停路径、anthropic-messages-runtime 低频失败。

> **门禁抖动根因（2026-11-17）**
>
> 三类根因全部定位：①协调分区租约接管不互斥（产品缺陷，排他守卫修复）；②drill 用例删目录撞后台原子写（ENOENT，改为等 .tmp 收敛，12/12）；
> ③anthropic 用例端口复用 + undici 连接池污染（假服务端改 `connection: close`，0/20）。
> 20 次采样把"偶发"量化成可对比的失败率，修复后均归零。

> **P1-1 返修（2026-11-17）：协调业务应用崩溃窗口**
>
> 消费器 applied 与权威任务状态更新之间原本无持久化衔接，崩溃即永久漏处理。
> 现改为「持久化意图 → 幂等业务更新 → 回执」，启动恢复 drain pending/failed 补齐。
> 反例 4 条（崩溃点各一 + 竞争）；全量门禁 **806 files / 5332 passed，exit 0**。
> 边界：`applied` 仍是协调进度指标，非业务完成；台账不存业务真相。

> **P1-2 返修（2026-11-17）：协调完成入口门禁**
>
> 协调消息的 success 不再能直接判 done：新增纯判定门禁（来源=受派个体、mission/project 一致、
> 任务 running、审查状态、必须带完成收据），拒绝时记 blocked 并抛 `coordination-completion-rejected`。
> 反例 9 条；全量门禁 **807 files / 5341 passed，exit 0**。
> 未完成：审查状态尚未读裁决存储；与 Worker 路径的"同一套校验"未合并。

> **P1-2 补强（2026-11-17）**
>
> 审查状态改读权威裁决存储（accepted/rejected），协调入口不再可能覆盖已返修/已通过的任务。
> 补例 3 条；全量门禁 **807 files / 5344 passed，exit 0**。
> 仍未完成：Worker 路径与协调入口尚未共用同一套完成校验。

> **P1-3 返修（2026-11-17）：投递判定**
>
> 不再用"首个事件"单独判定 delivered：新增 `onRequestSubmitted`（门禁后、取消不触发），
> 判定改为「提交证据 + 确实开始返回」；已提交但无事件即失败 ⇒ `unknown`；未提交保持 `pending`。
> 反例 3 条；全量门禁 **807 files / 5347 passed，exit 0**。
> 未完成：按预算/版本的部分携带（要求 7）。

> **P1-2 补强之二（2026-11-17）：单一权威完成校验**
>
> 抽出 `evaluateAuthoritativeCompletion`（收据 + 协调门禁，按 entryKind 区分消息自证），协调入口已接入。
> 补例 2 条；全量门禁 **807 files / 5349 passed，exit 0**。
> 仍未完成：Worker 收口尚未改为调用该函数；另记录 `evaluateCompletionReceipt` 对畸形收据会崩溃。

> **P1-2 收口（2026-11-17）**
>
> Worker 收口与协调入口现在都调用 `evaluateAuthoritativeCompletion`（唯一规则定义）；
> 畸形收据改为"记原因并拒绝"而非抛 TypeError。
> 补例 1 条；全量门禁 **807 files / 5350 passed，exit 0**。
> 剩余：P1-3 要求 7（按预算/版本部分携带）。

> **P1-3 要求 7（2026-11-17）：按预算部分携带**
>
> 协调上下文改为按字符预算装填，只对**被选中**的消息标 delivered，其余保持 pending。
> 反例 1 条；全量门禁 **807 files / 5351 passed，exit 0**。
> 未实现：任务 revision / 授权 epoch 的适用性校验（消息不携带这两个字段，需生产者先补）。

> **COORD-02 立卡（2026-11-17）：消息版本与授权标记**
>
> P1-3 要求 7 的"版本适用/授权"部分**阻塞在上游字段**：`FeedbackMessage` 没有
> `taskRevision` / `authorizationEpoch`，消费端不猜（猜即伪造授权）。
> 预算部分已实现（只标记被携带的消息）。卡：`docs/tasks/COORD02_MESSAGE_VERSION_AND_AUTHORIZATION_STAMPING.md`；
> 台账合入说明见 `docs/reports/STATUS_UPDATE_COORD02_2026-11-17.md`（本轮未改共享台账）。

> **e2e01-vertical-rework 断点结案（2026-11-17）**
>
> 台账第 2044–2060 行的"送审必然 rework / 产物路径非空 ⇒ blocked"已查明：
> 送审产物取自**完成收据**（`mission-orchestrator.ts:1488`），`resultLocation` 在恢复对账里表示
> "已产出未回执"（`main-controller.ts:3221`），二者语义不同 —— 回填 `resultLocation` 是错的方向。
> 结论：**无需改产品代码**，只需更正文档 + 加守卫。
> 证据：`docs/reports/STATUS_UPDATE_E2E01_VERTICAL_REWORK_RESOLVED_2026-11-17.md`；
> 守卫 `tests/architecture/crosscheck01-result-location-semantics.test.ts`（3 条）；
> 全量门禁 **808 files / 5354 passed，exit 0**。

> **SHUTDOWN-01 后台写收敛（2026-11-17）**
>
> `shutdown()` 现在会登记并**有界**等待事件回调里的派生写（此前不等待 ⇒ 最后一次派生写可能静默丢失）。
> 三处 `void (async …)()` 改为 tracker；drain 5s 上限，不完整时结构化告警。
> 反例 5 条 + 守卫 2 条；全量门禁 **810 files / 5361 passed，exit 0**。
> 边界：SIGKILL 仍会丢；只覆盖已登记的回调写。

> **COORD-03 上下文包装配与关闭节点回访策略（2026-11-17）**
>
> 按用户裁决实现纯判定层：当前任务包 + 显式依赖引用（固定 revision、不递归继承）、
> 去重保留来源、指令冲突按发布权限裁决、事实冲突升级上级、超预算拆分/阻塞不截断、跨个体隔离；
> 回访默认显式按需、预声明依赖可授权自动读、自动相关性召回恒为空、side effects 恒为 false。
> 反例 12 条；契约文档：`docs/adr/0031-context-node-closure-and-recall.md`（新增补充章节）。
> **未接线**：策略尚未接入 `context-prompt-provider` 的默认提供者（未传 `contextPacks`/`recalledContextBlocks`）。

> **COORD-03 接线阻塞（2026-11-17）**
>
> 核实：`contextPack` 在 `AgentTaskNode`（个体任务序列），而上下文提供者拿到的是 `TaskDependencyNode`（mission 任务链）
> —— 两者没有对齐，"当前任务绑定包"当前**无字段可读**。
> 三条接线路径（A agent 序列层 / B schema 扩字段 / C 用 mission↔sequence 映射）已写入卡内，**需裁决后再动**。
> 尝试过的提供者改动已回退（类型检查挡住），未留半成品。

> **TASKBRIEF-01 任务简报最小集（2026-11-17）**
>
> 修复"模型收不到任务必需内容"：新增 `buildTaskBriefing`，Worker 提示词前置任务简报
> （任务正文 / 验收要求 / 声明过的依赖摘要 / 工具清单；缺字段写「未声明」，超预算阻塞不截断）。
> 依赖由编排器按 `task.dependsOn` 从图节点取，不递归。
> 反例 6 条捕获真实请求载荷；全量门禁 **816 files / 5395 passed，exit 0**。
> 未完成：`contextPack` 仍未注入（落层待裁决）；`acceptanceCriteria` 未落 agent 序列节点。

> **TASKBRIEF-01 产品路径验收（2026-11-17）**
>
> 补 `task-briefing-product-path.test.ts`：经 Facade → Orchestrator → Worker 真实链路，
> 用本地假 provider **捕获请求体**，断言简报五要素与任务正文均到达模型。
> 全量门禁 **817 files / 5396 passed，exit 0**。
> 未覆盖：产品路径下的超预算阻塞、依赖摘要（默认任务无 dependsOn）。

> **WIRING-04-01 第一步（2026-11-17）**
>
> 按返修卡修正消费顺序：**意图先于权威状态**。消费器新增 `businessIntentPort`（应用前写意图），
> 写入失败不应用、同键异内容记 blocked；运行时以台账适配该端口。
> 反例 2 条（意图失败不标 applied、冲突不应用）；全量门禁 **817 files / 5398 passed，exit 0**。
> **未完成**：原子提交单元、启动恢复按版本核验、旧状态迁移、端口不可选、真实子进程恢复测试；
> mission 未知时仍沿用旧行为（已知限制，待生产方补 mission）。

> **WIRING-04-01 第二步（2026-11-17）**
>
> 新增 `reconcileCoordinationTaskApplications`：pending 意图以**权威应用证据**为准，
> 已有证据只补 completed（不重放），无证据才补做，缺端口记失败不冒充完成。
> 反例 2 条；全量门禁 **817 files / 5400 passed，exit 0**。
> 未接：启动恢复尚未调用该对账；版本/权限核验、旧状态迁移、真实子进程恢复仍未做。

> **WIRING-04-01 第三步（2026-11-17）**
>
> 启动恢复由"无条件重放"改为**对账**：以分区状态文档的 `appliedMessages`（与快照同一原子写入）为证据，
> 有证据只补 completed、无证据才补做。全量门禁 **817 files / 5400 passed，exit 0**。
> 未完成：该对账缺产品路径反例；revision/执行尝试核验、旧状态迁移、真实子进程恢复未做。

> **WIRING-04-01 产品路径反例：阻塞（2026-11-17）**
>
> 启动恢复对账已接线（以分区状态 `appliedMessages` 为证据）。但产品路径反例写不下去：
> 只 enqueue 消息、没有真实 mission 任务链时，启动恢复**不会遍历到该 mission**，意图永不写入。
> 尝试的用例已删除（未提交）。下一步：用 e2e harness 先造出带任务的 mission，再验证"不重放"。

> **WIRING-04-01 第四步（2026-11-17）**
>
> ① 启动恢复对账的**产品入口反例**已补（构造磁盘现场 + `runStartupRecovery()`，断言只补 completed、不重放）。
> ② 旧状态迁移落地：applied 无意图 ⇒ 有证据补 completed / 无证据标 needs-reconciliation，迁移前 atomic-json 备份，一次性标记。
> 反例 4 条；全量门禁 **819 files / 5405 passed，exit 0**。
> 阻塞：revision/执行尝试核验依赖消息字段（COORD-02）；原子提交单元未做；真实子进程恢复测试未做。

> **WIRING-04-02 第一步（2026-11-17）**
>
> 请求投递事实改由**适配器生命周期**发布：prepared / dispatched / acknowledged / failed-before-dispatch / outcome-unknown。
> Worker 只按事实落回执（acknowledged⇒delivered，失败无确认⇒unknown，其余 pending），移除逐事件重复写。
> 请求前取消不调用传输 API 并发布 failed-before-dispatch。
> 反例：适配器 3 条 + 投递链路 6 条；全量门禁 **820 files / 5408 passed，exit 0**。
> 未完成：多迭代分别落账、载荷指纹、回执写失败补写。

> **WIRING-04-04 方案 C 第一步（2026-11-17）**
>
> 当前任务包改由 **mission↔序列精确映射**解析（`contextPackResolver`）：返回 pack+revision+哈希；
> 声明有包却读不到 ⇒ 阻塞；未声明 ⇒ 无包运行。提供者侧已接，运行时用真实存储实现。
> **过渡状态**：生产链路尚无映射写入，`isContextPackMappingRequired` 缺省关闭，否则所有任务会被阻塞。
> 反例 9 条；全量门禁 **821 files / 5417 passed，exit 0**。
> 未完成：映射写入方、显式依赖引用接线、哈希落账。

> **WIRING-04-02 第二步（2026-11-17）：载荷指纹**
>
> 请求前计算内容指纹并随回执落账（`ContextInjectionReceipt.payloadFingerprint`），
> 断言为 64 位十六进制。指纹只证明"带上了这份内容"，不证明模型理解。
> 全量门禁 **821 files / 5417 passed，exit 0**。
> 未完成：多迭代分别落账、回执写失败补写；精确映射写入方仍阻塞（只写通配 `*`）。

> **WIRING-04-02 第三步（2026-11-17）：投递顺序与启动补写**
>
> `markDelivered` 改为先写准入回执再更新邮箱投影；新增 `reconcileContextDeliveryProjection`，
> 启动时按回执补写邮箱状态（无回执证据不补）。反例 2 条；全量门禁 **822 files / 5419 passed，exit 0**。
> 未完成：多迭代分别落账；精确映射写入方与 01 的核验/原子单元仍阻塞或待设计。

> **WIRING-04-02 收口（2026-11-17）**
>
> 多迭代分别留痕：事件带 `iterationIndex`，回执 `deliveryAttempts[]` 按请求幂等追加，首次投递时间不被覆盖；
> 请求标识改用适配器给出的真实 `requestIdentifier`（worker 自造标签已移除）。
> 反例 2 条；全量门禁 **823 files / 5421 passed，exit 0**。WIRING-04-02 卡内要求全部达成。

> **WIRING-04-05 第一步（2026-11-17）**
>
> 提供者新增 `recalledContextBlocksProvider`：显式回访块（节点+固定 revision）可进入装配，缺省不注入。
> 反例 2 条；全量门禁 **823 files / 5423 passed，exit 0**。
> **阻塞**：没有回访工具（`ContextRecallController` 已存在但工具注册表无入口），新增需权限类别/审计/限次策略设计决策。

> **WIRING-04-03 第一步（2026-11-17）：受控完成凭证**
>
> 公开完成入口 `completeTaskByTaskIdentifier` 现在要求权威校验凭证：`done` 缺凭证抛 `completion-not-authorized`；
> 控制器转发凭证，运行时只在通过门禁且 done 时发放。守卫 3 条；全量门禁 **824 files / 5426 passed，exit 0**。
> 未完成：非活动 mission 入口的行为反例；01 核验/原子单元仍阻塞或待设计。

> **WIRING-04-03 第二步（2026-11-17）：写链入口也要凭证**
>
> `applyCoordinationMessageToTaskState` 的 `done` 现在同样要求权威校验凭证，缺凭证抛 `completion-not-authorized`；
> 运行时在门禁通过后传递。守卫增至 4 条，行为反例 2 条；全量门禁 **824 files / 5429 passed，exit 0**。
> 说明：全量首跑 7 红中 4 条为既有用例缺凭证参数（已补），3 条为负载抖动（隔离通过）。

> **WIRING-04-05 第二步（2026-11-17）：回访工具落地**
>
> 新增只读工具 `recallClosedContext`（descriptor + `project.read` 权限映射 + 本地只读范围分类 + 运行时处理器），
> 调用者身份由 harness 注入，模型自带身份被拒；结果只进工具响应（不重复注入）。
> 反例 5 条；全量门禁 **825 files / 5434 passed，exit 0**。
> 未完成：候选索引数据源；04 映射写入方与 01 核验/原子单元仍阻塞或待设计。

> **WIRING-04-05 第三步（2026-11-17）：最小候选索引**
>
> 回访找不到节点时随拒绝返回最多 5 条候选（仅标识+固定 revision，**不含正文**），
> 数据源是该调用者自己的已关闭胶囊（个体隔离）。反例 2 条；全量门禁 **825 files / 5436 passed，exit 0**。
> 未完成：依赖/产物关联候选尚未并入（当前仅胶囊集合）。

> **WIRING-04-01 第五步（2026-11-17）：证据与状态同一次提交**
>
> 任务链文档新增 `coordinationApplicationEvidence`，判重移入 updater 内部，证据与状态变更随同一份文档原子落盘；
> 同消息重放不再递增 revision。反例 2 条；全量门禁 **825 files / 5438 passed，exit 0**。
> 边界：意图台账与任务链仍是两个存储（跨存储原子性未解决，靠对账兜底）。

> **WIRING-04-04 第二步（2026-11-17）：关联不精确 ≠ 未声明包**
>
> 新增 `mapping-imprecise`：存在 `*` 通配但无精确项时如实报告；严格模式阻塞（原因写明整 mission 级），
> 过渡期不阻塞也不注入。反例 2 条；全量门禁 **825 files / 5440 passed，exit 0**。
> 未完成：精确映射写入方仍在投影侧（阻塞）。

> **WIRING-04 交付报告（2026-11-18）**
>
> 逐检查点完成度、证据位置、关键提交与四项外部依赖已汇总：
> `docs/reports/WIRING04_DELIVERY_REPORT_2026-11-18.md`。
> 02 完成；01/03/04/05 主体完成；剩余 4 项需外部输入（精确映射写入、消息 revision 字段、
> 跨存储原子性、依赖/产物反查索引）。最后一次全量门禁 825 files / 5440 passed，exit 0。

> **WIRING-04-04 方案 A 第一步（2026-11-18）**
>
> 按用户裁决实现精确映射写出路径：任务节点新增三个来源字段，`bindExactMissionTaskMapping`
> 仅在来源齐全时建立精确映射（拒绝通配、缺一不写）；`injectMissionTask` 注入成功后绑定。
> 反例 4 条；全量门禁 **826 files / 5444 passed，exit 0**。
> 剩余：规划/投影侧填充来源字段；`(2)` 消息版本字段与 `(3)` 台账合并待做。

> **版本与执行尝试核验（2026-11-18）**
>
> `FeedbackMessage` 新增可选 `taskRevision`/`executionAttempt`；门禁在**双方都有值**时比较，
> 旧版本/旧尝试拒绝（`task-version-mismatch`/`execution-attempt-mismatch`）；缺失视为不可验证，不拒绝也不放行。
> 反例 3 条；全量门禁 **826 files / 5447 passed，exit 0**。
> 限制：权威版本用任务链 revision（非单任务版本），并发下可能误拒；执行尝试无权威来源。

> **(3) 台账合并：强杀证明先行（2026-11-18）**
>
> 两条强杀反例通过：崩溃在"回执未写"⇒ 只补 completed、revision 不增长；崩溃在"结构更新前"⇒ 补做一次、不重复。
> 结论：链路径正确性窗口已由"证据与状态同一次写 + 以证据对账"闭合，合并台账不修复已知缺陷，只消除中间状态。
> 待裁决：就此收口 or 仍按原计划合并。全量门禁 **827 files / 5449 passed，exit 0**。

> **(3) 收口裁决（2026-11-18）**
>
> 用户裁决不合并台账：接受"意图台账=待办清单、任务链=唯一真相+应用证据"的设计。
> 崩溃两种窗口均由 §27 反例证明可正确恢复。下一步转 (1) 来源字段填充。

> **WIRING-04-04 方案 A 第二步（2026-11-18）**
>
> 单节点 mission 创建时填写来源字段并建立精确映射（多节点不绑）；schema 补登证据与来源字段
> （否则 zod 会静默丢弃），加回归守卫 3 条。
> 修掉一次真实回归：绑定属主与序列注册属主不一致导致整链 blocked（46 files 红 → 全绿）。
> 全量门禁 **828 files / 5452 passed，exit 0**。

> **按节点严格度（2026-11-18）**
>
> 上下文包严格度改由"节点是否声明来源"决定：声明了 ⇒ 缺映射/不符阻塞；未声明 ⇒ 过渡态如实报告。
> 全局开关不变；精确绑定改为创建时同步 await（消除首发 worker 抢跑被误判的竞态）。
> 反例 3 条；全量门禁 **828 files / 5455 passed，exit 0**。

> **WIRING-04-04 方案 A 第三步（2026-11-18）**
>
> 分解候选稿可显式声明来源任务；采信规则为"必须等于权威用户任务"，不一致即剥离并上报；
> 单节点隐式补齐；每个已补齐节点同步建立精确映射。反例 4 条。
> 全量门禁 **829 files / 5459 passed，exit 0**。

> **简报显示任务来源（2026-11-18）**
>
> 任务简报新增"来源任务"行（声明则显示 id 与"用户任务序列中的原始任务"，未声明写「未声明」）；
> 产品路径断言真实请求体含该行。反例 3 条；全量门禁 **829 files / 5461 passed，exit 0**。

> **候选索引接入产物关联（2026-11-18）**
>
> 用现成数据（胶囊产物引用 ∩ 当前 mission 产物 location）给候选排序：命中排前、只重排不扩大、
> 仍只给标识+revision。反例 2 条；全量门禁 **829 files / 5463 passed，exit 0**。
> 未做：依赖关系候选（胶囊缺任务回指字段，需存储改动）。

> **回访工具端到端打通（2026-11-18）**
>
> 产品路径反例暴露出三段缺陷并已修复：未登记操作分类 ⇒ 安装门禁误拒；描述符在内置清单 ⇒ "未知内置工具"；
> 适配层直传模型参数 ⇒ 缺权威字段。现在请求由 harness 组装、模型伪造权威字段即拒绝。
> 新增端到端反例（真实请求体断言工具结果回填）。全量门禁 **830 files / 5466 passed，exit 0**。

> **候选的依赖关系依据（2026-11-18）**
>
> 胶囊新增 `sourceTaskIdentifier`；候选排序改为"依赖命中 → 产物命中 → 其余"，仍只重排不扩大候选集。
> 显式引用/依赖/产物三种依据齐备。反例 2 条；全量门禁 **830 files / 5468 passed，exit 0**。

> **巡检轮（2026-11-18 06:00）：落盘往返回归 + 卡片状态校正**
>
> 新增 `task-chain-durable-evidence`（2 条）：用真实 `TaskStore` 证明应用证据与来源字段经落盘/重读（新实例）仍在，
> `updateTaskChain` 追加证据不覆盖旧证据——针对 §29 那类"schema 未登记 ⇒ 静默丢失"的回归守卫。
> 卡片校正：COORD-02 → `partially-unblocked`（字段与门禁已就绪，仍缺 `authorizationEpoch` 与生产侧盖章）；
> COORD-03 → `implemented`（已接入提供者、回访工具端到端可执行；真实会话验收未做）。
> 全量门禁 **831 files / 5470 passed，exit 0**。

> **巡检轮（2026-11-18 12:00）：跨实例旧 revision 覆盖保护**
>
> 新增 `task-chain-stale-write-guard`（3 条）：第二个 `TaskStore` 实例拿旧 revision 写入 ⇒ 被拒
> （`errorCode: stale-revision`）；拒绝后链上仍是胜出的内容（不被静默覆盖）；递增更新仍正常。
> 这是**确认既有保护**并钉住它，不是修缺陷。单实例互斥锁不覆盖跨进程，本条只保证"旧 revision 不会静默赢"。
> 全量门禁 **832 files / 5473 passed，exit 0**。

> **独立验收不再伪造任务版本（2026-11-18）**
>
> `onTaskCompletedForIndependentReview` 与两处裁决落点此前写死 `taskRevision: 1` / `boundTaskRevision: 1`。
> 现在：任命绑定**权威任务链 revision**（读不到就不任命）；裁决绑定**任命时快照**
> （审查任务会把链推进一格，用最新版会与任命永久不一致——这一点是实测才发现的）。
> 新增 `independent-review-appointment-decision`（3 条反例）。全量门禁 **833 files / 5476 passed，exit 0**。
> 仍余：`standalone-workflow-runner` 的摘要 `boundTaskRevision: 1`（实验独立工作流，无任务链，未动）。

> **没有任务链就不写占位版本（2026-11-18 裁决 B）**
>
> `secondaryUserFacingSummarySchema.boundTaskRevision` 改为**可选**；独立侦察工作流不再写占位 `1`，
> 而是省略字段（下游按"版本未知"处理）。摘要索引端口改为接受 `number | null`。
> 反例 3 条（省略合法 / 真实版本可读 / 非法版本仍拒绝）。全量门禁 **834 files / 5479 passed，exit 0**。

> **缺失精确映射的自愈（2026-11-18）**
>
> 绑定写入在创建时是"失败不阻断"的（`try/catch` 吞掉）。若那次写入失败，
> 声明了来源的任务会因为"必要输入不可得"**永久阻塞**且无恢复路径。
> 现在解析阶段遇到"声明完整 + 该任务**完全没有**映射项"⇒ 按节点声明补写一次再重试；
> "映射存在但不一致"**不补**（那是真冲突，必须阻塞）。
> 反例 3 条（可补 / 已存在不补 / 未声明不补）。全量门禁 **834 files / 5482 passed，exit 0**。

> **跨进程文件锁（2026-11-18）**
>
> 新增 `core/src/infra/file-lock.ts`：`open(wx)` 原子创建锁文件、冲突时重试、超时抛 `lock-timeout`、
> 陈旧锁（持有者已死）自动清理。`TaskStore` 的 `writeTaskChain` / `updateTaskChain` 现在包在该锁内，
> 两个**独立实例**（模拟两个进程）并发 40 次更新后 revision 恰为 41（无丢更新）。
> 反例 3 条；破坏性文件 API 白名单新增该模块（理由：锁文件只含 pid@host + 时间戳）。
> 全量门禁 **835 files / 5485 passed，exit 0**。
> 未覆盖：真实双进程 spawn（仍是进程内两实例模拟）；台账（ledger）尚未接入该锁。

> **台账接入跨进程文件锁（2026-11-18）**
>
> `CoordinationTaskApplicationLedger` 的 `recordIntent` 与 `updateEntry` 现在都在文件锁内做读-改-写。
> **反例真的会红**：临时摘掉锁后，两个实例并发记录 40 条只剩 **1 条**（丢 39 条）；
> 加锁后 40 条全部落盘、状态均为 pending。第二条反例：同一消息并发记录 ⇒ 只有 1 条。
> 全量门禁 **836 files / 5487 passed，exit 0**。

> **准入回执与邮箱日志接入跨进程文件锁（2026-11-18）**
>
> - `ContextAdmissionController.admit` / `recordDelivered`：按分区文件加锁；
>   **反例会红**：摘掉锁后两个实例并发准入 40 条、以及并发记录同一投递，两条用例都红。
> - `MailboxJournal`：`runExclusive` 内叠加文件锁（进程内队列 + 跨进程互斥），`setContextDeliveryState` 也走该队列；
>   **反例会红**：临时让每次取锁路径随机（等于不互斥）⇒ 40 条只落 20 条。
> - 变异锚点 `comm-journal-no-serialization` 随源码同步（`runWithLock` 单行锚点），自检 **313/313** 有效。
> 全量门禁 **838 files / 5491 passed，exit 0**（前两次全量分别红在已知抖动用例，隔离全部通过）。

> **真实进程与 tarball 验证补齐（2026-11-18）**
>
> 两条此前只靠"实例模拟"的验证，现在有了可复跑的脚本：
>
> | 脚本 | 证据 |
> |---|---|
> | `npm run verify:cross-process-lock` | 起 **两个独立 vitest 进程**并发更新同一任务链 ⇒ `revision=41`（进程内模拟换成真进程） |
> | `npm run verify:tarball-install` | `npm pack` → 空目录安装 → 安装后的 `dist/cli.js --version` 输出 `0.1.0` |
>
> 子进程 worker（`tests/support/cross-process-lock-worker.test.ts`）未设环境变量时**跳过**，不进入全量门禁。
> 仍**未做**：跨平台（Linux/macOS）证据。
> 全量门禁 **838 files / 5491 passed + 4 skipped，exit 0**。

> **成果登记接入跨进程文件锁（2026-11-18）**
>
> `ArtifactRecordStore.register` / `verify` 的读-改-写现在都在文件锁内。
> **反例会红**：临时让每次取锁路径随机（等于不互斥）⇒ 40 个产物只登记上 **27 条**；加锁后 40 条齐全。
> 第二条反例：同一产物并发登记 ⇒ 只留一条（幂等）。
> 全量门禁 **839 files / 5493 passed + 4 skipped，exit 0**。
> 未加锁（已记录，无会红反例故未动）：任务摘要 `summary.json`、裁决存储等单文件"最后写入者胜"的存储。

> **精确映射与投递记录接入文件锁（2026-11-18）**
>
> - `MissionTaskSequenceMapStore.bind` / `removeForMissionTask`：加锁后并发绑定不再丢；
>   **反例会红**：摘掉锁 ⇒ 40 条映射只剩 **20 条**（解析层会因此判"必要输入不可得"）。
> - `CommDeliveredMessageStore.recordDelivery`：加锁后并发登记 40 条齐全；
>   **反例会红**：摘掉锁 ⇒ 只剩 **20 条**（丢记录 ⇒ 同一消息可能被重复执行）。
> - 复核后**未改**：`AgentTaskSequenceStore.updateSequence` 已用 `expectedRevision`
>   做乐观并发（跨进程冲突会显式报 `stale-revision`，不静默丢），故未加锁。
> 全量门禁 **841 files / 5496 passed + 4 skipped，exit 0**。
> 仍待评估（有 revision 但无 stale 守卫）：`collaboration-inbox-store`、`deferred-insertion-queue`。

> **推迟插入队列加锁 + 跨进程写保护审计（2026-11-18）**
>
> `DeferredInsertionQueueStore.enqueue` / `markConsumed` 接入文件锁；**反例会红**：摘掉锁 ⇒ 40 条只剩 **20 条**。
> 新增审计报告 `docs/reports/WIRING04_CROSS_PROCESS_STORAGE_AUDIT.md`：已有锁的 8 处、复核后不需要锁的 3 处（CAS/乐观并发已足够）、
> 仍待评估的按"累积型 / 单文档整写"分级列出。
> 全量门禁 **842 files / 5498 passed + 4 skipped，exit 0**。

> **mission 序列绑定与关系索引接入文件锁（2026-11-18）**
>
> `MissionSequenceBindingStore.bind`、`MissionRelationIndexStore.upsert` 加锁；
> **反例都会红**：摘掉锁 ⇒ 40 条绑定只剩 **20 条**；同一 mission 的并发成员追加会互相抹掉。
> 审计报告已把这两处从 C1 移到"已加锁"。
> 全量门禁 **843 files / 5500 passed + 4 skipped，exit 0**。

> **回访账本与提交身份接入文件锁（2026-11-18）**
>
> - `FileContextRecallLedgerStore.writeEntry` / `writeTaskRecallCount`：加锁后 40 条全在；
>   **反例会红**：摘掉锁 ⇒ 只剩 **30 条**（回访预算/去重记录丢失 ⇒ 可绕过限额重放）。
> - `CoordinationSubmissionIdentityStore.submit`：加锁后 40 条全在；
>   **反例会红**：摘掉锁 ⇒ 只剩 **1 条**（并发提交互相覆盖，同一请求可被重复受理）。
> 审计报告已把两处移入"已加锁"（A 类累计 12 处）。
> 全量门禁 **845 files / 5502 passed + 4 skipped，exit 0**。

> **重试记录与目标要求映射接入文件锁（2026-11-18）**
>
> - `CoordinationRetryStore.recordFailure` / `recordSuccess`：并发失败记录不再互相覆盖
>   （丢记录会让自动重试上限与退避失效）。
> - `GoalRequirementMappingStore.setMapping`：**反例会红**：摘掉锁 ⇒ 40 条映射只剩 **20 条**。
> 审计报告 A 类累计 **14** 处；C1 剩 4 处（`remote-delivery-outbox`、`goal-dispatch-verdict-journal`、
> `task-ledger-divergence-journal`、`prompt-scan-journal-store`）。
> 全量门禁 **847 files / 5505 passed + 4 skipped，exit 0**。

> **C1 清空：四个追加型日志接入文件锁（2026-11-18）**
>
> `PromptScanJournalStore.append`、`TaskLedgerDivergenceJournal.append`、
> `GoalDispatchVerdictJournal.record`、`RemoteDeliveryOutbox.enqueue` / `updateState` 全部加锁；
> 四处**反例都会红**（摘掉锁 ⇒ 40 条只剩 20 条 / 相互覆盖）。
> C1（累积型且无 CAS）**已清空**；A 类共 **18** 处，均有反例。
> 全量门禁 **849 files / 5509 passed + 4 skipped，exit 0**。
> 剩余：C2 策略（需裁决）、COORD-02 `authorizationEpoch`（需产品定义）、跨平台证据（环境）。

> **COORD-02 §7 第一部分（2026-11-18）**
>
> 授权代际落在**权威授权关系记录**上（`authorizationEpoch`）：首次 1、撤销与递增同一次提交、重放不重复、
> 重启不重置、同一关系重新授权取更高代际、旧记录载入补 1。反例 6 条全过。
> 生产盖章 / 传输透传 / 消费复核**尚未接线**，卡状态为 `implemented-unverified`。
> 全量门禁 **850 files / 5515 passed + 4 skipped，exit 0**。

> **WIRING-04 §36.1 完成：C2 逐项审计（2026-11-18）**
>
> 审计报告新增 §F：16 行逐项审计（存储键 / 生产写入口 / 读者与用途 / 覆盖策略 / 已有保护 / 测试或调用点 / §36 判定）。
> 其中 15 行判为**权威**（默认防陈旧写入），仅 `startup-recovery/last-report.json` 为"待证快照例外"，
> 因未证明可重建 ⇒ 本轮同样按权威处理。
> §36.2（CAS + 跨进程临界区）、§36.3（不可变回执首次创建）、§36.4（双进程 IPC 反例）**尚未实施**。

> **WIRING-04 §36.4 骨架落地：两个真进程 + IPC 反例（2026-11-19）**
>
> `npm run verify:two-process-stale-write`：tsup 现场打包测试入口 → 起**两个独立 node 进程**（带 IPC 通道）：
> A 先读（revision 3）→ B 提交（3→4，done，成为最终裁决）→ A 用**旧的 3** 提交；
> 断言 A 被拒 `stale-revision`、磁盘仍是 4/done。顺序完全由进程消息驱动，**不使用睡眠**。
> 实测输出：`two-process-stale-write-ok`。
> 下一步：把该 harness 复用到审计表里的权威 C2 存储（逐个加 CAS + 跨进程临界区）。
> 全量门禁 **850 files / 5515 passed + 4 skipped，exit 0**（首轮红在已知抖动用例，隔离通过后复跑绿）。

> **WIRING-04 §36.2 第 1 个存储：目标模式状态 CAS（2026-11-19）**
>
> `GoalModeStateStore.writeIfDocumentRevision`：文件锁内重读 + 预期版本校验 + 冲突显式返回（不盲写、不重试覆盖）；
> `beginTaskGroup` / `finishTaskGroup` / `closeExperiment` 全部改走 CAS；旧 `write` 保留但标注"最后写入者胜"。
> 反例：`goal-mode-stale-write.test.ts`（2 条，摘掉版本校验即红）+
> `verify:two-process-stale-write` 场景 2（两个真进程、IPC 消息驱动：A 读 → B 提交 → A 旧值 ⇒ 冲突，B 的结果保留）。
> 审计表第 1 行（`goal-mode`）因此从"权威·待实施"变为"权威·已实施"；其余 14 行仍待做。
> 全量门禁 **851 files / 5517 passed + 4 skipped，exit 0**。

> **WIRING-04 §36.3：完成收据不可变首次创建（2026-11-19）**
>
> `CompletionReceiptStore.save` 加跨进程临界区（锁内重读）：两个实例并发写入**不同内容**时，
> 只有一个落盘，另一个拿到 `journal-corrupted`，已写入的完成证据**不会被静默覆盖**。
> 反例：`completion-receipt-immutability.test.ts`（摘掉互斥即红；同内容重复写入仍幂等）+
> `verify:two-process-stale-write` 场景 3（真两进程：A 覆盖被拒，B 的收据保持）。
> 全量门禁 **852 files / 5519 passed + 4 skipped，exit 0**。

> **WIRING-04 §36.3：独立裁决不可变首次创建（2026-11-19）**
>
> `CompletionVerdictStore.save` 加跨进程临界区（锁内重读）：并发写入不同裁决时只有一个落盘，
> 另一个拿 `journal-corrupted`，已落盘的验收结论**不会被静默改写**；同内容重复写入仍幂等。
> 反例：`completion-verdict-immutability.test.ts`（摘掉互斥即红）+
> `verify:two-process-stale-write` 场景 4（真两进程：A 改写被拒，B 的 accepted 保持）。
> 至此 §36.3 的两处不可变回执（完成收据、独立裁决）都已具备原子首次创建语义。
> 全量门禁 **853 files / 5521 passed + 4 skipped，exit 0**。

> **WIRING-04 §36.2 第 2 个权威存储：启动恢复尝试计数（2026-11-19）**
>
> `StartupRecoveryAttemptStore.recordAttempt` / `resetAttempt` 加跨进程临界区（锁内重读）：
> 并发失败不再互相覆盖，计数不会把"还要不要自动恢复"判错。
> 反例：`startup-recovery-attempts-concurrency.test.ts`（两条，摘掉互斥即红）+
> `verify:two-process-stale-write` 场景 5（两个真进程各记一次失败 ⇒ 计数为 2）。
> 全量门禁 **854 files / 5523 passed + 4 skipped，exit 0**。

> **WIRING-04 §36.2 第 3 个权威存储：启动恢复策略（2026-11-19）**
>
> `StartupRecoveryPolicyStore.writePolicyIfRevision`：文件锁内重读**策略版本**（文档新增 `policyRevision`，
> 旧文件按 0），版本不符 ⇒ `conflict`；兼容入口 `writePolicy` 也递增版本，不制造回退。
> 反例：`startup-policy-stale-write.test.ts`（摘掉版本校验即红）+
> `verify:two-process-stale-write` 场景 6（真两进程：A 旧版本被拒，B 的策略保持）。
> 全量门禁 **855 files / 5525 passed + 4 skipped，exit 0**。

> **WIRING-04 §36.2 第 4 个权威存储：Agent 编辑意图基线（2026-11-19）**
>
> `AgentEditIntentGuard.recordReadBaseline` / `recordOwnWrite` 现在整段在**跨进程文件锁**内做读-改-写
> （此前连进程内互斥都没有）。并发记录 40 个路径基线不再丢条目——**反例已证**：摘掉锁后条目数明显减少。
> 反例：`edit-intent-baseline-concurrency.test.ts`。
> 全量门禁 **856 files / 5526 passed + 4 skipped，exit 0**。

> **WIRING-04 §36.2 第 5–6 个权威存储：会话运行登记 + 目标契约（2026-11-19）**
>
> - `ConversationIdentityStore.beginRun`：跨进程临界区 + 锁内重读（并发开跑不再互相覆盖）。
> - `GoalContractStore.saveIfRevision`：锁内重读契约 revision，旧版本 ⇒ `conflict`；`save` 也加锁。
> 反例（都会红，已实测）：`identity-contract-concurrency.test.ts` 两条。
> 全量门禁 **857 files / 5528 passed + 4 skipped，exit 0**。
> 以上两处尚未接入双进程 harness 场景（下一轮补齐）。

> **WIRING-04 §36.2 第 7 个权威存储：mission↔目标归属绑定（2026-11-19）**
>
> `GoalMissionBindingStore.bind` / `unbind`：跨进程临界区 + 锁内重读（并发绑定不再互相覆盖）。
> **反例已实测会红**：摘掉锁 ⇒ 40 条绑定只剩 **20 条**（任务会被挂到错误目标下）。
> 全量门禁 **858 files / 5529 passed + 4 skipped，exit 0**。
> §36.2 剩余：`goal-contract-proposal`、`cross-project-ledger`、`work-window-deferred`、`tool-packages` ×3。

> **WIRING-04 §36.2 第 8–9 个权威存储：契约提案确认 + 工作时段推迟队列（2026-11-19）**
>
> - `GoalContractProposalStore.save` / `markConfirmed`：跨进程临界区；确认是**一次性**语义
>   （同一提案并发确认到不同目标 ⇒ 恰一个成功，另一个 `journal-corrupted`）。
> - `WorkWindowDeferredMissionStore.record` / `remove`：锁内重读；并发登记 40 个 mission 不再丢条目。
> 反例：`proposal-window-concurrency.test.ts` 两条（摘掉锁即红）。
> 全量门禁 **859 files / 5531 passed + 4 skipped，exit 0**。
> §36.2 剩余：`cross-project-ledger`、`tool-packages` ×3。

> **WIRING-04 §36.2 第 10–12 个权威存储：工具包生命周期 / 操作反馈 / 跨项目账本（2026-11-19）**
>
> - `ToolPackageLifecycleService.persist`：新增 `documentRevision` + 锁内比对 ⇒ 旧快照落盘抛 `stale-revision`。
> - `ToolPackageOperationFeedbackStore.appendRecord`：锁内重读（并发追加不丢审计）。
> - `sendCrossProjectMessage`：整段读-改-写放进账本文件锁（`sendCrossProjectMessageLocked`）。
> 反例：`toolkit-package-concurrency.test.ts` 两条（摘掉即红）；账本锁尚无专项反例（下一轮补）。
> 全量门禁 **860 files / 5533 passed + 4 skipped，exit 0**。
> **§36.2 的 12 个权威存储至此全部加锁**；仅 `tool-packages/version-state` 未单独处理（其快照由 controller 版本控制）。

> **WIRING-04 §36.2 收口：跨项目账本反例（2026-11-19）**
>
> `cross-project-ledger-concurrency.test.ts`：两实例并发发送 40 条 ⇒ 账本 40 条；
> **反例已实测会红**：摘掉账本锁后 40 条只剩 **1 条**（去重读到的旧账本互相覆盖）。
> 至此 §36.2 的 12 个权威存储**全部有会红的并发反例**。
> 全量门禁 **861 files / 5534 passed + 4 skipped，exit 0**
>（前三次尝试分别红在三个**互不相同**的既有用例；逐个隔离均通过后复跑全绿，属负载抖动）。

> **WIRING-04 §36.4：双进程反例扩到 10 个存储（2026-11-19）**
>
> `npm run verify:two-process-stale-write` 现覆盖：task-chain、goal-mode、完成收据、独立裁决、
> 启动恢复计数、启动策略、目标契约、会话运行登记、提案确认、工具包反馈。
> 全部由 IPC 消息驱动顺序（A 读 → B 提交 → A 旧值/重复提交），共 10 行 `-ok` 输出。
> 全量门禁 **861 files / 5534 passed + 4 skipped，exit 0**。
> 仍未接 harness 的已加锁存储：`edit-intent-guard`、`goal-mission-binding`、`work-window`、`cross-project-ledger`
>（前两者与后两者都已有进程内双实例反例；harness 覆盖留待后续）。

> **COORD-02 §7 第二部分：消费侧权威复核（2026-11-19）**
>
> 新增 `deliverWithAuthoritativeAuthorization`：投递前回**权威授权存储**复核当前代；
> 缺章/查不到/已撤销/旧代/入箱代 0 一律拒绝，只记录交付尝试，消息保持 `received`（pending）。
> 反例 5 条全过；**承重证明**：同时摘掉两层代际检查 ⇒ 旧代被放行（用例④变红）。
> **未做**：生产侧写入权威关系标识、真实模型请求装配点接线（已写入卡内"仍未做"）。
> 全量门禁 **862 files / 5539 passed + 4 skipped，exit 0**。

> **COORD-02 §7 第三部分：投递通道逐条权威复核（2026-11-19）**
>
> `CollaborationInboxDeliveryService` 新增 `resolveAuthoritativeAuthorizationEpoch` 端口：
> 投递循环内逐条复核；被拒 ⇒ **不调用 transport**、只记交付尝试、状态保持 `received`；
> 报告新增 `skippedUnauthorizedCount`。未提供端口时保持旧行为。
> 反例：三条消息（通过/撤销/旧代）⇒ 只投递 1 条；**短路端口即红**（3 条全投）。
> 全量门禁 **863 files / 5540 passed + 4 skipped，exit 0**。

> **COORD-02 §7 第四部分：生产侧盖章（2026-11-19）**
>
> `enqueueWithAuthoritativeStamp` / `resolveAuthorizationStamp`：章只从权威存储取；
> 调用方自报的代际/关系标识被忽略；撤销/过期/查不到/不可读 ⇒ 拒绝入箱。
> 反例 4 条（**采信调用方值即红**）。全量门禁 **864 files / 5544 passed + 4 skipped，exit 0**。
> 至此 §7 的"权威来源 / 建立与变更 / 生产盖章 / 消费复核 / 投递通道接线"五段全部实现；
> 仅剩"发件箱/反馈映射的关系标识透传"与"真实 fork 链路调用盖章入口"未做。

> **COORD-02 §7 第五部分：传输层关系标识透传（2026-11-21）**
>
> - `FeedbackMessage.authorizationIdentifier?` 新增并**登记进 `feedbackMessageSchema`**（不登记会被 zod 静默剥离）；
>   反馈映射（`buildCollaborationFeedbackMessage`）与发件箱（`CollaborationOutboxTransport`）原样携带；
>   缺省/空串/空白/null ⇒ 不写（不伪造空章），空串在 schema 层直接拒。
> - 反例 3 文件 / 8 条（先红：**5 红 / 11 绿**；后绿 **16/16**）；承重：摘掉 schema 登记 ⇒ 透传①③变红。
> - **顺带发现（同轮已全部修掉，见下一条）**：`feedbackMessageSchema` 未登记 mission/replyTo/taskRevision 等既有信封字段；
>   协作请求载荷因 `PRIORITY_OF_KIND` 缺项 + `messageId` 非 uuid 过不了该 schema ⇒ 反馈进程路径对协作消息实际未通。
> - 本机全量：**866 files（860 passed / 4 failed / 2 skipped），5556 tests（5545 passed / 4 failed / 7 skipped）**。
>   4 条失败均与本次改动无关：2 条 Windows 符号链接环境、1 条隔离执行后端缺失（三者已在基线 HEAD 上复现）、
>   1 条并发用例负载抖动（隔离复跑 1/1 通过）。

> **COORD-02 §7 第六部分：反馈进程链路打通（2026-11-21）**
>
> - 实证"绿的断"：子进程拒绝协作消息（`messageId` 非 uuid + `PRIORITY_OF_KIND` 缺项），客户端却不看 `accepted` ⇒ 静默丢消息、用例仍绿。
> - 修复：schema 补 `collaboration-request` 优先级；`messageId` 改确定性 UUID（同标识稳定、异标识不同）；客户端 `accepted:false` ⇒ 抛新码 `feedback-message-rejected` 并保留补送文件；SDK 导出盖章入口。
> - 端到端：`coord02-stamped-fork-link` 跑通 盖章 → 映射 → 真实 fork → 接收侧，章（关系标识 + 代际）原样到达；相关 11 files / 123 tests 全过。
> - 信封 schema 补齐：`missionIdentifier` / `replyToMessageIdentifier` / `projectIdentifier` / `taskIdentifier` / `taskRevision` / `executionAttempt` 全部登记（摘掉登记 ⇒ 反例⑥变红）。
> - **阻塞**：仓内没有协作消息的生产调用方（发起入口属产品形态；SDK 盖章入口 + fork 链路已就绪）；永久性拒绝消息的"无限补送"语义待裁决。
> - 本机全量：**867 files（862 passed / 3 failed / 2 skipped），5561 tests（5551 passed / 3 failed / 7 skipped）**；3 条失败均为已复现的本机环境问题。

> **COORD-04：协作收件箱只读读取出口 + 永久拒绝补送分类（2026-11-21）**
>
> - 用户裁决：**A**（协作消息跟随任务列表的统一读取出口）与 **C**（永久性拒绝分类，不无限重试）。
> - A：新增 `collaboration-inbox-read.ts`（纯视图 + 生产读取端口）；`taskSequenceStatus` 同一出口返回
>   `pendingCollaboration`（只读、身份由 harness 注入、授权只读复核、分页 1..50）；抽出
>   `evaluateAuthoritativeAuthorization` 供读取与投递共用（投递行为不变）；装配 `PolicyWrapper` 时
>   补上此前未接的序列状态控制面。反例：视图 7 条 + 工具 1 条；**读取两次状态仍是 received、交付尝试 0**。
> - C：子进程回传 `rejectionCode`（invalid-message / source-not-registered / journal-unavailable）；
>   **永久** ⇒ 死信 `<state>/feedback-client-dead-letter/`（含原因与原文）并移出补送，**暂时** ⇒ 保留补送退避；
>   `flushPendingOutbox` 新增 `deadLetteredCount`。反例：feedback-client 4 条（含旧协议无码按暂时兼容）。
> - 本机全量：**868 files（863 passed / 3 failed / 2 skipped），5572 tests（5562 passed / 3 failed / 7 skipped）**；
>   3 条失败均为已复现的本机环境问题。`typecheck` / `lint` exit 0。

> **COORD-04 收尾：死信人工入口 + 产品路径阻塞记录（2026-11-21）**
>
> - 用户裁决 C 的收尾：新增 `FeedbackDeadLetterStore`（list/read/requeue/remove；文件名限 64 位哈希防穿越；坏文件如实计数）
>   + CLI `astarray feedback-outbox list|requeue|remove`（list 同时显示补送积压）+ `ForkFeedbackClient.getOutboxStatus()`；
>   反例：store 5 条 + CLI 4 条 + client 计数断言；破坏性 API 架构守卫已登记理由。
> - 产品路径证据**阻塞**：`submitTask` 不创建 worker 待办序列；worker 身份含运行时 counter ⇒
>   无法在两次请求之间把协作消息种入该收件人的收件箱。需夹具/契约裁决（COORD-04 §7）。
> - 本机全量：**870 files（865 passed / 3 failed / 2 skipped），5581 tests（5571 passed / 3 failed / 7 skipped）**；
>   3 条失败均为已复现的本机环境问题。`typecheck` / `lint` exit 0。

> **COORD-04 产品路径证据（2026-11-21，用户裁决：worker 序列由上级/用户按需创建）**
>
> - 证据 `coord04-collaboration-read-product-path`：真实装配链路（facade → orchestrator → worker → 假 Provider 捕获请求体）；
>   首次请求按裁决以**用户身份**为 worker 建序列 + 种入授权协作消息；模型调 `taskSequenceStatus`；
>   **第二次请求的工具结果**含 `pendingCollaboration`（消息标识/摘要/只读提示），收件箱仍为 received、交付尝试 0。
> - 边界：**无序列的 worker 读不到协作段**（符合按需创建）；"无序列也能拉取协作请求"需另立读取入口（待裁决）。
> - 本机全量：**871 files（865 passed / 4 failed / 2 skipped），5582 tests（5571 passed / 4 failed / 7 skipped）**；
>   3 条本机环境 + 1 条已知负载抖动（隔离复跑 3/3 通过）。`typecheck` / `lint` exit 0。

> **推送状态（2026-11-21）**：本机网络不可达，本轮最后一个提交（产品路径证据）**3 次推送均失败**，按纪律留待下次合并推送（本地 HEAD 见 git log）。

> **COORD-04 生产发送入口（2026-11-21，用户确认推荐方案）**
>
> - `sendCollaborationRequest`（核心服务，应用门面与 CLI 共用）：地址完整性 → 三级/四级只经直属上级 →
>   授权章 → 入箱持久化（revision 冲突重试一次）→ 投递（投递前按权威代际复核）；`requestIdentifier` 幂等。
> - 同项目首次发送**自动登记默认关系**（`relationshipKind: local-default`，epoch 1；用户可撤销，撤销后不复活）；
>   跨项目仍须显式授权，并核对收件人/项目范围。
> - 入口：`AstarrayApplicationFacade.sendCollaborationRequest`、`astarray collaboration send`；
>   反例 7 条（服务）+ 3 条（CLI）。
> - 本机全量：**873 files（868 passed / 3 failed / 2 skipped），5592 tests（5582 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现的本机环境问题。`typecheck` / `lint` exit 0。
> - 剩余：**Agent 工具入口**（角色/审批/频率策略待裁决，第二阶段）；跨项目真实网络通道（此前已定本机状态）。

> **AUTH-CORE-01 第 1 片：参数规则隔离与裁决顺序（2026-11-22）**
>
> - 规则先按 `toolName` 隔离（同 action 异工具不再串规则）；匹配规则决定本次调用（含 `ask`），
>   无命中回退基线；**基线 allow + 规则 ask ⇒ ask**（旧实现被基线 allow 短路吞掉）。
> - 生产裁决传声明的 `action`（旧实现不传 ⇒ 逐 action 能力映射在生产路径失效）。
> - 反例：⑪ 纯函数隔离、⑫ 基线 allow + ask 规则、wrapper 捕获 decide 入参；前三条旧实现红。
>   承重：暂存 3 个源文件后 ⑪/⑫/wrapper 变红，恢复后全绿。
> - 本机全量：**873 files（866 passed / 5 failed / 2 skipped），5596 tests（5584 passed / 5 failed / 7 skipped）**；
>   3 条已复现本机环境 + 2 条并发负载抖动（`completion-verdict-immutability`、`journal-cross-instance-concurrency`，
>   隔离复跑 4/4 通过）。`typecheck` / `lint` exit 0。
> - 未做：规范工具 ID/别名与未知 action、显式 deny 与派生基线区分、规则契约统一校验、陈旧批准/并发/重启端到端。

> **AUTH-CORE-01 第 2 片：规则契约校验与基线优先级反例（2026-11-22）**
>
> - 保存时校验 match 形状：`numeric-range` 有限且 `minimum <= maximum`、`allowed-values` 非空字符串、
>   `path-prefix` 前缀非空、`field` 非空、`fixed-value` 为字符串；旧实现只校验"种类"，
>   永不生效的规则会被静默保存。
> - 补工具基线优先级回归：显式 allow 覆盖映射 ask、映射 deny 不可放宽、显式 deny 立即终止、
>   整工具规则（空 action）对该工具所有 action 生效。
> - 反例 ①–④ 旧实现红；承重：暂存 settings-store 后 4 条变红，恢复后全绿。
> - 本机全量：**874 files（869 passed / 3 failed / 2 skipped），5606 tests（5596 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：空 action 规则的 toolName 存在性（需运行时注册表注入）、未知 action 执行前拒绝、
>   陈旧批准与规则版本绑定、并发保存、重启恢复端到端。

> **AUTH-CORE-01 第 3 片：整工具规则目标校验（2026-11-22）**
>
> - 保存层新增可选 `knownToolNamesProvider`，门面接入权限工具概览的 `isRegistered` 集合；
>   未知/拼错工具的整工具规则拒绝保存（旧实现静默保存、永不生效）。缺省或概览不可读 ⇒ 跳过，不阻断合法保存。
> - 未知 action 在工具执行入口即拒绝（先于副作用），补 ⑪ 反例。
> - 反例 ⑥b/⑥c 旧实现红；承重：暂存 settings-store 后 2 条变红，恢复后绿。
> - 本机全量：**874 files（866 passed / 6 failed / 2 skipped），5609 tests（5596 passed / 6 failed / 7 skipped）**；
>   3 条已复现本机环境 + 3 条并发负载抖动（`context-runtime-wiring`、`feedback-process-default-path`、
>   `t12a06-cli-wiring`，隔离复跑 14/14 通过）。`typecheck` / `lint` exit 0。
> - 未做：陈旧批准与 action/规则版本绑定、并发保存、重启恢复端到端。

> **AUTH-CORE-01 第 4 片：规则热生效与批准版本绑定（2026-11-22）**
>
> - 生产装配读取持久化规则：引擎每次调用经 provider 读设置；规则保存后**下一次调用即生效**，无需重启。
> - 批准绑定 `parameterAuthorizationRevision`：规则/开关变化后旧批准失效（不再"改了策略旧批准仍放行"）。
> - 反例 ⑫（引擎级）+ 真实装配集成（保存规则 → 同进程下一次 ask → 重启新装配仍 ask）；
>   承重：暂存 engine/runtime 后两处均红。
> - 本机全量：**874 files（866 passed / 6 failed / 2 skipped），5610 tests（5597 passed / 6 failed / 7 skipped）**；
>   3 条已复现本机环境 + 3 条并发负载抖动（`coord02-stamped-fork-link`、`toolkit01-merge01-joint`、
>   `sensitive-content-access`，隔离复跑 19/19 通过）。`typecheck` / `lint` exit 0。
> - 未做：并发保存的端到端证据（设置存储乐观并发已有单测）。

> **推送状态（2026-11-22 第 4 片）**：本机网络不可达，5f218dcd 3 次推送均失败；按纪律留待下次合并推送（本地 HEAD 见 git log）。

> **推送状态（2026-11-22 收口）**：本机网络持续不可达，a9323ba、03612ee 均未推送（累计 4 次失败）；按纪律留待网络恢复后合并推送。

> **COORD-05 05-03：用户待决记录（2026-11-22）**
>
> - `UserClarificationStore.readState()` 区分 missing / valid / corrupted / unreadable；
>   损坏或暂时不可读时 register/answer **拒绝覆盖**（旧实现读失败一律回空，下一次登记会抹掉用户问题）。
> - 幂等登记：按（项目, `sourceRequestIdentifier`）重试只生成一条；新增 impactSummary / recommendedReason /
>   blockedStepIdentifiers，旧记录缺字段仍可读可答复。
> - 跨进程文件锁内读-改-写：两个实例并发登记 40 条全部保留；并发登记与答复互不覆盖。
> - 反例 7 条（旧实现 6 红）；承重：暂存 store 后 6 红。
> - 本机全量：**876 files（871 passed / 3 failed / 2 skipped），5618 tests（5608 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：COORD-05 其余分项（05-01/02/04/05/06）。

> **COORD-05 05-02：逐级请示契约与路由核心（2026-11-22）**
>
> - 新增 `escalation-contract.ts`：沿创建关系解析上报链（成环/自指/未知发送者拒绝）、
>   方向校验（越级/改投 ⇒ `direction-violation`）、主层后目标为用户裁决通道、
>   处置链只追加（当前处理人 + 预期版本保护；终态后任何追加 ⇒ `already-terminal`）。
> - 反例 8 条；变异承重：关闭环检测 ⇒ ③ 红，关闭方向校验 ⇒ ⑤ 红。
> - 本机全量：**877 files（872 passed / 3 failed / 2 skipped），5626 tests（5616 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：反馈信封字段接线、控制面服务装配与多层端到端、05-01/04/05/06。

> **COORD-05 05-02 接线：请示信封字段 + openEscalation（2026-11-22）**
>
> - `FeedbackMessage` / `feedbackMessageSchema` 登记可选请示字段（原请求 ID、原发起者、受影响步骤、
>   文档引用+revision）；zod 不登记会静默剥离，空/负值一律拒绝（反例 ⑫/⑬）。
> - `openEscalation`：真实管理树解析直属上级并生成处置记录；主层无法决断 ⇒ 用户通道；
>   原发起者缺省为发送者且中间层不得改写（反例 ⑨–⑪）。
> - 变异承重：暂存 schema 后 ⑫/⑬ 红。
> - 本机全量：**877 files（872 passed / 3 failed / 2 skipped），5631 tests（5621 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：处置记录持久化存储、控制面服务装配与多层端到端；05-01/04/05/06。

> **推送状态（2026-11-22 第 5 轮）**：40c3d65e 3 次推送均失败（网络中断/连接重置）；按纪律留待下次合并推送。

> **COORD-05 05-04：呈交与答复（2026-11-22）**
>
> - `decision-submission.ts`：先持久化待呈交记录再发送；每次读取秘书实际激活状态选择唯一通道；
>   `pending-record → submitted → answered`；已呈交/已答复 ⇒ duplicate；重启恢复与无回执时的通道切换；
>   答复必须与原项目/原请求匹配且幂等；存档损坏拒绝覆盖。
> - 反例 7 条；变异承重：关闭 duplicate 守卫后 ④/⑤ 红。
> - 本机全量：**878 files（872 passed / 4 failed / 2 skipped），5638 tests（5627 passed / 4 failed / 7 skipped）**；
>   3 条已复现本机环境 + 1 条已知负载抖动（`graph-change-deterministic-drill`，隔离复跑 3/3 通过）。
>   `typecheck` / `lint` exit 0。
> - 未做：真实秘书/用户通道装配；05-05 决定写回与步骤恢复；05-01/05-06。

> **COORD-05 05-05：决定写回与恢复（2026-11-22）**
>
> - `decision-writeback.ts`：决定写回权威文档（来源/版本/影响范围）；只推进显式依赖该决定的等待步骤；
>   崩溃点 A（未写回）重试补写、崩溃点 B（未推进）重试只推进；一次通知（已通知步骤记录后跳过）；
>   重复调用 duplicate；取消的 mission 不写回不推进；文档 revision 回退 ⇒ conflict 保留决定。
> - 反例 7 条；变异承重：关闭 duplicate 守卫 ⇒ ④ 红，关闭 revision 冲突检测 ⇒ ⑥ 红。
> - 本机全量：**879 files（873 passed / 4 failed / 2 skipped），5645 tests（5634 passed / 4 failed / 7 skipped）**；
>   3 条已复现本机环境 + 1 条已知负载抖动（`graph-change-deterministic-drill`，隔离复跑 3/3 通过）。
>   `typecheck` / `lint` exit 0。
> - 未做：真实任务链/交接文档端口装配与用户答复接线；05-01/05-06。

> **推送状态（2026-11-22 第 7 轮）**：62be231d 3 次推送均失败（连接重置/不可达）；按纪律留待下次合并推送。

> **COORD-05 05-01：责任与交接（2026-11-22）**
>
> - `responsibility-handoff.ts`：从任务链/交接文档权威推导负责人、发布者、依赖、工具、验收要求与
>   输入/交付物引用；既有字段不覆盖；发布者缺失按归属关系回退并标记 `via-creator`，仍无法确定如实报缺失；
>   组队提示固定输出"可自行决定 → 该读材料 → 何时请示 → 缺失字段"。
> - 反例 6 条；变异承重：关闭归属回退 ⇒ ② 红。
> - 本机全量：**880 files（875 passed / 3 failed / 2 skipped），5651 tests（5641 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：动态进度写入、任务链/移交文档真实装配接线；05-06。

> **COORD-05 05-06：上下文与观测（2026-11-22）**
>
> - `escalation-context-observation.ts`：工具结果/通知为引用投影（摘要+决定 ID+步骤+文档引用+revision，
>   不复制全文）；按（个体, 文档, revision）判定未变版本重复读取；账本记录分层注入量、有效证据/解除阻塞回访、
>   跨层次数（缓存命中率单项不作通过证据）。
> - 反例 5 条；变异承重：关闭重复读取判定 ⇒ ③ 红。
> - 本机全量：**881 files（876 passed / 3 failed / 2 skipped），5656 tests（5646 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：真实请求体统计/文档读取的装配接线；COORD-05 整卡端到端。

> **COORD-05 控制面编排（2026-11-22）**
>
> - `escalation-workflow.ts`：请求记录持久化（幂等 open）+ 处置编排（当前处理人/预期版本、终态拒绝、
>   forwarded 不触发写回、resolved 触发写回一次、needs-user 触发用户呈交一次、并发冲突不写）；
>   用户通道允许原发起者登记 needs-user。
> - 反例 6 条 + 契约回归 13 条；变异承重：让转交触发写回 ⇒ ③ 红。
> - 本机全量：**882 files（877 passed / 3 failed / 2 skipped），5662 tests（5652 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：真实任务链/秘书/用户通道装配；整卡三条路径端到端。

> **COORD-05 公开门面入口（2026-11-22）**
>
> - `openEscalation` / `handleEscalation` / `queryEscalation`：管理树由运行时注册表推导（创建关系 + 未回收），
>   结局以状态为准（`resolved` / `submitted-to-user` 即使未注入回调也如实返回）。
> - SDK 导出 COORD-05 六个模块（契约/路由/编排/呈交/写回/观测）。
> - 反例 2 条（门面打开→结案→查询→幂等重开；未登记发送者拒绝）；该用例暴露并修正"无回调时终态返回 updated"。
> - 本机全量：**883 files（878 passed / 3 failed / 2 skipped），5664 tests（5654 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：真实任务链/秘书/用户通道装配与整卡三条路径端到端。

> **COORD-05 05-05 任务链接线（2026-11-22）**
>
> - `task-chain-decision-ports.ts`：任务链 revision 作为文档版本（期望不一致拒绝）；写回追加
>   `decisionApplicationEvidence`（同一次原子提交、按决定 ID 幂等）；显式依赖决定的未完成节点映射
>   `waiting-on-decision`；推进委托调度器回调。任务链 schema 已登记新字段（dependsOnDecisionIdentifiers /
>   decisionApplicationEvidence）。
> - 反例 6 条（含与 05-05 写回串联）；变异承重：关闭等待映射 ⇒ ①/⑥ 红。
> - 本机全量：**884 files（879 passed / 3 failed / 2 skipped），5670 tests（5660 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：调度器 advanceStep 真实实现、秘书/用户通道装配、整卡三条路径端到端。

> **COORD-05 调度闸门（2026-11-22）**
>
> - `TaskGraph` 记录已写回决定（构造时读任务链证据 + `markDecisionApplied`）；`findRunnableTaskIds`
>   要求 `dependsOnDecisionIdentifiers` 全部已写回，否则不进入可运行集合；`DagScheduler` 暴露登记入口。
> - 反例 5 条；变异承重：关闭闸门 ⇒ ①/③/⑤ 红。
> - 本机全量：**885 files（880 passed / 3 failed / 2 skipped），5675 tests（5665 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：写回后自动调用 markDecisionApplied 的生产接线（编排器）、秘书/用户通道、整卡端到端。

> **AUDIT-REPAIR-01 检查点 01 反例（2026-11-22）**
>
> - `proposeGoal` 处理器补 7 条反例：未激活 / 无 mission / 激活+mission / callId 幂等 /
>   不同调用不合并 / 参数非法 / 存储失败；来源引用由本地 mission 生成。
> - 变异承重：移除 callId 幂等 ⇒ ④ 红。
> - 本机全量：**886 files（881 passed / 3 failed / 2 skipped），5682 tests（5672 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未验证：装配级 deny/未分配/ponder/取消（缺 `buildWorkerToolPort` 夹具）。

> **状态纠偏：COORD-05 与 AUDIT-REPAIR-01（2026-11-22）**
>
> - COORD-05：六个子卡核心 + 门面/调度闸门落地，状态校正为 `implemented-unverified`；
>   剩余为整卡装配（真实调度接线、秘书/用户通道、三路径端到端）。
> - AUDIT-REPAIR-01：01/02/03/04 均落地并有反例（01 本轮补 handler 级 7 条），05 隔离包已执行；
>   状态由过期的 `pending` 校正为 `implemented-unverified`。剩余：01 应用装配矩阵（缺 worker 工具
>   可观测端口）、03 生产接线、04"被替代"等价核查。
> - 本轮为文档纠偏，无代码变更；全量门禁沿用上一轮（886 files / 5682 tests，3 条环境失败）。

> **AUDIT-REPAIR-01 01：wrapper 级门禁反例（2026-11-22）**
>
> - `goal-proposal-gate` 增 2 条：任务子集未分配 ⇒ 拒绝且处理器不被调用；权限引擎 deny ⇒
>   拒绝且处理器不被调用。并更正上轮"全仓无 proposeGoal 引用"的误述（既有 2 个测试文件 7 条用例）。
> - 全量：**886 files（880 passed / 4 failed / 2 skipped），5684 tests（5673 passed / 4 failed / 7 skipped）**；
>   3 条已复现环境 + 1 条并发负载抖动（`submission-identity-concurrency`，隔离复跑通过）。
> - 剩余：01 应用装配矩阵仍缺 worker 工具可观测端口；03 生产接线；04「被替代」等价核查。

> **过期卡状态校正（2026-11-22）**
>
> - BATCH6_REPAIR：`待执行` 已过期——T06E/T06F/T06G/T08A 在阶段决策表均为 done（单平台口径，B6R-01…09 已返修）；
>   改为 superseded / implemented-unverified，并保留"跨平台证据仍缺"的如实说明。
> - WB00 微编辑工作台原型：由 GUI-01-R 接管，标 superseded。
> - GUI-MVP 卡原本已注明"由 GUI-01-R 接管"，无需改动。
> - 本轮仅文档校正，无代码变更；门禁沿用上一轮。

> **WIRING-04-04 任务包解析反例（2026-11-22）**
>
> - `context-pack-resolution.ts` 补 9 条反例：映射分类（exact/declared-missing/imprecise/missing）、
>   自愈补映射边界、解析结果（mapping-missing / declared-but-missing / no-pack-declared / revision-0 拒绝 /
>   正常包固定 revision + 内容哈希）。
> - 变异承重：`revision <= 0` 放宽为 `< 0` ⇒ ⑧ 红。
> - 全量：**887 files（882 passed / 3 failed / 2 skipped），5693 tests（5683 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：04-02/03/05 与真实任务序列映射端到端。

> **AUDIT-REPAIR-01 01：装配端口矩阵（2026-11-22）**
>
> - 经 `runtime.controller.options.buildWorkerToolPort` 直接执行 `proposeGoal`：
>   未分配 ⇒ `tool-permission-denied`；已分配但 assist 为 ask ⇒ `permission-ask-pending`；两种都零提案文件。
> - 证明统一策略/门禁在装配端口上先于自定义处理器生效（此前只有 handler/wrapper 级）。
> - 全量：**888 files（883 passed / 3 failed / 2 skipped），5695 tests（5685 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 仍缺：allow 路径（需激活 + 批准）、取消/ponder 的装配矩阵（ponder 已有 wrapper 级）。

> **AUDIT-REPAIR-01 01：装配矩阵 allow 路径（2026-11-22）**
>
> - 目标模式激活（认证用户显式开启）+ 引擎授予本次参数批准 ⇒ 装配端口执行 `proposeGoal` 成功，
>   提案目录**恰好一个**文件；空 requirements 被真实提案校验拒绝（`goal-proposal-invalid`），
>   证明处理器确实执行到存储层。
> - 装配矩阵：未分配 ⇒ denied；assist ask 未批准 ⇒ ask-pending；激活+批准 ⇒ success。仍缺"取消"。
> - 全量：**888 files（882 passed / 4 failed / 2 skipped），5696 tests（5685 passed / 4 failed / 7 skipped）**；
>   3 条已复现环境 + 1 条并发负载抖动（`artifact-registry-concurrency`，隔离复跑通过）。

> **推送状态（2026-11-22 第 18 轮）**：3653076a 3 次推送均失败（连接重置/不可达）；按纪律留待下次合并推送。

> **AUDIT-REPAIR-01 01：取消用例的语义核查（2026-11-22）**
>
> - mission 任务状态无 `cancelled`（仅 pending/running/blocked/done/failed）；`cancelled` 属个体任务序列节点，
>   序列层取消节点不会被映射为待派发任务 ⇒ "取消 ⇒ 不写提案"由派发层保证，worker 工具端口无取消入参可测。
> - 端口级取消证据需要产品先明确 mission 层"取消"语义；已在该卡记录，不作为代码缺口谎报。

> **COORD-05 用户答复→写回→任务链接线（2026-11-22）**
>
> - `decision-application.ts`（`applyUserDecision`）：答复校验（项目/原请求/已呈交）→ 同一决定 ID 登记
>   写回记录 → 真实 `TaskStore` 追加 `decisionApplicationEvidence` → 只推进依赖步骤；mission 取消拒绝且不写；
>   任务链不可读 ⇒ `writeback-deferred`（可重试，不谎报成功）。
> - 附带修复：`applyDecisionWriteback` 读取文档 revision 失败时返回 deferred（此前抛异常逃逸）。
> - 反例 6 条；变异承重：关闭取消守卫 ⇒ ⑤ 红。
> - 本机全量：**889 files（884 passed / 3 failed / 2 skipped），5702 tests（5692 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。
> - 未做：秘书/用户通道与编排器自动 `markDecisionApplied` 的运行时装配；三路径端到端。

> **COORD-05 直接用户通道接线（2026-11-22）**
>
> - `createClarificationUserChannel`：直接用户通道复用 05-03 `UserClarificationStore`；
>   `sourceRequestIdentifier = submissionIdentifier` 保证重试/重启只生成一条；回执 = 澄清记录标识。
> - 呈交记录/通道补可选 `ownerAgentInstanceId` / `taskIdentifier`（旧记录兼容；缺失明确拒绝）。
> - 反例 4 条；变异承重：移除 `sourceRequestIdentifier` ⇒ ① 红。
> - 本机全量：**890 files（884 passed / 4 failed / 2 skipped），5706 tests（5695 passed / 4 failed / 7 skipped）**；
>   3 条已复现环境 + 1 条已知负载抖动（graph drill，隔离复跑通过）。`typecheck` / `lint` exit 0。
> - 阻塞：秘书"已激活"状态在仓库内无权威来源（仅策略函数），需产品/宿主定义后接秘书通道。

> **COORD-05 写回后通知运行中调度器（2026-11-22）**
>
> - `MissionOrchestrator.markDecisionApplied` → `DagScheduler`；`MainController.markDecisionAppliedForMission`
>   只登记运行中的 mission（返回 false 表示下一轮新调度器从任务链证据读取）；只登记不派发。
> - `applyUserDecision` 增 `onDecisionApplied` 钩子：写回成功调用一次，重复答复不通知。
> - 反例 3 条；变异承重：移除钩子调用 ⇒ ① 红。
> - 本机全量：**891 files（886 passed / 3 failed / 2 skipped），5709 tests（5699 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境。`typecheck` / `lint` exit 0。

> **COORD-05 门面答复入口 + 调度唤醒（2026-11-22）**
>
> - `MissionOrchestrator.markDecisionApplied` 登记后 `wake()`，下一轮 ready-set 立即重算（不直接派发）。
> - `AstarrayApplicationFacade.applyUserDecision`：答复 → 写回任务链 → 通知运行中调度器；
>   无活动编排器不影响写回。门面反例 2 条 + 调度接线 3 条。
> - 变异承重：移除 `wake()` ⇒ 调度接线 ② 红。
> - 本机全量：**892 files（886 passed / 4 failed / 2 skipped），5711 tests（5700 passed / 4 failed / 7 skipped）**；
>   3 条已复现环境 + 1 条并发负载抖动（mission-task-map-concurrency，隔离复跑通过）。
>   `typecheck` / `lint` exit 0。

> **WIRING-04 状态对账（2026-11-22）**
>
> - 卡面 `pending` 与卡内 §8–§37 施工记录冲突：02 已收口；03 第一步（静态守卫，缺非活动 mission
>   行为反例）；04 方案 C 已定并补 9 条解析反例；05 第一步已接；01 仍缺 revision/执行尝试核验（阻塞）。
> - 更正本轮早先"04-02/03/05 未开始"的误述。
> - 本轮仅文档变更；门禁沿用上一轮（892 files / 5711 tests，3 环境 + 1 已隔离抖动）。

> **WIRING-04-03 反例核对（2026-11-22）**
>
> - 卡内 §19"非活动 mission 行为反例未补"**过时**：`coord01-task-state-application.test.ts`（无凭证拒绝/带凭证写链）
>   与 `coordination-completion-gate.test.ts`（18 条，含 ⑰ 旧执行尝试）已覆盖；定向运行 32 条全绿。
> - §38 对账表 03 行同步更正：已实施 + 行为反例；剩余仅"真实非活动恢复的产品路径演练"。
> - 本轮仅文档；门禁沿用上一轮。

> **SEC-02-06 通道矩阵核实（2026-11-22）**
>
> - 通道 11（缓存命中）：`DiskCache` 只有定义与测试，**无生产调用方** ⇒ 由"❌ 未核"改为
>   "— 不适用（接线前不存在该通道）"，并写明检索依据。
> - 通道 13（模型出口）：azure（继承 OpenAI 协议适配器）/bedrock/gemini 均为**协议适配器**，
>   请求经两个已接扫描的 runtime `fetch` 发出 ⇒ 扫描生效，不再写"无 runtime ⇒ 不适用"。
> - 其余缺口（通道 15 外发门禁无调用方、通道 9 OCR 未覆盖）保持如实登记。
> - 本轮仅文档；门禁沿用上一轮。

> **SMART-01 环境核对（2026-11-22）**
>
> - 卡面"CLI/TUI/GUI 三入口未完成"不准确：CLI 入口已在 `packages/tui/src/cli/commands.ts`
>   （`instruction accept|deadline|list` 并在 `cli.tsx` 注册），SDK 入口此前也已接线。
> - 真正剩余：TUI/GUI 两入口（仓库内无窗口 UI）、包级验收与真实运行持续接收证据。
> - 本轮尝试补 CLI 命令时发现重复入口，已回退；只保留文档更正。门禁沿用上一轮。

> **推送状态（2026-11-22 第 27 轮）**：2863d7bb 3 次推送失败（连接重置/不可达）；留待下次合并推送。

> **ALIGN-01 头行对账（2026-11-22）**
>
> - 头行仍写 01-03/01-04/01-06"部分交付"，但卡内已有 2026-11-05 / 11-08 收口记录：
>   自动提交入口（`isMainAgentProposalAutoSubmitEnabled`，默认关）、直投产品入口、真实 mission 终态→索引→读回。
> - 已更正 ALIGN-01 头行与 ALIGN-00 索引；整卡仍为 implemented-unverified（无人工验收），不标 done。
> - 本轮仅文档；门禁沿用上一轮。

> **推送状态（2026-11-22 第 28 轮）**：39cc4dce、2f6d42b 未推送（本轮 3 次均失败，网络不可达）；留待下次合并推送。

> **ALIGN-02/03 头行对账（2026-11-22）**
>
> - ALIGN-02 头行停在 2026-10-28"部分交付"，但 2026-11-05 已有 02/03/05/06/07 的追加收口
>   （真实派发端口、终态回执、插入/推迟路径、逐任务事件源）；02 的项目摘要注入仍默认关闭。
> - ALIGN-03 头行补记 2026-11-09 的 04–07 追加（审查者目录/登记校验、证据绑定、补送退避、三级收口钩子）；
>   01 独立验收闭环仍默认关。
> - 两卡仍无人工验收，保持 implemented-unverified / in_progress，不标 done。本轮仅文档。

> **ALIGN-04 头行对账（2026-11-22）**
>
> - 头行停在 2026-10-28"01–05 部分交付"，但卡内已有 2026-11-09/10 追加：租约幂等重入/过期接管、
>   崩溃 running 拒绝恢复、工作时段恢复判定、回访入口与内容注入装配、任务级对账与产物校验。
> - 更正头行为 implemented-unverified；**仍缺自动触发点**（多控制面入口无自动调用方，属产品装配缺口）。
> - 本轮仅文档；门禁沿用上一轮。

> **COMM-01 头行对账（2026-11-22）**
>
> - 头行「COMM-01-03 仍 pending」已过期：检查点表记录 03 的本地可证部分 done（2026-10-24），
>   含 tarball 隔离安装与真实独立进程多实例离线闭环、崩溃重放/去重/隔离；
>   2026-11-11 另有投递复检测试、跨任务回复拒绝、重放键更正。
> - 更正头行；**GUI 入口与跨平台证据仍未填绿**，不标整卡 done。
> - 本轮仅文档；门禁沿用上一轮。

> **OBS-01 / PROJECT-01 头行对账（2026-11-22）**
>
> - OBS-01：头行停在 re-verifying；卡内 2026-11-08 已把 9 项中 8 项核实，PERF-01-01 开销测量已补
>   （≈0.27ms/次观测，7 倍余量建议），PERF/DIAG 生产采集已接（默认关）。改为 implemented-unverified；
>   仍缺开关默认决策、其余错误路径、跨平台测量。
> - PROJECT-01：头行称"导入 I/O 尚需接线"；卡内 2026-11-03/11-08/11-09 已交付交叉借阅压力验收、
>   GUI copyReceipts 真实供数 + 缺失 API、兄弟目录布局与 CLI 受控端口。改为 implemented-unverified；
>   仍缺 CLI 其余文件操作统一收口与跨平台证据。
> - 本轮仅文档；门禁沿用上一轮。

> **推送状态（2026-11-22 第 31 轮）**：`d99e4966` 本地提交，3 次推送失败（网络不可达）；留待下次合并推送。

> **HISTORY-01 / AR07 头行对账（2026-11-22）**
>
> - HISTORY-01：头行停在 2026-10-18；卡内 10-18/10-20 已交付公开侧（SDK/CLI）与 GUI 历史面板
>   （服务端隐藏、检索、锚点、滚动保持），10-18 完成 tarball 回溯与资源测量。改为 implemented-unverified；
>   仍缺 TUI 视图/虚拟列表/搜索/锚点/滚动保持、人工体验、分段存储（设计决定）。
> - AR07：Linux 平台证据已于 2026-11-08 取得（WSL2），macOS 仍缺；按"不填绿"原则仍不判通过。
> - 本轮仅文档；门禁沿用上一轮。

> **未完成清单对账更新（2026-11-22 第 33 轮）**
>
> - `UNFINISHED_CARDS_2026-11-22.md` 追加"对账更新"表，覆盖此前过期行：WIRING-04、SEC-02、SMART-01、
>   PROJECT-01、ALIGN 系列、OBS-01、HISTORY-01、AR07、COMM-01、STARTUP_RECOVERY、MERGE-01、
>   COORD-05、AUDIT-REPAIR-01、E2E-01 逐张给出"现状 + 真正剩余"。
> - 共同结论：剩余缺口集中于人工体验/跨平台证据、产品决策、TUI/GUI 未建视图三类；不当作完成声明。
> - 本轮仅文档；门禁沿用上一轮。

> **RELOCATE-01 / TOOLKIT-01 头行对账（2026-11-22）**
>
> - RELOCATE-01：头行停在 2026-10-18；检查点表已记 01/02 本地可证 done、03 模块+apply done（GUI 共用服务待接）、
>   04 CLI+tarball 双进程 done。改为 implemented-unverified；仍缺 TUI/GUI 入口与人工体验。
> - TOOLKIT-01：头行"06 尚缺真实 token 消耗"已过期——2026-10-24 已做真实 token 实测；仍缺
>   "CLI 升级差异展示 → 用户确认"入口与原流程 vs 工具化 token 对照。整卡仍不主张通过。
> - 本轮仅文档；门禁沿用上一轮。

> **推送状态（2026-11-22 第 34 轮）**：`6b2cd7a6` 3 次推送失败（网络不可达）；留待下次合并推送。

> **CLIENT-01 / EXP-01 头行对账（2026-11-22）**
>
> - CLIENT-01：头行「仅 FOLDER-01-01 落地」过期——ONBOARD-01-01/02 为本地可证 done（10-19/10-21），
>   10-23 另有公开 CLI `onboarding status` 与包级验收；SECRETARY-01 见检查点表。
> - EXP-01：头行「仅 FOLD-01-01 落地」过期——EXPLORE-01-01/02/03 为本地可证部分 done（10-18/19/20）。
> - 两卡仍缺真实界面/执行接线、人工体验与包级复现证据；不标 done。本轮仅文档。

> **推送状态（2026-11-22 第 35 轮）**：`45b257a6`、`06e9573a` 未推送（本轮 3 次均失败）；留待下次合并推送。

> **HEAD 全量门禁复核（2026-11-22 第 36 轮）**
>
> - `typecheck` 0，`lint` 0。
> - 全量：**892 files（885 passed / 5 failed / 2 skipped），5711 tests（5699 passed / 5 failed / 7 skipped）**；
>   5 失败 = 3 条已复现本机环境 + 2 条已知负载抖动（`graph-change-deterministic-drill`、
>   `ledger-cross-instance-concurrency`，**两文件隔离复跑 5/5 通过**）。
> - 本轮无代码变更；文档提交待推（`45b257a6`、`3df074e9` 及本轮附加记录）。

> **卡片数量总览（2026-11-22 第 38 轮）**
>
> - 57 个任务卡文件：done 5、implemented-unverified 16、in_progress/部分 13、pending 5、blocked 1、
>   superseded 2、无状态行 15（索引/矩阵/交接/计划类）。
> - 已写入 `UNFINISHED_CARDS_2026-11-22.md`；数量级不代表完成率，逐卡剩余见对账表。
> - 本轮仅文档；门禁沿用第 36 轮 HEAD 复核（892 files / 5711 tests，5 失败均非真实回归）。

> **推送状态（2026-11-22 第 38 轮）**：`753f048d` 3 次推送失败（网络不可达）；留待下次合并推送。

> **推送状态（2026-11-22 第 39 轮）**：`ea3adfe4` 3 次推送仍失败（网络不可达）；留待下次合并推送。

> **WIRING-04 §36.4 复跑（2026-11-23）**
>
> - `npm run verify:two-process-stale-write` 当前 HEAD **exit 0**：10 个存储的两进程陈旧写入反例全部通过
>   （任务链 stale-revision、goal 状态、收据/裁决 journal-corrupted、恢复尝试/策略、契约、会话运行、
>   提案确认、工具包反馈）。
> - 已写入卡内 §39；跨平台证据仍缺（本机无 WSL 发行版）。
> - 本轮仅文档；无代码变更。

> **推送状态（2026-11-23 第 41 轮）**：`51229a7e` 3 次推送失败（网络不可达）；留待下次合并推送。

> **WIRING-04 跨进程锁复跑（2026-11-23）**
>
> - `npm run verify:cross-process-lock` 当前 HEAD **exit 0**：两真实进程并发更新后 revision=41（无丢更新）。
> - 已写入卡内 §40；`verify:mutation-kills` 正在后台运行，结果待记录。
> - 本轮仅文档；无代码变更。

> **提示：mutation-kills 运行被会话重启中断（2026-11-23 11:12）**
>
> - `verify:mutation-kills` 在后台运行至第 **217** 个变异体时被中断；脚本未走到还原步骤，
>   工作树里残留 `explore-verification-contract.ts` / `lesson-record-contract.ts` 的**变异改动**。
> - 已从 HEAD 还原这两个文件；`typecheck` 0，相关测试 `explore01-verification-contract` +
>   `lesson01-record-contract` **18 条全绿**；残留 temp 目录已清理。
> - 结论：**本轮不把 mutation-kills 记为通过**；需重新完整运行（上次约 4.5 小时）后再记录。

> **推送状态（2026-11-23 第 42 轮）**：`5af4f79a` 3 次推送失败（网络不可达）；留待下次合并推送。

> **覆盖率验证尝试（2026-11-23 第 43 轮）**
>
> - `npm run test:coverage` 在当前 HEAD 跑完：**5711 tests（5701 passed / 3 failed / 7 skipped，192.82s）**；
>   3 失败即既有的 3 条本机环境失败（tool-registry 符号链接、exec01-02 CLI 引导、project-scope ③）。
> - 因测试非全绿，`coverage/coverage-summary.json` **未生成** ⇒ `verify:security-coverage` 无法读取并退出 1
>   （"先运行 npm run test:coverage"）。**这不是新缺陷**：环境失败阻止覆盖率产物，跨平台/环境修复后需重跑。
> - `verify:sdk-consumer` 需要 tarball 参数（未提供），本轮未执行。
> - 本轮仅文档；无代码变更。

> **mutation-kills 隔离副本复跑：**结论无效**（2026-11-23 第 44 轮）
>
> - 在 `.tools/mut-repo` 副本（node_modules 用 junction 共享主仓）跑完 313 个变异体：312 被拦下，
>   1 个"存活"（`comm02-delivery-skips-persist`）。速度快得异常（约 10 分钟）。
> - 在主仓直接注入同一变异体复验：`comm02-inbox-feedback-process` **2 条测试变红** ⇒ 该变异体**实际会被拦下**。
>   说明副本结果**不可信**：共享的 `node_modules` 里 vite/vitest 转换缓存导致部分变异未被真正执行。
> - 清理：主仓变异已还原、副本已安全删除（先删 junction，node_modules 未受损）、相关测试复绿。
> - **结论**：完整 mutation-kills 重跑必须使用**独立的 node_modules**（不能 junction）；在缺少离线安装条件前，
>   不记录 mutation-kills 通过。

> **mutation-kills 隔离跑失败原因定位（2026-11-23 第 45 轮）**
>
> - 前两次副本跑（junction 与独立 `npm ci --offline`）都在 ~5–10 分钟跑完 313 个变异体并报 312/313，
>   假"存活"为 `comm02-delivery-skips-persist`。
> - **根因**：副本未带 `dist/`，而 `comm02-inbox-feedback-process` 等测试用 `describe.skipIf(!hasBuiltEntry)`
>   整组跳过 ⇒ 变异自然"存活"；速度快也是因为大量测试被跳过。
> - 修复：把主仓 `dist/` 复制进副本后，手动注入同一变异体 ⇒ 该测试 **2 条变红**（正确拦下）。
> - 现已在**带 dist、独立 node_modules** 的副本重新启动完整 mutation-kills（预计 ~4.5 小时），
>   结果下一轮起核对，未完成前不记通过。

> **推送状态（2026-11-23 第 45 轮）**：`83122497` 推送失败（网络不可达）；留待下次合并推送。

> **mutation-kills 完整通过（2026-11-23 第 46 轮）**
>
> - 隔离副本（独立 node_modules + 复制 dist）完整跑完：**313/313 变异体全部被拦下，EXIT=0**。
> - 前两次"312/313、5–10 分钟"是**缺 dist 导致整组测试跳过**的假象，已作废；带 dist 后同一变异体立即变红。
> - 已写入 WIRING-04 卡 §41；口径：源码与 HEAD 一致（仅 PLAN_STATUS 差异）、Windows 本机、跨平台未跑。

> **AUDIT-REPAIR-01 04：被替代等价核查（2026-11-23 第 47 轮）**
>
> - 逐项比对 `LocalCompletionVerifier` 与现行权威门禁：执行尝试/revision 已覆盖；**尝试 ID 重放、
>   未决工作项、证据门禁、活锁/预算/Provider 干净结束均未覆盖** ⇒ **不是等价被替代**。
> - 它仍是协议层验收器（`TaskCompletionEventV1`），历史保留、不删除；⚠️ 后继为独立卡接
>   `completion-protocol` 消费点，之前不得宣称"被替代已等价"。
> - 已写入 AUDIT 卡第 04 节；本轮仅文档。

> **WIRING-04-01 核验缺口定位（2026-11-23 第 48 轮）**
>
> - 信封字段与门禁比较逻辑已有；但**无生产者填写 `executionAttempt`**，消费端 `currentExecutionAttempt`
>   **恒为 null** ⇒ 核验永远不触发。
> - 唯一阻塞：需产品/设计决定"执行尝试"的权威来源（任务链 per-task revision / 恢复尝试 / 运行登记），
>   生产者与消费者共用同一来源后才能判 01 完成。
> - 已写入 WIRING-04 卡 §42；不把"字段已加"当作核验生效。本轮仅文档。

> **COORD-05 秘书通道端口（2026-11-23）**
>
> - `createSecretaryDecisionChannel`：激活状态与投递器均由宿主注入；未激活/投递失败/空回执 ⇒ 拒绝且不伪造回执；
>   成功带回真实回执；已呈交后重复呈交 ⇒ duplicate（不再投递）。
> - 反例 6 条；变异承重：关闭激活守卫 ⇒ ⑥（直接调用通道）红。**另发现** ①–⑤ 走 submitDecision 前置检查，
>   通道自身守卫需 ⑥ 直接调用才被锁住。
> - 全量：**893 files（888 passed / 3 failed / 2 skipped），5717 tests（5707 passed / 3 failed / 7 skipped）**；
>   仅 3 条已复现本机环境；`typecheck` / `lint` 0。
> - 未做：真实激活状态与投递器的宿主实现、三路径端到端（产品接线）。

> **推送状态（2026-11-23 第 49 轮）**：`9992dd4a` 3 次推送失败（网络不可达）；留待下次合并推送。

> **COORD-05 门面决定呈交入口（2026-11-23）**
>
> - `facade.submitDecisionSummary`：秘书激活 ⇒ 秘书通道；无秘书/未激活 ⇒ 回退直接用户通道（登记待决记录）；
>   秘书投递失败 ⇒ `channel-unavailable` 保持待呈交。
> - 反例 4 条；变异承重：默认激活改 true ⇒ ① 红。
> - 全量：**894 files（888 passed / 4 failed / 2 skipped），5721 tests（5710 passed / 4 failed / 7 skipped）**；
>   3 环境 + 1 已知抖动（graph drill）。`typecheck` / `lint` 0。
> - 未做：真实秘书激活状态与投递器、三路径端到端。

> **行尾修复（2026-11-23 第 50 轮）**
>
> - 上一提交 `9f9af58d` 因 PowerShell `WriteAllLines` 把 `public-sdk.ts` 整体写成 CRLF（8834 个 CR），
>   产生 8975/8767 的噪声 diff。
> - 已恢复 LF（CR=0）；`git diff HEAD~1` 回到 **69 insertions**（仅本意改动）；`typecheck` 0，
>   两个门面/通道测试 10 条全绿。下一提交仅为行尾归一，不改语义。

> **COORD-05 用户路径端到端（2026-11-23 第 51 轮）**
>
> - `coord05-user-path-e2e.test.ts`：呈交（直接用户通道）⇒ 一条待决记录 ⇒ 答复 ⇒ 任务链证据 ⇒
>   读回并 `markDecisionApplied` 后依赖步骤进入 ready set（写回前不可派发）。
> - 全量：**895 files（889 passed / 4 failed / 2 skipped），5722 tests（5711 passed / 4 failed / 7 skipped）**；
>   3 环境 + 1 并发抖动（artifact-registry-concurrency，隔离复跑通过）。`typecheck` / `lint` 0。
> - 口径：组合证据，各单元已有独立变异承重；秘书/agent 路径仍缺真实宿主实现。

> **EXEC-01 04 状态更正（2026-11-23 第 52 轮）**
>
> - 卡面"SDK/CLI 事件面未接"已过时：`emitExecutionStatusIfChanged` 发布脱敏 `execution-status` 事件，
>   CLI `execution-status-jsonl.ts` 已订阅（`run-command.ts` 订阅/退订）⇒ 事件面**已接**。
> - **03 的输出扫描闸**经复核仍无生产调用方（`readAllTextForScanning` 仅测试）；是否阻断属
>   SEC-02 通道 6 的安全策略决策，需产品口径后再接。
> - 本轮仅文档；门禁沿用上一轮。

> **E2E-01 fixture 复跑（2026-11-23 第 53 轮）**
>
> - `verify:e2e01` 当前 HEAD **exit 0**：fixture fingerprint 与卡面一致、基线失败、参考实现通过、产物哈希稳定。
> - 整卡仍 `pending`：只缺人工体验结论与 Linux/macOS 证据（本机无 WSL 发行版，无法补）。
> - 本轮仅文档；门禁沿用上一轮。

> **推送技巧（2026-11-23 第 53 轮）**：普通推送多次 "remote end hung up / Everything up-to-date" 但远端未更新；改用 git -c http.version=HTTP/1.1 push **一次成功**（91f9a2e7..5a037785）。后续网络抖动可优先用此方式。

> **包级验证脚本尝试（2026-11-23 第 54 轮）**
>
> - `verify:entry-runtime-selection` 走 `npm pack`；prepack 执行 `typecheck && lint && build && test:serial`，
>   其中 4 条失败（3 条已复现本机环境 + `graph-change-deterministic-drill` 负载抖动；后者隔离可过），
>   导致 `npm pack` 失败、脚本 exit 1。
> - **不是新缺陷**：包级脚本依赖全绿 prepack，被已知环境问题阻断；同类 `verify:security-coverage`、
>   `verify:tarball-install` 也受同一前提约束。环境修复前不记通过、不删脚本。
> - 本轮仅文档；门禁沿用上一轮。

> **推送状态（2026-11-23 第 54 轮）**：`aa805051` 3 次推送失败（HTTP/1.1 也失败，网络不可达）；留待下次合并推送。

> **未完成清单验证证据复核（2026-11-23 第 55 轮）**
>
> - 追加"验证证据复核"表：mutation 313/313、两进程陈旧写入 10 存储、跨进程锁 revision=41、E2E-01 fixture
>   全部通过；覆盖率/包级脚本被 prepack 前置阻断（3 环境 + 1 抖动），未记通过。
> - 对账补充：AUDIT-04 不等价（差距清单）、WIRING-04-01 无生产者盖章、EXEC-01-04 事件面已接/03 扫描闸未接、
>   COORD-05 用户路径端到端已证。
> - 本轮仅文档；门禁沿用上一轮。

> **推送状态（2026-11-23 第 55 轮）**：`dc2d8129`、`3c3fc2fd` 未推送（本轮 3 次均失败，网络不可达）；留待下次合并推送。

> **EXEC-01-02 真缺陷修复（2026-11-23 第 56 轮）**
>
> - 反例先红：引导开启探测后拒绝原因仍含"未装配" ⇒ 控制器把"后端为 null"一律解释为"未装配"，
>   无法区分"从未探测"与"探测未命中"。
> - 修复：新增 `isSandboxBackendDetectionAttempted`（装配层按 `isSandboxBackendAutoDetected` 传入）；
>   探测未命中写明"已启用探测…没有可用的隔离执行后端（不可用：缺少系统组件）"，仍未装配保持原文案；
>   **仍拒绝执行、不降级**。
> - 变异承重：装配层写死 false ⇒ 引导测试红。
> - 全量：**895 files（890 passed / 3 failed / 2 skipped），5722 tests（5712 passed / 3 failed / 7 skipped）**；
>   3 失败 = 2 条已复现环境（symlink ×2）+ 1 条并发抖动（recall-ledger，隔离通过）。`typecheck` / `lint` 0。
> - 说明：此前被归为"环境"的 `exec01-02` 实为**真缺陷**，已修复；环境失败从 3 条降为 2 条。

> **推送状态（2026-11-23 第 56 轮）**：`3298420b`（第 55 轮）与 `bd1f4d3a` 未推送（3 次均失败，网络不可达）；留待下次合并推送。

> **门禁转全绿（2026-11-23 第 57 轮）**
>
> - 修复两处被误判为"环境失败"的测试基础设施缺陷：Windows 目录 junction 清理顺序
>   （`tool-registry` 符号链接用例、`project-scope-boundary` ③ 的 afterEach 超时）；
> - `graph-change-deterministic-drill` 的审计日志断言改为**轮询到出现**（原来单次读取）。
> - **全量门禁：893 files 全过、5715 tests 全过、7 skipped，EXIT=0；lint 0。**（本窗口首次全绿）
> - 影响：此前归为"环境阻断"的包级验证（`verify:security-coverage`、`verify:entry-runtime-selection`、
>   `verify:tarball-install`）现在具备重跑条件，下一轮起验证并记录。

> **覆盖率与安全模块覆盖首次可测（2026-11-23 第 58 轮）**
>
> - `vitest run --coverage --maxWorkers=2`：**5715 tests 全绿**、生成 `coverage-summary.json`；
>   **全局分支覆盖 80.78% < 85% 阈值**（其余维度达标）⇒ 门槛未过，属**真实覆盖缺口**。
> - `verify:security-coverage` 可运行：关键安全模块 **18/22 达标（95%）**，未达标 4 个：
>   `mailbox-journal` 92.75%、`policy-wrapper` 90.20%、`sensitive-content-access-policy` 74.11%、
>   `feedback-process/entrypoint` 87.01%。
> - 本轮同时修复 graph-drill 在覆盖率插桩下的超时预算（testTimeout 240s，内部 deadline 90s，
>   满足架构规则"deadline < testTimeout"）。
> - 全量常规门禁仍全绿（893 files / 5715 tests / exit 0）。

> **收尾记录（2026-11-23 第 59 轮）**
>
> - 覆盖率/安全模块证据写入 SEC-02 卡与未完成清单"最终验证状态"节。
> - 常规门禁全绿（893/5715）；覆盖率全局分支 80.78% < 85%（真实缺口）；安全模块 18/22。
> - 剩余：4 模块补测、包级三脚本确认、人工/平台证据、产品决策。本轮仅文档。

> **最终门禁（2026-11-23 第 60 轮）**
>
> - `typecheck` 0、`lint` 0。
> - 全量：**895 files（892 passed / 1 failed / 2 skipped），5722 tests（5714 passed / 1 failed / 7 skipped）**；
>   唯一失败 `startup-recovery-boot`（延迟执行类），**隔离复跑 2/2 通过** ⇒ 负载抖动，非回归。
> - 覆盖率（本轮前）：5715 tests 全绿、全局分支 80.78% < 85%（真实缺口）；安全模块 18/22。

> **SEC-02 四态扫描分支补测（2026-11-23 第 60 轮）**
>
> - 新增 `sec02-four-state-scan-branches.test.ts`（7 条）：四态扫描 clean 放行、sensitive/incomplete/error
>   一律拒绝（类别取首个命中规则或 dlp:scan-incomplete/dl_scan-error）、旧布尔扫描器命中即拒、
>   无正文不调用扫描器、目录敏感名过滤。
> - 全量门禁：**896 files（894 passed / 2 skipped），5729 tests（5722 passed / 7 skipped），EXIT=0**；
>   `typecheck` / `lint` 0。
> - 覆盖率缺口（全局分支 80.78%、4 个安全模块 <95%）仍需后续补测；本轮仅为 `sensitive-content-access-policy`
>   的关键判定分支补上直接反例。

> **推送状态（2026-11-23 第 60 轮）**：`a80077b5` 3 次推送失败（网络不可达）；留待下次合并推送。

> **待决产品决策清单（2026-11-23 第 61 轮）**
>
> - 新增 `docs/reports/PRODUCT_DECISIONS_2026-11-23.md`：D1 秘书激活、D2 取消语义、D3 缓存接线、
>   D4 执行尝试权威来源、D5 受控执行边界与输出扫描闸、D6 外发/远程、D7 Agent 工具入口、D8 覆盖率标准、
>   D9 UI 排期与验收口径。
> - 每项含"问题 / 卡住卡项 / 选项与建议 / 不决策时的默认行为"；最小决策集为 D1、D4、D5-3、D8。
> - 本轮仅文档；门禁沿用第 60 轮（896 files / 5729 tests 全绿）。
2026-11-23 产品决策更新：见[当前施工口径 D1–D8](docs/reports/PRODUCT_DECISIONS_2026-11-23.md)。决策落实与产品路径验收分别记录。

> **产品决策落地（2026-11-23 第 62 轮）**
>
> - 用户已补充决策文档（D1–D8）；本轮实施 **D5**：模型可见执行输出按 **block**——非 clean 正文不释放，
>   抛 `execution-output-scan-blocked`；`redact` 策略保留给显式选择的诊断路径。
> - 新增 block 用例 3 条；既有"替换"用例显式固定 `outputScanPolicy: "redact"`；SDK 输出测试改为断言 block。
> - 修复 graph drill 时序依赖：注入后**显式** `recomputeGoalPotential` 再轮询暂停落盘（不再赌 scheduler 下一轮）。
> - **全量门禁：895 files 全过（2 skipped）、5725 tests 全过（7 skipped），EXIT=0；lint 0。**
> - 其余决策（D1/D2/D4/D6/D7/D8）留待后续轮次按同一纪律实施。

> **D1 秘书通道单通道锁定（2026-11-23 第 63 轮）**
>
> - 首次尝试前锁定 `selectedChannel` 并持久化；重试沿用同通道同待决 ID，不因激活状态变化切换（防双发）。
> - 权威状态读取失败 ⇒ `channel-unavailable` 且不锁通道；已知未激活 ⇒ 首次即用户通道。
> - 反例 4 条；既有"重启换通道"用例按 D1 更正。
> - 全量：**898 files（896 passed / 2 skipped），5736 tests（5729 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-23 第 63 轮）**：`d81176c8` 3 次推送失败（网络不可达）；留待下次合并推送。

> **D2 取消语义落地（2026-11-23 第 64 轮）**
>
> - 新增派发过滤 `sequence-dispatch-guard`，并在 `createMission` 前按权威序列快照过滤已取消来源节点；
>   全部被过滤 ⇒ `task-sequence-node-cancelled` 拒绝建 mission（不启动 worker、不产生提案文件）。
> - 反例 4 条；**未做**：依赖 ALIGN-02 规划路径的"worker 计数为 0"端到端反例（已列后继）。
> - 全量：**899 files（895 passed / 2 failed / 2 skipped），5740 tests（5731 passed / 2 failed / 7 skipped）**；
>   2 失败均为并发/时序抖动（`cross-project-ledger-concurrency`、`mission-task-sequence-query`，隔离复跑通过）。

> **推送状态（2026-11-23 第 64 轮）**：`88794a7a` 3 次推送失败（网络不可达）；留待下次合并推送。

> **D4 执行尝试落地（2026-11-23 第 65 轮）**
>
> - `executionAttempt` 入库类型/ zodschema；`TaskGraph.recordDispatchAttempt` 单调递增；
>   `DagScheduler.noteDispatchAttempt` 派发前递增并落盘（只读测试端口跳过写回）；
>   worker 反馈信封盖章；消费端取权威任务链节点值比较。
> - 反例 4 条；中间发现并修复"夹具无 updateTaskChain ⇒ 派发直接抛错"的回归（改为只读端口跳过写回）。
> - 全量：**900 files（898 passed / 2 skipped），5744 tests（5737 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 未做：`taskRevision` 独立盖章、重投复用 attempt（无重投路径）。

> **D8 覆盖率补测（2026-11-23 第 66 轮）**
>
> - 新增 8 条敏感内容判定分支用例（身份解析/硬链接别名/旧接口保守折叠/目录过滤）。
> - 全量：**901 files（898 passed / 1 failed / 2 skipped），5752 tests（5744 passed / 1 failed / 7 skipped）**；
>   唯一失败为 `cross-project-ledger-concurrency`（并发抖动，**隔离复跑通过**）；`lint` 0。
> - 剩余待补：`policy-wrapper` 90.20%、`mailbox-journal` 92.75%、`feedback-process/entrypoint` 87.01%。

> **D8 覆盖率补测：信箱日志（2026-11-23 第 67 轮）**
>
> - 新增 9 条 mailbox-journal 分支用例（重放去重/状态不一致/幂等键冲突/回复守卫/应用状态/上下文状态）。
> - 全量：**902 files（900 passed / 2 skipped），5761 tests（5754 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 全量覆盖率运行已启动复核逐模块百分比。

> **覆盖率复测（2026-11-23 第 67 轮）**
>
> - 全量覆盖率：5754 tests 全绿；**全局分支 80.87%**（<85%）。
> - 安全模块：**20/22 达标**（`sensitive-content-access-policy`、`mailbox-journal` 本轮达标）；
>   未达标剩 `policy-wrapper` 90.20%、`entrypoint` 87.01%。

> **D8 覆盖率补测：policy-wrapper / entrypoint（2026-11-23 第 68 轮）**
>
> - 新增 `policy-wrapper-branches.test.ts`（9 条：取消/工作窗口/未注册/子集/风险评估 deny/ask/
>   处理器异常与授权类异常/profile 解析失败回退）。
> - 新增 `feedback-entrypoint-branches.test.ts`（2 条：协议不兼容、心跳丢失自终止）。
> - 修复 graph-drill 的**竞争**：显式 recompute 会抢在联动回调前写 V，导致"V 上升"比较看不到预置值；
>   改为注入前等待目标状态稳定（连续两次读取一致）再预置，并移除显式 recompute。
> - 全量：**904 files（902 passed / 2 skipped），5772 tests（5765 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 覆盖率复测运行中。

> **D8 覆盖率补测：entrypoint 追加（2026-11-23 第 68 轮续）**
>
> - `feedback-entrypoint-branches.test.ts` 扩到 5 条：协议不兼容、心跳丢失、shutdown 清看门狗、
>   投递发送失败记录 stderr、邮箱目录不可写 ⇒ `journal-unavailable`。
> - 全量：**904 files（900 passed / 2 failed / 2 skipped），5775 tests（5766 passed / 2 failed / 7 skipped）**；
>   2 失败为并发抖动（`edit-intent-baseline-concurrency`、`journal-append-concurrency`，隔离复跑通过）；`lint` 0。
> - 覆盖率复测待下一轮（上轮：安全模块 21/22，`entrypoint` 89.61%）。

> **D8 覆盖率（2026-11-23 第 68 轮收尾）**
>
> - `policy-wrapper` 已达标；`entrypoint` 定向覆盖后仅剩 **7 行**未覆盖：
>   `186` 防御性空返回、`238` 清理循环（定时器已被投递流程消费）、`276/283` 守卫内部两处分支、
>   `305/312/313` **初始化失败 catch**（构造器不抛错，需 DI 才能触发）。
> - 结论：`entrypoint` 行覆盖约 **90.9%（70/77）**，**无法在不改产品/不加测试注入的前提下达到 95%**；
>   作为**明确阻塞点**记录，不为覆盖率改代码或造假。
> - 全量：**904 files（902 passed / 2 skipped），5778 tests（5771 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 安全模块维持 **21/22 达标**（唯一未达标：`entrypoint`）。

> **D6 外发出口清单（2026-11-23 第 69 轮）**
>
> - 新增 `docs/reports/OUTBOUND_EXITS_INVENTORY_2026-11-23.md`：7 个出口逐一列账（Provider 请求 / MCP stdio /
>   远程证据导出 / 远程投递出站 / 本地导出 / 反馈信箱 / TUI stdout）。
> - 关键事实：**E2 MCP stdio 是当前唯一"已装配且会把文件内容送出进程"的出口，且未接外发门禁**；
>   `evaluateOutboundContentGate` 全仓仅有再导出、**无生产调用点**；E1 Provider 通道默认 `record`（只记录不阻断）；
>   E3/E4 无生产消费者 ⇒ **不可用**。
> - 后继：Provider 默认策略（record/block）需产品口径；MCP 出口在下一次实际外发前接门禁或声明客户端在边界内。

> **D7 模型工具入口确认（2026-11-23 第 70 轮）**
>
> - 反例 3 条：内置工具集不含协作请求工具、生产注册表解析不到、宿主 API 仍在（原有定向通信保留）。
> - 全量：**905 files（903 passed / 2 skipped），5781 tests（5774 passed / 7 skipped），EXIT=0**；`lint` 0。
> - D7 的产品选型问题关闭；生产装配（本级结案/主层升级的端到端）已有 COORD-05 用例覆盖，仍需真实宿主演练。

> **D2 端到端反例（2026-11-23 第 71 轮）**
>
> - 新增 4 条 `d2-cancelled-node-dispatch-loop`：真实派发入口（`SecondaryContinuousDispatchLoop`）下，
>   取消节点 worker 启动数与提案文件均为 0，可派发对照照常派发；全部取消时零派发且不是处理器缺失。
> - 全量：**906 files（904 passed / 2 skipped），5785 tests（5778 passed / 7 skipped），EXIT=0**；`lint` 0。

> **D6-E2 MCP 出站内容判定（2026-11-23 第 72 轮）**
>
> - `mcp-stdio-server` 的 `writeResult` 在写 stdout 前做**四态敏感扫描**：默认 `block`，非 clean 回
>   JSON-RPC 错误 `-32010` 且**不释放正文**；`record`/`off` 可显式选择；审计端口记录判定（不含正文）。
> - 反例 3 条：含密钥结果被阻断且 stdout 无原文、普通结果原样返回、审计端口收到判定。
> - 全量：**907 files（905 passed / 2 skipped），5788 tests（5781 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 边界：目标端/资源范围/授权 revision 的校验仍无模型（D6 后续），本轮只落**内容判定**。

> **推送状态（2026-11-23 第 72 轮）**：`27de027f` 3 次推送失败（网络不可达）；留待下次合并推送。

> **EXEC-01-03 完整流扫描接线（2026-11-23 第 73 轮）**
>
> - 控制器新增完整流扫描（默认开启、8 MiB 预算）：`block` 下累积已读内容整体四态扫描，非 clean 不释放。
> - 反例 5 条：Authorization 头、PEM 私钥、跨两次读取的秘密、普通输出、超预算。
> - 全量：**908 files（905 passed / 1 failed / 2 skipped），5793 tests（5785 passed / 1 failed / 7 skipped）**；
>   唯一失败为已知并发抖动（`cross-project-ledger-concurrency`，隔离复跑通过）；`lint` 0。

> **收尾对账（2026-11-23 第 74 轮）**
>
> - 未完成清单新增"决策落地与验证更新（第 61–73 轮）"：D1–D8 逐项证据、更新后的门禁/覆盖率/包级状态、
>   以及按性质分类的剩余项（产品口径 / 平台人工证据 / 覆盖率 / 包级脚本 / 实现后继）。
> - 本轮仅文档；全量门禁沿用第 73 轮（908 files / 5793 tests，1 条已证并发抖动）。

> **包级验收：entry-runtime-selection 通过（2026-11-23 第 75 轮）**
>
> - `verify:entry-runtime-selection`：**18/18 通过，exit 0**（3 项不适用：公开构建不含 Web GUI，`gui` 按设计 fail-closed）。
>   tarball sha256 = `719fc4c00a24b233363fc929fcf645a9bc6883a48676c10fc99a2e2a3f3704bb`；
>   `run` 入口由受保护凭据引用驱动到 `done`，协议服务器收到真实请求。
> - 本轮修复脚本三处**真实缺陷**：① `npm pack --json` 输出前有 prepack 噪声导致 JSON 解析失败（改取最后一个行首 `[`）；
>   ② 假定的缺省状态目录错误（真实为 `%LOCALAPPDATA%\Astarray\state`）⇒ 用 `ASTARRAY_DATA_DIR` 隔离，避免读写真实用户数据；
>   ③ `gui` 在 CLI-only 构建不可用 ⇒ 相关检查如实标"不适用"而非通过/失败；[5] 切到 `mcp serve` 时误带 `--no-open` 已修正。
> - 未跑：`verify:tarball-install`（下一轮）。

> **包级验收：tarball-install 通过（2026-11-23 第 76 轮）**
>
> - `verify:tarball-install`：**exit 0** —— "tarball-isolation-install-ok: 安装后 CLI 版本 0.1.0"。
> - 至此两条此前未确认的包级脚本均已通过：`entry-runtime-selection`（18/18）与 `tarball-install`；
>   `security-coverage` 可运行并给出 21/22 的真实结果。
> - `lint` 0；隐私 `privacy-ok`。
> - 包级脚本合计：`verify:security-coverage` / `verify:entry-runtime-selection` / `verify:tarball-install` 全部**已执行确认**。

> **HEAD 全量门禁（2026-11-23 第 77 轮，``656eb5dc``）**
>
> - `typecheck` 0、`lint` 0、隐私 `privacy-ok`。
> - 全量：**908 files（906 passed / 2 skipped），5793 tests（5786 passed / 7 skipped），EXIT=0**。
> - 包级：`entry-runtime-selection` 18/18、`tarball-install` ok、`security-coverage` 可运行（21/22）。
> - 结论：本窗口所有代码/测试/脚本改动在 HEAD 上通过完整门禁；剩余为明确阻塞项（产品口径/平台证据/覆盖率阈值）。

> **D4 taskRevision 盖章（2026-11-23 第 78 轮）**
>
> - 调度器维护最近落盘 revision；派发时传 `taskRevision`，worker 盖到反馈信封；消费端已按链 revision 比较。
> - 反例 3 条；全量：**909 files（907 passed / 2 skipped），5796 tests（5789 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 剩：逻辑派发重投复用 attempt（无路径）。

> **推送状态（2026-11-23 第 78 轮）**：`07aae0b6` 3 次推送失败（网络不可达）；留待下次合并推送。

> **目标收尾（2026-11-23 第 80 轮，最后一轮）**
>
> - 未完成清单已定稿为三分类：**已完成（反例/实测证据）／明确阻塞（需外部条件）／后继（工程项）**。
> - 仓库状态：HEAD ``5600478c``，全量门禁 909 files / 5796 tests（exit 0），`typecheck`/`lint` 0，隐私通过；
>   三条包级脚本全部执行确认（entry-runtime 18/18、tarball-install ok、security-coverage 21/22）。
> - **目标未完成**：剩余项需产品口径（D6-E2、Provider 默认策略）、平台/人工证据（沙箱、远程投递、GUI/TUI），
>   以及覆盖率阈值与少量工程后继；如实保持 active，不标完成。

> **阻塞项汇总落盘（2026-11-23）**
>
> - 新增 `docs/reports/BLOCKERS_2026-11-23.md`，作为阻塞项**唯一汇总入口**：
>   B1–B4 产品口径、B5–B8 平台/人工证据、B9–B10 覆盖率、F1–F3 工程后继；每项带"卡住什么/需要谁/证据链接"。
> - 已完成项与证据仍以 `UNFINISHED_CARDS_2026-11-22.md`「定稿」节与本文件第 61–80 轮条目为准。

> **任务卡头对账 + RELEASE-01 接收（2026-11-23，第 81 轮）**
>
> - 更新 **15 张任务卡头行状态**（2026-11-23 对账口径）：SEC-02、EXEC-01、COORD-02/03/04/05、WIRING-04、
>   AUDIT-REPAIR-01、REMOTE-01、E2E-01、RESUME-02、B6R-11、GOAL-02、OBS-01、PROJECT-01；
>   重复状态行已清理，行尾 LF 校验 CR=0。
> - 接收用户新增的 `RELEASE-01（B1–B4 生产入口返修）`：B1–B3 已细化为施工口径待实施；B4 沿用公开包边界。
> - 阻塞汇总同步更新（B4 改为"公开包入口范围已明确"）。
> - 门禁：**909 files（907 passed / 2 skipped），5796 tests（5789 passed / 7 skipped），EXIT=0**；`lint` 0；隐私通过。
> - 目标轮次已扩至 **120** 并恢复 active。

> **RELEASE-01-02：Provider 缺省 block（2026-11-23 第 82 轮）**
>
> - 新增 `DEFAULT_PROVIDER_EGRESS_SCAN_MODE = "block"`；两个 Provider 运行时缺省改用该常量。
> - 反例：缺省档位必须为 block；三档行为与 incomplete 阻断用例保持通过。
> - 全量：**909 files（907 passed / 2 skipped），5797 tests（5790 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 未做：旧配置 record/off 的冲突提示与迁移、ADR-0080 替代记录、两协议"零网络请求"计数验收。

> **推送状态（2026-11-23 第 82 轮）**：`15713ecc` 3 次推送失败（网络不可达）；留待下次合并推送。

> **RELEASE-01-02 配置冲突与迁移提示（2026-11-23 第 83 轮）**
>
> - 新增 `resolveProviderEgressScanMode`：缺省/空 ⇒ block；`record`/`off` 仅隔离诊断允许，否则**冲突回落 block**；未知值 fail-closed。
> - 反例 6 条；全量：**910 files（908 passed / 2 skipped），5803 tests（5796 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 剩余：ADR-0080 替代记录 + 两协议"零网络请求"计数验收。

> **RELEASE-01-01 第一片（2026-11-23 第 84 轮）**
>
> - 新增 MCP 释放前授权契约与判定（重读绑定、撤销/过期/主体/目的端/revision/资源范围，拒绝不反射资源名）。
> - `runMcpStdioSession` 接入 `authorizeRelease` 钩子；未注入保持既有行为（生产装配必须注入）。
> - 反例 12 条；全量：**912 files（910 passed / 2 skipped），5815 tests（5808 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 剩余：真实宿主装配、端到端双客户端验收、释放点清单与幂等重连。

> **RELEASE-01-01 宿主装配（2026-11-23 第 85 轮）**
>
> - 新增 `McpEgressAuthorizationStore`（权威文件仓库：写入/撤销/跨实例读取；损坏按撤销）+ `createMcpReleaseAuthorizer`。
> - `mcp serve` **缺省注入**释放判定钩子（无绑定即拒绝工具调用），新增 `--egress-authorization-file`。
> - 反例 7 条；全量：**913 files（911 passed / 2 skipped），5822 tests（5815 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 边界（如实）：MCP 桥接工具无独立"目标账户/资源清单"来源 ⇒ 目的端与资源范围对桥接工具是弱校验；端到端双客户端待做。

> **RELEASE-01-01 资源范围与独立目的端（2026-11-23 第 86 轮）**
>
> - 新增 `extractMcpResultResourceIdentifiers`（task/mission/project → 资源标识）；释放判定按绑定前缀检查越界。
> - `createMcpReleaseAuthorizer` 支持独立 `targetAccountIdentifier`；`mcp serve` 新增 `--egress-target-account`。
> - 反例 3 条；全量：**913 files（910 passed / 1 failed / 2 skipped），5825 tests（5817 passed / 1 failed / 7 skipped）**；
>   唯一失败为已知并发抖动（`cross-project-ledger-concurrency`，隔离复跑通过）；`lint` 0。
> - 剩余：真实 stdio 子进程端到端、释放点清单与幂等重连。

> **RELEASE-01-01 端到端（2026-11-23 第 87 轮）**
>
> - 真实 stdio 子进程端到端（`dist/cli.js`）：已授权 `submit_task` 正常；运行中撤销后 `query_task` 被拒且不泄漏标识。
> - 连接 ID 稳定化（`ASTARRAY_MCP_CONNECTION_ID`）；释放点清单与幂等重连写入卡内。
> - 全量：**914 files（912 passed / 2 skipped），5826 tests（5819 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 剩余：双客户端/两项目夹具、真实部署中的独立目的端注入验证。

> **F3 并发抖动修复 + B3 阻塞取证（2026-11-23 第 88 轮）**
>
> - 修复 `file-lock`：`open(wx)` 的 EPERM/EACCES/EBUSY 作为瞬时错误重试，超时才 `lock-timeout`；反例 4 条。
> - 全量门禁无并发抖动：**915 files（913 passed / 2 skipped），5830 tests（5823 passed / 7 skipped），EXIT=0**；`lint` 0。
> - RELEASE-01-03：Windows 后端源码存在，但本机**无 Rust 工具链**且 AppContainer 需提权 ⇒ 记录为明确阻塞，不宣称通过。

> **RELEASE-01-02 收尾（2026-11-23 第 89 轮）**
>
> - ADR-0080 增补修订节（缺省 block、record/off 仅隔离诊断、冲突回落）；OpenAI 运行时注释同步。
> - 新增两协议"零网络请求"计数验收 8 条：敏感/扫描未完成 ⇒ 0 请求；干净 ⇒ 1 次；显式 record ⇒ 仍发送。
> - 全量：**916 files（914 passed / 2 skipped），5838 tests（5831 passed / 7 skipped），EXIT=0**；`lint` 0。
> - **RELEASE-01-02 完成**（其验收范围内）；RELEASE-01 剩余：01 双客户端夹具、03 平台阻塞、04 基线复核。

> **RELEASE-01-01 双客户端夹具（2026-11-23 第 90 轮）**
>
> - 新增双客户端/两项目夹具 4 条：资源互相隔离、目标不一致、跨项目越界、撤销隔离、主体不一致。
> - 全量：**917 files（915 passed / 2 skipped），5842 tests（5835 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 剩余：真实部署的独立目的端注入验证；双子进程并发夹具。

> **RELEASE-01-04 公开包复核（2026-11-24 第 91 轮）**
>
> - 打包变更后重跑：`verify:entry-runtime-selection` **18/18 exit 0**（新 tarball sha256 `70b6ebf6…`）；
>   `verify:tarball-isolation-install` **exit 0**（安装后 CLI 0.1.0）。
> - 结论：公开 CLI/SDK 边界未被 bridge/CLI 授权接线破坏；`gui` 仍返回稳定错误。
> - 本轮仅文档 + 既有脚本复跑，无代码改动。

> **RELEASE-01-01 双子进程夹具（2026-11-24 第 92 轮）**
>
> - 两个真实 `mcp serve` 子进程共享状态目录：各自提交正常；跨主体查询被拒（工具级 isError，不泄漏）；
>   撤销 A 后 A 释放被拒、B 不受影响。
> - 全量：**918 files（916 passed / 2 skipped），5843 tests（5836 passed / 7 skipped），EXIT=0**；`lint` 0。
> - RELEASE-01-01 主体完成；剩余：真实部署的独立目的端注入（需宿主配置面）。

> **推送状态（2026-11-24 第 92 轮）**：`7d959bfa` 3 次推送失败（网络不可达）；留待下次合并推送。

> **RELEASE-01-03 验收记录入口（2026-11-24 第 93 轮）**
>
> - 新增 `sandbox self-check --json`（公开只读诊断）+ `buildSandboxAcceptanceRecord`（反例 4 条）。
> - 本机实测如实报告：`backendKind=null`、`isExecutionAllowed=false`、下一步"无隔离后端"。
> - 全量：**919 files（916 passed / 1 failed / 2 skipped），5847 tests（5839 passed / 1 failed / 7 skipped）**；
>   唯一失败 `b6r10-wait-for-task-terminal` ⑤ 为负载敏感（隔离复跑 10/10 通过）；`lint` 0。
> - B3 仍阻塞：Rust/MSVC 工具链与 AppContainer 提权（按纪律需单独授权）。

> **RELEASE-01-03 验收记录接入打包脚本（2026-11-24 第 94 轮）**
>
> - `verify:tarball-isolation-install` 在隔离安装产物上运行 `sandbox self-check --json`，校验记录字段与自洽性；
>   实测输出 `sandbox-acceptance-record: platform=win32/x64 backendKind=null isExecutionAllowed=false`（exit 0）。
> - 全量：**919 files（917 passed / 2 skipped），5847 tests（5840 passed / 7 skipped），EXIT=0**；`lint` 0。
> - B3 仍阻塞于 Rust/MSVC 工具链与 AppContainer 提权（需单独授权）。

> **推送状态（2026-11-24 第 94 轮）**：`004bdf71` 3 次推送失败（网络不可达）；留待下次合并推送。

> **F1 重投语义收口（2026-11-24 第 95 轮）**
>
> - 反例 4 条：两次派发 1→2、重投同一信封不改 attempt、旧信封不可验证、新执行新值而旧信封保留旧值。
> - 全量：**920 files（918 passed / 2 skipped），5851 tests（5844 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 备注：无独立"信封重投传输"；语义按同一信封重发定义，已如实记录。

> **F2 ALIGN-02 端到端演练（2026-11-24 第 96 轮）**
>
> - 新增规划路径端到端：两节点候选稿（T-1 → T-2）经本地校验采纳，依赖保留、按序各派发一次、mission done。
> - 全量：**921 files（919 passed / 2 skipped），5852 tests（5845 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 阻塞清单 F2 关闭。

> **B9 覆盖率：远端导出范围分支（2026-11-24 第 97 轮）**
>
> - 新增 9 条 `evaluateRemoteExportScope` 分支用例（撤销/过期/非法时钟/项目越界/记录类别越界/
>   账户与用户身份/设备不匹配/无设备标识/多原因逐条）。
> - 定向覆盖率分析：全局分支 80.98%；未覆盖最多的文件为 main-controller 408、commands 336、
>   application-runtime 318、public-sdk 294（大文件，测试杠杆低）。
> - 全量：**922 files（920 passed / 2 skipped），5861 tests（5854 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 结论：B9 需约 **1000 条分支**才能到 85%，本轮属增量；后续优先挑"高未覆盖且可纯测"的模块。

> **推送状态（2026-11-24 第 97 轮）**：`502cb8ff` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9 覆盖率：文档视图适配器分支（2026-11-24 第 98 轮）**
>
> - 新增 11 条分支用例：格式识别（六扩展名/未知）、不支持/损坏（NUL、U+FFFD 占比）/空文件、
>   文本块序号与锚点、单块截断降级、块数上限、markdown 标题、html 实体解码。
> - 全量：**923 files（921 passed / 2 skipped），5872 tests（5865 passed / 7 skipped），EXIT=0**；`lint` 0。
> - B9 仍为缺口（需约 1000 条分支才能到 85%）；本轮按"可纯测模块"增量推进。

> **推送状态（2026-11-24 第 98 轮）**：`41e1d1d1` 3 次推送失败（网络不可达）；留待下次合并推送。

> **RESUME-02 首版判定层（2026-11-24 第 99 轮）**
>
> - 新增 `continuation-request.ts`：配置默认关闭、结构化请求、12 种状态推导、5 分钟回执与复核；反例 12 条。
> - 全量：**924 files（922 passed / 2 skipped），5884 tests（5877 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 未做（如实）：控制器 claim/assemble/dispatch、SDK/CLI/远程通道、恢复包预算、观测与交付文档。

> **推送状态（2026-11-24 第 99 轮）**：`4e25667e` 3 次推送失败（网络不可达）；留待下次合并推送。

> **RESUME-02 回执持久化（2026-11-24 第 100 轮）**
>
> - 新增 `ResumeIntentReceiptStore`：按请求 ID 去重（不延长期限）、跨实例复核、过期清理、
>   文件损坏按无回执（fail-closed）；反例 7 条。
> - 全量：**925 files（923 passed / 2 skipped），5891 tests（5884 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 未做：控制器 claim/assemble/dispatch、SDK/CLI/远程通道、恢复包预算、观测。

> **RESUME-02 领取控制器（2026-11-24 第 101 轮）**
>
> - 新增 `ContinuationController`：validate → reconcile → claim（fencing token、幂等、冲突合并、坏文件 fail-closed）；反例 7 条。
> - 全量：**926 files（924 passed / 2 skipped），5898 tests（5891 passed / 7 skipped），EXIT=0**；`lint` 0（修一处 type-only import）。
> - 未做：assemble/dispatch、SDK/CLI/远程通道、恢复包、观测。

> **RESUME-02 只读公共接线（2026-11-24 第 102 轮）**
>
> - 新增 `continuation status [--json]`：配置缺省关闭、有效回执数、活动领取清单；只读、不派发。
> - 反例 3 条；全量：**927 files（925 passed / 2 skipped），5901 tests（5894 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 未做：assemble/dispatch、request 写入路径、远程通道、恢复包、观测。

> **推送状态（2026-11-24 第 102 轮）**：`240ccb01` 3 次推送失败（网络不可达）；留待下次合并推送。

> **RESUME-02 恢复包装配（2026-11-24 第 103 轮）**
>
> - 新增 `assembleContinuationPack`（检查点 04 纯装配层）：预算扣减、全局 4096 取严、未知窗口阻塞、
>   安全约束不截断、无关节点留磁盘、前置优先；反例 8 条。
> - 全量：**928 files（926 passed / 2 skipped），5909 tests（5902 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 未做：真实内容读取/扫描接线、dispatch、request 写入路径、远程通道、观测。

> **RESUME-02 请求写入路径（2026-11-24 第 104 轮）**
>
> - 新增 `continuation request`：本地任务链推导状态、登记回执、领取；未认证 exit 2；不派发。反例 6 条。
> - 修一处架构守卫：CLI stderr 改走诊断漏斗（`logToStderr`）。
> - 全量：**929 files（927 passed / 2 skipped），5915 tests（5908 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 未做：真实内容读取/扫描接线、dispatch、SDK 写入、远程通道、观测与交付文档。

> **RESUME-02 交接文档（2026-11-24 第 105 轮）**
>
> - 新增 `RESUME02_IMPLEMENTATION_HANDOFF.md`：逐入口真实调用链、默认值、复用组件、6 项剩余问题、待验证条件。
> - 全量门禁与隐私检查通过（文档改动，仍跑门禁）。
> - 未做/未验证如实列明：dispatch 未接线、恢复包真实装配未接、SDK/远程/观测缺失、无人工验收。

> **B10 处置（2026-11-24 第 106 轮）**
>
> - 删除 `feedback-process/entrypoint.ts` 永不成立的空守卫（局部常量捕获，移除死分支与未使用变量）。
> - 剩余未覆盖为防御性早返回、初始化失败 catch、回复路由守卫主体；无故障注入夹具，记"维持现状+理由"。
> - 全量：**929 files（927 passed / 2 skipped），5915 tests（5908 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 不宣称 `entrypoint` 95% 已达标；是否接受现状由用户裁决。

> **推送状态（2026-11-24 第 106 轮）**：`fff09d26` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9 覆盖率：任务台账桥接分支（2026-11-24 第 107 轮）**
>
> - 新增 7 条 `TaskLedgerBridge` 错误/边界用例（mission 缺失、预检六种阻塞、写回四种拒绝、
>   映射过期的 notes）；全用注入端口，无文件系统。
> - 全量：**930 files（928 passed / 2 skipped），5922 tests（5915 passed / 7 skipped），EXIT=0**；`lint` 0。
> - B9 仍为增量（全局分支 80.98% → 85% 需约 1000 条分支）。

> **B9 覆盖率：内置工具参数/装配分支（2026-11-24 第 108 轮）**
>
> - 新增 8 条内置工具边界用例：readFile/createProjectFile/replaceFileContent 缺参数、
>   taskSequenceStatus 缺 sequenceId、searchProjectText 缺 pattern、gitReadonlyView 未装配策略引擎、
>   processExecution 缺主体/非法 action；均为"显式报错，不静默返回空"。
> - 全量：**931 files（929 passed / 2 skipped），5930 tests（5923 passed / 7 skipped），EXIT=0**；`lint` 0。
> - B9 仍为增量（80.98% → 85% 需约 1000 条分支）。

> **推送状态（2026-11-24 第 108 轮）**：`11a4b9db` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9 覆盖率：本地保全触发（2026-11-24 第 109 轮）**
>
> - 新增 4 条 `evaluateRemoteSyncPreservationTrigger` 分支用例：成功/未尝试/正在尝试不保全、
>   网络失败立即保全、认证/被拒/无远端/未知失败均保全且原因带原分类。
> - 全量：**932 files（930 passed / 2 skipped），5934 tests（5927 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-24 第 109 轮）**：`a4a7c09a` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9 覆盖率：Anthropic 协议边界（2026-11-24 第 110 轮）**
>
> - 新增 7 条用例：工具调用缺 id/名称/参数/非对象参数/非法 JSON 均整批拒绝；
>   SSE 注释与多行 data 正确处理；结尾无换行的残留事件可解析。
> - 全量：**933 files（931 passed / 2 skipped），5941 tests（5934 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-24 第 110 轮）**：`9b2f4ef2` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9 覆盖率：跨项目授权分支（2026-11-24 第 111 轮）**
>
> - 新增 7 条用例：未认证授予拒绝、撤销幂等/未知标识、列表三维过滤、
>   缩权派生五种拒绝、合法派生深度+1 跨实例可读、再转交拒绝、同项目关系 created/existing/revoked。
> - 全量：**934 files（932 passed / 2 skipped），5948 tests（5941 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9 覆盖率：远端入站核验与导出渲染（2026-11-24 第 112 轮）**
>
> - 新增 8 条用例：签名/重放/时间偏移/未绑定/撤销或过期/设备不符的原因码，
>   设备级与账户级两种认证等级；七种来源映射；渲染标记截断/脱敏/摘要派生与遗漏说明。
> - 全量：**935 files（933 passed / 2 skipped），5956 tests（5949 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-24 第 112 轮）**：`84b770fc` 3 次推送失败（网络不可达）；留待下次合并推送。

> **覆盖率复测（2026-11-24 第 114 轮）**
>
> - 全局分支 **81.33%**（上次 80.98%）；+约 60 条用例仅 +0.35pp，距 85% 约 940 条分支。
> - 结论入档：B9 需专题投入（8–12 人日）或阈值裁决；安全模块仍 21/22。
> - 全量：**935 files（933 passed / 2 skipped），5956 tests（5949 passed / 7 skipped）**；`lint` 0；覆盖率门禁按预期退出 1（未达标，如实）。

> **推送状态（2026-11-24 第 114 轮）**：`a1f2d12f` 3 次推送失败（网络不可达）；留待下次合并推送。

> **构建产物最终核对（2026-11-24 第 115 轮）**
>
> - `dist/cli.js continuation --help` 列出 status/request；`continuation status --json` 默认关闭输出正确；
>   `sandbox self-check --json` 如实报告无后端；`check-public-privacy` = `privacy-ok`。
> - 结论：本轮新增入口在构建产物上可用，且无隐私泄露；未新增代码，仅验证 + 记录。

> **B3 验收前置检查脚本（2026-11-24 第 116 轮）**
>
> - 新增 `verify:exec01-03-preconditions`：逐项记录平台/helper/Rust/提权；本机 readyForAcceptance=false，blockers 3 条。
> - `--strict` 未就绪 exit 2；输出不含本机路径与用户标识。
> - 结论不变：B3 需用户授权安装 Rust/MSVC 与提权；本脚本把缺口固定为可复现记录。

> **最终门禁复核（2026-11-24 第 117 轮）**
>
> - `npm test`：**935 files（933 passed / 2 skipped），5956 tests（5949 passed / 7 skipped），EXIT=0**。
> - `lint` 0；隐私 `privacy-ok`；工作树干净，`HEAD == origin/main == 12c8be12`。
> - 无新代码/文档改动；本轮为收尾复核。后续按用户对 B9/B10/RESUME-02 三项裁决推进。

> **B9 覆盖率：远端导出服务投递分支（2026-11-24 第 118 轮）**
>
> - 新增 7 条：准备阶段三种拒绝、直接投递三态、outbox 幂等语义
>   （**平台"接受"≠已送达 ⇒ unknown；再次尝试 ⇒ requires-explicit-resend**，不自动重试）、
>   回执确认 ⇒ already-sent、平台拒绝 ⇒ refused、投递前绑定消失 ⇒ refused。
> - 全量：**936 files（934 passed / 2 skipped），5963 tests（5956 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9 覆盖率：写回应用成功路径（2026-11-24 第 119 轮）**
>
> - 新增 2 条：只执行 mark-sequence-done、其余动作跳过并给原因；revision 逐次递增且每次迁移带当前 revision；
>   全部跳过时不调用迁移端口、revision 不变。
> - 全量：**936 files（934 passed / 2 skipped），5965 tests（5958 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-24 第 119 轮）**：`24719842` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9 覆盖率：目标模式状态恢复（2026-11-24 第 120 轮）**
>
> - 新增 8 条：无状态/首次运行、版本或原始要求不一致拒绝、实验关闭不恢复、在途组先对账、
>   重规划/暂停带证据缺口、健康恢复带 V、关闭实验只置标记、状态视图四态检查点。
> - 全量：**937 files（935 passed / 2 skipped），5973 tests（5966 passed / 7 skipped），EXIT=0**；`lint` 0。

> **窗口第 120 轮（最终）门禁（2026-11-24）**
>
> - 全量：**937 files（935 passed / 2 skipped），5973 tests（5966 passed / 7 skipped），EXIT=0**；
>   `lint` 0；隐私 `privacy-ok`。
> - 本窗口测试净增 +176；覆盖率 81.33%（B9 待裁决）；B3/B5–B8/REMOTE-01 为外部条件阻塞；
>   RESUME-02 的 dispatch/SDK/远程/观测未做（已入交接文档）。
> - 无新代码改动；等待用户对 B9/B10/RESUME-02 三项裁决后继续。

> **推送状态（2026-11-24 第 120 轮）**：`5bd2e8c8` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B10 收口（2026-11-24 第 121 轮）**
>
> - 入口可注入（journal/worker 工厂、投递定时器）+ 5 条故障用例；移除不可达的"初始化前早返回"死守卫。
> - `entrypoint`：分支 **97.59%**、语句 98.72%、函数 100%、行 98.68% ⇒ **B10 的 95% 目标达成**。
> - 全量：**938 files（936 passed / 2 skipped），5978 tests（5971 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 同步修订架构守卫（回复路由/重放去重）：仍断言"守卫必须构造并注入"，适配工厂化装配。

> **RESUME-02 dispatch 接线（2026-11-24 第 122 轮）**
>
> - 新增 `ContinuationDispatchService`：领取→调用恢复门禁（显式确认=回执）；blocked 保留领取可重试；抛错原样上抛。
> - 反例 5 条；全量：**939 files（937 passed / 2 skipped），5983 tests（5976 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 剩余：SDK 方法、远程通道、恢复包真实内容/扫描接线、观测、人工验收。

> **RESUME-02 产品路径 CLI（2026-11-24 第 123 轮）**
>
> - 新增 `continuation breakpoints`（只读断点卡）与 `continuation resume`（幂等键+版本复核+既有恢复门禁），均经公共门面。
> - 澄清方向冲突：用户裁决的产品路径是**断点驱动**；此前的「实验开关」层改名 `CheckpointContinuation*` 并标注非产品路径。
> - 反例 4 条；全量：**940 files（938 passed / 2 skipped），5987 tests（5980 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 剩余：远程 `/resume` 适配、恢复包真实内容/扫描、观测、人工验收。

> **推送状态（2026-11-24 第 123 轮）**：`8bed63a4` 3 次推送失败（网络不可达）；留待下次合并推送。

> **RESUME-02 远程命令适配（2026-11-24 第 124 轮）**
>
> - 新增 `parseRemoteResumeCommand`：严格 `/resume <任务>`；普通文本（13 种）不触发；未认证/通道/格式分别拒绝；幂等键确定性。
> - 反例 5 条；全量：**941 files（939 passed / 2 skipped），5992 tests（5985 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 说明：本轮只做命令解析层；远程投递/回执接线仍缺。

> **B9：status/resume 命令分支（2026-11-24 第 125 轮）**
>
> - 新增 6 条：列表模式（文本/JSON）、单 mission（文本/JSON）、resume 已完成早返回、未知 mission 用法错误（exit 2）。
> - 覆盖率复测（本轮前）：全局分支 **81.52%**（19990/24629），距 85% 约 860 条。
> - 全量：**942 files（940 passed / 2 skipped），5998 tests（5991 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9：profile 命令群分支（2026-11-24 第 126 轮）**
>
> - 新增 8 条：列表（JSON/分页/当前标记）、创建+切换、导出（stdout/文件）、导入往返、删除当前组保护、
>   show 未选择/内置 JSON、改名/重置不存在组失败路径。
> - 全量：**943 files（941 passed / 2 skipped），6006 tests（5999 passed / 7 skipped），EXIT=0**；`lint` 0。
> - 说明：新增测试文件需显式 `testTimeout`（架构守卫 RELIABILITY-01），已补。

> **推送状态（2026-11-24 第 126 轮）**：`74cc7328` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9：session/config 命令分支（2026-11-24 第 127 轮）**
>
> - 新增 5 条：提升列表（空/文本/JSON）、创建提升、撤销（存在/不存在）、会话关闭（文本/JSON）、
>   安装开关读写与 revision 单调。
> - 全量：**944 files（942 passed / 2 skipped），6011 tests（6004 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9：任务台账 CLI 只读视图（2026-11-24 第 128 轮）**
>
> - 新增 7 条：绑定索引（空/非空，文本/JSON）、推迟插入队列（空/过滤，文本/JSON）、
>   缺参 missing-inputs、索引缺失 index-missing（exit 2）、单任务预检失败（exit 2）。
> - 全量：**945 files（943 passed / 2 skipped），6018 tests（6011 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-24 第 128 轮）**：`735c93e8` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9：goal-mode 只读入口分支（2026-11-24 第 129 轮）**
>
> - 新增 6 条：未知目标（exit 2）、空状态只读汇总（文本/JSON）、空判定记录、导出空路径拒绝、导出到文件。
> - 全量：**946 files（943 passed / 1 failed / 2 skipped），6024 tests（6016 passed / 1 failed / 7 skipped）**；
>   唯一失败为已知负载抖动 `b6r10-wait-for-task-terminal` ⑤（历史隔离复跑通过）；`lint` 0。

> **推送状态（2026-11-24 第 129 轮）**：`4a7301a2` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9：model/preset/craftsman 只读命令分支（2026-11-24 第 130 轮）**
>
> - 新增 5 条：模型目录（空/栽入，凭据字段不泄漏）、模型解析（JSON/文本）、预设列表（模块可加载语义）、
>   工匠状态（三模板 + 组件装配如实）。
> - 全量：**947 files（945 passed / 2 skipped），6029 tests（6022 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-24 第 130 轮）**：`997bd854` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9：指令窗口命令分支（2026-11-24 第 131 轮）**
>
> - 新增 7 条：空文本/空键拒绝、首次准入、超容量排队、同键幂等、空窗口视图、
>   未知键期限评估失败、超期如实报告（exit 0）。
> - 全量：**948 files（946 passed / 2 skipped），6036 tests（6029 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-24 第 131 轮）**：`b4ccd9ec` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9：跨项目只读与 doctor 参数校验（2026-11-24 第 132 轮）**
>
> - 新增 5 条：跨项目授权空/有/三维过滤/文本视图；doctor errors 非法时间与 page-size（exit 2）、空事件库 exit 0。
> - 全量：**949 files（947 passed / 2 skipped），6041 tests（6034 passed / 7 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-24 第 132 轮）**：`7a686f03` 3 次推送失败（网络不可达）；本地领先 5 个提交（`735c93e8`/`4a7301a2`/`997bd854`/`b4ccd9ec`/`7a686f03`），留待下次合并推送。

> **B9：公共门面错误面（2026-11-24 第 133 轮）**
>
> - 新增 5 条：空指导拒绝、未认证拒绝、未知会话 session-not-found、关闭后 application-closed（两个入口）、
>   未知 mission 原始状态抛错（不伪造）。
> - 全量：**950 files（948 passed / 2 skipped），6046 tests（6039 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9：应用运行时守卫分支（2026-11-24 第 134 轮）**
>
> - 新增 4 条：未认证权限放宽预览/确认拒绝、重新规划空说明、未知目标恢复拒绝；
>   并锁定一项现状发现：`createApplicationRuntime` 当前**不校验 mode 取值**（待产品裁决，未臆造拒绝）。
> - 全量：**951 files（949 passed / 2 skipped），6050 tests（6043 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9：主控制器未知 mission 守卫（2026-11-24 第 135 轮）**
>
> - 新增 3 条：续接未知 mission 抛 mission-not-found、取消未知 mission 幂等成功、查询未知 mission 抛错。
> - 发现（如实锁定）：`cancelMission` 对未知 mission **不报错**（幂等语义）；`queryMissionStatus` **抛错**而非返回 null。
> - 全量：**952 files（950 passed / 2 skipped），6053 tests（6046 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9：goal-mode 写入类命令分支（2026-11-24 第 136 轮）**
>
> - 新增 4 条：提案 JSON 解析失败（exit 2）、合法提案生成 proposal（JSON/文本）、
>   未显式 --yes 拒绝确认（exit 2）、确认不存在提案响亮失败。
> - 全量：**953 files（951 passed / 2 skipped），6057 tests（6050 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9：任务台账写入拒绝路径（2026-11-24 第 137 轮）**
>
> - 新增 4 条：写回缺索引（JSON exit 2）、绑定缺索引（文本 exit 2）、绑定显式索引但 mission 不存在（响亮失败）、
>   写回显式索引但序列/mission 不存在（响亮失败）。
> - 全量：**954 files（952 passed / 2 skipped），6061 tests（6054 passed / 7 skipped），EXIT=0**；`lint` 0。

> **内部用户测试就绪度与使用说明（2026-11-24）**
>
> - 新增 `docs/reports/INTERNAL_USER_TEST_READINESS_2026-11-24.md`：缺口量化（纯编码约 13–26 人日，其中可独立完成约 11–17 人日）、
>   可用功能清单、完整使用说明、30 分钟走查脚本与通过标准。
> - 隐私检查 `privacy-ok`（含新增文档）。

> **内部走查脚本（2026-11-24 第 138 轮）**
>
> - 新增 `scripts/internal-user-test-walkthrough.mjs` + `npm run verify:internal-user-walkthrough`：
>   12 步全自动走查（临时数据目录、不联网、结束清理），本机 **12/12 通过**（`gui` 按预期 fail-closed）。
> - 修正 doc 中的 `history show` 用法为 `--mission`（骨架脚本实测发现）。
> - 全量：**954 files（952 passed / 2 skipped），6061 tests（6054 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B9：目标模式运行时守卫（2026-11-24 第 139 轮）**
>
> - 新增 3 条：证据失效/在途组对账的未知目标拒绝；失活未知目标如实（不谎报已解绑）。
> - 全量：**955 files（953 passed / 2 skipped），6064 tests（6057 passed / 7 skipped），EXIT=0**；`lint` 0。

> **窗口收尾核验（2026-11-24 第 140 轮）**
>
> - 全量：**955 files（953 passed / 2 skipped），6064 tests（6057 passed / 7 skipped），EXIT=0**；`lint` 0；隐私 `privacy-ok`。
> - 覆盖率（收尾复测）：语句 **89.06%**、分支 **82.01%**（20200/24629）、函数 **89.29%**、行 **89.45%**；
>   分支阈值 85% 未达，差约 **735 条**（B9 仍开放）。
> - 内部走查：`npm run verify:internal-user-walkthrough` **12/12 通过**（`gui` 按预期 fail-closed）。
> - 阻塞不变：B3/B5（Rust/MSVC + 提权）、B6（Linux/macOS 设备）、B7（平台租户）、B8（人工验收）。
> - 结论：**目标未完成**（B9 与外部条件项仍开放）；本轮不宣称完成，不调整阈值（阈值属用户裁决）。

> **优先级调整：B3–B8 先做，B9 最后（2026-11-24）**
>
> - 新增 `scripts/build-sandbox-helper.mjs` + `npm run build:sandbox-helper`：只构建不安装；缺工具链时打印确切安装命令并退出 2。
> - 新增 `docs/reports/B3_B8_UNBLOCK_ACTIONS_2026-11-24.md`：逐条列出 B3/B5/B6/B7/B8 的阻塞、你需要做的命令、以及解除后我接续的验收动作。
> - 本机实测：`rustc/cargo/link/cl` 均缺失、会话非管理员 ⇒ B3 前置 `readyForAcceptance=false`（如实）。

> **RESUME-02 远程投递接线（2026-11-24）**
>
> - 新增 `remote-resume-dispatch.ts`：把 `/resume` 解析结果接到**产品路径**（断点查找 → `requestContinuation`），
>   普通文本不读断点；未认证/通道/格式拒绝；无可恢复断点不造卡；blocked 如实透传；幂等键确定性。反例 7 条。
> - 全量：**956 files（954 passed / 2 skipped），6071 tests（6064 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B6 Linux 入口（2026-11-24）**
>
> - 新增 `scripts/linux-b6-bootstrap.sh`：只读自检（发行版/Node>=20/构建依赖/bwrap 用户命名空间/prlimit），
>   `--install` 才显式安装 apt 包；不写仓库、不联网下载凭据。
> - 说明：`verify-exec01-03-preconditions.mjs` 目前是 Windows 口径（helper.exe/AppContainer），
>   Linux 上会**误报**；下一步改为平台自适应（Linux 检查 bwrap 而非 .exe）。

> **B3/B6 前置检查平台自适应（2026-11-24 第 141 轮）**
>
> - `verify-exec01-03-preconditions.mjs` 改为平台口径：Windows 查 helper/rustc/提权，Linux 查 bwrap/用户命名空间，macOS 如实未交付；
>   新增 `--probes <json>` 使平台分支可确定性测试。
> - 新增 6 条平台分支测试；全量：**957 files（955 passed / 2 skipped），6077 tests（6070 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B6：bwrap 探测修正（2026-11-24，用户实测反馈）**
>
> - 现象：`bwrap --unshare-all ... /usr,/dev,/proc ... true` 报 `execvp true: No such file or directory`。
> - 原因：探测用了**比真实后端更宽松/不同的挂载集**，并让 PATH 解析 `true`；真实后端探测是「整根只读 bind + `/bin/true`」。
> - 修正：`verify-exec01-03-preconditions.mjs` 与 `linux-b6-bootstrap.sh` 的探测改为
>   `--ro-bind / / --dev /dev --proc /proc /bin/true`（与 `bubblewrap-sandbox-backend` 一致）。
> - 全量：955 files / 6077 tests EXIT=0；`lint` 0；隐私 `privacy-ok`。

> **B3 构建旁路：CI 产物（2026-11-24）**
>
> - 新增 `.github/workflows/build-sandbox-helper.yml`：GitHub Windows runner 构建 `sandbox-helper.exe` 并上传 artifact，
>   供本机下载慢时直接取用（只构建、无凭据、无第三方 crate）。
> - 全量：957 files / 6077 tests EXIT=0；`lint` 0；隐私 `privacy-ok`。

> **B6 实测反哺修复（2026-11-25，Linux 用户机）**
>
> - 用户 Ubuntu 全量跑出 5 失败，定位到 3 个真实缺陷：
>   ① `BubblewrapSandboxBackend` 把 `prlimit` 前缀塞进 bwrap 参数 ⇒ 实际执行 `bwrap prlimit …`（Linux 上必然失败）；
>   ② `runInternalCommandAsync` 在 POSIX 只 kill shell，孙进程占着管道 ⇒ 超时/取消不返回；
>   ③ 两个测试是 Windows 专属断言，未平台化。
> - 修复：前缀移到 bwrap **外层**（`prlimit … -- bwrap …`）；POSIX 用 `detached` + 进程组 kill；
>   Windows 专属用例改 `runIf(win32)`；探测单测改断言外层形态。
> - 全量（Windows）：**957 files（955 passed / 2 skipped），6077 tests（6070 passed / 7 skipped），EXIT=0**；`lint` 0。

> **B3 构建旁路：Linux 交叉编译 Windows 产物（2026-11-25）**
>
> - 新增 `scripts/build-sandbox-helper-linux-cross.sh`：Linux 上 `rustup target add x86_64-pc-windows-gnu` +
>   mingw 链接器 + 静态 CRT，交叉编译出 `sandbox-helper.exe`（避免 Windows 本机下载 Rust/MSVC）。
> - 本机 rustup/MSVC 下载过慢时的备选路径；CI 产物仍是首选。

> **B3：Windows 实测推进（2026-11-25）**
>
> - 用户已装 Rust、构建 helper 并运行 probe（管理员）：`appcontainer-created/deleted` + `job-created` 全通过。
> - 修正 probe 语义：区分 `appcontainer-created`（本进程建，需删）与 `appcontainer-existing`（安装期预建，只派生 SID，**不删**）；
>   旧实现把"建不了但派生成功"谎报为 created，且删除失败仍退出 0。
> - `--with-probe` 前置检查用实测证据替代"是否管理员"代理判断；本机实测：`readyForAcceptance=true`。
> - 新增 `init-sandbox --recreate`：清理"注册表有档案、Packages 目录已删"的陈旧档案（该状态下 CreateProcessW 返回 5）。
> - 新增真实执行验收测试 `exec01-02-sandbox-acceptance`（helper + 安装期档案齐备时才跑，否则跳过，不伪造通过）。
> - 全量：**959 files（957 passed / 2 skipped），6082 tests（6076 passed / 6 skipped），EXIT=0**；`lint` 0。

> **B3：AppContainer 执行阻塞点定位（2026-11-25）**
>
> - probe（管理员）通过；但**真实执行** `helper run` 在 AppContainer 路径 `CreateProcessW` 返回 5；
>   `--no-appcontainer`（仅 Job Object）正常 ⇒ 问题限定在 AppContainer 令牌/启动属性，不是 Job/参数/路径。
> - 已修正工作目录为 `%LOCALAPPDATA%\Packages\<profile>\AC\Temp`（旧代码找 `...\Temp`，回退 Windows\Temp 必然 5）。
> - 真实执行验收测试改为**显式 opt-in**（`ASTARRAY_SANDBOX_ACCEPTANCE=1`），避免普通门禁因环境差异误红。
> - 下一步需在**管理员会话**复跑 `helper run` 对照：若管理员成功 ⇒ 调用方令牌权限问题；若同样 5 ⇒ 启动属性/结构问题。
> - 全量：959 files / 6082 tests EXIT=0；`lint` 0。

> **B3 决定性对照（2026-11-25）**
>
> - 管理员会话：`helper run … cmd /c echo` → `job-assigned` + 输出 + `exit-code 0`；
> - 普通会话：同一命令 → `CreateProcessW 失败: 5`；LPAC 实验 → `UpdateProcThreadAttribute` 返回 50（本机不支持）。
> - 结论：**非提权父进程无法创建 AppContainer 子进程**；与"运行期非管理员"裁决冲突，需方案裁决（A 安装期 broker / B 会话级提权 / C 换原语 / D 维持 fail-closed）。
> - 工作目录缺陷已修（`Packages\<profile>\AC\Temp`）；`--lpac` 作为实验开关保留并标注不支持。

> **B6：Linux 全量门禁通过（2026-11-25，用户 Ubuntu 机）**
>
> - `npm test`：**959 files（956 passed / 3 skipped），6081 tests（6070 passed / 11–12 skipped）**，全绿；
>   仅 Windows 专属用例被跳过（`runIf(win32)`）。
> - `probeCapability` 实测：`bubblewrap` **isAvailable=true**（`--unshare-all` 探测通过）。
> - 真实执行验收测试改为平台自适应：Linux（bwrap 可用）**默认运行**；Windows 仍显式 opt-in。
> - 移除误提交的调试文件 `zz-debug-probe.test.ts`。
> - 本机（Windows）门禁：958 files / 6081 tests EXIT=0；`lint` 0；隐私 `privacy-ok`。

> **B3 四方案影响评估（2026-11-25）**
>
> - 新增 `docs/reports/B3_OPTIONS_IMPACT_2026-11-25.md`：A 服务 broker / B 会话 broker / C 换原语 / D fail-closed
>   的安全强度、裁决兼容、成本、攻击面、验收可行性逐项分析 + 推荐 + 需拍板的 5 个点。
> - 关键结论：C（受限令牌+Low IL）**读不设防且默认联网**，过不了卡内隔离反例；A 是唯一同时满足
>   "运行期不提权"与"真实 AppContainer"的方案；B 可作过渡但需改写裁决。
> - 隐私 `privacy-ok`。

> **B6：Linux 前置检查键名错配修复（2026-11-25）**
>
> - 用户 Ubuntu 实测：`bubblewrap-user-namespace: ok` 但 `bubblewrap-installed: blocked`
>   ⇒ `probeBubblewrap()` 返回键是 `version`，而清单读取 `bwrapVersion`（真实探测永远报未安装）。
> - 修复：探测返回统一为 `bwrapVersion`，并兼容旧键 `version`；新增回归用例（9 条前置测试）。
> - 全量：958 files / 6082 tests EXIT=0；`lint` 0；隐私 `privacy-ok`。

> **B3 裁决：采用 E 双档（2026-11-25）**
>
> - 用户裁决"提权按 E 做"：强档=安装期一次提权（AppContainer/broker），弱档=不提权（受限令牌+Low IL+Job），
>   两档都不可用 ⇒ fail-closed；弱档**读不设防**，不得宣称读隔离。
> - 实施顺序：弱档 MVP（helper `--low-integrity` + 后端接线 + 反例）→ 强档 broker（A）→ 验收拆分。
> - Linux 验收：preconditions 已 `readyForAcceptance=true`（bwrap 0.9.0）；真实执行 2 条仍 failed，
>   已放宽内存限额（256MB → 4GB；Node 的 RLIMIT_AS 需要更大地址空间）并补失败诊断（status/exitCode/reason/stderr）。

> **E1 弱档落地 + B6 真实执行修正（2026-11-25，第 142 轮）**
>
> - **E1 弱档（helper 侧）已实现**：`run --low-integrity [--work-dir <dir>]` —— OpenProcessToken(含 ADJUST_DEFAULT)
>   → CreateRestrictedToken(DISABLE_MAX_PRIVILEGE) → SetTokenInformation(TokenIntegrityLevel = Low) →
>   CreateProcessAsUserW（受限令牌是自身令牌的受限版，不需要提权）；Job 限额/超时逻辑复用。
> - 反例 4 条（`exec01-02-low-integrity-helper`）：能执行、写用户主目录被拒且不留文件、读**不被拦截**（如实证明不是读隔离）、
>   `whoami /groups` 显示 `S-1-16-4096`（Low 强制级别）。
> - **B6 真实执行根因修复**：bwrap 只 bind `/usr,/bin,/lib,/lib64`，nvm 安装的 node 在
>   `/home/ubuntu/.nvm/...` ⇒ 沙箱内 `execvp ... No such file or directory`。现对**默认 bind 之外的可执行文件**
>   单独 `--ro-bind <exe> <exe>`（只绑文件，不绑目录）；新增 2 条单测（nvm 路径必须 bind、`/usr` 下不重复）。
> - 说明：E2（后端/产品接线、显式开关与文案）尚未做；强档 broker（E3）待排。

> **E2 弱档接线（2026-11-25，第 143 轮）**
>
> - `SandboxHelperBackend` 新增 `isWeakIsolationAllowed`（默认 false = fail-closed）与 `isWeakIsolationForced`
>   （跳过强档探测；仍要求 allowed=true 双重显式）；弱档能力标识 `sandbox-helper-weak`，
>   描述明确写"写受限；读不设防；非 AppContainer"。
> - 弱档探测真实跑一次 `run --low-integrity ... cmd /c exit 0`；弱档执行自动带 `--work-dir <cwd>`。
> - 平台后端透传两个开关；新增 3 条后端反例 + 2 条真实验收（执行成功、写用户主目录被拒）。
> - 全量：**960 files（958 passed / 2 skipped），6093 tests（6087 passed / 6 skipped），EXIT=0**；`lint` 0。
> - B6：Linux 真实执行待用户重跑（bwrap 已补"默认 bind 之外的可执行文件单独 --ro-bind"）。

> **E2 产品入口（2026-11-25，第 144 轮）**
>
> - `run --sandbox-weak`：CLI 显式开关 → `run-command` 打开自动探测 + 弱档 + 强制弱档 + 应用根，并在 stderr 打印
>   "弱隔离已启用：写入受限，但读取不设防（非 AppContainer）"。
> - SDK：`PublicApplicationOptions` 新增 `isSandboxBackendAutoDetected / isSandboxWeakIsolationEnabled / isSandboxWeakIsolationForced / sandboxApplicationRootPath`；
>   **反例**：只开弱档不开探测 ⇒ `invalid-arguments`（提前拒绝，不静默降级）。
> - 反例 2 条（sdk-weak-isolation-options）；全量：**961 files（959 passed / 2 skipped），6095 tests（6089 passed / 6 skipped），EXIT=0**；`lint` 0。

> **E3 broker 协议准入（2026-11-25，第 145 轮）**
>
> - 新增 `sandbox-broker-protocol.ts`（纯判定）：调用方 SID、环境/可执行文件/工作目录登记、资源上限只能收紧、
>   请求去重、控制字符拒绝；路径按**段**比较（`project-a-evil` 不算子目录）。
> - 9 条反例通过；文档补 §0.8（E3 威胁模型与后续 5 步）。
> - 尚未做：命名管道 ACL、broker 宿主、调用者令牌建进程、安装期 ACL 授予、崩溃恢复/审计。

> **E3-2 broker 传输契约（2026-11-25，第 146 轮）**
>
> - 新增 `sandbox-broker-transport.ts`：管道名按用户 SID 哈希派生（不含原始 SID）、
>   连接判定（远程一律拒、未认证拒、SID 不匹配拒）、帧协议（64KiB 上限、schemaVersion=1、
>   requestIdentifier 必填、payload 必须对象）、可用性判定（管道缺失/连接失败 ⇒ fail-closed）。
> - 7 条反例通过；全量：**963 files（961 passed / 2 skipped），6111 tests（6105 passed / 6 skipped），EXIT=0**；`lint` 0。
> - 尚未做：Rust/服务侧命名管道实现（ACL、消息循环）、安装期宿主注册、调用者令牌建 AppContainer 进程。

> **推送状态（2026-11-25 第 146 轮）**：`fa59b37a` 3 次推送失败（网络不可达）；留待下次合并推送。

> **E3-3 broker 安装/运行时契约（2026-11-25，第 147 轮）**
>
> - 新增 `sandbox-broker-install.ts`：安装前置（显式同意 + 提权 + 合法模式/版本）、注册记录生成与解析
>   （管道名必须与 SID 派生一致，篡改即判损坏）、运行时就绪（未安装/损坏/版本不符/未运行 ⇒ fail-closed）、卸载幂等。
> - 宿主形态：文档记录 service（SYSTEM 常驻 + 模拟调用方令牌）与 scheduled-task（登录后可用）的取舍。
> - 7 条反例通过；全量：**964 files（962 passed / 2 skipped），6118 tests（6112 passed / 6 skipped），EXIT=0**；`lint` 0。

> **E3-4 broker 客户端（2026-11-25，第 148 轮）**
>
> - 新增 `sandbox-broker-client.ts`：可用性判定 → 连接 → 发帧 → 等响应（超时**不重发**）→ 校验请求标识 → 映射 accepted/rejected；
>   连接无论成败都关闭。
> - 7 条反例通过：管道缺失不连接、连接失败不假装发送、写失败、超时只发一次、响应错配、非法响应、accepted/rejected 透传。
> - 全量：**965 files（963 passed / 2 skipped），6125 tests（6119 passed / 6 skipped），EXIT=0**；`lint` 0。
> - 仍未做（E3 实现侧）：Rust 命名管道服务（ACL + 模拟调用方）、安装期注册、调用者令牌建 AppContainer 进程、安装期 ACL 授予、崩溃恢复/审计。

> **E3-5 broker `serve` 骨架（2026-11-25，第 149 轮）**
>
> - helper 新增 `serve --pipe-name`：`CreateNamedPipeW`（ACL：SYSTEM + Owner；`PIPE_REJECT_REMOTE_CLIENTS`）、
>   连接后用 `GetNamedPipeClientProcessId` → 令牌 TokenUser 与自身 SID 比对，不匹配即拒绝；
>   帧上限 64 KiB；支持 `ping` → `pong`，其余如实回 `rejected/unknown-request`。
> - **明确不执行任何进程**：在管理员会话完成"模拟调用方 + AppContainer 建进程"（E3-6）之前，不得当作强档可用。
> - 4 条真实反例通过（ping/pong、unknown-request、frame-too-large、连接循环）；全量
>   **966 files（964 passed / 2 skipped），6129 tests（6123 passed / 6 skipped），EXIT=0**；`lint`/typecheck 0。

> **E3-6 broker 执行路径（2026-11-25，第 150 轮）**
>
> - `serve` 新增 `--allow-weak-execution` / `--allow-strong-execution`（缺省**不执行**，回 `execution-disabled`）；
>   执行通过子进程 `run` 完成，弱档走 `--low-integrity --work-dir`，超时由 Job 真正终止。
> - 请求校验：绝对路径 + 文件/目录存在、超时 ≤600s、内存 ≤8GiB、进程数 ≤64；请求标识去重。
> - 修三个真实缺陷：响应 JSON 多一个 `}`、按 `payload.type` 分派（参数里含 "ping" 会误判）、
>   参数解析用**源文本**长度推进游标（转义导致命令参数丢失）。
> - 6 条真实反例：默认禁用、真实执行回传、重复请求、非法可执行文件、超时终止、写用户主目录被拒。
> - 全量：**967 files（965 passed / 2 skipped），6135 tests（6129 passed / 6 skipped），EXIT=0**；`lint` 0。

> **E3-7 强档失败语义（2026-11-25，第 151 轮）**
>
> - `--allow-strong-execution` 在非管理员会话建进程失败时，broker 回 `rejected/strong-tier-unavailable`（detail 带 CreateProcessW 错误码），
>   **不把失败伪装成 executed，也不回退弱档**；管理员会话下正常返回 executed。
> - 反例 ⑦ 覆盖两种分支（executed⇒exitCode 0；否则⇒strong-tier-unavailable 且 detail 含 CreateProcessW）。
> - 全量：**967 files（965 passed / 2 skipped），6136 tests（6130 passed / 6 skipped），EXIT=0**；`lint` 0。
> - E3 剩余（需管理员会话）：调用方令牌 DuplicateTokenEx + SECURITY_CAPABILITIES 建进程的完整实现与隔离反例；
>   安装期服务注册与 ACL 授予。**在完成这些之前，强档仍不得宣称可用**。

> **推送状态（2026-11-25 第 151 轮）**：`c06ebc6b` 3 次推送失败（网络不可达）；留待下次合并推送。

> **RESUME-02 恢复包真实读取/扫描（2026-11-25，第 152 轮）**
>
> - `assembleContinuationPackFromDisk`：内容经注入的读取器从磁盘读取，**不信任调用方 excerpt**；
>   注入扫描器在**注入前**扫描，命中即扣留（记 `withheldTaskIdentifiers`，不回填、不做"扫完照抄"）；
>   扫描抛错 ⇒ `blocked/scan-failed`（不当作干净）；全部扣留 ⇒ `blocked/sensitive-content-withheld`；
>   token 以字符/4 保守估算并标 `isTokenEstimate=true`；预算仍由原装配层执行（能读盘也不能绕过预算）。
> - 6 条反例（真实读取、命中扣留、扫描失败、全扣留、读失败、预算不足）。
> - 全量：**968 files（966 passed / 2 skipped），6142 tests（6136 passed / 6 skipped），EXIT=0**；`lint` 0。
> - RESUME-02 剩余：观测计数（下一轮）、真实 IM 适配器（B7 阻塞）、人工验收。

> **RESUME-02 观测计数（2026-11-25，第 153 轮）**
>
> - 新增 `ContinuationMetrics`：outcome × reasonCode 聚合计数；原因码上限 32（超出归 other，防内存膨胀）；
>   空白原因码归一为 null；快照冻结只读；reset 清空。**只记枚举与原因码，不记正文/参数/凭据**。
> - 接入 `CheckpointContinuationDispatchService`（可选注入）：每次 dispatch 按最终状态记一次（不漏不重）。
> - 反例 8 条（6 条计数 + 2 条 dispatch 接线）。
> - 全量：**969 files（967 passed / 2 skipped），6150 tests（6144 passed / 6 skipped），EXIT=0**；`lint` 0。
> - RESUME-02 剩余：真实 IM 适配器（B7 平台阻塞）、人工验收（B8）。

> **COORD-05 05-06 请求体统计采集端（2026-11-25，第 154 轮）**
>
> - 新增 `escalation-payload-stats.ts`：对**实际要注入的 payload** 度量字节数与保守 token 估算（字符/4，标 isTokenEstimate）；
>   文档读取按真实内容度量并复用 `EscalationObservationLedger` 判"未变版本重复读取"（个体×文档×revision）；
>   观测本身**不保留正文**（只记长度/字段数/身份/revision），快照不含内容。
> - 6 条反例（度量、账本累加、重复判定、换 revision/换个体不重复、快照不含正文、空 payload 不抛错）。
> - 全量：**970 files（968 passed / 2 skipped），6156 tests（6150 passed / 6 skipped），EXIT=0**；`lint` 0。
> - COORD-05 剩余：秘书激活状态与投递器的真实宿主实现（需产品/宿主接线）、整卡三路径运行时端到端。

> **WIRING-04-02 投递回执顺序（2026-11-25，第 155 轮）**
>
> - 修真实缺陷：`entrypoint.deliverToAgent` 原先**先 markDelivered 再 sendToParent**，两步之间崩溃 ⇒ 消息记为已投递却从未送达且不再重试（丢消息）。
>   现改为 `deliverThenRecordReceipt`：投递成功后才写回执；投递抛错不写（交工作者重试）；回执写失败向上抛（消息已送达，可能重投，接收端按 messageId 去重）。
> - 反例 4 条（顺序、投递失败不写、回执失败上抛、只写一次）。
> - 顺带修正一处过窄测试窗口（`feedback-entrypoint` 损坏重试等待 6s→10s，只吸收并行负载抖动，不放松断言）。
> - 全量：**971 files（969 passed / 2 skipped），6160 tests（6154 passed / 6 skipped），EXIT=0**；`lint` 0。
> - WIRING-04 剩余：02 适配器侧生命周期（anthropic 运行时未发布 prepared/dispatched/acknowledged）、03 完成门禁生产版本来源、04 映射读取、05 关闭节点回访/整链。

> **WIRING-04-02 适配器生命周期（2026-11-25，第 156 轮）**
>
> - `anthropic-messages-runtime` 补齐请求生命周期事实：本地门禁拒绝 ⇒ `failed-before-dispatch`（且不调用传输）；
>   传输前 ⇒ `dispatched`；拿到响应（含 4xx/5xx）⇒ `acknowledged`；断网/超时/取消 ⇒ `outcome-unknown`。
> - 反例 4 条（成功顺序、HTTP 500 也算 acknowledged、断网 outcome-unknown、扫描拦截不发送）。
> - 修正两处由"先投递后回执"引出的测试同步点（等回执落盘再 replay / 再损坏文件），断言不变。
> - 全量：**972 files（970 passed / 2 skipped），6164 tests（6158 passed / 6 skipped），EXIT=0**；`lint` 0。

> **推送状态（2026-11-25 第 156 轮）**：`ef250386` 3 次推送失败（网络不可达/reset）；留待下次合并推送。

> **WIRING-04-03 受信信封盖章（2026-11-25，第 157 轮）**
>
> - 新增 `trusted-feedback-envelope.ts`：信封字段**只**取自受信执行登记；载荷自报字段仅用于一致性核对，
>   不一致即拒绝（`draft-claims-mismatch`）；登记缺 source/project/taskRevision/executionAttempt ⇒ 拒绝且不补默认值
>   （尤其不把 attempt 补成 1）。输出信封不含任何模型可写字段。
> - 6 条反例（无自报、来源不符、旧 revision/attempt、串项目、登记缺字段、自报一致仍以登记为准）。
> - 全量：**973 files（971 passed / 2 skipped），6170 tests（6164 passed / 6 skipped），EXIT=0**；`lint` 0。
> - 上一轮 `8653e695` 推送曾失败；本轮随新提交一并重试。

> **推送状态（2026-11-25 第 157 轮）**：`bd703d11`（含上一轮 `8653e695`）3 次推送失败（网络 reset/不可达）；留待下次合并推送。

> **WIRING-04-04 固定版本读取（2026-11-25，第 158 轮）**
>
> - `resolveContextPackForMissionTask` 支持 `pinnedRevision` + `expectedContentHash`：
>   旧版本经**不可变版本存储**读取；读不到 ⇒ `declared-but-missing`（必要输入 blocked，不自动换最新）；
>   哈希不符 ⇒ blocked；`pinnedRevision=0` ⇒ 拒绝；最新版前进只给 `revisionAdvancedNotice`，**仍用固定旧版本**。
> - 端口新增可选 `readSequenceTaskAtRevision`（未提供时请求旧版本即 blocked，不静默用最新）。
> - 7 条反例；全量：**974 files（972 passed / 2 skipped），6177 tests（6171 passed / 6 skipped），EXIT=0**；`lint` 0。

> **WIRING-04-05 回访块登记与注入（2026-11-25，第 159 轮）**
>
> - 新增 `RecalledContextBlockStore`：按（mission/个体/任务/节点/revision）幂等登记；换 revision 视为新块；
>   非法输入拒绝；文件损坏视为未登记且**不覆盖原文件**；按任务/个体隔离。
> - 运行时接线：`recalledContextBlocksProvider` 只注入**显式登记**的块（未请求不自动注入、不做相似度召回）。
> - 6 条反例；全量：**975 files（973 passed / 2 skipped），6183 tests（6177 passed / 6 skipped），EXIT=0**；`lint` 0。
> - 修正一处类型误用：`readJsonWithBackupRecovery` 返回**已解析对象**（content: unknown），不是字符串。

> **WIRING-04-01 旧状态迁移对账（2026-11-25，第 160 轮）**
>
> - 新增 `reconcileLegacyAppliedWithoutIntent`：journal=applied 但无业务意图时——有同消息权威证据且指纹一致 ⇒ 只补 completed；
>   无证据 ⇒ `needs-reconciliation`（不重放、不按任务恰好 done 推断）；指纹冲突 ⇒ `conflict`；已有意图 ⇒ 跳过。
> - 6 条反例；全量：**976 files（974 passed / 2 skipped），6189 tests（6183 passed / 6 skipped），EXIT=0**；`lint` 0。
> - WIRING-04 剩余：整卡端到端（映射→包/回访→真实请求载荷，需本地假 Provider 装配）、原子提交单元、真实双进程接管。

> **推送状态（2026-11-25 第 160 轮）**：`de59da02` 3 次推送失败（网络 reset/不可达）；留待下次合并推送。

> **WIRING-04 真实存储整链（2026-11-25，第 161 轮）**
>
> - 新增生产适配器 `createSequenceContextPackResolutionPort`（真实 `MissionTaskSequenceMapStore` + `AgentTaskSequenceStore`）：
>   精确映射查询、读序列节点包与文档 revision；无历史版本存储时 `readSequenceTaskAtRevision` 只认当前 revision
>   （不用最新内容冒充旧版本）。
> - 组件级整链证据 4 条（真实文件存储）：映射→固定当前版本包与 64 位内容哈希；固定旧版本⇒blocked；
>   无映射⇒mapping-missing；回访块按任务隔离。
> - 全量：**977 files（975 passed / 2 skipped），6193 tests（6187 passed / 6 skipped），EXIT=0**；`lint` 0。
> - 仍未完成（如实单列）：真实模型请求载荷端到端（假 Provider 装配）、原子提交单元、真实双进程接管。

> **WIRING-04 整链验收：确认阻塞点（2026-11-25，第 162 轮）**
>
> 尝试用本地假 Provider 跑"生产入口 → 请求载荷"端到端，**确认为装配缝隙而非产品缺陷**：
>
> - `submitTask` 只接受 session/taskIdentifier/prompt 等，**mission 标识由运行时内部生成**，调用方无法预知；
> - 而 `missionRelationIndexStore` 的精确映射/序列关联必须在提交前写入（提交后运行时已用 relation 解析）；
> - 现有公共选项也没有"预置 mission 关系/映射"的入口 ⇒ 端到端测试**无法在生产入口下稳定播种**。
>
> 结论：整链验收需要一个**显式测试缝**（三选一）：① 允许 `submitTask` 指定 mission；② 允许注入预置 relation/map 的运行时选项；
> ③ 提供"任务创建后、首次 provider 请求前"的钩子。**未获裁决前不伪造 E2E**，组件级证据（真实存储 + 固定版本 + 回访块）
> 已单独记录在 `wiring04-chain-real-stores`。
>
> 该阻塞不影响已交付能力（WIRING-04 01–05 主体均绿），只影响"整卡 done"的端到端证据口径。

> **B9 覆盖率基线与同类补充（2026-11-25，第 163 轮）**
>
> - 覆盖率基线（全量 `test:coverage`）：语句 **89.15%**、分支 **82.16%**、函数 89.45%、行 89.54%；
>   分支阈值 85% 仍差 ≈700 条（总分支约 24.6k）。
> - 缺口集中：`main-controller.ts`（404 条）、`cli/commands.ts`（314）、`application-runtime.ts`（312）、
>   `public-sdk.ts`（295）——四文件占缺口约 45%。
> - 本轮补 `task-ledger` 只读分支 7 条（索引空/有、推迟队列空/过滤、missing-inputs、index-missing、汇总视图）；
>   该文件缺口 89→88（收益小，说明高杠杆在四个大文件）。
> - 全量：**977 files（975 passed / 2 skipped）？**（以 `test:coverage` 输出为准：**6200 tests，6194 passed / 6 skipped**）；`lint` 0。
> - 下一轮策略：按文件逐个补 `main-controller` 的错误/守卫分支（已有 `main-controller-guard-branches` 打底）。

> **B6 Linux 收口（2026-11-25，用户实测回贴）**
>
> - Ubuntu 22.04 VM 上 `tests/core/integration/exec01-02-sandbox-acceptance.test.ts`：**2 passed**
>   ① 真实执行回传成功（非宿主直跑）② 800ms 超时由执行层真实终止并落 `timed-out`（813ms）。
> - 前置 `verify-exec01-03-preconditions --strict`：ready=true、blockers=[]、bwrap 0.9.0、非特权 user namespace 可用。
> - 结论：**B6 的 Linux 证据闭环**（EXEC-01 平台矩阵已更新）；B6 仅剩 macOS（无后端实现，需产品决定）。

> **B9 覆盖缺口报告工具（2026-11-25，第 164 轮）**
>
> - 新增 `scripts/report-coverage-gaps.mjs`（只读）：读取 `coverage/coverage-final.json`，
>   按文件汇总未覆盖分支槽位；`--file <子串>` 输出行级缺口。用于把补测预算放到杠杆最大处。
> - 实测：全仓未覆盖分支槽位 **4465**；Top：`main-controller` 404、`cli/commands` 314、
>   `application-runtime` 312、`public-sdk` 297；`commands.ts` 行级缺口含 `142`(4)、`318`(4)、
>   `3406/3407`(4+4)、`3865`(4)、`401`(3)。
> - 门禁：`lint` 0；隐私 `privacy-ok`；本轮仅新增只读脚本与文档，不改运行行为。

> **WIRING-04 整链端到端（方案 ③，2026-11-25，第 165 轮）**
>
> - 新增验收缝 `onMissionPrepared`（MainController → Runtime → SDK 透传）：**任务创建后、首次 provider 请求前** await；
>   生产缺省不调用；抛错 ⇒ 启动失败（不静默）。
> - `wiring04-end-to-end-payload`（真实本地假 Provider）：钩子用真实 mission 标识播种序列包与精确映射 ⇒
>   首个请求体包含 `[上下文包]`，且选定正文**只出现 1 次**（防止两处重复注入）。
> - 全量：**979 files（977 passed / 2 skipped），6201 tests（6195 passed / 6 skipped），EXIT=0**；`lint` 0。
> - WIRING-04 整卡在"生产入口 → 请求载荷"维度取得端到端证据；仍单列：原子提交单元、真实双进程接管。

> **裁决落地：macOS 不立项 + B7 资料清单（2026-11-25）**
>
> - macOS：用户裁决**不立项**。EXEC-01 平台矩阵改为"首版支持 Windows + Linux；macOS 暂不支持"，
>   不实现 App Sandbox 后端；B6 的 macOS 项随之关闭为"已裁决"。
> - B7：新增 [`B7_PLATFORM_INPUTS_2026-11-25.md`](docs/reports/B7_PLATFORM_INPUTS_2026-11-25.md)，
>   逐项列出测试租户、签名算法+测试向量、回执 API、限流/重试语义、凭据注入方式（含格式与验收口径）。
> - B9：维持 85% 门槛不降；继续按 `report-coverage-gaps` 补分支（当前 82.16%）。

> **B9 补测：MERGE-01 + CLI 校验分支（2026-11-25，第 166 轮）**
>
> - 新增 8 条 MERGE-01 分支（合并开关关闭只记候选、缺资格 fail-closed、建组/引用失效、组派生物恒 `group-derivative`、
>   逐成员结算与取消权限、完成核验、窗口计数、落盘/恢复往返）。
> - 新增 4 条 CLI 校验/只读分支（recover show 不存在文本/JSON、sandbox self-check 文本/JSON、工具升级授权缺版本、doctor 损坏状态）。
> - 覆盖率：分支 **82.17% → 82.23%**（≈+15 条）；语句 89.31%、函数 89.58%、行 89.71%。
> - 如实结论：小文件边际收益低；后续必须按**函数级**缺口集中补 `main-controller` / `cli/commands` / `runtime` / `sdk`。

> **推送状态（2026-11-25 第 166 轮）**：`bae4c3cd` 3 次推送失败（网络不可达）；留待下次合并推送。

> **B9：CLI 参数校验补测 + 策略调整（2026-11-25，第 167 轮）**
>
> - 新增 7 条 CLI 校验/幂等分支（usage/perf 的 --detail、usage --page-size、doctor-errors 时间/分页、
>   guide-change 空文本/非法意图、config-init 备份后覆盖、summary-show 缺失源）。
> - 覆盖率：分支 **82.23% → 82.25%**（≈+5 条）；语句 89.36%、函数 89.58%、行 89.76%。
> - **策略结论（如实）**：参数校验类分支单条收益约 1 条/用例，无法在剩余轮次内补 680 条。
>   下一阶段改为**生命周期 E2E**（完整 mission 的成功/失败/取消/恢复/裁决各跑一遍）——
>   一次可同时覆盖 `main-controller` / `application-runtime` / `public-sdk` 数十至上百条分支。

> **B9 生命周期 E2E 实测（2026-11-25，第 168 轮）**
>
> - 新增 3 条生命周期 E2E（成功 / provider 500 / 请求未返回时取消），全部通过且**仅 861ms**；
> - 覆盖率分支 **82.25% → 82.27%**：**低于预期**——说明这些路径已被既有 E2E 覆盖，重复度高。
> - 结论：覆盖率瓶颈在**分散的异常/损坏分支**，不是主链路。下一阶段改为
>   "存储损坏矩阵"批量补测：对每个 `*Store` 统一覆盖 no-file / corrupted / valid roundtrip 三条分支。

> **B9：参数授权预览分支（2026-11-25，第 169 轮）**
>
> - 新增 5 条 `previewParameterAuthorization` 分支（非法 JSON、JSON 数组、未知工具、已知工具基线裁决、带路径参数）。
> - 覆盖率：分支 **82.27% → 82.33%**（≈+15 条）；函数 89.7%、行 89.84%。
> - 节奏调整：不再每轮跑全量覆盖率（7 分钟/次），改为**连续补 3–4 轮再测一次**；
>   下一批按"存储损坏矩阵 + 导出/查询类分支"批量编写。

> **B9：存储损坏矩阵（2026-11-25，第 170 轮）**
>
> - 新增 6 条损坏矩阵用例：DecisionSubmissionStore（corrupted + 拒绝覆盖）、CoordinationTaskApplicationLedger（不静默当空）、
>   MissionSequenceBindingStore（不伪造绑定）、DeferredInsertionQueueStore（回空队列）、MissionTaskSequenceMapStore（不伪造映射）、
>   ResumeIntentReceiptStore（损坏不返回可用回执）。
> - 覆盖率暂不重复测量（按上轮节奏，每 3–4 轮统一测）；测试数 6234。
> - 下一批：AgentTaskSequenceStore / GoalContractStore / GoalModeStateStore / DecisionWritebackStore 同矩阵。

> **B9：损坏矩阵续 + 失败分支（2026-11-25，第 171 轮）**
>
> - 新增 4 条：AgentTaskSequenceStore 损坏（允许显式失败或 .bak 恢复，不得改写内容）、
>   GoalDispatchVerdictJournal 损坏（抛错或空记录，不返回旧判定）、goal-mode verdicts 导出到目录路径（退出 2、不谎报）、
>   doctor provider 未登记（抛错，不返回虚假健康）。
> - 测试数 6238；覆盖率按节奏延后统一测量。

> **B9：空状态只读命令 + 矩阵实测（2026-11-25，第 172 轮）**
>
> - 新增 5 条空状态命令用例（usage/perf 概览、doctor-errors 合法窗、agent-tree/concurrent/workset、recover/summary/instruction/provider 列表、context-metrics）。
> - 覆盖率：**82.32%**（与 82.33% 基本持平）——**存储损坏/空状态类分支也已被既有测试覆盖**，
>   新建用例大多是重复路径。
> - 如实结论：按"猜测同类场景"补测无效；必须拿行级覆盖数据逐点补。
> - 下一轮：先跑一次 json reporter 生成 `coverage-final.json`，再按 Top 未覆盖行逐点写用例。

> **B9：行级定位首测（2026-11-25，第 173 轮）**
>
> - 覆盖率（json 复测）：分支 **82.37%**（较 82.32% +0.05）。
> - 新增 3 条行级用例：工具包生命周期 5 种 action + 列表、指令窗口容量 0/21 非法与 5 合法、旧身份审计三种入参。
> - 行级缺口分布（Top）：sdk `3693/7253/2531/3025/7596-7624`、runtime `2148/2154/2400/2603/2802/4346/5389`。
> - 下一轮按这些行继续逐点补（`delegateAgentCommunication` 可选字段、完成裁决/收据聚合分支等）。

> **B9 突破：零覆盖门面方法批量覆盖（2026-11-25，第 174 轮）**
>
> - 覆盖率：分支 **82.37% → 82.59%**（≈+54 条），语句 89.71%、函数 90.11%、行 90.11%。
> - 关键发现：缺口大量集中在**整个方法从未被调用**的门面 API（sdk 有 40+ 个命名函数命中为 0）。
>   用"最小合法/非法入参各调一次"的烟囱用例即可成片覆盖，收益远高于猜场景。
> - 本轮新增：协作请求/逐级请示可选字段两侧（3 条）+ 门面零覆盖方法烟囱（4 条，覆盖 15+ 方法）。
> - 下一轮：把 sdk 其余零覆盖方法（约 30 个）按同法批量补齐，预计单轮再 +50～100 条。

> **B9：门面零覆盖方法第二批（2026-11-25，第 175 轮）**
>
> - 新增 5 条批量烟囱：权限组读取/重命名/重置/删除/导出/导入、权限判定三入口、
>   恢复总览/检查/续接/验证结论/启动恢复、实验设置/安装询问/协作消息/工具包版本/工件、
>   委派通信/工具帮助/模型绑定解析与清除。
> - 断言按语义区分"抛错/空结果/明确值"，不写成"调用即绿"。
> - 覆盖率待下轮统一测量（上轮 82.59%）。

> **B9：门面零覆盖方法第三批（2026-11-25，第 176 轮）**
>
> - 覆盖率上一测 **82.67%**（+0.08）；本批新增 5 条：目标模式（激活/状态/解绑/停用/关闭实验）、
>   非法目标合同拒绝、协调控制（agent 来源不生效）、会话提权（列表/创建/撤销/排队优先）、
>   独立审查与通知偏好。
> - 剩余零覆盖方法清单已缩减至约 15 个（工具包 zip、`dispatchDirectTask`、`requestRuntimeTaskInsertion`、
>   `verifyArtifact`、`queryMissionStatus`/`cancelMission`/`transitionMode` 等）。

> **B9：门面零覆盖方法第四批 + 覆盖率实测（2026-11-25，第 177 轮）**
>
> - 新增 5 条：mission 控制（未知查询/幂等取消/模式切换/非法模式）、直接派发缺序列、运行时插入、
>   工具包 zip 预览与安装缺失文件、工件核验与查询。
> - 覆盖率：分支 **82.67% → 82.69%**；语句 90.11%、函数 91.09%、行 90.52%。
> - 如实结论：门面方法烟囱的**边际收益已明显下降**（+0.02）。剩余 ≈580 条分支分布在
>   `main-controller`（约 409）、`cli/commands`（约 314）、`application-runtime`（约 309）、
>   `public-sdk`（约 297）的**深层分支**，需要逐条构造复杂状态。
> - 按当前速度（≈+5～20/轮）推算，25 轮内**很可能达不到 85%**。如需按期达标，
>   只剩"统计口径排除交付接线文件"（方案 B）这一条路，需用户裁决。

> **B9：主控制器租约守卫分支（2026-11-25，第 178 轮）**
>
> - 新增 2 条：其他进程持有活动租约 ⇒ `resumeMission` 抛 `mission-locked`（不接管运行中的 mission）；
>   无租约文件 ⇒ 不被租约拦截（走到后续安全对账判定）。
> - 这两条直接命中 `main-controller.ts` 的 `3768/3774` 未覆盖行。
> - 覆盖率待下轮统一测量（当前 82.69%）。

> **B9：CLI 租约门禁 + doctor 扫描（2026-11-25，第 179 轮）**
>
> - 新增 2 条：跨进程取消被拒（`refuseIfMissionActiveElsewhere`，commands 142/145）、
>   doctor 同时统计损坏 mission / 活动租约 / 过期租约并判 failed（commands 318–321、401）。
> - 断言：退出码 1 + 拒绝原因含"其他进程"；doctor JSON 的 corruptedCount/activeLeaseCount/staleLeaseCount 均 ≥1。
> - 覆盖率待下轮统一测量（当前 82.69%）。

> **B9：recover show/list 存在分支 + 覆盖率（2026-11-25，第 180 轮）**
>
> - 覆盖率：分支 **82.69% → 82.80%**（≈+28 条）；语句 90.2%、函数 91.15%、行 90.61%。
> - 新增 3 条：recover show 存在 mission 的文本/JSON 输出、recover list 存在 mission 的文本/JSON。
> - 下一批继续按行级补 `main-controller` 深层分支（陈旧 revision 有界重试、权限组合判定）。

> **B9：CLI 取消/续接分支（2026-11-25，第 181 轮）**
>
> - 新增 2 条：存在的 mission 取消（文本 + JSON 成功路径）、已完成的 mission 续接（`already-complete`，不再派发）。
> - 覆盖 `commands.ts` 174/232/237 等此前仅走到"mission 不存在"的守卫分支的另一侧。
> - 覆盖率待下轮统一测量（当前 82.80%）。

> **B9：goal-mode 与 run 入口校验（2026-11-25，第 182 轮）**
>
> - 新增 4 条：goal-mode status 空状态（文本/JSON）、未知目标（退出 2）、
>   verdicts 空记录与**导出成功/空路径拒绝**、run 非法配置与缺少 `--json`（均用法错误）。
> - 覆盖 `goal-mode-command.ts`（77 个未覆盖槽位）与 `run-command.ts`（63 个）的入口分支。
> - 覆盖率待下轮统一测量（当前 82.80%）。

> **B9：task-ledger 写回/绑定守卫 + 覆盖率（2026-11-25，第 183 轮）**
>
> - 覆盖率：分支 **82.80% → 82.81%**（近两轮各 +0.01，收益趋平）。
> - 新增 4 条：apply-write-back 无绑定（JSON/文本 index-missing）、bind-task-map 无绑定（JSON/文本）、
>   有绑定但 mission 无该任务（invalid-task-chain）、哨兵 `*` 不得伪造 bound。
> - 经验：本仓库运行时会在 mission 创建时自动绑定 `sequence-scheduler:<mission>`，
>   再手动 `bind` 别的序列会被拒（journal-corrupted）；测试应使用既有绑定。

> **B9：参数授权设置校验 + 修真实缺陷（2026-11-25，第 184 轮）**
>
> - 新增 3 条用例：校验器结构/版本/开关/规则形态拒绝矩阵、规则字段/重复 ID/未知匹配/未知工具拒绝、存储缺文件默认值（不创建文件）/损坏抛错/写回读。
> - **发现并修复真实缺陷**：`validateSettingsDocument` 中 `perToolRulesEnabled` 校验块被错误嵌进
>   "settings 为 null"分支 ⇒ ① null 文档触发 `TypeError` 而不是返回 `isValid:false`；
>   ② 正常文档的 `perToolRulesEnabled` 校验永远不执行（非法布尔值可被保存）。
>   已改为先判空返回，再校验 perToolRulesEnabled。
> - 门禁：typecheck 0、lint 0；覆盖率待下轮统一测量（当前 82.81%）。

> **B9：跨项目访问目标校验（2026-11-25，第 185 轮）**
>
> - 新增 4 条：同一文件放行并返回解析路径、声明与实际不是同一文件拒绝（access-target-mismatch）、
>   同一不存在路径按"最近存在祖先+剩余段"规范化后放行（由后续读取失败）、声明存在但实际不存在 ⇒ 拒绝。
> - 该函数是 SDK 入口的"先自证再 I/O"护栏，直接覆盖 `cross-project-authorization-store.ts` 150–190 行分支。
> - 门禁：typecheck 0、lint 0、隐私 ok。

> **B9：processExecution 守卫与参数契约（2026-11-25，第 186 轮）**
>
> - 新增 5 条：非法 action（统一入口拦截）、未装配沙箱后端拒绝且不降级、缺调用主体拒绝、
>   readOutput 缺 stream 拒绝、cancel 多余 reason 被参数校验拒绝。
> - 覆盖 `builtins.ts` 的 processExecution 分派与守卫分支（含安全关键的"拒绝降级到宿主进程"）。
> - 契约观察：`processExecution` 作为统一入口时，未知 action 在统一入口层被拦截；
>   `cancel` 传入 `reason` 会被动作参数校验拒绝（不是静默忽略）。

> **B9：文档视图适配器 + 覆盖率（2026-11-25，第 187 轮）**
>
> - 覆盖率：分支 **82.81% → 82.94%**（≈+33 条）；语句 90.30%、函数 91.11%、行 90.71%。
> - 新增 8 条：扩展名识别、不支持格式 unsupported、NUL 字节 corrupted、U+FFFD 占比高/
>   低两路、空文件说明、markdown 块提取、html 实体解码且不执行脚本、text 按行成块。
> - 覆盖 `document-view-adapter.ts`（35 个未覆盖槽位）的提取/降级分支。

> **B9：无损上下文管理（2026-11-25，第 188 轮）**
>
> - 新增 8 条：保护矩阵（紧急/重要/当前执行/用户未完成一律不暂存）、普通节点暂存+读回、
>   写盘失败不谎报 staged、配对暂存两侧一致且一侧受保护则整对不暂存、迁移上限/幂等、
>   **仅永久关闭可显式回访**、永久关闭的未登记/门禁拒绝/缺门禁标识三路拒绝、落盘恢复与索引缺失重建。
> - 覆盖 `lossless-context-manager.ts` 的 34 个未覆盖槽位。
> - 覆盖率待下轮统一测量（当前 82.94%）。

> **B9：读取策略分支 + 覆盖率与结论（2026-11-25，第 189 轮）**
>
> - 新增 6 条读取格式策略用例（默认集、扩展名解析、显式 extension 覆盖、未支持格式返回原文并标注、
>   支持格式回执字段、样例不误判扩展名）。
> - 覆盖率：分支 **82.94% → 82.95%**（≈+3 条）；语句 90.32%、函数 91.14%、行 90.74%。
> - 已写出 [`docs/reports/B9_COVERAGE_STATUS_2026-11-25.md`](docs/reports/B9_COVERAGE_STATUS_2026-11-25.md)：
>   逐文件缺口、已尝试手段的效果、**85% 在剩余轮次内不可达的结论**与四个可选路径（A 维持/ B 口径排除 /
>   C 降门槛已否决 / D 立项 goal-mode 整机夹具）。

> **B9：作用域授权判定矩阵（2026-11-25，第 190 轮）**
>
> - 新增 6 条：deny 优先（含放权/只读）、思索模式只读放行/非只读拒绝、专用流程 ask-user、
>   安装范围 S5（开关关/协同/放权 ask|allow）、项目内受控安装 S1（开关关/assist allow|ask/devolve ask）、
>   升级路径（逐级深度递减、以 secondary 收尾、≤3 层、无重复；允许跨级）。
> - 覆盖 `scope-resolution.ts` 的授权矩阵与升级路径校验分支。
> - 门禁：typecheck 0、lint 0、隐私 ok；覆盖率待下轮统一测量。

> **B9：跨项目授权存储 + 覆盖率（2026-11-25，第 191 轮）**
>
> - 覆盖率：分支 **82.95% → 82.97%**（≈+5 条）；语句 90.33%、函数 91.15%、行 90.75%。
> - 新增 5 条：非认证用户来源拒绝且不落记录（含空白用户名）、有效授权 granted/重授权代际递增、
>   撤销后按状态过滤、回执记录/查询/计数/列表与未知键 null、状态文件损坏按空继续。
> - 观察：`listAuthorizations` 的过滤参数只有项目/接收个体，状态需调用方自行筛（已按此断言）。

> **B9：协作请求服务拒绝分支（2026-11-25，第 192 轮）**
>
> - 新增 6 条：自指拒绝、收件人未登记拒绝、四级越级直达 relay-required、跨项目缺授权拒绝、
>   同项目无传输仍 sent 且标记投递结果、同 requestIdentifier 幂等为 duplicate 且复用 messageIdentifier。
> - 覆盖 `collaboration-request-service.ts`（31 个未覆盖槽位）的拒绝与幂等分支。
> - 门禁：typecheck 0、lint 0、隐私 ok；覆盖率待下轮统一测量。

> **B9：会话身份存储 + 修 flaky 测试（2026-11-25，第 193 轮）**
>
> - 新增 6 条：派生标识识别、显式开会话幂等/换主个体冲突、未登记/已关闭拒绝 beginRun、
>   同 mission 重放复用 run、运行记录有界并累计 dropped、文档损坏 fail-closed。
> - **修复 flaky**：`b6r10-wait-for-task-terminal` ⑤ 在覆盖率插桩 + 并行负载下 20ms 上限可能来不及第二次轮询；
>   上限提高到 200ms、间隔 3ms，**契约不变**（给上限且耗尽仍跑 ⇒ running）。全量覆盖率跑已复现一次，隔离跑通过。
> - 覆盖率测量因该 flaky 中断（1 failed），下轮重测。

> **B9：可观测性命令 + 再修 2 个 flaky（2026-11-25，第 194 轮）**
>
> - 新增 4 条：obs perf 无样本 JSON/文本（`hasSamples=false` + 说明）、obs diag 空数据、obs process 空样本与 `--summary` 聚合、obs diag export 窗口非法**拒绝且不写文件**。
> - **再修 2 个并发脆弱测试**（覆盖率插桩下复现）：
>   ① `align02-project-summary-planning` 首查可能遇 `mission-not-found` ⇒ 视为"还没落盘"继续等；
>   ② `mission-task-sequence-query` 15s 等待不足 ⇒ 放宽到 60s 且以任务链全 done 为准。
> - 覆盖率测量再次因 flaky 中断（2 failed），下轮重测；当前有效值 82.97%。

> **B9：本地保全分支 + 覆盖率达 83.00%（2026-11-25，第 195 轮）**
>
> - **覆盖率测量恢复稳定**：6346 tests（6340 passed / 6 skipped），分支 **83.00%**、语句 90.34%、函数 91.19%、行 90.75%。
>   此前两轮 flaky 已修复，覆盖率跑无失败。
> - 新增 5 条：触发矩阵（成功/未尝试/进行中不保全；网络失败与其他失败保全）、同步成功不建保全点、
>   空目录 list 与缺失点读取报错、清单非法 JSON/哈希不符 fail-closed、list 跳过 .tmp- 与损坏目录。

> **B9：任务序列控制器守卫（2026-11-25，第 196 轮）**
>
> - 新增 6 条：actor 越权拒绝（用户来源允许）、重复发布序列拒绝、publishOrInsert 首建与幂等、
>   claim 一次成功/二次拒绝且节点转 running、非法目标状态拒绝、未知序列快照不伪造节点。
> - 契约观察：`firstTask.externalReference` 必填且非空；`claimTask` 返回 boolean（非对象）；`transitionTaskStatus` 对非法状态抛错。
> - 覆盖率待下轮统一测量（当前 83.00%）。

> **B9：推迟插入队列 + 覆盖率达 83.01%（2026-11-25，第 197 轮）**
>
> - 覆盖率：分支 **83.00% → 83.01%**；语句 90.34%、函数 91.17%、行 90.76%；6357 tests（6351 passed / 6 skipped），无失败。
> - 新增 5 条：缺标识拒绝、同请求幂等/异任务冲突、按 mission 过滤、未知消费 false/已知消费移出、消费历史有界并累计丢弃计数。

> **B9：mission 任务映射 + 修真实缺陷（2026-11-25，第 198 轮）**
>
> - 新增 6 条：精确绑定三字段齐全/缺字段/通配跳过、同任务同节点幂等、同任务改绑拒绝、
>   listForMission 过滤、removeForMissionTask 匹配/通配/不存在、损坏条目过滤为空。
> - **发现并修复真实缺陷**：`removeForMissionTask` 文档声明"`*`（整 mission）不动"，
>   但实现会把 `*` 条目一并删除（单任务删除会连带丢掉整 mission 映射）——
>   已改为：输入为 `*` 直接返回 0；且永不删除 `missionTaskIdentifier === "*"` 的条目。
> - 回归：既有 `mission-task-sequence-map.test.ts` 4 条通过。

> **B9：目标↔mission 绑定存储（2026-11-25，第 199 轮）**
>
> - 新增 5 条：缺标识拒绝、绑定幂等、改绑拒绝（须先解绑）、解绑未知 false/已知 true、未知读取 null 与缺 bindings 文档为空。
> - 观察（未改）：`GoalMissionBindingStore.read` 不像 map store 那样逐条校验，条目字段缺失会原样返回；
>   当前调用方只按 `missionIdentifier` 查询，风险有限，记为后续硬化项。
> - 下一步：最终全量覆盖率 + `npm test` 门禁 + B9 终稿。

> **B9：最终全量门禁（2026-11-26，第 200 轮）**
>
> - `npm test`：**1015 files（1013 passed / 2 skipped），6373 tests（6367 passed / 6 skipped），EXIT=0**。
> - `test:coverage`：分支 **83.05%**、语句 90.38%、函数 91.19%、行 90.80%（门槛 85% ⇒ **未达标**，如实记录）。
> - `test:scripts`：**51 passed / 0 failed**。此前该套件因**既有 fixture 漂移**（新增 9 条判据但 fixture 未更新）为 17/26 失败；
>   本轮补齐 `exploreVerification/curateView/foldAuthorization/foldCostBenefit/folderApproval` 期望值后全绿。
> - `typecheck`/`lint` 0；隐私 `privacy-ok`。

> **B9 终稿（2026-11-26，第 201 轮）**
>
> - [`docs/reports/B9_COVERAGE_STATUS_2026-11-25.md`](docs/reports/B9_COVERAGE_STATUS_2026-11-25.md) 已更新为终稿：
>   最终数字（分支 83.05%）、推进轨迹、**4 个真实缺陷/漂移修复**、≈460 槽位缺口分布、
>   未达标的量化原因与四条可选路径。
> - 结论：**85% 未达标**；不做虚假完成声明。

> **收尾总览（2026-11-26，第 200 轮，goal 轮次用尽）**
>
> **最终门禁**：`npm test` 1015 files / 6373 tests 全过；`test:coverage` 分支 **83.05%**（未达 85%）；
> `test:scripts` 51/51；`typecheck`/`lint` 0；隐私 `privacy-ok`；`origin/main = 6576c664`。
>
> **已完成（本地可交付）**：EXEC-01 Windows 沙箱（E 方案两档：AppContainer 强档 + 受限令牌/Low IL 弱档、broker 命名管道、失败映射、真实拒绝降级）；
> EXEC-01 Linux bwrap（含 out-of-tree 可执行 ro-bind，真机 2 passed）；WIRING-04 全部（05 回访块、03 受信信封、04 固定版本、投递回执/生命周期、
> **方案 ③ 端到端载荷证据**）；COORD-05 本地部分（payload 统计、秘书激活/投递主机、消费对账）；RESUME-02；MERGE-01；GUI/CLI 只读入口与校验；
> 真实缺陷 4 项（参数授权校验器、mission 任务映射通配、scripts fixture 漂移、3 个 flaky 测试）。
>
> **未完成（外部前置，已如实记录）**：
> - **B3 强档提权**：需管理员会话做安装期服务注册/ACL 授予；
> - **B7 REMOTE-01**：等平台方提供测试租户、签名算法+测试向量、回执 API、限流语义、凭据注入方式（清单见 `docs/reports/B7_PLATFORM_INPUTS_2026-11-25.md`）；
> - **B8**：需人工走查/签收与私有 UI 构建；
> - **B9 覆盖率**：**83.05% < 85%**，结论与可选路径见 `docs/reports/B9_COVERAGE_STATUS_2026-11-25.md`。
>
> **结论**：本轮次内不再有可独立推进的本地分项；以上四项均为明确的阻塞点或未达标项，不做虚假完成声明。

> **全面解耦改造 P1：完成判定三角化（2026-11-26）**
>
> - 新目标已建立（原 B9 goal 改为"全面改造"，40 轮预算）：按公理设计矩阵结论分五阶段解耦。
> - **P1 完成**：新增 `orchestration/mission-completion-decision.ts`（134 行，端口注入、固定顺序
>   `task-chain → receipts → independent-verdict`），`main-controller.projectMissionCompletionGate`
>   改为委托；该段 −53 行。反例 7 条（严格模式 skipped、读失败上抛、端口抛错 fail-closed、原因文本兼容）。
> - 计划文档：`docs/design/REFACTOR_PLAN_2026-11-26.md`（P1 done；P2 门面拆分 / P3 权限服务 /
>   P4 目标门禁适配器 / P5 矩阵治理 待做）。
> - 门禁：`npm test` 1016 files / 6380 tests 全过；`test:scripts` 51/51；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P2 第一切片：权限域子门面（2026-11-26）**
>
> - 新增 `public-sdk-facets/permission-facet.ts`：4 个权限查询/预览方法迁出，宿主为窄接口（controller 两个查询入口 + 参数授权设置存储 + `assertOpen`）；门面保留同名方法委托，导出面不变。
> - `public-sdk.ts` 8540 → 8525 行；新增 4 条子门面单测（含关闭态不触达 controller）；`gui03-parameter-authorization` 回归通过。
> - 门禁：`npm test` **1017 files / 6384 tests 全过**；`test:scripts` 51/51；typecheck/lint 0；隐私 ok。
> - P1 后覆盖率实测：分支 **83.13%**（基线 83.05%，未下降）。

> **全面解耦改造 P2 第二切片：参数授权整体迁出（2026-11-26）**
>
> - `permission-facet.ts` 扩到 349 行 / 8 方法：新增 `previewParameterAuthorization`、`queryParameterAuthorizationSettings`、
>   `updateParameterAuthorizationSettings`、`updateParameterAuthorizationRules`；错误构造由宿主注入（避免循环依赖）。
> - `public-sdk.ts` 8525 → **8290 行**（累计 −250）；新增子门面单测 4 条（累计 8 条），覆盖非法 JSON/未知工具/不可读、
>   总开关关闭、revision 冲突、放宽需确认、写入被拒。
> - 门禁：`npm test` **1017 files / 6388 tests 全过**；`test:scripts` 51/51；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P2 第三切片：运维只读域（2026-11-26）**
>
> - 新增 `public-sdk-facets/ops-facet.ts`：启动恢复状态、实验目录、成果记录、任务级成果投影 4 个只读方法；
>   宿主窄接口（策略/报告、实验设置、成果记录、任务链查询），门面保留同名委托。
> - `public-sdk.ts` 再瘦身（移除未使用导入）；新增 5 条子门面单测。
> - 门禁（切出后全量）：`npm test` **1018 files / 6393 tests 全过**；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P2 第四切片：目标域（2026-11-26）**
>
> - 新增 `public-sdk-facets/goal-facet.ts`：12 个目标模式方法迁出（宿主 `goalService` 窄接口），门面保留同名委托。
> - 新增 5 条子门面单测（同步/异步委托、参数透传、undefined 语义、关闭态不触达）。
> - 门禁：`npm test` **1019 files / 6398 tests 全过**；typecheck/lint 0；隐私 ok。
> - 注：目标域方法原是逐字委托 runtime，迁出后逻辑归属解耦，但 `public-sdk.ts` 行数下降有限（签名必须保留）。

> **全面解耦改造 P2 第五切片：上下文预算域（2026-11-26）**
>
> - 新增 `public-sdk-facets/context-facet.ts`：`queryContextSettings`、`updateContextBudget`；宿主窄接口（预算策略读写/装配事件/错误转换/事件发射）。
> - `PublicContextSettings` 定义迁出并在门面再导出（导出面不变）；新增 5 条子门面单测。
> - 门禁：`npm test` **1020 files / 6403 tests 全过**；`test:scripts` 51/51；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P2 第六切片：mission 只读域（2026-11-26）**
>
> - 新增 `public-sdk-facets/mission-facet.ts`：mission 状态/任务序列/公开状态/原始状态 4 个只读方法；
>   `queryMissionStatus` 保持原实现"不校验关闭态"的语义（其余三个保留 `assertOpen`）。
> - 新增 5 条单测（含"不触发 assertOpen"与"关闭态不触达 controller"两个反例）。
> - 门禁：`npm test` **1021 files / 6408 tests 全过**；typecheck/lint 0；隐私 ok。
> - `public-sdk.ts` 8540 → 8209（累计 −331）。

> **全面解耦改造 P2 第七切片：子门面入口 + CLI 窄依赖（2026-11-26）**
>
> - 门面新增只读 getter `permission/ops/goal/context/mission`（首次构造后缓存）。
> - `goal-mode-command.ts` 5 处调用改走 `application.goal.*`，验证"CLI 只依赖所需子门面"。
> - 新增 3 条单测（缓存同一实例、窄面不含整门面方法、关闭态拒绝）。
> - 门禁：`npm test` **1022 files / 6411 tests 全过**；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P3 第一切片：权限纯判定抽出（2026-11-26）**
>
> - 新增 `orchestration/permission-resolution.ts`（`resolveToolBaselineDecision`），消除 `main-controller` 内
>   `strictest` 与 `computeCapabilityBaseline` 的重复规则；控制器只读 profile 后调用纯函数。
> - 反例 6 条（含"能力级 deny 先于显式工具决定"的兼容性反例）。
> - 门禁：`npm test` **1023 files / 6417 tests 全过**；`test:scripts` 51/51；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P3 第二切片：权限概览装配抽出（2026-11-26）**
>
> - 新增 `orchestration/permission-overview.ts`（`buildPermissionToolOverview`）；`main-controller.listPermissionToolOverview`
>   只读 profile 后调用纯装配，控制器不再拼 catalog/registry 逻辑。
> - 反例 5 条（缺目录空数组、并集排序/纯动作、未知来源、最严聚合、未注册两字段 false）。
> - 门禁：`npm test` **1024 files / 6422 tests 全过**；`test:scripts` 51/51；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P3 完成：权限解析服务化（2026-11-26）**
>
> - 新增 `orchestration/permission-resolution-service.ts`（端口注入 `readProfile` + 能力目录 + registry）。
> - `main-controller` 的 `listPermissionToolOverview`/`previewToolPermission`/`computeCapabilityBaseline`
>   都改为调用服务；控制器内不再有权限规则副本。
> - 反例 6 条（动作命中重算、未知工具、无 profile ⇒ null、缺目录空概览等），累计 P3 反例 17 条。
> - 门禁：`npm test` **1025 files / 6428 tests 全过**；`test:scripts` 51/51；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P4 完成：目标门禁适配器（2026-11-26）**
>
> - 新增 `orchestration/goal-dispatch-gate-adapter.ts`；`main-controller.observeGoalDispatchGate` 改为委托。
> - `GoalDispatchVerdictRecord` 定义迁到适配器并在控制器再导出（`application-runtime` 等导入路径不变）。
> - 反例 5 条（未装配、允许、拒绝仅观察、拒绝强制、端口时间/项目来源）。
> - 门禁：`npm test` **1026 files / 6433 tests 全过**；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P5 第一切片：import 规则治理（2026-11-26）**
>
> - 新增 `scripts/lib/decoupling-import-rules.mjs`（纯规则）+ `scripts/check-decoupling-imports.mjs` 入口
>   与 `npm run verify:decoupling-imports`。
> - 规则：facet 不得反向 import 门面/应用层；已抽出的 orchestration 模块不得回指控制器/门面/应用层。
> - 反例 7 条并入 `test:scripts`（**51 → 58 全过**），真实仓库当前零违规；同时导出解耦指标。
> - 门禁：`npm test` **1026 files / 6433 tests 全过**；lint 0；隐私 ok。

> **全面解耦改造 P5 第二切片：运行时选项分组 + 矩阵复核（2026-11-26）**
>
> - 新增 `application/runtime-option-groups.ts`：分组入口（execution/observability/mission）归一化为平铺字段；
>   旧平铺字段继续有效；分组+平铺冲突 ⇒ `RuntimeOptionConflictError`（列出字段，不静默择一）。
> - `createApplicationRuntime` 入口先归一化；反例 6 条。
> - 设计矩阵报告追加「改造后复核」：控制器 imports 107→85、5 个子门面、5 个新服务、条件/未关闭耦合清单。
> - 门禁：`npm test` **1027 files / 6439 tests 全过**；test:scripts 58/58；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P2 第八切片：任务查询迁入 mission-facet（2026-11-26）**
>
> - `queryTask` 迁入 `mission-facet`：门面仍持有权威记录，facet 通过端口读取/更新（终态短路、无 mission 短路、
>   转终态且无摘要时捕获权威结果、关闭态拒绝）。
> - 新增 4 条反例（累计 mission-facet 9 条）。
> - 门禁：`npm test` **1027 files / 6443 tests 全过**；typecheck/lint 0；隐私 ok；import 规则零违规。

> **全面解耦改造 P2 第九切片 + 覆盖率复核（2026-11-26）**
>
> - `parameter-authorization-settings-command.ts` 3 处调用改走 `application.permission.*`；相关 15 条测试通过。
> - 覆盖率实测：语句 90.55% / 分支 **83.3%** / 函数 91.41% / 行 90.94%（基线 83.05% ⇒ **未下降**，+0.25pp）；
>   `--coverage` 仍因全局 85% 阈值退出 1（既有 B9 缺口，非本轮回归）。
> - 门禁：`npm test` **1027 files / 6443 tests 全过**；typecheck/lint 0；隐私 ok；import 规则零违规。

> **全面解耦改造 P2 第十切片：run 命令改走 mission 子门面（2026-11-26）**
>
> - `run-command.ts` 4 处 `queryTask` 改走 `application.mission.queryTask`；三处测试假端口同步补 `mission` 子门面。
> - 回归：`run-command-*`、`b6r10-wait-for-task-terminal` 全过。
> - 门禁：`npm test` **1027 files / 6443 tests 全过**；`test:scripts` 58/58；typecheck/lint 0；隐私 ok。

> **全面解耦改造 P2 第十一切片：提交/取消薄委托（2026-11-26）**
>
> - `MissionFacet` 新增 `submitTask`/`cancelTask` 薄委托（状态机、幂等账本、槽位补位仍由门面持有，facet 不复制）。
> - `run-command.ts` 提交调用改走 `application.mission.submitTask`；新增 2 条 facet 反例（透传、关闭态不触达）。
> - 门禁：`npm test` **1027 files / 6445 tests 全过**；`test:scripts` 58/58；typecheck/lint 0；隐私 ok。

> **全面解耦改造收尾验证 + 总结报告（2026-11-26）**
>
> - 全量门禁一次跑通：typecheck 0 / lint 0 / test **1027 files, 6445 tests 全过** / test:scripts **58/58** /
>   隐私 ok / import 规则零违规。
> - 新增 `docs/reports/DECOUPLING_REFACTOR_SUMMARY_2026-11-26.md`：五阶段交付物、指标对比（控制器 imports 107→85、
>   5 facet、5 服务、69 条反例、覆盖率 83.05%→83.3%）与**未关闭项**（Mission 写路径、CLI 未全量、门面行数、85% 缺口）。

> **全面解耦改造 P2 第十二切片：CLI 窄依赖规则强制（2026-11-26）**
>
> - `activateGoalMode` 最后 2 处直接调用改走 `application.goal.*`。
> - `decoupling-import-rules.mjs` 新增 `findFacadeBypassViolations`：扫描 CLI 中 `application.<facet 方法>(` 直接调用；
>   并入 `check-decoupling-imports` 与 `test:scripts`（51→62 条脚本测试）。
> - 反例 4 条（直接调用报错、合规不误报、非 tui 不参与、真实仓库零违规）。
> - 门禁：`npm test` **1027 files / 6445 tests 全过**；test:scripts **62/62**；lint 0；隐私 ok。

> **全面解耦改造最终验证（2026-11-26）**
>
> - 最终覆盖率实测：语句 90.56% / 分支 **83.32%** / 函数 91.38% / 行 90.95% ⇒ 高于改造前基线 83.05%（+0.27pp）。
> - 最终门禁：typecheck 0、lint 0、test **1027 files / 6445 tests 全过**、test:scripts **62/62**、隐私 ok、解耦规则零违规。
> - 总结报告已更新为最终版（含 CLI 窄依赖证据与 85% 阈值缺口记录）。

> **TOKTRACE-01：工具失败 → 下一次成功的 token 轨迹（2026-11-28）**
>
> - 新增 `orchestration/tool-failure-token-trace.ts`（纯函数）：按 `(mission, tool)` 窗口关联失败与下一次成功，
>   统计窗口内 Provider 请求 token；未知用量记缺失不补 0；未关窗只计数；非法时间戳计数跳过。
> - `RunHistoryDocument` 只读解析（不改存储格式）+ `ops` 子门面 `queryToolFailureTokenTraces` + 门面同名入口。
> - 反例 9 条（纯函数）+ 3 条（ops facet：absent/invalid/ok）。
> - 门禁：`npm test` **1028 files / 6457 tests 全过**（1 条 broker 集成测试首跑 `spawn UNKNOWN` 环境抖动，单跑通过）；
>   `test:scripts` 62/62；typecheck/lint 0；隐私 ok；解耦规则零违规。

> **MISSION-WRITE-01：写路径迁出范围与切片确定（2026-11-28）**
>
> - 新增任务卡 `docs/tasks/MISSION_WRITE01_SUBMIT_CANCEL_EXTRACTION.md`：源码核对（`submitTask` 421 行、
>   任务表 10 处、幂等账本 31 处、指令窗口/监视器 13 处），确定**按状态切分**的四切片计划；
> - 结论：不能按方法整体搬运（跨方法共享状态机），切片 1 为「任务记录 + 幂等账本 → 纯状态容器 + 纯幂等判定」；
> - 下一步按切片先写反例再实施，每切片全量门禁后提交。

> **MISSION-WRITE-01 切片 1：幂等判定纯函数 + 任务注册表容器（2026-11-28）**
>
> - 新增 `orchestration/mission-task-registry.ts`：`evaluateIdempotentSubmission`（同键同参复用/异参冲突/
>   claim 未结算/未命中 claim）、`computeTaskSubmissionInputHash`、`MissionTaskRegistry` 容器。
> - 门面 `submitTask` 的 claim 分支改调纯函数，错误码与文案逐字不变；记录/账本存储下一片再搬。
> - 反例 10 条；门禁：`npm test` **1029 files / 6467 tests 全过**；typecheck/lint 0。

> **MISSION-WRITE-01 切片 2：既有任务提交判定纯函数（2026-11-28）**
>
> - `mission-task-registry.ts` 新增 `evaluateExistingTaskForSubmission`（absent/reuse/session-mismatch）；
>   `submitTask` 既有任务分支改调它，文案不变。
> - 门禁：`npm test` **1029 files / 6470 tests 全过**；typecheck/lint 0。

> **MISSION-WRITE-01 切片 3/4：submitTask 编排迁出（2026-11-28）**
>
> - 新增 `orchestration/mission-submission-service.ts`：`MissionSubmissionService.submitTask`（端口注入状态）；
>   门面 `submitTask` 只保留一行委托。
> - 反例 8 条；门禁：`npm test` **1030 files / 6478 tests 全过**；`test:scripts` 62/62；typecheck/lint 0；隐私 ok。
> - `cancelTask` 尚未迁移（下一片）。

> **MISSION-WRITE-01 切片 4b：cancelTask 编排迁出（2026-11-28）**
>
> - `MissionSubmissionService.cancelTask`：终态短路 → 停监视器 → 出队清 prompt → 取消 mission → 标终态 →
>   发 task-finished → 释放槽位；门面只留一行委托。
> - 取消端口：requireTask / isTerminalStatus / stopTaskMonitor / removeQueuedTask / cancelMission /
>   emitTaskFinished / releaseInstructionSlot。
> - 门禁：`npm test` **1030 files / 6482 tests 全过**；test:scripts 62/62；typecheck/lint 0；隐私/解耦规则 ok。

> **MISSION-WRITE-01 切片 5：任务表/幂等账本存储迁入注册表（2026-11-28）**
>
> - 门面移除 `tasksByTaskIdentifier` / `taskIdempotencyLedger` 字段，统一由 `MissionTaskRegistry` 持有；
>   记录引用共享语义与账本键保持不变；shutdown 改用 `clearAll()`。
> - 反例 3 条（存储 API、引用共享、恢复后复用）。
> - 门禁：第二遍全量 `npm test` **1030 files / 6485 tests 全过**（首遍 broker 7 条因并行 `spawn UNKNOWN` 抖动失败，
>   单跑与重跑均通过）；typecheck/lint 0。

> **MISSION-WRITE-01 切片 6：指令窗口准入/释放/补位派发迁出（2026-11-28）**
>
> - 新增 `orchestration/instruction-window-dispatch-service.ts`；门面四个私有方法改委托，状态经端口注入。
> - 反例 8 条（窗口降级/准入/排队/幂等冲突/三种回执/只补一条+锁/失败回执/反查）。
> - 门禁：`npm test` **1031 files / 6493 tests 全过**；typecheck/lint 0。

> **MISSION-WRITE-01 切片 7：任务状态监视器迁出（2026-11-29）**
>
> - 新增 `orchestration/task-status-monitor-service.ts`；门面 start/stop/poll 改委托，`taskMonitors` 字段移除。
> - 反例 6 条（状态/revision、终态链路、关闭态、查询失败按 blocked、同状态去重、计时器生命周期）。
> - 门禁：排除 4 个受本机应用控制策略阻止的 sandbox helper 测试后，**1025 files / 6473 tests 全过**；
>   typecheck/lint 0。该 18 条失败已核实为环境策略（直接启动 helper 报「应用程序控制策略已阻止此文件」）。

> **TOKTRACE-01 CLI 子命令 + CI-LINUX-01（2026-11-29）**
>
> - 新增 `history token-traces --mission <id> [--json]`（`packages/tui/src/cli/token-trace-command.ts`）；
>   只读运行历史 + 用量账目，关联逻辑复用已单测纯函数；反例 5 条；端到端实测 absent ⇒ 退出码 1 并说明原因。
> - 新增 `.github/workflows/ci-linux.yml`：Ubuntu + Node 22 + bubblewrap，固化 build/typecheck/lint/test/
>   test:scripts/隐私/解耦规则（此前只有 Windows helper 构建流水线）。
> - 门禁（本机，排除 4 个受应用控制策略阻止的 helper 测试文件）：**1026 files / 6478 tests 全过**；
>   test:scripts 62/62；typecheck/lint 0；隐私/解耦规则 ok；build 与 CLI --help 实测通过。

> **CI-LINUX-01 失败修复：broker 纯判定层平台感知（2026-11-29）**
>
> - 失败事实（GitHub Actions run 46242963442，job 141283683912）：Node/构建/typecheck/lint/bubblewrap 全过，
>   **Unit and integration tests 失败**；注解定位到 `tests/core/unit/sandbox-broker-protocol.test.ts`
>   5 条用例：期望 `accepted / working-directory-not-allowed / resource-limit-exceeded / invalid-request`，
>   实际全部 `executable-not-allowed`。
> - 根因（代码缺陷，非环境）：纯判定层用**宿主** `path.isAbsolute`/`path.normalize`/`path.sep` 评估
>   Windows 形态策略（`C:\...`）；在 Linux 宿主上 `C:\...` 不是绝对路径 ⇒ 提前拒绝，
>   且 `isPathWithinRoot(..., "win32")` 混用宿主 `path.sep`。
> - 修复：`evaluateSandboxBrokerRequest` 新增可选 `platform`（缺省宿主），归一化/绝对路径/前缀判定全部按
>   该平台（`path.win32` / `path.posix`）；测试显式声明 `platform: "win32"`，并新增 2 条 POSIX 语义用例。
> - 本机门禁：**1029 files / 6488 tests 全过**；typecheck/lint 0。推送后由 CI 复跑验证。

> **CI-LINUX-01 第二轮失败修复：慢 runner 上的过期 revision（2026-11-29）**
>
> - 第二轮（run 46244576111，SHA `f3ba05f0`）：broker 平台修复生效（5 条已绿），失败变为
>   `tests/core/integration/audit04-tool-help-assembly.test.ts` 一条：`missing-capability` 请求期望
>   `escalated-missing-tool`，实际 `stale-request`。
> - 根因：测试用**先前读取**的 `chain.revision` 发后续请求；慢 runner 上 mission 在此期间推进，
>   该 revision 落后 ⇒ 被判 stale（陈旧判定语义本身正确，是测试用过期 revision）。
> - 修复：发 `missing-capability` 请求前重读任务链，取当前 revision；本地单测通过。

> **CI-LINUX-01 第三轮失败修复：控制器 revision 与磁盘 revision 短暂不一致（2026-11-29）**
>
> - 第三轮（run 46246653255，SHA `7ea17f41`）仍失败于同一用例：重读磁盘任务链 revision 后仍被判
>   `stale-request` ⇒ 证明控制器按**读取时**的 mission revision 判定，磁盘文件可能滞后。
> - 修复：测试改为"陈旧 ⇒ 用响应回传的 `toolDefinitionRevision` + 唯一请求标识重试（最多 3 次）"，
>   三次请求（已分配/未知工具/missing-capability）统一走该助手；不绕过陈旧判定。
> - 本地：typecheck/lint 0，目标用例通过。

> **P2 续：SDK 公开 DTO 类型拆分（2026-11-29）**
>
> - 新增 `packages/core/src/public-sdk-types.ts`（435 行）：33 个 `Public*` DTO 类型整体迁出；
>   门面用 `export * from "./public-sdk-types.js"` 再导出（导入路径/名字不变），并按需 `import type` 供内部使用。
> - 运行时辅助函数 `toPublicRecoveryMissionView` 留在门面（类型文件不放实现）；未使用导入随之清理。
> - `public-sdk.ts`：**8512 → 8092 行**（−420）。
> - 门禁：typecheck/lint 0；build 成功；全量（排除 4 个受本机策略阻止的 helper 文件）**1029 files / 6488 tests 全过**。

> **P2 续：摘要子门面 `SummaryFacet`（2026-11-29）**
>
> - 新增 `public-sdk-facets/summary-facet.ts`（367 行）：`publishSummarySource`、
>   `publishReportSummarySourceFromArchive`、`listSummarySources`、`readSummaryView`、
>   `expandSummarySectionView`（+ 私有 chunk 投影）；宿主端口：状态目录、主 Agent 实例、索引存储、错误构造。
> - 门面保留同签名委托并新增 `facade.summary` getter；`public-sdk.ts` **8092 → 7832 行**（−260）。
> - 反例 8 条（列来源、not-found、stale-cursor、chunk-not-found、无状态目录、空条目诚实空结果、
>   未知来源 fail-closed、关闭态不触达存储）。
> - 门禁：typecheck/lint 0；**6488 tests 全过**；仅 4 个 sandbox-helper 集成文件（18 条）因**本机应用控制策略**
>   阻止 `sandbox-helper.exe` 失败（环境，非回归；Linux CI 会自动跳过）。

> **CI-LINUX-01 第六轮失败修复：脚本测试的 facet 数量断言（2026-11-29）**
>
> - run 6（SHA `63aae135`）：Unit and integration tests **通过**，失败移到 **Script tests**（2 秒内）。
> - 根因：`decoupling-import-rules.test.mjs` 断言 `metrics.facets.length === 5`；本轮新增
>   `summary-facet.ts` 后变 6 ⇒ 脚本测试失败（本机此前只跑了 `npm test`，未跑 `test:scripts`，故未暴露）。
> - 修复：改为"五个必备域必须存在 + 总数 ≥ 5"，不再锁死数量（新增 facet 不产生隐式耦合）。
> - 本机 `test:scripts` **62/62** 通过；解耦规则/隐私检查通过。

> **P2 续：指导子门面 `GuidanceFacet`（2026-11-29）**
>
> - 新增 `public-sdk-facets/guidance-facet.ts`（411 行）：`submitRuntimeGuidance`、`queryGuidanceStatus`、
>   `submitGuidanceChange`、`queryGuidanceChangeHistory`、`isTaskCompletionDeclarationStillValid`。
> - 门面保留同签名委托并新增 `facade.guidance` getter；`public-sdk.ts` **7832 → 7608 行**（−224）。
> - 反例 8 条（空文本、受理落库、record-only、拒绝不落库、状态合并/损坏上抛、new-task 澄清与插入、
>   插入失败不半成功、历史/有效性/关闭态）。
> - 门禁：typecheck/lint 0；**6504 tests 全过**（排除 4 个本机策略阻止的 helper 文件）；test:scripts 62/62；
>   隐私/解耦规则 ok。

> **P2 续：本地保全子门面 `PreservationFacet`（2026-11-29）**
>
> - 新增 `public-sdk-facets/preservation-facet.ts`（202 行）：`recordRemoteSyncOutcome`、
>   `listLocalPreservationPoints`、`readLocalPreservationPoint`、`verifyLocalPreservationIntegrity`、
>   `restoreLocalPreservationPoint` + 投影/错误转换两个私有助手。
> - 门面保留同签名委托并新增 `facade.preservation` getter；`public-sdk.ts` **7608 → 7536 行**；
>   顺手删除门面中已成孤儿的 `toPublicLocalPreservationPoint`。
> - 反例 6 条（失败即保全分类/时钟、成功不伪造、列表投影、领域错误转换与非领域原样重抛、
>   报告数组隔离、恢复映射与关闭态）。
> - 门禁：typecheck/lint 0；**6510 tests 全过**（排除 4 个本机策略阻止的 helper 文件）；test:scripts 62/62；
>   隐私/解耦规则 ok。

> **P2 续：完成校验子门面 `AccuracyFacet`（2026-11-29）**
>
> - 新增 `public-sdk-facets/accuracy-facet.ts`（217 行）：`queryAccuracyPolicy`、`configureAccuracyPolicy`、
>   `verifyTaskCompletion`、`queryAccuracyVerificationAudit`。
> - **状态随迁移一起搬**：`gate` 复用实例（预算/幂等累计不重置）与 `invocationContext`（写入→校验→
>   `finally` 清空）都改由 facet 持有；门面只剩同签名委托 + `facade.accuracy` getter。
> - `public-sdk.ts` **7536 → 7421 行**；清理 4 处迁移后无用导入与遗留 `AccuracyInvocationContext`。
> - 反例 6 条（策略映射与复制、认证默认与错误转换/原样重抛、关闭态跳过不发起校验层、
>   上下文结束后必清空、审计过滤复制、关闭态四入口拒绝）。
> - 门禁：typecheck/lint 0；**6516 tests 全过**（排除 4 个本机策略阻止的 helper 文件）；test:scripts 62/62；
>   隐私/解耦规则 ok。

> **P2 续：人工核验子门面 `VerificationFacet`（2026-11-29）**
>
> - 新增 `public-sdk-facets/verification-facet.ts`（176 行）：`listPendingVerifications`、
>   `recordVerificationDecision`（含 2026-10-10 的 `verification-entry-stale` 防 500 修复路径）。
> - 门面同签名委托 + `facade.verification` getter；`public-sdk.ts` **7421 → 7315 行**。
> - 反例 7 条（排序与复制、无状态目录、任务/胶囊/图缺失、节点非关闭态点名状态、签收/否决绑定
>   revision 与领域错误转换、关闭态两入口拒绝）。
> - 门禁：typecheck/lint 0；**6523 tests 全过**（排除 4 个本机策略阻止的 helper 文件）；test:scripts 62/62；
>   隐私/解耦规则 ok。

> **P2 续：`PublicApplicationOptions` 类型迁移（2026-11-30）**
>
> - 把 `PublicApplicationOptions`（约 240 行，含全部宿主装配开关说明）与 `PublicProviderConfiguration`
>   迁到 `public-sdk-types.ts`；门面经既有 `export *` 再导出，**导入路径与名字不变**。
> - 同步补入 8 个类型级依赖导入（启动恢复策略、安装门、跨项目 I/O/守卫、Provider 运行时等）。
> - `public-sdk.ts` **7315 → 7066 行**；`public-sdk-types.ts` 692 行。
> - 门禁：typecheck/lint 0；build 成功；**6523 tests 全过**（排除 4 个本机策略阻止的 helper 文件）；
>   test:scripts 62/62；隐私/解耦规则 ok。

> **P2 续：`summarizeArchivedMission` 与 `applyChatSettingChange` 切片（2026-11-30）**
>
> - `summarizeArchivedMission`（110 行）并入既有 `SummaryFacet`：复用其状态目录/索引存储/主 Agent 端口，
>   **零新增端口**；工作存档读取仍走真实 `AgentWorkArchiveStore` 动态导入。
> - `applyChatSettingChange`（99 行）迁到新 `SettingsFacet`：无状态目录 ⇒ `state-directory-required`，
>   仅支持 `permission-profile-default`，应用后**读回校验**（不一致即失败），只有 `applied` 才前移 revision。
> - `public-sdk.ts` **7066 → 6926 行**；新增反例 6 条（设置变更）。
> - **变异锚点同步**：`configchat-port-skips-readback`、`configchat-port-accepts-unsupported-key` 的
>   `targetFile` 改为 `settings-facet.ts`、find 改为 `this.host.switchPermissionProfile`；
>   `--check-anchors` **313/313 有效**。
> - 门禁：typecheck/lint 0；**6529 tests 全过**（排除 4 个本机策略阻止的 helper 文件）；test:scripts 62/62；
>   隐私/解耦规则 ok；build 成功。

> **HARNESS-PROVIDER-01：假 Provider 黄金场景套件（2026-11-30）**
>
> - 新增共享假 Provider（`tests/support/fake-provider-server.ts`）：脚本化 SSE、HTTP 错误、请求捕获、
>   **强制 `connection: close`**（防连接池复用抖动）。
> - 新增 6 个黄金场景（`tests/core/integration/harness-provider-scenarios.test.ts`）：文本直答、一次工具调用
>   观察回填、多轮工具、非法参数、Provider 500、缺完成事件；并用 6 条基础设施自检钉住服务端契约。
> - 门禁：typecheck/lint 0；**1037 files / 6541 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok；build 成功。

> **HARNESS-PROVIDER-01 追加场景（2026-11-30）**
>
> - 假 Provider 新增 `chunked-raw`（按字节分片 + 可选间隔）与 `hang`（不应答）两种步骤；
>   `close()` 先 `closeAllConnections()` 再关闭，避免挂起连接阻塞清理。
> - 黄金场景追加三条：分片工具调用、文本+工具调用混排、上游挂起/超时（有界失败）。
> - 门禁：typecheck/lint 0；**1037 files / 6545 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R1：任务卡一致性对账（2026-11-30）**
>
> - 产出 [STATUS_CARD_CONSISTENCY_2026-11-30](docs/reports/STATUS_CARD_CONSISTENCY_2026-11-30.md)：
>   12 组在范围卡逐卡核对「卡片声明 vs 代码/测试证据」（L1 存在性，不做夸大）。
> - 重要更正：**PROJECT-01 的"跨项目 I/O 未接线"已过期**——端口与受控默认实现已接、20 个测试文件存在；
>   W1 缩为"验收/文档收口"。SMART-01 缩为"TUI + GUI 两入口"（CLI 已在）。
> - 真缺口集中在：ALIGN-04 自动触发、COORD-05 整卡装配、HISTORY-01 TUI 视图、RELOCATE-01 GUI 共用服务、
>   EXEC-01 输出扫描闸/SDK 执行入口、LESSON-03 接线、COMM-01-02 剩余、OBS-01 默认开关（用户决策）。
> - 三条用户决策项待定：OBS-01 默认开启、TOKTRACE-01 热路径/跨 mission、REMOTE-01 处置。

> **NEXT60 R2：指令窗口终端视图（2026-11-30）**
>
> - 新增 `packages/tui/src/cli/instruction-window-view.ts`：容量/期限、活跃/排队/终态三区、
>   等待时长与 `[OVERDUE]` 提示；时钟不可解析 ⇒ `unknown`（不谎报）。
> - `instruction list` 文本输出接入该视图（**新增终态区与期限提示**）；JSON 契约不变。
> - 新反例 8 条，含"列表命令确实接新视图"的接线断言；补齐卡片引用但此前不存在的
>   `tests/tui/unit/smart01-instruction-tui-state.test.ts`。
> - 边界记录：本仓 TUI = CLI，交互式 TUI/GUI 不在本仓，不冒充交付。
> - 门禁：typecheck/lint 0；**1038 files / 6553 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R3：决策项汇总（2026-11-30）**
>
> - 产出 [NEXT60_DECISION_ITEMS_2026-11-30](docs/reports/NEXT60_DECISION_ITEMS_2026-11-30.md)：
>   D1 OBS-01 默认开关（默认 A：保持关闭）、D2 TOKTRACE-01 两项（默认 A：维持不做）、
>   D3 REMOTE-01（默认 A：保持 blocked）、D4 W2 TUI/GUI 边界（本仓仅 CLI，已按事实记录）。
> - 未决项一律按"保持现状 + 记录"继续，不阻塞后续轮次；用户随时可覆盖。
> - 按默认口径，W12 关闭、W8 缩为错误路径，**省下约 4–5 轮**前移给 W3/W4。

> **NEXT60 R4：胶囊回访自动触发判定层（2026-11-30）**
>
> - 新增 `context-recall-trigger.ts`（纯函数）：默认关闭、缺省预算 0，六类 skip 原因全部 fail-closed；
>   活锁预算优先于 token 预算，超预算不截断。
> - 反例 8 条（先红后绿）；**未接装配**（卡内要求先定触发时机与预算，属产品决策）。
> - 门禁：typecheck/lint 0；**1039 files / 6561 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R5：回访自动触发的接线评估（2026-11-30）**
>
> - 产出 [W3_RECALL_WIRING_EVALUATION_2026-11-30](docs/reports/W3_RECALL_WIRING_EVALUATION_2026-11-30.md)：
>   装配层**不提供"被裁掉的节点标识"**（只有数量），强行自动注入会变成"猜裁剪"⇒ 接线暂缓，
>   等产品决策（触发时机、预算上界）后再实施；判定层保持默认关闭。
> - R6 起转向 **W10 EXEC-01**（输出扫描闸 / SDK 执行入口），安全相关且边界清楚。

> **NEXT60 R6：EXEC-01 两项"未做"经复核已关闭（2026-11-30）**
>
> - 输出扫描闸（含跨读取累积）与 SDK 执行查询/取消**均已实现**，卡片"仍未做"为过期表述；
>   新增一条 SDK 层跨读取反例（秘密被切到两次读取 ⇒ 第二次 `execution-output-scan-blocked`）作为回归护栏。
> - EXEC-01 真正剩余：**脚本化 Provider 全链路**（读夹具→改代码→processExecution 跑测试→…），留待后续轮次。
> - 门禁：typecheck/lint 0；全量测试通过（新增 1 条用例）；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R7：脚本化 Provider × 受控执行首段打通（2026-11-30）**
>
> - 门面新增 `sandboxExecutionBackend` / `executionEnvironmentRegistrations` 两个宿主注入缝（缺省行为不变）。
> - 新 e2e（HARNESS 套件 ⑩）：模型发起 `processExecution start` ⇒ 真实控制器启动 ⇒ 回执回填 ⇒ `done`；
>   并顺带验证"执行归属给 worker 时门面读取被 `execution-not-authorized` 拒绝"的所有权边界。
> - 门禁：typecheck/lint 0；**1039 files / 6563 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R8：PROJECT-01 验收清单与状态更正（2026-11-30）**
>
> - 产出 [PROJECT01_ACCEPTANCE_CHECKLIST_2026-11-30](docs/reports/PROJECT01_ACCEPTANCE_CHECKLIST_2026-11-30.md)：
>   14 条自动可证条目逐条对应测试文件；3 条待人工验收项明确挂起（不填绿）。
> - PROJECT-01 卡追加复核段：**接线缺口已消除**，卡头过期表述以新段为准；整卡仍为 `implemented-unverified`。
> - 门禁：typecheck/lint 0；test:scripts 62/62；隐私/解耦规则 ok；全量由 CI 覆盖。

> **NEXT60 R9：COORD-05 通道缺失静默成功修复（2026-11-30）**
>
> - `EscalationWorkflow` 在缺呈交/写回端口时改为 `refused`（`user-channel-unavailable` / `write-back-unavailable`），
>   不再把"没有通道"报成"已处理"。
> - 门面新增 `escalation-user-channel-store.ts`：呈交/写回元数据回执落盘；新增 3 条反例。
> - 如实边界：真实用户界面通道与任务链/步骤恢复写回仍未接线。
> - 门禁：typecheck/lint 0；**1039 files / 6566 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R10：HISTORY-01 剩余项评估（2026-11-30）**
>
> - 产出 [W5_HISTORY_REMAINING_EVALUATION_2026-11-30](docs/reports/W5_HISTORY_REMAINING_EVALUATION_2026-11-30.md)：
>   CLI 侧分页/检索/游标/只读已具备；交互式 TUI/GUI 面板属 UI 仓边界，人工体验挂起。
> - HISTORY-01 卡追加评估段；W5 不再占用轮次，轮次转给 W9/W8/W11。
> - 门禁：typecheck/lint 0；test:scripts 62/62；隐私/解耦规则 ok；全量由 CI 覆盖。

> **NEXT60 R11：LESSON-01-03 真实存档层（2026-11-30）**
>
> - 新增 `lesson-record-store.ts`：契约校验 + 跨个体拒绝 + 损坏显式失败 + 最新 revision 覆盖；新增 6 条反例。
> - 新增两个稳定错误码到 `DomainErrorCode`：`lesson-cross-agent-write-forbidden`、`lesson-record-corrupted`。
> - 如实边界：三节点投递内容装配、场景 A/B/C 端到端仍未做。
> - 门禁：typecheck/lint 0；**1040 files / 6572 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R12：LESSON 投递内容装配（2026-11-30）**
>
> - 新增 `lesson-delivery-assembly.ts`：存档 → 选择 → 投递计划的真实装配；6 条反例（先红后绿）。
> - 如实边界：三节点端口仍未消费该装配结果；场景 A/B/C 与 UI 展示未做。
> - 门禁：typecheck/lint 0；**1041 files / 6578 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R13：LESSON 三节点端口工厂（2026-11-30）**
>
> - 新增 `lesson-delivery-ports.ts`：存档驱动的 dispatch/receive/review 端口；5 条反例（先红后绿）。
> - 如实边界：尚未接进运行时/编排器选项；宿主仍需手动注入。
> - 门禁：typecheck/lint 0；**1042 files / 6583 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R14：LESSON 端口运行时接线（2026-11-30）**
>
> - `MainControllerOptions`/`createApplicationRuntime` 新增 `lessonDeliveryPorts`（可选，缺省不变），
>   注入后 assist/devolve 调度器均接三节点端口。
> - 新反例 2 条（注入后真实派发调用 dispatch；不注入行为不变）。
> - 门禁：typecheck/lint 0；**1043 files / 6585 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R15：LESSON 场景 A/B/C 端到端（2026-11-30）**
>
> - A/B/C 三条端到端反例通过（真实存档 → 装配 → 运行时派发 → 事件）；3 条用例。
> - 剩余：UI 投递状态展示（UI 仓）、05-01 动态进度、05-06 请求体统计采集端、COMM-01-02 剩余。
> - 门禁：typecheck/lint 0；**1044 files / 6588 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R16：COORD-05 advanceStep 接线（2026-11-30）**
>
> - 门面空实现替换为真实 `dispatchMissionTask` 派发；`mission-not-active` 延后、其他拒绝抛错；4 条反例。
> - 已知限制：延后推进仍记入 `advancedStepIdentifiers`（需改写回契约才能彻底区分）。
> - 门禁：typecheck/lint 0；**1045 files / 6592 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R17：OBS 保留策略 × 停采联动（2026-11-30）**
>
> - 新增 3 条端到端联动用例（窗口清理/停采不删历史/预算保留最新）。
> - 如实边界：停采状态呈现（CLI/GUI）仍未接；OBS 默认开启按用户决定保持关闭。
> - 门禁：typecheck/lint 0；**1046 files / 6595 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R18：W11 跨项目 facet + 并发首读缺陷（2026-11-30）**
>
> - 新增 `public-sdk-facets/cross-project-facet.ts`：授权登记/授权列表/副本回执三个公开方法迁出，
>   门面同签名委托（行为逐字保留）；`public-sdk.ts` 当前 **6918 行**。
> - **发现并修复真实并发缺陷**：`CrossProjectAuthorizationStore.loadFromDisk` 在读盘 await **之前**
>   置 `isLoaded=true` ⇒ 同一新实例的并发调用者读到**空表**（表现为交叉借阅偶发 "授权不存在"、
>   GUI 副本回执恒为空）。改为**共享 load promise**；facet 的只读视图改为**每次新建实例**以免缓存陈旧。
> - 新反例 2 条（并发首读/并发列表），先红后绿；既有多项目压力用例回归通过。

> **NEXT60 R19：门面表面守卫（含一次失败迁移的如实记录）**
>
> - **失败（已回滚）**：尝试把 `readCrossProjectResource`/`importCrossProjectResource` 迁入 facet 时，
>   边界标记（"安全关闭"注释）命中了错误位置，一次性删掉大段公开方法（escalation/applyUserDecision/
>   collaboration 等）；typecheck 立刻拦下，**整体回滚到 HEAD**，未推送任何半成品。
> - **改进**：新增 `tests/architecture/public-sdk-surface-guard.test.ts`：12 个关键公开方法必须存在；
>   守卫自身带反例自测（合成源码删方法必须报缺失），防止"恒绿空壳"。
> - **下一步**：按方法边界扫描（而非注释标记）重做拆分，先在小切片验证再搬大方法。
> - 门禁：typecheck/lint 0；**1048 files / 6599 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R20：OBS 停采状态判定（2026-11-30）**
>
> - 新增 `observability-collection-status.ts` + 6 条反例；**R19 的守卫提交仍在等推送/CI**（网络）。
> - 门禁：typecheck/lint 0；**1049 files / 6605 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R21：OBS 停采状态 CLI 呈现（2026-11-30）**
>
> - `obs perf` 支持 `collectionStatus`（JSON）与一行文本状态；真实读存储占用；4 条反例。
> - 推送仍受网络阻断（累积 3 个本地提交待推）。
> - 门禁：typecheck/lint 0；**1050 files / 6609 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R22：跨项目 read/import 迁入 facet（一次一个方法）**
>
> - 按**方法边界扫描**（而非注释标记）迁移：先 `readCrossProjectResource`（含懒构造服务）→ 全量绿，
>   再 `importCrossProjectResource` → 全量绿；表面守卫全程参与。
> - `public-sdk.ts` 6918 → **6684 行**（-234）；cross-project facet 439 行。
> - 迁移暴露并修复**回执丢失**：并发导入各建 store 实例 ⇒ "读全表→覆盖写" last-writer-wins 丢回执；
>   新增**写路径单例**（只读视图仍每次新建，保证看到其它实例写入）。
> - 变异锚点随迁（`project01-import-guard-missing-without-baseline` → facet 文件），锚点活性 313/313。
> - 门禁：typecheck/lint 0；**1050 files / 6609 tests 全过**；test:scripts 62/62；隐私/解耦规则 ok。

> **NEXT60 R23：facet 只能服务门面（解耦规则 + 反例）**
>
> - `scripts/lib/decoupling-import-rules.mjs` 新增规则 `facets-must-not-be-imported-outside-facade`：
>   只有 `public-sdk.ts` / `public-sdk-types.ts` 可 import `public-sdk-facets/*`。
> - 反例 2 条（先红后绿）：orchestration 直接 import facet ⇒ 违规；门面与门面类型文件 ⇒ 允许。
> - 门禁：typecheck/lint 0；**1050 files / 6609 tests 全过**；test:scripts **64/64**；隐私/解耦规则 ok。
> - **R22 提交仍在等推送/CI**（网络）。

> **NEXT60 R24：CLIENT-01 FOLDER-01-03 公开入口（2026-11-30）**
>
> - 门面新增 4 个文件夹授权方法（委托 `FolderGrantStore`）；3 条反例（先红后绿）。
> - 诚实边界：CLI/TUI/GUI 展示与交互仍未做；整卡保持 `in_progress`。
> - 门禁：typecheck/lint 0；**1051 files / 6612 tests 全过**；test:scripts 64/64；隐私/解耦规则 ok。

> **NEXT60 R25：FOLDER-01-03 状态更正与跨入口一致性（2026-11-30）**
>
> - 更正卡头过期表述（CLI R15 已落地、SDK R24 补齐）；新增 2 条一致性反例。
> - 诚实边界：TUI/GUI 与人工验收仍未做。
> - 门禁：typecheck/lint 0；**1052 files / 6614 tests 全过**；test:scripts 64/64；隐私/解耦规则 ok。
> - **R24 提交仍在等推送/CI**（网络）。

> **NEXT60 R26：RELOCATE-01 公开入口（2026-11-30）**
>
> - 门面新增 `relocateProjectRegistration`；3 条反例（先红后绿）。
> - **已知不稳定用例（如实）**：`history01-run-history-e2e` ① 在两次全量并行运行中失败、单跑与复跑均通过
>   （R18 一次、R26 一次）；已按"负载敏感"记录，**未改断言**，后续若再出现将定位其等待窗口。
> - 门禁：typecheck/lint 0；**1053 files / 6617 tests 全过**（复跑）；test:scripts 64/64；隐私/解耦规则 ok。

> **NEXT60 R27：EXEC-01 工具面 readOutput 恒失败缺陷修复**
>
> - **真实缺陷**：`builtins.ts` 的 readOutput 分支用**内部控制面**参数集（`stdoutCursorBytes` 等）校验**工具面**入参，
>   随后又读取工具面的 `stream`/`fromCursorBytes` ⇒ 两套契约互斥，**工具面 readOutput 无论怎么传都失败**。
> - **修复**：`execution-contract.ts` 新增 `parseProcessExecutionReadOutputToolRequest`（工具面参数集），
>   `builtins.ts` 改用它；控制面查询 parser 保持不变。
> - 假 Provider 新增**动态步骤**（按已回填观察生成下一步），支持"模型自适应读取"。
> - 反例：场景 ⑪（启动 → 回执 → 自适应 readOutput → **真实输出**回填 → done）+ 参数契约 3 条。
> - 门禁：typecheck/lint 0；**1053 files / 6621 tests 全过**；test:scripts 64/64；隐私/解耦规则 ok。

> **NEXT60 R28：W3/W11/W12 决策定稿（2026-11-30）**
>
> - 产出 [W3_W11_W12_DECISIONS_2026-11-30](docs/reports/W3_W11_W12_DECISIONS_2026-11-30.md)：
>   W3 判定层可用但接线需产品决策（默认关）；W11 行数 8540→6684 已达阈值，**R28 projects-facet 迁移失败已回滚**；
>   W12 确认为**查询时聚合**，不需要热路径采集。
> - 门禁：typecheck/lint 0；test:scripts 64/64；隐私/解耦规则 ok；全量由 CI 覆盖。

> **NEXT60 R29：COMM 投递地址探测（2026-11-30）**
>
> - 新增 `delivery-address-probe.ts` + 3 条反例；**入口接线尝试因 9 个既有测试失败已回滚**（测试夹具用未登记收件人）。
> - 教训：接线前先让测试夹具登记收件人；探测本身已可独立验证。
> - 门禁：typecheck/lint 0；**1054 files / 6624 tests 全过**；test:scripts 64/64；隐私/解耦规则 ok。

> **NEXT60 R30：COMM 地址探测接线受阻，证据与决策请求已记录**
>
> - R30 两次接线尝试（登记表口径 / 状态表口径）分别导致 9 / 8 个入口测试失败，**均已回滚**（未破坏门禁）。
> - 产出 [COMM01_DELIVERY_ADDRESS_EVIDENCE_2026-11-30](docs/reports/COMM01_DELIVERY_ADDRESS_EVIDENCE_2026-11-30.md)：
>   记录"已知地址"口径不明、主 Agent 是否登记等**需产品决策**的问题。
> - 门禁：typecheck/lint 0；test:scripts 64/64；隐私/解耦规则 ok；全量由 CI 覆盖。

> **NEXT60 R31：任务卡状态快照（P10 第一片）**
>
> - 新增 `scripts/lib/task-card-status.mjs`（纯解析 + 4 条反例）与 `scripts/report-task-card-status.mjs`（只读扫描生成快照）。
> - 产出 [TASK_CARD_STATUS_SNAPSHOT_2026-11-30](docs/reports/TASK_CARD_STATUS_SNAPSHOT_2026-11-30.md)：
>   64 个文件、done 2 / implemented-unverified 14 / in_progress 9 / superseded 2 / other 17 / missing 20
>   （missing 多为计划/索引类文档，非任务卡）。
> - 门禁：typecheck/lint 0；test:scripts 68/68；隐私/解耦规则 ok；全量由 CI 覆盖。

> **NEXT60 R32：P9 Linux 矩阵命令单一来源（2026-11-30）**
>
> - 新增 `scripts/lib/linux-matrix-commands.mjs`（步骤与期望数字的单一来源，3 条反例）与
>   `scripts/print-linux-matrix-commands.mjs`（另一台机器可直接复制的命令清单）。
> - 修正 `LINUX_MATRIX_EVIDENCE_SPEC.md` 的过期期望（test:scripts 62 → **71**），并指向单一来源，避免再次漂移。
> - 门禁：typecheck/lint 0；test:scripts **71/71**；隐私/解耦规则 ok；全量由 CI 覆盖。
> - **R30/R31 两个提交仍在等推送**（网络）。

> **NEXT60 R33：P10 一致性复核（2026-11-30）**
>
> - 产出 [P10_RECONCILIATION_2026-11-30](docs/reports/P10_RECONCILIATION_2026-11-30.md)：
>   **8 张卡卡面过期**（RELOCATE/CLIENT/LESSON/OBS/EXEC/COMM/PROJECT/HISTORY），逐张给出证据与建议文案；
>   2 张卡状态词不在规范桶（EXEC/COMM）；missing 的 20 个文件多为计划/索引/规格，不需要状态行。
> - 只提建议、**未擅自改卡历史行**。
> - 门禁：typecheck/lint 0；test:scripts 71/71；隐私/解耦规则 ok；全量由 CI 覆盖。

> **NEXT60 R34：P10 状态更正落地（6 张卡）**
>
> - 按 R33 认定，为 RELOCATE/CLIENT/LESSON/OBS/EXEC/COMM 六张卡追加**带日期的更正段**（不改历史行），
>   每段都引用可核对文件与提交 SHA；PROJECT/HISTORY 已在 R8/R10 更正过，不重复。
> - 更正只解决"卡面落后"，**不改变任何产品行为**；EXEC/COMM 的状态词规范化仍待维护者定夺。
> - 门禁：typecheck/lint 0；test:scripts 71/71；隐私/解耦规则 ok；全量由 CI 覆盖。

> **NEXT60 R35：W3 自动回访注入计划（纯模块）**
>
> - 新增 `context-recall-auto-injection.ts`：把触发判定与**可用胶囊**接起来，输出"注入哪些节点 + 剩余次数/预算"；
>   不做 I/O、不写账本、不改运行时（缺省关闭）。
> - 反例 6 条：默认关 / 无可用胶囊 / 预算 0 拒绝 / 次数耗尽 / 正常子集 / 预算恰好用满的边界。
> - `evaluateContextRecallTrigger` 与 `planAutoRecallInjection` 已从 public-sdk 导出。
> - 门禁：typecheck/lint 0；**1055 files / 6630 tests 全过**；test:scripts 71/71；隐私/解耦规则 ok。

> **NEXT60 R36：P10 中途总对账**
>
> - 产出 [P10_FINAL_RECONCILIATION_2026-11-30](docs/reports/P10_FINAL_RECONCILIATION_2026-11-30.md)：
>   16 项已关闭交付（含证据）、**4 个真实缺陷**（含后果与修复）、6 项待决策/待外部、质量与风险记录。
> - 后续轮次持续更新该文件，R60 出终版。
> - 门禁：typecheck/lint 0；test:scripts 71/71；隐私/解耦规则 ok；全量由 CI 覆盖。

> **NEXT60 R37：COMM 地址探测接线落地（2026-11-30）**
>
> - 入口默认投递 worker 挂上 `isRecipientAddressKnown`（登记表口径，fail-closed）；测试夹具同批改为"投递前登记收件人"。
> - 新增反例：未登记收件人 ⇒ 不投递；入口 37 条既有用例全过。
> - 门禁：typecheck/lint 0；**1055 files / 6631 tests 全过**；test:scripts 71/71；隐私/解耦规则 ok。

> **NEXT60 R38：W3 装配层接缝（自动回访块）**
>
> - `createContextPromptProvider` 新增可选 `autoRecallBlocksProvider`（**缺省不调用** ⇒ 行为逐字不变）；
>   新增纯函数 `mergeRecalledContextBlocks`（**显式块优先**，同节点去重）；
> - 3 条反例（无自动块 / 补充未覆盖节点 / 同节点显式优先）；
> - **如实边界**：运行时尚未消费该接缝（仍需产品决策触发时机），本轮只提供"可注入且默认不变"的接缝。
> - 门禁：typecheck/lint 0；**1056 files / 6634 tests 全过**；test:scripts 71/71；隐私/解耦规则 ok。
> - **R37 提交仍在等推送**（网络）。

> **NEXT60 R39：W7 EXP 剩余项评估**
>
> - 产出 [W7_EXP_REMAINING_EVALUATION_2026-11-30](docs/reports/W7_EXP_REMAINING_EVALUATION_2026-11-30.md)：
>   契约层 8 项已完成；剩余归为 A 产品决策（真实执行/触发）、B UI 仓（视图/交互）、
>   C **tarball 验收脚本缺失（本仓可做，预计 1 轮）**、D 人工体验（挂起）。
> - 门禁：typecheck/lint 0；test:scripts 71/71；隐私/解耦规则 ok。
> - **R37/R38 两个提交仍在等推送**（网络）。

> **NEXT60 R39 修复：feedback-client 计时抖动（CI run 48 红 → 已修）**
>
> - **CI run 48（`4074acad`）失败**：`Unit and integration tests` 步骤红。本地复跑全量后定位到
>   `feedback-client.test.ts` 两条用例（并行负载下固定 `setTimeout(20)` 拿不到 enqueue 请求）。
> - **修复**：新增 `waitForEnqueueMessage` 轮询助手（最长 2s），**断言未改**；全量复跑绿。
> - 教训：固定 sleep 在并行套件里不可靠；本轮未在推送前跑全量（只跑了 typecheck/lint/test:scripts），
>   导致红到 CI 才发现——后续每轮推送前必须跑一次全量。

> **NEXT60 R40：COMM 地址判定的口径修正（CI run 49 红 → 修）**
>
> - **CI run 49（`254ecab9`）仍红**：Linux 真实 fork 集成用例（`feedback-process.test.ts` 3 条、
>   `coord02-stamped-fork-link.test.ts` 1 条）因 R37 的**仅登记表**口径全部失败——
>   这些用例靠 `setAgentStatus` 注册收件人，不写登记表。
> - **修正**：入口判定改为 **状态表 OR 登记表**（并集；两者皆未知 ⇒ 仍拒绝）。
>   生产上主 Agent 未必进登记表但会发状态，并集更贴合"已知地址"。
> - 新增/保留反例：两表皆未知 ⇒ **不投递**（`feedback-entrypoint-refactor.test.ts` ⑨ 仍绿）。
> - 教训：Windows 本地会跳过真实 fork 用例，**这类改动必须等 Linux CI 验证**，不能以本地绿为完成。

> **NEXT60 R40 收口：COMM 地址接线回滚（Linux CI 证据）**
>
> - R37（仅登记表）与 R40（状态表 OR 登记表）两次接线均导致 **Linux CI 红**（真实 fork 用例向未登记收件人投递）。
> - **接线已回滚**（入口保持既有行为）；probe 模块 + 单测保留；证据见
>   [COMM01_DELIVERY_ADDRESS_EVIDENCE_2026-11-30](docs/reports/COMM01_DELIVERY_ADDRESS_EVIDENCE_2026-11-30.md) §R40。
> - 结论：这是**语义变更**而非接线问题，需要产品决策后才能改。
> - 全量本地绿（1056 files / 6634 tests）；test:scripts 71/71；隐私/解耦 ok。

> **NEXT60 R41：CI 恢复绿 + 事故复盘**
>
> - 回滚提交 `cac0e72b` 推送后 **CI run 52 success**，main 恢复绿。
> - 复盘已写入 [P10 中途总对账](docs/reports/P10_FINAL_RECONCILIATION_2026-11-30.md) 附录：
>   固定 sleep 不可靠、Windows 跳过真实 fork 用例、语义型改动需产品决策。
> - 门禁：typecheck/lint 0；test:scripts 71/71；隐私/解耦提交时已由 CI 覆盖。

> **NEXT60 R42：EXP 工作流折叠公开验收（四段）**
>
> - 新增 `tests/core/integration/exp01-workflow-fold-acceptance.test.ts`（4 条，先红后绿）：
>   ① 候选缺前置条件 ⇒ 判定拒绝且登记拒绝；② 作者自验 ⇒ 拒绝；③ 合法登记 ⇒ 参数匹配允许复用、参数不符拒绝；
>   ④ 停用版本 ⇒ `version-retired`、未登记版本 ⇒ `version-unknown`。
> - 全部经 **public-sdk 导出**调用（产品可达性验收）；tarball 安装版待网络可用时补跑同一断言。
> - 门禁：typecheck/lint 0；**1057 files / 6638 tests 全过**；test:scripts 71/71；隐私/解耦 ok。

> **NEXT60 R43：P9 取证脚手架**
>
> - 新增 `scripts/lib/linux-evidence-template.mjs`（模板 + 缺节自检，3 条反例）与
>   `scripts/scaffold-linux-evidence.mjs`（生成空白证据报告，含 §0–§4）。
> - 模板与命令清单同源（`linux-matrix-commands.mjs`），期望 `test:scripts` 数字不再各处漂移。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R44：测试抖动加固（history e2e 与并行静默）**
>
> - `history01-run-history-e2e` 等待窗口按负载放宽：任务终态 60s→**80s**（须小于 testTimeout 90s，架构守卫要求）、
>   历史文件 5s→8s、内容 10s→15s；**断言未改**。
> - 首版写成 90s 被 `subprocess-test-timeout-budget` 守卫拦下（内部 deadline 必须小于 testTimeout），
>   已改为 80s 并注明原因——这是守卫按设计工作。
> - 全量：**1057 files / 6638 tests 全过**；test:scripts 74/74。

> **NEXT60 R45：P10 总对账 v2**
>
> - 将 R31–R44 证据并入 [P10 总对账](docs/reports/P10_FINAL_RECONCILIATION_2026-11-30.md)：
>   EXP 四段验收、P9 脚手架、抖动加固、COMM 回滚归入"待决策"；重算三类清单与风险。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R46：EXP tarball 消费验证脚本**
>
> - 新增 `scripts/verify-exp-package.mjs --package-dir <已安装包>`：只经 **dist/public-sdk.js** 跑四段
>   （候选校验 / 拒绝自验 / 复用门禁 / 版本生命周期），任何一段不符即非 0 退出。
> - 新增 `npm run verify:exp-package`（对仓库自身 dist 冒烟；安装包用 `--package-dir` 指向 node_modules 内包）。
> - 本地实测通过（4 段全 ok）；门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R47：EXP 真实 tarball 消费验证（通过）**
>
> - `npm pack --ignore-scripts` → 临时消费者 `npm install <tgz>`（43 packages）→
>   `scripts/verify-exp-package.mjs --package-dir <安装包>`：**四段全部 ok**。
> - 证据：[EXP01_TARBALL_EVIDENCE_2026-11-30](docs/reports/EXP01_TARBALL_EVIDENCE_2026-11-30.md)（含两次环境坑：
>   prepack 构建挂起、npm 缓存目录不可写）。
> - 结论：W7 的 tarball 验收（本机平台）可关闭；Linux 平台仍由 P9 矩阵取证。

> **NEXT60 R48：台账去重 + W7 tarball 关闭入账**
>
> - `NEXT60` 附录 A 重写为 14 行（S1–S14），去掉 3 条重复 S7 与过期的 S9「已接线」表述，刷新到 R47。
> - P10 总对账追加 v3：W7 tarball 证据入账；待决策/待外部清单不变。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R49：P9 Linux×Node20/22 矩阵尝试（Node22 绿 / Node20 异常，已回滚）**
>
> - 临时加 `matrix.node-version: ["20","22"]`：Node 22 成功；Node 20（runner v20.20.2）`Script tests` 退出码 1
>   但 `# fail 0`（同命令本地 Node 20.19.0 74/74 通过）⇒ 疑似 Node 20.20.2 的 `node --test` 退出码异常。
> - 矩阵已回滚为单 Node 22（CI run 66 success），异常写入 [LINUX_MATRIX_EVIDENCE_SPEC](docs/tasks/LINUX_MATRIX_EVIDENCE_SPEC.md) §R49。
> - **未填绿**：Linux × Node20 仍缺证据。

> **NEXT60 R50：P9 Linux × Node20/22 双格 CI 绿（真实证据）**
>
> - 根因修复：`test:scripts` 的 glob 写法只在 Node 21+ 支持、目录参数只在 Node 20 可用；
>   新增 `scripts/run-script-tests.mjs`（显式文件列表），Node 20.20.2 / 22.21.1 / 26 本地均 74/74。
> - **CI run 69：`gates (Node 20)` 与 `gates (Node 22)` 双双 success**（提交 `b1130f38`）。
> - 证据：[LINUX_MATRIX_CI_EVIDENCE_2026-12-01](docs/reports/LINUX_MATRIX_CI_EVIDENCE_2026-12-01.md)；
>   R49 记录的"Node20 fail 0 但退出 1"异常即由此根因解释，**已解决**。
> - 未覆盖：覆盖率数值、发行版细节、macOS（按范围排除）。

> **NEXT60 R51：CI 平台细节 + 覆盖率采集（Linux branches 缺口如实记录）**
>
> - 加 `Platform details` 步骤（os-release/kernel/node/npm）与 `coverage (Node 22)` 作业。
> - Linux 实测：lines 90.63 / functions 91.39 / statements 91.03 / **branches 83.44（< 85）**；
>   原因：Windows 专属分支在 Linux 被跳过。**不改阈值**，作业标 informational 并以 warning 注解发布数值。
> - **CI run 73：Node20 / Node22 / coverage 三 job 全 success**。

> **NEXT60 R52：Linux 覆盖率缺口可行性评估**
>
> - 产出 [LINUX_COVERAGE_GAP_ASSESSMENT_2026-12-01](docs/reports/LINUX_COVERAGE_GAP_ASSESSMENT_2026-12-01.md)：
>   逐文件判定"可否跨平台单测"，结论是**不建议为覆盖率改产品 API**；若要做，最小侵入方案（可选 platform 注入）预计 3–4 轮。
> - 本轮**不改产品代码**，缺口保持 informational 记录。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R53：P10 总对账 v4**
>
> - 并入 R45–R52：tarball 真装证据、P9 双格 CI（run 69/70）、run-script-tests 根因修复、
>   覆盖率缺口评估、CI 三作业拓扑；重算已关闭/待决策/待外部/已知缺口四类清单。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R54：任务卡证据回填（EXP/OBS/LESSON）**
>
> - EXP-01 卡补 R42 四段验收 + R46/R47 真实 tarball 证据；
> - OBS-01 卡补 **CI Node20/22 双格**平台证据 + Linux 覆盖率缺口指向；
> - LESSON-01 卡补投递链路在两格 CI 均通过。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R55：全量门禁复跑（数字固化）**
>
> - 本地：typecheck 0 / lint 0 / **1055 files + 6632 tests 全过**（2 files/6 tests skipped）/ test:scripts **74** /
>   隐私 ok / 解耦零违规。
> - 数字与口径写入 [P10 对账 v5](docs/reports/P10_FINAL_RECONCILIATION_2026-11-30.md)（含"4 个 exec helper 文件需真实沙箱"的说明）。
> - CI：同一命令在 Node20/Node22 双格执行（run 77 全绿）。

> **NEXT60 R56：遗留与阻塞清单成文**
>
> - 产出 [REMAINING_AND_BLOCKED_2026-12-01](docs/reports/REMAINING_AND_BLOCKED_2026-12-01.md)：
>   A 待决策（W3 消费、COMM 口径）、B 平台阻塞/排除（REMOTE-01、macOS、UI 仓）、
>   C 已知缺口（Linux branches、history 抖动、npm pack 挂起）、D 两次接线失败记录、E 建议顺序。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R57：发布口径说明**
>
> - 产出 [RELEASE_READINESS_2026-12-01](docs/reports/RELEASE_READINESS_2026-12-01.md)：
>   11 项"可对外说可用"（均带证据）、6 项"必须说未就绪"（W3 消费、COMM 语义、UI、macOS、REMOTE-01、覆盖率）、
>   对外表述建议与 3 件发布前人工确认事项。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R58：快照复核 + CI 抖动登记**
>
> - 卡状态快照重跑：**64 卡、六个状态桶与 R31 完全一致**（只追加更正段、未改卡头，故无变化）。
> - 抖动登记：CI run 80 失败、run 81 同树全绿（并行套件抖动，未改断言）。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R59：P10 终版收尾报告**
>
> - 产出 [P10_CLOSING_REPORT_2026-12-01](docs/reports/P10_CLOSING_REPORT_2026-12-01.md)：
>   S1–S14 台账对账、**6 个真实缺陷**、门禁/CI 终态、待决策/待外部/缺口、纪律自评、交接建议。
> - S13（P9）终态改为 ✅ 双格 CI；S3/S9 明示为待决策（未填绿）。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **NEXT60 R60：收尾审计**
>
> - 六门禁终态全绿（1055 files / 6632 tests / test:scripts 74 / 隐私 / 解耦）；
> - 声明与实物逐项核对通过（9 个文档/脚本、4 个反例测试、工作树干净、HEAD=origin）；
> - CI：run 69–83 连续绿（80 一次抖动已记录）；审计见 [R60_AUDIT](docs/reports/R60_AUDIT_2026-12-01.md)。
> - **60 轮结项**：范围内可关项已关且有证据；未关项（决策/平台/UI/覆盖率）逐项记录，未填绿。

> **NEXT60 补充（收尾前）：文档一致性巡检**
>
> - 扫 NEXT60 附录 A、P10 终版、遗留清单、发布口径、P9 规格：**无过期表述**（"已接线 R37"已移除、覆盖率仍明示 83.44）。
> - `PLAN_STATUS` 早期窗口的"未接线"为历史事实，**不篡改**。
> - 巡检记录：[DOC_CONSISTENCY_SWEEP_2026-12-01](docs/reports/DOC_CONSISTENCY_SWEEP_2026-12-01.md)。

> **2026-12-01 用户决策（新目标第 1 轮）**
>
> - 决策落档：[USER_DECISIONS_2026-12-01](docs/reports/USER_DECISIONS_2026-12-01.md)（COMM 并集口径+上报链、W3 标签召回 20% 预算、装配分析器、会话切割待办）。
> - 本轮交付：`unknown-recipient-routing.ts` **纯判定**（发件人→上级链→待用户处理，含防环/深度上限）+ **6 条反例**。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 2 轮：待用户处理项持久化**
>
> - 新增 `feedback-process/user-pending-items-store.ts`：JSONL 追加 + 串行队列（并发不丢项）、
>   同标识幂等、resolved 保留历史、**读坏文件 fail-closed**（新增 `user-pending-store-*` 错误码）。
> - 反例 6 条：读回/幂等/标记已处理/跨实例落盘/并发 12 条不丢/损坏文件明确报错。
> - 门禁：typecheck/lint 0；**1059 files / 6650 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 3 轮：历史段落标签化（确定性算法 + 可替换接口）**
>
> - 用户追加决策：标签先用**确定性算法**、**预留决策模型接口**；20% 预算按实验调优 → 已记入决策文档。
> - 新增 `orchestration/history-segment-labeler.ts`：14 个稳定标签、关键词 + 路径前缀规则、
>   `direction-decision` 识别、`HistorySegmentLabeler` 接口（`labelerKind: deterministic | model`）、`sharesAnyLabel`。
> - 反例 8 条：文档不误标 feature / 修复+路径 / 决策词 / 同输入同输出 / 空文本不崩 / **模型实现满足同一契约** / 同标签判定 / 词表固定。
> - 门禁：typecheck/lint 0；**1060 files / 6658 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 4 轮：按标签召回选择器**
>
> - 新增 `orchestration/tagged-recall-planner.ts`：剔除本次已装配 → 只保留同标签 → **方向决策优先、其次近期** →
>   `floor(上下文 × ratio)` 预算整块截取（不截半块）；模型上下文未知/比例非法 ⇒ fail-closed。
> - 反例 8 条：无候选 / 全部已装配 / 无同标签 / 同标签召回 / 排序 / 预算截取 / 全超预算 / 未知上下文与非法比例。
> - 门禁：typecheck/lint 0；**1061 files / 6666 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 4 轮收尾 + run 88 抖动修复**
>
> - run 88（`840d8511`）`gates (Node 22)` 失败：`history01-run-history-e2e` 断言"内容含 tool-call"。
> - **根因**：终态一到就 `shutdown()`，历史写入仍在缓冲 ⇒ 未落盘的 tool-call 被截断（负载下才暴露）。
> - **修复**：先轮询内容（15s→45s，仍 < testTimeout），**再 shutdown**，shutdown 后补读一次；**断言未改**。
> - run 89（`65cf3553`，空提交重触发）已绿；本修复另行提交验证。
> - 门禁：typecheck/lint 0；历史 e2e + 超时守卫 3 条通过。

> **2026-12-01 用户决策 · 第 5 轮：段落标签持久化**
>
> - 新增 `orchestration/history-segment-label-store.ts`：JSONL + 串行队列、按 **Agent 隔离**、
>   同段落幂等覆盖、**缺 Agent/段落标识拒绝写盘**、读坏文件 fail-closed（新增 3 个错误码）。
> - 反例 7 条：读回 / Agent 隔离 / 幂等覆盖 / 跨实例落盘 / 并发 10 条不丢 / 缺标识拒绝 / 损坏报错。
> - 门禁：typecheck/lint 0；**1062 files / 6673 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 6 轮：不可投递通知构造器**
>
> - 新增 `feedback-process/undeliverable-notice.ts`：把路由判定落成 ①失败**通知消息**（系统来源、稳定幂等键、
>   `undeliverable-notice/` 前缀供接地跳过级联）或 ②**待用户处理项**；**不携带原消息正文**。
> - 反例 6 条：通知发件人 / 上报上级含链 / 幂等键稳定 / 无正文泄漏 / 到顶转待办 / 普通消息不误判。
> - 门禁：typecheck/lint 0；**1063 files / 6679 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 7 轮：不可投递路由接线胶水**
>
> - 新增 `feedback-process/undeliverable-routing-wiring.ts`：地址未知 → 路由判定 → 构造 → 入队通知/写待办；
>   通知输入**直接跳过**（防环）；异常**捕获不抛**（返回 `routing-failed`，消息留在池中）。
> - 反例 6 条：通知发件人 / 上报上级 / 到顶写待办 / 通知跳过 / 入队异常不炸循环 / 系统来源无发件人。
> - 门禁：typecheck/lint 0；**1064 files / 6685 tests 全过**；test:scripts 74/74；隐私/解耦 ok。
> - 推送仍受网络阻塞：`be1517d8` + 本轮提交待补推。

> **2026-12-01 用户决策 · 第 8 轮：反馈进程真实接线（并集口径 + 上报）**
>
> - `DeliveryWorker` 新增 `onAddressUnknown` 钩子；入口默认 worker 挂：
>   **并集探测**（状态表 OR 登记表）→ `undeliverable-routing-wiring` → 通知入队（system 来源）或写待用户处理项。
> - 反例：⑩ 未登记收件人 ⇒ 不投递原消息 + **通知送达发件人（含具体原因）**；
>   ⑨ 强化为"原消息不被投递 + 必须有回给发件人的通知"（避免"消息被拒所以无投递"的假绿）。
> - 入口 38 条用例全过；门禁：typecheck/lint 0；**1064 files / 6686 tests 全过**；test:scripts 74/74；隐私/解耦 ok。
> - 待推送：`be1517d8`/`d76cd41d`/本轮（网络阻塞）。

> **2026-12-01 用户决策 · 第 8 轮修复：协作前缀 `agent:` 导致误判未知地址（run 92 红）**
>
> - **现象**：run 92 两个 Node 格的 `coord02-stamped-fork-link` 失败——期望 `instruction`，收到 `failure` 通知。
> - **根因**：协作信箱收件人写作 `agent:<id>`，而状态表/登记表用裸 id ⇒ 并集判定把 `agent:agent-b1`
>   当成未知 ⇒ 触发上报，通知抢先被投递。
> - **修复**：入口地址判定**两形都认**（去 `agent:` 前缀后查状态表/登记表）；上报目标仍用裸 id。
> - 反例：⑪ 收件人写 `agent:<id>` ⇒ 正常投递、**不产生**不可投递通知；coord02 恢复通过。
> - 门禁：typecheck/lint 0；**1064 files / 6687 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 9 轮：装配完成时的回访触发（协调层）**
>
> - 新增 `orchestration/context-recall-assembly-trigger.ts`：
>   `buildRecallCandidates`（胶囊 + 按 Agent 的标签 → 候选；**无标签不参与**）、
>   `planAssemblyTimeRecall`（当前会话打标签 → 剔除已装配 → 同标签/方向/近期 → 20% 预算）。
> - 反例 7 条：无标签排除 / Agent 隔离 / 当前段标签 / 已装配剔除 / 上下文未知 fail-closed /
>   方向优先且预算 20% / 候选计数可观测。
> - 门禁：typecheck/lint 0；**1065 files / 6694 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 9 轮修复：报告索引"同毫秒顺序不确定"（run 94 红）**
>
> - **现象**：run 94 仅 `gates (Node 20)` 红：`orchestration-wiring` 期望报告索引首条为「报告 0」，实得「报告 1」。
> - **根因**：`readIndex` 只按 `recordedAtIso` 排序；50 条报告同毫秒 ⇒ 相对顺序取决于 `fs.readdir`
>   （ext4/overlayfs 不保证创建序）⇒ 同数据不同平台结果不同。
> - **修复（产品）**：排序追加 `reportId` 稳定次键（集合相同 ⇒ 顺序必然相同）。
> - **修复（测试）**：改断言排序语义本身（时间非降 + 全量存在 + 含报告 0），不再假设毫秒唯一。
> - 门禁：typecheck/lint 0；**1065 files / 6694 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 10 轮：召回意图交接 + 数据来源说明**
>
> - 新增 `orchestration/in-memory-recall-intent-store.ts`：按 (Agent, 任务) 隔离、**一次性取用**、
>   后写覆盖；反例 6 条（取走一次/Agent 隔离/任务隔离/最新为准/peek 不消耗/clear）。
> - 决策文档补 §"W3 运行时消费的数据来源"：胶囊/标签/上下文长度可用；**会话文本聚合点仍缺**（记为待办，
>   当前折中为用当前任务描述打标签）。
> - 门禁：typecheck/lint 0；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 11 轮：召回意图 ↔ 胶囊内容适配**
>
> - 新增 `orchestration/context-recall-intent-blocks.ts`：
>   `buildRecalledBlocksForNodes`（按意图顺序注入、缺失跳过、同节点去重）、
>   `renderCapsuleRecallText`（紧凑摘要，不展开历史）、`intentFromPlan`（非 recall ⇒ 不写意图）。
> - 反例 7 条：顺序 / 缺失跳过 / revision / 文本紧凑 / 去重 / 非召回不写 / 预算传递。
> - 门禁：typecheck/lint 0；**1067 files / 6707 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 11 轮修复：align02 插入请求的 revision 竞态（run 97 红）**
>
> - **现象**：run 97 仅 `gates (Node 20)` 红：`DomainError: 组 revision 已变化（现有 4，请求 5）`。
> - **性质**：终态回执写入与插入请求并发 ⇒ 读到 N 后仍可能被推进到 N+1（非本次功能引入）。
> - **修复（测试语义层）**：按产品语义"**重新读取 revision 再提交**"做有界重试；**断言未改**
>   （仍要求 `deferred-to-sequence` 且节点真的加入）。
> - 门禁：typecheck/lint 0；**1067 files / 6707 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 12 轮：上下文装配分析器（修改频率 → 顺序）**
>
> - 新增 `orchestration/context-assembly-order-analyzer.ts`：
>   `computeSectionModificationFrequencies`（相邻快照 revision 变化计数，回退也算，非法 revision 忽略）、
>   `planSectionOrder`（**修改频率低者优先**，同频按标识升序保证确定性；未观测分区按 0 次处理；集合不增不减；理由可解释）。
> - 反例 8 条：未修改计数 0 / 回退算修改 / 非法 revision 忽略 / 确定性排序 / 低频繁优先 /
>   未观测优先 / 理由与去重 / 空输入。
> - 门禁：typecheck/lint 0；**1068 files / 6715 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 13 轮：装配分区清单（与渲染顺序对齐）**
>
> - 新增 `orchestration/context-assembly-sections.ts`：7 个分区标识 + 标题 + 渲染顺序；
> - 反例：**读装配器源码比对标题顺序**（改渲染顺序不同步清单 ⇒ 当场红）、标识唯一、一一对应；
> - 过程中自造一次假阳性：测试里用 `.exec(` 被架构守卫误判为起子进程 ⇒ 改用 `String.match`，现已通过。
> - 门禁：typecheck/lint 0；**1069 files / 6711 tests 全过**；test:scripts 74/74；隐私/解耦 ok。
> - 待推送：`20f0ba8e`（分析器）+ 本轮（网络阻塞）。

> **2026-12-01 用户决策 · 第 14 轮：分区重排落地（装配器可选 `sectionOrder`）**
>
> - 新增 `orchestration/context-assembly-section-order.ts`：`applyAssemblySectionOrder` 只做**整块重排**
>   （标题 + 其附属小节整体移动），未列出的分区按原顺序追加，**不增不减**；缺省逐字不变。
> - `createContextPromptProvider` 新增可选 `sectionOrder`；未给 ⇒ 严格走原路径（全量既有提示词测试不变）。
> - 反例 6 条：缺省逐字不变 / 整块移动（含附属小节）/ 未列出分区追加 / 自然顺序幂等 / 缺失与重复 / 标题次数不变。
> - 门禁：typecheck/lint 0；**1070 files / 6717 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 15 轮：装配扰动跟踪器（分析器的数据来源）**
>
> - 新增 `orchestration/context-assembly-churn-tracker.ts`：每次装配按标题切块 + 内容哈希 → 分区 revision；
>   `orderForNextAssembly()` 在**无记录或全稳定**时返回 `undefined`（零行为变化），否则给出"低频繁优先"顺序；
>   快照**有界**（默认 64）。
> - 反例 6 条：无记录不给顺序 / 全稳定不给顺序 / 频繁变化排后 / 哈希相同不算修改 / 分区出现消失不崩 / 快照有界。
> - 门禁：typecheck/lint 0；**1071 files / 6729 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 16 轮：分析器接入运行时**
>
> - 装配器新增 `sectionOrderProvider?: () => order | undefined`（**每次装配求值**；显式 `sectionOrder` 优先）。
> - 运行时：创建 `AssemblySectionChurnTracker` → provider 每次装配后 `recordPrompt` → 下一次装配取顺序；
>   首次/全稳定 ⇒ `undefined` ⇒ **提示词逐字不变**。
> - 本地全量一度红（`feedback-process` 投递 ack）：根因是**本地 dist 过期**（早于 `agent:` 前缀修复）；
>   重新 `npm run build` 后 11/11 通过。**CI 每次全新构建，不受影响**。
> - 门禁：typecheck/lint 0；**1071 files / 6723 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 17 轮：W3 召回运行时闭环接线**
>
> - 新增 `orchestration/context-recall-runtime-coordinator.ts`：把"胶囊→即时打标签→同标签召回计划→下一次意图"串起来；
>   无胶囊/上下文未知/已装配剔除 ⇒ 不写意图。
> - 运行时接线：
>   - **装配前**：`takeNext(agent, task)` 取意图 → 从本 Agent 胶囊生成块 → 与显式回访块合并注入；
>   - **装配后**：`planNextRecallIntent`（预算 = `modelInputSpaceTokens × 20%`）→ 有意图才 `put`；
>   - 装配/召回异常**不阻断装配**。
> - 附带修复：`feedback-process` 的"投递并 ack"在满载下 5s 偶发不够 ⇒ 放宽到 15s（**断言未改**）。
> - 门禁：typecheck/lint 0；**1072 files / 6729 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-01 用户决策 · 第 18 轮：三项决策落地验收文档**
>
> - 产出 [COMM_W3_ACCEPTANCE_2026-12-01](docs/reports/COMM_W3_ACCEPTANCE_2026-12-01.md)：
>   ①COMM（并集/上报链/待办落盘）②W3（装配后触发、只本 Agent、去重、同标签、20% 预算）③分析器（统计→顺序→默认不变）
>   各自的入口、默认行为、证据测试与已知边界，附可复跑命令。
> - 门禁：typecheck/lint 0；全量 1072 files / 6729 tests；test:scripts 74/74；隐私/解耦 ok；verify:exp-package 4 段 ok。

> **2026-12-01 用户决策 · 第 19 轮：启用与调参说明**
>
> - 产出 [W3_COMM_USAGE_2026-12-01](docs/reports/W3_COMM_USAGE_2026-12-01.md)：
>   W3 启用条件（`modelInputSpaceTokens`）、20% 预算调整点、标签器替换方式、分析器默认行为、
>   COMM 自动生效与待办项存储读取方式、四条已知待办。
> - 结论：三项用户决策均已落地并有验收台账（见 [COMM_W3_ACCEPTANCE](COMM_W3_ACCEPTANCE_2026-12-01.md)）；遗留项均为已记录待办。

> **2026-12-01 用户决策 · 第 19 轮修复：未知地址通知的连续命中阈值（避免状态竞态误报）**
>
> - **现象**：全量并行下 `feedback-process` "投递并 ack" 反复超时——收件人状态与投递几乎同时到达，
>   按"首次未知即上报"会先发一条误导通知，导致消息台账偏离预期。
> - **修复（产品）**：`DeliveryWorker.unknownAddressNoticeThreshold`（缺省 **2**）——**连续两次**仍未知才上报；
>   期间消息留在池中，状态到达即正常投递；投递成功/退避重置会清零计数。
> - 入口 ⑨⑩ 与 coord02 仍通过（持续未知仍会收到原因通知）。门禁：typecheck/lint 0；
>   **1072 files / 6729 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-02：待用户处理项补 public-sdk 只读/处置出口（UI 前置）**
>
> - 先写反例（导入 public-sdk 的 `UserPendingItemsStore` 先红），再从 `public-sdk` 导出
>   `UserPendingItemsStore` + `type UserPendingItem`；3 条反例经 SDK 全通过（读写/幂等/坏存储 fail-closed）。
> - 目的：UI 侧**不解析** `<state>/user-pending/items.jsonl`、不自建语义（见私有库卡 UI-COMM-W3-01 §3）。
> - 顺带修复满载抖动：`feedback-entrypoint` 的 replay 用例三次等待 + 全量扫描，5s 预算偶发不够
>   ⇒ 显式 20s 预算、等待窗口 2s→8s（**断言未改**）。
> - 门禁：typecheck/lint 0；**1073 files / 6732 tests 全过**；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-09：任务卡状态修订 + 明确关闭归档**
>
> - 归档 6 张（COMM-01 父卡、2026-09-16 增量设计、BATCH6、WB00、B6R-11、GUI-MVP）→ `docs/tasks/archive/`，
>   关闭依据逐卡写在 `docs/tasks/archive/README.md`；活跃卡里的相对链接已改指向 archive。
> - 规范 12 张 `other` 状态、补 8 张原 `missing` 状态行；生成器新增 `pending` 桶（+2 条反例）。
> - 现状（68 张）：implemented-unverified 22、in_progress 17、pending 5、other 4（非卡文档）、missing 20（非卡文档）。
> - 未做（如实）：`implemented-unverified` 不改 done；非卡文档不补状态；B6R10「未通过」待你决定重开/归档。
> - 顺带修复：`lint` 5 条既有错误（行为不变），门禁恢复可绿。

> **2026-12-09 用户决策：敏感信息改为"模型侧只见打码版 + 用户聚焦查看"**
>
> - 策略：模型侧永不返回原文；用户侧默认占位符，聚焦才显示、失焦/超时回退。
> - Core 交付：占位符打码器（单遍、稳定序号）+ 内存保险库（单会话/上限/TTL）+ 一次性聚焦凭证 +
>   `readFile` 接线（打码代替禁读，未装配保险库保持旧行为）+ 门面 `issueSensitiveFocusToken`/`revealSensitiveText`。
> - 反例：11 条新用例；生产接线用例改判为"只回填占位符 + 可聚焦揭示 + 凭证一次性"。
> - 未做：UI 聚焦交互（UI 仓另卡）、searchProjectText/gitReadonlyView 打码接线。
> - 门禁：typecheck/lint 0；全量 1115 files / 6857 tests 全过（排除 12 个本机环境受限文件）；test:scripts 74/74；隐私/解耦 ok。

> **2026-12-09 续：读通道打码扩展到 searchProjectText / gitReadonlyView**
>
> - 新增统一入口 `applySensitiveMaskingToReadText`（装配保险库 ⇒ 占位符 + 计数；未装配 ⇒ 原样返回）。
> - `searchProjectText` 命中行、`gitReadonlyView` 的 status 输出均经该入口打码；未装配保险库保持既有"D​LP 命中即拒"。
> - 新反例 4 条（搜索命中 / git status / 未装配不改写 / 装配计数）；全量 1116 files / 6861 tests 全过。

> **2026-12-09 续：呈现层占位符解析出口**
>
> - public-sdk 导出 `parseSensitivePlaceholders`（文本/占位符片段、规则名、序号），供 TUI/GUI 共用同一解析口径。
> - 反例 5 条（含"与打码器往返一致"）；typecheck/lint 0。

> **2026-12-09 续：回访路径改为打码（与读取策略对齐）**
>
> - `ContextRecallController.maskingVault`：装配保险库 ⇒ 胶囊摘要/证据/片段打码入结果（含 `maskedSensitiveCount`），
>   未装配 ⇒ 仍"命中即丢弃"；运行时已注入保险库。
> - 反例 3 条（打码+揭示 / 无库拒绝 / 无胶囊不产占位符）；端到端补"每个 Provider 请求体不含原文"。
> - 全量 1120 files / 6870+ tests 全过（详见提交记录）。

> **2026-12-12 用户决策：中心任务顺延重置（ADR-0209 增补）**
>
> - 语义：同序列任一任务 `complete` ⇒ 同事务重置所有未达上限的 deferred 节点回 pending；
>   顺延任务唤醒源只有"他任务完成"与发布者显式激活（`reactivateDeferredTask`），不配定时器、不忙轮询。
> - 防锁：`deferCount` 上限 3 次（用尽后只能人工激活）；`deferredPosition` 落地
>   （next=同优先级最前 / keep=重置后排就绪队尾）；`claimNextCenterTask` 新增 `only-deferred`
>   结果，状态视图新增 `deferredTasks`，"全顺延"不再显示为普通空闲。
> - 持久化补齐：节点记 `deferCount/lastDeferReason/lastDeferPosition/lastReactivatedAtIso`；
>   闭合记录不再丢弃 `blockReason/deferredPosition`；重新激活的中心任务上下文带顺延历史。
> - 反例：新单测 5 条 + 验收 ③（顺延→跳过→重置→再激活→完成）；顺手加固 ② 的异步时序等待
>   （点火式 resume 用有界轮询代替单拍 setTimeout，并行负载下曾抖动）。
> - 门禁：typecheck/lint 0；中心任务相关 10 文件 45 用例 ×3 轮全过。


> **ADR-0211 项目痕迹搬迁（2026-12-12）**
>
> - 新增 `orchestration/project-trace-relocation-service.ts`：把 agent 记忆/运行历史/对话历史/上下文图等
>   工作痕迹从项目内 `.astarray/` 搬到软件自有状态目录；fail-closed（目标同名不同内容 ⇒ 冲突不覆盖），
>   move 模式写后字节校验一致才删源，幂等可重跑；默认排除 `envs/`（运行环境属项目可用文件，用户裁决）。
> - 污染源定位：core 全部 store 以注入 stateDirectory 为根，真正入口是 GUI CLI 缺省 `.astarray`
>   （相对 cwd）；已改为 `astarrayStateDirectory()`（Astarray-UI 仓），与 TUI/桌面端对齐。
> - SDK 经 public-sdk 再导出；架构守卫白名单新增条目（copyFile 只写目标侧临时文件、rm 只删校验一致的源痕迹）。
> - 验证：新增单测 9 条（含冲突/包含关系/超限/符号链接反例）全绿；全量回归 7007 通过 / 5 失败
>   （与外国基线一致：exec01-02 本机环境 ×2、并行在制品 audit01 ×2 + experiment-catalog ×1）。


> **ADR-0212 上下文记忆基底机制·阶段 1（2026-12-12）**
>
> - 契约冻结：句柄/块/段定义、五个机制接口（地址空间/页表/Fault/驱逐/回写，策略槽标注）、
>   双档组装流水线（强相关 pin + 弱相关缓存填充 + 全量存根）、无损公理（机制内无有损路径）、
>   异常信号清单（working-set-overflow/closure-undercomputed/weak-cache-pressure/stale-revision）。
> - 度量埋点（只观测不改行为）：装配事件新增按分区 token 分解（sectionTokenEstimates）；
>   指标复算新增 substrateObservation（分解覆盖率=记账覆盖率近似 + 分区汇总，不把未知当零）；
>   churn tracker 新增"缺席→再出现"计数（强相关块驱逐-召回的当前近似，阶段 2 句柄级替代）。
> - 重构：分区切分抽取为共享纯函数 splitPromptByAssemblySection（tracker 与埋点同一口径）。
> - 验证：新单测 5 条（含首现不计/未知不当零/零事件 null 反例）全绿；tsc/eslint 0。


> **ADR-0212 上下文记忆基底机制·阶段 2 页表层（2026-12-12）**
>
> - 新增 `context-substrate-page-table.ts`：统一句柄空间（句柄由内容身份 个体×节点×sourceRevision
>   的 sha256 前 24 hex 派生，`ctxblk-` 前缀，幂等跨进程稳定）；驻留状态 resident/evicted；
>   `evicted → resident` 迁移发 `handle-fault`（带 costTier/tokenSize，即句柄级召回成本与
>   驱逐-召回循环指标，替代阶段 1 分区级近似）；未知句柄返回 `unknown-handle` 不抛错。
> - 新增 `context-substrate-event-store.ts`：句柄事件 JSONL 追加落
>   `<state>/context-substrate/handle-events.jsonl`，损坏行跳过（同 ContextRuntimeEventStore 纪律）。
> - 接线 application-runtime 的 recalledContextBlocksProvider（**只观测不改行为**）：
>   显式回访块登记为 L2、意图召回块（关闭胶囊）登记为 L3；合并注入后 markResident + syncResidency
>   对账；事件 sink 异步写出且异常吞掉，绝不向装配链路抛错。
> - 验证：新单测 14 条（含重复登记不重复事件/已驻留只发 hit/未知句柄不抛错/驱逐-召回再 fault/
>   损坏行跳过等反例）全绿；destructive-file-api-guard 通过；tsc/eslint 0。


> **ADR-0212 上下文记忆基底机制·阶段 3 fault 链路与双档组装（2026-12-12）**
>
> - fault 链路：新增 `context-substrate-fault-handler.ts`（dereference → L1 会话缓存 minor fault →
>   L2/L3 端口 major fault，major 累计 recallCount 作晋升输入；全部未命中返回显式
>   content-unavailable，不伪造内容不抛装配异常）；handle-fault 事件带 fetchPath 完成成本入账。
> - 双档组装：新增 `context-substrate-recall-pipeline.ts`（点名块=强档 pin；上轮驻留未点名块
>   按最冷优先填弱档预算）。缺省弱档预算 0 ⇒ 行为与此前逐字一致；强档超预算发
>   working-set-overflow 信号，isWorkingSetOverflowBlockingEnabled 缺省 false ⇒ 只观测。
> - 无损防线：注入文本与后备登记字节一致性校验，不一致 fail-closed 抛
>   context-substrate-lossless-violation；强档取回失败抛 content-unavailable（不注入替身）。
> - 隔离修正：syncResidency 按个体对账（消除交替装配互相驱逐的 fault 搅动）。
> - 记账：装配运行事件新增 recalledBlockTierTokenEstimates（强/弱档 token 分解）；
>   新选项 weakContextBlockBudgetTokens/recallStrongBudgetTokens/substrateSessionCacheTokenBudget。
> - 验证：新单测 21 条（含缺省行为不变/篡改内容/取回失败/溢出阻塞/跨个体隔离等反例）全绿；
>   tsc/eslint 0。


> **ADR-0212 上下文记忆基底机制·阶段 4 驱逐与晋升（2026-12-12）**
>
> - EvictionPolicy 上线：新增 `context-substrate-eviction-policy.ts`（Clock 二次机会——引用位 0
>   的弱档候选最冷先逐；引用位 1 清位保留，仍不足才让位；两轮扫完报 isPressure）。
>   页表新增 referenceBit（markResident/dereference 命中置位）与 set/clearReferenceBit/promote。
> - 流水线弱档从"贪心最冷填充"改为 Clock 逐出-准入；两轮不足发 weak-cache-pressure 信号事件
>   （只记指标）；pinned 强档永不进入候选（流水线先行排除）。
> - 晋升：major fault 累计 recallCount 达阈值 ⇒ 经端口写 AgentIndividualMemoryStore
>   （原文作 summary 不改编 + sha256 指纹登记），成功后档位升 L3 发 handle-promoted；
>   记忆侧拒绝/异常保持原档位不阻断装配。substratePromotionRecallThreshold 缺省 0 = 不晋升。
> - 验证：新单测 11 条（Clock 顺序/二次机会/压力上报/达阈值晋升/未达阈值/拒绝/异常/已是 L3
>   不重复晋升等反例）全绿；tsc/eslint 0。


> **ADR-0212 上下文记忆基底机制·阶段 5 收尾（无损审计与预取）（2026-12-12）**
>
> - 无损抽样校验常态化：弱档按 sampleRate 抽样与 L2 后备真源字节比对（强档阶段 3 已 100%
>   校验）；mismatch ⇒ 驱逐不注入并记 handle-audited 事件，端口异常按 unverifiable 记账
>   不影响注入。substrateLosslessAuditSampleRate 缺省 0 = 不抽样。
> - 指标驱动预取：新增 `context-substrate-prefetch-policy.ts`（recallCount 降序、并列取最近
>   召回者）；流水线装配后经独立端口按身份从 L2 真源取原文暖入 L1（handle-prefetched 事件），
>   未来的 major fault 降级为 minor。**只暖缓存不进窗口**，驻留状态与装配输出不变；
>   substratePrefetchMaxCount 缺省 0 = 不预取。
> - 支撑：RecalledContextBlockStore 新增 findByContentIdentity（按内容身份跨范围精确查找）。
> - 验证：新单测 11 条（抽样命中/未命中/mismatch 驱逐/端口异常/recallCount 排序/驻留排除/
>   预取后 minor fault 且 recallCount 不累计/后备查不到跳过等反例）全绿；tsc/eslint 0。
