# W5 HISTORY-01 剩余项评估（2026-11-30，NEXT60 R10）

- 结论：**HISTORY-01 的"TUI 面板"与 W2 同属产品面边界**——本仓没有交互式 TUI/GUI（GUI 在独立 UI 仓），
  终端侧可证部分已由 CLI 覆盖；剩余只有**人工体验**，不占用轮次。
- 本文件只做评估与证据核对，不改产品行为。

## 1. 已核对的终端侧能力（CLI 已具备）

| 卡片要求 | 现状 | 证据 |
|---|---|---|
| 只读当前页、服务端分页 | `listRunHistoryMissions` 有 `pageSize/pageIndex`，并带 `hasMorePages/totalMissionCount` | `packages/core/src/orchestration/run-history-view.ts`、`history-command.ts` |
| 检索/搜索 | `history show --search`（页面内检索）已可用 | `HistoryShowCommandInput.searchQuery` |
| 游标翻页 | `--cursor` 已透传 | `HistoryShowCommandInput.cursor` |
| 显示开关/不可信文本安全渲染 | 既有视图层已含显示开关与安全渲染 | `run-history-view.ts` 相关用例 |
| 不触发工具重放 | 历史只读，无重放路径 | 全量用例覆盖 |

## 2. 卡片点名但本仓不可实现的部分

| 要求 | 结论 |
|---|---|
| TUI 交互面板（虚拟列表/搜索框/锚点跳转/滚动保持） | **本仓 TUI 实为 CLI**；这些是交互式界面行为，属 UI 仓职责 |
| GUI 历史页面的虚拟列表/滚动保持 | 卡内已标 GUI 面板 done（2026-10-20，UI 仓） |
| 人工体验结论 | 需要人操作，**保持挂起，不填绿** |

## 3. 建议口径

- HISTORY-01-03 的**终端/公共侧**：自动可证（保留 implemented-unverified 中"自动部分 done"表述）；
- HISTORY-01 的 **TUI 面板**：改为"产品面边界（不在本仓）"，不再作为本仓缺口；
- 整卡：仍不标 done（人工体验缺）。

## 4. 对 NEXT60 的影响

W5 不再占用轮次；省下轮次转给有真实代码缺口的项：W9（LESSON-03 接线）、W8（OBS 错误路径）、W11（P2 跨项目 facet）。
