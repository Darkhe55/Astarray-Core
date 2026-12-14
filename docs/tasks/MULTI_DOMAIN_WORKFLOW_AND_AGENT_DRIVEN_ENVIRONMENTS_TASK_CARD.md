# 多领域工作流与 Agent 自主环境决策任务卡（2026-12-03）

状态：`pending`（2026-12-09 对账；原卡无状态行；按未开始/未验收跟踪）**

## 现状核对（2026-12-14，先审查再立项）

- 已存在：`EnvironmentProposalStore` + 环境提案（C2，2026-12-03）⇒ **Agent 自主环境决策基础已存在**。
- 未确认：多领域工作流配方/工具包（美术/视频/音频/科研等）是否有对应注册，需核对 `toolkit` 与工作流引擎。
- 结论：`pending` 保留但**不得重复实现**；立项前先核对已有工作流/工具包能力。

## 背景

用户要求工作流覆盖编码、美术设计、视觉传达、视频剪辑、音频处理、科学计算与研究、教育学习等主流工作。

同时明确约束：

1. 工具包/环境不默认打包进 Core/UI，避免安装包臃肿；
2. 版本、包名、生态会变化，软件**不能硬编码推荐某个包或某个版本**；
3. 由 Agent 结合当前时代的主流方案、实际环境和任务需求自行判断；
4. 本软件**不负责包体版本校验或推荐**；
5. 安装必须经过用户询问/授权；
6. 软件只负责通用的执行、权限、审计、回滚和安全边界。

## 核心原则

```text
软件不推荐包，不维护“正确版本”。
软件只提供：能力请求、安装执行、权限、沙箱、审计、回滚、探测记录。
Agent 负责：调研当前生态、选择方案、说明版本/风险、生成安装计划。
用户负责：批准或拒绝。
```

### 软件明确不负责

- 不推荐“应该用 ffmpeg 7.x 还是 8.x”；
- 不保证某个包仍叫这个名字；
- 不保证版本与当前系统/模型兼容；
- 不判断“最新版是否更好”；
- 不维护领域包白名单/版本目录；
- 不自动升级；
- 不把 Agent 的选择包装成“官方推荐”。

### 软件仍然负责

- 安装命令必须在沙箱/受控执行中运行；
- 安装前必须展示 Agent 的提案并获得批准；
- 下载来源、大小、license、风险必须可见；
- 有签名/hash 时做完整性校验；
- 安装失败可回滚；
- 记录“谁在何时装了什么、为什么”；
- 未授权不得安装、不得联网、不得执行安装脚本；
- 安装后做**能力探测**，只记录结果，不评价版本优劣。

## 核心数据

### 1. CapabilityRequest（Agent 发起）

不要写死包名：

```json
{
  "capability": "media.video.transcode",
  "task": "把 mov 转成 mp4 并生成封面",
  "constraints": {
    "platform": "win32-x64",
    "offlineAllowed": false,
    "maxDownloadBytes": 300000000
  }
}
```

### 2. EnvironmentProposal（Agent 生成，供用户批准）

```json
{
  "proposalIdentifier": "env-proposal-...",
  "capability": "media.video.transcode",
  "options": [
    {
      "optionId": "option-a",
      "summary": "使用当前主流的 ffmpeg 发行版",
      "whyNow": "当前生态中的通用做法，支持硬件加速",
      "packageManager": "winget",
      "commands": ["winget install ..."],
      "versionPolicy": "exact",
      "requestedVersion": "agent-selected",
      "sourceUrls": ["https://..."],
      "license": "LGPL",
      "downloadBytes": 0,
      "risks": ["需要网络", "可能要求管理员权限"],
      "rollback": "winget uninstall ..."
    }
  ],
  "recommendedOptionId": "option-a",
  "isAppRecommendation": false,
  "disclaimer": "由 Agent 基于当前信息提出，软件未验证版本适用性。"
}
```

关键字段：

