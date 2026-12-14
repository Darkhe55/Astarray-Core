# WINDOW-RECOVERY-02：按项目独立计数的任务队列与启动恢复

日期：2026-12-02
状态：in_progress

## 验收记录（2026-12-14）

- 现状对账：按项目计数队列/启动恢复实现与 `instruction-window-recovery` 等测试入口均在（见 MISSION-WRITE-01 批次 11 files / 69 tests）。
- L2 证据：该批测试通过（含 instruction-window-recovery / per-project / restart-recovery）。
- 结论：维持 `in_progress`（真实多项目轮询与恢复待人工验收）。
- 下一步：真实两项目并发排队与重启恢复。
关联事故：指令窗口被 3 个 blocked 任务占满，后续消息只排队且 GUI 表现为“被吞”；重启后旧 `dispatched` 指令永远收不到回执。

## 0. 用户口径

1. **启动恢复不是简单标失败**：应把此前发出的 prompt、已产生的截断回复、已发起的工具调用状态一起带回，继续原任务（或安全地重新派发）。
2. 启动恢复的数量上限沿用设置里的“启动时任务自动继续数量上限”。
3. 该上限**按项目独立计数**：每个项目有自己的轮询器/计数器；某个项目空出资源后，自动启动该项目的下一条排队任务，不受其它项目占用影响。
4. 不重复副作用；不确定的写操作必须先对账，不能静默重放。

## 1. 术语

- **项目活动任务**：该项目下已准入且未到终态的指令/任务。
- **项目上限**：该项目允许同时活动的任务数，默认取启动恢复设置的上限（`maximumResumePerStartup`），可独立配置。
- **项目队列**：只属于一个项目的 FIFO 排队项。
- **恢复上下文**：prompt + 最近一次截断回复 + 已发起工具调用（含 callId/工具名/状态）+ 最近可信检查点摘要。

## 2. 运行流程

### 2.1 准入（每个项目独立）

```
submit(project P, prompt)
  → active(P) < limit(P) ?
      是：dispatched，启动 mission，记录 dispatch journal
      否：accepted(P)，进入 P 的 queuedOrder，不调用模型
```

- 容量判定只看**同一项目**的活动数；项目 A 满不影响项目 B。
- 全局不再使用单一 3 槽窗口；如需总资源保护，另设全局上限，但不得代替项目计数。

### 2.2 终态与补位（每项目轮询器）

```
mission 到 done/failed/blocked/cancelled
  → 提交回执（completed/failed/cancelled）
  → 释放 P 的槽位
  → 取 P 队列队首一条 → dispatched → 启动
```

- 任何一步抛错都必须继续尝试释放槽位（fail-safe），不得让异常把项目锁死。
- 轮询器独立运行：P 空出资源只会启动 P 的下一条，不会抢其它项目的队首。

### 2.3 启动恢复（按项目）

```
启动
  → 读取上一个进程的 dispatch journal（按项目分组）
  → 对每个项目 P：
       取出最多 limit(P) 条未完成任务
       对每条：
         mission 已终态        → 补回执、释放
         mission 未终态且可续接 → 带恢复上下文继续原 mission
         不可续接/无检查点     → 用恢复上下文派发新任务（显式标记 recovered）
  → 每个项目独立启动下一条，直到该项目达到上限或队列为空
```

恢复上下文至少包含：

- 原始 prompt；
- 最近一条 `model-note`（可能被截断）；
- 已发起的 `toolCall` 事件（工具名、callId、状态：started/succeeded/failed）；
- 最近可信检查点标识；
- 明确提示“已成功的工具不要重复执行”。

## 3. 持久化（dispatch journal）

`<state>/instruction-window/dispatch-journal.json`

```json
{
  "schemaVersion": 1,
  "entries": {
    "task-instruction:gui-chat-...": {
      "instructionIdentifier": "task-instruction:...",
      "instructionRevision": 1,
      "taskIdentifier": "gui-chat-...",
      "missionIdentifier": "mission-...",
      "projectIdentifier": "project-...",
      "prompt": "原始用户消息",
      "state": "dispatched",
      "admittedAtIso": "...",
      "updatedAtIso": "...",
      "lastProgress": {
        "assistantTextTail": "截断的模型回复",
        "toolCalls": [
          { "callId": "call-1", "toolName": "readFile", "state": "succeeded" }
        ]
      }
    }
  }
}
```

