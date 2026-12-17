# Agent Note: 仅用于交互的工具绕过 Auto review

Status: implemented

[English](2026-12-17-auto-review-user-interaction.md) | 中文

## 问题

Auto 把打开问题或计划评审的调用当作执行交互文本中描述的动作来审查。涉及私有或生产读取的问题可能因此在用户能够回答之前就被拒绝，尽管该调用本身只获取输入。原先的[逐调用评审决策](../feature/2026-08-28-auto-review.zh.md)没有区分交互与交互文本提议的动作。

## 决策

`ToolDefinition` 与 `DefineToolOptions` 接受 `userInteraction?: true`。`defineTool` 在解析后的定义上保留此声明，面向模型的 schema 投影则省略它。Legacy 与 timed 两种 `ask_user_question` 定义以及 `exit_plan_mode` 都声明此标记。

Auto 与生命周期资格检查后，pre-execute listener 使用调用名称、Agent scope 和已准入工具集合解析实际可执行定义。恰好满足 `userInteraction === true` 时只绕过 `classifyRisk` 并返回 `next()`。参数校验、后续 allow／deny／ask 策略、守卫、取消和工具自身的用户响应仍保留在执行路径中。原生与 PTC inner 调用共用此规则；无 scope 调用和外层 `run_code` transport 保持既有行为。

此决定部分取代[原先禁止豁免的决策](../feature/2026-08-28-auto-review.zh.md)。声明属于受信任的 Host 代码，而不是工具名匹配或模型可见数据。带标记全局工具的未标记 scoped shadow 仍需评审。

## 考虑过的替代方案

**仅修改提示词**无法保证 reviewer 区分提及动作与执行动作。执行流水线需要工具作者的声明。

**按原始工具名允许列表**会在 Agent scoped 注册遮蔽全局名称时豁免另一个定义。解析可执行定义可以保留 scope 与步骤准入。

**审查每个调用**保留原先的保守上限，却会阻塞能够授权或拒绝后续工作的用户交互。仅用于交互的声明仍让后续真正执行动作的调用接受评审。

## 后果

仅用于交互的调用不消耗 reviewer 请求，不会仅因其问题或计划提及敏感工作而产生 `AUTO_REVIEW_DENIED`。受信任 Host 代码中的错误声明会让实际效果绕过评审，因此只有没有独立副作用的工具可以携带此标记。工具 schema 及其快照伴随文件保持不变。

Auto 记住这些执行，只把经过校验的完整回答提升为 `user-instruction`。原生与 timed 窗口内结果使用步骤内调用 id；PTC 结算使用 `subCallId`；延迟 timed 回复还要求 pending 结果、匹配的来源与 payload id，以及规范化的问题。通用结果、pending 或跳过的回答、无效选择、重复、孤立、歧义和未标记 shadow 输出仍无权威。不新增 Session 事件或持久化类型。

核心测试固定声明保留与 schema 省略。包测试固定全部三个声明。Auto 测试覆盖零 reviewer 请求的原生与 PTC 执行、后续拒绝、未标记 scoped shadow，以及既有无 scope 和外层 transport 路径。无密钥 `auto-review-user-interaction` SDK 快照在会拒绝任何评审的脚本 reviewer 下回答私有生产读取问题并批准计划，同时断言没有 reviewer 请求或 Auto 拒绝。`auto-review-user-answer-authority` 快照证明经过校验的回答授权后续 medium 风险 approvedBuilds 重试并执行 fixture body。
