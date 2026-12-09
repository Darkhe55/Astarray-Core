# 任务卡状态修订与归档（2026-12-09）

> 目的：按任务现状修订卡面状态，并把**明确关闭**的卡归档。原则：**不猜状态、不改写历史结论**；
> 只归档 done / superseded。

## 一、动作汇总

| 动作 | 数量 | 说明 |
|---|---|---|
| 归档（`docs/tasks/archive/`） | **6** | COMM-01 父卡（done）、2026-09-16 增量设计（done）、BATCH6（superseded）、WB00（superseded）、B6R-11（自述历史卡）、GUI-MVP（由 GUI-01-R 接管） |
| 状态规范化（`other` → 规范桶） | **12** | 依据卡内既有叙述（例：EXEC01「主体已交付 6 项」→ implemented-unverified；E2E01「pending，fixture 已通过」→ in_progress） |
| 补状态行（原本 `missing`） | **8** | 3 张按卡内叙述归类；5 张 2026-12-02/03 新卡按 **pending** 补记（“原卡无状态行，按未开始/未验收跟踪”） |
| 新增 `pending` 状态桶 | 1 | 生成器此前把 `pending` 归入 `other`（不可见）；现独立成桶 + 2 条解析反例 |

## 二、修订后的卡数（68 张，已归档剔除）

| 桶 | 数量 |
|---|---|
| implemented-unverified | 22 |
| in_progress | 17 |
| pending | 5 |
| other | 4（B6R10 验收记录、2 个索引、1 个实施地图 —— 非任务卡） |
| missing | 20（计划/规格/交接/审计文档；**已无 TASK_CARD 文件**） |
| done / superseded / blocked | 0（已归档） |

## 三、判定依据（可复核）

- `docs/reports/TASK_CARD_STATUS_SNAPSHOT_2026-11-30.md`（68 张，生成器实测）
- `docs/tasks/archive/README.md`（逐卡关闭依据）
- 各卡卡头 `状态：` 行（修订统一带 **2026-12-09 对账** 标记，原状态保留在同一行括号内）

## 四、明确未做（不做主张）

1. `implemented-unverified` 的 22 张**没有**改成 done —— 人工验收/平台证据仍缺；
2. `missing` 的 20 份**不是任务卡**（多为 PLAN/SPEC/HANDOFF/AUDIT），不补状态，避免制造“已跟踪”假象；
3. `COORD02/03/04`、`TASKBRIEF01` 等**内容像卡但无状态行**的文件保持原样，待读到具体验收证据再补；
4. `B6R10_FINAL_ACCEPTANCE`（「未通过（保持）」）没有改桶 —— 需要用户/验收方决定是重开还是归档；
5. 历史文档（ADR / report / handoff）中指向归档卡旧路径的文字**未追改**（归档 README 已说明口径）。

## 五、门禁

- `lint` 修复 5 条既有错误（无用赋值/未使用变量/无用表达式；仅删初始化与死表达式，**行为不变**）；
- `typecheck` 0；`test:scripts` 74/74；隐私/解耦 ok；全量测试与双格 CI 见提交记录。

## 六、本地门禁口径（如实记录）

- 本机**不具备**真实环境验收条件（Windows `%TEMP%\Low` 的低完整性/AppContainer 配置、ffmpeg 等工具链）：
  `audio/browser/office/research-education/video/visual-art-domain-acceptance`、`strong-sandbox-execution`、
  `worker-strong-execution` 共 **8 个 win32 真实环境验收文件**在本机失败（EPERM mkdir / 5000ms 超时），
  连同既有的 4 个 `exec01-02-*` 环境受限文件，本地全量排除 **12 个文件**后为
  **1113 files / 6846 tests 全过**。
- 这 12 个文件在 Linux CI 上按 `skipIf(platform !== "win32")` **整文件跳过**，不影响双格 CI；
  本地未通过**不代表**产品回归（本轮只改文档、生成器与 5 处 lint 清理，均不触及这些路径）。
- 待有条件的机器上用真实环境复跑并记录。
