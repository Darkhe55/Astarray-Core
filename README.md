# Astarray

简体中文 | [English](README.en.md)

> 愿星光破开迷途。
> May starlight pierce the path astray.

面向长任务的多 Agent 编排工具，公开源码仓库提供核心、CLI 和 Node.js SDK；npm 包 `astarray` 可包含 CLI/TUI，不包含 Web GUI/桌面版。设计分工为主 Agent 交流与总体规划、次级调度和项目集成、三级执行任务，必要时受控委派四级。每个具体 Agent 独立存档，通过带来源的消息和附件协作。

## 优化目标

本项目围绕以下核心目标持续演进（详见 [`designtodo.txt`](./designtodo.txt) 与实施计划）：

1. **增加缓存有效率，而非单纯提高命中率**——缓存的意义在于切实降低下游开销：重复读取抑制、读取回执与有界检测共同保证缓存命中不浪费、不误导。
2. **减少总调用次数与总 token 消耗量**——控制面直投小任务、次级汇报压缩为带来源摘要、跨 Agent 附件不自动并入长期记忆、工具说明按 revision 回访，全部以省去重复调用与冗余上下文为目标。
3. **提高并发调用数量**——并发与调度仅受队列、回收和资源约束，不对历史 Agent 实例数量设产品配额；多 Worker、独立反馈进程与信箱机制支撑横向扩展。
4. **多 Agent 沟通架构**——主 Agent 与子 Agent 脱离：任何时刻都可与主 Agent 通信但不打断任务进行。反馈进程独立运行，报告只入存档、不自动唤醒主 Agent。
5. **安全与确定性基线**（支撑以上目标的约束）：思索模式本地只读、敏感操作本地判定、全模式敏感文件禁读、安装双重门禁、可配置权限模式、明确完成控制事件与早停恢复、事实验证与反自指/活锁防护。
6. **只需一次方案部署，后续相同场景终身自动化**——将已验证方案沉淀为可复用工作流，在适用条件和有效授权范围内持续自动执行；场景、权限或关键依赖变化时重新校验，避免重复规划与部署。

上下文优化不只观察普通缓存命中率，还会衡量可复用 token 比率、已关闭上下文的 token 节省率、关闭节点回访率、同一 revision 重复回访率、过早关闭率，以及延迟人工验收被否决后的下游影响范围。

## 安装与快速开始

`package.json` 声明 **Node.js ≥20**。CI 在 Linux 上覆盖 Node 20 与 22（见 `.github/workflows/ci-linux.yml`），引擎声明不等于所有版本和平台均已验收。是否已发布到 npm 注册表以注册表实际状态为准，使用注册表同名包前请核对版本；开发调试推荐从源码或本地打包的 tarball 使用。

阶段性验收记录见 [计划状态](PLAN_STATUS.md)（含历史快照，非实时状态）。

### 从源码运行

已有依赖可用时无需重复安装；npm ci 会安装依赖，应先确认资源和安装授权。

~~~powershell
npm ci
npm run check
node dist/cli.js --help
node dist/cli.js run "验证本地任务流程" --mode assist --runtime mock --json
node dist/cli.js status --json
~~~

公开源码仓库不包含 Web GUI/桌面版 UI 源码（本仓包含 CLI/TUI 源码）。npm 包 `astarray` 可包含 CLI/TUI，但不包含 Web GUI/桌面版；公开构建的 `gui` 子命令会明确提示此构建不含 Web GUI，并以非 0 退出。

### 打包与隔离验收

~~~powershell
npm pack
node scripts/verify-package.mjs ./astarray-0.1.0.tgz
node scripts/smoke-install.mjs
~~~

使用 npm pack 实际输出的文件名，版本变化时同步调整。prepack 会依次运行 `npm run typecheck`、`npm run lint`、`npm run build` 和 `npm run test:serial`。`scripts/smoke-install.mjs` 会在 `.tmp/` 下的隔离目录调用 `npm install` 安装本地 tarball 及其外部运行依赖（commander、ink、react、zod 等，未强制 `--offline`），执行前请先确认安装授权与网络/缓存条件。

需要全局安装时，在取得安装授权后使用已验收的本地包：

~~~powershell
npm install -g ./astarray-0.1.0.tgz
astarray --help
~~~

## Provider 接入

CLI 通过 `--runtime openai-compatible` 启用 Provider 运行时（`--runtime` 缺省为 `mock`）；底层协议由 `--provider-protocol` 选择，支持 `openai-compatible`（默认）、`anthropic-messages`、`gemini-interactions`，不支持的协议会报错退出而不静默回退。SDK 使用 `runtime: "provider"` 并注入公开的 `ProviderRuntimeRegistry`。这是协议接入，不表示仅支持某一家服务，也不代表所有兼容服务都已验收。

