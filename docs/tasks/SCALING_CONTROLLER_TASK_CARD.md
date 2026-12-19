# 任务卡：扩缩控制器（Scaling Controller）

- 状态：待实施（UTLA §6 配套，2026-12-19 立项）
- 来源：`docs/design/UNIFIED_TASK_LOOP_ARCHITECTURE_2026-12-19.md` §6 横向扩缩
- 解决缺口：横向扩缩的监督器在现有 ADR 中无责任归属——
  `unbounded-agent-registry` 只是事实源，「谁盯队列、谁决定唤醒/新建/回收」未定。

## 1. 目标

为 UTLA 的持久 Agent 循环提供**确定性扩缩控制器**：按队列深度与在途数
决定唤醒休眠同级、新建同级、休眠空转个体、回收长期空转个体，
使任务洪峰被列表承接的同时，算力消耗跟随负载弹性伸缩。

## 2. 责任归属

- 扩缩控制器是**层一（任务状态机层）组件**：不含模型调用，只看权威状态；
- 每个「同级 agent 组」（同层级、同职责域）挂一个控制器实例；
- 事实源：
  - 队列深度 / 任务龄期 ← `AgentTaskSequenceStore`（各 agent 权威列表）；
  - 真实 running 占用 ← `unbounded-agent-registry`；
  - 休眠/在途状态 ← `AgentTaskLoop.getState()`。

## 3. 决策规则（冻结）

1. **扩容**：组内队列深度 > 扩容阈值 且 最老任务等待超阈值
   ⇒ 先唤醒休眠同级；无休眠同级且未达组上限 ⇒ 新建同级（新 `agentInstanceId`）。
2. **缩容第一步是休眠**：个体排空且无在途无待收反馈 ⇒ 进入休眠
   （由 `AgentTaskLoop` 自身完成，控制器不干预）。
3. **回收是最后手段**：休眠时长 > TTL（默认 24 小时，可配置）
   ⇒ 按 ADR-0022 修订版的收口流程回收（权限租约撤销、mailbox 注销、
   handoff 落盘）；不得仅以杀进程代替状态收口。
4. **防抖**：扩容/回收各有冷却窗口；队列深度在阈值附近抖动时不得
   反复新建/回收（hysteresis 与 UTLA §4.5 同源思想）。
5. **不干预任务内容**：控制器不读任务正文、不重排任务、不迁移任务；
   任务归属由发布者决定，控制器只管个体数量与状态。

## 4. 接口（草案）

```ts
interface ScalingDecision {
  readonly action: "wake" | "create" | "recycle" | "none";
  readonly targetAgentInstanceId: string | null;
  readonly reason: string;
}

interface ScalingControllerPorts {
  queueDepthOfGroup(): number;
  oldestWaitingTaskAgeMs(): number | null;
  sleepingAgents(): string[];
  runningSlotCount(): number;
  groupSizeLimit(): number;
  wakeAgent(agentInstanceId: string): Promise<void>;
  createAgent(): Promise<string>;
  recycleAgent(agentInstanceId: string): Promise<void>;
}
```

## 5. 验收

1. 队列积压超阈值 ⇒ 先唤醒后新建，且不超组上限；
2. 休眠个体在 TTL 内不被回收；超 TTL 个体走完整收口流程；
3. 阈值附近抖动不产生新建/回收振荡（冷却窗口生效）；
4. 全部决策写审计日志（动作、目标、原因、队列快照）；
5. 反向变异验证：去掉冷却窗口 / TTL 判定，对应测试必须变红。

## 6. 分期

1. 决策器纯函数 + 端口 + 单测（本卡首个切片）；
2. 接入 `AgentTaskLoop` 休眠状态与 `unbounded-agent-registry` 事实源；
3. 接入次级 Agent 生命周期流程（ADR-0022 修订版收口）。
