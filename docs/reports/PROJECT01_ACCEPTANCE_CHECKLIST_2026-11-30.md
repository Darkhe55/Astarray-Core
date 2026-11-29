# PROJECT-01 验收清单（2026-11-30，NEXT60 R8）

- 目的：把卡面"implemented-unverified"拆成**可核对条目**，区分"自动可证（有测试/代码）"与"待人工验收"。
- 证据口径：本轮**未逐条单独跑**；每条对应的测试文件都在每轮全量门禁中通过（1039 files / 6563 tests）。
- 结论：**接线部分已无缺口**（R1 已更正"实际 I/O 未接线"的过期表述）；剩余是**人工验收**与**多项目压力口径**，不冒充通过。

## 1. 自动可证条目

| 检查点 | 条目 | 证据（文件） |
|---|---|---|
| 01 | 项目根/个体/worktree/共享工具链的区分审计 | `tests/architecture/cross-project-cli-root-wiring.test.ts`、卡内审计记录 |
| 02 | 固定归属、执行/读取边界、授权登记/审批 | `tests/core/integration/cross-project-authorization.test.ts`、`cross-project-permission-matrix.test.ts`、`b9-cross-project-authorization-store.test.ts` |
| 02 | 反例：项目外读写、链接逃逸、重叠根、伪造批准、超委托/过期/deny | 同上文件的拒绝路径用例 |
| 03 | **来源零写入**（读前后哈希一致） | `tests/core/integration/cross-project-resource-io.test.ts` |
| 03 | 同路径参数变化不沿用许可（argumentsHash 绑定） | `cross-project-authorization.test.ts`、`cross-project-sdk-entry.test.ts` |
| 03 | 并发导入只产生一个副本、其余幂等复用 | `cross-project-ledger-concurrency.test.ts` |
| 03 | 写入失败不留已导入回执；崩溃时点（写成功但回执未落盘） | `cross-project-crash-after-write.test.ts`、`cross-project-copy-receipt-filter.test.ts` |
| 03 | 陈旧覆盖拒绝 + 人工改动守卫（读不到目标 ⇒ fail-closed） | `cross-project-stale-overwrite.test.ts` |
| 03 | 受保护存储拒绝（状态目录下 vault/审计不得当资源） | `cross-project-resource-io.test.ts`（受保护目标用例） |
| 04 | 公开入口：授权列表、只读查询、CLI 入口 | `cross-project-public-entry.test.ts`、`cross-project-sdk-entry.test.ts`、`cross-project-list-command-branches.test.ts` |
| 04 | 同级个体可追溯、不串数据（`receivingAgentInstanceId`） | `cross-project-copy-receipt-filter.test.ts`、`cross-project-permission-matrix.test.ts` |
| 04 | CLI 受控端口与真实根接线 | `cross-project-cli-controlled-port.test.ts`、`cross-project-transfer-cli-entry.test.ts` |
| 04 | 隔离：多项目互不越界 | `cross-project-isolation-multi-project.test.ts`、`b9-cross-project-access-target.test.ts` |

## 2. 待人工验收（不填绿）

| 条目 | 为什么需要人 |
|---|---|
| "人工能分辨副本与原件" | 需要真实界面/操作者的判断，自动化只能证明回执字段存在 |
| 多项目压力验收的**结论** | 压测由自动脚本跑，但"是否可接受"属产品判断 |
| 真实项目布局下的体验 | 依赖真实仓库与用户工作流 |

## 3. 建议的状态口径（供维护者回填）

- PROJECT-01-01/02/03/04 的**接线与反例**：可标"自动可证已具备"；
- 整卡：保持 `implemented-unverified`（人工验收未做）；
- 卡头那句"实际资源读取与导入 I/O 接线未完成"**应删除或改为"已接线（2026-11-30 复核）"**，避免继续误导后续窗口重复造工作。

## 4. 与 NEXT60 计划的关系

W1 从"待接线"改为"待人工验收"，不再占用轮次；省下的轮次转给 W4（COORD-05 整卡装配）。
