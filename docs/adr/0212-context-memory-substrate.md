# ADR-0212 上下文记忆基底机制：无损虚拟化、双档组装与可观测驱逐

- 状态：Accepted（契约冻结；实施分阶段，见 §10）
- 日期：2026-12-12
- 关系：补充 ADR-0004（mission/任务链落盘布局——本 ADR 的 L2 后备存储落点）、ADR-0013（Agent 待办偏序集——闭包计算的依赖图来源）、ADR-0209（中心任务——pin 的工作集以中心任务为锚）。与既有"上下文只整理不压缩"设计初衷对齐并把它上升为机制级公理（§1.1）。

## 1. 不可协商约束（公理）

### 1.1 无损原则

上下文**只整理、不压缩**。任何块从模型窗口移除时字节原样换出到后备存储，
召回时返回原文。机制内不存在有损路径（没有摘要替身、没有改写后内容）：
"无损"由结构保证，不靠逐点验证。召回结果可与后备存储做字节比对，
这就是持续的正确性校验。

### 1.2 组装双档制

每次发往模型的上下文只含三类物品：

1. **强相关块**（工作集）：当前任务 DAG 闭包引用的原文块，必须驻留（pinned）；
2. **弱相关块**（缓存）：非必需但短期大概率复用的原文块，用余量换命中率，
   压力面前最先驱逐，驱逐不算错误、无需降级信号；
3. **句柄存根**：全部非驻留块的元数据（handle + 段类型 + revision + 成本标签），
   恒定小成本，永远驻留。

不存在第四种形态。窗口内除存根外不允许出现"低信息量内容替身"。

### 1.3 机制与策略分离

机制只保证不变量（地址空间、换页、记账、一致性）；相关度打分、弱档准入依据、
预取模型是可插拔策略槽，允许不同域不同实现。

### 1.4 一切迁移可审计

换入/换出/召回/驱逐都是带原因与成本记录的事件；模型可见的每个 token
必须能归属到统一账目（强/弱/存根三档分解）。

### 1.5 降级显式化

容量不足时机制发显式信号交上层裁决（拆任务/重排），机制自身绝不偷偷
退化成有损行为。

## 2. 句柄与块契约

### 2.1 块（Block）——唯一迁移单位

```text
handle        全局唯一标识（分配时签发，永不复用）
segment       段类型（§2.3）
revision      单调递增版本（每次内容修改 +1）
content       原文（字节；只有它参与 token 计量）
tokenSize     content 的 token 计量（分配/修改时计算并缓存）
provenance    来源（任务/会话/工具取回标识）
createdAtIso / lastRecallAtIso / recallCount（晋升判定输入）
```

### 2.2 句柄存根（Stub）——页表项的模型可见形态

```text
handle + segment + revision + costTier（L1/L2/L3/external）
```

存根永远驻留窗口；dereference 一个非驻留存根即触发 fault（§5）。

### 2.3 段（Segment）

`task-state / conversation / artifact / reference / sensitive`。
段决定置换优先级与访问控制，不影响内容。敏感段存根可见、
dereference 经 `SensitiveContentAccessPolicy` 校验，越权返回明确 fault。

## 3. 分层存储

```text
L0 模型窗口    强相关块 + 弱相关块 + 存根
L1 会话缓存    本进程最近换出的块（minor fault）
L2 后备存储    状态目录下的块存储（major fault；无损唯一真源）
L3 长期记忆    晋升的老年代块（agent-individual-memory、胶囊）
外部世界       经工具重新取回（external fault，最高成本）
```

生命周期：块初始为年轻代（会话内）；`recallCount` 驱动的晋升进入 L3 老年代；
回收以"从活跃任务图的可达性"判定（可达性即 GC 根）。

## 4. 机制接口（骨架稳定，策略槽标注）

```text
ContextAddressSpace
  allocate(content, segment, provenance) → handle
  pin(handles) / unpin(handles)
  dereference(handle) → Block | FaultEvent

PageTable
  lookup(handle) → { residency, location, revision, costTier }
  markResident / markEvicted / bumpRevision

FaultHandler                 【策略槽：取回路径】
  onFault(handle) → Block              # L1→L2→L3→external 分级取回原文
  recordCost(handle, tier, tokens)

EvictionPolicy               【策略槽：置换与准入】
  victimize(neededFrames) → handles    # 弱档未命中 → 弱档命中过(Clock) ；pinned 跳过
  admitWeak(candidates) → handles      # 准入依据：引用位/邻接/DAG 后继预测

Writeback
  appendJournal(mutation)              # 先日志
  flush() / writeBarrier(handle)       # 换出前保证 L2 持有最新原文
  replay()                             # 崩溃恢复
```

