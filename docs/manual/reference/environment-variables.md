# 环境变量参考

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

## 1. 数据与状态目录定位（最常搞错的一组）

CLI 的 `defaultStateDirectory()`（`packages/tui/src/cli/run-command.ts`）调用 `astarrayStateDirectory()`（`packages/core/src/infra/user-data-paths.ts`）。这两个函数通过 `environment: NodeJS.ProcessEnv = process.env` 参数读取下列键：

| 环境变量 | 默认值 / 平台规则 | 实际作用与代码出处 |
|---|---|---|
| `ASTARRAY_DATA_DIR` | 未设（空串视同未设） | **覆盖基础数据目录**：`astarrayDataDirectory()` 返回 `path.resolve(ASTARRAY_DATA_DIR)`；主进程 `astarrayStateDirectory()` 再拼 `/state` 子目录作为 `stateDirectory`。所以设 `ASTARRAY_DATA_DIR=/foo` 后实际状态目录是 **`/foo/state`**，不是 `/foo` 本身 |
| `LOCALAPPDATA` | 未设时回退 `<os.homedir()>/AppData/Local` | 仅 Windows：默认数据目录为 `<LOCALAPPDATA>/Astarray`（不含 `state` 子目录，`state` 由 `astarrayStateDirectory` 拼接） |
| `XDG_DATA_HOME` | 未设时回退 `~/.local/share` | 仅 Linux：默认数据目录为 `<XDG_DATA_HOME>/astarray` |
| `VITEST` | 非 `true`/`1` | 测试专用兼容分支：当 `VITEST=true` 或 `"1"` 且未设 `ASTARRAY_DATA_DIR` 时，`astarrayDataDirectory()` 直接返回 `<process.cwd()>/.astarray`（`stateDirectory` 不加 `/state`）。普通用户不要手工设 |

平台默认完整 `stateDirectory` 对照：

- **Windows**：`%LOCALAPPDATA%\Astarray\state`（缺省 `LOCALAPPDATA` 时为 `<homedir>/AppData/Local/Astarray/state`）；
- **macOS**：`~/Library/Application Support/Astarray/state`（通过 `os.homedir()` 取用户主目录）；
- **Linux**：`${XDG_DATA_HOME:-~/.local/share}/astarray/state`。

> **旧 README / 旧文档矛盾点**：根 `README.md`「状态、恢复与其他入口」一节写「状态默认存放于工作目录的 `.astarray/`」，只对 Vitest 测试分支成立，**普通 CLI 默认在平台用户数据目录下的 `Astarray/state`**（或 `astarray` 小写目录的 Linux 对应位置）。本手册不修改旧文档，仅在此更正并记入 [矛盾点清单](../explanation/legacy-docs-contradictions.md)。

### 一个容易误用但**不是**主 CLI 状态目录开关的变量

| 环境变量 | 读取位置 | 真实用途 |
|---|---|---|
| `ASTARRAY_STATE_DIRECTORY` | `packages/core/src/feedback-process/child-bootstrap.ts`（第 18 行） | **仅反馈子进程入口**用作 `defaultBaseDirectory` 的缺省回退（`?? ".astarray"`）。主 CLI 进程算 `defaultStateDirectory()` **不读它**。想让 CLI 换状态目录请用 `ASTARRAY_DATA_DIR` |

## 2. Provider 凭据、身份与 MCP 相关

| 环境变量 | 缺省行为（代码核实） | 读取位置与说明 |
|---|---|---|
| `ASTARRAY_PROVIDER_API_KEY` | 若该变量在 `process.env` 中不存在，代码回退 `apiKey = "local-no-auth-required"` | `tui/src/cli/runtime-selection.ts`：`--provider-api-key-env` 未传时把变量名默认设为 `"ASTARRAY_PROVIDER_API_KEY"`，再执行 `process.env[变量名] ?? "local-no-auth-required"`。含义：本地免鉴权假服务不设 key 也能连上；连真实云厂商忘设 key 会带着占位串请求，可能报 `provider-auth-failed` |
| `<你自定义的变量名>` | 由 `--provider-api-key-env <变量名>` 指定 | 用 `--provider-api-key-env MY_LLM_KEY` 时读的是 `process.env["MY_LLM_KEY"]`，此时与 `ASTARRAY_PROVIDER_API_KEY` 无关。密钥经此路径只在内存流转，不落凭据 JSON、不回显 |
| `ASTARRAY_AUTHENTICATED_USER_ID` | 未设则回退 `null` | `tui/src/cli/continuation-command.ts`：当调用方未显式传 `principalIdentifier` 时用作主体标识回退。不是通用「登录凭证」，只是本地主体 ID 字符串 |
| `ASTARRAY_MCP_PRINCIPAL` | 未设时默认 `"external-harness:stdio"` | `tui/src/cli/commands.ts`：MCP stdio 桥的请求主体标识默认值 |
| `ASTARRAY_MCP_CONNECTION_ID` | 未设（空串）时用桥接会话自身的 `sessionIdentifier` | `tui/src/cli/commands.ts`（约 3953–3958 行）：RELEASE-01-01 连接标识；宿主可预置稳定连接 ID，以便在 `<state>/mcp/egress-authorizations.json` 里提前写好授权绑定（缺省策略是**无绑定即拒绝工具调用**） |

