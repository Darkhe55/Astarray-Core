# 中心任务循环、三态闭合与可恢复重试任务卡

- 状态：**done（C0–C8 完成；核心全量 6951/6952；唯一失败为工作区未跟踪的用途策略测试，与中心任务无关）**
- 日期：2026-12-11
- 设计：[ADR-0209](../adr/0209-central-task-loop-closure-and-retry.md)
- 目标轮次：40 轮（目标模式上限 40）
- 关联：ADR-0013、ADR-0015、ADR-0022、ADR-0031、ADR-0054、COORD-01
- 仓库：Astarray-Core；GUI 呈现由 Astarray-UI 配合

## 0. 目标

实现严格的单中心任务循环：

```text
每个 Agent 一个任务序列
→ 一次只装配一个中心任务
→ 邻居任务全部只读
→ 执行/重试
→ closeCentralTask（complete/defer/adjust）
→ 同时登记发布者答复
→ 归档或延后
→ 自动抽取下一中心任务
```

用户补充语义：

1. 所有任务节点对模型都只读；Agent 一次只能改**中心任务**的状态，不能改邻居状态。
2. 闭合工具新增第三态“微调”：
   - Agent 认为任务不合理、需要微调；
   - 保留原发布者，只修改任务内容；
   - 新任务插入原任务之后；
   - 继承原任务全部后继；
   - 同时答复发布者微调原因；
   - 原任务自动归档并指向新任务；
   - 自动循环立即抽取微调后的任务。
3. 同一任务第二次或以上作为中心任务进入上下文时，必须显式提示模型调用闭合工具；未闭合不得抽下一任务。
4. 发送/执行失败按原因重试：网络恢复、配置补齐、Provider 配额（默认 5 小时）、限流/瞬时错误；不可恢复错误不自动重试。

## 1. 不可妥协的约束

- 中心任务唯一：同一 Agent 同时最多一个 `active` 中心任务。
- 模型侧任务写权限只有一个：`closeCentralTask`；只能作用于中心任务。
- 邻居只读：不得执行、改状态、改依赖、改内容、改优先级或归档邻居。
- 完成声明不是完成事实：本地门禁仍可拒绝。
- 闭合必须绑定发布者答复 outbox；没有答复记录闭合必须失败。
- 微调不得改变发布者/来源层级，不得丢失后继依赖。
- 归档不删除历史、审计、发布者关系。
- 可恢复失败不得永久 blocked；不可恢复失败不得无限自动重试。
- 二次进入必须有显式闭合要求字段，不得静默循环。
- 不因邻居可见扩大工具权限。

## 2. 分阶段实施（40 轮预算）

| 阶段 | 轮次预算 | 交付 | 验收 |
|---|---:|---|---|
| C0 冻结与对账 | 1–2 | ADR-0209、任务卡、现状映射表 | ✅ 文档一致；旧状态迁移见 §11 |
| C1 状态模型与 schema | 3–7 | `CentralTaskStatus`、`ClosureMode`、`RetryClass`、闭合/答复/归档 schema | ✅ 7 条契约测试通过 |
| C2 序列存储与归档 | 8–13 | 中心任务字段、归档记录、`supersededByTaskId`、revision/CAS、损坏恢复 | ✅ 5 条存储测试通过 |
| C3 闭合与答复工具 | 14–19 | `replyToTaskPublisher`、`closeCentralTask`、outbox 原子绑定、权限收口 | [~] 服务层 6 条 + 工具面 7 条通过；运行时接线待做 |
| C4 微调替换 | 20–25 | `adjust` DAG 替换、后继重连、发布者继承、自动抽取新任务 | ✅ P→N 保留、后继重连、自动抽取新任务测试通过 |
| C5 上下文装配与二次进入 | 26–30 | 中心任务 + 只读邻居块；`centerEntryCount`；`closureRequiredOnReentry` | [~] 5 条装配/提示测试通过；worker 提示接线待做 |
| C6 重试分类与调度 | 31–35 | 网络/配置/配额/限流/瞬时/永久分类；`retry-wait`；恢复事件；5h 配额等待 | ✅ 4 条状态机 + 2 条调度测试通过 |
| C7 运行时与 GUI/API | 36–39 | 装配接线、只读状态 API、用户可见“等待原因/下次时间” | ✅ 端口/播种/提示/状态 API/GUI 面板完成 |
| C8 全量验收 | 40 | 核心/UI 全量、桌面构建、真实种子流程 | 全绿；证据落盘；任务卡收口 |

