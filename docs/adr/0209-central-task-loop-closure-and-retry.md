# ADR-0209 中心任务循环、三态闭合与可恢复重试

- 状态：Accepted（设计冻结，实施由任务卡分阶段完成）
- 日期：2026-12-11
- 关系：扩展 ADR-0013（Agent 待办偏序集）、ADR-0015（明确完成与早停恢复）、ADR-0022（默认 Agent 控制流）、ADR-0031（任务上下文与依赖引用）、ADR-0054（调度退避）。与旧 ADR 冲突时，本 ADR 对“中心任务循环”范围优先。
- 实施卡：[CENTRAL_TASK_LOOP_CLOSURE_AND_RETRY_TASK_CARD.md](../tasks/CENTRAL_TASK_LOOP_CLOSURE_AND_RETRY_TASK_CARD.md)

## 1. 背景

现有任务序列与任务链已经支持偏序、优先级、任务包、完成事件和发布者反向反馈，但缺少一个严格的“中心任务循环”：

- 一个 Agent 同时只应围绕一个中心任务工作；
- 任务树邻居只提供上下文，不能被顺手执行或改状态；
- 模型必须通过闭合工具结束中心任务，而不是仅靠自然语言或请求结束；
- 闭合不止“完成”和“条件不足”，还需要“任务需要微调”；
- 闭合与答复发布者必须绑定，不能只闭合不汇报；
- 网络、配置、Provider 配额等可恢复失败不能永久 `blocked`，应按原因等待并自动重试。

现有设计的核心缺口：

- `AgentTaskStatus` 有 `pending/running/blocked/done/failed/cancelled`，没有“条件不足延后”和“微调”闭合态；
- 模型只有只读 `taskSequenceStatus`，没有闭合工具；
- Worker 结束时自动 `reportOutcome`，但闭合与答复不是原子契约；
- 失败退避多为“最多 3/5 次后人工”，没有针对网络恢复、配置补齐、Provider 配额恢复的长期等待策略；
- 已完成节点只是从活动视图隐藏，没有“归档并移出活动序列”的明确记录。

## 2. 术语

- **中心任务（center task）**：当前 Agent 唯一处于 `active` 执行阶段的任务节点。Agent 一次只能围绕它工作。
- **邻居任务（neighbor task）**：中心任务在任务 DAG 中的前驱、后继及显式关联节点。邻居只读，用于上下文，不因被看到而成为可执行任务。
- **任务闭合（closure）**：通过受控工具结束中心任务，使其离开 `active`，进入 `completed`、`deferred` 或 `adjusted` 闭合态。
- **闭合应答（closure reply）**：闭合时向任务发布者发送的结构化现状总结。闭合与应答必须绑定。
- **微调（adjust）**：中心任务内容不合理或需要改写时，保留原发布者，生成内容调整后的新任务，并让新任务接替原任务在 DAG 中的执行位置。
- **重试等待（retry-wait）**：可恢复失败后的非终态；任务仍是中心任务，只是执行暂停到下一次时间/事件。

## 3. 决策

### 3.1 每个 Agent 一个任务序列，一个中心任务

1. 每个承担执行或调度职责的 Agent 在自己的记忆域维护任务序列；序列仍以 DAG 保存偏序。
2. 调度器一次只把一个节点装配为当前 Agent 的**中心任务**；不得同时把多个节点作为可写中心任务。
3. 中心任务之外的节点全部按**只读**装配：模型可以读取其标题、状态、依赖、来源、摘要、显式引用，但不能修改其状态、依赖、内容、优先级或归档状态。
4. 模型侧任务写权限收口为一个工具：`closeCentralTask`。它只能作用于当前中心任务。
5. 发布者控制面仍可插入、撤销、重排任务；这些不是模型工具权限。

### 3.2 中心任务生命周期

```text
pending
  → active
      → completed   → archived
      → adjusted    → archived（原任务），新任务接替
      → deferred    → 仍在活动序列（等待条件/重排）
      → retry-wait  → active（时间或事件满足）
      → failed      → 人工/策略处理
      → cancelled   → archived
```

