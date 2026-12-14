# 分层授权与非技术用户确认任务卡

状态：`in_progress`（2026-12-09 对账；原状态词不规范）**

## 验收记录（2026-12-14）

- 现状对账：分层授权/沙箱执行/存储实现与 `tiered-*` 测试入口均在。
- L2 证据：合跑 62 files / 452 passed / 3 skipped。
- 结论：维持 `in_progress`（真实分层授权与用户确认路径待人工验收）。
- 下一步：真实任务上一次"请示→裁决→执行"链。

- 状态：进行中（2026-12-03）
- 目标：用户默认只与主 Agent 对话；三级 Agent 提供技术细节与来源；二级 Agent 监管；用户只授权“任务信封”，不直接批准命令。
- 关联：
  - `AGENT_WORKFLOW_80_ROUND_ROADMAP.md`
  - `MULTI_DOMAIN_WORKFLOW_AND_AGENT_DRIVEN_ENVIRONMENTS_TASK_CARD.md`
  - `MAIN_AGENT_OVERVIEW_AND_DOCUMENT_PRESENTATION_TASK_CARD.md`
  - `SANDBOX_EXECUTION_AND_L3_L4_DEBUGGING_TASK_CARD.md`

## 0. 不可妥协的约束

1. 用户批准的是目标、影响上限、数据范围、可撤销性；不是包名、版本或命令。
2. 主 Agent 默认不接收原始命令/完整日志，只接收结构化摘要与证据结论。
3. 三级 Agent 只能提出请求，不能自行扩大范围。
4. 二级 Agent 只能在用户信封内批准；越界必须升级。
5. 策略/沙箱层是确定性硬边界，LLM 的“同意”不能覆盖。
6. 执行以命令指纹绑定；实际命令与批准指纹不一致必须拒绝。
7. 完成结论必须有本地回执（退出码、文件、hash、体积），不能只凭 Agent 文本。
8. 软件不推荐包/版本、不做版本适用性评价；由 Agent 提出并记录来源。
9. 高风险必须升级到用户，且用非技术语言说明影响。
10. 默认不提供“永久允许所有操作”。

## 1. 角色与授权链

```text
用户
  ↕ 只与主 Agent 对话
主 Agent（L1）
  ↕ 任务信封 + 面向用户摘要
二级 Agent（L2，监管）
  ↕ 技术执行授权 + 升级
三级 Agent（L3，执行）
  ↕ 结构化请求 + 命令 + 来源 + 回执
策略/沙箱/审计（确定性层）
```

| 层 | 决定 | 不能决定 |
| --- | --- | --- |
| 用户 | 目标、影响上限、是否继续 | 包名/版本/命令 |
| L1 | 如何解释、是否升级 | 具体命令 |
| L2 | 技术范围是否在信封内 | 用户目标是否值得做 |
| L3 | 具体实现、来源、探测 | 扩大授权 |
| 策略层 | 硬边界、拒绝越权 | 业务价值 |

## 2. 分阶段

### T1 核心协议（本次先做）

- 新增 `tiered-authorization.ts`：
  - 用户任务信封；
  - L3 执行请求；
  - L2 监管决定；
  - 执行回执；
  - 信封内校验、命令指纹、越界原因。
- 单测覆盖：
  - 能力/路径/网络/预算越界；
  - 风险超上限；
  - 指纹不一致；
  - 回执偏离。

### T2 主 Agent 摘要卡\n\n- 主 Agent 工具 `createAuthorizationEnvelope`：只创建任务信封，不执行；\n- 运行时生成 `auth-*`，绑定项目根，24h 过期。\n\n- 已实现 `formatUserFacingAuthorizationSummary` / `toMainAgentAuthorizationSummary`；\n- 默认不含命令/包名/版本/日志；\n- GUI 卡片仍待接。

- 主 Agent 只拿 `UserFacingAuthorizationSummary`；
- 卡片字段：
  - 目的；
  - 为什么需要；
  - 会改变什么；
  - 访问范围；
  - 大小/时间；
  - 风险与不确定性；
  - 撤销方式；
- 默认不展示命令；
- “详情”只给来源、安装位置、谁批准，不默认给 shell。

### T3 二级 Agent 监管与升级\n\n- `buildSupervisorAuthorizationDecision`：在信封内批准、越界拒绝、需用户确认则升级；\n- `TieredAuthorizationCoordinator.decideAutomatically`：用户确认后自动走二级决定。\n\n- 已实现 `TieredAuthorizationStore` 与 `TieredAuthorizationCoordinator`；\n- 信封、请求、决定、回执落盘；\n- 越界/升级/指纹不一致/假成功均有状态与拒绝；\n- 真实 Agent 调用接线待做。

