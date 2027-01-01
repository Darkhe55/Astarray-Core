# AGENT-BINDING-02：Agent 显式绑定是唯一模型执行入口（无默认 Provider）

日期：2027-01-01。状态：`in-progress`。仓库：`Astarray-Core`。基线：`07c34d70`。

## 1. 规范

模型调用前必须先创建 Agent 并在创建时选择模型。所有已启用提供商/账户/模型都是平等候选。
不存在“主 Provider”“默认模型”或按层级用途策略自动选模。**Agent 的显式模型绑定是调用模型的唯一凭证。**

## 2. 已确认缺陷

1. `MainController.respondInPonderMode`（`main-controller.ts:7441`）与 `runAgentPlanningTurn`（`:7595`）直接调用 `mainRuntimeFactory`，绕过 `missionRuntimePreparer`，导致已绑定 Agent 的主回合首次调用默认 Provider。
2. `public-sdk.ts:2193-2390` 的 preparer 在无绑定或绑定为 project/session/application 时仍走用途策略并可能回落默认 Provider。
3. `MissionRuntimeRegistry` 缺失时 worker 工厂回退默认 runtime。
4. 运行期仍把 application/provider 提供的 runtime 当默认主模型；应仅为传输/测试装配，不参与真实 Agent 调用。

## 3. 要求

- 任何真实模型回合（ponder、conversation/main planning、mission worker、resume、continuation）必须先解析目标 Agent 的 `agent:<id>` 绑定；只接受 Agent 级绑定。
- 无绑定、非 Agent 绑定、目标为空、绑定模型缺失/账户禁用/凭据不可用 ⇒ `model-selection-blocked`，保持 mission blocked（如有），零模型 runtime 创建/零请求。
- 直接回合取得绑定 lease，回合结束（成功、失败、取消）必须释放；存在已登记 mission lease 时复用，不重复取得。
- 绑定有效时从同一 ModelRuntimePool/Runtime 取请求配置，第一条请求即用绑定模型，不先用默认配置探测/预热/回复。
- 运行装配允许**没有主 Provider**，只提供多模型配置；移除/弃用无绑定时默认 `provider` 的机理。Mock/脚本测试运行时可以保留为显式测试模式，不冒充真实 Provider。
- 不再以用途策略、手动选择、自动切换、session/project/application 绑定作为 Agent 执行回退。保留的用途策略目录只可供显式展示/管理，不能偷偷执行。
- 记录/事件保留 agentId、missionId、所选 provider/configuration/model 与失败原因，便于定位每条请求。

## 4. 验收

1. 创建绑定 B（默认/主 bootstrap 为 A）后首次 `submitConversationTurn` 直接规划用 B 应答；捕获 runtime 为 B，A 零调用。修复前该用例失败。
2. mission worker、ponder、resume 同样只用 B；租约释放后 active lease 不泄漏。
3. 未绑定 Agent 的主回合/任务均拒绝，无 runtime 创建、无默认请求、无假 running。
4. 仅 session/project/application 绑定不再让 Agent 可执行。
5. 旧“无绑定仍走默认”“用途策略自动选模”测试改为新规范，不把旧断言作为通过标准。

## 5. 非目标

不改 GUI 交互样式；不在调用方复制模型选择；不对真实 Provider 发测试请求。
