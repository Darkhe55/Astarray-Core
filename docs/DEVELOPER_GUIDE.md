# Astarray 开发者指南（Core 仓）

> 面向在本仓库（`Astarray-Core`）写代码、跑测试、改架构的开发者。
> 状态：2026-12-12 整理；命令与目录以本仓库当前文件为准，历史口径的验收记录见 [`PLAN_STATUS.md`](../PLAN_STATUS.md) 与 `docs/reports/`。

## 1. 仓库边界

本仓库是**公开源码仓库**，只包含：

- `packages/core`：核心（领域类型、编排、运行时、工具、基础设施）；
- `packages/tui`：npm CLI 与终端界面（`astarray` 包的 bin）；
- `packages/core/src/public-sdk.ts`：对外稳定 SDK 门面（CLI/TUI/GUI 共用）；
- 公开测试（`tests/`）与验收脚本（`scripts/`）。

**不包含**：Web GUI、Electron 桌面版（在私有仓 `Astarray-UI`）。GUI 通过 `../../../core/src/...` 同级路径引用本仓源码；不要把 UI 代码复制回本仓，也不要在本仓写私有 UI 的路径描述。

## 2. 环境与安装

- Node.js **≥20**（CI 矩阵跑 Node 20 与 Node 22 两档）；
- 依赖：`npm ci`（需网络/安装授权；没有先确认就不要隐式安装）。

~~~powershell
npm ci
npm run check          # 本地完整门禁：privacy → typecheck → lint → build → test
~~~

## 3. 目录结构

```text
astarray/
├─ packages/
│  ├─ core/src/
│  │  ├─ core/            # 领域类型、Schema、状态机、权限、DAG
│  │  ├─ application/     # 应用装配（createApplicationRuntime、facade 依赖）
│  │  ├─ orchestration/   # 主/次/三/四级 Agent 编排、派发、目标模式、恢复
│  │  ├─ runtime/         # AgentRuntime、工具循环、模型运行时池
│  │  ├─ tools/           # 工具描述符、注册表、权限包装、内置工具
│  │  ├─ infra/           # 存储、文件锁、原子写、审计
│  │  ├─ bridge/          # MCP/外部桥
│  │  ├─ measurement/     # 计量与质量评估
│  │  ├─ summarization/   # 摘要与上下文关闭/回访
│  │  ├─ runtime-guidance/ # 运行中指导
│  │  ├─ feedback-process/ # 独立反馈进程
│  │  ├─ gui/             # 公开仓内的 GUI 边界（不实现私有 UI）
│  │  ├─ public-sdk.ts    # 稳定门面（AstarrayApplicationFacade）
│  │  └─ public-sdk-facets/ # 门面分区（goal、usage 等）
│  └─ tui/src/            # CLI 入口、headless CLI、Ink TUI
├─ tests/
│  ├─ core/unit|integration|orchestration|runtime|toolkit/
│  ├─ tui/unit/
│  ├─ scripts/            # 脚本测试（node --test）
│  └─ fixtures/support/global-setup
├─ docs/
│  ├─ architecture.md     # 定稿架构说明
│  ├─ adr/                # 架构决策记录（0001–0209+）
│  └─ reports/            # 验收/交付记录
├─ scripts/               # 构建、隐私、解耦、变异、验收脚本
└─ .github/workflows/ci-linux.yml
```

## 4. 命令与门禁

### 本地常用

| 命令 | 作用 |
|---|---|
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | `eslint .`（CI 同为硬门禁） |
| `npm run build` | `tsup` 打包 |
| `npm test` | `vitest run`（先自动 build） |
| `npm run test:serial` | 串行跑（排查并行 flaky） |
| `npm run check` | privacy → typecheck → lint → build → test 全链 |
| `npm run check:low-parallel` | 同 check，但测试限 2 worker |
| `npm run verify:privacy` | 公开仓隐私检查（凭据/本机路径等） |
| `npm run verify:decoupling-imports` | 解耦与 CLI 依赖规则 |
| `npm run test:scripts` | 脚本测试（`scripts/run-script-tests.mjs`） |
| `npm run verify:mutation-kills` | 变异锚点自检/注入验证 |

### CI（`ci-linux.yml`）

`gates` 矩阵（Node 20 / 22）依次执行：

1. `npm ci`
2. `npm run build`
3. `npm run typecheck`
4. `npm run lint`
5. `npm test`
6. `npm run test:scripts`
7. `npm run verify:privacy`
8. `npm run verify:decoupling-imports`

另有 `coverage` job（Node 22，信息性）。**本地全绿不替代 CI 绿**：合并前以 CI 结果为准。

## 5. 架构总览

```text
public-sdk.ts (AstarrayApplicationFacade)
   └─ application-runtime.ts（装配：provider 运行时、调度循环、目标模式、反馈进程）
        ├─ orchestration/  main-controller、mission、dispatch loop、goal mode、recovery
        ├─ runtime/        AgentRuntime 与工具循环、ModelRuntimePool
        ├─ tools/          ToolRegistry（descriptor + 权限 + 备份策略）
        ├─ infra/          JSON/JSONL 存储（原子写+备份）、文件锁、审计
        └─ measurement/ summarization/ feedback-process/
```

