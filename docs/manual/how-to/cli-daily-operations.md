# CLI 常用操作指南

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇整理日常用 `astarray` CLI 做事的常用流程。所有选项名都核实自 `packages/tui/src/cli.tsx` 与实测 `--help`；标「必填」的选项来自源码 `.requiredOption(...)`（commander 的 `--help` 不会自动标必填，完整逐项标记见 [CLI 参考](../reference/cli.md)）。如果未全局安装，把命令里的 `ast` 替换为 `node dist/cli.js`（本文用 `ast` 作简写）：

```bash
# bash 会话内简写
ast() { node dist/cli.js "$@"; }
```

## 1. 运行入口与安装方式

### 1.1 源码直接运行（推荐开发/自用）

```bash
npm ci
npm run build          # tsup → dist/cli.js
node dist/cli.js --help
node dist/cli.js run "一个明确的小任务" --mode assist --runtime mock --json
```

### 1.2 打包与全局安装

`npm pack` 与全局安装已写进 README，但请注意两个代码核实点：

- `prepack` 实际运行的是 `npm run typecheck && npm run lint && npm run build && npm run test:serial`（**不是** README 早期版本写的 `npm run check`），打包前会跑整套类型/检查/串行测试，耗时较长。
- `scripts/smoke-install.mjs` 会在 `.tmp/` 隔离目录执行 `npm install "<本地 tarball>"` 安装本地包和外部运行依赖（commander/ink/react/zod），**未强制 `--offline`**，执行前确认网络和安装授权。

```bash
npm pack
# 确认输出 tarball 文件名（版本号变化时同步替换；默认 0.1.0 时为 astarray-0.1.0.tgz）
node scripts/verify-package.mjs ./astarray-0.1.0.tgz

npm install -g ./astarray-0.1.0.tgz
astarray --help
```

## 2. 状态目录定位（找不到任务的第一个排查点）

多数顶层命令（`run`、`status`、`history`、`recover`、`profile`、`goal-mode` 等）**没有 `--state-dir` 选项**，统一走 `defaultStateDirectory()` → `astarrayStateDirectory()`：

- 默认：Windows `%LOCALAPPDATA%\Astarray\state`、macOS `~/Library/Application Support/Astarray/state`、Linux `${XDG_DATA_HOME:-~/.local/share}/astarray/state`。
- 覆盖：环境变量 **`ASTARRAY_DATA_DIR`**（实际状态目录是 `<ASTARRAY_DATA_DIR>/state`）。
- 例外：部分子命令有 `--state-dir <dir>`（如 `tool-package` 各子命令、`settings parameter-authorization`），直接传状态目录本身。详见各命令选项表。

跨命令查看同一批任务时，保持 `ASTARRAY_DATA_DIR` 一致。

## 3. 跑任务、查状态、取消与恢复

### 3.1 `run` 常用组合

```bash
# mock 离线任务（不花模型额度）
ast run "验证本地任务流程" --mode assist --runtime mock --json

# 真实 Provider（OpenAI 兼容协议，凭据引用优先）
ast run "任务描述" --mode assist --runtime openai-compatible \
  --provider-model "<model-id>" --provider-credential-reference "<reference-id>" \
  --provider-request-timeout-seconds 120 --json

# 真实 Provider（环境变量 key + 显式完整端点；Anthropic 或 Gemini 协议换 --provider-protocol）
export MY_LLM_KEY="sk-..."
ast run "任务描述" --mode assist --runtime openai-compatible \
  --provider-protocol anthropic-messages \
  --provider-endpoint "<完整请求 URL>" --provider-model "<model-id>" \
  --provider-api-key-env MY_LLM_KEY --json

# 纯对话（无工具调用/无产物时豁免完成控制事件；不可用来给写入任务绕过完成门禁）
ast run "只聊一句想法" --mode assist --runtime openai-compatible \
  --provider-endpoint "<完整请求 URL>" --provider-model "<model-id>" \
  --provider-api-key-env MY_LLM_KEY --conversation --json

# Ponder 只读问答（不建 mission，直接输出 answer）
ast run "只读看看项目结构" --mode ponder --runtime mock --json
```

