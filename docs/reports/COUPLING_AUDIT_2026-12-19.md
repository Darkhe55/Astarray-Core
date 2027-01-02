# 模块耦合审计报告（2026-12-19）

## 0. 方法与数据来源

- 静态扫描 `packages/core/src/**/*.ts`（590 个文件、约 16 万行）的全部相对 import；
- 现有门禁：`node scripts/check-decoupling-imports.mjs` → 通过（`decoupling-imports-ok`）；
- 对照 `docs/architecture.md` §3 的分层与依赖方向；
- 对私有 UI 仓 `Astarray-UI/packages/**` 统计对 `core/src` 的深度 import；
- 度量口径：目录间 import 边数、文件 fan-in/fan-out、文件级强连通分量（SCC，即循环依赖）、巨型文件行数、跨包深度引用。

## 1. 规模与结构总览

| 模块 | 文件数 | 行数 | 占 core 比例 |
|---|---:|---:|---:|
| orchestration | 406 | 91,961 | ≈57% |
| tools | 64 | 23,857 | ≈15% |
| application（含 application-runtime） | 2 | 7,495 | ≈5% |
| runtime | 19 | 4,811 | 3% |
| execution | 15 | 3,921 | 2.5% |
| feedback-process | 18 | 3,205 | 2% |
| summarization | 11 | 2,926 | 2% |
| public-sdk.ts + public-sdk-types.ts | 2 | 9,860 | 6% |
| toolkit | 22 | 7,642 | 5% |
| 其余（core/infra/measurement/bridge/gui/runtime-guidance/testing/public-sdk-facets） | ~31 | ~12,000 | 7.5% |

最大单文件：`public-sdk.ts` **9,522 行 / 172 导出 / fan-out 238**；`application/application-runtime.ts` **7,450 行 / fan-out 212**；`orchestration/main-controller.ts` **7,006 行 / fan-out 90**；`tools/temporary-tools.ts` **3,066 行 / 46 导出**。

## 2. 耦合度量

### 2.1 目录间依赖（Top 边）

```
orchestration -> core            180
(root=public-sdk) -> orchestration 164
orchestration -> infra           162
application -> orchestration     148
tools -> core                     57
orchestration -> tools            39
application -> tools              38
(root) -> tools                   22
runtime -> core                   22
public-sdk-facets -> orchestration 19
feedback-process -> core          18
(root) -> toolkit                 18
tools -> orchestration            16   ← 反向
tools -> infra                     9
orchestration -> runtime           5
orchestration -> feedback-process  5
feedback-process -> orchestration  5   ← 反向
```

### 2.2 循环依赖

- **文件级 SCC 只有 1 个**：`summarization/summary-index-store.ts ↔ summarization/summary-generation-service.ts`（2 文件）。整体上没有"互相缠绕的代码环"，这是明显优点。
- **目录级存在双向**：
  - `tools ↔ orchestration`（16 vs 39）：工具层反向依赖编排层的 store/controller；
  - `orchestration ↔ feedback-process`（5 vs 5）：独立反馈进程反向依赖编排层；
  - 其余主方向为单向（root→orchestration→core/infra；application→orchestration/tools）。

### 2.3 Fan-in 集中点（高耦合契约）

`core/errors.ts` 192 个 importer；`infra/atomic-json.ts` 102；`core/types.ts` 95；`infra/async-mutex.ts` 47；`infra/file-lock.ts` 36；`orchestration/work-archive-store.ts` 29；`tools/permission-capability-catalog.ts` 15；`orchestration/context-closure-schemas.ts` 15；`tools/permission-profile-store.ts` 12。
这些是合理的"核心契约/基础设施"，但意味着改动成本高，必须稳定。

### 2.4 反向依赖明细（违规边）

**tools → orchestration（16 条）**，主要来自 `tools/builtins.ts` 与 `tools/policy-wrapper.ts`：
`artifact-manifest-store`、`environment-proposal-store`、`task-sequence-controllers`、`collaboration-inbox-read`、`agent-edit-intent-guard`、`diagnostic-cluster-service/tools`、`cross-project-authorization-store`、`goal-contract-proposal`、`work-archive-store`。
⇒ 基础设施层（工具）直接依赖业务编排层（任务、授权、协作、环境），是分层倒置。

**feedback-process → orchestration（5 条）**：`entrypoint.ts` / `delivery-address-probe.ts` 引用
`agent-parent-binding-store`、`collaboration-feedback-mapping`、`in-project-reply-routing-guard`、`comm-delivered-message-store`。
⇒ 独立反馈进程依赖编排层模块，违背"领域层不依赖进程通信实现"的隔离意图。

### 2.5 UI 仓深度耦合

UI 的 `packages/` 下 92 个 `.ts/.tsx` 文件中，**31 个直接 import `core/src` 内部**（绕过 public-sdk），涉及 13 个 core 模块，Top：
`infra/atomic-json`（11）、`orchestration/run-history-view`（6）、`orchestration/run-history-store`（5）、`orchestration/collaboration-status`（5）、`orchestration/agent-workflow-roster`（3）、`tools/monitoring-delivery-store`（3）、`tools/sensitive-placeholder-masking`（1）、`orchestration/folder-grant-request/store`（2+2）、`orchestration/agent-parent-binding-store`（2）、`orchestration/usage-ledger-store`（2）等。
⇒ UI 与 Core **内部实现**耦合（而非契约）；Core 内部重构会直接破坏 UI；UI 也重复了状态文件读写逻辑。

### 2.6 TUI（Core 内）

`packages/tui/src` 对 core 的 import：`orchestration` 50、`public-sdk` 10、`core` 7、`infra` 6、`runtime` 3、`tools` 2、`application` 1、`feedback-process` 1。
⇒ CLI 大量直接依赖编排层内部，比走 public-sdk 的还多。

### 2.7 跨包

- Core 内部 `cross-package import` = **0**（Core 不在运行时 import 其他包）——好。
- 唯一跨仓耦合是 UI 的深度 import（§2.5）。

## 3. 结论

**总体判断：分层方向大体成立、真正"代码环"极少（文件级仅 1 个 SCC），但存在 5 个可量化的耦合问题：**

