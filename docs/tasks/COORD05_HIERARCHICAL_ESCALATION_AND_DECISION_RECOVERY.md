# COORD-05　逐级请示、用户裁决与任务恢复

状态：`implemented-unverified`（2026-11-23 对账）：六个子卡核心与公开门面/调度闸门已落地并有反例；**D1 单通道锁定已实施**；整卡装配（真实任务链调度、秘书激活宿主、三路径端到端）仍未完成，见文末。

## 验收记录（2026-12-12）

- 现状对账：逐级请示/裁决/恢复的实现与测试入口均在（`coord05-*` 17 个测试文件）。
- L2 证据：`npx vitest run` 全部 `coord05-*` + `align01-*` → 23 files / 116 tests passed。
- 结论：维持 `implemented-unverified`（整卡装配：真实任务链调度、秘书激活宿主、三路径端到端仍未完成）。
- 下一步：按卡尾"整卡剩余"逐项做真实任务链端到端。

## 产品裁决与范围

Worker 通过现有反馈信箱向直属上级请示。上级在管理范围内优先查阅材料、协调所属任务并作出决定；越权或确实无法决断时才逐级上报。到当前主 Agent 仍无法决断时，由它汇总影响面、候选方案和推荐理由，请用户决定。秘书已激活时经秘书处呈交，否则直接呈交用户。

本流程在主层的下一站仅限用户裁决通道，不广播、不征询或选举同级主 Agent。此限制只适用于本卡的请示路由，验收须保护既有定向通信能力。复用反馈、澄清和序列控制入口，无需向模型注册新的通信写工具。普通协调在现有权限范围内执行；一次裁决不能替代工具权限审批。

## 实施任务

| 子卡 | 实施内容 | 完成证据 |
|---|---|---|
| 05-01 责任与交接 | 核对任务分解和序列记录已有的负责范围、发布者、输入输出、依赖和版本化文档引用，仅补缺失字段。组队提示明确哪些事项能自行决定、该读哪份材料、何时请示。动态进度写入任务或交接文档。旧任务缺字段时走已验证的归属关系；无法确定时报告缺失。 | 用一组跨职责样例证明，本级有材料且有权时直接解决，缺材料时能按需读取，超出权限时向上请示。模型自述不能代替归属与权限校验。 |
| 05-02 请示契约与路由 | 在反馈契约中关联稳定请求 ID、原始发起者、项目和任务、影响步骤、问题摘要、文档 ID 与 revision。控制面从真实上下文解析唯一直属上级。每层仅追加处置结论与引用；已查范围和转交原因可追溯。用当前处理人和预期版本保护状态迁移。沿真实管理树校验方向与环，不放宽既有同级转达跳数。 | 中间层结案后上层零消息；合法多层上报可达主层；重复、并发、关系变更、缺上级或成环均有确定结果。错误可诊断且不会改投其他主 Agent。 |
| 05-03 用户待决记录 | 复用用户澄清存储，保存原请求 ID、影响面、候选项、推荐理由、受阻步骤及自由答复。按项目和原请求幂等登记，区分首次无文件、损坏与暂时不可读。并发登记或答复不可覆盖其他记录；兼容已有澄清数据及调用方。 | 重试只生成一条待决事项；并发写不同事项均保留；记录损坏时停止覆盖并给出可恢复状态。 |
| 05-04 呈交与答复 | 主 Agent 生成决策摘要，控制面读取秘书实际激活状态并选择唯一通道；先持久化待呈交记录再发送。区分待呈交、已呈交、用户已答复。秘书仅转交并关联原问题。中途启停或投递故障按同一待决 ID 恢复；通道切换前核对既有回执。 | 有、无秘书各验证一次；重复呈交、秘书切换和重启均不产生第二个逻辑问题。只有与原项目、请求及用户身份匹配的答复才进入写回。 |
| 05-05 决定写回与恢复 | 本级决定和用户裁决都写回权威任务或交接文档，记录来源、版本和影响范围。仅显式依赖该决定的步骤等待，其他可运行任务继续调度。写回与推进使用同一决定 ID；恢复前核对取消状态、依赖和文档版本。发现冲突时保留决定并进入复核。 | 已回答但尚未写回、已写回但尚未推进两个崩溃点均可恢复。重复回复最多推进一次；迟到答案不能重启已取消任务；一次通知只发给受影响任务。 |
| 05-06 上下文与观测 | 工具结果和通知只携带必要摘要、稳定引用及变更版本。按需回访材料；记录每层注入量、未变版本重复读取、产生有效证据或解除阻塞的回访，以及跨层次数。复用 T09A 口径。 | 对同一任务样例保存请求体统计与文档读取记录，验证各层未复制历史全文、无关 Agent 未收到正文，且最终执行者能取得完整决定。缓存命中率单项不能作为通过证据。 |