- `active`：当前 Agent 正在处理，且是唯一可写状态节点。
- `completed`：模型声明完成且本地完成门禁通过。
- `adjusted`：模型声明任务需要微调，原节点被新节点替代并归档。
- `deferred`：模型声明条件不足，任务保留在活动序列；位置由模型选择“下一位”或保持当前优先级等待。
- `retry-wait`：可恢复失败，任务保留为中心任务，按重试策略自动恢复，不进入终态。
- `archived`：从活动 DAG 移出，历史、来源、审计和归档指针保留。

`completed` 与 `adjusted` 是“闭合后归档”；`deferred` 是“闭合但保留”。三者都算“中心任务已闭合”，因此循环可以抽取下一任务。

### 3.3 三态闭合工具

新增模型工具：

```text
closeCentralTask({
  taskSequenceId,
  centerTaskId,
  expectedRevision,
  closureMode: "complete" | "defer" | "adjust",
  summary,
  publisherReplyIdentifier,
  deferredPosition?: "next" | "keep",
  adjustedTask?: {
    title,
    content,
    acceptanceCriteria?,
    reason
  }
})
```

约束：

1. `closureMode=complete`：
   - 必须有 `publisherReplyIdentifier`；
   - 本地完成门禁仍独立校验产物、证据、未决调用和 revision；
   - 通过后原任务 `completed` 并归档。
2. `closureMode=defer`：
   - 必须说明 `blockReason`/条件缺口；
   - 必须指定 `deferredPosition`：
     - `next`：移到序列下一个可执行位置；
     - `keep`：保留当前位置，等待条件或发布者处理；
   - 任务未被归档，不释放后继依赖；发布者可重新激活。
   - **顺延重置（2026-12-12 用户决策）**：
     - 同一序列内任一任务 `complete` ⇒ 在**同一事务**内把所有未达上限的 `deferred`
       节点重置回 `pending`（"另一任务成功改变了项目状态，条件可能已满足"）；
       `adjust` 不触发重置（替代任务本身已入队）；
     - 位置语义在重置时落地：`next` 保留原 `createdAtIso`（同优先级最前）；
       `keep` 以重新激活时间排就绪队尾；
     - 每个节点记录 `deferCount`/`lastDeferReason`/`lastDeferPosition`/`lastReactivatedAtIso`，
       闭合记录持久化 `blockReason`/`deferredPosition`；
     - **自动重置上限 3 次**：用尽的节点保持 `deferred`，只能由发布者/用户经
       `reactivateDeferredTask` 显式激活（防"重置→条件仍不足→再顺延"乒乓活锁）；
       上限不阻止 defer 本身（未闭合不得抽下一任务，拒绝闭合即构造性死锁）；
     - 没有可抽取的 pending 但仍有顺延任务时，抽取返回 `only-deferred`（携带任务摘要与
       缺口），循环进入空闲/等待事件，**不得**忙轮询或自动拉起顺延任务；
       状态视图以 `deferredTasks` 呈报，使"全顺延"与"全完成"可区分。
3. `closureMode=adjust`：
   - 必须提供 `adjustedTask.title/content/reason`；
   - 必须提供发布者答复；
   - 新任务保留**原发布者、来源层级和来源身份**，只允许修改内容/验收说明；
   - 原任务 `adjusted` 并归档，归档记录 `supersededByTaskId` 指向新任务；
   - 新任务接替原任务在活动 DAG 中的位置，自动成为下一中心任务。

### 3.4 闭合与答复的原子绑定

新增模型工具：

```text
replyToTaskPublisher({
  taskId,
  replyIdentifier,
  summary,
  status,
  reason?
})
```

规则：

1. 模型必须先调用 `replyToTaskPublisher` 生成一条与任务、发布者、中心任务 execution 绑定的持久化答复记录。
2. `closeCentralTask` 必须携带该 `publisherReplyIdentifier`；服务端校验：
   - 答复属于同一任务；
   - 答复收件人是该任务发布者；
   - 答复未被其他闭合消费；
   - 答复内容摘要非空。
3. 闭合事务同时写入：
   - 任务状态；
   - 归档记录或 deferred 位置；
   - 答复 outbox 记录；
   - 审计事件。
4. 网络发送失败不回滚闭合；答复 outbox 以幂等键持久化并自动重试。**没有 outbox 记录时闭合必须失败**。
5. 不允许“闭合成功但答复从未登记”。答复发送状态与闭合状态分开查询。

### 3.5 微调的 DAG 语义

