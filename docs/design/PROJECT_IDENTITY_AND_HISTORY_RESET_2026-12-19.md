# 项目身份唯一性与运行历史清理机制 — 设计方案（2026-12-19）

## 0. 背景与真实证据

用户实测暴露的三件事（均已在真实状态目录取证）：

1. **同一路径出现两个项目登记**：`project-location/` 下
   `project-mwr9rqed-10197c.json` 与 `project-mxtv7tcb-385b8f.json` 的
   `rootPath` 同为同一工作目录。`ManagedProjectStore.createProject`
   没有任何路径查重 ⇒ 同一路径可无限新建项目。
2. **新项目的新 Agent 注入旧项目历史**（2026-12-19 已修）：
   GUI 切到无任务项目时残留旧 `conversationIdentifier`，核心
   `loadConversationContext` 只按会话过滤 ⇒ 云之首回合看到旧项目
   长任务周期汇报。修复：核心按项目过滤 + GUI 空项目分支重置会话标识。
3. **删除项目记录后「仅查看历史」未接好**（2026-12-19 已修）：
   `isManaged` 标记 + 前端只读 + 服务端 409。

本次设计回答三个问题：

- G1：保持「一路径只能建立一个项目」的设计，减少多项目并行冲突。
- G2：旧 agent 运行历史出现不可逆错误后，提供**清理机制**——
  完全隔离旧 agent 与运行记忆，同时保证新建 agent 正常运行。
- G3：接线混乱可能大量存在，禁止盲目局部修正加深整体混乱。

## 1. G1：一路径一项目

### 1.1 路径身份

- 引入 **canonical 路径键**：统一分隔符为 `/`、去尾斜杠、
  Windows 盘符统一大写、解析 `.`/`..`（纯字符串规范化，不触盘、
  不解析符号链接——符号链接场景在注释中声明为已知边界）。
- 路径比较一律走 canonical 键，禁止直接字符串相等。

### 1.2 创建规则

`createProject` / `addFolder` / 位置登记写入前，对全部现有受管项目
与位置登记做 canonical 键查重：

| 同路径现有项目状态 | 行为 |
| --- | --- |
| 活跃（未归档、记录在） | **拒绝新建**，返回现有项目标识并引导「打开现有项目」 |
| 已归档 | **拒绝新建**，提示先「取消归档」（不静默替用户恢复） |
| 记录已删除（仅磁盘历史） | **允许新建**（新 projectIdentifier），旧历史保持只读隔离 |
| 仅位置登记残留（无受管记录） | 允许新建，登记关联到新标识，旧登记按 §2 隔离 |

### 1.3 一致性

- 并发创建由既有 `ManagedProjectRevisionConflictError` 兜底（重试一次后如实报错）。
- 位置登记（RELOCATE-01）同样按 canonical 键唯一；冲突时**不覆盖、不猜测**，
  报「路径已被另一项目登记」交用户裁决。

## 2. G2：运行历史清理机制

### 2.1 原则

- **项目目录文件永不动**：清理只针对软件自有状态目录。
- **不修补损坏文件**：存储损坏 ⇒ 隔离，不修复、不猜测
  （与 ProjectLocationRegistrationStore「不修补、不猜测」一致）。
- 两级操作：**隔离**（可逆、默认）与**清除**（不可逆、需确认、先备份）。

### 2.2 按 projectIdentifier 归属的状态清单

清理/隔离的遍历必须按标识归因，禁止按路径或名称猜测：

- `missions/<id>/summary.json`（`projectIdentifier` 字段）
- `run-history/<id>.json`（按 mission 归集）
- `mission-relations/<id>.json`（`projectIdentifier` 字段）
- `agent-profiles.json` / `agent-creation-registry.json`（profile 归属）
- `agent-memory/scheduler~<mission>`、`central-tasks/`、`completion-receipts/`
- `collaboration/`（按 agentInstanceIdentifier 归集到项目名册）
- `artifacts` manifest、`monitoring-delivery`、`conversation-identity`
- `gui/projects.json`（受管记录）、`gui-outbox/`、`project-location/`
- `devtools/raw-exchanges` 按 mission/agent 过滤（体量上限定只归档不删除）

### 2.3 两级操作

**隔离（isolate）**：

1. 受管记录删除（既有 delete-project），磁盘历史保留、只读可见
   （已落地的 `isManaged`/只读浏览语义）；
2. 名册内该项目全部 agent 置 `removedAtIso`（保留记录、不再被列出）；
3. 未完成 mission 标记 `cancelled`（写真实终态，不伪造完成）；
4. 运行中的回合先 abort 再隔离。
   结果：旧 agent 与运行记忆完全脱离工作流，新项目/新 agent 不受任何影响。

**清除（purge）**：

1. 前置：必须先完成隔离；
2. 把 §2.2 清单中该项目全部条目**移入** `backup-vault`（既有备份仓），
   备份完成校验通过后才删除原条目；
3. 交互确认：输入项目显示名全文 + 明示「不可逆」；
4. 清除后同路径可新建项目（新标识），与旧历史无任何共享键。

### 2.4 新 agent 正常运行的保证

- 全部运行状态以 projectIdentifier / agentInstanceIdentifier / missionIdentifier
  为键；新 agent 使用新标识，与清除项**无共享键**；
- 会话上下文装配已按项目过滤（2026-12-19 修复），
  隔离/清除不改变该不变量，只会减少可见集合。

## 3. G3：反盲目修正纪律

1. 任何接线修复必须先有**真实证据**（raw-exchange / run-history /
   状态目录快照），禁止凭猜测动接线。
2. 每个修复配**反向验证**：注入缺陷 ⇒ 点名测试必须变红，恢复后变绿。
3. 禁止伪造状态：损坏/缺失如实呈现，不合成「看起来正常」的数据。
4. 局部修复不得放宽既有断言语义；发现同构问题先登记清单，
   按本方案的归口（项目身份 / 会话装配 / 状态归属）统一处理，
   不做「哪里报错改哪里」的碎片修补。

## 4. 分期实施

| 期 | 内容 | 验收 |
| --- | --- | --- |
| P0 | canonical 路径键 + createProject/addFolder/位置登记查重 | 同路径二次创建被拒并引导打开现有；重复路径种子测试 + 反验 |
| P1 | 隔离操作（名册批量 removedAtIso + 未完成 mission 真实终态 + abort） | 隔离后新项目/新 agent 全链路不受影响；旧内容只读可见 |
| P2 | 清除操作（backup-vault 归档后删除 + 确认交互） | 清除后同路径可新建；备份可回读；缺备份不删原件 |
| P3 | GUI 入口与文案（项目设置内的「隔离/清除」区） | 盲测可达；危险操作有输入确认 |

## 5. 明确不做

- 不做同路径多项目并行（与 G1 冲突）。
- 不做损坏存储的自动修复（与「不修补、不猜测」冲突）。
- 不做跨项目合并/迁移 agent 记忆（当前无需求，且会打破标识归因）。
