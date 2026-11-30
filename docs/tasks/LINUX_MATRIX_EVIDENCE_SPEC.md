# Linux 版本矩阵证据：执行规格（交给另一台 Linux 机器的 Agent）

- 目的：为 `B6R10_FINAL_ACCEPTANCE`、`AR07_FINAL_ACCEPTANCE`、`RELEASE01` 的**跨平台矩阵**补上可复核的
  **Linux × Node 版本**一格证据（macOS 一格另行处理，不在此规格内）。
- 原则：**只取证，不改产品代码**；数字必须来自本机真实运行，失败就如实记录，不许改断言、不许"跳过即通过"。

## 0. 环境要求

| 项 | 要求 |
|---|---|
| 平台 | 原生 Linux（Ubuntu 22.04/24.04/26.04 x86_64）或 **WSL2**（须在 **Linux 文件系统**，例如 `/home/<user>/…`，**不要用 `/mnt/c`**） |
| Node | 至少两个版本：**Node 20.x**（`engines.node >= 20` 的最低基线）与 **Node 22.x**（当前 CI 基线）；有 Node 24.x 更好，算作"新版本" |
| git | 已安装，且能 `git clone` 本仓库 |
| 其它 | `bubblewrap`（apt 安装；Linux 沙箱后端输入） |
| 网络 | 能访问 npm registry 与 GitHub |

## 1. 执行步骤（每个 Node 版本各跑一遍）

```bash
git clone https://github.com/Darkhe55/Astarray-Core.git astarray-linux
# 也可以直接运行：node scripts/print-linux-matrix-commands.mjs （打印与本规格同源的命令清单）
cd astarray-linux
git rev-parse HEAD                      # 记录 SHA，必须写进报告
node -v && npm -v                       # 记录版本
uname -a                                # 记录内核/架构
cat /etc/os-release | head -3           # 记录发行版

npm ci                                  # 必须用 ci，按 lockfile 可复现
npm run build
npm run typecheck
npm run lint
npm test                                # 记录 "Test Files / Tests" 两行与 exit code
npm run test:coverage                   # 记录 lines/functions/statements/branches（阈值 85）
npm run test:scripts                    # 期望 pass 71 / fail 0（以 scripts/lib/linux-matrix-commands.mjs 为单一来源）
npm run verify:privacy
npm run verify:decoupling-imports
node scripts/verify-mutation-kills.mjs --check-anchors   # 期望 "313/313 条有效"

# 平台相关：安装 bubblewrap 后单独跑 Linux 后端用例
sudo apt-get update && sudo apt-get install -y bubblewrap
npx vitest run tests/core/integration/exec01-02-bubblewrap-backend.test.ts \
              tests/core/integration/exec01-03-preconditions-platform.test.ts
```

**判定口径（重要）**：

1. 以 **`Test Files ... failed` / `Tests ... failed` 计数**为准，同时记录 exit code；两者不一致时以计数为准并在报告里写明差异；
2. **跳过（skipped）必须列出并给原因**（例如 Windows-only 的 `sandbox-helper` 用例在 Linux 自动跳过）；
3. 失败项**逐条粘贴原始报错前 20 行**，不要归纳成"环境问题"了事；
4. 任何一处红，**不要**修改测试或产品代码来"变绿"——本任务只取证。

## 2. 期望结果（用来判断"是否正常"）

| 检查 | 期望 |
|---|---|
| `npm ci` | 0 |
| `build` / `typecheck` / `lint` | 0 / 0 / 0 |
| `npm test` | 失败数 **0**（当前本机基线：1035+ 文件 / 6500+ 用例，会随版本变化） |
| `test:coverage` | 四类均 **≥ 85**（阈值为 85） |
| `test:scripts` | pass 71 / fail 0（单一来源：`scripts/lib/linux-matrix-commands.mjs`） |
| `verify:privacy` / `verify:decoupling-imports` | 均 ok |
| `--check-anchors` | `313/313 条有效`（数量会随新增变异体变化，**有效数=总数**即可） |
| bubblewrap 用例 | Linux 上真实执行（不跳过）；`bwrap --version` 可用 |

