# 架构原理：委派链与 L2 验收上卷

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇解释多 Agent 之间怎么派子任务（`agent_delegate` / `agent_spawn` / `agent_manage`），以及委派后父任务怎样等待、怎样触发验收回合、怎样上卷回主链。核心代码位置：
- `packages/core/src/orchestration/mission-orchestrator.ts`（`buildWorkerAgent`、工具包装 `wrappedToolPort`）
- `packages/core/src/orchestration/main-controller.ts`（`delegationPort` 实现、`wakeAgentOwnerAcceptanceReview`、`handleReviewMissionTerminal`、`resumeCompletionSummaryGaps`）
- `packages/core/src/public-sdk-facets/completion-summary-facet.ts`（`deliverAgentDelegatedChildrenReview`）
- 验收测试基线：`tests/core/integration/l2-standby-review-rollup.test.ts`、`tests/core/integration/l2-group-direct-dispatch.test.ts`、`tests/core/integration/multi-level-conversation.test.ts`（本手册核实基线中均通过）。

## 1. 工具面上的委派三件套

工具名只用下划线与字母数字（OpenAI/Anthropic 函数名校验拒绝点号）：

| 工具名 | `summary`（源码） | `inputSchema` 要点（`mission-orchestrator.ts`） |
|---|---|---|
| `agent_delegate` | 把子任务派给**已存在的直属下一级** Agent | `tasks`（必填数组）：每项 `description` 必填；`targetAgentInstanceIdentifier` 必填且须指向已存在的直属下一级持久个体（尚无下级时先用 `agent_spawn` 创建）；可选 `allowedToolNames`、`thinkingIntensity`（枚举 `DELEGATED_THINKING_INTENSITIES`）、`assignedFileList`、`readableFileList`、`executionPath`、`dependsOn` |
| `agent_spawn` | 创建持久下级并派发任务（或复用已存在的直属下一级） | 与 `delegate` 同形，另支持 `displayName`：不传 `targetAgentInstanceIdentifier` 时新建持久下级（`parent = 自己`）并派发；传已存在的直属下一级 target 时复用该下级并派发 |
| `agent_manage` | 取消已派发的子任务 | 只接受 `action: "cancel"`（enum 唯一值）与 `missionIdentifiers: string[]` |

这三个工具是 `WorkerAgent` 外层包装的（`wrappedToolPort`）特殊控制工具：不在 `ToolRegistry` 里当普通业务工具注册，由 `buildWorkerAgent` 直接分发给具备资格的上级模型；非委派工具原样转发给 `options.toolPort`（即 `PolicyWrapper` 链）。它们的执行不绕开任务派发本身的身份/范围/权限控制。

## 2. 谁有这三件套，下发规则是什么

`mission-orchestrator.ts` `buildWorkerAgent` 源码条件：

- `isDelegatingLayer = identity !== undefined && identity.hierarchyLevel <= 2 && this.options.delegationPort !== undefined` → **L2（次级）** 是调度层。
  - L2 的常规工具描述符从 `availableToolDescriptors` 中**筛到 `readonlyToolNames` 子集**，再加委托三件套（以及 L2/L3 可用的 SENSE 四件套）。这就是为什么测试 `multi-level-conversation` 断言「L2 以只读工具面加委托三件套运行（不出现写工具）」「L2 工具面无写工具」。
- `canSpawnQuaternary = identity !== undefined && identity.hierarchyLevel === 3 && this.options.delegationPort !== undefined` → **L3（三级 Worker）**。
  - 设计目的（源码注释）：任务量/难度超出单链时创建四级并行加速。
  - 工具面：保留上级授予的工具面（`grantedNames` 为身份档案 `allowedToolNames` 或 mission 兜底 `delegatedToolNames`，`null` 时按传入候选面），**同时**额外给委托三件套。测试断言「三级 Worker 获得委托三件套且保留授予工具」。
