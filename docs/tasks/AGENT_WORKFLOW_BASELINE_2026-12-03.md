# Agent 工作流改造基线（2026-12-03）

本文件记录 80 轮改造开始前的真实基线，供后续“包体不膨胀、能力可验收”对比。

## 1. 安装包基线

- 安装目录：`%LOCALAPPDATA%\\Programs\\Astarray`
- 目录体积：**365.25 MB**
- 文件数：**485**
- 沙箱 helper：
  - 源码树存在：`astarray/native/sandbox-helper/sandbox-helper.exe`（约 0.33 MB）
  - 安装目录存在：**否**
  - 路径：`resources/app/native/sandbox-helper/sandbox-helper.exe`
- 结论：当前安装包不含沙箱 helper；`processExecution` 无可用后端。

### 包体门禁目标

- 新增领域运行时（ffmpeg/Python/Office/浏览器等）**不得**进入安装包；
- 后续改动记录安装目录体积变化；
- 领域工具包安装到用户数据目录或项目目录。

## 2. 工具面基线

### 主 Agent 会话工具（7）

```text
listProjectAgents
createSecondaryAgent
removeSecondaryAgent
sendAgentMessage
readAgentInbox
readConversationHistory
requestCrossProjectCommunication
```

### Worker 内置工具（15）

```text
readFile
listDirectory
writeFileTemporary
createProjectFile
replaceFileContent
backupVault
deleteBackup
taskSequenceStatus
searchProjectText
gitReadonlyView
factVerification
processExecution
recallClosedContext
proposeGoal
diagnosticClusters
```

### 默认只读集合

- 主 Agent 只读投影（1/2 级 Worker）：6
  `readFile`、`listDirectory`、`searchProjectText`、`taskSequenceStatus`、`gitReadonlyView`、`factVerification`
- Assist 默认能力集合（3 级默认委派）：7
  `readFile`、`recallClosedContext`、`listDirectory`、`searchProjectText`、`gitReadonlyView`、`diagnosticClusters`、`taskSequenceStatus`

### 委托工具

```text
agent.delegate
agent.spawn
agent.manage
```

仅 1/2 级 Worker 可见。

### 领域工具

当前**没有**图像、视频、音频、Office、浏览器、科学计算领域工具包。

## 3. 上下文基线

主 Agent 会话上下文：

- 最近 8 轮；
- 总字符上限约 7000；
- 每轮 prompt 截断 800 字符；
- 每轮 reply 截断 1600 字符；
- 子任务带同一 `conversationIdentifier` 时，子 Agent 的 `model-note` 会进入该上下文。

问题：子 Agent 详细回复会回灌主上下文，不是 manifest 摘要。

## 4. 权限基线

Assist 默认：

| 能力 | 默认 |
| --- | --- |
| `project.read` | allow |
| `project.create` | ask |
| `project.modify` | ask |
| `project.destructive-mutate` | deny |
| `process.execute-sandboxed` | ask |
| `git.read` | allow |
| `git.remote-write` | deny |
| `network.write` | deny |

## 5. GUI/执行基线

- `maximumLoopIterations = 4`；
- 沙箱后端未装配；
- 无工具包管理 UI；
- 主 Agent 工具调用可写入运行历史并在“执行过程”展开；
- 领域工具包无安装/授权/回滚入口。

## 6. 基线验收命令

```text
core typecheck
core 单元/集成测试
desktop build + CDP 冒烟
安装目录体积统计
helper 存在性检查
```

## 7. 改造后对比指标

| 指标 | 基线 | 目标 |
| --- | --- | --- |
| 安装目录体积 | 365.25 MB | 不因领域能力显著增长 |
| 沙箱 helper | 未安装 | 已安装并可自检 |
| 三级执行 | 只读 | 授权后运行脚本 |
| 主 Agent 全文读取 | 无工具 | 仍无 |
| 子 Agent 回复注入 | 全文截断 | 摘要/manifest |
| 文档呈现 | 无 | presentArtifact + GUI 卡片 |
| 领域工具包 | 无 | 按需安装 |
