# 二级详略（Two-Tier Read Views）实施方案

2026-12-20 · 状态：已定稿待实施 · 关联：ADR-0042（读取格式策略）、WIRING-04（任务包）、SUM-01（摘要游标）

## 1. 定稿形态

| 层级 | 默认视图 | 下探/扩界 |
|---|---|---|
| 主 Agent（L1） | 缩略档全集（manifest：摘要/关键点/章节） | 可对任意文件显式下探原文，留痕计数 |
| 次级 Agent（L2） | 缩略档 + 主管任务域内文件原文 | 同上下探 |
| 三级及以下（L3+） | **分配边界内的完整原文**（不缩略） | 边界外 fail-closed；扩界须上级显式追加 |

四条不变量：

1. **单一权威原文**：缩略档是从原文派生的可失效缓存（contentHash 对账），永远不是第二份事实来源；
2. **档位是默认上限，不是存储副本**：装配仍按任务相关性驱动（强相关优先），档位只决定默认看到的形态；
3. **下探是显式行为**：读原文是可计数、可审计的工具调用，不静默发生；
4. **边界 fail-closed**：L3 读取越出任务包声明的文件清单时拒绝，不降级、不猜测。

与"上下文只整理不压缩"原则的关系：缩略档属于**整理产物**（结构化地图），装配层在预算吃紧时的降级序列是「原文 → 缩略档 → 仅指针」，与溢出移除机制同向。

## 2. 现状接缝（2026-12-20 查证）

- `readFile` 的 `view` 参数已预留但**显式拒绝**（"尚未实现摘要/大纲视图"，`tools/builtins.ts:734`）——实现位已留好；
- 读取格式策略族（`tools/read-format/`）已有语言感知扫描、视图回执（content-hash revision + policyVersion）——缩略档生成的现成引擎；
- 主 Agent 已有 `listArtifacts` / `getArtifactSummary` / `presentArtifact` 端口（`application-runtime.ts:5967-6029`）——缩略档消费面已存在；
- `artifact-manifest-store` 目前**只靠 worker 主动调 `registerArtifactManifest` 才有数据**，无自动管线；
- 写入侧有 `allowedPathsByTaskType`（git 提交边界），**读取侧没有任务级文件清单边界**；
- 任务包（ContextPack）成员支持 `sourceKind: "file"`，可声明文件清单；无包任务（`no-pack-declared`）合法存在。

## 3. 改造点

### R1 缩略档自动管线（写入侧 hook + 失效对账）

- 任何受管写工具（`createProjectFile` / `replaceFileContent` / `writeFileTemporary` 晋级时）完成写入后，**同步生成/失效重建**该文件的缩略档：
  - 确定性提取（不调模型）：复用 `read-format` 扫描器产出大纲（标题/锚点/导入/导出签名）+ 统计（行数/字节/hash）；Markdown 取标题树，代码取符号签名，数据文件取结构骨架；
  - 模型撰写的摘要（`registerArtifactManifest`）作为增强层覆盖在自动档之上，标注来源（`auto` / `agent-authored`），自动档失效重建时**不覆盖** agent-authored 层，只标记 stale；
  - 失效判定：写入后 contentHash 变化即重建 auto 层、标记 agent-authored 层 `staleContentHash`；
- 存储：扩展现有 `artifacts/manifests/<project>/`，新增 `file-views/<project>/<hash-path>.json`（按路径派生，不按 artifact id）；回传链路（worker 完成写入）自然触发 R6 的逐级收敛。

### R2 readFile 档位参数落地

- `view` 接受 `original`（现状默认）/ `outline` / `summary`：
  - `outline`/`summary` → 读 R1 的派生档；档不存在时**现场生成**（确定性引擎）并缓存，不返回原文冒充；
  - 未知 view 值继续拒绝（现状纪律不变）；
- 响应携带回执（view、sourceHash、policyVersion、stale 标记），装配层可按 hash 去重与失效。

### R3 层级默认档位裁决

- 工具执行上下文注入调用者 `hierarchyLevel`（AgentProfileRegistry 已有）；
- `readFile` 未显式给 `view` 时：L1 ⇒ `summary`；L2 ⇒ `summary`（其任务域文件见 R4 注）；L3+ ⇒ `original`（限边界内）；
- 显式给 `view` 始终优先于默认（下探/升档是显式行为）。

### R4 L3 读取边界门禁

- 任务包声明：`ContextPack` 的 `file` 成员 = 该任务的文件清单（成员 identifier = 项目相对路径）；
- `readFile`（L3+ 调用者）解析目标路径后：
  - 任务包声明了文件清单 ⇒ 目标必须在清单内（realpath 比对），否则拒绝并提示"须上级扩界"；
  - 任务包未声明清单 ⇒ 维持项目根边界（现有 scope gate），不额外收紧（避免破坏无包任务）；
- 扩界：上级通过既有任务调整通道（`closeCentralTask` adjust / 任务包修订）追加清单条目，留 revision 痕迹。

### R5 下探留痕

- 凡 L1/L2 以 `view: "original"` 读取，或 L3 触发边界拒绝/扩界：写审计事件（调用者、路径、hash、档位、结果），供 dev 溯源与预算对账；
- 复用现有工具审计通道，不新建账本。

### R6 回传链路逐级收敛

- worker 完成任务 ⇒ 产出文件经 R1 自动管线更新缩略档 ⇒ 上级默认消费缩略档；
- `replyToTaskPublisher` 的答复摘要 + 缩略档引用（artifactIdentifier / file-view hash）成为上行的标准载荷，上级无需读原文即可验收结构。

## 4. 非目标

- 不做三档及以上物化存储；不做模型自动摘要批处理（模型摘要保持 agent 主动登记）；
- 不收紧无包任务的现有读取范围；不改变 GUI 预览（`readContent` 的 hash 复核逻辑不变）。

## 5. 分期

- **P1（已落地 de4278a9）**：R1 自动管线（auto 层）+ R2（view 参数三态）+ R3（默认档位）+ R5（留痕）。
- **P2（已落地，2026-12-20）**：R4 边界门禁（ContextPack file 成员 / 中心序列 assignedFileList 双通道解析、归一化相对路径比对、目录成员前缀覆盖、boundary-denied 留痕）+ 扩界链路（closeCentralTask adjust 携带 assignedFileList，替代任务节点落盘留 revision 痕迹）。
- **P3（已落地，2026-12-21）**：R6 答复载荷结构化引用（replyToTaskPublisher 可携带 producedFiles，装配层用 FileViewService 现场对账生成 contentHash 引用随答复落盘，不接受模型自述 hash）+ GUI 档位指示（工具/执行过程气泡按 [file-view …] 头贴「缩略档/大纲档」小标，UI 仓库）。

## 6. 验收锚点

- 写入 .md/.ts 后 manifest 自动出现 outline 档；改原文后旧档 stale；
- `readFile view:"summary"` 对未登记文件返回确定性缩略而非原文；
- L1 默认 readFile 返回 summary 档且审计留痕下探为 original 的次数；
- L3 读清单外文件被拒并出现扩界指引（P2）。