- 准入/派发/终态都要原子更新 journal；写失败不得阻断主流程，但必须记录诊断。
- 任务记录本身仍在内存；journal 是重启后重建“指令 ↔ mission ↔ prompt”的唯一依据。

## 4. 失活与死锁

- 每条 `dispatched` 记录带 `ownerProcessInstanceId` + `heartbeatAtIso`；
- 启动时只对账 `ownerProcessInstanceId != 当前进程` 且心跳超时的记录；
- 180 秒无心跳且无有效租约 ⇒ 标 `stuck`，界面可见，允许“继续/取消/提高项目上限”；
- 不得静默把 stuck 标完成，也不得因异常永久占槽。

## 5. 验收

1. 项目 A 满、项目 B 空：B 的新消息立即派发，A 的第 N+1 条进入 A 队列。
2. A 的终态触发补位只启动 A 的队首，B 队列不受影响。
3. 崩溃重启：journal 中 A 的两条 `dispatched`（一条 tool started、一条有截断回复）按上限恢复，恢复 prompt 含原始 prompt、截断回复和工具状态。
4. 上次进程已终态的任务不重复执行。
5. 结果捕获抛错仍释放槽位。
6. 重启排队且无 mission 的消息：按项目重新派发，不静默丢失。
7. 两个项目并发恢复各自计数，不共享一个全局配额。

## 6. 实施切片

| 切片 | 内容 | 状态 |
|---|---|---|
| S1 | 指令窗口按项目计数 + 每项目队列/补位 | **已实现 2026-12-02**：`instruction-window-store` 项目维度；测试 `instruction-window-per-project` |
| S2 | dispatch journal（prompt/mission/进度） | **已实现 2026-12-02**：prompt/session/mission/owner/heartbeat 统一持久化在 `instruction-window.json`（避免双写不一致）；进度在恢复时从 run-history 读取 |
| S3 | 启动按项目恢复：原 mission 续接或带上下文重派 | **已实现 2026-12-02**：`recoverInterruptedInstructions`；测试 `instruction-window-recovery` + 临时状态端到端（重启 1 条） |
| S4 | 失活/心跳/stuck 可见与用户裁决 | **已实现 2026-12-02**：owner/heartbeat 持久化、监视器 5 秒续期；菜单显示 180 秒无进展；逐条提供「继续 / 取消」，后端 `resolveInstruction` 负责续接或带上下文重派 |
| S5 | GUI 展示项目队列位置、恢复报告、上限设置 | **已实现 2026-12-02**：菜单逐条展示项目/状态/超过 180 秒并提供继续/取消；设置页展示启动恢复报告与每项目上限 |

## 7. 纪律

- 只走公开 SDK / 现有路由；
- 不伪造“已恢复”；无法续接时明确标 `recovered-as-new` 或 `blocked`；
- 不重复副作用；未知写操作先对账；
- 每个切片独立提交与测试，推送失败写 `.tmp/push-pending.txt`。

## 8. 实施证据（2026-12-02）

- S1：`instruction-window-per-project.test.ts`（A 满不影响 B；A 释放只补 A 队首）。
- S2/S3：`instruction-window-recovery.test.ts`（遗留 prompt 重新派发；项目上限截断）；临时状态 + 假 Provider 端到端验证：
  `[启动恢复] 续接 0 条；带上下文重启 1 条；已终态关闭 0 条；失败 0 条。`
- 启动恢复上限按项目：`startup-recovery-phase1.test.ts` 新增“项目 A 用满不影响项目 B”。
- 已知边界：S2 的独立 journal 文件未落盘（当前指令记录已含 prompt/mission/session，进度由 run-history 临时读取）；S4/S5 未做。
## 9. 完成证据（2026-12-02）

- S4：`resolveInstruction`（continue 续接或带上下文重派；cancel 取消 mission 并释放槽位），测试 `instruction-window-recovery` 覆盖取消释放槽位。
- S5：`/agents/instruction-window` 返回逐条 `instructions`（项目、状态、是否超过 180 秒）；Agent 状态弹窗提供「继续 / 取消」；设置页展示启动恢复报告。
- S2：不另建 journal 文件，直接以指令窗口记录为唯一事实源，避免两处写入不一致。
- 已知边界：stuck 由“180 秒无心跳”计算得出，不是独立持久化状态；队列位置以窗口内顺序展示，未显示全局名次。