真实调用先配置受保护凭据引用，并确认网络、模型和费用授权：

~~~powershell
node dist/cli.js config provider credential-set --help
node dist/cli.js config provider register --help
node dist/cli.js run --help
~~~

使用已配置引用的命令模板，须替换占位值：

~~~powershell
node dist/cli.js run "一个明确的小任务" --mode assist --runtime openai-compatible --provider-model "<model-id>" --provider-credential-reference "<reference-id>" --timeout-seconds 120
~~~

- `openai-compatible` 与 `anthropic-messages` 协议下，端点按完整请求 URL 逐字使用（`gemini-interactions` 由运行时按协议拼接模型流式路径）；需要显式提供端点时使用 `--provider-endpoint`，不假定自动补全请求路径。使用 `--provider-credential-reference` 时，显式 `--provider-endpoint` 优先于凭据中的 `baseUrl`；不使用凭据引用时需同时显式给出 `--provider-endpoint` 与 `--provider-model`。
- 环境变量入口为 `--provider-api-key-env <变量名>`（`run` 未传时默认读取 `ASTARRAY_PROVIDER_API_KEY`）。`config provider credential-set` 则从标准输入读取 JSON（含 `referenceId`、`baseUrl`、`apiKey` 字段）写入受保护凭据引用，避免密钥出现在命令行参数中。不要把密钥写进提示词、命令字面量、日志或提交；优先使用受保护凭据引用。
- `--timeout-seconds` 控制整体任务超时（秒）；单次 Provider 请求超时由 `--provider-request-timeout-seconds` 控制（缺省 30 秒），长任务需按需放宽。
- Provider 目录登记与实际运行解析相互独立，仅登记 Provider 名称不会自动选中模型或端点；运行参数仍需显式指定模型、端点或有效凭据引用。
- 各 Provider、模型和入口的支持范围以对应验收证据为准，阶段性记录见 [计划状态](PLAN_STATUS.md)。
- 协同交互首次验收建议使用 TTY，每次授权核对具体参数；管道 EOF、多次裁决和重试仍需对应证据，不能复用旧输入冒充新授权。
- 工具成功、模型声称完成和本地任务 done 是不同证据，必须核对同一次运行的产物和终态。

本地 fake-server 不消耗真实模型额度；`verify:t07d-r2-04-live` 等真实脚本需要 TTY 与显式授权参数且会产生真实费用，不应作为普通离线检查执行。

## SDK 与模式设置

安装包通过 `import … from "astarray"` 提供 `AstarrayApplicationFacade`、Provider 注册接口及公开类型。消费者不应导入仓库内部文件。公开入口用法可参考 [SDK 包级消费脚本](scripts/verify-sdk-default-path.mjs)。

- `getRuntimeDiagnostics()` 显示实际运行时、反馈进程和授权端口；`getMetricsSnapshot()` 提供基础指标，不是完整监控平台。
- `backupDeletionControlPort`、`installationUserPort` 可由宿主注入；需要交互但缺少端口或身份时不得自动批准。
- 身份可来自宿主上下文或显式传入。一个字符串本身不是远程认证，多用户服务须由宿主完成认证。
- 主 Agent 身份的跨会话隔离和恢复应结合部署方式验证，状态目录派生身份不等于通用多用户身份方案。
- 使用结束必须关闭应用并回收子进程；导入包本身不应启动后台任务。

权限配置采用 `deny / ask / allow`，支持命名自定义权限组；具体入口见 `profile --help`、`session --help`。

| 模式 | 中文名 | 公开使用方式 |
|---|---|---|
| ponder | 思索模式 | 只读分析模式，不提供可调整权限矩阵 |
| assist | 协同模式 | 按实际作用范围和设置由有权上级或用户裁决；项目外、外部软件和范围未知操作需人工确认 |
| devolve | 放权模式 | 可配置权限默认允许，可逐项改为询问或禁止；不自动启用实验功能 |

安装前先确认是否已有资源；项目内且作用范围可验证的安装可由有权上级按设置批准，项目外/全局环境变更等仍需用户逐次授权。独立安装开关、精确参数绑定和执行前检查继续生效，不能只凭命令工作目录判断范围。

## 状态、恢复与其他入口

以下命令使用安装后的 astarray；源码环境可替换为 node dist/cli.js。

~~~powershell
astarray status --json
astarray doctor --json
astarray recover list --json
astarray recover show <mission-id> --json
astarray context --help
astarray summary --help
astarray guide --help
astarray profile --help
astarray session --help
astarray mcp serve --help
~~~

