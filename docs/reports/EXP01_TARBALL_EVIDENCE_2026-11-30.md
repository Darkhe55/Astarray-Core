# EXP-01 tarball 消费验证证据（2026-11-30，NEXT60 R47）

## 目的

卡内剩余项把"tarball 可复现受控探索"列为未做。本轮对**真实打包产物**跑 `scripts/verify-exp-package.mjs`
的四段验收（候选校验 / 拒绝自验 / 复用门禁 / 版本生命周期），证明安装包自身可消费折叠契约。

## 环境与方法

| 项 | 值 |
|---|---|
| 平台 | Windows 11（本机） |
| Node | v26.13.1（仓内工具链） |
| 步骤 | `npm pack --ignore-scripts`（跳过 prepack 构建，dist 已存在）→ 临时消费者 `npm install <tgz> --ignore-scripts` |
| 安装结果 | `added 43 packages in 7s`（含 commander/ink/react/zod 依赖） |
| 验证命令 | `node scripts/verify-exp-package.mjs --package-dir <tmp>/node_modules/astarray` |

> 注：`npm pack` 首次尝试（含 prepack 构建）**挂起超 9 分钟**被终止——已改用 `--ignore-scripts`；
> npm 默认缓存目录不可写，改用临时 `--cache`。两点都已记入本证据，避免后续复现踩坑。

## 输出（逐行）

```
ok [候选校验] 缺前置条件 => no-preconditions
ok [拒绝未授权候选] 登记拒绝 => candidate-not-accepted
ok [候选通过] accepted
ok [拒绝自验] 自验拒绝 => author-verified-own-work
ok [合法登记] registered v1
ok [复用门禁允许] allowed
ok [复用门禁拒绝参数不符] rejected => parameter-schema-mismatch
ok [停用拒绝] version-retired
ok [未登记拒绝] version-unknown

EXP tarball 消费验证通过（4 段全部符合预期）。
```

## 结论

- **W7 EXP 的 tarball 验收可关闭**（本机平台；Linux 平台由 P9 矩阵另行取证）；
- 覆盖范围：导出存在性（3 个函数）、四段判定行为、安装包内 dist 导入路径；
- 未覆盖：真实执行工作流（产品决策项）、UI（UI 仓）、跨平台安装（P9）。