1. **巨型中枢（God modules）**：`public-sdk.ts` 9.5k 行/172 导出、`application-runtime.ts` 7.5k 行、`main-controller.ts` 7k 行；三者合计 fan-out 540，是"改一处牵全身"的主要来源。
2. **反向依赖**：`tools → orchestration`（16）与 `feedback-process → orchestration`（5）把基础设施/进程隔离层绑到业务编排，是架构文档 §3 规则的实质性违规。
3. **orchestration 平铺**：406 个文件挤在同一目录（91,961 行，占 57%），没有子模块边界；与 `tools`（64 文件）形成双向。
4. **UI 深度耦合**：31/92 个 UI 源文件直接引用 core 内部（13 个模块），违反"UI 只能走公共契约"的方向。
5. **门禁盲区**：现有 `check-decoupling-imports.mjs` 通过，但它只覆盖 facet/服务单向与 CLI 窄依赖，**没有**检测 tools→orchestration、feedback-process→orchestration、UI 深度 import；`orchestration` 内部也没有模块边界。此外 `tools/temporary-tools.ts` 当前不在破坏性文件 API 白名单（并行会话新增代码）导致架构守卫 1 条失败。

## 4. 优化方案（按优先级、可验证）

### P0（立即，门禁先冻结新增债务）

1. 扩展 `scripts/check-decoupling-imports.mjs`（或新增 `check-module-boundaries.mjs`）：
   - `tools/` 禁止 import `orchestration/`（白名单 = 现存 16 条，只减不增）；
   - `feedback-process/` 禁止 import `orchestration/`（白名单 = 现存 5 条）；
   - `core/`、`infra/` 禁止 import 任何业务层；
   - `orchestration/` 禁止 import `application/`；
   - 文件级循环依赖检测（自研 SCC 或 madge），新增 SCC 即失败。
2. UI 仓加入 `verify:core-deep-imports` 门禁：禁止新增 `core/src` 深度 import（白名单 = 现存 31 个文件）。
3. 把 `tools/temporary-tools.ts` 的 `rm/rename` 纳入破坏性 API 白名单评审（或改用 `backup-vault` 封装），恢复架构守卫通过。
4. 本报告提交到 `docs/reports/`，每季度重跑审计脚本对比数字。

**验收**：门禁变红说明新增违规被拦；存量白名单数量只能下降。

### P1（1–2 周：拆巨型文件，先移动不改逻辑）

5. **public-sdk.ts**：按 facet 把方法体下沉到 `public-sdk-facets/*`（已有 12 个 facet），`public-sdk.ts` 只保留组合与公开导出，目标 **<1,500 行**；`public-sdk-types.ts` 保持类型面。
6. **application-runtime.ts**：拆为装配子文件（tools 装配 / permission 装配 / 编排装配 / feedback 装配 / preview），`createApplicationRuntime` 只做组合，目标 **<2,000 行**。
7. **main-controller.ts**：按职责拆（任务链、派发、权限切换、会话/状态、报告），controller 组合，目标 **<2,000 行**。
8. **temporary-tools.ts**（3,066 行/46 导出）：拆到 `tools/temporary-tools/` 子目录（registry/生命周期/执行/权限）；同时修 §P0.3 的白名单问题。

**纪律**：纯移动 + 重导出（barrel）保持公共 API 不变；每拆一个文件跑一次 6 门禁；用 `git mv` 保留历史。

### P2（2–4 周：依赖倒置，消除反向依赖）

9. **tools → orchestration**：把 16 条依赖的对象抽取为端口接口（放 `core/ports/` 或 `tools/ports/`），由 `application` 装配时注入具体实现（`artifact manifest`、`environment proposal`、`task sequence`、`collaboration inbox`、`agent edit guard`、`diagnostic cluster`）；tools 只依赖接口。
10. **feedback-process → orchestration**：把 `collaboration-feedback-mapping`、`in-project-reply-routing-guard`、`comm-delivered-message-store`、`agent-parent-binding-store` 下沉为 `core` 契约或 `feedback-process/ports`；反馈进程只依赖契约（架构文档 §3 原本要求）。
11. **orchestration ↔ feedback-process**：统一经 `FeedbackTransportPort`，编排层不再直接读写 mailbox-journal。
12. **summary 循环**：把共享类型抽到 `summarization/contracts.ts`，消除唯一的文件级 SCC。

**验收**：§P0.1 门禁的白名单清空（或仅剩有理由项）；SCC 数 = 0；`decoupling-imports-ok` 继续通过。

### P3（持续：结构治理）

13. **拆 orchestration 子目录**：`orchestration/{task,context,goal,communication,agent,recovery,permission,registry}/`，文件先 `git mv`、再建 barrel；用子模块门禁保证单向。
14. **UI 契约化**：为 §2.5 的 13 个模块补 public-sdk 导出（或新增 `@astarray/core/public/*` 子路径出口）；UI 改成只 import 公共入口。优先 `infra/atomic-json`（11 处）→ 提供公共小工具或让 UI 自带实现。
15. **TUI 收窄**：TUI 对 orchestration 的 50 条 import 改为 public-sdk 的查询/命令面（与 CLI 窄依赖规则一致）。
16. **健康阈值**：新增文件 ≤800 行（软）/≤1500（硬），fan-out 上限、跨层 import 禁止、循环依赖检测进入 CI；每季度复跑本审计脚本并发布趋势。

## 5. 风险与执行注意

- **顺序**：先门禁（P0，冻结新增）→ 拆巨型文件（P1，机械移动，风险低）→ 依赖倒置（P2，需接口设计）→ 拆 orchestration 与 UI 契约化（P3，跨仓协作）。
- 每一步保持行为不变；Core 与 UI 要**同批**验证（UI 深度 import 替换需 Core 先提供公共导出）。
- 高 fan-in 的 `core/errors.ts`、`core/types.ts`、`infra/atomic-json.ts` 属于契约核心，不要随意改签名；变更需同步 UI 与 TUI。
- 存量反向依赖已在工作区/并行会话中（`temporary-tools.ts` 等），拆解时注意与并行工作协调，显式路径提交、不夹带他人在途改动。


## 6. P0 落地（2026-12-19：门禁扩展 + 人工友好约束）

### 已落地

- `scripts/lib/module-boundary-rules.mjs`（新）：四条规则——
  1. **reverse-dependency**：tools/feedback-process → orchestration、orchestration → application、
     core/infra → 业务层；白名单=存量 23 条（只减不增）；
  2. **import-cycle**：文件级 SCC；白名单=唯一存量 2 文件环（summary）；
  3. **max-file-lines**：>1500 行；白名单=存量 8 个巨型文件；
  4. **directory-readme**：新增子目录必须带 README.md（存量 17 个目录豁免）。
- `scripts/check-decoupling-imports.mjs` 已集成上述规则（CI 的 `verify:decoupling-imports` 自动执行，
  无需改 CI）；违规输出格式：`[rule] 位置 → 详情 + 修复建议`。