**headless `run` 强制 `--json`**：`executeRunCommand` 开头硬检查 `if (!options.isJsonOutput)` 报 `headless run 必须使用 --json（或 TTY 下使用 TUI）` 并以退出码 **2** 结束（`run-command.ts` 代码核实）。而直接裸跑 `node dist/cli.js`（不带任何子命令）会尝试加载 TUI 模块 `./cli/tui.js`，公开构建不含该模块，stderr 提示「此构建不含终端 UI…」并以退出码 **2** 结束（`cli.tsx` 与 `dist/` 产物实测核实）。

其他已核实选项（`run --help`）：
- `--model-planning`：启用模型任务分解（缺省关闭，单节点执行）。开启后规划失败会按代码逻辑显式降级单节点并记录原因。
- `--timeout-seconds <seconds>`：**等待任务终态的 CLI 上限秒数**；缺省不设固定上限。超时后返回的 `status` 可能仍是 `running`（不是已取消）。
- `--provider-request-timeout-seconds <seconds>`：单次 Provider 请求超时秒数（默认 30）。
- `--perf-collect`：仅 `run` 支持的本进程性能样本采集（默认关闭；不建多余目录/定时器）。
- `--emit-execution-events` / `--no-emit-execution-events`：执行状态事件行写到 stdout 还是默认写 stderr / 完全关闭。默认 `--json` 时 stdout 契约保持干净。
- `--goal <goal-id>`、`--goal-enforce`、`--goal-require-completion`、`--goal-budget <count>`：把本次 mission 绑定到已有目标契约/目标门禁开关（见下文 `goal-mode`）。`--goal` 指向不存在的目标契约会导致提交被拒。
- `--sandbox-weak`：显式启用弱隔离（受限令牌 + Low IL，**写受限但读不设防**，仅强档不可用时选），CLI 会打开沙箱自动探测。

输出与退出码：`run` 的 JSON 含 `{ missionId, mode, status, prompt }`（若发生过权限裁决还含 `permissionAsk` 字段；`ponder` 输出 `{ mode: "ponder", status, answer, prompt }`）。只有 `status === "done"` 返回退出码 **0**（`ponder` 分支单独返回 0），`blocked`/`running` 等返回 **1**；提交被参数/门禁拒绝时返回 **2** 并打印 stderr 原因。

### 3.2 `status` 与 `cancel`

```bash
ast status --json                  # 全部 mission 概览（含 summary/taskChain 是否损坏、租约 lease 状态）
ast status <mission-id> --json     # 指定 mission（实测退出码 0）
ast cancel <mission-id> --json     # 取消 mission
```

`status` 带 `--json` 时返回 `missions` 与 `missionViews` 数组（字段含 `missionId`、`status`、`hasSummary`、`summaryCorrupted`、`hasTaskChain`、`taskChainCorrupted`、`pendingTaskCount`、`lease` 等）。

### 3.3 `resume` 与 `recover`（两个不同入口，别混）

| 命令 | 代码行为（核实 `commands.ts` / CLI 描述） |
|---|---|
| `ast resume <mission-id> [--json]` | 以 `assist` 模式引导启动：查 `taskChain`（没有任务链报「任务不存在」退出码 2）。**所有节点已 `done`** 时直接返回（文本 `already-complete` 或 JSON `{ status: "done", resumed: false }`，退出码 0）。有未完成节点时若原 mission 被别的进程活跃持有则拒绝重复调度；否则调 `resumeMission` 并等结果。注意该函数的非 JSON 分支在拿到最终状态后固定返回 0（而 `--json` 分支只有 `finalStatus === "done"` 才返回 0，其他返回 1）——脚本请用 `--json` 并看 `status` |
| `ast recover list [--json]` | 只读列出磁盘上的 mission（含损坏标记与租约） |
| `ast recover show <mission-id> [--json]` | 查询单个 mission 磁盘状态与可信检查点可用性 |
| `ast recover resume <mission-id> [--json]` | **只恢复安全节点**：不加 `--execute` 只做安全恢复/对账（需裁决项逐项 `blocked`，不默认允许） |
| `ast recover resume <mission-id> --execute [--json]` | 安全对账通过后才**真正续接** mission 完成未完成任务（会调用模型/执行工具） |
| `ast recover abandon <mission-id> [--json]` | 只关闭调度并保留可审计存档（**不删除数据**） |