## 实现入口

- 责任及归属核对从 `packages/core/src/orchestration/task-decomposition-contract.ts`、`task-publisher-feedback-route.ts` 和 `task-sequence-controllers.ts` 入手。分别查清任务发布者与真实直属上级，二者不同时按管理关系上报。
- 用户问题复用 `packages/core/src/orchestration/user-clarification.ts`。当前登记会生成随机 ID，读取异常会回退为空集合；先完成 05-03 再接自动呈交。
- 秘书激活及回执参考同目录 `secretary-policy.ts`、`secretary-relay-contract.ts`。核实生产装配是否实际提供呈交、回执及用户答复入口，只有契约函数时须补齐产品接线。
- 文档持久化核对现有交接存储的作用域，按实际任务归属选用权威文档。跨范围传递引用时仍逐次验证读取权。上下文指标参见 [T09A](accepted/T09A_CONTEXT_NODE_CLOSURE_AND_RECALL_TASK_CARD.md)。

## 整卡验收

通过正常运行时创建有依赖和无依赖的两个步骤，由 Worker 在真实反馈入口发起请示，贯通中间上级、主 Agent、用户答复、文档写回和指定步骤恢复。分别运行本级解决、用户直达、秘书呈交三条路径。检查收件人、转交次数、唯一待决 ID、文档 revision、实际执行次数和请求体内容。到主层未决时同级主 Agent 收件数必须为零。并行回归既有授权定向消息测试，证明流程边界仅作用于本卡路径。

用重复投递、进程重启、秘书切换、任务取消、陈旧文档版本和损坏存储覆盖失败恢复。运行定向集成测试及 `npm run check`，记录构建版本、命令、结果和未验证环境。纯函数测试、模拟存储或仅能查询待决列表均不足以关闭本卡。

## 进展（2026-11-22，05-03 用户待决记录）

- **读状态区分**：`UserClarificationStore.readState()` 返回 missing / valid / corrupted / unreadable；
  旧实现把所有读取错误一律回退空集合，损坏时下一次登记会覆盖用户问题。
- **破坏性写入 fail-closed**：register/answer 在损坏或暂时不可读时拒绝覆盖，并给出可诊断原因。
- **幂等登记**：新增 `sourceRequestIdentifier`，按（项目, 原请求）幂等——重试只生成一条，
  已有的（pending/answered）原样返回，不覆盖答案。
- **新字段**：`impactSummary` / `recommendedReason` / `blockedStepIdentifiers`，旧记录缺字段仍可读、可答复。
- **并发**：register/answer 在跨进程文件锁内读-改-写；两个实例并发登记 40 条全部保留。

反例（`coord05-clarification-record.test.ts` 7 条，旧实现 6 条红）：
① missing；② 损坏拒绝覆盖；③ 不可读拒绝写入；④ 幂等；⑤ 跨实例并发登记；⑥ 并发登记/答复互不覆盖；⑦ 旧记录兼容（绿）。

承重：暂存 `user-clarification.ts` 后 ①–⑥ 变红，⑦ 保持绿。

未做（本卡其余分项）：05-01 责任与交接、05-02 请示契约与路由、05-04 呈交与答复、05-05 决定写回与恢复、05-06 上下文与观测。
## 进展（2026-11-22，05-02 契约与路由核心）

新增 `escalation-contract.ts`（纯判定，无 I/O）：

- **真实管理树解析**：沿创建关系逐级向上；成环、自指、未知发送者一律拒绝并给稳定原因（不猜上级）。
- **方向校验**：单跳目标必须是唯一直属上级；越级/改投 ⇒ `direction-violation`。
- **用户通道**：到达创建者为空的个体（主层）后，目标为用户裁决通道；不征询同级。
- **处置链只追加**：每层追加结论 + 引用文档；`forwarded` 变更处理人并递增版本；
  `resolved` / `needs-user` 为终态，终态后任何追加 ⇒ `already-terminal`（中间层结案 ⇒ 上层零消息）。
