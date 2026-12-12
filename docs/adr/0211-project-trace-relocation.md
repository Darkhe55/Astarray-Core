# ADR-0211 项目痕迹搬迁：工作痕迹与项目目录分离

- 状态：Accepted
- 日期：2026-12-12
- 关系：补充 ADR-0004（mission/任务链落盘布局）与 `infra/user-data-paths.ts` 的软件数据目录口径；与 RELOCATE-01（项目冷启动重定位）正交——那是对"项目搬了家"的只读判定，本 ADR 是对"痕迹搬出项目"的受控写。

## 1. 背景

所有 orchestration store 都以注入的 `stateDirectory` 为落盘根，没有硬编码写项目目录；
但**布局缺省**决定了痕迹落在哪：

- 历史常见布局把 `stateDirectory` 放在项目根内（`<项目>/.astarray/`），
  agent 记忆、运行历史、对话历史、上下文图、任务链等工作痕迹全部混进项目目录；
- GUI CLI 的 `--state-directory` 缺省曾是相对路径 `.astarray`（当前工作目录），
  是这类污染的主要入口（TUI 与桌面端早已落在软件数据目录）。

用户要求：把项目里的 agent 工作痕迹全部搬到软件自有存储目录，
项目只保留完整可用文件，且不影响 agent 运行。

## 2. 决策

### 2.1 搬迁服务 `relocateProjectTraces`

新增 `orchestration/project-trace-relocation-service.ts`，语义：

1. **逐文件搬移**：目标不存在 ⇒ 原子落位（`copyFile` 到目标侧临时文件 → 同目录 `rename` 提交，
   rename 竞争重试复用 `infra/atomic-json.ts` 的有界退避）；
2. **fail-closed 冲突策略**：目标已存在同名文件且**字节不同** ⇒ 记 `target-exists-different`
   冲突，双方都不动，绝不覆盖、绝不"挑一个"；字节一致 ⇒ 幂等跳过；
3. **move（默认）**：目标落位后**重新读回校验字节一致**才删除源文件；
   有冲突的源文件留在原地；字节一致的冗余源文件也安全删除；
4. **copy**：只复制不删除，用于导出备份；
5. **有界遍历**（默认一万个文件），超限记 `walk-limit-exceeded` 冲突并停止；
   重跑幂等，可续搬剩余文件；
6. **源目录不存在 = 没有痕迹**，返回空报告（正常首次使用），不算失败；
7. 源与目标相同或互相包含 ⇒ `DomainError(project-trace-relocation-invalid)`，
   校验先于任何写盘（零副作用）；
8. 符号链接不在搬迁语义内，记 `unsupported-symlink`，不跟随不删除。

### 2.2 默认排除 `envs/`

`.astarray/envs/` 是 agent 运行环境安装目录：agent 执行依赖其中的工具链，
搬走会破坏已安装环境。它是**项目可用文件**而非工作痕迹，默认保留在项目内
（用户裁决 2026-12-12）。

### 2.3 消灭污染入口

GUI CLI 的 `--state-directory` 缺省从相对路径 `.astarray` 改为
`astarrayStateDirectory()`（软件数据目录），与 TUI/桌面端对齐；
老项目内的存量痕迹由 `relocateProjectTraces` 一次性搬出。

### 2.4 为什么不做条目级合并

单例 JSON 文档（如会话映射）若按条目合并需要逐 schema 特判，且"两条历史哪个真"
无法由本地推断。文件级 fail-closed（不同即冲突、交人裁决）更保守：
新鲜目标根的常见路径零冲突；冲突报告逐条列出，不静默丢失任何一侧。

## 3. 影响面

- 新增：`orchestration/project-trace-relocation-service.ts`（SDK 经 public-sdk 再导出）；
- 修改：`infra/atomic-json.ts`（导出 rename 竞争重试 helper）、
  `core/errors.ts`（新错误码）、GUI CLI 缺省值（Astarray-UI 仓）；
- 架构守卫白名单新增条目（`copyFile` 只写目标侧临时文件；`rm` 只删字节校验一致的源痕迹）。