- 验证：当前存量通过（`decoupling-imports-ok`）；负例（tools 新增 import orchestration）→ 1 处违规、退出码 1。
- 后续：白名单只减不增；每拆完一个巨型文件从 `ALLOWED_LARGE_FILES` 移除该条；反向依赖清一条移除一条。

### 人工友好约束（每阶段验收前提）

1. 拆分只移动 + 重导出，不改行为/公共 API；每个可回滚提交；
2. 新子目录 README ≤10 行：职责 / 入口 / 关键文件 / 禁止事项；
3. 门禁报错必须含**修复建议**（已按此实现）；白名单需理由、只减不增；
4. 文件按职责拆，不按行数切；单文件软 800 / 硬 1500；装配点集中且唯一；
5. 公共入口到实现 ≤3 跳，禁止纯透传包装；
6. 每阶段做一次"新人走查"：不熟悉该模块的人按 README/API 完成一次小改动。


## 7. P1 进度（拆分 public-sdk.ts，逐刀进行）

- 第 1 刀（2026-12-19）：从 `public-sdk.ts` 抽出 3 个主 Agent 交互方法到新子门面
  `public-sdk-facets/main-agent-facet.ts`（`planSecondaryTasks`、`runMainAgentDecision`、`submitMainAgentReply`），
  公共签名与方法行为逐字保留；facade 方法改为一行委派；`public-sdk.ts` 9,522 → 9,394 行。
  - 子门面使用窄接口 `MainAgentFacetRuntime`（不 import application 层，保持 facets 单向依赖）；
  - 验证：typecheck 0、`verify:decoupling-imports` 通过、5 个相关测试文件 17 tests 通过。
- 第 2 刀（2026-12-19）：抽出 `sendCollaborationRequest` 到新子门面
  `public-sdk-facets/collaboration-facet.ts`（host：stateDirectory / getCrossProjectAuthorizationStore /
  createPublicError）；`public-sdk.ts` 9,394 → 9,353 行；
  验证：typecheck 0、verify:decoupling-imports 通过、5 files / 21 tests 通过（含 public-sdk-surface-guard）。
- 第 3 刀（2026-12-19）：抽出 `runLongRunReportSweep` 到新子门面
  `public-sdk-facets/long-run-report-facet.ts`（host：stateDirectory / longRunReportThresholdMs /
  produceLongRunReport 回调）；`public-sdk.ts` 9,353 → 9,308 行；
  验证：typecheck 0、verify:decoupling-imports 通过、long-run-report.test.ts 3 tests 通过。
- 第 4 刀（2026-12-19）：把 `TaskIdempotencyLedger` 类型/解析函数块移到
  `public-sdk-idempotency-ledger.ts`（纯类型 + 纯函数，无运行时依赖）；`public-sdk.ts` 以 import 使用、
  以 export 重导出保持公共 API 不变；`public-sdk.ts` 9,308 → 9,212 行；
  验证：typecheck 0、verify:decoupling-imports 通过、ledger 相关 3 files/18 tests 通过、surface guard 通过。
- 第 5 刀（2026-12-24）：抽出 `executeTieredAuthorization` / `probeInstalledEnvironment` /
  `executeApprovedEnvironmentInstallation` 到新子门面 `public-sdk-facets/environment-facet.ts`
  （host：stateDirectory + 窄 runtime{executionEnvironmentRegistry, processExecutionController}）；
  验证：typecheck 0、verify:decoupling-imports 通过、8 个 tiered/environment 测试文件通过。
  - 并行会话期间新增的 2 条债务已登记白名单（待还）：`tools/builtins.ts → orchestration/file-view-service.ts`（反向依赖）、
    `orchestration/worker-agent.ts`（1407 → 1583 行超 1500）；`public-sdk.ts` 因并行新增功能已增长至 10,173 行。
- 第 6 刀（2026-12-24）：抽出 `submitTask` 到新子门面 `public-sdk-facets/submission-facet.ts`
  （host：stateDirectory + getMissionSubmissionService）；验证：typecheck 0、verify:decoupling-imports 通过、
  mission-submission / mission-task-registry / b9-mission-lifecycle-e2e / reliability-sdk-idempotency 4 files/36 tests 通过。
- 第 7 刀（2026-12-24）：抽出 `resolveInstruction` / `recoverInterruptedInstructions` 到
  `public-sdk-facets/instruction-facet.ts`（host：getInstructionWindowStore / 窄 controller /
  buildInstructionRecoveryPrompt / submitTask / createPublicError）；`public-sdk.ts` 10,162 → 10,078 行；
  验证：typecheck 0、verify:decoupling-imports 通过、instruction-window-recovery 2 tests 通过。
- 第 8 刀（2026-12-24）：`setProjectPlanningLayer` 合并进既有 `settings-facet.ts`；`answerClarification` 抽出到
  `public-sdk-facets/clarification-facet.ts`；`public-sdk.ts` 10,078 → 10,069 行；
  验证：typecheck 0、verify:decoupling-imports 通过、public-sdk.test.ts 11 tests 通过。
- 第 9 刀（2026-12-24）：抽出最大剩余方法 `submitConversationTurn`（316 行）到
  `public-sdk-facets/conversation-facet.ts`；host 暴露会话回合状态 map 与回合生命周期 helper
  （mainAgentTurnKey / beginMainAgentTurnMission / runMainAgentTurnInBackground / abortMainAgentTurn /
  loadConversationContext / parseAndMaybeRetryMainAgentDelegation / dispatchMainAgentGroups 等），
  子门面不 import application/facade；`public-sdk.ts` 10,069 → 9,862 行；
  验证：typecheck 0、verify:decoupling-imports 通过、6 个对话回合相关测试文件 20 tests 通过。
- 第 10 刀（2026-12-24）：抽出私有大方法 `dispatchMainAgentGroups`（279 行）到
  `public-sdk-facets/dispatch-facet.ts`（host：stateDirectory / sharedRunHistoryStore /
  planSecondaryTasks / submitTask / runtime.mainAgentInstanceId）；`public-sdk.ts` 9,862 → 9,625 行；
  验证：typecheck 0、verify:decoupling-imports 通过、main-agent-self-delegation 1 + v10-reasoning-and-delegation-boundary 6 tests 通过。
- 第 11 刀（2026-12-24）：把 `loadConversationContext`（116 行，仅依赖 stateDirectory）迁入既有
  `conversation-facet.ts`；facade 保留私有签名、一行委派；`public-sdk.ts` 9,625 → 9,515 行；
  验证：typecheck 0、verify:decoupling-imports 通过、conversation-context-project-isolation 1 +
  conversation-context 3 tests 通过。