- **L4 及以下**（`hierarchyLevel >= 4`）：`delegationDescriptor === null`，**不**再下发委托三件套（代码注释：委派链最深四级）。`delegationPort.delegate` 内部还会再硬拦一次 `expectedChildLevel > 4` 抛 `invalid-task-chain`。

另外：`agent-tree` CLI 与 `agent-communication-delegation.ts` 等组件提供了四层结构与地址视图。用户对话对象仍只有一个主 Agent（L1）；直投（`direct-dispatch`）是显式把任务信封路由给已存在的 L2 个体，不是建立第二个用户—L2 独立对话窗口。

## 3. 派发前的预检与创建/复用语义（`main-controller.ts` `delegate`）

源码逐段核实（V16 相关修复也在这一段）：

### 3.1 身份与批次预检

1. 发起者身份档案缺失 → 抛 `DomainError("invalid-task-chain", "当前 mission 缺少发起者身份档案…")`。
2. `expectedChildLevel = hierarchyLevel + 1`，若 `> 4` → 抛 `invalid-task-chain`。
3. **清单路径预检（整批拒绝，不做部分派发）**：对 `delegateInput.tasks` 里所有项先全部扫一遍，收集问题一次性报错：
   - `readableFileList` 中每个条目必须是**项目内相对路径且在工作区真实存在**（`fs.stat` 成功；允许尚待新建的产出路径放在写清单里，但 `readableFileList` 必须是现存输入）；
   - `assignedFileList` / `executionPath` 必须是**项目内相对路径、不越界**（拒绝绝对路径、`..` 逃逸）；
   - 有任何违规直接抛 `invalid-task-chain`，**一个子任务也不派发**。

### 3.2 `agent_spawn` vs `agent_delegate` 的 target 处理

- `agent_spawn`（`spawn === true`）：
  - 无 `targetAgentInstanceIdentifier`（空/未给）：通过 `spawnSubordinateAgent` 端口**创建新的持久下一级**（`parent = delegatorId`），显示名取 `displayName` 或 `description` 前 20 字符；若创建端口未装配则抛 `invalid-task-chain`（拒绝退化为临时 Worker）。
  - 有 target：必须 `isDirectChildProfile`（存在、层级恰为 `expectedChildLevel`、`parent === delegatorId`），否则抛 `invalid-task-chain` 如实报错；是直属下级则**复用**该个体不重复建档。
- `agent_delegate`（`spawn === false`）：`targetAgentInstanceIdentifier` 必填且同样必须 `isDirectChildProfile`，否则报错（它**不能用来创建新下级**）。注意：`mission-orchestrator` 传给模型的描述符里 `agent_delegate` 的 `targetAgentInstanceIdentifier` 说明写了必填，虽然 JSON Schema `required` 数组在生成处只列了 `["description"]`（源码细节），但运行期校验强制要求 target，别靠 schema required 漏填。
- **参数模式检查**：调用模型时若 `tasks` 空数组，工具包装返回非 Domain 字面码 `delegate-tasks-empty` / `delegate-failed`（见 [错误码表](../reference/error-codes.md)）。

### 3.3 重叠与扇出控制（提示与硬限制分开）

源码里两类提示刻意区分：
- **扇出上限（硬拦截，整批拒绝）**：若 `getActiveChildFanout` 提供，计算 `projectedTargetIds`（新创建数 + 去重目标 ID 数）超过 `limit` 时，抛错并返回 `errorCode: "delegation-fanout-limit"`，在**任何创建前**整批拒绝（不会部分 spawn 到一半超限）。错误消息建议等部分下级收口或用 `agent_manage` 取消后减小批次。
- **重叠写范围提示（软提示，不拦截）**：`agent_spawn` 新建时对比已有活跃下级的 `executionPath`/`assignedFileList`，发现路径前缀重叠时把建议写进返回 JSON 的 `delegationHints`（提示优先 `agent_delegate` 复用或 `closeCentralTask` `adjust` 而非新建），**仍允许创建**（`v16-seg2` 测试验证「有重叠仍创建但附 hint，无重叠无 hint」）。
- `dependsOn` 提示：V16 段 2 中，委派预检对无 `dependsOn` 的验收语义任务附依赖声明 hint，声明了则不再附 hint（`v16-seg2` 测试核实）。委派子任务 `origin` 为 `agent-delegation`，按 13.9 规则它们是**执行任务**，不得继承对话模式完成门禁豁免，一律走严格完成门禁（避免 0 工具空转标 done）。