策略槽内可替换：弱档准入依据、置换算法、预取模型、晋升阈值。
**机制内没有摘要/压缩槽位——这是公理 1.1 的直接推论。**

## 5. 组装流水线（每次发往模型前）

```text
1. 闭包计算：从当前中心任务节点沿 DAG 依赖/引用边收集强相关 handle 集
2. 容量校验：Σ(强相关) + Σ(存根) ≤ 窗口预算
   └ 超出 → working-set-overflow（附溢出量与闭包清单），本次不组装
3. pin 强相关集
4. 弱档填充：剩余帧 = 预算 − 强相关 − 存根；按准入排序取候选直到帧满
5. 输出 = 强相关原文 + 弱相关原文 + 全量存根
6. 记账：token 按强/弱/存根三档分解入统一账目
```

## 6. fault 与驱逐流程

```text
dereference(h)
 ├ resident            → 返回原文，置引用位
 ├ L1                  → minor fault：取回原文；victimize(1) 腾帧；记成本
 ├ L2/L3               → major fault：同上 + recallCount+1（晋升输入）
 └ 外部                → external fault：既有工具通道；最高成本入账

victimize(n) 顺序：
 1. 弱档未命中块（纯推测填充，直接让位）
 2. 弱档命中块（Clock 二次机会：清引用位再扫一轮）
 3. pinned 永不触碰；1+2 腾不出帧 → weak-cache-pressure 事件 + 指标
```

写路径：修改 → appendJournal → revision+1 → 异步回写 L2；
换出前 writeBarrier 保证 L2 为最新原文；崩溃后 replay 恢复。

## 7. 一致性

- 共享块 revision 单调递增；读者 revision 落后即 `stale-revision` 拒绝
  （与既有 stale-revision 纪律对齐并推广到全部共享块）；
- 派生会话/多 agent 共享只读块；写时复制产生新块新 revision；
- 敏感段越权访问是明确 fault（§2.3），不是静默给全文。

## 8. 异常信号（显式、可处理）

| 信号 | 含义 | 上层动作 |
|---|---|---|
| `working-set-overflow` | 强相关闭包超预算 | 拆任务 / 缩小闭包 / 重排 DAG |
| `closure-undercomputed` | 运行中才发现强相关缺块 | 修闭包计算（计缺陷，非容量问题） |
| `weak-cache-pressure` | 弱档全空仍腾不出帧 | 仅记指标；持续出现说明预算与任务粒度失配 |
| `stale-revision` | 读者持旧版本 | 重新取回，不重试旧句柄 |

## 9. 度量指标

| 指标 | 定义 | 用途 |
|---|---|---|
| 抖动率 | **强相关块**短期反复驱逐-召回次数/小时 | 机制有效性主指标（目标 ≈ 0） |
| fault 成本分布 | minor/major/external 占比与 token 成本 | 层级健康度 |
| 弱档命中率 | 弱档块被驱逐前被访问的比例 | 准入策略存废依据 |
| 闭包缺陷率 | closure-undercomputed / 组装次数 | 闭包计算质量 |
| 预算记账覆盖率 | 走统一账目的 token / 总消耗 | 渗透度验收 |
| 无损校验 | 召回块与 L2 字节比对（抽样） | 公理 1.1 的持续证明 |

现状锚点：`AssemblySectionChurnTracker` 已观测组装截面 churn（抖动的早期近似），
阶段 1 在其上扩展三档分解与 fault 成本字段，不改变任何组装行为。

## 10. 落地路线

