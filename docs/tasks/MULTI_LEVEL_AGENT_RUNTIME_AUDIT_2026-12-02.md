# 多级 Agent 运行时逐项审计（2026-12-02）

对照 `docs/AGENT_MAIN_ARCHITECTURE.md`、ADR-0021（主 Agent 只读）、ADR-0022（默认控制流与三级生命周期）、ADR-0020（权限目录）核对当前运行时。

结论：**默认 GUI 会话路径没有实现“主 Agent 决策 → 次级 Agent 调度 → 三级 Agent 执行”的控制流；现有实现是“用户消息 → 确定性任务规划 → 直接启动三级 Worker”。** 提示词身份注入只改变了 Worker 的自述，没有改变执行层级。

## 逐项结论

| 设计要求 | 当前运行时 | 结论 | 证据 |
| --- | --- | --- | --- |
| 主 Agent 与用户会话，分析“回答还是分发” | `handleUserMessage` 在 assist 模式直接进入确定性规划；只有 ponder 模式会跑主 Agent 模型回合 | ❌ 未满足 | `main-controller.ts` 的 `respondInPonderMode` 是唯一主 Agent 模型回合；assist 路径直接 `planTaskDecomposition` |
| 主 Agent 把任务拆成多个可并行任务组 | `planTaskDecomposition` 产出节点，但默认单节点；主 Agent 提案自动提交默认关闭 | ❌ 未满足 | `main-controller.ts` 规划路径；`isMainAgentProposalAutoSubmitEnabled` 缺省 false |
| 主 Agent 不自己执行，只了解工具能力边界 | GUI 提交后直接启动 Worker，Worker 获得完整 `availableToolDescriptors` 并执行 | ❌ 未满足 | `submitTask` → `handleUserMessage` → `launchAssistMission` → `WorkerAgent`；目标 Agent 只作为身份/模型绑定 |
| 主 Agent 只读工具投影 | 存在 `MainAgentReadonlyToolProjection`，但只装配到控制器，GUI 主回合没有使用 | ⚠️ 机制存在、路径未接 | `application-runtime.ts` 构造投影；`main-controller.ts` 只有 `getMainAgentToolProjection()` getter |
| 次级 Agent 接收任务、再拆分并创建三级 Agent | 主/次级已获得 `agent.delegate` / `agent.spawn` / `agent.manage`；次级可把子任务连同 `allowedToolNames` 交给下级 | ⚠️ 部分：工具通道已存在，尚未强制次级先产出结构化分解 | `mission-orchestrator.ts` 委托工具、`main-controller.ts` 委托端口 |
| 次级 Agent 默认不亲自工作 | 没有次级 Agent 模型回合；直接是三级 Worker 执行 | ❌ 未满足 | `MissionOrchestrator` 启动 `WorkerAgent`；`secondaryAgentInstanceId` 只作归属 |
| 次级 Agent 按权限表拥有整套工具与说明 | 3 级 Agent 按 `allowedToolNames` 白名单收窄；主/次级仅只读 + 委托 | ⚠️ 部分：白名单已生效，权限目录尚未自动生成白名单 | `AgentIdentityProfile.allowedToolNames` |
| 次级 Agent 给三级 Agent 精确工具授权 | 委托参数可带 `allowedToolNames`，编排器只暴露白名单工具 | ✅ 核心通道已实现 | `agent.delegate` schema + `mission-orchestrator` 过滤 |
| `agent.spawn` / `agent.delegate` / `agent.manage` | 三个工具均已注入主/次级 Worker，并有受控委托/取消端口 | ✅ 已满足（行为测试部分） | `mission-orchestrator.ts`、`main-controller.ts` |
| 各层提示词按身份/层级/职责注入 | 2026-12-02 已把显示名/层级/上级注入对话 Worker；但没有主/次级职责提示词，也没有工具边界差异 | ⚠️ 部分 | `AgentIdentityProfile` + `worker-agent.ts` |
| 设置中按层级配置默认模型表 | 2026-12-02 已新增：设置页“各级默认模型”、创建 Agent 优先预设、跳出预设需显式授权并审计 | ✅ 本轮实现 | `agent-level-model-defaults.ts`、`/settings/agent-level-model-defaults`、创建 Agent 路由 |

## 本轮已落地

