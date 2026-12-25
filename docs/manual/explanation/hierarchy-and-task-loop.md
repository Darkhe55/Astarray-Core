# 架构原理：层级分工（L1–L4）与任务列表循环模型

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇解释 Astarray 的四层 Agent 模型和近半年落地的统一任务列表循环（UTLA）。写法和结论以 `packages/core/src` 代码为准，设计文档 `docs/design/UNIFIED_TASK_LOOP_ARCHITECTURE_2026-12-19.md` 只在标明「设计」处引用，代码与旧设计/旧文档不一致时以代码为准。

## 1. 四层职责与分工（L1–L4）

| 层级 | `hierarchyLevel` | 角色定位（源码与契约核对） | 工具面与行为要点（代码核实） |
|---|---|---|---|
| 主 Agent（L1） | `1` | 用户唯一连续对话者；总体规划、评估、方向权衡；接收汇报或按 13.8 B 模式汇总给用户 | **只读限制**：内置只读工具投影（`mainAgentReadonlyProjection`）；创建次级/权限控制走本地控制面，不靠主模型直接改文件。主模型也可通过结构化委派/提案输出由控制面派发。Ponder 模式直接只读问答、不建 mission |
| 次级调度 / 项目集成 Agent（L2） | `2` | 项目执行细节所有者：详细规划、偏序集派发、调度和生命周期管理、验收与项目级 Git 集成 | `mission-orchestrator.ts` `buildWorkerAgent`：当 `identity.hierarchyLevel <= 2` 且有 `delegationPort`（`isDelegatingLayer`）时，从 `availableToolDescriptors` 中筛出 `readonlyToolNames` 内的只读工具，再追加**委托三件套**：`agent_delegate`、`agent_spawn`、`agent_manage`（外加 SENSE-01 对 L2/L3 暴露的 4 个感知工具）。即 L2 以只读工具面 + 委托三件套运行，不亲自拿写文件工具干活 |
| 三级执行 Agent（Worker，L3） | `3` | 持久执行者：拉取执行具体任务；也可在任务量大/难度超单链时创建四级加速 | `buildWorkerAgent` 中 `canSpawnQuaternary`（`hierarchyLevel === 3` 且有 `delegationPort`）为 true ⇒ 保留上级授予的工具面，并同样获得委托三件套（`agent_delegate`/`agent_spawn`/`agent_manage`），可向下派生 L4。SENSE 四件套也在其描述面内 |
| 四级 Agent（L4） | `4` | 由 L3 在任务链内并行拆出的严格子链执行者（最深四级，不能再建第五级） | 获得上级授予的工具子集（`hierarchyLevel === 4` ⇒ `isDelegatingLayer` false、`canSpawnQuaternary` false），**不再下发委托三件套**，也不进 SENSE 四件套的描述面（SENSE 仅对身份档案层级 ≤ 3 及无档案普通 worker 暴露） |

补充两个容易混的角色/规则：
- **秘书（Secretary）不在任何项目的等级体系内**：`PRODUCT_BEHAVIOUR_CONTRACT` 13.1 规定秘书默认协助用户跨项目调度，为统一上报路由可视作所有项目主 Agent 的名义上级，但**不具备项目内上级的「间接授权」机制**（收到授权请求只能转呈用户裁决）。`secretary status` CLI 是只读状态入口（代码注释：默认不限预算、默认全天；启动不阻塞项目对话）。
- **模型用途列表 `acceptance`**：ADR-0026 的用途允许列表包含 `acceptance` 等用途；独立审查组件在 `orchestration/` 下实际存在（`independent-review-gate.ts`、`independent-review-task.ts`、`independent-review-appointment-decision.ts`、`independent-review-closure.ts` 及门面 `appointIndependentReview` / `recordIndependentVerdict`）。但 UTLA 设计文档 §7 的「按 skill 切换默认 / 变体一 / 变体二（四级验收）循环骨架」**在代码里没有对应的变体切换实现**（源码搜不到按 skill 切循环验收骨架的分支）——四级在代码中目前主要按 L3 委派子执行者接入，独立验收走专门的独立验收门禁/任务组件和 L2 验收上卷链路。详见 [委派链与 L2 验收上卷](delegation-and-review-rollup.md)。

## 2. 层级与上下级的硬校验规则（代码而非约定）

### 2.1 档案注册校验（`validateAgentHierarchyRegistration`，`agent-profile-registry.ts`）

每次新建/覆盖 Agent 档案（除非历史数据导入显式用 `hierarchyValidation: "skip"`）做确定性校验，失败抛 `AgentHierarchyViolationError`：

