# 主 Agent 工具链修复任务卡（2026-12-03）

状态：`pending`（2026-12-09 对账；原卡无状态行；按未开始/未验收跟踪）**

## 现状核对（2026-12-14，先审查再立项）

- 已存在：`orchestration/main-agent-tools.ts`（主 Agent 工具端口）、`mainAgentReadonlyProjection`（只读投影，单一权威）、
  `application-runtime` 的 `mainAgentTooling` 装配 ⇒ **主 Agent 工具链骨架已存在**。
- 未确认：卡内列出的具体专用工具是否都已注册到模型工具面，需逐项核对。
- 结论：`pending` 保留但**不得重复实现**；立项前先逐项核对工具注册面。

## 背景

用户确认的问题：主 Agent 目前没有真正的工具链。设计中的主 Agent 专用工具没有注册到模型工具面，导致：

- 无法创建/移除次级 Agent；
- 无法主动与次级 Agent 或其它主 Agent 通信；
- 无法发起跨项目沟通；
- 会话只能看到最终答复，缺少真实的 Agent 控制过程；
- 历史问题曾因没有历史来源而被模型编造。

当前实际情况：

| 能力 | 当前状态 |
| --- | --- |
| `recallClosedContext` / `readFile` / `listDirectory` / 搜索 / Git 只读 / 进程 / 备份等 | 已注册 |
| `agent.spawn` / `agent.delegate` / `agent.manage` | 仅作为次级/三级 Worker 的委托工具，不是主 Agent 工具 |
| `agent.communication-delegate` | 仅权限能力目录条目 |
| 协作收件箱/发件箱 | 后端服务存在，但没有模型可调用的发送工具 |
| 跨项目受控资源 | 后端模块存在，但没有模型工具 |
| 主 Agent 常驻身份 | 没有；当前是一次性决策回合 |

此外，历史类问题不能用关键词自动判定并替用户回答；应注入真实历史或提供显式只读工具，由模型按用户意图使用。

## 目标

让主 Agent 拥有**最小但真实**的控制面工具链，并保持只读/管理边界：

1. 查看项目内 Agent 列表与层级；
2. 创建/移除次级 Agent；
3. 向次级 Agent 发送消息、读取自己的收件箱；
4. 跨项目沟通请求（受权限与目标项目约束）；
5. 可选的会话历史只读查询（不是关键词自动回答）；
6. 所有动作有权限门禁、审计、可测试；
7. GUI 能展示这些工具调用与结果，而不是只显示最终答复。

## 非目标

- 主 Agent 不获得项目写/删/进程执行工具；
- 不允许主 Agent 绕过权限目录直接扩大工具范围；
- 不用关键词规则替用户判断“是否在问历史”。

## 切片

### S1 主 Agent 工具注册表（已完成 2026-12-03）

- 新增主 Agent 专用工具描述符与执行端口：
  - `listProjectAgents`
  - `createSecondaryAgent`
  - `removeSecondaryAgent`
- 创建/移除走核心 `AgentProfileRegistry` + `AgentCreationRegistry`，不允许 UI 伪造；
- 主 Agent 工具面只包含：只读查看 + Agent 管理 + 通信 + 历史查询；
- 已实现：`listProjectAgents` / `createSecondaryAgent` / `removeSecondaryAgent` 工具与端口，单测 3/3；\n- 已修：主 Agent 请求此前只把工具描述符传给 tool loop，却没有写进 `availableToolDescriptors`；现已写入。\n- 已抓原始 SSE：LongCat 确实返回合法 `tool_calls`；工具执行成功。\n- 已同步旧 GUI Agent 到核心档案；安装版 `listProjectAgents` 已返回真实 Agent 列表。\n- 工具执行后 content 为空时，退化为真实工具结果摘要。\n- GUI 已合并核心档案，核心工具创建的次级 Agent 能显示在项目清单。\n- 已通过强化“管理命令必须直接调用工具”提示 + 明确管理命令的 toolChoice，实测创建/移除成功：\n  - 创建 `测试次级`，核心档案为 2 级，上级龙猫；\n  - 移除后档案写入 `removedAtIso`，不再出现在活跃清单。\n- 验收：主 Agent 创建/移除次级后，核心档案与 GUI 清单一致；写工具不可见。