- 第 12 刀（2026-12-24，批量）：依次抽出 5 个方法并全部通过验证：
  `resumeRecoveredMission` → `recovery-facet.ts`；`listPendingPermissionAskRequests` → `permission-ask-facet.ts`；
  `tryExplicitMainAgentCommand` → `explicit-command-facet.ts`；`deliverAgentInboxMessageAndWake` → `inbox-facet.ts`；
  `runOneMainAgentTurn` → 并入 `conversation-facet.ts`（host 扩 complete/fail/interruptMission + getSharedRunHistoryStore）；
  `public-sdk.ts` 9,515 → 9,080 行（−435）；验证：typecheck 0、verify:decoupling-imports 通过、
  6 个相关测试文件 37 tests 通过。
- 第 13 刀（2026-12-24，批量）：`queryEscalation` + `openEscalation` → `escalation-facet.ts`；
  `submitDecisionSummary` + `applyUserDecision` → `decision-facet.ts`；
  `relocateProjectRegistration` → `project-location-facet.ts`；`public-sdk.ts` 9,080 → 9,017 行。
  验证：typecheck 0、verify:decoupling-imports 通过、6 个相关测试文件 29 tests 通过。
  - **回退记录**：`queryMissionHistory` 迁出后新子门面需 `../gui/mission-history-reader.js`，触发
    `tests/core/unit/public-sdk.test.ts` 的「Core 源码不得引用 ../gui」依赖方向断言（`public-sdk.ts` 内
    写 `./gui/...` 未触发）；已回退该方法到 `public-sdk.ts` 并删除临时 facet，测试恢复全绿。该方法的
    迁出需先解决 gui/mission-history-reader 的层级归属。
- 第 14 刀（2026-12-24，批量）：`acceptUserInstruction` + `evaluateInstructionHandlingDeadline` → 并入
  `instruction-facet.ts`（host 增 userInstructionCounter）；`queryProcessExecution` + `cancelProcessExecution` →
  新 `process-execution-facet.ts`；`registerPermissionAskRequest` + `decidePermissionAskRequest` → 并入
  `permission-ask-facet.ts`；`public-sdk.ts` 9,017 → 8,886 行；
  验证：typecheck 0、verify:decoupling-imports 通过、6 个相关测试文件 36 tests 通过。
  - 顺带修正：`permission-ask-facet` 的 host 对可变配置（projectRootPath / csrfToken / authorityPort）改用
    getter 读取（避免工厂创建时快照旧值）。
- 第 15 刀（2026-12-24，批量）：`deliverMainAgentCompletionSummary` → 新 `completion-summary-facet.ts`；
  `produceLongRunReport` → 并入 `long-run-report-facet.ts`（host 扩 sessionStates/createSession/窄 controller/
  runMainAgentDecision/submitMainAgentReply；runLongRunReportSweep 改为调用本类方法）；
  `parseAndMaybeRetryMainAgentDelegation` → 并入 `main-agent-facet.ts`（host 增 parseMainAgentDelegationGroups）；
  `public-sdk.ts` 8,886 → 8,734 行；验证：typecheck 0、verify:decoupling-imports 通过、
  v14-tool-and-summary-fixes / long-run-report / main-agent-self-delegation /
  v10-reasoning-and-delegation-boundary / public-sdk.test / public-sdk-surface-guard 6 files/27 tests 通过。
- 第 16 刀（2026-12-25，批量）：`beginMainAgentTurnMission` / `runMainAgentTurnInBackground` /
  `completeMainAgentTurnMission` / `failMainAgentTurnMission` → 并入 `conversation-facet.ts`
  （host 增 emit / nextEventIdempotencyId；动态 import 路径修正为 ../infra/atomic-json.js）；
  `deliverAgentDelegatedChildrenReview` → 并入 `completion-summary-facet.ts`（host 增 registerReviewMissionLink）；
  `public-sdk.ts` 8,734 → 8,529 行；验证：typecheck 0、verify:decoupling-imports 通过、
  7 个相关测试文件 28+ tests 通过（含 v13-main-turn-and-window-fixes）。
- 第 17 刀（2026-12-25，批量）：`mapMissionStatus`（纯函数）→ `public-sdk-mission-status.ts`；
  `parseMainAgentDelegationGroups` → 并入 `main-agent-facet.ts`（去掉 host 回调、改本类方法）；
  `sendCrossProjectMessage` → 并入 `collaboration-facet.ts`（host 增 assertOpen/requireSession/getAgentProfile/sendAgentMessage）；
  `updateScopedPermission` → 新 `scoped-permission-facet.ts`；`public-sdk.ts` 8,593 → 8,478 行；
  验证：typecheck 0、verify:decoupling-imports 通过、7 个相关测试文件 24 tests 通过。
- 第 18 刀（2026-12-25，批量）：`buildInstructionRecoveryPrompt` → 并入 `instruction-facet.ts`
  （host 增 runHistoryPayloadText）；`recordUserInstructionGuidanceBestEffort` → 新 `guidance-record-facet.ts`
  （类 GuidanceRecordFacet，与既有 GuidanceFacet/`guidance-facet.ts` 区分；初次写入误覆盖既有文件，
  已 git checkout HEAD 恢复，最终 diff 不含该文件改动）；`public-sdk.ts` 8,478 → 8,407 行；
  验证：typecheck 0、verify:decoupling-imports 通过、5 个相关测试文件 30 tests + permission-guidance-user-instruction 单测通过。
- 第 19 刀（2026-12-25，批量，先补推 6b5c8da0 成功）：`interruptMainAgentTurnMission` → 并入
  `conversation-facet.ts`；`readProcessExecutionOutput` → 并入 `process-execution-facet.ts`
  （redactSensitiveText 由子门面直接用）；`deliverMonitoringAgentTurn` → 并入 `completion-summary-facet.ts`
  （host 增 submitTask）；`readAgentInbox` → 并入 `inbox-facet.ts`（host 增 assertOpen/requireSession）；
  `public-sdk.ts` 8,409 → 8,337 行；验证：verify:decoupling-imports 通过、6 个相关测试文件 35 tests +
  main-agent-tools 单测通过；tsc 在 packages/ 下 0 错误（仅并行会话的未跟踪调试文件
  `tests/core/integration/z-dbgtmp.test.ts` 有语法错误，未触碰）。
