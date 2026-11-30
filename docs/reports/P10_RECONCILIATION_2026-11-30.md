# P10 一致性复核（2026-11-30，NEXT60 R33）

- 输入：R31 生成的 [TASK_CARD_STATUS_SNAPSHOT_2026-11-30](TASK_CARD_STATUS_SNAPSHOT_2026-11-30.md)（64 个文件）
  + R11–R32 各轮交付记录（commit + 测试文件）。
- 口径：**只提出建议、不擅自改卡的历史行**；每条给出"现状 / 本周期证据 / 建议文案"。
- 结论先行：**8 张卡的卡面表述已落后于本周期交付**（多为"未做/待接"），2 张卡的状态词不在规范桶内（解析进 other）。

## 1. 卡面过期（建议更新状态行，不改历史）

| 卡 | 快照状态 | 本周期证据 | 建议 |
|---|---|---|---|
| RELOCATE-01 | implemented-unverified（"GUI 共用服务待接"） | R26：门面 `relocateProjectRegistration` + 3 条反例（`relocate01-sdk-entry.test.ts`），提交 `32d47727` | 状态行补"SDK 入口已交付（2026-11-30）"；剩余 TUI/GUI 与人工体验 |
| CLIENT-01 | in_progress（"FOLDER-01-03 未开始"） | R24：门面 4 个授权方法（`client01-folder-grant-sdk-entry.test.ts`）；R25：CLI/SDK 一致性（`client01-folder-entry-consistency.test.ts`） | 改"FOLDER-01-03 **SDK+CLI 已交付**；TUI/GUI 与人工未做" |
| LESSON-01 | in_progress（"03 接线未做"） | R11 存档层、R12 装配、R13 端口、R14 运行时注入、R15 A/B/C 端到端 | 03 可标"**投递链路端到端已交付**"；UI 展示与 05-01/06 附属项仍未做 |
| OBS-01 | implemented-unverified（"停采状态呈现未接"） | R20 判定层 `observability-collection-status.ts`；R21 `obs perf` 输出 `collectionStatus` + 4 条反例 | 改"停采状态**CLI 已呈现**；GUI 展示属 UI 仓" |
| EXEC-01 | other（"主体已交付（6 项）"） | R27 修复 **工具面 readOutput 参数互斥**（`execution-contract.parseProcessExecutionReadOutputToolRequest`）+ 场景 ⑪ | 状态词规范化为 `implemented-unverified`，并记录该缺陷已修 |
| COMM-01 | other（"COMM-01-01 done…"） | R29 交付地址探测模块（`delivery-address-probe.ts` + 3 条反例）；R30 记录接线受阻证据 | 状态词规范化；注明"探测已实现，**接线待决策**" |
| PROJECT-01 | implemented-unverified | R8 验收清单（14 条自动可证 + 3 条人工挂起）；R18/R22 facet 迁移与并发首读缺陷修复 | 维持 implemented-unverified，状态行可指向 R8 清单 |
| HISTORY-01 | implemented-unverified | R10 评估：CLI 侧已具备、TUI 面板属 UI 仓边界 | 维持；注明"本仓可证部分完成，TUI 属 UI 仓" |

## 2. 状态词不在规范桶（解析进 other）

| 卡 | 快照片段 | 建议 |
|---|---|---|
| EXEC-01 | `**主体已交付（6 项）` | 用 `implemented-unverified` / `done` 之一，便于对账 |
| COMM-01 | `**COMM-01-01 done（审计交付，2026-1…` | 同上（整卡状态，不是子项状态） |

## 3. missing 的 20 个文件（不全是卡）

属**计划/索引/规格**类，预期无状态行：README、NEXT60 计划、LINUX 规格、PRODUCT_INTEGRATION_ROLLOUT、
各 HANDOFF/BASELINE/SESSION_SUMMARY 等。**不需要补状态行**；若将来要统一，应移到 `docs/plans/`。

## 4. 未被以上覆盖但值得记录的

- **不稳定用例**：`history01-run-history-e2e` ① 在多轮全量并行中两次失败、单跑/复跑均通过（R18、R26）；
  未改断言，已在 `PLAN_STATUS` 记录。
- **本周期发现的真实缺陷（4 个，均已修复 + CI 绿）**：
  COORD-05 通道缺失静默成功（R9）、授权存储并发首读空表（R18）、EXEC readOutput 参数互斥（R27）、
  并发导入丢副本回执（R22）。

## 5. 建议的收尾动作（P10 剩余）

1. 由维护者按 §1 更新 8 张卡的状态行（**只改状态行**）；
2. 把 §2 的两张卡状态词规范化为标准桶；
3. 最终报告（R55 左右）以本文件 + 快照为底稿，复核一次差异是否收敛。