## 4. `agent_manage` 取消

`mission-orchestrator` 对 `agent_manage` 走 `parseDelegationManageRequest(argumentsJson)` 校验（失败返回 `errorCode: "manage-invalid"`）；随后调用上级取消子任务逻辑，异常包装为 `manage-failed`，成功返回取消结果 JSON。它只取消派发出去的任务（`missionIdentifiers` 指向的子 mission），不会删除 Agent 档案历史数据。

## 5. L2 待命 → 子任务全终态 → 验收回合 → 验收上卷（核心机制）

这是 2026-12 后半段「段 2 / V15 / V16」系列落地的链路（`l2-standby-review-rollup.test.ts` 的 4 条用例直接覆盖了主链、返工链、耗尽链）。

### 5.1 什么时候原任务待命（standby）

当 `origin.kind === "agent-delegation"` 的父任务（典型是 L2 被直投或被上级委派后派生了自己的子任务）派出子任务后，它的原 mission 保持 **`running`（待命）**，循环可以因列表排空而休眠（`AgentTaskLoop` 的休眠判定看 `inFlightCount` 和 `pendingFeedbackCount` / 回流计数端口注入值），**不是直接 `done`**。

### 5.2 子任务全终态唤醒条件（`notifyParentTurnIfAllChildrenTerminal`）

源码逻辑（`main-controller.ts` 约 3600 行起）：
- 若 `preCheckSummary.origin?.kind === "agent-delegation"`：
  - 要求 `onAgentDelegatedChildrenAllTerminal` 端口已装配（SDK `AstarrayApplicationFacade` 已在构造时通过闭包绑定到 `deliverAgentDelegatedChildrenReview`）；
  - 要求原任务 `status === "running"`（已终态不重复触发）；
- 核对记录的 `delegatedChildMissionIdentifiers`（登记在该父任务名下的全部子任务）**非空**且全部到终态（`done` / `cancelled` / `blocked` 终态集合；代码里把非中断恢复类 `blocked` 的处理以 `isTerminal` 判定为准，`interruptedBlockedMissionIds` 集合内可恢复阻塞不计普通终态，避免误把临时卡住当成全组完成）；
- 防重并发：内存集合 `pendingReviewLaunches` 与 `activeReviewByWaitingMission` 防止同一父任务并发启动两个验收回合。

### 5.3 轮次上限：3 轮上限，第 4 次全终态收口 `blocked`

`wakeAgentOwnerAcceptanceReview`（源码逐行核实）：
- 读 `currentRound = acceptanceRoundByWaitingMission.get(parentMissionId) ?? 0`；
- 若 **`currentRound >= 3`**：
  - 写生命周期 note：`[验收轮次耗尽] 验收轮次耗尽（已达 3 轮上限），第 4 次全终态不再唤醒验收，原任务收口 blocked`；
  - 调 `finalizeMissionStatus(parentMissionIdentifier, "blocked", { bypassStandby: true })`；
  - 返回 `false`，**不再唤醒验收回合**。（这就是为什么第 4 次全终态是原任务落 blocked，而不是第 4 轮验收。）

### 5.4 启动验收回合（`deliverAgentDelegatedChildrenReview`）

`onAgentDelegatedChildrenAllTerminal` 桥（`public-sdk.ts` 构造选项绑定）调用 `completion-summary-facet.ts` 的 `deliverAgentDelegatedChildrenReview`：

