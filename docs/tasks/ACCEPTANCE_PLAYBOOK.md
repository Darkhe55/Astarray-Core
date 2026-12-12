# 任务卡验收手册（2026-12-12）

> 目的：给出一套**可重复、可留证**的验收流程；并明确当任务卡描述与当前代码不一致
> （功能被后续卡取代、改名、迁移甚至删除）时该怎么处理。
>
> 原则：**以代码现状为准，不以旧卡描述为准**；没运行验证的内容一律写"未验证"，不填绿。

## 一、验收原则与证据分级

| 级别 | 证据 | 能证明什么 |
|---|---|---|
| L1 静态 | grep 符号/路由/命令存在；ADR/提交记录 | 只证明"有代码"，不证明可用 |
| L2 反例测试 | `vitest run <file>`、`npm run check` | 证明判定逻辑按反例工作 |
| L3 真实运行 | `node dist/cli.js <cmd>`、`verify:*` 脚本、真实 Provider 请求 | 证明产品入口真的能走通 |
| L4 人工体验 | GUI/TUI 人工走查（步骤见走查脚本） | 证明非技术用户可用 |

**结论规则**：
- 只有 L2 及以下证据 → 卡状态最多 `implemented-unverified`，**不得写 done**；
- 需要 L3/L4 的卡（E2E-01、GUI-01-R、AR-07 等）没有对应证据 → 保持未完成；
- 失败、阻塞、缺环境都要写具体条件（哪个命令、什么错误、缺什么平台）。

## 二、统一流程（每张卡三步）

### 步骤 1：现状对账（先确认"这个功能还在不在"）

1. 生成状态快照（只读，不改卡）：
   ```bash
   node scripts/report-task-card-status.mjs
   # 输出 docs/reports/TASK_CARD_STATUS_SNAPSHOT_<日期>.md（含 missing 卡清单）
   ```
2. 打开卡，提取它声称的**入口**（类/函数/路由/CLI 命令/GUI 面板）。
3. 用现状核对（任选）：
   ```bash
   # 符号是否仍存在
   grep -rn "符号名" packages/core/src packages/tui/src
   # 提交历史里最后一次提到它（判断是否改名/迁移/删除）
   git log --oneline -S "符号名" -- packages
   # 标记删除/取代的提交
   git log --oneline --grep="supersede\|取代\|remove\|删除" -i -20
   ```
4. 在对账表里写结论：`存在` / `已改名（新名：…）` / `已迁移（新位置：…）` /
   `已被取代（取代者：卡/ADR/提交）` / `已删除（删除提交：…）`。

### 步骤 2：按卡类型执行验收

| 卡类型 | 验收命令/方法 | 期望 |
|---|---|---|
| 核心契约/编排 | `npm run check`（含 typecheck/lint/build/test）或定向 `npx vitest run tests/core/...` | 全绿；失败即未通过 |
| CLI/TUI 命令 | `ASTARRAY_DATA_DIR=<临时目录> node dist/cli.js <命令> --json` | 退出码 0、JSON 结构符合卡内字段 |
| 安全/隐私 | `npm run verify:privacy`、`npm run verify:security-coverage` | 通过；覆盖率按卡内阈值 |
| 端到端 | `npm run verify:e2e01`、`verify:provider-tool-protocol`、`verify:provider-live-request` | 脚本退出码 0 |
| GUI | 启动桌面应用（或现有 `dsh web`），按人工走查脚本步骤操作 | 每步符合期望；记录截图/文本 |
| 平台证据 | `node scripts/print-linux-matrix-commands.mjs`、`scaffold-linux-evidence.mjs` | 对应平台矩阵通过 |
| 包/安装 | `npm run verify:tarball-install`、`verify:sdk-consumer` | 通过 |

人工走查脚本：`node scripts/internal-user-test-walkthrough.mjs`（12 步，全部用临时目录，不联网、不写仓库）。

### 步骤 3：留证与裁决（写回卡内，不只在会话里说）

在卡内新增"验收记录"一节：