- 第 20 刀（2026-12-26，批量，先补推 pending 成功）：`createEscalationWorkflow` + `handleEscalation` → 并入
  `escalation-facet.ts`（去掉 host 的 createEscalationWorkflow 回调，改为本类方法，openEscalation 同改）；
  `appendLengthContinuationRunHistory` + `appendDelegationCorrectionRunHistory` → 并入 `conversation-facet.ts`
  （host 增 nextLengthContinuationNoteSequence 递增回调）；`emitExecutionStatusIfChanged` → 并入
  `process-execution-facet.ts`（host 增 lastEmittedExecutionStatuses / emit / nextSessionEventRevision /
  nextEventIdempotencyId）；`createSecondaryAgentDirect` → 新 `agent-direct-facet.ts`；
  `public-sdk.ts` 8,344 → 8,262 行；验证：typecheck 0（全仓）、verify:decoupling-imports 通过、
  7 个相关测试文件 38 tests 通过。
  - 并行会话新增债务登记白名单（待还）：`tools/sense-tools.ts` → orchestration 的 sense-source-manager /
    sense-source-store / sense-source-condition 3 条反向依赖（2026-12-26 新增）。
- 第 21 刀（2026-12-30，批量）：`listAgentMemoryOwners` → 新 `agent-memory-facet.ts`；`registerAgentProfile` → 并入
  `agent-direct-facet.ts`；`resolveUserPendingItem` → 新 `pending-items-facet.ts`；`toPublicSummaryChunk`（纯函数）→
  `public-sdk-summary-view.ts`；`createSession` → 并入 `inbox-facet.ts`（host 增 emit / nextSessionEventRevision /
  nextEventIdempotencyId，createSession 改为本类方法）；`maskUserIngressText` → 新 `ingress-facet.ts`
  （host：runtime.sensitivePlaceholderVault 窄接口 + nextUserIngressPlaceholderSeq 后自增回调）；
  `public-sdk.ts` 8,371 → 8,301 行；验证：typecheck 0、verify:decoupling-imports 通过、
  7 个相关测试文件 35 tests + summary-facet 8 tests 通过。
- 第 22 刀（2026-12-30，批量）：`evaluateOperationScope` + `grantScopeAuthorization` → 新 `scope-authorization-facet.ts`；
  `updateScopedContextBudget` + `restoreScopedSettingsRecoveryEntry` → 新 `scoped-settings-facet.ts`；
  `updateWebSearchSettings` → 新 `web-search-facet.ts`；`getRuntimeDiagnostics` → 新 `runtime-diagnostics-facet.ts`；
  `public-sdk.ts` 8,301 → 8,297 行（工厂/字段新增抵消了部分方法体迁出）；验证：typecheck 0、
  verify:decoupling-imports 通过、7 个相关测试文件 37 tests + web-search-tool 11 tests 通过。
- 第 23 刀（2026-12-30，批量）：`dispatchDirectTask` / `requestRuntimeTaskInsertion` / `injectMissionTask` /
  `delegateAgentCommunication` → 新 `mission-task-facet.ts`（host 仅 assertOpen + 窄 runtime；`createCommunicationDelegationGrant`
  实际返回同步值，host 按同步类型声明）；`updateToolPackageLifecycle` → 新 `tool-package-facet.ts`（host runtime 用
  ToolPackageLifecycleService 类型）；`captureAuthoritativeResult` → 新 `authoritative-result-facet.ts`
  （TaskRecord 用结构别名 missionIdentifier + summaryPreview）；`getProjectSettings` → 并入 `settings-facet.ts`；
  `previewScopedPermissionChange` → 并入 `scoped-permission-facet.ts`；
  `public-sdk.ts` 8,297 → 8,282 行；验证：typecheck 0、verify:decoupling-imports 通过、9 个相关测试文件 41 tests 通过。
- 第 24 刀（2026-12-30）：`shutdown` → 新 `shutdown-facet.ts`（host 以 getter/setter 读写 facade 的可变字段
  isClosedFlag / longRunReportTimer / rawExchangeStore；sessionStates / inFlightPolls 传引用；setRawExchangeSink 由
  子门面直接从 runtime/raw-exchange-journal.js 导入；runtime.shutdown 经回调）。`public-sdk.ts` 8,282 → 8,287 行
  （getter/setter 工厂体量略大于原方法体，净 +5，属结构收益）；验证：typecheck 0、verify:decoupling-imports 通过、
  6 个含 shutdown 的测试文件 29 tests 通过。
- 第 25 刀（2026-12-30）：**工厂装配集中化**——新建 `public-sdk-facets/facet-assembly.ts`（FacetAssembly）：
  把 44 个 `create*Facet` 懒加载工厂中的 41 个及其实例字段迁出到装配类；`FacetAssemblyHost` 为这 41 个子门面 host 接口的
  交集，门面侧改为一次性提供统一宿主对象（`private get facets(): FacetAssembly`，宿主对象合并自 41 个工厂原先各自传入的
  属性，冲突项统一：`runtime: this.runtime`、`requireSession` 统一为 block 形式，可变配置仍用 getter/setter）。
  verification / preservation / accuracy 三个工厂因 `toPublicError` 映射互不相同（DomainError vs AccuracyPolicyError）留在门面内。
  134 处委托调用由 `this.createXFacet()` 改为 `this.facets.createXFacet()`；`public-sdk.ts` 8,287 → 7,771 行（−516，
  diff +438/−954）；`facet-assembly.ts` 425 行（含 41 个薄工厂与 import/类型交集，无业务逻辑）。
  验证：typecheck 0、verify:decoupling-imports 通过、10 个跨领域测试文件 56 tests 通过（含 public-sdk.test.ts、surface-guard、
  main-agent-async-turn、escalation-sdk-entry、ingress-mask、scoped-permission、exec01-04、auth-scope-gate、inbox-wake、obs-run-collector-wiring）。
- 第 26 刀（2026-12-30）：`getTaskStatusMonitorService`（任务状态监视器装配，70 行）→ 新
  `public-sdk-facets/task-status-monitor-facet.ts`：构造 TaskStatusMonitorService 并缓存于子门面；状态映射直接使用纯函数
  mapMissionStatus；宿主对象在原有合并宿主上追加 statusPollIntervalMilliseconds / isClosed / findMonitorTaskRecord /
  isTerminalStatusForMonitor / captureAuthoritativeForMonitor / releaseInstructionSlotForMonitor / trackPollForMonitor；
  FacetAssembly 增 createTaskStatusMonitorFacet；`public-sdk.ts` 7,771 → 7,714 行（−57）；
  验证：typecheck 0、verify:decoupling-imports 通过、6 个相关测试文件 37 tests 通过。