- **迁移保护**：当前处理人 + 预期版本；版本过期/非当前处理人 ⇒ 拒绝且不改状态。

反例 8 条（`coord05-escalation-contract.test.ts`）：链解析、主层用户通道、成环、未知发送者、方向违规、
本层结案终态、转交、版本/处理人/非法转交。变异承重：关闭环检测 ⇒ ③ 红；关闭方向校验 ⇒ ⑤ 红。

未做（本卡其余）：反馈信封字段接线（稳定请求 ID/原发起者/文档引用进入真实反馈消息）、
控制面服务装配与端到端多层上报、05-01/04/05/06。
## 进展（2026-11-22，05-02 接线：请示信封字段 + 打开请示）

- **反馈信封登记**：`FeedbackMessage` 与 `feedbackMessageSchema` 新增可选
  `escalationRequestIdentifier` / `originalInitiatorAgentInstanceId` / `affectedStepIdentifiers` /
  `documentReferences[{documentIdentifier, revision}]`。zod 默认剥离未登记字段 ⇒
  不登记就会在反馈进程校验后静默丢失；空标识/空数组/负 revision 一律拒绝。
- **openEscalation**：校验请求标识、项目/任务/问题摘要、步骤与文档引用后，
  按真实管理树解析唯一直属上级并生成处置记录（`currentHandlerAgentInstanceId`；
  主层无法决断 ⇒ null = 用户通道），`originalInitiator` 缺省为发送者且不得被中间层改写。

反例：⑨ worker ⇒ 直属上级且字段保留；⑩ 主层 ⇒ 用户通道；⑪ 未登记/空标识拒绝；
⑫ 信封字段 schema 往返不丢；⑬ 空/负值拒绝。变异承重：暂存 schema 后 ⑫/⑬ 红。

未做：处置记录持久化存储与控制面服务装配、多层端到端投递；05-01/04/05/06。
## 进展（2026-11-22，05-04 呈交与答复）

新增 `decision-submission.ts`（存储 + 流程，端口注入）：

- **先持久化再发送**：`upsertPending` 落盘后才调用通道；通道失败时记录保持 `pending-record`（可恢复）。
- **唯一通道**：每次调用由 `isSecretaryActivated()` 读取**当前**激活状态，秘书激活走秘书端口，否则走用户端口。
- **状态机**：`pending-record → submitted → answered`；已呈交/已答复 ⇒ `duplicate`，不产生第二个逻辑问题。
- **重启恢复**：新存储实例仍读到待呈交记录；无回执时允许按当前秘书状态重新选择通道（通道切换前核对既有回执——有待回执即不再发送）。
- **答复写回**：必须与原项目、原请求匹配；未呈交不可答复；重复答复幂等（保留首次答复时间）。
- **损坏拒绝覆盖**：存档损坏 ⇒ `corrupted-store`，不写任何内容。

反例 7 条（`coord05-decision-submission.test.ts`）；变异承重：关闭"已呈交/已答复 ⇒ duplicate"守卫后 ④/⑤ 红。

未做：真实秘书/用户通道装配（宿主端口）、答复后的决定写回与步骤恢复（05-05）、05-01/05-06。
## 进展（2026-11-22，05-05 决定写回与恢复）

新增 `decision-writeback.ts`（存储 + 幂等推进流程，文档与任务端口注入）：

- **写回**：决定与用户裁决登记后写回权威文档，记录来源、文档 revision 与影响步骤；
  写回失败保持 `answered`（崩溃点 A），重试只补写一次。
- **只推进显式依赖的步骤**：仅 `dependsOnDecisionIdentifiers` 含该决定（或受影响的等待步）被推进；
  其他等待/可运行步骤不受影响。
- **崩溃点 B**：已写回未推进 ⇒ 重试只推进，不再写文档。
- **一次通知**：已通知步骤记入记录，重试跳过；重复调用 ⇒ `duplicate`，无任何副作用。
- **取消保护**：mission 已取消 ⇒ 不写回、不推进（迟到答案不重启任务）。
- **版本冲突**：文档 revision 回退 ⇒ 记录置 `conflict`、保留决定、不写不推进（进入复核）。

