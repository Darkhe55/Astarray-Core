# HARNESS-PROVIDER-01：Core 作为 harness 的假 Provider 黄金场景

状态：`implemented-unverified`（2026-12-09 对账；原状态词不规范）**

## 验收记录（2026-12-13）

- 现状对账：假 Provider 黄金场景测试入口仍在（`harness-provider-scenarios.test.ts`）。
- L2 证据：`npx vitest run tests/core/integration/harness-provider-scenarios.test.ts`（与 TOKTRACE/SENSITIVE 合跑 8 files / 48 tests passed）。
- 结论：维持 `implemented-unverified`（缺 L3/L4 真实模型/provider 场景与人工验收）。

- 状态：已交付（2026-11-30）
- 触发：用户提问「能否搭一个虚拟 API 服务端，固定返回含工具调用的测试文本，验证 Core 真能当 harness」

## 交付

1. 共享假 Provider：`tests/support/fake-provider-server.ts`
   - 场景脚本：`text` / `tool-call` / `http-error` / `raw`；脚本耗尽重复最后一步；
   - OpenAI 兼容 SSE；**每响应 `connection: close`**（防 undici 连接池复用导致 `provider-network-error` 抖动）；
   - 请求全量捕获（原始体 + 解析结果，坏 JSON 记为 null 不崩）。
2. 黄金场景套件：`tests/core/integration/harness-provider-scenarios.test.ts`（真实产品入口 + 真实工具循环）
   - ① 纯文本 + 版本化完成事件 ⇒ done；
   - ② 一次工具调用 ⇒ 观察回填进下一轮请求；
   - ③ 多轮工具调用 ⇒ 两次都真实执行；
   - ④ 工具参数非法 JSON ⇒ 错误回填、不崩、缺完成事件非 done；
   - ⑤ Provider HTTP 500 ⇒ 不谎报 done；
   - ⑥ 只有"我完成了"文本 ⇒ 非 done（完成门禁不可绕过）。
3. 基础设施自检：`tests/support/fake-provider-server.test.ts`（6 条）钉住帧形状、错误状态、请求捕获与脚本耗尽语义。

## 证明边界

- 能证明：协议解析、工具调用解析与执行编排、观察回填、完成门禁、失败方向。
- 不能证明：真实模型质量、真实供应商差异、真实沙箱隔离（Windows helper 受本机应用控制策略阻止；Linux 用 bubblewrap）。

## 门禁

typecheck/lint 0；全量 **1037 files / 6541 tests** 通过（排除 4 个环境受限 helper 文件）；test:scripts 62/62；隐私/解耦规则 ok；build 成功。

## 追加场景（2026-11-30 第二轮）

- ⑦ **SSE 按字节分片**返回工具调用（7 字符一片）⇒ 解析器跨 chunk 组装后照常执行；
- ⑧ **同一响应里文本 + 工具调用混排** ⇒ 工具仍被执行、观察回填；
- ⑨ **上游不应答（断流/超时）** ⇒ 有界失败、非 `done`、进程不崩（服务端新增 `hang` 步骤，
  `close()` 先 `closeAllConnections()` 再关闭，避免挂起连接阻塞清理）。
- 基础设施自检同步 +1 条（`chunked-raw` 全量写出）。
