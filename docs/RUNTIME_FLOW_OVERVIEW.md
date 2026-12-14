# 实际运行时流程图（2026-12-14）

> 范围：GUI（桌面/浏览器）+ 公开核心（public-sdk 门面 → 装配层 → 主控 → 执行层）的
> **现役**真实路径。已核对源码；死路径（如 run-history 的 checkpoint/resume-boundary）
> 单独标注，不画进主流程。
>
> 对应代码位置以 `文件:行` 锚点给出（Astarray-UI 仓 = `ui/`，本仓 = 相对路径）。

## 一、总览图

```
用户
 │ 输入消息
 ▼
┌──────────────────────────── GUI（Astarray-UI）────────────────────────────┐
│ 页面脚本 gui-server.ts                                                     │
│   │                                                                        │
│   ├─ isModelConnected = false                                              │
│   │    └─► POST /commands/send-message ──► 本地 outbox 排队（不跑模型）     │
│   │                                                                        │
│   └─ isModelConnected = true                                               │
│        └─► POST /commands/submit ───────────────┐                          │
└─────────────────────────────────────────────────┼──────────────────────────┘
                                                  ▼
┌──────────────────────── public-sdk 门面（runtime: mock | provider）────────┐
│ provider：装配真实 Provider 运行时 + 用量账目 + 原始请求落盘                  │
│ mock    ：worker 用「（mock 执行器）」脚本运行时（显式选择，如实标注）；        │
│           主 Agent 回合 = 零文本如实失败（2026-12-14，不伪造受理）            │
└─────────────────────────────────────────────────┼──────────────────────────┘
                                                  ▼
┌──────────────────────── main-controller（主控）───────────────────────────┐
│ submitMessage                                                               │
│   ├─ ponder 模式 ──► 主 Agent 只读回合（只读白名单工具 + 轮次预算）           │
│   │                  └─► 流式回答（无 mission，不写 run-history）            │
│   │                                                                        │
│   └─ assist 模式                                                           │
│        ① 会话身份解析（conversation-identity-store，失败直接报错不换绑）      │
│        ② 工作窗门禁（resting ⇒ 记 deferred 并拒绝）                          │
│        ③ 任务规划（候选稿 ⇒ 本地校验 ⇒ 采用；失败 ⇒ 降级单节点并记录原因）     │
│        ④ mission 落盘（missions/<id>/summary.json）                         │
│        ⑤ 派发：每个任务节点起一个 worker-agent                               │
└─────────────────────────────────────────────────┼──────────────────────────┘
                                                  ▼
┌──────────────────────── worker-agent（执行层，每任务一个）─────────────────┐
│ runtime.run + runToolLoop                                                  │
│   ├─ 工具调用 ──► toolPort（权限裁决 fail-closed / 预算与工作窗门禁）         │
│   │     ├─ 成功 ─► RunHistoryStore.recordToolCall    ┐                     │
│   │     └─ 失败 ─► RunHistoryStore.recordToolFailure ┤ 唯一写入漏斗，        │
│   ├─ 结束时有最终文本 ─► model-note                   ├ 写入前统一脱敏        │
│   ├─ 结束时有思考文本 ─► reasoning-note              ┘                     │
│   └─ 归档 appendArchiveEntryForOutcome + 上下文节点 completeTaskNode        │
└────────────────────────────────────────────────────────────────────────────┘

旁路（并行于主流程）：
┌ 触发器  TemporaryToolTriggerScheduler（on-schedule 定时 / on-event 事件源）  ┐
│         └─► 派发临时工具 ─► 成功：声明 delivery ⇒ 分类投递（§四 ① 已落地）：  │
│               user ⇒ MonitoringMessageStore ⇒ GUI 并入会话气泡（带来源小标）  │
│               agent ⇒ 门面回灌桥 deliverMonitoringAgentTurn ⇒ agent 回合      │
│             失败：MonitoringAlertStore（GUI 待处理中心「软件告警」）           │
│             未声明 delivery 的成功保持静默                                    │
├ 恢复    recovery-checkpoint：工具边界写检查点（哈希链）──► recover resume CLI │
│         continuation-breakpoint ──► GUI 断点卡 ──► 用户点击显式续接           │
└ 注意    两者与 run-history 平行；run-history 的 checkpoint/resume-boundary    ┘
          种类**无写入方**（死代码，见 §五）

读取/呈现（GUI 轮询 + 事件订阅）：
GET /projects/chat?missionIdentifier=…
 ① reconcileMissionReply：run-history 最后一条 model-note 幂等补写进项目消息存储
 ② RunHistoryStore.read ─► buildRunHistoryTimelinePage（显示设置过滤/检索/分页）
 ③ buildGuiProjectChatView：prompt→user 气泡；事件→agent 气泡；notice→system
 ④ 页面 chatBuildRenderUnits：
     连续 tool-call/tool-failure/explanation ─► 折叠成 process 组
     该轮终态的最后一条 explanation          ─► 升格 reply 正式回复
     presentArtifact/Authorization/Execution ─► 三张摘要卡
 ⑤ 渲染：<details> 默认收起，摘要一行，点击展开
```