反例 7 条（`coord05-decision-writeback.test.ts`）；变异承重：关闭 duplicate 守卫 ⇒ ④ 红，
关闭 revision 冲突检测 ⇒ ⑥ 红。

未做：真实任务链/交接文档端口装配（当前为注入端口）、用户答复到本流程的控制面接线；05-01/05-06。
## 进展（2026-11-22，05-01 责任与交接）

新增 `responsibility-handoff.ts`（纯函数）：

- **权威推导**：负责人/发布者/依赖/工具/验收要求来自任务链字段；输入材料与交付物来自交接记录
  （文档 + 固定 revision），**既有字段原样保留、不覆盖**。
- **发布者回退**：缺失时按已验证归属关系（创建者）回退并标记 `via-creator`；仍无法确定 ⇒
  如实记入 `missingFields` 并给出请示提示，不按"最近任务"猜测。
- **能否自行决定**：验收要求明确且无前置依赖才可自行决定；存在依赖/缺验收/无工具时不能。
- **组队提示**：`describeResponsibilityInstructions` 固定顺序输出"可自行决定 → 该读的材料 → 何时请示 →
  缺失字段"，文本不含模型自述；缺失材料时明确"不得凭模型自述补全"。

反例 6 条（`coord05-responsibility-handoff.test.ts`）；变异承重：关闭发布者归属回退 ⇒ ② 红。

未做：动态进度写入任务/交接文档、任务链/移交文档的真实装配接线；05-06。
## 进展（2026-11-22，05-06 上下文与观测）

新增 `escalation-context-observation.ts`：

- **引用投影**：工具结果与步骤通知只含摘要、决定 ID、受影响步骤、文档引用 + revision 与只读提示；
  不复制历史全文（反例用"全文正文哨兵"钉住，投影长度受控）。
- **按需回访判定**：`recordDocumentRead` 按（个体, 文档, revision）判定"未变版本重复读取"；
  换 revision 或换个体不算重复。
- **观测账本**：分层注入量、有效证据回访、解除阻塞回访、跨层次数，快照可查；
  缓存命中率单项不构成通过证据——账本同时给出"哪些读取是重复/产生了证据"的事实。

反例 5 条（`coord05-context-observation.test.ts`）；变异承重：关闭重复读取判定 ⇒ ③ 红。

未做：真实请求体统计与文档读取记录的装配接线（T09A 口径的采集端）；COORD-05 整卡端到端。
## 进展（2026-11-22，控制面编排）

新增 `escalation-workflow.ts`（请求记录存储 + 编排）：

- `open`：按真实管理树解析目标并持久化记录；同 `requestIdentifier` 幂等（列表仍只有一条）。
- `handle`：当前处理人按"处理人 + 预期版本"追加结论；终态后拒绝（上层零消息）；
  `forwarded` 只变更处理人（**不触发写回**）；`resolved` 触发写回回调一次；
  `needs-user` 触发用户呈交回调一次；并发版本冲突不写。
- 用户通道（handler = null）允许**原发起者**登记 `needs-user`（主层汇总后请用户决定）。

反例 6 条（`coord05-escalation-workflow.test.ts`）+ 契约回归 13 条；
变异承重：让"转交"也触发写回回调 ⇒ ③ 红。

未做：真实任务链/秘书/用户通道装配、整卡三条路径（本级解决、用户直达、秘书呈交）的端到端证据。
## 进展（2026-11-22，公开门面入口）

- `AstarrayApplicationFacade` 新增 `openEscalation` / `handleEscalation` / `queryEscalation`：
  管理树由运行时 `AgentCreationRegistry` 推导（创建关系 + 未回收校验），门面与工作流共用同一实现。
- `handleEscalation` 的结局以**状态**为准：`resolved` / `submitted-to-user` 即使未注入回调也如实返回
  （回调可选，供装配层接写回/呈交）。
- SDK 导出六个 COORD-05 模块（契约/路由/编排/呈交/写回/观测）。

反例 2 条（`coord05-escalation-sdk-entry.test.ts`：打开→结案→查询→幂等重开；未登记发送者拒绝）；
该用例暴露并修正了"无回调时终态返回 updated"的缺陷。