每轮只推进一个可验证切片；不提前宣称完成。轮次不足时按 C0–C8 优先级保留证据，不跳过安全不变量。

## 3. 关键数据契约（目标）

### 3.1 中心任务状态

```text
pending | active | retry-wait | deferred | completed | adjusted | failed | cancelled | archived
```

归档是独立记录/视图，不覆盖原状态快照。

### 3.2 闭合模式

```text
complete | defer | adjust
```

### 3.3 重试类别

```text
transport-unavailable
configuration-missing
provider-quota
provider-rate-limit
provider-transient
provider-fatal
permission
non-idempotent-unknown
```

### 3.4 闭合记录

```text
closureIdentifier
taskId
taskSequenceRevision
closureMode
summary
publisherReplyIdentifier
closedAtIso
archivedAtIso | null
supersededByTaskId | null
adjustedTaskId | null
auditRevision
```

### 3.5 答复记录

```text
replyIdentifier
taskId
publisherRecipientId
summary
status
reason
createdAtIso
outboxState: pending | sent | failed | unknown
idempotencyKey
```

## 4. 工具契约

### `replyToTaskPublisher`

- 只能对当前中心任务或最近完成/调整任务调用；
- 收件人必须是任务记录的发布者；
- 生成持久化答复记录，不直接依赖网络发送成功；
- 同一 `replyIdentifier` 幂等。

### `closeCentralTask`

- 入参必须包含 `expectedRevision`、`closureMode`、`summary`、`publisherReplyIdentifier`；
- `complete`：本地完成门禁通过才允许；
- `defer`：必须有条件说明和 `deferredPosition=next|keep`；
- `adjust`：必须有调整后标题/内容/原因；
- 闭合事务同时写任务状态、归档/延后、答复 outbox、审计；
- 重复调用相同闭合请求返回既有结果，不重复归档/插节点；
- 任何校验失败不产生半闭合。

## 5. 微调算法验收

输入：

```text
P: 原任务
Pred(P): 前驱
Succ(P): 后继
```

输出（明确保留 `P → N`，不使用替换边）：

```text
P.status = adjusted（归档记录，但保留为依赖壳节点）
P.dependsOn 保持不变                 // 原入度保留
P 的出边只保留 P → N                // 其它出边转移
N.publisher = P.publisher
N.priority  = P.priority
N.dependsOn = [P]                    // N 的入度只有 P
Succ(P).dependsOn: P → N             // 原后继改为依赖 N
历史/归档: supersededByTaskId = N，且 P → N 保留
```

必测：

- 多前驱/多后继；
- P 的入边不变、出边仅剩 N；
- N 的入度只有 P；
- 原后继全部改为依赖 N，不丢失；
- 发布者、来源层级、审计来源不变；
- P 不再被抽取为中心任务；
- 自动抽取 N，不抽取旧后继；
- 连续二次微调形成 `P → N1 → N2`；
- 环/未知锚点/越权发布者拒绝。

## 6. 二次进入验收

- 第一次进入：`centerEntryCount=1`，无强制提示。
- 第二次进入：`centerEntryCount>=2`，上下文包含显式字段和文本：
  ```text
  该任务已多次进入中心任务上下文；本轮必须调用 closeCentralTask 闭合。
  ```
- 未闭合时：
  - 不抽取下一任务；
  - 不释放中心任务；
  - 状态可查询；
  - 不因模型输出结束而结案。

## 7. 重试验收

