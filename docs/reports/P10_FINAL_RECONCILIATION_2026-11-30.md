# NEXT60 收敛总对账（2026-11-30，Halfway+ 版本，R1–R35）

> 本文件是**中途总对账**（后续轮次继续补充），用于回答三个问题：
> 哪些接线缺口真的关掉了？哪些还需要决策/外部证据？哪些是本周期**新发现**的真实缺陷？

## 1. 已关闭（有代码 + 反例 + CI 证据）

| 轮次 | 交付 | 证据 |
|---|---|---|
| R2 | SMART-01 指令窗口 CLI 视图（三分钟期限/超期标记） | `smart01-instruction-tui-state.test.ts` |
| R4 | ALIGN-04 回访触发判定（6 类 skip） | `context-recall-trigger.test.ts` |
| R7 | EXEC 启动链路 e2e（假 Provider → 真实控制器 → 回执 → done） | `harness-provider-scenarios.test.ts` ⑩ |
| R9 | COORD-05 通道缺失 **fail-closed** + 呈交/写回回执落盘 | `coord05-escalation-workflow.test.ts` ⑧⑨、`coord05-escalation-sdk-entry.test.ts` ② |
| R11–R15 | LESSON 投递链路：存档→装配→端口→运行时→A/B/C e2e | 5 个测试文件，提交 `161ee7c4`…`f70666b1` |
| R16 | COORD-05 **advanceStep 生产接线**（mission 未运行 ⇒ 延后） | `coord05-decision-step-advance.test.ts` |
| R17 | OBS 保留策略 × 停采联动 | `obs01-retention-stop-e2e.test.ts` |
| R20–R21 | OBS 停采状态判定 + `obs perf` 呈现 | `obs01-collection-status.test.ts`、`obs01-collection-status-display.test.ts` |
| R18/R22/R23 | P2 跨项目 facet 迁移（-21.7% 行数）+ 表面守卫 + 单向解耦规则 | facet 文件、`public-sdk-surface-guard.test.ts`、解耦规则 |
| R24–R25 | FOLDER-01-03 SDK 入口 + CLI/SDK 一致性 | `client01-folder-grant-sdk-entry.test.ts`、`client01-folder-entry-consistency.test.ts` |
| R26 | RELOCATE 控制面重定位公开入口 | `relocate01-sdk-entry.test.ts` |
| R27 | EXEC **工具面 readOutput 参数互斥缺陷修复** | `exec01-execution-contract.test.ts` + 场景 ⑪ |
| R29 | COMM 投递地址探测（fail-closed） | `comm01-delivery-address-probe.test.ts` |
| R31/R33/R34 | P10 快照工具 + 一致性复核 + 6 张卡状态更正 | `report-task-card-status.mjs`、`P10_RECONCILIATION_2026-11-30.md` |
| R32 | P9 Linux 矩阵命令单一来源（规格纠错 62→71） | `linux-matrix-commands.test.mjs` |
| R35 | ALIGN-04 自动回访**注入计划**（纯模块，6 条反例） | `context-recall-auto-injection.test.ts` |

## 2. 本周期新发现并修复的**真实缺陷**（4 个）

| # | 缺陷 | 后果 | 修复 |
|---|---|---|---|
| 1 | COORD-05 未装配端口时仍返回 `submitted-to-user`/`resolved` | 静默成功 | R9 fail-closed + 回执落盘 |
| 2 | 授权存储 `loadFromDisk` 在读盘前置 `isLoaded` | 并发首读空表 ⇒ 交叉借阅偶发"授权不存在"、GUI 回执恒空 | R18 共享 load promise |
| 3 | 并发导入各建 store 实例 ⇒ 覆盖写丢副本回执 | 回执丢失 | R22 写路径单例 |
| 4 | 工具面 `readOutput` 两套参数契约互斥 ⇒ **任何写法都失败** | 模型永远读不到执行输出 | R27 独立工具面 parser |

## 3. 待决策 / 待外部（未关闭，且**未填绿**）