## 二、发送路径要点

| 步骤 | 位置 | 关键事实 |
|---|---|---|
| 模型连接分流 | ui/`gui-server.ts`（chatSend） | 未接模型只进 outbox，**不跑任何运行时**，界面有横幅如实提示 |
| 提交 | ui/`gui-server.ts:15059` → `public-sdk.ts` `submitTask` | 202 只代表「已收到」，不伪造完成 |
| 模式分流 | `orchestration/main-controller.ts:1467` | ponder=只读回答（无 mission）；assist=建 mission 派发 |
| 会话身份 | `main-controller.ts:1487` | 解析失败**直接失败**，不静默换绑新会话 |
| 主 Agent 兜底 | `application/application-runtime.ts:6190` | mock 模式零文本如实失败（不产出「任务已受理」气泡，2026-12-14 用户裁决） |
| 规划降级 | `main-controller.ts:1504` | 规划/校验失败 ⇒ 显式降级单节点，摘要标 `legacy-single-node` 并记录原因 |

## 三、执行与记录要点

| 步骤 | 位置 | 关键事实 |
|---|---|---|
| 工具成败写历史 | `orchestration/worker-agent.ts:787/807` | `onToolSucceeded/onToolFailed` ⇒ 脱敏后落 run-history，失败原因同脱敏 |
| 最终文本 | `worker-agent.ts:1065/1084` | **非空才写** model-note / reasoning-note ⇒ 气泡必然有真实来源 |
| 权限裁决 | toolPort（装配层注入） | fail-closed；ponder 只读白名单，即便模型凭空构造调用也被拒 |
| 历史写入漏斗 | `orchestration/run-history-store.ts:131` | 唯一入口，写入前统一脱敏；坏文件拒绝覆盖；eventIdentifier 幂等去重 |

## 四、已知缺口（用户已裁决的处理方向）

1. ~~监控/触发结果不进会话~~ **已落地（2026-12-14，P2/P3）**：触发器声明
   `delivery`（`user` 直投 / `agent` 回灌，均绑定 projectIdentifier）——
   - `user`：成功结果落 `MonitoringMessageStore`（core `tools/monitoring-delivery-store.ts`），
     GUI 按时间归并进 `/projects/chat` 气泡（category=monitoring，不升格回复、
     不进过程组）并投影进群聊消息流；气泡带「来自监控：label」小标（P3）。
   - `agent`：经 `monitoringAgentDeliveryBridge`（门面 `deliverMonitoringAgentTurn`，
     专用会话 monitoring-delivery）回走 submitTask 全链路；桥未装配 ⇒ 记软件告警
     （fail-closed，结果不静默丢弃）。
   - 失败：`MonitoringAlertStore` 一律落库（不再挂诊断采集开关），
     GUI 待处理中心「软件告警」区块呈递，标记已处理备注必填。
   - 投递口失败按触发器失败同路处理；双存储按文件串行化读改写（并发触发不丢记录）。
2. **runMainAgentDecision / submitMainAgentReply 在 GUI 是死接线**：
   声明并转发但无路由调用（2026-12-14 核查）。

## 五、死代码：run-history 的 checkpoint / resume-boundary

- 原设计（HISTORY-01 卡 §2/§3/§4）：时间线上标「可信检查点」与「恢复分界」，
  支撑恢复摘要的逐项跳转。
- 现状：类型、开段语义、视图计数都在，**写入方从未接**（任务卡如实记录）。
  恢复可见性已被两条现役路径覆盖：continuation 断点卡（会话内续接）+
  recovery-checkpoint（机器对账 CLI）。
- 重新规划：见本节随附结论 —— 因「会话历史默认完全可见 + 工具执行可展开查看」，
  原可见性诉求已满足，按**正式退役**处理（冻结读取兼容、声明不再接写入方、
  任务卡缺口改记为经裁决关闭），不新增镜像写入。
