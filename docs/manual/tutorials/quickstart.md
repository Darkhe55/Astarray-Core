# 教程：从安装到第一个 Agent 任务与运行历史

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇带你完整走通一条最小闭环：**安装构建 → 隔离数据目录 → 配置模型凭据 → 运行第一个 Agent 任务 → 查看状态与运行历史**。文中命令序列已在本机 `dist/cli.js` 上实跑验证。

- 如果暂时不想配置 API Key：跟着第 1、2、4、5 步走 `--runtime mock` 路径（mock 不调用外部模型、不花额度）。
- 如果有 OpenAI 兼容接口的模型：从第 3 步开始配真实凭据并跑真实模型任务。

## 0. 前置条件与 shell 约定

- Node.js **≥ 20**（`package.json` `engines.node: ">=20"`；CI Linux 覆盖 Node 20 和 22）。
- 以下代码块用 **bash** 语法。Windows PowerShell 用户对应写法：
  - bash `export ASTARRAY_DATA_DIR="..."` ↔ PowerShell `$env:ASTARRAY_DATA_DIR = "..."`；
  - bash `ast() { node dist/cli.js "$@"; }` ↔ PowerShell 可直接把下文 `ast` 替换为 `node dist/cli.js`（或在当前会话定义 `function ast { node dist/cli.js @args }`）。

## 1. 获取源码、安装依赖并构建

在 `Astarray-Core` 目录下执行：

```bash
npm ci
npm run build
node dist/cli.js --version
```

说明（均经 `package.json` / 实测核实）：
- `npm run build` 就是 `tsup`，产出 ESM 文件 `dist/cli.js` 与 SDK 入口 `dist/public-sdk.js` 及 `.d.ts`。
- 如果之后要打包 npm tarball 并全局安装，见 [CLI 常用操作](../how-to/cli-daily-operations.md)。`npm pack` 会先执行 `prepack`（`typecheck`、`lint`、`build`、`test:serial`），耗时长于 `npm run build`，新手首次尝试不必跑。
- **本仓公开构建不含 Web GUI/桌面版**：`node dist/cli.js gui` 会输出 `此构建不含 Web GUI。请改用 --json 命令。` 并以退出码 1 结束，不要用 `gui` 判断安装失败。

## 2. 隔离数据与状态目录（避免污染本机真实数据）

Astarray 的状态目录**默认不在当前工作目录的 `.astarray/`**（旧 README 该说法与代码不符）。代码里 `defaultStateDirectory()` 直接调用 `astarrayStateDirectory()`（`packages/core/src/infra/user-data-paths.ts`）：

- Windows 默认：`%LOCALAPPDATA%\Astarray\state`；
- macOS 默认：`~/Library/Application Support/Astarray/state`；
- Linux 默认：`${XDG_DATA_HOME:-~/.local/share}/astarray/state`；
- 环境变量 **`ASTARRAY_DATA_DIR`** 可覆盖基础数据目录（注意：**实际 `stateDirectory` 是其下的 `state/` 子目录**，即 `<ASTARRAY_DATA_DIR>/state`）。只有在 Vitest 测试环境（`VITEST=true`）下才回退到 `<cwd>/.astarray`。

本教程显式指定一个隔离目录：

```bash
export ASTARRAY_DATA_DIR="$(mktemp -d)/astarray-tutorial"
echo "实际状态目录将是：$ASTARRAY_DATA_DIR/state"

# 定义简短函数，后续命令里的 ast 等价于 node dist/cli.js
ast() { node dist/cli.js "$@"; }

ast doctor --json
```

预期看到 `health: "ok"`、状态目录可写（`stateDirectoryWritable: true`）等 JSON 输出（`doctor` 的可写性检查会临时创建并删除探针文件）。如果项目工作区是你希望 agent 操作的项目文件夹，请在教程里**另建一个练习文件夹并 `cd` 进去**执行后续 `run`：因为 CLI `run` 把 `process.cwd()` 传给 `workspaceRootPath`（`run-command.ts` 核实）。