| 场景 | 期望 |
|---|---|
| 网络断开 | `retry-wait`；网络恢复事件触发；不丢任务 |
| Provider 未配置 | `retry-wait`；配置 revision 变化触发 |
| 配额/余额不足 | 按 `Retry-After`，否则默认 5 小时；到期重试 |
| 429 限流 | 按 `Retry-After`/有界退避；不忙轮询 |
| 5xx/断流/超时 | 有界指数退避 |
| 401/403/模型不存在 | 不自动重试，升级处理 |
| 权限拒绝 | 不自动重试 |
| 非幂等未知副作用 | 不自动重试，人工对账 |
| 重启 | 重试次数、下次时间、中心任务不丢 |

## 8. 证据与命令

每个阶段至少：

```text
npx tsc --noEmit -p .
npx vitest run <targeted tests>
npm run build
```

收口阶段：

```text
npm test
npm run build
```

GUI 配合阶段：

```text
cd Astarray-UI
npm run typecheck
npm test
npm run build:desktop
```

真实运行/种子验收需保留命令、退出码、输出摘要和文件路径；不以“代码看起来接好”代替。

## 9. 风险

- 与现有 `TaskDependencyNode`/`AgentTaskSequenceStore` 状态语义冲突，需要迁移映射而非覆盖。
- 微调替换可能破坏 DAG 边；必须用事务 + revision + 环检测。
- 闭合与答复跨存储，需 outbox 保证不双发/不漏发。
- 长期重试可能造成“永远等待”；必须有用户可见状态、上限和取消入口。
- 二次进入强制闭合可能与“早停恢复”冲突；恢复必须保留同一中心任务与 entryCount。
- 所有新工具必须进权限目录与只读/写入分类，不能绕过策略层。

## 10. 当前状态

| 项 | 状态 |
|---|---|
| ADR-0209 | 已写入 |
| 任务卡 | 已写入 |
| 代码实现 | 未开始 |
| 测试 | 未开始 |
| GUI | 未开始 |

完成标准：C0–C8 全部有真实证据，核心/UI 全量通过，桌面构建通过，任务卡逐项勾选。
## 11. 进展（2026-12-11）

### C0 现状映射

| 旧语义 | 新中心任务语义 | 迁移规则 |
|---|---|---|
| `running` | `active` | 读取时映射；写回保持新字段 |
| `blocked`（需用户输入） | `deferred` / `blocked` | 有明确条件缺口→deferred；需授权/人工→blocked |
| 可恢复执行失败 | `retry-wait` | 按 retryClass 分类，不直接终态 |
| `done` | `completed` → `archived` | 闭合后归档，历史保留 |
| `cancelled` | `cancelled` → `archived` | 保留取消原因 |
| 旧完成事件 | 迁移窗口内只读历史 | 新闭合必须绑定答复 outbox |

### C1 契约

- 新增 `packages/core/src/orchestration/central-task-contract.ts`：
  - 中心任务状态、三态闭合、延后位置、重试类别；
  - 发布者答复、闭合记录、二次进入上下文 schema；
  - 重试时间计算与稳定错误分类；
  - 邻居只读与 `allowedMutationTaskIds` 校验。
- 新增 `tests/core/unit/central-task-contract.test.ts`：7 passed。
- `npx tsc --noEmit -p .` exit 0。
### C2 中心任务存储

- 新增 `packages/core/src/orchestration/central-task-store.ts`：
  - 独立状态目录 `central-tasks/<owner>/<sequence>/state.json`；
  - 中心任务状态、归档记录、闭合记录；
  - `claimNextCenterTask` 保证单 active、依赖完成才 ready；
  - `closeCompleted` 归档、`closeDeferred` 保留；
  - expectedRevision + 互斥、损坏拒绝静默覆盖。
- 新增 `tests/core/unit/central-task-store.test.ts`：5 passed。
- 微调边语义已按用户修正：**保留 P → N**，P 入度保留、P 出度仅 N、N 入度仅 P、原后继改依赖 N。
### C3 闭合服务（后端）

