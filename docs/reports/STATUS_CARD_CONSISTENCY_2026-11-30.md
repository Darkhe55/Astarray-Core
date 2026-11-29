# 任务卡一致性对账（2026-11-30，NEXT60 R1）

- 目的：为 [NEXT60 接线缺口收敛计划](../tasks/NEXT60_WIRING_CLOSURE_PLAN.md) 提供**可执行台账**，
  把 12 组在范围内的卡逐卡核对「卡片声明 vs 代码/测试证据」，区分**真缺口**与**过期表述**。
- 证据等级（如实标注，不夸大）：
  - **L1 证据存在性**：卡片引用的 `tests/…`、`packages/…`、`scripts/…` 路径是否真实存在（本报告的做法）；
  - **L2 行为验证**：该证据在最近一次全量门禁中通过（每个执行轮都会重跑，本轮未逐卡单独复跑）；
  - **L3 人工/平台验收**：需要人或平台条件，本报告**不做**任何 L3 结论。
- 本轮基线：提交 `6f92dad9`；全量基线 **1037 files / 6545 tests**（本机，排除 4 个环境受限 helper 文件）。

## 总览

| 组 | 卡 | 卡片状态 | 真缺口（本轮结论） |
|---|---|---|---|
| W1 | PRODUCT-01 跨项目 | implemented-unverified | **状态行过期**：真实 I/O 端口与受控默认实现已接，10+ 测试存在；剩余仅人工验收 |
| W2 | SMART-01 指令窗口 | in_progress | **TUI、GUI 入口未实现**；CLI 已在（卡内 2026-11-22 已更正）；`tests/tui/unit/smart01-instruction-tui-state.test.ts` 缺失 |
| W3 | ALIGN-04 恢复 | implemented-unverified | **缺自动触发点**（任命/裁决、信包、完成收据、生命周期收口、胶囊回访） |
| W4 | COORD-05 协同 | implemented-unverified | **整卡装配未做**（真实任务链调度、秘书激活宿主、三路径端到端）；05-01/04/05/06 分项未做 |
| W5 | HISTORY-01 | implemented-unverified | **TUI 视图未做**（虚拟列表/搜索/锚点/滚动保持）；SDK/CLI/GUI 面板已交付 |
| W6 | RELOCATE-01 | implemented-unverified | **GUI 共用服务未接**；TUI 入口与人工体验缺 |
| W7 | CLIENT-01 / EXP-01 | in_progress | **真实界面接线、打包复现、长历史性能证据缺**；SECRETARY 未开始 |
| W8 | OBS-01 | implemented-unverified | **默认开启决策未定**（用户决策项）+ 其余错误路径 |
| W9 | LESSON-01 / COMM-01 | in_progress | LESSON 仅契约/账目，**分派-接收-审查节点应用接线未做**；COMM-01-02 剩余切片 |
| W10 | EXEC-01 | 主体已交付 | **输出扫描闸未接 `readOutput`**；**SDK 执行查询/取消未接**；脚本化 Provider 全链路未跑 |
| W11 | P2 拆分 | 进行中 | **跨项目组 facet 未迁**；`public-sdk.ts` 仍 **6926 行**（目标 < 3000） |
| W12 | TOKTRACE-01 | 已实现 | 两项"不做"需复核：热路径埋点、跨 mission 合并（**用户决策项**） |

## 逐卡证据

### W1 PROJECT-01（跨项目隔离与受控借阅）

- 检查点：`PROJECT-01-01`…`04` 共 4 项；卡片引用证据路径 15 条，**全部存在**。
- 核实：`public-sdk.ts` 已注入 `crossProjectResourceIo`，并在缺省时回退到
  `ControlledCrossProjectResourceIo`（L134 注释与 L2312–2313 实现）；`tests/core/integration/` 下存在
  `cross-project-resource-io`、`cross-project-sdk-entry`、`cross-project-public-entry`、
  `cross-project-isolation-multi-project`、`cross-project-stale-overwrite`、`cross-project-crash-after-write` 等 20 个测试文件。
- 结论：卡片头行"**实际资源读取与导入 I/O 接线未完成**"**已过期**（至少 I/O 端口接线已完成）。
  真正剩余：**人工验收**与包级多项目压力证据的最终口径。→ 本计划 W1 从"接线"改为"验收与文档收口"，节省工作量。

### W2 SMART-01（指令窗口）

- 检查点 4 项；引用证据 9 条，其中 `tests/tui/unit/smart01-instruction-tui-state.test.ts` **不存在**。
- 核实：`packages/tui/src/cli/commands.ts` 与 `cli.tsx` 有指令接收/查询实现（CLI 入口在），
  **全仓无 TUI 面板**（`packages/tui/src` 中没有指令窗口视图）。
- 结论：真缺口 = **TUI 面板 + GUI 只读端点**；CLI 不算缺口（卡内已更正，不再重复计）。