### 3.4 断点续接（`continuation`）

产品推荐路径是 `breakpoints` + `resume`（显式断点驱动）；`status` 与 `request` 是实验性显式判定层（默认关闭）：

```bash
ast continuation breakpoints --conversation <conversationId> --json

# 下面 4 个 --breakpoint、--mission、--revision、--request 全部必填（.requiredOption）
ast continuation resume \
  --breakpoint <breakpointId> \
  --mission <missionId> \
  --revision <当前断点revision> \
  --request <幂等请求ID> \
  --json
```

幂等键 `--request` 断线重连复用同一个值；revision 防陈旧操作。实验分支 `continuation request` 必填 `--mission`、`--task`、`--expected-revision`。

## 4. 上下文预算与上下文生命周期

```bash
# 查看 / 设置全局上下文预算（0 = 保留决策库但本轮不自动注入全局记录；默认 4096）
ast config context-budget --json
ast config context-budget 8192 --json
ast config context-budget 0 --json
# 参数若非规范非负整数（如 "08" 或负数）会以退出码 2 拒绝

# 查看上下文关闭分组、待追认状态与预算
ast context status --json
ast context status --agent <agentId> --graph <graphId> --json

# 由真实装配事件复算上下文缓存与 token 指标
ast context metrics --json
```

### 4.1 结构化上下文回访 `context recall`

`--agent`、`--graph`、`--request` 三个**全部必填**（`requiredOption`）。`--request` 是符合 `contextRecallRequestSchema`（`schemaVersion: 1`，`.strict()` 不多字段）的 JSON：

```bash
ast context recall \
  --agent "<调用者 agentInstanceId>" \
  --graph "<上下文图 graphId>" \
  --request '{"schemaVersion":1,"requestId":"req-1","taskExecutionId":"task-exec-1","contextNodeIdentifier":"node-1","nodeRevision":1,"reasonCode":"user-new-requirement","requiredInformation":"需要该节点关闭前的关键结论","maximumTokenCount":1000}' \
  --json
```

- `schemaVersion` 固定 `1`（`CONTEXT_RECALL_REQUEST_SCHEMA_VERSION`）。
- `reasonCode` 枚举值（代码常量 `CONTEXT_RECALL_REASON_CODES`）：`user-new-requirement`、`dependency-real-change`、`human-rejection`、`global-decision-missing`、`capsule-insufficient`、`model-repeat-request`。
- `nodeRevision` 和 `maximumTokenCount` 必须是**正整数**；调用者身份虽然由 `--agent` 指定给控制面查询，但 Agent 模型在会话内调用 `recallClosedContext` 工具时身份由 harness 注入、不能自填。
- `context transaction <mission-id> <task-id>`：`--agent` 必填（owner agentInstanceId）；默认只读对账，加 `--replay` 幂等补齐缺口时还必须给 `--description` 与 `--summary`（只补齐缺口，不重复、不覆盖旧产物）。

## 5. Agent 结构、直投、指令窗口与运行中指导

```bash
# 只读四层 Agent 结构与路由通道
ast agent-tree --json

# 小型明确任务直投具体次级 Agent（不经过主 Agent 模型规划）—— 4 个选项全必填
ast direct-dispatch \
  --target <已存在的次级 agentInstanceId> \
  --scope "本次只允许改动的有界范围说明" \
  --instruction "用户原始任务指令原文" \
  --acceptance "可核对的验收标准" \
  --json
```

