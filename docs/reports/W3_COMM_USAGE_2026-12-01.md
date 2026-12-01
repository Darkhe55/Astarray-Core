# 启用与调参说明（2026-12-01，第 19 轮）

> 面向"要打开/调这些能力的人"。默认行为已在代码里，按本节操作即可，无需改结构。

## 一、W3 自动回访

**启用条件（运行时）**：给 `createApplicationRuntime` 传 `modelInputSpaceTokens`（模型上下文 token 数）。
未传 ⇒ 自动回访**不运行**（fail-closed，不猜上下文长度）。

```ts
await createApplicationRuntime({
  ...,
  modelInputSpaceTokens: 200_000, // 例：200k 上下文
});
```

**行为**：每次装配结束后规划下一次召回；下一次装配前注入；只召回本 Agent 胶囊、同标签、方向优先、近期优先、
剔除本次已装配、意图一次性。

**调预算（20%）**：
- 全局默认：`packages/core/src/orchestration/tagged-recall-planner.ts` 的 `DEFAULT_RECALL_BUDGET_RATIO = 0.2`；
- 单次调用：`planNextRecallIntent({ recallBudgetRatio })`（协调器已透传）；
- 实验记录建议：召回命中/未命中、实际 token、上下文长度（可写进实验表，接口已留）。

**换标签算法（模型）**：实现 `HistorySegmentLabeler`（`labelerKind: "model"`），
在运行时把 `historySegmentLabeler` 换成你的实现（当前为 `createDeterministicHistorySegmentLabeler()`）。

## 二、装配分析器（顺序优化）

**启用**：默认随运行时开启（`AssemblySectionChurnTracker`）；**首次装配/全稳定时顺序为 undefined ⇒ 提示词逐字不变**。

**静态覆盖（测试/诊断）**：装配器选项 `sectionOrder: AssemblySectionIdentifier[]`。

**观测**：`AssemblySectionChurnTracker.orderForNextAssembly()` 给出下一次顺序；`snapshotCount()` 可看采样量。

## 三、COMM 地址与上报

**自动生效**，无需配置：
- 已知地址 = 状态表 OR 登记表（`agent:<id>` 与裸 id 等价）；
- 未知收件人 ⇒ 原因回发件人 → 沿 `createdBy` 逐级 → 待用户处理项。

**待用户处理项在哪**：`<stateDirectory>/user-pending/items.jsonl`；
读用 `UserPendingItemsStore.listPending()`，处理后用 `markResolved({itemIdentifier, resolvedAtIso, resolutionNote})`。
UI 侧只要读这个存储即可展示（本仓不做界面）。

**通知长什么样**：`idempotencyKey` 以 `undeliverable-notice/` 开头、`priority: "failure"`、
`payload.kind: "failure"`（含原因与上报链，**不含原消息正文**）。

## 四、已知待办（未实现，按你的要求记录）

1. **单次会话切割**：目前把单次会话当一个完整段落；切割方案待定（决策文档 §四）；
2. **20% 预算校准**：初始值，需实验数据再定；
3. **UI 呈现**：待用户处理项与召回状态的可视化属 UI 仓；
4. **标签模型化**：接口已留，当前确定性算法。
