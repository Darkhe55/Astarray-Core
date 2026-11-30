# W7 EXP-01 剩余项评估（2026-11-30，NEXT60 R39）

- 卡内状态：`in_progress`；FOLD-01-01、EXPLORE-01-01/02/03、CURATE-01-01/02/03 均标"**本地可证部分 done**"。
- 本文件把"仍未完成"拆成四类，区分**本仓可做**与**UI 仓/产品决策/外部**，避免后续窗口重复探路。

## 1. 已完成的契约层（本仓，有反例）

| 检查点 | 模块 |
|---|---|
| FOLD-01-01 | `workflow-fold-contract.ts` |
| FOLD-01-02 | `workflow-fold-package.ts` |
| FOLD-01-03 | `workflow-fold-lifecycle.ts` |
| EXPLORE-01-01 | `explore-plan-contract.ts` |
| EXPLORE-01-02 | `explore-trial-contract.ts` |
| EXPLORE-01-03 | `explore-verification-contract.ts` |
| CURATE-01-01/02 | `curation-plan-contract.ts`、`curation-execution-contract.ts` |
| CURATE-01-03 | `curation-view-contract.ts` |

## 2. 剩余项分类

### A. 需要**产品决策**（本仓可接，但不该擅自开）

- **真实执行**：EXP 目前只有契约层；是否允许"自动试跑/自动整理"涉及资源与权限，
  卡内明确要求"不建立新的自治调度器""一次成功不算稳定"⇒ 接线需要预算/审批口径。
- **触发**：周期增量执行（CURATE-01-02）需要与工作时段/预算联动，属产品决策。

### B. 属 **UI 仓**（本仓无交互界面）

- CURATE-01-03 的"历史界面查看方案/结果/来源、修改授权"：视图契约已在本仓，
  渲染与交互在 UI 仓；FOLD 的"复用/停用"按钮同理。

### C. **tarball 验收**（本仓可做，当前缺脚本）

- 卡内要求"tarball 可复现受控探索"。仓里已有大量 `verify:*-package` 先例，但**没有 EXP 专用脚本**。
- 建议：仿 `verify-summary-package.mjs` 写 `verify-exp-package.mjs`，对已安装 tarball 跑
  "登记候选 → 拒绝未授权 → 复用门禁 → 停用后拒绝"四段。**预计 1 轮**。

### D. **人工体验**（不可自动证）

- "首次说明可理解、旧/新方案状态明确、全文未被静默删除"——需要人读界面后判断，保持挂起。

## 3. 建议

1. R40 先做 **C（tarball 验收脚本）**：纯新增脚本 + 反例，不改产品行为；
2. A 类等产品决策（与 W3/COMM 的决策项一并排队）；
3. B/D 保持挂起，不填绿。

## 4. 与总对账的关系

本文件补充 [P10 中途总对账](P10_FINAL_RECONCILIATION_2026-11-30.md) §3 的"待外部/待决策"清单：
EXP 不再记为整体未知，而是"契约完成、tarball 可补、执行/UI 待决策"。
