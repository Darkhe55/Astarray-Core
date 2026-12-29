# SENSITIVE-VIEW-01：敏感信息模型侧打码 + 用户聚焦查看（2026-12-09）

日期：2026-12-09。状态：`implemented-unverified`（2026-12-09 核销：Core 打码器/保险库/聚焦凭证/readFile 接线已完成；UI 聚焦交互待 UI 仓）。

## 验收记录（2026-12-13）

- 现状对账：打码/聚焦查看实现与 `sensitive-view01-*` 测试入口均在（5 个测试文件）。
- L2 证据：`npx vitest run` 5 个 `sensitive-view01-*` + HARNESS/TOKTRACE 合跑 → 8 files / 48 tests passed。
- 结论：维持 `implemented-unverified`（缺 L3 真实读取通道打码与 L4 人工聚焦查看验收）。
- 下一步：真实读取一次敏感文件，核对模型侧只见占位符、用户聚焦显示原文、失焦回退。

> 本卡由用户直接决定：**产品策略改为"模型侧只可见打码版；用户侧默认占位符，只有用户聚焦时才显示具体内容，
> 失焦/超时自动回退屏蔽"**，并要求"给读取类工具增加敏感信息用占位符替换的机制"。

## 1. 策略（产品口径，必须一致）

| 侧 | 可见内容 | 默认 | 触发切换 |
|---|---|---|---|
| **模型侧**（prompt、工具结果、召回、摘要） | 只有**占位符**（如 `[[SECRET:vcs:github-token-classic:1]]`） | 打码 | 无——模型侧**永不**返回原文 |
| **用户侧**（TUI/GUI 渲染） | 默认占位符 | 打码 | **用户聚焦**该占位符：显示原文；**失焦 / 超时 / 关闭面板** ⇒ 立即回退占位符 |
| 本地存储 | 原文仍在本机（读取源文件/执行记录），**不新增明文副本** | — | 仅内存保险库，短 TTL |
| 日志 / 审计 / 遥测 | **永不**包含原文或占位符→原文映射 | 打码 | 无 |

## 2. 范围

**本轮（Core）**
1. 打码器：`maskSensitiveText` —— 用既有凭据检测器规则把敏感片段替换为**稳定占位符**，并回报计数与规则标识（不含原文）；
2. 本地保险库：`SensitivePlaceholderVault` —— 占位符→原文映射**只在内存**、单会话、条目上限、TTL；
3. 聚焦凭证：`issueFocusToken` / `revealWithFocusToken` —— **只有**持有一次性短时凭证的本地调用方能取原文；
4. 接线读取类工具：`readFile`、`searchProjectText`、`gitReadonlyView` 的**文本结果**经打码后返回，并附 `redactionSummary`；
5. fail-closed：扫描 `incomplete`/`error` ⇒ 结果替换为"无法判定，已按打码处理"提示，**不返回原文**。

**后续（私有 UI 仓，另卡）**
- TUI/GUI 占位符渲染、点击/聚焦切换、失焦与 TTL 回退、桌面端一致；
- 用户可见的"为什么打码 / 规则说明"提示。

## 3. 非目标

- 不改变执行输出既有的 block 策略（EXEC 仍默认拒绝非 clean 正文）；
- 不把原文写入任何持久化文件（保险库不落盘）；
- 不新增"模型侧可解密"能力（模型拿不到凭证，也拿不到映射）。

## 4. 密钥与失效方向

1. 占位符**不可逆推**原文（映射只在保险库存）；
2. 凭证：单次使用、TTL（缺省 60s）、只对**一个**占位符有效；
3. 保险库：条目上限（缺省 256）、整体 TTL（缺省 10 分钟）、会话隔离（跨 Agent 不可取）；
4. 任何参数非法（TTL≤0、上限非正整数、空占位符）⇒ 抛 `DomainError`，不静默降级。

## 5. 反例（先写，必须红）