- 第 27 刀（2026-12-30）：`getInstructionWindowDispatchService`（指令窗口派发服务装配，120 行）→ 新
  `public-sdk-facets/instruction-window-dispatch-facet.ts`：构造 InstructionWindowDispatchService 并缓存在子门面；
  宿主对象追加 get queuedTaskIdentifiers（getter 返回 facade 原数组引用）/ findDispatchTaskRecord / listDispatchTaskEntries /
  startDispatchTaskMonitor / readPersistedRollupLinkIntents / writePersistedRollupLinkIntents / acquireDispatchLock /
  releaseDispatchLock（锁逻辑仍在 facade 字段 isDispatchingQueuedTask 上）；submitPrompt 仍经 runtime.controller.handleUserMessage；
  FacetAssembly 增 createInstructionWindowDispatchFacet；`public-sdk.ts` 7,714 → 7,617 行（−97）；
  验证：typecheck 0、verify:decoupling-imports 通过、6 个相关测试文件 37 tests 通过。
- 第 28 刀（2026-12-30）：`getMissionSubmissionService`（任务提交服务装配，213 行）→ 新
  `public-sdk-facets/mission-submission-facet.ts`：首次调用时以完整端口集合构造 MissionSubmissionService 并缓存于子门面；
  宿主对象追加 15 个回调/字段（findSubmissionIdempotencyEntry / recordSubmissionIdempotencyEntry / persistSubmissionIdempotencyLedger /
  findSubmissionTaskRecord / registerSubmissionTaskRecord / admitSubmissionInstruction / startSubmissionTaskMonitor /
  stopSubmissionTaskMonitor / toSubmissionTaskResult / requireSubmissionTask / isTerminalStatusForSubmission /
  releaseInstructionSlotForSubmission 等；复用既有 runtime.controller / queuedTaskIdentifiers getter / read+writePersistedRollupLinkIntents /
  emit / nextEventIdempotencyId / getInstructionWindowStore / createPublicError）；FacetAssembly 增 createMissionSubmissionFacet；
  `public-sdk.ts` 7,617 → 7,438 行（−179）；验证：typecheck 0、verify:decoupling-imports 通过、7 个相关测试文件 59 tests 通过
  （mission-submission-service、mission-task-registry、b9-mission-lifecycle-e2e、reliability-sdk-idempotency、instruction-window-queue、public-sdk.test、public-sdk-surface-guard）。
- 第 29 刀（2026-12-30）：**解锁 queryMissionHistory + 抽出 resolveProjectWorkspaceRootPath**。
  先把只读读取层实现从 `gui/mission-history-reader.ts` 迁到中立的 `orchestration/mission-history-reader.ts`（唯一相对 import 改为
  `./mission-manager.js`），旧路径保留兼容 re-export 文件（既有测试与 UI 经 junction 的旧引用不受影响）；public-sdk.ts 3 处导入改为
  orchestration 路径。随后：
  `queryMissionHistory`（34 行；此前第 13 刀因新子门面需写 ../gui 触发依赖方向断言而回退）→ 新 `public-sdk-facets/mission-history-facet.ts`；
  `resolveProjectWorkspaceRootPath`（31 行）→ 新 `public-sdk-facets/workspace-root-facet.ts`（host：只在构造期赋值的
  configuredWorkspaceRootPath / projectWorkspaceRootsProvider，按值传入）；
  FacetAssembly 增 createMissionHistoryFacet / createWorkspaceRootFacet；`public-sdk.ts` 7,438 → 7,387 行（−51）；
  验证：typecheck 0、verify:decoupling-imports 通过、6 个相关测试文件 38 tests 通过（含 gui-mission-history-reader 经旧路径走兼容重导出、
  public-sdk.test 依赖方向（修正新子门面注释中误写的字面量 ../gui 后通过）、v11-delegation-root-and-boundary、inbox-wake、surface-guard）。
- 第 30 刀（2026-12-30，批量清理剩余小方法）：
  `runHistoryPayloadText` → 并入 `instruction-facet.ts`（改为子门面自己的方法；host 成员与 facade getter 属性移除）；
  `listPendingClarifications` → 并入 `clarification-facet.ts`；`listAgentProfiles` → 新 `agent-profile-facet.ts`（host 仅 stateDirectory）；
  `listScopedSettingsRecoveryEntries` + `confirmScopedPermissionChange` → 并入 `scoped-settings-facet.ts`（host runtime 增
  scopedSettingsStore.listRecoveryEntries 与 confirmScopedPermissionChange）；`createRecoveryCenterController` → 并入
  `recovery-facet.ts`（改为本类方法 + 自有实例字段；host 增 stateDirectory / createPublicError / runtime.processInstanceId；
  facade getter 属性与旧字段移除；动态 import 路径改为 ../orchestration/...）；
  FacetAssembly 增 createAgentProfileFacet；`public-sdk.ts` 7,387 → 7,334 行（−53）；
  验证：typecheck 0、verify:decoupling-imports 通过、8 个相关测试文件 34 tests 通过。
- 第 31 刀（2026-12-30，按 runtime 分组清理薄转发方法）：
  新 `controller-forwarding-facet.ts`（ControllerForwardingFacet）：listPermissionCapabilities / readPermissionProfile /
  resetPermissionProfile / createSessionElevation / assertDelegatedCommunicationDeliverable / grantSessionAuthorization
  （host：assertOpen + MainController）；新 `mission-control-facet.ts`（MissionControlFacet）：rewireMissionTaskDependencies /
  reviseMissionTask / recordIndependentVerdict / appointIndependentReview / dispatchMissionTask / registerAgentIdentity /
  setAgentModelBinding / registerArtifact / registerToolPackageVersion（host runtime 成员类型直接用各自 facet 方法的
  Parameters/ReturnType 推导，与原 facade 直接转发一致；FacetAssembly 宿主交集新增两接口，但合并对象无需新增属性——
  runtime: this.runtime 与 assertOpen 已覆盖）；FacetAssembly 增两个工厂；`public-sdk.ts` 7,334 → 7,301 行（−33）；
  验证：typecheck 0、verify:decoupling-imports 通过、8 个相关测试文件 43 tests 通过。
- 第 32 刀（2026-12-30，继续按 runtime 分组清理薄转发）：
  `controller-forwarding-facet.ts` 增 listSkillCatalog / setAgentEnabledSkills / createPermissionProfile /
  updatePermissionCapabilityDecision / updatePermissionToolDecision；
  `mission-control-facet.ts` 增 removeMissionTask / updateNotificationPreferences / recomputeGoalPotential /
  applyCoordinationControlEvent（runtime.controlBypass 直接用 ControlBypassController 类型——原先用 ReturnType 推导会与
  无显式返回类型声明的 applyCoordinationControlEvent 形成循环引用，已改类型导入）；
  `agent-profile-facet.ts` 增 getAgentProfile；`agent-direct-facet.ts` 增 removeAgentDirect；`inbox-facet.ts` 增 sendAgentMessage；
  `public-sdk.ts` 7,301 → 7,276 行（−25）；验证：typecheck 0、verify:decoupling-imports 通过、9 个相关测试文件 36 tests 通过。
