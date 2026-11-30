# COMM-01-02 投递地址探测：接线证据与决策请求（2026-11-30，NEXT60 R30）

- 背景：R29 交付 `delivery-address-probe.ts`（登记表口径，fail-closed）；R30 尝试把它接进
  `feedback-process/entrypoint.ts` 的默认投递 worker，**两次尝试均因既有测试行为变化而回滚**。
- 本文件记录证据与需要产品决策的点，不改变行为。

## 尝试 1：按个体登记表（AgentCreationRegistry）

- 结果：**9 个入口测试失败**——它们投递给**未登记**的合成收件人（如 `scheduler-1`），
  新口径把它们判为未知地址 ⇒ 永不投递。
- 回滚原因：属测试夹具假设（投递前未登记收件人），非实现缺陷，但改造量大。

## 尝试 2：按反馈进程状态表（setAgentStatus）

- 结果：**8 个入口测试失败**，原因同上：测试只登记了**发送方**（`worker-a`），
  收件人 `scheduler-1` 未登记。
- **更深的问题（需决策）**：主 Agent 运行在主进程，是否也会向反馈进程发送 `setAgentStatus`？
  若不会，则"按状态表判已知"会**拒绝所有发给主 Agent 的消息**（最常见的投递方向）——
  这不能靠改测试解决。

## 证据

| 证据 | 位置 |
|---|---|
| 投递 worker 支持该钩子且语义明确（未知 ⇒ `recipient-not-a-known-agent` 退避） | `feedback-process/delivery-worker.ts` |
| 既有反例：未登记收件人 ⇒ 不投递（worker 级） | `tests/core/integration/comm01-delivery-address-integrity.test.ts` |
| 生产入口**从未提供**该钩子 | `feedback-process/entrypoint.ts`（已回滚，保持原状） |
| 入口测试只登记发送方、不登记收件人 | `feedback-entrypoint*.test.ts`（8–9 处） |
| 无反馈进程时的空实现（不是缺陷，仅说明 stub 来源） | `application-runtime.ts` 的 `createNoopFeedbackTransport` |

## 需要产品决策

1. **"已知地址"的口径**：个体登记表（AgentCreationRegistry）还是反馈进程状态表（setAgentStatus）？
2. **主 Agent 是否登记**：若选状态表，主 Agent 必须也发 `setAgentStatus`，否则会拒收最常投递方向。
3. 是否接受"启动期窗口"（Agent 进程尚未发状态前到达的消息被判未知、退避重试）？

## 建议（默认不改行为）

采用**登记表**口径并补一条规则：**主 Agent 视为已知**（其身份由运行时保证），
再同批改造入口测试（投递前登记收件人）。这与"地址完整性 = 拍给已登记主体"的卡内语义一致，
且不依赖反馈进程的状态同步时序。

在决策前，**保持入口不挂钩子**（当前行为），避免出现"消息被无限退避"的生产风险。
## R40 更新（2026-11-30）：两次接线都因 Linux CI 失败回滚，结论收敛

| 尝试 | 口径 | 本地（Windows） | Linux CI | 结论 |
|---|---|---|---|---|
| R37 | 仅登记表 | 绿（真实 fork 用例在 Windows 跳过） | 红：feedback-process 3 条 + coord02 1 条 | 夹具依赖"向未登记收件人投递" |
| R40 | 状态表 OR 登记表 | 绿 | 红：coord02 仍 1 条 | 收件人状态登记时序/链路不符 |
| R40b | — | — | — | **接线已回滚**（probe 模块与单测保留） |

**关键事实（本轮新增证据）**：

1. 现有产品/集成用例大量依赖"向仅由 setAgentStatus 标记的收件人投递"，真实 fork 用例还涉及子进程侧时序；
2. **Windows 本地会跳过真实 fork 用例** => 这类改动必须以 Linux CI 为准，不能以本地绿宣布完成；
3. "拒绝未知地址"不是纯接线问题，而是**语义变更**：需要产品决策"哪些投递必须拒绝、哪些必须放行（如主 Agent / 协作收件）"。

**当前状态**：入口不挂钩子（保持既有行为）；delivery-address-probe.ts + 3 条单测保留；不再尝试接线，等待决策。