微调必须**明确保留 `P → N` 依赖**，不能用替换边把 P 从图中抹掉：

```text
原任务 P（入边集合 Pred→P，出边集合 P→Succ）
  → P 的入度保留：Pred → P 不变
  → P 的出度改为只有 N：P → N
  → N 的入度只有 P：dependsOn(N) = [P]
  → 原 P 的每个后继 S：P → S 改为 N → S
  → P 状态 = adjusted，归档但保留为“依赖壳节点”
  → 新任务 N 的状态 = pending，成为下一中心任务
```

关键解释：

- P **不再可执行、不会被抽取为中心任务**，但为了保留 `P → N` 和原入度，P 仍留在图结构中作为闭合依赖壳；
- P 的入边保持原样，因此 P 的历史依赖关系不丢失；
- N 只依赖 P，不直接继承 P 的前驱；
- P 的所有后继改为依赖 N，保证后继不会悬空；
- 归档记录仍写 `supersededByTaskId=N`，但 P 不因“归档”而从图结构删除；
- 自动循环在 P closed 后立即抽取 N；
- 若 N 再被微调，形成 `P → N1 → N2` 的链，每层入度/出度规则相同。

这样：

- 新任务保持原发布者，不改来源和优先级；
- 新任务内容可调整，但不得假造用户来源；
- 所有原后继仍被保留，不会因微调丢失；
- 自动循环立即抽取 N 作为下一中心任务，不等待人工重新插入；
- 若 N 仍被微调，可继续形成 `P → N1 → N2` 的历史替代链。

### 3.6 二次进入的强制闭合提示

每个中心任务维护：

```text
centerEntryCount
lastCenterEntryAtIso
closureRequiredOnReentry
```

规则：

1. 任务第一次作为中心任务进入装配上下文时，`closureRequiredOnReentry=false`。
2. 同一任务第二次或以上进入上下文时，必须设置 `closureRequiredOnReentry=true`，并在系统上下文/任务装配块中显式写入：
   - “该任务已多次进入中心任务上下文；本轮必须调用 `closeCentralTask` 闭合，不能再次直接结束本轮。”
3. 该提示不是给模型“建议”，而是可审计的装配字段；重复进入次数和提示内容写入上下文装配记录。
4. 未闭合时不得抽取下一任务；不得因为输出结束而释放中心任务。

### 3.7 邻居上下文只读

中心任务的装配上下文包含：

```text
centerTask              // 可写状态（仅通过闭合工具）
neighborTasks           // 只读：前驱、后继、显式关联节点
  - taskId/title/status/publisher/summary/externalReference
  - relation: predecessor | successor | reference
allowedMutationTaskIds = [centerTaskId]
taskSequenceRevision
centerEntryCount
closureRequiredOnReentry
```

禁止：

- 自动执行邻居任务；
- 自动修改邻居状态、依赖、内容或优先级；
- 把邻居的产物当成中心任务已完成；
- 因邻居可读而扩大工具权限或工作范围。

邻居读取仍受既有敏感内容、权限和上下文预算约束。

### 3.8 可恢复重试

执行失败先分类，不直接进入永久 `blocked`：

| 类别 | 示例 | 处理 |
|---|---|---|
| `transport-unavailable` | 网络断开、连接重置 | 保留任务，网络恢复事件触发重试 |
| `configuration-missing` | 未配置 Provider/凭据/模型 | 保留任务，配置 revision 变化触发重试 |
| `provider-quota` | 余额不足、套餐/配额耗尽 | 读取 `Retry-After`；无明确值默认 5 小时 |
| `provider-rate-limit` | 429/限流 | 按 `Retry-After` 或指数退避，有上限 |
| `provider-transient` | 5xx、断流、超时 | 有界指数退避后重试 |
| `provider-fatal` | 认证失败、模型不存在、请求非法 | 不自动重试，升级人工 |
| `permission` | 权限拒绝/撤销 | 不自动重试，升级人工 |
| `non-idempotent-unknown` | 副作用结果未知 | 不自动重试，进入人工对账 |

重试记录至少包含：

```text
executionAttemptIdentifier
retryClass
attemptCount
firstFailedAtIso
nextAttemptAtIso
lastErrorCode
isAutomatic
```

规则：