## 3. 配置模型与凭据

CLI 支持两种运行时（`--runtime`）与三种协议（`--provider-protocol`）：

- `--runtime` 取值：`mock`（离线默认）或 `openai-compatible`（这个值是 CLI 对「真实 Provider 运行时」的命名，传给门面后对应 `runtime: "provider"`）。
- `--provider-protocol` 取值：`openai-compatible`（默认）、`anthropic-messages`、`gemini-interactions`。（`run --help` 漏写了 `gemini-interactions`，但 `runtime-selection.ts` 明确支持。）

### 方式 A（推荐）：写入受保护凭据引用，不落命令行参数

`config provider credential-set` **只从 STDIN 读取 JSON**，格式必须是 `{ "referenceId": "<非空ID>", "baseUrl": "<http/https URL>", "apiKey": "<非空key>" }`，额外用命令行传 key 会报用法错误。

```bash
# 把示例值换成你的真实端点完整请求 URL、模型 key。
# openai-compatible 协议下 baseUrl 会被当完整 POST URL 逐字使用，不会自动补 /chat/completions。
printf '%s' '{"referenceId":"tut-cred","baseUrl":"https://your-endpoint.example/v1/chat/completions","apiKey":"sk-replace-me"}' \
  | ast config provider credential-set --json

ast config provider list --json
```

`credential-set` 的 JSON 回执只返回 `referenceId`、`endpointHost`（主机名，不显示路径与 query）、`apiKeyPresent` 和 `credentialFilePath`，不回显密钥。

### 方式 B：环境变量放 API Key

```bash
export ASTARRAY_PROVIDER_API_KEY="sk-replace-me"
# 或自定义变量名，配合 --provider-api-key-env <变量名>
```

> **凭据落盘事实（务必知晓）**：CLI 的 `FileProviderCredentialStore` 把引用写在 `<stateDirectory>/providers/provider-credentials.json`。**这是本地 JSON 明文存储**（不是加密密钥库）：POSIX 下以 `0o600` 权限写临时文件后原子 rename；覆盖前会复制 `.bak`（`.bak` 也可能保留旧密钥）。不要把状态目录放进 Git 仓库提交。

## 4. 运行第一个 Agent 任务

### 4.1 离线 mock 任务（零外部调用，已实跑）

```bash
ast run "验证本地任务流程" --mode assist --runtime mock --json
```

预期 stdout（`missionId` 后缀随机）：

```json
{
  "missionId": "mission-xxxxxxxx",
  "mode": "assist",
  "status": "done",
  "prompt": "验证本地任务流程"
}
```

记下返回的 `missionId` 供下一步使用：

```bash
MID="把上面输出的 missionId 粘到这里"
```

mock 路径说明：worker 默认用 `ScriptedRuntime` 输出 `（mock 执行器）` 并完成任务；`useFeedbackProcess` 在 mock 下为 `false`（进程内）。**未接真实模型时，主 Agent 对话回合**的默认 `mainRuntimeFactory` 则刻意返回零文本 `error`（不伪造「任务已受理」气泡），这与 worker 的 mock 执行是两回事。

### 4.2 真实模型任务（凭据引用路径）

把 `<model-id>` 换成你的模型名：

```bash
ast run "用一句话总结当前目录里这个项目的用途" \
  --mode assist \
  --runtime openai-compatible \
  --provider-model "<model-id>" \
  --provider-credential-reference "tut-cred" \
  --provider-request-timeout-seconds 120 \
  --json
```

端点与参数优先级（源码核实 `runtime-selection.ts` / `provider-runtime-registry.ts`）：
- 同时给了 `--provider-endpoint` 与 `--provider-credential-reference` 时，**显式 `--provider-endpoint` 优先**；不给 `--provider-endpoint` 才用凭据里的 `baseUrl`。
- 如果不走凭据引用（方式 B 环境变量），必须显式给 `--provider-endpoint` 与 `--provider-model`，API Key 读 `--provider-api-key-env`（未传时默认读 `ASTARRAY_PROVIDER_API_KEY`）。
- `--provider-request-timeout-seconds` 控制**单次 Provider 请求超时**（默认 30 秒，长推理模型建议调大）；`--timeout-seconds` 是 **CLI 等待任务的上限秒数**，不是自动杀进程的超时。
- `--model-planning` 默认关闭：未开启时 `run` 以单节点任务执行；开启后由规划模型产出多节点分解（`isModelTaskPlanningEnabled`）。