### W3 ALIGN-04（恢复与状态）

- 卡片无检查点表（按 § 分节叙述）；明确写"**仍缺自动触发点**"。
- 结论：真缺口 = 5 类触发点（任命/裁决、信包、完成收据、生命周期收口、胶囊回访）；
  控制面入口已有，缺的是**事件源到恢复判定的自动接线**。

### W4 COORD-05（层级升级与决断恢复）

- 卡片明确"**整卡装配（真实任务链调度、秘书激活宿主、三路径端到端）仍未完成**"，
  且 05-01/04/05/06 分项"未做"。
- 结论：真缺口 = 整卡装配 + 4 个分项；这是 W4 的主体工作量。

### W5 HISTORY-01（本地历史与恢复视图）

- 检查点 4 项；证据 14 条全部存在；卡片明确"**未完成：TUI 面板**"（GUI 页面已交付）。
- 结论：真缺口 = TUI 视图（虚拟列表/搜索/锚点/滚动保持），不含服务端与 GUI。

### W6 RELOCATE-01（冷启动重定位）

- 检查点 4 项；证据 2 条存在；卡片："03 纯模块 + 运行时 apply done，**GUI 共用服务待接**"，
  "04 CLI 入口 + tarball 双进程证据 done，**TUI/GUI 与人工体验未完成**"。
- 结论：真缺口 = GUI 共用服务 + TUI 入口；人工体验项保持待人验。

### W7 CLIENT-01 / EXP-01（文件夹授权、秘书、引导；工作流发现与维护）

- CLIENT-01：9 个检查点；`FOLDER-01-01/02`、`ONBOARD-01-01/02` 本地可证 done；**SECRETARY-01 未开始**；
  卡片明确"真实界面接线与人工体验、SECRETARY 打包/长历史性能证据"缺。
- EXP-01：9 个检查点；FOLD/EXPLORE 判定层 done；**真实执行/产品入口/tarball 证据缺**。
- 结论：两卡都是"判定层已就绪、产品入口与打包缺"，属 W7 主体。

### W8 OBS-01（性能/用量/诊断）

- 检查点 9 项；证据 11 条存在；卡片："**默认开启决策与其它错误路径未完成**"。
- 结论：真缺口 = 默认开关的用户决策 + 其余错误路径；决策项在 R3 汇总给用户。

### W9 LESSON-01 / COMM-01

- LESSON-01：3 检查点；01/02 本地可证 done，**03（分派/接收/审查节点应用接线、恢复、产品设置）未做**。
- COMM-01：01 done；02 部分（创建来源登记等已落地，**跨项目通道等未做**）；03 本地可证部分 done，
  **GUI 入口与跨平台证据未填绿**。
- 结论：真缺口 = LESSON-03 接线 + COMM-01-02 剩余 + COMM-01-03 GUI/平台证据。

### W10 EXEC-01（受控执行）

- 卡片里"仍未做（如实）"三条明确：
  1. **输出返回前的敏感内容扫描闸**未接进 `readOutput`；
  2. **公共 SDK 的执行查询/取消与脱敏事件**未接；CLI 未消费同一事件；
  3. 脚本化 Provider 经真实装配跑通（读夹具→改代码→`processExecution` 跑测试→…）未做。
- 结论：真缺口 = 上述三条；`SandboxExecutionBackend` 抽象在、真实实现与接线缺。

### W11 P2 拆分

- 已完成：DTO 类型迁移、6 个新 facet（summary/guidance/preservation/accuracy/verification/settings）。
- 未做：跨项目组 facet（≈550 行，安全敏感，需顺序反例）；`public-sdk.ts` **6926 行** vs 目标 < 3000。
- 结论：真缺口 = 跨项目组 + 行数；已被本计划 W11 覆盖。

### W12 TOKTRACE-01

- 卡内明确"不做热路径埋点 / 跨 mission 合并"；这两项属**范围决定**而非遗漏。
- 结论：需用户复核（R3 决策项）：保持不做，或另行立项。

## 对计划的影响（R2 切片依据）

1. **W1 缩水**：从"接线"改为"验收/文档收口"，省下的轮次前移给 W4；
2. **W2 缩水**：只剩 TUI + GUI 两个入口；
3. **优先级建议**：W3/W4（自动触发与整卡装配）是"能力已存在但不自动"的最大产品缺口，
   应在 W1/W2 收口后立即开始；
4. **决策项 3 个**（R3 汇总）：OBS-01 默认开关、TOKTRACE-01 两项、REMOTE-01 处置（排除但需记录）。

## 未覆盖（如实）

- 本报告未逐卡复跑其引用的测试（L2），仅做存在性核对（L1）；行为层面的"是否真的通过"由每轮全量门禁兜底；
- 平台的 macOS 一格与 `REMOTE-01` 仍缺，按计划排除，不计入 60 轮范围。