`direct-dispatch` 其他参数：`--anchor <task-id>`（插在某任务后）、`--context-hash`（可重复的附件哈希）、`--force <text>`（不符合直投资格时给出确认文本仍强制投递）。直投只绕过主 Agent 重复规划，不建立用户—次级独立对话。

### 5.1 指令窗口（`instruction`）

```bash
# 接收一条用户指令进入窗口（--idempotency-key 必填；窗口上限默认 3，超出排队不丢弃）
ast instruction accept "整理今天的变更日志" --idempotency-key user-inst-001 --json

ast instruction list --json

# 评估三分钟处理期限（--idempotency-key 必填；按实际状态加门禁标志）
ast instruction deadline --idempotency-key user-inst-001 --awaiting-permission --json
```

`--awaiting-clarification`、`--awaiting-permission`、`--resting`、`--user-stopped`、`--long-subordinate-task` 是给期限判定的显式状态输入（如计划休息中、用户已停止、有长下级任务在途），期限超期会如实报告，不伪报已派发。

### 5.2 运行中指导（`guide`）

```bash
# 提交指导（--mission 和 --task 均必填；受理 ≠ 已应用，在安全点应用）
# --tier: record-only | safe-point-guidance（默认）| gate-and-request-pause
ast guide submit "接下来优先补回归测试" --mission <missionId> --task <taskId> --json

# 查看指导接收/应用状态：guide status 参数是 --guidance <guidanceId>（可省略）
ast guide status --json

# 追加/修订/新建任务（--mission 必填；--intent 取 append | revise | new-task）
ast guide change "改成先跑最小复现" --mission <missionId> --task <taskId> --intent revise --json

ast guide history --task <taskId> --json        # history 的 --task 必填
```

## 6. 目标模式（`goal-mode`）——注意它**有写入口**

> **纠正旧文档**：`docs/DEVELOPER_GUIDE.md` §4.5 称 `goal-mode`「不提供写入口，创建契约/激活目标由宿主 API 调用」，这与代码不符。`goal-mode --help` 里明确注册了 `propose`、`confirm`、`map`、`replan`、`reconcile-task`、`reconcile`、`recompute`、`invalidate`、`bind` 多个写/推进命令。

```bash
ast goal-mode status --json
ast goal-mode status --goal <goal-id> --json     # 目标无状态时帮助注明退出码 2

# 1) 提案（--source 必填；--file 给 JSON 文件或缺省从 stdin 读；--ttl-seconds 默认 1800）
# 下面这份完整 draft JSON 已实测 propose → confirm → status 全链退出码 0：
printf '%s' '{"objectiveText":"让构建测试稳定通过","requirements":[{"requirementIdentifier":"r1","description":"单测全绿","weight":1,"completionPredicateKind":"deterministic-check"}],"scope":{"projectIdentifiers":["workspace"],"allowedToolNames":null},"nonViolableInvariants":["tool.permission-denied"],"resourceLimits":{"maximumToolCalls":100,"maximumWallClockSeconds":600,"maximumCostUnits":null},"deadlineIso":null,"pauseConditions":[]}' \
  | ast goal-mode propose --source user-msg-1 --json

# 2) 用户显式确认（--goal、--owner 必填，--yes 标志必给）
ast goal-mode confirm <proposal-id> --goal goal-tut-1 --owner user-1 --yes --json

# 3) 查看该目标状态（无契约时退出码 2，返回 JSON status: goal-not-found）
ast goal-mode status --goal goal-tut-1 --json

# 把既有 mission 绑定到目标（--goal 必填；只做事后绑定不改本次派发结论）
ast goal-mode bind <mission-id> --goal <goal-id> --json

# 只读诊断：最近派发判定（有界 200 条不含正文）与不变量违规（--goal 必填）
ast goal-mode verdicts --json
ast goal-mode violations --goal <goal-id> --json
```

`map` 必填 `--goal --requirement --tasks`；`replan` 必填 `--goal --note`；`recompute` 必填 `--goal --mission`；`invalidate` 必填 `--goal --requirement --reason`。目标模式写权限与激活本身有边界：激活目标模式不会自动给模型分配 `proposeGoal` 工具（它必须由任务工具子集显式分配且走权限裁决）。