```text
阶段 1（本 ADR 随附）：契约冻结 + 度量埋点（只观测，不改行为）——已完成
阶段 2 页表层：recalled-context-block-store 前罩统一 PageTable/句柄空间，
       现有 store 降级为 L2 后备设备，不改内部——已完成（只观测：
       登记/驻留对账发出句柄级事件，装配输出不变）
阶段 3 fault 链路：召回块首个迁移 dereference → 分级取回 → 成本入账；
       组装流水线接入双档（强 pin + 弱填充）——已完成（双档为纯增量：
       缺省弱档预算 0 且溢出只发信号 ⇒ 行为与此前逐字一致）
阶段 4 驱逐与晋升：EvictionPolicy 上线；recallCount 晋升接 agent-individual-memory
       ——已完成（Clock 二次机会置换 + weak-cache-pressure 信号；
       晋升缺省关（阈值 0），开启后记忆侧拒绝不阻断装配）
阶段 5 收尾：无损抽样校验常态化；按指标决定预取策略——已完成
       （弱档抽样字节比对 + recallCount 驱动预取暖 L1；均缺省关，
       预取只暖缓存不进窗口，装配输出不变）
```

阶段 2 实现落点：`context-substrate-page-table.ts`（句柄派生 = 内容身份
sha256 前 24 hex，`ctxblk-` 前缀；驻留状态 resident/evicted；`markResident` 的
`evicted → resident` 迁移发 `handle-fault`）、`context-substrate-event-store.ts`
（事件落 `<state>/context-substrate/handle-events.jsonl`）、
`application-runtime.ts` 的 `recalledContextBlocksProvider` 接线
（显式回访块登记为 L2，意图召回块登记为 L3；合并注入后对账驻留）。

阶段 3 实现落点：`context-substrate-fault-handler.ts`（dereference →
L1 会话缓存 minor fault → L2/L3 端口 major fault，recallCount+1 作晋升输入；
全部未命中返回显式 `content-unavailable`）、`context-substrate-recall-pipeline.ts`
（双档组装：点名块 = 强档 pin；上轮驻留未点名块按最冷优先填弱档预算，
缺省 0 ⇒ 行为不变；强档超预算发 `working-set-overflow` 信号，
`isWorkingSetOverflowBlockingEnabled` 缺省 false ⇒ 只观测；注入文本与后备登记
做字节一致性校验，不一致 fail-closed 抛 `context-substrate-lossless-violation`）、
页表扩展（`handle-fault` 事件带 `fetchPath` 入账；`syncResidency` 按个体隔离对账）、
装配事件新增 `recalledBlockTierTokenEstimates` 强/弱档 token 分解。
新运行时选项：`weakContextBlockBudgetTokens`（缺省 0）、
`recallStrongBudgetTokens`（缺省沿用全局预算）、
`isWorkingSetOverflowBlockingEnabled`（缺省 false）、
`substrateSessionCacheTokenBudget`（缺省 4096）。

阶段 4 实现落点：`context-substrate-eviction-policy.ts`（Clock 二次机会：
引用位 0 的弱档候选最冷先逐；引用位 1 的清位保留，仍不足才让位；
两轮扫完报 `isPressure` ⇒ 流水线发 `weak-cache-pressure` 信号事件）、
页表扩展（`referenceBit` 随 markResident/dereference 命中置位、
`setReferenceBit`/`clearReferenceBit`/`promote`、新事件 `handle-promoted`
与 `weak-cache-pressure`）、流水线晋升钩子（major fault 使
`recallCount` 达阈值 ⇒ 经端口写入 `AgentIndividualMemoryStore`
（原文作 summary、sha256 指纹登记），成功后档位升 L3；
拒绝/异常保持原档位不阻断装配）。新运行时选项：
`substratePromotionRecallThreshold`（缺省 0 = 不晋升）。

阶段 5 实现落点：页表新事件 `handle-audited`（带 auditOutcome）与
`handle-prefetched`；流水线弱档抽样无损校验（mismatch ⇒ 驱逐不注入并记账，
端口异常按 unverifiable）；`context-substrate-prefetch-policy.ts`
（recallCount 降序、并列取最近召回者）+ 流水线预取段（经独立端口按身份
从 L2 真源取原文暖入 L1，`RecalledContextBlockStore.findByContentIdentity`
为此时新增；只暖缓存不进窗口）。新运行时选项：
`substrateLosslessAuditSampleRate`（缺省 0）、
`substratePrefetchMaxCount`（缺省 0）。

## 11. 验收标准

- 抖动率在基准任务集上相比阶段 1 基线可测地下降；
- 无损抽样校验 100% 字节一致；
- 预算记账覆盖率 = 100%；
- `working-set-overflow` 有端到端用例：信号到达上层、拆任务后组装成功；
- 弱档清空不造成任何正确性用例失败。