- `hierarchyLevel` 必须是 1–4 的整数（否则 `violationCode: "hierarchy-level-out-of-range"`）。
- **L1**：`parentAgentInstanceIdentifier` 必须为 `null`（否则 `main-agent-parent-forbidden`：主 Agent 只能由用户手动创建或秘书创建，不得挂在任何上级名下）。
- **L2–L4**：
  - 必须有 `parentAgentInstanceIdentifier`（否则 `parent-required`）；
  - 上级必须在档案名册中存在（`parent-not-found`）且未移出工作流（`removedAtIso == null`，否则 `parent-removed`）；
  - 若双方都有非空项目 ID，项目 ID 必须相同（否则 `parent-project-mismatch`）；
  - `parent.hierarchyLevel` 必须**恰好等于 `本级 - 1`**（否则 `parent-level-not-immediate`：只能创建自己的下一级，不能越级挂父）。

### 2.2 委派时的动态校验（`main-controller.ts` `delegationPort.delegate`）

`delegationPort` 在派发前还会动态核对：
- `expectedChildLevel = delegatorProfile.hierarchyLevel + 1`；若 `> 4` 抛 `DomainError("invalid-task-chain", "委派链最深四级…")`。
- `target` 若显式指定：必须是 `hierarchyLevel === expectedChildLevel` **且** `parentAgentInstanceIdentifier === delegatorId` 的**现存直属下级档案**，否则抛 `invalid-task-chain`（不会退化成临时 worker 或偷偷另建）。具体差异见 [委派链与 L2 验收上卷](delegation-and-review-rollup.md)。

## 3. 两层分离：层一权威状态机 vs 层二模型执行

UTLA 的核心区分（已在 `PersistentWorkerRunner` 等代码落地）：

- **层一（权威层）**：任务列表存储（`AgentTaskSequenceStore`）、偏序图（`TaskSequencePartialOrder`）、节点状态迁移、原子领取（CAS `revision`）、优先级、唤醒与休眠计数。完全确定性、可持久化、不依赖模型判断。
  - 模型只能**提交意图**（工具调用如 `closeCentralTask`/`replyToTaskPublisher` 或控制面方法），不能直接绕过 CAS 把状态写成 `done`（缺权威凭证报 `completion-not-authorized`）。
- **层二（执行层）**：`contextPromptProvider` 装配上下文 → 调模型 `runtime.run` / `runToolLoop` → 解析工具调用与完成控制事件 → 翻译成层一的意图/收据/汇报。每次激活按需构造，模型中途崩溃时层一任务仍停在 `running`（由租约/恢复对账处理）。

任务读取优先级（代码核实）：
- `TaskSequencePartialOrder.getReadyTaskIds()` 只返回**前驱全部满足（done）**的 ready 节点；顺序按 **优先级层 → 层内顺序**（用户来源任务 `priorityTier: 0` 最高；Agent/工具生成任务只能 `priorityTier >= 1`，越级报 `task-priority-denied`，见 `architecture.md` §5.1 与代码守卫一致）。
- 中心任务（ADR-0209 `central-task-store`）约束一个个体同一时刻聚焦一个 active 中心任务，关闭须与向发布者答复绑定（`central-task-invalid-closure` 等错误码）。

## 4. `AgentTaskLoop`：拉取、排空、滞留与休眠（源码逐行核实）

实现文件：`packages/core/src/orchestration/agent-task-loop.ts`。这是一个纯驱动器（不直接碰存储和模型，全部状态通过注入端口读取）。

### 4.1 状态机与状态字段

- 三个状态值：`"asleep"`（休眠）、`"running"`（运行中）、`"stopped"`（已停止，**终态不可重启**，`start()` 在 stopped 时直接忽略）。
- 内部信号位 `wakePending: boolean`（待消费的唤醒信号）和 `wakeWaiters: Array<() => void>`（休眠等待回调）。

### 4.2 主循环算法（`runLoop`）

```
state = running，进入循环：
1. 拉取：task = await ports.pullNextTask()
   - 拿到任务（非 null）：执行 executeTask(task)（抛错交给 onTaskError 回调，不中断循环）→ continue 回到第 1 步
   - 拉取为 null（当前 ready 列表排空）：
2. 若 state !== "running"（被 stop）：break 退出循环
3. 若 wakePending 为 true：清 false，continue 立即回到第 1 步（防止「信号来了但刚好拉了旧快照」的丢任务）
4. 判断 isQuiescent()：inFlightCount() === 0 且 (pendingFeedbackCount?.() ?? 0) === 0
   - 非静止（还有在途任务或等待回流的反馈）：await waitForWake() 阻塞等信号（不进入休眠态）
   - 静止：进入滞留窗口（dwell）await dwellWindow()
       → 窗口结束后若已 stop 则退出；若 wakePending 则清信号立即重拉
       → 仍无新任务：state 置为 "asleep"，await waitForWake()
       → 被信号唤醒且仍非 stopped：state 改回 "running" 继续循环
```

