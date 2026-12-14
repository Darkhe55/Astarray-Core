# 主 Agent 项目总览与文档呈现任务卡（2026-12-03）

状态：`pending`（2026-12-09 对账；原卡无状态行；按未开始/未验收跟踪）**

## 现状核对（2026-12-14，先审查再立项）

- 已存在：`orchestration/project-overview.ts`（`buildProjectOverview`）、`application-runtime` 的 `getProjectOverview`、
  `main-agent-tools.ts` 中 `getProjectOverview` 端口 ⇒ **项目总览部分已实现**。
- 未确认：文档呈现（文档内容抽取/版面/导出）是否已有对应实现，需继续核对。
- 结论：`pending` 保留但**不得重复实现**；立项前先核对文档呈现部分。

## 背景

用户设计要求：

1. 主 Agent 把握项目总览；
2. 主 Agent 不读取每个文件全文，避免上下文溢出；
3. 需要向用户呈现内容时，由下级 Agent 整理成文档；
4. 主 Agent 只拿“概要 + 强调细节 + 产物引用”，通过呈现工具展示文档；
5. 次级 Agent 同样逐层收敛：层级越低越细节、范围越小。

当前实现只满足“主 Agent 不读文件”，但没有真正满足其余部分。

### 现状证据

- 主 Agent 会话工具只有 7 个控制面工具，没有 `readFile` / `listDirectory`：
  `listProjectAgents`、`createSecondaryAgent`、`removeSecondaryAgent`、`sendAgentMessage`、`readAgentInbox`、`readConversationHistory`、`requestCrossProjectCommunication`。
- 主 Agent 没有 `getProjectOverview`、`listArtifacts`、`presentDocument` 之类工具。
- 主 Agent 只从 `loadConversationContext` 拿最近 8 轮、约 7000 字符的会话文本；
  子任务带同一 `conversationIdentifier` 时，子 Agent 的完整 `model-note` 会被截断后注入主上下文，而不是只给结构化摘要。
- 子 Agent 可以 `createProjectFile`，但没有“文档产物清单 + 摘要 + 章节锚点”的统一协议。
- GUI 只能把回复文本渲染成气泡；没有“文档卡片/摘要/按章节展开”的呈现面。

## 目标

建立一条真实可验收的链路：

```text
项目事实
  → 主 Agent 拿总览摘要
  → 主 Agent 委派文档整理
  → 下级 Agent 产出文档 + 清单
  → 主 Agent 只拿摘要/关键点/引用
  → 主 Agent 调用呈现工具
  → GUI 展示文档卡片，用户按需展开
  → 主 Agent 不接触全文
```

## 非目标

- 不让主 Agent 获得 `readFile` 或任意文件全文读取；
- 不把“项目总览”做成把整个文件树塞进 prompt；
- 不要求主 Agent 自己总结全文；
- 不引入“关键词自动替答”；
- 不在本卡内实现媒体生成/视频剪辑等领域能力（见多领域卡）。

## 核心契约

### 1. 项目总览 `ProjectOverview`

必须是有界摘要，不是文件内容：

```json
{
  "projectIdentifier": "project-x",
  "generatedAtIso": "...",
  "fileTreeSummary": { "topLevel": [], "countsByExtension": {}, "truncated": true },
  "git": { "branch": "...", "dirty": true, "recentCommits": [] },
  "tasks": { "running": 0, "blocked": 0, "recent": [] },
  "artifacts": { "count": 0, "recent": [] },
  "warnings": ["..."],
  "revision": "..."
}
```

硬约束：

- 不包含文件正文；
- 目录最多 N 层、N 项；
- 明确标记 `truncated`；
- 读取失败必须显式告警，不静默补空。

### 2. 文档产物清单 `ArtifactManifest`

```json
{
  "artifactId": "artifact-...",
  "projectIdentifier": "project-x",
  "title": "架构评审报告",
  "mimeType": "text/markdown",
  "artifactPath": "docs/reports/architecture-review.md",
  "summary": "不超过 400 字的概要",
  "keyPoints": ["必须强调的 3–7 点"],
  "sections": [
    { "title": "结论", "anchor": "conclusion", "summary": "..." }
  ],
  "createdByAgentInstanceIdentifier": "agent-...",
  "sourceMissionIdentifier": "mission-...",
  "contentHash": "sha256:...",
  "byteLength": 12345,
  "isTruncatedForMainAgent": true
}
```

主 Agent 只能拿 manifest，不拿全文。

### 3. 呈现工具

主 Agent 工具建议：

```text
getProjectOverview
listProjectArtifacts
getArtifactSummary
presentArtifact
```

`presentArtifact` 入参：

```json
{ "artifactId": "...", "sectionAnchor": "optional" }
```

返回给模型的是“已呈现 + 标题 + 摘要 + 章节列表”，不是全文。

## 切片

### A1 项目总览提供者（只读、有界）——已完成 2026-12-03

- 新增 `ProjectOverviewProvider`（核心端口，不直接依赖 UI）；
- 汇总：顶层文件树、扩展名计数、Git 分支/脏状态/最近提交、任务状态计数、最近产物；
- 所有列表有上限；超限必须 `truncated: true`；
- 不读取文件正文；
- 单测：空项目、大项目、损坏 Git、权限拒绝、编码异常。\n- 已实现：`project-overview.ts` + `getProjectOverview` 主 Agent 工具；只 readdir，不读文件正文；\n- 单测 3/3；任务/产物统计暂未接入，响应中显式 warning。

