# 三级/四级 Agent 沙箱执行与调试能力任务卡（2026-12-03）

状态：`pending`（2026-12-09 对账；原卡无状态行；按未开始/未验收跟踪）**

## 现状核对（2026-12-14，先审查再立项）

- 已存在：EXEC-01-02 沙箱后端（bubblewrap / low-integrity helper / sandbox-helper）、存档与输出扫描、`exec01-*` 测试。
- 未确认：L3/L4 Agent 在沙箱内**调试**（断点/日志/交互）是否有专用实现，需核对。
- 结论：`pending` 保留但**不得重复实现**；立项前先核对现有沙箱执行与调试能力。

## 背景

用户要求三级、四级 Agent 能执行脚本、命令等实际任务，支撑编码调试和后续多领域工作。

当前结论：**不能确保，默认不能执行。**

### 现状证据

- 三级 Agent 默认只读集合 7 个：
  `readFile`、`recallClosedContext`、`listDirectory`、`searchProjectText`、`gitReadonlyView`、`diagnosticClusters`、`taskSequenceStatus`。
- 四级 Agent 工具面来自 `allowedToolNamesSubset`，默认同样没有执行/写工具。
- `processExecution` 已注册，但：
  - 不在 Assist 默认集合；
  - 需要 `ProcessExecutionController` + 沙箱后端；
  - 无后端时返回 `processExecution 不可用：未装配沙箱执行后端`；
  - 设计上禁止降级到宿主执行。
- GUI 启动配置没有传 `sandboxExecutionBackend` / `isSandboxBackendAutoDetected`。
- 安装目录没有 `resources/app/native/sandbox-helper/sandbox-helper.exe`；只有源码树中存在 helper。
- GUI `maximumLoopIterations = 4`，真实调试迭代次数偏少。

## 目标

让三级/四级 Agent 在受控沙箱内真正完成：

- 运行 `node` / `python` / `ffmpeg` 等命令；
- 创建/修改脚本与临时文件；
- 读取 stdout/stderr、退出码；
- 失败后继续迭代；
- 取消长任务；
- 所有执行有权限门禁、审计、可复现；
- 无沙箱时 fail-closed，不退回宿主。

## 包体原则

- Core/UI 默认只携带**安全执行底座**（沙箱 helper、执行控制器），不携带语言运行时、媒体工具或领域工具包；
- `node` / `python` / `ffmpeg` 等只是示例；具体包名/版本由 Agent 按当前生态选择，属于**按需环境**，由 Agent 检测缺失后向用户申请安装；
- 安装位置在用户数据目录或项目本地，不写入安装包；
- 未获授权不得下载、安装或执行安装脚本。

## 非目标

- 不允许无沙箱宿主执行；
- 不允许三级/四级默认获得全量写权限；
- 不在本卡内实现媒体编辑算法（见多领域卡）；
- 不绕过权限询问/审批；
- 不把“命令执行”做成任意网络下载/安装。

## 切片

### B1 沙箱 helper 打包与路径解析——已完成 2026-12-03

- Windows：把 `sandbox-helper.exe` 纳入桌面安装包；
- 安装后路径必须能被 `resolveSandboxHelperExecutablePath` 找到；
- Linux：确认 bubblewrap 可用性检测；
- 启动自检：缺少 helper 时显式记录能力不可用，不崩溃；
- 验收：
  - 全新安装后 helper 存在；
  - 路径解析测试覆盖安装根/覆盖路径/缺失。

### B2 GUI 装配沙箱后端——已完成 2026-12-03

- 在 `start-gui-live` / 应用创建参数中显式传入：
  - `isSandboxBackendAutoDetected: true`
  - 或注入已构造的 `sandboxExecutionBackend`
- 禁止默认静默关闭；
- 启动时暴露：
  - 后端类型；
  - 是否强隔离；
  - 不可用原因；
- 验收：
  - GUI 自检显示 sandbox available；
  - 关闭/缺失 helper 时显示不可用原因；
  - `processExecution start` 不再返回 backend unsupported。

### B3 三级/四级执行工具授权——已完成 2026-12-03

- 为执行型任务建立明确的授权组合：
  ```text
  readFile
  listDirectory
  searchProjectText
  createProjectFile
  writeFileTemporary
  processExecution
  ```
- 三级：由上级 `allowedToolNames` 显式授予；
- 四级：通过 `allowedToolNamesSubset` 继承，且不超过上级边界；
- 不允许默认扩大到写/执行；
- 权限目录：
  - `process.execute-sandboxed` 走 ask/显式允许；
  - `project.create` / `project.modify` 按现有策略；
- 验收：
  - 未授权时工具不可见；
  - 授权后可见；
  - 权限拒绝有明确原因。

### B4 命令执行端到端（运行时按需）——弱档/强档均已完成 2026-12-03

- 支持：
  - 工作目录限定在项目/任务工作区；
  - 参数数组，不拼 shell 字符串；
  - 超时；
  - stdout/stderr 截断；
  - 退出码；
  - `status` / `readOutput` / `cancel`；
- 执行前先做运行时探测：
  - 已安装：直接执行；
  - 未安装：生成安装请求，不把运行时塞进安装包；
