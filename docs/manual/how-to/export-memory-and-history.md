# 如何查看与导出记忆、项目历史和会话配置

最后核实日期 2026-12-25 · 代码版本 `8da5a282`

Astarray 把「记忆/历史」分成几种**不同的数据**（对应不同存储和导出入口）。代码中没有一个叫 `export memory` 的单一命令；先确认你要导出的是哪一类，再选对应方式：

| 你要的东西 | 代码里的存储 | 查看 / 导出入口 |
|---|---|---|
| 模型交互与工具执行过程（工具调用/失败、说明文本） | `<state>/run-history/<missionId>.json`（`schemaVersion: 1`） | `ast history ...`（只读，不重放工具） |
| Agent 工作摘要与长期个体观察记录 | `work-archive.json` 与 `memory-archive.json`（见第 4 节） | `ast summary ...` 汇总发布；或直接只读备份原始 JSON（注意脱敏） |
| 权限组公开配置（给他人复用权限规则） | `<state>/permission-profiles/` | `ast profile export` / `ast profile import` |
| 会话当前有效权限配置（含临时提升结果） | 内存派生（基础 profile + 会话覆盖 + 个体提升） | `ast session shutdown <sessionId> --export <path>` |
| 诊断/故障证据包（给别人排查） | 诊断事件/样本库聚合 | `ast obs export`（本地文件）或 `ast doctor --bundle`（预览不落盘） |
| 远端同步失败后的代码工作快照 | 独立保全点（Git 对象/对象归档） | `ast preserve create` / `restore`（恢复到**新空目录**） |

> 通用定位提醒：下文命令多用 `defaultStateDirectory()`（平台标准状态目录，见 [环境变量参考](../reference/environment-variables.md)）。如果你用 `ASTARRAY_DATA_DIR` 启动过任务，执行这些命令时必须保持同一个 `ASTARRAY_DATA_DIR`。

## 1. 查看运行历史（`history`）

```bash
# 列出有运行历史的 mission（最近优先，分页：--page 默认 0 起，--page-size 默认 20，--after 游标）
ast history list --json

# 看某个 mission 的历史（必填 --mission）
# 默认隐藏过程说明（model-note 等）！加 --show-process-explanations 才显示文本说明
ast history show --mission <mission-id> --json
ast history show --mission <mission-id> --show-process-explanations --json

# 关键词过滤（纯子串、大小写不敏感，不当正则）与按种类过滤（--kind 可重复）
ast history show --mission <mission-id> --show-process-explanations \
  --kind model-note --kind tool-failure --search "超时" --json

# 游标翻页：把上一页返回的 nextCursor 传给 --cursor
ast history show --mission <mission-id> --page-size 20 --cursor <上页序号> --json

# 统计某工具从一次失败到下一次成功之间消耗的 token（只读复算）
ast history token-traces --mission <mission-id> --json
```

行为要点（`run-history-store.ts` 与 `cli.tsx` 核实）：
- `history show` 常见输出字段：`entries`（每条含 `sequenceNumber`、`kind`、`kindLabel`、`recordedAtIso`、`eventIdentifier`、`detailText`、`isPayloadUnreadable` 等）、`storedEventCount`、`eligibleEventCount`、`hiddenEventCount`、`nextCursor`。`isHiddenByDisplaySettings: true` 时不会展示。
- `--hide-run-history`、`--hide-tool-calls`、默认隐藏过程说明都**只隐藏显示、不删除文件**。找不到历史文件时命令退出码为 **1**（stderr 提示 `未找到该 mission 的运行历史`）。
- 事件种类 `kind`：`tool-call`、`tool-failure`、`model-note`、`reasoning-note`；另外 `--kind` 可传 `checkpoint` / `resume-boundary`，但它们在 `run-history-store.ts` 标了 `@deprecated`（2026-12-14 起不再产生新写入方，只为读取旧文件保留）。
- 记录本身写入前会统一脱敏，按 `eventIdentifier` 幂等去重；坏文件拒绝覆盖（标 `isCorrupted` 或 `invalid`）。