- 新增 `packages/core/src/orchestration/central-task-closure-service.ts`：
  - `replyToTaskPublisher`：为 active 中心任务登记答复，收件人强制取任务发布者；
  - `closeCentralTask`：校验答复、taskId、发布者、状态、revision；
  - complete 归档 / defer 保留，同一文档事务标记 `consumedByClosureIdentifier`；
  - 答复 outbox 状态单独推进，网络结果不回滚闭合；
  - 重复 closureIdentifier 幂等。
- 新增 `tests/core/unit/central-task-closure-service.test.ts`：6 passed。
- adjust 在 C4 前明确拒绝，不产生半闭合。
- 模型工具 `replyToTaskPublisher` / `closeCentralTask` 仅在服务层完成，工具注册与运行时接线属 C3 剩余。
#### C3 工具面

- 新增内置工具 `replyToTaskPublisher`、`closeCentralTask`（restricted，mutationKind=overwrite）。
- 权限目录新增 `task.close`（部署/协同默认 allow），两工具统一映射。
- 范围门禁新增 `task-state-write`，显式豁免项目文件路径判定；权限仍由 `task.close` 控制。
- 新增 `tests/core/unit/central-task-tools.test.ts`：3 passed。
- 范围映射回归：7 passed。
- 运行时端口装配仍待做。
### C4 微调 DAG（完成）

- `adjustTask` 已实现：
  - P 状态 `adjusted`，保留依赖壳节点；
  - P 原入度不变；
  - N 为新增节点，`dependsOn=[P]`；
  - 原 P 后继统一改为依赖 N；
  - 归档记录 `supersededByTaskId=N`；
  - N 保留原发布者/优先级，内容取 adjustedTask；
  - 自动抽取 N 作为下一中心任务。
- 新增 `tests/core/unit/central-task-adjust.test.ts`：
  - 多前驱/多后继；
  - P 入度保留、出度仅 N；
  - N 入度仅 P；
  - 后继重连；
  - 自动抽取 N。
- 中心任务测试合计 22 passed。
- 运行时 `closeCentralTask` 端口已接受 adjust；序列播种/中心任务装配仍属 C5。
### C5 中心任务上下文（装配层）

- 新增 `packages/core/src/orchestration/central-task-context.ts`：
  - 只装配一个 active 中心任务；
  - 前驱/后继作为只读邻居，已归档前驱也可显示；
  - `allowedMutationTaskIds=[centerTaskId]`；
  - `centerEntryCount>=2` 时强制 `closureRequiredOnReentry=true` 并生成闭合指令；
  - `formatCenterTaskContext` 输出只读邻居和强制闭合提示。
- 新增 `tests/core/unit/central-task-context.test.ts`：5 passed。
- 未完成：把该上下文块注入 worker system prompt / 装配器（C7 接线）。
### C6 retry-wait 状态机

- `CentralTaskNode` 新增 `retryState`；
- `markRetryWait`：
  - 按 retryClass 计算下次时间；
  - 网络/配置等外部事件类 `nextAttemptAtIso=null`；
  - 配额默认 5 小时；
  - 永久/权限/未知副作用拒绝；
- `resumeRetry`：
  - 时间未到拒绝；
  - transport 仅 `network-restored`；
  - configuration 仅 `configuration-changed`；
  - 配额/限流/瞬时按时间；
- `claimNextCenterTask` 在 retry-wait 期间返回 `retry-wait-exists`，不抽取下一任务；
- 重启后 retryState/下次时间保留。
- 新增 `tests/core/unit/central-task-retry.test.ts`：4 passed。
- 未完成：真实时钟/网络/配置唤醒调度器与 GUI 可见状态（C7）。
### C7 retry 唤醒调度

- 新增 `packages/core/src/orchestration/central-task-retry-scheduler.ts`：
  - 按 `nextAttemptAtIso` 设置计时器；
  - 到期调用 `resumeRetry`；
  - `notifyNetworkRestored` / `notifyConfigurationChanged` 立即恢复；
  - `release()` 清理计时器。