未做：真实任务链/秘书/用户通道装配与整卡三条路径端到端。
## 进展（2026-11-22，05-05 任务链接线）

新增 `task-chain-decision-ports.ts`：把真实 `TaskStore` 接到 `DecisionWritebackPorts`。

- **文档 revision** = 任务链 revision；写回时校验期望 revision，不一致拒绝（不覆盖并发更新）。
- **写回** = 在任务链文档内**追加** `decisionApplicationEvidence`（同一次原子提交）；
  同一 `decisionIdentifier` 幂等（重复写回返回当前 revision、不重复追加）。schema 已登记该字段（zod 不剥离）。
- **状态映射**：显式依赖决定（`dependsOnDecisionIdentifiers`）且未完成的节点映射为
  `waiting-on-decision`；其他节点按真实状态；mission 状态可由装配层覆盖（任务链本身不记录取消）。
- **推进** 仍由调度器回调完成（`advanceStep`），适配器不直接改任务状态。

反例 6 条（`coord05-task-chain-ports.test.ts`：状态映射、幂等写回、revision 冲突、推进委托、
mission 不存在、与 05-05 写回串联）；变异承重：关闭等待映射 ⇒ ①/⑥ 红。

未做：调度器 `advanceStep` 的真实实现、秘书/用户通道装配、整卡三条路径端到端。
## 进展（2026-11-22，调度闸门）

- `TaskGraph` 新增 `appliedDecisionIdentifiers`：构造时从任务链 `decisionApplicationEvidence` 读取，
  运行时可用 `markDecisionApplied` 登记；`findRunnableTaskIds` 要求节点的
  `dependsOnDecisionIdentifiers` 全部已写回，否则**不进入可运行集合**。
- `DagScheduler` 暴露 `markDecisionApplied` / `isDecisionApplied`：写回后下一轮调度即可放行。
- 效果：依赖决定的步骤在决定写回前"等待"，其他可运行任务照常调度；下游仍受普通依赖约束。

反例 5 条（`coord05-decision-gating.test.ts`）；变异承重：关闭闸门 ⇒ ①/③/⑤ 红。

未做：调度器 `advanceStep` 的生产接线（写回后调用 `markDecisionApplied`）、秘书/用户通道装配、整卡端到端。
## 验收小结（2026-11-22）

| 子卡 | 已落地（有反例） | 未完成 |
|---|---|---|
| 05-01 责任与交接 | 权威推导/发布者归属回退/组队提示（6 条） | 动态进度写入、任务链真实装配 |
| 05-02 契约与路由 | 链解析/方向/环/处置链/信封字段/openEscalation（8+5 条） | 控制面服务装配与真实反馈入口 |
| 05-03 用户待决记录 | 读状态/幂等/并发/旧记录兼容（7 条） | —— |
| 05-04 呈交与答复 | 先落盘/通道/恢复/答复幂等（7 条） | 真实秘书/用户通道端口 |
| 05-05 写回与恢复 | 两个崩溃点/一次通知/取消/冲突 + 任务链端口 + 调度闸门（7+6+5 条） | 编排器自动调用 markDecisionApplied 的生产接线 |
| 05-06 上下文与观测 | 引用投影/重复读取/观测账本（5 条） | 真实请求体统计采集端 |

公开入口：`AstarrayApplicationFacade.openEscalation/handleEscalation/queryEscalation`（2 条门面反例）。
全量门禁：见各轮 PLAN_STATUS 记录；最近一次 886 files / 5682 tests，仅 3 条已复现本机环境失败。

**整卡验收未完成**：三条路径（本级解决/用户直达/秘书呈交）的运行时端到端、重启/通道切换/取消/损坏存储组合。
## 进展（2026-11-22，用户答复 → 写回 → 任务链接线）

新增 `decision-application.ts`：`applyUserDecision` 把 05-04 与 05-05 接成产品路径——

1. `markAnswered` 校验原项目/原请求与"已呈交"前置（不匹配/未呈交拒绝）；
2. 以**同一决定 ID** 登记写回记录（重复答复不生成第二条）；
3. `applyDecisionWriteback` + 真实 `TaskStore`：追加 `decisionApplicationEvidence`，
   只推进显式依赖该决定的等待步骤；