- 用固定会话 `"agent-acceptance-review"`（不存在则按当前控制器模式 `createSession`）提交 `submitConversationTurn`：
  - `targetAgentInstanceIdentifier` = 原任务属主（解析优先级：原 summary 的 `targetAgentInstanceIdentifier` → `responsibleSecondaryAgentInstanceId` → mission 映射 target → 身份档案 ID，保证仍是**原属主本人**验收）；
  - `targetAgentHierarchyLevel` = 原属主层级（如 2）；
  - `controlPlane: true`（直入同步拿 mission id 建链接；队列排队时带 `rollupLinkIntent` 兜底）、`excludeToolNames: ["taskSequenceStatus"]`（V15 经验：剔除会触发空序列重试的工具）；
  - 工作区根沿用原任务的 `workspaceRootPath`，项目 ID、会话 ID 与原任务一致（测试断言身份/根/会话正确）。
- 提交后用返回的 `reviewMissionIdentifier` 调 `registerReviewMissionLink(reviewMissionId, parentMissionId, reviewRound)` 建立幂等验收链接，并做几件事（`linkReviewMissionToWaiting`）：
  - 若验收回合自己已先派生了子任务（启动竞态），把它们从「验收回合名下」**改挂回原任务 `waitingMissionIdentifier` 名下**；
  - 记录本轮基线子任务集合 `reviewBaselineChildrenByReviewId`（用于终态时区分「本来就有的旧子任务」和「验收新派的返工子任务」）；
  - 持久化到 `mission-relation-index-store`：`rollupWaitingMissionIdentifier` 写到验收回合记录，`acceptanceReviewRound` 写到原任务记录（重启可恢复链接与轮次计数）。

**验收回合模型看到的提示词**（源码模板核实）包含：
- 第 N 轮子任务终态列表（每项 `- <missionId>：<status>`，若有失败原因附 `（机器记录失败原因：...）`）；
- 明确指令：验收产物后决定返工还是收口；
  - **要返工**：调用 `agent_delegate` / `agent_spawn` 派发具体返工子任务（返工子任务会挂回原任务名下，原任务继续待命），派完即可结束本轮验收；
  - **通过无需返工**：直接说明验收结论后收口，**不要再调用** `agent_spawn` / `agent_delegate` 或新建下级，原任务将按本轮验收结果收口并向上汇报；
  - 硬规则：引用子任务失败原因必须以给出的机器记录事实为准，禁止编造；禁止在回复正文复述完成标记（V16 段 3 同类提示约束）。

### 5.5 验收回合落终态时怎么上卷（`handleReviewMissionTerminal`）

当链上记录到验收回合 `reviewMissionIdentifier` 到达终态（`done`/`cancelled`/`blocked`）时调用（方法私有，由终态钩子与启动补扫触发）：

1. 查 `reviewToWaitingMissionIdentifiers` 找原待命任务；若原任务当前已不是 `running`（已被别处收口）则直接返回（幂等）。
2. 算基线子任务 `baseline`（内存缺时通过 `loadRestartReviewBaseline` 用「创建时间早于验收回合创建时间的子任务」重建基线）和当前子任务列表，求差集 `newChildIds`（验收期间新派生到原任务名下的子任务）：
   - **`newChildIds.length > 0`（有返工子任务）**：原任务继续 `running` 待命；写 note `[验收上卷] 第 N 轮验收新派生 X 个返工子任务并改挂原任务，原任务继续待命`；然后再次检查 `notifyParentTurnIfAllChildrenTerminal`（若返工批次又很快全终态则推进后续轮次）。
   - **`newChildIds.length === 0`（无新返工）**：按验收回合结局落终态——`reviewStatus === "done"` 则原任务落 **`done`**，否则（`cancelled`/`blocked`）原任务落 **`blocked`**（`bypassStandby: true`）；写 note 说明收口原因；随后向上层继续触发上卷（测试里的 L1 汇总唤醒）。