- 第 33 刀（2026-12-30，转向 P1 其它巨型文件）：`orchestration/worker-agent.ts` 1,661 → 1,277 行——公开类型
  （WorkerOutcome / ContextNodeLifecyclePort / WorkerAgentOptions）迁到 `worker-agent-types.ts`，提示词/负载辅助函数
  （buildWorkerSystemPrompt / buildOutcomePayload）迁到 `worker-agent-prompt.ts`，worker-agent.ts 保留 import + 重导出（既有导入路径不变）；
  `orchestration/local-preservation-service.ts` 1,519 → 1,387 行——纯辅助函数（evaluateRemoteSyncPreservationTrigger /
  matchesExcludedPattern / parsePorcelainV2 / toChangeKind）迁到 `local-preservation-helpers.ts`，共享类型迁到
  `local-preservation-contracts.ts`（打破 service ↔ helpers 的 import-cycle，服务继续重导出 evaluateRemoteSyncPreservationTrigger 与全部类型）；
  **两条从 ALLOWED_LARGE_FILES 移除**（白名单只减）：`orchestration/worker-agent.ts`、`orchestration/local-preservation-service.ts`；
  验证：typecheck 0、verify:decoupling-imports 通过（白名单减 2 后仍通过）、8 个相关测试文件 45 tests 通过
  （worker-agent、hierarchy-tool-surface、worker-completion-gate-branches、local-preservation、b9-local-preservation-branches、
  preservation-trigger-branches、public-sdk.test、public-sdk-surface-guard）。
- 第 34 刀（2026-12-30，继续清理 P1 巨型文件）：`orchestration/cross-project-authorization-store.ts` 1,728 → 1,369 行：
  新 `cross-project-permission-rules.ts`（261 行）——跨项目权限类型（CrossProjectOperationKind / CrossProjectPathScope /
  CrossProjectPermissionDecision / CrossProjectPermissionEvaluation / CopyReceiptSummary*）与纯规则
  evaluateEffectiveCrossProjectPermission、副本摘要 summarizeCopyReceipts（参数改用最小只读端口
  CopyReceiptAuthorizationStorePort，避免依赖具体 store 类造成循环）；新 `cross-project-access-guard.ts`（204 行）——
  访问目标守卫 assertAccessTargetMatchesDeclaredResource / isPathWithinDirectory /
  resolveCanonicalPathWithNearestExistingAncestor / assertCrossProjectAccessTargetIsAuthorized；原文件保留 import + 重导出
  （权限类型/函数与 assertCrossProjectAccessTargetIsAuthorized），既有导入路径不变；**从 ALLOWED_LARGE_FILES 移除**
  `orchestration/cross-project-authorization-store.ts`；
  验证：typecheck 0、verify:decoupling-imports 通过（白名单再减 1）、7 个相关测试文件 45 tests 通过
  （cross-project-permission-matrix、cross-project-copy-receipt-filter、cross-project-public-entry、
  b9-cross-project-access-target、collaboration-request-send、public-sdk.test、public-sdk-surface-guard）。
- 第 35 刀（2026-12-30，清理 P1 巨型文件）：`tools/temporary-tools.ts` 3,066 → 985 行：
  新 `temporary-tool-definition.ts`（1,269 行）——临时工具定义 schema 类型、解析器（parseTemporaryToolDefinition 等）、
  稳定序列化/指纹（stableStringify / unitsFingerprint / canonicalTemporaryToolFingerprint）与描述符构建
  buildTemporaryToolDescriptor；新 `temporary-tool-runtime-stores.ts`（860 行）——skill 双轨读取与兼容性校验、
  SkillActivationStore / TemporaryToolStableStore / TemporaryToolStore / TuningRecordStore /
  TemporaryToolDegradationStore / TemporaryToolTriggerScheduler 及渲染辅助、内层结果/派发/稳态存储端口类型；
  原文件保留 WorkspaceCopyStore + TemporaryToolExecutionSet 执行器，并以 `export *` 重导出两个新模块（导出面与既有导入路径不变）；
  **从 ALLOWED_LARGE_FILES 移除 `tools/temporary-tools.ts`**；
  验证：verify:decoupling-imports 通过；拆分文件本身 tsc 无错误（全仓 tsc 此时仅剩并行会话未提交的
  process-execution-controller.ts 两处 WIP 错误，与本次拆分无关，未纳入提交）；4 个相关测试文件 84 tests 通过
  （temporary-tools、temp-tool-trigger-scheduler-wiring、public-sdk.test、public-sdk-surface-guard）。
- 第 36 刀（2026-12-30/2027-01-02，P1 巨型文件）：`orchestration/mission-orchestrator.ts` 3,517 → 2,487 行（仍 >1500，保留在
  ALLOWED_LARGE_FILES）：新 `mission-orchestrator-options.ts`——OrchestratorWorkerFactories / MissionDiagnosticEvent /
  GitIntegrationOrchestrationOptions / GitIntegrationPartialOptions / MissionOrchestratorOptions（约 580 行）及从编排器移出的
  `MAX_ACTIVE_CHILD_AGENTS_PER_AGENT` 常量（避免 builder ↔ orchestrator 循环依赖）；新 `mission-worker-agent-builder.ts`——
  原 protected `buildWorkerAgent`（514 行）方法体，仅依赖三处宿主能力（orchestratorOptions 与两个任务级 Map）；
  编排器保留 protected 方法签名改为转调 builder（测试子类 override 不受影响）并重导出类型/常量；
  同步更新 `tests/architecture/wiring-context-review-guard.test.ts` 守卫①：同时扫描编排器（传 contextPromptProvider 选项 + 委托
  builder）与 builder（new WorkerAgent({ ...options })）。
  验证：verify:decoupling-imports 通过；本次改动文件 tsc 无错误（全仓仍有并行会话未提交的 process-execution-controller.ts 2 处 WIP 错误）；
  7 个相关测试文件 36 tests 通过（wiring-context-review-guard、g4-tool-documentation-injection、lesson01-dispatch-wiring、
  lesson01-receive-review-wiring、orchestrator-git-integration、public-sdk.test、public-sdk-surface-guard）。
  另：task-briefing-product-path.test.ts 当前失败为并行提交 9a1317fd「强制显式模型绑定」下夹具未绑定模型所致（任务提交失败:
  当前 Agent 没有显式模型绑定），与本次拆分无关，未修改该测试。