4. mission 已取消 ⇒ 拒绝且不写回不推进；任务链不可读 ⇒ `writeback-deferred`（可重试，不谎报成功）。

反例 6 条（`coord05-decision-application.test.ts`）：happy path、重复答复幂等、项目不匹配、未呈交、
mission 取消、任务链缺失。变异承重：关闭取消守卫 ⇒ ⑤ 红。

未做：秘书/用户通道与编排器自动调用 `markDecisionApplied` 的运行时装配；三路径端到端。
## 进展（2026-11-22，直接用户通道接线）

- 新增 `clarification-decision-channel.ts`：`createClarificationUserChannel` 复用 05-03 的
  `UserClarificationStore` 作为**直接用户通道**——`sourceRequestIdentifier = submissionIdentifier`
  保证重试/重启只生成一条待决事项；候选、推荐理由、受阻步骤原样带入；回执 = 澄清记录标识。
- `DecisionSubmissionRecord` / 通道端口补充可选 `ownerAgentInstanceId` / `taskIdentifier`
  （旧记录兼容；缺失时通道明确拒绝，不伪造提交方）。
- 反例 4 条（登记一次、重复幂等、重启后不重复、缺提交方/任务拒绝）；变异承重：
  移除 `sourceRequestIdentifier` ⇒ ① 红。

**仍缺**：秘书通道的真实激活状态（仓库内无 secretary 激活存储，仅有策略函数）；
该端口需产品/宿主提供"秘书已激活"的权威状态来源。
## 进展（2026-11-22，写回后通知运行中调度器）

- `MissionOrchestrator.markDecisionApplied` 委托给 `DagScheduler`；`MainController.markDecisionAppliedForMission`
  只对**运行中的** mission 登记（返回 false = 无活动编排器，下一轮新调度器从任务链证据读取），
  不创建调度器、不直接派发。
- `applyUserDecision` 新增 `onDecisionApplied` 钩子：写回成功（advanced）后调用一次；
  重复答复（duplicate）不再通知。装配层可把它接到 `controller.markDecisionAppliedForMission`。

反例 3 条（`coord05-decision-dispatch-wiring.test.ts`）：通知一次/重复不通知、orchestrator 委托、
controller 只登记活动 mission。变异承重：移除钩子调用 ⇒ ① 红。
## 进展（2026-11-22，门面答复入口 + 调度唤醒）

- `MissionOrchestrator.markDecisionApplied` 在登记后调用 `wake()`：下一轮 `scheduleRound` 立即重算
  ready-set（不直接派发工具）。
- `AstarrayApplicationFacade.applyUserDecision`：门面完成"答复 → 写回任务链 → 通知运行中调度器"；
  无活动编排器时返回 false 不影响写回（下一次调度从任务链证据读取）；步骤推进由调度器重算完成。
- 反例：门面 2 条（写回+幂等、项目不匹配拒绝）+ 调度接线 3 条（含唤醒）。
  变异承重：移除 `wake()` ⇒ 调度接线 ② 红。

未做：秘书激活状态（产品阻塞）、三条路径的真实运行时端到端。
## 进展（2026-11-23，秘书通道端口）

- 新增 `secretary-decision-channel.ts`：`createSecretaryDecisionChannel` 把"秘书是否激活"与"如何投递"
  都作为**宿主注入**能力（仓库内无权威激活状态，不猜、不默认开启）；
  - 未激活 ⇒ 抛错 ⇒ `submitDecision` 记 `channel-unavailable`，记录保持待呈交；
  - 投递失败/空回执 ⇒ 同样拒绝，不伪造回执；
  - 成功 ⇒ 返回真实回执标识；已呈交后重复呈交 ⇒ `duplicate`，不再投递。
- 反例 6 条；**变异承重**：关闭激活守卫 ⇒ ⑥（直接调用通道）红。
- **仍未完成**：激活状态与投递器的真实宿主实现（产品接线）；三路径端到端。
## 进展（2026-11-23，门面决定呈交入口）

- `AstarrayApplicationFacade.submitDecisionSummary`：呈交决策摘要——有秘书且激活 ⇒ 秘书通道；
  无秘书或未激活 ⇒ **回退直接用户通道**（登记 05-03 待决记录）；秘书投递失败 ⇒ `channel-unavailable`
  且保持待呈交，不伪造回执。