- 重试期间任务仍为中心任务，状态为 `retry-wait`，不释放后继依赖；
- 网络恢复、配置 revision 变化、配额时间到达、限流时间到达分别作为唤醒事件；
- 重试必须幂等，不重复已确认的非幂等副作用；
- 达到类别上限或不可恢复类别才进入 `failed/blocked`；
- 用户可查看“为什么还没开始/为什么在等”，并看到下一次尝试时间；
- 不允许无限忙轮询；等待使用有界调度器。

### 3.9 归档

- `completed`、`cancelled` 的节点从可执行节点集合移出；
- `adjusted` 节点移出可执行集合，但**保留为依赖壳节点**以维持 `P → N` 与 P 的原入度；
- 归档记录包含：任务快照、来源、发布者、闭合模式、闭合时间、答复 outbox 标识、审计 revision；
- `adjusted` 归档记录额外包含 `supersededByTaskId`、微调原因、原任务 revision、新任务 revision；
- 归档不删除历史，不删除发布者关系，不删除失败/答复记录；
- `deferred` 不归档，仍在活动序列中可重新激活。

### 3.10 自动循环

```text
抽取中心任务
→ 装配中心任务 + 只读邻居
→ 执行/等待重试
→ closeCentralTask（complete / defer / adjust）
→ 登记答复 outbox
→ 归档或保留节点
→ 重算 ready set
→ 抽取下一中心任务
```

- 闭合前不得抽取下一任务；
- `adjust` 后立即把新任务作为下一中心任务；
- `defer` 后根据位置选择下一可执行节点；顺延任务的唤醒源只有**两个事件**：
  同序列另一任务 `complete`（事务内重置，见 §3.3）与发布者/用户显式激活；
  不顺延任务配定时器、不做忙轮询重试；
- 没有可执行节点时进入空闲/等待事件，不忙轮询。

## 4. 不变量

1. 一个 Agent 同时只有一个中心任务。
2. 模型对任务节点只有中心任务闭合写权限；邻居全部只读。
3. 闭合必须经过 `closeCentralTask`，且必须绑定发布者答复记录。
4. 完成声明不是完成事实；本地门禁仍可拒绝。
5. 微调不得改变原发布者/来源层级，不得丢失原后继依赖。
6. 归档可隐藏节点，但不得删除历史、审计和发布者关系。
7. 可恢复失败不得伪装成永久 blocked；不可恢复失败不得自动无限重试。
8. 二次进入必须显式要求闭合，不得静默开始新一轮。
9. 不因读取邻居而扩大工具权限或执行邻居任务。

## 5. 兼容与迁移

- 现有 `AgentTaskStatus`、`TaskBlockedEventV1`、`ASTARRAY_TASK_COMPLETION_V1` 继续保留；本 ADR 新增 `active/deferred/adjusted/retry-wait/archived` 语义，需迁移映射：
  - 现有 `running` → `active`；
  - 现有 `blocked` 中“需用户输入”保持 blocked；
  - 现有“可恢复失败”迁移为 `retry-wait`；
  - 现有 `done` 迁移为 `completed` 后归档。
- 旧任务链没有中心任务字段时，按单节点链兼容读取，不伪造邻居。
- 旧闭合事件没有答复绑定时，只允许在迁移窗口内读取为“历史闭合，无答复记录”，不得新产生此类闭合。

## 6. 验收重点

- 中心任务唯一性与邻居只读反例。
- 三种闭合模式的合法/非法路径。
- 闭合 + 答复 outbox 的原子性、幂等与网络失败不回滚。
- 微调替换后原后继仍保留、发布者不变、自动抽取新任务。
- 二次进入上下文含强制闭合提示，未闭合不抽下一任务。
- 网络/配置/配额/限流/瞬时/永久错误的重试分类与时间推进。
- 重启后中心任务、重试计时、闭合意图、答复 outbox 不丢失。
- 归档记录可追溯 `supersededByTaskId`。

## 7. 未完成 / 实施状态

本 ADR 只冻结设计，**尚未实现**：

- 新任务状态与归档存储；
- `closeCentralTask`、`replyToTaskPublisher` 工具；
- 微调 DAG 替换算法；
- 二次进入计数与上下文装配；
- 重试分类、时间轮与恢复事件；
- GUI/API 展示；
- 全量测试与真实运行验收。

实施顺序与证据要求见任务卡。