1. 打码后结果**不含**原文子串；占位符含规则标识与序号；
2. 同一内容多次打码在同一会话内**序号稳定**（同规则同片段复用同一占位符），不同规则不串号；
3. `revealWithFocusToken` 无凭证/错占位符/过期/已用过 ⇒ 全部拒绝且不返回原文；
4. 保险库超上限淘汰最旧；TTL 到期后取不到；
5. 跨 Agent 会话取不到别的 Agent 的占位符原文；
6. `readFile` 结果：命中敏感内容时返回占位符 + `redactionSummary`，**原文不出现**；
7. 扫描 `incomplete`（超预算）⇒ 结果整体替换为打码提示，不返回原文；
8. 日志/审计路径不含原文（用现有 redaction 测试守住，不新增正文记录）。

## 6. 验收

- 自动：上述 8 条反例 + 既有门禁（typecheck/lint/全量/test:scripts/隐私/解耦）；
- 人工：TUI/GUI 聚焦显示、失焦回退（UI 仓验收）；
- 证据：卡内追加"核销结果"段 + 提交哈希 + 双格 CI run。

## 7. 依赖

- 凭据检测器注册表（`tools/credential-detector-registry.ts`）的 `maskingPattern`/`maskingReplacement`：单一来源，不另维护规则；
- 既有读侧扫描标注（`buildReadSideContentScanLabel`）继续保留，作为"读时检查过"的证据；
- UI 聚焦交互需要 Core 暴露的 `issueFocusToken`/`revealWithFocusToken`（本轮提供）。

## 8. 核销结果（2026-12-09）

- 新增 `packages/core/src/tools/sensitive-placeholder-masking.ts`：
  `maskSensitiveTextWithPlaceholders`（**单遍匹配原文**，避免后规则把前占位符再包一层）、
  `SensitivePlaceholderVault`（内存、单会话、条目上限 256、条目 TTL 10min、聚焦凭证一次性 60s、上限 64）。
- `sensitive-content-access-policy.ts` 新增 `evaluateSensitiveRead`（只判定不拒绝：clean/path/content/scan-incomplete/scan-error）。
- `builtins.ts` 的 `readFile`：装配保险库 ⇒ **打码代替禁读**（路径级整文件占位符、内容级逐片段占位符、
  扫描不完整/出错 ⇒ 整体占位符），未装配 ⇒ 保持"命中即拒"；视图基于打码文本，末尾附打码说明（不含原文）。
- `policy-wrapper.ts` + `application-runtime.ts` + `public-sdk.ts`：运行时构造保险库并透传；
  门面暴露 `issueSensitiveFocusToken` / `revealSensitiveText`（凭证一次性、短时；失败返回原因）。
- 反例：`tests/core/unit/sensitive-view01-placeholder-masking.test.ts`（8 条）+
  `tests/core/integration/sensitive-view01-readfile-masking.test.ts`（3 条）+
  生产接线用例改为"只回填占位符 + 聚焦揭示 + 凭证一次性"。
- 门禁：typecheck/lint 0；全量（排除 12 个本机环境受限文件）**1115 files / 6857 tests 全过**；
  test:scripts 74/74；隐私/解耦 ok。
- **补充（同轮续做）**：searchProjectText 与 gitReadonlyView 已接入统一打码入口`applySensitiveMaskingToReadText`；
  4 条新反例（搜索命中/ git status 输出/未装配不改写/装配计数）通过。
- **仍未做**：UI 侧聚焦交互（默认占位符、聚焦显示、失焦/TTL 回退）在私有 UI 仓另卡；其余读通道（摘要/记忆等）未接。


## 9. 呈现层解析出口（2026-12-09 续）

- public-sdk 新增 `parseSensitivePlaceholders(text)`：把含占位符的文本拆成 `text` / `placeholder` 片段
  （含 `ruleName`/`ordinal`），作为 UI 的**单一解析口径**，避免各端各写一套正则；
- 5 条反例（正常拆分/无占位符/形似但非法/多占位符/与打码器往返一致）通过。

## 10. 回访路径对齐（2026-12-09 续）

- `ContextRecallController` 新增 `maskingVault`：装配保险库时，回访结果**不再整体丢弃**，
  而是把胶囊摘要/未决项/证据/有界片段中的敏感片段替换为占位符（原文进保险库，用户聚焦可揭示）；
  未装配保险库 ⇒ 保持既有"命中即丢弃"（fail-closed）。
