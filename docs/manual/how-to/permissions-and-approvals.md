# 如何配置权限组与处理审批

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

本篇对应四个常见任务：**管理权限组**、**处理 `permission-ask` 审批**、**使用安装开关与安装审批**、**用文件夹授权扩展访问范围**。所有 CLI 命令与参数均核实自 `--help`、`commands.ts` 与 `policy-wrapper.ts`；其中权限组全流程已实跑验证。

## 1. 权限模型速览（与旧文档不同的代码事实）

- 三态值是 `deny` / `ask` / `allow`。内置权限组三个：`ponder`（思索）、`assist`（协同）、`devolve`（放权）。
- 生产 worker 工具端口默认走 `ConfigurablePermissionPolicyEngine`（`useConfigurablePermissionProfileEngine: true`），裁决单位是 **权限能力目录 v3** 的 `capabilityId`（见 [权限能力目录 v3](../reference/permission-capabilities.md)），**不是**简单的「`readonly` 直接 allow、`restricted` 全 ask」类别表。
- 旧 `architecture.md` 写的「`readonly` 直接 allow / `restricted` ask」只是回退路径 `PermissionDecider` 在 Assist 下的旧类别矩阵；在真实 worker 端口上，请按 capability 默认值和自定义 `toolDecisions` 理解权限（如 Assist 下 `project.read` 默认 allow，但 `createProjectFile` 所属 `project.create` 默认 ask，`replaceFileContent` 同时映射 `project.modify` 与 `project.destructive-mutate`（后者 Assist 默认 `deny`）→ 整体 `deny`）。

## 2. 权限组（`profile`）操作

`profile` 是认证用户控制面命令，不存在 `custom:` 之外的魔法字符串。`parseProfileReference` 的精确规则（`commands.ts`）：

- `assist` / `devolve` / `ponder` → 内置权限组；
- `custom:<id>` 或直接 `<id>`（如 `profile-e0705a80-...`）→ 自定义权限组；
- **不要传字面 `builtin`**——帮助文本虽写「builtin 或 profile ID」，代码会把 `"builtin"` 当成 `profileId: "builtin"` 的自定义组去查。

### 2.1 创建自定义组并逐项调整（实跑验证序列）

内置组只读不可直接改（`profile set-capability` 底层调用 `readCustomProfile`，对内置组报「权限组不存在」）。正确做法是从内置组派生自定义组：

```bash
# 1) 从 assist 克隆创建（--from 支持 blank / assist / devolve / ponder / custom:<id>，默认 blank）
ast profile create "strict-net" --from assist
# 输出示例：created profile-e0705a80-f5be-41ea-80d6-b253ee209401	strict-net

# 2) 记录返回的 profileId（形如 profile-<uuid>）
PID="profile-e0705a80-f5be-41ea-80d6-b253ee209401"

# 3) 调整某项能力三态（requirement：先 read 拿 revision 做 CAS，CLI 内部自动处理）
ast profile set-capability "$PID" network.read deny
ast profile set-capability "$PID" project.create ask

# 4) 查看公开详情（capabilityDecisions + 元数据）
ast profile show "$PID" --json

# 5) 切换当前使用的权限组（持久化到 <state>/settings/permission-profile-current.json）
ast profile switch "$PID"

# 6) 切回内置组（切换后才能删除自定义组）
ast profile switch assist
ast profile delete "$PID"
```

其他子命令（参数见 [CLI 参考](../reference/cli.md)）：
- `ast profile list --json`：分页列出（`--page` 默认 1，`--page-size` 默认 50），输出含 `currentSelection`。
- `ast profile rename <profileId> <newName>`：改名不改 ID；内置保留显示名 `Ponder`/`Assist`/`Devolve` 及中文名不能冒充（`BUILTIN_PROFILE_DISPLAY_NAMES` 也包含中文名）。
- `ast profile copy <profileId> <newName>`、`ast profile reset <profileId> --to assist`：复制与重置来源（`reset` 只作用于自定义组）。
- `ast profile delete <profileId>`：若它是当前使用组，删除会被拒绝，先 `profile switch assist` 切走。

### 2.2 导入 / 导出权限组

```bash
# 导出公开可配置字段（剥离内部字段；写 --out 前会先备份已有目标文件为 .bak）
ast profile export assist --out ./exported-assist.json
ast profile export "$PID" --out ./my-profile.json

# 导入公开配置（只接受可配置目录字段，由 CustomPermissionProfileController 校验）
ast profile import ./my-profile.json
```

