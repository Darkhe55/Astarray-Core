# 任务卡归档（docs/tasks/archive）

本目录存放**明确关闭**的任务卡（done / superseded）。归档**不改变**原卡内容，也不改写其历史结论；
后续追溯以本表 + 各卡正文为准。

| 归档卡 | 关闭状态 | 关闭依据 | 归档日期 |
|---|---|---|---|
| [COMM01_ADDRESSABLE_UPPER_LAYER_AND_SINGLE_PARENT_TASK_CARD.md](COMM01_ADDRESSABLE_UPPER_LAYER_AND_SINGLE_PARENT_TASK_CARD.md) | done | 卡头已是 done；COMM-01-02 地址完整性与上报链在公开核心落地（并集口径/上报链/待用户处理项；CI run 93/104/105） | 2026-12-09 |
| [2026-09-16_INCREMENTAL_DESIGN_TASK_CARDS.md](2026-09-16_INCREMENTAL_DESIGN_TASK_CARDS.md) | done（历史增量设计） | 由 ADR-0039..0043 冻结；卡本体为一次性设计输入，无后续动作 | 2026-12-09 |
| [BATCH6_REPAIR_TASK_CARDS.md](BATCH6_REPAIR_TASK_CARDS.md) | superseded | 高风险返修已并入后续批次与 ADR 流程，旧语义仅作历史 | 2026-12-09 |
| [WB00_MICRO_EDIT_WORKBENCH_PROTOTYPE_TASK_CARD.md](WB00_MICRO_EDIT_WORKBENCH_PROTOTYPE_TASK_CARD.md) | superseded | 原型结论被 GUI-01-R 与 UI 仓实现取代 | 2026-12-09 |
| [B6R-11-COVERAGE-SPRINT.md](B6R-11-COVERAGE-SPRINT.md) | superseded | 卡头自述「归档入口（历史卡）」，不再独立推进 | 2026-12-09 |
| [GUI_MVP_CODING_TASK_CARD.md](GUI_MVP_CODING_TASK_CARD.md) | superseded | 产品界面工作由 GUI-01-R 与 UI 仓承接，本仓不再执行 | 2026-12-09 |

## 归档判定口径

1. **只归档 done / superseded**；`implemented-unverified` 一律留在 `docs/tasks/`（还有人工验收/平台证据未完成）；
2. 归档前核对卡头状态与后续证据（CI/测试/决策记录），两条不一致时**不归档**；
3. 归档后不修改卡正文；需要更正时在 `docs/tasks/` 建新卡，或在 `PLAN_STATUS.md` 记录；
4. 历史文档（ADR/report/handoff）中指向旧路径的文字**保持原样**，不追改历史。

## 关联

- 活跃卡索引：[../README.md](../README.md)
- 状态快照：`docs/reports/TASK_CARD_STATUS_SNAPSHOT_2026-11-30.md`