## 2. 生成与分页读取摘要（`summary`）

摘要适合「给人看的结构化阶段汇报」，比逐条历史紧凑：

```bash
# 把某个 mission 的工作存档汇总成摘要并原子发布（已实测退出码 0）
ast summary build <mission-id> --json

ast summary list --json

# 默认概览 summary；--level 可选 summary | outline | section | detail（默认 summary）
ast summary show <mission-id> --json
ast summary show <mission-id> --level outline --json

# 用 --chunk 展开具体章节（chunk identifier 从上一页返回结果里取）
ast summary show <mission-id> --level section --chunk <chunk-identifier> --json
# 单次返回单位上限（只裁剪本次返回，不改源文件）
ast summary show <mission-id> --level detail --max-return-units 50 --json

# 从外部来源（会话/报告/延后文件）发布摘要：三个选项均必填
# source-kind 取值 conversation | report | deferred-file（work-archive 走 build，不走 publish）
ast summary publish --source-kind report --source report-set-1 --payload ./turns.json --json
```

`--payload` JSON 文件形如 `{ "turns": [...] }`（以对应来源 kind 的校验为准，文件内容不合法会被拒绝）。

## 3. 导出权限配置与会话有效权限

### 3.1 导出权限组模板（可再导入）

```bash
# 导出内置 assist 或自定义 profileId（公开可配置字段；--out 目标已存在时先复制为 .bak）
ast profile export assist --out ./profiles/assist-base.json
ast profile export <profileId> --out ./profiles/custom.json

# 导入（只接受可配置目录字段）
ast profile import ./profiles/custom.json
```

### 3.2 导出会话当前有效权限并关闭会话

```bash
# 会话收敛 → 可选导出公开有效配置 → 无条件撤销全部会话提升
ast session shutdown <sessionId> --export ./effective-session-permissions.json --json
```

- 导出内容由 `CurrentPermissionConfigurationExporter` 生成：含公开 `capabilityDecisions`、`resourceScopes`、`catalogVersion`、来源 profile 引用与 revision、`displayName` 和 `exportedAtIso`；**剥离** session ID、agentInstanceId、nonce、用户裁决签名、一次性许可、令牌和到期计时器等内部字段。
- **导入后的配置没有原会话授权效力**（它只是一份权限模板快照）。默认导出「基础 profile + 会话级覆盖」；个体级快照分别导出由宿主/门面控制面接口提供（`session-shutdown-and-export.ts`）。
- 若导出写盘失败，会话仍会安全关闭，不会因导出卡住权限租约（协调器契约）。

## 4. 记忆与个体存档的落盘位置与只读备份

如果目的是**长期归档/备份 Agent 个体记忆与工作记录**，相关文件都在 `stateDirectory` 下，路径中的个体 ID 经过可逆编码（`sanitizePathSegment`：仅 `[A-Za-z0-9._~-]` 原样保留，其他字符写成 `~` + 4 位小写十六进制码点，所以 `:` 变成 `~003a`，例如 `worker:mission-x` 编码为 `worker~003amission-x`）：

| 文件 | 真实路径（相对 `<stateDirectory>`） |
|---|---|
| mission 内个体工作存档 | `missions/<missionId编码>/agents/<agentInstanceId编码>/work-archive.json` |
| 个体长期记忆存档 | `agent-memory/<agentInstanceId编码>/memory-archive.json` |
| 个体权威任务序列 | `agent-memory/<agentInstanceId编码>/task-sequences/<sequenceId编码>/task-sequence.json` |

> 注意：旧 `docs/architecture.md` §5.1 写的是 `task-sequences/<taskSequenceId>.json`，实际代码是 `<sequenceId>/task-sequence.json` 子目录结构（`agent-task-sequence-store.ts` 注释与实测目录树均证实）。`architecture.md` 写的 `.astarray/missions/...` 默认根前缀也不准确（标准 `stateDirectory` 是平台数据目录下的 `state/`，只有 Vitest 默认在 `<cwd>/.astarray`）。