规则细节（源码核实）：
- 导出/导入由 `CustomPermissionProfileController.exportProfile` 处理公开字段；`permissionProfileDocumentSchema` 中 `catalogVersion` 为整数，导入后会按目录规则建立/映射自定义组（不会覆盖内置组）。
- 持久化位置：自定义组在 `<stateDirectory>/permission-profiles/<sanitizeId>.json`（`schemaVersion: 1`），当前选中的组在 `<stateDirectory>/settings/permission-profile-current.json`。

### 2.3 项目/会话级覆盖（Scoped Settings）

除全局当前权限组外，系统还支持**项目级或会话级权限组覆盖**（`ScopedSettingsStore`），解析优先级为 **会话覆盖 > 项目覆盖 > 全局当前选择**（`resolveScopedPermissionOverride` 与 `resolveEffectivePermissionProfileReferenceNow` 核实）。

- SDK / 门面入口：`previewScopedPermissionChange` → `confirmScopedPermissionChange`（放宽类变更要求预览与确认绑定主体、参数与 revision，否则报 `permission-preview-*`）。CLI 顶层没有直接的 `scoped-permission` 写命令（只读相关在门面 `queryScopedSettings`）。

### 2.4 会话临时提升与关闭导出（`session`）

`session` 命令组给当前会话内的次级 Agent 临时放宽公开权限，**不改基础权限组文件，也不提升主 Agent**：

```bash
# 给某 session 下所有次级 Agent 临时 allow 某能力（可 --agent <agentInstanceId> 限定某个次级个体）
ast session elevate <sessionId> network.read allow --ttl-seconds 1800
# decision 只接受 allow|ask，且帮助与契约规定方向必须更宽

ast session elevation-list <sessionId> --json
ast session revoke-elevation <sessionId> <elevationId>

# 关闭会话：收敛 → 可选导出公开有效配置 → 无条件撤销该会话全部提升
ast session shutdown <sessionId> --export ./effective-permissions.json --json
```

> 关于「10 分钟 TTL」的准确区分：代码里有两套会话授权存储——旧 `SessionAuthorizationManager` 默认 `ASSIST_SESSION_AUTHORIZATION_TTL_MINUTES = 10`（10 分钟）；而生产 `PolicyWrapper` 主用的 `ConfigurablePermissionPolicyEngine.grantSessionAuthorization` 默认 `authorizationTtlSeconds = 600`（同为 600 秒 = 10 分钟），且额外绑定 `profileRevision`、`catalogVersion`、`parameterAuthorizationRevision` 与规范化参数哈希。`session elevate` 命令自身的 `--ttl-seconds` 缺省则是**不过期**（随撤销/关闭会话失效）。三者不要混为一谈。

## 3. 处理运行中的权限审批（`permission-ask`）

### 3.1 触发链路

当某次工具调用的能力裁决为 `ask`（例如 Assist 默认下调用 `processExecution` `start` 对应 `process.execute-sandboxed = ask`）：
1. `PolicyWrapper` 抛出 `DomainError("permission-ask-pending", "工具 <name> 需要用户裁决")`，工具不执行。
2. Worker 产生 `permission-ask` 升级消息；`run` 的 `onPermissionAskWithIdentity` 回调会把它登记到 `PermissionAskRequestStore`（与 GUI 共用请求存储和裁决状态机）。
3. `astarray run` 进入权限裁决循环：最多 **3 轮**（`MAXIMUM_ADJUDICATION_ROUNDS = 3`），每轮等待新询问窗口 **30 秒**（`PERMISSION_ASK_WAIT_MILLISECONDS = 30_000`）。

### 3.2 交互式输入与管道输入的真实行为

提示（写 stderr，不污染 `--json` 的 stdout）长这样：

```text
[权限裁决] 任务 T-001 请求调用受限工具 processExecution
  ...
  allow-once = 仅本次按上述精确参数授权；参数变化将失效需要重新裁决。
  输入 allow-once 授权 / 其他任意输入拒绝：
```

你的输入与结果（`permission-ask-adjudication.ts` 与 `run-command.ts` 核实）：