几条必须理解的边界：

- **门面不实现第二套规则**：权限、任务、Provider 判定都在运行时/编排层，`public-sdk` 只做稳定投影。
- **工具注册是硬门禁**：破坏性 `mutationKind`（overwrite/replace/truncate/delete-*）必须声明 `backupPolicy: "automatic-preimage"`，否则 `ToolRegistry.register` 直接抛错（曾导致整机启动崩溃，见 ADR-0009）。
- **模型选择**（ADR-0026）：`MissionRuntimePreparer` 在无显式绑定时按 targetAgent 层级映射用途，读用途策略（允许列表/策略）解析；`ordered-fallback` 按序尝试并写 `AGENT_MODEL_SWITCH_V1` 审计，`fixed` 只试首个（失败即失败），`automatic-within-list` 候选集内自动选择但不写切换审计，`manual-each-run` 由 GUI 发送前手选登记；列表耗尽一律 fail-closed，不回落默认 provider。
- **运行证据**：跨进程/真实端点的验收要留下可复查证据（日志、报告、截图路径），不要用"测试通过"替代实机运行结论。

## 6. 测试体系

- **unit**：纯逻辑（策略解析、存储、门禁判定）。优先无 I/O。
- **integration**：用 fake provider（`ProviderRuntimeRegistry.register` + `createRuntime` 桩）跑通 facade 全链；不要依赖真实网络。
- **orchestration**：多 Agent/派发/恢复/目标模式；大量用临时 state 目录，务必在 `afterEach` 清理（Windows 上重试删除）。
- **脚本测试**：`tests/scripts` 用 `node --test`，覆盖脚本的纯逻辑。
- **变异锚点**：`scripts/verify-mutation-kills.mjs` 的 `find` 必须恰好命中 1 次；工作区被写成 CRLF 时用 LF 归一化匹配（脚本已处理），不要放宽锚点。
- **flaky 处理**：先单独跑复现；修根因（时序/共享状态），不要重试掩盖。

## 7. 扩展指南

### 新增工具

1. 在 `packages/core/src/tools/builtins.ts` 增加 descriptor：`name/summary/category/mutationKind/backupPolicy/authorizationPolicy/supportedTaskTypes/inputSchema`；
2. 破坏性工具必须 `backupPolicy: "automatic-preimage"`；只登记/只建议类工具用非破坏性 `mutationKind`（如 `create-only` 或 `none`）；
3. 在 `permission-capability-catalog` 映射权限能力（未映射工具拒绝注册）；
4. 实现执行分支 + 测试（拒绝路径、权限路径、备份路径）。

### 新增 Provider

1. `ProviderRuntimeRegistry.register({ providerId, protocol, protocolVersion, supportedCapabilities, createRuntime })`；
2. 配置经 `options.modelConfigurations`（多账户用 `configurationId` 区分）；
3. 测试用 `protectedCredentialStore` 桩 + `createRuntime` 记录 baseUrl，断言选中的配置。

### 新增持久化存储

- 复用 `infra/atomic-json.ts`：`writeAtomicJson`（原子写）+ `backupExistingFile` + `readJsonWithBackupRecovery`；
- 结构校验失败/损坏默认**拒绝覆盖**（fail-closed），不要静默当空；
- revision 乐观并发（stale-revision）与主/备双损坏测试是标配。

## 8. 提交与文档纪律

- 只按显式路径 `git add <files>`；不用 `-A`/`-u`/`.`；
- 一个任务卡一次提交，提交信息 `type(scope): 一句话`，正文列关键改动与验证命令；
- 新设计/行为变化先写 ADR（`docs/adr/`）或更新对应 ADR 的"未完成/验证状态"节；
- 文档链接保持相对路径；`README`/`PLAN_STATUS` 的验收口径以事实为准。

## 9. 常见陷阱

| 现象 | 原因/处理 |
|---|---|
| `Lint` 失败但本地没跑 | `npm run lint` 是 CI 硬门禁；`consistent-type-imports`、`prefer-const`、未用变量最常见 |
| 锚点自检命中 0 次 | 文件被写成 CRLF；用 LF 归一化匹配（`scripts/verify-mutation-kills.mjs` 已处理），不要改锚点 |
| Windows 上删除临时目录失败 | `fs.rm(..., { maxRetries, retryDelay })`；测试 afterEach 统一清理 |
| 凭据无法解密 | Windows 密码重置会使旧 DPAPI master key 失效；用显式重置入口重建密钥（UI 侧），Core 侧不静默换密钥 |
| 同一 state 目录并发写 | 用文件锁/原子写；读-改-写要 revision 校验 |
| 破坏性工具注册报错 | descriptor 缺 `automatic-preimage`，见 ADR-0009 |

## 10. 参考

- [架构说明](architecture.md)
- [ADR 索引](adr/README.md)（编号 0001–0209+，新增后重新生成索引）
- [计划与状态](../PLAN_STATUS.md)、[实施计划](../IMPLEMENTATION_PLAN.md)
- [组织约定](../ORGANIZATION.md)、[README](../README.md)