| 项 | 状态 | 需要什么 |
|---|---|---|
| W3 运行时接线 | 判定 + 注入计划已就绪，**未接热路径** | 产品决策：触发时机 + 预算上界 |
| COMM 地址探测接线 | 探测模块就绪；两次接线尝试因测试夹具与口径问题回滚 | 决策"已知地址"口径与主 Agent 是否登记 |
| P9 Linux 矩阵（Node 20/22） | 命令清单单一来源就绪 | **另一台 Linux 机器实际取证** |
| macOS 矩阵格 | 未开始 | 平台资源 |
| REMOTE-01 | 平台阻塞（排除项） | — |
| UI 侧项（TUI 面板/GUI 展示/人工验收） | 属 UI 仓 | 另一仓库 |

## 4. 质量与风险

- **门禁**：每轮 typecheck/lint 0、test:scripts 71/71、隐私/解耦零违规；全量 1055 files / 6630 tests（CI run 24–45 全 success）。
- **不稳定用例（如实）**：`history01-run-history-e2e` ① 在两次全量并行运行中失败、单跑/复跑通过（R18、R26）；
  **未改断言**。
- **网络**：GitHub git 端点间歇不可达（多次 push 重试），已按"本地门禁 + 恢复后补推"处理，从未跳过 CI 验证。

## 5. 建议的剩余工作（按价值排序）

1. COMM 接线（需决策口径；改造入口测试夹具）——预计 2–3 轮；
2. W3 接线（需决策触发时机/预算；缺省关闭可控）——预计 1–2 轮；
3. P9 外部取证回传后的核对与报告；
4. 收尾：本文件更新为 R60 终版 + 关闭清单。

## 附：2026-11-30「CI 连续红」复盘（R39–R41）

- **时间线**：run 48 红（feedback-client 计时）→ run 49/50/51 红（COMM 地址接线语义冲突）→ 回滚后 run 52 **绿**。
- **两类原因**：
  1. 测试用**固定 sleep** 在并行负载下不可靠（已改轮询，断言未改）；
  2. **语义变更型接线**（拒绝未知收件人）与既有产品/集成用例假设冲突，且 **Windows 本地跳过真实 fork 用例**。
- **教训**：
  - 推送前必须跑**全量**（R39 只跑了三项门禁就推送，红到 CI 才暴露）；
  - 涉及真实 fork/平台差异的改动，**必须以 Linux CI 结果为准**；
  - 语义型改动先要产品决策，不能靠"改夹具让它绿"。
- **当前状态**：main 绿（run 52，`cac0e72b`）；COMM 接线回滚，probe 模块保留待决策。

## v2 更新（2026-11-30，R45）：R31–R44 证据并入

### 新增已关闭项

| 轮次 | 交付 | 证据 |
|---|---|---|
| R39 | 测试稳定性：`feedback-client` 固定 sleep → **轮询** | `feedback-client.test.ts`（15 passed） |
| R42 | EXP 工作流折叠**四段公开验收**（候选/自验/复用/版本生命周期） | `exp01-workflow-fold-acceptance.test.ts`（`6ef05fb4`） |
| R43 | P9 **取证脚手架**（模板 + 缺节自检 + 生成器） | `linux-evidence-template.test.mjs`、`scaffold-linux-evidence.mjs`（`313ca381`） |
| R44 | `history01-run-history-e2e` 等待窗口加固（断言未改；被 timeout 守卫纠正 90s→80s） | `88181734` |

### 结论变化

- **EXP**：从"仅契约层"变为"契约 + **公开四段验收**"；仍缺 tarball 安装版与 UI（见 W7 评估 §2）。
- **P9**：从"命令清单"到"命令 + 打印器 + 证据模板"；**实际数字仍必须来自另一台 Linux 机器**。
- **COMM**：R37/R40 两次接线均因 Linux CI 红回滚 ⇒ 归入"**待产品决策**"，不是待实现。

### 重算三类清单

- 已关闭（本周期）：**17 项**（原 16 + R42/R43/R44 中可合并计 3 项、R39 稳定 1 项，去重后 17）。
- 待决策：**W3 触发时机/预算**、**COMM 已知地址口径**（两项）。
- 待外部：**P9 Linux×Node20/22 实测**、macOS 格、REMOTE-01。

### 风险

- 已知抖动用例：`history01-run-history-e2e`（已加固但**未长期观测**）；
- 网络对推送的影响仍在（本轮之前多轮积压过提交）。

## v3 更新（R48）：W7 tarball 关闭、台账去重