## 7. 诊断、观测与用量（分清「读」与「探针写」）

```bash
ast doctor --json                         # 默认做可写性探针（临时创建/删除文件），输出 health 与 checks
ast doctor --errors --json                # 只读错误汇总（帮助注明：不执行进程、不联网、不写文件）
ast doctor --bundle --json                # 只读脱敏诊断包预览，不落盘
ast doctor --provider <provider-id> --json # 只报告该 Provider 配置/凭据引用/支持等级（不探测网络）

ast sandbox self-check --json             # 只读受控执行验收记录（OS/架构/后端/可执行性；不启动业务进程）

# 本地只读账目/样本复算（不冒充官方余额/不夸大）
ast usage overview --json
ast perf overview --json
ast obs perf --json
ast obs process --json
ast obs diag --json

# 实验性诊断聚类：默认关闭，需 --enable（退出码见 SIMILARITY_EXIT_CODES）
ast similarity status --enable            # similarity 顶层没有 --json 选项
```

注：`similarity` 顶层选项是 `--project`、`--group`、`--verdict`、`--note`、`--enable`（没有 `--json`），位置参数 `<subcommand>` 取 `status|build|list|inspect|find-related|feedback`。专用退出码：功能未启用 `3`、无快照 `4`、参数错误 `2`、权限拒绝 `5`、成功 `0`。

## 8. 其他常用只读查询与小工具组

| 目的 | 已核实命令示例（`--json` 可用性以参考页为准） |
|---|---|
| 查项目冷启动/重定位状态 | `ast project status --project <id> --root <路径> --json`（`--project`/`--root` 必填）；`ast project entry --project <id> --root <路径>`（阻断退出码 3） |
| 查模型预设列表 | `ast preset list --json`（列出内置 + 自定义预设） |
| 查 Agent 树/协作拓扑/收件箱 | `ast agent-tree --json`；`ast collaboration status --json`；`ast inbox list --recipient <agentId> --json`（`--recipient` 必填；空 ≠ 无消息） |
| 协作发请求 | `ast collaboration send --from <发送者agentId> --to <收件人agentId> --task <任务ID> --summary <摘要> --json`（四项全必填；同项目自动登记默认关系，跨项目须 `--authorization`） |
| 跨项目记录查询 | `ast cross-project list [--source-project ...] [--target-project ...] [--agent ...] --json`（只读）。`cross-project read` / `import-copy` 是真实读取/写出，绑定授权 ID、revision、参数哈希等大量必填选项，务必照 [CLI 参考](../reference/cli.md) 完整传入 |
| 工具包版本查询/管理 | 只读：`ast tool-package list --state-dir <dir>`、`describe <pkg-id>`、`status <pkg-id>`；写操作：`enable`/`disable`/`upgrade`（含新副作用须 `--reauthorization-record`）/`rollback`/`recover`/`authorize-upgrade`（升级签发与执行分离） |
| MCP stdio 桥服务 | `ast mcp serve --runtime mock`（换行分隔 JSON-RPC，stdout 仅 MCP 消息；缺省 `<state>/mcp/egress-authorizations.json` 无绑定即拒绝工具调用；走真实 Provider 需 `--runtime openai-compatible` + 端点模型） |
| 任务图/扫描记录/两套账 | `ast graph-changes --mission <id> --json`（`--mission` 必填）；`ast scan-records --recent 20 --json`（结论不含正文）；`ast task-ledger status --mission <id>` |
| 沙箱执行进程查询 | 门面 `queryProcessExecution` / `queryProcessExecutionOutput`（CLI 无顶层 process 查询命令；`processExecution` 是模型工具，按 action `start/status/readOutput/cancel` 调用） |
| 反馈死信/秘书/引导/事件/并发冲突 | `ast feedback-outbox list`；`ast secretary status`；`ast onboarding status`；`ast event status`；`ast concurrent status` |
