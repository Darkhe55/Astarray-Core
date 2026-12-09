# 任务卡状态快照（2026-11-30，NEXT60 R31）

- 生成方式：`node scripts/report-task-card-status.mjs`（只读扫描 `docs/tasks/*.md`）。
- 口径：只解析标题附近的“状态：…”，**不改卡**；无法解析的记 `missing`（不猜）。
- 卡数：69。

## 汇总

| 状态桶 | 数量 |
|---|---|
| done | 0 |
| implemented-unverified | 23 |
| in_progress | 17 |
| pending | 5 |
| blocked | 0 |
| superseded | 0 |
| other | 4 |
| missing | 20 |

## 明细

| 卡文件 | 标题 | 状态原文 | 桶 |
|---|---|---|---|
| 2026-10-01_RUNTIME_USABILITY_AND_RELIABILITY_TASK_CARDS.md | 2026-10-01：格式读取、对话设置、工作时段与运行可靠性任务卡 | in_progress | in_progress |
| AGENT_WORKFLOW_80_ROUND_ROADMAP.md | Agent 工作流 80 轮路线图（2026-12-03） | （未解析到状态行） | missing |
| AGENT_WORKFLOW_BASELINE_2026-12-03.md | Agent 工作流改造基线（2026-12-03） | （未解析到状态行） | missing |
| ALIGN00_CORE_REPAIR_INDEX.md | ALIGN-00：核心架构一致性返修总卡 | in_progress（ALIGN-01/02/03/04 全部检查点已推进 | in_progress |
| ALIGN01_IDENTITY_AND_MAIN_AGENT.md | ALIGN-01：稳定个体身份与只读主 Agent 主干 | **implemented-unverified（2026-11-22 对账）**：01-01/01-02/01-05/01-07 已交付 | implemented-unverified |
| ALIGN02_SEQUENCE_AND_DISPATCH.md | ALIGN-02：统一偏序集、任务组和次级持续调度 | **implemented-unverified（2026-11-22 对账）**：01 已交付 | implemented-unverified |
| ALIGN03_EXECUTION_REVIEW_FEEDBACK.md | ALIGN-03：下级执行、次级审查集成与报告闭环 | **in_progress（01–07）** | in_progress |
| ALIGN04_RECOVERY_AND_STATUS.md | ALIGN-04：主干重启恢复与完成状态纠偏 | **implemented-unverified（2026-11-22 对账）**：01–05 已有 2026-11-09/10 的追加收口（租约幂等重入与过期接管、崩溃 running 拒绝恢复、工作时段恢复判定、回访入口与内容注入装配、任务级对账与产物校验），06 文档已交付 | implemented-unverified |
| ALIGN_CORE_HANDOFF.md | ALIGN 核心返修交接（2026-10-28，60 轮窗口第 1–59 轮；§6 起为第 22–58 轮增量） | （未解析到状态行） | missing |
| AR07_FINAL_ACCEPTANCE.md | AR-07 最终验收台账（进行中） | in_progress | in_progress |
| AUDIT_REPAIR01_RUNTIME_CONFORMANCE.md | AUDIT-REPAIR-01：执行权限、协议失败、缓存与生产接线返修 | implemented-unverified | implemented-unverified |
| AUTH_REPAIR_CORE_01.md | AUTH-CORE-01　工具调用授权返修任务卡 | implemented-unverified | implemented-unverified |
| B6R-04b-TUI-PERMISSION-PROFILES.md | B6R-04b：TUI 权限组控制面（B6R-04 后继卡） | **implemented-unverified（2026-11-06）**——核心生命周期 + TUI 面板交互已交付 | implemented-unverified |
| B6R00_BASELINE.md | B6R-00：已归档的基线冻结检查点 | （未解析到状态行） | missing |
| B6R10_FINAL_ACCEPTANCE.md | B6R-10 终验证据（2026-08-16，B6R-11 更新） | **未通过（保持）** | other |
| CLIENT01_FOLDER_GRANTS_SECRETARY_AND_ONBOARDING_TASK_CARDS.md | CLIENT-01：对话文件夹授权、实验秘书与工作习惯引导 | in_progress（2026-11-22 对账）**：FOLDER-01-01 纯判定层已落地 | in_progress |
| CLUSTER01_EXPERIMENTAL_DIAGNOSTIC_SIMILARITY.md | CLUSTER-01：实验性错误聚类与相似案例检索 | implemented-unverified | implemented-unverified |
| COORD01_TASK_FEEDBACK_CONSUMPTION_REPAIR.md | COORD-01：任务与反馈统一消费协调及恢复闭环返修 | in_progress | in_progress |
| COORD02_MESSAGE_VERSION_AND_AUTHORIZATION_STAMPING.md | COORD-02：消息版本与授权标记（生产者前置） | （未解析到状态行） | missing |
| COORD03_CONTEXT_PACK_ASSEMBLY_AND_CLOSED_NODE_RECALL.md | COORD-03：上下文包装配与关闭节点回访（策略层） | （未解析到状态行） | missing |
| COORD04_COLLABORATION_INBOX_READ_OUTLET.md | COORD-04：协作收件箱只读读取出口（跟随任务列表统一读取） | （未解析到状态行） | missing |
| COORD05_HIERARCHICAL_ESCALATION_AND_DECISION_RECOVERY.md | COORD-05　逐级请示、用户裁决与任务恢复 | implemented-unverified | implemented-unverified |
| E2E01_STANDALONE_WORKFLOW_ACCEPTANCE_TASK_CARD.md | E2E-01：独立工作助手纵向验收 | in_progress | in_progress |
| EXEC01_CONTROLLED_EXECUTION_AND_CAPABILITY_CLOSURE.md | EXEC-01：受控进程执行与工作能力闭环补充卡 | implemented-unverified | implemented-unverified |
| EXP01_WORKFLOW_DISCOVERY_AND_HISTORY_MAINTENANCE_TASK_CARDS.md | EXP-01：工作流折叠、方法探索与授权式历史梳理 | in_progress（2026-11-22 对账）**：FOLD-01-01 纯判定层已落地 | in_progress |
| GOAL02_BOUNDED_GOAL_STABILITY.md | GOAL-02：实验性目标模式与有界进展约束 | in_progress | in_progress |
| GUI01_R_PRODUCT_WORKBENCH_TASK_CARD.md | GUI-01-R：GUI 任务卡更新与产品接线 | in_progress（GUI-01-R-01~03 done | in_progress |
| GUI03_CAPABILITY_MATRIX.md | GUI-03 能力接线矩阵 | 初版（静态审计 + 本轮接线进度），不是完成率 | other |
| HARNESS01_FAKE_PROVIDER_SCENARIOS.md | HARNESS-PROVIDER-01：Core 作为 harness 的假 Provider 黄金场景 | implemented-unverified | implemented-unverified |
| HISTORY01_LOCAL_RUN_HISTORY_AND_RESUME_VIEW_TASK_CARD.md | HISTORY-01：本地运行历史与恢复后回溯界面 | implemented-unverified（2026-11-22 对账）** | implemented-unverified |
| LESSON01_MODEL_ALIGNED_COMMUNICATION_MEMORY_TASK_CARD.md | LESSON-01：模型配置对齐的沟通经验与跨任务复用 | in_progress（2026-10-18 R13：仅 LESSON-01-01 的契约层落地）** | in_progress |
| LINUX_MATRIX_EVIDENCE_SPEC.md | Linux 版本矩阵证据：执行规格（交给另一台 Linux 机器的 Agent） | （未解析到状态行） | missing |
| MAIN_AGENT_OVERVIEW_AND_DOCUMENT_PRESENTATION_TASK_CARD.md | 主 Agent 项目总览与文档呈现任务卡（2026-12-03） | pending | pending |
| MAIN_AGENT_TOOLCHAIN_TASK_CARD.md | 主 Agent 工具链修复任务卡（2026-12-03） | pending | pending |
| MERGE01_NODECTX01_TASK_CARDS.md | MERGE-01 / NODECTX-01：指令合并、参数授权与无损上下文调度 | implemented-unverified | implemented-unverified |
| MISSION_WRITE01_SUBMIT_CANCEL_EXTRACTION.md | MISSION-WRITE-01：Mission 写路径真正迁出（submit / cancel） | implemented-unverified | implemented-unverified |
| MULTI_DOMAIN_WORKFLOW_AND_AGENT_DRIVEN_ENVIRONMENTS_TASK_CARD.md | 多领域工作流与 Agent 自主环境决策任务卡（2026-12-03） | pending | pending |
| MULTI_LEVEL_AGENT_CONTROL_FLOW_TASK_CARD.md | 多级 Agent 控制流修复任务卡（2026-12-02） | pending | pending |
| MULTI_LEVEL_AGENT_RUNTIME_AUDIT_2026-12-02.md | 多级 Agent 运行时逐项审计（2026-12-02） | （未解析到状态行） | missing |
| NEXT60_PLAN_2026-10-29.md | 60 轮阶段计划归档入口 | （未解析到状态行） | missing |
| NEXT60_WIRING_CLOSURE_PLAN.md | NEXT60：接线缺口收敛计划（60 轮） | （未解析到状态行） | missing |
| OBS01_PERFORMANCE_USAGE_AND_DIAGNOSTICS_TASK_CARDS.md | OBS-01：性能监测、用量检查、错误汇总与诊断 | implemented-unverified | implemented-unverified |
| OCT28_CORE_EXTENSION_INDEX.md | 2026-10-28 核心扩展审查与实施入口 | 任务设计完成 | other |
| PRODUCT_INTEGRATION_ROLLOUT.md | 产品接线与独立工作助手：实施顺序及共同验收规则 | （未解析到状态行） | missing |
| PROJECT01_ISOLATION_AND_CROSS_PROJECT_BORROWING_TASK_CARD.md | PROJECT-01：项目隔离与跨项目受控借阅 | implemented-unverified | implemented-unverified |
| README.md | Astarray 任务卡索引 | （未解析到状态行） | missing |
| RELEASE01_EGRESS_AND_EXECUTION_ACCEPTANCE.md | RELEASE-01　MCP、Provider 与受控执行的生产入口返修 | implemented-unverified | implemented-unverified |
| RELOCATE01_COLD_START_PROJECT_RELINK_TASK_CARD.md | RELOCATE-01：冷启动项目定位、重新关联与历史恢复 | implemented-unverified（2026-11-22 对账）** | implemented-unverified |
| REMOTE01_SCOPED_RUN_EVIDENCE_EXPORT.md | REMOTE-01：受控运行记录导出与远程投递契约 | **blocked（平台阻塞）**（2026-11-23 对账）：01–03 契约部分交付（implemented-unverified） | implemented-unverified |
| RESUME02_EXPERIMENTAL_SMART_CONTINUATION.md | RESUME-02：实验性断点续接——显式请求与安全恢复 | **implemented-unverified（2026-11-24 首版）**：检查点 01–03 的**本地判定层**已落地（`continuation-request.ts` + 12 条反例）：\n配置默认关闭（缺失/损坏/false 一律关闭）、结构化请求、状态推导（needs-selection/still-running/needs-answer/\nneeds-authorization/paused/completed/cancelled/reconciling/resumable）、5 分钟恢复意图回执与执行前复核 | implemented-unverified |
| RESUME02_IMPLEMENTATION_HANDOFF.md | RESUME-02 实现交接（2026-11-24 首版） | （未解析到状态行） | missing |
| SANDBOX_EXECUTION_AND_L3_L4_DEBUGGING_TASK_CARD.md | 三级/四级 Agent 沙箱执行与调试能力任务卡（2026-12-03） | pending | pending |
| SEC02_CHANNEL_MATRIX.md | SEC-02-06 类型 × 模型可见通道矩阵 | （未解析到状态行） | missing |
| SEC02_CREDENTIAL_COVERAGE.md | SEC-02-05 凭据类型覆盖表 | （未解析到状态行） | missing |
| SEC02_LOCAL_SCAN_COVERAGE.md | SEC-02：本地敏感扫描完整性与外发边界 | in_progress（2026-11-23 对账）：01–07 部分交付 | in_progress |
| SENSITIVE_VIEW01_MASKED_MODEL_AND_FOCUS_REVEAL_TASK_CARD.md | SENSITIVE-VIEW-01：敏感信息模型侧打码 + 用户聚焦查看（2026-12-09） | implemented-unverified | implemented-unverified |
| SESSION_SUMMARY_AND_STEERING_TASK_CARDS.md | 长会话摘要与运行中引导：四组任务卡 | in_progress | in_progress |
| SMART01_INSTRUCTION_WINDOW_AND_DEADLINE.md | SMART01_INSTRUCTION_WINDOW_AND_DEADLINE.md | （未解析到状态行） | missing |
| SMART01_INSTRUCTION_WINDOW_AND_MAIN_RESPONSIVENESS_TASK_CARD.md | SMART-01：智能指令窗口与主 Agent 响应期限 | in_progress | in_progress |
| SPLIT_ARCHIVE_REMAINING.md | 拆分归档与剩余事项 | （未解析到状态行） | missing |
| STARTUP_RECOVERY_TASK_CARD.md | STARTUP-RECOVERY：启动自动恢复任务卡 | implemented-unverified | implemented-unverified |
| T07D00_PROVIDER_AUDIT.md | T07D-00：已归档的 Provider 审计检查点 | （未解析到状态行） | missing |
| TASKBRIEF01_TASK_BRIEFING_MINIMUM_SET.md | TASKBRIEF-01：任务简报最小必需集 | （未解析到状态行） | missing |
| TIERED_AGENT_AUTHORIZATION_TASK_CARD.md | 分层授权与非技术用户确认任务卡 | in_progress | in_progress |
| TOKTRACE01_TOOL_FAILURE_TOKEN_TRACE.md | TOKTRACE-01：工具失败 → 下一次成功的 token 消耗与日志关联 | implemented-unverified | implemented-unverified |
| TOOLKIT01_PROJECT_TO_GENERAL_TOOL_LIFECYCLE_TASK_CARD.md | TOOLKIT-01：项目工具孵化、用户级复用与通用工具包 | in_progress | in_progress |
| UX01_IMPLEMENTATION_MAP.md | UX-01 实施映射（UX-01-01） | 进行中（静态盘点完成，按任务卡固定信息架构实施 | other |
| WINDOW_RECOVERY02_PROJECT_POLLER_AND_RESUME_TASK_CARD.md | WINDOW-RECOVERY-02：按项目独立计数的任务队列与启动恢复 | in_progress | in_progress |
| WIRING04_DURABLE_CONSUMPTION_AND_CONTEXT_REPAIR.md | WIRING-04：可靠消费、请求投递与上下文生产接线返修 | implemented-unverified | implemented-unverified |