- **W7 EXP tarball 验收关闭**（本机平台）：真实 `npm pack` → 临时消费者安装 → 四段验证全 ok，
  证据 [EXP01_TARBALL_EVIDENCE_2026-11-30](EXP01_TARBALL_EVIDENCE_2026-11-30.md)。
- `NEXT60_WIRING_CLOSURE_PLAN.md` 附录 A 已**去重并刷新到 R47**（旧文档有 3 条重复 S7、S9 仍写"已接线"）；
  现为 14 行（S1–S14），每行标注证据与当前状态。
- 待决策/待外部清单不变：W3 运行时消费、COMM 地址口径、P9 外部矩阵、macOS。

## v4 更新（2026-12-01，R53）：R45–R52 证据并入

### 新增已关闭项

| 轮次 | 交付 | 证据 |
|---|---|---|
| R46 | EXP tarball 消费验证脚本（`--package-dir`，经 dist/public-sdk 四段） | `scripts/verify-exp-package.mjs`、`npm run verify:exp-package` |
| R47 | **真实 tarball 安装 + 四段验证通过**（43 packages 安装） | [EXP01_TARBALL_EVIDENCE](EXP01_TARBALL_EVIDENCE_2026-11-30.md) |
| R48 | NEXT60 台账去重（S1–S14）+ W7 tarball 关闭入账 | `NEXT60_WIRING_CLOSURE_PLAN.md` 附录 A |
| R49 | Linux 矩阵尝试：Node22 绿、Node20 异常（`fail 0` 但退出 1） | 本文件 §R49 与规格 §R49 |
| **R50** | **根因修复 + Linux×Node20/22 双格 CI 绿** | `scripts/run-script-tests.mjs`、[CI 证据](LINUX_MATRIX_CI_EVIDENCE_2026-12-01.md)（run 69/70） |
| R51 | CI 平台细节 + 覆盖率采集（Linux branches 83.44 缺口记录） | CI run 73/74 三 job 绿；同证据文件 §R51 |
| R52 | 覆盖率缺口逐文件可行性评估（不改产品 API） | [LINUX_COVERAGE_GAP_ASSESSMENT](LINUX_COVERAGE_GAP_ASSESSMENT_2026-12-01.md) |

### 清单重算（R53）

- **已关闭**：W1、W2、W4–W12 主链；W3 判定+计划+接缝；COMM 探测模块；P9 双格 CI；W7 EXP 四段 + tarball。
- **待决策**：W3 运行时消费（触发时机/预算）、COMM 地址口径（语义变更）。
- **待外部/排除**：macOS 格（排除）、REMOTE-01（平台阻塞）、Linux branches 85（可选 platform 注入，3–4 轮）。
- **已知缺口（如实）**：Linux branches 83.44 < 85；`history01` 并行抖动（已加固，未长期观测）；npm pack prepack 构建挂起（记录在 EXP 证据）。

### CI 拓扑（当前）

`.github/workflows/ci-linux.yml`：`gates (Node 20)`、`gates (Node 22)`、`coverage (Node 22, informational)` 三个作业。

## v5 更新（R55）：全量门禁复跑与数字固化

本地六项门禁（Windows，2026-12-01）：

| 门禁 | 命令 | 结果 |
|---|---|---|
| typecheck | `npm run typecheck` | 0 错误 |
| lint | `npm run lint` | 0 问题 |
| 全量测试 | `vitest run`（排除 4 个环境受限 exec helper 文件） | **1055 files passed / 2 skipped（1057）**，**6632 tests passed / 6 skipped（6638）** |
| 脚本测试 | `npm run test:scripts` | **74 pass / 0 fail** |
| 隐私 | `check-public-privacy.mjs` | `privacy-ok`（工作树与历史） |
| 解耦 | `check-decoupling-imports.mjs` | 零违规 |

对照历史：R42 时 1057 files / 6638 tests（含 4 个环境受限文件在全量中计为 fail? 否——数字变化来自 EXP 验收 +5 文件/用例与 4 个 helper 文件的排除口径）。
CI 侧：同一套命令在 `gates (Node 20)` 与 `gates (Node 22)` 双格执行（run 77 全绿）。

**注意（口径）**：本地排除的 4 个 `exec01-02-*` 文件需要真实沙箱 helper（Windows AppContainer / Linux bwrap）；
它们在 CI Linux 上由 runner 安装 bwrap 后执行、在 Windows 本地因缺 helper 被既有条件跳过/排除。