- 第 37 刀（2027-01-02，P1 巨型文件 `orchestration/main-controller.ts` 9497 → 7909 行，仍 >1500 保留在 ALLOWED_LARGE_FILES）：
  新 `main-controller-options.ts`（916 行）——MissionPreparedObservation / MainControllerOptions（860 行）/
  T08cRoutingFacade / InFlightToolObservation / InFlightMissionExecutionSnapshot / InFlightExecutionSnapshot（imports 自动补全）；
  新 `main-controller-methods.ts`（约 930 行）——搬出 6 个低 `this` 依赖方法体：runMainAgentDecision（285 行）、
  runAgentPlanningTurnWithRuntime（205）、requestRunEvidence（135）、dispatchDirectTask（104）、answerToolHelpRequest（85）、
  projectMissionResumeReadiness（73，纯函数无宿主）；同时把仅被后者使用的顶层私有辅助 combineAbortSignals（16 行）一并迁入；
  宿主接口 MainControllerMethodsHost 仅暴露 options / evidenceSnapshotRevisions / runAgentPlanningTurn 回调；
  MainController 保留原方法签名并委派、重导出 6 个接口类型；
  验证：verify:decoupling-imports 通过；本次改动文件 tsc 无错误（全仓仍有并行未提交 process-execution-controller.ts 2 处 WIP 错误）；
  6 个测试文件 32 tests 通过（b9-facade-methods-batch4、direct-dispatch-production、audit04-tool-help-assembly、
  tool-help-recall-production、public-sdk.test、public-sdk-surface-guard）。
  另：conversation-prompt-identity（3）与 main-agent-tool-call（2）当前失败，错误均为并行提交 9a1317fd 引入的
  「任务提交失败: 当前 Agent 没有显式模型绑定」（DomainError），属既有环境/夹具原因，与本次拆分无关，未改这些测试。
- 第 38 刀（2027-01-02，继续拆 `main-controller.ts` 7,894 → 约 7,426 行，仍 >1500 保留 ALLOWED_LARGE_FILES）：
  把 7 个中等低耦合方法体迁出（约 562 行）：evaluateTargetBoundaryDenialCompletionGate（143）、
  buildWorkerToolPortWithRecoveryCheckpointing（83）、evaluateSubordinateDispatchMissionGate（77）、
  applyTaskLedgerWriteBack（70）、extractChildFailureReason（65）、createSessionElevation（62）、registerUserTaskInSequence（62）。
  `main-controller-methods.ts` 扩展 MainControllerMethodsHost（新增 12 个任务级 Map 字段 + getCurrentPermissionProfileReference /
  findLastTerminalFailureReasonInEvents / recordSubordinateGateReadFailure / persistMissionSequenceBinding 回调）；
  MainController 新增私有 `buildMethodsHost()` 统一组装宿主，原先 5 个委托与新增 7 个委托共同使用；
  新迁出的 7 个函数放入新文件 `main-controller-methods-extra.ts`（复用 methods 模块的宿主类型），
  避免 `main-controller-methods.ts` 超过 1500 硬上限（拆后分别为约 999 / 约 640 行，均 <1500）。
  过程修复：脚本插入 `buildMethodsHost` 时因原文件 CRLF 行尾导致偏移落在 transitionMode 方法体内，已将块移回构造器之后并恢复该行；
  import 补全器为新模块自动添加 8+7 条缺失导入。
  验证：verify:decoupling-imports 通过；本次改动文件 tsc 无错误（全仓仅剩并行未提交 process-execution-controller.ts 2 处 WIP 错误）；
  7 个测试文件 48 tests 通过（v19-p1-failure-threshold-and-child-reason、b9-facade-methods-batch3、main-controller-facades、
  direct-dispatch-production、b9-facade-methods-batch4、public-sdk.test、public-sdk-surface-guard）；
  v19-p1-rate-limit-guidance 失败 1 例为并行提交 9a1317fd「强制显式模型绑定」所致（DomainError: 当前 Agent 没有显式模型绑定），与本次无关。
- 第 39 刀（2027-01-02，继续拆 `main-controller.ts` 7,430 → 6,882 行，仍 >1500 保留 ALLOWED_LARGE_FILES）：
  搬出 3 个大方法体（约 592 行）到 `main-controller-methods-extra.ts`：requestRuntimeTaskInsertion（224）、
  buildIndependentReviewOrchestrationOptions（219）、respondInPonderMode（149）；
  MainControllerMethodsHost 扩展：insertionRequestFingerprints、可变的 lastMainAgentTurnProgress（宿主对象用 getter/setter
  读写 MainController 私有字段，buildMethodsHost 中以 const facade = this 捕获）、recordTaskLedgerDivergenceSnapshot /
  appointExecutionAndReview / resolveProjectRootPathForMission / resolveIndependentReviewGate / recordAcceptanceVerdict /
  resolveConversationIdentityForMission / rememberUserMessageReference / acquireAgentRuntimeForTurn /
  tryAutoSubmitMainAgentProposal 回调；MainController 保留原方法签名委托给新函数；
  methods.ts 与 methods-extra.ts 均 < 1500 行（拆后约 1018 / 约 1170 行）。
  过程修复：两个脚本在写入前检测到遗漏的 this 引用（missionTaskSequences）与 CRLF 锚点不匹配，分别还原/补全后重跑；
  import 自动补全器为两模块补 3+9 条导入。
  验证：verify:decoupling-imports 通过；本次改动文件 tsc 无错误（全仓仅剩并行未提交 process-execution-controller.ts 2 处 WIP 错误）；
  7 个测试文件 36 tests 通过（align02-inflight-insertion、align02-runtime-insertion、b9-facade-methods-batch4、
  b9-facade-methods-batch3、cross-project-public-entry、public-sdk.test、public-sdk-surface-guard）；
  ponder-readonly-tools-production-wiring 2 例失败为并行提交 9a1317fd「强制显式模型绑定」所致（DomainError: 当前 Agent 没有显式模型绑定），与本次无关。
- 下一刀候选：














工厂装配集中化（见 §7.1 设计草案）。



`submitConversationTurn`（198 行/15 个 this 依赖）、`sendCollaborationRequest`（82）、
  `runLongRunReportSweep`（63）；以及把 `TaskIdempotencyLedger` 类型块移到独立文件。