- 基础验收命令（不依赖领域工具包）：
  ```text
  cmd /c echo sandbox-ok
  ```
- 运行时验收：
  - 若检测到 Node/Python：运行版本命令与临时脚本；
  - 若未检测到：验证 Agent 能提出按需安装请求，且未授权前不下载。
- 验收：
  - 退出码/输出正确；
  - 非零退出码不被当成成功；
  - 超时可取消；
  - 工作区越界拒绝；
  - 缺运行时不会静默失败或偷偷安装。

### B5 调试循环——部分完成 2026-12-03

- 三级 Agent 能：
  1. 写/改脚本；
  2. 运行；
  3. 读 stderr；
  4. 修复；
  5. 重跑；
- 提高执行型任务的循环上限（不再固定 4）；
- 每轮工具调用可审计；
- 失败重试有上限，避免无限循环；
- 验收：故意制造语法错误，Agent 能修复并重跑成功。\n- 已将 GUI 工具循环上限从 4 提高到 12；弱档可执行；\n- 仍缺三级 Worker 的真实“写脚本→失败→修复→重跑”现场验收；\n- 已修正并验证连续两次执行：第一次 exit 1 失败，第二次 echo 成功（exitCode=0，stdout 正确）；\n- 仍缺“模型/三级 Worker 自发写脚本→失败→修复→重跑”的现场验收；\n- 已新增 Worker 工具循环测试：第一次工具失败后 Worker 继续第二轮并成功（2 次调用）；\n- 该测试是脚本驱动，不证明模型会自己修改脚本；真实模型闭环仍未验收；\n- 已实现 `runScriptDebugLoop`：执行→读失败→调用修复→重跑，最多 N 次；单测 2/2；\n- Worker 系统提示对有 `processExecution` 的任务注入“读 stderr、修复后重跑、不要一次失败就放弃”；单测 2/2；\n- 真实模型是否遵守该提示仍未现场验收；\n- 已新增 Worker × 强档 AppContainer 集成测试：Worker 调用 `processExecution`，强档真实执行 `echo worker-strong-ok`，状态 succeeded 且 stdout 正确；\n- 已新增完整运行时策略链测试：`createApplicationRuntime` + devolve + 强档后端 + Worker，真实执行 `echo policy-strong-ok`，结果回填且无 permission-ask-pending。

### B6 权限询问与审计 UI——命令说明/审计已完成 2026-12-03

- `processExecution start` 触发权限询问时，GUI 展示：
  - 命令；
  - 工作目录；
  - 风险；
  - 超时；
- 批准/拒绝后结果进入运行历史；
- 拒绝不静默；
- 审计字段：
  - agentInstanceId；
  - mission/task；
  - 命令摘要；
  - 退出码；
  - 时间；
- 验收：拒绝路径、批准路径、超时路径。

### B7 失败模式与安全边界——核心矩阵已测 2026-12-03

必须测试：

- helper 缺失；
- helper 崩溃；
- 沙箱创建失败；
- 工作区不存在；
- 路径越界；
- 命令不存在；
- 输出过大；\n\n已测：无后端拒绝、安装计划过期拒绝、安装目录越界拒绝、超时终止、未批准环境拒绝；单测 2/2。
- 取消；
- 进程残留；
- 网络/文件边界（按沙箱能力）。

要求：

- 一律 fail-closed；
- 错误信息可操作；
- 不把宿主路径/密钥写入日志。

### B8 安装版验收矩阵——体积门禁已接入 2026-12-03

| 场景 | 期望 |
| --- | --- |
| 三级默认 | 只读，不能执行 |
| 三级显式授权 + 批准 | 可运行 node/python |
| 四级继承授权 | 可运行且不越界 |
| 未授权 | 工具不可见 |
| helper 缺失 | 明确不可用，不宿主执行 |\n| 运行时缺失 | 生成安装请求，不静默下载 |
| 超时/取消 | 状态正确，无残留 |
| GUI 展开 | 可见命令、输出、退出码 |

## 完成标准

- 安装包携带沙箱 helper；
- GUI 真正装配后端；
- 三级/四级可在授权后执行脚本/命令；
- 权限、审计、取消、超时可用；
- 无后端时 fail-closed；
- 至少一条真实“写脚本 → 运行 → 修错 → 重跑”验收通过；\n- 安装包不因语言/媒体运行时膨胀；
- 文档说明如何授权、如何排障。

## 风险

| 风险 | 处理 |
| --- | --- |
| 沙箱弱隔离被误用 | 默认禁止弱档；必须显式开启 |
| helper 未打包 | 构建期检查 + 启动自检 |
| 权限过宽 | 显式授权 + ask；默认只读 |
| 输出炸上下文 | 截断 + 分页读取 |\n| 安装包膨胀 | 领域运行时/工具包全部按需安装 |
| 进程残留 | 取消 + 生命周期回收 + 测试 |
| 跨平台差异 | Windows 优先验收；Linux 单独矩阵 |

## 依赖

- `EXEC01_CONTROLLED_EXECUTION_AND_CAPABILITY_CLOSURE.md`（执行控制器既有设计）；
- 主 Agent 工具链卡（已完成，提供层级/档案）；
- 多领域卡（依赖本卡提供执行底座）。
