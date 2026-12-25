# Astarray 使用手册（Core 仓统一手册）

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本手册是 `Astarray-Core` 的统一使用手册，按 [Diátaxis](https://diataxis.fr/) 四象限组织，以中文叙述、保留英文技术术语（如 `AgentTaskLoop`、`PolicyWrapper`、`deliveryMode`、`capabilityId`）。仓库现有分散文档（如 `docs/architecture.md`、`docs/DEVELOPER_GUIDE.md`、`docs/RUNTIME_FLOW_OVERVIEW.md`、`docs/AGENT_COMMUNICATION_OVERVIEW.md` 等）多为某一历史阶段的快照，部分结论已与代码不一致。**本手册中的功能描述、命令参数、退出码、能力项与错误码均逐条以源码、`package.json`、实测 `--help` 或实测 CLI 运行为准**；与旧文档冲突之处以代码为准，完整分歧清单见 [旧文档与代码矛盾点清单](explanation/legacy-docs-contradictions.md)。

## 1. 四象限导航

### Tutorials（教程）——带我完成一次

| 页面 | 适用读者与产出 |
|---|---|
| [快速上手：安装、配置模型到第一个 Agent 任务与运行历史](tutorials/quickstart.md) | 第一次接触 Astarray 的用户；从源码构建、隔离状态目录、配置凭据/Provider、跑通 mock 与真实运行时任务，到查看运行历史与摘要 |

### How-to（操作指南）——帮我完成具体任务

| 页面 | 解决的具体问题 |
|---|---|
| [配置权限组与处理审批](how-to/permissions-and-approvals.md) | 创建/切换/导出权限组、三态能力配置、会话临时提升、处理 `allow-once` 审批与安装开关、文件夹授权 |
| [使用感知源（Sense Source）](how-to/sense-sources.md) | 宿主注册 command / file-watch / http-poll 源；Agent 使用 `sense_subscribe` 等四件套；`deliveryMode` × `conditionMode` 与条件 DSL |
| [查看、导出记忆与项目历史](how-to/export-memory-and-history.md) | 查看 `history`/`summary`、导出权限配置与会话权限、导出诊断证据包、本地保全与恢复、只读备份个体存档与注意点 |
| [CLI 常用操作](how-to/cli-daily-operations.md) | 日常查询、取消与恢复 mission、断点续接、上下文预算与回访、直投与看板、指令窗口与运行中指导、诊断与沙箱自检 |
| [切换内核（运行时 / Provider / 模式）](how-to/switch-kernel.md) | 切换 mock/provider 运行时、`openai-compatible`/`anthropic-messages`/`gemini-interactions` 协议、多账户模型绑定与回退策略、运行中模式切换 |

### Reference（参考手册）——给我准确的规格与表格

| 页面 | 内容 |
|---|---|
| [CLI 命令与参数](reference/cli.md) | 全部 45 个顶层命令与各级子命令/选项（真实 `--help` 全量）、退出码、易混淆命令路径对照、全部 58 个 `package.json` scripts |
| [环境变量](reference/environment-variables.md) | 数据/状态目录、API Key、MCP、原始请求记录、调试与测试环境变量（区分主进程读取与子进程内部变量） |
| [SDK API 面](reference/sdk-api.md) | `package.json` 包入口、`AstarrayApplicationFacade.create` 选项、`PublicProviderConfiguration`、按域分组的核心门面方法、ProviderRuntimeRegistry、事件与生命周期 |
| [错误码表](reference/error-codes.md) | 全部 158 个 `DomainErrorCode`、28 个非 Domain 字面工具错误码、`PublicApplicationError` / `ProviderConfigurationError` / `RuntimeSelectionError` / `AgentHierarchyViolationError` 码表（触发条件 + 处理建议） |
| [权限能力目录 v3](reference/permission-capabilities.md) | 全部 54 项 capability、三态默认值、Ponder 白名单规则、`processExecution` 逐 action 映射、`toolDecisions` 上限规则 |
| [配置与状态文件 Schema](reference/config-and-state-schema.md) | 默认状态目录路径、各 JSON 配置文件的路径/`schemaVersion`/字段/默认值、持久化与备份命名约定 |

### Explanation（解释）——让我理解为什么这样设计

| 页面 | 解释的主题 |
|---|---|
| [层级分工（L1–L4）与任务列表循环模型](explanation/hierarchy-and-task-loop.md) | 层级职责与建档硬规则、`AgentTaskLoop` 拉取/滞留窗口/休眠与唤醒、CAS 领取、`PersistentWorkerRunner` 与次级持续调度循环 |
| [委派链与 L2 验收上卷](explanation/delegation-and-review-rollup.md) | `agent_delegate` / `agent_spawn` / `agent_manage` 契约与预检、四级委派深度与工具差异、L2 待命→验收回合→返工或上卷机制（含「四级验收变体」的实现现状） |
| [上下文装配与详略分档](explanation/context-and-detail-tiers.md) | 上下文提示词分区与预算、W3 分区顺序、`ContextPack` 解析、关闭胶囊与回访（含 `planAutoRecallInjection` 类计划）、`FileViewService` 三档详略 |
| [权限裁决链路](explanation/permission-chain.md) | 范围门禁 `ScopeGatedToolPort` → `PolicyWrapper` → 权限引擎 → 沙箱/备份/DLP 的完整时序，以及逐级授权裁决与项目惯例库 |
| [工具系统：元工具、工具索引与能力门控](explanation/tools-and-index.md) | 内置工具与自定义处理器、临时工具与 Skill 双轨、代表元别名（`META-TOOL-01`）与 `ToolLattice`、索引式工具面（`searchTools`/`describeTools`）的精确接线边界 |
| [感知源架构](explanation/sense-source-architecture.md) | 适配器契约、三种适配器安全链、存储与三通道投递、三态触发与条件注入、回合预算与新鲜度标注的内部设计 |
| [存储与持久化](explanation/storage-and-persistence.md) | 原子写与 `.bak` 恢复、文件锁与 revision CAS、个体隔离目录命名编码、mission 任务链与权威序列两套账、`run-history` 事件模型 |
| [旧文档与代码矛盾点清单](explanation/legacy-docs-contradictions.md) | 供仓库维护者后续清理旧文档使用的对照表（本手册只记录，不修改既有旧文档） |

## 2. 推荐阅读路径

- **只想本地跑起来试试**：读 [快速上手](tutorials/quickstart.md)，先用 `--runtime mock` 跑通，再配凭据切真实 Provider。
- **日常用 CLI 跑任务的人**：先看 [CLI 常用操作](how-to/cli-daily-operations.md) 和 [参考：CLI](reference/cli.md)，遇到权限拦截查 [权限与审批](how-to/permissions-and-approvals.md)。
- **做嵌入方 / 宿主集成（写自己的 UI 或服务）**：先读 [SDK API 面](reference/sdk-api.md) 与 [权限裁决链路](explanation/permission-chain.md)，再看 [存储与持久化](explanation/storage-and-persistence.md)。
- **使用「养金鱼」式传感器 / 监控场景**：读 [使用感知源](how-to/sense-sources.md)（操作与参数）与 [感知源架构](explanation/sense-source-architecture.md)（设计原理）。
- **排查奇怪报错**：直接查 [错误码表](reference/error-codes.md)，或 `astarray doctor --errors --json`（只读错误汇总）与 `astarray history show --mission <id> --show-process-explanations --json`。

## 3. 使用本手册的四条纪律

1. **代码版本锚点**：每篇头部标注「最后核实日期 2026-12-25」与短 hash `8da5a282`（对应核实时的 `HEAD`）。后续代码演进后以源码为准。
2. **`astarray` 与 `node dist/cli.js` 等价**：仓库未全局安装时，可用 `node dist/cli.js ...` 替代文中所有 `astarray ...` 命令（`package.json` 的 `bin` 就是 `dist/cli.js`）。本仓公开构建不包含 Web GUI/桌面版 UI。
3. **模式名与权限组名区分**：内置运行模式叫 `ponder`（思索模式）、`assist`（协同模式）、`devolve`（放权模式）；内置权限组 ID 同名，自定义权限组有独立 `profileId`（形如 `profile-<uuid>`），显示名称只是给人看的。
4. **「只读」不等于「零副作用」**：例如 `doctor` 默认可写性检查会临时创建并删除探针文件；恢复类 `recover resume` 不加 `--execute` 只做安全恢复对账。以对应命令说明与退出码为准。