### S2 Agent 通信工具（已完成 2026-12-03）

- `sendAgentMessage`：向直属下级/同级发送信息或指令；
- `readAgentInbox`：读取自己的待处理消息；
- 复用 `CollaborationInboxStore` / `CollaborationOutboxTransport` / `agent-communication-delegation`；
- 发送必须带真实来源身份，接收必须校验收件人；
- 已实现 `sendAgentMessage` / `readAgentInbox`，写入 `CollaborationInboxStore`；单测 4/4；\n- 现场验证成功：龙猫向牛牛发送“你好”，写入 `collaboration/inbox`，返回真实消息 ID；\n- 模型 tool_choice 不可靠时，明确发送命令走核心确定性通道。\n- 验收：消息可送达、可审计、不可伪造来源。

### S3 跨项目沟通（已完成 2026-12-03）

- `requestCrossProjectCommunication`：发起跨项目请求；
- 只允许主—主或经授权的次级—次级通道；
- 受权限目录、项目边界、目标项目存在性约束；
- 已实现 `requestCrossProjectCommunication`：仅允许主—主、目标项目不同、目标存在；写入目标收件箱并带 `[跨项目]` 标记；\n- 命令通道集成测试覆盖跨项目发送；同项目/非主 Agent 拒绝；\n- `readConversationHistory` 已注册；会话上下文注入与多级会话测试 6/6；\n- 工具列表单测 4/4。

### S4 会话历史只读查询（已完成 2026-12-03）

- `readConversationHistory`：按当前会话读取最近轮次；
- 不按关键词自动回答；模型显式调用或由上下文注入；
- 返回真实 mission/run-history 摘要，不编造；
- 已实现 `readConversationHistory` 工具：按当前会话读取最近轮次，不按关键词自动替答；\n- `readConversationHistory` 已注册；会话上下文注入与多级会话测试 6/6；\n- 工具列表单测 4/4。

### S5 权限、审计与持久化

- 每个主 Agent 工具映射到能力目录；
- 默认最小权限；危险动作需 ask/deny；
- 工具调用写入运行历史/审计；
- 验收：越权工具不可见；调用失败不静默。

### S6 GUI 展示（已完成 2026-12-03）

- 主 Agent 的工具调用、失败、结果进入会话“执行过程”折叠块；
- 子任务过程与主 Agent 控制过程都可见；
- Provider 不返回思考字段时不伪造；
- 已实现：主 Agent 工具调用写入运行历史 `tool-call`/`tool-failure`；list/send 路径安装版验证；\n- 创建/移除也写入工具事件；\n- 安装版 DOM 验收通过：展开块文本包含 `toolName: listProjectAgents` 与 `outputText`；\n- 验收：一次创建次级 + 发消息的会话可展开看到完整工具链。

### S7 端到端验收（核心命令通道已完成）\n\n> 2026-12-03 追加定位：主 Agent 系统提示曾写“不要调用任何工具”，与工具使用直接冲突；已改为“不要自己执行项目写/执行工具”。

- 场景 A：主 Agent 列出 Agent；
- 场景 B：创建次级并派发一条消息；
- 场景 C：移除次级，档案/清单同步；
- 场景 D：跨项目请求无授权被拒；
- 场景 E：历史查询不误判相似句子；
- 场景 F：GUI 可展开工具链而不是只显示答复。\n\n已覆盖（core 集成测试 `main-agent-command-channel.test.ts`）：\n- 创建次级 Agent；\n- 列出 Agent；\n- 向次级发送消息并写入收件箱；\n- 移除次级；\n- 运行历史包含 tool-call 事件。

## 完成标准

- 主 Agent 有明确、可枚举的工具列表；
- 创建/移除/通信/跨项目工具真实可用；
- 主 Agent 仍无项目写/执行工具；
- 历史查询不再靠关键词自动替答；
- 所有工具调用可审计、可测试、可在 GUI 展开查看；
- 文档更新：设计工具 ↔ 实际注册工具一一对应。