```markdown
## 验收记录（YYYY-MM-DD）
- 现状对账：功能存在/已改名/已被取代/已删除（证据：符号/提交）
- 证据：<命令> → <输出摘要/退出码>
- 结论：done / implemented-unverified / blocked / superseded
- 未完成/阻塞：<具体条件>
```

状态词规则：
- `done`：L3/L4 证据齐全且符合期望；
- `implemented-unverified`：有实现与 L1/L2 证据，缺 L3/L4；
- `blocked`：外部条件阻断（写清缺什么：平台/凭据/人工）；
- `superseded`：功能已被后续卡/ADR 取代（写取代者）；
- `deleted`：功能已从代码移除（写删除提交），不验收。

## 三、卡过时/功能被删除时的处理（重要）

**不要照旧卡描述验收已不存在的功能。** 按以下顺序处理：

1. **已被后续卡取代**：把旧卡状态改为 `superseded`，写取代者（如 "由 `CENTRAL_TASK_LOOP_CLOSURE...` 取代，见 ADR-0209"），并在索引 `docs/tasks/README.md` 标注；
2. **功能改名/迁移**：更新卡内路径与入口，再按新位置验收；
3. **功能已删除**：状态改 `deleted`，写删除提交（`git log -S` 找到），不要求验收；
4. **卡内混合**：部分子项被取代、部分仍在 ⇒ 在卡内逐子项标注，整卡状态取"最低"未闭合项；
5. 每轮验收前先重跑 `report-task-card-status.mjs` 生成新快照（missing 的 20 张卡应优先补状态行）。

## 四、代表性卡的验收步骤（示例）

| 卡 | 现状核对 | 验收动作 | 期望 |
|---|---|---|---|
| `E2E01_STANDALONE_WORKFLOW...` | `verify:e2e01` 脚本仍在 | `npm run verify:e2e01` + 人工走查脚本 | fixture 通过；人工体验结论 + Linux/macOS 证据齐全才 done |
| `GUI01_R_PRODUCT_WORKBENCH` | GUI 路由/面板存在（grep `/settings`） | 启动桌面 → 任务卡面板逐项走查 | 安装包打开 → 面板可见 → 操作符合期望 |
| `COORD03_CONTEXT_PACK...` | `context-prompt-assembler` + 回访工具存在 | `vitest run` 定向测试 + 一次真实回访 | 节点回访注入带来源 revision |
| `RESUME02_EXPERIMENTAL...` | `continuation-request` 等存在 | `verify:e2e01` 相关 + CLI 只读路径 | 判定/回执正确；dispatch 未接线要如实标注 |
| `RELEASE01_EGRESS_AND...` | 出口扫描默认 block | `verify:security-coverage` + 一次出口请求 | 默认阻断生效；03 平台阻塞（B3 Windows）写清 |
| `REMOTE01...` | 无生产消费者 | `git log -S "remote"` 确认未接线 | 保持 `blocked`，不验收 |
| `ALIGN00...` | 子卡 01–04 状态 | 逐子卡跑定向测试 | 未验证子项保持 implemented-unverified |
| `SEC02_LOCAL_SCAN_COVERAGE` | 21/22 覆盖 | `verify:security-coverage` | 覆盖数对得上；完整流扫描未做如实标注 |

## 五、验收追踪表模板

| 卡 | 验收点 | 现状核对 | 方法 | 证据（命令/退出码/摘要） | 结论 | 日期 |
|---|---|---|---|---|---|---|
| 例：E2E-01 | 独立工作流 | 存在 | `npm run verify:e2e01` | 退出码 0 | implemented-unverified（缺人工） | 2026-12-12 |

## 六、推荐执行顺序

1. 先补 20 张 `missing` 卡的状态行（`report-task-card-status.mjs` 已列出）；
2. 再验收 23 张 `implemented-unverified`（多为缺 L3/L4，按上表逐张取证）；
3. 最后处理 17 张 `in_progress` 的尾部子项（EVENT-01、DOCVIEW/CONFIGCHAT/WORKWINDOW、RELIABILITY-01、完整流扫描）；
4. 平台阻塞项（REMOTE01、B3 Windows、macOS 证据）单独挂起，不阻塞其他卡。