验收：

- 总览响应不含任何文件正文；
- 大项目响应体积有硬上限；
- 失败显式告警。

### A2 产物清单存储与校验——已完成 2026-12-03

- 新增 `ArtifactManifestStore`（按项目/会话索引）；
- manifest 写入必须校验：路径在项目内、摘要长度、章节锚点唯一、hash 与文件一致；
- 文档由下级 Agent 写入后，同一次任务内登记 manifest；
- 主 Agent 只读 manifest；
- 单测：越界路径拒绝、摘要超长拒绝、hash 不一致拒绝、重复 artifactId 拒绝。\n- 已实现 `artifact-manifest-store.ts`：真实文件 hash/大小校验、项目根边界、摘要长度、关键点、章节 anchor、重复 ID；\n- 单测 3/3；manifest 不含文件正文。

### A3 下级文档产出协议——已完成 2026-12-03

- 三级 Agent 的文档任务必须输出：
  - 文档文件；
  - manifest；
  - 一段“给主 Agent 的摘要”，不超过预算；
- 不允许把全文塞进 `model-note`；
- 如果模型只返回全文而没有 manifest，核心必须拒绝并提示重做；
- 已实现 Worker 工具 `registerArtifactManifest`：真实文件 hash/大小校验后登记；返回 manifest，不返回正文；\n- 工具单测 2/2；\n- 完成门禁 `evaluateDocumentArtifactManifestGuard`：文档产物必须有同 mission manifest，否则 block；单测覆盖通过/缺失/非文档。\n- 集成测试：子任务生成 markdown + manifest，主上下文只出现摘要。

### A4 主 Agent 总览/呈现工具——工具已实现 2026-12-03

- 注册：
  - `getProjectOverview`
  - `listProjectArtifacts`
  - `getArtifactSummary`
  - `presentArtifact`
- 这些工具只能读 manifest/摘要，不能读文件正文；
- `presentArtifact` 写入一个“呈现事件”，供 GUI 使用；
- 工具调用写入运行历史，可在“执行过程”展开；
- 单测：工具不暴露 `readFile`；越权 artifactId 拒绝；呈现事件可审计。\n- 已实现 `listProjectArtifacts` / `getArtifactSummary` / `presentArtifact`；只返回摘要/章节，不读正文；\n- 工具端口单测 5/5；GUI 呈现事件留待 A6。

### A5 上下文预算改造——已完成 2026-12-03

- 主 Agent 的会话上下文不再注入子任务全文；
- 子任务只注入：
  - 任务标题；
  - manifest 摘要；
  - keyPoints；
  - artifactId；
  - 状态；
- 保留最近用户轮次；
- 增加 token 预算断言：注入内容不超过配置上限；
- 集成测试：
  - 子 Agent 生成 20KB 文档；
  - 主 Agent 上下文只包含摘要；
  - 主 Agent 仍能调用 `presentArtifact`。\n- 已实现 `conversation-context.ts`：子任务有 manifest 只注入摘要/关键点/章节/artifactId；无 manifest 只注入 400 字符短摘要；主轮次保留；总量 7000 字符硬上限；\n- 单测 3/3。

### A6 GUI 文档卡片与按需展开——已实现 2026-12-03

- 收到 `presentArtifact` 事件后，聊天中显示：
  - 标题；
  - 摘要；
  - keyPoints；
  - 章节列表；
  - “打开文档”按钮；
- 展开章节时按需加载文件内容，不进入模型上下文；
- 文档不存在/被修改时显式报错；
- GUI 测试：卡片渲染、章节展开、hash 不匹配提示。\n- 已实现会话中的 artifact 卡片、按需 `/projects/artifact-preview`、hash 复核；源测试 1/1；\n- 安装版真实点击已验收：桌面 CDP 渲染文档卡片，点击“打开文档”后展开正文并变为“收起文档”，再次点击收起；`verify-desktop-ui.mjs` 通过。

### A7 端到端验收

场景：

1. 子 Agent 写一份 1600 字以上报告 + manifest；
2. 主 Agent 只拿摘要；
3. 主 Agent 调用 `presentArtifact`；
4. 用户看到卡片并展开；
5. 断言主 Agent 请求体不含报告全文；
6. 断言运行历史包含工具调用与呈现事件。

## 完成标准

- 主 Agent 有真实项目总览，但不是文件全文；
- 子 Agent 文档产出有 manifest；
- 主 Agent 只拿摘要/关键点/引用；
- 主 Agent 可通过工具呈现文档；
- GUI 可展开文档，不把全文回灌模型；
- 相关单测/集成测试/GUI 测试通过；
- 文档更新，明确“主 Agent 可见/不可见”边界。

## 风险

| 风险 | 处理 |
| --- | --- |
| 摘要本身仍过长 | 硬上限 + 截断标记 + token 断言 |
| 子 Agent 偷塞全文 | 核心校验 manifest 与 model-note 长度 |
| 文档路径越界 | 项目根校验 + 规范化路径 |
| GUI 直接读全文导致泄漏 | 只允许用户手势触发，且不进入模型 |
| 总览读取成本高 | 缓存 + revision + 上限 |

## 依赖

- 主 Agent 工具链卡（已完成）；
- 运行历史/GUI 过程块（已完成）；
- 项目文件工具与权限包装（已有）；
- 多领域卡中的产物类型可复用本卡 manifest。