- `isAppRecommendation` 恒 `false`；
- `sourceUrls` 必须来自 Agent 的调研；
- 版本是 Agent 的选择，不是软件目录；
- 软件只校验结构完整性，不校验“这个版本是否最好”。

### 3. InstallationPlan（用户批准后）

```json
{
  "planIdentifier": "install-plan-...",
  "proposalIdentifier": "...",
  "approvedByUserAtIso": "...",
  "installRoot": "project/.astarray/envs/...",
  "commands": [],
  "networkEndpoints": [],
  "permissions": ["environment.install", "network.write"],
  "expiresAtIso": "..."
}
```

### 4. InstalledCapabilityRecord（安装后探测）

```json
{
  "capability": "media.video.transcode",
  "agentDeclaredPackage": "agent 填写的包名/版本",
  "probeCommand": "agent 选择的能力探测命令",
  "probeExitCode": 0,
  "probeOutputSummary": "...",
  "installedAtIso": "...",
  "sourceProposalIdentifier": "...",
  "appVersionAssessment": "not-performed"
}
```

`appVersionAssessment` 恒为 `not-performed`，明确软件没有做版本评价。

## 切片

### C0 包体边界与构建门禁

- Core/UI 默认只含执行底座、权限、审计、安装器；
- 不含领域运行时、模型权重、媒体二进制；
- 构建期体积白名单；
- 基线见 `AGENT_WORKFLOW_BASELINE_2026-12-03.md`。

### C1 能力抽象（不绑定包名）——契约已实现 2026-12-03

- 建立能力 ID（如 `media.video.transcode`），不是包 ID；
- 能力只描述“要做什么”；
- 允许同一能力由不同包/版本/命令实现；
- 不维护“官方实现列表”。

验收：

- 新增领域不需要改 Core 工具列表；
- 能力请求中不出现硬编码包名。\n- 已实现 `agent-environment-contract.ts`：Agent 提案、安装计划、探测记录；软件不推荐、不评价版本；单测 3/3。

### C2 Agent 调研与提案——工具已实现 2026-12-03

- Agent 使用可用的网络/浏览器/只读资料能力调研当前方案；
- 生成多个候选，记录：
  - 当前生态理由；
  - 来源 URL；
  - 版本/名称变化风险；
  - license/大小；
  - 平台限制；
- 不把旧知识当“当前事实”；
- 无法联网时明确说明，不能伪造“最新”。

验收：

- 提案包含来源和不确定性；
- 不同时间/环境可给出不同方案；
- 软件不注入默认版本。

### C3 用户批准与 UI——已完成 2026-12-03

- UI 展示 Agent 提案：
  - 包名/版本由 Agent 填写；
  - 标注“软件未验证版本适用性”；
  - 下载大小/来源/license/风险；
  - 安装位置；
  - 回滚方式；
- 用户可批准/拒绝/选择其他候选；
- 批准绑定一次性 plan；
- 不允许“永久静默批准所有安装”。\n- 已实现设置页“环境安装提案”面板：展示 Agent 选择的版本/来源/license/风险，批准生成计划、拒绝不安装；源测试 1/1。

### C4 通用安装执行器——核心已实现 2026-12-03

- 不由 Core 维护领域安装脚本；
- 执行 Agent 生成的命令；
- 命令在沙箱中运行；
- 受控网络；
- 安装根限定在用户数据/项目目录；
- 不修改系统 PATH；
- 超时/取消/输出截断；
- 记录完整命令（敏感参数脱敏）。

验收：

- 任意包管理器命令都走同一执行器；
- 不识别“这是 ffmpeg 还是别的”；
- 未批准命令拒绝执行。

### C5 安装后能力探测——核心已实现 2026-12-03

- Agent 提供探测命令；
- 软件执行并记录：
  - 退出码；
  - 输出摘要；
  - 时间；