3. 失败容错：上卷 try/catch 失败不会反向改写验收回合已落盘的终态；后续核对/重启补扫可重试。

### 5.6 重启连续性（`resumeCompletionSummaryGaps`）

`resumeCompletionSummaryGaps()`（13.8 方案 2 与段 2 结合）在门面桥绑定完成后启动时执行一次：
1. 先遍历持久化恢复出的 `[reviewId → waitingId]` 链接对：原任务仍为 `running` 时，若验收回合已终态就补走 `handleReviewMissionTerminal` 上卷；若仍在跑则标记 `activeReviewByWaitingMission` 防重复并发启动验收。
2. 再遍历 `delegatedChildMissionIdentifiers` 父任务，对未触发过的全终态父回合执行 `notifyParentTurnIfAllChildrenTerminal(..., { isPostRestartRecovery: true })`（`isPostRestartRecovery: true` 传入验收回合 prompt/事件链，使恢复窗口期的汇报如实反映「重启窗口期」来源，且只有桥成功完成汇总才落已送达标记，失败下轮或补扫重试不静默漏报）。

## 6. 一张流程图总结 L2 验收上卷

```text
L2 原任务（origin=agent-delegation，running）
  │  agent_spawn / agent_delegate（tasks 通过整批预检）
  ▼
L3 子任务批次执行 ────────────────► 子任务全到终态(done/cancelled/blocked)
                                      │  notifyParentTurnIfAllChildrenTerminal
                                      ▼
                          currentRound >= 3 ?
                          ├─ 是：原任务落 blocked（写验收轮次耗尽 note），不再唤醒
                          └─ 否：启动验收回合 reviewMission（原属主 + 原工作区/项目/会话）
                                 reviewRound = currentRound + 1，建立持久验收链接
                                       │ 验收回合执行（模型二选一）
                                       ▼
                        ┌──────────────────────────────┐
                        │ 验收中调用 spawn/delegate      │  │ 验收未新派子任务，说明结论后收口 │
                        │ 新派返工子任务                │  │                                │
                        ▼                              ▼
                 返工子任务改挂回 L2 原任务       验收回合 done ⇒ 原任务 done 上卷汇报
                 原任务继续 running 待命           验收回合 blocked/cancelled ⇒ 原任务 blocked
                 返工批全终态后再触发下一轮验收     （重启后 resumeCompletionSummaryGaps 可补扫）
```

## 7. 「四级验收变体」到底落地了什么

设计文档 UTLA §7 画过一个「工作模式由 skill 切换」的表：默认模式（主定基础验收方案、次级定具体验收标准）、变体一（次级检查产物或派专门检查 agent）、变体二（四级验收：三级完成即激活四级验收 agent）。

**按代码核实的现实状态**（务必区分设计与实现）：
- 四级 Agent 层级本身、`agent_spawn` 由 L3 创建 L4 并行子链（`canSpawnQuaternary`）**已实现**（`multi-level-conversation` 测试通过）。
- 独立验收的组件与接口（`independent-review-gate.ts`、`independent-review-task.ts`、`appointIndependentReview`/`recordIndependentVerdict`、模型用途 `acceptance`）**在代码中存在**。
- 但是 UTLA §7 表中「由 skill 切换循环工作模式变体、三级完成自动激活四级验收 agent 替代其他层级检查」的**自动切换骨架**在 `packages/core/src` 中没有实现（检索无对应模式分支）。当前代码里与「验收闭环」最贴近且已实跑验证的自动机制就是本文第 5 节的 **L2（或委派属主）验收上卷闭环**（含作者不自验的组织约束由任务角色任命规则体现，而非 L3 完成自动唤起 L4 检查者）。

这一点已列入 [旧文档/设计与代码差异清单](legacy-docs-contradictions.md) 的边界说明中。
