# GOAL-02：实验性目标模式与有界进展约束

状态：`in_progress`（2026-12-09 对账；原状态词不规范）**

## 验收记录（2026-12-14）

- 现状对账：目标模式门禁/恢复/判定/控制面实现与 `goal-*` 测试入口均在。
- L2 证据：同一批 80 files / 423 tests passed。
- 结论：维持 `in_progress`（卡内部分子项未完成，见 ADR 系列）。
- 下一步：按卡内清单核对剩余子项。

> 2026-11-01 拆分归档：[R117 收口范围与证据索引](archive/completed-checkpoints/GOAL02_R117_COMPLETED.md)。归档对象为“受约束目标推进”的已交付范围；原始过程记录保留在本卡。R120/R121 等追加工作及交付报告所列边界不因此变成完成，未闭合事项继续在本卡和后续任务中跟踪。

日期：2026-10-28；**状态更新 2026-11-01（R105 收口）**：卡内 01–03 要求与 9 条验收条件均已实现，多数有**真实 mission 证据**或**单测证据**；剩余为"强度/边界"类未演练项（见文末 R105 与各 ADR）；2026-11-23 对账：强制模式入口/重新开启的宿主接线仍待产品决策 D 组。仍**不**宣称"永不偏航"或现实世界正确。

执行规则：每轮只做一个编号检查点，超过三小时拆分；先核对当前代码和在途改动，已有能力复用。覆盖、删减前由工具备份；不覆盖他人工作。必须更新本卡状态和交付记录；共享台账存在并行冲突时提交独立状态补丁，不以未授权为由跳过状态记录。本卡不授权安装、真实付费模型调用、外发消息、提交推送或自动启用实验功能。需要依赖时先询问已有资源。沿用用户此前不要求编写/运行测试的交付口径，本卡列出验收条件但不自行执行测试或宣称通过；代码完成只能标 implemented-unverified。变量名必须可读，时间单位明确。公共核心只放通用契约，不复制外部界面实现或设计。

## 审查与定位
已有 `packages/core/src/tools/local-progress-and-cycle-guard.ts`：调用环、无进展计数、单飞、预算等。已有偏序任务、完成证据、检查点和节点记忆。本次在核心源码检索未发现 Lyapunov/goal-mode 实现；不能把循环守卫当成目标一致性证明。前驱：ALIGN-01/02 的稳定个体、版本化目标与权威偏序入口接线；契约设计可提前。

用户目标原文：“目标模式，需要尝试构造李雅普诺夫稳定性的等价约束，确保持续推进过程中永不偏航。”
实现边界：保留原文为优化目标，不宣传已证明“永不偏航”。开放世界模型行动及外部扰动无法仅凭评分得到此保证。首版提供“受约束目标推进”，不是新的权限模式；与思索/协同/放权正交，默认关闭，仅认证用户开启。

## 01：冻结目标与进展模型
- 建立 GoalContract：goalIdentifier、revision、owner、原始要求引用、范围、不可违反项、完成谓词、证据要求、资源上限、截止/暂停条件、任务节点映射。模型建议不能自改目标、删要求或降低判准。
- 版本变更必须来自原任务发布方的合法变更；变更不重置累计预算。子目标绑定上级目标版本，已验收结果保留来源。
- 在固定目标版本的里程碑边界定义候选势函数：V = Σ weight × remainingRequirement（正权重，未验证/失效=1，当前有效且通过确定性判据或独立验收=0）。拆分任务不改变总权重，不以工具调用数、模型信心、输出字数降分。
- V=0 仅表示当前已枚举要求具有有效证据，不等于现实世界完整正确。没有可靠完成谓词时记录 unknown，不能给伪精确分值。安全不变量独立于 V，不允许“进展收益抵消越权风险”。

## 02：本地门禁与有界绕行
- 派发前验证 scope、权限、目标版本、预算；每次副作用仍走原工具权限和备份门禁。把拒绝限定在对应任务链，不阻塞主 Agent 与用户通信。
- 默认每三个已结束任务组检查一次进展（完成/中断也计组，不靠启动次数）；沿用现有调用总预算和截止时间，取更严边界，避免单个组无限工作。
- 允许调查、测试和必要返工暂时不降 V；固定版本连续三组不下降则暂停该目标自动派发，给出证据缺口与继续条件。不自动无限重试或申请额外资源。
- 证据失效导致 V 上升时保留事实、暂停并重新规划，禁止修改权重掩盖倒退。外部变化触发新检查点，不回滚用户修改。紧急事件复用既有仲裁机制。
- 模型只提出动作与解释，本地校验器记录执行前后状态，禁止模型伪造已执行或替代完成门禁。

## 03：恢复、可观察性和实验退出
持久化目标版本、V 的逐项依据、累计预算、当前组和暂停原因；恢复先对账，不重复副作用。关闭实验后安全停止新增目标派发，保留已存在任务和历史，不清除限制或撤销已执行结果。返回状态、判据缺口、资源消耗和下一检查点，禁止返回未经证实的稳定性保证。

