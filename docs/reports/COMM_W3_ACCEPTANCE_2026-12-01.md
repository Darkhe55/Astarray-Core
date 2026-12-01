# 用户决策落地验收（2026-12-01，第 18 轮）

> 对应 `USER_DECISIONS_2026-12-01` 的三项决策。每条给出**入口 / 默认行为 / 证据**，便于逐条复核。

## ① COMM 已知地址与上报链

| 项 | 内容 |
|---|---|
| 口径 | **状态表 OR 登记表**（并集）；协作前缀 `agent:<id>` 与裸 id 两形都认 |
| 接线点 | `feedback-process/entrypoint.ts` 默认投递 worker：`isRecipientAddressKnown` + `onAddressUnknown` |
| 未知收件人 | 原因回**发件人**；发件人不可用 ⇒ 沿 `createdBy` **逐级上报**；到顶/成环/超深 ⇒ **待用户处理项** |
| 防环 | 通知幂等键前缀 `undeliverable-notice/`，接地直接跳过 |
| 落盘 | 待办：`<state>/user-pending/items.jsonl`（幂等、并发安全、坏文件 fail-closed） |
| 证据 | `comm01-unknown-recipient-routing`（6）、`comm01-user-pending-store`（6）、`comm01-undeliverable-notice`（6）、`comm01-undeliverable-routing-wiring`（6）、入口 ⑨⑩⑪、`coord02-stamped-fork-link`；CI run 93/102 双格绿 |
| 已知边界 | "送达用户"目前是**落成待用户处理项**（UI 呈现属 UI 仓）；通知入队用 `system` 来源（不级联上报） |

## ② W3 自动回访（装配完立刻触发）

| 项 | 内容 |
|---|---|
| 触发 | 每次装配**结束后**规划下一次召回；**下一次装配前**注入 |
| 范围 | **只召回本 Agent** 的胶囊（标签按 Agent 隔离读取） |
| 去重 | 剔除本次已装配的节点（`injectedRecalledContextNodeIdentifiers`），意图一次性取用 |
| 标签 | 确定性算法（14 标签 + `direction-decision`）；接口预留 `HistorySegmentLabeler` 供模型实现替换 |
| 优先级 | 方向决策优先，其次近期；只召回**同标签** |
| 预算 | `floor(modelInputSpaceTokens × 0.2)`；`modelInputSpaceTokens` 未知 ⇒ **不召回**（fail-closed） |
| 接线点 | `application/application-runtime.ts`：provider 取意图注入 + 装配后规划；`context-recall-runtime-coordinator` 负责打标签与计划 |
| 证据 | `w3-history-segment-labeler`（8）、`w3-tagged-recall-planner`（8）、`w3-history-label-store`（7）、`w3-assembly-recall-trigger`（7）、`w3-recall-intent-store`（6）、`w3-recall-intent-blocks`（7）、`w3-recall-runtime-coordinator`（6） |
| 待办 | 单次会话切割方案（决策文档 §四）；20% 预算实验校准（改 `DEFAULT_RECALL_BUDGET_RATIO` 或调用参数） |

## ③ 上下文装配分析器（修改频率 → 顺序）

| 项 | 内容 |
|---|---|
| 统计 | `AssemblySectionChurnTracker`：每分区内容哈希 → revision 变化计数，快照有界（64） |
| 顺序 | `planSectionOrder`：**修改频率低者优先**，同频按标识确定；未观测分区按 0 次 |
| 落地 | 装配器 `sectionOrderProvider`（每次装配求值）/ `sectionOrder`（静态覆盖）；运行时由 tracker 驱动 |
| 默认行为 | 首次装配或全稳定 ⇒ `undefined` ⇒ **提示词逐字不变** |
| 证据 | `w3-assembly-order-analyzer`（8）、`w3-assembly-sections`（源码顺序守卫）、`w3-assembly-section-order`（6）、`w3-assembly-churn-tracker`（6） |

## 验收方式（可复跑）

```bash
npm run typecheck && npm run lint && npm test
npm run test:scripts
npm run verify:privacy && npm run verify:decoupling-imports
npm run verify:exp-package      # 打包产物四段验收（本机 dist）
```

CI：`.github/workflows/ci-linux.yml` 的 `gates (Node 20)`、`gates (Node 22)`、`coverage (Node 22)`。