> **与 `credential-set` 的关系**：`config provider credential-set` **只读 STDIN JSON**，明文 key 不许通过命令行或环境变量传给该命令。所以「设了 `ASTARRAY_PROVIDER_API_KEY` 再跑 `credential-set`」不会把 key 喂进去；要给引用库写 key 必须走 STDIN。而 `run` 用 `--provider-api-key-env` / `ASTARRAY_PROVIDER_API_KEY` 时则不需要 `credential-set`。

## 3. 原始请求日志、SSE 与 Trace 诊断开关

| 环境变量 | 默认值与触发条件（代码核实） | 作用与注意 |
|---|---|---|
| `ASTARRAY_RAW_EXCHANGE_LOG` | **默认开启**：仅 `provider` 模式下检查 `!== "0"` 就安装 `RawExchangeStore` | 在 `<stateDirectory>/devtools/raw-exchanges/*.jsonl` 落原始 Provider 请求/返回记录（带敏感控制与有界保留；采集失败吞异常不影响模型请求）。**隐私敏感：会包含 prompt 与响应正文**。不想落盘就设 `ASTARRAY_RAW_EXCHANGE_LOG=0`（`public-sdk.ts` 约 2051–2061 行） |
| `ASTARRAY_RAW_EXCHANGE_RETENTION_DAYS` | 缺省 **14** 天；非正整数或非法字符串回退缺省值 | `raw-exchange-store.ts` 保留天数覆盖（须正整数才生效；`options.retentionDays` 显式传入时优先于环境变量）。`RawExchangeStore` 还有总大小上限默认 256MB |
| `ASTARRAY_DEBUG_SSE` | 仅 `=== "1"` 时开启 | `openai-compatible-runtime.ts`：SSE 调试日志开关。排查协议帧问题时临时开启 |
| `ASTARRAY_TRACE_COMPLETION` | 仅 `=== "1"` | `worker-agent.ts` 构造函数：往 stderr 打一行 `[WCOMP]` 完成门禁配置诊断行 |
| `ASTARRAY_TRACE_MISSION_STATUS` | 仅 `=== "1"` | `mission-manager.ts` / `mission-orchestrator.ts`：mission 状态迁移 trace 输出（内部诊断） |
| `ASTARRAY_TRACE_GROUPKIND` | 仅 `=== "1"` | `mission-orchestrator.ts`：任务组 kind 诊断 trace |
| `ASTARRAY_TRACE_GRAPH` | 仅 `=== "1"` | `dag-scheduler.ts`：DAG 调度图诊断 trace |

## 4. 子进程内部标志（不要手工设置）

| 环境变量 | 作用（代码位置） |
|---|---|
| `ASTARRAY_FEEDBACK_CHILD` | `feedback-process/child-bootstrap.ts`：仅当 `=== "1"` 且 `typeof process.send === "function"` 时才在该子进程里启动 `runFeedbackProcessEntry`。这是主进程 fork 反馈子进程时设置的门禁标志；用户在 shell 里乱设不会改变主 CLI 的运行模型 |

> 命名撞车提醒：源码里有很多 `ASTARRAY_*` 字符串其实**不是环境变量**，而是消息/协议类型或标记前缀，例如 `ASTARRAY_TASK_COMPLETION_V1`（完成控制事件标记行前缀）、`ASTARRAY_TOOL_HELP_REQUEST_V1`（工具说明回访消息类型）、`ASTARRAY_CONTEXT_RECALL_REQUEST_V1`（上下文回访 schema 协议名）。看到 `ASTARRAY_` 开头的字符串不要默认当成环境变量去 `export`。

## 5. shell 设置示例

```bash
# bash（隔离一次演示的数据根，实际状态目录为 /tmp/my-ast-run/state）
export ASTARRAY_DATA_DIR=/tmp/my-ast-run
export ASTARRAY_PROVIDER_API_KEY="sk-..."
# 生产隐私敏感时可关闭原始请求正文落盘：
export ASTARRAY_RAW_EXCHANGE_LOG=0
node dist/cli.js run "测试" --mode assist --runtime mock --json
```

```powershell
# PowerShell 等价写法
$env:ASTARRAY_DATA_DIR = "D:\temp\my-ast-run"
$env:ASTARRAY_PROVIDER_API_KEY = "sk-..."
$env:ASTARRAY_RAW_EXCHANGE_LOG = "0"
node dist/cli.js run "测试" --mode assist --runtime mock --json
```
