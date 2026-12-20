# 持久 Worker 运行器接线阶段计划（#2A）

日期：2026-12-20
关联：`UNIFIED_TASK_LOOP_ARCHITECTURE_2026-12-19.md`（UTLA）、V2 复测报告 §8 #2。

## 1. 目标与边界

- **目标**：新创建的 mission 三级执行默认走 UTLA 持久 Worker 运行器
  （`PersistentWorkerRunner`），三级 Worker 从「每任务一次性实例」
  变为「持久个体 + 权威任务列表 + 空则眠入则醒」。
- **边界（legacy 只读兼容）**：旧 mission 的恢复路径、未装配持久运行器的
  宿主，一律沿用原 `MissionOrchestrator.launchWorker` 路径，行为逐字不变；
  持久运行器是**可选装配项**，不是替换性重写。
- 不做大爆炸重写：复用同一 `WorkerAgent` 激活与 outcome 处理管线，
  唯一的行为差异是**实例身份持久化**与**拉取入口从 DAG 循环移到个体序列**。

## 2. 现状差距

| 项 | 现状 | 目标 |
| --- | --- | --- |
| `PersistentWorkerRunner` | 仅有单测，零生产调用 | 新 mission 默认生产路径 |
| Worker 实例 ID | `worker:<missionId>:<taskId>:<n>`，每任务新建 | `worker:<missionId>:persistent:<slot>`，跨任务复用 |
| 个体权威列表 | 只有 mission 层序列（`scheduler~<mission>`，仅含原始用户任务） | 每个持久 worker 个体一条任务序列 |
| 拉取入口 | `runLoop` 按 DAG ready 直接 `launchWorker` | runner 从个体序列 CAS 领取后激活 |

已确认的关键接缝（`mission-orchestrator.ts`）：

- `launchWorker`（L1326）：派发门禁 → worktree 分配 → 归属裁决 →
  `buildWorkerAgent` → `worker.run()` → `handleWorkerOutcome` →
  独立审查触发 / 目标组收尾。整条管线以 `agentInstanceId` 为身份键
  （失败计数、归档、运行历史、权限询问 owner 都挂它）。
- `handleWorkerOutcome`（L2133）：终态迁移唯一入口。
  `success` → `finishTask(done)`；`failure` → `finishTask(failed)`
  （含预算耗尽治理停止、Provider 失败 mission blocked）；
  `ambiguous` / `permission-ask` → `blockTaskForHumanDecision`；
  早停续跑 / 完成协议重试 → `releaseTaskBackToPending`。
- `nextWorkerInstanceId`（L2128）：一次性 ID 生成器，持久化要替换的核心点。

## 3. 阶段划分

### 阶段 A（本增量）：持久 runner 接管新 mission 三级执行

1. **持久实例**：新 mission 启动时分配
   `worker:<missionId>:persistent:1`（第一期并发度 = 1，slot 固定为 1；
   横向扩缩属阶段 B）。
2. **个体权威列表**：为该实例建任务序列
   （`AgentTaskSequenceStore`，owner = 持久实例 ID，sequenceId = `task-sequence`）。
   DAG 仍是权威状态机；序列是个体的「拉取列表」（层一事实）。
   两者终态由 runner 同步，漂移以 DAG 为准。
3. **`MissionOrchestrator` 新增可选装配项 `persistentWorkerRuntime`**
   （由 `application-runtime` 注入；缺省 ⇒ legacy 逐字不变）。装配后：
   - `runLoop` 的 `start-task` 不再直接 `launchWorker`，改为把任务节点
     **幂等入列**个体序列（`externalReference = taskId`，已存在不重复），
     然后 `notifyTaskEnqueued()`。
   - runner 拉取 → CAS 领取 → `activationRunner(task)`：内部复用
     `buildWorkerAgent` + `worker.run()` + `handleWorkerOutcome` 全管线，
     唯一差异是实例 ID 固定为持久 ID。
   - `activationRunner` **返回真实终态**
     （`done` / `failed` / `blocked` / `pending-requeue`），
     runner 据此落序列节点终态：
     - `blocked`（permission-ask / ambiguous）⇒ 序列节点落 `blocked`
       并保留 `blockReason`；**不得**笼统标 done。
     - `pending-requeue`（早停续跑 / 完成协议重试）⇒ 序列节点放回
       `pending`，由 runner 自行重拉，**不**经 runLoop 重复入列新节点。
4. **簿记兼容**：`inFlightTaskIds` / `inFlightWorkers` / 看门狗 / 取消路径
   在 runner 路径下沿用同一套簿记（activationRunner 内部维护），
   取消与停止语义不变。
5. **观测标记**：mission 摘要记录
   `executionMode: "persistent-runner" | "legacy"`，供诊断与回退判定。

### 阶段 B（后续，不在本增量）

- 多持久实例横向扩缩（slot > 1）：任务量超阈值加实例、空闲休眠/移除
  （`unbounded-agent-registry` 为扩缩事实源）。

### 阶段 C（后续，不在本增量）

- 次级 / 主 Agent 同样切「持久循环 + 权威列表」；legacy 编排器退役。

## 4. 不变式核对（UTLA §9）

1. **任务先落盘后执行**：入列（写序列）先于 runner 拉取；执行痕迹
   （收据 / 反馈）先落盘后汇报 —— 沿用 `handleWorkerOutcome` 既有顺序。
2. **状态迁移带 revision CAS**：序列 store 与 DAG 链持久化均为
   revision 乐观并发，runner 领取 / 落终态走 CAS（已有）。
3. **模型不可写状态机**：不变 —— 闭合工具 / 完成收据校验仍在
   `handleWorkerOutcome`，模型输出不直接迁移状态。
4. **唤醒只是加速器**：`AgentTaskLoop` 有滞留窗口轮询兜底，
   信号丢失不丢任务。
5. **休眠 agent 不持有模型上下文**：持久的是**身份与列表**；
   `WorkerAgent` 每次激活仍新建（与现状一致），模型上下文随激活装配。

## 5. 风险与对策

| 风险 | 对策 |
| --- | --- |
| 终态双写漂移（DAG done、序列 running） | runner 落终态前检测节点状态（`markTerminal` 已尊重已落终态）；activationRunner 返回真实终态是权威输入 |
| permission-ask 被误标 done | 测试重点：permission-ask 后序列节点必须是 blocked；用户批准 unblock 后回 pending 重拉 |
| 早停续跑重复入列 | requeue 只改序列节点状态，不新建节点；runLoop 对已在序列的任务幂等 |
| 失败计数跨任务污染 | 计数键 = `agentInstanceId|taskId`（现状即如此），持久 ID 只让同一任务的重试共享计数，语义兼容 |
| 进程重启恢复 | 旧 mission（legacy 摘要）走原恢复路径；持久模式 mission 恢复在阶段 A 以 DAG 为准重建在途（序列仅拉取面，可从 DAG 重新幂等入列） |

## 6. 测试计划

- 编排器级集成测试（持久模式）：
  1. 入列 → runner 拉取 → 激活 → DAG `done` + 序列 `done`；
  2. permission-ask ⇒ DAG blocked **且**序列 blocked（非 done）；
  3. 早停续跑 ⇒ 序列节点回 pending、被 runner 重拉，不重复入列；
  4. 激活抛异常 ⇒ 序列 failed + DAG failed，循环不中断；
  5. 未装配 `persistentWorkerRuntime` ⇒ legacy 路径逐字不变（回归）。
- 反向变异验证：对每个新守卫做变异测试（期望变红）。