- 反例 4 条（直接用户/秘书回执/未激活回退/投递失败保持）；**变异承重**：把默认激活改为 true ⇒ ① 红。
- **仍未完成**：真实秘书激活状态与投递器（宿主/产品实现）、三路径端到端。
## 进展（2026-11-23，用户路径端到端）

`coord05-user-path-e2e.test.ts` 跨模块证明完整用户路径：

1. 门面 `submitDecisionSummary`（无秘书）⇒ 直接用户通道登记**一条**待决记录；
2. 写回前同一任务链 ⇒ 依赖步骤**不可派发**；
3. 门面 `applyUserDecision` 答复 ⇒ 真实 `TaskStore` 落 `decisionApplicationEvidence`；
4. 读回任务链 + `markDecisionApplied` ⇒ 依赖步骤与无关步骤**都进入 ready set**。

**口径**：这是组合证据（各单元已有自己的变异承重），证明"用户回答后等待步骤真的可派发"，
不是新的语法层反例；秘书/agent 两条路径仍缺真实宿主实现。
2026-11-23 施工入口：历史待决项按[当前产品决策与验收口径](../reports/PRODUCT_DECISIONS_2026-11-23.md)执行。实施进度与剩余证据仍按本卡记录。

## 进展（2026-11-23，D1 单通道锁定）

- `DecisionSubmissionRecord` 新增 `selectedChannel`，`lockSelectedChannel` 在**首次尝试前**一次性锁定通道；
- 重试沿用**同一通道 + 同一待决 ID**：即使秘书已激活/未激活变化，也不切换通道（避免双发）；
- 权威激活状态**读取失败** ⇒ `channel-unavailable` 且不锁定通道（保持待呈交，稍后重试）；
- 已知未激活 ⇒ 首次即选直接用户通道。
- 反例 4 条（读取失败保持、首次未激活锁定用户、投递失败锁定秘书且不切用户、锁定后重试成功）；
  既有"重启换通道"用例按 D1 更正为"不换通道"。
- 门禁：896 files / 5729 tests 全绿。

> **2026-11-30（NEXT60 R9）：通道缺失改为 fail-closed + 呈交/写回落盘**
>
> - **真实缺陷（已修）**：`EscalationWorkflow.handle` 在未装配 `onSubmitToUser` / `onResolved` 时
>   **静默返回 `submitted-to-user` / `resolved`** —— 处置记录写入了，但"呈交/写回"什么也没发生。
>   现在分别拒绝为 `user-channel-unavailable` / `write-back-unavailable`（处置仍持久化，不丢记录）。
> - **门面接线**：新增 `escalation-user-channel-store.ts`，门面把呈交与写回落到状态目录下的
>   **元数据回执**（请求 ID/状态/版本/问题摘要/时间；不含凭据与正文；按请求幂等覆盖）。
> - 反例：`coord05-escalation-workflow.test.ts` ⑧⑨（无通道 ⇒ refused）+ `coord05-escalation-sdk-entry.test.ts` ②
>   （门面呈交/写回确实落盘）。
> - **仍未做（如实）**：真实用户界面通道、**任务链/步骤恢复的写回**（当前只有回执落盘）、05-01/05-06 剩余。
>   COORD-05 整卡仍为 `implemented-unverified`。

> **2026-11-30（NEXT60 R16）：advanceStep 生产接线（05-05 最后一项）**
>
> - 门面 `applyUserDecision` 的 `advanceStep: async () => undefined` **空实现已替换**：
>   经 `decision-step-advance.ts` 调用控制器 `dispatchMissionTask` 真实派发依赖步骤。
> - 语义：`mission-not-active` ⇒ **延后推进**（答复已写回、步骤保持 waiting-on-decision，不报失败、不声称已推进）；
>   其他拒绝（如依赖未满足）⇒ **抛错**（不把没推进报成已推进）。
> - 反例 4 条：`tests/core/unit/coord05-decision-step-advance.test.ts`（接受/延后/其他拒绝）；既有门面与端到端用例回归通过。
> - **已知限制（如实）**：延后推进时 `advancedStepIdentifiers` 仍会记录该步骤（写回层不知晓派发结果）；
>   要彻底区分"已推进/延后"需改写回记录契约，留待后续切片。