| 你给的输入 | 判定 | 效果与输出 |
|---|---|---|
| `allow-once`（前后空白去掉、大小写不敏感） | `allowed-once` | 先登记会话参数授权 + 作用域一次性授权，再发 `{"action":"unblock","taskId":...}` 让任务重跑；JSON 输出带 `"permissionAsk": "allowed-once"` |
| 其他任意文本（如 `deny`、`no`） | `denied` | 不授权、不继续；任务保持 `blocked`，JSON `permissionAsk: "denied"`，退出码 1 |
| stdin EOF / 无输入直到超时（单行读取上限 **120 秒**） | `requires-human-resubmission` | 不授权、不 unblock；任务保持 `blocked` 待人工处理，退出码 1 |
| 本次授权周期内同工具同逻辑参数且尚无副作用的再次询问 | 自动复用 | 不再问你一遍；若同路径已成功写入过，则判 `requires-human-resubmission`（防重放） |

管道输入是否支持？**支持，但注意细节**：`InteractivePermissionAskDecisionPort.hasDecisionInputChannel()` 代码写为 `process.stdin.isTTY !== true`（即非 TTY 管道也被视为输入通道，`isInteractive()` 对正常终端和管道都返回 `true`；这与 `permission-ask-adjudication.ts` 文件头「无 TTY 一律 fail-closed」的旧注释字面不完全一致）。因此可以管道喂入明确裁决：

```bash
# 显式管道提供一行裁决（必须是精确 allow-once）；不提供或给 EOF 则 fail-closed 不授权
echo "allow-once" | astarray run "需要受限权限的任务" --mode assist --json
```

无输入、关闭 stdin 或超时后，任务以 `status: "blocked"` 和退出码 1 结束。CLI 没有 `--yes` 自动全批准开关（源码注释明确「不含任何配置文件开关 --yes / 环境变量的自动放行路径」）。

### 3.3 非交互批处理（CI / 脚本）怎么少碰审批

不要期望 `--json` 自动批准一切。正确做法是事先由用户配置授权策略：
1. 用自定义权限组把需要的 `capabilityId` 设成 `allow`（`profile set-capability ... allow`），或者切到默认全 `allow` 的 `devolve`（仅限你能承担风险的隔离环境）；
2. 或者用参数级规则（见下节）对精确参数形态配置 `allow`/`ask`/`deny`，减少宽权限面；
3. 若任务因权限 `blocked`：排障后重提（`resume <mission-id>` 或 `recover resume <mission-id> --execute`），见 [CLI 常用操作](cli-daily-operations.md)。

### 3.4 上级 Agent 与项目惯例库裁决（先于用户收到请求发生）

在 `run` 收到询问之前，编排层已经有一条**授权裁决派发链**（代码位于 `orchestration/permission-adjudication-router.ts`、`permission-adjudication-dispatch.ts`、`model-permission-adjudication-provider.ts`、`permission-guidance-store.ts`）：

1. **惯例短路**：先查项目授权惯例库（`<stateDirectory>/permission-guidance/`）。同参数指纹（`sha256(toolName + "\n" + argumentsJson)`）有批准先例、无拒绝先例且 `permissionProfileRevision` 一致时，不做模型调用直接登记授权并下发 `unblock`。只有 `origin` 为 `"user-decision"`、`"superior-decision"` 或 `"user-instruction"`（用户授意时 `evidenceQuote` 必填）的真实记录才能写入惯例库，模型不能自行归纳造条目。
2. **逐级找覆盖上级**：沿创建链向上找第一个 `allowedToolNames`（或注入的授予工具名查询）覆盖请求工具的上级。覆盖范围未知（`null`）按不覆盖处理；链成环、超深或无人覆盖到主层 → 回退用户通道（fail-closed 回退用户，不回退放行）。
3. **窄模型裁决**：找到覆盖上级且裁决 provider 装配时，调用一次性窄模型裁决（默认 60s 预算、单轮、无工具描述符，带最多 8 条过滤惯例条目）。返回非法 JSON / 抛错 / `null` → 一律回退用户通道（fail-visible，不静默放行）。
   - 装配开关：`ApplicationRuntimeOptions.isSuperiorPermissionAdjudicationEnabled` **默认开启**（`!== false`），可传 `false` 关闭（`application-runtime.ts:5893` 核实）。

## 4. 参数级授权规则（`settings parameter-authorization`）

```bash
# 只读查看当前设置
ast settings parameter-authorization --json

# 设置某工具的统一效果或规则细分（语法：<工具名>:<统一效果>[:<规则ID>=<效果>,...]）
# 放宽权限（关闭总开关/细分开关等）必须加 --confirm（认证用户确认）
ast settings parameter-authorization --tool "replaceFileContent:ask" --json
ast settings parameter-authorization --disable-granularity --confirm --json
```

