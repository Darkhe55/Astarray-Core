# Linux 矩阵证据（CI 自证，2026-12-01）

## 结论

**Linux × Node 20 与 Node 22 双格已在 CI 上同时绿**（run 69，提交 `b1130f38`）。
这取代了"必须由另一台机器手工取证"的部分，剩余只需人工核对本文件。

## 运行信息

| 项 | 值 |
|---|---|
| Workflow | `ci-linux.yml`，job `gates (Node 20)` / `gates (Node 22)` |
| 运行 | [run 69](https://github.com/Darkhe55/Astarray-Core/actions/runs/69)（head `b1130f38`） |
| 结论 | Node 20 **success**、Node 22 **success** |
| runner | `ubuntu-latest`（GitHub 托管） |
| Node 20 实际版本 | **v20.20.2**（由失败注解中的 `node --version` 记录） |
| Node 22 实际版本 | setup-node 解析的 22.x（未在日志中打印；矩阵声明为 "22"） |

## 每格执行的步骤（与规格一致）

1. `npm ci`
2. `npm run build`
3. `npm run typecheck`
4. `npm run lint`
5. `npm test`（全量）
6. `npm run test:scripts`（**74 pass / 0 fail**，两格相同）
7. `npm run verify:privacy`
8. `npm run verify:decoupling-imports`

## 过程中发现的真实缺陷（已修）

`test:scripts` 原写法 `node --test "scripts/lib/*.test.mjs"` **只在 Node 21+ 支持 glob**；
改成目录参数 `node --test scripts/lib` 又**只在 Node 20 可用**（Node 22 把目录当测试文件 ⇒ `not ok`）。
最终修复：新增 `scripts/run-script-tests.mjs`，用 fs 列出文件后把**显式文件列表**交给 `node --test`，
在 Node 20.20.2 / 22.21.1 / 26 上均 74/74 通过（本地逐一验证）。

## 仍未覆盖

- 覆盖率四项数值（CI 未启用 coverage 阈值步骤；如需，应在单独 job 运行）；
- 发行版细节（`/etc/os-release` 未打印）；
- macOS 矩阵（按范围排除，需单独记录缺失原因）。

## R51 补充：覆盖率采集与 Linux 缺口（如实记录）

CI 增加 `coverage (Node 22)` 作业（informational）：

| 指标 | Linux 实测 | 阈值 | 判定 |
|---|---|---|---|
| lines | 90.63 | 85 | ✅ |
| functions | 91.39 | 85 | ✅ |
| statements | 91.03 | 85 | ✅ |
| **branches** | **83.44** | 85 | ❌ **缺口 1.56pp** |

**原因**：仓库含 Windows 专属分支（AppContainer helper、Windows 平台前置检查等），
在 Linux 上这些用例按既有 skip 条件跳过 ⇒ 对应分支未覆盖。**Windows 本地覆盖率达标**。

**处置**：该作业标注为 informational（只采集、不阻断），数值以 GitHub warning 注解发布；
**不修改阈值**、不加 `skip` 掩盖。若要让 Linux 覆盖达标，需要为平台分支补可跨平台单测——记为后续工作。

CI run 73：`gates (Node 20)`、`gates (Node 22)`、`coverage (Node 22)` **三项均 success**。

另：CI 现在会打印 `/etc/os-release`、`uname -a`、`node -v`、`npm -v`（平台细节可追溯）。