**安全的备份做法**：
1. **先停掉正在使用这个状态目录的所有 `astarray` 进程 / 关闭门面**（运行中的多文件写入虽然单文件原子，跨文件快照仍可能不一致）。
2. 冷复制整个 `state/` 目录到备份介质（保留 `.bak` 无妨，能辅助恢复）。
3. **安全警告——剔除凭据**：`<state>/providers/provider-credentials.json`（含 `.bak`）里是 CLI **明文 API Key**。如果你要把备份分享给别人或提交到仓库，**务必删除/排除 `providers/provider-credentials.json` 和对应 `.bak`**；`permission-profiles/`、`agent-memory/`、`missions/` 一般不含 API Key，但个体存档文本可能包含用户对话与文件内容，分享前仍需人工审阅脱敏。
4. **不要手工编辑运行中文件**：这些 JSON 带 `revision` 乐观并发字段、有 `.bak` 双文件恢复与锁；手工改动会把 CAS 搞乱或触发 `journal-corrupted` fail-closed。想恢复也是先停进程、按备份机制恢复再启动。

跨 Agent 的存档读取限制：模型 Agent 不能自由去读另一个 `agentInstanceId` 的记忆文件；跨个体附件由本地选择器显式挑选条目形成带 revision 与哈希的不可变快照。你在本地文件系统上作为管理员直接备份磁盘文件不受模型工具规则约束，但要遵守上面的脱敏纪律。

## 5. 诊断证据包与本地保全

### 5.1 诊断证据包（`obs export`）与预览（`doctor --bundle`）

```bash
# obs export 有 5 个必填选项（.requiredOption）：--output、--since、--until、--platform、--redaction
ast obs export \
  --output ./diag/evidence-bundle.json \
  --since 2026-12-25T00:00:00Z \
  --until 2026-12-25T23:59:59Z \
  --platform win32-x64 \
  --redaction "已剔除路径中的用户名与项目内部代号" \
  --json

# doctor --bundle：只读输出脱敏诊断包预览（纯构造，不落盘）；--errors 只读错误汇总（不执行进程、不联网、不写文件）
ast doctor --bundle --json
ast doctor --errors --json
```

- `obs export` 是**本地写文件**，帮助与描述明确「不联网上传；缺窗口/脱敏说明即拒绝」。`--redaction` 必须非空（人可读脱敏说明）。
- `doctor --bundle` 与 `doctor --errors` 是**只读不写盘**的诊断模式；不带这两个 flag 的默认 `doctor` 会做可写性探针（临时创建并删除文件）。

### 5.2 本地保全点（`preserve`）

`preserve` 面向「Git 远端同步失败后的本地可恢复保全快照」（GIT-PRESERVE），不是通用记忆导出：

```bash
# 按远端同步结果创建/复用保全点（--mission、--repo、--sync-status 三个均必填）
# --sync-status 取值：succeeded | not-attempted | attempting | failed-network |
#   failed-authentication | failed-rejected | failed-no-remote | failed-unknown
ast preserve create --mission <mission-id> --repo <仓库绝对路径> --sync-status failed-network --json

ast preserve status --mission <mission-id> --json

# show 的 --mission 也是必填
ast preserve show <preservation-point-id> --mission <mission-id> --json

# restore 的 --mission 与 --into 必填；只恢复到**不存在或为空**的新目录，绝不覆盖当前工作区
ast preserve restore <preservation-point-id> --mission <mission-id> --into /tmp/restore-target --json
```

- 无保全点时 `status` 如实返回 `no-preservation`；`failed` 状态的保全点不可恢复（`preservation-point-not-restorable`）。
- 恢复前会做对象完整性检查；对象或基线提交缺失时报 `preservation-object-missing`，不会拿残片充数。

## 6. 相关参考

- 全部子命令与选项见 [CLI 参考](../reference/cli.md)。
- 各 JSON 文件的具体 `schemaVersion` 与字段见 [配置与状态文件 Schema](../reference/config-and-state-schema.md)。