## 验收条件（待验证）
改写评分无法假完成；计划拆分不降 V；无证据不可降分；模型改目标被拒；无进展能暂停；重启预算不归零；外部变化使证据失效；权限门禁不因目标模式绕过；用户仍能中断。理论证明只限显式有限状态/已建模转移子集，记录假设、反例和适用范围，不外推为全产品保证。

参考：[MIT Lyapunov Analysis](https://underactuated.mit.edu/lyapunov.html)。采用候选势函数与不变量的工程类比；稳定、收敛和安全是不同性质。


## 检查点记录

### 01 冻结目标与进展模型——**部分交付**（2026-10-28）

**审查发现**：仓库里有循环守卫（调用环/无进展计数/单飞/预算），但**没有**目标契约与进展模型；
循环守卫只防"原地打转"，不回答"是否还在朝原目标推进"。

**交付**（`packages/core/src/orchestration/goal-contract.ts`，纯契约 + 纯计算）：
| 要点 | 说明 |
|---|---|
| GoalContract | goalIdentifier/revision/owner/sourceRequestReference/范围/不可违反项/要求/资源上限/截止/暂停条件/supersedesRevision |
| 版本变更 | 只有**原任务发布方**或**认证所有者**可改；`model-proposal`/`tertiary-agent` **一律拒绝**；revision 逐次 +1 |
| 候选势函数 | `V = Σ weight × remaining`；只有确定性判据/独立验收记 0；缺失评估记满权重；**不用**工具调用数/模型信心/字数降分 |
| 未知优于伪精确 | 存在 `unreliable` 完成谓词 ⇒ `status:"unknown"` + 列出要求，不给数字 |
| 拆分守恒 | 子权重之和必须等于父权重（容差比较） |
| 不变量独立 | `evaluateSafetyInvariants` **不接受 V 参数**，结构上隔离 |
| 默认关闭 | `GOAL_MODE_DEFAULT_ENABLED=false`；激活需"用户来源+认证用户+显式请求+显式开启" |

**未做（如实）**：**没有接进派发**（属 02）、**没有持久化**（属 03）、无 CLI/UI、
未建模"调查/测试/返工暂时不降"窗口、**不声称 Lyapunov 稳定性**；
未跑"模型改目标被拒/拆分不降 V/无证据不降分/不可靠谓词 ⇒ unknown"任何一条。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

### 02 本地门禁与有界绕行——**部分交付**（2026-10-28）

**审查发现**：01 只交付契约与纯计算，**没有任何执行侧约束** —— 目标模式不会拦截、暂停或校验派发。

**交付**（`packages/core/src/orchestration/goal-dispatch-gate.ts`）：
| 要点 | 说明 |
|---|---|
| 派发前检查 | `assertDispatchAllowed` 返回 `goal-paused`/`requires-replanning`/`revision-mismatch`/`scope-violation`/`deadline-passed`/`budget-exhausted`，允许时给剩余预算与距下次检查组数 |
| 组计数 | `recordGroupCompletion` 每 **3 个已结束组**检查一次（完成/中断都计组，不看启动次数） |
| 有界绕行 | `investigation`/`rework` 组**不计入停滞**（允许调查/测试/返工暂时不降），仍计入组数 |
| 停滞暂停 | 普通组**连续 3 次检查 V 未严格下降** ⇒ 暂停自动派发 + 证据缺口；**无自动重试/自动加资源入口** |
| 证据失效 | `recordEvidenceInvalidation` ⇒ 记录事实（新 V/失效要求/原因）+ 暂停 + `requiresReplanning`；**无改权重入口** |
| 防伪造 | 只接受 `recordedBy:"local-verifier"`（类型 + 运行时双检）；模型不得伪造已执行 |
| 不越权 | 门禁不调工具、不写文件、不放宽权限；副作用仍走原门禁 |

**未做（如实）**：**未接进派发**（没有调用方，目标模式暂不改变真实行为）；
**未持久化**（计数/暂停原因/证据缺口在内存，重启归零，属 03）；无 UI/CLI；
预算边界只是目标级、未与既有调度预算做统一"取更严"计算；`pauseConditions` 未评估；
未跑"三组不降 ⇒ 暂停/调查组不罚/模型伪造被拒/证据失效 ⇒ 暂停且权重不变"任何一条。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

### 03 恢复、可观察性与实验退出——**部分交付**（2026-10-28）

**审查发现**：01/02 的状态都在内存：重启后累计预算、暂停原因、当前组、V 依据全部丢失；
也没有"关闭实验"的安全语义；恢复时若直接重跑可能重复副作用。

**交付**（`packages/core/src/orchestration/goal-mode-store.ts`）：
| 要点 | 说明 |
|---|---|
| 持久化 | `<state>/goal-mode/<goal>.json`：目标/契约版本/owner/原始要求引用、**V 逐项依据**、last-known V、当前组、累计工具调用/成本、暂停原因、证据缺口、`requiresReplanning`、实验关闭标记、门禁快照 |
| 恢复先对账 | `evaluateResume`：在途组 ⇒ **`reconcile-first`**（禁止直接重跑）；暂停/需重规划/已关闭 ⇒ `stay-paused`；否则 `resume`（只带 last-known V，不重算、不宣称稳定） |
| 版本不串 | `contractRevision`/`sourceRequestReference` 不一致 ⇒ 直接拒绝 |
| 实验退出 | `closeExperiment` 只置标记+时间+暂停原因；**保留**任务/历史/限制/已执行结果 |
| 状态视图 | `describeStatus` 返回状态/缺口数/资源消耗/下一检查点；`stabilityGuarantee` **恒为 `"none"`** |
| 原子性 | 原子写 + 互斥 + 备份恢复；损坏按"无状态"处理，不伪造历史 |

**未做（如实）**：**未接进恢复流程**（`resumeMission` 不调用 `evaluateResume`）；
**未接进派发**（"关闭实验 ⇒ 停新增派发"目前只是数据标记，无执行侧保障）；无 UI/CLI；
`consumedCostUnits` 无计价来源；`beginTaskGroup` 与真实副作用非同一事务（崩溃后只能提示对账）；
未跑"在途组 ⇒ reconcile-first/版本不一致 ⇒ 拒绝/关闭后不恢复且历史保留/状态视图无稳定性保证"任何一条。

**验证状态**：未编写/未运行测试；`npm run typecheck` exit 0、`npx eslint` exit 0、`npm run build` 成功。

### R5 激活成为唯一开关（2026-10-29）

**交付**：删除死常量 `GOAL_MODE_DEFAULT_ENABLED`；`resolveGoalModeActivation` 成为唯一判定；
`GoalContractStore.saveActivated` 在未激活时**拒绝创建契约**；运行时新增
`activateGoalMode` / `getGoalModeActivation`（默认未激活）；未激活时门禁解析器恒返回 `null`
（目标模式不参与派发/恢复）。ADR-0094。

**未做**：无 UI/CLI 调用激活入口；契约/绑定仍无写入方；强制模式仍缺省关；未运行验证。

### R30–R32 补充（2026-10-29）

- **R30**：控制面最小入口（`createGoalContract` / `bindMissionToGoal` / `unbindMissionFromGoal`
  / `refreshGoalGateCache`），只走宿主代码，默认不激活、不阻断（ADR-0116）。
- **R31**：`goal-mode status` 只读 CLI（契约数/绑定数/可还原/跳过原因），**无写命令**（ADR-0117）。
- **R32**：端到端静态核对（[GOAL02_END_TO_END_GAPS_2026-10-29](../reports/GOAL02_END_TO_END_GAPS_2026-10-29.md)）：
  **决定性缺口 = `GoalModeStateStore` 无任何写入方** ⇒ hydrate 恒 `state-missing`、
  `restoredCount=0`、解析器恒 null；`evaluateResume` 的拦截分支在生产上永不触发。
  另：强制模式无入口、激活无 CLI/UI、判定不落盘、`closeExperiment` 无调用方。

### R33–R37 补充（2026-10-29）

- **R33**：`createGoalContract` 首次写目标状态（ADR-0118）；**R34**：组开始/结束写状态，不推进 V（ADR-0119）。
- **R35**：判定落盘（有界 200，`goal-mode verdicts` 只读；ADR-0120）。
- **R36**：`closeGoalExperiment` 接线；已关闭目标以 `experiment-closed` 跳过还原（ADR-0121）。
- **R37**：收口报告（[GOAL02_CLOSURE_RECOMMENDATIONS_2026-10-29](../reports/GOAL02_CLOSURE_RECOMMENDATIONS_2026-10-29.md)）：
  **V 计算仍未接**（`recordGroupCompletion` / `recordToolCallConsumed` 零调用方）⇒ 门禁只剩静态判定；
  强制模式/激活仍无用户入口（建议走宿主启动配置，不做 CLI 命令）；无重新开启路径；组标识不持久。

### R38–R39 补充（2026-10-29）

- **R38**：本地 V 计算接入组结束（要求评估 → `computeGoalPotential` → `recordGroupCompletion` /
  `recordToolCallConsumed` → `finishTaskGroup`），失败只清在途标记（ADR-0122）。
- **R39**：F 阶段一致性自查（[F_PHASE_CONSISTENCY_2026-10-29](../reports/F_PHASE_CONSISTENCY_2026-10-29.md)）：
  **V 已接**（推翻 R37 报告 §2.1 的"未接"）；仍缺 = 强制模式入口、激活入口、重新开启、组标识持久、
  `groupKind` 区分；其中"入口形态"与"重开规则"**需产品决定**。

### R51–R54 补充（2026-10-29）

- **R51**：`groupKind` 接入组边界（`goalTaskGroupKindProvider`，同步纯函数；缺省仍 `normal`；
  仓内**没有判定策略**）（ADR-0126）。
- **R52**：组标识改为 `goal-group-<UTC14>-<n>`，跨重启可区分（ADR-0127）。
- **R53**：`goal-mode verdicts --export <path>` 只读导出 JSONL（ADR-0128）。
- **R54**：`PLAN_STATUS` A/B 段同步：A 段补 R51–R53；B 段把"组标识持久化"改为"**全局唯一**"、
  把"判定导出"改为"**导出已完成，缺轮转**"、把 "groupKind 区分"改为"**判定策略**"（不再说"一律 normal"）。

### R70 内核/UI 职责划分核对（2026-10-30）

按"内核（公开仓）完成闭环职责、UI（外部仓）只做呈现与操作"核对：[GOAL02_KERNEL_UI_SPLIT_GAP_2026-10-30](../reports/GOAL02_KERNEL_UI_SPLIT_GAP_2026-10-30.md)。

**结论**：内核**尚不能闭合**。关键缺口 K1（目标设立入口）、K2（requirements↔任务映射）、
K3（契约变更 API）、K7（完成判定耦合）、K8（失活/归档）、K10（运行中暂停）；
K4/K5/K6/K9/K11/K12 为"已实现未接线"或低量级补齐。

**UI 侧**：`外部 UI 仓库` 目前**没有目标模式任务卡**（仅在索引里提及），且依赖 K1/K8/K9/K12 尚不存在。

### R71 内核缺口第一批（2026-10-30）

- **K9 状态视图**：`runtime.describeGoalStatus` + CLI `goal-mode status --goal <id>`（无状态 ⇒ 2）。
- **K8 失活**：`runtime.deactivateGoal`（关闭 + 解绑所有 mission + 刷新；**不删文件**，历史保留）。
- **K3 契约变更**：`validateGoalContractChange`（来源/revision/supersedes/总权重）+ `runtime.updateGoalContract`
  （累计预算不重置、旧证据作废并置 `requiresReplanning`）。
- **测试**：`tests/core/goal-contract-change.test.ts` 6/6 通过。
- **仍缺**：K1 目标设立入口、K2 requirements↔任务映射、K7 完成耦合、K10 运行中暂停；
  K4/K5/K6/K11 因**缺信号源**（不变量违规检出、证据失效检测、pauseConditions 结构化语义、
  任务总预算）暂不能诚实接线。ADR-0136。

### R72 要求 ↔ 任务节点映射（K2，2026-10-31）

- 新增 `GoalRequirementMappingStore`（`goal-mode/requirement-mappings/<goal>.json`）：绑定/覆盖/清除，
  记录写入时的契约 revision；revision 不一致 ⇒ 映射失效（不迁移）。
- 运行时 `bindRequirementTaskMapping`（校验契约与要求存在）；组结束算 V 时优先使用动态映射，
  无映射回退契约静态字段。
- **测试**：`tests/core/goal-requirement-mapping.test.ts` 5/5 通过。
- **未做**：无自动映射（须宿主/规划器显式写入）、无单节点解绑、运行时接线未集成测试。ADR-0137。

### R73 目标提案与用户确认（K1，2026-10-31）

- `proposeGoalContract`：只落提案（默认 30 分钟过期；`sourceRequestReference` 由 harness 注入），
  不落契约/不绑定/不派发。
- `confirmGoalContract`：必须 `isUserConfirmation:true` + 通过激活判定；过期/已确认给别的目标一律拒绝；
  通过后生成 revision 1 契约并写初始状态（任务节点留空给 K2）。
- **测试**：`tests/core/goal-contract-proposal.test.ts` 7/7 通过。
- **未做**：**未注册为 agent 工具**（模型还不能在对话里主动提议）、无 UI/提案列表/撤回、
  运行时接线未集成测试。ADR-0138。

### R74 目标完成耦合（K7，2026-10-31）

- 纯判定 `evaluateGoalCompletion`：实验关闭 ⇒ 不适用；revision 不一致/需重规划/暂停 ⇒ 拒绝；
  每条要求须 `valid` 且剩余量 0；多余依据拒绝；`lastPotentialValue` 必须为 0。
- 运行时端口 `missionCompletionGoalPort`（仅 `isGoalCompletionRequired === true` 时装配）：
  未绑定 ⇒ 不参与；契约/状态缺失 ⇒ 拒绝。
- `finishMission("done")` 先问目标，不通过 ⇒ **降级 blocked** + 升级原因（不先判完成后回滚）。
- **测试**：`tests/core/goal-completion-requirement.test.ts` 5/5 通过。
- **未做**：**默认关**；无集成测试；依赖 K2 映射（无映射时开启会几乎阻断所有完成）。ADR-0139。

### R75 组边界门禁复查（K10，2026-10-31）

- 编排器 `goalGroupBoundaryGatePort`：每个安全点（无在途任务）复查一次；不通过 ⇒
  `onUserEscalation` + `finishMission("blocked")` + 停止调度；**抛错同样保守停止**。
- 控制器仅在 **`isGoalModeEnforcementEnabled === true`** 且装配 resolver 时提供端口，
  复用 `observeGoalDispatchGate`（判定照常落盘/输出）。
- **默认（强制关）不装配**：行为不变，只观察。
- **未做**：无集成测试、无节流（每轮都查）、停止后无"恢复"入口；依赖 V/暂停准确性。ADR-0140。

### R76 暂停条件收窄为可评估枚举（K6，2026-10-31）

- 暂停条件从自由文本改为有限枚举：`budget-exhausted` / `deadline-passed` / `stagnation` /
  `requires-replanning`；**未知条件由契约校验拒绝**。
- 纯评估 `evaluateGoalPauseConditions`：只评估已声明条件，返回原因与触发项。
- 组结束（V 计算后）用**门禁实时计数**评估，触发 ⇒ `gate.pause(...)`，状态/快照自然带暂停原因。
- **测试**：`tests/core/goal-pause-conditions.test.ts` 8/8 通过。
- **未做**：`maximumWallClockSeconds` 未评估（无可靠目标开始时间）、无集成测试、暂停不自动恢复。ADR-0141。

### R77 预算取更严（K11，2026-10-31）

- 门禁新增 `applyExternalBudgetLimit`：有效上限 = **min(契约上限, 外部任务预算)**；
  拒绝时注明"取更严"与更严一方来源。
- `GoalGateCache` 接受 `externalToolCallBudget`，hydrate 还原门禁后注入；运行时选项
  `missionToolCallBudget`（**不持久化**，重启需重新注入）。
- **测试**：`tests/core/goal-budget-stricter.test.ts` 5/5 通过。
- **未做**：外部预算需宿主注入（未从 `maximumLoopIterations` 推导）、只覆盖工具调用数、
  无集成测试。ADR-0142。

### R78 安全不变量结构化 + 权限拒绝接入（K4，2026-10-31）

- `nonViolableInvariants` 收窄为枚举：`tool.permission-denied` / `scope.project-boundary` /
  `storage.protected-write` / `installation.gate`；未知标识由契约校验拒绝。
- 门禁 `recordInvariantViolation`（只有声明时才记录）+ `assertDispatchAllowed` ⇒
  `safety-invariant-violated`；**独立于 V**（不因 V 下降清除）。
- 生产者（当前唯一）：工具端口装饰捕获 `tool-permission-denied` ⇒ 上报；原错误照常抛出。
- **测试**：`tests/core/goal-invariant-violation.test.ts` 4/4 通过。
- **未做**：其余三个标识**无生产者**；违规**不持久化**；无集成测试；语义偏保守
  （任何权限拒绝都算）。ADR-0143。

### R79 证据失效的内核写入点（K5，2026-10-31）

- 纯变换 `buildInvalidatedGoalState`：指定要求 ⇒ `invalidated` + 原因、剩余量回权重、**重算 V**
  （`unreliable` ⇒ `null` 不给伪数字）、置 `requiresReplanning`/暂停原因/缺口、快照同步、revision+1；
  未知要求抛错（不静默忽略）。
- 运行时 `invalidateGoalEvidence`：写状态 + **同步所有已绑定 mission 的门禁**
  （V 可算 ⇒ `recordEvidenceInvalidation`；不可算 ⇒ 只 `pause`）。
- **测试**：`tests/core/goal-evidence-invalidation.test.ts` 3/3 通过。
- **未做**：**仍无检测器**（"何时失效"由宿主/未来检测器决定）、无集成测试、只到"要求粒度"、
  旧证据引用被覆盖。ADR-0144。

### R95 墙钟预算评估（K6 收尾，2026-11-01）

- 状态新增可选 `goalStartedAtIso`（创建契约时写入；旧状态缺失 ⇒ **不猜**、不评估墙钟）。
- `evaluateGoalPauseConditions` 在 `budget-exhausted` 声明且 `maximumWallClockSeconds` 非空、
  且状态有开始时间时，按 `now - started >= 上限` 触发暂停（原因写明已用秒数/上限）。
- **测试**：`goal-pause-conditions.test.ts` 10/10（新增超限触发、无开始时间不评估两条）。
- **未做**：派发前门禁仍只查绝对截止（`deadlineIso`），未按墙钟在派发时阻断；无集成测试。ADR-0158。

> R80–R94 的检查点记录见 `PLAN_STATUS.md` 154–167 与 `docs/adr/0145`–`0157`（卡片此处不再重复）。

### R96 组性质持久化（2026-11-01）

- 状态新增可选 `lastTaskGroupKind`（旧状态缺失 ⇒ null，不推断）；`finishTaskGroup` 接收 `groupKind`
  并在合并写回时保留暂停原因/缺口/`requiresReplanning`/消耗。
- `describeStatus` 返回该字段（CLI `goal-mode status` / SDK 可见）。
- **测试**：`goal-mode-store-group-kind.test.ts` 1/1；全量 471 files / 3594 tests。
- **未做**：真实 mission 落盘未复跑（性质提供者 R61 仍只在单测路径）、无历史列表。ADR-0159。

### R97 不变量违规持久化（2026-11-01）

- 状态新增可选 `invariantViolations[]`；`onGoalInvariantViolation` 内存记录 + 异步写状态（失败不阻塞工具）。
- `GoalGateCache.hydrate` 还原门禁后 `restoreInvariantViolations`：只接受契约声明的标识、重复恢复幂等；
  违规仍独立于 V。
- **测试**：`goal-invariant-violation.test.ts` 5/5（新增恢复只接受已声明标识 + 恢复后派发被拒）；
  全量 471 files / 3595 tests。
- **未做**：真实重启未演练；写入 fire-and-forget 可能丢一条；违规列表无上限。ADR-0160。

### R98 违规列表有界（2026-11-01）

- `GOAL_INVARIANT_VIOLATION_LIMIT = 200` + `appendBoundedInvariantViolation`（只留最近 N 条）；
  运行时写状态使用它，与判定记录口径一致。
- **测试**：`goal-invariant-violation.test.ts` 6/6（新增有界用例）；全量 471 files / 3596 tests。
- **未做**：丢弃不归档、上限不可配置、真实长跑未演练。ADR-0161。

### R99 每三组进展检查单测（2026-11-01）

- 新增 `goal-progress-stagnation.test.ts` 4/4：普通组三次检查未降 ⇒ 暂停；返工组不计停滞；
  V 下降清零；模型伪造 `recordedBy` 被拒。
- 全量 471 files / **3600 tests** 通过（首次达到 3600）。
- **未做**：真实多组 mission（缺分解器）；停滞与预算/墙钟暂停叠加未测。ADR-0162。

### R100 模型任务分解接入（2026-11-01）

- 门面新增 `isModelTaskPlanningEnabled` 透传；CLI `run --model-planning`。
- 规划器提示词注入**可用工具名**（`registry.getFullDescriptors()`），修掉"模型发明 write_file ⇒
  本地契约判未注册工具 ⇒ 降级单节点"的实测问题。
- **真实证据**：`mission-d5901d26` 产出 **2 节点**（T-01、T-02 依赖 T-01），
  `taskPlanningOutcome: "model"`（非降级）；该 mission 因模型未发完成控制事件而失败（非分解问题）。
- **测试**：全量 471 files / 3600 tests。
- **未做**：多组完成 + 每三组检查的真实演练；规划质量只校验工具名；`projectSummary` 仍为空。ADR-0163。

### R101 完成控制事件核查（2026-11-01）

- 提示**存在且启用**（`worker-agent.ts` 在 `requireCompletionEvent` 时注入末行 marker + 冻结 JSON）；
- provider 路径由门面**强制开启**（`public-sdk.ts:2772`），属既有安全设计；
- 补跑（加 `ASTARRAY_TRACE_COMPLETION=1`）：`mission-0524ccd3` **status=done**、
  `taskPlanningOutcome=model`、T-01/T-02 均 done ⇒ **两节点模型分解 + 完成事件可完整通过**。
  此前失败为**单次模型未遵守提示**，不是提示未注入/门禁错误。
- **测试**：全量 471 files / 3600 tests。ADR-0164。

### R102 多组 mission 真实演练（2026-11-01）

- 目标 `goal-mg`（预算 2、`budget-exhausted`、`req-1→[T-01,T-02]`）+ `--model-planning`：
  `mission-c6b13c65` **status=blocked**（CLI 与 summary 一致），tasks=2（`outcome=model`），
  T-01 done、T-02 failed；日志出现"预算已用尽，mission 停止"与"组边界拒绝继续调度"。
- 目标状态：`isPaused=true`、预算原因、`consumedToolCalls=2`、`lastPotentialValue=1`、
  `lastTaskGroupKind="normal"`、`gateSnapshot.completedGroupCount=3`。
- 证明：多组真实发生、组边界停止生效、终态 blocked 一致、组性质持久化生效。
- **未覆盖**：停滞暂停（需 9+ 组）、多组正常 V=0 收口、真实 rework 组。ADR-0165。

### R103 多组正向完成（2026-11-01）

- **发现**：`deterministic-check` 收据要求 `artifactPaths.length > 0`，导致只读任务（无产物）永远
  `unverified`，多组都 done 仍 V=1（`mission-791caa30` 实测被完成耦合拦下）。
- **改动**：验证收据只看 `hasVerifiedCompletionControlEvent`（产物对账仍在结案门禁）；
  组结束 V 计算与 `recomputeGoalPotential` 两处同步。
- **真实证据**：`mission-90bc56fb`（两节点、`--model-planning`、`--goal-require-completion`）
  **status=done**，T-01/T-02 均 done；`goal-mg3` **V=0**、未暂停、consumed=2、
  `completedGroupCount=3`、`lastTaskGroupKind="normal"`。
- **测试**：全量 471 files / 3600 tests。
- **未做**：停滞暂停（需 9 组）、真实 rework 组、证据强度下降的说明见 ADR。ADR-0166。

### R104 停滞暂停真实验证（2026-11-01）

- 方式：预置状态（`completedGroupCount=8`、`checksSinceLastReduction=2`）+ 真实 run 第 9/10 组，
  要求 `req-1 → T-999`（不存在节点，V 恒为 1）。
- 真实结果：`mission-894385cf` done（观察模式）；`goal-stag` **isPaused=true**、
  `pauseReason: "连续 3 次进展检查 V 未下降。"`、`checksSinceLastReduction=3`、`completedGroupCount=10`。
- 强制模式：`--goal-enforce` 下一次提交被**启动前阻断**（退出码 2，无副作用）。
- **测试**：全量 471 files / 3600 tests。ADR-0167。
- **未做**：真实跑满 12 组（历史为预置）、真实 rework 组、暂停不自动恢复。

### R105 收口：卡内验收条件与证据映射（2026-11-01）

| 卡验收条件 | 证据 | 强度 |
|---|---|---|
| 改写评分无法假完成 | `computeGoalPotential` 规则（只认确定性判据/独立验收） | 单测 |
| 计划拆分不降 V | 拆分守恒单测；两节点模型分解真实 mission（V=0） | 单测 + 真实 |
| 无证据不可降分 | 缺失/不可靠谓词 ⇒ `unverified`/`unknown` | 单测 |
| 模型改目标被拒 | `validateGoalContractChange`（来源/revision/supersedes/总权重） | 单测（6/6） |
| 无进展能暂停 | ADR-0167：真实组触发"连续 3 次进展检查 V 未下降" + 强制阻断下一 mission | **真实** |
| 重启预算不归零 | 状态持久化（`consumedToolCalls` 跨进程可见） | 部分（未做运行中重启恢复） |
| 外部变化使证据失效 | `invalidateGoalEvidence` 真实：暂停 + V 上升 + 需重规划 | **真实** |
| 权限门禁不因目标模式绕过 | 结构上未放宽；K4 违规记录/恢复单测 | 单测 |
| 用户仍能中断 | 既有 `cancelMission`（main-controller 单测） | 单测 |

**留作后续（不阻塞卡内"受约束推进"口径）**：
1. 真实 12 组停滞（R104 用了预置历史）；
2. 运行中重启恢复的端到端（预算不归零只有持久化证据）；
3. 真实 `rework` 组性质落盘；
4. 违规/裁决的归档与上限可配置；
5. 多任务规划质量（只校验字段/工具名，不判可执行性）；
6. 模型不守约时的重试提示（当前直接失败）。

**定位不变**：候选势函数是工程类比，稳定/收敛/安全是不同性质；本卡交付的是**受约束推进**，
不是"永不偏航"的证明。

### R106 违规丢弃归档（2026-11-01）

- `partitionInvariantViolations` 返回 `{kept, dropped}`；运行时把 `dropped` 追加到
  `<state>/goal-mode/invariant-violations-archive.jsonl`（失败不阻塞）。
- **测试**：`goal-invariant-violation.test.ts` 7/7（新增分区用例）；全量 471 files / **3601 tests**。
- **未做**：归档无读取入口/轮转/重试；真实超 200 条未演练。ADR-0168。

### R107 违规只读查看（2026-11-01）

- 新增 `goal-mode violations --goal <id> [--recent N] [--include-archive]`：读持久违规 + 可选归档
  （JSONL 坏行跳过），只读、不改状态。
- **真实夹具验证**：`goal-viol` 1 条持久 + 1 条归档，输出 `persistedCount=1, archivedCount=1`。
- **测试**：全量 471 files / 3601 tests。
- **未做**：归档轮转/按目标过滤、自动化测试、文本排版。ADR-0169。

### R108 强杀重启演练 + 在途组对账入口（2026-11-01）

- 强杀（T-01 done / T-02 running）后：租约未过期 ⇒ `mission-locked` 拒绝抢跑；过期后 ⇒
  `reconcile-first`（目标组未收口）拒绝重跑；新增 `goal-mode reconcile --goal --group --note`
  由操作者收口在途组（不重放、不推进 V），收口后仍被**任务级**对账拦住（`运行中任务副作用未知: T-02`）。
- 预算：崩溃前后 `consumedToolCalls=2`，**未归零**。
- **测试**：全量 471 files / 3601 tests。
- **未做**：任务级对账入口、对账后自动继续、`goal-mode reconcile` 自动化测试。ADR-0170。

### R109/R110 强杀恢复闭环（2026-11-01）

- 新增 `goal-mode reconcile-task`（任务级对账：running/blocked → pending，revision+1，不重放）。
- **真实 bug 修复**：`resumeMission` 只传未完成任务 ⇒ `TaskGraph` 报
  `T-02 依赖不存在的任务 T-01`；改为传**完整任务链**（done 节点不重跑）。
- **闭环证据**：强杀 → 组对账 → resume 仍拒（任务级）→ 任务对账 → 租约过期 → resume
  `{"status":"done","resumed":true}`，T-01/T-02 均 done，`consumedToolCalls=2` 未归零。
- **测试**：全量 471 files / 3601 tests。
- **未做**：对账命令无自动化测试、无一键继续、恢复组消耗未增加（只读任务无收据）。ADR-0171。

### R111 对账入口自动化测试（2026-11-01）

- `goal-reconcile.test.ts` 3/3：任务 `running→pending`（revision+1、其余不变）；已完成/空说明被拒；
  组对账清空在途组并写证据缺口。
- 全量 **471 files / 3604 tests**。
- **未做**：CLI 端到端、对账后 resume 的自动化集成、租约等待。ADR-0172。

### R112 违规归档轮转（2026-11-01）

- `goal-invariant-archive.ts`：上限 5000 行、保留 2 份；超限即 `.1→.2`、原文件→`.1`、清空主文件、删除超保留数。
- 运行时在"发生归档追加"后调用（正常零开销，失败忽略）。
- **测试**：`goal-invariant-archive.test.ts` 2/2；全量 **471 files / 3606 tests**（一次 unhandled 瞬时，重跑 exit 0）。
- **未做**：只在追加时触发、上限不可配置、读取入口不读 `.1/.2`、真实 5000 行未演练。ADR-0173。

### R113 调度器指令门面入口（2026-11-01）

- 门面新增 `sendMissionInstruction`（委托 `sendSchedulerInstruction`；unblock/retry/cancel/reassign）。
- **不加 CLI**：指令只对**同进程**调度器有效，headless 跨进程无效，加 CLI 会误导。
- **测试**：`goal-mission-instruction.test.ts` 1/1（无活动调度器时安全 no-op）；全量 471 files / **3607 tests**。
- **未做**：真实 rework 组闭环、指令回执、TUI/GUI 接入。ADR-0174。

### R114 rework 组性质真实演练（2026-11-01）

- 同进程宿主脚本：真实 provider + 模型分解两节点 → 等 T-01 running → 发 JSON 指令
  `{"action":"reassign","taskId":"T-02"}` → 第二组以 `rework` 启动。
- **真实 trace**：`groupStart starting=T-01 reworked=` → `reassign=T-02 reworked=T-02` →
  `groupStart starting=T-02 reworked=T-02`；目标状态 `lastTaskGroupKind="rework"`、组数 2。
- **约束**：指令必须是 JSON；发送时机须在编排器注册后、第二组启动前。
- **测试**：全量 471 files / 3607 tests。ADR-0175。
- **未做**：脚本未入库/无自动化、investigation 无信号、指令时机无产品级保障。ADR-0175。

### R115 完成控制协议缺失的有界重试（2026-11-01）

- `shouldRetryCompletionProtocolFailure`：仅"要求完成事件 + 原因匹配 + 未重试 + 未被其它机制重试"⇒ 重试一次；
  已早停续跑/权限重跑过则**不叠加**（保持总次数有界）。
- 重试走 reassign 语义（返工组），升级"有界重试（第 1/1 次）"。
- **真实证据**：两节点任务第一次缺事件 → 重试 → `mission-9d01d418` **done**（T-01/T-02 均 done）。
- **测试**：单测 4/4；全量 471 files / 3612 tests（首轮两条瞬时失败，重跑 exit 0）。
- **未做**：重试不改提示词、计数仅在内存、未造"重试后仍失败"实跑。ADR-0176。

### R116 真实 12+ 组停滞（2026-11-01）

- 目标 `goal-realstg`（`req-1→T-999`，V 恒为 1）+ `--model-planning`，**无预置状态**，连续 4 次真实 mission：
  groupCount 4→7→10→14，checks 0→1→2→3，第四次结束 **paused**（"连续 3 次进展检查 V 未下降"）。
- 强制模式：下一次提交被**启动前阻断**（退出码 2，无副作用）。
- **测试**：全量 471 files / 3612 tests。
- **注意**：组数 14（非恰好 12）；`invocation` 构造性目标；investigation 仍无信号。ADR-0177。

### R117 最终交付报告（2026-11-01）

- 新增 [GOAL02_FINAL_DELIVERY_2026-11-01](../reports/GOAL02_FINAL_DELIVERY_2026-11-01.md)：
  交付概览、**真实 mission 证据表**、自动化验证（471 files / 3612 tests）、
  验收条件对照、剩余 6 项、明确不宣称项。
- 本卡收口（不宣称"永不偏航"；剩余项见报告 §5）。

### R120 写回提案应用引擎（2026-11-01）

- `TaskLedgerBridge.applyWriteBackProposal`：只应用 `mark-sequence-done`；人工批准必填；
  revision 与提案及当前快照**双重校验**；其它动作跳过并说明原因；未装配端口明确拒绝。
- 控制器 `applyTaskLedgerWriteBack` 接 `TaskSequenceManageController.transitionTaskStatus`（自带审计）。
- **测试**：单测 4/4；全量 471 files / 3618 tests。
- **未做**：无 CLI 入口、无真实序列端到端、批准无身份校验、批量非原子。ADR-0179。

### R121 写回 CLI 与真实存储端到端（2026-11-01）

- 新增 `task-ledger apply-writeback --mission … --approved-by … --expected-revision …`：
  绑定索引补全 → 现生成提案 → revision 校验 → 应用（只 `mark-sequence-done`）。
- **真实存储端到端**（夹具 `mission-wb`）：T-01 done、序列 revision 2→4、审计追加；
  旧 revision 再应用 ⇒ `stale-revision`。
- **发现**：真实 mission 的 `T-01` 与序列的 `task-mission-<id>` **无共同 id** ⇒ `mark-sequence-done`
  在真实数据不可达（结构性缺口 ADR-0052/0110），本次靠夹具对齐才走到该分支。
- **测试**：CLI 测试 2/2；全量 471 files / 3620 tests。
- **未做**：真实数据不可达、批准无身份校验、批量非原子、无 --dry-run。ADR-0180。
