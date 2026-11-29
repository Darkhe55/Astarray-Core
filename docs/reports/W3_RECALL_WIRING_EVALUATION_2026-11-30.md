# W3 胶囊回访「自动触发」接线评估（2026-11-30，NEXT60 R5）

- 结论先行：**判定层可安全落地（R4 已交付），但"自动注入"接线暂不做** —— 缺的关键输入
  （哪些节点被裁掉）在装配层**当前不可得**，强行接会引入"猜裁剪"的伪自动。
- 本文件只做评估与设计，不改产品行为；R6 起转向 W10（EXEC-01 输出扫描闸，安全相关、范围更清）。

## 1. 现状（已核对代码）

| 环节 | 现状 |
|---|---|
| 回访执行 | `ContextRecallController.recall()` 已有：分级、冷却 30s、每任务 3 次上限、敏感内容 fail-closed |
| 注入点 | `assembleContextPrompt` 只接受**调用方显式传入**的 `recalledContextBlocks`；`createContextPromptProvider` 有可选 `recalledContextBlocksProvider` |
| 触发 | **无**：没有任何代码根据"上下文被裁剪"去调用 recall |
| 裁剪信息 | 装配产物只有 `excludedClosedNodeCount`（**数量**）与 `injectedFrontierNodeIdentifiers`，**没有"被裁掉的节点标识列表"** |

## 2. 为什么不能直接接

- 自动回访的语义是"装配时发现某节点被裁剪 ⇒ 按需回访"；
- 但装配层只给出**被排除的已关闭节点数量**，不给标识列表；用数量猜节点 = 伪自动（可能回访错节点、或把没被裁的内容再注入一遍）；
- 若改成"每轮都回访所有已关闭节点"，会突破预算与冷却语义，等于把按需回访变成持续注入。

## 3. 可行设计（供后续决策，未实施）

1. **装配输入新增只读字段** `trimmedContextNodeIdentifiers?: string[]`（缺省空 ⇒ 与现状一致）；
2. `createContextPromptProvider` 新增 `autoRecall?: { policy: ContextRecallTriggerPolicy; recall: (nodeIdentifiers: string[]) => Promise<Block[]>; estimateTokenCount?: (blocks) => number }`；
3. provider 内部：先 `evaluateContextRecallTrigger({policy, observation})`，`kind==="recall"` 才调用 `recall`，并把结果与既有 `recalledContextBlocksProvider` 的产物按节点去重合并；
4. 开关缺省 = 不提供 `autoRecall` ⇒ 行为逐字不变（回归用例：同一输入产物字节一致）；
5. 回访失败 ⇒ **不注入、不改变装配结论**，并把失败经 `runtimeEventSink` 记录（不静默成功）。

## 4. 需要产品决策的两点

| 决策 | 选项 |
|---|---|
| 触发时机 | ① 仅当"上下文被裁剪且有候选节点"；② 每次装配都评估；③ 仅上下文溢出时 |
| 预算上界 | ① 复用全局上下文预算的一定比例；② 独立小预算（如 500 token）；③ 由宿主配置 |

**在决策前**：保持 R4 的判定层默认关闭，不接线，不冒充"自动回访已上线"。

## 5. 工时估算（实施时）

- 装配输入字段 + provider 选项 + 去重合并 + 5 条回归/反例：约 1.5 轮；
- 真正开启开关 + 端到端证据：约 1 轮（依赖上面的产品决策）。

## 6. 对计划的影响

- W3 的 5 类触发点中，**回访自动触发**由"未做"变为"判定层已交付、接线待决策"；
- R6 起推进 **W10 EXEC-01**：输出返回前的敏感内容扫描闸未接 `readOutput`、SDK 执行查询/取消未接 —— 这两项安全相关、边界清楚，优先于需要产品决策的回访接线。