`recover resume <mission-id>` 与附加 `--execute` 的效果不同：后者在安全对账通过后才实际续接任务，应先查看帮助及恢复结果。普通 `resume`、取消和诊断也应按具体命令确认副作用：例如 `doctor` 的默认可写性检查会在目标目录临时创建并删除探针文件，不能把所有 `doctor` 检查视为纯读取。

JSON 用于机器消费；不能以输出中某个成功词代替退出码和任务状态。状态默认存放于工作目录的 `.astarray/`，包含任务、个体存档、配置和恢复数据。**不要把删除整个状态目录当作日常清理**；先确认需要保留的历史、备份和任务，再走适用的归档/清理流程。

## 后续设计与任务

以下为实施计划，不是已交付功能承诺；基础模块存在不代表整卡通过。

| 方向 | 任务入口 |
|---|---|
| 作用域权限、准确性开关、格式读取、本地 Git 保全 | [增量任务卡](docs/tasks/archive/2026-09-16_INCREMENTAL_DESIGN_TASK_CARDS.md)，部分已有后续实现证据 |
| 模型配置对齐的沟通经验 | [LESSON-01](docs/tasks/LESSON01_MODEL_ALIGNED_COMMUNICATION_MEMORY_TASK_CARD.md) |
| 内容优先读取、对话设置、工作时段、可靠性审计 | [运行体验与可靠性任务组](docs/tasks/2026-10-01_RUNTIME_USABILITY_AND_RELIABILITY_TASK_CARDS.md) |
| 性能、用量、错误汇总与诊断 | [OBS-01](docs/tasks/OBS01_PERFORMANCE_USAGE_AND_DIAGNOSTICS_TASK_CARDS.md) |
| 三条默认活动指令窗口、早停/澄清区分及主 Agent 响应期限 | [SMART-01](docs/tasks/archive/SMART01_INSTRUCTION_WINDOW_AND_MAIN_RESPONSIVENESS_TASK_CARD.md) |
| resume 后的历史时间线与工具链回溯 | [HISTORY-01](docs/tasks/HISTORY01_LOCAL_RUN_HISTORY_AND_RESUME_VIEW_TASK_CARD.md) |
| 工作流折叠、有界探索、授权式定期历史梳理 | [EXP-01](docs/tasks/EXP01_WORKFLOW_DISCOVERY_AND_HISTORY_MAINTENANCE_TASK_CARDS.md) |
| 内嵌文本/代码微调原型 | [WB-00](docs/tasks/archive/WB00_MICRO_EDIT_WORKBENCH_PROTOTYPE_TASK_CARD.md) |

注：表中部分链接指向 `docs/tasks/archive/` 下已归档的任务卡，仅供设计与追溯参考。

**所有实验功能默认关闭，仅用户可显式启用。**启用一项不连带开启其他项；定期梳理的首次方案和重大调整均需授权。高级媒体编辑仍是未来方向。

## 支持范围与架构

本项目仍在持续开发中。请按具体版本、平台和入口核对验收范围，不把设计目标视为已交付能力。

- [计划状态与验收进度](PLAN_STATUS.md)：阶段性检查点及未完成项记录（含历史快照）。
- [Agent 编排与通信](docs/AGENT_COMMUNICATION_OVERVIEW.md)：分层职责、连接图与通信边界。
- [历史能力与证据记录](docs/README_STATUS_ARCHIVE.md)：从 README 移出的阶段说明，仅供追溯。


## 开发与文档导航

~~~powershell
npm run typecheck
npm run lint
npm run test
npm run test:coverage
npm run build
npm run check
npm run verify:security-coverage
~~~

`test` 的 `pretest` 会执行构建；`verify:security-coverage` 读取 `coverage/coverage-summary.json`，需先运行 `test:coverage` 生成覆盖率报告。打包验收以本地 tarball 的隔离安装结果为准。先确认已有依赖，不在检查中隐式安装新工具或触发真实服务。

- [统一使用手册](docs/manual/README.md)：按教程、操作指南、参考手册与架构原理四象限组织的当前代码使用手册（最后核实于 2026-12-25）。
- [开发者指南与工程规范](docs/DEVELOPER_GUIDE.md)：命名、协作、开发命令与交付要求。
- [架构大纲](agent-main-architecture.md)、[实施计划](IMPLEMENTATION_PLAN.md)、[状态记录](PLAN_STATUS.md)。
- [任务索引](docs/tasks/README.md)、[产品 rollout](docs/tasks/PRODUCT_INTEGRATION_ROLLOUT.md)。
- [目录职责与整理记录](ORGANIZATION.md)。

每次领取一个检查点，先反例后实现与验证，记录剩余限制。保护人工和其他 Agent 的并行修改，不用历史完成记录替代当前版本验收。