若与期望不符：**如实记录**，并在报告末尾给出"疑似产品缺陷 / 疑似环境问题 / 未定位"三种归类之一。

## 3. 交付物

1. 报告文件：`docs/reports/LINUX_PLATFORM_EVIDENCE_<YYYY-MM-DD>.md`，结构参照仓库既有
   [`LINUX_PLATFORM_EVIDENCE_2026-10-10.md`](../reports/LINUX_PLATFORM_EVIDENCE_2026-10-10.md)：
   - §0 环境与方法（表格：发行版/内核/架构/Node/npm/仓库路径/安装方式/源提交 SHA）；
   - §1 逐项退出码与计数（按上面的命令顺序）；
   - §2 失败与跳过明细（逐条、原始报错）；
   - §3 覆盖率四类数字；
   - §4 结论（哪些卡点可据此关闭、哪些仍缺）；
2. 可选：把报告提交到分支 `evidence/linux-matrix-<date>` 并推送（不要动 `main`）；
3. 若发现**真实产品缺陷**：单独写 `docs/reports/LINUX_DEFECT_<date>.md`（现象/复现/最小用例/疑似根因/平台差异），
   **不要**顺手改产品代码。

## 4. 矩阵中要覆盖的两格

| 格 | 含义 | 本任务 |
|---|---|---|
| Linux × Node 20 | 最低支持基线 | 必做 |
| Linux × Node 22 | 当前 CI 基线 | 必做 |
| Linux × Node 24 | 新版本 LTS 上限 | 可选加分 |
| macOS × Node 20/22 | 另一平台 | **不在本任务**（缺机器，保持记录） |

## 5. 回填到任务卡的方式（供维护者）

拿到报告后，只更新以下位置并**保持"矩阵未通过"表述**（因为 macOS 仍缺）：

- `B6R10_FINAL_ACCEPTANCE.md`：在既有 2026-11-08 Linux 证据块后追加新证据链接与 Node 版本矩阵结果；
- `AR07_FINAL_ACCEPTANCE.md`：追加同平台复核说明；
- `docs/reports/LINUX_PLATFORM_EVIDENCE_<date>.md`：新报告本体。

**不得**因 Linux 补齐就把 `B6R10` 判为通过——跨平台矩阵要求 Windows + Linux + macOS 三格齐全。

> **R43 补充**：可用 `node scripts/scaffold-linux-evidence.mjs --date <YYYY-MM-DD> --sha <commit>` 生成空白证据报告
> （§0–§4 齐全，缺节会自检失败）。

## R49：Linux × Node 20/22 矩阵尝试（结果：Node22 绿，Node20 异常，已回滚）

**做了**：`ci-linux.yml` 临时改为 `matrix.node-version: ["20","22"]`，并在失败时用 `::error::`
把 `node --test` 日志关键行输出成注解（仓库无 Actions 日志读取权限）。

**结果**：

| 格 | 结果 | 说明 |
|---|---|---|
| Node 22 | **success** | 与既有单格一致（含 typecheck/lint/全量/脚本/隐私/解耦） |
| Node 20（runner 实测 v20.20.2） | **failure**：`Script tests` 步骤退出码 1，但注解显示 `# fail 0` | 同一命令在本地 Node 20.19.0（Windows）**74/74 通过** ⇒ 疑似 runner/Node 20.20.2 的 `node --test` 退出码异常（非用例失败） |

**处置**：矩阵已回滚为单 Node 22（避免长期红），异常**如实记录**，不把"本地绿"当作 Node20 证据。

**结论（P9 现状）**：Linux × Node 22 由 CI 持续证明；Linux × Node 20 **仍未取证**（等外部机器或排查 20.20.2 退出码问题）。