- 软件**不判断版本是否合适**；
- 探测失败时任务不能声称成功；
- 探测通过也只代表“该命令可用”，不代表质量/兼容性保证。\n- 已实现 `CapabilityProbeStore` 与 facade `probeInstalledEnvironment`：执行 Agent 提供的探测命令，记录退出码/输出，`appVersionAssessment=not-performed`；单测 1/1；\n- GUI 已增加探测命令/包声明输入与“执行探测”，显示退出码并提示软件未做版本评价。

### C6 动态使用与适配——核心编排已实现 2026-12-03

- 安装后的工具通过通用 `processExecution` 使用；
- 领域专用封装由 Agent 在项目内生成脚本/配置，不进入 Core；
- Core 不新增“ffmpeg 工具”“Photoshop 工具”等硬编码工具；
- 任务结束后可清理环境；
- 项目可锁定本次使用的命令/版本，便于复现。\n- 已实现 `InstalledEnvironmentCommandRunner`：只允许已批准安装目录内运行 Agent 命令，记录退出码/输出/审计；单测 2/2；\n- 已作为 Worker 工具 `runInstalledEnvironmentCommand` 暴露：只允许 approved 环境，走安装目录 runner；工具单测 2/2。

### C7 安全、完整性与责任边界

- 有签名/hash 时校验；
- 没有签名/hash 时显式提示风险，由用户决定；
- 软件不验证“版本是否最新/兼容”；
- 安装脚本默认不执行；确需执行时单独展示并批准；
- 来源 URL 只允许用户可见/批准的端点；
- 审计：
  - 能力请求；
  - 提案来源；
  - 用户批准；
  - 执行命令；
  - 探测结果；
  - 卸载/回滚。

### C8 领域验收矩阵

每个领域至少一条真实任务，但**包由 Agent 现场选择**：

| 领域 | 能力验收 |
| --- | --- |
| 编码 | 运行测试/调试 |
| 美术设计 | 图像转换/合成 |
| 视觉传达 | 海报/截图/PDF |
| 视频 | 裁剪/转码/封面 |
| 音频 | 提取/转码/波形 |
| 科学计算 | 计算/绘图 |
| 教育学习 | 讲义/练习/答案 |
| Office | docx/xlsx/pptx |
| 浏览器 | 页面读取/截图 |

验收只验证：

- 任务结果可用；
- 安装经过批准；
- 可回滚；
- 软件未推荐版本；
- 安装包未膨胀。

不验证：

- 包是否“最好”；
- 版本是否“最新”；
- 生态名称是否永久有效。

### C9 降级与失败

- 无法联网：说明无法调研，给离线候选或让用户提供安装包；
- 安装失败：回滚，不留下半状态；
- 探测失败：任务失败，不伪造；
- 用户拒绝：停止，不偷偷换方案；
- 包名变更/下载 404：Agent 重新调研，软件不维护旧名映射。

## 完成标准

- Core/UI 不默认携带领域运行时；
- 软件没有领域包推荐表/版本表；
- Agent 能提出带来源的安装提案；
- 用户批准后才安装；
- 安装器通用、沙箱执行、可回滚；
- 安装后探测记录，软件标注“未做版本评价”；
- 至少 9 个领域各一条真实验收；
- 安装包体积不因领域能力显著增长；
- 文档明确“软件不负责版本校验/推荐”。

## 风险

| 风险 | 处理 |
| --- | --- |
| Agent 推荐过时包 | 要求来源、时间、风险；允许用户拒绝 |
| 供应链攻击 | 沙箱、来源可见、hash/签名（如有）、最小权限 |
| 安装包膨胀 | 构建期体积门禁 |
| 版本冲突 | 项目/任务隔离；锁文件；不自动升级 |
| 名称变更 | 不维护硬编码映射；失败后重新调研 |
| 软件被误解为背书 | UI 明确“Agent 提议，软件未验证” |

## 依赖

- 沙箱执行卡（通用执行器）；
- 主 Agent 总览/呈现卡（产物与呈现）；
- 权限目录（新增 `environment.install` 等能力，需单独评审）。