### 4.3 关键参数与不变式

| 机制 | 代码实现要点 |
|---|---|
| **入列即唤醒 `notifyEnqueued()`** | 幂等：置 `wakePending = true` → 取消 dwell（清 timer 并 resolve 其 Promise，让循环立即醒来）→ 唤醒全部 `wakeWaiters` → 若当前 `asleep` 则调 `start()` 启动。可多次调用合并为一次唤醒 |
| **排空后滞留窗口（hysteresis）** | `dwellMilliseconds` 默认 **`30_000`（30 秒）**，最小按 `Math.max(0, ...)` 处理；`0` 时窗口 Promise 立即 resolve。窗口内来任务取消窗口直接续跑，避免频繁睡-醒抖动 |
| **休眠判定 ≠ 只看列表为空** | `isQuiescent()` 同时要求 **在途数 `inFlightCount() === 0`** 和 **等待回流反馈数 `pendingFeedbackCount?.() ?? 0 === 0`**。所以派出了任务但还没收到结果的次级处于「等待中」，不会睡觉 |
| **防丢失唤醒（lost wakeup）** | `runLoop` 在「拉取为 null 后」和「dwell 结束后」**两处消费 `wakePending`**；信号若在最终空检查与 `waitForWake` 同步登记之间到达，`wakePending` 已在循环顶被消费，且 `notifyEnqueued` 也会触发已注册的 waiter —— 源码注释指出从消费点检查到 `waitForWake` 登记之间是同步路径 |
| **宿主义务** | `notifyEnqueued()` 由写入方负责调用：模块头注释明确「列表本身存在，但宿主不发信号时本模块无法感知外部变化——这是层一写入方的义务」。生产 `mission-orchestrator.ts` 在任务追加到持久个体序列后会调 `getPersistentWorkerRunner()?.notifyTaskEnqueued()`（源码 grep 核实有两处调用点） |
| **休眠的代价** | 休眠只是停止层一派发循环，不在内存里驻留对话上下文、零模型调用；再次拉取到任务时走 `activationRunner` 按需装配执行 |
| **优雅停止 `stop()`** | 置 `state = "stopped"` 并唤醒等待者：正在执行的 `executeTask` 会跑完当前这次调用再退出循环，不再拉取新任务 |

## 5. `PersistentWorkerRunner`：持久 Worker 如何接进这个循环

文件：`packages/core/src/orchestration/persistent-worker-runner.ts`，在 `mission-orchestrator.ts` 的 `getPersistentWorkerRunner()` 装配。

它把三个构件粘合：
1. **存储**：`AgentTaskSequenceStore`（文件 `<state>/agent-memory/<owner>/task-sequences/<sequenceId>/task-sequence.json`）作为权威列表；
2. **顺序**：`TaskSequencePartialOrder.getReadyTaskIds()` 取 ready 队首（`readyTaskIds[0]`）；
3. **驱动**：一个 `AgentTaskLoop`。

### 5.1 CAS 领取（`pullNextTask`）

- 最多 `maxClaimAttempts`（默认 **3**）次尝试：读 `sequenceStore.readSequence(owner, sequenceId)`；文档不存在或 `readyTaskIds[0]` 为空 → 返回 `null`（表示该去睡了）。
- 用 `updateSequence(owner, sequenceId, document.revision, ...)` 携带读时的 `revision` 原子写回：把目标节点 `status: "running", blockReason: null`，`revision + 1`。
- 若抛 `DomainError("stale-revision")`（别的写入方抢先改过）：自动重新读最新文档重试；若领取期间文档消失（`sequence-vanished` 或其他错误）如实抛出。3 次都撞 `stale-revision` 则本轮返回 `null`（稍后再被唤醒重试）。

### 5.2 激活结果与状态回写（`executeTask`）

注入的 `activationRunner(task)` 返回 `WorkerActivationResult`（返回 `void` 兼容视为 `done`）：

| 返回 `status` | 回写序列节点状态 | 语义 |
|---|---|---|
| `done` | `done` | 完成（生产路径上闭合工具 `closeCentralTask` 通常已先落终态） |
| `failed` | `failed`（带 `reason`） | 失败 |
| `blocked` | `blocked`（默认 reason `"等待人工裁决"`） | 权限/信息等待人工裁决，**绝不笼统标 done** |
| `requeue` | `pending`（`blockReason: null`） | 早停续跑/完成协议重试/取消：放回 `pending` 由循环重拉，**不新建重复节点** |

