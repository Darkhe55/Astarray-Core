# ADR-0210：实验性「需求膨胀器」（EXPAND-01）

日期：2026-12-11
状态：已实现（提示词要求层）；真实模型行为验收待补

## 背景

用户希望主 Agent 在收到用户输入后先做全角度需求分析，角度不足时由下级取证，综合后把输入扩展成完整方案，再移交下级执行；并希望该能力可开关、关闭后不残留。

## 决策

- 作为实验 **EXPAND-01** 引入，默认关闭；`runtimeConsumerWired: true`（有运行时消费者）。
- **开启时**：上下文装配阶段插入要求字段（`REQUIREMENT_EXPANDER_INSTRUCTION`）：
  1. 全角度分析：可执行范围、安全性、稳定性、效率、兼容性、成本、回滚与验收标准；
  2. 角度不足时，通过读取/搜索/实验检验等方式（由下级 Agent 执行）获取信息，不凭猜测补全关键事实；
  3. 综合后把用户输入扩展成完整、可执行的方案，再移交下级执行。
- **关闭时**：不注入该字段。字段只在装配时临时计算，**不写历史/摘要**，因此关闭即“移除所有上下文中相关内容”。
- 实现位置：
  - `orchestration/context-prompt-assembler.ts`：`REQUIREMENT_EXPANDER_INSTRUCTION`、`AssembleContextPromptInput.requirementExpansionInstruction`、`ContextPromptProviderOptions.requirementExpansionInstructionProvider`、装配结果 `injectedRequirementExpansion`；
  - `application/application-runtime.ts`：装配 provider 读取 `experimentSettingsStore`，启用 `EXPAND-01` 时注入；
  - 开关存储：`<state>/experiments/settings.json`（`ExperimentSettingsStore`）；
  - GUI：`/settings/experiments` 合并 Core 目录；`/commands/set-experiment` 对 Core 目录实验调用 `updateExperimentSettings`（GUI 自有实验仍写 `gui-flags.json`）。

## 验收

- 单元测试 `tests/core/unit/requirement-expander.test.ts`：目录条目（默认关、运行时消费者已接线）、开启注入（角度/下级/移交关键词）、关闭不注入。
- GUI 路由测试 `tests/gui/integration/set-experiment-core-flag.test.ts`：开启/关闭均落到 `updateExperimentSettings`。

## 未完成

- 真实 Provider 下的模型行为验收（是否实际“先分析、再取证、再扩展、再移交”）尚未执行。
- “角度不足”是提示词要求，不是确定性门禁；不改变权限/安全门禁，也不授予额外工具能力。
