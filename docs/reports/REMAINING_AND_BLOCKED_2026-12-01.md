# 遗留与阻塞清单（2026-12-01，NEXT60 R56）

> 本清单只列**没有关闭**的项，每项写明"缺什么、谁能决定、影响范围"。
> 已关闭项见 [P10 总对账](P10_FINAL_RECONCILIATION_2026-11-30.md) §1 与 v2–v5 更新。

## A. 待产品决策（本仓可接，需口径）

### A1. W3 自动回访的运行时消费

- **现状**：判定层 `evaluateContextRecallTrigger`（R4）、注入计划 `planAutoRecallInjection`（R35）、
  装配接缝 `autoRecallBlocksProvider` + `mergeRecalledContextBlocks`（R38）均已交付，**默认不调用**。
- **缺什么**：触发时机（装配后？下一轮？）+ token 预算上界 + 是否仅限同任务胶囊。
- **谁能决定**：产品/架构负责人。
- **影响**：不决策时行为不变（零风险）；决策后可 1 轮接线 + 反例。

### A2. COMM 投递地址口径

- **现状**：探测模块 `delivery-address-probe.ts`（R29）保留；**接线已回滚**（R37/R40，两次均 Linux CI 红）。
- **缺什么**：明确"哪些投递必须拒绝、哪些必须放行"（主 Agent、协作收件、`setAgentStatus` 已标记的个体）。
- **谁能决定**：产品负责人（涉及通信语义）。
- **影响**：不决策时保持既有行为（未知地址当作忙碌重试）。

## B. 平台阻塞/范围排除

### B1. REMOTE-01

- 平台阻塞（远端执行能力），按 NEW60 范围**排除**。不需要动作。

### B2. macOS 矩阵格

- 缺 macOS runner 与真实体验环境；按范围**排除**。若要补：需要 `macos-latest` 作业 + 平台差异测试预算。

### B3. UI 仓项（TUI 面板 / GUI 展示 / 人工验收）

- 本仓只到判定层与 CLI 文本；`HISTORY`/`OBS`/`CURATE`/`FOLDER` 的界面交互属 UI 仓；人工体验需人读界面。

## C. 已知缺口（已记录、未关闭）

### C1. Linux 分支覆盖率 83.44% < 85

- 原因：Windows 专属分支在 Linux 被跳过；评估见 [LINUX_COVERAGE_GAP_ASSESSMENT](LINUX_COVERAGE_GAP_ASSESSMENT_2026-12-01.md)。
- 现状：覆盖率作业 informational（只采集，不阻断），**阈值未改**。
- 可选路径：给相关模块加可选 `platform?` 注入（3–4 轮）。

### C2. `history01-run-history-e2e` 并行抖动

- 现象：多轮全量并行中两次失败、单跑/复跑通过；R44 已把等待窗口放宽到 80s（断言未改）。
- 现状：加固后未再复现，但**未长期观测**。

### C3. `npm pack`（含 prepack 构建）挂起

- 现象：R47 首次 `npm pack` 超 9 分钟被终止；改用 `--ignore-scripts` 成功。
- 影响：仅影响"从源码打包"的自动化；安装包验证已用现成 dist 完成。

## D. 本周期两次接线失败的记录（防止误判为完成）

| 项 | 尝试 | 结果 |
|---|---|---|
| COMM 地址接线 | R37（仅登记表）/ R40（状态表 OR 登记表） | 均 Linux CI 红 → 回滚，归入 A2 |
| Node 20 矩阵 | R49（直接加矩阵） | Node20 `fail 0` 但退出 1 → R50 定位为 `node --test` 参数兼容问题并修复 |

## E. 建议的后续顺序

1. A2（通信语义，影响用户可见行为）；
2. A1（回访触发，影响 token 成本）；
3. C1（覆盖率，纯质量）；
4. B2/B3（平台与 UI，需资源）。

## R58 更新（2026-12-01）：快照复核与抖动登记

- 重跑 `scripts/report-task-card-status.mjs`：64 张卡，状态桶与 R31 **完全一致**
  （done 2 / implemented-unverified 14 / in_progress 9 / superseded 2 / other 17 / missing 20）。
  原因：本周期只**追加更正段**、未改卡头状态行（纪律如此）⇒ 快照无变化是预期结果，不是漏更新。
- **新增抖动登记**：CI run 80（`50c2d193`）`gates (Node 22)` 全量测试失败，
  空提交重触发后 run 81（`dc1fe6b7`）同树三 job 全绿 ⇒ 并行套件抖动（与 R39/R44 同类）。
  未改断言，加入观察项。
- 已知缺口清单更新：三处抖动（feedback-client 已修、history01 已加固、run80 新增观察）+ Linux branches 83.44。