1. **各级默认模型表**
   - 文件：`<state>/gui/agent-level-model-defaults.json`；
   - 设置页新增“各级默认模型”，按 1–4 级勾选允许模型；
   - 创建 Agent：未指定模型时取该层第一个预设；预设外模型必须勾选“允许跳出预设”；
   - 越界选择写入 `agent-model-preset-overrides.jsonl` 审计。
2. **身份提示词**
   - 显示名、层级、上级进入对话 Worker 提示词；
   - 这是“身份正确”，不等于“控制流正确”。

## 未落地（需要单独任务卡）

- 主 Agent 模型回合（回答/分发判断、任务拆分、并行组、汇报口径）；
- 主 Agent 只读工具投影真正接入 GUI 主回合；
- 次级 Agent 模型回合（接收任务、决定创建/复用三级、授予工具范围）；
- `agent.spawn` / `agent.delegate` / `agent.manage` 运行时工具与权限门禁；
- 按层级的提示词模板（主/次级/三级）与工具边界；
- 三级 Agent 的“按任务精确授权”控制面；
- 汇报分层：主 Agent 面向用户只报进展/安排/问题，不泄露下级细节。

在上述控制流落地前，不应把当前 GUI 会话描述为“主 Agent 在调度次级/三级 Agent”。

## 测试现状（2026-12-02）

- `multi-level-conversation.test.ts`：4/4（reply、delegate、次级规划、并行组）
- `agent-profile-registry.test.ts`：2/2
- `delegated-tool-scope.test.ts`：4/4（授权去重、默认只读、工具过滤、manage 入参）
- `hierarchy-tool-surface.test.ts`：2/2
- `agent-manage-tool.test.ts`：1/1（真实工具调用）\n- `agent-creation-model.test.ts`：4/4（层级模型解析）\n- `permission-tool-mapping.test.ts`：3/3（权限目录映射）

## 2026-12-15 附录（P1–P4 落地后逐项更新）

| 原缺口 | 现状 | 证据 |
| --- | --- | --- |
| 三级工具集来自次级授权（S5） | ✅ 已满足。次级规划的 `allowedToolNames` 经 submitTask 全链直达；未授权 fail-closed 到只读白名单；并修掉编排器"过滤结果仅在有委托工具时才覆盖"的静默全量缺口 | `f92a985b`；`multi-level-conversation` 授权直达/fail-closed 两例 |
| 三级可创建四级加速 | ✅ 已满足。三级保留授予工具面并获 delegate/spawn/manage；仅限指向 L4；manage 限直属子 mission；四级不再下发 | `f92a985b`；P2 行为用例 |
| 长任务周期汇报（5h 上限汇报并调整下级） | ✅ 已满足。默认 5h（`longRunReportThresholdMs`，GUI 设置 `longRunReportHours` 可调/可关）；主 Agent 只读回合生成「进展/安排/问题」，可按 JSON 约定取消下级 | `5618eab4`；`long-run-report` 3/3 |
| 思考程度由模型自分配 | ✅ 已满足。delegate/spawn 与次级规划均可携带 `thinkingIntensity`（quick/standard/deep），映射 Worker 循环预算 ×0.5/×1/×2 | `6707db44`；`delegated-tool-scope` ⑥、次级规划解析用例 |
| 分层提示词（S6） | ✅ 已满足（12-02 后补齐 L1/L2/L3 职责行；P2 补 L3 可委派四级与 L4 定位） | `worker-agent.ts` roleLines |
| 检查点汇报 | ⚠️ 部分：中断断点卡 + 三级汇报入档（不唤醒主 Agent）；运行中定期汇报由 P3 覆盖主 Agent 侧 | — |
| 观测面板从未激活 | ⚠️ 面板链路正常；PERF/DIAG 采集按 2026-11-08 裁决默认关。P5 已加 GUI 设置存储与装配接线（默认仍关，可一键开）；设置页开关入口待 `ui/settings.ts` 所在会话合入后补 | UI `3e2e8b8` |
| 主 Agent 回合前直接起三级 Worker 的旧路径 | ⚠️ 仍在：`submitConversationTurn` 未指定次级时任务组走默认调度（旧行为保留作兜底）；`submitTask` 直接提交（用户点名投递）不收窄工具面——用户即根权限，属有意保留 | `public-sdk.ts` |