- L2 接收 L3 请求；
- 在信封内批准/拒绝/升级；
- 超出以下任一条件必须升级到用户：
  - 管理员权限；
  - 项目外写入；
  - 非安装源网络；
  - 超出体积/时间；
  - 不可撤销；
  - 许可证/账号/付费；
  - 隐私数据外发；
  - 高风险或多次修复失败。
- L2 决定必须有结构化理由与绑定指纹。

### T4 三级 Agent 执行与回执\n\n- `buildUserFacingExecutionSummary`：主 Agent 只拿结果/证据/下一步，不含命令；\n- `buildAuthorizationAuditTrail`：审计链保留 actor/时间/指纹。\n\n- `submitTieredAuthorizationRequest` 工具：L3 只提交请求，不执行；\n- 运行时生成 requestIdentifier 并调用协调器；\n- 请求返回 `ready-for-supervisor` / `needs-user-decision` / `blocked`。\n\n- 真实沙箱端到端测试：信封→请求→监管决定→`echo tiered-ok`→回执 completed；\n- 证据规则：成功必须有证据；仅当请求要求 artifact 时才要求产物。\n\n- `TieredSandboxCommandRunner` 把执行器接到沙箱命令端口；\n- 工作目录、超时、产物、证据由端口提供；\n- 端到端 Agent 接线待做。\n\n- 已实现 `TieredAuthorizationExecutor`：复核信封/监管决定/用户确认/指纹后执行；\n- 实际命令 hash 与批准命令不一致 ⇒ 拒绝回执；\n- 非零退出码不伪装成功；\n- 回执落盘；沙箱命令适配待接。\n\n- 回执校验已实现：指纹、偏离、退出码、产物证据；\n- 真实执行与命令 hash 绑定待接。

- L3 请求包含：
  - 命令、来源、安装根、网络端点、预算、风险、回滚、证据要求；
- 执行前复核：
  - 信封；
  - L2 决定；
  - 指纹；
  - 策略层；
- 执行后回执：
  - 实际命令 hash；
  - 退出码；
  - 产物；
  - 偏离；
  - 证据。
- 偏离必须阻断/升级，不能静默继续。

### T5 GUI 简单/高级双视图

- 简单视图：主 Agent 任务卡，非技术语言；
- 高级视图：来源、安装位置、批准链；
- 审计视图：完整命令/日志，仅按需展开；
- 不把原始命令塞进主 Agent 上下文。

### T6 审计与验收

- 每个请求/决定/回执落盘；
- 主 Agent 只看到摘要；
- 审计可追到“谁提出、谁批准、实际执行什么”；
- 测试覆盖非技术用户旅程：
  - 先探测已有能力；
  - 拒绝后不执行；
  - 高风险升级；
  - 指纹不一致拒绝；
  - 回执偏离拒绝结案。

## 3. 用户可见与不可见

### 默认可见

- 目的；
- 影响；
- 大小/时间；
- 是否需要管理员；
- 是否可撤销；
- 风险等级；
- 撤销方式；
- 主按钮与替代方案。

### 默认不可见

- 包名/版本；
- shell 命令；
- 原始日志；
- 错误堆栈；
- 内部 Agent 协议。

### 按需展开

- 来源域名；
- 安装位置；
- 谁提出/谁批准；
- 许可证；
- 完整命令与日志（高级/审计）。

## 4. 验收\n\n- 真实 GUI 验收：`npm run verify:authorization-ui` → `已完成。 可以继续原任务。`\n- 核心审计：`buildAuthorizationAuditTrail`\n- 审计 API：`GET /authorizations/audit?requestIdentifier=...`

- [x] T1 协议与单测（`tiered-authorization.ts`，5/5）
- [x] T2 主 Agent 摘要卡（摘要/确认/审批/执行/路由测试 + 信封创建 + 真实 GUI 点击）
- [x] T3 L2 监管/升级（确定性决定 + 用户确认解锁；LLM 不得覆盖策略）
- [x] T4 指纹执行/回执（真实沙箱 + facade + 三级请求 + 结果摘要 + 审计链 + 指纹校验）
- [x] T5 简单/高级视图（简单卡 + 执行结果 + 卡片内审计视图）
- [x] T6 审计与旅程测试（审计 API/卡片视图 + 真实 GUI 验收 + 全量测试）
- [x] 核心/UI 全量测试（6872 / 830）
- [x] 桌面构建与体积门禁（CDP 冒烟通过）
