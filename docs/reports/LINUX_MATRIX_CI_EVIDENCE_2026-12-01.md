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