- 结果新增 `maskedSensitiveCount` / `redactionNote`（只含规则名与数量）。
- 反例 3 条：打码 + 聚焦揭示、无保险库仍拒绝、无胶囊时不产生占位符；全部通过。
- 端到端：`sensitive-content-production-wiring` 追加不变量——**发往模型的每个请求体**都不含原文。

## 11. headless CLI 侧：占位符显示与显式揭示入口（2026-12-30 核对）

现状（本节为新增，历史原文保留）：本卡此前覆盖 Core 打码器 / 保险库 / 聚焦凭证与呈现层解析出口；
命令行侧此前**没有**"给人看"的占位符显示，也**没有**用户显式揭示入口。本轮补齐：

- 显示侧：`packages/core/src/tools/sensitive-placeholder-masking.ts` 新增 `renderSensitivePlaceholderBadges(text)`——
  把占位符渲染成徽标 `⟨规则:序号⟩`（规则名解释"为什么打码"，值永不可见），非占位符文本**逐字不变**；
  解析口径与 `parseSensitivePlaceholders` 完全一致（形似文本按普通文本保留）。
- 目标解析：同文件新增 `resolveSensitiveRevealTarget(input)`——**只接受一个**原样占位符或徽标，
  片段 / 多个 / 空 / 畸形一律 `invalid`（不猜、不提供"全部展开"）。
- 写出点：`packages/tui/src/cli/json-output.ts` 新增 `writeRevealedSecretText(text)`——写 stderr、
  **不经脱敏**（原文本身就是凭据形状，走脱敏漏斗等于没揭示），仅去 ANSI 控制序列；刻意不截断、不转义换行。
- 揭示流程：`packages/tui/src/cli/sensitive-secret-reveal.ts`（新）——先经门面 `issueSensitiveFocusToken`
  申请一次性聚焦凭证，再 `revealSensitiveText` 取原文；凭证被拒 / 未知占位符 / 保险库未装配（端口抛错）
  一律**如实写原因且绝不写出任何原文**，端口抛错不逃出调用方。
- 入口：`run --reveal-secret <占位符或徽标>`（`packages/tui/src/cli.tsx` + `run-command.ts`）；
  非法目标 fail-closed（退出码 2）；揭示在 `finally` 中、`application.shutdown()` **之前**执行
  （保险库只在进程内、随 shutdown 消失）；目标模式激活失败（直接退出、不跑 finally）时补写
  "本次运行在揭示前已中止"。
- 流式正文：**留档保持原样占位符**（权限询问解析、JSON 输出、`--reveal-secret` 定位都依赖它），
  只有显示侧渲染徽标（`createRunStreamSink`）。

验证（2026-12-30 实测）：

- 新增 `tests/core/unit/sensitive-view01-cli-placeholder-display.test.ts`（6 条）+
  `tests/tui/unit/sensitive-view01-cli-reveal.test.ts`（8 条）⇒ 14 条全绿。
- 变异体反向验证 7 条**全部被拦下**（`node scripts/verify-mutation-kills.mjs --only <id>`）：
  `sensitive-view01-cli-badges-not-rendered`、`sensitive-view01-cli-reveal-skips-focus-token`、
  `sensitive-view01-cli-reveal-fabricates-on-rejection`、`sensitive-view01-cli-reveal-target-guesses`、
  `sensitive-view01-cli-stream-sink-raw-display`、`sensitive-view01-cli-reveal-output-redacted`、
  `sensitive-view01-cli-reveal-output-keeps-ansi`；锚点自检 `321/321`。
- `npx tsc --noEmit` 0 错；`npm run verify:privacy` 通过。
- 全量 `vitest run`（1262 文件 / 7691 用例）：14 个失败文件**均与本轮改动无关**——不含本轮改动的基线副本
  复跑同样失败，且在叠加本轮改动的隔离副本上相关失败文件转绿、本轮 14 条用例全绿。
- **仍未做**：交互界面侧聚焦交互的人工验收（L4）；其余读通道（摘要 / 记忆等）未接。
