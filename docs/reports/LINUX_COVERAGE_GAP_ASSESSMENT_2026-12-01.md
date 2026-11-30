# Linux 覆盖率缺口可行性评估（2026-12-01，NEXT60 R52）

## 缺口

Linux `branches 83.44% < 85`（CI run 73/74 采集；lines/functions/statements 均达标）。
Windows 本地达标 ⇒ 差异来自**平台分支**在 Linux 不执行。

## 涉及文件与判定

| 位置 | 平台分支性质 | 可否跨平台单测 |
|---|---|---|
| `tests/core/integration/exec01-02-*`（7 个文件） | 真实沙箱 helper（Windows AppContainer / Linux bwrap）验收 | **否**：需要真实平台能力；Linux 侧已有 bwrap 用例（runner 安装 bwrap） |
| `packages/core/src/execution/sandbox-*` 平台前置检查 | 读 `process.platform` 直接分支 | **部分可**：把平台值/可执行探测作为注入参数即可测两侧 |
| `tool-package-zip-installer`（win32 解压差异） | 直接读 `process.platform` | **部分可**：同上，注入 platform |
| `user-data-paths`（win32 路径规则） | 直接读 `process.platform` | **部分可**：注入 platform + 环境变量映射 |
| `protected-storage-failclosed`（win32 路径） | 直接读 `process.platform` | **部分可**：注入 platform |

## 结论与建议

1. **不建议**为覆盖率改产品 API 只为测试（会引入为测试服务的抽象，属于反向耦合）；
2. 若确要做，最小侵入方案是给这些模块加**可选** `platform?: NodeJS.Platform` 参数（默认 `process.platform`），
   然后对每个分支各加一条反例——预计 3–4 轮，收益为 Linux branches 回到 85+；
3. **本轮不改**：记录为"可选后续项"，优先级低于 P10 收尾与决策项（W3/COMM）。

## 现状口径

- Linux 覆盖率作业 **informational**（只采集与发布数值），不阻断；
- 阈值未改、未加 skip；
- 本文件即为"缺口已评估"的证据，避免下一窗口重复研究。