**完成控制事件约定（真实 Provider 的默认门禁）**：真实运行时 `requireCompletionControlEvent` 为 `true`（`--conversation` 除外）。普通执行任务的模型需要在最终回复末行输出带精确参数的完成标记（系统 prompt 会把该任务对应的 `completionEventPayload` JSON 模板交给模型）：

```text
ASTARRAY_TASK_COMPLETION_V1 {"taskExecutionId":"...","completionAttemptId":"...","completedTaskIdentifiers":["T-001"],"claimedStatus":"complete","taskSequenceRevision":...}
```

若模型只回复散文而不带该标记且未满足对话豁免，本地门禁判不通过、做 1 次有界重试后把任务落为 `blocked`（我们实测用只回散文的本地假服务跑非 `--conversation` 任务时，退出码为 1、`status: "blocked"`）。如果只是无工具/无产物的纯问答，可加 `--conversation` 豁免该门禁（我们实测假服务回纯文本 + `--conversation` 返回 `status: "done"`、退出码 0）。

### 4.3 Ponder 只读模式

```bash
ast run "只读概括这个目录" --mode ponder --runtime mock --json
```

Ponder 不产生 mission，直接返回 `{ mode: "ponder", status: "done", answer: ..., prompt: ... }`（`run-command.ts` 代码核实）。只读白名单工具见解释卷「权限裁决链路」。

## 5. 查看任务状态、运行历史与摘要

以下 6 条命令均已在同一 mock mission 上实测退出码为 0：

```bash
# 查看全部 mission 列表 / 指定单个 mission 的详情
ast status --json
ast status "$MID" --json

# 运行历史列表与详情（注意：默认隐藏过程说明 model-note！）
ast history list --json
ast history show --mission "$MID" --json
ast history show --mission "$MID" --show-process-explanations --json
```

为什么第 4 条 `history show` 可能看到 `"entries": []`：代码默认把过程说明（`model-note`）和推理说明隐藏（返回里有 `hiddenEventCount`、`storedEventCount` 和提示 `notice`）。加上 `--show-process-explanations` 后就能看到 `detailText`（例如真实 Provider 测试中的模型回复文本）。

再试摘要构建与读取（由工作存档生成，实测可用）：

```bash
ast summary build "$MID" --json
ast summary list --json
ast summary show "$MID" --json
# 想展开更多细节层级：summary | outline | section | detail（默认 summary）
ast summary show "$MID" --level detail --json
```

更多导出与诊断（如 `obs export` 诊断证据包、跨 session 权限导出、只读备份存档）见 [导出记忆与项目历史](../how-to/export-memory-and-history.md)。

## 6. 收尾与常见坑

- CLI `run` 每次执行结束在 `finally` 里会调用 `application.shutdown()`（带 5 秒有界等待）回收子进程，不需要手动杀后台进程。
- 如果你改了 `ASTARRAY_DATA_DIR` 却查不到刚才的 mission，先检查两次命令的 `ASTARRAY_DATA_DIR` 是否一致——状态目录不一致是最常见的「mission 找不到」原因（报 `mission-not-found` 或 `status` 列表为空）。
- 遇到报错先看 [错误码表](../reference/error-codes.md)（如 `provider-auth-failed`、`provider-endpoint-not-found`、`permission-ask-pending`）。

继续阅读：[CLI 常用操作](../how-to/cli-daily-operations.md) · [权限与审批](../how-to/permissions-and-approvals.md) · [层级与任务循环原理](../explanation/hierarchy-and-task-loop.md)
