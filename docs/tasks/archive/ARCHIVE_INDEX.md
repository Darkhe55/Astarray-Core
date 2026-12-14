# 已归档任务卡索引（2026-12-14）

> 归档规则：**done**（有验收证据）或 **superseded**（被后续设计取代）的卡移入本目录；
> 归档后不再参与 `docs/tasks/*.md` 的顶层状态快照（`node scripts/report-task-card-status.mjs`）。
> 未完成/未验收的卡继续留在 `docs/tasks/` 顶层。

| 卡 | 原状态 | 归档原因 | 证据/取代者 |
|---|---|---|---|
| `CENTRAL_TASK_LOOP_CLOSURE_AND_RETRY_TASK_CARD.md` | `done` | C0–C8 完成（核心全量 6951/6952；唯一失败为工作区未跟踪的用途策略测试，与中心任务无关） | 卡内交付记录；提交 `9a237d5b`（docs: close central task loop task card） |
| `GUI01_R_PRODUCT_WORKBENCH_TASK_CARD.md` | `done`（2026-12-14） | 用户人工验收：Windows 桌面 GUI 所有面板操作正常；Linux/macOS 平台证据按需另补 | 卡内"验收记录（2026-12-14）" |
| `SMART01_INSTRUCTION_WINDOW_AND_MAIN_RESPONSIVENESS_TASK_CARD.md` | `superseded`（2026-12-14） | 用户裁决：指令窗口/排队设计过时，统一按**任务抽取器调度**，队列无数量上限、无窗口 | 卡内"用户裁决（2026-12-14）"；代码中 `InstructionWindowStore` 等为历史遗留待清理 |

## 归档后仍在顶层、但已缩小范围的卡

- `OBS01_PERFORMANCE_USAGE_AND_DIAGNOSTICS_TASK_CARDS.md`：PERF/DIAG 部分**转 dev 项目**（superseded），
  USAGE（用量/支出）保留给普通用户 ⇒ 整卡仍 `in_progress`，不归档。