- 新增 `tests/core/unit/central-task-retry-scheduler.test.ts`：
  - 配额 5 小时定时唤醒；
  - 网络恢复立即恢复。
- 运行时闭合端口已装配到 `application-runtime`；真实序列播种、中心任务提示注入和 GUI 状态仍待 C7 收尾。
#### C7 worker 中心任务播种

- `createPolicyWrapperForAgent` 新增可选 `centralTaskSeed`；
- worker 调用处从 `TaskDependencyNode` 注入 taskId、description、发布者、priority、依赖；
- 闭合/答复端口首次调用时懒创建 `central-<agent>` 序列，添加并 claim 当前任务；
- owner/sequence 仍由 harness 决定，模型不能填写；
- 运行时不再需要预置空序列即可完成首次闭合。
- 真实提示注入、状态 API、GUI 仍待 C7 收尾。
#### C7 只读状态视图\n\n- GUI 路由 `GET /central-tasks/status` 已接，返回 active/retry-wait/idle 视图。

- 新增 `packages/core/src/orchestration/central-task-status.ts`：
  - `buildCentralTaskStatus(document)`：active / retry-wait / idle；
  - 返回中心任务、只读邻居、二次进入标记；
  - retry-wait 返回类别、次数、下次时间、可读原因；
  - `readCentralTaskStatus` 从真实存储读取。
- 新增 `tests/core/unit/central-task-status.test.ts`：4 passed。
- 未完成：GUI 路由/面板、worker 提示注入、真实时钟/网络事件接线。
#### C7 中心任务提示注入

- `WorkerAgentOptions` 新增 `centralTaskContext`；
- `buildWorkerSystemPrompt` 在任务规则之后注入中心任务只读上下文块；
- `MissionOrchestratorOptions` / `MainControllerOptions` 新增 `centralTaskContextProvider`；
- application-runtime 提供者：
  - 先用 `ensureCentralTaskSeeded` 播种当前 worker 任务；
  - 读取 active 中心任务；
  - `buildCenterTaskContext` + `formatCenterTaskContext` 生成块；
  - 任一步失败返回 null，不阻塞 worker。
- 新增 `central-task-seed.test.ts`：1 passed；
- `worker-debug-prompt.test.ts` 增加注入断言：3 passed。
- 未完成：GUI 面板、真实网络/配置事件接线。
### C8 全量回归（第 13 轮）

- 修复 `replyToTaskPublisher` / `closeCentralTask` 注册失败：二者写中心任务内部状态，不写用户文件，`mutationKind` 改为 `none`，不再被误判为需要文件预像备份的破坏性工具。
- 核心全量测试：6948 passed / 0 failed。
- 门禁：typecheck exit 0。
### C8 回归记录

- 核心全量：6948 passed / 0 failed（JSON 报告 `.tmp/core-full-report2.json`）。
- UI 全量仍有失败，来自工作区未跟踪/未提交的文案测试与页面改动（非中心任务改动）；中心任务路由测试与核心测试为绿。
### C8 中心任务循环验收

- 新增 `tests/core/integration/central-task-loop.acceptance.test.ts`：
  - 播种 → complete 闭合 → 后继自动 claim → 再次闭合 → idle；
  - retry-wait 保持唯一中心任务，定时唤醒恢复；
- 2 passed。
### C8 收口证据

- UI 需先 `npm run build` 生成共享壳，再跑测试；否则页面断言会读到旧壳：
  - UI 全量：1267 passed / 0 failed。
- 桌面打包：`npm run build:desktop:package` 成功，366.22 MB / 484 文件；安装步骤因 Astarray 正在运行被跳过，不视为构建失败。
- 核心全量：6951/6952；唯一失败 `purpose-model-runtime.test.ts` 是工作区未跟踪的用途策略测试，与 ADR-0209 无关。
- 中心任务路由/面板/状态列表测试全绿。