/**
 * 2026-12-02：对话提示词使用的 Agent 身份（由宿主/门面按真实登记填充）。
 *
 * 只用真实字段；缺失不猜：displayName 缺失时用 agentInstanceIdentifier，
 * hierarchyLevel 缺失时按 1 处理并明确标“层级未声明”。
 */
export interface AgentIdentityProfile {
  readonly agentInstanceIdentifier: string;
  readonly displayName: string | null;
  readonly hierarchyLevel: number;
  readonly parentAgentInstanceIdentifier: string | null;
  /** true = 用户/控制面直接创建（主 Agent）；false = 由上级创建。 */
  readonly isUserCreated: boolean;
  /** 2026-12-02（S5）：上级授予该 Agent 的工具白名单；缺省表示按层级默认。 */
  readonly allowedToolNames?: ReadonlyArray<string>;
  /** 2026-12-02：可直接委托的下级 Agent（来自核心档案，不猜）。 */
  readonly delegates?: ReadonlyArray<{
    readonly agentInstanceIdentifier: string;
    readonly displayName: string;
    readonly hierarchyLevel: number;
  }>;
}