- 落盘文件：`<stateDirectory>/parameter-authorization-settings.json`（注意备份后缀是 **`.backup`** 而不是常见的 `.bak`）。
- **默认行为（不建文件）**：`readSettings()` 在文件不存在时返回「总开关与参数细分默认开启」，并且**只读查看不会创建文件**（避免区分不出「用户显式改过」）。
- 在权限引擎 `decide` 中，若参数规则命中，规则决定覆盖基础能力基线（例如基础 `allow` 也可能被参数规则判为 `ask`）；参数规则判 `ask` 同样进入会话授权查询。

## 5. 安装开关与安装审批

安装类调用**不走普通权限询问**，走独立安装流程（`AssistInstallationSettingsStore` / `InstallationGateGuard` / 环境提案门禁）。源码注释顺序：检测需要安装 → 询问是否已有可用资源（已有则只做只读兼容性验证复用）→ 没有则检查独立开关（默认 `false`）→ 开启后展示精确安装计划并逐次 `allow-once` 授权 → 执行前本地复检。

```bash
# 查看安装开关文件或开关命令（当前 CLI 通过显式设置命令写）
# install-enabled 参数只接受 true 或 false（大小写不敏感输入后规范化）
ast config install-enabled true
ast config install-enabled false
```

- 设置文件位置：`<stateDirectory>/settings/assist-installation.json`（`schemaVersion: 1`，`isAssistInstallationEnabled` 默认 `false`，单调 `revision`，有 `.bak`）。
- **开关开启 ≠ 授权**：开关为 `true` 只表示允许发起安装申请；每次安装仍需精确参数/来源/作用域绑定的 `allow-once`，不继承 10 分钟会话授权。开关只能由认证用户经设置控制面改，Agent/模型不能改。
- 沙箱环境本身还有独立门槛：`processExecution` 需要宿主已登记 `environmentIdentifier`（含 `executableIdentifiers` 映射和允许目录前缀）+ 可用沙箱后端，否则报 `execution-environment-not-found` / `execution-backend-unsupported`。

## 6. 文件夹授权（`folder`，扩展工作区可读/写根）

项目内操作以工作区根为界（工作区根包括项目所有文件夹，不只第一个——`projectWorkspaceRootsProvider`）。需要把额外文件夹纳入项目边界时走 `folder`（`FolderGrantStore`）：

```bash
# 1) 预览生成授权卡（不落库；--project 必填；--path 可重复出多张卡；--permission read-only|read-write，默认 read-only）
ast folder request --project <project-id> --path /abs/folder --permission read-write --include-subdirectories --json

# 2) 认证用户批准（必填：--project、--path、--grant-id、--revision；一张卡一个文件夹）
ast folder approve --project <project-id> --path /abs/folder \
  --permission read-write --include-subdirectories --duration until-revoked \
  --grant-id grant-001 --revision 1 --json

# 3) 执行前只读复检（必填：--project、--path、--revision；拒绝时退出码非 0）
ast folder check --project <project-id> --path /abs/folder/inside.txt --permission read-write --revision 1 --json

# 撤销（必填：--project、--grant-id、--reason；只影响之后操作，历史保留）
ast folder revoke --project <project-id> --grant-id grant-001 --reason "不再需要" --json
```

- 以上必填标记来自 `cli.tsx` 的 `.requiredOption`（commander `--help` 不会把必填标出来）。
- `--duration` 取值 `session`（默认）或 `until-revoked`；`--include-subdirectories` 默认不含子目录。`--revision` 是项目 revision（陈旧写入/变更后会被拒），可先经项目查询/上层控制面获取当前 revision。
- `PolicyWrapper` 的工作区边界 `WorkspaceBoundary` 会把未撤销且未过期的 FolderGrant 根并入 `additionalRootsProvider`（授权被撤销/过期后下一次解析立即失效）。

## 参考入口

- 全部 `profile` / `session` / `folder` / `settings` 选项见 [CLI 参考](../reference/cli.md)。
- 权限能力 ID 清单见 [权限能力目录 v3](../reference/permission-capabilities.md)。
- 权限报错（`permission-ask-*`、`permission-preview-*`、`tool-permission-denied`）见 [错误码表](../reference/error-codes.md)。