`transitionClaimedTask` 写回前会再读一次文档：若节点当前 `status !== "running"`（说明闭合工具等权威写入方已经先把它迁到了终态），直接返回尊重权威状态、不覆盖；否则同样以 `document.revision` 做 CAS 迁移（遇 `stale-revision` 重试最多 3 次）。若 `activationRunner` 直接抛异常：兜底把节点标 `failed` 再向上抛（`AgentTaskLoop` 接住交给 `onTaskError`，循环本身不死）。

## 6. 次级持续调度循环（`SecondaryContinuousDispatchLoop`）——另一条循环

除了按个体维度的 `AgentTaskLoop`（持久个体循环），仓库里还有 B6R-08 / ALIGN-02-05/07 的次级调度循环 `packages/core/src/orchestration/secondary-continuous-dispatch-loop.ts`。它的职责与边界：

- **只调度与领取，不替代层一**：按 mission 注册 `MissionDispatchPorts`（`dispatchChain`、`claimTask`、`releaseTask`）；**没有真实派发处理器时不传恒 false 假桩**，`runRound` 明确返回 `blockedReason: "dispatch-handler-missing"`。
- **真实占用槽位**：并发占用默认取 `UnboundedAgentInstanceRegistry.getOccupiedSlotCount()`（真实 running 数，不是写死 `0` 的假空位）；并发与调度受资源约束，不给历史 Agent 实例设产品数量配额。
- **原子领取、失败释放**：派发前先 `claimTask`（任务序列 revision 乐观并发）；领不到就跳过并记 `skippedReasons`；派发被拒或抛错调 `releaseTask` 释放回可执行集合（不丢任务、不占假槽位）。
- **事件唤醒而非忙轮询**：`wake(reason: SchedulingWakeReason = "external")` 唤醒等待者。`SchedulingWakeReason` 枚举（源码核实）：`"external"`、`"task-ready"`、`"task-finished"`、`"dependency-unlocked"`、`"work-window-resumed"`、`"resource-released"`。等待带超时（到期报告 `reason: "timeout"`）；无进展时有界退避，结果里带 `recommendedWaitMilliseconds` 和 `consecutiveNoProgressRoundCount`（一旦有派发就清零连续无进展计数）。
- **与 `AgentTaskLoop` dwell 的区别**：设计文档 UTLA §4.5 也特别区分过——`SecondaryContinuousDispatchLoop` 的有界退避管「循环活着但无进展」的调度轮次节奏；`AgentTaskLoop` 的 30s dwell 管「排空静止后是否进入休眠」的门槛。

## 7. 反馈与唤醒的关系（UTLA 与 13.8 用户裁决的现行状态）

- **反馈先落盘，信号是加速器**：「反馈即任务」的不变式是反馈先进入持久层（序列/报告索引/收件箱），信号丢了下次醒来也能读到。
- **用户插话不抢占进行中的模型回合**（代码已落地）：`tool-loop.ts` 有 `interjectionPort`，在每个模型调用前的安全点排空一次，把用户插话补在当前上下文末尾让模型在当前回合内自然看到、继续执行；回合已结束则作为新任务入列另起回合。`guide submit` 运行中指导也通过 `guidanceSafePointPort` 在安全点应用（`--tier` 可选 `record-only`、`safe-point-guidance` 默认、`gate-and-request-pause`）。
- **完成汇报双模式（13.8，2026-12-21/22 用户裁决，代码核实）**：
  - **B 模式 `proactive`（当前默认）**：`ApplicationRuntimeOptions.completionReportPolicy` 注释明确默认 `proactive`，`main-controller.ts` 只在显式等于 `"index-only"` 时跳过唤醒。对非 `agent-delegation` 来源的用户面向主回合，全部派生子任务终态时经 `onMainAgentTurnChildrenAllTerminal` 唤醒主 Agent 汇总一次（同一父任务最多一次、汇报回合自身不再触发；关系索引落 `completionSummaryDeliveredAtIso` 并在启动时由 `resumeCompletionSummaryGaps()` 补扫）。门面的 `mainAgentCompletionReportPolicy` 选项可切换为 `"index-only"`。
  - 委派链中间层（`origin.kind === "agent-delegation"`）不走主 Agent 汇报端口，而是走**属主验收与上卷**（`onAgentDelegatedChildrenAllTerminal`），下一篇详细讲。

这直接解释了为什么旧 `architecture.md` / ADR-0022 里「常规汇报一律不唤醒主 Agent 对话」的话今天只能算半对：那描述的是 A 模式 `index-only`，而现行默认是 B 模式 `proactive`（闭环汇总），且有防循环与防漏报补扫机制。
